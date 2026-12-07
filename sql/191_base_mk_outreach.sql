-- 191 (Base): Maya › Campaigns — outreach sequences Maya proposes and you approve, sent safely from the
-- connected mailboxes (rotation, daily cap with ramp-up, working hours, stop on reply, pause on bounces),
-- with a per-country switch for cold sequences. Additive, safe to run twice.
create table if not exists public.mk_outreach (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid default public.current_tenant() references public.tenants(id) on delete cascade,
  plan_id      uuid references public.mk_prospect_plans(id) on delete set null,
  list_id      uuid references public.marketing_lists(id) on delete set null,
  name         text not null,
  status       text not null default 'proposed' check (status in ('proposed', 'approved', 'running', 'paused', 'ended')),
  angle        text,
  goal         text,
  steps        jsonb not null default '[]'::jsonb,
  mailboxes    uuid[] not null default '{}',
  daily_cap    integer not null default 40 check (daily_cap between 1 and 500),
  ramp_from    integer not null default 10 check (ramp_from between 1 and 500),
  ramp_days    integer not null default 14 check (ramp_days between 0 and 90),
  window_from  text not null default '09:00',
  window_to    text not null default '17:30',
  weekdays     integer[] not null default '{1,2,3,4,5}',
  stop_on_reply boolean not null default true,
  max_bounce   numeric not null default 0.03,
  stats        jsonb not null default '{}'::jsonb,
  last_error   text,
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  approved_by  uuid,
  approved_at  timestamptz,
  started_at   timestamptz,
  updated_at   timestamptz not null default now()
);
create table if not exists public.mk_outreach_recipients (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid default public.current_tenant() references public.tenants(id) on delete cascade,
  outreach_id  uuid not null references public.mk_outreach(id) on delete cascade,
  contact_id   uuid references public.contacts(id) on delete set null,
  prospect_id  uuid,
  email        text not null,
  first_name   text,
  company      text,
  country      text,
  first_line   text,
  merge        jsonb not null default '{}'::jsonb,
  step         integer not null default 0,
  next_at      timestamptz,
  status       text not null default 'queued' check (status in ('queued', 'active', 'done', 'replied', 'bounced', 'unsubscribed', 'stopped', 'skipped')),
  reason       text,
  mailbox_id   uuid,
  thread       jsonb,
  last_send_id uuid,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (outreach_id, email)
);
create index if not exists mk_outreach_recipients_due on public.mk_outreach_recipients (status, next_at);
create index if not exists mk_outreach_recipients_email on public.mk_outreach_recipients (tenant_id, email);
create table if not exists public.mk_outreach_countries (
  tenant_id  uuid not null default public.current_tenant() references public.tenants(id) on delete cascade,
  country    text not null,
  cold_ok    boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (tenant_id, country)
);
create table if not exists public.mk_mailbox_days (
  tenant_id  uuid default public.current_tenant() references public.tenants(id) on delete cascade,
  account_id uuid not null,
  day        date not null,
  sent       integer not null default 0,
  bounced    integer not null default 0,
  primary key (account_id, day)
);
alter table public.mk_outreach enable row level security;
alter table public.mk_outreach_recipients enable row level security;
alter table public.mk_outreach_countries enable row level security;
alter table public.mk_mailbox_days enable row level security;
drop policy if exists mk_outreach_tenant on public.mk_outreach;
create policy mk_outreach_tenant on public.mk_outreach for all using (tenant_id = (select public.current_tenant())) with check (tenant_id = (select public.current_tenant()));
drop policy if exists mk_outreach_recipients_tenant on public.mk_outreach_recipients;
create policy mk_outreach_recipients_tenant on public.mk_outreach_recipients for all using (tenant_id = (select public.current_tenant())) with check (tenant_id = (select public.current_tenant()));
drop policy if exists mk_outreach_countries_tenant on public.mk_outreach_countries;
create policy mk_outreach_countries_tenant on public.mk_outreach_countries for all using (tenant_id = (select public.current_tenant())) with check (tenant_id = (select public.current_tenant()));
drop policy if exists mk_mailbox_days_tenant on public.mk_mailbox_days;
create policy mk_mailbox_days_tenant on public.mk_mailbox_days for select using (tenant_id = (select public.current_tenant()));
grant select, insert, update, delete on public.mk_outreach, public.mk_outreach_recipients, public.mk_outreach_countries to authenticated;
grant select on public.mk_mailbox_days to authenticated;
