-- 192 · Base · Maya › Find people: when a search runs by itself. Additive only.
--   run_hour  0–23, the hour of the day (in run_tz) it looks
--   run_days  ISO weekdays 1 (Mon) … 7 (Sun) for weekly searches (daily ones look every day)
--   run_tz    the time zone of the person who set it (the browser's), e.g. Europe/Madrid
-- The lusha function works out next_run_at from these after every run; the hourly job moves to two minutes past
-- the hour so "at 9:00" runs at 9:02.

alter table public.mk_prospect_plans
  add column if not exists run_hour smallint not null default 8,
  add column if not exists run_days smallint[] not null default '{1}',
  add column if not exists run_tz text not null default 'Europe/Madrid';

do $$ begin
  alter table public.mk_prospect_plans add constraint mk_prospect_plans_run_hour_ck check (run_hour between 0 and 23);
exception when duplicate_object then null; end $$;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'marketing-prospecting') then perform cron.unschedule('marketing-prospecting'); end if;
  perform cron.schedule('marketing-prospecting', '2 * * * *', 'select public.mk_prospect_due()');
end $$;

notify pgrst, 'reload schema';
