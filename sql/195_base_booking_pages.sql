-- 195 · Base · Booking page: a public page where anyone books a meeting / demo with you (like Google's appointment
-- schedules or Calendly), from your own CRM calendar.
--   mk_booking_pages  one per person: on/off, slug (the link /b/<slug>), title, intro, lengths (minutes), the windows
--                     people may book in (weekday + from/to minutes, local time), buffer, notice, how far ahead, time
--                     zone, how you meet (video link / phone / in person), the mailbox the answer goes from.
--   mk_bookings       each request: pending → accepted / declined; its contact, ticket and (once accepted) calendar entry.
--   mk_booking_public(slug)   (anyone) the page + only WHEN you're busy in the coming days (calendar entries and
--                     bookings: start/end, never what they are).
--   mk_booking_request(…)     (anyone) checks the slot again (inside a window, free with the buffer, notice, how far
--                     ahead, a few per e-mail), then: the booking (pending), the contact (found by e-mail or new), a
--                     ticket assigned to you (source portal) and one notification (kind booking).
--   mk_booking_decide(id, accept, note)  (you) accept → a meeting in your calendar (status planned) with the contact;
--                     the ticket is resolved; decline → closed. marketing-hub booking_mail e-mails the answer.
-- Additive only.

create table if not exists public.mk_booking_pages (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default public.current_tenant() references public.tenants(id) on delete cascade,
  user_id       uuid not null default auth.uid(),
  slug          text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,60}$'),
  is_on         boolean not null default false,
  title         text not null default 'Book a meeting',
  intro         text,
  durations     integer[] not null default '{30}',
  windows       jsonb not null default '[{"d":1,"f":540,"t":780},{"d":1,"f":900,"t":1080},{"d":2,"f":540,"t":780},{"d":2,"f":900,"t":1080},{"d":3,"f":540,"t":780},{"d":3,"f":900,"t":1080},{"d":4,"f":540,"t":780},{"d":4,"f":900,"t":1080},{"d":5,"f":540,"t":840}]'::jsonb,
  buffer_min    integer not null default 10 check (buffer_min between 0 and 120),
  notice_hours  integer not null default 12 check (notice_hours between 0 and 720),
  horizon_days  integer not null default 30 check (horizon_days between 1 and 180),
  tz            text not null default 'Europe/Madrid',
  meeting_kind  text not null default 'teams',
  location      text,
  sender_account uuid,
  lang          text not null default 'es',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id)
);
create table if not exists public.mk_bookings (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  page_id     uuid not null references public.mk_booking_pages(id) on delete cascade,
  user_id     uuid not null,
  status      text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  local_date  date not null,
  start_min   integer not null,
  end_min     integer not null,
  start_at    timestamptz not null,
  end_at      timestamptz not null,
  name        text not null,
  email       text not null,
  company     text,
  phone       text,
  note        text,
  contact_id  uuid,
  ticket_id   uuid,
  entry_id    uuid,
  answer      text,
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  mailed_at   timestamptz,
  meta        jsonb not null default '{}'::jsonb
);
create index if not exists mk_bookings_page_day on public.mk_bookings (page_id, local_date) where status in ('pending', 'accepted');
create index if not exists mk_bookings_user on public.mk_bookings (user_id, status, start_at);

alter table public.mk_booking_pages enable row level security;
alter table public.mk_bookings enable row level security;
drop policy if exists mk_booking_pages_read on public.mk_booking_pages;
create policy mk_booking_pages_read on public.mk_booking_pages for select to authenticated using (tenant_id = public.current_tenant());
drop policy if exists mk_booking_pages_own on public.mk_booking_pages;
create policy mk_booking_pages_own on public.mk_booking_pages for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid() and tenant_id = public.current_tenant());
drop policy if exists mk_bookings_read on public.mk_bookings;
create policy mk_bookings_read on public.mk_bookings for select to authenticated using (tenant_id = public.current_tenant());
grant select, insert, update, delete on public.mk_booking_pages to authenticated;
grant select on public.mk_bookings to authenticated;

/** the page, for anyone with its link: who, how long, when it can be booked, and only WHEN you're busy */
create or replace function public.mk_booking_public(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare pg public.mk_booking_pages; pr record; tn text; today date; busy jsonb;
begin
  select * into pg from public.mk_booking_pages where slug = lower(btrim(p_slug));
  if pg.id is null then return null; end if;
  if not pg.is_on then return jsonb_build_object('closed', true, 'title', pg.title); end if;
  select first_name, last_name, job_title, avatar_url into pr from public.profiles where id = pg.user_id;
  select name into tn from public.tenants where id = pg.tenant_id;
  today := (now() at time zone pg.tz)::date;
  select coalesce(jsonb_agg(jsonb_build_object('d', x.d, 's', x.s, 'e', x.e)), '[]'::jsonb) into busy from (
    select ce.entry_date as d, ce.start_min as s, ce.end_min as e from public.calendar_entries ce
     where ce.user_id = pg.user_id and ce.entry_date between today and today + pg.horizon_days
       and coalesce(ce.status, '') <> 'cancelled' and ce.start_min is not null and ce.end_min is not null and ce.end_min > ce.start_min
    union all
    select b.local_date, b.start_min, b.end_min from public.mk_bookings b
     where b.page_id = pg.id and b.status in ('pending', 'accepted') and b.local_date between today and today + pg.horizon_days
  ) x;
  return jsonb_build_object(
    'title', pg.title, 'intro', pg.intro, 'durations', to_jsonb(pg.durations), 'windows', pg.windows, 'buffer', pg.buffer_min,
    'notice', pg.notice_hours, 'horizon', pg.horizon_days, 'tz', pg.tz, 'kind', pg.meeting_kind, 'lang', pg.lang,
    'name', btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), 'job', pr.job_title, 'avatar', pr.avatar_url, 'company', tn,
    'today', today, 'now_min', extract(hour from (now() at time zone pg.tz))::int * 60 + extract(minute from (now() at time zone pg.tz))::int,
    'busy', busy);
end $$;
revoke all on function public.mk_booking_public(text) from public;
grant execute on function public.mk_booking_public(text) to anon, authenticated;

/** anyone books: the slot is checked again here, then booking + contact + ticket + one notification */
create or replace function public.mk_booking_request(p_slug text, p_date date, p_start integer, p_minutes integer,
  p_name text, p_email text, p_company text default null, p_phone text default null, p_note text default null, p_meta jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pg public.mk_booking_pages; today date; now_local timestamp; st timestamp; en timestamp; dow int; ok boolean := false;
  w jsonb; em text; nm text; fn text; ln text; cid uuid; bid uuid; tid uuid; e int; s_at timestamptz; e_at timestamptz; ttl text;
begin
  select * into pg from public.mk_booking_pages where slug = lower(btrim(p_slug));
  if pg.id is null or not pg.is_on then return jsonb_build_object('ok', false, 'error', 'This booking page is not open.'); end if;
  nm := left(btrim(coalesce(p_name, '')), 120);
  em := lower(btrim(coalesce(p_email, '')));
  if nm = '' then return jsonb_build_object('ok', false, 'error', 'Please write your name.'); end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('ok', false, 'error', 'That e-mail address doesn''t look right.'); end if;
  if p_minutes is null or not (p_minutes = any(pg.durations)) then return jsonb_build_object('ok', false, 'error', 'That length isn''t offered.'); end if;
  e := p_start + p_minutes;
  if p_start is null or p_start < 0 or e > 1440 then return jsonb_build_object('ok', false, 'error', 'That time isn''t available.'); end if;
  -- inside one of the windows of that weekday
  dow := extract(isodow from p_date)::int;
  for w in select * from jsonb_array_elements(pg.windows) loop
    if (w->>'d')::int = dow and p_start >= (w->>'f')::int and e <= (w->>'t')::int then ok := true; end if;
  end loop;
  if not ok then return jsonb_build_object('ok', false, 'error', 'That time isn''t available.'); end if;
  -- notice and how far ahead (in the page's time zone)
  now_local := now() at time zone pg.tz; today := now_local::date;
  st := p_date + make_interval(mins => p_start); en := p_date + make_interval(mins => e);
  if st < now_local + make_interval(hours => pg.notice_hours) or p_date > today + pg.horizon_days then
    return jsonb_build_object('ok', false, 'error', 'That time isn''t available any more — pick another one.');
  end if;
  -- still free, with the buffer around it
  if exists (select 1 from public.calendar_entries ce where ce.user_id = pg.user_id and ce.entry_date = p_date and coalesce(ce.status, '') <> 'cancelled'
               and ce.start_min is not null and ce.end_min is not null and ce.start_min < e + pg.buffer_min and ce.end_min > p_start - pg.buffer_min)
     or exists (select 1 from public.mk_bookings b where b.page_id = pg.id and b.status in ('pending', 'accepted') and b.local_date = p_date
               and b.start_min < e + pg.buffer_min and b.end_min > p_start - pg.buffer_min) then
    return jsonb_build_object('ok', false, 'error', 'Someone just took that time — pick another one.');
  end if;
  -- a few at a time per person, and not hundreds a day
  if (select count(*) from public.mk_bookings where page_id = pg.id and lower(email) = em and status = 'pending') >= 3
     or (select count(*) from public.mk_bookings where page_id = pg.id and created_at > now() - interval '1 day') >= 40 then
    return jsonb_build_object('ok', false, 'error', 'There are already requests waiting for an answer — you''ll hear back soon.');
  end if;
  s_at := st at time zone pg.tz; e_at := en at time zone pg.tz;
  -- the person in the CRM: by e-mail, or new
  select id into cid from public.contacts where tenant_id = pg.tenant_id and lower(email) = em order by created_at limit 1;
  if cid is null then
    fn := split_part(nm, ' ', 1); ln := nullif(btrim(substr(nm, length(fn) + 1)), '');
    insert into public.contacts (tenant_id, first_name, last_name, email, phone)
    values (pg.tenant_id, fn, ln, em, nullif(btrim(coalesce(p_phone, '')), '')) returning id into cid;
  end if;
  insert into public.mk_bookings (tenant_id, page_id, user_id, local_date, start_min, end_min, start_at, end_at, name, email, company, phone, note, contact_id, meta)
  values (pg.tenant_id, pg.id, pg.user_id, p_date, p_start, e, s_at, e_at, nm, em, nullif(left(btrim(coalesce(p_company, '')), 160), ''),
          nullif(left(btrim(coalesce(p_phone, '')), 60), ''), nullif(left(btrim(coalesce(p_note, '')), 2000), ''), cid, coalesce(p_meta, '{}'::jsonb))
  returning id into bid;
  ttl := 'Booking request · ' || nm || coalesce(' (' || nullif(left(btrim(coalesce(p_company, '')), 80), '') || ')', '') || ' · ' || to_char(st, 'DD/MM HH24:MI');
  -- a ticket for you (it shows on your desk), without the "assigned you" notification: the booking one says it better
  insert into public.tracking_tasks (tenant_id, tracking_id, title, description, kind, priority, status, stage, source, category, requester_name, requester_email,
                                     requester_contact_id, assignee_id, due_at, created_by, external_ref)
  values (pg.tenant_id, null, ttl,
          'Wants ' || p_minutes || ' min on ' || to_char(st, 'Dy DD Mon YYYY, HH24:MI') || ' (' || pg.tz || ').' || E'\n' ||
          'E-mail: ' || em || coalesce(E'\nCompany: ' || nullif(btrim(coalesce(p_company, '')), ''), '') || coalesce(E'\nPhone: ' || nullif(btrim(coalesce(p_phone, '')), ''), '') ||
          coalesce(E'\n\n' || nullif(btrim(coalesce(p_note, '')), ''), '') || E'\n\nAccept or decline it in Settings › Your account › Booking page.',
          'quick', 'normal', 'todo', 'new', 'portal', 'ticket', nm, em, cid, pg.user_id, s_at, pg.user_id, 'booking:' || bid)
  returning id into tid;
  delete from public.user_alerts where ref_id = tid and kind = 'task_assigned';
  update public.mk_bookings set ticket_id = tid where id = bid;
  perform public.alert_push(pg.user_id, pg.tenant_id, 'booking', nm || coalesce(' · ' || nullif(btrim(coalesce(p_company, '')), ''), ''),
    p_minutes || ' min · ' || to_char(st, 'DD/MM HH24:MI') || ' — accept or decline', 'booking', bid, s_at);
  return jsonb_build_object('ok', true, 'id', bid, 'start_at', s_at, 'minutes', p_minutes);
end $$;
revoke all on function public.mk_booking_request(text, date, integer, integer, text, text, text, text, text, jsonb) from public;
grant execute on function public.mk_booking_request(text, date, integer, integer, text, text, text, text, text, jsonb) to anon, authenticated;

/** you answer a request: accepted → a meeting in your calendar; the ticket follows */
create or replace function public.mk_booking_decide(p_id uuid, p_accept boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.mk_bookings; pg public.mk_booking_pages; eid uuid; wt uuid;
begin
  select * into b from public.mk_bookings where id = p_id;
  if b.id is null or b.user_id is distinct from auth.uid() then return jsonb_build_object('ok', false, 'error', 'That booking isn''t yours.'); end if;
  if b.status <> 'pending' then return jsonb_build_object('ok', false, 'error', 'It was already answered.'); end if;
  select * into pg from public.mk_booking_pages where id = b.page_id;
  if p_accept then
    select work_type_id into wt from public.calendar_entries where tenant_id = b.tenant_id and kind = 'meeting' and work_type_id is not null order by created_at desc limit 1;
    insert into public.calendar_entries (user_id, tenant_id, kind, meeting_kind, title, date_key, entry_date, start_min, end_min, work_type_id,
                                         billable, billing_line, status, contact_id, attendees, notes)
    values (b.user_id, b.tenant_id, 'meeting', coalesce(pg.meeting_kind, 'teams'),
            coalesce(nullif(pg.title, ''), 'Meeting') || ' · ' || b.name || coalesce(' (' || b.company || ')', ''),
            extract(year from b.local_date)::int || '-' || (extract(month from b.local_date)::int - 1) || '-' || extract(day from b.local_date)::int,
            b.local_date, b.start_min, b.end_min, wt, 0, 'consultor', 'planned', b.contact_id, b.email,
            concat_ws(E'\n', 'Booked on your booking page by ' || b.name || ' <' || b.email || '>', b.company, b.phone, b.note, nullif(btrim(coalesce(p_note, '')), '')))
    returning id into eid;
  end if;
  update public.mk_bookings set status = case when p_accept then 'accepted' else 'declined' end, entry_id = eid, decided_at = now(),
         answer = nullif(left(btrim(coalesce(p_note, '')), 1000), '') where id = b.id;
  if b.ticket_id is not null then
    update public.tracking_tasks set stage = case when p_accept then 'resolved' else 'closed' end where id = b.ticket_id;
  end if;
  update public.user_alerts set done_at = now(), seen_at = coalesce(seen_at, now()) where ref_id = b.id and kind = 'booking';
  return jsonb_build_object('ok', true, 'accepted', p_accept, 'entry_id', eid);
end $$;
revoke all on function public.mk_booking_decide(uuid, boolean, text) from public, anon;
grant execute on function public.mk_booking_decide(uuid, boolean, text) to authenticated;

notify pgrst, 'reload schema';
