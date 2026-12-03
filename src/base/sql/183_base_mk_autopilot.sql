-- =====================================================================
-- 183 · BASE · Marketing › E-mail › Clickwise › "An automatic series"
--
-- A series sends a new campaign by itself on a schedule (every N days / weeks / months, or on
-- chosen dates). Before each send, Clickwise (the AI) writes that campaign's own e-mail and
-- audience, learning from the last ones; the server sends it — no browser needed.
--
-- Built on 182 (Enterprise): mk_recurring is the series, marketing_campaigns.recurring_id ties
-- each campaign to it and server_send = true means "the server sends it, not a browser tab".
-- This adds what the AI series needs, the server's recipients, the AI allowance of a company
-- without a signed-in user, and makes the 5-minute job also wake the AI.
--
--   mk_recurring.ai = true       a Clickwise series (the AI writes every send)
--   ai-gateway  rec_prepare      ≤ 3 h before next_at: plan → template + dynamic list + campaign
--                                (status scheduled, scheduled_at = next_at, server_send)
--   marketing-hub rec_due        at scheduled_at: who gets it (mk_server_recipients) → queued
--                                sends → sends them with the series' account → sent; the series
--                                moves to its next date (or ends)
--
-- mk_recurring.schedule (Madrid time):
--   { "kind": "every", "n": 1, "unit": "day" | "week" | "month", "days": [1..7] (weeks, ISO),
--     "time": "09:30", "start": "2026-12-07", "end": { "kind": "never" | "count" | "until", "n"?, "date"? } }
--   { "kind": "dates", "dates": ["2026-12-10T09:30", …], "end": … }
--
-- Additive only. Safe to run twice. Needs 155 (list engine) and 182.
-- =====================================================================

alter table public.mk_recurring
  add column if not exists ai boolean not null default false,
  add column if not exists brief text,
  add column if not exists learn boolean not null default true,
  add column if not exists lang text not null default 'es',
  add column if not exists avoid_days integer not null default 30,
  add column if not exists max_per_send integer not null default 300,
  add column if not exists context jsonb,
  add column if not exists context_at timestamptz,
  add column if not exists ended_at timestamptz;

create index if not exists mk_recurring_next on public.mk_recurring (status, next_at);
create index if not exists marketing_campaigns_server on public.marketing_campaigns (status, scheduled_at) where server_send;
create index if not exists marketing_campaigns_recurring on public.marketing_campaigns (recurring_id) where recurring_id is not null;

-- May this company use AI now? (ai_allowance() for the server, which has no signed-in user)
create or replace function public.ai_allowance_for(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s record; used numeric;
begin
  select * into s from ai_tenant_settings where tenant_id = p_tenant;
  select coalesce(sum(cost_eur), 0) into used from platform_ai_usage where tenant_id = p_tenant and at >= public.ai_month_start();
  if s is null or not s.enabled then return jsonb_build_object('allowed', false, 'reason', 'off'); end if;
  if used >= s.monthly_limit_eur then return jsonb_build_object('allowed', false, 'reason', 'limit'); end if;
  return jsonb_build_object('allowed', true, 'left_eur', s.monthly_limit_eur - used);
end $$;
revoke all on function public.ai_allowance_for(uuid) from public, anon, authenticated;
grant execute on function public.ai_allowance_for(uuid) to service_role;

-- Who gets a server campaign: the people of its list (182: valid e-mail, not unsubscribed, one per
-- address), minus anyone e-mailed by any campaign or workflow in the last p_avoid_days, at most p_max
-- (a different mix each campaign), with what the e-mail's {{merge}} tags need.
create or replace function public.mk_server_recipients(p_campaign uuid, p_avoid_days integer, p_max integer)
returns table (contact_id uuid, email text, first_name text, last_name text, job text, city text, company text)
language plpgsql stable security definer set search_path = public as $$
declare c record;
begin
  select id, tenant_id, list_id into c from public.marketing_campaigns where id = p_campaign;
  if c.id is null or c.list_id is null then return; end if;
  return query
  with ppl as (select unnest(public.mk_recurring_people(c.tenant_id, c.list_id)) as id),
  recent as (
    select distinct lower(btrim(s.email)) as em from public.marketing_sends s
     where s.tenant_id = c.tenant_id and s.status = 'sent' and p_avoid_days > 0
       and s.sent_at > now() - make_interval(days => p_avoid_days)
  )
  select ct.id, lower(btrim(ct.email)), coalesce(ct.first_name, ''), coalesce(ct.last_name, ''), coalesce(ct.position, ''),
         coalesce(ct.city, co.city, ''), coalesce(co.name, '')
    from ppl join public.contacts ct on ct.id = ppl.id
    left join lateral (select x.name, x.city from public.company_contacts cc join public.companies x on x.id = cc.company_id
                        where cc.contact_id = ct.id limit 1) co on true
   where not exists (select 1 from recent r where r.em = lower(btrim(ct.email)))
   order by md5(ct.id::text || p_campaign::text)
   limit greatest(coalesce(p_max, 300), 1);
end $$;
revoke all on function public.mk_server_recipients(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.mk_server_recipients(uuid, integer, integer) to service_role;

-- How many people a series' audience would reach today (the app's "Next sends" preview)
create or replace function public.mk_series_reach(p_list uuid)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(array_length(public.mk_recurring_people(public.current_tenant(), p_list), 1), 0);
$$;
grant execute on function public.mk_series_reach(uuid) to authenticated;

-- every 5 minutes (182's job 'marketing-recurring'): wake Clickwise for the AI series about to go out,
-- and marketing-hub for what is due or being sent
create or replace function public.mk_recurring_due()
returns bigint
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare k text; u text; a text; r bigint;
begin
  select key, functions_url, anon_key into k, u, a from public.cs_cron_key where id = 1;
  if k is null or u is null or a is null then return null; end if;
  -- 1 · an AI series goes out within 3 hours and its campaign isn't written yet
  if exists (select 1 from public.mk_recurring s
              where s.status = 'active' and s.ai and s.next_at is not null and s.next_at <= now() + interval '3 hours'
                and not exists (select 1 from public.marketing_campaigns c where c.recurring_id = s.id and c.scheduled_at = s.next_at)) then
    perform net.http_post(
      url := u || '/ai-gateway',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
      body := jsonb_build_object('action', 'rec_prepare'),
      timeout_milliseconds := 150000);
  end if;
  -- 2 · a server campaign is due or being sent, or a plain (non-AI) series is due
  if exists (select 1 from public.marketing_campaigns where server_send and (status = 'sending' or (status = 'scheduled' and scheduled_at <= now())))
     or exists (select 1 from public.mk_recurring where status = 'active' and not ai and next_at <= now()) then
    r := net.http_post(
      url := u || '/marketing-hub',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
      body := jsonb_build_object('action', 'rec_due'),
      timeout_milliseconds := 150000);
  end if;
  return r;
end $$;
revoke all on function public.mk_recurring_due() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'marketing-recurring') then perform cron.unschedule('marketing-recurring'); end if;
  perform cron.schedule('marketing-recurring', '4-59/5 * * * *', 'select public.mk_recurring_due()');
end $$;
