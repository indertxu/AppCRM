import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * Keeps a segmented control's slider exactly over its active button: writes the
 * button's box as --sx / --sy / --sw / --sh on the control (MgmtRelief.css
 * places the slider from them). Re-measures on resize and once fonts are in.
 */
export function useSegSlider(ref: RefObject<HTMLElement | null>, key: unknown) {
  void key;
  const place = () => {
    const el = ref.current;
    if (!el) return;
    const b = el.querySelector<HTMLElement>("button.is-on");
    const set = (k: string, v: string) => { if (el.style.getPropertyValue(k) !== v) el.style.setProperty(k, v); };
    if (!b) { set("--sw", "0px"); return; }
    set("--sx", `${b.offsetLeft}px`);
    set("--sy", `${b.offsetTop}px`);
    set("--sw", `${b.offsetWidth}px`);
    set("--sh", `${b.offsetHeight}px`);
  };
  // every render: the control may appear later (after loading) or its active button may change
  useLayoutEffect(place);
  const el = ref.current;
  useEffect(() => {
    if (!el) return;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => place()) : null;
    ro?.observe(el);
    (document as any).fonts?.ready?.then(() => place()).catch?.(() => {});
    return () => ro?.disconnect();
  }, [el]); // eslint-disable-line react-hooks/exhaustive-deps
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monday = (d: Date) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const wd = (x.getDay() + 6) % 7; x.setDate(x.getDate() - wd); return x; };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

/**
 * The period in the header as a button: click it to jump straight to a month
 * (Month view), a week of any month (Week view) or a year (Year view), instead
 * of stepping one at a time with the arrows.
 */
export default function MgPeriodPicker({ scope, anchor, label, onPick }: {
  scope: "week" | "month" | "year" | "all" | "custom" | string;
  anchor: Date;
  label: string;
  onPick: (d: Date) => void;
}) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(anchor.getFullYear());
  /** Week view: the month whose weeks are listed (null = pick a month first). */
  const [wkMonth, setWkMonth] = useState<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const pickable = scope === "week" || scope === "month" || scope === "year";

  useEffect(() => { if (open) { setYear(anchor.getFullYear()); setWkMonth(scope === "week" ? anchor.getMonth() : null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);

  if (!pickable) return <span className="mg-period">{label}</span>;

  const now = new Date();
  const pick = (d: Date) => { onPick(d); setOpen(false); };
  const curWeek = monday(anchor).getTime();
  const weeks = wkMonth == null ? [] : (() => {
    const first = new Date(year, wkMonth, 1), last = new Date(year, wkMonth + 1, 0);
    const out: Date[] = [];
    for (let m = monday(first); m <= last; m = addDays(m, 7)) out.push(m);
    return out;
  })();
  const years = Array.from({ length: 8 }, (_, i) => now.getFullYear() - 5 + i);

  return (
    <div className={`mg-pp ${open ? "is-open" : ""}`} ref={wrap}>
      <button type="button" className="mg-period mg-pp-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={open} title="Pick a period">
        <span>{label}</span>
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="mg-pp-pop" role="dialog" aria-label="Pick a period">
          {scope === "year" ? (
            <div className="mg-pp-grid">
              {years.map((y) => (
                <button key={y} type="button" className={`${y === anchor.getFullYear() ? "is-on" : ""} ${y === now.getFullYear() ? "is-now" : ""}`} onClick={() => pick(new Date(y, 0, 1))}>{y}</button>
              ))}
            </div>
          ) : (
            <>
              <div className="mg-pp-head">
                <button type="button" onClick={() => { setYear((y) => y - 1); setWkMonth(null); }} aria-label="Previous year">‹</button>
                <b>{scope === "week" && wkMonth != null ? `${MONTHS_FULL[wkMonth]} ${year}` : year}</b>
                <button type="button" onClick={() => { setYear((y) => y + 1); setWkMonth(null); }} aria-label="Next year">›</button>
              </div>
              {scope === "week" && wkMonth != null ? (
                <div className="mg-pp-weeks">
                  {weeks.map((m) => {
                    const f = addDays(m, 4);
                    return (
                      <button key={m.getTime()} type="button" className={`${m.getTime() === curWeek ? "is-on" : ""} ${m.getTime() === monday(now).getTime() ? "is-now" : ""}`} onClick={() => pick(m)}>
                        <span>{MONTHS[m.getMonth()]} {m.getDate()} – {MONTHS[f.getMonth()]} {f.getDate()}</span>
                        {m.getTime() === monday(now).getTime() && <em>This week</em>}
                      </button>
                    );
                  })}
                  <button type="button" className="mg-pp-back" onClick={() => setWkMonth(null)}>‹ Other month</button>
                </div>
              ) : (
                <div className="mg-pp-grid">
                  {MONTHS.map((m, i) => {
                    const on = scope === "month" && year === anchor.getFullYear() && i === anchor.getMonth();
                    const isNow = year === now.getFullYear() && i === now.getMonth();
                    return (
                      <button key={m} type="button" className={`${on ? "is-on" : ""} ${isNow ? "is-now" : ""}`}
                        onClick={() => (scope === "week" ? setWkMonth(i) : pick(new Date(year, i, 1)))}>{m}</button>
                    );
                  })}
                </div>
              )}
              <button type="button" className="mg-pp-today" onClick={() => pick(scope === "week" ? monday(now) : new Date(now.getFullYear(), now.getMonth(), 1))}>
                {scope === "week" ? "This week" : "This month"}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
