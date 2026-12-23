/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * /bridge — the client portal (Enterprise, 2026-12-21, SQL 222). No app sign-in: the client's people
 * have their own Bridge accounts (e-mail + password). /bridge/welcome/<token> is the invite / reset
 * link the team copies from the client's Bridge section: the person picks a password and is in.
 * The session token lives in localStorage; every read is bridge_view(token).
 */
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import BridgeView, { BI } from "./BridgeView";
import { bridgeLogin, bridgeLogout, bridgeSetPassword, bridgeToken, bridgeView, bridgeWelcome, bridgeFileUrl, setBridgeToken, type BridgeData, type BridgeFile } from "./bridgeApi";
import "./BridgePortal.css";

type St = { k: "loading" } | { k: "login"; note?: string } | { k: "in"; data: BridgeData };

export default function BridgePortal() {
  const { token: invite } = useParams();
  const nav = useNavigate();
  const [st, setSt] = useState<St>({ k: "loading" });

  const load = async (note?: string) => {
    const t = bridgeToken();
    if (!t) { setSt({ k: "login", note }); return; }
    const v = await bridgeView(t);
    if (v === "session" || !v) { setBridgeToken(null); setSt({ k: "login", note: v === "session" ? note ?? "Your session ended — please sign in again." : "We couldn't reach the portal. Try again in a moment." }); return; }
    setSt({ k: "in", data: v });
    document.title = `${v.client?.name ?? "Bridge"} · ${v.company?.name ?? ""}`;
  };
  useEffect(() => { document.title = "Bridge"; if (!invite) void load(); }, [invite]); // eslint-disable-line react-hooks/exhaustive-deps

  if (invite) return <Welcome token={invite} onIn={() => { nav("/bridge", { replace: true }); void load(); }} />;
  if (st.k === "loading") return <div className="brp-page"><div className="brp-load"><span className="brp-spin" /></div></div>;
  if (st.k === "login") return <Login note={st.note} onIn={() => void load()} />;

  const onFile = async (f: BridgeFile, download: boolean) => {
    const t = bridgeToken(); if (!t) { void load(); return; }
    const w = download ? null : window.open("about:blank", "_blank");
    const url = await bridgeFileUrl(t, f.id, download);
    if (!url) { w?.close(); void load(); return; }
    if (w) w.location.href = url; else window.location.href = url;
  };
  const signOut = async () => { const t = bridgeToken(); if (t) await bridgeLogout(t); setBridgeToken(null); setSt({ k: "login", note: "You're signed out." }); };
  return <BridgeView data={st.data} onFile={onFile} onSignOut={() => void signOut()} />;
}

function Shell({ children, side }: { children: ReactNode; side?: { title: string; text: string } }) {
  return (
    <div className="brp-page">
      <div className="brp-split">
        <aside className="brp-side">
          <span className="brp-logo">{BI.bridge}<b>Bridge</b></span>
          <div className="brp-side-t">
            <h1>{side?.title ?? "Your project, always within reach"}</h1>
            <p>{side?.text ?? "The documents we share with you, how the work is going, billing month by month, and a quick way to book time with us."}</p>
          </div>
          <ul className="brp-points">
            <li>{BI.folder}<span>Your documents, in one place</span></li>
            <li>{BI.home}<span>Progress, phases and next sessions</span></li>
            <li>{BI.euro}<span>Time worked and invoices</span></li>
            <li>{BI.cal}<span>Book a meeting with the team</span></li>
          </ul>
          <span className="brp-orb is-a" /><span className="brp-orb is-b" />
        </aside>
        <main className="brp-form-w">{children}</main>
      </div>
    </div>
  );
}

function Login({ note, onIn }: { note?: string; onIn: () => void }) {
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !pw) { setErr("Enter your e-mail and password."); return; }
    setBusy(true); setErr(null);
    const r = await bridgeLogin(email.trim(), pw);
    setBusy(false);
    if (r.token) { setBridgeToken(r.token); onIn(); return; }
    setErr(r.error === "locked" ? "Too many tries. Wait 15 minutes and try again." : r.error === "off" ? "This portal isn't open right now. Ask your contact at the company." : "That e-mail and password don't match.");
  };
  return (
    <Shell>
      <form className="brp-form" onSubmit={(e) => void submit(e)}>
        <h2>Sign in</h2>
        <p className="brp-lead">Use the e-mail your project team invited.</p>
        {note && <p className="brp-note">{note}</p>}
        <label className="brp-f"><span>E-mail</span><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></label>
        <label className="brp-f"><span>Password</span>
          <span className="brp-pw"><input type={show ? "text" : "password"} autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
            <button type="button" onClick={() => setShow((x) => !x)}>{show ? "Hide" : "Show"}</button></span>
        </label>
        {err && <p className="brp-err">{err}</p>}
        <button className="brp-go" disabled={busy}>{busy ? <span className="brp-spin is-w" /> : <>Sign in{BI.chev}</>}</button>
        <p className="brp-help">Forgot your password? Ask your contact on the project team for a new link.</p>
      </form>
    </Shell>
  );
}

function Welcome({ token, onIn }: { token: string; onIn: () => void }) {
  const [who, setWho] = useState<Awaited<ReturnType<typeof bridgeWelcome>> | "bad" | null>(null);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void bridgeWelcome(token).then((w) => setWho(w ?? "bad")); }, [token]);
  const checks = [
    { ok: pw.length >= 10, t: "At least 10 characters" },
    { ok: /[a-z]/i.test(pw) && /[0-9\W_]/.test(pw), t: "Letters and a number or symbol" },
    { ok: !!pw && pw === pw2, t: "Both match" },
  ];
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (checks.some((c) => !c.ok)) { setErr("Check the password rules below."); return; }
    setBusy(true); setErr(null);
    const r = await bridgeSetPassword(token, pw);
    setBusy(false);
    if (r.token) { setBridgeToken(r.token); onIn(); return; }
    setErr(r.error === "short" ? "Use at least 10 characters." : "This link has expired. Ask your contact for a new one.");
  };
  if (who === null) return <div className="brp-page"><div className="brp-load"><span className="brp-spin" /></div></div>;
  if (who === "bad") return (
    <Shell side={{ title: "This link has expired", text: "Invite links work for 14 days and only once. Your contact on the project team can send you a new one." }}>
      <div className="brp-form"><h2>Link not valid</h2><p className="brp-lead">Ask your contact for a new link, or sign in if you already have a password.</p><a className="brp-go" href="/bridge">Go to sign in{BI.chev}</a></div>
    </Shell>
  );
  const first = (who.name || "").trim().split(/\s+/)[0];
  return (
    <Shell side={{ title: `${who.company ?? "Your team"} opened a space for ${who.client ?? "you"}`, text: "Choose a password and you're in. From then on, sign in with your e-mail and that password." }}>
      <form className="brp-form" onSubmit={(e) => void submit(e)}>
        <h2>{first ? `Welcome, ${first}` : "Welcome"}</h2>
        <p className="brp-lead">{who.has_password ? "Choose a new password for " : "Choose a password for "}<b>{who.email}</b></p>
        <label className="brp-f"><span>Password</span><input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /></label>
        <label className="brp-f"><span>Repeat it</span><input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
        <ul className="brp-checks">{checks.map((c) => <li key={c.t} className={c.ok ? "is-ok" : ""}>{BI.check}{c.t}</li>)}</ul>
        {err && <p className="brp-err">{err}</p>}
        <button className="brp-go" disabled={busy}>{busy ? <span className="brp-spin is-w" /> : <>Save and enter{BI.chev}</>}</button>
      </form>
    </Shell>
  );
}
