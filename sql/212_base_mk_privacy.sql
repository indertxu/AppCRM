-- 212 (Base, 2026-12-14): Maya › Privacy — what the GDPR / LSSI ask of cold e-mail, built into sending.
--   mk_privacy      one row per company: who is responsible (controller), the Art. 14 notice on/off, how long prospects are
--                   kept (retention, off until switched on), and who never gets an e-mail: countries, countries where only
--                   people with consent or an existing relationship may be written to (LSSI art. 21), sources, personal
--                   addresses, people without a company. contract_types = the company relationship labels that count as an
--                   existing relationship.
--   mk_lia          the legitimate-interest assessment of each Maya campaign (mk_recurring): purpose, necessity, balance,
--                   safeguards, outcome, who approved it and when.
--   mk_consents     who said yes (or has a contract): email, basis, where, when.
--   mk_dsr          every request from a person (access, erasure, objection) and what was done.
--   mk_privacy_gate(tenant, email, contact)      → null, or why this e-mail must not go (marketing-hub, before sending)
--   mk_privacy_info(send)                          → what the "your data" page shows (service role only)
--   mk_privacy_erase(send)                         → erases the person (contact, prospects, the e-mail address on sends),
--                                                    keeps the address on the do-not-contact list, logs it
--   mk_privacy_retention_preview() / mk_privacy_retention()  → prospects / contacts kept past the period (daily cron)
-- Additive only.

create table if not exists public.mk_privacy (
  tenant_id uuid primary key default public.current_tenant() references public.tenants(id) on delete cascade,
  controller_name text, controller_address text, privacy_email text, dpo_email text, policy_url text,
  app_url text,
  notice_on boolean not null default true,
  retention_on boolean not null default false,
  retention_months int not null default 12 check (retention_months between 1 and 60),
  block_countries text[] not null default '{}',
  consent_countries text[] not null default '{}',
  contract_types text[] not null default '{}',
  block_sources text[] not null default '{}',
  block_personal boolean not null default true,
  block_no_company boolean not null default false,
  last_retention jsonb,
  updated_by uuid, updated_at timestamptz not null default now()
);
alter table public.mk_privacy enable row level security;
drop policy if exists mk_privacy_rw on public.mk_privacy;
create policy mk_privacy_rw on public.mk_privacy for all to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());

alter table public.mk_privacy add column if not exists app_url text;   -- the app's address, for the /d/<send> link in the notice

create table if not exists public.mk_lia (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.current_tenant() references public.tenants(id) on delete cascade,
  series_id uuid not null,
  answers jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'approved', 'rejected')),
  approved_by uuid, approved_name text, approved_at timestamptz,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (tenant_id, series_id)
);
alter table public.mk_lia enable row level security;
drop policy if exists mk_lia_rw on public.mk_lia;
create policy mk_lia_rw on public.mk_lia for all to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());

create table if not exists public.mk_consents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.current_tenant() references public.tenants(id) on delete cascade,
  email text not null,
  basis text not null default 'consent' check (basis in ('consent', 'contract')),
  source text, note text,
  given_at timestamptz not null default now(),
  created_by uuid, created_at timestamptz not null default now()
);
create unique index if not exists mk_consents_email on public.mk_consents (tenant_id, lower(email));
alter table public.mk_consents enable row level security;
drop policy if exists mk_consents_rw on public.mk_consents;
create policy mk_consents_rw on public.mk_consents for all to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());

create table if not exists public.mk_dsr (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email text,
  kind text not null check (kind in ('access', 'erase', 'object', 'retention')),
  via text not null default 'page',
  detail jsonb,
  created_at timestamptz not null default now()
);
create index if not exists mk_dsr_tenant on public.mk_dsr (tenant_id, created_at desc);
alter table public.mk_dsr enable row level security;
drop policy if exists mk_dsr_r on public.mk_dsr;
create policy mk_dsr_r on public.mk_dsr for select to authenticated using (tenant_id = public.current_tenant());

/* where a person's data came from: the Find people source (Lusha, Apollo, Hunter) when there is one */
create or replace function public.mk_privacy_source(p_tenant uuid, p_email text, p_contact uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('source', p.source, 'at', coalesce(p.revealed_at, p.found_at), 'country', p.country, 'company', p.company_name)
       from public.mk_prospects p
      where p.tenant_id = p_tenant and ((p_contact is not null and p.contact_id = p_contact) or (p_email is not null and lower(p.email) = lower(p_email)))
      order by p.found_at limit 1),
    (select jsonb_build_object('source', case when c.import_batch_id is not null then 'import' else 'crm' end, 'at', c.created_at, 'country', c.country, 'company', null)
       from public.contacts c where c.tenant_id = p_tenant and ((p_contact is not null and c.id = p_contact) or (p_contact is null and lower(c.email) = lower(p_email))) limit 1),
    '{}'::jsonb)
$$;

/* null when the e-mail may go; otherwise why not (said on the send as "skipped") */
create or replace function public.mk_privacy_gate(p_tenant uuid, p_email text, p_contact uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  s public.mk_privacy; dom text; src jsonb; ctry text; has_co boolean;
  personal text[] := array['gmail.com','googlemail.com','hotmail.com','hotmail.es','outlook.com','outlook.es','live.com','live.es','msn.com',
    'yahoo.com','yahoo.es','icloud.com','me.com','mac.com','aol.com','gmx.com','gmx.es','gmx.de','web.de','protonmail.com','proton.me',
    'telefonica.net','terra.es','orange.es','libero.it','laposte.net','free.fr','wanadoo.fr','sapo.pt','yandex.com','mail.com','zoho.com'];
begin
  select * into s from public.mk_privacy where tenant_id = p_tenant;
  if not found then s.block_personal := true; s.block_countries := '{}'; s.consent_countries := '{}'; s.block_sources := '{}'; s.contract_types := '{}'; s.block_no_company := false; end if;
  dom := lower(split_part(coalesce(p_email, ''), '@', 2));
  if s.block_personal and dom = any(personal) then return 'Personal address (Privacy settings).'; end if;
  src := public.mk_privacy_source(p_tenant, p_email, p_contact);
  if coalesce(src ->> 'source', '') <> '' and (src ->> 'source') = any(s.block_sources) then return 'Its source is blocked (Privacy settings).'; end if;
  ctry := upper(coalesce(nullif((select c.country from public.contacts c where c.id = p_contact and c.tenant_id = p_tenant), ''),
                         nullif(src ->> 'country', ''),
                         (select x.country from public.company_contacts cc join public.companies x on x.id = cc.company_id where cc.contact_id = p_contact and x.country is not null limit 1),
                         case when dom ~ '\.(es|pt|it|fr|de|nl|be|dk|se|no|fi|ie|at|ch|pl|mx|co|ar|cl|pe|br|uk)$' then upper(regexp_replace(dom, '^.*\.', '')) end, ''));
  if ctry = 'UK' then ctry := 'GB'; end if;
  if ctry <> '' and ctry = any(s.block_countries) then return 'Country blocked (Privacy settings).'; end if;
  if s.block_no_company then
    has_co := exists (select 1 from public.company_contacts cc where cc.contact_id = p_contact) or coalesce(src ->> 'company', '') <> '';
    if not has_co then return 'No company (Privacy settings).'; end if;
  end if;
  if ctry <> '' and ctry = any(s.consent_countries) then
    if exists (select 1 from public.mk_consents k where k.tenant_id = p_tenant and lower(k.email) = lower(p_email)) then return null; end if;
    if cardinality(s.contract_types) > 0 and exists (
      select 1 from public.company_contacts cc join public.companies x on x.id = cc.company_id
       where cc.contact_id = p_contact and x.relationship && s.contract_types) then return null; end if;
    return 'No consent or existing relationship (' || ctry || ' · Privacy settings).';
  end if;
  return null;
end $$;
revoke all on function public.mk_privacy_gate(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.mk_privacy_gate(uuid, text, uuid) to service_role;
revoke all on function public.mk_privacy_source(uuid, text, uuid) from public, anon;
grant execute on function public.mk_privacy_source(uuid, text, uuid) to authenticated, service_role;

/* the "your data" page: the controller, what we hold about the person, where from, what we sent */
create or replace function public.mk_privacy_info(p_send uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s record; c record; pv public.mk_privacy; tn text; src jsonb; sends jsonb;
begin
  select id, tenant_id, contact_id, email, name into s from public.marketing_sends where id = p_send;
  if not found or s.email is null then return null; end if;
  select * into pv from public.mk_privacy where tenant_id = s.tenant_id;
  select name into tn from public.tenants where id = s.tenant_id;
  select id, first_name, last_name, position, email, phone, city, country, linkedin, created_at into c
    from public.contacts where tenant_id = s.tenant_id and (id = s.contact_id or (s.contact_id is null and lower(email) = lower(s.email))) limit 1;
  src := public.mk_privacy_source(s.tenant_id, s.email, s.contact_id);
  select coalesce(jsonb_agg(jsonb_build_object('at', x.sent_at, 'opened', x.opened_at is not null, 'clicked', x.clicked_at is not null) order by x.sent_at desc), '[]'::jsonb)
    into sends from (select sent_at, opened_at, clicked_at from public.marketing_sends where tenant_id = s.tenant_id and lower(email) = lower(s.email) and sent_at is not null order by sent_at desc limit 50) x;
  return jsonb_build_object(
    'controller', jsonb_build_object('name', coalesce(nullif(pv.controller_name, ''), tn), 'address', pv.controller_address, 'email', pv.privacy_email, 'dpo', pv.dpo_email, 'policy', pv.policy_url),
    'retention_months', case when pv.retention_on then pv.retention_months end,
    'person', jsonb_build_object('name', coalesce(nullif(trim(concat_ws(' ', c.first_name, c.last_name)), ''), s.name), 'email', s.email, 'position', c.position, 'phone', c.phone,
      'city', c.city, 'country', c.country, 'linkedin', c.linkedin,
      'company', (select x.name from public.company_contacts cc join public.companies x on x.id = cc.company_id where cc.contact_id = c.id limit 1)),
    'source', src, 'sends', sends,
    'unsubscribed', exists (select 1 from public.marketing_unsubscribes u where u.tenant_id = s.tenant_id and lower(u.email) = lower(s.email)));
end $$;
revoke all on function public.mk_privacy_info(uuid) from public, anon, authenticated;
grant execute on function public.mk_privacy_info(uuid) to service_role;

/* erasure on request: the contact, the prospects, the address on every send; the address stays on the do-not-contact list
   (so they are never written to again — the one thing kept, as the GDPR allows) */
create or replace function public.mk_privacy_erase(p_send uuid, p_via text default 'page')
returns jsonb language plpgsql security definer set search_path = public as $$
declare s record; em text; n_c int := 0; n_p int := 0; n_s int := 0; cid uuid;
begin
  select id, tenant_id, contact_id, email into s from public.marketing_sends where id = p_send;
  if not found or s.email is null then return jsonb_build_object('ok', false); end if;
  em := lower(s.email);
  insert into public.marketing_unsubscribes (tenant_id, email, reason, source)
    select s.tenant_id, em, 'Erasure requested (GDPR art. 17)', 'link'
     where not exists (select 1 from public.marketing_unsubscribes u where u.tenant_id = s.tenant_id and lower(u.email) = em);
  delete from public.mk_prospects where tenant_id = s.tenant_id and (lower(email) = em or (s.contact_id is not null and contact_id = s.contact_id));
  get diagnostics n_p = row_count;
  for cid in select id from public.contacts where tenant_id = s.tenant_id and (lower(email) = em or id = s.contact_id) loop
    begin
      delete from public.company_contacts where contact_id = cid;
      delete from public.contacts where id = cid; n_c := n_c + 1;
    exception when others then
      update public.contacts set first_name = null, last_name = null, position = null, email = null, phone = null, city = null, linkedin = null, notes = null, marketing_opt_out = true where id = cid;
      n_c := n_c + 1;
    end;
  end loop;
  update public.marketing_sends set name = null, merge = '{}'::jsonb, reply_preview = null, contact_id = null where tenant_id = s.tenant_id and lower(email) = em;
  get diagnostics n_s = row_count;
  insert into public.mk_dsr (tenant_id, email, kind, via, detail) values (s.tenant_id, em, 'erase', p_via, jsonb_build_object('contacts', n_c, 'prospects', n_p, 'sends', n_s));
  return jsonb_build_object('ok', true, 'contacts', n_c, 'prospects', n_p, 'sends', n_s);
end $$;
revoke all on function public.mk_privacy_erase(uuid, text) from public, anon, authenticated;
grant execute on function public.mk_privacy_erase(uuid, text) to service_role;

/* a logged request that only reads (access / objection) */
create or replace function public.mk_privacy_log(p_send uuid, p_kind text)
returns void language sql security definer set search_path = public as $$
  insert into public.mk_dsr (tenant_id, email, kind, via)
  select tenant_id, lower(email), p_kind, 'page' from public.marketing_sends where id = p_send and email is not null and p_kind in ('access', 'object');
$$;
revoke all on function public.mk_privacy_log(uuid, text) from public, anon, authenticated;
grant execute on function public.mk_privacy_log(uuid, text) to service_role;

/* retention: prospects found more than N months ago that never turned into a conversation, and the contacts made from them
   (no reply, no click, no company relationship that counts) */
create or replace function public.mk_privacy_retention_due(p_tenant uuid)
returns table (kind text, id uuid) language sql stable security definer set search_path = public as $$
  with s as (select * from public.mk_privacy where tenant_id = p_tenant),
  cut as (select now() - make_interval(months => (select retention_months from s)) as t)
  select 'prospect', p.id from public.mk_prospects p, cut
   where p.tenant_id = p_tenant and p.found_at < cut.t and p.contact_id is null
  union all
  select 'contact', c.id from public.contacts c, cut
   where c.tenant_id = p_tenant and c.created_at < cut.t
     and exists (select 1 from public.mk_prospects p where p.tenant_id = p_tenant and p.contact_id = c.id)
     and not exists (select 1 from public.marketing_sends m where m.tenant_id = p_tenant and (m.contact_id = c.id or lower(m.email) = lower(c.email))
                       and (m.replied_at is not null or m.clicked_at is not null))
     and not exists (select 1 from public.company_contacts cc join public.companies x on x.id = cc.company_id
                      where cc.contact_id = c.id and x.relationship && coalesce((select contract_types from s), '{}'))
     and not exists (select 1 from public.mk_consents k where k.tenant_id = p_tenant and lower(k.email) = lower(c.email))
$$;
revoke all on function public.mk_privacy_retention_due(uuid) from public, anon, authenticated;
grant execute on function public.mk_privacy_retention_due(uuid) to service_role;

create or replace function public.mk_privacy_retention_preview()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'prospects', count(*) filter (where kind = 'prospect'),
    'contacts', count(*) filter (where kind = 'contact'))
  from public.mk_privacy_retention_due(public.current_tenant())
$$;
revoke all on function public.mk_privacy_retention_preview() from public, anon;
grant execute on function public.mk_privacy_retention_preview() to authenticated;

create or replace function public.mk_privacy_retention()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t record; r record; np int; nc int; out jsonb := '[]'::jsonb;
begin
  for t in select tenant_id from public.mk_privacy where retention_on loop
    np := 0; nc := 0;
    for r in select * from public.mk_privacy_retention_due(t.tenant_id) loop
      begin
        if r.kind = 'prospect' then delete from public.mk_prospects where id = r.id; np := np + 1;
        else delete from public.mk_prospects where contact_id = r.id; delete from public.company_contacts where contact_id = r.id; delete from public.contacts where id = r.id; nc := nc + 1; end if;
      exception when others then null;   -- something else still needs it (an invoice, a deal…): kept
      end;
    end loop;
    update public.mk_privacy set last_retention = jsonb_build_object('at', now(), 'prospects', np, 'contacts', nc) where tenant_id = t.tenant_id;
    if np + nc > 0 then insert into public.mk_dsr (tenant_id, kind, via, detail) values (t.tenant_id, 'retention', 'auto', jsonb_build_object('prospects', np, 'contacts', nc)); end if;
    out := out || jsonb_build_object('tenant', t.tenant_id, 'prospects', np, 'contacts', nc);
  end loop;
  return out;
end $$;
revoke all on function public.mk_privacy_retention() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'marketing-privacy-retention';
    perform cron.schedule('marketing-privacy-retention', '23 3 * * *', 'select public.mk_privacy_retention()');
  end if;
end $$;
