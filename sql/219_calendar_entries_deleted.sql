-- 219 · Enterprise · A copy of every deleted calendar entry, so a deletion can be undone
-- Additive only. Every DELETE on calendar_entries (from the app, an edge function or a cascade)
-- leaves the whole row in calendar_entries_deleted, with who deleted it and from where.
--   calendar_deleted_list(p_days)    → your deleted entries (a boss: the whole company's), newest first
--   calendar_restore_entry(p_log_id) → puts the entry back with its original id (and its extra-role rows deleted with it)
-- Restoring is allowed to the entry's owner, a boss of the same company, or a superadmin.

create table if not exists public.calendar_entries_deleted (
  log_id      uuid primary key default gen_random_uuid(),
  entry_id    uuid not null,
  tenant_id   uuid,
  user_id     uuid,
  entry_date  date,
  client_id   uuid,
  billable    numeric,
  row_data    jsonb not null,
  deleted_at  timestamptz not null default now(),
  deleted_by  uuid,            -- auth.uid() of the session, null when a server function deleted it
  deleted_via text,            -- 'app' (a signed-in person) | 'server' (service role / edge function) | 'db'
  restored_at timestamptz,
  restored_by uuid
);
create index if not exists calendar_entries_deleted_tenant_idx on public.calendar_entries_deleted (tenant_id, deleted_at desc);
create index if not exists calendar_entries_deleted_entry_idx  on public.calendar_entries_deleted (entry_id);
create index if not exists calendar_entries_deleted_user_idx   on public.calendar_entries_deleted (user_id, deleted_at desc);

alter table public.calendar_entries_deleted enable row level security;
drop policy if exists calendar_entries_deleted_read on public.calendar_entries_deleted;
create policy calendar_entries_deleted_read on public.calendar_entries_deleted for select
  using (tenant_id = (select public.current_tenant())
         and (user_id = (select auth.uid())
              or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and (p.role = 'boss' or p.is_superadmin))));
-- no insert/update/delete policies: only the trigger (security definer) and the RPCs write here

create or replace function public.calendar_entry_log_delete()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r text := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
begin
  insert into public.calendar_entries_deleted (entry_id, tenant_id, user_id, entry_date, client_id, billable, row_data, deleted_by, deleted_via)
  values (old.id, old.tenant_id, old.user_id, old.entry_date, old.client_id, old.billable, to_jsonb(old), auth.uid(),
          case when r = 'authenticated' then 'app' when r = 'service_role' then 'server' else 'db' end);
  return old;
end $$;

drop trigger if exists trg_calendar_entry_log_delete on public.calendar_entries;
create trigger trg_calendar_entry_log_delete after delete on public.calendar_entries
  for each row execute function public.calendar_entry_log_delete();

create or replace function public.calendar_deleted_list(p_days int default 60)
returns table (log_id uuid, entry_id uuid, user_id uuid, user_name text, entry_date date, start_min int, end_min int,
               client_id uuid, client_name text, billable numeric, label text, deleted_at timestamptz,
               deleted_by_name text, deleted_via text)
language sql stable security definer set search_path = public as $$
  with me as (
    select p.id, p.tenant_id, (p.role = 'boss' or coalesce(p.is_superadmin, false)) as boss
    from public.profiles p where p.id = auth.uid()
  )
  select d.log_id, d.entry_id, d.user_id,
         nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), ''),
         d.entry_date, (d.row_data->>'start_min')::int, (d.row_data->>'end_min')::int,
         d.client_id, c.name, d.billable,
         coalesce(nullif(d.row_data->>'title', ''), nullif(d.row_data->>'name', ''), nullif(d.row_data->>'notes', '')),
         d.deleted_at,
         nullif(trim(coalesce(b.first_name, '') || ' ' || coalesce(b.last_name, '')), ''),
         d.deleted_via
  from public.calendar_entries_deleted d
  join me on d.tenant_id = public.current_tenant() and (d.user_id = me.id or me.boss)
  left join public.profiles u on u.id = d.user_id
  left join public.profiles b on b.id = d.deleted_by
  left join public.clients c on c.id = d.client_id
  where d.restored_at is null
    and d.deleted_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 60), 365)))
    and coalesce(d.row_data->>'split_of', '') = ''          -- extra-role rows come back with their entry
    and not exists (select 1 from public.calendar_entries e where e.id = d.entry_id)
  order by d.deleted_at desc
  limit 500
$$;

create or replace function public.calendar_restore_entry(p_log_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  d public.calendar_entries_deleted;
  ok boolean;
  k record;
begin
  select * into d from public.calendar_entries_deleted where log_id = p_log_id;
  if d.log_id is null then raise exception 'Not found'; end if;
  select (d.tenant_id = public.current_tenant()
          and (d.user_id = auth.uid()
               or exists (select 1 from public.profiles p where p.id = auth.uid() and (p.role = 'boss' or p.is_superadmin))))
    into ok;
  if not coalesce(ok, false) then raise exception 'Not allowed'; end if;
  if exists (select 1 from public.calendar_entries where id = d.entry_id) then
    update public.calendar_entries_deleted set restored_at = now(), restored_by = auth.uid() where log_id = p_log_id;
    return d.entry_id;
  end if;
  -- the calendar link is not brought back (its Outlook / Google event is gone), nor the invoice link
  insert into public.calendar_entries
    select * from jsonb_populate_record(null::public.calendar_entries,
      d.row_data - 'outlook_event_id' - 'invoice_id' || jsonb_build_object('google_event_ids', '{}'::jsonb));
  update public.calendar_entries_deleted set restored_at = now(), restored_by = auth.uid() where log_id = p_log_id;
  -- its extra-role rows deleted with it (same entry, within a minute)
  for k in select * from public.calendar_entries_deleted x
           where x.row_data->>'split_of' = d.entry_id::text and x.restored_at is null
             and abs(extract(epoch from x.deleted_at - d.deleted_at)) < 60 loop
    if not exists (select 1 from public.calendar_entries where id = k.entry_id) then
      insert into public.calendar_entries
        select * from jsonb_populate_record(null::public.calendar_entries,
          k.row_data - 'outlook_event_id' - 'invoice_id' || jsonb_build_object('google_event_ids', '{}'::jsonb));
    end if;
    update public.calendar_entries_deleted set restored_at = now(), restored_by = auth.uid() where log_id = k.log_id;
  end loop;
  return d.entry_id;
end $$;

revoke all on function public.calendar_deleted_list(int) from public, anon;
revoke all on function public.calendar_restore_entry(uuid) from public, anon;
revoke all on function public.calendar_entry_log_delete() from public, anon, authenticated;
grant execute on function public.calendar_deleted_list(int) to authenticated;
grant execute on function public.calendar_restore_entry(uuid) to authenticated;
