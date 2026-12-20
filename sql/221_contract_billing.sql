-- =====================================================================
-- 221 · BASE · Recurring contracts bill themselves + renewals are recorded
-- (2026-12-19, Base chat)
--
-- 1. Billing › Automatic invoices › "Bill recurring contracts" (off by default):
--    every active recurring product a client signed (client_products) gets its fee
--    for each period that starts up to the cutoff, on the same invoice as the work
--    and shipments. The period follows billing_cycle, else period (month / quarter /
--    half-year / week / year). The amount is the contract year's price (breakdown
--    years[0] or price × qty − discount × periods a year, plus the yearly increase
--    or payment-terms increases) ÷ periods a year — the same maths as the client's ARR.
--    Only periods starting on/after contracts_from (the day it was switched on, by
--    default) — nothing from the past is billed. A contract an invoice opened skips
--    its first period (that invoice billed it).
--    base_contract_bills remembers every period billed (one row per contract and
--    period start): never twice. Deleting the invoice frees its periods again.
-- 2. client_product_renewals: each time a contract with auto_renew passes the end of
--    its term, a row (renewed_on = the old end, new_end). Daily job
--    "base-contract-renewals" (04:25); the first run fills in past renewals.
-- Additive only: new columns, new tables, new functions; base_bill_up_to is
-- replaced with the same behaviour plus the contract lines.
-- =====================================================================

alter table public.base_billing_settings
  add column if not exists bill_contracts boolean not null default false,
  add column if not exists contracts_from date;

create table if not exists public.base_contract_bills (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  client_product_id uuid not null references public.client_products(id) on delete cascade,
  period_from date not null,
  period_to date not null,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  amount numeric not null default 0,
  created_at timestamptz not null default now(),
  unique (client_product_id, period_from)
);
create index if not exists base_contract_bills_invoice on public.base_contract_bills(invoice_id);
create index if not exists base_contract_bills_tenant on public.base_contract_bills(tenant_id);
alter table public.base_contract_bills enable row level security;
drop policy if exists tenant_read on public.base_contract_bills;
create policy tenant_read on public.base_contract_bills for select using (tenant_id = (select current_tenant()));

create table if not exists public.client_product_renewals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  client_product_id uuid not null references public.client_products(id) on delete cascade,
  renewed_on date not null,
  new_end date not null,
  created_at timestamptz not null default now(),
  unique (client_product_id, renewed_on)
);
create index if not exists client_product_renewals_tenant on public.client_product_renewals(tenant_id);
alter table public.client_product_renewals enable row level security;
drop policy if exists tenant_read on public.client_product_renewals;
create policy tenant_read on public.client_product_renewals for select using (tenant_id = (select current_tenant()));

-- periods a year of a period / billing cycle (as perYear in ClientWorkspace)
create or replace function public.base_per_year(p text) returns int language sql immutable as $$
  select case when coalesce(p, '') ~* '(month|mes|mensual)' then 12
              when coalesce(p, '') ~* '(quarter|trim)' then 4
              when coalesce(p, '') ~* '(semi|half|semest)' then 2
              when coalesce(p, '') ~* '(week|seman)' then 52
              else 1 end
$$;

-- price × qty after the discount (as lineTotal in ClientWorkspace)
create or replace function public.base_line_total(l public.client_products) returns numeric language sql immutable as $$
  select case
    when l.discount_mode = 'percent' then coalesce(l.price, 0) * coalesce(nullif(l.quantity, 0), 1) * (1 - coalesce(l.discount_value, 0) / 100)
    when l.discount_mode = 'rate' then greatest(0, coalesce(l.price, 0) - coalesce(l.discount_value, 0)) * coalesce(nullif(l.quantity, 0), 1)
    when l.discount_mode in ('total', 'amount') then greatest(0, coalesce(l.price, 0) * coalesce(nullif(l.quantity, 0), 1) - coalesce(l.discount_value, 0))
    else coalesce(l.price, 0) * coalesce(nullif(l.quantity, 0), 1) end
$$;

-- what the client pays a year in contract year y (0 = the first): firstYearOf × increaseBy
create or replace function public.base_contract_year_amount(l public.client_products, y int) returns numeric
language plpgsql stable as $$
declare term numeric := coalesce(nullif(l.term_years, 0), 1); y0 numeric; base numeric; cnt int := 0; len numeric; k int;
        m numeric := 1; pct numeric := coalesce(l.annual_increase_pct, 0); inc jsonb;
begin
  begin y0 := (l.breakdown -> 'years' ->> 0)::numeric; exception when others then y0 := null; end;
  if y0 is not null and y0 > 0 and term >= 1 then base := y0;
  else base := base_line_total(l) * base_per_year(l.period); end if;
  begin cnt := coalesce(round((l.schedule ->> 'count')::numeric)::int, 0); exception when others then cnt := 0; end;
  if cnt > 1 then
    len := term / cnt;
    k := least(cnt - 1, floor(y / len + 1e-9)::int);
    inc := case when jsonb_typeof(l.schedule -> 'increases') = 'array' then l.schedule -> 'increases' else '[]'::jsonb end;
    for i in 0..k loop
      m := m * (1 + (case when jsonb_typeof(inc -> i) = 'number' then (inc ->> i)::numeric else 0 end) / 100);
    end loop;
  elsif cnt < 1 and pct <> 0 and term > 1 then
    m := power(1 + pct / 100, least(y, ceil(term - 1e-9)::int - 1));
  end if;
  return base * m;
end $$;

-- The contract periods due up to a cutoff that weren't billed yet (internal: takes any tenant).
-- p_force: also when "Bill recurring contracts" is off (for the preview); p_from overrides contracts_from.
create or replace function public.base_contract_periods(p_tenant uuid, p_cutoff date, p_from date default null, p_force boolean default false)
returns table(client_product_id uuid, client_id uuid, product_id uuid, name text, period_from date, period_to date, amount numeric, unit text, qty numeric)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_on boolean; v_cf date; r client_products; v_from date; anchor date; n int; mo int; hard_end date; k int; pf date; pt date; nx date; y int; amt numeric;
begin
  select b.bill_contracts, b.contracts_from into v_on, v_cf from base_billing_settings b where b.tenant_id = p_tenant;
  if not p_force and not coalesce(v_on, false) then return; end if;
  v_from := coalesce(p_from, v_cf, current_date);
  for r in select cp.* from client_products cp
           where cp.tenant_id = p_tenant and cp.recurring and cp.client_id is not null
             and (cp.status is null or cp.status ~* '(active|signed|live)')
             and coalesce(cp.start_date, cp.signing_date) is not null loop
    anchor := coalesce(r.start_date, r.signing_date);
    n := base_per_year(coalesce(nullif(r.billing_cycle, ''), r.period));
    mo := case n when 12 then 1 when 4 then 3 when 2 then 6 when 1 then 12 else 0 end;
    hard_end := r.ends_on;
    if not coalesce(r.auto_renew, false) and coalesce(r.term_years, 0) > 0 then
      hard_end := least(coalesce(hard_end, 'infinity'::date), (anchor + make_interval(months => round(r.term_years * 12)::int))::date);
    end if;
    k := 0;
    loop
      pf := case when n = 52 then anchor + 7 * k else (anchor + make_interval(months => mo * k))::date end;
      exit when pf > p_cutoff or k > 1200 or (hard_end is not null and pf >= hard_end);
      nx := case when n = 52 then anchor + 7 * (k + 1) else (anchor + make_interval(months => mo * (k + 1)))::date end;
      pt := nx - 1;
      if pf >= v_from and not (k = 0 and r.source_invoice_id is not null)
         and not exists (select 1 from base_contract_bills b where b.client_product_id = r.id and b.period_from = pf) then
        y := case when n = 52 then floor((pf - anchor) / 365.25)::int else floor(mo * k / 12.0)::int end;
        amt := base_contract_year_amount(r, y) / n;
        if hard_end is not null and nx > hard_end then          -- the last period is cut short by the contract's end
          amt := amt * (hard_end - pf)::numeric / greatest(1, nx - pf);
          pt := hard_end - 1;
        end if;
        client_product_id := r.id; client_id := r.client_id; product_id := r.product_id;
        name := coalesce((select p.name from products p where p.id = r.product_id), 'Contract')
                || case when coalesce(r.quantity, 1) <> 1 then ' × ' || trim(to_char(r.quantity, 'FM999999990.##')) else '' end;
        period_from := pf; period_to := pt;
        unit := case when n = 1 then 'year' when mo > 0 then 'month' else 'unit' end;
        qty := case when n = 1 or mo = 0 then 1 else mo end;
        amount := round(round(amt / qty, 2) * qty, 2);
        return next;
      end if;
      k := k + 1;
    end loop;
  end loop;
end $$;
revoke execute on function public.base_contract_periods(uuid, date, date, boolean) from public, anon, authenticated;

-- For Billing › Automatic invoices: what a cutoff would bill from the contracts (the caller's company).
create or replace function public.base_contracts_due(p_cutoff date, p_from date default null)
returns table(client_product_id uuid, client_id uuid, product_id uuid, name text, period_from date, period_to date, amount numeric, unit text, qty numeric)
language plpgsql stable security definer set search_path to 'public' as $$
declare t uuid := current_tenant();
begin
  if t is null then raise exception 'Not signed in'; end if;
  return query select * from base_contract_periods(t, p_cutoff, p_from, true);
end $$;
revoke execute on function public.base_contracts_due(date, date) from public, anon;
grant execute on function public.base_contracts_due(date, date) to authenticated;

-- The cutoff run (104 / 143): the same as before, plus each client's contract periods due.
create or replace function public.base_bill_up_to(p_tenant uuid, p_cutoff date, p_send boolean, p_user uuid, p_auto boolean)
 returns table(n_invoices integer, total_net numeric)
 language plpgsql security definer set search_path to 'public'
as $function$
declare
  c record; ln record; inv uuid; yr int := extract(year from current_date)::int; num int; n int := 0; tot numeric := 0;
  svc_h numeric; svc_d numeric; rate numeric; s int; v_net numeric; v_tax numeric; has_w boolean; has_c boolean;
begin
  select price into svc_h from services where tenant_id = p_tenant and billing = 'hourly' and price > 0 and active is not false order by name limit 1;
  select price into svc_d from services where tenant_id = p_tenant and billing = 'daily' and price > 0 and active is not false order by name limit 1;
  select coalesce(max((regexp_match(number, '^\d{4}-(\d+)$'))[1]::int), 0) into num
    from invoices where tenant_id = p_tenant and project_id is null and number like yr || '-%';

  drop table if exists pg_temp._base_cdue;
  create temp table _base_cdue on commit drop as select * from base_contract_periods(p_tenant, p_cutoff);

  for c in
    select cl.id, cl.name, cl.price_per_day, cl.taxed, cl.tax_rate, cl.payment_days, cl.company_id,
           co.legal_name, co.vat_number, co.email, co.street, co.addr_number, co.postal_code, co.city, co.country
    from clients cl left join companies co on co.id = cl.company_id
    where cl.tenant_id = p_tenant and (exists (
      select 1 from calendar_entries e where e.client_id = cl.id and e.invoice_id is null and e.kind in ('client_work', 'shipment')
        and e.entry_date <= p_cutoff and e.status <> 'cancelled')
      or exists (select 1 from _base_cdue d where d.client_id = cl.id))
    order by cl.name
  loop
    rate := case when coalesce(c.price_per_day, 0) > 0 then round(c.price_per_day / 8, 2) else coalesce(svc_h, round(svc_d / 8, 2), 0) end;
    v_tax := case when c.taxed is false then 0 else coalesce(c.tax_rate, 21) end;
    has_w := exists (select 1 from calendar_entries e where e.client_id = c.id and e.invoice_id is null and e.kind in ('client_work', 'shipment')
        and e.entry_date <= p_cutoff and e.status <> 'cancelled');
    has_c := exists (select 1 from _base_cdue d where d.client_id = c.id);
    num := num + 1;
    insert into invoices (tenant_id, number, client_id, company_id, period, status, issue_date, due_date, sent_date, net, amount, days, tax_rate, bill_to, notes, source)
    values (p_tenant, yr || '-' || lpad(num::text, 4, '0'), c.id, c.company_id, to_char(p_cutoff, 'YYYY-MM'),
      case when p_send then 'sent' else 'draft' end, current_date, current_date + coalesce(nullif(c.payment_days, 0), 30),
      case when p_send then current_date end, 0, 0, 0, v_tax,
      jsonb_build_object('name', c.name, 'legal_name', coalesce(c.legal_name, c.name), 'vat', coalesce(c.vat_number, ''), 'email', coalesce(c.email, ''),
        'address', concat_ws(', ', nullif(concat_ws(' ', c.street, c.addr_number), ''), nullif(concat_ws(' ', c.postal_code, c.city), ''), c.country)),
      case when has_w and has_c then 'Work, shipments and recurring fees up to '
           when has_c then 'Recurring fees up to ' else 'Work and shipments up to ' end || to_char(p_cutoff, 'FMDD Month YYYY'), 'auto')
    returning id into inv;

    s := 0;
    for ln in
      select e.user_id, sum(e.billable) h, min(e.entry_date) a, max(e.entry_date) b,
             coalesce(nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username, 'Team') who
      from calendar_entries e left join profiles p on p.id = e.user_id
      where e.client_id = c.id and e.invoice_id is null and e.kind = 'client_work' and e.entry_date <= p_cutoff and e.status <> 'cancelled'
      group by e.user_id, p.first_name, p.last_name, p.username order by 5
    loop
      insert into invoice_lines (tenant_id, invoice_id, sort, description, quantity, unit, unit_price, user_id)
      values (p_tenant, inv, s, 'Work · ' || ln.who || ' (' || to_char(ln.a, 'FMDD Mon') ||
        case when ln.a = ln.b then '' else ' – ' || to_char(ln.b, 'FMDD Mon') end || ')', round(ln.h, 2), 'h', rate, ln.user_id);
      s := s + 1;
    end loop;
    for ln in
      select e.*, pr.name pname,
        (select t.price from product_tiers t where t.product_id = e.product_id order by t.sort limit 1) tprice
      from calendar_entries e left join products pr on pr.id = e.product_id
      where e.client_id = c.id and e.invoice_id is null and e.kind = 'shipment' and e.entry_date <= p_cutoff and e.status <> 'cancelled'
      order by e.entry_date
    loop
      insert into invoice_lines (tenant_id, invoice_id, sort, description, quantity, unit, unit_price, product_id)
      values (p_tenant, inv, s, coalesce(ln.pname, ln.name, 'Shipment') || ' · shipped ' || to_char(ln.entry_date, 'FMDD Mon'),
        coalesce(ln.quantity, 1), 'unit', coalesce(ln.unit_price, ln.tprice, 0), ln.product_id);
      s := s + 1;
    end loop;
    -- 221: the contract periods due (one line each), remembered so they're never billed twice
    for ln in select * from _base_cdue d where d.client_id = c.id order by d.name, d.period_from loop
      insert into invoice_lines (tenant_id, invoice_id, sort, description, quantity, unit, unit_price, product_id)
      values (p_tenant, inv, s, ln.name || ' · ' || to_char(ln.period_from, 'FMDD Mon YYYY') || ' – ' || to_char(ln.period_to, 'FMDD Mon YYYY'),
        ln.qty, ln.unit, round(ln.amount / ln.qty, 2), ln.product_id);
      insert into base_contract_bills (tenant_id, client_product_id, period_from, period_to, invoice_id, amount)
      values (p_tenant, ln.client_product_id, ln.period_from, ln.period_to, inv, ln.amount)
      on conflict (client_product_id, period_from) do nothing;
      s := s + 1;
    end loop;

    update calendar_entries set invoice_id = inv
    where client_id = c.id and invoice_id is null and kind in ('client_work', 'shipment') and entry_date <= p_cutoff and status <> 'cancelled';

    select coalesce(sum(round(quantity * unit_price, 2)), 0) into v_net from invoice_lines where invoice_id = inv;
    update invoices set net = v_net, amount = round(v_net * (1 + v_tax / 100), 2) where id = inv;
    n := n + 1; tot := tot + v_net;
  end loop;

  insert into base_billing_runs (tenant_id, cutoff, auto, invoices, net, created_by) values (p_tenant, p_cutoff, p_auto, n, tot, p_user);
  return query select n, tot;
end $function$;

-- Renewals: every auto-renewing contract whose term ended gets a row per renewal (past ones too, the first time).
create or replace function public.base_contract_renewals_tick() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare r client_products; anchor date; endd date; stepm int; g int; n int := 0;
begin
  for r in select * from client_products cp
           where cp.auto_renew and coalesce(cp.term_years, 0) > 0 and coalesce(cp.start_date, cp.signing_date) is not null
             and (cp.status is null or cp.status ~* '(active|signed|live)') loop
    anchor := coalesce(r.start_date, r.signing_date);
    endd := (anchor + make_interval(months => round(r.term_years * 12)::int))::date;
    stepm := greatest(1, round(coalesce(nullif(r.renew_years, 0), r.term_years) * 12)::int);
    g := 0;
    while endd <= current_date and g < 50 and (r.ends_on is null or endd < r.ends_on) loop
      insert into client_product_renewals (tenant_id, client_product_id, renewed_on, new_end)
      values (r.tenant_id, r.id, endd, (endd + make_interval(months => stepm))::date)
      on conflict (client_product_id, renewed_on) do nothing;
      if found then n := n + 1; end if;
      endd := (endd + make_interval(months => stepm))::date; g := g + 1;
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function public.base_contract_renewals_tick() from public, anon, authenticated;

select cron.schedule('base-contract-renewals', '25 4 * * *', 'select public.base_contract_renewals_tick()');
