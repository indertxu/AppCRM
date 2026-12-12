-- 209 · Base · Maya › Social: several post series per company (2026-12-12).
--   mk_social_series: one row per series — its name and, like mk_social_pilot had for the whole company: on/off,
--     networks (each: on, mode review/auto, account / page / Instagram account), rhythm (posts a week, days, hour),
--     what to talk about, tone, language, link + call to action, look; launched (the standing yes to use the AI for
--     it), last planned, last error. mk_social_pilot (208) stays but is no longer used (it was empty).
--   marketing_posts.pilot_series: the series a Maya post belongs to (series stays 'maya-pilot').
--   mk_pilot_due() now wakes ai-gateway for the series that are on, launched and not planned in the last 20 hours.
-- Additive: one table, one column + index, one function redone.

create table if not exists public.mk_social_series (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.current_tenant() references public.tenants(id) on delete cascade,
  name text not null default 'New series',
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
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists mk_social_series_tenant_idx on public.mk_social_series (tenant_id);
alter table public.mk_social_series enable row level security;
drop policy if exists mk_social_series_rw on public.mk_social_series;
create policy mk_social_series_rw on public.mk_social_series for all to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());

alter table public.marketing_posts add column if not exists pilot_series uuid references public.mk_social_series(id) on delete set null;
create index if not exists marketing_posts_pilot_series_idx on public.marketing_posts (pilot_series) where pilot_series is not null;

create or replace function public.mk_pilot_due()
 returns bigint language plpgsql security definer set search_path to 'public', 'extensions'
as $function$
declare k text; u text; a text;
begin
  if not exists (select 1 from public.mk_social_series where is_on and launched_at is not null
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
