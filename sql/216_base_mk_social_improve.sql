-- 216 · BASE · Maya › Social: Auto improve (2026-12-15)
--   With it on, before writing a series' next posts Maya researches (web search, ai-gateway pilotResearch): what is
--   happening now in the company's market, what works for others posting on these subjects, and what her own measured
--   posts of the series teach. The topics stay the general direction; the research picks timely subjects within it.
--   What she found last is kept on the series (research) for the app to show. A series with it on is planned only for
--   the next two days, so the research is fresh for every post.
-- Additive: two columns.

alter table public.mk_social_series add column if not exists auto_improve boolean not null default false;
alter table public.mk_social_series add column if not exists research jsonb;
