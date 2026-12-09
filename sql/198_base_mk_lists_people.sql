-- 198 · Base · Maya › Campaigns › Who gets it: everyone in the chosen lists, not just a sample (2026-12-09).
--   The people of several lists, each e-mail once (the same rule as the sends: lower(trim(email)), the newest contact),
--   page by page and searchable; and the counts behind "N people": with an e-mail, repeated across lists, without e-mail.
-- Additive: two new functions (the caller's own company, like mk_lists_reach / mk_lists_sample).

/** everyone in the lists with an e-mail, each e-mail once: in how many of these lists they are; by name; a page at a time */
create or replace function public.mk_lists_people(p_lists uuid[], p_q text default null, p_limit integer default 50, p_offset integer default 0)
returns table (contact_id uuid, email text, first_name text, last_name text, job text, city text, company text, country text, in_lists integer)
language sql stable security definer set search_path = public as $$
  with m as (
    select l.id as list_id, u.id as cid
      from unnest(coalesce(p_lists, '{}')) l(id) cross join lateral unnest(public.mk_recurring_people(public.current_tenant(), l.id)) u(id)
  ),
  per as (
    select lower(btrim(ct.email)) as em, count(distinct m.list_id)::int as n
      from m join public.contacts ct on ct.id = m.cid and ct.tenant_id = public.current_tenant()
     where coalesce(btrim(ct.email), '') <> '' group by 1
  ),
  one as (
    select distinct on (lower(btrim(ct.email))) ct.id, lower(btrim(ct.email)) as em, coalesce(ct.first_name, '') as fn, coalesce(ct.last_name, '') as ln,
           coalesce(ct.position, '') as jb, coalesce(ct.city, '') as ci, coalesce(ct.country, '') as co
      from (select distinct cid from m) x join public.contacts ct on ct.id = x.cid and ct.tenant_id = public.current_tenant()
     where coalesce(btrim(ct.email), '') <> ''
     order by lower(btrim(ct.email)), ct.created_at desc nulls last
  )
  select one.id, one.em, one.fn, one.ln, one.jb, coalesce(nullif(one.ci, ''), cx.city, ''), coalesce(cx.name, ''), one.co, per.n
    from one join per on per.em = one.em
    left join lateral (select x.name, x.city from public.company_contacts cc join public.companies x on x.id = cc.company_id
                        where cc.contact_id = one.id limit 1) cx on true
   where coalesce(btrim(p_q), '') = ''
      or (one.fn || ' ' || one.ln || ' ' || one.em || ' ' || one.jb || ' ' || coalesce(cx.name, '')) ilike '%' || btrim(p_q) || '%'
   order by nullif(btrim(one.fn || ' ' || one.ln), '') nulls last, one.em
   limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
$$;
revoke all on function public.mk_lists_people(uuid[], text, integer, integer) from public, anon;
grant execute on function public.mk_lists_people(uuid[], text, integer, integer) to authenticated, service_role;

/** the counts behind "N people": distinct e-mails, the same e-mail in more than one list, people without an e-mail */
create or replace function public.mk_lists_counts(p_lists uuid[])
returns jsonb language sql stable security definer set search_path = public as $$
  with m as (
    select l.id as list_id, u.id as cid
      from unnest(coalesce(p_lists, '{}')) l(id) cross join lateral unnest(public.mk_recurring_people(public.current_tenant(), l.id)) u(id)
  ),
  r as (select m.list_id, ct.id as cid, nullif(lower(btrim(ct.email)), '') as em
          from m join public.contacts ct on ct.id = m.cid and ct.tenant_id = public.current_tenant())
  select jsonb_build_object(
    'people', (select count(distinct em) from r where em is not null),
    'entries', (select count(*) from (select distinct list_id, em from r where em is not null) x),
    'no_email', (select count(distinct cid) from r where em is null),
    'same_email', (select count(*) from (select em from r where em is not null group by em having count(distinct cid) > 1) y));
$$;
revoke all on function public.mk_lists_counts(uuid[]) from public, anon;
grant execute on function public.mk_lists_counts(uuid[]) to authenticated, service_role;

notify pgrst, 'reload schema';
