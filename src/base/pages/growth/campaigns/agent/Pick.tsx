/* =====================================================================
   A drop-down to pick one or several (Base, 2026-12-16) — the look of Social's "What people should do" / tone
   picker (MkSocial PrioPick), for any of Maya's pages: chips in the field, a floating list with an icon and a hint
   per option, optional groups, a search box for long lists, your own entries at the foot, and — when the order
   matters — numbers 1, 2, 3 in the order you pick them. CSS .mxp-* in MkGrow.css.
   ===================================================================== */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const P = (d: ReactNode) => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  chev: P(<path d="M6 9l6 6 6-6" />),
  ok: P(<path d="M5 12.5l4.5 4.5L19 7.5" />),
  plus: P(<path d="M12 5v14M5 12h14" />),
  pen: P(<><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></>),
  search: P(<><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>),
  x: P(<path d="M6 6l12 12M18 6L6 18" />),
};

export interface PickOption { k: string; label: string; ico?: ReactNode; hint?: string; group?: string; badge?: ReactNode }

export function MxPick({ value, onChange, options, empty, max = 99, single = false, ordered = false, own = false, ownLabel = "Something else…", search = false, note }: {
  /** the keys chosen, in order */
  value: string[];
  onChange: (keys: string[]) => void;
  options: PickOption[];
  empty: string;
  max?: number;
  /** one only: picking closes the list */
  single?: boolean;
  /** the order picked is the priority: numbers instead of ticks */
  ordered?: boolean;
  /** your own entries (their text is their key) */
  own?: boolean;
  ownLabel?: string;
  search?: boolean;
  /** a line at the top of the list */
  note?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [mine, setMine] = useState("");
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null);
  const btn = useRef<HTMLButtonElement | null>(null), pop = useRef<HTMLDivElement | null>(null);
  const known = new Map(options.map((o) => [o.k, o]));
  const place = () => {
    const r = btn.current?.getBoundingClientRect(); if (!r) return;
    const below = window.innerHeight - r.bottom, h = 440;
    setPos(below < h && r.top > below ? { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 6 } : { left: r.left, width: r.width, top: r.bottom + 6 });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { const t = e.target as Node; if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const move = (e: Event) => { if (!pop.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    window.addEventListener("resize", place); document.addEventListener("scroll", move, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); window.removeEventListener("resize", place); document.removeEventListener("scroll", move, true); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open) setQ(""); }, [open]);
  const toggle = (k: string) => {
    if (single) { onChange([k]); setOpen(false); return; }
    const i = value.indexOf(k);
    if (i < 0 && value.length >= max) return;
    onChange(i >= 0 ? value.filter((x) => x !== k) : [...value, k]);
  };
  const addOwn = () => {
    const v = mine.replace(/·/g, "").replace(/^\s*\d+[.)]\s*/, "").trim();
    if (!v || value.includes(v) || (!single && value.length >= max)) return;
    onChange(single ? [v] : [...value, v]); setMine(""); if (single) setOpen(false);
  };
  const rows = [...options, ...value.filter((k) => !known.has(k)).map((k) => ({ k, label: k, ico: I.pen, hint: "Your own" } as PickOption))];
  const shown = q.trim() ? rows.filter((o) => `${o.label} ${o.hint ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())) : rows;
  const label = (k: string) => known.get(k)?.label ?? k;
  return (
    <>
      <button ref={btn} type="button" className={`mxp ${open ? "is-open" : ""} ${value.length ? "" : "is-empty"} ${single ? "is-single" : ""}`} onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open}>
        <span className="mxp-v">
          {!value.length ? <em>{empty}</em>
            : single ? (() => { const o = known.get(value[0]); return <span className="mxp-one">{o?.ico && <i>{o.ico}</i>}<span><b>{label(value[0])}</b>{o?.hint && <em>{o.hint}</em>}</span></span>; })()
            : value.map((k, i) => <span key={k} className="mxp-c">{ordered ? <u className={`is-p${Math.min(i + 1, 4)}`}>{i + 1}</u> : <i>{known.get(k)?.ico ?? I.ok}</i>}{label(k)}</span>)}
        </span>
        <s>{I.chev}</s>
      </button>
      {open && pos && createPortal(
        <div ref={pop} className={`mxp-pop ${pos.bottom != null ? "is-up" : ""}`} style={{ left: pos.left, width: Math.max(pos.width, 320), top: pos.top, bottom: pos.bottom }} role="listbox" aria-multiselectable={!single}>
          {note && <p className="mxp-h">{!single && value.length >= max ? `${max} chosen — take one out to change` : note}</p>}
          {search && <label className="mxp-q">{I.search}<input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search" />{q && <button type="button" onClick={() => setQ("")} aria-label="Clear">{I.x}</button>}</label>}
          <div className="mxp-l">
            {shown.map((o, j) => {
              const i = value.indexOf(o.k), off = !single && i < 0 && value.length >= max;
              const head = o.group && (j === 0 || shown[j - 1].group !== o.group) ? <p key={`g-${o.group}`} className="mxp-g">{o.group}</p> : null;
              return [head,
                <button key={o.k} type="button" role="option" aria-selected={i >= 0} disabled={off} className={`mxp-o ${i >= 0 ? "is-on" : ""}`} onClick={() => toggle(o.k)}>
                  <i>{o.ico ?? I.ok}</i><span><b>{o.label}</b>{o.hint && <em>{o.hint}</em>}</span>
                  {o.badge}
                  {single ? (i >= 0 ? <u className="is-p1">{I.ok}</u> : null) : <u className={i >= 0 ? (ordered ? `is-p${Math.min(i + 1, 4)}` : "is-p1") : ""}>{i >= 0 ? (ordered ? i + 1 : I.ok) : ""}</u>}
                </button>];
            })}
            {!shown.length && <p className="mxp-none">Nothing matches.</p>}
          </div>
          {own && (
            <form className="mxp-own" onSubmit={(e) => { e.preventDefault(); addOwn(); }}>
              <input value={mine} onChange={(e) => setMine(e.target.value)} maxLength={80} placeholder={ownLabel} disabled={!single && value.length >= max} aria-label={ownLabel} />
              <button type="submit" disabled={!mine.trim() || (!single && value.length >= max)}>{I.plus}Add</button>
            </form>
          )}
        </div>, document.body)}
    </>
  );
}

/* the tones Maya can write in (the same as Social's), one or several in order of priority, stored "1. X · 2. Y" */
export const TONE_OPTS: PickOption[] = [
  { k: "Professional & warm", label: "Professional & warm", hint: "Serious, close, never cold" },
  { k: "Direct & concise", label: "Direct & concise", hint: "Short sentences, to the point" },
  { k: "Friendly", label: "Friendly", hint: "Like talking to a colleague" },
  { k: "Expert", label: "Expert", hint: "Data, insight, what others miss" },
  { k: "Educational", label: "Educational", hint: "Explains, gives tips and steps" },
  { k: "Storytelling", label: "Storytelling", hint: "A case, a moment, a lesson" },
  { k: "Bold & opinionated", label: "Bold & opinionated", hint: "A clear opinion that sparks debate" },
  { k: "Light & witty", label: "Light & witty", hint: "A touch of humour, still professional" },
];
export const prioParse = (t: string | null | undefined, max = 4): string[] =>
  String(t ?? "").split(/\s*·\s*|\n/).map((x) => x.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean).slice(0, max);
export const prioJoin = (l: string[]) => l.map((x, i) => `${i + 1}. ${x}`).join(" · ");
