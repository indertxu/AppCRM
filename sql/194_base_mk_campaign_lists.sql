-- 194 · Base · Maya › Campaigns: a campaign goes to SEVERAL lists (and Maya's searches, through their own lists).
-- mk_recurring.maya->'list_ids' (uuid strings) = every list the campaign reads; mk_recurring.list_id stays the first
-- (the series engine needs one). Each person once (by e-mail), newest contacts first. Two helpers for the app:
-- mk_lists_reach(uuid[]) (people with an e-mail) and mk_lists_sample(uuid[], n) (a few real people, for the preview).
-- Replaces the body of mk_server_recipients (signature unchanged; a series without list_ids works as before).
-- APPLIED 2026-12-08 as 194 + 194b (the final version is below).

create or replace function public.mk_server_recipients(p_campaign uuid, p_avoid_days integer, p_max integer)
returns table (contact_id uuid, email text, first_name text, last_name text, job text, city text, company text)
language plpgsql stable security definer set search_path = public as $$
declare c record; v_avoid integer := 0; v_since timestamptz := null; v_lists uuid[] := null;
begin
  select id, tenant_id, list_id, recurring_id into c from public.marketing_campaigns where id = p_campaign;
  if c.id is null or c.list_id is null then return; end if;
  if c.recurring_id is not null then
    select coalesce(r.series_avoid_days, 0), r.only_since,
           (select array_agg(x::uuid) from jsonb_array_elements_text(case when jsonb_typeof(r.maya->'list_ids') = 'array' then r.maya->'list_ids' else '[]'::jsonb end) x where x ~ '^[0-9a-f-]{36}$')
      into v_avoid, v_since, v_lists from public.mk_recurring r where r.id = c.recurring_id;
    v_avoid := coalesce(v_avoid, 0);
  end if;
  if v_lists is null or array_length(v_lists, 1) is null then v_lists := array[c.list_id]; end if;
  return query
  with ppl as (select distinct u.id from unnest(v_lists) l(id) cross join lateral unnest(public.mk_recurring_people(c.tenant_id, l.id)) u(id)),
  recent as (
    select distinct lower(btrim(x.email)) as em from public.marketing_sends x
     where x.tenant_id = c.tenant_id and x.status = 'sent' and p_avoid_days > 0
       and x.sent_at > now() - make_interval(days => p_avoid_days)
  ),
  mine as (
    select distinct lower(btrim(x.email)) as em from public.marketing_sends x
      join public.marketing_campaigns mc on mc.id = x.campaign_id
     where v_avoid > 0 and mc.recurring_id = c.recurring_id and x.status = 'sent'
       and x.sent_at > now() - make_interval(days => least(v_avoid, 36500))
  ),
  one as (
    select distinct on (lower(btrim(ct.email))) ct.id as cid, lower(btrim(ct.email)) as em, coalesce(ct.first_name, '') as fn, coalesce(ct.last_name, '') as ln,
           coalesce(ct.position, '') as jb, coalesce(ct.city, co.city, '') as ci, coalesce(co.name, '') as cn, ct.created_at as at
      from ppl join public.contacts ct on ct.id = ppl.id
      left join lateral (select x.name, x.city from public.company_contacts cc join public.companies x on x.id = cc.company_id
                          where cc.contact_id = ct.id limit 1) co on true
     where coalesce(btrim(ct.email), '') <> ''
       and not exists (select 1 from recent r where r.em = lower(btrim(ct.email)))
       and not exists (select 1 from mine m where m.em = lower(btrim(ct.email)))
       and (v_since is null or ct.created_at >= v_since)
     order by lower(btrim(ct.email)), ct.created_at desc nulls last
  )
  select one.cid, one.em, one.fn, one.ln, one.jb, one.ci, one.cn from one
   order by one.at desc nulls last, md5(one.cid::text || p_campaign::text)
   limit greatest(coalesce(p_max, 300), 1);
end $$;
revoke all on function public.mk_server_recipients(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.mk_server_recipients(uuid, integer, integer) to service_role;

create or replace function public.mk_lists_reach(p_lists uuid[])
returns integer language sql stable security definer set search_path = public as $$
  select count(distinct lower(btrim(ct.email)))::int
    from unnest(coalesce(p_lists, '{}')) l(id)
    cross join lateral unnest(public.mk_recurring_people(public.current_tenant(), l.id)) u(id)
    join public.contacts ct on ct.id = u.id and ct.tenant_id = public.current_tenant()
   where coalesce(btrim(ct.email), '') <> '';
$$;
revoke all on function public.mk_lists_reach(uuid[]) from public, anon;
grant execute on function public.mk_lists_reach(uuid[]) to authenticated;

create or replace function public.mk_lists_sample(p_lists uuid[], p_n integer default 3)
returns table (contact_id uuid, email text, first_name text, last_name text, job text, city text, company text, country text)
language sql stable security definer set search_path = public as $$
  with ppl as (select distinct u.id from unnest(coalesce(p_lists, '{}')) l(id) cross join lateral unnest(public.mk_recurring_people(public.current_tenant(), l.id)) u(id))
  select ct.id, lower(btrim(ct.email)), coalesce(ct.first_name, ''), coalesce(ct.last_name, ''), coalesce(ct.position, ''),
         coalesce(ct.city, co.city, ''), coalesce(co.name, ''), coalesce(ct.country, '')
    from ppl join public.contacts ct on ct.id = ppl.id and ct.tenant_id = public.current_tenant()
    left join lateral (select x.name, x.city from public.company_contacts cc join public.companies x on x.id = cc.company_id
                        where cc.contact_id = ct.id limit 1) co on true
   where coalesce(btrim(ct.email), '') <> '' and coalesce(ct.first_name, '') <> ''
   order by md5(ct.id::text) limit least(greatest(coalesce(p_n, 3), 1), 10);
$$;
revoke all on function public.mk_lists_sample(uuid[], integer) from public, anon;
grant execute on function public.mk_lists_sample(uuid[], integer) to authenticated;

notify pgrst, 'reload schema';
