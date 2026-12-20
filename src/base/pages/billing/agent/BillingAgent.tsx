/* =====================================================================
   BASE 2026-12-02 · Billing › Agent — the billing agent (SQL 177), v3: as little as possible.
   Header (Billing's): Run now · Run & send · Adjust.
   Left: your agent — what it is doing next, a chat about the report on screen (it answers questions and turns
   requests into a plan you approve: nothing changes until "Do it"), and Run now.
   Right: the last report, plainly — when, ready / to review / blocked, what it found (one line per kind; open one
   to see the drafts and fix or ignore them), Review & send. Earlier reports in a menu.
   The checks are plain rules (billing-flows agent_run / agent_due); the AI only reads and plans (ai-gateway
   agent_command).
   ===================================================================== */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { myConnections, type MailAcct } from "../../../../components/api/marketingHub";
import { aiStatus, aiWhyNot, type AiStatus } from "../../../api/ai";
import ClientLogo from "../ClientLogo";
import { fmtDate, money, money0, type BClient, type Draft, type InvLine, type Invoice, type WorkEntry } from "../billingApi";
import { loadFlowsAll, loadMkTemplates, type BillFlow, type Blueprint, type Entity, type MkTpl } from "../flows/flowsApi";
import { I, Ico } from "../flows/flowsUi";
import "../flows/BillingFlows.css";
import AgentCollections from "./AgentCollections";
import AgentSetup, { Stepper } from "./AgentSetup";
import {
  AGENT_EMPTY, RULE_META, applyFixes, askAgent, dayOf, findingKey, findingText, fixText, loadAgent, loadRuns, planOf, ruleName, rulesOf, runAgent, saveAgent,
  type Agent, type AgentFix, type Item, type Op, type RuleKey, type Run, type Step,
} from "./agentApi";
import "./BillingAgent.css";

const BOT = "M12 8V4H8M4 12a8 8 0 0 1 8-8M8 14h.01M16 14h.01M5 10h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z";
const WAND = "M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M15 9h.01M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5";
const SLIDERS = "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6";
const EYE_OFF = "M17.9 17.9A10 10 0 0 1 12 20c-7 0-11-8-11-8a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 11 8 11 8a18 18 0 0 1-2.2 3.2M1 1l22 22M14.1 14.1a3 3 0 1 1-4.2-4.2";
const HIST = "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2";
const UP = "M7 17 17 7M8 7h9v9";
const DOWN = "M7 7l10 10M17 8v9H8";
const SUGGEST = ["Fix everything you can", "Bring every draft within 25% of its client's usual", "Which clients are far from their usual?", "Ignore the IBAN warning from now on"];

type Msg = { id: number; who: "agent" | "me"; text: string | string[]; stats?: { ready: number; of: number; check: number; amount: number }; /** written by the AI, in the user's language: not run through the translator */ ai?: boolean; chips?: { t: string; n: number }[]; steps?: Step[]; state?: "ask" | "done" | "off" };
let MID = 1;
// each kind of finding has its colour on its card
const RULE_TONE: Partial<Record<RuleKey, string>> = { data: "red", deviation: "violet", dates: "blue", client: "teal", unbilled: "amber", vat: "pink", vague: "slate", duplicate: "orange", max_total: "violet", zero: "slate", routing: "teal", iban: "blue" };

export default function BillingAgent({ clients, invoices, unbilled, siteOf, meEmail, fixDraft, workLines, reload, onOpen, onSend, slotR }: {
  clients: BClient[]; invoices: Invoice[] | null; unbilled: WorkEntry[]; siteOf: (id: string | null, email?: string | null) => string; meEmail: string;
  fixDraft: (inv: Invoice, change: (d: Draft) => Draft) => Promise<void>;
  workLines: (entries: WorkEntry[], clientId: string | null) => InvLine[];
  reload: () => Promise<void>; onOpen: (inv: Invoice) => void; onSend: (ids: string[], box: string | null) => void;
  /** Billing's header, right side: the agent's buttons go there. */
  slotR?: HTMLElement | null;
}) {
  const [agent, setAgent] = useState<Agent | null | undefined>(undefined);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [flows, setFlows] = useState<BillFlow[]>([]);
  const [bps, setBps] = useState<Blueprint[]>([]);
  const [ents, setEnts] = useState<Entity[]>([]);
  const [tpls, setTpls] = useState<MkTpl[]>([]);
  const [boxes, setBoxes] = useState<MailAcct[]>([]);
  const [ai, setAi] = useState<AiStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [setup, setSetup] = useState<false | number>(false);
  const [running, setRunning] = useState<null | "run" | "mail">(null);
  const [open, setOpenG] = useState<Set<string>>(new Set());
  const [cmd, setCmd] = useState("");
  const [asking, setAsking] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [doing, setDoing] = useState<{ done: number; of: number; msg: number } | null>(null);
  const [toastT, setToastT] = useState<string | null>(null);
  const [capPct, setCapPct] = useState<number | null>(null);
  const [histOpen, setHistOpen] = useState(false);
  const histRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!histOpen) return;
    const off = (e: MouseEvent) => { if (!histRef.current?.contains(e.target as Node)) setHistOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setHistOpen(false); };
    window.addEventListener("mousedown", off, true); window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("mousedown", off, true); window.removeEventListener("keydown", esc); };
  }, [histOpen]);
  const [selId, setSelId] = useState<string | null>(null);
  /** BASE 2026-12-20: the right side shows the drafts' report or Collections (what's overdue) */
  const [tab, setTab] = useState<"drafts" | "collections">(() => (new URLSearchParams(window.location.search).get("tab") === "collections" ? "collections" : "drafts"));
  const tm = useRef(0);
  const logRef = useRef<HTMLDivElement>(null);
  const toast = useCallback((t: string) => { setToastT(t); window.clearTimeout(tm.current); tm.current = window.setTimeout(() => setToastT(null), 3600); }, []);

  const loadSetup = useCallback(async () => {
    const [fa, mc] = await Promise.all([loadFlowsAll().catch(() => null), myConnections().catch(() => null)]);
    setFlows(fa?.flows ?? []); setBps(fa?.blueprints ?? []); setEnts(fa?.entities ?? []);
    setBoxes((mc?.mail ?? []).filter((b) => b.status !== "error"));
  }, []);
  useEffect(() => {
    void (async () => {
      try { const [a, r] = await Promise.all([loadAgent(), loadRuns()]); setAgent(a); setRuns(r); }
      catch (e) { setErr((e as Error).message); setAgent(null); setRuns([]); }
    })();
    void loadSetup();
    loadMkTemplates().then(setTpls).catch(() => {});
    aiStatus().then(setAi).catch(() => setAi(null));
  }, [loadSetup]);

  // the report shown: the latest, or one picked from the earlier ones
  const latest = runs?.[0] ?? null;
  const run = (selId && runs?.find((r) => r.id === selId)) || latest;
  const isLatest = !!run && run.id === latest?.id;
  const rules = rulesOf(agent?.rules);
  const draftIds = useMemo(() => new Set((invoices ?? []).filter((i) => i.status === "draft").map((i) => i.id)), [invoices]);
  const items = useMemo(() => (run?.items ?? []).filter((i) => !isLatest || !invoices || draftIds.has(i.id)), [run, isLatest, invoices, draftIds]);
  const groups = useMemo(() => {
    const m = new Map<string, { k: RuleKey; its: Item[]; fix: number }>();
    items.forEach((it) => it.findings.forEach((f) => {
      const g = m.get(f.rule) ?? { k: f.rule, its: [], fix: 0 };
      if (!g.its.includes(it)) g.its.push(it);
      if (f.fix) g.fix++;
      m.set(f.rule, g);
    }));
    const order = RULE_META.map((r) => r.k);
    return [...m.values()].sort((a, b) => {
      const ba = a.its.some((i) => i.findings.some((f) => f.rule === a.k && f.lv === "block")) ? 0 : 1;
      const bb = b.its.some((i) => i.findings.some((f) => f.rule === b.k && f.lv === "block")) ? 0 : 1;
      return ba - bb || b.its.length - a.its.length || order.indexOf(a.k) - order.indexOf(b.k);
    });
  }, [items]);
  const nReady = items.filter((i) => i.level === "ready").length;
  const nCheck = items.filter((i) => i.level === "check").length;
  const nBlock = items.filter((i) => i.level === "blocked").length;
  const readyTotal = items.filter((i) => i.level === "ready").reduce((a, i) => a + i.total, 0);
  const fixable = items.reduce((a, i) => a + i.findings.filter((f) => f.fix).length, 0);
  const invOf = (id: string) => invoices?.find((i) => i.id === id) ?? null;
  const box = boxes.find((b) => b.id === agent?.sender_account) ?? null;
  const busy = !!running || !!doing;
  const aiOk = !!ai?.has_key && !!ai.allowance?.allowed;

  /* ---------- the chat ---------- */
  const say = (m: Omit<Msg, "id">) => setMsgs((xs) => [...xs, { ...m, id: MID++ }]);
  const sayReport = (r: Run | null, its: Item[]) => {
    if (!r) return;
    const ready = its.filter((i) => i.level === "ready");
    const fx = its.reduce((a, i) => a + i.findings.filter((f) => f.fix).length, 0);
    const by = new Map<string, number>();
    its.forEach((it) => new Set(it.findings.map((f) => f.rule)).forEach((k) => by.set(k, (by.get(k) ?? 0) + 1)));
    say({
      who: "agent",
      stats: its.length ? { ready: ready.length, of: its.length, check: its.filter((i) => i.level !== "ready").length, amount: ready.reduce((a, i) => a + i.total, 0) } : undefined,
      text: !its.length ? "There are no drafts waiting. When there are, I'll check them."
        : [`I checked ${its.length} drafts.`, `${ready.length} are ready to send (${money0(ready.reduce((a, i) => a + i.total, 0))}).`, ...(fx ? [`I can fix ${fx} things for you — just ask.`] : [])],
      chips: [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => ({ t: ruleName(k), n })),
    });
  };
  // the first message: the report on screen, in words
  const greeted = useRef(false);
  useEffect(() => {
    if (greeted.current || !runs || agent === undefined || !invoices) return;
    greeted.current = true;
    if (latest) sayReport(latest, items); else say({ who: "agent", text: "Hi! I haven't checked your drafts yet. Press Run now and I'll tell you what's ready to send." });
  }, [runs, agent, invoices]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" }); }, [msgs.length, asking]);

  const doRun = async (email: boolean) => {
    setRunning(email ? "mail" : "run"); setErr(null);
    const r = await runAgent(email);
    setRunning(null);
    if ("error" in r) { setErr(r.error); say({ who: "agent", text: `I couldn't check the drafts: ${r.error}` }); return null; }
    setRuns((xs) => [r, ...(xs ?? [])]); setSelId(null);
    setAgent((a) => (a ? { ...a, last_run_at: r.finished_at } : a));
    sayReport(r, r.items);
    if (email) say({ who: "agent", text: r.email_error ? `The report is here, but it wasn't e-mailed: ${r.email_error}` : `I've e-mailed the report to ${r.emailed_to.join(", ")}.` });
    return r;
  };
  const save = async (p: Partial<Agent>) => {
    const merged = { ...(agent ?? AGENT_EMPTY), ...p };
    const a = await saveAgent(merged, !!agent);
    const next = a && a.schedule ? a : merged;
    setAgent(next); return next;
  };
  // billing day (SQL 178): approve the date the ready drafts go out on — or, one that already waited for you, now
  const bill = agent?.billing;
  const billDate = bill?.on && bill.next_at ? dayOf(bill.next_at) : null;
  const waitDate = bill?.on && bill.send === "approve" && bill.waiting && bill.approved !== bill.waiting ? bill.waiting : null;
  const approve = async (date: string | null, now = false) => {
    if (!bill) return;
    try {
      await save(now && date ? { billing: { ...bill, approved: date, waiting: null, cont: { date, out: [] } }, due_at: new Date().toISOString() } : { billing: { ...bill, approved: date } });
      toast(date ? (now ? "Approved — they go out in the next few minutes" : `Approved — the ready ones go out on ${fmtDate(date)}`) : "Approval taken back");
    } catch (e) { setErr((e as Error).message); }
  };
  const ask = async (text: string) => {
    const t = text.trim();
    if (!t || asking || !run) return;
    say({ who: "me", text: t }); setCmd(""); setAsking(true); setErr(null);
    const r = await askAgent(t, run, rules, items);
    setAsking(false);
    if ("error" in r) { say({ who: "agent", text: r.error }); return; }
    const steps = planOf(r.ops as Op[], items).filter((s) => s.ids.length || s.rules || s.send);
    say({ who: "agent", ai: !!r.reply, text: r.reply || (steps.length ? "Here's what I'd do:" : "I couldn't turn that into changes."), steps: steps.length ? steps : undefined, state: steps.length ? "ask" : undefined });
  };
  /** A click on Fix / Ignore / Bring them in: the agent asks in the chat, you approve there. */
  const propose = (ops: Op[], text: string) => {
    const steps = planOf(ops, items).filter((s) => s.ids.length || s.rules || s.send);
    if (!steps.length) { toast("Nothing to change there"); return; }
    say({ who: "agent", text, steps, state: "ask" });
  };
  const decide = (id: number, state: "done" | "off") => setMsgs((xs) => xs.map((m) => (m.id === id ? { ...m, state } : m)));
  const execute = async (msg: Msg) => {
    const steps = msg.steps ?? [];
    const per = new Map<string, AgentFix[]>();
    steps.forEach((s) => s.fixes.forEach((fx, id) => per.set(id, [...(per.get(id) ?? []), ...fx])));
    const ids = [...per.keys()].filter((id) => invOf(id));
    setDoing({ done: 0, of: ids.length, msg: msg.id }); setErr(null);
    let failed = 0;
    for (let k = 0; k < ids.length; k++) {
      try { await fixDraft(invOf(ids[k])!, (d) => applyFixes(d, per.get(ids[k])!, (eids, dd) => workLines(unbilled.filter((w) => eids.includes(w.id)), dd.client_id || null))); }
      catch { failed++; }
      setDoing({ done: k + 1, of: ids.length, msg: msg.id });
    }
    const ign = steps.flatMap((s) => s.ignore);
    const rp = steps.reduce((acc, s) => (s.rules ? { ...acc, ...Object.fromEntries(Object.entries(s.rules).map(([k, v]) => [k, { ...(acc as any)[k], ...v }])) } : acc), {} as Agent["rules"]);
    if (agent && (ign.length || Object.keys(rp).length)) {
      const seen = new Set((agent.ignored ?? []).map((x) => `${x.invoice_id}|${x.rule}`));
      const nextRules = { ...agent.rules };
      Object.entries(rp).forEach(([k, v]) => { (nextRules as any)[k] = { ...(nextRules as any)[k], ...v }; });
      await save({ ignored: [...(agent.ignored ?? []), ...ign.filter((x) => !seen.has(`${x.invoice_id}|${x.rule}`))], rules: nextRules }).catch((e) => setErr((e as Error).message));
    }
    decide(msg.id, "done");
    say({ who: "agent", text: `Done${ids.length ? ` — ${ids.length - failed} draft${ids.length - failed === 1 ? "" : "s"} changed` : ""}${failed ? `, ${failed} couldn't be saved` : ""}${ign.length ? `, ${ign.length} finding${ign.length === 1 ? "" : "s"} ignored` : ""}. Checking again…` });
    if (ids.length) await reload();
    setDoing(null);
    const r = await doRun(false);
    if (steps.some((s) => s.send) && r) onSend(r.items.filter((i) => i.level === "ready").map((i) => i.id), agent?.sender_account ?? null);
  };
  const clearIgnored = async () => { await save({ ignored: [] }); setHistOpen(false); await doRun(false); };

  /* ---------- views ---------- */
  const setupEl = setup !== false && (
    <AgentSetup startAt={setup} init={agent ?? AGENT_EMPTY} exists={!!agent} ents={ents} bps={bps} flows={flows} tpls={tpls} boxes={boxes} clients={clients} siteOf={siteOf} meEmail={meEmail}
      onReload={loadSetup} toast={toast} onClose={() => setSetup(false)}
      onSave={async (p, runNow) => { await save(p); setSetup(false); toast("The agent is set up"); if (runNow) await doRun(false); }} />
  );
  if (agent === undefined) return <div className="bag"><div className="bag-skel" /><div className="bag-skel is-2" /></div>;

  if (!agent) return (
    <div className="bag">
      <section className="bag-intro">
        <div className="bag-intro-t">
          <span className="bag-bot"><Ico d={BOT} s={26} /></span>
          <small>Billing agent</small>
          <h2>Let an agent check every invoice before it goes out</h2>
          <p>Set it up once — who invoices, how invoices look and go out, and the rules to check. Then it reads every draft when you ask (or on a date you pick) and sends you one report: what's ready, what to look at, and what it can fix for you. Nothing changes or goes out without your OK.</p>
          <button className="bag-cta" onClick={() => setSetup(0)}><Ico d={I.play} s={15} />Set up the agent</button>
          {err && <p className="bag-err"><Ico d={I.alert} s={14} />{err}</p>}
        </div>
        <ol className="bag-intro-steps">
          {[["Who invoices", "Your issuing company — picked or added here", I.building], ["The invoice", "A blueprint, designed by hand or with AI", I.doc], ["How they go out", "Your workflows and a mailbox", I.flow], ["The rules", "Deviation, dates, data, VAT, duplicates, work not billed…", I.check], ["The report", "In the app and by e-mail, when you say", I.mail]].map(([t, d, ic], i) => (
            <li key={t}><i>{i + 1}</i><span className="bag-intro-ic"><Ico d={ic} s={15} /></span><span><b>{t}</b><small>{d}</small></span></li>
          ))}
        </ol>
      </section>
      {setupEl}
    </div>
  );

  const nextTxt = agent.enabled && agent.next_run_at ? `Next report ${new Date(agent.next_run_at).toLocaleString(undefined, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}` : "Runs when you ask";
  const headBtns = (
    <span className="bag3-hb">
      <button className="bag3-hbtn is-main" onClick={() => void doRun(false)} disabled={busy}><Ico d={I.play} s={14} />{running === "run" ? "Checking…" : "Run now"}</button>
      <button className="bag3-hbtn" onClick={() => void doRun(true)} disabled={busy || !box} title={box ? `Runs, then e-mails the report from ${box.email}` : "Pick the agent's mailbox in Adjust"}><Ico d={I.send} s={14} />{running === "mail" ? "Sending…" : "Run & send"}</button>
      <button className="bag3-hbtn" onClick={() => setSetup(0)} disabled={busy}><Ico d={SLIDERS} s={14} />Adjust</button>
    </span>
  );
  const todayD = new Date().toISOString().slice(0, 10);
  const nOverdue = (invoices ?? []).filter((i) => i.status === "sent" && !i.paid_date && i.due_date && i.due_date < todayD).length;
  const when = (s: string) => new Date(s).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="bag is-v3">
      {slotR ? createPortal(headBtns, slotR) : headBtns}

      {/* ---------- left: your agent and the chat ---------- */}
      <section className="bag3-agent">
        <header className="bag3-me">
          <span className={`bag2-orb ${running || asking ? "is-busy" : ""}`}><i /><Ico d={BOT} s={20} /></span>
          <span className="bag3-me-t"><b>Your agent</b>{running && <small>Checking your drafts…</small>}</span>
          <button className="bag3-run" onClick={() => void doRun(false)} disabled={busy}><Ico d={I.play} s={13} />{running === "run" ? "Checking…" : "Run now"}</button>
        </header>
        <div className="bag3-log" ref={logRef}>
          {msgs.map((m) => (
            <div key={m.id} className={`bag3-msg is-${m.who}`}>
              {m.who === "agent" && <span className="bag3-av"><Ico d={I.spark} s={13} /></span>}
              <div className="bag3-bub">
                <p className={m.ai || m.who === "me" ? "notranslate" : ""}>{Array.isArray(m.text) ? m.text.map((t, k) => <span key={k}>{t}{k < m.text.length - 1 ? " " : ""}</span>) : m.text}</p>
                {m.stats && (
                  <span className="bag3-mstats">
                    <span><b className="is-g">{`${m.stats.ready}/${m.stats.of}`}</b><small>ready</small></span>
                    <span><b>{money0(m.stats.amount)}</b><small>to bill</small></span>
                    <span><b className="is-a">{m.stats.check}</b><small>to review</small></span>
                  </span>
                )}
                {m.chips && m.chips.length > 0 && <span className="bag3-chips">{m.chips.map((c) => <span key={c.t}>{c.t}<b>{c.n}</b></span>)}</span>}
                {m.steps && (
                  <div className={`bag3-plan is-${m.state}`}>
                    <ol>{m.steps.map((s, k) => <li key={k}><i>{k + 1}</i><span><b>{s.title}</b><small>{s.detail}</small></span></li>)}</ol>
                    {m.state === "ask" && (doing?.msg === m.id
                      ? <span className="bag-prog"><i style={{ width: `${doing.of ? (doing.done / doing.of) * 100 : 100}%` }} /><em>{`Changing ${doing.done} of ${doing.of}…`}</em></span>
                      : <span className="bag3-plan-a">
                          <button className="bag3-do" onClick={() => void execute(m)} disabled={busy}><Ico d={I.check} s={13} />Do it</button>
                          <button className="bag3-no" onClick={() => decide(m.id, "off")} disabled={busy}>Not now</button>
                        </span>)}
                    {m.state === "done" && <small className="bag3-plan-s"><Ico d={I.check} s={12} />Done</small>}
                    {m.state === "off" && <small className="bag3-plan-s is-off">Left as it was</small>}
                  </div>
                )}
              </div>
            </div>
          ))}
          {(asking || running) && <div className="bag3-msg is-agent"><span className="bag3-av"><Ico d={I.spark} s={12} /></span><div className="bag3-bub is-typing"><i /><i /><i /></div></div>}
        </div>
        {aiOk && run && !msgs.some((m) => m.who === "me") && (
          <div className="bag3-sugg">
            <small>Try asking</small>
            <span className="bag3-sugg-g">
              {SUGGEST.map((x, k) => <button key={x} onClick={() => void ask(x)} disabled={asking || busy}><i><Ico d={[WAND, I.right, I.users, EYE_OFF][k] ?? I.spark} s={13} /></i><span>{x}</span></button>)}
            </span>
          </div>
        )}
        <form className="bag3-ask" onSubmit={(e) => { e.preventDefault(); void ask(cmd); }}>
          <Ico d={I.spark} s={16} />
          <input value={cmd} onChange={(e) => setCmd(e.target.value)} disabled={!aiOk || asking || busy || !run}
            placeholder={!run ? "Run the agent first" : aiOk ? "Ask about this report, or tell me what to fix…" : ai?.session === false ? "Your session has ended — sign in again to use the chat" : ai && !ai.has_key && ai.allowance === null ? "The AI isn't answering right now — try again in a moment" : "The chat needs AI switched on for your company"} />
          <button type="submit" disabled={!aiOk || !cmd.trim() || asking || busy || !run} aria-label="Send" title={!ai || aiOk ? "" : aiWhyNot(ai.allowance)}><Ico d={I.send} s={15} /></button>
        </form>
      </section>

      {/* ---------- right: the last report, plainly ---------- */}
      <section className="bag3-rep">
        <div className="bcol-tabs" role="tablist" aria-label="What the agent shows">
          <button role="tab" aria-selected={tab === "drafts"} className={tab === "drafts" ? "is-on" : ""} onClick={() => setTab("drafts")}><Ico d={I.doc} s={14} />Drafts{run ? <em>{run.items.length}</em> : null}</button>
          <button role="tab" aria-selected={tab === "collections"} className={tab === "collections" ? "is-on" : ""} onClick={() => setTab("collections")}><Ico d="M12 8v4l3 3M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" s={14} />Collections{nOverdue > 0 && <em className="is-red">{nOverdue}</em>}</button>
        </div>
        {tab === "collections" ? <AgentCollections invoices={invoices} siteOf={siteOf} onOpen={onOpen} reload={reload} mailbox={box?.email ?? null} /> : !run ? (
          <div className="bag3-empty"><span className="bag2-orb is-big"><i /><Ico d={BOT} s={28} /></span><b>No report yet</b><small>Press Run now and the agent checks every draft.</small></div>
        ) : (
          <>
            <header className="bag3-rep-h">
              <span className="bag3-rep-t">
                <b>{isLatest ? "Last report" : "Earlier report"}</b>
                <span className="bag3-pills">
                  <em><Ico d={HIST} s={12} />{new Date(run.started_at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</em>
                  <em>{run.emailed_to.length ? <><Ico d={I.mail} s={12} /><span>Sent to</span> <span className="notranslate">{run.emailed_to.join(", ")}</span></> : <><Ico d={I.mail} s={12} />{run.email_error ? "Not e-mailed" : "In the app only"}</>}</em>
                  <em className="is-next"><Ico d={I.cal} s={12} />{nextTxt}</em>
                </span>
              </span>
              <span className="bag3-hist" ref={histRef}>
                <button className="bag3-histb" onClick={() => setHistOpen(!histOpen)} aria-expanded={histOpen}><Ico d={HIST} s={13} />{`Earlier · ${runs?.length ?? 0}`}<Ico d={I.down} s={12} /></button>
                {histOpen && (
                  <div className="bag3-histm" onMouseLeave={() => setHistOpen(false)}>
                    {runs?.map((r, k) => (
                      <button key={r.id} className={r.id === run.id ? "is-on" : ""} onClick={() => { setSelId(k === 0 ? null : r.id); setHistOpen(false); }}>
                        <b>{when(r.started_at)}</b><small>{`${r.summary.ready} ready · ${r.summary.check} to review`}</small>
                        {r.emailed_to.length > 0 && <Ico d={I.mail} s={12} />}
                      </button>
                    ))}
                    {(agent.ignored?.length ?? 0) > 0 && <button className="is-ign" onClick={() => void clearIgnored()}><Ico d={EYE_OFF} s={12} />{`Show the ${agent.ignored.length} ignored again`}</button>}
                  </div>
                )}
              </span>
            </header>

            {isLatest && bill?.on && bill.send !== "off" && (waitDate || billDate) && (
              <div className={`bag3-appr ${waitDate ? "is-wait" : bill.send === "auto" ? "is-auto" : bill.approved === billDate ? "is-ok" : ""}`}>
                <span className="bag3-appr-ic"><Ico d={waitDate ? I.alert : bill.send === "auto" || bill.approved === billDate ? I.check : I.cal} s={15} /></span>
                <span className="bag3-appr-t">
                  <b>{waitDate ? `Billing day ${fmtDate(waitDate)} is waiting for you` : `Billing day · ${fmtDate(billDate!)}`}</b>
                  <small>{waitDate ? `Nothing went out. ${nReady} ready (${money0(readyTotal)}) go out as soon as you approve.`
                    : bill.send === "auto" ? `The ${nReady} ready ones go out by themselves that day; the rest stay as drafts.`
                    : bill.approved === billDate ? `Approved: the ready ones go out that day — ${nReady} right now.` : `The ${nReady} ready ones (${money0(readyTotal)}) go out that day once you approve.`}</small>
                </span>
                {waitDate ? <button className="bag3-appr-b" disabled={!nReady} onClick={() => void approve(waitDate, true)}><Ico d={I.send} s={14} />Approve & send now</button>
                  : bill.send === "approve" && (bill.approved === billDate
                    ? <button className="bag3-appr-b is-ghost" onClick={() => void approve(null)}>Undo</button>
                    : <button className="bag3-appr-b" onClick={() => void approve(billDate)}><Ico d={I.check} s={14} />Approve</button>)}
              </div>
            )}
            <div className="bag3-sum">
              <div className="bag3-figs">
                <span className="bag3-fig is-main"><b>{nReady}<small>{`/${items.length}`}</small></b><em>ready to send</em></span>
                <span className="bag3-fig"><b className="is-green">{money0(readyTotal)}</b><em>ready to bill</em></span>
                <span className="bag3-fig"><b className="is-amber">{nCheck}</b><em>to review</em></span>
                {nBlock > 0 && <span className="bag3-fig"><b className="is-red">{nBlock}</b><em>blocked</em></span>}
                {isLatest ? (
                  <span className="bag3-cta">
                    {fixable > 0 && <button className="bag3-fix" disabled={busy} onClick={() => propose([{ op: "fix" }], `Shall I fix the ${fixable} things I can? It changes the drafts, nothing is sent.`)}><Ico d={WAND} s={15} />Fix for me<em>{fixable}</em></button>}
                    <button className="bag3-go" disabled={!nReady || busy} onClick={() => onSend(items.filter((i) => i.level === "ready").map((i) => i.id), agent.sender_account)}><Ico d={I.send} s={15} />Review & send<em>{nReady}</em></button>
                  </span>
                ) : (
                  <span className="bag3-cta"><button className="bag3-fix" onClick={() => setSelId(null)}>Back to the last report</button></span>
                )}
              </div>
              <span className="bag3-bar"><i className="is-ready" style={{ flex: nReady }} /><i className="is-check" style={{ flex: nCheck }} /><i className="is-block" style={{ flex: nBlock }} /></span>
            </div>

            {groups.length > 0 && <div className="bag3-sec"><span>What I found</span><em>{groups.length}</em><small>{`${fixable} things I can fix · the rest are your call`}</small></div>}
            <div className="bag3-scroll">
            {items.length > 0 && !groups.length && <div className="bag2-clear"><Ico d={I.check} s={18} /><b>All clear</b><small>Every draft passes your rules.</small></div>}
            <div className="bag3-found">
              {groups.map((g) => {
                const meta = RULE_META.find((r) => r.k === g.k);
                const isOpen = open.has(g.k);
                const block = g.its.some((i) => i.findings.some((f) => f.rule === g.k && f.lv === "block"));
                const devPct = Number(rules.deviation.pct) || 25;
                const share = items.length ? g.its.length / items.length : 0;
                return (
                  <div key={g.k} className={`bag3-f is-${RULE_TONE[g.k] ?? "amber"} ${isOpen ? "is-open" : ""} ${block ? "is-block" : ""}`}>
                    <button className="bag3-f-h" onClick={() => setOpenG((s) => { const n = new Set(s); if (n.has(g.k)) n.delete(g.k); else n.add(g.k); return n; })}>
                      <span className="bag3-f-ic"><Ico d={meta?.icon ?? I.alert} s={16} /></span>
                      <span className="bag3-f-t"><b>{ruleName(g.k)}</b><small>{meta?.d}</small></span>
                      <span className="bag3-f-share">
                        <svg className="bag3-ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15" /><circle cx="18" cy="18" r="15" style={{ strokeDasharray: `${Math.max(2, share * 94.25)} 94.25` }} /></svg>
                        <span className="bag3-f-n"><b>{g.its.length}</b><small>{`of ${items.length} drafts`}</small></span>
                      </span>
                      {g.fix > 0 ? <em className="bag3-f-fx"><Ico d={WAND} s={11} />{`${g.fix} fixable`}</em> : <em className="bag3-f-fx is-you">Your call</em>}
                      <span className="bag3-f-chev"><Ico d={I.down} s={15} /></span>
                    </button>
                    <div className="bag3-f-w" inert={!isOpen}>
                      <div className="bag3-f-b">
                        {isLatest && (
                          <div className="bag3-f-a">
                            {g.k === "deviation" && (
                              <span className="bag-cap"><span>Within</span><Stepper value={capPct ?? devPct} min={1} max={300} step={5} unit="%" onChange={setCapPct} />
                                <button className="bag-btn is-sm is-lime" disabled={busy} onClick={() => propose([{ op: "cap", pct: capPct ?? devPct, scope: { rules: ["deviation"] } }], `Shall I scale the drafts more than ${capPct ?? devPct}% off their client's usual so they deviate ${capPct ?? devPct}%?`)}><Ico d={WAND} s={13} />Bring them in</button></span>
                            )}
                            {g.fix > 0 && g.k !== "deviation" && <button className="bag-btn is-sm is-lime" disabled={busy} onClick={() => propose([{ op: "fix", rules: [g.k] }], `${meta?.fixes ?? "Fix it"} — on ${g.fix} draft${g.fix === 1 ? "" : "s"}?`)}><Ico d={WAND} s={13} />{`Fix ${g.fix}`}</button>}
                            <button className="bag-btn is-sm" disabled={busy} onClick={() => propose([{ op: "ignore", rules: [g.k] }], `Shall I stop flagging “${ruleName(g.k)}” on these ${g.its.length} draft${g.its.length === 1 ? "" : "s"}?`)}><Ico d={EYE_OFF} s={13} />Ignore</button>
                          </div>
                        )}
                        {g.its.map((it) => {
                          const fs = it.findings.filter((f) => f.rule === g.k);
                          const keyF = fs.find((f) => findingKey(f));
                          const key = keyF ? findingKey(keyF) : null;
                          const rest = fs.filter((f) => f !== keyF);
                          const inv = invOf(it.id);
                          return (
                            <div key={it.id} className="bag3-row">
                              <ClientLogo name={it.client} website={siteOf(it.client_id, inv?.bill_to?.email)} size={28} />
                              <span className="bag3-row-c"><b>{it.client}</b><small>{rest.length ? rest.map((f) => findingText(f)).join(" · ") : <><span className="notranslate">{it.number || "—"}</span>{it.issue_date ? ` · ${fmtDate(it.issue_date)}` : ""}</>}</small></span>
                              {key ? <span className={`bag3-row-k ${key.dir ? `is-${key.dir}` : ""}`}><b>{key.dir && <Ico d={key.dir === "up" ? UP : DOWN} s={13} />}{key.v}</b><small>{key.s}</small></span> : <span />}
                              <span className="bag3-row-t">{money(it.total)}</span>
                              {isLatest && (
                                <span className="bag3-row-a">
                                  {fs.some((f) => f.fix) && <button className="bag-ib is-fix" disabled={busy} title={fixText(fs.find((f) => f.fix)!.fix!, it)} onClick={() => propose([{ op: "fix", rules: [g.k], scope: { numbers: [it.number] } }], `${fixText(fs.find((f) => f.fix)!.fix!, it)} — ${it.client} ${it.number}?`)}><Ico d={WAND} s={13} /></button>}
                                  {inv && <button className="bag-ib" title="Open the invoice" onClick={() => onOpen(inv)}><Ico d={I.edit} s={13} /></button>}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            </div>
          </>
        )}
        {err && <p className="bag-err"><Ico d={I.alert} s={14} />{err}</p>}
      </section>
      {toastT && <div className="bf-toast bag-toast"><Ico d={I.check} s={14} />{toastT}</div>}
      {setupEl}
    </div>
  );
}
