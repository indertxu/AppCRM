-- 202 · Base · Maya's overview (2026-12-10): her campaigns' results in one read, and what her AI cost.
--   mk_maya_campaigns()   one row per Maya campaign (mk_recurring kind 'maya') of the caller's company: e-mails sent,
--                         people reached, opened / clicked / replied, demos (a booking on your page by someone the
--                         campaign wrote to, after its first e-mail to them, not cancelled), the furthest e-mail
--                         sent, the last 30 days, the last send.
--   mk_ai_spend(p_days)   the caller's company: this month's AI in € (all, and Maya's: features 'marketing%'),
--                         its limit, Maya's calls and tokens, Maya by feature, and Maya per day for the last p_days.
-- Additive: two new read-only functions, the caller's own company only (current_tenant()), like mk_seq_stats.

create or replace function public.mk_maya_campaigns()
returns table (id uuid, sent bigint, people bigint, opened bigint, clicked bigint, replied bigint, demos bigint,
               last_step integer, sent_30d bigint, replied_30d bigint, last_sent_at timestamptz)
language sql stable security definer set search_path = public as $$
  with s as (
    select r.id as rid, lower(btrim(x.email)) as em, coalesce(x.sent_at, x.created_at) as at,
           x.opened_at, x.clicked_at, x.replied_at, coalesce(mc.seq_step, 1) as step
      from public.mk_recurring r
      join public.marketing_campaigns mc on mc.recurring_id = r.id
      join public.marketing_sends x on x.campaign_id = mc.id and x.status = 'sent'
     where r.tenant_id = public.current_tenant() and r.kind = 'maya'
  ), f as (
    select rid, em, min(at) as first_at from s group by rid, em
  ), d as (
    select f.rid, count(*) as demos
      from f
     where exists (select 1 from public.mk_bookings k
                    where k.tenant_id = public.current_tenant() and lower(btrim(k.email)) = f.em
                      and k.created_at >= f.first_at and k.status <> 'cancelled')
     group by f.rid
  )
  select r.id,
         count(s.em), count(distinct s.em), count(s.opened_at), count(s.clicked_at), count(s.replied_at),
         coalesce(max(d.demos), 0),
         coalesce(max(s.step), 0),
         count(s.em) filter (where s.at >= now() - interval '30 days'),
         count(s.replied_at) filter (where s.at >= now() - interval '30 days'),
         max(s.at)
    from public.mk_recurring r
    left join s on s.rid = r.id
    left join d on d.rid = r.id
   where r.tenant_id = public.current_tenant() and r.kind = 'maya'
   group by r.id;
$$;
revoke all on function public.mk_maya_campaigns() from public, anon;
grant execute on function public.mk_maya_campaigns() to authenticated, service_role;

create or replace function public.mk_ai_spend(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  t uuid := public.current_tenant();
  ms timestamptz := public.ai_month_start();
  n int := greatest(1, least(coalesce(p_days, 30), 92));
  s record;
begin
  if t is null then return null; end if;
  select * into s from public.ai_tenant_settings where tenant_id = t;
  return jsonb_build_object(
    'enabled', coalesce(s.enabled, false),
    'limit_eur', coalesce(s.monthly_limit_eur, 0),
    'month_eur', (select coalesce(sum(cost_eur), 0) from public.platform_ai_usage where tenant_id = t and at >= ms),
    'maya_eur', (select coalesce(sum(cost_eur), 0) from public.platform_ai_usage where tenant_id = t and at >= ms and feature like 'marketing%'),
    'maya_calls', (select count(*) from public.platform_ai_usage where tenant_id = t and at >= ms and feature like 'marketing%'),
    'maya_tokens', (select coalesce(sum(input_tokens + output_tokens), 0) from public.platform_ai_usage where tenant_id = t and at >= ms and feature like 'marketing%'),
    'by', coalesce((select jsonb_agg(jsonb_build_object('feature', feature, 'eur', eur, 'calls', calls, 'tokens', tokens) order by eur desc)
                      from (select feature, coalesce(sum(cost_eur), 0) as eur, count(*) as calls, coalesce(sum(input_tokens + output_tokens), 0) as tokens
                              from public.platform_ai_usage where tenant_id = t and at >= ms and feature like 'marketing%' group by feature) x), '[]'::jsonb),
    'days', (select jsonb_agg(jsonb_build_object('d', g.d, 'eur', coalesce(u.eur, 0)) order by g.d)
               from generate_series((now() at time zone 'Europe/Madrid')::date - (n - 1), (now() at time zone 'Europe/Madrid')::date, interval '1 day') as g(d)
               left join (select (at at time zone 'Europe/Madrid')::date as d, sum(cost_eur) as eur
                            from public.platform_ai_usage
                           where tenant_id = t and feature like 'marketing%' and at >= now() - make_interval(days => n + 1)
                           group by 1) u on u.d = g.d::date)
  );
end $$;
revoke all on function public.mk_ai_spend(integer) from public, anon;
grant execute on function public.mk_ai_spend(integer) to authenticated, service_role;
