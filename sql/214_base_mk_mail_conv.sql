-- 214 · BASE · Maya campaigns: two e-mails at most, then Maya answers replies until the demo (2026-12-15)
--   · A person who doesn't reply gets e-mail 1 and, at most, ONE follow-up (marketing-hub seqDue / ai-gateway seqPrepare:
--     steps 3+ never go out). With no reply to both, a week after the second they show as "No reply (2 e-mails)".
--   · Whoever replies: marketing-hub reads the reply (the sender's Outlook or Gmail, or a synced mailbox), marks the send
--     replied, and Maya (ai-gateway "mail_turn") answers in the same thread at a person's pace — as many times as needed
--     until the demo is booked. Any no stops it (and they're added to the unsubscribes: never written to again). Anything
--     only a person should answer is handed off with a notice. A booking for their address ends it as "demo".
--   · mk_people_status(contacts | emails): each person's phase, for Find people and the campaigns.
-- Additive: three new tables, one new function.

create table if not exists public.mk_mail_conv (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  series_id uuid not null,
  contact_id uuid,
  email text not null,
  name text,
  last_send uuid,                                  -- the campaign e-mail they replied to (its sender answers)
  state text not null default 'talking' check (state in ('talking', 'handoff', 'demo', 'declined', 'closed')),
  turns integer not null default 0,                -- Maya's answers so far
  needs_turn boolean not null default false,       -- a new message from them, not read by Maya yet
  draft text,                                      -- Maya's next answer, sent at draft_at
  draft_at timestamptz,
  reply_to uuid,                                   -- the message of theirs it answers (mk_mail_msgs)
  intent text,
  note text,
  error text,
  last_in_at timestamptz,
  last_out_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists mk_mail_conv_one on public.mk_mail_conv (series_id, lower(email));
create index if not exists mk_mail_conv_due on public.mk_mail_conv (tenant_id, state, draft_at);
alter table public.mk_mail_conv enable row level security;
drop policy if exists mk_mail_conv_r on public.mk_mail_conv;
create policy mk_mail_conv_r on public.mk_mail_conv for select to authenticated using (tenant_id = public.current_tenant());
drop policy if exists mk_mail_conv_u on public.mk_mail_conv;
create policy mk_mail_conv_u on public.mk_mail_conv for update to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());

create table if not exists public.mk_mail_msgs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  conv_id uuid not null references public.mk_mail_conv(id) on delete cascade,
  dir text not null check (dir in ('in', 'out')),
  source text not null,                            -- outlook · gmail · mailbox · maya
  ext_id text not null,                            -- the message's id where it was read (or the one Maya sent)
  internet_id text,                                -- Message-ID header
  graph_id text,                                   -- Outlook's id (to answer with /reply)
  account text,                                    -- '' = the campaign owner's Outlook, else connected_accounts.id
  subject text,
  refs text,                                       -- References header
  body text not null,
  at timestamptz not null default now(),
  unique (conv_id, dir, ext_id)
);
create index if not exists mk_mail_msgs_conv on public.mk_mail_msgs (conv_id, at);
alter table public.mk_mail_msgs enable row level security;
drop policy if exists mk_mail_msgs_r on public.mk_mail_msgs;
create policy mk_mail_msgs_r on public.mk_mail_msgs for select to authenticated using (tenant_id = public.current_tenant());

create table if not exists public.mk_mail_scan (
  key text primary key,                            -- outlook:<user> · gmail:<account> · mailbox:<tenant>
  last_at timestamptz not null
);
alter table public.mk_mail_scan enable row level security;

/** each person's phase in Maya's campaigns — by contact ids or e-mails (own company only) */
create or replace function public.mk_people_status(p_contacts uuid[] default null, p_emails text[] default null)
returns table (contact_id uuid, email text, sent integer, first_at timestamptz, last_at timestamptz, replied_at timestamptz,
               state text, conv_state text, turns integer, series_id uuid, series text)
language sql stable security definer set search_path = public as $$
  with t as (select public.current_tenant() as id),
  who as (
    select c.id as cid, lower(btrim(c.email)) as em from public.contacts c, t
     where c.tenant_id = t.id and p_contacts is not null and c.id = any(p_contacts) and coalesce(btrim(c.email), '') <> ''
    union
    select null::uuid, lower(btrim(e)) from unnest(coalesce(p_emails, '{}')) e where coalesce(btrim(e), '') <> ''
  ),
  s as (
    select lower(btrim(x.email)) as em, count(*) filter (where x.status = 'sent')::int as n, min(x.sent_at) as f, max(x.sent_at) as l,
           max(x.replied_at) as rep, bool_or(x.bounced_at is not null) as bounced, (array_agg(mc.recurring_id order by x.sent_at desc))[1] as sid
      from public.marketing_sends x join public.marketing_campaigns mc on mc.id = x.campaign_id
      join public.mk_recurring r on r.id = mc.recurring_id and r.kind = 'maya', t
     where x.tenant_id = t.id and lower(btrim(x.email)) in (select em from who)
     group by 1
  ),
  cv as (
    select distinct on (lower(c.email)) lower(c.email) as em, c.state, c.turns, c.series_id
      from public.mk_mail_conv c, t where c.tenant_id = t.id and lower(c.email) in (select em from who)
     order by lower(c.email), c.updated_at desc
  ),
  bk as (select distinct lower(btrim(b.email)) as em from public.mk_bookings b, t where b.tenant_id = t.id and lower(btrim(b.email)) in (select em from who) and coalesce(b.status, '') not in ('declined', 'cancelled')),
  un as (select distinct lower(u.email) as em from public.marketing_unsubscribes u, t where u.tenant_id = t.id and lower(u.email) in (select em from who))
  select w.cid, w.em, coalesce(s.n, 0), s.f, s.l, s.rep,
         case when bk.em is not null then 'demo'
              when cv.state = 'declined' then 'declined'
              when un.em is not null then 'unsubscribed'
              when cv.state = 'handoff' then 'handoff'
              when cv.state is not null or s.rep is not null then 'talking'
              when s.bounced then 'bounced'
              when coalesce(s.n, 0) >= 2 and s.l < now() - interval '7 days' then 'no_reply'
              when coalesce(s.n, 0) >= 2 then 'sent_2'
              when coalesce(s.n, 0) = 1 then 'sent_1'
              else 'new' end,
         cv.state, coalesce(cv.turns, 0), coalesce(cv.series_id, s.sid), (select r.name from public.mk_recurring r where r.id = coalesce(cv.series_id, s.sid))
    from who w left join s on s.em = w.em left join cv on cv.em = w.em left join bk on bk.em = w.em left join un on un.em = w.em
$$;
revoke all on function public.mk_people_status(uuid[], text[]) from public, anon;
grant execute on function public.mk_people_status(uuid[], text[]) to authenticated;

/** every 5 min: marketing-hub mail_due, while there are Maya campaigns of the last 60 days or answers waiting */
create or replace function public.mk_mail_due()
returns bigint language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare k text; u text; a text;
begin
  if not exists (select 1 from public.marketing_campaigns c join public.mk_recurring r on r.id = c.recurring_id and r.kind = 'maya' where c.created_at > now() - interval '60 days')
     and not exists (select 1 from public.mk_mail_conv where draft is not null or needs_turn) then return null; end if;
  select key, functions_url, anon_key into k, u, a from public.cs_cron_key where id = 1;
  if k is null or u is null or a is null then return null; end if;
  return net.http_post(
    url := u || '/marketing-hub',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
    body := jsonb_build_object('action', 'mail_due'),
    timeout_milliseconds := 150000);
end $function$;
revoke all on function public.mk_mail_due() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'marketing-mail-replies';
    perform cron.schedule('marketing-mail-replies', '3-58/5 * * * *', 'select public.mk_mail_due()');
  end if;
end $$;
