/* =====================================================================
   BASE 2026-12-02 · Billing › Agent — add the mailbox the e-mails go out from, without leaving the agent.
   Gmail or Outlook: their own sign-in in a popup (any account). Any other address (IONOS, your domain…): the
   mailbox's address and password over SMTP — the password goes straight to the server (marketing-hub
   "smtp_connect", connected_account_tokens) and never comes back. The new mailbox is handed back so the agent
   can use it at once.
   ===================================================================== */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { addAccount, connectSmtp, IONOS_SMTP_HOSTS, providerReady } from "../../../../components/api/connectedAccounts";
import { I, Ico } from "../flows/flowsUi";

type Kind = "pick" | "smtp";
const LOCK = "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4";
const okMail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim());

export default function AddMailbox({ onAdded, onClose }: { onAdded: (accountId: string) => void; onClose: () => void }) {
  const [kind, setKind] = useState<Kind>("pick");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [name, setName] = useState("");
  const [adv, setAdv] = useState(false);
  const [host, setHost] = useState("");
  const [port, setPort] = useState("465");
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [busy, onClose]);

  const oauth = async (p: "google" | "microsoft") => {
    setBusy(p); setErr(null);
    const r = await addAccount(p, ["mail"]);
    setBusy(null);
    if (r.error || !r.account) { setErr(r.error ?? "It didn't connect — try again."); return; }
    onAdded(r.account.id);
  };
  const smtp = async () => {
    if (!okMail(email) || !pass) return;
    setBusy("smtp"); setErr(null);
    const r = await connectSmtp({ email: email.trim(), password: pass, name: name.trim() || undefined, host: host.trim() || undefined, port: Number(port) || 465 });
    setBusy(null); setPass("");
    if (r.error || !r.account) { setErr(r.error ?? "The server didn't accept the address and password."); return; }
    onAdded(r.account.id);
  };
  const guess = email.includes("@") ? email.split("@")[1].toLowerCase() : "";
  const isGmail = /^(gmail|googlemail)\.com$/.test(guess);
  const isMs = /^(outlook|hotmail|live|msn)\.[a-z.]+$/.test(guess);

  return createPortal(
    <div className="agm-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="agm" role="dialog" aria-modal="true" aria-label="Add a mailbox">
        <header className="agm-h">
          {kind === "smtp" && <button className="agm-back-b" onClick={() => { setKind("pick"); setErr(null); }} disabled={!!busy} aria-label="Back"><Ico d={I.left} s={16} /></button>}
          <span className="agm-ic"><Ico d={I.mail} s={17} /></span>
          <span className="agm-t"><b>{kind === "pick" ? "Add a mailbox" : "Your own address"}</b><small>{kind === "pick" ? "The invoices and the agent's report go out from it" : "IONOS, your own domain or any mailbox with SMTP"}</small></span>
          <button className="agm-x" onClick={onClose} disabled={!!busy} aria-label="Close"><Ico d={I.x} s={16} /></button>
        </header>

        {kind === "pick" ? (
          <div className="agm-opts">
            <button className="agm-opt" onClick={() => void oauth("google")} disabled={!!busy || !providerReady("google")}>
              <span className="agm-logo is-g">G</span><span><b>Gmail / Google Workspace</b><small>{busy === "google" ? "Finish signing in in the window that opened…" : "Sign in with Google — any account"}</small></span><Ico d={I.right} s={15} />
            </button>
            <button className="agm-opt" onClick={() => void oauth("microsoft")} disabled={!!busy || !providerReady("microsoft")}>
              <span className="agm-logo is-o">O</span><span><b>Outlook / Microsoft 365</b><small>{busy === "microsoft" ? "Finish signing in in the window that opened…" : "Sign in with Microsoft — any account"}</small></span><Ico d={I.right} s={15} />
            </button>
            <button className="agm-opt" onClick={() => { setKind("smtp"); setErr(null); }} disabled={!!busy}>
              <span className="agm-logo is-s">@</span><span><b>Your own address</b><small>facturas@yourcompany.com — IONOS or any SMTP server</small></span><Ico d={I.right} s={15} />
            </button>
          </div>
        ) : (
          <form className="agm-form" onSubmit={(e) => { e.preventDefault(); void smtp(); }}>
            <label><span>E-mail address</span><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="facturas@yourcompany.com" autoFocus /></label>
            {(isGmail || isMs) && <p className="agm-hint"><Ico d={I.info} s={13} />{isGmail ? "That's a Gmail address — connect it with Google instead." : "That's a Microsoft address — connect it with Outlook instead."}</p>}
            <label><span>The mailbox's password</span><input type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="••••••••" /></label>
            <label><span>Name the clients see <em>optional</em></span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Brazo · Facturación" /></label>
            <button type="button" className="agm-adv" onClick={() => setAdv(!adv)}><Ico d={adv ? I.up : I.down} s={13} />{adv ? "Hide the server" : "Another server (not IONOS)"}</button>
            {adv && (
              <div className="agm-row">
                <label><span>SMTP server</span><input value={host} onChange={(e) => setHost(e.target.value)} placeholder={IONOS_SMTP_HOSTS[0]} /></label>
                <label className="is-port"><span>Port</span><input inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} /></label>
              </div>
            )}
            <p className="agm-note"><Ico d={LOCK} s={12} />The password goes straight to the server, which signs in once to check it and keeps it there; the app never shows it again.</p>
            <button className="agm-go" type="submit" disabled={!!busy || !okMail(email) || !pass}>{busy === "smtp" ? "Checking the mailbox…" : "Connect it"}</button>
          </form>
        )}
        {err && <p className="agm-err"><Ico d={I.alert} s={14} />{err}</p>}
      </div>
    </div>,
    document.body,
  );
}
