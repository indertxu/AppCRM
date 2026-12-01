/* =====================================================================
   BASE 2026-12-01 · Billing › Agent — setting the agent up, step by step.
   1 Who invoices (an issuing company: pick one or make it here)
   2 What the invoices look like (a blueprint: pick one or design it, with AI too)
   3 How they go out (the workflows; the mailbox for the ones no workflow covers)
   4 The rules it checks the drafts with
   5 The report: who gets it, and when it runs (on request, once, weekly, monthly)
   The company and blueprint picked become the defaults (what a draft no workflow covers uses).
   Each "New …" opens the same editor as Billing › Workflows, on top of this one.
   ===================================================================== */
import { useMemo, useState } from "react";
import DatePicker from "../../../framework/DatePicker";
import TimePicker from "../../../framework/TimePicker";
import { NumInput } from "../../../framework/NumInput";
import type { MailAcct } from "../../../../components/api/marketingHub";
import type { BClient } from "../billingApi";
import { BlueprintEditor } from "../flows/BillingFlows";
import { EntityWizard, FlowWizard, Wizard, type WStep } from "../flows/Guided";
import { PdfThumb } from "../flows/PdfThumb";
import { DESIGN_DEFAULT, ENTITY_EMPTY, flowEmpty, makeDefault, type BillFlow, type Blueprint, type Entity, type MkTpl } from "../flows/flowsApi";
import { EntMark, I, Ico, TRIG_ICON, acctLabel } from "../flows/flowsUi";
import AddMailbox from "./AddMailbox";
import { RULE_META, rulesOf, scheduleText, withNext, type Agent, type AgentRules, type RuleKey, type Schedule } from "./agentApi";

const BOT = "M12 8V4H8M4 12a8 8 0 0 1 8-8M8 14h.01M16 14h.01M5 10h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z";
const okMail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim());
const fits = (f: BillFlow, cid: string) => (f.audience.mode === "all" ? true : f.audience.mode === "only" ? f.audience.client_ids.includes(cid) : !f.audience.client_ids.includes(cid));
const TRIG_TXT: Record<string, string> = { billing_day: "On billing day", issued: "When marked sent", before_due: "Before it's due", overdue: "When overdue" };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const todayISO = () => iso(new Date());
const tomorrowISO = () => { const d = new Date(); d.setDate(d.getDate() + 1); return iso(d); };
/** The next date (today included) on weekday i (0 = Monday). */
const nextDow = (i: number) => { const d = new Date(); d.setDate(d.getDate() + ((i - ((d.getDay() + 6) % 7) + 7) % 7)); return iso(d); };
/** The next date (today included) on day n of the month. */
const nextDom = (n: number) => { const d = new Date(); if (d.getDate() > n) d.setMonth(d.getMonth() + 1, 1); d.setDate(n); return iso(d); };
const WD_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WD_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MODES: [Schedule["mode"], string, string, string][] = [
  ["manual", "When I ask", "Press Run in the app", I.play],
  ["once", "Once", "On a day you pick", I.cal],
  ["weekly", "Every week", "Same day and time", I.flow],
  ["monthly", "Every month", "Same day of the month", I.cal],
];

/** − value + : a number you nudge or type, with its unit. */
export function Stepper({ value, onChange, min, max, step = 1, unit }: { value: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit?: string }) {
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step));
  return (
    <span className="ags-step">
      <button type="button" onClick={() => onChange(clamp(value - step))} disabled={value <= min} aria-label="Less">−</button>
      <span className="ags-step-v">
        {unit === "€" && <em>€</em>}
        <NumInput value={value} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v))); }} inputMode="numeric" style={{ width: `${Math.max(2, String(value).length) + 1}ch` }} />
        {unit && unit !== "€" && <em>{unit}</em>}
      </span>
      <button type="button" onClick={() => onChange(clamp(value + step))} disabled={value >= max} aria-label="More">+</button>
    </span>
  );
}

export default function AgentSetup({ startAt = 0, init, exists, ents, bps, flows, tpls, boxes, clients, siteOf, meEmail, onReload, onSave, onClose, toast }: {
  /** The step it opens on (2 = how they go out / the mailbox). */
  startAt?: number;
  init: Agent; exists: boolean; ents: Entity[]; bps: Blueprint[]; flows: BillFlow[]; tpls: MkTpl[]; boxes: MailAcct[]; clients: BClient[];
  siteOf: (id: string | null, email?: string | null) => string; meEmail: string;
  onReload: () => Promise<void>; onSave: (a: Partial<Agent>, runNow: boolean) => Promise<void>; onClose: () => void; toast: (t: string) => void;
}) {
  const defEnt = ents.find((e) => e.is_default) ?? ents[0] ?? null;
  const defBp = bps.find((b) => b.is_default) ?? bps[0] ?? null;
  const [a, setA] = useState<Agent>(() => ({
    ...init,
    entity_id: init.entity_id ?? defEnt?.id ?? null,
    blueprint_id: init.blueprint_id ?? defBp?.id ?? null,
    sender_account: init.sender_account ?? flows.find((f) => f.sender_account)?.sender_account ?? boxes[0]?.id ?? null,
    report_to: init.report_to?.length ? init.report_to : meEmail ? [meEmail] : [],
  }));
  const rules: AgentRules = rulesOf(a.rules);
  const set = (p: Partial<Agent>) => setA((x) => ({ ...x, ...p }));
  const setRule = (k: RuleKey, p: Record<string, number | boolean>) => set({ rules: { ...a.rules, [k]: { ...(a.rules[k] ?? {}), ...p } } });
  const [at, setAt] = useState(startAt);
  const [addBox, setAddBox] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [to, setTo] = useState("");
  // the editors from Billing › Workflows, on top
  const [editEnt, setEditEnt] = useState<Partial<Entity> | null>(null);
  const [editBp, setEditBp] = useState<Partial<Blueprint> | null>(null);
  const [editFlow, setEditFlow] = useState<Partial<BillFlow> | null>(null);
  const [nestEnt, setNestEnt] = useState<((e: Entity | null) => void) | null>(null);

  const live = flows.filter((f) => f.status === "active" && (f.trigger === "billing_day" || f.trigger === "issued"));
  const covered = useMemo(() => clients.filter((c) => live.some((f) => fits(f, c.id))).length, [clients, live]);
  const ent = ents.find((e) => e.id === a.entity_id) ?? null;
  const bp = bps.find((b) => b.id === a.blueprint_id) ?? null;
  const box = boxes.find((b) => b.id === a.sender_account) ?? null;
  const entGaps = ent ? [!ent.tax_id && "tax ID", !(ent.street && ent.city) && "address", !ent.iban && "IBAN"].filter(Boolean) as string[] : [];
  const nOn = RULE_META.filter((r) => rules[r.k].on).length;
  const sched = a.schedule ?? { mode: "manual" };
  const nx = withNext(sched).next_run_at;
  const schedOk = sched.mode === "manual" || (!!sched.at && (sched.mode !== "once" || !!nx));

  const steps: WStep[] = [
    { key: "ent", label: "Who invoices", icon: I.building, q: "Who sends the invoices?", hint: "Its name, tax ID, address and IBAN go on every invoice. Pick the company — or add it here.",
      summary: ent ? ent.name || ent.legal_name : "Not yet", done: !!ent },
    { key: "bp", label: "The invoice", icon: I.doc, q: "What should the invoices look like?", hint: "The layout, colours and e-mail of the invoice the client gets. Pick one, or design one — the AI can draw it from an invoice of yours.",
      summary: bp ? bp.name : "Not yet", done: !!bp },
    { key: "flows", label: "How they go out", icon: I.flow, q: "How do the invoices go out?", hint: "Workflows e-mail the invoices the way you set them up. Whatever no workflow covers goes from the mailbox you pick here.",
      summary: box ? `${live.length} workflow${live.length === 1 ? "" : "s"} · ${box.email}` : `${live.length} workflow${live.length === 1 ? "" : "s"}`, done: !!box },
    { key: "rules", label: "The rules", icon: I.check, q: "What should the agent check?", hint: "Plain rules, the same every time — no AI. It flags what breaks them and proposes a fix; you decide what to fix, ignore or send.",
      summary: `${nOn} of ${RULE_META.length} rules on`, done: true },
    { key: "report", label: "The report", icon: I.mail, q: "Who gets the report, and when?", hint: "The report comes to the app and by e-mail. The agent runs when you ask — and, if you like, on a date you set.",
      summary: a.report_to.length ? `${a.report_to.length} recipient${a.report_to.length === 1 ? "" : "s"} · ${scheduleText(sched, nx)}` : "Not yet", done: a.report_to.length > 0 && schedOk },
  ];
  const can = at === 0 ? !!ent : at === 1 ? !!bp : at === 2 ? !!box : at === 4 ? a.report_to.length > 0 && schedOk : true;
  const why = at === 0 ? "Pick or add a company" : at === 1 ? "Pick or design a blueprint" : at === 2 ? (boxes.length ? "Pick the mailbox" : "Connect a mailbox in Settings › Integrations") : at === 4 ? (!a.report_to.length ? "Add who gets the report" : "Pick a date in the future") : null;

  const finish = async (runNow: boolean) => {
    setBusy(true); setErr(null);
    try {
      if (ent && !ent.is_default) await makeDefault("base_billing_entities", ent.id).catch(() => {});
      if (bp && !bp.is_default) await makeDefault("base_billing_blueprints", bp.id).catch(() => {});
      const s = withNext(sched);
      await onSave({ ...a, rules, schedule: s.schedule, next_run_at: s.next_run_at, enabled: true }, runNow);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const addTo = () => {
    const xs = to.split(/[;,\s]+/).map((x) => x.trim()).filter(okMail);
    if (!xs.length) return;
    set({ report_to: [...new Set([...a.report_to, ...xs])] }); setTo("");
  };
  const setSched = (p: Partial<Schedule>) => set({ schedule: { ...sched, ...p } });
  // the schedule, in parts: day (once), weekday (weekly), day of the month (monthly), time
  const sAt = sched.at ? new Date(sched.at) : null;
  const sDate = sched.at ? sched.at.slice(0, 10) : "";
  const sTime = sched.at ? sched.at.slice(11, 16) : "09:00";
  const sDow = sAt ? (sAt.getDay() + 6) % 7 : -1;
  const sDom = sAt ? sAt.getDate() : -1;
  const setAtParts = (d: string, t: string) => setSched({ at: `${d}T${t || "09:00"}` });
  const pickMode = (m: Schedule["mode"]) => {
    if (m === "manual") return setSched({ mode: m });
    const t = sTime || "09:00";
    const d = m === "weekly" ? nextDow(sDow >= 0 ? sDow : 0) : m === "monthly" ? nextDom(sDom > 0 && sDom <= 28 ? sDom : 1) : sDate && sDate >= todayISO() ? sDate : tomorrowISO();
    setSched({ mode: m, at: `${d}T${t}` });
  };

  const side = (
    <div className="ags-side">
      <span className="ags-side-bot"><Ico d={BOT} s={22} /></span>
      <b>Your billing agent</b>
      <p>Every time it runs, it reads each draft, checks it with your rules and sends you one report. It never changes or sends an invoice by itself.</p>
      <ul>
        <li className={ent ? "is-ok" : ""}><Ico d={ent ? I.check : I.building} s={13} /><span>Invoices as <b>{ent ? ent.name || ent.legal_name : "…"}</b>{entGaps.length ? <em>{`missing ${entGaps.join(", ")}`}</em> : null}</span></li>
        <li className={bp ? "is-ok" : ""}><Ico d={bp ? I.check : I.doc} s={13} /><span>Looking like <b>{bp ? bp.name : "…"}</b></span></li>
        <li className={box ? "is-ok" : ""}><Ico d={box ? I.check : I.flow} s={13} /><span><b>{`${covered} of ${clients.length}`}</b> clients have a workflow; the rest go from <b>{box?.email ?? "…"}</b></span></li>
        <li className="is-ok"><Ico d={I.check} s={13} /><span>Checks <b>{`${nOn} rules`}</b>{rules.deviation.on ? <> · flags more than <b>{`${rules.deviation.pct}%`}</b> off the usual</> : null}</span></li>
        <li className={a.report_to.length ? "is-ok" : ""}><Ico d={a.report_to.length ? I.check : I.mail} s={13} /><span>Reports to <b>{a.report_to[0] ?? "nobody yet"}</b>{a.report_to.length > 1 ? ` +${a.report_to.length - 1}` : ""} · {scheduleText(sched, nx)}</span></li>
      </ul>
    </div>
  );

  return (
    <>
      <Wizard icon={BOT} eyebrow="Billing agent" title={<b>{exists ? "Agent settings" : "Set up your billing agent"}</b>} steps={steps} at={at} onAt={setAt} onClose={onClose}
        canNext={can} why={can ? null : why} side={side} className="is-agent"
        foot={<>
          {err && <span className="gw-why is-err"><Ico d={I.alert} s={14} />{err}</span>}
          {exists && <button className="bf-btn" onClick={() => void finish(false)} disabled={busy || !can}>{busy ? "Saving…" : "Save"}</button>}
          <button className="bf-btn is-primary gw-next" onClick={() => void finish(true)} disabled={busy || !can}><Ico d={I.play} s={14} />{busy ? "Saving…" : exists ? "Save and run it now" : "Switch it on and run it"}</button>
        </>}>
        {at === 0 && (
          <div className="ags-grid">
            {ents.map((e) => {
              const gaps = [!e.tax_id && "tax ID", !(e.street && e.city) && "address", !e.iban && "IBAN"].filter(Boolean) as string[];
              return (
                <button key={e.id} className={`ags-card ${a.entity_id === e.id ? "is-on" : ""}`} onClick={() => set({ entity_id: e.id })}>
                  <span className="ags-card-h"><EntMark e={e} big /><span><b>{e.name || e.legal_name}</b><small>{e.tax_id || "No tax ID"}</small></span><i className="ags-tick"><Ico d={I.check} s={12} /></i></span>
                  <span className={`ags-card-f ${gaps.length ? "is-warn" : "is-ok"}`}><Ico d={gaps.length ? I.alert : I.check} s={12} />{gaps.length ? `Missing ${gaps.join(", ")}` : "Complete"}</span>
                  {a.entity_id === e.id && <span className="ags-edit" role="button" tabIndex={0} onClick={(ev) => { ev.stopPropagation(); setEditEnt(e); }}>Edit</span>}
                </button>
              );
            })}
            <button className="ags-card is-new" onClick={() => setEditEnt({ ...ENTITY_EMPTY, is_default: ents.length === 0 })}><span className="ags-plus"><Ico d={I.plus} s={20} /></span><b>Add a company</b><small>Name, tax ID, address, IBAN and logo</small></button>
          </div>
        )}
        {at === 1 && (
          <div className="ags-grid is-bp">
            {bps.map((b) => (
              <button key={b.id} className={`ags-card is-bp ${a.blueprint_id === b.id ? "is-on" : ""}`} onClick={() => set({ blueprint_id: b.id })}>
                <span className="ags-paper"><PdfThumb d={b.design} ent={ent} /></span>
                <span className="ags-card-h"><span><b>{b.name || "Untitled"}</b><small>{`${b.design.layout === "band" ? "Colour band" : b.design.layout === "minimal" ? "Minimal" : "Classic"} · ${b.design.lang === "es" ? "Spanish" : "English"}`}</small></span><i className="ags-tick"><Ico d={I.check} s={12} /></i></span>
                {a.blueprint_id === b.id && <span className="ags-edit" role="button" tabIndex={0} onClick={(ev) => { ev.stopPropagation(); setEditBp(b); }}>Edit</span>}
              </button>
            ))}
            <button className="ags-card is-bp is-new" onClick={() => setEditBp({ name: "", design: { ...DESIGN_DEFAULT }, email_subject: "", email_body: "", is_default: bps.length === 0 })}>
              <span className="ags-plus"><Ico d={I.spark} s={20} /></span><b>Design one</b><small>By hand, or let the AI draw it from an invoice or your logo</small>
            </button>
          </div>
        )}
        {at === 2 && (
          <div className="ags-col">
            <div className="ags-cover">
              <span className="ags-ring" style={{ ["--p" as string]: `${clients.length ? (covered / clients.length) * 100 : 0}%` }}><b>{clients.length ? Math.round((covered / clients.length) * 100) : 0}%</b></span>
              <span><b>{`${covered} of ${clients.length} clients have a workflow`}</b><small>{live.length ? "Their invoices go out the way their workflow says." : "No workflow is on yet: every invoice goes from the mailbox below."}</small></span>
              <button className="bf-btn" onClick={() => setEditFlow({ ...flowEmpty(flows.length), entity_id: null, blueprint_id: null, sender_account: a.sender_account })}><Ico d={I.plus} s={14} />New workflow</button>
            </div>
            {flows.length > 0 && (
              <div className="ags-flows">
                {flows.map((f) => {
                  const fb = boxes.find((b) => b.id === f.sender_account);
                  const n = f.audience.client_ids.length;
                  return (
                    <button key={f.id} className={`ags-flow is-${f.status}`} onClick={() => setEditFlow(f)}>
                      <span className="ags-flow-ic"><Ico d={TRIG_ICON[f.trigger]} s={14} /></span>
                      <span><b>{f.name || "Untitled workflow"}</b><small>{`${TRIG_TXT[f.trigger] ?? f.trigger} · ${f.audience.mode === "all" ? "all clients" : f.audience.mode === "only" ? `${n} client${n === 1 ? "" : "s"}` : `all but ${n}`} · ${fb?.email ?? "no mailbox"}`}</small></span>
                      <i className={`ags-st is-${f.status}`}>{f.status === "active" ? "On" : f.status === "paused" ? "Paused" : "Draft"}</i>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="ags-sub"><b>The rest go from</b><small>Invoices no workflow covers, and the agent's report.</small></div>
            {(
              <div className="ags-boxes" role="radiogroup">
                {boxes.map((b) => (
                  <button key={b.id} role="radio" aria-checked={a.sender_account === b.id} className={`ags-box ${a.sender_account === b.id ? "is-on" : ""}`} onClick={() => set({ sender_account: b.id })}>
                    <span className={`ags-prov is-${b.kind}`}>{b.kind === "gmail" ? "G" : b.kind === "ionos" ? "@" : "O"}</span>
                    <span><b>{b.email}</b><small>{acctLabel(b).split(" · ")[1] ?? ""}{b.display_name ? ` · ${b.display_name}` : ""}</small></span>
                    <i className="ags-tick"><Ico d={I.check} s={12} /></i>
                  </button>
                ))}
                <button className="ags-box is-new" onClick={() => setAddBox(true)}>
                  <span className="ags-prov is-add"><Ico d={I.plus} s={15} /></span>
                  <span><b>Add a mailbox</b><small>Gmail, Outlook or your own address</small></span>
                </button>
              </div>
            )}
          </div>
        )}
        {at === 3 && (
          <div className="ags-col">
            <div className="ags-rtop">
              <span className="ags-rtop-n"><b>{nOn}</b>{` of ${RULE_META.length} rules on`}</span>
              <span className="ags-rtop-k"><i className="is-fx"><Ico d={I.spark} s={10} /></i>the agent can fix it</span>
              <span className="ags-sp" />
              {nOn < RULE_META.length && <button className="ags-ghost" onClick={() => set({ rules: Object.fromEntries(RULE_META.map((r) => [r.k, { ...(a.rules[r.k] ?? {}), on: true }])) })}>Turn all on</button>}
            </div>
            <div className="ags-rgrid">
              {RULE_META.map((r) => {
                const cfg = rules[r.k];
                return (
                  <div key={r.k} className={`ags-rc ${cfg.on ? "is-on" : ""}`}>
                    <div className="ags-rc-h">
                      <span className="ags-rc-ic"><Ico d={r.icon} s={15} /></span>
                      <b>{r.t}</b>
                      {r.locked ? <em className="ags-lock">Always on</em>
                        : <button className={`ags-sw ${cfg.on ? "is-on" : ""}`} role="switch" aria-checked={cfg.on} onClick={() => setRule(r.k, { on: !cfg.on })} aria-label={r.t}><i /></button>}
                    </div>
                    <p>{r.d}</p>
                    {cfg.on && r.params && (
                      <div className="ags-pp">
                        {r.params.map((p) => p.kind === "bool" ? (
                          <button key={p.key} className={`ags-pp-b ${cfg[p.key] ? "is-on" : ""}`} role="switch" aria-checked={!!cfg[p.key]} onClick={() => setRule(r.k, { [p.key]: !cfg[p.key] })}>
                            <span className="ags-tk"><Ico d={I.check} s={11} /></span>{p.label}
                          </button>
                        ) : (
                          <div key={p.key} className="ags-pp-r">
                            <span>{p.label}</span>
                            <Stepper value={Number(cfg[p.key])} min={p.min} max={p.max} step={p.step ?? 1} unit={p.unit} onChange={(v) => setRule(r.k, { [p.key]: v })} />
                          </div>
                        ))}
                      </div>
                    )}
                    {r.fixes && <span className="ags-rc-fx"><Ico d={I.spark} s={11} />{r.fixes}</span>}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {at === 4 && (
          <div className="ags-col is-report">
            <section className="ags-blk">
              <div className="ags-blk-h"><span className="ags-blk-ic"><Ico d={I.mail} s={15} /></span><span><b>Who gets it</b><small>{`Sent from ${box?.email ?? "the agent's mailbox"} — and always in the app.`}</small></span></div>
              <div className="ags-to">
                {a.report_to.map((m) => <span key={m} className="ags-chip"><span className="ags-chip-av">{m[0]?.toUpperCase()}</span>{m}<button onClick={() => set({ report_to: a.report_to.filter((x) => x !== m) })} aria-label="Remove"><Ico d={I.x} s={11} /></button></span>)}
                <input value={to} placeholder={a.report_to.length ? "Add someone…" : "name@company.com"} onChange={(e) => setTo(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTo(); } }} onBlur={addTo} />
              </div>
              {meEmail && !a.report_to.includes(meEmail) && <button className="ags-ghost is-add" onClick={() => set({ report_to: [...a.report_to, meEmail] })}><Ico d={I.plus} s={12} />{`Add me (${meEmail})`}</button>}
            </section>
            <section className="ags-blk">
              <div className="ags-blk-h"><span className="ags-blk-ic"><Ico d={I.cal} s={15} /></span><span><b>When it runs</b><small>Besides every time you press Run in the app.</small></span></div>
              <div className="ags-modes" role="radiogroup">
                {MODES.map(([m, l, sub, ic]) => (
                  <button key={m} role="radio" aria-checked={sched.mode === m} className={sched.mode === m ? "is-on" : ""} onClick={() => pickMode(m)}>
                    <span className="ags-mode-ic"><Ico d={ic} s={15} /></span><b>{l}</b><small>{sub}</small><i className="ags-tick"><Ico d={I.check} s={11} /></i>
                  </button>
                ))}
              </div>
              {sched.mode !== "manual" && (
                <div className="ags-when">
                  {sched.mode === "once" && (
                    <div className="ags-when-r"><span>Day</span><DatePicker value={sDate} onChange={(d) => setAtParts(d, sTime)} minDate={todayISO()} placeholder="Pick a day" /></div>
                  )}
                  {sched.mode === "weekly" && (
                    <div className="ags-when-r"><span>Day</span>
                      <div className="ags-days">{WD_SHORT.map((w, i) => <button key={w} className={sDow === i ? "is-on" : ""} onClick={() => setAtParts(nextDow(i), sTime)} aria-label={WD_LONG[i]}>{w}</button>)}</div>
                    </div>
                  )}
                  {sched.mode === "monthly" && (
                    <div className="ags-when-r is-top"><span>Day of the month</span>
                      <div className="ags-dom">{Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <button key={d} className={sDom === d ? "is-on" : ""} onClick={() => setAtParts(nextDom(d), sTime)}>{d}</button>)}</div>
                    </div>
                  )}
                  <div className="ags-when-r"><span>Time</span><TimePicker value={sTime} onChange={(t) => setAtParts(sDate || todayISO(), t)} step={15} quick={["08:00", "09:00", "12:00", "18:00"]} ariaLabel="Time" /></div>
                  <div className={`ags-next ${schedOk ? "" : "is-warn"}`}>
                    <Ico d={schedOk ? I.cal : I.alert} s={15} />
                    {schedOk && nx ? <span>Next report <b>{new Date(nx).toLocaleString(undefined, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}</b></span> : <span>That moment has passed — pick a later one</span>}
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </Wizard>

      {addBox && (
        <AddMailbox onClose={() => setAddBox(false)} onAdded={async (id) => { await onReload(); set({ sender_account: id }); setAddBox(false); toast("Mailbox connected — the e-mails go out from it now"); }} />
      )}
      {editEnt && (
        <EntityWizard key={editEnt.id ?? "new"} init={editEnt} usedBy={flows.filter((f) => editEnt.id && f.entity_id === editEnt.id).length}
          onClose={() => { setEditEnt(null); nestEnt?.(null); setNestEnt(null); }}
          onSaved={async (e, def) => {
            if (def) await makeDefault("base_billing_entities", e.id).catch(() => {});
            await onReload(); setEditEnt(null); set({ entity_id: e.id }); toast(`“${e.name || e.legal_name}” saved`);
            nestEnt?.(e); setNestEnt(null);
          }}
          onDeleted={async () => { await onReload(); setEditEnt(null); }} />
      )}
      {editBp && (
        <BlueprintEditor key={editBp.id ?? "new"} init={editBp} ent={ent} usedBy={flows.filter((f) => editBp.id && f.blueprint_id === editBp.id).length}
          onClose={() => setEditBp(null)} toast={toast}
          onSaved={async (b, def) => { if (def && !b.is_default) await makeDefault("base_billing_blueprints", b.id).catch(() => {}); await onReload(); setEditBp(null); set({ blueprint_id: b.id }); toast(`Blueprint “${b.name}” saved`); }}
          onDeleted={async () => { await onReload(); setEditBp(null); }} />
      )}
      {editFlow && (
        <FlowWizard key={editFlow.id ?? "new"} init={editFlow} flows={flows} clients={clients} siteOf={siteOf} ents={ents} bps={bps} tpls={tpls} boxes={boxes}
          defEnt={defEnt} defBp={defBp} count={flows.length} toast={toast}
          onNewEntity={() => new Promise<Entity | null>((res) => { setNestEnt(() => res); setEditEnt({ ...ENTITY_EMPTY }); })}
          onClose={() => setEditFlow(null)} onSaved={() => void onReload()}
          onDeleted={() => { void onReload(); setEditFlow(null); }}
          onTab={() => setEditFlow(null)} />
      )}
    </>
  );
}
