-- =====================================================================
-- 174 (Enterprise, 2026-12-01) — Marketing opens faster
-- Per-campaign send counts in one query, instead of the page reading every
-- marketing_sends row (16 000+) to count them. security invoker: the caller's
-- RLS applies, so each company only counts its own sends.
-- =====================================================================
create or replace function public.mk_send_agg()
returns table (campaign_id uuid, total int, sent int, failed int, opened int, clicked int, replied int, bounced int, unsub int)
language sql stable security invoker set search_path = public as $$
  select s.campaign_id,
         count(*)::int,
         count(*) filter (where s.status = 'sent')::int,
         count(*) filter (where s.status = 'failed')::int,
         count(s.opened_at)::int,
         count(s.clicked_at)::int,
         count(s.replied_at)::int,
         count(s.bounced_at)::int,
         count(s.unsubscribed_at)::int
  from public.marketing_sends s
  where s.campaign_id is not null and s.status <> 'skipped'
  group by s.campaign_id
$$;
grant execute on function public.mk_send_agg() to authenticated;
