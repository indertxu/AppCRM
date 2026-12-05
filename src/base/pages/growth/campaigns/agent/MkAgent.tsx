/* =====================================================================
   BASE: a copy of Enterprise's src/components/pages/contacts/agent/MkAgent.tsx (2026-12-05, imports adjusted) — keep them the same.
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
   ===================================================================== */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../../../components/api/supabase";
import { analyze, historyForAi, flopScore, pct, pp, DOW, DOW_LONG, BANDS, type Analysis, type BAgg, type BCampaign, type BList, type BTpl, type Insights } from "./brainEngine";
import { fmtSend, madridToday, scheduleText, type SeriesSchedule } from "../series/series";
import type { SeriesRow } from "../series/MkSeries";
import "./MkAgent.css";

export const AGENT = { name: "Maya", role: "Your marketing team", initial: "M" };

/* ---------- what Marketing gives her ---------- */
export type AgentGo = "audiences" | "templates" | "workflows" | "forms" | "series" | "campaigns" | "prospect" | "inbound";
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
interface SeriesLite { id: string; name: string; status: string; ai: boolean; brief: string | null; schedule: SeriesSchedule; next_at: string | null; sent_count: number; form: { on?: boolean; mode?: string } | null; last_error: string | null; list_id: string | null }

const P = (d: ReactNode, s = 16) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  spark: P(<><path d="M12 3l1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></>),
  loop: P(<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4" />),
  mail: P(<><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></>),
  wrench: P(<path d="M14.5 6.5a4 4 0 0 0 5 5L13 18a2.1 2.1 0 0 1-3-3zM14.5 6.5 17 4l3 3-2.5 2.5" />),
  form: P(<><rect x="5" y="3.5" width="14" height="17" rx="2.5" /><path d="M9 8h6M9 12h6M9 16h3" /></>),
  clock: P(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
  people: P(<><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /><path d="M16 4.8a3 3 0 0 1 0 6M18 14.8c1.9.7 3 2.4 3 5.2" /></>),
  up: P(<path d="M7 17 17 7M9 7h8v8" />), down: P(<path d="M7 7l10 10M17 9v8H9" />),
  arrow: P(<path d="M5 12h14M13 6l6 6-6 6" />), send: P(<path d="M21 3 10 14M21 3l-7 18-4-7-7-4z" />),
  x: P(<path d="M18 6 6 18M6 6l12 12" />), warn: P(<><path d="M12 4 2.5 20h19z" /><path d="M12 10v4.5M12 17.5h.01" /></>),
  check: P(<path d="M5 12.5l4.5 4.5L19 7.5" />), eye: P(<><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>),
  trophy: P(<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8" />),
  chat: P(<path d="M4 5h16v11H9l-5 4z" />),
};
const fmtN = (n: number) => Math.round(n).toLocaleString("en-GB");
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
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
export default function MkAgent({ w }: { w: AgentWorld }) {
  const [tpls, setTpls] = useState<BTpl[]>([]);
  const [ins, setIns] = useState<Insights | null>(null);
  const [series, setSeries] = useState<SeriesLite[]>([]);
  const [note, setNote] = useState<Note | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [aiOn, setAiOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<"study" | "ask" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [thread, setThread] = useState<Turn[]>([]);
  const [allMoves, setAllMoves] = useState(false);
  const [team, setTeam] = useState<{ plans: number; on: number; found: number; imported: number; leads: number } | null>(null);
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(DISMISS_KEY) ?? "[]"); } catch { return []; } });
  const hide = (k: string) => { const xs = [...hidden, k]; setHidden(xs); try { localStorage.setItem(DISMISS_KEY, JSON.stringify(xs.slice(-60))); } catch { /* private mode */ } };

  useEffect(() => {
    let live = true;
    Promise.all([
      supabase.from("mk_templates").select("id, name, subject, preheader, used_count").order("updated_at", { ascending: false }),
      supabase.rpc("mk_insights"),
      supabase.from("mk_recurring").select("id, name, status, ai, brief, schedule, next_at, sent_count, form, last_error, list_id").order("created_at", { ascending: false }),
      supabase.from("mk_brain_notes").select("id, version, body, basis, created_at").eq("kind", "agent").order("created_at", { ascending: false }).limit(1),
      supabase.functions.invoke("ai-gateway", { body: { action: "status" } }),
    ]).then(([t, r, s, n, st]: any[]) => {
      if (!live) return;
      setTpls((t.data ?? []) as BTpl[]);
      if (!r.error) setIns(r.data as Insights);
      setSeries(((s.data ?? []) as any[]).filter((x) => x.status !== "ended" && x.status !== "done"));
      setNote(((n.data ?? []) as any[])[0] ?? null);
      setAiOn(!!st?.data?.allowance?.allowed && !!st?.data?.has_key);
      setLoaded(true);
    }, () => live && setLoaded(true));
    // what she runs besides the series (SQL 185): her prospecting plans this month, and the form answers of the last 30 days
    const m0 = (() => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); })();
    const cnt = (b: any) => Promise.resolve(b).then((r: any) => r?.count ?? 0, () => 0);
    Promise.all([
      Promise.resolve(supabase.from("mk_prospect_plans").select("status")).then((r: any) => (r?.data ?? []) as { status: string }[], () => []),
      cnt(supabase.from("mk_prospects").select("id", { count: "exact", head: true }).gte("found_at", m0)),
      cnt(supabase.from("mk_prospects").select("id", { count: "exact", head: true }).gte("imported_at", m0)),
      cnt(supabase.from("mk_form_responses").select("id", { count: "exact", head: true }).gte("created_at", new Date(Date.now() - 30 * 864e5).toISOString())),
    ]).then(([plans, found, imported, leads]) => { if (live) setTeam({ plans: plans.length, on: plans.filter((p) => p.status === "active").length, found, imported, leads }); });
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
  const answers = w.forms.reduce((s, f) => s + (f.response_count || 0), 0);
  const seriesCamps = w.campaigns.filter((c) => c.recurring_id);
  const seriesAnswers = (() => { const ids = new Set(seriesCamps.map((c) => c.form_id).filter(Boolean)); return w.forms.filter((f) => ids.has(f.id)).reduce((s, f) => s + (f.response_count || 0), 0); })();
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
  const tools = (
    <div className="em-tools ma-tools">
      <span className={`ma-state ${busy ? "is-busy" : ""}`}><i />{busy ? busyLabel : active.length ? `Running ${active.length} series` : "Ready"}</span>
      <button type="button" className="ma-btn is-go" onClick={() => void doStudy()} disabled={!!busy || aiOn === false || !an.cms.length} title={aiOn === false ? "AI is switched off for your company (Superadmin › AI)" : undefined}>
        {I.spark}<span>{!note ? "Study my marketing" : since.length ? `Study ${since.length} new campaign${since.length === 1 ? "" : "s"}` : "Study again"}</span>
      </button>
    </div>
  );

  if (!loaded) return <div className="mkx-page ma"><div className="ma-wait"><Avatar busy /><span>{AGENT.name} is reading your marketing…</span></div></div>;

  const winners = [...an.cms].sort((a, b) => b.idx - a.idx).slice(0, 3);
  const flops = [...an.cms].sort((a, b) => flopScore(a) - flopScore(b)).slice(0, 3);
  const heads = study?.headline || (an.ok
    ? `I measured ${an.cms.length} campaigns and ${fmtN(delivered)} e-mails: ${pct(an.avg.open, 0)} open, ${pct(an.avg.reply)} reply.${an.best ? ` Your best moment is ${DOW_LONG[an.best.dow]} ${BANDS[an.best.band].label}.` : ""}`
    : "There isn't much sent yet to learn from — let's start a series and I'll learn as it goes.");

  return (
    <div className="mkx-page ma">
      {w.bar && createPortal(tools, w.bar)}

      {/* 1 · her desk (who she is, what she sees, ask her) | the four numbers */}
      <section className="ma-row ma-r1">
        <div className="ma-card ma-desk" style={stag(0)}>
          <div className="ma-desk-top">
            <Avatar busy={!!busy} />
            <div className="ma-desk-x">
              <span className="ma-me-n"><b>{AGENT.name}</b><em>{AGENT.role} · works 24/7</em></span>
              <div className="ma-say">
                <small>{hello()}{w.me.company ? `, ${w.me.company}` : ""}</small>
                <p>{heads}</p>
              </div>
              <span className="ma-mem">
                {note ? <>{I.check}{`Study v${note.version} · ${fmtDay(note.created_at)}`}{since.length ? <b>{` · ${since.length} new since`}</b> : " · up to date"}</> : <>{I.eye}From your numbers{aiOn ? " — not studied with the AI yet" : ""}</>}
              </span>
            </div>
          </div>
          {(aiOn === false || err) && <p className={`ma-off ${err ? "is-err" : ""}`}>{I.warn}<span>{err ?? "My AI is off for your company (Superadmin › AI) — until then I work from the numbers alone."}</span></p>}
          <div className="ma-ask-in">
            <span className="ma-ask-ava">{I.chat}</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Ask ${AGENT.name} — “What should I send CFOs in Portugal this month?”`}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void doAsk(); } }} disabled={aiOn === false} />
            <button type="button" className="ma-btn is-go" onClick={() => void doAsk()} disabled={!q.trim() || !!busy || aiOn === false}>{I.send}<span>Ask</span></button>
          </div>
          <div className="ma-chips">
            {["Plan my next month of e-mail", "Who should I write to more?", "Why do some campaigns flop?"].map((x) => <button key={x} type="button" onClick={() => void doAsk(x)} disabled={!!busy || aiOn === false}>{x}</button>)}
          </div>
        </div>
        <div className="ma-kpis4">
          <Kpi i={1} ico={I.mail} label="E-mails delivered" v={fmtN(delivered)} sub={`${an.cms.length} campaigns`} />
          <Kpi i={2} ico={I.eye} label="Open rate" v={pct(an.avg.open)} sub={`click ${pct(an.avg.click)}`} />
          <Kpi i={3} ico={I.chat} label="Reply rate" v={pct(an.avg.reply)} sub="per delivered e-mail" />
          <Kpi i={4} ico={I.form} label="Form answers" v={fmtN(answers)} sub={seriesAnswers ? `${fmtN(seriesAnswers)} from series` : `${w.forms.length} forms`} lime />
        </div>
      </section>

      {thread.length > 0 && (
        <section className="ma-card ma-thread" style={stag(1)}>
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
          <button type="button" className="ma-link is-end" onClick={() => setThread([])}>Close</button>
        </section>
      )}

      {/* 2 · what she would do — one row, same height */}
      <section className="ma-sec" style={stag(2)}>
        <header className="ma-h">
          <b>What I'd do next</b><em>{study ? "From my study and your numbers" : "From your numbers — study them with me for more"}</em>
          <span className="ma-grow" />
          {moves.length > 3 && <button type="button" className="ma-link" onClick={() => setAllMoves((x) => !x)}>{allMoves ? "Fewer" : `${moves.length - 3} more idea${moves.length - 3 === 1 ? "" : "s"}`}{I.arrow}</button>}
        </header>
        {moves.length ? (
          <div className="ma-moves" style={{ ["--n" as string]: Math.min(3, moves.length) } as CSSProperties}>
            {(allMoves ? moves : moves.slice(0, 3)).map((m, i) => <MoveCard key={m.key} m={m} i={i} lists={w.lists} onDo={() => act(m)} onHide={() => hide(m.key)} />)}
          </div>
        ) : <p className="ma-empty">Nothing pressing — your series are running. I'll tell you when something changes.</p>}
      </section>

      {/* 3 · what she learned + when to send — three equal cards */}
      <section className="ma-row ma-r3" style={stag(3)}>
        <Card cls="is-good" ico={I.up} title="What's working" sub={study ? "My study" : "Measured"}>
          <Lines items={(study?.wins?.length ? study.wins : goodD.map((d) => ({ title: d.label, detail: `${pp(d.dOpen)} opens, ${pp(d.dReply)} replies`, evidence: `${d.n} campaigns · ${fmtN(d.people)} e-mails` }))).slice(0, 3)} empty="Not enough campaigns yet to tell." tone="good" />
        </Card>
        <Card cls="is-bad" ico={I.down} title="What's not" sub={study?.watch?.length ? `${study.watch.length} to watch` : study ? "My study" : "Measured"}>
          <Lines items={[...(study?.flops?.length ? study.flops : badD.map((d) => ({ title: d.label, detail: `${pp(d.dOpen)} opens, ${pp(d.dReply)} replies`, evidence: `${d.n} campaigns · ${fmtN(d.people)} e-mails` }))), ...(study?.watch ?? []).map((x) => ({ title: "Watch", detail: x }))].slice(0, 3)} empty="Nothing clearly hurting your e-mails." tone="bad" />
        </Card>
        <Card ico={I.clock} title="Best moment" sub="Opens by day and time (Madrid)">
          <Heat an={an} />
        </Card>
      </section>

      {/* 4 · who, which, and what she runs — three equal cards */}
      <section className="ma-row ma-r3" style={stag(4)}>
        <Card ico={I.people} title="Who answers" sub="By role · the line is your average">
          <Who an={an} />
        </Card>
        <Card ico={I.trophy} title="Winners and flops" sub="Engagement index · 100 = average">
          {an.cms.length ? (
            <div className="ma-wf">
              {winners.map((m) => <button key={m.c.id} type="button" className="is-win" onClick={() => w.openCampaign(m.c.id)}><b>{m.idx}</b><span><i>{m.c.name}</i><em>{pct(m.open, 0)} open · {pct(m.reply)} reply</em></span></button>)}
              {flops.map((m) => <button key={m.c.id} type="button" className="is-flop" onClick={() => w.openCampaign(m.c.id)}><b>{m.idx}</b><span><i>{m.c.name}</i><em>{m.flags.find((f) => f.tone === "bad")?.label ?? `${pct(m.open, 0)} open`}</em></span></button>)}
            </div>
          ) : <p className="ma-empty">No campaigns sent yet.</p>}
        </Card>
        <Card cls="is-team" ico={I.spark} title="What I'm doing for you" sub="By myself, every day">
          <div className="ma-team">
            <button type="button" onClick={() => w.go("series")}>
              <i>{I.loop}</i><span><b>Automatic series</b><em>{active.length ? `${active.length} on · next ${Number.isFinite(nextSend) ? fmtSend(nextSend) : "—"}` : series.length ? `${series.length} set up · none on` : "None yet — pick an idea above"}</em></span><u>{active.length}</u>
            </button>
            <button type="button" onClick={() => w.go("prospect")}>
              <i>{I.people}</i><span><b>Find people</b><em>{team ? (team.on ? `On · ${fmtN(team.imported)} imported this month` : team.plans ? "Set up · not on" : "Not set up yet") : "…"}</em></span><u>{team ? fmtN(team.found) : "—"}</u>
            </button>
            <button type="button" onClick={() => w.go("inbound")}>
              <i>{I.form}</i><span><b>Inbound leads</b><em>{team ? `${fmtN(team.leads)} answers in 30 days` : "…"}</em></span><u>{team ? fmtN(team.leads) : "—"}</u>
            </button>
          </div>
        </Card>
      </section>
    </div>
  );
}

/* ---------- pieces ---------- */
function Card({ cls = "", ico, title, sub, children }: { cls?: string; ico: ReactNode; title: string; sub: string; children: ReactNode }) {
  return (
    <section className={`ma-card ma-box ${cls}`}>
      <header className="ma-ch"><i>{ico}</i><span><b>{title}</b><em>{sub}</em></span></header>
      <div className="ma-box-b">{children}</div>
    </section>
  );
}
function Lines({ items, empty, tone }: { items: { title: string; detail: string; evidence?: string }[]; empty: string; tone: "good" | "bad" }) {
  if (!items.length) return <p className="ma-empty">{empty}</p>;
  return (
    <ul className={`ma-lines is-${tone}`}>
      {items.map((x, i) => <li key={i} style={stag(i)}><i /><span><b>{x.title}</b><em>{x.detail}</em>{x.evidence && <small>{x.evidence}</small>}</span></li>)}
    </ul>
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
function Kpi({ i, ico, label, v, sub, lime }: { i: number; ico: ReactNode; label: string; v: string; sub: string; lime?: boolean }) {
  return <div className={`ma-kpi ${lime ? "is-lime" : ""}`} style={stag(i)}><span>{ico}{label}</span><b>{v}</b><em>{sub}</em></div>;
}
const kindIco = (k: Move["kind"]) => (k === "series" ? I.loop : k === "campaign" ? I.mail : I.wrench);
const KIND_L: Record<Move["kind"], string> = { series: "Automatic series", campaign: "One campaign", fix: "Fix" };
function MoveCard({ m, i, lists, onDo, onHide }: { m: Move; i: number; lists: BList[]; onDo: () => void; onHide: () => void }) {
  const s = m.series;
  const sched = s ? scheduleText({ kind: "every", n: s.every, unit: s.unit, days: s.days, time: s.time }) : null;
  const list = s?.list_id ? lists.find((l) => l.id === s.list_id)?.name : null;
  return (
    <article className={`ma-move is-${m.kind}`} style={stag(i)}>
      <header>
        <i className="ma-move-ico">{kindIco(m.kind)}</i>
        <span><em>{KIND_L[m.kind]}{m.by === "ai" ? ` · ${AGENT.name}'s idea` : " · measured"}</em><b>{m.title}</b></span>
        <span className={`ma-imp is-${m.impact}`}>{m.impact}</span>
        <button type="button" className="ma-x" onClick={onHide} aria-label="Not now" title="Not now">{I.x}</button>
      </header>
      <p>{m.why}</p>
      {m.evidence && <p className="ma-ev">{m.evidence}</p>}
      {s && (
        <div className="ma-move-tags">
          <span>{I.clock}{sched}</span>
          <span>{I.people}{list ?? "A new audience each time"} · ≤{s.max_per_send}</span>
          {s.form && <span className="is-lime">{I.form}A form in every e-mail</span>}
        </div>
      )}
      <footer>
        <button type="button" className="ma-btn is-go" onClick={onDo}>
          {m.kind === "series" ? <>{I.loop}<span>Set it up</span></> : m.kind === "campaign" ? <>{I.mail}<span>Write it</span></> : <>{I.arrow}<span>Go to {m.go === "series" ? "the series" : m.go ?? "it"}</span></>}
        </button>
        {m.kind === "series" && <em>You check it and switch it on</em>}
      </footer>
    </article>
  );
}
function Heat({ an }: { an: Analysis }) {
  const cells = new Map(an.grid.map((g) => [`${g.dow}:${g.band}`, g]));
  const vals = an.grid.filter((g) => g.n >= 40).map((g) => g.open);
  const lo = Math.min(...vals, 1), hi = Math.max(...vals, 0);
  if (!vals.length) return <p className="ma-empty">Not enough e-mails yet.</p>;
  return (
    <div className="ma-heat">
      <span />{BANDS.map((b) => <em key={b.label}>{b.label.replace("Before ", "<").replace("After ", ">")}</em>)}
      {[1, 2, 3, 4, 5, 6, 7].map((d) => (
        <div key={d} className="ma-heat-r">
          <em>{DOW[d]}</em>
          {BANDS.map((_, b) => {
            const g = cells.get(`${d}:${b}`);
            const ok = g && g.n >= 40;
            const k = ok ? (g!.open - lo) / Math.max(0.0001, hi - lo) : 0;
            const best = an.best && an.best.dow === d && an.best.band === b;
            return <i key={b} className={`${ok ? "" : "is-none"} ${best ? "is-best" : ""}`} style={{ ["--k" as string]: k.toFixed(2) } as CSSProperties} title={ok ? `${DOW_LONG[d]} ${BANDS[b].label}: ${pct(g!.open, 0)} open · ${fmtN(g!.n)} e-mails` : "Too few e-mails"} />;
          })}
        </div>
      ))}
      {an.best && <p className="ma-heat-best">{I.check}Best: <b>{DOW_LONG[an.best.dow]} {BANDS[an.best.band].label}</b> · {pct(an.best.open, 0)} open</p>}
    </div>
  );
}
function Who({ an }: { an: Analysis }) {
  const rows = (an.segments.position ?? []).filter((x) => x.n >= 120).sort((a, b) => (b.open + 4 * b.reply) - (a.open + 4 * a.reply)).slice(0, 5);
  if (!rows.length) return <p className="ma-empty">Fill in your contacts' roles to see who answers.</p>;
  const max = Math.max(...rows.map((r) => r.open), an.avg.open, 0.01);
  return (
    <div className="ma-who">
      {rows.map((r, i) => (
        <div key={r.k} className="ma-who-r" style={stag(i)}>
          <span><b>{r.k}</b><em>{fmtN(r.n)} e-mails · {pct(r.reply)} reply</em></span>
          <i><u style={{ width: `${(r.open / max) * 100}%` }} /><s style={{ left: `${(an.avg.open / max) * 100}%` }} /></i>
          <b className={r.open >= an.avg.open ? "is-up" : "is-down"}>{pct(r.open, 0)}</b>
        </div>
      ))}
    </div>
  );
}
