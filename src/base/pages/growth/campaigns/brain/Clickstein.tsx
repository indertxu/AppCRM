/* =====================================================================
   BASE · Marketing › E-mail › Clickwise — the marketing brain (2026-12-03).
   Insights: what worked and what flopped, measured by the app (brainEngine, no tokens) — leaderboards of
   campaigns / templates / audiences / senders with reasons, the drivers, the send-time grid, A/B tests, who
   responds, workflows — and "Ask Clickwise why": the AI reads that summary and explains (ai-gateway mk_brain).
   Create: one box ("a campaign to …"), with or without what the history taught → a plan (template, audience,
   campaign, follow-up workflow) the app creates as drafts. Nothing is sent from here.
   ===================================================================== */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../../../components/api/supabase";
import { getLang } from "../../../../../components/framework/i18n/i18n";
import { aiCall } from "../../../../api/ai";
import {
  analyze, historyForAi, flopScore, catalogOf, defOf, tplHtml, noteHtml, flowOf, emailSteps, pct, pp, DOW, DOW_LONG, BANDS,
  type Analysis, type BAgg, type BCampaign, type BList, type BTpl, type CM, type Driver, type Group, type Insights, type Plan,
} from "./brainEngine";
import { activateSeries, fmtSend, fmtSendLong, scheduleText, seriesDefaults, SeriesList, SeriesSetup, useSeries, type SeriesCfg } from "./SeriesParts";
import { recNext, recUpcoming } from "./series";
import "./Clickstein.css";

/** What Clickwise reads from Marketing (the hub's context has all of it). */
export interface BrainCtx {
  campaigns: BCampaign[]; lists: BList[]; agg: { by: Map<string, BAgg> };
  w: { contacts: any[]; companies: any[] } | null; eng: { evaluate: (entity: any, def: any) => any[] } | null;
  me: { id: string | null; email: string; company: string }; conn?: { mail?: { email?: string }[] };
  bar: HTMLElement | null; reload: () => Promise<void>; openCampaign: (id: string) => void; go: (t: any) => void; toast: (s: string) => void;
}
type View = "insights" | "create";
type Board = "campaigns" | "templates" | "audiences" | "senders";
type Make = "campaign" | "template" | "audience" | "series";
interface Explain { headline: string; wins: { title: string; detail: string; evidence?: string }[]; flops: { title: string; detail: string; evidence?: string }[]; next: { action: string; why?: string }[]; watch: string[] }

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
const EXPLAIN_KEY = "cks-explain-v1";
const VIEW_KEY = "cks-view";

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
const pc1 = (n: number) => `${n.toFixed(1)}%`;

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

  const bar = x.bar && createPortal(
    <div className="cks-bar">
      <div className="cks-seg" role="tablist" data-on={view}>
        <i className="cks-seg-pill" />
        <button type="button" role="tab" aria-selected={view === "insights"} className={view === "insights" ? "is-on" : ""} onClick={() => setView("insights")}>{I.chart}<span>Insights</span></button>
        <button type="button" role="tab" aria-selected={view === "create"} className={view === "create" ? "is-on" : ""} onClick={() => setView("create")}>{I.wand}<span>Create</span></button>
      </div>
    </div>, x.bar);

  // depth: each card gets a soft light where the pointer is; the lime card also tilts toward it
  const light = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    const card = (e.target as HTMLElement).closest<HTMLElement>(".cks-card");
    if (!card) return;
    const r = card.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
    card.style.setProperty("--mx", `${(fx * 100).toFixed(1)}%`);
    card.style.setProperty("--my", `${(fy * 100).toFixed(1)}%`);
    if (card.classList.contains("cks-best")) { card.style.setProperty("--rx", `${((0.5 - fy) * 5).toFixed(2)}deg`); card.style.setProperty("--ry", `${((fx - 0.5) * 6).toFixed(2)}deg`); }
  };
  const unlight = (e: React.PointerEvent) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>(".cks-best");
    if (card && !card.contains(e.relatedTarget as Node)) { card.style.removeProperty("--rx"); card.style.removeProperty("--ry"); }
  };
  return (
    <div className="cks" onPointerMove={light} onPointerOut={unlight}>
      {bar}
      <div className="cks-in">
        {!loaded ? <Skeleton />
          : view === "insights" ? <InsightsView key="i" x={x} an={an} ins={ins} insErr={insErr} tplN={tpls.length} onCreate={() => setView("create")} />
          : <CreateView key="c" x={x} an={an} ins={ins} tpls={tpls} onTemplates={onTemplates} />}
      </div>
    </div>
  );
}
function Skeleton() {
  return (
    <div className="cks-bento">
      {[[420, 420], [300, 300]].map((r, j) => <div key={j} className="cks-row">{r.map((h, i) => <div key={i} className="cks-card cks-skel" style={{ height: h, ...stag(j * 2 + i) }}><i /><i /><i /><i /></div>)}</div>)}
    </div>
  );
}

/* ═════════════════════════════ Insights ═════════════════════════════ */
function InsightsView({ x, an, ins, insErr, tplN, onCreate }: { x: BrainCtx; an: Analysis; ins: Insights | null; insErr: string | null; tplN: number; onCreate: () => void }) {
  if (!an.ok) return (
    <div className="cks-empty is-big">{I.brain}<b>Not enough history yet</b><span>Clickwise learns from sent campaigns. Once three or more have gone out, it shows what works.</span>
      <button type="button" className="cks-btn is-main" onClick={onCreate}>{I.wand}Plan a campaign anyway</button></div>
  );
  return (
    <div className="cks-bento">
      {/* rows, not columns: the two cards side by side always share one height */}
      <div className="cks-row"><Hero an={an} tplN={tplN} listN={x.lists.length} /><BestTime an={an} /></div>
      <AskCard x={x} an={an} ins={ins} />
      <div className="cks-row"><Board x={x} an={an} /><Drivers an={an} /></div>
      <div className="cks-row"><Segments an={an} insErr={insErr} /><Workflows an={an} ins={ins} insErr={insErr} /></div>
      <AbCard an={an} />
    </div>
  );
}
/** segmented tabs — the active one is drawn by CSS on the button itself, so it always fits its label (in any language) */
function Tabs<T extends string>({ value, onChange, items, dark = false }: { value: T; onChange: (v: T) => void; items: [T, string][]; dark?: boolean }) {
  return (
    <div className={`cks-tabs ${dark ? "is-dark" : ""}`} role="tablist">
      {items.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={value === k} className={value === k ? "is-on" : ""} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  );
}

/** The big card: the three rates that matter, their trend month by month. */
function Hero({ an, tplN, listN }: { an: Analysis; tplN: number; listN: number }) {
  const months = useMemo(() => {
    const by = new Map<string, { d: number; o: number; c: number; r: number; n: number }>();
    an.cms.forEach((m) => { const k = m.date.slice(0, 7); const v = by.get(k) ?? { d: 0, o: 0, c: 0, r: 0, n: 0 }; v.d += m.deliv; v.o += m.open * m.deliv; v.c += m.click * m.deliv; v.r += m.reply * m.deliv; v.n++; by.set(k, v); });
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-12).map(([k, v]) => ({ k, d: v.d, n: v.n, open: v.o / Math.max(1, v.d), click: v.c / Math.max(1, v.d), reply: v.r / Math.max(1, v.d) }));
  }, [an]);
  const [m, setM] = useState<Metric>("open");
  const half = (xs: typeof months, f: Metric) => xs.reduce((s, x) => s + x[f] * x.d, 0) / Math.max(1, xs.reduce((s, x) => s + x.d, 0));
  const delta = (f: Metric) => (months.length >= 6 ? half(months.slice(-3), f) - half(months.slice(-6, -3), f) : null);
  const delivered = an.cms.reduce((s, x) => s + x.deliv, 0);
  const stat = (f: Metric, label: string, v: number) => {
    const d = delta(f);
    return (
      <button type="button" className={`cks-big ${m === f ? "is-on" : ""}`} onClick={() => setM(f)}>
        <small>{label}</small>
        <b><Count to={v * 100} fmt={pc1} /></b>
        {d != null && <em className={d >= 0 ? "is-up" : "is-down"}>{d >= 0 ? I.up : I.down}{`${pp(d)} vs 3 months before`}</em>}
      </button>
    );
  };
  return (
    <section className="cks-card cks-hero" style={stag(0)}>
      <header className="cks-hero-h">
        <span className="cks-brand"><i>{I.brain}</i><b>Clickwise</b></span>
        <h2>How your e-mail is doing</h2>
        <span className="cks-hero-meta">{`${fmtN(an.cms.length)} campaigns · ${fmtN(delivered)} e-mails · ${fmtN(tplN)} templates · ${fmtN(listN)} audiences`}</span>
      </header>
      <div className="cks-bigs">
        {stat("open", "Open rate", an.avg.open)}
        {stat("click", "Click rate", an.avg.click)}
        {stat("reply", "Reply rate", an.avg.reply)}
        <div className="cks-big is-health"><small>List health</small><b>{pct(an.avg.bounce)}</b><em>{`bounced · ${pct(an.avg.unsub, 2)} unsubscribed`}</em></div>
      </div>
      <Trend months={months} m={m} />
    </section>
  );
}
function Trend({ months, m }: { months: { k: string; d: number; n: number; open: number; click: number; reply: number }[]; m: Metric }) {
  const [hov, setHov] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(900);
  const [H, setH] = useState(200);
  useLayoutEffect(() => {
    // the chart fills whatever room the card has (it sits beside the best-time card, same height)
    const el = ref.current; if (!el) return;
    const fit = () => { setW(Math.max(300, el.clientWidth - 44)); setH(Math.max(180, el.clientHeight - 44)); };
    const ro = new ResizeObserver(fit);
    ro.observe(el); fit();
    return () => ro.disconnect();
  }, []);
  if (months.length < 2) return <div ref={ref} />;
  const P = 18;
  const vals = months.map((x) => x[m]);
  const hi = Math.max(...vals) * 1.15 || 0.01;
  const dmax = Math.max(...months.map((x) => x.d)) || 1;
  const X = (i: number) => P + (i / (months.length - 1)) * (W - 2 * P);
  const Y = (v: number) => H - 26 - (v / hi) * (H - 50);
  const line = vals.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(" ");
  const mon = (k: string) => { const t = new Date(`${k}-01T12:00:00Z`).toLocaleDateString(loc(), { month: "short" }).replace(/\.$/, ""); return t.charAt(0).toUpperCase() + t.slice(1); };
  const h = hov != null ? months[hov] : null;
  const move = (e: React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const fx = ((e.clientX - r.left) / r.width) * W;
    setHov(Math.max(0, Math.min(months.length - 1, Math.round(((fx - P) / (W - 2 * P)) * (months.length - 1)))));
  };
  return (
    <div className="cks-trend" ref={ref} onMouseMove={move} onMouseLeave={() => setHov(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} key={m}>
        <defs><linearGradient id="cks-tg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#1fb98a" stopOpacity="0.26" /><stop offset="1" stopColor="#1fb98a" stopOpacity="0" /></linearGradient></defs>
        {[0.25, 0.5, 0.75].map((g) => <line key={g} x1={P} x2={W - P} y1={Y(hi * g)} y2={Y(hi * g)} className="cks-trend-grid" />)}
        {months.map((x, i) => { const bw = Math.min(26, ((W - 2 * P) / months.length) * 0.34); const bh = (x.d / dmax) * 34; return <rect key={x.k} className={`cks-trend-bar ${hov === i ? "is-on" : ""}`} x={X(i) - bw / 2} y={H - 26 - bh} width={bw} height={bh} rx="4" style={stag(i)} />; })}
        <path className="cks-trend-a" d={`${line} L${X(months.length - 1)} ${H - 26} L${X(0)} ${H - 26} Z`} />
        <path className="cks-trend-l" d={line} pathLength={1} />
        {hov != null && <line className="cks-trend-x" x1={X(hov)} x2={X(hov)} y1={10} y2={H - 26} />}
        {vals.map((v, i) => <circle key={i} cx={X(i)} cy={Y(v)} r={hov === i ? 6.5 : 4} className={`cks-trend-p ${hov === i ? "is-on" : ""}`} style={stag(i)} />)}
      </svg>
      <div className="cks-trend-m" style={{ width: W }}>{months.map((x, i) => <small key={x.k} className={hov === i ? "is-on" : ""} style={{ left: X(i) }} data-m={mon(x.k)} />)}</div>
      {h && hov != null && (
        <div className="cks-trend-tip" style={{ left: X(hov) + 22 }}>
          <b>{new Date(`${h.k}-01T12:00:00Z`).toLocaleDateString(loc(), { month: "long", year: "numeric" })}</b>
          <span><i className="is-open" />{`${pct(h.open)} open`}</span><span><i className="is-click" />{`${pct(h.click)} click`}</span><span><i className="is-reply" />{`${pct(h.reply)} reply`}</span>
          <em>{`${h.n} campaigns · ${fmtN(h.d)} e-mails`}</em>
        </div>
      )}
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
      <header className="cks-best-h"><i>{I.clock}</i><span className="cks-h-t"><b>Best time to send</b><em>When your e-mails get opened most</em></span></header>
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

function AskCard({ x, an, ins }: { x: BrainCtx; an: Analysis; ins: Insights | null }) {
  const sig = `${an.cms.length}:${an.cms.reduce((s, m) => s + m.deliv, 0)}`;
  const [res, setRes] = useState<{ at: string; r: Explain } | null>(() => { try { const v = JSON.parse(localStorage.getItem(EXPLAIN_KEY) ?? "null"); return v?.sig === sig ? v : null; } catch { return null; } });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ask = async () => {
    setBusy(true); setErr(null);
    const out: any = await aiCall("mk_brain", { mode: "explain", lang: getLang(), data: historyForAi(an, x.lists, ins) });
    setBusy(false);
    if (out?.error) { setErr(out.error); return; }
    const v = { sig, at: new Date().toISOString(), r: out as Explain };
    setRes(v);
    try { localStorage.setItem(EXPLAIN_KEY, JSON.stringify(v)); } catch { /* full */ }
  };
  return (
    <section className={`cks-card cks-ask ${res ? "has-res" : ""} ${busy ? "is-busy" : ""}`} style={stag(1)}>
      <i className="cks-ask-glow" />
      <header className="cks-h">
        <span className="cks-h-ico is-ai">{I.spark}</span>
        <div className="cks-h-t"><b>Why they win, why they flop</b><em>{res ? `Read on ${fmtD(res.at)}` : "What the numbers say on their own — and the AI's explanation in one click"}</em></div>
        {res
          ? <button type="button" className="cks-btn is-ghost" onClick={ask} disabled={busy}>{busy ? <i className="cks-spin" /> : I.refresh}<span>Again</span></button>
          : <button type="button" className="cks-btn is-ai" onClick={ask} disabled={busy}>{busy ? <i className="cks-spin" /> : I.spark}<span>{busy ? "Thinking…" : "Explain my e-mail"}</span></button>}
      </header>
      {err && <p className="cks-err cks-padx">{err}</p>}
      {!res ? <QuickRead an={an} /> : (
        <div className="cks-ask-res" key={res.at}>
          <p className="cks-headline">{res.r.headline}</p>
          <div className="cks-ask-cols">
            <div className="is-good"><h4>{I.up}Why they win</h4>{res.r.wins.map((w, i) => <Point key={i} i={i} t={w.title} d={w.detail} e={w.evidence} />)}</div>
            <div className="is-bad"><h4>{I.down}Why they flop</h4>{res.r.flops.map((w, i) => <Point key={i} i={i} t={w.title} d={w.detail} e={w.evidence} />)}</div>
          </div>
          {res.r.next.length > 0 && <div className="cks-next"><h4>{I.arrow}What to do next</h4><ol>{res.r.next.map((n, i) => <li key={i} style={stag(i)}><b>{n.action}</b>{n.why && <span>{n.why}</span>}</li>)}</ol></div>}
          {res.r.watch.length > 0 && <div className="cks-watch">{I.warn}<span>{res.r.watch.join(" · ")}</span></div>}
        </div>
      )}
    </section>
  );
}
/** What the numbers say on their own — measured by the app, no AI. */
function QuickRead({ an }: { an: Analysis }) {
  const ups = an.drivers.filter((d) => d.dOpen > 0).sort((a, b) => b.dOpen - a.dOpen);
  const downs = an.drivers.filter((d) => d.dOpen < 0).sort((a, b) => a.dOpen - b.dOpen);
  const worst = [...an.cms].sort((a, b) => flopScore(a) - flopScore(b)).find((m) => m.flags.some((f) => f.tone === "bad"));
  const tired = [...an.templates, ...an.audiences].find((g) => g.flags.some((f) => f.label.startsWith("Wearing out")));
  const topAud = [...an.audiences].filter((g) => g.n >= 2 && g.deliv >= 100).sort((a, b) => b.idx - a.idx)[0];
  const topTpl = [...an.templates].filter((g) => g.n >= 2 && g.deliv >= 100).sort((a, b) => b.idx - a.idx)[0];
  const items: { tone: "up" | "down"; k: string; b: string; s: string }[] = [];
  if (ups[0]) items.push({ tone: "up", k: "Lifts opens", b: ups[0].label, s: `${pp(ups[0].dOpen)} · ${ups[0].n} campaigns` });
  if (topAud) items.push({ tone: "up", k: "Best audience", b: topAud.name, s: `${pct(topAud.open, 0)} open · ${pct(topAud.reply)} reply` });
  if (topTpl) items.push({ tone: "up", k: "Best template", b: topTpl.name, s: `${pct(topTpl.open, 0)} open · ${pct(topTpl.click)} click` });
  if (downs[0]) items.push({ tone: "down", k: "Costs opens", b: downs[0].label, s: `${pp(downs[0].dOpen)} · ${downs[0].n} campaigns` });
  if (worst) items.push({ tone: "down", k: "Biggest flop", b: worst.c.name, s: worst.flags.filter((f) => f.tone === "bad").map((f) => f.label).slice(0, 2).join(" · ") });
  if (tired) items.push({ tone: "down", k: "Wearing out", b: tired.name, s: tired.flags.find((f) => f.label.startsWith("Wearing out"))!.label.replace(/^Wearing out: /, "") });
  if (!items.length) return null;
  return (
    <div className="cks-quick">
      {items.slice(0, 6).map((it, i) => (
        <div key={i} className={`cks-quick-i t-${it.tone}`} style={stag(i)}>
          <small><i>{it.tone === "up" ? I.up : I.down}</i>{it.k}</small>
          <b title={it.b}>{it.b}</b>
          <em title={it.s}>{it.s}</em>
        </div>
      ))}
    </div>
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
/** Why one campaign, template, audience or sender works or flops — what Clickwise measured, plus the AI's words when it named it. */
interface WhyR { t: string; v?: string; tone: "up" | "down" | "info" }
const MET: [Metric, string][] = [["open", "Opens"], ["click", "Clicks"], ["reply", "Replies"]];
function whyOf(r: CM | Group, an: Analysis, good: boolean): WhyR[] {
  const out: WhyR[] = [];
  // the rates that set it apart from your average
  MET.map(([m, l]) => ({ m, l, k: r[m] / Math.max(0.0001, an.avg[m]), d: r[m] - an.avg[m] }))
    .filter((x) => (good ? x.k >= 1.15 && x.d > 0.003 : x.k <= 0.85 && x.d < -0.003))
    .sort((a, b) => (good ? b.k - a.k : a.k - b.k)).slice(0, 2)
    .forEach((x) => out.push({ t: `${x.l} ${pct(r[x.m])} — your average is ${pct(an.avg[x.m])}`, v: x.k >= 1.5 ? `${x.k.toFixed(1)}×` : pp(x.d), tone: good ? "up" : "down" }));
  // what it was sent with, and what that does across similar campaigns
  if ("feats" in r) {
    r.feats.map((f) => an.drivers.find((d) => d.key === f)).filter((d): d is Driver => !!d && (good ? d.dOpen >= 0.015 : d.dOpen <= -0.015))
      .sort((a, b) => (good ? b.dOpen - a.dOpen : a.dOpen - b.dOpen)).slice(0, 2)
      .forEach((d) => out.push({ t: `${d.label} — ${good ? "lifts" : "costs"} opens in similar campaigns`, v: pp(d.dOpen), tone: good ? "up" : "down" }));
    if (good && an.best && r.dow === an.best.dow && BANDS[an.best.band].from <= r.hour && r.hour < BANDS[an.best.band].to) out.push({ t: `Sent in your best window (${DOW_LONG[r.dow]} ${BANDS[an.best.band].label}h)`, tone: "up" });
  }
  // the signals the app raised on it
  r.flags.filter((f) => f.tone === (good ? "good" : "bad")).forEach((f) => out.push({ t: f.label, tone: good ? "up" : "down" }));
  if (!out.length) out.push(good ? { t: "Above your average on opens, clicks and replies", tone: "up" } : { t: "Below your average on opens, clicks and replies", tone: "down" });
  return out.slice(0, 5);
}
/** the AI explanation (if it was asked) — its points that name this one */
function aiAbout(name: string, good: boolean): { title: string; detail: string }[] {
  try {
    const v = JSON.parse(localStorage.getItem(EXPLAIN_KEY) ?? "null") as { r: Explain } | null;
    const n = name.toLowerCase().replace(/[“”"]/g, "").trim();
    if (!v?.r || n.length < 4) return [];
    return (good ? v.r.wins : v.r.flops).filter((w) => `${w.title} ${w.detail} ${w.evidence ?? ""}`.toLowerCase().replace(/[“”"]/g, "").includes(n)).slice(0, 2);
  } catch { return []; }
}
function WhyPop({ r, an, good, sub, isC, up }: { r: CM | Group; an: Analysis; good: boolean; sub: string; isC: boolean; up: boolean }) {
  const name = "c" in r ? r.c.name : r.name;
  const why = useMemo(() => whyOf(r, an, good), [r, an, good]);
  const ai = useMemo(() => aiAbout(name, good), [name, good]);
  const vs = r.idx >= 100 ? `${(r.idx / 100).toFixed(1)}× your average` : `${100 - r.idx}% below your average`;
  return (
    <div className={`cks-why-pop ${good ? "is-good" : "is-bad"} ${up ? "is-above" : ""}`} role="tooltip">
      <header><i>{good ? I.up : I.down}</i><span><b>{good ? "Why it works" : "Why it flops"}</b><small>{sub}</small></span><em>{vs}</em></header>
      <ul>{why.map((w, i) => <li key={i} className={`t-${w.tone}`} style={stag(i)}><i>{w.tone === "up" ? I.check : w.tone === "down" ? I.warn : I.arrow}</i><span>{w.t}</span>{w.v && <u>{w.v}</u>}</li>)}</ul>
      {ai.length > 0 && <div className="cks-why-ai"><small>{I.spark}Clickwise AI</small>{ai.map((a, i) => <p key={i}><b>{a.title}</b> {a.detail}</p>)}</div>}
      {isC && <footer>{I.arrow}Click to open the campaign</footer>}
    </div>
  );
}

function Leader({ x, an, board }: { x: BrainCtx; an: Analysis; board: Board }) {
  const listBy = useMemo(() => new Map(x.lists.map((l) => [l.id, l.name])), [x.lists]);
  const [hov, setHov] = useState<string | null>(null);
  const rows: (CM | Group)[] = board === "campaigns" ? an.cms : board === "templates" ? an.templates : board === "audiences" ? an.audiences : an.senders;
  const ok = rows.filter((r) => r.deliv >= (board === "campaigns" ? 15 : 40));
  const sorted = [...ok].sort((a, b) => b.idx - a.idx);
  const top = sorted.slice(0, 5), flop = sorted.length > 5 ? [...sorted.slice(5)].sort((a, b) => flopScore(a) - flopScore(b)).slice(0, 5) : [];
  const line = (good: boolean) => (r: CM | Group, i: number, all: (CM | Group)[]) => {
    const isC = "c" in r;
    const id = isC ? r.c.id : r.id;
    const name = isC ? r.c.name : r.name;
    const sub = isC ? `${fmtD(r.c.started_at!)} · ${listBy.get(r.c.list_id ?? "") ?? "—"}` : `${r.n === 1 ? "1 campaign" : `${r.n} campaigns`} · ${fmtN(r.deliv)} e-mails`;
    const k = `${good ? "g" : "b"}:${id}`;
    return (
      <div key={id} className={`cks-lr-w ${hov === k ? "is-hov" : ""}`} onMouseEnter={() => setHov(k)} onMouseLeave={() => setHov((h) => (h === k ? null : h))} onFocus={() => setHov(k)} onBlur={() => setHov((h) => (h === k ? null : h))}>
        <button type="button" className={`cks-lr ${isC ? "is-link" : ""}`} style={stag(i)} onClick={() => isC && x.openCampaign(r.c.id)} aria-disabled={!isC}>
          <Ring v={r.idx} />
          <span className="cks-lr-t"><b>{name}</b></span>
          <span className="cks-lr-m"><Rate k="open" v={r.open} /><Rate k="click" v={r.click} /><Rate k="reply" v={r.reply} /></span>
          {isC && <i className="cks-lr-go">{I.arrow}</i>}
        </button>
        {hov === k && <WhyPop r={r} an={an} good={good} sub={sub} isC={isC} up={i >= 2 && i >= all.length - 3} />}
      </div>
    );
  };
  if (!ok.length) return <p className="cks-mute cks-pad">Not enough sent e-mails to rank yet.</p>;
  return (
    <div className="cks-lb">
      <div className="cks-lb-col is-good"><h4>{I.up}Winners<small>Hover one to see why it works</small></h4>{top.map(line(true))}</div>
      <div className="cks-lb-col is-bad"><h4>{I.down}Flops<small>Hover one to see why it flops</small></h4>{flop.length ? flop.map(line(false)) : <p className="cks-mute">Too few to call any a flop.</p>}</div>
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
  { make: "series", text: "Every month, a short note with one practical Power BI tip for finance teams, each time to people who haven't heard from us lately" },
  { make: "series", text: "Every week, invite a fresh group of CFOs and controllers to a 20-minute demo" },
  { make: "series", text: "Before each quarter closes, remind clients' finance teams of what's new in e-invoicing" },
];
function CreateView({ x, an, ins, tpls, onTemplates }: { x: BrainCtx; an: Analysis; ins: Insights | null; tpls: BTpl[]; onTemplates: () => void }) {
  const [brief, setBrief] = useState("");
  const [make, setMake] = useState<Make>("campaign");
  const [learn, setLearn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [asked, setAsked] = useState<{ brief: string; make: Make; learn: boolean } | null>(null);
  const [picked, setPicked] = useState(false);
  const [sc, setSc] = useState<SeriesCfg>(seriesDefaults);
  const [stick, setStick] = useState(0);
  const series = useSeries(stick);
  const catalog = useMemo(() => catalogOf(x.w?.contacts ?? [], x.w?.companies ?? []), [x.w]);
  const senders = useMemo(() => [...new Set([x.me.email, ...(x.conn?.mail ?? []).map((m) => m.email ?? ""), ...x.campaigns.map((c) => c.from_mailbox ?? "")].map((s) => s.trim().toLowerCase()).filter(Boolean))].slice(0, 12), [x]);
  /** what Clickwise is told: the CRM's values, the lists and templates (with how they did), the senders */
  const dataOf = (l: boolean) => {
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
    return data;
  };
  const go = async (b = brief, m = make, l = learn) => {
    if (!b.trim()) return;
    setBusy(true); setErr(null); setPlan(null);
    const data = dataOf(l);
    let when_text: string | undefined;
    if (m === "series") {
      const first = recNext(sc.schedule, Date.now() + 10 * 60_000, 0);
      if (first == null) { setBusy(false); setErr("Pick at least one date in the future."); return; }
      when_text = fmtSendLong(first);
      data.series = { name: null, brief: b.trim(), sends_so_far: 0, this_send: when_text, so_far: [] };
    }
    const out: any = await aiCall("mk_brain", { mode: "plan", make: m, use_history: l && an.ok, brief: b.trim(), lang: getLang(), data, ...(when_text ? { when_text } : {}) });
    setBusy(false);
    if (out?.error) { setErr(out.error); return; }
    setAsked({ brief: b.trim(), make: m, learn: l });
    setPlan(out.plan as Plan);
  };
  const step = plan || busy ? 3 : picked ? 2 : 1;
  const restart = () => { setPlan(null); setAsked(null); setErr(null); setBrief(""); setPicked(false); };
  const KINDS: [Make, React.ReactNode, string, string, string[]][] = [
    ["campaign", I.mail, "A full campaign", "Clickwise writes the e-mail, picks who gets it, chooses the day and time and adds the follow-up.", ["E-mail", "Audience", "Day and time", "Follow-up"]],
    ["template", I.tpl, "Just the e-mail", "A ready-to-use e-mail template, written for your idea.", ["E-mail"]],
    ["audience", I.people, "Just who to reach", "A list of contacts from your CRM that fits your idea.", ["Audience"]],
    ["series", I.refresh, "An automatic series", "A new campaign by itself every week, month or on your dates — each with its own e-mail and audience, learning from the last ones. The server sends it.", ["Your schedule", "Its own e-mail each time", "Its own audience each time", "Sends itself"]],
  ];
  /** the history snapshot a series keeps on the server (lighter than a one-off plan's) */
  const ctxOf = () => { const d = dataOf(true); d.lists = (d.lists ?? []).slice(0, 80); d.templates = (d.templates ?? []).slice(0, 40); return d; };
  // keep the active series learning: refresh their snapshot of the history when Clickwise is opened (at most every 6 h)
  const refreshed = useRef(false);
  useEffect(() => {
    if (refreshed.current || !series.rows || !an.ok) return;
    const stale = series.rows.filter((r) => r.status === "active" && Date.now() - Date.parse((r as any).context_at ?? 0) > 6 * 3600_000);
    if (!stale.length) return;
    refreshed.current = true;
    const ctx = ctxOf();
    void Promise.all(stale.map((r) => supabase.from("mk_recurring").update({ context: ctx, context_at: new Date().toISOString() }).eq("id", r.id))).catch(() => {});
  }, [series.rows, an.ok]); // eslint-disable-line react-hooks/exhaustive-deps
  const kind = KINDS.find((k) => k[0] === make)!;
  const ideas = EXAMPLES.filter((e) => e.make === make);
  return (
    <div className="cks-create">
      <Stepper step={step} done={false} onStep={(n) => { if (busy) return; if (n === 1) { setPlan(null); setPicked(false); } else if (n === 2) { setPlan(null); setPicked(true); } }} />

      {step === 1 && (
        <section className="cks-card cks-pick">
          <header className="cks-pick-h"><b>What do you want to create?</b><em>Choose one — you can change it later. One-off pieces are saved as drafts you check first; an automatic series sends itself once you switch it on.</em></header>
          <div className="cks-kinds">
            {KINDS.map(([k, ico, t, d, has], i) => (
              <button key={k} type="button" className={`cks-kind ${k === "campaign" ? "is-rec" : ""} ${k === "series" ? "is-series" : ""}`} style={stag(i)} onClick={() => { setMake(k); setPicked(true); }}>
                {k === "campaign" && <span className="cks-kind-rec">Recommended</span>}
                {k === "series" && <span className="cks-kind-rec is-new">New · automatic</span>}
                <i>{ico}</i>
                <b>{t}</b>
                <small>{d}</small>
                <span className="cks-kind-has">{has.map((h) => <u key={h}>{I.check}{h}</u>)}</span>
                <em>Choose{I.arrow}</em>
              </button>
            ))}
          </div>
        </section>
      )}
      {step === 1 && series.rows && series.rows.length > 0 && <SeriesList rows={series.rows} onChanged={() => { setStick((v) => v + 1); void x.reload(); }} onOpen={(r) => x.toast(`${r.name} · ${scheduleText(r.schedule)}`)} />}

      {step === 2 && (
        <div className="cks-row">
          <section className="cks-card cks-idea">
            <header className="cks-idea-h">
              <span className="cks-idea-k"><i>{kind[1]}</i>{kind[2]}</span>
              <button type="button" className="cks-link" onClick={() => setPicked(false)}>Change</button>
            </header>
            <div className="cks-idea-b">
              <label htmlFor="cks-brief"><b>{make === "series" ? "What is the series about?" : "Tell Clickwise your idea"}</b><em>{make === "series" ? "The goal and who it is for. For every send, Clickwise writes the e-mail and picks the audience again." : "One or two lines is enough: who it is for and what you want them to do."}</em></label>
              <div className="cks-box">
                <textarea id="cks-brief" className="cks-ta" value={brief} onChange={(e) => setBrief(e.target.value)} rows={4} maxLength={1200} autoFocus
                  placeholder={make === "audience" ? "e.g. Finance leaders at industrial companies in Madrid and Barcelona" : make === "template" ? "e.g. A friendly reminder that our e-invoicing webinar starts tomorrow" : make === "series" ? "e.g. Every month, one practical Power BI tip for finance teams — each time to people we haven't written to lately" : "e.g. Invite CFOs in healthcare to a 30-minute demo of our Power BI reports"}
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void go(); }} />
              </div>
              {ideas.length > 0 && (
                <div className="cks-ideas"><small>Or start from an idea</small>
                  <div>{ideas.map((e, i) => <button key={e.text} type="button" style={stag(i)} className={brief === e.text ? "is-on" : ""} onClick={() => setBrief(e.text)}><i>{kind[1]}</i><span>{e.text}</span></button>)}</div>
                </div>
              )}
              {err && <p className="cks-err">{err}</p>}
            </div>
            <footer className="cks-idea-f">
              <button type="button" className={`cks-learn ${learn ? "is-on" : ""}`} onClick={() => setLearn(!learn)} aria-pressed={learn} disabled={!an.ok}
                title={an.ok ? "Use what worked and what flopped in your own campaigns" : "Needs at least three sent campaigns"}>
                <i className="cks-sw" /><span><b>Learn from my history</b><small>{an.ok && learn ? `${fmtN(an.cms.length)} campaigns, best day and time, what flopped` : "Best practice only"}</small></span>
              </button>
              <button type="button" className="cks-btn is-ghost" onClick={() => setPicked(false)}>Back</button>
              <button type="button" className="cks-btn is-main is-big" onClick={() => go()} disabled={!brief.trim()}>{I.spark}<span>{make === "series" ? "See the first one" : "Make it"}</span></button>
            </footer>
          </section>
          {make === "series" ? <SeriesSetup cfg={sc} onChange={setSc} /> : <KnowCard an={an} learn={learn && an.ok} />}
        </div>
      )}

      {busy && <Thinking make={make} learn={learn && an.ok} />}
      {plan && asked && (
        <>
          <PlanView key={JSON.stringify(plan).length} x={x} plan={plan} make={asked.make} brief={asked.brief} tpls={tpls} again={() => go(asked.brief, asked.make, asked.learn)} onTemplates={onTemplates}
            series={asked.make === "series" ? { cfg: sc, learn: asked.learn, context: ctxOf, onDone: () => setStick((v) => v + 1) } : undefined} />
          <button type="button" className="cks-link cks-restart" onClick={restart}>{I.refresh}Start something new</button>
        </>
      )}
    </div>
  );
}

/** where you are: what to create → your idea → review and save */
function Stepper({ step, onStep }: { step: number; done: boolean; onStep: (n: number) => void }) {
  const xs = ["What to create", "Your idea", "Review and save"];
  return (
    <nav className="cks-card cks-stepper" aria-label="Steps">
      {xs.map((t, i) => {
        const n = i + 1, st = n < step ? "is-done" : n === step ? "is-on" : "";
        return (
          <Fragment key={t}>
            {i > 0 && <i className={`cks-step-line ${n <= step ? "is-done" : ""}`} aria-hidden="true" />}
            <button type="button" className={`cks-step ${st}`} onClick={() => n < step && onStep(n)} disabled={n >= step} aria-current={n === step ? "step" : undefined}>
              <i>{n < step ? I.check : n}</i><span><small>{`Step ${n}`}</small><b>{t}</b></span>
            </button>
          </Fragment>
        );
      })}
    </nav>
  );
}

/** what Clickwise will lean on — patterns shared by many campaigns, never one campaign, list or template copied */
function KnowCard({ an, learn }: { an: Analysis; learn: boolean }) {
  const k = useMemo(() => {
    const rng = (xs: number[], f: (v: number) => string) => { if (!xs.length) return ""; const lo = f(Math.min(...xs)), hi = f(Math.max(...xs)); return lo === hi ? lo : `${lo} – ${hi}`; };
    // when: the three best day-and-hour slots that several campaigns back up
    const when = [...an.grid].filter((g) => g.n >= 3).sort((a, b) => b.open - a.open).slice(0, 3);
    // who: the roles and sectors that open above average, each with many e-mails behind it
    const seg = (d: string, n: number) => (an.segments[d] ?? []).filter((r) => r.n >= 200 && r.open > an.avg.open).sort((a, b) => b.open - a.open).slice(0, n);
    const who = [...seg("position", 2), ...seg("sector", 2)];
    // what: the traits that lift opens across similar campaigns; and the ones that cost them
    const up = an.drivers.filter((d) => d.dOpen >= 0.015 && d.group !== "Day" && d.group !== "Time" && d.n >= 3).sort((a, b) => b.dOpen - a.dOpen).slice(0, 3);
    const down = an.drivers.filter((d) => d.dOpen <= -0.015 && d.n >= 3).sort((a, b) => a.dOpen - b.dOpen).slice(0, 3);
    return { when, who, up, down, rng, n: when.reduce((s, g) => s + g.n, 0) };
  }, [an]);
  const rows: { ico: React.ReactNode; t: string; chips: React.ReactNode[]; m: string; bad?: boolean }[] = [];
  if (k.when.length) rows.push({ ico: I.clock, t: "When", chips: k.when.map((g) => <>{DOW[g.dow]}<span>{` ${BANDS[g.band].label}h`}</span></>), m: `${k.rng(k.when.map((g) => g.open), (v) => pct(v, 0))} open · ${fmtN(k.n)} e-mails` });
  if (k.who.length) rows.push({ ico: I.people, t: "Who answers", chips: k.who.map((r) => r.k), m: `${k.rng(k.who.map((r) => r.open), (v) => pct(v, 0))} open · ${fmtN(k.who.reduce((s, r) => s + r.n, 0))} e-mails` });
  if (k.up.length) rows.push({ ico: I.mail, t: "What gets opened", chips: k.up.map((d) => d.label), m: `${k.rng(k.up.map((d) => d.dOpen), pp)} opens` });
  if (k.down.length) rows.push({ ico: I.warn, t: "What it will avoid", chips: k.down.map((d) => d.label), m: `${k.rng(k.down.map((d) => d.dOpen), pp)} opens`, bad: true });
  return (
    <section className={`cks-card cks-best cks-know ${learn ? "" : "is-off"}`}>
      <header className="cks-best-h"><i>{I.brain}</i><span className="cks-h-t"><b>What Clickwise will use</b><em>{learn ? `Patterns from your ${fmtN(an.cms.length)} campaigns` : "Off — best practice only"}</em></span></header>
      {rows.length ? (
        <ul>{rows.map((r, i) => (
          <li key={r.t} className={r.bad ? "is-bad" : ""} style={stag(i)}>
            <i>{r.ico}</i>
            <span><small>{r.t}</small><span className="cks-know-c">{r.chips.map((c, j) => <u key={j}>{c}</u>)}</span><em>{r.m}</em></span>
          </li>
        ))}</ul>
      ) : <p className="cks-know-none">Once a few campaigns have gone out, Clickwise learns your best moments, the people who answer and what gets opened here.</p>}
      <p className="cks-know-f">{I.check}A mix of what many campaigns have in common — never a copy of one</p>
    </section>
  );
}

function Thinking({ make, learn }: { make: Make; learn: boolean }) {
  const steps = [...(learn ? ["Reading what worked"] : []), ...(make !== "audience" ? ["Writing the e-mail"] : []), ...(make !== "template" ? ["Picking the audience"] : []), ...(make === "campaign" ? ["Choosing the day and time", "Planning the follow-up"] : [])];
  const [k, setK] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setK((v) => Math.min(steps.length - 1, v + 1)), 1600); return () => window.clearInterval(t); }, [steps.length]);
  return (
    <section className="cks-card cks-think">
      <div className="cks-think-orb"><i /><i /><i /></div>
      <div className="cks-think-t"><b>{make === "campaign" ? "Clickwise is preparing your campaign" : make === "series" ? "Clickwise is writing the first send" : make === "template" ? "Clickwise is writing your e-mail" : "Clickwise is finding your audience"}</b><em>It takes a few seconds. Nothing is sent.</em></div>
      <div className="cks-think-bar"><i style={{ width: `${Math.round(((k + 0.6) / steps.length) * 100)}%` }} /></div>
      <ol>{steps.map((s, i) => <li key={s} className={i < k ? "is-done" : i === k ? "is-on" : ""}>{i < k ? I.check : i === k ? <i className="cks-spin" /> : <i className="cks-dot" />}<span>{s}</span></li>)}</ol>
    </section>
  );
}

interface SeriesHook { cfg: SeriesCfg; learn: boolean; context: () => any; onDone: () => void }
function PlanView({ x, plan: p0, make, brief, tpls, again, onTemplates, series }: { x: BrainCtx; plan: Plan; make: Make; brief: string; tpls: BTpl[]; again: () => void; onTemplates: () => void; series?: SeriesHook }) {
  const [plan, setPlan] = useState<Plan>(p0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ campaign?: string; list?: string; template?: string; workflow?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [live, setLive] = useState<{ id: string; firstAt: number } | null>(null);
  const [sname, setSname] = useState(p0.title);
  const t = plan.template, a = plan.audience, c = plan.campaign, w = plan.workflow;
  const nextSends = useMemo(() => (series ? recUpcoming(series.cfg.schedule, 5, Date.now() + 10 * 60_000) : []), [series]);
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
          const { data, error } = await supabase.from("marketing_lists").insert({ name: a.name || plan.title, description: a.description || `Made by Clickwise: ${brief}`.slice(0, 240), entity: a.entity, kind: "dynamic", definition: defOf(a), member_count: count ?? 0, folder: "Clickwise" }).select("id").single();
          if (error) throw error;
          listId = data.id;
        }
        out.list = listId ?? undefined;
      }
      // 3 · the campaign, as a draft
      if (make === "campaign" && c) {
        const when = `Clickwise suggests sending on ${DOW_LONG[DOW.indexOf(c.send_day)] || c.send_day} at ${c.send_time} (Madrid).`;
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
            name: w.name || `${c.name || plan.title} — follow-up`, status: "draft", folder: "Clickwise", owner_id: x.me.id,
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

  const activate = async () => {
    if (!series) return;
    setBusy(true); setErr(null);
    const res = await activateSeries({
      name: sname.trim() || plan.title, brief, lang: getLang(), learn: series.learn, cfg: series.cfg, context: series.context(),
      first: t && a ? { subject: c?.subject || t.subject, preheader: c?.preheader || t.preheader || null, html, tplName: t.name, list: { name: a.name || plan.title, description: a.description || `Clickwise · ${brief}`, entity: a.entity, definition: defOf(a), count } } : null,
    });
    setBusy(false);
    if ("error" in res) { setErr(res.error); return; }
    setLive(res);
    series.onDone();
    await x.reload();
    x.toast("The series is on — it sends itself");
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
        {c && (make === "campaign" || make === "series") && (
          <div className="cks-pc">
            <h5>{I.mail}Campaign</h5>
            <label className="cks-fld"><small>Name</small><input value={c.name} onChange={(e) => setC("name", e.target.value)} /></label>
            <label className="cks-fld"><small>Subject</small><input value={c.subject} onChange={(e) => setC("subject", e.target.value)} /></label>
            {c.preheader && <p className="cks-pre">{c.preheader}</p>}
            <div className="cks-when"><span>{I.clock}{series && nextSends[0] ? <><b>{fmtSend(nextSends[0])}</b><em>first send · Madrid</em></> : <><b>{DOW_LONG[DOW.indexOf(c.send_day)] || c.send_day}</b><em>{`${c.send_time} · Madrid`}</em></>}</span><span>{I.user}<b>{c.sender || x.me.email || "Your mailbox"}</b><em>sender</em></span></div>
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
                <p className={`cks-count ${count === 0 ? "is-zero" : ""}`}>{count == null ? "New dynamic list" : count === 0 ? "Nobody matches yet — check the conditions after saving" : <><b>{fmtN(count)}</b> <span>{a.entity === "companies" ? "companies match today · new dynamic list" : "people match today · new dynamic list"}</span></>}</p>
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
      {series && (
        <div className="cks-sgo">
          <div className="cks-sgo-l">
            <small>The series</small>
            <label className="cks-fld"><small>Name</small><input value={sname} onChange={(e) => setSname(e.target.value)} maxLength={120} /></label>
            <p>{scheduleText(series.cfg.schedule)}</p>
            <ul>
              <li>{I.check}<span>This is an example of the first send. Before every send, Clickwise writes a new e-mail and picks a new audience, learning from how the last ones did.</span></li>
              <li>{I.check}<span>{series.cfg.avoid > 0 ? `Nobody gets it if we wrote to them in the last ${series.cfg.avoid} days · at most ${fmtN(series.cfg.max)} people each time.` : `At most ${fmtN(series.cfg.max)} people each time.`}</span></li>
              <li>{I.check}<span>The server sends it from your account — nothing needs to stay open. You can pause or stop it at any time.</span></li>
            </ul>
          </div>
          <div className="cks-sgo-r">
            <small>Next sends</small>
            <ol>{nextSends.map((ms, i) => <li key={ms} className={i === 0 ? "is-first" : ""}><b>{fmtSend(ms)}</b><em>{i === 0 ? "this e-mail" : "written ~3 h before"}</em></li>)}</ol>
          </div>
        </div>
      )}
      {plan.risks.length > 0 && <div className="cks-watch">{I.warn}<span>{plan.risks.join(" · ")}</span></div>}
      {err && <p className="cks-err">{err}</p>}
      {series ? (live ? (
        <div className="cks-done">
          <span className="cks-done-ico">{I.check}</span>
          <div><b>The series is on</b><small>{`First send: ${fmtSendLong(live.firstAt)}. Clickwise writes each next one by itself, and the server sends it.`}</small></div>
          <button type="button" className="cks-btn is-main" onClick={() => x.go("email")}>See the campaigns{I.arrow}</button>
        </div>
      ) : (
        <div className="cks-plan-f">
          <small>{I.warn}Once on, it sends by itself on those dates</small>
          <button type="button" className="cks-btn is-ghost" onClick={again} disabled={busy}>{I.refresh}<span>Another example</span></button>
          <button type="button" className="cks-btn is-main is-big" onClick={activate} disabled={busy || !nextSends.length}>{busy ? <i className="cks-spin" /> : I.refresh}<span>Switch the series on</span></button>
        </div>
      )) : done ? (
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
          <small>{I.check}Nothing is sent — you check the drafts first</small>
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
