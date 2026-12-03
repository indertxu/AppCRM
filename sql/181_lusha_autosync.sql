-- =====================================================================
-- 181 · Lusha AutoSync (Enterprise, 2026-12-03)
--   Our own version of Lusha's "CRM AutoSync" (which only works with Salesforce / HubSpot):
--   a workflow picks contacts (everyone, people on open deals, client contacts, or a marketing list),
--   checks the ones not checked for a while against Lusha (edge function lusha, action sync_run),
--   and keeps what changed — a new job title, company, LinkedIn, city, country, and e-mails / phones
--   when the workflow pays to reveal them — as changes to review. Nothing is written to a contact
--   until someone applies the change.
--
--   · lusha_sync_rules     the workflows (scope, what to compare, how often, how many per run)
--   · lusha_sync_runs      every run: checked, found, changes, credits, error
--   · lusha_sync_changes   one changed field of one contact: pending → applied / dismissed
--   · lusha_contact_checks when each contact was last checked (so a run takes the oldest first)
--   · lusha_sync_candidates(rule, limit)   the contacts a run should check, oldest check first
--   · lusha_sync_due()     hourly (pg_cron): asks the edge function to run the workflows that are due
-- Additive, safe to run more than once.
-- =====================================================================
begin;

create table if not exists public.lusha_sync_rules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  name text not null default 'Keep contacts up to date',
  active boolean not null default true,
  scope text not null default 'open_deals' check (scope in ('all', 'open_deals', 'clients', 'list')),
  list_id uuid references public.marketing_lists(id) on delete set null,
  fields text[] not null default array['position', 'company', 'linkedin', 'city', 'country'],
  reveal text[] not null default '{}'::text[],
  stale_days int not null default 90 check (stale_days between 7 and 730),
  max_per_run int not null default 100 check (max_per_run between 10 and 1000),
  cadence text not null default 'weekly' check (cadence in ('weekly', 'monthly', 'manual')),
  last_run_at timestamptz,
  next_run_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lusha_sync_rules_tenant on public.lusha_sync_rules (tenant_id);
create index if not exists lusha_sync_rules_due on public.lusha_sync_rules (next_run_at) where active;

create table if not exists public.lusha_sync_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  rule_id uuid references public.lusha_sync_rules(id) on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  checked int not null default 0,
  found int not null default 0,
  changes int not null default 0,
  credits numeric not null default 0,
  error text,
  started_by uuid
);
create index if not exists lusha_sync_runs_tenant on public.lusha_sync_runs (tenant_id, started_at desc);

create table if not exists public.lusha_sync_changes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  run_id uuid references public.lusha_sync_runs(id) on delete set null,
  rule_id uuid references public.lusha_sync_rules(id) on delete set null,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  field text not null,
  old_value text,
  new_value text not null,
  detail text,
  status text not null default 'pending' check (status in ('pending', 'applied', 'dismissed')),
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists lusha_sync_changes_open on public.lusha_sync_changes (tenant_id, status, created_at desc);
create index if not exists lusha_sync_changes_contact on public.lusha_sync_changes (contact_id, field);

create table if not exists public.lusha_contact_checks (
  contact_id uuid primary key references public.contacts(id) on delete cascade,
  tenant_id uuid,
  checked_at timestamptz not null default now(),
  found boolean not null default false,
  lusha_id text
);
create index if not exists lusha_contact_checks_tenant on public.lusha_contact_checks (tenant_id, checked_at);

-- tenant on insert, row-level security (the edge function works with the service role)
do $$
declare t text;
begin
  foreach t in array array['lusha_sync_rules', 'lusha_sync_runs', 'lusha_sync_changes', 'lusha_contact_checks'] loop
    if to_regprocedure('public.set_tenant_id()') is not null then
      execute format('drop trigger if exists trg_set_tenant on public.%I', t);
      execute format('create trigger trg_set_tenant before insert on public.%I for each row execute function set_tenant_id()', t);
    end if;
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists tenant_all on public.%I', t);
    execute format('create policy tenant_all on public.%I for all to authenticated using (tenant_id = public.current_tenant()) with check (tenant_id is null or tenant_id = public.current_tenant())', t);
  end loop;
end $$;

/** The contacts of a marketing list: its members (a fixed list) or who its rules pick now (a dynamic one);
 *  a list of companies gives the people of those companies. */
create or replace function public.lusha_list_contacts(p_tenant uuid, p_list uuid) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare l record; ids uuid[];
begin
  select id, entity, kind, definition into l from public.marketing_lists where id = p_list and tenant_id = p_tenant;
  if l.id is null then return '{}'::uuid[]; end if;
  if l.kind = 'static' then
    select array_agg(distinct x) into ids from (
      select m.contact_id as x from public.marketing_list_members m where m.list_id = l.id and m.contact_id is not null
      union
      select cc.contact_id from public.marketing_list_members m join public.company_contacts cc on cc.company_id = m.company_id
       where m.list_id = l.id and m.company_id is not null) z;
  elsif l.entity = 'companies' then
    select array_agg(distinct cc.contact_id) into ids
      from public.mk_list_ids(p_tenant, 'companies', l.definition) co(id) join public.company_contacts cc on cc.company_id = co.id;
  else
    select array_agg(x) into ids from public.mk_list_ids(p_tenant, 'contacts', l.definition) x;
  end if;
  return coalesce(ids, '{}'::uuid[]);
end $$;
revoke all on function public.lusha_list_contacts(uuid, uuid) from public, anon, authenticated;

/** The contacts a run of a workflow checks: in its scope, with something Lusha can find them by
 *  (an e-mail, a LinkedIn profile, or a full name), not checked in `stale_days`; never checked first. */
create or replace function public.lusha_sync_candidates(p_rule uuid, p_limit int default null) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare r record; ids uuid[]; lim int; lst uuid[];
begin
  select * into r from public.lusha_sync_rules where id = p_rule;
  if r.id is null then return '{}'::uuid[]; end if;
  lim := least(greatest(coalesce(p_limit, r.max_per_run, 100), 1), 1000);
  lst := case when r.scope = 'list' and r.list_id is not null then public.lusha_list_contacts(r.tenant_id, r.list_id) else '{}'::uuid[] end;
  select array_agg(id) into ids from (
    select c.id
      from public.contacts c
      left join public.lusha_contact_checks k on k.contact_id = c.id
     where c.tenant_id = r.tenant_id
       and (k.checked_at is null or k.checked_at < now() - make_interval(days => r.stale_days))
       and (btrim(coalesce(c.email, '')) ~ '@' or btrim(coalesce(c.linkedin, '')) <> ''
            or (btrim(coalesce(c.first_name, '')) <> '' and btrim(coalesce(c.last_name, '')) <> ''))
       and (
         r.scope = 'all'
         or (r.scope = 'list' and c.id = any(lst))
         or (r.scope = 'open_deals' and exists (
               select 1 from public.tracking_contacts tc join public.trackings t on t.id = tc.tracking_id
                where tc.contact_id = c.id and t.tenant_id = r.tenant_id and coalesce(t.status, 'active') in ('active', 'paused')))
         or (r.scope = 'clients' and exists (
               select 1 from public.company_contacts cc join public.clients cl on cl.company_id = cc.company_id
                where cc.contact_id = c.id and cl.tenant_id = r.tenant_id and coalesce(cl.status, '') <> 'churned'))
       )
     order by k.checked_at nulls first, c.id
     limit lim) z;
  return coalesce(ids, '{}'::uuid[]);
end $$;
revoke all on function public.lusha_sync_candidates(uuid, int) from public, anon, authenticated;

/** How many contacts a workflow would check now (for the workflow card; the caller's own tenant only). */
create or replace function public.lusha_sync_count(p_rule uuid) returns int
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  select tenant_id into t from public.lusha_sync_rules where id = p_rule;
  if t is null or t is distinct from public.current_tenant() then return null; end if;
  return coalesce(array_length(public.lusha_sync_candidates(p_rule, 1000), 1), 0);
end $$;
grant execute on function public.lusha_sync_count(uuid) to authenticated;

/** Hourly: the edge function runs every workflow whose time has come (the same key as customer success). */
create or replace function public.lusha_sync_due()
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare k text; u text; a text;
begin
  if not exists (select 1 from public.lusha_sync_rules where active and cadence <> 'manual' and next_run_at <= now()) then return null; end if;
  select key, functions_url, anon_key into k, u, a from public.cs_cron_key where id = 1;
  if k is null or u is null or a is null then return null; end if;
  return net.http_post(
    url := u || '/lusha',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
    body := jsonb_build_object('action', 'cron'),
    timeout_milliseconds := 150000);
end $$;
revoke all on function public.lusha_sync_due() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'lusha-sync-hourly') then perform cron.unschedule('lusha-sync-hourly'); end if;
  perform cron.schedule('lusha-sync-hourly', '17 * * * *', 'select public.lusha_sync_due()');
end $$;

notify pgrst, 'reload schema';
commit;
