/* =====================================================================
   BASE 2026-12-01 · Billing › Agent — the billing agent (SQL 177).
   Set it up once (AgentSetup), then it checks every draft with plain rules —
   when you ask or on the date you set — and reports: here and by e-mail.
   The report is grouped by rule; each group and each draft can be fixed (the
   agent's own fix) or ignored. You can also tell it what to do in your words
   ("bring everything within 25 % of the usual"): the AI only turns that into
   operations, the app shows the plan, and nothing changes until you approve.
   Then "Review & send" opens the send panel with the ready ones.
   ===================================================================== */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { myConnections, type MailAcct } from "../../../../components/api/marketingHub";
import { aiStatus, aiWhyNot, type AiStatus } from "../../../api/ai";
import ClientLogo from "../ClientLogo";
import { fmtDate, money, money0, type BClient, type Draft, type InvLine, type Invoice, type WorkEntry } from "../billingApi";
import { loadFlowsAll, loadMkTemplates, type BillFlow, type Blueprint, type Entity, type MkTpl } from "../flows/flowsApi";
import { EntMark, I, Ico } from "../flows/flowsUi";
import "../flows/BillingFlows.css";
import AgentSetup from "./AgentSetup";
import {
  AGENT_EMPTY, RULE_META, applyFixes, askAgent, findingText, fixText, loadAgent, loadRuns, planOf, ruleName, rulesOf, runAgent, saveAgent, scheduleText,
  type Agent, type AgentFix, type Item, type Op, type RuleKey, type Run, type Step,
} from "./agentApi";
import "./BillingAgent.css";

const BOT = "M12 8V4H8M4 12a8 8 0 0 1 8-8M8 14h.01M16 14h.01M5 10h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z";
const WAND = "M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M15 9h.01M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5";
const EYE_OFF = "M17.9 17.9A10 10 0 0 1 12 20c-7 0-11-8-11-8a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 11 8 11 8a18 18 0 0 1-2.2 3.2M1 1l22 22M14.1 14.1a3 3 0 1 1-4.2-4.2";
const SUGGEST = [
  "Bring every draft within 25% of its client's usual",
  "Fix everything you can",
  "Ignore the IBAN warning from now on",
  "Fix the dates and the client data, then open the ready ones to send",
];

export default function BillingAgent({ clients, invoices, unbilled, siteOf, meEmail, fixDraft, workLines, reload, onOpen, onSend }: {
  clients: BClient[]; invoices: Invoice[] | null; unbilled: WorkEntry[]; siteOf: (id: string | null, email?: string | null) => string; meEmail: string;
  fixDraft: (inv: Invoice, change: (d: Draft) => Draft) => Promise<void>;
  workLines: (entries: WorkEntry[], clientId: string | null) => InvLine[];
  reload: () => Promise<void>; onOpen: (inv: Invoice) => void; onSend: (ids: string[], box: string | null) => void;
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
  const [setup, setSetup] = useState(false);
  const [running, setRunning] = useState<null | "run" | "mail">(null);
  const [open, setOpenG] = useState<Set<string>>(new Set());
  const [cmd, setCmd] = useState("");
  const [asking, setAsking] = useState(false);
  const [plan, setPlan] = useState<{ reply: string; steps: Step[]; from: "ai" | "click" } | null>(null);
  const [doing, setDoing] = useState<{ done: number; of: number } | null>(null);
  const [toastT, setToastT] = useState<string | null>(null);
  const [capPct, setCapPct] = useState<number | null>(null);
  const tm = useRef(0);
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

  const run = runs?.[0] ?? null;
  const rules = rulesOf(agent?.rules);
  // the drafts as they are now: a report row whose invoice was sent or deleted since is left out
  const draftIds = useMemo(() => new Set((invoices ?? []).filter((i) => i.status === "draft").map((i) => i.id)), [invoices]);
  const items = useMemo(() => (run?.items ?? []).filter((i) => !invoices || draftIds.has(i.id)), [run, invoices, draftIds]);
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
  const allTotal = items.reduce((a, i) => a + i.total, 0);
  const fixable = items.reduce((a, i) => a + i.findings.filter((f) => f.fix).length, 0);
  const invOf = (id: string) => invoices?.find((i) => i.id === id) ?? null;
  const ent = ents.find((e) => e.id === agent?.entity_id) ?? ents.find((e) => e.is_default) ?? null;
  const bp = bps.find((b) => b.id === agent?.blueprint_id) ?? bps.find((b) => b.is_default) ?? null;
  const box = boxes.find((b) => b.id === agent?.sender_account) ?? null;
  const live = flows.filter((f) => f.status === "active" && (f.trigger === "billing_day" || f.trigger === "issued"));

  /* ---------- running ---------- */
  const doRun = async (email: boolean) => {
    setRunning(email ? "mail" : "run"); setErr(null);
    const r = await runAgent(email);
    setRunning(null);
    if ("error" in r) { setErr(r.error); return null; }
    setRuns((xs) => [r, ...(xs ?? [])]);
    setAgent((a) => (a ? { ...a, last_run_at: r.finished_at } : a));
    if (email) toast(r.email_error ? `Report ready — not e-mailed: ${r.email_error}` : `Report e-mailed to ${r.emailed_to.join(", ")}`);
    return r;
  };
  const save = async (p: Partial<Agent>) => {
    const merged = { ...(agent ?? AGENT_EMPTY), ...p };
    const a = await saveAgent(merged, !!agent);
    const next = a && a.schedule ? a : merged; // an empty answer keeps what was saved
    setAgent(next); return next;
  };

  /* ---------- plans: what a click or an instruction would do; nothing happens until it's approved ---------- */
  const ask = async (text: string) => {
    const t = text.trim();
    if (!t || asking) return;
    setAsking(true); setErr(null); setPlan(null);
    const r = await askAgent(t, run, rules);
    setAsking(false);
    if ("error" in r) { setErr(r.error); return; }
    const steps = planOf(r.ops as Op[], items).filter((s) => s.ids.length || s.rules || s.send);
    setPlan({ reply: r.reply || (steps.length ? "Here's what I'd do:" : "I couldn't turn that into changes."), steps, from: "ai" });
  };
  const quick = (ops: Op[], reply: string) => setPlan({ reply, steps: planOf(ops, items), from: "click" });
  const execute = async (steps: Step[]) => {
    // per draft, every change of every step, in order
    const per = new Map<string, AgentFix[]>();
    steps.forEach((s) => s.fixes.forEach((fx, id) => per.set(id, [...(per.get(id) ?? []), ...fx])));
    const ids = [...per.keys()].filter((id) => invOf(id));
    setDoing({ done: 0, of: ids.length }); setErr(null);
    let failed = 0;
    for (let k = 0; k < ids.length; k++) {
      const inv = invOf(ids[k])!;
      try {
        await fixDraft(inv, (d) => applyFixes(d, per.get(ids[k])!, (eids, dd) => workLines(unbilled.filter((w) => eids.includes(w.id)), dd.client_id || null)));
      } catch { failed++; }
      setDoing({ done: k + 1, of: ids.length });
    }
    // ignores and rule changes go to the agent
    const ign = steps.flatMap((s) => s.ignore);
    const rp = steps.reduce((acc, s) => (s.rules ? { ...acc, ...Object.fromEntries(Object.entries(s.rules).map(([k, v]) => [k, { ...(acc as any)[k], ...v }])) } : acc), {} as Agent["rules"]);
    if (agent && (ign.length || Object.keys(rp).length)) {
      const seen = new Set((agent.ignored ?? []).map((x) => `${x.invoice_id}|${x.rule}`));
      const nextIgn = [...(agent.ignored ?? []), ...ign.filter((x) => !seen.has(`${x.invoice_id}|${x.rule}`))];
      const nextRules = { ...agent.rules };
      Object.entries(rp).forEach(([k, v]) => { (nextRules as any)[k] = { ...(nextRules as any)[k], ...v }; });
      await save({ ignored: nextIgn, rules: nextRules }).catch((e) => setErr((e as Error).message));
    }
    setPlan(null); setCmd("");
    if (ids.length) await reload();
    setDoing(null);
    const r = await doRun(false);
    const sendStep = steps.find((s) => s.send);
    toast(`${ids.length ? `${ids.length - failed} draft${ids.length - failed === 1 ? "" : "s"} changed` : "Done"}${failed ? ` · ${failed} couldn't be saved` : ""}${ign.length ? ` · ${ign.length} finding${ign.length === 1 ? "" : "s"} ignored` : ""}`);
    // "…then open the ready ones": the ready ones of the fresh report
    if (sendStep && r) onSend(r.items.filter((i) => i.level === "ready").map((i) => i.id), agent?.sender_account ?? null);
  };
  const clearIgnored = async () => { await save({ ignored: [] }); await doRun(false); toast("Nothing is ignored any more"); };

  /* ---------- views ---------- */
  if (agent === undefined) return <div className="bag"><div className="bag-skel" /><div className="bag-skel is-2" /></div>;

  const setupEl = setup && (
    <AgentSetup init={agent ?? AGENT_EMPTY} exists={!!agent} ents={ents} bps={bps} flows={flows} tpls={tpls} boxes={boxes} clients={clients} siteOf={siteOf} meEmail={meEmail}
      onReload={loadSetup} toast={toast} onClose={() => setSetup(false)}
      onSave={async (p, runNow) => { await save(p); setSetup(false); toast("The agent is set up"); if (runNow) await doRun(false); }} />
  );

  if (!agent) return (
    <div className="bag">
      <section className="bag-intro">
        <div className="bag-intro-t">
          <span className="bag-bot"><Ico d={BOT} s={26} /></span>
          <small>Billing agent</small>
          <h2>Let an agent check every invoice before it goes out</h2>
          <p>Set it up once — who invoices, how invoices look and go out, and the rules to check. Then it reads every draft when you ask (or on a date you pick) and sends you one report: what's ready, what to look at, and what it can fix for you. Nothing changes or goes out without your OK.</p>
          <button className="bag-cta" onClick={() => setSetup(true)}><Ico d={I.play} s={15} />Set up the agent</button>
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

  const aiOk = !!ai?.has_key && !!ai.allowance?.allowed;
  return (
    <div className="bag">
      {/* the agent: status, run, and the box to talk to it */}
      <section className="bag-hero">
        <div className="bag-hero-top">
          <span className="bag-bot"><Ico d={BOT} s={22} /></span>
          <div className="bag-hero-t">
            <span className="bag-hero-n"><b>Billing agent</b><i className={`bag-on ${agent.enabled ? "is-on" : ""}`}>{agent.enabled ? "On" : "Paused"}</i></span>
            <small>{`${RULE_META.filter((r) => rules[r.k].on).length} rules · ${scheduleText(agent.schedule, agent.next_run_at)} · reports to ${agent.report_to[0] ?? "nobody"}${agent.report_to.length > 1 ? ` +${agent.report_to.length - 1}` : ""}`}</small>
          </div>
          <span className="bag-sp" />
          <button className="bag-hbtn" onClick={() => void doRun(false)} disabled={!!running || !!doing}><Ico d={I.play} s={14} />{running === "run" ? "Checking…" : "Run now"}</button>
          <button className="bag-hbtn" onClick={() => void doRun(true)} disabled={!!running || !!doing || !box} title={box ? `Runs and e-mails the report from ${box.email}` : "Pick the agent's mailbox in its settings"}><Ico d={I.mail} s={14} />{running === "mail" ? "Sending…" : "Run & e-mail"}</button>
          <button className="bag-hbtn is-icon" onClick={() => setSetup(true)} aria-label="Agent settings" title="Agent settings"><Ico d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" s={16} /></button>
        </div>
        <form className={`bag-ask ${asking ? "is-busy" : ""}`} onSubmit={(e) => { e.preventDefault(); void ask(cmd); }}>
          <Ico d={I.spark} s={17} />
          <input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder={aiOk ? "Tell the agent what to do — e.g. “bring everything within 25% of the usual”" : "Instructions need AI switched on for your company"} disabled={!aiOk || asking || !!doing || !run} />
          <button type="submit" disabled={!aiOk || !cmd.trim() || asking || !!doing || !run} title={!ai ? "" : aiOk ? "The AI turns it into a plan; nothing changes until you approve it" : aiWhyNot(ai.allowance)}>{asking ? "Thinking…" : "Plan it"}<Ico d={I.right} s={14} /></button>
        </form>
        {!plan && aiOk && run && (
          <div className="bag-sugg">{SUGGEST.map((s) => <button key={s} onClick={() => { setCmd(s); void ask(s); }} disabled={asking || !!doing}>{s}</button>)}</div>
        )}
      </section>

      {plan && (
        <section className="bag-plan">
          <div className="bag-plan-h">
            <span className="bag-plan-ic"><Ico d={plan.from === "ai" ? I.spark : WAND} s={16} /></span>
            <b>{plan.reply}</b>
            <button className="bag-x" onClick={() => setPlan(null)} aria-label="Cancel" disabled={!!doing}><Ico d={I.x} s={15} /></button>
          </div>
          {plan.steps.length > 0 && (
            <ol className="bag-steps">
              {plan.steps.map((s, k) => (
                <li key={k}>
                  <i>{k + 1}</i>
                  <span><b>{s.title}</b><small>{s.detail}{s.ids.length > 0 && !s.send ? ` — ${s.ids.slice(0, 4).map((id) => items.find((x) => x.id === id)?.client ?? "").filter(Boolean).join(", ")}${s.ids.length > 4 ? ` +${s.ids.length - 4}` : ""}` : ""}</small></span>
                </li>
              ))}
            </ol>
          )}
          <div className="bag-plan-f">
            {doing ? <span className="bag-prog"><i style={{ width: `${doing.of ? (doing.done / doing.of) * 100 : 100}%` }} /><em>{`Changing ${doing.done} of ${doing.of}…`}</em></span>
              : <small>Nothing has changed yet. The drafts are saved as drafts — nothing is sent.</small>}
            <span className="bag-sp" />
            <button className="bag-btn" onClick={() => setPlan(null)} disabled={!!doing}>Cancel</button>
            <button className="bag-btn is-dark" onClick={() => void execute(plan.steps)} disabled={!!doing || !plan.steps.length}><Ico d={I.check} s={14} />{doing ? "Doing it…" : "Do it"}</button>
          </div>
        </section>
      )}
      {err && <p className="bag-err"><Ico d={I.alert} s={14} />{err}</p>}

      <div className="bag-grid">
        <main className="bag-main">
          <div className="bag-kpis">
            <div><small>Drafts</small><b>{run ? items.length : "–"}</b><span>{run ? money0(allTotal) : ""}</span></div>
            <div className="is-ready"><small>Ready</small><b>{run ? nReady : "–"}</b><span>{run ? money0(readyTotal) : ""}</span></div>
            <div className="is-check"><small>To review</small><b>{run ? nCheck : "–"}</b><span>{run ? `${fixable} fixable` : ""}</span></div>
            <div className="is-block"><small>Blocked</small><b>{run ? nBlock : "–"}</b><span>{run ? "can't go yet" : ""}</span></div>
            <div className="bag-kpi-cta">
              <button className="bag-btn is-green" disabled={!nReady || !!doing} onClick={() => onSend(items.filter((i) => i.level === "ready").map((i) => i.id), agent.sender_account)}><Ico d={I.send} s={15} />Review & send<em>{nReady}</em></button>
              {fixable > 0 && <button className="bag-btn is-lime" disabled={!!doing} onClick={() => quick([{ op: "fix" }], `Fix the ${fixable} things the agent can fix?`)}><Ico d={WAND} s={14} />Fix everything it can</button>}
            </div>
          </div>

          <div className="bag-sec-h">
            <b>What the agent found</b>
            <small>{run ? `Report of ${new Date(run.started_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}${run.trigger === "schedule" ? " · scheduled" : ""}` : "No report yet"}</small>
          </div>
          {running && <div className="bag-running"><span className="bag-spin" />Checking every draft with your rules…</div>}
          {!run && !running && (
            <div className="bag-none"><Ico d={BOT} s={26} /><b>No report yet</b><small>Run the agent to check your drafts.</small><button className="bag-btn is-dark" onClick={() => void doRun(false)}><Ico d={I.play} s={14} />Run now</button></div>
          )}
          {run && !groups.length && !running && (
            <div className="bag-none is-ok"><Ico d={I.check} s={26} /><b>All clear</b><small>{items.length ? `${items.length} draft${items.length === 1 ? "" : "s"}, nothing to look at.` : "No drafts waiting."}</small></div>
          )}
          <div className="bag-groups">
            {groups.map((g) => {
              const meta = RULE_META.find((r) => r.k === g.k);
              const isOpen = open.has(g.k);
              const block = g.its.some((i) => i.findings.some((f) => f.rule === g.k && f.lv === "block"));
              const devPct = Number(rules.deviation.pct) || 25;
              return (
                <section key={g.k} className={`bag-g ${isOpen ? "is-open" : ""} ${block ? "is-block" : ""}`}>
                  <header className="bag-g-h" onClick={() => setOpenG((s) => { const n = new Set(s); if (n.has(g.k)) n.delete(g.k); else n.add(g.k); return n; })}>
                    <span className="bag-g-ic"><Ico d={meta?.icon ?? I.alert} s={16} /></span>
                    <span className="bag-g-t"><b>{ruleName(g.k)}</b><small>{meta?.d}</small></span>
                    <span className="bag-g-n"><b>{g.its.length}</b><small>{`draft${g.its.length === 1 ? "" : "s"}`}</small></span>
                    <span className="bag-g-a" onClick={(e) => e.stopPropagation()}>
                      {g.k === "deviation" && (
                        <span className="bag-cap">
                          <span>Within</span>
                          <input type="number" min={1} max={300} value={capPct ?? devPct} onChange={(e) => setCapPct(Math.max(1, Number(e.target.value) || devPct))} />
                          <span>%</span>
                          <button className="bag-btn is-sm is-lime" disabled={!!doing} onClick={() => quick([{ op: "cap", pct: capPct ?? devPct, scope: { rules: ["deviation"] } }], `Scale the drafts more than ${capPct ?? devPct}% off their client's usual, so they deviate ${capPct ?? devPct}%?`)}><Ico d={WAND} s={13} />Bring them in</button>
                        </span>
                      )}
                      {g.fix > 0 && g.k !== "deviation" && <button className="bag-btn is-sm is-lime" disabled={!!doing} onClick={() => quick([{ op: "fix", rules: [g.k] }], `${meta?.fixes ?? "Fix"} — on ${g.fix} draft${g.fix === 1 ? "" : "s"}?`)}><Ico d={WAND} s={13} />{`Fix ${g.fix}`}</button>}
                      <button className="bag-btn is-sm" disabled={!!doing} onClick={() => quick([{ op: "ignore", rules: [g.k] }], `Ignore “${ruleName(g.k)}” on these ${g.its.length} draft${g.its.length === 1 ? "" : "s"}, from now on?`)} title="The agent stops flagging this on these drafts"><Ico d={EYE_OFF} s={13} />Ignore</button>
                    </span>
                    <span className="bag-g-chev"><Ico d={I.down} s={15} /></span>
                  </header>
                  {isOpen && (
                    <div className="bag-g-list">
                      {g.its.map((it) => {
                        const fs = it.findings.filter((f) => f.rule === g.k);
                        const inv = invOf(it.id);
                        return (
                          <div key={it.id} className={`bag-row is-${it.level}`}>
                            <ClientLogo name={it.client} website={siteOf(it.client_id, inv?.bill_to?.email)} size={30} />
                            <span className="bag-row-c"><b>{it.client}</b><small>{`${it.number || "No number"} · ${fmtDate(it.issue_date)}`}</small></span>
                            <span className="bag-row-f">{fs.map((f, k) => <span key={k} className={`is-${f.lv}`}><u />{findingText(f)}{f.fix && <em>{fixText(f.fix, it)}</em>}</span>)}</span>
                            <span className="bag-row-t"><b>{money(it.total)}</b>{it.median ? <small>{`usual ${money0(it.median)}`}</small> : null}</span>
                            <span className="bag-row-a">
                              {fs.some((f) => f.fix) && <button className="bag-ib is-fix" disabled={!!doing} title="Fix it" onClick={() => quick([{ op: "fix", rules: [g.k], scope: { numbers: [it.number] } }], `${fixText(fs.find((f) => f.fix)!.fix!, it)} on ${it.client} ${it.number}?`)}><Ico d={WAND} s={14} /></button>}
                              <button className="bag-ib" disabled={!!doing} title="Ignore it" onClick={() => quick([{ op: "ignore", rules: [g.k], scope: { numbers: [it.number] } }], `Ignore “${ruleName(g.k)}” on ${it.client} ${it.number}?`)}><Ico d={EYE_OFF} s={14} /></button>
                              {inv && <button className="bag-ib" title="Open the invoice" onClick={() => onOpen(inv)}><Ico d={I.edit} s={14} /></button>}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </main>

        <aside className="bag-side">
          <section className="bag-card">
            <div className="bag-card-h"><b>Setup</b><button className="bag-link" onClick={() => setSetup(true)}>Edit</button></div>
            <div className="bag-set">
              <span><small>Invoices as</small><b>{ent ? <><EntMark e={ent} />{ent.name || ent.legal_name}</> : "—"}</b></span>
              <span><small>Blueprint</small><b>{bp?.name ?? "—"}</b></span>
              <span><small>Workflows on</small><b>{`${live.length} of ${flows.length}`}</b></span>
              <span><small>Mailbox</small><b>{box?.email ?? <em>none</em>}</b></span>
              <span><small>Report to</small><b>{agent.report_to.join(", ") || <em>nobody</em>}</b></span>
              <span><small>Runs</small><b>{scheduleText(agent.schedule, agent.next_run_at)}</b></span>
              <span><small>Rules</small><b>{`${RULE_META.filter((r) => rules[r.k].on).length} of ${RULE_META.length} on${rules.deviation.on ? ` · ±${rules.deviation.pct}% of the usual` : ""}`}</b></span>
            </div>
            <label className="bag-toggle">
              <span><b>Scheduled runs</b><small>{agent.enabled ? "The agent runs on its own on the dates set" : "Paused: it only runs when you press Run"}</small></span>
              <button className={`bf-sw ${agent.enabled ? "is-on" : ""}`} role="switch" aria-checked={agent.enabled} onClick={() => void save({ enabled: !agent.enabled })}><i /></button>
            </label>
            {(agent.ignored?.length ?? 0) > 0 && (
              <div className="bag-ign"><Ico d={EYE_OFF} s={13} /><span>{`${agent.ignored.length} finding${agent.ignored.length === 1 ? "" : "s"} ignored`}</span><button className="bag-link" onClick={() => void clearIgnored()}>Show them again</button></div>
            )}
          </section>
          <section className="bag-card">
            <div className="bag-card-h"><b>Reports</b><small>{runs?.length ? `last ${runs.length}` : ""}</small></div>
            <div className="bag-runs">
              {!runs?.length && <p className="bag-muted">None yet.</p>}
              {runs?.map((r, k) => (
                <div key={r.id} className={`bag-run ${k === 0 ? "is-cur" : ""}`}>
                  <span className={`bag-run-ic is-${r.trigger}`}><Ico d={r.trigger === "schedule" ? I.cal : I.play} s={12} /></span>
                  <span className="bag-run-t"><b>{new Date(r.started_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</b>
                    <small>{`${r.summary.ready} ready · ${r.summary.check} to review${r.summary.blocked ? ` · ${r.summary.blocked} blocked` : ""}`}</small></span>
                  <span className={`bag-run-m ${r.email_error ? "is-err" : r.emailed_to.length ? "is-ok" : ""}`} title={r.email_error ?? r.emailed_to.join(", ")}>
                    {r.email_error ? <Ico d={I.alert} s={13} /> : r.emailed_to.length ? <Ico d={I.mail} s={13} /> : null}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </aside>
      </div>
      {toastT && <div className="bf-toast bag-toast"><Ico d={I.check} s={14} />{toastT}</div>}
      {setupEl}
    </div>
  );
}
