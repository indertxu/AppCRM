/* =====================================================================
   Marketing › E-mail › Automatic series (SQL 182 + 183 + 184) — campaigns that send themselves.

   A series goes out every N days / weeks (on chosen weekdays) / months, or on chosen dates (Madrid time):
     · "The AI writes each one": before each send ai-gateway (rec_prepare) writes that campaign's own e-mail
       (and its own audience, unless the series always goes to one list), learning from how the last ones did;
     · "My e-mails, in order": the templates you pick, one per send, then again from the first or stop.
   It can put a FORM in every e-mail (184): a new one written by the AI for each e-mail and published, or always
   the same form; the link carries the person's e-mail and the campaign, so each answer lands on the contact.
   The server sends everything (marketing-hub rec_due, every 5 minutes) — no tab needs to stay open.
   Base: a copy of Enterprise's src/components/pages/contacts/series/MkSeries.tsx (2026-12-05, imports adjusted) — keep them the same.
   ===================================================================== */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../../../components/api/supabase";
import { publicOrigin } from "../../../../../components/api/appUrl";
import Select from "../../../../framework/Select";
import DatePicker from "../../../../framework/DatePicker";
import { NumInput } from "../../../../framework/NumInput";
import type { MailAcct } from "../../../../../components/api/marketingHub";
import { fmtSend, localMs, madridToday, recNext, recUpcoming, scheduleText, type SeriesSchedule } from "./series";
import "./MkSeries.css";

/* ---------- the data ---------- */
export interface SeriesForm { on?: boolean; mode?: "each" | "one"; form_id?: string | null; brief?: string; list_id?: string | null; accent?: string; origin?: string }
export interface SeriesRow {
  id: string; name: string; status: "draft" | "active" | "paused" | "ended" | "done"; ai: boolean; brief: string | null; lang: string; learn: boolean;
  list_id: string | null; emails: { template_id: string }[]; after_last: "repeat" | "stop"; schedule: SeriesSchedule;
  sender_account: string | null; from_address: string | null; reply_to: string | null; avoid_days: number; max_per_send: number;
  next_at: string | null; sent_count: number; last_at: string | null; last_error: string | null; form: SeriesForm; created_at: string; updated_at: string;
}
/** What the Marketing page already has (nothing is read twice). */
export interface SeriesWorld {
  lists: { id: string; name: string; kind: string; entity: string; member_count?: number | null }[];
  campaigns: { id: string; name: string; subject: string; status: string; scheduled_at: string | null; started_at: string | null; finished_at: string | null; recurring_id?: string | null; form_id?: string | null }[];
  agg: Map<string, { sent: number; opened: number; clicked: number; replied: number }>;
  forms: { id: string; name: string; status: string; response_count: number }[];
  accounts: MailAcct[]; outlookMail: string | null;
  /** what the AI needs to know of the CRM (company, field values, lists, templates, senders) */
  context: () => any;
  bar: HTMLElement | null; lead: HTMLElement | null;
  toast: (s: string) => void; reload: () => Promise<void>; openCampaign: (id: string) => void;
  /** bumped by "New automatic series" (the New menus): a new series opens */
  startTick?: number;
}
const COLS = "id, name, status, ai, brief, lang, learn, list_id, emails, after_last, schedule, sender_account, from_address, reply_to, avoid_days, max_per_send, next_at, sent_count, last_at, last_error, form, created_at, updated_at";
const blank = (): SeriesRow => ({
  id: "", name: "", status: "draft", ai: true, brief: "", lang: "es", learn: true, list_id: null, emails: [], after_last: "repeat",
  schedule: { kind: "every", n: 1, unit: "week", days: [2], time: "09:30", start: madridToday(), end: { kind: "never" } },
  sender_account: null, from_address: null, reply_to: null, avoid_days: 30, max_per_send: 300, next_at: null, sent_count: 0, last_at: null, last_error: null,
  form: { on: false, mode: "each", brief: "", accent: "#0f8a5f" }, created_at: "", updated_at: "",
});
const STATUS_L: Record<string, string> = { draft: "Draft", active: "On", paused: "Paused", ended: "Finished", done: "Finished" };
const LANGS = [{ value: "es", label: "Spanish" }, { value: "en", label: "English" }, { value: "pt", label: "Portuguese" }, { value: "fr", label: "French" }, { value: "it", label: "Italian" }, { value: "de", label: "German" }];
const ACCENTS = ["#0f8a5f", "#2563eb", "#7c3aed", "#db2777", "#ea580c", "#0891b2", "#111827"];
const fmtN = (n: number) => n.toLocaleString("en-GB");
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 1000) / 10}%` : "—");

const P = (d: ReactNode, s = 16) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  back: P(<path d="M15 18l-6-6 6-6" />),
  plus: P(<path d="M12 5v14M5 12h14" />),
  spark: P(<><path d="M12 3l1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></>),
  loop: P(<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4" />),
  mail: P(<><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></>),
  form: P(<><rect x="5" y="3.5" width="14" height="17" rx="2.5" /><path d="M9 8h6M9 12h6M9 16h3" /></>),
  people: P(<><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /><path d="M16 4.8a3 3 0 0 1 0 6M18 14.8c1.9.7 3 2.4 3 5.2" /></>),
  clock: P(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
  send: P(<path d="M21 3 10 14M21 3l-7 18-4-7-7-4z" />),
  up: P(<path d="M7 14l5-5 5 5" />), down: P(<path d="M7 10l5 5 5-5" />), x: P(<path d="M18 6 6 18M6 6l12 12" />),
  pause: P(<path d="M9 5v14M15 5v14" />), play: P(<path d="M7 5v14l11-7z" />), stop: P(<rect x="6" y="6" width="12" height="12" rx="2" />),
  warn: P(<><path d="M12 4 2.5 20h19z" /><path d="M12 10v4.5M12 17.5h.01" /></>), check: P(<path d="M5 12.5l4.5 4.5L19 7.5" />),
  search: P(<><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4-4" /></>), arrow: P(<path d="M5 12h14M13 6l6 6-6 6" />),
};

/* ---------- Madrid dates for the tiles and the calendar ---------- */
const MDF = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const mdParts = (ms: number) => {
  const p = MDF.formatToParts(new Date(ms));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return { wd: g("weekday"), d: g("day"), mo: g("month"), t: `${g("hour")}:${g("minute")}` };
};
const YMD = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" });
const ymdOf = (ms: number) => YMD.format(new Date(ms));

/** a send as a little calendar sheet: weekday, day, month (and the time) */
function DateTile({ ms, time = true, muted }: { ms: number; time?: boolean; muted?: boolean }) {
  const p = mdParts(ms);
  return (
    <span className={`msr-tile ${muted ? "is-muted" : ""}`} title={fmtSend(ms)}>
      <em>{p.wd}</em><b>{p.d}</b><em>{p.mo}</em>{time && <i>{p.t}</i>}
    </span>
  );
}

/** two months with the send days marked */
function MiniCal({ sends }: { sends: number[] }) {
  const marks = new Set(sends.map(ymdOf));
  const today = madridToday();
  const first = sends[0] != null ? ymdOf(sends[0]) : today;
  const [y0, m0] = first.split("-").map(Number);
  const months = [0, 1].map((k) => ({ y: y0 + Math.floor((m0 - 1 + k) / 12), m: (m0 - 1 + k) % 12 }));
  return (
    <div className="msr-cal">
      {months.map(({ y, m }) => {
        const lead = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7;
        const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
        const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
        const name = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m, 1)));
        const count = cells.filter((c) => c != null && marks.has(`${y}-${String(m + 1).padStart(2, "0")}-${String(c).padStart(2, "0")}`)).length;
        return (
          <div key={`${y}-${m}`} className="msr-cal-m">
            <header><b>{name}</b><em>{count ? `${count} send${count === 1 ? "" : "s"}` : "No sends"}</em></header>
            <div className="msr-cal-g">
              {["M", "T", "W", "T", "F", "S", "S"].map((x, i) => <i key={`h${i}`}>{x}</i>)}
              {cells.map((c, i) => {
                if (c == null) return <span key={`e${i}`} className="is-blank" />;
                const k = `${y}-${String(m + 1).padStart(2, "0")}-${String(c).padStart(2, "0")}`;
                return <span key={k} className={`${marks.has(k) ? "is-send" : ""} ${k === today ? "is-today" : ""} ${k < today ? "is-past" : ""}`}>{c}</span>;
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- ideas to start from (the empty page and step 1) ---------- */
interface Idea { key: string; icon: ReactNode; title: string; line: string; text: string; patch: () => Partial<SeriesRow> }
const IDEAS: Idea[] = [
  {
    key: "tip", icon: I.spark, title: "A useful tip every month", line: "Every month · the AI writes it",
    text: "One practical tip your clients can use the same day, a new angle each time, ending with a soft invitation to talk.",
    patch: () => ({ name: "Monthly tip", ai: true, brief: "One practical tip for finance teams about month-end close, consolidation or reporting — a different angle each time, short and concrete, ending with a soft invitation to a 30-minute call.", schedule: { kind: "every", n: 1, unit: "month", time: "09:30", start: madridToday(), end: { kind: "never" } } }),
  },
  {
    key: "news", icon: I.mail, title: "News every two weeks + a quick poll", line: "Every 2 weeks · Thu · with a new form",
    text: "What's new with you in five lines, and one question people answer with a click — the answers land on the contact.",
    patch: () => ({ name: "News + poll", ai: true, brief: "Short news from us: one improvement, one client result and one useful link. Friendly, five lines at most.", schedule: { kind: "every", n: 2, unit: "week", days: [4], time: "10:00", start: madridToday(), end: { kind: "never" } }, form: { on: true, mode: "each", brief: "One quick question about which topic they'd like to hear about next, plus an optional comment.", accent: ACCENTS[0] } }),
  },
  {
    key: "nps", icon: I.form, title: "“How are we doing?” every quarter", line: "Every 3 months · 0–10 form",
    text: "A personal note to your clients, no selling, with a form that asks how likely they are to recommend you and why.",
    patch: () => ({ name: "Quarterly check-in", ai: true, brief: "A short, personal note to our clients thanking them and asking how we're doing. No selling, warm and direct.", schedule: { kind: "every", n: 3, unit: "month", time: "10:00", start: madridToday(), end: { kind: "never" } }, form: { on: true, mode: "each", brief: "How likely they are to recommend us (0–10), what we could do better, and whether they'd like a call.", accent: ACCENTS[1] } }),
  },
];

/* ================================================================== the page */
/** the last "New automatic series" this page answered (a module value: it outlives the page being re-mounted) */
let seenTick = 0;
/** what the next "New automatic series" starts from (Maya's proposals set it before bumping startTick) */
let seed: Partial<SeriesRow> | null = null;
export function seedSeries(p: Partial<SeriesRow> | null) { seed = p; }
const seeded = (): SeriesRow => {
  const b = blank(), p = seed ?? {};
  seed = null;
  return { ...b, ...p, schedule: { ...b.schedule, ...(p.schedule ?? {}) }, form: { ...b.form, ...(p.form ?? {}) } };
};
export default function MkSeries({ w }: { w: SeriesWorld }) {
  const [rows, setRows] = useState<SeriesRow[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [open, setOpen] = useState<SeriesRow | null>(() => { const t = w.startTick ?? 0; if (t > seenTick) { seenTick = t; return seeded(); } return null; });
  useEffect(() => {
    const t = w.startTick ?? 0;
    if (t > seenTick) { seenTick = t; setOpen(seeded()); }
  }, [w.startTick]);
  const [q, setQ] = useState("");
  const load = async () => {
    // Maya's own campaigns (Maya › Campaigns, SQL 193: kind "maya") live there, not here
    const { data, error } = await supabase.from("mk_recurring").select(COLS).neq("kind", "maya").order("created_at", { ascending: false });
    if (error) { setMissing(/form|column|mk_recurring|schema cache/i.test(error.message)); setRows([]); return; }
    setRows(((data ?? []) as any[]).map((r) => ({ ...blank(), ...r, emails: Array.isArray(r.emails) ? r.emails : [], form: r.form ?? {} })));
  };
  useEffect(() => { void load(); }, []);
  if (open) return <SeriesEditor key={open.id || "new"} w={w} row={open} onBack={() => { setOpen(null); void load(); }} onSaved={(r) => { setOpen(r); void load(); }} />;
  const nq = q.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => !nq || `${r.name} ${r.brief ?? ""}`.toLowerCase().includes(nq));
  const fromIdea = (x: Idea) => { const b = blank(); const p = x.patch(); setOpen({ ...b, ...p, form: { ...b.form, ...(p.form ?? {}) } }); };
  const tools = (
    <div className="em-tools msr-tools">
      <label className={`em-search ${q ? "has-q" : ""}`}>{I.search}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a series" />{q && <button type="button" onClick={() => setQ("")} aria-label="Clear">{I.x}</button>}</label>
      <button type="button" className="em-new" onClick={() => setOpen(blank())} disabled={missing}>{I.plus}<span>New automatic series</span></button>
    </div>
  );
  const on = (rows ?? []).filter((r) => r.status === "active");
  const nextAll = on.map((r) => (r.next_at ? Date.parse(r.next_at) : NaN)).filter(Number.isFinite).sort((a, b) => a - b)[0];
  return (
    <div className="mkx-page msr">
      {w.bar && createPortal(tools, w.bar)}
      {missing && <p className="msr-note">{I.warn}Automatic series need <code>sql/182_mk_recurring.sql</code>, <code>183</code> and <code>sql/184_mk_series_forms.sql</code> in Supabase.</p>}
      {rows == null ? <div className="msr-wait"><span className="msr-spin" />Reading your series…</div>
        : !rows.length ? (
          <div className="msr-empty">
            <section className="msr-hero">
              <div className="msr-hero-art" aria-hidden="true">
                <span className="msr-hero-mail"><i /><i /><i /><b>{I.form}<em /></b></span>
                <span className="msr-hero-t is-a"><DateTile ms={recUpcoming(blank().schedule, 1)[0] ?? Date.now()} time={false} /></span>
                <span className="msr-hero-t is-b">{I.spark}</span>
              </div>
              <div className="msr-hero-x">
                <h3>Campaigns that send themselves</h3>
                <p>Pick how often, and the AI writes every e-mail — or your own e-mails go in order. It can add a form made for each one, published and linked by itself. The server sends it: nothing needs to stay open.</p>
                <button type="button" className="msr-go is-big" onClick={() => setOpen(blank())} disabled={missing}>{I.plus}Create an automatic series</button>
              </div>
            </section>
            <h4 className="msr-ideas-h">Or start from an idea</h4>
            <div className="msr-ideas">
              {IDEAS.map((x, i) => (
                <button key={x.key} type="button" className="msr-idea" style={{ ["--i" as string]: i } as CSSProperties} onClick={() => fromIdea(x)} disabled={missing}>
                  <i className="msr-idea-ic">{x.icon}</i>
                  <b>{x.title}</b>
                  <em>{x.line}</em>
                  <span>{x.text}</span>
                  <u>Use this {I.arrow}</u>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="msr-sum">
              <span><b>{rows.length}</b><em>series</em></span>
              <span><b>{on.length}</b><em>on now</em></span>
              <span><b>{fmtN(rows.reduce((a, r) => a + (r.sent_count || 0), 0))}</b><em>sends made</em></span>
              <span className="is-next">{I.clock}{Number.isFinite(nextAll) ? <><em>Next one</em><b>{fmtSend(nextAll)}</b></> : <em>Nothing switched on yet</em>}</span>
            </div>
            <div className="msr-grid">
              <button type="button" className="msr-sc is-new" onClick={() => setOpen(blank())} disabled={missing}>
                <i>{I.plus}</i><b>New automatic series</b><em>The AI writes it, the server sends it</em>
              </button>
              {shown.map((r, i) => <SeriesCard key={r.id} r={r} i={i} w={w} onOpen={() => setOpen(r)} onChanged={load} />)}
            </div>
            {!shown.length && <p className="msr-none">Nothing matches “{q}”.</p>}
          </>
        )}
    </div>
  );
}

/** Pause / resume / stop, as Base's SeriesList does (a stopped series takes its prepared send with it). */
async function setSeriesStatus(r: SeriesRow, status: "active" | "paused" | "ended"): Promise<string | null> {
  const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
  if (status === "ended") { patch.next_at = null; patch.ended_at = new Date().toISOString(); }
  if (status === "active") {
    const nx = recNext(r.schedule, Date.now() + 10 * 60_000, r.sent_count);
    patch.next_at = nx == null ? null : new Date(nx).toISOString();
    if (nx == null) return "No date left in its schedule — change “When” first.";
  }
  const { error } = await supabase.from("mk_recurring").update(patch).eq("id", r.id);
  if (error) return error.message;
  if (status === "active") await supabase.from("marketing_campaigns").update({ status: "cancelled" }).eq("recurring_id", r.id).eq("status", "scheduled").lt("scheduled_at", new Date().toISOString());
  if (status === "ended") await supabase.from("marketing_campaigns").update({ status: "cancelled" }).eq("recurring_id", r.id).eq("status", "scheduled");
  return null;
}

function SeriesCard({ r, i, w, onOpen, onChanged }: { r: SeriesRow; i: number; w: SeriesWorld; onOpen: () => void; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const list = w.lists.find((l) => l.id === r.list_id);
  const form = r.form?.on ? (r.form.mode === "one" ? w.forms.find((f) => f.id === r.form.form_id)?.name ?? "A form" : "A new form each send") : null;
  const camps = w.campaigns.filter((c) => c.recurring_id === r.id);
  let sent = 0, opened = 0;
  for (const c of camps) { const g = w.agg.get(c.id); if (g) { sent += g.sent; opened += g.opened; } }
  const fids = new Set(camps.map((c) => c.form_id).filter(Boolean) as string[]);
  const answers = w.forms.filter((f) => fids.has(f.id)).reduce((a, f) => a + (f.response_count || 0), 0);
  const next = r.status === "active" ? recUpcoming(r.schedule, 4, Date.now(), r.sent_count) : [];
  const act = async (st: "active" | "paused") => {
    setBusy(true); const e = await setSeriesStatus(r, st); setBusy(false);
    if (e) w.toast(e); else { w.toast(st === "active" ? "Switched on" : "Paused — nothing goes out until you resume it"); await onChanged(); }
  };
  return (
    <article className={`msr-sc is-${r.status}`} role="button" tabIndex={0} style={{ ["--i" as string]: Math.min(i + 1, 12) } as CSSProperties}
      onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen(); }}>
      <header>
        <i className={`msr-ava ${r.ai ? "is-ai" : ""}`}>{r.ai ? I.spark : I.loop}</i>
        <span><b>{r.name || "Untitled series"}</b><em>{scheduleText(r.schedule)}</em></span>
        <span className={`msr-pill is-${r.status}`}>{r.status === "active" && <i className="msr-pulse" />}{STATUS_L[r.status] ?? r.status}</span>
      </header>
      <div className="msr-sc-chips">
        <span>{r.ai ? I.spark : I.mail}{r.ai ? "The AI writes it" : `${r.emails.length} e-mail${r.emails.length === 1 ? "" : "s"} in order`}</span>
        <span>{I.people}{list ? list.name : r.ai ? `New audience · ≤${fmtN(r.max_per_send)}` : "No list"}</span>
        {form && <span className="is-form">{I.form}{form}</span>}
      </div>
      <div className="msr-sc-next">
        {next.length ? next.map((ms) => <DateTile key={ms} ms={ms} />)
          : <p>{r.status === "draft" ? "Not on yet — open it and switch it on" : r.status === "paused" ? "Paused — nothing goes out" : "Finished"}</p>}
      </div>
      <footer>
        <span><b>{fmtN(r.sent_count)}</b><em>sends</em></span>
        <span><b>{fmtN(sent)}</b><em>e-mails</em></span>
        <span><b>{pct(opened, sent)}</b><em>opened</em></span>
        {(r.form?.on || answers > 0) && <span><b>{fmtN(answers)}</b><em>answers</em></span>}
        <span className="msr-grow" />
        <span className="msr-sc-acts" onClick={(e) => e.stopPropagation()}>
          {r.status === "active" && <button type="button" className="msr-ico" title="Pause" aria-label="Pause" disabled={busy} onClick={() => void act("paused")}>{I.pause}</button>}
          {r.status === "paused" && <button type="button" className="msr-ico" title="Resume" aria-label="Resume" disabled={busy} onClick={() => void act("active")}>{I.play}</button>}
        </span>
      </footer>
      {r.last_error && r.status !== "ended" && <p className="msr-err">{I.warn}<span>{r.last_error}</span></p>}
    </article>
  );
}

/* ================================================================== the editor */
const STEPS: { n: 1 | 2 | 3 | 4 | 5; title: string; hint: string }[] = [
  { n: 1, title: "What it sends", hint: "Each send is its own campaign, with its own report" },
  { n: 2, title: "Who gets it", hint: "Read again before every send" },
  { n: 3, title: "When", hint: "Madrid time" },
  { n: 4, title: "A form in every e-mail", hint: "Made, published and linked by itself — the answers land on the contact" },
  { n: 5, title: "Sent from", hint: "One of your connected mailboxes" },
];

function SeriesEditor({ w, row, onBack, onSaved }: { w: SeriesWorld; row: SeriesRow; onBack: () => void; onSaved: (r: SeriesRow) => void }) {
  const [d, setD] = useState<SeriesRow>(row);
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [busy, setBusy] = useState<"save" | "on" | "state" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tpls, setTpls] = useState<{ id: string; name: string; subject: string }[]>([]);
  const [reach, setReach] = useState<number | null>(null);
  const [newDate, setNewDate] = useState(""); const [newTime, setNewTime] = useState("09:30");
  useEffect(() => { void Promise.resolve(supabase.from("mk_templates").select("id, name, subject").order("updated_at", { ascending: false })).then(({ data }: any) => setTpls((data ?? []) as any[]), () => {}); }, []);
  useEffect(() => {
    setReach(null);
    if (!d.list_id) return;
    void Promise.resolve(supabase.rpc("mk_series_reach", { p_list: d.list_id })).then(({ data }: any) => setReach(typeof data === "number" ? data : null), () => {});
  }, [d.list_id]);
  const set = (p: Partial<SeriesRow>) => setD((x) => ({ ...x, ...p }));
  const setS = (p: Partial<SeriesSchedule>) => setD((x) => ({ ...x, schedule: { ...x.schedule, ...p } }));
  const setF = (p: Partial<SeriesForm>) => setD((x) => ({ ...x, form: { ...x.form, ...p } }));
  const dirty = JSON.stringify(d) !== JSON.stringify(row);
  const sentSoFar = d.status === "draft" ? 0 : d.sent_count;
  const upcoming = useMemo(() => recUpcoming(d.schedule, 6, Date.now() + 10 * 60_000, sentSoFar), [d.schedule, sentSoFar]);
  const calSends = useMemo(() => (step === 3 ? recUpcoming(d.schedule, 70, Date.now() + 10 * 60_000, sentSoFar) : []), [d.schedule, sentSoFar, step]);
  const sends = w.campaigns.filter((c) => c.recurring_id && c.recurring_id === d.id).sort((a, b) => Date.parse(b.scheduled_at ?? b.started_at ?? "") - Date.parse(a.scheduled_at ?? a.started_at ?? ""));
  const live = w.forms.filter((f) => f.status !== "closed");
  const list = w.lists.find((l) => l.id === d.list_id);
  const acct = w.accounts.find((a) => a.id === d.sender_account);
  const fromMail = d.from_address?.trim() || acct?.email || w.outlookMail || "";

  /** what each step still needs before the series can go out by itself */
  const issues = (x: SeriesRow): Record<number, string | null> => ({
    1: x.ai ? (!String(x.brief ?? "").trim() ? "Say what every send should be about." : null) : !x.emails.length ? "Add at least one e-mail." : null,
    2: !x.ai && !x.list_id ? "Pick who gets it." : null,
    3: recNext(x.schedule, Date.now() + 10 * 60_000, x.status === "draft" ? 0 : x.sent_count) == null ? "Pick at least one date in the future." : null,
    4: x.form?.on && x.form.mode === "one" && !x.form.form_id ? "Pick the form."
      : x.form?.on && x.form.mode === "each" && !x.ai ? "A new form for each e-mail needs the AI to write the e-mails — or pick one form." : null,
    5: !x.sender_account && !w.outlookMail ? "Choose the account it's sent from." : null,
  });
  const iss = issues(d);
  const blocker = (x: SeriesRow): string | null => {
    if (!x.name.trim()) return "Give it a name.";
    const xs = issues(x);
    for (const s of STEPS) if (xs[s.n]) return `${s.n} · ${s.title}: ${xs[s.n]}`;
    return null;
  };
  const block = blocker(d);

  const save = async (status?: SeriesRow["status"]): Promise<SeriesRow | null> => {
    setErr(null);
    const st = status ?? d.status;
    const sent = st === "active" && d.status === "draft" ? 0 : d.sent_count;
    const next = st === "active" ? recNext(d.schedule, Date.now() + 10 * 60_000, sent) : null;
    if (st === "active" && next == null) { setErr("Pick at least one date in the future."); return null; }
    const rowOut: Record<string, unknown> = {
      name: d.name.trim() || "Automatic series", status: st, ai: d.ai, brief: d.ai ? String(d.brief ?? "").trim().slice(0, 1200) : (d.brief ?? null), lang: d.lang, learn: d.learn,
      list_id: d.list_id, emails: d.emails, after_last: d.after_last, schedule: d.schedule,
      sender_account: d.sender_account || null, from_address: d.from_address?.trim() || null, reply_to: d.reply_to?.trim() || null,
      avoid_days: d.avoid_days, max_per_send: d.max_per_send,
      form: { ...d.form, origin: publicOrigin() },
      next_at: st === "active" ? new Date(next!).toISOString() : st === "paused" ? d.next_at : null,
      updated_at: new Date().toISOString(),
      ...(st === "active" && d.status !== "active" ? { last_error: null } : {}),
      // what the AI knows of the CRM (field values, lists, templates, senders) — refreshed at every save
      ...(d.ai ? { context: w.context(), context_at: new Date().toISOString() } : {}),
    };
    const q = d.id ? supabase.from("mk_recurring").update(rowOut).eq("id", d.id).select(COLS).single() : supabase.from("mk_recurring").insert({ ...rowOut, folder: "Automatic" }).select(COLS).single();
    const { data, error } = await q;
    if (error) { setErr(/column|schema cache|check constraint/i.test(error.message) ? "Run sql/184_mk_series_forms.sql in Supabase first." : error.message); return null; }
    return { ...blank(), ...(data as any), emails: Array.isArray((data as any).emails) ? (data as any).emails : [], form: (data as any).form ?? {} } as SeriesRow;
  };
  const doSave = async () => { setBusy("save"); const r = await save(); setBusy(null); if (r) { w.toast("Saved"); onSaved(r); } };
  const switchOn = async () => {
    if (block) { setErr(block); const bad = STEPS.find((s) => iss[s.n]); if (bad) setStep(bad.n); return; }
    setBusy("on"); const r = await save("active"); setBusy(null);
    if (r) { w.toast(`On — first send ${r.next_at ? fmtSend(Date.parse(r.next_at)) : "soon"}${r.ai ? ". The AI writes it up to 3 hours before." : ""}`); onSaved(r); }
  };
  const flip = async (st: "paused" | "active" | "ended") => {
    if (st === "ended" && !window.confirm("Stop this series? No more campaigns will be written or sent.")) return;
    setBusy("state");
    const e = await setSeriesStatus(d, st);
    setBusy(null);
    if (e) { setErr(e); return; }
    const { data } = await supabase.from("mk_recurring").select(COLS).eq("id", d.id).single();
    if (data) onSaved({ ...blank(), ...(data as any), emails: (data as any).emails ?? [], form: (data as any).form ?? {} });
    w.toast(st === "paused" ? "Paused" : st === "active" ? "Resumed" : "Stopped");
  };

  const back = <button type="button" className="mf-edh-ic is-back" onClick={onBack} title="All series" aria-label="Back to all series">{I.back}</button>;
  const head = (
    <div className="em-tools msr-edh">
      {!w.lead && back}
      <span className="msr-edh-t"><b>{d.name.trim() || "New automatic series"}</b><em className={`msr-pill is-${d.status}`}>{d.status === "active" && <i className="msr-pulse" />}{STATUS_L[d.status]}</em></span>
      <span className="msr-grow" />
      {d.id && d.status === "active" && <button type="button" className="msr-btn" onClick={() => void flip("paused")} disabled={!!busy}>{I.pause}<span>Pause</span></button>}
      {d.id && d.status === "paused" && <button type="button" className="msr-btn" onClick={() => void flip("active")} disabled={!!busy}>{I.play}<span>Resume</span></button>}
      {d.id && (d.status === "active" || d.status === "paused") && <button type="button" className="msr-btn is-stop" onClick={() => void flip("ended")} disabled={!!busy} title="Stop it for good">{I.stop}<span>Stop</span></button>}
      <button type="button" className="msr-btn" onClick={() => void doSave()} disabled={!!busy || (!dirty && !!d.id)}>{busy === "save" ? "Saving…" : dirty || !d.id ? "Save" : "Saved"}</button>
      {(d.status === "draft" || d.status === "ended" || d.status === "done") && (
        <button type="button" className="msr-btn is-go" onClick={() => void switchOn()} disabled={!!busy} title={block ?? "It goes out by itself from now on"}>{I.send}<span>{busy === "on" ? "Switching on…" : "Switch it on"}</span></button>
      )}
    </div>
  );
  const mode: "day" | "week" | "month" | "dates" = d.schedule.kind === "dates" ? "dates" : (d.schedule.unit ?? "week");
  const end = d.schedule.end ?? { kind: "never" as const };
  const accLabel = (a: MailAcct) => `${a.email} · ${a.kind === "gmail" ? "Gmail" : a.kind === "ionos" ? "IONOS" : "Outlook"}`;
  const langL = LANGS.find((l) => l.value === d.lang)?.label ?? d.lang;
  const formName = d.form.mode === "one" ? w.forms.find((f) => f.id === d.form.form_id)?.name : null;

  /** one line under each step in the rail: what it is set to now */
  const summary: Record<number, string> = {
    1: d.ai ? `The AI writes it · ${langL}` : d.emails.length ? `${d.emails.length} e-mail${d.emails.length === 1 ? "" : "s"} in order` : "No e-mails yet",
    2: list ? `${list.name}${reach != null ? ` · ${fmtN(reach)}` : ""}` : d.ai ? `A new audience · ≤${fmtN(d.max_per_send)}` : "No list yet",
    3: scheduleText(d.schedule),
    4: !d.form.on ? "Off" : d.form.mode === "each" ? "A new form for each e-mail" : formName ?? "Pick a form",
    5: fromMail || "No account yet",
  };
  const cur = STEPS[step - 1];
  const prev = STEPS[step - 2];
  const next = STEPS[step];

  const choice = (on: boolean, icon: ReactNode, title: string, text: string, onClick: () => void, disabled?: boolean, tip?: string) => (
    <button type="button" role="radio" aria-checked={on} className={`msr-choice ${on ? "is-on" : ""}`} onClick={onClick} disabled={disabled} title={tip}>
      <i className="msr-choice-ic">{icon}</i>
      <span><b>{title}</b><em>{text}</em></span>
      <i className="msr-choice-ok">{on && I.check}</i>
    </button>
  );

  const panel: Record<number, ReactNode> = {
    1: (
      <>
        <div className="msr-choices" role="radiogroup">
          {choice(d.ai, I.spark, "The AI writes each one", "A fresh e-mail every time, learning from the last ones", () => set({ ai: true }))}
          {choice(!d.ai, I.mail, "My e-mails, in order", "Your templates, one per send", () => set({ ai: false, form: d.form.mode === "each" ? { ...d.form, mode: "one" } : d.form }))}
        </div>
        {d.ai ? (
          <>
            <label className="msr-f"><span>What should every send be about?</span>
              <textarea rows={5} value={d.brief ?? ""} onChange={(e) => set({ brief: e.target.value })}
                placeholder="e.g. A useful tip for CFOs of mid-sized groups about month-end close and consolidation, each time a different angle, ending with an invitation to a 30-minute demo." />
            </label>
            <div className="msr-ideachips"><em>Ideas</em>{IDEAS.map((x) => <button key={x.key} type="button" onClick={() => { const p = x.patch(); set({ brief: p.brief ?? d.brief, ...(d.name.trim() ? {} : { name: p.name ?? "" }) }); }}>{x.icon}{x.title}</button>)}</div>
            <div className="msr-row2">
              <div className="msr-f"><span>Language of the e-mails</span><Select value={d.lang} onChange={(v) => set({ lang: v || "es" })} options={LANGS} /></div>
              <button type="button" role="switch" aria-checked={d.learn} className={`msr-chk ${d.learn ? "is-on" : ""}`} onClick={() => set({ learn: !d.learn })}><i>{d.learn && I.check}</i><span><b>Learn from the last sends</b><em>More of what got opens, clicks and replies</em></span></button>
            </div>
          </>
        ) : (
          <>
            {d.emails.length > 0 && (
              <ol className="msr-mails">
                {d.emails.map((m, i) => {
                  const t = tpls.find((x) => x.id === m.template_id);
                  return (
                    <li key={`${m.template_id}-${i}`}>
                      <i className="msr-mail-n">{i + 1}</i>
                      <span><b>{t?.name ?? "A template that was deleted"}</b><em>{t?.subject || "—"}</em></span>
                      <button type="button" className="msr-ico" disabled={i === 0} onClick={() => { const xs = [...d.emails]; [xs[i - 1], xs[i]] = [xs[i], xs[i - 1]]; set({ emails: xs }); }} aria-label="Earlier">{I.up}</button>
                      <button type="button" className="msr-ico" disabled={i === d.emails.length - 1} onClick={() => { const xs = [...d.emails]; [xs[i + 1], xs[i]] = [xs[i], xs[i + 1]]; set({ emails: xs }); }} aria-label="Later">{I.down}</button>
                      <button type="button" className="msr-ico" onClick={() => set({ emails: d.emails.filter((_, k) => k !== i) })} aria-label="Remove">{I.x}</button>
                    </li>
                  );
                })}
              </ol>
            )}
            <div className="msr-row2">
              <div className="msr-f"><span>{d.emails.length ? "Add the next e-mail" : "The first e-mail"}</span>
                <Select value="" onChange={(v) => v && set({ emails: [...d.emails, { template_id: v }] })} placeholder={tpls.length ? "Pick a template…" : "No templates yet — make one in E-mail › Templates"} searchable
                  options={tpls.map((t) => ({ value: t.id, label: t.name, hint: t.subject }))} />
              </div>
              <div className="msr-f"><span>After the last one</span>
                <Select value={d.after_last} onChange={(v) => set({ after_last: (v || "repeat") as SeriesRow["after_last"] })} options={[{ value: "repeat", label: "Start again from the first" }, { value: "stop", label: "Stop the series" }]} />
              </div>
            </div>
            <p className="msr-hint">Write <code>{"{{form}}"}</code> in a template to choose where the form goes; otherwise it goes just above the footer.</p>
          </>
        )}
      </>
    ),
    2: (
      <>
        {d.ai && (
          <div className="msr-choices" role="radiogroup">
            {choice(!d.list_id, I.spark, "A new audience each time", "The AI picks who fits that e-mail from your CRM", () => set({ list_id: null }))}
            {choice(!!d.list_id, I.people, "Always this list", "Who is in the list on the day of each send", () => set({ list_id: d.list_id ?? w.lists[0]?.id ?? null }), !w.lists.length)}
          </div>
        )}
        {(!d.ai || d.list_id) && (
          <div className="msr-f"><span>List</span>
            <Select value={d.list_id ?? ""} onChange={(v) => set({ list_id: v || null })} placeholder="Pick a list…" searchable
              options={w.lists.map((l) => ({ value: l.id, label: l.name, hint: `${l.kind === "dynamic" ? "Updates itself" : "Fixed list"}${l.member_count != null ? ` · ${fmtN(l.member_count)}` : ""}` }))} />
          </div>
        )}
        {d.list_id && (
          <div className="msr-reach">
            <b>{reach == null ? "…" : fmtN(reach)}</b>
            <span><b>people with an e-mail today</b><em>Not opted out, not unsubscribed, once per address</em></span>
          </div>
        )}
        <div className="msr-knobs">
          <div className="msr-knob">
            <span><b>Give people a break</b><em>Don't write again to anyone e-mailed in the last</em></span>
            <span className="msr-num"><NumInput type="number" min={0} max={365} value={d.avoid_days} onChange={(e) => set({ avoid_days: Math.max(0, Math.min(365, Number(e.target.value) || 0)) })} />days</span>
          </div>
          <div className="msr-knob">
            <span><b>At most</b><em>People in each send</em></span>
            <span className="msr-num"><NumInput type="number" min={10} max={5000} value={d.max_per_send} onChange={(e) => set({ max_per_send: Math.max(10, Math.min(5000, Number(e.target.value) || 300)) })} />people</span>
          </div>
        </div>
      </>
    ),
    3: (
      <>
        <div className="msr-modes" role="radiogroup">
          {([["day", "Every day"], ["week", "Every week"], ["month", "Every month"], ["dates", "On chosen dates"]] as [typeof mode, string][]).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={mode === k} className={mode === k ? "is-on" : ""}
              onClick={() => (k === "dates" ? setS({ kind: "dates", dates: d.schedule.dates ?? [] }) : setS({ kind: "every", unit: k, n: d.schedule.n ?? 1 }))}>{l}</button>
          ))}
        </div>
        {mode !== "dates" ? (
          <>
            <div className="msr-sentence">
              <span>Every</span>
              <NumInput className="msr-n" type="number" min={1} max={12} value={d.schedule.n ?? 1} onChange={(e) => setS({ n: Math.max(1, Math.min(12, Number(e.target.value) || 1)) })} />
              <span>{mode === "day" ? "days" : mode === "week" ? "weeks" : "months"}, at</span>
              <input className="msr-time" type="time" value={d.schedule.time ?? "09:30"} onChange={(e) => setS({ time: e.target.value || "09:30" })} />
              <span>from</span>
              <span className="msr-date"><DatePicker value={d.schedule.start ?? madridToday()} onChange={(v: string) => setS({ start: v || madridToday() })} /></span>
            </div>
            {mode === "week" && (
              <div className="msr-days">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((x, i) => {
                  const on = (d.schedule.days ?? []).includes(i + 1);
                  return <button key={x} type="button" aria-pressed={on} className={on ? "is-on" : ""} onClick={() => setS({ days: on ? (d.schedule.days ?? []).filter((y) => y !== i + 1) : [...(d.schedule.days ?? []), i + 1].sort() })}>{x}</button>;
                })}
              </div>
            )}
            {mode === "month" && <p className="msr-hint">The same day of the month as the start date (the last day in shorter months).</p>}
            <div className="msr-sentence">
              <span>Ends</span>
              <span className="msr-sel"><Select size="sm" value={end.kind} onChange={(v) => setS({ end: { kind: (v || "never") as "never" | "count" | "until", n: end.n ?? 6, date: end.date ?? "" } })}
                options={[{ value: "never", label: "Never — until I stop it" }, { value: "count", label: "After a number of sends" }, { value: "until", label: "On a date" }]} /></span>
              {end.kind === "count" && <><NumInput className="msr-n" type="number" min={1} max={200} value={end.n ?? 6} onChange={(e) => setS({ end: { ...end, n: Math.max(1, Number(e.target.value) || 1) } })} /><span>sends</span></>}
              {end.kind === "until" && <span className="msr-date"><DatePicker value={end.date ?? ""} onChange={(v: string) => setS({ end: { ...end, date: v } })} /></span>}
            </div>
          </>
        ) : (
          <div className="msr-dates">
            <div className="msr-sentence">
              <span className="msr-date"><DatePicker value={newDate} onChange={(v: string) => setNewDate(v)} placeholder="A day" /></span>
              <span>at</span>
              <input className="msr-time" type="time" value={newTime} onChange={(e) => setNewTime(e.target.value || "09:30")} />
              <button type="button" className="msr-btn" disabled={!newDate} onClick={() => { setS({ dates: [...new Set([...(d.schedule.dates ?? []), `${newDate}T${newTime}`])].sort() }); setNewDate(""); }}>{I.plus}<span>Add the date</span></button>
            </div>
            {(d.schedule.dates ?? []).length > 0 && (
              <div className="msr-chips">{(d.schedule.dates ?? []).map((x) => <span key={x} className="msr-chip">{fmtSend(localMs(x))}<button type="button" aria-label="Remove" onClick={() => setS({ dates: (d.schedule.dates ?? []).filter((y) => y !== x) })}>{I.x}</button></span>)}</div>
            )}
          </div>
        )}
        <MiniCal sends={calSends} />
      </>
    ),
    4: (
      <>
        <button type="button" role="switch" aria-checked={!!d.form.on} className={`msr-toggle ${d.form.on ? "is-on" : ""}`} onClick={() => setF({ on: !d.form.on, mode: d.form.mode ?? (d.ai ? "each" : "one") })}>
          <i><u /></i><span><b>Put a form in each e-mail</b><em>Its first question shows as one-click answers in the e-mail; the link knows who answers and from which send</em></span>
        </button>
        {d.form.on && (
          <>
            <div className="msr-choices" role="radiogroup">
              {choice(d.form.mode === "each", I.spark, "A new form for each e-mail", "The AI writes it to fit that e-mail and publishes it", () => setF({ mode: "each" }), !d.ai, d.ai ? undefined : "Only when the AI writes the e-mails")}
              {choice(d.form.mode === "one", I.form, "Always the same form", "One of your forms — published if it isn't", () => setF({ mode: "one" }))}
            </div>
            {d.form.mode === "each" ? (
              <label className="msr-f"><span>What should the form ask? <em>optional</em></span>
                <textarea rows={3} value={d.form.brief ?? ""} onChange={(e) => setF({ brief: e.target.value })} placeholder="e.g. If they want a demo, how many companies they consolidate and which tool they use today." />
              </label>
            ) : (
              <div className="msr-f"><span>Form</span>
                <Select value={d.form.form_id ?? ""} onChange={(v) => setF({ form_id: v || null })} placeholder={live.length ? "Pick a form…" : "No forms yet — make one in Landing › Forms"} searchable
                  options={live.map((f) => ({ value: f.id, label: f.name, hint: `${f.status === "live" ? "Published" : "Draft — published when the series sends it"} · ${fmtN(f.response_count)} answers` }))} />
              </div>
            )}
            <div className="msr-row2">
              <div className="msr-f"><span>Who answers also joins the list</span>
                <Select value={d.form.list_id ?? ""} onChange={(v) => setF({ list_id: v || null })} options={[{ value: "", label: "No list" }, ...w.lists.filter((l) => l.kind === "static").map((l) => ({ value: l.id, label: l.name }))]} />
              </div>
              {d.form.mode === "each" && (
                <div className="msr-f"><span>Colour</span>
                  <div className="msr-colors">{ACCENTS.map((c) => <button key={c} type="button" className={(d.form.accent ?? ACCENTS[0]) === c ? "is-on" : ""} style={{ background: c }} onClick={() => setF({ accent: c })} aria-label={c} />)}</div>
                </div>
              )}
            </div>
          </>
        )}
      </>
    ),
    5: (
      <>
        <div className="msr-f"><span>Account</span>
          <Select value={d.sender_account ?? ""} onChange={(v) => set({ sender_account: v || null })} placeholder="Choose an account…"
            options={[...(w.outlookMail ? [{ value: "", label: w.outlookMail, hint: "Your Outlook" }] : []),
              ...w.accounts.map((a) => ({ value: a.id, label: accLabel(a), disabled: a.status === "error", hint: a.status === "error" ? "Sign in again in Integrations" : undefined }))]} />
        </div>
        <div className="msr-row2">
          <label className="msr-f"><span>Another address of that mailbox <em>optional</em></span><input value={d.from_address ?? ""} onChange={(e) => set({ from_address: e.target.value })} placeholder="e.g. marketing@…" /></label>
          <label className="msr-f"><span>Replies go to <em>optional</em></span><input value={d.reply_to ?? ""} onChange={(e) => set({ reply_to: e.target.value })} placeholder="The sender" /></label>
        </div>
      </>
    ),
  };

  const accent = d.form.accent ?? ACCENTS[0];
  const nextTpl = !d.ai && d.emails.length ? tpls.find((t) => t.id === d.emails[sentSoFar % d.emails.length]?.template_id) : null;

  return (
    <div className="mkx-page msr-ed">
      {w.bar && createPortal(head, w.bar)}
      {w.lead && createPortal(back, w.lead)}
      <div className="msr-ed-in">
        {/* the steps */}
        <aside className="msr-rail">
          <label className="msr-title">
            <span>Name</span>
            <input value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Monthly tips for CFOs" />
          </label>
          <nav className="msr-steps">
            {STEPS.map((s) => (
              <button key={s.n} type="button" className={`msr-step ${step === s.n ? "is-on" : ""} ${iss[s.n] ? "is-todo" : "is-done"}`} onClick={() => setStep(s.n)}>
                <i>{iss[s.n] || step === s.n ? s.n : I.check}</i>
                <span><b>{s.title}</b><em>{summary[s.n]}</em></span>
              </button>
            ))}
          </nav>
          <div className={`msr-ready ${block ? "" : "is-ok"}`}>
            {block ? I.warn : I.check}
            <span>
              <b>{block ? "Before it can go out" : d.status === "active" ? "On — it sends by itself" : d.status === "paused" ? "Paused" : "Ready to switch on"}</b>
              <em>{block ?? (upcoming[0] ? `First send ${fmtSend(upcoming[0])}` : "")}</em>
            </span>
          </div>
        </aside>

        {/* the step being edited */}
        <main className="msr-stage">
          {err && <p className="msr-alert">{I.warn}{err}</p>}
          {d.last_error && d.status !== "draft" && <p className="msr-alert is-soft">{I.warn}Last time: {d.last_error}</p>}
          <section key={step} className="msr-panel">
            <header>
              <i>{step}</i>
              <span><b>{cur.title}</b><em>{cur.hint}</em></span>
              <em className="msr-of">{step} of 5</em>
            </header>
            <div className="msr-panel-b">{panel[step]}</div>
            <footer>
              {prev ? <button type="button" className="msr-btn is-ghost" onClick={() => setStep(prev.n)}>{I.back}<span>{prev.title}</span></button> : <span />}
              <span className="msr-grow" />
              {next ? <button type="button" className="msr-go" onClick={() => setStep(next.n)}><span>Next: {next.title}</span>{I.arrow}</button>
                : (d.status === "draft" || d.status === "ended" || d.status === "done")
                  ? <button type="button" className="msr-go" onClick={() => void switchOn()} disabled={!!busy}>{I.send}<span>{busy === "on" ? "Switching on…" : "Switch it on"}</span></button>
                  : <button type="button" className="msr-go" onClick={() => void doSave()} disabled={!!busy || !dirty}>{busy === "save" ? "Saving…" : dirty ? "Save changes" : "Saved"}</button>}
            </footer>
          </section>
        </main>

        {/* what people get */}
        <aside className="msr-prev">
          <div className="msr-mail" style={{ ["--acc" as string]: accent } as CSSProperties}>
            <div className="msr-mail-bar"><b>What people get</b><em>{upcoming[0] ? fmtSend(upcoming[0]) : "—"}</em></div>
            <div className="msr-mail-from">
              <i>{(fromMail || "?").slice(0, 1).toUpperCase()}</i>
              <span><b>{fromMail || "Your mailbox"}</b><em>to {list ? list.name : d.ai ? "the people the AI picks" : "your list"}</em></span>
            </div>
            <div className="msr-mail-subj">
              {d.ai ? <>{I.spark}<span>The AI writes the subject and the e-mail before each send</span></> : nextTpl ? <b>{nextTpl.subject || nextTpl.name}</b> : <span>Add your first e-mail</span>}
            </div>
            <div className="msr-mail-body">
              <p>Hi {"{first name}"},</p>
              <u style={{ width: "94%" }} /><u style={{ width: "88%" }} /><u style={{ width: "72%" }} />
              {d.ai && d.brief?.trim() && <q>{d.brief.trim().slice(0, 140)}{d.brief.trim().length > 140 ? "…" : ""}</q>}
              <u style={{ width: "90%" }} /><u style={{ width: "56%" }} />
            </div>
            {d.form.on ? (
              <button type="button" className="msr-mail-form" onClick={() => setStep(4)} title="Edit the form">
                <b>{d.form.mode === "one" ? formName ?? "Your form" : "A quick question"}</b>
                <em>{d.form.mode === "one" ? "The same form in every e-mail" : "Written by the AI for each e-mail"}</em>
                <span className="msr-mail-opts"><i>Yes, tell me more</i><i>Not now</i></span>
                <span className="msr-mail-cta">Answer in 30 seconds →</span>
              </button>
            ) : (
              <button type="button" className="msr-mail-add" onClick={() => { setF({ on: true, mode: d.form.mode ?? (d.ai ? "each" : "one") }); setStep(4); }}>{I.plus}<span>Add a form to every e-mail</span></button>
            )}
            <div className="msr-mail-foot"><u style={{ width: "46%" }} /><u style={{ width: "30%" }} /></div>
          </div>

          <section className="msr-card is-next">
            <header>{I.clock}<b>Next sends</b><em>{scheduleText(d.schedule)}</em></header>
            {upcoming.length ? <div className="msr-tiles">{upcoming.slice(0, 5).map((ms, i) => <DateTile key={ms} ms={ms} muted={i > 0} />)}</div>
              : <p className="msr-hint">Pick at least one date in the future.</p>}
            <p className="msr-hint">{d.ai ? "The AI writes each one up to 3 hours before; it shows in Campaigns as Scheduled." : "Each send becomes a campaign at its time."} The server sends it — nothing needs to stay open.</p>
          </section>

          <section className="msr-card">
            <header>{I.mail}<b>Sends so far</b><em>{sends.length}</em></header>
            {sends.length ? (
              <ul className="msr-sends">
                {sends.slice(0, 10).map((c) => {
                  const g = w.agg.get(c.id); const f = c.form_id ? w.forms.find((x) => x.id === c.form_id) : null;
                  return (
                    <li key={c.id}><button type="button" onClick={() => w.openCampaign(c.id)}>
                      <span><b>{c.subject || c.name}</b><em>{c.status === "scheduled" && c.scheduled_at ? `Goes out ${fmtSend(Date.parse(c.scheduled_at))}` : c.started_at ? fmtSend(Date.parse(c.started_at)) : c.status}</em></span>
                      <span className="msr-stats">{g?.sent ? <><b>{fmtN(g.sent)}</b><i>sent</i><b>{pct(g.opened, g.sent)}</b><i>opened</i></> : <i>{c.status === "scheduled" ? "Scheduled" : "—"}</i>}{f && <span className="msr-tag">{I.form}{fmtN(f.response_count)}</span>}</span>
                    </button></li>
                  );
                })}
              </ul>
            ) : <p className="msr-hint">Each send shows here once it's made, with its opens and its form's answers.</p>}
          </section>
        </aside>
      </div>
    </div>
  );
}
