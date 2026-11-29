-- 168 (was 166 — renumbered: 166 and 167 are Enterprise's) · BASE 2026-11-29 · Billing: when the client says they'll pay (a later date than the due date, or a promise).
-- Additive only: a nullable date on invoices. Set / cleared in bulk from the Invoiced list.
alter table public.invoices add column if not exists expected_date date;
comment on column public.invoices.expected_date is 'When the client said they will pay (set in Billing; null = as due).';
