-- BASE 2026-12-01 · Billing › Agent: the billing agent.
-- Additive only. One agent per company (its setup, rules, report mailbox and schedule) and one row per report it makes.
-- The checks are plain rules (no AI) run by the edge function billing-flows (actions agent_run / agent_due); the agent
-- never changes or sends an invoice by itself: it reports, the user approves in the app.
--
--   base_billing_agent       setup: issuing company, blueprint, mailbox, who gets the report, rules, schedule, ignores
--   base_billing_agent_runs  each report: totals (summary) and, per draft, what the rules found (items)
--   cron base-billing-agent  every 10 min: when a company's next_run_at has come, billing-flows "agent_due" runs it,
--                            e-mails the report and moves next_run_at on (weekly / monthly) or clears it (once)

create table if not exists public.base_billing_agent (
  tenant_id      uuid primary key default current_tenant() references public.tenants(id) on delete cascade,
  enabled        boolean not null default false,
  entity_id      uuid references public.base_billing_entities(id) on delete set null,
  blueprint_id   uuid references public.base_billing_blueprints(id) on delete set null,
  sender_account uuid references public.connected_accounts(id) on delete set null,
  report_to      text[] not null default '{}',
  rules          jsonb not null default '{}'::jsonb,
  -- {"mode": "manual" | "once" | "weekly" | "monthly", "at": "2026-12-08T09:00", "tz": "Europe/Madrid"}
  schedule       jsonb not null default '{"mode": "manual"}'::jsonb,
  next_run_at    timestamptz,
  -- what the user chose to leave alone: [{"invoice_id": "...", "rule": "deviation"}]
  ignored        jsonb not null default '[]'::jsonb,
  last_run_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table public.base_billing_agent enable row level security;
drop policy if exists tenant_isolation on public.base_billing_agent;
create policy tenant_isolation on public.base_billing_agent for all
  using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()));
grant select, insert, update, delete on public.base_billing_agent to authenticated;
comment on table public.base_billing_agent is 'BASE: the billing agent of a company (setup, rules, report mailbox and schedule).';

create table if not exists public.base_billing_agent_runs (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default current_tenant() references public.tenants(id) on delete cascade,
  trigger      text not null default 'manual' check (trigger in ('manual', 'schedule')),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  summary      jsonb not null default '{}'::jsonb,
  items        jsonb not null default '[]'::jsonb,
  emailed_to   text[] not null default '{}',
  email_error  text,
  created_by   uuid
);
create index if not exists base_billing_agent_runs_tenant on public.base_billing_agent_runs (tenant_id, started_at desc);
alter table public.base_billing_agent_runs enable row level security;
drop policy if exists tenant_isolation on public.base_billing_agent_runs;
create policy tenant_isolation on public.base_billing_agent_runs for all
  using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()));
grant select, insert, update, delete on public.base_billing_agent_runs to authenticated;
comment on table public.base_billing_agent_runs is 'BASE: each report of the billing agent (summary + per-draft findings).';

-- every 10 minutes: an agent whose time has come is run by billing-flows (it e-mails the report)
create or replace function public.base_billing_agent_due()
returns bigint
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare k text; u text; a text;
begin
  if not exists (select 1 from public.base_billing_agent where enabled and next_run_at is not null and next_run_at <= now()) then return null; end if;
  select key, functions_url, anon_key into k, u, a from public.cs_cron_key where id = 1;
  if k is null or u is null or a is null then return null; end if;
  return net.http_post(
    url := u || '/billing-flows',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
    body := jsonb_build_object('action', 'agent_due'),
    timeout_milliseconds := 150000);
end $$;
revoke all on function public.base_billing_agent_due() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'base-billing-agent') then perform cron.unschedule('base-billing-agent'); end if;
  perform cron.schedule('base-billing-agent', '*/10 * * * *', 'select public.base_billing_agent_due()');
end $$;
