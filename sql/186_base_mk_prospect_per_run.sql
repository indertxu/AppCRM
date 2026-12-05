-- =====================================================================
-- 186 (Base, 2026-12-05) · Maya › Find people: "people per run" from 1 to 2,000 (was 25–1,000, SQL 185).
-- Only widens the check. Applied to eloadnqjcrvdnvdcoqap on 2026-12-05.
-- The lusha function (prospect_run) clamps to the same range and asks Lusha for small pages when the run is small.
-- =====================================================================
alter table public.mk_prospect_plans drop constraint if exists mk_prospect_plans_per_run_check;
alter table public.mk_prospect_plans add constraint mk_prospect_plans_per_run_check check (per_run between 1 and 2000);
