/* =====================================================================
   BASE 2026-12-02 · /a/<token>: a button from a billing agent e-mail — no sign-in.
   The e-mail's link opens this page; it shows what the button does with today's figures and one tap does it
   (billing-flows "agent_link"): approve billing day (the ready drafts / all of them), send now (the ready ones /
   all), mark an overdue invoice paid. A tap is needed so a mail scanner opening the link can't set anything off.
   The page speaks the company's language (es / en) itself, so it's kept out of the translator (notranslate).
   ===================================================================== */
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "../../../../components/api/supabase";
import "./AgentAction.css";

type Info = {
  lang: "es" | "en"; company: string; a: "approve" | "send" | "paid"; s?: "ready" | "all"; date?: string | null;
  state: "ready" | "done" | "none" | "gone"; count?: number; total?: number; check?: number; drafts?: number; waiting?: boolean;
  invoice?: { number: string; client: string; amount: number; paid_date: string | null };
};
type Done = { ok: boolean; now?: boolean; n?: number; sent?: number; total?: number; more?: number; failed?: { number: string; client: string; error: string | null }[] };

const eur = (n: number) => `${(Math.round((n || 0) * 100) / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dmy = (iso: string | null | undefined, es: boolean) => { if (!iso) return ""; const [y, m, d] = iso.split("-").map(Number); return `${d} ${(es ? MES : MON)[m - 1]} ${y}`; };

const P = {
  check: "M20 6 9 17l-5-5", send: "M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z", cal: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  coin: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM9 9.5c0-1.4 1.3-2.5 3-2.5s3 1 3 2.3M15 14.5c0 1.4-1.3 2.5-3 2.5s-3-1-3-2.3M9 11.7c0 .8.6 1.3 3 1.8s3 1 3 1.8M12 5v2M12 17v2",
  alert: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z", agent: "M5 8h14v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM12 3v5M9 13h.01M15 13h.01",
};
const Ico = ({ d, s = 18 }: { d: string; s?: number }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

export default function AgentAction() {
  const { token = "" } = useParams();
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const es = (info?.lang ?? (navigator.language?.startsWith("es") ? "es" : "en")) === "es";
  const T = (a: string, b: string) => (es ? a : b);

  const call = async (go: boolean) => {
    const { data, error } = await supabase.functions.invoke("billing-flows", { body: { action: "agent_link", token, go } });
    if (!error) return data;
    let code = "";
    try { code = String((await (error as any)?.context?.json?.())?.error ?? ""); } catch { /* not JSON */ }
    throw new Error(code || "network");
  };
  useEffect(() => {
    document.title = "Atebiz · Billing agent";
    call(false).then((d) => setInfo(d as Info)).catch((e) => setErr((e as Error).message));
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = async () => {
    setBusy(true);
    try { setDone((await call(true)) as Done); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const errText = err === "expired" ? T("Este enlace ha caducado (duran 21 días). Abre el agente para hacerlo desde la app.", "This link has expired (they last 21 days). Open the agent to do it from the app.")
    : err === "invalid" ? T("Este enlace no es válido.", "This link isn't valid.")
    : err ? T("No se ha podido completar. Inténtalo otra vez en un momento.", "It couldn't be done. Try again in a moment.") : null;

  // what the button does
  let icon = P.check, eyebrow = "", title = "", big = "", sub = "", note: string | null = null, cta = "";
  if (info) {
    const all = info.s === "all";
    if (info.a === "approve") {
      icon = P.cal; eyebrow = T(`Día de facturación · ${dmy(info.date, true)}`, `Billing day · ${dmy(info.date, false)}`);
      title = all ? T("Aprobar todos los borradores", "Approve all the drafts") : T("Aprobar las facturas listas", "Approve the ready invoices");
      big = eur(info.total ?? 0); sub = all ? T(`${info.count} borradores`, `${info.count} drafts`) : T(`${info.count} listas para enviar`, `${info.count} ready to send`);
      note = info.waiting ? T("El día de facturación ya ha llegado: salen en cuanto apruebes.", "Billing day has come: they go out as soon as you approve.") : T("Salen solas ese día. Hasta entonces puedes deshacerlo en el agente.", "They go out by themselves that day. Until then you can undo it in the agent.");
      if (all && (info.check ?? 0) > 0) note += " " + T(`${info.check} aún tienen algo por revisar y saldrán tal cual.`, `${info.check} still have something to review and will go out as they are.`);
      cta = info.waiting ? T("Aprobar y enviar", "Approve and send") : T("Aprobar", "Approve");
    } else if (info.a === "send") {
      icon = P.send; eyebrow = T("Enviar ya", "Send now");
      title = all ? T("Enviar ya todos los borradores", "Send all the drafts now") : T("Enviar ya las facturas listas", "Send the ready invoices now");
      big = eur(info.total ?? 0); sub = all ? T(`${info.count} borradores`, `${info.count} drafts`) : T(`${info.count} listas`, `${info.count} ready`);
      note = all && (info.check ?? 0) > 0 ? T(`${info.check} aún tienen algo por revisar y saldrán tal cual.`, `${info.check} still have something to review and will go out as they are.`)
        : T("Cada una sale por su workflow, con su PDF.", "Each one goes out through its workflow, with its PDF.");
      cta = T(`Enviar ${info.count}`, `Send ${info.count}`);
    } else {
      icon = P.coin; eyebrow = T("Pendiente de cobro", "Waiting to be paid");
      title = T("Marcar como pagada", "Mark as paid");
      big = eur(info.invoice?.amount ?? 0); sub = info.invoice ? `${info.invoice.number} · ${info.invoice.client}` : "";
      note = T("Con fecha de pago de hoy.", "Paid today.");
      cta = T("Marcar pagada", "Mark paid");
    }
  }
  const state = info?.state;
  const result = done && info ? (
    info.a === "paid" ? (done.n ? T("Marcada como pagada.", "Marked as paid.") : T("Ya estaba pagada.", "It was already paid."))
      : info.a === "approve" ? (done.now ? T("Aprobado: se están enviando. Te llega un correo con lo que ha salido.", "Approved: they're going out. You'll get an e-mail with what went out.") : T(`Aprobado. Salen el ${dmy(info.date, true)}.`, `Approved. They go out on ${dmy(info.date, false)}.`))
      : T(`${done.sent} enviadas · ${eur(done.total ?? 0)}${done.more ? ` · ${done.more} más en unos minutos` : ""}`, `${done.sent} sent · ${eur(done.total ?? 0)}${done.more ? ` · ${done.more} more in a few minutes` : ""}`)
  ) : null;

  return (
    <div className="aga notranslate" translate="no">
      <div className="aga-card">
        <div className="aga-brand"><span className="aga-orb"><Ico d={P.agent} s={16} /></span><span><b>{T("Agente de facturación", "Billing agent")}</b>{info?.company && <small>{info.company}</small>}</span></div>
        {!info && !err && <div className="aga-load"><i /><i /><i /></div>}
        {errText && !done && <div className="aga-msg is-err"><Ico d={P.alert} />{errText}</div>}
        {info && !err && (
          <>
            <div className={`aga-hero ${done ? "is-done" : ""}`}>
              <span className="aga-ic"><Ico d={done ? P.check : icon} s={22} /></span>
              <small>{eyebrow}</small>
              <h1>{title}</h1>
              {(state === "ready" || done) && <div className="aga-big"><b>{big}</b><span>{sub}</span></div>}
            </div>
            {done ? (
              <div className="aga-msg is-ok"><Ico d={P.check} />{result}</div>
            ) : state === "done" ? (
              <div className="aga-msg is-ok"><Ico d={P.check} />{info.a === "paid" ? T("Esta factura ya está pagada.", "This invoice is already paid.") : T("Ya estaba aprobado.", "It was already approved.")}</div>
            ) : state === "none" ? (
              <div className="aga-msg"><Ico d={P.check} />{T("No hay nada que enviar ahora mismo.", "There's nothing to send right now.")}</div>
            ) : state === "gone" ? (
              <div className="aga-msg"><Ico d={P.alert} />{T("Esta factura ya no está pendiente.", "This invoice isn't waiting any more.")}</div>
            ) : (
              <>
                {note && <p className="aga-note">{note}</p>}
                <button className="aga-go" disabled={busy} onClick={() => void go()}>{busy ? <span className="aga-sp" /> : <Ico d={icon} s={17} />}{busy ? T("Un momento…", "One moment…") : cta}</button>
              </>
            )}
            {done?.failed && done.failed.length > 0 && (
              <ul className="aga-fail">{done.failed.slice(0, 6).map((f) => <li key={f.number}><b>{f.number} · {f.client}</b><small>{f.error}</small></li>)}</ul>
            )}
          </>
        )}
        <a className="aga-open" href="/billing?view=agent">{T("Abrir el agente", "Open the agent")} →</a>
      </div>
      <p className="aga-foot">{T("Atebiz · enlace firmado de tu agente de facturación", "Atebiz · a signed link from your billing agent")}</p>
    </div>
  );
}
