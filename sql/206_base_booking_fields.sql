-- 206 · Base · Booking page: what people fill in (2026-12-11).
--   mk_booking_pages.fields: per field — phone, company, job (job title), note — 'required' / 'optional' / 'off'.
--   Name and e-mail are always asked (the answer goes by e-mail and the person lands in the CRM by it).
--   mk_bookings.job: the job title they wrote (new contacts get it as their position).
--   mk_booking_public returns `fields`; mk_booking_request checks the required ones (job comes in p_meta.job, so the
--   signature stays) and drops the ones switched off.
-- Additive: two columns, the same two functions redone.

alter table public.mk_booking_pages add column if not exists fields jsonb not null default '{"phone":"optional","company":"optional","job":"off","note":"optional"}'::jsonb;
alter table public.mk_bookings add column if not exists job text;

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
    'notice', pg.notice_hours, 'horizon', pg.horizon_days, 'tz', pg.tz, 'kind', pg.meeting_kind, 'lang', pg.lang, 'fields', pg.fields,
    'name', btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), 'job', pr.job_title, 'avatar', pr.avatar_url, 'company', tn,
    'today', today, 'now_min', extract(hour from (now() at time zone pg.tz))::int * 60 + extract(minute from (now() at time zone pg.tz))::int,
    'busy', busy);
end $$;
revoke all on function public.mk_booking_public(text) from public;
grant execute on function public.mk_booking_public(text) to anon, authenticated;

create or replace function public.mk_booking_request(p_slug text, p_date date, p_start integer, p_minutes integer,
  p_name text, p_email text, p_company text default null, p_phone text default null, p_note text default null, p_meta jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pg public.mk_booking_pages; today date; now_local timestamp; st timestamp; en timestamp; dow int; ok boolean := false;
  w jsonb; em text; nm text; fl jsonb; jb text; fn text; ln text; cid uuid; bid uuid; tid uuid; e int; s_at timestamptz; e_at timestamptz; ttl text;
begin
  select * into pg from public.mk_booking_pages where slug = lower(btrim(p_slug));
  if pg.id is null or not pg.is_on then return jsonb_build_object('ok', false, 'error', 'This booking page is not open.'); end if;
  nm := left(btrim(coalesce(p_name, '')), 120);
  em := lower(btrim(coalesce(p_email, '')));
  if nm = '' then return jsonb_build_object('ok', false, 'error', 'Please write your name.'); end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('ok', false, 'error', 'That e-mail address doesn''t look right.'); end if;
  -- what the page asks for (SQL 206): required fields must come
  fl := coalesce(pg.fields, '{}'::jsonb);
  jb := nullif(left(btrim(coalesce(p_meta->>'job', '')), 120), '');
  if fl->>'phone' = 'required' and btrim(coalesce(p_phone, '')) = '' then return jsonb_build_object('ok', false, 'error', 'Please write your phone number.'); end if;
  if fl->>'company' = 'required' and btrim(coalesce(p_company, '')) = '' then return jsonb_build_object('ok', false, 'error', 'Please write your company.'); end if;
  if fl->>'job' = 'required' and jb is null then return jsonb_build_object('ok', false, 'error', 'Please write your job title.'); end if;
  if fl->>'note' = 'required' and btrim(coalesce(p_note, '')) = '' then return jsonb_build_object('ok', false, 'error', 'Please tell us what you''d like to talk about.'); end if;
  if fl->>'phone' = 'off' then p_phone := null; end if;
  if fl->>'company' = 'off' then p_company := null; end if;
  if fl->>'job' = 'off' then jb := null; end if;
  if fl->>'note' = 'off' then p_note := null; end if;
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
    insert into public.contacts (tenant_id, first_name, last_name, email, phone, position)
    values (pg.tenant_id, fn, ln, em, nullif(btrim(coalesce(p_phone, '')), ''), jb) returning id into cid;
  end if;
  insert into public.mk_bookings (tenant_id, page_id, user_id, local_date, start_min, end_min, start_at, end_at, name, email, company, phone, job, note, contact_id, meta)
  values (pg.tenant_id, pg.id, pg.user_id, p_date, p_start, e, s_at, e_at, nm, em, nullif(left(btrim(coalesce(p_company, '')), 160), ''),
          nullif(left(btrim(coalesce(p_phone, '')), 60), ''), jb, nullif(left(btrim(coalesce(p_note, '')), 2000), ''), cid, coalesce(p_meta, '{}'::jsonb) - 'job')
  returning id into bid;
  ttl := 'Booking request · ' || nm || coalesce(' (' || nullif(left(btrim(coalesce(p_company, '')), 80), '') || ')', '') || ' · ' || to_char(st, 'DD/MM HH24:MI');
  -- a ticket for you (it shows on your desk), without the "assigned you" notification: the booking one says it better
  insert into public.tracking_tasks (tenant_id, tracking_id, title, description, kind, priority, status, stage, source, category, requester_name, requester_email,
                                     requester_contact_id, assignee_id, due_at, created_by, external_ref)
  values (pg.tenant_id, null, ttl,
          'Wants ' || p_minutes || ' min on ' || to_char(st, 'Dy DD Mon YYYY, HH24:MI') || ' (' || pg.tz || ').' || E'\n' ||
          'E-mail: ' || em || coalesce(E'\nJob title: ' || jb, '') || coalesce(E'\nCompany: ' || nullif(btrim(coalesce(p_company, '')), ''), '') || coalesce(E'\nPhone: ' || nullif(btrim(coalesce(p_phone, '')), ''), '') ||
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

