-- 170 · Lusha (contact & company enrichment) as a connected account: an API key, kept on the server
-- (connected_account_tokens, read only by the edge function "lusha"). One key per company (tenant):
-- anyone in it can enrich a contact or a company; the key never comes back to the browser.
-- Additive: the provider list gains 'lusha'.
alter table public.connected_accounts drop constraint if exists connected_accounts_provider_check;
alter table public.connected_accounts add constraint connected_accounts_provider_check
  check (provider = any (array['google', 'microsoft', 'meta', 'linkedin', 'mailrelay', 'smtp', 'lusha']));
