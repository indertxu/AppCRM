/* =====================================================================
   Maya › LinkedIn (Base, SQL 213, 2026-12-15) — where cold e-mail needs prior consent (Privacy › "Only with consent":
   Spain's LSSI art. 21…), Maya asks for it on LinkedIn first: an invitation with a short note, an open question when
   they accept, and — when the conversation goes well — the report "by e-mail?". Their yes becomes a consent and they
   join the campaign chosen here, so the e-mails start. Nothing is sold on LinkedIn.
   It runs in the user's own Chrome through the "Maya para LinkedIn" extension (extensions/maya-linkedin), paired with
   a code from this page; the edge function "maya-linkedin" sets the pace (hours, days, limits a day).
   Same rail + panel layout as Privacy (its classes, MkPrivacy.css) plus MkLinkedIn.css.
   ===================================================================== */
import { useEffect, useMemo, useState, type MouseEvent as RME, type ReactNode } from "react";
import { supabase } from "../../../../../components/api/supabase";
import Select from "../../../../framework/Select";
import { AGENT } from "./MkAgent";
import { fmtN, type GrowWorld } from "./grow";
import "./MkGrow.css";
import "./MkPrivacy.css";
import "./MkLinkedIn.css";

const P = (d: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const I = {
  li: P(<><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M8 10v6M8 7.5v.01M12 16v-3.5a2 2 0 0 1 4 0V16M12 10v6" /></>),
  plug: P(<><path d="M9 7V3M15 7V3M6 7h12v4a6 6 0 0 1-12 0z" /><path d="M12 17v4" /></>),
  pace: P(<><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M9 2h6" /></>),
  chat: P(<><path d="M4 5h16v11H9l-5 4z" /><path d="M8 9h8M8 12h5" /></>),
  flag: P(<><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></>),
  people: P(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.4 3.3-5.5 6.5-5.5s5.7 2.1 6.5 5.5" /><circle cx="17" cy="9" r="2.8" /><path d="M16 14.6c2.7.2 4.6 2.1 5.3 5.4" /></>),
  ok: P(<path d="M5 12.5l4.5 4.5L19 7.5" />),
  x: P(<path d="M6 6l12 12M18 6L6 18" />),
  plus: P(<path d="M12 5v14M5 12h14" />),
  minus: P(<path d="M5 12h14" />),
  copy: P(<><rect x="8" y="8" width="12" height="12" rx="3" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>),
  warn: P(<><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17h.01" /></>),
  send: P(<><path d="M4 12l16-8-6 16-3-6z" /><path d="M11 14l9-10" /></>),
  link: P(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>),
  doc: P(<><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5M10 13h6M10 17h4" /></>),
  chev: P(<path d="M9 6l6 6-6 6" />),
  back: P(<path d="M15 6l-6 6 6 6" />),
  play: P(<path d="M8 5l11 7-11 7z" />),
  user: P(<><circle cx="12" cy="8" r="4" /><path d="M4 20c1.5-3.5 4.4-5 8-5s6.5 1.5 8 5" /></>),
};
const flag = (k: string) => (/^[A-Z]{2}$/.test(k) ? String.fromCodePoint(...[...k].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "");

interface LiSet {
  is_on: boolean; invites_day: number; msgs_day: number; visits_day: number; hour_from: number; hour_to: number; days: number[]; tz: string;
  hooks: string[]; report_title: string | null; report_desc: string | null; report_url: string | null; tone: string; premium: boolean;
  countries: string[] | null; series_id: string | null; list_id: string | null; min_score: number; paused_reason: string | null; paused_at: string | null;
}
const blank = (): LiSet => ({ is_on: false, invites_day: 12, msgs_day: 25, visits_day: 60, hour_from: 9, hour_to: 18, days: [1, 2, 3, 4, 5], tz: "Europe/Madrid",
  hooks: ["question", "report"], report_title: null, report_desc: null, report_url: null, tone: "cercano y profesional", premium: false, countries: null, series_id: null, list_id: null, min_score: 0, paused_reason: null, paused_at: null });
interface Dev { id: string; label: string | null; li_name: string | null; li_url: string | null; version: string | null; last_seen: string | null; revoked_at: string | null; created_at: string }
interface Lead { id: string; profile_url: string; first_name: string | null; last_name: string | null; title: string | null; company: string | null; country: string | null; email: string | null; state: string; intent: string | null; note: string | null; error: string | null; invited_at: string | null; connected_at: string | null; last_out_at: string | null; last_in_at: string | null; consent_at: string | null; updated_at: string }
interface Msg { id: string; dir: "in" | "out"; kind: string; body: string; at: string }
interface Act { id: string; kind: string; msg_kind: string | null; body: string | null; due_at: string; status: string }
interface Camp { id: string; name: string; status: string }

const STATES: [string, string, "ok" | "warn" | "off" | "n"][] = [
  ["handoff", "Needs you", "warn"], ["talking", "Talking", "n"], ["consent", "Said yes", "ok"], ["connected", "Accepted", "n"], ["invited", "Invited", "off"],
  ["queued", "Queued", "off"], ["declined", "Declined", "off"], ["no_reply", "No reply", "off"], ["skipped", "Skipped", "off"], ["failed", "Failed", "warn"],
];
const DAYS: [number, string][] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]];
const ago = (iso: string | null) => {
  if (!iso) return "—";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function MkLinkedIn({ w }: { w: GrowWorld }) {
  const [st, setSt] = useState<LiSet | null>(null);
  const [saved, setSaved] = useState("");
  const [missing, setMissing] = useState(false);
  const [devs, setDevs] = useState<Dev[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [today, setToday] = useState({ invite: 0, message: 0, check: 0 });
  const [camps, setCamps] = useState<Camp[]>([]);
  const [consentCs, setConsentCs] = useState<string[]>([]);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState("conn");
  const [dir, setDir] = useState(1);
  const [filter, setFilter] = useState<string | null>(null);
  const [open, setOpen] = useState<Lead | null>(null);
  const [chat, setChat] = useState<{ msgs: Msg[]; acts: Act[] } | null>(null);
  const [draft, setDraft] = useState("");

  const load = async () => {
    const r = await supabase.from("mk_li_settings").select("*").maybeSingle();
    if (r.error) { setMissing(/does not exist|schema cache/i.test(r.error.message)); setSt(blank()); return; }
    const row = { ...blank(), ...((r.data as LiSet | null) ?? {}) };
    setSt(row); setSaved(JSON.stringify(row));
    const since = new Date(); since.setHours(0, 0, 0, 0);
    const [d, l, a, c, pv] = await Promise.all([
      supabase.from("mk_li_devices").select("id, label, li_name, li_url, version, last_seen, revoked_at, created_at").is("revoked_at", null).order("created_at", { ascending: false }),
      supabase.from("mk_li_leads").select("*").order("updated_at", { ascending: false }).limit(600),
      supabase.from("mk_li_actions").select("kind").in("status", ["done", "claimed"]).gte("claimed_at", since.toISOString()).limit(2000),
      supabase.from("mk_recurring").select("id, name, status").eq("kind", "maya").order("created_at"),
      supabase.from("mk_privacy").select("consent_countries").maybeSingle(),
    ]);
    setDevs((d.data ?? []) as Dev[]);
    setLeads((l.data ?? []) as Lead[]);
    const n = { invite: 0, message: 0, check: 0 };
    for (const x of (a.data ?? []) as { kind: "invite" }[]) n[x.kind] = (n[x.kind] ?? 0) + 1;
    setToday(n);
    setCamps((c.data ?? []) as Camp[]);
    setConsentCs(((pv.data as any)?.consent_countries ?? []) as string[]);
  };
  useEffect(() => { void load(); const t = window.setInterval(() => { void load(); }, 60000); return () => window.clearInterval(t); }, []);
  const dirty = !!st && JSON.stringify(st) !== saved;
  const set = (x: Partial<LiSet>) => setSt((p) => (p ? { ...p, ...x } : p));
  const save = async () => {
    if (!st) return;
    setBusy(true);
    const { data: u } = await supabase.auth.getUser();
    const { paused_reason: _p, paused_at: _pa, list_id: _l, ...rest } = st;
    const { error } = await supabase.from("mk_li_settings").upsert({ ...rest, updated_by: u?.user?.id ?? null, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" });
    setBusy(false);
    if (error) { w.toast(error.message); return; }
    w.toast("Saved"); await load();
  };
  const call = async (body: Record<string, unknown>) => {
    const { data, error } = await supabase.functions.invoke("maya-linkedin", { body });
    if (error || (data as any)?.error) { w.toast((data as any)?.error ?? (/not found|404|Failed to send/i.test(String(error?.message)) ? "The maya-linkedin function isn't deployed yet." : error?.message ?? "Error")); return null; }
    return data as any;
  };
  const pair = async () => { setBusy(true); const r = await call({ action: "pair", label: "Chrome" }); setBusy(false); if (r?.code) { setCode(r.code); await load(); } };
  const openLead = async (l: Lead) => {
    setOpen(l); setDraft(""); setChat(null);
    const [m, a] = await Promise.all([
      supabase.from("mk_li_msgs").select("id, dir, kind, body, at").eq("lead_id", l.id).order("at"),
      supabase.from("mk_li_actions").select("id, kind, msg_kind, body, due_at, status").eq("lead_id", l.id).in("status", ["pending", "claimed"]).order("due_at"),
    ]);
    setChat({ msgs: (m.data ?? []) as Msg[], acts: (a.data ?? []) as Act[] });
  };

  const counts = useMemo(() => Object.fromEntries(STATES.map(([k]) => [k, leads.filter((l) => l.state === k).length])), [leads]);
  if (!st) return <div className="mkx-page mg gp mpv"><div className="gp-card mpv-load"><span className="mg-spin" /></div></div>;

  const live = devs.filter((d) => d.last_seen && Date.now() - Date.parse(d.last_seen) < 15 * 60000);
  const camp = camps.find((c) => c.id === st.series_id) ?? null;
  const cs = st.countries?.length ? st.countries : consentCs.length ? consentCs : ["ES"];
  type Tone = "ok" | "off" | "warn" | "n";
  const TABS: { k: string; n: string; ico: ReactNode; t: string; sub: string; st: [Tone, string] }[] = [
    { k: "conn", n: "Extension", ico: I.plug, t: "Maya in your Chrome", sub: "The extension does the clicks in LinkedIn, with your account, in a tab of its own", st: live.length ? ["ok", "Connected"] : devs.length ? ["warn", "Not seen"] : ["warn", "Missing"] },
    { k: "pace", n: "Rhythm", ico: I.pace, t: "Rhythm and hours", sub: "Only within these hours, a few minutes between actions — like a person", st: st.paused_reason ? ["warn", "Paused"] : st.is_on ? ["ok", "On"] : ["off", "Off"] },
    { k: "talk", n: "Conversation", ico: I.chat, t: "How Maya talks", sub: "No selling on LinkedIn: a question, a conversation, and the offer of the report by e-mail", st: st.hooks.includes("report") && !st.report_title ? ["warn", "Report?"] : ["ok", `${st.hooks.length} hooks`] },
    { k: "after", n: "After the yes", ico: I.flag, t: "After the yes", sub: "Their yes is saved as a consent and they join this campaign", st: camp ? ["ok", "Ready"] : ["warn", "Missing"] },
    { k: "people", n: "People", ico: I.people, t: "People", sub: "Everyone Maya is talking to on LinkedIn, and where each conversation is", st: counts.handoff ? ["warn", `${counts.handoff} need you`] : ["n", fmtN(leads.length)] },
  ];
  const curI = Math.max(0, TABS.findIndex((x) => x.k === tab));
  const cur = TABS[curI];
  const pick = (k: string) => { const j = TABS.findIndex((x) => x.k === k); if (j === curI) return; setDir(j > curI ? 1 : -1); setTab(k); setOpen(null); };
  const light = (e: RME) => {
    const t = e.target as HTMLElement;
    for (const el of [t.closest<HTMLElement>(".mpv-lit"), t.closest<HTMLElement>(".mpv-card")]) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${Math.round(e.clientX - r.left)}px`); el.style.setProperty("--my", `${Math.round(e.clientY - r.top)}px`);
    }
  };
  const sw = (on: boolean, onClick: () => void, label: string) => <button type="button" role="switch" aria-checked={on} aria-label={label} className={`mpv-sw ${on ? "is-on" : ""}`} onClick={onClick}><u /></button>;
  const row = (label: string, ctl: ReactNode, hint?: string) => <div className="mpv-line mpv-lit"><span><b>{label}</b>{hint && <em>{hint}</em>}</span>{ctl}</div>;
  const step = (v: number, lo: number, hi: number, put: (n: number) => void, unit: string) => (
    <span className="mpv-step"><button type="button" onClick={() => put(Math.max(lo, v - 1))} aria-label="Fewer">{I.minus}</button><b>{unit.startsWith(":") ? `${v}${unit}` : unit ? `${v} ${unit}` : String(v)}</b><button type="button" onClick={() => put(Math.min(hi, v + 1))} aria-label="More">{I.plus}</button></span>
  );
  const box = (title: string, body: ReactNode, cls = "") => <div className={`mpv-box ${cls}`}><b className="mpv-box-t">{title}</b>{body}</div>;
  const meter = (label: string, n: number, max: number) => (
    <div className="mli-meter"><span><b>{label}</b><em>{`${n} / ${max}`}</em></span><i><s style={{ width: `${Math.min(100, (n / Math.max(1, max)) * 100)}%` }} /></i></div>
  );

  let main: ReactNode = null, aside: ReactNode = null;
  switch (cur.k) {
    case "conn":
      main = (
        <>
          {devs.length ? <div className="mpv-list">{devs.map((d) => {
            const on = d.last_seen && Date.now() - Date.parse(d.last_seen) < 15 * 60000;
            return (
              <div key={d.id} className="mpv-ci mpv-lit">
                <i className="mpv-av" aria-hidden="true">{I.li}</i>
                <span><b>{d.li_name || d.label || "Chrome"}</b><em><s className={`mpv-dot ${on ? "is-active" : ""}`} />{on ? `Working · seen ${ago(d.last_seen)}` : d.last_seen ? `Last seen ${ago(d.last_seen)}` : "Paired — waiting for the extension"}{d.version ? ` · v${d.version}` : ""}</em></span>
                <button type="button" onClick={async () => { if (await call({ action: "revoke", device: d.id })) { w.toast("Disconnected"); void load(); } }} aria-label="Disconnect" title="Disconnect">{I.x}</button>
              </div>
            );
          })}</div> : <p className="mpv-empty"><i>{I.plug}</i>The extension isn't connected yet.</p>}
          <div className="mpv-sub mpv-lit">
            <b>Connect the extension</b>
            <ol className="mli-steps">
              <li><b>Install it</b><em>In Chrome open chrome://extensions, switch on Developer mode, choose "Load unpacked" and pick the folder extensions/maya-linkedin of the project.</em></li>
              <li><b>Get a code</b><em>Press the button below: the code works once and connects that Chrome to your company.</em></li>
              <li><b>Paste it</b><em>Open the extension (the Maya icon) and paste the code. Keep Chrome signed in to LinkedIn.</em></li>
            </ol>
            <div className="mli-code-row">
              <button type="button" className="mpv-b is-main" disabled={busy} onClick={() => void pair()}>{I.plug}{code ? "Another code" : "Get a connection code"}</button>
              {code && <span className="mli-code"><code>{code.slice(0, 28)}…</code><button type="button" className="mpv-b" onClick={() => { void navigator.clipboard.writeText(code); w.toast("Copied"); }}>{I.copy}Copy</button></span>}
            </div>
          </div>
        </>
      );
      aside = box("How it works", (
        <ol className="mpv-flow">
          {["Invitation with a short note", "A question when they accept", "The report, if it goes well: by e-mail?", "Their yes → a consent", "The campaign's e-mails start"].map((t, j) => <li key={t} className="is-on" style={{ animationDelay: `${0.05 * j}s` }}><i>{j + 1}</i><span>{t}</span></li>)}
        </ol>
      ), "is-preview");
      break;
    case "pace":
      main = (
        <>
          {st.paused_reason && (
            <div className="mli-paused mpv-lit"><i>{I.warn}</i><span><b>Paused</b><em>{st.paused_reason}</em></span>
              <button type="button" className="mpv-b is-main" onClick={async () => { if (await call({ action: "resume" })) { w.toast("Resumed"); void load(); } }}>{I.play}Resume</button></div>
          )}
          {row(`${AGENT.name} works on LinkedIn`, sw(st.is_on, () => set({ is_on: !st.is_on }), "On"), "Off: the extension waits and does nothing.")}
          {row("Invitations a day", step(st.invites_day, 1, 40, (n) => set({ invites_day: n }), ""), "Start low (10–15) and raise it slowly. LinkedIn caps about 100 a week.")}
          {row("Messages a day", step(st.msgs_day, 1, 60, (n) => set({ msgs_day: n }), ""))}
          {row("Profile visits a day", step(st.visits_day, 5, 150, (n) => set({ visits_day: n }), ""), "To see who accepted and who replied.")}
          {row("From", <span className="mpv-ctl">{step(st.hour_from, 0, 23, (n) => set({ hour_from: Math.min(n, st.hour_to - 1) }), ":00")}<em className="mli-to">to</em>{step(st.hour_to, 1, 24, (n) => set({ hour_to: Math.max(n, st.hour_from + 1) }), ":00")}</span>, st.tz)}
          <div className="mpv-line mpv-lit"><span><b>Days</b></span><span className="mli-days">{DAYS.map(([d, l]) => <button key={d} type="button" className={st.days.includes(d) ? "is-on" : ""} onClick={() => set({ days: st.days.includes(d) ? st.days.filter((x) => x !== d) : [...st.days, d].sort() })}>{l}</button>)}</span></div>
        </>
      );
      aside = box("Today", (
        <div className="mli-meters">
          {meter("Invitations", today.invite, st.invites_day)}
          {meter("Messages", today.message, st.msgs_day)}
          {meter("Profile visits", today.check, st.visits_day)}
          <p className="mpv-hint">If LinkedIn shows a warning, a security check or signs you out, everything stops and you get a notice. Maya never tries to get past one.</p>
        </div>
      ), "is-preview");
      break;
    case "talk":
      main = (
        <>
          <div className="mpv-line mpv-lit"><span><b>Hooks</b><em>Maya picks the one that fits each person</em></span>
            <span className="mpv-src">{[["question", "Open question"], ["report", "Report"]].map(([k, l]) => <button key={k} type="button" className={st.hooks.includes(k) ? "" : "is-off"} onClick={() => set({ hooks: st.hooks.includes(k) ? (st.hooks.length > 1 ? st.hooks.filter((x) => x !== k) : st.hooks) : [...st.hooks, k] })}>{st.hooks.includes(k) ? I.ok : I.minus}{l}</button>)}</span></div>
          {st.hooks.includes("report") && (
            <div className="mpv-form">
              <label className="mpv-f is-wide"><span>The report</span><span className="mpv-in"><i>{I.doc}</i><input value={st.report_title ?? ""} onChange={(e) => set({ report_title: e.target.value || null })} placeholder="Benchmark: how long the monthly close takes in Spanish groups" /></span></label>
              <label className="mpv-f is-wide"><span>What it shows, in one line</span><span className="mpv-in"><i>{I.chat}</i><input value={st.report_desc ?? ""} onChange={(e) => set({ report_desc: e.target.value || null })} placeholder="Days to close by company size, and what the fastest do differently" /></span></label>
              <label className="mpv-f is-wide"><span>Link to it (sent by e-mail, never on LinkedIn)</span><span className="mpv-in"><i>{I.link}</i><input value={st.report_url ?? ""} onChange={(e) => set({ report_url: e.target.value || null })} placeholder="https://…" /></span></label>
            </div>
          )}
          <div className="mpv-form">
            <label className="mpv-f is-wide"><span>Tone</span><span className="mpv-in"><i>{I.user}</i><input value={st.tone} onChange={(e) => set({ tone: e.target.value })} placeholder="cercano y profesional" /></span></label>
          </div>
          {row("LinkedIn Premium", sw(st.premium, () => set({ premium: !st.premium }), "Premium"), "Notes up to 300 characters. Free accounts: 200, and only a few notes a month — then the invitation goes without one.")}
          {row("Who", <span className="mli-cs">{cs.map((c) => <u key={c}>{flag(c)} {c}</u>)}</span>, "People found in the countries that need consent (Privacy). Everyone else keeps getting e-mail.")}
        </>
      );
      aside = box("A conversation", (
        <div className="mli-demo">
          <p className="is-me">Hi Marta — I work with finance teams in groups like Delta on month-end close. Happy to connect.</p>
          <p className="is-me">Thanks for connecting. Out of curiosity: how many days does the consolidated close take you today?</p>
          <p>About eight, the intercompany part is the slow one.</p>
          <p className="is-me">That's typical. We put together a benchmark with how long it takes in similar groups — shall I send it to you by e-mail? Now and then I'd write about this; you can stop it whenever you like.</p>
          <p>Sure, marta.gil@delta.es</p>
          <em>{I.ok}A consent, and the e-mails start</em>
        </div>
      ), "is-preview");
      break;
    case "after":
      main = (
        <>
          <div className="mpv-line mpv-lit"><span><b>Campaign</b><em>The Maya campaign they join after saying yes</em></span>
            <span className="mli-sel" data-sel-modern=""><Select value={st.series_id ?? ""} onChange={(v) => set({ series_id: v || null })} aria-label="Campaign" placeholder="Choose a campaign"
              options={camps.map((c) => ({ value: c.id, label: c.name }))} /></span></div>
          <p className="mpv-hint">They go into the list "LinkedIn · con permiso", which Maya adds to that campaign's audience. Their yes is kept in Privacy › Consents with their own words, the date and where it came from — that is what lets the e-mails through in the consent countries.</p>
        </>
      );
      aside = box("Said yes", (
        <div className="mpv-ring">
          <b className="mli-big">{fmtN(counts.consent ?? 0)}</b>
          <p className="mpv-hint">{camp ? `They're in ${camp.name}.` : "Choose a campaign so they get its e-mails."}</p>
        </div>
      ), "is-preview");
      break;
    default: {
      const list = leads.filter((l) => !filter || l.state === filter);
      main = open ? (
        <div className="mli-convo">
          <div className="mli-convo-h">
            <button type="button" className="mcv-rback mli-back" onClick={() => setOpen(null)} aria-label="Back">{I.back}</button>
            <span><b>{[open.first_name, open.last_name].filter(Boolean).join(" ") || "—"}</b><em>{[open.title, open.company].filter(Boolean).join(" · ")}</em></span>
            <a className="mpv-b" href={open.profile_url} target="_blank" rel="noreferrer">{I.li}LinkedIn</a>
            {!["skipped", "consent"].includes(open.state) && <button type="button" className="mpv-b" onClick={async () => { if (await call({ action: "skip", lead: open.id })) { w.toast("Skipped"); setOpen(null); void load(); } }}>{I.x}Skip</button>}
          </div>
          {open.note && <p className={`mli-why ${open.state === "handoff" ? "is-warn" : ""}`}>{open.state === "handoff" ? I.warn : I.chat}<span>{open.note}</span></p>}
          <div className="mli-chat">
            {!chat ? <span className="mg-spin" /> : chat.msgs.length ? chat.msgs.map((m) => (
              <p key={m.id} className={`${m.dir === "out" ? "is-me" : ""} ${m.kind === "invite" ? "is-note" : ""}`}>{m.kind === "invite" && <em>Invitation note</em>}{m.body}<small>{ago(m.at)}</small></p>
            )) : <p className="mli-none">Nothing written yet.</p>}
            {chat?.acts.filter((a) => a.kind !== "check").map((a) => (
              <p key={a.id} className="is-me is-next"><em>{`${a.kind === "invite" ? "Invitation" : "Next message"} · ${when(a.due_at)}`}</em>{a.body ?? ""}</p>
            ))}
          </div>
          {open.state !== "skipped" && (
            <form className="mli-say" onSubmit={async (e) => { e.preventDefault(); if (!draft.trim()) return; if (await call({ action: "say", lead: open.id, text: draft })) { w.toast("It goes out with the next action"); void openLead(open); setDraft(""); } }}>
              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={2} placeholder="Write it yourself — it replaces Maya's next message" />
              <button type="submit" className="mpv-b is-main" aria-label="Send">{I.send}</button>
            </form>
          )}
        </div>
      ) : (
        <>
          <div className="mli-pipe">
            <button type="button" className={!filter ? "is-on" : ""} onClick={() => setFilter(null)}>All<u>{fmtN(leads.length)}</u></button>
            {STATES.filter(([k]) => counts[k]).map(([k, l, tone]) => <button key={k} type="button" className={`${filter === k ? "is-on" : ""} is-${tone}`} onClick={() => setFilter(filter === k ? null : k)}>{l}<u>{fmtN(counts[k])}</u></button>)}
          </div>
          {list.length ? <div className="mpv-list">{list.slice(0, 200).map((l) => {
            const s = STATES.find(([k]) => k === l.state);
            return (
              <button key={l.id} type="button" className="mpv-li mpv-lit" onClick={() => void openLead(l)}>
                <i className="mpv-av" aria-hidden="true">{(l.first_name?.trim()[0] ?? "·").toUpperCase()}</i>
                <span><b>{[l.first_name, l.last_name].filter(Boolean).join(" ") || l.profile_url}</b><em>{[l.title, l.company].filter(Boolean).join(" · ") || "—"}{` · ${ago(l.last_in_at ?? l.last_out_at ?? l.invited_at ?? l.updated_at)}`}</em></span>
                <u className={s?.[2] === "ok" ? "is-ok" : s?.[2] === "warn" ? "" : "is-draft"}>{s?.[1] ?? l.state}</u>
                <span className="mpv-chev">{I.chev}</span>
              </button>
            );
          })}</div> : <p className="mpv-empty"><i>{I.people}</i>{leads.length ? "Nobody in this state." : "Nobody yet — switch Maya on in Rhythm and keep Chrome open."}</p>}
        </>
      );
    }
  }
  return (
    <div className="mkx-page mg gp mpv mli">
      {missing && <div className="mpv-warn">{I.warn}<span>LinkedIn needs <b>sql/213_base_mk_linkedin.sql</b> in Supabase and the <b>maya-linkedin</b> function deployed.</span></div>}
      <div className="mpv-shell" onMouseMove={light}>
        <nav className="mpv-card mpv-rail" aria-label="LinkedIn">
          <div className="mpv-brand"><i>{I.li}</i><span><b>LinkedIn</b><em>Permission first, then e-mail</em></span></div>
          <div className="mpv-nav">
            <s className="mpv-ind" aria-hidden="true" style={{ transform: `translateY(${curI * 54}px)` }} />
            {TABS.map((x) => (
              <button key={x.k} type="button" className={x.k === cur.k ? "is-on" : ""} onClick={() => pick(x.k)} aria-current={x.k === cur.k ? "page" : undefined}>
                <i>{x.ico}</i><span>{x.n}</span><u className={`is-${x.st[0]}`}>{x.st[1]}</u>
              </button>
            ))}
          </div>
          <p className="mpv-legal"><i>{I.warn}</i><span>LinkedIn's terms don't allow automation and it can restrict the account. Keep the limits low.</span></p>
        </nav>
        <section className="mpv-card mpv-panel">
          <header>
            <i key={`i-${cur.k}`}>{cur.ico}</i>
            <span key={`t-${cur.k}`} className={dir > 0 ? "is-dn" : "is-up"}><b>{cur.t}</b><em>{cur.sub}</em></span>
            {dirty && <span className="mpv-save"><em><s />Unsaved changes</em>
              <button type="button" className="mpv-b" onClick={() => { try { setSt(JSON.parse(saved)); } catch { /* as it is */ } }}>Undo</button>
              <button type="button" className="mpv-b is-main" disabled={busy} onClick={() => void save()}>{I.ok}Save</button></span>}
          </header>
          <div className={`mpv-pb ${dir > 0 ? "is-dn" : "is-up"}`} key={`b-${cur.k}-${open?.id ?? ""}`}>
            <div className={`mpv-split ${aside ? "" : "is-one"}`}>
              <div className="mpv-main">{main}</div>
              {aside && <aside className="mpv-aside">{aside}</aside>}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
