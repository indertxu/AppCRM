/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type UIEvent } from "react";
import { useSecuritySection } from "../settings/PageAccessModal";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import Select from "../../framework/Select";
import { useUrlPanel, urlParam } from "../../framework/urlPanel";
import DatePicker from "../../framework/DatePicker";
import {
  listContacts, saveContact, deleteContact, listCompanies,
  myProfile, isSalesLead, listEmployees, loadContactAssignees, setContactAssignees,
  listContactFields, addContactField, updateContactField, deleteContactField,
  loadRelationshipSets, type RelationshipSets, contactStatus, contactsPage,
  contactsList, contactsIds, contactsCount, contactsRows, contactsFacets, type ContactFacets, type ServerView,
  loadPrefs, savePref,
  type Contact, type Company, type Employee, type ContactField,
  renameCustomValue, customList,
  listContactDeals, listAllDeals, setContactDeals, CONTACT_LANGUAGES, type DealRef,
  useRequiredFields,
  inheritedCompanyTags, listCrmOptions, relationshipOptions, relLabel, listCompanyFields,
  type CrmOption, type CompanyField, insertMany, deleteMany,
} from "../companies/companiesApi";
import { supabase } from "../../api/supabase";
import {
  AddressFields, PhoneField, DwFact, DwAlerts, DwDelete, StatusPills, outlookHref, teamsCallHref, mapsHref, HeroTagRow, HistorySection, phoneText,
  FilterBar, FilterChips, applyView, emptyView, useSavedViews, useStoredView, type FField,
  useBulkSelection, BulkBar, BulkCheck, inPool, type BulkAction, DataCleanup, DataTools, SettingsShell, ColumnsEditor, CustomFieldsEditor,
  ConfirmX, DealRows, MultiChoice, CustomChips, isChoiceType, RequiredFieldsEditor, InheritedTags, TypeChips, typeSortKey, NewDealButton, newDealUrl,
  MergeModal, type MergeField,
} from "../companies/CompaniesPage";
import { LushaMark, LushaReview, useLushaOn } from "../companies/LushaEnrich";
import LushaProspect from "../companies/LushaProspect";
import LushaAutoSync from "../companies/LushaAutoSync";
import "../clients/ClientsPage.css";
import "../companies/CompaniesPage.css";
import ContactImport from "./ContactImport";
import { useDataScope } from "../../framework/pageAccess";
import { PageLoader } from "../../framework/AppLayout";
import ContactExport from "./ContactExport";
import ActionsMenu, { AM_ICON } from "../../framework/ActionsMenu";
import { LinkedInExtensionModal } from "./LinkedInCapture";
import {
  isRequired, isProfileKey, missingProfile, tidyProfile, formatAddress, missingFixed, PROFILE_FIELDS,
  languageOptions, languageName, countryLabel, withProfileCodes, normalizeLinkedIn, isLinkedIn, linkedInHandle, isReservedLabel,
} from "./contactProfile";
import "./ContactsPage.css";
import "../companies/CrmModern.css";
import { NumInput } from "../../framework/NumInput";
import { ColumnHead } from "../../framework/ColumnHead";
import { useDealPhaseIndex, usePhaseOptions } from "../../api/dealPhaseIndex";

const empty = (): Contact => ({
  first_name: "", last_name: "", position: "", email: "", phone: "", phone_ext: "", landline: "", landline_ext: "", is_billing: false, notes: "", companyIds: [],
  street: "", addr_number: "", postal_code: "", city: "", province: "", country: "", language: "", linkedin: "",
});

const fullName = (c: Contact) => [c.first_name, c.last_name].filter(Boolean).join(" ") || "Unnamed";
const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** Rows kept in the page around the visible ones (the rest are spacers): 25,000 contacts stay fluid. */
const ROW_OVERSCAN = 14;
/** Rows asked from the database at a time (server mode). */
const SRV_BLOCK = 100;
/** A contact's facts as the database sends them with each row (50_contacts_server.sql). */
const srvOf = (c: Contact) => c as Contact & { __types?: string[]; __from?: Record<string, string[]>; __status?: string[]; __pipes?: string[]; __assignees?: string[]; __coNames?: Record<string, string> };

// Strip accents/diacritics so "brujula" matches "brújula".
const norm = (s: string) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export default function ContactsPage() {
  const navigate = useNavigate();
  const [contacts, setContacts] = useState<Contact[]>([]);
  /** False until the first load finishes — shows the shared loader instead of "No contacts yet". */
  const [loaded, setLoaded] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [editing, setEditing] = useState<Contact | null>(null);

  /** From any Actions menu: …?new=1 opens the form for a new one straight away. */
  useEffect(() => {
    const q = new URLSearchParams(location.search || window.location.search);
    if (q.get("new") !== "1") return;
    setEditing(empty());
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.hash);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [q, setQ] = useState("");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [assignees, setAssignees] = useState<Record<string, string[]>>({});
  const [me, setMe] = useState<{ id: string; role: string; is_superadmin: boolean } | null>(null);
  const [fields, setFields] = useState<ContactField[]>([]);
  const [showFieldSettings, setShowFieldSettings] = useState(false);
  const [columns, setColumns] = useState<string[]>(["co_type", "position", "email", "companies"]);
  const [compact, setCompact] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [linkedInOpen, setLinkedInOpen] = useState(false);
  /** Find in Lusha: search Lusha's database and import new people */
  const [prospect, setProspect] = useState(false);
  /** Lusha AutoSync: workflows that keep contacts up to date; what changed waits here to be applied */
  const [autoSync, setAutoSync] = useState(false);
  const [syncWaiting, setSyncWaiting] = useState(0);
  useEffect(() => {
    if (autoSync) return;
    void Promise.resolve(supabase.from("lusha_sync_changes").select("id", { count: "exact", head: true }).eq("status", "pending")).then((r: any) => setSyncWaiting(r?.count ?? 0), () => {});
  }, [autoSync]);
  const [rel, setRel] = useState<RelationshipSets | null>(null);
  // company types (yours: Partner…) and company fields — contacts are filtered by their companies' ones
  const [crmOptions, setCrmOptions] = useState<CrmOption[]>([]);
  const [companyFields, setCompanyFields] = useState<CompanyField[]>([]);
  // filters + sort (remembered on this browser), and the views you saved
  const [view, setView] = useStoredView("np-contacts-view", emptyView([{ key: "name", dir: "asc" }]));
  const [savedViews, setSavedViews] = useSavedViews("contactViews");
  const [filtersOpenTick, setFiltersOpenTick] = useState(0);
  const location = useLocation();

  // ---- Server mode (50_contacts_server.sql): the database filters, sorts, counts and pages the list ----
  /** null until known; true = the database runs the list (only the rows on screen come down); false = the old way. */
  const [server, setServer] = useState<boolean | null>(null);
  /** The rows read so far, by position in the list, for the current filters / search (gen). */
  const [srv, setSrv] = useState<{ gen: number; total: number; rows: Map<number, Contact> }>({ gen: 0, total: 0, rows: new Map() });
  /** Every contact you can see (no filters), for "x of y". */
  const [srvAll, setSrvAll] = useState<number | null>(null);
  const [srvErr, setSrvErr] = useState<string | null>(null);
  const [srvTick, setSrvTick] = useState(0);
  const [facets, setFacets] = useState<ContactFacets | null>(null);
  /** Every id of the current list, in order — read when you start selecting (select all, shift-click). */
  const [allIds, setAllIds] = useState<string[] | null>(null);
  const srvGen = useRef(0);
  const srvBusy = useRef(new Set<number>());
  const reqVer = useRequiredFields();
  const srvRefresh = () => {
    setSrvTick((x) => x + 1);
    contactsCount(emptyView(), "", {}).then((n) => { if (n != null) setSrvAll(n); }).catch(() => {});
    contactsFacets().then((f) => { if (f) setFacets(f); }).catch(() => {});
  };

  const reload = async () => {
    if (server) { srvRefresh(); return; }
    // everything at once (it used to be five reads one after the other)
    const [cs, cos, asg, fs, rs] = await Promise.all([
      listContacts().catch(() => [] as Contact[]),
      listCompanies().catch(() => [] as Company[]),
      loadContactAssignees().catch(() => ({} as Record<string, string[]>)),
      listContactFields().catch(() => [] as ContactField[]),
      loadRelationshipSets().catch(() => null),
    ]);
    setContacts(cs); setCompanies(cos); setAssignees(asg); setFields(fs); setRel(rs);
    setLoaded(true); setPreview(null);
    listCrmOptions().then(setCrmOptions).catch(() => {});
    listCompanyFields().then(setCompanyFields).catch(() => {});
  };
  // While the full list loads: the first page straight from the database (38_contacts_paging.sql), so the page paints at once.
  const [preview, setPreview] = useState<{ rows: Contact[]; total: number } | null>(null);
  useEffect(() => {
    if (loaded || server !== false) return;
    let off = false;
    const t = setTimeout(() => { contactsPage({ search: q, limit: 80 }).then((r) => { if (!off && r) setPreview(r); }).catch(() => {}); }, q ? 250 : 0);
    return () => { off = true; clearTimeout(t); };
  }, [q, loaded, server]);
  useEffect(() => {
    myProfile().then(setMe).catch(() => {});
    listEmployees().then(setEmployees).catch(() => {});
    loadPrefs().then((p) => { if (Array.isArray(p.contactColumns)) setColumns(p.contactColumns); if (typeof p.contactCompact === "boolean") setCompact(p.contactCompact); }).catch(() => {});
    // The database runs the list when 50_contacts_server.sql is in; otherwise everything is read here (old way).
    contactsCount(emptyView(), "", {}).then((n) => {
      if (n == null) { setServer(false); reload(); return; }
      setSrvAll(n); setServer(true);
      listContactFields().then(setFields).catch(() => {});
      listCrmOptions().then(setCrmOptions).catch(() => {});
      listCompanyFields().then(setCompanyFields).catch(() => {});
      contactsFacets().then((f) => { if (f) setFacets(f); }).catch(() => {});
    }).catch(() => { setServer(false); reload(); });
  }, []);

  // Opened from a company row: jump straight into that contact.
  // backTo: opened from a company's panel — closing the contact takes you back to that panel.
  // panelContactId: the contact that was open when you went to one of its companies — Back reopens it.
  const [backTo, setBackTo] = useState(false);
  useEffect(() => {
    const st = (location.state as any) ?? {};
    const id = st.focusContactId ?? st.panelContactId;
    if (!id) return;
    const keep = !st.focusContactId;
    setBackTo(!!st.backTo);
    if (server) {
      contactsRows([id]).then((r) => { if (r[0]) setEditing(structuredClone(r[0])); }).catch(() => {});
      if (!keep) navigate(location.pathname, { replace: true, state: null });
      return;
    }
    if (contacts.length === 0) return;
    const c = contacts.find((x) => x.id === id);
    if (c) setEditing(structuredClone(c));
    if (!keep) navigate(location.pathname, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state, contacts, server]);
  /** The contact in the address (…?contact=<id>): a reload, or Back from a deal / a company, opens it again. */
  useUrlPanel("contact", editing?.id);
  const askedCt = useRef<string | null>(urlParam("contact"));
  useEffect(() => {
    const id = askedCt.current;
    if (!id || server === null) return;
    if (server) { askedCt.current = null; contactsRows([id]).then((r) => { if (r[0]) setEditing((cur) => cur ?? structuredClone(r[0])); }).catch(() => {}); return; }
    if (!contacts.length) return;
    askedCt.current = null;
    const c = contacts.find((x) => x.id === id);
    if (c) setEditing((cur) => cur ?? structuredClone(c));
  }, [contacts, server]);
  /** The contact closes: back to the company panel it was opened from, else just closed. */
  const closeEditor = () => {
    setEditing(null);
    if (backTo) { setBackTo(false); navigate(-1); return; }
    if ((location.state as any)?.panelContactId) navigate(location.pathname, { replace: true, state: null });
  };

  const lead = isSalesLead(me);
  // how much of the list they see: Settings › Contacts › Security (the database applies it; this is the old, in-browser list)
  const seesAll = useDataScope("contacts").scope === "all";

  const coById = useMemo(() => new Map(companies.map((co) => [co.id as string, co])), [companies]);
  const companyName = (id: string, c?: Contact) => coById.get(id)?.name ?? (c as any)?.__coNames?.[id] ?? facetCoName(id) ?? "—";
  const facetCoNames = useMemo(() => new Map((facets?.companies ?? []).map((o) => [o.value, o.label])), [facets]);
  const facetCoName = (id: string) => facetCoNames.get(id);
  // Company pill in the list → that company on the Companies page, with its panel open.
  const openCompany = (id: string) => navigate("/companies", { state: { focusCompanyId: id } });

  // All columns the user can pick from: fixed ones + custom fields.
  const availableColumns = [
    { key: "co_type", label: "Types" },
    { key: "position", label: "Position" },
    { key: "email", label: "Email" },
    { key: "emails", label: "Other emails" },
    { key: "phone", label: "Mobile" },
    { key: "landline", label: "Landline" },
    { key: "companies", label: "Companies" },
    { key: "address", label: "Address" },
    { key: "city", label: "City" },
    { key: "province", label: "Province" },
    { key: "postal_code", label: "Postal code" },
    { key: "country", label: "Country" },
    { key: "language", label: "Language" },
    { key: "linkedin", label: "LinkedIn" },
    ...fields.map((f) => ({ key: f.id, label: f.label })),
  ];
  const columnLabel = (key: string) => availableColumns.find((c) => c.key === key)?.label ?? key;
  const activeColumns = columns.filter((k) => availableColumns.some((c) => c.key === k));
  // Every column keeps a readable width; when they don't fit, the list scrolls sideways (the name stays put).
  const colMin = (k: string) => (k === "address" ? 220 : k === "co_type" ? 190 : k === "email" || k === "companies" || k === "linkedin" ? 180 : k === "postal_code" || k === "language" ? 110 : 140);
  // Everything fits the page width (no sideways scroll): columns share the room in proportion to their usual width and truncate with "…".
  const rowGrid = ["minmax(170px, 240fr)", ...activeColumns.map((k) => `minmax(0, ${colMin(k)}fr)`)].join(" ");
  const rowMin = 240 + activeColumns.reduce((n, k) => n + colMin(k), 0) + 20 * activeColumns.length + 40;

  const setColumnsPersist = (next: string[]) => { setColumns(next); savePref("contactColumns", next).catch(() => {}); };

  // Render one cell for a given column key + contact.
  const fieldMap = useMemo(() => new Map(fields.map((f) => [f.id, f])), [fields]);
  const fieldById = (id: string) => fieldMap.get(id);
  const renderCell = (c: Contact, key: string) => {
    if (key === "co_type") return <TypeChips tags={typesOf(c)} pipelines={statusOf(c).pipelines} />;
    if (key === "position") return <span className="ct-lmuted">{c.position || "—"}</span>;
    if (key === "email") return <span className="ct-lemail">{c.email || "—"}</span>;
    if (key === "emails") return <span className="ct-lemail" title={(c.emails ?? []).join("\n")}>{(c.emails ?? []).filter(Boolean).join(", ") || "—"}</span>;
    if (key === "phone") return <span className="ct-lmuted">{phoneText(c.phone, c.phone_ext) || "—"}</span>;
    if (key === "landline") return <span className="ct-lmuted">{phoneText(c.landline, c.landline_ext) || "—"}</span>;
    if (key === "companies") return c.companyIds.length === 0
      ? <span className="ct-lmuted">—</span>
      : <span className="ct-lcompanies">
          {c.companyIds.slice(0, 2).map((id) => (
            <span key={id} className="ct-chip is-link" role="link" tabIndex={0} title={`Open ${companyName(id, c)}`}
              onClick={(e) => { e.stopPropagation(); openCompany(id); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); openCompany(id); } }}>
              {companyName(id, c)}
            </span>
          ))}
          {c.companyIds.length > 2 && <span className="ct-chip ct-chip-more">+{c.companyIds.length - 2}</span>}
        </span>;
    // built-in profile fields
    if (key === "address") return <span className="ct-lmuted">{formatAddress(c) || "—"}</span>;
    if (key === "language") return <span className="ct-lmuted">{c.language ? languageName(c.language) : "—"}</span>;
    if (key === "country") return <span className="ct-lmuted">{c.country ? countryLabel(c.country) : "—"}</span>;
    if (key === "linkedin") return <span className="ct-lemail" title={c.linkedin ?? ""}>{c.linkedin ? linkedInHandle(c.linkedin) : "—"}</span>;
    if (isProfileKey(key)) return <span className="ct-lmuted">{(c as any)[key] || "—"}</span>;
    // custom field
    const f = fieldById(key);
    const v = (c.custom ?? {})[key];
    if (!f) return <span className="ct-lmuted">—</span>;
    if (f.type === "multiselect") return <CustomChips value={v} />;
    if (v == null || v === "") return <span className="ct-lmuted">—</span>;
    if (f.type === "boolean") return <span className="ct-lmuted">{v ? "Yes" : "No"}</span>;
    return <span className="ct-lmuted">{String(v)}</span>;
  };

  // ---- Every field the list can be filtered and sorted by ----
  const people = () => employees.filter((e) => !e.former).map((e) => ({ value: e.id, label: e.name }));
  const valuesOf = (get: (c: Contact) => unknown, label?: (v: string) => string, facet?: keyof ContactFacets) => () =>
    (server && facet ? ((facets?.[facet] ?? []) as string[]).map((v) => String(v).trim()).filter(Boolean)
      : [...new Set(contacts.map((c) => String(get(c) ?? "").trim()).filter(Boolean))])
      .map((v) => ({ value: v, label: label ? label(v) : v })).sort((a, b) => a.label.localeCompare(b.label));
  /**
   * Everything a row needs that is worked out from the links (status, types, where each type comes
   * from, the search text), once per load — not on every render, keystroke and filter for every row.
   */
  const derived = useMemo(() => {
    const m = new Map<string, { status: ReturnType<typeof contactStatus>; inh: { tag: string; from: string[] }[]; types: { tag: string; from?: string[] }[]; hay: string }>();
    for (const c of contacts) {
      if (!c.id) continue;
      const status = contactStatus(c, rel, companies);
      const inh = inheritedCompanyTags(c, companies, rel);
      const fromOf = (k: string) => inh.find((t) => t.tag === k)?.from;
      const types = [
        { tag: "crm", from: fromOf("crm") },
        ...(status.client ? [{ tag: "client", from: fromOf("client") }] : []),
        ...(status.sales ? [{ tag: "sales", from: fromOf("sales") }] : []),
        ...inh.filter((t) => t.tag !== "crm" && t.tag !== "client" && t.tag !== "sales"),
      ];
      const hay = norm([fullName(c), c.position, c.email, c.phone, c.city, c.province, c.companyIds.map((id) => coById.get(id)?.name ?? "").join(" ")].filter(Boolean).join(" \u0001 "));
      m.set(c.id, { status, inh, types, hay });
    }
    return m;
  }, [contacts, companies, rel, coById]);
  const previewTypes = (c: Contact) => ((c as any).__types as string[] | undefined) ?? null;
  const statusOf = (c: Contact) => {
    const sv = srvOf(c).__status;
    if (sv) return { client: sv.includes("client"), sales: sv.includes("sales"), pipelines: srvOf(c).__pipes ?? [] };
    const d = c.id ? derived.get(c.id) : undefined;
    if (d) return d.status;
    const pt = previewTypes(c);
    if (pt) return { client: pt.includes("client"), sales: pt.includes("sales"), pipelines: [] };
    return contactStatus(c, rel, companies);
  };
  const statusTags = (c: Contact) => { const s = statusOf(c); return [...(s.client ? ["client"] : []), ...(s.sales ? ["sales"] : []), ...(!s.client && !s.sales ? ["none"] : [])]; };
  const coList = (c: Contact) => c.companyIds.map((id) => coById.get(id)).filter((x): x is Company => !!x);
  const allPipes = () => (server ? [...(facets?.pipelines ?? [])] : [...new Set([...Object.values(rel?.pipesByContact ?? {}).flat(), ...Object.values(rel?.pipesByCompany ?? {}).flat()])]).sort().map((p) => ({ value: p, label: p }));
  const coValues = (get: (co: Company) => string[], facet?: "co_sector" | "co_city") => () =>
    (server && facet ? [...new Set((facets?.[facet] ?? []).map((v) => String(v).trim()).filter(Boolean))] : [...new Set(companies.flatMap(get).filter(Boolean))]).sort().map((v) => ({ value: v, label: v }));
  // the types each contact gets from its companies (CRM, Client, In sales, Partner…), worked out once per load
  const inhOf = (c: Contact) => (c.id ? derived.get(c.id)?.inh : undefined) ?? inheritedCompanyTags(c, companies, rel);
  /**
   * A contact's types, the same as a company's: CRM, Client and In sales (its own
   * deals or its companies'), plus the types of every company it works for
   * (Partner, Supplier…). Live from the links — nothing is stored on the contact.
   */
  const typesOf = (c: Contact): { tag: string; from?: string[] }[] => {
    const d = c.id ? derived.get(c.id) : undefined;
    if (d) return d.types;
    const pt = previewTypes(c);
    const sf = srvOf(c).__from;
    if (pt && sf) return pt.map((tag) => ({ tag, from: sf[tag] }));
    if (pt) return pt.map((tag) => ({ tag }));
    const s = statusOf(c);
    const inh = inhOf(c);
    const fromOf = (k: string) => inh.find((t) => t.tag === k)?.from;
    return [
      { tag: "crm", from: fromOf("crm") },
      ...(s.client ? [{ tag: "client", from: fromOf("client") }] : []),
      ...(s.sales ? [{ tag: "sales", from: fromOf("sales") }] : []),
      ...inh.filter((t) => t.tag !== "crm" && t.tag !== "client" && t.tag !== "sales"),
    ];
  };
  const fromMap = (c: Contact) => srvOf(c).__from ?? Object.fromEntries(inhOf(c).map((t) => [t.tag, t.from]));
  const typeOptions = () => {
    const known = relationshipOptions(crmOptions).map((o) => ({ value: o.key, label: o.label }));
    // types written on companies that are no longer on your list still filter
    const extra = [...new Set(server ? (facets?.co_types ?? []) : companies.flatMap((co) => co.relationship ?? []))].filter((t) => !known.some((k) => k.value === t)).map((t) => ({ value: t, label: relLabel(t) }));
    return [...known, ...extra];
  };
  // a company field's value(s), for every company the contact works for
  const coFieldValues = (c: Contact, f: CompanyField) => [...new Set(coList(c).flatMap((co) => {
    const v = (co.custom ?? {})[f.id];
    return f.type === "multiselect" ? customList(v) : v == null || v === "" ? [] : [String(v)];
  }))];
  // "Entered a deal phase" (the deals the person is on): the database filters in server mode; otherwise the phase history comes down when used
  const phaseOpts = usePhaseOptions();
  const phaseIdx = useDealPhaseIndex(server === false && view.conds.some((c) => c.field === "deal_phase"));
  const filterFields: FField<Contact>[] = [
    { key: "name", label: "Name", group: "Person", type: "text", get: fullName },
    { key: "first_name", label: "First name", group: "Person", type: "text", get: (c) => c.first_name },
    { key: "last_name", label: "Last name", group: "Person", type: "text", get: (c) => c.last_name },
    { key: "position", label: "Position", group: "Person", type: "text", get: (c) => c.position },
    { key: "email", label: "Email", group: "Contact details", type: "text", get: (c) => c.email },
    { key: "phone", label: "Mobile", group: "Contact details", type: "text", get: (c) => phoneText(c.phone, c.phone_ext) },
    { key: "landline", label: "Landline", group: "Contact details", type: "text", get: (c) => phoneText(c.landline, c.landline_ext) },
    { key: "linkedin", label: "LinkedIn", group: "Contact details", type: "text", get: (c) => c.linkedin },
    { key: "language", label: "Language", group: "Contact details", type: "select", get: (c) => c.language ?? "", options: valuesOf((c) => c.language, (v) => languageName(v), "language") },
    { key: "companies", label: "Company", group: "Companies", type: "multi", get: (c) => c.companyIds, options: () => server ? [...(facets?.companies ?? [])] : companies.filter((co) => co.id).map((co) => ({ value: co.id!, label: co.name })).sort((a, b) => a.label.localeCompare(b.label)) },
    { key: "companies_count", label: "Number of companies", group: "Companies", type: "number", get: (c) => c.companyIds.length },
    { key: "co_sector", label: "Company sector", group: "Companies", type: "multi", get: (c) => coList(c).map((co) => co.sector ?? "").filter(Boolean), options: coValues((co) => [co.sector ?? ""], "co_sector") },
    { key: "co_type", label: "Type (client, partner…)", group: "Person", type: "multi", get: (c) => typesOf(c).map((t) => t.tag), sort: (c) => typeSortKey(typesOf(c).map((t) => t.tag)), options: typeOptions },
    { key: "co_city", label: "Company city", group: "Companies", type: "multi", get: (c) => coList(c).map((co) => (co.city ?? "").trim()).filter(Boolean), options: coValues((co) => [(co.city ?? "").trim()], "co_city") },
    // the companies' own choice fields (e.g. "Konsolidator Iberia Customer", "Partner Latam") reach their people too
    ...companyFields.filter((f) => isChoiceType(f.type)).map((f): FField<Contact> => ({
      key: `co_field_${f.id}`, label: `Company · ${f.label}`, group: "Companies", type: "multi",
      get: (c) => coFieldValues(c, f),
      options: () => [...new Set([...f.options, ...(server ? (facets?.co_fields?.[f.id] ?? []) : companies.flatMap((co) => { const v = (co.custom ?? {})[f.id]; return f.type === "multiselect" ? customList(v) : v ? [String(v)] : []; }))])].map((o) => ({ value: o, label: o })),
    })),
    ...companyFields.filter((f) => f.type === "boolean").map((f): FField<Contact> => ({
      key: `co_field_${f.id}`, label: `Company · ${f.label}`, group: "Companies", type: "boolean",
      get: (c) => coList(c).some((co) => !!(co.custom ?? {})[f.id]),
    })),
    { key: "status", label: "Sales status", group: "Sales", type: "multi", get: statusTags, options: () => [{ value: "client", label: "Client" }, { value: "sales", label: "In sales" }, { value: "none", label: "Not yet in play" }] },
    { key: "pipelines", label: "Pipeline", group: "Sales", type: "multi", get: (c) => statusOf(c).pipelines, options: allPipes },
    { key: "deal_phase", label: "Entered a deal phase", group: "Sales", type: "phase", get: (c) => phaseIdx?.contact.get(c.id ?? "") ?? [], options: () => phaseOpts },
    { key: "address", label: "Full address", group: "Address", type: "text", get: (c) => formatAddress(c) },
    { key: "street", label: "Street", group: "Address", type: "text", get: (c) => [c.street, c.addr_number].filter(Boolean).join(" ") },
    { key: "postal_code", label: "Postal code", group: "Address", type: "text", get: (c) => c.postal_code },
    { key: "city", label: "City", group: "Address", type: "select", get: (c) => (c.city ?? "").trim(), options: valuesOf((c) => c.city, undefined, "city") },
    { key: "province", label: "Province / state", group: "Address", type: "select", get: (c) => (c.province ?? "").trim(), options: valuesOf((c) => c.province, undefined, "province") },
    { key: "country", label: "Country", group: "Address", type: "select", get: (c) => c.country ?? "", options: valuesOf((c) => c.country, (v) => countryLabel(v), "country") },
    { key: "addr_complete", label: "Address complete", group: "Address", type: "boolean", get: (c) => missingProfile(c).length === 0 },
    { key: "visible_to", label: "Visible to", group: "Record", type: "multi", get: (c) => assignedOf(c), options: people },
    { key: "created_at", label: "Created on", group: "Record", type: "date", get: (c) => (c as any).created_at },
    { key: "imported_by", label: "Imported by", group: "Record", type: "select", get: (c) => (c as any).imported_by ?? "", options: people },
    { key: "imported_at", label: "Imported on", group: "Record", type: "date", get: (c) => (c as any).imported_at },
    { key: "notes", label: "Notes", group: "Record", type: "text", get: (c) => c.notes },
    ...fields.map((f): FField<Contact> => ({
      key: f.id, label: f.label, group: "Your fields", type: f.type === "multiselect" ? "multi" : f.type,
      get: (c) => (f.type === "multiselect" ? customList((c.custom ?? {})[f.id]) : (c.custom ?? {})[f.id]),
      ...(isChoiceType(f.type) ? { options: () => [...new Set([...f.options, ...(f.type === "multiselect" ? (server ? (facets?.custom?.[f.id] ?? []) : contacts.flatMap((c) => customList((c.custom ?? {})[f.id]))) : [])])].map((o) => ({ value: o, label: o })) } : {}),
    })),
  ];

  /** Who a contact is given to (from the row in server mode). */
  function assignedOf(c: Contact): string[] { return srvOf(c).__assignees ?? assignees[c.id ?? ""] ?? []; }
  // Sales people only see the contacts they have been given access to.
  const visible = useMemo(() => contacts.filter((c) => seesAll || !me || (assignees[c.id!] ?? []).includes(me.id)), [contacts, seesAll, me, assignees]);
  // typing stays instant: the list follows the search a beat later, in the background
  const dq = useDeferredValue(q);
  const searched = useMemo(() => {
    const n = norm(dq.trim());
    if (!n) return visible;
    return visible.filter((c) => (c.id ? derived.get(c.id)?.hay : undefined)?.includes(n) ?? norm([fullName(c), c.position, c.email].join(" ")).includes(n));
  }, [visible, dq, derived]);
  const fieldsRef = useRef(filterFields);
  fieldsRef.current = filterFields;
  const loadedShown = useMemo(
    () => applyView(searched, fieldsRef.current, view, (a, b) => NAME_COLLATOR.compare(fullName(a), fullName(b))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searched, view, derived, fields, companyFields, crmOptions, assignees, phaseIdx],
  );
  const shown = loaded || !preview ? loadedShown : preview.rows;
  /** What a column's header filters on (the field of the same key; "emails" has none). */
  const headField = (k: string) => filterFields.find((f) => f.key === k);

  // ---- Server mode: the view as the database reads it, the first page, then the rows that scroll in ----
  const serverView = useMemo<ServerView>(() => {
    const byKey = new Map(fieldsRef.current.map((f) => [f.key, f]));
    return {
      match: view.match,
      conds: view.conds.filter((c) => byKey.has(c.field)).map((c) => ({ ...c, type: byKey.get(c.field)!.type })),
      sort: view.sort.filter((s) => byKey.has(s.key)).map((s) => ({ ...s, type: byKey.get(s.key)!.type })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, fields, companyFields]);
  // "Address complete" follows the required fields of Settings
  const srvCtx = useMemo(() => ({ required: PROFILE_FIELDS.filter((f) => f.required).map((f) => f.key) }), [reqVer]); // eslint-disable-line react-hooks/exhaustive-deps
  const srvQuery = useRef<{ view: ServerView; q: string; ctx: Record<string, any> }>({ view: serverView, q: "", ctx: srvCtx });
  useEffect(() => {
    if (!server) return;
    const gen = ++srvGen.current;
    srvQuery.current = { view: serverView, q: dq, ctx: srvCtx };
    srvBusy.current = new Set();
    setAllIds(null);
    const t = setTimeout(() => {
      contactsList(serverView, dq, 0, SRV_BLOCK, srvCtx).then((r) => {
        if (!r || gen !== srvGen.current) return;
        const rows = new Map<number, Contact>();
        r.rows.forEach((c, i) => rows.set(i, c));
        setSrv({ gen, total: r.total, rows }); setSrvErr(null); setLoaded(true);
      }).catch((e) => { if (gen === srvGen.current) { setSrvErr(String((e as any)?.message ?? e)); setLoaded(true); } });
    }, srvGen.current === 1 ? 0 : 120);
    return () => clearTimeout(t);
  }, [server, serverView, dq, srvCtx, srvTick]);
  const loadAllIds = () => {
    const gen = srvGen.current, qy = srvQuery.current;
    return contactsIds(qy.view, qy.q, qy.ctx).then((ids) => { if (gen === srvGen.current) setAllIds(ids); return ids; });
  };
  /** The full rows of the selection (server mode: read from the database, 1,000 at a time). */
  const pickRows = async (): Promise<Contact[]> => (server ? contactsRows(bulk.ids) : pickedList);
  const listLen = server ? srv.total : shown.length;
  /** Companies for the contact panel's "Link a company" (id + name, from the database). */
  const serverCompanies = useMemo(() => (facets?.companies ?? []).map((o) => ({ id: o.value, name: o.label } as Company)), [facets]);
  // Export (server mode): the export needs every contact and company, read only when you export
  const [exportData, setExportData] = useState<{ contacts: Contact[]; companies: Company[]; shown: string[] } | null>(null);
  useEffect(() => {
    if (!exporting || !server || exportData) return;
    let off = false;
    Promise.all([
      listContacts(), listCompanies(), seesAll ? Promise.resolve(null) : loadContactAssignees(),
      exportIds ? Promise.resolve(exportIds) : allIds ? Promise.resolve(allIds) : loadAllIds(),
    ]).then(([cs, cos, asg, ids]) => {
      if (off) return;
      const mine = asg && me ? cs.filter((c) => (asg[c.id!] ?? []).includes(me.id)) : cs;
      setExportData({ contacts: mine, companies: cos, shown: ids });
    }).catch(() => { if (!off) { setExporting(false); setExportIds(null); } });
    return () => { off = true; };
  }, [exporting, server]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Multi-select: link, assign, export or delete many contacts at once ----
  const shownIds = useMemo(() => (server
    ? allIds ?? [...srv.rows.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c.id as string)
    : shown.map((c) => c.id as string)), [server, allIds, srv, shown]);
  const bulk = useBulkSelection(shownIds);
  // selecting in server mode: read every id of the list once, so shift-click and "select all" cover it all
  useEffect(() => { if (server && bulk.active && !allIds) loadAllIds().catch(() => {}); }, [server, bulk.active, allIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const wantAll = useRef(false);
  const toggleAllRows = () => {
    if (server && !allIds && !bulk.allOn) { wantAll.current = true; loadAllIds().catch(() => { wantAll.current = false; }); return; }
    bulk.toggleAll();
  };
  useEffect(() => { if (wantAll.current && allIds) { wantAll.current = false; bulk.toggleAll(); } }, [allIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const [exportIds, setExportIds] = useState<string[] | null>(null);
  // the picked contacts, worked out once per selection (it ran on every render for every company: 25k × 5k)
  const pickedList = useMemo(() => (!bulk.sel.size ? []
    : server ? [...srv.rows.values()].filter((c) => bulk.sel.has(c.id as string))
    : contacts.filter((c) => bulk.sel.has(c.id as string))), [bulk.sel, contacts, server, srv]);
  const picked = () => pickedList;
  // the companies the picked contacts are on (for "Remove from company"), worked out once per selection
  const uncompanyOpts = useMemo(() => {
    const firstOn = new Map<string, Contact>();
    pickedList.forEach((c) => c.companyIds.forEach((id) => { if (!firstOn.has(id)) firstOn.set(id, c); }));
    if (!firstOn.size) return [];
    return server ? [...firstOn].map(([id, c]) => ({ value: id, label: companyName(id, c) })).sort((a, b) => a.label.localeCompare(b.label))
      : companies.filter((co) => firstOn.has(co.id as string)).map((co) => ({ value: co.id as string, label: co.name }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedList, server, companies, facets]);
  const coChoices = server ? (facets?.companies ?? []) : companies.map((co) => ({ value: co.id as string, label: co.name }));
  const bulkActions: BulkAction[] = [
    {
      key: "company", label: "Add to company", avatars: true,
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="3" width="10" height="18" rx="1.5" /><path d="M14 8h6v13H4M18 2v4M16 4h4" /></svg>,
      options: coChoices,
      run: async (v) => {
        if (!v) return null;
        const rows = (await pickRows()).filter((c) => c.id && !c.companyIds.includes(v)).map((c) => ({ company_id: v, contact_id: c.id }));
        const err = await insertMany("company_contacts", rows);
        await reload();
        if (err) return err;
        bulk.clear();
        return { done: `${rows.length} added to ${companyName(v) === "—" ? "the company" : companyName(v)}` };
      },
    },
    {
      key: "uncompany", label: "Remove from company", more: true, avatars: true,
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="3" width="10" height="18" rx="1.5" /><path d="M14 8h6v13H4M16 4h4" /></svg>,
      options: uncompanyOpts,
      run: async (v) => {
        if (!v) return null;
        const ids = (await pickRows()).filter((c) => c.id && c.companyIds.includes(v)).map((c) => c.id as string);
        const err = await deleteMany("company_contacts", ids, "contact_id", ["company_id", v]);
        await reload();
        if (err) return err;
        const n = ids.length;
        bulk.clear();
        return { done: `${n} taken off ${companyName(v) === "—" ? "the company" : companyName(v)}` };
      },
    },
    {
      key: "assign", label: "Assign to", avatars: true,
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6" /></svg>,
      options: employees.filter((e) => !e.former).map((e) => ({ value: e.id, label: e.name, hint: e.role?.replace(/_/g, " ") })),
      disabledReason: lead ? undefined : "Only boss and sales managers can assign contacts.",
      run: async (v) => {
        if (!v) return null;
        const rows = (await pickRows()).filter((c) => c.id && !assignedOf(c).includes(v)).map((c) => ({ contact_id: c.id, profile_id: v }));
        const err = await insertMany("contact_assignees", rows);
        await reload();
        if (err) return err;
        bulk.clear();
        return { done: `${employees.find((e) => e.id === v)?.name ?? "They"} now see ${rows.length} more` };
      },
    },
    ...(fields.some((f) => f.type === "multiselect") ? [{
      key: "tagf", label: "Add a choice", more: true,
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7l2 2 4-4M3 15l2 2 4-4M13 7h8M13 15h8" /></svg>,
      options: fields.filter((f) => f.type === "multiselect").flatMap((f) => f.options.map((o) => ({ value: `${f.id}\u0001${o}`, label: o, group: f.label }))),
      run: async (v?: string) => {
        if (!v) return null;
        const [fid, opt] = v.split("\u0001");
        const todo = (await pickRows()).filter((c) => c.id && !customList((c.custom ?? {})[fid]).includes(opt));
        // only the custom values change (nothing else on the contact is rewritten)
        const r = await inPool(todo, async (c) => (await supabase.from("contacts").update({ custom: { ...(c.custom ?? {}), [fid]: [...customList((c.custom ?? {})[fid]), opt] } }).eq("id", c.id as string)).error?.message ?? null);
        await reload();
        if (r.error) return r.error;
        const n = r.ok;
        bulk.clear();
        return { done: `${opt} added to ${n} contact${n === 1 ? "" : "s"}` };
      },
    }, {
      key: "untagf", label: "Remove a choice", more: true,
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7l2 2 4-4M3 15l2 2 4-4M13 11h8" /></svg>,
      options: fields.filter((f) => f.type === "multiselect").flatMap((f) => [...new Set(picked().flatMap((c) => customList((c.custom ?? {})[f.id])))].map((o) => ({ value: `${f.id}\u0001${o}`, label: o, group: f.label }))),
      run: async (v?: string) => {
        if (!v) return null;
        const [fid, opt] = v.split("\u0001");
        const todo = (await pickRows()).filter((c) => c.id && customList((c.custom ?? {})[fid]).includes(opt));
        const r = await inPool(todo, async (c) => (await supabase.from("contacts").update({ custom: { ...(c.custom ?? {}), [fid]: customList((c.custom ?? {})[fid]).filter((x) => x !== opt) } }).eq("id", c.id as string)).error?.message ?? null);
        await reload();
        if (r.error) return r.error;
        const n = r.ok;
        bulk.clear();
        return { done: `${opt} removed from ${n} contact${n === 1 ? "" : "s"}` };
      },
    }] as BulkAction[] : []),
    {
      key: "export", label: "Export these", more: true,
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg>,
      run: () => { setExportIds(bulk.ids); setExporting(true); return null; },
    },
    {
      key: "delete", label: "Delete", danger: true, more: true,
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>,
      disabledReason: lead ? undefined : "Only boss and sales managers can delete contacts.",
      run: async () => {
        const n = bulk.ids.length;
        const err = await deleteMany("contacts", bulk.ids);
        await reload();
        if (err) return err;
        bulk.clear();
        return { done: `${n} deleted` };
      },
    },
  ];
  // Merge: exactly two picked → one contact (79_merge_records.sql)
  const [merging, setMerging] = useState<[Contact, Contact] | null>(null);
  bulkActions.unshift({
    key: "merge", label: "Merge",
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3v6a6 6 0 0 0 6 6h0a6 6 0 0 1 6 6M18 3v6a6 6 0 0 1-6 6M12 15v6" /></svg>,
    disabledReason: !lead ? "Only boss and sales managers can merge contacts." : bulk.ids.length !== 2 ? "Pick exactly two contacts to merge them." : undefined,
    run: async () => {
      const rows = await pickRows();
      if (rows.length !== 2) return "Pick exactly two contacts to merge them.";
      setMerging([withProfileCodes(structuredClone(rows[0])), withProfileCodes(structuredClone(rows[1]))]);
      return null;
    },
  });
  const mergeFields: MergeField[] = [
    { key: "first_name", label: "Name" }, { key: "last_name", label: "Surname" }, { key: "position", label: "Position" },
    { key: "email", label: "Main email" }, { key: "phone", label: "Mobile" }, { key: "landline", label: "Telephone" },
    { key: "linkedin", label: "LinkedIn" }, { key: "language", label: "Language", text: (v) => languageName(String(v)) },
    { key: "street", label: "Street" }, { key: "addr_number", label: "Number" }, { key: "postal_code", label: "Postal code" },
    { key: "city", label: "City" }, { key: "province", label: "Province" }, { key: "country", label: "Country", text: (v) => countryLabel(v) },
    { key: "notes", label: "Notes" },
    ...fields.map((f) => ({ key: `custom.${f.id}`, label: f.label })),
  ];

  // ---- Only the rows on screen are in the page (plus a margin); the others are spacers ----
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [stride, setStride] = useState(66);
  const [view0, setView0] = useState({ top: 0, h: 900 });
  const raf = useRef(0);
  const onListScroll = useCallback((e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    el.classList.toggle("is-scrolled-x", el.scrollLeft > 4);
    el.classList.toggle("is-scrolled-y", el.scrollTop > 2);
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => setView0((v) => (v.top === el.scrollTop && v.h === el.clientHeight ? v : { top: el.scrollTop, h: el.clientHeight })));
  }, []);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && el.clientHeight && el.clientHeight !== view0.h) setView0({ top: el.scrollTop, h: el.clientHeight });
    // the real row height + gap, measured from two rows on screen (compact and normal differ)
    const rows = listRef.current?.children;
    if (rows && rows.length >= 2) {
      const d = (rows[1] as HTMLElement).offsetTop - (rows[0] as HTMLElement).offsetTop;
      if (d > 20 && Math.abs(d - stride) > 0.5) setStride(d);
    }
  });
  // a new search / filter starts at the top
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [dq, view]);
  const win = (() => {
    const listTop = listRef.current?.offsetTop ?? 80;
    const first = Math.max(0, Math.floor((view0.top - listTop) / stride) - ROW_OVERSCAN);
    const last = Math.min(listLen, Math.ceil((view0.top + view0.h - listTop) / stride) + ROW_OVERSCAN);
    return { first: Math.min(first, listLen), last: Math.max(last, Math.min(listLen, first + 1)) };
  })();
  // server mode: read the blocks of rows that come into view
  useEffect(() => {
    if (!server || !srv.total) return;
    const gen = srv.gen;
    const from = Math.floor(win.first / SRV_BLOCK), to = Math.floor(Math.max(win.first, win.last - 1) / SRV_BLOCK);
    for (let b = from; b <= to; b++) {
      const i0 = b * SRV_BLOCK, i1 = Math.min(srv.total, i0 + SRV_BLOCK) - 1;
      if ((srv.rows.has(i0) && srv.rows.has(i1)) || srvBusy.current.has(b)) continue;
      srvBusy.current.add(b);
      const busy = srvBusy.current, qy = srvQuery.current;
      contactsList(qy.view, qy.q, i0, SRV_BLOCK, qy.ctx).then((r) => {
        if (!r || gen !== srvGen.current) return;
        setSrv((cur) => {
          if (cur.gen !== gen) return cur;
          const rows = new Map(cur.rows);
          r.rows.forEach((c, k) => rows.set(i0 + k, c));
          return { ...cur, total: r.total, rows };
        });
      }).catch(() => {}).finally(() => busy.delete(b));
    }
  }, [server, srv, win.first, win.last]);
  /** After a save in the panel: just that row is read again and put back where it is (the list keeps its place). */
  const refreshRow = (saved: Contact, isNew: boolean) => {
    if (!saved.id) return;
    if (server) {
      if (isNew) { srvRefresh(); return; }
      contactsRows([saved.id]).then((r) => {
        const row = r[0]; if (!row) return;
        setSrv((cur) => {
          let hit = -1;
          cur.rows.forEach((x, i) => { if (x.id === row.id) hit = i; });
          if (hit < 0) return cur;
          const rows = new Map(cur.rows); rows.set(hit, row);
          return { ...cur, rows };
        });
      }).catch(() => {});
      contactsFacets().then((f) => { if (f) setFacets(f); }).catch(() => {});
      return;
    }
    setContacts((cs) => (cs.some((x) => x.id === saved.id) ? cs.map((x) => (x.id === saved.id ? { ...x, ...saved } : x)) : [...cs, saved]));
    loadContactAssignees().then(setAssignees).catch(() => {});
  };
  // a row from the first page (before everything loaded) opens once its full record is in
  const openContact = (c: Contact) => {
    if (server) { setEditing(structuredClone(c)); return; }
    const full = c.id ? contacts.find((x) => x.id === c.id) : undefined;
    if (full) { setEditing(structuredClone(full)); return; }
    if ((c as any).__coNames) { pendingOpen.current = c.id ?? null; return; }
    setEditing(structuredClone(c));
  };
  const pendingOpen = useRef<string | null>(null);
  useEffect(() => {
    if (!loaded || !pendingOpen.current) return;
    const c = contacts.find((x) => x.id === pendingOpen.current);
    pendingOpen.current = null;
    if (c) setEditing(structuredClone(c));
  }, [loaded, contacts]);

  // who may open this page is set in Settings › Who sees what (the route checks it): no second, hard-coded gate here

  return (
    <div className="ct ct-mod">
      <header className="ct-head">
        <h1 className="ct-title">Contacts</h1>
        <div className="ct-search">
          <span className="ct-search-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg></span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, position, company or city…" />
          {q && <button onClick={() => setQ("")} aria-label="Clear search"><svg className="x-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg></button>}
        </div>
        <FilterBar fields={filterFields} view={view} onView={setView} total={server ? srvAll ?? srv.total : visible.length} shown={listLen} noun={["contact", "contacts"]}
          saved={savedViews} onSaved={setSavedViews} openSignal={filtersOpenTick} />
        {server
          ? <span className="ct-kpi"><b>{srv.total.toLocaleString("en-GB")}</b>{srvAll != null && srv.total !== srvAll ? `of ${srvAll.toLocaleString("en-GB")} ` : ""}{(srvAll ?? srv.total) === 1 ? "contact" : "contacts"}</span>
          : !loaded && preview
          ? <span className="ct-kpi"><b>{preview.total.toLocaleString("en-GB")}</b>{preview.total === 1 ? "contact" : "contacts"}</span>
          : <span className="ct-kpi"><b>{shown.length.toLocaleString("en-GB")}</b>{shown.length !== visible.length ? `of ${visible.length.toLocaleString("en-GB")} ` : ""}{visible.length === 1 ? "contact" : "contacts"}</span>}
        <ActionsMenu items={[
          { key: "new", group: "Create", label: "New contact", hint: "Add one person by hand", icon: AM_ICON.plus, primary: true, tone: "blue", shortcut: "N", quick: "contact", onSelect: () => setEditing(empty()) },
          { key: "lusha", group: "Data", label: "Find people in Lusha", hint: "Search by title, country, company… and import them as new contacts", icon: <LushaMark className="am-lusha" />, tone: "slate", shortcut: "U", onSelect: () => setProspect(true) },
          { key: "lusha-sync", group: "Data", label: syncWaiting ? `Lusha AutoSync · ${syncWaiting.toLocaleString("en-GB")} to review` : "Lusha AutoSync", hint: syncWaiting ? "New job titles, companies, LinkedIn… found by Lusha — apply or dismiss" : "Keep contacts up to date from Lusha: you approve every change", icon: <LushaMark className="am-lusha" />, tone: "slate", shortcut: "Y", onSelect: () => setAutoSync(true) },
          { key: "linkedin", group: "Data", label: "Save from LinkedIn", hint: "Browser extension: add people & companies from LinkedIn", icon: <svg viewBox="0 0 24 24" fill="currentColor"><path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6zM2 9h4v12H2zM4 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" /></svg>, tone: "blue", shortcut: "L", onSelect: () => setLinkedInOpen(true) },
          { key: "fields", group: "Setup", label: "Columns", hint: "What the list shows, and in which order", icon: AM_ICON.fields, tone: "amber", shortcut: "F", onSelect: () => setShowFieldSettings(true) },
        ]} />
      </header>

      <FilterChips fields={filterFields} view={view} onView={setView} onEdit={() => setFiltersOpenTick((x) => x + 1)} shown={listLen} total={server ? srvAll ?? srv.total : visible.length} noun={["contact", "contacts"]} />

      {server && srvErr && <p className="cl-hint is-error">{srvErr} <button type="button" className="ct-retry" onClick={() => setSrvTick((x) => x + 1)}>Try again</button></p>}
      {(server === null || (!loaded && (server || !preview))) ? <PageLoader label="Loading contacts…" fill={false} /> : listLen === 0 ? (
        <p className="cl-hint">{(server ? srvAll === 0 : contacts.length === 0) ? "No contacts yet. Add your first one." : "No contacts match your search and filters."}</p>
      ) : (
        <div ref={scrollRef} className={`ct-scroll is-fit ${compact ? "is-compact" : ""}`} style={{ ["--row-min" as string]: `${rowMin}px`, position: "relative" } as CSSProperties}
          onScroll={onListScroll}>
          {/* the sticky header sits on an opaque band of the page colour: rows never show above or around it */}
          <div className="ct-lhead-wrap">
          <div className="ct-lrow ct-lhead" style={{ gridTemplateColumns: rowGrid }}>
            <span className="ct-lid-head"><BulkCheck on={bulk.allOn} partial={bulk.someOn} onToggle={toggleAllRows} label="Select every contact shown" /><ColumnHead label="Name" view={view} onView={setView} rows={server ? undefined : searched} fields={[headField("name")]} sortKey="name" /></span>
            {activeColumns.map((k) => <span key={k} className="ch-cell"><ColumnHead label={columnLabel(k)} view={view} onView={setView} rows={server ? undefined : searched} fields={[headField(k)]} sortKey={k} /></span>)}
          </div>
          </div>
          <div ref={listRef} className="ct-list" style={{ paddingTop: win.first * stride, paddingBottom: (listLen - win.last) * stride + 72 }}>
            {(server
              ? Array.from({ length: Math.max(0, win.last - win.first) }, (_, k) => srv.rows.get(win.first + k) ?? ({ id: `__ghost${win.first + k}`, first_name: "", companyIds: [] } as Contact))
              : shown.slice(win.first, win.last)).map((c) => (c.id ?? "").startsWith("__ghost") ? (
              <div key={c.id} className="ct-lrow is-ghost" style={{ gridTemplateColumns: rowGrid }} aria-hidden="true">
                <span className="ct-lcell ct-lid"><span className="ct-av-wrap"><span className="ct-avatar" /></span><span className="ct-ghost" style={{ width: "46%" }} /></span>
                {activeColumns.map((k) => <span key={k} className="ct-lcell"><span className="ct-ghost" /></span>)}
              </div>
            ) : (
              <button key={c.id} className={`ct-lrow ${bulk.has(c.id as string) ? "is-sel" : ""} ${bulk.active ? "is-selecting" : ""}`}
                onClick={(e) => { if (bulk.active || e.shiftKey || e.metaKey || e.ctrlKey) bulk.toggle(c.id as string, e.shiftKey); else openContact(c); }}
                style={{ gridTemplateColumns: rowGrid }}>
                <span className="ct-lcell ct-lid">
                  <span className="ct-av-wrap">
                    <span className="ct-avatar">{fullName(c).slice(0, 1).toUpperCase()}</span>
                    <BulkCheck on={bulk.has(c.id as string)} onToggle={(e) => bulk.toggle(c.id as string, e.shiftKey)} label={`Select ${fullName(c)}`} />
                  </span>
                  <span className="ct-lname">{fullName(c)}</span>
                  {!activeColumns.includes("co_type") && <StatusPills status={statusOf(c)} tags={typesOf(c).map((t) => t.tag)} from={fromMap(c)} />}
                </span>
                {activeColumns.map((k) => <span key={k} className="ct-lcell">{renderCell(c, k)}</span>)}
              </button>
            ))}
          </div>
        </div>
      )}

      {merging && (
        <MergeModal kind="contact" noun="contacts" records={merging} fields={mergeFields} nameOf={(c) => fullName(c)}
          join={(keep, other) => {
            // every email of both (the main one stays main), and the companies of both
            const all = [keep.email, ...(keep.emails ?? []), other.email, ...(other.emails ?? [])].map((x) => (x ?? "").trim()).filter(Boolean);
            const uniq = all.filter((x, i) => all.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);
            return { emails: uniq.filter((x) => x.toLowerCase() !== (keep.email ?? "").trim().toLowerCase()), companyIds: [...new Set([...(keep.companyIds ?? []), ...(other.companyIds ?? [])])] };
          }}
          save={(m) => saveContact({ ...m, ...tidyProfile(m) })}
          onClose={() => setMerging(null)}
          onDone={() => { setMerging(null); bulk.clear(); void reload(); }} />
      )}

      {editing && (
        <ContactEditor
          contact={editing}
          companies={server ? serverCompanies : companies}
          employees={employees}
          fields={fields}
          canAssign={lead}
          rel={rel}
          assigned={assignedOf(editing)}
          onClose={closeEditor}
          onSaved={(saved, isNew) => refreshRow(saved, isNew)}
          onDeleted={async () => { const back = backTo; closeEditor(); if (!back) await reload(); }}
          onOpenCompany={(id) => {
            if (editing.id) navigate(location.pathname + window.location.search, { replace: true, state: { panelContactId: editing.id, backTo } });
            navigate("/companies", { state: { focusCompanyId: id, backTo: true } });
          }}
        />
      )}

      {exporting && !server && (
        <ContactExport
          contacts={contacts.filter((c) => seesAll || !me || (assignees[c.id!] ?? []).includes(me.id))}
          companies={companies}
          contactFields={fields}
          shownIds={exportIds ?? shownIds}
          onClose={() => { setExporting(false); setExportIds(null); }}
        />
      )}
      {exporting && server && (exportData
        ? <ContactExport
            contacts={exportData.contacts}
            companies={exportData.companies}
            contactFields={fields}
            shownIds={exportData.shown}
            onClose={() => { setExporting(false); setExportIds(null); setExportData(null); }}
          />
        : <div className="dw-backdrop"><PageLoader label="Getting the contacts ready to export…" fill={false} /></div>)}

      <BulkBar look="mod" count={bulk.ids.length} noun={["contact", "contacts"]} actions={bulkActions} onClear={bulk.clear}
        onSelectAll={toggleAllRows} allOn={bulk.allOn} total={listLen} />

      {linkedInOpen && <LinkedInExtensionModal onClose={() => setLinkedInOpen(false)} />}
      {prospect && <LushaProspect start="contacts" onClose={() => setProspect(false)} onImported={() => { void reload(); setSrvTick((x) => x + 1); }} />}
      {autoSync && <LushaAutoSync onClose={() => setAutoSync(false)} onApplied={() => { void reload(); setSrvTick((x) => x + 1); }} />}

      {showFieldSettings && (
        <FieldSettings
          availableColumns={availableColumns}
          columns={activeColumns}
          onColumns={setColumnsPersist}
          compact={compact} onCompact={(v) => { setCompact(v); savePref("contactCompact", v).catch(() => {}); }}
          onClose={() => setShowFieldSettings(false)}
        />
      )}
    </div>
  );
}

/** The built-in fields in the "Contact information" section (for its warning dot). */
const INFO_KEYS = ["last_name", "position", "email", "landline", "phone", "linkedin", "language"];

function ContactEditor({ contact, companies, employees, fields, canAssign, assigned, rel, onClose, onSaved, onDeleted, onOpenCompany }: {
  contact: Contact; companies: Company[]; employees: Employee[]; fields: ContactField[]; canAssign: boolean; assigned: string[];
  rel: RelationshipSets | null;
  /** Saved: the panel stays open on the saved contact (the list updates that row). */
  onClose: () => void; onSaved: (saved: Contact, isNew: boolean) => void; onDeleted: () => void;
  /** Open a company on the Companies page. */
  onOpenCompany: (id: string) => void;
}) {
  // old free-text values ("España", "Español") become codes as soon as the contact is opened
  const [c, setC] = useState<Contact>(() => withProfileCodes(contact));
  const [initial, setInitial] = useState(() => JSON.stringify(withProfileCodes(contact)));
  /** A moment of "Saved" in the footer after a save (the panel stays open). */
  const [savedAt, setSavedAt] = useState(0);
  useEffect(() => { if (!savedAt) return; const t = window.setTimeout(() => setSavedAt(0), 2600); return () => window.clearTimeout(t); }, [savedAt]);
  const [who, setWho] = useState<string[]>(assigned);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (patch: Partial<Contact>) => setC((x) => ({ ...x, ...patch }));
  /** Lusha: connected for the company → a tile in the header that fills the form from Lusha */
  const lushaOn = useLushaOn();
  const [lusha, setLusha] = useState(false);

  const { closing, close } = useDrawerClose(onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  // lookups over the directory once per load, never per keystroke (15k companies)
  const coNameById = useMemo(() => new Map(companies.map((co) => [co.id as string, co.name])), [companies]);
  const companyName = (id: string) => coNameById.get(id) ?? srvOf(contact).__coNames?.[id] ?? "—";
  const linkedKey = c.companyIds.join(",");
  const companyOptions = useMemo(() => {
    const on = new Set(c.companyIds);
    return companies.filter((co) => !on.has(co.id!)).map((co) => ({ value: co.id!, label: co.name }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companies, linkedKey]);

  // ---- deals: the ones they are on (tracking_contacts), changed here and saved with the contact ----
  const navigate = useNavigate();
  const [deals, setDeals] = useState<DealRef[] | null>(contact.id ? null : []);
  const [allDeals, setAllDeals] = useState<DealRef[]>([]);
  const [dealAdd, setDealAdd] = useState<string[]>([]);
  const [dealRemove, setDealRemove] = useState<string[]>([]);
  const [dealsTick, setDealsTick] = useState(0);
  useEffect(() => {
    if (!c.id) return;
    let alive = true;
    listContactDeals(c.id, c.companyIds).then((d) => { if (alive) setDeals(d); }).catch(() => { if (alive) setDeals([]); });
    // every deal is only needed for the "put on another deal" picker: fetched once the panel is up and idle
    const later = window.setTimeout(() => { listAllDeals().then((d) => { if (alive) setAllDeals(d); }).catch(() => {}); }, 700);
    return () => { alive = false; window.clearTimeout(later); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, dealsTick]);
  const dealById = (id: string) => deals?.find((d) => d.id === id) ?? allDeals.find((d) => d.id === id);
  const onDeals: (DealRef & { pending?: "add" | "remove" })[] = [
    ...(deals ?? []).filter((d) => d.via === "direct" && !dealRemove.includes(d.id)),
    ...dealAdd.map((id) => dealById(id)).filter((d): d is DealRef => !!d).map((d) => ({ ...d, pending: "add" as const })),
  ];
  const onIds = new Set(onDeals.map((d) => d.id));
  const viaCompany = (deals ?? []).filter((d) => d.via === "company" && !onIds.has(d.id));
  const dealKey = `${[...onIds].join(",")}|${viaCompany.map((x) => x.id).join(",")}`;
  const dealOptions = useMemo(() => {
    const skip = new Set(dealKey.split(/[|,]/));
    return allDeals.filter((d) => !skip.has(d.id)).map((d) => ({ value: d.id, label: d.name, hint: [d.pipeline, d.phase].filter(Boolean).join(" · ") || undefined }));
  }, [allDeals, dealKey]);
  const dealsDirty = dealAdd.length > 0 || dealRemove.length > 0;
  const leaveFor = (go: () => void) => { if ((JSON.stringify(c) !== initial || dealsDirty) && !confirm("Leave this contact without saving your changes?")) return; close(go); };
  const addCompany = (id: string) => set({ companyIds: [...c.companyIds, id] });
  const removeCompany = (id: string) => set({ companyIds: c.companyIds.filter((x) => x !== id) });

  const setCustom = (fieldId: string, value: any) =>
    setC((x) => ({ ...x, custom: { ...(x.custom ?? {}), [fieldId]: value } }));
  const customVal = (fieldId: string) => (c.custom ?? {})[fieldId];

  // Built-in fields: a "*" when required (Settings › Contacts page › Required fields), red once a save was tried.
  useRequiredFields();
  const [tried, setTried] = useState(false);
  const req = (k: string) => (isRequired(k) ? <span className="dw-req"> *</span> : null);
  const miss = (k: string) => tried && isRequired(k) && missingFixed("contact", c, [k]).length > 0;
  const mc = (k: string) => (miss(k) ? "is-missing" : "");
  // the languages the team works in first, then every other one
  const [langOpts] = useState(() => {
    const all = languageOptions();
    const main = CONTACT_LANGUAGES.map((l) => all.find((o) => o.value === l.code)).filter((o): o is { value: string; label: string } => !!o);
    return [{ value: "__none", label: "— Not set" }, ...main, ...all.filter((o) => !main.includes(o))];
  });
  const langChoices = c.language && !langOpts.some((o) => o.value === c.language)
    ? [langOpts[0], { value: c.language, label: `${c.language} (as imported)` }, ...langOpts.slice(1)] : langOpts;

  const save = async () => {
    if (!c.first_name.trim()) { setTried(true); setErr("A first name is required."); goTo("info"); return; }
    // Built-in required fields (Settings › Contacts page › Required fields) and required custom fields.
    const missing = missingFixed("contact", c);
    const missCustom = fields.filter((f) => {
      if (!f.required) return false;
      const v = customVal(f.id);
      return v == null || v === "" || (f.type === "boolean" && v === false) || (Array.isArray(v) && v.length === 0);
    }).map((f) => f.label);
    if (missing.length || missCustom.length) {
      setTried(true);
      setErr(`Required — please fill in: ${[...missing, ...missCustom].join(", ")}.`);
      const first = missingFixed("contact", c, INFO_KEYS).length ? "info" : missingProfile(c).length ? "address"
        : missingFixed("contact", c, ["companies"]).length ? "companies" : "custom";
      goTo(first);
      return;
    }
    const linkedin = normalizeLinkedIn(c.linkedin);
    if (linkedin && !isLinkedIn(linkedin)) { setErr("LinkedIn: paste the profile link (linkedin.com/in/…)."); return; }
    setBusy(true); setErr(null);
    const toSave: Contact = { ...c, ...tidyProfile(c) };
    const e = await saveContact(toSave);
    // saveContact fills in the id of a new contact on the object it was given
    if (!e && toSave.id) await setContactAssignees(toSave.id, who).catch(() => {});
    if (!e && toSave.id && dealsDirty) {
      const de = await setContactDeals(toSave.id, dealAdd, dealRemove);
      if (de) { setBusy(false); setErr(`Deals: ${de}`); return; }
    }
    setBusy(false);
    if (e) { setErr(e); return; }
    // the panel stays open where you were: what was saved is the new starting point
    const isNew = !c.id;
    setC(toSave); setInitial(JSON.stringify(toSave)); setTried(false);
    if (dealsDirty) { setDealAdd([]); setDealRemove([]); setDealsTick((x) => x + 1); }
    setSavedAt(Date.now());
    onSaved(toSave, isNew);
  };
  const remove = async () => {
    if (!c.id) return close();
    await deleteContact(c.id);
    close(onDeleted);
  };

  // ---- the panel: a hero on top, a section index on the left that follows the scroll ----
  const { bodyRef, active, goTo } = useDrawerSections("info");
  const displayName = [c.first_name, c.last_name].filter(Boolean).join(" ");
  const initials = [c.first_name, c.last_name].map((x) => (x ?? "").trim()[0] ?? "").join("").toUpperCase();
  const missing = missingFixed("contact", c, ["street", "addr_number", "postal_code", "city", "province", "country"]);
  const missingAll = missingFixed("contact", c);
  const li = normalizeLinkedIn(c.linkedin);
  const sections: DwNavItem[] = [
    { k: "info", label: "Contact information", icon: "person", warn: missingFixed("contact", c, INFO_KEYS).length > 0 },
    { k: "custom", label: "Custom fields", icon: "sliders", count: fields.filter((f) => { const v = customVal(f.id); return v != null && v !== "" && v !== false && !(Array.isArray(v) && v.length === 0); }).length },
    { k: "address", label: "Contact address", icon: "pin", warn: missing.length > 0 },
    { k: "companies", label: "Companies", icon: "building", count: c.companyIds.length, warn: missingFixed("contact", c, ["companies"]).length > 0 },
    { k: "deals", label: "Deals", icon: "trend", count: onDeals.length },
    { k: "notes", label: "Notes", icon: "note" },
    { k: "history", label: "History", icon: "clock" },
    ...(canAssign ? [{ k: "access", label: "Visibility", icon: "lock", count: who.length }] : []),
  ];
  // where the contact stands: from the database row (server mode), else worked out here
  const sv = srvOf(contact);
  const status = sv.__status ? { client: sv.__status.includes("client"), sales: sv.__status.includes("sales"), pipelines: sv.__pipes ?? [] } : contactStatus(c, rel, companies);
  // history: field names and values in words
  const FIELD_NAMES: Record<string, string> = {
    first_name: "First name", last_name: "Last name", position: "Position", email: "Email", phone: "Mobile", phone_ext: "Mobile ext.",
    landline: "Landline", landline_ext: "Landline ext.", notes: "Notes", street: "Street", addr_number: "Number", postal_code: "Postal code",
    city: "City", province: "Province", country: "Country", language: "Language", linkedin: "LinkedIn",
  };
  const histLabel = (k: string) => k.startsWith("custom.") ? fields.find((f) => f.id === k.slice(7))?.label ?? null : FIELD_NAMES[k] ?? null;
  const histValue = (k: string, v: any) => v == null || v === "" ? "—" : k === "country" ? countryLabel(v) : k === "language" ? languageName(String(v)) : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);

  return (
    <div className={`dw-backdrop ${closing ? "is-closing" : ""}`} onMouseDown={() => close()}>
      <div className="dw is-wide dw-mod" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={displayName || "New contact"}>
        <header className="dw-hero">
          <span className="dw-hero-av is-round">{initials || "+"}</span>
          <div className="dw-hero-txt">
            <span className="dw-eyebrow">{c.id ? "Contact" : "New contact"}</span>
            <h2 className="dw-title" title={displayName || undefined}>{displayName || "New contact"}</h2>
            <p className="dw-hero-sub">{[c.position, c.companyIds.map(companyName).join(", ")].filter(Boolean).join(" · ") || "Fill in the details below"}</p>
            <HeroTagRow>
              <StatusPills status={status} hero onSales={() => {
                const mine = onDeals.filter((d) => d.pending !== "add");
                if (mine.length === 1) leaveFor(() => navigate(`/sales?tracking=${mine[0].id}`)); else goTo("deals");
              }} />
              <InheritedTags tags={sv.__from ? Object.entries(sv.__from).map(([tag, from]) => ({ tag, from })) : inheritedCompanyTags(c, companies, rel)} hero />
            </HeroTagRow>
          </div>
          <DwAlerts items={[...(!c.first_name.trim() ? ["Name"] : []), ...missingAll].map((label) => ({
            label, sec: missing.includes(label) ? "address" : missingFixed("contact", c, ["companies"]).includes(label) ? "companies" : "info",
          }))} onGo={goTo} />
          <button className="dw-x" onClick={() => close()} aria-label="Close">×</button>
          {/* the details as labelled tiles, under the name */}
          {(c.email || c.phone || c.landline || isLinkedIn(li) || c.city || c.country || c.language || lushaOn) && (
            <div className="dw-facts">
              {c.email && <DwFact icon="mail" k="Email" v={c.email} href={outlookHref(c.email)} ext title={`Write to ${c.email} in Outlook`} />}
              {c.phone && <DwFact icon="phone" k="Mobile" v={phoneText(c.phone, c.phone_ext)} href={teamsCallHref(c.phone)} ext title={`Call ${c.phone} from Teams`} />}
              {c.landline && <DwFact icon="phone" k="Telephone" v={phoneText(c.landline, c.landline_ext)} href={teamsCallHref(c.landline)} ext title={`Call ${c.landline} from Teams`} />}
              {(c.city || c.country) && <DwFact icon="pin" k="Location" v={[c.city, c.country ? countryLabel(c.country) : ""].filter(Boolean).join(", ")}
                href={mapsHref([[c.street, c.addr_number].filter(Boolean).join(" "), c.postal_code, c.city, c.province, c.country ? countryLabel(c.country) : ""])} ext title="Open in Google Maps" />}
              {c.language && <DwFact icon="globe" k="Language" v={languageName(c.language)} />}
              {isLinkedIn(li) && <DwFact icon="link" k="LinkedIn" v="Open profile" href={li} ext />}
              {lushaOn && <button type="button" className="dw-fact is-lusha" onClick={() => setLusha(true)} title="Look this person up in Lusha: e-mails, phones, job title, LinkedIn">
                <i><LushaMark /></i><span><small>Lusha</small><b>Enrich with Lusha</b></span></button>}
            </div>
          )}
          {lusha && <LushaReview kind="contact" record={c} companyName={c.companyIds[0] ? companyName(c.companyIds[0]) : null}
            companyWebsite={companies.find((x) => x.id === c.companyIds[0])?.website ?? null}
            onApply={(p) => set(p as Partial<Contact>)} onClose={() => setLusha(false)} />}
        </header>

        <div className="dw-layout">
          <DwNav items={sections} active={active} onGo={goTo} />

          <div className="dw-body" ref={bodyRef}>
            <section className="dw-sec" data-sec="info" data-tone="green">
              <DwSecHead icon="person" title="Contact information" hint="Who they are, how to reach them and in which language" />
              <div className="dw-grid">
                <div className={`dw-f ${tried && !c.first_name.trim() ? "is-missing" : ""}`}><label>Name<span className="dw-req"> *</span></label>
                  <input value={c.first_name} onChange={(e) => set({ first_name: e.target.value })} placeholder="e.g. Ana María" />
                </div>
                <div className={`dw-f ${mc("last_name")}`}><label>Surname{req("last_name")}</label>
                  <input value={c.last_name ?? ""} onChange={(e) => set({ last_name: e.target.value })} placeholder="e.g. López García" />
                </div>
                <div className={`dw-f dw-col2 ${mc("position")}`}><label>Position / title{req("position")}</label>
                  <input value={c.position ?? ""} onChange={(e) => set({ position: e.target.value })} placeholder="e.g. CFO" />
                </div>
              </div>
              <div className="dw-subh"><DwIcon name="mail" />Emails{req("email")}</div>
              <div className={`ct-emails ${mc("email")}`}>
                <div className="ct-email-row">
                  <input type="email" value={c.email ?? ""} onChange={(e) => set({ email: e.target.value })} placeholder="name@company.com" />
                  <span className="ct-email-tag">Main</span>
                </div>
                {(c.emails ?? []).map((em, i) => (
                  <div className="ct-email-row" key={i}>
                    <input type="email" value={em} autoFocus={!em} onChange={(e) => set({ emails: (c.emails ?? []).map((x, j) => (j === i ? e.target.value : x)) })} placeholder="another@company.com" />
                    <button type="button" className="ct-email-main" title="Make this the main email"
                      onClick={() => set({ email: em, emails: (c.emails ?? []).map((x, j) => (j === i ? c.email ?? "" : x)).filter(Boolean) })} disabled={!em.trim()}>Make main</button>
                    <ConfirmX className="ct-email-x" label="Remove this email" question="Remove?" onConfirm={() => set({ emails: (c.emails ?? []).filter((_, j) => j !== i) })} />
                  </div>
                ))}
                <button type="button" className="ct-email-add" onClick={() => set({ emails: [...(c.emails ?? []), ""] })}>+ Add another email</button>
              </div>
              <div className="dw-subh"><DwIcon name="phone" />Phones, LinkedIn &amp; language</div>
              <div className="dw-grid">
                <PhoneField label="Telephone" value={c.landline} ext={c.landline_ext} onValue={(v) => set({ landline: v })} onExt={(v) => set({ landline_ext: v })} placeholder="+34 910 000 000" req={isRequired("landline")} missing={miss("landline")} />
                <PhoneField label="Mobile" value={c.phone} ext={c.phone_ext} onValue={(v) => set({ phone: v })} onExt={(v) => set({ phone_ext: v })} placeholder="+34 600 000 000" req={isRequired("phone")} missing={miss("phone")} />
                <div className={`dw-f ${mc("linkedin")}`}><label>LinkedIn{req("linkedin")}</label>
                  <input value={c.linkedin ?? ""} placeholder="linkedin.com/in/…"
                    onChange={(e) => set({ linkedin: e.target.value })}
                    onBlur={(e) => set({ linkedin: normalizeLinkedIn(e.target.value) })} />
                </div>
                <div className={`dw-f ${mc("language")}`}><label>Language{req("language")}<span className="dw-f-assist" title="To group contacts by the language you speak with them">Groups contacts by language</span></label>
                  <ProfilePicker value={c.language || "__none"} options={langChoices} placeholder="Choose a language…"
                    onChange={(v) => set({ language: v === "__none" ? "" : v })} />
                </div>
              </div>
            </section>

            {(
              <section className="dw-sec" data-sec="custom" data-tone="slate">
                <DwSecHead icon="sliders" title="Custom fields" hint="Your own fields — set them up in Settings › Contacts page" />
                {fields.length === 0 && <p className="dw-empty-hint">No custom fields yet.</p>}
                <div className="dw-grid">
                  {fields.map((f) => (
                    <div className={`dw-f ${f.type === "text" || isChoiceType(f.type) ? "dw-col2" : ""}`} key={f.id}>
                      <label>{f.label}{f.required && <span className="dw-req"> *</span>}</label>
                      {f.type === "text" && (
                        <input value={customVal(f.id) ?? ""} onChange={(e) => setCustom(f.id, e.target.value)} />
                      )}
                      {f.type === "number" && (
                        <NumInput type="number" value={customVal(f.id) ?? ""} onFocus={(e) => e.target.select()}
                          onChange={(e) => setCustom(f.id, e.target.value === "" ? "" : Number(e.target.value))} />
                      )}
                      {f.type === "date" && (
                        <DatePicker value={customVal(f.id) ?? ""} onChange={(v) => setCustom(f.id, v)} />
                      )}
                      {f.type === "boolean" && (
                        <button type="button" role="switch" aria-checked={!!customVal(f.id)}
                          className={`dw-switch ${customVal(f.id) ? "on" : ""}`}
                          onClick={() => setCustom(f.id, !customVal(f.id))}>
                          <span className="dw-switch-knob" />
                        </button>
                      )}
                      {f.type === "select" && (
                        <Select value={customVal(f.id) ?? ""} onChange={(v) => setCustom(f.id, v)}
                          placeholder="Select…"
                          options={[{ value: "", label: "—" }, ...f.options.map((o) => ({ value: o, label: o }))]} />
                      )}
                      {f.type === "multiselect" && (
                        <MultiChoice value={customVal(f.id)} options={f.options} onChange={(v) => setCustom(f.id, v)}
                          onCreate={canAssign ? (_label, next) => updateContactField(f.id, { options: next }) : undefined} />
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="dw-sec" data-sec="address" data-tone="amber">
              <DwSecHead icon="pin" title="Contact address" hint="Where they are — start typing the street or the postal code"
                aside={missing.length ? <span className="dw-pill is-warn">{missing.length} missing</span> : <span className="dw-pill is-ok">Complete</span>} />
              <AddressFields value={c} onChange={(p) => set(p as Partial<Contact>)} countryAs="code" req={(k) => req(k)} missing={(k) => miss(k)} />
            </section>

            <section className="dw-sec" data-sec="companies" data-tone="indigo">
              <DwSecHead icon="building" title="Companies" hint="Where they work — a contact can belong to several"
                aside={c.companyIds.length ? <span className="dw-pill">{c.companyIds.length}</span>
                  : isRequired("companies") ? <span className={`dw-pill ${tried ? "is-warn" : ""}`}>Required</span> : undefined} />
              <div className="dw-chips">
                {c.companyIds.map((id) => (
                  <span key={id} className="dw-chip is-link">
                    <button type="button" className="dw-chip-go" title={`Open ${companyName(id)} in Companies`}
                      onClick={() => leaveFor(() => onOpenCompany(id))}>
                      <DwIcon name="building" />{companyName(id)}<span className="dw-chip-arrow"><DwIcon name="arrow" /></span>
                    </button>
                    <ConfirmX label={`Unlink ${companyName(id)}`} question="Unlink?" onConfirm={() => removeCompany(id)} />
                  </span>
                ))}
              </div>
              {c.companyIds.length === 0 && <p className="dw-empty-hint">Not linked to any company yet (optional).</p>}
              {companyOptions.length > 0 && (
                <Select value="" onChange={(v) => v && addCompany(v)} placeholder="+ Link a company"
                  options={companyOptions} />
              )}
            </section>

            <section className="dw-sec" data-sec="deals" data-tone="blue">
              <DwSecHead icon="trend" title="Deals" hint="The deals this person is on — put them on another one, or start a new deal"
                aside={<span className="dw-sec-acts">{onDeals.length ? <span className="dw-pill">{onDeals.length}</span> : null}
                  {c.id && <NewDealButton onClick={() => leaveFor(() => {
                    // their company comes along when they have just one
                    const co = c.companyIds.length === 1 ? { id: c.companyIds[0], name: companyName(c.companyIds[0]) } : null;
                    navigate(newDealUrl({ company: co, contact: { id: c.id!, name: displayName || "Contact" } }));
                  })} />}</span>} />
              {!c.id ? <p className="dw-empty-hint">Save the contact first to put them on deals.</p> : (
                <>
                  <DealRows deals={deals === null ? null : onDeals} empty="Not on any deal yet."
                    onOpen={(id) => leaveFor(() => navigate(`/sales?tracking=${id}`))}
                    onRemove={(d) => { setDealAdd((xs) => xs.filter((x) => x !== d.id)); if (deals?.some((x) => x.id === d.id && x.via === "direct")) setDealRemove((xs) => [...xs, d.id]); }} />
                  {viaCompany.length > 0 && (
                    <>
                      <p className="dl-sub">Their companies' other deals</p>
                      <DealRows deals={viaCompany} empty="" onOpen={(id) => leaveFor(() => navigate(`/sales?tracking=${id}`))}
                        onAdd={(d) => { setDealRemove((xs) => xs.filter((x) => x !== d.id)); setDealAdd((xs) => xs.includes(d.id) ? xs : [...xs, d.id]); }} />
                    </>
                  )}
                  {dealOptions.length > 0 && (
                    <div className="dl-pick">
                      <Select value="" searchable placeholder="+ Put on another deal…" onChange={(v) => { if (!v) return; setDealRemove((xs) => xs.filter((x) => x !== v)); setDealAdd((xs) => xs.includes(v) ? xs : [...xs, v]); }}
                        options={dealOptions} />
                    </div>
                  )}
                </>
              )}
            </section>

            <section className="dw-sec" data-sec="notes" data-tone="rose">
              <DwSecHead icon="note" title="Notes" hint="Anything worth remembering about this person" />
              <textarea className="dw-area" value={c.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} placeholder="How you met, what they care about, next steps…" />
            </section>

            <HistorySection entity="contact" id={c.id} employees={employees} fieldLabel={histLabel} formatValue={histValue} />
            {canAssign && (
              <section className="dw-sec" data-sec="access" data-tone="violet">
                <DwSecHead icon="lock" title="Visibility" hint="Who in the team can see this contact" />
                <div className="dw-chips">
                  {who.map((id) => (
                    <span key={id} className="dw-chip">
                      <DwIcon name="person" />{employees.find((e) => e.id === id)?.name ?? "Unknown"}
                      <ConfirmX label="Remove access" question="Remove?" onConfirm={() => setWho((xs) => xs.filter((x) => x !== id))} />
                    </span>
                  ))}
                </div>
                {who.length === 0 && (
                  <p className="dw-empty-hint">Only boss and sales managers can see it. Add people to widen access.</p>
                )}
                {employees.filter((e) => !e.former && !who.includes(e.id)).length > 0 && (
                  <Select value="" onChange={(v) => v && setWho((xs) => [...xs, v])} placeholder="+ Give access to"
                    options={employees.filter((e) => !e.former && !who.includes(e.id)).map((e) => ({ value: e.id, label: e.name }))} />
                )}
              </section>
            )}

          </div>
        </div>

        <footer className="dw-foot">
          {c.id && <DwDelete noun="contact" onConfirm={remove} />}
          {/* only what just happened (saved, an error); what's missing is the warning triangle at the top */}
          <span className={`dw-foot-note ${err ? "is-err" : savedAt ? "is-ok" : ""}`}>{err ?? (savedAt ? "Saved ✓" : "")}</span>
          <div className="dw-foot-right">
            <button className="dw-cancel" onClick={() => close()}>Cancel</button>
            <button className="dw-save" onClick={save} disabled={busy}>{busy ? "Saving…" : c.id ? "Save changes" : "Create contact"}</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
// ============================ Field settings modal ============================
/** The list's columns (Name first, then as many as you like, drag to reorder) — on the Contacts page. */
function FieldSettings({ availableColumns, columns, onColumns, compact, onCompact, onClose }: {
  availableColumns: { key: string; label: string }[];
  columns: string[];
  onColumns: (next: string[]) => void;
  compact?: boolean; onCompact?: (v: boolean) => void;
  onClose: () => void;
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
          <div>
            <span className="dw-eyebrow">Configure</span>
            <h2 className="dw-title">Contact list columns</h2>
          </div>
          <button className="dw-x" onClick={onClose}>×</button>
        </div>
        <div className="dw-body">
          <div className="dw-sec">
            <p className="dw-sec-title">Overview columns</p>
            <ColumnsEditor availableColumns={availableColumns} columns={columns} onColumns={onColumns} compact={compact} onCompact={onCompact} />
          </div>
        </div>
        <div className="dw-foot">
          <div className="dw-foot-right">
            <button className="dw-save" onClick={onClose}>Done</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Settings › Contacts page: the contact fields (built-in and custom) and the
 * data tools (import, export, clean-up, LinkedIn). The Contacts page only links here.
 */
export function ContactSettings({ onBack }: { onBack: () => void }) {
  const secSection = useSecuritySection("contacts");
  const [fields, setFields] = useState<ContactField[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [tool, setTool] = useState<"import" | "export" | "cleanup" | "linkedin" | null>(null);
  const load = async () => {
    const [f, ct, co] = await Promise.all([listContactFields().catch(() => []), listContacts().catch(() => []), listCompanies().catch(() => [])]);
    setFields(f); setContacts(ct); setCompanies(co);
  };
  useEffect(() => { void load(); }, []);
  const I = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
  return (
    <>
      <SettingsShell icon="users" title="Contacts page" sub="The fields every contact has, your own fields, and bringing people in and out"
        onBack={onBack}
        tags={<>
          <span className="sx-tag"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" /></svg>{contacts.length.toLocaleString("en-GB")} contact{contacts.length === 1 ? "" : "s"}</span>
          <span className="sx-tag"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4" /></svg>{fields.length} custom field{fields.length === 1 ? "" : "s"}</span>
        </>}
        sections={[
          { k: "data", label: "Import & export", icon: "upload", tone: "blue", title: "Import, export & clean-up", hint: "Bring people in from a file or LinkedIn, take them out, and tidy what is there",
            body: <DataTools items={[
              { key: "import", title: "Import", hint: "From Excel or CSV, with their companies", icon: I("M12 15V3M7 8l5-5 5 5M5 21h14"), tone: "#3f7fd8", onOpen: () => setTool("import") },
              { key: "export", title: "Export", hint: "Pick contacts by company, deal or phase", icon: I("M12 3v12M7 10l5 5 5-5M5 21h14"), tone: "#8b5cf6", onOpen: () => setTool("export") },
              { key: "cleanup", title: "Clean up data", hint: "Fix doubled surnames, legal names and street numbers", icon: I("M3 21l9-9M12.2 6.2l5.6 5.6M14 4l6 6-8 8-6-6z"), tone: "#d98324", onOpen: () => setTool("cleanup") },
              { key: "linkedin", title: "Save from LinkedIn", hint: "Browser extension: add people & companies from LinkedIn", icon: I("M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6zM2 9h4v12H2zM4 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"), tone: "#0a66c2", onOpen: () => setTool("linkedin") },
            ]} /> },
          { k: "fields", label: "Custom fields", icon: "sliders", tone: "indigo", count: fields.length,
            title: "Custom fields", hint: "Extra fields on every contact, in its panel",
            body: <CustomFieldsEditor noun="contact" fields={fields} onChanged={async () => setFields(await listContactFields().catch(() => []))}
              api={{ add: (f) => addContactField(f), update: (id, patch) => updateContactField(id, patch), remove: (id) => deleteContactField(id), renameValue: (id, from, to) => renameCustomValue("contacts", id, from, to) }}
              isReserved={isReservedLabel}
              examples={{ name: "Field name, e.g. Birthday, VIP", options: "Low, Medium, High" }} /> },
          { k: "required", label: "Required fields", icon: "asterisk", tone: "amber",
            title: "Required fields", hint: "What must be filled in before a contact can be saved — built-in fields and your own",
            body: <RequiredFieldsEditor scope="contact" custom={fields}
              onCustomToggle={async (id, on) => { await updateContactField(id, { required: on }); setFields(await listContactFields().catch(() => [])); }} /> },
          ...(secSection ? [secSection] : []),
        ]} />
      {tool === "import" && <ContactImport fields={fields} onClose={() => setTool(null)} onDone={async () => { await load(); }} />}
      {tool === "export" && (
        <ContactExport contacts={contacts} companies={companies} contactFields={fields}
          shownIds={contacts.map((c) => c.id as string)} onClose={() => setTool(null)} />
      )}
      {tool === "cleanup" && <DataCleanup onClose={() => setTool(null)} onDone={() => { void load(); }} />}
      {tool === "linkedin" && <LinkedInExtensionModal onClose={() => setTool(null)} />}
    </>
  );
}

// ============================ Searchable picker (country, language) ============================
/**
 * Searchable single-choice picker for long lists (countries, languages) inside
 * the contact editor. The list opens attached to the field (below, or above when
 * there's no room), follows it when the editor scrolls, and scrolls on its own
 * with the mouse wheel. Keyboard: ↑ ↓ Enter, Esc closes only the list.
 */
interface PickOption { value: string; label: string }

interface Pos { left: number; width: number; top?: number; bottom?: number; maxH: number }

function ProfilePicker({ value, options, onChange, placeholder = "Choose…" }: {
  value: string;
  options: PickOption[];
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState<Pos | null>(null);
  const trigRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const current = options.find((o) => o.value === value);
  const shown = useMemo(() => {
    const n = norm(q.trim());
    return n ? options.filter((o) => norm(o.label).includes(n) || norm(o.value) === n) : options;
  }, [q, options]);

  const place = () => {
    const r = trigRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const width = Math.max(r.width, 260);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    if (below >= 240 || below >= above) setPos({ left, width, top: r.bottom + 4, maxH: Math.max(160, Math.min(340, below)) });
    else setPos({ left, width, bottom: window.innerHeight - r.top + 4, maxH: Math.max(160, Math.min(340, above)) });
  };
  const openMenu = () => {
    place(); setQ("");
    setHi(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const pick = (v: string) => { onChange(v); setOpen(false); trigRef.current?.focus(); };

  // close on a click outside; follow the field when anything around it scrolls or resizes
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !trigRef.current?.contains(t)) setOpen(false);
    };
    const onMove = (e: Event) => { if (!menuRef.current?.contains(e.target as Node)) place(); };
    // capture phase: the editor stops mousedown from bubbling, so a normal listener would never hear it
    document.addEventListener("mousedown", onDown, true);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [open]);

  // keep the highlighted row visible (also shows the current choice when the list opens)
  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" });
  }, [hi, open]);

  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setHi((i) => Math.min(shown.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (shown[hi]) pick(shown[hi].value); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); trigRef.current?.focus(); }
    else if (e.key === "Tab") setOpen(false);
  };

  return (
    <>
      <button ref={trigRef} type="button" className={`pp-trigger ${open ? "is-open" : ""} ${current ? "" : "is-empty"}`}
        aria-haspopup="listbox" aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(e) => { if (!open && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) { e.preventDefault(); openMenu(); } }}>
        <span>{current?.label ?? placeholder}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && pos && createPortal(
        <div ref={menuRef} className="pp-menu" role="listbox" onMouseDown={(e) => e.stopPropagation()}
          style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH }}>
          <input className="pp-search" autoFocus value={q} placeholder="Search…" aria-label="Search"
            onChange={(e) => { setQ(e.target.value); setHi(0); }} onKeyDown={onKey} />
          <div ref={listRef} className="pp-list">
            {shown.map((o, i) => (
              <button type="button" key={o.value} data-i={i} role="option" aria-selected={o.value === value}
                className={`pp-opt ${i === hi ? "is-hi" : ""} ${o.value === value ? "is-on" : ""}`}
                onMouseEnter={() => setHi(i)} onClick={() => pick(o.value)}>
                <span>{o.label}</span>{o.value === value && <b>✓</b>}
              </button>
            ))}
            {!shown.length && <p className="pp-empty">No matches</p>}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

// ============================ Side panel building blocks ============================
// (Same look on Contacts and Companies — the styles are in CompaniesPage.css, "Drawer editor".)
const DW_ICON: Record<string, string> = {
  person: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  mail: "M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM3 7l9 6 9-6",
  phone: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  pin: "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18",
  building: "M3 21h18M5 21V7l7-4 7 4v14M9 21v-4h6v4M9 9h.01M15 9h.01M9 13h.01M15 13h.01",
  lock: "M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM8 11V7a4 4 0 0 1 8 0v4",
  sliders: "M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4",
  note: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5",
  euro: "M17.5 7.5a6 6 0 1 0 0 9M5 10.5h9M5 13.5h9",
  id: "M3 5h18v14H3zM7 10h4M7 14h6M15 10h2.5M15 14h2.5",
  arrow: "M5 12h13M13 6l6 6-6 6",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  trend: "M3 17l6-6 4 4 8-8M15 7h6v6",
};
function DwIcon({ name }: { name: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={DW_ICON[name] ?? ""} /></svg>;
}
/** Section title: coloured icon tile, name, one line saying what goes there, optional badge on the right. */
function DwSecHead({ icon, title, hint, aside }: { icon: string; title: string; hint: string; aside?: ReactNode }) {
  return (
    <div className="dw-sec-h">
      <span className="dw-sec-ico"><DwIcon name={icon} /></span>
      <div className="dw-sec-h-txt"><h3>{title}</h3><p>{hint}</p></div>
      {aside && <div className="dw-sec-aside">{aside}</div>}
    </div>
  );
}
interface DwNavItem { k: string; label: string; icon: string; count?: number; warn?: boolean }
/** The section index on the left of the panel. */
function DwNav({ items, active, onGo }: { items: DwNavItem[]; active: string; onGo: (k: string) => void }) {
  // a white pill that slides to the active section
  const ref = useRef<HTMLElement>(null);
  const [ink, setInk] = useState<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(".dw-nav-item.is-on");
    if (el) setInk({ top: el.offsetTop, height: el.offsetHeight });
  }, [active, items.length]);
  return (
    <nav className="dw-nav" aria-label="Sections" ref={ref}>
      {ink && <span className="dw-nav-ink" style={{ top: ink.top, height: ink.height }} aria-hidden="true" />}
      <span className="dw-nav-k">Sections</span>
      {items.map((s, i) => (
        <button key={s.k} type="button" className={`dw-nav-item ${active === s.k ? "is-on" : ""}`} style={{ ["--n" as string]: i } as CSSProperties} onClick={() => onGo(s.k)}>
          <i><DwIcon name={s.icon} /></i>
          <span>{s.label}</span>
          {s.warn ? <b className="dw-dot" title="Required fields missing" /> : s.count ? <em>{s.count}</em> : null}
        </button>
      ))}
    </nav>
  );
}
/** Which section is on screen (for the index), and smooth-scroll to one. Sections are marked with data-sec. */
function useDrawerSections(first: string) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(first);
  const lock = useRef<string | null>(null);
  const unlock = useRef(0);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const onScroll = () => {
      // while it scrolls to a section picked in the index, the index stays on that one
      if (lock.current) { window.clearTimeout(unlock.current); unlock.current = window.setTimeout(() => { lock.current = null; }, 140); return; }
      const secs = Array.from(body.querySelectorAll<HTMLElement>("[data-sec]"));
      if (!secs.length) return;
      const line = body.getBoundingClientRect().top + 90;
      let cur = secs[0].dataset.sec!;
      for (const s of secs) if (s.getBoundingClientRect().top <= line) cur = s.dataset.sec!;
      if (body.scrollTop + body.clientHeight >= body.scrollHeight - 4) cur = secs[secs.length - 1].dataset.sec!;
      setActive(cur);
    };
    onScroll();
    body.addEventListener("scroll", onScroll, { passive: true });
    return () => body.removeEventListener("scroll", onScroll);
  }, []);
  const goTo = (k: string) => {
    setActive(k);
    const body = bodyRef.current;
    const el = body?.querySelector<HTMLElement>(`[data-sec="${k}"]`);
    if (!body || !el) return;
    lock.current = k;
    window.clearTimeout(unlock.current);
    unlock.current = window.setTimeout(() => { lock.current = null; }, 700); // in case nothing needs to scroll
    // scroll only the panel's body (scrollIntoView would also nudge the panel itself)
    const top = el.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - 18;
    body.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    // a short glow so the eye lands on it
    el.classList.remove("is-flash"); void el.offsetWidth; el.classList.add("is-flash");
    window.setTimeout(() => el.classList.remove("is-flash"), 1200);
  };
  return { bodyRef, active, goTo };
}
/** Plays the panel's closing animation, then runs `after` (or onClose). */
function useDrawerClose(onClose: () => void) {
  const [closing, setClosing] = useState(false);
  const cb = useRef(onClose);
  cb.current = onClose;
  const busy = useRef(false);
  const close = useRef((after?: () => void) => {
    if (busy.current) return;
    busy.current = true; setClosing(true);
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    window.setTimeout(() => (after ?? cb.current)(), reduce ? 0 : 280);
  }).current;
  return { closing, close };
}