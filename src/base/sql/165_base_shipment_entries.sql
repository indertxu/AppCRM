-- =====================================================================
-- 165 · BASE · Shipments ⇄ the calendar
--   shipments.entry_id            the calendar entry (kind 'shipment') that logged
--                                 it as sent — saving / editing / deleting that entry
--                                 keeps its shipment in step.
--   shipments.delivered_entry_id  the calendar entry (kind 'shipment_delivered')
--                                 that marked it delivered — deleting that entry
--                                 puts the shipment back to "sent".
-- For now the app shows two phases: Sent (in_transit, out_for_delivery,
-- exception, …) and Delivered. Additive only.
-- =====================================================================
alter table public.shipments add column if not exists entry_id uuid references public.calendar_entries(id) on delete set null;
alter table public.shipments add column if not exists delivered_entry_id uuid references public.calendar_entries(id) on delete set null;
create index if not exists shipments_entry on public.shipments (entry_id);
create index if not exists shipments_delivered_entry on public.shipments (delivered_entry_id);
