-- =====================================================================
-- 185 · Maya › Prospecting (Enterprise, 2026-12-05)
--   Maya finds new people to write to by herself, spending as few Lusha credits as possible:
--     1. target companies — found on the public web by the AI (ai-gateway mk_prospect_web: company websites,
--        directories, the public customer stories of competitors) or added by hand → mk_prospect_accounts;
--     2. people — Lusha's prospecting search (a PREVIEW: names, titles, company, whether an e-mail exists — no
--        credits) for the plan's roles, countries, company sizes and sector words, and at the target companies;
--     3. a quality score and tier for each (A / B / C: role, seniority, e-mail available and verified, country, sector);
--     4. reveal (the only step that costs credits) the best tiers first, within the plan's monthly credit budget;
--     5. import them into the CRM (contacts + companies + the plan's list) so series and campaigns can use them.
--   The edge function lusha does 2–5 (action prospect_run, and prospect_due every hour for plans that are on).
--   No personal data is scraped from social networks: people come from Lusha (a licensed data provider).
--
--   · mk_prospect_plans     who to find, credit budget per month, which tiers to reveal, cadence, list, cursor
--   · mk_prospect_accounts  target companies (web / manual / lusha), with why they fit
--   · mk_prospects          every person seen once per tenant (lusha id), score, tier, status, e-mail when revealed
--   · mk_prospect_runs      one row per run: looked at, new, revealed, imported, credits, error
--   · mk_inbound            Maya › Inbound leads: the list every form answer also joins (trigger on mk_form_responses)
-- Additive only. Safe to run twice.
-- =====================================================================

create table if not exists public.mk_prospect_plans (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid,
  name            text not null default 'Prospecting',
  status          text not null default 'draft' check (status in ('draft', 'active', 'paused')),
  icp             jsonb not null default '{}'::jsonb,   -- { titles[], countries[], sizes[], keywords[], competitors[], notes }
  monthly_credits int  not null default 0 check (monthly_credits >= 0),   -- 0 = find and score only, never reveal
  reveal_tiers    text[] not null default '{A}',
  per_run         int  not null default 200 check (per_run between 25 and 1000),
  cadence         text not null default 'weekly' check (cadence in ('manual', 'daily', 'weekly')),
  list_id         uuid references public.marketing_lists (id) on delete set null,
  cursor          jsonb not null default '{}'::jsonb,   -- where Lusha's search goes on from
  next_run_at     timestamptz,
  last_run_at     timestamptz,
  last_error      text,
  created_by      uuid default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists mk_prospect_plans_tenant on public.mk_prospect_plans (tenant_id);
create index if not exists mk_prospect_plans_due on public.mk_prospect_plans (next_run_at) where status = 'active';

create table if not exists public.mk_prospect_accounts (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid,
  plan_id     uuid not null references public.mk_prospect_plans (id) on delete cascade,
  name        text not null,
  domain      text,
  country     text,
  city        text,
  sector      text,
  size        text,
  why         text,
  source      text not null default 'manual' check (source in ('web', 'manual', 'lusha')),
  source_url  text,
  fit         int,
  verified    boolean not null default false,
  status      text not null default 'target' check (status in ('target', 'excluded')),
  people      int not null default 0,
  created_at  timestamptz not null default now()
);
create unique index if not exists mk_prospect_accounts_dom on public.mk_prospect_accounts (plan_id, lower(domain)) where domain is not null;
create index if not exists mk_prospect_accounts_plan on public.mk_prospect_accounts (plan_id);

create table if not exists public.mk_prospects (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid,
  plan_id          uuid references public.mk_prospect_plans (id) on delete set null,
  source           text not null default 'lusha',
  source_id        text not null,
  first_name       text,
  last_name        text,
  title            text,
  seniority        text,
  departments      text[],
  country          text,
  city             text,
  linkedin         text,
  company_name     text,
  company_domain   text,
  company_industry text,
  has_email        boolean not null default false,
  email_verified   boolean not null default false,
  has_phone        boolean not null default false,
  score            int not null default 0,
  tier             text not null default 'C' check (tier in ('A', 'B', 'C')),
  reasons          text[] not null default '{}',
  status           text not null default 'found' check (status in ('found', 'revealed', 'imported', 'skipped', 'no_data', 'in_crm')),
  email            text,
  phone            text,
  contact_id       uuid references public.contacts (id) on delete set null,
  credits          numeric not null default 0,
  found_at         timestamptz not null default now(),
  revealed_at      timestamptz,
  imported_at      timestamptz
);
create unique index if not exists mk_prospects_src on public.mk_prospects (tenant_id, source, source_id);
create index if not exists mk_prospects_plan on public.mk_prospects (plan_id, status, tier, score desc);
create index if not exists mk_prospects_month on public.mk_prospects (plan_id, revealed_at) where credits > 0;

create table if not exists public.mk_prospect_runs (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid,
  plan_id     uuid references public.mk_prospect_plans (id) on delete cascade,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  status      text not null default 'running' check (status in ('running', 'done', 'failed')),
  by_user     uuid,
  looked      int not null default 0,
  fresh       int not null default 0,
  tier_a      int not null default 0,
  tier_b      int not null default 0,
  revealed    int not null default 0,
  imported    int not null default 0,
  credits     numeric not null default 0,
  error       text
);
create index if not exists mk_prospect_runs_plan on public.mk_prospect_runs (plan_id, started_at desc);

do $$
declare t text;
begin
  foreach t in array array['mk_prospect_plans', 'mk_prospect_accounts', 'mk_prospects', 'mk_prospect_runs'] loop
    if to_regprocedure('public.set_tenant_id()') is not null then
      execute format('drop trigger if exists trg_set_tenant on public.%I', t);
      execute format('create trigger trg_set_tenant before insert on public.%I for each row execute function set_tenant_id()', t);
    end if;
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists tenant_all on public.%I', t);
    execute format('create policy tenant_all on public.%I for all to authenticated using (tenant_id = public.current_tenant()) with check (tenant_id is null or tenant_id = public.current_tenant())', t);
  end loop;
end $$;

/** Every hour: plans that are on and due → the lusha function runs them (find, score, reveal within budget, import). */
create or replace function public.mk_prospect_due()
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare k text; u text; a text;
begin
  if not exists (select 1 from public.mk_prospect_plans where status = 'active' and cadence <> 'manual' and next_run_at <= now()) then return null; end if;
  select key, functions_url, anon_key into k, u, a from public.cs_cron_key where id = 1;
  if k is null or u is null or a is null then return null; end if;
  return net.http_post(
    url := u || '/lusha',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
    body := jsonb_build_object('action', 'prospect_due'),
    timeout_milliseconds := 150000);
end $$;
revoke all on function public.mk_prospect_due() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'marketing-prospecting') then perform cron.unschedule('marketing-prospecting'); end if;
  perform cron.schedule('marketing-prospecting', '17 * * * *', 'select public.mk_prospect_due()');
end $$;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- Maya › Inbound leads: everyone who answers any form also joins the company's inbound list (when it's on),
-- whatever list the form itself fills. One row per company; a small trigger on new form answers.
-- ---------------------------------------------------------------------
create table if not exists public.mk_inbound (
  tenant_id  uuid primary key default public.current_tenant(),
  list_id    uuid references public.marketing_lists (id) on delete set null,
  active     boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.mk_inbound enable row level security;
drop policy if exists tenant_all on public.mk_inbound;
create policy tenant_all on public.mk_inbound for all to authenticated using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());

create or replace function public.mk_inbound_route() returns trigger
language plpgsql security definer set search_path = public as $$
declare l uuid;
begin
  if new.contact_id is null then return new; end if;
  select list_id into l from public.mk_inbound where tenant_id = new.tenant_id and active and list_id is not null;
  if l is null then return new; end if;
  begin
    insert into public.marketing_list_members (tenant_id, list_id, contact_id)
    select new.tenant_id, l, new.contact_id
     where not exists (select 1 from public.marketing_list_members x where x.list_id = l and x.contact_id = new.contact_id);
  exception when others then null;   -- an answer is never lost because of the list
  end;
  return new;
end $$;
drop trigger if exists trg_mk_inbound_route on public.mk_form_responses;
create trigger trg_mk_inbound_route after insert on public.mk_form_responses for each row execute function public.mk_inbound_route();

notify pgrst, 'reload schema';
