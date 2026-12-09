-- 200 · Base · Maya › Campaigns: each person in their own language (2026-12-09).
--   The app works out each person's language from their country (Spain, Mexico… → es; Portugal, Brazil… → pt;
--   France… → fr; Germany, Austria… → de; Italy → it; the rest → en), Maya translates every e-mail into the languages
--   the lists need (maya->'langs', each version's / round's "tr"), and marketing-hub sends each person their language.
-- This function says which countries the chosen lists have (each e-mail once), so the app knows the languages needed.
-- Additive: one new function (the caller's own company, like mk_lists_reach).

create or replace function public.mk_lists_countries(p_lists uuid[])
returns table (country text, n integer)
language sql stable security definer set search_path = public as $$
  with m as (
    select distinct u.id as cid
      from unnest(coalesce(p_lists, '{}')) l(id) cross join lateral unnest(public.mk_recurring_people(public.current_tenant(), l.id)) u(id)
  ),
  one as (
    select distinct on (lower(btrim(ct.email))) coalesce(nullif(btrim(ct.country), ''), '') as co
      from m join public.contacts ct on ct.id = m.cid and ct.tenant_id = public.current_tenant()
     where coalesce(btrim(ct.email), '') <> ''
     order by lower(btrim(ct.email)), ct.created_at desc nulls last
  )
  select co, count(*)::int from one group by co order by 2 desc;
$$;
revoke all on function public.mk_lists_countries(uuid[]) from public, anon;
grant execute on function public.mk_lists_countries(uuid[]) to authenticated, service_role;

notify pgrst, 'reload schema';
