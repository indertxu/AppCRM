-- 189 (Base): Settings › Your account › About your company — the company in its own words (website, what it does,
-- mission, goal, who it sells to). Everyone in the company reads it (Maya uses it to fill in fields); the boss edits it.
-- Additive, safe to run twice.
create table if not exists public.company_about (
  tenant_id  uuid primary key references public.tenants(id) on delete cascade,
  website    text,
  about      text,
  mission    text,
  goal       text,
  customers  text,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
alter table public.company_about enable row level security;
drop policy if exists company_about_read on public.company_about;
create policy company_about_read on public.company_about for select
  using (tenant_id = (select public.current_tenant()) or (select public.is_superadmin()));
drop policy if exists company_about_boss_ins on public.company_about;
create policy company_about_boss_ins on public.company_about for insert
  with check (tenant_id = (select public.current_tenant()) and lower(coalesce((select public.my_role()), '')) = 'boss');
drop policy if exists company_about_boss_upd on public.company_about;
create policy company_about_boss_upd on public.company_about for update
  using (tenant_id = (select public.current_tenant()) and lower(coalesce((select public.my_role()), '')) = 'boss')
  with check (tenant_id = (select public.current_tenant()) and lower(coalesce((select public.my_role()), '')) = 'boss');
grant select, insert, update on public.company_about to authenticated;
