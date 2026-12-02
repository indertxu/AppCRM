/* =====================================================================
   BASE · Billing — one page for everything money-in:
     Invoices   — the issued ones: follow them up (unpaid, overdue, paid),
                  export them as XML (Facturae) for the billing system
     To invoice — what's still to go out: drafts (made by hand, or by the
                  system on the cutoff) and the work and shipments logged in
                  the calendar that aren't on an invoice yet
     Time     — what each person logged on each client in a month
   Base has no projects or types of work: anyone logs hours on a client in
   the calendar (the client's team says who may), and this is where they
   turn into invoices.
   ===================================================================== */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { phaseOf, type Phase } from "../../api/shipmentsApi";
import { supabase } from "../../../components/api/supabase";
import { usePageAccess } from "../../framework/pageAccess";
import { useAuth } from "../../../components/api/AuthProvider";
import InvoiceModal, { IC } from "./InvoiceModal";
import ExportModal from "./ExportModal";
import ReadyToSend from "./ReadyToSend";
import BillingAgent from "./agent/BillingAgent";
import BillingFlows from "./flows/BillingFlows";
import ActionsMenu, { AM_ICON } from "../../framework/ActionsMenu";
import { ColumnHead } from "../../framework/ColumnHead";
import {
  BulkBar, ColumnsEditor, FilterBar, FilterChips, applyView, emptyView, useSavedViews, useStoredView, type BulkAction, type FField, type FView,
} from "../companies/CompaniesPage";
import { loadPrefs, savePref } from "../companies/companiesApi";
import ClientLogo from "./ClientLogo";
import "../orbit/Orbit.css";
import {
  STATE_LABEL, mailDomain, autoTick, loadAutoSettings, nextCutoff, addDays, daysBetween, draftFor, fmtDate, fmtShort, hourlyRate, hrs, iso, linesFromWork, loadCatalog, loadClients,
  loadInvoices, loadInvoiceOpens, loadProjects, projectName, loadLines, loadPeople, loadSeller, markPaid, saveInvoice, setExpectedDate, loadUnbilled, loadWork, money, money0, nextNumber, round2, stateOf, todayIso,
  SELLER_EMPTY, type AutoSettings, type BClient, type BProject, type CatItem, type Draft, type InvState, type Invoice, type Person, type Seller, type WorkEntry,
} from "./billingApi";
import "./Billing.css";
import "./BillingModern.css";
import "./BillingModals.css";
import { PicOr } from "../../framework/avatars";

type View = "invoices" | "toinvoice" | "time" | "workflows" | "agent";

const Ico = ({ d, s = 16 }: { d: string; s?: number }) => (
  <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const V_ICON: Record<View, string> = {
  invoices: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5",
  toinvoice: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  time: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  workflows: "M5 3v6M5 15v6M5 9a3 3 0 0 0 3 3h8a3 3 0 0 1 3 3v6M19 3v6",
  agent: "M12 8V4H8M4 12a8 8 0 0 1 8-8M8 14h.01M16 14h.01M5 10h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z",
};
const V_LABEL: Record<View, string> = { invoices: "Invoiced", toinvoice: "To invoice", time: "Logged", workflows: "Workflows", agent: "Agent" };
/* BASE: "Logged" (was "Time") — what was logged for clients in the Calendar: hours of a service, or products shipped. */
// BASE 2026-11-30 · "To invoice" is the first tab, so it opens by default (?view=invoices still opens Invoiced)
const viewOf = (v: string | null): View => (v === "invoices" || v === "invoiced" ? "invoices" : v === "time" ? "time" : v === "workflows" ? "workflows" : v === "agent" ? "agent" : "toinvoice");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
const HUE = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const Avatar = ({ name, size = 26, square }: { name: string; size?: number; square?: boolean }) => (
  <span className={`bz-av ${square ? "is-sq" : ""}`} title={name} style={{ width: size, height: size, fontSize: size * 0.38, ["--h" as string]: HUE(name) }}>{square ? initials(name) : <PicOr name={name}>{initials(name)}</PicOr>}</span>
);

export default function BillingPage() {
  const { search } = useLocation();
  const navigate = useNavigate();
  const { session } = useAuth();
  const me = session?.user?.id ?? null;
  const access = usePageAccess();
  /** Sees everyone's time (boss, or "Everyone" on Management › Billing); otherwise only their own. */
  const full = access.isSuper || access.panel("management.billing") === "all" || (access.level ?? "") === "boss";

  const [view, setView] = useState<View>(() => viewOf(new URLSearchParams(search).get("view")));
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [projects, setProjects] = useState<BProject[]>([]);
  /** Per invoice: the contracts / projects it opened for its client (138). */
  const [opened, setOpened] = useState<Record<string, Opened>>({});
  const [clients, setClients] = useState<BClient[]>([]);
  const [catalog, setCatalog] = useState<CatItem[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [seller, setSeller] = useState<Seller>(SELLER_EMPTY);
  const [unbilled, setUnbilled] = useState<WorkEntry[] | null>(null);
  const [open, setOpen] = useState<Draft | null>(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);
  /** When invoices are made (sql 104); null = not set up in the database yet. */
  const [auto, setAuto] = useState<AutoSettings | null>(null);
  /** The invoices going out as XML (null: the export window is closed). */
  const [exporting, setExporting] = useState<Invoice[] | null>(null);
  /** BASE 2026-12-01 · "Send invoices": every draft checked by rules, sent in one go. */
  const [sending, setSending] = useState(false);
  // the billing agent's "Review & send": only its ready drafts, from its mailbox
  const [sendIds, setSendIds] = useState<string[] | null>(null);
  const [sendBox, setSendBox] = useState<string | null>(null);
  /** Each list: its filters / sort (remembered here), its saved views and its columns (kept with your profile). */
  const [invView, setInvView] = useStoredView("bz.inv.view", emptyView([{ key: "issue_date", dir: "desc" }]));
  const [toView, setToView] = useStoredView("bz.to.view", emptyView([{ key: "date", dir: "desc" }]));
  const [invSaved, setInvSaved] = useSavedViews("billingInvViews");
  const [toSaved, setToSaved] = useSavedViews("billingToViews");
  const [invCols, setInvCols] = useState<string[]>(INV_COLS_DEFAULT);
  const [toCols, setToCols] = useState<string[]>(TO_COLS_DEFAULT);
  const [colsOpen, setColsOpen] = useState(false);
  const [filtersTick, setFiltersTick] = useState(0);
  /** Picked invoices (Export XML takes these, or every one shown). */
  const [sel, setSel] = useState<Set<string>>(new Set());
  /** To invoice: everything, or only one stage. */
  const [stage, setStage] = useState<Stage | "all">("all");
  /* ---------- Time: one month of work (hours) or shipments (units), by person, client or product ---------- */
  const [tAnchor, setTAnchor] = useState(() => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), 1); });
  const [tMode, setTModeS] = useState<TMode>(() => { try { return localStorage.getItem("bz.time.mode") === "units" ? "units" : "hours"; } catch { return "hours"; } });
  const setTMode = (m: TMode) => { setTModeS(m); if (!groupFits(m, tGroup)) setTGroup("person"); try { localStorage.setItem("bz.time.mode", m); } catch { /* ignore */ } };
  // BASE 2026-11-29: a stored "by product" must not open Hours (nor "by service" Products) — it showed a broken table until you switched modes
  const [tGroup, setTGroupS] = useState<TGroup>(() => {
    try {
      const g = localStorage.getItem("bz.time.group"); const m: TMode = localStorage.getItem("bz.time.mode") === "units" ? "units" : "hours";
      const ok = g === "client" || g === "product" || g === "service" ? g : "person";
      return groupFits(m, ok) ? ok : "person";
    } catch { return "person"; }
  });
  const setTGroup = (g: TGroup) => { setTGroupS(g); try { localStorage.setItem("bz.time.group", g); } catch { /* ignore */ } };
  const [tAll, setTAll] = useState<WorkEntry[] | null>(null);
  const [timeView, setTimeView] = useStoredView("bz.time.view", emptyView([{ key: "total", dir: "desc" }]));
  const [timeSaved, setTimeSaved] = useSavedViews("billingTimeViews");
  const [timeCols, setTimeCols] = useState<string[]>(TIME_COLS_DEFAULT);
  /** The pop-up: one row's month. */
  const [tOpen, setTOpen] = useState<TimeRow | null>(null);

  const reload = useCallback(async () => {
    try {
      const [inv, ub] = await Promise.all([loadInvoices(), loadUnbilled()]);
      setInvoices(inv); setUnbilled(ub); setErr(null);
      loadInvoiceOpens().then(setOpened).catch(() => {});
    } catch (e: any) { setErr(e?.message ?? String(e)); setInvoices((x) => x ?? []); setUnbilled((x) => x ?? []); }
  }, []);
  useEffect(() => {
    void reload();
    loadClients().then(setClients).catch(() => {});
    loadCatalog().then(setCatalog).catch(() => {});
    loadProjects().then(setProjects).catch(() => {});
    loadPeople().then(setPeople).catch(() => {});
    loadSeller().then(setSeller).catch(() => {});
    loadPrefs().then((p) => {
      if (Array.isArray(p.billingInvColumns) && p.billingInvColumns.length) setInvCols(p.billingInvColumns);
      if (Array.isArray(p.billingToColumns) && p.billingToColumns.length) setToCols(p.billingToColumns);
      if (Array.isArray(p.billingTimeColumns) && p.billingTimeColumns.length) setTimeCols(p.billingTimeColumns);
    }).catch(() => {});
    // a cutoff that's due and wasn't billed yet (the daily job may not have run): bill it now
    loadAutoSettings().then(async (a) => {
      setAuto(a);
      if (a?.auto_invoice && (await autoTick()) > 0) void reload();
    }).catch(() => {});
  }, [reload]);

  const go = (v: View) => {
    setView(v);
    const p = new URLSearchParams(window.location.search); p.set("view", v);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?${p}`);
  };
  const clientOf = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const nameOf = useCallback((id: string | null) => (id && clientOf.get(id)?.name) || "—", [clientOf]);
  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);
  const personOf = useCallback((id: string) => peopleById.get(id) ?? "Someone", [peopleById]);
  /** For the logos: a client's website (or its billing e-mail's domain). */
  const siteOf = useCallback((id: string | null, email?: string | null) => (id && clientOf.get(id)?.website) || mailDomain(email ?? ""), [clientOf]);

  /* ---------- open / new ---------- */
  /** An invoice as a Draft (to open it, or to change it from "Send invoices"). */
  const draftOf = async (inv: Invoice): Promise<Draft> => {
    const { lines, entryIds } = await loadLines(inv.id);
    return {
      id: inv.id, number: inv.number, client_id: inv.client_id ?? "", status: inv.status, issue_date: inv.issue_date,
      payment_days: inv.due_date ? Math.max(0, daysBetween(inv.issue_date, inv.due_date)) : 30, tax_rate: inv.tax_rate,
      notes: inv.notes, bill_to: inv.bill_to?.name ? inv.bill_to : (inv.client_id && clientOf.get(inv.client_id) ? { name: nameOf(inv.client_id) } : { name: "" }),
      lines, entry_ids: entryIds, sent_date: inv.sent_date, paid_date: inv.paid_date, source: inv.source, created_at: inv.created_at,
    };
  };
  const openInvoice = async (inv: Invoice) => setOpen(await draftOf(inv));
  /** "Send invoices" › Fix: change a draft and save it (lines, entries, notes, dates…), then reload. */
  const fixDraft = async (inv: Invoice, change: (d: Draft) => Draft) => { await saveInvoice(change(await draftOf(inv))); };
  const workLines = (entries: WorkEntry[], clientId: string | null) => {
    const c = clientId ? clientOf.get(clientId) : undefined;
    return linesFromWork(entries, people, catalog, hourlyRate(c, catalog), (pid) => projectName(projects, catalog, pid));
  };
  const newInvoice = async (clientId?: string, entries: WorkEntry[] = []) => {
    const c = clientId ? clientOf.get(clientId) : undefined;
    const d = draftFor(c, await nextNumber());
    if (entries.length) { d.lines = linesFromWork(entries, people, catalog, hourlyRate(c, catalog), (pid) => projectName(projects, catalog, pid)); d.entry_ids = entries.map((e) => e.id); }
    setOpen(d);
  };
  // links: /billing?invoice=<id> opens it, /billing?new=<clientId> starts one
  useEffect(() => {
    if (!invoices || !clients.length) return;
    const p = new URLSearchParams(search);
    const id = p.get("invoice"), nw = p.get("new");
    if (!id && !nw) return;
    p.delete("invoice"); p.delete("new");
    navigate({ search: p.toString() }, { replace: true });
    const inv = id ? invoices.find((i) => i.id === id) : null;
    if (inv) void openInvoice(inv);
    else if (nw) void newInvoice(nw === "1" ? undefined : nw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, invoices, clients.length]);

  /* ---------- Invoiced: the rows, searched and filtered ---------- */
  const today = todayIso();
  const cnameOf = useCallback((i: Invoice) => (nameOf(i.client_id) !== "—" ? nameOf(i.client_id) : i.bill_to?.name || "—"), [nameOf]);
  const drafts = useMemo(() => (invoices ?? []).filter((i) => i.status === "draft"), [invoices]);
  const invRows = useMemo<InvRow[]>(() => (invoices ?? []).filter((i) => i.status !== "draft").map((i) => ({ i, s: stateOf(i, today), client: cnameOf(i), op: opened[i.id] ?? null })), [invoices, today, cnameOf, opened]);
  const invShown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const hit = t ? invRows.filter((r) => r.i.number.toLowerCase().includes(t) || r.client.toLowerCase().includes(t)) : invRows;
    return applyView(hit, INV_FIELDS, invView);
  }, [invRows, q, invView]);

  /* ---------- To invoice: drafts and work not on an invoice, one list ---------- */
  const toRows = useMemo<ToRow[]>(() => {
    const out: ToRow[] = [];
    (invoices ?? []).filter((i) => i.status === "draft").forEach((i) => out.push({
      key: `d:${i.id}`, stage: i.source === "auto" ? "auto" : "manual", client: cnameOf(i), cid: i.client_id, number: i.number, date: i.issue_date,
      value: i.net, total: i.amount, hours: 0, units: 0, people: [], inv: i, op: opened[i.id] ?? null, note: i.notes ? i.notes.split("·")[0].trim() : i.bill_to?.email || "",
    }));
    const m = new Map<string, WorkEntry[]>();
    (unbilled ?? []).forEach((e) => { const g = m.get(e.client_id); if (g) g.push(e); else m.set(e.client_id, [e]); });
    m.forEach((es, cid) => {
      const c = clientOf.get(cid);
      const rate = hourlyRate(c, catalog);
      const work = es.filter((e) => e.kind === "client_work");
      const ships = es.filter((e) => e.kind === "shipment");
      const hours = round2(work.reduce((s, e) => s + e.hours, 0));
      const units = ships.reduce((s, e) => s + (e.quantity || 1), 0);
      const shipValue = ships.reduce((s, e) => s + (e.quantity || 1) * (e.unit_price || catalog.find((x) => x.kind === "product" && x.id === e.product_id)?.price || 0), 0);
      const value = round2(hours * rate + shipValue);
      const since = es.reduce((a, e) => (e.date < a ? e.date : a), es[0].date);
      out.push({
        key: `w:${cid}`, stage: "tobill", client: c?.name ?? "—", cid, number: "", date: since, value,
        total: round2(value * (1 + (c?.tax_rate ?? 21) / 100)), hours, units, people: Array.from(new Set(es.map((e) => e.user_id))), entries: es,
        note: [hours ? `${hrs(hours)}${rate ? ` × ${money(rate)}` : " · no rate"}` : "", units ? `${units} unit${units === 1 ? "" : "s"} shipped` : ""].filter(Boolean).join(" · "),
      });
    });
    return out;
  }, [invoices, unbilled, clientOf, catalog, cnameOf]);
  const toShown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const hit = toRows.filter((r) => (stage === "all" || r.stage === stage) && (!t || r.client.toLowerCase().includes(t) || r.number.toLowerCase().includes(t)));
    return applyView(hit, TO_FIELDS, toView);
  }, [toRows, stage, q, toView]);
  const pending = toRows.length;

  // Time: read the month when it's open (only your own entries unless you see everyone's)
  const tFrom = iso(tAnchor);
  const tTo = iso(new Date(tAnchor.getFullYear(), tAnchor.getMonth() + 1, 0));
  const meOnly = full ? null : me;
  useEffect(() => {
    if (view !== "time") return;
    let alive = true; setTAll(null);
    loadWork(tFrom, tTo).then((w) => { if (alive) setTAll(w.filter((e) => !meOnly || e.user_id === meOnly)); }).catch(() => alive && setTAll([]));
    return () => { alive = false; };
  }, [view, tFrom, tTo, meOnly]);
  const units = tMode === "units";
  /* products: where each shipment logged in the Calendar is (product tracking, SQL 165 shipments.entry_id) */
  const [shipOf, setShipOf] = useState<Map<string, Phase>>(new Map());
  useEffect(() => {
    if (!units || !tAll) return;
    const ids = tAll.filter((e) => e.kind === "shipment").map((e) => e.id);
    if (!ids.length) { setShipOf(new Map()); return; }
    let alive = true;
    (async () => {
      const m = new Map<string, Phase>();
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase.from("shipments").select("entry_id, status").in("entry_id", ids.slice(i, i + 200));
        if (error) break;
        ((data ?? []) as any[]).forEach((r) => { if (r.entry_id) m.set(String(r.entry_id), phaseOf(String(r.status))); });
      }
      if (alive) setShipOf(m);
    })();
    return () => { alive = false; };
  }, [units, tAll]);
  const productOf = useCallback((e: WorkEntry) => e.name?.replace(/^\d+\s*×\s*/, "") || catalog.find((x) => x.id === e.product_id)?.name || "Product", [catalog]);
  const tCtx = useMemo<TimeCtx>(() => ({
    units,
    amt: (e) => (units ? e.quantity || 1 : e.hours),
    fmtA: (n) => (units ? `${round2(n).toLocaleString("en-GB")} u` : hrs(n)),
    value: (e) => (units ? (e.quantity || 1) * (e.unit_price || catalog.find((x) => x.kind === "product" && x.id === e.product_id)?.price || 0) : e.hours * hourlyRate(clientOf.get(e.client_id), catalog)),
    personOf, cname: (id) => clientOf.get(id)?.name ?? "—", site: (id) => clientOf.get(id)?.website ?? "", productOf,
    svcOf: (pid) => projectName(projects, catalog, pid),
    ship: (e) => (e.kind === "shipment" ? shipOf.get(e.id) ?? null : null),
  }), [units, catalog, clientOf, personOf, productOf, projects, shipOf]);
  const tWork = useMemo(() => (tAll ? tAll.filter((e) => e.kind === (units ? "shipment" : "client_work")) : null), [tAll, units]);
  const timeRows = useMemo(() => (tWork ? buildTimeRows(tWork, tGroup, tCtx) : []), [tWork, tGroup, tCtx]);
  const timeFields = useMemo(() => TIME_FIELDS(tGroup, tCtx), [tGroup, tCtx]);
  const timeShown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const hit = t ? timeRows.filter((r) => r.name.toLowerCase().includes(t) || r.split.some((x) => x.name.toLowerCase().includes(t))) : timeRows;
    // a stored filter / sort on a column this mode doesn't have (e.g. Delivered, from Products) is left out, not applied
    const keys = new Set(timeFields.map((f) => f.key));
    const v = { ...timeView, conds: timeView.conds.filter((c) => keys.has(c.field)), sort: timeView.sort.filter((x) => keys.has(x.key)) };
    return applyView(hit, timeFields, v);
  }, [timeRows, q, timeFields, timeView]);
  const tMonth = `${MONTHS[tAnchor.getMonth()]} ${tAnchor.getFullYear()}`;

  const isList = view !== "workflows" && view !== "agent";
  const T = view === "invoices" ? 0 : view === "toinvoice" ? 1 : 2;
  const fields = ([INV_FIELDS, TO_FIELDS, timeFields] as FField<any>[][])[T];
  const lview = [invView, toView, timeView][T];
  const setLview = [setInvView, setToView, setTimeView][T];
  const total = [invRows.length, toRows.length, timeRows.length][T];
  const shown = [invShown.length, toShown.length, timeShown.length][T];
  const noun: [string, string] = ([["invoice", "invoices"], ["item", "items"], tGroup === "person" ? ["person", "people"] : tGroup === "client" ? ["client", "clients"] : tGroup === "service" ? ["service", "services"] : ["product", "products"]] as [string, string][])[T];
  const picked = invRows.filter((r) => sel.has(r.i.id)).map((r) => r.i);
  /* BASE 2026-11-29: picking invoices like in a file list — click / ⌘ / ctrl toggles one, shift fills the range from the last one picked */
  const anchor = useRef<string | null>(null);
  const pickInv = (r: InvRow, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => {
    const id = r.i.id; const from0 = anchor.current; const shift = e.shiftKey; // read now: the updater runs later
    setSel((cur) => {
      const next = new Set(cur);
      const order = invShown.map((x) => x.i.id);
      const a = from0 ? order.indexOf(from0) : -1;
      if (shift && a >= 0) {
        const b = order.indexOf(id); const [from, to] = a < b ? [a, b] : [b, a];
        const on = cur.has(from0!); // the range takes the state of where it started
        order.slice(from, to + 1).forEach((x) => (on ? next.add(x) : next.delete(x)));
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    anchor.current = id;
  };
  const clearSel = useCallback(() => { anchor.current = null; setSel((s) => (s.size ? new Set() : s)); }, []);
  // what can be done to the picked ones (bottom bar)
  const applyLocal = (ids: string[], patch: (i: Invoice) => Invoice) => setInvoices((xs) => (xs ? xs.map((i) => (ids.includes(i.id) ? patch(i) : i)) : xs));
  const plural = (n: number) => `${n} invoice${n === 1 ? "" : "s"}`;
  const invActions: BulkAction[] = [
    { key: "xml", label: "Export XML", icon: <Ico d={IC.download} s={15} />, run: () => { setExporting(picked); return { done: `${plural(picked.length)} ready to export` }; } },
    { key: "paid", label: "Mark as paid", icon: <Ico d={IC.check} s={15} />, input: "date", run: async (v) => {
      const date = v || null;
      const ids = picked.filter((i) => (date ? i.status === "sent" : i.status === "paid")).map((i) => i.id);
      if (!ids.length) return date ? "None of these is waiting to be paid." : "None of these is marked paid.";
      const n = await markPaid(ids, date);
      applyLocal(ids, (i) => (date ? { ...i, status: "paid", paid_date: date } : { ...i, status: "sent", paid_date: null }));
      const skipped = picked.length - ids.length;
      return { done: `${plural(n)} ${date ? `paid on ${fmtShort(date)}` : "back to unpaid"}${skipped ? ` · ${skipped} left as they were` : ""}` };
    } },
    { key: "expected", label: "Expected payment", icon: <Ico d={IC.clock} s={15} />, input: "date", run: async (v) => {
      const date = v || null;
      const ids = picked.filter((i) => i.status === "sent").map((i) => i.id);
      if (!ids.length) return "Only invoices waiting to be paid get an expected date.";
      const n = await setExpectedDate(ids, date);
      applyLocal(ids, (i) => ({ ...i, expected_date: date }));
      const skipped = picked.length - ids.length;
      return { done: `${plural(n)} ${date ? `expected on ${fmtShort(date)}` : "expected as due again"}${skipped ? ` · ${skipped} already paid / void` : ""}` };
    } },
  ];
  const saveCols = (next: string[]) => {
    if (view === "invoices") { setInvCols(next); savePref("billingInvColumns", next).catch(() => {}); }
    else if (view === "toinvoice") { setToCols(next); savePref("billingToColumns", next).catch(() => {}); }
    else { setTimeCols(next); savePref("billingTimeColumns", next).catch(() => {}); }
  };
  const [flowsL, setFlowsL] = useState<HTMLDivElement | null>(null);
  const [flowsR, setFlowsR] = useState<HTMLDivElement | null>(null);
  const [agentR, setAgentR] = useState<HTMLDivElement | null>(null);

  return (
    <div className="bz bm">
      <header className="bz-head">
        <BzSwitch on={view} onPick={go} badge={{ toinvoice: pending }} />
        {view === "workflows" && <div className="bz-slot" ref={setFlowsL} />}
        {isList && (
          <label className="bz-search"><Ico d={IC.search} s={15} />
            <input value={q} placeholder={view === "invoices" ? "Search a number or client…" : view === "toinvoice" ? "Search a client or number…" : "Search a person, client or product…"} onChange={(e) => setQ(e.target.value)} />
            {q && <button onClick={() => setQ("")} aria-label="Clear">×</button>}
          </label>
        )}
        {/* Logged: what each row is (person / client / service or product) and hours vs products — in the header, not under the figures */}
        {view === "time" && (<>
          <GroupPick value={tGroup} onChange={setTGroup} options={(["person", "client", units ? "product" : "service"] as TGroup[])}
            counts={tWork ? Object.fromEntries((["person", "client", "service", "product"] as TGroup[]).map((g) => [g, new Set(tWork.map((e) => (g === "person" ? e.user_id : g === "client" ? e.client_id : g === "service" ? `${e.client_id}|${e.project_id ?? ""}` : productOf(e)))).size])) as Record<TGroup, number> : null} />
          <div className="bz-hp" role="tablist" aria-label="Hours or products" style={{ ["--i" as string]: units ? 1 : 0 } as CSSProperties}>
            <i className="bz-hp-ink" aria-hidden="true" />
            <button type="button" role="tab" aria-selected={!units} className={!units ? "is-on" : ""} onClick={() => setTMode("hours")} title="Hours logged on services"><Ico d={IC.clock} s={15} /><span>Hours</span></button>
            <button type="button" role="tab" aria-selected={units} className={units ? "is-on" : ""} onClick={() => setTMode("units")} title="Products shipped"><Ico d={IC.box} s={15} /><span>Products</span></button>
          </div>
        </>)}
        {view === "toinvoice" && (
          <StagePick value={stage} onChange={setStage}
            counts={{ all: toRows.length, auto: toRows.filter((r) => r.stage === "auto").length, manual: toRows.filter((r) => r.stage === "manual").length, tobill: toRows.filter((r) => r.stage === "tobill").length }} />
        )}
        {isList && (
          <FilterBar fields={fields} view={lview} onView={setLview} total={total} shown={shown} noun={noun}
            saved={[invSaved, toSaved, timeSaved][T]} onSaved={[setInvSaved, setToSaved, setTimeSaved][T]} openSignal={filtersTick} />
        )}
        <span className="bz-sp" />
        {view === "toinvoice" && drafts.length > 0 && (
          <button className="bz-rts" onClick={() => setSending(true)} title="Every draft checked — fix what's needed and send them all in one go"><Ico d={IC.send} s={16} />Review & send<em>{drafts.length}</em></button>
        )}
        {/* BASE 2026-11-29: "Auto · 1 Dec" (when invoices are made) lives in Settings › Billing now */}
        {view === "workflows" && <div className="bz-slot" ref={setFlowsR} />}
        {view === "agent" && <><span className="bz-sp" /><div className="bz-slot" ref={setAgentR} /></>}
        {view === "time" && <MonthPick value={tAnchor} onChange={setTAnchor} />}
        <ActionsMenu quick={false} items={[
          { key: "new", group: "Create", label: "New invoice", hint: "Write one by hand", icon: AM_ICON.plus, primary: true, tone: "blue", shortcut: "N", onSelect: () => void newInvoice() },
          ...(view === "invoices" ? [{ key: "xml", group: "Export", label: picked.length ? `Export ${picked.length} as XML` : "Export XML", hint: "Facturae 3.2.2, for your billing / accounting system", icon: AM_ICON.export, tone: "violet" as const, shortcut: "X",
            onSelect: () => { const xs = picked.length ? picked : invShown.map((r) => r.i); if (xs.length) setExporting(xs); } }] : []),
          ...(isList ? [{ key: "cols", group: "Setup", label: "Columns", hint: "What the list shows, and in which order", icon: AM_ICON.fields, tone: "amber" as const, shortcut: "F", onSelect: () => setColsOpen(true) }] : []),
          { key: "auto", group: "Setup", label: "Automatic invoices", hint: "In Settings › Billing: the monthly cutoff and what it makes", icon: AM_ICON.fields, tone: "amber", shortcut: "A", onSelect: () => navigate("/settings", { state: { settingsView: "billingpage" } }) },
          ...(view !== "workflows" ? [{ key: "flows", group: "Setup", label: "Workflows", hint: "How invoices are e-mailed: company, mailbox, e-mail and PDF", icon: AM_ICON.fields, tone: "violet" as const, shortcut: "W", onSelect: () => go("workflows") }] : []),
        ]} />
      </header>
      {err && <p className="bz-err">{/does not exist|column/i.test(err) ? "Billing needs src/base/sql/103_base_billing.sql in Supabase." : err}</p>}

      <div className="bz-stage" key={view}>
        {view === "invoices" && (
          <>
            <BzKpis defs={INV_KPIS} rows={invShown} prefKey="billingInvKpis" fallback={INV_KPI_DEFAULT} ready={!!invoices} />
            <FilterChips fields={INV_FIELDS} view={invView} onView={setInvView} onEdit={() => setFiltersTick((x) => x + 1)} shown={invShown.length} total={invRows.length} noun={noun} />
            <BulkBar count={picked.length} noun={["invoice", "invoices"]} note={money(round2(picked.reduce((a, i) => a + i.amount, 0)))} actions={invActions}
              onClear={clearSel} onSelectAll={() => setSel(new Set(invShown.map((r) => r.i.id)))} allOn={invShown.length > 0 && picked.length >= invShown.length} total={invShown.length} />
            <BzList<InvRow> center lefty ready={!!invoices} rows={invShown} all={invRows} fields={INV_FIELDS} cols={invCols} view={invView} onView={setInvView}
              nameLabel="Client" rowKey={(r) => r.i.id} rowClass={(r) => `is-${r.s}`} onOpen={(r) => void openInvoice(r.i)}
              name={(r) => <><ClientLogo name={r.client} website={siteOf(r.i.client_id, r.i.bill_to?.email)} /><span><b>{r.client}</b><small>{r.i.bill_to?.email || r.i.bill_to?.legal_name || ""}</small></span></>}
              cell={invCell(today)}
              check={{ on: (r) => sel.has(r.i.id), all: invShown.length > 0 && invShown.every((r) => sel.has(r.i.id)), some: invShown.some((r) => sel.has(r.i.id)),
                toggleAll: (on) => { anchor.current = null; setSel(on ? new Set(invShown.map((r) => r.i.id)) : new Set()); }, pick: pickInv }}
              empty={invRows.length === 0
                ? <div className="bz-emptybig"><span className="bz-emptyico"><Ico d={V_ICON.invoices} s={28} /></span><h3>No invoices sent yet</h3><p>Drafts — yours and the ones made on the cutoff — wait in <b>To invoice</b> until they're sent.</p></div>
                : <p className="bz-none is-box">No invoices match.</p>} />
          </>
        )}
        {view === "toinvoice" && (
          <>
            <BzKpis defs={TO_KPIS(auto)} rows={toShown} prefKey="billingToKpis" fallback={TO_KPI_DEFAULT} ready={!!invoices && !!unbilled} />
            {/* the stage (Everything · Proposed automatic / manual · To bill) is a drop-down in the header now (2026-11-28) */}
            <FilterChips fields={TO_FIELDS} view={toView} onView={setToView} onEdit={() => setFiltersTick((x) => x + 1)} shown={toShown.length} total={toRows.length} noun={noun} />
            <BzList<ToRow> center lefty ready={!!invoices && !!unbilled} rows={toShown} all={toRows} fields={TO_FIELDS} cols={toCols} view={toView} onView={setToView}
              nameLabel="Client" rowKey={(r) => r.key} rowClass={(r) => `is-${r.stage}`}
              onOpen={(r) => (r.inv ? void openInvoice(r.inv) : r.cid && void newInvoice(r.cid, r.entries ?? []))}
              name={(r) => <><ClientLogo name={r.client} website={siteOf(r.cid, r.inv?.bill_to?.email)} /><span><b>{r.client}</b><small>{r.note}</small></span></>}
              cell={toCell(personOf)}
              action={(r) => <span className={`bz-bill is-sm ${r.inv ? "is-ghost" : ""}`}>{r.inv ? "Review & send" : "Create invoice"}</span>}
              empty={toRows.length === 0
                ? <div className="bz-emptybig"><span className="bz-emptyico"><Ico d={IC.clock} s={28} /></span><h3>Nothing waiting to be invoiced</h3><p>Drafts and the work and shipments logged for a client in the <b>Calendar</b> show up here until they're on an invoice.</p></div>
                : <p className="bz-none is-box">Nothing matches.</p>} />
          </>
        )}
        {view === "workflows" && <BillingFlows clients={clients} invoices={invoices} siteOf={siteOf} active slotL={flowsL} slotR={flowsR} />}
        {/* BASE 2026-12-01 · the billing agent (SQL 177) */}
        {view === "agent" && (
          <BillingAgent clients={clients} invoices={invoices} unbilled={unbilled ?? []} siteOf={siteOf} meEmail={session?.user?.email ?? ""}
            fixDraft={fixDraft} workLines={workLines} reload={reload} onOpen={(inv) => void openInvoice(inv)} slotR={agentR}
            onSend={(ids, box) => { setSendIds(ids); setSendBox(box); setSending(true); }} />
        )}
        {view === "time" && (
          <>
            <BzKpis defs={TIME_KPIS(tCtx, tMonth)} rows={timeShown} prefKey={units ? "billingUnitsKpis" : "billingTimeKpis"} fallback={TIME_KPI_DEFAULT} ready={!!tWork} key={tMode} />
            <FilterChips fields={timeFields} view={timeView} onView={setTimeView} onEdit={() => setFiltersTick((x) => x + 1)} shown={timeShown.length} total={timeRows.length} noun={noun} />
            <BzList<TimeRow> nameKey="name" center colW={TIME_W} ready={!!tWork} rows={timeShown} all={timeRows} fields={timeFields} cols={units && !timeCols.includes("delivered") ? timeCols.flatMap((k) => (k === "total" ? [k, "delivered"] : [k])) : timeCols} view={timeView} onView={setTimeView}
              nameLabel={tGroup === "person" ? "Person" : tGroup === "client" ? "Client" : tGroup === "service" ? "Service" : "Product"} rowKey={(r) => r.key} rowClass={() => ""} onOpen={setTOpen}
              name={(r) => <>{tGroup === "person" ? <Avatar name={r.name} size={34} /> : tGroup === "client" ? <ClientLogo name={r.name} website={r.site} /> : tGroup === "service" ? <span className={`bz-prod is-svc ${r.name === "General" ? "is-gen" : ""}`}><Ico d={IC.clock} s={16} /></span> : <span className="bz-prod"><Ico d={IC.box} s={16} /></span>}
                <span><b>{r.name}</b><small>{tGroup === "service" ? `${r.sub} · ` : ""}{r.days} day{r.days === 1 ? "" : "s"} · {r.split.length} {tGroup === "person" ? (r.split.length === 1 ? "client" : "clients") : tGroup === "client" || tGroup === "service" ? (r.split.length === 1 ? "person" : "people") : (r.split.length === 1 ? "client" : "clients")}</small></span></>}
              cell={timeCell(tCtx, Math.max(1, ...timeRows.map((r) => r.total)))}
              empty={timeRows.length === 0
                ? <div className="bz-emptybig"><span className="bz-emptyico"><Ico d={units ? IC.box : IC.clock} s={28} /></span><h3>{units ? "Nothing shipped" : "No client work logged"} in {tMonth}</h3><p>{units ? "Products shipped to a client (a Shipment in the Calendar) add up here — per person, per client, per product." : "Hours logged for a client in the Calendar add up here — per person, per client, per service."}</p></div>
                : <p className="bz-none is-box">Nothing matches.</p>} />
            {tOpen && (
              <TimeDetail kind={tGroup} id={tOpen.id} entries={tOpen.entries} title={tGroup === "service" ? `${tOpen.name} · ${tOpen.sub}` : tOpen.name} month={tMonth}
                site={tGroup === "client" || tGroup === "service" ? tOpen.site ?? "" : ""} siteOfOther={(e) => (tGroup === "client" || tGroup === "service" ? null : tCtx.site(e.client_id))}
                other={(e) => (tGroup === "client" || tGroup === "service" ? personOf(e.user_id) : tCtx.cname(e.client_id))}
                colorOf={(e) => tOpen.split.find((x) => x.name === (tGroup === "client" || tGroup === "service" ? personOf(e.user_id) : tCtx.cname(e.client_id)))?.color ?? "#12a374"}
                amt={tCtx.amt} fmtA={tCtx.fmtA} units={units}
                what={(e) => (units ? (tGroup === "product" ? personOf(e.user_id) : productOf(e)) : [tGroup !== "service" ? tCtx.svcOf(e.project_id) : "", e.notes || (tGroup === "service" ? "Work" : "")].filter(Boolean).join(" · ") || "Work")}
                ship={units ? tCtx.ship : undefined}
                onInvoice={(cid, es) => { setTOpen(null); void newInvoice(cid, es); }}
                cname={tCtx.cname}
                facet={units
                  ? (tGroup === "product" ? { label: "By person", of: (e) => personOf(e.user_id) } : { label: "By product", of: productOf })
                  : tGroup === "service" ? (undefined) : { label: "By service", of: (e) => tCtx.svcOf(e.project_id) || "General" }}
                onClose={() => setTOpen(null)} />
            )}
          </>
        )}
      </div>

      {colsOpen && isList && (
        <ColumnsDrawer title={["Invoiced", "To invoice", "Logged"][T] + " · list columns"}
          available={fields.filter((f) => f.key !== "client" && f.key !== "name").map((f) => ({ key: f.key, label: f.label }))}
          columns={[invCols, toCols, timeCols][T]} onColumns={saveCols} onClose={() => setColsOpen(false)} />
      )}
      {sending && invoices && (
        <ReadyToSend drafts={sendIds ? drafts.filter((d) => sendIds.includes(d.id)) : drafts} all={invoices} defaultBox={sendBox} clientOf={clientOf} unbilled={unbilled ?? []} nameOf={cnameOf} siteOf={siteOf}
          fixDraft={fixDraft} workLines={workLines} reload={reload}
          onOpen={(inv) => { setSending(false); void openInvoice(inv); }} onSent={() => void reload()} onClose={() => { setSending(false); setSendIds(null); setSendBox(null); }} />
      )}
      {exporting && <ExportModal invoices={exporting} seller={seller} nameOf={nameOf} siteOf={siteOf} onSeller={setSeller} onClose={() => setExporting(null)} />}
      {open && (
        <InvoiceModal key={open.id ?? open.number} draft={open} clients={clients} catalog={catalog} seller={seller}
          onClose={() => setOpen(null)} onChanged={() => void reload()}
          onExport={(d) => { const inv = invoices?.find((i) => i.id === d.id); if (inv) setExporting([inv]); }} />
      )}
    </div>
  );
}

/* ============================ the two lists' data ============================ */
type Opened = { products: number; services: number };
interface InvRow { i: Invoice; s: InvState; client: string; op: Opened | null }
const opensTxt = (o: Opened | null | undefined) => !o ? "" : [o.products ? `${o.products} new contract${o.products === 1 ? "" : "s"}` : "", o.services ? `${o.services} new project${o.services === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
/** The mini mark: this invoice opened a contract / project for its client. */
const OpensMark = ({ o }: { o: Opened | null | undefined }) => (o && (o.products || o.services)
  ? <i className="bz-opens" title={`Opened ${opensTxt(o)} for this client`}><Ico d={IC.doc} s={11} />{o.products + o.services > 1 ? o.products + o.services : ""}</i> : null);
const OPENS_OPTS = [{ value: "contract", label: "A new contract" }, { value: "project", label: "A new project" }, { value: "none", label: "Nothing new" }];
const opensKind = (o: Opened | null | undefined) => (o?.products ? "contract" : o?.services ? "project" : "none");
type Stage = "auto" | "manual" | "tobill";
const STAGE_LABEL: Record<Stage, string> = { auto: "Proposed · automatic", manual: "Proposed · manual", tobill: "To bill" };
interface ToRow {
  key: string; stage: Stage; client: string; cid: string | null; number: string; date: string;
  /** Before tax · with tax (for work: at the client's tax rate). */
  value: number; total: number; hours: number; units: number; people: string[]; note: string;
  inv?: Invoice; entries?: WorkEntry[]; op?: Opened | null;
}
const ST_OPTS = (["unpaid", "overdue", "paid", "void"] as InvState[]).map((s) => ({ value: s, label: STATE_LABEL[s] }));
const INV_FIELDS: FField<InvRow>[] = [
  { key: "client", label: "Client", group: "Invoice", type: "text", get: (r) => r.client },
  { key: "number", label: "Number", group: "Invoice", type: "text", get: (r) => r.i.number },
  { key: "issue_date", label: "Issued", group: "Dates", type: "date", get: (r) => r.i.issue_date },
  { key: "due_date", label: "Due", group: "Dates", type: "date", get: (r) => r.i.due_date },
  { key: "amount", label: "Total", group: "Amounts", type: "number", get: (r) => r.i.amount },
  { key: "status", label: "Status", group: "Invoice", type: "select", get: (r) => r.s, options: () => ST_OPTS },
  { key: "net", label: "Before tax", group: "Amounts", type: "number", get: (r) => r.i.net },
  { key: "tax", label: "Tax", group: "Amounts", type: "number", get: (r) => round2(r.i.amount - r.i.net) },
  { key: "sent_date", label: "Sent", group: "Dates", type: "date", get: (r) => r.i.sent_date },
  { key: "paid_date", label: "Paid on", group: "Dates", type: "date", get: (r) => r.i.paid_date },
  { key: "expected_date", label: "Expected payment", group: "Dates", type: "date", get: (r) => (r.i.status === "sent" ? r.i.expected_date : null) },
  { key: "source", label: "Made", group: "Invoice", type: "select", get: (r) => r.i.source, options: () => [{ value: "auto", label: "Automatic" }, { value: "manual", label: "Manual" }] },
  { key: "email", label: "Billing e-mail", group: "Invoice", type: "text", get: (r) => r.i.bill_to?.email ?? "" },
  { key: "opens", label: "New contract", group: "Invoice", type: "select", get: (r) => opensKind(r.op), options: () => OPENS_OPTS },
];
const INV_COLS_DEFAULT = ["number", "issue_date", "due_date", "amount", "status"];
const TO_FIELDS: FField<ToRow>[] = [
  { key: "client", label: "Client", group: "Item", type: "text", get: (r) => r.client },
  { key: "stage", label: "Stage", group: "Item", type: "select", get: (r) => r.stage, options: () => (Object.keys(STAGE_LABEL) as Stage[]).map((k) => ({ value: k, label: STAGE_LABEL[k] })) },
  { key: "number", label: "Number", group: "Item", type: "text", get: (r) => r.number },
  { key: "date", label: "Date", group: "Item", type: "date", get: (r) => r.date },
  { key: "hours", label: "Hours", group: "Work", type: "number", get: (r) => r.hours },
  { key: "units", label: "Units", group: "Work", type: "number", get: (r) => r.units },
  { key: "value", label: "Before tax", group: "Amounts", type: "number", get: (r) => r.value },
  { key: "total", label: "With tax", group: "Amounts", type: "number", get: (r) => r.total },
  { key: "people", label: "Who", group: "Work", type: "number", get: (r) => r.people.length },
  { key: "opens", label: "New contract", group: "Item", type: "select", get: (r) => opensKind(r.op), options: () => OPENS_OPTS },
];
const TO_COLS_DEFAULT = ["stage", "number", "date", "hours", "value"];

const invCell = (today: string) => (k: string, r: InvRow): ReactNode => {
  const i = r.i;
  switch (k) {
    case "number": return <span className="bz-no">{i.number || "—"}{i.source === "auto" && <em className="bz-src is-auto" title="Made by the system on the cutoff">Auto</em>}<OpensMark o={r.op} /></span>;
    case "issue_date": return <span className="bz-d">{fmtDate(i.issue_date)}</span>;
    case "due_date": {
      const late = i.due_date ? daysBetween(i.due_date, today) : 0;
      const exp = i.status === "sent" && i.expected_date ? i.expected_date : null;
      return <span className="bz-d">{fmtDate(i.due_date)}{exp ? <em className={`is-exp ${exp < today ? "is-late" : ""}`} title={`The client said they'd pay on ${fmtDate(exp)}`}>expected {fmtShort(exp)}</em> : <>{r.s === "overdue" && <em className="is-late">{late}d late</em>}{r.s === "unpaid" && <em>in {-late}d</em>}</>}{r.s === "paid" && i.paid_date && <em className="is-ok">paid {fmtShort(i.paid_date)}</em>}</span>;
    }
    case "amount": return <span className="bz-amt">{money(i.amount)}</span>;
    case "net": return <span className="bz-amt is-soft">{money(i.net)}</span>;
    case "tax": return <span className="bz-amt is-soft">{money(round2(i.amount - i.net))}</span>;
    case "status": return <i className={`bz-pill is-${r.s}`}>{STATE_LABEL[r.s]}</i>;
    case "sent_date": return <span className="bz-d">{fmtDate(i.sent_date)}</span>;
    case "paid_date": return <span className="bz-d">{fmtDate(i.paid_date)}</span>;
    case "source": return <em className={`bz-src is-${i.source}`}><Ico d={i.source === "auto" ? IC.bolt : IC.pen} s={12} />{i.source === "auto" ? "Automatic" : "Manual"}</em>;
    case "email": return <span className="bz-d">{i.bill_to?.email || "—"}</span>;
    case "opens": return r.op && (r.op.products || r.op.services) ? <em className="bz-src is-opens"><Ico d={IC.doc} s={12} />{opensTxt(r.op)}</em> : <span className="bz-mute">—</span>;
    default: return "—";
  }
};
const toCell = (personOf: (id: string) => string) => (k: string, r: ToRow): ReactNode => {
  switch (k) {
    case "stage": return <em className={`bz-src is-${r.stage}`}><Ico d={r.stage === "auto" ? IC.bolt : r.stage === "manual" ? IC.pen : IC.clock} s={12} />{STAGE_LABEL[r.stage]}</em>;
    case "number": return r.number ? <span className="bz-no">{r.number}<OpensMark o={r.op} /></span> : <span className="bz-mute">not yet</span>;
    case "date": return <span className="bz-d">{r.stage === "tobill" ? `since ${fmtShort(r.date)}` : fmtDate(r.date)}</span>;
    case "hours": return r.hours ? <span className="bz-d"><b>{hrs(r.hours)}</b></span> : <span className="bz-mute">—</span>;
    case "units": return r.units ? <span className="bz-d"><b>{r.units}</b>&nbsp;u</span> : <span className="bz-mute">—</span>;
    case "value": return <span className="bz-amt">{money(r.value)}</span>;
    case "total": return <span className="bz-amt is-soft">{money(r.total)}</span>;
    case "opens": return r.op && (r.op.products || r.op.services) ? <em className="bz-src is-opens"><Ico d={IC.doc} s={12} />{opensTxt(r.op)}</em> : <span className="bz-mute">—</span>;
    case "people": return r.people.length ? <span className="bz-stack">{r.people.slice(0, 4).map((u) => <Avatar key={u} name={personOf(u)} size={24} />)}{r.people.length > 4 && <em>+{r.people.length - 4}</em>}</span> : <span className="bz-mute">—</span>;
    default: return "—";
  }
};

/* ============================ Time: the month as a list ============================ */
type TMode = "hours" | "units";
type TGroup = "person" | "client" | "service" | "product";
interface TimeCtx {
  units: boolean; amt: (e: WorkEntry) => number; fmtA: (n: number) => string; value: (e: WorkEntry) => number;
  personOf: (id: string) => string; cname: (id: string) => string; site: (id: string) => string; productOf: (e: WorkEntry) => string;
  /** The service (project) a piece of work was for; "" when general. */
  svcOf: (projectId: string | null) => string;
  /** Products: where a shipment is (product tracking) — null when it has no shipment. */
  ship: (e: WorkEntry) => Phase | null;
}
interface TimeRow {
  key: string; id: string; name: string; site?: string; entries: WorkEntry[];
  /** By service: whose service it is. */
  sub?: string;
  total: number; billed: number; toBill: number; days: number; value: number; perDay: number;
  /** Products: units delivered / still on the way. */
  delivered: number; onWay: number;
  /** How it splits: a person by client, a client by person, a product by client (busiest first, each with its colour). */
  split: { name: string; n: number; color: string }[];
}
/* the split's colours: one calm family, the busiest the deepest (2026-11-29) */
// BASE 2026-11-29: Next greens and limes only (no blues / purples)
const SEG = ["#0c875f", "#c4ea4f", "#3ccf8e", "#0a3527", "#8fdcb8", "#9bc43a", "#5f8f7a", "#e2f6a6", "#1f6b52", "#b8c7c0"];
function buildTimeRows(work: WorkEntry[], group: TGroup, c: TimeCtx): TimeRow[] {
  const keyOf = (e: WorkEntry) => (group === "person" ? e.user_id : group === "client" ? e.client_id : group === "service" ? `${e.client_id}|${e.project_id ?? ""}` : c.productOf(e));
  const splitOf = (e: WorkEntry) => (group === "client" || group === "service" ? c.personOf(e.user_id) : c.cname(e.client_id));
  // one colour per thing it splits by, the busiest first — the same colour on every row
  const tot = new Map<string, number>();
  work.forEach((e) => { const k = splitOf(e); tot.set(k, (tot.get(k) ?? 0) + c.amt(e)); });
  const color = new Map(Array.from(tot).sort((a, b) => b[1] - a[1]).map(([k], i) => [k, SEG[i % SEG.length]]));
  const m = new Map<string, WorkEntry[]>();
  work.forEach((e) => { const k = keyOf(e); const g = m.get(k); if (g) g.push(e); else m.set(k, [e]); });
  return Array.from(m, ([id, es]) => {
    const total = round2(es.reduce((s, e) => s + c.amt(e), 0));
    const billed = round2(es.filter((e) => e.invoice_id).reduce((s, e) => s + c.amt(e), 0));
    const sp = new Map<string, number>();
    es.forEach((e) => { const k = splitOf(e); sp.set(k, (sp.get(k) ?? 0) + c.amt(e)); });
    const days = new Set(es.map((e) => e.date)).size;
    const delivered = round2(es.filter((e) => c.ship(e) === "delivered").reduce((s, e) => s + c.amt(e), 0));
    const onWay = round2(es.filter((e) => c.ship(e) === "sent").reduce((s, e) => s + c.amt(e), 0));
    return {
      key: `${group}:${id}`, id, entries: es, delivered, onWay,
      name: group === "person" ? c.personOf(id) : group === "client" ? c.cname(id) : group === "service" ? c.svcOf(es[0].project_id) || "General" : id,
      site: group === "client" ? c.site(id) : group === "service" ? c.site(es[0].client_id) : undefined,
      sub: group === "service" ? c.cname(es[0].client_id) : undefined,
      total, billed, toBill: round2(total - billed), days, perDay: days ? round2(total / days) : 0,
      value: round2(es.reduce((s, e) => s + c.value(e), 0)),
      split: Array.from(sp, ([name, n]) => ({ name, n: round2(n), color: color.get(name) ?? SEG[0] })).sort((a, b) => b.n - a.n),
    };
  }).sort((a, b) => b.total - a.total);
}
const TIME_FIELDS = (group: TGroup, c: TimeCtx): FField<TimeRow>[] => {
  const u = c.units ? "Units" : "Hours";
  return [
    { key: "name", label: group === "person" ? "Person" : group === "client" ? "Client" : group === "service" ? "Service" : "Product", group: "Row", type: "text", get: (r) => r.name },
    ...(group === "service" ? [{ key: "client", label: "Client", group: "Row", type: "text" as const, get: (r: TimeRow) => r.sub ?? "" }] : []),
    { key: "split", label: group === "client" || group === "service" ? "By person" : "By client", group: "Row", type: "number", get: (r) => r.total },
    { key: "total", label: u, group: "Figures", type: "number", get: (r) => r.total },
    ...(c.units ? [{ key: "delivered", label: "Delivered", group: "Figures", type: "number" as const, get: (r: TimeRow) => r.delivered },
      { key: "onWay", label: "On the way", group: "Figures", type: "number" as const, get: (r: TimeRow) => r.onWay }] : []),
    { key: "toBill", label: "Not invoiced", group: "Figures", type: "number", get: (r) => r.toBill },
    { key: "billed", label: "Invoiced", group: "Figures", type: "number", get: (r) => r.billed },
    { key: "pct", label: "% invoiced", group: "Figures", type: "number", get: (r) => (r.total ? Math.round((r.billed / r.total) * 100) : 0) },
    { key: "value", label: "Value", group: "Figures", type: "number", get: (r) => r.value },
    { key: "days", label: "Days", group: "Figures", type: "number", get: (r) => r.days },
    { key: "perDay", label: `${u} per day`, group: "Figures", type: "number", get: (r) => r.perDay },
    { key: "count", label: group === "client" || group === "service" ? "People" : "Clients", group: "Figures", type: "number", get: (r) => r.split.length },
  ];
};
const TIME_COLS_DEFAULT = ["split", "total", "toBill", "pct", "value"];
/** Logged's own column widths: room for the chart, figures that never get cut. */
/** Hours have no products to group by, products no services. */
const groupFits = (m: TMode, g: TGroup) => !((m === "hours" && g === "product") || (m === "units" && g === "service"));

const TIME_W: Record<string, string> = {
  delivered: "minmax(140px, 0.9fr)", onWay: "minmax(110px, 0.7fr)",
  name: "minmax(230px, 1.6fr)", client: "minmax(170px, 1.1fr)", split: "minmax(240px, 1.8fr)", total: "minmax(110px, 0.7fr)", toBill: "minmax(130px, 0.8fr)",
  billed: "minmax(120px, 0.8fr)", pct: "minmax(170px, 1fr)", value: "minmax(120px, 0.8fr)", days: "minmax(90px, 0.6fr)", perDay: "minmax(130px, 0.8fr)", count: "minmax(100px, 0.6fr)",
};
const timeCell = (c: TimeCtx, max: number) => (k: string, r: TimeRow): ReactNode => {
  switch (k) {
    case "split": {
      // a rounded stacked bar (as long as this row is against the biggest one), and the top two names under it
      const top = r.split.slice(0, 2); const more = r.split.length - top.length;
      return (
        <span className="bz-ts" title={r.split.map((x) => `${x.name} · ${c.fmtA(x.n)}`).join("\n")}>
          <span className="bz-ts-track"><span className="bz-ts-bar" style={{ width: `${Math.max(8, (r.total / max) * 100)}%` }}>
            {r.split.map((x) => <i key={x.name} style={{ flexGrow: x.n, ["--c" as string]: x.color } as CSSProperties} />)}
          </span></span>
          <span className="bz-ts-leg">
            {top.map((x) => <span key={x.name}><i style={{ background: x.color }} /><em>{x.name}</em><b>{c.fmtA(x.n)}</b></span>)}
            {more > 0 && <span className="is-more">+{more}</span>}
          </span>
        </span>
      );
    }
    case "total": return <span className="bz-amt">{c.fmtA(r.total)}</span>;
    case "delivered": {
      // delivered (green) · on the way (indigo) · no tracking (grey), as one small bar
      const rest = Math.max(0, r.total - r.delivered - r.onWay);
      return (
        <span className="bz-dlv" title={`${c.fmtA(r.delivered)} delivered · ${c.fmtA(r.onWay)} on the way${rest ? ` · ${c.fmtA(round2(rest))} not tracked` : ""}`}>
          <b>{c.fmtA(r.delivered)}</b><small>of {c.fmtA(r.total)}</small>
          <u><s className="is-d" style={{ flexGrow: r.delivered }} /><s className="is-w" style={{ flexGrow: r.onWay }} /><s style={{ flexGrow: rest }} /></u>
        </span>
      );
    }
    case "onWay": return r.onWay ? <span className="bz-d is-way">{c.fmtA(r.onWay)}</span> : <span className="bz-mute">—</span>;
    case "toBill": return r.toBill ? <span className="bz-d"><b>{c.fmtA(r.toBill)}</b></span> : <span className="bz-mute">—</span>;
    case "billed": return r.billed ? <span className="bz-d">{c.fmtA(r.billed)}</span> : <span className="bz-mute">—</span>;
    case "pct": { const p = r.total ? Math.round((r.billed / r.total) * 100) : 0; return <span className="bz-tpct"><u><s style={{ width: `${p}%` }} /></u><b>{p}%</b></span>; }
    case "value": return r.value ? <span className="bz-amt is-soft">{money0(r.value)}</span> : <span className="bz-mute">no rate</span>;
    case "days": return <span className="bz-d">{r.days}</span>;
    case "perDay": return <span className="bz-d">{c.fmtA(r.perDay)}</span>;
    case "count": return <span className="bz-d">{r.split.length}</span>;
    case "client": return r.sub ? <span className="bz-d is-client"><ClientLogo name={r.sub} website={r.site} size={22} />{r.sub}</span> : <span className="bz-mute">—</span>;
    default: return "—";
  }
};
const TIME_KPIS = (c: TimeCtx, month: string): KpiDef<TimeRow>[] => {
  const ents = (rs: TimeRow[]) => rs.flatMap((r) => r.entries);
  const sum = (es: WorkEntry[], f: (e: WorkEntry) => number) => round2(es.reduce((s, e) => s + f(e), 0));
  return [
    { key: "total", label: c.units ? "Products shipped" : "Hours logged", icon: c.units ? IC.box : IC.clock, calc: (rs) => { const es = ents(rs); const d = new Set(es.map((e) => e.date)).size; return { v: c.fmtA(sum(es, c.amt)), sub: `${month} · ${d} day${d === 1 ? "" : "s"}` }; } },
    { key: "toBill", label: "Not invoiced yet", icon: IC.doc, calc: (rs) => { const es = ents(rs); const t = sum(es, c.amt); const n = sum(es.filter((e) => !e.invoice_id), c.amt); return { v: c.fmtA(n), sub: `${t ? Math.round((n / t) * 100) : 0}% of the month`, bar: t ? (n / t) * 100 : 0 }; } },
    { key: "value", label: "Value", icon: IC.doc, calc: (rs) => { const es = ents(rs); return { v: money0(sum(es, c.value)), sub: c.units ? "units × their price" : "hours × the client's rate" }; } },
    { key: "invoiced", label: "Already invoiced", icon: IC.check, calc: (rs) => { const es = ents(rs); const t = sum(es, c.amt); const b = sum(es.filter((e) => e.invoice_id), c.amt); return { v: `${t ? Math.round((b / t) * 100) : 0}%`, sub: c.fmtA(b), bar: t ? (b / t) * 100 : 0 }; } },
    { key: "people", label: "People", icon: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", calc: (rs) => { const es = ents(rs); const n = new Set(es.map((e) => e.user_id)).size; return { v: String(n), sub: n ? `${c.fmtA(sum(es, c.amt) / n)} each on average` : "nobody yet" }; } },
    { key: "clients", label: "Clients", icon: IC.doc, calc: (rs) => { const es = ents(rs); const n = new Set(es.map((e) => e.client_id)).size; return { v: String(n), sub: n ? `${c.fmtA(sum(es, c.amt) / n)} each on average` : "none yet" }; } },
    { key: "top", label: "Busiest client", icon: IC.bolt, calc: (rs) => {
      const es = ents(rs); const m = new Map<string, number>(); es.forEach((e) => m.set(e.client_id, (m.get(e.client_id) ?? 0) + c.amt(e)));
      const top = Array.from(m).sort((a, b) => b[1] - a[1])[0]; const t = sum(es, c.amt);
      return top ? { v: c.cname(top[0]), sub: `${c.fmtA(top[1])} · ${t ? Math.round((top[1] / t) * 100) : 0}%`, bar: t ? (top[1] / t) * 100 : 0 } : { v: "—", sub: "nothing yet" };
    } },
    { key: "perDay", label: c.units ? "Units per day" : "Hours per day", icon: IC.clock, calc: (rs) => { const es = ents(rs); const d = new Set(es.map((e) => `${e.user_id}|${e.date}`)).size; return { v: d ? c.fmtA(sum(es, c.amt) / d) : "—", sub: "per person and day worked" }; } },
  ];
};
const TIME_KPI_DEFAULT = ["total", "toBill", "value", "invoiced"];

/* ============================ one list, every column a header filter ============================ */
const COL_W: Record<string, string> = {
  number: "minmax(120px, 0.8fr)", issue_date: "minmax(110px, 0.8fr)", due_date: "minmax(170px, 1.2fr)", amount: "minmax(110px, 0.8fr)",
  status: "minmax(100px, 0.7fr)", net: "minmax(110px, 0.8fr)", tax: "minmax(100px, 0.7fr)", sent_date: "minmax(110px, 0.8fr)",
  paid_date: "minmax(110px, 0.8fr)", source: "minmax(120px, 0.8fr)", email: "minmax(180px, 1.2fr)",
  stage: "minmax(170px, 1.1fr)", date: "minmax(110px, 0.8fr)", hours: "minmax(80px, 0.6fr)", units: "minmax(80px, 0.6fr)",
  value: "minmax(110px, 0.8fr)", total: "minmax(110px, 0.8fr)", people: "minmax(100px, 0.7fr)",
  split: "minmax(160px, 1.4fr)", toBill: "minmax(100px, 0.7fr)", billed: "minmax(100px, 0.7fr)", pct: "minmax(130px, 0.9fr)",
  perDay: "minmax(100px, 0.7fr)", count: "minmax(80px, 0.5fr)", opens: "minmax(170px, 1.1fr)", client: "minmax(180px, 1.2fr)",
};
const RIGHT = new Set(["amount", "net", "tax", "value", "total", "toBill", "billed", "days", "perDay", "count"]);
function BzList<T>({ ready, rows, all, fields, cols, view, onView, nameLabel, nameKey = "client", rowKey, rowClass, onOpen, name, cell, check, action, empty, center, lefty, colW }: {
  /** The field the first column filters / sorts on. */
  nameKey?: string;
  /** Every column but the first centred (head and cells) — Logged. */
  center?: boolean;
  /** With center: each column is a block in the middle of its track, its head and values sharing one left edge (Invoiced, To invoice). */
  lefty?: boolean;
  /** Column widths for this list (else COL_W). */
  colW?: Record<string, string>;
  ready: boolean; rows: T[]; all: T[]; fields: FField<T>[]; cols: string[]; view: FView; onView: (v: FView) => void;
  nameLabel: string; rowKey: (r: T) => string; rowClass: (r: T) => string; onOpen: (r: T) => void;
  name: (r: T) => ReactNode; cell: (k: string, r: T) => ReactNode; action?: (r: T) => ReactNode; empty: ReactNode;
  /** Ticks: `pick` gets the click — plain / ⌘ / ctrl toggles one, shift fills the range from the last one. */
  check?: { on: (r: T) => boolean; all: boolean; some: boolean; toggleAll: (on: boolean) => void; pick: (r: T, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => void };
}) {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const shownCols = cols.filter((k) => byKey.has(k) && k !== nameKey);
  const grid = [colW?.name ?? "minmax(240px, 2.2fr)", ...shownCols.map((k) => colW?.[k] ?? COL_W[k] ?? "minmax(110px, 0.8fr)"), ...(action ? ["150px"] : [])].join(" ");
  const al = (k: string) => (center ? "is-c" : RIGHT.has(k) ? "is-r" : "");
  const style = { gridTemplateColumns: grid } as CSSProperties;
  // lefty: in each column the head and the values share one left edge, the block centred in the track. No extra elements:
  // the widest content of the head and the first 16 rows is read once (a Range over each cell, one read pass), then one
  // <style> sets each column's left padding to (track − widest) / 2. Only the first rows are read: the rows use
  // content-visibility, and reading rows off screen would force them all to lay out (that made Invoiced slow to open).
  const box = useRef<HTMLDivElement>(null);
  const css = useRef<HTMLStyleElement>(null);
  const uid = useId().replace(/[^a-z0-9]/gi, "");
  const lay = !!(center && lefty);
  const colsKey = shownCols.join(",");
  useLayoutEffect(() => {
    const root = box.current, st = css.current; if (!root || !st || !lay) return;
    let alive = true;
    const fit = () => {
      if (!alive) return;
      const rowsEls = [root.querySelector(".bz-lhead"), ...Array.from(root.querySelectorAll(".bz-lrow")).slice(0, 16)].filter(Boolean) as Element[];
      const w = shownCols.map(() => 0);
      const r = document.createRange();
      for (const row of rowsEls) {
        shownCols.forEach((_, i) => {
          const c = row.children[i + 1]; if (!c) return;
          r.selectNodeContents(c);
          const x = r.getBoundingClientRect().width;
          if (x > w[i]) w[i] = x;
        });
      }
      st.textContent = w.map((x, i) => x ? `.bz-scroll[data-lefty="${uid}"] :is(.bz-lhead, .bz-lrow) > :nth-child(${i + 2}) { justify-content: flex-start !important; text-align: left !important; padding-left: max(0px, calc((100% - ${Math.ceil(x)}px) / 2)) !important; }` : "").join("\n");
    };
    st.textContent = "";
    fit();
    void document.fonts?.ready.then(fit);
    return () => { alive = false; };
  }, [lay, rows, colsKey, ready, uid]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready) return <div className="bz-loading"><span /><span /><span /><span /></div>;
  if (!all.length) return <>{empty}</>;
  return (
    <div ref={box} data-lefty={lay ? uid : undefined} className={`bz-scroll ${center ? "is-centred" : ""} ${lay ? "is-lefty" : ""} ${check ? "has-check" : ""} ${check && (check.some || check.all) ? "is-picking" : ""}`}>
      {lay && <style ref={css} />}
      <div className="bz-lhead" style={style}>
        <span className="bz-cl ch-cell">
          {check && <Check on={check.all} some={check.some} onChange={(on) => check.toggleAll(on)} label="Select all shown" />}
          <ColumnHead label={nameLabel} view={view} onView={onView} rows={all} fields={[byKey.get(nameKey)]} sortKey={nameKey} />
        </span>
        {shownCols.map((k) => (
          <span key={k} className={`ch-cell ${al(k)}`}><ColumnHead label={byKey.get(k)!.label} view={view} onView={onView} rows={all} fields={[byKey.get(k)]} sortKey={k} /></span>
        ))}
        {action && <span />}
      </div>
      {!rows.length ? empty : (
        <div className="bz-lbody">
          {rows.map((r, k) => (
            <div key={rowKey(r)} role="button" tabIndex={0} className={`bz-lrow ${rowClass(r)} ${check?.on(r) ? "is-sel" : ""}`} style={{ ...style, ["--i" as string]: Math.min(k, 14) }}
              onMouseDown={(e) => { if (check && e.shiftKey) e.preventDefault(); }}
              onClick={(e) => { if (check && (e.shiftKey || e.metaKey || e.ctrlKey)) check.pick(r, e); else onOpen(r); }} onKeyDown={(e) => { if (e.key === "Enter") onOpen(r); }}>
              <span className="bz-cl">{check && <Check on={check.on(r)} onChange={(_, e) => check.pick(r, e)} label="Select" />}{name(r)}</span>
              {shownCols.map((c) => <span key={c} className={al(c)}>{cell(c, r)}</span>)}
              {action && <span className="bz-lact">{action(r)}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The list's columns: Client first, then as many as you like, dragged into order (the editor of Contacts / Companies). */
function ColumnsDrawer({ title, available, columns, onColumns, onClose }: {
  title: string; available: { key: string; label: string }[]; columns: string[]; onColumns: (next: string[]) => void; onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="dw-backdrop" onMouseDown={onClose}>
      <div className="dw dw-narrow" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="dw-head">
          <div><span className="dw-eyebrow">Configure</span><h2 className="dw-title">{title}</h2></div>
          <button className="dw-x" onClick={onClose}>×</button>
        </div>
        <div className="dw-body"><div className="dw-sec">
          <p className="dw-sec-title">Overview columns</p>
          <ColumnsEditor availableColumns={available} columns={columns.filter((k) => available.some((a) => a.key === k))} onColumns={onColumns} />
        </div></div>
        <div className="dw-foot"><div className="dw-foot-right"><button className="dw-save" onClick={onClose}>Done</button></div></div>
      </div>
    </div>
  );
}

/* ============================ the figures on top (yours to pick) ============================ */
interface KpiDef<T> { key: string; label: string; icon: string; calc: (rs: T[]) => { v: string; sub?: string; bar?: number } }
const pct = (a: number, b: number) => (b > 0 ? Math.max(0, Math.min(100, (a / b) * 100)) : 0);
const sumBy = <T,>(rs: T[], f: (r: T) => number) => round2(rs.reduce((s, r) => s + f(r), 0));
const thisMonth = () => todayIso().slice(0, 7);
const INV_KPIS: KpiDef<InvRow>[] = [
  { key: "waiting", label: "Waiting to be paid", icon: IC.clock, calc: (rs) => { const xs = rs.filter((r) => r.s === "unpaid"); return { v: money0(sumBy(xs, (r) => r.i.amount)), sub: `${xs.length} sent · not due yet` }; } },
  { key: "overdue", label: "Overdue", icon: "M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z", calc: (rs) => { const xs = rs.filter((r) => r.s === "overdue"); const open = rs.filter((r) => r.s === "unpaid" || r.s === "overdue"); return { v: money0(sumBy(xs, (r) => r.i.amount)), sub: xs.length ? `${xs.length} past their due date` : "Nothing late", bar: pct(sumBy(xs, (r) => r.i.amount), sumBy(open, (r) => r.i.amount)) }; } },
  { key: "paidMonth", label: "Paid this month", icon: IC.check, calc: (rs) => { const m = thisMonth(); const xs = rs.filter((r) => r.s === "paid" && (r.i.paid_date ?? "").startsWith(m)); return { v: money0(sumBy(xs, (r) => r.i.amount)), sub: `${xs.length} invoice${xs.length === 1 ? "" : "s"}` }; } },
  { key: "issuedMonth", label: "Invoiced this month", icon: IC.doc, calc: (rs) => { const m = thisMonth(); const xs = rs.filter((r) => r.s !== "void" && r.i.issue_date.startsWith(m)); return { v: money0(sumBy(xs, (r) => r.i.amount)), sub: `${xs.length} issued` }; } },
  { key: "issuedYear", label: "Invoiced this year", icon: IC.doc, calc: (rs) => { const y = todayIso().slice(0, 4); const xs = rs.filter((r) => r.s !== "void" && r.i.issue_date.startsWith(y)); return { v: money0(sumBy(xs, (r) => r.i.amount)), sub: `${xs.length} invoices · ${money0(sumBy(xs, (r) => r.i.net))} before tax` }; } },
  { key: "paidYear", label: "Collected this year", icon: IC.check, calc: (rs) => { const y = todayIso().slice(0, 4); const all = rs.filter((r) => r.s !== "void" && r.i.issue_date.startsWith(y)); const xs = all.filter((r) => r.s === "paid"); return { v: money0(sumBy(xs, (r) => r.i.amount)), sub: `${Math.round(pct(sumBy(xs, (r) => r.i.amount), sumBy(all, (r) => r.i.amount)))}% of what was invoiced`, bar: pct(sumBy(xs, (r) => r.i.amount), sumBy(all, (r) => r.i.amount)) }; } },
  { key: "daysToPay", label: "Days to get paid", icon: IC.clock, calc: (rs) => { const xs = rs.filter((r) => r.s === "paid" && r.i.paid_date); const d = xs.length ? Math.round(xs.reduce((s, r) => s + Math.max(0, daysBetween(r.i.issue_date, r.i.paid_date!)), 0) / xs.length) : null; return { v: d == null ? "—" : `${d} d`, sub: xs.length ? `average of ${xs.length} paid invoices` : "nothing paid yet" }; } },
  { key: "avg", label: "Average invoice", icon: IC.doc, calc: (rs) => { const xs = rs.filter((r) => r.s !== "void"); return { v: xs.length ? money0(sumBy(xs, (r) => r.i.amount) / xs.length) : "—", sub: `${new Set(xs.map((r) => r.client)).size} clients` }; } },
  { key: "count", label: "Invoices", icon: IC.doc, calc: (rs) => ({ v: String(rs.length), sub: `${rs.filter((r) => r.s === "paid").length} paid · ${rs.filter((r) => r.s === "unpaid" || r.s === "overdue").length} open` }) },
];
const INV_KPI_DEFAULT = ["waiting", "overdue", "paidMonth", "issuedMonth"];
const TO_KPIS = (auto: AutoSettings | null): KpiDef<ToRow>[] => [
  { key: "all", label: "Still to invoice", icon: IC.doc, calc: (rs) => ({ v: money0(sumBy(rs, (r) => r.value)), sub: `before tax · ${rs.filter((r) => r.stage !== "tobill").length} proposed · ${rs.filter((r) => r.stage === "tobill").length} to bill` }) },
  { key: "proposed", label: "Proposed invoices", icon: IC.send, calc: (rs) => { const xs = rs.filter((r) => r.stage !== "tobill"); return { v: money0(sumBy(xs, (r) => r.value)), sub: `${xs.filter((r) => r.stage === "auto").length} automatic · ${xs.filter((r) => r.stage === "manual").length} manual`, bar: pct(sumBy(xs, (r) => r.value), sumBy(rs, (r) => r.value)) }; } },
  { key: "auto", label: "Proposed · automatic", icon: IC.bolt, calc: (rs) => { const xs = rs.filter((r) => r.stage === "auto"); return { v: money0(sumBy(xs, (r) => r.value)), sub: `${xs.length} draft${xs.length === 1 ? "" : "s"} from the cutoff` }; } },
  { key: "manual", label: "Proposed · manual", icon: IC.pen, calc: (rs) => { const xs = rs.filter((r) => r.stage === "manual"); return { v: money0(sumBy(xs, (r) => r.value)), sub: `${xs.length} written by hand` }; } },
  { key: "tobill", label: "To bill", icon: IC.clock, calc: (rs) => { const xs = rs.filter((r) => r.stage === "tobill"); return { v: money0(sumBy(xs, (r) => r.value)), sub: `${xs.length} client${xs.length === 1 ? "" : "s"} with work not on an invoice` }; } },
  { key: "hours", label: "Hours not invoiced", icon: IC.clock, calc: (rs) => ({ v: hrs(sumBy(rs, (r) => r.hours)), sub: `${rs.filter((r) => r.hours > 0).length} clients` }) },
  { key: "units", label: "Units not invoiced", icon: IC.box, calc: (rs) => ({ v: String(rs.reduce((s, r) => s + r.units, 0)), sub: `${rs.filter((r) => r.units > 0).length} clients · shipped` }) },
  { key: "oldest", label: "Oldest work to bill", icon: IC.clock, calc: (rs) => { const xs = rs.filter((r) => r.stage === "tobill").sort((a, b) => (a.date < b.date ? -1 : 1)); return xs.length ? { v: `${daysBetween(xs[0].date, todayIso())} d`, sub: `${xs[0].client} · since ${fmtShort(xs[0].date)}` } : { v: "—", sub: "nothing waiting" }; } },
  { key: "cutoff", label: "Next cutoff", icon: IC.bolt, calc: () => {
    if (!auto?.auto_invoice) return { v: "By hand", sub: "set up automatic invoices in Actions" };
    const c = nextCutoff(auto.cutoff_day); const left = daysBetween(todayIso(), c);
    return { v: left === 0 ? "Today" : `${left} d`, sub: `up to ${fmtShort(c)} · ${auto.auto_send ? "sent" : "drafts to review"} on ${fmtShort(addDays(c, 1))}`, bar: pct(30 - Math.min(30, left), 30) };
  } },
];
const TO_KPI_DEFAULT = ["all", "proposed", "tobill", "cutoff"];

function BzKpis<T>({ defs, rows, prefKey, fallback, ready }: { defs: KpiDef<T>[]; rows: T[]; prefKey: string; fallback: string[]; ready: boolean }) {
  const [keys, setKeys] = useState<string[]>(fallback);
  const [edit, setEdit] = useState(false);
  useEffect(() => { loadPrefs().then((p) => { if (Array.isArray(p[prefKey]) && p[prefKey].length) setKeys(p[prefKey]); }).catch(() => {}); }, [prefKey]);
  const toggle = (k: string) => {
    const next = keys.includes(k) ? (keys.length > 1 ? keys.filter((x) => x !== k) : keys) : keys.length >= 6 ? keys : [...keys, k];
    setKeys(next); savePref(prefKey, next).catch(() => {});
  };
  const shown = keys.map((k) => defs.find((d) => d.key === k)).filter((d): d is KpiDef<T> => !!d);
  return (
    <section className="bz-kpix" style={{ ["--n" as string]: shown.length } as CSSProperties}>
      {shown.map((d, i) => {
        const r = ready ? d.calc(rows) : { v: "—", sub: "" };
        return (
          <div key={d.key} className={`bz-kx is-p${Math.min(i, 2)}`} style={{ ["--i" as string]: i }}>
            <span className="bz-kx-top"><i><Ico d={d.icon} s={15} /></i><em>{d.label}</em></span>
            <b>{r.v}</b>
            <small>{r.sub || " "}</small>
            <span className={`bz-kx-bar ${r.bar == null ? "is-ghost" : ""}`}><s style={{ width: `${r.bar ?? 0}%` }} /></span>
          </div>
        );
      })}
      <div className="bz-kx-edit">
        <button className={edit ? "is-on" : ""} onClick={() => setEdit((x) => !x)} title="Choose the figures" aria-label="Choose the figures">
          <Ico d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" s={17} />
        </button>
        {edit && (
          <>
            <div className="bz-kx-scrim" onMouseDown={() => setEdit(false)} />
            <div className="bz-kx-pop" role="dialog" aria-label="Choose the figures">
              <b>Figures on top</b>
              <small>Up to 6 — remembered for you. They follow the list's filters.</small>
              {defs.map((d) => {
                const on = keys.includes(d.key);
                return (
                  <button key={d.key} className={on ? "is-on" : ""} onClick={() => toggle(d.key)}>
                    <i>{on && <Ico d={IC.check} s={12} />}</i><span><Ico d={d.icon} s={14} /></span>{d.label}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/* ============================ the view switch: icon + name for every view (always open since 2026-11-28, as Orbit's) ============================ */
function BzSwitch({ on, onPick, badge }: { on: View; onPick: (v: View) => void; badge: Partial<Record<View, number>> }) {
  const box = useRef<HTMLDivElement>(null);
  const light = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);
  const place = (animate: boolean) => {
    const b = box.current?.querySelector<HTMLElement>("button.is-on");
    const l = light.current;
    if (!b || !l || !b.offsetWidth) return;
    l.style.transition = animate && placed.current ? "" : "none";
    l.style.transform = `translateX(${b.offsetLeft}px)`;
    l.style.width = `${b.offsetWidth}px`;
    placed.current = true;
  };
  useLayoutEffect(() => { place(true); }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => place(false));
    el.querySelectorAll("button").forEach((b) => ro.observe(b));
    ro.observe(el);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="ob-nav">
      <div ref={box} className="ob-title is-open is-fixed" role="tablist" aria-label="Billing views">
        <span ref={light} className="ob-light" aria-hidden="true" />
        {(["toinvoice", "invoices", "time", "workflows", "agent"] as View[]).map((v) => (
          <button key={v} type="button" role="tab" aria-selected={v === on} aria-label={V_LABEL[v]} title={V_LABEL[v]} className={v === on ? "is-on" : ""} onClick={() => onPick(v)}>
            <Ico d={V_ICON[v]} s={18} />
            {!!badge[v] && <i className="bz-sw-n">{badge[v]}</i>}
            <span className="ob-lbl">{V_LABEL[v]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** To invoice's stage, as a drop-down in the header: Everything · Proposed · automatic · Proposed · manual · To bill. */
const STAGE_HINT: Record<Stage | "all", string> = {
  all: "Drafts and work not on an invoice yet",
  auto: "Drafts the monthly cutoff made",
  manual: "Drafts someone started by hand",
  tobill: "Work and shipments logged, not on an invoice",
};
function StagePick({ value, onChange, counts }: { value: Stage | "all"; onChange: (v: Stage | "all") => void; counts: Record<Stage | "all", number> }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  const label = (k: Stage | "all") => (k === "all" ? "Everything" : STAGE_LABEL[k]);
  return (
    <div className={`bz-stp ${value !== "all" ? "is-set" : ""} ${open ? "is-open" : ""}`}>
      <button type="button" className={`bz-stp-btn is-${value}`} onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} title="Which ones to show">
        {value === "all" ? <Ico d={IC.box} s={15} /> : <em />}
        <span>{label(value)}</span><i>{counts[value]}</i>
        <svg className="bz-stp-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <>
          <div className="bz-kx-scrim" onMouseDown={() => setOpen(false)} />
          <div className="bz-stp-pop" role="listbox" aria-label="Show">
            <b className="bz-stp-h">Show</b>
            {(["all", "auto", "manual", "tobill"] as const).map((k) => (
              <button key={k} type="button" role="option" aria-selected={value === k} className={`bz-stp-opt is-${k} ${value === k ? "is-on" : ""}`} onClick={() => { onChange(k); setOpen(false); }}>
                <span className="bz-stp-dot">{k === "all" ? <Ico d={IC.box} s={14} /> : <em />}</span>
                <span className="bz-stp-t"><b>{label(k)}</b><small>{STAGE_HINT[k]}</small></span>
                <i>{counts[k]}</i>
                <span className="bz-stp-ck">{value === k && <Ico d={IC.check} s={14} />}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Logged: what each row is — By person / client / service (hours) or product — a drop-down in the header (as To invoice's stage). */
const G_LABEL: Record<TGroup, string> = { person: "By person", client: "By client", service: "By service", product: "By product" };
const G_HINT: Record<TGroup, string> = { person: "Who logged it", client: "Which client it was for", service: "Which of the client's services", product: "Which product was shipped" };
const G_ICO: Record<TGroup, string> = {
  person: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21a8 8 0 0 1 16 0",
  client: "M3 21h18M5 21V7l7-4 7 4v14M9 21v-4h6v4",
  service: IC.clock,
  product: IC.box,
};
function GroupPick({ value, onChange, options, counts }: { value: TGroup; onChange: (v: TGroup) => void; options: TGroup[]; counts: Record<TGroup, number> | null }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  const v = options.includes(value) ? value : options[0];
  return (
    <div className={`bz-stp bz-gp ${open ? "is-open" : ""}`}>
      <button type="button" className="bz-stp-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} title="What each row is">
        <Ico d={G_ICO[v]} s={15} /><span>{G_LABEL[v]}</span>{counts && <i>{counts[v]}</i>}
        <svg className="bz-stp-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <>
          <div className="bz-kx-scrim" onMouseDown={() => setOpen(false)} />
          <div className="bz-stp-pop" role="listbox" aria-label="Group by">
            <b className="bz-stp-h">One row per</b>
            {options.map((k) => (
              <button key={k} type="button" role="option" aria-selected={v === k} className={`bz-stp-opt ${v === k ? "is-on" : ""}`} onClick={() => { onChange(k); setOpen(false); }}>
                <span className="bz-stp-dot"><Ico d={G_ICO[k]} s={14} /></span>
                <span className="bz-stp-t"><b>{G_LABEL[k]}</b><small>{G_HINT[k]}</small></span>
                <i>{counts ? counts[k] : ""}</i>
                <span className="bz-stp-ck">{v === k && <Ico d={IC.check} s={14} />}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Time's month: a calendar button next to Actions (as Clients' "as of" day) — the month shows on it when it isn't this one. */
function MonthPick({ value, onChange }: { value: Date; onChange: (d: Date) => void }) {
  /* BASE 2026-11-29: the month as a pill in the header (as the group / stage drop-downs): ‹ Nov 2026 › — the label opens the year */
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(value.getFullYear());
  const now = new Date();
  const isNow = value.getFullYear() === now.getFullYear() && value.getMonth() === now.getMonth();
  const label = `${MONTHS[value.getMonth()].slice(0, 3)} ${value.getFullYear()}`;
  const shift = (n: number) => { const d = new Date(value.getFullYear(), value.getMonth() + n, 1); if (d <= new Date(now.getFullYear(), now.getMonth(), 1)) onChange(d); };
  const atNow = value.getFullYear() === now.getFullYear() && value.getMonth() >= now.getMonth();
  useEffect(() => { if (open) setYear(value.getFullYear()); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  const pick = (y: number, m: number) => { onChange(new Date(y, m, 1)); setOpen(false); };
  return (
    <div className={`bz-mp ${isNow ? "" : "is-set"} ${open ? "is-open" : ""}`}>
      <button type="button" className="bz-mp-arr" onClick={() => shift(-1)} aria-label="Previous month" title="Previous month"><Ico d="M15 18l-6-6 6-6" s={15} /></button>
      <button type="button" className="bz-mp-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={open} title={isNow ? "This month — pick another" : `${MONTHS[value.getMonth()]} ${value.getFullYear()} — pick another`}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="4" /><path d="M8 3v4M16 3v4M3.5 10h17" /><circle cx="12" cy="15" r="1.4" fill="currentColor" stroke="none" /></svg>
        <span>{label}</span>
      </button>
      <button type="button" className="bz-mp-arr" onClick={() => shift(1)} disabled={atNow} aria-label="Next month" title="Next month"><Ico d="M9 18l6-6-6-6" s={15} /></button>
      {open && (
        <>
          <div className="bz-kx-scrim" onMouseDown={() => setOpen(false)} />
          <div className="bz-mp-pop" role="dialog" aria-label="Pick the month">
            <header>
              <button type="button" onClick={() => setYear((y) => y - 1)} aria-label="Previous year"><Ico d="M15 18l-6-6 6-6" s={15} /></button>
              <b>{year}</b>
              <button type="button" onClick={() => setYear((y) => y + 1)} aria-label="Next year" disabled={year >= now.getFullYear()}><Ico d="M9 18l6-6-6-6" s={15} /></button>
            </header>
            <div className="bz-mp-grid">
              {MONTHS.map((m, i) => {
                const future = year > now.getFullYear() || (year === now.getFullYear() && i > now.getMonth());
                const on = year === value.getFullYear() && i === value.getMonth();
                const cur = year === now.getFullYear() && i === now.getMonth();
                return (
                  <button key={m} type="button" disabled={future} className={`${on ? "is-on" : ""} ${cur ? "is-now" : ""}`} onClick={() => pick(year, i)} style={{ ["--i" as string]: i } as CSSProperties}>
                    {m.slice(0, 3)}{cur && <i aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
            <footer>
              <button type="button" className={isNow ? "is-on" : ""} onClick={() => pick(now.getFullYear(), now.getMonth())}>This month</button>
              <button type="button" onClick={() => { const d = new Date(now.getFullYear(), now.getMonth() - 1, 1); pick(d.getFullYear(), d.getMonth()); }}>Last month</button>
            </footer>
          </div>
        </>
      )}
    </div>
  );
}

/** A checkbox inside a clickable row (doesn't open the row). */
/** A tick. The click is passed on, so shift (a range) and ⌘ / ctrl work. */
function Check({ on, some, onChange, label }: { on: boolean; some?: boolean; onChange: (on: boolean, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => void; label: string }) {
  return (
    <span role="checkbox" aria-checked={on ? true : some ? "mixed" : false} aria-label={label} tabIndex={0}
      className={`bz-check ${on ? "is-on" : some ? "is-some" : ""}`}
      onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
      onClick={(e) => { e.stopPropagation(); onChange(!on, e); }}
      onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); onChange(!on, e); } }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d={on ? "M5 12.5l4.5 4.5L19 7.5" : "M6.5 12h11"} /></svg>
    </span>
  );
}

/** Time: one person's month (by client) or one client's month (by person), day by day — a pop-up in the Billing look. */
/* BASE 2026-11-29 (c): the opened row, again — Next colours only; on the left the figures and the pickers
   (every option listed while they fit, a multi-pick dropdown once they wouldn't); on the right the month
   as invoiced / to-bill bars and one plain table of the entries, full width, no sideways scroll. */
type PickOpt = { name: string; n: number; site?: string | null };
const PK_HEAD = 30, PK_ROW = 40, PK_GAP = 18, PK_DD = 48;

function PickIcon({ o, mode }: { o: PickOpt; mode: "client" | "person" | "product" | "service" }) {
  if (o.site != null) return <ClientLogo name={o.name} website={o.site} size={26} />;
  if (mode === "person") return <Avatar name={o.name} size={26} />;
  return <span className={`bzt3-pico ${mode === "service" ? "is-svc" : ""}`}><Ico d={mode === "service" ? IC.clock : IC.box} s={13} /></span>;
}

/** One picker: a list while it fits, a dropdown (pick several) when it doesn't. */
function Picker({ label, noun, opts, on, onToggle, onClear, compact, mode, fmtA }: {
  label: string; noun: [string, string]; opts: PickOpt[]; on: Set<string>; onToggle: (n: string) => void; onClear: () => void;
  compact: boolean; mode: "client" | "person" | "product" | "service"; fmtA: (n: number) => string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const [maxH, setMaxH] = useState(360);
  useEffect(() => {
    if (!open) return;
    const r = box.current?.getBoundingClientRect();
    const lim = box.current?.closest(".bzi-modal")?.getBoundingClientRect().bottom ?? window.innerHeight;
    if (r) setMaxH(Math.max(180, Math.min(460, lim - r.bottom - 24)));
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("mousedown", off, true); window.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", off, true); window.removeEventListener("keydown", esc, true); };
  }, [open]);
  const top = Math.max(1, ...opts.map((o) => o.n));
  const row = (o: PickOpt, check: boolean) => {
    const sel = on.has(o.name);
    return (
      <button key={o.name} type="button" role="option" aria-selected={sel}
        className={`bzt3-opt ${sel ? "is-on" : ""} ${on.size && !sel ? "is-dim" : ""} ${o.n ? "" : "is-zero"}`} onClick={() => onToggle(o.name)}>
        {check && <span className="bzt3-cb">{sel && <Ico d={IC.check} s={11} />}</span>}
        <PickIcon o={o} mode={mode} />
        <span className="bzt3-opt-t"><em>{o.name}</em>{!check && <u><s style={{ width: `${(o.n / top) * 100}%` }} /></u>}</span>
        <b>{o.n ? fmtA(o.n) : "—"}</b>
      </button>
    );
  };
  const head = (
    <h3 className="bzt3-ph">{label}
      {on.size > 0 ? <button type="button" onClick={onClear}>Clear{on.size > 1 ? ` ${on.size}` : ""}</button> : <small>{opts.length} {opts.length === 1 ? noun[0] : noun[1]}</small>}
    </h3>
  );
  if (!compact) return <section className="bzt3-pick">{head}<div className="bzt3-opts" role="listbox" aria-multiselectable="true">{opts.map((o) => row(o, false))}</div></section>;
  const picked = opts.filter((o) => on.has(o.name));
  const shownOpts = q ? opts.filter((o) => o.name.toLowerCase().includes(q.toLowerCase())) : opts;
  return (
    <section className="bzt3-pick is-dd" ref={box}>
      {head}
      <button type="button" className={`bzt3-dd ${open ? "is-open" : ""} ${on.size ? "is-set" : ""}`} onClick={() => setOpen((x) => !x)} aria-haspopup="listbox" aria-expanded={open}>
        {picked.length === 1 ? <PickIcon o={picked[0]} mode={mode} /> : <span className="bzt3-dd-n">{on.size || opts.length}</span>}
        <span className="bzt3-dd-l">{picked.length === 0 ? `All ${noun[1]}` : picked.length === 1 ? picked[0].name : `${picked.length} ${noun[1]}`}</span>
        <Ico d="M6 9l6 6 6-6" s={15} />
      </button>
      {open && (
        <div className="bzt3-pop" style={{ maxHeight: maxH }}>
          {opts.length > 7 && (
            <label className="bzt3-q"><Ico d={IC.search} s={14} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find a ${noun[0]}`} /></label>
          )}
          <div className="bzt3-pop-l" role="listbox" aria-multiselectable="true">
            {shownOpts.map((o) => row(o, true))}
            {!shownOpts.length && <p className="bzt3-none">No {noun[0]} called that.</p>}
          </div>
          <footer><button type="button" onClick={onClear} disabled={!on.size}>Clear</button><button type="button" className="is-ok" onClick={() => setOpen(false)}>Done</button></footer>
        </div>
      )}
    </section>
  );
}

const dShort = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const dWk = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short" });

function TimeDetail({ kind, title, month, entries, other, amt, fmtA, units, what, onClose, site, siteOfOther, facet, ship }: {
  kind: TGroup; id: string; title: string; month: string; entries: WorkEntry[];
  /** The client's website (its logo), and for a person's month each client's. */
  site: string; siteOfOther: (e: WorkEntry) => string | null;
  other: (e: WorkEntry) => string; colorOf: (e: WorkEntry) => string; amt: (e: WorkEntry) => number; fmtA: (n: number) => string;
  units: boolean; what: (e: WorkEntry) => string; onClose: () => void;
  /** A second way to cut it (service / product / person). */
  facet?: { label: string; of: (e: WorkEntry) => string };
  /** Products: where each shipment is — adds Delivered / On the way to the filters. */
  ship?: (e: WorkEntry) => Phase | null;
  /** Make a draft invoice for these (one client's, not invoiced yet). */
  onInvoice?: (clientId: string, entries: WorkEntry[]) => void;
  cname?: (clientId: string) => string;
}) {
  const [closing, setClosing] = useState(false);
  const [who, setWho] = useState<Set<string>>(() => new Set());
  const [fac, setFac] = useState<Set<string>>(() => new Set());
  const [day, setDay] = useState<string | null>(null);
  // the table's own filters and sort, from its column headers (like every list in the app)
  const [view, setView] = useState<FView>(() => emptyView());
  const close = () => { setClosing(true); window.setTimeout(onClose, 200); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (set: (f: (s: Set<string>) => Set<string>) => void) => (n: string) => set((s) => { const x = new Set(s); if (x.has(n)) x.delete(n); else x.add(n); return x; });
  const sum = (es: WorkEntry[]) => round2(es.reduce((s, e) => s + amt(e), 0));
  // each filter applies to the others' lists, so they show what's left
  const byClient = kind === "client" || kind === "service";
  const otherLabel = byClient ? "Person" : "Client";
  const whatLabel = units ? (kind === "product" ? "Shipped by" : "Product") : "Work";
  const tFields = useMemo<FField<WorkEntry>[]>(() => {
    const opts = (get: (e: WorkEntry) => string) => () => Array.from(new Set(entries.map(get))).sort().map((v) => ({ value: v, label: v }));
    return [
      { key: "day", label: "Day", group: "Entry", type: "date", get: (e) => e.date },
      { key: "who", label: otherLabel, group: "Entry", type: "select", get: other, options: opts(other) },
      { key: "what", label: whatLabel, group: "Entry", type: "select", get: what, options: opts(what) },
      ...(ship ? [{ key: "delivery", label: "Delivery", group: "Entry", type: "select" as const, get: (e: WorkEntry) => ship(e) ?? "none",
        options: () => [{ value: "sent", label: "On the way" }, { value: "delivered", label: "Delivered" }, { value: "returned", label: "Returned" }, { value: "none", label: "No tracking" }] }] : []),
      { key: "invoice", label: "Invoice", group: "Entry", type: "select", get: (e) => (e.invoice_id ? "billed" : "open"), options: () => [{ value: "open", label: "To bill" }, { value: "billed", label: "Invoiced" }] },
      { key: "amount", label: units ? "Units" : "Hours", group: "Entry", type: "number", get: amt },
    ];
  }, [entries, units, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  // header filters count everywhere (figures, pickers, bars); the sort only orders the table
  const vOk = useMemo(() => new Set(applyView(entries, tFields, { ...view, sort: [] }).map((e) => e.id)), [entries, tFields, view]);
  const pass = (e: WorkEntry, skip?: "who" | "fac" | "day") =>
    vOk.has(e.id) && (skip === "who" || !who.size || who.has(other(e))) && (skip === "fac" || !fac.size || !facet || fac.has(facet.of(e)))
    && (skip === "day" || !day || e.date === day);
  const deps = [entries, who, fac, day, vOk];
  const shown = useMemo(() => entries.filter((e) => pass(e)), deps); // eslint-disable-line react-hooks/exhaustive-deps
  const total = sum(shown);
  const billed = sum(shown.filter((e) => e.invoice_id));
  // every option stays listed (the list doesn't jump); what the other filters leave shows as its amount
  const optsOf = (key: (e: WorkEntry) => string, skip: "who" | "fac", siteOf?: (e: WorkEntry) => string | null): PickOpt[] => {
    const m = new Map<string, PickOpt>();
    entries.forEach((e) => { const k = key(e); if (!m.has(k)) m.set(k, { name: k, n: 0, site: siteOf ? siteOf(e) : undefined }); });
    entries.filter((e) => pass(e, skip)).forEach((e) => { m.get(key(e))!.n += amt(e); });
    return Array.from(m.values()).map((o) => ({ ...o, n: round2(o.n) })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  };
  const split = useMemo(() => optsOf(other, "who", siteOfOther), deps); // eslint-disable-line react-hooks/exhaustive-deps
  const facets = useMemo(() => (facet ? optsOf(facet.of, "fac") : []), deps); // eslint-disable-line react-hooks/exhaustive-deps
  // the month's days as bars: invoiced at the bottom, still to bill on top
  const ym = (entries[0]?.date ?? todayIso()).slice(0, 7);
  const [yy, mm] = ym.split("-").map(Number);
  const nDays = new Date(yy, mm, 0).getDate();
  const bars = useMemo(() => {
    const out = Array.from({ length: nDays }, (_, i) => ({ d: `${ym}-${String(i + 1).padStart(2, "0")}`, inv: 0, open: 0 }));
    entries.filter((e) => pass(e, "day")).forEach((e) => { const b = out[Number(e.date.slice(8, 10)) - 1]; if (!b) return; if (e.invoice_id) b.inv += amt(e); else b.open += amt(e); });
    return out;
  }, [...deps, nDays, ym]); // eslint-disable-line react-hooks/exhaustive-deps
  const peak = Math.max(1, ...bars.map((b) => b.inv + b.open));
  const peakDay = bars.reduce<string | null>((a, b) => (b.inv + b.open > 0 && (!a || b.inv + b.open > (bars.find((x) => x.d === a)!.inv + bars.find((x) => x.d === a)!.open)) ? b.d : a), null);
  const [hov, setHov] = useState<string | null>(null);
  // pointing at a day in the chart brings its first entry into view in the table
  const rowsBox = useRef<HTMLDivElement>(null);
  const pointDay = (d: string | null) => {
    setHov(d);
    if (d) rowsBox.current?.querySelector<HTMLElement>(`[data-day="${d}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const days = useMemo(() => {
    const m = new Map<string, WorkEntry[]>();
    shown.forEach((e) => { const g = m.get(e.date); if (g) g.push(e); else m.set(e.date, [e]); });
    return Array.from(m, ([d, es]) => ({ d, es: es.sort((a, b) => amt(b) - amt(a)), n: sum(es) })).sort((a, b) => (a.d < b.d ? -1 : 1));
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  // the table: day 1 first, like the month beside it (the day written once); a header's sort orders it flat
  const dayTot = useMemo(() => { const m = new Map<string, { n: number; k: number }>(); shown.forEach((e) => { const x = m.get(e.date) ?? { n: 0, k: 0 }; x.n += amt(e); x.k += 1; m.set(e.date, x); }); return m; }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const tRows = useMemo(() => (view.sort.length ? applyView(shown, tFields, { match: "all", conds: [], sort: view.sort }) : days.flatMap((g) => g.es)), [shown, days, view.sort, tFields]);
  const facetMode: "person" | "product" | "service" = !facet ? "service" : /person/i.test(facet.label) ? "person" : /product/i.test(facet.label) ? "product" : "service";
  const delivered = ship ? sum(shown.filter((e) => ship(e) === "delivered")) : 0;
  const narrowed = who.size > 0 || fac.size > 0 || !!day || view.conds.length > 0;
  const clearAll = () => { setWho(new Set()); setFac(new Set()); setDay(null); setView((v) => ({ ...v, conds: [] })); };
  const today = todayIso();

  // the pickers: all options listed while they fit under the figures; a dropdown once they'd need a scroll
  const slot = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = slot.current; if (!el) return;
    const ro = new ResizeObserver(() => setRoom(el.clientHeight));
    ro.observe(el); setRoom(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  const full = (n: number) => PK_HEAD + n * PK_ROW;
  const dd = PK_HEAD + PK_DD;
  const nF = facet ? facets.length : 0;
  const gap = facet ? PK_GAP : 0;
  const [whoDd, facDd] = !room ? [false, false]
    : full(split.length) + (facet ? full(nF) : 0) + gap <= room ? [false, false]
    : full(split.length) + (facet ? dd : 0) + gap <= room ? [false, !!facet]
    : facet && dd + full(nF) + gap <= room ? [true, false]
    : [true, !!facet];
  const pct = total ? Math.round((billed / total) * 100) : 0;
  const nOther = new Set(shown.map(other)).size;

  return createPortal(
    <div className={`bzi-backdrop ${closing ? "is-closing" : ""}`} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="bzi-modal bzt-modal bzt2 bzt3" role="dialog" aria-modal="true" aria-label={`${title} · ${month}`}>
        <header className="bzt2-head">
          {byClient ? <ClientLogo name={title} website={site} size={46} /> : kind === "product" ? <span className="bz-prod is-lg"><Ico d={IC.box} s={20} /></span> : <Avatar name={title} size={46} />}
          <div className="bzt2-head-t">
            <span>{units ? "Products shipped" : "Hours logged"} · {month}</span>
            <h2>{title}</h2>
          </div>
          <button className="bzi-x" onClick={close} aria-label="Close"><Ico d={IC.x} s={18} /></button>
        </header>
        <div className="bzt3-body">
          <aside className="bzt3-side">
            <div className="bzt3-hero">
              <small>{units ? "Shipped" : "Logged"} · {narrowed ? "what's shown" : month}</small>
              <b>{fmtA(total)}</b>
              <div className="bzt3-meter"><s style={{ width: `${pct}%` }} /></div>
              <p><span><i className="is-inv" />{fmtA(billed)} invoiced</span><span><i className="is-open" />{fmtA(round2(total - billed))} to bill</span></p>
            </div>
            <div className="bzt3-tiles">
              <span><b>{days.length}</b><small>{days.length === 1 ? "day" : "days"}</small></span>
              {ship
                ? <span><b>{fmtA(delivered)}</b><small>delivered</small></span>
                : <span><b>{nOther}</b><small>{byClient ? (nOther === 1 ? "person" : "people") : (nOther === 1 ? "client" : "clients")}</small></span>}
            </div>
            <div className="bzt3-slot" ref={slot}>
              <Picker label={byClient ? "By person" : "By client"} noun={byClient ? ["person", "people"] : ["client", "clients"]} opts={split} on={who}
                onToggle={toggle(setWho)} onClear={() => setWho(new Set())} compact={whoDd} mode={byClient ? "person" : "client"} fmtA={fmtA} />
              {facet && (
                <Picker label={facet.label} noun={facetMode === "person" ? ["person", "people"] : facetMode === "product" ? ["product", "products"] : ["service", "services"]}
                  opts={facets} on={fac} onToggle={toggle(setFac)} onClear={() => setFac(new Set())} compact={facDd} mode={facetMode} fmtA={fmtA} />
              )}
            </div>
          </aside>

          {/* the month, top to bottom: one row a day, invoiced / to bill side by side; hover to point, click to keep only that day */}
          <section className="bzt3-card bzt3-month">
            <header>
              <h3>{month.split(" ")[0]}<small>day by day</small></h3>
              <p className="bzt3-legend"><span><i className="is-inv" />Invoiced</span><span><i className="is-open" />To bill</span></p>
            </header>
            <div className="bzt3-days" role="list" aria-label="The month, day by day" onMouseLeave={() => setHov(null)} style={{ ["--n" as string]: bars.length } as CSSProperties}>
              {bars.map((b, i) => {
                const n = b.inv + b.open; const on = day === b.d; const wkd = new Date(`${b.d}T12:00:00`).getDay();
                return (
                  <button key={b.d} type="button" role="listitem" disabled={!n && !on} onClick={() => setDay(on ? null : b.d)} onMouseEnter={() => pointDay(n ? b.d : null)}
                    className={`bzt3-dr ${on ? "is-on" : ""} ${day && !on ? "is-dim" : ""} ${n ? "" : "is-empty"} ${wkd === 0 || wkd === 6 ? "is-we" : ""} ${wkd === 1 && i ? "is-mon" : ""} ${b.d === today ? "is-today" : ""} ${hov === b.d ? "is-hov" : ""} ${b.d === peakDay ? "is-peak" : ""}`}
                    title={n ? `${dWk(b.d)} ${dShort(b.d)} · ${fmtA(round2(n))}${b.open ? ` · ${fmtA(round2(b.open))} to bill` : ""}` : `${dWk(b.d)} ${dShort(b.d)}`}>
                    <span className="bzt3-dl"><b>{Number(b.d.slice(8))}</b><small>{dWk(b.d).slice(0, 2)}</small></span>
                    <span className="bzt3-dt">
                      {n > 0 && (
                        <span className="bzt3-db" style={{ width: `${Math.max(6, (n / peak) * 100)}%`, ["--i" as string]: i } as CSSProperties}>
                          {b.inv > 0 && <i className="is-inv" style={{ flexGrow: b.inv }} />}
                          {b.open > 0 && <i className="is-open" style={{ flexGrow: b.open }} />}
                        </span>
                      )}
                    </span>
                    <em>{n ? fmtA(round2(n)) : ""}</em>
                  </button>
                );
              })}
            </div>
            <footer className="bzt3-mfoot">
              {peakDay ? <span>Busiest <b>{dWk(peakDay)} {dShort(peakDay)}</b> · {fmtA(round2(peak))}</span> : <span>Nothing this month</span>}
              {day && <button type="button" onClick={() => setDay(null)}>Every day</button>}
            </footer>
          </section>

          <section className="bzt3-card bzt3-list">
              <header className="bzt3-lh">
                <h3>Entries<small>{shown.length} · {fmtA(total)}</small></h3>
                {narrowed && <button type="button" className="bzt3-clear" onClick={clearAll}>Clear filters</button>}
              </header>
              <div className={`bzt3-table ${ship ? "is-ship" : ""}`} role="table">
                <div className="bzt3-tr is-head" role="row">
                  {tFields.map((f) => (
                    <span key={f.key} role="columnheader" className={`ch-cell ${f.key === "amount" ? "is-num" : ""}`}>
                      <ColumnHead label={f.label} view={view} onView={setView} rows={entries} fields={[f]} sortKey={f.key} />
                    </span>
                  ))}
                </div>
                <div className="bzt3-rows" ref={rowsBox}>
                  {tRows.map((e, i) => {
                    const ph = ship?.(e) ?? null; const s = siteOfOther(e); const first = i === 0 || tRows[i - 1].date !== e.date; const dt = dayTot.get(e.date);
                    return (
                      <div key={e.id} className={`bzt3-tr ${first ? "is-first" : ""} ${hov === e.date ? "is-hl" : ""}`} role="row" data-day={first ? e.date : undefined} onMouseEnter={() => setHov(e.date)} onMouseLeave={() => setHov(null)}>
                        <span className="bzt3-d">{first && <><b>{dShort(e.date)}</b><small>{dWk(e.date)}{dt && dt.k > 1 && !view.sort.length ? ` · ${fmtA(round2(dt.n))}` : ""}</small></>}</span>
                        <span className="bzt3-who">{s != null ? <ClientLogo name={other(e)} website={s} size={24} /> : <Avatar name={other(e)} size={24} />}<em>{other(e)}</em></span>
                        <span className="bzt3-what" title={what(e)}>{what(e)}</span>
                        {ship && <span><em className={`bzt3-pill is-${ph ?? "none"}`}>{ph === "delivered" ? <><Ico d={IC.check} s={11} />Delivered</> : ph === "sent" ? <><i />On the way</> : ph === "returned" ? "Returned" : "No tracking"}</em></span>}
                        <span><em className={`bzt3-pill ${e.invoice_id ? "is-inv" : "is-open"}`}>{e.invoice_id ? "Invoiced" : "To bill"}</em></span>
                        <strong className="is-num">{fmtA(amt(e))}</strong>
                      </div>
                    );
                  })}
                  {!days.length && <p className="bzt3-none is-big">Nothing with these filters. <button type="button" onClick={clearAll}>Clear them</button></p>}
                </div>
              </div>
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
