/* =====================================================================
   BASE · Marketing › E-mail › Clickstein — the marketing brain (2026-12-03).
   Insights: what worked and what flopped, measured by the app (brainEngine, no tokens) — leaderboards of
   campaigns / templates / audiences / senders with reasons, the drivers, the send-time grid, A/B tests, who
   responds, workflows — and "Ask Clickstein why": the AI reads that summary and explains (ai-gateway mk_brain).
   Create: one box ("a campaign to …"), with or without what the history taught → a plan (template, audience,
   campaign, follow-up workflow) the app creates as drafts. Nothing is sent from here.
   ===================================================================== */
import { useEffect, useMemo, useState } from "react";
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

function Chips({ flags, max = 3 }: { flags: Flag[]; max?: number }) {
  if (!flags.length) return null;
  return <span className="cks-chips">{flags.slice(0, max).map((f, i) => <i key={i} className={`cks-chip is-${f.tone}`}>{f.label}</i>)}</span>;
}
function Idx({ v }: { v: number }) {
  return <b className={`cks-idx ${v >= 120 ? "is-up" : v <= 80 ? "is-down" : ""}`} title="Engagement index: 100 = your average">{v}</b>;
}
function Rate({ k, v }: { k: string; v: number }) {
  return <span className="cks-rate"><small>{k}</small><b>{pct(v)}</b></span>;
}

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
      <div className="cks-seg" role="tablist">
        <button type="button" role="tab" aria-selected={view === "insights"} className={view === "insights" ? "is-on" : ""} onClick={() => setView("insights")}>{I.chart}<span>Insights</span></button>
        <button type="button" role="tab" aria-selected={view === "create"} className={view === "create" ? "is-on" : ""} onClick={() => setView("create")}>{I.wand}<span>Create</span></button>
      </div>
    </div>, x.bar);

  return (
    <div className="cks">
      {bar}
      <section className="cks-hero">
        <span className="cks-hero-ico">{I.brain}</span>
        <div className="cks-hero-t">
          <h2>Clickstein</h2>
          <p>Your marketing brain: why campaigns win, why they flop, and what to send next.</p>
        </div>
        <div className="cks-hero-facts">
          <span><b>{fmtN(an.cms.length)}</b><small>campaigns read</small></span>
          <span><b>{fmtN(an.cms.reduce((s, m) => s + m.deliv, 0))}</b><small>e-mails delivered</small></span>
          <span><b>{fmtN(tpls.length)}</b><small>templates</small></span>
          <span><b>{fmtN(x.lists.length)}</b><small>audiences</small></span>
        </div>
      </section>
      {!loaded ? <div className="cks-empty"><i className="cks-spin" />Reading your history…</div>
        : view === "insights" ? <InsightsView x={x} an={an} ins={ins} insErr={insErr} onCreate={() => setView("create")} />
        : <CreateView x={x} an={an} ins={ins} tpls={tpls} onTemplates={onTemplates} />}
    </div>
  );
}

/* ═════════════════════════════ Insights ═════════════════════════════ */
function InsightsView({ x, an, ins, insErr, onCreate }: { x: BrainCtx; an: Analysis; ins: Insights | null; insErr: string | null; onCreate: () => void }) {
  const [board, setBoard] = useState<Board>("campaigns");
  if (!an.ok) return (
    <div className="cks-empty is-big">{I.brain}<b>Not enough history yet</b><span>Clickstein learns from sent campaigns. Once three or more have gone out, it shows what works.</span>
      <button type="button" className="cks-btn is-main" onClick={onCreate}>{I.wand}Plan a campaign anyway</button></div>
  );
  const best = an.best;
  return (
    <div className="cks-grid">
      <div className="cks-kpis">
        <Kpi ico={I.mail} label="Open rate" v={pct(an.avg.open)} sub="of delivered e-mails" tone="pine" />
        <Kpi ico={I.arrow} label="Click rate" v={pct(an.avg.click)} sub={`${pct(an.avg.click / Math.max(0.0001, an.avg.open), 0)} of who opened`} tone="jade" />
        <Kpi ico={I.user} label="Reply rate" v={pct(an.avg.reply)} sub="real conversations" tone="lime" />
        <Kpi ico={I.warn} label="Bounces · unsubscribes" v={`${pct(an.avg.bounce)} · ${pct(an.avg.unsub, 2)}`} sub="list health" tone="plain" />
        <Kpi ico={I.clock} label="Best time to send" v={best ? `${DOW[best.dow]} ${BANDS[best.band].label}h` : "—"} sub={best ? `${pct(best.open, 0)} open, Madrid time` : "not enough e-mails yet"} tone="plain" />
      </div>
      <AskCard x={x} an={an} ins={ins} />
      <Drivers an={an} />
      <section className="cks-card cks-board">
        <header className="cks-h">
          <span className="cks-h-ico">{I.chart}</span>
          <div className="cks-h-t"><b>Winners and flops</b><em>Ranked by engagement against your average (100), with the reasons the numbers show</em></div>
          <div className="cks-tabs">
            {([["campaigns", "Campaigns"], ["templates", "Templates"], ["audiences", "Audiences"], ["senders", "Senders"]] as [Board, string][]).map(([k, l]) => (
              <button key={k} type="button" className={board === k ? "is-on" : ""} onClick={() => setBoard(k)}>{l}</button>
            ))}
          </div>
        </header>
        <Leader x={x} an={an} board={board} />
      </section>
      <TimeGrid an={an} />
      <AbCard an={an} />
      <Segments an={an} insErr={insErr} />
      <Workflows an={an} ins={ins} insErr={insErr} />
    </div>
  );
}
function Kpi({ ico, label, v, sub, tone }: { ico: React.ReactNode; label: string; v: string; sub: string; tone: string }) {
  return <div className={`cks-kpi is-${tone}`}><span className="cks-kpi-h"><small>{label}</small><i>{ico}</i></span><b>{v}</b><em>{sub}</em></div>;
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
    <section className={`cks-card cks-ask ${res ? "has-res" : ""}`}>
      <header className="cks-h">
        <span className="cks-h-ico">{I.spark}</span>
        <div className="cks-h-t"><b>Ask Clickstein why</b><em>{res ? `Read on ${fmtD(res.at)}` : "The AI reads what the app measured and explains it in plain words"}</em></div>
        {res && <button type="button" className="cks-btn is-ghost" onClick={ask} disabled={busy}>{busy ? <i className="cks-spin" /> : I.refresh}<span>Again</span></button>}
      </header>
      {!res ? (
        <div className="cks-ask-go">
          <QuickRead an={an} />
          <p>{`Why do some campaigns fly and others sink? Clickstein compares ${fmtN(an.cms.length)} campaigns — timing, subjects, audiences, templates, follow-ups — and tells you what to do next.`}</p>
          <button type="button" className="cks-btn is-lime" onClick={ask} disabled={busy}>{busy ? <i className="cks-spin" /> : I.spark}<span>{busy ? "Thinking…" : "Explain my e-mail"}</span></button>
          {err && <p className="cks-err">{err}</p>}
        </div>
      ) : (
        <div className="cks-ask-res">
          <p className="cks-headline">{res.r.headline}</p>
          <div className="cks-ask-cols">
            <div><h4 className="is-good">{I.up}Why they win</h4>{res.r.wins.map((w, i) => <Point key={i} t={w.title} d={w.detail} e={w.evidence} />)}</div>
            <div><h4 className="is-bad">{I.down}Why they flop</h4>{res.r.flops.map((w, i) => <Point key={i} t={w.title} d={w.detail} e={w.evidence} />)}</div>
          </div>
          {res.r.next.length > 0 && <div className="cks-next"><h4>{I.arrow}What to do next</h4><ol>{res.r.next.map((n, i) => <li key={i}><b>{n.action}</b>{n.why && <span>{n.why}</span>}</li>)}</ol></div>}
          {res.r.watch.length > 0 && <div className="cks-watch">{I.warn}<span>{res.r.watch.join(" · ")}</span></div>}
          {err && <p className="cks-err">{err}</p>}
        </div>
      )}
    </section>
  );
}
/** What the numbers say on their own — measured by the app, no AI. */
function QuickRead({ an }: { an: Analysis }) {
  const ups = an.drivers.filter((d) => d.dOpen > 0).sort((a, b) => b.dOpen - a.dOpen);
  const downs = an.drivers.filter((d) => d.dOpen < 0).sort((a, b) => a.dOpen - b.dOpen);
  const worst = [...an.cms].sort((a, b) => a.idx - b.idx).find((m) => m.flags.some((f) => f.tone === "bad"));
  const tired = [...an.templates, ...an.audiences].find((g) => g.flags.some((f) => f.label.startsWith("Wearing out")));
  const items: { tone: "up" | "down"; b: string; s: string }[] = [];
  if (an.best) items.push({ tone: "up", b: `Best window: ${DOW_LONG[an.best.dow]} ${BANDS[an.best.band].label}h`, s: `${pct(an.best.open, 0)} of e-mails sent then are opened` });
  if (ups[0]) items.push({ tone: "up", b: ups[0].label, s: `${pp(ups[0].dOpen)} opens · ${ups[0].n} campaigns` });
  if (downs[0]) items.push({ tone: "down", b: downs[0].label, s: `${pp(downs[0].dOpen)} opens · ${downs[0].n} campaigns` });
  if (worst) items.push({ tone: "down", b: worst.c.name, s: worst.flags.filter((f) => f.tone === "bad").map((f) => f.label).join(" · ") });
  if (tired) items.push({ tone: "down", b: tired.name, s: tired.flags.find((f) => f.label.startsWith("Wearing out"))!.label });
  if (!items.length) return null;
  return (
    <div className="cks-quick">
      <small>Quick read · measured, no AI</small>
      {items.slice(0, 5).map((it, i) => <div key={i} className={`cks-quick-i is-${it.tone}`}><i>{it.tone === "up" ? I.up : I.down}</i><span><b>{it.b}</b><em>{it.s}</em></span></div>)}
    </div>
  );
}
function Point({ t, d, e }: { t: string; d: string; e?: string }) {
  return <div className="cks-pt"><b>{t}</b><span>{d}</span>{e && <small>{e}</small>}</div>;
}

function Drivers({ an }: { an: Analysis }) {
  const xs = an.drivers.slice(0, 9);
  const max = Math.max(0.05, ...xs.map((d) => Math.abs(d.dOpen)));
  return (
    <section className="cks-card cks-drv">
      <header className="cks-h">
        <span className="cks-h-ico">{I.chart}</span>
        <div className="cks-h-t"><b>What moves the needle</b><em>Each campaign against similar ones (same template or kind) · opens, clicks, replies</em></div>
      </header>
      <div className="cks-drv-b">
        {xs.length === 0 && <p className="cks-mute">Nothing stands out yet — more campaigns will tell.</p>}
        {xs.map((d) => (
          <div key={d.key} className="cks-drv-r" title={`${d.n} campaigns · ${fmtN(d.people)} e-mails`}>
            <span className="cks-drv-l"><b>{d.label}</b><small>{d.group}{" · "}{`${d.n} campaigns`}</small></span>
            <span className="cks-drv-bar"><i className={d.dOpen >= 0 ? "is-up" : "is-down"} style={{ width: `${(Math.abs(d.dOpen) / max) * 50}%` }} /></span>
            <span className={`cks-drv-v ${d.dOpen >= 0 ? "is-up" : "is-down"}`}>{pp(d.dOpen)}</span>
            <span className="cks-drv-s"><small>clicks</small><b className={d.dClick >= 0 ? "is-up" : "is-down"}>{pp(d.dClick)}</b></span>
            <span className="cks-drv-s"><small>replies</small><b className={d.dReply >= 0 ? "is-up" : "is-down"}>{pp(d.dReply)}</b></span>
          </div>
        ))}
      </div>
      <p className="cks-foot">A trait that goes with better numbers is a strong hint, not proof — campaigns differ in more than one way.</p>
    </section>
  );
}

function Leader({ x, an, board }: { x: BrainCtx; an: Analysis; board: Board }) {
  const listBy = useMemo(() => new Map(x.lists.map((l) => [l.id, l.name])), [x.lists]);
  const rows: (CM | Group)[] = board === "campaigns" ? an.cms : board === "templates" ? an.templates : board === "audiences" ? an.audiences : an.senders;
  const ok = rows.filter((r) => r.deliv >= (board === "campaigns" ? 15 : 40));
  const sorted = [...ok].sort((a, b) => b.idx - a.idx);
  const top = sorted.slice(0, 6), flop = sorted.length > 6 ? [...sorted.slice(6)].sort((a, b) => flopScore(a) - flopScore(b)).slice(0, 6) : [];
  const line = (r: CM | Group) => {
    const isC = "c" in r;
    const name = isC ? r.c.name : r.name;
    const sub = isC ? <>{`${fmtD(r.c.started_at!)} · ${listBy.get(r.c.list_id ?? "") ?? "—"}`}</> : <>{r.n === 1 ? "1 campaign" : `${r.n} campaigns`}{" · "}{`${fmtN(r.deliv)} e-mails`}{r.sub && <>{" · "}{r.sub}</>}</>;
    return (
      <button key={isC ? r.c.id : r.id} type="button" className="cks-lr" onClick={() => isC && x.openCampaign(r.c.id)} disabled={!isC}>
        <Idx v={r.idx} />
        <span className="cks-lr-t"><b>{name}</b><small>{sub}</small><Chips flags={r.flags} /></span>
        <span className="cks-lr-m"><Rate k="open" v={r.open} /><Rate k="click" v={r.click} /><Rate k="reply" v={r.reply} /></span>
      </button>
    );
  };
  if (!ok.length) return <p className="cks-mute cks-pad">Not enough sent e-mails to rank yet.</p>;
  return (
    <div className="cks-lb">
      <div className="cks-lb-col"><h4 className="is-good">{I.up}Winners</h4>{top.map(line)}</div>
      <div className="cks-lb-col"><h4 className="is-bad">{I.down}Flops</h4>{flop.length ? flop.map(line) : <p className="cks-mute">Too few to call any a flop.</p>}</div>
    </div>
  );
}

function TimeGrid({ an }: { an: Analysis }) {
  const by = new Map(an.grid.map((g) => [`${g.dow}:${g.band}`, g]));
  const vals = an.grid.filter((g) => g.n >= 60).map((g) => g.open);
  const lo = Math.min(...vals, 1), hi = Math.max(...vals, 0);
  return (
    <section className="cks-card cks-time">
      <header className="cks-h">
        <span className="cks-h-ico">{I.clock}</span>
        <div className="cks-h-t"><b>When people open</b><em>Open rate by day and hour sent (Madrid) — every e-mail</em></div>
      </header>
      <div className="cks-hm">
        <span />
        {BANDS.map((b) => <small key={b.label} className="cks-hm-x">{b.label}</small>)}
        {[1, 2, 3, 4, 5, 6, 7].map((d) => (
          <div key={d} className="cks-hm-row">
            <small className="cks-hm-y">{DOW[d]}</small>
            {BANDS.map((_, bi) => {
              const g = by.get(`${d}:${bi}`);
              const k = g && g.n >= 60 ? (g.open - lo) / Math.max(0.0001, hi - lo) : -1;
              return <span key={bi} className={`cks-hm-c ${k < 0 ? "is-none" : k > 0.5 ? "is-dark" : ""}`} style={k >= 0 ? { ["--k" as any]: k.toFixed(3) } : undefined}
                title={g ? `${DOW_LONG[d]} ${BANDS[bi].label}h · ${pct(g.open)} open · ${pct(g.click)} click · ${fmtN(g.n)} e-mails` : "No e-mails sent then"}>{k >= 0 ? pct(g!.open, 0) : ""}</span>;
            })}
          </div>
        ))}
      </div>
    </section>
  );
}

function AbCard({ an }: { an: Analysis }) {
  return (
    <section className="cks-card cks-ab">
      <header className="cks-h">
        <span className="cks-h-ico">{I.ab}</span>
        <div className="cks-h-t"><b>A/B tests</b><em>Campaigns tagged ab-1, ab-2… compared in pairs</em></div>
      </header>
      <div className="cks-ab-b">
        {an.ab.length === 0 && <p className="cks-mute">No A/B tests yet. Tag two campaigns “ab-1” to compare them here.</p>}
        {an.ab.map((t) => {
          const m = Math.max(t.a.open, t.b.open, 0.01);
          return (
            <div key={t.key} className="cks-ab-r">
              <p className="cks-ab-what">{t.what}</p>
              {(["A", "B"] as const).map((s) => {
                const m2 = s === "A" ? t.a : t.b;
                return <div key={s} className={`cks-ab-l ${t.winner === s ? "is-win" : ""}`}><b>{s}</b><span className="cks-ab-bar"><i style={{ width: `${(m2.open / m) * 100}%` }} /></span><em>{pct(m2.open)}</em><small>{`${pct(m2.click)} click`}</small></div>;
              })}
              <span className={`cks-chip ${t.winner && t.clear ? "is-good" : "is-info"}`}>{t.winner ? `${t.winner} wins · ${pp(Math.abs(t.lift))} opens${t.clear ? "" : " · could be luck"}` : "Too close to call"}</span>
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
  const rows = [...(an.segments[d] ?? [])].sort((a, b) => b.open - a.open).slice(0, 12);
  const max = Math.max(0.01, ...rows.map((r) => r.open));
  const LBL: Record<string, string> = { position: "Role", sector: "Sector", country: "Country", language: "Language", relationship: "Relationship" };
  return (
    <section className="cks-card cks-seg-c">
      <header className="cks-h">
        <span className="cks-h-ico">{I.people}</span>
        <div className="cks-h-t"><b>Who responds</b><em>Every campaign e-mail, by who got it</em></div>
        {dims.length > 0 && <div className="cks-tabs">{dims.map((k) => <button key={k} type="button" className={d === k ? "is-on" : ""} onClick={() => setD(k)}>{LBL[k]}</button>)}</div>}
      </header>
      {insErr ? <p className="cks-mute cks-pad">{insErr}</p> : rows.length === 0 ? <p className="cks-mute cks-pad">Not enough e-mails per group yet.</p> : (
        <div className="cks-sg">
          <div className="cks-sg-h"><span /><small>E-mails</small><small>Open</small><small>Click</small><small>Reply</small></div>
          {rows.map((r) => (
            <div key={r.k} className="cks-sg-r">
              <b title={segLabel(d, r.k)}>{segLabel(d, r.k)}</b>
              <small>{fmtN(r.n)}</small>
              <span className="cks-sg-bar"><i style={{ width: `${(r.open / max) * 100}%` }} className={r.open >= an.avg.open ? "is-up" : "is-down"} /><em>{pct(r.open)}</em></span>
              <span>{pct(r.click)}</span>
              <span className={r.reply >= an.avg.reply * 1.4 ? "is-up" : ""}>{pct(r.reply)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Workflows({ an, ins, insErr }: { an: Analysis; ins: Insights | null; insErr: string | null }) {
  const xs = [...an.workflows].sort((a, b) => b.runs - a.runs).slice(0, 8);
  const e = ins?.engagement;
  return (
    <section className="cks-card cks-wf">
      <header className="cks-h">
        <span className="cks-h-ico">{I.flow}</span>
        <div className="cks-h-t"><b>Workflows and people</b><em>What runs by itself, and how engaged your contacts are</em></div>
      </header>
      {insErr ? <p className="cks-mute cks-pad">{insErr}</p> : (
        <div className="cks-wf-b">
          {e && (
            <div className="cks-eng">
              {([["champions", "Champions", "open 70%+"], ["engaged", "Engaged", "open 30–70%"], ["passive", "Passive", "open now and then"], ["never", "Never open", "3+ e-mails, no open"], ["repliers", "Have replied", "at least once"], ["bouncing", "Bounced", "check the address"]] as const).map(([k, l, s]) => (
                <span key={k} className={`cks-eng-i is-${k}`}><b>{fmtN((e as any)[k] ?? 0)}</b><small>{l}</small><em>{s}</em></span>
              ))}
            </div>
          )}
          {xs.length === 0 ? <p className="cks-mute">No workflow has run yet.</p> : xs.map((w) => (
            <div key={w.id} className="cks-wf-r">
              <span className="cks-wf-t"><b>{w.name}</b><small><i className={`cks-dot is-${w.status}`} />{w.status === "active" ? "On" : w.status === "paused" ? "Paused" : "Draft"}{" · "}{`${fmtN(w.runs)} people`}{" · "}{`${fmtN(w.tasks)} tasks`}</small></span>
              <span className="cks-lr-m"><Rate k="open" v={w.open} /><Rate k="click" v={w.click} /><Rate k="reply" v={w.reply} /></span>
            </div>
          ))}
        </div>
      )}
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
function CreateView({ x, an, ins, tpls, onTemplates }: { x: BrainCtx; an: Analysis; ins: Insights | null; tpls: BTpl[]; onTemplates: () => void }) {
  const [brief, setBrief] = useState("");
  const [make, setMake] = useState<Make>("campaign");
  const [learn, setLearn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [asked, setAsked] = useState<{ brief: string; make: Make; learn: boolean } | null>(null);
  const catalog = useMemo(() => catalogOf(x.w?.contacts ?? [], x.w?.companies ?? []), [x.w]);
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
