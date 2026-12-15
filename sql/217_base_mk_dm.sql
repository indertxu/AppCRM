-- 217 · BASE · Maya › Messages: direct messages on LinkedIn, Instagram, Facebook, X and TikTok (2026-12-15)
-- Maya › LinkedIn (SQL 213) becomes Maya › Messages: campaigns of direct messages, each with its networks, its goal
-- (one Maya proposes — a demo, the permission to e-mail, a resource, a call, an event… — or your own), and who:
-- static lists, Find people searches and/or a free description that Maya searches on the networks herself.
-- People's profiles on Instagram, Facebook, X and TikTok are looked up with web search (ai-gateway dm_find) and kept
-- in mk_dm_lookups (found or not, so nobody is searched twice). The same extension (extensions/maya-linkedin, now
-- "Maya — mensajes directos") does the clicks on every network, within each network's own daily limits (nets).
-- Additive only: two new tables and new columns; the existing LinkedIn rows read as network 'linkedin'.

create table if not exists public.mk_dm_campaigns (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.current_tenant() references public.tenants(id) on delete cascade,
  name text not null default 'New campaign',
  is_on boolean not null default false,
  networks text[] not null default '{linkedin}',
  goal jsonb not null default '{}'::jsonb,          -- { key, label, ask, link, offer, success }
  ideas jsonb,                                       -- the goals Maya proposed for this company
  audience jsonb not null default '{}'::jsonb,       -- { lists: uuid[], plans: uuid[], free: text, free_on: bool }
  tone text not null default 'cercano y profesional',
  countries text[],                                  -- null = anyone
  min_score integer not null default 0,
  series_id uuid,                                    -- e-mail permission goal: the Maya campaign they join after the yes
  list_id uuid,                                      -- the static list that carries them into it (made on the first yes)
  found_at timestamptz,                              -- last time Maya looked for people for it
  find_note text,
  last_error text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists mk_dm_campaigns_tenant on public.mk_dm_campaigns (tenant_id, is_on);
alter table public.mk_dm_campaigns enable row level security;
drop policy if exists mk_dm_campaigns_rw on public.mk_dm_campaigns;
create policy mk_dm_campaigns_rw on public.mk_dm_campaigns for all to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());

create table if not exists public.mk_dm_lookups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  person_key text not null,                          -- c:<contact id> · p:<prospect id>
  network text not null,
  url text,                                          -- null = searched, not found
  conf integer,
  why text,
  at timestamptz not null default now(),
  unique (tenant_id, person_key, network)
);
alter table public.mk_dm_lookups enable row level security;
drop policy if exists mk_dm_lookups_r on public.mk_dm_lookups;
create policy mk_dm_lookups_r on public.mk_dm_lookups for select to authenticated using (tenant_id = public.current_tenant());

alter table public.mk_li_settings add column if not exists nets jsonb not null default '{}'::jsonb;   -- { instagram: { on, dms_day, follows_day, visits_day }, … }
alter table public.mk_li_leads add column if not exists network text not null default 'linkedin';
alter table public.mk_li_leads add column if not exists campaign_id uuid references public.mk_dm_campaigns(id) on delete set null;
alter table public.mk_li_leads add column if not exists source text;          -- list · search · free · manual
alter table public.mk_li_leads add column if not exists handle text;
alter table public.mk_li_leads add column if not exists match_note text;      -- why Maya thinks this profile is that person
create index if not exists mk_li_leads_camp on public.mk_li_leads (tenant_id, campaign_id, network, state);
alter table public.mk_li_actions add column if not exists network text not null default 'linkedin';
