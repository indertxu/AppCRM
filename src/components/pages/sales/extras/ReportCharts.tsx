import { useEffect, useState, type CSSProperties, type MouseEvent as RMouseEvent } from "react";
import "./ReportCharts.css";
import type { Agg, Measure } from "./salesReportEngine";

export type ChartType = "bar" | "hbar" | "stacked" | "donut" | "line" | "area" | "funnel";
export const CHART_LABEL: Record<ChartType, string> = {
  bar: "Columns", hbar: "Bars", stacked: "Stacked columns", donut: "Donut", line: "Line", area: "Area", funnel: "Funnel",
};
/** Chart colours (2026-11-24): Next's emerald and lime first, then hues that sit well with them — aqua, indigo, amber, rose… —
 *  one per bar / slice / series, still readable side by side. */
export const PALETTE = ["#12a374", "#9bd13a", "#22b5c9", "#6c7bf0", "#f0a43a", "#e8667e", "#0d5c44", "#a07cf0", "#4cc79f", "#ff8a5c", "#3f8fd6", "#7b8580"];

/** A count is whole; an average of a number keeps a decimal (2.4 filiales, not 2). */
const plain = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: Number.isInteger(v) || Math.abs(v) >= 100 ? 0 : 1 });
export const fmtMeasure = (m: Measure, v: number) =>
  m === "count" ? plain(v)
  : m === "avgprob" ? `${Math.round(v)}%`
  : `${Math.round(v).toLocaleString("en-US")} €`;
const fmtShort = (m: Measure, v: number) => {
  if (m === "avgprob") return `${Math.round(v)}%`;
  const a = Math.abs(v);
  if (m === "count" && a < 1e4) return plain(v);
  if (a >= 1e6) return `${(v / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}M`;
  if (a >= 1e3) return `${(v / 1e3).toLocaleString("en-US", { maximumFractionDigits: a >= 1e4 ? 0 : 1 })}k`;
  return Math.round(v).toLocaleString("en-US");
};
/** A "nice" axis maximum and its 4 grid steps. */
function niceScale(max: number, whole = false) {
  // counts go up in whole steps (never 0 · 0 · 1 · 1 for a handful of rows)
  if (whole && max <= 4) return { top: 4, ticks: [0, 1, 2, 3, 4] };
  if (max <= 0) return { top: 1, ticks: [0, 0.25, 0.5, 0.75, 1] };
  const raw = max / 4, pow = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / pow;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow;
  const top = step * 4;
  return { top, ticks: [0, step, step * 2, step * 3, top] };
}
const vars = (o: Record<string, string | number>) => o as CSSProperties;

interface Tip { x: number; y: number; title: string; lines: { color: string; name: string; value: string }[] }
function TipBox({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  return (
    <div className="rc-tip" style={{ left: tip.x, top: tip.y }}>
      <b>{tip.title}</b>
      {tip.lines.map((l, i) => <span key={i}><i style={{ background: l.color }} />{l.name}<em>{l.value}</em></span>)}
    </div>
  );
}
/** An element's width, kept up to date (for charts that adapt their labels to the room they get). */
function useWidth<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, w] as const;
}
/** One series: one calm colour for every bar (the hovered one darker); several: a colour per series. */
const ONE = "#12a374";
const tipAt = (e: RMouseEvent, host: HTMLElement | null) => {
  const r = host?.getBoundingClientRect();
  return r ? { x: e.clientX - r.left, y: e.clientY - r.top } : { x: 0, y: 0 };
};

/* ---------- columns / bars / stacked ---------- */
function Bars({ agg, horizontal, stacked }: { agg: Agg; horizontal?: boolean; stacked?: boolean }) {
  const [tip, setTip] = useState<Tip | null>(null);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const totals = agg.labels.map((_, i) => agg.series.reduce((a, s) => a + (s.values[i] || 0), 0));
  const max = stacked ? Math.max(0, ...totals) : Math.max(0, ...agg.series.flatMap((s) => s.values));
  const { top, ticks } = niceScale(max, agg.measure === "count");
  const multi = agg.series.length > 1;
  const color = (si: number, _li: number) => (multi ? PALETTE[si % PALETTE.length] : ONE);
  const [plotRef, plotW] = useWidth<HTMLDivElement>();
  const n = agg.labels.length;
  const colW = n ? plotW / n : 0;
  // crowded: the names lean (whole, not cut); very crowded: no figure over each column
  const longest = Math.max(0, ...agg.labels.map((l) => l.length));
  const tilt = plotW > 0 && n > 1 && longest * 6.4 > colW - 8;
  const figs = plotW === 0 || colW >= 34;
  const show = (e: RMouseEvent, i: number) => {
    const p = tipAt(e, host);
    setTip({ ...p, title: agg.labels[i], lines: agg.series.map((s, si) => ({ color: color(si, i), name: s.name, value: fmtMeasure(agg.measure, s.values[i] || 0) })).filter((l) => !multi || l.value !== fmtMeasure(agg.measure, 0)) });
  };
  if (horizontal) {
    return (
      <div className="rc rc-hbars" ref={setHost} onMouseLeave={() => setTip(null)}>
        {agg.labels.map((l, i) => (
          <div className="rc-hrow" key={agg.keys[i]} style={vars({ "--i": i })} onMouseMove={(e) => show(e, i)}>
            <span className="rc-hlabel" title={l}>{l}</span>
            <span className="rc-htrack">
              {agg.series.map((s, si) => (
                <i key={si} style={{ width: `${((s.values[i] || 0) / top) * 100}%`, background: color(si, i), ["--c" as string]: color(si, i) } as CSSProperties} />
              ))}
            </span>
            <b className="rc-hval">{fmtShort(agg.measure, totals[i])}</b>
          </div>
        ))}
        <TipBox tip={tip} />
      </div>
    );
  }
  return (
    <div className={`rc rc-cols ${tilt ? "is-tilt" : ""} ${multi ? "is-multi" : ""}`} ref={setHost} onMouseLeave={() => setTip(null)}>
      <div className="rc-grid">
        {ticks.slice().reverse().map((t) => <span key={t}><em>{fmtShort(agg.measure, t)}</em></span>)}
      </div>
      <div className="rc-plot" ref={plotRef}>
        {agg.labels.map((l, i) => {
          const tall = stacked || !multi ? totals[i] : Math.max(0, ...agg.series.map((s) => s.values[i] || 0));
          return (
            <div className="rc-col" key={agg.keys[i]} onMouseMove={(e) => show(e, i)} style={vars({ "--i": i })}>
              <div className={`rc-stack ${stacked ? "is-stacked" : multi ? "is-grouped" : ""}`}>
                {agg.series.map((s, si) => (
                  <i key={si} style={{ height: `${((s.values[i] || 0) / top) * 100}%`, background: color(si, i), ["--c" as string]: color(si, i) } as CSSProperties} />
                ))}
                {figs && tall > 0 && <b className="rc-cval" style={{ bottom: `${(tall / top) * 100}%` }}>{fmtShort(agg.measure, tall)}</b>}
              </div>
              <span className="rc-xlabel" title={l}>{l}</span>
            </div>
          );
        })}
      </div>
      <TipBox tip={tip} />
    </div>
  );
}

/* ---------- donut ---------- */
function Donut({ agg }: { agg: Agg }) {
  const [hover, setHover] = useState<number | null>(null);
  const vals = agg.labels.map((_, i) => agg.series.reduce((a, s) => a + (s.values[i] || 0), 0));
  const total = vals.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  const segs = vals.map((v, i) => { const s = { start: acc, len: (v / total) * 100, i }; acc += s.len; return s; });
  const h = hover != null ? hover : null;
  return (
    <div className="rc rc-donut">
      <div className="rc-donut-fig">
        <svg viewBox="0 0 120 120">
          <circle cx="60" cy="60" r="44" className="rc-donut-bg" pathLength={100} />
          {segs.map((s) => (
            <circle key={s.i} cx="60" cy="60" r="44" pathLength={100} className={`rc-seg ${h === s.i ? "is-hover" : ""} ${h != null && h !== s.i ? "is-dim" : ""}`}
              style={vars({ stroke: PALETTE[s.i % PALETTE.length], "--len": Math.max(0, s.len - (segs.length > 1 ? 1.6 : 0)), "--start": s.start, "--i": s.i })}
              onMouseEnter={() => setHover(s.i)} onMouseLeave={() => setHover(null)} />
          ))}
        </svg>
        <div className="rc-donut-mid">
          <b>{fmtShort(agg.measure, h != null ? vals[h] : agg.measure === "avgprob" ? total / Math.max(1, vals.length) : total)}</b>
          <span>{h != null ? agg.labels[h] : agg.measure === "avgprob" ? "average" : "total"}</span>
        </div>
      </div>
      <ul className="rc-legend">
        {agg.labels.map((l, i) => (
          <li key={agg.keys[i]} className={h === i ? "is-hover" : ""} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <i style={{ background: PALETTE[i % PALETTE.length] }} />
            <span title={l}>{l}</span>
            <em>{fmtShort(agg.measure, vals[i])}</em>
            <small>{Math.round((vals[i] / total) * 100)}%</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------- line / area ---------- */
function Line({ agg, area }: { agg: Agg; area?: boolean }) {
  const [hi, setHi] = useState<number | null>(null);
  const W = 600, H = 210, P = 8;
  const max = Math.max(0, ...agg.series.flatMap((s) => s.values));
  const { top, ticks } = niceScale(max, agg.measure === "count");
  const n = agg.labels.length;
  const x = (i: number) => (n <= 1 ? W / 2 : P + (i * (W - P * 2)) / (n - 1));
  const y = (v: number) => H - (v / top) * (H - 12) - 2;
  // a smooth curve through the points (Catmull-Rom, kept inside the plot)
  const path = (vals: number[]) => {
    const pts = vals.map((v, i) => [x(i), y(v)] as const);
    if (pts.length < 3) return pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      const lim = (v: number) => Math.max(2, Math.min(H, v));
      const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = lim(p1[1] + (p2[1] - p0[1]) / 6);
      const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = lim(p2[1] - (p3[1] - p1[1]) / 6);
      d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
    }
    return d;
  };
  return (
    <div className={`rc rc-line ${n <= 24 ? "is-few" : ""}`} onMouseLeave={() => setHi(null)}>
      <div className="rc-grid is-line">{ticks.slice().reverse().map((t) => <span key={t}><em>{fmtShort(agg.measure, t)}</em></span>)}</div>
      <div className="rc-lineplot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          <defs>
            {agg.series.map((_, si) => (
              <linearGradient key={si} id={`rc-g${si}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={PALETTE[si % PALETTE.length]} stopOpacity="0.32" />
                <stop offset="100%" stopColor={PALETTE[si % PALETTE.length]} stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>
          {agg.series.map((s, si) => (
            <g key={si}>
              {area && <path className="rc-area" d={`${path(s.values)} L${x(n - 1)},${H} L${x(0)},${H} Z`} fill={`url(#rc-g${si})`} />}
              <path className="rc-path" d={path(s.values)} stroke={PALETTE[si % PALETTE.length]} pathLength={100} vectorEffect="non-scaling-stroke" />
            </g>
          ))}
          {hi != null && <line x1={x(hi)} x2={x(hi)} y1="0" y2={H} className="rc-cursor" vectorEffect="non-scaling-stroke" />}
        </svg>
        {agg.series.map((s, si) => s.values.map((v, i) => (
          <span key={`${si}-${i}`} className={`rc-pt ${hi === i ? "is-on" : ""}`}
            style={{ left: `${(x(i) / W) * 100}%`, top: `${(y(v) / H) * 100}%`, background: PALETTE[si % PALETTE.length] }} />
        )))}
        <div className="rc-hit">
          {agg.labels.map((_, i) => <span key={i} onMouseEnter={() => setHi(i)} />)}
        </div>
        {hi != null && (
          <div className="rc-tip is-fixed" style={{ left: `${(x(hi) / W) * 100}%` }}>
            <b>{agg.labels[hi]}</b>
            {agg.series.map((s, si) => <span key={si}><i style={{ background: PALETTE[si % PALETTE.length] }} />{s.name}<em>{fmtMeasure(agg.measure, s.values[hi] || 0)}</em></span>)}
          </div>
        )}
      </div>
      <div className="rc-xaxis">
        {agg.labels.map((l, i) => <span key={i} style={{ left: `${(x(i) / W) * 100}%` }} className={n > 10 && i % Math.ceil(n / 8) !== 0 && i !== n - 1 ? "is-skip" : ""}>{l}</span>)}
      </div>
    </div>
  );
}

/* ---------- funnel ----------
   A funnel counts what got at least this far: each step holds itself and every step after it
   (a deal in Proposal went through Demo too), so each step is smaller than the one before and
   the drop between them is a real conversion. "—" (no value) isn't a step. */
function Funnel({ agg }: { agg: Agg }) {
  const all = agg.labels.map((l, i) => ({ l, k: agg.keys[i], here: agg.series.reduce((a, s) => a + (s.values[i] || 0), 0) })).filter((x) => x.k !== "—" && x.k !== "Other");
  const lost = new Set(agg.lost ?? []);
  const steps = all.filter((x) => !lost.has(x.k));
  const out = all.filter((x) => lost.has(x.k)).reduce((a, x) => a + x.here, 0);
  const reached = steps.map((_, i) => steps.slice(i).reduce((a, x) => a + x.here, 0));
  const max = Math.max(1, ...reached);
  if (!steps.length) return <div className="rc-empty">No steps to show.</div>;
  return (
    <div className="rc rc-funnel is-rows">
      {steps.map((x, i) => {
        const conv = i > 0 && reached[i - 1] > 0 ? Math.round((reached[i] / reached[i - 1]) * 100) : null;
        // the steps go from the pine to a light emerald, one hue, the narrowing tells the story
        const mix = steps.length > 1 ? Math.round((i / (steps.length - 1)) * 62) : 0;
        return (
          <div className="rc-fstep" key={x.k} style={vars({ "--i": i })} title={`${x.l}: ${fmtMeasure(agg.measure, reached[i])} got this far · ${fmtMeasure(agg.measure, x.here)} are here now`}>
            <span className="rc-flab">{x.l}</span>
            <span className="rc-ftrack">
              <i className="rc-fbar" style={{ width: `${Math.max(3, (reached[i] / max) * 100)}%`, background: `color-mix(in srgb, #0d7a57 ${100 - mix}%, #8fe0bd)` }} />
            </span>
            <b className="rc-fval">{fmtShort(agg.measure, reached[i])}</b>
            <em className="rc-fconv">{conv != null ? `${conv}%` : ""}</em>
          </div>
        );
      })}
      <p className="rc-fnote">Each step counts what got at least that far{out > 0 ? ` · ${fmtMeasure(agg.measure, out)} lost along the way, not in the steps` : ""}.</p>
    </div>
  );
}

export function ReportChart({ type, agg }: { type: ChartType; agg: Agg }) {
  if (!agg.labels.length) return <div className="rc-empty">No data for this chart with the current conditions.</div>;
  switch (type) {
    case "hbar": return <Bars agg={agg} horizontal />;
    case "stacked": return <Bars agg={agg} stacked />;
    case "donut": return <Donut agg={agg} />;
    case "line": return <Line agg={agg} />;
    case "area": return <Line agg={agg} area />;
    case "funnel": return <Funnel agg={agg} />;
    default: return <Bars agg={agg} />;
  }
}