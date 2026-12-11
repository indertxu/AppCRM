-- 208 · Base · Maya › Social: Maya writes and publishes posts by herself (2026-12-11).
--   mk_social_pilot: one row per company — on/off, the networks (each: on, mode 'review' = shown to you first /
--     'auto' = published by itself, and the account / page / Instagram account to use), the rhythm (posts a week,
--     days, hour), what to talk about, tone, language, link + call to action, the look of the graphics, and when
--     Maya last planned. Launching it is the standing yes to use the AI for it.
--   marketing_posts.pilot_state: Maya's posts waiting for you ('review'), approved, or set aside ('rejected').
--     Her posts: source 'maya', series 'maya-pilot', one network each.
--   Storage bucket mk-media (public: Instagram and Facebook fetch the picture by its address).
--   mk_social_due() now also wakes the publisher for Facebook and Instagram posts; mk_pilot_due() (hourly) asks
--     ai-gateway to plan the next posts for the companies whose pilot is on.
-- Additive: one table, one column, one bucket, one function redone, one new function + cron job.

create table if not exists public.mk_social_pilot (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  is_on boolean not null default false,
  networks jsonb not null default '{}'::jsonb,
  per_week integer not null default 3 check (per_week between 1 and 14),
  days integer[] not null default '{1,3,5}',
  hour integer not null default 10 check (hour between 0 and 23),
  topics text,
  tone text not null default 'professional and warm',
  lang text not null default 'es',
  link_url text,
  cta text,
  look jsonb not null default '{}'::jsonb,
  launched_at timestamptz,
  launched_by uuid,
  last_plan_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.mk_social_pilot enable row level security;
drop policy if exists mk_social_pilot_rw on public.mk_social_pilot;
create policy mk_social_pilot_rw on public.mk_social_pilot for all to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());

alter table public.marketing_posts add column if not exists pilot_state text;
create index if not exists marketing_posts_pilot_idx on public.marketing_posts (tenant_id, pilot_state) where series = 'maya-pilot';

insert into storage.buckets (id, name, public) values ('mk-media', 'mk-media', true) on conflict (id) do nothing;

create or replace function public.mk_social_due()
 returns bigint language plpgsql security definer set search_path to 'public', 'extensions'
as $function$
declare k text; u text; a text;
begin
  if not exists (
    select 1 from public.marketing_posts p, unnest(array['linkedin', 'facebook', 'instagram']) n
     where p.status = 'scheduled' and p.scheduled_at <= now()
       and p.auto_accounts ? n and n = any(p.networks)
       and coalesce(p.results->n->>'auto_at', '') = ''
       and coalesce(p.results->n->>'auto_error', '') = ''
  ) then return null; end if;
  select key, functions_url, anon_key into k, u, a from public.cs_cron_key where id = 1;
  if k is null or u is null or a is null then return null; end if;
  return net.http_post(
    url := u || '/marketing-hub',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
    body := jsonb_build_object('action', 'social_due'),
    timeout_milliseconds := 120000);
end $function$;

create or replace function public.mk_pilot_due()
 returns bigint language plpgsql security definer set search_path to 'public', 'extensions'
as $function$
declare k text; u text; a text;
begin
  if not exists (select 1 from public.mk_social_pilot where is_on and launched_at is not null
                   and (last_plan_at is null or last_plan_at < now() - interval '20 hours')) then return null; end if;
  select key, functions_url, anon_key into k, u, a from public.cs_cron_key where id = 1;
  if k is null or u is null or a is null then return null; end if;
  return net.http_post(
    url := u || '/ai-gateway',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || a, 'x-cs-cron', k),
    body := jsonb_build_object('action', 'pilot_due'),
    timeout_milliseconds := 150000);
end $function$;
revoke all on function public.mk_pilot_due() from public, anon, authenticated;

select cron.schedule('marketing-social-pilot', '11 * * * *', 'select public.mk_pilot_due()')
 where not exists (select 1 from cron.job where jobname = 'marketing-social-pilot');
