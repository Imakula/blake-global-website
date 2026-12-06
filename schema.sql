-- Blake Global (PVT) LTD - Complete Supabase PostgreSQL Schema
-- Run this inside your Supabase Dashboard -> SQL Editor

-- Enable UUID extension
create extension if not exists "pgcrypto";

-- 1. Profiles (tracks registered Gmail users, registration date, last login, and admin role)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  full_name text,
  avatar_url text,
  phone text,
  default_address text,
  role text not null default 'customer' check (role in ('customer', 'admin')),
  registered_at timestamptz not null default now(),
  last_login_at timestamptz not null default now()
);

-- Automatically create/update profile when a user signs in via Google
create or replace function public.handle_user_auth()
returns trigger as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url, registered_at, last_login_at)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(coalesce(new.email, 'user'), '@', 1)),
    new.raw_user_meta_data->>'avatar_url',
    now(),
    now()
  )
  on conflict (id) do update set
    email = excluded.email,
    full_name = coalesce(excluded.full_name, public.profiles.full_name),
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url),
    last_login_at = now();
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_user_auth();

-- 2. Products Catalog (with cost_price for profit tracking + incoming & available stock)
create table if not exists public.products (
  id text primary key,
  slug text unique not null,
  sku text unique not null,
  name text not null,
  category text not null,
  tagline text,
  short_desc text not null,
  full_desc text not null,
  pack_size text not null,
  supply_length text not null,
  usage_directions text not null,
  ingredients jsonb not null default '[]'::jsonb,
  benefits jsonb not null default '[]'::jsonb,
  warnings text,
  allergens text,
  certifications jsonb not null default '[]'::jsonb,
  image_url text not null,
  selling_price numeric(12,2) not null,
  cost_price numeric(12,2) not null default 0,
  stock_incoming integer not null default 100,
  stock_quantity integer not null default 50,
  sort_order integer not null default 1,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

-- 3. Orders
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text unique not null,
  user_id uuid references public.profiles(id) on delete set null,
  user_email text not null,
  customer_name text not null,
  phone text not null,
  shipping_address text not null,
  city text not null,
  notes text,
  payment_method text not null check (payment_method in ('bank_transfer', 'cod', 'card_pending')),
  payment_slip_url text,
  bank_reference text,
  status text not null default 'pending_review' check (status in ('pending_review', 'approved', 'dispatched', 'delivered', 'rejected')),
  rejection_reason text,
  courier_name text,
  courier_tracking_id text,
  total_amount numeric(12,2) not null,
  total_cost numeric(12,2) not null default 0,
  total_profit numeric(12,2) not null default 0,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  updated_at timestamptz not null default now()
);

-- 4. Order Line Items
create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id text not null references public.products(id),
  product_name text not null,
  sku text not null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(12,2) not null,
  unit_cost numeric(12,2) not null,
  line_total numeric(12,2) not null,
  line_profit numeric(12,2) not null
);

-- 5. Support Tickets & Messages
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_number text unique not null,
  user_id uuid references public.profiles(id) on delete set null,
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
  message text not null,
  created_at timestamptz not null default now()
);

-- 6. User Notifications
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade,
  user_email text not null,
  title text not null,
  message text not null,
  type text not null default 'system',
  link text default '/dashboard',
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

-- 7. Site Settings (Courier URLs, Bank Details, Store Config)
create table if not exists public.site_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Storage Bucket for Bank Transfer Payment Slips
insert into storage.buckets (id, name, public)
values ('payment-slips', 'payment-slips', true)
on conflict (id) do nothing;

-- Enable Row Level Security
alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.support_tickets enable row level security;
alter table public.ticket_messages enable row level security;
alter table public.notifications enable row level security;
alter table public.site_settings enable row level security;

-- Basic RLS Policies (Server routes with service role handle admin operations)
create policy "Public can read active products" on public.products for select using (is_active = true);
create policy "Public can read site settings" on public.site_settings for select using (true);
create policy "Users can view own profile" on public.profiles for select using (auth.uid() = id);
create policy "Users can update own profile" on public.profiles for update using (auth.uid() = id);
create policy "Users can view own orders" on public.orders for select using (auth.uid() = user_id or lower(user_email) = lower(auth.jwt()->>'email'));
create policy "Users can create own orders" on public.orders for insert with check (auth.uid() = user_id);
create policy "Users can view own order items" on public.order_items for select using (
  exists (select 1 from public.orders o where o.id = order_id and (o.user_id = auth.uid() or lower(o.user_email) = lower(auth.jwt()->>'email')))
);
create policy "Users can view own tickets" on public.support_tickets for select using (auth.uid() = user_id or lower(user_email) = lower(auth.jwt()->>'email'));
create policy "Users can create own tickets" on public.support_tickets for insert with check (auth.uid() = user_id);
create policy "Users can view own ticket messages" on public.ticket_messages for select using (
  exists (select 1 from public.support_tickets t where t.id = ticket_id and (t.user_id = auth.uid() or lower(t.user_email) = lower(auth.jwt()->>'email')))
);
create policy "Users can add ticket messages" on public.ticket_messages for insert with check (
  exists (select 1 from public.support_tickets t where t.id = ticket_id and (t.user_id = auth.uid() or lower(t.user_email) = lower(auth.jwt()->>'email')))
);
create policy "Users can view own notifications" on public.notifications for select using (auth.uid() = user_id or lower(user_email) = lower(auth.jwt()->>'email'));
create policy "Users can update own notifications" on public.notifications for update using (auth.uid() = user_id or lower(user_email) = lower(auth.jwt()->>'email'));

-- Storage policies for payment slips
create policy "Anyone can view payment slips" on storage.objects for select using (bucket_id = 'payment-slips');
create policy "Authenticated users can upload payment slips" on storage.objects for insert with check (bucket_id = 'payment-slips' and auth.role() = 'authenticated');


-- ===== GitHub Pages / Client-Side Admin RLS Policies =====
-- Allows authorized Admin Google accounts (admin.blakegloballtd@gmail.com & vihangaimakula167@gmail.com)
-- to manage products, orders, tickets, users, and settings directly from admin.html

create or replace function public.is_blake_admin()
returns boolean as $$
begin
  return lower(coalesce(auth.jwt()->>'email', '')) in (
    'admin.blakegloballtd@gmail.com',
    'vihangaimakula167@gmail.com'
  );
end;
$$ language plpgsql security definer;

drop policy if exists "Admin full access profiles" on public.profiles;
create policy "Admin full access profiles" on public.profiles
  for all using (public.is_blake_admin());

drop policy if exists "Admin full access products" on public.products;
create policy "Admin full access products" on public.products
  for all using (public.is_blake_admin());

drop policy if exists "Customers can deduct stock on order" on public.products;
create policy "Customers can deduct stock on order" on public.products
  for update using (auth.role() = 'authenticated');

drop policy if exists "Admin full access orders" on public.orders;
create policy "Admin full access orders" on public.orders
  for all using (public.is_blake_admin());

drop policy if exists "Admin full access order items" on public.order_items;
create policy "Admin full access order items" on public.order_items
  for all using (public.is_blake_admin());

drop policy if exists "Users can insert own order items" on public.order_items;
create policy "Users can insert own order items" on public.order_items
  for insert with check (auth.role() = 'authenticated');

drop policy if exists "Admin full access tickets" on public.support_tickets;
create policy "Admin full access tickets" on public.support_tickets
  for all using (public.is_blake_admin());

drop policy if exists "Admin full access ticket messages" on public.ticket_messages;
create policy "Admin full access ticket messages" on public.ticket_messages
  for all using (public.is_blake_admin());

drop policy if exists "Admin full access notifications" on public.notifications;
create policy "Admin full access notifications" on public.notifications
  for all using (public.is_blake_admin());

drop policy if exists "Users can insert notifications" on public.notifications;
create policy "Users can insert notifications" on public.notifications
  for insert with check (auth.role() = 'authenticated');

drop policy if exists "Admin full access settings" on public.site_settings;
create policy "Admin full access settings" on public.site_settings
  for all using (public.is_blake_admin());
