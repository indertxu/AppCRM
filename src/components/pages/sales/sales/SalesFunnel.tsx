import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Tracking } from "./salesApi";
import type { Phase, Pipeline } from "../../settings/pipelineApi";
import "./SalesFunnel.css";

/** The pipeline the funnel shows by default: the first one (in the page's order) that has deals in view. */
export const funnelPipelineOf = (pipelines: Pipeline[], trackings: Tracking[], picked: string) =>
  pipelines.some((p) => p.id === picked) ? picked : pipelines.find((p) => trackings.some((t) => t.pipeline_id === p.id))?.id ?? pipelines[0]?.id ?? "";

/**
 * Deals › Funnel: one pipeline (picked in the page's header) as a funnel that fits the page. Each stage is a bar
 * holding the deals in it now (as wide as they are); the column on the right counts the deals that got that far —
 * the furthest stage each deal entered, from the phase history plus its current phase; a won deal went through
 * them all — and the band between two bars carries the share that went on. The last bar is Won. A click on a
 * stage opens the deals in it now, at the side.
 */
export default function SalesFunnel({ trackings, pipelineId, measure, phaseByPipe, events, potentialTotals, trackTitle, companyName, onOpen }: {
  /** The deals in view (the page's filters already applied). */
  trackings: Tracking[];
  pipelineId: string;
  measure: "count" | "value";
  phaseByPipe: Record<string, Phase[]>;
  /** The phases each deal has entered (tracking_phase_events). */
  events: Record<string, string[]>;
  potentialTotals: Record<string, number>;
  trackTitle: (t: Tracking) => string;
  companyName: (id: string | null) => string | null;
  onOpen: (id: string) => void;
}) {
  const pid = pipelineId;
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => { setSel(null); }, [pid]);

  const f = useMemo(() => {
    const stages = (phaseByPipe[pid] ?? []).filter((p) => !p.sales_outcome).slice()
      .sort((a, b) => (a.pos_x ?? 0) - (b.pos_x ?? 0) || (a.pos_y ?? 0) - (b.pos_y ?? 0));
    const idxOf = new Map(stages.map((p, i) => [p.id, i]));
    const deals = trackings.filter((t) => t.pipeline_id === pid);
    const val = (t: Tracking) => potentialTotals[t.id] || 0;
    // how far each deal got: the furthest stage it entered (now or before); a won deal went through all of them
    const far = new Map<string, number>();
    deals.forEach((t) => {
      let m = -1;
      [...(events[t.id] ?? []), t.current_phase_id].forEach((ph) => { const i = ph ? idxOf.get(ph) : undefined; if (i != null && i > m) m = i; });
      if (t.status === "won") m = stages.length - 1;
      if (m < 0 && stages.length) m = 0; // a deal in the pipeline is at least in its first stage
      far.set(t.id, m);
    });
    const rows = stages.map((p, i) => {
      const reached = deals.filter((t) => (far.get(t.id) ?? -1) >= i);
      const now = deals.filter((t) => t.current_phase_id === p.id && t.status !== "won" && t.status !== "lost");
      return { phase: p, reached: reached.length, reachedValue: reached.reduce((s, t) => s + val(t), 0), now, nowValue: now.reduce((s, t) => s + val(t), 0) };
    });
    const won = deals.filter((t) => t.status === "won");
    return { rows, deals, won: { n: won.length, v: won.reduce((s, t) => s + val(t), 0) } };
  }, [pid, phaseByPipe, trackings, events, potentialTotals]);

  const eur = (n: number) => `${Math.round(n).toLocaleString("de-DE")} €`;
  const num = (n: number) => Math.round(n).toLocaleString("de-DE");
  const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : 0);
  const pctTxt = (p: number) => (p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`);
  const first = f.rows[0];
  const steps = [
    // n / v: the deals there now (inside the bar) · rn / rv: the deals that got this far (the column on the right)
    ...f.rows.map((r) => ({ key: r.phase.id, name: r.phase.name, n: r.now.length, v: r.nowValue, rn: r.reached, rv: r.reachedValue, row: r as (typeof f.rows)[number] | null })),
    { key: "__won", name: "Won", n: f.won.n, v: f.won.v, rn: f.won.n, rv: f.won.v, row: null },
  ];
  const sizeOf = (st: { n: number; v: number }) => (measure === "count" ? st.n : st.v);
  const top = Math.max(1, ...steps.map(sizeOf));
  // widths in % of the lane, as big as what's in the bar now: a square root keeps the small stages readable next to a big one
  const widths = steps.map((st) => 14 + 86 * Math.sqrt(sizeOf(st) / top));
  const selRow = f.rows.find((r) => r.phase.id === sel) ?? null;
  const run = `${pid}|${measure}`; // the animation plays again on a new pipeline or measure

  if (!pid) return <div className="sf"><div className="sf-empty"><b>No pipelines yet</b><span>Set one up in Settings › Pipelines.</span></div></div>;
  if (!f.deals.length) return <div className="sf"><div className="sf-empty"><b>No deals in this pipeline match the filters</b><span>Change the filters or pick another pipeline above.</span></div></div>;

  return (
    <div className={`sf ${selRow ? "has-side" : ""}`}>
      <div className="sf-card" key={run}>
        <div className="sf-head">
          <span>Stage</span><span>{measure === "count" ? "Deals there now" : "Value of the deals there now"}</span><span>Got this far</span>
        </div>
        <div className="sf-rows">
          {steps.map((st, i) => {
            const row = st.row;
            const isWon = st.key === "__won";
            const nx = steps[i + 1];
            const w = widths[i], wn = nx ? widths[i + 1] : w;
            const k = steps.length > 1 ? i / (steps.length - 1) : 0;
            const conv = nx ? pct(nx.rn, st.rn) : 0;
            const share = first?.reached ? st.rn / first.reached : 0;
            const on = !!row && sel === row.phase.id;
            const style = { ["--i" as string]: i, ["--w" as string]: `${w}%`, ["--c" as string]: isWon ? "#aee052" : mixHex(k), ["--ink" as string]: isWon || k > 0.55 ? "#16220a" : "#fff" } as CSSProperties;
            return (
              <button key={st.key} type="button" className={`sf-row ${isWon ? "is-won" : ""} ${on ? "is-sel" : ""}`} style={style}
                disabled={isWon} onClick={() => row && setSel(on ? null : row.phase.id)}
                title={isWon ? "Deals won in this pipeline" : `${st.name}: show the deals in it now`}>
                <span className="sf-name">
                  <i>{isWon ? "✓" : i + 1}</i>
                  <span className="sf-name-t"><b>{st.name}</b><small>{pctTxt(share * 100)} of the deals that entered</small></span>
                </span>
                <span className="sf-lane">
                  <span className="sf-barw">
                    <span className="sf-bar">
                      <b>{measure === "count" ? <Count n={st.n} /> : <Count n={st.v} money />}</b>
                      <small>{measure === "count" ? eur(st.v) : `${num(st.n)} ${st.n === 1 ? "deal" : "deals"}`}</small>
                    </span>
                  </span>
                  {nx && (
                    <span className="sf-link">
                      <svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
                        <path d={`M${50 - w / 2},0 H${50 + w / 2} L${50 + wn / 2},10 H${50 - wn / 2} Z`} />
                      </svg>
                      <span className={`sf-conv ${conv >= 60 ? "is-good" : conv >= 25 ? "is-mid" : "is-low"}`} title={`${pctTxt(conv)} of the deals that got to ${st.name} went on · ${num(st.rn - nx.rn)} didn't get past it (still there, paused or lost)`}>
                        <i aria-hidden="true">↓</i>{pctTxt(conv)}{st.rn - nx.rn > 0 && <em>−{num(st.rn - nx.rn)}</em>}
                      </span>
                    </span>
                  )}
                </span>
                <span className="sf-now">
                  {measure === "count" ? <><b>{num(st.rn)}</b><small>{eur(st.rv)}</small></> : <><b>{eur(st.rv)}</b><small>{num(st.rn)} {st.rn === 1 ? "deal" : "deals"}</small></>}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {selRow && (
        <aside className="sf-side" key={selRow.phase.id}>
          <header>
            <span><b>In {selRow.phase.name} now</b><small>{num(selRow.now.length)} {selRow.now.length === 1 ? "deal" : "deals"} · {eur(selRow.nowValue)}</small></span>
            <button type="button" className="sf-x" onClick={() => setSel(null)} aria-label="Close">×</button>
          </header>
          {selRow.now.length ? (
            <div className="sf-deals">
              {selRow.now.slice().sort((a, b) => (potentialTotals[b.id] || 0) - (potentialTotals[a.id] || 0)).slice(0, 200).map((t, j) => (
                <button key={t.id} type="button" className="sf-deal" style={{ ["--i" as string]: Math.min(j, 14) } as CSSProperties} onClick={() => onOpen(t.id)}>
                  <span className="sf-deal-av">{trackTitle(t).slice(0, 1).toUpperCase()}</span>
                  <span className="sf-deal-t"><b>{trackTitle(t)}</b><small>{companyName(t.company_id) ?? ""}</small></span>
                  <span className="sf-deal-v">{eur(potentialTotals[t.id] || 0)}</span>
                </button>
              ))}
              {selRow.now.length > 200 && <p className="sf-none">The 200 biggest of {num(selRow.now.length)}: filter the page to narrow it.</p>}
            </div>
          ) : <p className="sf-none">Nobody is in this stage right now.</p>}
        </aside>
      )}
    </div>
  );
}

/* ---- the pieces ---- */

/** pine (#0f5039) → lime (#9bd13a) along the funnel */
const mixHex = (k: number) => {
  const a = [15, 80, 57], b = [155, 209, 58];
  return `rgb(${a.map((x, j) => Math.round(x + (b[j] - x) * k)).join(",")})`;
};

/** A number that counts up to its value (and eases to a new one). */
function Count({ n, money = false }: { n: number; money?: boolean }) {
  const [v, setV] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now(), a = from.current, ms = 900;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / ms), e = 1 - Math.pow(1 - p, 4);
      setV(a + (n - a) * e);
      if (p < 1) raf = requestAnimationFrame(tick); else from.current = n;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [n]);
  return <>{money ? `${Math.round(v).toLocaleString("de-DE")} €` : Math.round(v).toLocaleString("de-DE")}</>;
}
