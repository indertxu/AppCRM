/* =====================================================================
   JourneyRoad — a journey drawn as a road (2026-11-27). Used by Customer success › an e-mail's report
   (Journey) and Marketing › Workflows (Journey).

   Stops left to right on a winding road that narrows with the people who go on; a chip between
   two stops gives the share that went on; at each stop stand the ones who stopped there (avatars,
   "+N", a coloured ring for a task). A journey can fork at its last stop into lanes (a workflow's
   "wait and check": replied / opened / didn't open), each lane with its own stops.

   The road draws itself segment after segment, each stop pops in as the road reaches it, the dashes
   then keep flowing towards the goal and a light runs the road once. Focus (a searched person):
   the road lights up to where they got and the rest dims.
   ===================================================================== */
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import "./JourneyRoad.css";

export interface JrPerson { id: string; name: string; title?: string; ring?: "done" | "accepted" | "waiting" | "late" | null; hit?: boolean }
export interface JrStop {
  key: string; label: string; icon: ReactNode;
  /** colour of the pin and of the road into it */
  tone: "start" | "got" | "opened" | "clicked" | "replied" | "mail" | "wait" | "task" | "end" | "none" | "lane-replied" | "lane-opened" | "lane-none";
  reached: number; sub?: string; goal?: boolean;
  /** a small tag over its name (a lane's first stop: "Replied · 17") */
  tag?: string;
  park?: { label: string; people: JrPerson[]; tone?: string; selected?: boolean };
  hit?: boolean; off?: boolean;
}
export interface JrLane { key: string; label: string; tone: "lane-replied" | "lane-opened" | "lane-none"; reached: number; stops: JrStop[] }

export default function JourneyRoad({ stops, lanes, after = [], total, focusTo = null, onStop, onPark, onPerson, maxAvatars = 7 }: {
  stops: JrStop[]; lanes?: JrLane[]; total: number;
  /** stops after the lanes join again (a workflow's steps after its "wait and check") */
  after?: JrStop[];
  /** a focus: light the main road up to this stop (index) — lanes stay lit only when focusLane says so */
  focusTo?: number | null;
  onStop?: (s: JrStop) => void; onPark?: (s: JrStop) => void; onPerson?: (id: string) => void; maxAvatars?: number;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const [sz, setSz] = useState({ w: 900, h: 520 });
  /** the stop under the mouse ("m:2", "l:0:1", "a:0"): the road up to it lights up, the rest steps back */
  const [hov, setHov] = useState<string | null>(null);
  useEffect(() => {
    const el = box.current; if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { const b = el.getBoundingClientRect(); setSz({ w: Math.max(420, Math.round(b.width)), h: Math.max(340, Math.round(b.height)) }); });
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const N = Math.max(1, total);
  const lz = (lanes ?? []).filter((l) => l.stops.length || l.reached);
  const fork = lz.length > 0;
  const W = sz.w, H = sz.h;
  const padX = Math.min(160, Math.max(126, W * 0.13));
  const K = stops.length;
  const laneMax = fork ? Math.max(1, ...lz.map((l) => l.stops.length)) : 0;
  const A = fork ? after.length : 0;
  const cols = K - 1 + laneMax + A + (A ? 0.35 : 0);
  const colW = cols > 0 ? (W - 2 * padX) / cols : 0;
  const mid = H * 0.5, amp = fork ? Math.min(44, H * 0.08) : Math.min(84, H * 0.15);
  // the main road
  const pts = stops.map((_, k) => ({ x: padX + k * colW, y: mid + amp * (k % 2 ? -1 : 1) * (k === 0 || (!fork && k === K - 1) ? 0.35 : 1), up: !fork && k % 2 === 1 }));
  if (fork && pts.length) pts[K - 1].y = mid;
  const bez = (a: { x: number; y: number }, b: { x: number; y: number }) => { const dx = (b.x - a.x) * 0.5; return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`; };
  const wOf = (n: number) => 8 + 36 * Math.min(1, n / N);
  type Seg = { key: string; d: string; w: number; tone: string; pct: number; mx: number; my: number; i: number; off: boolean; noPct?: boolean };
  const segs: Seg[] = [];
  pts.slice(0, -1).forEach((p, k) => {
    const q = pts[k + 1];
    segs.push({ key: `m${k}`, d: bez(p, q), w: wOf(stops[k + 1].reached), tone: stops[k + 1].tone, pct: Math.round((100 * stops[k + 1].reached) / Math.max(1, stops[k].reached)),
      mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2, i: k, off: focusTo != null && k >= focusTo });
  });
  // the lanes: they leave the last stop and run on at their own height
  // the lanes sit a little high: their names and figures hang below them
  const laneY = (li: number) => (lz.length === 1 ? mid : H * (0.15 + (0.6 * li) / Math.max(1, lz.length - 1)));
  const lanePts = lz.map((l, li) => l.stops.map((_, j) => ({ x: padX + (K - 1 + j + 1) * colW, y: laneY(li) })));
  // after the lanes: the road joins again and goes on
  const afterPts = (fork ? after : []).map((_, j) => ({ x: padX + (K - 1 + laneMax + 1.35 + j) * colW, y: mid + amp * (j % 2 ? -1 : 1) * (j === 0 ? 0 : 1), up: j % 2 === 1 }));
  lz.forEach((l, li) => {
    const from = pts[K - 1];
    const first = lanePts[li][0] ?? { x: Math.min(W - padX, from.x + colW), y: laneY(li) };
    segs.push({ key: `l${li}-0`, d: bez(from, first), w: wOf(l.reached), tone: l.tone, pct: Math.round((100 * l.reached) / Math.max(1, stops[K - 1]?.reached ?? 1)), mx: (from.x + first.x) / 2, my: (from.y + first.y) / 2, i: K - 1, off: focusTo != null && focusTo < K, noPct: true });
    lanePts[li].slice(0, -1).forEach((p, j) => {
      const q = lanePts[li][j + 1];
      segs.push({ key: `l${li}-${j + 1}`, d: bez(p, q), w: wOf(l.stops[j + 1].reached), tone: l.tone, pct: Math.round((100 * l.stops[j + 1].reached) / Math.max(1, l.stops[j].reached)), mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2, i: K + j, off: focusTo != null });
    });
    if (afterPts.length) {
      const last = lanePts[li][lanePts[li].length - 1] ?? { x: from.x + colW, y: laneY(li) };
      segs.push({ key: `l${li}-join`, d: bez(last, afterPts[0]), w: wOf(Math.min(l.reached, after[0].reached)), tone: after[0].tone, pct: 0, mx: 0, my: 0, i: K - 1 + laneMax, off: focusTo != null, noPct: true });
    }
  });
  afterPts.slice(0, -1).forEach((p, j) => {
    const q = afterPts[j + 1];
    segs.push({ key: `a${j}`, d: bez(p, q), w: wOf(after[j + 1].reached), tone: after[j + 1].tone, pct: Math.round((100 * after[j + 1].reached) / Math.max(1, after[j].reached)), mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2, i: K + laneMax + j, off: focusTo != null });
  });
  const hp = hov ? hov.split(":").map((x, i) => (i ? Number(x) : x)) as [string, number, number?] : null;
  const segOn = (key: string) => {
    if (!hp) return false;
    const [t, a1, a2] = hp; const m = key.match(/^m(\d+)$/), l = key.match(/^l(\d+)-(\d+|join)$/), af = key.match(/^a(\d+)$/);
    if (t === "m") return !!m && Number(m[1]) < a1;
    if (t === "l") return !!m || (!!l && Number(l[1]) === a1 && l[2] !== "join" && Number(l[2]) <= (a2 ?? 0));
    return !!m || !!l || (!!af && Number(af[1]) < a1);
  };
  const stopOn = (id: string) => {
    if (!hp) return false;
    const [t, a1, a2] = hp; const [u, b1, b2] = id.split(":"); const n1 = Number(b1), n2 = Number(b2);
    if (t === "m") return u === "m" && n1 <= a1;
    if (t === "l") return u === "m" || (u === "l" && n1 === a1 && n2 <= (a2 ?? 0));
    return u !== "a" || n1 <= a1;
  };
  const total2 = Math.max(1, ...segs.map((s) => s.i + 1));
  const STEP = Math.min(0.42, 1.9 / total2); // seconds per segment, so the whole road draws in ≈ 2 s
  const whole = [pts.map((p, k) => (k ? bez(pts[k - 1], p).replace(/^M[^C]+/, "") : `M${p.x},${p.y}`)).join(" ")].join("");

  const stopEl = (st: JrStop, p: { x: number; y: number; up?: boolean }, at: number, compact: boolean, key: string, id: string) => {
    const n = st.park?.people.length ?? 0;
    const on = stopOn(id);
    const shown = st.park ? [...st.park.people].sort((a, b) => Number(!!b.hit) - Number(!!a.hit)).slice(0, compact ? 4 : maxAvatars) : [];
    const more = st.park ? st.park.people.length - shown.length : 0;
    return (
      <div key={key} className={`jr-stop is-${st.tone} ${p.up ? "is-up" : "is-down"} ${compact ? "is-compact" : ""} ${st.off ? "is-off" : ""} ${st.hit ? "is-hit" : ""} ${st.goal ? "is-goal" : ""} ${hov === id ? "is-hov" : hov ? (on ? "is-on" : "is-dim") : ""}`}
        style={{ left: p.x, top: p.y, ["--t" as any]: `${at * STEP + 0.15}s` }} onMouseEnter={() => setHov(id)} onMouseLeave={() => setHov((h) => (h === id ? null : h))}>
        <span className="jr-tip" aria-hidden="true"><b>{st.reached} got here</b><i>{Math.round((100 * st.reached) / N)}% of all{n ? ` · ${n} stopped here` : ""}{onPark && n ? " · click to see them" : ""}</i></span>
        <button type="button" className="jr-pin" onClick={() => (compact && n ? onPark?.(st) : onStop?.(st))} aria-label={`${st.label}: ${st.reached}`}>
          {st.icon}{st.goal && <i className="jr-flag" aria-hidden="true" />}
          {compact && n > 0 && <em className={`jr-here ${st.park?.selected ? "is-sel" : ""} ${st.park?.people.some((x) => x.hit) ? "is-hit" : ""}`} title={st.park?.label}>{n}</em>}
        </button>
        <div className="jr-out">
          <div className="jr-lab">{st.tag && <span className={`jr-tag is-${st.tone}`}>{st.tag}</span>}<b>{st.label}</b><em>{st.reached}<small> · {Math.round((100 * st.reached) / N)}%</small></em>{st.sub && <i title={st.sub}>{st.sub}</i>}</div>
          {!compact && st.park && (st.park.people.length > 0 || st.goal) && (
            <button type="button" className={`jr-park is-${st.park.tone ?? st.tone} ${st.park.selected ? "is-sel" : ""}`} onClick={() => onPark?.(st)}>
              <span className="jr-pk">{st.park.label}</span>
              {st.park.people.length > 0 && (
                <span className="jr-avs">
                  {shown.map((r) => (
                    <span key={r.id} role="button" tabIndex={0} className={`jr-av ${r.ring ? `has-t is-t-${r.ring}` : ""} ${r.hit ? "is-hit" : ""}`} title={r.title ?? r.name}
                      onClick={(e) => { e.stopPropagation(); onPerson?.(r.id); }} onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); onPerson?.(r.id); } }}>
                      {r.name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
                    </span>
                  ))}
                  {more > 0 && <span className="jr-av is-more">+{more}</span>}
                </span>
              )}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className={`jr ${focusTo != null ? "is-focus" : ""} ${hov ? "is-hov" : ""}`} ref={box} style={{ ["--step" as any]: `${STEP}s` }}>
      <svg className="jr-road" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <defs>
          <linearGradient id="jr-g" gradientUnits="userSpaceOnUse" x1={padX} x2={W - padX} y1="0" y2="0">
            <stop offset="0%" stopColor="#cfd6d2" /><stop offset="35%" stopColor="#1d8a62" /><stop offset="72%" stopColor="#9bd13a" /><stop offset="100%" stopColor="#c3ef5c" />
          </linearGradient>
          <filter id="jr-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4" /></filter>
        </defs>
        {segs.map((s) => (
          <g key={s.key} className={`jr-seg is-${s.tone} ${s.off ? "is-off" : ""} ${hov ? (segOn(s.key) ? "is-hl" : "is-dim") : ""}`} style={{ ["--t" as any]: `${s.i * STEP}s` }}>
            <path d={s.d} pathLength={1} className="jr-edge" style={{ strokeWidth: s.w + 10 }} />
            <path d={s.d} pathLength={1} className="jr-way" style={{ strokeWidth: s.w }} />
            <path d={s.d} className="jr-dash" />
          </g>
        ))}
        {/* a light that runs the main road once it's drawn */}
        {K > 1 && (
          <circle r="7" className="jr-runner" filter="url(#jr-glow)">
            <animateMotion dur="2.4s" begin={`${(K - 1) * STEP + 0.4}s`} fill="freeze" path={whole} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.45 0 0.2 1" />
            <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.1;0.85;1" dur="2.4s" begin={`${(K - 1) * STEP + 0.4}s`} fill="freeze" />
          </circle>
        )}
      </svg>
      {segs.filter((s) => !s.noPct).map((s) => (
        <span key={`p${s.key}`} className={`jr-pct ${s.off ? "is-off" : ""} ${hov ? (segOn(s.key) ? "is-hl" : "is-dim") : ""}`} style={{ left: s.mx, top: s.my, ["--t" as any]: `${(s.i + 0.6) * STEP + 0.1}s` }}>{s.pct}%
          <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </span>
      ))}
      {stops.map((st, k) => stopEl(st, fork && k === K - 1 ? { ...pts[k], up: true } : pts[k], k, fork && k === K - 1, st.key, `m:${k}`))}
      {lz.map((l, li) => (
        <Fragment key={l.key}>
          {l.stops.map((st, j) => stopEl(st, lanePts[li][j], K + j, true, `${l.key}-${st.key}`, `l:${li}:${j}`))}
        </Fragment>
      ))}
      {afterPts.map((p, j) => stopEl(after[j], p, K + laneMax + j, false, `after-${after[j].key}`, `a:${j}`))}
    </div>
  );
}
