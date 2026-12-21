/* =====================================================================
   ENTERPRISE (2026-12-18): Base's src/base/pages/growth/campaigns/agent/MkAgent.tsx brought back here (imports adjusted, mg → mkg classes) — keep them the same.
   ENTERPRISE · Marketing › Maya — the marketing team as one person (2026-12-05).
   Maya joins Base's Clickwise (the measuring + the AI study, here in brainEngine.ts) with the automatic series
   (SQL 182–184: campaigns that write and send themselves, with a form in every e-mail):
     · she measures everything the e-mail marketing did (no tokens): rates, best moment, who answers, drivers,
       winners and flops, the series she runs and the answers their forms got;
     · she STUDIES it with the AI (ai-gateway mk_agent "study") and remembers: each study starts from the last one
       (mk_brain_notes kind "agent", SQL 180) and says what changed;
     · she PROPOSES moves — an automatic series (opens set up, ready to switch on), a one-off campaign (the composer
       with her brief) or a fix (the page to go to) — measured ones always, hers when the AI is on;
     · you can ASK her anything (mk_agent "ask").
   The name lives in AGENT below — change it there.
   BASE 2026-12-10 (v5): the page opens on HER CAMPAIGNS — each one going: who it goes to, the e-mail it's on (of up
   to 8) and its iteration, the reply rate against her average, the demos (SQL 202 mk_maya_campaigns) — and on what her
   AI cost this month (SQL 202 mk_ai_spend). Winners / flops and Who answers left (they live in E-mail).
   ===================================================================== */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as RMouseEvent, type ReactNode } from "react";
import { supabase } from "../../../api/supabase";
import { analyze, historyForAi, pct, pp, DOW, DOW_LONG, BANDS, type Analysis, type BAgg, type BCampaign, type BList, type BTpl, type Insights } from "./brainEngine";
import { fmtSend, madridToday, scheduleText, type SeriesSchedule } from "../series/series";
import type { SeriesRow } from "../series/MkSeries";
import { mayaOf, setCampWant, fmtAgo, type CampMaya } from "./grow";
import "./MkAgent.css";

export const AGENT = { name: "Maya", role: "Your marketing team", initial: "M" };

/* ---------- what Marketing gives her ---------- */
export type AgentGo = "audiences" | "templates" | "workflows" | "forms" | "series" | "campaigns" | "prospect" | "inbound" | "mcamp";
export interface AgentWorld {
  campaigns: (BCampaign & { recurring_id?: string | null; form_id?: string | null; scheduled_at?: string | null })[];
  agg: Map<string, BAgg>;
  lists: BList[];
  forms: { id: string; name: string; status: string; response_count: number }[];
  me: { id: string | null; email: string; company: string };
  bar: HTMLElement | null;
  toast: (s: string) => void;
  /** the CRM's catalogue, lists and senders (the same the series save) */
  context: () => any;
  openCampaign: (id: string, brief?: string) => void;
  newSeries: (seed: Partial<SeriesRow>) => void;
  go: (k: AgentGo) => void;
}
type Impact = "high" | "medium" | "low";
interface Move {
  key: string; kind: "series" | "campaign" | "fix"; title: string; why: string; evidence?: string; impact: Impact; brief?: string; by: "ai" | "measured";
  series?: { name: string; lang: string; unit: "day" | "week" | "month"; every: number; days: number[]; time: string; max_per_send: number; avoid_days: number; list_id: string | null; form: boolean; form_brief: string } | null;
  go?: AgentGo | null;
}
interface Item { title: string; detail: string; evidence?: string }
interface Study { headline: string; wins: Item[]; flops: Item[]; watch: string[]; changes: { kind: string; text: string }[]; moves: Move[] }
interface Note { id: string; version: number; body: Study; basis: { campaigns?: number; delivered?: number; last_at?: string | null }; created_at: string }
interface Turn { q: string; a?: string; moves?: Move[]; err?: string }
/** her campaigns (mk_recurring kind "maya") and how each is doing (SQL 202 mk_maya_campaigns) */
interface MayaCamp { id: string; name: string; status: string; maya: CampMaya; next_at: string | null; last_at: string | null; last_error: string | null; created_at: string }
interface CampStat { id: string; sent: number; people: number; opened: number; clicked: number; replied: number; demos: number; last_step: number; sent_30d: number; replied_30d: number; last_sent_at: string | null }
/** what her AI cost this month (SQL 202 mk_ai_spend): all the company's AI and hers (features "marketing…") */
interface AiSpend { enabled: boolean; limit_eur: number; month_eur: number; maya_eur: number; maya_calls: number; maya_tokens: number; by: { feature: string; eur: number; calls: number; tokens: number }[]; days: { d: string; eur: number }[] }
interface PlanLite { id: string; name: string; status: string; list_id: string | null }
interface SeriesLite { id: string; name: string; status: string; ai: boolean; brief: string | null; schedule: SeriesSchedule; next_at: string | null; sent_count: number; form: { on?: boolean; mode?: string } | null; last_error: string | null; list_id: string | null }

const P = (d: ReactNode, s = 16) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  spark: P(<><path d="M12 3l1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></>),
  loop: P(<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4" />),
  mail: P(<><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></>),
  wrench: P(<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z" />),
  form: P(<><rect x="5" y="3.5" width="14" height="17" rx="2.5" /><path d="M9 8h6M9 12h6M9 16h3" /></>),
  clock: P(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
  people: P(<><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /><path d="M16 4.8a3 3 0 0 1 0 6M18 14.8c1.9.7 3 2.4 3 5.2" /></>),
  up: P(<path d="M7 17 17 7M9 7h8v8" />), down: P(<path d="M7 7l10 10M17 9v8H9" />),
  arrow: P(<path d="M5 12h14M13 6l6 6-6 6" />), send: P(<path d="M21 3 10 14M21 3l-7 18-4-7-7-4z" />),
  x: P(<path d="M18 6 6 18M6 6l12 12" />), warn: P(<><path d="M12 4 2.5 20h19z" /><path d="M12 10v4.5M12 17.5h.01" /></>),
  check: P(<path d="M5 12.5l4.5 4.5L19 7.5" />), eye: P(<><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>),
  trophy: P(<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8" />),
  chat: P(<path d="M4 5h16v11H9l-5 4z" />),
  cal: P(<><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>),
  coin: P(<><circle cx="12" cy="12" r="8.5" /><path d="M14.8 9.2a3.4 3.4 0 1 0 0 5.6M8.5 11h5M8.5 13.2h5" /></>),
  list: P(<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />),
  search: P(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>),
};
const fmtN = (n: number) => Math.round(n).toLocaleString("en-GB");
const stag = (i: number) => ({ ["--i" as string]: i }) as CSSProperties;
const DISMISS_KEY = "maya-dismissed";
const slotTime = (band: number) => ["07:30", "09:00", "11:00", "12:30", "15:30", "17:30", "20:30"][band] ?? "09:30";
const hello = () => { const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", hour: "numeric", hourCycle: "h23" }).format(new Date())); return h < 13 ? "Good morning" : h < 20 ? "Good afternoon" : "Good evening"; };

async function agentCall<T>(payload: object): Promise<T | { error: string; code?: string }> {
  const { data, error } = await supabase.functions.invoke("ai-gateway", { body: { action: "mk_agent", ...payload } });
  if (!error) return (data ?? {}) as T;
  try { const b = await (error as any).context?.json?.(); if (b?.error) return { error: String(b.error), code: b.code }; } catch { /* not JSON */ }
  return { error: String((error as any)?.message ?? error) };
}
const asMoves = (xs: any[], by: Move["by"]): Move[] => (Array.isArray(xs) ? xs : []).map((m, i) => ({ ...m, by, key: `${by}-${i}-${String(m.title).slice(0, 40)}` }));

/* ---------- moves she can always propose: from the numbers alone ---------- */
function measuredMoves(an: Analysis, ins: Insights | null, series: SeriesLite[], lists: BList[]): Move[] {
  const out: Move[] = [];
  const best = an.best;
  const day = best ? best.dow : 2, time = best ? slotTime(best.band) : "09:30";
  const when = best ? `${DOW_LONG[best.dow]} ${BANDS[best.band].label}` : "Tuesday morning";
  const active = series.filter((s) => s.status === "active");
  const pos = (an.segments.position ?? []).filter((x) => x.n >= 150).sort((a, b) => (b.open + 4 * b.reply) - (a.open + 4 * a.reply));
  const roles = pos.slice(0, 3).map((x) => x.k);
  if (!active.length) {
    out.push({
      key: "m-nurture", kind: "series", by: "measured", impact: "high",
      title: roles.length ? `A tip every two weeks for ${roles.slice(0, 2).join(" and ")}` : "A useful e-mail every two weeks",
      why: `Nothing goes out by itself yet. A series keeps you in front of the people who answer most, at your best moment (${when}), and its form tells you who is interested.`,
      evidence: roles.length ? `${roles.join(", ")}: ${pos.slice(0, 3).map((x) => pct(x.open, 0)).join(" / ")} opens vs ${pct(an.avg.open, 0)} on average` : an.ok ? `${fmtN(an.cms.reduce((s, m) => s + m.deliv, 0))} e-mails measured` : undefined,
      brief: `One practical, specific idea each time for ${roles.length ? roles.join(", ") : "our contacts"} — a new angle every send, short, no selling, ending with a soft invitation to talk.`,
      series: { name: roles.length ? `Tips for ${roles[0]}` : "Tips every two weeks", lang: "es", unit: "week", every: 2, days: [day >= 1 && day <= 5 ? day : 2], time, max_per_send: 300, avoid_days: 21, list_id: null, form: true, form_brief: "Which topic interests them most right now, and whether they'd like a short call." },
    });
  }
  const bouncy = an.audiences.filter((g) => g.bounce >= 0.05 && g.sent >= 40).sort((a, b) => b.bounce - a.bounce)[0];
  if (bouncy) out.push({ key: "m-bounce", kind: "fix", by: "measured", impact: "high", go: "audiences", title: `Clean “${bouncy.name}”`, why: "Bounces hurt every e-mail you send afterwards: inboxes start to treat you as spam.", evidence: `${pct(bouncy.bounce, 0)} bounced across ${bouncy.n} campaign${bouncy.n === 1 ? "" : "s"}` });
  const eng = ins?.engagement;
  if (eng && eng.contacts >= 100 && eng.never / eng.contacts >= 0.3) out.push({
    key: "m-never", kind: "campaign", by: "measured", impact: "medium",
    title: "Win back the people who never open", why: "A large part of your list has never opened anything. One short, personal e-mail with a new subject tells you who is still there.",
    evidence: `${fmtN(eng.never)} of ${fmtN(eng.contacts)} contacts (${pct(eng.never / eng.contacts, 0)}) never opened`,
    brief: `A short, plain, personal e-mail to contacts who have never opened our e-mails: a fresh subject, one useful line about what we do, and a simple question they can answer in one word. Send it ${when}.`,
  });
  const tired = an.templates.find((t) => t.flags.some((f) => /Wearing out/.test(f.label)));
  if (tired) out.push({ key: "m-tired", kind: "fix", by: "measured", impact: "medium", go: "templates", title: `Refresh “${tired.name}”`, why: "It opens less every time you use it — people recognise it.", evidence: tired.flags.find((f) => /Wearing out/.test(f.label))?.label });
  if (eng && eng.repliers > 0) out.push({
    key: "m-repliers", kind: "campaign", by: "measured", impact: "medium",
    title: "Turn the people who reply into meetings", why: "Replies are your warmest signal. A short note offering two time slots converts them while they remember you.",
    evidence: `${fmtN(eng.repliers)} contacts replied to your e-mails`,
    brief: "A short personal follow-up to contacts who replied to one of our e-mails: thank them, refer to the conversation in general terms and offer two 20-minute slots next week.",
  });
  const noForm = active.find((s) => !s.form?.on);
  if (noForm) out.push({ key: "m-form", kind: "fix", by: "measured", impact: "low", go: "series", title: `Add a form to “${noForm.name}”`, why: "A one-click question in every e-mail tells you who is interested — the answers land on the contact." });
  const bad = an.drivers.filter((d) => d.dOpen < -0.02).sort((a, b) => a.dOpen - b.dOpen)[0];
  if (bad && out.length < 5) out.push({ key: "m-avoid", kind: "fix", by: "measured", impact: "low", go: "templates", title: `Avoid “${bad.label}”`, why: "It costs you opens across many campaigns.", evidence: `${pp(bad.dOpen)} opens across ${bad.n} campaigns` });
  void lists;
  return out.slice(0, 5);
}

/* ================================================================== the page */
/** the last reads, so coming back to Maya shows at once (and refreshes behind) */
const MEM: { camps?: MayaCamp[]; cst?: CampStat[]; ai?: AiSpend | null; plans?: PlanLite[]; tpls?: BTpl[]; ins?: Insights | null; series?: SeriesLite[]; note?: Note | null; aiOn?: boolean | null; team?: { plans: number; on: number; found: number; imported: number; leads: number } | null } = {};
export default function MkAgent({ w }: { w: AgentWorld }) {
  const [tpls, setTpls] = useState<BTpl[]>(MEM.tpls ?? []);
  const [ins, setIns] = useState<Insights | null>(MEM.ins ?? null);
  const [series, setSeries] = useState<SeriesLite[]>(MEM.series ?? []);
  const [note, setNote] = useState<Note | null>(MEM.note ?? null);
  const [loaded, setLoaded] = useState(!!MEM.series);
  const [aiOn, setAiOn] = useState<boolean | null>(MEM.aiOn ?? null);
  const [busy, setBusy] = useState<"study" | "ask" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [thread, setThread] = useState<Turn[]>([]);
  const [allMoves, setAllMoves] = useState(false);
  const [camps, setCamps] = useState<MayaCamp[] | null>(MEM.camps ?? null);
  const [cst, setCst] = useState<CampStat[]>(MEM.cst ?? []);
  const [ai, setAi] = useState<AiSpend | null>(MEM.ai ?? null);
  const [planRows, setPlanRows] = useState<PlanLite[]>(MEM.plans ?? []);
  const [team, setTeam] = useState<{ plans: number; on: number; found: number; imported: number; leads: number } | null>(MEM.team ?? null);
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(DISMISS_KEY) ?? "[]"); } catch { return []; } });
  const hide = (k: string) => { const xs = [...hidden, k]; setHidden(xs); try { localStorage.setItem(DISMISS_KEY, JSON.stringify(xs.slice(-60))); } catch { /* private mode */ } };

  useEffect(() => {
    let live = true;
    // the light reads first — the page shows as soon as they're in
    Promise.all([
      supabase.from("mk_templates").select("id, name, subject, preheader, used_count").order("updated_at", { ascending: false }),
      supabase.from("mk_recurring").select("id, kind, name, status, ai, brief, schedule, next_at, sent_count, form, last_error, list_id").order("created_at", { ascending: false }),
      supabase.from("mk_brain_notes").select("id, version, body, basis, created_at").eq("kind", "agent").order("created_at", { ascending: false }).limit(1),
    ]).then(([t, s, n]: any[]) => {
      if (!live) return;
      MEM.tpls = (t.data ?? []) as BTpl[]; setTpls(MEM.tpls);
      MEM.series = ((s.data ?? []) as any[]).filter((x) => x.kind !== "maya" && x.status !== "ended" && x.status !== "done"); setSeries(MEM.series);
      const nt: Note | null = ((n.data ?? []) as any[])[0] ?? null; MEM.note = nt; setNote(nt);
      setLoaded(true);
    }, () => live && setLoaded(true));
    // her campaigns and how each goes (SQL 202), and what her AI cost this month
    Promise.all([
      Promise.resolve(supabase.from("mk_recurring").select("id, name, status, maya, next_at, last_at, last_error, created_at").eq("kind", "maya").order("created_at")).then((r: any) => (r?.error ? [] : (r?.data ?? [])) as any[], () => []),
      Promise.resolve(supabase.rpc("mk_maya_campaigns")).then((r: any) => (r?.error ? [] : (r?.data ?? [])) as CampStat[], () => [] as CampStat[]),
    ]).then(([cs, st]) => {
      if (!live) return;
      MEM.camps = cs.map((c) => ({ ...c, maya: mayaOf(c.maya) })) as MayaCamp[]; setCamps(MEM.camps);
      MEM.cst = st; setCst(st);
    });
    Promise.resolve(supabase.rpc("mk_ai_spend", { p_days: 30 })).then((r: any) => { if (live) { MEM.ai = r?.error ? null : ((r?.data ?? null) as AiSpend | null); setAi(MEM.ai); } }, () => {});
    // the slow ones fill in after: the per-contact insights (a few seconds on big accounts) and whether the AI is on
    Promise.resolve(supabase.rpc("mk_insights")).then((r: any) => { if (live && !r?.error) { MEM.ins = r.data as Insights; setIns(MEM.ins); } }, () => {});
    Promise.resolve(supabase.functions.invoke("ai-gateway", { body: { action: "status" } })).then((st: any) => { if (live) { MEM.aiOn = !!st?.data?.allowance?.allowed && !!st?.data?.has_key; setAiOn(MEM.aiOn); } }, () => {});
    // what she runs besides the series (SQL 185): her prospecting plans this month, and the form answers of the last 30 days
    const m0 = (() => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); })();
    const cnt = (b: any) => Promise.resolve(b).then((r: any) => r?.count ?? 0, () => 0);
    Promise.all([
      Promise.resolve(supabase.from("mk_prospect_plans").select("id, name, status, list_id")).then((r: any) => (r?.data ?? []) as PlanLite[], () => [] as PlanLite[]),
      cnt(supabase.from("mk_prospects").select("id", { count: "exact", head: true }).gte("found_at", m0)),
      cnt(supabase.from("mk_prospects").select("id", { count: "exact", head: true }).gte("imported_at", m0)),
      cnt(supabase.from("mk_form_responses").select("id", { count: "exact", head: true }).gte("created_at", new Date(Date.now() - 30 * 864e5).toISOString())),
    ]).then(([plans, found, imported, leads]) => { if (live) { MEM.plans = plans; setPlanRows(plans); MEM.team = { plans: plans.length, on: plans.filter((p) => p.status === "active").length, found, imported, leads }; setTeam(MEM.team); } });
    return () => { live = false; };
  }, []);

  const an = useMemo(() => analyze(w.campaigns, w.agg, w.lists, tpls, ins), [w.campaigns, w.agg, w.lists, tpls, ins]);
  const delivered = an.cms.reduce((s, m) => s + m.deliv, 0);
  const lastAt = an.cms.reduce<string | null>((x, m) => (!x || String(m.c.started_at) > x ? m.c.started_at : x), null);
  const since = note?.basis?.last_at ? an.cms.filter((m) => String(m.c.started_at) > String(note.basis.last_at)) : [];
  const study = note?.body ?? null;
  const lift = (d: { dOpen: number; dClick: number; dReply: number }) => d.dOpen + 3 * d.dClick + 6 * d.dReply;
  const goodD = an.drivers.filter((d) => lift(d) > 0.01).sort((a, b) => lift(b) - lift(a)).slice(0, 4);
  const badD = an.drivers.filter((d) => lift(d) < -0.01).sort((a, b) => lift(a) - lift(b)).slice(0, 4);
  const seriesCamps = w.campaigns.filter((c) => c.recurring_id);
  const active = series.filter((s) => s.status === "active");
  const nextSend = active.map((s) => (s.next_at ? Date.parse(s.next_at) : NaN)).filter(Number.isFinite).sort((a, b) => a - b)[0];

  const measured = useMemo(() => measuredMoves(an, ins, series, w.lists), [an, ins, series, w.lists]);
  const moves = [...(study?.moves ?? []).map((m, i) => ({ ...m, by: "ai" as const, key: m.key ?? `ai-${note?.version}-${i}` })), ...measured]
    .filter((m, i, xs) => !hidden.includes(m.key) && xs.findIndex((y) => y.title.toLowerCase() === m.title.toLowerCase()) === i).slice(0, 6);

  /** what the AI reads: the measured summary + the series, the forms, the CRM's catalogue (and her last study) */
  const dataFor = (withPrev: boolean) => {
    const ctx = (() => { try { return w.context(); } catch { return {}; } })();
    const fids = new Map<string, number>(); seriesCamps.forEach((c) => { if (c.form_id) fids.set(c.recurring_id!, (fids.get(c.recurring_id!) ?? 0) + (w.forms.find((f) => f.id === c.form_id)?.response_count ?? 0)); });
    return {
      company: w.me.company || ctx.company || null,
      ...historyForAi(an, w.lists, ins),
      series: series.map((s) => ({ name: s.name, status: s.status, writes: s.ai ? "AI" : "templates", brief: s.ai ? String(s.brief ?? "").slice(0, 300) : null, when: scheduleText(s.schedule), sent: s.sent_count, form: !!s.form?.on, answers: fids.get(s.id) ?? 0, problem: s.last_error })),
      forms: w.forms.slice(0, 30).map((f) => ({ name: f.name, status: f.status, answers: f.response_count })),
      catalog: ctx.catalog ?? null, lists: (ctx.lists ?? w.lists.map((l) => ({ id: l.id, name: l.name, kind: l.kind, entity: l.entity, size: l.member_count ?? null }))).slice(0, 50),
      ...(withPrev && study ? {
        previous: { headline: study.headline, wins: study.wins, flops: study.flops, watch: study.watch, moves: (study.moves ?? []).map((m) => ({ kind: m.kind, title: m.title })), version: note!.version, date: note!.created_at.slice(0, 10) },
        since: since.slice(0, 30).map((m) => ({ name: m.c.name, date: m.date, subject: m.c.subject, delivered: m.deliv, open: Math.round(m.open * 1000) / 10, click: Math.round(m.click * 1000) / 10, reply: Math.round(m.reply * 1000) / 10, index: m.idx })),
      } : {}),
    };
  };

  const doStudy = async () => {
    if (busy) return;
    setBusy("study"); setErr(null);
    const out: any = await agentCall({ mode: "study", lang: "en", data: dataFor(true) });
    if (out?.error) { setBusy(null); setErr(out.code === "ai_off" ? `My AI is switched off for your company — a platform administrator can switch it on in Superadmin › AI. Meanwhile I show what the numbers say.` : out.error); return; }
    const body: Study = { headline: out.headline, wins: out.wins ?? [], flops: out.flops ?? [], watch: out.watch ?? [], changes: out.changes ?? [], moves: asMoves(out.moves, "ai") };
    const row = { kind: "agent", version: (note?.version ?? 0) + 1, body, model: out.model ?? null, basis: { campaigns: an.cms.length, delivered, last_at: lastAt, open: an.avg.open, click: an.avg.click, reply: an.avg.reply } };
    const { data, error } = await supabase.from("mk_brain_notes").insert(row).select("id, version, body, basis, created_at").single();
    setBusy(null);
    if (error) { setNote({ id: "local", version: row.version, body, basis: row.basis, created_at: new Date().toISOString() }); w.toast("Studied — but I couldn't keep it for next time."); return; }
    setNote(data as any);
    w.toast(note ? `Study updated — v${row.version}` : "Study done");
  };
  const doAsk = async (text?: string) => {
    const question = (text ?? q).trim();
    if (!question || busy) return;
    setQ(""); setBusy("ask");
    setThread((t) => [...t, { q: question }]);
    const out: any = await agentCall({ mode: "ask", lang: "auto", question, data: { ...dataFor(false), ...(study ? { my_study: { headline: study.headline, wins: study.wins, flops: study.flops, watch: study.watch } } : {}) } });
    setBusy(null);
    setThread((t) => t.map((x, i) => (i === t.length - 1 ? (out?.error ? { ...x, err: out.code === "ai_off" ? "My AI is switched off for your company (Superadmin › AI)." : out.error } : { ...x, a: out.answer, moves: asMoves(out.moves, "ai") }) : x)));
  };

  const act = (m: Move) => {
    if (m.kind === "series" && m.series) {
      const s = m.series;
      w.newSeries({
        name: s.name || m.title, ai: true, brief: m.brief || m.why, lang: s.lang || "es", learn: true, list_id: s.list_id ?? null,
        max_per_send: s.max_per_send || 300, avoid_days: s.avoid_days ?? 30,
        schedule: { kind: "every", n: s.every || 1, unit: s.unit || "week", ...(s.unit === "week" ? { days: s.days?.length ? s.days : [2] } : {}), time: s.time || "09:30", start: madridToday(), end: { kind: "never" } },
        form: { on: !!s.form, mode: "each", brief: s.form_brief || "", accent: "#0f8a5f" },
      });
      return;
    }
    if (m.kind === "campaign") { w.openCampaign("new", m.brief || `${m.title}. ${m.why}`); return; }
    w.go(m.go ?? "audiences");
  };

  const busyLabel = busy === "study" ? (note ? "Reading what's new…" : "Studying your marketing…") : busy === "ask" ? "Thinking…" : "";

  if (!loaded) return <div className="mkx-page ma mv"><div className="ma-wait"><Avatar busy /><span>{AGENT.name} is reading your marketing…</span></div></div>;

  const heads = study?.headline || (an.ok
    ? `I measured ${an.cms.length} campaigns and ${fmtN(delivered)} e-mails: ${pct(an.avg.open, 0)} open, ${pct(an.avg.reply)} reply.${an.best ? ` Your best moment is ${DOW_LONG[an.best.dow]} ${BANDS[an.best.band].label}.` : ""}`
    : "There isn't much sent yet to learn from — let's start a series and I'll learn as it goes.");
  /* month by month (up to 12), for the big chart */
  const months = (() => {
    const by = new Map<string, { deliv: number; opened: number; replied: number }>();
    an.cms.forEach((m) => { const k = String(m.date).slice(0, 7); const x = by.get(k) ?? { deliv: 0, opened: 0, replied: 0 }; x.deliv += m.deliv; x.opened += m.open * m.deliv; x.replied += m.reply * m.deliv; by.set(k, x); });
    const keys = [...by.keys()].sort().slice(-12);
    return keys.map((k) => { const x = by.get(k)!; return { k, sent: x.deliv, open: x.deliv ? x.opened / x.deliv : 0, reply: x.deliv ? x.replied / x.deliv : 0 }; });
  })();
  const learnedWins = (study?.wins?.length ? study.wins : goodD.map((d) => ({ title: d.label, detail: `${pp(d.dOpen)} opens, ${pp(d.dReply)} replies`, evidence: `${d.n} campaigns · ${fmtN(d.people)} e-mails` }))).slice(0, 3);
  const learnedFlops = [...(study?.flops?.length ? study.flops : badD.map((d) => ({ title: d.label, detail: `${pp(d.dOpen)} opens, ${pp(d.dReply)} replies`, evidence: `${d.n} campaigns · ${fmtN(d.people)} e-mails` }))), ...(study?.watch ?? []).map((x) => ({ title: "Watch", detail: x }))].slice(0, 3);
  const top = moves[0], rest = moves.slice(1, allMoves ? 6 : 3);

  /* ---- her campaigns: the ones going (sending first, then paused), their numbers, and the totals ---- */
  const statOf = new Map(cst.map((x) => [x.id, x]));
  const going = (camps ?? []).filter((c) => c.status === "active" || c.status === "paused")
    .sort((a, b) => (a.status === b.status ? String(statOf.get(b.id)?.last_sent_at ?? "").localeCompare(String(statOf.get(a.id)?.last_sent_at ?? "")) : a.status === "active" ? -1 : 1));
  const nOn = going.filter((c) => c.status === "active").length, nPaused = going.length - nOn;
  const nDraft = (camps ?? []).filter((c) => c.status === "draft").length;
  const tot = cst.reduce((t, x) => ({ sent: t.sent + x.sent, people: t.people + x.people, opened: t.opened + x.opened, replied: t.replied + x.replied, demos: t.demos + x.demos, sent30: t.sent30 + x.sent_30d, replied30: t.replied30 + x.replied_30d }), { sent: 0, people: 0, opened: 0, replied: 0, demos: 0, sent30: 0, replied30: 0 });
  const replyRate = tot.people ? tot.replied / tot.people : 0;
  const ai30 = (ai?.days ?? []).reduce((t, x) => t + (Number(x.eur) || 0), 0);
  const listName = (id: string) => w.lists.find((l) => l.id === id);
  const openCamp = (id: string) => { setCampWant(id); w.go("mcamp"); };

  return (
    <div className="mkx-page ma mv" onMouseMove={tilt}>

      {/* ── 1 · the green band: Maya, and how her campaigns go ── */}
      <section className="mv-hero" style={stag(0)}>
        <i className="mv-glow" aria-hidden="true" /><i className="mv-glow is-2" aria-hidden="true" />
        <div className="mv-me">
          <div className="mv-me-top">
            <Avatar busy={!!busy} />
            <div><b>{AGENT.name}</b><em>{hello()}{w.me.company ? `, ${w.me.company}` : ""}</em></div>
            {/* the study lives here now (no longer in the page bar): Maya reads your campaigns again when you ask */}
            <button type="button" className={`mv-chip is-btn ${busy === "study" ? "is-busy" : ""}`} onClick={() => void doStudy()} disabled={!!busy || aiOn === false || !an.cms.length}
              title={aiOn === false ? "AI is switched off for your company (Superadmin › AI)" : !note ? "Study my marketing" : since.length ? `Study ${since.length} new campaign${since.length === 1 ? "" : "s"}` : "Study again"}>
              {busy === "study" ? <><i className="mv-chip-spin" />{busyLabel}</> : note ? <>{I.check}{`Study v${note.version}`}{since.length ? <u>{`+${since.length}`}</u> : null}</> : <>{I.spark}Study my marketing</>}
            </button>
          </div>
          <p className="mv-say" title={heads}>{heads}</p>
          <div className="mv-ask">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Ask ${AGENT.name} anything…`}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void doAsk(); } }} disabled={aiOn === false} />
            <button type="button" onClick={() => void doAsk()} disabled={!q.trim() || !!busy || aiOn === false} aria-label="Ask">{I.send}</button>
          </div>
          {(aiOn === false || err) && <p className="mv-off">{I.warn}<span>{err ?? "My AI is off for your company (Superadmin › AI)."}</span></p>}
        </div>
        <div className="mv-tiles">
          <Tile i={1} label="Campaigns sending" value={nOn} fmt={fmtN} foot={nPaused ? `${nPaused} paused · ${fmtN(tot.people)} people` : `${fmtN(tot.people)} people reached`}><span className="mv-tile-ico">{I.mail}</span></Tile>
          <Tile i={2} label="Reply rate" value={replyRate} fmt={(v) => pct(v)} foot={`${fmtN(tot.replied)} of ${fmtN(tot.people)} people`}><Ring v={Math.min(1, replyRate * 4)} /></Tile>
          <Tile i={3} label="Demos booked" value={tot.demos} fmt={fmtN} foot={tot.people ? `${pct(tot.demos / tot.people)} of the people` : "on your booking page"} lime><span className="mv-tile-ico">{I.cal}</span></Tile>
          <Tile i={4} label="My AI this month" value={ai?.maya_eur ?? 0} fmt={eur} foot={ai ? (ai.limit_eur ? `of ${eur(ai.limit_eur)} for your company` : `${fmtN(ai.maya_calls)} calls`) : "…"}><Bars xs={(ai?.days ?? []).slice(-14).map((x) => Number(x.eur) || 0)} /></Tile>
        </div>
      </section>

      {thread.length > 0 && (
        <section className="mv-card mv-thread" style={stag(1)}>
          {thread.slice(-3).map((t, i) => (
            <div key={i} className="ma-turn">
              <p className="ma-q">{t.q}</p>
              {t.err ? <p className="ma-a is-err">{t.err}</p> : t.a == null ? <p className="ma-a is-wait"><i /><i /><i /></p> : (
                <div className="ma-a">
                  <span className="ma-a-ava">{AGENT.initial}</span>
                  <div><p>{t.a}</p>
                    {!!t.moves?.length && <div className="ma-a-moves">{t.moves.map((m) => <button key={m.key} type="button" onClick={() => act(m)}>{kindIco(m.kind)}<span>{m.title}</span>{I.arrow}</button>)}</div>}
                  </div>
                </div>
              )}
            </div>
          ))}
          <button type="button" className="mv-round" onClick={() => setThread([])} aria-label="Close">{I.x}</button>
        </section>
      )}

      {/* ── 2 · her campaigns (who they go to, which e-mail and iteration, how they do) | what her AI costs ── */}
      <div className="mv-row mv-rc">
        <section className="mv-card mv-camps" style={stag(2)}>
          <header className="mv-h">
            <b>My campaigns</b>
            {nOn > 0 && <span className="mv-tag is-live"><i />{`${nOn} sending`}</span>}
            {nPaused > 0 && <span className="mv-tag">{`${nPaused} paused`}</span>}
            <span className="mv-grow" />
            {going.length > 0 && <span className="mv-avg">{`Average reply ${pct(replyRate)}`}</span>}
            <button type="button" className="mv-round" onClick={() => w.go("mcamp")} aria-label="Campaigns" title="Campaigns">{I.up}</button>
          </header>
          {camps == null ? <p className="mv-empty">…</p> : going.length ? (
            <div className="mv-cps">
              <div className="mv-cp-h" aria-hidden="true"><span>Campaign · who it goes to</span><span>Where it is</span><span>Replies</span><span>Demos</span></div>
              {going.map((c, i) => <CampRow key={c.id} i={i} c={c} st={statOf.get(c.id)} avg={replyRate} lists={c.maya.lists.map((id) => listName(id)).filter(Boolean) as BList[]} plans={planRows.filter((p) => c.maya.plans?.includes(p.id))} onOpen={() => openCamp(c.id)} />)}
            </div>
          ) : (
            <div className="mv-none">
              <span className="mv-lime-ico">{I.mail}</span>
              <b>{nDraft ? "No campaign is sending yet" : "No campaigns yet"}</b>
              <em>{nDraft === 1 ? "1 draft is waiting — launch it and I write and send each e-mail." : nDraft ? `${nDraft} drafts are waiting — launch one and I write and send each e-mail.` : "Give me a goal and who to write to — I write each e-mail, send it and learn from the replies."}</em>
              <button type="button" className="mv-go" onClick={() => w.go("mcamp")}><span>{nDraft ? "See the campaigns" : "Start a campaign"}</span><i>{I.up}</i></button>
            </div>
          )}
          {going.length > 0 && (
            <div className="mv-cp-sum">
              <span><b><Count v={tot.sent30} /></b><em>e-mails · last 30 days</em></span>
              <span><b><Count v={tot.replied30} /></b><em>replies · last 30 days</em></span>
              <span><b>{pct(tot.sent ? tot.opened / tot.sent : 0, 0)}</b><em>opened</em></span>
              <span><b><Count v={tot.sent} /></b><em>e-mails since they started</em></span>
            </div>
          )}
          {going.length > 0 && nDraft > 0 && <button type="button" className="mv-cp-more" onClick={() => w.go("mcamp")}>{I.mail}<span>{nDraft === 1 ? "1 draft not launched" : `${nDraft} drafts not launched`}</span>{I.arrow}</button>}
        </section>
        <AiCard ai={ai} replies30={tot.replied30} ai30={ai30} />
      </div>

      {/* ── 3 · what to do next | what she runs | best moment ── */}
      <div className="mv-row mv-r3">
        <section className="mv-card mv-next" style={stag(4)}>
          <header className="mv-h"><b>Next moves</b>
            {moves.length > 3 && <button type="button" className="mv-pill" onClick={() => setAllMoves((x) => !x)}>{allMoves ? "Fewer" : `+${moves.length - 3}`}</button>}
            <span className="mv-grow" />
          </header>
          {top ? (
            <article className={`mv-lime is-${top.kind}`} title={`${top.why}${top.evidence ? `\n${top.evidence}` : ""}`}>
              <span className="mv-lime-ico">{kindIco(top.kind)}</span>
              <button type="button" className="mv-close" onClick={() => hide(top.key)} aria-label="Not now">{I.x}</button>
              <em>{KIND_L[top.kind]}{top.by === "ai" ? ` · ${AGENT.name}` : ""}</em>
              <b>{top.title}</b>
              {top.evidence && <small>{top.evidence}</small>}
              <button type="button" className="mv-go" onClick={() => act(top)}><span>{top.kind === "series" ? "Set it up" : top.kind === "campaign" ? "Write it" : "Fix it"}</span><i>{I.up}</i></button>
            </article>
          ) : <p className="mv-empty">Nothing pressing — your series are running.</p>}
          <div className="mv-moves">
            {rest.map((m, i) => (
              <button key={m.key} type="button" className="mv-move" style={stag(i)} onClick={() => act(m)} title={`${m.why}${m.evidence ? `\n${m.evidence}` : ""}`}>
                <i>{kindIco(m.kind)}</i><span><b>{m.title}</b><em>{KIND_L[m.kind]}</em></span><u className={`is-${m.impact}`} /><s>{I.up}</s>
              </button>
            ))}
          </div>
        </section>
        <section className="mv-card mv-team" style={stag(5)}>
          <header className="mv-h"><b>What I'm doing for you</b></header>
          <button type="button" className="mv-run is-lime" onClick={() => w.go("prospect")}>
            <i>{I.people}</i><span><b>Find people</b><em>{team ? (team.on ? `${fmtN(team.imported)} imported this month` : team.plans ? "Set up · not on" : "Not set up yet") : "…"}</em></span><strong><Count v={team?.found ?? 0} /></strong>
          </button>
          <button type="button" className="mv-run is-dark" onClick={() => w.go("series")}>
            <i>{I.loop}</i><span><b>Automatic series</b><em>{active.length ? (Number.isFinite(nextSend) ? `next ${fmtSend(nextSend)}` : "on") : "none on"}</em></span><strong><Count v={active.length} /></strong>
          </button>
          <button type="button" className="mv-run" onClick={() => w.go("inbound")}>
            <i>{I.form}</i><span><b>Inbound leads</b><em>last 30 days</em></span><strong><Count v={team?.leads ?? 0} /></strong>
          </button>
        </section>
        <section className="mv-card" style={stag(6)}>
          <header className="mv-h"><b>Best moment</b><span className="mv-grow" />{an.best && <span className="mv-tag is-dark">{`${DOW[an.best.dow]} ${BANDS[an.best.band].label} · ${pct(an.best.open, 0)}`}</span>}</header>
          <Heat an={an} />
        </section>
      </div>

      {/* ── 4 · what she learned | how all your e-mails go ── */}
      <div className="mv-row mv-r4">
        <section className="mv-card mv-learn" style={stag(7)}>
          <header className="mv-h"><b>What I've learned</b><span className="mv-grow" /><span className="mv-tag">{study ? `v${note!.version}` : "measured"}</span></header>
          <div className="mv-learn-2">
            <Learned items={learnedWins} tone="good" title="Working" empty="Not enough campaigns yet to tell." />
            <Learned items={learnedFlops} tone="bad" title="Not working" empty="Nothing clearly hurting your e-mails." />
          </div>
        </section>
        <section className="mv-card mv-chart" style={stag(8)}>
          <Chart months={months} avg={an.avg} />
        </section>
      </div>
    </div>
  );
}

/* ---------- her campaigns ---------- */
const eur = (v: number) => { const x = Number(v) || 0; return `€${x >= 100 ? fmtN(x) : x.toFixed(2)}`; };
/** one campaign: who it goes to, the e-mail it's on (of up to 8) and its iteration, the reply rate against the average, the demos */
function CampRow({ i, c, st, avg, lists, plans, onOpen }: { i: number; c: MayaCamp; st?: CampStat; avg: number; lists: BList[]; plans: PlanLite[]; onOpen: () => void }) {
  const seq = c.maya.seq;
  const max = Math.max(1, Math.min(8, Math.max(seq?.max || 1, seq?.steps.length || 1)));
  const at = Math.min(max, st?.last_step ?? 0);
  const step = at ? seq?.steps[at - 1] : seq?.steps[0];
  const vs = step?.variants ?? [];
  const liveK = (() => { for (let k = vs.length - 1; k >= 0; k--) if (!vs[k].retired) return k; return vs.length - 1; })();
  const rate = st?.people ? st.replied / st.people : 0;
  const on = c.status === "active";
  const who = [...plans.map((p) => ({ k: `p${p.id}`, name: p.name, maya: true, n: null as number | null })), ...lists.map((l) => ({ k: `l${l.id}`, name: l.name, maya: false, n: l.member_count ?? null }))];
  return (
    <button type="button" className={`mv-cp ${on ? "is-on" : "is-paused"}`} style={stag(i)} onClick={onOpen} title={c.last_error ?? undefined}>
      <span className="mv-cp-n">
        <span className="mv-cp-t"><i className="mv-cp-dot" /><b>{c.name}</b>{!on && <em className="mv-cp-st">Paused</em>}{c.last_error && <em className="mv-cp-st is-warn">{I.warn}Needs a look</em>}</span>
        <span className="mv-cp-who">
          {who.slice(0, 3).map((x) => <span key={x.k} className={x.maya ? "is-maya" : ""}>{x.maya ? I.search : I.list}<b>{x.name}</b>{x.n != null && <em>{fmtN(x.n)}</em>}</span>)}
          {who.length > 3 && <span className="is-more"><b>{`+${who.length - 3}`}</b></span>}
          {!who.length && <span className="is-none"><b>No list yet</b></span>}
        </span>
      </span>
      <span className="mv-cp-seq">
        <span className="mv-cp-l"><b>{at ? `E-mail ${at}` : "E-mail 1"}</b><em>{at ? `of ${max}` : "not sent yet"}</em>{vs.length > 0 && <u>{`Iteration ${liveK + 1}`}</u>}</span>
        <span className="mv-track" aria-hidden="true">{Array.from({ length: max }, (_, k) => <i key={k} className={k + 1 < at ? "is-done" : k + 1 === at ? "is-at" : ""} style={stag(k)} />)}</span>
        <em className="mv-cp-sub">{st?.last_sent_at ? `last sent ${fmtAgo(st.last_sent_at)} · ${fmtN(st.sent)} e-mails` : on ? "starts with the next send" : "—"}</em>
      </span>
      <span className="mv-cp-r">
        <b className={rate >= avg && rate > 0 ? "is-up" : ""}>{pct(rate)}</b>
        <span className="mv-cp-bar"><s style={{ ["--w" as string]: `${Math.min(100, rate * 400)}%` } as CSSProperties} />{avg > 0 && <i style={{ left: `${Math.min(100, avg * 400)}%` }} />}</span>
        <em>{`${fmtN(st?.replied ?? 0)} of ${fmtN(st?.people ?? 0)} people`}</em>
      </span>
      <span className={`mv-cp-d ${st?.demos ? "is-some" : ""}`}><b>{fmtN(st?.demos ?? 0)}</b><em>{st?.demos === 1 ? "demo" : "demos"}</em></span>
      <s className="mv-cp-go">{I.up}</s>
    </button>
  );
}
/** what her AI cost this month: hers against the company's limit, the last 30 days, what it went on */
const AI_WHAT: [RegExp, string][] = [[/prospect_web/, "Finding companies"], [/prospect/, "Who to find"], [/campaign|marketing_write/, "Writing e-mails"], [/autopilot/, "Automatic series"], [/agent|brain/, "Studies and answers"]];
function AiCard({ ai, replies30, ai30 }: { ai: AiSpend | null; replies30: number; ai30: number }) {
  const groups = (() => {
    const m = new Map<string, { eur: number; calls: number }>();
    (ai?.by ?? []).forEach((x) => { const k = AI_WHAT.find(([re]) => re.test(x.feature))?.[1] ?? "Other"; const g = m.get(k) ?? { eur: 0, calls: 0 }; g.eur += Number(x.eur) || 0; g.calls += Number(x.calls) || 0; m.set(k, g); });
    return [...m.entries()].map(([k, v]) => ({ k, ...v })).sort((a, b) => b.eur - a.eur);
  })();
  const top = Math.max(0.0001, ...groups.map((g) => g.eur));
  const lim = ai?.limit_eur ?? 0, mine = ai?.maya_eur ?? 0, rest = Math.max(0, (ai?.month_eur ?? 0) - mine);
  const toks = ai?.maya_tokens ?? 0;
  return (
    <section className="mv-card mv-ai" style={stag(3)}>
      <i className="mv-ai-glow" aria-hidden="true" />
      <header className="mv-h"><span className="mv-ai-ico">{I.coin}</span><b>My AI this month</b><span className="mv-grow" />{ai && <span className={`mv-tag ${ai.enabled ? "is-on" : ""}`}>{ai.enabled ? "On" : "Off"}</span>}</header>
      {!ai ? <p className="mv-empty">…</p> : (
        <>
          <div className="mv-ai-big"><b><Count v={mine} fmt={eur} /></b>{lim > 0 && <em>{`of ${eur(lim)}`}</em>}</div>
          {lim > 0 && (
            <div className="mv-ai-meter" title={`${AGENT.name}: ${eur(mine)} · the rest of your AI: ${eur(rest)} · limit ${eur(lim)}`}>
              <s className="is-me" style={{ width: `${Math.min(100, (mine / lim) * 100)}%` }} />
              <s className="is-rest" style={{ width: `${Math.min(100 - Math.min(100, (mine / lim) * 100), (rest / lim) * 100)}%` }} />
            </div>
          )}
          <div className="mv-ai-leg">
            <span><i className="is-me" />{AGENT.name}</span>
            {rest > 0 && <span><i className="is-rest" />{`Rest · ${eur(rest)}`}</span>}
            {lim > 0 && <span className="mv-grow" />}
            {lim > 0 && <span>{`${eur(Math.max(0, lim - mine - rest))} left`}</span>}
          </div>
          <div className="mv-ai-days"><Bars xs={(ai.days ?? []).map((x) => Number(x.eur) || 0)} /></div>
          <div className="mv-ai-by">
            {groups.length ? groups.map((g, k) => (
              <div key={g.k} style={stag(k)}><span><b>{g.k}</b><em>{`${fmtN(g.calls)} ${g.calls === 1 ? "call" : "calls"}`}</em></span><u><s style={{ ["--w" as string]: `${(g.eur / top) * 100}%` } as CSSProperties} /></u><strong>{eur(g.eur)}</strong></div>
            )) : <p className="mv-empty">No AI used this month yet.</p>}
          </div>
          <footer className="mv-ai-f">
            <span><b>{toks >= 1e6 ? `${(toks / 1e6).toFixed(1)}M` : toks >= 1e3 ? `${Math.round(toks / 1e3)}k` : fmtN(toks)}</b>tokens</span>
            <span><b>{fmtN(ai.maya_calls)}</b>calls</span>
            <span title="My AI of the last 30 days for each reply of the last 30 days"><b>{replies30 ? eur(ai30 / replies30) : "—"}</b>per reply</span>
          </footer>
        </>
      )}
    </section>
  );
}

/* ---------- pieces ---------- */
/** the card under the pointer leans towards it a little, and a soft light follows (CSS reads --rx --ry --mx --my) */
function tilt(e: RMouseEvent<HTMLDivElement>) {
  const el = (e.target as HTMLElement).closest<HTMLElement>(".mv-card, .mv-tile, .mv-lime");
  if (!el) return;
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  const k = el.classList.contains("mv-card") ? 1.6 : 5;
  el.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`); el.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
  el.style.setProperty("--rx", `${((0.5 - y) * k).toFixed(2)}deg`); el.style.setProperty("--ry", `${((x - 0.5) * k).toFixed(2)}deg`);
}
/** a number that counts up when it appears */
function Count({ v, fmt = (x: number) => fmtN(x) }: { v: number; fmt?: (x: number) => string }) {
  const [x, setX] = useState(0);
  useEffect(() => {
    if (!Number.isFinite(v)) return;
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) { setX(v); return; }
    let raf = 0; const t0 = performance.now(), D = 900;
    const step = (t: number) => { const k = Math.min(1, (t - t0) / D); setX(v * (1 - Math.pow(1 - k, 3))); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [v]);
  return <>{fmt(x)}</>;
}
function Tile({ i, label, value, fmt, foot, lime, children }: { i: number; label: string; value: number; fmt: (x: number) => string; foot: string; lime?: boolean; children?: ReactNode }) {
  return (
    <div className={`mv-tile ${lime ? "is-lime" : ""}`} style={stag(i)}>
      <span className="mv-tile-l">{label}</span>
      <b><Count v={value} fmt={fmt} /></b>
      <em>{foot}</em>
      <div className="mv-tile-v">{children}</div>
    </div>
  );
}
function Bars({ xs }: { xs: number[] }) {
  const max = Math.max(1, ...xs);
  return <span className="mv-bars">{xs.map((x, k) => <i key={k} style={{ ["--h" as string]: `${Math.max(10, (x / max) * 100)}%`, ["--i" as string]: k } as CSSProperties} className={k === xs.length - 1 ? "is-last" : ""} />)}</span>;
}
function Ring({ v, small }: { v: number; small?: boolean }) {
  const r = 22, c = 2 * Math.PI * r, k = Math.max(0, Math.min(1, v));
  return (
    <svg className={`mv-ring ${small ? "is-small" : ""}`} viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r={r} className="mv-ring-bg" />
      <circle cx="28" cy="28" r={r} className="mv-ring-fg" style={{ strokeDasharray: c, ["--off" as string]: c * (1 - k), ["--c" as string]: c } as CSSProperties} />
    </svg>
  );
}
type Metric = "sent" | "open" | "reply";
function Chart({ months, avg }: { months: { k: string; sent: number; open: number; reply: number }[]; avg: { open: number; reply: number } }) {
  const [m, setM] = useState<Metric>("open");
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 640, h: 220 });
  useEffect(() => {
    const el = box.current; if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => { const r = e.contentRect; if (r.width > 0 && r.height > 0) setSize({ w: Math.round(r.width), h: Math.round(r.height) }); });
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const W = size.w, H = size.h, n = months.length;
  const vals = months.map((x) => x[m]);
  const max = Math.max(...vals, m === "open" ? avg.open : m === "reply" ? avg.reply : 0, 0.0001) * 1.15;
  const X = (k: number) => (n > 1 ? 24 + (k / (n - 1)) * (W - 48) : W / 2);
  const Y = (v: number) => H - 10 - (v / max) * (H - 78);
  const pts = vals.map((v, k) => [X(k), Y(v)] as const);
  const path = pts.reduce((s, [x, y], k) => {
    if (!k) return `M${x} ${y}`;
    const [x0, y0] = pts[k - 1], cx = (x0 + x) / 2;
    return `${s} C${cx} ${y0} ${cx} ${y} ${x} ${y}`;
  }, "");
  const peak = vals.indexOf(Math.max(...vals));
  const at = hover ?? peak;
  const fmt = (v: number) => (m === "sent" ? fmtN(v) : pct(v));
  const label = (k: string) => new Date(`${k}-15`).toLocaleDateString("en-GB", { month: "short" });
  const avgV = m === "open" ? avg.open : m === "reply" ? avg.reply : null;
  if (!n) return <><header className="mv-h"><b>How your e-mails go</b></header><p className="mv-empty">No campaigns sent yet.</p></>;
  return (
    <>
      <header className="mv-h">
        <b>How your e-mails go</b><span className="mv-grow" />
        <div className="mv-seg" role="tablist">
          {(["open", "reply", "sent"] as Metric[]).map((k) => <button key={k} type="button" role="tab" aria-selected={m === k} className={m === k ? "is-on" : ""} onClick={() => setM(k)}>{k === "open" ? "Opens" : k === "reply" ? "Replies" : "E-mails"}</button>)}
        </div>
      </header>
      <div className="mv-plot" ref={box} onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true" key={m}>
          <defs><linearGradient id="mvFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c6ec2e" stopOpacity="0.35" /><stop offset="1" stopColor="#c6ec2e" stopOpacity="0" /></linearGradient></defs>
          {avgV != null && <line x1="0" x2={W} y1={Y(avgV)} y2={Y(avgV)} className="mv-plot-avg" />}
          <path d={`${path} L${X(n - 1)} ${H} L${X(0)} ${H} Z`} fill="url(#mvFill)" className="mv-plot-area" />
          <path d={path} className="mv-plot-line" pathLength={1} />
          {n > 0 && <line x1={X(at)} x2={X(at)} y1={Y(vals[at])} y2={H} className="mv-plot-drop" />}
        </svg>
        {n > 0 && (
          <span className="mv-plot-pt" style={{ left: `${(X(at) / W) * 100}%`, top: `${(Y(vals[at]) / H) * 100}%` }}>
            <i /><b>{fmt(vals[at])}</b>
          </span>
        )}
        <div className="mv-plot-hit">{months.map((x, k) => <span key={x.k} onMouseEnter={() => setHover(k)} />)}</div>
      </div>
      <div className="mv-x">{months.map((x, k) => <span key={x.k} className={k === at ? "is-on" : ""} style={{ left: `${(X(k) / W) * 100}%` }} onMouseEnter={() => setHover(k)}>{label(x.k)}</span>)}</div>
    </>
  );
}
function Learned({ items, tone, title, empty }: { items: { title: string; detail: string; evidence?: string }[]; tone: "good" | "bad"; title: string; empty: string }) {
  return (
    <div className={`mv-learned is-${tone}`}>
      <small><i>{tone === "good" ? I.up : I.down}</i>{title}</small>
      {items.length ? items.map((x, i) => (
        <div key={i} className="mv-learned-r" style={stag(i)} title={`${x.detail}${x.evidence ? `\n${x.evidence}` : ""}`}>
          <b>{x.title}</b><span>{x.detail}</span>
        </div>
      )) : <p className="mv-empty">{empty}</p>}
    </div>
  );
}
function Avatar({ busy }: { busy?: boolean }) {
  return (
    <span className={`ma-ava ${busy ? "is-busy" : ""}`} aria-hidden="true">
      <i className="ma-ava-ring" />
      <b>{AGENT.initial}</b>
      <u className="ma-ava-dot" />
    </span>
  );
}
const kindIco = (k: Move["kind"]) => (k === "series" ? I.loop : k === "campaign" ? I.mail : I.wrench);
const KIND_L: Record<Move["kind"], string> = { series: "Automatic series", campaign: "One campaign", fix: "Fix" };
function Heat({ an }: { an: Analysis }) {
  const cells = new Map(an.grid.map((g) => [`${g.dow}:${g.band}`, g]));
  const vals = an.grid.filter((g) => g.n >= 40).map((g) => g.open);
  const lo = Math.min(...vals, 1), hi = Math.max(...vals, 0);
  if (!vals.length) return <p className="mv-empty">Not enough e-mails yet.</p>;
  return (
    <div className="mv-heat">
      <span />{BANDS.map((b) => <em key={b.label}>{b.label.replace("Before ", "<").replace("After ", ">")}</em>)}
      {[1, 2, 3, 4, 5, 6, 7].map((d) => (
        <div key={d} className="mv-heat-r">
          <em>{DOW[d]}</em>
          {BANDS.map((_, b) => {
            const g = cells.get(`${d}:${b}`);
            const ok = g && g.n >= 40;
            const k = ok ? (g!.open - lo) / Math.max(0.0001, hi - lo) : 0;
            const best = an.best && an.best.dow === d && an.best.band === b;
            return <i key={b} className={`${ok ? "" : "is-none"} ${best ? "is-best" : ""}`} style={{ ["--k" as string]: k.toFixed(2), ["--d" as string]: d + b } as CSSProperties} title={ok ? `${DOW_LONG[d]} ${BANDS[b].label}: ${pct(g!.open, 0)} open · ${fmtN(g!.n)} e-mails` : "Too few e-mails"}>{best ? I.check : null}</i>;
          })}
        </div>
      ))}
    </div>
  );
}
