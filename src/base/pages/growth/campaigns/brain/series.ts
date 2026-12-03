/* =====================================================================
   BASE · Marketing › Clickwise › automatic series — when the next send is (Madrid time).
   The SAME maths runs on the server (supabase/functions/marketing-hub + ai-gateway: recNext) —
   keep the copies equal. SQL 183 describes the schedule's shape.
   ===================================================================== */

export interface SeriesEnd { kind: "never" | "count" | "until"; n?: number; date?: string }
export interface SeriesSchedule {
  kind: "every" | "dates";
  n?: number; unit?: "day" | "week" | "month"; days?: number[]; time?: string; start?: string;
  dates?: string[];
  end?: SeriesEnd;
}

/** minutes Madrid is ahead of UTC at this instant */
const tzOff = (ms: number) => {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms));
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  return (Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - ms) / 60000;
};
/** a Madrid wall-clock time → epoch ms (day / month may overflow: Date.UTC rolls them over) */
export const madridMs = (y: number, mo: number, d: number, h: number, mi: number) => {
  const wall = Date.UTC(y, mo, d, h, mi);
  let ms = wall - tzOff(wall) * 60000;
  ms = wall - tzOff(ms) * 60000;
  return ms;
};
const isoDow = (y: number, mo: number, d: number) => ((new Date(Date.UTC(y, mo, d)).getUTCDay() + 6) % 7) + 1;
const hm = (t?: string) => { const [h, m] = String(t || "09:00").split(":").map(Number); return [Number.isFinite(h) ? h : 9, Number.isFinite(m) ? m : 0]; };
const ymd = (s?: string) => { const [y, m, d] = String(s || "").split("-").map(Number); return y && m && d ? [y, m - 1, d] : null; };
/** "2026-12-10T09:30" (Madrid) → ms */
export const localMs = (s: string) => { const [d, t] = String(s).split("T"); const a = ymd(d); if (!a) return NaN; const [h, m] = hm(t); return madridMs(a[0], a[1], a[2], h, m); };

/** The first send strictly after `afterMs`, or null when the series is over. `sent` = sends made so far. */
export function recNext(s: SeriesSchedule, afterMs: number, sent = 0): number | null {
  const end = s.end ?? { kind: "never" };
  if (end.kind === "count" && sent >= Math.max(1, Number(end.n) || 1)) return null;
  const u = end.kind === "until" ? ymd(end.date) : null;
  const until = u ? madridMs(u[0], u[1], u[2], 23, 59) : Infinity;
  let cand: number | null = null;
  if (s.kind === "dates") {
    const xs = (s.dates ?? []).map(localMs).filter((x) => Number.isFinite(x) && x > afterMs).sort((a, b) => a - b);
    cand = xs[0] ?? null;
  } else {
    const st = ymd(s.start);
    if (!st) return null;
    const [y, mo, d] = st;
    const [h, mi] = hm(s.time);
    const n = Math.max(1, Math.round(Number(s.n) || 1));
    if (s.unit === "day") {
      for (let k = 0; k < 4000 && cand == null; k++) { const ms = madridMs(y, mo, d + k * n, h, mi); if (ms > afterMs) cand = ms; }
    } else if (s.unit === "month") {
      for (let k = 0; k < 1200 && cand == null; k += n) {
        const last = new Date(Date.UTC(y, mo + k + 1, 0)).getUTCDate();
        const ms = madridMs(y, mo + k, Math.min(d, last), h, mi);
        if (ms > afterMs) cand = ms;
      }
    } else {
      const days = [...new Set((s.days ?? []).filter((x) => x >= 1 && x <= 7))].sort((a, b) => a - b);
      const ds = days.length ? days : [isoDow(y, mo, d)];
      const monday = d - (isoDow(y, mo, d) - 1);
      for (let w = 0; w < 600 * n && cand == null; w += n) {
        for (const dd of ds) {
          const day = monday + w * 7 + (dd - 1);
          if (day < d) continue;                       // before the start date
          const ms = madridMs(y, mo, day, h, mi);
          if (ms > afterMs) { cand = ms; break; }
        }
      }
    }
  }
  if (cand == null || cand > until) return null;
  return cand;
}

/** The next `k` sends from now (for the preview) */
export function recUpcoming(s: SeriesSchedule, k = 5, fromMs = Date.now(), sent = 0): number[] {
  const out: number[] = [];
  let at = fromMs;
  for (let i = 0; i < k; i++) { const x = recNext(s, at, sent + i); if (x == null) break; out.push(x); at = x; }
  return out;
}
