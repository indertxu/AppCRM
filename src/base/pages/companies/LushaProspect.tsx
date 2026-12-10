/* =====================================================================
   Lusha → the CRM. Three ways in, one import:
     · Search people   — filter Lusha's database (title, seniority, department,
                          country, company, size, has e-mail / phone)
     · Search companies — name / website, keywords, country, size
     · From a Lusha export — what you picked in Lusha's own dashboard:
                          export the list or table as CSV / Excel and drop it here
                          (Lusha has no API to read saved lists; its native sync
                          only goes to Salesforce / HubSpot)
   Tick who you want → import as new contacts / companies, optionally into a
   fixed Marketing list. Searches are previews (a few credits per page);
   e-mails / phones are revealed only for what you import. Nobody is created
   twice (same e-mail or LinkedIn); companies are matched by website or name.
   (2026-12-10) People already in the CRM — the same e-mail, LinkedIn, phone, or the same name at the same company
   (SQL 204 contacts_match) — are flagged before the import and it asks, like Contacts › Import, what to do with
   their data: fill their empty fields (recommended), replace with Lusha's, or keep the CRM's; they go into the
   list either way, unless you leave them out.
   Edge function "lusha": filters · prospect · reveal.
   ===================================================================== */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as RDragEvent, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../components/api/supabase";
import { lushaFilters, lushaProspect, lushaReveal, lushaStatus, type LushaCoPeek, type LushaCompany, type LushaContact, type LushaFilterVal, type LushaPeek } from "../../../components/api/lusha";
import { cellText, normHeader, readSpreadsheet } from "../../framework/spreadsheetImport";
import { countryList, countryName, linkedInHandle, matchCountry, normalizeLinkedIn } from "../contacts/contactProfile";
import { finishImportBatch, startImportBatch } from "../growth/campaigns/importBatches";
import { diffRecord, patchFor, EXISTING_LABEL, type ExistingMode, type RecordDiff } from "../contacts/importCore";
import { LushaMark } from "./LushaEnrich";
import Select from "../../framework/Select";
import { logoCandidates } from "../clients/clientsTypes";
import "./LushaProspect.css";

export type LushaSource = "contacts" | "companies" | "file";

/* ---------- what a row is, whatever it came from ---------- */
type Person = {
  key: string; lushaId?: string; first: string; last: string; title: string | null;
  email: string | null; phone: string | null; landline: string | null; linkedin: string | null;
  city: string | null; state: string | null; country: string | null; iso2: string | null;
  co: { name: string | null; domain: string | null; industry: string | null };
  hasEmail: boolean; hasPhone: boolean; error?: string | null;
  /** what we know about the e-mail / phone: verified, there (not checked / not revealed yet), or none */
  emailState: DpState; phoneState: DpState; emailNote?: string | null; phoneNote?: string | null;
};
type DpState = "verified" | "yes" | "no";
const VERIFIED = /verif|valid|deliverable|^a\+?$|high|confirmed/i;
type Org = {
  key: string; lushaId?: string; name: string; domain: string | null; industry: string | null; employees: string | null;
  city: string | null; state: string | null; country: string | null; iso2: string | null; linkedin: string | null; logo: string | null; error?: string | null;
};
type Row = Person | Org;
const isPerson = (r: Row): r is Person => "first" in r;

const SIZES = [
  { k: "1–10", min: 1, max: 10 }, { k: "11–50", min: 11, max: 50 }, { k: "51–200", min: 51, max: 200 }, { k: "201–500", min: 201, max: 500 },
  { k: "501–1k", min: 501, max: 1000 }, { k: "1k–5k", min: 1001, max: 5000 }, { k: "5k+", min: 5001, max: 10000000 },
];
const PAGE = 25;
type F = { titles: string[]; seniority: string[]; departments: string[]; countries: string[]; companies: string[]; sizes: string[]; keywords: string[]; hasEmail: boolean; hasPhone: boolean };
const blankF = (): F => ({ titles: [], seniority: [], departments: [], countries: [], companies: [], sizes: [], keywords: [], hasEmail: false, hasPhone: false });
const isDomain = (s: string) => /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(s.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, ""));
const domainOf = (s: string | null | undefined) => (s ?? "").toLowerCase().trim().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:@\s]/)[0];
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
const fmtN = (n: number) => n.toLocaleString("en-GB");
const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const hue = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const nameOf = (p: Person) => [p.first, p.last].filter(Boolean).join(" ").trim() || "—";
const handleOf = (li: string | null) => { const h = linkedInHandle(normalizeLinkedIn(li ?? "")); return h && /^[\w\-/.%]+$/.test(h) ? h.toLowerCase() : ""; };

const reveal = (p: LushaPeek, f: "emails" | "phones") => (Array.isArray(p.canReveal) ? p.canReveal.find((c: any) => c?.field === f) : null) as { availability?: string; source?: string; credits?: number } | null;
const fromPeek = (p: LushaPeek): Person => ({
  key: `l:${p.id}`, lushaId: p.id, first: (p.firstName ?? p.fullName ?? "").trim(), last: (p.lastName ?? "").trim(), title: p.jobTitle,
  email: null, phone: null, landline: null, linkedin: p.linkedin, city: p.city, state: p.state, country: p.country, iso2: p.countryIso2,
  co: { name: p.company?.name ?? null, domain: domainOf(p.company?.domain) || null, industry: p.company?.industry ?? null },
  hasEmail: p.has.some((h) => /mail/i.test(h)), hasPhone: p.has.some((h) => /phone/i.test(h)), error: p.error,
  emailState: !p.has.some((h) => /mail/i.test(h)) && !reveal(p, "emails") ? "no" : VERIFIED.test(reveal(p, "emails")?.availability ?? "") ? "verified" : "yes",
  phoneState: !p.has.some((h) => /phone/i.test(h)) && !reveal(p, "phones") ? "no" : VERIFIED.test(reveal(p, "phones")?.availability ?? "") ? "verified" : "yes",
  emailNote: [reveal(p, "emails")?.availability, reveal(p, "emails")?.credits != null ? `${reveal(p, "emails")!.credits} credit(s) to reveal` : null].filter(Boolean).join(" · ") || null,
  phoneNote: [reveal(p, "phones")?.availability, reveal(p, "phones")?.credits != null ? `${reveal(p, "phones")!.credits} credit(s) to reveal` : null].filter(Boolean).join(" · ") || null,
});
const fromCoPeek = (c: LushaCoPeek): Org => ({
  key: `l:${c.id}`, lushaId: c.id, name: (c.name ?? "").trim(), domain: domainOf(c.domain) || null, industry: c.industry, employees: c.employees,
  city: c.city, state: c.state, country: c.country, iso2: c.countryIso2, linkedin: c.linkedin, logo: c.logo, error: c.error,
});

/* ---------- a Lusha export (CSV / Excel) → rows ---------- */
type Col = { i: number; h: string };
function readExport(rows: string[][]): { kind: "contacts" | "companies"; rows: Row[] } | { error: string } {
  const hi = rows.findIndex((r) => r.filter((c) => c.trim()).length >= 2);
  if (hi < 0) return { error: "The file is empty." };
  const heads: Col[] = rows[hi].map((h, i) => ({ i, h: normHeader(h) }));
  const find = (...res: RegExp[]) => { for (const re of res) { const c = heads.find((x) => re.test(x.h)); if (c) return c.i; } return -1; };
  const notCo = (re: RegExp) => new RegExp(`^(?!company |account |organi[sz]ation ).*${re.source}`);
  const ix = {
    first: find(/^first name$/, /^firstname$/, /^first$/, /^given name$/),
    last: find(/^last name$/, /^lastname$/, /^last$/, /^surname$/, /^family name$/),
    full: find(/^full name$/, /^contact name$/, /^contact full name$/, /^name$/, /^person name$/),
    title: find(/^job title$/, /^title$/, notCo(/job title/), /^position$/, /^role$/),
    email: find(/^work email$/, /^business email$/, /^email 1$/, /^email$/, /^e mail$/, /^email address$/, notCo(/(^| )e ?mail( |$)(?!.*status)/)),
    mobile: find(/^mobile( phone)?$/, /mobile/, /^phone 1$/),
    phone: find(/^direct( phone| dial)?$/, /^phone$/, /^phone number$/, /^phone 2$/, notCo(/phone/)),
    linkedin: find(/^linkedin( url| profile| profile url)?$/, /^contact linkedin/, /^person linkedin/, notCo(/linkedin/)),
    city: find(/^city$/, /^contact city$/, /^person city$/, notCo(/city/)),
    state: find(/^state$/, /^region$/, /^province$/, /^contact state$/, notCo(/state|region|province/)),
    country: find(/^country$/, /^contact country$/, /^person country$/, /^location country$/, notCo(/country/)),
    coName: find(/^company name$/, /^company$/, /^account name$/, /^organi[sz]ation( name)?$/, /^current company$/),
    coDomain: find(/^company domain$/, /^company website$/, /^domain$/, /^website$/, /^company url$/),
    coLinkedin: find(/^company linkedin/),
    industry: find(/^company industry$/, /^industry$/, /^main industry$/, /industry/),
    size: find(/^company size$/, /^employees$/, /^company employees$/, /headcount/, /size/),
    coCity: find(/^company city$/, /^hq city$/),
    coCountry: find(/^company country$/, /^hq country$/, /^company location$/),
    emailSt: find(/e ?mail.*(status|confidence|verif|valid|quality|grade)/),
    phoneSt: find(/phone.*(status|confidence|verif|valid|quality)/),
  };
  const v = (r: string[], i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
  const body = rows.slice(hi + 1).filter((r) => r.some((c) => c.trim()));
  const people = ix.first >= 0 || ix.last >= 0 || ix.full >= 0;
  if (!people && ix.coName < 0 && ix.coDomain < 0) return { error: "No name, company or website column found — is this a Lusha export?" };
  if (people) {
    const out: Person[] = body.map((r, k) => {
      let first = v(r, ix.first), last = v(r, ix.last);
      if (!first && !last) { const full = v(r, ix.full).split(/\s+/); first = full.shift() ?? ""; last = full.join(" "); }
      const email = (v(r, ix.email).split(/[;,\s]+/).find((e) => /@/.test(e)) ?? "").toLowerCase() || null;
      const mobile = v(r, ix.mobile) || null, phone = v(r, ix.phone) || null;
      const country = v(r, ix.country) || null;
      return {
        key: `f:${k}`, first, last, title: v(r, ix.title) || null, email,
        phone: mobile ?? (phone && phone !== mobile ? phone : null), landline: mobile && phone && phone !== mobile ? phone : null,
        linkedin: v(r, ix.linkedin) || null, city: v(r, ix.city) || null, state: v(r, ix.state) || null, country, iso2: matchCountry(country),
        co: { name: v(r, ix.coName) || null, domain: domainOf(v(r, ix.coDomain)) || null, industry: v(r, ix.industry) || null },
        hasEmail: !!email, hasPhone: !!(mobile || phone),
        emailState: !email ? "no" : VERIFIED.test(v(r, ix.emailSt)) ? "verified" : "yes" as DpState, emailNote: v(r, ix.emailSt) || null,
        phoneState: !(mobile || phone) ? "no" : VERIFIED.test(v(r, ix.phoneSt)) ? "verified" : "yes" as DpState, phoneNote: v(r, ix.phoneSt) || (mobile ? "Mobile" : phone ? "Direct" : null),
      };
    }).filter((p) => p.first || p.last);
    return { kind: "contacts", rows: out };
  }
  const out: Org[] = body.map((r, k) => {
    const country = v(r, ix.coCountry) || v(r, ix.country) || null;
    return {
      key: `f:${k}`, name: v(r, ix.coName) || domainOf(v(r, ix.coDomain)), domain: domainOf(v(r, ix.coDomain)) || null, industry: v(r, ix.industry) || null,
      employees: v(r, ix.size) || null, city: v(r, ix.coCity) || v(r, ix.city) || null, state: v(r, ix.state) || null, country, iso2: matchCountry(country),
      linkedin: v(r, ix.coLinkedin) || null, logo: null,
    };
  }).filter((o) => o.name);
  return { kind: "companies", rows: out };
}

/* ---------- icons ---------- */
const I = {
  user: "M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10z",
  building: "M3 21h18M5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M16 9h3a2 2 0 0 1 2 2v10M9 7h3M9 11h3M9 15h3",
  file: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-3.5-3.5",
  mail: "M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM3 7l9 6 9-6",
  phone: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z",
  x: "M6 6l12 12M18 6L6 18", check: "M5 12.5l4.5 4.5L19 7.5", left: "M15 18l-6-6 6-6", right: "M9 6l6 6-6 6",
  li: "M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6zM2 9h4v12H2zM4 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  down: "M12 4v12M6 10l6 6 6-6M4 20h16", pin: "M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  brief: "M3 7h18v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2", layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z", star: "M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z",
  tag: "M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01", coin: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9 9.5c0-1 1.3-1.8 3-1.8s3 .8 3 1.8-1.3 1.6-3 1.8-3 .8-3 1.8 1.3 1.8 3 1.8 3-.8 3-1.8M12 6v1.7M12 16.3V18",
  up: "M12 20V8M6 14l6-6 6 6M4 4h16", list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
};
const Ico = ({ d, s = 15 }: { d: string; s?: number }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

/* ---------- small inputs ---------- */
function Chips({ values, onChange, placeholder }: { values: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [t, setT] = useState("");
  const add = () => { const v = t.trim().replace(/,$/, ""); if (v && !values.some((x) => x.toLowerCase() === v.toLowerCase())) onChange([...values, v]); setT(""); };
  return (
    <div className="lup-in" onClick={(e) => (e.currentTarget.querySelector("input") as HTMLInputElement | null)?.focus()}>
      {values.map((v) => <span key={v} className="lup-chip">{v}<button type="button" onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`Remove ${v}`}><Ico d={I.x} s={10} /></button></span>)}
      <input value={t} onChange={(e) => setT(e.target.value)} placeholder={values.length ? "Add another…" : placeholder}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } else if (e.key === "Backspace" && !t && values.length) onChange(values.slice(0, -1)); }}
        onBlur={add} />
    </div>
  );
}
function Pills({ opts, values, onChange, max = 9 }: { opts: { id: string; name: string }[]; values: string[]; onChange: (v: string[]) => void; max?: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? opts : opts.slice(0, max);
  const tog = (id: string) => onChange(values.includes(id) ? values.filter((x) => x !== id) : [...values, id]);
  return (
    <div className="lup-pills">
      {shown.map((o) => <button key={o.id} type="button" className={values.includes(o.id) ? "is-on" : ""} onClick={() => tog(o.id)}>{values.includes(o.id) && <Ico d={I.check} s={11} />}{o.name}</button>)}
      {opts.length > max && <button type="button" className="is-more" onClick={() => setAll((v) => !v)}>{all ? "Fewer" : `+${opts.length - max}`}</button>}
    </div>
  );
}
function CountryPick({ values, onChange, opts }: { values: string[]; onChange: (v: string[]) => void; opts: { id: string; name: string }[] }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const n = q.trim().toLowerCase();
  const hits = n ? opts.filter((o) => o.name.toLowerCase().includes(n) && !values.includes(o.name)).slice(0, 7) : [];
  return (
    <div className="lup-cty">
      <div className="lup-in">
        {values.map((v) => <span key={v} className="lup-chip">{v}<button type="button" onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`Remove ${v}`}><Ico d={I.x} s={10} /></button></span>)}
        <input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          placeholder={values.length ? "Add another…" : "Spain, Portugal…"}
          onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) { e.preventDefault(); onChange([...values, hits[0].name]); setQ(""); } }} />
      </div>
      {open && hits.length > 0 && <div className="lup-cty-m">{hits.map((h) => <button key={h.id} type="button" onMouseDown={(e) => { e.preventDefault(); onChange([...values, h.name]); setQ(""); }}><Ico d={I.pin} s={12} />{h.name}</button>)}</div>}
    </div>
  );
}
/** One filter: a header you open and close (what's picked shows on it when closed). */
function Section({ icon, label, hint, picked, open, onToggle, children }: { icon: string; label: string; hint?: string; picked: string[]; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  const sum = picked.length ? (picked.length > 2 ? `${picked.slice(0, 2).join(", ")} +${picked.length - 2}` : picked.join(", ")) : hint ?? "Any";
  return (
    <div className={`lup-sec ${open ? "is-open" : ""} ${picked.length ? "has-val" : ""}`}>
      <button type="button" className="lup-sec-h" onClick={onToggle} aria-expanded={open}>
        <i className="lup-sec-ico"><Ico d={icon} s={14} /></i>
        <span className="lup-sec-t"><b>{label}</b><small>{sum}</small></span>
        {picked.length > 0 && <em className="lup-sec-n">{picked.length}</em>}
        <span className="lup-sec-chev"><Ico d={I.right} s={13} /></span>
      </button>
      <div className="lup-sec-b"><div className="lup-sec-in">{children}</div></div>
    </div>
  );
}
/** A company's logo (from its website), the initials until it has really loaded. */
const logoOk = new Map<string, string>();
const logoTry = new Map<string, number>();
function Logo({ domain, src, label, round }: { domain: string | null; src?: string | null; label: string; round?: boolean }) {
  const cands = useMemo(() => [...(src ? [src] : []), ...logoCandidates(domain)], [src, domain]);
  const k = domain ?? src ?? "";
  const [i, setI] = useState(() => logoTry.get(k) ?? 0);
  const [ok, setOk] = useState(() => logoOk.has(k));
  const url = logoOk.get(k) ?? cands[i];
  const miss = () => { const n = i + 1; logoTry.set(k, n); setI(n); setOk(false); };
  return (
    <i className={`lup-av ${round ? "" : "is-co"} ${url && ok ? "is-img" : ""}`} style={{ ["--h" as string]: hue(label) } as CSSProperties}>
      <span>{initials(label)}</span>
      {url && <img key={url} src={url} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false}
        onLoad={(e) => { const w = e.currentTarget.naturalWidth; if (!w || w < 32) { miss(); return; } logoOk.set(k, url); setOk(true); }} onError={miss} />}
    </i>
  );
}
const flag = (iso?: string | null) => (iso && /^[a-z]{2}$/i.test(iso) ? String.fromCodePoint(...[...iso.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "");
/** E-mail / phone, as the list shows them: verified, there, or none. */
function Dp({ kind, state, note, value }: { kind: "mail" | "phone"; state: DpState; note?: string | null; value?: string | null }) {
  const what = kind === "mail" ? "E-mail" : "Phone";
  const tip = state === "no" ? `No ${what.toLowerCase()} in Lusha` : [value, state === "verified" ? `${what} verified` : `${what} available${value ? "" : " — revealed when you import"}`, note].filter(Boolean).join(" · ");
  return (
    <span className={`lup-dp is-${state}${value && kind === "mail" && state !== "no" ? " has-v" : ""}`} title={tip}>
      <Ico d={kind === "mail" ? I.mail : I.phone} s={12} />
      <span>{state === "no" ? "—" : value && kind === "mail" ? value : state === "verified" ? "Verified" : "Available"}</span>
      {state === "verified" && <i className="lup-dp-ok"><Ico d={I.check} s={9} /></i>}
    </span>
  );
}

type Done = { made: number; existed: number; updated: number; companies: number; list: string | null; failed: number; kind: "contacts" | "companies" };
/** a person already in the CRM (SQL 204 contacts_match): who, found by what, and their data now */
type Known = { id: string; by: "email" | "linkedin" | "phone" | "name"; crm: Record<string, string | null> };
const FOUND_BY: Record<Known["by"], string> = { email: "e-mail", linkedin: "LinkedIn", phone: "phone", name: "name" };
/** what the import writes on a contact (only what it has) */
const fileRec = (p: Person): Record<string, string> => {
  const code = matchCountry(p.iso2) ?? matchCountry(p.country);
  const rec: Record<string, string | null> = {
    first_name: p.first && p.first !== "—" ? p.first : null, last_name: p.last || null, position: p.title, email: p.email, phone: p.phone, landline: p.landline,
    linkedin: normalizeLinkedIn(p.linkedin ?? "") || null, city: p.city, province: p.state, country: code ?? null,
  };
  return Object.fromEntries(Object.entries(rec).filter(([, v]) => v != null && String(v).trim() !== "")) as Record<string, string>;
};
const FIELD_L: Record<string, string> = { first_name: "First name", last_name: "Last name", position: "Position", email: "E-mail", phone: "Mobile", landline: "Phone", linkedin: "LinkedIn", city: "City", province: "Province", country: "Country" };
const diffOf = (k: Known, p: Person): RecordDiff => diffRecord(k.crm, fileRec(p), {}, (x) => FIELD_L[x] ?? x);
/** People already in the CRM, by e-mail / LinkedIn / phone / name at the company (SQL 204). null = the function isn't there yet. */
async function matchPeople(ps: Person[]): Promise<Map<string, Known> | null> {
  const out = new Map<string, Known>();
  for (const part of chunks(ps, 250)) {
    const { data, error } = await supabase.rpc("contacts_match", { p_rows: part.map((p) => ({ k: p.key, email: p.email, linkedin: p.linkedin, phone: p.phone, landline: p.landline, first: p.first === "—" ? "" : p.first, last: p.last, domain: p.co.domain, company: p.co.name })) });
    if (error) return null;
    ((data ?? []) as any[]).forEach((r) => out.set(String(r.k), { id: r.contact_id, by: r.found_by, crm: { first_name: r.first_name, last_name: r.last_name, position: r.position, email: r.email, phone: r.phone, landline: r.landline, linkedin: r.linkedin, city: r.city, province: r.province, country: r.country } }));
  }
  return out;
}

export default function LushaProspect({ start = "contacts", onClose, onImported }: { start?: LushaSource; onClose: () => void; onImported?: () => void }) {
  const [src, setSrc] = useState<LushaSource>(start);
  const [f, setF] = useState<F>(blankF);
  const set = (p: Partial<F>) => setF((x) => ({ ...x, ...p }));
  const [opts, setOpts] = useState<{ seniority: LushaFilterVal[]; departments: LushaFilterVal[]; countries: LushaFilterVal[]; points: LushaFilterVal[] }>({ seniority: [], departments: [], countries: [], points: [] });
  const [credits, setCredits] = useState<number | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState<"search" | "import" | "file" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Map<string, Row>>(() => new Map());
  const [known, setKnown] = useState<Set<string>>(() => new Set());
  /** the people in the CRM, found by what, and what the CRM has (for the "already in your CRM" question) */
  const [knownP, setKnownP] = useState<Map<string, Known>>(() => new Map());
  const [exMode, setExMode] = useState<ExistingMode>("fill");
  const [revEmail, setRevEmail] = useState(true);
  const [revPhone, setRevPhone] = useState(false);
  const [coFull, setCoFull] = useState(true);
  const [lists, setLists] = useState<{ id: string; name: string }[]>([]);
  const [toList, setToList] = useState<string>("");
  const [newList, setNewList] = useState("");
  const [step, setStep] = useState("");
  const [done, setDone] = useState<Done | null>(null);
  const [file, setFile] = useState<{ name: string; kind: "contacts" | "companies" } | null>(null);
  const [drop, setDrop] = useState(false);
  /** which filter sections are open */
  const [openSec, setOpenSec] = useState<string | null>(start === "companies" ? "companies" : "titles");
  /** one section open at a time: opening one closes the others */
  const sec = (id: string) => ({ open: openSec === id, onToggle: () => setOpenSec((o) => (o === id ? null : id)) });
  const searched = useRef<object | null>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  /** what the rows are: people or companies */
  const kind: "contacts" | "companies" = src === "file" ? file?.kind ?? "contacts" : src;

  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [busy, onClose]);
  useEffect(() => {
    lushaStatus(true, true).then((s) => { if (s.credits) setCredits(s.credits.remaining); });
    void Promise.all([lushaFilters("contacts", "seniority"), lushaFilters("contacts", "departments"), lushaFilters("contacts", "countries"), lushaFilters("contacts", "existingDataPoints")])
      .then(([a, b, c, d]) => setOpts({ seniority: a.values, departments: b.values, countries: c.values, points: d.values }));
  }, []);
  useEffect(() => {
    setToList(""); setNewList("");
    void supabase.from("marketing_lists").select("id, name").eq("kind", "static").eq("entity", kind).order("name")
      .then(({ data }: any) => setLists((data ?? []) as { id: string; name: string }[]), () => setLists([]));
  }, [kind]);
  const countryOpts = useMemo(() => (opts.countries.length ? opts.countries.map((c) => ({ id: c.id, name: c.name })) : countryList().map((c) => ({ id: c.code, name: c.en }))), [opts.countries]);
  const pointOf = (re: RegExp, fallback: string) => { const p = opts.points.find((x) => re.test(`${x.id} ${x.name}`)); return p ? String(p.raw?.id ?? p.raw?.value ?? p.id) : fallback; };

  const filters = (): object | null => {
    const names = f.companies.filter((x) => !isDomain(x)), domains = f.companies.filter(isDomain).map(domainOf);
    const sizes = SIZES.filter((s) => f.sizes.includes(s.k)).map((s) => ({ min: s.min, max: s.max }));
    const co: Record<string, unknown> = {};
    if (names.length) co.names = names;
    if (domains.length) co.domains = domains;
    if (sizes.length) co.sizes = sizes;
    if (src === "companies") {
      if (f.countries.length) co.locations = f.countries.map((c) => ({ country: c }));
      if (f.keywords.length) co.keywords = f.keywords;
      return Object.keys(co).length ? { companies: { include: co } } : null;
    }
    const ct: Record<string, unknown> = {};
    if (f.titles.length) ct.jobTitles = f.titles;
    if (f.seniority.length) ct.seniorityIds = f.seniority.map((x) => (/^\d+$/.test(x) ? Number(x) : x));
    if (f.departments.length) ct.departments = f.departments;
    if (f.countries.length) ct.locations = f.countries.map((c) => ({ country: c }));
    const pts = [f.hasEmail ? pointOf(/mail/i, "work_email") : null, f.hasPhone ? pointOf(/mobile|phone/i, "mobile_phone") : null].filter(Boolean);
    if (pts.length) { ct.existingDataPoints = pts; if (pts.length > 1) ct.existingDataPointsCondition = "and"; }
    const out: Record<string, unknown> = {};
    if (Object.keys(ct).length) out.contacts = { include: ct };
    if (Object.keys(co).length) out.companies = { include: co };
    return Object.keys(out).length ? out : null;
  };
  // the active filters, as removable chips over the results
  const active: { k: string; label: string; drop: () => void }[] = [
    ...f.titles.map((t) => ({ k: `t${t}`, label: t, drop: () => set({ titles: f.titles.filter((x) => x !== t) }) })),
    ...f.seniority.map((t) => ({ k: `s${t}`, label: opts.seniority.find((o) => o.id === t)?.name ?? t, drop: () => set({ seniority: f.seniority.filter((x) => x !== t) }) })),
    ...f.departments.map((t) => ({ k: `d${t}`, label: t, drop: () => set({ departments: f.departments.filter((x) => x !== t) }) })),
    ...f.countries.map((t) => ({ k: `c${t}`, label: t, drop: () => set({ countries: f.countries.filter((x) => x !== t) }) })),
    ...f.companies.map((t) => ({ k: `o${t}`, label: t, drop: () => set({ companies: f.companies.filter((x) => x !== t) }) })),
    ...f.keywords.map((t) => ({ k: `k${t}`, label: t, drop: () => set({ keywords: f.keywords.filter((x) => x !== t) }) })),
    ...f.sizes.map((t) => ({ k: `z${t}`, label: `${t} employees`, drop: () => set({ sizes: f.sizes.filter((x) => x !== t) }) })),
    ...(f.hasEmail ? [{ k: "he", label: "Has work e-mail", drop: () => set({ hasEmail: false }) }] : []),
    ...(f.hasPhone ? [{ k: "hp", label: "Has phone", drop: () => set({ hasPhone: false }) }] : []),
  ].filter((a) => src === "companies" ? !/^[tsdh]/.test(a.k) : !a.k.startsWith("k"));

  // who's already in the CRM: people by e-mail / LinkedIn, companies by website / name
  const markKnown = async (rs: Row[]): Promise<Set<string>> => {
    const hit = new Set<string>();
    try {
      const ppl = rs.filter(isPerson), orgs = rs.filter((r): r is Org => !isPerson(r));
      const m = ppl.length ? await matchPeople(ppl) : new Map<string, Known>();
      if (m) {
        m.forEach((_, k) => hit.add(k));
        setKnownP((cur) => { const n = new Map(cur); m.forEach((v, k) => n.set(k, v)); return n; });
      } else if (ppl.length) {
        const hs = ppl.map((p) => ({ k: p.key, h: handleOf(p.linkedin), e: p.email })).filter((x) => x.h || x.e);
        const withH = hs.filter((x) => x.h), withE = hs.filter((x) => x.e);
        const [a, b] = await Promise.all([
          withH.length ? supabase.from("contacts").select("linkedin").or(withH.slice(0, 60).map((x) => `linkedin.ilike.%${x.h}`).join(",")) : Promise.resolve({ data: [] } as any),
          withE.length ? supabase.from("contacts").select("email").in("email", withE.map((x) => x.e!).slice(0, 300)) : Promise.resolve({ data: [] } as any),
        ]);
        const gotH = new Set(((a.data ?? []) as any[]).map((d) => handleOf(d.linkedin)));
        const gotE = new Set(((b.data ?? []) as any[]).map((d) => String(d.email).toLowerCase()));
        hs.forEach((x) => { if ((x.h && gotH.has(x.h)) || (x.e && gotE.has(x.e))) hit.add(x.k); });
      }
      if (orgs.length) {
        const doms = orgs.map((r) => r.domain).filter((d): d is string => !!d && /^[\w.-]+$/.test(d)).slice(0, 60);
        const names = orgs.map((r) => r.name).filter(Boolean).slice(0, 300);
        const [a, b] = await Promise.all([
          doms.length ? supabase.from("companies").select("website").or(doms.map((d) => `website.ilike.%${d}%`).join(",")) : Promise.resolve({ data: [] } as any),
          names.length ? supabase.from("companies").select("name").in("name", names) : Promise.resolve({ data: [] } as any),
        ]);
        const ws = new Set(((a.data ?? []) as any[]).map((x) => domainOf(x.website)));
        const ns = new Set(((b.data ?? []) as any[]).map((x) => String(x.name).toLowerCase()));
        orgs.forEach((r) => { if ((r.domain && ws.has(r.domain)) || ns.has(r.name.toLowerCase())) hit.add(r.key); });
      }
    } catch { /* only a hint */ }
    setKnown((k) => { const n = new Set(k); hit.forEach((x) => n.add(x)); return n; });
    return hit;
  };

  const search = async (pg = 0, e?: FormEvent) => {
    e?.preventDefault();
    if (src === "file") return;
    const fl = pg === 0 ? filters() : searched.current;
    if (!fl) { setErr("Add at least one filter."); return; }
    setBusy("search"); setErr(null);
    const r = await lushaProspect(src, fl, pg, PAGE);
    setBusy(null);
    if (r.error) { setErr(r.error); return; }
    searched.current = fl;
    const rs: Row[] = src === "contacts" ? (r.results as LushaPeek[]).map(fromPeek) : (r.results as LushaCoPeek[]).map(fromCoPeek);
    setRows(rs); setTotal(r.total); setPage(pg);
    if (pg === 0) setSel(new Map());
    void markKnown(rs);
    lushaStatus(true, true).then((s) => { if (s.credits) setCredits(s.credits.remaining); });
  };
  const switchSrc = (k: LushaSource) => {
    if (k === src) return;
    setSrc(k); setRows(null); setTotal(null); setSel(new Map()); setKnown(new Set()); setKnownP(new Map()); setErr(null); setFile(null); searched.current = null;
  };
  const readFile = async (fl: File | null | undefined) => {
    if (!fl) return;
    setBusy("file"); setErr(null);
    try {
      const wb = await readSpreadsheet(fl);
      const sheet = wb.sheets.find((s) => s.rows.length > 1) ?? wb.sheets[0];
      const r = readExport((sheet?.rows ?? []).map((row) => row.map(cellText)));
      if ("error" in r) { setErr(r.error); setBusy(null); return; }
      setFile({ name: fl.name, kind: r.kind });
      setRows(r.rows); setTotal(r.rows.length); setPage(0);
      setSel(new Map(r.rows.map((x) => [x.key, x])));
      setKnown(new Set()); setKnownP(new Map());
      setBusy(null);
      // already in the CRM: they stay ticked — the question over the import bar says what happens to them
      for (const part of chunks(r.rows, 250)) await markKnown(part);
    } catch (e: any) { setErr(String(e?.message ?? e)); setBusy(null); }
  };

  const shownRows = src === "file" ? (rows ?? []).slice(page * 100, page * 100 + 100) : rows ?? [];
  const pageOn = shownRows.filter((r) => !r.error);
  const allOn = pageOn.length > 0 && pageOn.every((r) => sel.has(r.key));
  const togAll = () => setSel((m) => { const n = new Map(m); if (allOn) pageOn.forEach((r) => n.delete(r.key)); else pageOn.forEach((r) => n.set(r.key, r)); return n; });
  const tog = (r: Row) => setSel((m) => { const n = new Map(m); if (n.has(r.key)) n.delete(r.key); else n.set(r.key, r); return n; });

  /* ---------- import ---------- */
  const doImport = async () => {
    const picked = [...sel.values()];
    if (!picked.length) return;
    setBusy("import"); setErr(null);
    const res: Done = { made: 0, existed: 0, updated: 0, companies: 0, list: null, failed: 0, kind };
    const label = src === "file" ? (file?.name ?? "Lusha export") : "Lusha search";
    try {
      const ids: string[] = [];
      if (kind === "contacts") {
        const people = picked.filter(isPerson).map((p) => ({ ...p, co: { ...p.co } }));
        // reveal e-mails / phones (credits) for searched people
        const reveal = [revEmail ? "emails" : null, revPhone ? "phones" : null].filter(Boolean) as ("emails" | "phones")[];
        // people already in the CRM whose data is kept: nothing to reveal (no credits spent on them)
        const toReveal = people.filter((p) => p.lushaId && !(exMode === "keep" && knownP.has(p.key)));
        if (reveal.length && toReveal.length) {
          let n = 0;
          for (const part of chunks(toReveal, 100)) {
            setStep(`Revealing ${reveal.join(" & ")} · ${fmtN((n += part.length))} of ${fmtN(toReveal.length)}`);
            const r = await lushaReveal("contacts", part.map((p) => p.lushaId!), reveal);
            if (r.error) throw new Error(r.error);
            const by = new Map(r.results.map((x) => [String(x.id), x as LushaContact]));
            part.forEach((p) => {
              const x = by.get(p.lushaId!); if (!x) return;
              const emails = (x.emails ?? []).slice().sort((a, b) => (a.type === "work" ? -1 : 0) - (b.type === "work" ? -1 : 0));
              const mobile = x.phones?.find((ph) => ph.type === "mobile" && !ph.doNotCall), other = x.phones?.find((ph) => ph.type !== "mobile" && !ph.doNotCall);
              p.email = emails[0]?.email?.toLowerCase() ?? p.email; p.phone = mobile?.number ?? p.phone; p.landline = other?.number ?? p.landline;
              p.first = x.firstName ?? p.first; p.last = x.lastName ?? p.last; p.title = x.jobTitle ?? p.title; p.linkedin = x.linkedin ?? p.linkedin;
              p.city = x.city ?? p.city; p.state = x.state ?? p.state; p.country = x.country ?? p.country; p.iso2 = x.countryIso2 ?? p.iso2;
              if (x.company?.name) p.co.name = x.company.name; if (x.company?.domain) p.co.domain = domainOf(x.company.domain) || p.co.domain;
            });
          }
        }
        setStep("Checking who's already in your CRM");
        // by e-mail, LinkedIn, phone or name at the company (SQL 204); without it, by e-mail / LinkedIn as before
        const found = await matchPeople(people);
        const ex = new Map<string, string>();
        if (found) people.forEach((p) => { const k = found.get(p.key); if (k) ex.set(`k:${p.key}`, k.id); });
        if (!found) for (const part of chunks(people.map((p) => p.email).filter(Boolean) as string[], 200)) {
          const { data } = await supabase.from("contacts").select("id, email").in("email", part);
          ((data ?? []) as any[]).forEach((d) => ex.set(`e:${String(d.email).toLowerCase()}`, d.id));
        }
        if (!found) for (const part of chunks(people.map((p) => handleOf(p.linkedin)).filter(Boolean), 60)) {
          const { data } = await supabase.from("contacts").select("id, linkedin").or(part.map((h) => `linkedin.ilike.%${h}`).join(","));
          ((data ?? []) as any[]).forEach((d) => ex.set(`l:${handleOf(d.linkedin)}`, d.id));
        }
        setStep("Finding their companies");
        const coIds = await ensureCompanies(people.map((p) => ({ name: p.co.name, domain: p.co.domain })).filter((c) => c.name || c.domain), (n) => { res.companies += n; }, false, label);
        setStep("Saving the contacts");
        const batch = await startImportBatch("contact", label);
        const fresh: typeof people = [];
        const upd: { id: string; set: Record<string, any> }[] = [];
        people.forEach((p) => {
          const id = ex.get(`k:${p.key}`) || (p.email && ex.get(`e:${p.email}`)) || (handleOf(p.linkedin) && ex.get(`l:${handleOf(p.linkedin)}`));
          if (!id) { fresh.push(p); return; }
          res.existed++; ids.push(id);
          // already there: what you chose — fill their empty fields, replace with Lusha's data, or keep the CRM's
          const k = found?.get(p.key);
          if (k) { const set = patchFor(exMode, k.crm, diffOf(k, p), fileRec(p), {}); if (set) upd.push({ id: k.id, set }); }
        });
        if (upd.length) {
          setStep(upd.length === 1 ? "Updating 1 contact already in your CRM" : `Updating ${fmtN(upd.length)} contacts already in your CRM`);
          for (const part of chunks(upd, 6)) {
            const rs = await Promise.all(part.map((u) => supabase.from("contacts").update(u.set).eq("id", u.id)));
            rs.forEach((r) => { if (!r.error) res.updated++; });
          }
        }
        for (const part of chunks(fresh, 200)) {
          const rowsIn: Record<string, any>[] = part.map((p) => ({
            first_name: p.first || "—", last_name: p.last || null, position: p.title, email: p.email, phone: p.phone, landline: p.landline,
            linkedin: normalizeLinkedIn(p.linkedin ?? "") || null, city: p.city, province: p.state, country: matchCountry(p.iso2) ?? matchCountry(p.country),
            ...(batch ? { import_batch_id: batch } : {}),
          }));
          let r: any = await supabase.from("contacts").insert(rowsIn).select("id");
          if (r.error && /column/i.test(r.error.message)) r = await supabase.from("contacts").insert(rowsIn.map(({ province, landline, ...rest }) => rest)).select("id"); // eslint-disable-line @typescript-eslint/no-unused-vars
          if (r.error) { res.failed += part.length; setErr(r.error.message); continue; }
          const made = (r.data ?? []) as { id: string }[];
          res.made += made.length;
          const links = made.map((m, k) => { const c = part[k].co; const cid = (c.domain && coIds.get(`d:${c.domain}`)) || (c.name && coIds.get(`n:${c.name.toLowerCase()}`)) || null; return { contact_id: m.id, company_id: cid }; }).filter((l) => l.company_id);
          if (links.length) await supabase.from("company_contacts").insert(links);
          made.forEach((m) => ids.push(m.id));
        }
        await finishImportBatch(batch, res.made, res.updated);
      } else {
        const orgs = picked.filter((r): r is Org => !isPerson(r)).map((o) => ({ ...o }));
        const toReveal = orgs.filter((o) => o.lushaId);
        if (coFull && toReveal.length) {
          let n = 0;
          for (const part of chunks(toReveal, 100)) {
            setStep(`Getting the details · ${fmtN((n += part.length))} of ${fmtN(toReveal.length)}`);
            const r = await lushaReveal("companies", part.map((o) => o.lushaId!));
            if (r.error) throw new Error(r.error);
            const by = new Map(r.results.map((x) => [String(x.id), x as LushaCompany]));
            part.forEach((o) => {
              const x = by.get(o.lushaId!); if (!x) return;
              o.name = x.name ?? o.name; o.domain = domainOf(x.domain) || o.domain; o.linkedin = x.linkedin ?? o.linkedin;
              o.city = x.city ?? o.city; o.state = x.state ?? o.state; o.country = x.country ?? o.country; o.iso2 = x.countryIso2 ?? o.iso2;
            });
          }
        }
        setStep("Saving the companies");
        const items = orgs.map((o) => {
          const code = matchCountry(o.iso2) ?? matchCountry(o.country);
          return { name: o.name, domain: o.domain, extra: { linkedin: normalizeLinkedIn(o.linkedin ?? "") || null, city: o.city, province: o.state, country: code ? countryName(code) : o.country } };
        }).filter((c) => c.name);
        const coIds = await ensureCompanies(items, (n) => { res.companies += n; }, true, label);
        res.made = res.companies; res.existed = Math.max(0, items.length - res.made);
        items.forEach((c) => { const id = (c.domain && coIds.get(`d:${c.domain}`)) || coIds.get(`n:${c.name.toLowerCase()}`); if (id) ids.push(id); });
      }
      if (toList && ids.length) {
        setStep("Adding them to the list");
        let listId = toList, listName = lists.find((l) => l.id === toList)?.name ?? "";
        if (toList === "new") {
          listName = newList.trim() || `Lusha · ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`;
          const { data, error } = await supabase.from("marketing_lists").insert({ name: listName, description: src === "file" ? `Imported from Lusha (${file?.name ?? "export"})` : "Imported from Lusha", entity: kind, kind: "static", definition: { groups: [{ id: "g1", match: "all", conds: [] }], groupsMatch: "any", dealScope: "direct", who: "all" }, member_count: 0 }).select("id").single();
          if (error || !data) throw new Error(error?.message ?? "Couldn't make the list");
          listId = (data as any).id;
        }
        const col = kind === "contacts" ? "contact_id" : "company_id";
        const { data: cur } = await supabase.from("marketing_list_members").select(col).eq("list_id", listId);
        const have = new Set(((cur ?? []) as any[]).map((r) => r[col]));
        const add = [...new Set(ids)].filter((id) => !have.has(id));
        for (const part of chunks(add, 500)) await supabase.from("marketing_list_members").insert(part.map((id) => ({ list_id: listId, [col]: id })));
        await supabase.from("marketing_lists").update({ member_count: have.size + add.length, updated_at: new Date().toISOString() }).eq("id", listId);
        res.list = listName;
      }
      setDone(res);
      onImported?.();
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setBusy(null); setStep("");
      lushaStatus(true, true).then((s) => { if (s.credits) setCredits(s.credits.remaining); });
    }
  };

  const nSel = sel.size;
  /* the chosen people already in the CRM: by what, and what the import would fill or change on them */
  const selKnown = kind === "contacts" ? ([...sel.values()].filter((r) => isPerson(r) && knownP.has(r.key)) as Person[]) : [];
  const askBy = (["email", "linkedin", "phone", "name"] as Known["by"][]).map((b) => [b, selKnown.filter((p) => knownP.get(p.key)!.by === b).length] as const).filter(([, n]) => n > 0);
  const askD = selKnown.reduce((t, p) => { const d = diffOf(knownP.get(p.key)!, p); return { fill: t.fill + d.fill.length, change: t.change + d.change.length }; }, { fill: 0, change: 0 });
  const unrevealed = selKnown.some((p) => p.lushaId && !p.email);
  const askFx: Record<ExistingMode, string> = {
    fill: askD.fill === 1 ? "1 empty field gets Lusha's value" : askD.fill ? `${fmtN(askD.fill)} empty fields get Lusha's value` : unrevealed ? "Their empty e-mail and phone, after the reveal" : "No empty fields to fill",
    replace: askD.fill + askD.change === 1 ? "1 field takes Lusha's value" : askD.change ? `${fmtN(askD.fill + askD.change)} fields take Lusha's value (${fmtN(askD.change)} overwritten)` : askD.fill ? `${fmtN(askD.fill)} fields take Lusha's value` : unrevealed ? "Lusha's e-mail and phone, after the reveal" : "Nothing would change",
    keep: "Nothing changes — they're only added to the list (and not revealed)",
  };
  const ASK_L: Record<ExistingMode, string> = { fill: EXISTING_LABEL.fill, replace: "Replace with Lusha's data", keep: EXISTING_LABEL.keep };
  const per = src === "file" ? 100 : PAGE;
  const pages = total != null ? Math.max(1, Math.ceil(Math.min(total, 1000 * per) / per)) : null;
  const noun = (n: number) => (kind === "contacts" ? (n === 1 ? "person" : "people") : (n === 1 ? "company" : "companies"));
  const goPage = (pg: number) => { if (src === "file") setPage(pg); else void search(pg); };
  const lushaRevealCost = src !== "file" && kind === "contacts" && [...sel.values()].some((r) => (r as Person).lushaId);

  const onDrop = (e: RDragEvent) => { e.preventDefault(); setDrop(false); void readFile(e.dataTransfer.files?.[0]); };

  return createPortal(
    <div className="lup-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="lup" role="dialog" aria-modal="true" aria-label="Lusha" data-sel-modern="">
        <header className="lup-h">
          <span className="lup-brand"><LushaMark className="lup-logo" /><b>Lusha</b></span>
          <nav className="lup-tabs" role="tablist">
            {([["contacts", I.user, "Search people"], ["companies", I.building, "Search companies"], ["file", I.file, "From a Lusha export"]] as [LushaSource, string, string][]).map(([k, ic, l]) => (
              <button key={k} type="button" role="tab" aria-selected={src === k} className={src === k ? "is-on" : ""} onClick={() => switchSrc(k)} disabled={!!busy}><Ico d={ic} s={14} />{l}</button>
            ))}
          </nav>
          <span className="lup-h-r">
            {credits != null && <span className="lup-cred" title="Credits left on your Lusha plan"><Ico d={I.coin} s={14} /><b>{fmtN(credits)}</b>credits left</span>}
            <button type="button" className="lup-x" onClick={onClose} disabled={busy === "import"} aria-label="Close"><Ico d={I.x} s={16} /></button>
          </span>
        </header>

        {done ? (
          <div className="lup-done">
            <span className="lup-done-ico"><Ico d={I.check} s={32} /></span>
            <b>{done.made ? `${fmtN(done.made)} ${done.kind === "contacts" ? (done.made === 1 ? "contact" : "contacts") : (done.made === 1 ? "company" : "companies")} imported` : "Nothing new to import"}</b>
            <div className="lup-done-stats">
              <span><b>{fmtN(done.made)}</b>new</span>
              <span><b>{fmtN(done.existed)}</b>already there</span>
              {done.kind === "contacts" && done.updated > 0 && <span><b>{fmtN(done.updated)}</b>updated</span>}
              {done.kind === "contacts" && <span><b>{fmtN(done.companies)}</b>new companies</span>}
            </div>
            {done.list && <p>All of them are in the list <b>“{done.list}”</b>.</p>}
            {done.failed > 0 && <p className="is-err">{fmtN(done.failed)} couldn't be saved.</p>}
            <div className="lup-done-b">
              <button type="button" className="lup-ghost" onClick={() => { setDone(null); setSel(new Map()); setKnownP(new Map()); if (rows) void markKnown(rows); }}>Keep going</button>
              <button type="button" className="lup-go" onClick={onClose}>Done</button>
            </div>
          </div>
        ) : src === "file" && !file ? (
          <div className={`lup-drop ${drop ? "is-over" : ""}`} onDragOver={(e) => { e.preventDefault(); setDrop(true); }} onDragLeave={() => setDrop(false)} onDrop={onDrop}>
            <div className="lup-drop-card">
              <span className="lup-drop-ico"><Ico d={I.up} s={26} /></span>
              <b>Bring in what you picked in Lusha</b>
              <p>Lusha only syncs straight to Salesforce and HubSpot, so the way in is its export — drop it here.</p>
              <ol className="lup-steps">
                <li><i>1</i><span>In <b>Lusha</b>, open your list, saved search or table</span></li>
                <li><i>2</i><span>Select the people or companies → <b>Export</b> → <b>CSV</b></span></li>
                <li><i>3</i><span>Drop the file here — we match the columns for you</span></li>
              </ol>
              <button type="button" className="lup-go" onClick={() => fileIn.current?.click()} disabled={busy === "file"}><Ico d={I.file} />{busy === "file" ? "Reading…" : "Choose the file"}</button>
              <small>CSV or Excel · e-mails and phones come from the file, no credits used</small>
              {err && <div className="lup-err">{err}</div>}
            </div>
            <input ref={fileIn} type="file" accept=".csv,.tsv,.txt,.xlsx" hidden onChange={(e) => { void readFile(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
        ) : (
          <div className={`lup-b ${src === "file" ? "is-file" : ""}`}>
            {src !== "file" && (
              <form className="lup-f" onSubmit={(e) => void search(0, e)}>
                <div className="lup-f-top"><b>Filters</b>{active.length > 0 && <button type="button" onClick={() => setF(blankF())}>Clear all</button>}</div>
                <div className="lup-f-s">
                  {src === "contacts" ? (
                    <>
                      <Section icon={I.brief} label="Job title" hint="CFO, Head of finance…" picked={f.titles} {...sec("titles")}><Chips values={f.titles} onChange={(v) => set({ titles: v })} placeholder="Type a title, Enter" /></Section>
                      {opts.seniority.length > 0 && <Section icon={I.star} label="Seniority" picked={f.seniority.map((x) => opts.seniority.find((o) => o.id === x)?.name ?? x)} {...sec("seniority")}><Pills opts={opts.seniority} values={f.seniority} onChange={(v) => set({ seniority: v })} max={12} /></Section>}
                      {opts.departments.length > 0 && <Section icon={I.layers} label="Department" picked={f.departments} {...sec("departments")}><Pills opts={opts.departments.map((d) => ({ id: d.name, name: d.name }))} values={f.departments} onChange={(v) => set({ departments: v })} /></Section>}
                      <Section icon={I.pin} label="Location" hint="Any country" picked={f.countries} {...sec("countries")}><CountryPick values={f.countries} onChange={(v) => set({ countries: v })} opts={countryOpts} /></Section>
                      <Section icon={I.building} label="Company" hint="Name or website" picked={f.companies} {...sec("companies")}><Chips values={f.companies} onChange={(v) => set({ companies: v })} placeholder="Acme, acme.com…" /></Section>
                      <Section icon={I.grid} label="Company size" hint="Any size" picked={f.sizes.map((x) => `${x}`)} {...sec("sizes")}><Pills opts={SIZES.map((x) => ({ id: x.k, name: x.k }))} values={f.sizes} onChange={(v) => set({ sizes: v })} /></Section>
                      <Section icon={I.check} label="Contact data" hint="Must have…" picked={[f.hasEmail ? "Work e-mail" : "", f.hasPhone ? "Phone" : ""].filter(Boolean)} {...sec("data")}>
                        <div className="lup-pills">
                          <button type="button" className={f.hasEmail ? "is-on" : ""} onClick={() => set({ hasEmail: !f.hasEmail })}><Ico d={I.mail} s={12} />Work e-mail</button>
                          <button type="button" className={f.hasPhone ? "is-on" : ""} onClick={() => set({ hasPhone: !f.hasPhone })}><Ico d={I.phone} s={12} />Phone</button>
                        </div>
                      </Section>
                    </>
                  ) : (
                    <>
                      <Section icon={I.building} label="Name or website" hint="Acme, acme.com…" picked={f.companies} {...sec("companies")}><Chips values={f.companies} onChange={(v) => set({ companies: v })} placeholder="Acme, acme.com…" /></Section>
                      <Section icon={I.tag} label="Keywords" hint="What they do" picked={f.keywords} {...sec("keywords")}><Chips values={f.keywords} onChange={(v) => set({ keywords: v })} placeholder="consolidation, ERP…" /></Section>
                      <Section icon={I.pin} label="Location" hint="Any country" picked={f.countries} {...sec("countries")}><CountryPick values={f.countries} onChange={(v) => set({ countries: v })} opts={countryOpts} /></Section>
                      <Section icon={I.grid} label="Size" hint="Any size" picked={f.sizes} {...sec("sizes")}><Pills opts={SIZES.map((x) => ({ id: x.k, name: x.k }))} values={f.sizes} onChange={(v) => set({ sizes: v })} /></Section>
                    </>
                  )}
                </div>
                <div className="lup-f-go">
                  <button type="submit" className="lup-go" disabled={busy === "search" || !active.length}><Ico d={I.search} />{busy === "search" ? "Searching…" : src === "contacts" ? "Search people" : "Search companies"}</button>
                  <small>{active.length ? "A few credits per page of 25 results" : "Pick at least one filter"}</small>
                </div>
              </form>
            )}

            <section className="lup-r">
              {src === "file" && file && (
                <div className="lup-file">
                  <span className="lup-file-ico"><Ico d={I.file} s={16} /></span>
                  <span><b>{file.name}</b><em>{fmtN(rows?.length ?? 0)} {noun(rows?.length ?? 0)} · {kind === "contacts" ? `${fmtN((rows ?? []).filter((r) => (r as Person).email).length)} with e-mail` : `${fmtN((rows ?? []).filter((r) => (r as Org).domain).length)} with website`}{known.size ? ` · ${fmtN(known.size)} already in your CRM (unticked)` : ""}</em></span>
                  {pages != null && pages > 1 && kind === "contacts" && (
                    <span className="lup-pager">
                      <button type="button" disabled={page === 0} onClick={() => goPage(page - 1)} aria-label="Previous page"><Ico d={I.left} s={13} /></button>
                      <em>{page + 1} / {fmtN(pages)}</em>
                      <button type="button" disabled={page + 1 >= pages} onClick={() => goPage(page + 1)} aria-label="Next page"><Ico d={I.right} s={13} /></button>
                    </span>
                  )}
                  <button type="button" className="lup-ghost is-sm" onClick={() => { setFile(null); setRows(null); setSel(new Map()); setKnown(new Set()); }} disabled={!!busy}>Another file</button>
                </div>
              )}
              {(src !== "file" && (active.length > 0 || rows)) && (
                <div className="lup-rbar">
                  <div className="lup-act">{active.map((a) => <span key={a.k}>{a.label}<button type="button" onClick={a.drop} aria-label={`Remove ${a.label}`}><Ico d={I.x} s={10} /></button></span>)}</div>
                  {rows && total != null && <b className="lup-total">{fmtN(total)} <span>{noun(total)}</span></b>}
                  {rows && pages != null && pages > 1 && (
                    <span className="lup-pager">
                      <button type="button" disabled={busy === "search" || page === 0} onClick={() => goPage(page - 1)} aria-label="Previous page"><Ico d={I.left} s={13} /></button>
                      <em>{page + 1} / {fmtN(pages)}</em>
                      <button type="button" disabled={busy === "search" || page + 1 >= pages} onClick={() => goPage(page + 1)} aria-label="Next page"><Ico d={I.right} s={13} /></button>
                    </span>
                  )}
                </div>
              )}
              {err && src !== "file" && <div className="lup-err">{err}</div>}
              {err && src === "file" && file && <div className="lup-err">{err}</div>}
              {rows === null ? (
                <div className="lup-empty">
                  <span className="lup-empty-art"><span><Ico d={src === "contacts" ? I.user : I.building} s={22} /></span><span><Ico d={I.search} s={20} /></span><span><Ico d={I.down} s={20} /></span></span>
                  <b>{src === "contacts" ? "Who are you looking for?" : "Which companies are you after?"}</b>
                  <p>{src === "contacts" ? "Pick a title, a location, a company size… and search. You'll see names, titles and companies first — nothing is imported until you choose." : "Pick a location, a size or keywords and search. Tick the ones you want and import them."}</p>
                </div>
              ) : (
                <div className="lup-tbl">
                  <div className={`lup-row lup-th ${kind === "companies" ? "is-co" : ""}`}>
                    <button type="button" className={`lup-ck ${allOn ? "is-on" : ""}`} onClick={togAll} aria-label="Select this page" disabled={!pageOn.length}><Ico d={I.check} s={11} /></button>
                    <span>{kind === "contacts" ? "Person" : "Company"}</span>
                    <span>{kind === "contacts" ? "Company" : "Industry · size"}</span>
                    <span>Location</span>
                    <span className="lup-th-dp">{kind === "contacts" ? "E-mail · Phone" : src === "file" && pages != null && pages > 1 ? (
                      <span className="lup-pager">
                        <button type="button" disabled={page === 0} onClick={() => goPage(page - 1)} aria-label="Previous page"><Ico d={I.left} s={13} /></button>
                        <em>{page + 1} / {fmtN(pages)}</em>
                        <button type="button" disabled={page + 1 >= pages} onClick={() => goPage(page + 1)} aria-label="Next page"><Ico d={I.right} s={13} /></button>
                      </span>
                    ) : ""}</span>
                  </div>
                  <div className={`lup-list ${busy === "search" ? "is-wait" : ""} ${nSel ? "has-bar" : ""} ${selKnown.length ? "has-ask" : ""}`}>
                    {!shownRows.length && <div className="lup-none">Nothing matches — try fewer filters.</div>}
                    {shownRows.map((r, i) => {
                      const on = sel.has(r.key), there = known.has(r.key);
                      const rowProps = {
                        role: "button" as const, tabIndex: 0, style: { ["--i" as string]: Math.min(i, 14) } as CSSProperties,
                        onClick: () => !r.error && tog(r),
                        onKeyDown: (e: React.KeyboardEvent) => { if ((e.key === " " || e.key === "Enter") && !r.error) { e.preventDefault(); tog(r); } },
                      };
                      if (isPerson(r)) {
                        const nm = nameOf(r);
                        return (
                          <div key={r.key} {...rowProps} className={`lup-row ${on ? "is-on" : ""} ${r.error ? "is-off" : ""}`}>
                            <span className={`lup-ck ${on ? "is-on" : ""}`}><Ico d={I.check} s={11} /></span>
                            <span className="lup-who"><Logo domain={r.co.domain} label={r.co.name || nm} /><span><b>{nm}{there && <em className="lup-tag" title={knownP.get(r.key) ? `Found by ${FOUND_BY[knownP.get(r.key)!.by]}` : undefined}>In your CRM</em>}</b><small>{r.title || "—"}</small></span></span>
                            <span className="lup-cell"><b>{r.co.name || "—"}</b><small>{[r.co.industry, r.co.domain].filter(Boolean).join(" · ")}</small></span>
                            <span className="lup-cell is-loc">{flag(r.iso2) && <i className="lup-flag">{flag(r.iso2)}</i>}<span><b>{r.city || r.country || "—"}</b>{r.city && r.country && <small>{r.country}</small>}</span></span>
                            <span className="lup-has">
                              <span className="lup-dps"><Dp kind="mail" state={r.emailState} note={r.emailNote} value={r.email} /><Dp kind="phone" state={r.phoneState} note={r.phoneNote} value={r.phone ?? r.landline} /></span>
                              {r.linkedin && <a href={/^https?:/.test(r.linkedin) ? r.linkedin : `https://${r.linkedin}`} target="_blank" rel="noreferrer" className="is-li" onClick={(e) => e.stopPropagation()} title="LinkedIn"><Ico d={I.li} s={11} /></a>}
                            </span>
                          </div>
                        );
                      }
                      return (
                        <div key={r.key} {...rowProps} className={`lup-row is-co ${on ? "is-on" : ""} ${r.error ? "is-off" : ""}`}>
                          <span className={`lup-ck ${on ? "is-on" : ""}`}><Ico d={I.check} s={11} /></span>
                          <span className="lup-who"><Logo domain={r.domain} src={r.logo} label={r.name || "?"} /><span><b>{r.name || "—"}{there && <em className="lup-tag">In your CRM</em>}</b><small>{r.domain || "—"}</small></span></span>
                          <span className="lup-cell"><b>{r.industry || "—"}</b><small>{r.employees ? `${r.employees} employees` : ""}</small></span>
                          <span className="lup-cell is-loc">{flag(r.iso2) && <i className="lup-flag">{flag(r.iso2)}</i>}<span><b>{r.city || r.country || "—"}</b>{r.city && r.country && <small>{r.country}</small>}</span></span>
                          <span className="lup-has">{r.linkedin && <a href={/^https?:/.test(r.linkedin) ? r.linkedin : `https://${r.linkedin}`} target="_blank" rel="noreferrer" className="is-li" onClick={(e) => e.stopPropagation()} title="LinkedIn"><Ico d={I.li} s={11} /></a>}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {selKnown.length > 0 && !busy && (
                <div className="lup-ask" role="group" aria-label="Already in your CRM">
                  <span className="lup-ask-ico" aria-hidden="true">!</span>
                  <div className="lup-ask-t">
                    <b>{selKnown.length === 1 ? "1 of them is already in your CRM" : `${fmtN(selKnown.length)} of them are already in your CRM`}</b>
                    <small>{`Found by ${askBy.map(([b, n]) => `${FOUND_BY[b]} ${fmtN(n)}`).join(" · ")} — what should the import do with their data?`}</small>
                  </div>
                  <div className="lup-ask-o" role="radiogroup" aria-label="What to do with them">
                    {(["fill", "replace", "keep"] as ExistingMode[]).map((m) => (
                      <button key={m} type="button" role="radio" aria-checked={exMode === m} className={`${exMode === m ? "is-on" : ""} ${m === "replace" ? "is-strong" : ""}`} onClick={() => setExMode(m)} title={askFx[m]}>
                        <i aria-hidden="true" /><span><b>{ASK_L[m]}{m === "fill" && <em>recommended</em>}</b><small>{askFx[m]}</small></span>
                      </button>
                    ))}
                  </div>
                  <button type="button" className="lup-ask-out" onClick={() => setSel((cur) => { const n = new Map(cur); selKnown.forEach((p) => n.delete(p.key)); return n; })}>Leave them out</button>
                </div>
              )}
              {nSel > 0 && (
                <div className="lup-bar">
                  <span className="lup-bar-n"><b>{fmtN(nSel)}</b><span>{noun(nSel)}<br /><button type="button" onClick={() => setSel(new Map())} disabled={!!busy}>clear</button></span></span>
                  {lushaRevealCost && (
                    <span className="lup-bar-o" title="Revealed with Lusha credits, only for these people">
                      <label className={revEmail ? "is-on" : ""}><input type="checkbox" checked={revEmail} onChange={(e) => setRevEmail(e.target.checked)} disabled={!!busy} /><Ico d={I.mail} s={12} />E-mails</label>
                      <label className={revPhone ? "is-on" : ""}><input type="checkbox" checked={revPhone} onChange={(e) => setRevPhone(e.target.checked)} disabled={!!busy} /><Ico d={I.phone} s={12} />Phones</label>
                    </span>
                  )}
                  {src === "companies" && (
                    <span className="lup-bar-o"><label className={coFull ? "is-on" : ""}><input type="checkbox" checked={coFull} onChange={(e) => setCoFull(e.target.checked)} disabled={!!busy} />Full details</label></span>
                  )}
                  <span className="lup-bar-l">
                    <Ico d={I.list} s={14} />
                    <Select size="sm" className="lup-sel" value={toList} onChange={setToList} disabled={!!busy} aria-label="Add them to a Marketing list"
                      options={[{ value: "", label: "No Marketing list" }, { value: "new", label: "A new list…", hint: "Static" }, ...lists.map((l) => ({ value: l.id, label: l.name, hint: "List" }))]} />
                    {toList === "new" && <input value={newList} onChange={(e) => setNewList(e.target.value)} placeholder="List name" disabled={!!busy} />}
                  </span>
                  <button type="button" className="lup-go" onClick={() => void doImport()} disabled={!!busy}>
                    <Ico d={I.down} />{busy === "import" ? (step || "Importing…") : `Import ${fmtN(nSel)}`}
                  </button>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Companies found by website or name, the others created; keys "d:<domain>" and "n:<lower name>" → id. */
async function ensureCompanies(items: { name: string | null; domain: string | null; extra?: Record<string, any> }[], onMade: (n: number) => void, full: boolean, label: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const uniq = new Map<string, { name: string | null; domain: string | null; extra?: Record<string, any> }>();
  items.forEach((c) => { const k = c.domain ? `d:${c.domain}` : `n:${(c.name ?? "").toLowerCase()}`; if (!uniq.has(k)) uniq.set(k, c); });
  const list = [...uniq.values()];
  const doms = list.map((c) => c.domain).filter((d): d is string => !!d && /^[\w.-]+$/.test(d));
  const names = list.map((c) => c.name).filter((n): n is string => !!n);
  for (const part of chunks(doms, 40)) {
    const { data } = await supabase.from("companies").select("id, website").or(part.map((d) => `website.ilike.%${d}%`).join(","));
    ((data ?? []) as any[]).forEach((r) => { const d = domainOf(r.website); if (d && !out.has(`d:${d}`)) out.set(`d:${d}`, r.id); });
  }
  for (const part of chunks(names, 200)) {
    const { data } = await supabase.from("companies").select("id, name").in("name", part);
    ((data ?? []) as any[]).forEach((r) => { const k = `n:${String(r.name).toLowerCase()}`; if (!out.has(k)) out.set(k, r.id); });
  }
  const missing = list.filter((c) => !((c.domain && out.has(`d:${c.domain}`)) || (c.name && out.has(`n:${c.name.toLowerCase()}`))) && c.name);
  if (missing.length) {
    const batch = await startImportBatch("company", label);
    let made = 0;
    for (const part of chunks(missing, 200)) {
      const rowsIn = part.map((c) => ({ name: c.name, website: c.domain, ...(full && c.extra ? c.extra : {}), ...(batch ? { import_batch_id: batch } : {}) }));
      let r: any = await supabase.from("companies").insert(rowsIn).select("id");
      if (r.error && /column/i.test(r.error.message)) r = await supabase.from("companies").insert(part.map((c) => ({ name: c.name, website: c.domain }))).select("id");
      if (r.error) continue;
      ((r.data ?? []) as { id: string }[]).forEach((m, k) => {
        const c = part[k]; made++;
        if (c.domain) out.set(`d:${c.domain}`, m.id);
        if (c.name) out.set(`n:${c.name.toLowerCase()}`, m.id);
      });
    }
    onMade(made);
    await finishImportBatch(batch, made, 0);
  }
  list.forEach((c) => { if (c.domain && c.name && out.has(`d:${c.domain}`) && !out.has(`n:${c.name.toLowerCase()}`)) out.set(`n:${c.name.toLowerCase()}`, out.get(`d:${c.domain}`)!); });
  return out;
}
