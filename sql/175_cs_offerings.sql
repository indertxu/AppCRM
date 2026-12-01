-- =====================================================================
-- 175 · Customer success › Accounts › Products (Enterprise, 2026-12-02)
--   · cs_offerings          what we offer clients (Consolidation, Data warehouse, Financial reporting,
--                           Power BI reporting… or anything custom): a name, a colour, the order, and
--                           optionally the catalog products that mean a client has it (product_ids)
--   · cs_client_offerings   one tick per client × offering: has = true (they have it) / false (they don't).
--                           No row = not marked: it counts as "has" when one of the offering's catalog
--                           products is on an active product line of the client (client_products).
--   Campaigns / sequences / saved audiences filter on it: audience.offers = [{ id, has }] (all must hold);
--   the cs-engine applies the same rule.
-- Additive, safe to run more than once.
-- =====================================================================
begin;

create table if not exists public.cs_offerings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  name text not null,
  product_ids uuid[] not null default '{}',
  color text,
  sort integer not null default 0,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists cs_offerings_tenant on public.cs_offerings (tenant_id, sort);

create table if not exists public.cs_client_offerings (
  tenant_id uuid,
  client_id uuid not null references public.clients(id) on delete cascade,
  offering_id uuid not null references public.cs_offerings(id) on delete cascade,
  has boolean not null,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (client_id, offering_id)
);
create index if not exists cs_client_offerings_tenant on public.cs_client_offerings (tenant_id);
create index if not exists cs_client_offerings_offering on public.cs_client_offerings (offering_id);

do $$ begin
  if to_regprocedure('public.set_tenant_id()') is not null then
    drop trigger if exists trg_set_tenant on public.cs_offerings;
    create trigger trg_set_tenant before insert on public.cs_offerings for each row execute function set_tenant_id();
    drop trigger if exists trg_set_tenant on public.cs_client_offerings;
    create trigger trg_set_tenant before insert on public.cs_client_offerings for each row execute function set_tenant_id();
  end if;
end $$;

alter table public.cs_offerings enable row level security;
drop policy if exists tenant_all on public.cs_offerings;
create policy tenant_all on public.cs_offerings for all to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id is null or tenant_id = public.current_tenant());
grant select, insert, update, delete on public.cs_offerings to authenticated;

alter table public.cs_client_offerings enable row level security;
drop policy if exists tenant_all on public.cs_client_offerings;
create policy tenant_all on public.cs_client_offerings for all to authenticated
  using (tenant_id = public.current_tenant()) with check (tenant_id is null or tenant_id = public.current_tenant());
grant select, insert, update, delete on public.cs_client_offerings to authenticated;

notify pgrst, 'reload schema';
commit;
