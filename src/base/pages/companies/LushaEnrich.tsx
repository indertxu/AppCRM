/* =====================================================================
   Lusha in the Contact and Company panels: "Lusha" in the header tiles asks Lusha
   for the person / company, then shows what it found next to what you have.
   Tick what to bring in — it fills the form; you save as usual.
   ===================================================================== */
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { LUSHA_LOGOS, lushaCompany, lushaContact, lushaStatus, type LushaCompany, type LushaContact } from "../../../components/api/lusha";
import { countryLabel, countryName, matchCountry, normalizeLinkedIn } from "../contacts/contactProfile";
import "./LushaEnrich.css";

/** Lusha's official logo (from lusha.com), "Lu" while it loads or if it can't. */
export function LushaMark({ className = "" }: { className?: string }) {
  const [i, setI] = useState(0);
  return (
    <span className={`lu-mark ${className}`} aria-label="Lusha">
      {i < LUSHA_LOGOS.length ? <img src={LUSHA_LOGOS[i]} alt="" onError={() => setI((n) => n + 1)} /> : <b>Lu</b>}
    </span>
  );
}

/** Is Lusha connected for this company? (read once per session) */
export function useLushaOn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => { let alive = true; void lushaStatus().then((s) => { if (alive) setOn(!!s.connected); }); return () => { alive = false; }; }, []);
  return on;
}

type Opt = { value: string; label: string; hint?: string };
type Row = { key: string; label: string; current: string; opts: Opt[]; patch: (v: string) => Record<string, unknown> };

const s = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));
const domainOf = (v: unknown) => s(v).toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:]/)[0];
const PHONE_T: Record<string, string> = { mobile: "Mobile", direct: "Direct", work: "Work", unknown: "Phone" };
const EMAIL_T: Record<string, string> = { work: "Work", private: "Personal", unknown: "E-mail" };
const money = (n: number) => (n >= 1e9 ? `${Math.round(n / 1e8) / 10}B` : n >= 1e6 ? `${Math.round(n / 1e5) / 10}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

export type LushaContactIn = { first_name?: string | null; last_name?: string | null; email?: string | null; phone?: string | null; landline?: string | null; position?: string | null; linkedin?: string | null; city?: string | null; province?: string | null; country?: string | null };
export type LushaCompanyIn = { name?: string | null; website?: string | null; email?: string | null; linkedin?: string | null; city?: string | null; province?: string | null; country?: string | null; postal_code?: string | null; notes?: string | null; landline?: string | null };

function contactRows(c: LushaContactIn, l: LushaContact): Row[] {
  const rows: Row[] = [];
  const one = (key: string, label: string, current: unknown, value: unknown, patch: (v: string) => Record<string, unknown>, hint?: string) => {
    const v = s(value); if (!v) return;
    rows.push({ key, label, current: s(current), opts: [{ value: v, label: v, hint }], patch });
  };
  if (!s(c.first_name) || !s(c.last_name)) {
    one("first_name", "First name", c.first_name, l.firstName, (v) => ({ first_name: v }));
    one("last_name", "Last name", c.last_name, l.lastName, (v) => ({ last_name: v }));
  }
  const emails = [...l.emails].sort((a, b) => (a.type === "work" ? -1 : 0) - (b.type === "work" ? -1 : 0));
  if (emails.length) rows.push({ key: "email", label: "E-mail", current: s(c.email), opts: emails.map((e) => ({ value: e.email, label: e.email, hint: [EMAIL_T[e.type] ?? e.type, e.confidence].filter(Boolean).join(" · ") })), patch: (v) => ({ email: v }) });
  const mob = l.phones.filter((p) => p.type === "mobile");
  const land = l.phones.filter((p) => p.type !== "mobile");
  if (mob.length) rows.push({ key: "phone", label: "Mobile", current: s(c.phone), opts: mob.map((p) => ({ value: p.number, label: p.number, hint: `${PHONE_T[p.type] ?? p.type}${p.doNotCall ? " · do not call" : ""}` })), patch: (v) => ({ phone: v }) });
  if (land.length) rows.push({ key: "landline", label: "Telephone", current: s(c.landline), opts: land.map((p) => ({ value: p.number, label: p.number, hint: `${PHONE_T[p.type] ?? p.type}${p.doNotCall ? " · do not call" : ""}` })), patch: (v) => ({ landline: v }) });
  one("position", "Job title", c.position, l.jobTitle, (v) => ({ position: v }), [l.seniority, ...(l.departments ?? [])].filter(Boolean).join(" · ") || undefined);
  if (l.linkedin) one("linkedin", "LinkedIn", c.linkedin, normalizeLinkedIn(l.linkedin), (v) => ({ linkedin: v }));
  one("city", "City", c.city, l.city, (v) => ({ city: v }));
  one("province", "Province", c.province, l.state, (v) => ({ province: v }));
  const code = matchCountry(l.countryIso2) ?? matchCountry(l.country);
  if (code) rows.push({ key: "country", label: "Country", current: c.country ? countryLabel(c.country) : "", opts: [{ value: code, label: countryName(code) }], patch: (v) => ({ country: v }) });
  return rows;
}

function companyRows(c: LushaCompanyIn, l: LushaCompany): Row[] {
  const rows: Row[] = [];
  const one = (key: string, label: string, current: unknown, value: unknown, patch: (v: string) => Record<string, unknown>, hint?: string) => {
    const v = s(value); if (!v) return;
    rows.push({ key, label, current: s(current), opts: [{ value: v, label: v, hint }], patch });
  };
  if (l.domain) one("website", "Website", c.website, `https://${domainOf(l.domain)}`, (v) => ({ website: v }));
  if (l.linkedin) one("linkedin", "LinkedIn", c.linkedin, normalizeLinkedIn(l.linkedin), (v) => ({ linkedin: v }));
  one("city", "City", c.city, l.city, (v) => ({ city: v }));
  one("province", "Province", c.province, l.state, (v) => ({ province: v }));
  one("postal_code", "Postal code", c.postal_code, l.postalCode, (v) => ({ postal_code: v }));
  const code = matchCountry(l.countryIso2) ?? matchCountry(l.country);
  if (code) rows.push({ key: "country", label: "Country", current: s(c.country), opts: [{ value: countryName(code), label: countryName(code) }], patch: (v) => ({ country: v }) });
  // the profile: one line added to the notes
  const facts = [
    l.industry && `Industry: ${[l.industry, l.subIndustry].filter(Boolean).join(" › ")}`,
    l.employees && `Employees: ${l.employees}`,
    l.revenue && (l.revenue.min != null || l.revenue.max != null) && `Revenue: ${l.revenue.min != null ? money(l.revenue.min) : "?"}–${l.revenue.max != null ? money(l.revenue.max) : "?"}`,
    l.founded && `Founded: ${l.founded}`,
  ].filter(Boolean) as string[];
  const line = [facts.join(" · "), s(l.description)].filter(Boolean).join("\n");
  if (line) rows.push({ key: "notes", label: "Notes", current: s(c.notes), opts: [{ value: line, label: line, hint: "Added under the notes you have" }], patch: (v) => ({ notes: [s(c.notes), `Lusha — ${v}`].filter(Boolean).join("\n\n") }) });
  return rows;
}

/** The "Lusha" tile's window: asks once, then you tick what to bring in. */
export function LushaReview({ kind, record, companyName, companyWebsite, onApply, onClose }: {
  kind: "contact" | "company";
  record: LushaContactIn | LushaCompanyIn;
  /** contact: its (first) company, to find the person by name */
  companyName?: string | null; companyWebsite?: string | null;
  onApply: (patch: Record<string, unknown>) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<{ loading: true } | { loading: false; error?: string; rows: Row[]; who?: string; sub?: string }>({ loading: true });
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [pick, setPick] = useState<Record<string, string>>({});

  useEffect(() => {
    let alive = true;
    (async () => {
      if (kind === "contact") {
        const c = record as LushaContactIn;
        const r = await lushaContact({ email: c.email, linkedinUrl: c.linkedin, firstName: c.first_name, lastName: c.last_name, companyName, companyDomain: domainOf(companyWebsite) || (c.email && !/@(gmail|hotmail|outlook|yahoo|icloud|live)\./i.test(c.email) ? c.email.split("@")[1] : null) });
        if (!alive) return;
        if (r.error || !r.contact) { setState({ loading: false, error: r.error ?? r.reason ?? "Lusha has no profile for this person.", rows: [] }); return; }
        const rows = contactRows(c, r.contact);
        setState({ loading: false, rows, who: r.contact.fullName ?? [r.contact.firstName, r.contact.lastName].filter(Boolean).join(" "), sub: [r.contact.jobTitle, r.contact.company?.name].filter(Boolean).join(" · ") });
        setOn(Object.fromEntries(rows.map((x) => [x.key, !x.current])));
        setPick(Object.fromEntries(rows.map((x) => [x.key, x.opts[0].value])));
      } else {
        const c = record as LushaCompanyIn;
        const domain = domainOf(c.website) || (c.email ? c.email.split("@")[1] : "");
        const r = await lushaCompany({ domain: domain || null, name: c.name });
        if (!alive) return;
        if (r.error || !r.company) { setState({ loading: false, error: r.error ?? r.reason ?? "Lusha has no profile for this company.", rows: [] }); return; }
        const rows = companyRows(c, r.company);
        setState({ loading: false, rows, who: r.company.name ?? c.name ?? "", sub: [r.company.industry, r.company.employees && `${r.company.employees} employees`, r.company.domain].filter(Boolean).join(" · ") });
        setOn(Object.fromEntries(rows.map((x) => [x.key, x.key === "notes" ? false : !x.current])));
        setPick(Object.fromEntries(rows.map((x) => [x.key, x.opts[0].value])));
      }
    })();
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc closes this window only, not the panel under it
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true);
  }, [onClose]);

  const rows = state.loading ? [] : state.rows;
  const picked = useMemo(() => rows.filter((r) => on[r.key] && pick[r.key] !== r.current), [rows, on, pick]);
  const apply = () => {
    const patch = picked.reduce((acc, r) => ({ ...acc, ...r.patch(pick[r.key]) }), {} as Record<string, unknown>);
    onApply(patch); onClose();
  };

  return createPortal(
    <div className="lu-back" onMouseDown={onClose}>
      <div className="lu" role="dialog" aria-modal="true" aria-label="Lusha" onMouseDown={(e) => e.stopPropagation()}>
        <header className="lu-h">
          <LushaMark className="lu-logo" />
          <div className="lu-h-t">
            <small>Lusha</small>
            <b>{state.loading ? `Looking up the ${kind}…` : state.error ? "Nothing to bring in" : state.who || "Found"}</b>
            {!state.loading && !state.error && state.sub && <em>{state.sub}</em>}
          </div>
          <button type="button" className="lu-x" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="lu-b">
          {state.loading ? (
            <div className="lu-wait"><span className="lu-spin" />Asking Lusha — a found profile uses Lusha credits.</div>
          ) : state.error ? (
            <p className="lu-err">{state.error}</p>
          ) : !rows.length ? (
            <p className="lu-err">Lusha found them, but has nothing you don't already have.</p>
          ) : (
            <>
              <p className="lu-hint">Tick what to bring in — empty fields are ticked for you. Then save as usual.</p>
              <div className="lu-rows">
                {rows.map((r) => {
                  const same = pick[r.key] === r.current;
                  return (
                    <div key={r.key} className={`lu-row ${on[r.key] && !same ? "is-on" : ""} ${same ? "is-same" : ""}`}>
                      <button type="button" className="lu-ck" role="checkbox" aria-checked={!!on[r.key] && !same} disabled={same} onClick={() => setOn((o) => ({ ...o, [r.key]: !o[r.key] }))} aria-label={`Bring in ${r.label}`}>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5L20 7" /></svg>
                      </button>
                      <span className="lu-l">{r.label}</span>
                      <span className="lu-v">
                        {r.opts.length > 1 ? (
                          <span className="lu-opts">
                            {r.opts.map((o) => (
                              <button key={o.value} type="button" className={pick[r.key] === o.value ? "is-on" : ""} onClick={() => { setPick((p) => ({ ...p, [r.key]: o.value })); setOn((x) => ({ ...x, [r.key]: true })); }} title={o.hint}>
                                <b>{o.label}</b>{o.hint && <small>{o.hint}</small>}
                              </button>
                            ))}
                          </span>
                        ) : (
                          <span className={`lu-new ${r.key === "notes" ? "is-long" : ""}`}><b>{r.opts[0].label}</b>{r.opts[0].hint && <small>{r.opts[0].hint}</small>}</span>
                        )}
                        {r.current && r.key !== "notes" && <span className="lu-cur">{same ? "Already the same" : <>Now: <s>{r.current}</s></>}</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
        <footer className="lu-f">
          <span>{!state.loading && !state.error && rows.length ? `${picked.length} of ${rows.length} ticked` : ""}</span>
          <button type="button" className="lu-cancel" onClick={onClose}>{state.loading ? "Cancel" : "Close"}</button>
          {!state.loading && !state.error && rows.length > 0 && <button type="button" className="lu-go" disabled={!picked.length} onClick={apply}>Bring in {picked.length || ""}</button>}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
