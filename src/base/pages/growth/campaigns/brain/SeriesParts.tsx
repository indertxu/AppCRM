/* =====================================================================
   BASE · Marketing › E-mail › Clickwise › "An automatic series" (SQL 183)
   The set-up (how often, from which account, limits), the next sends, and the list of the
   company's series (pause / resume / stop). The server does the rest: ai-gateway rec_prepare
   writes each send ≤ 3 h before it, marketing-hub rec_due sends it.
   ===================================================================== */
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../../../../components/api/supabase";
import { localMs, recNext, recUpcoming, type SeriesSchedule } from "./series";

export interface SeriesCfg { schedule: SeriesSchedule; sender: string; avoid: number; max: number }
export interface SeriesRow {
  id: string; name: string; status: string; ai: boolean; brief: string | null; schedule: SeriesSchedule; next_at: string | null; sent_count: number;
  last_at: string | null; last_error: string | null; sender_account: string | null; from_address: string | null; avoid_days: number; max_per_send: number; created_at: string;
}
interface Acc { id: string; provider: string; email: string; display_name: string | null; status: string | null }

const madridToday = () => {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}`;
};
export const seriesDefaults = (): SeriesCfg => ({ schedule: { kind: "every", n: 1, unit: "week", days: [2], time: "09:30", start: madridToday(), end: { kind: "never" } }, sender: "", avoid: 30, max: 300 });

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAYS_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const loc = () => { try { return localStorage.getItem("next.lang") === "es" ? "es-ES" : "en-GB"; } catch { return "en-GB"; } };
export const fmtSend = (ms: number) => new Intl.DateTimeFormat(loc(), { timeZone: "Europe/Madrid", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
export const fmtSendLong = (ms: number) => new Intl.DateTimeFormat(loc(), { timeZone: "Europe/Madrid", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));

/** "Every week on Tuesday at 09:30" — in pieces, so each translates on its own */
export function scheduleText(s: SeriesSchedule): string {
  if (s.kind === "dates") return `${(s.dates ?? []).length} chosen dates`;
  const n = Math.max(1, Number(s.n) || 1), u = s.unit ?? "week";
  const every = n === 1 ? (u === "day" ? "Every day" : u === "week" ? "Every week" : "Every month") : `Every ${n} ${u === "day" ? "days" : u === "week" ? "weeks" : "months"}`;
  // day names in the app's language (Jan 4 2027 is a Monday)
  const dn = (d: number) => new Intl.DateTimeFormat(loc(), { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2027, 0, 3 + d))).replace(/\.$/, "");
  const on = u === "week" ? ` · ${(s.days?.length ? s.days : [2]).map(dn).join(", ")}` : u === "month" ? ` · day ${Number(String(s.start ?? "").slice(8, 10)) || 1}` : "";
  return `${every}${on} · ${s.time ?? "09:30"}`;
}

/* ─────────── the set-up card ─────────── */
export function SeriesSetup({ cfg, onChange }: { cfg: SeriesCfg; onChange: (c: SeriesCfg) => void }) {
  const [accs, setAccs] = useState<Acc[]>([]);
  useEffect(() => {
    void Promise.resolve(supabase.from("connected_accounts").select("id, provider, email, display_name, status").in("provider", ["google", "microsoft", "smtp"]))
      .then(({ data }: any) => setAccs(((data ?? []) as Acc[]).filter((a) => a.email)))
      .catch(() => {});
  }, []);
  const s = cfg.schedule;
  const set = (p: Partial<SeriesSchedule>) => onChange({ ...cfg, schedule: { ...s, ...p } });
  const upcoming = useMemo(() => recUpcoming(s, 4), [s]);
  const [newDate, setNewDate] = useState("");
  const mode: "day" | "week" | "month" | "dates" = s.kind === "dates" ? "dates" : (s.unit ?? "week");
  const end = s.end ?? { kind: "never" };
  return (
    <section className="cks-card cks-ser">
      <header className="cks-ser-h"><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4" /></svg></i><span className="cks-h-t"><b>When it goes out</b><em>Madrid time · every send has its own e-mail and audience</em></span></header>

      <div className="cks-ser-b">
        <div className="cks-ser-modes" role="radiogroup">
          {([["day", "Every day"], ["week", "Every week"], ["month", "Every month"], ["dates", "On chosen dates"]] as [typeof mode, string][]).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={mode === k} className={mode === k ? "is-on" : ""}
              onClick={() => (k === "dates" ? set({ kind: "dates", dates: s.dates ?? [] }) : set({ kind: "every", unit: k, n: s.n ?? 1 }))}>{l}</button>
          ))}
        </div>

        {mode !== "dates" ? (
          <>
            <div className="cks-ser-row">
              <label>Every</label>
              <input type="number" min={1} max={12} value={s.n ?? 1} onChange={(e) => set({ n: Math.max(1, Math.min(12, Number(e.target.value) || 1)) })} />
              <span>{mode === "day" ? "days" : mode === "week" ? "weeks" : "months"}</span>
              <label className="cks-ser-at">at</label>
              <input type="time" value={s.time ?? "09:30"} onChange={(e) => set({ time: e.target.value || "09:30" })} />
            </div>
            {mode === "week" && (
              <div className="cks-ser-days">
                {DAYS.map((d, i) => { const on = (s.days ?? []).includes(i + 1); return <button key={d} type="button" className={on ? "is-on" : ""} aria-pressed={on} title={DAYS_LONG[i]} onClick={() => set({ days: on ? (s.days ?? []).filter((x) => x !== i + 1) : [...(s.days ?? []), i + 1].sort() })}>{d}</button>; })}
              </div>
            )}
            <div className="cks-ser-row"><label>{mode === "month" ? "Starting on (the same day each month)" : "Starting on"}</label><input type="date" value={s.start ?? madridToday()} min={madridToday()} onChange={(e) => set({ start: e.target.value || madridToday() })} /></div>
          </>
        ) : (
          <div className="cks-ser-dates">
            {(s.dates ?? []).map((d) => <span key={d}>{fmtSend(localMs(d))}<button type="button" aria-label="Remove" onClick={() => set({ dates: (s.dates ?? []).filter((x) => x !== d) })}>×</button></span>)}
            <div className="cks-ser-row"><input type="datetime-local" value={newDate} onChange={(e) => setNewDate(e.target.value)} /><button type="button" className="cks-btn is-ghost" disabled={!newDate} onClick={() => { set({ dates: [...new Set([...(s.dates ?? []), newDate.slice(0, 16)])].sort() }); setNewDate(""); }}>Add date</button></div>
          </div>
        )}

        {mode !== "dates" && (
          <div className="cks-ser-row cks-ser-end">
            <label>Ends</label>
            <select value={end.kind} onChange={(e) => set({ end: { kind: e.target.value as "never" | "count" | "until", n: end.n ?? 6, date: end.date ?? "" } })}>
              <option value="never">Never — until I stop it</option>
              <option value="count">After a number of sends</option>
              <option value="until">On a date</option>
            </select>
            {end.kind === "count" && <input type="number" min={1} max={200} value={end.n ?? 6} onChange={(e) => set({ end: { ...end, n: Math.max(1, Number(e.target.value) || 1) } })} />}
            {end.kind === "until" && <input type="date" value={end.date ?? ""} min={madridToday()} onChange={(e) => set({ end: { ...end, date: e.target.value } })} />}
          </div>
        )}

        <div className="cks-ser-row"><label>Send from</label>
          <select value={cfg.sender} onChange={(e) => onChange({ ...cfg, sender: e.target.value })}>
            <option value="">My Outlook (connected in Calendar)</option>
            {accs.map((a) => <option key={a.id} value={a.id}>{a.display_name ? `${a.display_name} · ${a.email}` : a.email}{a.provider === "smtp" ? " (IONOS)" : a.provider === "google" ? " (Gmail)" : " (Outlook)"}</option>)}
          </select>
        </div>
        <div className="cks-ser-row cks-ser-lim">
          <label>Don't write again to people e-mailed in the last</label>
          <input type="number" min={0} max={365} value={cfg.avoid} onChange={(e) => onChange({ ...cfg, avoid: Math.max(0, Math.min(365, Number(e.target.value) || 0)) })} /><span>days</span>
        </div>
        <div className="cks-ser-row cks-ser-lim">
          <label>At most</label>
          <input type="number" min={10} max={2000} value={cfg.max} onChange={(e) => onChange({ ...cfg, max: Math.max(10, Math.min(2000, Number(e.target.value) || 300)) })} /><span>people per send</span>
        </div>
      </div>

      <footer className="cks-ser-next">
        <small>Next sends</small>
        {upcoming.length ? <div>{upcoming.map((ms, i) => <span key={ms} style={{ ["--i" as any]: i }}>{fmtSend(ms)}</span>)}</div> : <em>Pick at least one date in the future.</em>}
      </footer>
    </section>
  );
}

/** Saves an AI series (active) and, from the sample the person just saw, its first send. */
export async function activateSeries(o: {
  name: string; brief: string; lang: string; learn: boolean; cfg: SeriesCfg; context: any;
  first: { subject: string; preheader: string | null; html: string; tplName: string; list: { name: string; description: string; entity: string; definition: any; count: number | null } } | null;
}): Promise<{ id: string; firstAt: number } | { error: string }> {
  const firstAt = recNext(o.cfg.schedule, Date.now() + 10 * 60_000, 0);
  if (firstAt == null) return { error: "Pick at least one date in the future." };
  const { data: me } = await supabase.auth.getUser();
  const { data: s, error } = await supabase.from("mk_recurring").insert({
    name: o.name.slice(0, 120), status: "active", ai: true, brief: o.brief.slice(0, 1200), learn: o.learn, lang: o.lang,
    schedule: o.cfg.schedule, next_at: new Date(firstAt).toISOString(), sender_account: o.cfg.sender || null,
    avoid_days: o.cfg.avoid, max_per_send: o.cfg.max, context: o.context, context_at: new Date().toISOString(), folder: "Clickwise", emails: [],
  }).select("id").single();
  if (error) return { error: error.message };
  // the first send = the sample shown (the next ones are written by the server, ≤ 3 h before each)
  if (o.first) {
    try {
      const day = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(firstAt));
      const { data: t, error: te } = await supabase.from("mk_templates").insert({ name: `${o.name} · ${day}`, subject: o.first.subject, preheader: o.first.preheader, body_html: o.first.html }).select("id, name").single();
      if (te) throw te;
      const { data: l, error: le } = await supabase.from("marketing_lists").insert({ name: `${o.first.list.name} · ${day}`, description: o.first.list.description.slice(0, 240), entity: o.first.list.entity, kind: "dynamic", definition: o.first.list.definition, member_count: o.first.list.count ?? 0, folder: "Clickwise" }).select("id").single();
      if (le) throw le;
      const { error: ce } = await supabase.from("marketing_campaigns").insert({
        status: "scheduled", scheduled_at: new Date(firstAt).toISOString(), server_send: true, recurring_id: s.id, created_by: me?.user?.id ?? null,
        name: `${o.name} · ${day}`, list_id: l.id, subject: o.first.subject, preheader: o.first.preheader, body_html: o.first.html,
        template_id: t.id, template_name: t.name, sender_account: o.cfg.sender || null, track_opens: true, track_clicks: true, tags: ["clickwise", "auto"], ai_brief: o.brief.slice(0, 2000),
      });
      if (ce) throw ce;
    } catch { /* the server writes it instead, ≤ 3 h before */ }
  }
  return { id: s.id, firstAt };
}

/* ─────────── the company's series ─────────── */
export function useSeries(tick = 0) {
  const [rows, setRows] = useState<SeriesRow[] | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let off = false;
    void Promise.resolve(supabase.from("mk_recurring").select("*").eq("ai", true).order("created_at", { ascending: false }).limit(50))
      .then(({ data }: any) => { if (!off) setRows((data ?? []) as SeriesRow[]); }).catch(() => { if (!off) setRows([]); });
    return () => { off = true; };
  }, [tick, n]);
  return { rows, reload: () => setN((v) => v + 1) };
}

export function SeriesList({ rows, onChanged, onOpen }: { rows: SeriesRow[]; onChanged: () => void; onOpen: (r: SeriesRow) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const live = rows.filter((r) => r.status !== "ended");
  const act = async (r: SeriesRow, status: "active" | "paused" | "ended") => {
    setBusy(r.id);
    const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
    if (status === "ended") { patch.next_at = null; patch.ended_at = new Date().toISOString(); }
    if (status === "active") {
      // resumed: from the next date still ahead
      const nx = recNext(r.schedule, Date.now() + 10 * 60_000, r.sent_count);
      patch.next_at = nx == null ? null : new Date(nx).toISOString();
      if (nx == null) { patch.status = "ended"; patch.ended_at = new Date().toISOString(); }
    }
    await supabase.from("mk_recurring").update(patch).eq("id", r.id);
    // resumed: a send prepared for a date that passed while paused doesn't go out late
    if (status === "active") await supabase.from("marketing_campaigns").update({ status: "cancelled" }).eq("recurring_id", r.id).eq("status", "scheduled").lt("scheduled_at", new Date().toISOString());
    // a stopped series takes its prepared (not yet started) send with it
    if (status === "ended") await supabase.from("marketing_campaigns").update({ status: "cancelled" }).eq("recurring_id", r.id).eq("status", "scheduled");
    setBusy(null); onChanged();
  };
  if (!rows.length) return null;
  return (
    <section className="cks-card cks-series">
      <header className="cks-series-h"><b>Your automatic series</b><em>{live.length === 1 ? "1 running or paused" : `${live.length} running or paused`} · the server sends them, nothing needs to stay open</em></header>
      <ul>
        {rows.map((r, i) => (
          <li key={r.id} className={`is-${r.status}`} style={{ ["--i" as any]: i }}>
            <i className="cks-series-dot" />
            <button type="button" className="cks-series-t" onClick={() => onOpen(r)}>
              <b>{r.name}</b>
              <small>{scheduleText(r.schedule)}</small>
            </button>
            <span className="cks-series-m"><small>Next</small><b>{r.status === "active" && r.next_at ? fmtSend(Date.parse(r.next_at)) : r.status === "paused" ? "Paused" : "Finished"}</b></span>
            <span className="cks-series-m"><small>Sent</small><b>{r.sent_count}</b></span>
            {r.last_error ? <span className="cks-series-err" title={r.last_error}>!</span> : <span />}
            <span className="cks-series-a">
              {r.status === "active" && <button type="button" className="cks-btn is-ghost is-tiny" disabled={busy === r.id} onClick={() => act(r, "paused")}>Pause</button>}
              {r.status === "paused" && <button type="button" className="cks-btn is-ghost is-tiny" disabled={busy === r.id} onClick={() => act(r, "active")}>Resume</button>}
              {r.status !== "ended" && <button type="button" className="cks-btn is-ghost is-tiny is-stop" disabled={busy === r.id} onClick={() => { if (window.confirm("Stop this series? No more campaigns will be written or sent.")) void act(r, "ended"); }}>Stop</button>}
            </span>
            {r.last_error && <p className="cks-series-why">{r.last_error}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
