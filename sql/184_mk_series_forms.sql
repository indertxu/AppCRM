-- =====================================================================
-- 184 · Automatic series with a form (Enterprise, 2026-12-04)
--   An automatic series (182 + 183) can put a form in every e-mail it sends:
--     · mode "each": before each send the AI (ai-gateway rec_prepare) writes a NEW form for that e-mail,
--       publishes it (mk_forms, status live) and puts its block (title, first question, button) in it;
--     · mode "one": always the same form (published if it wasn't).
--   The link carries the person's e-mail (?e=) and the campaign (utm_campaign), so each answer lands on
--   the contact and says which send it came from; marketing_campaigns.form_id ties the campaign to its form.
--
--   mk_recurring.form = { on, mode: "each" | "one", form_id?, brief?, list_id?, accent?, origin }
--     brief:   what the form should ask (mode each); list_id: answers also join this list;
--     origin:  the app's public address the form links point to (set by the app).
--   mk_recurring.status also takes "ended" (183's functions end a series with it; 182's check refused it).
-- Additive only. Safe to run twice.
-- =====================================================================

alter table public.mk_recurring add column if not exists form jsonb not null default '{}'::jsonb;
alter table public.marketing_campaigns add column if not exists form_id uuid references public.mk_forms (id) on delete set null;
create index if not exists marketing_campaigns_form on public.marketing_campaigns (form_id) where form_id is not null;

alter table public.mk_recurring drop constraint if exists mk_recurring_status_check;
alter table public.mk_recurring add constraint mk_recurring_status_check check (status in ('draft', 'active', 'paused', 'done', 'ended'));

notify pgrst, 'reload schema';
