-- 193 · Base · Maya › Campaigns: automatic e-mail campaigns Maya writes from a goal, sent by the series engine
-- (mk_recurring + marketing-hub rec_due, SQL 182/183). A Maya campaign is a plain series (ai = false) with one e-mail
-- that repeats on its schedule; who gets each send is the list minus:
--   · anyone THIS campaign already e-mailed in the last series_avoid_days (36500 = never again; 90 = everyone again
--     every 3 months; 0 = no such rule, as before),
--   · with only_since set, anyone who came into the CRM before it (contacts.created_at): "only people who arrive from now on",
--   · as before: anyone the company e-mailed in the last avoid_days, unsubscribes (skipped when sending).
-- Additive: new columns with defaults that keep every existing series as it was; the recipients function keeps its signature.
-- Replaces 191 (written, never applied — not needed any more).

alter table public.mk_recurring
  add column if not exists kind text not null default 'series',
  add column if not exists maya jsonb not null default '{}'::jsonb,
  add column if not exists series_avoid_days integer not null default 0,
  add column if not exists only_since timestamptz;

create index if not exists mk_recurring_kind on public.mk_recurring (tenant_id, kind);

create or replace function public.mk_server_recipients(p_campaign uuid, p_avoid_days integer, p_max integer)
returns table (contact_id uuid, email text, first_name text, last_name text, job text, city text, company text)
language plpgsql stable security definer set search_path = public as $$
declare c record; v_avoid integer := 0; v_since timestamptz := null;   -- scalars: a record left unassigned breaks campaigns without a series
begin
  select id, tenant_id, list_id, recurring_id into c from public.marketing_campaigns where id = p_campaign;
  if c.id is null or c.list_id is null then return; end if;
  if c.recurring_id is not null then
    select coalesce(r.series_avoid_days, 0), r.only_since into v_avoid, v_since from public.mk_recurring r where r.id = c.recurring_id;
    v_avoid := coalesce(v_avoid, 0);
  end if;
  return query
  with ppl as (select unnest(public.mk_recurring_people(c.tenant_id, c.list_id)) as id),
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
  )
  select ct.id, lower(btrim(ct.email)), coalesce(ct.first_name, ''), coalesce(ct.last_name, ''), coalesce(ct.position, ''),
         coalesce(ct.city, co.city, ''), coalesce(co.name, '')
    from ppl join public.contacts ct on ct.id = ppl.id
    left join lateral (select x.name, x.city from public.company_contacts cc join public.companies x on x.id = cc.company_id
                        where cc.contact_id = ct.id limit 1) co on true
   where coalesce(btrim(ct.email), '') <> ''
     and not exists (select 1 from recent r where r.em = lower(btrim(ct.email)))
     and not exists (select 1 from mine m where m.em = lower(btrim(ct.email)))
     and (v_since is null or ct.created_at >= v_since)
   order by ct.created_at desc nulls last, md5(ct.id::text || p_campaign::text)
   limit greatest(coalesce(p_max, 300), 1);
end $$;
revoke all on function public.mk_server_recipients(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.mk_server_recipients(uuid, integer, integer) to service_role;

/** a few real people of a list (the user's own company), to preview an e-mail with their names */
create or replace function public.mk_list_sample(p_list uuid, p_n integer default 3)
returns table (contact_id uuid, email text, first_name text, last_name text, job text, city text, company text, country text)
language sql stable security definer set search_path = public as $$
  with ppl as (select unnest(public.mk_recurring_people(public.current_tenant(), p_list)) as id)
  select ct.id, lower(btrim(ct.email)), coalesce(ct.first_name, ''), coalesce(ct.last_name, ''), coalesce(ct.position, ''),
         coalesce(ct.city, co.city, ''), coalesce(co.name, ''), coalesce(ct.country, '')
    from ppl join public.contacts ct on ct.id = ppl.id and ct.tenant_id = public.current_tenant()
    left join lateral (select x.name, x.city from public.company_contacts cc join public.companies x on x.id = cc.company_id
                        where cc.contact_id = ct.id limit 1) co on true
   where coalesce(btrim(ct.email), '') <> '' and coalesce(ct.first_name, '') <> ''
   order by md5(ct.id::text) limit least(greatest(coalesce(p_n, 3), 1), 10);
$$;
revoke all on function public.mk_list_sample(uuid, integer) from public, anon;
grant execute on function public.mk_list_sample(uuid, integer) to authenticated;

notify pgrst, 'reload schema';
