-- =====================================================================
-- 176 (Enterprise, 2026-12-02) — folders for Marketing social posts
-- Marketing › Social groups posts in folders (by type, campaign, theme… whatever
-- the team wants). A folder is just a name on the post (null = none); renaming a
-- folder renames it on its posts, removing one sets them back to null.
-- marketing-hub ignores it.
-- =====================================================================
alter table public.marketing_posts add column if not exists folder text;
create index if not exists marketing_posts_folder on public.marketing_posts (tenant_id, folder);
notify pgrst, 'reload schema';
