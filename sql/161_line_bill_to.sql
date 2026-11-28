-- 161 · Who each deal line is invoiced to (handoff "Bill to"): the client by default, or another company.
-- A line can now be billed to a different entity than the client it belongs to (a group's holding, a partner…):
-- its legal name, VAT, address and the contact the invoice goes to are kept on the line.
-- Shape: { company_id, name, legal_name, vat, address, contact_name, contact_email } — null = the client itself.
-- Additive only (both apps keep working without reading it).
alter table public.client_products add column if not exists bill_to jsonb;
alter table public.tracking_potential_services add column if not exists bill_to jsonb;
comment on column public.client_products.bill_to is 'Invoiced to another company than the client (161): {company_id,name,legal_name,vat,address,contact_name,contact_email}; null = the client.';
comment on column public.tracking_potential_services.bill_to is 'Invoiced to another company than the client (161): {company_id,name,legal_name,vat,address,contact_name,contact_email}; null = the client.';
