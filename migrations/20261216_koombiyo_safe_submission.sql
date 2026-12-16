-- Additive Koombiyo delivery fields and duplicate-safe submission state.
-- Run this migration in Supabase SQL Editor only after reviewing it.
-- It does not replace place_order, admin_update_order, or any existing table.

alter table public.orders
  add column if not exists delivery_district_id text,
  add column if not exists delivery_district_name text,
  add column if not exists delivery_city_id text,
  add column if not exists delivery_city_name text,
  add column if not exists delivery_postal_code text,
  add column if not exists koombiyo_waybill_id text,
  add column if not exists koombiyo_submission_status text not null default 'not_submitted',
  add column if not exists koombiyo_submitted_at timestamptz,
  add column if not exists koombiyo_last_error text;

create unique index if not exists orders_koombiyo_waybill_id_uidx
  on public.orders (koombiyo_waybill_id)
  where koombiyo_waybill_id is not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'orders_koombiyo_submission_status_check'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_koombiyo_submission_status_check
      check (koombiyo_submission_status in (
        'not_submitted', 'submitting', 'submitted', 'failed', 'unknown'
      ));
  end if;
end $$;

-- Atomically reserve an approved order before making the external API call.
-- A second click/request cannot reserve the same order.
create or replace function public.claim_koombiyo_order(p_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
begin
  if not coalesce(public.is_blake_admin(), false) then
    raise exception 'Admin access required';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if v_order.status <> 'approved' then
    raise exception 'Only approved orders can be sent to Koombiyo';
  end if;

  if v_order.payment_method not in ('bank_transfer', 'cod') then
    raise exception 'Unsupported payment method for Koombiyo';
  end if;

  if v_order.koombiyo_waybill_id is not null
     or v_order.koombiyo_submission_status <> 'not_submitted' then
    raise exception 'This order has already been submitted or reserved';
  end if;

  if nullif(trim(v_order.delivery_district_id), '') is null
     or nullif(trim(v_order.delivery_city_id), '') is null
     or nullif(trim(v_order.delivery_city_name), '') is null
     or nullif(trim(v_order.delivery_postal_code), '') is null then
    raise exception 'District, city and postal code are required before Koombiyo submission';
  end if;

  update public.orders
  set koombiyo_submission_status = 'submitting',
      koombiyo_last_error = null,
      updated_at = now()
  where id = p_order_id;

  return true;
end;
$$;

-- Mark a successful Koombiyo response and persist the waybill selected by Blake Global.
create or replace function public.complete_koombiyo_order(
  p_order_id uuid,
  p_waybill_id text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not coalesce(public.is_blake_admin(), false) then
    raise exception 'Admin access required';
  end if;

  if nullif(trim(p_waybill_id), '') is null then
    raise exception 'Waybill ID is required';
  end if;

  update public.orders
  set koombiyo_waybill_id = trim(p_waybill_id),
      courier_name = 'Koombiyo',
      courier_tracking_id = trim(p_waybill_id),
      koombiyo_submission_status = 'submitted',
      koombiyo_submitted_at = now(),
      koombiyo_last_error = null,
      updated_at = now()
  where id = p_order_id
    and status = 'approved'
    and koombiyo_submission_status = 'submitting'
    and koombiyo_waybill_id is null;

  if not found then
    raise exception 'Order is not in a valid submitting state';
  end if;

  return true;
end;
$$;

-- Use "unknown" after a timeout/network failure: Koombiyo may have accepted it.
-- This intentionally blocks automatic retry to avoid creating duplicate parcels.
create or replace function public.mark_koombiyo_order_unknown(
  p_order_id uuid,
  p_error text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not coalesce(public.is_blake_admin(), false) then
    raise exception 'Admin access required';
  end if;

  update public.orders
  set koombiyo_submission_status = 'unknown',
      koombiyo_last_error = left(coalesce(p_error, 'Koombiyo result could not be confirmed'), 1000),
      updated_at = now()
  where id = p_order_id
    and koombiyo_submission_status = 'submitting'
    and koombiyo_waybill_id is null;

  if not found then
    raise exception 'Order is not in a valid submitting state';
  end if;

  return true;
end;
$$;

-- A definitive Koombiyo 4xx rejection can be marked failed. It still requires
-- an explicit admin review before a future retry mechanism is enabled.
create or replace function public.mark_koombiyo_order_failed(
  p_order_id uuid,
  p_error text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not coalesce(public.is_blake_admin(), false) then
    raise exception 'Admin access required';
  end if;

  update public.orders
  set koombiyo_submission_status = 'failed',
      koombiyo_last_error = left(coalesce(p_error, 'Koombiyo rejected the order'), 1000),
      updated_at = now()
  where id = p_order_id
    and koombiyo_submission_status = 'submitting'
    and koombiyo_waybill_id is null;

  if not found then
    raise exception 'Order is not in a valid submitting state';
  end if;

  return true;
end;
$$;

revoke all on function public.claim_koombiyo_order(uuid) from public, anon;
revoke all on function public.complete_koombiyo_order(uuid, text) from public, anon;
revoke all on function public.mark_koombiyo_order_unknown(uuid, text) from public, anon;
revoke all on function public.mark_koombiyo_order_failed(uuid, text) from public, anon;

grant execute on function public.claim_koombiyo_order(uuid) to authenticated;
grant execute on function public.complete_koombiyo_order(uuid, text) to authenticated;
grant execute on function public.mark_koombiyo_order_unknown(uuid, text) to authenticated;
grant execute on function public.mark_koombiyo_order_failed(uuid, text) to authenticated;


-- Save Koombiyo location IDs entered during checkout, but only for the
-- authenticated owner while the order is still awaiting admin review.
create or replace function public.save_order_delivery_details(
  p_order_id uuid,
  p_district_id text,
  p_district_name text,
  p_city_id text,
  p_city_name text,
  p_postal_code text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if nullif(trim(p_district_id), '') is null
     or nullif(trim(p_city_id), '') is null
     or nullif(trim(p_city_name), '') is null
     or nullif(trim(p_postal_code), '') is null
     or trim(p_postal_code) !~ '^[0-9]{5}$' then
    raise exception 'Valid district, city and 5-digit postal code are required';
  end if;

  update public.orders
  set delivery_district_id = trim(p_district_id),
      delivery_district_name = nullif(trim(coalesce(p_district_name, '')), ''),
      delivery_city_id = trim(p_city_id),
      delivery_city_name = trim(p_city_name),
      delivery_postal_code = trim(p_postal_code),
      updated_at = now()
  where id = p_order_id
    and user_id = auth.uid()
    and status = 'pending_review';

  if not found then
    raise exception 'Order not found, not owned by this account, or no longer editable';
  end if;

  return true;
end;
$$;

revoke all on function public.save_order_delivery_details(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.save_order_delivery_details(uuid, text, text, text, text, text) to authenticated;
