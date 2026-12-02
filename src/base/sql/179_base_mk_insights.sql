-- 179 · BASE · Marketing › E-mail › Clickstein — what the e-mail history says, in one call (2026-12-03)
-- mk_insights(): the company's sent e-mails summed by who got them (position, sector, country, language, relationship),
-- by when they went (Madrid weekday × hour), by device (open events), contact engagement buckets, open speed, and per
-- workflow. Read with the caller's rights (RLS keeps it to their company). Additive; safe to run twice.
create or replace function public.mk_insights()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
with s as (
  select s.id, s.campaign_id, s.workflow_id, s.contact_id, s.sent_at, s.opened_at, s.clicked_at, s.replied_at, s.bounced_at, s.unsubscribed_at
  from public.marketing_sends s where s.status = 'sent' and s.sent_at is not null
),
fc as (
  select distinct on (cc.contact_id) cc.contact_id, co.sector, co.relationship, co.source
  from public.company_contacts cc join public.companies co on co.id = cc.company_id
  order by cc.contact_id, cc.company_id
),
x as (
  select s.*, ct.position, ct.country, ct.language, fc.sector, fc.relationship, fc.source
  from s left join public.contacts ct on ct.id = s.contact_id left join fc on fc.contact_id = s.contact_id
  where s.campaign_id is not null
),
dims as (
  select 'position' d, coalesce(nullif(position, ''), '—') k, x.* from x
  union all select 'sector', coalesce(nullif(sector, ''), '—'), x.* from x
  union all select 'country', coalesce(nullif(country, ''), '—'), x.* from x
  union all select 'language', coalesce(nullif(language, ''), '—'), x.* from x
  union all select 'source', coalesce(nullif(source, ''), '—'), x.* from x
  union all select 'relationship', r, x.* from x cross join lateral unnest(coalesce(x.relationship, array['—'])) r
),
seg as (
  select d, jsonb_agg(jsonb_build_object('k', k, 'n', n, 'o', o, 'c', c, 'r', r, 'b', b, 'u', u) order by n desc) v from (
    select d, k, count(*) n, count(opened_at) o, count(clicked_at) c, count(replied_at) r, count(bounced_at) b, count(unsubscribed_at) u,
      row_number() over (partition by d order by count(*) desc) rn
    from dims group by d, k) z where rn <= 80 group by d
),
tm as (
  select jsonb_agg(jsonb_build_object('dow', dow, 'h', h, 'n', n, 'o', o, 'c', c, 'r', r)) v from (
    select extract(isodow from sent_at at time zone 'Europe/Madrid')::int dow, extract(hour from sent_at at time zone 'Europe/Madrid')::int h,
      count(*) n, count(opened_at) o, count(clicked_at) c, count(replied_at) r
    from x group by 1, 2) z
),
dev as (
  select jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc) v from (
    select case
      when e.user_agent ilike '%Microsoft Outlook%' then 'Outlook desktop'
      when e.user_agent ilike '%GoogleImageProxy%' then 'Gmail'
      when e.user_agent ilike '%iPhone%' then 'iPhone'
      when e.user_agent ilike '%Android%' then 'Android'
      when e.user_agent ilike '%Macintosh%' and e.user_agent not ilike '%Chrome%' then 'Apple Mail'
      when e.user_agent is null then 'Unknown' else 'Web browser' end k, count(*) n
    from public.marketing_events e where e.kind = 'open' group by 1) z
),
eng as (
  select jsonb_build_object(
    'contacts', count(*),
    'champions', count(*) filter (where n >= 3 and o::float / n >= 0.7),
    'engaged', count(*) filter (where n >= 3 and o::float / n >= 0.3 and o::float / n < 0.7),
    'passive', count(*) filter (where n >= 3 and o > 0 and o::float / n < 0.3),
    'never', count(*) filter (where n >= 3 and o = 0 and b = 0),
    'bouncing', count(*) filter (where b > 0),
    'repliers', count(*) filter (where r > 0)) v
  from (select contact_id, count(*) n, count(opened_at) o, count(replied_at) r, count(bounced_at) b from x where contact_id is not null group by 1) z
),
spd as (
  select jsonb_build_object(
    'opens', count(*),
    'within_1h', count(*) filter (where opened_at - sent_at <= interval '1 hour'),
    'within_24h', count(*) filter (where opened_at - sent_at <= interval '24 hours'),
    'median_min', round((percentile_cont(0.5) within group (order by extract(epoch from opened_at - sent_at)) / 60)::numeric, 1)) v
  from x where opened_at is not null
),
wf as (
  select jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'status', w.status, 'runs', coalesce(r.n, 0), 'done', coalesce(r.done, 0),
    'sent', coalesce(m.n, 0), 'o', coalesce(m.o, 0), 'c', coalesce(m.c, 0), 'r', coalesce(m.r, 0), 'tasks', coalesce(t.n, 0)) order by w.name) v
  from public.mk_workflows w
  left join (select workflow_id, count(*) n, count(*) filter (where status = 'done') done from public.mk_workflow_runs group by 1) r on r.workflow_id = w.id
  left join (select workflow_id, count(*) n, count(opened_at) o, count(clicked_at) c, count(replied_at) r from s where workflow_id is not null group by 1) m on m.workflow_id = w.id
  left join (select workflow_id, count(*) n from public.mk_workflow_events where kind = 'task' group by 1) t on t.workflow_id = w.id
)
select jsonb_build_object(
  'segments', coalesce((select jsonb_object_agg(d, v) from seg), '{}'::jsonb),
  'times', coalesce((select v from tm), '[]'::jsonb),
  'devices', coalesce((select v from dev), '[]'::jsonb),
  'engagement', (select v from eng),
  'speed', (select v from spd),
  'workflows', coalesce((select v from wf), '[]'::jsonb));
$$;
grant execute on function public.mk_insights() to authenticated;
