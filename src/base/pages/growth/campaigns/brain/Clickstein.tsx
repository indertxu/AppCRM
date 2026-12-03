/* =====================================================================
   BASE · Marketing › E-mail › Clickstein — the marketing brain (2026-12-03).
   Insights: what worked and what flopped, measured by the app (brainEngine, no tokens) — leaderboards of
   campaigns / templates / audiences / senders with reasons, the drivers, the send-time grid, A/B tests, who
   responds, workflows — and "Ask Clickstein why": the AI reads that summary and explains (ai-gateway mk_brain).
   Create: one box ("a campaign to …"), with or without what the history taught → a plan (template, audience,
   campaign, follow-up workflow) the app creates as drafts. Nothing is sent from here.
   ===================================================================== */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../../../components/api/supabase";
import { getLang } from "../../../../../components/framework/i18n/i18n";
import { aiCall } from "../../../../api/ai";
import {
  analyze, historyForAi, flopScore, catalogOf, defOf, tplHtml, noteHtml, flowOf, emailSteps, pct, pp, DOW, DOW_LONG, BANDS,
  type Analysis, type BAgg, type BCampaign, type BList, type BTpl, type CM, type Group, type Insights, type Plan, type Flag,
} from "./brainEngine";
import "./Clickstein.css";

/** What Clickstein reads from Marketing (the hub's context has all of it). */
export interface BrainCtx {
  campaigns: BCampaign[]; lists: BList[]; agg: { by: Map<string, BAgg> };
  w: { contacts: any[]; companies: any[] } | null; eng: { evaluate: (entity: any, def: any) => any[] } | null;
  me: { id: string | null; email: string; company: string }; conn?: { mail?: { email?: string }[] };
  bar: HTMLElement | null; reload: () => Promise<void>; openCampaign: (id: string) => void; go: (t: any) => void; toast: (s: string) => void;
}
type View = "insights" | "create";
type Board = "campaigns" | "templates" | "audiences" | "senders";
type Make = "campaign" | "template" | "audience";
interface Explain { headline: string; wins: { title: string; detail: string; evidence?: string }[]; flops: { title: string; detail: string; evidence?: string }[]; next: { action: string; why?: string }[]; watch: string[]; changes?: { kind: string; text: string }[] }

const I = {
  brain: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4.5a3 3 0 0 0-5 2.2 3 3 0 0 0-1 5.3 3.2 3.2 0 0 0 2.6 4.8A3 3 0 0 0 9 19.5z" /><path d="M15 4.5a3 3 0 0 1 5 2.2 3 3 0 0 1 1 5.3 3.2 3.2 0 0 1-2.6 4.8A3 3 0 0 1 15 19.5z" /><path d="M9 4.5a3 3 0 0 1 6 0v15a3 3 0 0 1-6 0z" /><path d="M9 9.5h1.5M13.5 13h1.5M9 15h1.5" /></svg>,
  spark: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></svg>,
  chart: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>,
  wand: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20 15 9M14 4v2M18 8h2M17.5 5.5 19 4M9 4l.6 1.4L11 6l-1.4.6L9 8l-.6-1.4L7 6l1.4-.6z" /></svg>,
  up: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 14l5-5 5 5" /></svg>,
  down: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 10l5 5 5-5" /></svg>,
  mail: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></svg>,
  people: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /><path d="M16 4.8a3 3 0 0 1 0 6M18 14.8c1.9.7 3 2.4 3 5.2" /></svg>,
  tpl: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="3" /><path d="M3.5 9h17M9 9v11.5" /></svg>,
  flow: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="6" r="2.6" /><circle cx="18" cy="18" r="2.6" /><path d="M6 8.6V12a3 3 0 0 0 3 3h6.4M18 15.4V9a3 3 0 0 0-3-3h-6.4" /></svg>,
  clock: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>,
  ab: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 18 7.5 6 11 18M5.2 14h4.6M14 6h3.5a3 3 0 0 1 0 6H14zM14 12h4a3 3 0 0 1 0 6h-4z" /></svg>,
  user: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="3.5" /><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6" /></svg>,
  check: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>,
  warn: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4 2.5 20h19z" /><path d="M12 10v4.5M12 17.5h.01" /></svg>,
  arrow: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>,
  refresh: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4" /></svg>,
};

const named = (type: string, re: RegExp) => (c: string) => { try { return re.test(c) ? new (Intl as any).DisplayNames([getLang() === "es" ? "es" : "en"], { type }).of(c) ?? c : c; } catch { return c; } };
const regionName = named("region", /^[A-Z]{2}$/);
const langName = named("language", /^[a-z]{2}$/);
const segLabel = (d: string, k: string) => (d === "country" ? regionName(k) : d === "language" ? langName(k) : k);
const loc = () => (getLang() === "es" ? "es-ES" : "en-GB");
const fmtN = (n: number) => n.toLocaleString(loc());
const fmtD = (iso: string) => new Date(iso).toLocaleDateString(loc(), { day: "numeric", month: "short", year: "numeric" });
const VIEW_KEY = "cks-view";

function Chips({ flags, max = 2 }: { flags: Flag[]; max?: number }) {
  if (!flags.length) return null;
  const xs = [...flags].sort((a, b) => (a.tone === "info" ? 1 : 0) - (b.tone === "info" ? 1 : 0)).slice(0, max);
  return <span className="cks-chips">{xs.map((f, i) => <i key={i} className={`cks-chip is-${f.tone}`}>{f.label}</i>)}{flags.length > max && <i className="cks-chip is-more" title={flags.slice(max).map((f) => f.label).join(" · ")}>{`+${flags.length - max}`}</i>}</span>;
}
/** the engagement index as a ring (100 = average, a full ring = 200) */
function Ring({ v }: { v: number }) {
  const grow = useGrow();
  const k = Math.max(0.04, Math.min(1, v / 200));
  const tone = v >= 115 ? "is-up" : v <= 85 ? "is-down" : "";
  return (
    <span className={`cks-ring ${tone}`} title="Engagement index: 100 = your average">
      <svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="16.5" className="cks-ring-bg" /><circle cx="20" cy="20" r="16.5" className="cks-ring-fg" pathLength={1} style={{ strokeDasharray: `${grow ? k : 0} 1` }} /></svg>
      <b><Count to={v} fmt={(n) => String(Math.round(n))} /></b>
    </span>
  );
}
function Rate({ k, v }: { k: string; v: number }) {
  return <span className="cks-rate"><small>{k}</small><b>{pct(v)}</b></span>;
}
/** true one frame after mounting (or after `dep` changes): bars grow from 0 to their value */
function useGrow(dep?: unknown) {
  const [on, setOn] = useState(false);
  useEffect(() => { setOn(false); const r = requestAnimationFrame(() => requestAnimationFrame(() => setOn(true))); return () => cancelAnimationFrame(r); }, [dep]);
  return on;
}
/** a number that counts up to its value */
function Count({ to, fmt, ms = 900 }: { to: number; fmt: (n: number) => string; ms?: number }) {
  const [v, setV] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    let raf = 0; const t0 = performance.now(); const a = from.current;
    const tick = (t: number) => { const k = Math.min(1, (t - t0) / ms); const e = 1 - Math.pow(1 - k, 3); setV(a + (to - a) * e); if (k < 1) raf = requestAnimationFrame(tick); else from.current = to; };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return <>{fmt(v)}</>;
}
const stag = (i: number) => ({ ["--i" as any]: i });

export default function Clickstein({ x, onTemplates }: { x: BrainCtx; onTemplates: () => void }) {
  const [view, setViewRaw] = useState<View>(() => { try { return sessionStorage.getItem(VIEW_KEY) === "create" ? "create" : "insights"; } catch { return "insights"; } });
  const setView = (v: View) => { setViewRaw(v); try { sessionStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } };
  const [tpls, setTpls] = useState<BTpl[]>([]);
  const [ins, setIns] = useState<Insights | null>(null);
  const [insErr, setInsErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all([
      supabase.from("mk_templates").select("id, name, subject, preheader, used_count").order("updated_at", { ascending: false }),
      supabase.rpc("mk_insights"),
    ]).then(([t, r]: any[]) => {
      if (!live) return;
      setTpls((t.data ?? []) as BTpl[]);
      if (r.error) setInsErr(/mk_insights|function/i.test(r.error.message) ? "Run 179_base_mk_insights.sql in Supabase to see who responds and the workflows." : r.error.message);
      else setIns(r.data as Insights);
      setLoaded(true);
    }, () => live && setLoaded(true));
    return () => { live = false; };
  }, []);
  const an = useMemo(() => analyze(x.campaigns, x.agg.by, x.lists, tpls, ins), [x.campaigns, x.agg, x.lists, tpls, ins]);
  const mem = useMemory();
  const [seed, setSeed] = useState<{ brief: string; make: Make; n: number } | null>(null);
  const toCreate = (brief?: string, make: Make = "campaign") => { setSeed({ brief: brief ?? "", make, n: Date.now() }); setView("create"); };

  const bar = x.bar && createPortal(
    <div className="cks-bar">
      <div className="cks-seg" role="tablist" data-on={view}>
        <i className="cks-seg-pill" />
        <button type="button" role="tab" aria-selected={view === "insights"} className={view === "insights" ? "is-on" : ""} onClick={() => setView("insights")}>{I.chart}<span>Insights</span></button>
        <button type="button" role="tab" aria-selected={view === "create"} className={view === "create" ? "is-on" : ""} onClick={() => setView("create")}>{I.wand}<span>Create</span></button>
      </div>
    </div>, x.bar);

  return (
    <div className="cks">
      {bar}
      <div className="cks-in">
        {!loaded ? <Skeleton />
          : view === "insights" ? <InsightsView key="i" x={x} an={an} ins={ins} insErr={insErr} tplN={tpls.length} mem={mem} onCreate={toCreate} />
          : <CreateView key={`c${seed?.n ?? 0}`} x={x} an={an} ins={ins} tpls={tpls} mem={mem} seed={seed?.brief ?? ""} seedMake={seed?.make ?? "campaign"} onTemplates={onTemplates} />}
      </div>
    </div>
  );
}
function Skeleton() {
  return (
    <div className="cks-bento">
      <div className="cks-col">{[260, 220, 300].map((h, i) => <div key={i} className="cks-card cks-skel" style={{ height: h, ...stag(i) }}><i /><i /><i /><i /></div>)}</div>
      <div className="cks-col">{[240, 300].map((h, i) => <div key={i} className="cks-card cks-skel" style={{ height: h, ...stag(i + 1) }}><i /><i /><i /></div>)}</div>
    </div>
  );
}

/* ═════════════════════════════ Insights ═════════════════════════════ */
function InsightsView({ x, an, ins, insErr, tplN, mem, onCreate }: { x: BrainCtx; an: Analysis; ins: Insights | null; insErr: string | null; tplN: number; mem: Memory; onCreate: (brief?: string, make?: Make) => void }) {
  const [more, setMoreRaw] = useState(() => { try { return sessionStorage.getItem("cks-more") === "1"; } catch { return false; } });
  const setMore = (v: boolean) => { setMoreRaw(v); try { sessionStorage.setItem("cks-more", v ? "1" : "0"); } catch { /* private mode */ } };
  const gb = useMemo(() => goodBad(an), [an]);
  const acts = useMemo(() => actionsOf(an, ins, mem), [an, ins, mem]);
  if (!an.ok) return (
    <div className="cks-empty is-big">{I.brain}<b>Not enough history yet</b><span>Clickstein learns from sent campaigns. Once three or more have gone out, it shows what works.</span>
      <button type="button" className="cks-btn is-main" onClick={() => onCreate()}>{I.wand}Plan a campaign anyway</button></div>
  );
  return (
    <div className="cks-flow">
      <ScoreHero an={an} tplN={tplN} listN={x.lists.length} gb={gb} acts={acts} mem={mem} />
      <NextCard an={an} mem={mem} onCreate={onCreate} />
      <Actions x={x} acts={acts} onCreate={onCreate} />
      <GoodBad gb={gb} />
      <BestTime an={an} />
      <Drivers an={an} />
      <WhoToWrite an={an} insErr={insErr} onCreate={onCreate} />
      <MemoryCard x={x} an={an} ins={ins} mem={mem} onCreate={onCreate} />
      <button type="button" className={`cks-more ${more ? "is-on" : ""}`} onClick={() => setMore(!more)} aria-expanded={more}>
        <span>{more ? "Hide the details" : "See the details"}</span><small>Winners and flops · who responds · A/B tests · your people</small><i>{I.down}</i>
      </button>
      {more && (
        <div className="cks-bento is-more">
          <div className="cks-col"><Board x={x} an={an} /><Segments an={an} insErr={insErr} /></div>
          <div className="cks-col"><AbCard an={an} /><Workflows an={an} ins={ins} insErr={insErr} /></div>
        </div>
      )}
    </div>
  );
}

/* ---------- categories: an icon and a colour each ---------- */
type Cat = "timing" | "subject" | "audience" | "template" | "list" | "people" | "test" | "ai" | "flop";
const CAT_ICO: Record<Cat, React.ReactNode> = { timing: I.clock, subject: I.mail, audience: I.people, template: I.tpl, list: I.warn, people: I.user, test: I.ab, ai: I.spark, flop: I.down };
const CAT_LBL: Record<Cat, string> = { timing: "Timing", subject: "Subject", audience: "Audience", template: "Template", list: "List health", people: "Contacts", test: "Testing", ai: "Clickstein", flop: "Campaign" };
function catOf(group: string): Cat { return group === "Day" || group === "Time" || group === "Season" ? "timing" : group === "Subject" ? "subject" : group === "Sequence" ? "template" : "audience"; }

/** What works and what doesn't, in plain sentences with their number — measured by the app, no AI. */
interface GB { cat: Cat; t: string; s: string; m: string }
const vsAvg = (idx: number) => `${idx >= 100 ? "+" : "−"}${Math.abs(idx - 100)}% vs avg`;
function goodBad(an: Analysis): { good: GB[]; bad: GB[] } {
  const good: GB[] = [], bad: GB[] = [];
  const best = an.best;
  if (best) good.push({ cat: "timing", t: `${DOW_LONG[best.dow]} ${BANDS[best.band].label}h is your best moment to send`, s: "Every e-mail sent then, Madrid time", m: `${pct(best.open, 0)} open` });
  an.drivers.filter((d) => d.dOpen > 0.01 && d.group !== "Day" && d.group !== "Time").sort((a, b) => b.dOpen - a.dOpen).slice(0, 2)
    .forEach((d) => good.push({ cat: catOf(d.group), t: `${d.label} lifts opens`, s: `Against similar campaigns · ${d.n} campaigns`, m: pp(d.dOpen) }));
  const topAud = [...an.audiences].filter((g) => g.n >= 2 && g.deliv >= 100).sort((a, b) => b.idx - a.idx)[0];
  if (topAud && topAud.idx > 105) good.push({ cat: "audience", t: `“${topAud.name}” is your best audience`, s: `${pct(topAud.open, 0)} open · ${pct(topAud.reply)} reply`, m: vsAvg(topAud.idx) });
  const topTpl = [...an.templates].filter((g) => g.n >= 2 && g.deliv >= 100).sort((a, b) => b.idx - a.idx)[0];
  if (topTpl && topTpl.idx > 105) good.push({ cat: "template", t: `“${topTpl.name}” is your best template`, s: `${pct(topTpl.open, 0)} open · ${pct(topTpl.click)} click`, m: vsAvg(topTpl.idx) });
  an.drivers.filter((d) => d.dOpen < -0.01).sort((a, b) => a.dOpen - b.dOpen).slice(0, 2)
    .forEach((d) => bad.push({ cat: catOf(d.group), t: `${d.label} costs opens`, s: `Against similar campaigns · ${d.n} campaigns`, m: pp(d.dOpen) }));
  const flop = [...an.cms].sort((a, b) => flopScore(a) - flopScore(b)).find((m) => m.flags.some((f) => f.tone === "bad"));
  if (flop) bad.push({ cat: "flop", t: `“${flop.c.name}” flopped`, s: flop.flags.filter((f) => f.tone === "bad").map((f) => f.label).slice(0, 2).join(" · "), m: vsAvg(flop.idx) });
  const dirty = [...an.audiences].filter((g) => g.bounce >= 0.05 && g.deliv >= 40).sort((a, b) => b.bounce - a.bounce)[0];
  if (dirty) bad.push({ cat: "list", t: `“${dirty.name}” bounces too much`, s: "Bounces hurt the delivery of every other campaign", m: `${pct(dirty.bounce, 0)} bounced` });
  const tired = [...an.templates, ...an.audiences].find((g) => g.flags.some((f) => f.label.startsWith("Wearing out")));
  if (tired) { const f = tired.flags.find((x) => x.label.startsWith("Wearing out"))!.label.replace(/^Wearing out: opens /, ""); bad.push({ cat: "template", t: `“${tired.name}” is wearing out`, s: "Opens keep falling campaign after campaign", m: f }); }
  return { good: good.slice(0, 5), bad: bad.slice(0, 5) };
}
function GoodBad({ gb }: { gb: { good: GB[]; bad: GB[] } }) {
  const col = (tone: "good" | "bad", title: string, sub: string, xs: GB[]) => (
    <section className={`cks-card cks-gb is-${tone}`} style={stag(tone === "good" ? 3 : 4)}>
      <header><i>{tone === "good" ? I.up : I.down}</i><span><b>{title}</b><small>{sub}</small></span><em>{xs.length}</em></header>
      <ul>{xs.map((x, i) => (
        <li key={i} style={stag(i)}>
          <span className={`cks-cat c-${x.cat}`} title={CAT_LBL[x.cat]}>{CAT_ICO[x.cat]}</span>
          <span className="cks-gb-t"><b>{x.t}</b><small>{x.s}</small></span>
          <i className="cks-gb-m">{x.m}</i>
        </li>
      ))}</ul>
      {!xs.length && <p className="cks-mute">Nothing clear yet.</p>}
    </section>
  );
  return <>{col("good", "What's working", "Keep doing it", gb.good)}{col("bad", "What's not working", "Fix or stop it", gb.bad)}</>;
}

/** The score on top: how healthy the e-mail is, in one number, with what's behind it. */
function scoreOf(an: Analysis) {
  const k = 0.45 * Math.min(1, an.avg.open / 0.45) + 0.25 * Math.min(1, an.avg.click / 0.08) + 0.2 * Math.min(1, an.avg.reply / 0.04) + 0.1 * (1 - Math.min(1, an.avg.bounce / 0.05));
  return Math.max(0, Math.min(100, Math.round(k * 100)));
}
function ScoreHero({ an, tplN, listN, gb, acts, mem }: { an: Analysis; tplN: number; listN: number; gb: { good: GB[]; bad: GB[] }; acts: Act[]; mem: Memory }) {
  const score = scoreOf(an);
  const grow = useGrow();
  const level = score >= 75 ? "Strong" : score >= 55 ? "Good, with room to grow" : score >= 40 ? "Fair" : "Needs work";
  const delivered = an.cms.reduce((s, m) => s + m.deliv, 0);
  const best = an.best;
  const worst = gb.bad[0];
  const headline = mem.last?.body?.headline || [best ? `Your e-mail works best on ${DOW_LONG[best.dow]}s at ${BANDS[best.band].label}h` : "", worst ? `${worst.t.replace(/^“/, "“")} is what holds you back most` : ""].filter(Boolean).join(" — ");
  return (
    <section className="cks-card cks-score" style={stag(0)}>
      <i className="cks-blob is-a" /><i className="cks-blob is-b" />
      <div className="cks-score-ring">
        <svg viewBox="0 0 120 120">
          <defs><linearGradient id="cks-rg" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stopColor="#c4ec3f" /><stop offset="1" stopColor="#0c875f" /></linearGradient></defs>
          <circle cx="60" cy="60" r="50" className="cks-score-bg" />
          <circle cx="60" cy="60" r="50" className="cks-score-fg" pathLength={1} style={{ strokeDasharray: `${grow ? score / 100 : 0} 1` }} />
        </svg>
        <span><b><Count to={score} fmt={(n) => String(Math.round(n))} /></b><small>/ 100</small></span>
      </div>
      <div className="cks-score-t">
        <span className="cks-brand"><i>{I.brain}</i><b>Clickstein</b></span>
        <small className="cks-score-k">{`E-mail health · ${level}`}</small>
        <h2>{headline}</h2>
        <div className="cks-score-c">
          <span className="is-good"><b>{gb.good.length}</b>things working</span>
          <span className="is-bad"><b>{gb.bad.length}</b>things to fix</span>
          <span className="is-do"><b>{acts.length}</b>actions ready</span>
        </div>
        <small className="cks-score-meta">{`Read from ${fmtN(an.cms.length)} campaigns · ${fmtN(delivered)} e-mails · ${fmtN(tplN)} templates · ${fmtN(listN)} audiences`}</small>
      </div>
    </section>
  );
}

/* ---------- do this next: concrete actions, most useful first ---------- */
interface Act { id: string; cat: Cat; impact: "high" | "medium" | "low"; title: string; why: string; metric: string; mlabel: string; cta: { label: string; kind: "create" | "audiences" | "campaign"; brief?: string; make?: Make; id?: string } }
function actionsOf(an: Analysis, ins: Insights | null, mem: Memory): Act[] {
  const out: Act[] = [];
  const best = an.best;
  const bestTxt = best ? `${DOW_LONG[best.dow]} ${BANDS[best.band].label}h` : "";
  const dirty = [...an.audiences].filter((g) => g.bounce >= 0.05 && g.deliv >= 40).sort((a, b) => b.bounce - a.bounce)[0];
  if (dirty) out.push({ id: "dirty", cat: "list", impact: "high", title: `Clean “${dirty.name}”`, why: "Its bounces hurt how every other campaign gets delivered. Remove the bad addresses or stop using it.", metric: pct(dirty.bounce, 0), mlabel: "bounced", cta: { label: "Open Audiences", kind: "audiences" } });
  const slow = an.drivers.filter((d) => (d.group === "Day" || d.group === "Time") && d.dOpen < -0.02).sort((a, b) => a.dOpen - b.dOpen)[0];
  if (slow && best) out.push({ id: "time", cat: "timing", impact: "high", title: `Send on ${bestTxt}, not ${slow.label.replace(/^Sent /, "")}`, why: `${slow.n} campaigns went out at a weak moment. The same e-mails open much more on ${bestTxt}.`, metric: pp(Math.abs(slow.dOpen)), mlabel: "more opens", cta: { label: "Plan one with AI", kind: "create", brief: `My next campaign, sent on ${bestTxt}` } });
  const tired = an.templates.find((g) => g.flags.some((f) => f.label.startsWith("Wearing out")));
  if (tired) out.push({ id: "tired", cat: "template", impact: "medium", title: `Refresh “${tired.name}”`, why: "People are getting used to it: opens fall a little each time. A new subject and opening line usually bring them back.", metric: tired.flags.find((f) => f.label.startsWith("Wearing out"))!.label.replace(/^Wearing out: opens /, ""), mlabel: "opens", cta: { label: "Rewrite it with AI", kind: "create", make: "template", brief: `A fresher version of the template “${tired.name}”: new subject, shorter, more personal` } });
  const never = ins?.engagement?.never ?? 0;
  if (never >= 20) out.push({ id: "never", cat: "people", impact: "medium", title: `Win back ${fmtN(never)} contacts who never open`, why: "They got 3 or more e-mails and opened none. One last friendly e-mail, then stop writing to the ones who stay silent.", metric: fmtN(never), mlabel: "never open", cta: { label: "Build it with AI", kind: "create", brief: `A re-engagement e-mail for contacts who never open our e-mails, asking if they still want to hear from us` } });
  const rep = ins?.engagement?.repliers ?? 0;
  if (rep >= 20) out.push({ id: "rep", cat: "people", impact: "medium", title: `Turn ${fmtN(rep)} repliers into meetings`, why: "They already answered you once — the warmest people you have. A short, personal invitation works best.", metric: fmtN(rep), mlabel: "have replied", cta: { label: "Build it with AI", kind: "create", brief: "A short personal e-mail to contacts who replied to us before, offering a 20-minute meeting" } });
  const topTpl = [...an.templates].filter((g) => g.n >= 2 && g.deliv >= 100).sort((a, b) => b.idx - a.idx)[0];
  if (topTpl) out.push({ id: "tpl", cat: "template", impact: "medium", title: `Use what makes “${topTpl.name}” work`, why: "Your best template: its structure and tone can lift your weaker campaigns.", metric: pct(topTpl.open, 0), mlabel: "open", cta: { label: "Build one like it", kind: "create", brief: `A new campaign in the style of “${topTpl.name}” for prospects` } });
  const seg = (an.segments.position ?? []).filter((r) => r.n >= 200).sort((a, b) => b.open - a.open)[0];
  if (seg && seg.open > an.avg.open * 1.1) out.push({ id: "seg", cat: "audience", impact: "medium", title: `Write more to ${seg.k}s`, why: `They open more than anyone else. A campaign made for them is likely to do well.`, metric: pct(seg.open, 0), mlabel: "open", cta: { label: "Build it with AI", kind: "create", brief: `A campaign for ${seg.k}s` } });
  const shouty = an.cms.find((m) => m.feats.includes("subj:shouty"));
  if (shouty) out.push({ id: "shout", cat: "subject", impact: "low", title: "No more shouty subjects", why: `Capitals and “!!” look like spam: “${shouty.c.name}” opened ${pct(shouty.open, 0)} and lost people.`, metric: pct(shouty.unsub), mlabel: "unsubscribed", cta: { label: "Rewrite it with AI", kind: "create", make: "template", brief: `A calmer version of “${shouty.c.name}” with a short, honest subject` } });
  if (an.ab.length < 3) out.push({ id: "ab", cat: "test", impact: "low", title: "Test one subject against another", why: "Send two subjects to two halves of a list. After a few tests you'll know what your people open.", metric: String(an.ab.length), mlabel: "tests so far", cta: { label: "Build a test with AI", kind: "create", brief: "An A/B test: the same e-mail with two different subjects for two halves of my best audience" } });
  (mem.last?.body?.next ?? []).slice(1, 3).forEach((n, i) => out.push({ id: `ai${i}`, cat: "ai", impact: "high", title: n.action, why: n.why ?? "From what Clickstein has learned.", metric: `v${mem.last!.version}`, mlabel: "Clickstein", cta: { label: "Build it with AI", kind: "create", brief: n.action } }));
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.impact] - rank[b.impact]).slice(0, 6);
}
function Actions({ x, acts, onCreate }: { x: BrainCtx; acts: Act[]; onCreate: (brief?: string, make?: Make) => void }) {
  if (!acts.length) return null;
  const go = (a: Act) => (a.cta.kind === "audiences" ? x.go("audiences") : a.cta.kind === "campaign" && a.cta.id ? x.openCampaign(a.cta.id) : onCreate(a.cta.brief, a.cta.make));
  return (
    <section className="cks-acts" style={stag(2)}>
      <header className="cks-acts-h"><span><b>Do this next</b><small>The changes that will help most, ready to start in one click</small></span></header>
      <div className="cks-acts-g">
        {acts.map((a, i) => (
          <article key={a.id} className={`cks-act c-${a.cat}`} style={stag(i)}>
            <div className="cks-act-top">
              <span className={`cks-cat c-${a.cat}`}>{CAT_ICO[a.cat]}</span>
              <small>{CAT_LBL[a.cat]}</small>
              <i className={`cks-imp is-${a.impact}`}>{a.impact === "high" ? "High impact" : a.impact === "medium" ? "Medium impact" : "Quick win"}</i>
            </div>
            <div className="cks-act-m"><b>{a.metric}</b><small>{a.mlabel}</small></div>
            <h3>{a.title}</h3>
            <p>{a.why}</p>
            <button type="button" className={`cks-btn ${a.cta.kind === "create" ? "is-main" : "is-ghost"}`} onClick={() => go(a)}>{a.cta.kind === "create" ? I.spark : I.arrow}<span>{a.cta.label}</span></button>
          </article>
        ))}
      </div>
    </section>
  );
}

/** Who to write to more, and who less — every campaign e-mail by role and sector. */
function WhoToWrite({ an, insErr, onCreate }: { an: Analysis; insErr: string | null; onCreate: (brief?: string, make?: Make) => void }) {
  const rows = [...(an.segments.position ?? []).map((r) => ({ ...r, d: "position" })), ...(an.segments.sector ?? []).map((r) => ({ ...r, d: "sector" }))].filter((r) => r.n >= 200);
  const more = [...rows].sort((a, b) => b.open - a.open).slice(0, 4);
  const less = [...rows].sort((a, b) => a.open - b.open).slice(0, 3);
  const max = Math.max(0.01, ...rows.map((r) => r.open));
  const grow = useGrow();
  if (insErr || !rows.length) return null;
  const line = (r: typeof rows[number], i: number, tone: "up" | "down") => (
    <button key={`${r.d}${r.k}`} type="button" className={`cks-ww-r t-${tone}`} style={stag(i)} onClick={() => tone === "up" && onCreate(r.d === "position" ? `A campaign for ${r.k}s` : `A campaign for companies in ${r.k}`)} disabled={tone !== "up"}>
      <span className="cks-ww-n"><b>{r.k}</b><small>{r.d === "position" ? "Role" : "Sector"}</small></span>
      <span className="cks-ww-bar"><i style={{ width: grow ? `${(r.open / max) * 100}%` : 0 }} /></span>
      <em>{pct(r.open, 0)}</em>
      {tone === "up" && <span className="cks-ww-go">{I.spark}</span>}
    </button>
  );
  return (
    <section className="cks-card cks-ww" style={stag(7)}>
      <header className="cks-h"><span className="cks-h-ico">{I.people}</span><div className="cks-h-t"><b>Who to write to</b><em>Open rate by role and sector — click one to build a campaign for them</em></div></header>
      <div className="cks-ww-b">
        <small className="cks-ww-k is-up">{I.up}Write more to</small>
        {more.map((r, i) => line(r, i, "up"))}
        <small className="cks-ww-k is-down">{I.down}Write less, or differently, to</small>
        {less.map((r, i) => line(r, i + 4, "down"))}
      </div>
    </section>
  );
}

/* ---------- the brain's memory: every analysis kept, the next one builds on the last (SQL 180) ---------- */
interface Note { id: string; version: number; body: Explain; basis: { campaigns?: number; delivered?: number; last_at?: string | null }; created_at: string }
interface Memory { notes: Note[]; last: Note | null; loaded: boolean; missing: boolean; add: (n: Note) => void }
function useMemory(): Memory {
  const [notes, setNotes] = useState<Note[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let live = true;
    supabase.from("mk_brain_notes").select("id, version, body, basis, created_at").eq("kind", "explain").order("created_at", { ascending: false }).limit(12)
      .then(({ data, error }: any) => { if (!live) return; if (error) setMissing(true); else setNotes((data ?? []) as Note[]); setLoaded(true); }, () => live && setLoaded(true));
    return () => { live = false; };
  }, []);
  return { notes, last: notes[0] ?? null, loaded, missing, add: (n) => setNotes((xs) => [n, ...xs]) };
}

/** Always here: the next campaign to send, and the way to build it with AI. */
function NextCard({ an, mem, onCreate }: { an: Analysis; mem: Memory; onCreate: (brief?: string, make?: Make) => void }) {
  const topAud = [...an.audiences].filter((g) => g.n >= 2 && g.deliv >= 100).sort((a, b) => b.idx - a.idx)[0];
  const topTpl = [...an.templates].filter((g) => g.n >= 2 && g.deliv >= 100).sort((a, b) => b.idx - a.idx)[0];
  const ai = mem.last?.body?.next?.[0]?.action;
  const best = an.best;
  const brief = ai || [
    topTpl ? `A campaign like “${topTpl.name}”` : "A short, personal campaign",
    topAud ? `to “${topAud.name}”` : "",
    best ? `on ${DOW_LONG[best.dow]} at ${BANDS[best.band].label}h` : "",
  ].filter(Boolean).join(" ");
  return (
    <section className="cks-card cks-nextc" style={stag(1)}>
      <header><span>{I.wand}</span><b>Your next campaign</b></header>
      <p className="cks-nextc-k">{ai ? "Clickstein's advice" : "Clickstein suggests"}</p>
      <p className="cks-nextc-t">{brief}</p>
      {ai ? (mem.last?.body?.next?.[0]?.why && <p className="cks-nextc-why">{mem.last.body.next[0].why}</p>) : (
        <div className="cks-nextc-chips">
          {best && <i>{I.clock}{`${DOW[best.dow]} ${BANDS[best.band].label}h`}</i>}
          {topAud && <i title={topAud.name}>{I.people}{topAud.name}</i>}
        </div>
      )}
      <div className="cks-nextc-f">
        <button type="button" className="cks-btn is-main is-big" onClick={() => onCreate(brief)}>{I.spark}<span>Build it with AI</span></button>
        <button type="button" className="cks-btn is-glass" onClick={() => onCreate("")}>Something else</button>
      </div>
      <small className="cks-nextc-foot">{mem.last ? `Uses everything Clickstein has learned so far (version ${mem.last.version})` : `Learns from your ${fmtN(an.cms.length)} campaigns`}</small>
    </section>
  );
}

const KIND_LBL: Record<string, string> = { new: "New", revised: "Revised", confirmed: "Confirmed", dropped: "Dropped" };
/** What Clickstein has learned: the latest analysis, how it got there, and an update with only what's new. */
function MemoryCard({ x, an, ins, mem, onCreate }: { x: BrainCtx; an: Analysis; ins: Insights | null; mem: Memory; onCreate: (brief?: string, make?: Make) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const last = mem.last;
  const lastAt = last?.basis?.last_at ?? null;
  const fresh = an.cms.filter((m) => !lastAt || String(m.c.started_at) > lastAt);
  const delivered = an.cms.reduce((s, m) => s + m.deliv, 0);
  const study = async () => {
    setBusy(true); setErr(null);
    const data: any = historyForAi(an, x.lists, ins);
    if (last) {
      data.previous = { version: last.version, made: last.created_at.slice(0, 10), based_on: last.basis, ...last.body };
      data.since = fresh.slice(0, 40).map((m) => ({ name: m.c.name, date: m.date, open: Math.round(m.open * 1000) / 10, click: Math.round(m.click * 1000) / 10, reply: Math.round(m.reply * 1000) / 10, bounce: Math.round(m.bounce * 1000) / 10, index: m.idx, flags: m.flags.map((f) => f.label) }));
    }
    const out: any = await aiCall("mk_brain", { mode: "explain", lang: getLang(), data });
    if (out?.error) { setBusy(false); setErr(out.error); return; }
    const body: Explain = { headline: out.headline, wins: out.wins ?? [], flops: out.flops ?? [], next: out.next ?? [], watch: out.watch ?? [], changes: out.changes ?? [] };
    const basis = { campaigns: an.cms.length, delivered, last_at: an.cms.reduce((m, c) => (String(c.c.started_at) > m ? String(c.c.started_at) : m), ""), open: an.avg.open, click: an.avg.click, reply: an.avg.reply };
    const version = (last?.version ?? 0) + 1;
    const { data: row } = await supabase.from("mk_brain_notes").insert({ kind: "explain", version, body, basis, model: out.model ?? null }).select("id, version, body, basis, created_at").single();
    mem.add((row as Note) ?? { id: `local-${version}`, version, body, basis, created_at: new Date().toISOString() });
    setBusy(false);
  };
  const r = last?.body;
  return (
    <section className={`cks-card cks-mem ${busy ? "is-busy" : ""}`} style={stag(4)}>
      <i className="cks-ask-glow" />
      <header className="cks-h">
        <span className="cks-h-ico is-ai">{I.brain}</span>
        <div className="cks-h-t">
          <b>What Clickstein has learned</b>
          <em>{last ? `Version ${last.version} · ${fmtD(last.created_at)} · based on ${fmtN(last.basis?.campaigns ?? 0)} campaigns` : "It studies your history once, then keeps improving what it knows with every new campaign"}</em>
        </div>
        {!mem.loaded ? null : !last ? (
          <button type="button" className="cks-btn is-ai" onClick={study} disabled={busy}>{busy ? <i className="cks-spin" /> : I.spark}<span>{busy ? "Studying…" : "Study my e-mail"}</span></button>
        ) : fresh.length > 0 ? (
          <button type="button" className="cks-btn is-ai" onClick={study} disabled={busy}>{busy ? <i className="cks-spin" /> : I.refresh}<span>{busy ? "Updating…" : fresh.length === 1 ? "Update with 1 new campaign" : `Update with ${fresh.length} new campaigns`}</span></button>
        ) : (
          <span className="cks-uptodate">{I.check}Up to date</span>
        )}
      </header>
      {err && <p className="cks-err cks-padx">{err}</p>}
      {mem.missing && <p className="cks-mute cks-padx">Run 180_base_mk_brain_notes.sql in Supabase so Clickstein can remember what it learns.</p>}
      {mem.notes.length > 1 && (
        <div className="cks-steps-v">{[...mem.notes].reverse().map((n) => <span key={n.id} className={n.id === last?.id ? "is-on" : ""} title={fmtD(n.created_at)}><i />{`v${n.version}`}</span>)}</div>
      )}
      {!r ? (
        <div className="cks-mem-empty">
          <p>Clickstein reads what the app measured — timing, subjects, audiences, templates, follow-ups — and explains why campaigns win or flop. After that, each update starts from what it already knows and only adds what the new campaigns teach.</p>
        </div>
      ) : (
        <div className="cks-ask-res" key={last!.id}>
          <p className="cks-headline">{r.headline}</p>
          {(r.changes ?? []).length > 0 && (
            <div className="cks-changes">
              <small>What changed in this version</small>
              {(r.changes ?? []).map((c, i) => <div key={i} className={`cks-chg is-${c.kind}`} style={stag(i)}><i>{KIND_LBL[c.kind] ?? c.kind}</i><span>{c.text}</span></div>)}
            </div>
          )}
          <div className="cks-ask-cols">
            <div className="is-good"><h4>{I.up}Why they win</h4>{r.wins.slice(0, 4).map((w, i) => <Point key={i} i={i} t={w.title} d={w.detail} e={w.evidence} />)}</div>
            <div className="is-bad"><h4>{I.down}Why they flop</h4>{r.flops.slice(0, 4).map((w, i) => <Point key={i} i={i} t={w.title} d={w.detail} e={w.evidence} />)}</div>
          </div>
          {r.next.length > 0 && (
            <div className="cks-next">
              <h4>{I.arrow}What to do next</h4>
              <ol>{r.next.map((n, i) => <li key={i} style={stag(i)}><span className="cks-next-t"><b>{n.action}</b>{n.why && <span>{n.why}</span>}</span><button type="button" className="cks-btn is-tiny" onClick={() => onCreate(n.action)}>{I.spark}Build it</button></li>)}</ol>
            </div>
          )}
          {r.watch.length > 0 && <div className="cks-watch">{I.warn}<span>{r.watch.join(" · ")}</span></div>}
        </div>
      )}
    </section>
  );
}

/** segmented tabs: the active one is a dark pill */
function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, string][] }) {
  return (
    <div className="cks-tabs">
      {items.map(([k, l]) => <button key={k} type="button" className={value === k ? "is-on" : ""} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  );
}

/** Lime card: the best moment to send, by day and by hour. */
function BestTime({ an }: { an: Analysis }) {
  const grow = useGrow();
  const agg = (key: "dow" | "band", n: number) => Array.from({ length: n }, (_, i) => {
    const cs = an.grid.filter((g) => (key === "dow" ? g.dow === i + 1 : g.band === i));
    const d = cs.reduce((s, g) => s + g.n, 0);
    return { i, d, open: d ? cs.reduce((s, g) => s + g.open * g.n, 0) / d : 0 };
  });
  const days = agg("dow", 7), bands = agg("band", BANDS.length).filter((b) => b.d > 0);
  const dMax = Math.max(0.01, ...days.map((d) => d.open)), bMax = Math.max(0.01, ...bands.map((b) => b.open));
  const bLo = Math.min(...bands.map((b) => b.open)) * 0.7;
  const best = an.best;
  const bestDay = [...days].filter((d) => d.d >= 100).sort((a, b) => b.open - a.open)[0];
  const worst = [...an.grid].filter((g) => g.n >= 150).sort((a, b) => a.open - b.open)[0];
  return (
    <section className="cks-card cks-best" style={stag(1)}>
      <header className="cks-best-h"><span>{I.clock}</span><small>Best time to send</small></header>
      <div className="cks-best-big">
        <b>{best ? DOW_LONG[best.dow] : "—"}</b>
        <span>{best ? `${BANDS[best.band].label}h` : ""}</span>
        <em>{best ? `${pct(best.open, 0)} open · Madrid time` : "Not enough e-mails yet"}</em>
      </div>
      <div className="cks-best-days">
        {days.map((d) => (
          <span key={d.i} className={`${bestDay && d.i === bestDay.i ? "is-best" : ""} ${!d.d ? "is-none" : ""}`} title={d.d ? `${DOW_LONG[d.i + 1]} · ${pct(d.open)} open · ${fmtN(d.d)} e-mails` : ""}>
            <i style={{ height: grow && d.d ? `${Math.max(8, (d.open / dMax) * 100)}%` : 4, ...stag(d.i) }} /><small>{DOW[d.i + 1]}</small>
          </span>
        ))}
      </div>
      <div className="cks-best-hours">
        {bands.map((b) => (
          <span key={b.i} title={`${BANDS[b.i].label}h · ${pct(b.open)} open`}><small>{BANDS[b.i].label}</small><i><u style={{ width: grow ? `${Math.max(6, ((b.open - bLo) / Math.max(0.0001, bMax - bLo)) * 100)}%` : 0 }} /></i><em>{pct(b.open, 0)}</em></span>
        ))}
      </div>
      {worst && <p className="cks-best-worst">{I.down}<span>{`Avoid ${DOW_LONG[worst.dow]} ${BANDS[worst.band].label}h — ${pct(worst.open, 0)} open`}</span></p>}
    </section>
  );
}

function Point({ t, d, e, i }: { t: string; d: string; e?: string; i: number }) {
  return <div className="cks-pt" style={stag(i)}><b>{t}</b><span>{d}</span>{e && <small>{e}</small>}</div>;
}

type Metric = "open" | "click" | "reply";
const M_LBL: [Metric, string][] = [["open", "Opens"], ["click", "Clicks"], ["reply", "Replies"]];
function Drivers({ an }: { an: Analysis }) {
  const [m, setM] = useState<Metric>("open");
  const val = (d: Analysis["drivers"][number]) => (m === "open" ? d.dOpen : m === "click" ? d.dClick : d.dReply);
  const xs = [...an.drivers].filter((d) => Math.abs(val(d)) > 0.0005).sort((a, b) => Math.abs(val(b)) * Math.sqrt(b.n) - Math.abs(val(a)) * Math.sqrt(a.n)).slice(0, 7).sort((a, b) => val(b) - val(a));
  const max = Math.max(m === "open" ? 0.05 : 0.01, ...xs.map((d) => Math.abs(val(d))));
  const grow = useGrow(m);
  return (
    <section className="cks-card cks-drv" style={stag(2)}>
      <header className="cks-h is-col">
        <div className="cks-h-row"><span className="cks-h-ico">{I.chart}</span><div className="cks-h-t"><b>What moves the needle</b><em>Against similar campaigns</em></div></div>
        <Tabs value={m} onChange={setM} items={M_LBL} />
      </header>
      <div className="cks-drv-b" key={m}>
        {xs.length === 0 && <p className="cks-mute">Nothing stands out yet — more campaigns will tell.</p>}
        {xs.map((d, i) => {
          const v = val(d);
          return (
            <div key={d.key} className={`cks-drv-r ${v >= 0 ? "t-up" : "t-down"}`} style={stag(i)} title={`${d.group} · ${d.n} campaigns · ${fmtN(d.people)} e-mails`}>
              <span className="cks-drv-l"><b>{d.label}</b><small>{`${d.n} campaigns`}</small></span>
              <span className="cks-drv-v">{pp(v)}</span>
              <span className="cks-drv-bar"><i style={{ width: grow ? `${(Math.abs(v) / max) * 50}%` : 0 }} /></span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Board({ x, an }: { x: BrainCtx; an: Analysis }) {
  const [board, setBoard] = useState<Board>("campaigns");
  return (
    <section className="cks-card cks-board" style={stag(2)}>
      <header className="cks-h">
        <span className="cks-h-ico">{I.chart}</span>
        <div className="cks-h-t"><b>Winners and flops</b><em>Ring = engagement against your average (100)</em></div>
        <Tabs value={board} onChange={setBoard} items={[["campaigns", "Campaigns"], ["templates", "Templates"], ["audiences", "Audiences"], ["senders", "Senders"]]} />
      </header>
      <Leader key={board} x={x} an={an} board={board} />
    </section>
  );
}
function Leader({ x, an, board }: { x: BrainCtx; an: Analysis; board: Board }) {
  const listBy = useMemo(() => new Map(x.lists.map((l) => [l.id, l.name])), [x.lists]);
  const rows: (CM | Group)[] = board === "campaigns" ? an.cms : board === "templates" ? an.templates : board === "audiences" ? an.audiences : an.senders;
  const ok = rows.filter((r) => r.deliv >= (board === "campaigns" ? 15 : 40));
  const sorted = [...ok].sort((a, b) => b.idx - a.idx);
  const top = sorted.slice(0, 5), flop = sorted.length > 5 ? [...sorted.slice(5)].sort((a, b) => flopScore(a) - flopScore(b)).slice(0, 5) : [];
  const line = (r: CM | Group, i: number) => {
    const isC = "c" in r;
    const name = isC ? r.c.name : r.name;
    const sub = isC ? `${fmtD(r.c.started_at!)} · ${listBy.get(r.c.list_id ?? "") ?? "—"}` : `${r.n === 1 ? "1 campaign" : `${r.n} campaigns`} · ${fmtN(r.deliv)} e-mails`;
    return (
      <button key={isC ? r.c.id : r.id} type="button" className={`cks-lr ${isC ? "is-link" : ""}`} style={stag(i)} onClick={() => isC && x.openCampaign(r.c.id)} disabled={!isC}>
        <Ring v={r.idx} />
        <span className="cks-lr-t"><b title={name}>{name}</b><small title={sub}>{sub}</small><Chips flags={r.flags} /></span>
        <span className="cks-lr-m"><Rate k="open" v={r.open} /><Rate k="click" v={r.click} /><Rate k="reply" v={r.reply} /></span>
        {isC && <i className="cks-lr-go">{I.arrow}</i>}
      </button>
    );
  };
  if (!ok.length) return <p className="cks-mute cks-pad">Not enough sent e-mails to rank yet.</p>;
  return (
    <div className="cks-lb">
      <div className="cks-lb-col is-good"><h4>{I.up}Winners</h4>{top.map(line)}</div>
      <div className="cks-lb-col is-bad"><h4>{I.down}Flops</h4>{flop.length ? flop.map(line) : <p className="cks-mute">Too few to call any a flop.</p>}</div>
    </div>
  );
}

function AbCard({ an }: { an: Analysis }) {
  const grow = useGrow();
  if (!an.ab.length) return null;
  return (
    <section className="cks-card cks-ab" style={stag(3)}>
      <header className="cks-h">
        <span className="cks-h-ico">{I.ab}</span>
        <div className="cks-h-t"><b>A/B tests</b><em>Campaigns tagged ab-1, ab-2…</em></div>
      </header>
      <div className="cks-ab-b">
        {an.ab.slice(0, 4).map((t, i) => {
          const m = Math.max(t.a.open, t.b.open, 0.01);
          return (
            <div key={t.key} className="cks-ab-r" style={stag(i)}>
              <div className="cks-ab-top">
                <p className="cks-ab-what" title={t.what}>{t.what}</p>
                <span className={`cks-chip ${t.winner && t.clear ? "is-good" : "is-info"}`}>{t.winner ? (t.clear ? `${t.winner} wins · ${pp(Math.abs(t.lift))}` : `${t.winner} ahead · could be luck`) : "Too close to call"}</span>
              </div>
              {(["A", "B"] as const).map((s) => {
                const m2 = s === "A" ? t.a : t.b;
                return <div key={s} className={`cks-ab-l ${t.winner === s ? "is-win" : ""}`}><b>{s}</b><span className="cks-ab-bar"><i style={{ width: grow ? `${(m2.open / m) * 100}%` : 0 }} /></span><em>{pct(m2.open)}</em></div>;
              })}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Segments({ an, insErr }: { an: Analysis; insErr: string | null }) {
  const dims = (["position", "sector", "country", "language", "relationship"] as const).filter((d) => (an.segments[d] ?? []).length > 0);
  const [d, setD] = useState<string>(dims[0] ?? "position");
  const [m, setM] = useState<Metric>("open");
  const rows = [...(an.segments[d] ?? [])].sort((a, b) => b[m] - a[m]).slice(0, 12);
  const max = Math.max(0.005, ...rows.map((r) => r[m]));
  const avg = m === "open" ? an.avg.open : m === "click" ? an.avg.click : an.avg.reply;
  const grow = useGrow(`${d}${m}`);
  const LBL: Record<string, string> = { position: "Role", sector: "Sector", country: "Country", language: "Language", relationship: "Relationship" };
  return (
    <section className="cks-card cks-segs" style={stag(3)}>
      <header className="cks-h">
        <span className="cks-h-ico">{I.people}</span>
        <div className="cks-h-t"><b>Who responds</b><em>Every campaign e-mail, by who got it · line = your average</em></div>
        <Tabs value={m} onChange={setM} items={M_LBL} />
      </header>
      {dims.length > 0 && <div className="cks-dims">{dims.map((k) => <button key={k} type="button" className={d === k ? "is-on" : ""} onClick={() => setD(k)}>{LBL[k]}</button>)}</div>}
      {insErr ? <p className="cks-mute cks-pad">{insErr}</p> : rows.length === 0 ? <p className="cks-mute cks-pad">Not enough e-mails per group yet.</p> : (
        <div className="cks-sg" key={`${d}${m}`} style={{ ["--avg" as any]: `${(avg / max) * 100}%`, gridTemplateRows: `repeat(${Math.ceil(rows.length / 2)}, auto)` }}>
          {rows.map((r, i) => (
            <div key={r.k} className="cks-sg-r" style={stag(i)} title={`${fmtN(r.n)} e-mails`}>
              <b title={segLabel(d, r.k)}>{segLabel(d, r.k)}</b>
              <span className="cks-sg-bar"><i style={{ width: grow ? `${(r[m] / max) * 100}%` : 0 }} className={r[m] >= avg ? "is-up" : "is-down"} /><u /></span>
              <em className={r[m] >= avg * 1.15 ? "is-up" : r[m] <= avg * 0.85 ? "is-down" : ""}>{pct(r[m])}</em>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Workflows({ an, ins, insErr }: { an: Analysis; ins: Insights | null; insErr: string | null }) {
  const xs = [...an.workflows].sort((a, b) => b.runs - a.runs).slice(0, 5);
  const e = ins?.engagement;
  const grow = useGrow();
  const parts = e ? ([["champions", "Champions"], ["engaged", "Engaged"], ["passive", "Passive"], ["never", "Never open"]] as const) : [];
  const tot = e ? parts.reduce((s, [k]) => s + ((e as any)[k] ?? 0), 0) : 0;
  if (insErr) return null;
  return (
    <section className="cks-card cks-wf" style={stag(4)}>
      <header className="cks-h">
        <span className="cks-h-ico">{I.flow}</span>
        <div className="cks-h-t"><b>Your people</b><em>How engaged contacts are, after 3+ e-mails</em></div>
      </header>
      {e && tot > 0 && (
        <div className="cks-eng">
          <div className="cks-eng-bar">{parts.map(([k]) => <i key={k} className={`is-${k}`} style={{ flexGrow: grow ? ((e as any)[k] ?? 0) / tot : 0.0001 }} />)}</div>
          <div className="cks-eng-l">{parts.map(([k, l]) => <span key={k}><i className={`is-${k}`} /><small>{l}</small><b>{fmtN((e as any)[k] ?? 0)}</b></span>)}</div>
          <div className="cks-eng-x"><span>{I.user}<b>{fmtN(e.repliers)}</b><small>have replied</small></span><span>{I.warn}<b>{fmtN(e.bouncing)}</b><small>bounced</small></span></div>
        </div>
      )}
      {xs.length > 0 && <h4 className="cks-sub">Workflows</h4>}
      <div className="cks-wf-b">
        {xs.map((w, i) => (
          <div key={w.id} className="cks-wf-r" style={stag(i)}>
            <i className={`cks-dot is-${w.status}`} />
            <span className="cks-wf-t"><b title={w.name}>{w.name}</b><small>{`${fmtN(w.runs)} people · ${pct(w.open, 0)} open · ${pct(w.reply)} reply`}</small></span>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ═════════════════════════════ Create ═════════════════════════════ */
const EXAMPLES: { make: Make; text: string }[] = [
  { make: "campaign", text: "Invite CFOs in healthcare to a 30-minute demo of our Power BI reports" },
  { make: "campaign", text: "Win back key accounts that haven't opened anything since the summer" },
  { make: "campaign", text: "Announce our e-invoicing service to Spanish companies before the deadline" },
  { make: "template", text: "A short, personal follow-up for people who clicked but didn't book" },
  { make: "audience", text: "Finance leaders in Portugal and Spain who reply to us the most" },
];
function CreateView({ x, an, ins, tpls, mem, seed, seedMake, onTemplates }: { x: BrainCtx; an: Analysis; ins: Insights | null; tpls: BTpl[]; mem: Memory; seed: string; seedMake: Make; onTemplates: () => void }) {
  const [brief, setBrief] = useState(seed);
  const [make, setMake] = useState<Make>(seedMake);
  const [learn, setLearn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [asked, setAsked] = useState<{ brief: string; make: Make; learn: boolean } | null>(null);
  const catalog = useMemo(() => catalogOf(x.w?.contacts ?? [], x.w?.companies ?? []), [x.w]);
  // "Build it with AI" from Insights: go straight to the plan
  const auto = useRef(false);
  useEffect(() => { if (seed.trim() && !auto.current) { auto.current = true; void go(seed, seedMake, learn); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const senders = useMemo(() => [...new Set([x.me.email, ...(x.conn?.mail ?? []).map((m) => m.email ?? ""), ...x.campaigns.map((c) => c.from_mailbox ?? "")].map((s) => s.trim().toLowerCase()).filter(Boolean))].slice(0, 12), [x]);
  const go = async (b = brief, m = make, l = learn) => {
    if (!b.trim()) return;
    setBusy(true); setErr(null); setPlan(null);
    const gStats = (g: Group[]) => new Map(g.map((v) => [v.id, v]));
    const tS = gStats(an.templates), lS = gStats(an.audiences);
    const data: any = {
      company: x.me.company || null,
      catalog,
      lists: x.lists.filter((li) => li.folder !== "Follow-ups").slice(0, 140).map((li) => { const s = lS.get(li.id); return { id: li.id, name: li.name, kind: li.kind, entity: li.entity, size: li.member_count ?? null, ...(l && s ? { open: Math.round(s.open * 1000) / 10, reply: Math.round(s.reply * 1000) / 10, bounce: Math.round(s.bounce * 1000) / 10 } : {}) }; }),
      templates: tpls.slice(0, 70).map((t) => { const s = tS.get(t.id); return { id: t.id, name: t.name, subject: t.subject, ...(l && s ? { campaigns: s.n, open: Math.round(s.open * 1000) / 10, click: Math.round(s.click * 1000) / 10, reply: Math.round(s.reply * 1000) / 10 } : {}) }; }),
      senders,
    };
    if (l && an.ok) data.history = historyForAi(an, x.lists, ins);
    if (l && mem.last) data.knowledge = { version: mem.last.version, made: mem.last.created_at.slice(0, 10), ...mem.last.body };
    const out: any = await aiCall("mk_brain", { mode: "plan", make: m, use_history: l && an.ok, brief: b.trim(), lang: getLang(), data });
    setBusy(false);
    if (out?.error) { setErr(out.error); return; }
    setAsked({ brief: b.trim(), make: m, learn: l });
    setPlan(out.plan as Plan);
  };
  return (
    <div className="cks-create">
      <section className="cks-card cks-prompt">
        <div className="cks-prompt-h">
          <span className="cks-h-ico is-lime">{I.wand}</span>
          <div><b>What do you want to send?</b><em>Describe it in one line. Clickstein builds the template, picks the audience, sets the day and time and adds the follow-up — all as drafts you check before anything goes out.</em></div>
        </div>
        <div className="cks-makes" role="radiogroup">
          {([["campaign", I.mail, "Full campaign", "template + audience + timing + follow-up"], ["template", I.tpl, "Template", "just the e-mail"], ["audience", I.people, "Audience", "just who to reach"]] as [Make, React.ReactNode, string, string][]).map(([k, ico, l, s]) => (
            <button key={k} type="button" role="radio" aria-checked={make === k} className={make === k ? "is-on" : ""} onClick={() => setMake(k)}>{ico}<span><b>{l}</b><small>{s}</small></span></button>
          ))}
        </div>
        <textarea className="cks-ta" value={brief} onChange={(e) => setBrief(e.target.value)} rows={3} maxLength={1200}
          placeholder={make === "audience" ? "e.g. Finance leaders at industrial companies in Madrid and Barcelona" : make === "template" ? "e.g. A friendly reminder that our e-invoicing webinar starts tomorrow" : "e.g. Invite CFOs in healthcare to a 30-minute demo of our Power BI reports"}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void go(); }} />
        <div className="cks-prompt-f">
          <button type="button" className={`cks-learn ${learn ? "is-on" : ""}`} onClick={() => setLearn(!learn)} aria-pressed={learn} disabled={!an.ok}
            title={an.ok ? "Use what worked and what flopped in your own campaigns" : "Needs at least three sent campaigns"}>
            <i className="cks-sw" /><span><b>Learn from my history</b><small>{an.ok && learn ? `${fmtN(an.cms.length)} campaigns, best day and time, what flopped` : "Best practice only"}</small></span>
          </button>
          <button type="button" className="cks-btn is-main is-big" onClick={() => go()} disabled={busy || !brief.trim()}>{busy ? <i className="cks-spin" /> : I.spark}<span>{busy ? "Clickstein is thinking…" : "Make it"}</span></button>
        </div>
        {!plan && !busy && (
          <div className="cks-ex">
            <small>Try</small>
            {EXAMPLES.map((e) => <button key={e.text} type="button" onClick={() => { setMake(e.make); setBrief(e.text); }}>{e.text}</button>)}
          </div>
        )}
        {err && <p className="cks-err">{err}</p>}
      </section>
      {busy && <div className="cks-think"><i /><i /><i /><span>{learn ? "Reading what worked, then building the plan…" : "Building the plan…"}</span></div>}
      {plan && asked && <PlanView key={JSON.stringify(plan).length} x={x} plan={plan} make={asked.make} brief={asked.brief} tpls={tpls} again={() => go(asked.brief, asked.make, asked.learn)} onTemplates={onTemplates} />}
    </div>
  );
}

function PlanView({ x, plan: p0, make, brief, tpls, again, onTemplates }: { x: BrainCtx; plan: Plan; make: Make; brief: string; tpls: BTpl[]; again: () => void; onTemplates: () => void }) {
  const [plan, setPlan] = useState<Plan>(p0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ campaign?: string; list?: string; template?: string; workflow?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const t = plan.template, a = plan.audience, c = plan.campaign, w = plan.workflow;
  const reuseTpl = t?.mode === "reuse" ? tpls.find((v) => v.id === t.template_id) ?? null : null;
  const reuseList = a?.mode === "reuse" ? x.lists.find((l) => l.id === a.list_id) ?? null : null;
  const count = useMemo(() => {
    if (!a || a.mode === "reuse" || !x.eng) return null;
    try { return x.eng.evaluate(a.entity, defOf(a)).length; } catch { return null; }
  }, [a, x.eng]);
  const html = t && t.mode === "new" ? tplHtml(t, x.me.company) : "";
  const setC = (k: "name" | "subject", v: string) => c && setPlan({ ...plan, campaign: { ...c, [k]: v } });

  const create = async () => {
    setBusy(true); setErr(null);
    try {
      const out: { campaign?: string; list?: string; template?: string; workflow?: string } = {};
      // 1 · the template
      let tplId: string | null = null, tplName = "", subject = c?.subject || t?.subject || "", pre = c?.preheader || t?.preheader || "", body = "";
      if (t && (make !== "audience")) {
        if (t.mode === "reuse" && reuseTpl) {
          const { data, error } = await supabase.from("mk_templates").select("id, name, subject, preheader, body_html").eq("id", reuseTpl.id).single();
          if (error) throw error;
          tplId = data.id; tplName = data.name; body = data.body_html; subject = subject || data.subject; pre = pre || data.preheader || "";
        } else {
          const { data, error } = await supabase.from("mk_templates").insert({ name: t.name || plan.title, subject: t.subject || subject, preheader: t.preheader || null, body_html: html }).select("id, name").single();
          if (error) throw error;
          tplId = data.id; tplName = data.name; body = html;
        }
        out.template = tplId ?? undefined;
      }
      // 2 · the audience
      let listId: string | null = null;
      if (a && make !== "template") {
        if (a.mode === "reuse" && reuseList) listId = reuseList.id;
        else {
          const { data, error } = await supabase.from("marketing_lists").insert({ name: a.name || plan.title, description: a.description || `Made by Clickstein: ${brief}`.slice(0, 240), entity: a.entity, kind: "dynamic", definition: defOf(a), member_count: count ?? 0, folder: "Clickstein" }).select("id").single();
          if (error) throw error;
          listId = data.id;
        }
        out.list = listId ?? undefined;
      }
      // 3 · the campaign, as a draft
      if (make === "campaign" && c) {
        const when = `Clickstein suggests sending on ${DOW_LONG[DOW.indexOf(c.send_day)] || c.send_day} at ${c.send_time} (Madrid).`;
        const { data, error } = await supabase.from("marketing_campaigns").insert({
          status: "draft", name: c.name || plan.title, list_id: listId, from_mailbox: c.sender || x.me.email || null, subject, preheader: pre || null, body_html: body,
          template_id: tplId, template_name: tplId ? tplName : null, tags: [...new Set([...(c.tags ?? []), "clickstein"])], ai_brief: `${brief}\n\n${when}`, track_opens: true, track_clicks: true,
        }).select("id").single();
        if (error) throw error;
        out.campaign = data.id;
        // 4 · the follow-up workflow, as a draft (its e-mails become templates)
        if (w?.use && (w.steps ?? []).length) {
          const mails = emailSteps(w.steps ?? []);
          const ids: string[] = [];
          for (let i = 0; i < mails.length; i++) {
            const m = mails[i];
            const { data: td, error: te } = await supabase.from("mk_templates").insert({ name: `${c.name || plan.title} · follow-up ${i + 1}`, subject: m.thread ? `Re: ${subject}` : m.subject || `Re: ${subject}`, body_html: noteHtml(m.body ?? "", t?.lang ?? "es") }).select("id").single();
            if (te) throw te;
            ids.push(td.id);
          }
          const { data: wd, error: we } = await supabase.from("mk_workflows").insert({
            name: w.name || `${c.name || plan.title} — follow-up`, status: "draft", folder: "Clickstein", owner_id: x.me.id,
            trigger: { kind: "campaign", campaign_id: data.id, event: w.trigger ?? "not_opened", ...(w.trigger === "not_opened" ? { days: w.days ?? 4 } : {}), backfill: false },
            flow: flowOf(w.steps ?? [], ids),
          }).select("id").single();
          if (we) throw we;
          out.workflow = wd.id;
        }
      }
      await x.reload();
      setDone(out);
      x.toast(make === "campaign" ? "Drafts ready — nothing has been sent" : make === "template" ? "Template saved" : "Audience saved");
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    }
    setBusy(false);
  };

  return (
    <section className="cks-plan">
      <header className="cks-plan-h">
        <div>
          <span className={`cks-badge ${plan.used_history ? "is-hist" : ""}`}>{plan.used_history ? <>{I.brain}Learned from your history</> : <>{I.spark}Best practice</>}</span>
          <h3>{plan.title}</h3>
          <p>{plan.summary}</p>
        </div>
        {plan.expected && make !== "audience" && (
          <div className="cks-exp">
            <small>Expected</small>
            {plan.expected.open != null && <span><b>{plan.expected.open}%</b><em>open</em></span>}
            {plan.expected.click != null && <span><b>{plan.expected.click}%</b><em>click</em></span>}
            {plan.expected.reply != null && <span><b>{plan.expected.reply}%</b><em>reply</em></span>}
          </div>
        )}
      </header>
      {plan.reasoning.length > 0 && (
        <div className="cks-why">
          {plan.reasoning.map((r, i) => <div key={i} className="cks-why-i"><i>{i + 1}</i><span><b>{r.point}</b>{r.evidence && <small>{r.evidence}</small>}</span></div>)}
        </div>
      )}
      <div className={`cks-plan-g is-${make}`}>
        {c && make === "campaign" && (
          <div className="cks-pc">
            <h5>{I.mail}Campaign</h5>
            <label className="cks-fld"><small>Name</small><input value={c.name} onChange={(e) => setC("name", e.target.value)} /></label>
            <label className="cks-fld"><small>Subject</small><input value={c.subject} onChange={(e) => setC("subject", e.target.value)} /></label>
            {c.preheader && <p className="cks-pre">{c.preheader}</p>}
            <div className="cks-when"><span>{I.clock}<b>{DOW_LONG[DOW.indexOf(c.send_day)] || c.send_day}</b><em>{`${c.send_time} · Madrid`}</em></span><span>{I.user}<b>{c.sender || x.me.email || "Your mailbox"}</b><em>sender</em></span></div>
            {c.tags.length > 0 && <div className="cks-chips">{c.tags.map((g) => <i key={g} className="cks-chip is-info">{g}</i>)}</div>}
          </div>
        )}
        {a && make !== "template" && (
          <div className="cks-pc">
            <h5>{I.people}Audience</h5>
            {reuseList ? (
              <>
                <p className="cks-pc-big">{reuseList.name}</p>
                <p className="cks-mute">{`An existing ${reuseList.kind === "dynamic" ? "dynamic" : "fixed"} list · ${fmtN(reuseList.member_count ?? 0)} ${reuseList.entity === "companies" ? "companies" : "people"}`}</p>
              </>
            ) : (
              <>
                <p className="cks-pc-big">{a.name}</p>
                {a.description && <p className="cks-mute">{a.description}</p>}
                <div className="cks-conds">
                  {a.conditions.map((k, i) => <span key={i}><small>{({ position: "Role", sector: "Sector", country: "Country", city: "City", language: "Language", relationship: "Relationship", source: "Source" } as Record<string, string>)[k.field]}</small>{k.values.map((v) => <i key={v}>{k.field === "country" ? regionName(v) : k.field === "language" ? langName(v) : v}</i>)}</span>)}
                </div>
                <p className={`cks-count ${count === 0 ? "is-zero" : ""}`}>{count == null ? "New dynamic list" : count === 0 ? "Nobody matches yet — check the conditions after saving" : <><b>{fmtN(count)}</b> {a.entity === "companies" ? "companies" : "people"} match today · new dynamic list</>}</p>
              </>
            )}
          </div>
        )}
        {t && make !== "audience" && (
          <div className="cks-pc is-tpl">
            <h5>{I.tpl}Template</h5>
            {reuseTpl ? (
              <><p className="cks-pc-big">{reuseTpl.name}</p><p className="cks-mute">{`Your existing template · “${reuseTpl.subject}”`}</p></>
            ) : (
              <>
                <p className="cks-subj"><small>Subject</small>{sample(t.subject || c?.subject || "")}</p>
                <iframe className="cks-frame" title="Template preview" sandbox="" srcDoc={`<html><body style="margin:0;background:#f3f6f4">${sample(html)}</body></html>`} />
              </>
            )}
          </div>
        )}
        {make === "campaign" && w?.use && (w.steps ?? []).length > 0 && (
          <div className="cks-pc">
            <h5>{I.flow}Follow-up workflow</h5>
            <p className="cks-mute">{({ opened: "Starts when someone opens the e-mail", clicked: "Starts when someone clicks a link", replied: "Starts when someone replies", not_opened: `Starts when someone hasn't opened it after ${w.days ?? 4} days`, sent: "Starts when someone gets the e-mail" } as Record<string, string>)[w.trigger ?? "not_opened"]}</p>
            <ol className="cks-steps">{(w.steps ?? []).map((s, i) => <Step key={i} s={s} />)}</ol>
          </div>
        )}
      </div>
      {plan.risks.length > 0 && <div className="cks-watch">{I.warn}<span>{plan.risks.join(" · ")}</span></div>}
      {err && <p className="cks-err">{err}</p>}
      {done ? (
        <div className="cks-done">
          <span className="cks-done-ico">{I.check}</span>
          <div><b>{make === "campaign" ? "Your drafts are ready" : make === "template" ? "Template saved" : "Audience saved"}</b><small>Nothing has been sent. Check them and send when you're happy.</small></div>
          {done.campaign && <button type="button" className="cks-btn is-main" onClick={() => x.openCampaign(done.campaign!)}>Open the campaign{I.arrow}</button>}
          {done.workflow && <button type="button" className="cks-btn" onClick={() => x.go("workflows")}>See the workflow</button>}
          {done.list && make !== "campaign" && <button type="button" className="cks-btn is-main" onClick={() => x.go("audiences")}>See the audience{I.arrow}</button>}
          {done.template && make === "template" && <button type="button" className="cks-btn is-main" onClick={onTemplates}>See the template{I.arrow}</button>}
        </div>
      ) : (
        <div className="cks-plan-f">
          <button type="button" className="cks-btn is-ghost" onClick={again} disabled={busy}>{I.refresh}<span>Another idea</span></button>
          <button type="button" className="cks-btn is-main is-big" onClick={create} disabled={busy}>{busy ? <i className="cks-spin" /> : I.check}<span>{make === "campaign" ? "Create it all as drafts" : make === "template" ? "Save the template" : "Save the audience"}</span></button>
        </div>
      )}
    </section>
  );
}
const sample = (v: string) => String(v ?? "").replace(/\{\{\s*first_name\s*\}\}/gi, "Laura").replace(/\{\{\s*full_name\s*\}\}/gi, "Laura Gómez").replace(/\{\{\s*company\s*\}\}/gi, "Acme Iberia").replace(/\{\{\s*position\s*\}\}/gi, "CFO").replace(/\{\{\s*city\s*\}\}/gi, "Madrid");
function Step({ s }: { s: any }) {
  const wait = s.wait_days ? <em>{s.wait_days === 1 ? "after 1 day" : `after ${s.wait_days} days`}</em> : null;
  if (s.type === "email") return <li className="is-mail">{I.mail}<span><b>{s.thread ? "Reply in the same thread" : sample(s.subject) || "E-mail"}</b>{wait}{s.body && <small>{sample(s.body)}</small>}</span></li>;
  if (s.type === "task") return <li className="is-task">{I.user}<span><b>{sample(s.title)}</b>{wait}<small>{(s.due_days ?? 2) === 0 ? "Task for the owner, due the same day" : (s.due_days ?? 2) === 1 ? "Task for the owner, due the next day" : `Task for the owner, due in ${s.due_days ?? 2} days`}</small></span></li>;
  const lane = (k: string, l: string) => (s[k] ?? []).length ? <div className="cks-lane"><small>{l}</small><ol>{s[k].map((x: any, i: number) => <Step key={i} s={x} />)}</ol></div> : null;
  return <li className="is-branch">{I.flow}<span><b>{s.days === 1 ? "Wait 1 day, then split" : `Wait ${s.days} days, then split`}</b>{lane("replied", "If they reply")}{lane("opened", "If they open")}{lane("none", "If nothing")}</span></li>;
}
