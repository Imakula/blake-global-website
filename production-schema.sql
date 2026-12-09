-- Blake Global (PVT) LTD — Production database foundation
-- Version: 1.0
-- IMPORTANT:
--   1. This file is a replacement plan, not an automatic migration.
--   2. Review it before running in Supabase SQL Editor.
--   3. The existing schema.sql is intentionally left unchanged.
--   4. Frontend RPC integration is a separate next step; do not enable live checkout
--      until store.js has been updated to call place_order().

begin;

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Admin identity. Authorization is enforced by PostgreSQL RLS, never by UI.
-- ---------------------------------------------------------------------------
create or replace function public.is_blake_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) in (
    'admin.blakegloballtd@gmail.com',
    'vihangaimakula167@gmail.com'
  );
$$;

revoke all on function public.is_blake_admin() from public;
grant execute on function public.is_blake_admin() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text,
  avatar_url text,
  phone text,
  default_address text,
  role text not null default 'customer' check (role in ('customer', 'admin')),
  registered_at timestamptz not null default now(),
  last_login_at timestamptz not null default now()
);

create or replace function public.handle_user_auth()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (
    id, email, full_name, avatar_url, registered_at, last_login_at
  )
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name',
             new.raw_user_meta_data ->> 'name',
             split_part(coalesce(new.email, 'user'), '@', 1)),
    new.raw_user_meta_data ->> 'avatar_url',
    coalesce(new.created_at, now()),
    coalesce(new.last_sign_in_at, now())
  )
  on conflict (id) do update set
    email = excluded.email,
    full_name = coalesce(excluded.full_name, public.profiles.full_name),
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url),
    last_login_at = coalesce(excluded.last_login_at, public.profiles.last_login_at);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert or update of last_sign_in_at on auth.users
  for each row execute function public.handle_user_auth();

-- ---------------------------------------------------------------------------
-- Products. Internal cost is deliberately not exposed through the customer view.
-- ---------------------------------------------------------------------------
create table if not exists public.products (
  id text primary key,
  slug text not null unique,
  sku text not null unique,
  name text not null,
  category text not null,
  tagline text,
  short_desc text not null default '',
  full_desc text not null default '',
  pack_size text not null default '',
  supply_length text not null default '',
  usage_directions text not null default '',
  ingredients jsonb not null default '[]'::jsonb,
  benefits jsonb not null default '[]'::jsonb,
  warnings text,
  allergens text,
  certifications jsonb not null default '[]'::jsonb,
  image_url text not null,
  selling_price numeric(12,2) not null check (selling_price >= 0),
  cost_price numeric(12,2) not null default 0 check (cost_price >= 0),
  stock_incoming integer not null default 0 check (stock_incoming >= 0),
  stock_quantity integer not null default 0 check (stock_quantity >= 0),
  sort_order integer not null default 1,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

create or replace view public.store_products
with (security_invoker = false)
as
select
  id, slug, sku, name, category, tagline, short_desc, full_desc,
  pack_size, supply_length, usage_directions, ingredients, benefits,
  warnings, allergens, certifications, image_url, selling_price,
  stock_quantity, sort_order, is_active, updated_at
from public.products
where is_active = true;

-- ---------------------------------------------------------------------------
-- Orders and immutable item-level cost/price snapshots
-- ---------------------------------------------------------------------------
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique,
  user_id uuid not null references public.profiles(id) on delete restrict,
  user_email text not null,
  customer_name text not null,
  phone text not null,
  shipping_address text not null,
  city text not null,
  notes text,
  payment_method text not null check (payment_method in ('bank_transfer', 'cod')),
  payment_slip_url text,
  bank_reference text,
  status text not null default 'pending_review'
    check (status in ('pending_review', 'approved', 'dispatched', 'delivered', 'rejected')),
  rejection_reason text,
  courier_name text,
  courier_tracking_id text,
  total_amount numeric(12,2) not null check (total_amount >= 0),
  total_cost numeric(12,2) not null default 0 check (total_cost >= 0),
  total_profit numeric(12,2) not null default 0,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id text not null references public.products(id) on delete restrict,
  product_name text not null,
  sku text not null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  line_total numeric(12,2) not null check (line_total >= 0),
  line_profit numeric(12,2) not null
);

create index if not exists orders_user_created_idx
  on public.orders (user_id, created_at desc);
create index if not exists orders_status_created_idx
  on public.orders (status, created_at desc);
create index if not exists order_items_order_idx
  on public.order_items (order_id);

-- ---------------------------------------------------------------------------
-- Support
-- ---------------------------------------------------------------------------
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_number text not null unique,
  user_id uuid not null references public.profiles(id) on delete restrict,
  user_email text not null,
  subject text not null,
  category text not null default 'technical',
  order_number text,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high')),
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  sender_role text not null check (sender_role in ('user', 'admin')),
  sender_email text not null,
  message text not null check (length(trim(message)) > 0),
  created_at timestamptz not null default now()
);

create index if not exists tickets_user_updated_idx
  on public.support_tickets (user_id, updated_at desc);
create index if not exists ticket_messages_ticket_created_idx
  on public.ticket_messages (ticket_id, created_at);

-- ---------------------------------------------------------------------------
-- Notifications and public-safe settings
-- ---------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  user_email text not null,
  title text not null,
  message text not null,
  type text not null default 'system',
  link text not null default 'dashboard.html',
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists notifications_user_created_idx
  on public.notifications (user_id, created_at desc);

create table if not exists public.site_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.support_tickets enable row level security;
alter table public.ticket_messages enable row level security;
alter table public.notifications enable row level security;
alter table public.site_settings enable row level security;

-- Remove the known unsafe/legacy policies if this script is reviewed against
-- an existing installation. All statements are safe on a fresh project.
drop policy if exists "Public can read active products" on public.products;
drop policy if exists "Admin full access products" on public.products;
drop policy if exists "Customers can deduct stock on order" on public.products;
drop policy if exists "Users can view own profile" on public.profiles;
drop policy if exists "Users can update own profile" on public.profiles;
drop policy if exists "Admin full access profiles" on public.profiles;
drop policy if exists "Users can view own orders" on public.orders;
drop policy if exists "Users can create own orders" on public.orders;
drop policy if exists "Admin full access orders" on public.orders;
drop policy if exists "orders_admin_update" on public.orders;
drop policy if exists "Users can view own order items" on public.order_items;
drop policy if exists "Users can insert own order items" on public.order_items;
drop policy if exists "Admin full access order items" on public.order_items;
drop policy if exists "Users can view own tickets" on public.support_tickets;
drop policy if exists "Users can create own tickets" on public.support_tickets;
drop policy if exists "Admin full access tickets" on public.support_tickets;
drop policy if exists "Users can view own ticket messages" on public.ticket_messages;
drop policy if exists "Users can add ticket messages" on public.ticket_messages;
drop policy if exists "Admin full access ticket messages" on public.ticket_messages;
drop policy if exists "ticket_messages_admin_insert" on public.ticket_messages;
drop policy if exists "Users can view own notifications" on public.notifications;
drop policy if exists "Users can update own notifications" on public.notifications;
drop policy if exists "Users can insert notifications" on public.notifications;
drop policy if exists "Admin full access notifications" on public.notifications;
drop policy if exists "Public can read site settings" on public.site_settings;
drop policy if exists "Admin full access settings" on public.site_settings;
drop policy if exists "profiles_select_self_or_admin" on public.profiles;
drop policy if exists "profiles_update_self_or_admin" on public.profiles;
drop policy if exists "products_admin_all" on public.products;
drop policy if exists "orders_select_owner_or_admin" on public.orders;
drop policy if exists "orders_admin_update" on public.orders;
drop policy if exists "order_items_select_owner_or_admin" on public.order_items;
drop policy if exists "tickets_select_owner_or_admin" on public.support_tickets;
drop policy if exists "tickets_admin_update" on public.support_tickets;
drop policy if exists "ticket_messages_admin_insert" on public.ticket_messages;
drop policy if exists "ticket_messages_select_owner_or_admin" on public.ticket_messages;
drop policy if exists "notifications_select_owner_or_admin" on public.notifications;
drop policy if exists "notifications_update_owner_read_state" on public.notifications;
drop policy if exists "settings_read_public" on public.site_settings;
drop policy if exists "settings_admin_all" on public.site_settings;

create policy "profiles_select_self_or_admin" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.is_blake_admin()));
create policy "profiles_update_self_or_admin" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) or (select public.is_blake_admin()))
  with check (id = (select auth.uid()) or (select public.is_blake_admin()));

create policy "products_admin_all" on public.products
  for all to authenticated
  using ((select public.is_blake_admin()))
  with check ((select public.is_blake_admin()));

create policy "orders_select_owner_or_admin" on public.orders
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_blake_admin()));
create policy "orders_admin_update" on public.orders
  for update to authenticated
  using ((select public.is_blake_admin()))
  with check ((select public.is_blake_admin()));

create policy "order_items_select_owner_or_admin" on public.order_items
  for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_items.order_id
        and (o.user_id = (select auth.uid()) or (select public.is_blake_admin()))
    )
  );

create policy "tickets_select_owner_or_admin" on public.support_tickets
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_blake_admin()));

create policy "tickets_admin_update" on public.support_tickets
  for update to authenticated
  using ((select public.is_blake_admin()))
  with check ((select public.is_blake_admin()));

create policy "ticket_messages_admin_insert" on public.ticket_messages
  for insert to authenticated
  with check ((select public.is_blake_admin()));

create policy "ticket_messages_select_owner_or_admin" on public.ticket_messages
  for select to authenticated
  using (
    exists (
      select 1 from public.support_tickets t
      where t.id = ticket_messages.ticket_id
        and (t.user_id = (select auth.uid()) or (select public.is_blake_admin()))
    )
  );

create policy "notifications_select_owner_or_admin" on public.notifications
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_blake_admin()));
create policy "notifications_update_owner_read_state" on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "settings_read_public" on public.site_settings
  for select to anon, authenticated
  using (key in ('store_config', 'public_store_info'));

create policy "settings_admin_all" on public.site_settings
  for all to authenticated
  using ((select public.is_blake_admin()))
  with check ((select public.is_blake_admin()));

-- ---------------------------------------------------------------------------
-- Explicit grants: customers cannot write orders/items, alter stock, or change
-- their own role. Writes will be routed through checked database functions.
-- ---------------------------------------------------------------------------
revoke all on public.profiles, public.products, public.orders, public.order_items,
  public.support_tickets, public.ticket_messages, public.notifications, public.site_settings
  from anon, authenticated;

grant select on public.store_products to anon, authenticated;
grant select on public.site_settings to anon, authenticated;

grant select on public.profiles, public.products, public.orders, public.order_items,
  public.support_tickets, public.ticket_messages, public.notifications
  to authenticated;

-- Profile updates are limited to customer-editable columns. role/email/id cannot
-- be changed by a browser client.
grant update (full_name, avatar_url, phone, default_address)
  on public.profiles to authenticated;

-- Admin-only product/order/ticket/settings writes are still gated by RLS.
grant insert, update, delete on public.products, public.site_settings
  to authenticated;
grant update on public.orders, public.support_tickets, public.ticket_messages
  to authenticated;
grant update (is_read) on public.notifications to authenticated;

-- ---------------------------------------------------------------------------
-- Atomic order placement. Prices, costs, totals and stock are read from the
-- database while rows are locked; client-supplied prices are never trusted.
-- payment_slip_url stores a private bucket object path, not a public URL.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- Atomic admin support reply: update status, save message and notify the owner.
-- ---------------------------------------------------------------------------
create or replace function public.admin_reply_ticket(
  p_ticket_id uuid,
  p_message text
)
returns table (ticket_id uuid, ticket_status text)
language plpgsql
security definer
set search_path = ''
as $ticket_reply$
declare
  v_ticket public.support_tickets%rowtype;
  v_message text := trim(coalesce(p_message, ''));
begin
  if not public.is_blake_admin() then
    raise exception 'Admin access required';
  end if;
  if length(v_message) = 0 or length(v_message) > 5000 then
    raise exception 'Reply must contain 1 to 5000 characters';
  end if;

  select * into v_ticket
  from public.support_tickets
  where id = p_ticket_id
  for update;
  if not found then
    raise exception 'Support ticket not found';
  end if;

  insert into public.ticket_messages (
    ticket_id, sender_role, sender_email, message
  ) values (
    v_ticket.id, 'admin',
    lower(coalesce(auth.jwt() ->> 'email', 'admin')),
    v_message
  );

  update public.support_tickets
  set status = 'in_progress',
      updated_at = now()
  where id = v_ticket.id;

  insert into public.notifications (
    user_id, user_email, title, message, type, link
  ) values (
    v_ticket.user_id,
    v_ticket.user_email,
    'Support team replied — ' || v_ticket.ticket_number,
    left(v_message, 180),
    'ticket_reply',
    'dashboard.html?tab=tickets'
  );

  return query select v_ticket.id, 'in_progress'::text;
end;
$ticket_reply$;

revoke all on function public.admin_reply_ticket(uuid, text) from public, anon;
grant execute on function public.admin_reply_ticket(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin-only order transitions. Rejection restores stock exactly once.
-- ---------------------------------------------------------------------------
create or replace function public.admin_update_order(
  p_order_id uuid,
  p_status text,
  p_rejection_reason text,
  p_courier_name text,
  p_courier_tracking_id text
)
returns table (order_id uuid, order_number text, status text)
language plpgsql
security definer
set search_path = ''
as $admin_fn$
declare
  v_order public.orders%rowtype;
  v_changed boolean;
begin
  if not public.is_blake_admin() then
    raise exception 'Admin access required';
  end if;
  if p_status not in ('approved','dispatched','delivered','rejected') then
    raise exception 'Invalid order status';
  end if;
  if p_status = 'approved' and length(trim(coalesce(p_courier_tracking_id,''))) = 0 then
    raise exception 'Courier tracking ID is required for approval';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;
  if not found then
    raise exception 'Order not found';
  end if;

  if p_status = 'rejected' and v_order.status <> 'pending_review' then
    raise exception 'Only pending orders can be rejected';
  end if;
  if p_status = 'approved' and v_order.status not in ('pending_review','approved') then
    raise exception 'Only pending orders can be approved';
  end if;
  if p_status = 'dispatched' and v_order.status not in ('approved','dispatched') then
    raise exception 'Approve the order before dispatch';
  end if;
  if p_status = 'delivered' and v_order.status not in ('dispatched','delivered') then
    raise exception 'Dispatch the order before marking delivered';
  end if;

  v_changed := (v_order.status is distinct from p_status)
    or (v_order.courier_tracking_id is distinct from nullif(trim(coalesce(p_courier_tracking_id,'')), ''));

  if p_status = 'rejected' and v_order.status <> 'rejected' then
    update public.products p
    set stock_quantity = p.stock_quantity + restored.quantity,
        updated_at = now()
    from (
      select oi.product_id, sum(oi.quantity)::integer as quantity
      from public.order_items as oi
      where oi.order_id = v_order.id
      group by oi.product_id
    ) as restored
    where p.id = restored.product_id;
  end if;

  update public.orders
  set status = p_status,
      rejection_reason = case when p_status = 'rejected' then nullif(trim(coalesce(p_rejection_reason,'')), '') else rejection_reason end,
      courier_name = coalesce(nullif(trim(coalesce(p_courier_name,'')), ''), courier_name),
      courier_tracking_id = coalesce(nullif(trim(coalesce(p_courier_tracking_id,'')), ''), courier_tracking_id),
      approved_at = case when p_status = 'approved' then coalesce(approved_at, now()) else approved_at end,
      updated_at = now()
  where id = v_order.id;

  if v_changed or p_status = 'rejected' then
    insert into public.notifications (user_id,user_email,title,message,type,link)
    values (
      v_order.user_id,v_order.user_email,
      case when p_status = 'rejected' then 'Order ' || v_order.order_number || ' rejected'
           else 'Order ' || v_order.order_number || ' updated' end,
      case when p_status = 'rejected' then coalesce(nullif(trim(coalesce(p_rejection_reason,'')), ''),'Order verification failed.')
           else case when coalesce(nullif(trim(coalesce(p_courier_tracking_id,'')), ''),v_order.courier_tracking_id) is not null
             then 'Your order is ' || p_status || '. Courier: ' ||
               coalesce(nullif(trim(coalesce(p_courier_name,'')), ''),v_order.courier_name,'Courier') ||
               ' • Tracking ID: ' || coalesce(nullif(trim(coalesce(p_courier_tracking_id,'')), ''),v_order.courier_tracking_id)
             else 'Your order is now ' || p_status || '.' end end,
      case when p_status = 'rejected' then 'order_rejected' else 'order_status' end,
      'dashboard.html'
    );
  end if;

  return query select v_order.id,v_order.order_number,p_status;
end;
$admin_fn$;

revoke all on function public.admin_update_order(uuid,text,text,text,text) from public, anon;
grant execute on function public.admin_update_order(uuid,text,text,text,text) to authenticated;

create or replace function public.place_order(
  p_customer_name text,
  p_phone text,
  p_shipping_address text,
  p_city text,
  p_notes text,
  p_payment_method text,
  p_payment_slip_path text,
  p_bank_reference text,
  p_items jsonb
)
returns table (order_id uuid, order_number text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_order_id uuid := gen_random_uuid();
  v_order_number text;
  v_total numeric(12,2) := 0;
  v_cost numeric(12,2) := 0;
  v_item jsonb;
  v_product public.products%rowtype;
  v_qty integer;
begin
  if v_uid is null or v_email = '' then
    raise exception 'Authentication required';
  end if;
  if p_payment_method not in ('bank_transfer', 'cod') then
    raise exception 'Unsupported payment method';
  end if;
  if length(trim(coalesce(p_customer_name, ''))) not between 2 and 120
     or length(trim(coalesce(p_phone, ''))) not between 7 and 30
     or length(trim(coalesce(p_shipping_address, ''))) < 5
     or length(trim(coalesce(p_city, ''))) < 2 then
    raise exception 'Please provide valid customer and delivery details';
  end if;
  if jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 30 then
    raise exception 'Invalid order items';
  end if;
  if p_payment_method = 'bank_transfer' then
    if coalesce(p_payment_slip_path, '') = ''
       or split_part(p_payment_slip_path, '/', 1) <> v_uid::text
       or not exists (
         select 1 from storage.objects
         where bucket_id = 'payment-slips' and name = p_payment_slip_path
       ) then
      raise exception 'A valid payment slip upload is required';
    end if;
  elsif coalesce(p_payment_slip_path, '') <> '' then
    raise exception 'COD orders must not include a payment slip';
  end if;

  -- Aggregate duplicate product IDs and lock rows in stable ID order.
  for v_item in
    select jsonb_build_object(
      'product_id', e.value ->> 'product_id',
      'quantity', sum((e.value ->> 'quantity')::integer)
    )
    from jsonb_array_elements(p_items) as e(value)
    group by e.value ->> 'product_id'
    order by e.value ->> 'product_id'
  loop
    if coalesce(v_item ->> 'product_id', '') = '' then
      raise exception 'Invalid product in cart';
    end if;
    v_qty := (v_item ->> 'quantity')::integer;
    if v_qty < 1 or v_qty > 30 then
      raise exception 'Invalid product quantity';
    end if;

    select * into v_product
    from public.products
    where id = v_item ->> 'product_id' and is_active = true
    for update;

    if not found then
      raise exception 'A product is unavailable';
    end if;
    if v_product.stock_quantity < v_qty then
      raise exception 'Insufficient stock for %', v_product.name;
    end if;

    v_total := v_total + (v_product.selling_price * v_qty);
    v_cost := v_cost + (v_product.cost_price * v_qty);
  end loop;

  v_order_number := 'BG-' || to_char(now(), 'YYYY') || '-' ||
                    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.orders (
    id, order_number, user_id, user_email, customer_name, phone,
    shipping_address, city, notes, payment_method, payment_slip_url,
    bank_reference, status, total_amount, total_cost, total_profit
  )
  values (
    v_order_id, v_order_number, v_uid, v_email, trim(p_customer_name),
    trim(p_phone), trim(p_shipping_address), trim(p_city), nullif(trim(coalesce(p_notes, '')), ''),
    p_payment_method, nullif(p_payment_slip_path, ''), nullif(trim(coalesce(p_bank_reference, '')), ''),
    'pending_review', v_total, v_cost, v_total - v_cost
  );

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_qty := (v_item ->> 'quantity')::integer;
    select * into v_product
    from public.products
    where id = v_item ->> 'product_id' and is_active = true
    for update;

    insert into public.order_items (
      order_id, product_id, product_name, sku, quantity,
      unit_price, unit_cost, line_total, line_profit
    )
    values (
      v_order_id, v_product.id, v_product.name, v_product.sku, v_qty,
      v_product.selling_price, v_product.cost_price,
      v_product.selling_price * v_qty,
      (v_product.selling_price - v_product.cost_price) * v_qty
    );

    update public.products
    set stock_quantity = stock_quantity - v_qty, updated_at = now()
    where id = v_product.id;
  end loop;

  insert into public.notifications (user_id, user_email, title, message, type, link)
  values (
    v_uid, v_email, 'Order ' || v_order_number || ' placed',
    'Your order is awaiting payment review.', 'order_placed', 'dashboard.html'
  );

  update public.profiles
  set phone = trim(p_phone),
      default_address = trim(p_shipping_address) || ', ' || trim(p_city)
  where id = v_uid;

  return query select v_order_id, v_order_number;
end;
$$;

revoke all on function public.place_order(text, text, text, text, text, text, text, text, jsonb)
  from public, anon;
grant execute on function public.place_order(text, text, text, text, text, text, text, text, jsonb)
  to authenticated;


-- ---------------------------------------------------------------------------
-- Prevent administrator accounts from placing customer orders.
-- ---------------------------------------------------------------------------
create or replace function public.block_admin_customer_orders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $
begin
  if (select public.is_blake_admin()) then
    raise exception 'Admin accounts are not allowed to place orders.';
  end if;
  return new;
end;
$;

drop trigger if exists block_admin_customer_orders on public.orders;
create trigger block_admin_customer_orders
before insert on public.orders
for each row execute function public.block_admin_customer_orders();

-- ---------------------------------------------------------------------------
-- Private payment slip storage. Customers can upload only to their own folder;
-- only the owner and admins can read objects.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'payment-slips', 'payment-slips', false, 5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Anyone can view payment slips" on storage.objects;
drop policy if exists "Authenticated users can upload payment slips" on storage.objects;
drop policy if exists "payment_slips_owner_or_admin_read" on storage.objects;
drop policy if exists "payment_slips_owner_upload" on storage.objects;

create policy "payment_slips_owner_or_admin_read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-slips'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_blake_admin())
    )
  );

create policy "payment_slips_owner_upload" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'payment-slips'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ---------------------------------------------------------------------------
-- Initial VitaBlake catalogue. On re-run, preserve live stock quantities.
-- ---------------------------------------------------------------------------
insert into public.products (
  id, slug, sku, name, category, tagline, short_desc, full_desc,
  pack_size, supply_length, usage_directions, ingredients, benefits,
  warnings, allergens, certifications, image_url, selling_price, cost_price,
  stock_incoming, stock_quantity, sort_order
) values
  ('vb-001', 'vitablake-dailymax-multivitamin', 'VB001', 'VitaBlake DailyMax Multivitamin', 'Multivitamins', 'Complete Multivitamin Supplement • Daily Vitality & Immunity', 'A comprehensive daily multivitamin with a powerful, well-balanced blend of vitamins, minerals and nutrients in one convenient capsule.', 'DailyMax is a comprehensive daily multivitamin supplement designed to support any lifestyle with a powerful, well-balanced blend of essential nutrients — all in one convenient capsule. Packed with high-strength vitamins, minerals, bioflavonoids, choline, and L-glutamic acid.', '90 capsules', '3 months supply', 'Take 1 capsule daily, or as directed by a healthcare professional.', '["Vitamins A, B1, B2, B3, B5, B6, B12, C, D3 & E","Biotin, Folic Acid, Choline, PABA & Bioflavonoids","Zinc, Manganese, Potassium, Chromium & Molybdenum","L-Glutamic Acid"]'::jsonb, '["General health & immunity support (Vitamins A, B6, B12, C, D & Zinc)","Beauty support for skin, hair, nails, collagen & teeth","Energy levels & reduction of tiredness and fatigue","Mental & cognitive function support","Muscular, bone, blood & hormone health"]'::jsonb, 'Contains vitamin A. Do not take if pregnant except on medical advice.', 'No major common allergens specified on label.', '["Comprehensive Multi-Nutrient","GMP Certified","UK Manufactured"]'::jsonb, 'DailyMax.webp', 6980, 4350, 120, 84, 1),
  ('vb-002', 'vitablake-pureliver-support', 'VB002', 'VitaBlake Pureliver Support', 'Liver Health', 'Liver Support + Antioxidant Support + Nutritional Wellness', 'A unique blend of amino acids and essential vitamins designed to aid natural liver function, with choline which contributes to normal liver function.', 'The liver performs over 500 vital functions. VitaBlake Pureliver Support combines choline, amino acids, essential B vitamins, zinc, antioxidants, flavonoids, medicinal mushrooms, and botanical plant extracts inside a vegan capsule.', '60 capsules', '1 month supply', 'Take 2 capsules per day, 1 with breakfast and 1 with lunch. Not suitable for children under 12.', '["Choline","Vitamins B2, B3, B5, B6 & B12","Zinc & Amino Acids","Antioxidants, Flavonoids, Medicinal Mushrooms & Plant Extracts"]'::jsonb, '["Contributes to maintenance of normal liver function (Choline)","Supports normal immune system function","Protects cells from oxidative stress","Reduces tiredness and fatigue"]'::jsonb, 'Not suitable for children under 12.', 'No major common allergens specified on label.', '["Botanical & Mushroom Blend","GMP Certified","UK Manufactured"]'::jsonb, 'PureLiver.webp', 8200, 5100, 90, 62, 2),
  ('vb-006', 'vitablake-omega-3', 'VB006', 'VitaBlake Omega 3 Fish Oil 3000mg', 'VitaBlake Omega 3', 'Pure Omega-3. Nature. Nutrition. Wellness.', 'High-strength Omega-3 fish oil softgels providing 3000mg of fish oil per serving, typically yielding 540mg EPA and 360mg DHA.', 'Support heart, brain, and vision health with VitaBlake Omega 3 Fish Oil 3000mg. Each 3-softgel serving delivers 3000mg fish oil yielding 540mg EPA and 360mg DHA, batch-tested free from heavy metals.', '90 softgels', '1 month supply', 'Take 3 softgels daily or as directed by a healthcare professional.', '["Fish Oil 3000mg per 3 softgel serving","EPA 540mg (typical)","DHA 360mg (typical)"]'::jsonb, '["EPA & DHA contribute to normal heart function","DHA contributes to normal brain function & vision","Tested free from heavy metals"]'::jsonb, 'Do not exceed recommended dose.', 'Contains: Fish.', '["Heavy Metals Tested","GMP Certified","UK Manufactured"]'::jsonb, 'Omega3.webp', 8800, 5450, 100, 71, 3),
  ('vb-007', 'vitablake-royal-bee', 'VB007', 'VitaBlake Royal Bee Royal Jelly 600mg', 'VitaBlake Royal Bee', 'Nature''s Daily Defence — Support Your Immunity.', 'Pure royal jelly sourced from honey bees at a high 3:1 concentrate, in a vegetable capsule. 600mg royal jelly, 60 capsules.', 'Nourish your natural defences with VitaBlake Royal Bee Royal Jelly 600mg — pure royal jelly sourced from honey bees at a high 3:1 concentrate inside a vegetable capsule, rich in B vitamins, proteins, amino acids, and trace minerals.', '60 capsules', '1–2 months supply', 'Take 1–2 capsules daily with a meal.', '["Pure Royal Jelly 600mg (High 3:1 Concentrate)","Natural B Vitamins, Amino Acids & Trace Minerals","Vegetable Capsule"]'::jsonb, '["Supports everyday immune health","Boosts natural vitality & stamina","100% honey bee sourced concentrate"]'::jsonb, 'Do not exceed stated recommended dose.', 'Bee-derived ingredient (Royal Jelly).', '["100% Honey Bee Sourced","GMP Certified","UK Manufactured"]'::jsonb, 'RoyalBee.webp', 4960, 3100, 150, 112, 4),
  ('vb-004', 'vitablake-collagen-ultra', 'VB004', 'VitaBlake Collagen Ultra', 'Joint & Bone Health', 'Strong Foundations. Healthy Movement. Everyday Support.', 'A convenient daily formula with hydrolysed fish collagen, glucosamine, chondroitin, vitamin C and MSM to support bones, joints and everyday mobility.', 'Support bones, joints, cartilage and everyday mobility with hydrolysed fish collagen, glucosamine, chondroitin, vitamin C, and MSM.', '60 capsules', '2 months supply', 'Take 1 capsule per day with a meal.', '["Hydrolysed Collagen (Fish)","Glucosamine","Chondroitin","Vitamin C","MSM"]'::jsonb, '["Supports bones, joints and everyday mobility","Vitamin C contributes to normal collagen formation for cartilage & bones"]'::jsonb, 'Do not exceed stated recommended dose.', 'Contains: Fish.', '["MHRA Certified","GMP Certified","UK Manufactured"]'::jsonb, 'CollagenUltra.webp', 6100, 3800, 80, 48, 5),
  ('vb-003', 'vitablake-triaglow', 'VB003', 'VitaBlake Triaglow', 'Beauty', 'Beauty from Within • 3-in-1 Hair, Skin & Nails Formula', 'A 3-in-1 beauty formula with vitamins, minerals, OptiMSM, spirulina, bamboo and hyaluronic acid to support healthy hair, skin and nails.', 'VitaBlake Triaglow unites Biotin, Vitamin A, B2, B3, Zinc, Selenium, Iodine, Copper, OptiMSM, Spirulina, Bamboo extract, and Hyaluronic Acid for glowing skin, strong nails, and healthy hair.', '120 capsules', '40–120 days supply', 'Take 1–3 capsules daily with 2+ litres of water per day.', '["Vitamins A, B2, B3 & Biotin","Zinc, Selenium, Iodine & Copper","OptiMSM, Spirulina, Bamboo & Hyaluronic Acid"]'::jsonb, '["Supports healthy hair, glowing skin, and strong nails","3-in-1 beauty-from-within formula"]'::jsonb, 'Contains vitamin A. Consult doctor if pregnant.', 'No major common allergens specified on label.', '["OptiMSM & Hyaluronic Acid","GMP Certified","UK Manufactured"]'::jsonb, 'Triaglow.webp', 7600, 4750, 85, 54, 6),
  ('vb-005', 'vitablake-smart-kids-multivitamin', 'VB005', 'VitaBlake Smart Kids Multivitamin', 'Kids'' Health', 'Everyday Nutrition for Growing Smart Kids', 'A children''s multivitamin with essential vitamins and minerals to support any diet. Capsules can be opened and added to a meal or drink.', 'Tailored for growing children ages 4+, delivering vitamins A, B-complex, C, E, Manganese, Zinc, and Iodine. Capsules can be opened and mixed into food or drinks.', '120 capsules', '40–120 days supply', 'Take with a meal. Capsules can be opened and mixed into food/drink.', '["Vitamins A, B1, B2, B3, B5, B6, B12, C & E","Manganese, Zinc & Iodine"]'::jsonb, '["Immune system & nervous system support","Reduces tiredness & supports normal bones and vision"]'::jsonb, 'Do not exceed recommended dose.', 'No major common allergens specified on label.', '["Child Safe Formula","GMP Certified","UK Manufactured"]'::jsonb, 'SmartKids.webp', 5150, 3250, 110, 76, 7)
on conflict (id) do update set
  slug = excluded.slug, sku = excluded.sku, name = excluded.name,
  category = excluded.category, tagline = excluded.tagline,
  short_desc = excluded.short_desc, full_desc = excluded.full_desc,
  pack_size = excluded.pack_size, supply_length = excluded.supply_length,
  usage_directions = excluded.usage_directions, ingredients = excluded.ingredients,
  benefits = excluded.benefits, warnings = excluded.warnings,
  allergens = excluded.allergens, certifications = excluded.certifications,
  image_url = excluded.image_url, selling_price = excluded.selling_price,
  cost_price = excluded.cost_price, stock_incoming = excluded.stock_incoming,
  sort_order = excluded.sort_order, updated_at = now();

commit;

-- Next frontend changes required before production checkout:
-- * Read public catalogue from store_products (never products select *).
-- * Upload payment slips to a path like <auth.uid()>/slip-<uuid>.jpg.
-- * Call place_order() with product_id/quantity only.
-- * Treat RPC errors as failed orders; clear the cart only after RPC success.
-- * Use createSignedUrl() for admin/customer slip previews.
-- * Add secure RPCs for ticket creation/replies and admin order-status transitions.


-- Customer support-ticket creation: create the ticket and first message atomically.
create or replace function public.create_support_ticket(
  p_subject text,
  p_category text,
  p_order_number text,
  p_priority text,
  p_message text
)
returns table (ticket_id uuid, ticket_number text, ticket_status text)
language plpgsql
security definer
set search_path = ''
as $create_ticket$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_subject text := trim(coalesce(p_subject, ''));
  v_message text := trim(coalesce(p_message, ''));
  v_priority text := lower(trim(coalesce(p_priority, 'medium')));
  v_ticket_id uuid;
  v_ticket_number text;
begin
  if v_user_id is null or v_email = '' then
    raise exception 'Please sign in with Google before opening a support ticket';
  end if;
  if v_email in ('admin.blakegloballtd@gmail.com', 'vihangaimakula167@gmail.com') then
    raise exception 'Admin accounts cannot open support tickets';
  end if;
  if length(v_subject) = 0 or length(v_subject) > 180 then
    raise exception 'Subject must contain 1 to 180 characters';
  end if;
  if length(v_message) = 0 or length(v_message) > 5000 then
    raise exception 'Message must contain 1 to 5000 characters';
  end if;
  if v_priority not in ('low', 'medium', 'high') then
    raise exception 'Invalid ticket priority';
  end if;

  v_ticket_number := 'TKT-' || to_char(now(), 'YYYYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  insert into public.support_tickets (
    ticket_number, user_id, user_email, subject, category,
    order_number, priority, status
  ) values (
    v_ticket_number, v_user_id, v_email, v_subject,
    coalesce(nullif(trim(p_category), ''), 'technical'),
    nullif(trim(coalesce(p_order_number, '')), ''),
    v_priority, 'open'
  ) returning id into v_ticket_id;

  insert into public.ticket_messages (
    ticket_id, sender_role, sender_email, message
  ) values (v_ticket_id, 'user', v_email, v_message);

  return query select v_ticket_id, v_ticket_number, 'open'::text;
end;
$create_ticket$;

revoke all on function public.create_support_ticket(text, text, text, text, text)
from public, anon;
grant execute on function public.create_support_ticket(text, text, text, text, text)
to authenticated;
