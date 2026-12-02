/* =====================================================================
   BASE · Billing › Workflows — what happens to an invoice once it exists.
     Workflows   when (the billing day, an invoice is sent, before it's due,
                 when it's overdue), which clients, issued by which company,
                 sent from which mailbox, with which e-mail and which PDF.
                 Checked top to bottom: the first that fits an invoice sends it.
     Blueprints  how the invoice PDF looks (layout, colour, language, texts) and
                 its default e-mail — previewed live with the PDF the client gets.
     Companies   who issues the invoices (legal name, tax ID, address, IBAN, logo).
   Data: SQL 156 · sending + PDF: edge function "billing-flows".
   ===================================================================== */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent as RDragEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { myConnections, type MailAcct } from "../../../../components/api/marketingHub";
import ClientLogo from "../ClientLogo";
import PdfPaper from "./PdfPaper";
import { PdfThumb } from "./PdfThumb";
import { aiCall, aiFileOf, aiStatus, aiWhyNot, type AiFile, type AiStatus } from "../../../api/ai";
import { money, type BClient, type Invoice } from "../billingApi";
import {
  DEFAULT_MAIL, DESIGN_DEFAULT, ENTITY_EMPTY, MAIL_VARS, QUICK_LEGAL, QUICK_PAY, QUICK_TEXTS, VAR_GROUPS, fillSample, mailLook, sampleVars, styledMailHtml, flowEmpty, loadFlowsAll, loadMkTemplates, makeDefault, needsSql, pdfOf,
  removeRow, reorderFlows, saveBlueprint, saveFlow, triggerText,
  type BillFlow, type Blueprint, type Entity, type FlowSend, type MkTpl, type PdfDesign,
} from "./flowsApi";
import { ACCENTS, BpThumb, EntMark, I, Ico, TRIG_ICON, ago, shadeHex } from "./flowsUi";
import { EntityWizard, FlowWizard, Wizard, type WStep } from "./Guided";
import { PillField, type PillHandle } from "./PillField";
import { t as tr } from "../../../../components/framework/i18n/i18n";
import { BANNERS, BANNER_H, bannerFromFile, bannerOf, logoFromFile, picSrc } from "./gallery";
import "./BillingFlows.css";

type Tab = "flows" | "blueprints" | "companies";

export default function BillingFlows({ clients, invoices, siteOf, active, slotL, slotR }: {
  clients: BClient[]; invoices: Invoice[] | null; siteOf: (id: string | null, email?: string | null) => string; active: boolean;
  /** Billing's header: the tabs go next to its view switch (left), "New …" next to its buttons (right). */
  slotL?: HTMLElement | null; slotR?: HTMLElement | null;
}) {
  const [tab, setTab] = useState<Tab>("flows");
  const [flows, setFlows] = useState<BillFlow[] | null>(null);
  const [bps, setBps] = useState<Blueprint[]>([]);
  const [ents, setEnts] = useState<Entity[]>([]);
  const [sends, setSends] = useState<FlowSend[]>([]);
  const [tpls, setTpls] = useState<MkTpl[]>([]);
  const [boxes, setBoxes] = useState<MailAcct[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [toastT, setToastT] = useState<string | null>(null);
  const [editFlow, setEditFlow] = useState<Partial<BillFlow> | null>(null);
  const [editBp, setEditBp] = useState<Partial<Blueprint> | null>(null);
  const [editEnt, setEditEnt] = useState<Partial<Entity> | null>(null);
  const toastTimer = useRef(0);
  const toast = useCallback((t: string) => { setToastT(t); window.clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToastT(null), 3200); }, []);

  const reload = useCallback(async () => {
    try { const r = await loadFlowsAll(); setFlows(r.flows); setBps(r.blueprints); setEnts(r.entities); setSends(r.sends); setErr(null); }
    catch (e) { setErr(String((e as Error)?.message ?? e)); setFlows([]); }
  }, []);
  const loaded = useRef(false);
  useEffect(() => {
    if (!active || loaded.current) return;
    loaded.current = true;
    void reload();
    loadMkTemplates().then(setTpls).catch(() => {});
    myConnections().then((c) => setBoxes(c.mail)).catch(() => setBoxes([]));
  }, [active, reload]);

  const entOf = useMemo(() => new Map(ents.map((e) => [e.id, e])), [ents]);
  const bpOf = useMemo(() => new Map(bps.map((b) => [b.id, b])), [bps]);
  const defEnt = ents.find((e) => e.is_default) ?? ents[0] ?? null;
  const defBp = bps.find((b) => b.is_default) ?? bps[0] ?? null;
  const stats = useMemo(() => {
    const m = new Map<string, { sent: number; failed: number }>();
    sends.forEach((s) => { if (!s.flow_id) return; const x = m.get(s.flow_id) ?? { sent: 0, failed: 0 }; if (s.status === "sent") x.sent++; else x.failed++; m.set(s.flow_id, x); });
    return m;
  }, [sends]);

  const move = async (id: string, dir: -1 | 1) => {
    if (!flows) return;
    const i = flows.findIndex((f) => f.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= flows.length) return;
    const next = [...flows]; [next[i], next[j]] = [next[j], next[i]];
    setFlows(next.map((f, k) => ({ ...f, position: k })));
    await reorderFlows(next.map((f) => f.id)).catch(() => {});
  };
  const toggle = async (f: BillFlow) => {
    const on = f.status !== "active";
    if (on && (!f.sender_account)) { setEditFlow(f); toast("Pick the mailbox it sends from first"); return; }
    const nf = { ...f, status: (on ? "active" : "paused") as BillFlow["status"], activated_at: on ? new Date().toISOString() : f.activated_at };
    setFlows((xs) => xs?.map((x) => (x.id === f.id ? nf : x)) ?? xs);
    try { await saveFlow({ id: f.id, status: nf.status, activated_at: nf.activated_at }); toast(on ? `“${f.name}” is on — it checks every hour` : `“${f.name}” is paused`); }
    catch (e) { toast(String((e as Error).message)); void reload(); }
  };

  const newLabel = tab === "flows" ? "New workflow" : tab === "blueprints" ? "New blueprint" : "New company";
  const newFlow = () => setEditFlow({ ...flowEmpty(flows?.length ?? 0), entity_id: null, blueprint_id: null, sender_account: boxes?.length === 1 ? boxes[0].id : null });
  const newBp = () => setEditBp({ name: "", design: { ...DESIGN_DEFAULT }, email_subject: "", email_body: "", is_default: bps.length === 0 });
  const onNew = () => {
    if (tab === "flows") newFlow();
    else if (tab === "blueprints") newBp();
    else setEditEnt({ ...ENTITY_EMPTY, is_default: ents.length === 0 });
  };
  // a company made from inside the workflow wizard, without closing it
  const [nestEnt, setNestEnt] = useState<((e: Entity | null) => void) | null>(null);
  const askEntity = () => new Promise<Entity | null>((res) => setNestEnt(() => res));
  const counts: Record<Tab, number> = { flows: flows?.length ?? 0, blueprints: bps.length, companies: ents.length };

  const segEl = (
        <div className="bf-seg" role="tablist" aria-label="Workflows">
          {([["flows", "Workflows", I.flow], ["blueprints", "Blueprints", I.doc], ["companies", "Issuing companies", I.building]] as [Tab, string, string][]).map(([k, l, ic]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "is-on" : ""} onClick={() => setTab(k)}>
              <Ico d={ic} s={15} />{l}{flows && <i>{counts[k]}</i>}
            </button>
          ))}
        </div>
  );
  const newEl = (
  <button className="bf-new" onClick={onNew} disabled={!!err && needsSql(new Error(err))}><Ico d={I.plus} s={15} />{newLabel}</button>
  );

  return (
    <div className="bf">
      {slotL ? createPortal(segEl, slotL) : null}
      {slotR ? createPortal(newEl, slotR) : null}
      {(!slotL || !slotR) && (
        <div className="bf-top">
          {!slotL && segEl}
          <span className="bf-sp" />
          {!slotR && newEl}
        </div>
      )}

      {err && <p className="bf-err">{err}</p>}

      <div className="bf-scroll" key={tab}>
        {tab === "flows" && (flows === null ? <FlowsSkel /> : flows.length === 0 ? (
          <Setup hasEnt={ents.length > 0} hasBp={bps.length > 0} boxes={boxes} hasFlow={false} onNew={newFlow} onEnt={() => { setTab("companies"); setEditEnt({ ...ENTITY_EMPTY, is_default: ents.length === 0 }); }} onBp={() => { setTab("blueprints"); newBp(); }} />
        ) : (
          <>
            <Setup compact hasEnt={ents.length > 0} hasBp={bps.length > 0} boxes={boxes} hasFlow onNew={newFlow} onEnt={() => { setTab("companies"); setEditEnt({ ...ENTITY_EMPTY, is_default: ents.length === 0 }); }} onBp={() => { setTab("blueprints"); newBp(); }} />
            <Kpis flows={flows} sends={sends} clients={clients} />
            <section className="bf-card bfw">
              <header className="bfw-h">
                <div><b>Workflows</b><small>Checked from the top: for each invoice and step, the first one that fits sends it — so put the specific ones above the general ones.</small></div>
              </header>
              <div className="bfw-head" aria-hidden="true"><span /><span>Workflow</span><span>Clients</span><span>Sent by</span><span>What they get</span><span>Sent</span><span>Status</span></div>
              {flows.map((f, i) => {
                const st = stats.get(f.id) ?? { sent: 0, failed: 0 };
                const ent = (f.entity_id && entOf.get(f.entity_id)) || defEnt;
                const box = boxes?.find((b) => b.id === f.sender_account);
                const bp = (f.blueprint_id && bpOf.get(f.blueprint_id)) || defBp;
                const tpl = f.template_id ? tpls.find((t) => t.id === f.template_id) : null;
                const n = f.audience.client_ids.length;
                return (
                  <div key={f.id} className={`bfw-row is-${f.status}`}>
                    <div className="bfw-ord">
                      <button onClick={() => void move(f.id, -1)} disabled={i === 0} aria-label="Move up"><Ico d={I.up} s={12} /></button>
                      <em>{i + 1}</em>
                      <button onClick={() => void move(f.id, 1)} disabled={i === flows.length - 1} aria-label="Move down"><Ico d={I.down} s={12} /></button>
                    </div>
                    <button className="bfw-main" onClick={() => setEditFlow(f)}>
                      <span className="bfw-wf">
                        <span className="bfw-paper">{f.attach_pdf ? <PdfThumb d={bp?.design ?? DESIGN_DEFAULT} ent={ent} /> : <span className="bfw-nopdf"><Ico d={I.mail} s={16} /></span>}</span>
                        <span className="bfw-name">
                          <b>{f.name || "Untitled workflow"}</b>
                          <small><span className={`bfw-tic is-${f.trigger}`}><Ico d={TRIG_ICON[f.trigger]} s={11} /></span>{triggerText(f)}</small>
                        </span>
                      </span>
                      <span className="bfw-cell"><b>{f.audience.mode === "all" ? "All clients" : f.audience.mode === "only" ? `${n} client${n === 1 ? "" : "s"}` : `All but ${n}`}</b>
                        <em>{f.audience.mode === "all" ? "Everyone billed" : f.audience.mode === "only" ? "Chosen clients" : "Some left out"}</em></span>
                      <span className="bfw-cell"><b className="bf-ent">{ent ? <><EntMark e={ent} />{ent.name || ent.legal_name}</> : "Billing settings"}</b>
                        <em className={box ? "" : "is-warn"}>{box ? box.email : f.sender_account ? "Mailbox not found" : "No mailbox"}</em></span>
                      <span className="bfw-cell"><b>{tpl ? tpl.name : bp?.name ?? "Standard"}</b>
                        <em>{`${tpl ? "Marketing template" : "Blueprint e-mail"}${f.attach_pdf ? " + PDF" : ""}`}</em></span>
                      <span className="bfw-num"><b>{st.sent}</b>{st.failed ? <em className="is-warn">{`${st.failed} failed`}</em> : <em>{f.last_run_at ? <><span>checked</span> {ago(f.last_run_at)}</> : "not run yet"}</em>}</span>
                    </button>
                    <div className="bfw-st">
                      <i className={`bfw-badge is-${f.status}`}>{f.status === "active" ? "Active" : f.status === "paused" ? "Paused" : "Draft"}</i>
                      <button className={`bf-sw ${f.status === "active" ? "is-on" : ""}`} role="switch" aria-checked={f.status === "active"} onClick={() => void toggle(f)} title={f.status === "active" ? "On — click to pause" : "Off — click to switch on"}><i /></button>
                    </div>
                    {f.last_error && f.status === "active" && <p className="bf-row-err"><Ico d={I.alert} s={13} />{f.last_error}</p>}
                  </div>
                );
              })}
            </section>
            <Routing flows={flows} clients={clients} invoices={invoices} entOf={entOf} defEnt={defEnt} boxes={boxes ?? []} siteOf={siteOf} />
            <Activity sends={sends} flows={flows} invoices={invoices} />
          </>
        ))}

        {tab === "blueprints" && (flows === null ? <FlowsSkel /> : (
          <div className="bfb-grid">
            {bps.map((b) => {
              const used = flows.filter((f) => (f.blueprint_id ?? defBp?.id) === b.id).length;
              return (
                <button key={b.id} className="bfb-card" onClick={() => setEditBp(b)}>
                  <span className="bfb-stage">
                    <PdfThumb d={b.design} ent={defEnt} className="bfb-paper" />
                    {b.is_default && <i className="bfb-def"><Ico d={I.star} s={11} />Default</i>}
                    <span className="bfb-open"><Ico d={I.brush} s={13} />Edit</span>
                  </span>
                  <span className="bfb-meta">
                    <span className="bfb-t"><i style={{ background: b.design.accent || "#0a6f4d" }} /><b>{b.name || "Untitled blueprint"}</b></span>
                    <small>{`${b.design.layout === "band" ? "Colour band" : b.design.layout === "minimal" ? "Minimal" : "Classic"} · ${b.design.lang === "es" ? "Spanish" : "English"} · ${b.design.mail_style === "styled" ? "styled e-mail" : "plain e-mail"}`}</small>
                  </span>
                  <span className="bfb-foot"><Ico d={I.flow} s={13} />{used ? `Used by ${used} workflow${used === 1 ? "" : "s"}` : "Not used yet"}</span>
                </button>
              );
            })}
            <button className="bfb-card is-new" onClick={onNew}>
              <span className="bfb-stage"><span className="bfb-blank"><Ico d={I.plus} s={22} /></span></span>
              <span className="bfb-meta"><span className="bfb-t"><b>New blueprint</b></span><small>Layout, colour, language and the e-mail that carries it</small></span>
            </button>
          </div>
        ))}

        {tab === "companies" && (flows === null ? <FlowsSkel /> : (
          <div className="bfe-grid">
            {ents.map((e) => {
              const used = flows.filter((f) => (f.entity_id ?? defEnt?.id) === e.id).length;
              const missing = [!e.tax_id && "tax ID", !(e.street && e.city) && "address", !e.iban && "IBAN"].filter(Boolean) as string[];
              const iban = (e.iban ?? "").replace(/\s/g, "");
              return (
                <button key={e.id} className="bfe-card" onClick={() => setEditEnt(e)}>
                  <span className="bfe-top">
                    <EntMark e={e} big />
                    <span className="bfe-n"><b>{e.name || e.legal_name || "Unnamed"}</b><small>{e.legal_name && e.legal_name !== e.name ? e.legal_name : e.tax_id || "—"}</small></span>
                    {e.is_default && <i className="bfb-def"><Ico d={I.star} s={11} />Default</i>}
                  </span>
                  <dl className="bfe-dl">
                    <div><dt>Tax ID</dt><dd>{e.tax_id || <em className="is-warn">Missing</em>}</dd></div>
                    <div><dt>IBAN</dt><dd className="is-mono">{iban ? `${iban.slice(0, 4)} •••• ${iban.slice(-4)}` : <em className="is-warn">Missing</em>}</dd></div>
                    <div className="is-wide"><dt>Address</dt><dd>{[e.street, [e.postal_code, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || <em className="is-warn">Missing</em>}</dd></div>
                    <div><dt>Billing e-mail</dt><dd>{e.email || "—"}</dd></div>
                    <div><dt>Workflows</dt><dd>{used}</dd></div>
                  </dl>
                  <span className={`bfe-foot ${missing.length ? "is-warn" : "is-ok"}`}><Ico d={missing.length ? I.alert : I.check} s={13} />{missing.length ? `Missing: ${missing.join(", ")}` : "Ready to invoice"}</span>
                </button>
              );
            })}
            <button className="bfe-card is-new" onClick={onNew}><span className="bfb-blank"><Ico d={I.plus} s={22} /></span><b>New issuing company</b><small>Each workflow can invoice from a different one</small></button>
          </div>
        ))}
      </div>

      {editFlow && (
        <FlowWizard key={editFlow.id ?? "new"} init={editFlow} flows={flows ?? []} clients={clients} siteOf={siteOf} ents={ents} bps={bps} tpls={tpls} boxes={boxes}
          defEnt={defEnt} defBp={defBp} count={flows?.length ?? 0}
          onClose={() => setEditFlow(null)} toast={toast} onNewEntity={askEntity}
          onSaved={(f) => { setFlows((xs) => { const has = xs?.some((x) => x.id === f.id); return has ? xs!.map((x) => (x.id === f.id ? f : x)) : [...(xs ?? []), f]; }); }}
          onDeleted={(id) => { setFlows((xs) => xs?.filter((x) => x.id !== id) ?? xs); setEditFlow(null); }}
          onTab={(t) => { setEditFlow(null); setTab(t); }} />
      )}
      {nestEnt && (
        <EntityWizard init={{ ...ENTITY_EMPTY, is_default: ents.length === 0 }} usedBy={0}
          onClose={() => { nestEnt(null); setNestEnt(null); }}
          onSaved={async (e, def) => {
            if (def || ents.length === 0) await makeDefault("base_billing_entities", e.id).catch(() => {});
            await reload(); nestEnt(e); setNestEnt(null); toast(`“${e.name || e.legal_name}” added`);
          }}
          onDeleted={() => { nestEnt(null); setNestEnt(null); }} />
      )}
      {editBp && (
        <BlueprintEditor key={editBp.id ?? "new"} init={editBp} ent={defEnt} usedBy={flows?.filter((f) => editBp.id && (f.blueprint_id ?? defBp?.id) === editBp.id).length ?? 0}
          onClose={() => setEditBp(null)} toast={toast}
          onSaved={async (b, def) => {
            if (def && !b.is_default) { await makeDefault("base_billing_blueprints", b.id).catch(() => {}); }
            await reload(); setEditBp(null); toast(`Blueprint “${b.name}” saved`);
          }}
          onDeleted={async () => { await reload(); setEditBp(null); }} />
      )}
      {editEnt && (
        <EntityWizard key={editEnt.id ?? "new"} init={editEnt} usedBy={flows?.filter((f) => editEnt.id && f.entity_id === editEnt.id).length ?? 0}
          onClose={() => setEditEnt(null)}
          onSaved={async (e, def) => {
            if (def) await makeDefault("base_billing_entities", e.id).catch(() => {});
            await reload(); setEditEnt(null); toast(`“${e.name || e.legal_name}” saved`);
          }}
          onDeleted={async () => { await reload(); setEditEnt(null); }} />
      )}
      {toastT && createPortal(<div className="bf-toast" role="status">{toastT}</div>, document.body)}
    </div>
  );
}

/* ============================ bits ============================ */
function FlowsSkel() {
  return <div className="bf-skel">{[0, 1, 2].map((i) => <i key={i} style={{ animationDelay: `${i * 0.12}s` }} />)}</div>;
}
/** The setup checklist: the four things a workflow needs, with the next one to do lit up. */
function Setup({ hasEnt, hasBp, boxes, hasFlow, onEnt, onBp, onNew, compact }: { hasEnt: boolean; hasBp: boolean; boxes: MailAcct[] | null; hasFlow: boolean; onEnt: () => void; onBp: () => void; onNew: () => void; compact?: boolean }) {
  const box = (boxes?.length ?? 0) > 0;
  const items: { k: string; ic: string; t: string; s: string; done: boolean; act: ReactNode; opt?: boolean }[] = [
    { k: "ent", ic: I.building, t: "Add the company that issues the invoices", s: "Legal name, tax ID, address and IBAN — printed on every invoice.", done: hasEnt, act: <button className="bf-btn is-sm" onClick={onEnt}>Add a company</button> },
    { k: "box", ic: I.mail, t: "Connect the mailbox they're sent from", s: "Gmail, Outlook or SMTP, in Settings › Integrations.", done: box, act: <span className="bf-setup-note">Settings › Integrations</span> },
    { k: "bp", ic: I.brush, t: "Design how the PDF looks", s: "Layout, colour, language and the e-mail that carries it. The standard one works too.", done: hasBp, act: <button className="bf-btn is-sm" onClick={onBp}>Design a blueprint</button>, opt: true },
    { k: "flow", ic: I.flow, t: "Create your first workflow", s: "When it sends, to which clients — a guided step-by-step.", done: hasFlow, act: <button className="bf-btn is-sm is-primary" onClick={onNew}>Create a workflow</button> },
  ];
  const next = items.find((x) => !x.done && !x.opt) ?? items.find((x) => !x.done);
  const done = items.filter((x) => x.done).length;
  if (compact && !next) return null;
  return (
    <section className={`bf-setup ${compact ? "is-compact" : ""}`}>
      {!compact && <>
        <span className="bf-empty-ico"><Ico d={I.flow} s={30} /></span>
        <h3>Send every invoice the way each client should get it</h3>
        <p>A workflow e-mails each invoice to the client's billing contact at the right moment — from your company, your mailbox and with the PDF built from your blueprint. Four steps to get there:</p>
      </>}
      <div className="bf-setup-h"><b>{compact ? "Finish setting up" : "Getting started"}</b><span className="bf-setup-bar"><i style={{ width: `${(done / items.length) * 100}%` }} /></span><small>{done} of {items.length}</small></div>
      <ol>
        {items.map((x, i) => (
          <li key={x.k} className={`${x.done ? "is-done" : ""} ${next?.k === x.k ? "is-next" : ""}`}>
            <span className="bf-setup-n">{x.done ? <Ico d={I.check} s={14} /> : i + 1}</span>
            <span className="bf-setup-t"><b>{x.t}{x.opt && <em>optional</em>}</b><small>{x.s}</small></span>
            {x.done ? <span className="bf-setup-ok">Done</span> : x.act}
          </li>
        ))}
      </ol>
    </section>
  );
}

const fitsClient = (f: BillFlow, cid: string) => (f.audience.mode === "all" ? true : f.audience.mode === "only" ? f.audience.client_ids.includes(cid) : !f.audience.client_ids.includes(cid));

/** The four figures over the list: what's on, who's covered, what went out and what failed (last 30 days). */
function Kpis({ flows, sends, clients }: { flows: BillFlow[]; sends: FlowSend[]; clients: BClient[] }) {
  const live = flows.filter((f) => f.status === "active");
  const main = live.filter((f) => f.trigger === "billing_day" || f.trigger === "issued");
  const covered = clients.filter((c) => main.some((f) => fitsClient(f, c.id))).length;
  const since = Date.now() - 30 * 864e5;
  const recent = sends.filter((x) => +new Date(x.created_at) >= since);
  const sent = recent.filter((x) => x.status === "sent").length;
  const failed = recent.length - sent;
  const pct = clients.length ? Math.round((covered / clients.length) * 100) : 0;
  return (
    <section className="bfk">
      <div><small>Active workflows</small><b>{live.length}<em>{`of ${flows.length}`}</em></b><span className="bfk-sub">{live.length === flows.length ? "All switched on" : `${flows.length - live.length} paused or draft`}</span></div>
      <div><small>Clients covered</small><b>{covered}<em>{`of ${clients.length}`}</em></b><span className="bfk-bar"><i style={{ width: `${pct}%` }} /></span></div>
      <div><small>Sent · 30 days</small><b>{sent}</b><span className="bfk-sub">invoices and reminders</span></div>
      <div className={failed ? "is-warn" : ""}><small>Failed · 30 days</small><b>{failed}</b><span className="bfk-sub">{failed ? "Retried on the next run" : "Everything delivered"}</span></div>
    </section>
  );
}

const SEARCH_IC = "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.3-4.3";
const ROUTE_IC = "M6 3v12M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9";
/** Which workflow takes each client's invoices (the first that fits, by step). */
function Routing({ flows, clients, invoices, entOf, defEnt, boxes, siteOf }: {
  flows: BillFlow[]; clients: BClient[]; invoices: Invoice[] | null; entOf: Map<string, Entity>; defEnt: Entity | null; boxes: MailAcct[];
  siteOf: (id: string | null, email?: string | null) => string;
}) {
  const [all, setAll] = useState(false);
  const [q, setQ] = useState("");
  // folded by default, remembered: it's a reference, not something to see every time
  const [unfold, setUnfold] = useState(() => { try { return localStorage.getItem("bf.route.open") === "1"; } catch { return false; } });
  const toggle = () => setUnfold((v) => { try { localStorage.setItem("bf.route.open", v ? "0" : "1"); } catch { /* private mode */ } return !v; });
  const live = flows.filter((f) => f.status !== "paused");
  const fitsC = (f: BillFlow, cid: string) => (f.audience.mode === "all" ? true : f.audience.mode === "only" ? f.audience.client_ids.includes(cid) : !f.audience.client_ids.includes(cid));
  const billed = useMemo(() => new Set((invoices ?? []).map((i) => i.client_id).filter(Boolean) as string[]), [invoices]);
  const rows = useMemo(() => clients
    .filter((c) => (all || billed.has(c.id)) && (!q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => {
      const main = live.find((f) => (f.trigger === "billing_day" || f.trigger === "issued") && fitsC(f, c.id)) ?? null;
      const rem = live.filter((f) => (f.trigger === "before_due" || f.trigger === "overdue") && fitsC(f, c.id));
      // reminders: one per step (first wins)
      const seen = new Set<string>();
      const reminders = rem.filter((f) => { const k = `${f.trigger}:${f.trigger_days}`; if (seen.has(k)) return false; seen.add(k); return true; });
      return { c, main, reminders };
    }), [clients, all, billed, q, live]); // eslint-disable-line react-hooks/exhaustive-deps
  const none = rows.filter((r) => !r.main).length;
  return (
    <section className={`bf-card bf-route ${unfold ? "is-open" : "is-folded"}`}>
      <header className="bf-card-h bf-route-h" onClick={(e) => { if (!(e.target as HTMLElement).closest("input, .bf-mini-seg, .bf-q")) toggle(); }}>
        <span className="bf-route-ic"><Ico d={ROUTE_IC} s={17} /></span>
        <div className="bf-fold-t">
          <b>Who gets what</b>
          <small>{unfold ? "Which workflow sends each client's invoices, and its reminders" : "Open it to see which workflow sends each client's invoices"}</small>
        </div>
        <span className={`bf-route-st ${none ? "is-warn" : ""}`}>
          <Ico d={none ? I.alert : I.check} s={13} />
          {none ? `${none} not covered` : "All covered"}
        </span>
        <span className="bf-route-n">{`${rows.length} client${rows.length === 1 ? "" : "s"}`}</span>
        <span className="bf-sp" />
        {unfold && <>
        <label className="bf-q bf-route-q"><Ico d={SEARCH_IC} s={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a client…" /></label>
        <div className="bf-mini-seg">
          <button className={!all ? "is-on" : ""} onClick={() => setAll(false)}>Invoiced</button>
          <button className={all ? "is-on" : ""} onClick={() => setAll(true)}>All clients</button>
        </div>
        </>}
        <button className="bf-fold" onClick={(e) => { e.stopPropagation(); toggle(); }} aria-expanded={unfold} aria-label={unfold ? "Fold" : "Unfold"}><Ico d={I.down} s={15} /></button>
      </header>
      {unfold && none > 0 && <p className="bf-route-warn"><Ico d={I.alert} s={13} /><span><em className="is-warn">{`${none} client${none === 1 ? "" : "s"}`}</em>{" not covered by a workflow — their invoices stay for you to send."}</span></p>}
      <div className="bf-fold-w" inert={!unfold}><div>
      <div className="bf-route-head"><span>Client</span><span>Invoice goes out with</span><span>Issued by</span><span>From</span><span>Reminders</span></div>
      <div className="bf-route-body">
        {rows.length === 0 && <p className="bf-none">No clients to show.</p>}
        {rows.slice(0, 200).map(({ c, main, reminders }) => {
          const ent = main ? ((main.entity_id && entOf.get(main.entity_id)) || defEnt) : null;
          const box = main ? boxes.find((b) => b.id === main.sender_account) : null;
          return (
            <div key={c.id} className={`bf-route-row ${main ? "" : "is-none"}`}>
              <span className="bf-route-c"><ClientLogo name={c.name} website={siteOf(c.id, c.email)} size={28} /><span><b>{c.name}</b><small>{c.email || <em className="is-warn">no billing e-mail</em>}</small></span></span>
              <span className="bfr-wf">{main ? <><span className={`bfw-tic is-${main.trigger}`}><Ico d={TRIG_ICON[main.trigger]} s={11} /></span><span><b>{main.name || "Untitled"}</b><small>{`${triggerText(main)}${main.status === "draft" ? " · draft" : ""}`}</small></span></> : <i className="bfr-manual">Sent by hand</i>}</span>
              <span className="bf-ent">{ent ? <><EntMark e={ent} />{ent.name || ent.legal_name}</> : "—"}</span>
              <span className="bf-ell">{box?.email ?? "—"}</span>
              <span className="bf-rems">{reminders.length ? reminders.map((f) => <i key={f.id} className={`is-${f.trigger}`} title={f.name}>{f.trigger === "before_due" ? `−${f.trigger_days}d` : `+${f.trigger_days}d`}</i>) : <em>—</em>}</span>
            </div>
          );
        })}
      </div>
      </div></div>
    </section>
  );
}

function Activity({ sends, flows, invoices }: { sends: FlowSend[]; flows: BillFlow[]; invoices: Invoice[] | null }) {
  const inv = useMemo(() => new Map((invoices ?? []).map((i) => [i.id, i])), [invoices]);
  if (!sends.length) return null;
  const stepTxt = (s: string) => (s === "invoice" ? "Invoice" : s.startsWith("before_due") ? `Reminder · ${s.split(":")[1]}d before` : `Overdue · +${s.split(":")[1]}d`);
  return (
    <section className="bf-card bf-act">
      <header className="bf-card-h"><div><b>Latest e-mails</b><small>What the workflows sent (and what failed — it's tried again on the next run, up to three times).</small></div></header>
      {sends.slice(0, 14).map((s) => {
        const i = inv.get(s.invoice_id);
        return (
          <div key={s.id} className={`bf-act-row is-${s.status}`}>
            <span className="bf-act-ico"><Ico d={s.status === "sent" ? I.check : I.x} s={13} /></span>
            <b>{i?.number ?? "Invoice"}</b>
            <span>{stepTxt(s.step)} · {flows.find((f) => f.id === s.flow_id)?.name ?? "—"}</span>
            <span className="bf-ell">{s.status === "sent" ? `to ${s.to_address ?? "—"}` : s.error}</span>
            <small>{i ? money(i.amount) : ""}</small>
            <small>{ago(s.created_at)}</small>
          </div>
        );
      })}
    </section>
  );
}

/* ============================ the workflow editor ============================ */
/* ============================ blueprints ============================ */
/* ============================ Improve with AI (BASE 2026-11-30) ============================
   What to change + optional pictures / a PDF of their own invoice → two proposals from Claude
   (ai-gateway "blueprint_improve", Haiku: cheap): one close to what they set up, one fresh.
   Each drawn as the real PDF; "Use this one" puts it in the editor (nothing is saved until Save). */
export interface AiBp {
  name: string; why: string; layout: PdfDesign["layout"]; accent: string; font: PdfDesign["font"]; lang: "en" | "es"; title: string;
  dark?: string; accent2?: string; band_fill?: PdfDesign["band_fill"]; summary?: PdfDesign["summary"]; table_head?: PdfDesign["table_head"];
  total_style?: PdfDesign["total_style"]; decor?: PdfDesign["decor"]; pay_style?: PdfDesign["pay_style"];
  show_logo: boolean; show_due: boolean; show_contact: boolean; notes: string; pay_text: string; footer: string;
  email_subject: string; mail_style: "plain" | "styled"; mail_summary: boolean; mail_text: string;
  /** Pictures: "keep" | "none" | a library banner's key | "img1".."img3" (an attachment); the logo: "keep" | "company" | "imgN". */
  banner?: string; banner_h?: number; logo?: string;
}
/** A proposal's look and texts as blueprint settings (pictures apart). */
const designOfAi = (p: AiBp): Partial<PdfDesign> => ({
  layout: p.layout, accent: p.accent, font: p.font, lang: p.lang, title: p.title, show_logo: p.show_logo, show_due: p.show_due, show_contact: p.show_contact,
  notes: p.notes, pay_text: p.pay_text, footer: p.footer,
  dark: p.dark || undefined, accent2: p.accent2 || undefined, band_fill: p.band_fill, summary: p.summary, table_head: p.table_head, total_style: p.total_style, decor: p.decor, pay_style: p.pay_style,
});
type UseKey = "layout" | "colours" | "font" | "lang" | "texts" | "mail";
type Pics = Pick<PdfDesign, "header_image" | "header_h" | "header_tone" | "header_key" | "logo_image">;
type AiIn = AiFile & { raw: File };
/** The pictures a proposal asks for, made ready for the blueprint (an attachment as the banner or the logo). */
async function picsOf(p: AiBp, cur: PdfDesign, files: AiIn[]): Promise<Pics> {
  const out: Pics = { header_image: cur.header_image, header_h: cur.header_h, header_tone: cur.header_tone, header_key: cur.header_key, logo_image: cur.logo_image };
  // an attachment may go on the invoice only when it's a picture (a page of their invoice never is)
  const att = (k?: string) => { const m = /^img([1-3])$/.exec(k ?? ""); const f = m ? files[Number(m[1]) - 1] ?? null : null; return f && f.kind !== "document" ? f : null; };
  try {
    const b = p.banner ?? "keep";
    if (b === "none") Object.assign(out, { header_image: undefined, header_key: undefined, header_tone: undefined });
    else if (att(b)) { const f = att(b)!; const r = await bannerFromFile(`data:${f.type};base64,${f.data}`); Object.assign(out, { header_image: r.data, header_tone: r.tone, header_key: "custom" }); }
    else if (b !== "keep") { const r = bannerOf(b); if (r) Object.assign(out, { header_image: r.data, header_tone: r.tone, header_key: b }); }
    if (out.header_image && p.banner_h) out.header_h = Math.max(80, Math.min(200, Math.round(p.banner_h)));
    if (out.header_image && !out.header_h) out.header_h = BANNER_H.medium;
    const l = p.logo ?? "keep";
    if (l === "company") out.logo_image = undefined;
    else if (att(l)) { const f = att(l)!; out.logo_image = /^image\/(png|jpeg|webp)$/.test(f.raw.type) ? await logoFromFile(f.raw) : `data:${f.type};base64,${f.data}`; }
  } catch { /* a picture that can't be read: the rest still works */ }
  return out;
}
const AI_HINTS: Record<"en" | "es", string[]> = {
  es: ["Más moderna y limpia", "Más formal", "Explica las horas y los días trabajados", "Explica los productos enviados", "Como mi factura adjunta", "Un correo más cercano"],
  en: ["More modern and clean", "More formal", "Explain the hours and days worked", "Explain the products shipped", "Like my attached invoice", "A warmer e-mail"],
};
/** The e-mail as the client reads it: sample values, styled card or plain text. */
function mailDoc(p: { mail_text: string; mail_style: string; mail_summary: boolean }, d: PdfDesign, lang: "en" | "es", sv: Record<string, string>) {
  const text = (p.mail_text || "").trim() || DEFAULT_MAIL[lang].body;
  const styled = p.mail_style === "styled";
  const raw = styled ? styledMailHtml(text, { ...mailLook(d), lang, summary: p.mail_summary !== false })
    : text.split(/\n{2,}/).map((x) => `<p style="margin:0 0 14px">${x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</p>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1b1f1b}${styled ? "" : "body{padding:22px 24px}"}</style></head><body>${fillSample(raw, sv, true)}</body></html>`;
}
/** An e-mail as a mail app shows it: from, to, subject, then the message. */
function MailCard({ subject, html, from, to, styled }: { subject: string; html: string; from: string; to: string; styled: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const fit = () => { const f = ref.current; const h = f?.contentDocument?.body?.scrollHeight; if (f && h) f.style.height = `${h + 2}px`; };
  return (
    <div className="bpai-mailcard">
      <div className="bpai-mailhead">
        <span><small>From</small><b>{from}</b></span>
        <span><small>To</small><b>{to}</b></span>
        <span className="is-subj"><small>Subject</small><b>{subject}</b></span>
      </div>
      <iframe ref={ref} className={styled ? "is-styled" : ""} title="E-mail" srcDoc={html} sandbox="allow-same-origin" onLoad={fit} />
    </div>
  );
}

/** What a proposal is, as chips. */
function AiFacts({ p, pics }: { p: AiBp; pics: Pics | null }) {
  const lay = p.layout === "band" ? "Colour band" : p.layout === "minimal" ? "Minimal" : "Classic";
  return (
    <ul className="bpai-facts">
      <li><i className="bpai-sw" style={{ background: p.accent }} />{p.accent.toUpperCase()}</li>
      {p.accent2 && <li><i className="bpai-sw" style={{ background: p.accent2 }} />{p.accent2.toUpperCase()}</li>}
      <li>{lay}</li><li>{FONT_NAME[p.font] ?? "Sans"}</li><li>{p.lang === "es" ? "Spanish" : "English"}</li><li>{p.mail_style === "styled" ? "Styled e-mail" : "Plain e-mail"}</li>
      {pics?.header_image && <li><i className="bpai-sw is-pic" style={{ backgroundImage: `url("${picSrc(pics.header_image)}")` }} />{BANNERS.find((x) => x.key === pics.header_key)?.label ?? "Your picture"}</li>}
      {pics?.logo_image && <li><i className="bpai-sw is-pic is-logo" style={{ backgroundImage: `url("${pics.logo_image}")` }} />Your logo</li>}
    </ul>
  );
}
const KIND_BADGE = (kind: "faithful" | "fresh") => (kind === "faithful" ? <><Ico d={I.check} s={12} />Close to yours</> : <><Ico d={I.spark} s={12} />A fresh take</>);

/** A proposal's e-mail and its sample values. */
function useAiMail(p: AiBp, pics: Pics | null, ent: Entity | null) {
  const design: PdfDesign = useMemo(() => ({ ...DESIGN_DEFAULT, ...designOfAi(p), ...(pics ?? {}) }), [p, pics]);
  const sv = useMemo(() => sampleVars(p.lang, ent), [p.lang, ent]);
  const html = useMemo(() => mailDoc(p, design, p.lang, sv), [p, design, sv]);
  return { design, html, subject: fillSample(p.email_subject || DEFAULT_MAIL[p.lang].subject, sv, false), from: sv.issuer || "Your company", to: [sv.first_name, sv.client].filter(Boolean).join(" · ") };
}

/** A proposal's PDF, asked once per design (React's double effects and a card re-rendering don't ask the function again). */
const AI_PDF = new Map<string, Promise<Uint8Array | null>>();
function aiPdf(design: PdfDesign, ent: Entity | null): Promise<Uint8Array | null> {
  const key = JSON.stringify([design, ent?.id ?? null]);
  let p = AI_PDF.get(key);
  if (!p) {
    p = pdfOf({ design, entity: ent ?? undefined }).then((r) => { if ("error" in r) { AI_PDF.delete(key); return null; } URL.revokeObjectURL(r.url); return r.bytes; });
    AI_PDF.set(key, p);
    if (AI_PDF.size > 16) AI_PDF.delete(AI_PDF.keys().next().value!);
  }
  return p;
}

function AiProposal({ p, pics, kind, ent, onUse, onPdf, onBig }: {
  p: AiBp; pics: Pics | null; kind: "faithful" | "fresh"; ent: Entity | null; onUse: () => void; onPdf: (b: Uint8Array) => void; onBig: () => void;
}) {
  const [pdf, setPdf] = useState<Uint8Array | null>(null);
  const [bad, setBad] = useState(false);
  const [view, setView] = useState<"pdf" | "mail">("pdf");
  const m = useAiMail(p, pics, ent);
  useEffect(() => {
    let alive = true;
    if (!pics) return;
    void aiPdf(m.design, ent).then((bts) => { if (!alive) return; if (!bts) setBad(true); else { setPdf(bts); onPdf(bts); } });
    return () => { alive = false; };
  }, [m.design, pics, ent]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <article className={`bpai-card is-${kind}`}>
      <header>
        <span className="bpai-badge">{KIND_BADGE(kind)}</span>
        <h4>{p.name || (kind === "faithful" ? "Your blueprint, improved" : "A new direction")}</h4>
        <p>{p.why}</p>
      </header>
      <div className="bpai-view">
        <span className="bpai-tabs">
          <button className={view === "pdf" ? "is-on" : ""} onClick={() => setView("pdf")}><Ico d={I.doc} s={13} />Invoice</button>
          <button className={view === "mail" ? "is-on" : ""} onClick={() => setView("mail")}><Ico d={I.mail} s={13} />E-mail</button>
        </span>
        <button className="bpai-big" onClick={onBig}><Ico d={I.eye} s={13} />Both, large</button>
      </div>
      {view === "pdf" ? (
        <div className="bpai-pdf" onClick={onBig} role="button" tabIndex={0} title="See it large">
          {bad ? <p className="bpai-pdf-err">The preview couldn't be drawn.</p> : <PdfPaper bytes={pdf} busy={!pdf} />}
        </div>
      ) : (
        <div className="bpai-pdf is-mail"><MailCard subject={m.subject} html={m.html} from={m.from} to={m.to} styled={p.mail_style === "styled"} /></div>
      )}
      <AiFacts p={p} pics={pics} />
      <button className="bf-btn is-primary bpai-use" onClick={onUse} disabled={!pics}><Ico d={I.check} s={14} />Use this one</button>
    </article>
  );
}

/** BASE 2026-11-30 · both proposals large: the PDF page whole beside its e-mail, switch with the tabs or ← →. */
function AiViewer({ res, pics, pdfs, which, setWhich, ent, onUse, onClose }: {
  res: { faithful: AiBp; fresh: AiBp }; pics: { faithful: Pics; fresh: Pics } | null; pdfs: Partial<Record<"faithful" | "fresh", Uint8Array>>;
  which: "faithful" | "fresh"; setWhich: (k: "faithful" | "fresh") => void; ent: Entity | null; onUse: (k: "faithful" | "fresh") => void; onClose: () => void;
}) {
  const p = res[which], pc = pics?.[which] ?? null;
  const m = useAiMail(p, pc, ent);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setWhich(which === "faithful" ? "fresh" : "faithful"); }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [which, setWhich, onClose]);
  return createPortal(
    <div className="bf-back bpai-lb" onMouseDown={onClose}>
      <div className="bpai-v" onMouseDown={(e) => e.stopPropagation()}>
        <header className="bpai-v-h">
          <span className="bpai-v-sw">
            {(["faithful", "fresh"] as const).map((k) => (
              <button key={k} className={which === k ? "is-on" : ""} onClick={() => setWhich(k)}>
                <em>{KIND_BADGE(k)}</em><b>{res[k].name}</b>
              </button>
            ))}
          </span>
          <span className="bf-sp" />
          <button className="bpai-v-use" onClick={() => onUse(which)} disabled={!pc}><Ico d={I.check} s={15} />Use this one</button>
          <button className="bpai-v-x" onClick={onClose} aria-label="Close"><Ico d={I.x} s={18} /></button>
        </header>
        <div className="bpai-v-body" key={which}>
          <figure className="bpai-v-pdf">
            <figcaption><Ico d={I.doc} s={13} />The invoice · PDF</figcaption>
            <div className="bpai-v-paper"><PdfPaper bytes={pdfs[which] ?? null} busy={!pdfs[which]} /></div>
          </figure>
          <figure className="bpai-v-mail">
            <figcaption><Ico d={I.mail} s={13} />The e-mail that carries it</figcaption>
            <div className="bpai-v-mailbox"><MailCard subject={m.subject} html={m.html} from={m.from} to={m.to} styled={p.mail_style === "styled"} /></div>
          </figure>
        </div>
        <footer className="bpai-v-f">
          <p><Ico d={I.spark} s={13} />{p.why}</p>
          <AiFacts p={p} pics={pc} />
          <span className="bpai-v-keys"><kbd>←</kbd><kbd>→</kbd> switch · <kbd>Esc</kbd> close</span>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** BASE 2026-11-30 · while the AI works: their file being read, two invoices drawing themselves, the steps ticking by. */
function AiBusy({ files }: { files: AiIn[] }) {
  const [t, setT] = useState(0);
  useEffect(() => { const t0 = Date.now(); const id = window.setInterval(() => setT((Date.now() - t0) / 1000), 250); return () => window.clearInterval(id); }, []);
  const src = files.find((f) => f.kind === "document") ?? files[0];
  const steps = [
    files.length ? (files.some((f) => f.kind === "document") ? "Reading your invoice" : "Looking at your pictures") : "Reading your blueprint",
    "Choosing layout, colours and type",
    "Writing the texts with your variables",
    "Designing the e-mail",
    "Putting both proposals together",
  ];
  const at = [0, 5, 11, 18, 25];
  const cur = at.reduce((a, x, i) => (t >= x ? i : a), 0);
  const pct = Math.min(94, (1 - Math.exp(-t / 16)) * 100);
  return (
    <div className="bpai-busy2">
      <div className="bpai-scene">
        <div className="bpai-src">
          {src ? <img src={src.preview} alt="" /> : <span className="bpai-src-orb"><Ico d={I.spark} s={30} /></span>}
          <i className="bpai-beam" />
          <span className="bpai-src-l">{src ? (src.kind === "document" ? "Your invoice" : "Your picture") : "Your blueprint"}</span>
        </div>
        <div className="bpai-stream" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <i key={i} style={{ animationDelay: `${i * 0.32}s` }} />)}<span className="bpai-core"><Ico d={I.spark} s={18} /></span></div>
        <div className="bpai-pages">
          {(["a", "b"] as const).map((k) => (
            <div key={k} className={`bpai-pg is-${k}`}>
              <span className="pg-head"><b /><u /></span>
              <span className="pg-parties"><s /><s /></span>
              <span className="pg-cards"><s /><s /><s /><s /></span>
              <span className="pg-rows"><s /><s /><s /></span>
              <span className="pg-total"><s /></span>
              <i className="pg-pen"><Ico d={I.spark} s={12} /></i>
            </div>
          ))}
        </div>
      </div>
      <div className="bpai-steps">
        <b>Designing two invoices and two e-mails…</b>
        <ol>
          {steps.map((x, i) => (
            <li key={x} className={i < cur ? "is-done" : i === cur ? "is-now" : ""}>
              <span>{i < cur ? <Ico d={I.check} s={12} /> : i === cur ? <i className="bpai-spin" /> : null}</span>{x}
            </li>
          ))}
        </ol>
        <div className="bpai-bar"><i style={{ width: `${pct}%` }} /></div>
        <small>{Math.floor(t)} s · usually 20–40 seconds</small>
      </div>
    </div>
  );
}

function AiImprove({ ent, current, onUse, onClose }: {
  ent: Entity | null; current: { design: PdfDesign; email_subject: string; mail_text: string }; onUse: (p: AiBp, pics: Pics) => void; onClose: () => void;
}) {
  const lang: "en" | "es" = current.design.lang === "en" ? "en" : "es";
  const [st, setSt] = useState<AiStatus | null>(null);
  const [ask, setAsk] = useState("");
  const [files, setFiles] = useState<AiIn[]>([]);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<{ observations: string; faithful: AiBp; fresh: AiBp } | null>(null);
  const [pics, setPics] = useState<{ faithful: Pics; fresh: Pics } | null>(null);
  const [pdfs, setPdfs] = useState<Partial<Record<"faithful" | "fresh", Uint8Array>>>({});
  const [big, setBig] = useState<"faithful" | "fresh" | null>(null);
  const [drag, setDrag] = useState(false);
  // what of their blueprint it takes into account (each can be switched off; all off = only the request and their files)
  const [use, setUse] = useState<Record<UseKey, boolean>>({ layout: true, colours: true, font: true, lang: true, texts: true, mail: true });
  const anyUse = Object.values(use).some(Boolean);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { void aiStatus().then(setSt); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".bpai-lb")) { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [onClose]);
  const add = async (list: FileList | File[]) => {
    setFileErr(null);
    let n = files.length;
    for (const f of Array.from(list)) {
      if (n >= 3) { setFileErr("Three files at most."); break; }
      n++;
      try { const a = await aiFileOf(f); setFiles((xs) => (xs.length >= 3 ? xs : [...xs, { ...a, raw: f }])); } catch (e) { setFileErr(String((e as Error).message)); }
    }
  };
  const allowed = !!st?.allowance?.allowed && st.has_key;
  const run = async () => {
    setBusy(true); setErr(null); setRes(null); setPics(null); setPdfs({}); setBig(null);
    // the pictures travel as names, not as data (the attachments go once, below); only what they left switched on
    const cd = current.design;
    const pickD: Record<string, unknown> = {};
    const put = (on: boolean, keys: (keyof PdfDesign)[]) => { if (on) keys.forEach((k) => { if (cd[k] !== undefined) pickD[k] = cd[k]; }); };
    put(use.layout, ["layout", "band_fill", "summary", "table_head", "total_style", "decor", "pay_style", "header_h"]);
    put(use.colours, ["accent", "dark", "accent2"]);
    put(use.font, ["font"]);
    put(use.lang, ["lang"]);
    put(use.texts, ["title", "notes", "pay_text", "footer", "show_logo", "show_due", "show_contact"]);
    put(use.mail, ["mail_style", "mail_summary"]);
    if (use.layout) { pickD.banner = cd.header_image ? cd.header_key || "custom" : "none"; pickD.logo = cd.logo_image ? "own" : "company"; }
    const ignored = (Object.keys(use) as UseKey[]).filter((k) => !use[k]);
    const r = await aiCall<{ observations: string; faithful: AiBp; fresh: AiBp }>("blueprint_improve", {
      current: { design: pickD, email_subject: use.mail ? current.email_subject : "", mail_text: use.mail ? current.mail_text : "" }, ignored,
      company: ent ? { name: ent.name, legal_name: ent.legal_name, website: ent.website } : null,
      instructions: ask, files: files.map((f) => ({ name: f.name, type: f.type, data: f.data, kind: f.kind, w: f.w, h: f.h })),
    });
    if ("error" in r) { setBusy(false); setErr(r.code === "ai_limit" || r.code === "ai_off" ? "AI isn't available right now." : r.error); void aiStatus().then(setSt); return; }
    // "keep" keeps their pictures only when the layout was taken into account
    const base = use.layout ? current.design : { ...current.design, header_image: undefined, header_key: undefined, header_tone: undefined, logo_image: undefined };
    const [pf, pr] = await Promise.all([picsOf(r.faithful, base, files), picsOf(r.fresh, base, files)]);
    setBusy(false);
    setRes(r); setPics({ faithful: pf, fresh: pr });
  };
  const cd = current.design;
  const chips: [UseKey, string][] = [
    ["layout", `Layout: ${cd.layout === "band" ? "Colour band" : cd.layout === "minimal" ? "Minimal" : "Classic"}${cd.header_image ? " + picture" : ""}`],
    ["colours", `Colour ${cd.accent.toUpperCase()}`], ["font", FONT_NAME[cd.font] ?? "Sans"], ["lang", lang === "es" ? "Spanish" : "English"],
    ["texts", cd.notes || cd.footer || cd.pay_text ? "Your texts" : "Standard texts"], ["mail", cd.mail_style === "styled" ? "Styled e-mail" : "Plain e-mail"],
  ];
  return createPortal(
    <div className="bf-back bpai-back" onMouseDown={onClose}>
      <div className={`bpai ${res ? "has-res" : ""}`} role="dialog" aria-modal="true" aria-label="Improve with AI" onMouseDown={(e) => e.stopPropagation()}
        onDragOver={(e) => { if (!res && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } }}
        onDrop={(e) => { if (res || !e.dataTransfer.files.length) return; e.preventDefault(); setDrag(false); void add(e.dataTransfer.files); }}>
        <header className="bpai-h">
          <span className="bpai-ico"><Ico d={I.spark} s={22} /></span>
          <div className="bpai-h-t"><small>Invoice blueprint</small><h3>Improve with AI</h3><p>Say what you want, add an invoice of yours, your logo or brand pictures — it designs two blueprints from them.</p></div>
          <span className="bf-sp" />
          <button className="bf-x" onClick={onClose} aria-label="Close"><Ico d={I.x} s={18} /></button>
        </header>

        {!res && !busy && (
          <div className="bpai-ask">
            <section className="bpai-col">
              <label className="bf-f"><span>What should it change? <em>optional</em></span>
                <textarea rows={5} value={ask} onChange={(e) => setAsk(e.target.value)} placeholder={lang === "es" ? "Ej.: más moderna, que explique las horas por servicio y un pie legal correcto para una S.L." : "e.g. more modern, explain the hours by service, a proper legal footer"} autoFocus />
              </label>
              <div className="bf-quick">{AI_HINTS[lang].map((h) => <button key={h} onClick={() => setAsk((x) => (x.trim() ? `${x.trim()}. ${h}` : h))}><Ico d={I.plus} s={12} />{h}</button>)}</div>
              <div className={`bpai-uses ${anyUse ? "" : "is-off"}`}>
                <div className="bpai-uses-h">
                  <small>From your current blueprint it takes</small>
                  <button className={`bf-sw ${anyUse ? "is-on" : ""}`} role="switch" aria-checked={anyUse} onClick={() => { const v = !anyUse; setUse({ layout: v, colours: v, font: v, lang: v, texts: v, mail: v }); }}><i /></button>
                </div>
                <div className="bpai-uses-c">
                  {chips.map(([k, t]) => <button key={k} className={use[k] ? "is-on" : ""} onClick={() => setUse((u) => ({ ...u, [k]: !u[k] }))}>{use[k] ? <Ico d={I.check} s={11} /> : <Ico d={I.x} s={11} />}{t}</button>)}
                </div>
                <p>{anyUse ? "Tap one to leave it out." : files.some((f) => f.kind === "document") ? "Nothing — it copies your attached invoice and puts the variables where they go." : "Nothing — it starts from your request and your files."}</p>
              </div>
            </section>
            <section className="bpai-col">
              <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,application/pdf" multiple hidden onChange={(e) => { if (e.target.files) void add(e.target.files); e.target.value = ""; }} />
              {/* empty: the drop zone fills the column; with files: they fill it (the whole pop-up still takes a drop) */}
              {files.length === 0 ? (
                <div className={`bpai-drop ${drag ? "is-drag" : ""}`} onClick={() => input.current?.click()}
                  onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
                  onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setDrag(false); void add(e.dataTransfer.files); }}>
                  <Ico d={I.upload} s={20} />
                  <b>Add an invoice of yours, your logo or brand pictures</b>
                  <small>PNG, JPG or PDF · up to 3 · a logo or a photo can go on the invoice itself</small>
                </div>
              ) : (
                <div className={`bpai-files is-big n-${files.length} ${drag ? "is-drag" : ""}`}
                  onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
                  onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setDrag(false); void add(e.dataTransfer.files); }}>
                  {files.map((f, i) => (
                    <figure key={i}>
                      <span className="bpai-pic"><img src={f.preview} alt="" /></span>
                      <em className={`bpai-kind is-${f.kind}`}>{f.kind === "document" ? "Your invoice · its style" : "Picture · can go on it"}</em>
                      <figcaption>{f.name}</figcaption>
                      <button onClick={() => setFiles((xs) => xs.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}><Ico d={I.x} s={12} /></button>
                    </figure>
                  ))}
                </div>
              )}
              {fileErr && <p className="bpai-err">{fileErr}</p>}
              {files.length > 0 && files.length < 3 && <button className="bf-link bpai-more" onClick={() => input.current?.click()}><Ico d={I.plus} s={13} />Add your logo or a photo too</button>}
            </section>
          </div>
        )}

        {busy && <AiBusy files={files} />}

        {res && !busy && (
          <div className="bpai-res">
            {res.observations && <p className="bpai-obs"><Ico d={I.eye} s={14} />{res.observations}</p>}
            <div className="bpai-two">
              {(["faithful", "fresh"] as const).map((k) => (
                <AiProposal key={k} p={res[k]} pics={pics?.[k] ?? null} kind={k} ent={ent} onUse={() => pics && onUse(res[k], pics[k])}
                  onPdf={(bts) => setPdfs((x) => ({ ...x, [k]: bts }))} onBig={() => setBig(k)} />
              ))}
            </div>
            {big && <AiViewer res={res} pics={pics} pdfs={pdfs} which={big} setWhich={setBig} ent={ent} onClose={() => setBig(null)} onUse={(k) => { if (pics) { setBig(null); onUse(res[k], pics[k]); } }} />}
          </div>
        )}

        <footer className="bpai-f">
          {err && <span className="bf-msg is-err">{err}</span>}
          {st && !allowed && !err && <span className="bpai-why"><Ico d={I.alert} s={14} />{!st.has_key || st.allowance?.reason === "limit" ? "AI isn't available right now." : aiWhyNot(st.allowance)}</span>}
          <span className="bf-sp" />
          {res ? <>
            <button className="bf-btn" onClick={() => setRes(null)}><Ico d={I.left} s={14} />Change the request</button>
            <button className="bf-btn" onClick={() => void run()} disabled={busy || !allowed}><Ico d={I.spark} s={14} />Two more</button>
          </> : (
            <button className="bf-btn is-primary bpai-go" onClick={() => void run()} disabled={busy || !allowed}><Ico d={I.spark} s={15} />{busy ? "Designing…" : "Make two proposals"}</button>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** A segmented choice. */
function Seg<T extends string>({ v, set, opts }: { v: T; set: (v: T) => void; opts: [T, string][] }) {
  return <span className="bf-mini-seg">{opts.map(([k, t]) => <button key={k} className={v === k ? "is-on" : ""} onClick={() => set(k)}>{t}</button>)}</span>;
}
/** One of the blueprint's colours: swatches, any colour, and "Auto" / "None" when it may be unset. */
function ColorRow({ label, hint, value, set, list, auto, none }: { label: string; hint: string; value: string; set: (c: string | null) => void; list: string[]; auto?: string; none?: boolean }) {
  const v = (value || "").toLowerCase();
  return (
    <div className="bp-color">
      <span className="bp-color-t"><b>{label}</b><small>{hint}</small></span>
      <span className="bf-swatches">
        {auto !== undefined && <button className={`bp-sw-auto ${!v ? "is-on" : ""}`} style={{ background: auto }} onClick={() => set(null)} title="Auto: a deep shade of the main colour">A</button>}
        {none && <button className={`bp-sw-none ${!v ? "is-on" : ""}`} onClick={() => set(null)} title="None" aria-label="None" />}
        {list.map((c) => <button key={c} className={v === c ? "is-on" : ""} style={{ background: c }} onClick={() => set(c)} aria-label={c} />)}
        <label className={`bf-swatch-in ${v && !list.includes(v) ? "is-on" : ""}`} title="Another colour"><input type="color" value={/^#[0-9a-f]{6}$/i.test(v) ? v : auto ?? "#0a6f4d"} onChange={(e) => set(e.target.value)} aria-label="Another colour" /></label>
      </span>
      <code className="bf-hex">{(v || (auto ? "auto" : "none")).toUpperCase()}</code>
    </div>
  );
}

/* BASE 2026-11-30: the blueprint editor, redone — the whole screen: the steps on the left, the form in the middle (with the
   variables to insert and ready-made sentences), and what the client gets on the right, always (the real PDF, or the e-mail
   with a sample invoice's values). The e-mail can be plain text or a styled, branded card. */
type Part = "layout" | "look" | "texts" | "email";
/** BASE 2026-11-30 · ready-made page structures (layout + the finer look); colours, typeface and pictures stay as they are. */
type Struct = Pick<PdfDesign, "layout" | "band_fill" | "summary" | "table_head" | "total_style" | "decor">;
const STYLES: { k: string; t: string; s: string; v: Struct }[] = [
  { k: "classic", t: "Classic", s: "Logo and details on top, a coloured rule at the foot", v: { layout: "classic", summary: "auto", table_head: "auto", total_style: "text", decor: "none" } },
  { k: "band", t: "Colour band", s: "Your colour across the top, figures in a strip", v: { layout: "band", band_fill: "accent", summary: "auto", table_head: "auto", total_style: "text", decor: "none" } },
  { k: "bold", t: "Bold dark", s: "A deep header, figures in cards, the total in a pill", v: { layout: "band", band_fill: "dark", summary: "cards", table_head: "solid", total_style: "pill", decor: "circle" } },
  { k: "cards", t: "Cards", s: "A clean top and the key figures in cards", v: { layout: "classic", summary: "cards", table_head: "tint", total_style: "pill", decor: "none" } },
  { k: "minimal", t: "Minimal", s: "Black on white, nothing else", v: { layout: "minimal", summary: "auto", table_head: "auto", total_style: "text", decor: "none" } },
  { k: "editorial", t: "Editorial", s: "Quiet type with a strip of figures", v: { layout: "minimal", summary: "strip", table_head: "line", total_style: "text", decor: "none" } },
];
const sameStruct = (d: PdfDesign, v: Struct) => d.layout === v.layout && (d.summary ?? "auto") === v.summary && (d.table_head ?? "auto") === v.table_head
  && (d.total_style ?? "text") === v.total_style && (d.decor ?? "none") === v.decor && (v.layout !== "band" || (d.band_fill ?? "accent") === v.band_fill);
const DEEPS = ["#0e1630", "#14201b", "#1f2937", "#2b1d3a", "#3b1f1a", "#0b3b2c"];
const HIGHLIGHTS = ["#c6f432", "#ffd23f", "#ff7a59", "#5eead4", "#f472b6", "#a78bfa"];
const FONT_NAME: Record<string, string> = { sans: "Sans", serif: "Serif", geometric: "Geometric" };
type FieldK = "title" | "notes" | "pay_text" | "footer" | "subject" | "body";
function VarPalette({ onPick, target, sample }: { onPick: (k: string) => void; target: string; sample: Record<string, string> }) {
  const [g, setG] = useState(VAR_GROUPS[0].k);
  const grp = VAR_GROUPS.find((x) => x.k === g) ?? VAR_GROUPS[0];
  return (
    <div className="bf-pal">
      <div className="bf-pal-h"><Ico d={I.spark} s={13} /><b>Insert a variable</b><small>into <em>{target}</em></small></div>
      <div className="bf-pal-tabs" role="tablist">
        {VAR_GROUPS.map((x) => <button key={x.k} role="tab" aria-selected={g === x.k} className={g === x.k ? "is-on" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => setG(x.k)}>{x.label}</button>)}
      </div>
      <div className="bf-pal-vars" key={g}>
        {grp.vars.map((v) => (
          <button key={v.key} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(v.key)} title={`${v.hint ? `${v.hint} — ` : ""}e.g. ${(sample[v.key] ?? "").replace(/\n/g, " / ")}`}>
            <b>{v.label}</b>
          </button>
        ))}
      </div>
    </div>
  );
}

/** BASE 2026-12-01: exported — the billing agent's setup opens it too. */
export function BlueprintEditor({ init, ent, usedBy, onClose, onSaved, onDeleted, toast }: {
  init: Partial<Blueprint>; ent: Entity | null; usedBy: number; onClose: () => void; onSaved: (b: Blueprint, def: boolean) => void | Promise<void>; onDeleted: () => void | Promise<void>; toast: (t: string) => void;
}) {
  const [b, setB] = useState<Partial<Blueprint>>(() => ({ ...init, design: { ...DESIGN_DEFAULT, ...(init.design ?? {}) } }));
  const [def, setDef] = useState(!!init.is_default);
  const [part, setPart] = useState<Part>("layout");
  const [pdf, setPdf] = useState<{ url: string; bytes: Uint8Array } | null>(null);
  const [pvErr, setPvErr] = useState<string | null>(null);
  const [pvBusy, setPvBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showVars, setShowVars] = useState(false);
  const d = b.design!;
  const setD = (p: Partial<PdfDesign>) => setB((x) => ({ ...x, design: { ...x.design!, ...p } }));
  const lang: "en" | "es" = d.lang === "en" ? "en" : "es";
  const styled = d.mail_style === "styled";
  // the message as written: when styled, email_body holds the HTML made from it
  const [mailText, setMailText] = useState<string>(() => (init.design?.mail_style === "styled" ? init.design?.mail_text ?? "" : init.email_body ?? ""));
  const sample = useMemo(() => sampleVars(lang, ent), [lang, ent]);
  const refs = { title: useRef<PillHandle>(null), notes: useRef<PillHandle>(null), pay_text: useRef<PillHandle>(null), footer: useRef<PillHandle>(null), subject: useRef<PillHandle>(null), body: useRef<PillHandle>(null) };
  const varLabel = (k: string) => { const l = MAIL_VARS.find((x) => x.key === k)?.label; return l ? tr(l) : k; };
  const [field, setField] = useState<FieldK>("notes");
  const FIELD_NAME: Record<FieldK, string> = { title: "the title", notes: "the note", pay_text: "how to pay", footer: "the footer", subject: "the subject", body: "the message" };

  // the live PDF: the same one the client gets (debounced); the last one stays up while the next is made
  const key = JSON.stringify({ ...d, mail_text: undefined, mail_style: undefined, mail_summary: undefined });
  useEffect(() => {
    let alive = true; setPvBusy(true);
    const t = window.setTimeout(async () => {
      const r = await pdfOf({ design: d, entity: ent ?? undefined });
      if (!alive) { if (!("error" in r)) URL.revokeObjectURL(r.url); return; }
      setPvBusy(false);
      if ("error" in r) { setPvErr(r.error); return; }
      setPvErr(null);
      setPdf((old) => { if (old) URL.revokeObjectURL(old.url); return { url: r.url, bytes: r.bytes }; });
    }, 550);
    return () => { alive = false; window.clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const pdfRef = useRef(pdf); pdfRef.current = pdf;
  useEffect(() => () => { if (pdfRef.current) URL.revokeObjectURL(pdfRef.current.url); }, []);

  const valueOf = (k: FieldK): string => k === "subject" ? b.email_subject || "" : k === "body" ? mailText : String(d[k] ?? "");
  /** A text field of this step, with its variables as pills. */
  const pf = (k: FieldK, placeholder: string, multiline = true, rows = 3) => (
    <PillField ref={refs[k]} value={valueOf(k)} onChange={(v) => write(k, v)} label={varLabel} placeholder={placeholder} multiline={multiline} rows={rows} onFocus={() => setField(k)} />
  );
  const write = (k: FieldK, v: string) => { if (k === "subject") setB((x) => ({ ...x, email_subject: v })); else if (k === "body") setMailText(v); else setD({ [k]: v } as Partial<PdfDesign>); };
  const insertAt = (k: FieldK, tag: string, whole = false, gap = "\n\n") => {
    const el = refs[k].current;
    const cur = valueOf(k);
    const s0 = whole ? cur.length : el?.selectionStart ?? cur.length, e0 = whole ? cur.length : el?.selectionEnd ?? cur.length;
    const sep = whole && cur.trim() ? gap : "";
    const next = cur.slice(0, s0) + sep + tag + cur.slice(e0);
    write(k, next);
    const at = s0 + sep.length + tag.length;
    window.setTimeout(() => { el?.setSelectionRange(at, at); el?.focus(); }, 0);
  };
  // where a variable goes: the last field used in this step (else its first one)
  const tgt: FieldK = part === "email" ? (field === "subject" || field === "body" ? field : "body") : field === "title" || field === "notes" || field === "pay_text" || field === "footer" ? field : "notes";
  const pick = (v: string) => insertAt(tgt, `{{${v}}}`);
  const quick = (k: FieldK, text: string, gap?: string) => insertAt(k, text, true, gap);

  const layoutName = (l: PdfDesign["layout"]) => (l === "band" ? "Colour band" : l === "minimal" ? "Minimal" : "Classic");
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const text = mailText.trim();
      const body = styled ? (text || DEFAULT_MAIL[lang].body ? styledMailHtml(text || DEFAULT_MAIL[lang].body, { ...mailLook(d), lang, summary: d.mail_summary !== false }) : "") : mailText;
      const design: PdfDesign = { ...d, mail_text: styled ? mailText : "" };
      const out = await saveBlueprint({ ...b, design, email_body: body, is_default: !!init.is_default, name: (b.name ?? "").trim() || `${layoutName(d.layout)} · ${lang === "es" ? "ES" : "EN"}` });
      await onSaved(out, def);
    } catch (e) { setErr(String((e as Error).message)); setBusy(false); }
  };
  const del = async () => {
    if (!b.id) { onClose(); return; }
    if (!window.confirm(`Delete the blueprint “${b.name}”?${usedBy ? ` ${usedBy} workflow${usedBy === 1 ? "" : "s"} use it — they'll use the default one.` : ""}`)) return;
    setBusy(true);
    try { await removeRow("base_billing_blueprints", b.id); toast("Blueprint deleted"); await onDeleted(); } catch (e) { setErr(String((e as Error).message)); setBusy(false); }
  };
  const download = () => { if (!pdf) return; const a = document.createElement("a"); a.href = pdf.url; a.download = `${b.name || "Blueprint"} (sample).pdf`; a.click(); };
  const Toggle = ({ on, set, label, sub }: { on: boolean; set: (v: boolean) => void; label: string; sub: string }) => (
    <button className={`bf-tg ${on ? "is-on" : ""}`} onClick={() => set(!on)} role="switch" aria-checked={on}>
      <span><b>{label}</b><small>{sub}</small></span><i />
    </button>
  );
  const from = ent ? (ent.name || ent.legal_name) : null;
  const PARTS: { k: Part; t: string; q: string; help: string; ic: string; sum: string }[] = [
    { k: "layout", t: "Layout", q: "How the page is arranged", help: "Start from a style, then fine-tune it — the preview on the right is the real PDF your clients get.", ic: I.layout, sum: STYLES.find((x) => sameStruct(d, x.v))?.t ?? `${layoutName(d.layout)} · custom` },
    { k: "look", t: "Look", q: "Pictures, colour, typeface and language", help: "A banner and your logo make it yours; the colour runs through the headings and the totals; the language sets every printed word.", ic: I.brush, sum: `${d.header_image ? `${BANNERS.find((x) => x.key === d.header_key)?.label ?? "Picture"} · ` : ""}${FONT_NAME[d.font] ?? "Sans"} · ${lang === "es" ? "Spanish" : "English"}` },
    { k: "texts", t: "Texts", q: "What the invoice says", help: "Explain what it's for: insert the hours by service and the days, or the products and when they arrived — filled in from the Calendar.", ic: I.text, sum: [d.notes && "Note", d.pay_text && "How to pay", d.footer && "Footer"].filter(Boolean).join(" · ") || "Standard" },
    { k: "email", t: "E-mail", q: "The e-mail that carries it", help: "Used when a workflow doesn't pick a Marketing template. Reminders before and after the due date bring their own short text.", ic: I.mail, sum: styled ? "Styled" : "Plain text" },
  ];
  const pi = PARTS.findIndex((x) => x.k === part);

  // the e-mail as the client reads it (sample values, or the variables as chips)
  const mailHtml = useMemo(() => {
    const text = mailText.trim() || DEFAULT_MAIL[lang].body;
    const raw = styled ? styledMailHtml(text, { ...mailLook(d), lang, summary: d.mail_summary !== false })
      : text.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</p>`).join("");
    const filled = showVars
      ? raw.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, k: string) => `<span style="display:inline-block;padding:0 7px;border-radius:999px;background:#e4f5ec;color:#0a6a4a;font-size:.86em;font-weight:700">${(MAIL_VARS.find((x) => x.key === k.toLowerCase())?.label ?? k)}</span>`)
      : fillSample(raw, sample, true);
    return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1b1f1b}${styled ? "" : "body{padding:22px 24px}"}</style></head><body>${filled}</body></html>`;
  }, [mailText, styled, d, lang, sample, showVars]);
  const subjectShown = showVars ? (b.email_subject || DEFAULT_MAIL[lang].subject) : fillSample(b.email_subject || DEFAULT_MAIL[lang].subject, sample, false);

  const steps: WStep[] = PARTS.map((x, i) => ({ key: x.k, label: x.t, icon: x.ic, q: x.q, hint: x.help, summary: x.sum, done: i < pi || !!b.id }));
  const [pvMode, setPvMode] = useState<"pdf" | "mail" | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  // pictures: a banner (library or their own) and a logo of the blueprint's own
  const bnIn = useRef<HTMLInputElement>(null), lgIn = useRef<HTMLInputElement>(null);
  const [picErr, setPicErr] = useState<string | null>(null);
  const pickBanner = (key: string) => {
    setPicErr(null);
    const r = bannerOf(key);
    if (!r) { setPicErr("That picture couldn't be loaded."); return; }
    setD({ header_image: r.data, header_tone: r.tone, header_key: key, header_h: d.header_h || BANNER_H.medium, accent: r.accent });
  };
  const ownBanner = async (f?: File) => {
    if (!f) return; setPicErr(null);
    try { const r = await bannerFromFile(f); setD({ header_image: r.data, header_tone: r.tone, header_key: "custom", header_h: d.header_h || BANNER_H.medium }); } catch (e) { setPicErr(String((e as Error).message)); }
  };
  const ownLogo = async (f?: File) => {
    if (!f) return; setPicErr(null);
    try { setD({ logo_image: await logoFromFile(f), show_logo: true }); } catch (e) { setPicErr(String((e as Error).message)); }
  };
  const logoShown = d.logo_image || ent?.logo_url || "";
  // drag a file from the desktop / downloads onto the logo or the banners (and never let the browser open it instead)
  const [dropOn, setDropOn] = useState<"logo" | "banner" | null>(null);
  useEffect(() => {
    const stop = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); };
    window.addEventListener("dragover", stop); window.addEventListener("drop", stop);
    return () => { window.removeEventListener("dragover", stop); window.removeEventListener("drop", stop); };
  }, []);
  const dropProps = (k: "logo" | "banner", take: (f?: File) => void) => ({
    onDragOver: (e: RDragEvent) => { if (!e.dataTransfer.types.includes("Files")) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setDropOn(k); },
    onDragLeave: (e: RDragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropOn(null); },
    onDrop: (e: RDragEvent) => { e.preventDefault(); setDropOn(null); const f = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith("image/")); if (f) take(f); else setPicErr("Drop a picture (PNG, JPG or WebP)."); },
  });
  // the closest of the three heights (a blueprint may have its own)
  const hKey = (Object.keys(BANNER_H) as (keyof typeof BANNER_H)[]).reduce((a, k) => (Math.abs(BANNER_H[k] - (d.header_h || BANNER_H.medium)) < Math.abs(BANNER_H[a] - (d.header_h || BANNER_H.medium)) ? k : a), "medium");
  const applyAi = (p: AiBp, pics: Pics) => {
    setB((x) => ({ ...x, name: (x.name ?? "").trim() || p.name, email_subject: p.email_subject,
      design: { ...x.design!, ...designOfAi(p), mail_style: p.mail_style, mail_summary: p.mail_summary, ...pics } }));
    setMailText(p.mail_text);
    setAiOpen(false);
    toast("Proposal in place — look it over and Save");
  };
  // the invoice: the whole page in view (default), or as wide as the panel
  const [pdfFit, setPdfFit] = useState<"page" | "width">("page");
  const showMail = (pvMode ?? (part === "email" ? "mail" : "pdf")) === "mail";
  const frame = useRef<HTMLIFrameElement>(null);
  const fitFrame = () => { const f = frame.current; const h = f?.contentDocument?.body?.scrollHeight; if (f && h) f.style.height = `${h + 2}px`; };
  useEffect(() => { setPvMode(null); }, [part]);

  return (
    <Wizard className="is-bp" icon={I.doc} eyebrow={b.id ? "Invoice blueprint" : "New invoice blueprint"} onClose={onClose} steps={steps} at={pi} onAt={(n) => setPart(PARTS[n].k)} canNext
      title={<input className="bf-title-in" value={b.name ?? ""} placeholder={`${layoutName(d.layout)} · ${lang === "es" ? "ES" : "EN"}`} onChange={(e) => setB({ ...b, name: e.target.value })} aria-label="Blueprint name" title="Blueprint name" />}
      head={<>
        <button className="bpai-open" onClick={() => setAiOpen(true)}><span className="bpai-open-in"><Ico d={I.spark} s={16} /><b>Improve with AI</b></span></button>
        {usedBy ? <span className="bf-state">Used by {usedBy}</span> : null}
        <button className={`bf-check ${def ? "is-on" : ""}`} onClick={() => setDef(!def)} disabled={!!init.is_default}><i><Ico d={I.check} s={12} /></i>Default</button>
        {b.id && <button className="bf-btn is-danger" onClick={() => void del()} disabled={busy} title="Delete blueprint"><Ico d={I.trash} s={14} /></button>}
      </>}
      railFoot={<button className="bpai-rail" onClick={() => setAiOpen(true)}><span className="bpai-rail-in"><Ico d={I.spark} s={16} /><b>Improve with AI</b></span></button>}
      below={(part === "texts" || part === "email") ? <VarPalette onPick={pick} target={FIELD_NAME[tgt]} sample={sample} /> : null}
      foot={<>
        {err && <span className="bf-msg is-err">{err}</span>}
        <button className="bf-btn is-primary gw-next" onClick={() => void save()} disabled={busy}><Ico d={I.check} s={14} />{busy ? "Saving…" : b.id ? "Save blueprint" : "Create blueprint"}</button>
      </>}
      side={
        <div className="bp-pv">
          <div className="bp-pv-h">
            <span className="gw-pv-tag"><Ico d={I.eye} s={13} />What the client gets</span>
            <div className="bp-seg" role="tablist">
              <button role="tab" aria-selected={!showMail} className={!showMail ? "is-on" : ""} onClick={() => setPvMode("pdf")}><Ico d={I.doc} s={13} />Invoice</button>
              <button role="tab" aria-selected={showMail} className={showMail ? "is-on" : ""} onClick={() => setPvMode("mail")}><Ico d={I.mail} s={13} />E-mail</button>
            </div>
          </div>
          {showMail ? (
            <div className="bp-mail" key="mail">
              <div className="bp-mail-h">
                <span className="bp-mail-av" style={{ background: d.accent }}>{(from ?? "Y").trim()[0]?.toUpperCase()}</span>
                <span className="bp-mail-who"><b>{from ?? "Your company"}</b><small>to billing@client.com</small></span>
              </div>
              <h4 className="bp-mail-s">{subjectShown}</h4>
              <iframe ref={frame} className={`bp-mail-f ${styled ? "is-styled" : ""}`} title="E-mail preview" srcDoc={mailHtml} sandbox="allow-same-origin" onLoad={fitFrame} />
              <span className="bp-att"><Ico d={I.doc} s={14} /><b>{lang === "es" ? "Factura" : "Invoice"} {sample.invoice_number}.pdf</b></span>
              <div className="bp-seg is-sm">
                <button className={!showVars ? "is-on" : ""} onClick={() => setShowVars(false)}>Example</button>
                <button className={showVars ? "is-on" : ""} onClick={() => setShowVars(true)}>Variables</button>
              </div>
            </div>
          ) : (
            <div className={`bp-pdf ${pdfFit === "page" ? "is-page" : ""}`} key="pdf">
              {pvErr && !pdf ? <p className="bp-pdf-err"><Ico d={I.alert} s={18} />{pvErr}</p> : <PdfPaper bytes={pdf?.bytes ?? null} busy={pvBusy} />}
              <div className="bp-pdf-bar">
                <small>{pvBusy ? "Updating…" : from ? `Sample · issued by ${from}` : "Sample · your Billing details"}</small>
                <span className="bp-seg is-dark">
                  <button className={pdfFit === "page" ? "is-on" : ""} onClick={() => setPdfFit("page")} title="The whole page in view">Page</button>
                  <button className={pdfFit === "width" ? "is-on" : ""} onClick={() => setPdfFit("width")} title="As wide as the panel">Width</button>
                </span>
                <button onClick={() => pdf && window.open(pdf.url, "_blank", "noopener")} disabled={!pdf} title="Open it full size"><Ico d={I.eye} s={13} />Full size</button>
                <button onClick={download} disabled={!pdf} title="Download the sample PDF"><Ico d={I.download} s={13} />PDF</button>
              </div>
            </div>
          )}
        </div>
      }>
      {aiOpen && <AiImprove ent={ent} current={{ design: d, email_subject: b.email_subject ?? "", mail_text: mailText }} onUse={applyAi} onClose={() => setAiOpen(false)} />}
      <div className="bp-form" key={part}>
            {part === "layout" && <>
              <div className="bp-styles">
                {STYLES.map((x) => {
                  const on = sameStruct(d, x.v);
                  return (
                    <button key={x.k} className={on ? "is-on" : ""} onClick={() => setD(x.v)}>
                      <span className="bp-style-pic"><BpThumb d={{ ...d, ...x.v }} ent={ent} /></span>
                      <span className="bp-style-t"><b>{x.t}</b><small>{x.s}</small></span>
                      <i className="bp-style-dot"><Ico d={I.check} s={12} /></i>
                    </button>
                  );
                })}
              </div>
              <section className="bf-sec bp-tune">
                <h5 className="bf-h5row">Fine-tune<small>Each part of the page on its own</small></h5>
                <div className="bp-tune-grid">
                  <span><small>Top of the page</small><Seg v={d.layout} set={(v) => setD({ layout: v })} opts={[["classic", "Classic"], ["band", "Band"], ["minimal", "Minimal"]]} /></span>
                  {d.layout === "band" && !d.header_image && <span><small>Band colour</small><Seg v={d.band_fill ?? "accent"} set={(v) => setD({ band_fill: v })} opts={[["accent", "Main colour"], ["dark", "Deep colour"]]} /></span>}
                  {d.layout === "band" && !d.header_image && <span><small>Circle on the band</small><Seg v={d.decor ?? "none"} set={(v) => setD({ decor: v })} opts={[["none", "No"], ["circle", "Yes"]]} /></span>}
                  <span><small>Key figures</small><Seg v={d.summary ?? "auto"} set={(v) => setD({ summary: v })} opts={[["auto", "Auto"], ["none", "None"], ["strip", "Strip"], ["cards", "Cards"]]} /></span>
                  <span><small>Table head</small><Seg v={d.table_head ?? "auto"} set={(v) => setD({ table_head: v })} opts={[["auto", "Auto"], ["line", "Line"], ["tint", "Tint"], ["solid", "Solid"]]} /></span>
                  <span><small>Total</small><Seg v={d.total_style ?? "text"} set={(v) => setD({ total_style: v })} opts={[["text", "Text"], ["pill", "Pill"]]} /></span>
                </div>
              </section>
            </>}
            {part === "look" && <>
              <section className="bf-sec">
                <h5 className="bf-h5row">Banner<small>A picture across the top — pick one, or drop / upload your own</small></h5>
                <div className={`bp-banners ${dropOn === "banner" ? "is-drag" : ""}`} {...dropProps("banner", (f) => void ownBanner(f))}>
                  <button className={!d.header_image ? "is-on" : ""} onClick={() => setD({ header_image: undefined, header_key: undefined, header_tone: undefined })}>
                    <span className="bp-bn-pic is-none"><Ico d={I.x} s={16} /></span><small>None</small>
                  </button>
                  {BANNERS.map((x) => (
                    <button key={x.key} className={d.header_key === x.key ? "is-on" : ""} onClick={() => pickBanner(x.key)}>
                      <span className="bp-bn-pic" style={{ backgroundImage: `url("${x.url}")` }} /><small>{x.label}</small>
                    </button>
                  ))}
                  <button className={d.header_key === "custom" ? "is-on" : ""} onClick={() => bnIn.current?.click()}>
                    <span className={`bp-bn-pic ${d.header_key === "custom" ? "" : "is-up"}`} style={d.header_key === "custom" ? { backgroundImage: `url("${d.header_image}")` } : undefined}>{d.header_key !== "custom" && <Ico d={I.upload} s={16} />}</span>
                    <small>{d.header_key === "custom" ? "Yours · replace" : "Your own"}</small>
                  </button>
                  <input ref={bnIn} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void ownBanner(e.target.files?.[0]); e.target.value = ""; }} />
                </div>
                {d.header_image && (
                  <div className="bp-bn-opts">
                    <span><small>Height</small>
                      <span className="bf-mini-seg">{(Object.keys(BANNER_H) as (keyof typeof BANNER_H)[]).map((k) => (
                        <button key={k} className={hKey === k ? "is-on" : ""} onClick={() => setD({ header_h: BANNER_H[k] })}>{k === "slim" ? "Slim" : k === "medium" ? "Medium" : "Tall"}</button>
                      ))}</span>
                    </span>
                    {d.layout === "band" && <span><small>Heading on it</small>
                      <span className="bf-mini-seg">
                        <button className={d.header_tone !== "light" ? "is-on" : ""} onClick={() => setD({ header_tone: "dark" })}>White</button>
                        <button className={d.header_tone === "light" ? "is-on" : ""} onClick={() => setD({ header_tone: "light" })}>Dark</button>
                      </span>
                    </span>}
                  </div>
                )}
              </section>
              <section className="bf-sec">
                <h5>Logo</h5>
                <div className={`bp-logo ${dropOn === "logo" ? "is-drag" : ""}`} {...dropProps("logo", (f) => void ownLogo(f))}>
                  <span className="bp-logo-pv">{logoShown ? <img src={logoShown} alt="" /> : <Ico d={I.image} s={18} />}</span>
                  <span className="bp-logo-t">
                    <b>{d.logo_image ? "This blueprint's own logo" : ent?.logo_url ? "The issuing company's logo" : "No logo yet"}</b>
                    <small>{dropOn === "logo" ? "Drop it here" : d.logo_image ? "Printed instead of the company's. Drop another one here to replace it." : "Drop a picture here or upload one — a PNG with a transparent background looks best."}</small>
                  </span>
                  <button className="bf-btn is-sm" onClick={() => lgIn.current?.click()}><Ico d={I.upload} s={13} />{d.logo_image ? "Replace" : "Upload"}</button>
                  {d.logo_image && <button className="bf-btn is-sm" onClick={() => setD({ logo_image: undefined })}>Use the company's</button>}
                  <input ref={lgIn} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={(e) => { void ownLogo(e.target.files?.[0]); e.target.value = ""; }} />
                </div>
                {d.show_logo === false && logoShown && <p className="bf-help">The logo is switched off in Texts › Heading — uploading one switches it back on.</p>}
                {picErr && <p className="bf-msg is-err">{picErr}</p>}
              </section>
              <section className="bf-sec">
                <h5 className="bf-h5row">Colours<small>Main · deep · highlight</small></h5>
                <div className="bp-colors">
                  <ColorRow label="Main" hint="Titles, rules and the total" value={d.accent} set={(c) => setD({ accent: c ?? "#0a6f4d" })} list={ACCENTS} />
                  <ColorRow label="Deep" hint="Dark band, solid table head, total pill" value={d.dark ?? ""} auto={shadeHex(d.accent, -0.62)} set={(c) => setD({ dark: c ?? undefined })} list={DEEPS} />
                  <ColorRow label="Highlight" hint="The total's card, the number on a dark band" value={d.accent2 ?? ""} set={(c) => setD({ accent2: c ?? undefined })} list={HIGHLIGHTS} none />
                </div>
              </section>
              <section className="bf-sec">
                <h5>Typeface</h5>
                <div className="bf-fonts is-three">
                  <button className={d.font === "sans" || !d.font ? "is-on" : ""} onClick={() => setD({ font: "sans" })}><b style={{ fontFamily: "Helvetica, Arial, sans-serif" }}>Aa</b><small>Sans · neutral</small></button>
                  <button className={d.font === "geometric" ? "is-on" : ""} onClick={() => setD({ font: "geometric" })}><b style={{ fontFamily: "Poppins, 'Avenir Next', 'Century Gothic', sans-serif" }}>Aa</b><small>Geometric · modern</small></button>
                  <button className={d.font === "serif" ? "is-on" : ""} onClick={() => setD({ font: "serif" })}><b style={{ fontFamily: "'Times New Roman', Times, serif" }}>Aa</b><small>Serif · classic</small></button>
                </div>
              </section>
              <section className="bf-sec">
                <h5>Language of the invoice and its e-mail</h5>
                <div className="bf-mini-seg is-wide"><button className={lang === "es" ? "is-on" : ""} onClick={() => setD({ lang: "es" })}>Spanish</button><button className={lang === "en" ? "is-on" : ""} onClick={() => setD({ lang: "en" })}>English</button></div>
              </section>
            </>}

            {part === "texts" && <>
              <section className="bf-sec">
                <h5>Heading</h5>
                <label className={`bf-f ${tgt === "title" ? "is-target" : ""}`}><span>Title <em>a variable can go in it — e.g. Factura · Client</em></span>{pf("title", lang === "es" ? "Factura" : "Invoice", false)}</label>
                <div className="bf-tgs">
                  <Toggle on={d.show_logo} set={(v) => setD({ show_logo: v })} label="Company logo" sub="From the issuing company" />
                  <Toggle on={d.show_due} set={(v) => setD({ show_due: v })} label="Due date" sub="Next to the issue date" />
                  <Toggle on={d.show_contact} set={(v) => setD({ show_contact: v })} label="Our contact details" sub="E-mail, phone and website" />
                </div>
              </section>
              <section className="bf-sec">
                <h5>Under the totals</h5>
                <label className={`bf-f ${tgt === "notes" ? "is-target" : ""}`}><span>What it's for <em>optional · the breakdown goes here</em></span>
                  {pf("notes", lang === "es" ? "Gracias por confiar en nosotros." : "Thank you for your business.", true, 4)}
                </label>
                <div className="bf-quick"><small>Ready-made</small>{QUICK_TEXTS[lang].map((q) => <button key={q.k} onMouseDown={(e) => e.preventDefault()} onClick={() => quick("notes", q.text)}><Ico d={I.plus} s={12} />{q.label}</button>)}</div>
                <div className="bp-pay-where"><small>How to pay goes</small><Seg v={d.pay_style ?? "box"} set={(v) => setD({ pay_style: v })} opts={[["box", "In a box beside the totals"], ["text", "As a line under the note"]]} /></div>
                <label className={`bf-f ${tgt === "pay_text" ? "is-target" : ""}`}><span>How to pay <em>empty = IBAN and the invoice number as reference</em></span>
                  {pf("pay_text", lang === "es" ? "IBAN · Referencia: nº de factura" : "IBAN · Reference: invoice no.", true, 2)}
                </label>
                <div className="bf-quick"><small>Ready-made</small>{QUICK_PAY[lang].map((q) => <button key={q.k} onMouseDown={(e) => e.preventDefault()} onClick={() => quick("pay_text", q.text, "\n")}><Ico d={I.plus} s={12} />{q.label}</button>)}</div>
              </section>
              <section className="bf-sec">
                <h5>Footer</h5>
                <label className={`bf-f ${tgt === "footer" ? "is-target" : ""}`}><span>Legal text <em>registry, conditions…</em></span>
                  {pf("footer", lang === "es" ? "Tu empresa · Registro Mercantil de Madrid, Tomo …" : "Your company · Registered in …", true, 3)}
                </label>
                <div className="bf-quick"><small>Ready-made</small>{QUICK_LEGAL[lang].map((q) => <button key={q.k} onMouseDown={(e) => e.preventDefault()} onClick={() => quick("footer", q.text, " ")}><Ico d={I.plus} s={12} />{q.label}</button>)}</div>
                <p className="bf-help">The footer prints up to three lines at the foot of every page — edit the [bracketed] bits.</p>
              </section>
            </>}

            {part === "email" && <>
              <section className="bf-sec">
                <h5>Style</h5>
                <div className="bf-mailstyles">
                  <button className={!styled ? "is-on" : ""} onClick={() => setD({ mail_style: "plain" })}><span className="bf-ms-pic is-plain"><s /><s /><s /></span><b>Plain text</b><small>Like a mail written by hand</small></button>
                  <button className={styled ? "is-on" : ""} onClick={() => setD({ mail_style: "styled" })}><span className="bf-ms-pic is-styled" style={{ ["--ac" as string]: d.accent }}><i /><s /><s /><u /></span><b>Styled</b><small>Your colour, the invoice in a box</small></button>
                </div>
                {styled && <Toggle on={d.mail_summary !== false} set={(v) => setD({ mail_summary: v })} label="Invoice summary" sub="Number, due date and total in a box under the message" />}
              </section>
              <section className="bf-sec">
                <h5>Message</h5>
                <label className={`bf-f ${tgt === "subject" ? "is-target" : ""}`}><span>Subject</span>{pf("subject", DEFAULT_MAIL[lang].subject.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, k: string) => varLabel(k.toLowerCase())), false)}</label>
                <label className={`bf-f ${tgt === "body" ? "is-target" : ""}`}><span>Message</span>{pf("body", DEFAULT_MAIL[lang].body.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, k: string) => varLabel(k.toLowerCase())), true, 10)}</label>
                <div className="bf-quick"><small>Ready-made</small>{QUICK_TEXTS[lang].map((q) => <button key={q.k} onMouseDown={(e) => e.preventDefault()} onClick={() => setMailText((cur) => {
                  // the sentence goes before the sign-off ("Thank you, …"), the standard message when it's still empty
                  const ps = (cur.trim() || DEFAULT_MAIL[lang].body).split(/\n{2,}/);
                  if (ps.length >= 2) ps.splice(ps.length - 1, 0, q.text); else ps.push(q.text);
                  return ps.join("\n\n");
                })}><Ico d={I.plus} s={12} />{q.label}</button>)}</div>
              </section>
            </>}
      </div>
    </Wizard>
  );
}

/* ============================ issuing companies ============================ */
