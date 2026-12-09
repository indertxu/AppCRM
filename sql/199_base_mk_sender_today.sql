-- 199 · Base · Maya › Campaigns: several sending mailboxes, each with its own daily limit (2026-12-09).
--   A campaign can go out from several mailboxes (maya->'senders': connected account ids, "" = your Outlook) — custom
--   sending addresses (any SMTP: IONOS, Google Workspace, Microsoft 365, Zoho, your domain) so your main account isn't
--   burned. marketing-hub seqDue splits each day's people between them, at most maya->>'sender_cap' a day each.
-- This function says how many each mailbox already has today (Madrid), so the limit holds across campaigns.
-- Additive: one new function (server only).

create or replace function public.mk_sender_today(p_ids uuid[])
returns table (account uuid, n integer)
language sql stable security definer set search_path = public as $$
  select c.sender_account, count(*)::int
    from public.marketing_sends x join public.marketing_campaigns c on c.id = x.campaign_id
   where c.sender_account = any(coalesce(p_ids, '{}'))
     and x.status in ('queued', 'claimed', 'sent')
     and x.created_at >= (date_trunc('day', now() at time zone 'Europe/Madrid') at time zone 'Europe/Madrid')
   group by 1;
$$;
revoke all on function public.mk_sender_today(uuid[]) from public, anon, authenticated;
grant execute on function public.mk_sender_today(uuid[]) to service_role;

notify pgrst, 'reload schema';
