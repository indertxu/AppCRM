-- =====================================================================
-- 163 · ENTERPRISE · What comes back from a client's mailbox that isn't the client
--   An automatic reply (out of office, autoresponder, "declined (away)") is not a reply: it doesn't make an
--   e-mail "replied" (nor "opened"), and a sequence doesn't take its "replied" branch on it.
--   "X no longer works here" / "this address doesn't exist" / a non-delivery report become a contact
--   change to look at (Customer success › a campaign's report › Contact changes): update the contact or remove it.
--
--   client_contacts_log.auto_kind     set on an e-mail in that wasn't the client: auto | left_company | mailbox_gone
--   client_contacts_log.preview       what it said (the first lines)
--   cs_email_log.auto_reply_at        an automatic reply came back (it isn't counted as a reply)
--   cs_email_log.auto_kind            what came back: auto | left_company | mailbox_gone | bounce
--   cs_email_log.bounced_at           it couldn't be delivered (a non-delivery report)
--   mail_signals                      each such message, per address it is about (the mail-signals function writes them)
--   mail_signal_sync                  where the reading of each mailbox got to
--   mail_previews                     what a client wrote (first lines) and in which mailbox — the reply, shown in the report
--   contact_mail_issues               one per address: left the company / address gone / bounced — open, updated, removed, ignored
--   cs_auto_subject(text)             an automatic reply's subject, in the usual languages
--   cs_mark_replies()                 (114) now leaves automatic replies out
--   cs_apply_mail_signals(tenant)     marks the log rows, takes back replies that were automatic, bounces, the issues
--   mail_signals_due()                hourly at :03 (before the CS run at :07): the mail-signals function
-- Safe to run more than once.
-- =====================================================================
alter table public.client_contacts_log add column if not exists auto_kind text;
alter table public.client_contacts_log add column if not exists preview text;
alter table public.cs_email_log add column if not exists auto_reply_at timestamptz;
alter table public.cs_email_log add column if not exists auto_kind text;
alter table public.cs_email_log add column if not exists bounced_at timestamptz;
create index if not exists client_contacts_log_ext on public.client_contacts_log (tenant_id, external_id) where external_id is not null;

create table if not exists public.mail_signals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  message_id text not null,
  about_email text not null check (about_email = lower(about_email)),
  client_id uuid references public.clients(id) on delete set null,
  from_email text,
  mailbox text,
  kind text not null check (kind in ('auto', 'left_company', 'mailbox_gone', 'bounce')),
  subject text,
  preview text,
  suggested_email text,
  suggested_name text,
  received_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, message_id, about_email)
);
create index if not exists mail_signals_about on public.mail_signals (tenant_id, about_email, received_at);
alter table public.mail_signals enable row level security;
drop policy if exists tenant_isolation on public.mail_signals;
create policy tenant_isolation on public.mail_signals for all to authenticated
  using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()));

create table if not exists public.mail_signal_sync (
  mailbox text primary key,
  tenant_id uuid references public.tenants(id) on delete cascade,
  read_after timestamptz,
  scanned integer not null default 0,
  found integer not null default 0,
  last_run_at timestamptz,
  last_error text,
  via text
);
alter table public.mail_signal_sync enable row level security;
drop policy if exists tenant_isolation on public.mail_signal_sync;
create policy tenant_isolation on public.mail_signal_sync for all to authenticated
  using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()));

create table if not exists public.contact_mail_issues (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email text not null check (email = lower(email)),
  client_id uuid references public.clients(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  contact_name text,
  kind text not null check (kind in ('left_company', 'mailbox_gone', 'bounce')),
  subject text,
  detail text,
  suggested_email text,
  suggested_name text,
  message_id text,
  mailbox text,
  received_at timestamptz,
  seen integer not null default 1,
  status text not null default 'open' check (status in ('open', 'updated', 'removed', 'ignored')),
  new_email text,
  resolved_at timestamptz,
  resolved_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, email)
);
alter table public.contact_mail_issues enable row level security;
drop policy if exists tenant_isolation on public.contact_mail_issues;
create policy tenant_isolation on public.contact_mail_issues for all to authenticated
  using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()));

-- what a client wrote us (the first lines) and in which mailbox, to show the reply itself (the report's People)
create table if not exists public.mail_previews (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  message_id text not null,
  mailbox text,
  from_email text,
  subject text,
  preview text,
  received_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, message_id)
);
alter table public.mail_previews enable row level security;
drop policy if exists tenant_isolation on public.mail_previews;
create policy tenant_isolation on public.mail_previews for all to authenticated
  using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()));

/** An automatic reply's subject ("Automatic reply:", "Respuesta automática:", "Out of office", "Rechazado (ausente):"…). */
create or replace function public.cs_auto_subject(s text)
returns boolean language sql immutable as $$
  select coalesce(s, '') ~* (
    '^\W*(automatic reply|auto(matic)?[ -]?(reply|response|answer|antwort|respuesta|resposta)|autoreply|autoresponder'
    || '|out of (the )?office|ooo\M|away from (the |my )?(office|desk)|on (annual )?leave\M|on (vacation|holiday)'
    || '|respuesta autom[aá]tica|fuera de (la )?oficina|rechazado \(ausente\)|declined \(away\)'
    || '|resposta autom[aá]tica|fora do escrit[oó]rio'
    || '|r[ée]ponse automatique|absent du bureau|absence du bureau'
    || '|automatische antwort|abwesenheitsnotiz|nicht im b[uü]ro'
    || '|risposta automatica|fuori (sede|ufficio)'
    || '|automatisch antwoord|niet aanwezig|autosvar|automaattinen vastaus|odpowied[zź] automatyczna'
    || '|(absence|absent|ausente|ausencia|aus[eê]ncia|assente|afwezig|abwesend|fr[aå]nvarande)\s*[:(\[-])')
$$;

/** 114 again: a client's e-mail that came in after ours is a reply — unless it was an automatic one. */
create or replace function public.cs_mark_replies(p_tenant uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  with hit as (
    select l.id, min(c.contacted_at) at
      from public.cs_email_log l
      join public.client_contacts_log c on c.client_id = l.client_id and c.direction = 'in' and c.contacted_at > l.sent_at
       and c.auto_kind is null and not public.cs_auto_subject(c.reason)
       and not exists (select 1 from public.mail_signals s where s.tenant_id = c.tenant_id and s.message_id = c.external_id)
     where l.status = 'sent' and l.replied_at is null and l.sent_at > now() - interval '60 days'
       and (p_tenant is null or l.tenant_id = p_tenant)
     group by l.id
  )
  update public.cs_email_log l set replied_at = hit.at, opened_at = coalesce(l.opened_at, hit.at) from hit where l.id = hit.id;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.cs_mark_replies(uuid) from public, anon, authenticated;

/** What the signals mean: the log rows that weren't the client, replies taken back, bounces, the contact changes. */
create or replace function public.cs_apply_mail_signals(p_tenant uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n_auto integer; n_subj integer; n_back integer; n_seen integer; n_bounce integer; n_mk integer; n_iss integer;
begin
  -- 1. the e-mails in that the mailboxes said weren't the client
  with s as (
    select distinct on (tenant_id, message_id) tenant_id, message_id, kind, preview
      from public.mail_signals where (p_tenant is null or tenant_id = p_tenant)
     order by tenant_id, message_id, case kind when 'left_company' then 0 when 'mailbox_gone' then 1 when 'bounce' then 2 else 3 end
  )
  update public.client_contacts_log c set auto_kind = s.kind, preview = coalesce(c.preview, s.preview)
    from s where c.tenant_id = s.tenant_id and c.external_id = s.message_id and c.direction = 'in' and c.auto_kind is distinct from s.kind;
  get diagnostics n_auto = row_count;
  -- 2. and the ones whose subject says it
  update public.client_contacts_log c set auto_kind = 'auto'
   where c.auto_kind is null and c.direction = 'in' and c.contacted_at > now() - interval '120 days'
     and (p_tenant is null or c.tenant_id = p_tenant) and public.cs_auto_subject(c.reason);
  get diagnostics n_subj = row_count;
  -- 3. a reply that was only automatic is taken back (and the open it brought with it); the real one counts if there is one
  with x as (
    select l.id, l.replied_at old,
           (select min(c.contacted_at) from public.client_contacts_log c where c.client_id = l.client_id and c.direction = 'in' and c.contacted_at > l.sent_at and c.auto_kind is null) real_at,
           (select c.contacted_at from public.client_contacts_log c where c.client_id = l.client_id and c.direction = 'in' and c.contacted_at > l.sent_at and c.auto_kind is not null order by c.contacted_at limit 1) auto_at,
           (select c.auto_kind from public.client_contacts_log c where c.client_id = l.client_id and c.direction = 'in' and c.contacted_at > l.sent_at and c.auto_kind is not null order by c.contacted_at limit 1) ak
      from public.cs_email_log l
     where l.status = 'sent' and l.replied_at is not null and l.sent_at > now() - interval '120 days' and (p_tenant is null or l.tenant_id = p_tenant)
  )
  update public.cs_email_log l set replied_at = x.real_at,
         opened_at = case when x.real_at is null and l.opened_at = x.old then null else l.opened_at end,
         auto_reply_at = coalesce(l.auto_reply_at, x.auto_at), auto_kind = coalesce(l.auto_kind, x.ak)
    from x where l.id = x.id and x.auto_at is not null and (x.real_at is null or x.real_at > x.old);
  get diagnostics n_back = row_count;
  -- 4. automatic replies to e-mails that weren't replied to
  with x as (
    select l.id,
           (select c.contacted_at from public.client_contacts_log c where c.client_id = l.client_id and c.direction = 'in' and c.contacted_at > l.sent_at and c.contacted_at < l.sent_at + interval '7 days' and c.auto_kind is not null order by c.contacted_at limit 1) auto_at,
           (select c.auto_kind from public.client_contacts_log c where c.client_id = l.client_id and c.direction = 'in' and c.contacted_at > l.sent_at and c.contacted_at < l.sent_at + interval '7 days' and c.auto_kind is not null order by c.contacted_at limit 1) ak
      from public.cs_email_log l
     where l.status = 'sent' and l.auto_reply_at is null and l.sent_at > now() - interval '120 days' and (p_tenant is null or l.tenant_id = p_tenant)
  )
  update public.cs_email_log l set auto_reply_at = x.auto_at, auto_kind = coalesce(l.auto_kind, x.ak) from x where l.id = x.id and x.auto_at is not null;
  get diagnostics n_seen = row_count;
  -- 5. couldn't be delivered: the e-mail to that address in the 3 days before the report
  with s as (
    select tenant_id, about_email e, kind, received_at at from public.mail_signals
     where kind in ('bounce', 'mailbox_gone') and (p_tenant is null or tenant_id = p_tenant)
  )
  update public.cs_email_log l set bounced_at = s.at, auto_kind = case when l.auto_kind is null or l.auto_kind = 'auto' then s.kind else l.auto_kind end
    from s where l.tenant_id = s.tenant_id and l.bounced_at is null and l.status = 'sent'
     and s.e = any (select lower(t) from unnest(l.to_emails) t) and s.at > l.sent_at and s.at < l.sent_at + interval '3 days';
  get diagnostics n_bounce = row_count;
  with s as (
    select tenant_id, about_email e, received_at at from public.mail_signals
     where kind in ('bounce', 'mailbox_gone') and (p_tenant is null or tenant_id = p_tenant)
  )
  update public.marketing_sends m set bounced_at = s.at
    from s where m.tenant_id = s.tenant_id and m.bounced_at is null and m.status = 'sent' and lower(m.email) = s.e
     and s.at > m.sent_at and s.at < m.sent_at + interval '3 days';
  get diagnostics n_mk = row_count;
  -- 6. one contact change per address (the strongest signal, then the latest); left as it is once someone dealt with it
  insert into public.contact_mail_issues as i (tenant_id, email, client_id, contact_id, contact_name, kind, subject, detail,
         suggested_email, suggested_name, message_id, mailbox, received_at, seen)
  select s.tenant_id, s.about_email, s.client_id,
         (select k.id from public.contacts k where k.tenant_id = s.tenant_id and lower(k.email) = s.about_email limit 1),
         coalesce((select nullif(trim(concat_ws(' ', k.first_name, k.last_name)), '') from public.contacts k where k.tenant_id = s.tenant_id and lower(k.email) = s.about_email limit 1),
                  (select x ->> 'name' from public.clients c, jsonb_array_elements(case when jsonb_typeof(c.contacts) = 'array' then c.contacts else '[]'::jsonb end) x
                    where c.id = s.client_id and lower(x ->> 'email') = s.about_email limit 1)),
         s.kind, s.subject, s.preview, s.suggested_email, s.suggested_name, s.message_id, s.mailbox, s.received_at, s.n
    from (
      select distinct on (tenant_id, about_email) *, count(*) over (partition by tenant_id, about_email) n
        from public.mail_signals
       where kind <> 'auto' and (p_tenant is null or tenant_id = p_tenant)
       order by tenant_id, about_email, case kind when 'left_company' then 0 when 'mailbox_gone' then 1 else 2 end, received_at desc
    ) s
  on conflict (tenant_id, email) do update set
         kind = excluded.kind, subject = excluded.subject, detail = excluded.detail,
         suggested_email = coalesce(excluded.suggested_email, i.suggested_email), suggested_name = coalesce(excluded.suggested_name, i.suggested_name),
         message_id = excluded.message_id, mailbox = excluded.mailbox, received_at = excluded.received_at, seen = excluded.seen,
         client_id = coalesce(i.client_id, excluded.client_id), contact_id = coalesce(i.contact_id, excluded.contact_id),
         contact_name = coalesce(i.contact_name, excluded.contact_name), updated_at = now()
   where i.status = 'open' and (i.message_id is distinct from excluded.message_id or i.seen <> excluded.seen);
  get diagnostics n_iss = row_count;
  return jsonb_build_object('marked', n_auto + n_subj, 'replies_taken_back', n_back, 'auto_replies', n_seen, 'bounced', n_bounce, 'marketing_bounced', n_mk, 'issues', n_iss);
end $$;
revoke all on function public.cs_apply_mail_signals(uuid) from public, anon, authenticated;

/** Hourly at :03, before the CS run at :07: the mail-signals function reads the mailboxes. */
create or replace function public.mail_signals_due()
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare k text; u text; a text;
begin
  select key, functions_url, anon_key into k, u, a from public.cs_cron_key where id = 1;
  if k is null or u is null or a is null then return null; end if;
  return net.http_post(
    url := u || '/mail-signals',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
    body := jsonb_build_object('action', 'cron'),
    timeout_milliseconds := 150000);
end $$;
revoke all on function public.mail_signals_due() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'mail-signals-hourly') then perform cron.unschedule('mail-signals-hourly'); end if;
  perform cron.schedule('mail-signals-hourly', '3 * * * *', 'select public.mail_signals_due()');
end $$;
