/* =====================================================================
   Settings › Your account › Booking page (Base, 2026-12-08, SQL 195).
   Your public page where anyone books time with you (/b/<slug>), from your own CRM calendar: on/off, the link, the
   lengths, the windows people may book in, buffer, notice, how far ahead, how you meet, the mailbox the answer goes
   from. Requests arrive here (and as a notification and a ticket): accept → a meeting in your calendar and an e-mail
   to the person; decline → an e-mail too.
   ===================================================================== */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "../../../components/api/supabase";
import { myConnections, type MailAcct } from "../../../components/api/marketingHub";
import Select from "../../framework/Select";
import "./BookingCard.css";

type Win = { d: number; f: number; t: number };
/** what people fill in on the page (SQL 206): each field required / optional / off — name and e-mail always */
type Ask = "required" | "optional" | "off";
type Fields = { phone: Ask; company: Ask; job: Ask; note: Ask };
const FIELDS0: Fields = { phone: "optional", company: "optional", job: "off", note: "optional" };
const ASKS: [Ask, string][] = [["required", "Required"], ["optional", "Optional"], ["off", "Don't ask"]];
const FIELD_ROWS: [keyof Fields, string][] = [["company", "Company"], ["job", "Job title"], ["phone", "Phone"], ["note", "What they want to talk about"]];
interface BPage {
  id: string; slug: string; is_on: boolean; title: string; intro: string | null; durations: number[]; windows: Win[]; buffer_min: number; notice_hours: number;
  horizon_days: number; tz: string; meeting_kind: string; location: string | null; sender_account: string | null; lang: string;
  /** missing until sql/206 is in */ fields?: Fields;
}
interface Booking { id: string; status: string; local_date: string; start_min: number; end_min: number; start_at: string; name: string; email: string; company: string | null; phone: string | null; job?: string | null; note: string | null; created_at: string }

const P = (d: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  cal: P(<><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>),
  copy: P(<><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" /></>),
  open: P(<><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" /></>),
  check: P(<path d="M5 12.5l4.5 4.5L19 7.5" />), x: P(<path d="M18 6 6 18M6 6l12 12" />), plus: P(<path d="M12 5v14M5 12h14" />),
  down: P(<path d="m6 9 6 6 6-6" />),
};
const DAYS = [[1, "Mo"], [2, "Tu"], [3, "We"], [4, "Th"], [5, "Fr"], [6, "Sa"], [7, "Su"]] as const;
const LENGTHS = [15, 20, 30, 45, 60, 90];
const KINDS = [["teams", "Microsoft Teams"], ["meet", "Google Meet"], ["zoom", "Zoom"], ["phone", "Phone"], ["in_person", "In person"]] as const;
const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const TIMES = Array.from({ length: 48 }, (_, i) => ({ value: String(i * 30), label: hm(i * 30) })).concat([{ value: "1440", label: "24:00" }]);
const myTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Madrid"; } catch { return "Europe/Madrid"; } };
const slugOf = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const dayText = (iso: string) => new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
export const bookingUrl = (slug: string) => `${window.location.origin}/b/${slug}`;

export default function BookingCard({ me }: { me: { id: string; first_name?: string | null; last_name?: string | null } }) {
  const [page, setPage] = useState<BPage | null | undefined>(undefined);
  const [d, setD] = useState<BPage | null>(null);
  const [missing, setMissing] = useState(false);
  const [open, setOpen] = useState(false);
  const [reqs, setReqs] = useState<Booking[]>([]);
  const [soon, setSoon] = useState<Booking[]>([]);
  const [mail, setMail] = useState<MailAcct[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    const { data, error } = await supabase.from("mk_booking_pages").select("*").eq("user_id", me.id).maybeSingle();
    if (error) { setMissing(/relation|does not exist|schema cache|Could not find/i.test(error.message)); setPage(null); return; }
    const p = (data as BPage | null) ?? null;
    setPage(p); setD(p);
    if (p) {
      const { data: bs } = await supabase.from("mk_bookings").select("id, status, local_date, start_min, end_min, start_at, name, email, company, phone, note, created_at")
        .eq("user_id", me.id).in("status", ["pending", "accepted"]).gte("end_at", new Date().toISOString()).order("start_at").limit(60);
      const xs = (bs ?? []) as Booking[];
      setReqs(xs.filter((b) => b.status === "pending")); setSoon(xs.filter((b) => b.status === "accepted").slice(0, 5));
    }
  };
  useEffect(() => { void load(); void myConnections().then((c) => setMail(c.mail)).catch(() => {}); }, [me.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** the first time: a page with sensible defaults, its link from your name */
  const create = async () => {
    setBusy("create"); setMsg(null);
    const base = slugOf([me.first_name, me.last_name].filter(Boolean).join(" ")) || "meet";
    let made: BPage | null = null;
    for (let i = 0; i < 4 && !made; i++) {
      const slug = i === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 5)}`;
      const { data, error } = await supabase.from("mk_booking_pages").insert({ slug: slug.length < 3 ? `${slug}-meet` : slug, tz: myTz(), title: "Book a meeting", is_on: false }).select("*").single();
      if (!error) made = data as BPage;
      else if (!/duplicate|unique/i.test(error.message)) { setMsg({ ok: false, text: error.message }); break; }
    }
    setBusy(null);
    if (made) { setPage(made); setD(made); setOpen(true); }
  };
  const dirty = useMemo(() => JSON.stringify(d) !== JSON.stringify(page), [d, page]);
  const set = (p: Partial<BPage>) => setD((x) => (x ? { ...x, ...p } : x));
  const save = async (extra?: Partial<BPage>): Promise<boolean> => {
    if (!d) return false;
    const x = { ...d, ...(extra ?? {}) };
    const slug = slugOf(x.slug);
    if (slug.length < 3) { setMsg({ ok: false, text: "The link needs at least 3 letters or numbers." }); return false; }
    if (!x.durations.length) { setMsg({ ok: false, text: "Choose at least one length." }); return false; }
    if (!x.windows.length) { setMsg({ ok: false, text: "Open at least one window people can book in." }); return false; }
    setBusy("save"); setMsg(null);
    const { data, error } = await supabase.from("mk_booking_pages").update({
      slug, is_on: x.is_on, title: x.title.trim() || "Book a meeting", intro: x.intro?.trim() || null, durations: [...x.durations].sort((a, b) => a - b),
      windows: x.windows, buffer_min: x.buffer_min, notice_hours: x.notice_hours, horizon_days: x.horizon_days, tz: x.tz || myTz(), meeting_kind: x.meeting_kind,
      location: x.location?.trim() || null, sender_account: x.sender_account, lang: x.lang, updated_at: new Date().toISOString(),
      ...(page && page.fields !== undefined ? { fields: { ...FIELDS0, ...(x.fields ?? {}) } } : {}),
    }).eq("id", x.id).select("*").single();
    setBusy(null);
    if (error) { setMsg({ ok: false, text: /duplicate|unique/i.test(error.message) ? "That link is taken — try another." : error.message }); return false; }
    setPage(data as BPage); setD(data as BPage); return true;
  };
  const flip = async () => { if (!d) return; const ok = await save({ is_on: !d.is_on }); if (ok) setMsg({ ok: true, text: !d.is_on ? "Published — anyone with the link can book" : "Switched off — the link shows it's closed" }); };
  const copy = async () => { if (!page) return; try { await navigator.clipboard.writeText(bookingUrl(page.slug)); setCopied(true); window.setTimeout(() => setCopied(false), 1600); } catch { /* no clipboard */ } };
  const decide = async (b: Booking, accept: boolean) => {
    setBusy(b.id); setMsg(null);
    const { data, error }: any = await supabase.rpc("mk_booking_decide", { p_id: b.id, p_accept: accept, p_note: null });
    if (error || !data?.ok) { setBusy(null); setMsg({ ok: false, text: data?.error || error?.message || "It couldn't be saved." }); return; }
    const r: any = await supabase.functions.invoke("marketing-hub", { body: { action: "booking_mail", id: b.id } }).catch((e: unknown) => ({ error: e }));
    setBusy(null);
    const mailed = !r?.error && r?.data?.ok;
    setMsg({ ok: true, text: `${accept ? "Accepted — it's in your calendar" : "Declined"}${mailed ? ` · ${b.name} got an e-mail` : " · the e-mail couldn't go (check your mailbox in Integrations)"}` });
    await load();
  };
  /* windows: per weekday, one or more ranges */
  const winsOf = (day: number) => (d?.windows ?? []).filter((w) => w.d === day);
  const setWins = (day: number, ws: Win[]) => set({ windows: [...(d?.windows ?? []).filter((w) => w.d !== day), ...ws].sort((a, b) => a.d - b.d || a.f - b.f) });

  if (page === undefined) return null;
  if (missing) return <section className="ya-card bkc"><div className="ya-card-h"><span className="ya-ico is-pine">{I.cal}</span><div><b>Booking page</b><small>Needs sql/195_base_booking_pages.sql in Supabase.</small></div></div></section>;
  if (!page || !d) return (
    <section className="ya-card bkc">
      <div className="ya-card-h">
        <span className="ya-ico is-pine">{I.cal}</span>
        <div><b>Booking page</b><small>A public page where anyone books a meeting or a demo with you — only your free times show.</small></div>
        <button type="button" className="ya-btn is-go" onClick={() => void create()} disabled={busy === "create"}>{busy === "create" ? "Making it…" : "Set it up"}</button>
      </div>
      {msg && <p className={msg.ok ? "ya-ok" : "ya-err"}>{msg.text}</p>}
    </section>
  );
  const url = bookingUrl(page.slug);
  return (
    <section className="ya-card bkc">
      <div className="ya-card-h">
        <span className="ya-ico is-pine">{I.cal}</span>
        <div><b>Booking page</b><small>{page.is_on ? "Published — people book your free times" : "Off — the link says it's closed"}</small></div>
        <button type="button" role="switch" aria-checked={page.is_on} className={`bkc-sw ${page.is_on ? "is-on" : ""}`} onClick={() => void flip()} disabled={busy === "save"} title={page.is_on ? "Switch it off" : "Publish it"}><u /></button>
      </div>

      <div className="bkc-link">
        <span className="bkc-url" title={url}>{url.replace(/^https?:\/\//, "")}</span>
        <button type="button" className="bkc-ib" onClick={() => void copy()} title="Copy the link" aria-label="Copy the link">{copied ? I.check : I.copy}</button>
        <a className="bkc-ib" href={url} target="_blank" rel="noreferrer" title="Open it" aria-label="Open it">{I.open}</a>
      </div>

      {reqs.length > 0 && (
        <div className="bkc-reqs">
          <span className="bkc-sub">{`Waiting for your answer · ${reqs.length}`}</span>
          {reqs.map((b) => (
            <div key={b.id} className="bkc-req">
              <i className="bkc-date"><b>{Number(b.local_date.slice(8))}</b><em>{dayText(b.local_date).split(" ")[0].replace(/[.,]/g, "")}</em></i>
              <span className="bkc-who"><b>{b.name}{b.company ? ` · ${b.company}` : ""}</b><em>{[`${dayText(b.local_date)} · ${hm(b.start_min)}–${hm(b.end_min)}`, b.email, b.phone].filter(Boolean).join(" · ")}</em>{b.note && <small title={b.note}>{b.note}</small>}</span>
              <button type="button" className="ya-btn is-ghost" onClick={() => void decide(b, false)} disabled={busy === b.id}>Decline</button>
              <button type="button" className="ya-btn is-go" onClick={() => void decide(b, true)} disabled={busy === b.id}>{busy === b.id ? "…" : "Accept"}</button>
            </div>
          ))}
        </div>
      )}
      {soon.length > 0 && (
        <div className="bkc-soon">
          <span className="bkc-sub">Coming up</span>
          {soon.map((b) => <span key={b.id} className="bkc-chip">{`${dayText(b.local_date)} ${hm(b.start_min)} · ${b.name}`}</span>)}
        </div>
      )}

      <button type="button" className={`bkc-fold ${open ? "is-open" : ""}`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span>{`${d.durations.map((x) => `${x} min`).join(" / ")} · ${KINDS.find((k) => k[0] === d.meeting_kind)?.[1] ?? "Microsoft Teams"} · ${[...new Set(d.windows.map((w) => w.d))].length} days a week`}</span>{I.down}
      </button>
      {open && (
        <div className="bkc-set">
          <div className="bkc-row2">
            <label className="bkc-f"><span>Title</span><input value={d.title} onChange={(e) => set({ title: e.target.value })} maxLength={80} /></label>
            <label className="bkc-f"><span>Link</span><span className="bkc-slug"><em>/b/</em><input value={d.slug} onChange={(e) => set({ slug: e.target.value.toLowerCase() })} maxLength={60} /></span></label>
          </div>
          <label className="bkc-f"><span>A few words <em>optional</em></span><textarea rows={2} value={d.intro ?? ""} onChange={(e) => set({ intro: e.target.value })} maxLength={500} placeholder="e.g. 30 minutes to see how Konsolidator closes your group in days." /></label>
          <div className="bkc-f"><span>Length</span>
            <div className="bkc-chips">{LENGTHS.map((n) => { const on = d.durations.includes(n); return <button key={n} type="button" className={on ? "is-on" : ""} aria-pressed={on} onClick={() => set({ durations: on ? d.durations.filter((x) => x !== n) : [...d.durations, n] })}>{`${n} min`}</button>; })}</div>
          </div>
          <div className="bkc-f"><span>When people can book <em>{`your time · ${d.tz.replace(/_/g, " ")}`}</em></span>
            <div className="bkc-week">
              {DAYS.map(([n, l]) => {
                const ws = winsOf(n);
                return (
                  <div key={n} className={`bkc-day ${ws.length ? "is-on" : ""}`}>
                    <button type="button" className="bkc-dn" aria-pressed={!!ws.length} onClick={() => setWins(n, ws.length ? [] : [{ d: n, f: 540, t: 1080 }])}>{l}</button>
                    <div className="bkc-ws">
                      {ws.length ? ws.map((w, k) => (
                        <span key={k} className="bkc-w">
                          <Select size="sm" value={String(w.f)} onChange={(v) => setWins(n, ws.map((x, j) => (j === k ? { ...x, f: Math.min(Number(v), x.t - 15) } : x)))} options={TIMES.slice(0, -1)} />
                          <em>–</em>
                          <Select size="sm" value={String(w.t)} onChange={(v) => setWins(n, ws.map((x, j) => (j === k ? { ...x, t: Math.max(Number(v), x.f + 15) } : x)))} options={TIMES.slice(1)} />
                          <button type="button" className="bkc-ib is-sm" onClick={() => setWins(n, ws.filter((_, j) => j !== k))} aria-label="Remove this window">{I.x}</button>
                        </span>
                      )) : <em className="bkc-off">Not bookable</em>}
                      {ws.length > 0 && ws.length < 4 && <button type="button" className="bkc-ib is-sm" onClick={() => { const last = ws[ws.length - 1]; setWins(n, [...ws, { d: n, f: Math.min(last.t + 60, 1380), t: Math.min(last.t + 180, 1440) }]); }} aria-label="Add a window" title="Add a window">{I.plus}</button>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="bkc-row3">
            <label className="bkc-f"><span>Gap between meetings</span><Select value={String(d.buffer_min)} onChange={(v) => set({ buffer_min: Number(v) })} options={[0, 5, 10, 15, 30].map((n) => ({ value: String(n), label: n ? `${n} min` : "None" }))} /></label>
            <label className="bkc-f"><span>At least … before</span><Select value={String(d.notice_hours)} onChange={(v) => set({ notice_hours: Number(v) })} options={[0, 2, 4, 12, 24, 48, 72].map((n) => ({ value: String(n), label: n ? (n >= 24 ? `${n / 24} day${n > 24 ? "s" : ""}` : `${n} h`) : "No notice" }))} /></label>
            <label className="bkc-f"><span>Up to … ahead</span><Select value={String(d.horizon_days)} onChange={(v) => set({ horizon_days: Number(v) })} options={[7, 14, 30, 60, 90].map((n) => ({ value: String(n), label: `${n} days` }))} /></label>
          </div>
          <div className="bkc-row2">
            <label className="bkc-f"><span>How you meet</span><Select value={d.meeting_kind} onChange={(v) => set({ meeting_kind: v })} options={KINDS.map(([k, l]) => ({ value: k, label: l }))} /></label>
            <label className="bkc-f"><span>{d.meeting_kind === "in_person" ? "Address" : d.meeting_kind === "phone" ? "Phone (or we call them)" : "Meeting link"} <em>optional</em></span><input value={d.location ?? ""} onChange={(e) => set({ location: e.target.value })} maxLength={300} placeholder={d.meeting_kind === "in_person" ? "Street, city" : d.meeting_kind === "phone" ? "" : "https://…"} /></label>
          </div>
          <div className="bkc-f"><span>What people fill in <em>before they can book</em></span>
            {page.fields === undefined ? <p className="bkc-ask-off">Needs sql/206_base_booking_fields.sql in Supabase.</p> : (
              <div className="bkc-ask">
                {([["name", "Name"], ["email", "E-mail"]] as const).map(([k, l]) => (
                  <div key={k} className="bkc-ar is-fixed"><b>{l}</b><span className="bkc-al">Always — the answer goes by e-mail</span></div>
                ))}
                {FIELD_ROWS.map(([k, l]) => {
                  const v = d.fields?.[k] ?? FIELDS0[k];
                  return (
                    <div key={k} className={`bkc-ar is-${v}`}>
                      <b>{l}</b>
                      <span className="bkc-seg" role="group" aria-label={l}>
                        {ASKS.map(([a, al]) => <button key={a} type="button" className={v === a ? "is-on" : ""} aria-pressed={v === a} onClick={() => set({ fields: { ...FIELDS0, ...(d.fields ?? {}), [k]: a } })}>{al}</button>)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="bkc-row2">
            <label className="bkc-f"><span>The answer goes from</span><Select value={d.sender_account ?? ""} onChange={(v) => set({ sender_account: v || null })} placeholder="Your Outlook"
              options={[{ value: "", label: "Your Outlook (if connected)" }, ...mail.map((a) => ({ value: a.id, label: a.email, hint: a.kind === "gmail" ? "Gmail" : a.kind === "ionos" ? "IONOS" : "Outlook" }))]} /></label>
            <label className="bkc-f"><span>Language of the e-mails</span><Select value={d.lang} onChange={(v) => set({ lang: v })} options={[{ value: "es", label: "Español" }, { value: "en", label: "English" }, { value: "pt", label: "Português" }]} /></label>
          </div>
          <div className="ya-actions">
            {msg && <span className={msg.ok ? "ya-ok" : "ya-err"}>{msg.text}</span>}
            <button type="button" className="ya-btn is-ghost" onClick={() => { setD(page); setOpen(false); }} disabled={!dirty}>Cancel</button>
            <button type="button" className="ya-btn is-go" onClick={() => void save().then((ok) => ok && setMsg({ ok: true, text: "Saved" }))} disabled={!dirty || busy === "save"}>{busy === "save" ? "Saving…" : "Save"}</button>
          </div>
        </div>
      )}
      {!open && msg && <p className={`bkc-msg ${msg.ok ? "ya-ok" : "ya-err"}`}>{msg.text}</p>}
    </section>
  );
}
