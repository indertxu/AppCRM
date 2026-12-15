-- 213 · BASE · Maya › LinkedIn: ask for permission on LinkedIn before any e-mail (2026-12-15)
-- Where cold e-mail needs prior consent (Spain's LSSI art. 21, Germany's UWG §7…: Privacy › "Only with consent"),
-- Maya starts on LinkedIn instead: an invitation with a short note, an open question once they accept, and — when the
-- conversation goes well — the offer of a report "by e-mail?". A yes is saved as a consent (mk_consents, source
-- 'LinkedIn', their words as the note) and the person joins the campaign chosen here, so the e-mails start.
-- The actions run in the user's own Chrome through the "Maya for LinkedIn" extension (extensions/maya-linkedin),
-- paired with a code (only its sha-256 is kept); the edge function "maya-linkedin" hands it one action at a time,
-- within the limits and hours set here, and stops everything when LinkedIn shows a warning or a verification.
-- Additive only: five new tables. Nothing else changes.

create table if not exists public.mk_li_settings (
  tenant_id uuid primary key default public.current_tenant() references public.tenants(id) on delete cascade,
  is_on boolean not null default false,
  invites_day integer not null default 12 check (invites_day between 1 and 40),
  msgs_day integer not null default 25 check (msgs_day between 1 and 60),
  visits_day integer not null default 60 check (visits_day between 5 and 150),
  hour_from integer not null default 9 check (hour_from between 0 and 23),
  hour_to integer not null default 18 check (hour_to between 1 and 24),
  days integer[] not null default '{1,2,3,4,5}',
  tz text not null default 'Europe/Madrid',
  hooks text[] not null default '{question,report}',
  report_title text,
  report_desc text,
  report_url text,
  tone text not null default 'cercano y profesional',
  premium boolean not null default false,          -- LinkedIn Premium: invitation notes up to 300 characters (else 200)
  countries text[],                                -- null = Privacy's consent countries
  series_id uuid,                                  -- the Maya campaign people join after their yes
  list_id uuid,                                    -- the static list that carries them into it (made on the first yes)
  min_score integer not null default 0,
  paused_reason text,
  paused_at timestamptz,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.mk_li_settings enable row level security;
drop policy if exists mk_li_settings_rw on public.mk_li_settings;
create policy mk_li_settings_rw on public.mk_li_settings for all to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());

create table if not exists public.mk_li_devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null,
  token_hash text not null unique,
  label text,
  li_name text,
  li_url text,
  version text,
  last_seen timestamptz,
  next_at timestamptz,                             -- the earliest moment for its next action (a person's pace)
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists mk_li_devices_tenant on public.mk_li_devices (tenant_id);
alter table public.mk_li_devices enable row level security;
drop policy if exists mk_li_devices_r on public.mk_li_devices;
create policy mk_li_devices_r on public.mk_li_devices for select to authenticated using (tenant_id = public.current_tenant());
drop policy if exists mk_li_devices_u on public.mk_li_devices;
create policy mk_li_devices_u on public.mk_li_devices for update to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());

create table if not exists public.mk_li_leads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  prospect_id uuid,
  contact_id uuid,
  profile_url text not null,
  first_name text, last_name text, title text, company text, industry text, country text,
  lang text not null default 'es',
  email text,
  state text not null default 'queued' check (state in ('queued', 'invited', 'connected', 'talking', 'consent', 'declined', 'no_reply', 'handoff', 'skipped', 'failed')),
  invited_at timestamptz, connected_at timestamptz, last_out_at timestamptz, last_in_at timestamptz, consent_at timestamptz,
  next_check_at timestamptz,
  followups integer not null default 0,
  intent text,
  note text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, profile_url)
);
create index if not exists mk_li_leads_state on public.mk_li_leads (tenant_id, state, next_check_at);
alter table public.mk_li_leads enable row level security;
drop policy if exists mk_li_leads_rw on public.mk_li_leads;
create policy mk_li_leads_rw on public.mk_li_leads for all to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());

create table if not exists public.mk_li_msgs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  lead_id uuid not null references public.mk_li_leads(id) on delete cascade,
  dir text not null check (dir in ('out', 'in')),
  kind text not null default 'message',            -- invite · opener · reply · followup · message (theirs, or one written by hand)
  body text not null,
  hash text not null,
  at timestamptz not null default now(),
  unique (lead_id, dir, hash)
);
create index if not exists mk_li_msgs_lead on public.mk_li_msgs (lead_id, at);
alter table public.mk_li_msgs enable row level security;
drop policy if exists mk_li_msgs_r on public.mk_li_msgs;
create policy mk_li_msgs_r on public.mk_li_msgs for select to authenticated using (tenant_id = public.current_tenant());

create table if not exists public.mk_li_actions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  lead_id uuid references public.mk_li_leads(id) on delete cascade,
  kind text not null check (kind in ('invite', 'message', 'check')),
  msg_kind text,                                   -- for kind message: opener · reply · followup
  body text,
  due_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'claimed', 'done', 'failed', 'cancelled')),
  device_id uuid,
  claimed_at timestamptz,
  done_at timestamptz,
  result jsonb,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists mk_li_actions_due on public.mk_li_actions (tenant_id, status, due_at);
create index if not exists mk_li_actions_done on public.mk_li_actions (tenant_id, kind, done_at) where status = 'done';
alter table public.mk_li_actions enable row level security;
drop policy if exists mk_li_actions_r on public.mk_li_actions;
create policy mk_li_actions_r on public.mk_li_actions for select to authenticated using (tenant_id = public.current_tenant());
drop policy if exists mk_li_actions_u on public.mk_li_actions;
create policy mk_li_actions_u on public.mk_li_actions for update to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());
