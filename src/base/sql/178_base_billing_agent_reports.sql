-- BASE 2026-12-02 · Billing › Agent: billing day and summary reports.
-- Additive only (on top of 177). The agent now also has:
--   billing  the company's billing day: {"on": true, "day": 1 (1-28, 0 = the last day), "at": "09:00",
--            "send": "off" | "approve" | "auto", "approved": "2026-12-01" (the billing date the user approved),
--            "next_at": "2026-12-01T08:00:00Z"}
--            On that day the drafts with nothing to review go out — by themselves ("auto") or only when the user
--            approved that date in the app ("approve"); "off" sends nothing. The rest stay as drafts. A short e-mail says
--            what went out.
--   reports  summary e-mails, plain figures (no AI): [{"id": "daily", "on": true, "every": "daily" | "weekly" |
--            "biweekly" | "monthly", "at": "08:00", "weekday": 0 (0 = Monday), "day": 1 (0 = last), "next_at": "…"}]
--            What was invoiced in the period, this month so far, the drafts waiting and what already breaks a rule,
--            how long until billing day and what's overdue.
--   due_at   the earliest next_at of the two above: the cron wakes billing-flows "agent_due" when it has come
--            (as it already did for next_run_at, the month-end review).

alter table public.base_billing_agent add column if not exists billing jsonb not null default '{}'::jsonb;
alter table public.base_billing_agent add column if not exists reports jsonb not null default '[]'::jsonb;
alter table public.base_billing_agent add column if not exists due_at timestamptz;

comment on column public.base_billing_agent.billing is 'BASE: billing day — {on, day (0 = last), at, send off|approve|auto, approved, next_at}.';
comment on column public.base_billing_agent.reports is 'BASE: summary e-mails — [{id, on, every daily|weekly|biweekly|monthly, at, weekday, day, next_at}].';
comment on column public.base_billing_agent.due_at is 'BASE: the earliest next_at of billing and reports (the cron runs agent_due when it has come).';

-- the cron function also wakes for due_at
create or replace function public.base_billing_agent_due()
returns bigint
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare k text; u text; a text;
begin
  if not exists (select 1 from public.base_billing_agent
                 where enabled and ((next_run_at is not null and next_run_at <= now()) or (due_at is not null and due_at <= now()))) then
    return null;
  end if;
  select key, functions_url, anon_key into k, u, a from public.cs_cron_key where id = 1;
  if k is null or u is null or a is null then return null; end if;
  return net.http_post(
    url := u || '/billing-flows',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
    body := jsonb_build_object('action', 'agent_due'),
    timeout_milliseconds := 150000);
end $$;
revoke all on function public.base_billing_agent_due() from public, anon, authenticated;
