-- 180 · BASE · Marketing › E-mail › Clickstein — the brain's memory (2026-12-03)
-- Every "Explain" is kept: the next one starts from the last one and only adds what the new campaigns teach
-- (confirmed / new / revised / dropped), so the analysis gets better each time instead of starting from zero.
-- Plans ("Create") read the latest one too. Additive; safe to run twice.
create table if not exists public.mk_brain_notes (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null default current_tenant() references public.tenants(id) on delete cascade,
  kind       text not null default 'explain',
  version    integer not null default 1,
  body       jsonb not null,                 -- { headline, wins[], flops[], next[], watch[], changes[] }
  basis      jsonb not null default '{}',    -- { campaigns, delivered, last_at, open, click, reply }
  model      text,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists mk_brain_notes_tenant_idx on public.mk_brain_notes (tenant_id, kind, created_at desc);
alter table public.mk_brain_notes enable row level security;
drop policy if exists tenant_isolation on public.mk_brain_notes;
create policy tenant_isolation on public.mk_brain_notes for all
  using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()));
grant select, insert on public.mk_brain_notes to authenticated;
