-- 215 · BASE · Maya campaigns: the best moment to send, learnt from the company's own e-mails (2026-12-15)
--   A campaign's "When it goes" can be "Best time": each day's batch (e-mail 1 to whoever is new and the one follow-up
--   to whoever didn't reply) goes at the moment Maya expects most replies. marketing-hub (recAdvance) asks
--   mk_send_times_for(tenant) — every e-mail the company sent in the last year, by weekday × hour (Madrid): how many,
--   the replies (1) and clicks (½) as success, the opens apart (a weak signal: privacy proxies open everything) — and
--   draws the next moment from a Beta model per slot (a B2B prior that the company's data takes over; Thompson sampling,
--   so it keeps testing a little). What it chose and why goes to mk_recurring.best, shown on the campaign.
-- Additive: one column, two read-only functions.

alter table public.mk_recurring add column if not exists best jsonb;

create or replace function public.mk_send_times_for(p_tenant uuid)
returns table (dow integer, hour integer, n integer, pos numeric, opens integer)
language sql stable security definer set search_path = public as $$
  select extract(isodow from (x.sent_at at time zone 'Europe/Madrid'))::int,
         extract(hour from (x.sent_at at time zone 'Europe/Madrid'))::int,
         count(*)::int,
         sum(case when x.replied_at is not null then 1 when x.clicked_at is not null then 0.5 else 0 end)::numeric,
         count(*) filter (where x.opened_at is not null)::int
    from public.marketing_sends x
   where x.tenant_id = p_tenant and x.status = 'sent' and x.sent_at > now() - interval '365 days' and x.bounced_at is null
   group by 1, 2
$$;
revoke all on function public.mk_send_times_for(uuid) from public, anon, authenticated;
grant execute on function public.mk_send_times_for(uuid) to service_role;

create or replace function public.mk_send_times()
returns table (dow integer, hour integer, n integer, pos numeric, opens integer)
language sql stable security definer set search_path = public as $$
  select * from public.mk_send_times_for(public.current_tenant())
$$;
revoke all on function public.mk_send_times() from public, anon;
grant execute on function public.mk_send_times() to authenticated;
