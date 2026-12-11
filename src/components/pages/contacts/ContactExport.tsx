/* eslint-disable @typescript-eslint/no-explicit-any */
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../api/supabase";
import { PageLoader } from "../../framework/AppLayout";
import SalesMultiFilter from "../sales/sales/SalesMultiFilter";
import DatePicker from "../../framework/DatePicker";
import TimePicker from "../../framework/TimePicker";
import { useBackToClose } from "../../framework/useBackToClose";
import { useCloseGuard } from "../../framework/Dock";
import { downloadBlob, tableToCsv, tableToXlsx, type ExportCell } from "../../framework/exportFile";
import { inPeriod, PERIODS } from "../sales/extras/salesReportEngine";
import { listTrackingFields, type TrackingField } from "../sales/extras/trackingFieldsApi";
import { listTrackings, loadAllTrackingOwners, loadAllTrackingEmployees, loadPotentialTotals, rowsIncomplete, type Tracking } from "../sales/sales/salesApi";
import { listPipelines } from "../settings/pipelineApi";
import { loadProducts } from "../settings/catalogApi";
import {
  listCompanyFields, listContactFields, loadRelationshipSets, listEmployees, loadContactAssignees, loadCompanyAssignees, pagedAll,
  type Company, type Contact, type ContactField, type CompanyField, type RelationshipSets,
} from "../companies/companiesApi";
import { buildCatalog, contactMatches, condReady, cellOf, formatOf, OPS, DEFAULT_OP, NO_VALUE, type XF, type Ctx, type Cond, type Src, type Root, type LastTouch } from "./exportCatalog";
import { listImportBatches, batchLabel } from "./importBatches";
import Select from "../../framework/Select";
import LinkPopover, { captureLinkTarget, placeLink, type LinkTarget } from "../../framework/LinkPopover";
import { sendOutlookMail, outlookMailStatus, type OutlookMail, type OutlookMailResult } from "../../api/outlookSync";
import { sendFromAccount, publishPostNow, myConnections, NO_CONNECTIONS, linkPreview, type MyConnections, type PostMention, type LinkPreview, type LiPage } from "../../api/marketingHub";
import { MentionArea, PostRich } from "./PostMentions";
import { logoCandidates } from "../clients/clientsTypes";
import { loadDealPhaseIndex, type PhaseHit } from "../../api/dealPhaseIndex";
import { BRANDS } from "../settings/integrations/brandIcons";
import { useNavigate } from "react-router-dom";
import { useUrlPanel, urlParam } from "../../framework/urlPanel";
import ActionsMenu, { type ActionItem } from "../../framework/ActionsMenu";
import { useHomeLink } from "../../framework/homeLink";
import "./ContactExport.css";
import "./MarketingOverview.css";
import "./AudiencesModern.css";
import "./MarketingCalendar.css";
import WebsiteTab from "./website/WebsiteTab";
import AdsTab, { ADS_ICO } from "./ads/AdsTab";
import { HomeBoard, compactAll, firstFit, newId, COLS, GAP, type BoardItem, type BoardKit } from "../homepage/HomePage";
import { loadPrefs, savePref } from "../companies/companiesApi";
import { KpiStrip, type FigDef } from "../sales/sales/DealKpis";
import FormsTab from "./forms/MarketingForms";
import MkWorkflows, { askNewWorkflow, type WfWorld } from "./workflows/MkWorkflows";
import MkSeries, { seedSeries, type SeriesWorld } from "./series/MkSeries";
import MkAgent, { AGENT, type AgentWorld } from "./agent/MkAgent";
import MkProspect from "./agent/MkProspect";
import MkInbound from "./agent/MkInbound";
import type { GrowWorld } from "./agent/grow";
import LushaProspect from "../companies/LushaProspect";
import { LushaMark } from "../companies/LushaEnrich";
import { ColumnHead } from "../../framework/ColumnHead";
import { applyView, emptyView, type FField, type FView } from "../companies/CompaniesPage";
import { emailBlock, type MkForm } from "./forms/formsKit";
import { NumInput } from "../../framework/NumInput";

type RowMode = "contact" | "company" | "deal";
interface XRow { ctx: Ctx; key: string }
const SRC_LABEL: Record<Src, string> = { contact: "Contact", company: "Company", deal: "Deal" };
const uid = () => Math.random().toString(36).slice(2, 9);
const norm = (s: any) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const fullName = (c: Contact) => [c.first_name, c.last_name].filter(Boolean).join(" ");
const fmtN = (n: number) => n.toLocaleString("es-ES");

/* ═══════════════════════════ shared loader ═══════════════════════════ */
/** Everything around contacts and companies that conditions can look at (deals, owners, fields…). Used by the exports and Marketing. */
export type ExportExtra = {
  pipelines: Record<string, string>; phases: Record<string, { name: string; pipeline: string }>; products: Record<string, string>;
  companyFields: CompanyField[]; dealFields: TrackingField[]; rel: RelationshipSets | null; people: Record<string, string>; former?: string[];
  contactAssignees: Record<string, string[]>; companyAssignees: Record<string, string[]>;
  owners: Record<string, string>; team: Record<string, string[]>; dealProducts: Record<string, string[]>;
  dealTotals: Record<string, number>; phaseHistory: Record<string, string[]>;
  /** When each deal entered each phase (SQL 148): "Deal · Entered phase … since …". */
  phaseEntered?: Record<string, PhaseHit[]>;
  imports: Record<string, string>;
};
export async function loadExportWorld(): Promise<{ trackings: Tracking[]; extra: ExportExtra; incomplete?: boolean }> {
  // Every row, page after page: the API gives at most 1,000 rows a call, so `.range(0, 99999)` quietly kept the
  // first 1,000 deal products / phase events and "Deal · Products" audiences came out short.
  let incomplete = false;
  const every = (table: string, cols: string) => pagedAll<any>((count) => supabase.from(table).select(cols, count ? { count: "exact" } : undefined).order("id"), "every")
    .catch(() => { incomplete = true; return [] as any[]; });
  const flagged = rowsIncomplete();
  const [t, pl, ph, pr, cf, rs, emp, ca, coa, own, tm, totals, tp, ev, ib, df, pix] = await Promise.all([
    listTrackings().catch(() => { incomplete = true; return []; }),
    listPipelines().catch(() => []),
    every("pipeline_phases", "id, name, pipeline_id"),
    loadProducts().catch(() => []),
    listCompanyFields().catch(() => []),
    loadRelationshipSets().catch(() => null),
    listEmployees().catch(() => []),
    loadContactAssignees().catch(() => ({})),
    loadCompanyAssignees().catch(() => ({})),
    loadAllTrackingOwners().catch(() => ({})),
    loadAllTrackingEmployees().catch(() => ({})),
    loadPotentialTotals().catch(() => ({})),
    every("tracking_products", "tracking_id, product_id"),
    Promise.resolve([] as any[]), // phase events: read below, only when the phase index can't be

    listImportBatches().catch(() => []),
    listTrackingFields().catch(() => []),
    loadDealPhaseIndex().catch(() => null),
  ]);
  // the phase history without the index: the plain events, every page of them
  const evRows: any[] = pix ? (ev as any[]) : await every("tracking_phase_events", "tracking_id, phase_id");
  if (rowsIncomplete() > flagged || !pix) incomplete = true;
  const people = Object.fromEntries((emp as any[]).map((e) => [e.id, e.name]));
  const pipelines = Object.fromEntries((pl as any[]).map((p) => [p.id, p.name]));
  const group = (list: any[], k: string, v: string) => { const o: Record<string, string[]> = {}; list.forEach((r) => { if (r[k] && r[v]) (o[r[k]] ??= []).push(r[v]); }); return o; };
  return {
    trackings: t as Tracking[], incomplete,
    extra: {
      pipelines,
      phases: Object.fromEntries((ph as any[]).map((p) => [p.id, { name: p.name, pipeline: pipelines[p.pipeline_id] ?? "" }])),
      products: Object.fromEntries((pr as any[]).map((p) => [p.id, p.name])),
      companyFields: cf as CompanyField[], dealFields: df as TrackingField[], rel: rs,
      people,
      former: (emp as any[]).filter((e) => e.former).map((e) => e.id),
      imports: Object.fromEntries((ib as any[]).map((b) => [b.id, batchLabel(b, people)])),
      contactAssignees: ca as Record<string, string[]>, companyAssignees: coa as Record<string, string[]>,
      owners: own as Record<string, string>, team: tm as Record<string, string[]>,
      dealProducts: group(tp as any[], "tracking_id", "product_id"),
      dealTotals: totals as Record<string, number>,
      // the whole history (one call, not capped at a page of rows) when it came; the plain rows otherwise
      phaseHistory: pix ? Object.fromEntries([...pix.deal].map(([id, hits]) => [id, [...new Set(hits.map((h) => h.p))]])) : group(evRows, "tracking_id", "phase_id"),
      phaseEntered: pix ? Object.fromEntries(pix.deal) : {},
    },
  };
}

/* ═══════════════════════════ component ═══════════════════════════ */

type Step = "who" | "rows" | "columns" | "download";
const stepsFor = (noun: string): { key: Step; label: string; hint: string }[] => [
  { key: "who", label: "Who", hint: `Choose the ${noun}` },
  { key: "rows", label: "Rows", hint: "What each row is" },
  { key: "columns", label: "Columns", hint: "What to include" },
  { key: "download", label: "Download", hint: "Check and export" },
];

/**
 * Contacts → Export, and Companies → Export (`root="company"`): the same four
 * steps, with each row a contact or a company. Conditions and columns can look
 * at the record itself, at its companies / contacts and at its deals.
 */
export default function ContactExport({ contacts, companies, contactFields, shownIds, onClose, root = "contact" }: {
  /** The contacts this person may see (already filtered by access). */
  contacts: Contact[];
  /** The companies this person may see. */
  companies: Company[];
  contactFields: ContactField[];
  /** Records currently listed on the page (search + filters), for "start from what I see". */
  shownIds?: string[];
  onClose: () => void;
  /** What each row is: a contact (Contacts page) or a company (Companies page). */
  root?: Root;
}) {
  const isCo = root === "company";
  const noun = isCo ? "companies" : "contacts", one = isCo ? "company" : "contact";
  const STEPS = stepsFor(noun);
  const nameOf = (r: any) => (isCo ? r.name ?? "" : fullName(r));
  const [step, setStep] = useState<Step>("who");
  const [trackings, setTrackings] = useState<Tracking[]>([]);
  const [extra, setExtra] = useState<ExportExtra | null>(null);
  const [loading, setLoading] = useState(true);
  const [conds, setConds] = useState<Cond[]>([]);
  const [match, setMatch] = useState<"all" | "any">("all");
  const [dealScope, setDealScope] = useState<"direct" | "company">("direct");
  const [same, setSame] = useState({ company: true, deal: true, contact: true });
  const [rowMode, setRowMode] = useState<RowMode>(root);
  const [cols, setCols] = useState<string[]>([]);
  const [colQ, setColQ] = useState("");
  const [format, setFormat] = useState<"xlsx" | "csv">("xlsx");
  const [fileName, setFileName] = useState(`${root === "company" ? "companies" : "contacts"}-${new Date().toISOString().slice(0, 10)}`);
  const [done, setDone] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  // Conditions set or steps gone through: Esc / backdrop / × / Cancel / Back ask first (not once downloaded).
  const guard = useCloseGuard({ dirty: (step !== "who" || conds.length > 0) && !downloaded, onClose, what: "export" });
  useBackToClose(root === "company" ? "company-export" : "contact-export", onClose, true, guard.holdBack);

  useEffect(() => {
    loadExportWorld().then(({ trackings: t, extra: x }) => { setTrackings(t); setExtra(x); setLoading(false); });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !guard.asking && !document.querySelector(".sel-pop, .smf-menu, .dp-pop")) guard.requestClose(); };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [guard.requestClose, guard.asking]);

  /* ---- lookups ---- */
  const companyById = useMemo(() => new Map(companies.map((c) => [c.id as string, c])), [companies]);
  const dealsByContact = useMemo(() => {
    const m = new Map<string, Tracking[]>();
    trackings.forEach((t) => t.contactIds.forEach((cid) => { const a = m.get(cid) ?? []; a.push(t); m.set(cid, a); }));
    return m;
  }, [trackings]);
  const dealsByCompany = useMemo(() => {
    const m: Record<string, Tracking[]> = {};
    trackings.forEach((t) => { if (t.company_id) (m[t.company_id] ??= []).push(t); });
    return m;
  }, [trackings]);
  const contactsByCompany = useMemo(() => {
    const m = new Map<string, Contact[]>();
    contacts.forEach((c) => c.companyIds.forEach((id) => { const a = m.get(id) ?? []; a.push(c); m.set(id, a); }));
    return m;
  }, [contacts]);
  const ctxOf = (r: any): Ctx => {
    if (isCo) {
      // a company: its contacts, and its deals (also its contacts' deals, if chosen)
      const cts = contactsByCompany.get(r.id as string) ?? [];
      const direct = dealsByCompany[r.id as string] ?? [];
      const deals = dealScope === "company" ? [...new Map([...direct, ...cts.flatMap((ct) => dealsByContact.get(ct.id as string) ?? [])].map((d) => [d.id, d])).values()] : direct;
      return { c: r, cos: [r], cts, deals };
    }
    const c = r as Contact;
    const cos = c.companyIds.map((id) => companyById.get(id)).filter(Boolean) as Company[];
    const direct = dealsByContact.get(c.id as string) ?? [];
    const deals = dealScope === "company" ? [...new Map([...direct, ...cos.flatMap((co) => dealsByCompany[co.id as string] ?? [])].map((d) => [d.id, d])).values()] : direct;
    return { c, cos, deals };
  };

  /* ---- the catalogue: every column, custom field and relationship, discovered from the data ---- */
  const fields = useMemo<XF[]>(() => (extra ? buildCatalog({
    contacts, companies, deals: trackings, contactFields: contactFields as any, companyFields: extra.companyFields as any, dealFields: extra.dealFields as any,
    people: extra.people, former: extra.former, pipelines: extra.pipelines, phases: extra.phases, products: extra.products,
    clientCompanyIds: extra.rel?.clientCompanyIds ?? new Set(), clientContactIds: extra.rel?.clientContactIds ?? new Set(),
    contactAssignees: extra.contactAssignees, companyAssignees: extra.companyAssignees, owners: extra.owners, team: extra.team,
    dealProducts: extra.dealProducts, dealTotals: extra.dealTotals, phaseHistory: extra.phaseHistory, phaseEntered: extra.phaseEntered, dealsByCompany, shownIds, imports: extra.imports, root,
  }) : []), [extra, contacts, companies, trackings, contactFields, dealsByCompany, shownIds, root]);
  const fieldBy = useMemo(() => new Map(fields.map((f) => [f.key, f])), [fields]);

  /* ---- who matches ---- */
  const ready = conds.filter((c) => condReady(fieldBy.get(c.field), c));
  const records: any[] = isCo ? companies : contacts;
  const matched = useMemo(() => {
    const active = ready.map((c) => ({ f: fieldBy.get(c.field)!, c }));
    if (!active.length) return records;
    return records.filter((r) => contactMatches(ctxOf(r), active, match, same, inPeriod));
  }, [records, conds, match, same, fieldBy, dealScope, dealsByContact, contactsByCompany]); // eslint-disable-line react-hooks/exhaustive-deps

  const addCond = (field = "", preset?: Partial<Cond>) => {
    const f = fieldBy.get(field);
    setConds((cs) => [...cs, { id: uid(), field, op: f ? DEFAULT_OP[f.kind] : "", vals: [], a: f?.kind === "date" ? "this_year" : "", b: "", ...preset }]);
  };
  const patchCond = (id: string, patch: Partial<Cond>) => setConds((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const q1 = (field: string, op: string) => () => setConds([{ id: uid(), field, op, vals: [], a: "", b: "" }]);
  const quick = isCo ? [
    { k: "all", label: "All companies", apply: () => setConds([]) },
    { k: "clients", label: "Clients", apply: q1("company:@client", "yes") },
    { k: "open", label: "With an open deal", apply: q1("deal:@open", "yes") },
    { k: "nodeal", label: "Never in a deal", apply: q1("deal:@has", "no") },
    { k: "nocontact", label: "Without contacts", apply: q1("contact:@has", "no") },
    ...(shownIds ? [{ k: "screen", label: `On screen now (${shownIds.length})`, apply: q1("company:@onscreen", "yes") }] : []),
  ] : [
    { k: "all", label: "All contacts", apply: () => setConds([]) },
    { k: "open", label: "In an open deal", apply: q1("deal:@open", "yes") },
    { k: "clients", label: "At client companies", apply: q1("company:@client", "yes") },
    { k: "nocompany", label: "Without a company", apply: q1("company:@has", "no") },
    ...(shownIds ? [{ k: "screen", label: `On screen now (${shownIds.length})`, apply: q1("contact:@onscreen", "yes") }] : []),
  ];

  /* ---- columns: every field of the catalogue can be a column ---- */
  const columns = useMemo(() => fields.filter((f) => !f.noColumn), [fields]);
  const colBy = fieldBy;
  const presetBasic = (isCo
    ? ["company:@which", "company:vat_number", "company:city", "company:country", "company:@ncontacts", "contact:@name"]
    : ["contact:@name", "contact:position", "contact:email", "contact:phone", "company:@which"]).filter((k) => fieldBy.has(k));
  useEffect(() => { if (!cols.length && columns.length) setCols(presetBasic); }, [columns.length]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- rows: per record, or per record × company / contact / deal (each row then looks at that one) ---- */
  const rows = useMemo<XRow[]>(() => {
    const out: XRow[] = [];
    matched.forEach((r) => {
      const x = ctxOf(r);
      if (rowMode === "company" && !isCo && x.cos.length) x.cos.forEach((co) => out.push({ ctx: { ...x, cos: [co] }, key: `${r.id}|${co.id}` }));
      else if (rowMode === "contact" && isCo && x.cts?.length) x.cts.forEach((ct) => out.push({ ctx: { ...x, cts: [ct] }, key: `${r.id}|${ct.id}` }));
      else if (rowMode === "deal" && x.deals.length) x.deals.forEach((d) => out.push({ ctx: { ...x, deals: [d] }, key: `${r.id}|${d.id}` }));
      else out.push({ ctx: x, key: String(r.id) });
    });
    return out;
  }, [matched, rowMode, dealScope, dealsByContact, contactsByCompany]); // eslint-disable-line react-hooks/exhaustive-deps
  const table = useMemo(() => {
    const chosen = cols.map((k) => colBy.get(k)).filter(Boolean) as XF[];
    return {
      columns: chosen.map((f) => ({ label: f.src === root ? f.label : f.label.startsWith(SRC_LABEL[f.src]) ? f.label : `${SRC_LABEL[f.src]} · ${f.label}`, format: formatOf(f) })),
      rows: rows.map((r) => chosen.map((f) => cellOf(f, r.ctx) as ExportCell)),
    };
  }, [cols, colBy, rows]);
  const show = (v: ExportCell) => (v == null ? "" : typeof v === "object" ? v.date.split("-").reverse().join("/") : typeof v === "number" ? v.toLocaleString("es-ES") : v);

  const doExport = () => {
    const base = (fileName.trim() || noun).replace(/[\\/:*?"<>|]+/g, "-").replace(/\.(xlsx|csv)$/i, "");
    const blob = format === "xlsx" ? tableToXlsx(table, isCo ? "Companies" : "Contacts") : tableToCsv(table);
    downloadBlob(blob, `${base}.${format}`);
    setDone(true); setDownloaded(true); window.setTimeout(() => setDone(false), 2600);
  };

  /* ---- step navigation ---- */
  const idx = STEPS.findIndex((s) => s.key === step);
  const problem = step === "who" ? (matched.length ? null : `No ${one} matches these conditions.`) : step === "columns" ? (cols.length ? null : "Choose at least one column.") : null;
  const usesDeals = ready.some((c) => c.field.startsWith("deal:")) || cols.some((k) => k.startsWith("deal:")) || rowMode === "deal";
  const usesSame = (src: Src) => ready.filter((c) => c.field.startsWith(`${src}:`) && fieldBy.get(c.field)?.perEntity).length > 1;
  const animatedCount = useCount(matched.length);

  const order: Src[] = isCo ? ["company", "contact", "deal"] : ["contact", "company", "deal"];
  const fieldOptions = order.flatMap((src) => fields.filter((f) => f.src === src).map((f) => ({ value: f.key, label: `${SRC_LABEL[src]} · ${f.label}${f.auto ? " · auto" : ""}` })));
  const groups: { src: Src; title: string; hint: string }[] = isCo ? [
    { src: "company", title: "Company", hint: "Its own details and custom fields" },
    { src: "contact", title: "Contacts", hint: "From the people who work there (several are joined with “;”)" },
    { src: "deal", title: "Deals", hint: "From its deals" },
  ] : [
    { src: "contact", title: "Contact", hint: "Their own details and custom fields" },
    { src: "company", title: "Company", hint: "From the companies they belong to (several are joined with “;”)" },
    { src: "deal", title: "Deals", hint: "From the deals they’re in" },
  ];
  const nq = norm(colQ);

  return createPortal(
    <div className="cx-backdrop" {...guard.backdrop}>
      <div className="cx" role="dialog" aria-modal="true" aria-label={`Export ${noun}`}>
        <header className="cx-head">
          <div className="cx-head-txt"><span className="cx-eyebrow">Export</span><h2>{isCo ? "Companies" : "Contacts"}</h2></div>
          <nav className="cx-steps">
            {STEPS.map((s, i) => (
              <button key={s.key} className={`cx-step ${i === idx ? "is-on" : ""} ${i < idx ? "is-done" : ""}`} onClick={() => i <= idx && setStep(s.key)} disabled={i > idx}>
                <span className="cx-step-bar"><i /></span>
                <span className="cx-step-row"><b>{i < idx ? "✓" : i + 1}</b><span>{s.label}<em>{s.hint}</em></span></span>
              </button>
            ))}
          </nav>
          <button className="cx-x" onClick={guard.requestClose} aria-label="Close">×</button>
        </header>

        <div className="cx-body">
          <div className="cx-pane" key={step}>
            {/* ===== 1. WHO ===== */}
            {step === "who" && (
              <>
                <Explain n={1} title={`Which ${noun} do you want?`} text={isCo
                  ? "Start from all of them, or add conditions. Conditions can look at the company, at the people who work there and at its deals — for example “Deal · Phase is Demo” or “Contact · Language is English”."
                  : "Start from everyone, or add conditions. Conditions can look at the contact, at the companies they belong to and at the deals they’re in — for example “Deal · Phase is Demo” or “Company · City is Madrid”."} />
                <div className="cx-quick">
                  {quick.map((q) => <button key={q.k} onClick={q.apply}>{q.label}</button>)}
                </div>
                <div className="cx-who">
                  <div className="cx-conds">
                    {conds.length > 1 && (
                      <div className="cx-match">Show {noun} that match
                        <div className="cx-seg"><button className={match === "all" ? "is-on" : ""} onClick={() => setMatch("all")}>all</button><button className={match === "any" ? "is-on" : ""} onClick={() => setMatch("any")}>any</button></div>
                        of these conditions
                      </div>
                    )}
                    {conds.map((c, i) => {
                      const f = fieldBy.get(c.field);
                      return (
                        <div className={`cx-cond ${f ? `is-${f.src}` : ""} ${f && !condReady(f, c) ? "is-incomplete" : ""}`} key={c.id} style={{ ["--i" as string]: i } as CSSProperties}>
                          <span className="cx-cond-src">{f ? SRC_LABEL[f.src] : "?"}</span>
                          <div className="cx-cond-field">
                            <SalesMultiFilter single values={c.field ? [c.field] : []} placeholder="Choose what to look at…" searchFrom={6} options={fieldOptions}
                              onChange={(v) => { const nf = fieldBy.get(v[0]); if (nf) patchCond(c.id, { field: nf.key, op: DEFAULT_OP[nf.kind], vals: [], a: nf.kind === "date" ? "this_year" : "", b: "" }); }} />
                          </div>
                          {f && (
                            <div className="cx-cond-op">
                              <SalesMultiFilter single values={[c.op]} placeholder="How" searchFrom={99} options={OPS[f.kind]} onChange={(v) => v[0] && patchCond(c.id, { op: v[0] })} />
                            </div>
                          )}
                          {f && !NO_VALUE.has(c.op) && (
                            <div className="cx-cond-val">
                              {f.kind === "phase" ? (
                                <PhaseCondVal c={c} f={f} onPatch={(p) => patchCond(c.id, p)} />
                              ) : f.kind === "enum" ? (
                                <SalesMultiFilter values={c.vals} onChange={(v) => patchCond(c.id, { vals: v })} placeholder="Choose…" searchFrom={8} options={f.options ?? []} />
                              ) : f.kind === "date" && c.op === "period" ? (
                                <SalesMultiFilter single values={[c.a]} onChange={(v) => v[0] && patchCond(c.id, { a: v[0] })} placeholder="Period" searchFrom={99}
                                  options={PERIODS.filter((p) => p.key !== "all" && p.key !== "custom").map((p) => ({ value: p.key, label: `${p.group} · ${p.label}` }))} />
                              ) : f.kind === "date" ? (
                                <div className="cx-two"><DatePicker value={c.a} onChange={(d) => patchCond(c.id, { a: d })} placeholder="From" /><span>–</span><DatePicker value={c.b} onChange={(d) => patchCond(c.id, { b: d })} placeholder="To" /></div>
                              ) : c.op === "between" ? (
                                <div className="cx-two"><NumInput type="number" value={c.a} onChange={(e) => patchCond(c.id, { a: e.target.value })} placeholder="From" /><span>–</span><NumInput type="number" value={c.b} onChange={(e) => patchCond(c.id, { b: e.target.value })} placeholder="To" /></div>
                              ) : (
                                <input className="cx-input" type={f.kind === "number" ? "number" : "text"} value={c.a} onChange={(e) => patchCond(c.id, { a: e.target.value })} placeholder={f.kind === "number" ? "Number" : "Text"} />
                              )}
                            </div>
                          )}
                          <button className="cx-cond-x" onClick={() => setConds((cs) => cs.filter((x) => x.id !== c.id))} aria-label="Remove condition">×</button>
                        </div>
                      );
                    })}
                    <div className="cx-add">
                      <span>Add a condition about</span>
                      {order.map((src) => (
                        <button key={src} className={`is-${src}`} onClick={() => addCond(fields.find((f) => f.src === src)?.key ?? "")}>
                          + {SRC_LABEL[src].toLowerCase()}
                        </button>
                      ))}
                    </div>
                    {match === "all" && (usesSame("company") || usesSame("deal") || usesSame("contact")) && (
                      <div className="cx-scope is-same">
                        {usesSame("contact") && (
                          <label className="cx-switch"><input type="checkbox" checked={same.contact} onChange={(e) => setSame((v) => ({ ...v, contact: e.target.checked }))} /><i />
                            Contact conditions must all be true <b>for the same contact</b></label>
                        )}
                        {usesSame("company") && (
                          <label className="cx-switch"><input type="checkbox" checked={same.company} onChange={(e) => setSame((v) => ({ ...v, company: e.target.checked }))} /><i />
                            Company conditions must all be true <b>for the same company</b></label>
                        )}
                        {usesSame("deal") && (
                          <label className="cx-switch"><input type="checkbox" checked={same.deal} onChange={(e) => setSame((v) => ({ ...v, deal: e.target.checked }))} /><i />
                            Deal conditions must all be true <b>in the same deal</b></label>
                        )}
                      </div>
                    )}
                    {usesDeals && (
                      <div className="cx-scope">
                        <span>Deals that count for a {one}</span>
                        <div className="cx-seg">
                          <button className={dealScope === "direct" ? "is-on" : ""} onClick={() => setDealScope("direct")}>{isCo ? "The company’s own deals" : "Deals they’re added to"}</button>
                          <button className={dealScope === "company" ? "is-on" : ""} onClick={() => setDealScope("company")}>{isCo ? "Also deals of its contacts" : "Also their company’s deals"}</button>
                        </div>
                      </div>
                    )}
                  </div>
                  <aside className="cx-count">
                    <span className="cx-k">Matching {noun}</span>
                    <b>{loading ? "…" : fmtN(Math.round(animatedCount))}</b>
                    <em>of {fmtN(records.length)} you can see</em>
                    <div className="cx-faces">
                      {matched.slice(0, 7).map((r, i) => <i key={r.id} style={{ ["--h" as string]: hue(nameOf(r)), ["--j" as string]: i } as CSSProperties} title={nameOf(r)}>{initials(nameOf(r))}</i>)}
                      {matched.length > 7 && <i className="is-more">+{matched.length - 7}</i>}
                    </div>
                    <ul>{matched.slice(0, 4).map((r) => <li key={r.id}>{nameOf(r)}<span>{isCo
                      ? [r.city, ((n: number) => `${n} ${n === 1 ? "contact" : "contacts"}`)((contactsByCompany.get(r.id) ?? []).length)].filter(Boolean).join(" · ")
                      : r.companyIds.map((id: string) => companyById.get(id)?.name).filter(Boolean).join(", ")}</span></li>)}</ul>
                  </aside>
                </div>
              </>
            )}

            {/* ===== 2. ROWS ===== */}
            {step === "rows" && (
              <>
                <Explain n={2} title="What should each row of the file be?" text={isCo
                  ? "Most of the time one row per company is what you want. You can also get one row for each of its contacts — a mailing list with the company's data — or one for each of its deals."
                  : "Most of the time one row per contact is what you want. If a contact belongs to several companies or is in several deals, you can also get one row for each of them."} />
                <div className="cx-modes">
                  {((isCo ? [
                    ["company", "One row per company", "Contacts and deals are listed together in their columns, separated with “;”.", `${fmtN(matched.length)} rows`],
                    ["contact", "One row per company and contact", "A company with three contacts appears three times — a mailing list with the company’s data.", `${fmtN(matched.reduce((s, r) => s + Math.max(1, (contactsByCompany.get(r.id) ?? []).length), 0))} rows`],
                    ["deal", "One row per company and deal", "A company with two deals appears twice, each with that deal’s phase and value.", `${fmtN(matched.reduce((n, r) => n + Math.max(1, ctxOf(r).deals.length), 0))} rows`],
                  ] : [
                    ["contact", "One row per contact", "Companies and deals are listed together in their columns, separated with “;”.", `${fmtN(matched.length)} rows`],
                    ["company", "One row per contact and company", "A contact at two companies appears twice — handy to group by company.", `${fmtN(matched.reduce((s, c) => s + Math.max(1, c.companyIds.length), 0))} rows`],
                    ["deal", "One row per contact and deal", "A contact in three deals appears three times, each with that deal’s phase and value.", `${fmtN(matched.reduce((n, c) => n + Math.max(1, ctxOf(c).deals.length), 0))} rows`],
                  ]) as [RowMode, string, string, string][]).map(([k, t, d, n], i) => (
                    <button key={k} className={`cx-mode ${rowMode === k ? "is-on" : ""}`} onClick={() => setRowMode(k)} style={{ ["--i" as string]: i } as CSSProperties}>
                      <span className="cx-mode-art" aria-hidden="true">
                        {Array.from({ length: k === root ? 3 : 4 }, (_, j) => <i key={j} className={k !== root && j > 0 && j < 3 ? "is-dup" : ""} />)}
                      </span>
                      <b>{t}</b><em>{d}</em><span className="cx-mode-n">{n}</span>
                    </button>
                  ))}
                </div>
              </>
            )}

            {/* ===== 3. COLUMNS ===== */}
            {step === "columns" && (
              <>
                <Explain n={3} title="Which columns do you want in the file?" text={isCo
                  ? "Tick the information you need. Contact columns come from the people at each company and deal columns from its deals. Put them in the order you like on the right."
                  : "Tick the information you need. Company columns come from the contact’s companies and deal columns from their deals. Put them in the order you like on the right."} />
                <div className="cx-cols">
                  <div className="cx-avail">
                    <div className="cx-avail-top">
                      <input className="cx-input" value={colQ} onChange={(e) => setColQ(e.target.value)} placeholder="Search a column…" />
                      <button onClick={() => setCols(presetBasic)}>Basic</button>
                      <button onClick={() => setCols(columns.map((c) => c.key))}>Everything</button>
                    </div>
                    {groups.map((g) => {
                      const list = columns.filter((c) => c.src === g.src && (!nq || norm(c.label).includes(nq)));
                      if (!list.length) return null;
                      return (
                        <div className={`cx-group is-${g.src}`} key={g.src}>
                          <div className="cx-group-h"><b>{g.title}</b><em>{g.hint}</em></div>
                          <div className="cx-chips">
                            {list.map((c) => {
                              const on = cols.includes(c.key);
                              return <button key={c.key} className={on ? "is-on" : ""} onClick={() => setCols((cs) => (on ? cs.filter((k) => k !== c.key) : [...cs, c.key]))} title={c.auto ? "Found automatically in your data" : undefined}><i>{on ? "✓" : "+"}</i>{c.label}{c.auto && <em className="cx-auto">auto</em>}</button>;
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="cx-order">
                    <div className="cx-order-h"><b>Your file</b><em>{cols.length} {cols.length === 1 ? "column" : "columns"}, left to right</em></div>
                    {cols.map((k, i) => {
                      const c = colBy.get(k); if (!c) return null;
                      return (
                        <div className={`cx-ocol is-${c.src}`} key={k}>
                          <span className="cx-ocol-n">{i + 1}</span>
                          <span className="cx-ocol-l">{c.label}<em>{SRC_LABEL[c.src]}</em></span>
                          <button onClick={() => setCols((cs) => { const n = [...cs]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })} disabled={i === 0} aria-label="Move up">↑</button>
                          <button onClick={() => setCols((cs) => { const n = [...cs]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return n; })} disabled={i === cols.length - 1} aria-label="Move down">↓</button>
                          <button onClick={() => setCols((cs) => cs.filter((x) => x !== k))} aria-label="Remove">×</button>
                        </div>
                      );
                    })}
                    {!cols.length && <p className="cx-muted">Nothing chosen yet.</p>}
                  </div>
                </div>
              </>
            )}

            {/* ===== 4. DOWNLOAD ===== */}
            {step === "download" && (
              <>
                <Explain n={4} title="Check it and download" text="This is exactly what the file will contain. Pick Excel or CSV, name it and download." />
                <div className="cx-final">
                  <div className="cx-summary">
                    <div><b>{fmtN(matched.length)}</b><span>{noun}</span></div>
                    <div><b>{fmtN(rows.length)}</b><span>rows · {rowMode === root ? `one per ${one}` : `one per ${one} and ${rowMode}`}</span></div>
                    <div><b>{cols.length}</b><span>columns</span></div>
                  </div>
                  <div className="cx-preview">
                    <table>
                      <thead><tr>{table.columns.map((c, i) => <th key={i}>{c.label}</th>)}</tr></thead>
                      <tbody>{table.rows.slice(0, 15).map((r, i) => <tr key={i} style={{ ["--i" as string]: i } as CSSProperties}>{r.map((v, j) => <td key={j}>{show(v)}</td>)}</tr>)}</tbody>
                    </table>
                    {rows.length > 15 && <p className="cx-muted">…and {fmtN(rows.length - 15)} more rows in the file.</p>}
                  </div>
                  <div className="cx-out">
                    <div className="cx-seg is-big">
                      <button className={format === "xlsx" ? "is-on" : ""} onClick={() => setFormat("xlsx")}>Excel (.xlsx)</button>
                      <button className={format === "csv" ? "is-on" : ""} onClick={() => setFormat("csv")}>CSV</button>
                    </div>
                    <label className="cx-fname"><input value={fileName} onChange={(e) => setFileName(e.target.value)} aria-label="File name" /><span>.{format}</span></label>
                    <button className={`cx-download ${done ? "is-done" : ""}`} onClick={doExport} disabled={!rows.length || !cols.length}>
                      {done
                        ? <><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>Downloaded</>
                        : <><svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 19h14" /></svg>Download {fmtN(rows.length)} rows</>}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        <footer className="cx-foot">
          <span className={`cx-foot-note ${problem ? "is-warn" : ""}`}>{problem ?? (step === "who" ? `${fmtN(matched.length)} ${noun} selected` : step === "rows" ? `${fmtN(rows.length)} rows` : step === "columns" ? `${cols.length} columns chosen` : "Ready")}</span>
          <div className="cx-foot-actions">
            {idx > 0 ? <button className="cx-btn is-ghost" onClick={() => setStep(STEPS[idx - 1].key)}>Back</button> : <button className="cx-btn is-ghost" onClick={guard.requestClose}>Cancel</button>}
            {step !== "download" && <button className="cx-btn is-primary" disabled={!!problem || loading} onClick={() => setStep(STEPS[idx + 1].key)}>Next: {STEPS[idx + 1].label} →</button>}
            {step === "download" && <button className="cx-btn is-ghost" onClick={guard.requestClose}>Close</button>}
          </div>
        </footer>
      </div>
      {guard.prompt}
    </div>,
    document.body,
  );
}

/* ═══════════════════════════ small pieces ═══════════════════════════ */

function Explain({ n, title, text }: { n: number; title: string; text: string }) {
  return (
    <div className="cx-explain">
      <span className="cx-explain-n">{n}</span>
      <div><h3>{title}</h3><p>{text}</p></div>
    </div>
  );
}
const hue = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; };
const initials = (n: string) => n.split(" ").filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";
function useCount(target: number) {
  const [v, setV] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = from.current, t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / 500);
      const cur = start + (target - start) * (1 - Math.pow(1 - p, 3));
      from.current = cur; setV(cur);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return v;
}

/* ═══════════════════════════════════════════════════════════════════════
   MARKETING — saved lists of companies / contacts and e-mail campaigns
   (20_marketing.sql). Lists reuse the export conditions: any field of the
   contact, its companies and its deals, custom fields included. Campaigns
   are sent from the browser through a mail provider (Outlook / Microsoft 365
   for now), slowly enough to stay inside Exchange's limits.
   ═══════════════════════════════════════════════════════════════════════ */

type MkEntity = "contacts" | "companies";
interface MkGroup { id: string; match: "all" | "any"; conds: Cond[] }
interface MkDef { groups: MkGroup[]; groupsMatch: "any" | "all"; dealScope: "direct" | "company"; who: "all" | "one" }
interface MkList {
  id: string; name: string; description?: string | null; entity: MkEntity; kind: "dynamic" | "static";
  definition: MkDef; member_count?: number | null; created_at: string; updated_at: string;
  /** the folder it sits in, in Audiences (171_mk_list_folders.sql); null = none */
  folder?: string | null;
}
type MkStatus = "draft" | "scheduled" | "sending" | "paused" | "sent" | "cancelled";
interface MkCampaign {
  id: string; name: string; list_id: string | null; from_mailbox: string | null; reply_to: string | null;
  subject: string; body_html: string; status: MkStatus; scheduled_at: string | null; started_at: string | null; finished_at: string | null;
  stats: { total?: number; sent?: number; failed?: number; skipped?: number; queued?: number }; created_at: string; updated_at: string; created_by?: string | null;
  preheader?: string | null; track_opens?: boolean; track_clicks?: boolean; ai_brief?: string | null; tags?: string[];
  /** the Gmail / Outlook account (Settings › Integrations) it's sent from; null = your own Outlook connection (SQL 144) */
  sender_account?: string | null;
  /** the saved template it was started from, and its name then (168_mk_campaign_template_close.sql) */
  template_id?: string | null; template_name?: string | null;
  /** an automatic series' send (SQL 182/183): the series, sent by the server (no tab sends it), and its form (184) */
  recurring_id?: string | null; server_send?: boolean; form_id?: string | null;
  /** closed by hand: off the active lists, nothing more sent or tracked (SQL 168) */
  closed_at?: string | null;
  /** archived: off the campaigns list, its numbers kept; Campaigns › Archived restores it (SQL 172) */
  archived_at?: string | null;
}
/** One e-mail: through the connected account the campaign names, else your Outlook connection. */
const sendMailVia = (account: string | null | undefined, m: OutlookMail): Promise<OutlookMailResult & { pace?: number }> => (account ? sendFromAccount(account, m) : sendOutlookMail(m));
/** What "another address" needs, per kind of mailbox. */
const fromNote = (kind?: string) => kind === "gmail" ? "Add it first in Gmail › Settings › Accounts › “Send mail as” and confirm the e-mail Google sends."
  : kind === "ionos" ? "IONOS only sends as this mailbox or one of its aliases (IONOS › Email › Aliases)."
  : "In Microsoft 365, your user needs “Send as” on that mailbox.";
interface MkSend {
  id: string; campaign_id: string; contact_id: string | null; email: string; name: string | null; merge: Record<string, string>;
  status: "queued" | "claimed" | "sent" | "failed" | "skipped"; error: string | null; sent_at: string | null; claimed_at: string | null;
  opened_at?: string | null; open_count?: number; clicked_at?: string | null; click_count?: number; last_click_url?: string | null;
  replied_at?: string | null; bounced_at?: string | null; unsubscribed_at?: string | null;
}
interface MkUnsub { id: string; email: string; reason: string | null; source: string; created_at: string }
/** An e-mail kept to start campaigns from (109_mk_templates.sql). */
interface MkTemplate { id: string; name: string; subject: string; preheader: string | null; body_html: string; used_count: number; created_by: string | null; created_at: string; updated_at: string }
const NEEDS_TPL = "E-mail templates need 109_mk_templates.sql in Supabase.";
const tplMissing = (m: string) => /mk_templates|relation|schema cache|does not exist/i.test(m);
async function loadMkTemplates(): Promise<{ rows: MkTemplate[]; missing: boolean }> {
  const { data, error } = await supabase.from("mk_templates").select("*").order("updated_at", { ascending: false });
  if (error) return { rows: [], missing: tplMissing(error.message) };
  return { rows: (data ?? []) as MkTemplate[], missing: false };
}
async function saveMkTemplate(t: Partial<MkTemplate>): Promise<{ row: MkTemplate | null; error: string | null }> {
  const row = { name: t.name?.trim() || "Untitled template", subject: t.subject ?? "", preheader: t.preheader ?? null, body_html: t.body_html ?? "", updated_at: new Date().toISOString() };
  const res = t.id ? await supabase.from("mk_templates").update(row).eq("id", t.id).select("*").single() : await supabase.from("mk_templates").insert(row).select("*").single();
  return { row: (res.data as any) ?? null, error: res.error ? (tplMissing(res.error.message) ? NEEDS_TPL : res.error.message) : null };
}
async function deleteMkTemplate(id: string): Promise<string | null> {
  const { error } = await supabase.from("mk_templates").delete().eq("id", id);
  return error?.message ?? null;
}
/** The template a new campaign starts from (set by "Use" in Templates, taken by the composer once). */
let pendingTpl: MkTemplate | null = null;
/** the audience a new campaign starts with (Forms › Actions › Follow up by e-mail) */
let pendingList: string | null = null;
/** From the home: the list (or the unsubscribes) Audiences opens on. */
let homeAud: { list: string | null; unsubs: boolean } | null = null;
/** "New list" from the page's Actions menu: Audiences opens on a new list */
let audNew = false;
const takePendingTpl = () => { const t = pendingTpl; pendingTpl = null; if (t?.id) void supabase.from("mk_templates").update({ used_count: (t.used_count ?? 0) + 1 }).eq("id", t.id); return t; };
type RecState = "ok" | "no_email" | "invalid" | "opted_out" | "duplicate";
interface Recipient { key: string; contactId: string | null; name: string; email: string; company: string; state: RecState; merge: Record<string, string> }

const MK_MISSING = /relation|does not exist|schema cache|Could not find the table/i;
const EMAIL_RE = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[a-z]{2,}$/i;
const emptyDef = (): MkDef => ({ groups: [{ id: uid(), match: "all", conds: [] }], groupsMatch: "any", dealScope: "direct", who: "all" });
const STATE_LABEL: Record<RecState, string> = { ok: "Will receive it", no_email: "No e-mail", invalid: "Invalid e-mail", opted_out: "Unsubscribed", duplicate: "Same e-mail twice" };
const STATUS_LABEL: Record<MkStatus, string> = { draft: "Draft", scheduled: "Scheduled", sending: "Sending", paused: "Paused", sent: "Sent", cancelled: "Cancelled" };
const MERGE_FIELDS: { key: string; label: string }[] = [
  { key: "first_name", label: "First name" }, { key: "last_name", label: "Surname" }, { key: "full_name", label: "Full name" },
  { key: "company", label: "Company" }, { key: "position", label: "Position" }, { key: "city", label: "City" }, { key: "email", label: "E-mail" },
];
/* {{fields}} shown as chips in the editors (the e-mail itself keeps {{first_name}}) */
const MERGE_LABEL: Record<string, string> = { ...Object.fromEntries(MERGE_FIELDS.map((m) => [m.key, m.label])), unsubscribe_url: "Unsubscribe link", unsubscribe_email: "Unsubscribe e-mail" };
const mkChip = (k: string) => `<span class="mk-fld" contenteditable="false" data-f="${k}">${MERGE_LABEL[k] ?? k}</span>`;
// only in the text: a {{field}} inside a tag (a form link's href) stays as it is
const mkToChips = (h: string) => String(h ?? "").replace(/(<[^>]*>)|\{\{\s*([a-z_]+)\s*\}\}/gi, (m, tag, k) => (tag ? tag : MERGE_LABEL[String(k).toLowerCase()] ? mkChip(String(k).toLowerCase()) : m));
const mkFromChips = (h: string) => String(h ?? "").replace(/<span[^>]*data-f="([a-z_]+)"[^>]*>[\s\S]*?<\/span>/gi, "{{$1}}").replace(/\u200b/g, "");
const mkEsc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A field chip at the caret inside `root` (or at the end of its last paragraph), the caret after it. */
function mkInsertChip(root: HTMLElement, k: string) {
  const sel = window.getSelection();
  let r: Range;
  if (sel && sel.rangeCount && root.contains(sel.getRangeAt(0).commonAncestorContainer)) r = sel.getRangeAt(0);
  else { root.focus(); r = document.createRange(); r.selectNodeContents((root.lastElementChild as HTMLElement | null) && /^(P|DIV|LI|H[1-6])$/.test(root.lastElementChild!.tagName) ? root.lastElementChild! : root); r.collapse(false); }
  r.deleteContents();
  const tmp = document.createElement("span");
  tmp.innerHTML = mkChip(k);
  const chip = tmp.firstChild as Node;
  const after = document.createTextNode("\u200b");
  r.insertNode(after);
  r.insertNode(chip);
  r.setStartAfter(after); r.collapse(true);
  sel?.removeAllRanges(); sel?.addRange(r);
}
/** a one-line chip editor's text back to plain text with {{fields}} */
const mkLineText = (h: string) => mkFromChips(h).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** Text with {{fields}} as chips (lists, cards). */
function ChipText({ text, empty }: { text: string; empty?: string }) {
  if (!text) return <>{empty ?? ""}</>;
  const parts = String(text).split(/(\{\{\s*[a-z_]+\s*\}\})/gi);
  return <>{parts.map((p, i) => { const k = /^\{\{\s*([a-z_]+)\s*\}\}$/i.exec(p)?.[1]?.toLowerCase(); return k && MERGE_LABEL[k] ? <span key={i} className="mk-fld">{MERGE_LABEL[k]}</span> : <span key={i}>{p}</span>; })}</>;
}
const FOOTER_DEFAULT = "Recibes este correo porque mantienes una relación profesional con nosotros. Si no deseas recibir más comunicaciones, <a href=\"{{unsubscribe_url}}\">date de baja aquí</a> o responde con la palabra BAJA.";
const FOOT_A = "<!--mk-footer-->", FOOT_B = "<!--/mk-footer-->";
const splitBody = (html: string) => {
  const a = html.indexOf(FOOT_A), b = html.indexOf(FOOT_B);
  if (a < 0 || b < a) return { body: html, footer: FOOTER_DEFAULT };
  return { body: html.slice(0, a), footer: html.slice(a + FOOT_A.length, b).replace(/^<p[^>]*>|<\/p>$/g, "") };
};
const joinBody = (body: string, footer: string) =>
  `${body}${FOOT_A}<p style="margin-top:28px;padding-top:12px;border-top:1px solid #e3e8e5;font-size:11.5px;color:#8a9893">${footer}</p>${FOOT_B}`;
const escHtml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** {{first_name}} → the recipient's value (escaped in HTML). Unknown fields come out empty. */
const mergeText = (tpl: string, vals: Record<string, string>, html: boolean) =>
  tpl.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, k: string) => { const v = vals[k.toLowerCase()] ?? ""; return html ? escHtml(v) : v; });
/** A whole HTML document (a designed e-mail pasted or written as code): it's sent as it is, not wrapped. */
const isFullDoc = (h: string) => /<html[\s>]|<body[\s>]|<!doctype/i.test(h);
/** A designed e-mail with what the app adds: the preview line after <body>, the footer and the open pixel before </body>. */
function designedMail(doc: string, pre: string, pixel: string) {
  // the footer is kept after the document (joinBody): it goes inside its body
  const endHtml = doc.search(/<\/html>\s*/i);
  let tail = "";
  if (endHtml >= 0) { const m = /<\/html>\s*/i.exec(doc.slice(endHtml))!; tail = doc.slice(endHtml + m[0].length); doc = doc.slice(0, endHtml + m[0].length); }
  if (!/<body[\s>]/i.test(doc)) doc = `<!doctype html><html><head><meta charset="utf-8"></head><body>${doc}</body></html>`;
  doc = doc.replace(/<body([^>]*)>/i, (m) => m + pre);
  if (tail.trim()) tail = `<div style="max-width:640px;margin:18px auto 0;padding:0 16px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#8a9893">${tail}</div>`;
  return /<\/body>/i.test(doc) ? doc.replace(/<\/body>/i, `${tail}${pixel}</body>`) : doc + tail + pixel;
}
const emailHtml = (inner: string) =>
  `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1b1f1b;max-width:640px">${inner}</div>`;
const fmtWhen = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

/* ---------- the sender layer: one provider today, another (SendGrid, Brevo, Azure ECS…) can be plugged in later ---------- */
export interface MailProvider { id: string; label: string; perMinute: number; perDay: number; send: (m: OutlookMail) => Promise<OutlookMailResult> }
export const MAIL_PROVIDERS: Record<string, MailProvider> = {
  outlook: { id: "outlook", label: "Outlook · Microsoft 365", perMinute: 30, perDay: 10000, send: sendOutlookMail },
};
const PROVIDER = MAIL_PROVIDERS.outlook;
/** Word / Outlook-pasted markup Exchange can choke on ("UnknownError"): <o:p>, namespaced tags, conditional comments, Mso classes. */
const cleanMailHtml = (h: string) => h
  .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, "")
  .replace(/<\/?[a-z]+:[a-z0-9]+\b[^>]*>/gi, "")
  .replace(/\s+class="Mso[^"]*"/gi, "")
  .replace(/<p>\s*<\/p>/gi, "")
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
/** Microsoft's own hiccups (worth one more try a little later). */
const isTransientMail = (e: string | null) => !!e && /UnknownError|ServiceUnavailable|InternalServer|ServerBusy|TimeoutExpired|MailboxStoreUnavailable|\b50[0-4]\b|Microsoft server error/i.test(e);
/** A send error in words people can act on. */
const mailErrText = (e: string | null | undefined) => {
  if (!e) return "Failed";
  if (isTransientMail(e)) return "Microsoft server error — press Retry";
  if (/Connect Outlook/i.test(e)) return "Outlook wasn't connected";
  const m = /"message":"([^"]+)"/.exec(e);
  return m ? m[1] : e.replace(/^Graph error:\s*/, "").slice(0, 120);
};
const isThrottle = (e: string | null) => !!e && /429|throttl|too many|rate limit|MailboxConcurrency|ApplicationThrottled/i.test(e);

/* ---------- tracking: public links served by the edge function manage-users (64_marketing_hub.sql) ---------- */
const FN_URL = `${String((import.meta as any).env?.VITE_SUPABASE_URL ?? "").replace(/\/$/, "")}/functions/v1/manage-users`;
let trackPing: Promise<boolean> | null = null;
/** True once the tracking links answer (manage-users deployed with the marketing routes). */
function trackingReady(): Promise<boolean> {
  trackPing ??= fetch(`${FN_URL}?mk=ping`).then((r) => (r.ok ? r.json() : null)).then((j) => !!j?.mk).catch(() => false);
  return trackPing;
}
function useTrackingReady() {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => { let alive = true; void trackingReady().then((v) => { if (alive) setOk(v); }); return () => { alive = false; }; }, []);
  return ok;
}
const trackUrl = (kind: "o" | "c" | "u", sendId: string, u?: string) => `${FN_URL}?mk=${kind}&s=${sendId}${u ? `&u=${encodeURIComponent(u)}` : ""}`;
/** The e-mail one person gets: merge fields filled in, links tracked, the open pixel and the preview line. */
function buildMail(c: Pick<MkCampaign, "subject" | "body_html"> & Partial<Pick<MkCampaign, "preheader" | "track_opens" | "track_clicks">>,
  row: { id: string; merge: Record<string, string> }, o: { tracking: boolean; from: string }) {
  const unsub = o.tracking ? trackUrl("u", row.id) : `mailto:${o.from}?subject=BAJA`;
  const vals = { ...row.merge, unsubscribe_email: o.from, unsubscribe_url: unsub };
  let tpl = c.body_html;
  if (o.tracking && c.track_clicks !== false) {
    tpl = tpl.replace(/(<a\b[^>]*?\bhref=")([^"]+)(")/gi, (m, a: string, href: string, z: string) => {
      const raw = href.replace(/&amp;/g, "&");
      if (!/^https?:\/\//i.test(raw) || raw.includes("{{") || raw.startsWith(FN_URL)) return m;
      return a + escHtml(trackUrl("c", row.id, raw)) + z;
    });
  }
  const pre = c.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all">${escHtml(mergeText(c.preheader, vals, false))}</div>` : "";
  const pixel = o.tracking && c.track_opens !== false ? `<img src="${trackUrl("o", row.id)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;outline:none">` : "";
  const subject = mergeText(c.subject, vals, false).replace(/\s+/g, " ").trim();
  if (isFullDoc(tpl)) return { subject, html: cleanMailHtml(designedMail(mergeText(tpl, vals, true), pre, pixel)) };
  return { subject, html: emailHtml(cleanMailHtml(pre + mergeText(tpl, vals, true) + pixel)) };
}
/** Saves a campaign; before 64_marketing_hub.sql the newer columns are left out. */
const NEW_CAMPAIGN_COLS = ["preheader", "track_opens", "track_clicks", "ai_brief", "tags", "template_id", "template_name", "closed_at"];
async function saveCampaignRow(row: Record<string, unknown>, id?: string | null): Promise<{ id: string | null; error: string | null }> {
  const go = async (r: Record<string, unknown>) => (id
    ? supabase.from("marketing_campaigns").update(r).eq("id", id).select("id").maybeSingle()
    : supabase.from("marketing_campaigns").insert({ status: "draft", ...r }).select("id").single());
  let res: any = await go(row);
  if (res.error && /column|schema cache/i.test(res.error.message)) {
    const r2 = { ...row }; NEW_CAMPAIGN_COLS.forEach((k) => delete r2[k]);
    res = await go(r2);
  }
  if (res.error) return { id: null, error: res.error.message };
  return { id: id ?? (res.data as any)?.id ?? null, error: null };
}

/* ---------- AI writer (edge function proposal-ai, action marketing_write) ---------- */
type AiResult<T> = { ok: true; data: T } | { ok: false; error: string };
async function aiWrite<T = any>(body: Record<string, unknown>): Promise<AiResult<T>> {
  try {
    const { data, error } = await supabase.functions.invoke("proposal-ai", { body: { action: "marketing_write", ...body } });
    if (error) {
      let msg = error.message;
      try { const j = await (error as any).context?.json?.(); if (j?.error === "no_key") return { ok: false, error: "AI isn't set up yet: add the ANTHROPIC_API_KEY secret in Supabase." }; msg = j?.error ?? j?.message ?? msg; } catch { /* keep the message */ }
      return { ok: false, error: /not found|404|failed to send|fetch/i.test(msg) ? "AI isn't available yet: deploy the proposal-ai function." : msg };
    }
    if ((data as any)?.error) return { ok: false, error: String((data as any).error) };
    return { ok: true, data: data as T };
  } catch (e: any) { return { ok: false, error: e?.message ?? "AI unavailable." }; }
}
const AI_TONES = [
  { value: "professional and warm", label: "Professional & warm" }, { value: "direct and concise", label: "Direct & concise" },
  { value: "friendly and close", label: "Friendly" }, { value: "expert and insightful", label: "Expert" }, { value: "enthusiastic", label: "Enthusiastic" },
];
const AI_LANGS = [{ value: "es", label: "Spanish" }, { value: "en", label: "English" }, { value: "ca", label: "Catalan" }];

/* ---------- social networks ---------- */
type Net = "linkedin" | "instagram" | "facebook" | "x" | "tiktok" | "threads" | "youtube";
const NETS: Record<Net, { label: string; short: string; color: string; limit: number; share?: (text: string, link: string) => string; home: string }> = {
  linkedin: { label: "LinkedIn", short: "in", color: "#0a66c2", limit: 3000, home: "https://www.linkedin.com/feed/", share: (t) => `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(t)}` },
  instagram: { label: "Instagram", short: "IG", color: "#d62976", limit: 2200, home: "https://www.instagram.com/" },
  facebook: { label: "Facebook", short: "f", color: "#1877f2", limit: 63206, home: "https://www.facebook.com/", share: (_t, l) => (l ? `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(l)}` : "https://www.facebook.com/") },
  x: { label: "X", short: "X", color: "#14171a", limit: 280, home: "https://x.com/", share: (t) => `https://x.com/intent/post?text=${encodeURIComponent(t)}` },
  tiktok: { label: "TikTok", short: "TT", color: "#ee1d52", limit: 2200, home: "https://www.tiktok.com/upload" },
  threads: { label: "Threads", short: "@", color: "#3d3d3d", limit: 500, home: "https://www.threads.net/", share: (t) => `https://www.threads.net/intent/post?text=${encodeURIComponent(t)}` },
  youtube: { label: "YouTube", short: "YT", color: "#e62117", limit: 5000, home: "https://studio.youtube.com/" },
};
const NET_KEYS = Object.keys(NETS) as Net[];
type PostStatus = "idea" | "draft" | "scheduled" | "published" | "failed" | "cancelled";
const POST_STATUS: Record<PostStatus, string> = { idea: "Idea", draft: "Draft", scheduled: "Scheduled", published: "Published", failed: "Failed", cancelled: "Cancelled" };
interface PostResult { url?: string; impressions?: number; likes?: number; comments?: number; shares?: number; clicks?: number;
  /** published by itself (marketing-hub, LinkedIn): when, or why it couldn't */
  auto_at?: string | null; auto_error?: string | null; urn?: string }
interface MkPost {
  id: string; title: string | null; body: string; variants: Record<string, { text?: string }>; networks: Net[];
  media: { url: string; kind: "image" | "video"; alt?: string }[]; link_url: string | null; status: PostStatus;
  scheduled_at: string | null; published_at: string | null; results: Record<string, PostResult>; series: string | null;
  source: string; ai_brief?: string | null; created_at: string; updated_at: string;
  /** { linkedin: <connected account id> } — publishes by itself at its time (SQL 144) */
  auto_accounts?: Record<string, string>;
  /** "@name" in the text tagged on LinkedIn (SQL 146) */
  mentions?: PostMention[];
  /** the link's own card: title, picture… (SQL 146) */
  link_preview?: LinkPreview | null;
  /** a folder of the team's own (SQL 176): by type, campaign, theme… */
  folder?: string | null;
}
interface MkAccount { id: string; network: Net; name: string; handle: string | null; kind: string; status: string }
const postText = (p: Pick<MkPost, "body" | "variants">, n: Net) => (p.variants?.[n]?.text ?? "").trim() || p.body;
const postWhen = (p: MkPost) => p.status === "published" ? p.published_at ?? p.scheduled_at : p.scheduled_at;
/** "Tue 2 Dec · 09:00" */
const fmtPostDay = (iso: string) => { const d = new Date(iso); return `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} · ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`; };
const isDue = (p: MkPost) => p.status === "scheduled" && !!p.scheduled_at && new Date(p.scheduled_at).getTime() <= Date.now();
const blankPost = (at?: string | null): MkPost => ({
  id: "", title: "", body: "", variants: {}, networks: ["linkedin"], media: [], link_url: null, status: at ? "scheduled" : "draft",
  scheduled_at: at ?? null, published_at: null, results: {}, series: null, source: "manual", created_at: "", updated_at: "",
});
async function savePostRow(p: Partial<MkPost>, id?: string | null): Promise<{ id: string | null; error: string | null }> {
  const row: Record<string, unknown> = { ...p, updated_at: new Date().toISOString() };
  delete row.id; delete row.created_at;
  const res: any = id
    ? await supabase.from("marketing_posts").update(row).eq("id", id).select("id").maybeSingle()
    : await supabase.from("marketing_posts").insert(row).select("id").single();
  if (res.error) return { id: null, error: MK_MISSING.test(res.error.message) ? "Run 64_marketing_hub.sql in Supabase to save posts." : res.error.message };
  return { id: id ?? (res.data as any)?.id ?? null, error: null };
}
/** Local date + time → ISO. */
const atISO = (d: string, t: string) => new Date(`${d}T${t || "09:00"}:00`).toISOString();
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hhmm = (iso: string | null | undefined) => (iso ? new Date(iso).toTimeString().slice(0, 5) : "");
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
const fmtPct = (a: number, b: number) => (b > 0 ? `${pct(a, b).toLocaleString("es-ES")}%` : "—");

/** A small CSV reader: quotes, commas or semicolons, line breaks inside quotes. */
function parseCsv(text: string): string[][] {
  const first = text.split(/\r?\n/)[0] ?? "";
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ";" : (first.includes("\t") ? "\t" : ",");
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** The network mark: its colour and a short label. */
function NetBadge({ n, size = "md", off = false }: { n: Net; size?: "sm" | "md" | "lg" | "xl"; off?: boolean }) {
  const m = NETS[n], b = BRANDS[n];
  return (
    <i className={`mkh-net is-${size} is-${n} ${off ? "is-off" : ""} ${b ? "has-logo" : ""}`} style={{ ["--n" as string]: m.color } as CSSProperties} title={m.label} aria-label={m.label}>
      {b ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d={b.path} fill="currentColor" /></svg> : m.short}
    </i>
  );
}

/* ---------- data ---------- */
/**
 * Every row of a marketing table — all of them or an error, never a list cut short: each page is retried,
 * then the whole read once more (a page that failed used to end the read quietly, and an audience came out short).
 * `failed`: it still couldn't be read (the caller keeps what it had and says so).
 */
async function mkAll<T = any>(table: string, cols = "*", filter?: (q: any) => any, orderBy: string[] = ["id"]): Promise<{ rows: T[]; missing: boolean; failed?: boolean }> {
  const read = () => pagedAll<T>((count) => {
    let q = supabase.from(table).select(cols, count ? { count: "exact" } : undefined);
    if (filter) q = filter(q);
    orderBy.forEach((o) => { q = q.order(o); });
    return q;
  }, "every");
  let err: any = null;
  for (let a = 0; a < 2; a++) {
    try { return { rows: await read(), missing: false }; } catch (e: any) {
      err = e;
      if (MK_MISSING.test(String(e?.message ?? e))) return { rows: [], missing: true };
      if (a === 0) await new Promise((r) => setTimeout(r, 1200));
    }
  }
  console.warn(`[marketing] ${table} could not be read in full:`, err?.message ?? err);
  return { rows: [], missing: false, failed: true };
}
interface MkWorld { contacts: Contact[]; companies: Company[]; contactFields: ContactField[]; trackings: Tracking[]; extra: ExportExtra; touch?: LastTouch; partial?: boolean }
/** The CRM the marketing tools read (every contact, company, deal…): kept for a few minutes, so coming back to Marketing is instant. */
let mkWorldCache: { at: number; p: Promise<MkWorld> } | null = null;
const MK_WORLD_TTL = 5 * 60_000;
/** Younger than this, the cached CRM is used as it is; older, it shows at once and is read again behind it. */
const MK_WORLD_FRESH = 45_000;
function marketingWorld(fresh = false, lenient = false): Promise<MkWorld> {
  if (!fresh && mkWorldCache && Date.now() - mkWorldCache.at < MK_WORLD_TTL) return mkWorldCache.p;
  const p = loadMarketingWorld(lenient);
  mkWorldCache = { at: Date.now(), p };
  p.catch(() => { mkWorldCache = null; });
  return p;
}
/** When we were last in touch with everyone: read after the rest (only some list rules and columns need it). */
const mkTouchCache = new WeakMap<MkWorld, Promise<LastTouch | undefined>>();
function marketingTouch(w: MkWorld): Promise<LastTouch | undefined> {
  if (w.touch) return Promise.resolve(w.touch);
  if (!mkTouchCache.has(w)) mkTouchCache.set(w, loadLastTouch(w.contacts, w.trackings).catch(() => undefined));
  return mkTouchCache.get(w)!;
}
async function loadMarketingWorld(lenient = false): Promise<MkWorld> {
  const [ct, links, cos, cf, w] = await Promise.all([
    mkAll<any>("contacts"), mkAll<any>("company_contacts", "contact_id, company_id"), mkAll<any>("companies"),
    listContactFields().catch(() => [] as ContactField[]), loadExportWorld(),
  ]);
  // half a CRM would make every audience short without saying so: fail, and the page reads it again
  if (!lenient && (ct.failed || links.failed || cos.failed || w.incomplete)) throw new Error("The contacts could not be read in full.");
  const by: Record<string, string[]> = {};
  links.rows.forEach((l: any) => { (by[l.contact_id] ??= []).push(l.company_id); });
  const contacts = ct.rows.map((r: any) => ({ ...r, companyIds: by[r.id] ?? [] })) as Contact[];
  return {
    contacts,
    companies: (cos.rows as Company[]).sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""))),
    contactFields: cf, trackings: w.trackings, extra: w.extra,
    partial: !!(ct.failed || links.failed || cos.failed || w.incomplete),
  };
}

/**
 * When we were last in touch with each contact and company — whatever recorded it:
 *  • meetings (calendar): with the contact, with the company, or on one of its deals
 *  • calendar blocks linked to a contact or a company (a call, a follow-up…)
 *  • e-mails in the synced mailboxes, sent to or received from the contact
 *  • contacts logged on a client (Clients → Last contacted), matched by the person's name
 * Only what already happened counts. Campaign e-mails are kept apart (Last campaign e-mail).
 */
async function loadLastTouch(contacts: Contact[], deals: Tracking[]): Promise<LastTouch> {
  const now = Date.now() + 60_000;
  const contact: Record<string, string> = {}, company: Record<string, string> = {}, campaign: Record<string, string> = {};
  const contactHow: Record<string, string> = {}, companyHow: Record<string, string> = {};
  const put = (m: Record<string, string>, hm: Record<string, string>, id: string | null | undefined, at: string | null | undefined, how: string) => {
    if (!id || !at) return;
    const t = new Date(at).getTime();
    if (!Number.isFinite(t) || t > now) return;
    const iso = new Date(t).toISOString();
    if (!m[id] || iso > m[id]) { m[id] = iso; hm[id] = how; }
  };
  const touchContact = (id: string | null | undefined, at: string | null | undefined, how: string) => {
    put(contact, contactHow, id, at, how);
    const c = id ? byId.get(id) : null;
    (c?.companyIds ?? []).forEach((co) => put(company, companyHow, co, at, how));
  };
  const byId = new Map(contacts.map((c) => [c.id as string, c]));
  const byMail = new Map<string, string>();
  contacts.forEach((c) => { const e = String(c.email ?? "").trim().toLowerCase(); if (e && !byMail.has(e)) byMail.set(e, c.id as string); });
  const byName = new Map<string, string[]>();
  contacts.forEach((c) => { const n = norm(fullName(c)); if (n) byName.set(n, [...(byName.get(n) ?? []), c.id as string]); });
  const dealById = new Map(deals.map((d) => [d.id, d]));
  const hm = (min: any) => { const n = Number(min) || 0; return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`; };
  const safe = async <T,>(p: Promise<{ rows: T[] }>) => (await p.catch(() => ({ rows: [] as T[] }))).rows;

  const [ce, mc, mail, log, cl, ms] = await Promise.all([
    safe(mkAll<any>("calendar_entries", "id, kind, entry_date, start_min, company_id, contact_id, tracking_id", (q) => q.or("company_id.not.is.null,contact_id.not.is.null,tracking_id.not.is.null"))),
    safe(mkAll<any>("meeting_contacts", "meeting_id, contact_id", undefined, ["meeting_id", "contact_id"])),
    safe(mkAll<any>("ticket_mail_messages", "direction, from_email, to_recipients, received_at")),
    safe(mkAll<any>("client_contacts_log", "client_id, contacted_at, contact_name, channel")),
    safe(mkAll<any>("clients", "id, company_id")),
    safe(mkAll<any>("marketing_sends", "contact_id, sent_at, status", (q) => q.eq("status", "sent"))),
  ]);

  // calendar: meetings and linked blocks
  const atOf = new Map<string, string>();
  ce.forEach((e: any) => {
    if (!e.entry_date) return;
    const at = `${e.entry_date}T${hm(e.start_min)}:00`;
    atOf.set(e.id, at);
    const how = e.kind === "meeting" ? "meeting" : "call / follow-up";
    if (e.contact_id) touchContact(e.contact_id, at, how);
    if (e.company_id) put(company, companyHow, e.company_id, at, how);
    const d = e.tracking_id ? dealById.get(e.tracking_id) : null;
    if (d && e.kind === "meeting") put(company, companyHow, d.company_id, at, "meeting");
  });
  mc.forEach((m: any) => touchContact(m.contact_id, atOf.get(m.meeting_id), "meeting"));

  // e-mails in the synced mailboxes
  mail.forEach((m: any) => {
    if (m.direction === "in") { const id = byMail.get(String(m.from_email ?? "").trim().toLowerCase()); touchContact(id, m.received_at, "e-mail"); return; }
    (Array.isArray(m.to_recipients) ? m.to_recipients : []).forEach((r: any) => { const id = byMail.get(String(r?.email ?? r ?? "").trim().toLowerCase()); touchContact(id, m.received_at, "e-mail"); });
  });

  // contacts logged on a client
  const clientCo = new Map(cl.map((c: any) => [c.id, c.company_id]));
  log.forEach((l: any) => {
    const co = clientCo.get(l.client_id);
    const how = String(l.channel ?? "").toLowerCase() || "logged contact";
    if (co) put(company, companyHow, co, l.contacted_at, how);
    const ids = byName.get(norm(l.contact_name)) ?? [];
    // the person with that name at that company (or the only one with that name)
    const pick = ids.find((id) => !co || (byId.get(id)?.companyIds ?? []).includes(co)) ?? (ids.length === 1 ? ids[0] : null);
    if (pick) put(contact, contactHow, pick, l.contacted_at, how);
  });

  // campaign e-mails (kept apart)
  ms.forEach((s: any) => { if (s.contact_id && s.sent_at && (!campaign[s.contact_id] || s.sent_at > campaign[s.contact_id])) campaign[s.contact_id] = s.sent_at; });
  return { contact, company, campaign, contactHow, companyHow };
}

/** Lookups + the field catalogue for one kind of row (contacts or companies). */
function useMkEngine(w: MkWorld | null) {
  return useMemo(() => makeMkEngine(w), [w]);
}
/** The list engine for a CRM world (the same rules run on the server: 155_mk_list_engine.sql). */
function makeMkEngine(w: MkWorld | null) {
  {
    if (!w) return null;
    const companyById = new Map(w.companies.map((c) => [c.id as string, c]));
    const dealsByContact = new Map<string, Tracking[]>();
    w.trackings.forEach((t) => t.contactIds.forEach((cid) => { const a = dealsByContact.get(cid) ?? []; a.push(t); dealsByContact.set(cid, a); }));
    const dealsByCompany: Record<string, Tracking[]> = {};
    w.trackings.forEach((t) => { if (t.company_id) (dealsByCompany[t.company_id] ??= []).push(t); });
    const contactsByCompany = new Map<string, Contact[]>();
    w.contacts.forEach((c) => c.companyIds.forEach((id) => { const a = contactsByCompany.get(id) ?? []; a.push(c); contactsByCompany.set(id, a); }));
    const x = w.extra;
    const catalog = (root: Root) => buildCatalog({
      contacts: w.contacts, companies: w.companies, deals: w.trackings, contactFields: w.contactFields as any, companyFields: x.companyFields as any, dealFields: x.dealFields as any,
      people: x.people, former: x.former, pipelines: x.pipelines, phases: x.phases, products: x.products,
      clientCompanyIds: x.rel?.clientCompanyIds ?? new Set(), clientContactIds: x.rel?.clientContactIds ?? new Set(),
      contactAssignees: x.contactAssignees, companyAssignees: x.companyAssignees, owners: x.owners, team: x.team,
      dealProducts: x.dealProducts, dealTotals: x.dealTotals, phaseHistory: x.phaseHistory, phaseEntered: x.phaseEntered, dealsByCompany, imports: x.imports, root,
      lastTouch: w.touch,
    });
    const fields = { contact: catalog("contact"), company: catalog("company") };
    const fieldBy = { contact: new Map(fields.contact.map((f) => [f.key, f])), company: new Map(fields.company.map((f) => [f.key, f])) };
    const ctxOf = (root: Root, r: any, scope: "direct" | "company"): Ctx => {
      if (root === "company") {
        const cts = contactsByCompany.get(r.id as string) ?? [];
        const direct = dealsByCompany[r.id as string] ?? [];
        const deals = scope === "company" ? [...new Map([...direct, ...cts.flatMap((ct) => dealsByContact.get(ct.id as string) ?? [])].map((d) => [d.id, d])).values()] : direct;
        return { c: r, cos: [r], cts, deals };
      }
      const c = r as Contact;
      const cos = c.companyIds.map((id) => companyById.get(id)).filter(Boolean) as Company[];
      const direct = dealsByContact.get(c.id as string) ?? [];
      const deals = scope === "company" ? [...new Map([...direct, ...cos.flatMap((co) => dealsByCompany[co.id as string] ?? [])].map((d) => [d.id, d])).values()] : direct;
      return { c, cos, deals };
    };
    /** The records a dynamic list picks: groups joined with OR (or AND), conditions inside a group with its own all / any. */
    const evaluate = (entity: MkEntity, def: MkDef): any[] => {
      const root: Root = entity === "companies" ? "company" : "contact";
      const records: any[] = entity === "companies" ? w.companies : w.contacts;
      const groups = def.groups.map((g) => ({ g, active: g.conds.filter((c) => condReady(fieldBy[root].get(c.field), c)).map((c) => ({ f: fieldBy[root].get(c.field)!, c })) }))
        .filter((x) => x.active.length);
      if (!groups.length) return records;
      const same = { company: true, deal: true, contact: true };
      return records.filter((r) => {
        const ctx = ctxOf(root, r, def.dealScope);
        const hits = groups.map((x) => contactMatches(ctx, x.active, x.g.match, same, inPeriod));
        return def.groupsMatch === "all" ? hits.every(Boolean) : hits.some(Boolean);
      });
    };
    /** Who gets the e-mail: the contacts themselves, or the contacts of the companies (all, or one per company). */
    const recipients = (entity: MkEntity, rows: any[], who: "all" | "one", optOut: Set<string>): Recipient[] => {
      const people: { c: Contact; co: Company | null }[] = [];
      if (entity === "contacts") rows.forEach((c: Contact) => people.push({ c, co: companyById.get(c.companyIds[0]) ?? null }));
      else rows.forEach((co: Company) => {
        const cts = contactsByCompany.get(co.id as string) ?? [];
        if (who === "one") {
          const pick = cts.find((c) => c.is_billing && EMAIL_RE.test(String(c.email ?? "").trim())) ?? cts.find((c) => EMAIL_RE.test(String(c.email ?? "").trim())) ?? cts[0];
          if (pick) people.push({ c: pick, co });
        } else cts.forEach((c) => people.push({ c, co }));
      });
      const seen = new Set<string>();
      return people.map(({ c, co }) => {
        const email = String(c.email ?? "").trim();
        const low = email.toLowerCase();
        const name = fullName(c) || email;
        const state: RecState = !email ? "no_email" : !EMAIL_RE.test(email) ? "invalid"
          : ((c as any).marketing_opt_out || optOut.has(low)) ? "opted_out" : seen.has(low) ? "duplicate" : "ok";
        if (state === "ok") seen.add(low);
        const coName = co?.name ?? "";
        return {
          key: `${c.id}|${co?.id ?? ""}`, contactId: (c.id as string) ?? null, name, email, company: coName, state,
          merge: {
            first_name: c.first_name ?? "", last_name: c.last_name ?? "", full_name: fullName(c), email,
            company: coName, position: c.position ?? "", city: c.city ?? (co as any)?.city ?? "",
          },
        };
      });
    };
    return { fields, fieldBy, evaluate, recipients, companyById, contactsByCompany };
  }
}
type MkEngine = NonNullable<ReturnType<typeof makeMkEngine>>;

/** The records of a saved list right now (dynamic: its conditions; static: its members). */
function listRecords(eng: MkEngine, w: MkWorld, l: Pick<MkList, "entity" | "kind" | "definition">, members: Map<string, string[]>, id?: string): any[] {
  if (l.kind === "static") {
    const ids = new Set(members.get(id ?? "") ?? []);
    return (l.entity === "companies" ? w.companies : w.contacts).filter((r: any) => ids.has(r.id));
  }
  return eng.evaluate(l.entity, l.definition ?? emptyDef());
}

/* ---------- a two-step button for anything that can't be undone ---------- */
function MkConfirm({ label, ask = "Sure?", yes = "Yes", onYes, className = "", disabled }: { label: React.ReactNode; ask?: string; yes?: string; onYes: () => void; className?: string; disabled?: boolean }) {
  const [on, setOn] = useState(false);
  if (!on) return <button className={`mk-btn ${className}`} disabled={disabled} onClick={() => setOn(true)}>{label}</button>;
  return (
    <span className="mk-ask">{ask}
      <button className="mk-btn is-danger is-sm" onClick={() => { setOn(false); onYes(); }}>{yes}</button>
      <button className="mk-btn is-ghost is-sm" autoFocus onClick={() => setOn(false)}>Keep</button>
    </span>
  );
}

const MkIco = {
  list: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M8 6h12M8 12h12M8 18h12" /><circle cx="4" cy="6" r="1" /><circle cx="4" cy="12" r="1" /><circle cx="4" cy="18" r="1" /></svg>,
  send: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" /></svg>,
  stop: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M5.6 5.6l12.8 12.8" /></svg>,
  people: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3.2" /><path d="M3.5 20a5.5 5.5 0 0 1 11 0" /><circle cx="17.5" cy="9" r="2.4" /><path d="M16 14.2a4.8 4.8 0 0 1 4.5 4.8" /></svg>,
  building: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="3" width="10" height="18" rx="1.5" /><path d="M14 8h6v13H4M7.5 7h3M7.5 11h3M7.5 15h3" /></svg>,
  plus: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>,
  pause: <svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2" /><rect x="14" y="5" width="4" height="14" rx="1.2" /></svg>,
  play: <svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.8v14.4a1 1 0 0 0 1.5.86l11.6-7.2a1 1 0 0 0 0-1.72L8.5 3.94A1 1 0 0 0 7 4.8z" /></svg>,
  dl: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 19h14" /></svg>,
  mail: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></svg>,
  megaphone: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 10v4a1 1 0 0 0 1 1h2l5 4V5L7 9H5a1 1 0 0 0-1 1z" /><path d="M16 9.5a3.5 3.5 0 0 1 0 5M18.5 7a7 7 0 0 1 0 10" /></svg>,
  db: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" /><path d="M4.5 5.5v6.5c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V5.5M4.5 12v6.5c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V12" /></svg>,
  copy: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></svg>,
  check: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>,
  search: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>,
  back: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>,
  arrow: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>,
  clock: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>,
  shield: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" /><path d="M9.5 12l2 2 3.5-3.5" /></svg>,
  user: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="3.6" /><path d="M5 20a7 7 0 0 1 14 0" /></svg>,
  swap: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 4L3 8l4 4" /><path d="M3 8h13" /><path d="M17 20l4-4-4-4" /><path d="M21 16H8" /></svg>,
  archive: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="5" rx="1.5" /><path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9" /><path d="M10 13h4" /></svg>,
  unarchive: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="5" rx="1.5" /><path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9" /><path d="M12 17v-5" /><path d="M9.5 14.5L12 12l2.5 2.5" /></svg>,
  folder: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.6l2 2.2H18a2.5 2.5 0 0 1 2.5 2.5v7.8A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5z" /></svg>,
  folderPlus: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.6l2 2.2H18a2.5 2.5 0 0 1 2.5 2.5v7.8A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5z" /><path d="M12 10.5v6M9 13.5h6" /></svg>,
  chev: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>,
  deal: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="7" width="17" height="12.5" rx="2.5" /><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" /><path d="M3.5 12.5h17" /></svg>,
  spark: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z" /></svg>,
};

/** The page's tabs: an icon each, the label of the open one (and of the one under the pointer) slides out; the green pill follows. */
function MkTabs<T extends string>({ value, options, onChange }: { value: T; options: { value: T; ico: React.ReactNode; label: string; count?: number }[]; onChange: (v: T) => void }) {
  const wrap = useRef<HTMLDivElement | null>(null);
  const [ink, setInk] = useState<{ x: number; w: number } | null>(null);
  const measure = () => {
    const el = wrap.current?.querySelector<HTMLElement>(`[data-v="${CSS.escape(value)}"]`);
    if (el) setInk((cur) => (cur && cur.x === el.offsetLeft && cur.w === el.offsetWidth ? cur : { x: el.offsetLeft, w: el.offsetWidth }));
  };
  useLayoutEffect(() => { measure(); });
  useEffect(() => {
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => measure()) : null;
    if (ro && wrap.current) { ro.observe(wrap.current); wrap.current.querySelectorAll("button").forEach((b) => ro.observe(b)); }
    return () => ro?.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={wrap} className="mkt" role="tablist" aria-label="Marketing">
      {ink && <i className="mkt-ink" style={{ transform: `translateX(${ink.x}px)`, width: ink.w }} />}
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" data-v={o.value} aria-selected={value === o.value} aria-label={o.label} title={o.label}
          className={`mkt-tab ${value === o.value ? "is-on" : ""}`} onClick={() => onChange(o.value)}>
          {o.ico}<span className="mkt-l"><span>{o.label}</span></span>{o.count != null && <em>{o.count}</em>}
        </button>
      ))}
    </div>
  );
}

/** The section's pages, as one pill with a menu (E-mail › Campaigns / Templates / Audiences…). */
function MkSubPick({ items, label }: { items: { k: string; ico: React.ReactNode; label: string; hint: string; count?: number; on: boolean; pick: () => void }[]; label: string }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  const cur = items.find((i) => i.on) ?? items[0];
  return (
    <div className={`mks-pick ${open ? "is-open" : ""}`} ref={wrap}>
      <button type="button" className="mks-pick-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} title={`${label}: what to show`}>
        <span className="mks-pick-ico">{cur.ico}</span><b>{cur.label}</b>{cur.count != null && <em>{cur.count}</em>}
        <svg className="mks-pick-car" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="mks-pick-menu" role="menu" aria-label={label}>
          {items.map((i, n) => (
            <button key={i.k} type="button" role="menuitemradio" aria-checked={i.on} className={i.on ? "is-on" : ""} style={{ ["--i" as string]: n } as CSSProperties}
              onClick={() => { setOpen(false); if (!i.on) i.pick(); }}>
              <span className="mks-pick-tile">{i.ico}</span>
              <span className="mks-pick-t"><b>{i.label}{i.count != null && <em>{i.count}</em>}</b><i>{i.hint}</i></span>
              {i.on && <span className="mks-pick-ok">{MkIco.check}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A segmented control whose white "ink" slides to the chosen option. */
function MkSeg<T extends string>({ value, options, onChange, dark = false, size = "md" }: {
  value: T; options: { value: T; label: React.ReactNode; count?: number }[]; onChange: (v: T) => void; dark?: boolean; size?: "sm" | "md";
}) {
  const wrap = useRef<HTMLDivElement | null>(null);
  const [ink, setInk] = useState<{ x: number; w: number } | null>(null);
  const measure = () => {
    const el = wrap.current?.querySelector<HTMLElement>(`[data-v="${CSS.escape(value)}"]`);
    if (el) setInk({ x: el.offsetLeft, w: el.offsetWidth });
  };
  useEffect(() => { measure(); }, [value, options.map((o) => `${o.value}${o.count ?? ""}`).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => measure()) : null;
    if (ro && wrap.current) ro.observe(wrap.current);
    return () => ro?.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={wrap} className={`mk-seg ${dark ? "is-dark" : ""} is-${size}`} role="tablist">
      {ink && <i className="mk-seg-ink" style={{ transform: `translateX(${ink.x}px)`, width: ink.w }} />}
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" data-v={o.value} aria-selected={value === o.value} className={value === o.value ? "is-on" : ""} onClick={() => onChange(o.value)}>
          {o.label}{o.count != null && <em>{o.count}</em>}
        </button>
      ))}
    </div>
  );
}

/* ═══════════════════════════ the page ═══════════════════════════ */
type MhTab = "agent" | "prospect" | "inbound" | "overview" | "email" | "social" | "calendar" | "audiences" | "forms" | "website" | "ads" | "workflows" | "series";
/** The bar's four sections; each holds a few pages (the drop-down beside the tabs). */
type MhTop = "agent" | "overview" | "email" | "social" | "ads" | "landing";
const TOP_OF: Record<MhTab, MhTop> = { agent: "agent", prospect: "agent", inbound: "agent", overview: "overview", email: "email", audiences: "email", workflows: "email", series: "agent", social: "social", calendar: "social", ads: "ads", forms: "landing", website: "landing" };
/** What the AI of an automatic series knows of the CRM: the company, the exact values of the fields it can pick an
 *  audience on (as Base's brainEngine catalogOf), the lists, templates and senders. Saved on the series (mk_recurring.context). */
function seriesContext(me: { company: string }, w: MkWorld | null, lists: MkList[], senders: string[]) {
  const top = (xs: unknown[], n: number) => { const m = new Map<string, number>(); xs.forEach((v) => { const t = String(v ?? "").trim(); if (t) m.set(t, (m.get(t) ?? 0) + 1); }); return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k); };
  const ct = (w?.contacts ?? []) as any[], co = (w?.companies ?? []) as any[];
  return {
    company: me.company || null,
    catalog: {
      position: top(ct.map((c) => c.position), 60), country: top(ct.map((c) => c.country), 30), city: top(ct.map((c) => c.city), 40), language: top(ct.map((c) => c.language), 12),
      sector: top(co.map((c) => c.sector), 40), relationship: top(co.flatMap((c) => (Array.isArray(c.relationship) ? c.relationship : [c.relationship])), 20), source: top(co.map((c) => c.source), 20),
    },
    lists: lists.slice(0, 80).map((l) => ({ id: l.id, name: l.name, kind: l.kind, entity: l.entity, size: l.member_count ?? null })),
    senders,
  };
}
const TOP_FIRST: Record<MhTop, MhTab> = { agent: "agent", overview: "overview", email: "email", social: "social", ads: "ads", landing: "forms" };
type EmView = "campaigns" | "templates";
/** what Marketing's other tabs know of the forms (Overview, the e-mail composer) */
type MkFormLite = Pick<MkForm, "id" | "name" | "token" | "status" | "response_count" | "last_response_at" | "settings" | "fields">;
interface CampAgg { total: number; sent: number; failed: number; opened: number; clicked: number; replied: number; bounced: number; unsub: number }
const blankAgg = (): CampAgg => ({ total: 0, sent: 0, failed: 0, opened: 0, clicked: 0, replied: 0, bounced: 0, unsub: 0 });
/** One line per recipient, light: what each campaign got (opens, clicks…). Before 64_marketing_hub.sql only the status. */
async function loadSendAgg(): Promise<{ by: Map<string, CampAgg>; tracked: boolean }> {
  // one small query (174_mk_send_agg.sql): the counts per campaign, worked out by the database
  try {
    const rp: any = await supabase.rpc("mk_send_agg");
    if (!rp.error && Array.isArray(rp.data)) {
      const by = new Map<string, CampAgg>();
      (rp.data as any[]).forEach((r) => by.set(r.campaign_id, { total: r.total ?? 0, sent: r.sent ?? 0, failed: r.failed ?? 0, opened: r.opened ?? 0, clicked: r.clicked ?? 0, replied: r.replied ?? 0, bounced: r.bounced ?? 0, unsub: r.unsub ?? 0 }));
      return { by, tracked: true };
    }
  } catch { /* before SQL 174: read the sends */ }
  let tracked = true;
  let r = await mkAll<any>("marketing_sends", "campaign_id, status, opened_at, clicked_at, replied_at, bounced_at, unsubscribed_at");
  if (!r.rows.length) {
    const probe = await supabase.from("marketing_sends").select("opened_at").limit(1);
    if (probe.error) { tracked = false; r = await mkAll<any>("marketing_sends", "campaign_id, status"); }
  }
  const by = new Map<string, CampAgg>();
  r.rows.forEach((s: any) => {
    if (s.status === "skipped") return;
    const a = by.get(s.campaign_id) ?? blankAgg();
    a.total++;
    if (s.status === "sent") a.sent++;
    if (s.status === "failed") a.failed++;
    if (s.opened_at) a.opened++;
    if (s.clicked_at) a.clicked++;
    if (s.replied_at) a.replied++;
    if (s.bounced_at) a.bounced++;
    if (s.unsubscribed_at) a.unsub++;
    by.set(s.campaign_id, a);
  });
  return { by, tracked };
}

export function MarketingPage() {
  const [w, setW] = useState<MkWorld | null>(null);
  const eng = useMkEngine(w);
  // the page always opens on the Overview (a link to a campaign, or from the home page / calendar, still goes straight there)
  const [tab, setTabRaw] = useState<MhTab>(() => (urlParam("campaign") ? "email" : "overview"));
  const setTab = (t: MhTab) => { setTabRaw(t); try { sessionStorage.setItem("mk-tab", t); sessionStorage.setItem(`mk-last-${TOP_OF[t]}`, t); } catch { /* private mode */ } };
  /** E-mail › Campaigns or Templates */
  const [emView, setEmViewRaw] = useState<EmView>(() => { try { return sessionStorage.getItem("mk-email-view") === "templates" ? "templates" : "campaigns"; } catch { return "campaigns"; } });
  const setEmView = (v: EmView) => { setEmViewRaw(v); try { sessionStorage.setItem("mk-email-view", v); } catch { /* private mode */ } };
  const [missing, setMissing] = useState(false);
  const [hubMissing, setHubMissing] = useState(false);
  const [lists, setLists] = useState<MkList[]>([]);
  const [members, setMembers] = useState<Map<string, string[]>>(new Map());
  const [campaigns, setCampaigns] = useState<MkCampaign[]>([]);
  const [unsubs, setUnsubs] = useState<MkUnsub[]>([]);
  const [posts, setPosts] = useState<MkPost[]>([]);
  const [accounts, setAccounts] = useState<MkAccount[]>([]);
  const [agg, setAgg] = useState<{ by: Map<string, CampAgg>; tracked: boolean }>({ by: new Map(), tracked: true });
  const [forms, setForms] = useState<MkFormLite[]>([]);
  const [conn, setConn] = useState<MyConnections>(NO_CONNECTIONS);
  const [outlookMail, setOutlookMail] = useState<string | null>(null);
  useEffect(() => {
    myConnections().then((c) => { setConn(c); void withPageLogos(c).then(setConn).catch(() => {}); }).catch(() => setConn({ ...NO_CONNECTIONS, loaded: true }));
    outlookMailStatus().then((st) => setOutlookMail(st.connected && st.mail ? st.email : null)).catch(() => {});
  }, []);
  const navigate = useNavigate();
  const [me, setMe] = useState<{ id: string | null; email: string; company: string }>({ id: null, email: "", company: "" });
  // what is open: a campaign (id or "new"), a post (editor), a dialog
  // the open campaign is kept in the address (…?campaign=<id>): Back from a contact returns to it, a reload keeps it
  const [camp, setCamp] = useState<{ id: string | "new"; brief?: string } | null>(() => { const id = urlParam("campaign"); return id ? { id } : null; });
  useUrlPanel("campaign", camp && camp.id !== "new" ? camp.id : null);
  const [post, setPost] = useState<MkPost | null>(null);
  const [dialog, setDialog] = useState<null | { k: "ai"; brief?: string } | { k: "import" } | { k: "publish"; p: MkPost }>(null);
  const [toast, setToast] = useState<string | null>(null);
  const tracking = useTrackingReady();
  /** the marketing tables themselves (campaigns, lists, posts…) are read: the page shows; the CRM behind it follows */
  const [mkReady, setMkReady] = useState(false);
  /** customizing the Overview (its cards, where they sit and how big) */
  const [ovEdit, setOvEdit] = useState(false);
  /** customizing the Wallet's board */
  const [adsEdit, setAdsEdit] = useState(false);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  /** the very left of the header (before "Marketing"): a builder's back button goes there */
  const [lead, setLead] = useState<HTMLElement | null>(null);
  /** bumped by "New automatic series": the series page opens a new one */
  const [seriesTick, setSeriesTick] = useState(0);
  const [colsTick, setColsTick] = useState(0);
  /** bumped to open a tab afresh (a new list / workflow from the Actions menu while already on it) */
  const [bodyKey, setBodyKey] = useState(0);
  /** Find in Lusha: new people / companies straight into a list */
  const [lushaOpen, setLushaOpen] = useState(false);
  /** Workflows (SQL 149): E-mail › Workflows; how many are switched on */
  const [flowsOn, setFlowsOn] = useState(0);
  /** From the home: the tab, the campaign, the post or the list the card's value was about. */
  const wantPost = useRef<string | null>(null);
  useHomeLink<{ tab?: MhTab; campaign?: string; post?: string; list?: string; unsubs?: boolean }>("/marketing", (d) => {
    setOvEdit(false);
    if (d.tab) setTab(d.tab);
    setCamp(d.campaign ? { id: d.campaign } : null);
    wantPost.current = d.post ?? null;
    homeAud = d.list || d.unsubs ? { list: d.list ?? null, unsubs: !!d.unsubs } : null;
  });
  useEffect(() => {
    const id = wantPost.current;
    const p = id ? posts.find((x) => x.id === id) : null;
    if (p) { wantPost.current = null; setPost(p); }
  }, [posts]);

  const reloadMk = async () => {
    const [l, m, c, u, p, a, g] = await Promise.all([
      mkAll<MkList>("marketing_lists", "*", (q) => q.order("updated_at", { ascending: false })),
      mkAll<any>("marketing_list_members", "list_id, contact_id, company_id"),
      mkAll<MkCampaign>("marketing_campaigns", "*", (q) => q.order("created_at", { ascending: false })),
      mkAll<MkUnsub>("marketing_unsubscribes", "*", (q) => q.order("created_at", { ascending: false })),
      mkAll<MkPost>("marketing_posts", "*", (q) => q.order("scheduled_at", { ascending: true, nullsFirst: false })),
      mkAll<MkAccount>("marketing_social_accounts", "*", (q) => q.order("created_at")),
      loadSendAgg(),
    ]);
    // forms (135_mk_forms.sql): light, for Overview and the composer; the Forms tab reads its own
    void supabase.from("mk_workflows").select("id", { count: "exact", head: true }).eq("status", "active").then(({ count }: any) => setFlowsOn(count ?? 0), () => {});
    void supabase.from("mk_forms").select("id, name, token, status, response_count, last_response_at, settings, fields").order("updated_at", { ascending: false })
      .then(({ data }: any) => setForms(((data ?? []) as any[]).map((f) => ({ ...f, fields: f.fields ?? [], settings: f.settings ?? {} }))));
    setMissing(l.missing || c.missing);
    setHubMissing(p.missing || !g.tracked);
    // a list or its members that couldn't be read in full keep what was there (never a fixed list cut short)
    if (l.failed || m.failed) setToast("Some lists couldn't be read in full — reload the page to try again.");
    if (!l.failed) setLists(l.rows.map((x) => ({ ...x, definition: { ...emptyDef(), ...(x.definition ?? {}) } })));
    const mm = new Map<string, string[]>();
    m.rows.forEach((r: any) => { const arr = mm.get(r.list_id) ?? []; arr.push(r.contact_id ?? r.company_id); mm.set(r.list_id, arr); });
    if (!m.failed) setMembers(mm);
    setCampaigns(c.rows.map((x) => ({ ...x, stats: x.stats ?? {} })));
    setUnsubs(u.rows);
    setPosts(p.rows.map((x) => ({ ...x, variants: x.variants ?? {}, networks: (x.networks ?? []) as Net[], media: x.media ?? [], results: x.results ?? {} })));
    // a post that went out on LinkedIn since you last looked (by itself, or from here) is said once (this browser remembers what it showed)
    try {
      const k = "mk.pubSeen";
      const raw = localStorage.getItem(k);
      const seen = new Set<string>(raw ? (JSON.parse(raw) as string[]) : []);
      const pubs = p.rows.filter((r) => r.status === "published");
      const fresh = raw ? pubs.filter((r) => !seen.has(r.id) && r.results?.linkedin?.auto_at && Date.now() - new Date(r.results.linkedin.auto_at).getTime() < 7 * 864e5) : [];
      if (fresh.length) setToast(fresh.length === 1 ? `Published on LinkedIn: ${fresh[0].title || String(fresh[0].body ?? "").replace(/\s+/g, " ").slice(0, 60) || "a post"}` : `${fresh.length} posts were published on LinkedIn`);
      localStorage.setItem(k, JSON.stringify(pubs.map((r) => r.id)));
    } catch { /* storage blocked: nothing to say */ }
    setAccounts(a.rows);
    setAgg(g);
    setMkReady(true);
  };
  // the CRM (every contact, company and deal — the heavy part) is read after the marketing data, so the Overview
  // shows first; a tab that needs it (Audiences, a campaign) asks for it at once
  const alive = useRef(true);
  const worldAsked = useRef(false);
  const startWorld = () => {
    if (worldAsked.current) return;
    worldAsked.current = true;
    const show = (w0: MkWorld) => {
      if (!alive.current) return;
      setW(w0);
      // last contact dates come after
      marketingTouch(w0).then((touch) => { if (alive.current && touch) setW((cur) => (cur === w0 ? { ...w0, touch } : cur)); });
    };
    // a read that couldn't get every contact / deal is tried again; if it still can't, what was read shows with a warning
    const fresh = () => marketingWorld(true).catch(() => new Promise<MkWorld>((r) => window.setTimeout(r, 1500)).then(() => marketingWorld(true)))
      .catch(() => marketingWorld(true, true).then((w0) => { if (alive.current) setToast("Some contacts or deals couldn't be read — audiences may be short. Reload the page to try again."); return w0; }));
    const fail = () => { if (alive.current) setW({ contacts: [], companies: [], contactFields: [], trackings: [], extra: {} as any }); };
    // a copy read a few seconds ago is used as it is; an older one shows at once and a fresh read replaces it
    // (contacts added, deals that moved since — they used to stay out of the audiences for up to 5 minutes)
    const cached = mkWorldCache && Date.now() - mkWorldCache.at < MK_WORLD_TTL ? mkWorldCache : null;
    if (cached && Date.now() - cached.at <= MK_WORLD_FRESH) { cached.p.then(show, () => fresh().then(show, fail)); return; }
    let gotFresh = false;
    if (cached) cached.p.then((w0) => { if (!gotFresh) show(w0); }, () => {});
    fresh().then((w1) => { gotFresh = true; show(w1); }, cached ? () => {} : fail);
  };
  useEffect(() => { if (tab !== "overview" || camp) startWorld(); }, [tab, camp]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    alive.current = true;
    const t = window.setTimeout(startWorld, 2500);
    void reloadMk().finally(startWorld);
    return () => { alive.current = false; window.clearTimeout(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }: any) => {
      const id = data?.user?.id ?? null;
      let company = "";
      try { const t = await supabase.from("proposal_templates").select("brand").eq("is_default", true).maybeSingle(); company = (t.data as any)?.brand?.company ?? ""; } catch { /* optional */ }
      setMe({ id, email: data?.user?.email ?? "", company });
    });
  }, []);
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), 3200); return () => window.clearTimeout(t); }, [toast]);

  const optOut = useMemo(() => new Set(unsubs.map((u) => u.email.toLowerCase())), [unsubs]);
  const runner = useCampaignRunner({ campaigns, eng, w, lists, members, optOut, me, onChange: reloadMk });
  const go = (t: MhTab) => { setCamp(null); setTab(t); setOvEdit(false); setAdsEdit(false); };
  const newPostAt = (d?: string) => setPost(blankPost(d ? atISO(d, "09:00") : null));
  // opened from the Calendar's marketing view (pages/calendar/CalendarMarketing.tsx): a campaign, a post, a new post on a day
  // or a new e-mail campaign — and back to the calendar once it's closed
  const [deep] = useState<{ kind: "email" | "post" | "new" | "new-email" | "ai"; id?: string; day?: string; nets?: string[]; back?: string } | null>(() => {
    try { const v = sessionStorage.getItem("mk-open"); sessionStorage.removeItem("mk-open"); return v ? JSON.parse(v) : null; } catch { return null; }
  });
  const deepDone = useRef(false);
  const deepSeen = useRef(false);
  useEffect(() => {
    if (!deep || deepDone.current) return;
    const day = deep.day && /^\d{4}-\d{2}-\d{2}$/.test(deep.day) ? deep.day : undefined;
    if (deep.kind === "email" && deep.id) { deepDone.current = true; setTab("email"); setCamp({ id: deep.id }); return; }
    if (deep.kind === "new-email") { deepDone.current = true; setTab("email"); setCamp({ id: "new" }); return; }
    if (deep.kind === "ai") { deepDone.current = true; setTab("calendar"); setDialog({ k: "ai" }); return; }
    if (deep.kind === "new") {
      deepDone.current = true; setTab("calendar");
      const nets = Array.isArray(deep.nets) ? deep.nets.filter((n): n is Net => n in NETS) : null;
      setPost({ ...blankPost(day ? atISO(day, "09:00") : null), ...(nets ? { networks: nets } : {}) });
      return;
    }
    if (deep.kind === "post" && mkReady) {
      deepDone.current = true;
      const p = posts.find((x) => x.id === deep.id);
      setTab("calendar");
      if (p) setPost(p); else setToast("That post isn't there any more.");
    }
  }, [deep, mkReady, posts]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!deep?.back || !deepDone.current) return;
    if (post || camp || dialog) { deepSeen.current = true; return; }
    if (deepSeen.current && /^\/[\w/-]*$/.test(deep.back)) { deepSeen.current = false; navigate(deep.back); }
  }, [post, camp, dialog]); // eslint-disable-line react-hooks/exhaustive-deps
  const ctx: HubCtx = {
    w: w!, eng: eng!, lists, members, optOut, campaigns, unsubs, posts, accounts, agg, me, missing, hubMissing, tracking, runner, forms, bar, colsTick,
    conn, outlookMail, connect: () => navigate("/settings", { state: { settingsView: "integrations" } }),
    reload: reloadMk, openCampaign: (id, brief) => { setTab("email"); setCamp({ id, brief }); }, openPost: (p) => setPost(p), newPostAt,
    newSeries: () => { setSeriesTick((n) => n + 1); setTab("series"); },
    openAi: (brief) => setDialog({ k: "ai", brief }), openImport: () => setDialog({ k: "import" }), publish: (p) => setDialog({ k: "publish", p }), go, toast: setToast,
  };
  const wfWorld: WfWorld = {
    campaigns, posts, forms, lists, accounts: conn.mail, outlookMail, meId: me.id, toast: setToast,
    nets: NET_KEYS.map((k) => ({ key: k, label: NETS[k].label, color: NETS[k].color })),
    onTemplates: () => { setEmView("templates"); go("email"); },
    onConnect: ctx.connect,
  };
  /** what the automatic series page gets from here */
  const seriesWorld = (): SeriesWorld => {
    return {
      lists, campaigns, agg: agg.by, forms, accounts: conn.mail, outlookMail, bar, lead, toast: setToast, reload: reloadMk, startTick: seriesTick,
      openCampaign: (id) => ctx.openCampaign(id),
      context: () => seriesContext(me, w, lists, [...(outlookMail ? [outlookMail] : []), ...conn.mail.map((a) => a.email)]),
    };
  };
  /** what Maya (the marketing agent) gets from here */
  const agentWorld = (): AgentWorld => ({
    campaigns, agg: agg.by, lists, forms, me, bar, toast: setToast,
    context: () => seriesContext(me, w, lists, [...(outlookMail ? [outlookMail] : []), ...conn.mail.map((a) => a.email)]),
    openCampaign: (id, brief) => ctx.openCampaign(id, brief),
    newSeries: (seed) => { seedSeries(seed); setSeriesTick((n) => n + 1); setTab("series"); },
    go: (k) => { if (k === "campaigns" || k === "templates") { setEmView(k); go("email"); } else go(k); },
  });
  /** what Maya's Find people / Inbound leads pages get from here */
  const growWorld = (): GrowWorld => ({
    bar, toast: setToast, lists, me, reload: () => void reloadMk(),
    newSeries: (seed) => { seedSeries(seed); setSeriesTick((n) => n + 1); setTab("series"); },
    go: (k) => go(k),
  });
  const top = TOP_OF[tab];
  /** a section's tab: back to the page last used in it */
  const goTop = (t: MhTop) => {
    if (t === top) { if (t === "email" && camp) setCamp(null); return; }
    let last: MhTab | null = null;
    try { const v = sessionStorage.getItem(`mk-last-${t}`) as MhTab | null; last = v && TOP_OF[v] === t ? v : null; } catch { /* private mode */ }
    go(last ?? TOP_FIRST[t]);
  };
  /** what the drop-down beside the tabs offers in this section */
  const subs: { k: string; ico: React.ReactNode; label: string; hint: string; count?: number; on: boolean; pick: () => void }[] =
    top === "email" ? [
      { k: "campaigns", ico: MkIco.mail, label: "Campaigns", hint: "E-mails sent to a list, and how they did", count: campaigns.length || undefined, on: tab === "email" && emView === "campaigns", pick: () => { setEmView("campaigns"); go("email"); } },
      { k: "templates", ico: MhIco.tpl, label: "Templates", hint: "Saved e-mails to start campaigns and workflows from", on: tab === "email" && emView === "templates", pick: () => { setEmView("templates"); go("email"); } },
      { k: "audiences", ico: MkIco.people, label: "Audiences", hint: "Lists of who to reach, and who never gets e-mails", count: lists.length || undefined, on: tab === "audiences", pick: () => go("audiences") },
      { k: "workflows", ico: MhIco.flow, label: "Workflows", hint: "Steps that start by themselves after an e-mail, a post or a form", count: flowsOn || undefined, on: tab === "workflows", pick: () => go("workflows") },
    ] : top === "agent" ? [
      { k: "agent", ico: <i className="mkh-agent-ico">{AGENT.initial}</i>, label: AGENT.name, hint: "Your marketing team: what works, what to do next — ask her anything", on: tab === "agent", pick: () => go("agent") },
      { k: "prospect", ico: MkIco.people, label: "Find people", hint: "New people to write to: companies that fit, the right roles there, credits only for the best", on: tab === "prospect", pick: () => go("prospect") },
      { k: "inbound", ico: MhIco.form, label: "Inbound leads", hint: "Everyone who answers a form: routed, welcomed, scored — and where they come from", on: tab === "inbound", pick: () => go("inbound") },
      { k: "series", ico: MhIco.spark, label: "Automatic series", hint: "Campaigns that send themselves every week, month or on your dates — with a form if you like", on: tab === "series", pick: () => go("series") },
    ] : top === "social" ? [
      { k: "posts", ico: MhIco.social, label: "Posts", hint: "LinkedIn, Instagram, X… with their results", count: posts.length || undefined, on: tab === "social", pick: () => go("social") },
      { k: "calendar", ico: MhIco.cal, label: "Calendar", hint: "Posts and e-mails by day — drag to move them", on: tab === "calendar", pick: () => go("calendar") },
    ] : top === "landing" ? [
      { k: "forms", ico: MhIco.form, label: "Forms", hint: "Questions that fill your contacts", count: forms.length || undefined, on: tab === "forms", pick: () => go("forms") },
      { k: "website", ico: MhIco.web, label: "Website", hint: "Your website, made and changed with AI", on: tab === "website", pick: () => go("website") },
    ] : [];

  return (
    <div className="mk mkh mk-mod">
      <header className="mkh-bar">
        <div className="mkh-lead" ref={setLead} />
        <div className="mkh-bar-id">
          <span className="mkh-bar-ico">{MkIco.megaphone}</span>
          <h1>Marketing</h1>
        </div>
        <MkTabs value={top} onChange={goTop}
          options={[
            { value: "agent", ico: <i className="mkh-agent-ico">{AGENT.initial}</i>, label: AGENT.name },
            { value: "overview", ico: MhIco.grid, label: "Overview" },
            { value: "email", ico: MkIco.mail, label: "E-mail" },
            { value: "social", ico: MhIco.social, label: "Social" },
            { value: "ads", ico: ADS_ICO, label: "Ads" },
            { value: "landing", ico: MhIco.web, label: "Landing" },
          ]} />
        {subs.length > 0 && <MkSubPick items={subs} label={top === "email" ? "E-mail" : top === "agent" ? AGENT.name : top === "social" ? "Social" : "Landing"} />}
        <div className={`mkh-tools ${(tab === "email" && !camp) || tab === "social" || tab === "audiences" || tab === "calendar" || tab === "forms" || tab === "website" || tab === "ads" || tab === "workflows" || tab === "series" || tab === "agent" || tab === "prospect" || tab === "inbound" ? "is-on" : ""}`} ref={setBar} />
        {runner.running && <button className="mkh-live" onClick={() => { const c = campaigns.find((x) => x.id === runner.running); if (c) ctx.openCampaign(c.id); }}><i className="mk-pulse" />Sending</button>}
        {(() => {
          // every page: Quick create (deal · contact · company, the menu adds them), Marketing's own "new …", then the page's tools
          const mkNew: ActionItem[] = [
            { key: "mk-campaign", group: "Marketing", icon: MkIco.mail, label: "New campaign", hint: "An e-mail to a list", tone: "green", shortcut: "E", disabled: missing, onSelect: () => { setTab("email"); setEmView("campaigns"); setCamp({ id: "new" }); } },
            { key: "mk-post", group: "Marketing", icon: MhIco.social, label: "New post", hint: "LinkedIn, Instagram, X…", tone: "blue", shortcut: "S", onSelect: () => newPostAt() },
            { key: "mk-list", group: "Marketing", icon: MkIco.list, label: "New list", hint: "Who you reach, by any field", tone: "amber", shortcut: "L", disabled: missing, onSelect: () => { audNew = true; setBodyKey((k) => k + 1); go("audiences"); } },
            { key: "mk-lusha", group: "Marketing", icon: <LushaMark className="am-lusha" />, label: "Import from Lusha", hint: "Find new people or companies and add them to a list", tone: "slate", shortcut: "U", onSelect: () => setLushaOpen(true) },
            { key: "mk-flow", group: "Marketing", icon: MhIco.flow, label: "New workflow", hint: "Steps that start by themselves", tone: "violet", shortcut: "W", onSelect: () => { askNewWorkflow(); setBodyKey((k) => k + 1); go("workflows"); } },
            { key: "mk-series", group: "Marketing", icon: MhIco.spark, label: "New automatic series", hint: "A campaign that sends itself on a schedule", tone: "green", shortcut: "A", disabled: missing, onSelect: () => { setSeriesTick((n) => n + 1); go("series"); } },
          ];
          const page: ActionItem[] = tab === "overview" && mkReady ? [{
            key: "customize", group: "Overview", icon: MhIco.sliders, label: ovEdit ? "Stop customizing" : "Customize the overview", hint: "Choose its cards, move them and resize them", tone: "slate", shortcut: "C", onSelect: () => setOvEdit((v) => !v),
          }] : tab === "ads" ? [{
            key: "customize-ads", group: "Ads", icon: MhIco.sliders, label: adsEdit ? "Stop customizing" : "Customize the wallet", hint: "Choose its figures and cards, move them and resize them", tone: "slate", shortcut: "C", onSelect: () => setAdsEdit((v) => !v),
          }] : tab === "email" && !camp && emView === "campaigns" && campaigns.length ? [{
            key: "columns", group: "E-mail", icon: MhIco.cols, label: "Columns of the list", hint: "Choose what each campaign shows, and in what order", tone: "slate", shortcut: "C", onSelect: () => setColsTick((n) => n + 1),
          }] : [];
          return <ActionsMenu items={[...mkNew, ...page]} />;
        })()}
      </header>

      {(missing || hubMissing) && <MhSetup missing={missing} hubMissing={hubMissing} />}
      {runner.banner && <div className={`mk-banner ${runner.banner.tone === "warn" ? "is-warn" : "is-live"}`}>{runner.banner.tone !== "warn" && <i className="mk-pulse" />}{runner.banner.text}</div>}

      {/* the bar stays; each tab keeps its own tools still and scrolls only its content (the composer and a report scroll as a whole) */}
      <main className="mkh-body is-fixed" key={`${tab}${camp ? `:${camp.id}` : ""}:${bodyKey}`}>
        {/* campaigns, posts and the calendar show as soon as their own tables are read; lists and the composer wait for the CRM */}
        {tab === "website" ? <WebsiteTab bar={bar} lead={lead} toast={setToast} />
          : tab === "ads" ? <AdsTab bar={bar} toast={setToast} editing={adsEdit} onEditing={setAdsEdit} />
          : tab === "forms" ? <FormsTab lists={lists} toast={setToast} bar={bar} lead={lead} onListsChanged={reloadMk}
          onCampaign={(listId) => { pendingList = listId; ctx.openCampaign("new"); }} onEmail={(f) => {
            pendingTpl = { id: "", name: f.name, subject: f.settings.title || f.name, preheader: f.settings.intro ?? null, body_html: `<p>Hi {{first_name}},</p><p></p>${emailBlock(f)}<p>Best regards,</p>`, used_count: 0, created_by: null, created_at: "", updated_at: "" };
            ctx.openCampaign("new");
          }} />
          : !mkReady ? <MkLoading /> : tab === "overview" ? <Overview x={ctx} editing={ovEdit} onEditing={setOvEdit} />
          : tab === "workflows" ? <MkWorkflows w={wfWorld} bar={bar} onBack={() => { setEmView("campaigns"); go("email"); void reloadMk(); }} />
          : tab === "series" ? <MkSeries w={seriesWorld()} />
          : tab === "agent" ? <MkAgent w={agentWorld()} />
          : tab === "prospect" ? <MkProspect w={growWorld()} />
          : tab === "inbound" ? <MkInbound w={growWorld()} />
          : tab === "email" ? (camp ? (!w || !eng ? <MkLoading /> : <CampaignView x={ctx} id={camp.id} brief={camp.brief} onBack={() => setCamp(null)} onOpen={(id) => setCamp({ id })} />) : <EmailTab key={emView} x={ctx} view={emView} />)
          : tab === "social" ? <SocialTab x={ctx} />
          : tab === "calendar" ? <CalendarTab x={ctx} />
          : !w || !eng ? <MkLoading /> : <AudiencesTab x={ctx} />}
      </main>

      {post && w && <PostEditor x={ctx} post={post} onClose={() => setPost(null)} />}
      {dialog?.k === "ai" && <AiSeries x={ctx} brief={dialog.brief} onClose={() => setDialog(null)} />}
      {dialog?.k === "import" && <ImportPosts x={ctx} onClose={() => setDialog(null)} />}
      {dialog?.k === "publish" && <PublishDialog x={ctx} p={dialog.p} onClose={() => setDialog(null)} />}
      {lushaOpen && <LushaProspect start="contacts" onClose={() => setLushaOpen(false)}
        onImported={() => { void reloadMk(); marketingWorld(true).then((w0) => setW(w0)).catch(() => {}); }} />}
      {toast && <div className="mkh-toast" role="status">{MkIco.check}{toast}</div>}
    </div>
  );
}

interface HubCtx {
  w: MkWorld; eng: MkEngine; lists: MkList[]; members: Map<string, string[]>; optOut: Set<string>; campaigns: MkCampaign[]; unsubs: MkUnsub[];
  posts: MkPost[]; accounts: MkAccount[]; agg: { by: Map<string, CampAgg>; tracked: boolean }; me: { id: string | null; email: string; company: string };
  missing: boolean; hubMissing: boolean; tracking: boolean | null; runner: Runner; forms: MkFormLite[];
  /** the page bar's slot, right of the tabs: a tab puts its own tools there */
  bar: HTMLElement | null;
  /** bumped by Actions › "Columns": the E-mail list opens its column chooser */
  colsTick: number;
  /** your accounts from Settings › Integrations (mail to send from, LinkedIn to publish on) + your Outlook connection's address */
  conn: MyConnections; outlookMail: string | null;
  /** Settings › Integrations */
  connect: () => void;
  reload: () => Promise<void>; openCampaign: (id: string | "new", brief?: string) => void; openPost: (p: MkPost) => void; newPostAt: (d?: string) => void;
  openAi: (brief?: string) => void; openImport: () => void; publish: (p: MkPost) => void; go: (t: MhTab) => void; toast: (s: string) => void;
  /** a new automatic series (the New menu) */
  newSeries: () => void;
}

const MhIco = {
  web: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M3 9h18M7 6.5h.01M10 6.5h.01M8 13h5M8 16h8" /></svg>,
  flow: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="6" r="2.6" /><circle cx="18" cy="18" r="2.6" /><path d="M6 8.6V12a3 3 0 0 0 3 3h6.4M18 15.4V9a3 3 0 0 0-3-3h-6.4" /></svg>,
  form: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="3" width="16" height="18" rx="3" /><path d="M8 8h8M8 12h8M8 16h4" /></svg>,
  tpl: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="3" /><path d="M3.5 9h17M9 9v11.5" /></svg>,
  trash: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>,
  save: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M7 3v5h8V3M7 21v-7h10v7" /></svg>,
  social: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="12" r="2.6" /><circle cx="18" cy="6" r="2.6" /><circle cx="18" cy="18" r="2.6" /><path d="M8.3 10.8l7.4-3.6M8.3 13.2l7.4 3.6" /></svg>,
  cal: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4.5" width="18" height="16" rx="3" /><path d="M3 9h18M8 2.5v4M16 2.5v4" /></svg>,
  spark: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></svg>,
  upload: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4M7 9l5-5 5 5M5 20h14" /></svg>,
  bell: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 21h4" /></svg>,
  eye: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></svg>,
  click: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M9 9l11 4-4.6 1.6L13.8 19z" /><path d="M5 3v3M3 5h3M9 3.5L8 5.5M3.5 9l2-1" /></svg>,
  reply: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M10 7L4 12l6 5" /><path d="M4 12h10a6 6 0 0 1 6 6v1" /></svg>,
  bounce: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6M15 15l4 4M19 15l-4 4" /></svg>,
  edit: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></svg>,
  image: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5" /><circle cx="9" cy="10" r="1.8" /><path d="M21 16l-5-5-9 9" /></svg>,
  link: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></svg>,
  ext: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>,
  x: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>,
  grid: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="2" /><rect x="13.5" y="3.5" width="7" height="7" rx="2" /><rect x="3.5" y="13.5" width="7" height="7" rx="2" /><rect x="13.5" y="13.5" width="7" height="7" rx="2" /></svg>,
  cols: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16M15 4v16" /></svg>,
  sliders: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2.2" /><circle cx="10" cy="17" r="2.2" /></svg>,
  grip: <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="7" r="1.4" /><circle cx="15" cy="7" r="1.4" /><circle cx="9" cy="12" r="1.4" /><circle cx="15" cy="12" r="1.4" /><circle cx="9" cy="17" r="1.4" /><circle cx="15" cy="17" r="1.4" /></svg>,
};

function MhSetup({ missing, hubMissing }: { missing: boolean; hubMissing: boolean }) {
  return (
    <div className="mk-setup">
      <span className="mk-setup-ico">{MkIco.db}</span>
      <div className="mk-setup-txt">
        <b>{missing ? "Two SQL files switch Marketing on" : "One SQL file switches the new Marketing on"}</b>
        <p>Run {missing && <><code>20_marketing.sql</code> and then </>}<code>64_marketing_hub.sql</code> in Supabase (SQL editor) for {missing ? "lists, campaigns, " : ""}social posts and open / click tracking. {hubMissing && !missing && "E-mail campaigns keep working meanwhile."}</p>
      </div>
    </div>
  );
}

/** A centred dialog over the page. */
function MhModal({ title, sub, onClose, children, foot, wide = false, cls = "" }: { title: React.ReactNode; sub?: React.ReactNode; onClose: () => void; children: React.ReactNode; foot?: React.ReactNode; wide?: boolean; cls?: string }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return createPortal(
    <div className="mkh-modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`mkh-modal ${wide ? "is-wide" : ""} ${cls}`} role="dialog" aria-modal="true">
        <header className="mkh-modal-h">
          <div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
          <button className="mkh-x" onClick={onClose} aria-label="Close">{MhIco.x}</button>
        </header>
        <div className="mkh-modal-body">{children}</div>
        {foot && <footer className="mkh-modal-f">{foot}</footer>}
      </div>
    </div>,
    document.body,
  );
}

/* ═══════════════════════════ Overview ═══════════════════════════ */
/* ═══════════════════════════ Overview: a board of cards each person arranges ═══════════════════════════ */
type MoKey =
  | "k.reach" | "k.sent" | "k.open" | "k.click" | "k.reply" | "k.bounce" | "k.unsub" | "k.views" | "k.engage" | "k.answers" | "k.planned" | "k.lists"
  | "agenda" | "campaigns" | "funnel" | "trend" | "todo" | "ai" | "nets" | "posts" | "audiences" | "forms" | "drafts" | "week" | "quick" | "optouts";
type MoGroup = "Figures" | "E-mail" | "Social" | "Audiences & forms" | "Plan & act";
interface MoDef { title: string; hint: string; group: MoGroup; tone: string; def: [number, number]; min: [number, number]; fig?: boolean; ico: () => React.ReactNode }
const MO_TONE: Record<string, string> = { green: "#0c9a6a", blue: "#2f6fd6", violet: "#7c4fd8", amber: "#c27a12", rose: "#d14a6a", slate: "#4a6b5e", teal: "#0f8f8a", ink: "#0b241a" };
const MO: Record<MoKey, MoDef> = {
  "k.reach": { title: "Can be e-mailed", hint: "Contacts with an e-mail who haven't opted out", group: "Figures", tone: "green", def: [4, 4], min: [3, 3], fig: true, ico: () => MkIco.people },
  "k.sent": { title: "E-mails delivered", hint: "Last 90 days, with the weeks as bars", group: "Figures", tone: "slate", def: [4, 4], min: [3, 3], fig: true, ico: () => MkIco.send },
  "k.open": { title: "Open rate", hint: "Opened ÷ delivered, last 90 days", group: "Figures", tone: "green", def: [4, 4], min: [3, 3], fig: true, ico: () => MhIco.eye },
  "k.click": { title: "Click rate", hint: "Clicked ÷ delivered, last 90 days", group: "Figures", tone: "blue", def: [4, 4], min: [3, 3], fig: true, ico: () => MhIco.click },
  "k.reply": { title: "Replies", hint: "People who answered a campaign, last 90 days", group: "Figures", tone: "teal", def: [4, 4], min: [3, 3], fig: true, ico: () => MhIco.reply },
  "k.bounce": { title: "Bounce rate", hint: "Addresses that didn't take the e-mail", group: "Figures", tone: "rose", def: [4, 4], min: [3, 3], fig: true, ico: () => MhIco.bounce },
  "k.unsub": { title: "Opted out", hint: "Everyone who unsubscribed, and the last 30 days", group: "Figures", tone: "amber", def: [4, 4], min: [3, 3], fig: true, ico: () => MhIco.x },
  "k.views": { title: "Social views", hint: "Impressions of your published posts", group: "Figures", tone: "violet", def: [4, 4], min: [3, 3], fig: true, ico: () => MhIco.social },
  "k.engage": { title: "Engagement", hint: "Likes, comments and shares ÷ views", group: "Figures", tone: "violet", def: [4, 4], min: [3, 3], fig: true, ico: () => MhIco.spark },
  "k.answers": { title: "Form answers", hint: "Answers to all your forms", group: "Figures", tone: "amber", def: [4, 4], min: [3, 3], fig: true, ico: () => MhIco.form },
  "k.planned": { title: "Planned", hint: "Posts and e-mails in the next 14 days", group: "Figures", tone: "blue", def: [4, 4], min: [3, 3], fig: true, ico: () => MhIco.cal },
  "k.lists": { title: "Audiences", hint: "Your lists and the people in them", group: "Figures", tone: "slate", def: [4, 4], min: [3, 3], fig: true, ico: () => MkIco.list },
  agenda: { title: "Coming up", hint: "The next two weeks, day by day", group: "Plan & act", tone: "green", def: [8, 14], min: [6, 6], ico: () => MhIco.cal },
  campaigns: { title: "Last campaigns", hint: "Open and click rate of each send", group: "E-mail", tone: "green", def: [8, 8], min: [6, 5], ico: () => MkIco.mail },
  funnel: { title: "E-mail funnel", hint: "Delivered → opened → clicked → replied", group: "E-mail", tone: "teal", def: [8, 8], min: [5, 6], ico: () => MkIco.send },
  trend: { title: "Sends by week", hint: "Delivered and opened, the last 12 weeks", group: "E-mail", tone: "blue", def: [12, 7], min: [6, 5], ico: () => MkIco.mail },
  todo: { title: "Needs you", hint: "Posts to publish, sends running, drafts", group: "Plan & act", tone: "amber", def: [7, 9], min: [5, 5], ico: () => MhIco.bell },
  ai: { title: "Write with AI", hint: "An e-mail or a series of posts from one line", group: "Plan & act", tone: "violet", def: [7, 7], min: [5, 6], ico: () => MhIco.spark },
  nets: { title: "Social, by network", hint: "Views, published and scheduled per network", group: "Social", tone: "violet", def: [8, 8], min: [5, 5], ico: () => MhIco.social },
  posts: { title: "Best posts", hint: "Your published posts with the most views", group: "Social", tone: "rose", def: [8, 8], min: [5, 5], ico: () => MhIco.image },
  audiences: { title: "Biggest audiences", hint: "Your lists by the people in them", group: "Audiences & forms", tone: "slate", def: [8, 8], min: [5, 5], ico: () => MkIco.people },
  forms: { title: "Forms", hint: "Live forms, answers and the last one in", group: "Audiences & forms", tone: "amber", def: [8, 7], min: [5, 5], ico: () => MhIco.form },
  drafts: { title: "Drafts", hint: "E-mails and posts you haven't finished", group: "Plan & act", tone: "slate", def: [8, 7], min: [5, 5], ico: () => MhIco.edit },
  week: { title: "This week", hint: "Seven days at a glance", group: "Plan & act", tone: "blue", def: [16, 5], min: [8, 4], ico: () => MhIco.cal },
  quick: { title: "Quick actions", hint: "Start an e-mail, a post, a list or a form", group: "Plan & act", tone: "ink", def: [8, 7], min: [5, 5], ico: () => MkIco.plus },
  optouts: { title: "Latest opt-outs", hint: "Who unsubscribed lately, and why", group: "Audiences & forms", tone: "rose", def: [8, 7], min: [5, 5], ico: () => MhIco.x },
};
const MO_KEYS = Object.keys(MO) as MoKey[];
const MO_GROUPS: MoGroup[] = ["Figures", "E-mail", "Social", "Audiences & forms", "Plan & act"];
const MO_PREF = "mkOverview";
/** The overview never scrolls: the board is this many rows, and the rows share the height of the screen. */
const MO_ROWS = 18;
const moFits = (items: BoardItem[]) => items.every((i) => i.y + i.h <= MO_ROWS);
interface MoBoard { v: 1; items: BoardItem[] }
const moItem = (key: MoKey, x: number, y: number, w: number, h: number): BoardItem => ({ id: newId(), key, x, y, w, h });
function moDefault(): MoBoard {
  return { v: 1, items: compactAll([
    moItem("k.reach", 0, 0, 4, 4), moItem("k.sent", 4, 0, 4, 4), moItem("k.open", 8, 0, 4, 4), moItem("k.click", 12, 0, 4, 4), moItem("k.views", 16, 0, 4, 4), moItem("k.answers", 20, 0, 4, 4),
    moItem("agenda", 0, 4, 8, 14), moItem("campaigns", 8, 4, 9, 7), moItem("funnel", 8, 11, 9, 7), moItem("todo", 17, 4, 7, 8), moItem("ai", 17, 12, 7, 6),
  ]) };
}
function readMoBoard(v: any): MoBoard | null {
  if (!v || v.v !== 1 || !Array.isArray(v.items)) return null;
  const items: BoardItem[] = v.items
    .filter((i: any, n: number, all: any[]) => i && MO[i.key as MoKey] && all.findIndex((x: any) => x?.key === i.key) === n)
    .map((i: any) => {
      const d = MO[i.key as MoKey];
      const w = Math.max(d.min[0], Math.min(COLS, Math.round(Number(i.w) || d.def[0])));
      const h = Math.max(d.min[1], Math.min(60, Math.round(Number(i.h) || d.def[1])));
      return { id: typeof i.id === "string" ? i.id : newId(), key: i.key, x: Math.max(0, Math.min(COLS - w, Math.round(Number(i.x) || 0))), y: Math.max(0, Math.round(Number(i.y) || 0)), w, h };
    });
  const kept = compactAll(items).filter((i) => i.y + i.h <= MO_ROWS);
  return kept.length ? { v: 1, items: kept } : null;
}
const MO_KIT: BoardKit = {
  screenRows: MO_ROWS,
  min: (k) => MO[k as MoKey]?.min ?? [3, 3],
  title: (k) => MO[k as MoKey]?.title ?? k,
  icon: (k) => MO[k as MoKey]?.ico() ?? null,
  color: (k) => MO_TONE[MO[k as MoKey]?.tone ?? "green"],
  shown: (it) => it.key,
  fig: () => false,
  link: () => false,
  look: (it, pxW, pxH) => (MO[it.key as MoKey]?.fig ? (pxW < 190 || pxH < 120 ? "Compact" : "Figure") : pxW < 380 ? "Slim" : pxW >= 760 ? "Wide" : "Standard"),
  cls: (it, pxW, pxH) => ["mo-cell", MO[it.key as MoKey]?.fig ? "is-mofig" : "", pxW < 200 ? "mo-xs" : "", pxH < 300 ? "mo-short" : "", it.y + it.h > MO_ROWS ? "is-out" : ""].filter(Boolean).join(" "),
  snug: () => false,
  presets: (k) => {
    const d = MO[k as MoKey];
    if (!d) return [];
    if (d.fig) return [{ label: "Small", w: 3, h: 3 }, { label: "Standard", w: 4, h: 4 }, { label: "Wide", w: 6, h: 4 }, { label: "Large", w: 8, h: 5 }];
    return [
      { label: "Small", w: d.min[0], h: d.min[1] }, { label: "Standard", w: d.def[0], h: d.def[1] },
      { label: "Large", w: Math.min(COLS, d.def[0] + 4), h: d.def[1] + 4 }, { label: "Full width", w: COLS, h: d.def[1] },
    ].filter((p, i, all) => all.findIndex((q) => q.w === p.w && q.h === p.h) === i);
  },
  stackH: (it) => (MO[it.key as MoKey]?.fig ? 136 : Math.max(280, Math.min(640, it.h * 34))),
};
const moArrow = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
/** A ring that fills to a share (0–1). */
function MoRing({ v, tone }: { v: number; tone: string }) {
  const r = 22, c = 2 * Math.PI * r, f = Math.max(0, Math.min(1, v));
  return (
    <svg className="mo-ring" viewBox="0 0 56 56" aria-hidden="true" style={{ ["--c" as string]: tone } as CSSProperties}>
      <circle cx="28" cy="28" r={r} className="mo-ring-bg" />
      <circle cx="28" cy="28" r={r} className="mo-ring-fg" strokeDasharray={`${c * f} ${c}`} transform="rotate(-90 28 28)" />
    </svg>
  );
}
/** Small bars (a few weeks), the last one strongest. */
function MoSpark({ vals, tone }: { vals: number[]; tone: string }) {
  const max = Math.max(1, ...vals);
  return (
    <span className="mo-spark" aria-hidden="true" style={{ ["--c" as string]: tone } as CSSProperties}>
      {vals.map((v, i) => <i key={i} style={{ height: `${Math.max(6, (v / max) * 100)}%`, opacity: 0.35 + (0.65 * (i + 1)) / vals.length }} />)}
    </span>
  );
}

function Overview({ x, editing, onEditing }: { x: HubCtx; editing: boolean; onEditing: (on: boolean) => void }) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const t0 = today.getTime(), t14 = t0 + 14 * 864e5;
  type Item = { key: string; when: Date; kind: "post" | "email"; title: string; sub: string; nets: Net[]; status: string; due: boolean; open: () => void };
  const items: Item[] = [
    ...x.posts.filter((p) => postWhen(p) && p.status !== "cancelled").map((p) => ({ key: p.id, when: new Date(postWhen(p)!), kind: "post" as const, title: p.title || p.body.slice(0, 60) || "Untitled post", sub: p.body.replace(/\s+/g, " ").slice(0, 90), nets: p.networks, status: p.status, due: isDue(p), open: () => x.openPost(p) })),
    ...x.campaigns.filter((c) => c.scheduled_at || c.started_at).map((c) => ({ key: c.id, when: new Date(c.status === "scheduled" ? c.scheduled_at! : c.started_at ?? c.scheduled_at!), kind: "email" as const, title: c.name, sub: mkLineText(c.subject), nets: [] as Net[], status: c.status, due: false, open: () => x.openCampaign(c.id) })),
  ];
  const agenda = items.filter((it) => it.when.getTime() >= t0 && it.when.getTime() < t14).sort((a, b) => a.when.getTime() - b.when.getTime());
  const days = new Map<string, Item[]>();
  agenda.forEach((it) => { const k = dayKey(it.when); const a = days.get(k) ?? []; a.push(it); days.set(k, a); });
  const dayName = (k: string) => {
    const d = new Date(`${k}T00:00:00`); const diff = Math.round((d.getTime() - t0) / 864e5);
    return { main: diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : d.toLocaleDateString("en-GB", { weekday: "long" }), sub: d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) };
  };

  // e-mail: the last 90 days, and week by week (12 weeks)
  const since = Date.now() - 90 * 864e5;
  const recent = x.campaigns.filter((c) => c.started_at && new Date(c.started_at).getTime() >= since);
  const tot = recent.reduce((a, c) => { const g = x.agg.by.get(c.id) ?? blankAgg(); (Object.keys(a) as (keyof CampAgg)[]).forEach((k) => { a[k] += g[k]; }); return a; }, blankAgg());
  const lastSent = x.campaigns.filter((c) => c.started_at && (x.agg.by.get(c.id)?.sent ?? 0) > 0).sort((a, b) => String(b.started_at).localeCompare(String(a.started_at))).slice(0, 6);
  const wk0 = (() => { const d = new Date(today); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); })();
  const weeks = Array.from({ length: 12 }, (_, i) => ({ start: wk0 - (11 - i) * 7 * 864e5, sent: 0, opened: 0, clicked: 0 }));
  x.campaigns.forEach((c) => {
    if (!c.started_at) return;
    const t = new Date(c.started_at).getTime();
    const w = weeks.find((k) => t >= k.start && t < k.start + 7 * 864e5);
    const g = x.agg.by.get(c.id);
    if (w && g) { w.sent += g.sent; w.opened += g.opened; w.clicked += g.clicked; }
  });
  // social
  const pubs = x.posts.filter((p) => p.status === "published");
  const postImp = (p: MkPost) => Object.values(p.results ?? {}).reduce((s, r) => s + (r.impressions ?? 0), 0);
  const postReact = (p: MkPost) => Object.values(p.results ?? {}).reduce((s, r) => s + (r.likes ?? 0) + (r.comments ?? 0) + (r.shares ?? 0), 0);
  const eng = pubs.reduce((a, p) => ({ imp: a.imp + postImp(p), react: a.react + postReact(p) }), { imp: 0, react: 0 });
  const viewWeeks = weeks.map((w) => pubs.filter((p) => { const t = new Date(postWhen(p) ?? 0).getTime(); return t >= w.start && t < w.start + 7 * 864e5; }).reduce((s, p) => s + postImp(p), 0));
  const perNet = NET_KEYS.map((n) => {
    const ps = x.posts.filter((p) => p.networks.includes(n) && p.status !== "cancelled");
    const imp = ps.reduce((s, p) => s + (p.results?.[n]?.impressions ?? 0), 0);
    return { n, sched: ps.filter((p) => p.status === "scheduled").length, pub: ps.filter((p) => p.status === "published").length, imp };
  }).filter((r) => r.sched + r.pub > 0);
  const maxImp = Math.max(1, ...perNet.map((r) => r.imp));
  const best = [...pubs].sort((a, b) => postImp(b) - postImp(a)).slice(0, 6);
  const reachable = useMemo(() => {
    const seen = new Set<string>();
    (x.w?.contacts ?? []).forEach((c: any) => { const e = String(c.email ?? "").trim().toLowerCase(); if (EMAIL_RE.test(e) && !c.marketing_opt_out && !x.optOut.has(e)) seen.add(e); });
    return seen.size;
  }, [x.w, x.optOut]);
  const answers = x.forms.reduce((s, f) => s + (f.response_count || 0), 0);
  const liveForms = x.forms.filter((f) => f.status === "live").length;
  const listSize = (l: MkList) => x.members.get(l.id)?.length || l.member_count || 0;
  const bigLists = [...x.lists].sort((a, b) => listSize(b) - listSize(a)).slice(0, 6);
  const inLists = x.lists.reduce((s, l) => s + listSize(l), 0);
  const unsub30 = x.unsubs.filter((u) => Date.now() - new Date(u.created_at).getTime() < 30 * 864e5).length;
  const drafts = [
    ...x.campaigns.filter((c) => c.status === "draft").map((c) => ({ key: `c${c.id}`, kind: "email" as const, title: c.name || "Untitled e-mail", when: c.updated_at, go: () => x.openCampaign(c.id) })),
    ...x.posts.filter((p) => p.status === "draft" || p.status === "idea").map((p) => ({ key: `p${p.id}`, kind: "post" as const, title: p.title || p.body.slice(0, 60) || "Untitled post", when: p.updated_at, go: () => x.openPost(p), nets: p.networks })),
  ].sort((a, b) => String(b.when).localeCompare(String(a.when)));
  const week7 = Array.from({ length: 7 }, (_, i) => { const d = new Date(t0 + i * 864e5); const k = dayKey(d); return { k, d, its: days.get(k) ?? [] }; });

  // what needs a hand now
  type Todo = { key: string; tone: string; ico: React.ReactNode; title: string; sub: string; act: string; go: () => void };
  const todos: Todo[] = [
    ...x.posts.filter(isDue).slice(0, 3).map((p) => ({ key: `due${p.id}`, tone: "amber", ico: MhIco.bell, title: p.title || p.body.slice(0, 50) || "A post", sub: `Ready to publish · ${p.networks.map((n) => NETS[n].label).join(", ")}`, act: "Publish", go: () => x.publish(p) })),
    ...x.campaigns.filter((c) => c.status === "sending" || c.status === "paused").map((c) => ({ key: `run${c.id}`, tone: "green", ico: MkIco.send, title: c.name, sub: c.status === "paused" ? "Paused — waiting to go on" : "Sending now", act: "Open", go: () => x.openCampaign(c.id) })),
    ...x.campaigns.filter((c) => c.status === "scheduled" && c.scheduled_at && new Date(c.scheduled_at).getTime() < Date.now() + 7 * 864e5).map((c) => ({ key: `sch${c.id}`, tone: "violet", ico: MhIco.cal, title: c.name, sub: `Goes out ${fmtWhen(c.scheduled_at)}`, act: "Check", go: () => x.openCampaign(c.id) })),
    ...x.forms.filter((f) => f.last_response_at && Date.now() - new Date(f.last_response_at).getTime() < 3 * 864e5).slice(0, 2).map((f) => ({ key: `fm${f.id}`, tone: "blue", ico: MhIco.form, title: f.name, sub: `New answers · ${fmtN(f.response_count)} in all`, act: "See", go: () => x.go("forms") })),
    ...x.campaigns.filter((c) => c.status === "draft").slice(0, 3).map((c) => ({ key: `dr${c.id}`, tone: "slate", ico: MhIco.edit, title: c.name, sub: `E-mail draft · edited ${fmtWhen(c.updated_at)}`, act: "Finish", go: () => x.openCampaign(c.id) })),
    ...x.posts.filter((p) => p.status === "failed").slice(0, 2).map((p) => ({ key: `fl${p.id}`, tone: "red", ico: MhIco.bounce, title: p.title || "A post", sub: "Didn't publish", act: "Fix", go: () => x.openPost(p) })),
  ];
  const [brief, setBrief] = useState("");

  /* ---- the board: saved with the person; while customizing, a draft ---- */
  const [board, setBoard] = useState<MoBoard | null>(null);
  const [draft, setDraft] = useState<MoBoard | null>(null);
  const [lib, setLib] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [preview, setPreview] = useState<BoardItem[] | null>(null);
  const [noRoom, setNoRoom] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    loadPrefs().catch(() => ({} as Record<string, any>)).then((p) => { if (alive) setBoard(readMoBoard(p?.[MO_PREF]) ?? moDefault()); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (editing && board && !draft) setDraft({ ...board, items: compactAll(board.items) });
    if (!editing && draft) { setDraft(null); setLib(false); setPreview(null); }
  }, [editing, board]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = draft ?? board;
  const shown = live?.items ?? [];
  const finish = (save: boolean) => {
    if (save && draft && !moFits(draft.items)) { warn("Some cards are below the end of your screen — make room for them first"); return; }
    if (save && draft) { setBoard(draft); savePref(MO_PREF, draft).catch(() => {}); }
    setDraft(null); setLib(false); setPreview(null); onEditing(false);
  };
  const warn = (msg: string) => { setNoRoom(msg); window.setTimeout(() => setNoRoom((m) => (m === msg ? null : m)), 3200); };
  /** While adjusting, cards may go below the end of the screen (they're marked); Done asks to make room first. */
  const change = (next: BoardItem[]) => setDraft((d) => (d ? { ...d, items: next } : d));
  const overflow = !!draft && !moFits(draft.items);
  const addCard = (key: MoKey) => {
    if (!draft) return;
    const d = MO[key];
    const sizes: [number, number][] = [d.def, [d.def[0], d.min[1]], [d.min[0], d.def[1]], d.min];
    const put = (w: number, h: number, below: boolean) => {
      const at = firstFit(draft.items, w, h);
      const it: BoardItem = { id: newId(), key, x: at.x, y: at.y, w, h };
      setDraft({ ...draft, items: [...draft.items, it] });
      setFlash(it.id);
      window.setTimeout(() => setFlash((f) => (f === it.id ? null : f)), 1600);
      window.setTimeout(() => document.querySelector(`.mo-board .hb-card[data-id="${it.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 80);
      if (below) warn(`“${d.title}” went below the end of your screen — make room for it`);
    };
    for (const [w, h] of sizes) if (firstFit(draft.items, w, h).y + h <= MO_ROWS) return put(w, h, false);
    put(d.def[0], d.def[1], true);
  };
  const removeKey = (key: string) => setDraft((d) => (d ? { ...d, items: d.items.filter((i) => i.key !== key) } : d));
  useEffect(() => {
    if (!editing) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".hb-sizes") && !lib) finish(false); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [editing, lib]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the rows share the height of the screen (measured while not customizing, so the cards don't jump) */
  const fitRef = useRef<HTMLDivElement>(null);
  const [availH, setAvailH] = useState(0);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  useLayoutEffect(() => {
    const el = fitRef.current;
    if (!el) return;
    const m = () => { if (!editingRef.current) setAvailH(el.clientHeight); };
    m();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(m) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const step = availH ? Math.max(24, (availH - 8 + GAP) / MO_ROWS) : 36;
  const [els, setEls] = useState<Record<string, HTMLElement>>({});
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const slotRef = (id: string) => {
    let f = refs.current.get(id);
    if (!f) {
      f = (el: HTMLElement | null) => setEls((m) => {
        if (el) return m[id] === el ? m : { ...m, [id]: el };
        if (!(id in m)) return m;
        const next = { ...m }; delete next[id]; return next;
      });
      refs.current.set(id, f);
    }
    return f;
  };
  /** The first figures on the board are the dark and the green ones (as on Clients), the rest white. */
  const figRank = new Map((preview ?? shown).filter((i) => MO[i.key as MoKey]?.fig).sort((a, b) => a.y - b.y || a.x - b.x).map((i, n) => [i.key, n]));

  /* ---- the cards ---- */
  const tone = (k: MoKey) => MO_TONE[MO[k].tone];
  const fig = (k: MoKey, v: React.ReactNode, sub: React.ReactNode, go: () => void, viz?: React.ReactNode) => {
    const r = figRank.get(k) ?? 9;
    return (
      <button type="button" className={`mo-card mo-fig ${r === 0 ? "is-pine" : r === 1 ? "is-green" : r === 2 ? "is-lime" : ""}`} onClick={editing ? undefined : go}>
        <span className="mo-fig-h"><span className="mo-fig-k">{MO[k].title}</span><i>{MO[k].ico()}</i></span>
        <span className="mo-fig-row"><b className="mo-fig-v">{v}</b>{viz}</span>
        <em className="mo-fig-s">{sub}</em>
      </button>
    );
  };
  const panel = (k: MoKey, sub: React.ReactNode, body: React.ReactNode, link?: { label: string; go: () => void }, extra = "") => (
    <section className={`mo-card mo-panel ${extra}`} style={{ ["--c" as string]: tone(k) } as CSSProperties}>
      <header className="mo-h">
        <span className="mo-h-ico">{MO[k].ico()}</span>
        <span className="mo-h-t"><b>{MO[k].title}</b>{sub ? <em>{sub}</em> : null}</span>
        {link && <button type="button" className="mo-h-go" onClick={link.go} title={link.label}><span>{link.label}</span>{moArrow}</button>}
      </header>
      <div className="mo-b">{body}</div>
    </section>
  );
  const empty = (txt: string, act?: React.ReactNode) => <div className="mo-empty"><p>{txt}</p>{act}</div>;
  const rate = (a: number, b: number) => (b ? a / b : 0);
  const card = (k: MoKey): React.ReactNode => {
    switch (k) {
      case "k.reach": return fig(k, x.w ? fmtN(reachable) : "…", `${x.lists.length} list${x.lists.length === 1 ? "" : "s"} · ${fmtN(x.unsubs.length)} opted out`, () => x.go("audiences"));
      case "k.sent": return fig(k, fmtN(tot.sent), `${recent.length} campaign${recent.length === 1 ? "" : "s"} · 90 days`, () => x.go("email"), <MoSpark vals={weeks.map((w) => w.sent)} tone={tone(k)} />);
      case "k.open": return fig(k, tot.sent ? fmtPct(tot.opened, tot.sent) : "—", tot.sent ? `${fmtN(tot.opened)} opened` : "No sends yet", () => x.go("email"), <MoRing v={rate(tot.opened, tot.sent)} tone={tone(k)} />);
      case "k.click": return fig(k, tot.sent ? fmtPct(tot.clicked, tot.sent) : "—", tot.sent ? `${fmtN(tot.clicked)} clicked` : "No sends yet", () => x.go("email"), <MoRing v={rate(tot.clicked, tot.sent)} tone={tone(k)} />);
      case "k.reply": return fig(k, fmtN(tot.replied), tot.sent ? `${fmtPct(tot.replied, tot.sent)} of delivered` : "No sends yet", () => x.go("email"));
      case "k.bounce": return fig(k, tot.sent ? fmtPct(tot.bounced, tot.sent) : "—", tot.sent ? `${fmtN(tot.bounced)} bounced · 90 days` : "No sends yet", () => x.go("email"), <MoRing v={rate(tot.bounced, tot.sent)} tone={tone(k)} />);
      case "k.unsub": return fig(k, fmtN(x.unsubs.length), `${fmtN(unsub30)} in the last 30 days`, () => x.go("audiences"));
      case "k.views": return fig(k, fmtN(eng.imp), `${fmtN(eng.react)} reactions · ${pubs.length} post${pubs.length === 1 ? "" : "s"}`, () => x.go("social"), <MoSpark vals={viewWeeks} tone={tone(k)} />);
      case "k.engage": return fig(k, eng.imp ? fmtPct(eng.react, eng.imp) : "—", eng.imp ? `${fmtN(eng.react)} likes, comments, shares` : "No views yet", () => x.go("social"), <MoRing v={Math.min(1, rate(eng.react, eng.imp) * 5)} tone={tone(k)} />);
      case "k.answers": return fig(k, fmtN(answers), x.forms.length ? `${liveForms} live form${liveForms === 1 ? "" : "s"}` : "No forms yet", () => x.go("forms"));
      case "k.planned": return fig(k, fmtN(agenda.length), agenda.length ? `${agenda.filter((a) => a.kind === "post").length} posts · ${agenda.filter((a) => a.kind === "email").length} e-mails` : "Nothing planned yet", () => x.go("calendar"));
      case "k.lists": return fig(k, fmtN(x.lists.length), `${fmtN(inLists)} people in them`, () => x.go("audiences"));
      case "agenda": return panel(k, agenda.length ? `${agenda.length} in the next two weeks` : "Nothing planned in the next two weeks", agenda.length ? (
        <div className="mo-agenda">
          {[...days.entries()].map(([dk, its]) => {
            const dn = dayName(dk);
            return (
              <div key={dk} className="mo-day">
                <span className="mo-day-h"><b>{dn.main}</b><em>{dn.sub}</em><button type="button" onClick={() => x.newPostAt(dk)} aria-label="Plan a post this day" title="Plan a post this day">{MkIco.plus}</button></span>
                {its.map((it) => (
                  <button type="button" key={it.key} className={`mo-ev is-${it.kind} ${it.due ? "is-due" : ""}`} onClick={it.open}
                    style={{ ["--n" as string]: it.kind === "email" ? "#12b57f" : NETS[it.nets[0] ?? "linkedin"].color } as CSSProperties}>
                    <span className="mo-ev-t">{hhmm(it.when.toISOString())}</span>
                    <span className="mo-ev-x"><b>{it.title}</b><em>{it.kind === "email" ? "E-mail" : it.nets.map((n) => NETS[n].label).join(" · ")}</em></span>
                    <span className="mo-ev-m">{it.kind === "email" ? <i className="mo-mail">{MkIco.mail}</i> : it.nets.slice(0, 3).map((n) => <NetBadge key={n} n={n} size="sm" />)}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      ) : empty("Your next two weeks are free.", <div className="mo-acts"><button type="button" className="mo-btn" onClick={() => x.newPostAt()}>{MkIco.plus}Post</button><button type="button" className="mo-btn" onClick={() => x.openCampaign("new")} disabled={x.missing}>{MkIco.mail}E-mail</button></div>), { label: "Calendar", go: () => x.go("calendar") });
      case "campaigns": return panel(k, "Open and click rate", lastSent.length ? (
        <div className="mo-camps">
          {lastSent.map((c) => {
            const g = x.agg.by.get(c.id) ?? blankAgg();
            return (
              <button type="button" key={c.id} className="mo-camp" onClick={() => x.openCampaign(c.id)}>
                <span className="mo-camp-h"><b>{c.name}</b><em>{fmtN(g.sent)} sent · {fmtDay(c.started_at)}</em></span>
                <span className="mo-bar is-open" title="Opened"><i style={{ width: `${rate(g.opened, g.sent) * 100}%` }} /><b>{fmtPct(g.opened, g.sent)}</b></span>
                <span className="mo-bar is-click" title="Clicked"><i style={{ width: `${rate(g.clicked, g.sent) * 100}%` }} /><b>{fmtPct(g.clicked, g.sent)}</b></span>
              </button>
            );
          })}
          <div className="mo-legend"><span className="is-open">Opened</span><span className="is-click">Clicked</span></div>
        </div>
      ) : empty("Once a campaign goes out, you'll see who opens and clicks here.", <button type="button" className="mo-btn is-main" onClick={() => x.openCampaign("new")} disabled={x.missing}>{MkIco.plus}New campaign</button>), { label: "E-mail", go: () => x.go("email") });
      case "funnel": {
        const steps = [{ l: "Delivered", v: tot.sent }, { l: "Opened", v: tot.opened }, { l: "Clicked", v: tot.clicked }, { l: "Replied", v: tot.replied }];
        return panel(k, "Last 90 days", tot.sent ? (
          <div className="mo-funnel">
            {steps.map((s, i) => (
              <div key={s.l} className="mo-fn" style={{ ["--w" as string]: `${Math.max(4, rate(s.v, tot.sent) * 100)}%`, ["--i" as string]: i } as CSSProperties}>
                <span className="mo-fn-l"><b>{s.l}</b><em>{i ? fmtPct(s.v, tot.sent) : "100%"}</em></span>
                <span className="mo-fn-bar"><i /></span>
                <b className="mo-fn-v">{fmtN(s.v)}</b>
              </div>
            ))}
          </div>
        ) : empty("Send a campaign to see how many open, click and reply."), { label: "E-mail", go: () => x.go("email") });
      }
      case "trend": {
        const max = Math.max(1, ...weeks.map((w) => w.sent));
        return panel(k, tot.sent ? `${fmtN(tot.sent)} delivered · ${fmtPct(tot.opened, tot.sent)} opened` : "No sends in the last weeks", (
          <div className="mo-trend">
            <div className="mo-trend-bars">
              {weeks.map((w, i) => (
                <span key={i} className="mo-tw" title={`${new Date(w.start).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}: ${fmtN(w.sent)} delivered, ${fmtN(w.opened)} opened`}>
                  <i className="is-sent" style={{ height: `${(w.sent / max) * 100}%` }}><i className="is-open" style={{ height: `${w.sent ? (w.opened / w.sent) * 100 : 0}%` }} /></i>
                  <em>{i % 2 === 1 || weeks.length < 8 ? new Date(w.start).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : ""}</em>
                </span>
              ))}
            </div>
            <div className="mo-legend"><span className="is-sent">Delivered</span><span className="is-open">Opened</span></div>
          </div>
        ), { label: "E-mail", go: () => x.go("email") });
      }
      case "todo": return panel(k, todos.length ? `${todos.length} waiting on you` : "All clear", todos.length ? (
        <div className="mo-todo">
          {todos.map((t) => (
            <div key={t.key} className={`mo-td is-${t.tone}`}>
              <i>{t.ico}</i>
              <span><b>{t.title}</b><em>{t.sub}</em></span>
              <button type="button" className="mo-btn is-sm" onClick={t.go}>{t.act}</button>
            </div>
          ))}
        </div>
      ) : <div className="mo-empty is-done"><i>{MkIco.check}</i><p>Nothing waiting on you.</p></div>);
      case "ai": return panel(k, "From one line to a draft", (
        <div className="mo-ai">
          <textarea value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="What do you want to tell people? e.g. Invite CFOs to a 30-minute demo of our new Power BI reports." />
          <div className="mo-acts">
            <button type="button" className="mo-btn" disabled={!brief.trim() || x.missing} onClick={() => x.openCampaign("new", brief.trim())}>{MkIco.mail}An e-mail</button>
            <button type="button" className="mo-btn is-main" disabled={!brief.trim()} onClick={() => x.openAi(brief.trim())}>{MhIco.social}A series of posts</button>
          </div>
        </div>
      ), undefined, "is-ai");
      case "nets": return panel(k, `${x.posts.filter((p) => p.status === "scheduled").length} scheduled`, perNet.length ? (
        <div className="mo-nets">
          {perNet.map((r) => (
            <div key={r.n} className="mo-net" style={{ ["--n" as string]: NETS[r.n].color } as CSSProperties}>
              <NetBadge n={r.n} size="sm" />
              <span className="mo-net-t"><b>{NETS[r.n].label}</b><em>{r.pub} out · {r.sched} next</em></span>
              <span className="mo-net-bar"><i style={{ width: `${(r.imp / maxImp) * 100}%` }} /></span>
              <b className="mo-net-v">{r.imp ? fmtN(r.imp) : "—"}</b>
            </div>
          ))}
        </div>
      ) : empty("No posts yet. Plan a few with AI or import them.", <button type="button" className="mo-btn" onClick={() => x.openAi()}>{MhIco.spark}Plan with AI</button>), { label: "Social", go: () => x.go("social") });
      case "posts": return panel(k, pubs.length ? `${pubs.length} published` : "Nothing published yet", best.length ? (
        <div className="mo-list">
          {best.map((p, i) => (
            <button type="button" key={p.id} className="mo-li" onClick={() => x.openPost(p)}>
              <span className="mo-rank">{i + 1}</span>
              <span className="mo-li-t"><b>{p.title || p.body.slice(0, 60)}</b><em>{fmtDay(postWhen(p))} · {p.networks.map((n) => NETS[n].label).join(", ")}</em></span>
              <span className="mo-li-v"><b>{fmtN(postImp(p))}</b><em>{fmtN(postReact(p))} reactions</em></span>
            </button>
          ))}
        </div>
      ) : empty("When posts go out, the ones people saw most show here."), { label: "Social", go: () => x.go("social") });
      case "audiences": {
        const max = Math.max(1, ...bigLists.map(listSize));
        return panel(k, `${x.lists.length} list${x.lists.length === 1 ? "" : "s"} · ${fmtN(inLists)} people`, bigLists.length ? (
          <div className="mo-list">
            {bigLists.map((l) => (
              <button type="button" key={l.id} className="mo-li is-bar" onClick={() => x.go("audiences")} style={{ ["--w" as string]: `${(listSize(l) / max) * 100}%` } as CSSProperties}>
                <span className="mo-li-ico">{l.entity === "companies" ? MkIco.list : MkIco.people}</span>
                <span className="mo-li-t"><b>{l.name}</b><em>{l.kind === "dynamic" ? "Updates itself" : "Fixed list"}</em></span>
                <span className="mo-li-v"><b>{fmtN(listSize(l))}</b></span>
              </button>
            ))}
          </div>
        ) : empty("Make a list of who to reach — by any field.", <button type="button" className="mo-btn" onClick={() => x.go("audiences")}>{MkIco.plus}New list</button>), { label: "Audiences", go: () => x.go("audiences") });
      }
      case "forms": return panel(k, x.forms.length ? `${liveForms} live · ${fmtN(answers)} answers` : "No forms yet", x.forms.length ? (
        <div className="mo-list">
          {x.forms.slice(0, 6).map((f) => (
            <button type="button" key={f.id} className="mo-li" onClick={() => x.go("forms")}>
              <span className={`mo-dot is-${f.status === "live" ? "live" : "off"}`} />
              <span className="mo-li-t"><b>{f.name}</b><em>{f.last_response_at ? `Last answer ${fmtWhen(f.last_response_at)}` : f.status === "live" ? "No answers yet" : "Not live"}</em></span>
              <span className="mo-li-v"><b>{fmtN(f.response_count || 0)}</b><em>answers</em></span>
            </button>
          ))}
        </div>
      ) : empty("Questions that fill your contacts — share a link or put it in an e-mail.", <button type="button" className="mo-btn" onClick={() => x.go("forms")}>{MkIco.plus}New form</button>), { label: "Forms", go: () => x.go("forms") });
      case "drafts": return panel(k, drafts.length ? `${drafts.length} unfinished` : "Nothing half-done", drafts.length ? (
        <div className="mo-list">
          {drafts.slice(0, 8).map((d) => (
            <button type="button" key={d.key} className="mo-li" onClick={d.go}>
              <span className={`mo-li-ico is-${d.kind}`}>{d.kind === "email" ? MkIco.mail : MhIco.social}</span>
              <span className="mo-li-t"><b>{d.title}</b><em>{d.kind === "email" ? "E-mail" : "Post"} · edited {fmtWhen(d.when)}</em></span>
              <span className="mo-li-go">{moArrow}</span>
            </button>
          ))}
        </div>
      ) : <div className="mo-empty is-done"><i>{MkIco.check}</i><p>No drafts waiting.</p></div>);
      case "week": return panel(k, `${week7.reduce((s, d) => s + d.its.length, 0)} planned`, (
        <div className="mo-week">
          {week7.map((d, i) => (
            <button type="button" key={d.k} className={`mo-wd ${i === 0 ? "is-today" : ""} ${d.its.length ? "has" : ""}`} onClick={() => (d.its[0] ? d.its[0].open() : x.newPostAt(d.k))}
              title={d.its.length ? d.its.map((it) => `${hhmm(it.when.toISOString())} ${it.title}`).join("\n") : "Plan a post this day"}>
              <span className="mo-wd-h"><b>{i === 0 ? "Today" : d.d.toLocaleDateString("en-GB", { weekday: "short" })}</b><em>{d.d.getDate()}</em></span>
              <span className="mo-wd-dots">{d.its.slice(0, 4).map((it) => <i key={it.key} style={{ background: it.kind === "email" ? "#12b57f" : NETS[it.nets[0] ?? "linkedin"].color }} />)}{d.its.length > 4 && <small>+{d.its.length - 4}</small>}</span>
              <span className="mo-wd-n">{d.its.length ? `${d.its.length} planned` : "Free"}</span>
            </button>
          ))}
        </div>
      ), { label: "Calendar", go: () => x.go("calendar") }, "is-week");
      case "quick": return panel(k, "Start something new", (
        <div className="mo-quick">
          {([
            [MkIco.mail, "E-mail", "green", () => x.openCampaign("new"), x.missing], [MhIco.social, "Post", "blue", () => x.newPostAt(), false], [MhIco.spark, "Plan with AI", "violet", () => x.openAi(), false],
            [MkIco.list, "List", "slate", () => x.go("audiences"), false], [MhIco.form, "Form", "amber", () => x.go("forms"), false], [MhIco.upload, "Import posts", "teal", () => x.openImport(), false],
          ] as [React.ReactNode, string, string, () => void, boolean][]).map(([ico, l, t, go, off]) => (
            <button type="button" key={l} className="mo-q" style={{ ["--c" as string]: MO_TONE[t] } as CSSProperties} onClick={go} disabled={off}><i>{ico}</i><span>{l}</span></button>
          ))}
        </div>
      ));
      case "optouts": return panel(k, `${fmtN(unsub30)} in the last 30 days`, x.unsubs.length ? (
        <div className="mo-list">
          {x.unsubs.slice(0, 8).map((u) => (
            <div key={u.id} className="mo-li is-static">
              <span className="mo-li-ico is-out">{MhIco.x}</span>
              <span className="mo-li-t"><b>{u.email}</b><em>{u.reason || (u.source === "link" ? "Used the unsubscribe link" : u.source)}</em></span>
              <span className="mo-li-v"><em>{fmtDay(u.created_at)}</em></span>
            </div>
          ))}
        </div>
      ) : <div className="mo-empty is-done"><i>{MkIco.check}</i><p>Nobody has opted out.</p></div>, { label: "Audiences", go: () => x.go("audiences") });
    }
  };

  return (
    <div className="mkx-page">
      <div ref={fitRef} className={`mkx-scroll is-ov mo-scroll ${editing ? "is-editing" : ""}`}>
        {live ? (
          <div className="mo">
            <HomeBoard kit={MO_KIT} className="mo-board" items={shown} editing={editing} step={step} slotRef={slotRef} flash={flash}
              onOpen={() => {}} onPreview={setPreview} onChange={change} onRemove={(id) => setDraft((d) => (d ? { ...d, items: d.items.filter((i) => i.id !== id) } : d))} />
            {(preview ?? shown).map((it) => {
              const el = els[it.id];
              if (!el || !MO[it.key as MoKey]) return null;
              return createPortal(card(it.key as MoKey), el, it.id);
            })}
            {!editing && shown.length === 0 && (
              <div className="mo-blank"><b>Your overview is empty</b><p>Add the cards you want to see here.</p><button type="button" className="mo-btn is-main" onClick={() => { onEditing(true); setLib(true); }}>{MkIco.plus}Add cards</button></div>
            )}
          </div>
        ) : <MkLoading />}
      </div>

      {editing && draft && createPortal(
        <div className="hb-dock mo-dock" role="toolbar" aria-label="Adjust your overview">
          <span className="hb-dock-t">
            <b>Adjusting your overview</b>
            <small className={noRoom || overflow ? "is-warn" : ""}>{noRoom ?? (overflow ? "Below the dashed line is off the screen — make room before Done" : "Drag a card to move it · pull its edge to resize · it all fits one screen")}</small>
          </span>
          <button type="button" className="hb-dock-add" onClick={() => setLib((v) => !v)} aria-expanded={lib}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
            Add cards
          </button>
          <span className="hb-dock-sep" />
          <button type="button" className="hb-dock-btn" onClick={() => setDraft({ v: 1, items: moDefault().items })} title="Back to the overview everyone starts with">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" /></svg>
            Reset
          </button>
          <button type="button" className="hb-dock-btn" onClick={() => finish(false)}>Cancel</button>
          <button type="button" className={`hb-dock-done ${overflow ? "is-off" : ""}`} onClick={() => finish(true)} aria-disabled={overflow}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            Done
          </button>
        </div>,
        document.body,
      )}
      {editing && draft && lib && <MoLibrary onBoard={new Set(draft.items.map((i) => i.key))} onAdd={addCard} onRemove={removeKey} onClose={() => setLib(false)} />}
    </div>
  );
}

/** The cards you can put on the overview — the same library as the home page's. */
function MoLibrary({ onBoard, onAdd, onRemove, onClose }: { onBoard: Set<string>; onAdd: (k: MoKey) => void; onRemove: (k: MoKey) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "cards" | "figs">("all");
  const [grp, setGrp] = useState<MoGroup | "all">("all");
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const f = q.trim().toLowerCase();
  const list = MO_KEYS.filter((k) => (grp === "all" || MO[k].group === grp) && (kind === "all" || (kind === "figs" ? MO[k].fig : !MO[k].fig))
    && (!f || `${MO[k].title} ${MO[k].hint} ${MO[k].group}`.toLowerCase().includes(f)));
  const color = (g: MoGroup) => MO_TONE[g === "Figures" ? "ink" : g === "E-mail" ? "green" : g === "Social" ? "violet" : g === "Audiences & forms" ? "amber" : "blue"];
  return createPortal(
    <aside className="hb-lib mo-lib" role="dialog" aria-label="Add to your overview">
      <header className="hb-lib-h">
        <div>
          <b>Add to your overview</b>
          <span>Everything fits one screen: make room by resizing or taking a card off.</span>
        </div>
        <button type="button" className="hb-lib-x" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </header>
      <label className="hb-lib-q">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search cards and figures" />
      </label>
      <div className="hb-lib-kind" role="tablist">
        {(["all", "cards", "figs"] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} className={kind === k ? "is-on" : ""} onClick={() => setKind(k)}>{k === "all" ? "Everything" : k === "cards" ? "Cards" : "Figures"}</button>
        ))}
      </div>
      <nav className="hb-lib-depts">
        <button type="button" className={grp === "all" ? "is-on" : ""} onClick={() => setGrp("all")}>All <i>{MO_KEYS.length}</i></button>
        {MO_GROUPS.map((g) => (
          <button key={g} type="button" className={grp === g ? "is-on" : ""} onClick={() => setGrp(g)} style={{ ["--c" as string]: color(g) } as CSSProperties}>
            <em />{g} <i>{MO_KEYS.filter((k) => MO[k].group === g).length}</i>
          </button>
        ))}
      </nav>
      <div className="hb-lib-list">
        {list.length === 0 && <p className="hb-lib-none">Nothing matches “{q}”.</p>}
        {MO_GROUPS.map((g) => {
          const mine = list.filter((k) => MO[k].group === g);
          if (!mine.length) return null;
          return (
            <section key={g} className="hb-lib-sec" style={{ ["--c" as string]: color(g) } as CSSProperties}>
              <h3><em />{g}</h3>
              {mine.map((k) => {
                const on = onBoard.has(k);
                return (
                  <div key={k} className={`hb-lib-it ${on ? "is-in" : ""}`}>
                    <span className={`hb-lib-pic ${MO[k].fig ? "is-fig" : ""}`}>{MO[k].ico()}</span>
                    <span className="hb-lib-txt">
                      <b>{MO[k].title}</b>
                      <small>{MO[k].hint}</small>
                      {on && <span className="hb-lib-where">On the overview</span>}
                    </span>
                    <span className="hb-lib-acts">
                      {on
                        ? <button type="button" className="is-rm" onClick={() => onRemove(k)} title="Take it off the overview">Remove</button>
                        : <button type="button" className="is-add" onClick={() => onAdd(k)} title="Add it to the overview">+ Add</button>}
                    </span>
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
      <footer className="hb-lib-f">Your overview is yours: everyone arranges their own.</footer>
    </aside>,
    document.body,
  );
}
const fmtDay = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—");

/* ═══════════════════════════ E-mail ═══════════════════════════ */
type EmGroup = "all" | "active" | "draft" | "done" | "closed" | "archived";
type EmCol = "audience" | "status" | "sent" | "opened" | "clicked" | "replies" | "bounced" | "unsub" | "failed" | "when" | "created" | "from" | "progress";
type EmRow = { c: MkCampaign; g: CampAgg; sent: number; list: MkList | undefined };
const EM_COLS: Record<EmCol, { label: string; hint: string; w: string; num?: boolean; key: (r: EmRow) => number | string }> = {
  audience: { label: "Audience", hint: "The list it goes to", w: "minmax(0, 1.2fr)", key: (r) => r.list?.name ?? "" },
  status: { label: "Status", hint: "Draft, scheduled, sending, sent…", w: "minmax(132px, 0.95fr)", key: (r) => r.c.status },
  sent: { label: "Sent", hint: "Delivered to the mail server", w: "86px", num: true, key: (r) => r.sent },
  opened: { label: "Opened", hint: "Open rate, with a bar", w: "minmax(104px, 0.75fr)", key: (r) => (r.sent ? r.g.opened / r.sent : -1) },
  clicked: { label: "Clicked", hint: "Click rate, with a bar", w: "minmax(104px, 0.75fr)", key: (r) => (r.sent ? r.g.clicked / r.sent : -1) },
  replies: { label: "Replies", hint: "People who answered", w: "92px", num: true, key: (r) => r.g.replied },
  bounced: { label: "Bounced", hint: "Addresses that didn't take it", w: "96px", num: true, key: (r) => r.g.bounced },
  unsub: { label: "Opted out", hint: "Unsubscribed from this e-mail", w: "100px", num: true, key: (r) => r.g.unsub },
  failed: { label: "Failed", hint: "Couldn't be sent", w: "86px", num: true, key: (r) => r.g.failed },
  when: { label: "When", hint: "Sent, scheduled or last edited", w: "minmax(118px, 0.8fr)", key: (r) => r.c.started_at ?? r.c.scheduled_at ?? r.c.updated_at ?? "" },
  created: { label: "Created", hint: "When the campaign was made", w: "minmax(104px, 0.7fr)", key: (r) => r.c.created_at ?? "" },
  from: { label: "From", hint: "The mailbox it's sent from", w: "minmax(0, 1fr)", key: (r) => r.c.from_mailbox ?? "" },
  progress: { label: "Progress", hint: "How much of the list has been sent", w: "minmax(110px, 0.8fr)", key: (r) => (r.g.total ? (r.g.sent + r.g.failed) / r.g.total : 0) },
};
const EM_KEYS = Object.keys(EM_COLS) as EmCol[];
const EM_DEFAULT: EmCol[] = ["audience", "status", "sent", "opened", "clicked", "replies"];
const EM_COL_PREF = "mkEmailCols";
type EmLay = "list" | "cards";
const EM_KPI_PREF = "mkEmailKpis";
const emIco = {
  send: "M22 2 11 13M22 2l-7 20-4-9-9-4z", mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z",
  click: "M9 9l11 4-4.6 1.6L13.8 19zM5 3v3M3 5h3", reply: "M10 7 4 12l6 5M4 12h10a6 6 0 0 1 6 6v1", out: "M18 6 6 18M6 6l12 12",
  bounce: "M3 5h18v14H3zM4 7l8 6 8-6", draft: "M4 20h4L19 9l-4-4L4 16z", run: "M13 2 3 14h9l-1 8 10-12h-9l1-8z", cal: "M3 4.5h18v16H3zM3 9h18M8 2.5v4M16 2.5v4",
  best: "M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z", list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
};
type EmCtx = { campaigns: MkCampaign[]; agg: Map<string, CampAgg>; lists: MkList[]; unsubs: MkUnsub[] };
const emSum = (c: EmCtx, xs = c.campaigns) => xs.reduce((a, k) => { const g = c.agg.get(k.id) ?? blankAgg(); (Object.keys(a) as (keyof CampAgg)[]).forEach((q) => { a[q] += g[q]; }); return a; }, blankAgg());
const emPct = (a: number, b: number) => (b > 0 ? (Math.round((a / b) * 1000) / 10).toLocaleString("es-ES") : "—");
const EM_KPIS: FigDef<EmCtx>[] = [
  { key: "sent", label: "Campaigns sent", ico: emIco.send, calc: (c) => {
    const n = c.campaigns.filter((k) => k.status === "sent").length, act = c.campaigns.filter((k) => ["sending", "paused", "scheduled"].includes(k.status)).length, dr = c.campaigns.filter((k) => k.status === "draft").length;
    return { v: String(n), sub: `${act} in progress · ${dr} draft${dr === 1 ? "" : "s"}` };
  } },
  { key: "delivered", label: "Delivered", ico: emIco.mail, calc: (c) => { const a = emSum(c); return { v: String(a.sent), sub: a.failed ? `${fmtN(a.failed)} failed` : "none failed", bar: a.total ? (a.sent / a.total) * 100 : null }; } },
  { key: "open", label: "Open rate", ico: emIco.eye, calc: (c) => { const a = emSum(c); return { v: emPct(a.opened, a.sent), unit: a.sent ? "%" : undefined, sub: `${fmtN(a.opened)} people opened`, bar: a.sent ? (a.opened / a.sent) * 100 : 0 }; } },
  { key: "click", label: "Click rate", ico: emIco.click, calc: (c) => { const a = emSum(c); return { v: emPct(a.clicked, a.sent), unit: a.sent ? "%" : undefined, sub: `${fmtN(a.clicked)} people clicked`, bar: a.sent ? (a.clicked / a.sent) * 100 : 0 }; } },
  { key: "replies", label: "Replies", ico: emIco.reply, calc: (c) => { const a = emSum(c); return { v: String(a.replied), sub: a.sent ? `${emPct(a.replied, a.sent)}% of delivered` : "No sends yet" }; } },
  { key: "unsub", label: "Unsubscribed", ico: emIco.out, calc: (c) => { const a = emSum(c); return { v: String(a.unsub), sub: a.sent ? `${emPct(a.unsub, a.sent)}% of delivered` : "—" }; } },
  { key: "bounce", label: "Bounce rate", ico: emIco.bounce, calc: (c) => { const a = emSum(c); return { v: emPct(a.bounced, a.sent), unit: a.sent ? "%" : undefined, sub: `${fmtN(a.bounced)} bounced`, bar: a.sent ? (a.bounced / a.sent) * 100 : 0 }; } },
  { key: "ctor", label: "Click-to-open", ico: emIco.click, calc: (c) => { const a = emSum(c); return { v: emPct(a.clicked, a.opened), unit: a.opened ? "%" : undefined, sub: "of those who opened, clicked", bar: a.opened ? (a.clicked / a.opened) * 100 : 0 }; } },
  { key: "active", label: "In progress", ico: emIco.run, calc: (c) => { const xs = c.campaigns.filter((k) => k.status === "sending" || k.status === "paused"); return { v: String(xs.length), sub: xs.length ? xs.map((k) => k.name).slice(0, 2).join(", ") : "Nothing sending now" }; } },
  { key: "scheduled", label: "Scheduled", ico: emIco.cal, calc: (c) => {
    const xs = c.campaigns.filter((k) => k.status === "scheduled" && k.scheduled_at).sort((a, b) => String(a.scheduled_at).localeCompare(String(b.scheduled_at)));
    return { v: String(xs.length), sub: xs[0] ? `next ${fmtWhen(xs[0].scheduled_at)}` : "Nothing scheduled" };
  } },
  { key: "drafts", label: "Drafts", ico: emIco.draft, calc: (c) => { const xs = c.campaigns.filter((k) => k.status === "draft"); return { v: String(xs.length), sub: xs.length ? `last edited ${fmtWhen(xs.map((k) => k.updated_at).sort().pop())}` : "No drafts" }; } },
  { key: "d30", label: "Delivered · 30 days", ico: emIco.mail, calc: (c) => {
    const xs = c.campaigns.filter((k) => k.started_at && Date.now() - new Date(k.started_at).getTime() < 30 * 864e5), a = emSum(c, xs);
    return { v: String(a.sent), sub: `${xs.length} campaign${xs.length === 1 ? "" : "s"} · ${emPct(a.opened, a.sent)}% opened` };
  } },
  { key: "best", label: "Best open rate", ico: emIco.best, calc: (c) => {
    const xs = c.campaigns.map((k) => ({ k, g: c.agg.get(k.id) ?? blankAgg() })).filter((r) => r.g.sent >= 10).sort((a, b) => b.g.opened / b.g.sent - a.g.opened / a.g.sent);
    return xs[0] ? { v: emPct(xs[0].g.opened, xs[0].g.sent), unit: "%", sub: xs[0].k.name, bar: (xs[0].g.opened / xs[0].g.sent) * 100 } : { v: "—", sub: "Needs a send of 10 or more" };
  } },
  { key: "lists", label: "Audience lists", ico: emIco.list, calc: (c) => ({ v: String(c.lists.length), sub: `${fmtN(c.unsubs.length)} people opted out in all` }) },
];

/** The column chooser: tick what you see, drag to put it in order (remembered for you). */
function EmColumns({ cols, onChange, onClose, at }: { cols: EmCol[]; onChange: (c: EmCol[]) => void; onClose: () => void; at: DOMRect }) {
  const [drag, setDrag] = useState<EmCol | null>(null);
  const order = [...cols, ...EM_KEYS.filter((k) => !cols.includes(k))];
  const move = (from: EmCol, to: EmCol) => {
    if (from === to || !cols.includes(from) || !cols.includes(to)) return;
    const next = cols.filter((k) => k !== from);
    next.splice(next.indexOf(to) + (cols.indexOf(from) < cols.indexOf(to) ? 1 : 0), 0, from);
    onChange(next);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const W = 320;
  return createPortal(
    <>
      <div className="em-scrim" onMouseDown={onClose} />
      <div className="em-cols" role="dialog" aria-label="Columns" style={{ top: Math.min(at.bottom + 8, window.innerHeight - 520), left: Math.max(12, Math.min(at.right - W, window.innerWidth - W - 12)), width: W }}>
        <header><b>Columns</b><small>Tick what you see · drag to put them in order</small></header>
        <div className="em-cols-fixed"><i>{MkIco.check}</i><span>Campaign</span><em>always first</em></div>
        <div className="em-cols-list">
          {order.map((k) => {
            const on = cols.includes(k);
            return (
              <div key={k} className={`em-col ${on ? "is-on" : ""} ${drag === k ? "is-drag" : ""}`} draggable={on}
                onDragStart={(e) => { setDrag(k); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", k); }}
                onDragOver={(e) => { if (drag && on) { e.preventDefault(); move(drag, k); } }}
                onDragEnd={() => setDrag(null)}>
                <span className="em-col-grip" aria-hidden="true">{on ? MhIco.grip : null}</span>
                <button type="button" className="em-col-tick" onClick={() => onChange(on ? cols.filter((c) => c !== k) : [...cols, k])} aria-pressed={on}>
                  <i>{on && MkIco.check}</i>
                  <span><b>{EM_COLS[k].label}</b><small>{EM_COLS[k].hint}</small></span>
                </button>
              </div>
            );
          })}
        </div>
        <footer><span>{cols.length} shown</span><button type="button" onClick={() => onChange(EM_DEFAULT)}>Back to the default</button></footer>
      </div>
    </>,
    document.body,
  );
}

function EmailTab({ x, view }: { x: HubCtx; /** campaigns, or the saved e-mail templates (the bar's drop-down) */ view: EmView }) {
  const [st, setSt] = useState<EmGroup>("all");
  const [q, setQ] = useState("");
  const [tpls, setTpls] = useState<MkTemplate[] | null>(null);
  const [tplMiss, setTplMiss] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [cols, setColsRaw] = useState<EmCol[]>(EM_DEFAULT);
  const [colPick, setColPick] = useState<DOMRect | null>(null);
  /** the list's sort and its column filters (each column header's menu, as on every other list) */
  const [fv, setFv] = useState<FView>(() => emptyView([]));
  /** a template open on its own (Templates › Edit / New template) */
  const [tplEdit, setTplEdit] = useState<MkTemplate | "new" | null>(null);
  useEffect(() => { loadMkTemplates().then((r) => { setTpls(r.rows); setTplMiss(r.missing); }); }, []);
  const tick0 = useRef(x.colsTick);
  useEffect(() => {
    if (x.colsTick === tick0.current) return;
    tick0.current = x.colsTick;
    const b = document.querySelector(".mkh-bar .am-btn")?.getBoundingClientRect();
    setColPick(b ?? new DOMRect(window.innerWidth - 40, 70, 0, 0));
  }, [x.colsTick]);
  useEffect(() => {
    loadPrefs().then((p) => {
      const v = (p as Record<string, unknown>)[EM_COL_PREF];
      if (Array.isArray(v)) { const xs = v.filter((k): k is EmCol => typeof k === "string" && k in EM_COLS); if (xs.length) setColsRaw(xs); }
    }).catch(() => {});
  }, []);
  const setCols = (next: EmCol[]) => { const clean = next.filter((k, i, a) => k in EM_COLS && a.indexOf(k) === i); setColsRaw(clean); savePref(EM_COL_PREF, clean).catch(() => {}); };
  const group = (c: MkCampaign): EmGroup => (c.archived_at ? "archived" : c.closed_at ? "closed" : c.status === "sending" || c.status === "paused" || c.status === "scheduled" ? "active" : c.status === "draft" ? "draft" : "done");
  // "All" is every open one; closed campaigns have their own choice
  const nBy = (g: EmGroup) => (g === "all" ? x.campaigns.filter((c) => !c.closed_at && !c.archived_at).length : x.campaigns.filter((c) => group(c) === g).length);
  const nq = norm(q);

  // the tools sit in the page's bar, next to the tabs
  const tools = (
    <div className="em-tools">
      {view === "campaigns" && (
        <div className="em-status">
          <Select size="sm" value={st} onChange={(v) => setSt((v || "all") as EmGroup)}
            options={([["all", "All"], ["active", "In progress"], ["draft", "Drafts"], ["done", "Sent"], ["closed", "Closed"], ["archived", "Archived"]] as [EmGroup, string][]).map(([v, l]) => ({ value: v, label: `${l} · ${nBy(v)}` }))} />
        </div>
      )}
      <label className={`em-search ${q ? "has-q" : ""}`}>{MkIco.search}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder={view === "templates" ? "Find a template" : "Find a campaign"} />{q && <button type="button" onClick={() => setQ("")} aria-label="Clear">{MhIco.x}</button>}</label>
      {view === "templates"
        ? <button type="button" className="em-new" onClick={() => setTplEdit("new")} disabled={tplMiss} title="New template">{MkIco.plus}<span>New template</span></button>
        : <button type="button" className="em-new" onClick={() => x.openCampaign("new")} disabled={x.missing} title="New campaign">{MkIco.plus}<span>New campaign</span></button>}
    </div>
  );
  const portal = x.bar ? createPortal(tools, x.bar) : null;

  if (tplEdit) {
    return <Composer key={tplEdit === "new" ? "new" : tplEdit.id} x={x} campaign={null} tplEdit={tplEdit} onBack={() => setTplEdit(null)} onSaved={() => {}}
      onTplSaved={(t) => { setTpls((xs) => [t, ...(xs ?? []).filter((y) => y.id !== t.id)]); setTplEdit(null); }} />;
  }
  if (view === "templates") return <div className="mkx-page em">{portal}<TemplatesView x={x} tpls={tpls} setTpls={setTpls} missing={tplMiss} seg={null} q={q} lay="list" onEdit={setTplEdit} /></div>;
  const rows: EmRow[] = x.campaigns.map((c) => { const g = x.agg.by.get(c.id) ?? blankAgg(); return { c, g, sent: g.sent || c.stats.sent || 0, list: x.lists.find((y) => y.id === c.list_id) }; });
  const picked = rows.filter((r) => (st === "all" ? !r.c.closed_at && !r.c.archived_at : group(r.c) === st) && (!nq || norm(`${r.c.name} ${r.c.subject}`).includes(nq)));
  // each column filters and sorts from its header (the same menu as every other list)
  const uq = (xs: string[]) => [...new Set(xs)].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }));
  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
  const whenOf = (c: MkCampaign) => (c.status === "scheduled" ? c.scheduled_at : c.status === "draft" ? c.updated_at : c.finished_at ?? c.started_at) ?? null;
  const EF: Record<"name" | EmCol, FField<EmRow>> = {
    name: { key: "name", label: "Campaign", group: "", type: "text", get: (r) => `${r.c.name} ${r.c.subject ?? ""}`, sort: (r) => r.c.name.toLowerCase() },
    audience: { key: "audience", label: "Audience", group: "", type: "select", get: (r) => r.list?.name ?? "No list", options: () => uq(rows.map((r) => r.list?.name ?? "No list")) },
    status: { key: "status", label: "Status", group: "", type: "select", get: (r) => STATUS_LABEL[r.c.status], options: () => uq(rows.map((r) => STATUS_LABEL[r.c.status])) },
    sent: { key: "sent", label: "Sent", group: "", type: "number", get: (r) => r.sent || null },
    opened: { key: "opened", label: "Opened %", group: "", type: "number", get: (r) => pct(r.g.opened, r.sent) },
    clicked: { key: "clicked", label: "Clicked %", group: "", type: "number", get: (r) => pct(r.g.clicked, r.sent) },
    replies: { key: "replies", label: "Replies", group: "", type: "number", get: (r) => r.g.replied || null },
    bounced: { key: "bounced", label: "Bounced", group: "", type: "number", get: (r) => r.g.bounced || null },
    unsub: { key: "unsub", label: "Opted out", group: "", type: "number", get: (r) => r.g.unsub || null },
    failed: { key: "failed", label: "Failed", group: "", type: "number", get: (r) => r.g.failed || null },
    when: { key: "when", label: "When", group: "", type: "date", get: (r) => whenOf(r.c) },
    created: { key: "created", label: "Created", group: "", type: "date", get: (r) => r.c.created_at ?? null },
    from: { key: "from", label: "From", group: "", type: "select", get: (r) => r.c.from_mailbox || "Default mailbox", options: () => uq(rows.map((r) => r.c.from_mailbox || "Default mailbox")) },
    progress: { key: "progress", label: "Progress %", group: "", type: "number", get: (r) => (r.g.total ? Math.round(((r.g.sent + r.g.failed) / r.g.total) * 100) : r.c.status === "sent" ? 100 : 0) },
  };
  const shown = applyView(picked, Object.values(EF), fv);
  const filtered = fv.conds.length > 0;
  const rename = async (c: MkCampaign, nm: string) => { const r = await saveCampaignRow({ name: nm }, c.id); if (r.error) { x.toast(r.error); return false; } await x.reload(); x.toast("Renamed"); return true; };
  const duplicate = async (c: MkCampaign) => {
    setBusy(c.id);
    const r = await saveCampaignRow({ name: `${c.name} (copy)`, list_id: c.list_id, from_mailbox: c.from_mailbox, reply_to: c.reply_to, subject: c.subject, preheader: c.preheader ?? null, body_html: c.body_html, track_opens: c.track_opens ?? true, track_clicks: c.track_clicks ?? true });
    setBusy(null);
    if (r.error) x.toast(r.error); else { await x.reload(); x.toast("Copied — the copy is a draft"); }
  };
  /** archive: off the list (numbers kept); restore: back on it */
  const archive = async (c: MkCampaign, on: boolean) => {
    setBusy(c.id);
    const { error } = await supabase.from("marketing_campaigns").update({ archived_at: on ? new Date().toISOString() : null }).eq("id", c.id);
    setBusy(null);
    if (error) { x.toast(/archived_at|column|schema cache/i.test(error.message) ? "Run 172_mk_campaign_archive.sql in Supabase first." : error.message); return; }
    await x.reload();
    x.toast(on ? `“${c.name}” archived — it's under Archived` : `“${c.name}” is back in the list`);
  };
  const remove = async (c: MkCampaign) => {
    const { error } = await supabase.from("marketing_campaigns").delete().eq("id", c.id).eq("status", "draft");
    if (error) x.toast(error.message); else { await x.reload(); x.toast("Draft deleted"); }
  };
  if (!x.campaigns.length) {
    return (
      <div className="mkx-page">
        {portal}
        <div className="mkx-scroll">
          <div className="mk-empty">
            <div className="mk-empty-art" aria-hidden="true"><span className="is-a">{MkIco.mail}</span><span className="is-b">{MhIco.eye}</span><span className="is-c">{MhIco.reply}</span></div>
            <h3>Send your first campaign</h3>
            <p>{x.lists.length ? "Pick a list, write the e-mail (or let AI draft it), send yourself a test and go. You'll see who opens, clicks and replies." : "First save a list of the people you want to reach, then write the e-mail here."}</p>
            <div className="mk-empty-acts">
              {x.lists.length
                ? <button className="mk-btn is-primary is-big" onClick={() => x.openCampaign("new")} disabled={x.missing}>{MkIco.plus}New campaign</button>
                : <button className="mk-btn is-primary is-big" onClick={() => x.go("audiences")}>{MkIco.list}Build a list</button>}
            </div>
          </div>
        </div>
      </div>
    );
  }
  // the actions: copy · archive · (delete, on drafts) · open — round 30 px buttons
  const grid = ["minmax(220px, 2.4fr)", ...cols.map((k) => EM_COLS[k].w), "134px"].join(" ");
  const head = (k: EmCol | "name", label: string, num?: boolean) => (
    <ColumnHead key={k} label={label} view={fv} onView={setFv} rows={picked} fields={[EF[k]]} className={`em-th ${num ? "is-num" : ""}`} />
  );
  const cell = (k: EmCol, r: EmRow): React.ReactNode => {
    const { c, g, sent: sentish } = r;
    switch (k) {
      case "audience": return <span className="em-aud">{r.list ? <><i>{r.list.entity === "companies" ? MkIco.building : MkIco.people}</i><span>{r.list.name}</span></> : <em>No list</em>}</span>;
      case "status": return (
        <span className="em-st">
          <span className={`em-pill is-${c.status}`}>{(c.status === "sending" && x.runner.running === c.id) && <i className="mk-pulse" />}{STATUS_LABEL[c.status]}</span>
          {(c.status === "sending" || c.status === "paused") && <i className="em-mini"><i style={{ width: `${(r.g.total ? (g.sent + g.failed) / g.total : 0) * 100}%` }} /></i>}
        </span>
      );
      case "sent": return <b className="em-n">{sentish ? fmtN(sentish) : "—"}</b>;
      case "opened": case "clicked": {
        const n = k === "opened" ? g.opened : g.clicked;
        return <span className={`em-rate is-${k} ${sentish ? "" : "is-none"}`}><i><i style={{ width: `${sentish ? (n / sentish) * 100 : 0}%` }} /></i><b>{sentish ? fmtPct(n, sentish) : "—"}</b></span>;
      }
      case "replies": return <b className="em-n">{g.replied ? fmtN(g.replied) : "—"}</b>;
      case "bounced": return <b className="em-n">{g.bounced ? fmtN(g.bounced) : "—"}</b>;
      case "unsub": return <b className="em-n">{g.unsub ? fmtN(g.unsub) : "—"}</b>;
      case "failed": return <b className="em-n">{g.failed ? fmtN(g.failed) : "—"}</b>;
      case "when": return <span className="em-when"><b>{c.status === "scheduled" ? fmtWhen(c.scheduled_at) : c.status === "draft" ? fmtWhen(c.updated_at) : fmtWhen(c.finished_at ?? c.started_at)}</b><em>{c.status === "scheduled" ? "goes out" : c.status === "draft" ? "edited" : c.status === "sent" ? "sent" : "started"}</em></span>;
      case "created": return <span className="em-when"><b>{fmtDay(c.created_at)}</b></span>;
      case "from": return <span className="em-from">{c.from_mailbox || <em>Default mailbox</em>}</span>;
      case "progress": { const p = g.total ? (g.sent + g.failed) / g.total : c.status === "sent" ? 1 : 0; return <span className="em-rate is-prog"><i><i style={{ width: `${p * 100}%` }} /></i><b>{Math.round(p * 100)}%</b></span>; }
    }
  };
  return (
    <div className="mkx-page em">
      {portal}
      <KpiStrip className="em-kpis" defs={EM_KPIS} ctx={{ campaigns: x.campaigns, agg: x.agg.by, lists: x.lists, unsubs: x.unsubs }} prefKey={EM_KPI_PREF} defaults={["sent", "delivered", "open", "click", "replies", "unsub"]} />
      {st === "archived" && (
        <div className="em-arch-note">
          <span className="em-arch-ico">{MkIco.archive}</span>
          <span><b>Archived campaigns</b><em>Off the list, with their sends, opens and clicks kept. Restore one to put it back.</em></span>
          <button type="button" onClick={() => setSt("all")}>{MkIco.back}Back to all</button>
        </div>
      )}
      <div className="em-list" style={{ ["--em-grid" as string]: grid } as CSSProperties}>
        <div className="em-head em-row">
          {head("name", "Campaign")}
          {cols.map((k) => head(k, EM_COLS[k].label, EM_COLS[k].num))}
          <span className="em-th-end" />
        </div>
        <div className="em-body">
          {shown.map((r, i) => {
            const c = r.c;
            return (
              <div key={c.id} role="button" tabIndex={0} className={`em-row em-tr is-${c.status} ${c.archived_at ? "is-archived" : ""}`} style={{ ["--i" as string]: Math.min(i, 14) } as CSSProperties}
                onClick={() => x.openCampaign(c.id)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) x.openCampaign(c.id); }}>
                <span className="em-name">
                  <i className={`em-ava is-${c.status}`}>{c.status === "draft" ? MhIco.edit : c.status === "scheduled" ? MhIco.cal : c.status === "sending" || c.status === "paused" ? MkIco.send : MkIco.mail}</i>
                  <span><MkRename tag="b" name={c.name} onSave={(nm) => rename(c, nm)} /><em><ChipText text={c.subject} empty="No subject yet" /></em></span>
                </span>
                {cols.map((k) => <span key={k} className={`em-td is-${k} ${EM_COLS[k].num ? "is-num" : ""}`}>{cell(k, r)}</span>)}
                <span className="em-acts" onClick={(e) => e.stopPropagation()}>
                  {c.archived_at ? (
                    <button className="em-restore" disabled={busy === c.id} onClick={() => void archive(c, false)} title={`Archived ${fmtWhen(c.archived_at)} — put it back in the list`}>{MkIco.unarchive}<span>Restore</span></button>
                  ) : (
                    <>
                      <button className="em-ico" title="Make a copy" aria-label="Make a copy" disabled={busy === c.id} onClick={() => void duplicate(c)}>{MkIco.copy}</button>
                      <button className="em-ico" aria-label="Archive" disabled={busy === c.id || c.status === "sending" || c.status === "scheduled"}
                        title={c.status === "sending" ? "It's sending — pause or cancel it first" : c.status === "scheduled" ? "It's scheduled — unschedule it first" : "Archive — off the list, its numbers kept"}
                        onClick={() => void archive(c, true)}>{MkIco.archive}</button>
                    </>
                  )}
                  {c.status === "draft" && <MkConfirm className="em-ico" label={MhIco.trash} ask="Delete draft?" yes="Delete" onYes={() => void remove(c)} />}
                  <i className="em-go">{moArrow}</i>
                </span>
              </div>
            );
          })}
          {!shown.length && <div className="em-none">{st === "archived" ? MkIco.archive : MkIco.mail}<span>{q ? `Nothing matches “${q}”.` : filtered ? "No campaign matches the column filters." : st === "archived" ? "No archived campaigns. Archive one from its row — its numbers stay." : "No campaigns here."}</span>
            {filtered && <button type="button" className="em-clear" onClick={() => setFv({ ...fv, conds: [] })}>Clear the filters</button>}</div>}
        </div>
      </div>
      {colPick && <EmColumns cols={cols} onChange={setCols} onClose={() => setColPick(null)} at={colPick} />}
    </div>
  );
}

/** Marketing › E-mail › Templates: the e-mails kept to start campaigns from — as cards or as a list. */
function TemplatesView({ x, tpls, setTpls, missing, seg, q: qIn, lay = "cards", onEdit }: {
  x: HubCtx; tpls: MkTemplate[] | null; setTpls: (f: (xs: MkTemplate[] | null) => MkTemplate[] | null) => void; missing: boolean; seg: React.ReactNode; q?: string;
  lay?: EmLay; onEdit?: (t: MkTemplate | "new") => void;
}) {
  const [q0, setQ] = useState("");
  /** with the page's bar holding the search (qIn), the view has no toolbar of its own */
  const q = qIn ?? q0;
  const [ren, setRen] = useState<{ id: string; name: string } | null>(null);
  const [peek, setPeek] = useState<MkTemplate | null>(null);
  const nq = norm(q);
  const shown = (tpls ?? []).filter((t) => !nq || norm(`${t.name} ${t.subject}`).includes(nq));
  const use = (t: MkTemplate) => { pendingTpl = t; x.openCampaign("new"); };
  const rename = async () => {
    if (!ren) return;
    const t = (tpls ?? []).find((y) => y.id === ren.id);
    if (!t || !ren.name.trim() || ren.name.trim() === t.name) { setRen(null); return; }
    const r = await saveMkTemplate({ ...t, name: ren.name });
    setRen(null);
    if (r.error || !r.row) { x.toast(r.error ?? "Not saved"); return; }
    setTpls((xs) => (xs ?? []).map((y) => (y.id === r.row!.id ? r.row! : y)));
  };
  const drop = async (t: MkTemplate) => {
    const e = await deleteMkTemplate(t.id);
    if (e) { x.toast(e); return; }
    setTpls((xs) => (xs ?? []).filter((y) => y.id !== t.id));
    x.toast(`“${t.name}” deleted`);
  };
  /** a copy to start another template from */
  const copy = async (t: MkTemplate) => {
    const r = await saveMkTemplate({ name: `${t.name} (copy)`, subject: t.subject, preheader: t.preheader, body_html: t.body_html });
    if (r.error || !r.row) { x.toast(r.error ?? "Not copied"); return; }
    setTpls((xs) => [r.row!, ...(xs ?? [])]);
    x.toast(`Copied — “${r.row.name}”`);
  };
  const nameOf = (t: MkTemplate) => (ren?.id === t.id
    ? <input className="mk-input mkt-ren" autoFocus value={ren.name} onChange={(e) => setRen({ id: t.id, name: e.target.value })} onBlur={() => void rename()} onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") void rename(); if (e.key === "Escape") setRen(null); }} aria-label="Template name" />
    : <b className="mkt-name" title={t.name}>{t.name}</b>);
  const icons = (t: MkTemplate, preview = true) => (
    <>
      <button className="em-ico" title="Rename" aria-label="Rename" onClick={() => setRen({ id: t.id, name: t.name })}>{MhIco.edit}</button>
      <button className="em-ico" title="Make a copy" aria-label="Make a copy" onClick={() => void copy(t)}>{MkIco.copy}</button>
      <MkConfirm className="em-ico" label={MhIco.trash} ask={`Delete “${t.name}”?`} yes="Delete" onYes={() => void drop(t)} />
      {preview && <button className="em-ico" title="Preview" aria-label="Preview" onClick={() => setPeek(t)}>{MhIco.eye}</button>}
    </>
  );
  const acts = (t: MkTemplate, withIcons = true) => (
    <span className="mtp-acts" onClick={(e) => e.stopPropagation()}>
      {withIcons && icons(t)}
      {onEdit && <button className="mtp-btn" onClick={() => onEdit(t)} title="Change the template">{MhIco.edit}<span>Edit</span></button>}
      <button className="mtp-btn is-go" onClick={() => use(t)} disabled={x.missing} title="Start a campaign from it">{MkIco.send}<span>Use</span></button>
    </span>
  );
  return (
    <div className="mkh-email mtp">
      {qIn === undefined && (
        <div className="mkh-toolbar">
          {seg}
          <label className="mk-search">{MkIco.search}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a template" /></label>
          <span className="mk-grow" />
          <button className="mk-btn is-primary" onClick={() => x.openCampaign("new")} disabled={x.missing}>{MkIco.plus}New campaign</button>
        </div>
      )}
      {tpls == null ? <MkLoading /> : missing ? (
        <div className="mk-empty-sm is-wide">{MhIco.tpl}<span>{NEEDS_TPL}</span></div>
      ) : !tpls.length ? (
        <div className="mk-empty">
          <div className="mk-empty-art" aria-hidden="true"><span className="is-a">{MhIco.tpl}</span><span className="is-b">{MkIco.mail}</span><span className="is-c">{MkIco.copy}</span></div>
          <h3>No templates yet</h3>
          <p>Write one here, or keep a campaign's e-mail with <b>Templates › Save as template</b> while you write it. The subject, preview line, text and footer are kept to start the next campaigns from.</p>
          <div className="mk-empty-acts">{onEdit && <button className="mk-btn is-primary is-big" onClick={() => onEdit("new")}>{MkIco.plus}New template</button>}</div>
        </div>
      ) : lay === "list" ? (
        <div className="mtp-list">
          <div className="mtp-row mtp-head"><span>Template</span><span>Preview line</span><span>Used</span><span>Edited</span><span /></div>
          <div className="mtp-body">
            {shown.map((t, i) => (
              <div key={t.id} role="button" tabIndex={0} className="mtp-row mtp-tr" style={{ "--i": Math.min(i, 14) } as CSSProperties} onClick={() => setPeek(t)}
                onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) setPeek(t); }}>
                <span className="mtp-name"><i className="mtp-ava">{MhIco.tpl}</i><span>{nameOf(t)}<em><ChipText text={t.subject} empty="No subject" /></em></span></span>
                <span className="mtp-pre">{t.preheader || <em>—</em>}</span>
                <span className="mtp-used"><b>{t.used_count ? `${fmtN(t.used_count)}×` : "—"}</b></span>
                <span className="mtp-when">{fmtWhen(t.updated_at)}</span>
                {acts(t)}
              </div>
            ))}
            {!shown.length && <div className="em-none">{MhIco.tpl}<span>No template matches “{q}”.</span></div>}
          </div>
        </div>
      ) : (
        <div className="mtp-grid">
          {onEdit && !nq && (
            <button className="mtp-card mtp-new" onClick={() => onEdit("new")}>
              <span className="mtp-new-ico">{MkIco.plus}</span><b>New template</b><em>Write an e-mail to start campaigns from</em>
            </button>
          )}
          {shown.map((t, i) => (
            <article key={t.id} className="mtp-card" style={{ "--i": Math.min(i, 12) } as CSSProperties}>
              <div className="mtp-art-wrap">
                <button className="mtp-art" onClick={() => setPeek(t)} aria-label={`Preview ${t.name}`}>
                  <MailThumb subject={t.subject} body={t.body_html} preheader={t.preheader} />
                  {t.used_count > 0 && <span className="mtp-used-pill">{MkIco.send}Used {fmtN(t.used_count)}×</span>}
                </button>
                <span className="mtp-icons" onClick={(e) => e.stopPropagation()}>{icons(t, false)}</span>
              </div>
              <div className="mtp-b">
                {nameOf(t)}
                <em><ChipText text={t.subject} empty="No subject" /></em>
              </div>
              <div className="mtp-f"><span className="mtp-when" title="Edited">{fmtWhen(t.updated_at)}</span>{acts(t, false)}</div>
            </article>
          ))}
          {!shown.length && <div className="em-none">{MhIco.tpl}<span>No template matches “{q}”.</span></div>}
        </div>
      )}
      {peek && <TemplatePeek x={x} t={peek} onClose={() => setPeek(null)} onUse={() => { const t = peek; setPeek(null); use(t); }} onEdit={onEdit ? () => { const t = peek; setPeek(null); onEdit(t); } : undefined} />}
    </div>
  );
}

/** A template, big: the e-mail on the left (desktop / phone), what it is and what to do with it on the right. */
function TemplatePeek({ x, t, onClose, onUse, onEdit }: { x: HubCtx; t: MkTemplate; onClose: () => void; onUse: () => void; onEdit?: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const from = x.outlookMail || x.me.email || "you@company.com";
  const doc = useMemo(() => mailDoc(buildMail({ subject: t.subject, body_html: t.body_html, preheader: t.preheader ?? "", track_opens: false, track_clicks: false }, { id: "preview", merge: DEMO_MERGE }, { tracking: false, from }).html), [t, from]);
  return createPortal(
    <div className="mkh-modal-bg mtp-peek-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mtp-peek is-v2" role="dialog" aria-modal="true" aria-label={t.name}>
        <header className="mtp-peek-h">
          <span className="mtp-peek-ico">{MhIco.tpl}</span>
          <div className="mtp-peek-t">
            <h2 title={t.name}>{t.name}</h2>
            <span>
              <i className={t.used_count ? "is-used" : ""}>{t.used_count ? `Used ${fmtN(t.used_count)}×` : "Not used yet"}</i>
              <em>Edited {fmtWhen(t.updated_at)}</em>
              {/\{\{/.test(`${t.subject} ${t.body_html}`) && <em title="Fields like {{first_name}} are filled in for each person — here with a sample contact">Personalised</em>}
            </span>
          </div>
          {onEdit && <button className="mtp-peek-alt" onClick={onEdit}>{MhIco.edit}Edit</button>}
          <button className="mtp-peek-go" onClick={onUse} disabled={x.missing}>{MkIco.send}Use this template</button>
          <button className="mtp-peek-x" onClick={onClose} aria-label="Close">{MhIco.x}</button>
        </header>
        <div className="mtp-peek-pv">
          <MailPreview doc={doc} subject={mergeText(t.subject, DEMO_MERGE, false)} preheader={t.preheader ? mergeText(t.preheader, DEMO_MERGE, false) : ""} from={from} to="Laura Gil <laura@example.com>"
            nav={<span className="mst-pv-nav is-demo" title="The template's fields are filled in with this sample contact"><em><b>As Laura Gil</b><small>sample contact</small></em></span>} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** A connected app's mark (Settings › Integrations logos). */
const MARKS: Record<string, { c: string; t: string }> = { ionos: { c: "#003d8f", t: "IO" } };
function BrandMark({ k, s: size = 34 }: { k: string; s?: number }) {
  const b = BRANDS[k], m = MARKS[k];
  return (
    <span className="mst-brand" style={{ ["--c" as string]: b?.hex ?? m?.c ?? "#5a7d6d", width: size, height: size, fontSize: m ? size * 0.34 : undefined } as CSSProperties}>
      {b ? <svg viewBox="0 0 24 24" width={size * 0.5} height={size * 0.5} aria-label={b.title} role="img"><path d={b.path} fill="currentColor" /></svg> : m?.t ?? k.slice(0, 2)}
    </span>
  );
}

/* ═══════════ the e-mail studio: popovers, a phone / desktop preview, thumbnails ═══════════ */
type CpPop = null | "fields" | "form" | "tpl" | "ai" | "foot";
const CpIco = {
  braces: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M8 4H7a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2h1M16 4h1a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2h-1" /></svg>,
  bullets: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" fill="currentColor" /><circle cx="4.5" cy="12" r="1" fill="currentColor" /><circle cx="4.5" cy="18" r="1" fill="currentColor" /></svg>,
  numbers: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 6h10M10 12h10M10 18h10M4 5l1.5-1v5M3.6 14.2c.3-.7 1-1.1 1.7-1 1.4.2 1.4 1.8.3 2.6L3.5 17.5H6" /></svg>,
  desktop: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>,
  phone: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></svg>,
  rows: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="4.5" width="17" height="4" rx="2" /><rect x="3.5" y="10" width="17" height="4" rx="2" /><rect x="3.5" y="15.5" width="17" height="4" rx="2" /></svg>,
  cards: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="3.5" width="7.5" height="7.5" rx="2" /><rect x="13" y="3.5" width="7.5" height="7.5" rx="2" /><rect x="3.5" y="13" width="7.5" height="7.5" rx="2" /><rect x="13" y="13" width="7.5" height="7.5" rx="2" /></svg>,
};
const DEMO_MERGE: Record<string, string> = { first_name: "Laura", last_name: "Gil", full_name: "Laura Gil", company: "Acme Iberia", position: "CFO", city: "Madrid", email: "laura@example.com" };

/** A small floating panel under (or over) its button; closes on a click outside or Esc. Dropdowns opened inside it don't close it. */
function MkPop({ onClose, className = "", children }: { onClose: () => void; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || ref.current?.contains(t) || ref.current?.parentElement?.contains(t) || t.closest(".sel-pop, .sel-layer, .dp-pop, .dp-layer, .tp-pop, .tp-layer, [role='dialog']")) return;
      close.current();
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close.current(); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, []);
  return <div ref={ref} className={className} role="group">{children}</div>;
}

const mailDoc = (html: string, pad = 22) => isFullDoc(html) ? html : `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0}body{padding:${pad}px;background:#fff}a{color:#0a6f4d}img{max-width:100%;height:auto}</style></head><body>${html}</body></html>`;

/** The e-mail as people will see it: the inbox line, then the opened e-mail — on a desktop or on a phone. */
function MailPreview({ doc, subject, preheader, from, to, nav }: { doc: string; subject: string; preheader: string; from: string; to: string; nav?: React.ReactNode }) {
  const [dev, setDevRaw] = useState<"desktop" | "phone">(() => { try { return localStorage.getItem("mk-pv-dev") === "phone" ? "phone" : "desktop"; } catch { return "desktop"; } });
  const setDev = (d: "desktop" | "phone") => { setDevRaw(d); try { localStorage.setItem("mk-pv-dev", d); } catch { /* private mode */ } };
  return (
    <div className={`mst-pv is-${dev}`}>
      <div className="mst-pv-h">
        <b>Preview</b>
        {nav}
        <span className="mk-grow" />
        <div className="mst-dev" role="tablist" aria-label="Preview on">
          <button role="tab" aria-selected={dev === "desktop"} className={dev === "desktop" ? "is-on" : ""} onClick={() => setDev("desktop")} title="Desktop">{CpIco.desktop}</button>
          <button role="tab" aria-selected={dev === "phone"} className={dev === "phone" ? "is-on" : ""} onClick={() => setDev("phone")} title="Phone">{CpIco.phone}</button>
        </div>
      </div>
      <div className="mst-pv-stage">
        <div className="mst-pv-dev">
          <div className="mst-pv-mail">
            <div className="mst-pv-head">
              <b className="mst-pv-subj" title={subject || undefined}>{subject || <i>No subject</i>}</b>
              {preheader && <span className="mst-pv-pre" title="Preview line: what inboxes show after the subject">{preheader}</span>}
              <div className="mst-pv-from">
                <span className="mst-pv-av">{initials(from)}</span>
                <span className="mst-pv-who"><b title={from}>{from}</b><small title={to}>to {to}</small></span>
                <time>now</time>
              </div>
            </div>
            <iframe title="E-mail preview" sandbox="" srcDoc={doc} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** A campaign's or a template's e-mail, small: what the card shows. */
function MailThumb({ subject, body, preheader }: { subject: string; body: string; preheader?: string | null }) {
  const doc = useMemo(() => mailDoc(buildMail({ subject, body_html: body || "<p style=\"color:#9aa6a1\">No text yet</p>", preheader: preheader ?? "", track_opens: false, track_clicks: false }, { id: "thumb", merge: DEMO_MERGE }, { tracking: false, from: "you@company.com" }).html, 26), [subject, body, preheader]);
  return <span className="mk-thumb" aria-hidden="true"><iframe title="" tabIndex={-1} sandbox="" srcDoc={doc} loading="lazy" /></span>;
}

function CampaignView({ x, id, brief, onBack, onOpen }: { x: HubCtx; id: string | "new"; brief?: string; onBack: () => void; onOpen: (id: string) => void }) {
  const c = id === "new" ? null : x.campaigns.find((y) => y.id === id) ?? null;
  if (id !== "new" && !c) return <MkLoading />;
  if (!c || c.status === "draft" || c.status === "scheduled") return <Composer x={x} campaign={c} brief={brief} onBack={onBack} onSaved={onOpen} />;
  return <CampaignReport x={x} c={c} onBack={onBack} onOpen={onOpen} />;
}

function Composer({ x, campaign, brief, onBack, onSaved, tplEdit, onTplSaved }: {
  x: HubCtx; campaign: MkCampaign | null; brief?: string; onBack: () => void; onSaved: (id: string) => void;
  /** a template edited on its own (Templates › Edit / New template): no audience, no sending */
  tplEdit?: MkTemplate | "new"; onTplSaved?: (t: MkTemplate) => void;
}) {
  const { w, eng, lists, members, optOut, me, runner } = x;
  const isTpl = !!tplEdit;
  // a new campaign started from a template (Templates › Use), or the template being edited
  const [tpl0] = useState<MkTemplate | null>(() => (tplEdit ? (tplEdit === "new" ? null : tplEdit) : campaign ? null : takePendingTpl()));
  /** the toolbar's open popover */
  const [pop, setPop] = useState<CpPop>(null);
  const init = splitBody(campaign?.body_html ?? tpl0?.body_html ?? "<p>Hola {{first_name}},</p><p></p><p>Un saludo,</p>");
  const [step, setStep] = useState<0 | 1 | 2>(isTpl ? 1 : campaign?.list_id ? 1 : brief ? 1 : 0);
  const [name, setName] = useState(campaign?.name ?? tpl0?.name ?? "");
  const [listId, setListId] = useState(() => campaign?.list_id ?? pendingList ?? "");
  useEffect(() => { pendingList = null; }, []);
  const [from, setFrom] = useState(campaign?.from_mailbox ?? "");
  /** the connected account it's sent from ("" = your Outlook connection) */
  const [sender, setSender] = useState(campaign?.sender_account ?? "");
  /** "Another address": a Send-as / alias address of the chosen mailbox */
  const [otherFrom, setOtherFrom] = useState(!!campaign?.from_mailbox);
  const [replyTo, setReplyTo] = useState(campaign?.reply_to ?? "");
  const [subject, setSubject] = useState(campaign?.subject ?? tpl0?.subject ?? "");
  /** the saved template this e-mail started from (shown on the campaign's report) */
  const [fromTpl, setFromTpl] = useState<{ id: string | null; name: string } | null>(() =>
    campaign ? (campaign.template_name ? { id: campaign.template_id ?? null, name: campaign.template_name } : null) : tpl0 && !isTpl ? { id: tpl0.id || null, name: tpl0.name } : null);
  const [preheader, setPreheader] = useState(campaign?.preheader ?? tpl0?.preheader ?? "");
  /* templates: start from one, or keep this e-mail as one */
  const [tpls, setTpls] = useState<MkTemplate[]>([]);
  const [tplMiss, setTplMiss] = useState(false);
  useEffect(() => { loadMkTemplates().then((r) => { setTpls(r.rows); setTplMiss(r.missing); }); }, []);
  const [tplSave, setTplSave] = useState<{ name: string; replace: string } | null>(null);
  const [body, setBody] = useState(init.body);
  const [footer, setFooter] = useState(init.footer);
  const [trackOpens, setTrackOpens] = useState(campaign?.track_opens ?? true);
  const [trackClicks, setTrackClicks] = useState(campaign?.track_clicks ?? true);
  const [htmlMode, setHtmlMode] = useState(() => isFullDoc(init.body));
  const designed = isFullDoc(body);
  const [pi, setPi] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [tested, setTested] = useState(false);
  const [when, setWhen] = useState<{ d: string; t: string }>(() => {
    const at = campaign?.scheduled_at ? new Date(campaign.scheduled_at) : null;
    return at ? { d: dayKey(at), t: at.toTimeString().slice(0, 5) } : { d: "", t: "09:00" };
  });
  const [confirmSend, setConfirmSend] = useState(false);
  const [ai, setAi] = useState({ open: false, brief: brief ?? campaign?.ai_brief ?? "", tone: AI_TONES[0].value, lang: "es", cta: "", link: "", busy: false, err: "", alts: [] as string[] });
  const [editorKey, setEditorKey] = useState(0);
  const editRef = useRef<HTMLDivElement | null>(null);
  const subjRef = useRef<HTMLDivElement | null>(null);
  const lastFocus = useRef<"body" | "subject">("body");
  useEffect(() => { if (editRef.current && !htmlMode && mkFromChips(editRef.current.innerHTML) !== body) editRef.current.innerHTML = mkToChips(body); }, [htmlMode, editorKey, step]); // eslint-disable-line react-hooks/exhaustive-deps
  // the subject line shows its {{fields}} as chips too
  useEffect(() => { const el = subjRef.current; if (el && mkLineText(el.innerHTML) !== subject) el.innerHTML = mkToChips(mkEsc(subject)); }, [subject, step]);

  const sizes = useMemo(() => new Map(lists.map((l) => [l.id, eng.recipients(l.entity, listRecords(eng, w, l, members, l.id), l.definition?.who ?? "all", optOut)])), [lists, eng, w, members, optOut]);
  const list = lists.find((l) => l.id === listId) ?? null;
  const recs = list ? sizes.get(list.id) ?? [] : [];
  const ok = recs.filter((r) => r.state === "ok");
  const sample = ok[Math.min(pi, Math.max(0, ok.length - 1))];
  const fullBody = joinBody(body, footer);
  const senderAcct = x.conn.mail.find((a) => a.id === sender) ?? null;
  /** the mailbox that sends: the chosen connected account, else your Outlook connection */
  const baseAddr = senderAcct?.email ?? x.outlookMail ?? me.email;
  const fromAddr = (otherFrom && from.trim()) || baseAddr;
  const demo = { first_name: "Laura", last_name: "Gil", full_name: "Laura Gil", company: "Acme Iberia", position: "CFO", city: "Madrid", email: "laura@example.com" };
  const prev = buildMail({ subject, body_html: fullBody, preheader, track_opens: false, track_clicks: false }, { id: "preview", merge: sample?.merge ?? demo }, { tracking: false, from: fromAddr || "you@company.com" });
  const previewDoc = mailDoc(prev.html);

  const exec = (cmd: string, arg?: string) => { editRef.current?.focus(); document.execCommand(cmd, false, arg); setBody(mkFromChips(editRef.current?.innerHTML ?? "")); };
  const insertField = (k: string) => {
    const tok = `{{${k}}}`;
    if (lastFocus.current === "subject" && subjRef.current) {
      const el = subjRef.current;
      mkInsertChip(el, k);
      setSubject(mkLineText(el.innerHTML));
    } else if (htmlMode) setBody((v) => v + tok);
    else if (editRef.current) { mkInsertChip(editRef.current, k); setBody(mkFromChips(editRef.current.innerHTML)); }
  };
  /** a link: on the selected text, or (nothing selected) the address itself / a text you write */
  const [linkAt, setLinkAt] = useState<LinkTarget | null>(null);

  const row = () => ({
    name: name.trim() || subject.trim() || "Untitled campaign", list_id: listId || null, from_mailbox: otherFrom ? from.trim() || null : null, sender_account: sender || null, reply_to: replyTo.trim() || null,
    subject, preheader: preheader.trim() || null, body_html: fullBody, track_opens: trackOpens, track_clicks: trackClicks, ai_brief: ai.brief.trim() || null,
    ...(isTpl ? {} : { template_id: fromTpl?.id ?? null, template_name: fromTpl?.name ?? null }),
    updated_at: new Date().toISOString(),
  });
  const persist = async (patch: Record<string, unknown> = {}): Promise<string | null> => {
    const r = await saveCampaignRow({ ...row(), ...patch }, campaign?.id);
    if (r.error) { setMsg({ tone: "err", text: r.error }); return null; }
    return r.id;
  };
  const textOf = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").trim();
  const checks = [
    { ok: !!list, t: list ? `${fmtN(ok.length)} people on “${list.name}” will get it` : "Choose who gets it", step: 0 as const },
    { ok: !!subject.trim(), t: subject.trim() ? "Subject written" : "Write a subject", step: 1 as const },
    { ok: !!textOf(body), t: textOf(body) ? "Message written" : "Write the message", step: 1 as const },
    { ok: /\{\{\s*unsubscribe_(url|email)\s*\}\}|mailto:|baja/i.test(footer), t: "Unsubscribe link at the bottom", step: 1 as const },
    { ok: tested, t: tested ? "Test sent to you" : "Send yourself a test (recommended)", step: 2 as const, soft: true },
  ];
  const problem = checks.find((k) => !k.ok && !k.soft);

  // a brief from elsewhere (Overview, a campaign's "Follow up"): the AI popover opens on the message step
  useEffect(() => { if (brief) setPop("ai"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const runAi = async (improve: boolean): Promise<boolean> => {
    if (!ai.brief.trim() && !improve) { setAi((a) => ({ ...a, err: "Say what the e-mail is about." })); return false; }
    setAi((a) => ({ ...a, busy: true, err: "" }));
    const r = await aiWrite<{ email: { subject: string; subjects_alt?: string[]; preheader?: string; body_html: string } }>({
      kind: "email", brief: ai.brief, tone: ai.tone, lang: ai.lang, cta: ai.cta, link: ai.link, company: me.company,
      audience: list ? `${list.name}${list.description ? ` — ${list.description}` : ""}` : "", fields: MERGE_FIELDS.map((m) => m.key),
      current: improve ? `Subject: ${subject}\n\n${body}` : undefined,
    });
    if (!r.ok) { setAi((a) => ({ ...a, busy: false, err: r.error })); return false; }
    const e = r.data.email;
    if (!e?.body_html) { setAi((a) => ({ ...a, busy: false, err: "The AI gave no e-mail — try again." })); return false; }
    setSubject(e.subject ?? subject); setPreheader(e.preheader ?? ""); setBody(e.body_html ?? body);
    setHtmlMode(false); setEditorKey((k) => k + 1);
    setAi((a) => ({ ...a, busy: false, alts: (e.subjects_alt ?? []).filter(Boolean) }));
    if (!name.trim()) setName(e.subject ?? "");
    return true;
  };
  /** this e-mail (subject, preview line, text and footer) into a template — new, or over one that exists */
  const keepAsTemplate = async () => {
    if (!tplSave) return;
    const nm = tplSave.name.trim();
    if (!nm) return;
    setBusy("tpl");
    const r = await saveMkTemplate({ id: tplSave.replace || undefined, name: nm, subject, preheader, body_html: fullBody });
    setBusy(null);
    if (r.error || !r.row) { setMsg({ tone: "err", text: r.error ?? "Not saved." }); return; }
    setTpls((xs) => [r.row!, ...xs.filter((t) => t.id !== r.row!.id)]);
    setTplSave(null); setPop(null);
    x.toast(tplSave.replace ? `Template “${r.row.name}” updated` : `Saved as the template “${r.row.name}”`);
  };
  /** Templates › Edit: the template itself is saved (name, subject, preview line, text and footer) */
  const saveTplMode = async () => {
    setBusy("save"); setMsg(null);
    const r = await saveMkTemplate({ id: tpl0?.id, name: name.trim() || subject.trim() || "Untitled template", subject, preheader, body_html: fullBody });
    setBusy(null);
    if (r.error || !r.row) { setMsg({ tone: "err", text: r.error ?? "Not saved." }); return; }
    x.toast(tpl0 ? "Template saved" : `Template “${r.row.name}” created`);
    onTplSaved?.(r.row);
  };
  /** a template's subject, preview line and text into this e-mail */
  const applyTemplate = (id: string) => {
    const t = tpls.find((y) => y.id === id);
    if (!t) return;
    if (textOf(body).length > 30 && !window.confirm(`Replace what you've written with the template “${t.name}”?`)) return;
    const sb = splitBody(t.body_html);
    setSubject(t.subject); setPreheader(t.preheader ?? ""); setBody(sb.body); setFooter(sb.footer);
    setHtmlMode(false); setEditorKey((k) => k + 1);
    if (!name.trim()) setName(t.name);
    setFromTpl({ id: t.id, name: t.name });
    void supabase.from("mk_templates").update({ used_count: (t.used_count ?? 0) + 1 }).eq("id", t.id);
    x.toast(`Started from “${t.name}”`);
  };
  const testSend = async () => {
    if (!me.email) { setMsg({ tone: "err", text: "Your user has no e-mail to send the test to." }); return; }
    setBusy("test"); setMsg(null);
    const m = buildMail({ subject: `[Test] ${subject}`, body_html: fullBody, preheader }, { id: "test", merge: sample?.merge ?? demo }, { tracking: false, from: fromAddr });
    const res = await sendMailVia(sender || null, { to: [me.email], subject: m.subject, html: m.html, from: otherFrom ? from.trim() || null : null, replyTo: replyTo.trim() || null, ref: "campaign:test" });
    setBusy(null);
    if (res.ok) setTested(true);
    setMsg(res.ok ? { tone: "ok", text: `Test sent to ${me.email} as ${sample?.name ?? "a sample contact"}.` } : { tone: "err", text: `The test didn't go out: ${res.error}` });
  };
  const saveDraft = async () => { setBusy("save"); const id = await persist({ status: "draft", scheduled_at: null }); setBusy(null); if (id) { x.toast("Draft saved"); await x.reload(); onSaved(id); } };
  const schedule = async () => {
    if (!when.d) { setMsg({ tone: "err", text: "Pick a date." }); return; }
    const at = new Date(`${when.d}T${when.t || "09:00"}:00`);
    if (at.getTime() < Date.now()) { setMsg({ tone: "err", text: "That time has already passed." }); return; }
    setBusy("schedule"); const id = await persist({ status: "scheduled", scheduled_at: at.toISOString() }); setBusy(null);
    if (id) { x.toast(`Scheduled for ${fmtWhen(at.toISOString())}`); await x.reload(); onSaved(id); }
  };
  const sendNow = async () => {
    setBusy("send"); setConfirmSend(false);
    const id = await persist({ status: "draft" });
    if (!id) { setBusy(null); return; }
    const e = await runner.start({ ...(campaign ?? ({} as MkCampaign)), ...row(), id, status: "draft", stats: {} } as MkCampaign);
    setBusy(null);
    if (e) setMsg({ tone: "err", text: e }); else { await x.reload(); onSaved(id); }
  };

  const STEPS = ["Audience", "Message", "Review & send"];
  const stepDone = (i: number) => (i === 0 ? !!list : i === 1 ? !!subject.trim() && !!textOf(body) : false);
  const footOk = /\{\{\s*unsubscribe_(url|email)\s*\}\}|mailto:|baja/i.test(footer);
  const tg = (k: CpPop) => setPop((p) => (p === k ? null : k));
  const words = textOf(body).split(/\s+/).filter(Boolean).length;
  const minutes = ok.length ? Math.max(1, Math.ceil(ok.length / PROVIDER.perMinute)) : 0;
  const okOf = (l: MkList) => (sizes.get(l.id) ?? []).filter((y) => y.state === "ok").length;
  const quick = (() => { const q = lists.slice(0, 6); if (list && !q.includes(list)) q[q.length - 1] = list; return q; })();
  const noDown = (e: React.MouseEvent) => e.preventDefault();
  const liveForms = x.forms.filter((f) => f.status === "live");
  const openTpl = () => { if (pop !== "tpl") setTplSave({ name: name.trim() || subject.trim() || "New template", replace: "" }); tg("tpl"); };
  const pvTo = sample ? `${sample.name} <${sample.email}>` : "Laura Gil <laura@example.com>";
  const pvNav = !isTpl && ok.length > 0 ? (
    <span className="mst-pv-nav">
      <button onClick={() => setPi((v) => Math.max(0, v - 1))} disabled={pi <= 0} aria-label="Previous person">‹</button>
      <em title={sample?.email}><b>{sample?.name ?? ""}</b><small>{Math.min(pi, ok.length - 1) + 1} / {fmtN(ok.length)}</small></em>
      <button onClick={() => setPi((v) => Math.min(ok.length - 1, v + 1))} disabled={pi >= ok.length - 1} aria-label="Next person">›</button>
    </span>
  ) : <span className="mst-pv-nav is-demo"><em><b>Laura Gil</b><small>sample contact</small></em></span>;

  return (
    <section className={`mkh-cmp mst ${isTpl ? "is-tpl" : ""}`}>
      <header className="mst-head">
        <button className="mst-back" onClick={onBack} aria-label={isTpl ? "Back to templates" : "Back to campaigns"} title={isTpl ? "Back to templates" : "Back to campaigns"}>{MkIco.back}</button>
        <span className={`mst-kind ${isTpl ? "is-tpl" : ""}`}>{isTpl ? MhIco.tpl : MkIco.mail}</span>
        <div className="mst-title">
          <em>{isTpl ? (tpl0 ? "E-mail template" : "New template") : campaign?.status === "scheduled" ? `Scheduled · ${fmtWhen(campaign.scheduled_at)}` : campaign ? "Draft" : "New campaign"}</em>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={isTpl ? "Name this template" : "Name this campaign"} aria-label={isTpl ? "Template name" : "Campaign name"} title={isTpl ? "Template name" : "Only your team sees the campaign's name"} />
        </div>
        {!isTpl && (
          <ol className="mst-steps">
            {STEPS.map((s, i) => (
              <li key={s}>
                <button className={`${step === i ? "is-on" : ""} ${stepDone(i) ? "is-done" : ""}`} onClick={() => setStep(i as 0 | 1 | 2)} aria-current={step === i ? "step" : undefined}>
                  <i>{stepDone(i) && step !== i ? MkIco.check : i + 1}</i><span>{s}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        <button className="mst-save" disabled={!!busy || x.missing || (isTpl && tplMiss)} onClick={() => void (isTpl ? saveTplMode() : saveDraft())}>
          {MhIco.save}<span>{busy === "save" ? "Saving…" : isTpl ? "Save template" : "Save draft"}</span>
        </button>
      </header>

      <div className="mst-grid">
        <div className="mst-main">
          {step === 0 && (
            <>
              <div className="mst-card mst-aud">
                <div className="mst-h">
                  <i className="mst-h-ico">{MkIco.people}</i>
                  <div><b>Who gets it</b><em>Pick one of your lists</em></div>
                  <span className="mk-grow" />
                  {lists.length > quick.length && (
                    <div className="mst-more"><Select size="sm" searchable value={quick.some((l) => l.id === listId) ? "" : listId} placeholder={`All ${lists.length} lists…`} onChange={(v) => v && setListId(v)}
                      options={lists.map((l) => ({ value: l.id, label: l.name, hint: `${fmtN(okOf(l))} people` }))} /></div>
                  )}
                  <button className="mst-chip" onClick={() => x.go("audiences")}>{MkIco.plus}New list</button>
                </div>
                {!lists.length ? (
                  <div className="mst-empty">{MkIco.list}<span>You have no lists yet. Build one in Audiences — by any field of your contacts, their companies or their deals.</span></div>
                ) : (
                  <div className="mst-lists">
                    {quick.map((l) => (
                      <button key={l.id} className={`mst-list ${listId === l.id ? "is-on" : ""}`} onClick={() => setListId(l.id)} aria-pressed={listId === l.id}>
                        <span className="mst-list-ico">{l.entity === "companies" ? MkIco.building : MkIco.people}</span>
                        <span className="mst-list-t"><b title={l.name}>{l.name}</b><em>{l.kind === "dynamic" ? "Updates itself" : "Fixed people"}</em></span>
                        <span className="mst-list-n"><b>{fmtN(okOf(l))}</b><em>people</em></span>
                        <i className="mst-tick">{MkIco.check}</i>
                      </button>
                    ))}
                  </div>
                )}
                {list && (
                  <div className="mst-reach">
                    <b>{fmtN(ok.length)}</b>
                    <span><span>people on <strong>{list.name}</strong> will get it</span>{recs.length - ok.length > 0 && <em>{fmtN(recs.length - ok.length)} left out: no e-mail, a wrong address, unsubscribed or the same address twice</em>}</span>
                    {ok.length > 0 && (
                      <span className="mst-faces" aria-hidden="true">
                        {ok.slice(0, 5).map((r) => <i key={r.key} style={{ ["--h" as string]: hue(r.name || r.email) } as CSSProperties} title={r.name}>{initials(r.name || r.email)}</i>)}
                        {ok.length > 5 && <i className="is-more">+{fmtN(ok.length - 5)}</i>}
                      </span>
                    )}
                  </div>
                )}
                {!list && lists.length > 0 && <div className="mst-reach is-empty"><i>{MkIco.people}</i><span><span>Pick a list above</span><em>You'll see here how many people get the e-mail, and who's left out.</em></span></div>}
              </div>
              <div className="mst-card mst-sender">
                <div className="mst-h">
                  <i className="mst-h-ico">{MkIco.user}</i>
                  <div><b>Who sends it</b><em>One of your connected mailboxes</em></div>
                  <span className="mk-grow" />
                  <button className={`mst-chip ${otherFrom ? "is-on" : ""}`} onClick={() => setOtherFrom((v) => !v)} aria-pressed={otherFrom} title="Send as a shared mailbox or an alias of the chosen mailbox">@ Another address</button>
                  <button className="mst-chip" onClick={x.connect} title="Settings › Integrations">{MkIco.plus}Connect a mailbox</button>
                </div>
                <div className="mst-senders" role="radiogroup" aria-label="Send from">
                  <button role="radio" aria-checked={!sender} className={`mst-sender-c ${!sender ? "is-on" : ""}`} onClick={() => setSender("")}>
                    <BrandMark k="outlook" />
                    <span><b>Your Outlook</b><em>{x.outlookMail ?? (me.email ? `${me.email} · connect with mail` : "Not connected")}</em></span>
                    <i className="mst-tick">{MkIco.check}</i>
                  </button>
                  {x.conn.mail.map((a) => (
                    <button key={a.id} role="radio" aria-checked={sender === a.id} className={`mst-sender-c ${sender === a.id ? "is-on" : ""} ${a.status === "error" ? "is-err" : ""}`} onClick={() => setSender(a.id)} title={a.status === "error" ? a.last_error ?? "Needs signing in again" : a.email}>
                      <BrandMark k={a.kind} />
                      <span><b>{a.kind === "gmail" ? "Gmail" : a.kind === "ionos" ? "IONOS" : "Outlook"}{a.display_name ? ` · ${a.display_name}` : ""}</b><em>{a.status === "error" ? (a.kind === "ionos" ? "Check the password in Integrations" : "Sign in again in Integrations") : a.email}</em></span>
                      <i className="mst-tick">{MkIco.check}</i>
                    </button>
                  ))}
                </div>
                <div className="mst-fields">
                  {otherFrom && (
                    <label className="mst-f"><span>From address</span><input className="mst-in" value={from} onChange={(e) => setFrom(e.target.value)} placeholder={senderAcct?.kind === "gmail" ? "An alias verified in Gmail" : senderAcct?.kind === "ionos" ? "An alias of this IONOS mailbox" : "A mailbox you may “Send as”"} autoFocus
                      title={fromNote(senderAcct?.kind)} />
                      <small className="mst-f-note">{fromNote(senderAcct?.kind)} Send yourself a test before the campaign.</small></label>
                  )}
                  <label className="mst-f"><span>Reply-to</span><input className="mst-in" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} placeholder="Optional — where replies should go" /></label>
                </div>
              </div>
              <div className="mst-foot"><span className="mk-grow" /><button className="mst-next" disabled={!list} onClick={() => setStep(1)}>Continue to the message{MkIco.arrow}</button></div>
            </>
          )}

          {step === 1 && (
            <>
              <div className="mst-card mst-msg lnkp-anchor">
                <div className="mst-env">
                  <label className="mst-f mst-subj"><span>Subject</span>
                    <div className="mst-line">
                      <div ref={subjRef} className="mst-in mk-line" contentEditable suppressContentEditableWarning role="textbox" aria-label="Subject"
                        data-ph="e.g. First name, your November close in half the time" onFocus={() => { lastFocus.current = "subject"; }}
                        onInput={(e) => setSubject(mkLineText((e.target as HTMLDivElement).innerHTML))}
                        onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
                        onPaste={(e) => { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain").replace(/\s*\n\s*/g, " ")); }} />
                      <em className={subject.length > 70 ? "is-warn" : ""} title="Characters — under 70 reads whole on phones">{subject.length}</em>
                    </div>
                  </label>
                  <label className="mst-f mst-pre"><span>Preview line</span><input className="mst-in" value={preheader} onChange={(e) => setPreheader(e.target.value)} placeholder="The grey text after the subject (optional)" /></label>
                </div>
                {ai.alts.length > 0 && (
                  <div className="mst-alts"><em>{MhIco.spark}Other subjects</em>{ai.alts.map((s) => <button key={s} onClick={() => setSubject(s)}><ChipText text={s} /></button>)}<button className="mst-alts-x" onClick={() => setAi((a) => ({ ...a, alts: [] }))} aria-label="Hide">{MhIco.x}</button></div>
                )}
                <div className="mst-tool">
                  {!htmlMode && (
                    <div className="mst-fmt">
                      <button onMouseDown={noDown} onClick={() => exec("bold")} title="Bold"><b>B</b></button>
                      <button onMouseDown={noDown} onClick={() => exec("italic")} title="Italic"><i>I</i></button>
                      <button onMouseDown={noDown} onClick={() => exec("underline")} title="Underline"><u>U</u></button>
                      <span />
                      <button onMouseDown={noDown} onClick={() => exec("formatBlock", "h2")} title="Heading">H</button>
                      <button onMouseDown={noDown} onClick={() => exec("formatBlock", "p")} title="Paragraph">¶</button>
                      <button onMouseDown={noDown} onClick={() => exec("insertUnorderedList")} title="Bullets">{CpIco.bullets}</button>
                      <button onMouseDown={noDown} onClick={() => exec("insertOrderedList")} title="Numbers">{CpIco.numbers}</button>
                      <button onMouseDown={noDown} className={linkAt ? "is-on" : ""} onClick={() => setLinkAt(linkAt ? null : captureLinkTarget(editRef.current))} title="Link — select text first to link it">{MhIco.link}</button>
                    </div>
                  )}
                  <div className="mst-pa">
                    <button className={`mst-tb ${pop === "fields" ? "is-on" : ""}`} onMouseDown={noDown} onClick={() => tg("fields")} title="Put the person's name, company… in the text or the subject">{CpIco.braces}<span>Personalize</span></button>
                    {pop === "fields" && (
                      <MkPop className="mst-pop mst-pop-fields" onClose={() => setPop(null)}>
                        <em className="mst-pop-k">Insert where the cursor is</em>
                        <div className="mst-chips">{MERGE_FIELDS.map((m) => <button key={m.key} onMouseDown={noDown} onClick={() => { insertField(m.key); setPop(null); }}><span className="mk-fld">{m.label}</span></button>)}</div>
                      </MkPop>
                    )}
                  </div>
                  {!htmlMode && liveForms.length > 0 && (
                    <div className="mst-pa">
                      <button className={`mst-tb ${pop === "form" ? "is-on" : ""}`} onMouseDown={noDown} onClick={() => tg("form")} title="Put one of your live forms in the e-mail">{MhIco.form}<span>Form</span></button>
                      {pop === "form" && (
                        <MkPop className="mst-pop mst-pop-form" onClose={() => setPop(null)}>
                          <em className="mst-pop-k">Live forms</em>
                          {liveForms.map((f) => (
                            <button key={f.id} className="mst-pop-row" onMouseDown={noDown} onClick={() => { exec("insertHTML", emailBlock(f as MkForm)); setPop(null); }}>
                              <i>{MhIco.form}</i><b>{f.settings.title || f.name}</b><small>{fmtN(f.response_count)} answers</small>
                            </button>
                          ))}
                        </MkPop>
                      )}
                    </div>
                  )}
                  <span className="mk-grow" />
                  {!isTpl && (
                    <div className="mst-pa is-bar">
                      <button className={`mst-tb ${pop === "tpl" ? "is-on" : ""}`} onClick={openTpl} title="Start from a template, or keep this e-mail as one">{MhIco.tpl}<span>Templates</span></button>
                      {pop === "tpl" && (
                        <MkPop className="mst-pop mst-pop-tpl is-right" onClose={() => setPop(null)}>
                          <div className="mst-pop-col">
                          <em className="mst-pop-k">Start from a template</em>
                          {tplMiss ? <p className="mst-pop-none">{NEEDS_TPL}</p> : !tpls.length ? <p className="mst-pop-none">No templates yet — save this e-mail as the first one below.</p> : (
                            <div className="mst-tpls">
                              {tpls.slice(0, 4).map((t) => (
                                <button key={t.id} onClick={() => { setPop(null); applyTemplate(t.id); }}>
                                  <i>{MhIco.tpl}</i><span><b>{t.name}</b><small><ChipText text={t.subject} empty="No subject" /></small></span>
                                </button>
                              ))}
                            </div>
                          )}
                          {tpls.length > 4 && <Select size="sm" searchable value="" placeholder={`All ${tpls.length} templates…`} onChange={(v) => { if (v) { setPop(null); applyTemplate(v); } }} options={tpls.map((t) => ({ value: t.id, label: t.name, hint: t.subject || undefined }))} />}
                          </div>
                          {!tplMiss && tplSave && (
                            <div className="mst-pop-col is-keep">
                              <em className="mst-pop-k">Keep this e-mail as a template</em>
                              <p className="mst-pop-none">The subject, the preview line, the text and the unsubscribe line — to start other campaigns from.</p>
                              <input className="mst-in" value={tplSave.name} onChange={(e) => setTplSave((v) => v && { ...v, name: e.target.value })} placeholder="Template name"
                                onKeyDown={(e) => { if (e.key === "Enter") void keepAsTemplate(); }} />
                              {tpls.length > 0 && (
                                <Select size="sm" value={tplSave.replace} onChange={(v) => setTplSave((s0) => s0 && { ...s0, replace: v ?? "", name: v ? tpls.find((t) => t.id === v)?.name ?? s0.name : s0.name })}
                                  options={[{ value: "", label: "As a new template" }, ...tpls.map((t) => ({ value: t.id, label: `Replace “${t.name}”` }))]} />
                              )}
                              <span className="mk-grow" />
                              <button className="mst-pop-go" disabled={busy === "tpl" || !tplSave.name.trim() || (!subject.trim() && !textOf(body))} onClick={() => void keepAsTemplate()}>{MhIco.save}{busy === "tpl" ? "Saving…" : tplSave.replace ? "Replace the template" : "Save as template"}</button>
                            </div>
                          )}
                        </MkPop>
                      )}
                    </div>
                  )}
                  <button className={`mst-tb is-code ${htmlMode ? "is-on" : ""}`} onClick={() => {
                    if (htmlMode && designed) { setMsg({ tone: "err", text: "This e-mail is designed in HTML (a whole document): it stays in code so its layout isn't lost. Remove <html>/<body> to write it in the editor." }); return; }
                    if (!htmlMode) setBody(mkFromChips(editRef.current?.innerHTML ?? "") || body); setHtmlMode(!htmlMode); setLinkAt(null);
                  }} title={designed ? "Designed in HTML — edited as code" : "Edit the HTML (or paste a designed e-mail)"}>{"</>"}<span>HTML</span></button>
                  <div className="mst-pa is-bar">
                    <button className={`mst-ai-btn ${pop === "ai" ? "is-on" : ""}`} onClick={() => tg("ai")}>{MhIco.spark}<span>Write with AI</span></button>
                    {pop === "ai" && (
                      <MkPop className="mst-pop mst-pop-ai is-right" onClose={() => { if (!ai.busy) setPop(null); }}>
                        <div className="mst-ai-h"><i>{MhIco.spark}</i><span><b>Write with AI</b><em>A few lines — AI drafts the subject, the preview line and the text</em></span></div>
                        <textarea autoFocus value={ai.brief} onChange={(e) => setAi((a) => ({ ...a, brief: e.target.value }))} rows={3} placeholder="What's it about, and what should people do after reading it?" />
                        <em className="mst-pop-k">Tone</em>
                        <div className="mst-pills">{AI_TONES.map((t) => <button key={t.value} className={ai.tone === t.value ? "is-on" : ""} onClick={() => setAi((a) => ({ ...a, tone: t.value }))}>{t.label}</button>)}</div>
                        <em className="mst-pop-k">Language</em>
                        <div className="mst-pills">{AI_LANGS.map((t) => <button key={t.value} className={ai.lang === t.value ? "is-on" : ""} onClick={() => setAi((a) => ({ ...a, lang: t.value }))}>{t.label}</button>)}</div>
                        <div className="mst-ai-2">
                          <input className="mst-in" value={ai.cta} onChange={(e) => setAi((a) => ({ ...a, cta: e.target.value }))} placeholder="Call to action, e.g. book a demo" />
                          <input className="mst-in" value={ai.link} onChange={(e) => setAi((a) => ({ ...a, link: e.target.value }))} placeholder="Link (optional)" />
                        </div>
                        {ai.err && <span className="mst-err">{ai.err}</span>}
                        <div className="mst-ai-acts">
                          {textOf(body).length > 30 && <button className="mst-pop-alt" disabled={ai.busy} onClick={() => void runAi(true).then((done) => { if (done) setPop(null); })}>Improve my draft</button>}
                          <button className="mst-pop-go" disabled={ai.busy} onClick={() => void runAi(false).then((done) => { if (done) setPop(null); })}>{ai.busy ? <><i className="mkh-spin" />Writing…</> : <>{MhIco.spark}Write it</>}</button>
                        </div>
                      </MkPop>
                    )}
                  </div>
                </div>
                {linkAt && !htmlMode && <LinkPopover className="is-under-bar" selected={linkAt.text} onClose={() => setLinkAt(null)}
                  onAdd={(u, txt) => { if (editRef.current) { placeLink(editRef.current, linkAt, u, txt); setBody(mkFromChips(editRef.current.innerHTML)); } setLinkAt(null); }} />}
                <div className="mst-editor">
                  {htmlMode ? (
                    <div className="mst-code">
                      <div className="mst-code-h">
                        <span>{designed ? <><b>Designed e-mail</b> · a whole HTML document, sent as it is (styles in &lt;head&gt; or inline)</> : <><b>HTML</b> · paste a designed e-mail (a whole document) to send it with its own look</>}</span>
                        <label className="mst-code-file">{MhIco.upload}<span>Open an .html file</span>
                          <input type="file" accept=".html,.htm,text/html" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; void f.text().then((t) => { setBody(t); setMsg(null); }); }} />
                        </label>
                      </div>
                      <textarea className="mst-src" value={body} onChange={(e) => setBody(e.target.value)} onFocus={() => { lastFocus.current = "body"; }} spellCheck={false} aria-label="HTML"
                        placeholder={"<!doctype html>\n<html>\n  <head><style>…</style></head>\n  <body>…{{first_name}}…</body>\n</html>"} />
                    </div>
                  ) : (
                    <div key={editorKey} ref={editRef} className="mk-rich mst-rich" contentEditable suppressContentEditableWarning onFocus={() => { lastFocus.current = "body"; }}
                      onInput={(e) => setBody(mkFromChips((e.target as HTMLDivElement).innerHTML))} aria-label="Message" role="textbox" aria-multiline="true" />
                  )}
                </div>
                <div className="mst-unsub">
                  <i className={footOk ? "is-ok" : "is-no"}>{footOk ? MkIco.check : "!"}</i>
                  <span className="mst-unsub-t"><b>Unsubscribe line</b><em>{footOk ? textOf(footer) : "Keep a way to unsubscribe: the {{unsubscribe_url}} link or “reply BAJA”."}</em></span>
                  <div className="mst-pa">
                    <button className={`mst-tb ${pop === "foot" ? "is-on" : ""}`} onClick={() => tg("foot")}>{MhIco.edit}<span>Edit</span></button>
                    {pop === "foot" && (
                      <MkPop className="mst-pop mst-pop-foot is-right is-up" onClose={() => setPop(null)}>
                        <em className="mst-pop-k">At the bottom of every e-mail — required by law</em>
                        <textarea autoFocus value={footer} onChange={(e) => setFooter(e.target.value)} rows={4} />
                        <div className="mst-ai-acts"><button className="mst-pop-alt" onClick={() => setFooter(FOOTER_DEFAULT)}>Default text</button><button className="mst-pop-go" onClick={() => setPop(null)}>{MkIco.check}Done</button></div>
                      </MkPop>
                    )}
                  </div>
                </div>
              </div>
              <div className="mst-foot">
                {!isTpl && <button className="mst-prev" onClick={() => setStep(0)}>{MkIco.back}Audience</button>}
                {msg && <span className={`mst-msg-t is-${msg.tone}`}>{msg.text}</span>}
                <span className="mk-grow" />
                <span className="mst-meta">{fmtN(words)} words</span>
                {isTpl
                  ? <button className="mst-next" disabled={!!busy || tplMiss} onClick={() => void saveTplMode()}>{MhIco.save}{busy === "save" ? "Saving…" : "Save template"}</button>
                  : <button className="mst-next" onClick={() => setStep(2)}>Review{MkIco.arrow}</button>}
              </div>
            </>
          )}

          {step === 2 && (
            <div className="mst-review">
              <div className="mst-card mst-checks-card">
                <div className="mst-h">
                  <i className="mst-h-ico">{MkIco.shield}</i>
                  <div><b>Before it goes out</b><em>{problem ? "Something to fix first" : "Everything's ready"}</em></div>
                </div>
                <ul className="mst-checks">
                  {checks.map((k) => (
                    <li key={k.t} className={k.ok ? "is-ok" : k.soft ? "is-soft" : "is-no"}>
                      <i>{k.ok ? MkIco.check : "!"}</i><span>{k.t}</span>
                      {!k.ok && k.step !== 2 && <button onClick={() => setStep(k.step)}>Fix</button>}
                    </li>
                  ))}
                </ul>
                <div className="mst-trk">
                  <span className="mst-trk-t"><b>Tracking</b>
                    {x.tracking === false ? <em className="is-warn">Off until the manage-users function is deployed with the marketing links.</em>
                      : !x.agg.tracked ? <em className="is-warn">Run 64_marketing_hub.sql to record opens and clicks.</em>
                      : <em>Per person. Replies and bounces come from the synced mailbox.</em>}
                  </span>
                  <button className={`mst-toggle ${trackOpens ? "is-on" : ""}`} onClick={() => setTrackOpens((v) => !v)} aria-pressed={trackOpens}><i />{MhIco.eye}Opens</button>
                  <button className={`mst-toggle ${trackClicks ? "is-on" : ""}`} onClick={() => setTrackClicks((v) => !v)} aria-pressed={trackClicks}><i />{MhIco.click}Link clicks</button>
                </div>
              </div>
              <div className="mst-card mst-send">
                <div className="mst-send-figs">
                  <span><b>{fmtN(ok.length)}</b><em>recipients</em></span>
                  <span><b>~{minutes} min</b><em>at {PROVIDER.perMinute} a minute</em></span>
                </div>
                <div className="mst-send-facts">
                  <div className="mst-send-from"><i>{MkIco.people}</i><span><em>To</em><b title={list?.name}>{list?.name ?? "No list yet"}</b></span></div>
                  <div className="mst-send-from"><i>{MkIco.user}</i><span><em>From</em><b title={fromAddr}>{fromAddr || "—"}</b></span></div>
                  <div className="mst-send-from is-wide"><i>{MkIco.mail}</i><span><em>Subject</em><b><ChipText text={subject} empty="No subject yet" /></b></span></div>
                </div>
                <button className={`mst-test ${tested ? "is-done" : ""}`} disabled={!!busy || !subject.trim()} onClick={() => void testSend()}>
                  {tested ? MkIco.check : MkIco.mail}{busy === "test" ? "Sending test…" : tested ? "Test sent — send another" : "Send me a test"}
                </button>
                <div className="mst-sched">
                  <em>Or schedule it</em>
                  <div className="mst-sched-row">
                    <DatePicker value={when.d} onChange={(d) => setWhen((v) => ({ ...v, d }))} placeholder="Date" />
                    <div className="mst-time"><TimePicker value={when.t} onChange={(t) => setWhen((v) => ({ ...v, t }))} step={15} ariaLabel="Time" /></div>
                    <button className="mst-sched-go" disabled={!!busy || !!problem || x.missing || !when.d} onClick={() => void schedule()}>{busy === "schedule" ? "…" : <>{MhIco.cal}Schedule</>}</button>
                  </div>
                </div>
                {msg && <span className={`mst-msg-t is-${msg.tone}`}>{msg.text}</span>}
                <span className="mk-grow" />
                {confirmSend ? (
                  <div className="mst-really">
                    <b>Send to {fmtN(ok.length)} people now?</b>
                    <em>About {minutes} min — keep Marketing open in a tab while it sends. You can pause any time.</em>
                    <div><button className="mst-pop-alt" autoFocus onClick={() => setConfirmSend(false)}>Not yet</button><button className="mst-go is-sm" onClick={() => void sendNow()}>{MkIco.send}Send now</button></div>
                  </div>
                ) : (
                  <button className="mst-go" disabled={!!busy || !!problem || x.missing} onClick={() => setConfirmSend(true)}>{busy === "send" ? "Starting…" : <>{MkIco.send}Send to {fmtN(ok.length)} people</>}</button>
                )}
              </div>
            </div>
          )}
        </div>

        <aside className="mst-side">
          <MailPreview doc={previewDoc} subject={prev.subject} preheader={preheader ? mergeText(preheader, sample?.merge ?? demo, false) : ""} from={fromAddr || "You"} to={pvTo} nav={pvNav} />
        </aside>
      </div>
    </section>
  );
}

/** Replies and bounces: read from the synced mailbox (ticket_mail_messages) and written on the sends. */
async function detectRepliesAndBounces(c: MkCampaign, sends: MkSend[]): Promise<number> {
  if (!c.started_at) return 0;
  const sent = sends.filter((s) => s.status === "sent" && !s.email.startsWith("(none"));
  if (!sent.length) return 0;
  const byMail = new Map(sent.map((s) => [s.email.toLowerCase(), s]));
  const updates: { id: string; patch: Record<string, string> }[] = [];
  const emails = [...byMail.keys()];
  for (let i = 0; i < emails.length; i += 150) {
    const { data, error } = await supabase.from("ticket_mail_messages").select("from_email, received_at").eq("direction", "in").gte("received_at", c.started_at).in("from_email", emails.slice(i, i + 150)).limit(2000);
    if (error) return 0;
    (data ?? []).forEach((m: any) => {
      const s = byMail.get(String(m.from_email ?? "").toLowerCase());
      if (s && !s.replied_at && (!s.sent_at || m.received_at >= s.sent_at)) { s.replied_at = m.received_at; updates.push({ id: s.id, patch: { replied_at: m.received_at } }); }
    });
  }
  const { data: nd } = await supabase.from("ticket_mail_messages").select("subject, snippet, body_html, received_at").eq("direction", "in").gte("received_at", c.started_at)
    .or("subject.ilike.%undeliverable%,subject.ilike.%no se puede entregar%,subject.ilike.%delivery status notification%,subject.ilike.%mail delivery failed%,subject.ilike.%returned mail%,subject.ilike.%no entregado%").limit(500);
  (nd ?? []).forEach((m: any) => {
    const txt = `${m.snippet ?? ""} ${m.body_html ?? ""}`.toLowerCase();
    byMail.forEach((s, e) => { if (!s.bounced_at && txt.includes(e)) { s.bounced_at = m.received_at; updates.push({ id: s.id, patch: { bounced_at: m.received_at } }); } });
  });
  for (const u of updates) await supabase.from("marketing_sends").update(u.patch).eq("id", u.id);
  return updates.length;
}

type RFilter = "all" | "opened" | "not_opened" | "clicked" | "replied" | "bounced" | "unsub" | "failed" | "waiting" | "skipped";
/** A name you can change in place: the title, a pencil, Enter to keep it, Esc to leave it. */
function MkRename({ name, onSave, tag = "h2" }: { name: string; onSave: (name: string) => Promise<boolean>; tag?: "h2" | "b" }) {
  const [edit, setEdit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const nm = (edit ?? "").trim();
    if (!nm || nm === name) { setEdit(null); return; }
    setBusy(true);
    const ok = await onSave(nm);
    setBusy(false);
    if (ok) setEdit(null);
  };
  if (edit != null) return (
    <span className={`mk-rename is-on is-${tag}`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <input autoFocus value={edit} disabled={busy} onChange={(e) => setEdit(e.target.value)} onFocus={(e) => e.currentTarget.select()} aria-label="Name"
        onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") setEdit(null); }} onBlur={() => void save()} maxLength={160} />
    </span>
  );
  const T = tag;
  return (
    <span className={`mk-rename is-${tag}`}>
      <T>{name}</T>
      <button type="button" className="mk-rename-pen" onClick={(e) => { e.stopPropagation(); setEdit(name); }} title="Rename" aria-label="Rename">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
      </button>
    </span>
  );
}

function CampaignReport({ x, c, onBack, onOpen }: { x: HubCtx; c: MkCampaign; onBack: () => void; onOpen: (id: string) => void }) {
  const { runner } = x;
  const navigate = useNavigate();
  /** the e-mail itself — as sent (its template), or the copy one person got (their name, company… filled in) */
  const [mailOf, setMailOf] = useState<MkSend | "campaign" | null>(null);
  const [sends, setSends] = useState<MkSend[]>([]);
  const [events, setEvents] = useState<{ kind: string; url: string | null; created_at: string; send_id: string }[]>([]);
  const [filter, setFilter] = useState<RFilter>("all");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const load = async () => {
    const [s, e] = await Promise.all([
      mkAll<MkSend>("marketing_sends", "*", (qq) => qq.eq("campaign_id", c.id).order("created_at")),
      mkAll<any>("marketing_events", "kind, url, created_at, send_id", (qq) => qq.eq("campaign_id", c.id)),
    ]);
    setSends(s.rows); setEvents(e.rows);
    return s.rows;
  };
  useEffect(() => {
    // a closed campaign is read once: nothing more is looked for (replies, bounces) or refreshed
    void load().then(async (rows) => { if (x.agg.tracked && c.status !== "sending" && !c.closed_at) { const n = await detectRepliesAndBounces(c, rows); if (n) { await load(); await x.reload(); } } });
    if (c.closed_at) return;
    const t = window.setInterval(() => { void load(); }, c.status === "sending" ? 5000 : 30000);
    return () => window.clearInterval(t);
  }, [c.id, c.status, c.closed_at]); // eslint-disable-line react-hooks/exhaustive-deps

  const real = sends.filter((s) => s.status !== "skipped");
  const sent = sends.filter((s) => s.status === "sent");
  const n = {
    total: real.length, sent: sent.length, waiting: sends.filter((s) => s.status === "queued" || s.status === "claimed").length,
    failed: sends.filter((s) => s.status === "failed").length, skipped: sends.filter((s) => s.status === "skipped").length,
    opened: sent.filter((s) => s.opened_at).length, clicked: sent.filter((s) => s.clicked_at).length, replied: sent.filter((s) => s.replied_at).length,
    bounced: sent.filter((s) => s.bounced_at).length, unsub: sent.filter((s) => s.unsubscribed_at).length,
  };
  const delivered = Math.max(0, n.sent - n.bounced);
  const prog = n.total ? (n.sent + n.failed) / n.total : 0;
  const l = x.lists.find((y) => y.id === c.list_id);
  const nq = norm(q);
  const match = (s: MkSend) => {
    switch (filter) {
      case "opened": return !!s.opened_at; case "not_opened": return s.status === "sent" && !s.opened_at && !s.bounced_at;
      case "clicked": return !!s.clicked_at; case "replied": return !!s.replied_at; case "bounced": return !!s.bounced_at; case "unsub": return !!s.unsubscribed_at;
      case "failed": return s.status === "failed"; case "waiting": return s.status === "queued" || s.status === "claimed"; case "skipped": return s.status === "skipped";
      default: return true;
    }
  };
  const shown = sends.filter((s) => match(s) && (!nq || norm(`${s.name} ${s.email}`).includes(nq)));
  // opens over time: per hour the first day, then per day
  const opens = events.filter((e) => e.kind === "open");
  const t0 = c.started_at ? new Date(c.started_at).getTime() : 0;
  const buckets = Array.from({ length: 14 }, () => 0);
  const bucketOf = (t: number) => { const h = (t - t0) / 36e5; return h < 0 ? -1 : h < 24 ? Math.floor(h / 3) : Math.min(13, 8 + Math.floor((h - 24) / 24)); };
  opens.forEach((e) => { const b = bucketOf(new Date(e.created_at).getTime()); if (b >= 0) buckets[b]++; });
  const bMax = Math.max(1, ...buckets);
  const bLabel = (i: number) => (i < 8 ? `${i * 3}h` : `day ${i - 6}`);
  const links = useMemo(() => {
    const m = new Map<string, Set<string>>();
    events.filter((e) => e.kind === "click" && e.url).forEach((e) => { const s = m.get(e.url!) ?? new Set(); s.add(e.send_id); m.set(e.url!, s); });
    return [...m.entries()].map(([u, s]) => ({ u, n: s.size })).sort((a, b) => b.n - a.n).slice(0, 6);
  }, [events]);

  const retry = async () => {
    await supabase.from("marketing_sends").update({ status: "queued", error: null, claimed_by: null, claimed_at: null }).eq("campaign_id", c.id).eq("status", "failed");
    await runner.resume(c); await load();
  };
  const cancel = async () => {
    await supabase.from("marketing_sends").update({ status: "skipped", error: "Cancelled" }).eq("campaign_id", c.id).eq("status", "queued");
    await supabase.from("marketing_campaigns").update({ status: "cancelled", finished_at: new Date().toISOString() }).eq("id", c.id);
    await refreshStats(c.id); await x.reload(); await load();
  };
  /** Close it: nothing still queued goes out, it leaves the active lists, its figures stay. Reopen clears it. */
  const setClosed = async (on: boolean) => {
    setBusy("close");
    if (on && (c.status === "sending" || c.status === "paused" || c.status === "scheduled")) {
      await supabase.from("marketing_sends").update({ status: "skipped", error: "Closed" }).eq("campaign_id", c.id).eq("status", "queued");
      await supabase.from("marketing_campaigns").update({ status: "cancelled", finished_at: new Date().toISOString() }).eq("id", c.id);
      await refreshStats(c.id);
    }
    const { error } = await supabase.from("marketing_campaigns").update({ closed_at: on ? new Date().toISOString() : null }).eq("id", c.id);
    setBusy(null);
    if (error) { x.toast(/closed_at|column|schema cache/i.test(error.message) ? "Run 168_mk_campaign_template_close.sql in Supabase first." : error.message); return; }
    await x.reload();
    x.toast(on ? "Campaign closed — it's under “Closed” in the list" : "Campaign reopened");
  };
  const setArchived = async (on: boolean) => {
    setBusy("archive");
    const { error } = await supabase.from("marketing_campaigns").update({ archived_at: on ? new Date().toISOString() : null }).eq("id", c.id);
    setBusy(null);
    if (error) { x.toast(/archived_at|column|schema cache/i.test(error.message) ? "Run 172_mk_campaign_archive.sql in Supabase first." : error.message); return; }
    await x.reload();
    x.toast(on ? "Campaign archived — it's under “Archived” in the list" : "Campaign restored — back in the list");
  };
  const fromAddr = c.from_mailbox || x.me.email || "you@company.com";
  const openContact = (s: MkSend) => { if (s.contact_id) navigate("/contacts", { state: { focusContactId: s.contact_id, backTo: true } }); };
  const duplicate = async (followUp: boolean) => {
    setBusy(followUp ? "follow" : "dup");
    let listId = c.list_id;
    if (followUp) {
      const who = sent.filter((s) => !s.opened_at && !s.bounced_at && !s.unsubscribed_at && s.contact_id);
      const { data, error } = await supabase.from("marketing_lists").insert({ name: `${c.name} — didn't open`, description: `People who didn't open “${c.name}”`, entity: "contacts", kind: "static", definition: emptyDef(), member_count: who.length }).select("id").single();
      if (error || !data) { setBusy(null); x.toast(error?.message ?? "Could not make the list"); return; }
      listId = (data as any).id;
      const rows = who.map((s) => ({ list_id: listId, contact_id: s.contact_id }));
      for (let i = 0; i < rows.length; i += 500) await supabase.from("marketing_list_members").insert(rows.slice(i, i + 500));
    }
    const r = await saveCampaignRow({ name: followUp ? `${c.name} — follow-up` : `${c.name} (copy)`, list_id: listId, from_mailbox: c.from_mailbox, reply_to: c.reply_to, subject: followUp ? `Re: ${c.subject}` : c.subject, preheader: c.preheader ?? null, body_html: c.body_html, track_opens: c.track_opens ?? true, track_clicks: c.track_clicks ?? true });
    setBusy(null);
    await x.reload();
    if (r.id) { x.toast(followUp ? "Follow-up ready: a list of who didn't open, and a copy of the e-mail" : "Copy made"); onOpen(r.id); }
  };
  const stats: { k: RFilter; label: string; v: number; rate?: string; ico: React.ReactNode; tone: string; hint?: string }[] = [
    { k: "all", label: "Delivered", v: delivered, rate: n.total ? fmtPct(delivered, n.total) : undefined, ico: MkIco.send, tone: "ink" },
    { k: "opened", label: "Opened", v: n.opened, rate: fmtPct(n.opened, delivered), ico: MhIco.eye, tone: "jade" },
    { k: "clicked", label: "Clicked", v: n.clicked, rate: fmtPct(n.clicked, delivered), ico: MhIco.click, tone: "blue", hint: n.opened ? `${fmtPct(n.clicked, n.opened)} of who opened` : undefined },
    { k: "replied", label: "Replied", v: n.replied, rate: fmtPct(n.replied, delivered), ico: MhIco.reply, tone: "violet" },
    { k: "bounced", label: "Bounced", v: n.bounced, ico: MhIco.bounce, tone: "amber" },
    { k: "unsub", label: "Unsubscribed", v: n.unsub, ico: MkIco.shield, tone: "red" },
  ];
  return (
    <section className="mkh-rep er">
      <header className="er-hero">
        <button className="er-back" onClick={onBack} aria-label="Back to campaigns" title="Back to campaigns">{MkIco.back}</button>
        <span className="er-ico">{MkIco.mail}</span>
        <div className="er-id is-one">
          <MkRename name={c.name} onSave={async (nm) => { const r = await saveCampaignRow({ name: nm }, c.id); if (r.error) { x.toast(r.error); return false; } await x.reload(); x.toast("Renamed"); return true; }} />
          <span className={`er-st is-${c.closed_at ? "closed" : c.status}`} title={c.closed_at ? `Closed ${fmtWhen(c.closed_at)} · was ${STATUS_LABEL[c.status].toLowerCase()}` : "E-mail campaign"}>{c.closed_at ? "Closed" : STATUS_LABEL[c.status]}</span>
        </div>
        <div className="er-facts">
          <button type="button" className="er-fact is-btn" onClick={() => setMailOf("campaign")} title={`See the e-mail · subject: ${c.subject || "none"}`}>
            <i>{MhIco.tpl}</i><span><small>Template</small><b>{c.template_name || "Written here"}</b></span>
          </button>
          <span className="er-fact" title="Audience"><i>{l?.entity === "companies" ? MkIco.building : MkIco.people}</i><span><small>Audience</small><b>{l?.name ?? "No list"}</b></span></span>
          <span className="er-fact" title="From"><i>{MkIco.user}</i><span><small>From</small><b>{c.from_mailbox || "Default mailbox"}</b></span></span>
          <span className="er-fact" title={c.finished_at ? `Sent ${fmtWhen(c.started_at)} → ${fmtWhen(c.finished_at)}` : `Started ${fmtWhen(c.started_at)}`}><i>{MkIco.clock}</i><span><small>{c.finished_at ? "Sent" : "Started"}</small><b>{fmtWhen(c.started_at)}</b></span></span>
        </div>
        <div className="er-acts">
          {c.status === "sending" && <button className="er-btn is-ico" onClick={() => void runner.pause(c)} title="Pause">{MkIco.pause}<span>Pause</span></button>}
          {c.status === "paused" && <button className="er-btn is-lime" onClick={() => void runner.resume(c)}>{MkIco.play}<span>Resume</span></button>}
          {n.failed > 0 && c.status !== "sending" && <button className="er-btn is-ico" onClick={() => void retry()} title={`Retry ${fmtN(n.failed)} failed`}>{MhIco.upload}<span>Retry {fmtN(n.failed)} failed</span></button>}
          {(c.status === "sending" || c.status === "paused") && <MkConfirm className="er-btn is-ico" label={<>{MkIco.stop}<span>Cancel</span></>} ask="Stop for good?" yes="Cancel campaign" onYes={() => void cancel()} />}
          {c.closed_at
            ? <button className="er-btn is-ico" disabled={!!busy} onClick={() => void setClosed(false)} title="Reopen — back in the active list">{MkIco.play}<span>Reopen</span></button>
            : c.status !== "sending" && <MkConfirm className="er-btn is-ico" label={<>{MkIco.check}<span>Close</span></>} ask={c.status === "paused" ? "Close? What's still queued won't go out." : "Close this campaign?"} yes="Close it" onYes={() => void setClosed(true)} />}
          {!c.closed_at && c.status === "sent" && x.agg.tracked && n.sent - n.opened > 0 && <button className="er-btn is-ico is-lime" disabled={!!busy} onClick={() => void duplicate(true)} title="A fixed list of who didn't open, and a copy of this e-mail to send them">{MhIco.reply}<span>{busy === "follow" ? "…" : `Follow up ${fmtN(n.sent - n.opened)} who didn't open`}</span></button>}
          <button className="er-btn is-ico" disabled={!!busy} onClick={() => void duplicate(false)} title="Duplicate">{MkIco.copy}<span>Duplicate</span></button>
          {c.archived_at
            ? <button className="er-btn is-ico is-lime" disabled={!!busy} onClick={() => void setArchived(false)} title={`Archived ${fmtWhen(c.archived_at)} — put it back in the list`}>{MkIco.unarchive}<span>Restore</span></button>
            : c.status !== "sending" && c.status !== "scheduled" && <button className="er-btn is-ico" disabled={!!busy} onClick={() => void setArchived(true)} title="Archive — off the campaigns list, its numbers kept">{MkIco.archive}<span>Archive</span></button>}
        </div>
        {(c.status === "sending" || c.status === "paused") && (
          <div className="er-prog"><i style={{ width: `${prog * 100}%` }} /><span>{fmtN(n.sent + n.failed)} of {fmtN(n.total)} sent{n.waiting ? ` · ${fmtN(n.waiting)} waiting` : ""}</span></div>
        )}
      </header>
      <div className="er-kpis">
        {stats.map((s, i) => {
          const pctv = s.k === "all" ? (n.total ? delivered / n.total : 0) : delivered ? s.v / delivered : 0;
          return (
            <button key={s.label} className={`er-kpi is-${s.tone} ${filter === s.k && s.k !== "all" ? "is-on" : ""}`} style={{ ["--i" as string]: i } as CSSProperties}
              onClick={() => setFilter(filter === s.k ? "all" : s.k)} title={s.k === "all" ? "Show everyone" : `Show who ${s.label.toLowerCase()}`}>
              <span className="er-kpi-h"><span>{s.label}</span><i>{s.ico}</i></span>
              <b>{s.rate && s.k !== "all" ? s.rate : fmtN(s.v)}</b>
              <em>{s.k === "all" ? (s.rate ? `${s.rate} of ${fmtN(n.total)}` : "") : s.rate ? `${fmtN(s.v)} people` : "people"}{s.hint ? ` · ${s.hint}` : ""}</em>
              <span className="er-kpi-bar"><i style={{ width: `${Math.min(100, pctv * 100)}%` }} /></span>
            </button>
          );
        })}
      </div>
      {!x.agg.tracked && <p className="mkh-fine is-box">Opens, clicks, replies and bounces show here after running 64_marketing_hub.sql — e-mails sent before that aren't tracked.</p>}
      <div className="mkh-rep-grid">
        <div className="mkh-panel mkh-rep-chart">
          <div className="er-h"><span className="er-h-ico">{MhIco.eye}</span><span className="er-h-t"><b>When people opened it</b><em>{opens.length ? `${fmtN(opens.length)} opens · the first day by 3 hours, then by day` : "No opens recorded yet"}</em></span></div>
          <div className="mkh-bars" role="img" aria-label="Opens over time">
            {buckets.map((v, i) => <span key={i} className="mkh-bar-col" title={`${bLabel(i)}: ${v}`}><i style={{ height: `${(v / bMax) * 100}%` }} /><em>{i % 2 === 0 ? bLabel(i) : ""}</em></span>)}
          </div>
        </div>
        <div className="mkh-panel mkh-rep-links">
          <div className="er-h"><span className="er-h-ico">{MhIco.link}</span><span className="er-h-t"><b>Links clicked</b><em>{links.length ? "People who clicked each link" : "Clicks show here"}</em></span></div>
          {links.length ? links.map((k, i) => (
            <a key={k.u} className="mkh-link er-link" href={k.u} target="_blank" rel="noreferrer" style={{ ["--w" as string]: `${(k.n / links[0].n) * 100}%` } as CSSProperties}><i>{i + 1}</i><span>{k.u.replace(/^https?:\/\/(www\.)?/, "")}</span><b>{fmtN(k.n)}</b></a>
          )) : <p className="mkh-fine">{c.track_clicks === false ? "Link tracking was off for this campaign." : "Nobody has clicked a link yet."}</p>}
        </div>
      </div>
      <div className="mkh-panel mkh-rcp">
        <div className="mkh-rcp-tools">
          <div className="er-h"><span className="er-h-ico">{MkIco.people}</span><span className="er-h-t"><b>Recipients</b><em>{fmtN(shown.length)} shown</em></span></div>
          <div className="mkh-filters">
            {([["all", "Everyone", sends.length], ["opened", "Opened", n.opened], ["not_opened", "Didn't open", Math.max(0, n.sent - n.opened - n.bounced)], ["clicked", "Clicked", n.clicked], ["replied", "Replied", n.replied], ["bounced", "Bounced", n.bounced], ["unsub", "Unsubscribed", n.unsub], ["failed", "Failed", n.failed], ["waiting", "Waiting", n.waiting], ["skipped", "Left out", n.skipped]] as [RFilter, string, number][])
              .filter(([k, , v]) => k === "all" || v > 0 || k === filter)
              .map(([k, lb, v]) => <button key={k} className={filter === k ? "is-on" : ""} onClick={() => setFilter(k)}>{lb}<em>{fmtN(v)}</em></button>)}
          </div>
          <span className="mk-grow" />
          <label className="mk-search">{MkIco.search}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person" /></label>
        </div>
        <div className="mkh-rcp-rows">
          {shown.slice(0, 500).map((s) => (
            <div key={s.id} className={`mkh-rcp-row is-${s.status}`}>
              <i className="mkh-av" style={{ ["--h" as string]: hue(s.name ?? s.email) } as CSSProperties}>{initials(s.name ?? s.email)}</i>
              <span className="mkh-rcp-who">
                {s.contact_id
                  ? <button type="button" className="mkh-rcp-name" onClick={() => openContact(s)} title="Open the contact">{s.name || s.email}</button>
                  : <b>{s.name || s.email}</b>}
                <em>{s.email.startsWith("(none") ? "no e-mail" : s.email}</em>
              </span>
              <span className="mkh-rcp-tags">
                {s.status === "sent" && !s.bounced_at && <span className="mkh-tag is-sent">Delivered</span>}
                {s.opened_at && <span className="mkh-tag is-open" title={`First ${fmtWhen(s.opened_at)}`}>{MhIco.eye}Opened{(s.open_count ?? 0) > 1 ? ` ×${s.open_count}` : ""}</span>}
                {s.clicked_at && <span className="mkh-tag is-click" title={s.last_click_url ?? ""}>{MhIco.click}Clicked{(s.click_count ?? 0) > 1 ? ` ×${s.click_count}` : ""}</span>}
                {s.replied_at && <span className="mkh-tag is-reply">{MhIco.reply}Replied</span>}
                {s.bounced_at && <span className="mkh-tag is-bounce">{MhIco.bounce}Bounced</span>}
                {s.unsubscribed_at && <span className="mkh-tag is-unsub">Unsubscribed</span>}
                {s.status === "failed" && <span className="mkh-tag is-fail" title={s.error ?? ""}>{mailErrText(s.error)}</span>}
                {(s.status === "queued" || s.status === "claimed") && <span className="mkh-tag">{s.status === "claimed" ? "Sending…" : "Waiting"}</span>}
                {s.status === "skipped" && <span className="mkh-tag is-skip">{s.error ?? "Left out"}</span>}
              </span>
              <span className="mkh-rcp-when">{fmtWhen(s.replied_at ?? s.clicked_at ?? s.opened_at ?? s.sent_at)}</span>
              <button type="button" className="mkh-rcp-mail" onClick={() => setMailOf(s)} title={`The e-mail ${s.name || s.email} got${c.template_name ? ` · template “${c.template_name}”` : ""}`}>{MkIco.mail}<span>{c.template_name || "E-mail"}</span></button>
            </div>
          ))}
          {!shown.length && <div className="mk-empty-sm">{MkIco.mail}<span>{sends.length ? "Nobody here." : "No e-mails queued for this campaign."}</span></div>}
          {shown.length > 500 && <p className="mk-muted">…and {fmtN(shown.length - 500)} more.</p>}
        </div>
      </div>
      {mailOf && (() => {
        const one = mailOf === "campaign" ? null : mailOf;
        const m = buildMail(c, { id: one?.id ?? "view", merge: one?.merge ?? DEMO_MERGE }, { tracking: false, from: fromAddr });
        return (
          <MhModal wide cls="er-mail" onClose={() => setMailOf(null)}
            title={one ? `What ${one.name || one.email} got` : "The e-mail"}
            sub={<>{c.template_name ? <>Template <b>{c.template_name}</b></> : "Written in the campaign (no saved template)"}{one ? ` · to ${one.email}${one.sent_at ? ` · ${fmtWhen(one.sent_at)}` : ""}` : " · with sample details"}</>}>
            <MailPreview doc={mailDoc(m.html)} subject={m.subject} preheader={c.preheader ? mergeText(c.preheader, { ...(one?.merge ?? DEMO_MERGE) }, false) : ""} from={fromAddr} to={one ? one.email : "(each person on the list)"} />
          </MhModal>
        );
      })()}
    </section>
  );
}

/* ═══════════════════════════ Social ═══════════════════════════ */
/** Marketing › Social: a two-week board of what goes out (or cards for drafts / published), the tools in the page bar. */
function SocialTab({ x }: { x: HubCtx }) {
  type SView = "upcoming" | "drafts" | "published" | "all";
  const [view, setView] = useState<SView>("all");
  const [net, setNet] = useState<Net | "all">("all");
  const [q, setQ] = useState("");
  const [acct, setAcct] = useState(false);
  const nq = norm(q);
  const inView = (p: MkPost, v: SView = view) => v === "all" ? p.status !== "cancelled"
    : v === "upcoming" ? p.status === "scheduled"
    : v === "drafts" ? p.status === "draft" || p.status === "idea" || p.status === "failed"
    : p.status === "published";
  /* ── folders (SQL 176): a name on each post. Moves show at once; empty folders stay in this browser until a post lands in them. ── */
  const [fold, setFold] = useState<"all" | "none" | string>("all");
  const [moved, setMoved] = useState<Map<string, string | null>>(() => new Map());
  const [empties, setEmptiesRaw] = useState<string[]>(() => lsList(LS_POST_FOLDERS));
  const setEmpties = (fn: (e: string[]) => string[]) => setEmptiesRaw((e) => { const n = fn(e); lsSave(LS_POST_FOLDERS, n); return n; });
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [ferr, setFerr] = useState<string | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  const base = useMemo(() => x.posts.filter((p) => p.status !== "cancelled").map((p) => (moved.has(p.id) ? { ...p, folder: moved.get(p.id)! } : p)), [x.posts, moved]);
  useEffect(() => { setMoved((m) => { if (!m.size) return m; const n = new Map(m); x.posts.forEach((p) => { if (n.has(p.id) && (p.folder ?? null) === n.get(p.id)) n.delete(p.id); }); return n.size === m.size ? m : n; }); }, [x.posts]);
  const folders = useMemo(() => [...new Set([...base.map((p) => p.folder).filter((f): f is string => !!f), ...empties])].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true })), [base, empties]);
  const inFolder = (f: string) => base.filter((p) => p.folder === f).map((p) => p.id);
  const moveTo = async (ids: string[], folder: string | null) => {
    if (!ids.length) return;
    setFerr(null);
    setMoved((m) => { const n = new Map(m); ids.forEach((id) => n.set(id, folder)); return n; });
    const { error } = await supabase.from("marketing_posts").update({ folder }).in("id", ids);
    if (error) { setMoved((m) => { const n = new Map(m); ids.forEach((id) => n.delete(id)); return n; }); setFerr(/folder/.test(error.message) ? "Folders need 176_mk_post_folders.sql in Supabase." : error.message); }
  };
  const renameFolder = (from: string, raw: string) => {
    setRenaming(null);
    const to = raw.trim().slice(0, 60);
    if (!to || to === from) return;
    setEmpties((e) => [...new Set(e.map((y) => (y === from ? to : y)))]);
    if (fold === from) setFold(to);
    const ids = inFolder(from); if (ids.length) void moveTo(ids, to);
  };
  const removeFolder = (f: string) => { setEmpties((e) => e.filter((y) => y !== f)); if (fold === f) setFold("all"); void moveTo(inFolder(f), null); };
  const newFolder = () => { let n = "New folder", k = 2; while (folders.includes(n)) n = `New folder ${k++}`; setEmpties((e) => [...e, n]); setRenaming(n); };
  const dropOn = (key: string) => ({
    onDragOver: (e: React.DragEvent) => { if (!drag) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== key) setOver(key); },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === key ? null : o)); },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const id = drag || e.dataTransfer.getData("text/plain"); setOver(null); setDrag(null);
      const p0 = base.find((y) => y.id === id); const to = key || null;
      if (p0 && (p0.folder ?? null) !== to) void moveTo([id], to);
    },
  });
  const liMe = liMeOf(x.conn.linkedin);
  const inFold = (p: MkPost) => fold === "all" || (fold === "none" ? !p.folder : p.folder === fold);
  const match = (p: MkPost) => inFold(p) && (net === "all" || p.networks.includes(net)) && (!nq || norm(`${p.title} ${p.body} ${p.series ?? ""} ${p.folder ?? ""}`).includes(nq));
  const shown0 = base.filter((p) => inView(p) && match(p))
    .sort((a, b) => {
      const ta = postWhen(a) ? new Date(postWhen(a)!).getTime() : Infinity, tb = postWhen(b) ? new Date(postWhen(b)!).getTime() : Infinity;
      if (view === "all") {
        // what's coming first (soonest first), then drafts and ideas, then what's out (newest first)
        const rank = (p: MkPost) => (p.status === "scheduled" ? 0 : p.status === "published" ? 2 : 1);
        return rank(a) - rank(b) || (rank(a) === 2 ? tb - ta : ta - tb);
      }
      return view === "published" ? tb - ta : ta - tb;
    });
  /* the list's column headers: sort and filter by when, the post, where / who, status, folder (as on the other pages) */
  const [lv, setLv] = useState<FView>(() => emptyView());
  const authorOf = (p: MkPost) => (p.networks.includes("linkedin") ? (liAsOf(p, x.conn.liPages ?? [])?.name ?? (liMe?.display_name || "You")) : "—");
  const stOf = (p: MkPost) => (isDue(p) ? "due" : p.status);
  const ST_L: Record<string, string> = { due: "Ready now", scheduled: "Scheduled", draft: "Draft", idea: "Idea", published: "Published", failed: "Failed" };
  const pf: FField<MkPost>[] = [
    { key: "when", label: "Date and time", group: "Post", type: "date", get: (p) => postWhen(p), sort: (p) => (postWhen(p) ? new Date(postWhen(p)!).getTime() : null) },
    { key: "name", label: "Post", group: "Post", type: "text", get: (p) => p.title || p.body.slice(0, 80) },
    { key: "nets", label: "Platform", group: "Post", type: "multi", get: (p) => p.networks, options: () => NET_KEYS.filter((n) => base.some((p) => p.networks.includes(n))).map((n) => ({ value: n, label: NETS[n].label })) },
    { key: "author", label: "Posted as", group: "Post", type: "select", get: authorOf, options: () => [...new Set(base.map(authorOf))].map((v) => ({ value: v, label: v })) },
    { key: "status", label: "Status", group: "Post", type: "select", get: stOf, options: () => [...new Set(base.map(stOf))].map((v) => ({ value: v, label: ST_L[v] ?? v })) },
    { key: "folder", label: "Folder", group: "Post", type: "select", get: (p) => p.folder ?? "", options: () => folders.map((f) => ({ value: f, label: f })) },
  ];
  const pfOf = (k: string) => pf.find((f) => f.key === k);
  const shown = applyView(shown0, pf, lv);
  const cnt = (v: SView) => base.filter((p) => inView(p, v) && inFold(p)).length;
  const usedNets = NET_KEYS.filter((n) => x.posts.some((p) => p.networks.includes(n)));
  const ideas = x.posts.filter((p) => !p.scheduled_at && (p.status === "draft" || p.status === "idea"));
  const li = x.conn.linkedin[0] ?? null;
  // how each network is doing: published, coming, views and engagement (all time)
  const perfNets = (() => { const s = new Set<Net>([...usedNets, ...x.accounts.map((a) => a.network)]); if (x.conn.linkedin.length) s.add("linkedin"); const xs = NET_KEYS.filter((n) => s.has(n)); return xs.length ? xs : (["linkedin", "instagram", "facebook", "x"] as Net[]); })();
  const perfOf = (n: Net | null) => {
    const ps = x.posts.filter((p) => p.status !== "cancelled" && (!n || p.networks.includes(n)));
    const rs = ps.flatMap((p) => (n ? [p.results?.[n]] : Object.values(p.results ?? {}))).filter(Boolean) as PostResult[];
    const views = rs.reduce((s0, v) => s0 + (v.impressions ?? 0), 0), react = rs.reduce((s0, v) => s0 + (v.likes ?? 0) + (v.comments ?? 0) + (v.shares ?? 0), 0);
    return { out: ps.filter((p) => p.status === "published").length, next: ps.filter((p) => p.status === "scheduled").length, views, react, eng: views ? (react / views) * 100 : null };
  };
  const tot = perfOf(null);
  // the board, in groups: ready now · coming up · drafts & ideas · published
  const groups = (() => {
    const WK = 7 * 864e5;
    const out: { k: string; label: string; hint?: string; tone: string; posts: MkPost[] }[] = [];
    const add = (k: string, label: string, tone: string, p: MkPost, hint?: string) => { const g = out.find((o) => o.k === k); if (g) g.posts.push(p); else out.push({ k, label, tone, hint, posts: [p] }); };
    shown.forEach((p) => {
      if (isDue(p)) return add("due", "Ready to publish", "due", p, li ? "LinkedIn goes out by itself; for the rest the text is copied and the network opens" : "Publish copies the text and opens the network");
      if (p.status === "published") return add("pub", "Published", "pub", p);
      if (p.status !== "scheduled" || !p.scheduled_at) return add("drafts", "Drafts & ideas", "draft", p);
      return add("next", "Coming up", "week", p);
    });
    const nx = out.find((g) => g.k === "next");
    if (nx) { const n7 = nx.posts.filter((p) => new Date(p.scheduled_at!).getTime() - Date.now() < WK).length; nx.hint = n7 ? `${n7} in the next 7 days` : `next on ${fmtPostDay(nx.posts[0].scheduled_at!)}`; }
    return out;
  })();

  const tools = (
    <div className="em-tools msc-tools">
      <div className="msc-vsel"><Select size="sm" value={view} onChange={(v) => v && setView(v as SView)} aria-label="Show"
        options={([["all", "All posts"], ["upcoming", "Scheduled"], ["drafts", "Drafts & ideas"], ["published", "Published"]] as [SView, string][]).map(([k, l]) => ({ value: k, label: l, hint: String(cnt(k)) }))} /></div>
      <label className={`em-search ${q ? "has-q" : ""}`}>{MkIco.search}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a post" />{q && <button type="button" onClick={() => setQ("")} aria-label="Clear">{MhIco.x}</button>}</label>
      <button type="button" className="msc-ico" onClick={x.openImport} title="Import posts from a spreadsheet" aria-label="Import posts">{MhIco.upload}</button>
      <button type="button" className="msc-ai" onClick={() => x.openAi()} title="Plan a series of posts with AI">{MhIco.spark}<span>Plan with AI</span></button>
      <button type="button" className="em-new" onClick={() => x.newPostAt()} title="New post">{MkIco.plus}<span>New post</span></button>
    </div>
  );
  const portal = x.bar ? createPortal(tools, x.bar) : null;

  if (x.hubMissing && !x.posts.length) {
    return <div className="mkx-page">{portal}<div className="mkx-scroll"><div className="mk-empty"><div className="mk-empty-art" aria-hidden="true"><span className="is-a">{MhIco.social}</span><span className="is-b">{MhIco.cal}</span><span className="is-c">{MhIco.spark}</span></div><h3>Social posts need one SQL file</h3><p>Run <code>64_marketing_hub.sql</code> in Supabase to plan, schedule and track posts for LinkedIn, Instagram, X and the rest.</p></div></div></div>;
  }

  return (
    <div className="mkx-page msc msc3">
      {portal}
      <div className="msc3-body">
        {/* left: your folders, the channels, the ideas without a date */}
        <aside className="msc3-side">
          <section className="msc3-box">
            <header><b>Channels</b><button type="button" className="msc-link" onClick={() => setAcct(true)}>Manage</button></header>
            <div className="msc3-net"><Select size="sm" value={net} onChange={(v) => v && setNet(v as Net | "all")} aria-label="Network"
              options={[{ value: "all", label: "All networks", hint: `${fmtN(tot.views)} views` }, ...perfNets.map((n) => ({ value: n, label: NETS[n].label, hint: `${fmtN(perfOf(n).views)} views` }))]} /></div>
            {(x.conn.liPages ?? []).map((g) => { const a = x.conn.linkedin.find((z) => z.id === g.accountId); return (
              <div key={`${g.accountId}:${g.orgId}`} className="msc3-ch"><LogoAv as="i" className="msc3-ch-av is-org" pic={g.picture} name={g.name} /><span><b>{g.name}</b><em>{a?.status === "error" ? "Sign in again" : "Company page"}</em></span><i className={`msc-live ${a?.status === "error" ? "is-err" : ""}`} /></div>
            ); })}
            {x.conn.linkedin.filter((a) => !(a.services ?? []).includes("linkedin_pages") || (a.services ?? []).includes("linkedin")).map((a) => (
              <div key={a.id} className="msc3-ch"><i className="msc3-ch-av">{initials(a.display_name || a.email || "Y")}</i><span><b>{a.display_name || "LinkedIn"}</b><em>{a.status === "error" ? "Sign in again" : "Your profile"}</em></span><i className={`msc-live ${a.status === "error" ? "is-err" : ""}`} /></div>
            ))}
            {x.accounts.map((a0) => <div key={a0.id} className="msc3-ch"><NetBadge n={a0.network} size="md" /><span><b>{a0.name}</b><em>{a0.handle || "By hand"}</em></span></div>)}
            {!x.conn.linkedin.length && <button className="msc-connect" onClick={x.connect}><BrandMark k="linkedin" s={28} /><span><b>Connect LinkedIn</b><em>Posts go out by themselves</em></span>{MkIco.arrow}</button>}
          </section>
          <section className="msc3-box is-ideas">
            <header><b>Ideas without a date</b><em>{ideas.length}</em></header>
            {ideas.map((p) => <button key={p.id} type="button" className="msc3-idea" onClick={() => x.openPost(p)}><span className="msc-chip-n">{p.networks.slice(0, 2).map((n) => <NetBadge key={n} n={n} size="sm" />)}</span><b>{p.title || p.body.slice(0, 40) || "Untitled"}</b></button>)}
            {!ideas.length && <p className="msc3-hint">Every draft has a date.</p>}
          </section>
          <section className="msc3-box is-folders">
            <header><b>Folders</b><button type="button" className="msc3-add" onClick={newFolder} title="New folder" aria-label="New folder">{MkIco.plus}</button></header>
            <button type="button" className={`msc3-f ${fold === "all" ? "is-on" : ""}`} onClick={() => setFold("all")}><i className="msc3-f-i is-all">{MhIco.social}</i><span>All posts</span><em>{base.length}</em></button>
            {folders.map((f) => (
              <div key={f} className={`msc3-f ${fold === f ? "is-on" : ""} ${over === f ? "is-over" : ""}`} {...dropOn(f)} onClick={() => renaming !== f && setFold(f)} role="button" tabIndex={0}
                onDoubleClick={() => setRenaming(f)} onKeyDown={(e) => { if (e.key === "Enter" && renaming !== f) setFold(f); }}>
                <i className="msc3-f-i" style={{ ["--h" as string]: hueOf(f) } as CSSProperties}>{MkIco.folder}</i>
                {renaming === f
                  ? <input autoFocus defaultValue={f} onClick={(e) => e.stopPropagation()} onBlur={(e) => renameFolder(f, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setRenaming(null); }} aria-label="Folder name" />
                  : <span title={f}>{f}</span>}
                <em>{inFolder(f).length}</em>
                {renaming !== f && <span className="msc3-f-acts">
                  <button type="button" onClick={(e) => { e.stopPropagation(); setRenaming(f); }} title="Rename" aria-label={`Rename ${f}`}>{MhIco.edit}</button>
                  <button type="button" onClick={(e) => { e.stopPropagation(); removeFolder(f); }} title="Remove the folder (its posts stay)" aria-label={`Remove ${f}`}>{MhIco.x}</button>
                </span>}
              </div>
            ))}
            {folders.length > 0 && <div className={`msc3-f is-none ${fold === "none" ? "is-on" : ""} ${over === "" ? "is-over" : ""}`} {...dropOn("")} onClick={() => setFold("none")} role="button" tabIndex={0}><i className="msc3-f-i is-none" /><span>No folder</span><em>{base.filter((p) => !p.folder).length}</em></div>}
            {ferr && <p className="msc3-hint is-err">{ferr}</p>}
          </section>
        </aside>

        <section className="msc3-main">
          <div className="spl-head" role="row">
            <span><ColumnHead label="When" view={lv} onView={setLv} rows={shown0} fields={[pfOf("when")]} sortKey="when" /></span>
            <span />
            <span><ColumnHead label="Post" view={lv} onView={setLv} rows={shown0} fields={[pfOf("name"), pfOf("folder")]} sortKey="name" /></span>
            <span><ColumnHead label="Platform" view={lv} onView={setLv} rows={shown0} fields={[pfOf("nets"), pfOf("author")]} sortKey="author" /></span>
            <span className="is-end"><ColumnHead label="Status" view={lv} onView={setLv} rows={shown0} fields={[pfOf("status")]} sortKey="status" /></span>
          </div>
          {(net !== "all" || view !== "all" || lv.conds.length > 0 || lv.sort.length > 0) && (
            <div className="msc3-chips">
              {view !== "all" && <button type="button" onClick={() => setView("all")}>{({ upcoming: "Scheduled", drafts: "Drafts & ideas", published: "Published", all: "" } as Record<SView, string>)[view]}{MhIco.x}</button>}
              {net !== "all" && <button type="button" onClick={() => setNet("all")}><NetBadge n={net} size="sm" />{NETS[net].label}{MhIco.x}</button>}
              {(lv.conds.length > 0 || lv.sort.length > 0) && <button type="button" onClick={() => setLv(emptyView())}>{lv.conds.length ? `${lv.conds.length} column filter${lv.conds.length === 1 ? "" : "s"}` : "Sorted"}{MhIco.x}</button>}
            </div>
          )}
          {fold !== "all" && <div className="msc3-crumb">{fold === "none" ? <i className="msc3-f-i is-none" /> : <i className="msc3-f-i" style={{ ["--h" as string]: hueOf(fold) } as CSSProperties}>{MkIco.folder}</i>}<b>{fold === "none" ? "No folder" : fold}</b><em>{shown.length} post{shown.length === 1 ? "" : "s"}</em><button type="button" className="msc-link" onClick={() => setFold("all")}>All posts</button></div>}
          {!shown.length ? (
            <div className="mk-empty">
              <div className="mk-empty-art" aria-hidden="true"><span className="is-a">{MhIco.social}</span><span className="is-b">{MhIco.spark}</span><span className="is-c">{MhIco.cal}</span></div>
              <h3>{x.posts.length ? "Nothing here" : "Plan your first posts"}</h3>
              <p>{x.posts.length ? (fold !== "all" ? "Drag posts onto this folder, or pick it in a post's first step." : "Try another view or network.") : "Write one, let AI plan a series from a short brief, or import a spreadsheet of posts with their dates."}</p>
              {!x.posts.length && <div className="mk-empty-acts"><button className="mk-btn is-big" onClick={x.openImport}>{MhIco.upload}Import a CSV</button><button className="mk-btn is-primary is-big" onClick={() => x.openAi()}>{MhIco.spark}Plan with AI</button></div>}
            </div>
          ) : (
            <div className="msp-feed msc3-feed">
                  {/* one list, in the groups' order (ready · coming up · drafts · published) — no headings in the way */}
                  {(() => {
                    // scheduled LinkedIn posts set to "publish by hand" while LinkedIn is connected: one click makes them go out by themselves
                    const now = Date.now();
                    const manual = x.posts.filter((p) => p.status === "scheduled" && p.networks.includes("linkedin") && !p.auto_accounts?.linkedin && p.scheduled_at && new Date(p.scheduled_at).getTime() > now && liAutoFor(x.conn, p.auto_accounts?.linkedin_as));
                    if (!manual.length) return null;
                    const turnOn = async () => {
                      setAutoBusy(true);
                      let n = 0;
                      for (const p of manual) {
                        const a = liAutoFor(x.conn, p.auto_accounts?.linkedin_as);
                        if (!a) continue;
                        const { error } = await supabase.from("marketing_posts").update({ auto_accounts: { ...(p.auto_accounts ?? {}), ...a }, results: { ...(p.results ?? {}), linkedin: { ...(p.results?.linkedin ?? {}), auto_error: null } } }).eq("id", p.id);
                        if (!error) n++;
                      }
                      setAutoBusy(false);
                      await x.reload();
                      x.toast(n === manual.length ? `${n} post${n === 1 ? "" : "s"} will go out by themselves on LinkedIn` : `${n} of ${manual.length} posts set to go out by themselves`);
                    };
                    return (
                      <div className="spl-autobar">
                        <span className="spl-autobar-ico">{MkIco.send}</span>
                        <span className="spl-autobar-t"><b>{manual.length} scheduled LinkedIn post{manual.length === 1 ? " is" : "s are"} set to publish by hand</b><em>LinkedIn is connected: they can go out by themselves at their day and time.</em></span>
                        <button type="button" className="mk-btn is-primary is-sm" disabled={autoBusy} onClick={() => void turnOn()}>{autoBusy ? <><i className="mkh-spin" />Switching on…</> : "Let them go out by themselves"}</button>
                      </div>
                    );
                  })()}
                  <div className="spl">
                    {groups.flatMap((g) => g.posts).map((p, i) => {
                      const rs = (Object.entries(p.results ?? {}) as [string, PostResult][]).filter(([k]) => p.networks.includes(k as Net)).map(([, v]) => v);
                      const sum = (k: "impressions" | "likes" | "comments" | "shares" | "clicks") => rs.reduce((s0, v) => s0 + (v[k] ?? 0), 0);
                      const img = p.media[0] ?? null;
                      const pic = img?.kind !== "video" ? img?.url ?? p.link_preview?.image ?? null : null;
                      const when = postWhen(p);
                      const d = when ? new Date(when) : null;
                      const pg = p.networks.includes("linkedin") ? liAsOf(p, x.conn.liPages ?? []) : null;
                      const who = p.networks.includes("linkedin") ? (pg ? pg.name : liMe ? (liMe.display_name || "You") : "You") : null;
                      const excerpt = (p.body || postText(p, p.networks[0] ?? "linkedin") || "").replace(/\s+/g, " ").trim();
                      return (
                        <article key={p.id} className={`spl-row is-${p.status} ${isDue(p) ? "is-due" : ""} ${drag === p.id ? "is-drag" : ""}`} style={{ ["--n" as string]: NETS[p.networks[0] ?? "linkedin"].color, ["--i" as string]: Math.min(i, 14) } as CSSProperties}
                          draggable onDragStart={(e) => { setDrag(p.id); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", p.id); } catch { /* */ } }} onDragEnd={() => { setDrag(null); setOver(null); }}
                          onClick={() => x.openPost(p)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) x.openPost(p); }}>
                          <div className={`spl-when ${d ? "" : "is-none"}`}>{d ? <><b>{d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</b><small>{d.toLocaleDateString("en-GB", { weekday: "short" })} · {hhmm(when!)}</small></> : <><b>No date</b><small>Draft</small></>}</div>
                          <div className="spl-pic">{img?.kind === "video" ? <video src={img.url} muted /> : pic ? <img src={pic} alt="" /> : <span>{(p.title || excerpt || "·").slice(0, 1).toUpperCase()}</span>}{p.media.length > 1 && <em>+{p.media.length - 1}</em>}</div>
                          <div className="spl-txt">
                            <b>{p.title || excerpt.slice(0, 80) || "Untitled"}</b>
                            <small>{excerpt || "No text yet"}</small>
                          </div>
                          <div className="spl-who">
                            <span className="spl-nets">{p.networks.map((n) => <NetBadge key={n} n={n} size="sm" />)}</span>
                            {who && <span className="spl-as" title={pg ? "Company page" : "Your profile"}><LogoAv as="i" className={pg ? "is-org" : ""} pic={pg?.picture} name={who} />{who}</span>}
                          </div>
                          <div className="spl-end">
                            {p.folder && fold === "all" && <span className="spl-fold" style={{ ["--h" as string]: hueOf(p.folder) } as CSSProperties}>{MkIco.folder}{p.folder}</span>}
                            {p.status === "published" ? (() => {
                              // published: always said so (with when), its figures beside it once there are any, and a way to the post
                              const hasFig = rs.some((v) => [v.impressions, v.likes, v.comments, v.shares].some((n) => typeof n === "number"));
                              const url = p.networks.map((n) => p.results?.[n]?.url).find(Boolean);
                              return (
                                <span className="spl-pubd">
                                  <span className="spl-st is-published" title={p.published_at ? `Published ${new Date(p.published_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "Published"}><i />Published</span>
                                  {hasFig && <span className="spl-stats"><span title="Views">{MhIco.eye}{fmtN(sum("impressions"))}</span><span title="Likes + comments">♥ {fmtN(sum("likes") + sum("comments"))}</span></span>}
                                  {url && <a className="spl-see" href={url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title="See the post" aria-label="See the post">{MhIco.ext}</a>}
                                </span>
                              );
                            })()
                              : (() => {
                              // scheduled: does it go out by itself (and did it fail), or do you publish it?
                              const liErr = p.status === "scheduled" && p.networks.includes("linkedin") ? p.results?.linkedin?.auto_error : null;
                              const byHand = p.status === "scheduled" && p.networks.includes("linkedin") && !p.auto_accounts?.linkedin;
                              return liErr ? <span className="spl-st is-failed" title={liErr}><i />Didn't go out</span>
                                : <span className={`spl-st is-${isDue(p) ? "due" : p.status}`}><i />{isDue(p) ? "Ready now" : p.auto_accounts?.linkedin && p.status === "scheduled" ? "Goes out by itself" : byHand ? "You publish it" : POST_STATUS[p.status]}</span>;
                            })()}
                            <span className="spl-acts" onClick={(e) => e.stopPropagation()}>
                              <MkFolderPick value={p.folder ?? null} folders={folders} onPick={(f) => void moveTo([p.id], f)} />
                              {p.status !== "published" && p.status !== "cancelled" && <button type="button" className="spl-pub" onClick={() => x.publish(p)} title="Publish now" aria-label="Publish now">{MkIco.send}</button>}
                            </span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
            </div>
          )}
        </section>
      </div>
      {acct && <ChannelsDialog x={x} onClose={() => setAcct(false)} />}
    </div>
  );
}

function ChannelsDialog({ x, onClose }: { x: HubCtx; onClose: () => void }) {
  const [n, setN] = useState<Net>("linkedin");
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [err, setErr] = useState("");
  const add = async () => {
    if (!name.trim()) { setErr("Give it a name."); return; }
    const { error } = await supabase.from("marketing_social_accounts").insert({ network: n, name: name.trim(), handle: handle.trim() || null, status: "manual" });
    if (error) { setErr(MK_MISSING.test(error.message) ? "Run 64_marketing_hub.sql first." : error.message); return; }
    setName(""); setHandle(""); setErr(""); await x.reload();
  };
  const del = async (a: MkAccount) => { await supabase.from("marketing_social_accounts").delete().eq("id", a.id); await x.reload(); };
  return (
    <MhModal title="Channels" sub="The pages and profiles you post to. Publishing opens the network with the text ready; automatic publishing plugs in here once each network's API access is set up." onClose={onClose}>
      <div className="mkh-acc-list">
        {x.accounts.map((a) => (
          <div key={a.id} className="mkh-acc"><NetBadge n={a.network} size="lg" /><span><b>{a.name}</b><em>{NETS[a.network]?.label}{a.handle ? ` · ${a.handle}` : ""}</em></span><span className="mkh-st is-draft">{a.status === "connected" ? "Connected" : "Publish by hand"}</span><MkConfirm label="×" className="is-icon" ask="Remove?" yes="Remove" onYes={() => void del(a)} /></div>
        ))}
        {!x.accounts.length && <p className="mkh-fine">No channels yet. Add your company page on LinkedIn, your Instagram account…</p>}
      </div>
      <div className="mkh-acc-add">
        <div className="mkh-netrow">{NET_KEYS.map((k) => <button key={k} className={`mkh-netbtn ${n === k ? "is-on" : ""}`} style={{ ["--n" as string]: NETS[k].color } as CSSProperties} onClick={() => setN(k)}><NetBadge n={k} size="sm" />{NETS[k].label}</button>)}</div>
        <div className="mkh-acc-form">
          <input className="mk-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Empower — company page" />
          <input className="mk-input" value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@handle or page link (optional)" />
          <button className="mk-btn is-primary" onClick={() => void add()}>Add</button>
        </div>
        {err && <span className="mk-msg is-err">{err}</span>}
      </div>
    </MhModal>
  );
}

/** Uploads a picture to the "brand" bucket and returns its public address. */
async function uploadMedia(f: File): Promise<{ url: string } | { error: string }> {
  const path = `marketing/${Date.now()}-${f.name.replace(/[^\w.\-]+/g, "_")}`;
  const { error } = await supabase.storage.from("brand").upload(path, f, { upsert: false, contentType: f.type || undefined });
  if (error) return { error: /bucket|not found/i.test(error.message) ? "Pictures need the storage bucket “brand” (31_doc_assets_bucket.sql) — or paste a picture link instead." : error.message };
  const { data } = supabase.storage.from("brand").getPublicUrl(path);
  return { url: data.publicUrl };
}

/** Who a post comes from on LinkedIn: a company page you run (the first one unless the post says otherwise),
 *  or you ("me"). auto_accounts.linkedin_as holds the page's number, or "me". */
const liAsOf = (p: Pick<MkPost, "auto_accounts">, pages: LiPage[]): LiPage | null => {
  const v = p.auto_accounts?.linkedin_as;
  if (v === "me") return null;
  return pages.find((g) => g.orgId === v) ?? (v ? null : pages[0] ?? null);
};
/** Your own LinkedIn sign-in (posts as you) — not the one made for company pages. */
const liMeOf = (xs: MyConnections["linkedin"]) => xs.find((a) => (a.services ?? []).includes("linkedin")) ?? xs.find((a) => !(a.services ?? []).includes("linkedin_pages")) ?? xs[0] ?? null;
/** The sign-in that makes a LinkedIn post go out by itself, as the page it names ("me" = your profile; none = the first page you run).
 *  null when LinkedIn isn't connected here, or the post names a page none of your sign-ins can post as. */
const liAutoFor = (conn: MyConnections, as?: string | null): Record<string, string> | null => {
  if (!conn.linkedin.length) return null;
  const pages = conn.liPages ?? [];
  const pg = as === "me" ? null : pages.find((g) => g.orgId === as) ?? (as ? null : pages[0] ?? null);
  if (pg) return { linkedin: pg.accountId, linkedin_as: pg.orgId };
  if (as && as !== "me") return null;
  const me = liMeOf(conn.linkedin);
  return me ? { linkedin: me.id, linkedin_as: "me" } : null;
};
type PeStep = "where" | "text" | "media" | "when" | "results";
function PostEditor({ x, post, onClose }: { x: HubCtx; post: MkPost; onClose: () => void }) {
  // a new LinkedIn post publishes by itself when LinkedIn is connected
  // …as the company page when you can post as one
  const [p, setP] = useState<MkPost>(() => {
    if (post.id || !x.conn.linkedin[0] || !post.networks.includes("linkedin")) return post;
    const pg = (x.conn.liPages ?? [])[0];
    return { ...post, auto_accounts: pg ? { linkedin: pg.accountId, linkedin_as: pg.orgId } : { linkedin: liMeOf(x.conn.linkedin)!.id } };
  });
  const [tab, setTab] = useState<Net | "main">("main");
  const [pv, setPv] = useState<Net>(post.networks[0] ?? "linkedin");
  // the composer goes step by step (where · text · media · when); the preview stays big on the right
  const [step, setStep] = useState<PeStep>(post.status === "published" ? "results" : "text");
  const [when, setWhen] = useState<{ d: string; t: string }>(() => (post.scheduled_at ? { d: dayKey(new Date(post.scheduled_at)), t: hhmm(post.scheduled_at) } : { d: "", t: "09:00" }));
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [ai, setAi] = useState<{ open: boolean; brief: string; busy: boolean }>({ open: false, brief: post.ai_brief ?? "", busy: false });
  const fileRef = useRef<HTMLInputElement | null>(null);
  const set = (patch: Partial<MkPost>) => setP((v) => ({ ...v, ...patch }));
  const pRef = useRef(p); pRef.current = p;
  // the link's own card (title, picture), as LinkedIn will show it
  const [lp, setLp] = useState<{ state: "idle" | "busy" | "err"; error?: string }>({ state: "idle" });
  useEffect(() => {
    const src = (p.link_url ?? "").trim();
    if (!src || !/^(https?:\/\/)?[\w-]+(\.[\w-]+)+/i.test(src)) { if (p.link_preview) set({ link_preview: null }); setLp({ state: "idle" }); return; }
    if (p.link_preview?.src === src) { setLp({ state: "idle" }); return; }
    setLp({ state: "busy" });
    const h = window.setTimeout(() => {
      void linkPreview(src).then((r) => {
        if ((pRef.current.link_url ?? "").trim() !== src) return;
        if ("error" in r) { setLp({ state: "err", error: r.error }); set({ link_preview: null }); }
        else { setLp({ state: "idle" }); set({ link_preview: r }); }
      });
    }, 650);
    return () => window.clearTimeout(h);
  }, [p.link_url]); // eslint-disable-line react-hooks/exhaustive-deps
  const allText = [p.body, ...Object.values(p.variants ?? {}).map((v) => v?.text ?? "")].join("\n");
  useEffect(() => { if (!p.networks.includes(pv) && p.networks[0]) setPv(p.networks[0]); if (tab !== "main" && !p.networks.includes(tab)) setTab("main"); }, [p.networks]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleNet = (n: Net) => set({ networks: p.networks.includes(n) ? p.networks.filter((y) => y !== n) : [...p.networks, n] });
  const curText = tab === "main" ? p.body : p.variants?.[tab]?.text ?? "";
  const setText = (v: string) => (tab === "main" ? set({ body: v }) : set({ variants: { ...p.variants, [tab]: { ...(p.variants?.[tab] ?? {}), text: v } } }));
  const limitOf = (n: Net) => NETS[n].limit;
  const over = p.networks.filter((n) => postText(p, n).length > limitOf(n));
  const strict = tab === "main" ? Math.min(...p.networks.map(limitOf), 99999) : limitOf(tab);
  const needsImg = p.networks.some((n) => n === "instagram" || n === "tiktok" || n === "youtube") && !p.media.length;
  const save = async (status?: PostStatus, extra: Partial<MkPost> = {}) => {
    if (!p.body.trim() && !Object.values(p.variants).some((v) => v.text?.trim())) { setErr("Write the post first."); return null; }
    if (!p.networks.length) { setErr("Choose at least one network."); return null; }
    const st = status ?? p.status;
    let scheduled_at = p.scheduled_at;
    if (when.d) scheduled_at = atISO(when.d, when.t);
    if (st === "scheduled" && !scheduled_at) { setErr("Pick the day and time it goes out."); return null; }
    setBusy(st); setErr("");
    const { id: _id, created_at: _c, updated_at: _u, ...rest } = p;
    // only the tags still in the text
    rest.mentions = (p.mentions ?? []).filter((m) => allText.includes(`@${m.name}`));
    // who it comes from on LinkedIn, written down (the page shown by default included)
    if (p.networks.includes("linkedin") && (x.conn.liPages ?? []).length) { const g = liAsOf(p, x.conn.liPages ?? []); rest.auto_accounts = { ...(rest.auto_accounts ?? {}), linkedin_as: g ? g.orgId : "me" }; }
    const r = await savePostRow({ ...rest, status: st, scheduled_at, ai_brief: ai.brief.trim() || p.ai_brief || null, ...extra }, p.id || null);
    setBusy(null);
    if (r.error) { setErr(r.error); return null; }
    await x.reload();
    x.toast(st === "scheduled" ? `Scheduled for ${fmtWhen(scheduled_at)}` : st === "published" ? "Marked as published" : "Saved");
    return r.id;
  };
  const del = async () => { if (p.id) await supabase.from("marketing_posts").delete().eq("id", p.id); await x.reload(); onClose(); };
  const addFile = async (f?: File) => {
    if (!f) return;
    setBusy("upload"); const r = await uploadMedia(f); setBusy(null);
    if ("error" in r) { setErr(r.error); return; }
    set({ media: [...p.media, { url: r.url, kind: f.type.startsWith("video") ? "video" : "image" }] });
  };
  const runAi = async () => {
    if (!ai.brief.trim() && !p.body.trim()) return;
    setAi((a) => ({ ...a, busy: true })); setErr("");
    const r = await aiWrite<{ posts: { title: string; body: string; variants?: Record<string, string>; hashtags?: string[] }[] }>({
      kind: "posts", count: 1, brief: ai.brief.trim() || `Improve this post:\n${p.body}`, networks: p.networks, company: x.me.company, lang: "es", link: p.link_url ?? "",
    });
    setAi((a) => ({ ...a, busy: false }));
    if (!r.ok) { setErr(r.error); return; }
    const g = r.data.posts?.[0];
    if (!g) { setErr("The AI gave no post."); return; }
    const variants: MkPost["variants"] = {};
    Object.entries(g.variants ?? {}).forEach(([k, v]) => { if (NETS[k as Net]) variants[k] = { text: v }; });
    set({ title: p.title || g.title, body: g.body, variants, source: p.source === "manual" && !p.id ? "ai" : p.source });
  };
  const res = (n: Net, k: keyof PostResult, v: string) => set({ results: { ...p.results, [n]: { ...(p.results?.[n] ?? {}), [k]: k === "url" ? v : v === "" ? undefined : Number(v) } } });
  const acct = (n: Net) => x.accounts.find((a) => a.network === n);
  const pvText = postText(p, pv);

  // your own profile: the sign-in that posts as you (the company pages have a sign-in of their own)
  const liAcct = liMeOf(x.conn.linkedin);
  const autoLi = p.networks.includes("linkedin") && !!p.auto_accounts?.linkedin;
  // publishing by itself uses the sign-in that can post as the chosen author (the page's admin sign-in for a page)
  const setAutoLi = (on: boolean) => {
    const pg = liAsOf(p, x.conn.liPages ?? []);
    const acc = pg ? pg.accountId : liAcct?.id;
    set({ auto_accounts: on && acc ? { ...(p.auto_accounts ?? {}), linkedin: acc, linkedin_as: pg ? pg.orgId : "me" } : Object.fromEntries(Object.entries(p.auto_accounts ?? {}).filter(([k]) => k !== "linkedin")) });
  };
  const [pop, setPop] = useState<null | "ai">(null);
  const others = x.posts.filter((y) => y.id !== p.id && y.status !== "cancelled" && postWhen(y));
  const liRes = p.results?.linkedin;
  // who the post comes from on LinkedIn: you, or a company page you administer
  const liPages = (x.conn.liPages ?? []);
  const liPage = liAsOf(p, liPages);
  // who it comes from: kept even when it's published by hand; when it goes out by itself, the matching sign-in goes with it
  const setLiAs = (g: LiPage | null) => {
    const rest = Object.fromEntries(Object.entries(p.auto_accounts ?? {}).filter(([k]) => k !== "linkedin_as" && k !== "linkedin"));
    const auto = !!p.auto_accounts?.linkedin;
    set({ auto_accounts: { ...rest, linkedin_as: g ? g.orgId : "me", ...(auto ? { linkedin: g ? g.accountId : liAcct?.id ?? p.auto_accounts?.linkedin } : {}) } as MkPost["auto_accounts"] });
  };
  const [asHelp, setAsHelp] = useState(false);

  // the summary each step shows when it's closed
  const asName = p.networks.includes("linkedin") ? (liPage ? liPage.name : liAcct ? (liAcct.display_name || liAcct.email) : null) : null;
  const firstLine = (p.body || postText(p, p.networks[0] ?? "linkedin") || "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const whenText = when.d ? `${new Date(`${when.d}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} · ${when.t}` : "";
  const STEPS: { k: PeStep; t: string; sum: string; warn?: boolean; ok: boolean }[] = [
    { k: "where", t: "Where it goes", sum: p.networks.length ? `${p.networks.map((n) => NETS[n].label).join(", ")}${asName ? ` · as ${asName}` : ""}` : "Pick at least one network", warn: !p.networks.length, ok: p.networks.length > 0 },
    { k: "text", t: "Write it", sum: firstLine ? `${firstLine.slice(0, 90)}${firstLine.length > 90 ? "…" : ""}` : "Nothing written yet", warn: over.length > 0, ok: !!firstLine },
    { k: "media", t: "Picture, video or link", sum: [p.media.length ? `${p.media.length} ${p.media.length === 1 ? "file" : "files"}` : "", p.link_url ? "a link" : ""].filter(Boolean).join(" · ") || (needsImg ? "A picture is needed" : "Optional"), warn: needsImg, ok: p.media.length > 0 || !!p.link_url },
    { k: "when", t: "When", sum: whenText ? `${whenText}${autoLi ? " · goes out by itself" : ""}` : "No date yet — it stays a draft", ok: !!when.d },
    ...(p.status === "published" ? [{ k: "results" as PeStep, t: "Results", sum: "Views, likes and the post's link", ok: true }] : []),
  ];
  const nextOf = (k: PeStep) => { const i = STEPS.findIndex((q) => q.k === k); return STEPS[i + 1]?.k ?? null; };
  const quick = (days: number, t: string) => { const d = new Date(); d.setDate(d.getDate() + days); setWhen({ d: dayKey(d), t }); };
  const nextMon = () => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); setWhen({ d: dayKey(d), t: "09:00" }); };
  const [drag, setDrag] = useState(false);
  /** the preview as on a computer or on a phone */
  const [dev, setDev] = useState<"desk" | "phone">("desk");
  const postFolders = useMemo(() => [...new Set([...x.posts.map((y) => y.folder).filter((f): f is string => !!f), ...lsList(LS_POST_FOLDERS)])].sort((a, b) => a.localeCompare(b)), [x.posts]);
  const pvName = pv === "linkedin" && liPage ? liPage.name : pv === "linkedin" && liAcct ? (liAcct.display_name || liAcct.email) : acct(pv)?.name ?? x.me.company ?? "Your page";

  const body = (k: PeStep) => {
    if (k === "where") return (
      <>
        <div className="pe2-nets" role="group" aria-label="Networks">
          {NET_KEYS.map((n) => (
            <button key={n} type="button" className={`pe2-net ${p.networks.includes(n) ? "is-on" : ""}`} style={{ ["--n" as string]: NETS[n].color } as CSSProperties} onClick={() => toggleNet(n)} aria-pressed={p.networks.includes(n)}>
              <NetBadge n={n} size="md" off={!p.networks.includes(n)} /><span>{NETS[n].label}</span><i className="pe2-net-ck">{MkIco.check}</i>
            </button>
          ))}
        </div>
        <div className="pe2-row">
          <span className="pe2-k">Folder</span>
          <MkFolderPick value={p.folder ?? null} folders={postFolders} onPick={(f) => set({ folder: f })} />
          {p.series != null && <span className="pe2-ser">Series · {p.series}</span>}
        </div>
        {p.networks.includes("linkedin") && (liAcct ? (
          <div className="pe2-li">
            <span className="pe2-k">Post on LinkedIn as</span>
            <div className="pe2-as" role="radiogroup" aria-label="Post as">
              {liPages.map((g) => (
                <button key={`${g.accountId}:${g.orgId}`} type="button" role="radio" aria-checked={liPage === g} className={`pe2-as-o ${liPage === g ? "is-on" : ""}`} onClick={() => setLiAs(g)}>
                  <LogoAv className="pe2-as-av is-org" pic={g.picture} name={g.name} /><span><b>{g.name}</b><em>Company page</em></span><i className="pe2-radio" />
                </button>
              ))}
              <button type="button" role="radio" aria-checked={!liPage} className={`pe2-as-o ${!liPage ? "is-on" : ""}`} onClick={() => setLiAs(null)}>
                <span className="pe2-as-av">{initials(liAcct.display_name || liAcct.email || "Y")}</span><span><b>{liAcct.display_name || liAcct.email}</b><em>Your profile</em></span><i className="pe2-radio" />
              </button>
              {!liPages.length && (
                <button type="button" className={`pe2-as-o is-add ${asHelp ? "is-on" : ""}`} onClick={() => setAsHelp((v) => !v)} aria-expanded={asHelp}>
                  <span className="pe2-as-av is-org">{MkIco.building}</span><span><b>Company page</b><em>Not connected yet</em></span>
                </button>
              )}
            </div>
            {!liPages.length && asHelp && <p className="pe-as-help">Connect the company page in Settings › Integrations › LinkedIn › Company pages and it shows up here. <button type="button" className="msc-link" onClick={x.connect}>Open Integrations {MkIco.arrow}</button></p>}
            <button type="button" className={`pe-auto pe2-auto ${autoLi ? "is-on" : ""}`} onClick={() => setAutoLi(!autoLi)} aria-pressed={autoLi}>
              <BrandMark k="linkedin" s={30} />
              <span><b>{autoLi ? "Goes out by itself on LinkedIn" : "You publish it on LinkedIn by hand"}</b><em>{liRes?.auto_at ? `Published ${fmtWhen(liRes.auto_at)}` : liRes?.auto_error ? `Didn't go out: ${liRes.auto_error}` : autoLi ? "At the day and time you pick" : "Switch on and it posts itself at the time you pick"}</em></span>
              <i className="pe-sw" />
            </button>
          </div>
        ) : <button type="button" className="pe-auto is-connect" onClick={x.connect}><BrandMark k="linkedin" s={30} /><span><b>Connect LinkedIn</b><em>…and posts go out by themselves</em></span>{MkIco.arrow}</button>)}
      </>
    );
    if (k === "text") return (
      <div className="pe2-text">
        <div className="pe-tabs">
          <button className={tab === "main" ? "is-on" : ""} onClick={() => setTab("main")}>Text for all</button>
          {p.networks.length > 1 && p.networks.map((n) => <button key={n} className={tab === n ? "is-on" : ""} onClick={() => { setTab(n); setPv(n); }}><NetBadge n={n} size="sm" />{NETS[n].label}{p.variants?.[n]?.text?.trim() ? <i className="mkh-dot" title="Own text" /> : null}</button>)}
          <span className="mk-grow" />
          <div className="mst-pa">
            <button className={`mst-ai-btn ${pop === "ai" ? "is-on" : ""}`} onClick={() => setPop((v) => (v === "ai" ? null : "ai"))}>{MhIco.spark}<span>Write with AI</span></button>
            {pop === "ai" && (
              <MkPop className="mst-pop mst-pop-ai is-right" onClose={() => { if (!ai.busy) setPop(null); }}>
                <div className="mst-ai-h"><i>{MhIco.spark}</i><span><b>Write with AI</b><em>One post, adapted to each network you picked</em></span></div>
                <textarea autoFocus rows={3} value={ai.brief} onChange={(e) => setAi((a) => ({ ...a, brief: e.target.value }))} placeholder="What's the post about? Leave it empty to improve the text you wrote." />
                <div className="mst-ai-acts"><button className="mst-pop-go" disabled={ai.busy} onClick={() => void runAi().then(() => setPop(null))}>{ai.busy ? <><i className="mkh-spin" />Writing…</> : <>{MhIco.spark}{p.body.trim() && !ai.brief.trim() ? "Improve it" : "Write it"}</>}</button></div>
              </MkPop>
            )}
          </div>
        </div>
        <MentionArea value={curText} onChange={setText} mentions={p.mentions ?? []} onMentions={(m) => set({ mentions: m })} allText={allText}
          enabled={p.networks.includes("linkedin") && (tab === "main" || tab === "linkedin")}
          placeholder={tab === "main" ? `What do you want to say?${p.networks.includes("linkedin") ? " Type @ to tag a company or a colleague." : ""}` : `Own text for ${NETS[tab].label} — leave empty to use the text for all.`} />
        <div className="pe-text-f">
          {over.length > 0 ? <span className="pe-warn">Too long for {over.map((n) => NETS[n].label).join(", ")} — give it its own shorter text.</span>
            : tab !== "main" && p.variants?.[tab]?.text ? <button className="msc-link" onClick={() => setText("")}>Use the text for all</button> : null}
          <span className="mk-grow" />
          <em className={(tab === "main" ? p.body : postText(p, tab)).length > strict ? "is-over" : ""}>{(tab === "main" ? p.body : postText(p, tab as Net)).length.toLocaleString("es-ES")} / {strict.toLocaleString("es-ES")}</em>
        </div>
      </div>
    );
    if (k === "media") return (
      <>
        <div className={`pe2-drop ${drag ? "is-drag" : ""} ${p.media.length ? "has-files" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); void addFile(e.dataTransfer.files?.[0]); }}>
          {p.media.map((m, i) => (
            <span key={m.url + i} className="pe2-thumb">{m.kind === "video" ? <video src={m.url} muted /> : <img src={m.url} alt={m.alt ?? ""} />}<button onClick={() => set({ media: p.media.filter((_, j) => j !== i) })} aria-label="Remove">{MhIco.x}</button></span>
          ))}
          <button type="button" className="pe2-up" onClick={() => fileRef.current?.click()} disabled={busy === "upload"}>
            {busy === "upload" ? <i className="mkh-spin" /> : <i className="pe2-up-i">{MhIco.image}</i>}
            <span><b>{p.media.length ? "Add another" : "Drop a picture or a video"}</b><em>{p.media.length ? "or drop it here" : "or click to choose one"}</em></span>
          </button>
          <input ref={fileRef} type="file" accept="image/*,video/*" hidden onChange={(e) => void addFile(e.target.files?.[0])} />
        </div>
        <div className="pe-links">
          <label className="pe-in">{MhIco.image}<input value={mediaUrl} onChange={(e) => setMediaUrl(e.target.value)} placeholder="…or paste a picture link"
            onKeyDown={(e) => { if (e.key === "Enter" && /^https?:\/\//.test(mediaUrl)) { set({ media: [...p.media, { url: mediaUrl, kind: "image" }] }); setMediaUrl(""); } }} />
            {/^https?:\/\//.test(mediaUrl) && <button onClick={() => { set({ media: [...p.media, { url: mediaUrl, kind: "image" }] }); setMediaUrl(""); }}>Add</button>}</label>
          <label className={`pe-in ${lp.state === "err" ? "is-err" : ""}`} title={lp.state === "err" ? lp.error : p.link_preview?.title ?? undefined}>{MhIco.link}<input value={p.link_url ?? ""} onChange={(e) => set({ link_url: e.target.value || null })} placeholder="Link to share (optional)" />
            {lp.state === "busy" ? <i className="mkh-spin pe-in-st" /> : p.link_preview ? <span className="pe-in-ok" title={p.link_preview.title ?? "Preview ready"}>{p.link_preview.image ? <img src={p.link_preview.image} alt="" /> : MhIco.link}</span> : lp.state === "err" ? <em className="pe-in-err">No preview</em> : null}</label>
        </div>
        {needsImg && <span className="pe-warn">Instagram, TikTok and YouTube need a picture or a video.</span>}
      </>
    );
    if (k === "when") return (
      <div className="pe2-when">
        <PostCal value={when.d} onPick={(d) => setWhen((v) => ({ ...v, d }))} posts={others} big self={{ name: p.title?.trim() || "This post", time: when.t }} />
        <div className="pe2-when-r">
          <span className="pe2-k">Quick picks</span>
          <div className="pe2-quick">
            <button type="button" onClick={() => quick(1, "09:00")}>Tomorrow · 9:00</button>
            <button type="button" onClick={nextMon}>Next Monday · 9:00</button>
            <button type="button" onClick={() => quick(7, when.t)}>In a week</button>
          </div>
          <span className="pe2-k">Time</span>
          <div className="pe-time"><TimePicker value={when.t} onChange={(t) => setWhen((v) => ({ ...v, t }))} step={15} ariaLabel="Time" /></div>
          <span className="pe2-k">Series <i>optional</i></span>
          <input className="mst-in pe-series" value={p.series ?? ""} onChange={(e) => set({ series: e.target.value || null })} placeholder="e.g. Q4 launch" />
          {when.d && <button className="msc-link pe2-nodate" onClick={() => { setWhen({ d: "", t: "09:00" }); set({ scheduled_at: null }); }}>Clear the date</button>}
        </div>
      </div>
    );
    return (
      <div className="pe2-res">
        {p.networks.map((n) => (
          <div key={n} className="mkh-res-row">
            <NetBadge n={n} />
            <input className="mk-input is-url" value={p.results?.[n]?.url ?? ""} onChange={(e) => res(n, "url", e.target.value)} placeholder="Post link" />
            {(["impressions", "likes", "comments", "shares", "clicks"] as const).map((k2) => (
              <label key={k2}><em>{k2}</em><NumInput type="number" min={0} value={p.results?.[n]?.[k2] ?? ""} onChange={(e) => res(n, k2, e.target.value)} /></label>
            ))}
          </div>
        ))}
      </div>
    );
  };

  return createPortal(
    <div className="mkh-drawer-bg pe-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pe pe2" role="dialog" aria-modal="true" aria-label="Post">
        <header className="pe-head">
          <button className="mst-back" onClick={onClose} aria-label="Close" title="Close">{MhIco.x}</button>
          <span className="mst-kind">{MhIco.social}</span>
          <div className="mst-title">
            <em>{!p.id ? "New post" : isDue(p) ? "Ready to publish" : POST_STATUS[p.status]}{whenText && p.status !== "published" ? ` · ${whenText}` : ""}</em>
            <input value={p.title ?? ""} onChange={(e) => set({ title: e.target.value })} placeholder="Name this post — e.g. Webinar reminder (only your team sees it)" aria-label="Post name" title="The post's name — it shows in the calendar and the list" />
          </div>
          <div className="pe2-prog" aria-hidden="true">{STEPS.filter((q) => q.k !== "results").map((q) => <i key={q.k} className={`${q.ok ? "is-ok" : ""} ${step === q.k ? "is-on" : ""}`} />)}</div>
        </header>

        <div className="pe2-grid">
          <div className="pe2-steps">
            {STEPS.map((q, i) => {
              const open = step === q.k;
              const nx = nextOf(q.k);
              return (
                <section key={q.k} className={`pe2-step is-${q.k} ${open ? "is-open" : ""} ${q.ok ? "is-ok" : ""} ${q.warn ? "is-warn" : ""}`}>
                  <button type="button" className="pe2-step-h" onClick={() => setStep(open ? (nx ?? q.k) : q.k)} aria-expanded={open}>
                    <i className="pe2-num">{q.ok && !open ? MkIco.check : i + 1}</i>
                    <span className="pe2-step-t"><b>{q.t}</b>{!open && <small>{q.sum}</small>}</span>
                    {!open && <em className="pe2-edit">Edit</em>}
                  </button>
                  <div className="pe2-step-b"><div className="pe2-step-in">
                    {open && body(q.k)}
                    {open && nx && <div className="pe2-step-f"><button type="button" className="pe2-next" onClick={() => setStep(nx)}>Next: {STEPS.find((z) => z.k === nx)?.t}{MkIco.arrow}</button></div>}
                  </div></div>
                </section>
              );
            })}
          </div>

          <aside className="pe2-pv">
            <div className="pe2-pv-h">
              <span className="pe2-live"><i />Live preview</span>
              <span className="mk-grow" />
              <div className="pe2-seg" role="tablist" aria-label="Network">
                {p.networks.map((n) => <button key={n} type="button" role="tab" aria-selected={pv === n} className={pv === n ? "is-on" : ""} onClick={() => setPv(n)} title={NETS[n].label}><NetBadge n={n} size="sm" off={pv !== n} /><span>{NETS[n].label}</span></button>)}
              </div>
              <div className="pe2-seg is-dev" role="tablist" aria-label="Screen">
                <button type="button" role="tab" aria-selected={dev === "desk"} className={dev === "desk" ? "is-on" : ""} onClick={() => setDev("desk")} title="Computer" aria-label="Computer"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg></button>
                <button type="button" role="tab" aria-selected={dev === "phone"} className={dev === "phone" ? "is-on" : ""} onClick={() => setDev("phone")} title="Phone" aria-label="Phone"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></svg></button>
              </div>
            </div>
            <div className={`pe2-pv-b is-${dev}`}>
              {p.networks.length > 0 && <i className="pe2-ghost" aria-hidden="true"><b /><b /><b /></i>}
              {p.networks.length
                ? <SocialPreview n={pv} text={pvText} media={p.media} link={p.link_url} card={p.link_preview ?? null} mentions={p.mentions} name={pvName} pic={pv === "linkedin" && liPage ? liPage.picture : null} org={pv === "linkedin" ? !!liPage : true} full />
                : <p className="mkh-fine">Choose a network to see the preview.</p>}
              {p.networks.length > 0 && <i className="pe2-ghost is-after" aria-hidden="true"><b /><b /><b /></i>}
            </div>
            <div className="pe2-pv-f">
              <span>{MhIco.cal}{whenText || "No date yet"}</span>
              {asName && pv === "linkedin" && <span>{liPage ? MkIco.building : MkIco.people}{asName}</span>}
              {pv === "linkedin" && p.networks.includes("linkedin") && <span className={autoLi ? "is-auto" : ""}>{autoLi ? MkIco.check : MkIco.send}{autoLi ? "Goes out by itself" : "You publish it"}</span>}
            </div>
          </aside>
        </div>

        <footer className="pe-foot">
          {p.id && <MkConfirm label={<>{MhIco.trash}Delete</>} className="pe-del" ask="Delete this post?" yes="Delete" onYes={() => void del()} />}
          {err && <span className="mst-msg-t is-err">{err}</span>}
          <span className="mk-grow" />
          {(p.status === "idea" || p.status === "draft" || !p.id) && (
            <div className="pe-stat" title="Saved as"><Select size="sm" value={p.status === "idea" ? "idea" : "draft"} onChange={(v) => set({ status: v as PostStatus })}
              options={[{ value: "idea", label: "Save as idea" }, { value: "draft", label: "Save as draft" }]} /></div>
          )}
          <button className="mst-prev" disabled={!!busy} onClick={() => void save(p.status === "scheduled" ? (when.d ? "scheduled" : "draft") : p.status).then((id) => { if (id) onClose(); })}>{MhIco.save}{busy && busy !== "scheduled" && busy !== "upload" ? "Saving…" : "Save"}</button>
          {p.status !== "published" && <button className="mst-prev" disabled={!!busy} onClick={() => void save().then((id) => { if (id) { onClose(); x.publish({ ...p, id }); } })}>{MkIco.send}Publish now</button>}
          {p.status !== "published" && <button className="mst-next" disabled={!!busy} onClick={() => { if (!when.d) { setStep("when"); setErr("Pick the day it goes out."); return; } void save("scheduled").then((id) => { if (id) onClose(); }); }}>{MhIco.cal}{autoLi ? "Schedule · goes out by itself" : "Schedule"}</button>}
          {p.status === "published" && <button className="mst-next" disabled={!!busy} onClick={() => void save("published").then((id) => { if (id) onClose(); })}>{MkIco.check}Save results</button>}
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** A month to pick the post's day: each day shows the posts already planned (dots) and lists them on hover. */
function PostCal({ value, onPick, posts, big = false, self = null }: { value: string; onPick: (d: string) => void; posts: MkPost[]; big?: boolean; self?: { name: string; time: string } | null }) {
  const [m, setM] = useState(() => { const d = value ? new Date(`${value}T00:00:00`) : new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const start = new Date(m); start.setDate(1 - ((m.getDay() + 6) % 7));
  const cells = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  const by = new Map<string, MkPost[]>();
  posts.forEach((p) => { const k = dayKey(new Date(postWhen(p)!)); const a = by.get(k) ?? []; a.push(p); by.set(k, a); });
  by.forEach((a) => a.sort((x0, y0) => new Date(postWhen(x0)!).getTime() - new Date(postWhen(y0)!).getTime()));
  const today = dayKey(new Date());
  const rows = cells[35].getMonth() !== m.getMonth() ? 5 : 6;
  return (
    <div className={`pc ${big ? "is-big" : ""}`}>
      <div className="pc-h">
        <button onClick={() => setM(new Date(m.getFullYear(), m.getMonth() - 1, 1))} aria-label="Previous month">‹</button>
        <b>{m.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</b>
        <button onClick={() => setM(new Date(m.getFullYear(), m.getMonth() + 1, 1))} aria-label="Next month">›</button>
      </div>
      <div className="pc-wd">{["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i}>{d}</span>)}</div>
      <div className="pc-g">
        {cells.slice(0, rows * 7).map((d, i) => {
          const k = dayKey(d), ps = by.get(k) ?? [], out = d.getMonth() !== m.getMonth();
          return (
            <button key={k} className={`pc-d ${out ? "is-out" : ""} ${k === value ? "is-on" : ""} ${k === today ? "is-today" : ""} ${k < today ? "is-past" : ""} ${ps.length ? "has-posts" : ""} ${i % 7 >= 5 ? "pc-edge" : ""}`}
              onClick={() => onPick(k)} aria-label={`${d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}${ps.length ? ` — ${ps.length} planned` : ""}`}>
              <span>{d.getDate()}</span>
              {ps.length > 0 && !big && <i className="pc-dots">{ps.slice(0, 3).map((p) => <i key={p.id} style={{ background: NETS[p.networks[0] ?? "linkedin"].color }} />)}</i>}
              {big && (ps.length > 0 || (self && k === value)) && (
                <span className="pc-evs">
                  {self && k === value && <span className="pc-ev is-self"><em>{self.time}</em><span>{self.name}</span></span>}
                  {ps.slice(0, self && k === value ? 1 : 2).map((p) => <span key={p.id} className="pc-ev" style={{ ["--c" as string]: NETS[p.networks[0] ?? "linkedin"].color } as CSSProperties}><em>{hhmm(postWhen(p))}</em><span>{p.title || p.body.slice(0, 40) || "Untitled"}</span></span>)}
                  {ps.length > (self && k === value ? 1 : 2) && <small>+{ps.length - (self && k === value ? 1 : 2)} more</small>}
                </span>
              )}
              {ps.length > 0 && (
                <span className="pc-tip" role="tooltip">
                  <b>{ps.length === 1 ? "1 post planned" : `${ps.length} posts planned`}</b>
                  {ps.slice(0, 5).map((p) => (
                    <span key={p.id} className="pc-tip-r"><em>{hhmm(postWhen(p))}</em>{p.networks.map((n) => NETS[n].label).join(", ")}<small>{p.title || p.body.slice(0, 40) || "Untitled"}</small></span>
                  ))}
                  {ps.length > 5 && <small>+{ps.length - 5} more</small>}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A page's logo, its initials until (or unless) a real picture loads — a favicon service's tiny placeholder doesn't count. */
function LogoAv({ pic, name, className = "", as = "span" }: { pic?: string | null; name: string; className?: string; as?: "span" | "i" }) {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => { setOk(null); }, [pic]);
  const El = as;
  return (
    <El className={`${className} ${pic && ok ? "has-img" : ""}`}>
      {(!pic || !ok) && initials(name)}
      {pic && ok !== false && <img src={pic} alt="" style={ok ? undefined : { position: "absolute", opacity: 0, width: 1, height: 1 }} referrerPolicy="no-referrer"
        onLoad={(e) => setOk(e.currentTarget.naturalWidth >= 32)} onError={() => setOk(false)} />}
    </El>
  );
}
/** Company pages from LinkedIn often come without a picture: take the company's own logo, from its website in Companies
 *  (matched by the LinkedIn link, else by the name). */
async function withPageLogos(c: MyConnections): Promise<MyConnections> {
  const pages = c.liPages ?? [];
  if (!pages.some((g) => !g.picture)) return c;
  const { data } = await supabase.from("companies").select("name, website, linkedin").not("website", "is", null)
    .or(pages.flatMap((g) => [`name.ilike."${g.name.replace(/"/g, "")}"`, ...(g.vanity ? [`linkedin.ilike."*/company/${g.vanity.replace(/"/g, "")}*"`] : [])]).join(",")).limit(50);
  const cos = (data ?? []) as { name: string; website: string | null; linkedin: string | null }[];
  const lc = (v: string | null | undefined) => String(v ?? "").trim().toLowerCase();
  return { ...c, liPages: pages.map((g) => {
    if (g.picture) return g;
    const co = cos.find((k) => g.vanity && new RegExp(`/company/${g.vanity.replace(/[^\w-]/g, "")}/?$`, "i").test(String(k.linkedin ?? "").split("?")[0])) ?? cos.find((k) => lc(k.name) === lc(g.name));
    return { ...g, picture: co?.website ? logoCandidates(co.website)[0] ?? null : null };
  }) };
}
const SPV_I = {
  like: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 11v9H4v-9zM7 11l4-7a2 2 0 0 1 3 2l-1 4h5.5a2 2 0 0 1 2 2.4l-1.3 6A2 2 0 0 1 17.2 20H7" /></svg>,
  comment: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5h16v11H9l-5 4z" /></svg>,
  repost: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3l3 3-3 3M20 6H8a4 4 0 0 0-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 0 0 4-4v-1" /></svg>,
  send: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 3L10 14M21 3l-7 18-4-7-7-4z" /></svg>,
  heart: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /></svg>,
  views: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M5 20V12M10 20V6M15 20v-9M20 20V9" /></svg>,
  save: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h12v18l-6-4-6 4z" /></svg>,
  globe: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18" /></svg>,
  dots: <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>,
};
/** How the post looks on each network (a close sketch of the feed — the network's own chrome, not its brand art). */
function SocialPreview({ n, text, media, link, name, card, mentions, pic = null, org = false, full = false }: { n: Net; text: string; media: MkPost["media"]; link: string | null; name: string; card?: LinkPreview | null; mentions?: PostMention[]; pic?: string | null; org?: boolean; full?: boolean }) {
  const [more, setMore] = useState(full);
  const cut = n === "linkedin" ? 210 : n === "instagram" ? 125 : n === "facebook" ? 480 : 99999;
  const shown = more || text.length <= cut ? text : `${text.slice(0, cut).trimEnd()}…`;
  const img = media[0];
  const handle = `@${(name || "you").toLowerCase().replace(/[^a-z0-9]+/g, "")}`;
  const body = (
    <p className="mkh-spv-text">{n === "linkedin" ? <PostRich text={shown} mentions={mentions} /> : shown}{!more && text.length > cut && <button onClick={() => setMore(true)}>{n === "instagram" ? "more" : "…see more"}</button>}</p>
  );
  const sub = n === "linkedin" ? (org ? "Company page · Now" : "Now") : n === "facebook" ? "Just now" : n === "x" || n === "threads" ? handle : n === "instagram" ? "" : "Now";
  const acts: [React.ReactNode, string][] = n === "linkedin" ? [[SPV_I.like, "Like"], [SPV_I.comment, "Comment"], [SPV_I.repost, "Repost"], [SPV_I.send, "Send"]]
    : n === "facebook" ? [[SPV_I.like, "Like"], [SPV_I.comment, "Comment"], [SPV_I.send, "Share"]]
    : [[SPV_I.comment, ""], [SPV_I.repost, ""], [SPV_I.heart, ""], [SPV_I.views, ""]];
  return (
    <div className={`mkh-spv is-${n}`} style={{ ["--n" as string]: NETS[n].color } as CSSProperties}>
      <div className="mkh-spv-top">
        <LogoAv className={`mkh-spv-av ${org ? "is-org" : ""}`} pic={pic} name={name || "Y"} />
        <span className="mkh-spv-id"><b>{name || "Your page"}{n === "x" && <i className="mkh-spv-h"> {handle}</i>}</b><em>{sub}{(n === "linkedin" || n === "facebook") && <i className="mkh-spv-globe">{SPV_I.globe}</i>}</em></span>
        {n === "linkedin" && org ? <span className="mkh-spv-follow">+ Follow</span> : <i className="mkh-spv-dots">{SPV_I.dots}</i>}
      </div>
      {n === "instagram" || n === "tiktok" ? (
        <>
          <div className={`mkh-spv-media is-square ${img ? "" : "is-empty"}`}>{img ? (img.kind === "video" ? <video src={img.url} muted /> : <img src={img.url} alt="" />) : <span>{MhIco.image}Picture needed</span>}</div>
          <div className="mkh-spv-ig"><span>{SPV_I.heart}{SPV_I.comment}{SPV_I.send}</span>{SPV_I.save}</div>
          <p className="mkh-spv-text"><b>{(name || "you").toLowerCase().replace(/\s+/g, "")}</b> {shown.replace(/\n/g, " ")}{!more && text.length > cut && <button onClick={() => setMore(true)}>more</button>}</p>
        </>
      ) : (
        <>
          {body}
          {img && <div className="mkh-spv-media">{img.kind === "video" ? <video src={img.url} muted /> : <img src={img.url} alt="" />}</div>}
          {!img && link && (card?.image || card?.title ? (
            <div className={`mkh-spv-card ${card.image ? "" : "is-noimg"}`}>
              {card.image && <img src={card.image} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />}
              <span><b>{card.title || link.replace(/^https?:\/\//, "")}</b><em>{card.site || link.replace(/^https?:\/\/(www\.)?/, "").split("/")[0]}</em></span>
            </div>
          ) : <div className="mkh-spv-link"><span>{link.replace(/^https?:\/\/(www\.)?/, "").split("/")[0]}</span><b>{link.replace(/^https?:\/\//, "")}</b></div>)}
          {(n === "linkedin" || n === "facebook") && <div className="mkh-spv-react"><span className="mkh-spv-emo"><i>👍</i><i>👏</i><i>❤️</i></span>Be the first to react</div>}
          <div className={`mkh-spv-bar is-${n}`}>{acts.map(([ic, l], k) => <span key={k}>{ic}{l && <b>{l}</b>}</span>)}</div>
        </>
      )}
      <span className="mkh-spv-count">{text.length.toLocaleString("es-ES")} / {NETS[n].limit.toLocaleString("es-ES")} characters</span>
    </div>
  );
}

function PublishDialog({ x, p, onClose }: { x: HubCtx; p: MkPost; onClose: () => void }) {
  const [urls, setUrls] = useState<Record<string, string>>(() => Object.fromEntries(p.networks.map((n) => [n, p.results?.[n]?.url ?? ""])));
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** LinkedIn connected (Settings › Integrations): it publishes from here, no copying */
  const liLive = x.conn.linkedin.length > 0;
  const [li, setLi] = useState<{ busy: boolean; err: string | null; url: string | null }>(() => ({ busy: false, err: null, url: p.results?.linkedin?.auto_at ? p.results.linkedin.url ?? null : null }));
  const liNow = async () => {
    setLi({ busy: true, err: null, url: null });
    // as a company page: it goes out with that page's sign-in
    const pg = liAsOf(p, x.conn.liPages ?? []);
    if (pg && (p.auto_accounts?.linkedin !== pg.accountId || p.auto_accounts?.linkedin_as !== pg.orgId)) await supabase.from("marketing_posts").update({ auto_accounts: { ...(p.auto_accounts ?? {}), linkedin: pg.accountId, linkedin_as: pg.orgId } }).eq("id", p.id);
    const r = await publishPostNow(p.id);
    if (!r.ok) { setLi({ busy: false, err: r.error ?? "Couldn't publish.", url: null }); return; }
    setLi({ busy: false, err: null, url: r.url ?? null });
    setDone((d) => ({ ...d, linkedin: true })); setUrls((u) => ({ ...u, linkedin: r.url ?? u.linkedin ?? "" }));
    await x.reload();
    if (p.networks.every((n) => n === "linkedin")) { x.toast("Published on LinkedIn"); onClose(); }
  };
  const go = async (n: Net) => {
    const text = postText(p, n) + (p.link_url && !postText(p, n).includes(p.link_url) && n !== "facebook" ? `\n\n${p.link_url}` : "");
    try { await navigator.clipboard?.writeText(text); setCopied(n); } catch { /* clipboard blocked */ }
    const u = NETS[n].share ? NETS[n].share!(text, p.link_url ?? "") : NETS[n].home;
    window.open(u, "_blank", "noopener");
    setDone((d) => ({ ...d, [n]: true }));
  };
  const finish = async () => {
    setBusy(true);
    const results = { ...p.results };
    p.networks.forEach((n) => { results[n] = { ...(results[n] ?? {}), url: urls[n] || results[n]?.url }; });
    const r = await savePostRow({ status: "published", published_at: new Date().toISOString(), results }, p.id);
    setBusy(false);
    if (r.error) { x.toast(r.error); return; }
    await x.reload(); x.toast("Marked as published"); onClose();
  };
  return (
    <MhModal title="Publish" sub={liLive && p.networks.every((n) => n === "linkedin") ? <>LinkedIn publishes it straight away from here.</> : <>{liLive && p.networks.includes("linkedin") ? "LinkedIn goes out from here. " : ""}For the other networks the text is copied and the network opens with it — paste, add the picture if any and post. Then mark it as published.</>} onClose={onClose}
      foot={<><span className="mk-grow" /><button className="mk-btn" onClick={onClose}>Later</button><button className="mk-btn is-primary" disabled={busy} onClick={() => void finish()}>{MkIco.check}Mark as published</button></>}>
      <div className="mkh-pub">
        {p.networks.map((n) => n === "linkedin" && liLive ? (
          <div key={n} className={`mkh-pub-row is-live ${li.url ? "is-done" : ""}`}>
            <NetBadge n={n} size="lg" />
            <span className="mkh-pub-t"><b>LinkedIn</b><em>{li.url ? "Published" : li.err ? li.err : `Goes out now on ${x.conn.linkedin[0].display_name || "your profile"}`}</em></span>
            {li.url
              ? <a className="mk-btn is-sm" href={li.url} target="_blank" rel="noreferrer">{MhIco.ext}See the post</a>
              : <button className="mk-btn is-sm is-primary" disabled={li.busy} onClick={() => void liNow()}>{li.busy ? <><i className="mkh-spin" />Publishing…</> : <>{MkIco.send}Publish on LinkedIn</>}</button>}
          </div>
        ) : (
          <div key={n} className={`mkh-pub-row ${done[n] ? "is-done" : ""}`}>
            <NetBadge n={n} size="lg" />
            <span className="mkh-pub-t"><b>{NETS[n].label}</b><em>{postText(p, n).length} characters{p.media.length ? ` · ${p.media.length} picture${p.media.length > 1 ? "s" : ""} to add` : ""}{copied === n ? " · text copied" : ""}</em></span>
            <button className="mk-btn is-sm" onClick={() => void go(n)}>{MhIco.ext}{done[n] ? "Open again" : `Copy & open ${NETS[n].label}`}</button>
            <input className="mk-input" value={urls[n] ?? ""} onChange={(e) => setUrls((u) => ({ ...u, [n]: e.target.value }))} placeholder="Paste the post link (optional)" />
          </div>
        ))}
        {p.media.length > 0 && <div className="mkh-pub-media">{p.media.map((m, i) => <a key={i} href={m.url} target="_blank" rel="noreferrer" download><img src={m.url} alt="" /></a>)}<em>Open a picture to save it, then add it to the post.</em></div>}
      </div>
    </MhModal>
  );
}

function AiSeries({ x, brief: brief0, onClose }: { x: HubCtx; brief?: string; onClose: () => void }) {
  const mon = (() => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return d; })();
  const plus = (d: Date, n: number) => { const y = new Date(d); y.setDate(y.getDate() + n); return y; };
  const [brief, setBrief] = useState(brief0 ?? "");
  const [nets, setNets] = useState<Net[]>(["linkedin"]);
  const [count, setCount] = useState(6);
  const [from, setFrom] = useState(dayKey(mon));
  const [to, setTo] = useState(dayKey(plus(mon, 27)));
  const [tone, setTone] = useState("professional, human, insightful");
  const [lang, setLang] = useState("es");
  const [link, setLink] = useState("");
  const [series, setSeries] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  type G = { title: string; body: string; variants: Record<string, string>; hashtags?: string[]; date: string; time: string; image_idea?: string; keep: boolean };
  const [out, setOut] = useState<G[] | null>(null);
  const [schedule, setSchedule] = useState(true);
  const run = async () => {
    if (!brief.trim()) { setErr("Write what the posts should talk about."); return; }
    setBusy(true); setErr("");
    const r = await aiWrite<{ posts: Omit<G, "keep">[] }>({ kind: "posts", brief, networks: nets, count, from, to, tone, lang, link, company: x.me.company });
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    const got = (r.data.posts ?? []).filter((g) => g && typeof g.body === "string");
    if (!got.length) { setErr("The AI gave no posts — try a more specific brief."); return; }
    setOut(got.map((g) => ({ ...g, variants: g.variants ?? {}, keep: true })));
  };
  const add = async () => {
    if (!out) return;
    setBusy(true);
    const rows = out.filter((g) => g.keep).map((g) => {
      const variants: MkPost["variants"] = {};
      nets.forEach((n) => { if (g.variants?.[n]) variants[n] = { text: g.variants[n] }; });
      const okDate = /^\d{4}-\d{2}-\d{2}$/.test(g.date);
      return { title: g.title, body: g.body + (g.hashtags?.length && !/#\w/.test(g.body) ? `\n\n${g.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ")}` : ""), variants, networks: nets, media: [], link_url: link || null,
        status: schedule && okDate ? "scheduled" : "draft", scheduled_at: okDate ? atISO(g.date, /^\d{2}:\d{2}$/.test(g.time) ? g.time : "09:00") : null,
        series: series.trim() || null, ai_brief: [brief, g.image_idea ? `Picture: ${g.image_idea}` : ""].filter(Boolean).join("\n"), source: "ai",
        // with LinkedIn connected they go out by themselves, as in the composer
        ...(nets.includes("linkedin") && liAutoFor(x.conn) ? { auto_accounts: liAutoFor(x.conn)! } : {}) };
    });
    const { error } = await supabase.from("marketing_posts").insert(rows);
    setBusy(false);
    if (error) { setErr(MK_MISSING.test(error.message) ? "Run 64_marketing_hub.sql in Supabase to save posts." : error.message); return; }
    await x.reload(); x.toast(`${rows.length} post${rows.length === 1 ? "" : "s"} added`); x.go("social"); onClose();
  };
  const kept = out?.filter((g) => g.keep).length ?? 0;
  return (
    <MhModal wide title={<>{MhIco.spark}Plan posts with AI</>} sub="One brief, a series of posts adapted to each network and spread over the dates you choose. You review them before anything is saved." onClose={onClose}
      foot={out ? <><button className="mk-btn" onClick={() => setOut(null)}>{MkIco.back}Change the brief</button><span className="mk-grow" /><label className="cx-switch"><input type="checkbox" checked={schedule} onChange={(e) => setSchedule(e.target.checked)} /><i />Schedule them on their dates</label><button className="mk-btn is-primary" disabled={busy || !kept} onClick={() => void add()}>Add {kept} post{kept === 1 ? "" : "s"}</button></>
        : <><span className="mk-grow" />{err && <span className="mk-msg is-err">{err}</span>}<button className="mk-btn is-primary" disabled={busy || !nets.length} onClick={() => void run()}>{busy ? <><i className="mkh-spin" />Writing {count} posts…</> : <>{MhIco.spark}Write {count} posts</>}</button></>}>
      {!out ? (
        <div className="mkh-aiform">
          <label className="mkh-fld is-wide"><span>What should they talk about?</span><textarea rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="e.g. Our month-end close service: why finance teams lose days on Excel, a customer-agnostic tip per week, and an invitation to our webinar on 20 November." /></label>
          <div className="mkh-fld is-wide"><span>Networks</span><div className="mkh-netrow">{NET_KEYS.map((n) => <button key={n} className={`mkh-netbtn ${nets.includes(n) ? "is-on" : ""}`} style={{ ["--n" as string]: NETS[n].color } as CSSProperties} onClick={() => setNets((v) => (v.includes(n) ? v.filter((y) => y !== n) : [...v, n]))}><NetBadge n={n} size="sm" off={!nets.includes(n)} />{NETS[n].label}</button>)}</div></div>
          <label className="mkh-fld"><span>How many</span><div className="mkh-range"><input type="range" min={1} max={20} value={count} onChange={(e) => setCount(Number(e.target.value))} /><b>{count}</b></div></label>
          <div className="mkh-fld"><span>Between</span><div className="mkh-two"><DatePicker value={from} onChange={setFrom} /><em>and</em><DatePicker value={to} onChange={setTo} /></div></div>
          <div className="mkh-fld"><span>Tone</span><Select value={tone} onChange={setTone} options={[{ value: "professional, human, insightful", label: "Professional & human" }, ...AI_TONES]} /></div>
          <div className="mkh-fld"><span>Language</span><Select value={lang} onChange={setLang} options={AI_LANGS} /></div>
          <label className="mkh-fld"><span>Link to promote</span><input className="mk-input" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://… (optional)" /></label>
          <label className="mkh-fld"><span>Series name</span><input className="mk-input" value={series} onChange={(e) => setSeries(e.target.value)} placeholder="e.g. Close faster — Q4" /></label>
        </div>
      ) : (
        <div className="mkh-aiout">
          {err && <span className="mk-msg is-err">{err}</span>}
          {out.map((g, i) => (
            <div key={i} className={`mkh-gen ${g.keep ? "" : "is-off"}`}>
              <label className="mkh-gen-keep"><input type="checkbox" checked={g.keep} onChange={(e) => setOut((o) => o!.map((y, j) => (j === i ? { ...y, keep: e.target.checked } : y)))} /></label>
              <div className="mkh-gen-when"><b>{/^\d{4}-\d{2}-\d{2}$/.test(g.date) ? new Date(`${g.date}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "No date"}</b><em>{g.time}</em></div>
              <div className="mkh-gen-txt">
                <input className="mkh-gen-title" value={g.title} onChange={(e) => setOut((o) => o!.map((y, j) => (j === i ? { ...y, title: e.target.value } : y)))} />
                <textarea rows={4} value={g.body} onChange={(e) => setOut((o) => o!.map((y, j) => (j === i ? { ...y, body: e.target.value } : y)))} />
                <span className="mkh-gen-meta">{nets.map((n) => <span key={n} title={g.variants?.[n] ?? ""}><NetBadge n={n} size="sm" />{(g.variants?.[n] ?? g.body).length} ch.</span>)}{g.image_idea && <em>{MhIco.image}{g.image_idea}</em>}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </MhModal>
  );
}

function ImportPosts({ x, onClose }: { x: HubCtx; onClose: () => void }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [asSched, setAsSched] = useState(true);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const grid = useMemo(() => (text.trim() ? parseCsv(text) : []), [text]);
  const head = (grid[0] ?? []).map((h) => norm(h));
  const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const ci = { date: col("date", "fecha", "day", "dia"), time: col("time", "hora"), nets: col("network", "red", "channel", "canal", "platform"), text: col("text", "texto", "body", "copy", "post", "contenido"), title: col("title", "titulo", "name", "nombre"), img: col("image", "imagen", "media", "picture", "foto"), link: col("link", "url", "enlace"), series: col("series", "serie", "campaign", "campana") };
  const netOf = (s: string): Net[] => s.split(/[,;/|+]+/).map((y) => norm(y)).map((y) => (y.startsWith("link") || y === "li" || y === "in" ? "linkedin" : y.startsWith("insta") || y === "ig" ? "instagram" : y.startsWith("face") || y === "fb" ? "facebook" : y === "x" || y.startsWith("twit") ? "x" : y.startsWith("tik") ? "tiktok" : y.startsWith("thread") ? "threads" : y.startsWith("you") || y === "yt" ? "youtube" : null)).filter(Boolean) as Net[];
  const toDate = (s: string) => { const t = s.trim(); let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`; m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/); if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; return ""; };
  const rows = grid.slice(1).map((r, i) => {
    const g = (k: keyof typeof ci) => (ci[k] >= 0 ? String(r[ci[k]] ?? "").trim() : "");
    const date = toDate(g("date")); const time = /^\d{1,2}:\d{2}/.test(g("time")) ? g("time").slice(0, 5).padStart(5, "0") : "09:00";
    const nets = ci.nets >= 0 ? netOf(g("nets")) : (["linkedin"] as Net[]);
    const problems = [!g("text") && "no text", !nets.length && "no network", g("date") && !date && "date not understood"].filter(Boolean) as string[];
    return { i, date, time, nets, text: g("text"), title: g("title"), img: g("img"), link: g("link"), series: g("series"), problems };
  });
  const good = rows.filter((r) => !r.problems.length);
  const doImport = async () => {
    setBusy(true); setErr("");
    const payload = good.map((r) => ({ title: r.title || null, body: r.text, variants: {}, networks: r.nets, media: /^https?:\/\//.test(r.img) ? [{ url: r.img, kind: "image" }] : [], link_url: r.link || null,
      status: asSched && r.date ? "scheduled" : "draft", scheduled_at: r.date ? atISO(r.date, r.time) : null, series: r.series || null, source: "import",
      ...(r.nets.includes("linkedin") && liAutoFor(x.conn) ? { auto_accounts: liAutoFor(x.conn)! } : {}) }));
    for (let i = 0; i < payload.length; i += 200) {
      const { error } = await supabase.from("marketing_posts").insert(payload.slice(i, i + 200));
      if (error) { setBusy(false); setErr(MK_MISSING.test(error.message) ? "Run 64_marketing_hub.sql in Supabase to save posts." : error.message); return; }
    }
    setBusy(false); await x.reload(); x.toast(`${payload.length} posts imported`); x.go("social"); onClose();
  };
  const sample = "date,time,networks,title,text,image,link\n2026-11-03,09:00,linkedin+x,Close faster,\"Month-end in 3 days instead of 8: what changes…\",,https://example.com\n2026-11-05,13:00,instagram,Behind the scenes,\"A day with our consulting team ☕\",https://example.com/photo.jpg,";
  return (
    <MhModal wide title={<>{MhIco.upload}Import posts</>} sub="A spreadsheet saved as CSV: one row per post. Columns are found by name — date, time, networks, title, text, image, link, series." onClose={onClose}
      foot={<><button className="mk-btn" onClick={() => downloadBlob(new Blob([sample], { type: "text/csv" }), "posts-template.csv")}>{MkIco.dl}Template</button><span className="mk-grow" />{err && <span className="mk-msg is-err">{err}</span>}<label className="cx-switch"><input type="checkbox" checked={asSched} onChange={(e) => setAsSched(e.target.checked)} /><i />Schedule rows with a date</label><button className="mk-btn is-primary" disabled={busy || !good.length} onClick={() => void doImport()}>Import {good.length} post{good.length === 1 ? "" : "s"}</button></>}>
      {!grid.length ? (
        <div className="mkh-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) void f.text().then(setText); }}>
          <span className="mkh-drop-ico">{MhIco.upload}</span>
          <b>Drop a CSV here</b>
          <em>or</em>
          <button className="mk-btn" onClick={() => fileRef.current?.click()}>Choose a file</button>
          <input ref={fileRef} type="file" accept=".csv,text/csv,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(setText); }} />
          <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="…or paste the rows here" />
        </div>
      ) : (
        <div className="mkh-imp">
          <div className="mkh-imp-h"><b>{fmtN(rows.length)} rows</b><em>{good.length} ready{rows.length - good.length ? ` · ${rows.length - good.length} with problems (left out)` : ""}</em><span className="mk-grow" /><button className="mk-linkbtn" onClick={() => setText("")}>Use another file</button></div>
          {ci.text < 0 && <p className="mkh-warn">No “text” column found — name the column with the post text “text”.</p>}
          <div className="mkh-imp-rows">
            {rows.slice(0, 200).map((r) => (
              <div key={r.i} className={`mkh-imp-row ${r.problems.length ? "is-bad" : ""}`}>
                <span className="mkh-imp-when">{r.date ? new Date(`${r.date}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "No date"}<em>{r.date ? r.time : ""}</em></span>
                <span className="mkh-nets">{r.nets.map((n) => <NetBadge key={n} n={n} size="sm" />)}</span>
                <span className="mkh-imp-txt"><b>{r.title || r.text.split("\n")[0].slice(0, 60)}</b><em>{r.text.slice(0, 120)}</em></span>
                {r.problems.length ? <span className="mkh-tag is-fail">{r.problems.join(", ")}</span> : r.img ? <span className="mkh-tag">{MhIco.image}picture</span> : null}
              </div>
            ))}
          </div>
        </div>
      )}
    </MhModal>
  );
}

/* ═══════════════════════════ Calendar ═══════════════════════════ */
/** "New ▾" in the page's bar: a social post, a LinkedIn post or an e-mail campaign. */
function MkNewMenu({ x, at }: { x: HubCtx; at?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  const when = at ? atISO(at, "09:00") : null;
  const items: [React.ReactNode, string, string, () => void][] = [
    [<i className="mkn-ico is-post">{MhIco.social}</i>, "Social post", "Choose the networks: Instagram, X, Facebook…", () => x.openPost({ ...blankPost(when), networks: [] })],
    [<i className="mkn-ico is-li"><NetBadge n="linkedin" size="sm" /></i>, "LinkedIn post", x.conn.linkedin[0] ? "Goes out by itself on LinkedIn" : "Only on LinkedIn", () => x.openPost({ ...blankPost(when), networks: ["linkedin"] })],
    [<i className="mkn-ico is-mail">{MkIco.mail}</i>, "E-mail campaign", "Write it, pick a list, track who opens", () => x.openCampaign("new")],
    [<i className="mkn-ico is-mail">{MhIco.spark}</i>, "Automatic series", "Sends itself every week, month or on your dates — the AI writes it, with a form if you like", () => x.newSeries()],
  ];
  return (
    <div className="mkn" ref={ref}>
      <button type="button" className={`em-new mkn-btn ${open ? "is-open" : ""}`} onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} title="New post or e-mail">
        {MkIco.plus}<span>New</span>
        <svg className="mkn-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="mkn-menu" role="menu">
          {items.map(([ico, label, hint, go]) => (
            <button key={label} type="button" role="menuitem" className="mkn-item" onClick={() => { setOpen(false); go(); }}>
              {ico}<span><b>{label}</b><em>{hint}</em></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One planned post or e-mail as a card (the week and a day's pop-up). */
function MkcCard({ it, time, st, wide = false, ...rest }: {
  it: { key: string; label: string; kind: "email" | "post"; nets: Net[]; status: string; img?: string; sub?: string };
  time: string; st: string; wide?: boolean;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`mkc-card is-${it.kind} is-${it.status} ${it.img ? "has-img" : ""} ${wide ? "is-wide" : ""}`} title={it.label} {...rest}>
      {it.img && <span className="mkc-card-img"><img src={it.img} alt="" loading="lazy" onError={(e) => { (e.currentTarget.parentElement as HTMLElement).style.display = "none"; }} /></span>}
      <span className="mkc-card-top">
        <span className="mkc-card-ico">{it.kind === "email" ? <i className="mkc-card-mail">{MkIco.mail}</i> : <NetBadge n={it.nets[0] ?? "linkedin"} size="sm" />}</span>
        <em className="mkc-card-time">{time}</em>
        {it.nets.length > 1 && <span className="mkc-card-nets">{it.nets.slice(1).map((nn) => <NetBadge key={nn} n={nn} size="sm" />)}</span>}
        {wide && <small className={`mkc-st is-${it.status}`}><i />{st}</small>}
      </span>
      <b className="mkc-card-title">{it.label}</b>
      {it.sub && <span className="mkc-card-sub">{it.sub}</span>}
      {!wide && <small className={`mkc-st is-${it.status}`}><i />{st}</small>}
    </button>
  );
}

function CalendarTab({ x }: { x: HubCtx }) {
  const [view, setViewRaw] = useState<"month" | "week">(() => { try { return localStorage.getItem("mk-cal-view") === "week" ? "week" : "month"; } catch { return "month"; } });
  const setView = (v: "month" | "week") => { setViewRaw(v); try { localStorage.setItem("mk-cal-view", v); } catch { /* */ } };
  const [anchor, setAnchor] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); });
  const [show, setShow] = useState<{ email: boolean; nets: Set<Net> }>({ email: true, nets: new Set(NET_KEYS) });
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [hot, setHot] = useState<string | null>(null);
  const monday = (d: Date) => { const m = new Date(d.getFullYear(), d.getMonth(), d.getDate()); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; };
  const now = new Date();
  const month = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const start = view === "week" ? monday(anchor) : monday(month);
  const n = view === "week" ? 7 : 42;
  const all = Array.from({ length: n }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  const cells = view === "month" && all[35].getMonth() !== month.getMonth() ? all.slice(0, 35) : all;
  const rows = cells.length / 7;
  const todayK = dayKey(now);
  const isCurrent = view === "week" ? dayKey(monday(now)) === dayKey(start) : now.getFullYear() === month.getFullYear() && now.getMonth() === month.getMonth();
  const step = (dir: number) => setAnchor(view === "week" ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + dir * 7) : new Date(month.getFullYear(), month.getMonth() + dir, 1));
  const end = cells[cells.length - 1];
  const title = view === "month" ? month.toLocaleDateString("en-GB", { month: "long", year: "numeric" })
    : start.getMonth() === end.getMonth() ? `${start.getDate()} – ${end.getDate()} ${end.toLocaleDateString("en-GB", { month: "short", year: "numeric" })}`
    : `${start.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} – ${end.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`;
  type It = { key: string; t: number; label: string; kind: "email" | "post"; color: string; nets: Net[]; status: string; open: () => void; post?: MkPost; img?: string; sub?: string };
  const byDay = useMemo(() => {
    const m = new Map<string, It[]>();
    const push = (d: Date, it: It) => { const k = dayKey(d); const a = m.get(k) ?? []; a.push(it); m.set(k, a); };
    if (show.email) x.campaigns.forEach((c) => {
      const at = c.status === "scheduled" ? c.scheduled_at : c.started_at;
      const list = x.lists.find((l) => l.id === c.list_id);
      if (at) push(new Date(at), { key: c.id, t: new Date(at).getTime(), label: c.name, kind: "email", color: "#12b57f", nets: [], status: c.status, open: () => x.openCampaign(c.id), sub: list ? `To ${list.name}` : "E-mail" });
    });
    x.posts.forEach((p) => {
      const at = postWhen(p); if (!at || p.status === "cancelled" || !p.networks.some((n) => show.nets.has(n))) return;
      const img = p.media.find((md) => md.kind === "image")?.url ?? p.link_preview?.image ?? undefined;
      push(new Date(at), { key: p.id, t: new Date(at).getTime(), label: p.title || p.body.slice(0, 60) || "Post", kind: "post", color: NETS[p.networks[0] ?? "linkedin"].color, nets: p.networks, status: isDue(p) ? "due" : p.status, open: () => x.openPost(p), post: p, img, sub: (() => { const tx = postText(p, p.networks[0] ?? "linkedin").replace(/\s+/g, " ").trim(); return p.title && tx ? tx.slice(0, 120) : p.networks.map((nn) => NETS[nn].label).join(", "); })() });
    });
    m.forEach((a) => a.sort((p, q) => p.t - q.t));
    return m;
  }, [x.campaigns, x.posts, x.lists, show]); // eslint-disable-line react-hooks/exhaustive-deps
  // a day of the month opens into a pop-up with everything on it (it grows out of the cell)
  const [dayPop, setDayPop] = useState<{ k: string; from: DOMRect } | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const calRef = useRef<HTMLDivElement | null>(null);
  // how tall a day is right now: what a day shows is fitted to it, so no card is ever cut off at the bottom
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [cellH, setCellH] = useState(140);
  useLayoutEffect(() => {
    const el = gridRef.current; if (!el) return;
    const measure = () => { const c = el.querySelector(".mkc-cell") as HTMLElement | null; if (c) setCellH(c.getBoundingClientRect().height); };
    const ro = new ResizeObserver(measure); ro.observe(el); measure();
    return () => ro.disconnect();
  }, [view]);
  useEffect(() => { setDayPop(null); }, [view, anchor]);
  useEffect(() => {
    if (!dayPop) return;
    const down = (e: MouseEvent) => { if (popRef.current && !popRef.current.contains(e.target as Node)) setDayPop(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setDayPop(null); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [dayPop]);
  const [popPos, setPopPos] = useState<{ left: number; top: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const el = popRef.current, cal = calRef.current;
    if (!dayPop || !el || !cal) { setPopPos(null); return; }
    const box = cal.getBoundingClientRect(), f = dayPop.from;
    const width = Math.min(360, box.width - 24);
    const h = el.offsetHeight;
    let left = f.left - box.left + f.width / 2 - width / 2;
    left = Math.max(12, Math.min(left, box.width - width - 12));
    let top = f.top - box.top - 8;
    top = Math.max(12, Math.min(top, box.height - h - 12));
    setPopPos({ left, top, width });
    // grow out of the cell: start at the cell's box, end at the pop-up's
    const sx = f.width / width, sy = Math.min(1, f.height / Math.max(h, 1));
    const dx = f.left - box.left - left, dy = f.top - box.top - top;
    if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.4, borderRadius: "0px" }, { transform: "none", opacity: 1, borderRadius: "24px" }], { duration: 380, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    }
  }, [dayPop]); // eslint-disable-line react-hooks/exhaustive-deps
  const move = async (postId: string, k: string) => {
    const p = x.posts.find((y) => y.id === postId); if (!p) return;
    const t = p.scheduled_at ? hhmm(p.scheduled_at) : "09:00";
    const r = await savePostRow({ scheduled_at: atISO(k, t), status: p.status === "published" ? "published" : p.status === "idea" || p.status === "draft" ? p.status : "scheduled" }, p.id);
    if (r.error) x.toast(r.error); else { await x.reload(); x.toast(`Moved to ${new Date(`${k}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`); }
  };
  const used = NET_KEYS.filter((n) => x.posts.some((p) => p.networks.includes(n)));
  const unplanned = x.posts.filter((p) => !p.scheduled_at && (p.status === "draft" || p.status === "idea"));
  const inPeriod = view === "week" ? cells : cells.filter((d) => d.getMonth() === month.getMonth());
  const periodItems = inPeriod.reduce((s0, d) => s0 + (byDay.get(dayKey(d))?.length ?? 0), 0);
  // what's coming: the next planned posts and e-mails from now on
  const next = useMemo(() => {
    const t0 = Date.now(); const out: It[] = [];
    [...byDay.values()].forEach((a) => a.forEach((it) => { if (it.t >= t0 - 3600e3 && it.status !== "published" && it.status !== "sent") out.push(it); }));
    return out.sort((p, q) => p.t - q.t).slice(0, 8);
  }, [byDay]);
  const evTime = (t: number) => new Date(t).toTimeString().slice(0, 5);
  const STL: Record<string, string> = { due: "Ready now", scheduled: "Scheduled", draft: "Draft", idea: "Idea", published: "Published", failed: "Failed", sent: "Sent", sending: "Sending", paused: "Paused" };

  const tools = (
    <div className="em-tools mkc-tools">
      <div className="mkc-date">
        <button type="button" onClick={() => step(-1)} aria-label={view === "week" ? "Previous week" : "Previous month"}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg></button>
        <b>{title}</b>
        <button type="button" onClick={() => step(1)} aria-label={view === "week" ? "Next week" : "Next month"}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18l6-6-6-6" /></svg></button>
      </div>
      {!isCurrent && <button type="button" className="mkc-today" onClick={() => setAnchor(new Date(now.getFullYear(), now.getMonth(), now.getDate()))}>Today</button>}
      <MkSeg size="sm" value={view} onChange={setView} options={[{ value: "month", label: "Month" }, { value: "week", label: "Week" }]} />
      <MkNewMenu x={x} />
    </div>
  );

  const dropProps = (k: string) => ({
    onDragOver: (e: React.DragEvent) => { if (drag) { e.preventDefault(); setOver(k); } },
    onDragLeave: () => setOver((o) => (o === k ? null : o)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); const id = drag; setDrag(null); setOver(null); if (id) void move(id, k); },
  });
  const evProps = (it: It) => ({
    onClick: it.open, draggable: it.kind === "post",
    // the same post lights up in the calendar and in Up next
    onMouseEnter: () => setHot(it.key), onMouseLeave: () => setHot((h) => (h === it.key ? null : h)),
    "data-hot": hot === it.key ? "" : undefined,
    onDragStart: (e: React.DragEvent) => { setDrag(it.key); e.dataTransfer.effectAllowed = "move"; },
    onDragEnd: () => { setDrag(null); setOver(null); },
    style: { ["--n" as string]: it.color } as CSSProperties,
  });

  return (
    <div className="mkx-page mkc-page mkc2">
      {x.bar ? createPortal(tools, x.bar) : null}
      <div className="mkc2-body">
        <aside className="mkc2-side">
          <section className="msc3-box mkc2-box">
            <header><b>Up next</b><em>{next.length}</em></header>
            {next.length ? next.map((it) => {
              const d = new Date(it.t);
              return (
                <button key={it.key} type="button" className={`mkc2-nx is-${it.status}`} onClick={it.open} style={{ ["--n" as string]: it.color } as CSSProperties}
                  onMouseEnter={() => setHot(it.key)} onMouseLeave={() => setHot((h) => (h === it.key ? null : h))} data-hot={hot === it.key ? "" : undefined}>
                  <span className="mkc2-nx-d"><b>{d.getDate()}</b><em>{d.toLocaleDateString("en-GB", { month: "short" })}</em></span>
                  <span className="mkc2-nx-t"><b>{it.label}</b>{it.post && postText(it.post, it.post.networks[0] ?? "linkedin").trim() && <small>{postText(it.post, it.post.networks[0] ?? "linkedin").replace(/\s+/g, " ").slice(0, 90)}</small>}<em>{it.kind === "email" ? <i className="mkc2-mail">{MkIco.mail}</i> : <span className="mkc2-logos">{it.nets.map((nn) => <NetBadge key={nn} n={nn} size="sm" />)}</span>}{d.toLocaleDateString("en-GB", { weekday: "short" })} · {evTime(it.t)}</em></span>
                  {it.status === "due" && <i className="mkc2-due" title="Ready now" />}
                </button>
              );
            }) : <p className="msc3-hint">Nothing planned from now on.</p>}
          </section>
          <section className="msc3-box mkc2-box">
            <header><b>Not planned yet</b><em>{unplanned.length}</em></header>
            {unplanned.map((p) => (
              <button key={p.id} type="button" className="mkc2-nx is-drag" draggable onDragStart={(e) => { setDrag(p.id); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { setDrag(null); setOver(null); }} onClick={() => x.openPost(p)}
                style={{ ["--n" as string]: NETS[p.networks[0] ?? "linkedin"].color } as CSSProperties} title="Drag it onto a day">
                <span className="mkc2-nx-d is-grip">{MhIco.grip}</span>
                <span className="mkc2-nx-t"><b>{p.title || p.body.slice(0, 40) || "Untitled"}</b>{p.title && postText(p, p.networks[0] ?? "linkedin").trim() && <small>{postText(p, p.networks[0] ?? "linkedin").replace(/\s+/g, " ").slice(0, 90)}</small>}<em><span className="mkc2-logos">{p.networks.map((nn) => <NetBadge key={nn} n={nn} size="sm" />)}</span>{POST_STATUS[p.status]}</em></span>
              </button>
            ))}
            {!unplanned.length && <button type="button" className="mkc2-ai" onClick={() => x.openAi()}>{MhIco.spark}Plan posts with AI</button>}
          </section>
        </aside>
        <div className={`mkc is-${view}`} ref={calRef}>
          {dayPop && (() => {
            const d = new Date(`${dayPop.k}T00:00:00`);
            const its = byDay.get(dayPop.k) ?? [];
            const past = dayPop.k < todayK;
            return (
              <div className="mkc-pop" ref={popRef} role="dialog" aria-label={d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
                style={popPos ? { left: popPos.left, top: popPos.top, width: popPos.width } : { left: 0, top: 0, width: 360, visibility: "hidden" }}>
                <header className="mkc-pop-h">
                  <span className={`mkc-pop-day ${dayPop.k === todayK ? "is-today" : ""}`}><b>{d.getDate()}</b><em>{d.toLocaleDateString("en-GB", { month: "short" })}</em></span>
                  <span className="mkc-pop-t"><b>{d.toLocaleDateString("en-GB", { weekday: "long" })}</b><em>{its.length ? `${its.length} planned` : "Nothing planned"}</em></span>
                  <button type="button" className="mkc-pop-x" onClick={() => setDayPop(null)} aria-label="Close">{MhIco.x}</button>
                </header>
                <div className="mkc-pop-list">
                  {its.map((it) => <MkcCard key={it.key} it={it} time={evTime(it.t)} st={STL[it.status] ?? it.status} wide {...evProps(it)} />)}
                  {!its.length && <p className="mkc-pop-empty">{past ? "Nothing went out this day." : "A free day — plan something."}</p>}
                </div>
                {!past && (
                  <footer className="mkc-pop-f">
                    <button type="button" className="mkc-pop-add" onClick={() => { setDayPop(null); x.newPostAt(dayPop.k); }}>{MkIco.plus}Add a post</button>
                    <button type="button" className="mkc-pop-week" onClick={() => { setView("week"); setAnchor(d); }}>See the week</button>
                  </footer>
                )}
              </div>
            );
          })()}
          <div className="mkc-top">
            <span className="mkc-count"><b>{title}</b><em>{periodItems} planned</em></span>
            <span className="mk-grow" />
            <div className="mkc-filters" role="group" aria-label="Show">
              <button className={show.email ? "is-on" : ""} onClick={() => setShow((s0) => ({ ...s0, email: !s0.email }))} aria-pressed={show.email} title="E-mails"><i className="mkc2-mail">{MkIco.mail}</i></button>
              {used.map((nn) => <button key={nn} className={show.nets.has(nn) ? "is-on" : ""} aria-pressed={show.nets.has(nn)} title={NETS[nn].label} onClick={() => setShow((s0) => { const ns = new Set(s0.nets); if (ns.has(nn)) ns.delete(nn); else ns.add(nn); return { ...s0, nets: ns }; })}><NetBadge n={nn} size="md" off={!show.nets.has(nn)} /></button>)}
            </div>
          </div>
          <div className="mkc-dow">{cells.slice(0, 7).map((d, i) => {
            const k = dayKey(d);
            return view === "week"
              ? <span key={i} className={`${i > 4 ? "is-we" : ""} ${k === todayK ? "is-today" : ""}`}><em>{d.toLocaleDateString("en-GB", { weekday: "short" })}</em><b>{d.getDate()}</b></span>
              : <span key={i} className={i > 4 ? "is-we" : ""}>{d.toLocaleDateString("en-GB", { weekday: "short" })}</span>;
          })}</div>
          <div className="mkc-grid" ref={gridRef} style={{ gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
            {cells.map((d) => {
              const k = dayKey(d);
              const its = byDay.get(k) ?? [];
              const inM = view === "week" || d.getMonth() === month.getMonth();
              const we = d.getDay() === 0 || d.getDay() === 6;
              // (2026-12-03) the month stays calm: no pictures in the grid (they show in the week and when you open a day) —
              // a lone post is a small two-line card, several are one line each
              // room under the day number (cell padding 14, number 24, gap 4); a lone card is 40 + 16 per line of text, a line chip 30
              const room = cellH - 44;
              const lines = Math.max(0, Math.min(3, Math.floor((room - 40) / 16)));
              const fit = Math.max(1, Math.floor((room + 4) / 30));
              const lone = view === "month" && its.length === 1 && lines > 0;
              const cap = view === "week" ? 99 : its.length > fit ? Math.max(1, fit - 1) : fit;
              return (
                <div key={k} className={`mkc-cell ${inM ? "" : "is-out"} ${k === todayK ? "is-today" : ""} ${over === k ? "is-over" : ""} ${k < todayK ? "is-past" : ""} ${we ? "is-we" : ""} ${dayPop?.k === k ? "is-open" : ""}`} {...dropProps(k)}
                  onClick={view === "month" ? (e) => { if ((e.target as HTMLElement).closest("button")) return; setDayPop(dayPop?.k === k ? null : { k, from: (e.currentTarget as HTMLElement).getBoundingClientRect() }); } : undefined}>
                  {view === "month" && <span className="mkc-h"><b>{d.getDate()}</b><button className="mkc-add" onClick={() => x.newPostAt(k)} aria-label="New post this day" title="New post this day">{MkIco.plus}</button></span>}
                  <div className="mkc-items">
                    {its.slice(0, cap).map((it, j) => view === "week" ? (
                      <MkcCard key={it.key} it={it} time={evTime(it.t)} st={STL[it.status] ?? it.status} {...evProps(it)} />
                    ) : lone && j === 0 ? (
                      <button key={it.key} className={`mkc2-one is-${it.kind} is-${it.status}`} {...evProps(it)} style={{ ...evProps(it).style, ["--lines" as string]: lines } as CSSProperties} title={`${evTime(it.t)} · ${it.label}`}>
                        <span className="mkc2-one-h">{it.kind === "email" ? <i className="mkc2-mail">{MkIco.mail}</i> : <NetBadge n={it.nets[0] ?? "linkedin"} size="sm" />}<em>{evTime(it.t)}</em>
                          {it.kind !== "email" && it.nets.length > 1 ? <small>+{it.nets.length - 1}</small> : null}{it.status === "due" && <i className="mkc2-due" title="Ready now" />}</span>
                        {/* the post's own words (its title is often just a date) */}
                        <span className="mkc2-one-t">{it.post ? postText(it.post, it.post.networks[0] ?? "linkedin").replace(/\s+/g, " ").trim().slice(0, 160) || it.label : it.label}</span>
                      </button>
                    ) : (
                      <button key={it.key} className={`mkc-ev is-${it.kind} is-${it.status}`} {...evProps(it)} title={`${evTime(it.t)} · ${it.label}`}>
                        {it.kind === "email" ? <i className="mkc2-mail">{MkIco.mail}</i> : <NetBadge n={it.nets[0] ?? "linkedin"} size="sm" />}<em>{evTime(it.t)}</em><span>{it.label}</span>
                        {it.kind !== "email" && it.nets.length > 1 ? <small>+{it.nets.length - 1}</small> : null}
                      </button>
                    ))}
                    {its.length > cap && <button className="mkc-more" onClick={(e) => setDayPop({ k, from: ((e.currentTarget as HTMLElement).closest(".mkc-cell") as HTMLElement).getBoundingClientRect() })} title="See the whole day">+{its.length - cap} more</button>}
                    {view === "week" && <button className="mkc-add-w" onClick={() => x.newPostAt(k)}>{MkIco.plus}<span>Add a post</span></button>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════ Audiences ═══════════════════════════ */
function AudiencesTab({ x }: { x: HubCtx }) {
  const [sub, setSub] = useState<"lists" | "unsubs">(() => (homeAud?.unsubs ? "unsubs" : "lists"));
  const [sel, setSel] = useState<string | "new" | null>(() => {
    if (audNew) { audNew = false; homeAud = null; return "new"; }
    const want = homeAud?.list;
    homeAud = null;
    return want && x.lists.some((l) => l.id === want) ? want : x.lists[0]?.id ?? "new";
  });
  const [q, setQ] = useState("");
  const [uq, setUq] = useState("");
  const val = sub === "lists" ? q : uq;
  const setVal = sub === "lists" ? setQ : setUq;
  // the switch, the search and "New list" sit in the page's bar, right of the tabs
  const tools = (
    <div className="em-tools mka-tools">
      <span className="mka-seg" title={sub === "lists" ? "Who you reach: contacts or companies by any field — the list updates itself or stays fixed." : "Addresses that never get campaigns. People who click “unsubscribe” land here by themselves."}>
        <MkSeg size="sm" value={sub} onChange={setSub} options={[{ value: "lists", label: <>{MkIco.list}Lists</>, count: x.lists.length }, { value: "unsubs", label: <>{MkIco.shield}Do not contact</>, count: x.unsubs.length }]} />
      </span>
      <label className={`em-search ${val ? "has-q" : ""}`}>{MkIco.search}<input value={val} onChange={(e) => setVal(e.target.value)} placeholder={sub === "lists" ? "Find a list" : "Find an address or reason"} />{val && <button type="button" onClick={() => setVal("")} aria-label="Clear">{MhIco.x}</button>}</label>
      {sub === "lists" && <button type="button" className="em-new" onClick={() => setSel("new")} title="New list">{MkIco.plus}<span>New list</span></button>}
    </div>
  );
  return (
    <div className="mkx-page mka">
      {x.bar ? createPortal(tools, x.bar) : null}
      <div className={`mka-body ${sub === "lists" ? "is-lists" : "is-unsubs"}`}>
        {sub === "lists"
          ? <ListsTab w={x.w} eng={x.eng} lists={x.lists} members={x.members} optOut={x.optOut} missing={x.missing} onChange={x.reload} sel={sel} setSel={setSel} q={q} />
          : <UnsubsTab unsubs={x.unsubs} w={x.w} missing={x.missing} onChange={x.reload} q={uq} />}
      </div>
    </div>
  );
}

/* the side list's folders: which are closed, and empty ones (kept in this browser until a list lands in them) */
const LS_FOLDERS = "mk-list-folders-empty", LS_SHUT = "mk-list-folders-shut", LS_POST_FOLDERS = "mk-post-folders-empty";
/** a folder's own colour, from its name */
const hueOf = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 17);
const lsList = (k: string): string[] => { try { const v = JSON.parse(localStorage.getItem(k) || "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } };
const lsSave = (k: string, v: string[]) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

/** The list's folder, in its header: move it to another folder, out of any, or into a new one. */
function MkFolderPick({ value, folders, onPick }: { value: string | null; folders: string[]; onPick: (f: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [nw, setNw] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", h); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); };
  }, [open]);
  const pick = (f: string | null) => { setOpen(false); setNw(""); if (f !== value) onPick(f); };
  return (
    <div className={`mka-fpick ${open ? "is-open" : ""}`} ref={ref}>
      <button type="button" className={`mka-fpick-b ${value ? "is-set" : ""}`} onClick={() => setOpen((o) => !o)} title={value ? `In the folder “${value}” — move it` : "Put it in a folder"} aria-haspopup="menu" aria-expanded={open}>
        {MkIco.folder}<span>{value ?? "Folder"}</span>
      </button>
      {open && (
        <div className="mka-fpick-m" role="menu">
          <small>Move to</small>
          <button type="button" role="menuitemradio" aria-checked={!value} className={!value ? "is-on" : ""} onClick={() => pick(null)}><i className="is-none" />No folder{!value && MkIco.check}</button>
          {folders.map((f) => <button key={f} type="button" role="menuitemradio" aria-checked={value === f} className={value === f ? "is-on" : ""} onClick={() => pick(f)}>{MkIco.folder}<span>{f}</span>{value === f && MkIco.check}</button>)}
          <form onSubmit={(e) => { e.preventDefault(); const n = nw.trim().slice(0, 60); if (n) pick(n); }}>
            <input value={nw} onChange={(e) => setNw(e.target.value)} placeholder="New folder…" aria-label="New folder name" />
            <button type="submit" disabled={!nw.trim()} aria-label="Move to the new folder">{MkIco.plus}</button>
          </form>
        </div>
      )}
    </div>
  );
}

function MkLoading() {
  return <PageLoader label="Reading your companies, contacts and deals" />;
}

/* ═══════════════════════════ Lists ═══════════════════════════ */
/** Counts of the lists already worked out, per engine (a new engine = new data = counted again). */
const LIST_SIZES = new WeakMap<object, Map<string, number>>();

function ListsTab({ w, eng, lists, members, optOut, missing, onChange, sel, setSel, q }: {
  w: MkWorld; eng: MkEngine; lists: MkList[]; members: Map<string, string[]>; optOut: Set<string>; missing: boolean; onChange: () => Promise<void>;
  sel: string | "new" | null; setSel: (v: string | "new" | null) => void; q: string;
}) {
  useEffect(() => { if (sel && sel !== "new" && !lists.some((l) => l.id === sel)) setSel(lists[0]?.id ?? "new"); }, [lists, sel]);
  /* ── folders: a name on each list (SQL 171). Moves show at once; empty folders are kept in this browser until a list lands in them. ── */
  const [moved, setMoved] = useState<Map<string, string | null>>(() => new Map());
  const [empties, setEmptiesRaw] = useState<string[]>(() => lsList(LS_FOLDERS));
  const [shut, setShutRaw] = useState<Set<string>>(() => new Set(lsList(LS_SHUT)));
  const setEmpties = (fn: (e: string[]) => string[]) => setEmptiesRaw((e) => { const n = fn(e); lsSave(LS_FOLDERS, n); return n; });
  const setShut = (fn: (s: Set<string>) => Set<string>) => setShutRaw((s) => { const n = fn(s); lsSave(LS_SHUT, [...n]); return n; });
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [ferr, setFerr] = useState<string | null>(null);
  const all = useMemo(() => lists.map((l) => (moved.has(l.id) ? { ...l, folder: moved.get(l.id)! } : l)), [lists, moved]);
  // once the server's copy agrees, the local move is no longer needed
  useEffect(() => { setMoved((m) => { if (!m.size) return m; const n = new Map(m); lists.forEach((l) => { if (n.has(l.id) && (l.folder ?? null) === n.get(l.id)) n.delete(l.id); }); return n.size === m.size ? m : n; }); }, [lists]);
  const folders = useMemo(() => [...new Set([...all.map((l) => l.folder).filter((f): f is string => !!f), ...empties])].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true })), [all, empties]);
  const moveTo = async (ids: string[], folder: string | null) => {
    if (!ids.length) return;
    setFerr(null);
    setMoved((m) => { const n = new Map(m); ids.forEach((id) => n.set(id, folder)); return n; });
    if (folder) setShut((s0) => { if (!s0.has(folder)) return s0; const n = new Set(s0); n.delete(folder); return n; });
    const { error } = await supabase.from("marketing_lists").update({ folder }).in("id", ids);
    if (error) {
      setMoved((m) => { const n = new Map(m); ids.forEach((id) => n.delete(id)); return n; });
      setFerr(/folder/.test(error.message) ? "Folders need 171_mk_list_folders.sql in Supabase." : error.message);
    }
  };
  const inFolder = (f: string) => all.filter((l) => l.folder === f).map((l) => l.id);
  const renameFolder = (from: string, raw: string) => {
    setRenaming(null);
    const to = raw.trim().slice(0, 60);
    if (!to || to === from) return;
    setEmpties((e) => [...new Set(e.map((x) => (x === from ? to : x)))]);
    setShut((s0) => { if (!s0.has(from)) return s0; const n = new Set(s0); n.delete(from); n.add(to); return n; });
    const ids = inFolder(from);
    if (ids.length) void moveTo(ids, to);
  };
  const removeFolder = (f: string) => { setEmpties((e) => e.filter((x) => x !== f)); void moveTo(inFolder(f), null); };
  const newFolder = () => { let n = "New folder", i = 2; while (folders.includes(n)) n = `New folder ${i++}`; setEmpties((e) => [...e, n]); setRenaming(n); };
  const toggle = (f: string) => setShut((s0) => { const n = new Set(s0); if (n.has(f)) n.delete(f); else n.add(f); return n; });
  const dropOn = (key: string) => ({
    onDragOver: (e: React.DragEvent) => { if (!drag) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== key) setOver(key); },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === key ? null : o)); },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const id = drag || e.dataTransfer.getData("text/plain"); setOver(null); setDrag(null);
      const l = all.find((x) => x.id === id); const to = key || null;
      if (l && (l.folder ?? null) !== to) void moveTo([id], to);
    },
  });
  const cur = all.find((l) => l.id === sel) ?? null;
  // the side list's counts: from the cache at once, the rest one list at a time after the panel is on screen (the tab opens straight away)
  const [sizes, setSizes] = useState<Map<string, number>>(() => new Map());
  useEffect(() => {
    let cache = LIST_SIZES.get(eng); if (!cache) { cache = new Map(); LIST_SIZES.set(eng, cache); }
    const c = cache;
    const keyOf = (l: MkList) => `${l.id}|${l.updated_at}|${l.kind === "static" ? members.get(l.id)?.length ?? 0 : ""}`;
    const known = new Map<string, number>(); const todo: MkList[] = [];
    lists.forEach((l) => { const v = c.get(keyOf(l)); if (v != null) known.set(l.id, v); else todo.push(l); });
    setSizes(known);
    let alive = true, i = 0, t = 0;
    // in slices of ~12 ms, so the page keeps answering while 30 000 contacts are checked list after list
    const step = () => {
      if (!alive || i >= todo.length) return;
      const t0 = performance.now(), got: [string, number][] = [];
      while (i < todo.length && (got.length === 0 || performance.now() - t0 < 12)) {
        const l = todo[i++]; const nn = listRecords(eng, w, l, members, l.id).length;
        c.set(keyOf(l), nn); got.push([l.id, nn]);
        // a dynamic list's saved count is only what it was when it was saved: keep it up to date, so the overview
        // and the list's first paint show who is in it now (not 131 when 515 are)
        if (l.kind === "dynamic" && !w.partial && l.member_count !== nn) void Promise.resolve(supabase.from("marketing_lists").update({ member_count: nn }).eq("id", l.id)).catch(() => {});
      }
      setSizes((m) => { const n2 = new Map(m); got.forEach(([id, nn]) => n2.set(id, nn)); return n2; });
      t = window.setTimeout(step, 0);
    };
    t = window.setTimeout(step, 80);
    return () => { alive = false; clearTimeout(t); };
  }, [lists, eng, w, members]);
  const searching = !!q.trim();
  const shownLists = all.filter((l) => !searching || norm(`${l.name} ${l.description ?? ""} ${l.folder ?? ""}`).includes(norm(q)));
  const card = (l: MkList, i: number) => {
    const size = sizes.get(l.id) ?? (l.member_count != null ? l.member_count : undefined);
    const fresh = sizes.has(l.id);
    return (
      <button key={l.id} className={`mk-lcard is-k-${l.kind} ${sel === l.id ? "is-on" : ""} ${drag === l.id ? "is-drag" : ""}`} onClick={() => setSel(l.id)}
        draggable onDragStart={(e) => { setDrag(l.id); e.dataTransfer.setData("text/plain", l.id); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { setDrag(null); setOver(null); }}
        title={`${l.name}\n${l.kind === "dynamic" ? "Dynamic" : "Fixed"} list of ${l.entity}${folders.length ? " · drag it onto a folder" : ""}`} style={{ ["--i" as string]: i } as CSSProperties}>
        <span className={`mk-lcard-ico is-${l.entity} is-k-${l.kind}`}>{l.entity === "companies" ? MkIco.building : MkIco.people}</span>
        <span className="mk-lcard-txt"><b>{l.name}</b></span>
        <span className={`mk-lcard-n ${fresh ? "" : "is-wait"}`} title={fresh ? undefined : "Counting…"}>{size == null ? "…" : fmtN(size)}</span>
      </button>
    );
  };
  const loose = shownLists.filter((l) => !l.folder);
  return (
    <div className="mk-lists">
      <aside className="mk-side">
        <div className="mk-side-h">
          <b>Your lists</b><em>{lists.length}</em>
          <button type="button" className="mka-newf" onClick={newFolder} title="New folder — then drag lists into it" aria-label="New folder">{MkIco.folderPlus}</button>
        </div>
        {ferr && <p className="mka-ferr">{ferr}</p>}
        <div className={`mk-side-list ${drag ? "is-dragging" : ""}`}>
          {sel === "new" && (
            <button className="mk-lcard is-on is-draft" onClick={() => setSel("new")}>
              <span className="mk-lcard-ico is-new">{MkIco.plus}</span>
              <span className="mk-lcard-txt"><b>New list</b><em>Not saved yet</em></span>
            </button>
          )}
          {folders.map((fd) => {
            const inF = shownLists.filter((l) => l.folder === fd);
            if (searching && !inF.length) return null;
            const isShut = !searching && shut.has(fd);
            const n = all.filter((l) => l.folder === fd).length;
            return (
              <div key={fd} className={`mka-fold ${isShut ? "is-shut" : ""} ${over === fd ? "is-over" : ""} ${inF.some((l) => l.id === sel) ? "has-sel" : ""}`} {...dropOn(fd)}>
                <div className="mka-fold-h">
                  {renaming === fd ? (
                    <span className="mka-fold-t is-edit">
                      <span className="mka-fold-ico">{MkIco.folder}</span>
                      <input autoFocus defaultValue={fd} maxLength={60} aria-label="Folder name" onFocus={(e) => e.currentTarget.select()}
                        onBlur={(e) => renameFolder(fd, e.currentTarget.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = fd; e.currentTarget.blur(); } }} />
                    </span>
                  ) : (
                    <button type="button" className="mka-fold-t" onClick={() => toggle(fd)} onDoubleClick={() => setRenaming(fd)} aria-expanded={!isShut} title={isShut ? "Open the folder" : "Close the folder"}>
                      <span className="mka-fold-chev">{MkIco.chev}</span>
                      <span className="mka-fold-ico">{MkIco.folder}</span>
                      <b>{fd}</b>
                      <em>{n}</em>
                    </button>
                  )}
                  {renaming !== fd && (
                    <span className="mka-fold-tools">
                      <button type="button" onClick={() => setRenaming(fd)} title="Rename the folder" aria-label="Rename the folder">{MhIco.edit}</button>
                      <button type="button" onClick={() => removeFolder(fd)} title="Remove the folder — its lists stay, outside any folder" aria-label="Remove the folder">{MhIco.x}</button>
                    </span>
                  )}
                </div>
                {!isShut && (
                  <div className="mka-fold-b">
                    {inF.length ? inF.map(card) : <p className="mka-fold-empty">{drag ? "Drop it here" : "Empty — drag lists here"}</p>}
                  </div>
                )}
              </div>
            );
          })}
          {folders.length > 0 && (loose.length > 0 || drag) && (
            <div className={`mka-loose ${over === "" ? "is-over" : ""}`} {...dropOn("")}>
              <span className="mka-loose-h">Not in a folder</span>
              {loose.map(card)}
              {!loose.length && <p className="mka-fold-empty">Drop it here to take it out of its folder</p>}
            </div>
          )}
          {!folders.length && loose.map(card)}
          {!!lists.length && !shownLists.length && <p className="mk-muted">No list matches “{q}”.</p>}
        </div>
        {!!lists.length && <p className="mka-key" title="The icon says who's in (people or companies), its colour whether the list updates itself"><i className="is-dynamic" />Dynamic<i className="is-static" />Fixed</p>}
        {!lists.length && (
          <div className="mk-side-empty">
            <span className="mk-side-empty-art"><i /><i /><i /></span>
            <b>No saved lists yet</b>
            <p>Build one on the right — pick who's in with conditions — and save it to reuse in campaigns.</p>
          </div>
        )}
      </aside>
      <ListEditor key={sel ?? "none"} w={w} eng={eng} list={cur} members={members} optOut={optOut} missing={missing}
        folders={folders} onFolder={(f) => { if (cur) void moveTo([cur.id], f); }}
        onSaved={async (id) => { await onChange(); setSel(id); }} onDeleted={async () => { await onChange(); setSel("new"); }} />
    </div>
  );
}

function ListEditor({ w, eng, list, members, optOut, missing, onSaved, onDeleted, folders = [], onFolder }: {
  w: MkWorld; eng: MkEngine; list: MkList | null; members: Map<string, string[]>; optOut: Set<string>; missing: boolean;
  onSaved: (id: string) => Promise<void>; onDeleted: () => Promise<void>;
  folders?: string[]; onFolder?: (f: string | null) => void;
}) {
  const [name, setName] = useState(list?.name ?? "");
  const [desc, setDesc] = useState(list?.description ?? "");
  // the right column (will receive it + preview) can fold to a slim rail — remembered in this browser
  const [slim, setSlimRaw] = useState(() => { try { return localStorage.getItem("mk-aud-slim") === "1"; } catch { return false; } });
  const setSlim = (v: boolean) => { setSlimRaw(v); try { localStorage.setItem("mk-aud-slim", v ? "1" : "0"); } catch { /* private mode */ } };
  const [entity, setEntity] = useState<MkEntity>(list?.entity ?? "contacts");
  const [def, setDef] = useState<MkDef>(list?.definition ?? emptyDef());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [showState, setShowState] = useState<RecState | "all">("all");
  useEffect(() => { if (msg?.tone !== "ok") return; const t = window.setTimeout(() => setMsg(null), 5000); return () => clearTimeout(t); }, [msg]);
  /** A fixed list being turned back into a dynamic one: its conditions show; saving switches it. */
  const [toDynamic, setToDynamic] = useState(false);
  const isStatic = list?.kind === "static" && !toDynamic;
  const root: Root = entity === "companies" ? "company" : "contact";
  const fields = eng.fields[root];
  const fieldBy = eng.fieldBy[root];

  // conditions are evaluated in the background: the panel shows at once and stays smooth while you edit
  const evalIn = useMemo(() => ({ entity, def }), [entity, def]);
  const evalD = useDeferredValue(evalIn, null as typeof evalIn | null);
  const pending = !isStatic && !evalD;
  const counting = !isStatic && evalD !== evalIn;
  const evEntity = isStatic ? entity : evalD?.entity ?? entity;
  const records = useMemo(() => (list && isStatic ? listRecords(eng, w, list, members, list.id) : evalD ? eng.evaluate(evalD.entity, evalD.def) : []),
    [eng, w, list, isStatic, members, evalD]);
  const recs = useMemo(() => eng.recipients(evEntity, records, (isStatic ? def : evalD?.def ?? def).who, optOut), [eng, evEntity, records, isStatic, def, evalD, optOut]);
  const counts = useMemo(() => { const o: Record<RecState, number> = { ok: 0, no_email: 0, invalid: 0, opted_out: 0, duplicate: 0 }; recs.forEach((r) => { o[r.state]++; }); return o; }, [recs]);
  const shown = recs.filter((r) => showState === "all" || r.state === showState);
  const nOk = useCount(counts.ok);

  const setGroup = (gid: string, patch: Partial<MkGroup>) => setDef((d) => ({ ...d, groups: d.groups.map((g) => (g.id === gid ? { ...g, ...patch } : g)) }));
  const addCond = (gid: string, src: Src) => {
    const f = fields.find((x) => x.src === src);
    setDef((d) => ({ ...d, groups: d.groups.map((g) => (g.id === gid ? { ...g, conds: [...g.conds, { id: uid(), field: f?.key ?? "", op: f ? DEFAULT_OP[f.kind] : "", vals: [], a: f?.kind === "date" ? "this_year" : "", b: "" }] } : g)) }));
  };
  const patchCond = (gid: string, cid: string, patch: Partial<Cond>) =>
    setDef((d) => ({ ...d, groups: d.groups.map((g) => (g.id === gid ? { ...g, conds: g.conds.map((c) => (c.id === cid ? { ...c, ...patch } : c)) } : g)) }));
  const dropCond = (gid: string, cid: string) =>
    setDef((d) => ({ ...d, groups: d.groups.map((g) => (g.id === gid ? { ...g, conds: g.conds.filter((c) => c.id !== cid) } : g)) }));
  const order: Src[] = root === "company" ? ["company", "contact", "deal"] : ["contact", "company", "deal"];
  // the list's own fields go plain ("Name"), the others say whose they are ("Contact · Position")
  const fieldOptions = order.flatMap((src) => fields.filter((f) => f.src === src).map((f) => ({ value: f.key, label: f.label, group: SRC_LABEL[src] })));

  const save = async (kind: "dynamic" | "static") => {
    const nm = name.trim();
    if (!nm) { setMsg({ tone: "err", text: "Give the list a name." }); return; }
    setBusy(true); setMsg(null);
    const row = { name: nm, description: desc.trim() || null, entity, kind, definition: def, member_count: records.length, updated_at: new Date().toISOString() };
    // the same list, unless a dynamic one is saved as fixed (that makes a fixed copy); a fixed one turned dynamic stays itself
    let id = list && (list.kind === kind || (list.kind === "static" && kind === "dynamic")) ? list.id : null;
    if (id) {
      const { error } = await supabase.from("marketing_lists").update(row).eq("id", id);
      if (error) { setBusy(false); setMsg({ tone: "err", text: error.message }); return; }
    } else {
      const { data, error } = await supabase.from("marketing_lists").insert(row).select("id").single();
      if (error || !data) { setBusy(false); setMsg({ tone: "err", text: error?.message ?? "Could not save." }); return; }
      id = (data as any).id as string;
    }
    if (kind === "static" && id && !(list && list.kind === "static")) {
      // a fixed list keeps the records it has now
      const rows = records.map((r: any) => (entity === "companies" ? { list_id: id, company_id: r.id } : { list_id: id, contact_id: r.id }));
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await supabase.from("marketing_list_members").insert(rows.slice(i, i + 500));
        if (error) { setBusy(false); setMsg({ tone: "err", text: error.message }); return; }
      }
    }
    // a dynamic list: the server's own reading of it is checked against this one (any difference is kept),
    // and if it starts a workflow, whoever its new rules bring in starts it now
    if (kind === "dynamic" && id && list?.kind === "static") {
      // its fixed members go: from now on the conditions decide who's in
      await supabase.from("marketing_list_members").delete().eq("list_id", id);
    }
    if (kind === "dynamic" && id) {
      const listId = id;
      void import("./mkListSync").then((m) => { m.checkListOnServer(listId, records.map((r: any) => String(r.id))); void m.syncDynamicLists({ listId }); }).catch(() => {});
    }
    setBusy(false);
    setMsg({ tone: "ok", text: kind === "static" ? `Saved as a fixed list of ${fmtN(records.length)} ${entity}.` : list?.kind === "static" ? "It's dynamic again: it updates itself as your data changes." : "Saved. The list updates itself as your data changes." });
    await onSaved(id!);
  };
  /** A copy to start another list from: same conditions (and, for a fixed one, the same people). */
  const duplicate = async () => {
    if (!list) return;
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.from("marketing_lists").insert({ name: `${(name.trim() || list.name)} (copy)`, description: desc.trim() || null, entity, kind: list.kind, definition: def,
      member_count: records.length, updated_at: new Date().toISOString(), ...(list.folder ? { folder: list.folder } : {}) }).select("id").single();
    if (error || !data) { setBusy(false); setMsg({ tone: "err", text: error?.message ?? "Could not copy it." }); return; }
    const nid = (data as any).id as string;
    if (list.kind === "static") {
      const ids = members.get(list.id) ?? [];
      const rows = ids.map((rid) => (entity === "companies" ? { list_id: nid, company_id: rid } : { list_id: nid, contact_id: rid }));
      for (let i = 0; i < rows.length; i += 500) {
        const r = await supabase.from("marketing_list_members").insert(rows.slice(i, i + 500));
        if (r.error) { setBusy(false); setMsg({ tone: "err", text: r.error.message }); return; }
      }
    }
    setBusy(false);
    await onSaved(nid);
  };
  const removeMember = async (rid: string) => {
    if (!list) return;
    const col = entity === "companies" ? "company_id" : "contact_id";
    await supabase.from("marketing_list_members").delete().eq("list_id", list.id).eq(col, rid);
    await onSaved(list.id);
  };
  const del = async () => {
    if (!list) return;
    const { error } = await supabase.from("marketing_lists").delete().eq("id", list.id);
    if (error) { setMsg({ tone: "err", text: error.message }); return; }
    await onDeleted();
  };
  const exportCsv = () => {
    const t = {
      columns: [{ label: "Name" }, { label: "E-mail" }, { label: "Company" }, { label: "Position" }, { label: "Status" }],
      rows: recs.map((r) => [r.name, r.email, r.company, r.merge.position, STATE_LABEL[r.state]] as ExportCell[]),
    };
    downloadBlob(tableToCsv(t), `${(name.trim() || "list").replace(/[\\/:*?"<>|]+/g, "-")}.csv`);
  };

  return (
    <section className="mk-editor">
      <div className="mk-card mk-ed-head">
        <span className={`mk-ed-ico is-${entity} is-k-${list && !toDynamic ? list.kind : "dynamic"}`}>{entity === "companies" ? MkIco.building : MkIco.people}</span>
        <div className="mk-ed-name">
          <input className="mk-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this list" title={name || "Name this list, e.g. CFOs at client companies"} />
          <input className="mk-desc" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What it's for (optional)" title={desc || undefined} />
          {msg && <span className={`mk-msg is-${msg.tone}`} key={msg.text}>{msg.text}</span>}
        </div>
        <div className="mk-ed-kind">
          {list && onFolder && <MkFolderPick value={list.folder ?? null} folders={folders} onPick={onFolder} />}
          {list ? (toDynamic ? <span className="mk-chip is-dynamic" title="Fixed now — save to make it dynamic">To dynamic</span>
            : <span className={`mk-chip is-${list.kind}`} title={list.kind === "dynamic" ? "Updates itself as your data changes" : "Keeps the same people, even if their data changes"}>{list.kind === "dynamic" ? "Dynamic" : "Fixed"}</span>) : <span className="mk-chip is-new">New</span>}
        </div>
        <div className="mk-ed-actions">
          {list && <span className="mka-del" title="Delete list"><MkConfirm label={<>{MhIco.trash}<span className="mka-sr">Delete list</span></>} className="is-ghost is-danger-text" ask="Delete this list?" yes="Delete" onYes={() => void del()} /></span>}
          <button className="mk-btn is-ghost mka-ico" onClick={exportCsv} disabled={!recs.length} title="Export CSV" aria-label="Export CSV">{MkIco.dl}</button>
          {list && <button className="mk-btn is-ghost mka-ico" onClick={() => void duplicate()} disabled={busy || missing} title="Duplicate — a copy to start another list from" aria-label="Duplicate list">{MkIco.copy}</button>}
          {list?.kind === "static" && !toDynamic && <button className="mk-btn is-ghost" disabled={busy || missing} onClick={() => setToDynamic(true)} title="Let its conditions decide who's in again, as your data changes">Make dynamic</button>}
          {toDynamic && <button className="mk-btn is-ghost" disabled={busy} onClick={() => setToDynamic(false)}>Keep it fixed</button>}
          {!isStatic && !toDynamic && <button className="mk-btn is-ghost" disabled={busy || missing} onClick={() => void save("static")} title="Keep exactly these people, even if their data changes">Save as fixed</button>}
          <button className="mk-btn is-primary" disabled={busy || missing} onClick={() => void save(isStatic ? "static" : "dynamic")}>{busy ? "Saving…" : toDynamic ? "Save as dynamic" : list ? "Save changes" : "Save list"}</button>
        </div>
      </div>

      <div className={`mk-ed-grid ${slim ? "is-slim" : ""}`}>
        <div className="mk-ed-main">
          {isStatic ? (
            <div className="mk-card">
              <div className="mk-card-h"><b>Members</b><span className="mk-pill">{fmtN(records.length)}</span><em>A fixed list keeps the same {entity}. Remove anyone you don't want.</em></div>
              <div className="mk-members">
                {records.slice(0, 300).map((r: any) => (
                  <div className="mk-member" key={r.id}>
                    <i style={{ ["--h" as string]: hue(entity === "companies" ? r.name ?? "" : fullName(r)) } as CSSProperties}>{initials(entity === "companies" ? r.name ?? "" : fullName(r))}</i>
                    <span><b>{entity === "companies" ? r.name : fullName(r)}</b><em>{entity === "companies" ? r.city ?? "" : r.email ?? "no e-mail"}</em></span>
                    <MkConfirm label="×" className="is-icon" ask="Remove?" yes="Remove" onYes={() => void removeMember(r.id)} />
                  </div>
                ))}
                {records.length > 300 && <p className="mk-muted">…and {fmtN(records.length - 300)} more.</p>}
              </div>
            </div>
          ) : (
            <>
              {toDynamic && (
                <div className="mk-card mk-todyn">
                  <b>Back to dynamic</b>
                  <em>{def.groups.some((g) => g.conds.length)
                    ? <>These are its conditions. Once you save, they decide who's in: <strong>{counting ? "…" : fmtN(records.length)}</strong> {entity} now (the fixed list has {fmtN(list ? listRecords(eng, w, list, members, list.id).length : 0)}).</>
                    : <>It has no conditions yet, so it would take every {entity === "companies" ? "company" : "contact"}. Add who's in below, then save.</>}</em>
                </div>
              )}
              {(() => {
                const hasDeal = def.groups.some((g) => g.conds.some((c) => fieldBy.get(c.field)?.src === "deal"));
                const nConds = def.groups.reduce((n, g) => n + g.conds.length, 0);
                const flip = () => setDef((d) => ({ ...d, groupsMatch: d.groupsMatch === "any" ? "all" : "any" }));
                return (
                  <div className="mk-card mka-rules">
                    <div className="mka-rules-h">
                      <b>Who's in</b>
                      <MkSeg size="sm" value={entity} onChange={(v) => { if (v !== entity) { setEntity(v); setDef(emptyDef()); } }}
                        options={[{ value: "contacts", label: <>{MkIco.user}Contacts</> }, { value: "companies", label: <>{MkIco.building}Companies</> }]} />
                      <em>{nConds ? `${nConds} condition${nConds === 1 ? "" : "s"}${def.groups.length > 1 ? ` in ${def.groups.length} groups` : ""}` : "no conditions"}</em>
                    </div>
                    <MkRulesSay entity={entity} root={root} def={def} fieldBy={fieldBy} />
                    <div className="mka-grps">
                      {def.groups.map((g, gi) => (
                        <div key={g.id} className="mka-grp-w">
                          {gi > 0 && (
                            <div className="mka-join">
                              <button type="button" className={`mka-join-b is-${def.groupsMatch}`} onClick={flip}
                                title={def.groupsMatch === "any" ? "In if they match any group — click for: must match every group" : "Must match every group — click for: any group is enough"}>
                                {def.groupsMatch === "any" ? "or" : "and"}{MkIco.swap}
                              </button>
                            </div>
                          )}
                          <div className="mka-grp" style={{ ["--i" as string]: gi } as CSSProperties}>
                            {def.groups.length > 1 && <span className="mka-grp-n">{gi + 1}</span>}
                            <div className="cx-conds">
                              {!g.conds.length && <p className="mk-group-empty">{gi === 0 ? <>No conditions yet — <b>every {entity === "companies" ? "company" : "contact"}</b> is in. Narrow it down below.</> : "Add a condition to this group."}</p>}
                              {g.conds.map((c, i) => (
                                <MkCondRow key={c.id} c={c} i={i} f={fieldBy.get(c.field)} fieldBy={fieldBy} fieldOptions={fieldOptions}
                                  lead={i === 0 ? <span className="mka-lead">Where</span>
                                    : <button type="button" className="mka-lead is-btn" onClick={() => setGroup(g.id, { match: g.match === "all" ? "any" : "all" })}
                                        title={g.match === "all" ? "All of these must be true — click for: any one is enough" : "Any one is enough — click for: all must be true"}>{g.match === "all" ? "and" : "or"}{MkIco.swap}</button>}
                                  onPatch={(p) => patchCond(g.id, c.id, p)} onDrop={() => dropCond(g.id, c.id)} />
                              ))}
                              <div className="cx-add">
                                <span>{MkIco.plus}Add</span>
                                {order.map((src) => <button key={src} className={`is-${src}`} onClick={() => addCond(g.id, src)}>{SRC_LABEL[src].toLowerCase()}</button>)}
                                {def.groups.length > 1 && <button type="button" className="mka-grp-x" onClick={() => setDef((d) => ({ ...d, groups: d.groups.filter((x) => x.id !== g.id) }))} title="Remove this group">{MhIco.trash}<span>Remove group</span></button>}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="mka-rules-f">
                      <button type="button" className="mka-addgrp" onClick={() => setDef((d) => ({ ...d, groups: [...d.groups, { id: uid(), match: "all", conds: [] }] }))}
                        title={def.groupsMatch === "any" ? "Another set of conditions: whoever matches it is in too" : "Another set of conditions they must also match"}>
                        {MkIco.plus}Add a group
                      </button>
                      {hasDeal && (
                        <div className="cx-scope">
                          <span title={entity === "companies" ? "Which deals the deal rules look at, for each company" : "Which deals the deal rules look at, for each contact"}>Deal rules look at</span>
                          <div className="cx-seg">
                            <button className={def.dealScope === "direct" ? "is-on" : ""} onClick={() => setDef((d) => ({ ...d, dealScope: "direct" }))}>{entity === "companies" ? "Its own deals" : "Only deals they're on"}</button>
                            <button className={def.dealScope === "company" ? "is-on" : ""} onClick={() => setDef((d) => ({ ...d, dealScope: "company" }))}>{entity === "companies" ? "Its contacts' deals too" : "Their company's deals too"}</button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </>
          )}
          {entity === "companies" && (
            <div className="mk-card mk-who">
              <b>Who gets the e-mail at each company</b>
              <div className="cx-seg">
                <button className={def.who === "all" ? "is-on" : ""} onClick={() => setDef((d) => ({ ...d, who: "all" }))}>All its contacts</button>
                <button className={def.who === "one" ? "is-on" : ""} onClick={() => setDef((d) => ({ ...d, who: "one" }))}>One per company</button>
              </div>
              <em>{def.who === "one" ? "The billing contact when it has an e-mail, otherwise the first contact with one." : "Everyone who works there with a valid e-mail."}</em>
            </div>
          )}
        </div>

        {slim ? (
          <aside className="mk-ed-side is-slim">
            <button type="button" className="mka-rail" onClick={() => setSlim(false)} title="Show who will receive it and the preview">
              <span className="mka-rail-x">{MkIco.chev}</span>
              <b>{pending ? "…" : fmtN(Math.round(nOk))}</b>
              <small>will receive it</small>
            </button>
          </aside>
        ) : (
        <aside className="mk-ed-side">
          <div className={`mk-card mk-count ${counting ? "is-counting" : ""}`}>
            <div className="mk-count-top">
              <span className="mk-k">Will receive it</span>
              <span className="mka-count-r">
                {!isStatic && <span className="mk-live"><i className="mk-pulse" />Live</span>}
                <button type="button" className="mka-hide" onClick={() => setSlim(true)} title="Fold this column to the right — more room for Who's in" aria-label="Fold the column">{MkIco.chev}</button>
              </span>
            </div>
            <b className="mk-count-n">{pending ? "…" : fmtN(Math.round(nOk))}</b>
            <em>{fmtN(records.length)} {records.length === 1 ? (entity === "companies" ? "company matches" : "contact matches") : `${entity} match`} · {fmtN(recs.length)} {recs.length === 1 ? "person" : "people"} checked</em>
            <div className="mk-stack" aria-hidden="true">
              {(["ok", "no_email", "invalid", "opted_out", "duplicate"] as RecState[]).filter((k) => counts[k]).map((k) => (
                <i key={k} className={`is-${k}`} style={{ flexGrow: counts[k] }} />
              ))}
            </div>
            <div className="mk-bars">
              {(["ok", "no_email", "invalid", "opted_out", "duplicate"] as RecState[]).filter((k) => k === "ok" || counts[k] || showState === k).map((k) => (
                <button key={k} className={`mk-bar is-${k} ${showState === k ? "is-on" : ""}`} onClick={() => setShowState(showState === k ? "all" : k)} disabled={!counts[k]}>
                  <i className="mk-bar-dot" /><span>{STATE_LABEL[k]}</span><b>{fmtN(counts[k])}</b>
                  <small>{recs.length ? Math.round((counts[k] / recs.length) * 100) : 0}%</small>
                </button>
              ))}
              {!pending && !!recs.length && counts.ok === recs.length && <p className="mka-allok">{MkIco.check}Everyone has a valid e-mail</p>}
            </div>
          </div>
          <div className="mk-card mk-preview">
            <div className="mk-card-h"><b>{showState === "all" ? "Preview" : STATE_LABEL[showState]}</b><span className="mk-pill">{fmtN(shown.length)}</span>{showState !== "all" && <button className="mk-linkbtn" onClick={() => setShowState("all")}>Show everyone</button>}</div>
            <div className="mk-plist">
              {shown.slice(0, 60).map((r, i) => (
                <div className={`mk-prow is-${r.state}`} key={r.key} style={{ ["--i" as string]: Math.min(i, 12) } as CSSProperties}>
                  <i style={{ ["--h" as string]: hue(r.name) } as CSSProperties}>{initials(r.name)}</i>
                  <span title={[r.email || "no e-mail", r.company].filter(Boolean).join(" · ")}><b>{r.name}</b></span>
                  <small className={`mk-st is-${r.state}`}>{r.state === "ok" ? "OK" : STATE_LABEL[r.state]}</small>
                </div>
              ))}
              {!shown.length && <div className="mk-empty-sm">{MkIco.people}<span>{records.length ? "Nobody in this group." : "Nobody matches these conditions yet."}</span></div>}
              {shown.length > 60 && <p className="mk-muted">…and {fmtN(shown.length - 60)} more (export to see everyone).</p>}
            </div>
          </div>
        </aside>
        )}
      </div>

    </section>
  );
}

/** "Deal · Entered phase": which phases, and the day(s) when the operator needs them. */
function PhaseCondVal({ c, f, onPatch }: { c: Cond; f: XF; onPatch: (p: Partial<Cond>) => void }) {
  return (
    <div className="cx-phase">
      <SalesMultiFilter values={c.vals} onChange={(v) => onPatch({ vals: v })} placeholder="Which phases…" searchFrom={8} options={f.options ?? []} />
      {(c.op === "p_since" || c.op === "p_before") && <DatePicker value={c.a} onChange={(d) => onPatch({ a: d })} placeholder={c.op === "p_since" ? "Since…" : "Before…"} />}
      {c.op === "p_between" && <div className="cx-two"><DatePicker value={c.a} onChange={(d) => onPatch({ a: d })} placeholder="From" /><span>–</span><DatePicker value={c.b} onChange={(d) => onPatch({ b: d })} placeholder="To" /></div>}
    </div>
  );
}

/** The list's rules in plain words, as one flowing text: "Companies where name contains “Optica”, “papier” or “nomard”".
 *  Rules on the same field with the same "how", joined by "or", are said once with their values listed. */
type SayPart = { key: string | null; head: React.ReactNode; vals: { t: string; q: boolean; gap?: boolean }[]; tail?: React.ReactNode; tip?: string };
function MkRulesSay({ entity, root, def, fieldBy }: { entity: MkEntity; root: Root; def: MkDef; fieldBy: Map<string, XF> }) {
  const [open, setOpen] = useState(false);
  // "All / Less" only when the text is taller than three lines
  const tRef = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = tRef.current; if (!el) return;
    const check = () => { const lh = parseFloat(getComputedStyle(el).lineHeight) || 22; setLong(el.scrollHeight > lh * 3 + 4); };
    check(); const ro = new ResizeObserver(check); ro.observe(el); return () => ro.disconnect();
  });
  const low = (s: string) => `${s.charAt(0).toLowerCase()}${s.slice(1)}`;
  const day = (d: string) => { const t = d ? new Date(`${d.slice(0, 10)}T12:00:00`) : null; return t && !isNaN(+t) ? t.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : ""; };
  const part = (c: Cond): SayPart => {
    const f = fieldBy.get(c.field);
    if (!f) return { key: null, head: <span className="is-gap">a rule still to choose</span>, vals: [] };
    const lab = (v: string) => f.options?.find((o) => o.value === v)?.label ?? v;
    const who = f.src === root ? low(f.label) : `${SRC_LABEL[f.src].toLowerCase()}'s ${low(f.label)}`;
    if (f.kind === "bool") return { key: null, head: c.op === "no" ? <>not <b>{low(f.label)}</b></> : <b>{low(f.label)}</b>, vals: [] };
    if (f.kind === "phase") {
      const st = c.vals.map((v) => lab(v).split(" · ").pop()!);
      const d = (x: string) => ({ t: day(x) || "a day to pick", q: false, gap: !day(x) });
      const tail: Record<string, React.ReactNode> = { p_last30: " in the last 30 days", p_last90: " in the last 90 days", p_year: " this year", p_ever: " at some point" };
      const vals = st.length ? st.map((t) => ({ t, q: false })) : [{ t: "a phase to pick", q: false, gap: true }];
      if (c.op === "p_since" || c.op === "p_before") return { key: null, head: <>a deal entered</>, vals, tail: <> {c.op === "p_since" ? "since" : "before"} <V v={d(c.a)} /></>, tip: c.vals.map(lab).join(", ") };
      if (c.op === "p_between") return { key: null, head: <>a deal entered</>, vals, tail: <> between <V v={d(c.a)} /> and <V v={d(c.b)} /></>, tip: c.vals.map(lab).join(", ") };
      return { key: null, head: <>{c.op === "p_never" ? "no deal ever entered" : "a deal entered"}</>, vals, tail: tail[c.op], tip: c.vals.map(lab).join(", ") };
    }
    const op = OPS[f.kind].find((o) => o.value === c.op)?.label ?? c.op;
    const head = <><span className="is-f">{who}</span> {op}</>;
    if (NO_VALUE.has(c.op)) return { key: null, head, vals: [] };
    if (f.kind === "enum") return { key: `${c.field}|${c.op}`, head, vals: c.vals.length ? c.vals.map((v) => ({ t: lab(v), q: false })) : [{ t: "something to pick", q: false, gap: true }] };
    if (f.kind === "date" && c.op === "period") { const p = PERIODS.find((x) => x.key === c.a); return { key: null, head, vals: [{ t: p ? low(p.label) : "a period to pick", q: false, gap: !p }] }; }
    if (c.op === "between") {
      const a = f.kind === "date" ? day(c.a) : c.a.trim(), b = f.kind === "date" ? day(c.b) : c.b.trim();
      return { key: null, head, vals: [], tail: <> <V v={{ t: a || "…", q: false, gap: !a }} /> and <V v={{ t: b || "…", q: false, gap: !b }} /></> };
    }
    const v = c.a.trim();
    return { key: `${c.field}|${c.op}`, head, vals: [{ t: v || "a value to type", q: !!v && f.kind === "text", gap: !v }] };
  };
  /** a run of parts joined by "and" / "or"; same field + same how, joined by "or", said once */
  const run = (cs: Cond[], join: "and" | "or") => {
    const parts: SayPart[] = [];
    cs.map(part).forEach((p) => {
      const last = parts[parts.length - 1];
      if (join === "or" && p.key && last?.key === p.key && !p.vals.some((v) => v.gap) && !last.vals.some((v) => v.gap)) last.vals = [...last.vals, ...p.vals];
      else parts.push({ ...p, vals: [...p.vals] });
    });
    return parts.map((p, i) => (
      <span key={i} title={p.tip}>
        {i > 0 && <span className="is-j">{` ${join} `}</span>}
        {p.head}{p.vals.length > 0 && <> <Vals vs={p.vals} /></>}{p.tail}
      </span>
    ));
  };
  const groups = def.groups.filter((g) => g.conds.length);
  const Noun = entity === "companies" ? "Companies" : "Contacts";
  const box = (n: React.ReactNode) => (
    <div className={`mka-say ${open ? "is-open" : ""} ${long ? "is-long" : ""}`}>
      {MkIco.spark}
      <div className="mka-say-t" ref={tRef}>{n}</div>
      {long && <button type="button" onClick={() => setOpen((o) => !o)}>{open ? "Less" : "All"}</button>}
    </div>
  );
  if (!groups.length) return box(<p>All your {Noun.toLowerCase()}: no rule narrows it down yet.</p>);
  // one sentence when every group is one rule (or there is one group)
  if (groups.length === 1 || groups.every((g) => g.conds.length === 1)) {
    const cs = groups.flatMap((g) => g.conds);
    const join = groups.length === 1 ? (groups[0].match === "all" ? "and" : "or") : def.groupsMatch === "any" ? "or" : "and";
    return box(<p><b className="is-n">{Noun}</b> where {run(cs, join)}.</p>);
  }
  // several groups of several rules: one line each
  return box(<>
    <p><b className="is-n">{Noun}</b> that match {def.groupsMatch === "any" ? "any" : "every one"} of these:</p>
    <ol>{groups.map((g) => <li key={g.id}>{run(g.conds, g.match === "all" ? "and" : "or")}</li>)}</ol>
  </>);
}
/** values in a sentence: “a”, “b” or “c” (a long list ends "+ 4 more") */
function Vals({ vs }: { vs: { t: string; q: boolean; gap?: boolean }[] }) {
  const MAX = 8, shown = vs.slice(0, MAX), more = vs.length - shown.length;
  return <>{shown.map((v, i) => <span key={i}>{i > 0 && (i === shown.length - 1 && !more ? " or " : ", ")}<V v={v} /></span>)}{more > 0 && <span className="is-more" title={vs.slice(MAX).map((v) => v.t).join(", ")}> or {more} more</span>}</>;
}
function V({ v }: { v: { t: string; q: boolean; gap?: boolean } }) {
  return <span className={`is-v ${v.gap ? "is-gap" : ""}`}>{v.t}</span>;
}

/** "Pipeline · Stage" options: the stage as the label, the pipeline as its heading (the trigger shows "Lead"). */
const stageOpts = (opts: { value: string; label: string }[] = []) =>
  opts.map((o) => { const k = o.label.lastIndexOf(" · "); return k > 0 ? { value: o.value, label: o.label.slice(k + 3), group: o.label.slice(0, k) } : o; });
const SRC_ICO: Record<Src, React.ReactNode> = { contact: MkIco.user, company: MkIco.building, deal: MkIco.deal };

/** One condition: the lead word ("Where / and / or"), then one white bar — what · how · value — and ×. */
function MkCondRow({ c, i, f, fieldBy, fieldOptions, onPatch, onDrop, lead }: {
  c: Cond; i: number; f: XF | undefined; fieldBy: Map<string, XF>; fieldOptions: { value: string; label: string; group?: string }[];
  onPatch: (p: Partial<Cond>) => void; onDrop: () => void; lead?: React.ReactNode;
}) {
  const phase = f?.kind === "phase";
  const noVal = !!f && !phase && NO_VALUE.has(c.op);
  const ready = !f || condReady(f, c);
  const opts = f && (f.kind === "enum" || phase) ? stageOpts(f.options) : f?.options ?? [];
  return (
    <div className={`cx-cond has-lead ${f ? `is-${f.src}` : ""} ${ready ? "" : "is-incomplete"} ${phase ? "is-phase" : ""}`} style={{ ["--i" as string]: i } as CSSProperties}>
      {lead ?? <span className="mka-lead">Where</span>}
      <div className={`cx-bar ${noVal ? "is-noval" : ""} ${f ? "" : "is-nofield"}`}>
        <div className="cx-cond-field">
          <span className={`cx-src is-${f?.src ?? "none"}`} title={f ? `About the ${SRC_LABEL[f.src].toLowerCase()}` : undefined}>{f ? SRC_ICO[f.src] : MkIco.search}</span>
          <SalesMultiFilter single values={c.field ? [c.field] : []} placeholder="Choose what to look at…" searchFrom={6} options={fieldOptions}
            onChange={(v) => { const nf = fieldBy.get(v[0]); if (nf) onPatch({ field: nf.key, op: DEFAULT_OP[nf.kind], vals: [], a: nf.kind === "date" ? "this_year" : "", b: "" }); }} />
        </div>
        {f && phase && (
          <>
            <div className={`cx-cond-op ${c.vals.length ? "" : "is-need"}`}>
              <SalesMultiFilter values={c.vals} onChange={(v) => onPatch({ vals: v })} placeholder="Which phases…" searchFrom={8} options={opts} />
            </div>
            <div className="cx-cond-val cx-when">
              <SalesMultiFilter single values={[c.op]} placeholder="When" searchFrom={99} options={OPS.phase} onChange={(v) => v[0] && onPatch({ op: v[0] })} />
              {(c.op === "p_since" || c.op === "p_before") && <DatePicker value={c.a} onChange={(d) => onPatch({ a: d })} placeholder="Pick a day" />}
              {c.op === "p_between" && <div className="cx-two"><DatePicker value={c.a} onChange={(d) => onPatch({ a: d })} placeholder="From" /><span>–</span><DatePicker value={c.b} onChange={(d) => onPatch({ b: d })} placeholder="To" /></div>}
            </div>
          </>
        )}
        {f && !phase && (
          <div className="cx-cond-op">
            <SalesMultiFilter single values={[c.op]} placeholder="How" searchFrom={99} options={OPS[f.kind]} onChange={(v) => v[0] && onPatch({ op: v[0] })} />
          </div>
        )}
        {f && !phase && !noVal && (
          <div className={`cx-cond-val ${ready ? "" : "is-need"}`}>
            {f.kind === "enum" ? (
              <SalesMultiFilter values={c.vals} onChange={(v) => onPatch({ vals: v })} placeholder="Choose…" searchFrom={8} options={opts} />
            ) : f.kind === "date" && c.op === "period" ? (
              <SalesMultiFilter single values={[c.a]} onChange={(v) => v[0] && onPatch({ a: v[0] })} placeholder="Period" searchFrom={99}
                options={PERIODS.filter((p) => p.key !== "all" && p.key !== "custom").map((p) => ({ value: p.key, label: p.label, group: p.group }))} />
            ) : f.kind === "date" ? (
              <div className="cx-two"><DatePicker value={c.a} onChange={(d) => onPatch({ a: d })} placeholder="From" /><span>–</span><DatePicker value={c.b} onChange={(d) => onPatch({ b: d })} placeholder="To" /></div>
            ) : c.op === "between" ? (
              <div className="cx-two"><NumInput type="number" value={c.a} onChange={(e) => onPatch({ a: e.target.value })} placeholder="From" /><span>–</span><NumInput type="number" value={c.b} onChange={(e) => onPatch({ b: e.target.value })} placeholder="To" /></div>
            ) : (
              <input className="cx-input" type={f.kind === "number" ? "number" : "text"} value={c.a} onChange={(e) => onPatch({ a: e.target.value })} placeholder={f.kind === "number" ? "A number" : "Type a value"} />
            )}
          </div>
        )}
      </div>
      <button className="cx-cond-x" onClick={onDrop} aria-label="Remove condition" title="Remove this condition">×</button>
    </div>
  );
}

/* ═══════════════════════════ the sender (runs in this tab) ═══════════════════════════ */
type Runner = {
  running: string | null; banner: { tone: "live" | "warn"; text: string } | null;
  start: (c: MkCampaign) => Promise<string | null>; pause: (c: MkCampaign) => Promise<void>; resume: (c: MkCampaign) => Promise<void>;
};
/** Turns a campaign's recipients into queued rows (and the ones who won't get it into skipped rows, with the reason). */
async function queueCampaign(c: MkCampaign, recs: Recipient[]): Promise<string | null> {
  const rows = recs.map((r) => ({
    campaign_id: c.id, contact_id: r.contactId, email: r.email || "(none)", name: r.name, merge: r.merge,
    status: r.state === "ok" ? "queued" : "skipped", error: r.state === "ok" ? null : STATE_LABEL[r.state],
  }));
  // one row per address: skipped people without an e-mail get a unique placeholder so the unique index holds
  const seen = new Set<string>();
  const uniq = rows.filter((r) => { const k = r.email.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .map((r, i) => (r.email === "(none)" ? { ...r, email: `(none-${i})` } : r));
  for (let i = 0; i < uniq.length; i += 500) {
    const { error } = await supabase.from("marketing_sends").insert(uniq.slice(i, i + 500));
    if (error && !/duplicate|unique/i.test(error.message)) return error.message;
  }
  const ok = recs.filter((r) => r.state === "ok").length;
  await supabase.from("marketing_campaigns").update({
    status: "sending", started_at: new Date().toISOString(),
    stats: { total: ok, queued: ok, sent: 0, failed: 0, skipped: uniq.length - ok }, updated_at: new Date().toISOString(),
  }).eq("id", c.id);
  return null;
}
async function refreshStats(cid: string) {
  const { rows } = await mkAll<{ status: string }>("marketing_sends", "status", (q) => q.eq("campaign_id", cid));
  const s = { total: 0, queued: 0, sent: 0, failed: 0, skipped: 0 } as Record<string, number>;
  rows.forEach((r) => { if (r.status === "skipped") s.skipped++; else { s.total++; s[r.status === "claimed" ? "queued" : r.status] = (s[r.status === "claimed" ? "queued" : r.status] ?? 0) + 1; } });
  await supabase.from("marketing_campaigns").update({ stats: s, updated_at: new Date().toISOString() }).eq("id", cid);
  return s;
}
function useCampaignRunner({ campaigns, eng, w, lists, members, optOut, me, onChange }: {
  campaigns: MkCampaign[]; eng: MkEngine | null; w: MkWorld | null; lists: MkList[]; members: Map<string, string[]>; optOut: Set<string>;
  me: { id: string | null; email: string }; onChange: () => Promise<void>;
}): Runner {
  const [running, setRunning] = useState<string | null>(null);
  const [banner, setBanner] = useState<Runner["banner"]>(null);
  const live = useRef({ campaigns, eng, w, lists, members, optOut, me, onChange });
  live.current = { campaigns, eng, w, lists, members, optOut, me, onChange };
  const busy = useRef(false);
  const sentToday = useRef<number | null>(null);
  const waitUntil = useRef(0);

  const recipientsFor = (c: MkCampaign): Recipient[] | null => {
    const { eng: e, w: ww, lists: ls, members: mm, optOut: oo } = live.current;
    const l = ls.find((x) => x.id === c.list_id);
    if (!e || !ww || !l) return null;
    return e.recipients(l.entity, listRecords(e, ww, l, mm, l.id), l.definition?.who ?? "all", oo);
  };

  const step = async () => {
    if (busy.current) return;
    const { campaigns: cs, me: m } = live.current;
    if (!m.id) return;
    if (Date.now() < waitUntil.current) return;
    busy.current = true;
    try {
      // a scheduled campaign whose time has come starts now (needs the recipients, so only once the data is loaded)
      // (an automatic series' campaigns are sent by the server — never by a tab)
      const due = cs.find((c) => c.status === "scheduled" && !c.server_send && c.scheduled_at && new Date(c.scheduled_at).getTime() <= Date.now());
      if (due) {
        const recs = recipientsFor(due);
        if (recs) { await queueCampaign(due, recs); await live.current.onChange(); }
        return;
      }
      const c = cs.find((x) => x.status === "sending" && !x.server_send);
      if (!c) { setRunning(null); setBanner(null); return; }
      setRunning(c.id);
      // the day's allowance of the mailbox (Exchange: 10,000 recipients a day) — keep a margin
      if (sentToday.current == null) {
        const since = new Date(); since.setHours(0, 0, 0, 0);
        const { rows } = await mkAll<any>("marketing_sends", "id", (q) => q.eq("status", "sent").eq("claimed_by", m.id).gte("sent_at", since.toISOString()));
        sentToday.current = rows.length;
      }
      if (sentToday.current >= PROVIDER.perDay * 0.95) {
        setBanner({ tone: "warn", text: `Daily sending limit reached for your mailbox (${fmtN(PROVIDER.perDay)} recipients a day). “${c.name}” carries on tomorrow.` });
        waitUntil.current = Date.now() + 30 * 60 * 1000; return;
      }
      // rows somebody claimed but never finished (tab closed mid-send) go back to the queue
      await supabase.from("marketing_sends").update({ status: "queued", claimed_by: null, claimed_at: null })
        .eq("campaign_id", c.id).eq("status", "claimed").lt("claimed_at", new Date(Date.now() - 3 * 60 * 1000).toISOString());
      const { data: next } = await supabase.from("marketing_sends").select("*").eq("campaign_id", c.id).eq("status", "queued").order("created_at").limit(1);
      const row = ((next ?? []) as MkSend[])[0];
      if (!row) {
        const { data: open } = await supabase.from("marketing_sends").select("id").eq("campaign_id", c.id).eq("status", "claimed").limit(1);
        if (!(open ?? []).length) {
          const s = await refreshStats(c.id);
          await supabase.from("marketing_campaigns").update({ status: "sent", finished_at: new Date().toISOString(), stats: s }).eq("id", c.id);
          setBanner({ tone: "live", text: `“${c.name}” is sent: ${fmtN(s.sent)} delivered to the mail server, ${fmtN(s.failed)} failed.` });
          await live.current.onChange();
        }
        return;
      }
      // claim it, so another open tab doesn't send it too
      const { data: claimed } = await supabase.from("marketing_sends").update({ status: "claimed", claimed_by: m.id, claimed_at: new Date().toISOString() })
        .eq("id", row.id).eq("status", "queued").select("id");
      if (!(claimed ?? []).length) return;
      const footerMail = c.from_mailbox || m.email;
      const mail = buildMail(c, row, { tracking: await trackingReady(), from: footerMail ?? "" });
      const res = await sendMailVia(c.sender_account, {
        to: [row.email], subject: mail.subject, html: mail.html,
        from: c.from_mailbox || null, replyTo: c.reply_to || null, ref: `campaign:${c.id}`,
      });
      if (res.ok) {
        sentToday.current = (sentToday.current ?? 0) + 1;
        if (res.pace) waitUntil.current = Date.now() + res.pace * 1000;          // IONOS: 500 e-mails an hour
        await supabase.from("marketing_sends").update({ status: "sent", sent_at: new Date().toISOString(), message_id: res.messageId ?? null, error: null }).eq("id", row.id);
      } else if (res.needsMailPermission) {
        // nothing will go out until Outlook is connected with mail: stop and say so
        await supabase.from("marketing_sends").update({ status: "queued", claimed_by: null, claimed_at: null }).eq("id", row.id);
        await supabase.from("marketing_campaigns").update({ status: "paused" }).eq("id", c.id);
        setBanner({ tone: "warn", text: "Your Outlook connection can't send mail yet. Connect Outlook again “with mail” (Calendar settings), then resume the campaign." });
        await live.current.onChange();
        return;
      } else if (res.retryAfter || isThrottle(res.error)) {
        await supabase.from("marketing_sends").update({ status: "queued", claimed_by: null, claimed_at: null }).eq("id", row.id);
        const secs = res.retryAfter || 60;
        waitUntil.current = Date.now() + secs * 1000;
        setBanner({ tone: "warn", text: `The mail server asked us to slow down — waiting ${secs} s before the next e-mail.` });
        return;
      } else if (isTransientMail(res.error) && !/^Retried/.test(String(row.error ?? ""))) {
        // a Microsoft server error: back in the queue once, a little later
        await supabase.from("marketing_sends").update({ status: "queued", claimed_by: null, claimed_at: null, error: `Retried after: ${String(res.error).slice(0, 300)}` }).eq("id", row.id);
        waitUntil.current = Date.now() + 20_000;
        setBanner({ tone: "warn", text: "Outlook answered with a server error — trying that e-mail again in 20 s." });
        return;
      } else {
        await supabase.from("marketing_sends").update({ status: "failed", error: res.error ?? "Failed" }).eq("id", row.id);
      }
      const done = (c.stats.sent ?? 0) + (c.stats.failed ?? 0) + 1;
      setBanner({ tone: "live", text: `Sending “${c.name}” — ${fmtN(Math.min(done, c.stats.total ?? done))} of ${fmtN(c.stats.total ?? 0)}. Keep this tab open; it sends about ${res.pace ? Math.round(60 / res.pace) : PROVIDER.perMinute} e-mails a minute.` });
      if (done % 10 === 0) { await refreshStats(c.id); await live.current.onChange(); }
    } finally { busy.current = false; }
  };

  useEffect(() => {
    const t = window.setInterval(() => { void step(); }, Math.ceil(60000 / PROVIDER.perMinute) + 100);
    return () => window.clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    running, banner,
    start: async (c) => {
      const recs = recipientsFor(c);
      if (!recs) return "The list of this campaign can't be read.";
      if (!recs.some((r) => r.state === "ok")) return "Nobody on this list can receive it.";
      const e = await queueCampaign(c, recs);
      await live.current.onChange();
      return e;
    },
    pause: async (c) => { await supabase.from("marketing_campaigns").update({ status: "paused" }).eq("id", c.id); await refreshStats(c.id); await live.current.onChange(); },
    resume: async (c) => { await supabase.from("marketing_campaigns").update({ status: "sending", finished_at: null }).eq("id", c.id); await live.current.onChange(); },
  };
}

/* ═══════════════════════════ Unsubscribes ═══════════════════════════ */
function UnsubsTab({ unsubs, w, missing, onChange, q }: { unsubs: MkUnsub[]; w: MkWorld; missing: boolean; onChange: () => Promise<void>; q: string }) {
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [bulk, setBulk] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const have = useMemo(() => new Set(unsubs.map((u) => u.email.toLowerCase())), [unsubs]);
  const contactBy = useMemo(() => { const m = new Map<string, Contact>(); w.contacts.forEach((c) => { const e = String(c.email ?? "").trim().toLowerCase(); if (e) m.set(e, c); }); return m; }, [w.contacts]);
  const add = async (list: string[], source: "manual" | "import", why: string | null) => {
    const clean = [...new Set(list.map((x) => x.trim().toLowerCase()).filter((x) => EMAIL_RE.test(x) && !have.has(x)))];
    if (!clean.length) { setMsg({ tone: "err", text: "No new valid e-mail addresses." }); return; }
    for (let i = 0; i < clean.length; i += 500) {
      const { error } = await supabase.from("marketing_unsubscribes").insert(clean.slice(i, i + 500).map((e) => ({ email: e, reason: why, source })));
      if (error && !/duplicate|unique/i.test(error.message)) { setMsg({ tone: "err", text: error.message }); return; }
    }
    // the matching contacts are marked too (their consent is withdrawn)
    const ids = clean.map((e) => contactBy.get(e)?.id).filter(Boolean) as string[];
    for (let i = 0; i < ids.length; i += 200) await supabase.from("contacts").update({ marketing_opt_out: true }).in("id", ids.slice(i, i + 200));
    setMsg({ tone: "ok", text: `${fmtN(clean.length)} address${clean.length === 1 ? "" : "es"} won't get campaigns any more.` });
    setEmail(""); setReason(""); setBulk("");
    await onChange();
  };
  const remove = async (u: MkUnsub) => {
    await supabase.from("marketing_unsubscribes").delete().eq("id", u.id);
    const c = contactBy.get(u.email.toLowerCase());
    if (c?.id) await supabase.from("contacts").update({ marketing_opt_out: false }).eq("id", c.id);
    await onChange();
  };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const text = await f.text();
    setBulk((text.match(/[^\s@,;<>"']+@[^\s@,;<>"']+\.[a-z]{2,}/gi) ?? []).join("\n"));
  };
  const nq = norm(q);
  const shown = unsubs.filter((u) => !nq || norm(`${u.email} ${u.reason ?? ""}`).includes(nq));
  return (
    <div className="mk-unsubs">
      <div className="mk-unsub-add">
        <div className="mk-card">
          <div className="mk-card-h"><span className="mk-card-ico">{MkIco.shield}</span><b>Add an address</b><em>Someone asked to stop receiving campaigns (by reply, phone…)</em></div>
          <div className="mk-unsub-form">
            <input className="cx-input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />
            <input className="cx-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" />
            <button className="mk-btn is-primary" disabled={missing || !email.trim()} onClick={() => void add([email], "manual", reason.trim() || null)}>Add</button>
          </div>
        </div>
        <div className="mk-card">
          <div className="mk-card-h"><span className="mk-card-ico">{MkIco.dl}</span><b>Import many</b><em>Paste addresses or load a CSV / text file — every e-mail found in it is added</em></div>
          <textarea className="mk-bulk" value={bulk} onChange={(e) => setBulk(e.target.value)} placeholder={"one@company.com\nother@company.com"} rows={4} />
          <div className="mk-unsub-form">
            <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
            <button className="mk-btn is-ghost" onClick={() => fileRef.current?.click()}>Load a file…</button>
            <span className="mk-grow" />
            <button className="mk-btn is-primary" disabled={missing || !bulk.trim()} onClick={() => void add(bulk.split(/[\s,;]+/), "import", "Imported")}>Import {fmtN((bulk.match(/@/g) ?? []).length)}</button>
          </div>
        </div>
        {msg && <span className={`mk-msg is-${msg.tone}`}>{msg.text}</span>}
      </div>
      <div className="mk-card mk-unsub-list">
        <div className="mk-pg-tools"><b className="mk-pg-tt">Unsubscribed</b><span className="mk-pill">{fmtN(q ? shown.length : unsubs.length)}</span>{q && <em className="mka-of">of {fmtN(unsubs.length)}</em>}</div>
        <div className="mk-thead"><span>Address</span><span /></div>
        <div className="mk-pg-rows">
          {shown.map((u) => {
            const c = contactBy.get(u.email.toLowerCase());
            return (
              <div key={u.id} className="mk-pg-row">
                <i style={{ ["--h" as string]: hue(u.email) } as CSSProperties}>{initials(c ? fullName(c) : u.email)}</i>
                <span><b>{u.email}</b><em>{c ? fullName(c) : "not in your contacts"}{u.reason ? ` · ${u.reason}` : ""} · {u.source} · {fmtWhen(u.created_at)}</em></span>
                <MkConfirm label="×" className="is-icon" ask="Allow campaigns again?" yes="Remove" onYes={() => void remove(u)} />
              </div>
            );
          })}
          {!shown.length && <div className="mk-empty-sm">{MkIco.shield}<span>{q ? "Nobody matches that search." : "Nobody has unsubscribed yet — addresses added here never get campaigns."}</span></div>}
        </div>
      </div>
    </div>
  );
}
