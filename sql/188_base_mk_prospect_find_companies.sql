-- 188 (Base): Find people — "find companies that fit first" (additive, applied in Supabase 2026-12-06).
-- When on, every search first adds companies that fit (Maya on the web + the picked company sources: Wikidata, GLEIF, Hunter Discover)
-- and then looks for their people, in one go (edge function "lusha" runPlan; scheduled searches ask the "ai-gateway" server job for the web part).
alter table public.mk_prospect_plans add column if not exists find_companies boolean not null default true;
comment on column public.mk_prospect_plans.find_companies is 'Before each search Maya adds companies that fit (web + the picked company sources), then looks for their people (SQL 188).';
