/* =====================================================================
   /d/<send> — a person's own page about their data (Base, SQL 212, 2026-12-14). Linked from the GDPR art. 14 line
   under every cold e-mail. No sign-in: the send id in the link is the key (like the unsubscribe link). Shows who is
   responsible, what is held, where it came from, what was sent and for how long it is kept; the person can download it,
   stop the e-mails (objection) or erase everything. Reads and acts through manage-users (?mk=pj|pd|pe|po).
   In the visitor's language (Spanish when the browser is Spanish, else English).
   ===================================================================== */
import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import "./PrivacyPublic.css";

const FN = `${String((import.meta as any).env?.VITE_SUPABASE_URL ?? "").replace(/\/$/, "")}/functions/v1/manage-users`;
type Info = {
  controller: { name?: string; address?: string; email?: string; dpo?: string; policy?: string };
  retention_months: number | null;
  person: { name?: string; email?: string; position?: string; phone?: string; city?: string; country?: string; linkedin?: string; company?: string };
  source: { source?: string; at?: string; company?: string };
  sends: { at: string; opened: boolean; clicked: boolean }[];
  unsubscribed: boolean;
};
const ES = typeof navigator !== "undefined" && /^es\b/i.test(navigator.language || "");
const T = (es: string, en: string) => (ES ? es : en);
const SRC: Record<string, [string, string]> = {
  lusha: ["Lusha, un directorio de datos de contacto profesionales", "Lusha, a directory of business contact details"],
  apollo: ["Apollo, un directorio de datos de contacto profesionales", "Apollo, a directory of business contact details"],
  hunter: ["Hunter, que recoge direcciones profesionales publicadas en la web", "Hunter, which collects business addresses published on the web"],
  import: ["una lista de contactos importada en nuestro sistema", "a contact list imported into our system"],
  crm: ["nuestro registro de contactos profesionales", "our record of business contacts"],
};
const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(ES ? "es-ES" : "en-GB", { day: "numeric", month: "long", year: "numeric" }) : "");
const I = {
  shield: <svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 4.6-3.4 8.4-8 9-4.6-.6-8-4.4-8-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></svg>,
  user: <svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4" /><path d="M4 20c1.5-3.5 4.4-5 8-5s6.5 1.5 8 5" /></svg>,
  where: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9S14.5 18.5 12 21c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z" /></svg>,
  mail: <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M4 7l8 6 8-6" /></svg>,
  clock: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>,
  down: <svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>,
  stop: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M6 6l12 12" /></svg>,
  bin: <svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13" /></svg>,
  check: <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>,
};

export default function PrivacyPublic() {
  const { send = "" } = useParams();
  const [info, setInfo] = useState<Info | null>(null);
  const [state, setState] = useState<"load" | "ok" | "gone" | "erased">("load");
  const [busy, setBusy] = useState<"po" | "pe" | null>(null);
  const [sure, setSure] = useState(false);
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    document.title = T("Tus datos", "Your data");
    fetch(`${FN}?mk=pj&s=${encodeURIComponent(send)}`).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!j || j.error) { setState("gone"); return; }
      setInfo(j as Info); setStopped(!!(j as Info).unsubscribed); setState("ok");
    }).catch(() => setState("gone"));
  }, [send]);
  const act = async (mk: "po" | "pe") => {
    setBusy(mk);
    const r = await fetch(`${FN}?mk=${mk}&s=${encodeURIComponent(send)}`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "" }).catch(() => null);
    setBusy(null);
    if (!r?.ok) return;
    if (mk === "po") setStopped(true); else setState("erased");
  };
  const who = info?.controller?.name || T("La empresa que te escribió", "The company that wrote to you");
  const row = (k: string, v?: string | null) => (v ? <div className="pv-row"><em>{k}</em><b>{v}</b></div> : null);
  const card = (ico: ReactNode, title: string, body: ReactNode, cls = "") => (
    <section className={`pv-card ${cls}`}><header><i>{ico}</i><h2>{title}</h2></header>{body}</section>
  );
  return (
    <div className="pv-page">
      <div className="pv-wrap">
        <header className="pv-top">
          <i>{I.shield}</i>
          <div><small>{T("Protección de datos", "Data protection")}</small><h1>{state === "erased" ? T("Hemos borrado tus datos", "Your data has been erased") : T("Tus datos", "Your data")}</h1>
            {state === "ok" && <p>{T(`Lo que ${who} tiene sobre ti, de dónde sale y qué puedes hacer.`, `What ${who} holds about you, where it comes from and what you can do.`)}</p>}</div>
        </header>
        {state === "load" && <div className="pv-card pv-load"><span /></div>}
        {state === "gone" && <section className="pv-card pv-msg"><p>{T("Este enlace no es válido o tus datos ya no están en nuestro sistema.", "This link isn't valid, or your data is no longer in our system.")}</p></section>}
        {state === "erased" && (
          <section className="pv-card pv-msg is-done">
            <i>{I.check}</i>
            <p>{T("Hemos borrado tu nombre, cargo, teléfono y el resto de tus datos de contacto, y no volverás a recibir correos nuestros. Solo guardamos tu dirección en la lista de exclusión, precisamente para no escribirte nunca más.",
              "We've erased your name, role, phone and the rest of your contact details, and you won't get any more e-mails from us. We only keep your address on our do-not-contact list, precisely so we never write to you again.")}</p>
          </section>
        )}
        {state === "ok" && info && (
          <>
            <div className="pv-grid">
              {card(I.user, T("Lo que tenemos", "What we hold"), (
                <div className="pv-rows">
                  {row(T("Nombre", "Name"), info.person.name)}
                  {row(T("Correo", "E-mail"), info.person.email)}
                  {row(T("Cargo", "Role"), info.person.position)}
                  {row(T("Empresa", "Company"), info.person.company || info.source?.company)}
                  {row(T("Teléfono", "Phone"), info.person.phone)}
                  {row(T("Ciudad", "City"), [info.person.city, info.person.country].filter(Boolean).join(", "))}
                  {row("LinkedIn", info.person.linkedin)}
                </div>
              ))}
              {card(I.where, T("De dónde sale y por qué", "Where it comes from, and why"), (
                <div className="pv-text">
                  <p>{T("Obtuvimos tus datos de ", "We got your details from ")}<b>{(SRC[info.source?.source ?? "crm"] ?? SRC.crm)[ES ? 0 : 1]}</b>{info.source?.at ? T(` el ${day(info.source.at)}.`, ` on ${day(info.source.at)}.`) : "."}</p>
                  <p>{T(`Los usamos para escribirte sobre servicios relacionados con tu puesto profesional. La base legal es el interés legítimo de ${who} (art. 6.1.f del RGPD), que puedes rechazar en cualquier momento aquí mismo.`,
                    `We use them to write to you about services related to your professional role. The legal basis is ${who}'s legitimate interest (GDPR art. 6.1.f), which you can object to at any time right here.`)}</p>
                  <p>{info.retention_months
                    ? T(`Si no hay respuesta, los borramos a los ${info.retention_months} meses.`, `Without a reply, they're erased after ${info.retention_months} months.`)
                    : T("Los guardamos mientras no te opongas o pidas que los borremos.", "We keep them until you object or ask us to erase them.")}</p>
                </div>
              ))}
              {card(I.mail, T("Lo que te hemos enviado", "What we've sent you"), (
                info.sends.length ? (
                  <ul className="pv-sends">{info.sends.slice(0, 8).map((x, k) => <li key={k}><b>{day(x.at)}</b><em>{x.clicked ? T("abriste un enlace", "you opened a link") : x.opened ? T("abierto", "opened") : T("enviado", "sent")}</em></li>)}</ul>
                ) : <p className="pv-text">{T("Nada todavía.", "Nothing yet.")}</p>
              ))}
              {card(I.shield, T("Quién es el responsable", "Who is responsible"), (
                <div className="pv-rows">
                  {row(T("Responsable", "Controller"), who)}
                  {row(T("Dirección", "Address"), info.controller.address)}
                  {row(T("Contacto de privacidad", "Privacy contact"), info.controller.email)}
                  {row(T("Delegado de protección de datos", "Data protection officer"), info.controller.dpo)}
                  {info.controller.policy && <a className="pv-link" href={info.controller.policy} target="_blank" rel="noreferrer">{T("Política de privacidad", "Privacy policy")}</a>}
                </div>
              ))}
            </div>
            <section className="pv-card pv-acts">
              <header><i>{I.check}</i><h2>{T("Lo que puedes hacer", "What you can do")}</h2></header>
              <div className="pv-btns">
                <a className="pv-btn" href={`${FN}?mk=pd&s=${encodeURIComponent(send)}`}>{I.down}<span><b>{T("Descargar mis datos", "Download my data")}</b><em>{T("Un archivo con todo lo de esta página", "A file with everything on this page")}</em></span></a>
                <button type="button" className={`pv-btn ${stopped ? "is-done" : ""}`} disabled={stopped || busy !== null} onClick={() => void act("po")}>
                  {stopped ? I.check : I.stop}<span><b>{stopped ? T("No recibirás más correos", "You won't get more e-mails") : T("No quiero más correos", "No more e-mails")}</b><em>{T("Te opones al uso de tus datos para escribirte", "You object to your data being used to write to you")}</em></span>
                </button>
                {!sure
                  ? <button type="button" className="pv-btn is-danger" disabled={busy !== null} onClick={() => setSure(true)}>{I.bin}<span><b>{T("Borrar todos mis datos", "Erase all my data")}</b><em>{T("Nombre, cargo, teléfono… todo", "Name, role, phone… everything")}</em></span></button>
                  : <div className="pv-sure"><p>{T("¿Seguro? No se puede deshacer.", "Sure? This can't be undone.")}</p>
                      <button type="button" onClick={() => setSure(false)}>{T("Cancelar", "Cancel")}</button>
                      <button type="button" className="is-yes" disabled={busy !== null} onClick={() => void act("pe")}>{busy === "pe" ? T("Borrando…", "Erasing…") : T("Sí, borrar", "Yes, erase")}</button></div>}
              </div>
              <p className="pv-foot">{T("También puedes pedir que corrijamos o limitemos tus datos escribiendo al contacto de privacidad, y reclamar ante la autoridad de protección de datos (en España, la ", "You can also ask us to correct or restrict your data by writing to the privacy contact, and complain to your data protection authority (in Spain, the ")}<a href="https://www.aepd.es" target="_blank" rel="noreferrer">AEPD</a>).</p>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
