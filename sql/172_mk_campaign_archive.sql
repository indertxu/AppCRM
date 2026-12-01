-- =====================================================================
-- 172 (Enterprise, 2026-12-01) — archive marketing campaigns
-- Marketing › E-mail › Campaigns: "Archive" takes a campaign off the list
-- (its sends, opens and clicks stay); "Archived" shows them and "Restore"
-- brings one back. null = not archived. Nothing else changes.
-- =====================================================================
alter table public.marketing_campaigns add column if not exists archived_at timestamptz;
