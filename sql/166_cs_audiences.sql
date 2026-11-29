-- =====================================================================
-- 166 · Customer success › E-mails › Audiences (Enterprise, 2026-11-29)
--   · cs_audiences   a saved audience for campaigns and sequences:
--       kind 'rules'  → who it is by rule (priorities, health, client types, picked clients) — `rules` holds
--                       the same shape as cs_sequences.audience (priorities / types / health / clients / exclude)
--       kind 'people' → a fixed list of people (`members`: [{client_id, email, name}]), e.g. made from a sent
--                       campaign ("everyone who replied to e-mail 2"); `source_sequence_id` + `source_filter`
--                       say where and how it was made
--   Using one in a campaign copies it into that campaign's audience (cs_sequences.audience gets
--   audience_id / audience_name for the label); the engine is unchanged.
-- Additive, safe to run more than once.
-- =====================================================================
begin;

create table if not exists public.cs_audiences (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  name text not null default 'New audience',
  description text,
  kind text not null default 'rules' check (kind in ('rules', 'people')),
  rules jsonb not null default '{}'::jsonb,
  members jsonb not null default '[]'::jsonb,
  source_sequence_id uuid references public.cs_sequences(id) on delete set null,
  source_filter jsonb,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cs_audiences_tenant on public.cs_audiences (tenant_id, created_at desc);

do $$ begin
  if to_regprocedure('public.set_tenant_id()') is not null then
    drop trigger if exists trg_set_tenant on public.cs_audiences;
    create trigger trg_set_tenant before insert on public.cs_audiences for each row execute function set_tenant_id();
  end if;
end $$;
alter table public.cs_audiences enable row level security;
drop policy if exists tenant_all on public.cs_audiences;
create policy tenant_all on public.cs_audiences for all to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id is null or tenant_id = public.current_tenant());
grant select, insert, update, delete on public.cs_audiences to authenticated;

notify pgrst, 'reload schema';
commit;
