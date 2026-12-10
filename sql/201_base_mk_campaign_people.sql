-- 201 · Base · Maya › Campaigns › The e-mails: who got each e-mail and each of its iterations, and what came of it (2026-12-10).
--   A campaign is a sequence (e-mail 1, then 2… to whoever didn't reply, every "everyone again" period) and Maya
--   rewrites each e-mail as it learns: every version she writes is an iteration (marketing_campaigns.seq_variant).
--   This lists the people per e-mail × iteration: when it went, opened / clicked, the reply (its first lines) and a
--   demo booked on your booking page after it (mk_bookings by the same e-mail).
-- Additive: one new nullable column (marketing_sends.reply_preview: the first lines of the reply, when known) and one
--   new function (the caller's own company, like mk_seq_stats).

alter table public.marketing_sends add column if not exists reply_preview text;

/** the people of a sequence: one row per send of e-mail N × iteration, newest first */
create or replace function public.mk_campaign_people(p_series uuid)
returns table (step integer, variant text, send_id uuid, contact_id uuid, email text, name text, job text, company text,
               sent_at timestamptz, opened_at timestamptz, clicked_at timestamptz, replied_at timestamptz, reply text,
               booked_at timestamptz, booked_for timestamptz, booking_status text)
language sql stable security definer set search_path = public as $$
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
                        where k.tenant_id = x.tenant_id and lower(btrim(k.email)) = lower(btrim(x.email))
                          and k.created_at >= coalesce(x.sent_at, x.created_at) and k.status <> 'cancelled'
                          -- it's this e-mail's demo: no later e-mail of the campaign went to them before they booked
                          and not exists (select 1 from public.marketing_sends y join public.marketing_campaigns my on my.id = y.campaign_id
                                            where my.recurring_id = r.id and lower(btrim(y.email)) = lower(btrim(x.email)) and y.status = 'sent'
                                              and y.sent_at > x.sent_at and y.sent_at <= k.created_at)
                        order by k.created_at limit 1) b on true
   where r.id = p_series and r.tenant_id = public.current_tenant() and x.status = 'sent'
   order by coalesce(mc.seq_step, 1), coalesce(x.sent_at, x.created_at) desc;
$$;
revoke all on function public.mk_campaign_people(uuid) from public, anon;
grant execute on function public.mk_campaign_people(uuid) to authenticated, service_role;
