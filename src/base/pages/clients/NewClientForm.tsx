/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Client, Project, Contact, Phase, TeamMember, ClientRole, ProjectType, Blueprint, RoleLine } from "./clientsTypes";
import { lineRate, roleCounts, roleColor, roleNameOf, sortRoles, legacyRoleMap, resolvedLinesOf, legacyColumnsOf } from "./clientsTypes";
import DatePicker from "../../framework/DatePicker";
import Select from "../../framework/Select";
import { CountryPicker } from "../companies/CompaniesPage";
import { supabase } from "../../../components/api/supabase";
import "./ClientsPage.css";
import { useInactiveIds } from "../../framework/peopleStatus";
import { PicOr } from "../../framework/avatars";
import { loadProducts, type Product as CatalogProduct } from "../settings/catalogApi";
import type { saveClientProducts } from "../../api/workApi";
import "./NewClientForm.css";

const uid = () => crypto.randomUUID();
const emptyAddr = { street: "", number: "", details: "", postalCode: "", city: "", country: "" };
const eur = (n: number) => `${Math.round(n).toLocaleString()} €`;
const initials = (s: string) => (s ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
const hue = (s: string) => { let h = 0; for (const ch of s ?? "") h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
const reduceMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const vars = (o: Record<string, string | number>) => o as React.CSSProperties;

/**
 * Numeric input that shows an empty box instead of a literal 0, so typing
 * doesn't produce "0900". Keeps its own text while focused; commits a number.
 */
function NumField({
  value, onChange, className = "pf-input", ...rest
}: {
  value: number;
  onChange: (n: number) => void;
  className?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === 0 ? "" : String(value));
  return (
    <input
      type="number"
      inputMode="decimal"
      className={className}
      value={shown}
      onChange={(e) => { const v = e.target.value; setText(v); onChange(v === "" ? 0 : Number(v) || 0); }}
      onFocus={(e) => { if (value === 0) setText(""); e.target.select(); }}
      onBlur={() => setText(null)}
      {...rest}
    />
  );
}

/** Eased count-up so the live totals glide instead of jumping. */
function useCount(target: number, ms = 700) {
  const [v, setV] = useState(target);
  const shown = useRef(target);
  useEffect(() => {
    if (reduceMotion()) { shown.current = target; setV(target); return; }
    const a = shown.current, t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      const x = a + (target - a) * (1 - Math.pow(1 - k, 3));
      shown.current = x; setV(x);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}
const Num = ({ v, suffix }: { v: number; suffix?: string }) => <>{Math.round(useCount(v)).toLocaleString()}{suffix}</>;

const IC: Record<string, string> = {
  building: "M3 21h18M5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M16 9h3a2 2 0 0 1 2 2v10M9 7h3M9 11h3M9 15h3",
  pin: "M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0zM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  briefcase: "M20 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2zM16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16",
  eye: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  receipt: "M4 2v20l3-2 3 2 3-2 3 2 3-2 1 .7V2l-1 .7-3-2-3 2-3-2-3 2-3-2zM8 8h8M8 12h8M8 16h5",
  layers: "M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6",
  phone: "M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z",
  plus: "M12 5v14M5 12h14",
  x: "M18 6 6 18M6 6l12 12",
  check: "M5 13l4 4L19 7",
  trash: "M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2",
  grip: "M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01",
  pen: "M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z",
  tag: "M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82zM7 7h.01",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  spark: "M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35",
  box: "M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8",
  link: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  repeat: "M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3",
};
const Ico = ({ n, s = 16 }: { n: string; s?: number }) => (
  <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={IC[n] ?? ""} />
  </svg>
);

function Card({ icon, tone, title, sub, i, actions, className = "", children }: {
  icon: string; tone: string; title: string; sub?: React.ReactNode; i: number; actions?: React.ReactNode; className?: string; children: React.ReactNode;
}) {
  return (
    <section className={`pf-card ${className}`} style={vars({ "--i": i })}>
      <header className="pf-card-h">
        <span className="pf-card-ico" data-tone={tone}><Ico n={icon} s={16} /></span>
        <div className="pf-card-t"><h3>{title}</h3>{sub && <small>{sub}</small>}</div>
        {actions && <div className="pf-card-act">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return <label className={`pf-field ${wide ? "is-wide" : ""}`}><span>{label}</span>{children}</label>;
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`pf-switch ${on ? "is-on" : ""}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

/** Small segmented picker with a sliding ink, used for the discount mode. */
function Chips<T extends string>({ value, options, onChange }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  const i = Math.max(0, options.findIndex((o) => o.v === value));
  return (
    <div className="pf-chips" style={vars({ "--n": options.length, "--i": i })}>
      <span className="pf-chips-ink" aria-hidden="true" />
      {options.map((o) => <button type="button" key={o.v} className={o.v === value ? "is-on" : ""} onClick={() => onChange(o.v)}>{o.label}</button>)}
    </div>
  );
}

/**
 * The roles a project was sold with: each one its days, its rate and its own
 * discount on that rate. Roles come from the catalogue; a role that doesn't
 * count for the consultant's billing (a connector, say) is marked as such.
 * Also used when a sales handoff is turned into a project.
 */
export function RoleLinesEditor({ lines, roles, onChange, unit = "day", rateOf }: {
  lines: RoleLine[];
  roles: ClientRole[];
  onChange: (lines: RoleLine[]) => void;
  unit?: "day" | "hour";
  /** The list price of a role when it is added (the service's price for it). */
  rateOf?: (roleId: string) => number | undefined;
}) {
  const sorted = sortRoles(roles);
  const set = (i: number, patch: Partial<RoleLine>) => onChange(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const add = (roleId: string) => {
    if (!roleId) return;
    onChange([...lines, { roleId, days: 0, rate: rateOf?.(roleId) ?? lines[0]?.rate ?? 0, discountMode: "none", discountValue: 0 }]);
  };
  const remove = (i: number) => onChange(lines.filter((_, k) => k !== i));
  const free = sorted.filter((r) => !lines.some((l) => l.roleId === r.id));
  const u = unit === "hour" ? "h" : "d";
  return (
    <div className="rle">
      {lines.length === 0 ? (
        <p className="rle-empty"><Ico n="users" s={18} />No roles yet — add the roles this project was sold with.</p>
      ) : (
        <ul className="rle-list">
          {lines.map((l, i) => {
            const r = roles.find((x) => x.id === l.roleId);
            const at = sorted.findIndex((x) => x.id === l.roleId);
            const counts = roleCounts(l.roleId, roles);
            const eff = lineRate(l);
            const opts = sorted.filter((x) => x.id === l.roleId || !lines.some((y) => y.roleId === x.id)).map((x) => ({ value: x.id, label: x.name }));
            if (!r) opts.unshift({ value: l.roleId, label: roleNameOf(l.roleId, roles) });
            return (
              <li key={`${l.roleId}-${i}`} className="rle-row" style={vars({ "--c": roleColor(r, at < 0 ? i : at), "--i": i })}>
                <div className="rle-h">
                  <span className="rle-dot" aria-hidden="true" />
                  <div className="rle-role"><Select value={l.roleId} onChange={(v) => v && set(i, { roleId: v })} options={opts} /></div>
                  <span className={`rle-tag ${counts ? "is-on" : ""}`} title={counts ? "Time on this role counts for the consultant's billing and bonus" : "Time on this role doesn't count for the consultant's billing"}>
                    {counts ? "Counts for billing" : "Doesn't count"}
                  </span>
                  <b className="rle-amt">{eur(l.days * eff)}</b>
                  <button type="button" className="pf-icon is-danger" onClick={() => remove(i)} aria-label="Remove role"><Ico n="trash" s={14} /></button>
                </div>
                <div className="rle-f">
                  <Field label={unit === "hour" ? "Hours" : "Days"}><div className="pf-unit"><NumField min="0" value={l.days} onChange={(n) => set(i, { days: n })} /><i>{u}</i></div></Field>
                  <Field label={`Price / ${unit}`}><div className="pf-unit"><NumField min="0" value={l.rate} onChange={(n) => set(i, { rate: n })} /><i>€</i></div></Field>
                  <div className="rle-disc">
                    <span className="pf-label">Discount</span>
                    <Chips value={l.discountMode} onChange={(v) => set(i, { discountMode: v, discountValue: v === "none" ? 0 : l.discountValue })} options={[
                      { v: "none", label: "None" }, { v: "rate", label: `€ / ${unit}` }, { v: "percent", label: `% / ${unit}` },
                    ]} />
                    <div className={`pf-disc-val ${l.discountMode !== "none" ? "is-on" : ""}`}>
                      <div className="pf-unit"><NumField min="0" value={l.discountValue} onChange={(n) => set(i, { discountValue: n })} disabled={l.discountMode === "none"} /><i>{l.discountMode === "percent" ? "%" : "€"}</i></div>
                    </div>
                    {eff !== l.rate && <small className="rle-eff">{eur(eff)} / {unit}</small>}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {free.length > 0 && (
        <div className="rle-add">
          <Select value="" onChange={add} options={free.map((x) => ({ value: x.id, label: x.name }))} placeholder="+ Add a role" />
        </div>
      )}
    </div>
  );
}

/** What a new client can be won with: a service (a project) or products from the catalogue. */
export type SaleKind = "service" | "product";
/** The products signed, as saveClientProducts takes them. */
export type ProductSaleLines = Parameters<typeof saveClientProducts>[2];
/** A client won with products: the company it is (null = a new one), its billing details and contacts, and the products. */
/** Who a new client is: a company (picked from Companies, or new), a person (picked from Contacts, or new), or both. */
export interface ClientWho {
  companyId: string | null;
  newCompany: NewCo | null;
  person: { id: string | null; first_name: string; last_name: string; email: string; phone: string; position: string; billing: boolean } | null;
}
/** A company made here. */
export interface NewCo { name: string; website: string; phone: string; email: string }
/** A person made here. */
export interface NewPerson { first_name: string; last_name: string; position: string; email: string; phone: string; billing: boolean }
const asContact = (p: any): Contact => ({
  id: String(p.id), name: [p.first_name, p.last_name].filter(Boolean).join(" ").trim() || p.email || "—",
  position: p.position ?? "", email: p.email ?? "", phone: p.phone ?? "", billing: !!p.is_billing,
});
export interface ProductSale {
  /** null for an existing client. */
  who: ClientWho | null;
  legalName: string;
  vatNumber: string;
  address: Project["address"];
  contacts: Contact[];
  lines: ProductSaleLines;
}

interface Props {
  /** `who`: the company and / or person a new client is (null for an existing client). */
  onSave: (client: Client, project: Project, who?: ClientWho | null) => void;
  /** A client (new or existing) won with products instead of a service. */
  onSaveProducts?: (client: Client, sale: ProductSale) => void;
  onClose: () => void;
  project?: Project | null;
  roles: ClientRole[];
  projectTypes: ProjectType[];
  blueprints: Blueprint[];
  client?: Client | null;
}

type Tab = "company" | "sale" | "contacts" | "plan";

/** A company found in the CRM. */
interface CoHit {
  id: string; name: string; legal_name: string | null; vat_number: string | null;
  street: string | null; addr_number: string | null; addr_details: string | null; postal_code: string | null; city: string | null; country: string | null;
  website: string | null; relationship: string[] | null;
}
const CO_COLS = "id, name, legal_name, vat_number, street, addr_number, addr_details, postal_code, city, country, website, relationship";
/** Words for an ilike search: PostgREST's or() breaks on commas / brackets, so they go. */
const qWords = (q: string) => q.replace(/[,()*%\\:."']/g, " ").trim().replace(/\s+/g, " ");

/** One product line of the sale. */
interface PLine { key: string; productId: string; tier: string; price: number; qty: number; disc: number; fee: number }
const PERIOD: Record<string, "week" | "month" | "year"> = { weekly: "week", monthly: "month", yearly: "year" };
const PER_YEAR = { week: 52, month: 12, year: 1 } as const;
const todayISO = () => new Date().toISOString().slice(0, 10);

export default function NewClientForm({ onSave, onSaveProducts, onClose, roles = [], projectTypes = [], blueprints = [], client = null, project = null }: Props) {
  const [tab, setTab] = useState<Tab>("company");
  const [closing, setClosing] = useState(false);
  /** A brand-new client: the company is picked from the CRM (or created). */
  const isNew = !client && !project;
  /** Service or product can be chosen for anything new (not when editing a project). */
  const canPickKind = !project && !!onSaveProducts;
  const [kind, setKind] = useState<SaleKind>("service");
  const isProduct = kind === "product";

  const [name, setName] = useState(client?.name ?? "");
  const [legalName, setLegalName] = useState(project?.legalName ?? "");
  const [vatNumber, setVatNumber] = useState(project?.vatNumber ?? "");
  const [projectTypeId, setProjectTypeId] = useState(project?.projectTypeId ?? "");
  const [kickoffDate, setKickoff] = useState(project?.kickoffDate ?? "");
  const [signingDate, setSigning] = useState(project?.signingDate ?? "");
  const [addr, setAddr] = useState(project?.address ?? { ...emptyAddr });

  /* ---- who the client is: a company, a person, or both (picked from the CRM, or new) ---- */
  const [company, setCompany] = useState<CoHit | null>(null);
  const [newCo, setNewCo] = useState<NewCo | null>(null);
  const [person, setPerson] = useState<Contact | null>(null);
  const [newPer, setNewPer] = useState<NewPerson | null>(null);
  const [coQ, setCoQ] = useState("");
  const [coHits, setCoHits] = useState<CoHit[] | null>(null);
  const [coBusy, setCoBusy] = useState(false);
  const [coHi, setCoHi] = useState(0);
  const [ctQ, setCtQ] = useState("");
  const [ctHits, setCtHits] = useState<Contact[] | null>(null);
  const [ctBusy, setCtBusy] = useState(false);
  const [ctHi, setCtHi] = useState(0);
  /** company id → the client it already is. */
  const [clientOf, setClientOf] = useState<Map<string, string>>(new Map());
  /** People of the picked company in Contacts (quick picks for the person, and offered on the Contacts step). */
  const [coPeople, setCoPeople] = useState<Contact[]>([]);
  /** The companies the picked person works at (one of them can be the client's company too). */
  const [perCos, setPerCos] = useState<CoHit[]>([]);
  const coOpen = isNew && !company && !newCo;
  const ctOpen = isNew && !person && !newPer;
  useEffect(() => {
    if (!isNew) return;
    supabase.from("clients").select("id, company_id").not("company_id", "is", null).then(({ data }) => {
      setClientOf(new Map(((data ?? []) as any[]).map((r) => [String(r.company_id), String(r.id)])));
    });
  }, [isNew]);
  // companies, as you type (the latest ones while the box is empty)
  useEffect(() => {
    if (!coOpen) return;
    const w = qWords(coQ);
    let off = false;
    setCoBusy(true);
    const t = window.setTimeout(async () => {
      let q = supabase.from("companies").select(CO_COLS);
      if (w) {
        const like = `%${w.replace(/ /g, "%")}%`;
        q = q.or(`name.ilike.${like},legal_name.ilike.${like},vat_number.ilike.${like},website.ilike.${like}`).order("name").limit(14);
      } else q = q.order("created_at", { ascending: false }).limit(12);
      const { data } = await q;
      if (off) return;
      setCoHits(((data ?? []) as CoHit[]).map((r) => ({ ...r, name: String(r.name ?? r.legal_name ?? "").trim() || "Unnamed company" })));
      setCoHi(0);
      setCoBusy(false);
    }, w ? 220 : 0);
    return () => { off = true; window.clearTimeout(t); };
  }, [coQ, coOpen]);
  // people, as you type (every word must match the first name, last name or e-mail)
  useEffect(() => {
    if (!ctOpen) return;
    const ws = qWords(ctQ).split(" ").filter(Boolean).slice(0, 3);
    let off = false;
    setCtBusy(true);
    const t = window.setTimeout(async () => {
      let q = supabase.from("contacts").select("id, first_name, last_name, position, email, phone, is_billing");
      for (const w of ws) q = q.or(`first_name.ilike.%${w}%,last_name.ilike.%${w}%,email.ilike.%${w}%`);
      q = ws.length ? q.order("first_name").limit(14) : q.order("created_at", { ascending: false }).limit(12);
      const { data } = await q;
      if (off) return;
      setCtHits(((data ?? []) as any[]).map(asContact));
      setCtHi(0);
      setCtBusy(false);
    }, ws.length ? 220 : 0);
    return () => { off = true; window.clearTimeout(t); };
  }, [ctQ, ctOpen]);

  const [contacts, setContacts] = useState<Contact[]>(project?.contacts ?? []);
  const [editContact, setEditContact] = useState<string | null>(null);
  const [streetSug, setStreetSug] = useState<{ display_name: string; address?: Record<string, string> }[]>([]);
  const [numSug, setNumSug] = useState<{ display_name: string; address?: Record<string, string> }[]>([]);
  const [streetOpen, setStreetOpen] = useState(false);
  const [numOpen, setNumOpen] = useState(false);
  const skipStreet = useRef(!!project);
  const skipNumber = useRef(!!project);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  /** Picks a CRM company: its billing details where the form has none yet, and its people. */
  const pickCompany = async (c: CoHit) => {
    setCompany(c);
    setNewCo(null);
    setLegalName((v) => v || c.legal_name || "");
    setVatNumber((v) => v || c.vat_number || "");
    if (!addr.street && !addr.city && (c.street || c.city || c.postal_code || c.country)) {
      skipStreet.current = true; skipNumber.current = true;
      setAddr({ street: c.street ?? "", number: c.addr_number ?? "", details: c.addr_details ?? "", postalCode: c.postal_code ?? "", city: c.city ?? "", country: c.country ?? "" });
    }
    setCoPeople([]);
    const { data: links } = await supabase.from("company_contacts").select("contact_id").eq("company_id", c.id);
    const ids = ((links ?? []) as any[]).map((l) => l.contact_id).filter(Boolean);
    if (!ids.length) return;
    const { data: ps } = await supabase.from("contacts").select("id, first_name, last_name, position, email, phone, is_billing").in("id", ids.slice(0, 200));
    setCoPeople(((ps ?? []) as any[]).map(asContact).sort((a, b) => Number(b.billing) - Number(a.billing) || a.name.localeCompare(b.name)));
  };
  /** Picks a person from Contacts, and finds where they work. */
  const pickPerson = async (p: Contact) => {
    setPerson(p);
    setNewPer(null);
    setPerCos([]);
    const { data: links } = await supabase.from("company_contacts").select("company_id").eq("contact_id", p.id);
    const ids = ((links ?? []) as any[]).map((l) => l.company_id).filter(Boolean);
    if (!ids.length) return;
    const { data } = await supabase.from("companies").select(CO_COLS).in("id", ids.slice(0, 5));
    setPerCos(((data ?? []) as CoHit[]).map((r) => ({ ...r, name: String(r.name ?? r.legal_name ?? "").trim() || "Unnamed company" })));
  };
  const startNewCo = () => { setCompany(null); setNewCo({ name: coQ.trim(), website: "", phone: "", email: "" }); setCoPeople([]); };
  const startNewPer = () => {
    const ws = ctQ.trim().split(/\s+/).filter(Boolean);
    const mail = ws.find((w) => w.includes("@")) ?? "";
    const nm = ws.filter((w) => w !== mail);
    setPerson(null);
    setNewPer({ first_name: nm[0] ?? "", last_name: nm.slice(1).join(" "), position: "", email: mail, phone: "", billing: false });
    setPerCos([]);
  };
  const clearCo = () => { setCompany(null); setNewCo(null); setCoPeople([]); };
  const clearPer = () => { setPerson(null); setNewPer(null); setPerCos([]); };
  const alreadyClient = company ? clientOf.has(company.id) : false;
  const personName = person ? person.name : newPer ? `${newPer.first_name} ${newPer.last_name}`.trim() : "";
  const coName = company ? company.name : newCo ? newCo.name.trim() : "";
  /** A new client is named after its company; a client that is only a person, after the person. */
  useEffect(() => { if (isNew) setName(coName || personName); }, [isNew, coName, personName]);
  /** The person as the client's main contact (#1 in its contacts). */
  const mainContact: Contact | null = person ?? (newPer && personName ? { id: "main", name: personName, position: newPer.position, email: newPer.email, phone: newPer.phone, billing: newPer.billing } : null);
  const sameAs = (a: Contact, b: Contact) => (!!a.email && a.email.toLowerCase() === b.email.toLowerCase()) || a.name === b.name || a.id === b.id;

  /** The roles sold, each with its days, rate and discount (old projects are read through the legacy columns). */
  const [lines, setLines] = useState<RoleLine[]>(() => (project ? resolvedLinesOf(project, legacyRoleMap(roles)) : []));
  /** Only a discount on the whole project stays at project level; per-day discounts are per role. */
  const [discountMode, setDiscountMode] = useState<"none" | "total">(project?.discountMode === "total" ? "total" : "none");
  const [discountValue, setDiscountValue] = useState(project?.discountMode === "total" ? project.discountValue : 0);
  const [taxed, setTaxed] = useState(project?.taxed ?? false);
  const [taxRate, setTaxRate] = useState(project?.taxRate ?? 0);
  const [paymentDays, setPaymentDays] = useState(project?.paymentDays ?? 0);
  const [phases, setPhases] = useState<Phase[]>(project?.phases ?? []);
  const [team, setTeam] = useState<TeamMember[]>(project?.team ?? []);
  const [editMember, setEditMember] = useState<string | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  /** Laid-off people (Settings → Organization) aren't offered for a team. */
  const inactive = useInactiveIds();

  /* ---- products ---- */
  const [catalog, setCatalog] = useState<CatalogProduct[] | null>(null);
  const [plines, setPlines] = useState<PLine[]>([]);
  const [pSigned, setPSigned] = useState(todayISO());
  const [pStart, setPStart] = useState("");
  const [pTerm, setPTerm] = useState(1);
  const [pRenew, setPRenew] = useState(true);
  const [pRef, setPRef] = useState("");
  const [pBill, setPBill] = useState("");
  useEffect(() => {
    if (!isProduct || catalog) return;
    loadProducts().then((xs) => setCatalog(xs.filter((x) => x.active !== false))).catch(() => setCatalog([]));
  }, [isProduct, catalog]);
  const prodOf = (id: string) => catalog?.find((x) => x.id === id) ?? null;
  const periodOf = (p: CatalogProduct | null) => PERIOD[p?.billing_period ?? "monthly"] ?? "month";
  const addPLine = (productId = "") => {
    const pr = prodOf(productId), t = pr?.tiers?.[0];
    setPlines((ls) => [...ls, { key: uid(), productId, tier: t?.id ?? t?.name ?? "", price: t?.price ?? 0, qty: 1, disc: 0, fee: 0 }]);
  };
  const setPLine = (key: string, patch: Partial<PLine>) => setPlines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pickPProduct = (key: string, id: string) => {
    const pr = prodOf(id), t = pr?.tiers?.[0];
    setPLine(key, { productId: id, tier: t?.id ?? t?.name ?? "", price: t?.price ?? 0 });
  };
  const pickPTier = (key: string, productId: string, k: string) => {
    const t = prodOf(productId)?.tiers.find((x) => (x.id ?? x.name) === k);
    setPLine(key, { tier: k, ...(t ? { price: t.price } : {}) });
  };
  const pUnit = (l: PLine) => l.price * (l.qty || 1) * (1 - Math.min(100, Math.max(0, l.disc)) / 100);
  const pRows = plines.filter((l) => l.productId).map((l) => {
    const pr = prodOf(l.productId);
    const recurring = pr?.billing === "recurring";
    const per = periodOf(pr);
    return { l, pr, recurring, per, unit: pUnit(l), year: recurring ? pUnit(l) * PER_YEAR[per] : 0 };
  });
  const anyRecurring = pRows.some((r) => r.recurring);
  const pMonthly = pRows.reduce((s, r) => s + r.year / 12, 0);
  const pOneOff = pRows.reduce((s, r) => s + (r.recurring ? 0 : r.unit) + (r.l.fee || 0), 0);
  const pFirstYear = pRows.reduce((s, r) => s + r.year, 0) + pOneOff;
  const pListYear = pRows.reduce((s, r) => s + r.l.price * (r.l.qty || 1) * (r.recurring ? PER_YEAR[r.per] : 1), 0) + pRows.reduce((s, r) => s + (r.l.fee || 0), 0);
  const pSaved = Math.max(0, pListYear - pFirstYear);

  useEffect(() => {
    supabase.functions.invoke("manage-users", { body: { action: "list" } }).then(({ data }) => {
      type U = { id: string; first_name?: string | null; last_name?: string | null; username?: string | null; email?: string | null };
      setPeople(((data?.users ?? []) as U[]).map((u) => ({
        id: u.id,
        name: [u.first_name, u.last_name].filter(Boolean).join(" ") || u.username || u.email || "—",
      })));
    });
  }, []);

  const setAddrField = (f: keyof typeof emptyAddr, v: string) => setAddr((a) => ({ ...a, [f]: v }));

  type AcItem = { display_name: string; address?: Record<string, string> };
  const photonToItems = (d: any): AcItem[] => {
    const feats = Array.isArray(d?.features) ? d.features : [];
    return feats.map((f: any) => {
      const p = f?.properties ?? {};
      const line = [p.name, p.housenumber, p.street, p.postcode, p.city, p.state, p.country].filter(Boolean);
      return {
        display_name: Array.from(new Set(line)).join(", ") || p.name || "Unknown place",
        address: {
          road: p.street ?? (p.osm_key === "highway" ? p.name : "") ?? "",
          house_number: p.housenumber ?? "",
          postcode: p.postcode ?? "",
          city: p.city ?? p.town ?? p.village ?? p.municipality ?? "",
          country: p.country ?? "",
        },
      };
    });
  };

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".pf-ac")) { setStreetOpen(false); setNumOpen(false); }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    if (skipStreet.current) { skipStreet.current = false; return; }
    if (project && addr.street === project.address?.street) return;
    const t = setTimeout(async () => {
      if (addr.street.trim().length < 3) { setStreetSug([]); return; }
      try {
        const r = await fetch(`https://photon.komoot.io/api/?limit=6&lang=default&q=${encodeURIComponent(addr.street)}`);
        const d = await r.json();
        const items = photonToItems(d); setStreetSug(items); setStreetOpen(items.length > 0);
      } catch { setStreetSug([]); }
    }, 250);
    return () => clearTimeout(t);
  }, [addr.street, project]);

  const pickStreet = (item: AcItem) => {
    const a = item.address ?? {};
    skipStreet.current = true;
    skipNumber.current = true;
    setAddr({
      street: a.road ?? a.pedestrian ?? a.neighbourhood ?? item.display_name,
      number: a.house_number ?? "",
      details: "",
      postalCode: a.postcode ?? "",
      city: a.city ?? a.town ?? a.village ?? a.municipality ?? "",
      country: a.country ?? "",
    });
    setStreetSug([]);
    setNumSug([]);
  };

  useEffect(() => {
    if (skipNumber.current) { skipNumber.current = false; return; }
    if (project && addr.number === project.address?.number) return;
    const t = setTimeout(async () => {
      if (!addr.street.trim() || addr.number.trim().length < 1) { setNumSug([]); return; }
      try {
        const r = await fetch(`https://photon.komoot.io/api/?limit=6&lang=default&q=${encodeURIComponent(`${addr.street} ${addr.number}`)}`);
        const d = await r.json();
        const items = photonToItems(d).filter((x) => x.address?.house_number); setNumSug(items); setNumOpen(items.length > 0);
      } catch { setNumSug([]); }
    }, 250);
    return () => clearTimeout(t);
  }, [addr.number, addr.street, project]);

  const pickNumber = (item: AcItem) => {
    const a = item.address ?? {};
    setAddr((prev) => ({
      ...prev,
      number: a.house_number ?? prev.number,
      postalCode: a.postcode ?? prev.postalCode,
      city: a.city ?? a.town ?? a.village ?? a.municipality ?? prev.city,
      country: a.country ?? prev.country,
    }));
    setNumSug([]);
  };

  // Contacts
  const addContact = () => {
    const id = uid();
    setContacts((c) => [...c, { id, name: "", position: "", email: "", phone: "", billing: false }]);
    setEditContact(id);
  };
  const setContactField = (id: string, f: keyof Contact, v: string | boolean) =>
    setContacts((c) => c.map((x) => (x.id === id ? ({ ...x, [f]: v } as Contact) : x)));
  const removeContact = (id: string) => setContacts((c) => c.filter((x) => x.id !== id));
  const onDrop = (i: number) => {
    setOverIndex(null);
    if (dragIndex === null || dragIndex === i) return setDragIndex(null);
    setContacts((cs) => {
      const arr = [...cs];
      const [moved] = arr.splice(dragIndex, 1);
      arr.splice(i, 0, moved);
      return arr;
    });
    setDragIndex(null);
  };

  // Phases + tasks
  const addPhase = () => setPhases((p) => [...p, { id: uid(), name: "", days: 0, tasks: [] }]);
  const setPhase = (id: string, f: "name" | "days", v: string | number) =>
    setPhases((p) => p.map((x) => (x.id === id ? { ...x, [f]: v } : x)));
  const removePhase = (id: string) => setPhases((p) => p.filter((x) => x.id !== id));
  const addTask = (phId: string) =>
    setPhases((p) => p.map((x) => x.id !== phId ? x : { ...x, tasks: [...(x.tasks ?? []), { id: uid(), name: "" }] }));
  const setTask = (phId: string, tId: string, nm: string) =>
    setPhases((p) => p.map((x) => x.id !== phId ? x : { ...x, tasks: x.tasks.map((t) => (t.id === tId ? { ...t, name: nm } : t)) }));
  const removeTask = (phId: string, tId: string) =>
    setPhases((p) => p.map((x) => x.id !== phId ? x : { ...x, tasks: x.tasks.filter((t) => t.id !== tId) }));
  const applyBlueprint = (bpId: string) => {
    const bp = blueprints.find((b) => b.id === bpId);
    if (!bp) return;
    const total = lines.reduce((s, l) => s + l.days, 0);
    setPhases(bp.phases.map((ph) => ({
      id: uid(), name: ph.name,
      days: Math.round(((Number(ph.percent) || 0) / 100) * total),
      tasks: (ph.tasks ?? []).map((t) => ({ id: uid(), name: t.name })),
    })));
  };

  // Team
  const addMember = () => {
    const id = uid();
    setTeam((t) => [...t, { id, name: "", role: "", userId: "" }]);
    setEditMember(id);
  };
  const setMemberRole = (id: string, roleId: string) =>
    setTeam((t) => t.map((x) => (x.id === id ? { ...x, role: roleId, userId: "", name: "" } : x)));
  const setMemberUser = (id: string, userId: string) => {
    setTeam((t) => t.map((x) => (x.id === id ? { ...x, userId, name: people.find((p) => p.id === userId)?.name ?? "" } : x)));
    setEditMember(null);
  };
  const removeMember = (id: string) => setTeam((t) => t.filter((x) => x.id !== id));

  const maxDays = lines.reduce((s, l) => s + l.days, 0);
  const countedDays = lines.filter((l) => roleCounts(l.roleId, roles)).reduce((s, l) => s + l.days, 0);
  const phaseTotal = phases.reduce((s, p) => s + (Number(p.days) || 0), 0);
  const remaining = maxDays - phaseTotal;
  const grossValue = lines.reduce((s, l) => s + l.days * lineRate(l), 0);
  const value = discountMode === "total" ? Math.max(0, grossValue - discountValue) : grossValue;
  const listValue = lines.reduce((s, l) => s + l.days * l.rate, 0);
  const savings = listValue - value;
  const effRate = maxDays > 0 ? value / maxDays : 0;
  const listRate = maxDays > 0 ? listValue / maxDays : 0;
  const tax = taxed ? value * (taxRate / 100) : 0;
  const canSave = name.trim().length > 0 && (!isProduct || pRows.length > 0);
  const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? "";
  const editingProject = !!project?.projectTypeId || !!project?.kickoffDate;
  const svc = projectTypes.find((t) => t.id === projectTypeId);
  const service = svc?.name ?? "";
  const unit = "day" as const;
  const svcRate = (roleId: string) => svc?.roles?.find((r) => r.roleId === roleId)?.price;
  /** Picking a service on a project with no roles yet brings in the service's roles at their list price. */
  const pickService = (id: string) => {
    setProjectTypeId(id);
    const s = projectTypes.find((t) => t.id === id);
    if (!lines.length && s?.roles?.length) {
      const ordered = [...s.roles].sort((a, b) => Number(b.isMain) - Number(a.isMain));
      setLines(ordered.filter((r) => roles.some((x) => x.id === r.roleId))
        .map((r) => ({ roleId: r.roleId, days: 0, rate: r.price, discountMode: "none" as const, discountValue: 0 })));
    }
  };

  /** Adds a person of the picked company as a contact of this client. */
  const addFromCompany = (p: Contact) => {
    const id = uid();
    setContacts((cs) => (cs.some((c) => (p.email && c.email.toLowerCase() === p.email.toLowerCase()) || c.name === p.name) ? cs : [...cs, { ...p, id }]));
    // the company's billing person is the products' billing contact unless one is chosen
    if (p.billing) setPBill((v) => v || id);
  };
  /** Who can receive the invoices of the products: the main contact and the others. */
  const billPeople = mainContact ? [mainContact, ...contacts.filter((c) => !sameAs(c, mainContact))] : contacts;
  const coPending = coPeople.filter((p) => !contacts.some((c) => sameAs(c, p)) && !(mainContact && sameAs(mainContact, p)));

  // everything the form edits, to know when there are unsaved changes
  const snapshot = JSON.stringify([name, legalName, vatNumber, projectTypeId, kickoffDate, signingDate, addr, contacts, lines,
    discountMode, discountValue, taxed, taxRate, paymentDays, phases, team, kind, company?.id, newCo, person?.id, newPer, plines, pSigned, pStart, pTerm, pRenew, pRef, pBill]);
  const initial = useRef(snapshot);
  const dirty = snapshot !== initial.current;

  const closingRef = useRef(false);
  const [askDiscard, setAskDiscard] = useState(false);
  const askRef = useRef(false);
  askRef.current = askDiscard;
  const requestClose = (force = false) => {
    if (closingRef.current) return;
    if (dirty && !force) { setAskDiscard(true); return; }
    setAskDiscard(false);
    closingRef.current = true;
    setClosing(true);
    window.setTimeout(onClose, reduceMotion() ? 0 : 260);
  };
  const closeRef = useRef(requestClose);
  useEffect(() => { closeRef.current = requestClose; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // a date or select popover handles its own Escape
      if (document.querySelector(".sel-layer, .dp-layer, .tp-layer")) return;
      if (askRef.current) { setAskDiscard(false); return; }
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const [saving, setSaving] = useState(false);
  const submit = () => {
    if (!canSave || saving) return;
    const clientId = client?.id ?? uid();
    const who: ClientWho | null = isNew ? {
      companyId: company?.id ?? null,
      newCompany: !company && newCo?.name.trim() ? newCo : null,
      person: person ? { id: person.id, first_name: "", last_name: "", email: person.email, phone: person.phone, position: person.position, billing: person.billing }
        : newPer && personName ? { id: null, ...newPer } : null,
    } : null;
    // the person is the main contact: #1 of the contacts
    const main = mainContact ? { ...mainContact, id: mainContact.id === "main" ? uid() : mainContact.id } : null;
    const allContacts = main ? [main, ...contacts.filter((c) => !sameAs(c, main))] : contacts;
    if (isProduct && onSaveProducts) {
      const bill = (pBill ? billPeople.find((c) => c.id === pBill) : null) ?? main;
      setSaving(true);
      onSaveProducts({ id: clientId, name: name.trim() }, {
        who, legalName, vatNumber, address: addr, contacts: allContacts,
        lines: pRows.map((r) => ({
          productId: r.l.productId, price: r.l.price, quantity: r.l.qty || 1, recurring: r.recurring, period: r.recurring ? r.per : null,
          termYears: r.recurring ? pTerm || null : null,
          discountMode: r.l.disc ? "percent" : null, discountValue: r.l.disc || null,
          signingDate: pSigned, startDate: pStart || pSigned, oneTimeFee: r.l.fee || 0,
          autoRenew: r.recurring && pRenew, renewYears: r.recurring && pRenew ? pTerm || 1 : null,
          paymentTermsDays: paymentDays || null, contractRef: pRef.trim(),
          billingContactName: bill?.name || null, billingContactEmail: bill?.email || null,
          contractTrackingId: null,
        })),
      });
      window.setTimeout(() => setSaving(false), 2500);
      return;
    }
    onSave(
      { id: clientId, name: name.trim() },
      {
        id: project?.id ?? uid(),
        clientId,
        legalName,
        vatNumber,
        address: addr,
        contacts: allContacts,
        projectTypeId,
        kickoffDate,
        signingDate,
        roleLines: lines.filter((l) => l.roleId),
        ...(() => {
          const c = legacyColumnsOf(lines, roles);
          return {
            consultorDays: c.consultor_days, connectorDays: c.connector_days, pricePerDay: c.price_per_day,
            supervisionDays: 0, supervisionPrice: 0, supervisionDiscountMode: "none" as const, supervisionDiscountValue: 0,
          };
        })(),
        taxed, taxRate: taxed ? taxRate : 0, paymentDays,
        discountMode, discountValue: discountMode === "none" ? 0 : discountValue,
        phases, team,
        status: project?.status ?? "open",
        endDate: project?.endDate ?? "",
      },
      who,
    );
  };

  /* ---- tabs + sliding ink ---- */
  const TABS: { v: Tab; label: string; n?: number; warn?: boolean }[] = [
    { v: "company", label: "Client", warn: !name.trim() },
    { v: "sale", label: isProduct ? "Products" : "Service", n: isProduct ? pRows.length || undefined : undefined, warn: isProduct && !pRows.length },
    { v: "contacts", label: "Contacts", n: contacts.length },
    ...(!isProduct ? [{ v: "plan" as const, label: "Plan & team", n: phases.length || undefined, warn: remaining < 0 }] : []),
  ];
  const tabAt = TABS.findIndex((t) => t.v === tab);
  useEffect(() => { if (tabAt < 0) setTab("contacts"); }, [tabAt]);
  const tabsRef = useRef<HTMLElement>(null);
  const [ink, setInk] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const nav = tabsRef.current;
    if (!nav) return;
    const place = () => {
      const b = nav.querySelector<HTMLElement>(`[data-tab="${tab}"]`);
      if (b) setInk({ x: b.offsetLeft, w: b.offsetWidth });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [tab, kind]);

  const blueprintOptions = useMemo(() => blueprints.filter((b) => {
    // A service points at its blueprint from the catalogue.
    const svc = projectTypes.find((s) => s.id === projectTypeId);
    if (svc?.blueprintId) return b.id === svc.blueprintId;
    return !projectTypeId || b.projectTypeId === projectTypeId;
  }).map((b) => ({ value: b.id, label: b.name || "Untitled blueprint" })), [blueprints, projectTypes, projectTypeId]);

  const planPct = maxDays > 0 ? Math.min(100, (phaseTotal / maxDays) * 100) : 0;
  const title = client ? name || "Client" : name || "New client";
  const eyebrow = client ? (editingProject ? "Edit project" : isProduct ? "New products" : "New project") : "New client";
  const saveLabel = editingProject ? "Save changes"
    : isProduct ? (client || alreadyClient ? "Add products" : "Create client")
    : client ? "Create project" : alreadyClient ? "Add project" : "Create client";
  const why = !name.trim() ? (isNew ? "Pick or create the company or the person first" : "Give the client a name first") : isProduct && !pRows.length ? "Add at least one product" : saveLabel;
  const prodNames = pRows.map((r) => r.pr?.name).filter(Boolean) as string[];

  const kpis = isProduct ? [
    { k: "Products", v: pRows.length, small: prodNames.length ? prodNames[0] + (prodNames.length > 1 ? ` +${prodNames.length - 1}` : "") : "none yet" },
    { k: "Monthly", v: pMonthly, unit: "€", small: anyRecurring ? `${eur(pMonthly * 12)} a year` : "nothing recurring" },
    { k: "One-off", v: pOneOff, unit: "€", small: "products + set-up" },
    { k: "First year", v: pFirstYear, unit: "€", small: pSaved > 0 ? `−${eur(pSaved)} discount` : "before tax", value: true },
  ] : null;

  const kindPicker = (compact = false) => canPickKind && (
    <div className={`ncf-kind ${compact ? "is-compact" : ""}`} role="radiogroup" aria-label="What they bought">
      {([
        { v: "service" as const, icon: "briefcase", t: "A service", d: "A project — roles, days, phases and a team" },
        { v: "product" as const, icon: "box", t: "A product", d: "From your catalog — one-off or recurring" },
      ]).map((o, i) => (
        <button key={o.v} type="button" role="radio" aria-checked={kind === o.v} className={kind === o.v ? "is-on" : ""} style={vars({ "--i": i })} onClick={() => setKind(o.v)}>
          <span className="ncf-kind-ic"><Ico n={o.icon} s={18} /></span>
          <span className="ncf-kind-t"><b>{o.t}</b><small>{o.d}</small></span>
          <span className="ncf-kind-dot" aria-hidden="true"><Ico n="check" s={12} /></span>
        </button>
      ))}
    </div>
  );

  /* ---------------- the steps ---------------- */
  /** A list of picks (companies or people) with the keyboard highlight, and a last row to make a new one. */
  const pickList = (rows: { key: string; title: string; sub: string; tag?: string; isClient?: boolean; onPick: () => void }[], hi: number, setHi: (n: number) => void, make: { label: string; sub: string; onMake: () => void } | null, cap: string, empty?: string) => (
    <>
      <span className="ncf-cap">{cap}</span>
      <ul className="ncf-hits" role="listbox">
        {rows.map((r, i) => (
          <li key={r.key} style={vars({ "--i": i })}>
            <button type="button" role="option" aria-selected={hi === i} className={hi === i ? "is-hi" : ""} onMouseEnter={() => setHi(i)} onClick={r.onPick}>
              <span className="ncf-av" style={vars({ "--h": hue(r.title) })}>{initials(r.title)}</span>
              <span className="ncf-hit-t"><b>{r.title}</b><small>{r.sub || "No details yet"}</small></span>
              {r.isClient ? <em className="ncf-tag is-client">Client</em> : r.tag ? <em className="ncf-tag">{r.tag}</em> : null}
              <span className="ncf-go" aria-hidden="true"><Ico n="plus" s={14} /></span>
            </button>
          </li>
        ))}
        {!rows.length && empty && <li className="ncf-none">{empty}</li>}
        {make && (
          <li style={vars({ "--i": rows.length })}>
            <button type="button" className={`ncf-new ${hi === rows.length ? "is-hi" : ""}`} onMouseEnter={() => setHi(rows.length)} onClick={make.onMake}>
              <span className="ncf-av is-new"><Ico n="plus" s={16} /></span>
              <span className="ncf-hit-t"><b>{make.label}</b><small>{make.sub}</small></span>
            </button>
          </li>
        )}
      </ul>
    </>
  );
  const keys = (n: number, hi: number, setHi: (f: (h: number) => number) => void, pick: (i: number) => void) => (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(n - 1, h + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); pick(hi); }
  };

  const coRows = (coHits ?? []).map((h) => ({
    key: h.id, title: h.name,
    sub: [h.legal_name && h.legal_name !== h.name ? h.legal_name : "", h.vat_number, [h.city, h.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ") || h.website || "",
    tag: (h.relationship ?? [])[0], isClient: clientOf.has(h.id), onPick: () => void pickCompany(h),
  }));
  const coMake = { label: coQ.trim() ? `New company “${coQ.trim()}”` : "New company", sub: "Created in Companies when you save", onMake: startNewCo };
  const ctList = !qWords(ctQ) && coPeople.length ? coPeople : ctHits ?? [];
  const ctRows = ctList.map((p) => ({ key: p.id, title: p.name, sub: [p.position, p.email].filter(Boolean).join(" · "), tag: p.billing ? "Billing" : undefined, onPick: () => void pickPerson(p) }));
  const ctMake = { label: ctQ.trim() ? `New person “${ctQ.trim()}”` : "New person", sub: "Created in Contacts when you save", onMake: startNewPer };

  const companyPanel = (
    <Card icon="building" tone="green" title="Company" i={0} className={`ncf-panel ${company || newCo ? "is-set" : ""}`}
      sub={company ? (alreadyClient ? "Already a client — this sale is added to it" : "From your companies") : newCo ? "A new company — it's added to Companies too" : personName ? "Optional — leave it empty for a client that is a person" : "Pick one of your companies, or make a new one"}
      actions={company || newCo ? <button type="button" className="pf-btn is-ghost" onClick={clearCo}>{company ? "Change" : "Cancel"}</button> : undefined}>
      {coOpen && (
        <div className="ncf-find">
          {perCos.length > 0 && (
            <div className="ncf-sug">
              <span className="ncf-cap">{`${personName} works at`}</span>
              <div className="ncf-sug-row">
                {perCos.map((c) => <button key={c.id} type="button" className="ncf-chip" onClick={() => void pickCompany(c)}><Ico n="building" s={13} />{c.name}</button>)}
              </div>
            </div>
          )}
          <div className="ncf-q">
            <Ico n="search" s={17} />
            <input className="pf-input" value={coQ} placeholder="Search by name, legal name, VAT or website…" onChange={(e) => setCoQ(e.target.value)}
              onKeyDown={keys(coRows.length + 1, coHi, setCoHi, (i) => (coRows[i] ? coRows[i].onPick() : startNewCo()))} />
            {coBusy && <span className="ncf-spin" aria-hidden="true" />}
          </div>
          {pickList(coRows, coHi, setCoHi, coMake, qWords(coQ) ? "Matches" : "Recently added", qWords(coQ) ? `No company called “${coQ.trim()}” yet.` : undefined)}
        </div>
      )}
      {company && (
        <div className="ncf-picked">
          <div className="ncf-pick-h">
            <span className="ncf-av is-lg" style={vars({ "--h": hue(company.name) })}>{initials(company.name)}</span>
            <div className="ncf-hit-t">
              <b>{company.name}</b>
              <small>{[company.website, [company.city, company.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ") || "In your companies"}</small>
            </div>
            {alreadyClient && <em className="ncf-tag is-client">Client</em>}
          </div>
          <dl className="ncf-facts">
            <div><dt>Legal name</dt><dd>{company.legal_name || "—"}</dd></div>
            <div><dt>VAT number</dt><dd>{company.vat_number || "—"}</dd></div>
            <div><dt>People</dt><dd>{coPeople.length || "—"}</dd></div>
          </dl>
          <p className={`ncf-note ${alreadyClient ? "is-client" : ""}`}>
            <Ico n={alreadyClient ? "check" : "link"} s={14} />
            {alreadyClient ? "Already a client — this sale is added to it, no duplicate." : "Linked to this company: it becomes a client, with its contacts and history."}
          </p>
          {coPeople.length > 0 && (
            <div className="ncf-more">
              <span className="ncf-cap">{`People at ${company.name}`}</span>
              <ul className="ncf-hits">
                {coPeople.map((p, i) => {
                  const isMain = !!mainContact && sameAs(mainContact, p);
                  const added = contacts.some((c) => sameAs(c, p));
                  const act = isMain ? "Main contact" : added ? "Added" : mainContact ? "Add as contact" : "Make main contact";
                  return (
                    <li key={p.id} style={vars({ "--i": i })}>
                      <button type="button" className={isMain || added ? "is-done" : ""} disabled={isMain}
                        onClick={() => { if (isMain) return; if (added) setContacts((cs) => cs.filter((c) => !sameAs(c, p))); else if (!mainContact) void pickPerson(p); else addFromCompany(p); }}>
                        <span className="ncf-av is-round" style={vars({ "--h": hue(p.name) })}>{initials(p.name)}</span>
                        <span className="ncf-hit-t"><b>{p.name}</b><small>{[p.position, p.email].filter(Boolean).join(" · ") || "No details yet"}</small></span>
                        <em className={`ncf-tag ${isMain || added ? "is-client" : ""}`}>{act}</em>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
      {newCo && (
        <div className="ncf-make">
          <div className="pf-fields">
            <Field label="Company name" wide><input className="pf-input is-big" autoFocus value={newCo.name} onChange={(e) => setNewCo({ ...newCo, name: e.target.value })} placeholder="e.g. Grupo Lácteo" /></Field>
            <Field label="Website"><input className="pf-input" value={newCo.website} onChange={(e) => setNewCo({ ...newCo, website: e.target.value })} placeholder="company.com" /></Field>
            <Field label="Phone"><input className="pf-input" value={newCo.phone} onChange={(e) => setNewCo({ ...newCo, phone: e.target.value })} /></Field>
            <Field label="E-mail" wide><input className="pf-input" value={newCo.email} onChange={(e) => setNewCo({ ...newCo, email: e.target.value })} placeholder="info@company.com" /></Field>
          </div>
          <p className="ncf-note"><Ico n="building" s={14} />Created in Companies when you save, with the billing details below.</p>
        </div>
      )}
    </Card>
  );

  const personPanel = (
    <Card icon="users" tone="violet" title="Person" i={1} className={`ncf-panel ${person || newPer ? "is-set" : ""}`}
      sub={person ? "From your contacts — the client's main contact" : newPer ? "A new person — added to Contacts too" : coName ? "Optional — the main contact at the company" : "Pick one of your contacts, or make a new one"}
      actions={person || newPer ? <button type="button" className="pf-btn is-ghost" onClick={clearPer}>{person ? "Change" : "Cancel"}</button> : undefined}>
      {ctOpen && (
        <div className="ncf-find">
          <div className="ncf-q">
            <Ico n="search" s={17} />
            <input className="pf-input" value={ctQ} placeholder="Search by name or e-mail…" onChange={(e) => setCtQ(e.target.value)}
              onKeyDown={keys(ctRows.length + 1, ctHi, setCtHi, (i) => (ctRows[i] ? ctRows[i].onPick() : startNewPer()))} />
            {ctBusy && !coPeople.length && <span className="ncf-spin" aria-hidden="true" />}
          </div>
          {pickList(ctRows, ctHi, setCtHi, ctMake, !qWords(ctQ) && coPeople.length ? `People at ${coName}` : qWords(ctQ) ? "Matches" : "Recently added", qWords(ctQ) ? `Nobody called “${ctQ.trim()}” yet.` : undefined)}
        </div>
      )}
      {person && (
        <div className="ncf-picked">
          <div className="ncf-pick-h is-person">
            <span className="ncf-av is-lg is-round" style={vars({ "--h": hue(person.name) })}>{initials(person.name)}</span>
            <div className="ncf-hit-t">
              <b>{person.name}</b>
              <small>{person.position || "Contact"}</small>
            </div>
            {person.billing && <em className="ncf-tag">Billing</em>}
          </div>
          <dl className="ncf-facts">
            <div><dt>E-mail</dt><dd>{person.email || "—"}</dd></div>
            <div><dt>Phone</dt><dd>{person.phone || "—"}</dd></div>
            <div><dt>Works at</dt><dd>{perCos.map((c) => c.name).join(", ") || "—"}</dd></div>
          </dl>
          <p className="ncf-note is-client"><Ico n="check" s={14} />{coName ? `The main contact of ${coName}.` : "A client that is a person: no company is needed."}</p>
          <div className="ncf-more">
            <span className="ncf-cap">Other contacts of this client</span>
            {contacts.length ? (
              <ul className="ncf-hits">
                {contacts.map((c, i) => (
                  <li key={c.id} style={vars({ "--i": i })}>
                    <div className="ncf-row">
                      <span className="ncf-av is-round" style={vars({ "--h": hue(c.name || "?") })}>{initials(c.name || "?")}</span>
                      <span className="ncf-hit-t"><b>{c.name || "Unnamed"}</b><small>{[c.position, c.email].filter(Boolean).join(" · ") || "No details yet"}</small></span>
                      <button type="button" className="ncf-row-x" onClick={() => setContacts((cs) => cs.filter((x) => x.id !== c.id))} aria-label={`Remove ${c.name}`}><Ico n="x" s={13} /></button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ncf-more-empty">{coPeople.length > 1 ? "Add more from the company's people, or in step 3." : "Add more people in step 3."}</p>
            )}
            <button type="button" className="pf-btn is-ghost ncf-more-btn" onClick={() => setTab("contacts")}><Ico n="users" s={14} />Contacts</button>
          </div>
        </div>
      )}
      {newPer && (
        <div className="ncf-make">
          <div className="pf-fields">
            <Field label="First name"><input className="pf-input is-big" autoFocus value={newPer.first_name} onChange={(e) => setNewPer({ ...newPer, first_name: e.target.value })} /></Field>
            <Field label="Last name"><input className="pf-input is-big" value={newPer.last_name} onChange={(e) => setNewPer({ ...newPer, last_name: e.target.value })} /></Field>
            <Field label="Position" wide><input className="pf-input" value={newPer.position} onChange={(e) => setNewPer({ ...newPer, position: e.target.value })} placeholder="e.g. CFO" /></Field>
            <Field label="E-mail"><input className="pf-input" value={newPer.email} onChange={(e) => setNewPer({ ...newPer, email: e.target.value })} placeholder="name@company.com" /></Field>
            <Field label="Phone"><input className="pf-input" value={newPer.phone} onChange={(e) => setNewPer({ ...newPer, phone: e.target.value })} /></Field>
          </div>
          <label className="pf-toggle ncf-renew"><Switch on={newPer.billing} onChange={(v) => setNewPer({ ...newPer, billing: v })} label="Billing contact" />Receives the invoices</label>
        </div>
      )}
    </Card>
  );

  const billingCard = (
    <Card icon="receipt" tone="blue" title="Billing details" className="ncf-billcard" sub={company ? "Taken from the company — change anything" : "Legal name, VAT and address for the invoices"} i={2}>
      <div className="pf-fields ncf-bill">
        <Field label="Legal name" wide><input className="pf-input" value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="Registered legal name" /></Field>
        <Field label="VAT number"><input className="pf-input" value={vatNumber} onChange={(e) => setVatNumber(e.target.value)} placeholder="e.g. ESB12345678" /></Field>
        <Field label="Country"><CountryPicker value={addr.country} as="name" onChange={(v) => setAddrField("country", v)} /></Field>
        <Field label="Street" wide>
          <div className="pf-ac">
            <input className="pf-input" placeholder="Start typing a street or address…" value={addr.street}
              onChange={(e) => setAddrField("street", e.target.value)} onFocus={() => streetSug.length > 0 && setStreetOpen(true)} />
            {streetOpen && streetSug.length > 0 && (
              <div className="pf-ac-list">
                {streetSug.map((sg, idx) => (
                  <button type="button" key={idx} style={vars({ "--i": idx })} onMouseDown={(e) => e.preventDefault()} onClick={() => pickStreet(sg)}>
                    <Ico n="pin" s={13} />{sg.display_name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </Field>
        <Field label="Number">
          <div className="pf-ac">
            <input className="pf-input" value={addr.number} onChange={(e) => setAddrField("number", e.target.value)} onFocus={() => numSug.length > 0 && setNumOpen(true)} />
            {numOpen && numSug.length > 0 && !streetOpen && (
              <div className="pf-ac-list">
                {numSug.map((sg, idx) => (
                  <button type="button" key={idx} style={vars({ "--i": idx })} onMouseDown={(e) => e.preventDefault()} onClick={() => pickNumber(sg)}>
                    <b>{sg.address?.house_number}</b>{sg.display_name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </Field>
        <Field label="Details"><input className="pf-input" value={addr.details} onChange={(e) => setAddrField("details", e.target.value)} placeholder="Floor, door…" /></Field>
        <Field label="Postal code"><input className="pf-input" value={addr.postalCode} onChange={(e) => setAddrField("postalCode", e.target.value)} /></Field>
        <Field label="City"><input className="pf-input" value={addr.city} onChange={(e) => setAddrField("city", e.target.value)} /></Field>
      </div>
    </Card>
  );

  /** What's filled in and what's left, across the steps — on step 1, under the billing details (uses the height of tall screens) */
  type Check = { k: string; label: string; ok: boolean; tab: Tab; optional?: boolean };
  const checks: Check[] = [
    { k: "who", label: isNew ? "Company or person" : "Client", ok: !!name.trim(), tab: "company" },
    { k: "legal", label: "Legal name", ok: !!legalName.trim(), tab: "company" },
    { k: "vat", label: "VAT number", ok: !!vatNumber.trim(), tab: "company" },
    { k: "addr", label: "Address", ok: !!(addr.street.trim() && addr.city.trim()), tab: "company" },
    ...(isProduct ? [
      { k: "sale", label: "Products", ok: pRows.length > 0, tab: "sale" as Tab },
      { k: "signed", label: "Signing date", ok: !!pSigned, tab: "sale" as Tab },
      { k: "bill", label: "Billing contact", ok: !!(pBill || mainContact), tab: "sale" as Tab },
    ] : [
      { k: "sale", label: "Service", ok: !!projectTypeId, tab: "sale" as Tab },
      { k: "dates", label: "Signing and kick-off", ok: !!signingDate && !!kickoffDate, tab: "sale" as Tab },
      { k: "roles", label: "Roles and days", ok: lines.some((l) => l.roleId && l.days > 0), tab: "sale" as Tab },
    ]),
    { k: "contacts", label: "A contact", ok: !!mainContact || contacts.length > 0, tab: "contacts" },
    ...(!isProduct ? [
      { k: "plan", label: "Phases", ok: phases.length > 0, tab: "plan" as Tab, optional: true },
      { k: "team", label: "Team", ok: team.length > 0, tab: "plan" as Tab, optional: true },
    ] : []),
  ];
  const need = checks.filter((c) => !c.optional);
  const doneN = need.filter((c) => c.ok).length;
  const checkCard = (
    <Card icon="check" tone="green" title="Before you save" className="ncf-check" i={3}
      sub={doneN === need.length ? "Everything needed is filled in" : `${doneN} of ${need.length} filled in — click one to go there`}>
      <i className="ncf-check-bar" aria-hidden="true"><i style={{ width: `${need.length ? (doneN / need.length) * 100 : 0}%` }} /></i>
      <ul className="ncf-check-list">
        {checks.map((c, i) => (
          <li key={c.k} style={vars({ "--i": i })}>
            <button type="button" className={`${c.ok ? "is-ok" : ""} ${c.optional ? "is-opt" : ""}`} onClick={() => setTab(c.tab)}>
              <span className="ncf-check-dot" aria-hidden="true">{c.ok && <Ico n="check" s={11} />}</span>
              <span className="ncf-check-l">{c.label}</span>
              {c.optional && !c.ok && <em>optional</em>}
              <small>{TABS.find((t) => t.v === c.tab)?.label}</small>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );

  const companyStep = (
    <div className={`ncf-who ${isNew ? "is-new" : "is-known"}`}>
      {isNew ? (
        <>
          {companyPanel}
          {personPanel}
          <div className="ncf-col3">{billingCard}{checkCard}</div>
        </>
      ) : (
        <Card icon="building" tone="green" title="Client" sub="Who the engagement is for" i={0} className="ncf-panel is-set">
          <div className="ncf-picked">
            <div className="ncf-pick-h">
              <span className="ncf-av is-lg" style={vars({ "--h": hue(name) })}>{initials(name)}</span>
              <div className="ncf-hit-t"><b>{name}</b><small>Existing client</small></div>
            </div>
            {client && !project && <p className="ncf-note is-client"><Ico n="check" s={14} />{isProduct ? "These products are added to this client." : "This project is added to this client."}</p>}
          </div>
        </Card>
      )}
      {!isNew && <div className="ncf-col3">{billingCard}{checkCard}</div>}
    </div>
  );

  const serviceStep = (
    <div className="pf-grid is-pricing">
      <div className="pf-col">
        <Card icon="tag" tone="green" title="Service" sub="What was sold, when, and how it's paid" i={0}>
          <div className="pf-fields ncf-svc">
            <Field label="Service"><Select value={projectTypeId} onChange={pickService} options={projectTypes.map((t) => ({ value: t.id, label: t.name }))} placeholder="Select service" /></Field>
            <Field label="Signing"><DatePicker value={signingDate} onChange={setSigning} /></Field>
            <Field label="Kick-off"><DatePicker value={kickoffDate} onChange={setKickoff} /></Field>
            <Field label="Days to pay"><div className="pf-unit"><NumField min="0" value={paymentDays} onChange={setPaymentDays} /><i>days</i></div></Field>
            <div className="pf-field ncf-tax">
              <span>Tax</span>
              <div className="ncf-tax-row">
                <Switch on={taxed} onChange={setTaxed} label="Taxed" />
                <div className={`pf-unit ${taxed ? "" : "is-off"}`}><NumField min="0" max="100" value={taxRate} onChange={setTaxRate} disabled={!taxed} placeholder={taxed ? "Rate" : "None"} /><i>%</i></div>
              </div>
            </div>
          </div>
        </Card>
        <Card icon="briefcase" tone="green" title="Roles" sub="What was sold, role by role — each with its own rate and discount" i={1}>
          <RoleLinesEditor lines={lines} roles={roles} onChange={setLines} unit={unit} rateOf={svcRate} />
          <div className="pf-disc">
            <span className="pf-label">Discount on the whole project</span>
            <Chips value={discountMode} onChange={setDiscountMode} options={[{ v: "none", label: "None" }, { v: "total", label: "€ total" }]} />
            <div className={`pf-disc-val ${discountMode !== "none" ? "is-on" : ""}`}>
              <div className="pf-unit"><NumField min="0" value={discountValue} onChange={setDiscountValue} disabled={discountMode === "none"} /><i>€</i></div>
            </div>
          </div>
        </Card>
      </div>

      <aside className="pf-receipt" style={vars({ "--i": 3 })}>
        <header><Ico n="receipt" s={16} /><b>Quote</b><small>live</small></header>
        <dl>
          {lines.length === 0 && <div><dt>No roles yet</dt><dd>0 €</dd></div>}
          {lines.map((l, k) => (
            <div key={`${l.roleId}-${k}`}><dt>{roleNameOf(l.roleId, roles)} <small>{l.days}d × {eur(lineRate(l))}</small></dt><dd><Num v={l.days * lineRate(l)} suffix=" €" /></dd></div>
          ))}
          {discountMode === "total" && discountValue > 0 && <div className="is-disc"><dt>Discount on total</dt><dd>−{eur(Math.min(discountValue, grossValue))}</dd></div>}
          {savings > 0 && <div className="is-save"><dt>Discount given</dt><dd>{eur(savings)}</dd></div>}
          <div className="is-total"><dt>Total</dt><dd><Num v={value} suffix=" €" /></dd></div>
          {taxed && <div><dt>Tax <small>{taxRate}%</small></dt><dd><Num v={tax} suffix=" €" /></dd></div>}
          {taxed && <div className="is-grand"><dt>With tax</dt><dd><Num v={value + tax} suffix=" €" /></dd></div>}
        </dl>
        <p>{paymentDays ? `Paid ${paymentDays} days after each invoice.` : "No payment term set."}</p>
      </aside>
    </div>
  );

  const termLine = !anyRecurring ? "" : !pTerm ? "No fixed term." : pRenew ? `${pTerm}-year term, renews automatically.` : `${pTerm}-year term.`;
  const productStep = (
    <div className="pf-grid is-pricing">
      <div className="pf-col">
        <Card icon="box" tone="green" title="Products" sub="What they signed, from your catalog" i={0}
          actions={plines.length > 0 ? <button className="pf-btn is-ghost" onClick={() => addPLine()}><Ico n="plus" s={14} />Product</button> : undefined}>
          {catalog && !catalog.length ? (
            <p className="rle-empty"><Ico n="box" s={18} />No products in your catalog yet — add them in Settings › Catalog.</p>
          ) : plines.length === 0 ? (
            <button className="pf-empty" onClick={() => addPLine()}><Ico n="box" s={22} /><span>{catalog ? "Add the first product" : "Loading your catalog…"}</span></button>
          ) : (
            <ul className="ncf-plines">
              {plines.map((l, i) => {
                const pr = prodOf(l.productId);
                const rec = pr?.billing === "recurring", per = periodOf(pr);
                const used = new Set(plines.filter((x) => x.key !== l.key).map((x) => x.productId));
                return (
                  <li key={l.key} className="ncf-pline" style={vars({ "--i": i })}>
                    <div className="ncf-pline-h">
                      <span className={`ncf-pkind ${rec ? "is-rec" : ""}`} title={rec ? `Every ${per}` : "One-off"}><Ico n={rec ? "repeat" : "box"} s={14} /></span>
                      <div className="ncf-pline-pick">
                        <Select value={l.productId} onChange={(v) => v && pickPProduct(l.key, v)} placeholder={catalog ? "Pick a product…" : "Loading…"}
                          options={(catalog ?? []).filter((x) => x.id === l.productId || !used.has(x.id!)).map((x) => ({ value: x.id!, label: x.name, hint: x.billing === "recurring" ? `Every ${PERIOD[x.billing_period ?? "monthly"] ?? "month"}` : "One-off" }))} />
                      </div>
                      <b className="rle-amt">{eur(pUnit(l))}{rec && <em> / {per}</em>}</b>
                      <button type="button" className="pf-icon is-danger" onClick={() => setPlines((ls) => ls.filter((x) => x.key !== l.key))} aria-label="Remove product"><Ico n="trash" s={14} /></button>
                    </div>
                    {pr && (
                      <div className="ncf-pline-f">
                        {pr.tiers.length > 1 && (
                          <Field label="Tier"><Select value={l.tier} onChange={(k) => pickPTier(l.key, l.productId, k)} options={pr.tiers.map((t) => ({ value: t.id ?? t.name, label: t.name, hint: eur(t.price) }))} /></Field>
                        )}
                        <Field label={rec ? `Price / ${per}` : "Price"}><div className="pf-unit"><NumField min="0" value={l.price} onChange={(n) => setPLine(l.key, { price: n })} /><i>€</i></div></Field>
                        <Field label="Quantity"><NumField min="1" value={l.qty} onChange={(n) => setPLine(l.key, { qty: n })} /></Field>
                        <Field label="Discount"><div className="pf-unit"><NumField min="0" max="100" value={l.disc} onChange={(n) => setPLine(l.key, { disc: n })} /><i>%</i></div></Field>
                        <Field label="Set-up fee"><div className="pf-unit"><NumField min="0" value={l.fee} onChange={(n) => setPLine(l.key, { fee: n })} /><i>€</i></div></Field>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card icon="clock" tone="blue" title="Contract" sub={anyRecurring ? "When it starts, how long it runs, how it's paid" : "When it was signed and how it's paid"} i={1}>
          <div className="pf-fields is-3 ncf-contract">
            <Field label="Signed on"><DatePicker value={pSigned} onChange={(d) => setPSigned(d || "")} /></Field>
            <Field label="Starts on"><DatePicker value={pStart || pSigned} onChange={(d) => setPStart(d || "")} /></Field>
            <Field label="Days to pay"><div className="pf-unit"><NumField min="0" value={paymentDays} onChange={setPaymentDays} /><i>days</i></div></Field>
            {anyRecurring && <Field label="Term"><div className="pf-unit"><NumField min="0" value={pTerm} onChange={setPTerm} /><i>years</i></div></Field>}
            <Field label="Contract ref."><input className="pf-input" value={pRef} onChange={(e) => setPRef(e.target.value)} placeholder="e.g. CT-2026-031" /></Field>
            <Field label="Billing contact">
              <Select value={pBill || (mainContact?.id ?? "")} onChange={setPBill} placeholder={billPeople.length ? "—" : "Add contacts first"} disabled={!billPeople.length}
                options={billPeople.some((c) => c.name) ? [{ value: "", label: "—" }, ...billPeople.filter((c) => c.name).map((c) => ({ value: c.id, label: c.name, hint: c.email }))] : []} />
            </Field>
          </div>
          {anyRecurring && <label className="pf-toggle ncf-renew"><Switch on={pRenew} onChange={setPRenew} label="Renews automatically" />Renews automatically at the end of the term</label>}
        </Card>
      </div>

      <aside className="pf-receipt" style={vars({ "--i": 3 })}>
        <header><Ico n="receipt" s={16} /><b>Contract</b><small>live</small></header>
        <dl>
          {pRows.length === 0 && <div><dt>No products yet</dt><dd>0 €</dd></div>}
          {pRows.map((r) => (
            <div key={r.l.key}>
              <dt>{r.pr?.name ?? "Product"} <small>{r.l.qty || 1} × {eur(r.l.price)}{r.l.disc ? ` −${r.l.disc}%` : ""}{r.recurring ? ` / ${r.per}` : ""}</small></dt>
              <dd><Num v={r.unit} suffix={r.recurring ? ` € / ${r.per}` : " €"} /></dd>
            </div>
          ))}
          {pRows.some((r) => r.l.fee) && <div><dt>Set-up fees</dt><dd>{eur(pRows.reduce((s, r) => s + (r.l.fee || 0), 0))}</dd></div>}
          {pSaved > 0 && <div className="is-save"><dt>Discount given <small>first year</small></dt><dd>{eur(pSaved)}</dd></div>}
          {anyRecurring && <div className="is-total"><dt>Recurring</dt><dd><Num v={pMonthly} suffix=" € / month" /></dd></div>}
          <div className={anyRecurring ? "is-grand" : "is-total"}><dt>First year</dt><dd><Num v={pFirstYear} suffix=" €" /></dd></div>
        </dl>
        <p>{termLine && <span>{termLine}</span>}{termLine && " "}{paymentDays ? `Paid ${paymentDays} days after each invoice.` : "No payment term set."}</p>
      </aside>
    </div>
  );


  return (
    <div className={`pf-backdrop ncf-bd ${closing ? "is-closing" : ""}`} onMouseDown={() => requestClose()}>
      <div className="pf ncf" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={eyebrow}>
        {/* ---------- header ---------- */}
        <header className="pf-head">
          <span className="pf-glow" aria-hidden="true" />
          <button className="pf-x" onClick={() => requestClose()} aria-label="Close"><Ico n="x" s={17} /></button>
          <div className="pf-head-row">
            <div className="pf-id">
              <span className="pf-av">{initials(title)}</span>
              <div className="pf-id-t">
                <span className="pf-eyebrow">{eyebrow}</span>
                <h2 className="pf-title">{title}</h2>
                <div className="pf-meta">
                  {isNew && (company || newCo) && <span className="ncf-meta-co"><Ico n="building" s={12} />{company ? (alreadyClient ? "Already a client" : "From your companies") : "New company"}</span>}
                  {isNew && personName && coName && <span className="ncf-meta-co"><Ico n="users" s={12} />{personName}</span>}
                  {isProduct
                    ? (prodNames.length ? <span><Ico n="box" s={12} />{prodNames.length === 1 ? prodNames[0] : `${prodNames.length} products`}</span> : <span className="is-muted">No products yet</span>)
                    : service ? <span><Ico n="tag" s={12} />{service}</span> : <span className="is-muted">No service yet</span>}
                  {!isProduct && kickoffDate && <span><Ico n="clock" s={12} />Kick-off {new Date(`${kickoffDate}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span>}
                </div>
              </div>
            </div>
            <nav className="pf-tabs" ref={tabsRef} role="tablist">
              {ink && <span className="pf-tabs-ink" style={{ transform: `translateX(${ink.x}px)`, width: ink.w }} aria-hidden="true" />}
              {TABS.map((t, i) => (
                <button key={t.v} data-tab={t.v} role="tab" aria-selected={tab === t.v} className={tab === t.v ? "is-on" : ""}
                  style={vars({ "--i": i })} onClick={() => setTab(t.v)}>
                  <em>{i + 1}</em>{t.label}
                  {t.n != null && <i>{t.n}</i>}
                  {t.warn && <span className="pf-warn" aria-label="Needs attention" />}
                </button>
              ))}
            </nav>
          </div>
        </header>

        {/* ---------- body ---------- */}
        <div className="pf-main">
          <div className="pf-body">
            <div className="pf-panel" key={tab === "sale" ? `sale-${kind}` : tab}>
              {tab === "company" && companyStep}

              {tab === "sale" && <>
                {kindPicker()}
                {isProduct ? productStep : serviceStep}
              </>}

              {tab === "contacts" && (
                <div className={`ncf-cts ${coPending.length ? "has-co" : ""}`}>
                <Card icon="users" tone="violet" title="Contacts" i={0} className="is-narrow"
                  sub={mainContact ? "The person from step 1 is the main contact — add anyone else" : contacts.length ? "Drag to set priority — #1 is the main contact" : "Who you talk to at the client"}
                  actions={<button className="pf-btn is-ghost" onClick={addContact}><Ico n="plus" s={14} />Add contact</button>}>
                  {mainContact && (
                    <div className="ncf-mainct">
                      <span className="pf-ava" style={vars({ "--h": hue(mainContact.name) })}>{initials(mainContact.name)}</span>
                      <span className="pf-contact-id"><b>{mainContact.name}<em>Main contact</em></b><small>{[mainContact.position, mainContact.email].filter(Boolean).join(" · ") || "No details"}</small></span>
                      <button type="button" className="pf-btn is-ghost" onClick={() => setTab("company")}>Change</button>
                    </div>
                  )}
                  {contacts.length === 0 ? (
                    <button className="pf-empty" onClick={addContact}><Ico n="users" s={22} /><span>{mainContact ? "No other contacts yet — add one" : "No contacts yet — add the first one"}</span></button>
                  ) : (
                    <ol className="pf-contacts">
                      {contacts.map((c, i) => {
                        const editing = editContact === c.id || !c.name;
                        return (
                          <li key={c.id || `c${i}`} style={vars({ "--i": i })}
                            className={`pf-contact ${editing ? "is-editing" : ""} ${dragIndex === i ? "is-drag" : ""} ${overIndex === i && dragIndex !== i ? "is-over" : ""}`}
                            onDragOver={(e) => { e.preventDefault(); setOverIndex(i); }} onDragLeave={() => setOverIndex(null)} onDrop={() => onDrop(i)}>
                            <span className="pf-grip" draggable onDragStart={() => setDragIndex(i)} onDragEnd={() => { setDragIndex(null); setOverIndex(null); }} title="Drag to reorder">
                              <Ico n="grip" s={16} />
                            </span>
                            <span className="pf-prio">{i + 1}</span>
                            {!editing ? (
                              <>
                                <button className="pf-contact-main" onClick={() => setEditContact(c.id)}>
                                  <span className="pf-ava" style={vars({ "--h": hue(c.name) })}>{initials(c.name)}</span>
                                  <span className="pf-contact-id">
                                    <b>{c.name}{c.billing && <em>Billing</em>}</b>
                                    <small>{[c.position, c.email, c.phone].filter(Boolean).join(" · ") || "No details"}</small>
                                  </span>
                                  <span className="pf-contact-edit"><Ico n="pen" s={14} /></span>
                                </button>
                                <button className="pf-icon is-danger" onClick={() => removeContact(c.id)} aria-label="Remove"><Ico n="trash" s={14} /></button>
                              </>
                            ) : (
                              <div className="pf-contact-form">
                                <div className="pf-fields is-3">
                                  <Field label="Name"><input className="pf-input" autoFocus placeholder="Full name" value={c.name} onChange={(e) => setContactField(c.id, "name", e.target.value)} /></Field>
                                  <Field label="Position"><input className="pf-input" placeholder="e.g. CFO" value={c.position} onChange={(e) => setContactField(c.id, "position", e.target.value)} /></Field>
                                  <Field label="Email"><input className="pf-input" placeholder="name@company.com" value={c.email} onChange={(e) => setContactField(c.id, "email", e.target.value)} /></Field>
                                  <Field label="Phone"><input className="pf-input" placeholder="+34 …" value={c.phone} onChange={(e) => setContactField(c.id, "phone", e.target.value)} /></Field>
                                </div>
                                <div className="pf-contact-foot">
                                  <label className="pf-toggle"><Switch on={c.billing} onChange={(v) => setContactField(c.id, "billing", v)} label="Billing contact" />Billing contact</label>
                                  <button className="pf-icon is-danger" onClick={() => removeContact(c.id)} aria-label="Remove"><Ico n="trash" s={14} /></button>
                                  <button className="pf-btn" onClick={() => setEditContact(null)} disabled={!c.name}><Ico n="check" s={14} />Done</button>
                                </div>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </Card>
                {coPending.length > 0 && (
                  <Card icon="building" tone="green" title={`At ${name}`} sub="People of this company in Contacts — add them with one click" i={1} className="ncf-copeople">
                    <ul className="ncf-co-list">
                      {coPending.slice(0, 12).map((p, i) => (
                        <li key={p.id} style={vars({ "--i": i })}>
                          <button type="button" onClick={() => addFromCompany(p)}>
                            <span className="pf-ava" style={vars({ "--h": hue(p.name) })}>{initials(p.name)}</span>
                            <span className="pf-contact-id"><b>{p.name}{p.billing && <em>Billing</em>}</b><small>{[p.position, p.email].filter(Boolean).join(" · ") || "No details"}</small></span>
                            <span className="ncf-co-add"><Ico n="plus" s={14} /></span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {coPending.length > 1 && <button type="button" className="pf-btn is-ghost ncf-co-all" onClick={() => coPending.forEach(addFromCompany)}><Ico n="plus" s={14} />{`Add all ${coPending.length}`}</button>}
                  </Card>
                )}
                </div>
              )}

              {tab === "plan" && !isProduct && (
                <div className="pf-grid is-plan">
                  <Card icon="layers" tone="green" title="Phases" i={0}
                    sub={<span className={remaining < 0 ? "is-over" : ""}>{phaseTotal} of {maxDays} days planned · {remaining < 0 ? `${Math.abs(remaining)} over` : `${remaining} left`}</span>}
                    actions={<>
                      {blueprintOptions.length > 0 && <div className="pf-bp"><Select value="" onChange={applyBlueprint} options={blueprintOptions} placeholder="Apply a blueprint" /></div>}
                      <button className="pf-btn is-ghost" onClick={addPhase}><Ico n="plus" s={14} />Phase</button>
                    </>}>
                    <div className="pf-alloc">
                      {phases.map((p, i) => (
                        <span key={p.id} title={`${p.name || `Phase ${i + 1}`} · ${p.days}d`}
                          style={vars({ width: `${maxDays > 0 ? Math.min(100, ((Number(p.days) || 0) / Math.max(maxDays, phaseTotal)) * 100) : 0}%`, "--h": (150 + i * 37) % 360 })} />
                      ))}
                    </div>
                    {phases.length === 0 ? (
                      <button className="pf-empty" onClick={addPhase}><Ico n="layers" s={22} /><span>No phases yet — add one or apply a blueprint</span></button>
                    ) : (
                      <ol className="pf-phases">
                        {phases.map((p, i) => (
                          <li key={p.id} className="pf-phase" style={vars({ "--i": i, "--h": (150 + i * 37) % 360 })}>
                            <div className="pf-phase-h">
                              <span className="pf-phase-n">{i + 1}</span>
                              <input className="pf-input is-title" placeholder="Phase name" value={p.name} onChange={(e) => setPhase(p.id, "name", e.target.value)} />
                              <div className="pf-unit is-days"><NumField min="0" value={p.days} onChange={(n) => setPhase(p.id, "days", n)} /><i>d</i></div>
                              <button className="pf-icon is-danger" onClick={() => removePhase(p.id)} aria-label="Remove phase"><Ico n="trash" s={14} /></button>
                            </div>
                            <ul className="pf-ptasks">
                              {(p.tasks ?? []).map((t) => (
                                <li key={t.id}>
                                  <span className="pf-pdot" />
                                  <input className="pf-input is-flat" placeholder="Task" value={t.name} onChange={(e) => setTask(p.id, t.id, e.target.value)} />
                                  <button className="pf-icon" onClick={() => removeTask(p.id, t.id)} aria-label="Remove task"><Ico n="x" s={13} /></button>
                                </li>
                              ))}
                              <li><button className="pf-addtask" onClick={() => addTask(p.id)}><Ico n="plus" s={13} />Task</button></li>
                            </ul>
                          </li>
                        ))}
                      </ol>
                    )}
                  </Card>

                  <Card icon="users" tone="violet" title="Team" sub={team.length ? `${team.length} assigned` : "Who delivers it"} i={1}
                    actions={<button className="pf-btn is-ghost" onClick={addMember}><Ico n="plus" s={14} />Add</button>}>
                    {team.length === 0 ? (
                      <button className="pf-empty" onClick={addMember}><Ico n="users" s={22} /><span>No one assigned yet</span></button>
                    ) : (
                      <ul className="pf-team">
                        {team.map((m, i) => {
                          const editing = editMember === m.id || !m.userId;
                          if (!editing) {
                            return (
                              <li key={m.id} className="pf-member" style={vars({ "--i": i })}>
                                <button className="pf-member-main" onClick={() => setEditMember(m.id)}>
                                  <span className="pf-ava" style={vars({ "--h": hue(m.name) })}><PicOr name={m.name}>{initials(m.name)}</PicOr></span>
                                  <span className="pf-contact-id"><b>{m.name}</b><small>{roleName(m.role) || "No role"}</small></span>
                                </button>
                                <button className="pf-icon is-danger" onClick={() => removeMember(m.id)} aria-label="Remove"><Ico n="trash" s={14} /></button>
                              </li>
                            );
                          }
                          const role = roles.find((r) => r.id === m.role);
                          const opts = (role?.userIds ?? [])
                            .filter((id) => !inactive.has(id) || id === m.userId)
                            .map((id) => people.find((p) => p.id === id))
                            .filter((p): p is { id: string; name: string } => Boolean(p))
                            .map((p) => ({ value: p.id, label: p.name }));
                          return (
                            <li key={m.id} className="pf-member is-editing" style={vars({ "--i": i })}>
                              <div className="pf-member-form">
                                <Select value={m.role} onChange={(v) => setMemberRole(m.id, v)} options={roles.map((r) => ({ value: r.id, label: r.name }))} placeholder="Select role" />
                                <Select value={m.userId ?? ""} onChange={(v) => setMemberUser(m.id, v)} options={opts} placeholder={m.role ? "Select person" : "Pick a role first"} disabled={!m.role} />
                              </div>
                              <button className="pf-icon is-danger" onClick={() => removeMember(m.id)} aria-label="Remove"><Ico n="trash" s={14} /></button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </Card>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ---------- footer ---------- */}
        <footer className="pf-foot">
          <span className={`pf-dirty ${dirty ? "is-on" : ""}`} title={dirty ? "Unsaved changes" : "No changes"}><i /></span>
          {/* the live figures: at the foot, always in sight (the header keeps only who it is and the steps) */}
          <div className="pf-kpis ncf-fkpis" key={kind}>
            {kpis ? kpis.map((k, i) => (
              <div key={k.k} className={`pf-kpi ${k.value ? "is-value" : ""}`} style={vars({ "--i": i })}><span>{k.k}</span><b><Num v={k.v} />{k.unit && <em>{k.unit}</em>}</b><small>{k.small}</small></div>
            )) : <>
              <div className="pf-kpi" style={vars({ "--i": 0 })}><span>Days</span><b><Num v={maxDays} /></b><small>{lines.length ? `${lines.length} role${lines.length === 1 ? "" : "s"} · ${countedDays} count` : "no roles yet"}</small></div>
              <div className="pf-kpi" style={vars({ "--i": 1 })}><span>Rate</span><b><Num v={effRate} /><em>€</em></b><small>{Math.round(effRate) !== Math.round(listRate) ? `list ${eur(listRate)}` : "per day, average"}</small></div>
              <div className="pf-kpi is-plan" style={vars({ "--i": 2 })}>
                <span>Planned</span><b className={remaining < 0 ? "is-over" : ""}><Num v={phaseTotal} /><em>/ {maxDays}d</em></b>
                <i className="pf-kpi-bar"><i style={{ width: `${planPct}%` }} className={remaining < 0 ? "is-over" : ""} /></i>
              </div>
              <div className="pf-kpi is-value" style={vars({ "--i": 3 })}><span>Value</span><b><Num v={value} /><em>€</em></b><small>{savings > 0 ? `−${eur(savings)} discount` : taxed ? `+${taxRate}% tax` : "before tax"}</small></div>
            </>}
          </div>
          <div className="pf-steps">
            {tabAt > 0 && <button className="pf-btn is-ghost" onClick={() => setTab(TABS[tabAt - 1].v)}>Back</button>}
            {tabAt >= 0 && tabAt < TABS.length - 1 && <button className="pf-btn is-ghost" onClick={() => setTab(TABS[tabAt + 1].v)}>Next</button>}
          </div>
          <button className="pf-btn is-quiet" onClick={() => requestClose()}>Cancel</button>
          <button className="pf-btn is-save" onClick={submit} disabled={!canSave || saving} title={why}>
            <Ico n={editingProject ? "check" : "plus"} s={15} />{saving ? "Saving…" : saveLabel}
          </button>
        </footer>

        {askDiscard && (
          <div className="pf-ask" onMouseDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) setAskDiscard(false); }}>
            <div className="pf-ask-card" role="alertdialog" aria-modal="true" aria-label="Discard changes">
              <span className="pf-ask-ic"><Ico n="x" s={20} /></span>
              <h3>Discard your changes?</h3>
              <p>What you changed in this {editingProject || client ? (isProduct ? "sale" : "project") : "client"} will be lost.</p>
              <div className="pf-ask-act">
                <button className="pf-btn is-quiet" autoFocus onClick={() => setAskDiscard(false)}>Keep editing</button>
                <button className="pf-btn is-danger" onClick={() => requestClose(true)}>Discard</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
