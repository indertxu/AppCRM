import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  LayoutDashboard, Building2, Users, Wallet, Activity, Database, Plug, LogOut, RefreshCw, CheckCircle2, AlertTriangle, CircleDashed,
  Plus, Search, Info, ArrowUpRight, X, ChevronRight, ChevronDown, Check, UserPlus, Ban, Sparkles,
} from "lucide-react";
import { supabase } from "../../api/supabase";
import { PageCube } from "../../framework/PageCube";
import Select from "../../framework/Select";
import { JUST_SIGNED_IN_KEY, NextCube } from "../../login/LoginPage";
import {
  loadDashboard, loadTenantDetail, refreshUsage, saveCostSettings, computeCosts, userCosts, withDefaults, aiCost,
  loadCosts, syncCosts, costsStale, SUPABASE_UNITS,
  fmtBytes, fmtNum, fmtDur, fmtMoney, fmtAgo, pageLabel, dayList,
  loadRoles, setUserRole,
  type Dashboard, type CostSettings, type CostModel, type TenantUserRow, type Allocation, type CostsData, type CostSource, type Provider, type CostOrigin, type CompanyRole,
} from "../../api/superadminApi";
import SuperAdminCreate, { NewLoginModal } from "./SuperAdminCreate";
// BASE 2026-11-30 (asked of the Base chat): AI per company — on / off, monthly limit, spend (sql 169, ai-gateway)
import SuperAdminAI from "./SuperAdminAI";
import { unseenClientChanges } from "../../api/billingApi";
import "./SuperAdmin.css";
import "./SuperAdminModern.css";
import "./SuperAdminGlass.css";
import { NumInput } from "../../framework/NumInput";

/* =====================================================================
   The platform console (superadmin): companies, users, usage, data and
   what it all costs. Everything comes from two database calls
   (sa_dashboard / sa_tenant) — see sql/86_platform_admin.sql.
   The shell, charts and small parts are exported for the company page.
   ===================================================================== */

export const TENANT_COLORS = ["#12b57f", "#3b82f6", "#f59e0b", "#8b5cf6", "#ec4899", "#14b8a6", "#f97316", "#84cc16"];
export const colorOf = (i: number) => TENANT_COLORS[i % TENANT_COLORS.length];

export type Tab = "overview" | "companies" | "users" | "costs" | "usage" | "ai" | "data" | "settings";
/** Each page of the console has its own colour (its icon tile glows in it when open). */
const NAV: { key: Tab; label: string; icon: typeof LayoutDashboard; c1: string; c2: string }[] = [
  { key: "overview", label: "Overview", icon: LayoutDashboard, c1: "#c084fc", c2: "#ec4899" },
  { key: "companies", label: "Companies", icon: Building2, c1: "#34d399", c2: "#0ea371" },
  { key: "users", label: "Users", icon: Users, c1: "#60a5fa", c2: "#2563eb" },
  { key: "costs", label: "Costs", icon: Wallet, c1: "#fbbf24", c2: "#f97316" },
  { key: "usage", label: "Usage", icon: Activity, c1: "#fb7185", c2: "#e11d48" },
  { key: "ai", label: "AI", icon: Sparkles, c1: "#d9f99d", c2: "#0c875f" },
  { key: "data", label: "Data & storage", icon: Database, c1: "#22d3ee", c2: "#0891b2" },
  { key: "settings", label: "Cost sources", icon: Plug, c1: "#d9f99d", c2: "#84cc16" },
];

/** the period every number covers (remembered per browser) */
export function useDays(): [number, (d: number) => void] {
  const [days, setDaysState] = useState<number>(() => {
    try { const v = Number(localStorage.getItem("sa-days")); return [7, 30, 90].includes(v) ? v : 30; } catch { return 30; }
  });
  const setDays = (d: number) => { setDaysState(d); try { localStorage.setItem("sa-days", String(d)); } catch { /* ignore */ } };
  return [days, setDays];
}

/* ---------- arriving from the sign-in ----------
   The sign-in ends on a deep green screen with the cube in the middle (and the router
   keeps that screen up while the console loads). Here it carries on from that exact
   frame: the console's steps tick while its data comes in, then the green closes into
   the sidebar's N and the cube lands there. Every other visit: nothing. */
type ArrivePhase = "hold" | "out" | "none";
const stillMotion = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
const ARRIVE_STEPS = ["Signed in", "Companies & people", "Usage & costs"];
function useArrival(ready: boolean) {
  const [phase, setPhase] = useState<ArrivePhase>(() => {
    try {
      const v = sessionStorage.getItem(JUST_SIGNED_IN_KEY);
      if (v && Date.now() - Number(v) < 15000 && !stillMotion()) return "hold";
    } catch { /* ignore */ }
    return "none";
  });
  const [ticked, setTicked] = useState(1);
  const t0 = useRef(performance.now());
  // played once: forget it (Home never runs for a superadmin, so nothing else would)
  useEffect(() => { try { sessionStorage.removeItem(JUST_SIGNED_IN_KEY); } catch { /* ignore */ } }, []);
  useEffect(() => {
    if (phase !== "hold" || !ready) return;
    const wait = Math.max(0, 650 - (performance.now() - t0.current));
    const a = window.setTimeout(() => setTicked(2), wait);
    const b = window.setTimeout(() => setTicked(3), wait + 340);
    const c = window.setTimeout(() => setPhase("out"), wait + 820);
    return () => { window.clearTimeout(a); window.clearTimeout(b); window.clearTimeout(c); };
  }, [phase, ready]);
  useEffect(() => {
    if (phase !== "out") return;
    const id = window.setTimeout(() => setPhase("none"), 1150);
    return () => window.clearTimeout(id);
  }, [phase]);
  return { phase, ticked };
}

function Arrival({ phase, ticked }: { phase: ArrivePhase; ticked: number }) {
  const ref = useRef<HTMLDivElement>(null);
  // the way out: measure the sidebar's N exactly and close into it
  useEffect(() => {
    if (phase !== "out" || !ref.current) return;
    const mark = document.querySelector<HTMLElement>(".sa-brand-mark");
    const r = mark?.getBoundingClientRect();
    const W = window.innerWidth, H = window.innerHeight;
    const mx = r ? r.left + r.width / 2 : 36, my = r ? r.top + r.height / 2 : 40, ms = r ? r.width : 36;
    const el = ref.current;
    el.style.setProperty("--mx", `${mx}px`);
    el.style.setProperty("--my", `${my}px`);
    el.style.setProperty("--tx", `${mx - W / 2}px`);
    el.style.setProperty("--ty", `${my - H * 0.46}px`);
    el.style.setProperty("--ts", `${(ms * 1.12) / 150}`); // the loader cube is ~150 px across
    const t = window.setTimeout(() => mark?.classList.add("is-landing"), 760);
    const u = window.setTimeout(() => mark?.classList.remove("is-landing"), 1700);
    return () => { window.clearTimeout(t); window.clearTimeout(u); mark?.classList.remove("is-landing"); };
  }, [phase]);
  if (phase === "none") return null;
  return (
    <div ref={ref} className={`sa-arrive is-${phase}`} role="status" aria-live="polite" aria-label={phase === "hold" ? "Opening the platform console" : "Console ready"}>
      <div className="sa-arrive-bg" aria-hidden="true"><i className="sa-arrive-grid" /></div>
      <div className="sa-arrive-cube" aria-hidden="true"><span><PageCube size={250} /></span></div>
      <div className="sa-arrive-txt">
        <span className="sa-arrive-k">Platform console</span>
        <ol>
          {ARRIVE_STEPS.map((l, i) => (
            <li key={l} className={i < ticked ? "is-done" : i === ticked ? "is-active" : ""}>
              <i aria-hidden="true">{i < ticked && <Check size={10} strokeWidth={3.4} />}</i>{l}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/* ---------- dialogs ----------
   One look for every pop-up in the console: an icon tile, a kicker and a title, the body,
   and a footer bar with the actions. Escape or a click outside closes it. */
export function Modal({ icon, kicker, title, sub, onClose, children, foot, width = 480, tone }: {
  icon?: ReactNode; kicker?: ReactNode; title: ReactNode; sub?: ReactNode; onClose: () => void;
  children?: ReactNode; foot?: ReactNode; width?: number; tone?: "danger" | "base";
}) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") close.current(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  return createPortal(
    <div className="sa-backdrop" onMouseDown={onClose}>
      <div className={`sa-modal ${tone ? `is-${tone}` : ""}`} style={{ width }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="sa-modal-head">
          {icon && <span className="sa-modal-ico" aria-hidden="true">{icon}</span>}
          <div className="sa-modal-ht">
            {kicker && <span className="sa-badge">{kicker}</span>}
            <h2 className="sa-modal-title">{title}</h2>
            {sub && <p className="sa-modal-sub">{sub}</p>}
          </div>
          <button className="sa-x" onClick={onClose} aria-label="Close"><X size={16} strokeWidth={2.2} /></button>
        </div>
        {children != null && <div className="sa-modal-body">{children}</div>}
        {foot && <div className="sa-modal-foot">{foot}</div>}
      </div>
    </div>,
    document.body,
  );
}

export interface AskOpts { title: ReactNode; body?: ReactNode; ok: string; kicker?: string; icon?: ReactNode; tone?: "danger" | "base" }
/** A styled "are you sure?": `await ask({...})` gives true / false. Render the returned element once. */
export function useConfirm(): [(o: AskOpts) => Promise<boolean>, ReactNode] {
  const [st, setSt] = useState<(AskOpts & { res: (v: boolean) => void }) | null>(null);
  const ask = useCallback((o: AskOpts) => new Promise<boolean>((res) => setSt({ ...o, res })), []);
  const done = (v: boolean) => { st?.res(v); setSt(null); };
  const el = st ? (
    <Modal icon={st.icon} kicker={st.kicker} title={st.title} tone={st.tone} width={440} onClose={() => done(false)}
      foot={<div className="sa-modal-actions">
        <button className="sa-cancel" onClick={() => done(false)}>Cancel</button>
        <button className={`sa-confirm ${st.tone === "danger" ? "is-danger" : st.tone === "base" ? "is-base" : ""}`} autoFocus onClick={() => done(true)}>{st.ok}</button>
      </div>}>
      {st.body}
    </Modal>
  ) : null;
  return [ask, el];
}

/* ---------- layout ---------- */
export function Shell({ tab, onTab, children, scrollKey, ready = true }: { tab: Tab | null; onTab: (t: Tab) => void; children: ReactNode; scrollKey?: string; ready?: boolean }) {
  const main = useRef<HTMLElement>(null);
  // a new view starts at the top
  useEffect(() => { main.current?.scrollTo({ top: 0 }); }, [scrollKey]);
  const arrive = useArrival(ready);
  // companies that changed their billing since you last looked (a dot on Companies)
  const [billNew, setBillNew] = useState(0);
  useEffect(() => {
    const load = () => { unseenClientChanges().then((m) => setBillNew(m.size)).catch(() => {}); };
    load();
    window.addEventListener("sa:billing-seen", load);
    window.addEventListener("focus", load);
    return () => { window.removeEventListener("sa:billing-seen", load); window.removeEventListener("focus", load); };
  }, []);
  return (
    <div className={`sa sa-mod sa-glass ${arrive.phase !== "none" ? `is-arriving is-arrive-${arrive.phase}` : ""}`}>
      <i className="sa-glass-amb" aria-hidden="true"><b /><b /><b /></i>
      <Arrival phase={arrive.phase} ticked={arrive.ticked} />
      <aside className="sa-side">
        <div className="sa-brand">
          <span className="sa-brand-mark" aria-hidden="true"><NextCube /></span>
          <span className="sa-brand-txt"><b>Atebiz</b><i>Platform console</i></span>
        </div>
        <nav className="sa-nav">
          {NAV.map((n) => {
            const I = n.icon;
            return (
              // a click shouldn't keep the sidebar open (it opens on hover, or on keyboard focus)
              <button key={n.key} className={`sa-nav-item ${tab === n.key ? "is-on" : ""}`} onClick={(e) => { e.currentTarget.blur(); onTab(n.key); }} aria-label={n.label}
                style={{ ["--c1" as string]: n.c1, ["--c2" as string]: n.c2 }}>
                <em className="sa-nav-ico" aria-hidden="true"><I size={17} strokeWidth={2} /></em> <span>{n.label}</span>
                {n.key === "companies" && billNew > 0 && <b className="sa-nav-dot" title={`${billNew} ${billNew === 1 ? "company" : "companies"} changed their billing`}>{billNew}</b>}
              </button>
            );
          })}
        </nav>
        <button className="sa-nav-item sa-nav-out" onClick={() => supabase.auth.signOut({ scope: "local" })} aria-label="Sign out">
          <em className="sa-nav-ico" aria-hidden="true"><LogOut size={17} strokeWidth={2} /></em> <span>Sign out</span>
        </button>
      </aside>
      <main className="sa-main" ref={main}>{children}</main>
    </div>
  );
}

/** Every view's header: a compact dark card (kicker, title, line, tools), with room for glass totals under it. */
export function Head({ kicker, title, sub, right, children }: { kicker: ReactNode; title: ReactNode; sub?: ReactNode; right?: ReactNode; children?: ReactNode }) {
  return (
    <header className={`sa-hero is-head ${children ? "has-kpis" : ""}`}>
      <i className="sa-hero-glow" aria-hidden="true" />
      <div className="sa-hero-top">
        <div className="sa-hero-head">
          <span className="sa-hero-kick">{kicker}</span>
          <h1 className="sa-hero-name"><span>{title}</span></h1>
          {sub && <p className="sa-hero-sub">{sub}</p>}
        </div>
        {right && <div className="sa-hero-tools">{right}</div>}
      </div>
      {children}
    </header>
  );
}

export function Period({ days, setDays }: { days: number; setDays: (d: number) => void }) {
  return (
    <div className="sa-seg" role="group" aria-label="Period">
      {[7, 30, 90].map((d) => (
        <button key={d} className={days === d ? "is-on" : ""} onClick={() => setDays(d)}>{d}d</button>
      ))}
    </div>
  );
}

export function Card({ title, sub, right, children, className = "" }: { title?: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`sa-card ${className}`}>
      {(title || right) && (
        <div className="sa-card-h">
          <div className="sa-card-ht">{title && <h2>{title}</h2>}{sub && <p>{sub}</p>}</div>
          {right && <div className="sa-card-hr">{right}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Kpi({ label, value, sub, meter, tone }: { label: string; value: ReactNode; sub?: ReactNode; meter?: number; tone?: "warn" | "bad" }) {
  return (
    <div className={`sa-kpi ${tone ? `is-${tone}` : ""}`}>
      <span className="sa-kpi-k">{label}</span>
      <b className="sa-kpi-v">{value}</b>
      {meter != null && (
        <span className="sa-meter" aria-hidden="true"><i style={{ width: `${Math.max(1.5, Math.min(100, meter * 100))}%` }} /></span>
      )}
      {sub && <span className="sa-kpi-s">{sub}</span>}
    </div>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="sa-note"><Info size={14} strokeWidth={2} /> <span>{children}</span></p>;
}
export const Empty = ({ children }: { children: ReactNode }) => <p className="sa-empty">{children}</p>;

/* ---------- charts ---------- */
export interface Series { key: string; label: string; color: string; values: number[] }
/** Stacked columns per day, with a hover read-out. Outliers are clipped (marked ↑) so one bulk day doesn't flatten the rest. */
export function TimeChart({ days, series, fmt, height = 190 }: { days: string[]; series: Series[]; fmt: (v: number) => string; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const totals = days.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const sorted = [...totals].filter((v) => v > 0).sort((a, b) => a - b);
  const p90 = sorted.length ? sorted[Math.floor(sorted.length * 0.9)] : 0;
  const max0 = Math.max(...totals, 0);
  const cap = sorted.length >= 5 && max0 > p90 * 4 ? p90 * 1.6 : max0;
  const max = cap || 1;
  const step = days.length > 45 ? 14 : days.length > 14 ? 7 : 1;
  const any = totals.some((v) => v > 0);
  return (
    <div className="sa-tc" style={{ height }} onMouseLeave={() => setHover(null)}>
      <div className="sa-tc-grid" aria-hidden="true"><i /><i /><i /><i /></div>
      <div className="sa-tc-cols">
        {days.map((d, i) => {
          const clipped = totals[i] > max;
          return (
            <div key={d} className={`sa-tc-col ${hover === i ? "is-hover" : ""}`} onMouseEnter={() => setHover(i)}>
              <div className="sa-tc-stack">
                {series.map((s) => {
                  const v = s.values[i] ?? 0;
                  if (!v) return null;
                  const h = (Math.min(v, totals[i] > max ? v * (max / totals[i]) : v) / max) * 100;
                  return <span key={s.key} style={{ height: `${h}%`, background: s.color }} />;
                })}
                {clipped && <em className="sa-tc-clip">↑</em>}
              </div>
              {i % step === 0 && <span className="sa-tc-x">{new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>}
            </div>
          );
        })}
      </div>
      {!any && <div className="sa-tc-none">No data in this period yet</div>}
      {hover != null && any && (
        <div className={`sa-tc-tip ${hover > days.length * 0.6 ? "is-left" : ""}`} style={{ left: `${((hover + 0.5) / days.length) * 100}%` }}>
          <b>{new Date(days[hover]).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</b>
          {series.filter((s) => s.values[hover]).map((s) => (
            <span key={s.key}><i style={{ background: s.color }} />{s.label}<em>{fmt(s.values[hover])}</em></span>
          ))}
          {series.length > 1 && <span className="is-total">Total<em>{fmt(totals[hover])}</em></span>}
        </div>
      )}
    </div>
  );
}

export interface BarRow { key: string; label: ReactNode; value: number; color?: string; sub?: ReactNode; parts?: { value: number; color: string }[] }
export function HBars({ rows, fmt, max: max0 }: { rows: BarRow[]; fmt: (v: number) => string; max?: number }) {
  const max = max0 ?? Math.max(...rows.map((r) => r.value), 0) ?? 1;
  if (!rows.length) return <Empty>Nothing to show yet.</Empty>;
  return (
    <div className="sa-hb" style={{ ["--hb-n" as string]: rows.length }}>
      {rows.map((r) => (
        <div key={r.key} className="sa-hb-row">
          <span className="sa-hb-l">{r.label}{r.sub && <small>{r.sub}</small>}</span>
          <span className="sa-hb-track">
            {r.parts
              ? r.parts.map((p, i) => <i key={i} style={{ width: `${max ? (p.value / max) * 100 : 0}%`, background: p.color }} />)
              : <i style={{ width: `${max ? Math.max(r.value > 0 ? 0.6 : 0, (r.value / max) * 100) : 0}%`, background: r.color }} />}
          </span>
          <span className="sa-hb-v">{fmt(r.value)}</span>
        </div>
      ))}
    </div>
  );
}

export function Donut({ parts, center, sub }: { parts: { key: string; label: string; value: number; color: string }[]; center: ReactNode; sub?: ReactNode }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  const R = 52, C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="sa-donut">
      <svg viewBox="0 0 140 140" aria-hidden="true">
        <circle cx="70" cy="70" r={R} fill="none" stroke="rgba(18,181,127,0.1)" strokeWidth="16" />
        {total > 0 && parts.map((p) => {
          const len = (p.value / total) * C;
          const el = <circle key={p.key} cx="70" cy="70" r={R} fill="none" stroke={p.color} strokeWidth="16"
            strokeDasharray={`${Math.max(0, len - 1.5)} ${C}`} strokeDashoffset={-acc} transform="rotate(-90 70 70)" />;
          acc += len;
          return el;
        })}
      </svg>
      <div className="sa-donut-c"><b>{center}</b>{sub && <span>{sub}</span>}</div>
    </div>
  );
}

export function Legend({ items }: { items: { key: string; label: ReactNode; color: string; value?: ReactNode }[] }) {
  return (
    <ul className="sa-legend">
      {items.map((i) => <li key={i.key}><i style={{ background: i.color }} /><span>{i.label}</span>{i.value != null && <em>{i.value}</em>}</li>)}
    </ul>
  );
}

/** rows × columns of intensity (e.g. pages × companies) */
export function Heat({ rows, cols, value, fmt }: { rows: { key: string; label: ReactNode }[]; cols: { key: string; label: ReactNode }[]; value: (r: string, c: string) => number; fmt: (v: number) => string }) {
  const vals = rows.flatMap((r) => cols.map((c) => value(r.key, c.key)));
  const max = Math.max(...vals, 0) || 1;
  if (!rows.length || !cols.length) return <Empty>Nothing measured yet.</Empty>;
  return (
    <div className="sa-heat" style={{ gridTemplateColumns: `minmax(120px, 1.2fr) repeat(${cols.length}, minmax(64px, 1fr))` }}>
      <span />
      {cols.map((c) => <span key={c.key} className="sa-heat-ch">{c.label}</span>)}
      {rows.map((r) => (
        <div key={r.key} className="sa-heat-row" style={{ display: "contents" }}>
          <span className="sa-heat-rh">{r.label}</span>
          {cols.map((c) => {
            const v = value(r.key, c.key);
            const a = v > 0 ? 0.12 + 0.78 * Math.sqrt(v / max) : 0;
            return <span key={c.key} className="sa-heat-cell" style={{ background: v > 0 ? `rgba(18,181,127,${a})` : undefined, color: a > 0.55 ? "#fff" : undefined }} title={fmt(v)}>{v > 0 ? fmt(v) : "–"}</span>;
          })}
        </div>
      ))}
    </div>
  );
}

/** a sortable table head cell */
export function Th<K extends string>({ k, sort, setSort, children, num, wide }: { k: K; sort: { key: K; dir: 1 | -1 }; setSort: (s: { key: K; dir: 1 | -1 }) => void; children: ReactNode; num?: boolean; wide?: boolean }) {
  const on = sort.key === k;
  return (
    <th className={`${num ? "is-num" : ""} ${on ? "is-sorted" : ""} ${wide ? "is-wide" : ""}`}>
      <button onClick={() => setSort({ key: k, dir: on ? (sort.dir === 1 ? -1 : 1) : num ? -1 : 1 })}>
        {children}{on && <i>{sort.dir === 1 ? "↑" : "↓"}</i>}
      </button>
    </th>
  );
}

/** A person in a list: avatar (in their company's colour), name and e-mail; deactivated people get a badge on the avatar. */
export function PersonCell({ u, color }: { u: { first_name: string | null; last_name: string | null; email: string | null; active: boolean }; color?: string }) {
  const name = personName(u);
  return (
    <span className={`sa-co sa-person ${u.active ? "" : "is-off"}`} title={u.active ? undefined : `${name} is deactivated`}>
      <span className="sa-person-av">
        <span className="sa-co-av is-round" style={color ? { ["--pc" as string]: color } : undefined}>{initials(name)}</span>
        {!u.active && <i className="sa-person-off" aria-label="Deactivated"><Ban size={9} strokeWidth={3} /></i>}
      </span>
      <span className="sa-co-t"><b>{name}</b><small>{u.email}</small></span>
    </span>
  );
}

export const initials = (name: string) => name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
export const personName = (u: { first_name: string | null; last_name: string | null; email: string | null }) =>
  [u.first_name, u.last_name].map((x) => (x ?? "").trim()).filter(Boolean).join(" ") || u.email || "No name yet";
export const ROLE_LABELS: Record<string, string> = {
  boss: "Boss / Owner", consultancy_manager: "Consultancy manager", customer_success: "Customer success",
  customer_success_manager: "CS manager", sales_manager: "Sales manager", sales: "Sales", consultant: "Consultant",
  it: "IT", it_manager: "IT manager", marketing: "Marketing", marketing_manager: "Marketing manager",
  hr: "Human resources", hr_manager: "HR manager", finance: "Finance", finance_manager: "Finance manager",
};

/**
 * Someone's role in their company, changeable right here: a click opens the company's roles
 * (its security levels) in a small menu; picking one saves it.
 */
export function RolePicker({ userId, tenantId, role, dept, disabled, onChanged }: {
  userId: string; tenantId: string; role: string | null; dept?: string | null; disabled?: boolean; onChanged: (role: string) => void;
}) {
  const [open, setOpen] = useState<DOMRect | null>(null);
  const [roles, setRoles] = useState<CompanyRole[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    loadRoles(tenantId).then((r) => { if (alive) setRoles(r); }, (e) => { if (alive) setErr((e as Error).message); });
    const close = (e: Event) => { if (!(e.target as Element)?.closest?.(".sa-rolemenu")) setOpen(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    window.addEventListener("mousedown", close); window.addEventListener("keydown", key); window.addEventListener("resize", close as never);
    document.querySelector(".sa-main")?.addEventListener("scroll", close, { passive: true });
    return () => {
      alive = false; window.removeEventListener("mousedown", close); window.removeEventListener("keydown", key); window.removeEventListener("resize", close as never);
      document.querySelector(".sa-main")?.removeEventListener("scroll", close);
    };
  }, [open, tenantId]);
  const pick = async (r: CompanyRole) => {
    setBusy(true); setErr("");
    const e = await setUserRole(userId, r.level_key);
    setBusy(false);
    if (e) { setErr(e); return; }
    setOpen(null);
    onChanged(r.base_role);
  };
  const label = role ? (ROLE_LABELS[role] ?? role) : "Not set";
  const W = 248;
  const pos = open ? { left: Math.min(open.left, window.innerWidth - W - 12), top: open.bottom + 6 + 320 > window.innerHeight ? Math.max(12, open.top - 6 - 320) : open.bottom + 6 } : null;
  return (
    <>
      <button ref={btn} type="button" className={`sa-role ${open ? "is-open" : ""}`} disabled={disabled}
        onClick={(e) => { e.stopPropagation(); setOpen(open ? null : (btn.current?.getBoundingClientRect() ?? null)); }}
        title={disabled ? undefined : "Change the role"}>
        <span>{label}</span>{dept && <small>{dept}</small>}
        {!disabled && <ChevronDown size={13} strokeWidth={2.4} />}
      </button>
      {open && pos && createPortal(
        <div className="sa-rolemenu" style={{ left: pos.left, top: pos.top, width: W }} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} role="menu">
          <span className="sa-rolemenu-k">Role in the company</span>
          {!roles && !err && <span className="sa-rolemenu-load"><span className="sa-spinner" /> Loading…</span>}
          {roles && (
            <div className="sa-rolemenu-list">
              {roles.map((r) => {
                const on = r.base_role === role;
                return (
                  <button key={r.level_key} type="button" role="menuitemradio" aria-checked={on} className={on ? "is-on" : ""} disabled={busy} onClick={() => void pick(r)}>
                    <span>{r.name}</span>{r.dept_key && <small>{r.dept_key.replace(/_/g, " ")}</small>}
                    {on && <Check size={14} strokeWidth={2.6} />}
                  </button>
                );
              })}
            </div>
          )}
          {err && <span className="sa-rolemenu-err">{err}</span>}
        </div>,
        document.body,
      )}
    </>
  );
}

/** time per day by company, falling back to data changes until page time has been measured */
export function activitySeries(d: Dashboard, metric: "time" | "requests" | "changes" | "users", days: string[], only?: string): Series[] {
  const tenants = d.tenants.filter((t) => !only || t.id === only);
  return tenants.map((t, i) => {
    const values = days.map((day) => {
      if (metric === "changes") return d.changes_daily.filter((r) => r.day === day && r.tenant_id === t.id).reduce((a, r) => a + r.changes, 0);
      const rows = d.daily.filter((r) => r.day === day && r.tenant_id === t.id);
      return rows.reduce((a, r) => a + (metric === "time" ? r.seconds : metric === "requests" ? r.requests : r.users), 0);
    });
    return { key: t.id, label: t.name, color: colorOf(d.tenants.indexOf(t) >= 0 ? d.tenants.indexOf(t) : i), values };
  });
}

/* =====================================================================
   The console
   ===================================================================== */
export default function SuperAdminHome() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (NAV.some((n) => n.key === params.get("tab")) ? params.get("tab") : "overview") as Tab;
  const setTab = (t: Tab) => setParams(t === "overview" ? {} : { tab: t }, { replace: true });
  const [days, setDays] = useDays();
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [snapBusy, setSnapBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [people, setPeople] = useState<(TenantUserRow & { tenant_id: string; tenant: string })[] | null>(null);

  const [costsData, setCostsData] = useState<CostsData | null>(null);
  const [syncing, setSyncing] = useState(false);
  const load = async () => {
    setLoading(true); setErr("");
    try {
      const [a, b] = await Promise.all([loadDashboard(days), loadCosts(days).catch(() => null)]);
      setDash(a); setCostsData(b);
    } catch (e) { setErr((e as Error).message); }
    setLoading(false);
  };
  /** ask every provider for its real numbers, then reload them */
  const sync = async () => {
    setSyncing(true);
    try { await syncCosts(); setCostsData(await loadCosts(days)); } catch (e) { setErr(`Couldn't refresh the costs: ${(e as Error).message}`); }
    setSyncing(false);
  };
  // the providers' numbers are refreshed by themselves when they're older than 6 hours
  const autoSynced = useRef(false);
  useEffect(() => {
    if (autoSynced.current || !dash || !costsStale(costsData)) return;
    autoSynced.current = true;
    void sync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dash, costsData]);
  useEffect(() => { void load(); setPeople(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [days]);

  // everyone, from every company (the Users and Costs tabs): one call per company, in parallel
  useEffect(() => {
    if (!dash || people || (tab !== "users" && tab !== "costs")) return;
    let alive = true;
    Promise.all(dash.tenants.map((t) => loadTenantDetail(t.id, days).then((r) => r.users.map((u) => ({ ...u, tenant_id: t.id, tenant: t.name })), () => [])))
      .then((lists) => { if (alive) setPeople(lists.flat().filter((u) => !u.is_superadmin)); });
    return () => { alive = false; };
  }, [dash, tab, days, people]);

  const costs = useMemo(() => withDefaults(dash?.settings), [dash]);
  const model = useMemo(() => (dash ? computeCosts(dash, costs, costsData) : null), [dash, costs, costsData]);

  const snapshot = async () => {
    setSnapBusy(true);
    try { await refreshUsage(); await load(); } catch (e) { setErr((e as Error).message); }
    setSnapBusy(false);
  };

  const saveSettings = async (c: CostSettings) => {
    const e = await saveCostSettings(c);
    if (!e && dash) setDash({ ...dash, settings: c });
    return e;
  };

  const tools = (
    <>
      <Period days={days} setDays={setDays} />
      <button className="sa-btn" onClick={() => void load()} disabled={loading} title="Reload">
        <RefreshCw size={15} strokeWidth={2} className={loading ? "sa-spin" : ""} /> <span>Refresh</span>
      </button>
    </>
  );

  return (
    <Shell tab={tab} onTab={setTab} scrollKey={tab} ready={!!dash || !!err}>
      {err && <div className="sa-alert"><b>Couldn't load the console.</b> {err}</div>}
      {!dash ? (
        <div className="sa-loading"><span className="sa-spinner" /> Loading the platform…</div>
      ) : (
        <div className={`sa-view ${loading ? "is-busy" : ""}`} key={tab}>
          {tab === "overview" && model && <Overview d={dash} m={model} c={costs} tools={tools} onTenant={(id) => navigate(`/superadmin/company/${id}`)} onSources={() => setTab("settings")} />}
          {tab === "companies" && model && (
            <Companies d={dash} m={model} c={costs} tools={tools} onOpen={(id) => navigate(`/superadmin/company/${id}`)} onNew={() => setShowCreate(true)} />
          )}
          {tab === "users" && model && <AllUsers d={dash} m={model} c={costs} people={people} tools={tools} onOpen={(id) => navigate(`/superadmin/company/${id}?tab=users`)}
            onAdded={() => { setPeople(null); void load(); }}
            onRole={(uid, r) => setPeople((ps) => ps && ps.map((p) => (p.id === uid ? { ...p, role: r } : p)))} />}
          {tab === "costs" && model && <Costs d={dash} m={model} c={costs} people={people} tools={tools} onSave={saveSettings} />}
          {tab === "usage" && model && <Usage d={dash} c={costs} tools={tools} />}
          {tab === "ai" && <SuperAdminAI />}
          {tab === "data" && <DataView d={dash} tools={tools} onSnapshot={snapshot} busy={snapBusy} />}
          {tab === "settings" && <SourcesView d={dash} c={costs} k={costsData} m={model} syncing={syncing} onSync={() => void sync()} onSave={saveSettings} />}
        </div>
      )}
      {showCreate && <SuperAdminCreate next={dash?.tenants.length ?? 0} onClose={() => setShowCreate(false)}
        onCreated={(id) => { setShowCreate(false); if (id) navigate(`/superadmin/company/${id}?tab=users`); else void load(); }} />}
    </Shell>
  );
}

/* ---------- overview ---------- */
const COST_COLORS: Record<string, string> = {
  supabase: "#a855f7", compute: "#8b5cf6", db: "#3b82f6", files: "#ec4899", egress: "#22d3ee", mau: "#14b8a6",
  hosting: "#f59e0b", email: "#f97316", ai: "#f43f5e",
};
const costColor = (k: string) => COST_COLORS[k] ?? "#84cc16";

function measuredSince(d: Dashboard) {
  const first = d.daily.length ? d.daily[0].day : null;
  return first;
}

/* ---------- the overview, 2026-11-26: glowing glass widgets, charts with depth ---------- */
/** A small ring (0–1), for the widgets. */
function Ring({ v, size = 64, stroke = 8, track = "rgba(255,255,255,0.18)", color = "#fff" }: { v: number; size?: number; stroke?: number; track?: string; color?: string }) {
  const r = (size - stroke) / 2, C = 2 * Math.PI * r;
  const k = Math.max(0, Math.min(1, v));
  return (
    <svg className="sax-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={`${Math.max(0.001, k * C)} ${C}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ ["--len" as string]: k * C, ["--c" as string]: C }} />
    </svg>
  );
}
/** One of the six glowing widgets on top. */
function Widget({ tone, label, value, sub, children, onClick }: { tone: string; label: string; value: ReactNode; sub?: ReactNode; children?: ReactNode; onClick?: () => void }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag className={`sax-w is-${tone}`} onClick={onClick} type={onClick ? "button" : undefined}>
      <i className="sax-w-glow" aria-hidden="true" />
      <span className="sax-w-k">{label}</span>
      <b className="sax-w-v">{value}</b>
      {sub && <span className="sax-w-s">{sub}</span>}
      {children && <span className="sax-w-g" aria-hidden="true">{children}</span>}
    </Tag>
  );
}
/** The cost split as a ring with thickness, tilted (the money card). */
function Donut3D({ parts, center, sub }: { parts: { key: string; label: string; value: number; color: string }[]; center: ReactNode; sub?: ReactNode }) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  const R = 50, C = 2 * Math.PI * R;
  let acc = 0;
  const segs = parts.map((p) => { const len = (p.value / total) * C; const s = { ...p, len, off: acc }; acc += len; return s; });
  const ring = (dx: number, depth: boolean) => segs.map((s) => (
    <circle key={`${s.key}-${dx}`} cx="70" cy="70" r={R} fill="none" strokeWidth="20" pathLength={C}
      stroke={depth ? `color-mix(in srgb, ${s.color} 58%, #000)` : s.color}
      strokeDasharray={`${Math.max(0, s.len - (segs.length > 1 ? 1.4 : 0))} ${C}`} strokeDashoffset={-s.off}
      transform={`translate(0 ${dx}) rotate(-90 70 70)`} />
  ));
  return (
    <div className="sax-donut">
      <svg viewBox="0 0 140 140" aria-hidden="true">
        {[12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((dx) => <g key={dx}>{ring(dx, true)}</g>)}
        {ring(0, false)}
      </svg>
      <div className="sax-donut-c"><b>{center}</b>{sub && <span>{sub}</span>}</div>
    </div>
  );
}

function Overview({ d, m, c, tools, onTenant, onSources }: { d: Dashboard; m: CostModel; c: CostSettings; tools: ReactNode; onTenant: (id: string) => void; onSources: () => void }) {
  const days = dayList(d.since, d.days);
  const hasTime = d.daily.some((r) => r.seconds > 0);
  const [metric, setMetric] = useState<"time" | "changes" | "requests">(hasTime ? "time" : "changes");
  const series = activitySeries(d, metric, days);
  const fmtM = metric === "time" ? fmtDur : fmtNum;
  const active = d.tenants.filter((t) => t.active).length;
  const people = d.tenants.reduce((a, t) => a + t.users - t.deactivated, 0);
  const usedApp = d.tenants.reduce((a, t) => a + t.active_users, 0);
  const revenue = m.tenants.reduce((a, t) => a + (t.revenue ?? 0), 0);
  const parts = m.lines.filter((l) => l.amount > 0.004).map((l) => ({ key: l.key, label: l.label, value: l.amount, color: costColor(l.key) }));
  const pages = Object.entries(d.pages.reduce<Record<string, number>>((a, p) => { a[p.page] = (a[p.page] ?? 0) + p.seconds; return a; }, {}))
    .sort((a, b) => b[1] - a[1]).slice(0, 8);
  const since = measuredSince(d);
  const dbMax = SUPABASE_UNITS.db_included_gb * 1024 ** 3, fileMax = SUPABASE_UNITS.file_included_gb * 1024 ** 3;
  // the activity of the whole platform, day by day (the pulse line) and per company (its sparkline)
  const totalDay = days.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const pulse = [...series].map((s) => ({ ...s, total: s.values.reduce((a, b) => a + b, 0), t: d.tenants.find((x) => x.id === s.key) })).sort((a, b) => b.total - a.total);
  const pulseMax = Math.max(1, ...pulse.map((p) => p.total));
  const busiest = pulse[0];
  const coBars = [...d.tenants].sort((a, b) => b.seconds + b.changes - (a.seconds + a.changes)).slice(0, 7);
  const coMax = Math.max(1, ...coBars.map((t) => t.seconds || t.changes));
  const W = 600, H = 120;
  const pmax = Math.max(1, ...totalDay);
  const px = (i: number) => (days.length === 1 ? W / 2 : (i / (days.length - 1)) * W);
  const py = (v: number) => H - 6 - (Math.sqrt(v / pmax) * (H - 18));
  const line = totalDay.map((v, i) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(" ");
  return (
    <div className="sax-ov">
      <Head kicker="Platform console" title="Overview" sub={`Last ${d.days} days · storage as of ${d.snapshot_day ? new Date(d.snapshot_day).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—"}`} right={tools} />

      {/* six widgets that glow */}
      <div className="sax-ws">
        <Widget tone="violet" label="Monthly cost" value={fmtMoney(m.total, c.currency)} sub={`${fmtMoney(m.fixed, c.currency)} fixed · ${fmtMoney(m.usage, c.currency)} usage · ${fmtMoney(m.ai, c.currency)} AI`}>
          <Ring v={m.total ? m.fixed / m.total : 0} color="#fff" />
        </Widget>
        {revenue > 0
          ? <Widget tone="lime" label="Monthly margin" value={fmtMoney(revenue - m.total, c.currency)} sub={<><em className="sax-up">{revenue - m.total >= 0 ? "↑" : "↓"} {Math.round(((revenue - m.total) / revenue) * 100)}%</em> of {fmtMoney(revenue, c.currency)}</>} />
          : <Widget tone="lime" label="Cost per user" value={fmtMoney(people ? m.total / people : 0, c.currency)} sub={<><em className="sax-up">{people}</em> active users</>} />}
        <Widget tone="sky" label="Companies" value={active} sub={`${d.tenants.length - active} disabled · ${d.tenants.length} in total`}>
          <span className="sax-mb">{coBars.map((t, i) => <i key={t.id} style={{ height: `${Math.max(10, ((t.seconds || t.changes) / coMax) * 100)}%`, ["--i" as string]: i }} title={t.name} />)}</span>
        </Widget>
        <Widget tone="ember" label="Users" value={fmtNum(people)} sub={`${d.mau} signed in · 30 days${hasTime ? ` · ${usedApp} used the app` : ""}`}>
          <Ring v={people ? d.mau / people : 0} color="#fff" />
        </Widget>
        <Widget tone="teal" label="Database" value={fmtBytes(d.db_bytes)} sub={`${Math.round((d.db_bytes / dbMax) * 100)}% of ${SUPABASE_UNITS.db_included_gb} GB included`}>
          <Ring v={d.db_bytes / dbMax} color="#fff" />
        </Widget>
        <Widget tone="indigo" label="Files" value={fmtBytes(d.file_bytes)} sub={`${fmtNum(d.file_count)} files · ${SUPABASE_UNITS.file_included_gb} GB included`}>
          <Ring v={d.file_bytes / fileMax} color="#fff" />
        </Widget>
      </div>

      {m.missing.length > 0 && (
        <div className="sa-connect sax-glass sax-connect">
          <AlertTriangle size={16} strokeWidth={2} />
          <span><b>{m.missing.map((p) => PROVIDERS[p].name).join(", ")}</b> {m.missing.length === 1 ? "isn't" : "aren't"} connected yet, so {m.missing.length === 1 ? "its cost is" : "their costs are"} {m.missing.includes("supabase") || m.missing.includes("anthropic") ? "estimated from list prices" : "missing"}.</span>
          <button className="sa-btn" onClick={onSources}><Plug size={14} /> <span>Connect</span></button>
        </div>
      )}
      {!hasTime && <Note>Time in the app, requests and data transfer are measured from this release on{since ? ` (first data ${since})` : ""}. Until there is some, activity shows the data changes people made, and costs are split by those.</Note>}

      {/* activity by company + where the money goes */}
      <div className="sa-row sa-row-wide">
        <Card className="sax-card sax-act" title="Activity by company" sub={metric === "time" ? "Time actively using the app, per day" : metric === "requests" ? "Requests to the server, per day" : "Records created, edited or imported, per day"}
          right={<div className="sa-seg is-sm">{(["time", "requests", "changes"] as const).map((k) => <button key={k} className={metric === k ? "is-on" : ""} onClick={() => setMetric(k)}>{k === "time" ? "Time" : k === "requests" ? "Requests" : "Changes"}</button>)}</div>}>
          <TimeChart days={days} series={series} fmt={fmtM} height={220} />
          <Legend items={series.map((s) => ({ key: s.key, label: s.label, color: s.color, value: fmtM(s.values.reduce((a, b) => a + b, 0)) }))} />
        </Card>
        <Card className="sax-card sax-money" title="Where the money goes" sub="Monthly run-rate">
          <Donut3D parts={parts} center={fmtMoney(m.total, c.currency)} sub="per month" />
          <Legend items={parts.map((p) => ({ key: p.key, label: p.label, color: p.color, value: fmtMoney(p.value, c.currency) }))} />
        </Card>
      </div>

      {/* the platform's pulse + every company's own line */}
      <div className="sa-row sa-row-wide">
        <Card className="sax-card sax-pulse" title="Platform pulse" sub={`All companies together · ${metric === "time" ? "time in the app" : metric === "requests" ? "requests" : "changes"}`}
          right={<span className="sax-chip">{fmtM(totalDay.reduce((a, b) => a + b, 0))}</span>}>
          <svg className="sax-pulse-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="sax-pf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#a855f7" stopOpacity="0.42" /><stop offset="1" stopColor="#22d3ee" stopOpacity="0" /></linearGradient>
              <linearGradient id="sax-ps" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#22d3ee" /><stop offset="0.5" stopColor="#a855f7" /><stop offset="1" stopColor="#ec4899" /></linearGradient>
            </defs>
            {[0.25, 0.5, 0.75].map((g) => <line key={g} x1="0" x2={W} y1={H * g} y2={H * g} className="sax-pulse-grid" />)}
            <polygon points={`0,${H} ${line} ${W},${H}`} fill="url(#sax-pf)" />
            <polyline points={line} fill="none" stroke="url(#sax-ps)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className="sax-pulse-line" />
          </svg>
          <div className="sax-pulse-x">
            {days.filter((_, i) => i % Math.max(1, Math.round(days.length / 6)) === 0).map((dd) => <span key={dd}>{new Date(dd).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>)}
          </div>
          {busiest && busiest.total > 0 && <p className="sax-pulse-note"><i style={{ background: busiest.color }} /><b>{busiest.label}</b> is the busiest — {Math.round((busiest.total / Math.max(1, totalDay.reduce((a, b) => a + b, 0))) * 100)}% of all activity.</p>}
        </Card>
        <Card className="sax-card sax-cos" title="Companies" sub="Their activity line and share">
          <div className="sax-cos-list">
            {pulse.map((p) => (
              <button key={p.key} type="button" className="sax-co" onClick={() => onTenant(p.key)} style={{ ["--c" as string]: p.color }}>
                <span className="sax-co-av">{initials(p.label)}</span>
                <span className="sax-co-t"><b>{p.label}</b><small>{p.t ? `${p.t.users - p.t.deactivated} users${p.t.plan === "base" ? " · Base" : ""}` : ""}</small></span>
                <Spark values={p.values} color={p.color} />
                <span className="sax-co-v"><b>{fmtM(p.total)}</b><i style={{ width: `${(p.total / pulseMax) * 100}%` }} /></span>
              </button>
            ))}
          </div>
        </Card>
      </div>

      <div className="sa-row">
        <Card className="sax-card" title="Cost by company" sub={`Fixed costs split by ${allocLabel(c.allocation).toLowerCase()}`}>
          <HBars fmt={(v) => fmtMoney(v, c.currency)} rows={[...m.tenants].sort((a, b) => b.total - a.total).map((t) => ({
            key: t.id, value: t.total,
            label: <button className="sa-link" onClick={() => onTenant(t.id)}>{t.name}</button>,
            sub: t.margin != null ? `${fmtMoney(t.margin, c.currency)} margin` : `${fmtMoney(t.perUser, c.currency)} / user`,
            parts: [{ value: t.fixed, color: "#a855f7" }, { value: t.db + t.files + t.egress + t.mau, color: "#22d3ee" }, { value: t.ai, color: "#f43f5e" }],
          }))} />
          <Legend items={[{ key: "f", label: "Fixed share", color: "#a855f7" }, { key: "u", label: "Usage", color: "#22d3ee" }, { key: "a", label: "AI", color: "#f43f5e" }]} />
        </Card>
        <Card className="sax-card" title="Data stored by company" sub="Database rows + files">
          <HBars fmt={fmtBytes} rows={[...d.tenants].sort((a, b) => (b.db_bytes + b.file_bytes) - (a.db_bytes + a.file_bytes)).map((t) => ({
            key: t.id, value: t.db_bytes + t.file_bytes,
            label: <button className="sa-link" onClick={() => onTenant(t.id)}>{t.name}</button>,
            sub: `${fmtNum(t.db_rows)} rows · ${fmtNum(t.file_count)} files`,
            parts: [{ value: t.db_bytes, color: "#3b82f6" }, { value: t.file_bytes, color: "#ec4899" }],
          }))} />
          <Legend items={[{ key: "d", label: "Database", color: "#3b82f6" }, { key: "f", label: "Files", color: "#ec4899" }]} />
        </Card>
      </div>

      <div className="sa-row">
        <Card className="sax-card" title="Most used pages" sub="Active time, all companies">
          {pages.length
            ? <HBars fmt={fmtDur} rows={pages.map(([p, v], i) => ({ key: p, label: pageLabel(p), value: v, color: ["#a855f7", "#8b5cf6", "#6366f1", "#3b82f6", "#0ea5e9", "#06b6d4", "#14b8a6", "#10b981"][i % 8] }))} />
            : <Empty>Page time appears here as soon as people use the app with this version.</Empty>}
        </Card>
        <Card className="sax-card" title="Biggest tables" sub="Whole platform, on disk (data + indexes)">
          <HBars fmt={fmtBytes} rows={d.tables_top.slice(0, 8).map((t, i) => ({ key: t.name, label: <code>{t.name}</code>, sub: `${fmtNum(t.rows)} rows`, value: t.bytes, color: ["#f97316", "#fb923c", "#f59e0b", "#eab308", "#facc15", "#a3e635", "#84cc16", "#22c55e"][i % 8] }))} />
        </Card>
      </div>
    </div>
  );
}

export const allocLabel = (a: Allocation) => ({ usage: "Usage (½ storage, ½ activity)", storage: "Storage", activity: "Activity", seats: "Seats", equal: "Equally" }[a]);

/* ---------- companies ---------- */
type CoSort = "name" | "users" | "active" | "seen" | "storage" | "time" | "requests" | "ai" | "cost" | "margin";
/** A company's activity over the period, as a small area line (its colour). */
function Spark({ values, color }: { values: number[]; color: string }) {
  const W = 104, H = 30, n = values.length;
  const max = Math.max(...values, 0);
  if (!n || max <= 0) return <span className="sa-spark is-flat" aria-hidden="true"><i /></span>;
  const x = (i: number) => (n === 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v: number) => H - 3 - (Math.sqrt(v / max) * (H - 6)); // sqrt: one bulk day doesn't flatten the rest
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const gid = `sg${color.replace(/[^0-9a-f]/gi, "")}`;
  return (
    <svg className="sa-spark" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true" preserveAspectRatio="none">
      <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.28" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <polygon points={`0,${H} ${pts} ${W},${H}`} fill={`url(#${gid})`} />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

type CoFilter = "all" | "enterprise" | "base" | "off";
function Companies({ d, m, c, tools, onOpen, onNew }: { d: Dashboard; m: CostModel; c: CostSettings; tools: ReactNode; onOpen: (id: string) => void; onNew: () => void }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<CoFilter>("all");
  const [sort, setSort] = useState<{ key: CoSort; dir: 1 | -1 }>({ key: "cost", dir: -1 });
  const hasTime = d.tenants.some((t) => t.seconds > 0);
  const [billNew, setBillNew] = useState<Map<string, { n: number; last: string }>>(new Map());
  useEffect(() => { unseenClientChanges().then(setBillNew).catch(() => {}); }, []);
  const planOf = (t: Dashboard["tenants"][number]) => (t.plan === "base" ? "base" : "enterprise");
  const counts = {
    all: d.tenants.length,
    enterprise: d.tenants.filter((t) => planOf(t) === "enterprise").length,
    base: d.tenants.filter((t) => planOf(t) === "base").length,
    off: d.tenants.filter((t) => !t.active).length,
  };
  // activity per company per day (time in the app once it's measured, data changes until then)
  const days = useMemo(() => dayList(d.since, d.days), [d]);
  const spark = useMemo(() => {
    const out = new Map<string, number[]>();
    const idx = new Map(days.map((x, i) => [x, i]));
    const put = (tid: string | undefined, day: string, v: number) => {
      if (!tid) return;
      const i = idx.get(day.slice(0, 10)); if (i == null) return;
      const arr = out.get(tid) ?? new Array(days.length).fill(0); arr[i] += v; out.set(tid, arr);
    };
    if (hasTime) d.daily.forEach((r) => put(r.tenant_id, r.day, r.seconds));
    else d.changes_daily.forEach((r) => put(r.tenant_id, r.day, r.changes));
    return out;
  }, [d, days, hasTime]);
  const seatsUsed = d.tenants.reduce((a, t) => a + t.users, 0), seatsAll = d.tenants.reduce((a, t) => a + t.max_users, 0);
  const totalCost = d.tenants.reduce((a, t) => a + (m.byId.get(t.id)?.total ?? 0), 0);

  const rows = d.tenants
    .filter((t) => filter === "all" || (filter === "off" ? !t.active : planOf(t) === filter))
    .filter((t) => t.name.toLowerCase().includes(q.trim().toLowerCase()))
    .map((t) => ({ t, k: m.byId.get(t.id)!, ci: d.tenants.indexOf(t) }));
  const val = (r: (typeof rows)[number]): number | string => {
    switch (sort.key) {
      case "name": return r.t.name.toLowerCase();
      case "users": return r.t.users;
      case "active": return hasTime ? r.t.active_users : r.t.signed_in_30d;
      case "seen": return r.t.last_seen ? new Date(r.t.last_seen).getTime() : 0;
      case "storage": return r.t.db_bytes + r.t.file_bytes;
      case "time": return hasTime ? r.t.seconds : r.t.changes;
      case "requests": return r.t.requests;
      case "ai": return r.t.ai_in + r.t.ai_out;
      case "cost": return r.k.total;
      case "margin": return r.k.margin ?? -Infinity;
    }
  };
  rows.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  const FILTERS: { k: CoFilter; label: string }[] = [
    { k: "all", label: "All" }, { k: "enterprise", label: "Enterprise" }, { k: "base", label: "Base" }, { k: "off", label: "Disabled" },
  ];
  const entPct = counts.all ? (counts.enterprise / counts.all) * 100 : 0;
  return (
    <>
      <Head kicker="Platform console" title="Companies" sub={`${d.tenants.length} ${d.tenants.length === 1 ? "company" : "companies"} · last ${d.days} days`}
        right={<>{tools}<button className="sa-btn is-primary" onClick={onNew}><Plus size={16} strokeWidth={2.2} /> <span>New company</span></button></>}>
      <div className="sa-kpis is-4 sa-co-kpis">
        <Kpi label="Companies" value={counts.all} sub={`${counts.all - counts.off} active${counts.off ? ` · ${counts.off} disabled` : ""}`} />
        <div className="sa-kpi">
          <span className="sa-kpi-k">Apps</span>
          <b className="sa-kpi-v">{counts.enterprise}<small> Enterprise</small> <span className="sa-kpi-sep">·</span> {counts.base}<small> Base</small></b>
          <span className="sa-split" aria-hidden="true"><i className="is-ent" style={{ width: `${entPct}%` }} /><i className="is-base" style={{ width: `${100 - entPct}%` }} /></span>
          <span className="sa-kpi-s">Companies by plan</span>
        </div>
        <Kpi label="Seats in use" value={<>{seatsUsed}<small>/{seatsAll}</small></>} meter={seatsAll ? seatsUsed / seatsAll : 0} sub={`${seatsAll ? Math.round((seatsUsed / seatsAll) * 100) : 0}% of the seats sold`} />
        <Kpi label="Running cost" value={fmtMoney(totalCost, c.currency)} sub={`per month · ${fmtMoney(counts.all ? totalCost / counts.all : 0, c.currency)} per company`} />
      </div>
      </Head>

      <Card className="sa-co-card" title={
        <span className="sa-co-bar">
          <span className="sa-seg sa-co-filter" role="tablist" aria-label="Show">
            {FILTERS.map((f) => (
              <button key={f.k} role="tab" aria-selected={filter === f.k} className={filter === f.k ? "is-on" : ""} onClick={() => setFilter(f.k)}>
                {f.label}<i>{counts[f.k]}</i>
              </button>
            ))}
          </span>
        </span>
      } right={<span className="sa-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search companies" /></span>}>
        <div className="sa-tablewrap">
          <table className="sa-table sa-co-table">
            <thead><tr>
              <Th k="name" sort={sort} setSort={setSort}>Company</Th>
              <Th k="users" sort={sort} setSort={setSort} num>Seats</Th>
              <Th k="active" sort={sort} setSort={setSort} num>{hasTime ? "Active" : "Signed in"}</Th>
              <Th k="seen" sort={sort} setSort={setSort} num>Last seen</Th>
              <th className="sa-th-spark">{hasTime ? "Time in app" : "Activity"} · {d.days}d</th>
              <Th k="time" sort={sort} setSort={setSort} num>{hasTime ? "Total" : "Changes"}</Th>
              <Th k="storage" sort={sort} setSort={setSort} num>Data stored</Th>
              <Th k="requests" sort={sort} setSort={setSort} num wide>Requests</Th>
              <Th k="ai" sort={sort} setSort={setSort} num wide>AI tokens</Th>
              <Th k="cost" sort={sort} setSort={setSort} num>Cost / mo</Th>
              <Th k="margin" sort={sort} setSort={setSort} num>Margin</Th>
              <th className="is-go" aria-hidden="true" />
            </tr></thead>
            <tbody>
              {rows.map(({ t, k, ci }) => {
                const col = colorOf(ci);
                const plan = planOf(t);
                return (
                  <tr key={t.id} className={`is-click ${t.active ? "" : "is-off"}`} onClick={() => onOpen(billNew.has(t.id) ? `${t.id}?tab=billing` : t.id)} style={{ ["--row" as string]: col }}>
                    <td>
                      <span className="sa-co">
                        <span className="sa-co-av" style={{ background: `linear-gradient(150deg, color-mix(in srgb, ${col} 70%, #fff), ${col})` }}>{initials(t.name)}</span>
                        <span className="sa-co-t">
                          <b>{t.name}</b>
                          <small className="sa-co-meta">
                            <span className={`sa-co-state ${t.active ? "is-on" : "is-off"}`}>{t.active ? "Active" : "Disabled"}</span>
                            <i className={`sa-plan-pill is-${plan}`}>{plan === "base" ? "Base" : "Enterprise"}</i>
                            {billNew.has(t.id) && <i className="sa-bill-new" title={`Changed their billing ${fmtAgo(billNew.get(t.id)!.last).toLowerCase()}`}>Billing updated</i>}
                          </small>
                        </span>
                      </span>
                    </td>
                    <td className="is-num">
                      <span className="sa-seats"><b>{t.users}</b>/{t.max_users}</span>
                      <span className="sa-meter is-sm"><i style={{ width: `${Math.min(100, (t.users / Math.max(1, t.max_users)) * 100)}%` }} /></span>
                    </td>
                    <td className="is-num">{hasTime ? t.active_users : t.signed_in_30d}</td>
                    <td className="is-num is-dim">{fmtAgo(t.last_seen)}</td>
                    <td className="sa-td-spark"><Spark values={spark.get(t.id) ?? []} color={col} /></td>
                    <td className="is-num">{hasTime ? fmtDur(t.seconds) : fmtNum(t.changes)}</td>
                    <td className="is-num">{fmtBytes(t.db_bytes + t.file_bytes)}<small>{fmtNum(t.db_rows)} rows</small></td>
                    <td className="is-num is-wide">{fmtNum(t.requests)}<small>{fmtBytes(t.bytes)}</small></td>
                    <td className="is-num is-wide">{fmtNum(t.ai_in + t.ai_out)}</td>
                    <td className="is-num"><b>{fmtMoney(k.total, c.currency)}</b><small>{fmtMoney(k.perUser, c.currency)} / user</small></td>
                    <td className={`is-num ${k.margin != null && k.margin < 0 ? "is-bad" : ""}`}>{k.margin == null ? <span className="is-dim">—</span> : fmtMoney(k.margin, c.currency)}</td>
                    <td className="is-go"><ChevronRight size={16} strokeWidth={2.2} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && (
            <div className="sa-co-empty">
              <Building2 size={22} strokeWidth={1.7} />
              <b>{q.trim() ? "No company matches" : filter === "base" ? "No company on Base yet" : filter === "off" ? "No disabled companies" : "No companies yet"}</b>
              {!q.trim() && filter !== "off" && <button className="sa-btn is-primary" onClick={onNew}><Plus size={15} strokeWidth={2.2} /> <span>New company</span></button>}
            </div>
          )}
        </div>
      </Card>
    </>
  );
}

/* ---------- users (every company) ---------- */
type UsSort = "name" | "company" | "role" | "signin" | "time" | "changes" | "requests" | "ai" | "cost";
function AllUsers({ d, m, c, people, tools, onOpen, onAdded, onRole }: { d: Dashboard; m: CostModel; c: CostSettings; people: (TenantUserRow & { tenant_id: string; tenant: string })[] | null; tools: ReactNode; onOpen: (tenantId: string) => void; onAdded: (tenantId: string) => void; onRole: (userId: string, role: string) => void }) {
  const [q, setQ] = useState("");
  const [co, setCo] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "off">("active");
  const [adding, setAdding] = useState(false);
  const [sort, setSort] = useState<{ key: UsSort; dir: 1 | -1 }>({ key: "cost", dir: -1 });
  const costBy = useMemo(() => {
    const out = new Map<string, number>();
    if (!people) return out;
    d.tenants.forEach((t) => userCosts(m.byId.get(t.id), people.filter((u) => u.tenant_id === t.id), d.ai.filter((a) => a.tenant_id === t.id)).forEach((v, k) => out.set(k, v)));
    return out;
  }, [people, d, m]);
  const tColor = useMemo(() => new Map(d.tenants.map((t, i) => [t.id, colorOf(i)])), [d]);
  const tPlan = useMemo(() => new Map(d.tenants.map((t) => [t.id, t.plan === "base" ? "base" : "enterprise"])), [d]);
  const addBtn = <button className="sa-btn is-primary" onClick={() => setAdding(true)}><UserPlus size={16} strokeWidth={2.1} /> <span>Add user</span></button>;
  const dialog = adding && (
    <NewLoginModal
      companies={d.tenants.map((t, i) => ({ id: t.id, name: t.name, users: t.users, max: t.max_users, plan: t.plan === "base" ? "base" : "enterprise", color: colorOf(i), active: t.active }))}
      initial={co || undefined}
      onClose={() => setAdding(false)}
      onCreated={(tid) => { setAdding(false); onAdded(tid); }} />
  );
  if (!people) return (<><Head kicker="Platform console" title="Users" sub="Everyone, in every company" right={<>{tools}{addBtn}</>} /><div className="sa-loading"><span className="sa-spinner" /> Loading everyone…</div>{dialog}</>);

  const hasTime = people.some((u) => u.seconds > 0);
  const active = people.filter((u) => u.active);
  const recent = active.filter((u) => u.last_sign_in_at && Date.now() - new Date(u.last_sign_in_at).getTime() < 30 * 864e5).length;
  const never = active.filter((u) => !u.last_sign_in_at).length;
  const seatsAll = d.tenants.reduce((a, t) => a + t.max_users, 0);
  const ql = q.trim().toLowerCase();
  const rows = people.filter((u) => (!co || u.tenant_id === co) && (status === "all" || (status === "active" ? u.active : !u.active))
    && (!ql || `${personName(u)} ${u.email ?? ""} ${u.tenant} ${u.role ?? ""} ${u.department ?? ""}`.toLowerCase().includes(ql)));
  const val = (u: (typeof rows)[number]): number | string => {
    switch (sort.key) {
      case "name": return personName(u).toLowerCase();
      case "company": return u.tenant.toLowerCase();
      case "role": return (u.role ?? "").toLowerCase();
      case "signin": return u.last_sign_in_at ? new Date(u.last_sign_in_at).getTime() : 0;
      case "time": return u.seconds;
      case "changes": return u.changes;
      case "requests": return u.requests;
      case "ai": return u.ai_in + u.ai_out;
      case "cost": return costBy.get(u.id) ?? 0;
    }
  };
  rows.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  const perCo = d.tenants.map((t, i) => ({ t, n: people.filter((u) => u.tenant_id === t.id && u.active).length, col: colorOf(i) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const recentPct = active.length ? recent / active.length : 0;
  return (
    <>
      <Head kicker="Platform console" title="Users" sub={`Everyone, in every company · last ${d.days} days`} right={<>{tools}{addBtn}</>}>
        <div className="sa-kpis is-4">
          <Kpi label="People" value={active.length} sub={`${people.length - active.length} deactivated · ${active.length}/${seatsAll} seats`} meter={seatsAll ? active.length / seatsAll : 0} />
          <Kpi label="Signed in · 30 days" value={<>{recent}<small>/{active.length}</small></>} meter={recentPct} sub={`${Math.round(recentPct * 100)}% of the active people`} />
          <Kpi label="Never signed in" value={never} sub={never ? "Logins created, not used yet" : "Everyone has signed in"} tone={never ? "warn" : undefined} />
          <div className="sa-kpi">
            <span className="sa-kpi-k">By company</span>
            <span className="sa-split is-multi" aria-hidden="true">{perCo.map((x) => <i key={x.t.id} style={{ width: `${(x.n / Math.max(1, active.length)) * 100}%`, background: x.col }} />)}</span>
            <span className="sa-kpi-cos">
              {perCo.slice(0, 3).map((x) => <span key={x.t.id}><i style={{ background: x.col }} />{x.t.name} <b>{x.n}</b></span>)}
              {perCo.length > 3 && <span className="is-more">+{perCo.length - 3}</span>}
            </span>
          </div>
        </div>
      </Head>
      <Card className="sa-co-card" title={
        <span className="sa-filters">
          <span className="sa-seg sa-co-filter" role="tablist" aria-label="Show">
            {(["active", "off", "all"] as const).map((s) => (
              <button key={s} role="tab" aria-selected={status === s} className={status === s ? "is-on" : ""} onClick={() => setStatus(s)}>
                {s === "active" ? "Active" : s === "off" ? "Deactivated" : "All"}<i>{s === "active" ? active.length : s === "off" ? people.length - active.length : people.length}</i>
              </button>
            ))}
          </span>
          <span className="sa-chipsel">
            <Select size="sm" value={co} onChange={setCo} aria-label="Company" searchable
              options={[{ value: "", label: "All companies" }, ...d.tenants.map((t) => ({ value: t.id, label: t.name }))]} />
            {co && <i style={{ background: tColor.get(co) }} />}
          </span>
        </span>
      } right={<span className="sa-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, e-mail, role" /></span>}>
        <div className="sa-tablewrap">
          <table className="sa-table sa-us-table">
            <thead><tr>
              <Th k="name" sort={sort} setSort={setSort}>Person</Th>
              <Th k="company" sort={sort} setSort={setSort}>Company</Th>
              <Th k="role" sort={sort} setSort={setSort} wide>Role</Th>
              <Th k="signin" sort={sort} setSort={setSort} num>Last sign-in</Th>
              {hasTime && <Th k="time" sort={sort} setSort={setSort} num>Time in app</Th>}
              <Th k="changes" sort={sort} setSort={setSort} num>Changes</Th>
              <Th k="requests" sort={sort} setSort={setSort} num wide>Requests</Th>
              <Th k="ai" sort={sort} setSort={setSort} num>AI tokens</Th>
              <Th k="cost" sort={sort} setSort={setSort} num>Cost / mo</Th>
              <th className="is-go" aria-hidden="true" />
            </tr></thead>
            <tbody>
              {rows.map((u) => {
                const col = tColor.get(u.tenant_id) ?? "#12b57f";
                const plan = tPlan.get(u.tenant_id) ?? "enterprise";
                return (
                  <tr key={u.id} className={`is-click ${u.active ? "" : "is-off"}`} onClick={() => onOpen(u.tenant_id)} style={{ ["--row" as string]: col }}>
                    <td><PersonCell u={u} color={col} /></td>
                    <td><span className="sa-us-co"><i style={{ background: col }} /><b>{u.tenant}</b>{plan === "base" && <em className="sa-plan-pill is-base">Base</em>}</span></td>
                    <td className="is-dim is-wide"><RolePicker userId={u.id} tenantId={u.tenant_id} role={u.role} dept={u.department} onChanged={(r) => onRole(u.id, r)} /></td>
                    <td className="is-num is-dim">{u.last_sign_in_at ? fmtAgo(u.last_sign_in_at) : <span className="sa-us-never">Never</span>}</td>
                    {hasTime && <td className="is-num">{fmtDur(u.seconds)}{u.top_page && <small>mostly {pageLabel(u.top_page)}</small>}</td>}
                    <td className="is-num">{fmtNum(u.changes)}</td>
                    <td className="is-num is-wide">{fmtNum(u.requests)}</td>
                    <td className="is-num">{fmtNum(u.ai_in + u.ai_out)}</td>
                    <td className="is-num"><b>{fmtMoney(costBy.get(u.id) ?? 0, c.currency)}</b></td>
                    <td className="is-go"><ChevronRight size={16} strokeWidth={2.2} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && (
            <div className="sa-co-empty">
              <Users size={22} strokeWidth={1.7} />
              <b>{q.trim() ? "Nobody matches" : status === "off" ? "Nobody is deactivated" : "No users yet"}</b>
              {!q.trim() && status !== "off" && addBtn}
            </div>
          )}
        </div>
      </Card>
      {dialog}
    </>
  );
}

/* ---------- costs ---------- */
function Costs({ d, m, c, people, tools, onSave }: { d: Dashboard; m: CostModel; c: CostSettings; people: (TenantUserRow & { tenant_id: string; tenant: string })[] | null; tools: ReactNode; onSave: (c: CostSettings) => Promise<string | null> }) {
  const [alloc, setAlloc] = useState<Allocation>(c.allocation);
  useEffect(() => { setAlloc(c.allocation); }, [c.allocation]);
  const changeAlloc = (a: Allocation) => { setAlloc(a); void onSave({ ...c, allocation: a }); };
  const totalRev = m.tenants.reduce((a, t) => a + (t.revenue ?? 0), 0);
  // what each page costs: a company's non-AI cost spread over its pages by time
  const pageCost = new Map<string, number>();
  d.tenants.forEach((t) => {
    const tc = m.byId.get(t.id);
    const rows = d.pages.filter((p) => p.tenant_id === t.id);
    const sec = rows.reduce((a, p) => a + p.seconds, 0);
    if (!tc || !sec) return;
    rows.forEach((p) => pageCost.set(`${t.id}|${p.page}`, (tc.total - tc.ai) * (p.seconds / sec)));
  });
  const pagesAll = [...new Set(d.pages.map((p) => p.page))].sort((a, b) =>
    d.pages.filter((p) => p.page === b).reduce((s, p) => s + p.seconds, 0) - d.pages.filter((p) => p.page === a).reduce((s, p) => s + p.seconds, 0));
  const topUsers = useMemo(() => {
    if (!people) return [];
    const out: { u: TenantUserRow & { tenant: string }; v: number }[] = [];
    d.tenants.forEach((t) => userCosts(m.byId.get(t.id), people.filter((u) => u.tenant_id === t.id), d.ai.filter((a) => a.tenant_id === t.id))
      .forEach((v, id) => { const u = people.find((p) => p.id === id); if (u) out.push({ u, v }); }));
    return out.sort((a, b) => b.v - a.v).slice(0, 10);
  }, [people, d, m]);
  const lines = m.lines.filter((l) => l.amount > 0 || ["supabase", "db", "files", "egress", "ai"].includes(l.key));
  return (
    <>
      <Head kicker="Platform console" title="Costs" sub={`Monthly run-rate, from the last ${d.days} days`} right={tools} />
      <div className="sa-kpis is-4">
        <Kpi label="Total per month" value={fmtMoney(m.total, c.currency)} sub={`${fmtMoney(m.total * 12, c.currency, 0)} a year`} />
        <Kpi label="Fixed" value={fmtMoney(m.fixed, c.currency)} sub="Plan, compute, hosting, e-mail" />
        <Kpi label="Usage" value={fmtMoney(m.usage, c.currency)} sub="Above the plan's quotas" />
        <Kpi label="AI" value={fmtMoney(m.ai, c.currency)} sub={`${fmtNum(d.ai.reduce((a, r) => a + r.tin + r.tout, 0))} tokens in ${d.days} days`} />
      </div>
      <div className="sa-row sa-row-wide">
        <Card title="Cost lines" sub="Where each number comes from">
          <table className="sa-table is-plain">
            <thead><tr><th>Item</th><th>Source</th><th>Basis</th><th className="is-num">Per month</th><th className="is-num">Share</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.key}>
                  <td><span className="sa-dot" style={{ background: costColor(l.key) }} />{l.label}</td>
                  <td><Origin o={l.origin} /></td>
                  <td className="is-dim">{l.detail}</td>
                  <td className="is-num"><b>{fmtMoney(l.amount, c.currency)}</b></td>
                  <td className="is-num is-dim">{m.total ? Math.round((l.amount / m.total) * 100) : 0}%</td>
                </tr>
              ))}
              <tr className="is-total"><td>Total</td><td /><td /><td className="is-num"><b>{fmtMoney(m.total, c.currency)}</b></td><td className="is-num">100%</td></tr>
            </tbody>
          </table>
        </Card>
        <Card title="How fixed costs are split" sub="Between companies">
          <div className="sa-alloc">
            {(["usage", "storage", "activity", "seats", "equal"] as Allocation[]).map((a) => (
              <label key={a} className={`sa-radio ${alloc === a ? "is-on" : ""}`}>
                <input type="radio" name="alloc" checked={alloc === a} onChange={() => changeAlloc(a)} />
                <span><b>{allocLabel(a)}</b><small>{{
                  usage: "Half by data stored, half by activity. The fairest default.",
                  storage: "By database rows and files each company keeps.",
                  activity: m.activityBasis === "time" ? "By time spent in the app." : "By data changes (time in the app isn't measured yet).",
                  seats: "By number of users.", equal: "The same for every company.",
                }[a]}</small></span>
              </label>
            ))}
          </div>
        </Card>
      </div>

      <Card title="Cost per company" sub={totalRev > 0 ? "With revenue and margin" : "Add each company's monthly revenue in Cost sources to see margins"}>
        <div className="sa-tablewrap">
          <table className="sa-table">
            <thead><tr><th>Company</th><th className="is-num">Split key</th><th className="is-num">Fixed share</th><th className="is-num">Database</th><th className="is-num">Files</th><th className="is-num">Transfer</th><th className="is-num">AI</th><th className="is-num">Total</th><th className="is-num">Per user</th><th className="is-num">Revenue</th><th className="is-num">Margin</th></tr></thead>
            <tbody>
              {[...m.tenants].sort((a, b) => b.total - a.total).map((t) => (
                <tr key={t.id}>
                  <td><b>{t.name}</b></td>
                  <td className="is-num is-dim">{Math.round(t.weight * 100)}%</td>
                  <td className="is-num">{fmtMoney(t.fixed, c.currency)}</td>
                  <td className="is-num">{fmtMoney(t.db, c.currency)}</td>
                  <td className="is-num">{fmtMoney(t.files, c.currency)}</td>
                  <td className="is-num">{fmtMoney(t.egress + t.mau, c.currency)}</td>
                  <td className="is-num">{fmtMoney(t.ai, c.currency)}</td>
                  <td className="is-num"><b>{fmtMoney(t.total, c.currency)}</b></td>
                  <td className="is-num">{fmtMoney(t.perUser, c.currency)}</td>
                  <td className="is-num">{t.revenue == null ? <span className="is-dim">—</span> : fmtMoney(t.revenue, c.currency)}</td>
                  <td className={`is-num ${t.margin != null && t.margin < 0 ? "is-bad" : t.margin != null ? "is-good" : ""}`}>{t.margin == null ? <span className="is-dim">—</span> : `${fmtMoney(t.margin, c.currency)} · ${Math.round((t.margin / (t.revenue || 1)) * 100)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="sa-row">
        <Card title="Cost per page" sub="Each company's cost (without AI), spread over its pages by time spent">
          {pageCost.size ? (
            <Heat rows={pagesAll.map((p) => ({ key: p, label: pageLabel(p) }))} cols={d.tenants.filter((t) => d.pages.some((p) => p.tenant_id === t.id)).map((t) => ({ key: t.id, label: t.name }))}
              value={(p, t) => pageCost.get(`${t}|${p}`) ?? 0} fmt={(v) => fmtMoney(v, c.currency)} />
          ) : <Empty>Needs time-in-app data, which starts with this release.</Empty>}
        </Card>
        <Card title="Most expensive users" sub="Their share of the company's cost, plus their own AI">
          {!people ? <div className="sa-loading is-sm"><span className="sa-spinner" /> Loading…</div> : (
            <HBars fmt={(v) => fmtMoney(v, c.currency)} rows={topUsers.map(({ u, v }) => ({ key: u.id, label: personName(u), sub: u.tenant, value: v, color: "#12b57f" }))} />
          )}
        </Card>
      </div>
    </>
  );
}

/* ---------- usage ---------- */
function Usage({ d, c, tools }: { d: Dashboard; c: CostSettings; tools: ReactNode }) {
  const days = dayList(d.since, d.days);
  const hasTime = d.daily.some((r) => r.seconds > 0);
  const usersSeries = activitySeries(d, "users", days);
  const byPage = Object.values(d.pages.reduce<Record<string, { page: string; visits: number; seconds: number; requests: number; bytes: number; users: number }>>((a, p) => {
    const r = (a[p.page] ??= { page: p.page, visits: 0, seconds: 0, requests: 0, bytes: 0, users: 0 });
    r.visits += p.visits; r.seconds += p.seconds; r.requests += p.requests; r.bytes += p.bytes; r.users += p.users;
    return a;
  }, {})).sort((a, b) => b.seconds - a.seconds);
  const pageTenant = new Map(d.pages.map((p) => [`${p.page}|${p.tenant_id}`, p.seconds]));
  const aiRows = d.ai.map((r) => ({ ...r, cost: aiCost(r.model, r.tin, r.tout), tenant: d.tenants.find((t) => t.id === r.tenant_id)?.name ?? "—" }));
  return (
    <>
      <Head kicker="Platform console" title="Usage" sub={`What people do in the app · last ${d.days} days`} right={tools} />
      {!hasTime && <Note>Page time, requests and transfer start being recorded with this release, as people use the app.</Note>}
      <div className="sa-row sa-row-wide">
        <Card title="People using the app" sub="Distinct users per day, by company">
          <TimeChart days={days} series={usersSeries} fmt={fmtNum} />
          <Legend items={usersSeries.map((s) => ({ key: s.key, label: s.label, color: s.color }))} />
        </Card>
        <Card title="Data changes" sub="Records created, edited, imported">
          <TimeChart days={days} series={activitySeries(d, "changes", days)} fmt={fmtNum} />
        </Card>
      </div>
      <Card title="Pages" sub="All companies">
        <div className="sa-tablewrap">
          <table className="sa-table">
            <thead><tr><th>Page</th><th className="is-num">Time</th><th className="is-num">Visits</th><th className="is-num">Avg. visit</th><th className="is-num">Requests</th><th className="is-num">Transfer</th><th className="is-num">Requests / visit</th></tr></thead>
            <tbody>
              {byPage.map((p) => (
                <tr key={p.page}>
                  <td><b>{pageLabel(p.page)}</b></td>
                  <td className="is-num">{fmtDur(p.seconds)}</td>
                  <td className="is-num">{fmtNum(p.visits)}</td>
                  <td className="is-num">{fmtDur(p.visits ? p.seconds / p.visits : 0)}</td>
                  <td className="is-num">{fmtNum(p.requests)}</td>
                  <td className="is-num">{fmtBytes(p.bytes)}</td>
                  <td className="is-num">{p.visits ? (p.requests / p.visits).toFixed(1) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!byPage.length && <Empty>No page visits recorded yet.</Empty>}
        </div>
      </Card>
      <div className="sa-row">
        <Card title="Time per page and company">
          <Heat rows={byPage.map((p) => ({ key: p.page, label: pageLabel(p.page) }))} cols={d.tenants.filter((t) => d.pages.some((p) => p.tenant_id === t.id)).map((t) => ({ key: t.id, label: t.name }))}
            value={(p, t) => pageTenant.get(`${p}|${t}`) ?? 0} fmt={fmtDur} />
        </Card>
        <Card title="AI" sub="Calls to Claude, by company and feature">
          {aiRows.length ? (
            <table className="sa-table is-plain">
              <thead><tr><th>Company</th><th>Feature · model</th><th className="is-num">Calls</th><th className="is-num">Tokens</th><th className="is-num">Cost</th></tr></thead>
              <tbody>{aiRows.map((r, i) => (
                <tr key={i}><td>{r.tenant}</td><td className="is-dim">{r.feature.replace(/_/g, " ")} · {r.model}</td><td className="is-num">{r.calls}</td><td className="is-num">{fmtNum(r.tin + r.tout)}</td><td className="is-num">{fmtMoney(r.cost, c.currency)}</td></tr>
              ))}</tbody>
            </table>
          ) : <Empty>No AI calls in this period. Every call (proposal templates, contract reading, marketing writer) is logged from now on.</Empty>}
        </Card>
      </div>
    </>
  );
}

/* ---------- data & storage ---------- */
function DataView({ d, tools, onSnapshot, busy }: { d: Dashboard; tools: ReactNode; onSnapshot: () => void; busy: boolean }) {
  const allocated = d.tenants.reduce((a, t) => a + t.db_bytes, 0);
  const shared = d.unassigned?.db_bytes ?? 0;
  const system = Math.max(0, d.db_bytes - allocated - shared);
  const histDays = [...new Set(d.storage_history.map((r) => r.day))].sort();
  const histSeries: Series[] = d.tenants.map((t, i) => ({
    key: t.id, label: t.name, color: colorOf(i),
    values: histDays.map((day) => d.storage_history.filter((r) => r.day === day && r.tenant_id === t.id).reduce((a, r) => a + (r.db_bytes ?? 0) + (r.file_bytes ?? 0), 0)),
  }));
  return (
    <>
      <Head kicker="Platform console" title="Data & storage" sub={`Snapshot of ${d.snapshot_day ?? "—"} · taken every night at 03:15 UTC`}
        right={<>{tools}<button className="sa-btn is-primary" onClick={onSnapshot} disabled={busy}><RefreshCw size={15} strokeWidth={2.2} className={busy ? "sa-spin" : ""} /> <span>{busy ? "Measuring…" : "Measure now"}</span></button></>} />
      <div className="sa-kpis is-4">
        <Kpi label="Database" value={fmtBytes(d.db_bytes)} sub="Whole database on disk" />
        <Kpi label="Companies' data" value={fmtBytes(allocated)} sub={`${Math.round((allocated / Math.max(1, d.db_bytes)) * 100)}% of the database`} />
        <Kpi label="Shared & backups" value={fmtBytes(shared)} sub="Tables without a company (backups, catalogues)" />
        <Kpi label="System" value={fmtBytes(system)} sub="Auth, storage index, Postgres itself" />
      </div>
      <div className="sa-row sa-row-wide">
        <Card title="Storage over time" sub="Database + files per company (one point per daily snapshot)">
          <TimeChart days={histDays.length ? histDays : [d.snapshot_day ?? new Date().toISOString().slice(0, 10)]} series={histSeries} fmt={fmtBytes} />
          <Legend items={histSeries.map((s) => ({ key: s.key, label: s.label, color: s.color }))} />
        </Card>
        <Card title="By company">
          <HBars fmt={fmtBytes} rows={[...d.tenants].sort((a, b) => (b.db_bytes + b.file_bytes) - (a.db_bytes + a.file_bytes)).map((t) => ({
            key: t.id, label: t.name, sub: `${fmtNum(t.db_rows)} rows · ${fmtNum(t.file_count)} files`, value: t.db_bytes + t.file_bytes,
            parts: [{ value: t.db_bytes, color: "#3b82f6" }, { value: t.file_bytes, color: "#8b5cf6" }],
          }))} />
          <Legend items={[{ key: "d", label: "Database", color: "#3b82f6" }, { key: "f", label: "Files", color: "#8b5cf6" }]} />
        </Card>
      </div>
      <Card title="Biggest tables" sub="All companies together · open a company for its own tables">
        <HBars fmt={fmtBytes} rows={d.tables_top.map((t) => ({ key: t.name, label: <code>{t.name}</code>, sub: `${fmtNum(t.rows)} rows`, value: t.bytes, color: /bk|backup|dupes/i.test(t.name) ? "#f59e0b" : "#3b82f6" }))} />
        {d.tables_top.some((t) => /bk|backup|dupes/i.test(t.name)) && <Note>Yellow tables are backups from data fixes. They still take disk space and could be dropped once they're no longer needed.</Note>}
      </Card>
    </>
  );
}

/* ---------- cost sources ---------- */
export const PROVIDERS: Record<Provider, { name: string; what: string; secrets: { key: string; note: string }[]; where: string; url: string }> = {
  supabase: {
    name: "Supabase", what: "Plan, every project in the organization and its compute add-on, with their prices",
    secrets: [{ key: "SB_MANAGEMENT_TOKEN", note: "a personal access token (names can't start with SUPABASE_)" }],
    where: "supabase.com → Account → Access tokens", url: "https://supabase.com/dashboard/account/tokens",
  },
  anthropic: {
    name: "Anthropic", what: "What Claude really cost, per day and model (Cost API)",
    secrets: [{ key: "ANTHROPIC_ADMIN_KEY", note: "an Admin key, sk-ant-admin…" }, { key: "ANTHROPIC_WORKSPACE_ID", note: "optional: only one workspace" }],
    where: "console.anthropic.com → Settings → Admin keys", url: "https://console.anthropic.com/settings/admin-keys",
  },
  vercel: {
    name: "Vercel", what: "Hosting charges, per day and service (billing API)",
    secrets: [{ key: "VERCEL_TOKEN", note: "an access token" }, { key: "VERCEL_TEAM_ID", note: "if the project is in a team" }, { key: "VERCEL_PROJECT", note: "optional: only this project" }],
    where: "vercel.com → Account settings → Tokens", url: "https://vercel.com/account/tokens",
  },
  resend: {
    name: "Resend", what: "E-mails sent by this app (Resend has no billing API: the plan follows the volume)",
    secrets: [{ key: "RESEND_API_KEY", note: "a full-access key" }],
    where: "resend.com → API Keys", url: "https://resend.com/api-keys",
  },
};
const ORIGIN_LABEL: Record<CostOrigin, string> = { live: "Live API", measured: "Measured", estimate: "Estimate", missing: "Not connected" };
export const Origin = ({ o }: { o: CostOrigin }) => <span className={`sa-origin is-${o}`}>{ORIGIN_LABEL[o]}</span>;

function SourcesView({ d, c, k, m, syncing, onSync, onSave }: { d: Dashboard; c: CostSettings; k: CostsData | null; m: CostModel | null; syncing: boolean; onSync: () => void; onSave: (c: CostSettings) => Promise<string | null> }) {
  const [rev, setRev] = useState<Record<string, number>>(c.revenue);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setRev(c.revenue); }, [c.revenue]);
  const dirty = JSON.stringify(rev) !== JSON.stringify(c.revenue);
  const saveRev = async () => {
    setBusy(true);
    const e = await onSave({ ...c, revenue: rev });
    setBusy(false);
    setMsg(e ? { ok: false, t: e } : { ok: true, t: "Saved." });
  };
  const byP = (p: Provider): CostSource | undefined => k?.sources.find((s) => s.provider === p);
  const lastSync = k?.sources.map((s) => s.synced_at).filter(Boolean).sort().pop() ?? null;
  const ref = (() => { try { return new URL(import.meta.env.VITE_SUPABASE_URL as string).hostname.split(".")[0]; } catch { return ""; } })();
  return (
    <>
      <Head kicker="Platform console" title="Cost sources" sub={`Every cost comes from the provider's own API or from the database. Last refreshed ${fmtAgo(lastSync).toLowerCase()}, then every 6 hours.`}
        right={<button className="sa-btn is-primary" onClick={onSync} disabled={syncing}><RefreshCw size={15} strokeWidth={2.2} className={syncing ? "sa-spin" : ""} /> <span>{syncing ? "Asking the providers…" : "Refresh now"}</span></button>} />
      <div className="sa-sources">
        {(Object.keys(PROVIDERS) as Provider[]).map((p) => {
          const info = PROVIDERS[p];
          const src = byP(p);
          const st = src?.status ?? "missing";
          const line = m?.lines.find((l) => l.provider === p);
          return (
            <section key={p} className={`sa-card sa-source is-${st}`}>
              <div className="sa-source-h">
                <span className="sa-source-name">{info.name}</span>
                <span className={`sa-pill is-${st}`}>
                  {st === "ok" ? <CheckCircle2 size={13} /> : st === "error" ? <AlertTriangle size={13} /> : <CircleDashed size={13} />}
                  {st === "ok" ? "Connected" : st === "error" ? "Error" : "Not connected"}
                </span>
              </div>
              <p className="sa-source-what">{info.what}</p>
              {line && st === "ok" && <div className="sa-source-amt"><b>{fmtMoney(line.amount, c.currency)}</b><span>per month for this app</span></div>}
              {src?.message && <p className={`sa-source-msg ${st === "error" ? "is-bad" : ""}`}>{src.message}</p>}
              {p === "supabase" && st === "ok" && Array.isArray(src?.monthly?.projects) && (
                <table className="sa-table is-plain is-mini">
                  <thead><tr><th>Project</th><th>Compute</th><th className="is-num">Per month</th></tr></thead>
                  <tbody>{(src!.monthly.projects as { ref: string; name: string; compute: string; computeUsd: number; addonsUsd: number }[]).map((x) => (
                    <tr key={x.ref}><td>{x.name}{x.ref === ref && <span className="sa-tag is-on">this app</span>}</td><td className="is-dim">{x.compute}</td><td className="is-num">{fmtMoney(x.computeUsd + x.addonsUsd, c.currency)}</td></tr>
                  ))}</tbody>
                </table>
              )}
              {p === "supabase" && st === "ok" && (
                <p className="sa-source-msg">Organization: {fmtMoney(Number(src!.monthly.org_total_usd) || 0, c.currency)}/month ({String(src!.monthly.plan)} plan {fmtMoney(Number(src!.monthly.plan_usd) || 0, c.currency)}, less {fmtMoney(Number(src!.monthly.credits_usd) || 0, c.currency)} compute credits).</p>
              )}
              {st !== "ok" && (
                <div className="sa-source-how">
                  <span>To connect: in <b>Supabase → Edge Functions → Secrets</b>, add</span>
                  <ul>{info.secrets.map((x) => <li key={x.key}><code>{x.key}</code> {x.note}</li>)}</ul>
                  <a href={info.url} target="_blank" rel="noreferrer">Get it at {info.where} <ArrowUpRight size={12} /></a>
                  <span className="sa-source-then">Then press <b>Refresh now</b>.</span>
                </div>
              )}
              {src?.synced_at && <span className="sa-source-at">Checked {fmtAgo(src.synced_at).toLowerCase()}</span>}
            </section>
          );
        })}
        <section className="sa-card sa-source is-ok">
          <div className="sa-source-h"><span className="sa-source-name">Your database</span><span className="sa-pill is-ok"><CheckCircle2 size={13} /> Built in</span></div>
          <p className="sa-source-what">Size of every company's data and files, users, page time, requests and transfer: measured inside the app and the database.</p>
          <div className="sa-source-amt"><b>{fmtBytes(d.db_bytes + d.file_bytes)}</b><span>stored · {d.mau} monthly users</span></div>
          <span className="sa-source-at">Storage measured {d.snapshot_day ?? "—"} · nightly at 03:15 UTC</span>
        </section>
      </div>

      <Card title="Revenue per company" sub="Optional. What each company pays you per month, the one figure no API has, used for margins"
        right={<button className="sa-btn is-primary" onClick={() => void saveRev()} disabled={!dirty || busy}>{busy ? "Saving…" : "Save"}</button>}>
        {msg && <div className={`sa-alert ${msg.ok ? "is-ok" : ""}`}>{msg.t}</div>}
        <div className="sa-form is-3">
          {d.tenants.map((t) => (
            <label key={t.id} className="sa-nf">
              <span>{t.name}</span>
              <span className="sa-nf-in"><i>{c.currency}</i><NumInput type="number" min={0} value={rev[t.id] ?? 0} onChange={(e) => { setRev({ ...rev, [t.id]: Number(e.target.value) }); setMsg(null); }} /><i>/ month</i></span>
              <small>{t.users} users</small>
            </label>
          ))}
        </div>
      </Card>
    </>
  );
}
