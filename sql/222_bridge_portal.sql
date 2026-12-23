-- 222 · Bridge: a portal for each client (Enterprise).
-- (applied in Supabase as migration "220_bridge_portal" on 2026-12-21, before seeing that Base had used 220 and 221 without updating §7)
-- The team switches it on per client, picks the folders the client sees, whether
-- amounts show, and a booking page. Client people get their own accounts here
-- (NOT Supabase Auth users, so they can never open the app): e-mail + password
-- (bcrypt, pgcrypto), invite / reset links (only a SHA-256 of the token is kept),
-- sessions as random tokens (hash stored). Every read for the client goes through
-- security-definer RPCs that take the session token.

-- ---------- tables ----------
create table if not exists public.bridge_portals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default current_tenant() references public.tenants(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  is_on boolean not null default false,
  show_amounts boolean not null default false,
  booking_page_id uuid references public.mk_booking_pages(id) on delete set null,
  welcome text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id)
);

create table if not exists public.bridge_folders (
  portal_id uuid not null references public.bridge_portals(id) on delete cascade,
  folder_id uuid not null references public.client_folders(id) on delete cascade,
  tenant_id uuid not null default current_tenant() references public.tenants(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (portal_id, folder_id)
);

create table if not exists public.bridge_users (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default current_tenant() references public.tenants(id) on delete cascade,
  portal_id uuid not null references public.bridge_portals(id) on delete cascade,
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  name text,
  is_on boolean not null default true,
  has_password boolean not null default false,
  invited_at timestamptz,
  last_login timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists bridge_users_email_uq on public.bridge_users (lower(email));
create index if not exists bridge_users_portal_idx on public.bridge_users (portal_id);

-- secrets: never readable from the app (RLS on, no policies)
create table if not exists public.bridge_secrets (
  user_id uuid primary key references public.bridge_users(id) on delete cascade,
  pass_hash text,
  invite_hash text,
  invite_expires timestamptz,
  failed int not null default 0,
  locked_until timestamptz
);
create table if not exists public.bridge_sessions (
  token_hash text primary key,
  user_id uuid not null references public.bridge_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists bridge_sessions_user_idx on public.bridge_sessions (user_id);

alter table public.bridge_portals enable row level security;
alter table public.bridge_folders enable row level security;
alter table public.bridge_users enable row level security;
alter table public.bridge_secrets enable row level security;
alter table public.bridge_sessions enable row level security;

drop policy if exists tenant_isolation on public.bridge_portals;
create policy tenant_isolation on public.bridge_portals for all to authenticated
  using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()));
drop policy if exists tenant_isolation on public.bridge_folders;
create policy tenant_isolation on public.bridge_folders for all to authenticated
  using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()));
drop policy if exists tenant_isolation on public.bridge_users;
create policy tenant_isolation on public.bridge_users for all to authenticated
  using (tenant_id = (select current_tenant())) with check (tenant_id = (select current_tenant()));

-- ---------- helpers (not callable from outside) ----------
create or replace function public.bridge_hash(t text) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(extensions.digest(t, 'sha256'), 'hex')
$$;

create or replace function public.bridge_new_session(p_user uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare tok text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from bridge_sessions where user_id = p_user and expires_at < now();
  insert into bridge_sessions (token_hash, user_id, expires_at) values (bridge_hash(tok), p_user, now() + interval '7 days');
  update bridge_users set last_login = now() where id = p_user;
  return tok;
end $$;

-- the portal behind a live session (null when the session, user or portal is off)
create or replace function public.bridge_session_portal(p_token text) returns uuid
language sql stable security definer set search_path = public, extensions as $$
  select u.portal_id
  from bridge_sessions s
  join bridge_users u on u.id = s.user_id and u.is_on
  join bridge_portals p on p.id = u.portal_id and p.is_on
  where s.token_hash = bridge_hash(coalesce(p_token, '')) and s.expires_at > now()
$$;

-- everything the client sees, as one json
create or replace function public.bridge_payload(p_portal uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  po bridge_portals%rowtype;
  amounts boolean;
  res jsonb;
begin
  select * into po from bridge_portals where id = p_portal;
  if not found then return null; end if;
  amounts := po.show_amounts;

  with recursive shared as (
    select f.id, f.parent_id, f.name, f.sort, true as root
    from client_folders f join bridge_folders b on b.folder_id = f.id and b.portal_id = po.id
    union
    select c.id, c.parent_id, c.name, c.sort, false
    from client_folders c join shared s on c.parent_id = s.id
  ),
  prj as (
    select p.*,
      coalesce((select sum((l->>'days')::numeric) from jsonb_array_elements(coalesce(p.role_lines, '[]')) l), 0) as rl_days,
      coalesce((select sum((l->>'days')::numeric *
        case l->>'discountMode' when 'rate' then greatest(0, (l->>'rate')::numeric - coalesce((l->>'discountValue')::numeric, 0))
          when 'percent' then greatest(0, (l->>'rate')::numeric * (1 - coalesce((l->>'discountValue')::numeric, 0) / 100))
          else (l->>'rate')::numeric end) from jsonb_array_elements(coalesce(p.role_lines, '[]')) l), 0) as rl_value
    from projects p where p.client_id = po.client_id and p.status <> 'cancelled'
  ),
  prj2 as (
    select prj.*,
      case when rl_days > 0 then rl_days else coalesce(consultor_days, 0) + coalesce(connector_days, 0) + coalesce(supervision_days, 0) end as sold_days,
      greatest(0, (case when rl_days > 0 then rl_value else coalesce(consultor_days, 0) * coalesce(price_per_day, 0) + coalesce(supervision_days, 0) * coalesce(supervision_price, 0) end)
        - case when discount_mode = 'total' then coalesce(discount_value, 0) else 0 end) as value
    from prj
  ),
  ent as (
    select e.project_id, e.entry_date, e.start_min, e.end_min, e.billable, e.phase_id, e.status,
      (e.status = 'confirmed' or e.entry_date <= current_date) as happened
    from calendar_entries e
    where e.project_id in (select id from prj2) and coalesce(e.status, '') <> 'cancelled'
  )
  select jsonb_build_object(
    'client', (select jsonb_build_object('name', c.name) from clients c where c.id = po.client_id),
    'company', (select jsonb_build_object('name', t.name) from tenants t where t.id = po.tenant_id),
    'welcome', po.welcome,
    'show_amounts', amounts,
    'booking', (select jsonb_build_object('slug', b.slug, 'title', b.title, 'intro', b.intro, 'durations', b.durations)
                from mk_booking_pages b where b.id = po.booking_page_id and b.is_on),
    'projects', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'service', (select s.name from services s where s.id = p.service_id),
        'status', p.status, 'kickoff', p.kickoff_date, 'end', p.end_date,
        'sold', p.sold_days,
        'value', case when amounts then round(p.value, 2) end,
        'done', coalesce((select sum(billable) from ent where ent.project_id = p.id and happened), 0),
        'booked', coalesce((select sum(billable) from ent where ent.project_id = p.id and not happened), 0),
        'last', (select max(entry_date) from ent where ent.project_id = p.id and happened),
        'phases', coalesce((select jsonb_agg(jsonb_build_object(
            'name', ph->>'name', 'planned', coalesce((ph->>'days')::numeric, 0),
            'done', coalesce((select sum(billable) from ent where ent.project_id = p.id and happened and ent.phase_id = ph->>'id'), 0),
            'booked', coalesce((select sum(billable) from ent where ent.project_id = p.id and not happened and ent.phase_id = ph->>'id'), 0),
            'tasks', coalesce((select jsonb_agg(t->>'name') from jsonb_array_elements(coalesce(ph->'tasks', '[]')) t), '[]'::jsonb)
          ) order by o) from jsonb_array_elements(coalesce(p.phases, '[]')) with ordinality as x(ph, o)), '[]'::jsonb),
        'next', coalesce((select jsonb_agg(jsonb_build_object('date', n.entry_date, 'start', n.start_min, 'end', n.end_min,
            'phase', (select ph->>'name' from jsonb_array_elements(coalesce(p.phases, '[]')) ph where ph->>'id' = n.phase_id)) order by n.entry_date, n.start_min)
          from (select * from ent where ent.project_id = p.id and not happened order by entry_date, start_min limit 6) n), '[]'::jsonb),
        'months', coalesce((select jsonb_agg(m order by m->>'period' desc) from (
            select jsonb_build_object(
              'period', per,
              'done', coalesce((select sum(billable) from ent where ent.project_id = p.id and happened and to_char(entry_date, 'YYYY-MM') = per), 0),
              'planned', coalesce((select sum(billable) from ent where ent.project_id = p.id and not happened and to_char(entry_date, 'YYYY-MM') = per), 0),
              'invoice', (select jsonb_build_object('number', i.number, 'status',
                    case when i.status = 'paid' then 'paid' when i.due_date is not null and i.due_date < current_date then 'overdue' else 'sent' end,
                    'sent', i.sent_date, 'due', i.due_date, 'paid', i.paid_date,
                    'net', case when amounts then i.net end, 'days', i.days)
                  from invoices i where i.project_id = p.id and i.period = per and i.status in ('sent', 'paid') order by i.created_at desc limit 1),
              'estimate', case when amounts and p.sold_days > 0 then round(p.value / p.sold_days *
                  coalesce((select sum(billable) from ent where ent.project_id = p.id and to_char(entry_date, 'YYYY-MM') = per), 0), 2) end
            ) as m
            from (select distinct to_char(entry_date, 'YYYY-MM') as per from ent where ent.project_id = p.id
                  union select i.period from invoices i where i.project_id = p.id and i.status in ('sent', 'paid') and i.period is not null) pers
          ) mm), '[]'::jsonb)
      ) order by p.kickoff_date desc nulls last) from prj2 p), '[]'::jsonb),
    'folders', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'parent', case when s.root then null else s.parent_id end, 'name', s.name) order by s.sort, s.name) from shared s), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'folder', f.folder_id, 'name', f.name, 'mime', f.mime, 'size', f.size_bytes, 'at', f.created_at, 'note', f.note) order by f.created_at desc)
        from client_files f where f.folder_id in (select id from shared)), '[]'::jsonb)
  ) into res;
  return res;
end $$;

-- ---------- public RPCs (the portal, no app sign-in) ----------
create or replace function public.bridge_login(p_email text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare u bridge_users%rowtype; s bridge_secrets%rowtype; ok boolean;
begin
  select * into u from bridge_users where lower(email) = lower(trim(coalesce(p_email, '')));
  if not found then perform pg_sleep(0.3); return jsonb_build_object('error', 'invalid'); end if;
  select * into s from bridge_secrets where user_id = u.id;
  if s.locked_until is not null and s.locked_until > now() then return jsonb_build_object('error', 'locked'); end if;
  ok := s.pass_hash is not null and s.pass_hash = extensions.crypt(coalesce(p_password, ''), s.pass_hash);
  if not ok then
    update bridge_secrets set failed = failed + 1,
      locked_until = case when failed + 1 >= 8 then now() + interval '15 minutes' else locked_until end
      where user_id = u.id;
    perform pg_sleep(0.3);
    return jsonb_build_object('error', 'invalid');
  end if;
  if not u.is_on or not exists (select 1 from bridge_portals p where p.id = u.portal_id and p.is_on) then
    return jsonb_build_object('error', 'off');
  end if;
  update bridge_secrets set failed = 0, locked_until = null where user_id = u.id;
  return jsonb_build_object('token', bridge_new_session(u.id));
end $$;

-- who an invite / reset link is for (to greet them on the set-password page)
create or replace function public.bridge_welcome(p_token text) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object('email', u.email, 'name', u.name, 'has_password', u.has_password,
    'client', (select c.name from clients c join bridge_portals p on p.client_id = c.id where p.id = u.portal_id),
    'company', (select t.name from tenants t where t.id = u.tenant_id))
  from bridge_secrets s join bridge_users u on u.id = s.user_id
  where s.invite_hash = bridge_hash(coalesce(p_token, '')) and s.invite_expires > now() and u.is_on
$$;

create or replace function public.bridge_set_password(p_token text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid;
begin
  if length(coalesce(p_password, '')) < 10 then return jsonb_build_object('error', 'short'); end if;
  select s.user_id into uid from bridge_secrets s join bridge_users u on u.id = s.user_id
    where s.invite_hash = bridge_hash(coalesce(p_token, '')) and s.invite_expires > now() and u.is_on;
  if uid is null then return jsonb_build_object('error', 'expired'); end if;
  update bridge_secrets set pass_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)),
    invite_hash = null, invite_expires = null, failed = 0, locked_until = null where user_id = uid;
  update bridge_users set has_password = true where id = uid;
  delete from bridge_sessions where user_id = uid;
  return jsonb_build_object('token', bridge_new_session(uid));
end $$;

create or replace function public.bridge_view(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare pid uuid := bridge_session_portal(p_token); me jsonb;
begin
  if pid is null then return jsonb_build_object('error', 'session'); end if;
  select jsonb_build_object('email', u.email, 'name', u.name) into me
    from bridge_sessions s join bridge_users u on u.id = s.user_id where s.token_hash = bridge_hash(p_token);
  return bridge_payload(pid) || jsonb_build_object('me', me);
end $$;

create or replace function public.bridge_logout(p_token text) returns void
language sql security definer set search_path = public, extensions as $$
  delete from bridge_sessions where token_hash = bridge_hash(coalesce(p_token, ''))
$$;

-- for the bridge-files edge function (service role only): the storage path of a shared file
create or replace function public.bridge_file_path(p_token text, p_file uuid) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare pid uuid := bridge_session_portal(p_token); r jsonb;
begin
  if pid is null then return null; end if;
  with recursive shared as (
    select f.id from client_folders f join bridge_folders b on b.folder_id = f.id and b.portal_id = pid
    union select c.id from client_folders c join shared s on c.parent_id = s.id
  )
  select jsonb_build_object('path', f.storage_path, 'name', f.name) into r
    from client_files f where f.id = p_file and f.folder_id in (select id from shared);
  return r;
end $$;

-- ---------- team RPCs ----------
-- a fresh invite / reset link for a client person (returns the token once; 14 days)
create or replace function public.bridge_invite(p_user uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare tok text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not exists (select 1 from bridge_users where id = p_user and tenant_id = current_tenant()) then
    raise exception 'not found';
  end if;
  insert into bridge_secrets (user_id, invite_hash, invite_expires) values (p_user, bridge_hash(tok), now() + interval '14 days')
    on conflict (user_id) do update set invite_hash = excluded.invite_hash, invite_expires = excluded.invite_expires;
  update bridge_users set invited_at = now() where id = p_user;
  return tok;
end $$;

-- sign a client person out everywhere (after switching them off, say)
create or replace function public.bridge_kick(p_user uuid) returns void
language sql security definer set search_path = public as $$
  delete from bridge_sessions where user_id = p_user and exists (select 1 from bridge_users u where u.id = p_user and u.tenant_id = current_tenant())
$$;

-- what the client would see, for the team's preview
create or replace function public.bridge_preview(p_client uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pid uuid;
begin
  select id into pid from bridge_portals where client_id = p_client and tenant_id = current_tenant();
  if pid is null then return null; end if;
  return bridge_payload(pid);
end $$;

-- ---------- grants ----------
revoke all on function public.bridge_hash(text) from public, anon, authenticated;
revoke all on function public.bridge_new_session(uuid) from public, anon, authenticated;
revoke all on function public.bridge_session_portal(text) from public, anon, authenticated;
revoke all on function public.bridge_payload(uuid) from public, anon, authenticated;
revoke all on function public.bridge_file_path(text, uuid) from public, anon, authenticated;
grant execute on function public.bridge_file_path(text, uuid) to service_role;
revoke all on function public.bridge_login(text, text) from public;
revoke all on function public.bridge_welcome(text) from public;
revoke all on function public.bridge_set_password(text, text) from public;
revoke all on function public.bridge_view(text) from public;
revoke all on function public.bridge_logout(text) from public;
grant execute on function public.bridge_login(text, text) to anon, authenticated;
grant execute on function public.bridge_welcome(text) to anon, authenticated;
grant execute on function public.bridge_set_password(text, text) to anon, authenticated;
grant execute on function public.bridge_view(text) to anon, authenticated;
grant execute on function public.bridge_logout(text) to anon, authenticated;
revoke all on function public.bridge_invite(uuid) from public, anon;
revoke all on function public.bridge_kick(uuid) from public, anon;
revoke all on function public.bridge_preview(uuid) from public, anon;
grant execute on function public.bridge_invite(uuid) to authenticated;
grant execute on function public.bridge_kick(uuid) to authenticated;
grant execute on function public.bridge_preview(uuid) to authenticated;
