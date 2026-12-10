-- 205 · Base · Maya › Campaigns › Who got it: the journey panel (2026-12-11).
--   On the right of "Who got it": each e-mail and its iterations with how many got it, replied and booked, what the AI
--   cost to write it, and where the people came from (each list / Maya search of the campaign).
--   · platform_ai_usage.ref_id: what a call was for (here: the campaign, mk_recurring.id). Filled by ai-gateway for
--     a campaign's own calls (writing, translating, the sequence job); older calls have none.
--   · mk_campaign_ai(p_series): that campaign's AI calls (when, €, tokens, what) — to put a cost on each iteration.
--   · mk_campaign_lists(p_series): per list or Maya search of the campaign: how many people are in it now, how many
--     the campaign wrote to, replied, booked a demo (a booking after their first e-mail, not cancelled).
-- Additive: one nullable column + index, two read-only functions (the caller's own company only).

alter table public.platform_ai_usage add column if not exists ref_id uuid;
create index if not exists platform_ai_usage_ref_idx on public.platform_ai_usage (tenant_id, ref_id) where ref_id is not null;

create or replace function public.mk_campaign_ai(p_series uuid)
returns table (at timestamptz, eur numeric, tokens bigint, feature text)
language sql stable security definer set search_path = public as $$
  select u.at, coalesce(u.cost_eur, 0), (u.input_tokens + u.output_tokens)::bigint, u.feature
    from public.platform_ai_usage u
    join public.mk_recurring r on r.id = p_series and r.tenant_id = public.current_tenant()
   where u.tenant_id = r.tenant_id and u.ref_id = p_series
   order by u.at;
$$;
revoke all on function public.mk_campaign_ai(uuid) from public, anon;
grant execute on function public.mk_campaign_ai(uuid) to authenticated;

create or replace function public.mk_campaign_lists(p_series uuid)
returns table (list_id uuid, name text, from_search boolean, people integer, reached integer, replied integer, demos integer)
language sql stable security definer set search_path = public as $$
  with r as (
    select id, tenant_id, maya from public.mk_recurring where id = p_series and tenant_id = public.current_tenant()
  ), ls as (
    select l.id, false as from_search from r cross join lateral jsonb_array_elements_text(coalesce(r.maya->'lists', '[]'::jsonb)) x(v)
      join public.marketing_lists l on l.id::text = x.v and l.tenant_id = r.tenant_id
    union
    select p.list_id, true from r cross join lateral jsonb_array_elements_text(coalesce(r.maya->'plans', '[]'::jsonb)) x(v)
      join public.mk_prospect_plans p on p.id::text = x.v and p.tenant_id = r.tenant_id
     where p.list_id is not null
  ), mem as (
    select ls.id as list_id, u.id as contact_id from ls cross join lateral unnest(public.mk_recurring_people(public.current_tenant(), ls.id)) u(id)
  ), s as (
    select x.contact_id, lower(btrim(x.email)) as em, min(coalesce(x.sent_at, x.created_at)) as first_at, bool_or(x.replied_at is not null) as replied
      from public.marketing_sends x join public.marketing_campaigns mc on mc.id = x.campaign_id
     where mc.recurring_id = p_series and x.status = 'sent' and x.tenant_id = public.current_tenant()
     group by x.contact_id, lower(btrim(x.email))
  )
  select ls.id, l.name, bool_or(ls.from_search),
         (select count(distinct m2.contact_id)::int from mem m2 where m2.list_id = ls.id),
         count(distinct s.em)::int,
         (count(distinct s.em) filter (where s.replied))::int,
         (count(distinct s.em) filter (where exists (select 1 from public.mk_bookings k where k.tenant_id = public.current_tenant()
                                                       and lower(btrim(k.email)) = s.em and k.created_at >= s.first_at and k.status <> 'cancelled')))::int
    from ls join public.marketing_lists l on l.id = ls.id
    left join mem on mem.list_id = ls.id
    left join s on s.contact_id = mem.contact_id
   group by ls.id, l.name
   order by 5 desc, 2;
$$;
revoke all on function public.mk_campaign_lists(uuid) from public, anon;
grant execute on function public.mk_campaign_lists(uuid) to authenticated;
