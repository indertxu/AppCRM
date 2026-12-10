-- 203 · Base · Maya › Find people, engine v2 (2026-12-10) — applied 2026-12-10.
--   A search now counts NEW people and, when the time of one call runs out with people still to find, hands over to
--   the next call of the same run (edge function "lusha", action prospect_more, up to 12 calls). So the app can tell a
--   long search is still alive, each call writes a heartbeat on the run.
-- Additive: two columns on mk_prospect_runs.

alter table public.mk_prospect_runs add column if not exists beat_at timestamptz;
alter table public.mk_prospect_runs add column if not exists hops integer not null default 0;
comment on column public.mk_prospect_runs.beat_at is 'Engine v2: the last sign of life of a running search (it hands over between calls).';
comment on column public.mk_prospect_runs.hops is 'Engine v2: how many calls the run took (0 = one).';
