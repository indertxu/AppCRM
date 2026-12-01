-- =====================================================================
-- 173 (Enterprise, 2026-12-01) — folders for Marketing workflows
-- Marketing › E-mail › Workflows groups the list in folders. A folder is just a
-- name on the workflow (null = none); renaming a folder renames it on its
-- workflows, removing one sets them back to null. marketing-hub ignores it.
-- =====================================================================
alter table public.mk_workflows add column if not exists folder text;
