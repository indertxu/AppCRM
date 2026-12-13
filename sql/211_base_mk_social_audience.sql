-- 211 (Base, 2026-12-13): Maya › Social best time v2 — where the followers are, for the audience's time zone.
-- marketing-hub writes it once a day from Instagram's follower demographics (by country); ai-gateway falls back to the
-- countries of the company's CRM companies, then Europe/Madrid. Additive only.
alter table public.mk_social_series add column if not exists audience jsonb;
comment on column public.mk_social_series.audience is 'Where the followers are (marketing-hub, daily): { countries: { ES: n, ... }, source: instagram, at }';
