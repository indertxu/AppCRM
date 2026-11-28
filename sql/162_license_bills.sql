-- 162 · License billing (Enterprise · Billing › Licenses)
-- One row per billing period of a recurring signed product (client_products): what was billed for it, when,
-- under which number, and whether it was paid. Periods without a row are simply "to bill".
create table if not exists public.license_bills (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null default current_tenant(),
  client_product_id uuid not null references public.client_products(id) on delete cascade,
  client_id         uuid,
  period_start      date not null,
  period_end        date,
  amount            numeric not null default 0,
  status            text not null default 'sent' check (status in ('to_bill', 'sent', 'paid', 'skipped')),
  number            text,
  issued_on         date,
  sent_at           timestamptz,
  paid_at           timestamptz,
  note              text,
  created_by        uuid default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (client_product_id, period_start)
);
create index if not exists license_bills_tenant_idx on public.license_bills (tenant_id, period_start);
create index if not exists license_bills_client_idx on public.license_bills (client_id);

alter table public.license_bills enable row level security;
drop policy if exists license_bills_select on public.license_bills;
create policy license_bills_select on public.license_bills for select using (tenant_id = (select current_tenant()));
drop policy if exists license_bills_insert on public.license_bills;
create policy license_bills_insert on public.license_bills for insert with check (tenant_id = (select current_tenant()));
drop policy if exists license_bills_update on public.license_bills;
create policy license_bills_update on public.license_bills for update using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()));
drop policy if exists license_bills_delete on public.license_bills;
create policy license_bills_delete on public.license_bills for delete using (tenant_id = (select current_tenant()));
