/* =====================================================================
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
export type AgentGo = "audiences" | "templates" | "workflows" | "forms" | "series" | "campaigns";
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

  const shownMoves = allMoves ? moves : moves.slice(0, 3);
  const learnedWins = study?.wins?.length ? study.wins : goodD.map((d) => ({ title: d.label, detail: `${pp(d.dOpen)} opens, ${pp(d.dReply)} replies`, evidence: `${d.n} campaigns` }));
  const learnedFlops = study?.flops?.length ? study.flops : badD.map((d) => ({ title: d.label, detail: `${pp(d.dOpen)} opens, ${pp(d.dReply)} replies`, evidence: `${d.n} campaigns` }));

  return (
    <div className="mkx-page ma mz">
      {w.bar && createPortal(tools, w.bar)}

      {/* 1 · Maya: what she sees, and ask her */}
      <section className="mz-hero" style={stag(0)}>
        <div className="mz-me">
          <Avatar busy={!!busy} />
          <div className="mz-me-x">
            <div className="mz-me-n"><b>{AGENT.name}</b><em>{AGENT.role}</em></div>
            <small className="mz-hello">{hello()}{w.me.company ? `, ${w.me.company}` : ""}</small>
            <p className="mz-say">{heads}</p>
            <div className="mz-facts">
              <span>{I.mail}<b>{fmtN(delivered)}</b><em>{`e-mails in ${an.cms.length} campaigns`}</em></span>
              <span className={active.length ? "is-lime" : ""}>{I.loop}<b>{active.length}</b><em>{Number.isFinite(nextSend) ? `series on · next ${fmtSend(nextSend)}` : "series on"}</em></span>
              <span>{I.form}<b>{fmtN(answers)}</b><em>form answers</em></span>
              <span className="is-mem">{note ? <>{I.check}<em>{since.length ? `Study v${note.version} · ${fmtDay(note.created_at)} · ${since.length} new since` : `Study v${note.version} · ${fmtDay(note.created_at)} · up to date`}</em></> : <>{I.eye}<em>Measured from your numbers</em></>}</span>
            </div>
            {aiOn === false && <p className="ma-off">{I.warn}<span>My AI is switched off for your company — a platform administrator switches it on in Superadmin › AI. Until then I propose moves from the numbers, and AI series can't write their e-mails.</span></p>}
            {err && <p className="ma-off is-err">{I.warn}<span>{err}</span></p>}
          </div>
        </div>
        <div className="mz-ask">
          <label htmlFor="mz-q"><b>{`Ask ${AGENT.name}`}</b><em>She answers with your numbers</em></label>
          <div className="mz-ask-in">
            <textarea id="mz-q" rows={2} value={q} onChange={(e) => setQ(e.target.value)} placeholder="What should I send CFOs in Portugal this month?"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void doAsk(); } }} disabled={aiOn === false} />
            <button type="button" className="ma-btn is-go" onClick={() => void doAsk()} disabled={!q.trim() || !!busy || aiOn === false} aria-label="Ask">{I.send}</button>
          </div>
          <div className="mz-chips">
            {["Why do some campaigns flop?", "Plan my next month of e-mail", "Who should I write to more?"].map((x) => <button key={x} type="button" onClick={() => void doAsk(x)} disabled={!!busy || aiOn === false}>{x}</button>)}
          </div>
        </div>
      </section>

      {thread.length > 0 && (
        <section className="mz-card mz-thread" style={stag(1)}>
          {thread.slice(-4).map((t, i) => (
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
        </section>
      )}

      {/* 2 · what she would do */}
      <section className="mz-sec" style={stag(2)}>
        <header className="mz-h">
          <span className="mz-h-n">1</span>
          <div><b>What I'd do next</b><em>{study ? "From my study and your numbers" : "From your numbers — study them with me for more"}</em></div>
          {moves.length > 3 && <button type="button" className="ma-link" onClick={() => setAllMoves((v) => !v)}>{allMoves ? "Show fewer" : `See all ${moves.length}`}{I.arrow}</button>}
        </header>
        {moves.length ? (
          <div className="mz-moves">{shownMoves.map((m, i) => <MoveCard key={m.key} m={m} i={i} lists={w.lists} onDo={() => act(m)} onHide={() => hide(m.key)} />)}</div>
        ) : <p className="ma-empty">Nothing pressing — your series are running. I'll tell you when something changes.</p>}
      </section>

      {/* 3 · what she learned */}
      <section className="mz-sec" style={stag(3)}>
        <header className="mz-h">
          <span className="mz-h-n">2</span>
          <div><b>What I've learned</b><em>{study ? `My study v${note!.version} · ${fmtDay(note!.created_at)}` : "Measured from your numbers"}</em></div>
        </header>
        <div className="mz-learn">
          <div className="mz-card mz-list is-good">
            <h4>{I.up}What's working</h4>
            <ul>{learnedWins.slice(0, 4).map((x, i) => <li key={i}><b>{x.title}</b><span>{x.detail}</span>{x.evidence && <em>{x.evidence}</em>}</li>)}
              {!learnedWins.length && <li className="is-none">Not enough campaigns yet to tell.</li>}</ul>
          </div>
          <div className="mz-card mz-list is-bad">
            <h4>{I.down}What's not</h4>
            <ul>{learnedFlops.slice(0, 4).map((x, i) => <li key={i}><b>{x.title}</b><span>{x.detail}</span>{x.evidence && <em>{x.evidence}</em>}</li>)}
              {!learnedFlops.length && <li className="is-none">Nothing clearly hurting your e-mails.</li>}</ul>
            {!!study?.watch?.length && <div className="mz-watch">{study.watch.map((x, i) => <span key={i}>{I.warn}{x}</span>)}</div>}
          </div>
        </div>
        {!!study?.changes?.length && (
          <div className="mz-changes"><small>{I.loop}Since my last study</small>{study.changes.map((c, i) => <span key={i} className={`is-${c.kind}`}><b>{CHG_L[c.kind] ?? c.kind}</b>{c.text}</span>)}</div>
        )}
      </section>

      {/* 4 · the numbers behind it */}
      <section className="mz-sec" style={stag(4)}>
        <header className="mz-h">
          <span className="mz-h-n">3</span>
          <div><b>Your numbers</b><em>When to send, who answers, what won and what flopped</em></div>
        </header>
        <div className="mz-three">
          <div className="mz-card">
            <h4>{I.clock}Best moment<em>Opens by day and time · Madrid</em></h4>
            <Heat an={an} />
          </div>
          <div className="mz-card">
            <h4>{I.people}Who answers<em>Open rate by role · line = your average</em></h4>
            <Who an={an} />
          </div>
          <div className="mz-card">
            <h4>{I.trophy}Winners and flops<em>100 = your average</em></h4>
            {an.cms.length ? (
              <div className="mz-wf">
                {winners.map((m) => <button key={m.c.id} type="button" className="is-win" onClick={() => w.openCampaign(m.c.id)}><b>{m.idx}</b><span><i>{m.c.name}</i><em>{`${pct(m.open, 0)} open · ${pct(m.reply)} reply`}</em></span></button>)}
                <hr />
                {flops.map((m) => <button key={m.c.id} type="button" className="is-flop" onClick={() => w.openCampaign(m.c.id)}><b>{m.idx}</b><span><i>{m.c.name}</i><em>{m.flags.find((f) => f.tone === "bad")?.label ?? `${pct(m.open, 0)} open`}</em></span></button>)}
              </div>
            ) : <p className="ma-empty">No campaigns sent yet.</p>}
          </div>
        </div>
      </section>

      {/* 5 · what she runs */}
      <section className="mz-sec" style={stag(5)}>
        <header className="mz-h">
          <span className="mz-h-n">4</span>
          <div><b>What I'm running</b><em>Automatic series — they write and send themselves</em></div>
          <button type="button" className="ma-link" onClick={() => w.go("series")}>All series{I.arrow}</button>
        </header>
        {series.length ? (
          <div className="mz-runs">
            {series.slice(0, 6).map((s, i) => {
              const camps = w.campaigns.filter((c) => c.recurring_id === s.id);
              let sent = 0, opened = 0; camps.forEach((c) => { const g = w.agg.get(c.id); if (g) { sent += g.sent; opened += g.opened; } });
              const fa = w.forms.filter((f) => camps.some((c) => c.form_id === f.id)).reduce((a, f) => a + f.response_count, 0);
              return (
                <button key={s.id} type="button" className={`mz-run is-${s.status}`} style={stag(i)} onClick={() => w.go("series")}>
                  <i className="mz-run-dot" />
                  <span className="mz-run-x"><b>{s.name}</b><em>{scheduleText(s.schedule)}</em></span>
                  <span className="mz-run-n"><em>Next</em><b>{s.status === "active" && s.next_at ? fmtSend(Date.parse(s.next_at)) : s.status === "paused" ? "Paused" : "Not on yet"}</b></span>
                  <span className="mz-run-n"><em>E-mails</em><b>{fmtN(sent)}</b></span>
                  <span className="mz-run-n"><em>Open</em><b>{sent ? pct(opened / sent, 0) : "—"}</b></span>
                  <span className="mz-run-n"><em>Answers</em><b>{s.form?.on ? fmtN(fa) : "—"}</b></span>
                  {s.last_error ? <span className="mz-run-err" title={s.last_error}>{I.warn}</span> : <span />}
                </button>
              );
            })}
          </div>
        ) : <p className="ma-empty">No series yet. Pick one of my moves above and I'll set it up — you only check it and switch it on.</p>}
      </section>
    </div>
  );
}

const CHG_L: Record<string, string> = { confirmed: "Confirmed", new: "New", revised: "Revised", dropped: "Dropped" };
/* ---------- pieces ---------- */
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
const IMP_L: Record<Impact, string> = { high: "High impact", medium: "Medium impact", low: "Quick win" };
const GO_L: Record<AgentGo, string> = { audiences: "Open Audiences", templates: "Open Templates", workflows: "Open Workflows", forms: "Open Forms", series: "Open the series", campaigns: "Open Campaigns" };
function MoveCard({ m, i, lists, onDo, onHide }: { m: Move; i: number; lists: BList[]; onDo: () => void; onHide: () => void }) {
  const s = m.series;
  const sched = s ? scheduleText({ kind: "every", n: s.every, unit: s.unit, days: s.days, time: s.time }) : null;
  const list = s?.list_id ? lists.find((l) => l.id === s.list_id)?.name : null;
  return (
    <article className={`mz-move is-${m.kind} is-${m.impact}`} style={stag(i)}>
      <header>
        <i className="mz-move-ico">{kindIco(m.kind)}</i>
        <span className="mz-move-k"><em>{KIND_L[m.kind]}</em><small>{m.by === "ai" ? `${AGENT.name}'s idea` : "From your numbers"}</small></span>
        <span className={`mz-imp is-${m.impact}`}>{IMP_L[m.impact]}</span>
        <button type="button" className="mz-x" onClick={onHide} aria-label="Not now" title="Not now">{I.x}</button>
      </header>
      <b className="mz-move-t">{m.title}</b>
      <p>{m.why}</p>
      {m.evidence && <p className="mz-ev">{I.check}<span>{m.evidence}</span></p>}
      {s && (
        <div className="mz-move-tags">
          <span>{I.clock}{sched}</span>
          <span>{I.people}{list ?? "A new audience each time"}</span>
          {s.form && <span className="is-lime">{I.form}A form in every e-mail</span>}
        </div>
      )}
      <footer>
        <button type="button" className={`ma-btn ${m.kind === "fix" ? "is-soft" : "is-go"}`} onClick={onDo}>
          {m.kind === "series" ? <>{I.loop}<span>Set it up</span></> : m.kind === "campaign" ? <>{I.mail}<span>Write it</span></> : <>{I.arrow}<span>{GO_L[m.go ?? "audiences"]}</span></>}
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
  const rows = (an.segments.position ?? []).filter((x) => x.n >= 120).sort((a, b) => (b.open + 4 * b.reply) - (a.open + 4 * a.reply)).slice(0, 6);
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
