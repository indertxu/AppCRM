-- 169 · BASE 2026-11-30 · AI for companies (applied 2026-11-30; prices = Anthropic's list, Nov 2026): switched on per company by the superadmin, with a monthly limit in euros.
-- Additive only. Builds on platform_ai_usage (every call's tokens, already written by site-ai / proposal-ai).
--   ai_platform          one row: € per $ and the price list per model (what each call costs you)
--   ai_tenant_settings   per company: on / off (OFF by default — no row = off) and the monthly limit in €
--   platform_ai_usage    + cost_eur, priced on insert from ai_platform (old rows priced once here)
--   ai_allowance()       for the signed-in user's company: may it use AI now? (the functions ask it before calling Claude)
--   ai_month_spend()     what each company spent this calendar month (the console)

create table if not exists public.ai_platform (
  id int primary key default 1 check (id = 1),
  usd_to_eur numeric not null default 0.92,
  -- Claude list prices in $ per million tokens (prefix match on the model name)
  prices jsonb not null default '[{"prefix":"claude-fable-5-2","input":8,"output":40},{"prefix":"claude-fable","input":10,"output":50},{"prefix":"claude-mythos-5-2","input":8,"output":40},{"prefix":"claude-mythos","input":10,"output":50},{"prefix":"claude-opus-5-5","input":4,"output":20},{"prefix":"claude-opus","input":5,"output":25},{"prefix":"claude-sonnet","input":2,"output":10},{"prefix":"claude-haiku-5","input":0.1,"output":0.5},{"prefix":"claude-haiku","input":1,"output":5}]'::jsonb,
  -- your own cap for the whole platform per month (0 = none); shown against what all companies spend
  platform_budget_eur numeric not null default 0,
  default_model text not null default 'claude-sonnet-5-5',
  updated_at timestamptz not null default now()
);
insert into public.ai_platform (id) values (1) on conflict (id) do nothing;
alter table public.ai_platform enable row level security;
drop policy if exists "aip superadmin all" on public.ai_platform;
create policy "aip superadmin all" on public.ai_platform for all using (public.is_superadmin()) with check (public.is_superadmin());

create table if not exists public.ai_tenant_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  enabled boolean not null default false,
  monthly_limit_eur numeric not null default 0 check (monthly_limit_eur >= 0),
  note text,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
alter table public.ai_tenant_settings enable row level security;
drop policy if exists "ats superadmin all" on public.ai_tenant_settings;
create policy "ats superadmin all" on public.ai_tenant_settings for all using (public.is_superadmin()) with check (public.is_superadmin());
drop policy if exists "ats own read" on public.ai_tenant_settings;
create policy "ats own read" on public.ai_tenant_settings for select using (tenant_id = public.current_tenant());

-- what a call cost, in €
alter table public.platform_ai_usage add column if not exists cost_eur numeric;
create or replace function public.ai_price_eur(p_model text, p_in bigint, p_out bigint)
returns numeric language sql stable security definer set search_path = public as $$
  with s as (select usd_to_eur, prices from ai_platform where id = 1),
       p as (select (x->>'input')::numeric i, (x->>'output')::numeric o
               from s, jsonb_array_elements(s.prices) x
              where coalesce(p_model, '') like (x->>'prefix') || '%'
              order by length(x->>'prefix') desc limit 1)
  select round(((coalesce(p_in, 0) * coalesce((select i from p), 2) + coalesce(p_out, 0) * coalesce((select o from p), 10)) / 1e6)
               * coalesce((select usd_to_eur from s), 0.92), 6);
$$;
create or replace function public.ai_usage_price() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.cost_eur is null then new.cost_eur := public.ai_price_eur(new.model, new.input_tokens, new.output_tokens); end if;
  return new;
end $$;
drop trigger if exists ai_usage_price on public.platform_ai_usage;
create trigger ai_usage_price before insert on public.platform_ai_usage for each row execute function public.ai_usage_price();
update public.platform_ai_usage set cost_eur = public.ai_price_eur(model, input_tokens, output_tokens) where cost_eur is null;
create index if not exists platform_ai_usage_tenant_at on public.platform_ai_usage (tenant_id, at desc);

-- this calendar month (Madrid time)
create or replace function public.ai_month_start() returns timestamptz language sql stable as $$
  select (date_trunc('month', now() at time zone 'Europe/Madrid')) at time zone 'Europe/Madrid';
$$;

/** May the signed-in user's company use AI right now? */
create or replace function public.ai_allowance()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t uuid := public.current_tenant(); s record; used numeric;
begin
  if t is null then return jsonb_build_object('allowed', false, 'reason', 'no_company'); end if;
  select * into s from ai_tenant_settings where tenant_id = t;
  select coalesce(sum(cost_eur), 0) into used from platform_ai_usage where tenant_id = t and at >= public.ai_month_start();
  if s is null or not s.enabled then
    return jsonb_build_object('allowed', false, 'reason', 'off', 'limit_eur', coalesce(s.monthly_limit_eur, 0), 'used_eur', used);
  end if;
  if used >= s.monthly_limit_eur then
    return jsonb_build_object('allowed', false, 'reason', 'limit', 'limit_eur', s.monthly_limit_eur, 'used_eur', used);
  end if;
  return jsonb_build_object('allowed', true, 'reason', null, 'limit_eur', s.monthly_limit_eur, 'used_eur', used, 'left_eur', s.monthly_limit_eur - used);
end $$;
grant execute on function public.ai_allowance() to authenticated;

/** The console: every company with its switch, limit and this month's spend. Superadmin only. */
create or replace function public.ai_month_spend()
returns table (tenant_id uuid, name text, enabled boolean, monthly_limit_eur numeric, used_eur numeric, calls bigint, tokens bigint, last_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_superadmin() then raise exception 'superadmin only'; end if;
  return query
    select t.id, t.name, coalesce(s.enabled, false), coalesce(s.monthly_limit_eur, 0),
           coalesce(sum(u.cost_eur), 0), count(u.id), coalesce(sum(u.input_tokens + u.output_tokens), 0)::bigint, max(u.at)
      from tenants t
      left join ai_tenant_settings s on s.tenant_id = t.id
      left join platform_ai_usage u on u.tenant_id = t.id and u.at >= public.ai_month_start()
     group by t.id, t.name, s.enabled, s.monthly_limit_eur
     order by t.name;
end $$;
grant execute on function public.ai_month_spend() to authenticated;
