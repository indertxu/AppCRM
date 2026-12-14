/* =====================================================================
   Maya › Privacy (Base, SQL 212, 2026-12-14) — what the GDPR and the LSSI ask of cold e-mail, in one page:
     · who is responsible (controller) — shown in the art. 14 line of every e-mail and on the person's page (/d/<send>)
     · the art. 14 line on / off (who writes, why, where the address came from, a link to see, download, erase, object)
     · how long prospects are kept (erased by themselves after N months without a reply; off until switched on)
     · who never gets an e-mail: personal addresses, people without a company, countries, sources, and countries where
       only consent or an existing relationship allows it (LSSI art. 21 in Spain) — checked before every send
     · consents (who said yes or has a contract), the legitimate-interest assessment of each campaign, and the log of
       requests (access, erasure, objection, retention)
   A help, not legal advice: the page says so.
   ===================================================================== */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../../../components/api/supabase";
import Select from "../../../../framework/Select";
import { AGENT } from "./MkAgent";
import { fmtN, type GrowWorld } from "./grow";
import "./MkGrow.css";
import "./MkPrivacy.css";

const P = (d: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const I = {
  shield: P(<><path d="M12 3l8 3v6c0 4.6-3.4 8.4-8 9-4.6-.6-8-4.4-8-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>),
  user: P(<><circle cx="12" cy="8" r="4" /><path d="M4 20c1.5-3.5 4.4-5 8-5s6.5 1.5 8 5" /></>),
  mail: P(<><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M4 7l8 6 8-6" /></>),
  clock: P(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
  stop: P(<><circle cx="12" cy="12" r="9" /><path d="M6 6l12 12" /></>),
  ok: P(<path d="M5 12.5l4.5 4.5L19 7.5" />),
  x: P(<path d="M6 6l12 12M18 6L6 18" />),
  plus: P(<path d="M12 5v14M5 12h14" />),
  scale: P(<><path d="M12 4v16M5 20h14M6 8h12" /><path d="M6 8l-3 6a3 3 0 0 0 6 0zM18 8l-3 6a3 3 0 0 0 6 0z" /></>),
  list: P(<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />),
  globe: P(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9S14.5 18.5 12 21c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z" /></>),
  minus: P(<path d="M5 12h14" />),
  building: P(<><path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M3 21h18" /><path d="M8 7h4M8 11h4M8 15h4" /></>),
  pin: P(<><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>),
  at: P(<><circle cx="12" cy="12" r="4" /><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" /></>),
  link: P(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>),
  search: P(<><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></>),
  trash: P(<><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></>),
  down: P(<><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></>),
  chev: P(<path d="M9 6l6 6-6 6" />),
  warn: P(<><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17h.01" /></>),
};
const flag = (k: string) => (/^[A-Z]{2}$/.test(k) ? String.fromCodePoint(...[...k].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "");

export interface PrivacyRow {
  tenant_id?: string; controller_name: string | null; controller_address: string | null; privacy_email: string | null; dpo_email: string | null; policy_url: string | null; app_url: string | null;
  notice_on: boolean; retention_on: boolean; retention_months: number;
  block_countries: string[]; consent_countries: string[]; contract_types: string[]; block_sources: string[];
  block_personal: boolean; block_no_company: boolean; last_retention: { at: string; prospects: number; contacts: number } | null;
}
const blankPv = (): PrivacyRow => ({ controller_name: null, controller_address: null, privacy_email: null, dpo_email: null, policy_url: null, app_url: null, notice_on: true, retention_on: false, retention_months: 12,
  block_countries: [], consent_countries: [], contract_types: [], block_sources: [], block_personal: true, block_no_company: false, last_retention: null });
const COUNTRIES = ["ES", "PT", "FR", "IT", "DE", "NL", "BE", "LU", "IE", "GB", "DK", "SE", "NO", "FI", "AT", "CH", "PL", "CZ", "GR", "RO", "US", "CA", "MX", "CO", "AR", "CL", "PE", "BR", "UY", "AE"];
const cName = (k: string) => { try { return new Intl.DisplayNames(["en"], { type: "region" }).of(k) ?? k; } catch { return k; } };
const SOURCES: [string, string][] = [["lusha", "Lusha"], ["apollo", "Apollo"], ["hunter", "Hunter"]];

/* ================================================================== the legitimate-interest assessment of one campaign */
export interface Lia { id?: string; series_id: string; answers: Record<string, string>; status: "draft" | "approved" | "rejected"; approved_name?: string | null; approved_at?: string | null }
const LIA_Q: { k: string; t: string; h: string }[] = [
  { k: "purpose", t: "Purpose — what is the interest?", h: "What you want to achieve and who benefits (you, the people you write to)." },
  { k: "necessity", t: "Necessity — is this e-mail needed for it?", h: "Why an e-mail to these roles, and why less intrusive ways wouldn't do." },
  { k: "expect", t: "Would they expect it?", h: "Their role, their company's activity, how the address was found (a professional one, for a professional matter)." },
  { k: "impact", t: "Impact on them", h: "What it costs them (a read, an unwanted e-mail) and any risk." },
  { k: "outcome", t: "Conclusion", h: "Why your interest isn't overridden by theirs, with the safeguards below." },
];
function liaSeed(c: { name: string; maya?: any }, company: string, es: boolean): Record<string, string> {
  const goals = (c.maya?.goals ?? []) as string[];
  const g = goals.includes("demo") ? (es ? "ofrecer una demostración" : "offer a demo") : goals.includes("buy") ? (es ? "presentar nuestra oferta" : "present our offer") : (es ? "iniciar una conversación comercial" : "start a business conversation");
  return es ? {
    purpose: `${company} quiere ${g} a responsables de empresas a las que su servicio puede ser útil (campaña «${c.name}»). Interés: desarrollar su negocio; beneficio para el destinatario: conocer una solución relevante para su puesto.`,
    necessity: "El correo profesional es el canal menos intrusivo para presentarse a un responsable concreto. Se escribe solo a cargos relacionados con el servicio, con pocos envíos y la posibilidad de darse de baja en cada uno.",
    expect: "Son direcciones profesionales de personas en puestos directamente relacionados con el servicio; un contacto sobre un asunto profesional es algo que pueden esperar razonablemente en su puesto.",
    impact: "Leer un correo breve. No se tratan datos sensibles ni se toman decisiones que les afecten. Riesgo bajo.",
    outcome: "El interés de la empresa no queda superado por los derechos de los destinatarios, con las garantías indicadas: aviso del art. 14 en cada correo, baja y borrado en un clic, plazo de conservación y exclusiones.",
  } : {
    purpose: `${company} wants to ${g} to decision-makers at companies its service can help (campaign “${c.name}”). Interest: growing the business; benefit to the recipient: learning about a solution relevant to their role.`,
    necessity: "A business e-mail is the least intrusive way to introduce yourself to a specific decision-maker. Only roles related to the service are written to, with few e-mails and an unsubscribe in each.",
    expect: "These are professional addresses of people in roles directly related to the service; a contact about a professional matter is something they can reasonably expect in their role.",
    impact: "Reading a short e-mail. No sensitive data is processed and no decisions are made about them. Low risk.",
    outcome: "The company's interest is not overridden by the recipients' rights, given the safeguards listed: art. 14 notice in each e-mail, one-click unsubscribe and erasure, a retention period and exclusions.",
  };
}
export function LiaModal({ series, company, pv, onClose, onSaved }: {
  series: { id: string; name: string; lang?: string | null; maya?: any }; company: string; pv: PrivacyRow | null; onClose: () => void; onSaved: (l: Lia) => void;
}) {
  const [l, setL] = useState<Lia | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const es = (series.lang ?? "es").startsWith("es");
  useEffect(() => {
    void supabase.from("mk_lia").select("*").eq("series_id", series.id).maybeSingle().then(({ data }) => {
      const seed = liaSeed(series, company, es), got = data as Lia | null;
      // what isn't written yet comes from the campaign
      setL(got ? { ...got, answers: { ...seed, ...Object.fromEntries(Object.entries(got.answers ?? {}).filter(([, v]) => String(v ?? "").trim())) } } : { series_id: series.id, answers: seed, status: "draft" });
      setName(String((data as any)?.approved_name ?? ""));
    });
  }, [series.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const safe: [boolean, string][] = [
    [pv?.notice_on !== false, "Art. 14 notice in every e-mail (who, why, where the address came from, a link to their data)"],
    [true, "Unsubscribe link in every e-mail, honoured across all campaigns"],
    [true, "One-click page to see, download or erase their data"],
    [!!pv?.retention_on, pv?.retention_on ? `Prospects without a reply erased after ${pv.retention_months} months` : "Retention period (switch it on in Privacy)"],
    [pv?.block_personal !== false, "No personal addresses (Gmail, Hotmail…)"],
    [!!pv && pv.consent_countries.length > 0, pv?.consent_countries.length ? `Consent or relationship required in ${pv.consent_countries.join(", ")}` : "Countries that need consent (set them in Privacy)"],
  ];
  const save = async (status: Lia["status"]) => {
    if (!l) return;
    if (status === "approved" && !name.trim()) return;
    setBusy(true);
    const { data: u } = await supabase.auth.getUser();
    const row = { series_id: series.id, answers: l.answers, status, approved_name: status === "approved" ? name.trim() : null, approved_by: status === "approved" ? u?.user?.id ?? null : null, approved_at: status === "approved" ? new Date().toISOString() : null, updated_at: new Date().toISOString() };
    const { data, error } = await supabase.from("mk_lia").upsert(row, { onConflict: "tenant_id,series_id" }).select("*").single();
    setBusy(false);
    if (error) { window.alert(error.message); return; }
    onSaved(data as Lia);
  };
  const done = l ? LIA_Q.filter((q) => String(l.answers[q.k] ?? "").trim()).length : 0;
  return createPortal(
    <div className="mpv-modal" role="dialog" aria-modal="true" aria-label="Legitimate interest assessment" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mpv-dlg">
        <header>
          <i>{I.scale}</i>
          <span><small>Legitimate interest assessment</small><b>{series.name}</b></span>
          {l?.status === "approved" ? <u className="is-ok">{I.ok}{`Approved${l.approved_at ? ` · ${new Date(l.approved_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}`}</u>
            : l && <u className="is-prog"><s style={{ ["--p" as string]: `${(done / LIA_Q.length) * 100}%` }} />{`${done} / ${LIA_Q.length}`}</u>}
          <button type="button" className="mpv-x" onClick={onClose} aria-label="Close">{I.x}</button>
        </header>
        {!l ? <div className="mpv-load"><span className="mg-spin" /></div> : (
          <div className="mpv-dlg-b">
            <p className="mpv-note"><i>{I.shield}</i><span>{`The three-part test (purpose, necessity, balance) that lets you write to people who didn't ask, under GDPR art. 6.1.f. ${AGENT.name} filled it in from the campaign — read it, change what isn't true, and approve it with your name.`}</span></p>
            <ol className="mpv-qs">
              {LIA_Q.map((q, i) => (
                <li key={q.k} className={`mpv-q ${String(l.answers[q.k] ?? "").trim() ? "is-done" : ""}`} style={{ animationDelay: `${0.04 * i}s` }}>
                  <i aria-hidden="true">{String(l.answers[q.k] ?? "").trim() ? I.ok : i + 1}</i>
                  <label>
                    <span><b>{q.t}</b><em>{q.h}</em></span>
                    <textarea rows={3} value={l.answers[q.k] ?? ""} onChange={(e) => setL({ ...l, answers: { ...l.answers, [q.k]: e.target.value } })} />
                  </label>
                </li>
              ))}
            </ol>
            <div className="mpv-safe">
              <b>Safeguards in place</b>
              <div>{safe.map(([on, t]) => <span key={t} className={on ? "is-on" : ""}><i>{on ? I.ok : I.minus}</i>{t}</span>)}</div>
            </div>
          </div>
        )}
        <footer>
          <label className="mpv-sign"><span>Approved by</span><span className="mpv-in"><i>{I.user}</i><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name and role" /></span></label>
          <button type="button" className="mpv-b" disabled={busy || !l} onClick={() => void save("draft")}>Save draft</button>
          <button type="button" className="mpv-b is-main" disabled={busy || !l || !name.trim()} onClick={() => void save("approved")} title={!name.trim() ? "Write who approves it" : undefined}>{I.ok}Approve</button>
        </footer>
      </div>
    </div>, document.body);
}

/* ================================================================== the page */
type Camp = { id: string; name: string; status: string; lang?: string | null; maya?: any };
type Dsr = { id: string; email: string | null; kind: string; via: string; detail: any; created_at: string };
type Consent = { id: string; email: string; basis: string; source: string | null; given_at: string };

export default function MkPrivacy({ w }: { w: GrowWorld }) {
  const [pv, setPv] = useState<PrivacyRow | null>(null);
  const [saved, setSaved] = useState("");
  const [missing, setMissing] = useState(false);
  const [camps, setCamps] = useState<Camp[]>([]);
  const [lias, setLias] = useState<Record<string, Lia>>({});
  const [dsr, setDsr] = useState<Dsr[]>([]);
  const [cons, setCons] = useState<Consent[]>([]);
  const [rels, setRels] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ prospects: number; contacts: number } | null>(null);
  const [liaFor, setLiaFor] = useState<Camp | null>(null);
  const [nc, setNc] = useState({ email: "", basis: "consent", source: "" });
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const load = async () => {
    const r = await supabase.from("mk_privacy").select("*").maybeSingle();
    if (r.error) { setMissing(/does not exist|schema cache/i.test(r.error.message)); setPv(blankPv()); return; }
    const row = { ...blankPv(), ...((r.data as PrivacyRow | null) ?? {}) };
    setPv(row); setSaved(JSON.stringify(row));
    const [c, l, d, k, co, pr] = await Promise.all([
      supabase.from("mk_recurring").select("id, name, status, lang, maya").eq("kind", "maya").order("created_at"),
      supabase.from("mk_lia").select("*"),
      supabase.from("mk_dsr").select("*").order("created_at", { ascending: false }).limit(60),
      supabase.from("mk_consents").select("id, email, basis, source, given_at").order("given_at", { ascending: false }).limit(500),
      supabase.from("companies").select("relationship").not("relationship", "is", null).limit(3000),
      supabase.rpc("mk_privacy_retention_preview"),
    ]);
    setCamps((c.data ?? []) as Camp[]);
    setLias(Object.fromEntries(((l.data ?? []) as Lia[]).map((x) => [x.series_id, x])));
    setDsr((d.data ?? []) as Dsr[]);
    setCons((k.data ?? []) as Consent[]);
    setRels([...new Set(((co.data ?? []) as { relationship: string[] | null }[]).flatMap((x) => x.relationship ?? []).filter(Boolean))].sort());
    setPreview((pr.data as any) ?? null);
  };
  useEffect(() => { void load(); }, []);
  const dirty = !!pv && JSON.stringify(pv) !== saved;
  const set = (x: Partial<PrivacyRow>) => setPv((p) => (p ? { ...p, ...x } : p));
  const save = async () => {
    if (!pv) return;
    setBusy(true);
    const { data: u } = await supabase.auth.getUser();
    const { last_retention: _lr, tenant_id: _t, ...rest } = pv;
    const row = { ...rest, app_url: window.location.origin, updated_by: u?.user?.id ?? null, updated_at: new Date().toISOString() };
    const { error } = await supabase.from("mk_privacy").upsert(row, { onConflict: "tenant_id" });
    setBusy(false);
    if (error) { w.toast(error.message); return; }
    w.toast("Saved"); await load();
  };
  const tog = (k: "block_countries" | "consent_countries" | "contract_types" | "block_sources", v: string) => set({ [k]: pv![k].includes(v) ? pv![k].filter((x) => x !== v) : [...pv![k], v] } as Partial<PrivacyRow>);
  const addConsent = async () => {
    const em = nc.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return;
    const { error } = await supabase.from("mk_consents").insert({ email: em, basis: nc.basis, source: nc.source.trim() || null });
    if (error) { w.toast(error.code === "23505" ? "That address is already there" : error.message); return; }
    setNc({ email: "", basis: nc.basis, source: "" }); await load();
  };
  const dropConsent = async (id: string) => { await supabase.from("mk_consents").delete().eq("id", id); setCons((x) => x.filter((c) => c.id !== id)); };
  const noticeEs = useMemo(() => {
    const who = pv?.controller_name || w.me.company;
    return [`${who} es responsable de tus datos. Te escribimos por tu puesto profesional, con base en el interés legítimo (art. 6.1.f RGPD). Obtuvimos tu dirección de Lusha, un directorio de datos profesionales, en diciembre de 2026. Puedes ver qué datos tenemos, descargarlos, pedir que los borremos u oponerte `, `${pv?.privacy_email ? `, o escribir a ${pv.privacy_email}` : ""}.`];
  }, [pv?.controller_name, pv?.privacy_email, w.me.company]);
  const go = (k: string) => {
    const el = body.current?.querySelector<HTMLElement>(`#mpv-${k}`);
    if (!el || !body.current) return;
    body.current.scrollTo({ top: el.offsetTop - 12, behavior: "smooth" });
    setFlash(k); window.setTimeout(() => setFlash(""), 1400);
  };
  if (!pv) return <div className="mkx-page mg gp mpv"><div className="gp-card mpv-load"><span className="mg-spin" /></div></div>;
  const live = camps.filter((c) => c.status === "active");
  const nOk = camps.filter((c) => lias[c.id]?.status === "approved").length;
  const nRules = (pv.block_personal ? 1 : 0) + (pv.block_no_company ? 1 : 0) + pv.block_sources.length + pv.block_countries.length + pv.consent_countries.length;
  const checks: { k: string; ok: boolean; t: string }[] = [
    { k: "resp", ok: !!(pv.controller_name?.trim() && pv.privacy_email?.trim()), t: "Controller and privacy e-mail" },
    { k: "notice", ok: pv.notice_on, t: "The notice in every e-mail" },
    { k: "keep", ok: pv.retention_on, t: "A retention period" },
    { k: "block", ok: pv.block_personal, t: "No personal addresses" },
    { k: "lia", ok: live.every((c) => lias[c.id]?.status === "approved"), t: "Legitimate interest of live campaigns" },
    { k: "block", ok: pv.consent_countries.length > 0, t: "Countries that need consent" },
  ];
  const nDone = checks.filter((c) => c.ok).length;
  type Tone = "ok" | "off" | "warn" | "n";
  const sec = (k: string, ico: ReactNode, title: string, sub: string, badge: [Tone, string] | null, body: ReactNode, i: number) => (
    <section id={`mpv-${k}`} className={`mpv-sec ${flash === k ? "is-flash" : ""}`} style={{ animationDelay: `${0.05 * i}s` }}>
      <header><i>{ico}</i><span><b>{title}</b><em>{sub}</em></span>{badge && <u className={`mpv-tag is-${badge[0]}`}>{badge[0] === "ok" && I.ok}{badge[0] === "warn" && I.warn}{badge[1]}</u>}</header>
      <div className="mpv-sec-b">{body}</div>
    </section>
  );
  const sw = (on: boolean, onClick: () => void, label: string) => (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`mpv-sw ${on ? "is-on" : ""}`} onClick={onClick}><u>{on ? I.ok : I.x}</u></button>
  );
  const fld = (label: string, ico: ReactNode, k: "controller_name" | "controller_address" | "privacy_email" | "dpo_email" | "policy_url", ph: string, wide = false) => (
    <label className={`mpv-f ${wide ? "is-wide" : ""}`}><span>{label}</span>
      <span className="mpv-in"><i>{ico}</i><input value={pv[k] ?? ""} onChange={(e) => set({ [k]: e.target.value || null } as Partial<PrivacyRow>)} placeholder={ph} /></span></label>
  );
  const row = (ico: ReactNode, label: string, ctl: ReactNode) => <div className="mpv-line"><i>{ico}</i><span>{label}</span>{ctl}</div>;
  const chips = (k: "block_countries" | "consent_countries", ph: string) => (
    <div className="mpv-chips">
      {pv[k].map((c) => <button key={c} type="button" className="mpv-chip" onClick={() => tog(k, c)} title="Remove"><em aria-hidden="true">{flag(c)}</em>{cName(c)}<s>{I.x}</s></button>)}
      <span className="mpv-add" data-sel-modern=""><Select value="" onChange={(v) => { if (v) tog(k, v); }} aria-label={ph} placeholder={ph}
        options={COUNTRIES.filter((c) => !pv[k].includes(c)).map((c) => ({ value: c, label: `${flag(c)}  ${cName(c)}` }))} /></span>
    </div>
  );
  const kindTxt: Record<string, string> = { access: "Downloaded their data", erase: "Erased their data", object: "Asked for no more e-mails", retention: "Retention: erased automatically" };
  const kindIco: Record<string, ReactNode> = { access: I.down, erase: I.trash, object: I.stop, retention: I.clock };
  const R = 15, C = 2 * Math.PI * R;
  return (
    <div className="mkx-page mg gp mpv is-fit">
      {missing && <div className="mpv-warn">{I.warn}<span>Privacy needs <b>sql/212_base_mk_privacy.sql</b> in Supabase — until then nothing here is saved or checked.</span></div>}
      <div className="gp-card mpv-body" ref={body}>
        <div className="mpv-intro">
          <i>{I.shield}</i>
          <span><b>Privacy</b><em>{`What the GDPR and the LSSI ask of cold e-mail, checked before every e-mail ${AGENT.name} sends. A help to comply — not legal advice: have a lawyer review it.`}</em></span>
          <div className={`mpv-score ${nDone === checks.length ? "is-all" : ""}`}>
            <svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r={R} /><circle cx="18" cy="18" r={R} className="is-v" strokeDasharray={`${(nDone / checks.length) * C} ${C}`} /></svg>
            <b>{`${nDone}/${checks.length}`}</b>
            <span>{nDone === checks.length ? "Every safeguard in place" : "safeguards in place"}</span>
            {checks.filter((c) => !c.ok).map((c) => <button key={c.t} type="button" onClick={() => go(c.k)}>{I.warn}{c.t}</button>)}
          </div>
        </div>
        <div className="mpv-cols">
          <div className="mpv-col">
            {sec("resp", I.user, "Who is responsible", "Shown in every e-mail's notice and on each person's page", pv.controller_name?.trim() && pv.privacy_email?.trim() ? ["ok", "Complete"] : ["warn", "Missing"], (
              <div className="mpv-form">
                {fld("Company (controller)", I.building, "controller_name", w.me.company, true)}
                {fld("Address", I.pin, "controller_address", "Street, city, country", true)}
                {fld("Privacy e-mail", I.at, "privacy_email", "privacy@…")}
                {fld("Data protection officer", I.shield, "dpo_email", "dpo@… (if you have one)")}
                {fld("Privacy policy", I.link, "policy_url", "https://…/privacy", true)}
              </div>
            ), 0)}
            {sec("notice", I.mail, "The notice in every e-mail", "GDPR art. 14: who writes, why, where the address came from, and a link to their data", pv.notice_on ? ["ok", "On"] : ["off", "Off"], (
              <>
                {row(I.mail, "Add it under every campaign and workflow e-mail", sw(pv.notice_on, () => set({ notice_on: !pv.notice_on }), "Notice"))}
                <div className={`mpv-mail ${pv.notice_on ? "" : "is-off"}`} aria-hidden={!pv.notice_on}>
                  <div className="mpv-mail-top"><s /><s /><s /><em>{pv.controller_name || w.me.company}</em></div>
                  <div className="mpv-mail-b">
                    <i style={{ width: "92%" }} /><i style={{ width: "78%" }} /><i style={{ width: "40%" }} />
                    <p>{noticeEs[0]}<a>aquí</a>{noticeEs[1]}</p>
                  </div>
                </div>
              </>
            ), 1)}
            {sec("keep", I.clock, "How long prospects are kept", "Found people who never replied are erased by themselves", pv.retention_on ? ["ok", `${pv.retention_months} months`] : ["off", "Off"], (
              <>
                {row(I.trash, "Erase them after", <>
                  <span className="mpv-step"><button type="button" onClick={() => set({ retention_months: Math.max(1, pv.retention_months - 1) })} aria-label="Fewer">{I.minus}</button><b key={pv.retention_months}>{`${pv.retention_months} months`}</b><button type="button" onClick={() => set({ retention_months: Math.min(60, pv.retention_months + 1) })} aria-label="More">{I.plus}</button></span>
                  {sw(pv.retention_on, () => set({ retention_on: !pv.retention_on }), "Retention")}
                </>)}
                <p className="mpv-hint"><i>{I.clock}</i><span>{pv.retention_on
                  ? `Every night: prospects found over ${pv.retention_months} months ago and not in the CRM, and contacts that came from them with no reply, no click, no consent and no company relationship that counts. ${preview ? `Today that's ${fmtN(preview.prospects)} prospects and ${fmtN(preview.contacts)} contacts.` : ""}`
                  : "Off: nothing is erased by itself. Switch it on once you've chosen the period."}
                  {pv.last_retention && ` Last run ${new Date(pv.last_retention.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}: ${fmtN(pv.last_retention.prospects)} prospects, ${fmtN(pv.last_retention.contacts)} contacts.`}</span></p>
              </>
            ), 2)}
            {sec("dsr", I.list, "Requests", "What people asked for on their page, and what retention erased", dsr.length ? ["n", fmtN(dsr.length)] : null, (
              dsr.length ? <div className="mpv-list is-tight mpv-tl">{dsr.map((d) => (
                <div key={d.id} className={`mpv-ci is-${d.kind}`}><i className="mpv-kd" aria-hidden="true">{kindIco[d.kind] ?? I.list}</i>
                  <span><b>{kindTxt[d.kind] ?? d.kind}</b>
                  <em>{`${d.email ?? `${fmtN(Number(d.detail?.prospects ?? 0))} prospects · ${fmtN(Number(d.detail?.contacts ?? 0))} contacts`} · ${new Date(d.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`}</em></span></div>
              ))}</div> : <p className="mpv-hint"><i>{I.list}</i><span>None yet. Each request is kept here as a record.</span></p>
            ), 3)}
          </div>
          <div className="mpv-col">
            {sec("block", I.stop, "Who never gets an e-mail", "Checked before each e-mail; a skipped one says why", nRules ? ["n", `${nRules} rules`] : ["off", "Off"], (
              <>
                {row(I.at, "Personal addresses (Gmail, Hotmail, Yahoo…)", sw(pv.block_personal, () => set({ block_personal: !pv.block_personal }), "Personal addresses"))}
                {row(I.building, "People without a company", sw(pv.block_no_company, () => set({ block_no_company: !pv.block_no_company }), "No company"))}
                {row(I.search, "Found with", <span className="mpv-src">{SOURCES.map(([k, l]) => <button key={k} type="button" className={pv.block_sources.includes(k) ? "is-off" : ""} onClick={() => tog("block_sources", k)} title={pv.block_sources.includes(k) ? "Blocked — click to allow" : "Allowed — click to block"}>{pv.block_sources.includes(k) ? I.stop : I.ok}{l}</button>)}</span>)}
                <div className="mpv-sub"><b><i>{I.globe}</i>Countries never written to</b>{chips("block_countries", "Add a country")}</div>
                <div className="mpv-sub">
                  <b><i>{I.scale}</i>Only with consent or an existing relationship</b>
                  <em>Spain's LSSI (art. 21) asks for prior consent for commercial e-mail unless there's a relationship. Contacts in these countries only get e-mails if they're in Consents or their company has one of the relationships below.</em>
                  {chips("consent_countries", "Add a country")}
                  <div className="mpv-rels"><span>Counts as a relationship:</span>{rels.length ? rels.map((r) => <button key={r} type="button" className={pv.contract_types.includes(r) ? "is-on" : ""} onClick={() => tog("contract_types", r)}>{pv.contract_types.includes(r) ? I.ok : I.plus}{r}</button>) : <em>No company relationships in the CRM yet</em>}</div>
                </div>
              </>
            ), 3)}
            {sec("lia", I.scale, "Legitimate interest per campaign", "The assessment behind writing to people who didn't ask — a campaign can't launch without it", camps.length ? [nOk === camps.length ? "ok" : "warn", `${nOk} of ${camps.length} approved`] : null, (
              camps.length ? (
                <div className="mpv-list">{camps.map((c) => {
                  const l = lias[c.id];
                  return (
                    <button key={c.id} type="button" className="mpv-li" onClick={() => setLiaFor(c)}>
                      <i className="mpv-av" aria-hidden="true">{(c.name.trim()[0] ?? "·").toUpperCase()}</i>
                      <span><b>{c.name}</b><em><s className={`mpv-dot is-${c.status}`} />{c.status === "active" ? "On" : c.status === "paused" ? "Paused" : "Not launched"}</em></span>
                      <u className={l?.status === "approved" ? "is-ok" : l ? "is-draft" : ""}>{l?.status === "approved" ? <>{I.ok}{`Approved · ${l.approved_name ?? ""}`}</> : l ? "Draft" : "To do"}</u>
                      <span className="mpv-chev">{I.chev}</span>
                    </button>
                  );
                })}</div>
              ) : <p className="mpv-hint"><i>{I.scale}</i><span>No Maya campaigns yet.</span></p>
            ), 4)}
            {sec("cons", I.ok, "Consents", "People who said yes, or with a contract — they pass the consent countries", cons.length ? ["n", fmtN(cons.length)] : null, (
              <>
                <form className="mpv-cadd" onSubmit={(e) => { e.preventDefault(); void addConsent(); }}>
                  <span className="mpv-in"><i>{I.at}</i><input value={nc.email} onChange={(e) => setNc({ ...nc, email: e.target.value })} placeholder="email@company.com" aria-label="E-mail" /></span>
                  <span data-sel-modern=""><Select value={nc.basis} onChange={(v) => setNc({ ...nc, basis: v })} aria-label="Basis" options={[{ value: "consent", label: "Consent" }, { value: "contract", label: "Contract" }]} /></span>
                  <input value={nc.source} onChange={(e) => setNc({ ...nc, source: e.target.value })} placeholder="Where (form, event…)" aria-label="Where" />
                  <button type="submit" className="mpv-b is-main" aria-label="Add">{I.plus}</button>
                </form>
                {cons.length > 0 && <div className="mpv-list is-tight">{cons.slice(0, 60).map((c) => (
                  <div key={c.id} className="mpv-ci"><i className={`mpv-av is-${c.basis}`} aria-hidden="true">{c.email[0]?.toUpperCase()}</i>
                    <span><b>{c.email}</b><em>{`${c.basis === "contract" ? "Contract" : "Consent"}${c.source ? ` · ${c.source}` : ""} · ${new Date(c.given_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`}</em></span>
                    <button type="button" onClick={() => void dropConsent(c.id)} aria-label="Remove">{I.x}</button></div>
                ))}</div>}
              </>
            ), 5)}
          </div>
        </div>
        <div className={`mpv-save ${dirty ? "is-on" : ""}`}>
          <s aria-hidden="true" /><span>Unsaved changes</span>
          <button type="button" className="mpv-b is-ghost" onClick={() => { try { setPv(JSON.parse(saved)); } catch { /* as it is */ } }}>Undo</button>
          <button type="button" className="mpv-b is-lime" disabled={busy} onClick={() => void save()}>{I.ok}Save</button>
        </div>
      </div>
      {liaFor && <LiaModal series={liaFor} company={pv.controller_name || w.me.company} pv={pv} onClose={() => setLiaFor(null)} onSaved={(l) => { setLias((x) => ({ ...x, [l.series_id]: l })); setLiaFor(null); w.toast(l.status === "approved" ? "Approved" : "Saved"); }} />}
    </div>
  );
}
