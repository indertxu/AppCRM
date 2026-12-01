-- =====================================================================
-- 171 (Enterprise, 2026-12-01) — folders for Marketing lists
-- Marketing › Audiences groups the side list in folders. A folder is just a
-- name on the list (null = no folder); renaming a folder renames it on its
-- lists, removing a folder sets them back to null. Nothing else changes.
-- =====================================================================
alter table public.marketing_lists add column if not exists folder text;
create index if not exists marketing_lists_folder_idx on public.marketing_lists (tenant_id, folder);
