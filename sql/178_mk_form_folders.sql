-- =====================================================================
-- 178 (Enterprise, 2026-12-02) — folders for Marketing forms
-- Marketing › Forms groups forms in folders. A folder is just a name on the form
-- (null = none); renaming a folder renames it on its forms, removing one sets them
-- back to null. The public form page ignores it.
-- =====================================================================
alter table public.mk_forms add column if not exists folder text;
create index if not exists mk_forms_folder on public.mk_forms (tenant_id, folder);
notify pgrst, 'reload schema';
