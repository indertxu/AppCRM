-- =====================================================================
-- 165b · DEMO DATA · Brazo: shipments and deliveries in the Calendar, so
-- Billing › Logged › Products and the client › Tracking tab have examples.
--   1. every demo shipment (164b) gets its calendar "Shipment" entry (by its
--      owner, the day it left, product × quantity × price, and its invoice);
--   2. deliveries since 1 Sep get a calendar "Delivered" entry;
--   3. this week: 6 new shipments logged and not invoiced yet (2 still on the
--      way), so "Not invoiced yet" / To invoice have something;
--   4. ~60% of the product invoices are marked as made automatically.
-- Run once, after 164b and 165. Only tenant Brazo. Guarded.
-- =====================================================================
do $$
declare
  T uuid := '076c824d-a676-48d3-960c-043271617108';
  s record; eid uuid; d date; m int; nm text; n int; w uuid; wname text; sid uuid; cl record; pr record; i int;
  people uuid[] := array['15dd4fd9-9909-4b5f-85d2-20fb49390622','f1c6b182-2ae2-4da9-ad87-84a60564dd97','62f9a5f1-29d8-43ca-a4aa-4d58bf16a956','157db2ee-dfac-424d-8b55-1081516d3ec4','93a01403-6aee-4c11-a78c-f95798b3b763','306f7ee8-00d8-43df-9ac5-049912da1233']::uuid[];
  nomail jsonb := '{"team": false, "guests": false, "emails": [], "sync": {"outlook": false, "google": false}, "video": null}';
begin
  if exists (select 1 from calendar_entries where tenant_id = T and kind = 'shipment_delivered') then
    raise notice 'already there'; return;
  end if;
  perform setseed(0.1655);
  select id, name into w, wname from warehouses where tenant_id = T and is_default limit 1;

  -- 1 · a calendar "Shipment" for every demo shipment that has none
  for s in
    select sh.*, l.product_id lp, l.quantity lq, p.name pname, coalesce(cp.price, pt.price, 0) unit
    from shipments sh
    join lateral (select * from shipment_lines x where x.shipment_id = sh.id order by sort limit 1) l on true
    left join products p on p.id = l.product_id
    left join client_products cp on cp.id = sh.client_product_id
    left join lateral (select price from product_tiers t where t.product_id = l.product_id order by sort limit 1) pt on true
    where sh.tenant_id = T and sh.entry_id is null and sh.status <> 'cancelled'
  loop
    d := (coalesce(s.shipped_at, s.created_at) at time zone 'Europe/Madrid')::date;
    m := least(22 * 60, greatest(8 * 60, (extract(hour from coalesce(s.shipped_at, s.created_at) at time zone 'Europe/Madrid') * 60 + extract(minute from coalesce(s.shipped_at, s.created_at) at time zone 'Europe/Madrid'))::int / 15 * 15));
    nm := trim_scale(s.lq)::text || ' × ' || coalesce(s.pname, 'Product');
    insert into calendar_entries (tenant_id, user_id, date_key, entry_date, start_min, end_min, billable, client_id, notes, kind, name, title,
                                  product_id, quantity, unit_price, status, invoice_id, billing_line, invite_mail)
      values (T, coalesce(s.owner_id, people[1]), extract(year from d)::int || '-' || (extract(month from d)::int - 1) || '-' || extract(day from d)::int, d, m, m + 15, 0,
              s.client_id, concat_ws(' · ', s.carrier, s.tracking_number), 'shipment', nm, nm, s.lp, s.lq, s.unit, 'confirmed', s.invoice_id, 'consultor', nomail)
      returning id into eid;
    update shipments set entry_id = eid where id = s.id;
  end loop;

  -- 2 · "Delivered" entries for what arrived since 1 Sep
  for s in
    select sh.*, l.quantity lq, p.name pname from shipments sh
    join lateral (select * from shipment_lines x where x.shipment_id = sh.id order by sort limit 1) l on true
    left join products p on p.id = l.product_id
    where sh.tenant_id = T and sh.status = 'delivered' and sh.delivered_at >= '2026-09-01' and sh.delivered_entry_id is null
  loop
    d := (s.delivered_at at time zone 'Europe/Madrid')::date;
    m := least(22 * 60, greatest(8 * 60, (extract(hour from s.delivered_at at time zone 'Europe/Madrid') * 60 + extract(minute from s.delivered_at at time zone 'Europe/Madrid'))::int / 15 * 15));
    nm := 'Delivered · ' || trim_scale(s.lq)::text || ' × ' || coalesce(s.pname, 'Product');
    insert into calendar_entries (tenant_id, user_id, date_key, entry_date, start_min, end_min, billable, client_id, notes, kind, name, title, status, billing_line, invite_mail)
      values (T, coalesce(s.owner_id, people[1]), extract(year from d)::int || '-' || (extract(month from d)::int - 1) || '-' || extract(day from d)::int, d, m, m + 15, 0,
              s.client_id, case when s.signed_by is not null then 'Received by ' || s.signed_by end, 'shipment_delivered', nm, nm, 'confirmed', 'consultor', nomail)
      returning id into eid;
    update shipments set delivered_entry_id = eid where id = s.id;
  end loop;

  -- 3 · this week: logged in the calendar, not invoiced yet
  select coalesce(max(substring(number from '\d+$')::int), 0) into n from shipments where tenant_id = T;
  for i in 1..6 loop
    select * into cl from clients where tenant_id = T and status = 'active' and (address->>'country') = 'ES' order by random() limit 1;
    select p.id, p.name, (select price from product_tiers t where t.product_id = p.id order by sort limit 1) price, p.weight_kg
      into pr from products p where p.tenant_id = T and p.ships and p.billing = 'one_time' order by random() limit 1;
    d := date '2026-11-23' + i - 1 + (i > 5)::int;                     -- 23 … 28 Nov
    m := (9 + (i % 4) * 2) * 60 + (case when i % 2 = 0 then 30 else 0 end);
    nm := (1 + (i % 3))::text || ' × ' || pr.name;
    insert into calendar_entries (tenant_id, user_id, date_key, entry_date, start_min, end_min, billable, client_id, notes, kind, name, title,
                                  product_id, quantity, unit_price, status, billing_line, invite_mail)
      values (T, people[1 + (i % array_length(people, 1))], '2026-10-' || extract(day from d)::int, d, m, m + 15, 0, cl.id,
              case when i % 2 = 0 then 'SEUR · ' else 'MRW · ' end || lpad((floor(random() * 1e12))::bigint::text, 12, '0'),
              'shipment', nm, nm, pr.id, 1 + (i % 3), pr.price, 'confirmed', 'consultor', nomail)
      returning id into eid;
    n := n + 1;
    insert into shipments (tenant_id, number, client_id, warehouse_id, status, carrier, service, tracking_number, ship_to, contact_name, packages, weight_kg,
                           shipping_cost, planned_ship_date, shipped_at, eta, delivered_at, signed_by, owner_id, entry_id, created_at, updated_at)
      values (T, 'SHP-2026-' || lpad(n::text, 4, '0'), cl.id, w, case when i >= 5 then 'in_transit' else 'delivered' end,
              case when i % 2 = 0 then 'SEUR' else 'MRW' end, case when i % 2 = 0 then '24h' else 'Urgente 19' end,
              (select split_part(notes, ' · ', 2) from calendar_entries where id = eid),
              jsonb_build_object('name', cl.name, 'street', cl.address->>'street', 'number', cl.address->>'number', 'postalCode', cl.address->>'postalCode', 'city', cl.address->>'city', 'country', 'ES'),
              null, 1, round((1 + (i % 3)) * coalesce(pr.weight_kg, 1) + 0.4, 1), 9.5, d,
              (d::timestamp + make_interval(mins => m)) at time zone 'Europe/Madrid', d + 1,
              case when i < 5 then ((d + 1)::timestamp + time '11:20') at time zone 'Europe/Madrid' end,
              null, people[1 + (i % array_length(people, 1))], eid,
              (d::timestamp + make_interval(mins => m)) at time zone 'Europe/Madrid', now())
      returning id into sid;
    insert into shipment_lines (tenant_id, shipment_id, product_id, description, quantity) values (T, sid, pr.id, pr.name, 1 + (i % 3));
    insert into shipment_events (tenant_id, shipment_id, at, status, location, note) values
      (T, sid, (d::timestamp + make_interval(mins => m)) at time zone 'Europe/Madrid', 'in_transit', wname, 'Sent — logged in the calendar');
    insert into stock_moves (tenant_id, product_id, warehouse_id, quantity, reason, shipment_id, reference, at, note)
      values (T, pr.id, w, -(1 + (i % 3)), 'shipment', sid, 'SHP-2026-' || lpad(n::text, 4, '0'), (d::timestamp + make_interval(mins => m)) at time zone 'Europe/Madrid', cl.name);
    if i < 5 then   -- it arrived: a "Delivered" entry the next morning
      insert into calendar_entries (tenant_id, user_id, date_key, entry_date, start_min, end_min, billable, client_id, notes, kind, name, title, status, billing_line, invite_mail)
        values (T, people[1 + (i % array_length(people, 1))], '2026-10-' || (extract(day from d)::int + 1), d + 1, 11 * 60 + 15, 11 * 60 + 30, 0, cl.id, null,
                'shipment_delivered', 'Delivered · ' || nm, 'Delivered · ' || nm, 'confirmed', 'consultor', nomail)
        returning id into eid;
      update shipments set delivered_entry_id = eid where id = sid;
      insert into shipment_events (tenant_id, shipment_id, at, status, location, note) values
        (T, sid, ((d + 1)::timestamp + time '11:20') at time zone 'Europe/Madrid', 'delivered', cl.address->>'city', 'Delivered — logged in the calendar');
    end if;
  end loop;

  -- 4 · most product invoices were made automatically (Billing's automatic run)
  update invoices i set source = 'auto'
   where i.tenant_id = T and i.source = 'manual'
     and exists (select 1 from invoice_lines l join products p on p.id = l.product_id where l.invoice_id = i.id and p.ships)
     and (('x' || substr(md5(i.id::text), 1, 2))::bit(8)::int % 5) < 3;
end $$;
