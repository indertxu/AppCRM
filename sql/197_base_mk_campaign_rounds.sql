-- 197 · Base · Maya › Campaigns: "everyone again" is a NEW e-mail per round (2026-12-08).
--   A campaign with "everyone again every N weeks / months" has rounds: round 1 is the sequence (e-mail 1 when a
--   person comes in, then the follow-ups); round n opens (n-1) periods after the campaign was first switched on
--   (mk_recurring.maya->>'again_from'). Each round has its own e-mail (maya->'seq'->'rounds'), which Maya drafts
--   draft_days before the round opens — from what the earlier e-mails taught — so you can read it (and, when the
--   campaign asks for it, give your OK). From its first day the round's e-mail goes, at most max_per_send a day,
--   to everyone who already got this campaign before that day, finished the sequence (or has been quiet three
--   weeks) and never replied, bounced or unsubscribed — once each.
-- What's stored: the round's sends are campaigns with seq_step = 0 and seq_variant = 'R<n>' (mk_seq_stats shows
--   them as step 0); e-mail 1 goes once per person now (series_avoid_days 36500 — the rounds replace the window).
-- Additive: one new function (server only).

/** who gets round p_round's e-mail now (server only) */
create or replace function public.mk_round_recipients(p_series uuid, p_round integer, p_open timestamptz, p_last_step integer, p_max integer)
returns table (contact_id uuid, email text, first_name text, last_name text, job text, city text, company text)
language plpgsql stable security definer set search_path = public as $$
declare v_tenant uuid; v_list uuid; v_lists uuid[]; v_avoid integer; v_tag text := 'R' || p_round;
begin
  select r.tenant_id, r.list_id, coalesce(r.avoid_days, 0),
         (select array_agg(x::uuid) from jsonb_array_elements_text(case when jsonb_typeof(r.maya->'list_ids') = 'array' then r.maya->'list_ids' else '[]'::jsonb end) x where x ~ '^[0-9a-f-]{36}$')
    into v_tenant, v_list, v_avoid, v_lists
    from public.mk_recurring r where r.id = p_series;
  if v_tenant is null then return; end if;
  v_lists := coalesce(v_lists, case when v_list is not null then array[v_list] end);
  if v_lists is null or array_length(v_lists, 1) is null or coalesce(p_round, 0) < 2 then return; end if;
  return query
  with ppl as (select distinct u.id from unnest(v_lists) l(id) cross join lateral unnest(public.mk_recurring_people(v_tenant, l.id)) u(id)),
  mine as (
    select lower(btrim(x.email)) as em, coalesce(mc.seq_step, 1) as st, mc.seq_variant as va, coalesce(x.sent_at, x.created_at) as at, x.status,
           x.replied_at, x.bounced_at, x.unsubscribed_at
      from public.marketing_sends x join public.marketing_campaigns mc on mc.id = x.campaign_id
     where mc.recurring_id = p_series and x.status in ('sent', 'queued', 'claimed')
  ),
  -- each person's last e-mail from this campaign, and whether it ends their part (the last step or a round e-mail)
  last1 as (select distinct on (m.em) m.em, m.at, m.st from mine m order by m.em, m.at desc),
  got as (select distinct m.em from mine m where m.status = 'sent' and m.at < p_open),
  this as (select distinct m.em from mine m where m.st = 0 and m.va = v_tag),
  stopped as (select distinct m.em from mine m where m.replied_at is not null or m.bounced_at is not null or m.unsubscribed_at is not null),
  recent as (select distinct lower(btrim(x.email)) as em from public.marketing_sends x
              where x.tenant_id = v_tenant and x.status = 'sent' and v_avoid > 0 and x.sent_at > now() - make_interval(days => v_avoid)),
  one as (
    select distinct on (lower(btrim(ct.email))) ct.id as cid, lower(btrim(ct.email)) as em, coalesce(ct.first_name, '') as fn, coalesce(ct.last_name, '') as ln,
           coalesce(ct.position, '') as jb, coalesce(ct.city, co.city, '') as ci, coalesce(co.name, '') as cn
      from ppl join public.contacts ct on ct.id = ppl.id
      left join lateral (select x.name, x.city from public.company_contacts cc join public.companies x on x.id = cc.company_id
                          where cc.contact_id = ct.id limit 1) co on true
     where coalesce(btrim(ct.email), '') <> ''
       and not exists (select 1 from public.marketing_unsubscribes u where u.tenant_id is not distinct from v_tenant and lower(u.email) = lower(btrim(ct.email)))
     order by lower(btrim(ct.email)), ct.created_at desc nulls last
  )
  select one.cid, one.em, one.fn, one.ln, one.jb, one.ci, one.cn from one
    join last1 on last1.em = one.em
   where exists (select 1 from got where got.em = one.em)
     and not exists (select 1 from this where this.em = one.em)
     and not exists (select 1 from stopped where stopped.em = one.em)
     and not exists (select 1 from recent where recent.em = one.em)
     and last1.at <= now() - interval '7 days'
     and (last1.st = 0 or last1.st >= greatest(coalesce(p_last_step, 1), 1) or last1.at <= now() - interval '21 days')
   order by md5(one.cid::text || p_series::text || p_round::text)
   limit greatest(coalesce(p_max, 50), 1);
end $$;
revoke all on function public.mk_round_recipients(uuid, integer, timestamptz, integer, integer) from public, anon, authenticated;
grant execute on function public.mk_round_recipients(uuid, integer, timestamptz, integer, integer) to service_role;

notify pgrst, 'reload schema';
