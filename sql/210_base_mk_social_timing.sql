-- 210 (Base, 2026-12-13): Maya › Social — when to publish: by hand (days + hour, as before) or at the best time.
-- timing 'best': Maya picks the days and the hour per network from the reactions to the company's own published posts
-- (marketing_posts.results.<net>.stats, gathered by marketing-hub) or, until there are enough, from B2B benchmarks.
-- best = what she chose last: { days:[1..7], hours:{ linkedin: 9, … }, basis: 'yours'|'benchmarks', samples:{ net: n }, at }.
-- Additive only.
alter table public.mk_social_series add column if not exists timing text not null default 'manual';
alter table public.mk_social_series add column if not exists best jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'mk_social_series_timing_chk') then
    alter table public.mk_social_series add constraint mk_social_series_timing_chk check (timing in ('manual', 'best'));
  end if;
end $$;
comment on column public.mk_social_series.timing is 'manual = days + hour; best = Maya picks days and hour per network from reactions (or benchmarks)';
comment on column public.mk_social_series.best is 'Last best-time choice: days, hours per network, basis, samples, at';
