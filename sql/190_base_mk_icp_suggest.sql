-- 190 (Base): Find people › Who to find — Maya's last proposal (roles, countries, sizes, sector words, competitors),
-- one per company, so the next search reuses it without spending AI again. Additive, safe to run twice.
-- Applied in Supabase 2026-12-07.
create table if not exists public.mk_icp_suggest (
  tenant_id  uuid primary key default public.current_tenant() references public.tenants(id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
alter table public.mk_icp_suggest alter column tenant_id set default public.current_tenant();
alter table public.mk_icp_suggest enable row level security;
drop policy if exists mk_icp_suggest_tenant on public.mk_icp_suggest;
create policy mk_icp_suggest_tenant on public.mk_icp_suggest for all
  using (tenant_id = (select public.current_tenant()))
  with check (tenant_id = (select public.current_tenant()));
grant select, insert, update on public.mk_icp_suggest to authenticated;
