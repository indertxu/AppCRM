-- 196 · Base · Maya › Campaigns: a campaign is a SEQUENCE of e-mails that learns.
--   Each person goes through it at their own pace: e-mail 1 when they come in (the same first e-mail everyone got),
--   e-mail 2 N days later if they haven't replied, then 3, 4…; a reply, a bounce or an unsubscribe stops it.
--   "Everyone again every N months" starts their round again with e-mail 1 (a new round).
--   Each e-mail may have versions (A/B): people are split between the active ones; Maya keeps the winner and writes a
--   new challenger, and writes the next follow-ups herself from how the earlier ones did (ai-gateway seq_prepare).
-- What's stored: mk_recurring.maya->'seq' (the steps and their versions, written by the app or by Maya),
--   marketing_campaigns.seq_step / seq_variant (which e-mail and version each send was),
--   mk_recurring.ai_due (Maya has writing to do: marketing-hub sets it, ai-gateway seq_prepare clears it).
-- Additive: new columns (nullable), new functions; mk_recurring_due also wakes seq_prepare.

alter table public.marketing_campaigns
  add column if not exists seq_step integer,
  add column if not exists seq_variant text;
create index if not exists marketing_campaigns_seq on public.marketing_campaigns (recurring_id, seq_step) where seq_step is not null;
alter table public.mk_recurring add column if not exists ai_due timestamptz;

/** who gets e-mail p_step of a sequence now (server only) */
create or replace function public.mk_seq_recipients(p_series uuid, p_step integer, p_wait_days integer, p_max integer)
returns table (contact_id uuid, email text, first_name text, last_name text, job text, city text, company text)
language plpgsql stable security definer set search_path = public as $$
declare s record; v_lists uuid[]; v_window integer;
begin
  select r.id, r.tenant_id, r.list_id, r.only_since, r.avoid_days, coalesce(nullif(r.series_avoid_days, 0), 36500) as win,
         (select array_agg(x::uuid) from jsonb_array_elements_text(case when jsonb_typeof(r.maya->'list_ids') = 'array' then r.maya->'list_ids' else '[]'::jsonb end) x where x ~ '^[0-9a-f-]{36}$') as lists
    into s from public.mk_recurring r where r.id = p_series;
  if s.id is null then return; end if;
  v_lists := coalesce(s.lists, case when s.list_id is not null then array[s.list_id] end);
  if v_lists is null or array_length(v_lists, 1) is null then return; end if;
  v_window := least(s.win, 36500);
  return query
  with ppl as (select distinct u.id from unnest(v_lists) l(id) cross join lateral unnest(public.mk_recurring_people(s.tenant_id, l.id)) u(id)),
  mine as (
    select lower(btrim(x.email)) as em, mc.seq_step as st, coalesce(x.sent_at, x.created_at) as at, x.status, x.replied_at, x.bounced_at, x.unsubscribed_at
      from public.marketing_sends x join public.marketing_campaigns mc on mc.id = x.campaign_id
     where mc.recurring_id = p_series and x.status in ('sent', 'queued', 'claimed')
  ),
  r1 as (select m.em, max(m.at) as at1 from mine m where coalesce(m.st, 1) = 1 group by m.em),
  stopped as (select distinct m.em from mine m join r1 on r1.em = m.em
               where m.at >= r1.at1 and (m.replied_at is not null or m.bounced_at is not null or m.unsubscribed_at is not null)),
  prev as (select m.em, max(m.at) as atp from mine m join r1 on r1.em = m.em
            where p_step > 1 and m.st = p_step - 1 and m.status = 'sent' and m.at >= r1.at1 group by m.em),
  done as (select distinct m.em from mine m join r1 on r1.em = m.em where p_step > 1 and m.st = p_step and m.at >= r1.at1),
  recent as (select distinct lower(btrim(x.email)) as em from public.marketing_sends x
              where p_step = 1 and x.tenant_id = s.tenant_id and x.status = 'sent' and coalesce(s.avoid_days, 0) > 0
                and x.sent_at > now() - make_interval(days => s.avoid_days)),
  one as (
    select distinct on (lower(btrim(ct.email))) ct.id as cid, lower(btrim(ct.email)) as em, coalesce(ct.first_name, '') as fn, coalesce(ct.last_name, '') as ln,
           coalesce(ct.position, '') as jb, coalesce(ct.city, co.city, '') as ci, coalesce(co.name, '') as cn, ct.created_at as cat
      from ppl join public.contacts ct on ct.id = ppl.id
      left join lateral (select x.name, x.city from public.company_contacts cc join public.companies x on x.id = cc.company_id
                          where cc.contact_id = ct.id limit 1) co on true
     where coalesce(btrim(ct.email), '') <> ''
       and not exists (select 1 from public.marketing_unsubscribes u where u.tenant_id is not distinct from s.tenant_id and lower(u.email) = lower(btrim(ct.email)))
       and (s.only_since is null or ct.created_at >= s.only_since)
     order by lower(btrim(ct.email)), ct.created_at desc nulls last
  )
  select one.cid, one.em, one.fn, one.ln, one.jb, one.ci, one.cn from one
   where (p_step = 1
          and not exists (select 1 from r1 where r1.em = one.em and r1.at1 > now() - make_interval(days => v_window))
          and not exists (select 1 from recent where recent.em = one.em))
      or (p_step > 1
          and exists (select 1 from prev where prev.em = one.em and prev.atp <= now() - make_interval(days => greatest(coalesce(p_wait_days, 3), 0)))
          and not exists (select 1 from done where done.em = one.em)
          and not exists (select 1 from stopped where stopped.em = one.em))
   order by one.cat desc nulls last, md5(one.cid::text || p_series::text)
   limit greatest(coalesce(p_max, 50), 1);
end $$;
revoke all on function public.mk_seq_recipients(uuid, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.mk_seq_recipients(uuid, integer, integer, integer) to service_role;

/** how each e-mail and version of a sequence did (the app shows it; Maya learns from it) */
create or replace function public.mk_seq_stats(p_series uuid)
returns table (step integer, variant text, sent integer, opened integer, clicked integer, replied integer, first_at timestamptz, waiting integer)
language sql stable security definer set search_path = public as $$
  select coalesce(mc.seq_step, 1), coalesce(mc.seq_variant, 'A'),
         count(*) filter (where x.status = 'sent')::int, count(*) filter (where x.status = 'sent' and x.opened_at is not null)::int,
         count(*) filter (where x.status = 'sent' and x.clicked_at is not null)::int, count(*) filter (where x.status = 'sent' and x.replied_at is not null)::int,
         min(x.sent_at), count(*) filter (where x.status in ('queued', 'claimed'))::int
    from public.marketing_campaigns mc join public.marketing_sends x on x.campaign_id = mc.id
   where mc.recurring_id = p_series
     and (auth.uid() is null or mc.tenant_id = public.current_tenant())
   group by 1, 2 order by 1, 2;
$$;
revoke all on function public.mk_seq_stats(uuid) from public, anon;
grant execute on function public.mk_seq_stats(uuid) to authenticated, service_role;

/** every 5 minutes: also wake Maya when a sequence has writing to do (seq_prepare) */
create or replace function public.mk_recurring_due()
returns bigint language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare k text; u text; a text; r bigint;
begin
  select key, functions_url, anon_key into k, u, a from public.cs_cron_key where id = 1;
  if k is null or u is null or a is null then return null; end if;
  if exists (select 1 from public.mk_recurring s
              where s.status = 'active' and s.ai and s.next_at is not null and s.next_at <= now() + interval '3 hours'
                and not exists (select 1 from public.marketing_campaigns c where c.recurring_id = s.id and c.scheduled_at = s.next_at)) then
    perform net.http_post(
      url := u || '/ai-gateway',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
      body := jsonb_build_object('action', 'rec_prepare'),
      timeout_milliseconds := 150000);
  end if;
  if exists (select 1 from public.mk_recurring s where s.status = 'active' and s.kind = 'maya' and s.ai_due is not null and s.ai_due <= now()) then
    perform net.http_post(
      url := u || '/ai-gateway',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
      body := jsonb_build_object('action', 'seq_prepare'),
      timeout_milliseconds := 150000);
  end if;
  if exists (select 1 from public.marketing_campaigns where server_send and (status = 'sending' or (status = 'scheduled' and scheduled_at <= now())))
     or exists (select 1 from public.mk_recurring where status = 'active' and not ai and next_at <= now()) then
    r := net.http_post(
      url := u || '/marketing-hub',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
      body := jsonb_build_object('action', 'rec_due'),
      timeout_milliseconds := 150000);
  end if;
  return r;
end $function$;

notify pgrst, 'reload schema';
