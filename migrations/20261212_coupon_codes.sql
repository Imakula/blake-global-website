-- Blake Global coupon codes: 20% off the complete bill, including delivery.
begin;

alter table public.orders
  add column if not exists subtotal_amount numeric(12,2) not null default 0,
  add column if not exists delivery_fee numeric(12,2) not null default 250,
  add column if not exists discount_amount numeric(12,2) not null default 0,
  add column if not exists coupon_code text;

-- Preserve historical order totals: delivery was not charged in the old checkout.
update public.orders
set subtotal_amount = total_amount, delivery_fee = 0
where subtotal_amount = 0 and discount_amount = 0 and total_amount > 0;

create table if not exists public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  discount_percent numeric(5,2) not null check (discount_percent > 0 and discount_percent <= 100),
  is_active boolean not null default true,
  valid_from timestamptz not null default now(),
  valid_until timestamptz,
  usage_limit integer check (usage_limit is null or usage_limit > 0),
  usage_count integer not null default 0 check (usage_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint coupons_code_format check (code = upper(trim(code)) and code ~ '^[A-Z0-9_-]{3,32}$')
);

alter table public.coupons enable row level security;
drop policy if exists "Active coupons can be read by customers" on public.coupons;
create policy "Active coupons can be read by customers" on public.coupons
  for select to authenticated using (is_active = true and public.is_blake_admin() = false);
drop policy if exists "Admins manage coupons" on public.coupons;
create policy "Admins manage coupons" on public.coupons
  for all to authenticated using (public.is_blake_admin())
  with check (public.is_blake_admin());

insert into public.coupons (code, discount_percent, is_active)
values ('BLAKE20', 20, true)
on conflict (code) do update set
  discount_percent = excluded.discount_percent,
  is_active = true,
  updated_at = now();

create or replace function public.verify_coupon(
  p_code text,
  p_subtotal numeric,
  p_delivery_fee numeric default 250
)
returns table (
  coupon_code text,
  discount_percent numeric,
  subtotal_amount numeric,
  delivery_fee numeric,
  discount_amount numeric,
  total_amount numeric
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_coupon public.coupons%rowtype;
  v_subtotal numeric(12,2) := round(greatest(coalesce(p_subtotal, 0), 0), 2);
  v_delivery numeric(12,2) := round(greatest(coalesce(p_delivery_fee, 250), 0), 2);
  v_discount numeric(12,2);
begin
  if auth.uid() is null or public.is_blake_admin() then
    raise exception 'Please sign in with a customer account to use a coupon.';
  end if;
  if length(trim(coalesce(p_code, ''))) = 0 or v_subtotal <= 0 then
    raise exception 'Enter a valid coupon code.';
  end if;

  select * into v_coupon
  from public.coupons c
  where c.code = upper(trim(p_code))
    and c.is_active = true
    and c.valid_from <= now()
    and (c.valid_until is null or c.valid_until > now())
    and (c.usage_limit is null or c.usage_count < c.usage_limit);

  if not found then
    raise exception 'Invalid, expired, or unavailable coupon code.';
  end if;

  v_discount := round((v_subtotal + v_delivery) * v_coupon.discount_percent / 100, 2);
  return query select v_coupon.code, v_coupon.discount_percent, v_subtotal, v_delivery,
    v_discount, greatest(v_subtotal + v_delivery - v_discount, 0);
end;
$$;

revoke all on function public.verify_coupon(text, numeric, numeric) from public, anon;
grant execute on function public.verify_coupon(text, numeric, numeric) to authenticated;

drop function if exists public.place_order(text, text, text, text, text, text, text, text, jsonb);
drop function if exists public.place_order(text, text, text, text, text, text, text, text, jsonb, text);

create function public.place_order(
  p_customer_name text,
  p_phone text,
  p_shipping_address text,
  p_city text,
  p_notes text,
  p_payment_method text,
  p_payment_slip_path text,
  p_bank_reference text,
  p_items jsonb,
  p_coupon_code text default ''
)
returns table (
  order_id uuid,
  order_number text,
  subtotal_amount numeric,
  delivery_fee numeric,
  discount_amount numeric,
  total_amount numeric,
  coupon_code text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_order_id uuid := gen_random_uuid();
  v_order_number text;
  v_subtotal numeric(12,2) := 0;
  v_delivery numeric(12,2) := 250;
  v_discount numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_cost numeric(12,2) := 0;
  v_coupon public.coupons%rowtype;
  v_coupon_code text := nullif(upper(trim(coalesce(p_coupon_code, ''))), '');
  v_item jsonb;
  v_product public.products%rowtype;
  v_qty integer;
begin
  if v_uid is null or v_email = '' then raise exception 'Authentication required'; end if;
  if public.is_blake_admin() then raise exception 'Admin accounts are not allowed to place orders.'; end if;
  if p_payment_method not in ('bank_transfer', 'cod') then raise exception 'Unsupported payment method'; end if;
  if length(trim(coalesce(p_customer_name, ''))) not between 2 and 120
     or length(trim(coalesce(p_phone, ''))) not between 7 and 30
     or length(trim(coalesce(p_shipping_address, ''))) < 5
     or length(trim(coalesce(p_city, ''))) < 2 then
    raise exception 'Please provide valid customer and delivery details';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 30 then raise exception 'Invalid order items'; end if;

  if p_payment_method = 'bank_transfer' then
    if coalesce(p_payment_slip_path, '') = ''
       or split_part(p_payment_slip_path, '/', 1) <> v_uid::text
       or not exists (select 1 from storage.objects where bucket_id = 'payment-slips' and name = p_payment_slip_path) then
      raise exception 'A valid payment slip upload is required';
    end if;
  elsif coalesce(p_payment_slip_path, '') <> '' then
    raise exception 'COD orders must not include a payment slip';
  end if;

  for v_item in
    select jsonb_build_object('product_id', e.value ->> 'product_id',
      'quantity', sum((e.value ->> 'quantity')::integer))
    from jsonb_array_elements(p_items) as e(value)
    group by e.value ->> 'product_id'
    order by e.value ->> 'product_id'
  loop
    if coalesce(v_item ->> 'product_id', '') = '' then raise exception 'Invalid product in cart'; end if;
    v_qty := (v_item ->> 'quantity')::integer;
    if v_qty < 1 or v_qty > 30 then raise exception 'Invalid product quantity'; end if;
    select * into v_product from public.products
      where id = v_item ->> 'product_id' and is_active = true for update;
    if not found then raise exception 'A product is unavailable'; end if;
    if v_product.stock_quantity < v_qty then raise exception 'Insufficient stock for %', v_product.name; end if;
    v_subtotal := v_subtotal + (v_product.selling_price * v_qty);
    v_cost := v_cost + (v_product.cost_price * v_qty);
  end loop;

  if v_coupon_code is not null then
    select * into v_coupon from public.coupons
    where code = v_coupon_code and is_active = true
      and valid_from <= now() and (valid_until is null or valid_until > now())
      and (usage_limit is null or usage_count < usage_limit)
    for update;
    if not found then raise exception 'Invalid, expired, or unavailable coupon code.'; end if;
    v_discount := round((v_subtotal + v_delivery) * v_coupon.discount_percent / 100, 2);
  end if;

  v_total := greatest(v_subtotal + v_delivery - v_discount, 0);
  v_order_number := 'BG-' || to_char(now(), 'YYYY') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.orders (
    id, order_number, user_id, user_email, customer_name, phone,
    shipping_address, city, notes, payment_method, payment_slip_url,
    bank_reference, status, subtotal_amount, delivery_fee, discount_amount,
    coupon_code, total_amount, total_cost, total_profit
  ) values (
    v_order_id, v_order_number, v_uid, v_email, trim(p_customer_name),
    trim(p_phone), trim(p_shipping_address), trim(p_city),
    nullif(trim(coalesce(p_notes, '')), ''), p_payment_method,
    nullif(p_payment_slip_path, ''), nullif(trim(coalesce(p_bank_reference, '')), ''),
    'pending_review', v_subtotal, v_delivery, v_discount, v_coupon_code,
    v_total, v_cost, v_total - v_cost
  );

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_qty := (v_item ->> 'quantity')::integer;
    select * into v_product from public.products
      where id = v_item ->> 'product_id' and is_active = true for update;
    insert into public.order_items (
      order_id, product_id, product_name, sku, quantity,
      unit_price, unit_cost, line_total, line_profit
    ) values (
      v_order_id, v_product.id, v_product.name, v_product.sku, v_qty,
      v_product.selling_price, v_product.cost_price,
      v_product.selling_price * v_qty, (v_product.selling_price - v_product.cost_price) * v_qty
    );
    update public.products set stock_quantity = stock_quantity - v_qty, updated_at = now()
      where id = v_product.id;
  end loop;

  if v_coupon_code is not null then
    update public.coupons set usage_count = usage_count + 1, updated_at = now()
      where id = v_coupon.id;
  end if;

  insert into public.notifications (user_id, user_email, title, message, type, link)
  values (v_uid, v_email, 'Order ' || v_order_number || ' placed',
    'Your order is awaiting payment review.', 'order_placed', 'dashboard.html');

  update public.profiles set phone = trim(p_phone),
    default_address = trim(p_shipping_address) || ', ' || trim(p_city)
    where id = v_uid;

  return query select v_order_id, v_order_number, v_subtotal, v_delivery,
    v_discount, v_total, coalesce(v_coupon_code, '');
end;
$$;

revoke all on function public.place_order(text, text, text, text, text, text, text, text, jsonb, text)
  from public, anon;
grant execute on function public.place_order(text, text, text, text, text, text, text, text, jsonb, text)
  to authenticated;

commit;
