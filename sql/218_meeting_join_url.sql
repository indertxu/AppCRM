-- 218 · Enterprise · the online meeting link of an entry (2026-12-15)
-- Teams links come from Outlook, Google Meet links from Google Calendar (api/calendarPush.ts); the deal keeps the
-- link so a scheduled meeting shows "Join Teams" / "Join Meet" without opening the calendar. Additive.
-- Applied 2026-12-15 (Supabase migration name "217_meeting_join_url": 217 had just been taken by Base, so the file is 218).
alter table public.calendar_entries add column if not exists join_url text;
comment on column public.calendar_entries.join_url is 'Teams / Google Meet join link created when the meeting was synced (sql/218_meeting_join_url.sql).';
