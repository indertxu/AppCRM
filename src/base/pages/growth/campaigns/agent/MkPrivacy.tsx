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
import { useEffect, useMemo, useState, type ReactNode } from "react";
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
};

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
  { k: "purpose", t: "1 · Purpose — what is the interest?", h: "What you want to achieve and who benefits (you, the people you write to)." },
  { k: "necessity", t: "2 · Necessity — is this e-mail needed for it?", h: "Why an e-mail to these roles, and why less intrusive ways wouldn't do." },
  { k: "expect", t: "3 · Would they expect it?", h: "Their role, their company's activity, how the address was found (a professional one, for a professional matter)." },
  { k: "impact", t: "4 · Impact on them", h: "What it costs them (a read, an unwanted e-mail) and any risk." },
  { k: "outcome", t: "5 · Conclusion", h: "Why your interest isn't overridden by theirs, with the safeguards below." },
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
  return createPortal(
    <div className="mpv-modal" role="dialog" aria-modal="true" aria-label="Legitimate interest assessment" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mpv-dlg">
        <header>
          <i>{I.scale}</i>
          <span><small>Legitimate interest assessment</small><b>{series.name}</b></span>
          {l?.status === "approved" && <u className="is-ok">{I.ok}{`Approved${l.approved_at ? ` · ${new Date(l.approved_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}`}</u>}
          <button type="button" className="mpv-x" onClick={onClose} aria-label="Close">{I.x}</button>
        </header>
        {!l ? <div className="mpv-load"><span className="mg-spin" /></div> : (
          <div className="mpv-dlg-b">
            <p className="mpv-note">{`The three-part test (purpose, necessity, balance) that lets you write to people who didn't ask, under GDPR art. 6.1.f. ${AGENT.name} filled it in from the campaign — read it, change what isn't true, and approve it with your name.`}</p>
            {LIA_Q.map((q) => (
              <label key={q.k} className="mpv-q">
                <span><b>{q.t}</b><em>{q.h}</em></span>
                <textarea rows={3} value={l.answers[q.k] ?? ""} onChange={(e) => setL({ ...l, answers: { ...l.answers, [q.k]: e.target.value } })} />
              </label>
            ))}
            <div className="mpv-safe">
              <b>Safeguards in place</b>
              {safe.map(([on, t]) => <span key={t} className={on ? "is-on" : ""}>{on ? I.ok : I.minus}{t}</span>)}
            </div>
          </div>
        )}
        <footer>
          <label className="mpv-sign"><span>Approved by</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name and role" /></label>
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
    return `${who} es responsable de tus datos. Te escribimos por tu puesto profesional, con base en el interés legítimo (art. 6.1.f RGPD). Obtuvimos tu dirección de Lusha, un directorio de datos profesionales, en diciembre de 2026. Puedes ver qué datos tenemos, descargarlos, pedir que los borremos u oponerte aquí${pv?.privacy_email ? `, o escribir a ${pv.privacy_email}` : ""}.`;
  }, [pv?.controller_name, pv?.privacy_email, w.me.company]);
  if (!pv) return <div className="mkx-page mg gp mpv"><div className="gp-card mpv-load"><span className="mg-spin" /></div></div>;
  const sec = (ico: ReactNode, title: string, sub: string, body: ReactNode, cls = "") => (
    <section className={`mpv-sec ${cls}`}>
      <header><i>{ico}</i><span><b>{title}</b><em>{sub}</em></span></header>
      <div className="mpv-sec-b">{body}</div>
    </section>
  );
  const sw = (on: boolean, onClick: () => void, label: string) => (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`mpv-sw ${on ? "is-on" : ""}`} onClick={onClick}><u /></button>
  );
  const chips = (k: "block_countries" | "consent_countries", ph: string) => (
    <div className="mpv-chips">
      {pv[k].map((c) => <button key={c} type="button" className="mpv-chip" onClick={() => tog(k, c)} title="Remove">{`${cName(c)}`}<s>{I.x}</s></button>)}
      <span className="mpv-add" data-sel-modern=""><Select value="" onChange={(v) => { if (v) tog(k, v); }} aria-label={ph} placeholder={ph}
        options={COUNTRIES.filter((c) => !pv[k].includes(c)).map((c) => ({ value: c, label: cName(c) }))} /></span>
    </div>
  );
  const kindTxt: Record<string, string> = { access: "Downloaded their data", erase: "Erased their data", object: "Asked for no more e-mails", retention: "Retention: erased automatically" };
  return (
    <div className="mkx-page mg gp mpv is-fit">
      {missing && <div className="mpv-warn">{I.stop}<span>Privacy needs <b>sql/212_base_mk_privacy.sql</b> in Supabase — until then nothing here is saved or checked.</span></div>}
      <div className="gp-card mpv-body">
        <div className="mpv-intro">
          <i>{I.shield}</i>
          <span><b>Privacy</b><em>{`What the GDPR and the LSSI ask of cold e-mail, checked before every e-mail ${AGENT.name} sends. A help to comply — not legal advice: have a lawyer review it.`}</em></span>
        </div>
        <div className="mpv-cols">
          <div className="mpv-col">
            {sec(I.user, "Who is responsible", "Shown in every e-mail's notice and on each person's page", (
              <div className="mpv-form">
                <label className="mpv-f is-wide"><span>Company (controller)</span><input value={pv.controller_name ?? ""} onChange={(e) => set({ controller_name: e.target.value || null })} placeholder={w.me.company} /></label>
                <label className="mpv-f is-wide"><span>Address</span><input value={pv.controller_address ?? ""} onChange={(e) => set({ controller_address: e.target.value || null })} placeholder="Street, city, country" /></label>
                <label className="mpv-f"><span>Privacy e-mail</span><input value={pv.privacy_email ?? ""} onChange={(e) => set({ privacy_email: e.target.value || null })} placeholder="privacy@…" /></label>
                <label className="mpv-f"><span>Data protection officer</span><input value={pv.dpo_email ?? ""} onChange={(e) => set({ dpo_email: e.target.value || null })} placeholder="dpo@… (if you have one)" /></label>
                <label className="mpv-f is-wide"><span>Privacy policy</span><input value={pv.policy_url ?? ""} onChange={(e) => set({ policy_url: e.target.value || null })} placeholder="https://…/privacy" /></label>
              </div>
            ))}
            {sec(I.mail, "The notice in every e-mail", "GDPR art. 14: who writes, why, where the address came from, and a link to their data", (
              <>
                <div className="mpv-line"><span>Add it under every campaign and workflow e-mail</span>{sw(pv.notice_on, () => set({ notice_on: !pv.notice_on }), "Notice")}</div>
                {pv.notice_on && <p className="mpv-prev">{noticeEs}</p>}
              </>
            ))}
            {sec(I.clock, "How long prospects are kept", "Found people who never replied are erased by themselves", (
              <>
                <div className="mpv-line">
                  <span>Erase them after</span>
                  <span className="mpv-step"><button type="button" onClick={() => set({ retention_months: Math.max(1, pv.retention_months - 1) })} aria-label="Fewer">{I.minus}</button><b>{`${pv.retention_months} months`}</b><button type="button" onClick={() => set({ retention_months: Math.min(60, pv.retention_months + 1) })} aria-label="More">{I.plus}</button></span>
                  {sw(pv.retention_on, () => set({ retention_on: !pv.retention_on }), "Retention")}
                </div>
                <p className="mpv-hint">{pv.retention_on
                  ? `Every night: prospects found over ${pv.retention_months} months ago and not in the CRM, and contacts that came from them with no reply, no click, no consent and no company relationship that counts. ${preview ? `Today that's ${fmtN(preview.prospects)} prospects and ${fmtN(preview.contacts)} contacts.` : ""}`
                  : "Off: nothing is erased by itself. Switch it on once you've chosen the period."}
                  {pv.last_retention && ` Last run ${new Date(pv.last_retention.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}: ${fmtN(pv.last_retention.prospects)} prospects, ${fmtN(pv.last_retention.contacts)} contacts.`}</p>
              </>
            ))}
          </div>
          <div className="mpv-col">
            {sec(I.stop, "Who never gets an e-mail", "Checked before each e-mail; a skipped one says why", (
              <>
                <div className="mpv-line"><span>Personal addresses (Gmail, Hotmail, Yahoo…)</span>{sw(pv.block_personal, () => set({ block_personal: !pv.block_personal }), "Personal addresses")}</div>
                <div className="mpv-line"><span>People without a company</span>{sw(pv.block_no_company, () => set({ block_no_company: !pv.block_no_company }), "No company")}</div>
                <div className="mpv-line"><span>Found with</span><span className="mpv-src">{SOURCES.map(([k, l]) => <button key={k} type="button" className={pv.block_sources.includes(k) ? "is-off" : ""} onClick={() => tog("block_sources", k)} title={pv.block_sources.includes(k) ? "Blocked — click to allow" : "Allowed — click to block"}>{pv.block_sources.includes(k) ? I.stop : I.ok}{l}</button>)}</span></div>
                <div className="mpv-sub"><b>Countries never written to</b>{chips("block_countries", "Add a country")}</div>
                <div className="mpv-sub">
                  <b>Only with consent or an existing relationship</b>
                  <em>Spain's LSSI (art. 21) asks for prior consent for commercial e-mail unless there's a relationship. Contacts in these countries only get e-mails if they're in Consents or their company has one of the relationships below.</em>
                  {chips("consent_countries", "Add a country")}
                  <div className="mpv-rels"><span>Counts as a relationship:</span>{rels.length ? rels.map((r) => <button key={r} type="button" className={pv.contract_types.includes(r) ? "is-on" : ""} onClick={() => tog("contract_types", r)}>{pv.contract_types.includes(r) && I.ok}{r}</button>) : <em>No company relationships in the CRM yet</em>}</div>
                </div>
              </>
            ))}
            {sec(I.scale, "Legitimate interest per campaign", "The assessment behind writing to people who didn't ask — a campaign can't launch without it", (
              camps.length ? (
                <div className="mpv-list">{camps.map((c) => {
                  const l = lias[c.id];
                  return (
                    <button key={c.id} type="button" className="mpv-li" onClick={() => setLiaFor(c)}>
                      <span><b>{c.name}</b><em>{c.status === "active" ? "On" : c.status === "paused" ? "Paused" : "Not launched"}</em></span>
                      <u className={l?.status === "approved" ? "is-ok" : l ? "is-draft" : ""}>{l?.status === "approved" ? <>{I.ok}{`Approved · ${l.approved_name ?? ""}`}</> : l ? "Draft" : "To do"}</u>
                    </button>
                  );
                })}</div>
              ) : <p className="mpv-hint">No Maya campaigns yet.</p>
            ))}
            {sec(I.ok, "Consents", "People who said yes, or with a contract — they pass the consent countries", (
              <>
                <form className="mpv-cadd" onSubmit={(e) => { e.preventDefault(); void addConsent(); }}>
                  <input value={nc.email} onChange={(e) => setNc({ ...nc, email: e.target.value })} placeholder="email@company.com" aria-label="E-mail" />
                  <span data-sel-modern=""><Select value={nc.basis} onChange={(v) => setNc({ ...nc, basis: v })} aria-label="Basis" options={[{ value: "consent", label: "Consent" }, { value: "contract", label: "Contract" }]} /></span>
                  <input value={nc.source} onChange={(e) => setNc({ ...nc, source: e.target.value })} placeholder="Where (form, event…)" aria-label="Where" />
                  <button type="submit" className="mpv-b is-main" aria-label="Add">{I.plus}</button>
                </form>
                {cons.length > 0 && <div className="mpv-list is-tight">{cons.slice(0, 60).map((c) => (
                  <div key={c.id} className="mpv-ci"><b>{c.email}</b><em>{`${c.basis === "contract" ? "Contract" : "Consent"}${c.source ? ` · ${c.source}` : ""} · ${new Date(c.given_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`}</em>
                    <button type="button" onClick={() => void dropConsent(c.id)} aria-label="Remove">{I.x}</button></div>
                ))}</div>}
              </>
            ))}
            {sec(I.list, "Requests", "What people asked for on their page, and what retention erased", (
              dsr.length ? <div className="mpv-list is-tight">{dsr.map((d) => (
                <div key={d.id} className={`mpv-ci is-${d.kind}`}><b>{kindTxt[d.kind] ?? d.kind}</b>
                  <em>{`${d.email ?? `${fmtN(Number(d.detail?.prospects ?? 0))} prospects · ${fmtN(Number(d.detail?.contacts ?? 0))} contacts`} · ${new Date(d.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`}</em></div>
              ))}</div> : <p className="mpv-hint">None yet. Each request is kept here as a record.</p>
            ))}
          </div>
        </div>
        <div className={`mpv-save ${dirty ? "is-on" : ""}`}>
          <span>Unsaved changes</span>
          <button type="button" className="mpv-b" onClick={() => { try { setPv(JSON.parse(saved)); } catch { /* as it is */ } }}>Undo</button>
          <button type="button" className="mpv-b is-main" disabled={busy} onClick={() => void save()}>{I.ok}Save</button>
        </div>
      </div>
      {liaFor && <LiaModal series={liaFor} company={pv.controller_name || w.me.company} pv={pv} onClose={() => setLiaFor(null)} onSaved={(l) => { setLias((x) => ({ ...x, [l.series_id]: l })); setLiaFor(null); w.toast(l.status === "approved" ? "Approved" : "Saved"); }} />}
    </div>
  );
}
