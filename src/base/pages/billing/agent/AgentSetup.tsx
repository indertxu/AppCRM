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
import type { MailAcct } from "../../../../components/api/marketingHub";
import type { BClient } from "../billingApi";
import { BlueprintEditor } from "../flows/BillingFlows";
import { EntityWizard, FlowWizard, Wizard, type WStep } from "../flows/Guided";
import { PdfThumb } from "../flows/PdfThumb";
import { DESIGN_DEFAULT, ENTITY_EMPTY, flowEmpty, makeDefault, type BillFlow, type Blueprint, type Entity, type MkTpl } from "../flows/flowsApi";
import { EntMark, I, Ico, TRIG_ICON, acctLabel } from "../flows/flowsUi";
import { RULE_META, rulesOf, scheduleText, withNext, type Agent, type AgentRules, type RuleKey, type Schedule } from "./agentApi";

const BOT = "M12 8V4H8M4 12a8 8 0 0 1 8-8M8 14h.01M16 14h.01M5 10h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z";
const okMail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim());
const fits = (f: BillFlow, cid: string) => (f.audience.mode === "all" ? true : f.audience.mode === "only" ? f.audience.client_ids.includes(cid) : !f.audience.client_ids.includes(cid));
const TRIG_TXT: Record<string, string> = { billing_day: "On billing day", issued: "When marked sent", before_due: "Before it's due", overdue: "When overdue" };

export default function AgentSetup({ init, exists, ents, bps, flows, tpls, boxes, clients, siteOf, meEmail, onReload, onSave, onClose, toast }: {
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
  const [at, setAt] = useState(0);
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
  const defAt = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T09:00`; };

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
        <li className={a.report_to.length ? "is-ok" : ""}><Ico d={a.report_to.length ? I.check : I.mail} s={13} /><span>Reports to <b>{a.report_to[0] ?? "…"}</b>{a.report_to.length > 1 ? ` +${a.report_to.length - 1}` : ""} · {scheduleText(sched, nx)}</span></li>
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
            {boxes.length === 0 ? <p className="ags-empty">No mailbox connected — connect Gmail, Outlook or SMTP in Settings › Integrations.</p> : (
              <div className="ags-boxes" role="radiogroup">
                {boxes.map((b) => (
                  <button key={b.id} role="radio" aria-checked={a.sender_account === b.id} className={`ags-box ${a.sender_account === b.id ? "is-on" : ""}`} onClick={() => set({ sender_account: b.id })}>
                    <span className={`ags-prov is-${b.kind}`}>{b.kind === "gmail" ? "G" : b.kind === "ionos" ? "@" : "O"}</span>
                    <span><b>{b.email}</b><small>{acctLabel(b).split(" · ")[1] ?? ""}{b.display_name ? ` · ${b.display_name}` : ""}</small></span>
                    <i className="ags-tick"><Ico d={I.check} s={12} /></i>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {at === 3 && (
          <div className="ags-rules">
            {RULE_META.map((r) => {
              const cfg = rules[r.k];
              return (
                <div key={r.k} className={`ags-rule ${cfg.on ? "is-on" : ""}`}>
                  <span className="ags-rule-ic"><Ico d={r.icon} s={15} /></span>
                  <span className="ags-rule-t">
                    <b>{r.t}{r.locked && <em>always on</em>}</b>
                    <small>{r.d}</small>
                    {r.fixes && <small className="ags-rule-fx"><Ico d={I.spark} s={11} />{r.fixes}</small>}
                    {cfg.on && r.params && (
                      <span className="ags-params">
                        {r.params.map((p) => p.kind === "bool" ? (
                          <label key={p.key} className="ags-chk"><input type="checkbox" checked={!!cfg[p.key]} onChange={(e) => setRule(r.k, { [p.key]: e.target.checked })} />{p.label}</label>
                        ) : (
                          <label key={p.key} className="ags-num"><span>{p.label}</span>
                            <input type="number" min={p.min} max={p.max} step={p.step ?? 1} value={Number(cfg[p.key])} onChange={(e) => setRule(r.k, { [p.key]: Math.min(p.max, Math.max(p.min, Number(e.target.value) || p.min)) })} />
                            {p.unit && <em>{p.unit}</em>}
                          </label>
                        ))}
                      </span>
                    )}
                  </span>
                  <button className={`bf-sw ${cfg.on ? "is-on" : ""}`} role="switch" aria-checked={cfg.on} disabled={r.locked} onClick={() => setRule(r.k, { on: !cfg.on })} aria-label={r.t}><i /></button>
                </div>
              );
            })}
          </div>
        )}
        {at === 4 && (
          <div className="ags-col">
            <div className="ags-sub"><b>Who gets it</b><small>{`From ${box?.email ?? "the agent's mailbox"}. It's also always in the app.`}</small></div>
            <div className="ags-to">
              {a.report_to.map((m) => <span key={m} className="ags-chip">{m}<button onClick={() => set({ report_to: a.report_to.filter((x) => x !== m) })} aria-label="Remove"><Ico d={I.x} s={11} /></button></span>)}
              <input value={to} placeholder={a.report_to.length ? "Add someone…" : "name@company.com"} onChange={(e) => setTo(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTo(); } }} onBlur={addTo} />
            </div>
            <div className="ags-sub"><b>When it runs</b><small>Besides whenever you press Run in the app.</small></div>
            <div className="ags-modes" role="radiogroup">
              {([["manual", "Only when I ask", I.play], ["once", "Once, on a date", I.cal], ["weekly", "Every week", I.flow], ["monthly", "Every month", I.cal]] as [Schedule["mode"], string, string][]).map(([m, l, ic]) => (
                <button key={m} role="radio" aria-checked={sched.mode === m} className={sched.mode === m ? "is-on" : ""} onClick={() => setSched({ mode: m, at: m === "manual" ? sched.at : sched.at || defAt() })}><Ico d={ic} s={15} />{l}</button>
              ))}
            </div>
            {sched.mode !== "manual" && (
              <label className="ags-when">
                <span>{sched.mode === "once" ? "On" : sched.mode === "weekly" ? "Starting" : "Starting"}</span>
                <input type="datetime-local" value={sched.at ?? ""} onChange={(e) => setSched({ at: e.target.value })} />
                <em className={schedOk ? "" : "is-warn"}>{schedOk ? scheduleText(sched, nx) : "That date has passed"}</em>
              </label>
            )}
          </div>
        )}
      </Wizard>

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
