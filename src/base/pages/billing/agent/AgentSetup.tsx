/* =====================================================================
   BASE 2026-12-01 · Billing › Agent — setting the agent up, step by step.
   1 Who invoices (an issuing company: pick one or make it here)
   2 What the invoices look like (a blueprint: pick one or design it, with AI too)
   3 How they go out (the workflows; the mailbox for the ones no workflow covers)
   4 The rules it checks the drafts with
   5 Billing & reports (BASE 2026-12-02): who gets them; billing day (sends nothing / once you approve / by itself);
     the month-end review on its own day; summary e-mails (daily, weekly, every two weeks, monthly) from templates;
     on the right, the e-mail as it arrives — real figures, plain rules, no AI
   The company and blueprint picked become the defaults (what a draft no workflow covers uses).
   Each "New …" opens the same editor as Billing › Workflows, on top of this one.
   ===================================================================== */
import { useEffect, useMemo, useRef, useState } from "react";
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
import {
  BILLING_DEFAULT, DIGEST_TPL, RULE_META, dayIn, dayOf, dayWords, digestName, everyText, ordinal, previewReport, rulesOf, scheduleText, whenWords, withNext, withPlan,
  type Agent, type AgentRules, type Billing, type Digest, type Every, type RuleKey, type Schedule,
} from "./agentApi";

const BOT = "M12 8V4H8M4 12a8 8 0 0 1 8-8M8 14h.01M16 14h.01M5 10h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z";
const okMail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim());
const fits = (f: BillFlow, cid: string) => (f.audience.mode === "all" ? true : f.audience.mode === "only" ? f.audience.client_ids.includes(cid) : !f.audience.client_ids.includes(cid));
const TRIG_TXT: Record<string, string> = { billing_day: "On billing day", issued: "When marked sent", before_due: "Before it's due", overdue: "When overdue" };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** The next date (today included) on day n of the month. */
/** The next date (today included) a day setting falls on: 1-28, 0 the last day, -N N days before the month ends. */
const nextDom = (n: number) => { const d = new Date(); if (d.getDate() > dayIn(d.getFullYear(), d.getMonth(), n)) d.setMonth(d.getMonth() + 1, 1); d.setDate(dayIn(d.getFullYear(), d.getMonth(), n)); return iso(d); };
const WD_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WD_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const EVERY_TXT: [Every, string][] = [["daily", "Daily"], ["weekly", "Weekly"], ["biweekly", "Every 2 weeks"], ["monthly", "Monthly"]];
const EVERY_IC: Record<Every, string> = {
  daily: "M12 3v2M12 19v2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M3 12h2M19 12h2M5.6 18.4 7 17M17 7l1.4-1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z",
  weekly: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 14h8",
  biweekly: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 14h3M13 14h3M8 18h3",
  monthly: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM12 14v4",
};
const BILL_IC = "M4 3h16v18l-3-2-3 2-2-2-2 2-3-2-3 2zM8 8h8M8 12h8M8 16h5";
const REVIEW_IC = "M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9";

/** "a · b · c" as separate pieces, so each one is translated on its own. */
const dots = (t: string) => t.split(" · ").map((x, i) => <span key={i}>{i > 0 && <i className="agr-dot"> · </i>}<span>{x}</span></span>);

const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A day of the month — a fixed one (1-28, the last day) or N days before the month ends, which moves with the
 *  month's length; under it, where it falls in the next months. */
function DayPick({ value, onChange }: { value: number; onChange: (d: number) => void }) {
  const [open, setOpen] = useState(false);
  const [rel, setRel] = useState(value < 0);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    setRel(value < 0);
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", off, true); // capture: a modal that stops the click can't keep it open
    return () => window.removeEventListener("mousedown", off, true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = value > 0 ? ordinal(value) : value === 0 ? "Last day" : value === -1 ? "1 day before the end" : `${-value} days before the end`;
  const now = new Date();
  const months = [0, 1, 2, 3].map((k) => { const d = new Date(now.getFullYear(), now.getMonth() + k, 1); return `${MON3[d.getMonth()]} ${dayIn(d.getFullYear(), d.getMonth(), value)}`; });
  return (
    <span className="agr-dp" ref={ref}>
      <button type="button" className={`agr-dp-b ${open ? "is-open" : ""}`} onClick={() => setOpen(!open)}><Ico d={I.cal} s={14} /><b>{label}</b><Ico d={I.down} s={13} /></button>
      {open && (
        <span className="agr-dp-m">
          <span className="agr-dp-seg" role="tablist">
            <button type="button" role="tab" aria-selected={!rel} className={!rel ? "is-on" : ""} onClick={() => setRel(false)}>Day of the month</button>
            <button type="button" role="tab" aria-selected={rel} className={rel ? "is-on" : ""} onClick={() => setRel(true)}>Before the month ends</button>
          </span>
          {!rel ? (
            <span className="agr-dp-g">
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <button type="button" key={d} className={value === d ? "is-on" : ""} onClick={() => { onChange(d); setOpen(false); }}>{d}</button>)}
              <button type="button" className={`is-last ${value === 0 ? "is-on" : ""}`} onClick={() => { onChange(0); setOpen(false); }}>Last day</button>
            </span>
          ) : (
            <>
              <span className="agr-dp-g">
                {Array.from({ length: 14 }, (_, i) => i + 1).map((d) => <button type="button" key={d} className={value === -d ? "is-on" : ""} onClick={() => { onChange(-d); setOpen(false); }}>{d}</button>)}
              </span>
              <span className="agr-dp-cap">days before the month ends — it moves with each month's length</span>
            </>
          )}
          <span className="agr-dp-nx">{months.map((m) => <i key={m}>{m}</i>)}</span>
        </span>
      )}
    </span>
  );
}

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
  // billing day, the summaries, the preview on the right (step 5)
  const bill: Billing = { ...BILLING_DEFAULT, ...(a.billing ?? {}) };
  const reps: Digest[] = a.reports ?? [];
  const setBill = (p: Partial<Billing>) => set({ billing: { ...bill, ...p } });
  const setRep = (id: string, p: Partial<Digest>) => set({ reports: reps.map((r) => (r.id === id ? { ...r, ...p } : r)) });
  const [pv, setPv] = useState<string>(() => (init.reports?.[0]?.id ?? "review"));
  const [pvMail, setPvMail] = useState<{ subject: string; html: string } | { error: string } | null>(null);
  const [pvBusy, setPvBusy] = useState(false);
  const [pvH, setPvH] = useState(900);
  // the e-mail is drawn at 680 px wide (as in a mail app) and scaled to the panel
  const [pvK, setPvK] = useState(0.75);
  const pvBox = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = pvBox.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setPvK(Math.min(1, el.clientWidth / 680)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [at]);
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
    { key: "report", label: "Billing & reports", icon: I.mail, q: "When do you bill, and what should reach you?", hint: "Your billing day, the month-end review and the summaries you want by e-mail. Plain figures from the app — no AI.",
      summary: a.report_to.length ? dots([bill.on ? (bill.day < 0 ? `Bills ${dayWords(bill.day)}` : `Bills on ${dayWords(bill.day)}`) : null, sched.mode !== "manual" ? "review" : null, reps.filter((r) => r.on).length ? `${reps.filter((r) => r.on).length} summar${reps.filter((r) => r.on).length === 1 ? "y" : "ies"}` : null].filter(Boolean).join(" · ") || "Only when you ask") : "Not yet",
      done: a.report_to.length > 0 && schedOk },
  ];
  const can = at === 0 ? !!ent : at === 1 ? !!bp : at === 2 ? !!box : at === 4 ? a.report_to.length > 0 && schedOk : true;
  const why = at === 0 ? "Pick or add a company" : at === 1 ? "Pick or design a blueprint" : at === 2 ? (boxes.length ? "Pick the mailbox" : "Connect a mailbox in Settings › Integrations") : at === 4 ? (!a.report_to.length ? "Add who gets the report" : "Pick a date in the future") : null;

  const finish = async (runNow: boolean) => {
    setBusy(true); setErr(null);
    try {
      if (ent && !ent.is_default) await makeDefault("base_billing_entities", ent.id).catch(() => {});
      if (bp && !bp.is_default) await makeDefault("base_billing_blueprints", bp.id).catch(() => {});
      const s = withNext(sched);
      const plan = withPlan(bill, reps);
      await onSave({ ...a, rules, schedule: s.schedule, next_run_at: s.next_run_at, ...plan, enabled: true }, runNow);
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
  const sTime = sched.at ? sched.at.slice(11, 16) : "09:00";
  // the review's day: its dom (a fixed day, the last, or N days before the month ends) — or the date's day, before 2026-12-02
  const sDom: number | null = sched.mode === "monthly" ? (typeof sched.dom === "number" ? sched.dom : sAt ? sAt.getDate() : null) : null;

  // the review: monthly on a day, or only when you ask
  const reviewOn = sched.mode !== "manual";
  // by default a few days before billing day (billing on the 1st → the 26th)
  // by default 3 days before billing day (billing on the 1st → 3 days before the month ends)
  const setReview = (on: boolean, d = sDom ?? (bill.day > 3 ? bill.day - 3 : bill.day <= 0 ? bill.day - 3 : -3), t = sTime || "09:00") =>
    setSched(on ? { mode: "monthly", at: `${nextDom(d)}T${t}`, dom: d } : { mode: "manual" });
  const addRep = (e: Every) => {
    const tpl = DIGEST_TPL.find((x) => x.every === e)!;
    const r: Digest = { id: `${e}-${Math.random().toString(36).slice(2, 7)}`, on: true, every: e, at: tpl.at, weekday: 0, day: 1 };
    set({ reports: [...reps, r] }); setPv(r.id);
  };
  // the e-mail on the right, as it would arrive now (fetched a moment after a change)
  const pvRep = reps.find((r) => r.id === pv) ?? null;
  const pvKind: "review" | "billing" | "digest" = pvRep ? "digest" : pv === "billing" ? "billing" : "review";
  const pvKey = JSON.stringify([pvKind, pvRep?.every ?? null, pvKind === "billing" || pvKind === "review" ? withPlan(bill, []).billing : null, pvKind !== "digest" ? a.rules : null, a.entity_id, a.blueprint_id]);
  useEffect(() => {
    if (at !== 4) return;
    let live = true;
    setPvBusy(true);
    const t = window.setTimeout(async () => {
      const plan = withPlan(bill, reps);
      const pb = plan.billing.send === "approve" && pvKind === "billing" && plan.billing.next_at ? { ...plan.billing, approved: dayOf(plan.billing.next_at) } : plan.billing;
      const r = await previewReport(pvKind, pvRep?.every ?? null, { rules, billing: pb, entity_id: a.entity_id, blueprint_id: a.blueprint_id, schedule: withNext(sched).schedule });
      if (live) { setPvMail(r); setPvBusy(false); }
    }, 350);
    return () => { live = false; window.clearTimeout(t); };
  }, [pvKey, at]); // eslint-disable-line react-hooks/exhaustive-deps
  const pvTitle = pvRep ? digestName(pvRep.every) : pvKind === "billing" ? "Billing day" : "Month-end review";
  const pvWhen = pvRep ? everyText(pvRep) : pvKind === "billing" ? (bill.on ? whenWords(bill.day, bill.at) : "Off") : reviewOn ? scheduleText(sched, nx) : "When you press Run";
  const preview = (
    <div className="agr-pv">
      <div className="agr-pv-h">
        <span className="agr-pv-t"><small>How it arrives</small><b>{pvTitle}</b></span>
        <span className="agr-pv-w"><Ico d={I.cal} s={13} />{dots(pvWhen)}</span>
      </div>
      <div className="agr-mail">
        <div className="agr-mail-h">
          <span className="agr-mail-av">{(box?.email ?? "A")[0]?.toUpperCase()}</span>
          <span className="agr-mail-m">
            <b className="notranslate">{box?.display_name || box?.email || "The agent's mailbox"}</b>
            <small>To: <span className="notranslate">{a.report_to.join(", ") || "…"}</span></small>
          </span>
          {pvBusy && <span className="agr-mail-sp" aria-label="Loading" />}
        </div>
        <div className="agr-mail-s notranslate">{pvMail && "subject" in pvMail ? pvMail.subject : pvBusy ? "…" : ""}</div>
        <div className="agr-mail-b" ref={pvBox}>
          {pvMail && "html" in pvMail
            ? <div className="agr-mail-f" style={{ height: pvH * pvK }}>
                <iframe title="E-mail preview" className="notranslate" sandbox="allow-same-origin" srcDoc={pvMail.html} style={{ width: 680, height: pvH, transform: `scale(${pvK})` }}
                  onLoad={(e) => { const d = (e.target as HTMLIFrameElement).contentDocument; if (d?.body) setPvH(Math.max(400, d.body.scrollHeight + 4)); }} />
              </div>
            : pvMail && "error" in pvMail ? <p className="agr-mail-err"><Ico d={I.alert} s={15} />{pvMail.error}</p>
            : <span className="agr-mail-sk"><i /><i /><i /><i /></span>}
        </div>
      </div>
      <p className="agr-pv-n"><Ico d={I.check} s={12} />Real figures from your drafts and invoices, checked with your rules — no AI, no tokens.</p>
    </div>
  );

  const side = at === 4 ? preview : (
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
        canNext={can} why={can ? null : why} side={side} className={`is-agent ${at === 4 ? "is-rep" : ""}`}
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
          <div className="ags-col is-report agr">
            <section className="ags-blk agr-who">
              <div className="ags-blk-h"><span className="ags-blk-ic"><Ico d={I.mail} s={15} /></span><span><b>Who gets them</b><small>{`From ${box?.email ?? "the agent's mailbox"} — and always in the app.`}</small></span></div>
              <div className="ags-to">
                {a.report_to.map((m) => <span key={m} className="ags-chip"><span className="ags-chip-av">{m[0]?.toUpperCase()}</span>{m}<button onClick={() => set({ report_to: a.report_to.filter((x) => x !== m) })} aria-label="Remove"><Ico d={I.x} s={11} /></button></span>)}
                <input value={to} placeholder={a.report_to.length ? "Add someone…" : "name@company.com"} onChange={(e) => setTo(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTo(); } }} onBlur={addTo} />
              </div>
              {meEmail && !a.report_to.includes(meEmail) && <button className="ags-ghost is-add" onClick={() => set({ report_to: [...a.report_to, meEmail] })}><Ico d={I.plus} s={12} />{`Add me (${meEmail})`}</button>}
            </section>

            {/* billing day */}
            <section className={`agr-card is-bill ${pv === "billing" ? "is-pv" : ""} ${bill.on ? "" : "is-off"}`} onClick={() => setPv("billing")}>
              <div className="agr-card-h">
                <span className="agr-ic"><Ico d={BILL_IC} s={16} /></span>
                <span className="agr-card-t"><b>Billing day</b><small>{bill.on ? dots(`${whenWords(bill.day, bill.at)} · ${bill.send === "auto" ? "goes out by itself" : bill.send === "approve" ? "goes out once you approve" : "you send them"}`) : "The day the invoices go out"}</small></span>
                <button className={`ags-sw ${bill.on ? "is-on" : ""}`} role="switch" aria-checked={bill.on} aria-label="Billing day" onClick={(e) => { e.stopPropagation(); setBill({ on: !bill.on }); setPv("billing"); }}><i /></button>
              </div>
              {bill.on && (
                <div className="agr-card-b" onClick={(e) => e.stopPropagation()}>
                  <div className="agr-r"><span>Day</span><DayPick value={bill.day} onChange={(d) => setBill({ day: d })} /><TimePicker value={bill.at} onChange={(t) => setBill({ at: t })} step={15} quick={["08:00", "09:00", "12:00"]} ariaLabel="Time" /></div>
                  <div className="agr-r is-top"><span>That day</span>
                    <div className="agr-opts" role="radiogroup">
                      {([["approve", "Sends once I approve", "The review asks you; nothing goes out until you say so", I.check], ["auto", "Sends by itself", "Every draft with nothing to review goes out", I.send], ["off", "I send them", "Nothing goes out by itself — only a reminder", I.mail]] as const).map(([k, t, d, ic]) => (
                        <button key={k} role="radio" aria-checked={bill.send === k} className={bill.send === k ? "is-on" : ""} onClick={() => setBill({ send: k })}>
                          <i><Ico d={ic} s={14} /></i><span><b>{t}</b><small>{d}</small></span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="agr-note"><Ico d={I.alert} s={13} />Only drafts with nothing to review go out; the rest stay as drafts for you. You get an e-mail with what went out.</p>
                </div>
              )}
            </section>

            {/* the month-end review */}
            <section className={`agr-card is-review ${pv === "review" ? "is-pv" : ""} ${reviewOn ? "" : "is-off"}`} onClick={() => setPv("review")}>
              <div className="agr-card-h">
                <span className="agr-ic"><Ico d={REVIEW_IC} s={16} /></span>
                <span className="agr-card-t"><b>Month-end review</b><small>{reviewOn ? dots(`${scheduleText(sched, nx)}${bill.on && bill.send === "approve" ? " · you approve billing day from it" : ""}`) : "Every draft checked with your rules, before billing day"}</small></span>
                <button className={`ags-sw ${reviewOn ? "is-on" : ""}`} role="switch" aria-checked={reviewOn} aria-label="Month-end review" onClick={(e) => { e.stopPropagation(); setReview(!reviewOn); setPv("review"); }}><i /></button>
              </div>
              {reviewOn && (
                <div className="agr-card-b" onClick={(e) => e.stopPropagation()}>
                  <div className="agr-r"><span>Day</span><DayPick value={sDom ?? -3} onChange={(d) => setReview(true, d)} /><TimePicker value={sTime} onChange={(t) => setReview(true, sDom ?? -3, t)} step={15} quick={["08:00", "09:00", "12:00"]} ariaLabel="Time" /></div>
                  {bill.on && sDom === bill.day && <p className="agr-note is-warn"><Ico d={I.alert} s={13} />{`It comes on billing day itself (${dayWords(bill.day)}) — set it a few days before, so you have time to approve.`}</p>}
                </div>
              )}
            </section>

            {/* the summaries */}
            <div className="ags-sub agr-sub"><b>Summaries</b><small>What you invoiced, the month so far, the drafts, billing day and what's overdue.</small></div>
            {reps.map((r) => (
              <section key={r.id} className={`agr-card is-dig ${pv === r.id ? "is-pv" : ""} ${r.on ? "" : "is-off"}`} onClick={() => setPv(r.id)}>
                <div className="agr-card-h">
                  <span className="agr-ic"><Ico d={EVERY_IC[r.every]} s={16} /></span>
                  <span className="agr-card-t"><b>{digestName(r.every)}</b><small>{r.on ? everyText(r) : "Off"}</small></span>
                  <button className="agr-x" aria-label="Remove" title="Remove" onClick={(e) => { e.stopPropagation(); set({ reports: reps.filter((x) => x.id !== r.id) }); if (pv === r.id) setPv("review"); }}><Ico d={I.x} s={13} /></button>
                  <button className={`ags-sw ${r.on ? "is-on" : ""}`} role="switch" aria-checked={r.on} aria-label={digestName(r.every)} onClick={(e) => { e.stopPropagation(); setRep(r.id, { on: !r.on }); setPv(r.id); }}><i /></button>
                </div>
                {r.on && pv === r.id && (
                  <div className="agr-card-b" onClick={(e) => e.stopPropagation()}>
                    <div className="agr-seg" role="radiogroup">{EVERY_TXT.map(([e, l]) => <button key={e} role="radio" aria-checked={r.every === e} className={r.every === e ? "is-on" : ""} onClick={() => setRep(r.id, { every: e })}>{l}</button>)}</div>
                    {(r.every === "weekly" || r.every === "biweekly") && (
                      <div className="agr-r"><span>Day</span><div className="ags-days">{WD_SHORT.map((w, i) => <button key={w} className={r.weekday === i ? "is-on" : ""} onClick={() => setRep(r.id, { weekday: i })} aria-label={WD_LONG[i]}>{w}</button>)}</div></div>
                    )}
                    {r.every === "monthly" && <div className="agr-r"><span>Day</span><DayPick value={r.day} onChange={(d) => setRep(r.id, { day: d })} /></div>}
                    <div className="agr-r"><span>Time of day</span><TimePicker value={r.at} onChange={(t) => setRep(r.id, { at: t })} step={15} quick={["07:00", "08:00", "09:00", "18:00"]} ariaLabel="Time" /></div>
                  </div>
                )}
              </section>
            ))}
            <div className="agr-tpl">
              {DIGEST_TPL.filter((t) => !reps.some((r) => r.every === t.every)).map((t) => (
                <button key={t.every} className="agr-tpl-c" onClick={() => addRep(t.every)}>
                  <span className="agr-ic is-ghost"><Ico d={EVERY_IC[t.every]} s={15} /></span>
                  <span><b>{t.t}</b><small>{t.d}</small></span>
                  <i><Ico d={I.plus} s={13} /></i>
                </button>
              ))}
            </div>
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
