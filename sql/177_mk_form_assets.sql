-- 177 · Marketing › Forms — pictures of a form (Enterprise, 2026-12-02)
-- A public storage bucket for what a form's page shows: the background picture, the header and footer pictures,
-- the logo. Paths: <tenant>/<form id>/<file>. Anyone can see them (the form page is public); only people of the
-- tenant can add, change or remove them. Additive; safe to run twice.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('form-assets', 'form-assets', true, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml', 'image/avif'])
on conflict (id) do nothing;

drop policy if exists form_assets_write on storage.objects;
create policy form_assets_write on storage.objects for insert to authenticated
  with check (bucket_id = 'form-assets' and (storage.foldername(name))[1] = (select current_tenant())::text);
drop policy if exists form_assets_update on storage.objects;
create policy form_assets_update on storage.objects for update to authenticated
  using (bucket_id = 'form-assets' and (storage.foldername(name))[1] = (select current_tenant())::text);
drop policy if exists form_assets_delete on storage.objects;
create policy form_assets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'form-assets' and (storage.foldername(name))[1] = (select current_tenant())::text);
drop policy if exists form_assets_read on storage.objects;
create policy form_assets_read on storage.objects for select to authenticated
  using (bucket_id = 'form-assets' and (storage.foldername(name))[1] = (select current_tenant())::text);
