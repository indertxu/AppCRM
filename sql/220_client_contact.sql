-- 220 · A client can be a person: the contact it is (or its main contact when it is also a company).
-- Additive: a nullable column + index. The app works without it (it just doesn't store the link).
alter table public.clients add column if not exists contact_id uuid references public.contacts(id) on delete set null;
create index if not exists clients_contact_id_idx on public.clients(contact_id);
