-- 207 · Base · Maya campaigns: which e-mail each demo came from, exactly (2026-12-11).
--   The click tracker (manage-users ?mk=c) now adds the send to a booking-page link (…/b/<slug>?mks=<send id>), the
--   booking page passes it on (p_meta.send) and mk_bookings.meta keeps it. So:
--   · a booking made from an e-mail's link belongs to THAT send (how = 'link');
--   · one without it (typed the address, a forwarded link, before today) still goes to the last e-mail of the campaign
--     the person got before booking (how = 'last') — as before;
--   · one that came from another send's link never goes to this one by "last".
--   mk_campaign_people (same columns) uses this; mk_campaign_demos(p_series) says, per send with a demo, how it was traced.
-- Additive: the same function redone + one new read-only function (own company only).

create or replace function public.mk_campaign_people(p_series uuid)
 returns table(step integer, variant text, send_id uuid, contact_id uuid, email text, name text, job text, company text, sent_at timestamp with time zone, opened_at timestamp with time zone, clicked_at timestamp with time zone, replied_at timestamp with time zone, reply text, booked_at timestamp with time zone, booked_for timestamp with time zone, booking_status text)
 language sql stable security definer set search_path to 'public'
as $function$
  select coalesce(mc.seq_step, 1), coalesce(mc.seq_variant, 'A'), x.id, x.contact_id, lower(btrim(x.email)),
         coalesce(nullif(btrim(coalesce(ct.first_name, '') || ' ' || coalesce(ct.last_name, '')), ''), x.name, x.email),
         coalesce(ct.position, ''), coalesce(co.name, ''),
         coalesce(x.sent_at, x.created_at), x.opened_at, x.clicked_at, x.replied_at,
         coalesce(x.reply_preview, (select left(btrim(regexp_replace(coalesce(nullif(t.snippet, ''), regexp_replace(coalesce(t.body_html, ''), '<[^>]+>', ' ', 'g')), '\s+', ' ', 'g')), 400)
                                      from public.ticket_mail_messages t
                                     where x.replied_at is not null and t.tenant_id = x.tenant_id and t.direction = 'in'
                                       and lower(t.from_email) = lower(btrim(x.email)) and t.received_at >= x.sent_at
                                     order by t.received_at limit 1)),
         b.created_at, b.start_at, b.status
    from public.marketing_sends x
    join public.marketing_campaigns mc on mc.id = x.campaign_id
    join public.mk_recurring r on r.id = mc.recurring_id
    left join public.contacts ct on ct.id = x.contact_id
    left join lateral (select y.name from public.company_contacts cc join public.companies y on y.id = cc.company_id
                        where cc.contact_id = x.contact_id limit 1) co on true
    left join lateral (select k.created_at, k.start_at, k.status from public.mk_bookings k
                        where k.tenant_id = x.tenant_id and k.status <> 'cancelled'
                          and (k.meta->>'send' = x.id::text
                               or (k.meta->>'send' is null and lower(btrim(k.email)) = lower(btrim(x.email))
                                   and k.created_at >= coalesce(x.sent_at, x.created_at)
                                   and not exists (select 1 from public.marketing_sends y join public.marketing_campaigns my on my.id = y.campaign_id
                                                    where my.recurring_id = r.id and lower(btrim(y.email)) = lower(btrim(x.email)) and y.status = 'sent'
                                                      and y.sent_at > x.sent_at and y.sent_at <= k.created_at)))
                        order by (k.meta->>'send' = x.id::text) desc nulls last, k.created_at limit 1) b on true
   where r.id = p_series and r.tenant_id = public.current_tenant() and x.status = 'sent'
   order by coalesce(mc.seq_step, 1), coalesce(x.sent_at, x.created_at) desc;
$function$;

create or replace function public.mk_campaign_demos(p_series uuid)
returns table (send_id uuid, how text)
language sql stable security definer set search_path = public as $$
  select x.id, case when exists (select 1 from public.mk_bookings k where k.tenant_id = x.tenant_id and k.status <> 'cancelled' and k.meta->>'send' = x.id::text) then 'link' else 'last' end
    from public.marketing_sends x
    join public.marketing_campaigns mc on mc.id = x.campaign_id
    join public.mk_recurring r on r.id = mc.recurring_id and r.id = p_series and r.tenant_id = public.current_tenant()
   where x.status = 'sent'
     and exists (select 1 from public.mk_bookings k where k.tenant_id = x.tenant_id and k.status <> 'cancelled'
                   and (k.meta->>'send' = x.id::text
                        or (k.meta->>'send' is null and lower(btrim(k.email)) = lower(btrim(x.email)) and k.created_at >= coalesce(x.sent_at, x.created_at)
                            and not exists (select 1 from public.marketing_sends y join public.marketing_campaigns my on my.id = y.campaign_id
                                             where my.recurring_id = r.id and lower(btrim(y.email)) = lower(btrim(x.email)) and y.status = 'sent'
                                               and y.sent_at > x.sent_at and y.sent_at <= k.created_at))));
$$;
revoke all on function public.mk_campaign_demos(uuid) from public, anon;
grant execute on function public.mk_campaign_demos(uuid) to authenticated;
