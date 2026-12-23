/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Clients › Bridge — the client's own portal, set up by the team (Enterprise, 2026-12-21, SQL 222).
 * Switch it on, pick the folders they see (a folder shares everything inside it), whether amounts show,
 * a welcome note and a booking page; add the client's people and copy each one's invite link (they choose
 * a password at /bridge/welcome/…, then sign in at /bridge). Preview shows exactly what they will see.
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../api/supabase";
import BridgeView, { BI } from "../bridge/BridgeView";
import { bridgeInviteLink, bridgeInviteMail, bridgeMakePassword, bridgePreview, bridgeTeamSetPassword, bridgeUrl, type BridgeData, type BridgePortalRow, type BridgeUserRow } from "../bridge/bridgeApi";
import { sendOutlookMail } from "../../api/outlookSync";
import "./ClientBridge.css";

type Folder = { id: string; parent_id: string | null; name: string; sort: number | null };
type Page = { id: string; slug: string; title: string | null; is_on: boolean; user_id: string; who: string };
type Contact = { name: string; email: string };
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const ago = (iso: string | null) => {
  if (!iso) return "";
  const d = Math.round((Date.now() - Date.parse(iso)) / 864e5);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 30 ? `${d} days ago` : new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
};
/** a stable soft colour per person */
const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const initials = (s: string) => s.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`cbr-sw ${on ? "is-on" : ""}`} onClick={() => onChange(!on)}><i /></button>;
}

export default function ClientBridge({ clientId, clientName, tenantId, contacts }: { clientId: string; clientName: string; tenantId: string | null; contacts: Contact[] }) {
  const [portal, setPortal] = useState<BridgePortalRow | null>(null);
  const [ready, setReady] = useState(false);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [shared, setShared] = useState<Set<string>>(new Set());
  const [users, setUsers] = useState<BridgeUserRow[]>([]);
  const [pages, setPages] = useState<Page[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [welcome, setWelcome] = useState("");
  const [add, setAdd] = useState<{ name: string; email: string }>({ name: "", email: "" });
  const [links, setLinks] = useState<Record<string, string>>({});
  /** what just happened on a person's row: invite sent / link copied / password set (with the password, this session only) */
  const [note, setNote] = useState<Record<string, { k: "sent" | "copied" | "pw"; pw?: string; err?: string }>>({});
  const [busyU, setBusyU] = useState<string | null>(null);
  /** the add row: "invite" e-mails a link; "password" sets one now */
  const [mode, setMode] = useState<"invite" | "password">("invite");
  const [pw, setPw] = useState("");
  /** a person whose password is being set from their row */
  const [pwFor, setPwFor] = useState<{ id: string; pw: string } | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [menuAt, setMenuAt] = useState<{ right: number; top?: number; bottom?: number } | null>(null);
  const openMenu = (id: string, el: HTMLElement) => {
    if (menuFor === id) { setMenuFor(null); return; }
    const r = el.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - r.right);
    setMenuAt(window.innerHeight - r.bottom < 210 ? { right, bottom: window.innerHeight - r.top + 6 } : { right, top: r.bottom + 6 });
    setMenuFor(id);
  };
  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("resize", close); window.addEventListener("scroll", close, true); window.addEventListener("keydown", key);
    return () => { window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); window.removeEventListener("keydown", key); };
  }, [menuFor]);
  const [copied, setCopied] = useState<string | null>(null);
  const [preview, setPreview] = useState<BridgeData | null | "loading">(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());

  const load = async () => {
    const [p, f, files, pg] = await Promise.all([
      supabase.from("bridge_portals").select("*").eq("client_id", clientId).maybeSingle(),
      supabase.from("client_folders").select("id, parent_id, name, sort").eq("client_id", clientId).order("sort").order("name"),
      supabase.from("client_files").select("folder_id").eq("client_id", clientId),
      supabase.from("mk_booking_pages").select("id, slug, title, is_on, user_id"),
    ]);
    if (p.error && /bridge_portals/.test(p.error.message)) { setErr("Bridge isn't set up in the database yet (SQL 222)."); setReady(true); return; }
    const row = (p.data as BridgePortalRow) ?? null;
    setPortal(row); setWelcome(row?.welcome ?? "");
    setFolders((f.data as Folder[]) ?? []);
    const c = new Map<string, number>(); for (const x of (files.data as any[]) ?? []) if (x.folder_id) c.set(x.folder_id, (c.get(x.folder_id) ?? 0) + 1);
    setCounts(c);
    const ids = [...new Set(((pg.data as any[]) ?? []).map((x) => x.user_id))];
    const { data: prof } = ids.length ? await supabase.from("profiles").select("id, first_name, last_name, email").in("id", ids) : { data: [] as any[] };
    const nm = new Map(((prof as any[]) ?? []).map((x) => [x.id, [x.first_name, x.last_name].filter(Boolean).join(" ") || x.email || "Someone"]));
    setPages((((pg.data as any[]) ?? []).map((x) => ({ ...x, who: nm.get(x.user_id) ?? "Someone" }))) as Page[]);
    if (row) {
      const [bf, bu] = await Promise.all([
        supabase.from("bridge_folders").select("folder_id").eq("portal_id", row.id),
        supabase.from("bridge_users").select("*").eq("portal_id", row.id).order("created_at"),
      ]);
      setShared(new Set(((bf.data as any[]) ?? []).map((x) => x.folder_id)));
      setUsers((bu.data as BridgeUserRow[]) ?? []);
    }
    setReady(true);
  };
  useEffect(() => { void load(); }, [clientId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** the portal row (made the first time something is set) */
  const ensure = async (patch: Partial<BridgePortalRow> = {}): Promise<BridgePortalRow | null> => {
    if (portal) {
      const { data, error } = await supabase.from("bridge_portals").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", portal.id).select().single();
      if (error) { setErr(error.message); return null; }
      setPortal(data as BridgePortalRow); return data as BridgePortalRow;
    }
    const { data, error } = await supabase.from("bridge_portals").insert({ client_id: clientId, ...(tenantId ? { tenant_id: tenantId } : {}), ...patch }).select().single();
    if (error) { setErr(error.message); return null; }
    setPortal(data as BridgePortalRow); return data as BridgePortalRow;
  };

  const kids = useMemo(() => {
    const m = new Map<string | null, Folder[]>();
    for (const f of folders) { const k = f.parent_id; m.set(k, [...(m.get(k) ?? []), f]); }
    return m;
  }, [folders]);
  const parentOf = useMemo(() => new Map(folders.map((f) => [f.id, f.parent_id])), [folders]);
  /** shared because a folder above it is */
  const inherited = (id: string) => { let p = parentOf.get(id) ?? null; while (p) { if (shared.has(p)) return true; p = parentOf.get(p) ?? null; } return false; };
  const total = (id: string): number => (counts.get(id) ?? 0) + (kids.get(id) ?? []).reduce((s, k) => s + total(k.id), 0);
  const sharedFiles = folders.filter((f) => shared.has(f.id)).reduce((s, f) => s + total(f.id), 0);
  const toggleFolder = async (f: Folder) => {
    const row = portal ?? (await ensure());
    if (!row) return;
    if (shared.has(f.id)) {
      setShared((s) => { const n = new Set(s); n.delete(f.id); return n; });
      const { error } = await supabase.from("bridge_folders").delete().eq("portal_id", row.id).eq("folder_id", f.id);
      if (error) { setErr(error.message); void load(); }
    } else {
      setShared((s) => new Set(s).add(f.id));
      const { error } = await supabase.from("bridge_folders").insert({ portal_id: row.id, folder_id: f.id, ...(tenantId ? { tenant_id: tenantId } : {}) });
      if (error) { setErr(error.message); void load(); }
    }
  };

  const addUser = async () => {
    const email = add.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) { setErr("That e-mail address doesn't look right."); return; }
    if (mode === "password" && pw.length < 10) { setErr("Use a password of at least 10 characters (Generate makes one)."); return; }
    const row = portal ?? (await ensure());
    if (!row) return;
    setBusyU("add");
    const { data, error } = await supabase.from("bridge_users").insert({ portal_id: row.id, email, name: add.name.trim() || null, is_on: true, ...(tenantId ? { tenant_id: tenantId } : {}) }).select().single();
    if (error) { setBusyU(null); setErr(/bridge_users_email_uq|duplicate/i.test(error.message) ? "That e-mail already has a Bridge account." : error.message); return; }
    const u = data as BridgeUserRow;
    setUsers((us) => [...us, u]);
    setErr(null);
    if (mode === "password") await savePassword(u, pw); else await sendInvite(u);
    setAdd({ name: "", email: "" }); setPw(mode === "password" ? bridgeMakePassword() : ""); setBusyU(null);
  };
  const flag = (id: string, v: { k: "sent" | "copied" | "pw"; pw?: string; err?: string }) => setNote((n) => ({ ...n, [id]: v }));
  /** a fresh invite / reset link, e-mailed from your Outlook; if that can't go, it's copied instead */
  const sendInvite = async (u: BridgeUserRow) => {
    setBusyU(u.id);
    const url = await bridgeInviteLink(u.id);
    if (!url) { setBusyU(null); setErr("Couldn't make the link. Try again."); return; }
    setLinks((l) => ({ ...l, [u.id]: url }));
    setUsers((us) => us.map((x) => (x.id === u.id ? { ...x, invited_at: new Date().toISOString() } : x)));
    const m = bridgeInviteMail({ name: u.name, clientName, link: url, reset: u.has_password });
    const r = await sendOutlookMail({ to: [u.email], subject: m.subject, html: m.html, ref: `bridge:${u.id}` });
    if (r.ok) flag(u.id, { k: "sent" });
    else {
      try { await navigator.clipboard.writeText(url); } catch { /* shown below */ }
      flag(u.id, { k: "copied", err: r.needsMailPermission || /Connect Outlook/i.test(r.error ?? "") ? "Outlook can't send mail from here yet" : r.error ?? "Couldn't send" });
    }
    setBusyU(null);
  };
  const savePassword = async (u: BridgeUserRow, p: string) => {
    if (p.length < 10) { setErr("Use a password of at least 10 characters (Generate makes one)."); return false; }
    setBusyU(u.id);
    const r = await bridgeTeamSetPassword(u.id, p);
    setBusyU(null);
    if (r.error) { setErr(r.error === "short" ? "Use a password of at least 10 characters." : r.error); return false; }
    setUsers((us) => us.map((x) => (x.id === u.id ? { ...x, has_password: true } : x)));
    flag(u.id, { k: "pw", pw: p });
    setPwFor(null);
    return true;
  };
  const accessText = (u: BridgeUserRow, p: string) => `Sign in at ${bridgeUrl()}\nE-mail: ${u.email}\nPassword: ${p}`;
  const copyAccess = async (u: BridgeUserRow, p: string) => { try { await navigator.clipboard.writeText(accessText(u, p)); setCopied(u.id); window.setTimeout(() => setCopied((c) => (c === u.id ? null : c)), 2200); } catch { /* visible on the row */ } };
  const setUserOn = async (u: BridgeUserRow, on: boolean) => {
    setUsers((us) => us.map((x) => (x.id === u.id ? { ...x, is_on: on } : x)));
    const { error } = await supabase.from("bridge_users").update({ is_on: on }).eq("id", u.id);
    if (error) { setErr(error.message); void load(); return; }
    if (!on) await supabase.rpc("bridge_kick", { p_user: u.id });
  };
  const removeUser = async (u: BridgeUserRow) => {
    setUsers((us) => us.filter((x) => x.id !== u.id));
    const { error } = await supabase.from("bridge_users").delete().eq("id", u.id);
    if (error) { setErr(error.message); void load(); }
  };
  const openPreview = async () => { setPreview("loading"); setPreview(await bridgePreview(clientId)); };
  const previewFile = async (f: { id: string; name: string }, download: boolean) => {
    const { data: row } = await supabase.from("client_files").select("storage_path").eq("id", f.id).maybeSingle();
    if (!(row as any)?.storage_path) return;
    const { data } = await supabase.storage.from("client-files").createSignedUrl((row as any).storage_path, 120, download ? { download: f.name } : undefined);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank");
  };

  if (!ready) return <div className="cbr"><div className="cbr-load"><span className="cbr-spin" /></div></div>;
  const on = !!portal?.is_on;
  const suggestions = contacts.filter((c) => EMAIL_RE.test(c.email) && !users.some((u) => u.email.toLowerCase() === c.email.toLowerCase()));
  const pagesOn = pages.filter((p) => p.is_on || p.id === portal?.booking_page_id);
  const active = users.filter((u) => u.is_on && u.has_password).length;
  const status = (u: BridgeUserRow) => !u.is_on ? { c: "is-off", t: "Off" } : u.has_password ? { c: "is-in", t: u.last_login ? `Signed in ${ago(u.last_login)}` : "Ready" } : u.invited_at ? { c: "is-inv", t: `Invited ${ago(u.invited_at)}` } : { c: "", t: "No access yet" };

  const Tree = ({ parent, depth }: { parent: string | null; depth: number }): ReactNode => (
    <>
      {(kids.get(parent) ?? []).map((f) => {
        const own = shared.has(f.id), via = !own && inherited(f.id), sub = kids.get(f.id) ?? [], isOpen = !closed.has(f.id);
        return (
          <div key={f.id}>
            <div className={`cbr-fi ${own ? "is-on" : via ? "is-via" : ""}`} style={{ paddingLeft: 6 + depth * 20 } as CSSProperties}
              onClick={() => { if (!via) void toggleFolder(f); }} role="checkbox" aria-checked={own || via} tabIndex={via ? -1 : 0}
              onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !via) { e.preventDefault(); void toggleFolder(f); } }}
              title={via ? "Shared with the folder above" : own ? "Shared — click to stop" : "Click to share this folder and everything in it"}>
              {sub.length > 0 ? (
                <button type="button" className={`cbr-tw ${isOpen ? "is-open" : ""}`} aria-label={isOpen ? "Fold" : "Unfold"}
                  onClick={(e) => { e.stopPropagation(); setClosed((s) => { const n = new Set(s); if (n.has(f.id)) n.delete(f.id); else n.add(f.id); return n; }); }}>{BI.chev}</button>
              ) : <span className="cbr-tw is-none" />}
              <span className="cbr-chk" aria-hidden="true">{BI.check}</span>
              <span className="cbr-fic">{BI.folder}</span>
              <span className="cbr-fn">{f.name}</span>
              <em>{total(f.id)}</em>
            </div>
            {sub.length > 0 && isOpen && <Tree parent={f.id} depth={depth + 1} />}
          </div>
        );
      })}
    </>
  );

  return (
    <div className="cbr">
      <header className="cw-tabhead cbr-head">
        <span className="cw-tabhead-ico">{BI.bridge}</span>
        <div className="cw-tabhead-t"><h2>Bridge</h2></div>
        <div className="cbr-head-a">
          <button type="button" className="cbr-btn" onClick={() => void openPreview()} disabled={!portal}>{BI.open}Preview</button>
          <button type="button" className="cbr-btn" onClick={() => { void navigator.clipboard?.writeText(bridgeUrl()); setCopied("portal"); window.setTimeout(() => setCopied(null), 2000); }} title={bridgeUrl()}>
            {copied === "portal" ? BI.check : BI.link}{copied === "portal" ? "Copied" : "Copy sign-in link"}
          </button>
          <label className={`cbr-open ${on ? "is-on" : ""}`}><span>{on ? "Open" : "Closed"}</span><Switch on={on} label="Portal open" onChange={(v) => void ensure({ is_on: v })} /></label>
        </div>
      </header>
      {err && <p className="cbr-err" onClick={() => setErr(null)}>{err}</p>}

      <ol className="cbr-steps">
      <li className={`cbr-step ${users.length ? "is-ok" : ""}`} id={`cbr-people-${clientId}`} style={{ ["--i" as any]: 1 } as CSSProperties}>
        <div className="cbr-step-l">
          <span className="cbr-step-n">{users.length ? BI.check : 1}</span>
          <b>People</b>
          <span className="cbr-step-s">{users.length ? `${users.length} invited · ${active} signed in` : "Nobody yet"}</span>
        </div>
        <div className="cbr-step-r">
          <form className={`cbr-comp ${mode === "password" ? "is-pw" : ""}`} onSubmit={(e) => { e.preventDefault(); void addUser(); }}>
            <span className="cbr-comp-av">{add.name.trim() || add.email.trim() ? initials(add.name.trim() || add.email.trim()) : BI.users}</span>
            <input className="is-name" placeholder="Name" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} aria-label="Name" />
            <i className="cbr-comp-sep" />
            <input className="is-mail" placeholder="E-mail" type="email" value={add.email} onChange={(e) => setAdd({ ...add, email: e.target.value })} aria-label="E-mail" />
            {mode === "password" && (
              <>
                <i className="cbr-comp-sep" />
                <span className="cbr-comp-pw">
                  {BI.key}
                  <input value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password" spellCheck={false} />
                  <button type="button" onClick={() => setPw(bridgeMakePassword())} title="Make a new random password" aria-label="Generate">{BI.spark}</button>
                </span>
              </>
            )}
            <span className="cbr-mode" role="radiogroup" aria-label="How they get in">
              <button type="button" role="radio" aria-checked={mode === "invite"} className={mode === "invite" ? "is-on" : ""} onClick={() => setMode("invite")} title="We e-mail them a link to choose their own password">{BI.mail}</button>
              <button type="button" role="radio" aria-checked={mode === "password"} className={mode === "password" ? "is-on" : ""} onClick={() => { setMode("password"); if (!pw) setPw(bridgeMakePassword()); }} title="You set the password now and give it to them">{BI.key}</button>
            </span>
            <button type="submit" className="cbr-comp-go" disabled={!EMAIL_RE.test(add.email.trim()) || busyU === "add" || (mode === "password" && pw.length < 10)}>
              {busyU === "add" ? <span className="cbr-spin is-w" /> : mode === "invite" ? BI.mail : BI.check}<span>{mode === "invite" ? "Send invite" : "Create access"}</span>
            </button>
          </form>
          {suggestions.length > 0 && (
            <div className="cbr-sugg">
              <span>From their contacts</span>
              {suggestions.slice(0, 5).map((c) => (
                <button key={c.email} type="button" onClick={() => setAdd({ name: c.name, email: c.email })} title={c.email}><i>{initials(c.name || c.email)}</i>{c.name || c.email}</button>
              ))}
            </div>
          )}
          {users.length > 0 && (
            <ul className="cbr-users">
              {users.map((u, k) => {
                const s = status(u);
                const n = note[u.id];
                return (
                  <li key={u.id} className={`${u.is_on ? "" : "is-off"} ${menuFor === u.id ? "is-menu" : ""}`} style={{ ["--k" as any]: k } as CSSProperties}>
                    <span className="cbr-av" style={{ ["--h" as any]: hue(u.email) } as CSSProperties}>{initials(u.name || u.email)}</span>
                    <span className="cbr-u"><b>{u.name || u.email}</b><em>{u.email}</em></span>
                    <span className={`cbr-ust ${s.c}`}><i />{s.t}</span>
                    <Switch on={u.is_on} label="Access" onChange={(v) => void setUserOn(u, v)} />
                    <span className="cbr-more">
                      <button type="button" className={`cbr-ib ${menuFor === u.id ? "is-on" : ""}`} onClick={(e) => openMenu(u.id, e.currentTarget)} aria-label="More" aria-haspopup="menu" aria-expanded={menuFor === u.id}>
                        {busyU === u.id ? <span className="cbr-spin" /> : <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="18.5" cy="12" r="1.7" /></svg>}
                      </button>
                      {menuFor === u.id && menuAt && createPortal(
                        <div className="cbr-pop">
                          <div className="cbr-menu-layer" onMouseDown={() => setMenuFor(null)} />
                          <div className={`cbr-menu ${menuAt.bottom != null ? "is-up" : ""}`} role="menu" style={menuAt}>
                            <button type="button" role="menuitem" onClick={() => { setMenuFor(null); void sendInvite(u); }}>{BI.mail}<span><b>{u.has_password ? "Reset by e-mail" : "Send invite"}</b><em>{u.has_password ? "A link to choose a new password" : "A link to choose their password"}</em></span></button>
                            <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setPwFor({ id: u.id, pw: bridgeMakePassword() }); }}>{BI.key}<span><b>Set password</b><em>You choose it and give it to them</em></span></button>
                            <i />
                            <button type="button" role="menuitem" className="is-del" onClick={() => { setMenuFor(null); void removeUser(u); }}>{BI.x}<span><b>Remove access</b></span></button>
                          </div>
                        </div>,
                        document.body,
                      )}
                    </span>
                    {pwFor?.id === u.id && (
                      <form className="cbr-rowx is-edit" onSubmit={(e) => { e.preventDefault(); void savePassword(u, pwFor.pw); }}>
                        <span className="cbr-comp-pw is-row">
                          {BI.key}
                          <input value={pwFor.pw} onChange={(e) => setPwFor({ id: u.id, pw: e.target.value })} aria-label="New password" spellCheck={false} autoFocus />
                          <button type="button" onClick={() => setPwFor({ id: u.id, pw: bridgeMakePassword() })} title="Make a new random password" aria-label="Generate">{BI.spark}</button>
                        </span>
                        <button type="button" className="cbr-txt" onClick={() => setPwFor(null)}>Cancel</button>
                        <button type="submit" className="cbr-btn is-pri" disabled={pwFor.pw.length < 10 || busyU === u.id}>{busyU === u.id ? <span className="cbr-spin is-w" /> : BI.check}Save password</button>
                      </form>
                    )}
                    {n && pwFor?.id !== u.id && (
                      <div className={`cbr-rowx is-note is-${n.k}`}>
                        {n.k === "sent" && <span>{BI.check}{`Invite e-mailed from your Outlook`}</span>}
                        {n.k === "copied" && (
                          <span>{`${n.err ?? "Couldn't send"} — the link is copied.`}
                            <button type="button" onClick={() => { void navigator.clipboard?.writeText(links[u.id] ?? ""); setCopied(u.id); window.setTimeout(() => setCopied((c) => (c === u.id ? null : c)), 2200); }}>{copied === u.id ? "Copied" : "Copy link"}</button>
                          </span>
                        )}
                        {n.k === "pw" && (
                          <span>{BI.check}Password<code>{n.pw}</code>
                            <button type="button" onClick={() => void copyAccess(u, n.pw!)}>{copied === u.id ? "Copied" : "Copy sign-in details"}</button>
                          </span>
                        )}
                        <button type="button" className="cbr-x" onClick={() => setNote((m) => { const x = { ...m }; delete x[u.id]; return x; })} aria-label="Hide">{BI.x}</button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </li>

      <li className={`cbr-step ${shared.size ? "is-ok" : ""}`} id={`cbr-docs-${clientId}`} style={{ ["--i" as any]: 2 } as CSSProperties}>
        <div className="cbr-step-l">
          <span className="cbr-step-n">{shared.size ? BI.check : 2}</span>
          <b>Documents</b>
          <span className="cbr-step-s">{shared.size ? `${shared.size} folder${shared.size === 1 ? "" : "s"} · ${sharedFiles} file${sharedFiles === 1 ? "" : "s"}` : "Nothing shared yet"}</span>
        </div>
        <div className="cbr-step-r">
          {folders.length === 0 ? <p className="cbr-hint">This client has no folders yet. Make them in Folders.</p> : <div className="cbr-tree"><Tree parent={null} depth={0} /></div>}
        </div>
      </li>

      <li className={`cbr-step ${portal?.booking_page_id || portal?.welcome ? "is-ok" : ""}`} style={{ ["--i" as any]: 3 } as CSSProperties}>
        <div className="cbr-step-l">
          <span className="cbr-step-n">{portal?.booking_page_id || portal?.welcome ? BI.check : 3}</span>
          <b>Their portal</b>
          <span className="cbr-step-s">{portal?.show_amounts ? "With amounts" : "Days only"}{portal?.booking_page_id ? " · booking on" : ""}</span>
        </div>
        <div className="cbr-step-r cbr-set">
        <div className="cbr-set-i">
          <span className="cbr-set-t"><b>Show amounts</b></span>
          <Switch on={!!portal?.show_amounts} label="Show amounts" onChange={(v) => void ensure({ show_amounts: v })} />
        </div>
        <label className="cbr-set-i">
          <span className="cbr-set-t"><b>Book a meeting</b></span>
          <span className="cbr-sel">
            <select value={portal?.booking_page_id ?? ""} onChange={(e) => void ensure({ booking_page_id: e.target.value || null })}>
              <option value="">No button</option>
              {pagesOn.map((p) => <option key={p.id} value={p.id}>{`${p.who} · ${p.title || `/b/${p.slug}`}${p.is_on ? "" : " (off)"}`}</option>)}
            </select>
            {BI.chev}
          </span>
        </label>
        <label className="cbr-set-i is-wide">
          <span className="cbr-set-t"><b>Welcome note</b></span>
          <textarea rows={2} value={welcome} placeholder="Hi! This is your space for the project with us — documents, progress and billing, always up to date."
            onChange={(e) => setWelcome(e.target.value)} onBlur={() => { if ((portal?.welcome ?? "") !== welcome.trim()) void ensure({ welcome: welcome.trim() || null }); }} />
        </label>
        </div>
      </li>

      </ol>

      {preview && (
        <div className="cbr-prev" onMouseDown={(e) => { if (e.target === e.currentTarget) setPreview(null); }}>
          <div className="cbr-prev-in">
            <div className="cbr-prev-h"><b>{BI.open}{`Preview · what ${clientName} sees`}</b><button type="button" onClick={() => setPreview(null)} aria-label="Close">{BI.x}</button></div>
            <div className="cbr-prev-b">{preview === "loading" ? <div className="cbr-load"><span className="cbr-spin" /></div> : <BridgeView data={preview} preview onFile={(f, d) => previewFile(f, d)} />}</div>
          </div>
        </div>
      )}
    </div>
  );
}
