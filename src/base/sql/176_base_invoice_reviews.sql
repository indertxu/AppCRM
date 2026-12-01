-- BASE 2026-12-01 · Billing › To invoice › "Send invoices": the last AI review of each draft is kept.
-- Additive only. One row per invoice; `sig` is a fingerprint of what was reviewed (number, dates, VAT, notes,
-- bill-to, lines). While the draft is unchanged the review shows again without asking the AI; when it changes,
-- the row no longer matches and the next review replaces it. Fixes applied from the review re-sign it.
create table if not exists public.base_invoice_reviews (
  invoice_id  uuid primary key references public.invoices(id) on delete cascade,
  tenant_id   uuid not null default current_tenant() references public.tenants(id) on delete cascade,
  sig         text not null,
  verdict     text not null default 'attention' check (verdict in ('ok', 'attention', 'stop')),
  findings    jsonb not null default '[]'::jsonb,
  model       text,
  reviewed_at timestamptz not null default now()
);
create index if not exists base_invoice_reviews_tenant on public.base_invoice_reviews (tenant_id);
alter table public.base_invoice_reviews enable row level security;
drop policy if exists tenant_isolation on public.base_invoice_reviews;
create policy tenant_isolation on public.base_invoice_reviews for all
  using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()));
grant select, insert, update, delete on public.base_invoice_reviews to authenticated;
comment on table public.base_invoice_reviews is 'BASE: the last AI review of a draft invoice (Send invoices). sig = fingerprint of the reviewed content.';
