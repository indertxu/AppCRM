-- 204 · Base · Who of these people is already in the CRM (2026-12-10).
--   Imports into lists (Lusha: search people / a Lusha export → contacts + a Marketing list) now ask what to do with
--   the people already in the CRM — fill their empty fields, replace with the new data, or keep the CRM's — like
--   Contacts › Import. This finds them, for many people in one call, by any data they share, best first:
--     1 the same e-mail · 2 the same LinkedIn profile · 3 the same phone (mobile or landline, the last 9 digits,
--     either way round, and the same first name when the row has one — a shared switchboard isn't the same person) · 4 the same full name at the same company (its website domain or its name)
--     · 5 the same full name, when the row has no e-mail and only one contact in the CRM has that name.
--   It returns the contact's current data, so the app can say what would be filled or changed.
-- Additive: one new read-only function, security invoker (the caller's company only, by the contacts' own RLS).

create or replace function public.contacts_match(p_rows jsonb)
returns table (k text, contact_id uuid, found_by text, first_name text, last_name text, "position" text, email text,
               phone text, landline text, linkedin text, city text, province text, country text)
language sql stable security invoker set search_path = public as $$
  with r as (
    select x->>'k' as k,
           nullif(lower(btrim(x->>'email')), '') as em,
           nullif(lower(substring(coalesce(x->>'linkedin', '') from 'linkedin\.com/(?:in|pub)/([^/?#]+)')), '') as li,
           nullif(right(regexp_replace(coalesce(x->>'phone', ''), '\D', '', 'g'), 9), '') as ph,
           nullif(right(regexp_replace(coalesce(x->>'landline', ''), '\D', '', 'g'), 9), '') as ph2,
           nullif(btrim(regexp_replace(lower(translate(coalesce(x->>'first', '') || ' ' || coalesce(x->>'last', ''),
             'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ', 'aaaaaeeeeiiiiooooouuuuncaaaaaeeeeiiiiooooouuuunc')), '[^a-z ]+', ' ', 'g')), '') as nm,
           nullif(lower(btrim(x->>'domain')), '') as dom,
           nullif(lower(btrim(x->>'company')), '') as co
      from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x
  ), c as (
    select t.id,
           nullif(lower(btrim(t.email)), '') as em,
           nullif(lower(substring(coalesce(t.linkedin, '') from 'linkedin\.com/(?:in|pub)/([^/?#]+)')), '') as li,
           nullif(right(regexp_replace(coalesce(t.phone, ''), '\D', '', 'g'), 9), '') as ph,
           nullif(right(regexp_replace(coalesce(t.landline, ''), '\D', '', 'g'), 9), '') as ph2,
           nullif(btrim(regexp_replace(lower(translate(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, ''),
             'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ', 'aaaaaeeeeiiiiooooouuuuncaaaaaeeeeiiiiooooouuuunc')), '[^a-z ]+', ' ', 'g')), '') as nm
      from public.contacts t
  ), names as (
    select nm, count(*) as n from c where nm is not null group by nm
  ), m as (
    select r.k, c.id, 1 as p, 'email' as by, (c.nm is not distinct from r.nm)::int as q from r join c on r.em is not null and c.em = r.em
    union all select r.k, c.id, 2, 'linkedin', (c.nm is not distinct from r.nm)::int from r join c on r.li is not null and c.li = r.li
    union all select r.k, c.id, 3, 'phone', (c.nm is not distinct from r.nm)::int from r join c on length(r.ph) >= 7 and c.ph = r.ph and (r.nm is null or split_part(c.nm, ' ', 1) = split_part(r.nm, ' ', 1))
    union all select r.k, c.id, 3, 'phone', (c.nm is not distinct from r.nm)::int from r join c on length(r.ph) >= 7 and c.ph2 = r.ph and (r.nm is null or split_part(c.nm, ' ', 1) = split_part(r.nm, ' ', 1))
    union all select r.k, c.id, 3, 'phone', (c.nm is not distinct from r.nm)::int from r join c on length(r.ph2) >= 7 and c.ph = r.ph2 and (r.nm is null or split_part(c.nm, ' ', 1) = split_part(r.nm, ' ', 1))
    union all select r.k, c.id, 3, 'phone', (c.nm is not distinct from r.nm)::int from r join c on length(r.ph2) >= 7 and c.ph2 = r.ph2 and (r.nm is null or split_part(c.nm, ' ', 1) = split_part(r.nm, ' ', 1))
    union all select r.k, c.id, 4, 'name', 1 from r join c on r.nm is not null and c.nm = r.nm and position(' ' in r.nm) > 0
      where (r.dom is not null or r.co is not null)
        and exists (select 1 from public.company_contacts cc join public.companies y on y.id = cc.company_id
                     where cc.contact_id = c.id
                       and ((r.dom is not null and lower(coalesce(y.website, '')) like '%' || r.dom || '%')
                         or (r.co is not null and lower(btrim(y.name)) = r.co)))
    union all select r.k, c.id, 5, 'name', 1 from r join c on r.nm is not null and c.nm = r.nm and position(' ' in r.nm) > 0
      join names n on n.nm = r.nm and n.n = 1
      where r.em is null
  ), best as (
    select distinct on (m.k) m.k, m.id, m.by from m where m.k is not null order by m.k, m.p, m.q desc
  )
  select best.k, t.id, best.by, t.first_name, t.last_name, t."position", t.email, t.phone, t.landline, t.linkedin, t.city, t.province, t.country
    from best join public.contacts t on t.id = best.id;
$$;
revoke all on function public.contacts_match(jsonb) from public, anon;
grant execute on function public.contacts_match(jsonb) to authenticated;
