/* eslint-disable @typescript-eslint/no-explicit-any */
import DatePicker from "../../framework/DatePicker";
import { nowMs, setAsOf, todayIso as asOfToday, useAsOf } from "../../framework/asOf";
import { Fragment, useState, useEffect, useLayoutEffect, useMemo, useRef, type PointerEvent as RPointerEvent, type KeyboardEvent as RKeyboardEvent, type DragEvent as RDragEvent, type ReactNode } from "react";
import { supabase } from "../../api/supabase";
import NewClientForm from "./NewClientForm";
import ClientWorkspace, { CompanyLogo, ClientStatusPicker, isActive, noteLines, renewalOf, lineStartOf, lineAnnual, lineAnnualLast, lineContractValue, lineOneTime, type Line } from "./ClientWorkspace";
import Select from "../../framework/Select";
import { PageLoader } from "../../framework/AppLayout";
import {
  useClientsData, loadCsData, setClientOwners, saveClientHealth, saveUpsell, deleteUpsell, freezeArr,
  saveCsSettings, setClientCadence, logClientContact, createClientFollowUp, generateContactTasks,
  convertUpsellToDeal, CS_REASONS, UPSELL_STATUSES, NEEDS_CS, MOTION_LABEL,
  cadenceOf, setClientPriority, CS_PRIORITIES, loadCsAuto, saveCsTemplate, deleteCsTemplate, saveCsSequence, deleteCsSequence, setCsRun,
  uploadCsFile, removeCsFile, runCsSequences, testCsTemplate, launchCsCampaign, loadTeamMailboxes, CS_TAGS, fillCsTags, renderCsEmail, cleanCsBody, NEEDS_AUTO,
  csVariantFor, inspectCsFile, previewCsAttachment, saveCsFolder, deleteCsFolder, moveCsTemplate, setClientsCadence, type CsFolder, loadPdfjs, csFileBlob, csUnderEdit, csPatchOf, csLineBox, csStalePatch, CS_PATCH_V, type CsEdit, type CsRgb, type CsPatch, type CsAttachment, type CsVariant, type CsVariantAudience,
  type CsData, type CsUpsell, type CsHealthStatus, type RevenueEvent,
  type CsPriority, type CsAuto, type CsTemplate, type CsSequence, type CsRun, type CsStep, type CsMailLog,
} from "./useClientsData";
import SalesMultiFilter from "../sales/sales/SalesMultiFilter";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { useUrlPanel, urlParam } from "../../framework/urlPanel";
import ContractsBoard from "./ContractsBoard";
import { listEmployees, type Employee } from "../companies/companiesApi";
import { loadProducts, loadServices, type Product as CatProduct, type Service as CatService } from "../settings/catalogApi";
import { projectValue, signedOf, legacyRoleMap, resolvedLinesOf, roleCounts, roleNameOf, lineRate, projectStatusOf, PROJECT_STATUS_LABEL, type Client, type ClientStatus, type Project, type ProjectType } from "./clientsTypes";
import ActionsMenu, { AM_ICON } from "../../framework/ActionsMenu";
import { downloadBlob, tableToXlsx, type ExportCell } from "../../framework/exportFile";
import { ClientImport } from "../contacts/ContactImport";
import { FilterBar, FilterChips, applyView, emptyView, useSavedViews, useStoredView, BulkBar, BulkCheck, useBulkSelection, type BulkAction, type FField, type SavedView } from "../companies/CompaniesPage";
import { PicOr } from "../../framework/avatars";
import { loadPrefs, savePref, pagedAll } from "../companies/companiesApi";
import { countryLabel } from "../contacts/contactProfile";
import { ensureRenewalDeals, createTracking, setTrackingOwner } from "../sales/sales/salesApi";
import { loadPipeline } from "../settings/pipelineApi";
import "../companies/CompaniesPage.css";
import "./ClientsPage.css";
import "./ClientsModern.css";
import "../projects/ProjectsPage.css";
import "../projects/ProjectsModern.css";
import "./CsModern.css";
import { useNavSection, useClientEdit } from "../../framework/pageAccess";
import LinkPopover, { captureLinkTarget, placeLink, type LinkTarget } from "../../framework/LinkPopover";
import { CsCampaignBoard } from "./CsCampaigns";
import { CsAudiencesView, csAudienceApply, loadCsAudiences, type CsAudienceRec } from "./CsAudiences";
import CsFlowEditor, { CsFlowCalendar, flowOf, flowEmails, flowStats, flowHere, flowHasBranches, flowCount, flowDays, FIELD_CHIP, FIELD_GROUPS, type CsFlowNode } from "./CsFlow";
import { NumInput } from "../../framework/NumInput";
import { CsOfferMatrix, OfferRuleChips } from "./CsOfferMatrix";
import { useCsOfferings, offersOf, offersFit, csOfferingName, type CsOffering } from "./csOfferings";
import { ColumnHead } from "../../framework/ColumnHead";
import { useDealPhaseIndex, usePhaseOptions } from "../../api/dealPhaseIndex";

/** every row of the contact history, newest first — one read only returns the first 1000 rows (the API's cap), so it reads page by page */
/**
 * Every row of a table (optionally only where `col` is one of `ids`, asked in chunks so the address stays short):
 * page after page — the API gives at most 1,000 rows a call — and every call retried. A chunk that failed used to
 * be skipped quietly, and its clients' people dropped out of the e-mails. `bad.n` counts what still couldn't be read.
 */
async function csRows(table: string, cols: string, bad: { n: number }, col?: string, ids?: string[], size = 150): Promise<any[]> {
  const one = (part?: string[]) => pagedAll<any>((count) => {
    let q = supabase.from(table).select(cols, count ? { count: "exact" } : undefined);
    if (col && part) q = q.in(col, part);
    return q.order("id");
  }, "every").catch(() => pagedAll<any>((count) => {
    let q = supabase.from(table).select(cols, count ? { count: "exact" } : undefined);
    if (col && part) q = q.in(col, part);
    return q.order("id");
  }, "every")).catch((e) => { bad.n += 1; console.warn(`[cs] ${table} could not be read in full:`, e?.message ?? e); return [] as any[]; });
  if (!col) return one();
  const parts = Array.from({ length: Math.ceil((ids ?? []).length / size) }, (_, i) => ids!.slice(i * size, i * size + size));
  return (await Promise.all(parts.map((p) => one(p)))).flat();
}
async function allContactLogs(cols: string): Promise<{ data: any[] | null; error: any }> {
  const out: any[] = [];
  for (let from = 0; from < 200000;) {
    const r = await supabase.from("client_contacts_log").select(cols).order("contacted_at", { ascending: false }).order("id", { ascending: true }).range(from, from + 999);
    if (r.error) return { data: out.length ? out : null, error: r.error };
    const rows = (r.data ?? []) as any[];
    if (!rows.length) break;
    out.push(...rows); from += rows.length;
  }
  return { data: out, error: null };
}

// Re-export shared types & helpers from their new home so existing imports
// elsewhere (e.g. ./ClientsPage) keep working unchanged.
export * from "./clientsTypes";

/** Everything the client popup knows, one row per client — what the KPIs, filters and cards read. */
/** "Acme Iberia, S.L." → "acme iberia": to match a client with its CRM company by name. */
const bareName = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim()
  .replace(/\s(s\s?l\s?u?|s\s?a\s?u?|slp|sll|sccl|scp|cb|ab|gmbh|ltd|llc|inc|bv|srl|spa|sas|sarl|plc|ag|nv)$/, "").trim();

interface ClientRow {
  c: Client; name: string; services: string[]; consultants: string[];
  /** The company's website (for its logo), and whether another client looks like the same one. */
  website: string; dupOf: string | null;
  /** "Active" or "Churned". */
  status: string;
  city: string; country: string; sector: string;
  projects: number; openProjects: number; projectsValue: number; openValue: number;
  signed: number; used: number; delivered: number;
  recurring: number; contract: number; oneTime: number; products: string[]; activeProducts: number;
  nextRenewal: string | null; firstSigned: string | null; lastContact: string | null; daysSince: number | null; health: string;
  openTasks: number; lateTasks: number;
  /** What its products were worth in their last running day — shown on top only when just churned clients are listed. */
  recurringLast: number; contractLast: number; productsLast: number;
}
interface Kpi { key: string; label: string; icon: string; tone?: string; calc: (rs: ClientRow[]) => { v: string; unit?: string; sub?: string; bar?: number } }
const KPI_ICONS: Record<string, string> = {
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  briefcase: "M20 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2zM16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16",
  euro: "M4 10h12M4 14h9M19 6a7.7 7.7 0 0 0-5.2-2A7.9 7.9 0 0 0 6 12c0 4.4 3.5 8 7.8 8 2 0 3.8-.8 5.2-2",
  repeat: "m17 1 4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3",
  contract: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5",
  cal: "M19 4H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zM16 2v4M8 2v4M3 10h18",
  pulse: "M22 12h-4l-3 9L9 3l-3 9H2",
  tasks: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  box: "M3 7l9-4 9 4-9 4-9-4zM3 7v10l9 4 9-4V7M12 11v10",
  check: "M20 6 9 17l-5-5",
};
const sum = (rs: ClientRow[], f: (r: ClientRow) => number) => rs.reduce((t, r) => t + f(r), 0);
const eurN = (n: number) => Math.round(n).toLocaleString();
const KPIS: Kpi[] = [
  { key: "clients", label: "Clients", icon: "users", tone: "mint", calc: (rs) => ({ v: String(rs.length), sub: `${rs.filter((r) => r.activeProducts > 0).length} with running products` }) },
  { key: "recurring", label: "Recurring", icon: "repeat", tone: "teal", calc: (rs) => ({ v: eurN(sum(rs, (r) => r.recurring)), unit: "€ / yr", sub: `${rs.filter((r) => r.recurring > 0).length} clients subscribed` }) },
  { key: "contract", label: "Sales contracts", icon: "contract", tone: "gold", calc: (rs) => ({ v: eurN(sum(rs, (r) => r.contract)), unit: "€", sub: `${sum(rs, (r) => r.activeProducts)} signed products` }) },
  { key: "oneTime", label: "One-time fees", icon: "euro", calc: (rs) => ({ v: eurN(sum(rs, (r) => r.oneTime)), unit: "€", sub: "one-offs and set-up" }) },
  { key: "products", label: "Active products", icon: "box", calc: (rs) => ({ v: String(sum(rs, (r) => r.activeProducts)), sub: `${rs.filter((r) => r.activeProducts > 0).length} clients` }) },
  { key: "renewals", label: "Renewals · 90 days", icon: "cal", calc: (rs) => { const lim = nowMs() + 90 * 864e5; const xs = rs.filter((r) => r.nextRenewal && new Date(r.nextRenewal).getTime() <= lim); return { v: String(xs.length), sub: xs.length ? xs.slice(0, 2).map((r) => r.name).join(", ") + (xs.length > 2 ? "…" : "") : "nothing due" }; } },
  { key: "quiet", label: "No contact 60+ days", icon: "pulse", tone: "coral", calc: (rs) => { const xs = rs.filter((r) => r.daysSince == null || r.daysSince > 60); return { v: String(xs.length), sub: `of ${rs.length} clients`, bar: rs.length ? (xs.length / rs.length) * 100 : 0 }; } },
  { key: "tasks", label: "Open tasks", icon: "tasks", tone: "gold", calc: (rs) => ({ v: String(sum(rs, (r) => r.openTasks)), sub: `${sum(rs, (r) => r.lateTasks)} late` }) },
];
const KPI_DEFAULT = ["clients", "recurring", "contract", "renewals"];
const COL_DEFAULT = ["products", "recurring", "contract", "nextRenewal", "lastContact", "openTasks"];
const MONEY_COLS = new Set(["projectsValue", "openValue", "recurring", "contract", "oneTime"]);
/** Column names short enough for a narrow list (the full name stays in the header's tooltip). */
const HEAD_SHORT: Record<string, string> = {
  projectsValue: "Projects €", openValue: "Open €", openProjects: "Open", contract: "Contract", lastContact: "Contacted",
  oneTime: "One-time", activeProducts: "Products", nextRenewal: "Renewal", firstSigned: "Since", openTasks: "Tasks", lateTasks: "Late",
};
const HEALTH: Record<string, string> = { ok: "Healthy", warn: "Getting quiet", bad: "Neglected", none: "No contact yet" };

/** What the clients' popups show, from the last visit: the page draws at once and refreshes quietly. */
let EXTRA_CACHE: any = null;

export function ClientList({
  clients, projects, projectTypes, onNew, onOpen, onDelete, onSetStatus, usage, units, loaded = true, colsSignal = 0, linesRev = 0, toolsSlot = null,
}: {
  /** Marks a client active or churned, from its row. */
  onSetStatus?: (c: Client, status: ClientStatus, opts: { at?: string | null; reason?: string | null; stopProducts?: boolean }) => Promise<string | null>;
  /** Where the search, filters, sort and layout switch go (the page's dark header); in the list itself when not given. */
  toolsSlot?: HTMLElement | null;
  /** Changes when a client's signed products change (one deleted in its popup): the figures are read again. */
  linesRev?: number;
  /** Changes when the Actions menu asks for the columns editor. */
  colsSignal?: number;
  /** False while the page's first load runs: the loading scene shows instead. */
  loaded?: boolean;
  clients: Client[];
  projects: Project[];
  projectTypes: ProjectType[];
  onNew: () => void;
  onOpen: (c: Client) => void;
  onDelete?: (c: Client, projectCount: number) => void;
  usage: Record<string, { planned: number; done: number }>;
  units: Record<string, "hour" | "day">;
}) {
  void units;
  const canEdit = useClientEdit();
  const [q, setQ] = useState("");
  const [view, setView] = useStoredView("np-clients-view", emptyView());
  const [savedViews, setSavedViews] = useSavedViews("clientViews");
  const [filtersOpenTick, setFiltersOpenTick] = useState(0);
  const [layout, setLayout] = useState<"grid" | "list">(() => { try { return localStorage.getItem("cl.view") === "list" ? "list" : "grid"; } catch { return "grid"; } });
  const setLayoutP = (v: "grid" | "list") => { setLayout(v); try { localStorage.setItem("cl.view", v); } catch { /* private mode */ } };
  /** The figures on top: one card per slot; a slot with two keys alternates on click. */
  const [slots, setSlots] = useState<string[][]>(KPI_DEFAULT.map((k) => [k]));
  const [shownAlt, setShownAlt] = useState<Record<number, number>>({});
  const [kpiEdit, setKpiEdit] = useState(false);
  const [slotEdit, setSlotEdit] = useState<{ i: number; top: number; left: number } | null>(null);
  const [cols, setCols] = useState<string[]>(COL_DEFAULT);
  const [colEdit, setColEdit] = useState(false);
  const [dragCol, setDragCol] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  useEffect(() => { if (colsSignal) { setColEdit(true); setLayoutP("list"); } }, [colsSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadPrefs().then((p) => { if (Array.isArray(p.clientColumns) && p.clientColumns.length) setCols(p.clientColumns); }).catch(() => {}); }, []);
  const saveCols = (next: string[]) => { setCols(next); savePref("clientColumns", next).catch(() => {}); };
  const known = (k: string) => KPIS.some((x) => x.key === k);
  /** Your saved figures, so the cards don't draw with the defaults and then swap. */
  const [prefsReady, setPrefsReady] = useState(false);
  useEffect(() => {
    loadPrefs().then((p) => {
      if (Array.isArray(p.clientKpiSlots) && p.clientKpiSlots.length) {
        const xs = (p.clientKpiSlots as string[][]).map((sl) => (Array.isArray(sl) ? sl.filter(known).slice(0, 2) : [])).filter((sl) => sl.length);
        if (xs.length) setSlots(xs);
      } else if (Array.isArray(p.clientKpis) && p.clientKpis.length) {
        const xs = (p.clientKpis as string[]).filter(known).map((k) => [k]);
        if (xs.length) setSlots(xs);
      }
    }).catch(() => {}).finally(() => setPrefsReady(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const saveSlots = (next: string[][]) => {
    const clean = next.map((sl) => sl.filter(Boolean).slice(0, 2)).filter((sl) => sl.length);
    if (!clean.length) return;
    setSlots(clean);
    savePref("clientKpiSlots", clean).catch(() => {});
  };
  const inSlots = (k: string) => slots.some((sl) => sl.includes(k));
  const toggleKpi = (k: string) => {
    if (inSlots(k)) saveSlots(slots.map((sl) => sl.filter((x) => x !== k)));
    else if (slots.length < 6) saveSlots([...slots, [k]]);
  };
  const setSlot = (i: number, primary: string, alternate: string) => {
    saveSlots(slots.map((sl, j) => (j === i ? [primary, alternate].filter((x, n, arr) => x && arr.indexOf(x) === n) : sl)));
    setShownAlt((x) => ({ ...x, [i]: 0 }));
  };


  // Resolve team member ids → names for the consultant filter (laid-off people aren't offered).
  const [people, setPeople] = useState<Record<string, string>>({});
  useEffect(() => {
    supabase.functions.invoke("manage-users", { body: { action: "list" } }).then(({ data }: any) => {
      const out: Record<string, string> = {};
      ((data?.users ?? []) as any[]).forEach((u) => {
        out[u.id] = [u.first_name, u.last_name].filter(Boolean).join(" ") || u.username || u.email || "—";
      });
      setPeople(out);
    }).catch(() => {});
  }, []);
  const personName = (id: string, fb?: string) => people[id] || (fb && fb !== "—" ? fb : "") || "Unknown";

  // what the client popup shows, for every client at once. Read as soon as the page opens (not after the
  // clients), all in two rounds; the companies named like a client (only for search) come afterwards, quietly.
  type Extra = { lines: Line[]; last: Record<string, string>; tasks: Record<string, { open: number; late: number }>; co: Record<string, any>; cos?: any[]; terms?: Record<string, any>; coOf?: Record<string, string> };
  const [extra, setExtra] = useState<Extra | null>(() => EXTRA_CACHE);
  /** The products just read (not the remembered ones): ended subscriptions are checked once per read. */
  const [fresh, setFresh] = useState<{ lines: Line[]; coOf: Record<string, string> } | null>(null);
  const COLS = "id, name, legal_name, vat_number, city, province, country, sector, website";
  useEffect(() => {
    let alive = true;
    (async () => {
      const [cp, pr, lg, ct, cl] = await Promise.all([
        supabase.from("client_products").select("*"),
        supabase.from("products").select("id, name"),
        allContactLogs("client_id, contacted_at"),
        supabase.from("client_tasks").select("client_id, done, due_at"),
        supabase.from("clients").select("id, company_id"),
      ]);
      const pn: Record<string, string> = {};
      ((pr.data ?? []) as any[]).forEach((x) => { pn[x.id] = x.name; });
      const last: Record<string, string> = {};
      ((lg.data ?? []) as any[]).forEach((x) => { if (x.client_id && x.contacted_at && (!last[x.client_id] || x.contacted_at > last[x.client_id])) last[x.client_id] = x.contacted_at; });
      const tasks: Record<string, { open: number; late: number }> = {};
      const today = new Date().toISOString().slice(0, 10);
      ((ct.error ? [] : ct.data ?? []) as any[]).forEach((x) => {
        if (x.done) return;
        const t = (tasks[x.client_id] ??= { open: 0, late: 0 });
        t.open++; if (x.due_at && String(x.due_at).slice(0, 10) < today) t.late++;
      });
      const coOf: Record<string, string> = {};
      ((cl.data ?? []) as any[]).forEach((x) => { if (x.company_id) coOf[x.id] = x.company_id; });
      const allLines = ((cp.data ?? []) as any[]).map((r) => ({ ...r, name: pn[r.product_id] ?? "Product" }));
      noteLines(allLines);
      const linkedIds = [...new Set(Object.values(coOf))];
      // the contracts' own terms (a deal's order form): a product without its own start or term takes its contract's
      const tids = [...new Set(allLines.map((l) => String(l.contract_tracking_id || l.tracking_id || "")).filter(Boolean))];
      const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
      const [coParts, tParts] = await Promise.all([
        Promise.all(chunk(linkedIds, 150).map((ids) => Promise.resolve(supabase.from("companies").select(COLS).in("id", ids)).then((r: any) => (r.data ?? []) as any[]))).catch(() => [] as any[][]),
        Promise.all(chunk(tids, 150).map((ids) => Promise.resolve(supabase.from("trackings").select("id, contract_terms").in("id", ids)).then((r: any) => (r.data ?? []) as any[]))).catch(() => [] as any[][]),
      ]);
      const cos: Record<string, any> = {};
      const allCos: any[] = [];
      coParts.flat().forEach((x) => { if (!cos[x.id]) { cos[x.id] = x; allCos.push(x); } });
      const co: Record<string, any> = {};
      Object.entries(coOf).forEach(([cid, coid]) => { if (cos[coid]) co[cid] = cos[coid]; });
      const terms: Record<string, any> = {};
      tParts.flat().forEach((t: any) => { if (t.contract_terms && typeof t.contract_terms === "object") terms[t.id] = t.contract_terms; });
      const next: Extra = { lines: allLines, last, tasks, co, cos: allCos, terms, coOf };
      if (!alive) return;
      setFresh({ lines: allLines, coOf });
      // keep the twins already found (they're only for search) until they're read again
      setExtra((cur) => {
        const out = cur?.cos?.length ? { ...next, cos: [...allCos, ...cur.cos.filter((x: any) => !cos[x.id])] } : next;
        EXTRA_CACHE = out;
        return out;
      });
    })().catch(() => setExtra((cur) => cur ?? { lines: [], last: {}, tasks: {}, co: {}, cos: [] }));
    return () => { alive = false; };
  }, [linesRev]);
  // Then, without holding the page: the companies named like a client (its "twin" when the two aren't linked),
  // so a client can also be found by the company's other name — only those, never the whole directory —
  // and the subscriptions that have ended go back to Sales as renewal deals.
  const extraReady = !!extra?.coOf;
  useEffect(() => {
    if (!loaded || !extraReady || !extra) return;
    let alive = true;
    const firstWord = (n: string) => (n ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/)[0] ?? "";
    const stems = [...new Set(clients.map((c) => firstWord(c.name)).filter((w) => w.length >= 3))];
    Promise.all(Array.from({ length: Math.ceil(stems.length / 40) }, (_, i) => stems.slice(i * 40, i * 40 + 40))
      .map((ws) => Promise.resolve(supabase.from("companies").select(COLS).or(ws.map((w) => `name.ilike.${w}*,legal_name.ilike.${w}*`).join(",")).limit(2000)).then((r: any) => (r.data ?? []) as any[])))
      .then((parts) => {
        if (!alive) return;
        setExtra((cur) => {
          if (!cur) return cur;
          const have = new Set((cur.cos ?? []).map((x: any) => x.id));
          const add = parts.flat().filter((x) => !have.has(x.id) && (have.add(x.id), true));
          if (!add.length) return cur;
          const out = { ...cur, cos: [...(cur.cos ?? []), ...add] };
          EXTRA_CACHE = out;
          return out;
        });
      }).catch(() => {});
    return () => { alive = false; };
  }, [loaded, extraReady, clients.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!loaded || !fresh) return;
    void ensureRenewalDeals(fresh.lines, fresh.coOf, Object.fromEntries(clients.map((c) => [c.id, c.name])));
  }, [loaded, fresh]); // eslint-disable-line react-hooks/exhaustive-deps

  const typeName = (id: string) => projectTypes.find((t) => t.id === id)?.name ?? "No service";
  /** Clients that look like the same one (same CRM company, or the same name once accents / legal form are dropped). */
  const dupOf = useMemo(() => {
    const key = (n: string) => n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim()
      .replace(/\s(s\s?l\s?u?|s\s?a\s?u?|slp|sll|sccl|scp|cb|ab|gmbh|ltd|llc|inc|bv|srl|spa|sas|sarl|plc|ag|nv)$/, "").trim();
    const groups = new Map<string, Client[]>();
    const add = (k: string, c: Client) => { if (!k) return; const l = groups.get(k) ?? []; if (!l.includes(c)) l.push(c); groups.set(k, l); };
    clients.forEach((c) => { add(`n:${key(c.name)}`, c); const co = extra?.co[c.id]; if (co?.id) add(`c:${co.id}`, c); });
    const out = new Map<string, string>();
    groups.forEach((l) => { if (l.length > 1) l.forEach((c) => { if (!out.has(c.id)) out.set(c.id, l.filter((x) => x.id !== c.id).map((x) => x.name).join(", ")); }); });
    return out;
  }, [clients, extra]);
  /** The day the page is looked at (the header's calendar; null = today). */
  const asOf = useAsOf();
  const rows = useMemo<ClientRow[]>(() => clients.map((c0) => {
    // as of another day: churned only if it had churned by then; only the products signed by then
    const c: Client = !asOf ? c0 : { ...c0, status: c0.churnedAt ? (String(c0.churnedAt).slice(0, 10) <= asOf ? "churned" : "active") : c0.status };
    const mine = projects.filter((p) => p.clientId === c.id);
    const open = mine.filter((p) => p.status !== "closed");
    const ls = (extra?.lines ?? []).filter((l) => l.client_id === c.id && (!asOf || String(l.signing_date || l.start_date || "").slice(0, 10) <= asOf || !(l.signing_date || l.start_date)));
    const act = ls.filter(isActive);
    const ctOf = (l: Line) => extra?.terms?.[String(l.contract_tracking_id || l.tracking_id || "")] ?? null;
    const renew = act.map((l) => renewalOf(l, ctOf(l))).filter((t): t is NonNullable<ReturnType<typeof renewalOf>> => !!t).sort((a, b) => a.end.getTime() - b.end.getTime())[0];
    // a client since its first signature: a project's, a signed product's (or its contract's), else when its contract started
    const signedAt = [...mine.map((p) => p.signingDate), ...ls.map((l) => String(l.signing_date || ctOf(l)?.signDate || lineStartOf(l, ctOf(l)) || ""))]
      .map((d) => String(d ?? "").slice(0, 10)).filter(Boolean).sort()[0] ?? null;
    const last = extra?.last[c.id] ?? null;
    const days = last ? Math.max(0, Math.floor((nowMs() - new Date(last).getTime()) / 864e5)) : null;
    const signed = mine.reduce((t, p) => t + signedOf(p), 0);
    const used = mine.reduce((t, p) => t + (usage[p.id]?.done ?? 0), 0);
    const lastP = mine[mine.length - 1];
    const co = extra?.co[c.id] ?? {};
    const twinSite = !co.website ? (extra?.cos ?? []).find((x) => x.website && bareName(x.name) === bareName(c.name))?.website : "";
    return {
      c, name: c.name, website: co.website || twinSite || "", dupOf: dupOf.get(c.id) ?? null, status: c.status === "churned" ? "Churned" : "Active",
      services: [...new Set(mine.map((p) => typeName(p.projectTypeId)))],
      consultants: [...new Set(mine.flatMap((p) => (p.team ?? []).map((m) => m.userId).filter(Boolean)))] as string[],
      city: co.city || lastP?.address?.city || "", country: countryLabel(co.country || lastP?.address?.country || ""), sector: co.sector || "",
      projects: mine.length, openProjects: open.length,
      projectsValue: mine.reduce((t, p) => t + projectValue(p), 0), openValue: open.reduce((t, p) => t + projectValue(p), 0),
      signed, used, delivered: signed > 0 ? Math.min(100, Math.round((used / signed) * 100)) : 0,
      recurring: act.reduce((t, l) => t + lineAnnual(l), 0), contract: act.reduce((t, l) => t + lineContractValue(l), 0),
      oneTime: ls.reduce((t, l) => t + lineOneTime(l), 0),
      products: [...new Set(act.map((l) => l.name))], activeProducts: act.length,
      nextRenewal: renew ? renew.end.toISOString().slice(0, 10) : null, firstSigned: signedAt,
      lastContact: last, daysSince: days, health: days == null ? "none" : days > 60 ? "bad" : days > 30 ? "warn" : "ok",
      openTasks: extra?.tasks[c.id]?.open ?? 0, lateTasks: extra?.tasks[c.id]?.late ?? 0,
      recurringLast: ls.reduce((t, l) => t + lineAnnualLast(l), 0), contractLast: ls.reduce((t, l) => t + lineContractValue(l), 0), productsLast: ls.length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  // as of another day: the clients that had signed by then
  }).filter((r) => !asOf || !r.firstSigned || r.firstSigned <= asOf), [clients, projects, extra, usage, projectTypes, dupOf, asOf]);

  const opts = (xs: string[]) => () => [...new Set(xs.filter(Boolean))].sort().map((v) => ({ value: v, label: v }));
  // "Entered a deal phase": the deals of the client's company (their phase history comes down when the filter is used)
  const phaseOpts = usePhaseOptions();
  const phaseIdx = useDealPhaseIndex(view.conds.some((c) => c.field === "deal_phase"));
  const fields: FField<ClientRow>[] = [
    { key: "name", label: "Name", group: "Client", type: "text", get: (r) => r.name },
    { key: "status", label: "Status", group: "Client", type: "select", get: (r) => r.status, options: () => [{ value: "Active", label: "Active" }, { value: "Churned", label: "Churned" }] },
    { key: "city", label: "City", group: "Client", type: "select", get: (r) => r.city, options: opts(rows.map((r) => r.city)) },
    { key: "country", label: "Country", group: "Client", type: "select", get: (r) => r.country, options: opts(rows.map((r) => r.country)) },
    { key: "sector", label: "Sector", group: "Client", type: "select", get: (r) => r.sector, options: opts(rows.map((r) => r.sector)) },
    { key: "firstSigned", label: "Client since", group: "Client", type: "date", get: (r) => r.firstSigned },
    { key: "deal_phase", label: "Entered a deal phase", group: "Client", type: "phase", get: (r) => phaseIdx?.company.get(extra?.co[r.c.id]?.id ?? "") ?? [], options: () => phaseOpts },
    { key: "products", label: "Products", group: "Contract", type: "multi", get: (r) => r.products, options: opts(rows.flatMap((r) => r.products)) },
    { key: "activeProducts", label: "Active products", group: "Contract", type: "number", get: (r) => r.activeProducts },
    { key: "recurring", label: "Recurring (€ / year)", group: "Contract", type: "number", get: (r) => Math.round(r.recurring) },
    { key: "contract", label: "Sales contract (€)", group: "Contract", type: "number", get: (r) => Math.round(r.contract) },
    { key: "oneTime", label: "One-time (€)", group: "Contract", type: "number", get: (r) => Math.round(r.oneTime) },
    { key: "nextRenewal", label: "Next renewal", group: "Contract", type: "date", get: (r) => r.nextRenewal },
    { key: "lastContact", label: "Last contact", group: "Activity", type: "date", get: (r) => r.lastContact },
    { key: "daysSince", label: "Days since contact", group: "Activity", type: "number", get: (r) => r.daysSince },
    { key: "health", label: "Health", group: "Activity", type: "select", get: (r) => r.health, options: () => Object.entries(HEALTH).map(([value, label]) => ({ value, label })) },
    { key: "openTasks", label: "Open tasks", group: "Activity", type: "number", get: (r) => r.openTasks },
    { key: "lateTasks", label: "Late tasks", group: "Activity", type: "number", get: (r) => r.lateTasks },
  ];

  const norm = (s: string) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  // Search: every word you type has to appear somewhere — name, legal names,
  // VAT, linked company, contacts, city, sector, services or products — in any
  // order, ignoring accents, case and punctuation ("S.L." = "SL").
  const flat = (s: unknown) => norm(String(s ?? "")).replace(/[^a-z0-9@\s]/g, "");
  /** Name without its legal form, so "Helix Pharma" meets "Helix Pharma, S.A.". */
  const bare = (s: unknown) => flat(s).replace(/\s+/g, " ").trim()
    .replace(/\s(s\s?l\s?u?|s\s?a\s?u?|slp|sll|sccl|scp|cb|sociedad limitada|sociedad anonima|ab|gmbh|ltd|llc|inc|bv|srl|spa|sas|sarl|plc|ag|nv)$/, "").trim();
  // Companies by any of their names / VAT, to pick up the other name of a client.
  const coIndex = useMemo(() => {
    const m = new Map<string, any[]>();
    const put = (k: string, c: any) => { if (!k) return; const l = m.get(k) ?? []; l.push(c); m.set(k, l); };
    (extra?.cos ?? []).forEach((c) => { put(bare(c.name), c); put(bare(c.legal_name), c); put(flat(c.vat_number).replace(/\s+/g, ""), c); });
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extra]);
  // Names first: if what you type matches a client's own name (or its
  // company's common/legal name, or a VAT), only those clients show. Only when
  // no name matches does it fall back to city, sector, service, product and
  // contacts — so "Konsolidator" finds the client, not everyone on that service.
  const searchInfo = useMemo(() => {
    const words = flat(q).split(/\s+/).filter(Boolean);
    if (!words.length) return { list: rows, by: "" as "" | "name" | "other" };
    const hit = (txt: string) => { const tight = txt.replace(/\s+/g, ""); return words.every((w) => txt.includes(w) || tight.includes(w)); };
    const scored = rows.map((r) => {
      const mine = projects.filter((p) => p.clientId === r.c.id);
      const co = extra?.co[r.c.id] ?? {};
      const twins = [
        ...(coIndex.get(bare(r.name)) ?? []),
        ...mine.flatMap((p) => [...(coIndex.get(bare(p.legalName)) ?? []), ...(coIndex.get(flat(p.vatNumber).replace(/\s+/g, "")) ?? [])]),
      ];
      const names = flat([
        r.name, co.name, co.legal_name, co.vat_number,
        ...twins.flatMap((t) => [t.name, t.legal_name, t.vat_number]),
        ...mine.flatMap((p) => [p.legalName, p.vatNumber]),
      ].filter(Boolean).join(" "));
      const other = flat([
        r.city, r.country, r.sector, ...r.services, ...r.products,
        ...mine.flatMap((p) => [p.address?.city, ...(p.contacts ?? []).flatMap((ct) => [ct.name, ct.email])]),
      ].filter(Boolean).join(" "));
      const own = flat(r.name);
      const exact = own === words.join(" ") ? 0 : own.startsWith(words[0]) ? 1 : 2;
      return { r, byName: hit(names), byAny: hit(`${names} ${other}`), exact };
    });
    const named = scored.filter((x) => x.byName);
    if (named.length) return { list: named.sort((a, b) => a.exact - b.exact).map((x) => x.r), by: "name" as const };
    return { list: scored.filter((x) => x.byAny).map((x) => x.r), by: "other" as const };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, projects, extra, coIndex]);
  const searched = searchInfo.list;
  // Churned clients go last and don't count in the figures: they aren't clients any more.
  // One whose status was just changed here keeps its place until the list is filtered, sorted or searched again.
  const [stay, setStay] = useState<Record<string, ClientStatus>>({});
  const stayKey = JSON.stringify([view, q]);
  const stayAt = useRef(stayKey);
  if (stayAt.current !== stayKey) { stayAt.current = stayKey; if (Object.keys(stay).length) setStay({}); }
  const setStatusHere = async (c: Client, st: ClientStatus, o: { at?: string | null; reason?: string | null; stopProducts?: boolean }) => {
    const before = c.status === "churned" ? "churned" : "active";
    const e = await onSetStatus!(c, st, o);
    if (!e) setStay((m) => (c.id in m ? m : { ...m, [c.id]: before }));
    return e;
  };
  const gone = (r: { c: Client }) => (stay[r.c.id] ?? r.c.status) === "churned";
  const viewed = applyView(searched, fields, view);
  const shown = [...viewed.filter((r) => !gone(r)), ...viewed.filter((r) => gone(r))];
  const live = shown.filter((r) => r.c.status !== "churned");
  const churnedN = shown.length - live.length;
  const onlyGone = !live.length && shown.length > 0;
  const goneRows = onlyGone ? shown.map((r) => ({ ...r, recurring: r.recurringLast, contract: r.contractLast, activeProducts: r.productsLast })) : [];

  if (!loaded || !prefsReady || (clients.length > 0 && !extra)) {
    // the header keeps its full shape while the page loads: placeholder tools and figures, not a squashed bar
    const skelTools = (
      <div className="cx-tools is-skel" aria-hidden="true">
        <span className="cx-skel is-search" /><span className="cx-skel is-btn" /><span className="cx-skel is-btn" /><span className="cx-skel is-view" />
      </div>
    );
    return (
      <>
        {toolsSlot && createPortal(skelTools, toolsSlot)}
        <div className="cx-kpis is-skel" style={{ ["--n" as any]: slots.length }} aria-hidden="true">
          {slots.map((_, i) => (
            <div className="cx-kpi tone-mint is-skel" key={i} style={{ ["--i" as any]: i }}>
              <span className="cx-kpi-top"><span className="cx-kpi-ico" /><span className="cx-skel is-k" /></span>
              <span className="cx-skel is-v" />
              <span className="cx-skel is-sub" />
            </div>
          ))}
          <span />
        </div>
        <PageLoader label="Loading clients…" />
      </>
    );
  }
  if (clients.length === 0) {
    return (
      <div className="cl-empty">
        <div className="cl-empty-badge" aria-hidden="true" />
        <h2>No clients yet</h2>
        <p>Create your first engagement to get started.</p>
        <button className="cl-primary" onClick={onNew}>+ New client</button>
      </div>
    );
  }

  const money = (n: number) => `${Math.round(n).toLocaleString()} €`;
  const kIco = (n: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={KPI_ICONS[n] ?? KPI_ICONS.euro} /></svg>;
  const spot = (e: RPointerEvent<HTMLElement>) => {
    const el = e.currentTarget, b = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - b.left}px`); el.style.setProperty("--my", `${e.clientY - b.top}px`);
  };
  const byKey = new Map(fields.map((f) => [f.key, f]));
  // saved columns that no longer exist (the project ones) drop out; none left → the default ones
  const colKeys = cols.some((k) => byKey.has(k) && k !== "name") ? cols : COL_DEFAULT;
  const colFields = colKeys.map((k) => byKey.get(k)).filter((f): f is FField<ClientRow> => !!f && f.key !== "name");
  const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");
  const cell = (f: FField<ClientRow>, r: ClientRow): ReactNode => {
    const v = f.get(r);
    if (f.key === "health") return <span className={`cx-health is-${r.health}`}><i />{HEALTH[r.health]}</span>;
    if (f.key === "consultants") return (v as string[]).length ? <span className="cx-cell-tags">{(v as string[]).map((id) => <i key={id}>{personName(id)}</i>)}</span> : "—";
    if (f.type === "multi") return (v as string[]).length ? <span className="cx-cell-tags">{(v as string[]).map((x) => <i key={x}>{x}</i>)}</span> : "—";
    if (f.type === "date") return fmtDate(v);
    if (f.type === "number") {
      if (v == null || v === "") return "—";
      if (MONEY_COLS.has(f.key)) return Number(v) ? `${Math.round(Number(v)).toLocaleString()} €` : "—";
      if (f.key === "delivered") return <span className="cx-cell-bar"><span><i style={{ width: `${Number(v)}%` }} /></span><b>{v}%</b></span>;
      return Number(v).toLocaleString();
    }
    return v || "—";
  };
  const kpiOf = (k: string) => KPIS.find((x) => x.key === k);
  const kpiOpts = KPIS.map((k) => ({ value: k.key, label: k.label }));

  const tools = (
    <div className="cx-tools">
      <label className="cx-search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a client, city or product…" />
        {q && <button onClick={() => setQ("")} aria-label="Clear"><svg className="x-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg></button>}
      </label>
      <FilterBar fields={fields} view={view} onView={setView} total={rows.length} shown={shown.length} noun={["client", "clients"]}
        saved={savedViews} onSaved={setSavedViews} openSignal={filtersOpenTick} />
      <div className="cx-view" role="group" aria-label="View">
        <button className={layout === "grid" ? "is-on" : ""} onClick={() => setLayoutP("grid")} aria-label="Cards" title="Cards">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></svg>
        </button>
        <button className={layout === "list" ? "is-on" : ""} onClick={() => setLayoutP("list")} aria-label="List" title="List">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>
        </button>
      </div>
    </div>
  );
  return (
    <>
      <div className="cx-kpis" style={{ ["--n" as any]: slots.length }}>
        {slots.map((sl, i) => {
          const at = (shownAlt[i] ?? 0) % sl.length;
          const k = kpiOf(sl[at]);
          if (!k) return null;
          // the figures leave churned clients out — unless they're all that's listed: then they're about them, at what they were worth
          const r0 = k.calc(onlyGone ? goneRows : live);
          const r = k.key === "clients" && churnedN && !onlyGone ? { ...r0, sub: `${r0.sub ? `${r0.sub} · ` : ""}${churnedN} churned not counted` } : k.key === "clients" && onlyGone ? { ...r0, sub: `churned · ${r0.sub ?? ""}` } : r0;
          const two = sl.length > 1;
          const flip = () => { if (two) setShownAlt((x) => ({ ...x, [i]: at + 1 })); };
          return (
            <div className={`cx-kpi tone-${k.tone ?? "mint"} ${two ? "is-alt" : ""} ${shownAlt[i] != null ? "is-flipped" : ""}`} key={`slot-${i}-${sl.join("|")}`} style={{ ["--i" as any]: i }} onPointerMove={spot}
              role={two ? "button" : undefined} tabIndex={two ? 0 : undefined}
              title={two ? `Click to show ${kpiOf(sl[(at + 1) % sl.length])?.label}` : undefined}
              onClick={flip} onKeyDown={(e) => { if (e.key === "Enter") flip(); }}>
              <span className="cx-kpi-top">
                <span className="cx-kpi-ico" key={`ico-${k.key}`}>{kIco(k.icon)}</span><span className="cx-kpi-k" key={`k-${k.key}`}>{k.label}</span>
                {two && <span className="cx-kpi-dots" aria-hidden="true">{sl.map((_, n) => <i key={n} className={n === at ? "is-on" : ""} />)}</span>}
                <button className="cx-kpi-swap" aria-label="Change this figure" title="Change this figure"
                  onClick={(e) => { e.stopPropagation(); const b = (e.currentTarget.closest(".cx-kpi") as HTMLElement).getBoundingClientRect(); setSlotEdit({ i, top: b.bottom + 8, left: Math.max(8, Math.min(b.left, window.innerWidth - 328)) }); }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m17 1 4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" /></svg>
                </button>
              </span>
              <b className="cx-kpi-v" key={`v-${k.key}`}>{r.v}{r.unit && <em>{r.unit}</em>}</b>
              {r.sub && <span className="cx-kpi-sub" key={`s-${k.key}`}>{r.sub}</span>}
              {r.bar != null && <span className="cx-kpi-bar" key={`b-${k.key}`}><i style={{ width: `${Math.max(0, Math.min(100, r.bar))}%` }} /></span>}
              {two && shownAlt[i] != null && <span className="cx-kpi-sweep" key={`sw-${shownAlt[i]}`} aria-hidden="true" />}
            </div>
          );
        })}
        <div className="cx-kpi-edit">
          <button className={kpiEdit ? "is-on" : ""} onClick={() => setKpiEdit((v) => !v)} title="Choose the figures" aria-label="Choose the figures">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" /></svg>
          </button>
          {kpiEdit && (
            <>
              <div className="cx-kpi-scrim" onMouseDown={() => setKpiEdit(false)} />
              <div className="cx-kpi-pop" role="dialog" aria-label="Choose the figures">
                <b>Figures on top</b>
                <small>Up to 6 cards — remembered for you. Use ⇄ on a card to swap it or give it a second figure.</small>
                <div className="cx-kpi-opts">
                  {KPIS.map((k) => {
                    const on = inSlots(k.key);
                    return (
                      <button key={k.key} className={on ? "is-on" : ""} onClick={() => toggleKpi(k.key)}>
                        <i>{on && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}</i>
                        <span className="cx-kpi-o-ico">{kIco(k.icon)}</span>{k.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {slotEdit && slots[slotEdit.i] && (
        <>
          <div className="cx-kpi-scrim" onMouseDown={() => setSlotEdit(null)} />
          <div className="cx-slot-pop" style={{ top: slotEdit.top, left: slotEdit.left }} role="dialog" aria-label="Change this figure">
            <b>Card {slotEdit.i + 1}</b>
            <small>Pick what it shows. Add a second figure and click the card to switch.</small>
            <label><span>Shows</span>
              <Select value={slots[slotEdit.i][0]} onChange={(v) => v && setSlot(slotEdit.i, v, slots[slotEdit.i][1] ?? "")} options={kpiOpts} />
            </label>
            <label><span>Switches with</span>
              <Select value={slots[slotEdit.i][1] ?? ""} onChange={(v) => setSlot(slotEdit.i, slots[slotEdit.i][0], v)}
                options={[{ value: "", label: "— Nothing, one figure" }, ...kpiOpts.filter((o) => o.value !== slots[slotEdit.i][0])]} />
            </label>
            <div className="cx-slot-act">
              {slots.length > 1 && <button className="is-del" onClick={() => { saveSlots(slots.filter((_, j) => j !== slotEdit.i)); setShownAlt({}); setSlotEdit(null); }}>Remove card</button>}
              <button className="is-ok" onClick={() => setSlotEdit(null)}>Done</button>
            </div>
          </div>
        </>
      )}

      <section className="cx-sheet">
        {toolsSlot ? createPortal(tools, toolsSlot) : tools}
        <FilterChips fields={fields} view={view} onView={setView} onEdit={() => setFiltersOpenTick((x) => x + 1)} shown={shown.length} total={rows.length} noun={["client", "clients"]} />
        {q.trim() && searchInfo.by === "other" && shown.length > 0 && (
          <p className="cx-search-note">No client is called “{q.trim()}” — showing clients where it appears in their products, city or contacts.</p>
        )}

        <div className="cl-scroll">
          {shown.length === 0 ? (
            <div className="cx-none"><b>No clients match</b><span>Try another search or change the filters.</span></div>
          ) : (
            layout === "list" ? (
              <div className="cx-table-wrap">
                <div className="cx-table" style={{ ["--cols" as any]: `minmax(240px, 2.2fr) ${colFields.map((f) => (f.type === "multi" ? "minmax(150px, 1.3fr)" : "minmax(86px, 1fr)")).join(" ")} 56px`, minWidth: 300 + colFields.length * 100 }}>
                  <div className="cx-tr is-head">
                    <span><ColumnHead label="Client" view={view} onView={setView} rows={searched} fields={[byKey.get("name")]} sortKey="name" /></span>
                    {colFields.map((f) => {
                      const full = f.label.replace(/ \(.*\)$/, "");
                      const short = HEAD_SHORT[f.key];
                      return (
                        <span key={f.key} className={`ch-cell ${f.type === "number" ? "is-num" : ""} ${f.type === "multi" ? "is-multi" : ""}`} title={full}>
                          <ColumnHead label={<><span className={`cx-h-full ${short ? "has-short" : ""}`}>{full}</span>{short && <span className="cx-h-short">{short}</span>}</>} name={full} view={view} onView={setView} rows={searched} fields={[f]} sortKey={f.key} />
                        </span>
                      );
                    })}
                    <span />
                  </div>
                  {shown.map((r, i) => (
                    <div className={`cx-tr ${r.c.status === "churned" ? "is-churned" : ""}`} key={r.c.id} role="button" tabIndex={0} style={{ ["--i" as any]: Math.min(i, 16) }}
                      onClick={() => onOpen(r.c)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(r.c); }}>
                      <span className="cx-td-name">
                        <CompanyLogo className="cx-av is-sm" name={r.name} website={r.website} />
                        <span className="cx-id"><b title={r.name}>{r.name}</b>{(r.dupOf || r.city || r.sector) && <small>{r.dupOf && <i className="cx-dup" title={`Looks like the same client as: ${r.dupOf}`}>Duplicate?</i>}{[r.city, r.sector].filter(Boolean).join(" · ")}</small>}</span>
                        {onSetStatus && <span className="cx-st" onClick={(e) => e.stopPropagation()}><ClientStatusPicker size="sm" status={r.c.status} churnedAt={r.c.churnedAt} reason={r.c.churnReason} canEdit={canEdit("company")} running={r.activeProducts} onSave={(st, o) => setStatusHere(r.c, st, o)} /></span>}
                      </span>
                      {colFields.map((f) => <span key={f.key} className={f.type === "number" ? "is-num" : f.type === "multi" ? "is-multi" : ""}>{cell(f, r)}</span>)}
                      <span className="cx-td-go">
                        {onDelete && (
                          <button className="cx-del" aria-label={`Delete ${r.name}`} title="Delete client" onClick={(e) => { e.stopPropagation(); onDelete(r.c, r.projects); }}>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>
                          </button>
                        )}
                        <svg className="cx-go" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
            <div className="cx-grid">
              {shown.map((r, i) => {
                const c = r.c;
                return (
                  <div className={`cx-card ${c.status === "churned" ? "is-churned" : ""}`} key={c.id} role="button" tabIndex={0} style={{ ["--i" as any]: Math.min(i, 14) }}
                    onClick={() => onOpen(c)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(c); }}>
                    <div className="cx-card-top">
                      <CompanyLogo className="cx-av" name={c.name} website={r.website} />
                      <span className="cx-id">
                        <b>{c.name}</b>
                        <small>{r.dupOf && <i className="cx-dup" title={`Looks like the same client as: ${r.dupOf}`}>Duplicate?</i>}{[r.city, r.sector].filter(Boolean).join(" · ") || (r.dupOf ? "" : "No details yet")}</small>
                      </span>
                      {r.daysSince != null && <span className={`cx-health is-${r.health}`} title={`${HEALTH[r.health]} · last contact ${r.daysSince}d ago`}><i />{r.daysSince}d</span>}
                      {onDelete && (
                        <button className="cx-del" aria-label={`Delete ${c.name}`} title="Delete client"
                          onClick={(e) => { e.stopPropagation(); onDelete(c, r.projects); }}>
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>
                        </button>
                      )}
                    </div>
                    <div className="cx-tags">
                      {onSetStatus && <span className="cx-st" onClick={(e) => e.stopPropagation()}><ClientStatusPicker size="sm" status={c.status} churnedAt={c.churnedAt} reason={c.churnReason} canEdit={canEdit("company")} running={r.activeProducts} onSave={(st, o) => setStatusHere(c, st, o)} /></span>}
                      {r.products.map((t) => <span key={`p${t}`} className="is-prod">{t}</span>)}
                      {!r.products.length && <span className="is-soft">No products running</span>}
                    </div>
                    {c.status === "churned" && (
                      <div className="cx-churned" title={c.churnReason ?? undefined}>
                        <b>Churned{c.churnedAt ? ` on ${new Date(`${c.churnedAt}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : ""}</b>
                        <span>{c.churnReason || "Not counted in the figures"}</span>
                      </div>
                    )}
                    <div className="cx-card-foot">
                      <span className="cx-stat" title="What its running products bring a year"><b>{r.recurring > 0 ? <>{money(r.recurring)}<em> /yr</em></> : "—"}</b><small>{r.activeProducts ? `${r.activeProducts} product${r.activeProducts === 1 ? "" : "s"}` : "no products"}</small></span>
                      <span className="cx-stat" title="The running contracts, whole term"><b>{r.contract > 0 ? money(r.contract) : "—"}</b><small>contract</small></span>
                      <span className="cx-stat is-r" title={r.nextRenewal ? `Next renewal: ${r.nextRenewal}` : "Nothing to renew"}><b>{r.nextRenewal ? new Date(`${r.nextRenewal}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" }) : "—"}</b><small>{r.nextRenewal ? "renews" : "no renewal"}</small></span>
                      <svg className="cx-go" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
                    </div>
                  </div>
                );
              })}
            </div>
            )
          )}
        </div>
      </section>

      {colEdit && (
        <div className="dw-backdrop" onMouseDown={() => setColEdit(false)}>
          <div className="dw dw-narrow cx-coled" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Columns">
            <div className="dw-head">
              <div>
                <span className="dw-eyebrow">Configure</span>
                <h2 className="dw-title">Client list columns</h2>
              </div>
              <button className="dw-x" onClick={() => setColEdit(false)}>×</button>
            </div>
            <div className="dw-body">
              <div className="dw-sec">
                <p className="dw-sec-title">Columns in the list</p>
                <p className="dw-empty-hint" style={{ marginTop: 0 }}>Client is always first. Drag to reorder, × to hide. Saved for you.</p>
                <div className="cf-cols">
                  <div className="cf-col cf-col-fixed"><span className="cf-col-grip">⋮⋮</span>Client<span className="cf-col-tag">fixed</span></div>
                  {colFields.map((f) => (
                    <div key={f.key} className={`cf-col ${dragCol === f.key ? "is-dragging" : ""} ${dragOver === f.key ? "is-over" : ""}`} draggable
                      onDragStart={(e) => { setDragCol(f.key); e.dataTransfer.effectAllowed = "move"; }}
                      onDragEnd={() => { setDragCol(null); setDragOver(null); }}
                      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (f.key !== dragOver) setDragOver(f.key); }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragCol && dragCol !== f.key) {
                          const rect = e.currentTarget.getBoundingClientRect();
                          const next = cols.filter((x) => x !== dragCol);
                          const idx = next.indexOf(f.key) + (e.clientY > rect.top + rect.height / 2 ? 1 : 0);
                          next.splice(idx, 0, dragCol);
                          saveCols(next);
                        }
                        setDragCol(null); setDragOver(null);
                      }}>
                      <span className="cf-col-grip">⋮⋮</span>
                      {f.label}<em className="cx-coled-g">{f.group}</em>
                      <button className="cf-col-x" onClick={() => saveCols(cols.filter((x) => x !== f.key))} aria-label={`Hide ${f.label}`}>×</button>
                    </div>
                  ))}
                </div>
                <div className="cf-col-add">
                  <Select value="" onChange={(v) => v && saveCols([...cols, v])} placeholder="+ Add column"
                    options={fields.filter((f) => f.key !== "name" && f.type !== "phase" && !cols.includes(f.key)).map((f) => ({ value: f.key, label: f.label, hint: f.group }))} />
                </div>
              </div>
              <div className="dw-sec">
                <button className="cx-col-reset" onClick={() => saveCols(COL_DEFAULT)}>Reset to default columns</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}


/* The dark header floats as a rounded card (index.css: .fh). The card is sized to the header + figures
   (they change height with the data, the tab and the width) and a soft glow follows the pointer over it. */
export function useFloatingHero(ref: { current: HTMLElement | null }, sel: string) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const rt = root.getBoundingClientRect();
      let bottom = 0;
      root.querySelectorAll<HTMLElement>(sel).forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.height > 0) bottom = Math.max(bottom, r.bottom - rt.top + root.scrollTop);
      });
      root.style.setProperty("--fh-h", `${Math.max(0, Math.round(bottom - 22))}px`);
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(measure); };
    const ro = new ResizeObserver(queue);
    const watch = () => { ro.observe(root); root.querySelectorAll<HTMLElement>(sel).forEach((el) => ro.observe(el)); };
    watch(); measure();
    const mo = new MutationObserver(() => { watch(); queue(); });
    mo.observe(root, { childList: true, subtree: true });
    return () => { ro.disconnect(); mo.disconnect(); if (raf) cancelAnimationFrame(raf); };
  });
}
export function fhMove(e: { clientX: number; clientY: number; currentTarget: HTMLElement; pointerType?: string }) {
  if (e.pointerType && e.pointerType !== "mouse") return;
  const root = e.currentTarget;
  const r = root.getBoundingClientRect();
  const x = e.clientX - r.left - 14, y = e.clientY - r.top + root.scrollTop - 12;
  const h = parseFloat(root.style.getPropertyValue("--fh-h")) || 0;
  root.style.setProperty("--fh-x", `${Math.round(x)}px`);
  root.style.setProperty("--fh-y", `${Math.round(y)}px`);
  root.style.setProperty("--fh-on", x >= 0 && y >= 0 && y <= h && x <= r.width - 28 ? "1" : "0");
}
export const fhLeave = (e: { currentTarget: HTMLElement }) => e.currentTarget.style.setProperty("--fh-on", "0");

export default function ClientsPage() {
  const fhRef = useRef<HTMLDivElement>(null);
  useFloatingHero(fhRef, ".cl-bar, .cx-kpis");
  const [toolsSlot, setToolsSlot] = useState<HTMLDivElement | null>(null);
  // Clients, or every signed contract (remembered)
  const [tab, setTab] = useState<"clients" | "contracts">(() => { try { return localStorage.getItem("cl.tab") === "contracts" ? "contracts" : "clients"; } catch { return "clients"; } });
  const setTabP = (t: "clients" | "contracts") => { setTab(t); try { localStorage.setItem("cl.tab", t); } catch { /* ignore */ } };
  /** From a client's pop-up: Contracts with that client's contracts, one of them open. */
  const [ctFocus, setCtFocus] = useState<{ q: string; ckey: string | null; n: number } | null>(null);
  // see the page as it stood on another day (the calendar in the header); back to today when leaving the page
  const asOfDay = useAsOf();
  useEffect(() => () => setAsOf(null), []);
  const [calOpen, setCalOpen] = useState(false);
  const calRef = useRef<HTMLButtonElement>(null);
  const asOfLabel = asOfDay ? new Date(`${asOfDay}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
  const navigate = useNavigate();
  const d = useClientsData();
  /** Bumped when a client's signed products change in its popup, so the list's figures follow. */
  const [linesRev, setLinesRev] = useState(0);
  const {
    clients, projects, projectTypes, roles, blueprints, usage, units, loaded,
    showForm, setShowForm, detailClient, setDetailClient, editing, setEditing,
    handoffId, soldSummary, loadAll,
    saveClientProject, deleteProject, openNewProject,
  } = d;

  // Deleting a client cascades to its projects, so the confirmation is sized to
  // the damage. This flow is clients-only, so it lives here, not in the hook.
  const [deleteTarget, setDeleteTarget] = useState<{ client: Client; count: number } | null>(null);
  const [importing, setImporting] = useState(false);
  const [colsTick, setColsTick] = useState(0);
  const [ctColsTick, setCtColsTick] = useState(0);

  /** Arriving with ?client=… (global search, a ticket's link, a report row) opens that client;
   *  &contract=<deal id> or &products=1 goes on to that contract, &project=<id> opens that project. */
  const loc = useLocation();
  const askedQ = new URLSearchParams(loc.search || window.location.search);
  const askedClient = useRef<string | null>(askedQ.get("client"));
  const askedMore = useRef({ contract: askedQ.get("contract"), products: askedQ.get("products") === "1", project: askedQ.get("project") });
  const [focus, setFocus] = useState<{ contract?: string | null; products?: boolean } | null>(null);
  useEffect(() => {
    const id = askedClient.current;
    if (!id || !loaded) return;
    const c = clients.find((x) => x.id === id);
    if (!c) return;
    askedClient.current = null;
    const m = askedMore.current;
    const p = m.project ? projects.find((x) => x.id === m.project) : null;
    if (p) { setEditing({ client: c, project: p }); return; }
    setFocus(m.contract || m.products ? { contract: m.contract, products: m.products } : null);
    setDetailClient(c);
  }, [loaded, clients, projects, setDetailClient]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The open client in the address (…?client=<id>): Back from a deal, a company or a ticket opens it again. */
  useUrlPanel("client", detailClient?.id, true, ["contract", "products", "project"]);
  /** One row per project (a client without projects gets one row) — the same columns the importer reads. */
  const exportClients = () => {
    const svc = (id: string) => projectTypes.find((t) => t.id === id)?.name ?? "";
    const date = (s: string) => (s ? { date: s.slice(0, 10) } : null);
    const rows: ExportCell[][] = [];
    [...clients].sort((a, b) => a.name.localeCompare(b.name)).forEach((c) => {
      const ps = projects.filter((p) => p.clientId === c.id);
      if (!ps.length) { rows.push([c.name, ...Array(29).fill(null)]); return; }
      const legacy = legacyRoleMap(roles);
      ps.forEach((p) => {
        const ct = p.contacts?.find((x) => x.billing) ?? p.contacts?.[0];
        const u = usage[p.id] ?? { planned: 0, done: 0 };
        // The importer reads the three classic columns: the supervision role,
        // the roles that don't count (connector) and the rest as consultancy.
        const lines = resolvedLinesOf(p, legacy);
        const sup = lines.filter((l) => l.roleId === legacy.supervision);
        const conn = lines.filter((l) => l.roleId !== legacy.supervision && !roleCounts(l.roleId, roles));
        const cons = lines.filter((l) => !sup.includes(l) && !conn.includes(l));
        const days = (ls: typeof lines) => ls.reduce((t, l) => t + l.days, 0);
        const avg = (ls: typeof lines) => (days(ls) > 0 ? Math.round((ls.reduce((t, l) => t + l.days * lineRate(l), 0) / days(ls)) * 100) / 100 : ls[0] ? lineRate(ls[0]) : 0);
        const rate = avg(cons.length ? cons : conn);
        const roleText = lines.map((l) => `${roleNameOf(l.roleId, roles)}: ${l.days}d × ${Math.round(lineRate(l) * 100) / 100}€`).join("; ");
        rows.push([
          c.name, p.legalName || null, p.vatNumber || null,
          p.address?.street || null, p.address?.number || null, p.address?.postalCode || null, p.address?.city || null, p.address?.country || null,
          ct?.name || null, ct?.email || null, ct?.phone || null, ct?.position || null,
          svc(p.projectTypeId) || null, PROJECT_STATUS_LABEL[projectStatusOf(p.status)],
          date(p.signingDate), date(p.kickoffDate), date(p.endDate),
          days(cons), days(conn), rate, days(sup), sup.length ? avg(sup) : null,
          null, p.discountMode === "total" ? p.discountValue : null,
          p.taxed ? p.taxRate : null, p.paymentDays || null,
          Math.round(projectValue(p) * 100) / 100, Math.round(u.done * 100) / 100, Math.round(u.planned * 100) / 100,
          roleText || null,
        ]);
      });
    });
    const cols: [string, "text" | "number" | "money" | "date" | "percent"][] = [
      ["Client", "text"], ["Legal name", "text"], ["VAT", "text"], ["Street", "text"], ["Number", "text"], ["Postal code", "text"], ["City", "text"], ["Country", "text"],
      ["Contact", "text"], ["Contact email", "text"], ["Contact phone", "text"], ["Position", "text"], ["Service", "text"], ["Status", "text"],
      ["Signing date", "date"], ["Kick-off", "date"], ["End date", "date"], ["Consultancy days", "number"], ["Connector days", "number"], ["Price per day", "money"],
      ["Supervision days", "number"], ["Supervision price", "money"], ["Discount %", "number"], ["Discount total", "money"], ["Tax rate", "number"], ["Payment days", "number"],
      ["Value", "money"], ["Used days", "number"], ["Booked days", "number"], ["Roles", "text"],
    ];
    const blob = tableToXlsx({ columns: cols.map(([label, format]) => ({ label, format })), rows }, "Clients");
    downloadBlob(blob, `clients-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  const [deleteTyped, setDeleteTyped] = useState("");
  const [deleteImpact, setDeleteImpact] = useState<{ invoices: number; entries: number } | null>(null);

  const askDeleteClient = async (c: Client, count: number) => {
    setDeleteTyped("");
    setDeleteImpact(null);
    setDeleteTarget({ client: c, count });
    const { data: ps } = await supabase.from("projects").select("id").eq("client_id", c.id);
    const ids = (ps ?? []).map((x: any) => x.id);
    if (!ids.length) { setDeleteImpact({ invoices: 0, entries: 0 }); return; }
    const inv = await supabase.from("invoices").select("id", { count: "exact", head: true }).in("project_id", ids);
    const ent = await supabase.from("calendar_entries").select("id", { count: "exact", head: true }).in("project_id", ids);
    setDeleteImpact({ invoices: inv.count ?? 0, entries: ent.count ?? 0 });
  };

  const doDeleteClient = async () => {
    if (!deleteTarget) return;
    const { error } = await supabase.from("clients").delete().eq("id", deleteTarget.client.id);
    if (error) { alert(`Could not delete client: ${error.message}`); return; }
    setDeleteTarget(null);
    setDetailClient((cur) => (cur && cur.id === deleteTarget.client.id ? null : cur));
    await loadAll();
  };

  return (
    <div className="cl cl-ov fh cl-mod" ref={fhRef} onPointerMove={fhMove} onPointerLeave={fhLeave}>
      <header className="cl-bar">
        <div className="cl-bar-left">
          <div>
            <h1 className="cl-title">{tab === "contracts" ? "Contracts" : "Clients"}</h1>
          </div>
        </div>
        <div className="cl-bar-tools" ref={setToolsSlot} key={tab} />
        <div className={`cl-asof ${asOfDay ? "is-on" : ""}`}>
          <button ref={calRef} type="button" className="cl-asof-btn" onClick={() => setCalOpen((o) => !o)} aria-label="See it as on another day" title={asOfDay ? `As of ${asOfLabel} — pick another day` : "See it as on another day"}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4.5" width="18" height="16.5" rx="3" /><path d="M8 2.5v4M16 2.5v4M3 10h18" />{asOfDay && <path d="M12 14v3l2 1" />}</svg>
            {asOfDay && <span className="cl-asof-t"><em>As of</em><b>{asOfLabel}</b></span>}
          </button>
          {asOfDay && <button type="button" className="cl-asof-x" onClick={() => setAsOf(null)} aria-label="Back to today" title="Back to today"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg></button>}
          {calOpen && <DatePicker look="mod" hideTrigger open anchorRef={calRef} value={asOfDay ?? asOfToday()} onOpenChange={setCalOpen} onChange={(d) => { setAsOf(d || null); setCalOpen(false); }} />}
        </div>
        <div className="cl-mtabs is-open" data-tab={tab}>
          <div className="cl-mtabs-in" role="tablist" aria-label="Clients or contracts">
          <span className="cl-mtabs-pill" aria-hidden="true" />
          <button type="button" role="tab" aria-selected={tab === "clients"} aria-label="Clients" className={tab === "clients" ? "is-on" : ""} onClick={() => setTabP("clients")}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.7c2 .7 3.2 2.5 3.5 5.3" /></svg><span>Clients</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === "contracts"} aria-label="Contracts" className={tab === "contracts" ? "is-on" : ""} onClick={() => setTabP("contracts")}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4" /></svg><span>Contracts</span>
          </button>
          </div>
        </div>

        <div className="cl-actions">
          <ActionsMenu items={[
            { key: "new", group: "Create", label: "New client", hint: "Add one client and its first project", icon: AM_ICON.plus, primary: true, tone: "green", shortcut: "N", onSelect: () => setShowForm(true) },
            { key: "import", group: "Data", label: "Import", hint: "Clients and projects from Excel or CSV", icon: AM_ICON.import, tone: "blue", shortcut: "I", onSelect: () => setImporting(true) },
            { key: "export", group: "Data", label: "Export", hint: "Every client and project to Excel — re-importable", icon: AM_ICON.export, tone: "violet", shortcut: "E", onSelect: exportClients },
            { key: "fields", group: "Setup", label: "Columns", hint: tab === "contracts" ? "Choose and order the columns of the contracts list" : "Choose and order the columns of the list", icon: AM_ICON.fields, tone: "amber", shortcut: "F", onSelect: () => (tab === "contracts" ? setCtColsTick : setColsTick)((x) => x + 1) },
          ]} />
        </div>
      </header>

      {tab === "contracts" ? (
        <ContractsBoard toolsSlot={toolsSlot} colsSignal={ctColsTick} focus={ctFocus}
          onOpenDeal={(id) => navigate(`/sales?tracking=${id}`)}
          onOpenClient={(cid, dealId) => { const c = clients.find((x) => x.id === cid); if (!c) return; setFocus(dealId ? { contract: dealId } : null); setDetailClient(c); }} />
      ) : (
      <ClientList
        onSetStatus={async (c, st, o) => { const e = await d.setClientStatus(c.id, st, o); if (!e && o.stopProducts) setLinesRev((n) => n + 1); return e; }}
        linesRev={linesRev}
        clients={clients}
        projects={projects}
        projectTypes={projectTypes}
        onNew={() => setShowForm(true)}
        onOpen={(c) => setDetailClient(c)}
        onDelete={askDeleteClient}
        usage={usage}
        units={units}
        loaded={loaded}
        colsSignal={colsTick}
        toolsSlot={toolsSlot}
      />
      )}

      {detailClient && (
        <ClientWorkspace
          client={clients.find((c) => c.id === detailClient.id) ?? detailClient}
          lineUsage={d.lineUsage}
          onSetStatus={(st, o) => d.setClientStatus(detailClient.id, st, o)}
          projects={projects.filter((p) => p.clientId === detailClient.id)}
          projectTypes={projectTypes}
          usage={usage}
          roles={roles}
          onOpenProject={(p) => setEditing({ client: detailClient, project: p })}
          onNewProject={() => openNewProject(detailClient)}
          onDeleteProject={deleteProject}
          onLinesChanged={() => setLinesRev((n) => n + 1)}
          onClose={() => { setDetailClient(null); setFocus(null); }}
          focus={focus}
          onOpenInContracts={(ckey) => { const name = detailClient.name; setDetailClient(null); setFocus(null); setTabP("contracts"); setCtFocus({ q: name, ckey: ckey ?? null, n: Date.now() }); }}
        />
      )}

      {importing && <ClientImport onClose={() => setImporting(false)} onDone={() => { void loadAll(); }} />}

      {showForm && (
        <NewClientForm
          onSave={saveClientProject}
          onClose={() => setShowForm(false)}
          roles={roles}
          projectTypes={projectTypes}
          blueprints={blueprints}
        />
      )}

      {editing && (
        <NewClientForm
          key={editing.project?.id ?? editing.client?.id}
          client={editing.client}
          project={editing.project}
          onSave={saveClientProject}
          onClose={() => setEditing(null)}
          roles={roles}
          projectTypes={projectTypes}
          blueprints={blueprints}
          soldFrom={handoffId ? soldSummary : null}
        />
      )}

      {deleteTarget && (
        <div className="cl-del-backdrop" onMouseDown={() => setDeleteTarget(null)}>
          <div className="cl-del" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3 className="cl-del-title">Delete {deleteTarget.client.name}?</h3>
            {deleteTarget.count === 0 ? (
              <p className="cl-del-text">This client has no projects. Deleting it cannot be undone.</p>
            ) : (
              <>
                <p className="cl-del-text">
                  This permanently deletes <b>{deleteTarget.count} project{deleteTarget.count === 1 ? "" : "s"}</b>
                  {deleteImpact === null ? " and everything invoiced against them"
                    : deleteImpact.invoices > 0
                      ? <> and <b>{deleteImpact.invoices} invoice{deleteImpact.invoices === 1 ? "" : "s"}</b></>
                      : " (no invoices yet)"}. This cannot be undone.
                </p>
                {deleteImpact !== null && deleteImpact.entries > 0 && (
                  <p className="cl-del-note">
                    {deleteImpact.entries} logged calendar {deleteImpact.entries === 1 ? "entry" : "entries"} will be
                    kept but left without a project, so they stop counting towards backlog and bonus.
                  </p>
                )}
                <label className="cl-del-confirm">
                  <span>Type <b>{deleteTarget.client.name}</b> to confirm</span>
                  <input value={deleteTyped} autoFocus onChange={(e) => setDeleteTyped(e.target.value)} />
                </label>
              </>
            )}
            <div className="cl-del-actions">
              <button className="cl-del-cancel" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button className="cl-del-go"
                disabled={deleteTarget.count > 0 && deleteTyped.trim() !== deleteTarget.client.name}
                onClick={doDeleteClient}>Delete client</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
/* ============================================================================
   CUSTOMER SUCCESS — retention, health, renewals and expansion (/success)
   ============================================================================ */
const CSI: Record<string, string> = {
  cross: "M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.3-4.3",
  send: "M22 2 11 13M22 2l-7 20-4-9-9-4z",
  heart: "M12 20.5s-7.5-4.4-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.8-7.5 10.2-7.5 10.2z",
  phone: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z",
  task: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  cal: "M19 4H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zM16 2v4M8 2v4M3 10h18",
  alert: "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z",
  rows: "M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01",
  cols: "M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z",
  repeat: "m17 1 4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3",
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  plus: "M12 5v14M5 12h14",
  x: "M6 6l12 12M18 6L6 18",
  star: "M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z",
  bolt: "M13 2 3 14h9l-1 8 10-12h-9l1-8z",
  trend: "M23 6l-9.5 9.5-5-5L1 18M17 6h6v6",
  down: "M23 18l-9.5-9.5-5 5L1 6M17 18h6v-6",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4",
  check: "M20 6 9 17l-5-5",
  arrow: "M5 12h14M13 6l6 6-6 6",
  chevR: "m9 6 6 6-6 6",
  euro: "M4 10h12M4 14h9M19 6a7.7 7.7 0 0 0-5.2-2A7.9 7.9 0 0 0 6 12c0 4.4 3.5 8 7.8 8 2 0 3.8-.8 5.2-2",
  play: "M5 3l14 9-14 9z",
  trash: "M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6",
  pin: "M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  up: "M12 19V5M6 11l6-6 6 6",
  dn: "M12 5v14M6 13l6 6 6-6",
  clip: "M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5",
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  din: "M17 7L7 17M7 17h9M7 17V8",
  dout: "M7 17L17 7M17 7H8M17 7v9",
  text: "M4 7V5h16v2M9 19h6M12 5v14",
  code: "M16 18l6-6-6-6M8 6l-6 6 6 6",
  page: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4",
  move: "M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20",
  undo: "M3 7v6h6M3.5 13a9 9 0 1 0 2.1-9.4L3 7",
  bold: "M6 4h8a4 4 0 0 1 0 8H6zM6 12h9a4 4 0 0 1 0 8H6z",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  flag: "M5 21V4M5 4h11l-2 4 2 4H5",
  stop: "M7 7h10v10H7z",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  more: "M5 11.2a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6zM12 11.2a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6zM19 11.2a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6z",
};
/** colours a blueprint folder can have */
const FOLDER_COLORS = ["#0a6f4d", "#2f6fd6", "#7c3aed", "#c2410c", "#b7791f", "#0f766e", "#be185d", "#475569"];
/** Activity: its columns, what each one can filter on */
type CsLogCol = "when" | "client" | "mail" | "to" | "status";
type CsLogFilter = { when: "any" | "today" | "7" | "30" | "90"; client: string; mail: string[]; mailQ: string; to: string; status: string[] };
const CS_LOG_NOF: CsLogFilter = { when: "any", client: "", mail: [], mailQ: "", to: "", status: [] };
/** A list column's header: click it for its sort and filter menu (over everything, never clipped) */
function CsColHead({ label, open, onToggle, active, sort, right, children }: { label: string; open: boolean; onToggle: () => void; active?: boolean; sort?: "asc" | "desc" | null; right?: boolean; children: ReactNode }) {
  const bRef = useRef<HTMLButtonElement>(null);
  const mRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    if (!open || !bRef.current) { setPos(null); return; }
    const r = bRef.current.getBoundingClientRect(), w = 264;
    setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(right ? r.right - w : r.left, window.innerWidth - w - 8)) });
  }, [open, right]);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!mRef.current?.contains(e.target as Node) && !bRef.current?.contains(e.target as Node)) onToggle(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onToggle(); };
    document.addEventListener("mousedown", out); document.addEventListener("keydown", key); window.addEventListener("resize", onToggle);
    return () => { document.removeEventListener("mousedown", out); document.removeEventListener("keydown", key); window.removeEventListener("resize", onToggle); };
  }, [open, onToggle]);
  return (
    <>
      <button ref={bRef} type="button" className={`cs9-th ${open ? "is-open" : ""} ${active ? "is-active" : ""}`} onClick={onToggle} aria-expanded={open} aria-haspopup="menu">
        <span>{label}</span>
        {sort && <b className="cs9-th-s">{sort === "asc" ? "↑" : "↓"}</b>}
        {active && <i className="cs9-th-dot" aria-hidden="true" />}
        <svg className="cs9-th-c" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && pos && createPortal(<div ref={mRef} className="cs9-thm" role="menu" style={{ top: pos.top, left: pos.left }}>{children}</div>, document.body)}
    </>
  );
}
/** A small menu button for the page header (one line): the menu opens under it, over everything. */
type CsDropItem = { key: string; label: string; hint?: string; icon?: keyof typeof CSI; n?: number; on?: boolean; disabled?: boolean; onSelect: () => void;
  /** a heading the item sits under (shown once, where the group starts) */ group?: string;
  /** shown as a tile (side by side with the next tiles) — with `short` as its name */ tile?: boolean; short?: string };
function CsDrop({ label, icon, items, primary, title, className = "", menuW, menuClass = "" }: { label: ReactNode; icon?: keyof typeof CSI; items: CsDropItem[]; primary?: boolean; title?: string; className?: string; menuW?: number; menuClass?: string }) {
  const [pos, setPos] = useState<{ top: number; left: number; w: number } | null>(null);
  const bRef = useRef<HTMLButtonElement>(null);
  const mRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pos) return;
    const out = (e: MouseEvent) => { if (!mRef.current?.contains(e.target as Node) && !bRef.current?.contains(e.target as Node)) setPos(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setPos(null); };
    const gone = () => setPos(null);
    document.addEventListener("mousedown", out); document.addEventListener("keydown", key); window.addEventListener("resize", gone);
    return () => { document.removeEventListener("mousedown", out); document.removeEventListener("keydown", key); window.removeEventListener("resize", gone); };
  }, [pos]);
  const toggle = () => {
    if (pos) { setPos(null); return; }
    const r = bRef.current!.getBoundingClientRect();
    const w = Math.min(window.innerWidth - 16, Math.max(menuW ?? 250, r.width));
    setPos({ top: r.bottom + 8, left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), w });
  };
  return (
    <>
      <button ref={bRef} type="button" className={`csa-drop ${primary ? "is-primary" : ""} ${pos ? "is-open" : ""} ${className}`} onClick={toggle} aria-haspopup="menu" aria-expanded={!!pos} title={title}>
        {icon && <CsIco n={icon} s={14} />}<span className="csa-drop-l">{label}</span>
        <svg className="csa-drop-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {pos && createPortal(
        <div ref={mRef} className={`csa-drop-m ${menuClass}`} role="menu" style={{ top: pos.top, left: pos.left, minWidth: pos.w }}>
          {(() => {
            // runs of items: a heading where a group starts, tiles side by side, the rest as rows
            const runs: { g?: string; tile: boolean; list: CsDropItem[] }[] = [];
            items.forEach((it) => { const l = runs[runs.length - 1]; if (l && l.g === it.group && l.tile === !!it.tile) l.list.push(it); else runs.push({ g: it.group, tile: !!it.tile, list: [it] }); });
            const pick = (it: CsDropItem) => { setPos(null); it.onSelect(); };
            return runs.map((r, ri) => (
              <Fragment key={ri}>
                {r.g && (ri === 0 || runs[ri - 1].g !== r.g) && <span className="csa-drop-gh">{r.g}</span>}
                {r.tile ? (
                  <div className="csa-drop-tiles" role="group" aria-label={r.g}>
                    {r.list.map((it) => (
                      <button key={it.key} type="button" role="menuitemradio" aria-checked={!!it.on} className={`csa-drop-tile ${it.on ? "is-on" : ""}`} disabled={it.disabled} title={it.hint} onClick={() => pick(it)}>
                        <span className="csa-drop-tile-h">{it.icon && <span className="csa-drop-i"><CsIco n={it.icon} s={14} /></span>}{it.on && <span className="csa-drop-ok"><CsIco n="check" s={12} /></span>}</span>
                        <b>{it.n ?? "—"}</b><i>{it.short ?? it.label}</i>
                      </button>
                    ))}
                  </div>
                ) : r.list.map((it) => (
                  <button key={it.key} type="button" role="menuitem" className={it.on ? "is-on" : ""} disabled={it.disabled} onClick={() => pick(it)}>
                    {it.icon && <span className="csa-drop-i"><CsIco n={it.icon} s={14} /></span>}
                    <span className="csa-drop-t"><b>{it.label}</b>{it.hint && <i>{it.hint}</i>}</span>
                    {it.n != null && <em>{it.n}</em>}
                    {it.on ? <span className="csa-drop-ok"><CsIco n="check" s={13} /></span> : menuClass.includes("is-views") && <span className="csa-drop-go"><CsIco n="chevR" s={13} /></span>}
                  </button>
                ))}
              </Fragment>
            ));
          })()}
        </div>, document.body)}
    </>
  );
}
const CsIco = ({ n, s = 16 }: { n: keyof typeof CSI; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={CSI[n]} /></svg>
);
const csMoney = (n: number) => `${n < 0 ? "−" : ""}€${String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
const csShort = (n: number) => (Math.abs(n) >= 1e6 ? `€${(n / 1e6).toFixed(2).replace(".", ",")}M` : Math.abs(n) >= 1e4 ? `€${Math.round(n / 1000)}k` : csMoney(n));
const csDate = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");
const csInitials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
const todayIso = () => new Date().toISOString().slice(0, 10);
const UPS_TONE: Record<string, string> = { idea: "slate", planned: "teal", contacted: "blue", proposal: "gold", won: "jade", lost: "coral" };
const HEALTH_TONE: Record<CsHealthStatus, string> = { green: "Healthy", amber: "Watch", red: "At risk" };

/** Everything the CS page and the per-client upsells need from the catalogue and the team. */
function useCsCatalog() {
  const [products, setProducts] = useState<CatProduct[]>([]);
  const [services, setServices] = useState<CatService[]>([]);
  const [people, setPeople] = useState<Employee[]>([]);
  const [me, setMe] = useState<string | null>(null);
  useEffect(() => {
    loadProducts().then((xs) => setProducts(xs.filter((p) => p.active !== false))).catch(() => {});
    loadServices().then((xs) => setServices(xs.filter((s) => s.active !== false))).catch(() => {});
    listEmployees().then(setPeople).catch(() => {});
    supabase.auth.getUser().then(({ data }) => setMe(data.user?.id ?? null));
  }, []);
  /** The people to offer as owners (laid-off ones keep their name on old records only). */
  const pickable = people.filter((p) => !p.former);
  return { products, services, people, pickable, me };
}
type CsCatalog = ReturnType<typeof useCsCatalog>;

function CsAvatar({ name, tone = 0, size = 26, title, id }: { name: string; tone?: number; size?: number; title?: string; id?: string | null }) {
  return <span className={`csx-av is-t${tone % 5}`} style={{ width: size, height: size, fontSize: size * 0.38 }} title={title ?? name}><PicOr id={id} name={name}>{csInitials(name)}</PicOr></span>;
}

/* ---------- the upsell editor (shared by the page and the client popup) ---------- */
function UpsellEditor({ initial, clientName, cat, onClose, onSaved, onDeleted }: {
  initial: Partial<CsUpsell> & { client_id: string };
  clientName: string; cat: CsCatalog;
  onClose: () => void; onSaved: (u: CsUpsell) => void; onDeleted?: (id: string) => void;
}) {
  const [u, setU] = useState<Partial<CsUpsell> & { client_id: string }>({ kind: "product", status: "idea", est_value: 0, motion: "upsell", ...initial });
  // the upsell / cross-sell pipelines: saving one here opens its deal there (129_expansion_pipelines.sql)
  const [expPipes, setExpPipes] = useState<{ id: string; name: string; kind: string }[] | null>(null);
  useEffect(() => {
    let off = false;
    supabase.from("pipelines").select("*").then(({ data }) => {
      if (off) return;
      const ps = ((data ?? []) as any[]).filter((p) => p.expansion_kind).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.created_at).localeCompare(String(b.created_at)));
      setExpPipes(ps.map((p) => ({ id: p.id, name: p.name, kind: p.expansion_kind })));
    });
    return () => { off = true; };
  }, []);
  const motion = (u.motion ?? "upsell") as keyof typeof MOTION_LABEL;
  const motionPipe = expPipes?.find((p) => p.kind === motion) ?? null;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [askDel, setAskDel] = useState(false);
  const nav = useNavigate();
  const set = (p: Partial<CsUpsell>) => setU((x) => ({ ...x, ...p }));
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !askDel) onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose, askDel]);
  const tierOpts = cat.products.flatMap((p) => p.tiers.map((t) => ({ value: `${p.id}|${t.id}`, label: `${p.name} · ${t.name}`, hint: csMoney(t.price), price: t.price, name: `${p.name} ${t.name}` })));
  const itemValue = u.kind === "product" ? u.product_id ?? "" : u.kind === "service" ? u.service_id ?? "" : u.kind === "tier" ? (u.product_id && u.tier_id ? `${u.product_id}|${u.tier_id}` : "") : "";
  const pickItem = (v: string) => {
    if (u.kind === "product") {
      const p = cat.products.find((x) => x.id === v);
      const price = p?.tiers?.[0]?.price ?? 0;
      set({ product_id: v || null, tier_id: null, service_id: null, title: u.title?.trim() ? u.title : p?.name ?? "", est_value: u.est_value || price });
    } else if (u.kind === "service") {
      const sv = cat.services.find((x) => x.id === v);
      set({ service_id: v || null, product_id: null, tier_id: null, title: u.title?.trim() ? u.title : sv?.name ?? "" });
    } else if (u.kind === "tier") {
      const o = tierOpts.find((x) => x.value === v);
      const [pid, tid] = v.split("|");
      set({ product_id: pid || null, tier_id: tid || null, service_id: null, title: u.title?.trim() ? u.title : o ? `Upgrade to ${o.name}` : "", est_value: u.est_value || o?.price || 0 });
    }
  };
  const save = async () => {
    if (!u.title?.trim()) { setErr("Give it a name."); return; }
    setBusy(true); setErr(null);
    const r = await saveUpsell({ ...u, title: u.title! });
    setBusy(false);
    if (r.error || !r.upsell) { setErr(r.error); return; }
    onSaved(r.upsell); onClose();
  };
  const toDeal = async () => {
    if (!u.id) return;
    setBusy(true); setErr(null);
    const r = await convertUpsellToDeal(u as CsUpsell, clientName);
    setBusy(false);
    if (r.error || !r.dealId) { setErr(r.error ?? "Could not create the deal."); return; }
    onSaved({ ...(u as CsUpsell), deal_id: r.dealId, status: u.status === "idea" || u.status === "planned" ? "proposal" : (u.status as CsUpsell["status"]) });
    nav(`/sales?tracking=${r.dealId}`);
  };
  return createPortal(
    <div className="csx-modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="csx-modal" role="dialog" aria-modal="true" aria-label="Upsell">
        <header className="csx-modal-h">
          <span className="csx-modal-ico"><CsIco n="trend" s={18} /></span>
          <div><span className="csx-eyebrow">{u.id ? MOTION_LABEL[motion] : `New ${MOTION_LABEL[motion].toLowerCase()}`} · {clientName}</span><h3>{u.title?.trim() || (motion === "cross_sell" ? "What else could they buy?" : "What more could they buy?")}</h3></div>
          <button type="button" className="csx-x" onClick={onClose} aria-label="Close"><CsIco n="x" /></button>
        </header>
        <div className="csx-modal-b">
          <div className="csx-motion" role="radiogroup" aria-label="Upsell or cross-sell">
            {(["upsell", "cross_sell"] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={motion === k} className={`csx-motion-b ${motion === k ? "is-on" : ""}`} disabled={!!u.deal_id && motion !== k}
                onClick={() => set({ motion: k })}>
                <b>{MOTION_LABEL[k]}</b>
                <em>{k === "upsell" ? "More of what they have: seats, a higher tier, more scope" : "Something they don't have yet: another product or service"}</em>
              </button>
            ))}
          </div>
          {expPipes && (
            <p className={`csx-motion-note ${motionPipe || u.deal_id ? "is-on" : ""}`}>
              {u.deal_id ? <>Its deal is in Sales — the deal leads: won, lost, its name and value come from it.</>
                : motionPipe ? <>Saving it opens its deal in <b>{motionPipe.name}</b> (Sales), one and the same.</>
                  : <>No {MOTION_LABEL[motion].toLowerCase()} pipeline yet: mark one in Settings › Pipelines and each {MOTION_LABEL[motion].toLowerCase()} gets its deal there.</>}
            </p>
          )}
          <div className="csx-seg" role="tablist">
            {([["product", "Product"], ["tier", "Higher tier"], ["service", "Service"], ["other", "Other"]] as const).map(([k, l]) => (
              <button key={k} type="button" className={u.kind === k ? "is-on" : ""} onClick={() => set({ kind: k, product_id: null, tier_id: null, service_id: null })}>{l}</button>
            ))}
          </div>
          {u.kind !== "other" && (
            <label className="csx-f">
              <span>{u.kind === "service" ? "Service" : u.kind === "tier" ? "Product tier" : "Product"}</span>
              <Select value={itemValue} onChange={pickItem} placeholder="Pick one…" searchable
                options={u.kind === "product" ? cat.products.map((p) => ({ value: p.id!, label: p.name, hint: p.kind }))
                  : u.kind === "service" ? cat.services.map((sv) => ({ value: sv.id!, label: sv.name }))
                  : tierOpts.map(({ value, label, hint }) => ({ value, label, hint }))} />
            </label>
          )}
          <label className="csx-f"><span>Name</span><input value={u.title ?? ""} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Move to Enterprise, add FP&A" /></label>
          <div className="csx-f-row">
            <label className="csx-f"><span>Estimated value / year</span><span className="csx-money"><NumInput type="number" min={0} value={u.est_value ?? 0} onFocus={(e) => e.target.select()} onChange={(e) => set({ est_value: Number(e.target.value) || 0 })} /><em>€</em></span></label>
            <label className="csx-f"><span>Best moment to contact</span><input type="date" value={u.ideal_contact_date ?? ""} onChange={(e) => set({ ideal_contact_date: e.target.value || null })} /></label>
          </div>
          <div className="csx-f-row">
            <label className="csx-f"><span>Status</span>
              <Select value={u.status ?? "idea"} onChange={(v) => set({ status: v as CsUpsell["status"] })} options={UPSELL_STATUSES.map((x) => ({ value: x.key, label: x.label }))} />
            </label>
            <label className="csx-f"><span>Owner</span>
              <Select value={u.owner_id ?? ""} onChange={(v) => set({ owner_id: v || null })} placeholder="Nobody yet" searchable
                options={[{ value: "", label: "Nobody yet" }, ...cat.pickable.map((p) => ({ value: p.id, label: p.name }))]} />
            </label>
          </div>
          <label className="csx-f"><span>Notes</span><textarea rows={3} value={u.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} placeholder="Why now, who to talk to, what they said…" /></label>
          {u.deal_id && <button type="button" className="csx-link" onClick={() => nav(`/sales?tracking=${u.deal_id}`)}><CsIco n="arrow" s={14} />Open its deal</button>}
          {err && <p className="csx-err">{err}</p>}
        </div>
        <footer className="csx-modal-f">
          {u.id && onDeleted && (askDel ? (
            <span className="csx-ask">Delete it?
              <button type="button" className="is-yes" onClick={async () => { const e = await deleteUpsell(u.id!); if (e) { setErr(e); return; } onDeleted(u.id!); onClose(); }}>Delete</button>
              <button type="button" onClick={() => setAskDel(false)}>Keep</button></span>
          ) : <button type="button" className="csx-ghost is-danger" onClick={() => setAskDel(true)}><CsIco n="trash" s={14} />Delete</button>)}
          <span className="csx-sp" />
          {u.id && !u.deal_id && <button type="button" className="csx-ghost" disabled={busy} onClick={toDeal}><CsIco n="bolt" s={14} />Create deal</button>}
          <button type="button" className="csx-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="csx-primary" disabled={busy} onClick={save}>{busy ? "Saving…" : u.id ? "Save" : `Add ${MOTION_LABEL[motion].toLowerCase()}`}</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

function UpsellCard({ u, clientName, ownerName, onOpen, i = 0 }: { u: CsUpsell; clientName?: string; ownerName?: string; onOpen: () => void; i?: number }) {
  const late = u.ideal_contact_date && u.ideal_contact_date < todayIso() && !["won", "lost"].includes(u.status);
  return (
    <button type="button" className={`csx-up is-${UPS_TONE[u.status]}`} onClick={onOpen} style={{ ["--i" as any]: i }}>
      {clientName && <span className="csx-up-client">{clientName}</span>}
      <b>{u.title}</b>
      <span className="csx-up-meta">
        <em>{csShort(u.est_value)}/yr</em>
        {u.ideal_contact_date && <span className={late ? "is-late" : ""}><CsIco n="cal" s={11} />{csDate(u.ideal_contact_date)}</span>}
        {ownerName && <CsAvatar name={ownerName} size={20} />}
        {u.motion === "cross_sell" && <span className="csx-up-motion">Cross-sell</span>}
        {u.deal_id && <span className="csx-up-deal">Deal</span>}
      </span>
    </button>
  );
}

/* ---------- per-client upsells (a section of the client popup) ---------- */
/** Each client's upsells as last read: the tab shows at once when you come back, then refreshes quietly. */
const UPSELL_CACHE = new Map<string, CsUpsell[]>();
export function ClientUpsells({ clientId, clientName, motion }: {
  clientId: string; clientName?: string;
  /** Only upsells or only cross-sells (client_upsells.motion, 129_expansion_pipelines.sql); both when left out. */
  motion?: "upsell" | "cross_sell";
}) {
  const isCross = motion === "cross_sell";
  const word = isCross ? "cross-sell" : "upsell";
  const cat = useCsCatalog();
  const [list, setListRaw] = useState<CsUpsell[] | null>(() => UPSELL_CACHE.get(clientId) ?? null);
  const setList = (v: CsUpsell[] | null | ((xs: CsUpsell[] | null) => CsUpsell[] | null)) => setListRaw((cur) => {
    const next = typeof v === "function" ? v(cur) : v;
    if (next) UPSELL_CACHE.set(clientId, next);
    return next;
  });
  const [missing, setMissing] = useState(false);
  const [edit, setEdit] = useState<(Partial<CsUpsell> & { client_id: string }) | null>(null);
  const [making, setMaking] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    supabase.from("client_upsells").select("*").eq("client_id", clientId).order("created_at", { ascending: false }).then(({ data, error }) => {
      if (!alive) return;
      if (error) { setMissing(true); setList([]); return; }
      setList(((data ?? []) as any[]).filter((u) => !motion || (u.motion ?? "upsell") === motion).map((u) => ({ ...u, est_value: Number(u.est_value) || 0 })));
    });
    return () => { alive = false; };
  }, [clientId, reload]);
  const name = clientName ?? "This client";
  const open = (list ?? []).filter((u) => !["won", "lost"].includes(u.status));
  const won = (list ?? []).filter((u) => u.status === "won");
  const personName = (id: string | null) => (id ? cat.people.find((p) => p.id === id)?.name : undefined);
  const upsert = (u: CsUpsell) => setList((xs) => (xs ?? []).some((x) => x.id === u.id) ? (xs ?? []).map((x) => x.id === u.id ? u : x) : [u, ...(xs ?? [])]);
  return (
    <div className="csx-cu">
      <div className="csx-cu-top">
        <div className="csx-cu-figs">
          <span><em>Open pipeline</em><b>{csMoney(open.reduce((t, u) => t + u.est_value, 0))}</b><i>{open.length} {word}{open.length === 1 ? "" : "s"} · per year</i></span>
          <span><em>Won</em><b className="is-jade">{csMoney(won.reduce((t, u) => t + u.est_value, 0))}</b><i>{won.length} so far</i></span>
          <span><em>Next moment</em><b>{open.filter((u) => u.ideal_contact_date).sort((a, b) => a.ideal_contact_date!.localeCompare(b.ideal_contact_date!))[0]?.ideal_contact_date ? csDate(open.filter((u) => u.ideal_contact_date).sort((a, b) => a.ideal_contact_date!.localeCompare(b.ideal_contact_date!))[0].ideal_contact_date) : "—"}</b><i>best time to call</i></span>
        </div>
        <button type="button" className="csx-new-ups" disabled={missing} onClick={() => setMaking(true)}>
          <span className="csx-new-ups-ico"><CsIco n="plus" s={16} /></span>
          <span className="csx-new-ups-t"><b>New {word}</b><i>Opens a deal</i></span>
        </button>
      </div>
      {missing ? <CsLocked what="Upsell planning" /> : list == null ? <div className="csx-cu-load"><span /><span /><span /></div> : list.length === 0 ? (
        <button type="button" className="csx-empty" onClick={() => setMaking(true)}>
          <span className="csx-empty-ico"><CsIco n={isCross ? "cross" : "trend"} s={22} /></span>
          <b>No {word}s yet</b><i>{isCross ? `Something new ${name} could buy — another product line, another service — as a deal in a cross-sell pipeline.` : `More of what ${name} already has — a higher tier, more users, more services — as a deal in an upsell pipeline.`}</i>
        </button>
      ) : (
        <div className="csx-cu-board">
          {UPSELL_STATUSES.map((st) => {
            const xs = (list ?? []).filter((u) => u.status === st.key);
            if (!xs.length && (st.key === "lost" || st.key === "won")) return null;
            return (
              <div key={st.key} className={`csx-col is-${UPS_TONE[st.key]}`}>
                <div className="csx-col-h"><i />{st.label}<em>{xs.length}</em></div>
                {xs.map((u, i) => <UpsellCard key={u.id} u={u} i={i} ownerName={personName(u.owner_id)} onOpen={() => setEdit(u)} />)}
              </div>
            );
          })}
        </div>
      )}
      {edit && <UpsellEditor initial={edit} clientName={name} cat={cat} onClose={() => setEdit(null)} onSaved={upsert}
        onDeleted={(id) => setList((xs) => (xs ?? []).filter((x) => x.id !== id))} />}
      {making && <NewUpsellDeal clientId={clientId} clientName={name} cat={cat} kind={motion ?? "upsell"} onClose={() => setMaking(false)}
        onCreated={() => { setMaking(false); setReload((n) => n + 1); }} />}
    </div>
  );
}

/**
 * New upsell = a new deal. Pick one of the pipelines marked "Upsell" (Settings › Pipelines), name it and pick
 * the product: the deal is made there for the client's company, in its first phase, with you as owner — and the
 * client's upsell comes with it (129_expansion_pipelines.sql links the two; the deal leads from then on).
 */
function NewUpsellDeal({ clientId, clientName, cat, kind = "upsell", onClose, onCreated }: {
  clientId: string; clientName: string; cat: CsCatalog; kind?: "upsell" | "cross_sell"; onClose: () => void; onCreated: (dealId: string) => void;
}) {
  const word = kind === "cross_sell" ? "cross-sell" : "upsell";
  const Word = kind === "cross_sell" ? "Cross-sell" : "Upsell";
  const navigate = useNavigate();
  const [pipes, setPipes] = useState<{ id: string; name: string; description: string | null }[] | null>(null);
  const [company, setCompany] = useState<string | null | undefined>(undefined);
  const [step, setStep] = useState<0 | 1>(0);
  const [pipe, setPipe] = useState<string | null>(null);
  const [productId, setProductId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [named, setNamed] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    supabase.from("pipelines").select("*").then(({ data }) => {
      if (off) return;
      const ps = ((data ?? []) as any[]).filter((p) => p.expansion_kind === kind)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.created_at).localeCompare(String(b.created_at)));
      setPipes(ps.map((p) => ({ id: p.id, name: p.name, description: p.description ?? null })));
      if (ps.length === 1) setPipe(ps[0].id);
    });
    supabase.from("clients").select("company_id").eq("id", clientId).maybeSingle().then(({ data }) => { if (!off) setCompany((data as any)?.company_id ?? null); });
    return () => { off = true; };
  }, [clientId, kind]);
  /** Closing after the deal was made still refreshes the upsells. */
  const close = () => { if (busy) return; if (made) onCreated(made); else onClose(); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const product = cat.products.find((p) => p.id === productId) ?? null;
  const priceOf = (p: CatProduct) => p.tiers?.[0]?.price ?? 0;
  const per = (p: CatProduct) => (p.billing === "recurring" ? (p.billing_period === "monthly" ? "/mo" : "/yr") : "");
  const pick = (id: string) => {
    setProductId(id);
    const p = cat.products.find((x) => x.id === id);
    if (p && !named) setName(`${clientName} · ${p.name}`);
  };
  const list = cat.products.filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()));
  const pipeName = pipes?.find((p) => p.id === pipe)?.name ?? "";
  const canNext = !!pipe;
  const canCreate = !!pipe && !!product && name.trim().length > 1 && !!company;
  const create = async () => {
    if (!canCreate || !pipe || !product?.id) return;
    setBusy(true); setErr(null);
    const { phases } = await loadPipeline(pipe).catch(() => ({ phases: [] as any[] }));
    const first = (phases as any[]).filter((p) => p.sales_visible !== false && !p.sales_outcome)[0]?.id ?? (phases as any[])[0]?.id ?? null;
    const id = await createTracking({
      // the product you picked, with no price: the value is set by hand on the deal's calculator
      company_id: company!, pipeline_id: pipe, products: [{ id: product.id, price: 0 }],
      current_phase_id: first, contactIds: [], deal_name: name.trim(),
    });
    if (!id) { setBusy(false); setErr("The deal couldn't be created. Try again, or create it in Sales."); return; }
    if (cat.me) await setTrackingOwner(id, cat.me).catch(() => {});
    setBusy(false);
    setMade(id);
  };
  const STEPS = ["Pipeline", "Deal"];
  return createPortal(
    <div className="nud-back" onMouseDown={close}>
      <div className={`nud is-${kind}`} role="dialog" aria-modal="true" aria-label={`New ${word}`} onMouseDown={(e) => e.stopPropagation()}>
        <header className="nud-head">
          <span className="nud-ico"><CsIco n={kind === "cross_sell" ? "cross" : "trend"} s={18} /></span>
          <div className="nud-t"><small>New {word} · {clientName}</small><h3>{made ? "The deal is ready" : step === 0 ? `Which ${word} pipeline?` : "Name it and pick the product"}</h3></div>
          {!made && (
            <ol className="nud-steps">
              {STEPS.map((s, i) => <li key={s} className={i === step ? "is-on" : i < step ? "is-done" : ""}><i>{i < step ? "✓" : i + 1}</i>{s}</li>)}
            </ol>
          )}
          <button type="button" className="nud-x" onClick={close} disabled={busy} aria-label="Close"><CsIco n="x" s={16} /></button>
        </header>

        <div className="nud-body" key={made ? "done" : step}>
          {made ? (
            <div className="nud-done">
              <span className="nud-done-ico"><CsIco n="check" s={26} /></span>
              <b>{name.trim()}</b>
              <p>Created in <em>{pipeName}</em> for {clientName}, with {product?.name}. It's on this client's {word}s and in Sales; from now on the deal leads (phase, value, won or lost).</p>
            </div>
          ) : step === 0 ? (
            pipes == null ? <div className="nud-load"><span /><span /></div> : pipes.length === 0 ? (
              <div className="nud-empty">
                <b>No {word} pipelines yet</b>
                <p>Mark a pipeline as <em>{Word}</em> in Settings › Pipelines (the switch in its editor), then come back: new {word}s become deals there.</p>
                <button type="button" className="nud-btn is-ghost" onClick={() => { onClose(); navigate("/settings/pipeline"); }}>Open Settings › Pipelines</button>
              </div>
            ) : (
              <div className="nud-pipes" role="radiogroup">
                {pipes.map((p, i) => (
                  <button key={p.id} type="button" role="radio" aria-checked={pipe === p.id} className={`nud-pipe ${pipe === p.id ? "is-on" : ""}`} style={{ animationDelay: `${i * 40}ms` }}
                    onClick={() => setPipe(p.id)} onDoubleClick={() => { setPipe(p.id); setStep(1); }}>
                    <span className="nud-pipe-ico"><CsIco n={kind === "cross_sell" ? "cross" : "trend"} s={16} /></span>
                    <span className="nud-pipe-t"><b>{p.name}</b><i>{p.description || `${Word} pipeline`}</i></span>
                    <span className="nud-radio" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )
          ) : (
            <div className="nud-deal">
              <label className="nud-field">
                <span>Deal name</span>
                <input value={name} autoFocus placeholder={`${clientName} · …`} onChange={(e) => { setName(e.target.value); setNamed(true); }} />
              </label>
              <div className="nud-field">
                <span>Product</span>
                <div className="nud-search"><CsIco n="search" s={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the catalog" /></div>
                <div className="nud-prods" role="radiogroup">
                  {list.length === 0 ? <p className="nud-muted">No product matches.</p> : list.map((p) => (
                    <button key={p.id} type="button" role="radio" aria-checked={productId === p.id} className={`nud-prod ${productId === p.id ? "is-on" : ""}`} onClick={() => p.id && pick(p.id)}>
                      <span className="nud-prod-ini">{(p.name || "?").slice(0, 1).toUpperCase()}</span>
                      <span className="nud-prod-t"><b>{p.name}</b><i>{p.kind || (p.billing === "recurring" ? "Recurring" : "One-time")}</i></span>
                      <em>{priceOf(p) ? `${csMoney(priceOf(p))}${per(p)}` : "—"}</em>
                      <span className="nud-radio" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
              {company === null && <p className="nud-err">This client has no company in the CRM, so the deal has nowhere to go. Link one in the client's details first.</p>}
            </div>
          )}
          {err && <p className="nud-err">{err}</p>}
        </div>

        <footer className="nud-foot">
          {made ? <>
            <span className="nud-sp" />
            <button type="button" className="nud-btn is-ghost" onClick={() => { onCreated(made); navigate(`/sales?tracking=${made}`); }}>Open the deal</button>
            <button type="button" className="nud-btn" onClick={() => onCreated(made)}>Done</button>
          </> : step === 0 ? <>
            <button type="button" className="nud-btn is-ghost" onClick={onClose}>Cancel</button>
            <span className="nud-sp" />
            <button type="button" className="nud-btn" disabled={!canNext} onClick={() => setStep(1)}>Next: the deal</button>
          </> : <>
            <button type="button" className="nud-btn is-ghost" onClick={() => setStep(0)} disabled={busy}>Back</button>
            <span className="nud-sp" />
            <button type="button" className="nud-btn" disabled={!canCreate || busy} onClick={() => void create()}>{busy ? "Creating…" : "Create the deal"}</button>
          </>}
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/* ---------- the page ---------- */
interface CsLog { client_id: string; contacted_at: string; reason: string | null; channel: string | null; contact_name?: string | null; direction?: "in" | "out" | null; source?: string | null; logged_by?: string | null }
interface CsClient {
  id: string; name: string; website: string;
  arr: number; lines: Line[];
  last: string | null; lastWhy: string | null; days: number | null;
  /** days since they last reached us / we last reached them, and which way the last contact went */
  daysIn: number | null; daysOut: number | null; lastDir: "in" | "out" | null;
  /** who it was: on our side (our team) and on theirs, for the last contact and the last one each way */
  lastUs: string; lastThem: string; inUs: string; inThem: string; outUs: string; outThem: string;
  owners: string[]; primary: string | null;
  /** days since the last contact / the client's cadence (Infinity when never contacted) */
  ratio: number; cadence: number;
  health: CsHealthStatus | null;
  ren: { end: Date; left: number; value: number; auto: boolean; kind: CsTermKind } | null;
  ups: number; upsValue: number;
  /** how often we should be in touch (its own cadence, else its priority's, else the default) */
  priority: CsPriority | null;
  typeId: string | null;
  contacts: { name?: string; email?: string; billing?: boolean }[];
  /** what needs doing first, highest first */
  score: number;
  /** offering id → has it (Accounts › Products; 175_cs_offerings.sql) */
  offers: Record<string, boolean>;
}
type CsTab = "accounts" | "followups" | "upsells" | "qbr" | "revenue";
/** what the page asks E-mails to open: a new sequence / template, or a campaign with its audience ready (from Accounts › Products) */
type FuCmd = { k: "seq" | "tpl" | "camp"; n: number; name?: string; audience?: CsSequence["audience"] };
/** Where a renewal date comes from: the product's own term, its deal's contract, or (no term on file) its yearly anniversary. */
type CsTermKind = "term" | "deal" | "anniversary";
const CS_DAY = 864e5;
/** A signed product's next renewal — the same rule the automatic e-mails use. */
function csRenewalOf(l: Line, ct: any): { end: Date; left: number; kind: CsTermKind } | null {
  return renewalOf(l, ct);
}
const PRI_TONE: Record<CsPriority, string> = { high: "coral", medium: "gold", low: "slate" };
/** Does a sequence apply to a client (the same test the sender makes)? */
/** Days a client still has to go without contact before a "quiet" sequence starts for it (0: it's quiet enough; null: no such rule). */
function csQuietLeft(q: CsSequence, c: CsClient): number | null {
  const n = Number(q.audience?.quiet_days) || 0;
  if (!n) return null;
  return c.days == null ? 0 : Math.max(0, n - c.days);
}
function csFits(q: CsSequence, c: CsClient, _cs?: CsData | null, anyQuiet = false): boolean {
  const a = q.audience ?? {};
  if (a.exclude?.includes(c.id)) return false;
  if (!anyQuiet && (csQuietLeft(q, c) ?? 0) > 0) return false;
  if (q.start_mode === "before_renewal" && !c.ren) return false;
  if (a.clients?.length) return a.clients.includes(c.id);
  if (a.priorities?.length && !a.priorities.includes(c.priority ?? "none")) return false;
  if (a.types?.length && !a.types.includes(c.typeId ?? "")) return false;
  if (a.health?.length && !a.health.includes(c.health ?? "none")) return false;
  if (!offersFit(a.offers, c.offers)) return false;
  return true;
}
/** Who a sequence's e-mail goes to for a client. */
function csTo(q: CsSequence, c: CsClient, run: CsRun | null, withLeftOut = false): string[] {
  const out = (xs: string[]) => {
    const ex = withLeftOut ? null : (q.audience?.exclude_emails ?? []);
    return ex?.length ? xs.filter((e) => !ex.includes(e.trim().toLowerCase())) : xs;
  };
  if (run?.to_emails?.length) return out(run.to_emails);
  const cts = c.contacts.filter((x) => x.email && /@/.test(x.email));
  const main = cts.find((x) => !x.billing) ?? cts[0];
  if (q.recipients === "all") return out([...new Set(cts.map((x) => x.email!.trim()))]);
  if (q.recipients === "billing") { const b = cts.filter((x) => x.billing); return out((b.length ? b : main ? [main] : []).map((x) => x.email!.trim())); }
  return out(main ? [main.email!.trim()] : []);
}
const CH_ICON: Record<string, keyof typeof CSI> = { call: "phone", email: "mail", meeting: "users", visit: "pin" };
const csAgo = (days: number | null) => (days == null ? "Never" : days === 0 ? "Today" : days === 1 ? "Yesterday" : days < 90 ? `${days} days ago` : days < 365 ? `${Math.round(days / 30)} months ago` : `${(days / 365).toFixed(1).replace(".", ",")} yr ago`);
const csPct = (n: number) => `${n.toFixed(1).replace(".", ",")}%`;

function CsPanel({ icon, title, sub, tone = "jade", right, children, className = "", i = 0 }: {
  icon: keyof typeof CSI; title: string; sub?: string; tone?: string; right?: ReactNode; children: ReactNode; className?: string; i?: number;
}) {
  return (
    <section className={`csx-panel ${className}`} style={{ ["--i" as any]: i }}>
      <header className="csx-panel-h">
        <span className={`csx-panel-ico is-${tone}`}><CsIco n={icon} s={17} /></span>
        <div className="csx-panel-t"><h3>{title}</h3>{sub && <p>{sub}</p>}</div>
        {right && <div className="csx-panel-r">{right}</div>}
      </header>
      <div className="csx-panel-b">{children}</div>
    </section>
  );
}

/** A section that needs the customer-success tables (17_customer_success.sql) before it can work. */
function CsLocked({ what }: { what: string }) {
  return (
    <div className="csx-locked">
      <span className="csx-locked-ico"><CsIco n="lock" s={16} /></span>
      <div><b>{what} switches on with the customer-success tables</b><span>Run <code>17_customer_success.sql</code> in Supabase, then reload this page.</span></div>
    </div>
  );
}

/** Contact bar: how much of the cadence has gone by since the last contact. */
/** "Antonio ↔ Laura Gil": our person (first name) and theirs, in the order the contact went. */
const csWho = (us: string, them: string, dir: "in" | "out" | null) => {
  const u = us.split(" ")[0];
  if (u && them) return dir === "in" ? `${them} → ${u}` : `${u} → ${them}`;
  return u || them;
};
function CsCadence({ c, wide = false }: { c: CsClient; wide?: boolean }) {
  const late = c.days == null || c.days > c.cadence;
  const soon = !late && (c.days ?? 0) > c.cadence * 0.75;
  if (!wide) {
    // the list: a small ring of how far into its cadence it is (with who moved last inside), the time, and who talked
    const pct = c.days == null ? 100 : Math.min(100, (c.days / c.cadence) * 100);
    const tone = c.days == null ? "never" : late ? "late" : soon ? "soon" : "ok";
    return (
      <span className={`cs11-cad is-${tone}`} title={c.days == null ? `Never contacted · every ${c.cadence} days` : `${c.days} of ${c.cadence} days since the last contact`}>
        <span className="cs11-ring" aria-hidden="true">
          <svg viewBox="0 0 36 36"><circle className="is-bg" cx="18" cy="18" r="15" /><circle className="is-fg" cx="18" cy="18" r="15" pathLength={100} strokeDasharray={`${Math.max(0.01, pct)} 100`} /></svg>
          {c.lastDir ? <CsIco n={c.lastDir === "in" ? "din" : "dout"} s={11} /> : <i />}
        </span>
        <span className="cs11-t">
          <b>{c.days == null ? "Never" : csAgo(c.days)}</b>
          <small>{c.lastUs || c.lastThem ? csWho(c.lastUs, c.lastThem, c.lastDir) : `every ${c.cadence} days`}</small>
        </span>
      </span>
    );
  }
  return (
    <span className={`cs3-cad ${late ? "is-late" : soon ? "is-soon" : ""} ${wide ? "is-wide" : ""}`} title={`Cadence: every ${c.cadence} days`}>
      <span className="cs3-cad-t">{c.lastDir && <em className={`cs4-dir-ico is-${c.lastDir}`} title={c.lastDir === "in" ? "They reached us" : "We reached them"}><CsIco n={c.lastDir === "in" ? "din" : "dout"} s={10} /></em>}<b>{csAgo(c.days)}</b>{c.lastWhy && wide ? <i>{c.lastWhy}</i> : null}</span>
      <span className="cs3-cad-bar"><span style={{ width: `${Math.min(100, ((c.days ?? c.cadence * 2) / c.cadence) * 100)}%` }} /></span>
      {!wide && (c.lastUs || c.lastThem) && <span className="cs3-cad-who" title={`${c.lastDir === "in" ? `${c.lastThem || "Them"} → ${c.lastUs || "us"}` : `${c.lastUs || "Us"} → ${c.lastThem || "them"}`}`}>{csWho(c.lastUs, c.lastThem, c.lastDir)}</span>}
    </span>
  );
}

/* ---------- contact priority: a pill that opens a small menu (over the list, never clipped) ---------- */
function CsPriPick({ value, onPick, disabled, days }: { value: CsPriority | null; onPick: (p: CsPriority | null) => void; disabled?: boolean; days?: Record<CsPriority, number> }) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    window.addEventListener("resize", close); window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [at]);
  const lbl = value ? CS_PRIORITIES.find((x) => x.key === value)!.label : "Set";
  return (
    <>
      <button type="button" className={`cs4-pri-pill ${value ? `is-${PRI_TONE[value]}` : "is-none"}`} disabled={disabled} aria-haspopup="menu" aria-expanded={!!at}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { top: r.bottom + 6, left: Math.min(r.left, window.innerWidth - 220) }); }}>
        <i />{lbl}
      </button>
      {at && createPortal(
        <div className="cs4-pop-layer" onMouseDown={(e) => { if (e.target === e.currentTarget) setAt(null); }}>
          <div className="cs4-pop" role="menu" style={{ top: at.top, left: at.left }} onKeyDown={(e) => { if (e.key === "Escape") setAt(null); }}>
            {CS_PRIORITIES.map((p) => (
              <button key={p.key} type="button" role="menuitemradio" aria-checked={value === p.key} className={`is-${PRI_TONE[p.key]} ${value === p.key ? "is-on" : ""}`} onClick={() => { onPick(p.key); setAt(null); }}>
                <i /><b>{p.label}</b><em>every {days?.[p.key] ?? p.days} days</em>
              </button>
            ))}
            <button type="button" role="menuitemradio" aria-checked={!value} className={`is-none ${!value ? "is-on" : ""}`} onClick={() => { onPick(null); setAt(null); }}><i /><b>No priority</b><em>the default cadence</em></button>
          </div>
        </div>, document.body)}
    </>
  );
}

/* ---------- the accounts list: its columns (chosen and ordered by each person) and ready-made views ---------- */
type CsColKey = "priority" | "health" | "contact" | "owners" | "renewal" | "arr" | "upsell" | "products" | "cadence";
const CS_COL_KEYS: CsColKey[] = ["priority", "health", "contact", "owners", "renewal", "arr", "upsell", "products", "cadence"];
const CS_COL_DEFAULT: CsColKey[] = ["priority", "health", "contact", "owners", "renewal", "arr"];
/** The views a person starts with (Views menu): the old quick filters, now ordinary saved views they can change or delete. */
const CS_PRESET_VIEWS: SavedView[] = [
  { name: "Needs contact", view: { match: "all", conds: [{ id: "cs-needs", field: "needs", op: "yes" }], sort: [{ key: "contact", dir: "desc" }] } },
  { name: "At risk", view: { match: "all", conds: [{ id: "cs-risk", field: "health", op: "in", values: ["red", "amber"] }], sort: [] } },
  { name: "Renewing in 90 days", view: { match: "all", conds: [{ id: "cs-ren", field: "renewIn", op: "lt", min: "91" }], sort: [{ key: "renewal", dir: "asc" }] } },
  { name: "Open upsell", view: { match: "all", conds: [{ id: "cs-up", field: "upsells", op: "gt", min: "0" }], sort: [{ key: "upsValue", dir: "desc" }] } },
  { name: "High priority", view: { match: "all", conds: [{ id: "cs-hi", field: "priority", op: "in", values: ["high"] }], sort: [] } },
  { name: "No owner", view: { match: "all", conds: [{ id: "cs-own", field: "owners", op: "empty" }], sort: [] } },
];
const csFold = (s: string) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const csTone = (id: string) => Math.abs([...id].reduce((t, c) => t + c.charCodeAt(0), 0));

/** Whose accounts the page shows: one round button (a face, or the team), a menu with everyone and how many accounts each looks after. */
function CsOwnerPick({ value, me, people, count, onPick }: {
  /** "" everyone, "__me" my portfolio, or a person's id */
  value: string; me: string | null; people: { id: string; name: string }[];
  count: (id: string) => number; onPick: (v: string) => void;
}) {
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setAt(null); };
    window.addEventListener("resize", close); window.addEventListener("keydown", key);
    return () => { window.removeEventListener("resize", close); window.removeEventListener("keydown", key); };
  }, [at]);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? "Someone";
  // the team, as the two people who look after the most accounts
  const top2 = [...people].filter((p) => count(p.id) > 0).sort((a, b) => count(b.id) - count(a.id)).slice(0, 2);
  const label = value === "__me" ? "My portfolio" : value ? nameOf(value) : "Everyone's accounts";
  const face = (v: string, size: number) => v === "__me" && me ? <CsAvatar id={me} name={nameOf(me)} tone={csTone(me)} size={size} />
    : v ? <CsAvatar id={v} name={nameOf(v)} tone={csTone(v)} size={size} />
    : <span className={`csa-own-team ${top2.length > 1 ? "is-two" : ""}`} style={{ width: size, height: size }}>
      {top2.length ? top2.map((p) => <CsAvatar key={p.id} id={p.id} name={p.name} tone={csTone(p.id)} size={Math.round(size * (top2.length > 1 ? 0.6 : 0.8))} />) : <CsIco n="users" s={Math.round(size * 0.5)} />}
    </span>;
  const f = csFold(q);
  const team = people.filter((p) => p.id !== me && (!f || csFold(p.name).includes(f)))
    .sort((a, b) => count(b.id) - count(a.id) || a.name.localeCompare(b.name));
  const row = (v: string, title: string, n: number) => (
    <button key={v || "all"} type="button" role="menuitemradio" aria-checked={value === v} className={value === v ? "is-on" : ""} onClick={() => { onPick(v); setAt(null); setQ(""); }}>
      {face(v, 32)}
      <span className="csa-own-t"><b>{title}</b><small>{n} account{n === 1 ? "" : "s"}</small></span>
      <i className="csa-own-ok" aria-hidden="true"><CsIco n="check" s={12} /></i>
    </button>
  );
  return (
    <>
      <button type="button" className={`csa-own ${value ? "is-set" : ""} ${at ? "is-open" : ""}`} aria-haspopup="menu" aria-expanded={!!at}
        aria-label={`Showing ${label}: change whose accounts`} title={`${label} — change whose accounts`}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { top: r.bottom + 10, right: Math.max(12, window.innerWidth - r.right) }); }}>
        {face(value, value ? 34 : 36)}
        {value && <i className="csa-own-dot" aria-hidden="true" />}
      </button>
      {at && createPortal(
        <div className="csa-own-layer" onMouseDown={(e) => { if (e.target === e.currentTarget) setAt(null); }}>
          <div className="csa-own-pop" role="menu" aria-label="Whose accounts" style={{ top: at.top, right: at.right }}>
            <header><b>Whose accounts</b><small>The figures and every tab follow it</small></header>
            {people.length > 6 && (
              <label className="csa-own-q"><CsIco n="search" s={14} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find someone…" aria-label="Find someone" /></label>
            )}
            <div className="csa-own-list">
              {!f && row("", "Everyone's accounts", count(""))}
              {!f && me && row("__me", "My portfolio", count(me))}
              {team.length > 0 && <span className="csa-own-k">The team</span>}
              {team.map((p) => row(p.id, p.name, count(p.id)))}
              {f && !team.length && <span className="csa-own-none">Nobody called “{q.trim()}”</span>}
            </div>
          </div>
        </div>, document.body)}
    </>
  );
}

/* ---------- the figures on top: each person picks theirs (pref csKpiSlots), like Clients and Projects ---------- */
const CS_KPI_DEFAULT = ["arr", "nrr", "expansion", "churn", "renewals"];
type CsAccSec = "overview" | "contact" | "emails" | "products" | "upsells" | "qbrs" | "revenue";

/* =====================================================================
   Automatic e-mails — blueprints (styled e-mails with the client's name filled in)
   and sequences (which blueprint, after how many days, to which clients).
   ===================================================================== */
const ACCENTS = ["#0a6f4d", "#12b57f", "#0f766e", "#2563eb", "#7c3aed", "#c2410c", "#b45309", "#334155"];
const HEALTH_KEYS: { key: string; label: string }[] = [{ key: "green", label: "Healthy" }, { key: "amber", label: "Watch" }, { key: "red", label: "At risk" }, { key: "none", label: "Not tracked" }];
/** Names always start with a capital letter ("laura gil" → "Laura Gil"). */
const capName = (x: string) => String(x ?? "").trim().replace(/(^|[\s\-'’])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase());
const csVarsFor = (c: CsClient | null, ownerName0: string, ownerEmail: string): Record<string, string> => {
  const ownerName = capName(ownerName0);
  const sample = Object.fromEntries(CS_TAGS.map((t) => [t.key, t.sample]));
  if (!c) return { ...sample, owner_name: ownerName || sample.owner_name, owner_first_name: (ownerName || sample.owner_name).split(" ")[0], owner_email: ownerEmail || sample.owner_email };
  const cts = c.contacts.filter((x) => x.email);
  const main = cts.find((x) => !x.billing) ?? cts[0];
  return {
    ...sample, client: c.name, legal_name: c.name, contact_name: capName(main?.name ?? ""), first_name: capName(String(main?.name ?? "").trim().split(/\s+/)[0]) || "there",
    owner_name: ownerName, owner_first_name: ownerName.split(" ")[0] ?? "", owner_email: ownerEmail,
    renewal_date: c.ren ? c.ren.end.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "",
    days_to_renewal: c.ren ? String(c.ren.left) : "",
  };
};
const plainOf = (h: string) => String(h ?? "").replace(/<br\s*\/?>/gi, " ").replace(/<\/(p|div|li)>/gi, " ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const fmtSize = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
const newStep = (template_id = "", wait_days = 0): CsStep => ({ id: Math.random().toString(36).slice(2, 9), template_id, wait_days });
const audienceText = (q: CsSequence, types: { id: string; name: string }[], accounts: CsClient[]) => {
  const a = q.audience ?? {};
  if (a.clients?.length) return a.clients.length === 1 ? accounts.find((c) => c.id === a.clients![0])?.name ?? "1 client" : `${a.clients.length} picked clients`;
  const bits = [
    a.priorities?.length ? a.priorities.map((p) => (p === "none" ? "no priority" : `${p} priority`)).join(" or ") : "",
    a.types?.length ? a.types.map((t) => types.find((x) => x.id === t)?.name ?? "type").join(" or ") : "",
    a.health?.length ? a.health.map((h) => HEALTH_KEYS.find((x) => x.key === h)?.label.toLowerCase() ?? h).join(" or ") : "",
    ...(a.offers ?? []).map((r) => (r.has ? csOfferingName(r.id) : `no ${csOfferingName(r.id)}`)),
  ].filter(Boolean);
  return bits.length ? `Clients with ${bits.join(" · ")}` : "Every client";
};

function CsFollowUps({ auto, setAuto, accounts, cs, setCs, types, people, me, say, cmd, onOpenClient, onSendDue, onRunTasks, slot }: {
  auto: CsAuto | null; setAuto: (f: (a: CsAuto | null) => CsAuto | null) => void;
  accounts: CsClient[]; cs: CsData | null; setCs: (f: (d: CsData | null) => CsData | null) => void;
  types: { id: string; name: string }[]; people: Employee[]; me: string | null;
  say: (m: string) => void; cmd: FuCmd | null;
  onOpenClient: (id: string, fromReport?: boolean) => void; onSendDue: () => void; onRunTasks: () => void;
  /** The page header's slot: the tabs and buttons of this panel go up there (2026-11-26). */
  slot?: HTMLElement | null;
}) {
  const [view, setView] = useState<"sequences" | "blueprints" | "activity" | "cadence" | "audiences">("sequences");
  /** saved audiences (166_cs_audiences.sql): made here or out of a campaign's report, taken by a campaign's first step */
  const [auds, setAuds] = useState<{ rows: CsAudienceRec[]; ready: boolean }>({ rows: [], ready: true });
  const reloadAuds = () => { void loadCsAudiences().then(setAuds); };
  useEffect(() => { reloadAuds(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** cards or a list, for campaigns / sequences and blueprints — one switch in the header, remembered on this browser */
  const [layout, setLayoutRaw] = useState<"cards" | "list">(() => { try { return localStorage.getItem("cs-fu-layout") === "list" ? "list" : "cards"; } catch { return "cards"; } });
  const setLayout = (v: "cards" | "list") => { setLayoutRaw(v); try { localStorage.setItem("cs-fu-layout", v); } catch { /* private mode */ } };
  const [fq, setFq] = useState("");
  const fNeedle = fq.trim().toLowerCase();
  const [seqKind, setSeqKind] = useState<"all" | "campaign" | "sequence">("all");
  const [tpl, setTpl] = useState<Partial<CsTemplate> | null>(null);
  const [seq, setSeq] = useState<Partial<CsSequence> | null>(null);
  /** the step the editor opens on (Send again › a new timing: "start") */
  const [seqStep, setSeqStep] = useState<"start" | undefined>(undefined);
  /** a report's "Send again": now, on a new timing, or just a copy */
  const [againQ, setAgainQ] = useState<CsSequence | null>(null);
  /** Activity: filtered and sorted from its column headers, like the other lists */
  const [logOpen, setLogOpen] = useState<CsLogCol | null>(null);
  const [lf, setLf] = useState<CsLogFilter>(CS_LOG_NOF);
  const [lsort, setLsort] = useState<{ k: CsLogCol; d: "asc" | "desc" }>({ k: "when", d: "desc" });
  const [mail, setMail] = useState<{ connected: boolean; mail: boolean; email: string | null } | null>(null);
  const lastCmd = useRef(0);
  /* ---- blueprint folders ---- */
  const [folder, setFolderRaw] = useState<string>(() => { try { return localStorage.getItem("cs-tpl-folder") || "all"; } catch { return "all"; } });
  const setFolder = (k: string) => { setFolderRaw(k); try { localStorage.setItem("cs-tpl-folder", k); } catch { /* private mode */ } };
  const [fNew, setFNew] = useState<string | null>(null);
  const [fEdit, setFEdit] = useState<{ id: string; name: string } | null>(null);
  const [fMenu, setFMenu] = useState<string | null>(null);
  const [moveOpen, setMoveOpen] = useState<string | null>(null);
  const [dragTpl, setDragTpl] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  useEffect(() => {
    if (!fMenu && !moveOpen) return;
    const k = (e: MouseEvent) => { if (!(e.target as Element)?.closest?.(".cs4-fold-menu, .cs4-move-menu, .cs4-fold-more, .cs4-move-b")) { setFMenu(null); setMoveOpen(null); } };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setFMenu(null); setMoveOpen(null); } };
    document.addEventListener("mousedown", k); window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", k); window.removeEventListener("keydown", esc); };
  }, [fMenu, moveOpen]);
  useEffect(() => {
    supabase.functions.invoke("outlook-sync", { body: { action: "mail_status" } })
      .then(({ data }: any) => setMail(data && typeof data.connected === "boolean" ? data : null)).catch(() => setMail(null));
  }, []);
  const ready = !!auto?.ready;
  const templates = auto?.templates ?? [], sequences = auto?.sequences ?? [], runs = auto?.runs ?? [], log = auto?.log ?? [];
  const folders = [...(auto?.folders ?? [])].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const folderOf = (t: CsTemplate) => (t.folder_id ? folders.find((f) => f.id === t.folder_id) ?? null : null);
  // a folder that's gone (or was never here): back to all
  const fKey = folder === "all" || folder === "none" || folders.some((f) => f.id === folder) ? folder : "all";
  const inFolder = (t: CsTemplate) => (fKey === "all" ? true : fKey === "none" ? !folderOf(t) : t.folder_id === fKey);
  const shownTpls = templates.filter(inFolder).filter((t) => !fNeedle || `${t.name ?? ""} ${t.subject ?? ""}`.toLowerCase().includes(fNeedle));
  const tplName = (id: string | null) => templates.find((t) => t.id === id)?.name ?? "—";
  const logHit = (l: CsMailLog) => !fNeedle || [accounts.find((c) => c.id === l.client_id)?.name ?? "", l.subject ?? "", tplName(l.template_id), (l.to_emails ?? []).join(" ")].join(" ").toLowerCase().includes(fNeedle);
  const pName = (id: string | null | undefined) => (id ? people.find((p) => p.id === id)?.name ?? "Someone" : "—");
  const newSeq = (): Partial<CsSequence> => ({ name: "", active: false, audience: {}, steps: [newStep(templates[0]?.id ?? "", 0)], start_mode: "now", start_days: 30, repeat: false, recipients: "all", sender: "owner", log_contact: true, kind: "sequence" });
  const newCampaign = (): Partial<CsSequence> => ({ ...newSeq(), kind: "campaign", sender: "me" });
  /** a new campaign that goes to a saved audience */
  const campaignFor = (r: CsAudienceRec) => { const x = csAudienceApply(r, accounts); setSeq({ ...newCampaign(), name: r.name, audience: x.audience, ...(x.recipients ? { recipients: x.recipients } : {}) }); };
  /** how many clients / people a rule reaches today */
  const reachRule = (a: CsSequence["audience"]) => { const q = { audience: a ?? {}, recipients: "all" } as CsSequence; const fits = accounts.filter((c) => csFits(q, c)); return { clients: fits.length, people: fits.reduce((n, c) => n + csTo(q, c, null).length, 0) }; };
  /** a one-time campaign goes out now: its clients are taken in and sent it (a big one finishes within the hour) */
  const [sending, setSending] = useState<string | null>(null);
  /** "Send now" always asks twice (CsSendConfirm) */
  const [confirmQ, setConfirmQ] = useState<CsSequence | null>(null);
  const sendCampaign = async (q: CsSequence) => {
    const fits = accounts.filter((c) => csFits(q, c));
    if (!q.steps.some((s) => s.template_id)) { say("Pick its e-mail first."); setSeq(q); return; }
    if (!fits.length) { say("No client matches it."); return; }
    setConfirmQ(q);
  };
  const doSend = async (q: CsSequence) => {
    setConfirmQ(null);
    setSending(q.id);
    const r = await launchCsCampaign(q.id);
    setSending(null);
    const fresh = await loadCsAuto();
    if (fresh.ready) setAuto(() => fresh);
    if (r.error) { say(r.error); return; }
    say(`${q.name}: ${r.sent ?? 0} sent${r.failed ? ` · ${r.failed} failed (see Activity)` : ""}${r.skipped ? ` · ${r.skipped} skipped` : ""}${r.waiting ? ` · the other ${r.waiting} go out within the hour` : ""}`);
  };
  const newTpl = (): Partial<CsTemplate> => ({ folder_id: fKey !== "all" && fKey !== "none" ? fKey : null, name: "", subject: "", body_html: "<p>Hi {{first_name}},</p><p><br></p><p><br></p>", design: { accent: "#0a6f4d", title: "", brand: "", signoff: "Best regards,\n{{owner_name}}" }, attachments: [] });
  useEffect(() => {
    if (!cmd || cmd.n === lastCmd.current) return;
    lastCmd.current = cmd.n;
    if (cmd.k === "camp") setSeq({ ...newCampaign(), name: cmd.name ?? "", audience: cmd.audience ?? {} });
    else if (cmd.k === "seq") { setView("sequences"); setSeq(newSeq()); } else { setView("blueprints"); setTpl(newTpl()); }
  }, [cmd]); // eslint-disable-line react-hooks/exhaustive-deps

  const upTpl = (t: CsTemplate) => setAuto((a) => a ? { ...a, templates: a.templates.some((x) => x.id === t.id) ? a.templates.map((x) => (x.id === t.id ? t : x)) : [...a.templates, t] } : a);
  const upSeq = (q: CsSequence) => setAuto((a) => a ? { ...a, sequences: a.sequences.some((x) => x.id === q.id) ? a.sequences.map((x) => (x.id === q.id ? q : x)) : [...a.sequences, q] } : a);
  const toggleSeq = async (q: CsSequence) => {
    if (!q.active && !q.steps.some((s) => s.template_id)) { say("Give it at least one e-mail first."); setSeq(q); return; }
    const r = await saveCsSequence({ ...q, active: !q.active });
    if (r.error || !r.row) { say(r.error ?? "Not saved"); return; }
    upSeq({ ...r.row, audience: r.row.audience ?? {}, steps: r.row.steps ?? [] });
    say(r.row.active ? `${r.row.name} is on — e-mails go out every hour` : `${r.row.name} is off`);
  };
  const dupSeq = async (q: CsSequence) => { const r = await saveCsSequence({ ...q, id: undefined, name: `${q.name} (copy)`, active: false, launched_at: null, launched_by: null }); if (r.row) { upSeq(r.row); say(q.kind === "campaign" ? "Copied — a new draft, ready to send" : "Copied — it starts switched off"); } else say(r.error ?? "Not saved"); };
  const dupTpl = async (t: CsTemplate) => { const r = await saveCsTemplate({ ...t, id: undefined, name: `${t.name} (copy)`, attachments: [] }); if (r.row) { upTpl(r.row); say("Copied (without its attachments)"); } else say(r.error ?? "Not saved"); };
  const dropSeq = async (q: CsSequence) => { if (!window.confirm(`Delete “${q.name}”? Clients stop getting its e-mails.`)) return; const e = await deleteCsSequence(q.id); if (e) { say(e); return; } setAuto((a) => a ? { ...a, sequences: a.sequences.filter((x) => x.id !== q.id), runs: a.runs.filter((r) => r.sequence_id !== q.id) } : a); };
  const dropTpl = async (t: CsTemplate) => {
    const used = sequences.filter((q) => q.steps.some((s) => s.template_id === t.id));
    if (!window.confirm(used.length ? `“${t.name}” is used by ${used.map((q) => q.name).join(", ")}. Delete it anyway? Those steps will be skipped.` : `Delete “${t.name}”?`)) return;
    const e = await deleteCsTemplate(t.id); if (e) { say(e); return; }
    for (const a of t.attachments) await removeCsFile(a.path);
    setAuto((a) => a ? { ...a, templates: a.templates.filter((x) => x.id !== t.id) } : a);
  };
  const since30 = Date.now() - 30 * CS_DAY;
  const setFolders = (f: (xs: CsFolder[]) => CsFolder[]) => setAuto((a) => (a ? { ...a, folders: f(a.folders ?? []) } : a));
  const addFolder = async (name: string) => {
    setFNew(null);
    if (!name.trim()) return;
    const r = await saveCsFolder({ name, color: FOLDER_COLORS.find((c) => !folders.some((f) => f.color === c)) ?? FOLDER_COLORS[folders.length % FOLDER_COLORS.length], sort: (folders[folders.length - 1]?.sort ?? 0) + 1 });
    if (r.error || !r.row) { say(r.error ?? "Not saved"); return; }
    setFolders((xs) => [...xs, r.row!]); setFolder(r.row.id);
  };
  const editFolder = async (f: CsFolder, p: Partial<CsFolder>) => {
    const next = { ...f, ...p };
    setFolders((xs) => xs.map((x) => (x.id === f.id ? next : x)));
    const r = await saveCsFolder(next);
    if (r.error) { say(r.error); setFolders((xs) => xs.map((x) => (x.id === f.id ? f : x))); }
  };
  const dropFolder = async (f: CsFolder) => {
    const n = templates.filter((t) => t.folder_id === f.id).length;
    if (!window.confirm(n ? `Delete the folder “${f.name}”? Its ${n} blueprint${n === 1 ? "" : "s"} stay, just not in a folder.` : `Delete the folder “${f.name}”?`)) return;
    const e = await deleteCsFolder(f.id); if (e) { say(e); return; }
    setAuto((a) => (a ? { ...a, folders: (a.folders ?? []).filter((x) => x.id !== f.id), templates: a.templates.map((t) => (t.folder_id === f.id ? { ...t, folder_id: null } : t)) } : a));
    if (fKey === f.id) setFolder("all");
  };
  /** a blueprint into a folder (null: out of every folder) */
  const moveTo = async (id: string, to: string | null) => {
    const t = templates.find((x) => x.id === id);
    if (!t || (t.folder_id ?? null) === to) return;
    setAuto((a) => (a ? { ...a, templates: a.templates.map((x) => (x.id === id ? { ...x, folder_id: to } : x)) } : a));
    const e = await moveCsTemplate(id, to);
    if (e) { say(e); setAuto((a) => (a ? { ...a, templates: a.templates.map((x) => (x.id === id ? { ...x, folder_id: t.folder_id ?? null } : x)) } : a)); return; }
    say(to ? `${t.name} → ${folders.find((f) => f.id === to)?.name ?? "folder"}` : `${t.name} is out of its folder`);
  };
  const foldTarget = (key: string) => ({
    onDragOver: (e: React.DragEvent) => { if (!dragTpl) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dropOn !== key) setDropOn(key); },
    onDragLeave: (e: React.DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropOn((x) => (x === key ? null : x)); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); const id = dragTpl; setDropOn(null); setDragTpl(null); if (id) moveTo(id, key === "none" ? null : key); },
  });

  /* ---- cadence settings (moved here from the header) ---- */
  const setts = cs?.settings;
  const saveSettings = async (next: NonNullable<CsData["settings"]>) => {
    setCs((d) => (d ? { ...d, settings: next } : d));
    const e = await saveCsSettings(next);
    if (e) say(e);
  };
  /* ---- one "contact now" rule for every client (each client's own cadence, set all at once) ---- */
  const own = accounts.filter((c) => cs?.cadence[c.id]);
  const ownCommon = (() => { const m = new Map<number, number>(); own.forEach((c) => { const v = cs!.cadence[c.id]; m.set(v, (m.get(v) ?? 0) + 1); }); return [...m.entries()].sort((a, b) => b[1] - a[1])[0] ?? null; })();
  const [allDays, setAllDays] = useState<number>(() => ownCommon?.[0] ?? 30);
  const [allBusy, setAllBusy] = useState(false);
  const applyAll = async (onlyNew: boolean) => {
    const n = Math.max(1, Math.round(allDays) || 1);
    const ids = (onlyNew ? accounts.filter((c) => !cs?.cadence[c.id]) : accounts).map((c) => c.id);
    if (!ids.length) return;
    const replaced = onlyNew ? 0 : own.filter((c) => cs!.cadence[c.id] !== n).length;
    if (replaced && !window.confirm(`${replaced} client${replaced === 1 ? " has" : "s have"} a cadence of their own. Set every client to ${n} days anyway?`)) return;
    setAllBusy(true);
    const e = await setClientsCadence(ids, n);
    setAllBusy(false);
    if (e) { say(e); return; }
    setCs((d) => (d ? { ...d, cadence: { ...d.cadence, ...Object.fromEntries(ids.map((id) => [id, n])) } } : d));
    say(`${ids.length} client${ids.length === 1 ? "" : "s"}: “Contact now” after ${n} days without contact`);
  };
  const clearAll = async () => {
    const ids = own.map((c) => c.id);
    if (!ids.length || !window.confirm(`Clear the own cadence of ${ids.length} client${ids.length === 1 ? "" : "s"}? They'll follow their priority's again.`)) return;
    setAllBusy(true);
    const e = await setClientsCadence(ids, null);
    setAllBusy(false);
    if (e) { say(e); return; }
    setCs((d) => (d ? { ...d, cadence: Object.fromEntries(Object.entries(d.cadence).filter(([k]) => !ids.includes(k))) } : d));
    say("Back to the priorities' cadence");
  };

  const sub = [
    { key: "sequences" as const, label: "Campaigns", title: "Campaigns & sequences", n: sequences.length },
    { key: "blueprints" as const, label: "Blueprints", title: "E-mail blueprints", n: templates.length },
    { key: "activity" as const, label: "Activity", title: "What went out — last 30 days", n: log.filter((l) => new Date(l.sent_at).getTime() > since30).length },
    { key: "cadence" as const, label: "Cadence", title: "Priorities & contact cadence" },
  ];
  // Outlook only shows up here when something's wrong with it (when it works, it needs no mention)
  const mailWarn = mail && !mail.mail ? (mail.connected ? "Your Outlook has no mail permission — reconnect it with mail" : "Connect your Outlook (Settings › Interface)") : null;
  // one line, like Accounts: search · what you're looking at ▾ · Send what's due · New ▾
  const nCamp = sequences.filter((q) => q.kind === "campaign").length;
  const viewLabel = view === "sequences" ? (seqKind === "campaign" ? "Campaigns" : seqKind === "sequence" ? "Sequences" : "All e-mails") : view === "blueprints" ? "Blueprints" : view === "activity" ? "Activity" : view === "audiences" ? "Audiences" : "Cadence";
  const viewItems: CsDropItem[] = [
    { key: "all", label: "Campaigns & sequences", short: "Everything", group: "What sends", tile: true, hint: "Everything that sends e-mails", icon: "mail", n: sequences.length, on: view === "sequences" && seqKind === "all", onSelect: () => { setView("sequences"); setSeqKind("all"); } },
    { key: "camp", label: "Only campaigns", short: "Campaigns", group: "What sends", tile: true, hint: "One e-mail, sent once", icon: "send", n: nCamp, on: view === "sequences" && seqKind === "campaign", onSelect: () => { setView("sequences"); setSeqKind("campaign"); } },
    { key: "seq", label: "Only sequences", short: "Sequences", group: "What sends", tile: true, hint: "E-mails that go out by themselves", icon: "repeat", n: sequences.length - nCamp, on: view === "sequences" && seqKind === "sequence", onSelect: () => { setView("sequences"); setSeqKind("sequence"); } },
    { key: "aud", label: "Audiences", group: "Around them", hint: "Who to send to — saved, or made from a campaign", icon: "users", n: auds.rows.length, on: view === "audiences", onSelect: () => setView("audiences") },
    { key: "bp", label: "E-mail blueprints", group: "Around them", hint: "The e-mails they're made of", icon: "page", n: templates.length, on: view === "blueprints", onSelect: () => setView("blueprints") },
    { key: "act", label: "Activity", group: "Around them", hint: "What went out, opened, failed", icon: "trend", n: sub.find((x) => x.key === "activity")?.n, on: view === "activity", onSelect: () => setView("activity") },
    { key: "cad", label: "Priorities & cadence", group: "Around them", hint: "How often each client hears from you", icon: "clock", on: view === "cadence", onSelect: () => setView("cadence") },
  ];
  const viewIcon = viewItems.find((x) => x.on)?.icon ?? "cols";
  const top = (
    <div className="csa-fu-top">
      <label className="cx-search csa-fu-search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
        <input value={fq} onChange={(e) => setFq(e.target.value)} placeholder={view === "blueprints" ? "Search a blueprint…" : view === "activity" ? "Search a client, e-mail or address…" : "Search campaigns…"} aria-label="Search the e-mails" />
        {fq ? <button type="button" onClick={() => setFq("")} aria-label="Clear"><svg className="x-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg></button> : null}
      </label>
      <CsDrop className="csa-fu-view" icon={viewIcon} label={viewLabel} title="What to show" items={viewItems} menuW={380} menuClass="is-views" />
      {(view === "sequences" || view === "blueprints") && (
        <button type="button" role="switch" aria-checked={layout === "list"} className={`csa-lay is-${layout}`} onClick={() => setLayout(layout === "list" ? "cards" : "list")}
          aria-label={layout === "list" ? "Show as cards" : "Show as a list"} data-tip={layout === "list" ? "Show as cards" : "Show as a list"}>
          <span className="csa-lay-knob" aria-hidden="true" />
          <span className="csa-lay-i is-cards"><CsIco n="grid" s={14} /></span>
          <span className="csa-lay-i is-list"><CsIco n="rows" s={15} /></span>
        </button>
      )}
      {mailWarn && <span className="cs4-mailst is-warn csa-fu-warn" title={`${mailWarn} — e-mails go out from each client's owner's Outlook, yours, or a team mailbox, as each campaign says`}><i /><span className="cs4-mailst-t">{mailWarn}</span></span>}
      <button type="button" className="csa-fu-due" disabled={!ready} onClick={onSendDue} title="Send what's due now — otherwise it goes out by itself every hour"><CsIco n="play" s={12} /><span>Send what's due</span></button>
      <CsDrop primary icon="plus" label="New" title="Create" items={[
        { key: "camp", label: "New campaign", hint: "One e-mail, sent once when you press Send", icon: "send", disabled: !ready, onSelect: () => { setView("sequences"); setSeq(newCampaign()); } },
        { key: "seq", label: "New sequence", hint: "E-mails that go out by themselves, again and again", icon: "repeat", disabled: !ready, onSelect: () => { setView("sequences"); setSeq(newSeq()); } },
        { key: "tpl", label: "New blueprint", hint: "A styled e-mail with the client's name filled in", icon: "page", disabled: !ready, onSelect: () => { setView("blueprints"); setTpl(newTpl()); } },
      ]} />
    </div>
  );
  return (
    <div className="cs4-fu">
      {slot ? createPortal(top, slot) : top}

      {!auto ? <PageLoader label="Reading the automations" /> : !ready ? <div className="cs4-fu-scroll"><CsLocked what="Automatic e-mails" /><p className="cs3-empty">Run <code>88_cs_followups.sql</code> in Supabase.</p></div> : (
        <div className={`cs4-fu-scroll ${view === "activity" ? "is-log" : ""}`}>
          {view === "sequences" && (
            <CsCampaignBoard sequences={sequences} runs={runs} log={log} templates={templates} clients={accounts} peopleName={pName}
              audience={(q) => audienceText(q, types, accounts)}
              reach={(q) => { const fits = accounts.filter((c) => csFits(q, c)); return { clients: fits.length, people: fits.reduce((n, c) => n + csTo(q, c, null).length, 0) }; }}
              sending={sending} kind={seqKind} setKind={setSeqKind} search={fq} hideKinds layout={layout}
              onEdit={(q) => setSeq(q)} onSend={(q) => void sendCampaign(q)} onCopy={(q) => void dupSeq(q)} onDelete={(q) => void dropSeq(q)} onToggle={(q) => void toggleSeq(q)}
              onOpenClient={onOpenClient} onAudience={() => reloadAuds()} onAgain={(q) => setAgainQ(q)}
              empty={(
            <div className="cs4-fu-empty">
              <span className="csx-empty-ico"><CsIco n="mail" s={22} /></span>
              <b>No automatic e-mails yet</b>
              <i>A sequence sends your e-mail blueprints to the clients you pick — say, a check-in every 30 days to high-priority clients, or a run-up 60 days before each renewal — from each client's owner's Outlook, with the client's name filled in.</i>
              <div className="cs4-fu-starts">
                <button type="button" className="csx-ghost" onClick={() => setSeq({ ...newSeq(), name: "Keep in touch · high priority", audience: { priorities: ["high"] }, repeat: true, steps: [newStep(templates[0]?.id ?? "", 0), newStep(templates[1]?.id ?? templates[0]?.id ?? "", 30)] })}><CsIco n="star" s={13} />Keep in touch with high priority</button>
                <button type="button" className="csx-ghost" onClick={() => setSeq({ ...newSeq(), name: "Renewal run-up", start_mode: "before_renewal", start_days: 60, steps: [newStep(templates[0]?.id ?? "", 0), newStep(templates[0]?.id ?? "", 30)] })}><CsIco n="repeat" s={13} />Renewal run-up</button>
                {!templates.length && <button type="button" className="csx-primary" onClick={() => { setView("blueprints"); setTpl(newTpl()); }}><CsIco n="plus" s={13} />First, an e-mail blueprint</button>}
              </div>
            </div>
              )} />
          )}

          {view === "blueprints" && (templates.length || folders.length ? (
            <div className="cs4-bpl">
              <nav className="cs4-fold" aria-label="Blueprint folders">
                <span className="cs4-fold-h">Folders</span>
                <div className={`cs4-fold-row ${fKey === "all" ? "is-on" : ""}`}>
                  <button type="button" className="cs4-fold-i" onClick={() => setFolder("all")}>
                    <span className="cs4-fold-ico is-all"><CsIco n="grid" s={13} /></span><span className="cs4-fold-n">All blueprints</span><em>{templates.length}</em>
                  </button>
                </div>
                {folders.map((f) => {
                  const n = templates.filter((t) => t.folder_id === f.id).length;
                  return (
                    <div key={f.id} className={`cs4-fold-row ${fKey === f.id ? "is-on" : ""} ${dropOn === f.id ? "is-drop" : ""}`} {...foldTarget(f.id)}>
                      {fEdit?.id === f.id ? (
                        <input className="cs4-fold-in" autoFocus value={fEdit.name} aria-label="Folder name"
                          onChange={(e) => setFEdit({ id: f.id, name: e.target.value })}
                          onBlur={() => { if (fEdit.name.trim() && fEdit.name.trim() !== f.name) editFolder(f, { name: fEdit.name.trim() }); setFEdit(null); }}
                          onKeyDown={(e) => { if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur(); if (e.key === "Escape") setFEdit(null); }} />
                      ) : (
                        <button type="button" className="cs4-fold-i" onClick={() => setFolder(f.id)} onDoubleClick={() => setFEdit({ id: f.id, name: f.name })} title={`${f.name} — double-click to rename`}>
                          <span className="cs4-fold-ico" style={{ ["--fc" as any]: f.color || "#0a6f4d" }}><CsIco n="folder" s={13} /></span><span className="cs4-fold-n">{f.name}</span><em>{n}</em>
                        </button>
                      )}
                      <button type="button" className={`cs4-fold-more ${fMenu === f.id ? "is-on" : ""}`} aria-label={`${f.name}: options`} aria-expanded={fMenu === f.id} onClick={() => setFMenu(fMenu === f.id ? null : f.id)}><CsIco n="more" s={14} /></button>
                      {fMenu === f.id && (
                        <div className="cs4-fold-menu" role="menu">
                          <button type="button" role="menuitem" onClick={() => { setFMenu(null); setFEdit({ id: f.id, name: f.name }); }}><CsIco n="edit" s={12} />Rename</button>
                          <div className="cs4-fold-cols" role="group" aria-label="Colour">
                            {FOLDER_COLORS.map((c) => <button key={c} type="button" className={(f.color || "#0a6f4d") === c ? "is-on" : ""} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => editFolder(f, { color: c })} />)}
                          </div>
                          <button type="button" role="menuitem" className="is-danger" onClick={() => { setFMenu(null); dropFolder(f); }}><CsIco n="trash" s={12} />Delete folder</button>
                        </div>
                      )}
                    </div>
                  );
                })}
                {folders.length > 0 && (
                  <div className={`cs4-fold-row ${fKey === "none" ? "is-on" : ""} ${dropOn === "none" ? "is-drop" : ""}`} {...foldTarget("none")}>
                    <button type="button" className="cs4-fold-i" onClick={() => setFolder("none")}>
                      <span className="cs4-fold-ico is-none"><CsIco n="mail" s={12} /></span><span className="cs4-fold-n">Not in a folder</span><em>{templates.filter((t) => !folderOf(t)).length}</em>
                    </button>
                  </div>
                )}
                {fNew != null ? (
                  <input className="cs4-fold-in is-new" autoFocus value={fNew} placeholder="Folder name — e.g. Updates" aria-label="New folder name"
                    onChange={(e) => setFNew(e.target.value)} onBlur={() => addFolder(fNew)}
                    onKeyDown={(e) => { if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur(); if (e.key === "Escape") setFNew(null); }} />
                ) : (
                  <button type="button" className="cs4-fold-add" disabled={auto?.foldersReady === false} title={auto?.foldersReady === false ? "Run 92_cs_template_folders.sql in Supabase" : undefined} onClick={() => setFNew("")}><CsIco n="plus" s={12} />New folder</button>
                )}
                {folders.length > 0 && templates.length > 0 && <p className="cs4-fold-tip">Drag a blueprint onto a folder to move it.</p>}
              </nav>
              <div className="cs4-bpl-main">
                <div className="cs4-bpl-h">
                  {(() => {
                    const f = folders.find((x) => x.id === fKey);
                    return <>
                      <span className="cs4-fold-ico is-big" style={f ? { ["--fc" as any]: f.color || "#0a6f4d" } : undefined}><CsIco n={f ? "folder" : fKey === "none" ? "mail" : "grid"} s={16} /></span>
                      <div><b>{f ? f.name : fKey === "none" ? "Not in a folder" : "All blueprints"}</b><i>{shownTpls.length} blueprint{shownTpls.length === 1 ? "" : "s"}</i></div>
                      {shownTpls.length > 0 && (() => {
                        const inUse = shownTpls.filter((t) => sequences.some((q) => q.steps.some((x) => x.template_id === t.id))).length;
                        return <span className="cs4-bpl-stats">
                          <span><b>{inUse}</b>in use</span>
                          <span><b>{shownTpls.length - inUse}</b>not used yet</span>
                        </span>;
                      })()}
                      <button type="button" className="cs4-bpl-new" onClick={() => setTpl(newTpl())}><CsIco n="plus" s={14} />New blueprint</button>
                    </>;
                  })()}
                </div>
                <div className={`cs4-tpls ${layout === "list" ? "is-list" : ""}`}>
              {shownTpls.map((t, i) => {
                const used = sequences.filter((q) => q.steps.some((s) => s.template_id === t.id));
                const accent = t.design?.accent || "#0a6f4d";
                const fo = folderOf(t);
                return (
                  <article key={t.id} className={`cs4-tpl is-open ${dragTpl === t.id ? "is-drag" : ""}`} style={{ ["--i" as any]: i, ["--ac" as any]: accent }}
                    role="button" tabIndex={0} aria-label={`Open ${t.name}`}
                    onClick={(e) => { if (!(e.target as Element).closest("button, .cs4-move-menu")) setTpl(t); }}
                    onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) setTpl(t); }}
                    draggable={folders.length > 0} onDragStart={(e) => { setDragTpl(t.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", t.name); }} onDragEnd={() => { setDragTpl(null); setDropOn(null); }}>
                    <div className="cs4-tpl-prev" aria-hidden="true">
                      <span className="cs4-tpl-paper">
                        <span className="cs4-tpl-band">{t.design?.brand && <small>{fillCsTags(t.design.brand, csVarsFor(null, "", ""), false)}</small>}<b>{fillCsTags(t.design?.title || t.subject || t.name, csVarsFor(null, "", ""), false)}</b></span>
                        <span className="cs4-tpl-body">{fillCsTags(plainOf(t.body_html), csVarsFor(null, "", ""), false).slice(0, 220)}</span>
                        {t.design?.button_label && <span className="cs4-tpl-btn">{t.design.button_label}</span>}
                      </span>
                      <span className="cs4-tpl-open"><CsIco n="edit" s={13} />Open</span>
                    </div>
                    <div className="cs4-tpl-m">
                      <b>{t.name}</b>
                      <i>{t.subject ? fillCsTags(t.subject, csVarsFor(null, "", ""), false) : "No subject"}</i>
                      <span>
                        {fKey === "all" && fo && <em className="is-fold" style={{ ["--fc" as any]: fo.color || "#0a6f4d" }}><CsIco n="folder" s={10} />{fo.name}</em>}
                        {(t.variants ?? []).length > 0 && <em className="is-ver" title={(t.variants ?? []).map((v) => v.name).join(" · ")}>{(t.variants ?? []).length + 1} versions</em>}
                        {t.attachments.length > 0 && <em><CsIco n="clip" s={10} />{t.attachments.length} file{t.attachments.length === 1 ? "" : "s"}</em>}
                        <em className={used.length ? "is-used" : ""}>{used.length ? `In ${used.length} sequence${used.length === 1 ? "" : "s"}` : "Not used yet"}</em>
                      </span>
                    </div>
                    <footer>
                      <button type="button" className="csx-ghost is-sm is-ico" title="Copy" onClick={() => dupTpl(t)}><CsIco n="repeat" s={12} /></button>
                      <button type="button" className="csx-ghost is-sm is-ico" title="Delete" onClick={() => dropTpl(t)}><CsIco n="trash" s={12} /></button>
                      <span className="cs4-move">
                        <button type="button" className={`csx-ghost is-sm is-ico cs4-move-b ${moveOpen === t.id ? "is-on" : ""}`} title="Move to a folder" aria-label="Move to a folder" aria-expanded={moveOpen === t.id} onClick={() => setMoveOpen(moveOpen === t.id ? null : t.id)}><CsIco n="folder" s={12} /></button>
                        {moveOpen === t.id && (
                          <div className="cs4-move-menu" role="menu">
                            <b>Move to</b>
                            {folders.map((f) => (
                              <button key={f.id} type="button" role="menuitemradio" aria-checked={t.folder_id === f.id} className={t.folder_id === f.id ? "is-on" : ""} onClick={() => { setMoveOpen(null); moveTo(t.id, f.id); }}>
                                <i style={{ background: f.color || "#0a6f4d" }} /><span>{f.name}</span>{t.folder_id === f.id && <CsIco n="check" s={12} />}
                              </button>
                            ))}
                            {folders.length > 0 && <button type="button" role="menuitemradio" aria-checked={!fo} className={!fo ? "is-on" : ""} onClick={() => { setMoveOpen(null); moveTo(t.id, null); }}><i className="is-none" /><span>Not in a folder</span>{!fo && <CsIco n="check" s={12} />}</button>}
                            <button type="button" className="is-add" onClick={() => { setMoveOpen(null); setFNew(""); }}><CsIco n="plus" s={12} /><span>New folder…</span></button>
                          </div>
                        )}
                      </span>
                    </footer>
                  </article>
                );
              })}
                  <button type="button" className="cs4-tpl is-new" onClick={() => setTpl(newTpl())}><CsIco n="plus" s={20} /><b>New blueprint</b><i>{fKey !== "all" && fKey !== "none" ? `In ${folders.find((f) => f.id === fKey)?.name ?? "this folder"} — ` : ""}A styled e-mail — the client's and contact's names filled in for each one</i></button>
                </div>
              </div>
            </div>
          ) : (

            <div className="cs4-fu-empty">
              <span className="csx-empty-ico"><CsIco n="edit" s={22} /></span>
              <b>No e-mail blueprints yet</b>
              <i>Write the e-mail once — subject, a styled body, a button, files — with fields like {"{{first_name}}"} and {"{{client}}"} filled in for each client.</i>
              <div className="cs4-fu-starts"><button type="button" className="csx-primary" onClick={() => setTpl(newTpl())}><CsIco n="plus" s={13} />New blueprint</button></div>
            </div>
          ))}

          {view === "activity" && (() => {
            const cName = (l: CsMailLog) => accounts.find((c) => c.id === l.client_id)?.name ?? "";
            const seqName = (l: CsMailLog) => (l.sequence_id ? sequences.find((q) => q.id === l.sequence_id)?.name ?? "Deleted sequence" : "One-off e-mail");
            const has = (l: CsMailLog, k: string) => (k === "opened" ? !!l.opened_at : k === "clicked" ? !!l.clicked_at : k === "replied" ? !!l.replied_at : l.status === k);
            const since = lf.when === "any" ? 0 : lf.when === "today" ? new Date(new Date().toDateString()).getTime() : Date.now() - Number(lf.when) * 864e5;
            const q = (x: string) => x.trim().toLowerCase();
            const pass = (l: CsMailLog, skip?: CsLogCol) =>
              logHit(l)
              && (skip === "when" || !since || new Date(l.sent_at).getTime() >= since)
              && (skip === "client" || !q(lf.client) || cName(l).toLowerCase().includes(q(lf.client)))
              && (skip === "mail" || ((!lf.mail.length || lf.mail.includes(l.sequence_id ?? "none")) && (!q(lf.mailQ) || `${l.subject ?? ""} ${tplName(l.template_id)}`.toLowerCase().includes(q(lf.mailQ)))))
              && (skip === "to" || !q(lf.to) || (l.to_emails ?? []).join(" ").toLowerCase().includes(q(lf.to)))
              && (skip === "status" || !lf.status.length || lf.status.some((k) => has(l, k)));
            const key = (l: CsMailLog): string | number => lsort.k === "when" ? new Date(l.sent_at).getTime() : lsort.k === "client" ? cName(l).toLowerCase() : lsort.k === "mail" ? (l.subject || tplName(l.template_id)).toLowerCase() : lsort.k === "to" ? (l.to_emails ?? []).join(",").toLowerCase() : l.replied_at ? 5 : l.clicked_at ? 4 : l.opened_at ? 3 : l.status === "sent" ? 2 : l.status === "failed" ? 0 : 1;
            const rows = log.filter((l) => pass(l)).sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * (lsort.d === "asc" ? 1 : -1); });
            const tog = (c: CsLogCol) => setLogOpen((o) => (o === c ? null : c));
            const sortBy = (k: CsLogCol, d: "asc" | "desc") => { setLsort({ k, d }); setLogOpen(null); };
            const arrow = (k: CsLogCol) => (lsort.k === k ? lsort.d : null);
            const flip = (k: "mail" | "status", v: string) => setLf((f) => ({ ...f, [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v] }));
            const on = { when: lf.when !== "any", client: !!lf.client.trim(), mail: lf.mail.length > 0 || !!lf.mailQ.trim(), to: !!lf.to.trim(), status: lf.status.length > 0 };
            const any = Object.values(on).some(Boolean);
            const sortRow = (k: CsLogCol, a: string, d: string) => (<>
              <button type="button" className={`cs9-mi ${lsort.k === k && lsort.d === "asc" ? "is-on" : ""}`} onClick={() => sortBy(k, "asc")}><CsIco n="up" s={12} />{a}</button>
              <button type="button" className={`cs9-mi ${lsort.k === k && lsort.d === "desc" ? "is-on" : ""}`} onClick={() => sortBy(k, "desc")}><CsIco n="dn" s={12} />{d}</button>
              <span className="cs9-msep" />
            </>);
            const seqOpts = [...new Set(log.filter((l) => pass(l, "mail")).map((l) => l.sequence_id ?? "none"))];
            const statusOpts: [string, string][] = [["sent", "Sent"], ["opened", "Opened"], ["clicked", "Clicked"], ["replied", "Replied"], ["failed", "Failed"], ["skipped", "Skipped"], ["test", "Test"]];
            return (
            <div className="cs4-log cs9-log">
              <div className="cs4-log-t">
                <div className="cs4-log-r is-head cs9-head">
                  <CsColHead label="When" open={logOpen === "when"} onToggle={() => tog("when")} active={on.when} sort={arrow("when")}>
                    {sortRow("when", "Oldest first", "Newest first")}
                    <span className="cs9-ml">Show</span>
                    {([["any", "Any time"], ["today", "Today"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"]] as const).map(([v, t]) => (
                      <button key={v} type="button" className={`cs9-mi is-radio ${lf.when === v ? "is-on" : ""}`} onClick={() => setLf((f) => ({ ...f, when: v }))}><i />{t}</button>
                    ))}
                  </CsColHead>
                  <CsColHead label="Client" open={logOpen === "client"} onToggle={() => tog("client")} active={on.client} sort={arrow("client")}>
                    {sortRow("client", "A → Z", "Z → A")}
                    <span className="cs9-ml">Client name</span>
                    <input className="cs9-min" autoFocus value={lf.client} onChange={(e) => setLf((f) => ({ ...f, client: e.target.value }))} placeholder="Type to filter…" />
                  </CsColHead>
                  <CsColHead label="E-mail" open={logOpen === "mail"} onToggle={() => tog("mail")} active={on.mail} sort={arrow("mail")}>
                    {sortRow("mail", "A → Z", "Z → A")}
                    <span className="cs9-ml">Subject or blueprint</span>
                    <input className="cs9-min" autoFocus value={lf.mailQ} onChange={(e) => setLf((f) => ({ ...f, mailQ: e.target.value }))} placeholder="Type to filter…" />
                    <span className="cs9-ml">Sent by</span>
                    <div className="cs9-mlist">
                      {seqOpts.map((v) => {
                        const n = log.filter((l) => pass(l, "mail") && (l.sequence_id ?? "none") === v).length;
                        const nm = v === "none" ? "One-off e-mail" : sequences.find((x) => x.id === v)?.name ?? "Deleted sequence";
                        return <button key={v} type="button" className={`cs9-mi is-check ${lf.mail.includes(v) ? "is-on" : ""}`} onClick={() => flip("mail", v)}><i><CsIco n="check" s={10} /></i><span>{nm}</span><em>{n}</em></button>;
                      })}
                    </div>
                  </CsColHead>
                  <CsColHead label="To" open={logOpen === "to"} onToggle={() => tog("to")} active={on.to} sort={arrow("to")}>
                    {sortRow("to", "A → Z", "Z → A")}
                    <span className="cs9-ml">Address</span>
                    <input className="cs9-min" autoFocus value={lf.to} onChange={(e) => setLf((f) => ({ ...f, to: e.target.value }))} placeholder="name@company.com" />
                  </CsColHead>
                  <CsColHead label="Status" open={logOpen === "status"} onToggle={() => tog("status")} active={on.status} sort={arrow("status")} right>
                    {sortRow("status", "Failed first", "Replied first")}
                    <span className="cs9-ml">Show</span>
                    {statusOpts.map(([v, t]) => {
                      const n = log.filter((l) => pass(l, "status") && has(l, v)).length;
                      return <button key={v} type="button" className={`cs9-mi is-check ${lf.status.includes(v) ? "is-on" : ""}`} onClick={() => flip("status", v)}><i><CsIco n="check" s={10} /></i><span className={`cs9-dot is-${v}`} />{t}<em>{n}</em></button>;
                    })}
                  </CsColHead>
                </div>
                {any && (
                  <div className="cs9-fbar">
                    <span><b>{rows.length}</b> of {log.length}</span>
                    {on.when && <button type="button" onClick={() => setLf((f) => ({ ...f, when: "any" }))}>{lf.when === "today" ? "Today" : `Last ${lf.when} days`}<CsIco n="x" s={10} /></button>}
                    {on.client && <button type="button" onClick={() => setLf((f) => ({ ...f, client: "" }))}>Client: {lf.client}<CsIco n="x" s={10} /></button>}
                    {on.mail && <button type="button" onClick={() => setLf((f) => ({ ...f, mail: [], mailQ: "" }))}>E-mail: {[lf.mailQ.trim(), ...lf.mail.map((v) => (v === "none" ? "One-off" : sequences.find((x) => x.id === v)?.name ?? "Deleted"))].filter(Boolean).join(", ")}<CsIco n="x" s={10} /></button>}
                    {on.to && <button type="button" onClick={() => setLf((f) => ({ ...f, to: "" }))}>To: {lf.to}<CsIco n="x" s={10} /></button>}
                    {on.status && <button type="button" onClick={() => setLf((f) => ({ ...f, status: [] }))}>{lf.status.map((v) => statusOpts.find((x) => x[0] === v)?.[1]).join(", ")}<CsIco n="x" s={10} /></button>}
                    <button type="button" className="is-clear" onClick={() => setLf(CS_LOG_NOF)}>Clear all</button>
                  </div>
                )}
                <div className="cs9-body">
                {rows.map((l) => (
                  <div className={`cs4-log-r is-${l.status}`} key={l.id}>
                    <span className="cs4-log-d"><b>{csDate(l.sent_at)}</b><i>{new Date(l.sent_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</i></span>
                    <span>{l.client_id ? <button type="button" className="cs3-name" onClick={() => onOpenClient(l.client_id!)}>{cName(l) || "—"}</button> : "—"}</span>
                    <span className="cs4-log-s"><b>{l.subject || tplName(l.template_id)}</b><i>{tplName(l.template_id)} · {seqName(l)} · from {pName(l.sent_by)}</i></span>
                    <span className="cs4-log-to" title={(l.to_emails ?? []).join(", ")}>{(l.to_emails ?? []).join(", ") || "—"}</span>
                    <span><span className="cs4-log-tags"><em className={`cs4-st is-${l.status}`}>{l.status}</em>{l.status === "sent" && (l.replied_at || l.clicked_at || l.opened_at) && <em className={`cs4-st is-${l.replied_at ? "replied" : l.clicked_at ? "clicked" : "opened"}`} title={[l.opened_at ? `Opened ${csDate(l.opened_at)} ${new Date(l.opened_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "", l.clicked_at ? `clicked ${csDate(l.clicked_at)}` : "", l.replied_at ? `replied ${csDate(l.replied_at)}` : ""].filter(Boolean).join(" · ")}>{l.replied_at ? "Replied" : l.clicked_at ? "Clicked" : "Opened"}</em>}</span>{l.error && <i className="cs4-log-err" title={l.error}>{l.error}</i>}</span>
                  </div>
                ))}
                {!rows.length && <p className="cs3-empty">{log.length ? "Nothing matches these filters." : "Nothing here yet. Sent e-mails, and the ones that couldn't go out (and why), show here."}{any && log.length > 0 && <> <button type="button" className="csx-link" onClick={() => setLf(CS_LOG_NOF)}>Clear them</button></>}</p>}
                </div>
              </div>
            </div>
            );
          })()}

          {view === "audiences" && (
            <CsAudiencesView rows={auds.rows} ready={auds.ready} sequences={sequences} reach={reachRule} search={fq} onChanged={reloadAuds} onUse={campaignFor}
              priorities={[...CS_PRIORITIES.map((p) => ({ k: p.key as string, l: p.label })), { k: "none", l: "No priority" }]}
              health={HEALTH_KEYS.map((h) => ({ k: h.key, l: h.label }))} types={types} clients={accounts.map((c) => ({ id: c.id, name: c.name }))} />
          )}
          {view === "cadence" && setts && (() => {
            // where every client stands against its own cadence right now
            const never = accounts.filter((c) => c.days == null).length;
            const due = accounts.filter((c) => c.days != null && c.ratio >= 1).length;
            const ok = accounts.length - due - never;
            const pct = (n: number) => (accounts.length ? (n / accounts.length) * 100 : 0);
            const tiles: { k: CsPriority | null; label: string; days: number; tone: string }[] = [
              ...CS_PRIORITIES.map((p) => ({ k: p.key as CsPriority | null, label: p.label, days: setts.priority_cadence[p.key], tone: p.key as string })),
              { k: null, label: "No priority", days: setts.default_cadence_days, tone: "none" },
            ];
            const setDays = (k: CsPriority | null, n: number, persist: boolean) => {
              const v = Math.max(1, Math.min(365, Math.round(n) || 1));
              const next = k ? { ...setts, priority_cadence: { ...setts.priority_cadence, [k]: v } } : { ...setts, default_cadence_days: v };
              if (persist) void saveSettings(next); else setCs((d) => (d ? { ...d, settings: next } : d));
            };
            return (
            <div className="cs4-cad cad9">
              <section className="cad9-hero">
                <div className="cad9-hero-t">
                  <span className="cad9-ico"><CsIco n="clock" s={18} /></span>
                  <div><h3>How often each client hears from you</h3>
                    <p>A client turns <b>Contact now</b> once this many days pass without a logged contact. Its own number (set in its panel) goes before its priority's.</p></div>
                </div>
                <div className="cad9-now">
                  <span className="is-ok"><b>{ok}</b><i>in touch</i></span>
                  <span className="is-due"><b>{due}</b><i>to contact now</i></span>
                  <span className="is-never"><b>{never}</b><i>never contacted</i></span>
                </div>
                <div className="cad9-bar" role="img" aria-label={`${ok} in touch, ${due} to contact now, ${never} never contacted`}>
                  <i className="is-ok" style={{ width: `${pct(ok)}%` }} /><i className="is-due" style={{ width: `${pct(due)}%` }} /><i className="is-never" style={{ width: `${pct(never)}%` }} />
                </div>
              </section>

              <div className="cad9-pris">
                {tiles.map((x) => {
                  const cl = accounts.filter((c) => (c.priority ?? null) === x.k);
                  const d = cl.filter((c) => c.days == null || c.ratio >= 1).length;
                  return (
                    <section key={x.tone} className={`cad9-pri is-${x.tone}`}>
                      <header><i />{x.label}<em>{cl.length} client{cl.length === 1 ? "" : "s"}</em></header>
                      <div className="cad9-step">
                        <button type="button" aria-label={`${x.label}: one day less`} onClick={() => setDays(x.k, x.days - 1, true)} disabled={x.days <= 1}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 12h12" /></svg></button>
                        <label>
                          <span className="cad9-k">every</span>
                          <NumInput type="number" min={1} max={365} value={x.days} aria-label={`${x.label}: days`} onFocus={(e) => e.target.select()}
                            onChange={(e) => setDays(x.k, Number(e.target.value), false)} onBlur={() => cs && saveSettings(cs.settings)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
                          <span className="cad9-k">days</span>
                        </label>
                        <button type="button" aria-label={`${x.label}: one day more`} onClick={() => setDays(x.k, x.days + 1, true)}><CsIco n="plus" s={14} /></button>
                      </div>
                      <div className="cad9-meter">
                        <span><i style={{ width: cl.length ? `${((cl.length - d) / cl.length) * 100}%` : "0%" }} /></span>
                        <small>{cl.length ? (d ? <><b>{d}</b> to contact now</> : "All in touch") : "No clients yet"}</small>
                      </div>
                    </section>
                  );
                })}
              </div>

              <div className="cad9-row">
                <section className="cad9-card">
                  <div className="cad9-card-h">
                    <span className="cad9-ico is-soft"><CsIco n="users" s={16} /></span>
                    <div><h4>One number for every client</h4><p>Set it on all of them at once — then change any client on its own, in its panel.</p></div>
                  </div>
                  <div className="cad9-all">
                    <label className="cad9-all-in"><span>Contact now after</span>
                      <NumInput type="number" min={1} value={allDays} onFocus={(e) => e.target.select()} onChange={(e) => setAllDays(Math.max(1, Number(e.target.value) || 1))} onKeyDown={(e) => { if (e.key === "Enter") applyAll(false); }} aria-label="Days without contact" />
                      <span>days</span></label>
                    <span className="csx-sp" />
                    {own.length > 0 && own.length < accounts.length && <button type="button" className="cad9-ghost" disabled={allBusy} onClick={() => applyAll(true)}>Only the {accounts.length - own.length} without one</button>}
                    <button type="button" className="cad9-go" disabled={allBusy || !accounts.length} onClick={() => applyAll(false)}>{allBusy ? "Applying…" : `Apply to all ${accounts.length}`}</button>
                  </div>
                  <p className="cad9-note">
                    {own.length
                      ? <>{own.length === accounts.length
                          ? `Every client has its own number${ownCommon ? (ownCommon[1] === own.length ? ` (all at ${ownCommon[0]} days)` : ` (${ownCommon[1]} at ${ownCommon[0]} days)`) : ""} — so the priorities above don't apply until you clear them.`
                          : `${own.length} of ${accounts.length} clients ${own.length === 1 ? "has its" : "have their"} own number${ownCommon && ownCommon[1] > 1 ? ` (${ownCommon[1]} at ${ownCommon[0]} days)` : ""} — it goes before their priority's.`}
                        {" "}<button type="button" className="csx-link" disabled={allBusy} onClick={clearAll}>Clear them all</button></>
                      : "No client has its own number yet: each follows its priority above."}
                  </p>
                </section>
                <section className="cad9-card">
                  <div className="cad9-card-h">
                    <span className="cad9-ico is-soft"><CsIco n="task" s={16} /></span>
                    <div><h4>Follow-up tasks</h4><p>When a client passes its number, a “get in touch” task lands on its starred owner's desk — once a day, never twice.</p></div>
                    <button type="button" role="switch" aria-checked={setts.auto_tasks} className={`csx-switch ${setts.auto_tasks ? "is-on" : ""}`} onClick={() => saveSettings({ ...setts, auto_tasks: !setts.auto_tasks })}><i />{setts.auto_tasks ? "On" : "Off"}</button>
                  </div>
                  <div className="cad9-all">
                    <span className="cad9-note is-inline">{due + never ? `${due + never} client${due + never === 1 ? " is" : "s are"} due right now.` : "Nobody is due right now."}</span>
                    <span className="csx-sp" />
                    <button type="button" className="cad9-ghost" onClick={onRunTasks}><CsIco n="play" s={11} />Create them now</button>
                  </div>
                </section>
              </div>
            </div>
            );
          })()}
        </div>
      )}

      {confirmQ && (() => {
        const fits = accounts.filter((c) => csFits(confirmQ, c));
        return <CsSendConfirm q={confirmQ} clients={fits.length} people={fits.reduce((n, c) => n + csTo(confirmQ, c, null).length, 0)} templates={templates} sender={confirmQ.from_address || (confirmQ.sender === "owner" ? "each client's owner" : pName(me))} onCancel={() => setConfirmQ(null)} onSend={() => void doSend(confirmQ)} />;
      })()}
      {againQ && (() => {
        const q = againQ; const camp = q.kind === "campaign";
        const base = { ...q, id: undefined, active: false, launched_at: null, launched_by: null } as Partial<CsSequence>;
        const now = async () => { setAgainQ(null); const r = await saveCsSequence({ ...base, name: `${q.name} (again)` }); if (!r.row) { say(r.error ?? "Not saved"); return; } upSeq(r.row); void sendCampaign(r.row); };
        const timing = () => { setAgainQ(null); setSeqStep("start"); setSeq({ ...base, name: `${q.name} (again)`, kind: "sequence", repeat: true, start_mode: camp ? "dates" : q.start_mode, audience: { ...(q.audience ?? {}), ...(camp ? { dates: [], dates_yearly: false } : {}) } }); };
        const copy = () => { setAgainQ(null); void dupSeq(q); };
        return createPortal(
          <div className="cs14-back" onMouseDown={(e) => { if (e.target === e.currentTarget) setAgainQ(null); }} onKeyDown={(e) => { if (e.key === "Escape") setAgainQ(null); }}>
            <div className="cs14" role="dialog" aria-modal="true" aria-label="Send it again">
              <header><span className="cs14-i"><CsIco n="repeat" s={16} /></span><div><b>Send “{q.name}” again</b><i>Nothing goes out until you confirm.</i></div>
                <button type="button" className="cs14-x" onClick={() => setAgainQ(null)} aria-label="Close"><CsIco n="x" s={14} /></button></header>
              <div className="cs14-opts">
                {camp && (
                  <button type="button" className="cs14-o is-go" onClick={() => void now()} autoFocus>
                    <span className="cs14-oi"><CsIco n="send" s={16} /></span>
                    <span><b>Send it now</b><i>The same e-mails to whoever matches its audience today — you confirm twice before it goes.</i></span>
                    <CsIco n="arrow" s={15} />
                  </button>
                )}
                <button type="button" className="cs14-o" onClick={timing} autoFocus={!camp}>
                  <span className="cs14-oi is-cal"><CsIco n="cal" s={16} /></span>
                  <span><b>Choose when it goes out</b><i>On set dates (e.g. 1 January, 6 July), before each renewal, or once a client has gone quiet — then adjust anything else.</i></span>
                  <CsIco n="arrow" s={15} />
                </button>
                <button type="button" className="cs14-o is-quiet" onClick={copy}>
                  <span className="cs14-oi is-grey"><CsIco n="edit" s={16} /></span>
                  <span><b>Just make a copy</b><i>A draft with the same settings, to change and send later.</i></span>
                  <CsIco n="arrow" s={15} />
                </button>
              </div>
            </div>
          </div>, document.body);
      })()}
      {seq && <CsSequenceEditor onAutoSaved={upSeq} onEditTemplate={(id) => { const t = templates.find((x) => x.id === id); if (t) setTpl(t); }} onSend={(q) => { setSeq(null); void sendCampaign(q); }} initial={seq} startStep={seqStep} audiences={auds.rows} templates={templates} folders={folders} accounts={accounts} runs={runs} log={log} types={types} me={me} people={people}
        onClose={() => { setSeq(null); setSeqStep(undefined); }} onSaved={(q) => { upSeq(q); say(q.kind === "campaign" ? (q.launched_at ? `${q.name} saved` : `${q.name} saved as a draft — send it when you're ready`) : q.active ? `${q.name} saved — it's on` : `${q.name} saved`); }} onNewTemplate={() => { setSeq(null); setView("blueprints"); setTpl(newTpl()); }} />}
      {tpl && <CsTemplateEditor initial={tpl} folders={folders} accounts={accounts} people={people} me={me} say={say} onClose={() => setTpl(null)} onSaved={(t) => { upTpl(t); }}
        onDelete={tpl.id ? () => { const t = templates.find((x) => x.id === tpl.id); setTpl(null); if (t) dropTpl(t); } : undefined} />}
    </div>
  );
}

/* ---------- the blueprint editor: a form on the left, the real e-mail on the right ---------- */
/* fields show as cards in the editor and are stored as {{key}} */
const chipHtml = (k: string) => `<span class="cs4-fld" contenteditable="false" data-f="${k}">${FIELD_CHIP[k] ?? k}</span>`;
const toChips = (h: string) => String(h ?? "").replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k) => (FIELD_CHIP[String(k).toLowerCase()] ? chipHtml(String(k).toLowerCase()) : m));
const fromChips = (h: string) => String(h ?? "").replace(/<span[^>]*data-f="([a-z_]+)"[^>]*>[\s\S]*?<\/span>/gi, "{{$1}}").replace(/\u200b/g, "");
const escT = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const multiOfChips = (h: string) => fromChips(h).replace(/<br\s*\/?>/gi, "\n").replace(/<\/(div|p)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "");
const toMultiChips = (x: string) => toChips(escT(x ?? "").replace(/\n/g, "<br>"));
const textOfChips = (h: string) => fromChips(h).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

function CsTemplateEditor({ initial, folders, accounts, people, me, say, onClose, onSaved, onDelete }: {
  initial: Partial<CsTemplate>; folders: CsFolder[]; accounts: CsClient[]; people: Employee[]; me: string | null; say: (m: string) => void;
  onClose: () => void; onSaved: (t: CsTemplate) => void; onDelete?: () => void;
}) {
  const [t, setT] = useState<Partial<CsTemplate>>({ ...initial, design: { ...(initial.design ?? {}) }, attachments: [...(initial.attachments ?? [])], variants: (initial.variants ?? []).map((v) => ({ ...v, audience: { ...(v.audience ?? {}) } })) });
  /** the version being edited: -1 the main one (everyone else), else one of t.variants */
  const [ver, setVer] = useState(-1);
  const vars_ = t.variants ?? [];
  const curV: CsVariant | null = ver >= 0 ? vars_[ver] ?? null : null;
  const cur = curV ? { subject: curV.subject, body_html: curV.body_html } : { subject: t.subject ?? "", body_html: t.body_html ?? "" };
  const patchCur = (p: { subject?: string; body_html?: string }) => setT((x) => (ver < 0 ? { ...x, ...p } : { ...x, variants: (x.variants ?? []).map((v, i) => (i === ver ? { ...v, ...p } : v)) }));
  const patchVer = (i: number, p: Partial<CsVariant>) => setT((x) => ({ ...x, variants: (x.variants ?? []).map((v, j) => (j === i ? { ...v, ...p } : v)) }));
  const setAud = (i: number, p: Partial<CsVariantAudience>) => setT((x) => ({ ...x, variants: (x.variants ?? []).map((v, j) => (j === i ? { ...v, audience: { ...(v.audience ?? {}), ...p } } : v)) }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** one step at a time: write it, its look, files, versions — the preview on the right, always */
  type BpStep = "write" | "look" | "files" | "versions";
  const [step, setStep] = useState<BpStep>("write");
  const view: "write" | "preview" = step === "write" ? "write" : "preview";
  const setView = (v: "write" | "preview") => setStep(v === "write" ? "write" : "look");
  const [asClient, setAsClient] = useState<string>(accounts.find((a) => a.contacts.some((x) => x.email))?.id ?? accounts[0]?.id ?? "");
  const [asContact, setAsContact] = useState(0);
  /** the preview: off at first, opened from the header (slides in on the right) */
  const [showPrev, setShowPrev] = useState(false);
  /** From / To / Subject over the preview: folded to one line unless opened */
  const [envOpen, setEnvOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const subjRef = useRef<HTMLDivElement | null>(null);
  const signRef = useRef<HTMLDivElement | null>(null);
  const footRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const range = useRef<Range | null>(null);
  type Box = "subject" | "body" | "signoff" | "footer";
  const last = useRef<Box>("body");
  const boxOf = (w: Box) => (w === "subject" ? subjRef.current : w === "body" ? bodyRef.current : w === "signoff" ? signRef.current : footRef.current);
  const d = t.design ?? {};
  const setD = (p: Partial<NonNullable<CsTemplate["design"]>>) => setT((x) => ({ ...x, design: { ...(x.design ?? {}), ...p } }));
  const fillEditors = () => {
    if (bodyRef.current) bodyRef.current.innerHTML = toChips(cur.body_html ?? "");
    if (subjRef.current) subjRef.current.innerHTML = toChips(escT(cur.subject ?? ""));
  };
  useEffect(() => {
    if (step !== "look") return;
    if (signRef.current) signRef.current.innerHTML = toMultiChips(d.signoff ?? "");
    if (footRef.current) footRef.current.innerHTML = toMultiChips(d.footer ?? "");
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (view === "write") fillEditors(); }, [view, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".cs4-fe")) onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const syncBody = () => { if (bodyRef.current) patchCur({ body_html: fromChips(bodyRef.current.innerHTML) }); };
  const syncSubj = () => { if (subjRef.current) patchCur({ subject: textOfChips(subjRef.current.innerHTML) }); };
  /** another version: starts as a copy of the main one */
  const addVersion = () => {
    if (view === "write") { syncBody(); syncSubj(); }
    setT((x) => ({ ...x, variants: [...(x.variants ?? []), { id: Math.random().toString(36).slice(2, 10), name: `Version ${(x.variants ?? []).length + 2}`, subject: x.subject ?? "", body_html: x.body_html ?? "", html: "", audience: {} }] }));
    setVer(vars_.length);
  };
  const dropVersion = (i: number) => { setT((x) => ({ ...x, variants: (x.variants ?? []).filter((_, j) => j !== i) })); setVer(-1); };
  const goVer = (i: number) => { if (i === ver) return; if (view === "write") { syncBody(); syncSubj(); } setVer(i); };
  /** who gets which version */
  const fitsV = (i: number, c: CsClient) => csVariantFor({ variants: vars_.slice(0, i + 1) }, c)?.id === vars_[i]?.id;
  const countOf = (i: number) => (i < 0 ? accounts.filter((c) => !csVariantFor(t, c)).length : accounts.filter((c) => fitsV(i, c)).length);
  const syncMulti = (w: "signoff" | "footer") => setD({ [w]: multiOfChips(boxOf(w)?.innerHTML ?? "") });
  const syncBox = (w: Box) => (w === "subject" ? syncSubj() : w === "body" ? syncBody() : syncMulti(w));
  const keepRange = (where: Box) => {
    last.current = where;
    const box = boxOf(where);
    const sel = window.getSelection();
    if (sel && sel.rangeCount && box?.contains(sel.anchorNode)) range.current = sel.getRangeAt(0).cloneRange();
  };
  const restore = (box: HTMLElement | null) => {
    box?.focus();
    const sel = window.getSelection();
    if (range.current && box?.contains(range.current.startContainer)) { sel?.removeAllRanges(); sel?.addRange(range.current); }
    else if (box) { const r = document.createRange(); r.selectNodeContents(box); r.collapse(false); sel?.removeAllRanges(); sel?.addRange(r); }
  };
  const cmd = (c: string, v?: string) => { restore(bodyRef.current); document.execCommand(c, false, v); syncBody(); keepRange("body"); };
  /** a link: on the selected text, or (nothing selected) the address itself / a text you write */
  const [linkAt, setLinkAt] = useState<LinkTarget | null>(null);
  const addField = (key: string) => {
    // the boxes of the step on screen
    if (step === "look" && (last.current === "subject" || last.current === "body")) last.current = "signoff";
    if (step === "write" && (last.current === "signoff" || last.current === "footer")) last.current = "body";
    const go = () => {
      const w = last.current, box = boxOf(w);
      restore(box);
      // put the card exactly at the caret (execCommand would push it out of the paragraph at a line's end)
      const sel = window.getSelection();
      if (box && sel && sel.rangeCount) {
        const r = sel.getRangeAt(0);
        r.deleteContents();
        const tmp = document.createElement("span"); tmp.innerHTML = chipHtml(key);
        const chip = tmp.firstChild as Node; const after = document.createTextNode("\u200b");
        r.insertNode(after); r.insertNode(chip);
        const c2 = document.createRange(); c2.setStartAfter(after); c2.collapse(true);
        sel.removeAllRanges(); sel.addRange(c2);
      }
      syncBox(w); keepRange(w);
    };
    if (view !== "write" && (last.current === "subject" || last.current === "body")) { setView("write"); window.setTimeout(go, 30); } else go();
  };
  const owner = people.find((p) => p.id === me);
  const c = accounts.find((x) => x.id === asClient) ?? null;
  const cts = (c?.contacts ?? []).filter((x) => x.email);
  const who = cts[Math.min(asContact, Math.max(0, cts.length - 1))] ?? null;
  const base = csVarsFor(c, owner?.name ?? "", owner?.email ?? "");
  const vars = who ? { ...base, contact_name: capName(who.name ?? ""), first_name: capName(String(who.name ?? "").trim().split(/\s+/)[0]) || "there" } : base;
  const html = renderCsEmail({ body_html: cur.body_html ?? "", design: d });
  const preview = fillCsTags(html, vars, true);
  const clientGets = c ? csVariantFor(t, c) : null;
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    for (const f of Array.from(files)) {
      const r = await uploadCsFile(f);
      if (r.error || !r.file) { setErr(r.error); continue; }
      setT((x) => ({ ...x, attachments: [...(x.attachments ?? []), r.file!] }));
    }
    setBusy(false);
  };
  const total = (t.attachments ?? []).reduce((sum, a) => sum + a.size, 0);
  const setAtt = (path: string, p: Partial<CsAttachment>) => setT((x) => ({ ...x, attachments: (x.attachments ?? []).map((y) => (y.path === path ? { ...y, ...p } : y)) }));
  // files attached before fields could be read: read them now
  useEffect(() => {
    (t.attachments ?? []).filter((a) => !a.kind).forEach(async (a) => {
      const { data } = await supabase.storage.from("cs-files").download(a.path);
      if (data) setAtt(a.path, await inspectCsFile(data, a.name, a.type));
    });
    // PDFs read before their {{field}} lines kept their own background: read those lines again (the field choices stay)
    (t.attachments ?? []).filter((a) => a.kind === "pdf" && (a.spots ?? []).some((x) => !x.patch)).forEach(async (a) => {
      const { data } = await supabase.storage.from("cs-files").download(a.path);
      if (!data) return;
      const info = await inspectCsFile(data, a.name, a.type);
      if (info.spots?.length) setAtt(a.path, { spots: info.spots });
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [peek, setPeek] = useState<string | null>(null);
  /** the attachment open in the file editor */
  const [fileEd, setFileEd] = useState<string | null>(null);
  /** what the file editor saved: a PDF's changes (kept with it, made when it goes out), or a text file's new content (stored again) */
  const saveFile = async (a: CsAttachment, patch: Partial<CsAttachment>, content?: Blob): Promise<string | null> => {
    if (!content) { setAtt(a.path, patch); return null; }
    const r = await uploadCsFile(new File([content], patch.name || a.name, { type: a.type || "text/html" }));
    if (r.error || !r.file) return r.error ?? "Not saved.";
    setT((x) => ({ ...x, attachments: (x.attachments ?? []).map((y) => (y.path === a.path ? r.file! : y)) }));
    if (!initial.attachments?.some((y) => y.path === a.path)) await removeCsFile(a.path);
    return null;
  };
  /** the attachment as the client in the preview gets it */
  const seeAtt = async (a: CsAttachment) => {
    setPeek(a.path);
    const w = window.open("", "_blank");
    const r = await previewCsAttachment(a, c?.id ?? null);
    setPeek(null);
    if (!r.blob) { w?.close(); setErr(r.error ?? "Couldn't open it."); return; }
    const url = URL.createObjectURL(r.blob);
    if (w) w.location.href = url; else window.open(url, "_blank");
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const dnd = {
    onDragEnter: (e: React.DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth.current += 1; setDragging(true); },
    onDragOver: (e: React.DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; },
    onDragLeave: (e: React.DragEvent) => { if (!hasFiles(e)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); },
    onDrop: (e: React.DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth.current = 0; setDragging(false); upload(e.dataTransfer.files); },
  };
  const save = async (andTest = false) => {
    // what is in the editors belongs to the version on screen
    const eSubj = view === "write" && subjRef.current ? textOfChips(subjRef.current.innerHTML) : cur.subject;
    const eBody = view === "write" && bodyRef.current ? fromChips(bodyRef.current.innerHTML) : cur.body_html;
    const subject = ver < 0 ? eSubj : (t.subject ?? "");
    const body = cleanCsBody(ver < 0 ? eBody : (t.body_html ?? ""));
    const variants = vars_.map((v, i) => {
      const vs = i === ver ? eSubj : v.subject, vb = cleanCsBody(i === ver ? eBody : v.body_html);
      return { ...v, name: v.name.trim() || `Version ${i + 2}`, subject: vs, body_html: vb, html: renderCsEmail({ body_html: vb, design: d }) };
    });
    if (!t.name?.trim()) { setErr("Give it a name."); return null; }
    if (!subject.trim()) { setErr("Give the main version a subject."); setVer(-1); return null; }
    const noSubj = variants.findIndex((v) => !v.subject.trim());
    if (noSubj >= 0) { setErr(`Give “${variants[noSubj].name}” a subject.`); setVer(noSubj); return null; }
    const noWho = variants.findIndex((v) => !(v.audience?.clients?.length || v.audience?.owners?.length || v.audience?.priorities?.length || v.audience?.health?.length));
    if (noWho >= 0) { setErr(`Say who gets “${variants[noWho].name}”.`); setVer(noWho); return null; }
    if (total > 3_000_000) { setErr("The files add up to more than 3 MB — e-mails can't carry that."); return null; }
    setBusy(true); setErr(null);
    const r = await saveCsTemplate({ ...t, subject, body_html: body, html: renderCsEmail({ body_html: body, design: d }), variants });
    setBusy(false);
    if (r.error || !r.row) { setErr(r.error ?? "Not saved."); return null; }
    setT(r.row); onSaved(r.row);
    const kept = new Set((r.row.attachments ?? []).map((a) => a.path));
    (initial.attachments ?? []).filter((a) => !kept.has(a.path)).forEach((a) => { void removeCsFile(a.path); });
    if (!andTest) { say(`${r.row.name} saved`); onClose(); }
    return r.row;
  };
  const test = async () => {
    const row = await save(true);
    if (!row) return;
    setBusy(true);
    const r = await testCsTemplate(row.id, c?.id ?? null);
    setBusy(false);
    if (r.error) setErr(/unknown action/i.test(r.error) ? "The e-mail sender isn't installed yet (outlook-sync)." : r.error);
    else say(`Test sent to ${r.to ?? "you"} — filled in for ${c?.name ?? "a client"}`);
  };
  /** The card right before (or after) the caret, skipping the invisible spacer that follows each card. */
  const chipNear = (box: HTMLElement, back: boolean): HTMLElement | null => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return null;
    let node: Node | null = sel.anchorNode; let off = sel.anchorOffset;
    if (!node || !box.contains(node)) return null;
    const isZ = (n: Node | null) => !!n && n.nodeType === 3 && /^[\u200b]*$/.test(n.textContent ?? "");
    const isChip = (n: Node | null): n is HTMLElement => !!n && n.nodeType === 1 && (n as HTMLElement).classList.contains("cs4-fld");
    if (node.nodeType === 3) {
      const txt = node.textContent ?? "";
      const rest = back ? txt.slice(0, off) : txt.slice(off);
      if (rest.replace(/\u200b/g, "").length) return null;
      let sib: Node | null = back ? node.previousSibling : node.nextSibling;
      while (isZ(sib)) sib = back ? sib!.previousSibling : sib!.nextSibling;
      return isChip(sib) ? sib : null;
    }
    let sib: Node | null = back ? node.childNodes[off - 1] ?? null : node.childNodes[off] ?? null;
    while (isZ(sib)) sib = back ? sib!.previousSibling : sib!.nextSibling;
    return isChip(sib) ? sib : null;
  };
  const dropChip = (chip: HTMLElement, w: Box) => {
    const z = chip.nextSibling;
    if (z && z.nodeType === 3 && /^\u200b/.test(z.textContent ?? "")) z.textContent = (z.textContent ?? "").replace(/^\u200b/, "");
    const sel = window.getSelection(); const r = document.createRange();
    r.setStartBefore(chip); r.collapse(true);
    chip.remove(); sel?.removeAllRanges(); sel?.addRange(r);
    syncBox(w); keepRange(w);
  };
  const chipKeys = (e: React.KeyboardEvent<HTMLElement>, w: Box) => {
    const box = e.currentTarget;
    if (e.key !== "Backspace" && e.key !== "Delete") { box.querySelectorAll(".cs4-fld.is-picked").forEach((x) => x.classList.remove("is-picked")); return false; }
    const picked = box.querySelector(".cs4-fld.is-picked") as HTMLElement | null;
    const chip = picked ?? chipNear(box, e.key === "Backspace");
    if (!chip) return false;
    e.preventDefault(); dropChip(chip, w); return true;
  };
  const chipClick = (e: React.MouseEvent<HTMLElement>, w: Box) => {
    const box = e.currentTarget;
    box.querySelectorAll(".cs4-fld.is-picked").forEach((x) => x.classList.remove("is-picked"));
    const chip = (e.target as HTMLElement).closest?.(".cs4-fld") as HTMLElement | null;
    if (!chip || !box.contains(chip)) return;
    const rc = chip.getBoundingClientRect();
    if (e.clientX >= rc.right - 18) { e.preventDefault(); dropChip(chip, w); return; }   // the × on its right
    chip.classList.add("is-picked");   // picked: Backspace / Delete removes it
  };
  const plainPaste = (e: React.ClipboardEvent, single: boolean) => {
    e.preventDefault();
    const txt = e.clipboardData.getData("text/plain");
    document.execCommand("insertText", false, single ? txt.replace(/\s+/g, " ") : txt);
  };
  const BP_STEPS: { k: BpStep; label: string; sub: string; title: string; lead: string }[] = [
    { k: "write", label: "Write it", sub: cur.subject ? fillCsTags(cur.subject, vars, false) : "Subject and message", title: "What the e-mail says", lead: "The subject and the message. Fields like the contact's first name are filled in for each person it goes to." },
    { k: "look", label: "Its look", sub: d.title || d.brand ? [d.brand, d.title].filter(Boolean).join(" · ") : "Colour, headline, button", title: "How it looks", lead: "A small line on top, a headline, your colour, a button if it should lead somewhere, and how it signs off." },
    { k: "files", label: "Files", sub: (t.attachments ?? []).length ? `${(t.attachments ?? []).length} file${(t.attachments ?? []).length === 1 ? "" : "s"} · ${fmtSize(total)}` : "None yet", title: "Files that go with it", lead: "PDFs and documents travel with every e-mail. Fields inside them (the client's name, the contact's…) are filled in for each one." },
    { k: "versions", label: "Versions", sub: vars_.length ? `${vars_.length + 1} versions` : "One for everyone", title: "Other versions for some clients", lead: "The same e-mail in other words for some of the clients — by who looks after them, their priority or health, or picked by hand. Everyone else gets the main one." },
  ];
  const stepAt = BP_STEPS.findIndex((x) => x.k === step);
  const goStep = (k: BpStep) => { if (step === "write") { syncBody(); syncSubj(); } setErr(null); setStep(k); };
  /** the fields, beside what you write (sticky): click where it goes, then pick one — no scrolling down */
  const fieldsPal = (hint: string) => (
    <aside className="bp9-rail" aria-label="Insert a field">
      <div className="bp9-rail-h">
        <span className="bp9-rail-i"><CsIco n="plus" s={14} /></span>
        <span><b>Fields</b><i>{hint}</i></span>
      </div>
      {FIELD_GROUPS.map((g) => (
        <div key={g.label} className="bp9-rail-g">
          <em>{g.label}</em>
          {g.keys.map((k) => (
            <button key={k} type="button" className="bp9-fld" onMouseDown={(e) => e.preventDefault()} onClick={() => addField(k)} title={`Insert “${FIELD_CHIP[k]}”`}>
              <span className="bp9-fld-p"><CsIco n="plus" s={11} /></span>
              <b>{FIELD_CHIP[k]}</b>
              <i>{vars[k] || "—"}</i>
            </button>
          ))}
        </div>
      ))}
    </aside>
  );
  /** the e-mail is drawn at its own width and scaled to fit the preview — never cut, never a sideways scroll */
  const fitRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [fitBox, setFitBox] = useState({ w: 0, h: 0 });
  const [natW, setNatW] = useState(480);
  useLayoutEffect(() => {
    const el = fitRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setFitBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const measureMail = () => {
    const fr = frameRef.current, doc = fr?.contentDocument;
    if (!fr || !doc?.documentElement) return;
    const was = fr.style.width;
    fr.style.width = "480px";   // the narrowest the e-mail lays out at: anything wider is a fixed width inside it
    const w = doc.documentElement.scrollWidth;
    fr.style.width = was;
    setNatW(Math.max(480, Math.min(1400, w)));
  };
  const fw = Math.max(natW, fitBox.w || natW);
  const fs = fitBox.w ? Math.min(1, fitBox.w / fw) : 1;
  const verTabs = (
    <div className="bp7-vers" role="tablist" aria-label="Versions">
      <button type="button" role="tab" aria-selected={ver < 0} className={`bp7-ver ${ver < 0 ? "is-on" : ""}`} onClick={() => goVer(-1)}>
        <b>Main version</b><i>{vars_.length ? `everyone else · ${countOf(-1)}` : `all clients · ${accounts.length}`}</i>
      </button>
      {vars_.map((v, i) => (
        <button key={v.id} type="button" role="tab" aria-selected={ver === i} className={`bp7-ver ${ver === i ? "is-on" : ""}`} onClick={() => goVer(i)}>
          <b>{v.name || `Version ${i + 2}`}</b><i>{countOf(i)} client{countOf(i) === 1 ? "" : "s"}</i>
        </button>
      ))}
    </div>
  );
  return createPortal(
    <div className="csx-modal-bg cs4-ed-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`cs4-ed is-bp7 cs5 cs6 ${dragging ? "is-drop" : ""}`} role="dialog" aria-modal="true" aria-label="E-mail blueprint" {...dnd}>
        {dragging && <div className="cs4-bp-drop" aria-hidden="true"><span><CsIco n="clip" s={22} /><b>Drop to attach</b><i>Up to 3 MB in all</i></span></div>}
        <header className="bp9-h">
          <div className="bp9-t">
            <span className="cs4-sq-ico bp7-ico"><CsIco n="mail" s={15} /></span>
            <div className="bp9-tt">
              <input className="cs4-ed-name bp8-name" value={t.name ?? ""} onChange={(e) => setT((x) => ({ ...x, name: e.target.value }))} placeholder="Name it — e.g. Quarterly check-in" aria-label="Blueprint name" autoFocus={!t.id} title={t.name ?? ""} />
              {folders.length > 0 && (
                <span className="bp9-fold" title="The folder it's kept in">
                  <CsIco n="folder" s={11} />
                  <Select size="sm" value={t.folder_id ?? ""} onChange={(v) => setT((x) => ({ ...x, folder_id: v || null }))} aria-label="Folder"
                    options={[{ value: "", label: "Not in a folder" }, ...folders.map((f) => ({ value: f.id, label: f.name }))]} />
                </span>
              )}
            </div>
          </div>
          <nav className="cs6-steps bp8-steps bp9-steps" aria-label="Steps">
            {BP_STEPS.map((x, i) => (
              <Fragment key={x.k}>
                {i > 0 && <span className={`cs6-ln ${i <= stepAt ? "is-done" : ""}`} aria-hidden="true" />}
                <button type="button" className={`cs6-st ${x.k === step ? "is-on" : ""} ${i < stepAt ? "is-done" : ""}`} onClick={() => goStep(x.k)} aria-current={x.k === step ? "step" : undefined} title={x.sub}>
                  <span className="cs6-st-n">{i < stepAt ? <CsIco n="check" s={12} /> : i + 1}</span>
                  <span className="cs6-st-t"><b>{x.label}</b><i>{x.sub}</i></span>
                </button>
              </Fragment>
            ))}
          </nav>
          <div className="bp9-a">
            <button type="button" className={`bp9-pv ${showPrev ? "is-on" : ""}`} aria-pressed={showPrev} onClick={() => setShowPrev((v) => !v)} title={showPrev ? "Hide the preview" : "See the e-mail as a client gets it"}>
              <CsIco n="eye" s={14} /><span>Preview</span>
            </button>
            <button type="button" className="bp8-ib" disabled={busy} onClick={test} title="Send me a test — saves it and sends it to you, filled in for the client in the preview" aria-label="Send me a test"><CsIco n="send" s={14} /></button>
            {onDelete && <button type="button" className="bp8-ib is-danger" onClick={onDelete} title="Delete this blueprint" aria-label="Delete this blueprint"><CsIco n="trash" s={14} /></button>}
            <span className="bp9-sep" aria-hidden="true" />
            {stepAt > 0 && <button type="button" className="bp8-ib" onClick={() => goStep(BP_STEPS[stepAt - 1].k)} title={`Back: ${BP_STEPS[stepAt - 1].label}`} aria-label="Back"><span className="cs5-flip"><CsIco n="arrow" s={14} /></span></button>}
            {stepAt < BP_STEPS.length - 1 && <button type="button" className="bp8-pill" disabled={busy} onClick={() => save(false)}><CsIco n="check" s={13} />{busy ? "Saving…" : "Save"}</button>}
            {stepAt < BP_STEPS.length - 1
              ? <button type="button" className="cs6-next bp8-next" onClick={() => goStep(BP_STEPS[stepAt + 1].k)}>Next<CsIco n="arrow" s={14} /></button>
              : <button type="button" className="cs6-next is-go bp8-next" disabled={busy} onClick={() => save(false)}><CsIco n="check" s={14} />{busy ? "Saving…" : "Save blueprint"}</button>}
            <button type="button" className="bp8-ib bp9-x" onClick={onClose} aria-label="Close" title="Close"><CsIco n="x" s={15} /></button>
          </div>
        </header>
        <div className={`bp7-b ${showPrev ? "is-prev" : ""}`}>
          <div className="bp7-main">
            <div className={`bp7-form is-${step}`} key={step}>
              <p className="bp8-lead"><b>{BP_STEPS[stepAt].title}</b>{BP_STEPS[stepAt].lead}</p>
              {err && <p className="csx-err bp7-err">{err}</p>}

              {step === "write" && (
                <section className="bp8-split">
                  <div className="bp7-step">
                  {vars_.length > 0 && verTabs}
                  <div className="bp7-card bp7-subj">
                    <span className="bp7-k">Subject</span>
                    <div ref={subjRef} className="cs4-bp-line bp7-line" contentEditable suppressContentEditableWarning role="textbox" aria-label="Subject" data-ph="How is everything going?"
                      onInput={syncSubj} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); else chipKeys(e, "subject"); }} onMouseDown={(e) => chipClick(e, "subject")} onPaste={(e) => { plainPaste(e, true); syncSubj(); }}
                      onKeyUp={() => keepRange("subject")} onMouseUp={() => keepRange("subject")} onFocus={() => { last.current = "subject"; }} onBlur={() => { keepRange("subject"); syncSubj(); }} />
                  </div>
                  <div className="lnkp-anchor">
                    {linkAt && <LinkPopover className="is-under-bar" selected={linkAt.text} onClose={() => setLinkAt(null)} onAdd={(u, txt) => { if (bodyRef.current) { placeLink(bodyRef.current, linkAt, u, txt); syncBody(); keepRange("body"); } setLinkAt(null); }} />}
                    <div className="bp7-card bp7-rte">
                      <div className="bp7-bar" onMouseDown={(e) => e.preventDefault()}>
                        <button type="button" onClick={() => cmd("bold")} title="Bold"><b>B</b></button>
                        <button type="button" onClick={() => cmd("italic")} title="Italic"><i>I</i></button>
                        <button type="button" onClick={() => cmd("underline")} title="Underline"><u>U</u></button>
                        <span />
                        <button type="button" onClick={() => cmd("insertUnorderedList")} title="Bullets">• List</button>
                        <button type="button" onClick={() => cmd("insertOrderedList")} title="Numbered">1. List</button>
                        <button type="button" className={linkAt ? "is-on" : ""} onClick={() => setLinkAt(linkAt ? null : captureLinkTarget(bodyRef.current, last.current === "body" ? range.current : null))} title="Link — select text first to link it">Link</button>
                        <button type="button" onClick={() => cmd("removeFormat")} title="Plain text">Clear</button>
                      </div>
                      <div ref={bodyRef} className="cs4-rte-body bp7-body" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label="Message" data-ph="Hi First name, …"
                        onInput={syncBody} onKeyDown={(e) => chipKeys(e, "body")} onMouseDown={(e) => chipClick(e, "body")} onKeyUp={() => keepRange("body")} onMouseUp={() => keepRange("body")} onFocus={() => { last.current = "body"; }} onBlur={() => { keepRange("body"); syncBody(); }} />
                    </div>
                  </div>
                  </div>
                  {fieldsPal("Click in the subject or the message, then pick one")}
                </section>
              )}

              {step === "look" && (
                <section className="bp8-split">
                  <div className="bp7-step">
                  {vars_.length > 0 && <p className="bp7-note"><CsIco n="info" s={13} />The look is the same for every version.</p>}
                  <div className="bp7-card bp7-grid">
                    <div className="bp9-ch is-wide"><span className="bp9-ch-i"><CsIco n="text" s={14} /></span><b>The top of the e-mail</b><i>Over the message, in your colour</i></div>
                    <label className="bp7-f"><span>Small line on top</span><input value={d.brand ?? ""} onChange={(e) => setD({ brand: e.target.value })} placeholder="Your company" /></label>
                    <label className="bp7-f"><span>Headline</span><input value={d.title ?? ""} onChange={(e) => setD({ title: e.target.value })} placeholder="Quarterly check-in" /></label>
                    <div className="bp7-f is-wide"><span>Colour</span>
                      <span className="bp7-acc">
                        {ACCENTS.map((a) => <button key={a} type="button" className={(d.accent ?? "#0a6f4d") === a ? "is-on" : ""} style={{ background: a }} onClick={() => setD({ accent: a })} aria-label={`Colour ${a}`} />)}
                        <label className="bp7-acc-c" title="Any colour"><input type="color" value={d.accent ?? "#0a6f4d"} onChange={(e) => setD({ accent: e.target.value })} /></label>
                      </span>
                    </div>
                  </div>
                  <div className="bp7-card bp7-grid">
                    <div className="bp9-ch is-wide"><span className="bp9-ch-i"><CsIco n="arrow" s={14} /></span><b>A button</b><i>Leave it empty if the e-mail only asks for a reply</i></div>
                    <label className="bp7-f"><span>Button text</span><input value={d.button_label ?? ""} onChange={(e) => setD({ button_label: e.target.value })} placeholder="Book a call" /></label>
                    <label className="bp7-f"><span>Button link</span><input value={d.button_url ?? ""} onChange={(e) => setD({ button_url: e.target.value })} placeholder="https://…" /></label>
                  </div>
                  <div className="bp7-card bp7-grid">
                    <div className="bp9-ch is-wide"><span className="bp9-ch-i"><CsIco n="edit" s={14} /></span><b>How it ends</b><i>Your sign-off, and the small print under it</i></div>
                    {(["signoff", "footer"] as const).map((w) => (
                      <div key={w} className="bp7-f"><span>{w === "signoff" ? "Sign-off" : "Footer (small print)"}</span>
                        <div ref={w === "signoff" ? signRef : footRef} className="cs4-bp-box bp7-box" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={w === "signoff" ? "Sign-off" : "Footer"}
                          data-ph={w === "signoff" ? "Best regards," : "Address, unsubscribe line…"}
                          onInput={() => syncMulti(w)} onPaste={(e) => { plainPaste(e, false); syncMulti(w); }}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); document.execCommand("insertLineBreak"); syncMulti(w); } else chipKeys(e, w); }} onMouseDown={(e) => chipClick(e, w)}
                          onKeyUp={() => keepRange(w)} onMouseUp={() => keepRange(w)} onFocus={() => { last.current = w; }} onBlur={() => { keepRange(w); syncMulti(w); }} />
                      </div>
                    ))}
                  </div>
                  </div>
                  {fieldsPal("Click in the sign-off or the footer, then pick one")}
                </section>
              )}

              {step === "files" && (
                <section className="bp7-step">
                  <button type="button" className="bp7-drop" disabled={busy} onClick={() => fileRef.current?.click()}>
                    <span className="bp7-drop-i"><CsIco n="clip" s={20} /></span>
                    <b>{busy ? "Uploading…" : "Attach or drop files here"}</b>
                    <i className={total > 3_000_000 ? "is-bad" : ""}>{fmtSize(total)} of 3 MB used</i>
                  </button>
                  <input ref={fileRef} type="file" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
                  {(t.attachments ?? []).map((a) => {
                    const fieldNames = Object.keys(a.fields ?? {});
                    const fills = [...new Set([...(a.tags ?? []), ...Object.values(a.fields ?? {}).filter(Boolean)])];
                    return (
                      <div key={a.path} className="bp7-card bp7-att">
                        <div className="bp7-att-h">
                          <span className="bp7-att-ico"><CsIco n="clip" s={14} /></span>
                          {(a.kind === "pdf" || a.kind === "text")
                            ? <button type="button" className="bp7-att-n is-btn" onClick={() => setFileEd(a.path)} title="Open it and change it here"><b title={a.name}>{a.name}</b><i>{fmtSize(a.size)}{a.kind === "pdf" ? " · PDF" : " · text"}{a.edits?.length ? ` · ${a.edits.length} change${a.edits.length === 1 ? "" : "s"}` : ""}</i></button>
                            : <span className="bp7-att-n"><b title={a.name}>{a.name}</b><i>{fmtSize(a.size)}</i></span>}
                          {(a.kind === "pdf" || a.kind === "text") && <button type="button" className="bp7-ib" title="Open it and change it here" aria-label={`Edit ${a.name}`} onClick={() => setFileEd(a.path)}><CsIco n="edit" s={13} /></button>}
                          <button type="button" className="bp7-ib" disabled={!!peek} title={`See it as ${c?.name ?? "a client"} gets it`} onClick={() => seeAtt(a)}><CsIco n="eye" s={13} /></button>
                          <button type="button" className="bp7-ib is-danger" onClick={async () => { setT((x) => ({ ...x, attachments: (x.attachments ?? []).filter((y) => y.path !== a.path) })); if (!initial.attachments?.some((y) => y.path === a.path)) await removeCsFile(a.path); }} aria-label={`Remove ${a.name}`} title="Remove"><CsIco n="x" s={12} /></button>
                        </div>
                        {fieldNames.length > 0 && (
                          <div className="cs4-att-map">
                            <em>Form fields in it</em>
                            {fieldNames.map((fn) => (
                              <label key={fn} className="cs4-att-row">
                                <code title={fn}>{fn}</code><CsIco n="arrow" s={11} />
                                <Select size="sm" value={a.fields?.[fn] ?? ""} onChange={(v) => setAtt(a.path, { fields: { ...(a.fields ?? {}), [fn]: v } })} aria-label={`Form field ${fn}`}
                                  options={[{ value: "", label: "Leave as it is" }, ...Object.entries(FIELD_CHIP).map(([k, l]) => ({ value: k, label: l }))]} />
                              </label>
                            ))}
                          </div>
                        )}
                        {fills.length > 0
                          ? <div className="cs4-att-fills"><em>Filled in for each client:</em>{fills.map((k) => <i key={k} className="cs4-fld">{FIELD_CHIP[k] ?? k}</i>)}</div>
                          : (a.kind === "pdf" || a.kind === "text") && <p className="cs4-att-note">Nothing to fill in yet. <button type="button" onClick={() => setFileEd(a.path)}>Open it</button> and put the client's name, the contact's… where they go.</p>}
                      </div>
                    );
                  })}
                  {!(t.attachments ?? []).length && <p className="bp7-hint">No files: the e-mail goes out on its own.</p>}
                </section>
              )}

              {step === "versions" && (
                <section className="bp7-step">
                  <div className="bp7-vers-row">
                    {verTabs}
                    <button type="button" className="bp7-ver is-add" onClick={addVersion} title="The same e-mail in other words, for some of the clients"><CsIco n="plus" s={13} />Add a version</button>
                  </div>
                  {!curV ? (
                    <div className="bp7-card bp7-main-v">
                      <span className="bp9-ch-i"><CsIco n="users" s={14} /></span>
                      <b>{vars_.length ? `The main version goes to everyone else — ${countOf(-1)} client${countOf(-1) === 1 ? "" : "s"}` : `One version for all ${accounts.length} clients`}</b>
                      <i>{vars_.length ? "Pick a version above to say who gets it, or add another one." : "Add a version to say the same thing in other words to some clients — say, in Spanish for the Spanish ones, or more formal for the big accounts. It starts as a copy of the main one; you change its words in “Write it”."}</i>
                    </div>
                  ) : (
                    <div className="bp7-card bp7-who">
                      <div className="bp7-who-h">
                        <input value={curV.name} onChange={(e) => patchVer(ver, { name: e.target.value })} aria-label="Version name" placeholder="Name this version" />
                        <button type="button" className="bp7-ib" onClick={() => goStep("write")} title="Change its words"><CsIco n="edit" s={13} /></button>
                        <button type="button" className="bp7-ib is-danger" onClick={() => dropVersion(ver)} title="Delete this version"><CsIco n="trash" s={13} /></button>
                      </div>
                      <h4>Who gets this version</h4>
                      <div className="csx-f"><span>Clients looked after by</span>
                        <SalesMultiFilter values={curV.audience?.owners ?? []} onChange={(v) => setAud(ver, { owners: v })} options={people.map((p) => ({ value: p.id, label: p.name }))} placeholder="Anyone" noun="people" searchFrom={6} />
                      </div>
                      <div className="cs4-chiprow"><span>Priority</span>
                        {[...CS_PRIORITIES.map((p) => ({ k: p.key as string, l: p.label, tone: PRI_TONE[p.key] })), { k: "none", l: "None", tone: "none" }].map((x) => (
                          <button key={x.k} type="button" className={`cs4-chip is-${x.tone} ${(curV.audience?.priorities ?? []).includes(x.k) ? "is-on" : ""}`}
                            onClick={() => { const xs = curV.audience?.priorities ?? []; setAud(ver, { priorities: xs.includes(x.k) ? xs.filter((y) => y !== x.k) : [...xs, x.k] }); }}><i />{x.l}</button>
                        ))}
                      </div>
                      <div className="cs4-chiprow"><span>Health</span>
                        {HEALTH_KEYS.map((h) => (
                          <button key={h.key} type="button" className={`cs4-chip is-h-${h.key} ${(curV.audience?.health ?? []).includes(h.key) ? "is-on" : ""}`}
                            onClick={() => { const xs = curV.audience?.health ?? []; setAud(ver, { health: xs.includes(h.key) ? xs.filter((y) => y !== h.key) : [...xs, h.key] }); }}><i />{h.label}</button>
                        ))}
                      </div>
                      <div className="csx-f"><span>Or exactly these clients</span>
                        <SalesMultiFilter values={curV.audience?.clients ?? []} onChange={(v) => setAud(ver, { clients: v })} options={accounts.map((x) => ({ value: x.id, label: x.name }))} placeholder="Pick clients…" noun="clients" searchFrom={6} />
                      </div>
                      <p className="cs4-help">{curV.audience?.clients?.length ? "Only the clients picked get it (the rules above are left aside)." : "Every rule filled in must hold. "}A client gets the first version that applies to it; everyone else, the main one.</p>
                      {(() => {
                        const fit = accounts.filter((x) => fitsV(ver, x));
                        return (
                          <div className="cs4-bp-fit">
                            <b>{fit.length} client{fit.length === 1 ? "" : "s"} get this version</b>
                            {fit.length > 0 && <span>{fit.slice(0, 8).map((x) => x.name).join(", ")}{fit.length > 8 ? ` and ${fit.length - 8} more` : ""}</span>}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>

          <aside className="bp7-prev" aria-label="Preview" aria-hidden={!showPrev} inert={!showPrev}>
            <div className="bp9-pin">
              <div className="bp9-ph">
                <span className="bp9-ph-k" title={curV ? `Preview of “${curV.name || "this version"}”` : undefined}><CsIco n="eye" s={13} />As</span>
              <div className="bp9-as">
                <span className="bp9-as-c"><Select size="sm" value={asClient} onChange={(v) => { setAsClient(v); setAsContact(0); }} searchable placeholder="A sample client" options={[{ value: "", label: "A sample client" }, ...accounts.map((x) => ({ value: x.id, label: x.name }))]} /></span>
                {cts.length > 1 && <span className="bp9-as-p" title={`Each of the ${cts.length} contacts at ${c?.name ?? "this client"} gets their own`}><Select size="sm" value={String(asContact)} onChange={(v) => setAsContact(Number(v))} options={cts.map((x, i) => ({ value: String(i), label: x.name || x.email || "Contact" }))} /></span>}
              </div>
                <button type="button" className="bp9-ph-x" onClick={() => setShowPrev(false)} aria-label="Hide the preview" title="Hide the preview"><CsIco n="x" s={13} /></button>
              </div>
              {clientGets?.id !== curV?.id && <p className="bp7-prev-gets"><CsIco n="info" s={12} />{c?.name ?? "This client"} gets {clientGets ? `“${clientGets.name}”` : "the main version"}</p>}
              <div className="bp7-mail">
                <button type="button" className={`bp9-env ${envOpen ? "is-open" : ""}`} aria-expanded={envOpen} onClick={() => setEnvOpen((v) => !v)} title={envOpen ? "Fold it" : "From, to, subject and files"}>
                  {envOpen ? (
                    <span className="bp9-env-full">
                      <span><i>From</i><b>{owner?.name ?? "You"}</b>{owner?.email ? <em>{owner.email}</em> : null}</span>
                      <span><i>To</i><b>{who ? who.name || who.email : c ? "no e-mail on file" : "Laura"}</b>{who?.email ? <em>{who.email}</em> : !c ? <em>laura@client.com</em> : null}</span>
                      <span className="is-subj"><i>Subject</i><b>{fillCsTags(cur.subject ?? "", vars, false) || "—"}</b></span>
                      {(t.attachments ?? []).length > 0 && <span className="is-files"><i>Files</i><span>{(t.attachments ?? []).map((a) => <em key={a.path} className="bp7-chip" title={a.name}><CsIco n="clip" s={10} /><span>{a.name}</span></em>)}</span></span>}
                    </span>
                  ) : (
                    <span className="bp9-env-line">
                      <b>{fillCsTags(cur.subject ?? "", vars, false) || "No subject yet"}</b>
                      <i>to {who ? who.name || who.email : c ? "no e-mail on file" : "Laura"}</i>
                      {(t.attachments ?? []).length > 0 && <em><CsIco n="clip" s={11} />{(t.attachments ?? []).length}</em>}
                    </span>
                  )}
                  <span className="bp9-env-chev" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg></span>
                </button>
                <div className="bp8-fit" ref={fitRef}>
                  <iframe ref={frameRef} title="E-mail preview" className="bp7-frame" srcDoc={preview} sandbox="allow-same-origin" onLoad={measureMail}
                    style={{ width: fw, height: fitBox.h ? fitBox.h / fs : "100%", transform: fs < 1 ? `scale(${fs})` : undefined }} />
                </div>
              </div>
            </div>
          </aside>
        </div>
        {(() => {
          const a = fileEd ? (t.attachments ?? []).find((x) => x.path === fileEd) : null;
          return a ? <CsFileEditor key={a.path} att={a} vars={vars} who={c?.name ?? "a client"} onClose={() => setFileEd(null)} onSave={(p, content) => saveFile(a, p, content)} /> : null;
        })()}
      </div>
    </div>,
    document.body,
  );
}

/* ---------- an attached file, opened and changed here: a web page or text file (the page itself, or its code), a PDF (its text) ---------- */
type FeLine = { str: string; x: number; y: number; w: number; size: number; font: "sans" | "serif" | "mono"; bold: boolean };
type FePage = { w: number; h: number; scale: number; url: string; lines: FeLine[]; widgets: { name: string; r: number[] }[]; vp: any; cv: HTMLCanvasElement; dpr: number };
const feCss = (c: CsRgb | undefined) => (c ? `rgb(${c.map((v) => Math.round(v * 255)).join(",")})` : "#141a17");
const feHex = (c: CsRgb | undefined) => `#${(c ?? [0.08, 0.1, 0.09]).map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
const feRgb = (h: string): CsRgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as CsRgb;
/** what the changed text is written in when the file goes out (and so, here) */
const FE_FONT: Record<string, string> = { sans: "Helvetica, Arial, sans-serif", serif: '"Times New Roman", Times, serif', mono: '"Courier New", Courier, monospace' };
/** where the baseline sits in a line 1.25 high, per font (em) */
const FE_BASE: Record<string, number> = { sans: 0.97, serif: 0.96, mono: 0.89 };
const FE_TAG = /\{\{\s*([a-z_]+)\s*\}\}/gi;
const FE_HAS = /\{\{\s*[a-z_]+\s*\}\}/i;
const FE_STYLE = ".__csf{display:inline-block;padding:0 7px;margin:0 1px;border-radius:6px;background:#e3f4ec;color:#0a6f4d;box-shadow:inset 0 0 0 1px rgba(10,111,77,.25);font:700 .86em/1.55 Inter,system-ui,sans-serif;white-space:nowrap;vertical-align:baseline;cursor:default;user-select:all}html{cursor:text}*:focus{outline:none}";
const feId = () => Math.random().toString(36).slice(2, 10);
function feChip(doc: Document, k: string) {
  const s = doc.createElement("span");
  s.className = "__csf"; s.setAttribute("data-csf", k); s.setAttribute("contenteditable", "false"); s.textContent = FIELD_CHIP[k] ?? k;
  return s;
}
/** a text with its {{fields}} as cards, or filled in for a client */
function FeText({ text, vars }: { text: string; vars: Record<string, string> | null }) {
  if (vars) return <>{fillCsTags(text, vars, false)}</>;
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(FE_TAG)) {
    const k = m[1].toLowerCase();
    out.push(text.slice(last, m.index));
    out.push(FIELD_CHIP[k] ? <i key={m.index} className="cs4-fld">{FIELD_CHIP[k]}</i> : m[0]);
    last = (m.index ?? 0) + m[0].length;
  }
  out.push(text.slice(last));
  return <>{out}</>;
}
function CsFileEditor({ att, vars, who, onClose, onSave }: {
  att: CsAttachment; vars: Record<string, string>; who: string;
  onClose: () => void; onSave: (patch: Partial<CsAttachment>, content?: Blob) => Promise<string | null>;
}) {
  const isPdf = att.kind === "pdf" || /\.pdf$/i.test(att.name);
  const isHtml = !isPdf && (/html/i.test(att.type) || /\.html?$/i.test(att.name));
  const [name, setName] = useState(att.name);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asClient, setAsClient] = useState(false);
  // a web page / text file
  const [orig, setOrig] = useState("");
  const [code, setCode] = useState("");
  const [mode, setMode] = useState<"page" | "code">(isHtml ? "page" : "code");
  const [touched, setTouched] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const codeRef = useRef<HTMLTextAreaElement>(null);
  // a PDF
  const [pages, setPages] = useState<FePage[]>([]);
  const [edits, setEdits] = useState<CsEdit[]>(att.edits ?? []);
  const [fields, setFields] = useState<Record<string, string>>(att.fields ?? {});
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const inRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const urls = useRef<string[]>([]);

  useEffect(() => {
    let dead = false;
    (async () => {
      const blob = await csFileBlob(att.path);
      if (dead) return;
      if (!blob) { setErr("The file couldn't be opened."); setLoading(false); return; }
      if (!isPdf) { const txt = await blob.text(); if (dead) return; setOrig(txt); setCode(txt); setLoading(false); return; }
      try {
        const pdfjs = await loadPdfjs();
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
        const room = Math.max(320, (scrollRef.current?.clientWidth ?? 900) - 64);
        const out: FePage[] = [];
        for (let p = 1; p <= Math.min(doc.numPages, 30) && !dead; p++) {
          const page = await doc.getPage(p);
          const scale = Math.min(1.6, room / page.getViewport({ scale: 1 }).width);
          const vp = page.getViewport({ scale });
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const cv = document.createElement("canvas");
          cv.width = Math.ceil(vp.width * dpr); cv.height = Math.ceil(vp.height * dpr);
          await page.render({ canvasContext: cv.getContext("2d")!, viewport: page.getViewport({ scale: scale * dpr }), annotationMode: pdfjs.AnnotationMode?.ENABLE ?? 1 }).promise;
          const url = await new Promise<string>((res) => cv.toBlob((b) => res(b ? URL.createObjectURL(b) : cv.toDataURL()), "image/png"));
          urls.current.push(url);
          const tc = await page.getTextContent();
          const styles: Record<string, any> = tc.styles ?? {};
          const look = (fn: string): { font: FeLine["font"]; bold: boolean } => {
            let f: any = null;
            try { if (page.commonObjs.has(fn)) f = page.commonObjs.get(fn); } catch { /* not loaded */ }
            const nm = `${f?.name ?? ""} ${styles[fn]?.fontFamily ?? ""}`;
            const font = f?.isMonospace || /courier|mono|consol/i.test(nm) ? "mono"
              : f?.isSerifFont || (/times|serif|georgia|garamond|cambria|minion|palatino|book/i.test(nm) && !/sans/i.test(nm)) ? "serif" : "sans";
            return { font, bold: !!(f?.bold || f?.black) || /bold|black|heavy|semibold|demi/i.test(String(f?.name ?? "")) };
          };
          // the runs of text, put together into lines (the way they read)
          const lines: FeLine[] = [];
          for (const it of tc.items as any[]) {
            if (typeof it?.str !== "string" || !it.str.trim() || !Array.isArray(it.transform)) continue;
            const [a, b, c2, d2, e, f] = it.transform as number[];
            if (Math.abs(b) > 0.01 || Math.abs(c2) > 0.01 || a <= 0) continue;   // turned text stays as it is
            const size = Math.abs(d2) || Math.hypot(c2, d2) || 10;
            const lk = look(it.fontName);
            const prev = lines[lines.length - 1];
            const gap = prev ? e - (prev.x + prev.w) : 0;
            if (prev && Math.abs(prev.y - f) < 0.6 && Math.abs(prev.size - size) < 0.3 && prev.font === lk.font && prev.bold === lk.bold && gap > -prev.size * 0.3 && gap < prev.size * 0.9) {
              prev.str += (gap > prev.size * 0.12 && !/\s$/.test(prev.str) && !/^\s/.test(it.str) ? " " : "") + it.str;
              prev.w = e + (Number(it.width) || 0) - prev.x;
            } else lines.push({ str: it.str, x: e, y: f, w: Number(it.width) || 0, size, ...lk });
          }
          lines.forEach((l) => { l.str = l.str.replace(/\s+$/, ""); l.size = Math.round(l.size * 100) / 100; });
          let widgets: FePage["widgets"] = [];
          try {
            widgets = ((await page.getAnnotations()) as any[]).filter((x) => x?.subtype === "Widget" && x.fieldType === "Tx" && x.fieldName && Array.isArray(x.rect)).map((x) => ({ name: String(x.fieldName), r: x.rect as number[] }));
          } catch { /* no form */ }
          out.push({ w: vp.width, h: vp.height, scale, url, lines, widgets, vp, cv, dpr });
          if (!dead) setPages([...out]);   // each page shows as soon as it's ready
        }
        try { await doc.destroy(); } catch { /* ignore */ }
      } catch {
        if (!dead) setErr("This PDF couldn't be read here.");
      }
      if (!dead) setLoading(false);
    })();
    return () => { dead = true; urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = []; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // lines changed before they got their own background: give them one now (saved with the next Save)
  useEffect(() => {
    if (loading || !pages.length) return;
    // and lines whose background was made before CS_PATCH_V (pdf.js 4 drew some gradients pink): the same place again, the colour kept
    setEdits((xs) => (xs.some((x) => x.orig != null && pages[x.page] && (!x.patch || csStalePatch(x.patch)))
      ? xs.map((x) => {
        if (x.orig == null || !pages[x.page]) return x;
        if (!x.patch) return { ...x, ...(patchFor(pages[x.page], x.x, x.y, x.w, x.size) ?? {}) };
        if (!csStalePatch(x.patch)) return x;
        const got = patchAt(pages[x.page], x.patch);
        return got ? { ...x, patch: got } : x;
      })
      : xs));
  }, [loading]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = name !== att.name || (isPdf
    ? JSON.stringify(edits) !== JSON.stringify(att.edits ?? []) || JSON.stringify(fields) !== JSON.stringify(att.fields ?? {})
    : touched || code !== orig);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !editing && !dirty) onClose(); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [editing, dirty, onClose]);
  useEffect(() => { if (!hint) return; const h = window.setTimeout(() => setHint(null), 4200); return () => window.clearTimeout(h); }, [hint]);

  /* ---- a web page: edited as it looks (fields as cards), or its code ---- */
  const onFrame = () => {
    const doc = frameRef.current?.contentDocument;
    if (!doc?.body) return;
    doc.designMode = "on";
    const st = doc.createElement("style"); st.id = "__csfe"; st.textContent = FE_STYLE; (doc.head ?? doc.documentElement).appendChild(st);
    const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const hits: Text[] = [];
    while (walk.nextNode()) { const n = walk.currentNode as Text; if (FE_HAS.test(n.data) && !n.parentElement?.closest("script,style,title,textarea")) hits.push(n); }
    for (const n of hits) {
      const frag = doc.createDocumentFragment();
      let last = 0;
      for (const m of n.data.matchAll(FE_TAG)) {
        const k = m[1].toLowerCase();
        frag.append(n.data.slice(last, m.index));
        frag.append(FIELD_CHIP[k] ? feChip(doc, k) : m[0]);
        last = (m.index ?? 0) + m[0].length;
      }
      frag.append(n.data.slice(last));
      n.replaceWith(frag);
    }
    doc.addEventListener("input", () => setTouched(true));
    doc.addEventListener("click", (e) => { if ((e.target as Element)?.closest?.("a")) e.preventDefault(); }, true);
  };
  /** the page as it is now, back to HTML (cards back to {{fields}}) */
  const pageHtml = (): string => {
    const doc = frameRef.current?.contentDocument;
    if (!doc?.body) return code;
    const root = doc.documentElement.cloneNode(true) as HTMLElement;
    root.querySelector("#__csfe")?.remove();
    root.querySelectorAll("span[data-csf]").forEach((x) => x.replaceWith(doc.createTextNode(`{{${x.getAttribute("data-csf")}}}`)));
    const clean = (h: string) => h.replace(/​/g, "");
    if (!/<html[\s>]/i.test(orig) && !/<body[\s>]/i.test(orig)) {
      // a piece of a page stays a piece
      return clean(`${root.querySelector("head")?.innerHTML ?? ""}${root.querySelector("body")?.innerHTML ?? ""}`);
    }
    const dt = /^\s*(<!doctype[^>]*>)/i.exec(orig)?.[1];
    return clean(`${dt ? `${dt}\n` : ""}${root.outerHTML}`);
  };
  const goMode = (m: "page" | "code") => { if (m === mode) return; if (mode === "page") setCode(pageHtml()); setMode(m); };
  const goClient = (on: boolean) => {
    if (on && !isPdf && mode === "page" && !asClient) setCode(pageHtml());
    if (on && editing) inRef.current?.blur();
    setAdding(false); setAsClient(on);
  };

  /* ---- a PDF: its lines written again, new text, its form fields ---- */
  const at = (pg: FePage, x: number, y: number) => pg.vp.convertToViewportPoint(x, y) as [number, number];
  /** the line's own background with its text taken out, and the colour it's written in (from the page as drawn) */
  const patchFor = (pg: FePage, x: number, y: number, w: number, size: number): { patch: CsPatch; color: CsRgb } | null => {
    const b = csLineBox(x, y, w, size);
    const [ax, ay] = at(pg, b.x, b.y + b.h); const [bx, by] = at(pg, b.x + b.w, b.y);
    const got = csPatchOf(pg.cv, { x: Math.min(ax, bx) * pg.dpr, y: Math.min(ay, by) * pg.dpr, w: Math.abs(bx - ax) * pg.dpr, h: Math.abs(by - ay) * pg.dpr });
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return got ? { patch: { x: r2(b.x), y: r2(b.y), w: r2(b.w), h: r2(b.h), img: got.img, pv: CS_PATCH_V }, color: got.color.map((v) => Math.round(v * 1000) / 1000) as CsRgb } : null;
  };
  /** a patch made again where it is (its box in points) */
  const patchAt = (pg: FePage, b: CsPatch): CsPatch | null => {
    const [ax, ay] = at(pg, b.x, b.y + b.h); const [bx, by] = at(pg, b.x + b.w, b.y);
    const got = csPatchOf(pg.cv, { x: Math.min(ax, bx) * pg.dpr, y: Math.min(ay, by) * pg.dpr, w: Math.abs(bx - ax) * pg.dpr, h: Math.abs(by - ay) * pg.dpr });
    return got ? { ...b, img: got.img, pv: CS_PATCH_V } : null;
  };
  /** where a patch goes on the page, in pixels */
  const boxOf = (pg: FePage, b: { x: number; y: number; w: number; h: number }) => {
    const [ax, ay] = at(pg, b.x, b.y + b.h); const [bx, by] = at(pg, b.x + b.w, b.y);
    return { left: Math.min(ax, bx), top: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
  };
  /** patches for the lines with {{fields}} written in them, as a client gets them (made once) */
  const spotPatch = useRef(new Map<string, { patch: CsPatch; color: CsRgb } | null>());
  const lineEdit = (pi: number, l: FeLine) => edits.find((e) => e.orig != null && e.page === pi && Math.abs(e.y - l.y) < 0.6 && Math.abs(e.x - l.x) < 0.6);
  const editLine = (pi: number, l: FeLine) => {
    if (asClient) return;
    const ex = lineEdit(pi, l);
    if (ex) { setEditing(ex.id); return; }
    const id = feId();
    const pp = patchFor(pages[pi], l.x, l.y, l.w, l.size);
    setEdits((xs) => [...xs, { id, page: pi, x: l.x, y: l.y, w: l.w, size: l.size, text: l.str, orig: l.str, font: l.font, bold: l.bold, ...(pp ?? {}) }]);
    setEditing(id);
  };
  const addAt = (e: React.MouseEvent<HTMLDivElement>, pi: number) => {
    if (!adding || asClient) return;
    e.preventDefault();
    const pg = pages[pi]; const r = e.currentTarget.getBoundingClientRect();
    const size = 11, fs = size * pg.scale;
    const [x, y] = pg.vp.convertToPdfPoint(e.clientX - r.left, e.clientY - r.top + fs * (FE_BASE.sans - 0.62)) as [number, number];
    // new text reads on what's under it: light on a dark background, dark on a light one
    let color: CsRgb = [0.08, 0.1, 0.09];
    try {
      const d = pg.cv.getContext("2d")!.getImageData(Math.round((e.clientX - r.left) * pg.dpr), Math.round((e.clientY - r.top) * pg.dpr), 1, 1).data;
      if (d[0] * 0.3 + d[1] * 0.59 + d[2] * 0.11 < 128) color = [1, 1, 1];
    } catch { /* keep dark */ }
    const id = feId();
    setEdits((xs) => [...xs, { id, page: pi, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, w: 0, size, text: "", orig: null, font: "sans", bold: false, color }]);
    setEditing(id); setAdding(false);
  };
  const readIn = (el: HTMLElement) => el.innerText.replace(/​/g, "").replace(/\n+$/, "");
  const startIn = (e: CsEdit) => (el: HTMLDivElement | null) => {
    if (!el || inRef.current === el) return;
    inRef.current = el; el.innerText = e.text;
    el.focus();
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(r);
  };
  const setEdit = (id: string, p: Partial<CsEdit>) => setEdits((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
  /** done with a text: a line left as it was is no change, empty new text is no text */
  const endEdit = (id: string) => {
    setEditing((cur) => (cur === id ? null : cur));
    setEdits((xs) => xs.filter((x) => x.id !== id || (x.orig != null ? x.text !== x.orig : x.text.trim() !== "")));
  };
  const drag = (e: CsEdit, pg: FePage) => (ev: RPointerEvent) => {
    ev.preventDefault(); ev.stopPropagation();
    const sx = ev.clientX, sy = ev.clientY, x0 = e.x, y0 = e.y;
    const mv = (m: PointerEvent) => setEdit(e.id, { x: Math.round((x0 + (m.clientX - sx) / pg.scale) * 10) / 10, y: Math.round((y0 - (m.clientY - sy) / pg.scale) * 10) / 10 });
    const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  };
  const cur = edits.find((x) => x.id === editing) ?? null;

  /** a field where the cursor is: in the PDF text being written, the page, or the code */
  const put = (k: string) => {
    if (asClient) { setHint(`Back to “Fields” to change the file.`); return; }
    const tag = `{{${k}}}`;
    if (isPdf) {
      if (editing && inRef.current && document.activeElement === inRef.current) { document.execCommand("insertText", false, tag); return; }
      setHint("Click a line of text in the PDF (or Add text), then pick the field.");
      return;
    }
    if (mode === "code") {
      const ta = codeRef.current; if (!ta) return;
      const s0 = ta.selectionStart ?? code.length, s1 = ta.selectionEnd ?? s0;
      setCode(code.slice(0, s0) + tag + code.slice(s1)); setTouched(true);
      requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(s0 + tag.length, s0 + tag.length); });
      return;
    }
    const doc = frameRef.current?.contentDocument; const sel = doc?.getSelection();
    if (!doc?.body || !sel || !sel.rangeCount || !doc.body.contains(sel.getRangeAt(0).startContainer)) { setHint("Click in the page where it goes, then pick the field."); return; }
    const r = sel.getRangeAt(0); r.deleteContents();
    const chip = feChip(doc, k); const after = doc.createTextNode("​");
    r.insertNode(after); r.insertNode(chip);
    const c2 = doc.createRange(); c2.setStartAfter(after); c2.collapse(true);
    sel.removeAllRanges(); sel.addRange(c2);
    frameRef.current?.contentWindow?.focus(); setTouched(true);
  };

  const save = async () => {
    if (editing) inRef.current?.blur();
    setBusy(true); setErr(null);
    let r: string | null;
    if (isPdf) {
      const ed = edits.filter((x) => (x.orig != null ? x.text !== x.orig : x.text.trim() !== ""));
      const tags = [...new Set([
        ...Object.values(fields).filter(Boolean),
        ...(att.spots ?? []).filter((x) => !csUnderEdit(x, ed)).map((x) => x.key),
        ...ed.flatMap((x) => [...x.text.matchAll(FE_TAG)].map((m) => m[1].toLowerCase())),
      ])];
      r = await onSave({ name: name.trim() || att.name, edits: ed, fields, tags });
    } else {
      const content = !asClient && mode === "page" ? pageHtml() : code;
      r = await onSave({ name: name.trim() || att.name }, content !== orig ? new Blob([content], { type: att.type || (isHtml ? "text/html" : "text/plain") }) : undefined);
    }
    setBusy(false);
    if (r) setErr(r); else onClose();
  };
  const stop = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "none"; };
  const changes = edits.filter((x) => (x.orig != null ? x.text !== x.orig : x.text.trim() !== "")).length;

  return createPortal(
    <div className="csx-modal-bg cs4-ed-bg cs4-fe-bg" onDragEnter={stop} onDragOver={stop} onDrop={stop}>
      <div className="cs4-ed cs4-fe" role="dialog" aria-modal="true" aria-label={`Edit ${att.name}`}>
        <header className="cs4-ed-h">
          <span className="csx-modal-ico"><CsIco n={isPdf ? "page" : isHtml ? "code" : "text"} s={18} /></span>
          <div className="cs4-ed-ht"><span className="csx-eyebrow">Attachment · {isPdf ? "PDF" : isHtml ? "web page" : "text"}</span>
            <input className="cs4-ed-name" value={name} onChange={(e) => setName(e.target.value)} aria-label="File name" title="The file's name — it can hold fields too, like {{client}}" /></div>
          <button type="button" className="csx-x" onClick={onClose} aria-label="Close"><CsIco n="x" /></button>
        </header>
        <div className="cs4-fe-bar">
          {isPdf ? (
            <div className="cs4-seg is-light is-sm" role="group" aria-label="Tool">
              <button type="button" className={!adding && !asClient ? "is-on" : ""} disabled={asClient} onClick={() => setAdding(false)} title="Click a line of text to write it again"><CsIco n="edit" s={13} />Change text</button>
              <button type="button" className={adding && !asClient ? "is-on" : ""} disabled={asClient} onClick={() => setAdding((x) => !x)} title="Click anywhere on a page to put new text there"><CsIco n="plus" s={13} />Add text</button>
            </div>
          ) : isHtml ? (
            <div className="cs4-seg is-light is-sm" role="tablist" aria-label="Page or code">
              <button type="button" role="tab" aria-selected={mode === "page"} className={mode === "page" && !asClient ? "is-on" : ""} disabled={asClient} onClick={() => goMode("page")}><CsIco n="page" s={13} />Page</button>
              <button type="button" role="tab" aria-selected={mode === "code"} className={mode === "code" && !asClient ? "is-on" : ""} disabled={asClient} onClick={() => goMode("code")}><CsIco n="code" s={13} />Code</button>
            </div>
          ) : <span className="cs4-fe-kind"><CsIco n="text" s={13} />Plain text</span>}
          {isPdf && cur && !asClient && (
            <div className="cs4-fe-fmt" onMouseDown={(e) => e.preventDefault()}>
              <button type="button" onClick={() => setEdit(cur.id, { size: Math.max(5, Math.round((cur.size - 1) * 2) / 2) })} aria-label="Smaller">−</button>
              <b title="Text size">{cur.size}</b>
              <button type="button" onClick={() => setEdit(cur.id, { size: Math.min(72, Math.round((cur.size + 1) * 2) / 2) })} aria-label="Bigger">+</button>
              <button type="button" className={cur.bold ? "is-on" : ""} onClick={() => setEdit(cur.id, { bold: !cur.bold })} aria-label="Bold" title="Bold"><CsIco n="bold" s={12} /></button>
              <label className="cs4-fe-col" title="Text colour"><input type="color" value={feHex(cur.color)} onChange={(e) => setEdit(cur.id, { color: feRgb(e.target.value) })} aria-label="Text colour" /><i style={{ background: feCss(cur.color) }} /></label>
              <Select size="sm" className="cs4-fe-font" value={cur.font ?? "sans"} onChange={(v) => setEdit(cur.id, { font: v as CsEdit["font"] })} aria-label="Font"
                options={[{ value: "sans", label: "Helvetica" }, { value: "serif", label: "Times" }, { value: "mono", label: "Courier" }]} />
            </div>
          )}
          <span className="csx-sp" />
          {isPdf && changes > 0 && !asClient && <button type="button" className="csx-ghost is-sm" onClick={() => { setEditing(null); setEdits([]); }} title="Put every text back as it was"><CsIco n="undo" s={12} />Undo {changes} change{changes === 1 ? "" : "s"}</button>}
          <div className="cs4-seg is-light is-sm" role="tablist" aria-label="Fields or filled in">
            <button type="button" role="tab" aria-selected={!asClient} className={!asClient ? "is-on" : ""} onClick={() => goClient(false)}><CsIco n="edit" s={13} />Fields</button>
            <button type="button" role="tab" aria-selected={asClient} className={asClient ? "is-on" : ""} onClick={() => goClient(true)} title={`Filled in as ${who} gets it`}><CsIco n="eye" s={13} /><span className="cs4-fe-who">As {who} gets it</span></button>
          </div>
        </div>
        <div className="cs4-fe-b">
          <div ref={scrollRef} className={`cs4-fe-main ${isPdf ? "is-pdf" : ""} ${adding ? "is-adding" : ""}`}>
            {loading && !pages.length && <div className="cs4-fe-load"><span className="cs4-spin" />Opening {att.name}…</div>}
            {isPdf ? (
              <div className="cs4-fe-pages">
                {pages.map((pg, pi) => (
                  <div key={pi} className="cs4-fe-page" style={{ width: pg.w, height: pg.h }} onMouseDown={(e) => addAt(e, pi)}>
                    <img src={pg.url} alt={`Page ${pi + 1}`} draggable={false} />
                    {pg.lines.map((l, li) => {
                      if (lineEdit(pi, l)) return null;
                      const [vx, vy] = at(pg, l.x, l.y); const fs = l.size * pg.scale;
                      const has = FE_HAS.test(l.str);
                      return (
                        <button key={li} type="button" className={`cs4-fe-ln ${has ? "has-f" : ""} ${asClient && has ? "is-fill" : ""}`} disabled={asClient && !has}
                          style={{ left: vx - 2, top: vy - fs * 0.92, width: Math.max(6, l.w * pg.scale) + 4, height: fs * 1.2 }}
                          onMouseDown={(e) => { if (!adding) e.stopPropagation(); }} onClick={() => { if (!adding) editLine(pi, l); }} title={asClient ? undefined : "Change this text"}>
                          {asClient && has && (() => {
                            const key = `${pi}|${li}`;
                            if (!spotPatch.current.has(key)) spotPatch.current.set(key, patchFor(pg, l.x, l.y, l.w, l.size));
                            const sp = spotPatch.current.get(key);
                            const bx = sp ? boxOf(pg, sp.patch) : null;
                            return (<>
                              {sp && bx && <img className="cs4-fe-patch" src={sp.patch.img} alt="" style={{ left: bx.left - (vx - 2), top: bx.top - (vy - fs * 0.92), width: bx.width, height: bx.height }} />}
                              <span className={sp ? "is-on-bg" : ""} style={{ fontSize: fs, fontFamily: FE_FONT[l.font], fontWeight: l.bold ? 700 : 400, top: fs * (0.92 - FE_BASE[l.font]), color: sp ? feCss(sp.color) : undefined }}>{fillCsTags(l.str, vars, false)}</span>
                            </>);
                          })()}
                        </button>
                      );
                    })}
                    {pg.widgets.map((wd, wi) => {
                      const [x1, y1] = at(pg, wd.r[0], wd.r[3]); const [x2, y2] = at(pg, wd.r[2], wd.r[1]);
                      const k = fields[wd.name] ?? "";
                      const h = Math.abs(y2 - y1);
                      return (
                        <label key={`w${wi}`} className={`cs4-fe-wd ${k ? "is-set" : ""} ${asClient ? "is-client" : ""}`} style={{ left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: h, fontSize: Math.max(9, Math.min(13, h * 0.62)) }} title={`Form field “${wd.name}”`} onMouseDown={(e) => e.stopPropagation()}>
                          {asClient ? <span>{k ? vars[k] : ""}</span> : (
                            <Select size="sm" className="cs4-fe-wdsel" value={k} onChange={(v) => setFields((f) => ({ ...f, [wd.name]: v }))} aria-label={`Form field ${wd.name}`}
                              options={[{ value: "", label: `${wd.name} · as it is` }, ...Object.entries(FIELD_CHIP).map(([kk, lb]) => ({ value: kk, label: lb }))]} />
                          )}
                        </label>
                      );
                    })}
                    {edits.filter((x) => x.page === pi).map((x) => {
                      const [vx, vy] = at(pg, x.x, x.y); const fs = x.size * pg.scale; const f = x.font ?? "sans";
                      const on = editing === x.id;
                      const bx = x.orig != null && x.patch ? boxOf(pg, x.patch) : null;
                      return (
                        <Fragment key={x.id}>
                        {bx && <img className="cs4-fe-patch" src={x.patch!.img} alt="" style={bx} />}
                        <div className={`cs4-fe-ed ${x.orig != null ? (bx ? "is-over is-bg" : "is-over") : "is-new"} ${on ? "is-on" : ""} ${asClient ? "is-client" : ""}`}
                          style={{ left: vx, top: vy - fs * FE_BASE[f], fontSize: fs, fontFamily: FE_FONT[f], fontWeight: x.bold ? 700 : 400, color: feCss(x.color), minWidth: x.orig != null ? x.w * pg.scale : undefined }}
                          onMouseDown={(e) => e.stopPropagation()}>
                          {on && !asClient ? (
                            <div key="in" className="cs4-fe-in" contentEditable suppressContentEditableWarning ref={startIn(x)} role="textbox" aria-label="Text" aria-multiline="true"
                              onInput={(e) => setEdit(x.id, { text: readIn(e.currentTarget) })}
                              onBlur={() => endEdit(x.id)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") { e.preventDefault(); document.execCommand("insertLineBreak"); }
                                else if (e.key === "Escape") { e.preventDefault(); e.currentTarget.blur(); }
                              }}
                              onPaste={(e) => { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain")); }} />
                          ) : (
                            <div key="tx" className="cs4-fe-tx" onClick={() => { if (!asClient) setEditing(x.id); }}><FeText text={x.text} vars={asClient ? vars : null} /></div>
                          )}
                          {!asClient && (
                            <span className="cs4-fe-tools" onMouseDown={(e) => e.preventDefault()}>
                              {x.orig == null && <button type="button" className="is-grip" onPointerDown={drag(x, pg)} title="Drag to move" aria-label="Move"><CsIco n="move" s={11} /></button>}
                              <button type="button" onClick={() => { setEditing(null); setEdits((xs) => xs.filter((y) => y.id !== x.id)); }} title={x.orig != null ? "Put the text back as it was" : "Remove this text"} aria-label={x.orig != null ? "Undo" : "Remove"}><CsIco n={x.orig != null ? "undo" : "x"} s={11} /></button>
                            </span>
                          )}
                        </div>
                        </Fragment>
                      );
                    })}
                  </div>
                ))}
                {!loading && pages.length > 0 && <p className="cs4-fe-foot">{pages.length} page{pages.length === 1 ? "" : "s"}{pages.length === 30 ? " (the first 30)" : ""}</p>}
              </div>
            ) : !loading && (asClient ? (
              isHtml ? <iframe className="cs4-fe-frame" title={`${att.name} for ${who}`} sandbox="" srcDoc={fillCsTags(code, vars, true)} />
                : <pre className="cs4-fe-pre">{fillCsTags(code, vars, false)}</pre>
            ) : mode === "page" ? (
              <iframe ref={frameRef} className="cs4-fe-frame is-edit" title={att.name} sandbox="allow-same-origin" srcDoc={code} onLoad={onFrame} />
            ) : (
              <textarea ref={codeRef} className="cs4-fe-code" value={code} spellCheck={false} onChange={(e) => { setCode(e.target.value); setTouched(true); }} aria-label="The file's code" />
            ))}
          </div>
          <aside className="cs4-bp-side cs4-fe-side">
            <section className="cs4-bp-sec">
              <h4>Insert a field</h4>
              <p className="cs4-bp-hint">{isPdf ? "Click a line of text in the PDF (or Add text), put the cursor where it goes, then pick one." : mode === "page" ? "Click in the page where it goes, then pick one." : "Put the cursor where it goes, then pick one."} Each client gets the file filled in with their own details.</p>
              {FIELD_GROUPS.map((g) => (
                <div key={g.label} className="cs4-bp-grp">
                  <b>{g.label}</b>
                  <div className="cs4-bp-flds">
                    {g.keys.map((k) => (
                      <button key={k} type="button" className="cs4-bp-fld" onMouseDown={(e) => e.preventDefault()} onClick={() => put(k)} title={`Insert “${FIELD_CHIP[k]}” — e.g. ${vars[k] || "—"}`}>
                        <CsIco n="plus" s={11} />{FIELD_CHIP[k]}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </section>
            {isPdf && (
              <section className="cs4-bp-sec">
                <h4>How it works</h4>
                <ul className="cs4-fe-tips">
                  <li><b>Change text</b> — click any line to write it again; the original goes under a white patch.</li>
                  <li><b>Add text</b> — click anywhere on a page, then drag it by its handle.</li>
                  {pages.some((pg) => pg.widgets.length > 0) && <li><b>Form fields</b> — the boxes drawn over the PDF's fields: pick what fills each one.</li>}
                  <li>The file itself isn't touched: the changes are made, filled in, for each client as it goes out.</li>
                </ul>
              </section>
            )}
          </aside>
        </div>
        {(err || hint) && <p className={`${err ? "csx-err" : "cs4-fe-hint"} cs4-ed-err`}>{err ?? hint}</p>}
        <footer className="csx-modal-f">
          <span className="cs4-fe-note">{isPdf ? "Changed text is written in Helvetica, Times or Courier." : dirty ? "Not saved yet" : "No changes"}</span>
          <span className="csx-sp" />
          <button type="button" className="csx-ghost" onClick={onClose}>{dirty ? "Discard" : "Close"}</button>
          <button type="button" className="csx-primary" disabled={busy || !dirty || loading} onClick={save}>{busy ? "Saving…" : "Save changes"}</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/* the follow-up sequence editor's step-by-step guide: each step lights up the part it explains */
type SeqTourStep = { at: string; title: string; lead?: string; place?: "right" | "left"; items?: [string, string][]; note?: string; flow?: { kind: string; text: string }[] };
const SEQ_TOUR: SeqTourStep[] = [
  {
    at: "", title: "How a follow-up sequence works",
    lead: "A sequence sends a series of e-mails to a group of clients by itself, from Outlook. Every hour it lets in the clients that match, and sends whatever is due.",
    flow: [
      { kind: "is-node", text: "Client joins" }, { kind: "is-wait", text: "wait" }, { kind: "is-mail", text: "E-mail 1" },
      { kind: "is-wait", text: "wait" }, { kind: "is-mail", text: "E-mail 2" }, { kind: "is-node", text: "Stop or again" },
    ],
    note: "You set four things: who gets it, when each client's clock starts, the e-mails with the days between them, and who sends them to whom.",
  },
  {
    at: "head", title: "Name and the On / Off switch",
    items: [
      ["Name", "Only for you and your team — clients never see it."],
      ["Off", "Nothing is sent and nobody joins. Safe to set up and check first."],
      ["On", "Every hour the matching clients join, and the e-mails that are due go out."],
      ["The line under the name", "A summary of what the sequence will do, as you change it."],
    ],
  },
  {
    at: "who", title: "1 · Who gets it",
    lead: "This only chooses the clients. Nothing here sets a date or a delay.",
    items: [
      ["Clients that match", "Every client that fits the ticks — now and later. A client joins the day it starts matching, and leaves when it stops."],
      ["Priority", "The contact priority set on each account (High, Medium, Low). Here it's just a filter. Its rhythm in days is for the “Needs contact” reminders on the Accounts tab — not for this sequence."],
      ["Type · Health", "The client's project type, and the account's health (Healthy, Watch, At risk)."],
      ["How ticks combine", "Nothing ticked in a row means any. Ticks in different rows must all hold: High priority and At risk = high-priority clients at risk."],
      ["Only the clients I pick", "A fixed list instead of filters."],
      ["Never to", "Clients that are always left out."],
    ],
  },
  {
    at: "start", title: "2 · When it starts",
    lead: "Each client has its own clock. This is the day it starts — day 0.",
    items: [
      ["Right away", "Day 0 is the day the client joins: the day you switch the sequence on, or the day the client starts matching later."],
      ["Before each renewal", "Day 0 is a number of days before the client's next renewal date. Clients without a renewal date never start."],
      ["Only once a client has gone quiet", "Optional, on top of either one: a client only starts when its last contact is at least that many days old — day 0 is that day. Any contact counts, logged by hand or read from Outlook."],
      ["Stop as soon as someone is in touch", "With the quiet rule: if anyone calls, meets or e-mails the client (or they write to you) during the round, the rest of its e-mails aren't sent. The sequence's own e-mails don't count."],
    ],
    note: "Example: quiet after 80 days, then e-mail 1 waits 0 and e-mail 2 waits 14 — a client last contacted 80 days ago gets e-mail 1 that day and e-mail 2 two weeks later, unless someone gets in touch first.",
  },
  {
    at: "mails", title: "3 · The e-mails",
    lead: "Each e-mail waits its days after the one before it. The waits add up — each card shows the day it goes out.",
    flow: [
      { kind: "is-node", text: "Day 0" }, { kind: "is-wait", text: "wait 0" }, { kind: "is-mail", text: "E-mail 1 · day 0" },
      { kind: "is-wait", text: "wait 14" }, { kind: "is-mail", text: "E-mail 2 · day 14" }, { kind: "is-wait", text: "wait 30" }, { kind: "is-mail", text: "E-mail 3 · day 44" },
    ],
    items: [
      ["Wait … days", "Days after the previous e-mail (the first one: after day 0). 0 sends it at once."],
      ["The blueprint", "Which e-mail goes out at that step — or + New blueprint to write one."],
      ["↑ ↓ and the bin", "Change the order, or take an e-mail out."],
      ["After the last e-mail", "Stop: the client is done. Start again: back to e-mail 1 after the pause you set, before the next renewal — or, with the quiet rule, the next time the client goes quiet."],
    ],
  },
  {
    at: "send", title: "4 · Sent to and from",
    items: [
      ["To", "Every contact of the client (each gets their own e-mail with their own name), only the main contact, or the billing contact."],
      ["From", "Each client's starred owner's Outlook, or yours. If the owner hasn't connected Outlook with mail, it goes from the sequence's creator."],
      ["Counts as a contact", "The e-mail is logged in the client's history, so it resets the client's “needs contact” clock."],
    ],
  },
  {
    at: "side", title: "Who's in it right now", place: "left",
    items: [
      ["The number", "How many clients match today, and how many people will get e-mails."],
      ["The list", "Each client, the addresses it goes to, and the version of an e-mail it gets when there's more than one."],
      ["In amber", "Clients without an e-mail address — they're skipped until one is added."],
    ],
  },
  {
    at: "save", title: "Saving",
    items: [
      ["Save and switch on", "Saves it and starts it: the first e-mails go out within the hour."],
      ["Save, keep it off", "Saves it without sending anything."],
      ["One client at a time", "In a client's panel you can pause the sequence for it, leave it out, or send it to other addresses."],
    ],
  },
];

/* ---------- the sequence editor: who, when, which e-mails ---------- */
/** Sending a one-time campaign: always confirmed twice — what goes to whom, then "yes, now". */
function CsSendConfirm({ q, clients, people, templates, sender, onCancel, onSend }: {
  q: CsSequence; clients: number; people: number; templates: CsTemplate[]; sender: string; onCancel: () => void; onSend: () => void;
}) {
  const [stage, setStage] = useState<1 | 2>(1);
  const nodes = flowOf(q);
  const mails = flowEmails(nodes);
  const first = templates.find((t) => t.id === mails[0]?.template_id);
  const tasks = (function count(xs: CsFlowNode[]): number { return xs.reduce((n, x) => n + (x.type === "task" ? 1 : 0) + (x.type === "branch" ? Object.values(x.paths ?? {}).reduce((m, p) => m + count(p ?? []), 0) : 0), 0); })(nodes);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onCancel]);
  return createPortal(
    <div className="csx-modal-bg cs4-sc-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className={`cs4-sc is-${stage}`} role="alertdialog" aria-modal="true" aria-label="Send the campaign">
        <span className="cs4-sc-ico"><CsIco n="send" s={20} /></span>
        <h3>{stage === 1 ? `Send “${q.name}”?` : "Last check"}</h3>
        {stage === 1 ? <>
          <dl className="cs4-sc-dl">
            <div><dt>To</dt><dd><b>{people} {people === 1 ? "person" : "people"}</b> at {clients} client{clients === 1 ? "" : "s"}</dd></div>
            <div><dt>From</dt><dd>{sender}</dd></div>
            <div><dt>First e-mail</dt><dd><b>{first?.name ?? "—"}</b>{first?.subject ? <i>Subject: {first.subject}</i> : null}</dd></div>
            {(mails.length > 1 || tasks > 0) && <div><dt>Then</dt><dd>{mails.length > 1 ? `${mails.length - 1} follow-up e-mail${mails.length === 2 ? "" : "s"}` : ""}{mails.length > 1 && tasks ? " and " : ""}{tasks ? `${tasks} task${tasks === 1 ? "" : "s"}` : ""}, by themselves{flowHasBranches(nodes) ? ", by whether each client opens or replies" : ""}</dd></div>}
          </dl>
          <p className="cs4-sc-note">Check the e-mail (send yourself a test from the campaign) and who gets it before you go on.</p>
          <div className="cs4-sc-f">
            <button type="button" className="csx-ghost" onClick={onCancel} autoFocus>Cancel</button>
            <button type="button" className="csx-primary" onClick={() => setStage(2)}>Continue</button>
          </div>
        </> : <>
          <p className="cs4-sc-big">It goes out <b>right now</b> to <b>{people} {people === 1 ? "person" : "people"}</b>, and it can't be taken back.</p>
          <div className="cs4-sc-f">
            <button type="button" className="csx-ghost" onClick={() => setStage(1)}>Back</button>
            <button type="button" className="csx-primary is-danger" onClick={onSend} autoFocus><CsIco n="send" s={13} />Yes, send it now</button>
          </div>
        </>}
      </div>
    </div>,
    document.body,
  );
}

function CsSequenceEditor({ initial, startStep, audiences = [], templates, folders, accounts, runs, log, types, me, people, onClose, onSaved, onAutoSaved, onNewTemplate, onSend, onEditTemplate }: {
  initial: Partial<CsSequence>; startStep?: "who" | "start" | "mails" | "send"; audiences?: CsAudienceRec[]; templates: CsTemplate[]; folders: CsFolder[]; accounts: CsClient[]; runs: CsRun[]; log: CsMailLog[]; types: { id: string; name: string }[];
  me: string | null; people: Employee[];
  onClose: () => void; onSaved: (q: CsSequence) => void; onNewTemplate: () => void;
  /** open a step's e-mail blueprint, over the editor */
  onEditTemplate?: (id: string) => void;
  /** saved by itself while editing (the list keeps up, quietly) */
  onAutoSaved?: (q: CsSequence) => void;
  /** a one-time campaign, saved: send it now */
  onSend: (q: CsSequence) => void;
}) {
  const [q, setQ] = useState<Partial<CsSequence>>({ ...initial, audience: { ...(initial.audience ?? {}) }, steps: [...(initial.steps ?? [])] });
  /** one-time campaign (sent once, when you press Send) or a recurring sequence */
  const camp = q.kind === "campaign";
  const sent = camp && !!q.launched_at;
  const setKind = (k: "sequence" | "campaign") => setQ((x) => ({ ...x, kind: k, ...(k === "campaign" ? { repeat: false, start_mode: "now" as const, audience: { ...(x.audience ?? {}), quiet_days: null } } : {}) }));
  /** its steps as a tree: e-mails, "wait and check" branches, tasks, end (CsFlow.tsx) */
  const [nodes, setNodes] = useState<CsFlowNode[]>(() => { const n = flowOf(initial); return n.length ? n : [{ id: Math.random().toString(36).slice(2, 9), type: "email", template_id: templates[0]?.id ?? "", wait_days: 0 }]; });
  /* the team mailboxes it can go out from (a Microsoft 365 shared mailbox: no password, "Send as" for the sender) */
  const [boxes, setBoxes] = useState<{ address: string; label: string }[]>([]);
  useEffect(() => { loadTeamMailboxes().then(setBoxes).catch(() => setBoxes([])); }, []);
  const [boxOn, setBoxOn] = useState(!!initial.from_address);
  const [testing, setTesting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [who, setWho] = useState<"filters" | "picked">((initial.audience?.clients?.length ?? 0) > 0 ? "picked" : "filters");
  /* one step at a time: who, when (recurring only), what happens, sent to and from */
  type SKey = "who" | "start" | "mails" | "send";
  const stepKeys: SKey[] = camp ? ["who", "mails", "send"] : ["who", "start", "mails", "send"];
  const [stepK, setStepK0] = useState<SKey>(startStep && stepKeys.includes(startStep) ? startStep : initial.id ? "mails" : "who");
  const formRef = useRef<HTMLDivElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const setStepK = (k: SKey) => { setStepK0(k); formRef.current?.scrollTo({ top: 0 }); };
  const stepAt = Math.max(0, stepKeys.indexOf(stepK));
  /* the list on the right: clients or e-mail addresses, searchable; a client's people on hover */
  const [side, setSide] = useState<"clients" | "emails">("clients");
  const [flowView, setFlowView] = useState<"build" | "days">("build");
  /** the header's menu: save, cancel */
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!more) return;
    const off = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest?.(".cs5-more")) setMore(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); setMore(false); } };
    document.addEventListener("mousedown", off); window.addEventListener("keydown", k, true);
    return () => { document.removeEventListener("mousedown", off); window.removeEventListener("keydown", k, true); };
  }, [more]);
  const [find, setFind] = useState("");
  const [peek, setPeek] = useState<{ id: string; top: number; left: number } | null>(null);
  const peekT = useRef<number | null>(null);
  const peekOpen = (id: string, el: HTMLElement) => {
    if (peekT.current) window.clearTimeout(peekT.current);
    const r = el.getBoundingClientRect();
    const edge = el.closest("aside")?.getBoundingClientRect().left ?? r.left;
    setPeek({ id, top: Math.max(12, Math.min(r.top - 14, window.innerHeight - 340)), left: Math.max(12, edge - 308) });
  };
  const peekClose = () => { if (peekT.current) window.clearTimeout(peekT.current); peekT.current = window.setTimeout(() => setPeek(null), 160); };
  /** closing always asks first (Esc, ×, the backdrop, the menu) */
  const [askClose, setAskClose] = useState(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (askClose) { setAskClose(false); return; }
      if (!document.querySelector(".smf-menu, .sel-menu, .sel-pop, .cs4-tour, .cs4-sc, .cs5-peek")) setAskClose(true);
    };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [askClose]);
  const a = q.audience ?? {};
  const setA = (p: Partial<NonNullable<CsSequence["audience"]>>) => setQ((x) => ({ ...x, audience: { ...(x.audience ?? {}), ...p } }));
  const tog = (k: "priorities" | "types" | "health", v: string) => { const cur = a[k] ?? []; setA({ [k]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] }); };
  const offerN = useCsOfferings().offerings.length;
  /** its e-mails, in order (for the summaries) */
  const steps: CsStep[] = flowEmails(nodes).map((n) => ({ id: n.id, template_id: n.template_id ?? "", wait_days: Number(n.wait_days) || 0 }));
  const audTag = (a as any).audience_id ? { audience_id: (a as any).audience_id, audience_name: (a as any).audience_name } : {};
  const full = { ...q, audience: who === "picked" ? { clients: a.clients ?? [], exclude: a.exclude ?? [], exclude_emails: a.exclude_emails ?? [], ...audTag } : { ...a, clients: [] } } as CsSequence;
  /** take a saved audience: it's copied in (changing it here doesn't change the saved one) */
  const takeAud = (id: string) => {
    if (!id) { setQ((x) => { const { audience_id: _i, audience_name: _n, ...rest } = (x.audience ?? {}) as any; return { ...x, audience: rest }; }); return; }
    const r = audiences.find((x) => x.id === id); if (!r) return;
    const x = csAudienceApply(r, accounts);
    setWho(x.who);
    setQ((y) => ({ ...y, audience: { ...x.audience, quiet_days: (y.audience as any)?.quiet_days ?? null }, ...(x.recipients ? { recipients: x.recipients } : {}) }));
  };
  /** everyone it would go to before anything is switched off by hand (the list on the right shows them all) */
  const cand = accounts.filter((c) => csFits({ ...full, audience: { ...full.audience, exclude: [] } } as CsSequence, c));
  const offC = new Set(a.exclude ?? []);
  const offE = new Set((a.exclude_emails ?? []).map((e) => e.toLowerCase()));
  const togClient = (id: string) => setA({ exclude: offC.has(id) ? (a.exclude ?? []).filter((x) => x !== id) : [...(a.exclude ?? []), id] });
  const togEmail = (e: string) => { const k = e.trim().toLowerCase(); setA({ exclude_emails: offE.has(k) ? (a.exclude_emails ?? []).filter((x) => x.toLowerCase() !== k) : [...(a.exclude_emails ?? []), k] }); };
  const fits = accounts.filter((c) => csFits(full, c));
  const people_n = fits.reduce((n, c) => n + csTo(full, c, runs.find((r) => r.sequence_id === q.id && r.client_id === c.id) ?? null).length, 0);
  const fromBox = boxOn ? (q.from_address ?? "").trim() : "";
  /** what's wrong at a step (null: fine) */
  const problem = (k: SKey): string | null => {
    if (k === "who" && who === "picked" && !(a.clients ?? []).length) return "Pick the clients it goes to.";
    if (k === "start" && !camp && q.start_mode === "dates" && !(a.dates ?? []).length) return "Add the dates it goes out on.";
    if (k === "mails") {
      if (!steps.some((s) => s.template_id)) return camp ? "Pick its first e-mail." : "Pick the e-mail of at least one step.";
      if (flowEmails(nodes).some((n) => !n.template_id)) return "Every e-mail step needs its blueprint.";
      if (camp && nodes[0]?.type !== "email") return "A one-time campaign starts with an e-mail.";
    }
    if (k === "send" && boxOn && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromBox)) return "Write the team mailbox's address — e.g. cs.iberia@yourcompany.com.";
    return null;
  };
  /* saved as you go: every change is written a moment later (a draft stays a draft; something already running
     only takes changes that are complete, so a half-made step never goes out) */
  const idRef = useRef<string | undefined>(initial.id);
  const payload = (activate?: boolean) => ({ ...full, id: idRef.current, steps: steps.filter((s) => s.template_id), flow: { nodes }, from_address: fromBox || null,
    active: camp ? !!q.launched_at : activate ?? !!q.active, ...(camp ? { repeat: false, start_mode: "now" as const } : q.start_mode === "dates" ? { repeat: true } : {}) });
  const persist = async (activate?: boolean): Promise<{ row: CsSequence | null; error: string | null }> => {
    const r = await saveCsSequence(payload(activate));
    if (r.row) {
      const row = { ...r.row, audience: r.row.audience ?? {}, steps: r.row.steps ?? [] };
      if (!idRef.current) { idRef.current = row.id; setQ((x) => ({ ...x, id: row.id })); }
      return { row, error: null };
    }
    return { row: null, error: r.error ?? "Not saved." };
  };
  const sig = JSON.stringify({ q: { ...q, id: undefined, updated_at: undefined }, nodes, who, boxOn });
  const savedSig = useRef(sig);
  const [auto, setAuto] = useState<{ state: "idle" | "pending" | "saving" | "saved" | "held" | "error"; at?: Date; why?: string }>({ state: "idle" });
  const autoBusy = useRef<Promise<void> | null>(null);
  const runAuto = async () => {
    if (autoBusy.current) await autoBusy.current;
    const at = sig;
    if (at === savedSig.current) { setAuto((a) => (a.state === "pending" ? { ...a, state: a.at ? "saved" : "idle" } : a)); return; }
    let done!: () => void;
    autoBusy.current = new Promise<void>((r) => { done = r; });
    setAuto((a) => ({ ...a, state: "saving" }));
    const r = await persist();
    if (r.row) { savedSig.current = at; setAuto({ state: "saved", at: new Date() }); onAutoSaved?.(r.row); }
    else setAuto({ state: "error", why: r.error ?? "Not saved." });
    autoBusy.current = null; done();
  };
  const live = camp ? !!q.launched_at : !!q.active;
  useEffect(() => {
    if (sig === savedSig.current) return;
    const bad = live ? stepKeys.map((k) => problem(k)).find(Boolean) : null;
    if (bad) { setAuto({ state: "held", why: bad }); return; }
    setAuto((a) => ({ ...a, state: "pending" }));
    const t = window.setTimeout(() => { void runAuto(); }, 900);
    return () => window.clearTimeout(t);
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  /** close for real: whatever is waiting is saved first */
  const closeNow = async () => {
    if (sig !== savedSig.current && auto.state !== "held") await runAuto();
    onClose();
  };
  const save = async (activate?: boolean, thenSend = false) => {
    if (!q.name?.trim()) { setErr("Give it a name."); nameRef.current?.focus(); return; }
    for (const k of stepKeys) { const m = problem(k); if (m) { setErr(m); setStepK(k); return; } }
    setBusy(true); setErr(null);
    if (autoBusy.current) await autoBusy.current;
    const r = await persist(activate);
    setBusy(false);
    if (r.error || !r.row) { setErr(r.error ?? "Not saved."); return; }
    savedSig.current = sig;
    onSaved(r.row); onClose();
    if (thenSend) onSend(r.row);
  };
  /** a test of its e-mail to your own inbox, from the team mailbox — checks you may send as it */
  const testFrom = async () => {
    const tid = steps.find((st) => st.template_id)?.template_id;
    if (!tid) { setErr("Pick its e-mail first, to test it."); return; }
    setTesting("…"); setErr(null);
    const r = await testCsTemplate(tid, fits[0]?.id ?? null, fromBox || null);
    setTesting(r.error ? null : `Sent to ${r.to}${fromBox ? ` from ${fromBox}` : ""} — check your inbox.`);
    if (r.error) setErr(r.error);
  };
  const inNow = q.id ? runs.filter((r) => r.sequence_id === q.id && r.status === "active").length : 0;
  const clientOpts = accounts.map((c) => ({ value: c.id, label: c.name }));
  const before = q.start_mode === "before_renewal";
  const onDates = q.start_mode === "dates";
  const dates = [...(a.dates ?? [])].sort();
  const yearly = a.dates_yearly !== false;
  const [dateIn, setDateIn] = useState("");
  const addDate = (v: string) => { if (/^\d{4}-\d{2}-\d{2}$/.test(v) && !dates.includes(v)) setA({ dates: [...dates, v].sort() }); setDateIn(""); };
  const dLabel = (v: string, withYear: boolean) => new Date(v + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(withYear ? { year: "numeric" } : {}) });
  /** the next times it goes out (as the database works them out: 07:00 UTC) */
  const nextDates = (() => {
    const now = Date.now(), y0 = new Date().getFullYear(), out: number[] = [];
    for (const d of dates) {
      const [y, m, dd] = d.split("-").map(Number);
      for (const yy of yearly ? [y0, y0 + 1] : [y]) { const t = Date.UTC(yy, m - 1, Math.min(dd, new Date(Date.UTC(yy, m, 0)).getUTCDate()), 7); if (t >= now - 12 * 3600e3) out.push(t); }
    }
    return out.sort((x, y) => x - y).slice(0, 4);
  })();
  // the step-by-step guide: each step lights up the part of the editor it explains
  const [tour, setTour] = useState<number | null>(null);
  useEffect(() => {
    let seen = true;
    try { seen = localStorage.getItem("cs-seq-tour") === "1"; } catch { /* private mode */ }
    if (!seen && initial.kind !== "campaign") { setTour(0); try { localStorage.setItem("cs-seq-tour", "1"); } catch { /* ignore */ } }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const tourStep = tour != null ? SEQ_TOUR[tour] : null;
  const tourOn = (k: string) => (tourStep?.at === k ? "is-tour-on" : "");
  useEffect(() => {
    if (!tourStep?.at) return;
    if ((stepKeys as string[]).includes(tourStep.at)) setStepK0(tourStep.at as SKey);
    const el = document.querySelector<HTMLElement>(`.cs4-ed.is-seq [data-tour="${tourStep.at}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: tourStep.at === "head" || tourStep.at === "save" ? "nearest" : "center" });
  }, [tour]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tour == null) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopImmediatePropagation(); setTour(null); }
      else if (e.key === "ArrowRight") setTour((t) => (t == null ? t : Math.min(SEQ_TOUR.length - 1, t + 1)));
      else if (e.key === "ArrowLeft") setTour((t) => (t == null ? t : Math.max(0, t - 1)));
    };
    window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true);
  }, [tour]);
  const ask = (k: string) => setTour(Math.max(0, SEQ_TOUR.findIndex((x) => x.at === k)));
  const quietN = Math.max(0, Number(a.quiet_days) || 0);
  const setQuiet = (n: number | null) => setA({ quiet_days: n && n > 0 ? n : null });
  const waitingN = quietN ? accounts.filter((c) => csFits(full, c, null, true) && (csQuietLeft(full, c) ?? 0) > 0).length : 0;
  const cnt = flowCount(nodes);
  const flowEnd = flowDays(nodes).end;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const ppl = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
  const fromText = fromBox || (q.sender === "owner" ? "Each client's owner" : !camp && q.created_by && q.created_by !== me ? people.find((p) => p.id === q.created_by)?.name ?? "Its creator" : "You");
  const toText = q.recipients === "all" ? "Every contact" : q.recipients === "billing" ? "Billing contact" : "Main contact";
  const STEP_INFO: Record<SKey, { label: string; sub: string; title: string; lead: string }> = {
    who: { label: "Audience", sub: `${plural(fits.length, "client")} · ${ppl(people_n)}`, title: "Who gets it",
      lead: camp ? "Choose the clients. Everyone who matches when you press Send gets it, once. Switch a client or an address off in the list on the right." : "Which clients are in it. Priority, type and health only choose clients — they don't set any dates." },
    start: { label: "Timing", sub: onDates ? (dates.length ? `On ${plural(dates.length, "date")}${yearly ? " a year" : ""}` : "Pick the dates") : quietN ? `After ${quietN} quiet days` : before ? `${q.start_days ?? 60} days before renewal` : "As each client joins", title: "When it starts",
      lead: "The day each client's clock starts — the waits between steps count from it." },
    mails: { label: "Steps", sub: [plural(cnt.email, "e-mail"), cnt.branch ? plural(cnt.branch, "check") : "", cnt.task ? plural(cnt.task, "task") : "", flowEnd?.hi ? `${flowEnd.lo === flowEnd.hi ? "over" : "up to"} ${plural(flowEnd.hi, "day")}` : ""].filter(Boolean).join(" · "), title: "What happens",
      lead: camp ? "The first e-mail goes out when you press Send. Then follow-ups, and checks that go one way or another by whether the client opened or answered." : "E-mails, and checks that go one way or another by whether the client opened or answered. Each step waits its days after the one before." },
    send: { label: "Delivery", sub: `${toText} · ${fromBox ? fromBox : `from ${fromText.toLowerCase() === "you" ? "you" : fromText}`}`, title: "Sent to and from",
      lead: "Who at each client gets it, and which mailbox sends it." },
  };
  const last = stepAt === stepKeys.length - 1;
  const footNote = camp ? (sent ? "Already sent — you can still change the follow-ups that haven't happened." : "Nothing goes out until you press Send and confirm it twice.") : q.active ? "On: due e-mails go out every hour." : "Off: nothing is sent until you switch it on.";
  const next = () => { const m = problem(stepK); if (m) { setErr(m); return; } setErr(null); setStepK(stepKeys[Math.min(stepKeys.length - 1, stepAt + 1)]); };
  /* the list on the right */
  const needle = find.trim().toLowerCase();
  const runOf = (c: CsClient) => runs.find((r) => r.sequence_id === q.id && r.client_id === c.id) ?? null;
  const nameOf = (c: CsClient, e: string) => capName(c.contacts.find((x) => (x.email ?? "").trim().toLowerCase() === e.trim().toLowerCase())?.name ?? "");
  const rowsC = cand.filter((c) => !needle || c.name.toLowerCase().includes(needle) || csTo(full, c, runOf(c), true).some((e) => e.toLowerCase().includes(needle)));
  const allMails = cand.flatMap((c) => csTo(full, c, runOf(c), true).map((e) => ({ c, e, n: nameOf(c, e) })));
  const rowsE = allMails.filter((x) => !needle || x.e.toLowerCase().includes(needle) || x.n.toLowerCase().includes(needle) || x.c.name.toLowerCase().includes(needle));
  const offCN = cand.filter((c) => offC.has(c.id)).length;
  const offEN = allMails.filter((x) => offE.has(x.e.toLowerCase())).length;
  const peekC = peek ? cand.find((c) => c.id === peek.id) ?? null : null;
  const Sw = ({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) => (
    <button type="button" role="switch" aria-checked={on} aria-label={label} title={on ? "Gets it — click to leave out" : "Left out — click to include"} className={`cs5-sw ${on ? "is-on" : ""}`} onClick={(e) => { e.stopPropagation(); onClick(); }}><i /></button>
  );
  return createPortal(
    <div className="csx-modal-bg cs4-ed-bg" onMouseDown={(e) => { if (e.target === e.currentTarget && tour == null) setAskClose(true); }}>
      <div className={`cs4-ed is-seq cs5 cs6 ${camp ? "is-camp" : ""} ${tourStep?.at ? "is-touring" : ""}`} role="dialog" aria-modal="true" aria-label={camp ? "One-time campaign" : "Follow-up sequence"}>
        <header className={`cs4-ed-h cs4-sq-h cs5-h ${tourOn("head")}`} data-tour="head">
          <span className="cs4-sq-ico"><CsIco n={camp ? "send" : "repeat"} s={16} /></span>
          <div className="cs4-ed-ht">
            <div className="cs5-h-l">
              <input ref={nameRef} className="cs4-ed-name" value={q.name ?? ""} onChange={(e) => setQ((x) => ({ ...x, name: e.target.value }))} placeholder={camp ? "Name it — e.g. New reporting module · all clients" : "Name it — e.g. Keep in touch · high priority"} aria-label={camp ? "Campaign name" : "Sequence name"} autoFocus={!q.id && tour == null} />
              {sent && <span className="cs5-badge"><CsIco n="check" s={11} />Sent {csDate(q.launched_at!)}</span>}
              {auto.state !== "idle" && (
                <span className={`cs5-auto is-${auto.state}`} title={auto.why ?? (auto.at ? `Saved at ${auto.at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "")}>
                  {auto.state === "saving" || auto.state === "pending" ? <><i className="cs5-auto-dot" />Saving…</>
                    : auto.state === "saved" ? <><CsIco n="check" s={11} />Saved {auto.at?.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</>
                    : auto.state === "held" ? <><CsIco n="info" s={11} />Not saved yet — it's live: {auto.why}</>
                    : <><CsIco n="info" s={11} />Not saved: {auto.why}</>}
                </span>
              )}
            </div>
          </div>
          {!sent && (
            <div className="cs5-kind" role="radiogroup" aria-label="One-time or recurring">
              <button type="button" role="radio" aria-checked={camp} className={`cs5-ib ${camp ? "is-on" : ""}`} onClick={() => { setKind("campaign"); if (stepK === "start") setStepK("who"); }} title="One-time: sent once, when you press Send"><CsIco n="send" s={14} /><span>One-time</span></button>
              <button type="button" role="radio" aria-checked={!camp} className={`cs5-ib ${!camp ? "is-on" : ""}`} onClick={() => setKind("sequence")} title="Recurring: e-mails that go out by themselves, again and again"><CsIco n="repeat" s={14} /><span>Recurring</span></button>
            </div>
          )}
          {!camp && <button type="button" className="cs5-ib" onClick={() => setTour(0)} title="How it works"><CsIco n="info" s={15} /><span>How it works</span></button>}
          {!camp && <button type="button" role="switch" aria-checked={!!q.active} className={`csx-switch cs4-sq-switch ${q.active ? "is-on" : ""}`} onClick={() => setQ((x) => ({ ...x, active: !x.active }))}><i />{q.active ? "On" : "Off"}</button>}
          <span className="cs5-h-sep" aria-hidden="true" />
          <div className={`cs5-acts ${tourOn("save")}`} data-tour="save">
            <div className="cs5-more">
              <button type="button" className={`cs5-ib ${more ? "is-on" : ""}`} onClick={() => setMore((m) => !m)} aria-haspopup="menu" aria-expanded={more} title="Save, cancel…"><CsIco n="more" s={16} /></button>
              {more && (
                <div className="cs5-more-menu" role="menu">
                  <p>{footNote}</p>
                  {camp ? <button type="button" role="menuitem" disabled={busy} onClick={() => { setMore(false); void save(); }}><CsIco n="check" s={14} /><span><b>{sent ? "Save changes" : "Save as draft"}</b><i>{sent ? "The follow-ups that haven't happened yet" : "Nothing is sent"}</i></span></button>
                    : <>
                      {!q.active && <button type="button" role="menuitem" disabled={busy} onClick={() => { setMore(false); void save(false); }}><CsIco n="check" s={14} /><span><b>Save, keep it off</b><i>Nothing is sent until you switch it on</i></span></button>}
                      <button type="button" role="menuitem" disabled={busy} onClick={() => { setMore(false); void save(true); }}><CsIco n="bolt" s={14} /><span><b>{q.active ? "Save" : "Save and switch on"}</b><i>Due e-mails go out every hour</i></span></button>
                    </>}
                  <hr />
                  <button type="button" role="menuitem" className="is-danger" onClick={() => { setMore(false); setAskClose(true); }}><CsIco n="x" s={14} /><span><b>Close</b><i>Your changes are saved as you go</i></span></button>
                </div>
              )}
            </div>
          </div>
          <button type="button" className="csx-x cs4-sq-x" onClick={() => setAskClose(true)} aria-label="Close"><CsIco n="x" /></button>
        </header>
        <nav className="cs6-steps" aria-label="Steps">
          {stepKeys.map((k, i) => {
            const bad = !!problem(k) && i < stepAt;
            return (
              <Fragment key={k}>
                {i > 0 && <span className={`cs6-ln ${i <= stepAt ? "is-done" : ""}`} aria-hidden="true" />}
                <button type="button" className={`cs6-st ${k === stepK ? "is-on" : ""} ${i < stepAt ? "is-done" : ""} ${bad ? "is-bad" : ""}`} onClick={() => { setErr(null); setStepK(k); }} aria-current={k === stepK ? "step" : undefined}>
                  <span className="cs6-st-n">{i < stepAt && !bad ? <CsIco n="check" s={12} /> : i + 1}</span>
                  <span className="cs6-st-t"><b>{STEP_INFO[k].label}</b><i title={STEP_INFO[k].sub}>{STEP_INFO[k].sub}</i></span>
                </button>
              </Fragment>
            );
          })}
        </nav>
        <div className="cs4-ed-b cs5-b cs6-b">
          <div className="cs5-main">
            {err && <p className="csx-err cs5-err">{err}</p>}
            <div className="cs5-form" ref={formRef}>
              <div className="cs6-sh">
                <span className="cs6-sh-k">Step {stepAt + 1} of {stepKeys.length}</span>
                <h3>{STEP_INFO[stepK].title}</h3>
                <p>{STEP_INFO[stepK].lead}</p>
                {!camp && <button type="button" className="cs6-sh-q" onClick={() => ask(stepK)}><CsIco n="info" s={13} />Explain this step</button>}
              </div>
              {stepK === "who" && (
                <section className={`cs5-step ${tourOn("who")}`} data-tour="who">
                  {(
                    <div className={`cs5-aud ${(a as any).audience_id ? "is-on" : ""}`}>
                      <span className="cs5-aud-i"><CsIco n="users" s={15} /></span>
                      <span className="cs5-aud-t"><b>{(a as any).audience_id ? `Audience: ${(a as any).audience_name ?? "saved"}` : "Use a saved audience"}</b>
                        <i>{(a as any).audience_id ? "Copied in — change anything below and it's this campaign's own." : audiences.length ? `${audiences.length} saved — made in E-mails › Audiences, or from a campaign's report.` : "None saved yet — make one in E-mails › Audiences, or from a sent campaign's report › Create audience."}</i></span>
                      <span className="cs5-aud-s"><Select size="sm" value={(a as any).audience_id ?? ""} onChange={(v) => takeAud(v)} searchable placeholder="Pick an audience…"
                        disabled={!audiences.length} options={[{ value: "", label: audiences.length ? "None — choose below" : "No saved audiences" }, ...audiences.map((r) => ({ value: r.id, label: `${r.name} · ${r.kind === "people" ? `${r.members.length} people` : "by rule"}` }))]} /></span>
                    </div>
                  )}
                  <div className="cs5-seg2" role="radiogroup" aria-label="How clients are chosen">
                    <button type="button" role="radio" aria-checked={who === "filters"} className={who === "filters" ? "is-on" : ""} onClick={() => setWho("filters")}><span className="cs5-seg2-i"><CsIco n="grid" s={15} /></span><b>Clients that match</b><i>{offerN ? "By priority, type, health and products" : "By priority, type and health"}</i></button>
                    <button type="button" role="radio" aria-checked={who === "picked"} className={who === "picked" ? "is-on" : ""} onClick={() => setWho("picked")}><span className="cs5-seg2-i"><CsIco n="check" s={15} /></span><b>Only the clients I pick</b><i>A hand-made list</i></button>
                  </div>
                  {who === "filters" ? (
                    <div className="cs5-box">
                      <div className="cs4-chiprow"><span>Priority</span>
                        {[...CS_PRIORITIES.map((p) => ({ k: p.key as string, l: p.label, tone: PRI_TONE[p.key] })), { k: "none", l: "No priority", tone: "none" }].map((x) => (
                          <button key={x.k} type="button" className={`cs4-chip is-${x.tone} ${(a.priorities ?? []).includes(x.k) ? "is-on" : ""}`} onClick={() => tog("priorities", x.k)}><i />{x.l}</button>
                        ))}
                      </div>
                      {types.length > 0 && <div className="cs4-chiprow"><span>Type</span>
                        {types.map((t) => <button key={t.id} type="button" className={`cs4-chip ${(a.types ?? []).includes(t.id) ? "is-on" : ""}`} onClick={() => tog("types", t.id)}>{t.name}</button>)}
                      </div>}
                      <div className="cs4-chiprow"><span>Health</span>
                        {HEALTH_KEYS.map((h) => <button key={h.key} type="button" className={`cs4-chip is-h-${h.key} ${(a.health ?? []).includes(h.key) ? "is-on" : ""}`} onClick={() => tog("health", h.key)}><i />{h.label}</button>)}
                      </div>
                      {offerN > 0 && <div className="cs4-chiprow"><span>Products</span>
                        <OfferRuleChips chip="cs4-chip" value={a.offers} onChange={(v) => setA({ offers: v })} />
                      </div>}
                      <p className="cs5-note">{camp ? "Nothing ticked in a row means any." : "Nothing ticked in a row means any. Clients join and leave by themselves as they start or stop matching."}</p>
                    </div>
                  ) : (
                    <div className="cs5-box">
                      <div className="csx-f"><span>Clients</span>
                        <SalesMultiFilter values={a.clients ?? []} onChange={(v) => setA({ clients: v })} options={clientOpts} placeholder="Pick clients…" noun="clients" searchFrom={6} />
                      </div>
                    </div>
                  )}
                  <div className="cs5-box is-quiet">
                    <div className="cs5-box-h"><b>Left out</b><i>Never sent to, even when they match. Switch them off here or in the list on the right.</i></div>
                    <div className="csx-f"><span>Clients</span>
                      <SalesMultiFilter values={a.exclude ?? []} onChange={(v) => setA({ exclude: v })} options={clientOpts} placeholder="Nobody left out" noun="clients" searchFrom={6} />
                    </div>
                    {(a.exclude_emails ?? []).length > 0 && (
                      <div className="cs5-offs"><span>E-mails</span>
                        <div>{(a.exclude_emails ?? []).map((e) => <button key={e} type="button" className="cs5-off" onClick={() => togEmail(e)} title="Include it again">{e}<CsIco n="x" s={11} /></button>)}</div>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {stepK === "start" && !camp && (
                <section className={`cs5-step ${tourOn("start")}`} data-tour="start">
                  <div className="cs4-opts cs4-sq-opts">
                    <button type="button" className={!before && !onDates ? "is-on" : ""} onClick={() => setQ((x) => ({ ...x, start_mode: "now" }))}><span className="cs4-sq-oi"><CsIco n="bolt" s={15} /></span><b>Right away</b><i>The day a client joins the sequence</i></button>
                    <button type="button" className={before ? "is-on" : ""} onClick={() => setQ((x) => ({ ...x, start_mode: "before_renewal" }))}><span className="cs4-sq-oi"><CsIco n="cal" s={15} /></span><b>Before each renewal</b><i>A set number of days before the client's renewal date</i></button>
                    <button type="button" className={onDates ? "is-on" : ""} onClick={() => setQ((x) => ({ ...x, start_mode: "dates" }))}><span className="cs4-sq-oi"><CsIco n="flag" s={15} /></span><b>On set dates</b><i>Days you pick — e.g. 1 January, 6 July, 30 November</i></button>
                  </div>
                  {onDates && (
                    <div className="cs5-dates">
                      <div className="cs5-dates-h">
                        <span className="cs5-dates-add">
                          <input type="date" value={dateIn} onChange={(e) => setDateIn(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addDate(dateIn); }} aria-label="A date" />
                          <button type="button" disabled={!dateIn} onClick={() => addDate(dateIn)}><CsIco n="plus" s={13} />Add date</button>
                        </span>
                        <button type="button" role="switch" aria-checked={yearly} className={`cs5-dates-y ${yearly ? "is-on" : ""}`} onClick={() => setA({ dates_yearly: !yearly })}>
                          <span className={`csx-switch ${yearly ? "is-on" : ""}`} aria-hidden="true"><i /></span><span><b>Every year</b><i>{yearly ? "Same days each year" : "Only these exact days"}</i></span>
                        </button>
                      </div>
                      {dates.length ? (
                        <div className="cs5-dates-l">
                          {dates.map((d) => (
                            <span key={d} className="cs5-date">
                              <span className="cs5-date-c"><b>{new Date(d + "T12:00:00").getDate()}</b><i>{new Date(d + "T12:00:00").toLocaleDateString("en-GB", { month: "short" })}</i></span>
                              <span className="cs5-date-t"><b>{dLabel(d, !yearly)}</b><i>{yearly ? "every year" : new Date(d + "T12:00:00").getTime() < Date.now() - 864e5 ? "already passed" : "once"}</i></span>
                              <button type="button" onClick={() => setA({ dates: dates.filter((x) => x !== d) })} aria-label={`Remove ${dLabel(d, true)}`} title="Remove"><CsIco n="x" s={12} /></button>
                            </span>
                          ))}
                        </div>
                      ) : <p className="cs5-dates-none">No dates yet — pick a day above and press Add date.</p>}
                      <p className="cs4-help">{nextDates.length
                        ? `Next: ${nextDates.map((t) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })).join(" · ")}. On each one, every client it reaches gets it from e-mail 1, from about 08:00.`
                        : dates.length ? "None of these days is still to come — add another, or switch on Every year." : "On each date, every client it reaches gets it from e-mail 1, from about 08:00."}</p>
                    </div>
                  )}
                  {before && (
                    <div className="cs4-inline cs4-sq-inline"><NumInput type="number" min={0} value={q.start_days ?? 60} onChange={(e) => setQ((x) => ({ ...x, start_days: Math.max(0, Number(e.target.value) || 0) }))} aria-label="Days before the renewal" /><span>days before the renewal <em>(signed products' terms, their deals' contracts, else the yearly anniversary)</em></span></div>
                  )}
                  <div className={`cs4-sq-quiet ${quietN ? "is-on" : ""}`}>
                    <button type="button" role="switch" aria-checked={!!quietN} className="cs4-sq-quiet-h" onClick={() => setQuiet(quietN ? null : 60)}>
                      <span className="cs4-sq-oi"><CsIco n="clock" s={15} /></span>
                      <span className="cs4-sq-quiet-t"><b>Only once a client has gone quiet</b><i>Waits until the client's last contact is a number of days old</i></span>
                      <span className={`csx-switch ${quietN ? "is-on" : ""}`} aria-hidden="true"><i /></span>
                    </button>
                    {quietN > 0 && (
                      <div className="cs4-sq-quiet-b">
                        <div className="cs4-inline"><span>Starts when the last contact is</span><NumInput type="number" min={1} value={quietN} onChange={(e) => setQuiet(Math.max(1, Number(e.target.value) || 1))} aria-label="Days without contact" /><span>days old or more</span></div>
                        <label className="csx-check-row"><input type="checkbox" checked={a.quiet_stop !== false} onChange={(e) => setA({ quiet_stop: e.target.checked })} /><span>Stop for that client as soon as someone is in touch — a call, a meeting, an e-mail either way</span></label>
                        <p className="cs4-help">{fits.length} client{fits.length === 1 ? " is" : "s are"} quiet enough now{waitingN ? ` · ${waitingN} more start as they reach ${quietN} days` : ""}. Any contact counts: logged by hand, or read from Outlook.</p>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {stepK === "mails" && (
                <section className={`cs5-step is-flow ${tourOn("mails")}`} data-tour="mails">
                  <div className="cs5-viewtog">
                    <span className="cs5-viewtog-seg" role="tablist" aria-label="View">
                    <button type="button" role="tab" aria-selected={flowView === "build"} className={flowView === "build" ? "is-on" : ""} onClick={() => setFlowView("build")}><CsIco n="edit" s={13} />Build the steps</button>
                    <button type="button" role="tab" aria-selected={flowView === "days"} className={flowView === "days" ? "is-on" : ""} onClick={() => setFlowView("days")}><CsIco n="cal" s={13} />See it day by day</button>
                    </span>
                    <span className="cs5-viewtog-n">{sent ? `Dates from the day it was sent` : `Dates are an example: day 0 = 1 January`}</span>
                  </div>
                  {flowView === "days" ? <CsFlowCalendar nodes={nodes} templates={templates} people={people} campaign={camp} startAt={sent ? new Date(q.launched_at!) : null} /> : <CsFlowEditor nodes={nodes} onChange={setNodes} templates={templates} folders={folders} people={people} campaign={camp} sent={sent}
                    startAt={sent ? new Date(q.launched_at!) : null}
                    startText={camp ? (sent ? `Day 0 · sent ${csDate(q.launched_at!)}` : "Day 0 · when you press Send — the first e-mail goes out to everyone") : quietN ? `Day 0 · the day the client has gone ${quietN} days without contact${before ? ` (from ${q.start_days ?? 60} days before its renewal)` : ""}` : before ? `Day 0 · ${q.start_days ?? 60} days before the client's renewal` : onDates ? `Day 0 · each set date${dates.length ? ` (${dates.map((d) => dLabel(d, !yearly)).join(", ")})` : ""}` : "Day 0 · the day the client joins"}
                    stats={flowStats(log, q.id)} here={flowHere(runs, q.id)} onNewTemplate={onNewTemplate} onEditTemplate={onEditTemplate} />}
                  {!camp && onDates && (
                    <div className="cs5-box cs5-end"><div className="cs5-box-h"><b>At the end</b><i>It waits for the next date{yearly ? "" : " (once the last one has passed, it's done)"}.</i></div></div>
                  )}
                  {!camp && !onDates && (
                    <div className="cs5-box cs5-end">
                      <div className="cs5-box-h"><b>At the end</b><i>When a client has been through every step.</i></div>
                      <div className="cs4-opts is-sm">
                        <button type="button" className={!q.repeat ? "is-on" : ""} onClick={() => setQ((x) => ({ ...x, repeat: false }))}><b>Stop</b><i>{quietN ? "Once per client, for good" : "The client is done"}</i></button>
                        <button type="button" className={q.repeat ? "is-on" : ""} onClick={() => setQ((x) => ({ ...x, repeat: true }))}><b>Start again</b><i>{quietN ? `The next time it goes ${quietN} days without contact` : before ? "Before the next renewal" : "From e-mail 1, after a pause"}</i></button>
                      </div>
                      {q.repeat && !before && !quietN && (
                        <div className="cs4-inline cs4-sq-inline"><span>Start again</span><NumInput type="number" min={1} value={q.start_days ?? 30} onChange={(e) => setQ((x) => ({ ...x, start_days: Math.max(1, Number(e.target.value) || 1) }))} aria-label="Days before starting again" /><span>days after the last e-mail{steps[0]?.wait_days ? ` (then e-mail 1's own ${steps[0].wait_days}-day wait)` : ""}</span></div>
                      )}
                    </div>
                  )}
                  <details className="cs5-how">
                    <summary><CsIco n="eye" s={13} />How opens, clicks and replies are seen</summary>
                    <p>Opens are seen when the e-mail's pictures load, clicks through its links, replies when they arrive in your Outlook or the team mailbox. Some apps hide pictures (an open is missed) and Apple Mail loads them by itself (an open that wasn't) — a reply is the sure sign.</p>
                  </details>
                </section>
              )}

              {stepK === "send" && (
                <section className={`cs5-step ${tourOn("send")}`} data-tour="send">
                  <div className="cs5-box">
                    <div className="cs5-box-h"><b>To</b><i>Who at each client gets it — each person gets their own e-mail, with their own name.</i></div>
                    <div className="cs5-pick">
                      {([["all", "Every contact", "Everyone with an e-mail"], ["main", "Main contact", "One person per client"], ["billing", "Billing contact", "Else the main one"]] as const).map(([k, l, h]) => (
                        <button key={k} type="button" className={q.recipients === k ? "is-on" : ""} onClick={() => setQ((x) => ({ ...x, recipients: k }))}><b>{l}</b><i>{h}</i></button>
                      ))}
                    </div>
                  </div>
                  <div className="cs5-box">
                    <div className="cs5-box-h"><b>From</b><i>The mailbox it goes out from.</i></div>
                    <div className="cs5-pick">
                      <button type="button" className={!boxOn && q.sender === "owner" ? "is-on" : ""} onClick={() => { setBoxOn(false); setQ((x) => ({ ...x, sender: "owner" })); }}><b>Each client's owner</b><i>The starred owner's Outlook</i></button>
                      <button type="button" className={!boxOn && q.sender === "me" ? "is-on" : ""} onClick={() => { setBoxOn(false); setQ((x) => ({ ...x, sender: "me" })); }}><b>{!camp && q.created_by && q.created_by !== me ? people.find((p) => p.id === q.created_by)?.name ?? "Its creator" : "Me"}</b><i>{!camp && q.created_by && q.created_by !== me ? "Its creator's Outlook" : "Your own Outlook"}</i></button>
                      <button type="button" className={boxOn ? "is-on" : ""} onClick={() => { setBoxOn(true); setQ((x) => ({ ...x, sender: "me", from_address: x.from_address || boxes[0]?.address || "" })); }}><b>A team mailbox</b><i>e.g. CS Iberia</i></button>
                    </div>
                    {boxOn && (
                      <div className="cs4-box">
                        <div className="cs4-box-row">
                          <label className="csx-f cs4-box-f"><span>Team mailbox</span>
                            <input type="email" value={q.from_address ?? ""} onChange={(e) => setQ((x) => ({ ...x, from_address: e.target.value }))} placeholder="cs.iberia@yourcompany.com" autoComplete="off" spellCheck={false} />
                            {boxes.length > 0 && <span className="cs5-boxes">{boxes.filter((b) => b.address !== (q.from_address ?? "")).slice(0, 4).map((b) => <button key={b.address} type="button" onClick={() => setQ((x) => ({ ...x, from_address: b.address }))} title={b.label}>{b.address}</button>)}</span>}
                          </label>
                          <button type="button" className="csx-ghost is-sm" disabled={!!testing && testing === "…"} onClick={testFrom} title="Its e-mail, to your own inbox, from this mailbox"><CsIco n="send" s={12} />{testing === "…" ? "Sending…" : "Send me a test"}</button>
                        </div>
                        {testing && testing !== "…" && <p className="cs4-box-ok"><CsIco n="check" s={12} />{testing}</p>}
                        <p className="cs4-help"><b>No password needed.</b> A Microsoft 365 shared mailbox (like CS Iberia) is sent with {camp ? "your" : (q.created_by && q.created_by !== me ? "its creator's" : "your")} own Outlook connection. Your admin gives you <b>Send as</b> on it, and <b>Read and manage</b> so replies to it are seen (Exchange admin center › Mailboxes › the mailbox › Delegation). Then press <i>Send me a test</i>.</p>
                      </div>
                    )}
                    {!boxOn && <p className="cs5-note">A client without an owner (or whose owner hasn't connected Outlook with mail) is sent from {camp ? "you" : "the sequence's creator"}.</p>}
                  </div>
                  <label className="csx-check-row cs4-sq-check"><input type="checkbox" checked={q.log_contact !== false} onChange={(e) => setQ((x) => ({ ...x, log_contact: e.target.checked }))} /><span><b>Each e-mail counts as a contact</b><i>It goes in the client's history and resets its "needs contact" clock.</i></span></label>
                  {camp && !sent && (
                    <div className="cs5-recap">
                      <span className="cs5-recap-i"><CsIco n="send" s={16} /></span>
                      <div><b>Ready when you are</b><i>{ppl(people_n)} at {plural(fits.length, "client")} · {STEP_INFO.mails.sub} · from {fromBox || (fromText === "You" ? "you" : fromText)}</i></div>
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>

          <aside className={`cs4-ed-side cs5-side ${tourOn("side")}`} data-tour="side">
            <div className="cs5-sum">
              <b>{people_n}</b>
              <span><em>{people_n === 1 ? "person" : "people"}</em><i>at {plural(fits.length, "client")}{q.id ? ` · ${inNow} in it now` : ""}</i></span>
            </div>
            <div className="cs5-tabs" role="tablist" aria-label="Show">
              <button type="button" role="tab" aria-selected={side === "clients"} className={side === "clients" ? "is-on" : ""} onClick={() => setSide("clients")}>Clients<em>{cand.length - offCN}</em></button>
              <button type="button" role="tab" aria-selected={side === "emails"} className={side === "emails" ? "is-on" : ""} onClick={() => setSide("emails")}>E-mails<em>{allMails.length - offEN - allMails.filter((x) => offC.has(x.c.id) && !offE.has(x.e.toLowerCase())).length}</em></button>
            </div>
            <label className="cs5-find">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
              <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={side === "clients" ? "Find a client…" : "Find an e-mail…"} aria-label="Find" />
              {find && <button type="button" onClick={() => setFind("")} aria-label="Clear"><CsIco n="x" s={12} /></button>}
            </label>
            {(offCN > 0 || offEN > 0) && (
              <p className="cs5-offline"><span>{[offCN ? plural(offCN, "client") : "", offEN ? plural(offEN, "e-mail") : ""].filter(Boolean).join(" and ")} left out</span>
                <button type="button" onClick={() => setA({ exclude: [], exclude_emails: [] })}>Include all</button></p>
            )}
            {side === "clients" ? (
              <ul className="cs5-list">
                {rowsC.slice(0, 300).map((c) => {
                  const off = offC.has(c.id);
                  const to = csTo(full, c, runOf(c));
                  const all = csTo(full, c, runOf(c), true);
                  const vs = [...new Set(steps.map((st) => csVariantFor(templates.find((tp) => tp.id === st.template_id), c)?.name).filter(Boolean))] as string[];
                  return (
                    <li key={c.id} className={`${off ? "is-off" : ""} ${!all.length ? "is-bad" : ""}`}>
                      <CompanyLogo name={c.name} website={c.website} className="cx-av csx-logo is-xs" />
                      <span className="cs5-li-t"><b title={c.name}>{c.name}</b>
                        {(vs.length > 0 || (before && c.ren)) && <i>{vs.length > 0 && <em className="cs4-ed-ver" title={`Gets: ${vs.join(", ")}`}>{vs.join(" · ")}</em>}{before && c.ren ? `renews ${c.ren.end.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" })}` : ""}</i>}
                      </span>
                      {all.length ? (
                        <button type="button" className={`cs5-n ${to.length < all.length ? "is-part" : ""}`} onMouseEnter={(e) => peekOpen(c.id, e.currentTarget)} onMouseLeave={peekClose} onFocus={(e) => peekOpen(c.id, e.currentTarget)} onBlur={peekClose} aria-label={`${to.length} of ${all.length} people — show them`}>
                          <CsIco n="users" s={12} />{to.length < all.length ? `${to.length}/${all.length}` : all.length}
                        </button>
                      ) : <span className="cs5-n is-none" title="No e-mail on file — it'll be skipped">No e-mail</span>}
                      <Sw on={!off} onClick={() => togClient(c.id)} label={`${c.name}: ${off ? "left out" : "gets it"}`} />
                    </li>
                  );
                })}
                {!rowsC.length && <li className="cs5-empty">{needle ? "No client found." : "No client matches yet."}</li>}
                {rowsC.length > 300 && <li className="cs5-empty">…and {rowsC.length - 300} more — search to find them</li>}
              </ul>
            ) : (
              <ul className="cs5-list is-mails">
                {rowsE.slice(0, 500).map(({ c, e, n }) => {
                  const offc = offC.has(c.id), offm = offE.has(e.toLowerCase());
                  return (
                    <li key={`${c.id}|${e}`} className={offc || offm ? "is-off" : ""}>
                      <span className="cs5-av" aria-hidden="true">{(n || e).trim().charAt(0).toUpperCase()}</span>
                      <span className="cs5-li-t"><b title={e}>{e}</b><i title={`${n ? `${n} · ` : ""}${c.name}`}>{n ? `${n} · ` : ""}{c.name}{offc ? " · client left out" : ""}</i></span>
                      <Sw on={!offm && !offc} onClick={() => (offc ? togClient(c.id) : togEmail(e))} label={`${e}: ${offm || offc ? "left out" : "gets it"}`} />
                    </li>
                  );
                })}
                {!rowsE.length && <li className="cs5-empty">{needle ? "No e-mail found." : "No e-mail addresses yet."}</li>}
                {rowsE.length > 500 && <li className="cs5-empty">…and {rowsE.length - 500} more — search to find them</li>}
              </ul>
            )}
          </aside>
        </div>
        <footer className="cs6-foot">
          <p className="cs6-foot-n"><CsIco n="info" s={13} />{footNote}</p>
          {stepAt > 0 && <button type="button" className="cs6-back" onClick={() => { setErr(null); setStepK(stepKeys[stepAt - 1]); }}><span className="cs5-flip"><CsIco n="arrow" s={14} /></span>Back</button>}
          {!last ? <button type="button" className="cs6-next" onClick={next}>Next: {STEP_INFO[stepKeys[stepAt + 1]].label}<CsIco n="arrow" s={14} /></button>
            : camp ? (!sent ? <button type="button" className="cs6-next is-go" disabled={busy || !fits.length || !people_n} onClick={() => save(undefined, true)}><CsIco n="send" s={14} />{busy ? "Saving…" : `Send now to ${ppl(people_n)}`}</button>
              : <button type="button" className="cs6-next is-go" disabled={busy} onClick={() => save()}><CsIco n="check" s={14} />{busy ? "Saving…" : "Save changes"}</button>)
            : <button type="button" className="cs6-next is-go" disabled={busy} onClick={() => save(true)}><CsIco n="check" s={14} />{busy ? "Saving…" : q.active ? "Save" : "Save and switch on"}</button>}
        </footer>
        {peek && peekC && createPortal(
          <div className="cs5-peek" style={{ top: peek.top, left: peek.left }} onMouseEnter={() => { if (peekT.current) window.clearTimeout(peekT.current); }} onMouseLeave={peekClose} role="dialog" aria-label={`${peekC.name}: who gets it`}>
            <div className="cs5-peek-h"><CompanyLogo name={peekC.name} website={peekC.website} className="cx-av csx-logo is-xs" /><span><b>{peekC.name}</b><i>{(() => { const t = csTo(full, peekC, runOf(peekC)).length, al = csTo(full, peekC, runOf(peekC), true).length; return t === al ? `${ppl(al)} get it` : `${t} of ${al} get it`; })()}</i></span></div>
            <ul>
              {csTo(full, peekC, runOf(peekC), true).map((e) => {
                const off = offE.has(e.toLowerCase()) || offC.has(peekC.id);
                const n = nameOf(peekC, e);
                return (
                  <li key={e} className={off ? "is-off" : ""}>
                    <span className="cs5-av" aria-hidden="true">{(n || e).trim().charAt(0).toUpperCase()}</span>
                    <span className="cs5-li-t">{n && <b>{n}</b>}<i title={e}>{e}</i></span>
                    <Sw on={!off} onClick={() => (offC.has(peekC.id) ? togClient(peekC.id) : togEmail(e))} label={`${e}: ${off ? "left out" : "gets it"}`} />
                  </li>
                );
              })}
            </ul>
          </div>, document.body)}
        {askClose && (
          <div className="cs5-ask-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) setAskClose(false); }}>
            <div className="cs4-sc cs5-ask" role="alertdialog" aria-modal="true" aria-label="Close the editor">
              <span className="cs4-sc-ico"><CsIco n="x" s={18} /></span>
              <h3>Close {camp ? "the campaign" : "the sequence"}?</h3>
              <p className="cs4-sc-note">{auto.state === "held" ? <>It's live, so changes that aren't complete aren't saved: <b>{auto.why}</b> Close anyway and lose them?</>
                : auto.state === "error" ? <>The last change couldn't be saved: <b>{auto.why}</b></>
                : <>Everything is saved{camp && !sent ? " as a draft" : ""} — you can pick it up again from the list.</>}</p>
              <div className="cs4-sc-f">
                <button type="button" className="csx-ghost" onClick={() => setAskClose(false)} autoFocus>Keep editing</button>
                <button type="button" className="csx-primary" onClick={() => { setAskClose(false); void closeNow(); }}>Close</button>
              </div>
            </div>
          </div>
        )}
        {tourStep && tour != null && (
          <div className={`cs4-tour is-${tourStep.place ?? "right"}`} role="dialog" aria-label="How a follow-up sequence works">
            <div className="cs4-tour-h">
              <span className="cs4-tour-k">{tour + 1} / {SEQ_TOUR.length}</span>
              <button type="button" className="cs4-tour-x" onClick={() => setTour(null)} aria-label="Close the guide"><CsIco n="x" s={13} /></button>
            </div>
            <h5>{tourStep.title}</h5>
            {tourStep.lead && <p className="cs4-tour-lead">{tourStep.lead}</p>}
            {tourStep.flow && (
              <div className="cs4-tour-flow" aria-hidden="true">
                {tourStep.flow.map((f, i) => <span key={i} className={f.kind}>{f.text}</span>)}
              </div>
            )}
            {tourStep.items && (
              <dl className="cs4-tour-items">
                {tourStep.items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
              </dl>
            )}
            {tourStep.note && <p className="cs4-tour-note">{tourStep.note}</p>}
            <div className="cs4-tour-f">
              <div className="cs4-tour-dots">{SEQ_TOUR.map((_, i) => <button key={i} type="button" className={i === tour ? "is-on" : ""} onClick={() => setTour(i)} aria-label={`Step ${i + 1}`} />)}</div>
              <span className="csx-sp" />
              {tour > 0 && <button type="button" className="csx-ghost is-sm" onClick={() => setTour(tour - 1)}>Back</button>}
              {tour < SEQ_TOUR.length - 1
                ? <button type="button" className="csx-primary is-sm" onClick={() => setTour(tour + 1)}>Next</button>
                : <button type="button" className="csx-primary is-sm" onClick={() => setTour(null)}>Got it</button>}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function CustomerSuccessPage() {
  const [fuSlot, setFuSlot] = useState<HTMLDivElement | null>(null);
  // menus that open on <body> (Filters, Views) take this page's look while it's open
  useEffect(() => { document.body.classList.add("csa-body"); return () => document.body.classList.remove("csa-body"); }, []);
  const cat = useCsCatalog();
  const nav = useNavigate();
  const [cs, setCs] = useState<CsData | null>(null);
  const [base, setBase] = useState<{ clients: any[]; lines: Line[]; logs: CsLog[]; sites: Record<string, string>; terms: Record<string, any> } | null>(null);
  const [auto, setAuto] = useState<CsAuto | null>(null);
  const [projTypes, setProjTypes] = useState<{ id: string; name: string }[]>([]);
  const fhRef = useRef<HTMLDivElement>(null);
  useFloatingHero(fhRef, ".cl-bar, .cx-kpis");
  const [scope, setScope] = useState<"mine" | "all">("all");
  const [owner, setOwner] = useState("");
  const [tab, setTab] = useState<CsTab>("accounts");
  useNavSection("/success", 0, (part) => { if (["accounts", "followups", "upsells"].includes(part)) { if (part !== "accounts") setOpenId(null); setTab(part as CsTab); } });
  /** The accounts list: filters and sort (Filters, Views, the column headers), remembered on this browser. */
  const [view, setView] = useStoredView("cs-accounts-view", emptyView());
  const [filtersTick, setFiltersTick] = useState(0);
  const [csSaved, setCsSaved] = useState<SavedView[]>([]);
  const [cols, setCols] = useState<CsColKey[]>(CS_COL_DEFAULT);
  const [colEdit, setColEdit] = useState(false);
  const [dragCol, setDragCol] = useState<CsColKey | null>(null);
  const [dragOver, setDragOver] = useState<{ key: CsColKey; after: boolean } | null>(null);
  /** The open account's section (Overview, Contact, E-mails, Business). */
  const [accTab, setAccTab] = useState<CsAccSec>("overview");
  /** The figures on top (pref csKpiSlots) and their two pop-overs. */
  const [kpiSlots, setKpiSlots] = useState<string[]>(CS_KPI_DEFAULT);
  const [kpiEdit, setKpiEdit] = useState(false);
  const [slotEdit, setSlotEdit] = useState<{ i: number; top: number; left: number } | null>(null);
  useEffect(() => {
    loadPrefs().then((p) => {
      if (Array.isArray(p.csKpiSlots) && p.csKpiSlots.length) setKpiSlots((p.csKpiSlots as string[]).filter((k) => typeof k === "string").slice(0, 6));
      setCsSaved(Array.isArray(p.csSavedViews) ? p.csSavedViews : CS_PRESET_VIEWS);
      if (Array.isArray(p.csColumns)) { const xs = (p.csColumns as string[]).filter((k): k is CsColKey => (CS_COL_KEYS as string[]).includes(k)); if (xs.length) setCols(xs); }
    }).catch(() => setCsSaved(CS_PRESET_VIEWS));
  }, []);
  const saveCsSaved = (list: SavedView[]) => { setCsSaved(list); savePref("csSavedViews", list).catch(() => {}); };
  const saveCols = (next: CsColKey[]) => { setCols(next); savePref("csColumns", next).catch(() => {}); };
  const saveKpis = (next: string[]) => { const xs = next.filter(Boolean).slice(0, 6); if (!xs.length) return; setKpiSlots(xs); savePref("csKpiSlots", xs).catch(() => {}); };
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(() => urlParam("account"));
  /** The account open beside the list, in the address (…?account=<id>): Back from a deal or a company opens it again. */
  useUrlPanel("account", tab === "accounts" ? openId : null);
  const [flash, setFlash] = useState<string | null>(null);
  const [upView, setUpView] = useState<"pipeline" | "matrix">("pipeline");
  const [edit, setEdit] = useState<(Partial<CsUpsell> & { client_id: string }) | null>(null);
  const [logCh, setLogCh] = useState("call");
  const [recEdit, setRecEdit] = useState<{ seq: string; value: string } | null>(null);
  /** The page's Actions menu asks the follow-ups tab for a new sequence / blueprint. */
  const [fuCmd, setFuCmd] = useState<FuCmd | null>(null);
  /** Accounts as a list, or as the products matrix (what each client has) — remembered on this browser */
  const [acView, setAcView] = useState<"list" | "products">(() => { try { return localStorage.getItem("cs-accounts-mode") === "products" ? "products" : "list"; } catch { return "list"; } });
  const pickAcView = (v: "list" | "products") => { setAcView(v); try { localStorage.setItem("cs-accounts-mode", v); } catch { /* private mode */ } };
  const offer = useCsOfferings();
  const [logWhy, setLogWhy] = useState("");
  const [logDir, setLogDir] = useState<"out" | "in">("out");
  const [ownPick, setOwnPick] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const year = new Date().getFullYear();
  const say = (m: string) => { setFlash(m); window.setTimeout(() => setFlash((x) => (x === m ? null : x)), 3200); };

  const reload = async () => setCs(await loadCsData());
  useEffect(() => {
    let alive = true;
    (async () => {
      const bad = { n: 0 };
      const [clRows, cpRows, pr, lg] = await Promise.all([
        csRows("clients", "*", bad),
        csRows("client_products", "*", bad),
        supabase.from("products").select("id, name"),
        allContactLogs("client_id, contacted_at, reason, channel, contact_name, direction, source, logged_by"),
      ]);
      const cl = { data: [...clRows].sort((a: any, b: any) => String(a.name ?? "").localeCompare(String(b.name ?? ""))) };
      const cp = { data: cpRows };
      // websites (logos) of the clients' own companies only — not the whole directory
      const coIds = [...new Set(((cl.data ?? []) as any[]).map((x) => x.company_id).filter(Boolean))] as string[];
      const co = { data: await csRows("companies", "id, website", bad, "id", coIds) };
      // the people of each client's company (Companies › Contacts) get the e-mails too, not only the client's own list —
      // every one of them (each chunk read in full and retried, never skipped)
      const links = await csRows("company_contacts", "company_id, contact_id", bad, "company_id", coIds);
      const ctIds = [...new Set(links.map((l) => l.contact_id))] as string[];
      const people = new Map<string, any>();
      (await csRows("contacts", "id, first_name, last_name, email, is_billing", bad, "id", ctIds, 200))
        .forEach((k: any) => { if (k.email && /@/.test(k.email)) people.set(k.id, k); });
      if (bad.n) say("Some clients' contacts couldn't be read — e-mail audiences may be short. Reload the page to try again.");
      const coPeople: Record<string, { name: string; email: string; billing: boolean }[]> = {};
      links.forEach((l) => { const k = people.get(l.contact_id); if (k) (coPeople[l.company_id] ??= []).push({ name: [k.first_name, k.last_name].filter(Boolean).join(" "), email: String(k.email).trim(), billing: !!k.is_billing }); });
      const withPeople = (c: any) => {
        const own = (Array.isArray(c.contacts) ? c.contacts : []) as any[];
        const seen = new Set(own.map((x) => String(x?.email ?? "").trim().toLowerCase()).filter(Boolean));
        const more = (c.company_id ? coPeople[c.company_id] ?? [] : []).filter((x) => { const e = x.email.toLowerCase(); if (seen.has(e)) return false; seen.add(e); return true; });
        return more.length ? { ...c, contacts: [...own, ...more] } : c;
      };
      const pn: Record<string, string> = {};
      ((pr.data ?? []) as any[]).forEach((x) => { pn[x.id] = x.name; });
      const sites: Record<string, string> = {};
      ((co.data ?? []) as any[]).forEach((x) => { if (x.website) sites[x.id] = x.website; });
      // an older log table without contact_name: read it again without that column
      let logs = (lg.data ?? []) as CsLog[];
      if (lg.error) { const r2 = await allContactLogs("client_id, contacted_at, reason, channel, contact_name"); logs = (r2.data ?? []) as CsLog[]; }
      if (!logs.length && lg.error) { const r3 = await allContactLogs("client_id, contacted_at, reason, channel"); logs = (r3.data ?? []) as CsLog[]; }
      // renewal dates: a product without its own term follows its deal's contract
      const tids = [...new Set(((cp.data ?? []) as any[]).flatMap((r) => [r.tracking_id, r.contract_tracking_id]).filter(Boolean))] as string[];
      const terms: Record<string, any> = {};
      (await Promise.all(Array.from({ length: Math.ceil(tids.length / 150) }, (_, i) => tids.slice(i * 150, i * 150 + 150))
        .map((ids) => Promise.resolve(supabase.from("trackings").select("id, contract_terms").in("id", ids)).then((r: any) => (r.data ?? []) as any[]))).catch(() => [] as any[][]))
        .flat().forEach((t: any) => { if (t.contract_terms) terms[t.id] = t.contract_terms; });
      // churned clients aren't followed up any more (96_client_status.sql)
      noteLines((cp.data ?? []) as any[]);
      if (alive) setBase({ clients: ((cl.data ?? []) as any[]).filter((x) => x.status !== "churned").map(withPeople), lines: ((cp.data ?? []) as any[]).map((r) => ({ ...r, name: pn[r.product_id] ?? "Product" })), logs, sites, terms });
      loadCsAuto().then((a) => { if (alive) setAuto(a); }).catch(() => {});
      supabase.from("project_types").select("id, name").then(({ data }: any) => { if (alive) setProjTypes((data ?? []) as any[]); });
      const d = await loadCsData();
      if (!alive) return;
      setCs(d);
      // automatic follow-ups: once per session, when they're on
      if (d.ready && d.settings.auto_tasks) {
        let done = false;
        try { done = sessionStorage.getItem("cs-auto-tasks") === todayIso(); } catch { /* private mode */ }
        if (!done) {
          const n = await generateContactTasks();
          try { sessionStorage.setItem("cs-auto-tasks", todayIso()); } catch { /* ignore */ }
          if (alive && n) say(`${n} follow-up${n === 1 ? "" : "s"} created for clients past their contact cadence`);
        }
      }
    })().catch(() => setBase({ clients: [], lines: [], logs: [], sites: {}, terms: {} }));
    return () => { alive = false; };
  }, []);

  const pName = (id: string | null | undefined) => (id ? cat.people.find((p) => p.id === id)?.name ?? "Someone" : "");
  const healthOf = (id: string) => cs?.health.find((h) => h.client_id === id) ?? null;

  const all: CsClient[] = useMemo(() => {
    if (!base) return [];
    const now = Date.now();
    return base.clients.map((c) => {
      const ls = base.lines.filter((l) => l.client_id === c.id);
      const logs = base.logs.filter((l) => l.client_id === c.id).sort((a, b) => String(b.contacted_at).localeCompare(String(a.contacted_at)));
      const last = logs[0]?.contacted_at ?? null;
      const own = (cs?.owners ?? []).filter((o) => o.client_id === c.id).sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
      const days = last ? Math.max(0, Math.floor((now - new Date(last).getTime()) / 864e5)) : null;
      const ago = (x?: CsLog) => (x ? Math.max(0, Math.floor((now - new Date(x.contacted_at).getTime()) / 864e5)) : null);
      const inL = logs.find((l) => l.direction === "in"), outL = logs.find((l) => l.direction !== "in");
      const daysIn = ago(inL);
      const daysOut = ago(outL);
      const us = (l?: CsLog) => (l?.logged_by ? pName(l.logged_by) : "");
      const them = (l?: CsLog) => String(l?.contact_name ?? "").trim();
      const cad = cadenceOf(cs, c.id);
      const priority = cs?.priority[c.id] ?? null;
      const ratio = days == null ? Infinity : days / cad;
      const health = cs?.health.find((h) => h.client_id === c.id)?.status ?? null;
      const rens = ls.map((l) => ({ l, t: csRenewalOf(l, (l.contract_tracking_id || l.tracking_id) ? base.terms[l.contract_tracking_id || l.tracking_id] : null) })).filter((x) => !!x.t).sort((a, b) => a.t!.end.getTime() - b.t!.end.getTime());
      const r0 = rens[0];
      const ups = (cs?.upsells ?? []).filter((u) => u.client_id === c.id && !["won", "lost"].includes(u.status));
      const arr = ls.filter(isActive).reduce((t, l) => t + (l.recurring ? lineAnnual(l) : 0), 0);
      const ren = r0 ? { end: r0.t!.end, left: r0.t!.left, value: lineAnnual(r0.l), auto: !!r0.l.auto_renew || r0.t!.kind === "anniversary", kind: r0.t!.kind } : null;
      const score = (priority === "high" ? 12 : priority === "medium" ? 5 : 0) + (ratio === Infinity ? 3 : Math.min(3, ratio)) * 10
        + (health === "red" ? 30 : health === "amber" ? 14 : 0)
        + (ren && ren.left <= 90 ? 18 - ren.left / 6 : 0)
        + Math.min(8, arr / 10000);
      return {
        id: c.id, name: c.name, website: c.company_id ? base.sites[c.company_id] ?? "" : "",
        lines: ls, arr, last, lastWhy: logs[0]?.reason || logs[0]?.channel || null, days,
        daysIn, daysOut, lastDir: logs[0] ? (logs[0].direction === "in" ? "in" : "out") : null,
        lastUs: us(logs[0]), lastThem: them(logs[0]), inUs: us(inL), inThem: them(inL), outUs: us(outL), outThem: them(outL),
        owners: own.map((o) => o.profile_id), primary: own.find((o) => o.is_primary)?.profile_id ?? own[0]?.profile_id ?? null,
        ratio, cadence: cad, health, ren, ups: ups.length, upsValue: ups.reduce((t, u) => t + u.est_value, 0), score, priority,
        typeId: c.project_type_id ?? null, contacts: Array.isArray(c.contacts) ? c.contacts : [],
        offers: offersOf(c.id, ls, offer.offerings, offer.marks),
      };
    });
  }, [base, cs, cat.people, offer.offerings, offer.marks]); // eslint-disable-line react-hooks/exhaustive-deps
  const clients = useMemo(() => all.filter((c) => {
    if (scope === "mine" && cat.me && !c.owners.includes(cat.me)) return false;
    if (owner && !c.owners.includes(owner)) return false;
    return true;
  }), [all, scope, owner, cat.me]);
  const ids = useMemo(() => new Set(clients.map((c) => c.id)), [clients]);
  const nameOf = (id: string | null) => all.find((c) => c.id === id)?.name ?? "—";
  const byId = (id: string | null) => all.find((c) => c.id === id) ?? null;

  // ---- KPIs ----
  const arrNow = clients.reduce((t, c) => t + c.arr, 0);
  const snap = cs?.snapshots.find((x) => x.year === year) ?? null;
  const filtered = scope !== "all" || !!owner;
  const initial = snap ? (filtered ? Object.entries(snap.by_client).reduce((t, [k, v]) => t + (ids.has(k) ? Number(v) || 0 : 0), 0) : snap.initial_arr) : 0;
  const evs = (cs?.events ?? []).filter((e) => e.event_date.startsWith(String(year)) && (!e.client_id || ids.has(e.client_id) || !filtered));
  const sumK = (k: RevenueEvent["kind"]) => evs.filter((e) => e.kind === k).reduce((t, e) => t + e.amount, 0);
  const expansion = sumK("expansion"), contraction = sumK("contraction"), churn = sumK("churn");
  const nrr = initial > 0 ? ((initial + expansion - contraction - churn) / initial) * 100 : null;
  const churnRate = initial > 0 ? (churn / initial) * 100 : null;
  const growth = initial > 0 ? ((arrNow - initial) / initial) * 100 : null;
  const freeze = async () => {
    const by: Record<string, number> = {};
    all.forEach((c) => { if (c.arr) by[c.id] = Math.round(c.arr * 100) / 100; });
    const e = await freezeArr(year, all.reduce((t, c) => t + c.arr, 0), by);
    if (e) { say(e); return; }
    say(`ARR frozen as the ${year} base`); reload();
  };

  // ---- the account list ----
  const ready = !!cs?.ready;
  const needsContact = (c: CsClient) => c.days == null || c.days > c.cadence;
  const PR_RANK: Record<string, number> = { high: 3, medium: 2, low: 1 };
  const HE_RANK: Record<string, number> = { red: 3, amber: 2, green: 1 };
  const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const prodNames = (c: CsClient) => [...new Set(c.lines.filter(isActive).map((l) => String((l as any).name ?? "")).filter(Boolean))];
  /** What the list can be filtered and sorted by (Filters panel, column headers, saved views). */
  const fields: FField<CsClient>[] = [
    { key: "name", label: "Account", group: "Account", type: "text", get: (c) => c.name },
    { key: "priority", label: "Priority", group: "Account", type: "select", get: (c) => c.priority ?? "", options: () => CS_PRIORITIES.map((p) => ({ value: p.key, label: p.label })), sort: (c) => (c.priority ? PR_RANK[c.priority] : 0) },
    { key: "health", label: "Health", group: "Account", type: "select", get: (c) => c.health ?? "", options: () => (["green", "amber", "red"] as CsHealthStatus[]).map((h) => ({ value: h, label: HEALTH_TONE[h] })), sort: (c) => (c.health ? HE_RANK[c.health] : 0) },
    { key: "owners", label: "Owners", group: "Account", type: "multi", get: (c) => c.owners, options: () => cat.people.map((p) => ({ value: p.id, label: p.name })) },
    { key: "type", label: "Project type", group: "Account", type: "select", get: (c) => c.typeId ?? "", options: () => projTypes.map((t) => ({ value: t.id, label: t.name })) },
    { key: "contact", label: "Days since last contact", group: "Contact", type: "number", get: (c) => c.days, sort: (c) => c.days ?? 1e6 },
    { key: "needs", label: "Needs contact", group: "Contact", type: "boolean", get: (c) => needsContact(c) },
    { key: "cadence", label: "Contact every (days)", group: "Contact", type: "number", get: (c) => c.cadence },
    { key: "renewal", label: "Next renewal", group: "Revenue", type: "date", get: (c) => (c.ren ? isoDay(c.ren.end) : null) },
    { key: "renewIn", label: "Renews in (days)", group: "Revenue", type: "number", get: (c) => c.ren?.left ?? null },
    { key: "arr", label: "ARR", group: "Revenue", type: "number", get: (c) => c.arr },
    { key: "upsells", label: "Open upsells", group: "Revenue", type: "number", get: (c) => c.ups },
    { key: "upsValue", label: "Open upsell value", group: "Revenue", type: "number", get: (c) => c.upsValue },
    { key: "products", label: "Products", group: "Revenue", type: "multi", get: prodNames, options: () => [...new Set(all.flatMap(prodNames))].sort().map((n) => ({ value: n, label: n })) },
    // what each client has (Accounts › Products): one filter per product
    ...offer.offerings.map((o): FField<CsClient> => ({ key: `offer:${o.id}`, label: o.name, group: "What they have", type: "select", get: (c) => (c.offers[o.id] ? "yes" : "no"),
      options: () => [{ value: "yes", label: "Has it" }, { value: "no", label: "Doesn't have it" }] })),
  ];
  const fOf = (k: string) => fields.find((f) => f.key === k);
  // the search box: the account, its owners or its products
  const qn = csFold(q);
  const searched = !qn ? clients : clients.filter((c) => csFold(c.name).includes(qn) || c.owners.some((o) => csFold(pName(o)).includes(qn)) || prodNames(c).some((n) => csFold(n).includes(qn)));
  // with no sort picked, what needs you comes first
  const list = applyView(searched, fields, view, (a, b) => b.score - a.score || a.name.localeCompare(b.name));
  // picking rows: the logo turns into a tick on hover (as in Companies and Contacts), then the bar at the bottom acts on them
  const listKey = list.map((c) => c.id).join("|");
  const listIds = useMemo(() => list.map((c) => c.id), [listKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const bulk = useBulkSelection(listIds);
  const open = byId(openId);

  // keyboard: "/" finds, Esc closes the account
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (e.key === "/" && !typing && tab === "accounts") { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key === "Escape" && !edit && openId && !typing) closeAcc();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [tab, openId, edit]);
  /** closing the account: the side panel slides away first, the pop-up just goes */
  const [sideOut, setSideOut] = useState(false);
  /** the account's state (health, priority, owners): one summary line until opened */
  const [stateOpen, setStateOpen] = useState(false);
  const closeAcc = () => {
    if (tab !== "accounts" || sideOut) { setOpenId(null); return; }
    setSideOut(true);
    window.setTimeout(() => { setOpenId(null); setSideOut(false); }, 340);
  };
  const rowKey = (e: RKeyboardEvent<HTMLDivElement>, id: string) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpenId(id); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
      const i = rows.indexOf(e.currentTarget);
      const nx = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      nx?.focus();
      if (openId && nx?.dataset.id) setOpenId(nx.dataset.id);   // the panel beside the list follows the arrows
    }
  };
  /* A client opened from a campaign's report: the browser's Back — or closing the client — goes back to that report
     (CsCampaigns keeps which report and which of its views in sessionStorage "cs-rep-back"). */
  const repBack = useRef<string | null>(null);
  const openFromFollowUps = (id: string, fromReport: boolean) => {
    if (fromReport) { repBack.current = window.location.pathname; try { window.history.pushState(window.history.state, ""); } catch { /* no history */ } }
    else repBack.current = null;
    setTab("accounts"); openAccount(id);
  };
  useEffect(() => {
    const on = () => {
      if (!repBack.current) return;
      repBack.current = null;
      try { sessionStorage.setItem("cs-rep-reopen", "1"); } catch { /* private mode */ }
      setOpenId(null); setTab("followups");
    };
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  useEffect(() => {
    if (openId || !repBack.current) return;
    if (window.location.pathname !== repBack.current) { repBack.current = null; return; }   // it went somewhere else
    window.history.back();
  }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps
  /** the white pill under the open tab: measured, as the open one shows its name */
  const tabsRef = useRef<HTMLElement | null>(null);
  const [tabPill, setTabPill] = useState({ x: 5, w: 36 });
  useLayoutEffect(() => {
    const nav = tabsRef.current; if (!nav) return;
    const put = () => { const b = nav.querySelector<HTMLElement>("button.is-on"); if (b) setTabPill({ x: b.offsetLeft, w: b.offsetWidth }); };
    put();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(put) : null;
    ro?.observe(nav); nav.querySelectorAll("button").forEach((b) => ro?.observe(b));
    return () => ro?.disconnect();
  }, [tab]);
  const openAccount = (id: string) => { if (!openId) setAccTab("overview"); setOpenId(id); setLogWhy(""); setLogCh("call"); setLogDir("out"); setOwnPick(false); setRecEdit(null); };

  // ---- actions ----
  const doLog = async (id: string) => {
    const e = await logClientContact(id, { channel: logCh, reason: logWhy, direction: logDir });
    if (e) { say(e); return; }
    const at = new Date().toISOString();
    setBase((b) => b ? { ...b, logs: [...b.logs, { client_id: id, contacted_at: at, reason: logWhy || null, channel: logCh, direction: logDir, source: "manual", logged_by: cat.me }] } : b);
    setLogWhy(""); say(`Contact logged for ${nameOf(id)}`);
  };
  const quickLog = async (c: CsClient) => {
    const e = await logClientContact(c.id, { channel: "call", reason: null, direction: "out" });
    if (e) { say(e); return; }
    setBase((b) => b ? { ...b, logs: [...b.logs, { client_id: c.id, contacted_at: new Date().toISOString(), reason: null, channel: "call", direction: "out", source: "manual", logged_by: cat.me }] } : b);
    say(`Call logged for ${c.name}`);
  };
  const doTask = async (c: CsClient) => {
    const e = await createClientFollowUp(c.id, `Get in touch with ${c.name}${c.days == null ? " (no contact logged yet)" : ` (${c.days} days since last contact)`}`, c.primary ?? cat.me, `cs-contact:${c.id}`);
    say(e ?? `Follow-up added to ${c.primary ? `${pName(c.primary)}'s` : "your"} desk`);
  };
  const setHealth = async (id: string, patch: { status?: CsHealthStatus; reason?: string | null; note?: string | null }) => {
    const cur = healthOf(id);
    const next = { status: patch.status ?? cur?.status ?? "green", reason: patch.reason !== undefined ? patch.reason : cur?.reason ?? null, note: patch.note !== undefined ? patch.note : cur?.note ?? null };
    if (patch.reason && patch.status === undefined) next.status = CS_REASONS.find((r) => r.key === patch.reason)?.tone ?? next.status;
    setCs((d) => d ? { ...d, health: [...d.health.filter((h) => h.client_id !== id), { client_id: id, ...next, updated_at: new Date().toISOString(), updated_by: cat.me }] } : d);
    const e = await saveClientHealth(id, next);
    if (e) say(e);
  };
  const in12 = Date.now() + 365 * 864e5;
  const renewals = clients.flatMap((c) => c.lines.map((l) => ({ c, l, t: csRenewalOf(l, (l.contract_tracking_id || l.tracking_id) ? base?.terms[l.contract_tracking_id || l.tracking_id] : null) })))
    .filter((x) => x.t && x.t.end.getTime() <= in12)
    .sort((a, b) => a.t!.end.getTime() - b.t!.end.getTime());
  const ren90 = renewals.filter((x) => x.t!.left <= 90);
  const upsells = (cs?.upsells ?? []).filter((u) => ids.has(u.client_id));
  const openUps = upsells.filter((u) => !["won", "lost"].includes(u.status));
  const upsert = (u: CsUpsell) => setCs((d) => d ? { ...d, upsells: d.upsells.some((x) => x.id === u.id) ? d.upsells.map((x) => x.id === u.id ? u : x) : [u, ...d.upsells] } : d);
  const items = [
    ...cat.products.map((p) => ({ key: `p:${p.id}`, kind: "product" as const, id: p.id!, name: p.name })),
    ...cat.services.map((sv) => ({ key: `s:${sv.id}`, kind: "service" as const, id: sv.id!, name: sv.name })),
  ];
  const matrixRows = clients.filter((c) => c.lines.length || upsells.some((u) => u.client_id === c.id) || c.arr > 0).slice(0, 80);
  const quickUpsell = async (c: CsClient, it: (typeof items)[number]) => {
    const has = c.lines.some((l: any) => (it.kind === "product" ? l.product_id === it.id : l.service_id === it.id));
    const motion = has ? "upsell" as const : "cross_sell" as const;
    const r = await saveUpsell({ client_id: c.id, kind: it.kind, product_id: it.kind === "product" ? it.id : null, service_id: it.kind === "service" ? it.id : null, title: it.name, status: "idea", owner_id: c.primary, motion });
    if (r.error || !r.upsell) { say(r.error ?? "Not saved"); return; }
    upsert(r.upsell); say(`${it.name} noted as ${motion === "cross_sell" ? "a cross-sell" : "an upsell"} for ${c.name}${r.upsell.deal_id ? " — its deal is in Sales" : ""}`);
  };
  const toggleOwner = async (c: CsClient, pid: string) => {
    const on = c.owners.includes(pid);
    const lst = on ? c.owners.filter((x) => x !== pid) : [...c.owners, pid];
    const e = await setClientOwners(c.id, lst, on && c.primary === pid ? lst[0] ?? null : c.primary ?? pid);
    if (e) { say(e); return; }
    reload();
  };
  const makePrimary = async (c: CsClient, pid: string) => { const e = await setClientOwners(c.id, c.owners, pid); if (e) say(e); else reload(); };
  /** The contact priority of one or more clients (it sets how often they should hear from us). */
  const setPri = async (ids: string[], p: CsPriority | null) => {
    setCs((d) => { if (!d) return d; const pr = { ...d.priority }; ids.forEach((id) => { if (p) pr[id] = p; else delete pr[id]; }); return { ...d, priority: pr }; });
    for (const id of ids) { const e = await setClientPriority(id, p); if (e) { say(e); reload(); return; } }
    const lbl = p ? `${CS_PRIORITIES.find((x) => x.key === p)!.label} priority` : "no priority";
    say(ids.length === 1 ? `${nameOf(ids[0])}: ${lbl}` : `${ids.length} clients set to ${lbl}`);
  };
  /** The automatic e-mails: one client in one sequence. */
  const putRun = async (seqId: string, clientId: string, patch: Partial<CsRun>, msg?: string) => {
    const r = await setCsRun(seqId, clientId, patch);
    if (r.error || !r.row) { say(r.error ?? NEEDS_AUTO); return; }
    setAuto((a) => a ? { ...a, runs: [...a.runs.filter((x) => x.id !== r.row!.id), r.row!] } : a);
    if (msg) say(msg);
  };
  const sendDue = async () => {
    say("Sending what's due…");
    const r = await runCsSequences();
    if (r.error) { say(/not found|unknown action/i.test(r.error) ? "The e-mail sender isn't installed yet (outlook-sync)." : r.error); return; }
    say(r.sent ? `${r.sent} e-mail${r.sent === 1 ? "" : "s"} sent${r.failed ? ` · ${r.failed} failed` : ""}` : r.failed ? `${r.failed} couldn't be sent — see the activity` : "Nothing is due right now");
    loadCsAuto().then(setAuto).catch(() => {});
  };
  const runNow = async () => { const n = await generateContactTasks(); say(n == null ? NEEDS_CS : n ? `${n} follow-up${n === 1 ? "" : "s"} created` : "Nobody needs a follow-up right now"); };

  const loading = !base || !cs;
  const notReady = !!cs && !cs.ready;
  const TABS: { key: CsTab; label: string; short: string; icon: keyof typeof CSI; n?: number | string }[] = [
    { key: "accounts", label: "Accounts", short: "Accounts", icon: "users", n: clients.length },
    { key: "followups", label: "Automatic e-mails", short: "E-mails", icon: "mail", n: (auto?.sequences ?? []).filter((q) => q.active).length },
    { key: "upsells", label: "Upsells", short: "Upsells", icon: "trend", n: openUps.length },
  ];

  /* ---------- the account: the same pop-up as a project's (header with figures, a menu on the left, white cards) ---------- */
  const accountModal = (c: CsClient, side = false) => {
    const h = healthOf(c.id);
    const logs = (base?.logs ?? []).filter((l) => l.client_id === c.id).sort((a, b) => String(b.contacted_at).localeCompare(String(a.contacted_at)));
    const myUps = (cs?.upsells ?? []).filter((u) => u.client_id === c.id);
    const openMyUps = myUps.filter((u) => !["won", "lost"].includes(u.status));
    const myEvs = (cs?.events ?? []).filter((e) => e.client_id === c.id);
    const lines = c.lines.filter(isActive);
    const late = needsContact(c);
    const nMail = c.contacts.filter((x) => x.email).length;
    const runRows = auto?.ready ? auto.sequences.map((q) => ({ q, run: auto.runs.find((r) => r.sequence_id === q.id && r.client_id === c.id) ?? null, fits: csFits(q, c, cs, true), left: csQuietLeft(q, c) }))
      .filter((x) => x.run || (x.q.active && x.fits)) : [];
    const others = auto?.ready ? auto.sequences.filter((q) => !runRows.some((x) => x.q.id === q.id)) : [];
    const SECS: { key: CsAccSec; label: string; icon: keyof typeof CSI; n?: number; hint: string }[] = [
      { key: "overview", label: "Overview", icon: "grid", hint: "How the account is doing" },
      { key: "contact", label: "Contact", icon: "phone", n: logs.length, hint: "How often we talk, and every call, e-mail and meeting" },
      { key: "emails", label: "E-mails", icon: "mail", n: runRows.length, hint: "The campaigns and sequences this client is in" },
      { key: "products", label: "Products", icon: "repeat", n: lines.length, hint: "What they pay for, and when each one renews" },
      { key: "upsells", label: "Upsells", icon: "trend", n: openMyUps.length, hint: "What they could buy next" },
      ...(myEvs.length ? [{ key: "revenue" as CsAccSec, label: "Revenue", icon: "euro" as keyof typeof CSI, n: myEvs.length, hint: "Expansion, contraction and churn this client brought" }] : []),
    ];
    const sec = SECS.find((s) => s.key === accTab) ?? SECS[0];
    const card = (icon: keyof typeof CSI, title: string, body: ReactNode, right?: ReactNode, tone = "jade", cls = "") => (
      <section className={`csa-sec is-${tone} ${cls}`}>
        <header><span className="csa-sec-ico"><CsIco n={icon} s={15} /></span><b>{title}</b>{right && <span className="csa-sec-r">{right}</span>}</header>
        {body}
      </section>
    );
    const dShort = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    const cadPct = c.days == null ? 100 : Math.min(100, (c.days / Math.max(1, c.cadence)) * 100);
    const priLabel = c.priority ? CS_PRIORITIES.find((p) => p.key === c.priority)?.label : null;

    return (
      <div className={`pjd-back csa-back ${side ? "is-side" : ""} ${side && sideOut ? "is-out" : ""}`} onMouseDown={side ? undefined : (e) => { if (e.target === e.currentTarget) setOpenId(null); }}>
        <div className={`pjd csa-m ${side ? "is-side" : ""}`} role={side ? "region" : "dialog"} aria-modal={side ? undefined : true} aria-label={`Account: ${c.name}`} key={side ? c.id : undefined}>
          <header className="pjd-hero">
            <div className="pjd-hero-l">
              <CompanyLogo name={c.name} website={c.website} className="pjd-av csa-m-av" />
              <div className="pjd-hero-t">
                <h2 title={c.name}>{c.name}</h2>
                <div className="pjd-chips">
                  {c.health ? <span className={`pjd-chip csa-hchip is-${c.health}`}><i />{HEALTH_TONE[c.health]}</span> : <span className="pjd-chip">Health not set</span>}
                  {priLabel && <span className={`pjd-chip csa-pchip is-${c.priority}`}><CsIco n="star" s={11} />{priLabel} priority</span>}
                  <span className="pjd-chip"><CsIco n="users" s={11} />{nMail || "No"} contact{nMail === 1 ? "" : "s"}</span>
                  <span className={`pjd-chip ${late ? "is-warn" : ""}`}>{late ? `Due a call · every ${c.cadence} d` : `In touch · every ${c.cadence} d`}</span>
                  <button type="button" className="pjd-chip is-link" onClick={() => { setOpenId(null); nav(`/clients?client=${c.id}`); }}>Open client →</button>
                </div>
              </div>
            </div>
            <div className="pjd-hero-r">
              <div className={`pjd-hk is-del ${late ? "is-late" : ""}`} title={c.days == null ? "No contact logged yet" : `${c.days} of ${c.cadence} days since the last contact`}>
                <span className="pjd-hk-ring" aria-hidden="true">
                  <svg viewBox="0 0 40 40"><circle className="is-bg" cx="20" cy="20" r="16" /><circle className="is-fg" cx="20" cy="20" r="16" pathLength={100} strokeDasharray={`${Math.max(0.01, cadPct)} 100`} /></svg>
                </span>
                <span className="pjd-hk-t"><span className="pjd-hk-k">Last contact</span><b className="pjd-hk-v">{c.days == null ? "Never" : c.days === 0 ? "Today" : <>{c.days}<i>d ago</i></>}</b></span>
              </div>
              <div className="pjd-hk"><span className="pjd-hk-k">Next renewal</span><b className="pjd-hk-v">{c.ren ? <>{c.ren.end.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}<i>in {c.ren.left} d</i></> : "—"}</b></div>
              <div className="pjd-hk"><span className="pjd-hk-k">ARR</span><b className="pjd-hk-v">{c.arr ? <>{Math.round(c.arr).toLocaleString("de-DE")}<i>€</i></> : "—"}</b></div>
              <button type="button" className="pjd-x" onClick={closeAcc} aria-label="Close (Esc)" title="Close (Esc)"><CsIco n="x" s={18} /></button>
            </div>
          </header>

          <div className="pjd-main">
            <nav className="pjd-nav" aria-label="Sections">
              <span className="pjd-nav-k">Account</span>
              <div className="pjd-nav-card">
                {SECS.map((x) => (
                  <button type="button" key={x.key} className={`pjd-nav-i ${sec.key === x.key ? "is-on" : ""}`} onClick={() => setAccTab(x.key)}>
                    <span className="pjd-nav-ico"><CsIco n={x.icon} s={16} /></span>
                    <span>{x.label}</span>
                    {x.n ? <em>{x.n}</em> : null}
                  </button>
                ))}
              </div>
              <div className="pjd-nav-foot">
                <button type="button" className="pjd-btn" onClick={() => quickLog(c)}><CsIco n="phone" s={14} />Log a call</button>
              </div>
            </nav>

            <div className="pjd-body is-tabs csa-m-body" data-tab={sec.key} key={sec.key}>
              <header className="pjd-tabhead">
                <span className="pjd-tabhead-ico"><CsIco n={sec.icon} s={18} /></span>
                <div className="pjd-tabhead-t"><h2>{sec.label}</h2><small>{sec.hint}</small></div>
              </header>

              {sec.key === "overview" && (() => {
                const left = c.days == null ? null : c.cadence - c.days;
                const go = (k: CsAccSec, label: string, v: ReactNode, sub: ReactNode, icon: keyof typeof CSI) => (
                  <button type="button" className="cs10-li" onClick={() => setAccTab(k)}>
                    <span className="cs10-li-i"><CsIco n={icon} s={14} /></span>
                    <span className="cs10-li-k">{label}</span>
                    <b>{v}</b><small>{sub}</small>
                    <span className="cs10-li-go"><CsIco n="chevR" s={14} /></span>
                  </button>
                );
                return (
                  <div className="cs10-ov">
                    <section className={`cs10-next ${late ? "is-late" : ""}`}>
                      <span className="cs10-next-i"><CsIco n={late ? "phone" : "check"} s={18} /></span>
                      <div className="cs10-next-t">
                        <b>{c.days == null ? "Never contacted yet" : late ? `Due a call · ${c.days} days since the last contact` : `In touch · next one in ${left} day${left === 1 ? "" : "s"}`}</b>
                        <small>Every {c.cadence} days{c.primary ? ` · ${pName(c.primary).split(" ")[0]} looks after it` : " · nobody looks after it yet"}</small>
                      </div>
                      <div className="cs10-next-a">
                        <button type="button" className="cs10-btn is-go" onClick={() => quickLog(c)}><CsIco n="phone" s={13} />Log a call</button>
                        <button type="button" className="cs10-btn" onClick={() => doTask(c)} title="A follow-up task on the owner's desk"><CsIco n="task" s={13} />Task</button>
                      </div>
                    </section>

                    <section className={`cs10-card cs10-state ${stateOpen ? "is-open" : ""}`}>
                      <button type="button" className="cs10-sum" aria-expanded={stateOpen} onClick={() => setStateOpen((v) => !v)}>
                        <span className="cs10-sum-i"><CsIco n="heart" s={13} /></span>
                        <span className={`cs10-sum-p is-${h?.status ?? "none"}`}><i />{h ? HEALTH_TONE[h.status] : "No health yet"}{h?.reason ? <em>· {CS_REASONS.find((r) => r.key === h.reason)?.label ?? h.reason}</em> : null}</span>
                        <span className="cs10-sum-p">{c.priority ? `${CS_PRIORITIES.find((pp) => pp.key === c.priority)?.label} priority` : "No priority"}<em>· every {c.cadence} d</em></span>
                        <span className="cs10-sum-p is-own">{c.owners.length ? <>{c.owners.slice(0, 3).map((o) => <CsAvatar key={o} id={o} name={pName(o)} tone={csTone(o)} size={20} />)}{pName(c.primary ?? c.owners[0]).split(" ")[0]}{c.owners.length > 1 ? <em>+{c.owners.length - 1}</em> : null}</> : "No owner"}</span>
                        <span className="cs10-sum-go">{stateOpen ? "Done" : "Edit"}<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg></span>
                      </button>
                      {stateOpen && <div className="cs13">
                        <div className="cs13-r">
                          <span className="cs13-k">Health</span>
                          {notReady ? <CsLocked what="Health tracking" /> : <>
                            <div className="cs13-seg" role="radiogroup" aria-label="Health">
                              {(["green", "amber", "red"] as CsHealthStatus[]).map((st) => (
                                <button key={st} type="button" role="radio" aria-checked={h?.status === st} className={`is-${st} ${h?.status === st ? "is-on" : ""}`} onClick={() => setHealth(c.id, { status: st })}><i />{HEALTH_TONE[st]}</button>
                              ))}
                            </div>
                            {h && h.status !== "green" && (
                              <span className="cs13-why">
                                <Select size="sm" value={h.reason ?? ""} onChange={(v) => setHealth(c.id, { reason: v || null })} placeholder="Why?"
                                  options={[{ value: "", label: "Why?" }, ...CS_REASONS.filter((r) => r.key !== "healthy").map((r) => ({ value: r.key, label: r.label }))]} />
                              </span>
                            )}
                          </>}
                        </div>
                        {!notReady && h && h.status !== "green" && (
                          <div className="cs13-r is-note">
                            <span className="cs13-k">Note</span>
                            <input key={`${c.id}-${h?.note ?? ""}`} className="cs13-in" defaultValue={h?.note ?? ""} placeholder="What's going on? A line for the team…"
                              onBlur={(e) => { if ((e.target.value || null) !== (h?.note ?? null)) setHealth(c.id, { note: e.target.value || null }); }}
                              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
                          </div>
                        )}
                        <div className="cs13-r">
                          <span className="cs13-k">Priority</span>
                          <div className="cs13-seg" role="radiogroup" aria-label="Priority">
                            {CS_PRIORITIES.map((pp) => (
                              <button key={pp.key} type="button" role="radio" aria-checked={c.priority === pp.key} className={`is-${pp.key} ${c.priority === pp.key ? "is-on" : ""}`} disabled={!ready}
                                onClick={() => setPri([c.id], c.priority === pp.key ? null : pp.key)} title={c.priority === pp.key ? "Click again to clear it" : undefined}>
                                {pp.label}<em>{cs?.settings.priority_cadence[pp.key] ?? pp.days} d</em>
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="cs13-r">
                          <span className="cs13-k">Owners</span>
                          {notReady ? <CsLocked what="Client owners" /> : (
                            <div className="cs13-own">
                              {c.owners.map((o) => (
                                <span key={o} className={`cs13-o ${c.primary === o ? "is-primary" : ""}`} title={c.primary === o ? "Primary · gets the follow-ups" : "Owner"}>
                                  <CsAvatar id={o} name={pName(o)} tone={csTone(o)} size={24} />
                                  <b>{pName(o).split(" ")[0]}</b>
                                  {c.primary === o ? <span className="cs13-star"><CsIco n="star" s={11} /></span> : <button type="button" className="cs13-mini" title="Make primary" aria-label={`Make ${pName(o)} primary`} onClick={() => makePrimary(c, o)}><CsIco n="star" s={11} /></button>}
                                  <button type="button" className="cs13-mini" title="Remove" aria-label={`Remove ${pName(o)}`} onClick={() => toggleOwner(c, o)}><CsIco n="x" s={11} /></button>
                                </span>
                              ))}
                              {ownPick ? (
                                <span className="cs13-pick">
                                  <Select size="sm" value="" onChange={(v) => { if (v) { toggleOwner(c, v); setOwnPick(false); } }} placeholder="Pick someone…" searchable
                                    options={cat.pickable.filter((p) => !c.owners.includes(p.id)).map((p) => ({ value: p.id, label: p.name }))} />
                                </span>
                              ) : <button type="button" className="cs13-add" onClick={() => setOwnPick(true)} title="Add an owner" aria-label="Add an owner"><CsIco n="plus" s={12} />{c.owners.length ? "" : "Assign"}</button>}
                            </div>
                          )}
                        </div>
                      </div>}
                    </section>

                    <section className="cs10-card is-list">
                      {go("products", "Products", lines.length ? `${lines.length} active` : "None", c.arr ? `${csShort(c.arr)} a year` : "nothing recurring", "repeat")}
                      {go("products", "Renewal", c.ren ? c.ren.end.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—", c.ren ? `in ${c.ren.left} days` : "no end date", "cal")}
                      {go("upsells", "Upsells", openMyUps.length ? `${openMyUps.length} open` : "None open", openMyUps.length ? `${csShort(openMyUps.reduce((t, u) => t + u.est_value, 0))} a year` : "what could they buy next?", "trend")}
                      {go("emails", "E-mails", runRows.length ? `${runRows.length} campaign${runRows.length === 1 ? "" : "s"} / sequence${runRows.length === 1 ? "" : "s"}` : "None", runRows.some((r) => r.run?.status === "active") ? "running now" : "nothing running", "mail")}
                      {go("contact", "Contacts", nMail ? `${nMail} with an e-mail` : "No e-mails", c.lastUs || c.lastThem ? csWho(c.lastUs, c.lastThem, c.lastDir) : "nobody talked yet", "users")}
                    </section>
                  </div>
                );
              })()}

              {sec.key === "contact" && <div className="csa-grid2 is-contact">
                <div className="csa-col">
                  {card("repeat", "Rhythm", <>
                    <CsCadence c={c} wide />
                    <div className="csa-dirs">
                      <span className={`is-in ${c.daysIn == null ? "is-none" : ""}`}><em><CsIco n="din" s={13} /></em><span><i>From them</i><b>{c.daysIn == null ? "Not yet" : c.daysIn === 0 ? "Today" : `${c.daysIn} d ago`}</b>{c.daysIn != null && (c.inThem || c.inUs) && <small>{c.inThem || "Their team"}{c.inUs ? ` → ${c.inUs.split(" ")[0]}` : ""}</small>}</span></span>
                      <span className={`is-out ${c.daysOut == null ? "is-none" : ""}`}><em><CsIco n="dout" s={13} /></em><span><i>From us</i><b>{c.daysOut == null ? "Not yet" : c.daysOut === 0 ? "Today" : `${c.daysOut} d ago`}</b>{c.daysOut != null && (c.outUs || c.outThem) && <small>{c.outUs ? c.outUs.split(" ")[0] : "Us"}{c.outThem ? ` → ${c.outThem}` : ""}</small>}</span></span>
                    </div>
                  </>, <span className="csa-cad-in" title="Get in touch every … days (this client)">every
                    <NumInput type="number" min={1} key={`cad-${c.id}-${cs?.cadence[c.id] ?? ""}`} placeholder={String(cs?.settings.default_cadence_days ?? 30)} defaultValue={cs?.cadence[c.id] ?? ""} disabled={!ready}
                      onBlur={async (e) => { const v = Number(e.target.value) || null; if (v === (cs?.cadence[c.id] ?? null)) return; const er = await setClientCadence(c.id, v); if (er) say(er); else { say(v ? `${c.name}: every ${v} days` : `${c.name} follows the default cadence`); reload(); } }} />days</span>, late ? "coral" : "jade")}

                  {card("edit", "Log a contact", (
                    <div className="csa-log">
                      <span className="csa-mini-seg" role="radiogroup" aria-label="Who reached whom">
                        <button type="button" role="radio" aria-checked={logDir === "out"} className={logDir === "out" ? "is-on" : ""} onClick={() => setLogDir("out")}><CsIco n="dout" s={12} />We reached out</button>
                        <button type="button" role="radio" aria-checked={logDir === "in"} className={logDir === "in" ? "is-on" : ""} onClick={() => setLogDir("in")}><CsIco n="din" s={12} />They reached us</button>
                      </span>
                      <div className="csa-chans">{["call", "email", "meeting", "visit"].map((ch) => <button key={ch} type="button" className={logCh === ch ? "is-on" : ""} onClick={() => setLogCh(ch)}><CsIco n={CH_ICON[ch]} s={13} />{ch[0].toUpperCase() + ch.slice(1)}</button>)}</div>
                      <div className="csa-log-in">
                        <input className="csa-in" placeholder="What was it about?" value={logWhy} onChange={(e) => setLogWhy(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") doLog(c.id); }} />
                        <button type="button" className="csa-primary" onClick={() => doLog(c.id)}><CsIco n="check" s={13} />Log it</button>
                      </div>
                    </div>
                  ))}
                </div>

                {card("clock", "History", logs.length ? (
                  <ol className="csa-tl">
                    {logs.slice(0, 12).map((l, i) => (
                      <li key={`${l.contacted_at}-${i}`} className={`is-${l.direction === "in" ? "in" : "out"}`}>
                        <span className="csa-tl-ico"><CsIco n={CH_ICON[l.channel ?? ""] ?? "phone"} s={13} /></span>
                        <span className="csa-tl-m"><b>{l.reason || (l.channel ? `${l.channel[0].toUpperCase()}${l.channel.slice(1)}` : "Contact")}</b>
                          <small>{(() => {
                            const u = l.logged_by ? pName(l.logged_by) : "", t = l.contact_name || "their team";
                            const what = l.channel === "email" ? (l.source === "auto" ? "Automatic e-mail" : "E-mail") : l.channel ? `${l.channel[0].toUpperCase()}${l.channel.slice(1)}` : "Contact";
                            return l.direction === "in" ? `${what} from ${t}${u ? ` to ${u}` : ""}` : `${what}${u ? ` from ${u}` : ""} to ${t}`;
                          })()}{l.source === "email" ? " · Outlook" : ""}</small></span>
                        <time>{csDate(l.contacted_at)}</time>
                      </li>
                    ))}
                    {logs.length > 12 && <li className="csa-tl-more">+{logs.length - 12} earlier — see them in the client</li>}
                  </ol>
                ) : <p className="csa-empty">No contact logged yet. Log the first one.</p>, <span className="csa-mute">{logs.length} logged</span>)}
              </div>}

              {sec.key === "emails" && card("mail", "Sequences", !auto ? <p className="csa-empty">Reading…</p> : !auto.ready ? <CsLocked what="Automatic e-mails" /> : <>
                {runRows.length ? <ul className="csa-runs">{runRows.map(({ q, run, fits, left }) => {
                  const st = run?.status ?? (fits ? "waiting" : "out");
                  const step = q.steps[Math.min(run?.step ?? 0, Math.max(0, q.steps.length - 1))];
                  const tpl = auto.templates.find((t) => t.id === step?.template_id);
                  return (
                    <li key={q.id} className={`is-${st}`}>
                      <span className="csa-run-dot" aria-hidden="true" />
                      <span className="csa-run-m">
                        <b>{q.name}{!q.active && <em className="csa-tag">off</em>}</b>
                        <small>{st === "active" ? `Next: ${tpl?.name ?? "—"} · ${run?.next_at ? csDate(run.next_at) : "soon"}` : st === "paused" ? "Paused for this client" : st === "excluded" ? "Left out for this client" : st === "done" ? `Done${run?.last_sent_at ? ` · last ${csDate(run.last_sent_at)}` : ""}${q.repeat && left != null ? ` · again after ${q.audience?.quiet_days} days without contact` : ""}` : left ? `Starts after ${q.audience?.quiet_days} days without contact — in ${left} day${left === 1 ? "" : "s"}` : "Starts with the next run"}
                          {run?.to_emails?.length ? ` · to ${run.to_emails.join(", ")}` : ""}</small>
                      </span>
                      <span className="csa-run-a">
                        {st === "active" && <button type="button" className="csa-ghost" onClick={() => putRun(q.id, c.id, { status: "paused" }, `${q.name} paused for ${c.name}`)}>Pause</button>}
                        {(st === "paused" || st === "excluded" || st === "done") && <button type="button" className="csa-ghost" onClick={() => putRun(q.id, c.id, { status: "active", manual: true, ...(st === "done" ? { step: 0, next_at: new Date().toISOString(), started_at: new Date().toISOString() } : {}) }, `${q.name} running for ${c.name}`)}>{st === "done" ? "Start again" : "Resume"}</button>}
                        <button type="button" className={`csa-ibtn ${recEdit?.seq === q.id ? "is-on" : ""}`} title="Who it goes to (this client)" aria-label="Who it goes to"
                          onClick={() => setRecEdit(recEdit?.seq === q.id ? null : { seq: q.id, value: run?.to_emails?.join(", ") ?? "" })}><CsIco n="users" s={13} /></button>
                        {(st === "active" || st === "waiting") && <button type="button" className="csa-ibtn is-x" title="Leave this client out" aria-label="Leave this client out" onClick={() => putRun(q.id, c.id, { status: "excluded" }, `${c.name} left out of ${q.name}`)}><CsIco n="x" s={13} /></button>}
                      </span>
                      {recEdit?.seq === q.id && (
                        <div className="csa-rec">
                          <input className="csa-in" autoFocus value={recEdit.value} onChange={(e) => setRecEdit({ seq: q.id, value: e.target.value })}
                            placeholder={`Default: ${q.recipients === "all" ? "all contacts" : q.recipients === "billing" ? "the billing contact" : "the main contact"}`}
                            onKeyDown={(e) => { if (e.key === "Escape") setRecEdit(null); if (e.key === "Enter") (e.currentTarget.nextElementSibling as HTMLButtonElement)?.click(); }} />
                          <button type="button" className="csa-primary" onClick={() => {
                            const list = recEdit.value.split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /@/.test(x));
                            putRun(q.id, c.id, { to_emails: list.length ? list : null, ...(run ? {} : { status: "active", manual: !fits }) }, list.length ? `${c.name}: ${q.name} goes to ${list.join(", ")}` : `${c.name}: ${q.name} goes to the usual contacts`);
                            setRecEdit(null);
                          }}>Save</button>
                          <small>E-mails, separated by commas — empty: {q.recipients === "all" ? "all its contacts" : q.recipients === "billing" ? "its billing contact" : "its main contact"}</small>
                        </div>
                      )}
                    </li>
                  );
                })}</ul> : <p className="csa-empty">No automatic e-mails for {c.name} yet.</p>}
                {others.length > 0 && (
                  <div className="csa-inline-add">
                    <Select size="sm" value="" onChange={(v) => v && putRun(v, c.id, { status: "active", manual: true, step: 0, next_at: new Date().toISOString() }, `${c.name} added to ${others.find((q) => q.id === v)?.name}`)}
                      placeholder="Add to a sequence…" options={others.map((q) => ({ value: q.id, label: q.name, hint: q.active ? undefined : "off" }))} />
                  </div>
                )}
              </>, <button type="button" className="csa-link" onClick={() => { setOpenId(null); setTab("followups"); }}>Set up sequences</button>, "blue")}

              {sec.key === "products" && card("repeat", "Signed products", lines.length ? (
                <ul className="csa-prods">
                  {lines.map((l) => { const t = csRenewalOf(l, (l.contract_tracking_id || l.tracking_id) ? base?.terms[l.contract_tracking_id || l.tracking_id] : null); return (
                    <li key={l.id} className={t && t.left < 90 ? "is-soon" : ""}>
                      <span className="csa-prods-ico"><CsIco n={l.recurring ? "repeat" : "check"} s={14} /></span>
                      <span className="csa-prods-m"><b>{l.name}</b><small>{l.recurring ? "Recurring" : "One-off"}{t ? ` · ${t.kind === "anniversary" ? "anniversary" : l.auto_renew || t.kind === "deal" ? "renews" : "ends"} ${dShort(t.end)}` : ""}{t?.kind === "deal" ? " · from the deal's contract" : ""}</small></span>
                      {t && <em>in {t.left} d</em>}
                      <b className="csa-prods-v">{csMoney(l.recurring ? lineAnnual(l) : lineOneTime(l))}{l.recurring ? <small>/yr</small> : null}</b>
                    </li>
                  ); })}
                </ul>
              ) : <p className="csa-empty">No signed products.</p>, <span className="csa-mute">{lines.length} active · {c.arr ? `${csShort(c.arr)} a year` : "nothing recurring"}</span>)}

              {sec.key === "upsells" && card("trend", "Opportunities", notReady ? <CsLocked what="Upsell planning" /> : myUps.length ? (
                <div className="csa-ups">{myUps.map((u, i) => <UpsellCard key={u.id} u={u} i={i} clientName={UPSELL_STATUSES.find((x) => x.key === u.status)?.label} ownerName={pName(u.owner_id) || undefined} onOpen={() => setEdit(u)} />)}</div>
              ) : <p className="csa-empty">Nothing noted. What could {c.name} buy next?</p>,
              <button type="button" className="csa-link" disabled={!ready} onClick={() => setEdit({ client_id: c.id, kind: "product", status: "idea", owner_id: c.primary })}><CsIco n="plus" s={12} />New upsell</button>, "violet")}

              {sec.key === "revenue" && card("euro", "Revenue movements", (
                <ul className="csa-evs">{myEvs.map((e) => (
                  <li key={e.id} className={`is-${e.kind}`}><span className="csa-ev-k">{e.kind}</span><small>{e.reason ?? "—"} · {csDate(e.event_date)}</small><b>{e.kind === "expansion" ? "+" : "−"}{csMoney(Math.abs(e.amount))}</b></li>
                ))}</ul>
              ), undefined, "blue")}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const COLS: Record<CsColKey, { label: string; w: string; fields: string[]; sortKey: string | null; cell: (c: CsClient) => ReactNode }> = {
    priority: { label: "Priority", w: "minmax(104px, 1fr)", fields: ["priority"], sortKey: "priority", cell: (c) => (
      <span className="csa-cell" onClick={(e) => e.stopPropagation()}><CsPriPick value={c.priority} disabled={!ready} days={cs?.settings.priority_cadence} onPick={(p) => setPri([c.id], p)} /></span>
    ) },
    health: { label: "Health", w: "minmax(100px, 1fr)", fields: ["health"], sortKey: "health", cell: (c) => (
      c.health ? <span className={`csa-health is-${c.health}`} title={CS_REASONS.find((r) => r.key === healthOf(c.id)?.reason)?.label ?? healthOf(c.id)?.note ?? undefined}><i />{HEALTH_TONE[c.health]}</span> : <span className="csa-dash">Not set</span>
    ) },
    contact: { label: "Last contact", w: "minmax(140px, 1.3fr)", fields: ["contact", "needs"], sortKey: "contact", cell: (c) => <span className="csa-cell is-cad"><CsCadence c={c} /></span> },
    owners: { label: "Owners", w: "minmax(86px, 1fr)", fields: ["owners"], sortKey: null, cell: (c) => (
      c.owners.length ? <span className="csa-avs" title={c.owners.map(pName).join(", ")}>{c.owners.slice(0, 3).map((o) => <CsAvatar key={o} id={o} name={pName(o)} tone={csTone(o)} size={28} />)}{c.owners.length > 3 && <i>+{c.owners.length - 3}</i>}</span>
        : ready ? <span className="csa-tag is-gold">No owner</span> : <span className="csa-dash">—</span>
    ) },
    renewal: { label: "Renewal", w: "minmax(92px, 1fr)", fields: ["renewal", "renewIn"], sortKey: "renewal", cell: (c) => (
      c.ren ? <span className={`csa-two-l ${c.ren.left <= 90 ? "is-hot" : ""}`}><b>{c.ren.end.toLocaleDateString("en-GB", { month: "short", year: "2-digit" })}</b><small>in {c.ren.left} d</small></span> : <span className="csa-dash">—</span>
    ) },
    arr: { label: "ARR", w: "minmax(80px, 1fr)", fields: ["arr"], sortKey: "arr", cell: (c) => (c.arr ? <b className="csa-num">{csShort(c.arr)}</b> : <span className="csa-dash">—</span>) },
    upsell: { label: "Open upsell", w: "minmax(96px, 1fr)", fields: ["upsValue", "upsells"], sortKey: "upsValue", cell: (c) => (
      c.ups ? <span className="csa-two-l is-up"><b>{csShort(c.upsValue)}</b><small>{c.ups} open</small></span> : <span className="csa-dash">—</span>
    ) },
    products: { label: "Products", w: "minmax(150px, 1.2fr)", fields: ["products"], sortKey: null, cell: (c) => {
      const xs = prodNames(c);
      return xs.length ? <span className="csa-tags">{xs.map((n) => <i key={n}>{n}</i>)}</span> : <span className="csa-dash">—</span>;
    } },
    cadence: { label: "Cadence", w: "minmax(88px, 1fr)", fields: ["cadence"], sortKey: "cadence", cell: (c) => <span className="csa-two-l"><b>{c.cadence} d</b><small>{cs?.cadence[c.id] ? "its own" : c.priority ? "by priority" : "default"}</small></span> },
  };
  /** an account opens beside the list (half and half); the list keeps its name, health and last contact */
  const side = tab === "accounts" && !!open;
  const colDefs = cols.filter((k) => COLS[k] && (!side || k === "health" || k === "contact")).map((k) => ({ key: k, ...COLS[k] }));
  const gridCols = side ? `minmax(190px, 1.6fr) ${colDefs.map((c) => c.w).join(" ")} 40px` : `minmax(230px, 1.7fr) ${colDefs.map((c) => c.w).join(" ")} 112px`;
  const dropCol = (on: CsColKey, after: boolean) => {
    if (!dragCol || dragCol === on) return;
    const next = cols.filter((x) => x !== dragCol);
    next.splice(next.indexOf(on) + (after ? 1 : 0), 0, dragCol);
    saveCols(next);
  };
  const headDrag = (k: CsColKey) => ({
    draggable: true,
    onDragStart: (e: RDragEvent) => { setDragCol(k); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", k); } catch { /* */ } },
    onDragEnd: () => { setDragCol(null); setDragOver(null); },
    onDragOver: (e: RDragEvent) => {
      if (!dragCol) return;
      e.preventDefault(); e.dataTransfer.dropEffect = "move";
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      if (dragOver?.key !== k || dragOver.after !== after) setDragOver({ key: k, after });
    },
    onDrop: (e: RDragEvent) => { e.preventDefault(); if (dragOver) dropCol(k, dragOver.after); setDragCol(null); setDragOver(null); },
  });
  const subOf = (c: CsClient) => {
    const xs = prodNames(c);
    return xs.length ? xs.join(" · ") : c.typeId ? projTypes.find((t) => t.id === c.typeId)?.name ?? "No products" : "No products";
  };

  /** What the bar at the bottom does to the picked accounts. */
  const pickedRows = () => list.filter((c) => bulk.has(c.id));
  const bulkActions: BulkAction[] = [
    { key: "owner", label: "Add owner", avatars: true, disabledReason: !ready ? NEEDS_CS : undefined,
      icon: <CsIco n="users" s={14} />, options: cat.pickable.map((p) => ({ value: p.id, label: p.name })),
      run: async (v) => {
        if (!v) return null;
        const rows = pickedRows();
        for (const c of rows) { const e = await setClientOwners(c.id, [...new Set([...c.owners, v])], c.primary ?? v); if (e) return e; }
        reload(); bulk.clear();
        return { done: `${pName(v)} now looks after ${rows.length} account${rows.length === 1 ? "" : "s"}` };
      } },
    { key: "priority", label: "Priority", disabledReason: !ready ? NEEDS_CS : undefined, icon: <CsIco n="star" s={14} />,
      options: [...CS_PRIORITIES.map((p) => ({ value: p.key, label: p.label, hint: `every ${cs?.settings.priority_cadence[p.key] ?? p.days} days` })), { value: "__none", label: "No priority", hint: "the default cadence" }],
      run: async (v) => { const ids = bulk.ids; await setPri(ids, v === "__none" ? null : (v as CsPriority)); bulk.clear(); return { done: `${ids.length} account${ids.length === 1 ? "" : "s"} updated` }; } },
    { key: "health", label: "Health", disabledReason: notReady ? NEEDS_CS : undefined, icon: <CsIco n="heart" s={14} />,
      options: (["green", "amber", "red"] as CsHealthStatus[]).map((h) => ({ value: h, label: HEALTH_TONE[h] })),
      run: async (v) => { const ids = bulk.ids; for (const id of ids) await setHealth(id, { status: v as CsHealthStatus }); bulk.clear(); return { done: `${ids.length} account${ids.length === 1 ? "" : "s"} set to ${HEALTH_TONE[v as CsHealthStatus]}` }; } },
    { key: "tasks", label: "Follow-ups", icon: <CsIco n="task" s={14} />,
      run: async () => {
        const rows = pickedRows();
        for (const c of rows) { const e = await createClientFollowUp(c.id, `Get in touch with ${c.name}${c.days == null ? " (no contact logged yet)" : ` (${c.days} days since last contact)`}`, c.primary ?? cat.me, `cs-contact:${c.id}`); if (e) return e; }
        bulk.clear();
        return { done: `${rows.length} follow-up${rows.length === 1 ? "" : "s"} added to the owners' desks` };
      } },
    { key: "export", label: "Export", icon: <CsIco n="page" s={14} />, run: () => { exportAccounts(pickedRows()); return { done: "Exported to Excel" }; } },
  ];

  const accountsTab = () => (
    <div className={`csa-acc ${side ? "is-split" : ""}`}>
      <div className="csa-acc-l">
      <FilterChips fields={fields} view={view} onView={setView} onEdit={() => setFiltersTick((x) => x + 1)} shown={list.length} total={clients.length} noun={["account", "accounts"]} />
      {acView === "products" ? (
        <CsOfferMatrix rows={list} onOpen={(id) => openAccount(id)} say={say}
          onCampaign={(o: CsOffering, has: boolean) => {
            setFuCmd({ k: "camp", n: Date.now(), name: `${has ? "Clients with" : "Clients without"} ${o.name}`, audience: { offers: [{ id: o.id, has }] } });
            setOpenId(null); setTab("followups");
          }} />
      ) : <>

      <div className="cx-table-wrap csa-wrap">
        <div className={`cx-table csa-table ${dragCol ? "is-dragging" : ""}`} ref={listRef} role="grid" aria-rowcount={list.length} style={{ ["--cols" as any]: gridCols }}>
          <div className="cx-tr is-head csa-tr" role="row">
            <span className="csa-h-acc" role="columnheader"><BulkCheck on={bulk.allOn} partial={bulk.someOn} onToggle={bulk.toggleAll} label="Select every account shown" /><ColumnHead label="Account" view={view} onView={setView} rows={searched} fields={[fOf("name")]} sortKey="name" /></span>
            {colDefs.map((c) => (
              <span key={c.key} role="columnheader" {...headDrag(c.key)} title="Click to sort or filter · drag to move"
                className={`ch-cell csa-h ${dragCol === c.key ? "is-dragging" : ""} ${dragOver?.key === c.key && dragCol !== c.key ? (dragOver.after ? "is-over-r" : "is-over-l") : ""}`}>
                <i className="csa-grip" aria-hidden="true"><svg viewBox="0 0 8 14"><circle cx="2" cy="2" r="1.2" /><circle cx="6" cy="2" r="1.2" /><circle cx="2" cy="7" r="1.2" /><circle cx="6" cy="7" r="1.2" /><circle cx="2" cy="12" r="1.2" /><circle cx="6" cy="12" r="1.2" /></svg></i>
                <ColumnHead label={c.label} view={view} onView={setView} rows={searched} fields={c.fields.map(fOf)} sortKey={c.sortKey} />
              </span>
            ))}
            <span role="columnheader" />
          </div>
          {list.map((c, i) => (
            <div key={c.id} data-row data-id={c.id} role="row" tabIndex={0} aria-selected={openId === c.id}
              className={`cx-tr csa-tr ${openId === c.id ? "is-open" : ""} ${bulk.has(c.id) ? "is-sel" : ""} ${bulk.active ? "is-selecting" : ""}`}
              style={{ ["--i" as any]: Math.min(i, 14) }}
              onClick={(e) => { if (bulk.active || e.shiftKey || e.metaKey || e.ctrlKey) bulk.toggle(c.id, e.shiftKey); else openAccount(c.id); }} onKeyDown={(e) => rowKey(e, c.id)}>
              <span className="cx-td-name csa-td-acc">
                <span className="csa-av-wrap">
                  <CompanyLogo name={c.name} website={c.website} className="cx-av is-sm" />
                  <BulkCheck on={bulk.has(c.id)} onToggle={(e) => bulk.toggle(c.id, e.shiftKey)} label={`Select ${c.name}`} />
                </span>
                <span className="cx-id"><b title={c.name}>{c.name}</b><small title={subOf(c)}>{subOf(c)}</small></span>
                {c.ups > 0 && !cols.includes("upsell") && <em className="csa-tag is-violet" title={`${c.ups} open upsell${c.ups === 1 ? "" : "s"}`}><CsIco n="trend" s={10} />{csShort(c.upsValue)}</em>}
              </span>
              {colDefs.map((cd) => <span key={cd.key} className={`csa-td is-${cd.key}`}>{cd.cell(c)}</span>)}
              <span className="csa-td-act" onClick={(e) => e.stopPropagation()}>
                <button type="button" className="csa-rbtn" title="Log a call" aria-label={`Log a call with ${c.name}`} onClick={() => quickLog(c)}><CsIco n="phone" s={13} /></button>
                <button type="button" className="csa-rbtn" title="Add a follow-up task" aria-label={`Add a follow-up for ${c.name}`} onClick={() => doTask(c)}><CsIco n="task" s={13} /></button>
                <svg className="cx-go" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" onClick={() => openAccount(c.id)}><path d="M9 6l6 6-6 6" /></svg>
              </span>
            </div>
          ))}
          {!list.length && (
            <div className="cx-none csa-none">
              <b>{!clients.length ? (scope === "mine" ? "You don't look after any account yet" : "No clients yet") : q ? `Nothing matches “${q}”` : "No account matches these filters"}</b>
              <span>{!clients.length ? (scope === "mine" ? "Pick Everyone's accounts in the owner menu, select some and assign yourself." : "Clients show here once you have some.") : "Try another search or change the filters."}</span>
              {(view.conds.length > 0 || q) && <button type="button" className="csa-ghost" onClick={() => { setView({ ...view, conds: [] }); setQ(""); }}>Show all accounts</button>}
            </div>
          )}
        </div>
      </div>
      <BulkBar look="mod" count={bulk.ids.length} noun={["account", "accounts"]} actions={bulkActions} onClear={bulk.clear}
        onSelectAll={bulk.toggleAll} allOn={bulk.allOn} total={list.length} />
      </>}
      </div>
      {side && open && accountModal(open, true)}
    </div>
  );

  const upsellsTab = () => (
    <CsPanel icon="trend" title="Upsell planning" sub={upView === "pipeline" ? "Every open opportunity, by stage" : "What each client has, and what we could sell them next"} tone="violet"
      right={<span className="csx-badge is-violet">{csShort(openUps.reduce((t, u) => t + u.est_value, 0))}/yr open</span>}>
      {notReady ? <CsLocked what="Upsell planning" /> : upView === "matrix" ? (
        <div className="csx-matrix-wrap">
          <table className="csx-matrix">
            <thead><tr><th>Client</th>{items.map((it) => <th key={it.key} title={it.name}><span>{it.name}</span><i>{it.kind === "product" ? "product" : "service"}</i></th>)}</tr></thead>
            <tbody>
              {matrixRows.map((c) => (
                <tr key={c.id}>
                  <th><button type="button" className="csx-mx-c" onClick={() => { setTab("accounts"); openAccount(c.id); }}><CompanyLogo name={c.name} website={c.website} className="cx-av csx-logo is-xs" />{c.name}</button></th>
                  {items.map((it) => {
                    const has = it.kind === "product" && c.lines.some((l) => isActive(l) && l.product_id === it.id);
                    const up = upsells.find((u) => u.client_id === c.id && (it.kind === "product" ? u.product_id === it.id : u.service_id === it.id));
                    return (
                      <td key={it.key}>
                        {has ? <span className="csx-mx-has" title="Already has it"><CsIco n="check" s={12} /></span>
                          : up ? <button type="button" className={`csx-mx-up is-${UPS_TONE[up.status]}`} onClick={() => setEdit(up)} title={`${up.title} · ${up.status}`}>{UPSELL_STATUSES.find((x) => x.key === up.status)?.label}</button>
                          : <button type="button" className="csx-mx-add" disabled={!ready} onClick={() => quickUpsell(c, it)} title={`Note ${it.name} as an upsell for ${c.name}`}><CsIco n="plus" s={12} /></button>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {!matrixRows.length && <p className="csx-none">No clients with products yet.</p>}
          <p className="csx-legend"><span className="csx-mx-has"><CsIco n="check" s={10} /></span>has it <span className="csx-mx-up is-slate">Idea</span>upsell noted <span className="csx-mx-add"><CsIco n="plus" s={10} /></span>click to note one</p>
        </div>
      ) : (
        <div className="csx-board">
          {UPSELL_STATUSES.map((st) => {
            const xs = upsells.filter((u) => u.status === st.key);
            return (
              <div key={st.key} className={`csx-col is-${UPS_TONE[st.key]}`}>
                <div className="csx-col-h"><i />{st.label}<em>{xs.length}</em><span>{csShort(xs.reduce((t, u) => t + u.est_value, 0))}</span></div>
                {xs.map((u, i) => <UpsellCard key={u.id} u={u} i={i} clientName={nameOf(u.client_id)} ownerName={pName(u.owner_id) || undefined} onOpen={() => setEdit(u)} />)}
                {st.key === "idea" && (
                  <div className="csx-col-add">
                    <Select size="sm" value="" onChange={(v) => v && setEdit({ client_id: v, kind: "product", status: "idea", owner_id: all.find((c) => c.id === v)?.primary ?? null })}
                      placeholder="+ New upsell for…" searchable options={clients.map((c) => ({ value: c.id, label: c.name }))} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </CsPanel>
  );

  const exportAccounts = (from: CsClient[] = list) => {
    const rows = from.map((c) => [c.name, c.priority ? CS_PRIORITIES.find((p) => p.key === c.priority)?.label ?? "" : "", c.health ? HEALTH_TONE[c.health] : "", c.days, c.last ? { date: String(c.last).slice(0, 10) } : null, c.cadence,
      c.owners.map(pName).join(", "), c.ren ? { date: isoDay(c.ren.end) } : null, c.ren?.left ?? null, Math.round(c.arr), c.ups, Math.round(c.upsValue), prodNames(c).join(", ")]);
    const blob = tableToXlsx({ columns: [{ label: "Account" }, { label: "Priority" }, { label: "Health" }, { label: "Days since contact", format: "number" }, { label: "Last contact", format: "date" }, { label: "Contact every (days)", format: "number" },
      { label: "Owners" }, { label: "Next renewal", format: "date" }, { label: "Renews in (days)", format: "number" }, { label: "ARR", format: "money" }, { label: "Open upsells", format: "number" }, { label: "Open upsell value", format: "money" }, { label: "Products" }], rows }, "Accounts");
    downloadBlob(blob, `customer-success-accounts-${todayIso()}.xlsx`);
    say(`${from.length} account${from.length === 1 ? "" : "s"} exported`);
  };
  const ren90Value = ren90.reduce((t, x) => t + lineAnnual(x.l), 0);
  /** Every figure the top row can show; each person picks up to six (Choose the figures, ⇄ on a card). */
  const needN = clients.filter(needsContact).length;
  const riskRows = clients.filter((c) => c.health === "red" || c.health === "amber");
  const touched30 = clients.filter((c) => c.days != null && c.days <= 30).length;
  const openUpsV = openUps.reduce((t, u) => t + u.est_value, 0);
  const KPIS: { key: string; label: string; icon: keyof typeof CSI; v: string; sub: string | null; bar?: number | null; freeze?: boolean }[] = [
    { key: "arr", label: "ARR signed", icon: "euro", v: loading ? "…" : csShort(arrNow), sub: growth != null ? `${growth >= 0 ? "+" : ""}${csPct(growth)} vs. the start of ${year}` : `${clients.filter((c) => c.arr > 0).length} recurring accounts`, bar: initial > 0 ? Math.min(100, (arrNow / Math.max(initial, arrNow)) * 100) : null },
    { key: "nrr", label: "NRR", icon: "repeat", v: nrr == null ? "—" : csPct(nrr), sub: snap ? `Base ${csShort(initial)} · fixed ${csDate(snap.taken_at)}` : null, bar: nrr == null ? null : Math.min(100, nrr), freeze: !snap },
    { key: "expansion", label: "Expansion", icon: "trend", v: csShort(expansion), sub: initial > 0 && expansion > 0 ? `+${csPct((expansion / initial) * 100)} of the base` : `${openUps.length} open upsell${openUps.length === 1 ? "" : "s"} · ${csShort(openUpsV)}` },
    { key: "churn", label: "Churn rate", icon: "down", v: churnRate == null ? "—" : csPct(churnRate), sub: churn > 0 ? `${csShort(churn)} lost${contraction ? ` · ${csShort(contraction)} smaller` : ""}` : "Nothing lost this year" },
    { key: "renewals", label: "Renewals · 90 days", icon: "cal", v: csShort(ren90Value), sub: ren90.length ? `${ren90.length} product${ren90.length === 1 ? "" : "s"} · next ${ren90[0].t!.end.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : "Nothing renews soon" },
    { key: "accounts", label: "Accounts", icon: "users", v: loading ? "…" : String(clients.length), sub: `${clients.filter((c) => c.owners.length).length} with an owner` },
    { key: "needs", label: "Needs contact", icon: "phone", v: loading ? "…" : String(needN), sub: clients.length ? `${Math.round((needN / clients.length) * 100)}% past their cadence` : null, bar: clients.length ? (needN / clients.length) * 100 : null },
    { key: "touched", label: "Contacted · 30 days", icon: "check", v: clients.length ? `${Math.round((touched30 / clients.length) * 100)}%` : "—", sub: `${touched30} of ${clients.length} accounts`, bar: clients.length ? (touched30 / clients.length) * 100 : null },
    { key: "risk", label: "At risk", icon: "alert", v: loading ? "…" : String(riskRows.length), sub: riskRows.length ? `${csShort(riskRows.reduce((t, c) => t + c.arr, 0))} ARR on watch or at risk` : "Everyone looks healthy" },
    { key: "upsells", label: "Open upsells", icon: "trend", v: csShort(openUpsV), sub: `${openUps.length} opportunit${openUps.length === 1 ? "y" : "ies"}` },
    { key: "orphans", label: "No owner", icon: "users", v: ready ? String(clients.filter((c) => !c.owners.length).length) : "—", sub: "Accounts nobody looks after" },
  ];
  const kpiOf = (k: string) => KPIS.find((x) => x.key === k);
  const slots = kpiSlots.filter((k) => kpiOf(k));
  return (
    <div className="csx cs3 cs4 cl cl-ov fh cl-mod cs-mod" ref={fhRef} onPointerMove={fhMove} onPointerLeave={fhLeave}>
      <header className={`cl-bar cs4-bar csa-bar ${tab === "followups" ? "is-fu" : ""}`}>
        <div className="cl-bar-left">
          <h1 className="cl-title">Customer success</h1>
        </div>
        {tab === "accounts" ? (
          <div className="cl-bar-tools csa-tools">
            <div className="cx-tools">
              <label className="cx-search">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
                <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search accounts…" aria-label="Search the accounts, owners or products" />
                {q ? <button type="button" onClick={() => setQ("")} aria-label="Clear"><svg className="x-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg></button> : null}
              </label>
              <FilterBar fields={fields} view={view} onView={setView} total={clients.length} shown={list.length} noun={["account", "accounts"]}
                saved={csSaved} onSaved={saveCsSaved} openSignal={filtersTick} />
            </div>
          </div>
        ) : tab === "followups" ? <div className="csa-fu-slot" ref={setFuSlot} /> : tab === "upsells" ? (
          <div className="cl-bar-tools csa-tools csa-up-tools">
            {/* Pipeline / Matrix: one sliding switch in the header (2026-11-29) */}
            <div className={`csa-upv ${upView === "matrix" ? "is-matrix" : ""}`} role="tablist" aria-label="Upsells view">
              <span className="csa-upv-knob" aria-hidden="true" />
              <button type="button" role="tab" aria-selected={upView === "pipeline"} className={upView === "pipeline" ? "is-on" : ""} onClick={() => setUpView("pipeline")}><CsIco n="cols" s={14} />Pipeline</button>
              <button type="button" role="tab" aria-selected={upView === "matrix"} className={upView === "matrix" ? "is-on" : ""} onClick={() => setUpView("matrix")}><CsIco n="grid" s={14} />Matrix</button>
            </div>
            <span className="csa-bar-sp" />
          </div>
        ) : <span className="csa-bar-sp" />}
        {tab !== "followups" && <CsOwnerPick value={scope === "mine" ? "__me" : owner} me={cat.me} people={cat.pickable}
          count={(id) => (!id ? all.length : all.filter((c) => c.owners.includes(id)).length)}
          onPick={(v) => { if (v === "__me") { setScope("mine"); setOwner(""); } else { setScope("all"); setOwner(v); } }} />}
        {/* List / Products: the accounts as a list, or what each client has — just the icons, between the people and the tabs */}
        {tab === "accounts" && (
          <div className={`csa-upv csa-acv ${acView === "products" ? "is-matrix" : ""}`} role="tablist" aria-label="Accounts view">
            <span className="csa-upv-knob" aria-hidden="true" />
            <button type="button" role="tab" aria-selected={acView === "list"} className={acView === "list" ? "is-on" : ""} onClick={() => pickAcView("list")} title="List" aria-label="List"><CsIco n="rows" s={16} /></button>
            <button type="button" role="tab" aria-selected={acView === "products"} className={acView === "products" ? "is-on" : ""} onClick={() => pickAcView("products")} title="Products — what each client has" aria-label="Products"><CsIco n="grid" s={16} /></button>
          </div>
        )}
        <nav className="csa-tabs is-named" role="tablist" aria-label="Customer success" ref={tabsRef} style={{ ["--vi" as any]: Math.max(0, TABS.findIndex((t) => t.key === tab)), ["--px" as any]: `${tabPill.x}px`, ["--pw" as any]: `${tabPill.w}px` }}>
          <span className="csa-tabs-pill" aria-hidden="true" />
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} aria-label={t.label} data-tip={t.label}
              className={tab === t.key ? "is-on" : ""} onClick={() => { if (t.key !== "accounts") setOpenId(null); setTab(t.key); }}>
              <CsIco n={t.icon} s={16} /><span>{t.short}</span>
            </button>
          ))}
        </nav>
        <div className="cl-actions">
          <ActionsMenu items={[
            { key: "fields", group: "Setup", label: "Columns", hint: "Choose and order the columns of the accounts list", icon: AM_ICON.fields, tone: "amber", shortcut: "F", onSelect: () => { setTab("accounts"); setColEdit(true); } },
            ...(snap ? [] : [{ key: "freeze", group: "Setup", label: `Freeze today's ARR as the ${year} base`, hint: "NRR and churn are measured against it", icon: AM_ICON.export, tone: "blue" as const, onSelect: freeze }]),
          ]} />
        </div>
      </header>

      {/* the portfolio figures — not on E-mails, which has its own */}
      {tab !== "followups" && <div className="cx-kpis cs4-kpis csa-kpis" style={{ ["--n" as any]: Math.max(1, slots.length) }}>
        {slots.map((k, i) => {
          const x = kpiOf(k)!;
          return (
            <div className={`cx-kpi tone-mint csa-kpi is-${x.key}`} key={`${i}-${x.key}`} style={{ ["--i" as any]: i }}>
              <span className="cx-kpi-top">
                <span className="cx-kpi-ico"><CsIco n={x.icon} s={15} /></span><span className="cx-kpi-k">{x.label}</span>
                <button type="button" className="cx-kpi-swap" aria-label="Change this figure" title="Change this figure"
                  onClick={(e) => { const b = (e.currentTarget.closest(".cx-kpi") as HTMLElement).getBoundingClientRect(); setSlotEdit({ i, top: b.bottom + 8, left: Math.max(8, Math.min(b.left, window.innerWidth - 328)) }); }}>
                  <CsIco n="repeat" s={13} />
                </button>
              </span>
              <b className="cx-kpi-v">{x.v}</b>
              {x.sub && <span className="cx-kpi-sub">{x.sub}</span>}
              {x.freeze && <button type="button" className="cs4-kpi-btn" disabled={!ready || loading} onClick={freeze}><CsIco n="lock" s={11} />Freeze today's ARR</button>}
              {x.bar != null && !x.freeze && <span className="cx-kpi-bar"><i style={{ width: `${Math.max(0, Math.min(100, x.bar))}%` }} /></span>}
            </div>
          );
        })}
        <div className="cx-kpi-edit">
          <button type="button" className={kpiEdit ? "is-on" : ""} onClick={() => setKpiEdit((v) => !v)} title="Choose the figures" aria-label="Choose the figures">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" /></svg>
          </button>
          {kpiEdit && (
            <>
              <div className="cx-kpi-scrim" onMouseDown={() => setKpiEdit(false)} />
              <div className="cx-kpi-pop csa-kpi-pop" role="dialog" aria-label="Choose the figures">
                <b>Figures on top</b>
                <small>Up to 6 cards — remembered for you. Use ⇄ on a card to swap it for another.</small>
                <div className="cx-kpi-opts">
                  {KPIS.map((k) => {
                    const on = slots.includes(k.key);
                    return (
                      <button type="button" key={k.key} className={on ? "is-on" : ""} disabled={!on && slots.length >= 6}
                        onClick={() => saveKpis(on ? slots.filter((x) => x !== k.key) : [...slots, k.key])}>
                        <i>{on && <CsIco n="check" s={11} />}</i>
                        <span className="cx-kpi-o-ico"><CsIco n={k.icon} s={14} /></span>{k.label}
                      </button>
                    );
                  })}
                </div>
                <button type="button" className="csa-kpi-reset" onClick={() => saveKpis(CS_KPI_DEFAULT)}>Back to the usual five</button>
              </div>
            </>
          )}
        </div>
      </div>}
      {slotEdit && slots[slotEdit.i] && (
        <>
          <div className="cx-kpi-scrim" onMouseDown={() => setSlotEdit(null)} />
          <div className="cx-slot-pop csa-slot-pop" style={{ top: slotEdit.top, left: slotEdit.left }} role="dialog" aria-label="Change this figure">
            <b>Card {slotEdit.i + 1}</b>
            <small>Pick what it shows.</small>
            <label><span>Shows</span>
              <Select value={slots[slotEdit.i]} onChange={(v) => { if (!v) return; saveKpis(slots.map((x, j) => (j === slotEdit.i ? v : x)).filter((x, j, arr) => arr.indexOf(x) === j)); }}
                options={KPIS.map((k) => ({ value: k.key, label: k.label, hint: slots.includes(k.key) && k.key !== slots[slotEdit.i] ? "already on top" : undefined }))} />
            </label>
            <div className="cx-slot-act">
              {slots.length > 1 && <button type="button" className="is-del" onClick={() => { saveKpis(slots.filter((_, j) => j !== slotEdit.i)); setSlotEdit(null); }}>Remove card</button>}
              <button type="button" className="is-ok" onClick={() => setSlotEdit(null)}>Done</button>
            </div>
          </div>
        </>
      )}

      <section className="cs4-sheet">
        {notReady && (
          <div className="csx-banner" role="note">
            <span className="csx-banner-ico"><CsIco n="lock" s={16} /></span>
            <div><b>Customer success isn't switched on yet</b><span>Run <code>17_customer_success.sql</code> in Supabase. Contact tracking and renewals already work from your clients; owners, health, QBRs, upsells and revenue movements need the new tables.</span></div>
          </div>
        )}
        {flash && <div className="csx-toast" role="status"><CsIco n="check" s={14} />{flash}</div>}

        {loading ? (
          <PageLoader label="Reading your portfolio" />
        ) : (
          <div className={`cs3-body cs4-body is-${tab}`} key={tab}>
            {tab === "accounts" ? accountsTab() : tab === "followups" ? (
              <CsFollowUps auto={auto} setAuto={setAuto} accounts={all} cs={cs} setCs={setCs} types={projTypes} people={cat.people} me={cat.me}
                say={say} cmd={fuCmd} onOpenClient={(id, fromReport) => openFromFollowUps(id, !!fromReport)} onSendDue={sendDue} onRunTasks={runNow} slot={fuSlot} />
            ) : upsellsTab()}
          </div>
        )}
      </section>
      {open && !side && createPortal(accountModal(open), document.body)}
      {colEdit && (
        <div className="dw-backdrop" onMouseDown={() => setColEdit(false)}>
          <div className="dw dw-narrow cx-coled" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Columns">
            <div className="dw-head">
              <div>
                <span className="dw-eyebrow">Configure</span>
                <h2 className="dw-title">Account list columns</h2>
              </div>
              <button className="dw-x" onClick={() => setColEdit(false)}>×</button>
            </div>
            <div className="dw-body">
              <div className="dw-sec">
                <p className="dw-sec-title">Columns in the list</p>
                <p className="dw-empty-hint" style={{ marginTop: 0 }}>Account is always first. Drag to reorder (here or on the list's headers), × to hide. Saved for you.</p>
                <div className="cf-cols">
                  <div className="cf-col cf-col-fixed"><span className="cf-col-grip">⋮⋮</span>Account<span className="cf-col-tag">fixed</span></div>
                  {colDefs.map((f) => (
                    <div key={f.key} className={`cf-col ${dragCol === f.key ? "is-dragging" : ""} ${dragOver?.key === f.key ? "is-over" : ""}`} draggable
                      onDragStart={(e) => { setDragCol(f.key); e.dataTransfer.effectAllowed = "move"; }}
                      onDragEnd={() => { setDragCol(null); setDragOver(null); }}
                      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; const r = e.currentTarget.getBoundingClientRect(); const after = e.clientY > r.top + r.height / 2; if (dragOver?.key !== f.key || dragOver.after !== after) setDragOver({ key: f.key, after }); }}
                      onDrop={(e) => { e.preventDefault(); if (dragOver) dropCol(f.key, dragOver.after); setDragCol(null); setDragOver(null); }}>
                      <span className="cf-col-grip">⋮⋮</span>
                      {f.label}
                      <button className="cf-col-x" onClick={() => saveCols(cols.filter((x) => x !== f.key))} aria-label={`Hide ${f.label}`}>×</button>
                    </div>
                  ))}
                </div>
                <div className="cf-col-add">
                  <Select value="" onChange={(v) => v && saveCols([...cols, v as CsColKey])} placeholder="+ Add column"
                    options={CS_COL_KEYS.filter((k) => !cols.includes(k)).map((k) => ({ value: k, label: COLS[k].label }))} />
                </div>
              </div>
              <div className="dw-sec">
                <button className="cx-col-reset" onClick={() => saveCols(CS_COL_DEFAULT)}>Reset to default columns</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {edit && <UpsellEditor initial={edit} clientName={nameOf(edit.client_id)} cat={cat} onClose={() => setEdit(null)} onSaved={upsert}
        onDeleted={(id) => setCs((d) => d ? { ...d, upsells: d.upsells.filter((x) => x.id !== id) } : d)} />}
    </div>
  );
}
