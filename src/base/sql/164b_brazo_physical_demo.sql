-- =====================================================================
-- 164b · DEMO DATA · Brazo (Base test company, inder@brazo.com) sells
-- physical things too: 5 products, 2 warehouses, stock in/out, ~45 sales
-- (client_products + invoices) and their shipments with tracking timelines.
-- Run once, after 164. Only touches tenant Brazo. Idempotent guard: stops if
-- the products are already there. (Opening stock tuned so a few items sit at or under
-- their reorder level: Scan Station in Lisboa, Supplies Pack in both warehouses.)
-- =====================================================================
do $$
declare
  T uuid := '076c824d-a676-48d3-960c-043271617108';
  INDER uuid := '15dd4fd9-9909-4b5f-85d2-20fb49390622';
  PABLO uuid := 'f1c6b182-2ae2-4da9-ad87-84a60564dd97';
  ELENA uuid := '62f9a5f1-29d8-43ca-a4aa-4d58bf16a956';
  w_mad uuid; w_lis uuid;
  p_edge uuid; p_scan uuid; p_disp uuid; p_kit uuid; p_sup uuid;
  t_edge uuid; t_edge2 uuid; t_scan uuid; t_disp uuid; t_disp2 uuid; t_kit uuid; t_sup uuid;
  today date := date '2026-11-29';
  n int := 0; inv_n int; ship_n int := 0;
  c record; pr record;
  d date; qty int; ship_cost numeric; ship_chg numeric; carrier text; svc text; trk text;
  st text; shipped timestamptz; eta_d date; delivered timestamptz; wh uuid; whname text;
  cp_id uuid; inv_id uuid; sh_id uuid; net numeric; contact text; issue_txt text;
  firsts text[] := array['Ana','Luis','Marta','Jorge','Carmen','Diego','Lucía','Raúl','Beatriz','Andrés','Inés','Tomás','Paula','Sergio','Rita','João','Mariana','Rodrigo','Sofía','Alejandro'];
  lasts text[] := array['García','Martín','López','Sánchez','Romero','Navarro','Torres','Gil','Ruiz','Serrano','Costa','Ferreira','Silva','Mendoza','Ortiz','Herrera'];
  i int; pick numeric; is_sub boolean; reps int; r int; serials text[];
  ship_to jsonb; addr jsonb; city text; cc text;
begin
  if exists (select 1 from products where tenant_id = T and sku = 'BRZ-EDGE-01') then
    raise notice 'Brazo physical demo already there — nothing done'; return;
  end if;
  perform setseed(0.164);

  -- warehouses
  insert into warehouses (tenant_id, name, code, address, is_default) values
    (T, 'Madrid · Central', 'MAD', '{"street":"Calle de la Confianza","number":"12","details":"Polígono Los Olivos, nave 4","postalCode":"28906","city":"Getafe","country":"ES"}', true)
    returning id into w_mad;
  insert into warehouses (tenant_id, name, code, address) values
    (T, 'Lisboa · Hub', 'LIS', '{"street":"Rua do Centro Empresarial","number":"8","details":"Armazém B","postalCode":"2690-364","city":"Santa Iria de Azóia","country":"PT"}')
    returning id into w_lis;

  -- products (kind Physical, they ship)
  insert into products (tenant_id, name, kind, billing, billing_period, description, ships, sku, weight_kg, size_cm, reorder_level, lead_time_days, in_proposals)
    values (T, 'Brazo Edge Box', 'Physical', 'one_time', 'monthly', 'On-site connector appliance: a fanless mini-server, pre-configured, that syncs your ERP to Brazo without opening your firewall. Shipped ready to plug in.', true, 'BRZ-EDGE-01', 2.4, '22×18×6', 8, 21, true)
    returning id into p_edge;
  insert into products (tenant_id, name, kind, billing, billing_period, description, ships, sku, weight_kg, size_cm, reorder_level, lead_time_days, in_proposals)
    values (T, 'Brazo Scan Station', 'Physical', 'one_time', 'monthly', 'Desktop scanner for supplier invoices and receipts: what you scan lands straight in Brazo''s payables inbox.', true, 'BRZ-SCAN-02', 3.1, '32×20×18', 10, 14, true)
    returning id into p_scan;
  insert into products (tenant_id, name, kind, billing, billing_period, description, ships, sku, weight_kg, size_cm, reorder_level, lead_time_days, in_proposals)
    values (T, 'Brazo Board Display 55"', 'Physical', 'one_time', 'monthly', '55-inch boardroom screen with wall mount and the Brazo KPI player. Travels on a pallet; installation optional.', true, 'BRZ-DSP-55', 28, '135×85×15', 3, 30, true)
    returning id into p_disp;
  insert into products (tenant_id, name, kind, billing, billing_period, description, ships, sku, weight_kg, size_cm, reorder_level, lead_time_days, in_proposals)
    values (T, 'Brazo Welcome Kit', 'Physical', 'one_time', 'monthly', 'For a new finance team: printed month-end close playbook, USB key with the set-up files and branded notebooks.', true, 'BRZ-KIT-01', 1.2, '30×22×8', 25, 10, true)
    returning id into p_kit;
  insert into products (tenant_id, name, kind, billing, billing_period, description, ships, sku, weight_kg, size_cm, reorder_level, lead_time_days, in_proposals)
    values (T, 'Scan Supplies Pack', 'Physical', 'recurring', 'monthly', 'Cleaning sheets, roller kit and separator pads for the Scan Station. Subscription: a pack is sent every 3 months.', true, 'BRZ-SUP-03', 0.8, '25×18×5', 30, 7, true)
    returning id into p_sup;

  insert into product_tiers (tenant_id, product_id, name, price, sort) values (T, p_edge, 'Standard', 1890, 0) returning id into t_edge;
  insert into product_tiers (tenant_id, product_id, name, price, sort) values (T, p_edge, 'Redundant pair', 3490, 1) returning id into t_edge2;
  insert into product_tiers (tenant_id, product_id, name, price, sort) values (T, p_scan, 'Standard', 649, 0) returning id into t_scan;
  insert into product_tiers (tenant_id, product_id, name, price, sort) values (T, p_disp, 'Delivered', 2450, 0) returning id into t_disp;
  insert into product_tiers (tenant_id, product_id, name, price, sort) values (T, p_disp, 'Delivered + installed', 2950, 1) returning id into t_disp2;
  insert into product_tiers (tenant_id, product_id, name, price, sort) values (T, p_kit, 'Standard', 120, 0) returning id into t_kit;
  insert into product_tiers (tenant_id, product_id, name, price, sort) values (T, p_sup, 'Monthly', 39, 0) returning id into t_sup;

  -- stock in: opening receipts, restocks, a count adjustment
  insert into stock_moves (tenant_id, product_id, warehouse_id, quantity, reason, reference, unit_cost, at, note) values
    (T, p_edge, w_mad, 28, 'receipt', 'PO-2026-001 · Shenzhen Compute Ltd', 610, '2026-01-05 09:00+01', 'Opening stock'),
    (T, p_scan, w_mad, 50, 'receipt', 'PO-2026-002 · Iberscan S.L.', 290, '2026-01-05 09:00+01', 'Opening stock'),
    (T, p_disp, w_mad, 8, 'receipt', 'PO-2026-003 · Visiotec Europe', 1180, '2026-01-05 09:00+01', 'Opening stock'),
    (T, p_kit, w_mad, 60, 'receipt', 'PO-2026-004 · Gráficas Norte', 34, '2026-01-05 09:00+01', 'Opening stock'),
    (T, p_sup, w_mad, 40, 'receipt', 'PO-2026-005 · Iberscan S.L.', 11, '2026-01-05 09:00+01', 'Opening stock'),
    (T, p_edge, w_lis, 10, 'receipt', 'PO-2026-006 · Shenzhen Compute Ltd', 610, '2026-01-12 10:00+00', 'Opening stock (Portugal)'),
    (T, p_scan, w_lis, 14, 'receipt', 'PO-2026-007 · Iberscan S.L.', 290, '2026-01-12 10:00+00', 'Opening stock (Portugal)'),
    (T, p_kit, w_lis, 40, 'receipt', 'PO-2026-008 · Gráficas Norte', 34, '2026-01-12 10:00+00', 'Opening stock (Portugal)'),
    (T, p_sup, w_lis, 15, 'receipt', 'PO-2026-009 · Iberscan S.L.', 11, '2026-01-12 10:00+00', 'Opening stock (Portugal)'),
    (T, p_scan, w_mad, 20, 'receipt', 'PO-2026-015 · Iberscan S.L.', 285, '2026-06-15 11:00+02', 'Restock'),
    (T, p_disp, w_mad, 2, 'receipt', 'PO-2026-024 · Visiotec Europe', 1150, '2026-10-06 08:45+02', 'Restock'),
    (T, p_kit, w_mad, -3, 'adjustment', 'Count 2026-08', null, '2026-08-31 18:00+02', 'Stock count: 3 kits with water damage written off');

  -- sales over the year: one client, one product, a sale date; then invoice + shipment(s)
  select coalesce(max(substring(number from '\d+$')::int), 0) into inv_n from invoices where tenant_id = T and number like '2026-%';
  for i in 1..46 loop
    d := date '2026-01-14' + (floor(random() * 319))::int;
    if i > 40 then d := today - (i - 40); end if;                     -- the last few: this week (still moving)
    if i = 43 then d := today - 5; end if;                             -- the one stuck in exception
    select * into c from clients where tenant_id = T and status = 'active' order by random() limit 1;
    pick := random();
    if pick < 0.24 then select p_kit id, 'Brazo Welcome Kit' nm, t_kit tier, 120::numeric price, 1.2 kg into pr; qty := 1 + floor(random() * 6);
    elsif pick < 0.48 then select p_scan id, 'Brazo Scan Station' nm, t_scan tier, 649::numeric price, 3.1 kg into pr; qty := 1 + floor(random() * 4);
    elsif pick < 0.70 then
      if random() < 0.3 then select p_edge id, 'Brazo Edge Box · Redundant pair' nm, t_edge2 tier, 3490::numeric price, 4.8 kg into pr; qty := 1;
      else select p_edge id, 'Brazo Edge Box' nm, t_edge tier, 1890::numeric price, 2.4 kg into pr; qty := 1 + floor(random() * 2); end if;
    elsif pick < 0.82 then
      if random() < 0.5 then select p_disp id, 'Brazo Board Display 55" · Delivered + installed' nm, t_disp2 tier, 2950::numeric price, 28.0 kg into pr;
      else select p_disp id, 'Brazo Board Display 55"' nm, t_disp tier, 2450::numeric price, 28.0 kg into pr; end if;
      qty := 1 + (random() < 0.2)::int;
    else select p_sup id, 'Scan Supplies Pack' nm, t_sup tier, 39::numeric price, 0.8 kg into pr; qty := 1 + floor(random() * 2); end if;
    is_sub := pr.id = p_sup;
    addr := coalesce(c.address, '{}'::jsonb);
    city := coalesce(addr->>'city', 'Madrid'); cc := coalesce(addr->>'country', 'ES');
    contact := firsts[1 + floor(random() * array_length(firsts, 1))::int] || ' ' || lasts[1 + floor(random() * array_length(lasts, 1))::int];
    ship_to := jsonb_build_object('name', c.name, 'street', addr->>'street', 'number', addr->>'number', 'details', addr->>'details',
                                  'postalCode', addr->>'postalCode', 'city', city, 'country', cc);
    wh := case when cc = 'PT' and pr.id <> p_disp then w_lis else w_mad end;
    whname := case when wh = w_lis then 'Lisboa · Hub' else 'Madrid · Central' end;

    -- carrier, service, cost
    if pr.id = p_disp then carrier := 'DB Schenker'; svc := case when cc = 'ES' then 'Freight · pallet' else 'Freight · international pallet' end;
      ship_cost := case cc when 'ES' then 145 when 'PT' then 190 else 640 end * qty; ship_chg := case cc when 'ES' then 180 when 'PT' then 240 else 780 end * qty;
      trk := 'SCH' || lpad((floor(random() * 1e9))::bigint::text, 9, '0');
    elsif cc = 'MX' then carrier := 'DHL Express'; svc := 'Express Worldwide';
      ship_cost := 68 + 9 * qty * pr.kg; ship_chg := round(ship_cost * 1.25 / 5) * 5;
      trk := lpad((floor(random() * 1e10))::bigint::text, 10, '0');
    elsif cc = 'PT' then carrier := 'CTT Expresso'; svc := '48h';
      ship_cost := 7.9 + 1.1 * qty * pr.kg; ship_chg := case when is_sub then 0 else 15 end;
      trk := 'EA' || lpad((floor(random() * 1e9))::bigint::text, 9, '0') || 'PT';
    elsif random() < 0.55 then carrier := 'SEUR'; svc := '24h';
      ship_cost := 6.5 + 0.9 * qty * pr.kg; ship_chg := case when is_sub then 0 else 12 end;
      trk := lpad((floor(random() * 1e14))::bigint::text, 14, '0');
    else carrier := 'MRW'; svc := 'Urgente 19';
      ship_cost := 7.2 + 0.85 * qty * pr.kg; ship_chg := case when is_sub then 0 else 12 end;
      trk := lpad((floor(random() * 1e12))::bigint::text, 12, '0');
    end if;
    ship_cost := round(ship_cost, 2);

    -- the sale (contract line)
    n := n + 1;
    insert into client_products (tenant_id, client_id, product_id, signing_date, start_date, price, list_price, quantity, recurring, period, billing_cycle,
                                 status, notes, contract_ref, currency, payment_terms_days, one_time_fee, discount_mode, discount_value)
      values (T, c.id, pr.id, d, d + 3, pr.price, pr.price, qty, is_sub, case when is_sub then 'monthly' end, case when is_sub then 'monthly' end,
              'active', case when is_sub then 'Subscription · a pack every 3 months' else 'Physical · ships from ' || whname end,
              'BRZ-P-' || lpad(n::text, 3, '0'), 'EUR', 30, 0, 'none', 0)
      returning id into cp_id;

    -- shipments: one for a one-off; a subscription ships every 3 months from its start until today
    reps := case when is_sub then greatest(1, 1 + floor((today - d) / 91.0)::int) else 1 end;
    for r in 0..reps - 1 loop
      d := (select signing_date from client_products where id = cp_id) + r * 91;
      -- where is it now?
      if today - d > 9 then st := 'delivered';
      elsif today - d >= 6 then st := case when random() < 0.7 then 'delivered' else 'in_transit' end;
      elsif today - d >= 4 then st := (array['in_transit', 'out_for_delivery', 'delivered'])[1 + floor(random() * 3)::int];
      elsif today - d >= 2 then st := (array['picked', 'in_transit', 'ready'])[1 + floor(random() * 3)::int];
      else st := (array['draft', 'ready'])[1 + floor(random() * 2)::int]; end if;
      issue_txt := null;
      if i = 7 and r = 0 then st := 'returned'; issue_txt := 'Box arrived crushed; client refused it. Replacement sent (see next shipment).'; end if;
      if i = 43 and r = 0 then st := 'exception'; issue_txt := 'Recipient absent and no floor/office number on the label. Second attempt Monday — confirm the address with the client.'; end if;
      if i = 19 and r = 0 then st := 'delivered'; issue_txt := case when cc = 'MX' then 'Held at customs 2 days (missing commercial invoice); released after we sent it.' else 'Delivered 2 days late: the carrier''s van broke down; client informed.' end; end if;

      shipped := case when st in ('draft', 'ready', 'picked') then null
                      else (d + 1 + (random() < 0.3)::int)::timestamp + time '16:30' + (floor(random() * 90) || ' minutes')::interval end;
      eta_d := (coalesce(shipped::date, d + 2)) + case when cc = 'MX' then 4 when pr.id = p_disp then 3 when cc = 'PT' then 2 else 1 end;
      delivered := case when st = 'delivered' then (eta_d + (case when issue_txt is not null then 2 else (random() < 0.15)::int end))::timestamp + time '10:15' + (floor(random() * 300) || ' minutes')::interval end;
      if st = 'delivered' and delivered > now() then delivered := now() - interval '3 hours'; end if;

      ship_n := ship_n + 1;
      insert into shipments (tenant_id, number, client_id, client_product_id, warehouse_id, status, carrier, service, tracking_number, ship_to,
                             contact_name, contact_email, contact_phone, packages, weight_kg, shipping_cost, shipping_charged, planned_ship_date,
                             shipped_at, eta, delivered_at, signed_by, issue, notes, owner_id, created_at, updated_at)
        values (T, 'SHP-2026-' || lpad(ship_n::text, 4, '0'), c.id, cp_id, wh, st, carrier, svc, case when shipped is null then null else trk || case when r > 0 then r::text else '' end end,
                ship_to, contact, lower(split_part(contact, ' ', 1)) || '@' || regexp_replace(lower(translate(c.name, 'áéíóúÁÉÍÓÚñ', 'aeiouAEIOUn')), '[^a-z0-9]+', '', 'g') || '.com',
                case cc when 'PT' then '+351 21 ' when 'MX' then '+52 55 ' else '+34 9' end || lpad((floor(random() * 1e7))::bigint::text, 7, '0'),
                case when pr.id = p_disp then 1 else greatest(1, ceil(qty / 3.0)::int) end, round(qty * pr.kg + 0.4, 1), ship_cost, case when r > 0 then 0 else ship_chg end, d + 1,
                shipped, case when st in ('draft') then null else eta_d end, delivered, case when st = 'delivered' then contact end, issue_txt,
                case when pr.id = p_disp and pr.nm like '%installed%' then 'Installation booked with the client''s facilities team on delivery day.' end,
                (array[INDER, PABLO, ELENA])[1 + floor(random() * 3)::int], d::timestamp + time '09:00', coalesce(delivered, shipped, d::timestamp + time '12:00'))
        returning id into sh_id;

      serials := case when pr.id in (p_edge, p_scan, p_disp)
        then (select array_agg(case when pr.id = p_edge then 'EDG' when pr.id = p_scan then 'SCN' else 'DSP' end || '-26-' || lpad((1000 + ship_n * 7 + g)::text, 5, '0')) from generate_series(1, qty * case when pr.nm like '%pair%' then 2 else 1 end) g)
        else '{}' end;
      insert into shipment_lines (tenant_id, shipment_id, product_id, description, quantity, serial_numbers)
        values (T, sh_id, pr.id, pr.nm || case when r > 0 then ' · pack ' || (r + 1) else '' end, qty * case when pr.nm like '%pair%' then 2 else 1 end, serials);

      -- tracking timeline
      insert into shipment_events (tenant_id, shipment_id, at, status, location, note) values
        (T, sh_id, d::timestamp + time '09:00', 'draft', whname, 'Shipment created from sale ' || 'BRZ-P-' || lpad(n::text, 3, '0'));
      if st <> 'draft' then
        insert into shipment_events (tenant_id, shipment_id, at, status, location, note) values
          (T, sh_id, d::timestamp + time '13:20', 'ready', whname, 'Packed: ' || greatest(1, ceil(qty / 3.0)::int) || ' package(s)' || case when cardinality(serials) > 0 then ', serials scanned' else '' end);
      end if;
      if shipped is not null or st = 'picked' then
        insert into shipment_events (tenant_id, shipment_id, at, status, location, note) values
          (T, sh_id, coalesce(shipped, d::timestamp + time '17:00'), 'picked', whname, 'Collected by ' || carrier);
      end if;
      if shipped is not null then
        insert into shipment_events (tenant_id, shipment_id, at, status, location, note) values
          (T, sh_id, shipped + interval '5 hours', 'in_transit', case when cc = 'MX' then 'Madrid-Barajas (MAD) hub' when wh = w_lis then 'Lisboa sorting centre' else 'Madrid sorting centre' end, 'In transit');
        if cc = 'MX' then
          insert into shipment_events (tenant_id, shipment_id, at, status, location, note) values
            (T, sh_id, shipped + interval '30 hours', 'in_transit', 'Ciudad de México (MEX) hub', 'Arrived in destination country' || case when i = 19 then ' · held at customs: commercial invoice missing' else '' end);
        end if;
        if st in ('out_for_delivery', 'delivered', 'exception', 'returned') then
          insert into shipment_events (tenant_id, shipment_id, at, status, location, note) values
            (T, sh_id, coalesce(delivered, eta_d::timestamp + time '10:00') - interval '3 hours', 'out_for_delivery', city, 'Out for delivery');
        end if;
        if st = 'delivered' then
          insert into shipment_events (tenant_id, shipment_id, at, status, location, note) values
            (T, sh_id, delivered, 'delivered', city, 'Delivered · signed by ' || contact);
        elsif st = 'exception' then
          insert into shipment_events (tenant_id, shipment_id, at, status, location, note) values
            (T, sh_id, eta_d::timestamp + time '12:40', 'exception', city, 'Delivery failed: recipient absent, address incomplete');
        elsif st = 'returned' then
          insert into shipment_events (tenant_id, shipment_id, at, status, location, note) values
            (T, sh_id, eta_d::timestamp + time '11:05', 'exception', city, 'Refused by recipient: packaging damaged'),
            (T, sh_id, eta_d::timestamp + interval '3 days 15 hours', 'returned', whname, 'Back at the warehouse');
        end if;
      end if;

      -- stock out when it leaves (and back in when returned, then written off)
      if shipped is not null then
        insert into stock_moves (tenant_id, product_id, warehouse_id, quantity, reason, shipment_id, reference, at, note)
          values (T, pr.id, wh, -(qty * case when pr.nm like '%pair%' then 2 else 1 end), 'shipment', sh_id, 'SHP-2026-' || lpad(ship_n::text, 4, '0'), shipped, c.name);
        if st = 'returned' then
          insert into stock_moves (tenant_id, product_id, warehouse_id, quantity, reason, shipment_id, reference, at, note) values
            (T, pr.id, wh, qty, 'return', sh_id, 'SHP-2026-' || lpad(ship_n::text, 4, '0'), eta_d::timestamp + interval '3 days 15 hours', 'Returned: refused, box crushed'),
            (T, pr.id, wh, -qty, 'adjustment', null, 'RMA-2026-01', eta_d::timestamp + interval '4 days 10 hours', 'Written off: unit damaged in transit (claim filed with ' || carrier || ')');
        end if;
      end if;

      -- the replacement for the returned one
      if st = 'returned' then
        ship_n := ship_n + 1;
        insert into shipments (tenant_id, number, client_id, client_product_id, warehouse_id, status, carrier, service, tracking_number, ship_to, contact_name,
                               packages, weight_kg, shipping_cost, shipping_charged, planned_ship_date, shipped_at, eta, delivered_at, signed_by, notes, owner_id, created_at, updated_at)
          values (T, 'SHP-2026-' || lpad(ship_n::text, 4, '0'), c.id, cp_id, wh, 'delivered', carrier, svc, trk || 'R', ship_to, contact,
                  1, round(qty * pr.kg + 0.4, 1), ship_cost, 0, eta_d + 4, (eta_d + 4)::timestamp + time '16:45', eta_d + 5,
                  (eta_d + 5)::timestamp + time '11:30', contact, 'Replacement for the returned shipment — at our cost.', INDER, (eta_d + 4)::timestamp + time '09:00', (eta_d + 5)::timestamp + time '11:30')
          returning id into sh_id;
        insert into shipment_lines (tenant_id, shipment_id, product_id, description, quantity, serial_numbers)
          values (T, sh_id, pr.id, pr.nm || ' · replacement', qty, case when cardinality(serials) > 0 then array[(case when pr.id = p_edge then 'EDG' when pr.id = p_scan then 'SCN' else 'DSP' end) || '-26-R' || lpad(ship_n::text, 4, '0')] else '{}' end);
        insert into shipment_events (tenant_id, shipment_id, at, status, location, note) values
          (T, sh_id, (eta_d + 4)::timestamp + time '09:00', 'draft', whname, 'Replacement created'),
          (T, sh_id, (eta_d + 4)::timestamp + time '16:45', 'picked', whname, 'Collected by ' || carrier),
          (T, sh_id, (eta_d + 4)::timestamp + time '21:45', 'in_transit', 'Madrid sorting centre', 'In transit'),
          (T, sh_id, (eta_d + 5)::timestamp + time '08:30', 'out_for_delivery', city, 'Out for delivery'),
          (T, sh_id, (eta_d + 5)::timestamp + time '11:30', 'delivered', city, 'Delivered · signed by ' || contact);
        insert into stock_moves (tenant_id, product_id, warehouse_id, quantity, reason, shipment_id, reference, at, note)
          values (T, pr.id, wh, -qty, 'shipment', sh_id, 'SHP-2026-' || lpad(ship_n::text, 4, '0'), (eta_d + 4)::timestamp + time '16:45', c.name || ' (replacement)');
      end if;
    end loop;

    -- the invoice (one-offs: when it ships; subscriptions: the first month) — still a draft when it hasn't shipped
    d := (select signing_date from client_products where id = cp_id);
    inv_n := inv_n + 1;
    net := round(pr.price * qty + case when is_sub then 0 else ship_chg end, 2);
    insert into invoices (tenant_id, client_id, number, period, issue_date, due_date, sent_date, paid_date, status, net, amount, tax_rate, bill_to, source, notes, days)
      values (T, c.id, '2026-' || lpad(inv_n::text, 4, '0'), to_char(d, 'YYYY-MM'), d + 1, d + 1 + coalesce(c.payment_days, 30),
              case when today - d > 2 then d + 1 end,
              case when today - d > coalesce(c.payment_days, 30) + 5 and random() < 0.85 then d + 1 + coalesce(c.payment_days, 30) - floor(random() * 10)::int end,
              'draft', net, round(net * (1 + coalesce(c.tax_rate, 21) / 100.0), 2), coalesce(c.tax_rate, 21),
              jsonb_build_object('name', c.name, 'legal_name', c.legal_name, 'vat', c.vat_number,
                                 'address', concat_ws(', ', nullif(trim(concat_ws(' ', addr->>'street', addr->>'number')), ''), nullif(trim(concat_ws(' ', addr->>'postalCode', city)), ''), cc)),
              'manual', 'Bank transfer to ES12 3456 7890 1234 5678 9012 · Brazo S.L.', 0)
      returning id into inv_id;
    update invoices set status = case when paid_date is not null then 'paid' when sent_date is null then 'draft' else 'sent' end where id = inv_id;
    insert into invoice_lines (tenant_id, invoice_id, sort, description, quantity, unit, unit_price, product_id)
      values (T, inv_id, 0, pr.nm || case when is_sub then ' · monthly subscription' else '' end, qty, case when is_sub then 'month' else 'unit' end, pr.price, pr.id);
    if not is_sub and ship_chg > 0 then
      insert into invoice_lines (tenant_id, invoice_id, sort, description, quantity, unit, unit_price)
        values (T, inv_id, 1, 'Shipping · ' || carrier || ' ' || svc, 1, 'shipment', ship_chg);
    end if;
    update shipments set invoice_id = inv_id where client_product_id = cp_id and invoice_id is null;
  end loop;

  -- nothing happens in the future: clamp anything after now
  update shipment_events set at = now() - interval '25 minutes' where tenant_id = T and at > now();
  update shipments set shipped_at = now() - interval '2 hours' where tenant_id = T and shipped_at > now();
  update shipments set updated_at = now() - interval '20 minutes' where tenant_id = T and updated_at > now();
  update stock_moves set at = now() - interval '2 hours' where tenant_id = T and at > now();
end $$;
