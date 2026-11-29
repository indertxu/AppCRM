-- =====================================================================
-- 164 · BASE · Physical products: stock and deliveries (shipments)
--
--   products (+ columns)  ships (true = a physical thing that is sent), sku,
--                         weight_kg, size_cm ("40×30×12"), reorder_level,
--                         lead_time_days (supplier → our warehouse).
--   warehouses            where stock sits and shipments leave from.
--   stock_moves           every unit in or out (+ receipt / return / adjustment,
--                         − shipment); product_stock adds them up.
--   shipments             one delivery to a client: carrier, tracking number,
--                         status, address, dates (planned / shipped / ETA /
--                         delivered), who signed, cost and what was charged.
--                         Linked to the sale (client_products) and invoice.
--   shipment_lines        what's in the box (product, quantity, serial numbers).
--   shipment_events       the tracking timeline (status, place, note, time).
--   product_stock (view)  on hand / reserved (in shipments not yet sent) /
--                         available, per product and warehouse.
-- Additive only. Base only for now: Enterprise doesn't read these tables.
-- =====================================================================

alter table public.products add column if not exists ships boolean not null default false;
alter table public.products add column if not exists sku text;
alter table public.products add column if not exists weight_kg numeric;
alter table public.products add column if not exists size_cm text;
alter table public.products add column if not exists reorder_level numeric;
alter table public.products add column if not exists lead_time_days integer;

create table if not exists public.warehouses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  code text,
  -- { street, number, postalCode, city, country }
  address jsonb not null default '{}'::jsonb,
  is_default boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists warehouses_tenant on public.warehouses (tenant_id);

create table if not exists public.shipments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  number text,                                              -- SHP-2026-0001
  client_id uuid references public.clients(id) on delete set null,
  client_product_id uuid references public.client_products(id) on delete set null,
  invoice_id uuid references public.invoices(id) on delete set null,
  warehouse_id uuid references public.warehouses(id) on delete set null,
  status text not null default 'draft' check (status in
    ('draft', 'ready', 'picked', 'in_transit', 'out_for_delivery', 'delivered', 'exception', 'returned', 'cancelled')),
  carrier text,                                             -- SEUR, MRW, DHL Express, Correos Express, UPS, DB Schenker…
  service text,                                             -- 24h, 48h, Express, Freight (pallet)…
  tracking_number text,
  tracking_url text,
  -- { name, street, number, postalCode, city, country, details }
  ship_to jsonb not null default '{}'::jsonb,
  contact_name text,
  contact_email text,
  contact_phone text,
  packages integer not null default 1,
  weight_kg numeric,
  shipping_cost numeric not null default 0,                 -- what the carrier charges us
  shipping_charged numeric not null default 0,              -- what we bill the client for it
  currency text not null default 'EUR',
  planned_ship_date date,
  shipped_at timestamptz,
  eta date,
  delivered_at timestamptz,
  signed_by text,
  issue text,                                               -- why it's in exception / returned
  notes text,
  owner_id uuid references public.profiles(id) on delete set null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists shipments_tenant on public.shipments (tenant_id, created_at desc);
create index if not exists shipments_client on public.shipments (client_id);
create index if not exists shipments_status on public.shipments (tenant_id, status);

create table if not exists public.shipment_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  shipment_id uuid not null references public.shipments(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  description text not null default '',
  quantity numeric not null default 1,
  serial_numbers text[] not null default '{}',
  sort integer not null default 0
);
create index if not exists shipment_lines_shipment on public.shipment_lines (shipment_id);

create table if not exists public.shipment_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  shipment_id uuid not null references public.shipments(id) on delete cascade,
  at timestamptz not null default now(),
  status text not null,
  location text,
  note text,
  created_by uuid default auth.uid()
);
create index if not exists shipment_events_shipment on public.shipment_events (shipment_id, at);

create table if not exists public.stock_moves (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  warehouse_id uuid references public.warehouses(id) on delete set null,
  quantity numeric not null,                                -- + in, − out
  reason text not null default 'adjustment' check (reason in ('receipt', 'shipment', 'return', 'adjustment')),
  shipment_id uuid references public.shipments(id) on delete set null,
  reference text,                                           -- supplier PO, count sheet…
  unit_cost numeric,
  at timestamptz not null default now(),
  note text,
  created_by uuid default auth.uid()
);
create index if not exists stock_moves_product on public.stock_moves (tenant_id, product_id, at);

-- the company only sees its own rows; the tenant is filled in on insert
do $$
declare t text;
begin
  foreach t in array array['warehouses', 'shipments', 'shipment_lines', 'shipment_events', 'stock_moves'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format('create policy tenant_isolation on public.%I for all using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()))', t);
    execute format('drop trigger if exists trg_set_tenant on public.%I', t);
    execute format('create trigger trg_set_tenant before insert on public.%I for each row execute function set_tenant_id()', t);
  end loop;
end $$;

-- stock per product and warehouse: on hand (all moves), reserved (lines of shipments
-- not sent yet), available = on hand − reserved. Runs as the caller (RLS applies).
create or replace view public.product_stock with (security_invoker = true) as
with moves as (
  select tenant_id, product_id, warehouse_id, sum(quantity) on_hand, max(at) last_move
  from public.stock_moves group by 1, 2, 3
), held as (
  select s.tenant_id, l.product_id, s.warehouse_id, sum(l.quantity) reserved
  from public.shipment_lines l join public.shipments s on s.id = l.shipment_id
  where s.status in ('draft', 'ready', 'picked') group by 1, 2, 3
)
select coalesce(m.tenant_id, h.tenant_id) tenant_id, coalesce(m.product_id, h.product_id) product_id,
       coalesce(m.warehouse_id, h.warehouse_id) warehouse_id,
       coalesce(m.on_hand, 0) on_hand, coalesce(h.reserved, 0) reserved,
       coalesce(m.on_hand, 0) - coalesce(h.reserved, 0) available, m.last_move
from moves m full join held h on h.product_id = m.product_id and h.warehouse_id is not distinct from m.warehouse_id and h.tenant_id = m.tenant_id;
grant select on public.product_stock to authenticated;
