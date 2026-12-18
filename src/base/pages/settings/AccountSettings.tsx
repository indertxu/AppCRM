import { useEffect, useLayoutEffect, useMemo, useRef, useState, type TextareaHTMLAttributes } from "react";
import { supabase } from "../../../components/api/supabase";
import { passwordProblem, PASSWORD_HINT } from "../../../components/login/LoginPage";
import { levelName } from "../../framework/pageAccess";
import { loadBilling, markBillingSeen, unseenOf, watchBilling, eventText, billingAgo, type BillingEvent } from "../../api/billingApi";
import { PicOr, avatarUrl, useAvatars, uploadMyAvatar, removeMyAvatar, linkedInAvatar, outlookAvatar, googleAvatar } from "../../framework/avatars";
import BookingCard from "./BookingCard";
import "./AccountSettings.css";

/* =====================================================================
   Settings › Your account (BASE — same file as Enterprise's src/components/pages/settings/AccountSettings.tsx, Base import paths).
   Enterprise adds: the company part is the owner's only (role boss), and the
   billing is a mirror of Next's console (SQL 138): what Next changed is shown
   as new with a note on top, both sides' changes are listed, and an open page
   follows the other side live
   Left: you — name, phone, job title, password, sign out.
   Right (the company's boss / org superadmin only): your company —
   the plan, who you're billed as (one or more legal entities / tax IDs,
   SQL 137 tenant_billing_entities) and what Next has billed you for the
   CRM (tenant_subscription_invoices: users, price per user, discount,
   VAT, who it was billed to, status). Invoices are written by Next's
   superadmins; the company only reads them.
   ===================================================================== */

interface Me { id: string; first_name: string | null; last_name: string | null; phone: string | null; job_title: string | null; email: string | null; role: string | null; security_level: string | null; is_org_superadmin: boolean | null; tenant_id: string | null }
interface Entity {
  id: string; legal_name: string; tax_id: string; email: string | null; phone: string | null; street: string | null; postal_code: string | null;
  city: string | null; province: string | null; country: string | null; iban: string | null; po_reference: string | null; is_default: boolean;
}
interface Invoice {
  id: string; entity_id: string | null; number: string; issued_on: string; period_start: string | null; period_end: string | null; due_on: string | null;
  plan: string | null; users: number; price_per_user: number; discount_pct: number; net: number; vat_pct: number; vat: number; total: number; currency: string;
  status: "pending" | "paid" | "overdue" | "void" | "refunded"; paid_on: string | null; bill_to_name: string | null; bill_to_tax_id: string | null;
  bill_to_address: string | null; lines: { label: string; qty?: number; unit?: number; amount: number }[] | null; pdf_url: string | null; notes: string | null;
}
const EMPTY_ENTITY: Omit<Entity, "id"> = { legal_name: "", tax_id: "", email: "", phone: "", street: "", postal_code: "", city: "", province: "", country: "Spain", iban: "", po_reference: "", is_default: false };

const svg = (...d: string[]) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{d.map((x) => <path key={x} d={x} />)}</svg>;
const I = {
  bell: svg("M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.94 1.94 0 0 0 3.4 0"),
  history: svg("M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5", "M12 7v5l3 2"),
  back: svg("M15 18l-6-6 6-6"),
  user: svg("M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M4 21a8 8 0 0 1 16 0"),
  lock: svg("M6 11h12v10H6z", "M8 11V7a4 4 0 0 1 8 0v4"),
  out: svg("M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "M16 17l5-5-5-5", "M21 12H9"),
  building: svg("M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16", "M16 9h3a1 1 0 0 1 1 1v11", "M8 7h4M8 11h4M8 15h4", "M2 21h20"),
  doc: svg("M7 3h7l5 5v13H7z", "M14 3v5h5", "M10 13h6M10 17h6"),
  star: svg("M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8 6.8 19.6l1-5.8-4.3-4.1 5.9-.9z"),
  plus: svg("M12 5v14M5 12h14"),
  edit: svg("M4 20h4L19 9l-4-4L4 16z"),
  trash: svg("M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13"),
  chev: svg("M9 6l6 6-6 6"),
  down: svg("M12 4v11", "M7 10l5 5 5-5", "M5 20h14"),
  spark: svg("M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"),
  globe: svg("M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M3 12h18", "M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"),
  ext: svg("M14 4h6v6", "M20 4l-9 9", "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"),
  target: svg("M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z", "M12 12.5a.5.5 0 1 0 0-1 .5.5 0 0 0 0 1z"),
  flag: svg("M5 21V4", "M5 4h11l-2 4 2 4H5"),
  people: svg("M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20", "M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M20 20v-1.5a3.5 3.5 0 0 0-2.6-3.4", "M15.5 4.6a3.5 3.5 0 0 1 0 6.8"),
  check: svg("M5 12.5l4.5 4.5L19 7.5"),
  camera: svg("M4 8h3l2-3h6l2 3h3v11H4z", "M12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"),
};

const money = (v: number | null | undefined, cur = "EUR") =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: cur || "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v ?? 0));
const day = (d: string | null | undefined) => (d ? new Date(d + (d.length === 10 ? "T12:00:00" : "")).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" }) : "—");
const initials = (a: string, b: string, email: string) => ((a?.[0] ?? "") + (b?.[0] ?? "") || email?.[0] || "?").toUpperCase();
const STATUS: Record<Invoice["status"], string> = { paid: "Paid", pending: "Pending", overdue: "Overdue", void: "Void", refunded: "Refunded" };
const PLAN: Record<string, string> = { base: "Base", enterprise: "Enterprise" };

/** cards and tiles lean towards the pointer, and a light follows it (as Maya's Find people) */
function lean(e: { target: EventTarget; clientX: number; clientY: number }) {
  const el = (e.target as HTMLElement).closest<HTMLElement>(".ya-plan-figs > div, .ya-ico, .ya-card");
  if (!el) return;
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  const k = el.classList.contains("ya-card") ? (el.classList.contains("ya-plan") ? 2.4 : 1.4) : 8;
  el.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`); el.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
  el.style.setProperty("--rx", `${((0.5 - y) * k).toFixed(2)}deg`); el.style.setProperty("--ry", `${((x - 0.5) * k).toFixed(2)}deg`);
}

/** BASE: `part` splits the page — "you" (your details, password, session) lives under Settings › Just you;
 *  "company" (plan, who Next bills, billing history) under Settings › Your company › Plan & billing. */
export default function AccountSettings({ onBack, part = "you" }: { onBack: () => void; part?: "you" | "company" }) {
  const [me, setMe] = useState<Me | null>(null);
  const [form, setForm] = useState({ first_name: "", last_name: "", phone: "", job_title: "" });
  const [saveState, setSaveState] = useState<"idle" | "busy" | "ok" | "err">("idle");
  const [pw, setPw] = useState(""); const [pw2, setPw2] = useState("");
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pwOpen, setPwOpen] = useState(false);
  /* your photo: shown instead of your initials everywhere (SQL 158) — as Enterprise, plus Gmail */
  useAvatars();
  const photoIn = useRef<HTMLInputElement>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoOver, setPhotoOver] = useState(false);
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const photoDo = async (fn: () => Promise<{ error: string | null } | string | null>) => {
    if (!me || photoBusy) return;
    setPhotoBusy(true); setPhotoErr(null);
    const r = await fn();
    setPhotoBusy(false);
    const e = typeof r === "string" ? r : r?.error ?? null;
    if (e) setPhotoErr(e);
  };
  const putPhoto = (file: File | undefined) => { if (file && me) void photoDo(() => uploadMyAvatar(me.id, file)); };
  const hasPhoto = !!avatarUrl(me?.id);

  useEffect(() => {
    (async () => {
      const { data: u } = await supabase.auth.getUser();
      const uid = u?.user?.id; if (!uid) return;
      const { data } = await supabase.from("profiles").select("id, first_name, last_name, phone, job_title, email, role, security_level, is_org_superadmin, tenant_id").eq("id", uid).maybeSingle();
      const m = { ...(data as any), email: (data as any)?.email ?? u.user?.email ?? "" } as Me;
      setMe(m);
      setForm({ first_name: m.first_name ?? "", last_name: m.last_name ?? "", phone: m.phone ?? "", job_title: m.job_title ?? "" });
    })();
  }, []);
  const dirty = !!me && (form.first_name !== (me.first_name ?? "") || form.last_name !== (me.last_name ?? "") || form.phone !== (me.phone ?? "") || form.job_title !== (me.job_title ?? ""));
  const saveMe = async () => {
    if (!me) return;
    setSaveState("busy");
    const patch = { first_name: form.first_name.trim() || null, last_name: form.last_name.trim() || null, phone: form.phone.trim() || null, job_title: form.job_title.trim() || null };
    const { error } = await supabase.from("profiles").update(patch).eq("id", me.id);
    if (error) { setSaveState("err"); return; }
    setMe({ ...me, ...patch }); setSaveState("ok");
    window.setTimeout(() => setSaveState("idle"), 2200);
  };
  const changePw = async () => {
    const p = passwordProblem(pw);
    if (p) { setPwMsg({ ok: false, text: p }); return; }
    if (pw !== pw2) { setPwMsg({ ok: false, text: "The two passwords don't match." }); return; }
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) { setPwMsg({ ok: false, text: error.message }); return; }
    setPw(""); setPw2(""); setPwMsg({ ok: true, text: "Password updated." }); window.setTimeout(() => { setPwOpen(false); setPwMsg(null); }, 1800);
  };

  // the company part (plan, billing entities, invoices) is the owner's: role boss
  const isManager = !!me && (me.role ?? "").toLowerCase() === "boss";
  const name = me ? [me.first_name, me.last_name].filter(Boolean).join(" ") || me.email || "" : "";

  return (
    <div className={`st ya ${part === "you" && isManager && me?.tenant_id ? "is-split" : ""}`} onMouseMove={lean}>
      <header className="ya-head">
        <button type="button" className="ya-back" onClick={onBack} aria-label="Back to Settings">{I.back}</button>
        {part === "company"
          ? <div><h1>Plan &amp; billing</h1><p>Your plan, who Atebiz bills and what it has billed you</p></div>
          : <div><h1>Your account</h1><p>{isManager ? "You, and the company you manage" : "Your details, your password and your session"}</p></div>}
      </header>

      {part === "company" ? (
        <div className="ya-grid is-company">
          {me && (isManager && me.tenant_id ? <Company tenantId={me.tenant_id} /> : <p className="ya-note">Only the company's owner sees the plan and the billing.</p>)}
        </div>
      ) : (

      <div className={`ya-grid ${isManager && me?.tenant_id ? "is-two" : ""}`}>
        {/* ---------------- you ---------------- */}
        <div className="ya-col">
          <section className="ya-card ya-me" style={{ ["--a" as string]: "#12b57f" }}>
            <div className="ya-me-top">
              <button type="button" className={`ya-av ya-photo ${photoBusy ? "is-busy" : ""} ${photoOver ? "is-over" : ""} ${hasPhoto ? "has-photo" : ""}`}
                onClick={() => photoIn.current?.click()} disabled={!me} title={hasPhoto ? "Change your photo" : "Put a photo instead of your initials"} aria-label={hasPhoto ? "Change your photo" : "Add a photo"}
                onDragOver={(e) => { if (!e.dataTransfer.types.includes("Files")) return; e.preventDefault(); setPhotoOver(true); }}
                onDragLeave={() => setPhotoOver(false)}
                onDrop={(e) => { e.preventDefault(); setPhotoOver(false); putPhoto(e.dataTransfer.files?.[0]); }}>
                <PicOr id={me?.id}>{me ? initials(form.first_name, form.last_name, me.email ?? "") : ""}</PicOr>
                <span className="ya-photo-cam" aria-hidden="true">{I.camera}</span>
              </button>
              <input ref={photoIn} type="file" accept="image/*" hidden onChange={(e) => { putPhoto(e.target.files?.[0]); e.target.value = ""; }} />
              <div className="ya-me-txt">
                <span className="ya-me-name"><b>{name || "…"}</b>{me && <span className="ya-chip">{levelName(me.security_level ?? me.role ?? "") || "—"}</span>}</span>
                <small>{me?.email}</small>
                <span className="ya-photo-acts">
                  <button type="button" className="is-up" onClick={() => photoIn.current?.click()} disabled={!me || photoBusy}>{photoBusy ? <span className="ya-spin" /> : I.camera}{photoBusy ? "Saving…" : hasPhoto ? "Change photo" : "Add a photo"}</button>
                  <span className="ya-photo-from">
                    <small>or use</small>
                    <button type="button" className="is-gm" onClick={() => me && void photoDo(() => googleAvatar(me.id))} disabled={!me || photoBusy} title="Use my Gmail photo (the Google account you connected)" aria-label="Use my Gmail photo">
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.06-1.36-.18-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.24c1.9-1.75 2.96-4.33 2.96-7.3z" /><path fill="#34A853" d="M12 22c2.7 0 4.97-.9 6.63-2.43l-3.24-2.5c-.9.6-2.04.96-3.4.96-2.6 0-4.8-1.76-5.6-4.12H3.07v2.6A10 10 0 0 0 12 22z" /><path fill="#FBBC05" d="M6.4 13.9a6 6 0 0 1 0-3.8V7.5H3.07a10 10 0 0 0 0 9z" /><path fill="#EA4335" d="M12 5.98c1.47 0 2.79.5 3.83 1.5l2.87-2.87A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.93 5.5L6.4 10.1C7.2 7.74 9.4 5.98 12 5.98z" /></svg>
                    </button>
                    <button type="button" className="is-ol" onClick={() => me && void photoDo(() => outlookAvatar(me.id))} disabled={!me || photoBusy} title="Use my Outlook photo (the Microsoft 365 account you connected)" aria-label="Use my Outlook photo">
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M13 5.5h7.2c.44 0 .8.36.8.8v11.4c0 .44-.36.8-.8.8H13v-2.2h6V10.2l-3 2.1-3-2.1V8.3l3 2.1 3-2.1V7.5h-6zM2.5 4.6 12 3v18l-9.5-1.6zM7.2 8.3c-1.9 0-3.1 1.6-3.1 3.7s1.2 3.7 3.1 3.7 3.1-1.6 3.1-3.7-1.2-3.7-3.1-3.7zm0 1.6c.9 0 1.4.9 1.4 2.1s-.5 2.1-1.4 2.1-1.4-.9-1.4-2.1.5-2.1 1.4-2.1z" /></svg>
                    </button>
                    <button type="button" className="is-li" onClick={() => me && void photoDo(() => linkedInAvatar(me.id))} disabled={!me || photoBusy} title="Use my LinkedIn photo (signs in with LinkedIn the first time)" aria-label="Use my LinkedIn photo">
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9.75h4V21H3zM9.5 9.75h3.8v1.6h.06c.53-1 1.83-2.05 3.77-2.05 4.03 0 4.77 2.65 4.77 6.1V21h-4v-5c0-1.2-.02-2.73-1.66-2.73-1.67 0-1.92 1.3-1.92 2.64V21h-4z" /></svg>
                    </button>
                  </span>
                  {hasPhoto && !photoBusy && <button type="button" className="is-del" onClick={() => me && void photoDo(() => removeMyAvatar(me.id))}>Remove</button>}
                </span>
                {photoErr && <em className="ya-photo-err">{photoErr}</em>}
              </div>
            </div>
            <div className="ya-fields">
              <label><span>First name</span><input value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} autoComplete="given-name" /></label>
              <label><span>Last name</span><input value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} autoComplete="family-name" /></label>
              <label><span>Phone</span><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+34 600 000 000" inputMode="tel" autoComplete="tel" /></label>
              <label><span>Job title</span><input value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} placeholder="e.g. Sales manager" /></label>
              <label className="is-wide"><span>E-mail</span><input value={me?.email ?? ""} disabled /><em>Your sign-in e-mail — ask your boss or Atebiz to change it.</em></label>
            </div>
            <div className="ya-actions">
              {saveState === "ok" && <span className="ya-ok">Saved</span>}
              {saveState === "err" && <span className="ya-err">Couldn't save — try again</span>}
              <button type="button" className="ya-btn is-go" disabled={!dirty || saveState === "busy"} onClick={() => void saveMe()}>{saveState === "busy" ? "Saving…" : "Save changes"}</button>
            </div>
          </section>

          <section className="ya-card ya-sec">
            <div className="ya-sec-row">
              <span className="ya-ico">{I.lock}</span>
              <div><b>Password</b><small>{pwOpen ? PASSWORD_HINT : "Change it whenever you like — you stay signed in."}</small></div>
              {!pwOpen && <button type="button" className="ya-btn is-ghost" onClick={() => setPwOpen(true)}>Change</button>}
            </div>
            <div className={`ya-fold ${pwOpen ? "is-open" : ""}`}><div>
              <div className="ya-fields ya-pw">
                <label><span>New password</span><input type="password" value={pw} onChange={(e) => { setPw(e.target.value); setPwMsg(null); }} autoComplete="new-password" tabIndex={pwOpen ? 0 : -1} /></label>
                <label><span>Repeat it</span><input type="password" value={pw2} onChange={(e) => { setPw2(e.target.value); setPwMsg(null); }} autoComplete="new-password" tabIndex={pwOpen ? 0 : -1} /></label>
              </div>
              <div className="ya-actions">
                {pwMsg && <span className={pwMsg.ok ? "ya-ok" : "ya-err"}>{pwMsg.text}</span>}
                <button type="button" className="ya-btn is-ghost" onClick={() => { setPwOpen(false); setPw(""); setPw2(""); setPwMsg(null); }} tabIndex={pwOpen ? 0 : -1}>Cancel</button>
                <button type="button" className="ya-btn is-go" disabled={!pw || !pw2} onClick={() => void changePw()} tabIndex={pwOpen ? 0 : -1}>Update password</button>
              </div>
            </div></div>
            <div className="ya-sec-row is-out">
              <span className="ya-ico is-red">{I.out}</span>
              <div><b>Sign out</b><small>Only on this device — other tabs and devices stay signed in.</small></div>
              <button type="button" className="ya-btn is-danger" onClick={async () => { await supabase.auth.signOut({ scope: "local" }).catch(() => {}); window.location.assign("/login"); }}>Sign out</button>
            </div>
          </section>

          {/* your public booking page (SQL 195): people book your free times; requests arrive here */}
          {me && <BookingCard me={me} />}
        </div>

        {/* ---------------- your company (the boss): as Enterprise, on the right ---------------- */}
        {isManager && me?.tenant_id && <Company tenantId={me.tenant_id} />}
      </div>
      )}
    </div>
  );
}

/* ===================================================================== */
/** About your company, in your own words (SQL 189 company_about): the website, what you do, your mission, your goal and
 *  who you sell to. Everyone in the company reads it — Maya uses it to fill in fields; the boss writes it. */
type AboutRow = { website: string; about: string; mission: string; goal: string; customers: string };
type AboutKey = Exclude<keyof AboutRow, "website">;
const ABOUT0: AboutRow = { website: "", about: "", mission: "", goal: "", customers: "" };
/** a text box that grows with what's written (no handle to drag) */
function GrowArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { const el = ref.current; if (!el) return; el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; }, [props.value]);
  useEffect(() => { const el = ref.current; if (el && props.autoFocus) { const n = el.value.length; el.setSelectionRange(n, n); } }, [props.autoFocus]);
  return <textarea ref={ref} rows={1} {...props} />;
}
const ABOUT_F: { k: Exclude<keyof AboutRow, "website">; label: string; hint: string; rows: number; icon: keyof typeof I }[] = [
  { k: "about", label: "What you do", hint: "e.g. We help mid-sized companies close their books and report every month, with our own software and a team of accountants.", rows: 2, icon: "building" },
  { k: "customers", label: "Who you sell to", hint: "Sectors, size, roles, countries — e.g. CFOs of groups with 50–500 people in Spain.", rows: 2, icon: "people" },
  { k: "mission", label: "Your mission", hint: "Why you exist — in a sentence or two.", rows: 2, icon: "flag" },
  { k: "goal", label: "Your goal", hint: "Where you want to be, e.g. 200 customers in Spain and Portugal by 2028.", rows: 2, icon: "target" },
];
function About({ tenantId, onSite }: { tenantId: string; onSite?: (url: string) => void }) {
  const [row, setRow] = useState<AboutRow | null>(null);
  const [f, setF] = useState<AboutRow>(ABOUT0);
  const [state, setState] = useState<"idle" | "busy" | "ok" | "err">("idle");
  const [msg, setMsg] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  /** one field open at a time; the others fold to a two-line preview */
  const [open, setOpen] = useState<AboutKey | null>(null);
  const [meta, setMeta] = useState<{ at: string; by: string } | null>(null);
  useEffect(() => {
    let off = false;
    void supabase.from("company_about").select("website, about, mission, goal, customers, updated_at, updated_by").eq("tenant_id", tenantId).maybeSingle().then(async ({ data, error }) => {
      if (off) return;
      if (error && /company_about|does not exist|schema cache/i.test(error.message)) { setMissing(true); setRow(ABOUT0); return; }
      const d = (data ?? {}) as Record<string, string | null>;
      const r: AboutRow = { website: d.website ?? "", about: d.about ?? "", mission: d.mission ?? "", goal: d.goal ?? "", customers: d.customers ?? "" };
      setRow(r); setF(r); onSite?.(r.website);
      if (d.updated_at) {
        const { data: who } = d.updated_by ? await supabase.from("profiles").select("first_name, last_name").eq("id", d.updated_by).maybeSingle() : { data: null };
        if (!off) setMeta({ at: d.updated_at, by: [(who as { first_name?: string | null } | null)?.first_name, (who as { last_name?: string | null } | null)?.last_name].filter(Boolean).join(" ") });
      }
      setOpen((o) => o ?? ABOUT_F.find((x) => !r[x.k].trim())?.k ?? null);
    });
    return () => { off = true; };
  }, [tenantId]);
  const dirty = !!row && (Object.keys(ABOUT0) as (keyof AboutRow)[]).some((k) => f[k] !== row[k]);
  const filled = (Object.keys(ABOUT0) as (keyof AboutRow)[]).filter((k) => f[k].trim()).length;
  const save = async () => {
    if (!dirty || state === "busy") return;
    setState("busy"); setMsg(null);
    const w = f.website.trim();
    const clean: AboutRow = { website: w ? (/^https?:\/\//i.test(w) ? w : `https://${w.replace(/^\/+/, "")}`) : "", about: f.about.trim(), mission: f.mission.trim(), goal: f.goal.trim(), customers: f.customers.trim() };
    const { error } = await supabase.from("company_about").upsert({ tenant_id: tenantId, ...Object.fromEntries(Object.entries(clean).map(([k, v]) => [k, v || null])), updated_at: new Date().toISOString() }, { onConflict: "tenant_id" });
    if (error) { setState("err"); setMsg(/company_about|does not exist|schema cache/i.test(error.message) ? "Run sql/189_base_company_about.sql in Supabase first." : /row-level security|permission/i.test(error.message) ? "Only the company's boss can change this." : error.message); return; }
    setRow(clean); setF(clean); setState("ok"); onSite?.(clean.website); setMeta((m) => ({ at: new Date().toISOString(), by: m?.by ?? "" })); window.setTimeout(() => setState((s) => (s === "ok" ? "idle" : s)), 2200);
  };
  return (
    <section className="ya-card ya-about">
      <div className="ya-card-h ya-about-hd">
        <span className="ya-ico is-lg">{I.spark}</span>
        <div className="ya-about-tt">
          <b>About your company</b>
          <p>What Maya knows about you — she uses it to find people, write e-mails and prepare forms.</p>
          <span className="ya-about-meta">
            <span className="ya-maya"><i>M</i>Maya uses this</span>
            {meta && <small>{meta.by ? `Updated ${new Date(meta.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })} · ${meta.by}` : `Updated ${new Date(meta.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`}</small>}
          </span>
        </div>
        <span className="ya-prog" title={`${filled} of 5 filled in`}>{[0, 1, 2, 3, 4].map((k) => <i key={k} className={k < filled ? "is-on" : ""} />)}<b>{`${filled}/5`}</b></span>
        {dirty ? <button type="button" className="ya-btn is-go is-sm2" disabled={state === "busy" || missing} onClick={() => void save()}>{state === "busy" ? "Saving…" : "Save"}</button>
          : state === "ok" ? <span className="ya-saved">{I.check}Saved</span> : null}
      </div>
      {missing && <p className="ya-note">This box isn't switched on yet: run <code>sql/189_base_company_about.sql</code> in Supabase.</p>}
      {!row ? <div className="ya-skel"><i /><i /></div> : (
        <div className="ya-about-f">
          <label className={`ya-af is-web ${f.website.trim() ? "is-done" : ""}`}>
            <span className="ya-af-h"><i>{I.globe}</i>Website</span>
            <span className="ya-af-web">
              <input value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} placeholder="yourcompany.com" inputMode="url" autoComplete="url" disabled={missing} />
              {f.website.trim() && <a href={/^https?:\/\//i.test(f.website.trim()) ? f.website.trim() : `https://${f.website.trim()}`} target="_blank" rel="noreferrer" aria-label="Open the website">{I.ext}</a>}
            </span>
          </label>
          {ABOUT_F.map((x) => {
            const on = open === x.k, txt = f[x.k].trim();
            return (
              <div key={x.k} className={`ya-af is-fold ${txt ? "is-done" : ""} ${on ? "is-open" : ""}`}>
                <button type="button" className="ya-af-h" onClick={() => setOpen(on ? null : x.k)} aria-expanded={on}>
                  <i>{I[x.icon]}</i>{x.label}{txt ? <u>{I.check}</u> : <em className="ya-af-todo">To fill in</em>}<s className="ya-af-chev">{I.chev}</s>
                </button>
                {on && <GrowArea autoFocus value={f[x.k]} onChange={(e) => setF({ ...f, [x.k]: e.target.value })} placeholder={x.hint} maxLength={1200} disabled={missing} aria-label={x.label} />}
              </div>
            );
          })}
        </div>
      )}
      {state === "err" && msg && <p className="ya-err is-block">{msg}</p>}
    </section>
  );
}

/** The company's AI this month (the boss): how much of the limit set in Superadmin is used, as a ring — no money shown */
type Allow = { allowed: boolean; reason: string | null; limit_eur?: number; used_eur?: number };
function AiRing() {
  const [a, setA] = useState<Allow | null>(null);
  useEffect(() => {
    let off = false;
    void supabase.rpc("ai_allowance").then(({ data }) => { if (!off) setA((data as Allow) ?? { allowed: false, reason: "off" }); });
    return () => { off = true; };
  }, []);
  const lim = Number(a?.limit_eur ?? 0), used = Number(a?.used_eur ?? 0);
  const pct = lim > 0 ? Math.min(100, Math.max(0, (used / lim) * 100)) : a?.reason === "limit" ? 100 : 0;
  const left = Math.max(0, 100 - pct);
  const off = !!a && a.reason === "off";
  const tone = off ? "is-off" : left <= 10 ? "is-low" : left <= 30 ? "is-mid" : "";
  const R = 24, C = 2 * Math.PI * R;
  const reset = (() => { const d = new Date(); let loc = "en-GB"; try { if (localStorage.getItem("next.lang") === "es") loc = "es-ES"; } catch { /* no storage */ }
    return new Date(d.getFullYear(), d.getMonth() + 1, 1).toLocaleDateString(loc, { day: "numeric", month: "short" }); })();
  const pctTxt = (n: number) => (n > 0 && n < 1 ? "<1" : String(Math.round(n)));
  return (
    <div className={`ya-ai-fig ${tone} ${a ? "" : "is-wait"}`} title={off ? "AI is switched off for your company — a platform administrator switches it on in Superadmin › AI." : `${pctTxt(pct)}% used of the monthly AI limit set by Next — starts again on ${reset}`}>
      <span className="ya-ai-ring" aria-hidden="true">
        <svg viewBox="0 0 60 60">
          <circle cx="30" cy="30" r={R} className="ya-ai-bg" />
          <circle cx="30" cy="30" r={R} className="ya-ai-fg" strokeDasharray={C} strokeDashoffset={C * (1 - (off ? 0 : left) / 100)} />
        </svg>
        <i>{I.spark}</i>
      </span>
      <span className="ya-ai-txt">
        <small>AI this month</small>
        <em className={off || (a && left <= 0) ? "is-word" : ""}>{!a ? "…" : off ? "Off" : left <= 0 ? "Used up" : `${pctTxt(left)}%`}</em>
        <span className="ya-sub">{off ? "Ask Atebiz to switch it on" : left <= 0 ? `Back on ${reset}` : "left"}</span>
      </span>
    </div>
  );
}

function Company({ tenantId }: { tenantId: string }) {
  const [tenant, setTenant] = useState<{ name: string; plan: string | null; max_users: number | null } | null>(null);
  const [site, setSite] = useState<string | null>(null);
  const [activeUsers, setActiveUsers] = useState<number | null>(null);
  const [entities, setEntities] = useState<Entity[] | null>(null);
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [notReady, setNotReady] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<(Omit<Entity, "id"> & { id?: string }) | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // the change history (SQL 138), and when you had last looked before this visit: Next's changes after it are new
  const [events, setEvents] = useState<BillingEvent[] | null>(null);
  const [since, setSince] = useState<string | null | undefined>(undefined);
  const sinceRef = useRef<string | null | undefined>(undefined);

  const load = async () => {
    const [t, u, b] = await Promise.all([
      supabase.from("tenants").select("name, plan, max_users").eq("id", tenantId).maybeSingle(),
      supabase.from("profiles").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).neq("active", false),
      loadBilling(tenantId),
    ]);
    setTenant((t.data as any) ?? null);
    setActiveUsers(u.count ?? null);
    if (b.notReady) { setNotReady(true); setEntities([]); setInvoices([]); setEvents([]); return; }
    setEntities(b.entities as Entity[]);
    setInvoices(b.invoices as Invoice[]);
    setEvents(b.noEvents ? null : b.events);
    if (sinceRef.current === undefined) { sinceRef.current = b.seenAt; setSince(b.seenAt); }
    if (!b.noEvents) void markBillingSeen(tenantId).catch(() => {});
  };
  useEffect(() => {
    void load();
    return watchBilling(tenantId, () => void load());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);
  const fresh = useMemo(() => (events && since !== undefined ? unseenOf(events, "next", since) : []), [events, since]);
  const freshRefs = useMemo(() => new Set(fresh.map((e) => e.ref_id)), [fresh]);

  const saveEntity = async () => {
    if (!edit || !edit.legal_name.trim() || !edit.tax_id.trim()) return;
    setBusy(true); setErr(null);
    const row: any = { ...edit, legal_name: edit.legal_name.trim(), tax_id: edit.tax_id.trim().toUpperCase().replace(/\s+/g, "") };
    for (const k of ["email", "phone", "street", "postal_code", "city", "province", "country", "iban", "po_reference"]) row[k] = (row[k] ?? "").toString().trim() || null;
    if (row.iban) row.iban = row.iban.toUpperCase().replace(/\s+/g, " ");
    if (!entities?.length) row.is_default = true;
    const id = row.id; delete row.id;
    const { error } = id ? await supabase.from("tenant_billing_entities").update(row).eq("id", id) : await supabase.from("tenant_billing_entities").insert(row);
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setEdit(null); void load();
  };
  const makeDefault = async (id: string) => { await supabase.from("tenant_billing_entities").update({ is_default: true }).eq("id", id); void load(); };
  const remove = async (id: string) => {
    setAsk(null);
    const { error } = await supabase.from("tenant_billing_entities").delete().eq("id", id);
    if (error) { setErr(error.message); return; }
    void load();
  };

  const last = invoices?.[0] ?? null;
  const paidTotal = useMemo(() => (invoices ?? []).filter((x) => x.status === "paid").reduce((s, x) => s + x.total, 0), [invoices]);
  const seats = tenant?.max_users ?? null;
  const used = activeUsers ?? 0;
  const entityName = (id: string | null) => entities?.find((x) => x.id === id)?.legal_name ?? null;

  return (
    <div className="ya-col">
      {/* what Next changed since you last looked */}
      {fresh.length > 0 && (
        <section className="ya-news" role="status">
          <span className="ya-news-ico">{I.bell}</span>
          <div className="ya-news-txt">
            <b>Next updated your billing</b>
            <ul>
              {fresh.slice(0, 4).map((e) => { const t = eventText(e); return <li key={e.id}><span>{t.what.charAt(0).toUpperCase() + t.what.slice(1)}{t.detail && <em> · {t.detail}</em>}</span><i>{billingAgo(e.created_at)}</i></li>; })}
              {fresh.length > 4 && <li className="is-more"><span>and {fresh.length - 4} more below</span></li>}
            </ul>
          </div>
          <button type="button" className="ya-btn is-sm is-ghost" onClick={() => { const now = new Date().toISOString(); sinceRef.current = now; setSince(now); }}>Got it</button>
        </section>
      )}

      {/* plan */}
      <section className="ya-card ya-plan" style={{ ["--a" as string]: "#0a6f4d" }}>
        <div className="ya-plan-top">
          <span className="ya-ico is-pine">{I.building}</span>
          <div><small>Your company</small><b>{tenant?.name ?? "…"}</b>
            {site && <a className="ya-plan-site" href={site} target="_blank" rel="noreferrer">{I.globe}{site.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")}</a>}
          </div>
          <span className="ya-plan-tag">{I.spark}{PLAN[tenant?.plan ?? "base"] ?? tenant?.plan ?? "Base"}</span>
        </div>
        <div className="ya-plan-figs">
          <div><small>People in Atebiz</small><b>{used}{seats ? <em> / {seats}</em> : null}</b>
            {seats ? <span className="ya-sub">{seats - used > 0 ? `${seats - used} free seat${seats - used === 1 ? "" : "s"}` : "All seats in use"}</span> : null}
            {seats ? <span className="ya-bar"><i style={{ width: `${Math.min(100, (used / Math.max(1, seats)) * 100)}%` }} /></span> : null}
          </div>
          <div><small>Paid to Atebiz so far</small><b>{money(paidTotal, last?.currency)}</b>
            <span className="ya-sub">{last ? `${money(last.price_per_user, last.currency)} per user / month · last ${day(last.issued_on)}` : "No invoices yet"}</span>
            {last && last.discount_pct > 0 && <span className="ya-disc">−{last.discount_pct}%</span>}
          </div>
          <AiRing />
        </div>
      </section>

      {/* about your company (SQL 189) — Maya reads it to fill in fields */}
      <About tenantId={tenantId} onSite={(u) => setSite(u || null)} />

      {notReady && <p className="ya-note">Company billing isn't switched on yet: run <code>src/base/sql/137_tenant_billing.sql</code> in Supabase.</p>}

      {/* billed as */}
      <div className={`ya-bill ${!edit && entities?.length === 0 && invoices?.length === 0 ? "is-pair" : ""}`}>
      <section className="ya-card" style={{ ["--a" as string]: "#3b82f6" }}>
        <div className="ya-card-h">
          <span className="ya-ico">{I.doc}</span>
          <div><b>Billed as</b><small>{entities?.length === 0 && !edit ? "None yet — the company name and tax ID your invoices should carry." : "The legal entities and tax IDs Atebiz can invoice. The starred one is used unless you ask otherwise."}</small></div>
          {!edit && !notReady && <button type="button" className="ya-btn is-sm" onClick={() => { setEdit({ ...EMPTY_ENTITY }); setErr(null); }}>{I.plus}Add</button>}
        </div>

        {edit && (
          <div className="ya-ent-form">
            <div className="ya-fields">
              <label><span>Legal name *</span><input autoFocus value={edit.legal_name} onChange={(e) => setEdit({ ...edit, legal_name: e.target.value })} placeholder="Company SL" /></label>
              <label><span>Tax ID (CIF / VAT) *</span><input value={edit.tax_id} onChange={(e) => setEdit({ ...edit, tax_id: e.target.value })} placeholder="ESB12345678" /></label>
              <label><span>Billing e-mail</span><input value={edit.email ?? ""} onChange={(e) => setEdit({ ...edit, email: e.target.value })} placeholder="billing@company.com" /></label>
              <label><span>Phone</span><input value={edit.phone ?? ""} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></label>
              <label className="is-wide"><span>Address</span><input value={edit.street ?? ""} onChange={(e) => setEdit({ ...edit, street: e.target.value })} placeholder="Street and number" /></label>
              <label><span>Postal code</span><input value={edit.postal_code ?? ""} onChange={(e) => setEdit({ ...edit, postal_code: e.target.value })} /></label>
              <label><span>City</span><input value={edit.city ?? ""} onChange={(e) => setEdit({ ...edit, city: e.target.value })} /></label>
              <label><span>Province</span><input value={edit.province ?? ""} onChange={(e) => setEdit({ ...edit, province: e.target.value })} /></label>
              <label><span>Country</span><input value={edit.country ?? ""} onChange={(e) => setEdit({ ...edit, country: e.target.value })} /></label>
              <label><span>IBAN (direct debit)</span><input value={edit.iban ?? ""} onChange={(e) => setEdit({ ...edit, iban: e.target.value })} placeholder="ES00 0000 0000 0000 0000 0000" /></label>
              <label><span>PO / reference</span><input value={edit.po_reference ?? ""} onChange={(e) => setEdit({ ...edit, po_reference: e.target.value })} placeholder="On every invoice" /></label>
            </div>
            <div className="ya-actions">
              <button type="button" className={`ya-check ${edit.is_default ? "is-on" : ""}`} onClick={() => setEdit({ ...edit, is_default: !edit.is_default })}><i>{I.star}</i>Use by default</button>
              <span className="ya-grow" />
              <button type="button" className="ya-btn is-ghost" onClick={() => { setEdit(null); setErr(null); }}>Cancel</button>
              <button type="button" className="ya-btn is-go" disabled={busy || !edit.legal_name.trim() || !edit.tax_id.trim()} onClick={() => void saveEntity()}>{busy ? "Saving…" : edit.id ? "Save" : "Add entity"}</button>
            </div>
          </div>
        )}
        {err && <p className="ya-err is-block">{err}</p>}

        <div className="ya-ents">
          {entities === null && <div className="ya-skel"><i /><i /></div>}
          {entities?.map((x) => (
            <div key={x.id} className={`ya-ent ${x.is_default ? "is-default" : ""} ${freshRefs.has(x.id) ? "is-new" : ""}`}>
              <button type="button" className="ya-star" aria-label={x.is_default ? "Default entity" : "Use by default"} title={x.is_default ? "Used by default" : "Use by default"} onClick={() => !x.is_default && void makeDefault(x.id)}>{I.star}</button>
              <div className="ya-ent-txt">
                <b>{x.legal_name}{freshRefs.has(x.id) && <i className="ya-new">Updated by Atebiz</i>}</b>
                <span className="ya-tax">{x.tax_id}</span>
                <small>{[x.street, [x.postal_code, x.city].filter(Boolean).join(" "), x.province, x.country].filter(Boolean).join(" · ") || "No address yet"}</small>
                {(x.email || x.iban || x.po_reference) && <small>{[x.email, x.iban && `IBAN ${x.iban.slice(0, 4)} ···· ${x.iban.replace(/\s+/g, "").slice(-4)}`, x.po_reference && `Ref. ${x.po_reference}`].filter(Boolean).join(" · ")}</small>}
              </div>
              {ask === x.id ? (
                <span className="ya-ask">Remove? <button className="is-yes" onClick={() => void remove(x.id)}>Yes</button><button onClick={() => setAsk(null)}>No</button></span>
              ) : (
                <span className="ya-ent-act">
                  <button type="button" aria-label="Edit" onClick={() => { setEdit({ ...x }); setErr(null); }}>{I.edit}</button>
                  <button type="button" aria-label="Remove" className="is-del" onClick={() => setAsk(x.id)}>{I.trash}</button>
                </span>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* history */}
      <section className="ya-card" style={{ ["--a" as string]: "#e0a13c" }}>
        <div className="ya-card-h"><span className="ya-ico">{I.down}</span><div><b>Billing history</b><small>{invoices?.length === 0 ? "None yet — they appear here as soon as Atebiz bills you." : "What Next has billed you for the CRM. Click an invoice for the detail."}</small></div></div>
        {invoices === null && <div className="ya-skel"><i /><i /><i /></div>}
        {!!invoices?.length && (
          <div className="ya-inv">
            <div className="ya-inv-h"><span>Date</span><span>Invoice</span><span>Billed to</span><span className="is-r">Users</span><span className="is-r">Total</span><span>Status</span></div>
            {invoices.map((v) => {
              const on = open === v.id;
              // price_per_user is per month: an invoice for a quarter or a year counts its months
              const months = v.period_start && v.period_end ? Math.max(1, Math.round((new Date(v.period_end).getTime() - new Date(v.period_start).getTime()) / 86400000 / 30.44)) : 1;
              const gross = v.users * v.price_per_user * months;
              const discount = Math.max(0, gross - v.net);
              return (
                <div key={v.id} className={`ya-inv-row ${on ? "is-open" : ""} ${freshRefs.has(v.id) ? "is-new" : ""}`}>
                  <button type="button" className="ya-inv-line" aria-expanded={on} onClick={() => setOpen(on ? null : v.id)}>
                    <span>{day(v.issued_on)}</span>
                    <span className="ya-num">{v.number}{freshRefs.has(v.id) && <i className="ya-new">New</i>}</span>
                    <span className="ya-to"><b>{v.bill_to_name ?? entityName(v.entity_id) ?? "—"}</b><small>{v.bill_to_tax_id ?? ""}</small></span>
                    <span className="is-r">{v.users}</span>
                    <span className="is-r ya-tot">{money(v.total, v.currency)}</span>
                    <span><i className={`ya-st is-${v.status}`}>{STATUS[v.status]}</i></span>
                  </button>
                  <div className="ya-inv-fold"><div className="ya-inv-in">
                    <dl className="ya-facts">
                      <div><dt>Period</dt><dd>{v.period_start ? `${day(v.period_start)} – ${day(v.period_end)}` : "—"}</dd></div>
                      <div><dt>Plan</dt><dd>{PLAN[v.plan ?? ""] ?? v.plan ?? "—"}</dd></div>
                      <div><dt>Due</dt><dd>{day(v.due_on)}</dd></div>
                      <div><dt>Paid</dt><dd>{day(v.paid_on)}</dd></div>
                      <div className="is-wide"><dt>Billed to</dt><dd>{[v.bill_to_name, v.bill_to_tax_id].filter(Boolean).join(" · ") || "—"}{v.bill_to_address ? <small>{v.bill_to_address}</small> : null}</dd></div>
                    </dl>
                    <div className="ya-calc">
                      {(v.lines?.length ? v.lines : [{ label: `${v.users} user${v.users === 1 ? "" : "s"} × ${money(v.price_per_user, v.currency)}${months > 1 ? ` × ${months} months` : " / month"}`, amount: gross }]).map((l, k) => (
                        <div key={k}><span>{l.label}</span><b>{money(l.amount, v.currency)}</b></div>
                      ))}
                      {v.discount_pct > 0 && <div className="is-disc"><span>Discount {v.discount_pct}%</span><b>−{money(discount, v.currency)}</b></div>}
                      <div className="is-sub"><span>Net</span><b>{money(v.net, v.currency)}</b></div>
                      <div><span>VAT {v.vat_pct}%</span><b>{money(v.vat, v.currency)}</b></div>
                      <div className="is-total"><span>Total</span><b>{money(v.total, v.currency)}</b></div>
                    </div>
                    {(v.notes || v.pdf_url) && (
                      <div className="ya-inv-foot">
                        {v.notes && <p>{v.notes}</p>}
                        {v.pdf_url && <a className="ya-btn is-sm" href={v.pdf_url} target="_blank" rel="noreferrer">{I.down}Download PDF</a>}
                      </div>
                    )}
                  </div></div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      </div>

      {/* every change, from both sides */}
      {events && events.length > 0 && (
        <section className="ya-card" style={{ ["--a" as string]: "#0c875f" }}>
          <div className="ya-card-h"><span className="ya-ico">{I.history}</span><div><b>Changes</b><small>What you and Atebiz changed in your billing, newest first.</small></div></div>
          <ol className="ya-feed">
            {events.slice(0, 12).map((e) => {
              const t = eventText(e);
              const isNew = fresh.some((x) => x.id === e.id);
              return (
                <li key={e.id} className={`is-${e.side} ${isNew ? "is-new" : ""}`}>
                  <span className="ya-feed-dot" aria-hidden="true">{e.kind.startsWith("invoice") ? I.doc : I.building}</span>
                  <div>
                    <p><b>{e.side === "next" ? "Atebiz" : e.actor_name ?? "Your company"}</b> {t.what}{t.detail && <em> — {t.detail}</em>}</p>
                    <small><span className={`ya-side is-${e.side}`}>{e.side === "next" ? "Atebiz" : "Your company"}</span>{billingAgo(e.created_at)}{isNew && <i className="ya-new">New</i>}</small>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}
