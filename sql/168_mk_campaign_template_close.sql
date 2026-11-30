-- =====================================================================
-- 168 · Marketing › e-mail campaigns: which template, and closing them (Enterprise, 2026-11-30)
--   · marketing_campaigns.template_id / template_name — the saved template (mk_templates) the e-mail was
--     started from; the name is kept too, so it still reads after the template is renamed or deleted
--   · marketing_campaigns.closed_at — a campaign closed by hand: it leaves the active lists, nothing more is
--     sent or tracked for it (its sends and figures stay). Reopening clears it.
-- Additive, safe to run more than once.
-- =====================================================================
begin;
alter table public.marketing_campaigns add column if not exists template_id uuid references public.mk_templates(id) on delete set null;
alter table public.marketing_campaigns add column if not exists template_name text;
alter table public.marketing_campaigns add column if not exists closed_at timestamptz;
-- campaigns sent before this: the template whose e-mail is exactly theirs (same subject and text)
update public.marketing_campaigns c set template_id = t.id, template_name = t.name
  from public.mk_templates t
 where c.template_id is null and t.tenant_id is not distinct from c.tenant_id
   and btrim(t.subject) = btrim(c.subject) and t.body_html = c.body_html;
-- …else the only template with the same subject
update public.marketing_campaigns c set template_id = t.id, template_name = t.name
  from public.mk_templates t
 where c.template_id is null and t.tenant_id is not distinct from c.tenant_id and btrim(t.subject) = btrim(c.subject)
   and (select count(*) from public.mk_templates t2 where t2.tenant_id is not distinct from c.tenant_id and btrim(t2.subject) = btrim(c.subject)) = 1;
notify pgrst, 'reload schema';
commit;
