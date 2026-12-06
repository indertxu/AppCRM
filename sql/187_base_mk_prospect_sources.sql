-- =====================================================================
-- 187 (Base, 2026-12-06) · Maya › Find people: where Maya looks (several data sources).
-- Applied to eloadnqjcrvdnvdcoqap on 2026-12-06. Additive: one column and wider checks.
--   mk_prospect_plans.sources   which sources a search uses: lusha · apollo · hunter (people) · web · wikidata · gleif (companies)
--   connected_accounts.provider += apollo, hunter   (an API key per company, like Lusha — the lusha function stores and uses them)
--   mk_prospect_accounts.source += apollo, hunter, gleif, wikidata
-- mk_prospects.source has no check (it was always 'lusha'): now also 'apollo' / 'hunter'.
-- =====================================================================
alter table public.mk_prospect_plans add column if not exists sources text[] not null default '{lusha,web}';
alter table public.connected_accounts drop constraint if exists connected_accounts_provider_check;
alter table public.connected_accounts add constraint connected_accounts_provider_check
  check (provider = any (array['google','microsoft','meta','linkedin','mailrelay','smtp','lusha','apollo','hunter']));
alter table public.mk_prospect_accounts drop constraint if exists mk_prospect_accounts_source_check;
alter table public.mk_prospect_accounts add constraint mk_prospect_accounts_source_check
  check (source = any (array['web','manual','lusha','apollo','hunter','gleif','wikidata']));
