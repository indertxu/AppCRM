import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PageLoader } from "../../framework/AppLayout";
import { supabase } from "../../../components/api/supabase";
import { useAuth } from "../../../components/api/authContext";
import NewUserModal, { LEVELS, type NewUserPayload } from "./NewUserModal";
import UsersView, { type UserRow } from "./UsersView";
import UserDetailModal from "./UserDetailModal";
import OrgSteps from "./OrgSteps";
import BaseCatalog from "./BaseCatalog";
import { useSecuritySection, PanelAccess, ClientEditAccess } from "./PageAccessModal";
import Select from "../../framework/Select";
import TaskSettings from "./TaskSettings";
import { FolderTemplatesEditor } from "../clients/ClientDirectory";
import HoursEditor from "../calendar/HoursEditor";
import { CutoffsEditor } from "../calendar/CalendarSettingsModal";
import { TimeOffApprovals, TimeOffAllowances, PublicHolidays } from "../calendar/TimeOffRequest";
import "../calendar/CalendarSettingsModal.css";
import CalendarSources from "../calendar/CalendarSources";
import CalendarAccess from "../calendar/CalendarAccess";
import { usePageAccess, useNavSection, levelName, levelBase, type PageKey } from "../../framework/pageAccess";
import { SuperAdminSwitch } from "../../framework/SuperAdmin";
import Integrations from "./Integrations";
import { connectOutlook, completeOutlookConnect, outlookStatus, disconnectOutlook, outlookConnectError, OUTLOOK_CONNECTION_EVENT } from "../../api/outlookSync";
import InterfaceSettings from "./InterfaceSettings";
import AccountSettings from "./AccountSettings";
import { readDockMode, modeFromDetail, dockModeFrom, DOCK_MODE_EVENT, type DockLabelMode } from "../../framework/dockPrefs";
import { LANGS, getLang } from "../../../components/framework/i18n/i18n";
import { loadPrefs, isSalesLead } from "../companies/companiesApi";
import { CompanySettings, SettingsShell, SettingsHubCtx } from "../companies/CompaniesPage";
import { AutoInvoiceSettings } from "../billing/AutoInvoiceModal";
import { ContactSettings } from "../contacts/ContactsPage";
import { useLocation, useNavigate } from "react-router-dom";
import "./SettingsPage.css";
import "./SettingsModern.css";

const levelLabel = (id: string | null) => (id ? levelName(id) : "—");

type View = "home" | "users" | "organization" | "account" | "company" | "interface" | "integrations" | "catalog" | "tasks" | "mgmtpage" | "clientpage" | "companiespage" | "contactspage"
  | "ticketspage" | "calendarpage" | "projectspage" | "successpage" | "marketingpage" | "billingpage";
/** Which Page-access panel opens each view (Settings → Organization → Page access → Settings). */
const VIEW_PANEL: Partial<Record<View, string>> = {
  organization: "settings.organization",
  catalog: "settings.catalog",
  calendarpage: "settings.calendar",
};
/** The page a settings section belongs to: someone who can't open that page doesn't get its settings either
 *  Any one of the pages listed is enough. */
const VIEW_PAGES: Partial<Record<View, PageKey[]>> = {
  catalog: ["clients", "projects"],
  mgmtpage: ["management"],
  billingpage: ["management"],
  companiespage: ["companies"],
  contactspage: ["contacts"],
  clientpage: ["clients"],
  ticketspage: ["tickets"],
  calendarpage: ["calendar"],
  projectspage: ["projects"],
  successpage: ["success"],
  marketingpage: ["marketing"],
};
/** Pages whose settings are only their Security section for now (Bosses and superadmins). */
const SECURITY_ONLY: { view: View; page: PageKey; icon: string; title: string; sub: string; accent: string; svg: string }[] = [
  { view: "projectspage", page: "projects", icon: "folder", title: "Projects page", sub: "Which projects people see", accent: "#0a6f4d", svg: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8 13h8" },
  { view: "successpage", page: "success", icon: "heart", title: "Customer success page", sub: "Which clients people follow up", accent: "#e0798c", svg: "M12 20.5s-7.5-4.4-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.8-7.5 10.2-7.5 10.2z" },
  { view: "marketingpage", page: "marketing", icon: "megaphone", title: "Marketing page", sub: "Which lists and campaigns people see", accent: "#9b6fd0", svg: "M4 10v4a1 1 0 0 0 1 1h2l5 4V5L7 9H5a1 1 0 0 0-1 1zM16 9.5a3.5 3.5 0 0 1 0 5M18.5 7a7 7 0 0 1 0 10" },
];

export const DOCK_PINNED_KEY = "next.dockPinned";
export const DOCK_PINNED_EVENT = "next:dock-pinned";
export const DOCK_LABELS_KEY = "next.dockLabels";
export const DOCK_LABELS_EVENT = "next:dock-labels";

export default function SettingsPage() {
  const { session, role, isSuperadmin } = useAuth() as any;
  console.log("my role →", role);
  const isBoss = (role ?? "").toString().toLowerCase() === "boss";
  /** Who may edit Page access: by SECURITY LEVEL (read live, as Organization shows it). */
  const { level: secLevel, isSuper: secSuper, canPanel, ready: accessReady, canSee: canSeePage } = usePageAccess();
  const canEditAccess = levelBase(secLevel) === "boss" || secSuper || isSuperadmin === true;
  console.log("[page-access] security level (live) →", secLevel, "| can edit:", canEditAccess);
  const isManager = role === "consultancy_manager" || role === "sales_manager"
    || role === "customer_success" || role === "it_manager"
    || role === "marketing_manager" || role === "hr_manager";
  const canManage = isBoss || isManager;

  const allowedLevels = isBoss
    ? LEVELS.map((l) => l.id)
    : role === "consultancy_manager"
    ? ["consultant"]
    : role === "sales_manager"
    ? ["sales"]
    : [];

  const [viewRaw, setView] = useState<View>("home");
  /** Companies / Contacts set-up (fields, lists, import, export, clean-up): sales leads. */
  const crmLead = isSalesLead({ role, is_superadmin: isSuperadmin === true });
  // Opened from the Companies or Contacts page ("… settings"): go straight to that section.
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const v0 = (location.state as any)?.settingsView as View | undefined;
    if (!v0) return;
    const v: View = v0 === "mgmtpage" ? "billingpage" : v0;   // Management's settings are part of Billing's now
    setView(v);
    navigate(location.pathname, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);
  // Global search → Settings › a section (deep link "settings/<view>[/<tab>]").
  useNavSection("/settings", 0, (part) => {
    const views: View[] = ["home", "organization", "account", "company", "interface", "catalog", "tasks", "mgmtpage", "clientpage", "companiespage", "contactspage", "ticketspage", "calendarpage", "projectspage", "successpage", "marketingpage", "billingpage"];
    if ((views as string[]).includes(part)) setView((part === "mgmtpage" ? "billingpage" : part) as View);
  });
  // A panel switched off in Page access can't be opened (also not while it's open).
  /** May this person open a settings section: its panel isn't switched off and they can open its page. */
  const viewOpen = (v: View) => {
    const panel = VIEW_PANEL[v], pages = VIEW_PAGES[v];
    if (panel && !(accessReady && canPanel(panel))) return false;
    if (pages && !(accessReady && pages.some((pg) => canSeePage(pg)))) return false;
    if (SECURITY_ONLY.some((x) => x.view === v) && !canEditAccess) return false;
    if (v === "company" && !isBoss) return false; // plan & billing: the owner (role boss), like the page itself
    return true;
  };
  const view: View = viewOpen(viewRaw) ? viewRaw : "home";
  /* BASE 2026-11-29: the pages' settings grouped as the menu: Orbit and Growth each open on their first page, with a switch */
  const HUBS: { k: string; title: string; members: { v: View; label: string }[] }[] = [
    { k: "orbit", title: "Orbit", members: [{ v: "companiespage", label: "Companies" }, { v: "contactspage", label: "Contacts" }, { v: "clientpage", label: "Clients" }, { v: "projectspage", label: "Projects" }] },
    { k: "growth", title: "Growth", members: [{ v: "successpage", label: "Customer success" }, { v: "marketingpage", label: "Marketing" }] },
  ];
  const memberOpen = (v: View) => viewOpen(v) && (crmLead || (v !== "companiespage" && v !== "contactspage"));
  const hubOf = (v: View) => HUBS.find((h) => h.members.some((m) => m.v === v)) ?? null;
  const hubSwitch = (v: View) => {
    const h = hubOf(v); if (!h) return null;
    const ms = h.members.filter((m) => memberOpen(m.v));
    if (ms.length < 2) return null;
    return (
      <div className="sx-hubseg" role="tablist" aria-label={h.title}>
        <b>{h.title}</b>
        {ms.map((m) => <button key={m.v} type="button" role="tab" aria-selected={m.v === v} className={m.v === v ? "is-on" : ""} onClick={() => setView(m.v)}>{m.label}</button>)}
      </div>
    );
  };
  const seesCompanyCards = (["organization", "catalog"] as View[]).some((v) => viewOpen(v));
  const [homeQ, setHomeQ] = useState("");
  // BASE: the home's switch — every column, or only one of them (remembered per browser)
  const [homeCol, setHomeColRaw] = useState<"all" | "you" | "workspace" | "pages">(() => { try { const v = localStorage.getItem("st-home-col"); return v === "you" || v === "workspace" || v === "pages" ? v : "all"; } catch { return "all"; } });
  const setHomeCol = (v: typeof homeCol) => { setHomeColRaw(v); try { localStorage.setItem("st-home-col", v); } catch { /* */ } };
  const segRef = useRef<HTMLDivElement | null>(null);
  const [segInk, setSegInk] = useState<{ l: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = segRef.current; if (!el) return;
    const fit = () => { const b = el.querySelector<HTMLElement>("button.is-on"); if (b) setSegInk({ l: b.offsetLeft, w: b.offsetWidth }); };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    el.querySelectorAll("button").forEach((b) => ro?.observe(b));
    return () => ro?.disconnect();
  }, [homeCol, viewRaw]);

  // Quick insights shown on the landing cards (loaded lazily).
  const [stats, setStats] = useState<{
    employees: number; departments: number;
    products: number; services: number;
  } | null>(null);
  useEffect(() => {
    if (!seesCompanyCards) return;
    (async () => {
      const [emp, dep, prod, svc] = await Promise.all([
        supabase.from("profiles").select("id", { count: "exact", head: true }),
        supabase.from("org_departments").select("id", { count: "exact", head: true }),
        supabase.from("products").select("id", { count: "exact", head: true }),
        supabase.from("services").select("id", { count: "exact", head: true }),
      ]);
      setStats({
        employees: emp.count ?? 0,
        departments: dep.count ?? 0,
        products: prod.count ?? 0,
        services: svc.count ?? 0,
      });
    })().catch(() => {});
  }, [seesCompanyCards]);

  // When the Settings icon is tapped while already on /settings, reset to home.
  useEffect(() => {
    const onReset = (e: Event) => {
      const path = (e as CustomEvent).detail;
      if (path === "/settings") setView("home");
    };
    window.addEventListener("next:nav-reset", onReset);
    return () => window.removeEventListener("next:nav-reset", onReset);
  }, []);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [selected, setSelected] = useState<UserRow | null>(null);

  const uid = session?.user?.id ?? null;

  // For the Interface card on the landing: the language and how the sidebar shows names.
  const [dockMode, setDockModeState] = useState<DockLabelMode>(readDockMode);
  useEffect(() => {
    const on = (e: Event) => setDockModeState(modeFromDetail((e as CustomEvent).detail));
    window.addEventListener(DOCK_MODE_EVENT, on);
    loadPrefs().then((p) => { const m = dockModeFrom(p, null); if (m) setDockModeState(m); }).catch(() => {});
    return () => window.removeEventListener(DOCK_MODE_EVENT, on);
  }, []);

  // Outlook connection state
  const [outlookConnected, setOutlookConnected] = useState<boolean | null>(null);
  const [outlookBusy, setOutlookBusy] = useState(false);
  const [outlookError, setOutlookError] = useState<string | null>(() => outlookConnectError());
  useEffect(() => {
    (async () => {
      const returning = !!outlookConnectError() || !!sessionStorage.getItem("ms_oauth_pending");
      const finished = await completeOutlookConnect().catch(() => false);
      const status = await outlookStatus().catch(() => false);
      setOutlookConnected(finished || status);
      setOutlookError(finished || status ? null : outlookConnectError());
      // Just back from Microsoft: show the result where the button is.
      if (finished || returning) setView("integrations");
    })();
  }, []);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail ?? {};
      if (d.connected) { setOutlookConnected(true); setOutlookError(null); }
      else setOutlookError(d.error ?? null);
    };
    window.addEventListener(OUTLOOK_CONNECTION_EVENT, on);
    return () => window.removeEventListener(OUTLOOK_CONNECTION_EVENT, on);
  }, []);
  /** BASE: connecting Outlook asks for calendar + mail in one go (Integrations). */
  const [mailBusy, setMailBusy] = useState(false);
  const connectMail = async () => {
    setMailBusy(true); setOutlookError(null);
    const ok = await connectOutlook({ withMail: true }).catch(() => false);
    setMailBusy(false);
    if (ok) setOutlookConnected(true); else setOutlookError(outlookConnectError());
  };
  const handleOutlook = async () => {
    if (outlookConnected) {
      setOutlookBusy(true);
      await disconnectOutlook().catch(() => {});
      setOutlookConnected(false);
      setOutlookBusy(false);
    } else {
      // Microsoft opens in a popup; this page stays put and finishes the connection.
      setOutlookBusy(true); setOutlookError(null);
      const ok = await connectOutlook().catch(() => false);
      setOutlookBusy(false);
      if (ok) setOutlookConnected(true);
      else setOutlookError(outlookConnectError());
    }
  };

  const loadUsers = async () => {
    setLoading(true);
    const { data, error } = await supabase.functions.invoke("manage-users", { body: { action: "list" } });
    setLoading(false);
    if (error) return;
    setUsers((data?.users as UserRow[]) ?? []);
  };

  useEffect(() => {
    if (canManage) loadUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManage]);

  const createUser = async (p: NewUserPayload): Promise<string | null> => {
    const { data, error } = await supabase.functions.invoke("manage-users", { body: { action: "create", user: p } });
    if (error) return error.message ?? "Could not create user.";
    if (data?.error) return data.error as string;
    await loadUsers();
    return null;
  };

  const updateUser = async (id: string, fields: Partial<UserRow>): Promise<string | null> => {
    const { data, error } = await supabase.functions.invoke("manage-users", { body: { action: "update", id, fields } });
    if (error) return error.message ?? "Could not save.";
    if (data?.error) return data.error as string;
    await loadUsers();
    return null;
  };

  const resetUserPassword = async (id: string, password: string): Promise<string | null> => {
    const { data, error } = await supabase.functions.invoke("manage-users", { body: { action: "reset_password", id, password } });
    if (error) return error.message ?? "Could not reset password.";
    if (data?.error) return data.error as string;
    return null;
  };


  // ---- Landing ----
  if (view === "home") {
    const fmt = (n: number | undefined) => (n === undefined ? "—" : n.toLocaleString("en-GB"));
    const I = (...d: string[]) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d.map((x, i) => <path key={i} d={x} />)}</svg>;
    type Tile = { v: View; title: string; sub: string; accent: string; icon: ReactNode; stats?: [string, string][]; keys?: string };
    const workspace: Tile[] = [
      { v: "organization", title: "Organization", sub: "People, departments & who can open each page", accent: "#12b57f", keys: "people users departments structure access security",
        icon: I("M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-2h12v2"), stats: [[fmt(stats?.employees), "people"], [fmt(stats?.departments), "departments"]] },
      { v: "catalog", title: "Products & Services", sub: "What you sell, its kind and its price", accent: "#3c9ae0", keys: "catalog price products services tiers kinds",
        icon: I("M3 7l9-4 9 4-9 4-9-4z", "M3 7v10l9 4 9-4V7", "M12 11v10"), stats: [[fmt(stats?.products), "products"], [fmt(stats?.services), "services"]] },
      { v: "company", title: "Plan & subscription", sub: "Your Atebiz plan, who Atebiz bills and its invoices", accent: "#0a6f4d", keys: "plan billing invoices tax cif vat entity subscription seats users company",
        icon: I("M3 7h18v12H3z", "M3 11h18M7 15h4") },
      // BASE: no proposals, so no proposal template
      // BASE: no task settings (predefined tasks / processes)
    ];
    // BASE 2026-11-29: one tile per page of the menu — Orbit and Growth hold several pages' settings, Billing holds Management's
    const firstOf = (k: string) => HUBS.find((h) => h.k === k)!.members.find((m) => memberOpen(m.v))?.v ?? null;
    const orbitV = firstOf("orbit"), growthV = firstOf("growth");
    const pageTiles: Tile[] = [
      { v: "calendarpage", title: "Calendar", sub: "Time off & approvals, public holidays, working hours and cutoffs", accent: "#3c9ae0", keys: "calendar time off vacation holidays approvals allowance hours cutoffs billing security",
        icon: I("M3 9h18M8 3v4M16 3v4", "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z") },
      ...(orbitV ? [{ v: orbitV, title: "Orbit", sub: "Companies, contacts, clients and projects: fields, imports, editing rights, folders, API access", accent: "#12b57f",
        keys: "orbit companies contacts clients projects fields sectors sources import export clean-up api documents folders mail rules editing rights security",
        icon: I("M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0", "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18") }] : []),
      ...(growthV ? [{ v: growthV, title: "Growth", sub: "Customer success and marketing: who follows up which clients, who sees lists and campaigns", accent: "#e0798c",
        keys: "growth customer success marketing campaigns lists security", icon: I("M3 17l6-6 4 4 8-8", "M14 7h7v7") }] : []),
      { v: "billingpage", title: "Billing", sub: "When invoices are made (automatic cutoff), and who sees the figures", accent: "#9b6fd0",
        keys: "billing invoices automatic auto cutoff drafts send management bonus figures security", icon: I("M4 3h16v18l-3-2-3 2-2-2-2 2-3-2-3 2z", "M8 8h8M8 12h8M8 16h5") },
    ];
    const you: Tile[] = [
      { v: "account", title: "Your account", sub: "Your name, phone, password and session", accent: "#5a7d6d", keys: "account password profile name phone job title sign out session me",
        icon: I("M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M4 21a8 8 0 0 1 16 0"), stats: [[levelLabel(secLevel ?? role), "your level"]] },
      { v: "interface", title: "Interface", sub: "Language, sidebar & toolbar order", accent: "#e0a13c", keys: "interface language idioma sprache taal spanish german dutch english sidebar menu labels small icons toolbar order",
        icon: I("M5.5 4h13A2.5 2.5 0 0 1 21 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11A2.5 2.5 0 0 1 5.5 4z", "M8 4v16"),
        stats: [[LANGS.find((l) => l.v === getLang())?.native ?? "English", "language"], [dockMode === "side" ? "Beside" : dockMode === "below" ? "Under" : "Hover", "menu labels"]] },
      { v: "integrations", title: "Integrations", sub: "Your mail and calendar accounts: Gmail, Google Calendar, Outlook", accent: "#5b6ee1",
        keys: "integrations apps connect outlook gmail google whatsapp meta facebook instagram tiktok linkedin ads youtube analytics website mail calendar",
        icon: I("M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0V7zM12 16v5") },
    ];
    const needle = homeQ.trim().toLowerCase();
    const visible = (t: Tile) => viewOpen(t.v) && (crmLead || (t.v !== "companiespage" && t.v !== "contactspage"))
      && (!needle || `${t.title} ${t.sub} ${t.keys ?? ""}`.toLowerCase().includes(needle));
    // BASE: three columns, always in this order — what's only yours, what's the company's, each page's own set-up
    const groups = [
      { k: "you", title: "Just you", sub: "Your account, how the app looks and the accounts you connect", items: you.filter(visible),
        icon: I("M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M4 21a8 8 0 0 1 16 0") },
      { k: "workspace", title: "Your company", sub: "Who works here, what you sell, how a client moves through", items: workspace.filter(visible),
        icon: I("M3 21h18M5 21V7l7-4 7 4v14M9 21v-4h6v4") },
      { k: "pages", title: "Pages", sub: "What each page of the menu carries and who sees what in it", items: pageTiles.filter(visible),
        icon: I("M4 5h16v14H4z", "M4 9h16M9 9v10") },
    ].filter((g) => g.items.length || needle);
    const shown = homeCol === "all" ? groups : groups.filter((g) => g.k === homeCol);
    let n = 0;
    return (
      <div className="sty is-home">
        <header className="sty-hero sty-top">
          <div className="sty-pill">
            <span className="sty-pill-t"><i className="sty-pill-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg></i><h1>Settings</h1></span>
            <span className="sty-pill-sep" aria-hidden="true" />
            <div className="sty-seg" ref={segRef} role="tablist" aria-label="Show">
              <i className="sty-seg-ink" aria-hidden="true" style={segInk ? { transform: `translateX(${segInk.l}px)`, width: segInk.w } : { opacity: 0 }} />
              {([["all", "All"], ["you", "Just you"], ["workspace", "Your company"], ["pages", "Pages"]] as const).map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={homeCol === k} className={homeCol === k ? "is-on" : ""} onClick={() => setHomeCol(k)}>{l}</button>
              ))}
            </div>
          </div>
          <label className="sty-search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
            <input value={homeQ} onChange={(e) => setHomeQ(e.target.value)} placeholder="Find a setting" aria-label="Find a setting" />
            {homeQ && <button onClick={() => setHomeQ("")} aria-label="Clear the search">×</button>}
          </label>
        </header>
        <div className={`sty-body sty-cols is-${homeCol}`}>
          {shown.every((g) => !g.items.length) && <p className="sty-none">Nothing matches “{homeQ}”. Try “security”, “fields” or “import”.</p>}
          {shown.map((g) => (
            <section key={g.k} className={`sty-group sty-col is-${g.k}`}>
              <div className="sty-group-h"><h2>{g.title}</h2><em className="sty-group-n">{g.items.length}</em><p>{g.sub}</p></div>
              <StyScroll>
                {g.items.map((t) => (
                  <button key={t.v} className="sty-card" style={{ ["--accent" as any]: t.accent, ["--i" as any]: n++ }} onClick={() => setView(t.v)}>
                    <span className="sty-card-top">
                      <span className="sty-ico">{t.icon}</span>
                      <svg className="sty-go" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17L17 7M9 7h8v8" /></svg>
                    </span>
                    <b>{t.title}</b>
                    <small>{t.sub}</small>
                    {t.stats && <span className="sty-stats">{t.stats.map(([v, l]) => <i key={l}><b>{v}</b> {v === "1" ? l.replace(/s$/, "") : l}</i>)}</span>}
                  </button>
                ))}
                {!g.items.length && <p className="sty-col-none">Nothing here for “{homeQ}”.</p>}
              </StyScroll>
            </section>
          ))}
        </div>
      </div>
    );
  }

  // ---- Page settings (second row) — Orbit's and Growth's pages carry their group's switch ----
  const hubbed = (el: ReactNode) => <SettingsHubCtx.Provider value={hubSwitch(view)}>{el}</SettingsHubCtx.Provider>;
  if (view === "companiespage" && crmLead) return hubbed(<CompanySettings onBack={() => setView("home")} />);
  if (view === "contactspage" && crmLead) return hubbed(<ContactSettings onBack={() => setView("home")} />);
  if (view === "clientpage") return hubbed(<ClientPageSettings onBack={() => setView("home")} canManage={canManage || isSuperadmin === true} />);
  if (view === "calendarpage") return <CalendarPageSettings onBack={() => setView("home")} />;
  if (view === "billingpage" || view === "mgmtpage") return <BillingPageSettings onBack={() => setView("home")} />;
  {
    const so = SECURITY_ONLY.find((x) => x.view === view);
    if (so) return hubbed(<PageOnlySettings page={so.page} icon={so.icon} title={so.title} sub={so.sub} onBack={() => setView("home")} />);
  }

  // ---- Organization ----
  if (view === "organization") {
    // BASE: step by step in side-by-side panels (departments → people → security), no map; no page header —
    // the back arrow and the superadmin crown sit in the Departments panel
    return (
      <div className="st st-org st-org-steps">
        <OrgSteps canManage={canManage} onBack={() => setView("home")} corner={<SuperAdminSwitch compact />} />
      </div>
    );
  }

  // ---- Catalog (products & services) ----
  if (view === "catalog") {
    return (
      <div className="st">
        {/* BASE: one simple page (name, kind, billing, price / tiers) instead of the full catalog studio */}
        <BaseCatalog onBack={() => setView("home")} />
      </div>
    );
  }


  // ---- Tasks: quick → process rule, predefined tasks & processes ----
  if (view === "tasks") {
    return <TaskSettings onBack={() => setView("home")} canManage={canManage || isSuperadmin === true} />;
  }


  // ---- Users ----
  if (view === "users") {
    return (
      <div className="st">
        <UsersView
          users={users}
          loading={loading}
          scope={isBoss ? "All users" : "Your department"}
          onBack={() => setView("home")}
          onNew={() => setShowCreate(true)}
          onOpen={(u) => setSelected(u)}
        />
        {showCreate && (
          <NewUserModal allowedLevels={allowedLevels} onCreate={createUser} onClose={() => setShowCreate(false)} />
        )}
        {selected && (
          <UserDetailModal
            user={selected}
            canEditRole={isBoss}
            allowedLevels={allowedLevels.length ? allowedLevels : LEVELS.map((l) => l.id)}
            onSave={updateUser}
            onReset={resetUserPassword}
            onClose={() => setSelected(null)}
          />
        )}
      </div>
    );
  }

// ---- Integrations: every outside app (Outlook live; the rest on the way) ----
  if (view === "integrations") {
    return <Integrations onBack={() => setView("home")} outlook={{
      connected: outlookConnected, busy: outlookBusy || mailBusy, error: outlookError,
      onConnect: () => void connectMail(),                       // calendar + mail in one go
      onDisconnect: () => { if (outlookConnected) void handleOutlook(); },
    }} />;
  }

// ---- Interface ----
  if (view === "interface") {
    return <InterfaceSettings uid={uid} canSee={canSeePage} onBack={() => setView("home")} />;
  }

  // ---- Account ----
  if (view === "company") return <AccountSettings part="company" onBack={() => setView("home")} />;
  return <AccountSettings onBack={() => setView("home")} />;
}
/* =====================================================================
   Settings → Client page: API keys for the client files API
   (served by the manage-users Edge Function under /api).
   ===================================================================== */
interface ApiKeyRow {
  id: string; name: string; prefix: string; access: "read" | "write"; client_ids: string[] | null;
  expires_at: string | null; last_used_at: string | null; revoked_at: string | null; created_at: string;
}
/** BASE: a column's cards scroll on their own, with no bar: the edges fade where there's more,
 *  and a "More" pill at the bottom scrolls down when the list goes on. */
function StyScroll({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [edge, setEdge] = useState({ up: false, down: false });
  const fit = () => {
    const el = ref.current; if (!el) return;
    const up = el.scrollTop > 2, down = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setEdge((e) => (e.up === up && e.down === down ? e : { up, down }));
  };
  useLayoutEffect(fit);
  useEffect(() => {
    const el = ref.current; if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit); ro.observe(el);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`sty-scroll ${edge.up ? "can-up" : ""} ${edge.down ? "can-down" : ""}`}>
      <div className="sty-grid is-col" ref={ref} onScroll={fit}>{children}</div>
      <button type="button" className="sty-more" tabIndex={edge.down ? 0 : -1} aria-hidden={!edge.down}
        onClick={() => ref.current?.scrollBy({ top: Math.round(ref.current.clientHeight * 0.75), behavior: "smooth" })}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>More
      </button>
    </div>
  );
}

const API_BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/manage-users/api`;
const API_ENDPOINTS: [string, string, string, boolean][] = [
  ["GET", "/clients", "Clients this key can reach", false],
  ["GET", "/clients/{client}/tree", "Every folder (with its path) and file of a client", false],
  ["GET", "/clients/{client}/files?folder=Contracts/2026", "Files in one folder (id or path); no folder = all", false],
  ["GET", "/clients/{client}/files/{file}", "File details and a download link valid for 10 min (?redirect=1 jumps to it)", false],
  ["GET", "/clients/{client}/files/{file}/content", "The file itself", false],
  ["POST", "/clients/{client}/files?name=offer.pdf&folder=Contracts", "Upload: the body is the file; missing folders are created", true],
  ["PUT", "/clients/{client}/files/{file}", "Replace the file's content (body = new file)", true],
  ["PATCH", "/clients/{client}/files/{file}", "JSON { name, note, folder } — rename, note or move", true],
  ["DELETE", "/clients/{client}/files/{file}", "Delete the file", true],
  ["GET", "/clients/{client}/folders", "Folders with their paths", false],
  ["POST", "/clients/{client}/folders", "JSON { name, parent } — create (parent = id or path)", true],
  ["PATCH", "/clients/{client}/folders/{folder}", "JSON { name, parent } — rename or move", true],
  ["DELETE", "/clients/{client}/folders/{folder}", "Delete the folder, its subfolders and files", true],
];
const shortDate = (d: string | null) => d ? new Date(d).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" }) : "—";
const hashKey = async (t: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))))
    .map((b) => b.toString(16).padStart(2, "0")).join("");

/** A page's settings that, for now, hold only its Security section. */
/** Settings › Calendar: what the calendar runs on. People ask for their own time off from the calendar. */
function CalendarPageSettings({ onBack }: { onBack: () => void }) {
  const sec = useSecuritySection("calendar");
  const sections = [
    { k: "mine", label: "My calendars", icon: "calendar", tone: "green" as const, title: "My calendars", hint: "Which connected calendars your Calendar shows — Google Calendar, Outlook or both",
      body: <CalendarSources /> },
    { k: "approvals", label: "Approvals", icon: "flag", tone: "amber" as const, title: "Time off requests", hint: "Approve, decline or cancel what people ask for — approved holidays go straight into their calendar", body: <TimeOffApprovals /> },
    { k: "allowances", label: "Vacation days", icon: "users", tone: "green" as const, title: "Vacation days per person", hint: "The company default, and each person's own days for the year when they differ", body: <TimeOffAllowances /> },
    { k: "holidays", label: "Public holidays", icon: "star", tone: "rose" as const, title: "Public holidays", hint: "Days off for everyone: nobody is expected to work them", body: <PublicHolidays /> },
    { k: "hours", label: "Working hours", icon: "clock", tone: "blue" as const, title: "Working hours", hint: "The company's week, and where a department or a person differs", body: <div className="cws-hours-embed"><HoursEditor /></div> },
    { k: "cutoffs", label: "Billing cutoffs", icon: "euro", tone: "violet" as const, title: "Billing cutoffs", hint: "The day each billing month closes", body: <CutoffsEditor /> },
    ...(sec ? [{ k: "visibility", label: "Who sees whom", icon: "eye", tone: "blue" as const, title: "Who sees whose calendar", hint: "Who only sees their own calendar, who sees other people's — and whose",
      body: <CalendarAccess /> }] : []),
    ...(sec ? [{ k: "access", label: "Who can set it up", icon: "lock", tone: "slate" as const, title: "Who can open these settings", hint: "The people who approve time off and set holidays, hours and cutoffs",
      body: <PanelAccess panelKey="settings.calendar" what="Settings › Calendar" /> }] : []),
  ];
  return <SettingsShell icon="calendar" title="Calendar" sub="Your calendars, time off, public holidays, working hours and cutoffs" onBack={onBack} sections={sections} />;
}

/** BASE 2026-11-29 · Settings › Billing: when invoices are made (was "Auto · 1 Dec" in Billing's header) and who sees the figures
 *  (Billing in the menu is the Management page). */
function BillingPageSettings({ onBack }: { onBack: () => void }) {
  const sec = useSecuritySection("management");
  const sections = [
    { k: "auto", label: "Automatic invoices", icon: "clock", tone: "green" as const, title: "When invoices are made",
      hint: "The month's cutoff: every client with work or shipments up to it gets its invoice the next morning — as drafts or sent. Or bill now, up to any day.",
      body: <AutoInvoiceSettings /> },
    ...(sec ? [sec] : []),
  ];
  return <SettingsShell icon="euro" title="Billing" sub="When invoices are made, and who sees whose figures" onBack={onBack} sections={sections} />;
}

function PageOnlySettings({ page, icon, title, sub, onBack }: { page: PageKey; icon: string; title: string; sub: string; onBack: () => void }) {
  const sec = useSecuritySection(page);
  return (
    <SettingsShell icon={icon} title={title} sub={sub} onBack={onBack}
      sections={sec ? [sec] : [{ k: "none", label: title, icon: "lock", tone: "slate", title: "Nothing to set up yet", hint: "Settings for this page will appear here", body: <p className="st-note">Nothing to set up here yet.</p> }]} />
  );
}

export function ClientPageSettings({ onBack, canManage }: { onBack: () => void; canManage: boolean }) {
  const secSection = useSecuritySection("clients");
  const [keys, setKeys] = useState<ApiKeyRow[] | null>(null);
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState<{ name: string; access: "read" | "write"; scope: "all" | "some"; picked: string[]; expires: string } | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [askRevoke, setAskRevoke] = useState<string | null>(null);

  const load = async () => {
    const [k, c] = await Promise.all([
      supabase.from("client_api_keys").select("id, name, prefix, access, client_ids, expires_at, last_used_at, revoked_at, created_at").order("created_at", { ascending: false }),
      supabase.from("clients").select("id, name").order("name"),
    ]);
    if (k.error) { setErr(/client_api_keys/.test(k.error.message) ? "Run client_api.sql in Supabase first." : k.error.message); setKeys([]); }
    else setKeys((k.data ?? []) as ApiKeyRow[]);
    setClients(((c.data ?? []) as any[]).map((x) => ({ id: String(x.id), name: x.name ?? "" })));
  };
  useEffect(() => { load(); }, []);

  const copy = (t: string, k: string) => {
    navigator.clipboard?.writeText(t).then(() => { setCopied(k); window.setTimeout(() => setCopied(null), 1400); }).catch(() => {});
  };
  const clientName = (id: string) => clients.find((c) => c.id === id)?.name ?? "Unknown client";

  const create = async () => {
    if (!form || !form.name.trim()) return;
    if (form.scope === "some" && !form.picked.length) { setErr("Pick at least one client."); return; }
    setBusy(true); setErr(null);
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const key = "fck_" + Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
    const days = Number(form.expires);
    const { error } = await supabase.from("client_api_keys").insert({
      name: form.name.trim(), prefix: key.slice(0, 12), key_hash: await hashKey(key), access: form.access,
      client_ids: form.scope === "some" ? form.picked : null,
      expires_at: days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null,
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setFresh(key); setForm(null); setQ("");
    load();
  };
  const revoke = async (id: string) => {
    setAskRevoke(null);
    const { error } = await supabase.from("client_api_keys").update({ revoked_at: new Date().toISOString() }).eq("id", id);
    if (error) { setErr(error.message); return; }
    load();
  };

  const statusOf = (k: ApiKeyRow) => k.revoked_at ? "revoked" : k.expires_at && new Date(k.expires_at).getTime() < Date.now() ? "expired" : "active";
  const shownClients = q ? clients.filter((c) => c.name.toLowerCase().includes(q.toLowerCase())) : clients;
  const sample = `curl -H "x-api-key: fck_…" "${API_BASE}/clients"`;

  const keysBody = (
    <>
      <div className="cps-keybar">
        <p className="st-note">Each key reaches the documents and folders of all clients, or only the ones you pick. Read keys list and download; write keys also upload, replace, rename, move and delete.</p>
        {canManage && !form && <button className="cl-primary" onClick={() => { setForm({ name: "", access: "read", scope: "all", picked: [], expires: "0" }); setFresh(null); setErr(null); }}>+ New key</button>}
      </div>

      {fresh && (
        <div className="cps-fresh">
          <b>Your new key</b>
          <p>Copy it now: it won't be shown again.</p>
          <div className="cps-base is-key">
            <code>{fresh}</code>
            <button className="cps-copy" onClick={() => copy(fresh, "fresh")}>{copied === "fresh" ? "Copied" : "Copy"}</button>
          </div>
          <button className="cps-link" onClick={() => setFresh(null)}>Done</button>
        </div>
      )}

      {form && (
        <div className="cps-form">
          <div className="cl-field"><label>Name</label>
            <input className="cl-input" autoFocus placeholder="e.g. SharePoint sync" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="cps-row">
            <div className="cl-field"><label>Access</label>
              <div className="cps-seg">
                {(["read", "write"] as const).map((a) => (
                  <button key={a} className={form.access === a ? "is-on" : ""} onClick={() => setForm({ ...form, access: a })}>{a === "read" ? "Read only" : "Read & write"}</button>
                ))}
              </div>
            </div>
            <div className="cl-field"><label>Clients</label>
              <div className="cps-seg">
                <button className={form.scope === "all" ? "is-on" : ""} onClick={() => setForm({ ...form, scope: "all" })}>All clients</button>
                <button className={form.scope === "some" ? "is-on" : ""} onClick={() => setForm({ ...form, scope: "some" })}>Only some</button>
              </div>
            </div>
            <div className="cl-field"><label>Expires</label>
              <Select value={form.expires} onChange={(v) => setForm({ ...form, expires: v })}
                options={[{ value: "0", label: "Never" }, { value: "30", label: "In 30 days" }, { value: "90", label: "In 90 days" }, { value: "365", label: "In a year" }]} />
            </div>
          </div>
          {form.scope === "some" && (
            <div className="cps-pick">
              <input className="cl-input" placeholder="Search clients…" value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="cps-pick-list">
                {shownClients.map((c) => {
                  const on = form.picked.includes(c.id);
                  return (
                    <button key={c.id} className={`cps-chip ${on ? "is-on" : ""}`}
                      onClick={() => setForm({ ...form, picked: on ? form.picked.filter((x) => x !== c.id) : [...form.picked, c.id] })}>
                      <i />{c.name || "Unnamed"}
                    </button>
                  );
                })}
                {!shownClients.length && <span className="st-note">No clients match.</span>}
              </div>
            </div>
          )}
          <div className="cps-actions">
            <button className="cps-link" onClick={() => { setForm(null); setErr(null); }}>Cancel</button>
            <button className="cl-primary" disabled={busy || !form.name.trim()} onClick={create}>{busy ? "Creating…" : "Create key"}</button>
          </div>
        </div>
      )}

      {err && <p className="su-error">{err}</p>}

      <div className="cps-keys">
        {keys === null && <PageLoader fill={false} size={80} label="Loading keys" />}
        {keys?.length === 0 && !err && <p className="cps-none">No keys yet. Create one to let another app reach client documents.</p>}
        {keys?.map((k, i) => {
          const st = statusOf(k);
          return (
            <div className={`cps-key is-${st}`} key={k.id} style={{ ["--i" as any]: i }}>
              <span className="cps-key-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M15 7a4 4 0 1 1-3.9 4.9L3 20v-3h3v-3h3l2.1-2.1A4 4 0 0 1 15 7zM16 10h.01" /></svg></span>
              <div className="cps-key-main">
                <b>{k.name}</b>
                <code>{k.prefix}…</code>
              </div>
              <span className={`cps-badge is-${k.access}`}>{k.access === "write" ? "Read & write" : "Read only"}</span>
              <span className="cps-scope" title={k.client_ids?.length ? k.client_ids.map(clientName).join(", ") : undefined}>
                {k.client_ids?.length ? `${k.client_ids.length} client${k.client_ids.length === 1 ? "" : "s"}` : "All clients"}
              </span>
              <span className="cps-meta">Used {k.last_used_at ? shortDate(k.last_used_at) : "never"}</span>
              <span className="cps-meta">{k.expires_at ? `Expires ${shortDate(k.expires_at)}` : "No expiry"}</span>
              {st !== "active" ? <span className={`cps-badge is-${st}`}>{st === "revoked" ? "Revoked" : "Expired"}</span>
                : !canManage ? <span className="cps-badge is-active">Active</span>
                : askRevoke === k.id ? (
                  <span className="cps-ask">Revoke? <button className="is-yes" onClick={() => revoke(k.id)}>Yes</button><button onClick={() => setAskRevoke(null)}>No</button></span>
                ) : <button className="cps-revoke" onClick={() => setAskRevoke(k.id)}>Revoke</button>}
            </div>
          );
        })}
      </div>
    </>
  );
  const eps = (pred: (path: string) => boolean) => (
    <div className="cps-eps">
      {API_ENDPOINTS.filter(([, path]) => pred(path)).map(([m, path, what, write], i) => (
        <div className="cps-ep" key={m + path} style={{ ["--i" as any]: i }}>
          <span className={`cps-m is-${m.toLowerCase()}`}>{m}</span>
          <code>{path}</code>
          <span className="cps-ep-d">{what}{write && <em>write</em>}</span>
        </div>
      ))}
    </div>
  );
  const active = (keys ?? []).filter((k) => statusOf(k) === "active").length;
  return (
    <SettingsShell icon="lock" title="Client page" sub="Who can edit what, standard folders, mail rules for every client, and access for other apps" onBack={onBack}
      tags={<>
        <span className="sx-tag is-ok">{active} active key{active === 1 ? "" : "s"}</span>
        <span className="sx-tag">{clients.length} clients</span>
        <span className="sx-tag">{API_ENDPOINTS.length} endpoints</span>
      </>}
      sections={[
        { k: "editing", label: "Editing rights", icon: "pen", tone: "violet", title: "Editing rights", hint: "Who can change signed products and the company inside a client",
          body: <ClientEditAccess /> },
        { k: "skeletons", label: "Folder templates", icon: "folder", tone: "amber", title: "Folder templates", hint: "Skeleton folder structures: apply one to every client at once, add it from a client's Folders tab, and give new clients the default",
          body: <FolderTemplatesEditor canEdit={canManage} /> },
        // BASE: no ticketing, so no mail routing into clients (ClientMailRulesEditor)
        { k: "keys", label: "API keys", icon: "lock", tone: "green", count: (keys ?? []).length, title: "API keys", hint: "Who can reach client documents from outside, and how much they can do", body: keysBody },
        { k: "connect", label: "Connecting", icon: "link", tone: "blue", title: "Connecting", hint: "Where to call and how to send the key",
          body: (
            <>
              <div className="cps-base">
                <span className="cps-k">Base URL</span>
                <code>{API_BASE}</code>
                <button className="cps-copy" onClick={() => copy(API_BASE, "base")}>{copied === "base" ? "Copied" : "Copy"}</button>
              </div>
              <p className="st-note">Send the key in the <code>x-api-key</code> header. Folders can be given by id or by path, like <code>Contracts/2026</code>.</p>
              <div className="cps-base is-sample">
                <code>{sample}</code>
                <button className="cps-copy" onClick={() => copy(sample, "sample")}>{copied === "sample" ? "Copied" : "Copy"}</button>
              </div>
            </>
          ) },
        { k: "clients", label: "Clients", icon: "building", tone: "violet", count: API_ENDPOINTS.filter(([, p]) => !/\/(files|folders)/.test(p)).length, title: "Clients & tree", hint: "The clients a key reaches, and everything in one client at once", body: eps((p) => !/\/(files|folders)/.test(p)) },
        { k: "files", label: "Files", icon: "note", tone: "amber", count: API_ENDPOINTS.filter(([, p]) => /\/files/.test(p)).length, title: "Files", hint: "List, download, upload, replace, rename, move and delete files", body: eps((p) => /\/files/.test(p)) },
        { k: "folders", label: "Folders", icon: "tree", tone: "indigo", count: API_ENDPOINTS.filter(([, p]) => /\/folders/.test(p)).length, title: "Folders", hint: "Create, rename, move and delete folders", body: eps((p) => /\/folders/.test(p)) },
        ...(secSection ? [secSection] : []),
      ]} />
  );
}
