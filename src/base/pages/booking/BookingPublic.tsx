/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * /b/<slug> — someone's booking page, open to anyone (no sign-in) — Base, 2026-12-08, SQL 195.
 *
 * Like Google's appointment schedules: the person's free times inside the windows they opened (their CRM calendar
 * — meetings, work, Outlook / Gmail events — and other bookings only show as taken, never what they are), a length,
 * a few details, and the request goes to them (mk_booking_request: a pending booking, the contact, a ticket and a
 * notification). They accept or decline it; the answer reaches the person by e-mail.
 * Times are the owner's; the visitor's own time is shown too when their time zone is another.
 * 2026-12-11 (SQL 206): redesigned — three panes (who / day and time / your details), relief and lime, responsive; the
 * details pane asks what the page owner chose (phone, company, job title, note: required / optional / off; name and
 * e-mail always), and the request goes only once a time is picked and the required ones are in.
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "../../../components/api/supabase";
import "./BookingPublic.css";

type Win = { d: number; f: number; t: number };
type Busy = { d: string; s: number; e: number };
interface Page {
  title: string; intro: string | null; durations: number[]; windows: Win[]; buffer: number; notice: number; horizon: number; tz: string; kind: string; lang: string;
  name: string; job: string | null; avatar: string | null; company: string | null; today: string; now_min: number; busy: Busy[]; fields: Fields;
}
type Ask = "required" | "optional" | "off";
type Fields = { phone: Ask; company: Ask; job: Ask; note: Ask };
const FIELDS0: Fields = { phone: "optional", company: "optional", job: "off", note: "optional" };
const askOf = (v: unknown, d: Ask): Ask => (v === "required" || v === "optional" || v === "off" ? v : d);
type Load = { k: "loading" } | { k: "missing" } | { k: "closed"; title: string } | { k: "page"; p: Page };

const P = (d: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  clock: P(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
  video: P(<><rect x="3" y="6.5" width="12.5" height="11" rx="2.5" /><path d="m15.5 10.5 5-3v9l-5-3" /></>),
  phone: P(<path d="M6.5 3.5h3l1.5 4-2 1.3a11 11 0 0 0 6.2 6.2l1.3-2 4 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z" />),
  pin: P(<><path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.3" /></>),
  globe: P(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" /></>),
  left: P(<path d="m15 6-6 6 6 6" />), right: P(<path d="m9 6 6 6-6 6" />), back: P(<path d="M19 12H5M11 6l-6 6 6 6" />),
  user: P(<><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></>),
  mail: P(<><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></>),
  org: P(<><rect x="4" y="3.5" width="11" height="17" rx="1.5" /><path d="M15 9.5h4.5v11H15M7.5 7.5h4M7.5 11h4M7.5 14.5h4" /></>),
  badge: P(<><rect x="3.5" y="6" width="17" height="13" rx="2.5" /><path d="M9 6V4.5h6V6M8 12.5h8M8 15.5h5" /></>),
  note: P(<><path d="M5 4.5h14v11l-4 4H5z" /><path d="M15 19.5v-4h4M8.5 9h7M8.5 12h5" /></>),
  arrow: P(<path d="M5 12h14M13 6l6 6-6 6" />),
  check: P(<path d="M5 12.5l4.5 4.5L19 7.5" />), cal: P(<><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>),
};
const KIND: Record<string, [string, ReactNode]> = { teams: ["Video call", I.video], meet: ["Video call", I.video], zoom: ["Video call", I.video], phone: ["Phone call", I.phone], in_person: ["In person", I.pin] };

/* dates as "YYYY-MM-DD" in the owner's calendar (no time zone in them) */
const addDays = (iso: string, n: number) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const isoDow = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1; };
const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
/** minutes a time zone is ahead of UTC at an instant */
const tzOff = (tz: string, at: number) => {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - Math.floor(at / 60000) * 60000) / 60000;
};
/** the owner's wall time → the instant */
const instant = (tz: string, iso: string, min: number) => { const [y, m, d] = iso.split("-").map(Number); const wall = Date.UTC(y, m - 1, d, 0, min); let t = wall - tzOff(tz, wall) * 60000; t = wall - tzOff(tz, t) * 60000; return t; };
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const myTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ""; } };

/** the free starts of a day: inside a window, after the notice, clear of anything busy (with the buffer) */
function slotsOf(p: Page, iso: string, dur: number): number[] {
  const k = Math.round((Date.parse(iso) - Date.parse(p.today)) / 864e5);
  if (k < 0 || k > p.horizon) return [];
  const dow = isoDow(iso), step = dur <= 15 ? 15 : 30, busy = p.busy.filter((b) => b.d === iso);
  const out: number[] = [];
  for (const w of p.windows.filter((x) => x.d === dow)) {
    for (let t = Math.ceil(w.f / step) * step; t + dur <= w.t; t += step) {
      if (k * 1440 + t < p.now_min + p.notice * 60) continue;
      if (busy.some((b) => b.s < t + dur + p.buffer && b.e > t - p.buffer)) continue;
      out.push(t);
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

export default function BookingPublicPage() {
  const { slug = "" } = useParams();
  const [load, setLoad] = useState<Load>({ k: "loading" });
  const [dur, setDur] = useState(30);
  const [month, setMonth] = useState<string>("");       // "YYYY-MM-01"
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const [f, setF] = useState({ name: "", email: "", company: "", phone: "", job: "", note: "" });
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const params = useMemo(() => new URLSearchParams(window.location.search), []);

  const read = async () => {
    const { data, error }: any = await supabase.rpc("mk_booking_public", { p_slug: slug });
    if (error || !data) { setLoad({ k: "missing" }); return; }
    if (data.closed) { setLoad({ k: "closed", title: data.title }); return; }
    const fx = data.fields ?? {};
    const p = {
      ...data, windows: data.windows ?? [], busy: data.busy ?? [], durations: (data.durations ?? [30]).slice().sort((a: number, b: number) => a - b),
      fields: { phone: askOf(fx.phone, FIELDS0.phone), company: askOf(fx.company, FIELDS0.company), job: askOf(fx.job, FIELDS0.job), note: askOf(fx.note, FIELDS0.note) },
    } as Page;
    setLoad({ k: "page", p });
    return p;
  };
  useEffect(() => {
    document.title = "Book a meeting";
    void read().then((p) => {
      if (!p) return;
      document.title = `${p.title}${p.name ? ` · ${p.name}` : ""}`;
      setDur((d) => (p.durations.includes(d) ? d : p.durations[0]));
      setMonth(`${p.today.slice(0, 8)}01`);
      const e = params.get("e"); const n = params.get("n");
      if (e || n) setF((x) => ({ ...x, email: e?.replace(/ /g, "+") ?? x.email, name: n ?? x.name }));
    });
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const p = load.k === "page" ? load.p : null;
  const visitorTz = myTz();
  const otherTz = !!p && !!visitorTz && visitorTz !== p.tz && tzOff(visitorTz, Date.now()) !== tzOff(p.tz, Date.now());
  const yours = (iso: string, min: number) => p ? new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", timeZone: visitorTz }).format(new Date(instant(p.tz, iso, min))) : "";
  const free = useMemo(() => {
    const m = new Map<string, number[]>();
    if (!p) return m;
    for (let k = 0; k <= p.horizon; k++) { const iso = addDays(p.today, k); const s = slotsOf(p, iso, dur); if (s.length) m.set(iso, s); }
    return m;
  }, [p, dur]);
  useEffect(() => { if (p && !day) { const first = [...free.keys()][0]; if (first) { setDay(first); setMonth(`${first.slice(0, 8)}01`); } } }, [free]); // eslint-disable-line react-hooks/exhaustive-deps
  // a length with no time that day: the picked time goes
  useEffect(() => { if (day && slot != null && !(free.get(day) ?? []).includes(slot)) setSlot(null); }, [free]); // eslint-disable-line react-hooks/exhaustive-deps

  /** what is still missing before the request can go (in the order of the form) */
  const missingOf = (pg: Page): string[] => {
    const m: string[] = [];
    if (!f.name.trim()) m.push("name");
    if (!EMAIL_RE.test(f.email.trim())) m.push("email");
    (["company", "job", "phone", "note"] as const).forEach((k) => { if (pg.fields[k] === "required" && !f[k].trim()) m.push(k); });
    return m;
  };
  const send = async () => {
    if (!p || !day || slot == null) return;
    setTouched(true);
    const miss = missingOf(p);
    if (miss.length) { setFail(miss.includes("email") && f.email.trim() ? "That e-mail address doesn't look right." : "Fill in the fields marked as required."); return; }
    setBusy(true); setFail(null);
    const meta: Record<string, string> = {};
    ["utm_source", "utm_medium", "utm_campaign"].forEach((k) => { const v = params.get(k); if (v) meta[k] = v; });
    if (visitorTz) meta.visitor_tz = visitorTz;
    // the e-mail it came from (the click tracker adds ?mks=<send>): the demo is traced to that e-mail (SQL 207)
    { const mks = params.get("mks"); if (mks && /^[0-9a-f-]{36}$/i.test(mks)) meta.send = mks; }
    if (p.fields.job !== "off" && f.job.trim()) meta.job = f.job.trim();
    const on = (k: keyof Fields, v: string) => (p.fields[k] !== "off" && v.trim() ? v.trim() : null);
    const { data, error }: any = await supabase.rpc("mk_booking_request", {
      p_slug: slug, p_date: day, p_start: slot, p_minutes: dur, p_name: f.name.trim(), p_email: f.email.trim(),
      p_company: on("company", f.company), p_phone: on("phone", f.phone), p_note: on("note", f.note), p_meta: meta,
    });
    setBusy(false);
    if (error || !data?.ok) {
      setFail(data?.error || "We couldn't send it — please try again in a moment.");
      if (data?.error && /took|available/i.test(data.error)) { setSlot(null); await read(); }
      return;
    }
    setDone(true);
  };

  /** a time: picked (again: unpicked); on narrow screens the details pane comes into view */
  const pickTime = (t: number) => {
    const next = slot === t ? null : t;
    setSlot(next); setFail(null);
    if (next != null && window.matchMedia?.("(max-width: 1240px)").matches) window.setTimeout(() => document.querySelector(".bk-det")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };
  if (load.k === "loading") return <div className="bk-page">{BG}<div className="bk-msg"><span className="bk-spin" /></div></div>;
  if (load.k === "missing") return <div className="bk-page">{BG}<Msg title="This booking page isn't available" text="The link may be wrong, or the page was switched off." /></div>;
  if (load.k === "closed") return <div className="bk-page">{BG}<Msg title={load.title} text="This booking page isn't taking bookings right now." /></div>;
  const pg = load.p;
  const [kindL, kindI] = KIND[pg.kind] ?? KIND.teams;
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  const dayName = (iso: string) => cap(new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`)));
  const dayShort = (iso: string) => cap(new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`)));

  // the month grid (Monday first)
  const first = month || `${pg.today.slice(0, 8)}01`;
  const lead = isoDow(first) - 1;
  const [yy, mm] = first.split("-").map(Number);
  const nDays = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: nDays }, (_, i) => addDays(first, i))];
  const lastDay = addDays(pg.today, pg.horizon);
  const canNext = `${addDays(first, 32).slice(0, 8)}01` <= `${lastDay.slice(0, 8)}01`;
  const monthName = cap(new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${first}T12:00:00Z`)));
  const daySlots = day ? free.get(day) ?? [] : [];
  const most = Math.max(1, ...[...free.values()].map((x) => x.length));
  const miss = missingOf(pg);
  const ready = slot != null && !miss.length;
  const stepNow = slot != null ? 3 : day ? 2 : 1;
  const bad = (k: string) => touched && miss.includes(k);

  /* one field of the details pane: how the page asks for it (always / required / optional / off) */
  const fld = (k: "name" | "email" | "company" | "job" | "phone", label: string, ico: ReactNode, ask: Ask, extra: { type?: string; auto?: string; max: number; ph?: string; wide?: boolean }) => ask === "off" ? null : (
    <label className={`bk-f ${bad(k) ? "is-bad" : ""} ${extra.wide ? "is-wide" : ""}`}>
      <span className="bk-fl">{label}{ask === "required" ? (miss.includes(k) ? <u>Required</u> : <u className="is-ok">{I.check}</u>) : <em>optional</em>}</span>
      <span className="bk-fi">
        <i>{ico}</i>
        <input type={extra.type ?? "text"} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} autoComplete={extra.auto} maxLength={extra.max} placeholder={extra.ph}
          required={ask === "required"} aria-invalid={bad(k) || undefined} />
      </span>
    </label>
  );

  return (
    <div className="bk-page">{BG}
      <div className={`bk-shell ${done ? "is-done" : ""}`}>
        <aside className="bk-side">
          <div className="bk-who">
            {pg.avatar ? <img className="bk-av" src={pg.avatar} alt="" /> : <i className="bk-av">{(pg.name || pg.company || "?").slice(0, 1).toUpperCase()}</i>}
            <span><b translate="no">{pg.name}</b><em translate="no">{[pg.job, pg.company].filter(Boolean).join(" · ")}</em></span>
          </div>
          <h1 translate="no">{pg.title}</h1>
          {pg.intro && <p className="bk-intro" translate="no">{pg.intro}</p>}
          <ul className="bk-facts">
            <li><i>{I.clock}</i><span>{pg.durations.length > 1 ? pg.durations.map((x) => `${x} min`).join(" / ") : `${pg.durations[0]} min`}</span></li>
            <li><i>{kindI}</i><span>{kindL}</span></li>
            <li><i>{I.globe}</i><span>{`Times in ${pg.tz.replace(/_/g, " ")}`}</span></li>
          </ul>
          {!done && (
            <ol className="bk-steps" aria-label="Steps">
              {(["Pick a day", "Pick a time", "Your details"] as const).map((l, i) => (
                <li key={l} className={i + 1 < stepNow ? "is-done" : i + 1 === stepNow ? "is-now" : ""}><i>{i + 1 < stepNow ? I.check : i + 1}</i><span>{l}</span></li>
              ))}
            </ol>
          )}
        </aside>

        {done ? (
          <main className="bk-ok">
            <i className="bk-ok-ico">{I.check}</i>
            <h2>Your request is on its way</h2>
            <p>{`${pg.name || "They"} will confirm it by e-mail to ${f.email}.`}</p>
            <div className="bk-ticket">
              <i>{I.cal}</i>
              <span><b translate="no">{day ? dayName(day) : ""}</b><em>{slot != null ? `${hm(slot)} – ${hm(slot + dur)} · ${dur} min · ${kindL}` : ""}</em></span>
            </div>
          </main>
        ) : (
          <>
            <main className="bk-main">
              <header className="bk-mh">
                <h2>Pick a day and a time</h2>
                {pg.durations.length > 1 && (
                  <div className="bk-seg" role="group" aria-label="Length">{pg.durations.map((x) => <button key={x} type="button" className={dur === x ? "is-on" : ""} onClick={() => setDur(x)}>{`${x} min`}</button>)}</div>
                )}
              </header>
              <div className="bk-grid">
                <section className="bk-cal">
                  <div className="bk-cal-h">
                    <button type="button" onClick={() => setMonth(`${addDays(first, -1).slice(0, 8)}01`)} disabled={first <= `${pg.today.slice(0, 8)}01`} aria-label="Previous month">{I.left}</button>
                    <b translate="no">{monthName}</b>
                    <button type="button" onClick={() => setMonth(`${addDays(first, 32).slice(0, 8)}01`)} disabled={!canNext} aria-label="Next month">{I.right}</button>
                  </div>
                  <div className="bk-dows">{["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((x) => <span key={x}>{x}</span>)}</div>
                  <div className="bk-days" key={first}>
                    {cells.map((iso, i) => {
                      if (!iso) return <span key={`x${i}`} />;
                      const n = free.get(iso)?.length ?? 0;
                      return (
                        <button key={iso} type="button" disabled={!n} className={`${n ? "is-free" : ""} ${day === iso ? "is-on" : ""} ${iso === pg.today ? "is-today" : ""}`}
                          onClick={() => { setDay(iso); if (day !== iso) setSlot(null); }} aria-pressed={day === iso} title={n ? (n === 1 ? "1 time free" : `${n} times free`) : undefined}>
                          <b>{Number(iso.slice(8))}</b>
                          {n > 0 && <s style={{ width: `${Math.max(18, Math.round((60 * n) / most))}%` }} />}
                        </button>
                      );
                    })}
                  </div>
                  {!free.size && <p className="bk-none">No free times in the coming weeks — try again later.</p>}
                </section>
                <section className="bk-slots">
                  <div className="bk-day">{day ? <b translate="no">{dayName(day)}</b> : <b>Pick a day</b>}{day && <em>{daySlots.length === 1 ? "1 time free" : `${daySlots.length} times free`}</em>}</div>
                  <div className="bk-times" key={`${day}|${dur}`}>
                    {daySlots.map((t, k) => (
                      <button key={t} type="button" className={slot === t ? "is-on" : ""} style={{ ["--k" as string]: Math.min(k, 12) } as CSSProperties} aria-pressed={slot === t}
                        onClick={() => pickTime(t)}>
                        <span><b>{hm(t)}</b>{otherTz && day && <em>{`${yours(day, t)} your time`}</em>}</span>
                        <i>{slot === t ? I.check : I.arrow}</i>
                      </button>
                    ))}
                    {day && !daySlots.length && <p className="bk-none">Nothing free that day.</p>}
                  </div>
                </section>
              </div>
            </main>

            <aside className={`bk-det ${slot != null ? "is-ready" : ""}`}>
              <form className="bk-form" noValidate onSubmit={(e) => { e.preventDefault(); void send(); }}>
                <header className="bk-dh"><small>Step 3</small><h2>Your details</h2></header>
                <div className={`bk-sel ${slot != null ? "is-on" : ""}`}>
                  <i>{I.cal}</i>
                  {day && slot != null
                    ? <span><b translate="no">{dayShort(day)}</b><em>{`${hm(slot)} – ${hm(slot + dur)} · ${dur} min${otherTz ? ` · ${yours(day, slot)} your time` : ""}`}</em></span>
                    : <span><b>No time picked yet</b><em>Pick a day and a time on the left</em></span>}
                </div>
                <div className="bk-fs">
                  {fld("name", "Name", I.user, "required", { auto: "name", max: 120, ph: "Your name and surname", wide: true })}
                  {fld("email", "E-mail", I.mail, "required", { type: "email", auto: "email", max: 200, ph: "you@company.com", wide: true })}
                  {fld("company", "Company", I.org, pg.fields.company, { auto: "organization", max: 160 })}
                  {fld("job", "Job title", I.badge, pg.fields.job, { auto: "organization-title", max: 120 })}
                  {fld("phone", "Phone", I.phone, pg.fields.phone, { type: "tel", auto: "tel", max: 60, ph: "+34 …" })}
                  {pg.fields.note !== "off" && (
                    <label className={`bk-f is-wide ${bad("note") ? "is-bad" : ""}`}>
                      <span className="bk-fl">What would you like to talk about?{pg.fields.note === "required" ? (miss.includes("note") ? <u>Required</u> : <u className="is-ok">{I.check}</u>) : <em>optional</em>}</span>
                      <span className="bk-fi is-area"><i>{I.note}</i><textarea rows={3} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={2000} required={pg.fields.note === "required"} /></span>
                    </label>
                  )}
                </div>
                {fail && <div className="bk-fail" role="alert">{fail}</div>}
                <button type="submit" className="bk-go" disabled={busy || !ready} title={miss.length ? "Fill in the fields marked as required" : undefined}>
                  <span>{busy ? "Sending…" : slot == null ? "Pick a time first" : miss.length ? (miss.length === 1 ? "1 required field left" : `${miss.length} required fields left`) : "Request this time"}</span><i>{ready ? I.check : I.arrow}</i>
                </button>
                <p className="bk-small">{`${pg.name || "They"} confirms it by e-mail. Your details go only to ${pg.company || "them"}.`}</p>
              </form>
            </aside>
          </>
        )}
      </div>
    </div>
  );
}

/** the moving background: soft lights drifting behind the glass */
const BG = <div className="bk-bg" aria-hidden="true"><i /><i /><i /><i /></div>;

function Msg({ title, text }: { title: string; text: string }) {
  return <div className="bk-msg"><div className="bk-msgc"><i>{I.cal}</i><h1 translate="no">{title}</h1><p>{text}</p></div></div>;
}
