-- =====================================================================
-- 167 · Customer success › sequences that start on set dates (Enterprise, 2026-11-29)
--   cs_sequences.start_mode may now be 'dates': every client it reaches gets it from e-mail 1 on each date in
--   audience.dates (["YYYY-MM-DD", …]); audience.dates_yearly (default true) repeats them every year (only the
--   month and day count). E-mails start at 07:00 UTC (about 08:00 in Spain).
--   All the scheduling is done here, in the database, so cs-engine needs no change:
--     · cs_next_date(audience, from)  the first set date at or after `from`
--     · trigger on cs_sequence_runs   a client joining a 'dates' sequence, or starting a new round of it (back to
--                                     the first step), waits for the next date — none left: done
--     · trigger on cs_sequences       the dates (or the mode) changed: clients waiting for their next round move
--   The editor saves a 'dates' sequence with repeat = true, so a round always comes back to the first step.
-- Additive (the check only widens), safe to run more than once.
-- =====================================================================
begin;

alter table public.cs_sequences drop constraint if exists cs_sequences_start_mode_check;
alter table public.cs_sequences add constraint cs_sequences_start_mode_check check (start_mode = any (array['now'::text, 'before_renewal'::text, 'dates'::text]));

create or replace function public.cs_next_date(p_aud jsonb, p_from timestamptz)
returns timestamptz language sql immutable as $$
  with d as (
    select (x)::date as dt from jsonb_array_elements_text(case when jsonb_typeof(p_aud->'dates') = 'array' then p_aud->'dates' else '[]'::jsonb end) x
    where x ~ '^\d{4}-\d{2}-\d{2}$'
  ), c as (
    select (make_date(y, extract(month from dt)::int, least(extract(day from dt)::int,
              extract(day from (make_date(y, extract(month from dt)::int, 1) + interval '1 month - 1 day'))::int)) + time '07:00') at time zone 'UTC' as at
    from d, lateral (select extract(year from p_from at time zone 'UTC')::int as y union all select extract(year from p_from at time zone 'UTC')::int + 1) yy
    where coalesce((p_aud->>'dates_yearly')::boolean, true)
    union all
    select (dt + time '07:00') at time zone 'UTC' from d where not coalesce((p_aud->>'dates_yearly')::boolean, true)
  )
  select min(at) from c where at >= p_from
$$;

create or replace function public.cs_runs_on_dates()
returns trigger language plpgsql security definer set search_path = public as $$
declare s record; nx timestamptz;
begin
  if new.status is distinct from 'active' or coalesce(new.node, new.step::text, '0') <> '0' or new.wait_until is not null then return new; end if;
  -- an update only counts when a new round starts (back at the first step, or active again)
  if tg_op = 'UPDATE' and coalesce(old.node, old.step::text, '0') = '0' and old.status = 'active' and old.cycle is not distinct from new.cycle then return new; end if;
  select start_mode, kind, audience into s from public.cs_sequences where id = new.sequence_id;
  if s.start_mode is distinct from 'dates' or s.kind = 'campaign' then return new; end if;
  nx := public.cs_next_date(s.audience, greatest(now() - interval '12 hours',
          case when tg_op = 'UPDATE' then coalesce(new.last_sent_at, old.last_sent_at) + interval '12 hours' else now() - interval '12 hours' end));
  if nx is null then new.status := 'done'; new.next_at := null; else new.next_at := nx; end if;
  return new;
end $$;
drop trigger if exists cs_runs_on_dates on public.cs_sequence_runs;
create trigger cs_runs_on_dates before insert or update on public.cs_sequence_runs for each row execute function public.cs_runs_on_dates();

create or replace function public.cs_seq_dates_moved()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.start_mode = 'dates' and coalesce(new.kind, 'sequence') <> 'campaign'
     and (old.start_mode is distinct from new.start_mode or old.audience->'dates' is distinct from new.audience->'dates'
          or old.audience->'dates_yearly' is distinct from new.audience->'dates_yearly') then
    update public.cs_sequence_runs r
       set next_at = public.cs_next_date(new.audience, greatest(now() - interval '12 hours', coalesce(r.last_sent_at + interval '12 hours', now() - interval '12 hours'))),
           status = case when public.cs_next_date(new.audience, greatest(now() - interval '12 hours', coalesce(r.last_sent_at + interval '12 hours', now() - interval '12 hours'))) is null then 'done' else r.status end
     where r.sequence_id = new.id and r.status = 'active' and coalesce(r.node, r.step::text, '0') = '0' and r.wait_until is null;
  end if;
  return new;
end $$;
drop trigger if exists cs_seq_dates_moved on public.cs_sequences;
create trigger cs_seq_dates_moved after update on public.cs_sequences for each row execute function public.cs_seq_dates_moved();

notify pgrst, 'reload schema';
commit;
