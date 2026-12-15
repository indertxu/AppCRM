/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode, MouseEvent as ReactMouseEvent, DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { PageCover, PageLoader } from "../../framework/AppLayout";
import { supabase } from "../../api/supabase";
import { inBillingMonth, periodOf, billingWindow, type Cutoffs } from "../calendar/billingPeriods";
import {
  mapClientRole, sortRoles, roleColor, roleLinesOfRow, resolvedLinesOf, legacyRoleMap, resolveRoleKey, roleKeyOf,
  roleNameOf, roleCounts, rateOn, totalDiscountOf, parseHolds, type ClientRole, type RoleLine, type HoldPeriod,
} from "../clients/clientsTypes";
import CalendarSettingsModal, { type WorkTypeDef, type Targets, type CapValue } from "../calendar/CalendarSettingsModal";
import UserTargetModal, { type UserTarget } from "./UserTargetModal";
import DatePicker from "../../framework/DatePicker";
import BacklogPanel from "./BacklogPanel";
import SavedDaysModal from "./SavedDaysModal";
import BonusPanel from "./BonusPanel";
import ConsultantModal from "./ConsultantModal";
import BillingPanel, { BILL_VIEWS, type BillView } from "./BillingPanel";
import LicenseBilling, { LIC_VIEWS, type LicView } from "./LicenseBilling";
import IncomingPanel from "./IncomingPanel";
import { PageSecurity } from "../settings/PageAccessModal";
import HandoffAlertsSettings from "./HandoffAlertsSettings";
import { useMgmtAccess, type Level } from "./mgmtAccess";
import { useInactiveIds } from "../../framework/peopleStatus";
import { ClientLogo } from "../clients/ClientWorkspace";
import { Menu, FolderArt, FileArt, Ic, type MenuItem } from "../clients/ClientExplorer";
import "./ManagementPage.css";
import "./MgmtModern.css";
import "./MgmtRelief.css";
import MgPeriodPicker, { useSegSlider } from "./MgPeriodPicker";
import { useNavSection, useDepartments, usePageAccess, type Department } from "../../framework/pageAccess";
import { useHomeLink } from "../../framework/homeLink";

import { PicOr } from "../../framework/avatars";
const MONTHS_FULL = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

type Scope = "week" | "month" | "year" | "all" | "custom";

interface Entry {
  id: string;
  userId: string;
  projectId: string;
  date: string;
  billable: number;
  status: string;
  line: string;
  typeId: string;
  durationDays: number;
  /** Clock minutes the entry occupies, for capacity against the working day. */
  durationMin: number;
  billingPeriod: string | null;
}
interface Proj {
  id: string;
  clientId: string;
  typeId: string;
  kickoff: string;
  /** The roles sold on the project: days, rate and discount for each. */
  lines: RoleLine[];
  /** € off the whole project ("total" discount), 0 when none. */
  totalDiscount: number;
  status: string;
  /** When a closed project ended. */
  endDate: string;
  /** Its pauses (on hold): not counted in its length. */
  holds: HoldPeriod[];
  taxed: boolean;
  taxRate: number;
  /** Days the client has to pay each invoice (the project's term; 0 = the company default). */
  paymentDays: number;
  legalName: string;
  vat: string;
  address: any;
  contacts: any[];
  team: { userId?: string; role?: string }[];
}
interface Row {
  userId: string;
  name: string;
  daysDone: number;
  /** Split by how the service bills, since a day and an hour are not the same. */
  hoursDone: number;
  hoursPlanned: number;
  daysPlanned: number;
amountDone: number;
  amountPlanned: number;
  connDays: number;
  connAmount: number;
  byProject: Record<string, {
    rateKind: string; rate: number;
    daysDone: number; daysPlanned: number;
    hoursDone: number; hoursPlanned: number;
    amountDone: number; amountPlanned: number;
  }>;
}

function startOfWeek(input: Date): Date {
  const d = new Date(input);
  const day = d.getDay();
  d.setDate(d.getDate() + ((day === 0 ? -6 : 1) - day));
  d.setHours(0, 0, 0, 0);
  return d;
}
function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
function toISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** Mon-Fri days between two ISO dates, inclusive. Drives prorated targets. */
function businessDays(fromIso: string, toIso: string): number {
  if (!fromIso || !toIso) return 0;
  const a = new Date(`${fromIso}T00:00:00`);
  const b = new Date(`${toIso}T00:00:00`);
  if (b < a) return 0;
  let n = 0;
  for (const d = new Date(a); d <= b; d.setDate(d.getDate() + 1)) {
    const w = d.getDay();
    if (w !== 0 && w !== 6) n += 1;
  }
  return n;
}

/** Dates the Team tab needs: the period on screen plus two months each side. */
function windowFor(anchor: Date, scope: string): [string, string] | null {
  if (scope === "all") return null;
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const span = scope === "year" ? 12 : scope === "custom" ? 6 : 2;
  const from = new Date(anchor.getFullYear(), anchor.getMonth() - span, 1);
  const to = new Date(anchor.getFullYear(), anchor.getMonth() + span + 1, 0);
  return [iso(from), iso(to)];
}

/** Pages through the rows: a plain select stops at a thousand. */
async function fetchEntriesUncached(range: [string, string] | null): Promise<any[]> {
  const cols = "id, user_id, project_id, entry_date, billable, status, billing_line, role_id, work_type_id, start_min, end_min, billing_period";
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    let q = supabase.from("calendar_entries").select(cols)
      .order("entry_date", { ascending: true }).range(from, from + 999);
    if (range) q = q.gte("entry_date", range[0]).lte("entry_date", range[1]);
    const { data: page, error } = await q;
    if (error) { console.error("[mg] loading entries failed:", error.message); break; }
    out.push(...(page ?? []));
    if (!page || page.length < 1000) break;
  }
  return out;
}

/** The full-history fetch (range === null), used by Backlog/Billing/Bonus, is
 *  the slow one. It doesn't change while you flip between tabs, so cache it for
 *  a short window: the first jump pays for it, later jumps are instant. Team
 *  always passes a range, so it never touches this cache. */
let _allEntriesCache: { at: number; rows: any[] } | null = null;
let _allEntriesInFlight: Promise<any[]> | null = null;
const ALL_ENTRIES_TTL = 60_000;
export function invalidateEntriesCache() { _allEntriesCache = null; _allEntriesInFlight = null; }

async function fetchEntries(range: [string, string] | null): Promise<any[]> {
  if (range) return fetchEntriesUncached(range);
  const now = Date.now();
  if (_allEntriesCache && now - _allEntriesCache.at < ALL_ENTRIES_TTL) return _allEntriesCache.rows;
  if (_allEntriesInFlight) return _allEntriesInFlight;
  _allEntriesInFlight = fetchEntriesUncached(null).then((rows) => {
    _allEntriesCache = { at: Date.now(), rows };
    _allEntriesInFlight = null;
    return rows;
  }).catch((e) => { _allEntriesInFlight = null; throw e; });
  return _allEntriesInFlight;
}

/**
 * Management's loading states use the app-wide cube loader. The full one
 * covers the page area (rail stays visible) and fades out; the subtle one
 * sits over the backlog panel while the long history loads.
 */
function LoadingOverlay({ subtle = false, show = true }: { subtle?: boolean; show?: boolean }) {
  if (!subtle) return <PageCover show={show} label="Crunching the numbers" />;
  return (
    <div className="mg-loading is-subtle" role="status" aria-live="polite">
      <div className="mg-loading-card is-cube">
        <PageLoader fill={false} size={92} label="Loading the full history" />
      </div>
    </div>
  );
}

/* ===================================================================
   Team tab building blocks. Presentation only: every figure they show
   is computed inside ManagementPage exactly as before.
   =================================================================== */

const tmVars = (o: Record<string, string | number>) => o as CSSProperties;
const tmReduced = () =>
  typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const tmHue = (s: string) => {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
};
const tmInitials = (name: string) =>
  name.split(" ").filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";

/** Eased count-up: from zero on mount, then glides between values when the period changes. */
function useTmCount(target: number, ms = 1100) {
  const [value, setValue] = useState(() => (tmReduced() ? target : 0));
  const from = useRef(value);
  useEffect(() => {
    if (tmReduced()) { from.current = target; setValue(target); return; }
    let raf = 0;
    const start = from.current;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      const e = p === 1 ? 1 : 1 - Math.pow(2, -10 * p);
      const cur = start + (target - start) * e;
      from.current = cur;
      setValue(cur);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return value;
}
function TmCount({ value, format }: { value: number; format: (n: number) => string }) {
  return <>{format(useTmCount(value))}</>;
}

/** Flips true just after mount so arcs have a zero state to sweep from. */
function useTmArmed(ms: number) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setArmed(true), tmReduced() ? 0 : ms);
    return () => window.clearTimeout(t);
  }, [ms]);
  return armed;
}

/** One pointer handler drives every spotlight and tilt on the Team tab. */
function tmSpotlight(e: ReactPointerEvent<HTMLElement>) {
  if (e.pointerType !== "mouse") return;
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-spot]");
  if (!el) return;
  const r = el.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  el.style.setProperty("--mx", `${x}px`);
  el.style.setProperty("--my", `${y}px`);
  if (el.dataset.spot === "tilt") {
    el.style.setProperty("--ry", `${(x / r.width - 0.5) * 6}deg`);
    el.style.setProperty("--rx", `${(0.5 - y / r.height) * 6}deg`);
  }
}

const TM_ICON = {
  days: "M8 3v3M16 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM9 14l2 2 4-4",
  money: "M12 3v18M16.5 6.5H10a3 3 0 0 0 0 6h4a3 3 0 0 1 0 6H7",
  swap: "M16 3l4 4-4 4M4 7h16M8 21l-4-4 4-4M20 17H4",
  arrow: "M5 12h14M13 6l6 6-6 6",
  team: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM22 19v-1a4 4 0 0 0-3-3.87M16 3.13a3.5 3.5 0 0 1 0 6.75",
  rate: "M4 19V9M10 19V5M16 19v-7M22 19H2",
  sliders: "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4",
};
function TmIcon({ d, w = 2 }: { d: string; w?: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/* ---------- Team headline v3: one raised strip cut into four; each part is a button ---------- */
type TsPerson = { name: string; tone: TmTone; rate: number; id?: string };
const tsFirst = (n: string) => n.split(" ")[0] || n;
/**
 * Days delivered · Value · On target · Avg day rate in one strip, two lines each.
 * A click on a part swaps its figure for its detail: the delivered / planned split
 * against the goal, who is below / met / high, each consultant's day rate.
 */
function TeamStrip({ days, money, fmtD, fmtM, people, tones, targeted, rate, daysPer, each }: {
  days: { done: number; planned: number; goal: number; proj: number };
  money: { done: number; planned: number; goal: number; proj: number };
  fmtD: (n: number) => string; fmtM: (n: number) => string;
  people: TsPerson[]; tones: Record<TmTone, number>; targeted: number;
  rate: number; daysPer: number; each: number;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const armed = useTmArmed(300);
  const flip = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const metric = (key: string, tone: "pine" | "lime", label: string, unit: string, m: typeof days, fmt: (n: number) => string) => {
    const sp = unit === "\u20ac" ? " " : "";
    const pct = m.goal > 0 ? (m.done / m.goal) * 100 : 0;
    const scale = Math.max(m.done + m.planned, m.goal, 0.0001);
    const doneW = Math.min(100, (m.done / scale) * 100);
    const planW = Math.min(100 - doneW, (m.planned / scale) * 100);
    const goalAt = m.goal > 0 ? Math.min(99, (m.goal / scale) * 100) : -1;
    const isOpen = !!open[key];
    return (
      <button type="button" className={`mts-cell is-${tone} ${isOpen ? "is-open" : ""}`} onClick={() => flip(key)} aria-pressed={isOpen}
        title={isOpen ? "Show the figure" : "Show delivered and planned against the goal"}>
        <span className="mts-top"><span className="mts-label">{label}</span>
          <span className={`mts-pill ${pct >= 100 ? "is-over" : ""}`}>{m.goal > 0 ? `${Math.round(pct)}% of goal` : "No goal set"}</span></span>
        {!isOpen ? (
          <span className="mts-main">
            <b className="mts-fig"><TmCount value={m.done} format={fmt} /><em>{sp}{unit}</em></b>
            {m.goal > 0 && <span className="mts-of">of {fmt(m.goal)}{sp}{unit}</span>}
            <span className="mts-groove"><i className="mts-done" style={{ width: `${armed ? Math.min(100, pct) : 0}%` }} /></span>
          </span>
        ) : (
          <span className="mts-detail">
            <span className="mts-groove is-wide">
              <i className="mts-done" style={{ width: `${doneW}%` }} />
              <i className="mts-plan" style={{ left: `${doneW}%`, width: `${planW}%` }} />
              {goalAt >= 0 && <i className="mts-goal" style={{ left: `${goalAt}%` }} />}
            </span>
            <span className="mts-legend">
              <span><b>{fmt(m.done)}{sp}{unit}</b><span className="mts-w"> delivered</span></span>
              <span className="is-plan"><b>+{fmt(m.planned)}{sp}{unit}</b> planned</span>
              {m.goal > 0 && <span className="is-end"><b>{Math.round(m.proj)}%</b> with planned</span>}
            </span>
          </span>
        )}
      </button>
    );
  };
  const below = people.filter((p) => p.tone === "red"), met = people.filter((p) => p.tone === "green"), high = people.filter((p) => p.tone === "purple");
  const names = (xs: TsPerson[]) => (xs.length ? xs.map((p) => tsFirst(p.name)).join(", ") : "nobody");
  const rates = people.filter((p) => p.rate > 0).sort((a, b) => b.rate - a.rate);
  const okCount = tones.green + tones.purple;
  return (
    <div className="mts">
      {metric("days", "pine", "Days delivered", "d", days, fmtD)}
      {metric("money", "lime", "Value", "\u20ac", money, fmtM)}

      <button type="button" className={`mts-cell is-white ${open.target ? "is-open" : ""}`} onClick={() => flip("target")} aria-pressed={!!open.target} title={open.target ? "Show the count" : "Show who is where"}>
        <span className="mts-top"><span className="mts-label">On target</span>
          {targeted > 0 && <span className={`mts-pill ${tones.red ? "is-red" : "is-green"}`}>{tones.red ? `${tones.red} below` : "All on target"}</span>}</span>
        {!open.target ? (
          <span className="mts-main">
            <b className="mts-fig"><TmCount value={okCount} format={(n) => Math.round(n).toLocaleString()} /><em> / {targeted || people.length}</em></b>
            <span className="mts-beads">
              {people.slice(0, 6).map((p, i) => <i key={i} className={`tone-${p.tone}`} title={`${p.name} · ${TM_STATUS[p.tone]}`}><PicOr id={p.id} name={p.name}>{tmInitials(p.name)}</PicOr></i>)}
              {people.length > 6 && <i className="is-more">+{people.length - 6}</i>}
            </span>
          </span>
        ) : (
          <span className="mts-who">
            <span><b className="tone-red">Below</b> {names(below)}</span>
            <span><b className="tone-green">Met</b> {names(met)} <b className="tone-purple">High</b> {names(high)}</span>
          </span>
        )}
      </button>

      <button type="button" className={`mts-cell is-white ${open.rate ? "is-open" : ""}`} onClick={() => flip("rate")} aria-pressed={!!open.rate} title={open.rate ? "Show the team's rate" : "Show each consultant's rate"}>
        <span className="mts-top"><span className="mts-label">Avg day rate</span><span className="mts-note">{(+daysPer.toFixed(1)).toLocaleString()}d per consultant</span></span>
        {!open.rate ? (
          <span className="mts-main">
            <b className="mts-fig"><TmCount value={rate} format={(n) => Math.round(n).toLocaleString()} /><em> {"\u20ac"}/day</em></b>
            <span className="mts-each"><b>{Math.round(each).toLocaleString()} {"\u20ac"}</b> each</span>
          </span>
        ) : (
          <span className="mts-rates">
            {rates.length ? rates.slice(0, 2).map((p, i) => (
              <span key={i}><span>{p.name}</span><b className={p.rate >= rate ? "is-up" : ""}>{Math.round(p.rate).toLocaleString()} {"\u20ac"}/day</b></span>
            )) : <span><span>No days delivered yet</span></span>}
          </span>
        )}
      </button>
    </div>
  );
}

type TmTone = "none" | "red" | "green" | "purple";
const tmTone = (goalMin: number, goalHigh: number, done: number): TmTone =>
  goalMin <= 0 ? "none" : done < goalMin ? "red" : goalHigh > 0 && done >= goalHigh ? "purple" : "green";
const TM_STATUS: Record<TmTone, string> = {
  none: "No targets", red: "Below minimum", green: "Minimum met", purple: "High tier",
};


/** One target bar on a consultant card: fill, min and high ticks, and the share of the minimum. */
function TeamMetric({
  label, unit, done, planned, min, high, tone, pct, format,
}: {
  label: string; unit: string; done: number; planned: number; min: number; high: number;
  tone: TmTone; pct: number | null; format: (n: number) => string;
}) {
  // Scale covers realized + planned, so the planned stretch always fits on the bar.
  const scale = Math.max(high, min, done + planned, 1) * 1.04;
  const at = (n: number) => Math.min(97, Math.max(3, (n / scale) * 100));
  const fillPct = Math.min(100, (done / scale) * 100);
  const planPct = Math.min(100 - fillPct, (planned / scale) * 100);
  const withPlan = min > 0 ? ((done + planned) / min) * 100 : null;
  const mark = (n: number) => (unit === "d" ? (Number.isInteger(n) ? String(n) : n.toFixed(1)) : n.toLocaleString());
  const u = unit === "d" ? "d" : " €";
  return (
    <div className={`tm-metric tone-${tone}`}>
      <div className="tm-metric-h">
        <span className="tm-metric-l">{label}<b className="tm-metric-n"><TmCount value={done} format={format} /><em>{u}</em></b></span>
        <span className="tm-metric-agg">
          {planned > 0.005 && (
            <span className="tm-plan-v" title={withPlan !== null ? `${Math.round(withPlan)}% of minimum once the planned days are realized` : "Planned, not yet realized"}>
              +{format(planned)}{u} planned
            </span>
          )}
          <span className="tm-metric-tot" title="Delivered + planned">Total <b><TmCount value={done + planned} format={format} />{u}</b></span>
        </span>
      </div>
      <div className="tm-track">
        {/* one pill that sits inside the groove (rounded at both ends), holding the delivered part and the planned stretch */}
        {fillPct + planPct > 0 && (
          <span className="mgtm-bar" style={{ width: `calc((100% - 4px) * ${((fillPct + planPct) / 100).toFixed(4)})` }}>
            <span className="tm-fill" style={{ width: `${(fillPct / (fillPct + planPct)) * 100}%` }} />
            {planned > 0.005 && <span className="tm-plan" style={{ left: `${(fillPct / (fillPct + planPct)) * 100}%`, right: 0 }} />}
          </span>
        )}
        {min > 0 && <span className={`tm-tick ${done >= min ? "is-hit" : ""}`} style={{ left: `${at(min)}%` }} />}
        {high > 0 && <span className={`tm-tick is-high ${done >= high ? "is-hit" : ""}`} style={{ left: `${at(high)}%` }} />}
      </div>
      <div className="tm-metric-f">
        <span className="tm-pct">{pct === null ? "No target" : `${Math.round(pct)}% of minimum`}</span>
        {(min > 0 || high > 0) && (
          <span className="tm-marks">
            {min > 0 && <span>Min <b>{mark(min)}{u}</b></span>}
            {high > 0 && <span className="is-high">High <b>{mark(high)}{u}</b></span>}
          </span>
        )}
      </div>
    </div>
  );
}

/** A consultant row on the Team tab. The whole row opens the detail modal; the sliders button opens their targets. */
function TeamCard({
  index, userId, name, projectCount, daysDone, amountDone, daysPlanned, amountPlanned, goals, onOpen,
}: {
  index: number; userId?: string; name: string; projectCount: number; daysDone: number; amountDone: number;
  daysPlanned: number; amountPlanned: number;
  goals: { days: number; daysHigh: number; money: number; moneyHigh: number; custom: boolean };
  onOpen: () => void;
}) {
  const dTone = tmTone(goals.days, goals.daysHigh, daysDone);
  const mTone = tmTone(goals.money, goals.moneyHigh, amountDone);
  const set = [dTone, mTone].filter((t) => t !== "none");
  const overall: TmTone = set.length === 0 ? "none"
    : set.includes("red") ? "red"
    : set.every((t) => t === "purple") ? "purple" : "green";
  const dayPct = goals.days > 0 ? (daysDone / goals.days) * 100 : null;
  const moneyPct = goals.money > 0 ? (amountDone / goals.money) * 100 : null;

  return (
    <article
      className={`tm-card tone-${overall}`}
      data-spot=""
      style={tmVars({ "--i": Math.min(index, 16), "--h": tmHue(name) })}
    >
      <button type="button" className="tm-card-hit" onClick={onOpen} aria-label={`Open details for ${name}`} />
      <span className="tm-card-who">
        <span className="tm-av"><PicOr id={userId} name={name}>{tmInitials(name)}</PicOr></span>
        <span className="tm-who">
          <b>{name}</b>
          <small>
            {projectCount} project{projectCount === 1 ? "" : "s"}
            <span className="tm-status is-inline"><i />{TM_STATUS[overall]}</span>
          </small>
        </span>
      </span>

      <TeamMetric label="Days delivered" unit="d" done={daysDone} planned={daysPlanned} min={goals.days} high={goals.daysHigh}
        tone={dTone} pct={dayPct} format={(n) => n.toFixed(2)} />
      <TeamMetric label="Value" unit="€" done={amountDone} planned={amountPlanned} min={goals.money} high={goals.moneyHigh}
        tone={mTone} pct={moneyPct} format={(n) => Math.round(n).toLocaleString()} />

      <span className="tm-status is-col"><i />{TM_STATUS[overall]}</span>
      <span className="tm-go" aria-hidden="true"><TmIcon d={TM_ICON.arrow} w={2.2} /></span>
    </article>
  );
}


/* The dark header floats as a rounded card (index.css: .fh). Every tab gives its
   headline cards the same fixed height (--mg-hero-h), so the card is sized from the
   title bar plus that height — known before any data loads, identical on every tab,
   measured before paint — and only shrinks while a panel scrolls its cards away. */
const MG_HERO = ".tm-hero, .bl-hero, .bn-hero, .bp-hero, .ic-hero";
const mgLiveHero = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>(MG_HERO)).find((el) => !el.closest(".mg-xfade")) ?? null;
/* Billing's tab groups get one pill that slides to the picked tab: measured on the real buttons
   (--sl / --sr, the pill's left and right edges), with the edge in the direction of travel leading
   and the other following (data-dir), so it stretches like a caterpillar and settles. Labels that
   unfold (icon-only tabs) or a resize move it too. */
const SLIDE_GROUPS = ".bl-kind, .bl-views, .bn-phases, .bn-status";
function useSlidePills(root: HTMLElement | null) {
  useEffect(() => {
    if (!root) return;
    let raf = 0;
    const place = () => {
      raf = 0;
      root.querySelectorAll<HTMLElement>(SLIDE_GROUPS).forEach((g) => {
        const on = g.querySelector<HTMLElement>(":scope > button.is-on");
        if (!on) { g.classList.remove("is-slid"); return; }
        const l = on.offsetLeft, r = l + on.offsetWidth;
        const prev = parseFloat(g.style.getPropertyValue("--sl"));
        if (Number.isFinite(prev) && Math.abs(prev - l) > 1) g.dataset.dir = l > prev ? "r" : "l";
        g.style.setProperty("--sl", `${l}px`);
        g.style.setProperty("--sr", `${r}px`);
        if (!g.classList.contains("is-slid")) requestAnimationFrame(() => g.classList.add("is-slid"));
      });
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(place); };
    const ro = new ResizeObserver(queue);
    const watch = () => root.querySelectorAll(`${SLIDE_GROUPS.split(", ").map((s) => `${s}, ${s} > button`).join(", ")}`).forEach((el) => ro.observe(el));
    const mo = new MutationObserver(() => { watch(); queue(); });
    mo.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
    watch(); place();
    return () => { mo.disconnect(); ro.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [root]);
}

function useFloatingHero(root: HTMLElement | null) {
  useLayoutEffect(() => {
    if (!root) return;
    let raf = 0;
    let heroH = 0;
    const readH = () => {
      const v = parseFloat(getComputedStyle(root).getPropertyValue("--mg-hero-h"));
      heroH = Number.isFinite(v) ? v : 0;
    };
    const measure = () => {
      raf = 0;
      const bar = root.querySelector<HTMLElement>(":scope > .mg-bar");
      if (!bar) return;
      // Layout box, not the painted one: the bar rises in with a transform on load.
      const barB = bar.offsetParent === root ? bar.offsetTop + bar.offsetHeight
        : bar.getBoundingClientRect().bottom - root.getBoundingClientRect().top + root.scrollTop;
      const hero = mgLiveHero(root);
      const has = hero ? "1" : "0";
      if (root.dataset.hero !== has) root.dataset.hero = has;
      // Only a panel that scrolls as a whole (a direct child) carries its cards away.
      const sc = hero?.parentElement;
      const cut = sc && sc.parentElement === root ? Math.max(0, sc.scrollTop) : 0;
      root.style.setProperty("--mg-bar-b", `${Math.round(barB)}px`);
      root.style.setProperty("--fh-h", `${Math.max(0, Math.round(barB - 22 + Math.max(0, heroH + 10 - cut)))}px`);
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(measure); };
    const ro = new ResizeObserver(() => { readH(); queue(); });
    const bar = root.querySelector<HTMLElement>(":scope > .mg-bar");
    ro.observe(root); if (bar) ro.observe(bar);
    readH(); measure();
    // Tabs and loading states swap the panel: re-check which hero is live.
    const mo = new MutationObserver(queue);
    mo.observe(root, { childList: true, subtree: true });
    if (document.fonts?.ready) document.fonts.ready.then(() => { readH(); queue(); });
    // When a panel scrolls, its headline cards scroll up under the title bar.
    // Fade them out and feather their cut edge so no clipped fragments show,
    // and re-measure every frame so the dark card shrinks with them.
    const HERO = ":scope > .tm-hero, :scope > .bl-hero, :scope > .bn-hero, :scope > .bp-hero, :scope > .ic-hero";
    let sraf = 0; let scroller: HTMLElement | null = null;
    const paint = () => {
      sraf = 0;
      const t = scroller; if (!t) return;
      const hero = t.querySelector<HTMLElement>(HERO);
      if (!hero) return;
      const y = t.scrollTop, h = hero.offsetHeight || 1;
      if (y <= 0) {
        hero.style.opacity = ""; hero.style.maskImage = ""; hero.style.webkitMaskImage = ""; hero.style.pointerEvents = "";
      } else {
        const p = Math.min(1, y / (h * 0.55));
        const m = `linear-gradient(180deg, transparent ${y}px, #000 ${y + 56}px)`;
        hero.style.opacity = String(+(1 - p).toFixed(3));
        hero.style.maskImage = m; hero.style.webkitMaskImage = m;
        hero.style.pointerEvents = p > 0.6 ? "none" : "";
      }
      measure();
    };
    const onScroll = (e: Event) => {
      const t = e.target;
      if (!(t instanceof HTMLElement) || t.parentElement !== root) return;
      scroller = t;
      if (!sraf) sraf = requestAnimationFrame(paint);
    };
    root.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      ro.disconnect(); mo.disconnect(); if (raf) cancelAnimationFrame(raf); if (sraf) cancelAnimationFrame(sraf);
      root.removeEventListener("scroll", onScroll, { capture: true } as EventListenerOptions);
    };
  }, [root]);
}
/**
 * Switching tabs keeps the dark card where it is: the outgoing headline cards are
 * copied into a still layer that fades out while the incoming ones rise in, and the
 * card eases back to full height if the old panel had scrolled its cards away.
 */
function mgCrossfade(root: HTMLElement | null) {
  if (!root) return;
  root.querySelectorAll(".mg-xfade").forEach((n) => n.remove());
  const w = window as unknown as { __mgTabT?: number };
  window.clearTimeout(w.__mgTabT);
  root.dataset.tabbing = "1";
  w.__mgTabT = window.setTimeout(() => { delete root.dataset.tabbing; }, 650);
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const hero = mgLiveHero(root);
  if (!hero || !hero.parentElement) return;
  const rt = root.getBoundingClientRect();
  const hr = hero.getBoundingClientRect();
  if (hr.height < 4) return;
  const shell = hero.parentElement.cloneNode(false) as HTMLElement;
  shell.removeAttribute("style");
  shell.appendChild(hero.cloneNode(true));
  const ghost = document.createElement("div");
  ghost.className = "mg-xfade";
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.top = `${Math.round(hr.top - rt.top + root.scrollTop)}px`;
  ghost.style.height = `${Math.round(hr.height)}px`;
  ghost.appendChild(shell);
  root.appendChild(ghost);
  window.setTimeout(() => ghost.remove(), 460);
}
function fhMove(e: { clientX: number; clientY: number; currentTarget: HTMLElement; pointerType?: string }) {
  if (e.pointerType && e.pointerType !== "mouse") return;
  const root = e.currentTarget;
  const r = root.getBoundingClientRect();
  const x = e.clientX - r.left - 14, y = e.clientY - r.top + root.scrollTop - 12;
  const h = parseFloat(root.style.getPropertyValue("--fh-h")) || 0;
  root.style.setProperty("--fh-x", `${Math.round(x)}px`);
  root.style.setProperty("--fh-y", `${Math.round(y)}px`);
  root.style.setProperty("--fh-on", x >= 0 && y >= 0 && y <= h && x <= r.width - 28 ? "1" : "0");
}
const fhLeave = (e: { currentTarget: HTMLElement }) => e.currentTarget.style.setProperty("--fh-on", "0");

/** Management (Team, Backlog, Bonus, Incoming, Department) — or, with only="billing", the Billing page (/billing):
 *  the same data and tools, Billing alone under its own name. */
export default function ManagementPage({ only }: { only?: "billing" } = {}) {
  const isBilling = only === "billing";
  const PAGE_PATH = isBilling ? "/billing" : "/management";
  const fhRef = useRef<HTMLDivElement | null>(null);
  const [fhEl, setFhEl] = useState<HTMLDivElement | null>(null);
  const fhSet = useCallback((el: HTMLDivElement | null) => { fhRef.current = el; if (el) setFhEl(el); }, []);
  useFloatingHero(fhEl);
  useSlidePills(isBilling ? fhEl : null);
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState(() => new Date());
  const [scope, setScope] = useState<Scope>("month");
  const [cutoffs, setCutoffs] = useState<Cutoffs>({});
  /** True once the saved cutoffs were read — never delete cutoffs based on a list that failed to load. */
  const cutoffsLoaded = useRef(false);
  const [defaultCutoffDay, setDefaultCutoffDay] = useState(0);
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  /** Backlog is a snapshot, not a period — just the one date it's measured as of. */
  /** Bonus is read as of a date too (no week/month/year selector). */
  const [bonusAsOf, setBonusAsOf] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  const [backlogAsOf, setBacklogAsOf] = useState(() => {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  });
  const [expanded, setExpanded] = useState<string | null>(null);
  const [connOpen, setConnOpen] = useState(false);
  // Team consultant search: the header turns into a search field on click.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHi, setSearchHi] = useState(0); // highlighted suggestion index
  // Team metric filters (chips next to the search): range + real/planned/both.
  type MetricBasis = "done" | "planned" | "both";
  // The Days / Amount filter chips were taken out of the Team header: the list
  // counts realized figures, unfiltered, in its own order.
  const fDaysBasis = "done" as MetricBasis, fDaysMin = "" as string, fDaysMax = "" as string;
  const fAmtBasis = "done" as MetricBasis, fAmtMin = "" as string, fAmtMax = "" as string;
  // Sort the list by a metric, high→low or low→high. null = default order.
  type TeamSort = { key: "days" | "amount"; dir: "desc" | "asc" } | null;
  const teamSort = null as TeamSort;
  const [projOpen, setProjOpen] = useState<string | null>(null); // "userId|projectKey"
  // Which of the top KPI gauges (by key: "days" / "money") is showing the
  // planned+realized breakdown instead of its single headline figure.
  const [tab, setTab] = useState<"team" | "backlog" | "billing" | "bonus" | "incoming" | "department">(isBilling ? "billing" : "team");
  /** Billing page: invoices, or the workflows that send them (workflows · blueprints · issuing companies). */
  const [billView, setBillView] = useState<BillView>("invoices");
  /** Billing: the services (time billed per project) or the licences (recurring products, period by period) */
  const [billKind, setBillKindRaw] = useState<"services" | "licenses">(() => { try { return sessionStorage.getItem("bl-kind") === "licenses" ? "licenses" : "services"; } catch { return "services"; } });
  const setBillKind = (k: "services" | "licenses") => { setBillKindRaw(k); try { sessionStorage.setItem("bl-kind", k); } catch { /* private mode */ } };
  const [licView, setLicView] = useState<LicView>("due");
  const [licSlot, setLicSlot] = useState<HTMLSpanElement | null>(null);
  /** Where the workflows put their "New …" button (in this header). */
  const [billSlot, setBillSlot] = useState<HTMLElement | null>(null);
  // Global search → Management › a tab (deep link "management/<tab>"); "billing/<phase>" opens the Billing page.
  useNavSection(PAGE_PATH, 0, (part) => {
    if (isBilling) { if (part === "billing") setScope("month"); return; }
    if (["team", "backlog", "bonus", "incoming", "department"].includes(part)) setTab(part as typeof tab);
  });
  /** From the home: the person (Team), the client (Backlog, Billing) the card's value was about. */
  const [homeLink, setHomeLink] = useState<{ at: number; client?: string; clientName?: string; user?: string } | null>(null);
  useHomeLink<{ client?: string; clientName?: string; user?: string }>(PAGE_PATH, (d) => {
    if (d.user) setExpanded(d.user);
    setHomeLink({ ...d, at: Date.now() });
  });

  /* ---- access control (Security settings, stored in mgmt_access) ---- */
  const access = useMgmtAccess();
  const myDeptKey = usePageAccess().department;
  // Department tab: which department's directory is open (picked in the header)
  const deptList = useDepartments();
  const deptSpaces = useMemo(() => { const d = deptList ?? []; return access.isAdmin ? d : d.filter((x) => x.key === myDeptKey); }, [deptList, access.isAdmin, myDeptKey]);
  const [deptSpace, setDeptSpace] = useState<string | null>(() => { try { return localStorage.getItem("dd-space"); } catch { return null; } });
  const deptNow = deptSpaces.find((d) => d.key === deptSpace) ?? deptSpaces.find((d) => d.key === myDeptKey) ?? deptSpaces[0] ?? null;
  const pickDept = (k: string) => { setDeptSpace(k); try { localStorage.setItem("dd-space", k); } catch { /* storage blocked */ } };
  const lv = (a: Parameters<typeof access.level>[0]): Level => access.level(a);
  const lvTeam = lv("team"), lvBacklog = lv("backlog"), lvBilling = lv("billing"), lvBonus = lv("bonus");
  const TAB_DEFS = [
    { key: "team", label: "Team" }, { key: "backlog", label: "Backlog" }, { key: "billing", label: "Billing" },
    { key: "bonus", label: "Bonus" }, { key: "incoming", label: "Incoming" }, { key: "department", label: "Department" },
  ] as const;
  // Billing is a page of its own now: Management shows the rest, /billing only Billing
  const visibleTabs = TAB_DEFS.filter((t) => (isBilling ? t.key === "billing" : t.key !== "billing") && lv(t.key) !== "none");
  // Whether the page itself opens is decided in Settings → Organization → Page access;
  // here we only block it when no tab inside is visible to this user.
  const pageAllowed = visibleTabs.length > 0;
  useEffect(() => {
    if (!access.ready || !visibleTabs.length) return;
    if (!visibleTabs.some((t) => t.key === tab)) setTab(visibleTabs[0].key);
  }, [access.ready, visibleTabs.map((t) => t.key).join(","), tab]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Backlog, Billing and Bonus work off the whole history; Team does not. */
  const needsAll = tab === "backlog" || tab === "billing" || tab === "bonus";

  const [entries, setEntries] = useState<Entry[]>([]);
  const [clientTypeIds, setClientTypeIds] = useState<Set<string>>(new Set());
  const [projects, setProjects] = useState<Record<string, Proj>>({});
  const [clientNames, setClientNames] = useState<Record<string, string>>({});
const [people, setPeople] = useState<Record<string, string>>({});
  const inactive = useInactiveIds(); // laid off in Settings → Organization
  // Current user + whether they can see everyone's saved days (boss / consultancy_manager).
  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [seesAllSaved, setSeesAllSaved] = useState(false);
  const [showBank, setShowBank] = useState(false);

  useEffect(() => {
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth?.user?.id ?? null;
      setMyUserId(uid);
      if (!uid) return;
      const { data: prof } = await supabase.from("profiles").select("role, is_superadmin").eq("id", uid).maybeSingle();
      const r = ((prof as any)?.role ?? "").toLowerCase();
      const boss = (prof as any)?.is_superadmin === true || r === "boss";
      setSeesAllSaved(boss || r === "consultancy_manager");
    })();
  }, []);
  /** Every role of the catalogue: its name, colour and whether it counts for the consultant's target. */
  const [roles, setRoles] = useState<ClientRole[]>([]);
const [typeNames, setTypeNames] = useState<Record<string, string>>({});
  /** service_id -> the role_id marked as that service's "main" role (Catalog > service > Roles and rates). */
  const [mainRoleByService, setMainRoleByService] = useState<Record<string, string>>({});
const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [userTargets, setUserTargets] = useState<Record<string, UserTarget>>({});
  const [capacity, setCapacity] = useState<Record<string, CapValue>>({});
  /**
   * The bonus everyone is on unless their own card says otherwise. Before this
   * every consultant had to be set up field by field.
   */
  const [genBonus, setGenBonus] = useState<CapValue>({
    minDays: 12, minBilling: 12000, bonusPct1: 5,
    highDays: 18, highBilling: 20000, bonusPct2: 8,
  });
  /** Projects billed by the hour, so days and hours never end up in one total. */
  const [hourProjects, setHourProjects] = useState<Set<string>>(new Set());
  /** What a billed day is worth in hours, from Targets and bonus. */
  const [hoursPerDay, setHoursPerDay] = useState(8);
  const [capMode, setCapMode] = useState<"worked" | "billable">("worked");
  /** Working hours per weekday, from the calendar settings, lunch taken out. */
  const [dayCapacity, setDayCapacity] = useState<Record<number, number>>({});
  /** A person's own weekly hours, when the Hours panel has one for them (scope "user"). */
  const [userDayCapacity, setUserDayCapacity] = useState<Record<string, Record<number, number>>>({});
  /** Company holidays and each person's vacation days: not available time. */
  const [holidaySet, setHolidaySet] = useState<Set<string>>(new Set());
  const [vacationsBy, setVacationsBy] = useState<Record<string, Set<string>>>({});
  useEffect(() => {
    const hoursOf = (r: any) => {
      if (r.closed) return 0;
      const lunch = r.lunch_from != null && r.lunch_to != null ? r.lunch_to - r.lunch_from : 0;
      return Math.max(0, (r.work_to - r.work_from - lunch)) / 60;
    };
    supabase.from("calendar_hours").select("weekday, work_from, work_to, lunch_from, lunch_to, closed, scope, scope_ref")
      .then(({ data }) => {
        const rows = (data ?? []) as any[];
        const out: Record<number, number> = {};
        rows.filter((r) => r.scope === "company").forEach((r) => { out[r.weekday] = hoursOf(r); });
        const perUser: Record<string, Record<number, number>> = {};
        rows.filter((r) => r.scope === "user" && r.scope_ref).forEach((r) => { (perUser[r.scope_ref] ??= {})[r.weekday] = hoursOf(r); });
        setDayCapacity(out);
        setUserDayCapacity(perUser);
      });
    supabase.from("holidays").select("holiday_date").range(0, 99999)
      .then(({ data, error }) => { if (!error) setHolidaySet(new Set(((data ?? []) as any[]).map((r) => String(r.holiday_date).slice(0, 10)))); });
    supabase.from("vacations").select("user_id, vacation_date").range(0, 99999)
      .then(({ data, error }) => {
        if (error) return;
        const by: Record<string, Set<string>> = {};
        ((data ?? []) as any[]).forEach((r) => { if (r.user_id && r.vacation_date) (by[r.user_id] ??= new Set()).add(String(r.vacation_date).slice(0, 10)); });
        setVacationsBy(by);
      });
  }, []);
  /**
   * Full working days per week, derived from the weekly hours rather than
   * typed in per person. Each open weekday contributes its own hours (lunch
   * already taken out) divided by the length of a billed day, so a company
   * open Monday to Thursday counts as four days and a short Friday counts as
   * the fraction it really is. Falls back to five until the hours load.
   */
  const weekDaysFromHours = useMemo(() => {
    const hrs = Object.values(dayCapacity);
    if (!hrs.length || hoursPerDay <= 0) return 5;
    const total = hrs.reduce((s, h) => s + h, 0) / hoursPerDay;
    return total > 0 ? total : 5;
  }, [dayCapacity, hoursPerDay]);
  useEffect(() => {
    (async () => {
      const { data: svc } = await supabase.from("services").select("id, rate_unit").eq("rate_unit", "hour");
      const ids = (svc ?? []).map((s: any) => s.id);
      if (ids.length) {
        const { data: pj } = await supabase.from("projects").select("id").in("service_id", ids);
        setHourProjects(new Set((pj ?? []).map((p: any) => p.id)));
      }
    })();
  }, []);
  const [capSavedId, setCapSavedId] = useState<string | null>(null);
  const [bonusLag, setBonusLag] = useState(2);
  const [targetFor, setTargetFor] = useState<string | null>(null);
  const [capFocusUser, setCapFocusUser] = useState<string | null>(null);
const [targets, setTargets] = useState<Targets>({
perDay: 1, minPerDay: 0.5, minPerWeek: 3, minPerMonth: 12, minRevenueWeek: 0, minRevenueMonth: 0,
  });
  const [workTypes, setWorkTypes] = useState<WorkTypeDef[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [loading, setLoading] = useState(true);
  // True only while a full-history load (Backlog/Billing/Bonus) is in flight.
  const [loadingAll, setLoadingAll] = useState(false);

  useEffect(() => {
    // Guard against overlapping runs: flipping tabs fast can start a new load
    // before the previous finishes. Only the latest run may apply its results
    // or clear the overlay; stale runs bail out. This is what stopped the old
    // "shows wrong data, sometimes no overlay" flicker.
    let cancelled = false;
    if (needsAll) setLoadingAll(true);
    (async () => {
      // Team only needs the period on screen and a couple of months either
      // side. Backlog, Billing and Bonus need the lot, so they ask for it when
      // you open them rather than making every visit wait for six thousand rows.
      const ce = await fetchEntries(needsAll ? null : windowFor(anchor, scope));
      if (cancelled) return;
      // Only fetch the actuals for the entries we actually loaded, instead of
      // pulling the whole table on every visit. Chunked to keep the "in" list
      // within Postgres/PostgREST limits.
      const entryIds = ((ce ?? []) as any[]).map((r) => r.id);
      const actual: Record<string, number> = {};
      for (let i = 0; i < entryIds.length; i += 500) {
        const slice = entryIds.slice(i, i + 500);
        if (!slice.length) break;
        const { data: ea } = await supabase.from("entry_actuals").select("entry_id, actual_billable").in("entry_id", slice);
        if (cancelled) return;
        ((ea ?? []) as any[]).forEach((r) => { actual[r.entry_id] = Number(r.actual_billable) || 0; });
      }
      // Build entries now, but DON'T setState yet — applying it before projects
      // are ready is what let a fast (cached) load paint new entries against
      // stale projects for a frame. Everything is set together below.
      const processedEntries: Entry[] = ((ce ?? []) as any[]).map((r) => {
        const dur = (Number(r.end_min) || 0) - (Number(r.start_min) || 0);
        const iso = r.entry_date ?? "";
        // Full workday length depends on the weekday: Fri 09:00–14:30 = 5.5h, else 8h.
        const dow = iso ? new Date(`${iso}T00:00:00`).getDay() : 1; // 0=Sun … 5=Fri
        const fullDay = dow === 5 ? 330 : 480; // minutes
        return {
          id: r.id,
          userId: r.user_id ?? "",
          projectId: r.project_id ?? "",
          date: iso,
          billable: actual[r.id] ?? (Number(r.billable) || 0),
          status: r.status ?? "planned",
          // the role the time was logged on (closing / sales keep their line);
          // legacy line keys are swapped for real roles once roles are loaded
          line: roleKeyOf(r),
          typeId: r.work_type_id ?? "",
          durationDays: dur > 0 ? +(dur / fullDay).toFixed(3) : 0,
          durationMin: dur > 0 ? dur : 0,
          billingPeriod: r.billing_period ?? null,
        };
      });

      // These are all independent lookups on tiny tables, so fire them together
      // instead of awaiting one after another (that stacking was the slow part).
      const [
        { data: wtypes },
        { data: pj },
        { data: ut },
        { data: pt },
        { data: rl },
        { data: cl },
        { data: tg },
        { data: wt },
        { data: us },
        { data: prof },
        { data: svcMain },
      ] = await Promise.all([
        supabase.from("work_types").select("id, client_related"),
        (async () => {
          // the hold dates come with 58_project_hold_dates.sql; without it the rest still loads
          const cols = "id, client_id, service_id, project_type_id, kickoff_date, price_per_day, supervision_price, discount_mode, discount_value, supervision_discount_mode, supervision_discount_value, role_lines, team, consultor_days, connector_days, supervision_days, status, end_date, legal_name, vat_number, address, contacts, taxed, tax_rate, payment_days";
          const r = await supabase.from("projects").select(`${cols}, hold_periods`);
          return r.error && /hold_periods|column/i.test(r.error.message) ? await supabase.from("projects").select(cols) : r;
        })(),
        supabase.from("user_targets").select("*"),
        supabase.from("services").select("id, name"),
        supabase.from("client_roles").select("*"),
        supabase.from("clients").select("id, name"),
        supabase.from("calendar_targets").select("*").eq("id", "default").maybeSingle(),
        supabase.from("work_types").select("*").order("created_at"),
        supabase.functions.invoke("manage-users", { body: { action: "list" } }),
        supabase.from("profiles").select("id, role, job_title"),
        supabase.from("service_roles").select("service_id, role_id").eq("is_main", true),
      ]);
      if (cancelled) return;

      setClientTypeIds(new Set(((wtypes ?? []) as any[]).filter((t) => t.client_related).map((t) => t.id)));

      const roleList = sortRoles(((rl ?? []) as any[]).map(mapClientRole));
      const legacy = legacyRoleMap(roleList);
      processedEntries.forEach((e) => { e.line = resolveRoleKey(e.line, legacy); });

      // Entries + projects (and everything below) applied together in one batch,
      // so the panel never renders new entries against old projects.
      setEntries(processedEntries);
      setRoles(roleList);

      setProjects(Object.fromEntries(((pj ?? []) as any[]).map((r) => {
return [r.id, {
          id: r.id,
          clientId: r.client_id,
          typeId: r.service_id ?? r.project_type_id ?? "",
          kickoff: r.kickoff_date ?? "",
          lines: resolvedLinesOf({ roleLines: roleLinesOfRow(r) }, legacy),
          totalDiscount: totalDiscountOf({ discountMode: r.discount_mode, discountValue: Number(r.discount_value) || 0 }),
          status: r.status ?? "open",
          endDate: r.end_date ?? "",
          holds: parseHolds(r.hold_periods),
          legalName: r.legal_name ?? "",
          vat: r.vat_number ?? "",
          address: r.address ?? null,
          contacts: Array.isArray(r.contacts) ? r.contacts : [],
          taxed: !!r.taxed,
          taxRate: Number(r.tax_rate) || 0,
          paymentDays: Number(r.payment_days) || 0,
          team: r.team ?? [],
        } as Proj];
      })));

      setUserTargets(Object.fromEntries(((ut ?? []) as any[]).map((r) => [r.user_id, {
        minPerWeek: r.min_per_week === null ? null : Number(r.min_per_week),
        minPerMonth: r.min_per_month === null ? null : Number(r.min_per_month),
minRevenueWeek: r.min_revenue_week === null ? null : Number(r.min_revenue_week),
        minRevenueMonth: r.min_revenue_month === null ? null : Number(r.min_revenue_month),
      }])));
      setCapacity(Object.fromEntries(((ut ?? []) as any[]).map((r) => [r.user_id, {
        minDays: r.min_days_month ?? null,
        minBilling: r.min_billing_month ?? null,
        bonusPct1: r.bonus_pct_1 ?? null,
        highDays: r.high_days_month ?? null,
        highBilling: r.high_billing_month ?? null,
        bonusPct2: r.bonus_pct_2 ?? null,
      }])));

      setTypeNames(Object.fromEntries(((pt ?? []) as any[]).map((t) => [t.id, t.name ?? ""])));
      setMainRoleByService(Object.fromEntries(((svcMain ?? []) as any[]).map((r) => [r.service_id, r.role_id])));


      setClientNames(Object.fromEntries(((cl ?? []) as any[]).map((c) => [c.id, c.name])));

if (tg) setTargets({
        perDay: Number(tg.per_day) || 0,
        minPerDay: Number(tg.min_per_day) || 0,
        minPerWeek: Number(tg.min_per_week) || 0,
        minPerMonth: Number(tg.min_per_month) || 0,
minRevenueWeek: Number(tg.min_revenue_week) || 0,
        minRevenueMonth: Number(tg.min_revenue_month) || 0,
      });

      setWorkTypes(((wt ?? []) as any[]).map((r) => ({
        id: r.id, name: r.name ?? "", clientRelated: !!r.client_related, color: r.color ?? "#12b57f",
      })));

      const excluded = new Set(
        ((prof ?? []) as any[])
          .filter((p) => {
            const jt = (p.job_title ?? "").toLowerCase();
            const rl = (p.role ?? "").toLowerCase();
            return rl === "boss" || jt === "ceo" || jt === "cfo";
          })
          .map((p) => p.id)
      );
setExcluded(excluded);
      setPeople(Object.fromEntries(((us?.users ?? []) as any[])
        .map((u) => [
          u.id,
          [u.first_name, u.last_name].filter(Boolean).join(" ") || u.username || u.email || "—",
        ])));

      const { data: bp } = await supabase.from("billing_periods").select("period, cutoff_date");
      if (bp) { setCutoffs(Object.fromEntries((bp as any[]).map((r) => [r.period, r.cutoff_date]))); cutoffsLoaded.current = true; }
      const { data: bs } = await supabase.from("billing_settings").select("default_cutoff_day, bonus_lag_months, hours_per_day, min_days_month, min_billing_month, bonus_pct_1, high_days_month, high_billing_month, bonus_pct_2").eq("id", "default").maybeSingle();
      if (bs) {
        const b = bs as any;
        setDefaultCutoffDay(Number(b.default_cutoff_day) || 0);
        setBonusLag(Number(b.bonus_lag_months ?? 2));
        setHoursPerDay(Number(b.hours_per_day) || 8);
        setGenBonus({
          minDays: b.min_days_month ?? 12,
          minBilling: b.min_billing_month ?? 12000,
          bonusPct1: b.bonus_pct_1 ?? 5,
          highDays: b.high_days_month ?? 18,
          highBilling: b.high_billing_month ?? 20000,
          bonusPct2: b.bonus_pct_2 ?? 8,
        });
      }

      setLoading(false);
      setLoadingAll(false);
    })();
    // Any newer run supersedes this one: mark it cancelled so its late results
    // and its overlay-off never land after a newer load has started.
    return () => { cancelled = true; };
    // Reloads when the window it needs changes: a different period, or a tab
    // that wants the full history.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsAll, scope, anchor.getFullYear(), anchor.getMonth(), rangeFrom, rangeTo]);

const closeSettings = async () => {
    // Every write is checked. These used to be fire-and-forget, so a failing
    // upsert closed the dialog as if it had saved and the values silently
    // reverted on the next load.
    const fail = (what: string, error: { message: string } | null) => {
      if (!error) return false;
      alert(`Could not save ${what}: ${error.message}`);
      return true;
    };

    const { data: existing } = await supabase.from("work_types").select("id");
    const keep = new Set(workTypes.map((t) => t.id));
    const gone = ((existing ?? []) as any[]).filter((r) => !keep.has(r.id)).map((r) => r.id);
    if (gone.length) {
      const { error } = await supabase.from("work_types").delete().in("id", gone);
      if (fail("work types", error)) return;
    }
    if (workTypes.length) {
      const { error } = await supabase.from("work_types").upsert(workTypes.map((t) => ({
        id: t.id, name: t.name, client_related: t.clientRelated, color: t.color,
      })));
      if (fail("work types", error)) return;
    }
    {
      const { error } = await supabase.from("calendar_targets").upsert({
        id: "default",
        per_day: targets.perDay,
        min_per_day: targets.minPerDay,
        min_per_week: targets.minPerWeek,
        min_per_month: targets.minPerMonth,
        min_revenue_week: targets.minRevenueWeek,
        min_revenue_month: targets.minRevenueMonth,
      });
      if (fail("the general targets", error)) return;
    }
    // Billing cutoffs (shared with the calendar) and the company-wide bonus.
    // tenant_id is left off deliberately: the column defaults to
    // current_tenant(), the same way calendar_hours works. The conflict
    // target has to name both key columns or a tenant would collide with
    // another tenant's 'default' row and be refused by RLS.
    {
      const { error } = await supabase.from("billing_settings").upsert({
        id: "default",
        default_cutoff_day: defaultCutoffDay,
        hours_per_day: hoursPerDay,
        min_days_month: genBonus.minDays,
        min_billing_month: genBonus.minBilling,
        bonus_pct_1: genBonus.bonusPct1,
        high_days_month: genBonus.highDays,
        high_billing_month: genBonus.highBilling,
        bonus_pct_2: genBonus.bonusPct2,
      }, { onConflict: "id,tenant_id" });
      if (fail("the targets for everyone", error)) return;
    }
    const cutoffRows = Object.entries(cutoffs).map(([period, cutoff_date]) => ({ period, cutoff_date }));
    // Months put back on the default day ("Use default") must be removed, not just left out of the upsert.
    const { data: savedCuts } = cutoffsLoaded.current ? await supabase.from("billing_periods").select("period") : { data: [] };
    const backToDefault = ((savedCuts ?? []) as { period: string }[]).map((r) => r.period).filter((p) => !(p in cutoffs));
    if (backToDefault.length) {
      const { error } = await supabase.from("billing_periods").delete().in("period", backToDefault);
      if (fail("the billing cutoffs", error)) return;
    }
    if (cutoffRows.length) {
      const { error } = await supabase.from("billing_periods").upsert(cutoffRows);
      if (fail("the billing cutoffs", error)) return;
    }
    setShowSettings(false);
  };

const saveUserTarget = async (uid: string, v: UserTarget) => {
    const { error } = await supabase.from("user_targets").upsert({
      user_id: uid,
      min_per_week: v.minPerWeek,
      min_per_month: v.minPerMonth,
min_revenue_week: v.minRevenueWeek,
      min_revenue_month: v.minRevenueMonth,
    }, { onConflict: "user_id" });
    if (error) { alert(`Could not save targets: ${error.message}`); return; }
    setUserTargets((s) => ({ ...s, [uid]: v }));
    setTargetFor(null);
  };

  const changeCapacity = (uid: string, patch: Partial<CapValue>) =>
    setCapacity((c) => ({
      ...c,
      [uid]: {
        minDays: null, minBilling: null, bonusPct1: null,
        highDays: null, highBilling: null, bonusPct2: null,
        ...c[uid], ...patch,
      },
    }));

  const saveCapacity = async (uid: string) => {
    const c = capacity[uid];
    if (!c) return;
    const { error } = await supabase.from("user_targets").upsert({
      user_id: uid,
      min_days_month: c.minDays,
      min_billing_month: c.minBilling,
      bonus_pct_1: c.bonusPct1,
      high_days_month: c.highDays,
      high_billing_month: c.highBilling,
      bonus_pct_2: c.bonusPct2,
    }, { onConflict: "user_id" });
    if (error) { alert(`Could not save: ${error.message}`); return; }
    setCapSavedId(uid);
    window.setTimeout(() => setCapSavedId((x) => (x === uid ? null : x)), 1600);
  };

  /** Goals for one person, falling back to the company defaults. */
  const goalsFor = (uid: string) => {
    // Monthly minimums/highs come from the two-tier targets (Management settings),
    // falling back to the company bonus so only the exceptions need setting up.
    const c = { ...genBonus, ...Object.fromEntries(
      Object.entries(capacity[uid] ?? {}).filter(([, v]) => v != null)) } as CapValue;
    const minM = c?.minDays ?? null;
    const highM = c?.highDays ?? null;
    const minRevM = c?.minBilling ?? null;
    const highRevM = c?.highBilling ?? null;
    // Subdivide monthly → scope. week ≈ month/4.333; year ≈ month×12.
    const WPM = 4.333;
    const scaleDays = (m: number | null) => {
      if (m == null) return 0;
      return scope === "week" ? +(m / WPM).toFixed(2)
        : scope === "month" ? m
        : scope === "year" ? m * 12
        : scope === "custom" ? +((m / WPM) * rangeWeeks).toFixed(2) : 0;
    };
    const scaleMoney = (m: number | null) => {
      if (m == null) return 0;
      return scope === "week" ? Math.round(m / WPM)
        : scope === "month" ? m
        : scope === "year" ? m * 12
        : scope === "custom" ? Math.round((m / WPM) * rangeWeeks) : 0;
    };
    return {
      days: scaleDays(minM),
      daysHigh: scaleDays(highM),
      money: scaleMoney(minRevM),
      moneyHigh: scaleMoney(highRevM),
      custom: !!c && (c.minDays != null || c.minBilling != null || c.highDays != null || c.highBilling != null),
    };
  };

  const weekStart = startOfWeek(anchor);
  // Step the period from inside the consultant popup; the outer page reads the
  // same `anchor`, so it stays in sync when the popup closes.
  const shiftPeriod = (delta: number) => setAnchor((a) => {
    const d = new Date(a);
    if (scope === "month") d.setMonth(d.getMonth() + delta);
    else if (scope === "week") d.setDate(d.getDate() + delta * 7);
    else if (scope === "year") d.setFullYear(d.getFullYear() + delta);
    return d;
  });
  const _nowP = new Date();
  const canNextPeriod =
    scope === "month" ? (anchor.getFullYear() < _nowP.getFullYear() || (anchor.getFullYear() === _nowP.getFullYear() && anchor.getMonth() < _nowP.getMonth()))
    : scope === "week" ? startOfWeek(anchor).getTime() < startOfWeek(_nowP).getTime()
    : scope === "year" ? anchor.getFullYear() < _nowP.getFullYear()
    : false;
  /** First and last calendar day of the period being viewed (null = open, for "all"). */
  const scopeWindow = (): [string | null, string | null] => {
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (scope === "week") return [iso(weekStart), iso(addDays(weekStart, 6))];
    if (scope === "month") {
      const w = billingWindow(periodOf(anchor), cutoffs, defaultCutoffDay);
      const [y, m, d] = w.from.split("-").map(Number);
      return [iso(new Date(y, m - 1, d + 1)), w.to]; // a billing month starts the day after the previous cutoff
    }
    if (scope === "year") return [`${anchor.getFullYear()}-01-01`, `${anchor.getFullYear()}-12-31`];
    if (scope === "custom") return [rangeFrom || null, rangeTo || null];
    return [null, null];
  };
  /**
   * Hours a person had available to work between two dates, from the Hours panel:
   * every real day counts its weekday's hours (lunch already out), skipping company
   * holidays and that person's vacation days. Uses their own schedule if they have one.
   * Counts up to today only, so a running period measures what they've had so far.
   */
  const availableHoursFor = (uid: string, from: string | null, to: string | null): number => {
    if (!from || !to) return 0;
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const end = to > todayIso ? todayIso : to;
    if (end < from) return 0;
    const sched = userDayCapacity[uid] ?? dayCapacity;
    const known = Object.keys(sched).length > 0;
    const vac = vacationsBy[uid];
    const [fy, fm, fd] = from.split("-").map(Number);
    let hours = 0;
    for (const d = new Date(fy, fm - 1, fd); ; d.setDate(d.getDate() + 1)) {
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      if (key > end) break;
      if (holidaySet.has(key) || vac?.has(key)) continue;
      const wd = d.getDay();
      // Until the Hours panel loads (or if it's empty), assume Mon–Fri at a billed day's length.
      hours += known ? (sched[wd] ?? 0) : (wd >= 1 && wd <= 5 ? hoursPerDay : 0);
    }
    return hours;
  };
  const inScope = (iso: string) => {
    if (scope === "all") return true;
    if (!iso) return false;
    if (scope === "custom") {
      if (rangeFrom && iso < rangeFrom) return false;
      if (rangeTo && iso > rangeTo) return false;
      return true;
    }
    const d = new Date(`${iso}T00:00:00`);
    if (scope === "year") return d.getFullYear() === anchor.getFullYear();
    if (scope === "month")
      return inBillingMonth(iso, periodOf(anchor), cutoffs, defaultCutoffDay);
    const end = addDays(weekStart, 5);
    return d >= weekStart && d < end;
  };

  /**
   * Scope test for BILLING figures (revenue, bonus base): an entry moved to
   * another billing period must count in that period, not its work date.
   * Work-time metrics keep using inScope(e.date) instead.
   */
  const inBillingScope = (e: Entry) => {
    const override = e.billingPeriod;
    if (!override) return inScope(e.date);
    // Entry has been moved to a specific billing period ('YYYY-MM').
    if (scope === "all") return true;
    if (scope === "year") return override.slice(0, 4) === String(anchor.getFullYear());
    if (scope === "month") return override === periodOf(anchor);
    // week / custom: a moved entry bills on its target period's cutoff; fall back
    // to the natural date test since sub-month billing windows aren't period-keyed.
    return inScope(e.date);
  };

  /** Weeks-worth of target covered by the custom range, so goals stay comparable. */
  const rangeWeeks = scope === "custom" ? businessDays(rangeFrom, rangeTo) / 5 : 0;

  /**
   * The rate an entry bills at: the project's line for the role it was logged
   * on (its own discount applied). `kind` is that role, the key used to group.
   */
  const rateFor = (p: Proj, line: string, _userId: string): { rate: number; kind: string } =>
    ({ rate: rateOn(p.lines, line), kind: line });
  /** Project time on a role that doesn't count for the consultant's target (a connector, say). */
  const noCount = (line: string) => line !== "closure" && line !== "sales" && !roleCounts(line, roles);
  /** Names of the roles that don't count, for the card that lists their time. */
  const noCountName = (() => {
    const ns = roles.filter((r) => !r.countsForTarget).map((r) => r.name);
    return ns.length ? ns.join(" · ") : "Roles that don't count";
  })();

  const allRows = useMemo<Row[]>(() => {
    const acc: Record<string, Row> = {};
    const blank = (uid: string): Row => ({
      userId: uid, name: people[uid] ?? "—",
daysDone: 0, daysPlanned: 0, hoursDone: 0, hoursPlanned: 0, amountDone: 0, amountPlanned: 0,
      connDays: 0, connAmount: 0, byProject: {},
    });

    entries.forEach((e) => {
      if (e.status === "cancelled" || e.line === "closure") return;
     if (!e.projectId || !e.userId) return;
      if (!inBillingScope(e)) return; // revenue/bonus base: follow the invoiced period
      const p = projects[e.projectId];
      if (!p) return;

const { rate, kind } = rateFor(p, e.line, e.userId);
      const amount = e.billable * rate;
      if (!acc[e.userId]) acc[e.userId] = blank(e.userId);
      const row = acc[e.userId];
if (noCount(e.line)) return;
      const inHours = hourProjects.has(e.projectId);
      if (e.status === "confirmed") {
        if (inHours) row.hoursDone += e.billable; else row.daysDone += e.billable;
        row.amountDone += amount;
      } else {
        if (inHours) row.hoursPlanned += e.billable; else row.daysPlanned += e.billable;
        row.amountPlanned += amount;
      }

      const key = `${e.projectId}|${kind}`;
      if (!row.byProject[key])
        row.byProject[key] = { rateKind: kind, rate, daysDone: 0, daysPlanned: 0, amountDone: 0, amountPlanned: 0 };
      const cell = row.byProject[key];
      if (e.status === "confirmed") { cell.daysDone += e.billable; cell.amountDone += amount; }
      else { cell.daysPlanned += e.billable; cell.amountPlanned += amount; }
    });

   const inTeam = new Set(
      Object.values(projects).flatMap((p) => (p.team ?? []).map((m) => m.userId).filter(Boolean) as string[])
    );
    // Everyone on a project team gets a card even with no hours yet — except people
    // who've been laid off. (If they logged hours in the period, that's history: they show.)
    Object.keys(people).forEach((uid) => {
      if (!acc[uid] && !excluded.has(uid) && inTeam.has(uid) && !inactive.has(uid)) acc[uid] = blank(uid);
    });

    return Object.values(acc).sort((a, b) =>
      (b.amountDone + b.amountPlanned) - (a.amountDone + a.amountPlanned)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
}, [entries, projects, people, roles, excluded, anchor, scope, rangeFrom, rangeTo, cutoffs, defaultCutoffDay, inactive]);
  // Team access "own": only the signed-in consultant's card, KPIs and figures.
  const rows = lvTeam === "own" ? allRows.filter((r) => access.sees(lvTeam, r.userId)) : allRows;

  // Billing access "own": only bills for projects the user works on.
  const billingScope = useMemo(() => {
    if (lvBilling !== "own") return { projects, entries };
    const who = new Set(access.team);
    const mine = new Set<string>();
    Object.values(projects).forEach((p: any) => { if ((p.team ?? []).some((t: any) => who.has(t.userId))) mine.add(p.id); });
    entries.forEach((e) => { if (who.has(e.userId)) mine.add(e.projectId); });
    return {
      projects: Object.fromEntries(Object.entries(projects).filter(([id]) => mine.has(id))) as typeof projects,
      entries: entries.filter((e) => mine.has(e.projectId)),
    };
  }, [lvBilling, access.team, projects, entries]);

  // Team consultant search: live-filter the list, and a suggestions dropdown.
  const searchNorm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const filteredRows = useMemo(() => {
    const q = searchNorm(searchQuery.trim());
    const basisVal = (done: number, planned: number, basis: MetricBasis) =>
      basis === "done" ? done : basis === "planned" ? planned : done + planned;
    const out = rows.filter((r) => {
      if (q && !searchNorm(r.name).includes(q)) return false;
      // Days filter
      if (fDaysMin || fDaysMax) {
        const v = basisVal(r.daysDone, r.daysPlanned, fDaysBasis);
        if (fDaysMin && v < (Number(fDaysMin) || 0)) return false;
        if (fDaysMax && v > (Number(fDaysMax) || 0)) return false;
      }
      // Amount filter
      if (fAmtMin || fAmtMax) {
        const v = basisVal(r.amountDone, r.amountPlanned, fAmtBasis);
        if (fAmtMin && v < (Number(fAmtMin) || 0)) return false;
        if (fAmtMax && v > (Number(fAmtMax) || 0)) return false;
      }
      return true;
    });
    if (teamSort) {
      const val = (r: Row) => teamSort.key === "days"
        ? basisVal(r.daysDone, r.daysPlanned, fDaysBasis)
        : basisVal(r.amountDone, r.amountPlanned, fAmtBasis);
      out.sort((a, b) => (teamSort.dir === "desc" ? val(b) - val(a) : val(a) - val(b)));
    }
    return out;
  }, [rows, searchQuery, fDaysBasis, fDaysMin, fDaysMax, fAmtBasis, fAmtMin, fAmtMax, teamSort]);
  const searchSuggestions = useMemo(() => {
    const q = searchNorm(searchQuery.trim());
    if (!q) return [];
    // Once the query exactly matches a name (e.g. after picking one), the list
    // is already filtered to it — no need to keep the dropdown open.
    if (rows.some((r) => searchNorm(r.name) === q)) return [];
    // Names that start with the query rank above those that merely contain it.
    return rows
      .filter((r) => searchNorm(r.name).includes(q))
      .sort((a, b) => {
        const as = searchNorm(a.name).startsWith(q) ? 0 : 1;
        const bs = searchNorm(b.name).startsWith(q) ? 0 : 1;
        return as - bs || a.name.localeCompare(b.name);
      })
      .slice(0, 6);
  }, [rows, searchQuery]);

  // Goals scaled to the current scope
  const dayGoal =
    scope === "week" ? targets.minPerWeek
    : scope === "month" ? targets.minPerMonth
    : scope === "year" ? targets.minPerMonth * 12
    : scope === "custom" ? targets.minPerWeek * rangeWeeks
    : 0;
const moneyGoal =
    scope === "week" ? targets.minRevenueWeek
    : scope === "month" ? targets.minRevenueMonth
    : scope === "year" ? targets.minRevenueMonth * 12
    : scope === "custom" ? targets.minRevenueWeek * rangeWeeks
    : 0;

  const totalDone = rows.reduce((s, r) => s + r.amountDone, 0);
  const totalPlanned = rows.reduce((s, r) => s + r.amountPlanned, 0);
  const totalDays = rows.reduce((s, r) => s + r.daysDone, 0);
  // Time on roles that don't count for the target (a connector, say) is billed
  // at that role's rate but deliberately excluded from consultants' figures, so
  // it isn't visible anywhere else — surface it on its own, grouped by month.
  const monthLabel = (ym: string) => {
    const [y, mo] = ym.split("-").map(Number);
    return new Date(y, (mo || 1) - 1, 1).toLocaleDateString(undefined, { month: "short", year: "numeric" });
  };
  const connectorByMonth = (() => {
    const m = new Map<string, { days: number; value: number; count: number }>();
    for (const e of entries) {
      if (!noCount(e.line) || e.status === "cancelled" || !inScope(e.date)) continue;
      if (!access.sees(lvTeam, e.userId)) continue;
      const p = projects[e.projectId];
      const rate = p ? rateFor(p, e.line, e.userId).rate : 0;
      const key = e.date.slice(0, 7);
      const cur = m.get(key) ?? { days: 0, value: 0, count: 0 };
      cur.days += e.billable || 0;
      cur.value += (e.billable || 0) * rate;
      cur.count += 1;
      m.set(key, cur);
    }
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([month, v]) => ({ month, ...v }));
  })();
  const connectorDaysTotal = connectorByMonth.reduce((s, r) => s + r.days, 0);
  const connectorValueTotal = connectorByMonth.reduce((s, r) => s + r.value, 0);
  // Billable days consumed per project, split by role, from the loaded entries
  // (full in All-time view). Lets the project detail show consumed vs signed.
  const consumedByProject = (() => {
    const m = new Map<string, Record<string, number>>();
    for (const e of entries) {
      if (e.status === "cancelled" || e.line === "closure" || e.line === "sales") continue;
      const cur = m.get(e.projectId) ?? {};
      cur[e.line] = (cur[e.line] ?? 0) + (e.billable || 0);
      m.set(e.projectId, cur);
    }
    return m;
  })();
  const nameByUser: Record<string, string> = Object.fromEntries(rows.map((r) => [r.userId, r.name]));
  const connectorEntries = entries
    .filter((e) => noCount(e.line) && e.status !== "cancelled" && inScope(e.date) && access.sees(lvTeam, e.userId))
    .map((e) => {
      const p = projects[e.projectId];
      const rate = p ? rateFor(p, e.line, e.userId).rate : 0;
      return {
        date: e.date,
        user: nameByUser[e.userId] ?? people[e.userId] ?? "—",
        role: roleNameOf(e.line, roles),
        client: p ? (clientNames[p.clientId] ?? "Client") : "—",
        project: p ? (typeNames[p.typeId] ?? "Project") : "—",
        days: e.billable || 0,
        value: (e.billable || 0) * rate,
      };
    })
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  const connectorPeople = new Set(connectorEntries.map((e) => e.user)).size;
  const fmtDay = (iso: string) => {
    const d = new Date(iso + "T00:00:00");
    return isNaN(+d) ? iso : d.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
  };
const totalDaysPlanned = rows.reduce((s, r) => s + r.daysPlanned, 0);
  const teamDayGoal = rows.reduce((s, r) => s + goalsFor(r.userId).days, 0);
const teamMoneyGoal = rows.reduce((s, r) => s + goalsFor(r.userId).money, 0);
  /** How many consultants sit below their minimum, meet it or reach the high tier. */
  /** Where a consultant stands overall: below if any target is missed, high if all are high. */
  const rowTone = (r: Row): TmTone => {
    const g = goalsFor(r.userId);
    const set = [tmTone(g.days, g.daysHigh, r.daysDone), tmTone(g.money, g.moneyHigh, r.amountDone)].filter((t) => t !== "none");
    return set.length === 0 ? "none" : set.includes("red") ? "red" : set.every((t) => t === "purple") ? "purple" : "green";
  };
  const teamTones = rows.reduce((acc, r) => {
    acc[rowTone(r)] += 1;
    return acc;
  }, { none: 0, red: 0, green: 0, purple: 0 } as Record<TmTone, number>);
  const teamTargeted = teamTones.red + teamTones.green + teamTones.purple;

  const dayPct = teamDayGoal > 0 ? (totalDays / teamDayGoal) * 100 : 0;
  const moneyPct = teamMoneyGoal > 0 ? (totalDone / teamMoneyGoal) * 100 : 0;
  const dayProjPct = teamDayGoal > 0 ? ((totalDays + totalDaysPlanned) / teamDayGoal) * 100 : 0;
  const moneyProjPct = teamMoneyGoal > 0 ? ((totalDone + totalPlanned) / teamMoneyGoal) * 100 : 0;
  const RING_R = 34;
  const RING_C = 2 * Math.PI * RING_R;
  const ring = (p: number) => ({
    strokeDasharray: `${(Math.min(100, p) / 100) * RING_C} ${RING_C}`,
  });

  /** Switch to custom, seeding the range with the month in view the first time. */
  const openCustom = () => {
    if (!rangeFrom && !rangeTo) {
      const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
      setRangeFrom(toISO(first));
      setRangeTo(toISO(last));
    }
    setScope("custom");
  };

  // the two segmented controls in the header: their sliders sit on the active button, measured
  const tabsegRef = useRef<HTMLDivElement>(null);
  const segRef = useRef<HTMLDivElement>(null);
  useSegSlider(tabsegRef, `${tab}|${visibleTabs.map((t) => t.key).join(",")}`);
  useSegSlider(segRef, `${scope}|${tab}`);

  const step = (d: 1 | -1) =>
    setAnchor((a) =>
      scope === "year" ? new Date(a.getFullYear() + d, 0, 1)
      : scope === "week" ? addDays(a, d * 7)
      : new Date(a.getFullYear(), a.getMonth() + d, 1)
    );

  const label = (() => {
    if (scope === "all") return "All time";
    if (scope === "custom") return "Custom range";
    if (scope === "year") return `${anchor.getFullYear()}`;
    if (scope === "month") return `${MONTHS_FULL[anchor.getMonth()]} ${anchor.getFullYear()}`;
    const e = addDays(weekStart, 4);
    return `${MONTHS_SHORT[weekStart.getMonth()]} ${weekStart.getDate()} – ${MONTHS_SHORT[e.getMonth()]} ${e.getDate()}`;
  })();

  /**
   * Deep per-consultant analytics for the expanded row, computed over the
   * current scope. Splits work into billable (client + has a rate) vs
   * client-facing-unbilled vs internal; derives averages, blended rate,
   * utilisation and a per-period trend.
   */
  /**
   * Two-tier marginal bonus on an invoiced amount.
   * Gate: must meet the minimum days AND billing to earn anything.
   * Up to the high billing threshold pays pct1; the excess above it pays pct2.
   */
  const computeBonus = (amount: number, days: number, cap: CapValue | undefined) => {
    if (!cap) return { amount: 0, tier: 0 as 0 | 1 | 2, minMet: false, highMet: false };
    const { minDays, minBilling, bonusPct1, highDays, highBilling, bonusPct2 } = cap;
    // Minimum tier: BOTH the days and the billing minimums must be met.
    const hasMin = minDays != null || minBilling != null;
    const minMet = hasMin
      && (minDays == null || days >= minDays)
      && (minBilling == null || amount >= minBilling);
    if (!minMet) return { amount: 0, tier: 0 as 0 | 1 | 2, minMet: false, highMet: false };
    // High tier: again BOTH thresholds. When reached, the WHOLE invoiced
    // amount pays pct2 — the tiers are flat rates, not marginal brackets.
    const hasHigh = highBilling != null && bonusPct2 != null;
    const highMet = hasHigh
      && (highDays == null || days >= highDays)
      && (highBilling == null || amount >= highBilling);
    const p1 = (bonusPct1 ?? 0) / 100;
    const p2 = (bonusPct2 ?? 0) / 100;
    if (highMet) {
      return { amount: amount * p2, tier: 2 as const, minMet: true, highMet: true };
    }
    return { amount: amount * p1, tier: 1 as const, minMet: true, highMet: false };
  };

  const insightsFor = (uid: string) => {
    const mine = entries.filter((e) =>
      e.userId === uid && e.status !== "cancelled" && e.line !== "closure" && !noCount(e.line) && inScope(e.date)
    );

    let billableDays = 0, billableAmount = 0;
    let clientUnbilledDays = 0;   // client-facing but no rate/project → not invoiced
    let internalDays = 0;         // non-client work types
    const perDay: Record<string, { billable: number; total: number; amount: number }> = {};
    const rateSamples: number[] = [];

    mine.forEach((e) => {
      const p = e.projectId ? projects[e.projectId] : null;
      const isClientType = clientTypeIds.size === 0 ? !!p : clientTypeIds.has(e.typeId);
      const rate = p ? rateFor(p, e.line, uid).rate : 0;
      const billed = !!p && rate > 0 && isClientType && e.billable > 0;
      // For non-billed work, billable is 0, so measure real time worked instead.
      const worked = e.billable > 0 ? e.billable : e.durationDays;

      if (!perDay[e.date]) perDay[e.date] = { billable: 0, total: 0, amount: 0 };
      perDay[e.date].total += worked;

      if (billed) {
        billableDays += e.billable;
        billableAmount += e.billable * rate;
        perDay[e.date].billable += e.billable;
        perDay[e.date].amount += e.billable * rate;
        rateSamples.push(rate);
      } else if (isClientType) {
        clientUnbilledDays += worked;
      } else {
        internalDays += worked;
      }
    });

    const totalWorked = billableDays + clientUnbilledDays + internalDays;
    const blendedRate = billableDays > 0 ? billableAmount / billableDays : 0;
    const utilisation = totalWorked > 0 ? (billableDays / totalWorked) * 100 : 0;

    // INVOICED figures = bonus base. These follow the billing period (override),
    // not the work date, because bonuses are paid on what the client was invoiced.
    let invoicedAmount = 0, invoicedDays = 0;
    entries.forEach((e) => {
      if (e.userId !== uid || e.status === "cancelled" || e.line === "closure" || noCount(e.line)) return;
      if (!e.projectId) return;
      if (!inBillingScope(e)) return;
      const p = projects[e.projectId];
      if (!p) return;
      const isClientType = clientTypeIds.size === 0 ? !!p : clientTypeIds.has(e.typeId);
      const rate = rateFor(p, e.line, uid).rate;
      if (rate > 0 && isClientType && e.billable > 0) {
        invoicedAmount += e.billable * rate;
        invoicedDays += e.billable;
      }
    });

    // Scope length in business days & weeks, for averages
    let bizDays = 0;
    if (scope === "week") bizDays = 5;
    else if (scope === "month") bizDays = 22;
    else if (scope === "year") bizDays = 260;
    else if (scope === "custom") bizDays = businessDays(rangeFrom, rangeTo);
    else {
      // "all": span of logged dates
      const ds = mine.map((e) => e.date).filter(Boolean).sort();
      bizDays = ds.length ? businessDays(ds[0], ds[ds.length - 1]) : 0;
    }
    const weeks = bizDays > 0 ? bizDays / 5 : 0;
    const months = bizDays > 0 ? bizDays / 22 : 0;

    // Available capacity over the scope, from the consultant's configured full days/week.
    const cap = { ...genBonus, ...Object.fromEntries(
      Object.entries(capacity[uid] ?? {}).filter(([, v]) => v != null)) } as CapValue;
    // Full working days per week now comes from the weekly hours set in the
    // calendar settings: each open weekday contributes its hours (lunch already
    // removed) divided by the length of a billed day. A company open Mon-Thu
    // 9-18 with an hour for lunch therefore reads as 4 days, not a flat 5.
    const fullDaysWeek = weekDaysFromHours;
    const billTargetWeek = cap?.billableDays ?? null; // billable-days target
    // Available time from the Hours panel over the period actually viewed (real days,
    // minus holidays and vacations, up to today). For "all", the span they logged in.
    const [winFrom, winTo] = scope === "all"
      ? (() => { const ds = mine.map((e) => e.date).filter(Boolean).sort(); return [ds[0] ?? null, ds[ds.length - 1] ?? null] as [string | null, string | null]; })()
      : scopeWindow();
    const availableHours = availableHoursFor(uid, winFrom, winTo);
    const availableDays = hoursPerDay > 0 ? availableHours / hoursPerDay : 0;
    // Utilisation vs available time: how much of their capacity was billable.
    const capUtilisation = availableDays > 0 ? (billableDays / availableDays) * 100 : 0;
    // How much of capacity was worked at all (billable + unbilled + internal).
    const occupancy = availableDays > 0 ? (totalWorked / availableDays) * 100 : 0;
    const idleDays = Math.max(0, availableDays - totalWorked);

    const avgDaysWeek = weeks > 0 ? billableDays / weeks : 0;
    const avgAmountWeek = weeks > 0 ? billableAmount / weeks : 0;
    const avgDaysMonth = months > 0 ? billableDays / months : 0;
    const avgAmountMonth = months > 0 ? billableAmount / months : 0;
    const avgAmountDay = bizDays > 0 ? billableAmount / bizDays : 0;

    // Trend: bucket billable amount by period across the scope
    const trend: { label: string; amount: number; days: number }[] = [];
    const buckets: Record<string, { amount: number; days: number }> = {};
    const keyFor = (iso: string) => {
      const d = new Date(`${iso}T00:00:00`);
      if (scope === "week" || scope === "custom") return iso; // per day
      if (scope === "year" || scope === "all") return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      // month → per ISO week number within the month
      const wk = Math.ceil(d.getDate() / 7);
      return `W${wk}`;
    };
    mine.forEach((e) => {
      const p = e.projectId ? projects[e.projectId] : null;
      const rate = p ? rateFor(p, e.line, uid).rate : 0;
      const isClientType = clientTypeIds.size === 0 ? !!p : clientTypeIds.has(e.typeId);
      if (!(p && rate > 0 && isClientType)) return;
      const k = keyFor(e.date);
      if (!buckets[k]) buckets[k] = { amount: 0, days: 0 };
      buckets[k].amount += e.billable * rate;
      buckets[k].days += e.billable;
    });
    Object.entries(buckets).sort((a, b) => a[0].localeCompare(b[0])).forEach(([k, v]) =>
      trend.push({ label: k, amount: v.amount, days: v.days })
    );

    return {
      billableDays, billableAmount, clientUnbilledDays, internalDays, totalWorked,
      blendedRate, utilisation,
      invoicedAmount, invoicedDays,
      availableDays, availableHours, capUtilisation, occupancy, idleDays, fullDaysWeek, billTargetWeek,
      avgDaysWeek, avgAmountWeek, avgDaysMonth, avgAmountMonth, avgAmountDay,
      trend, activeDays: Object.keys(perDay).length,
    };
  };

  // Access gate: wait for the rules (never flash restricted data), then block
  // the whole page if nothing in Management is visible to this user.
  if (!access.ready) {
    return <div className="mg mg-dark"><LoadingOverlay /></div>;
  }
  if (!pageAllowed) {
    return (
      <div className="mg mg-dark">
        <div className="mg-noaccess">
          <span className="mg-noaccess-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" /><path d="M9.5 9.5l5 5M14.5 9.5l-5 5" /></svg>
          </span>
          <h2>{isBilling ? "No access to Billing" : "No access to Management"}</h2>
          <p>Your access hasn&apos;t been enabled. Ask an administrator to grant it in Management → Security.</p>
          <button className="mg-btn" onClick={() => navigate("/home")}>Back to home</button>
        </div>
      </div>
    );
  }

  return (
    <div ref={fhSet} onPointerMove={fhMove} onPointerLeave={fhLeave}
      className={`mg mg-tab-${tab} ${isBilling ? `bl2 bl2-v-${billView}` : tab === "team" || tab === "backlog" || tab === "billing" || tab === "bonus" || tab === "incoming" || tab === "department" ? "mg-dark mg-mod fh" : ""}`}>
      <LoadingOverlay show={loading && tab !== "department"} />
      {isBilling ? (
      <header className="mg-bar bl-bar">
        <h1 className="mg-title">Billing</h1>
        {lv(tab) === "own" && <span className="mg-own-chip" title="Your access to Billing is limited">{access.scope === "department" && access.team.length > 1 ? "Your department" : "Only your data"}</span>}
        <div className="bl-kind" role="tablist" aria-label="What to bill">
          {([["services", "Services", "M4 7h16M4 12h16M4 17h10"], ["licenses", "Licenses", "M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3"]] as const).map(([k, l, d]) => (
            <button key={k} type="button" role="tab" aria-selected={billKind === k} className={billKind === k ? "is-on" : ""} onClick={() => setBillKind(k)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg><span>{l}</span>
            </button>
          ))}
        </div>
        {billKind === "licenses" ? (
          <div className="bl-views is-lic" role="tablist" aria-label="Licenses">
            {LIC_VIEWS.map((v) => (
              <button key={v.key} type="button" role="tab" aria-selected={licView === v.key} className={licView === v.key ? "is-on" : ""} onClick={() => setLicView(v.key)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={v.icon} /></svg>
                <span>{v.label}</span>
              </button>
            ))}
          </div>
        ) : (
        <div className="bl-views" role="tablist" aria-label="Billing" data-v={billView}>
          {BILL_VIEWS.map((v) => (
            <button key={v.key} type="button" role="tab" aria-selected={billView === v.key} className={billView === v.key ? "is-on" : ""} title={v.title}
              onClick={() => setBillView(v.key)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={v.icon} /></svg>
              <span>{v.label}</span>
            </button>
          ))}
        </div>
        )}
        <span className="bl-sp" />
        {billKind === "licenses" && <span className="bl-slot" ref={setLicSlot} />}
        {billKind === "services" && billView === "invoices" && (
          <div className="bl-month">
            <button type="button" onClick={() => step(-1)} aria-label="Previous month">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <span className="bl-month-t">{label}</span>
            <button type="button" onClick={() => step(1)} aria-label="Next month">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18l6-6-6-6" /></svg>
            </button>
          </div>
        )}
        {billKind === "services" && billView === "invoices" && lv("saved_days") !== "none" && (
          <button type="button" className="bl-well" onClick={() => setShowBank(true)} title="Saved days bank">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M8 4v5" /></svg>
            Saved days
          </button>
        )}
        <span className="bl-slot" ref={setBillSlot} />
        {(lv("settings") === "all" || lv("security") === "all") && (
          <button type="button" className="bl-gear" onClick={() => { setCapFocusUser(null); setShowSettings(true); }} aria-label="Settings" title="Settings">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
          </button>
        )}
      </header>
      ) : (
      <header className="mg-bar">
        <div className="mg-bar-left">
          <button className="mg-home" onClick={() => navigate("/home")} aria-label="Back to home">‹</button>
          <h1 className="mg-title">{isBilling ? "Billing" : "Management"}</h1>
          {!isBilling && <div className="mg-tabseg" data-tab={tab} ref={tabsegRef}>
            <span className="mg-tabseg-slider" style={{ transform: `translateX(${Math.max(0, visibleTabs.findIndex((t) => t.key === tab)) * 84}px)` }} />
            {visibleTabs.map((t) => (
              <button key={t.key} className={tab === t.key ? "is-on" : ""}
                onClick={() => { if (t.key === tab) return; mgCrossfade(fhRef.current); setTab(t.key); if (t.key === "billing") setScope("month"); }}>
                {t.label}
              </button>
            ))}
          </div>}
          {lv(tab) === "own" && (access.scope === "department" && access.team.length > 1
            ? <span className="mg-own-chip" title="Your access to this tab is limited to your department">Your department</span>
            : <span className="mg-own-chip" title="Your access to this tab is limited to your own data">Only your data</span>)}
        </div>

        <div className="mg-nav">
          {tab !== "billing" && tab !== "backlog" && tab !== "bonus" && tab !== "department" && (
          <div className="mg-seg" data-scope={scope} ref={segRef}>
            <span className="mg-seg-slider" />
            {(
              <>
                <button className={scope === "week" ? "is-on" : ""} onClick={() => setScope("week")}>Week</button>
                <button className={scope === "month" ? "is-on" : ""} onClick={() => setScope("month")}>Month</button>
                <button className={scope === "year" ? "is-on" : ""} onClick={() => setScope("year")}>Year</button>
                <button className={scope === "all" ? "is-on" : ""} onClick={() => setScope("all")}>All</button>
                <button className={scope === "custom" ? "is-on" : ""} onClick={openCustom}>Custom</button>
              </>
            )}
          </div>
          )}

          {tab === "department" && <DeptPick spaces={deptSpaces} value={deptNow?.key ?? null} onPick={pickDept} />}

          {tab === "backlog" && (
            <div className="mg-asof">
              <span className="mg-asof-label">Backlog as of</span>
              <DatePicker value={backlogAsOf} onChange={setBacklogAsOf} placeholder="Today" />
            </div>
          )}

          {tab === "bonus" && (
            <div className="mg-asof">
              <span className="mg-asof-label">Bonus as of</span>
              <DatePicker value={bonusAsOf} onChange={(d) => d && setBonusAsOf(d)} placeholder="Today" />
            </div>
          )}

          {tab !== "backlog" && tab !== "bonus" && tab !== "department" && (scope === "custom" ? (
            <div className="mg-range">
              <span className="mg-range-field">
                <DatePicker value={rangeFrom} onChange={setRangeFrom} placeholder="From" />
              </span>
              <span className="mg-range-arrow">→</span>
              <span className="mg-range-field">
                <DatePicker value={rangeTo} onChange={setRangeTo} placeholder="To" />
              </span>
              {rangeFrom && rangeTo && (
                <span className="mg-range-count">
                  {businessDays(rangeFrom, rangeTo)} working days
                </span>
              )}
            </div>
          ) : (
            <>
              {scope !== "all" && <button className="mg-btn" onClick={() => step(-1)} aria-label="Previous">‹</button>}
              <MgPeriodPicker scope={scope} anchor={anchor} label={label} onPick={(d) => setAnchor(d)} />
              {scope !== "all" && <button className="mg-btn" onClick={() => step(1)} aria-label="Next">›</button>}
            </>
          ))}

          {tab === "billing" && lv("saved_days") !== "none" && (
            <button className="mg-btn mg-bank" onClick={() => setShowBank(true)} title="Saved days bank">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M8 4v5" /></svg>
              Saved days
            </button>
          )}

          {(lv("settings") === "all" || lv("security") === "all") && (
            <button className="mg-btn mg-gear" onClick={() => { setCapFocusUser(null); setShowSettings(true); }} aria-label="Settings" title="Settings">⚙</button>
          )}
        </div>
      </header>
      )}

      {/* Same-size placeholders while a tab has no headline cards yet (loading). */}
      {tab !== "department" && !isBilling && <div className="mg-hero-skel" aria-hidden="true">
        {Array.from({ length: tab === "billing" ? 5 : tab === "incoming" ? 3 : 4 }, (_, i) => (
          <span key={i} style={tmVars({ "--i": i })}><i /><b /><em /></span>
        ))}
      </div>}

      {targetFor && (
        <UserTargetModal
          name={people[targetFor] ?? "—"}
          general={{
            minPerWeek: targets.minPerWeek,
minPerMonth: targets.minPerMonth,
            minRevenueWeek: targets.minRevenueWeek,
            minRevenueMonth: targets.minRevenueMonth,
          }}
         value={userTargets[targetFor] ?? { minPerWeek: null, minPerMonth: null, minRevenueWeek: null, minRevenueMonth: null }}
          onSave={(v) => saveUserTarget(targetFor, v)}
          onClose={() => setTargetFor(null)}
        />
      )}

      {showBank && (
        <SavedDaysModal
          seesAll={lv("saved_days") === "all"}
          myUserId={myUserId}
          people={people}
          clientNames={clientNames}
          roles={roles}
          projectNames={Object.fromEntries(Object.values(projects).map((p) => [
            p.id,
            `${clientNames[p.clientId] ?? "Client"} · ${typeNames[p.typeId] ?? "Service"}`,
          ]))}
          onClose={() => setShowBank(false)}
        />
      )}

      {showSettings && (
        <CalendarSettingsModal
          types={workTypes}
          setTypes={setWorkTypes}
          targets={targets}
          setTargets={setTargets}
          cutoffs={cutoffs}
          setCutoffs={setCutoffs}
          defaultCutoffDay={defaultCutoffDay}
          setDefaultCutoffDay={setDefaultCutoffDay}
          genBonus={genBonus}
          setGenBonus={setGenBonus}
          hoursPerDay={hoursPerDay}
          setHoursPerDay={setHoursPerDay}
          managementMode
          securityPanel={access.isAdmin ? <div className="mg-sec-embed"><PageSecurity page="management" /></div> : undefined}
          notifyPanel={<HandoffAlertsSettings canEdit={lv("settings") === "all"} />}
          securityOnly={lv("settings") !== "all"}
          consultants={allRows.filter((r) => !inactive.has(r.userId)).map((r) => ({ userId: r.userId, name: r.name }))}
          capacity={capacity}
          onCapacityChange={changeCapacity}
          onCapacitySave={saveCapacity}
          capSavedId={capSavedId}
          initialCapOpen={capFocusUser}
          onClose={() => { setCapFocusUser(null); closeSettings(); }}
        />
      )}

{tab === "team" ? (
      <div className="tm" onPointerMove={tmSpotlight}>
        {/* Two headline cards on the dark band, same as before: realized
            against goal in an arc, planned vs realized on click. */}
        <section className="tm-hero">
          <TeamStrip
            days={{ done: totalDays, planned: totalDaysPlanned, goal: teamDayGoal, proj: dayProjPct }}
            money={{ done: totalDone, planned: totalPlanned, goal: teamMoneyGoal, proj: moneyProjPct }}
            fmtD={(n: number) => (+n.toFixed(n < 100 ? 2 : 0)).toLocaleString()}
            fmtM={(n: number) => Math.round(n).toLocaleString()}
            people={rows.map((r) => ({ id: r.userId, name: r.name, tone: rowTone(r), rate: r.daysDone > 0 ? r.amountDone / r.daysDone : 0 }))}
            tones={teamTones} targeted={teamTargeted}
            rate={totalDays > 0 ? totalDone / totalDays : 0}
            daysPer={rows.length ? totalDays / rows.length : 0} each={rows.length ? totalDone / rows.length : 0} />
        </section>

        <section className="tm-sheet">
          <header className="tm-sheet-h">
            {searchOpen ? (
              <div className="tm-search is-open">
                <svg className="tm-search-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
                <input
                  className="tm-search-input"
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setSearchHi(0); }}
                  placeholder="Search consultants…"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Escape") { setSearchOpen(false); setSearchQuery(""); }
                    else if (e.key === "ArrowDown") { e.preventDefault(); setSearchHi((h) => Math.min(h + 1, searchSuggestions.length - 1)); }
                    else if (e.key === "ArrowUp") { e.preventDefault(); setSearchHi((h) => Math.max(h - 1, 0)); }
                    else if (e.key === "Enter" && searchSuggestions[searchHi]) {
                      e.preventDefault();
                      const s = searchSuggestions[searchHi];
                      setSearchQuery(s.name); setSearchHi(0);
                    }
                  }}
                />
                {searchQuery && (
                  <button className="tm-search-clear" onClick={() => { setSearchQuery(""); setSearchHi(0); }} aria-label="Clear search"><svg className="x-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg></button>
                )}
                <button className="tm-search-close" onClick={() => { setSearchOpen(false); setSearchQuery(""); }} aria-label="Close search">Done</button>
                {searchSuggestions.length > 0 && (
                  <div className="tm-search-drop">
                    {searchSuggestions.map((s, i) => (
                      <button
                        key={s.userId}
                        className={`tm-search-opt ${i === searchHi ? "is-hi" : ""}`}
                        onMouseEnter={() => setSearchHi(i)}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setSearchQuery(s.name);
                          setSearchHi(0);
                        }}
                      >
                        <span className="tm-search-av"><PicOr name={s.name}>{s.name.charAt(0).toUpperCase()}</PicOr></span>
                        <span>{s.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <button className="tm-sheet-title" onClick={() => setSearchOpen(true)} title="Search consultants">
                <h2>Consultants <span className="tm-count">{filteredRows.length}</span></h2>
                <svg className="tm-title-search" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
              </button>
            )}
            <span className="tm-legend" aria-label="Status colours">
              <span className="tone-red"><i />Below minimum</span>
              <span className="tone-green"><i />Minimum met</span>
              <span className="tone-purple"><i />High tier</span>
            </span>
          </header>

          {loading ? (
            <PageLoader fill={false} size={80} label="Loading the team" />
          ) : rows.length === 0 ? (
            <p className="tm-empty">No consultants found for this period. Anyone on a project team, or with time logged, shows up here.</p>
          ) : filteredRows.length === 0 ? (
            <p className="tm-empty">No consultant matches “{searchQuery}”.</p>
          ) : (
            <div className="tm-list">
              {connectorEntries.length > 0 && (
                <button className="cn-card" onClick={() => setConnOpen(true)}>
                  <span className="cn-card-ic" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M8 12h8" /><circle cx="5" cy="12" r="2.4" /><circle cx="19" cy="12" r="2.4" /><path d="M12 8V5M12 19v-3" /></svg>
                  </span>
                  <div className="cn-card-txt">
                    <span className="cn-card-name">{noCountName}</span>
                    <span className="cn-card-sub">{connectorPeople} {connectorPeople === 1 ? "person" : "people"} · {connectorEntries.length} {connectorEntries.length === 1 ? "entry" : "entries"} · tap for detail</span>
                  </div>
                  <div className="cn-card-fig">
                    <b>{(+connectorDaysTotal.toFixed(2)).toLocaleString()} d</b>
                    <span>{Math.round(connectorValueTotal).toLocaleString()} €</span>
                  </div>
                  <svg className="cn-card-go" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
                </button>
              )}
              {filteredRows.map((r, ri) => {
                const open = expanded === r.userId;
                const g = goalsFor(r.userId);
                const projectCount = new Set(Object.keys(r.byProject).map((k) => k.split("|")[0])).size;
                return (
                  <Fragment key={r.userId}>
                    <TeamCard
                      index={ri}
                      userId={r.userId}
                      name={r.name}
                      projectCount={projectCount}
                      daysDone={r.daysDone}
                      amountDone={r.amountDone}
                      daysPlanned={r.daysPlanned}
                      amountPlanned={r.amountPlanned}
                      goals={{
                        ...g,
                        // Only their own saved values count as custom; goalsFor merges in the company defaults first.
                        custom: Object.values(capacity[r.userId] ?? {}).some((v) => v != null),
                      }}
                      onOpen={() => setExpanded(open ? null : r.userId)}
                    />
                {open && (() => {
                      const ins = insightsFor(r.userId);
                      const utilSlices = [
                        { key: "bill", label: "Billable", days: ins.billableDays, color: "var(--forest)" },
                        { key: "unbilled", label: "Client · unbilled", days: ins.clientUnbilledDays, color: "#e0a03e" },
                        { key: "internal", label: "Internal", days: ins.internalDays, color: "#8aa0b5" },
                        { key: "idle", label: "Idle / available", days: ins.idleDays, color: "rgba(10,111,77,0.1)" },
                      ].filter((s) => s.days > 0.01);
                      // Bar is measured against available capacity when we know it, else against worked time.
                      const barBase = ins.availableDays > 0 ? ins.availableDays : (ins.totalWorked || 1);
                      // Their own bonus where they have one, the company's otherwise.
                      const cap = { ...genBonus, ...Object.fromEntries(
                        Object.entries(capacity[r.userId] ?? {}).filter(([, v]) => v != null)) } as CapValue;

                      /**
                       * Capacity against the hours the company actually works.
                       * "worked" is every hour with something on it, billable or
                       * not; "billable" is the share of those that reach a
                       * client, with days converted at the configured rate.
                       */
                      const cw = (() => {
                        const mine = entries.filter(
                          (e) => e.userId === r.userId && e.status !== "cancelled" && inScope(e.date));
                        const worked = mine.reduce((s, e) => s + e.durationMin / 60, 0);

                        // Available hours: the whole period on the Hours panel (holidays and
                        // vacations out, up to today) — not only the days they logged.
                        const available = ins.availableHours;

                        const billable = r.daysDone * hoursPerDay + r.hoursDone;
                        return {
                          available, worked, billable,
                          workedPct: available > 0 ? (worked / available) * 100 : 0,
                          billablePct: available > 0 ? (billable / available) * 100 : 0,
                        };
                      })();

                      const bonusInvoiced = computeBonus(ins.invoicedAmount, ins.invoicedDays, cap);
                      const showBonus = !!cap && (cap.minDays != null || cap.minBilling != null || cap.bonusPct1 != null);
                      // Same period the header shows, so the pop-up never reads "This month"
                      // while you're looking at another one.
                      const fmtIso = (iso: string) => {
                        const d = new Date(`${iso}T00:00:00`);
                        return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
                      };
                      const scopeLabel = scope === "custom"
                        ? (rangeFrom && rangeTo ? `${fmtIso(rangeFrom)} – ${fmtIso(rangeTo)}` : "Custom range")
                        : label;

                      const projectRows = Object.entries(r.byProject).map(([key, v]) => {
                        const pid = key.split("|")[0];
                        const hourly = hourProjects.has(pid);
                        return {
                          key,
                          client: clientNames[projects[pid]?.clientId ?? ""] ?? "\u2014",
                          service: typeNames[projects[pid]?.typeId ?? ""] || "No service",
                          rateKind: roleNameOf(v.rateKind, roles),
                          rate: v.rate,
                          hourly,
                          amountPlanned: v.amountPlanned,
                          daysPlanned: v.daysPlanned,
                          amountDone: v.amountDone,
                          daysDone: v.daysDone,
                          kickoff: projects[pid]?.kickoff ?? null,
                          signedDays: (projects[pid]?.lines ?? []).reduce((n, l) => n + l.days, 0),
                          split: (() => {
                            const used = consumedByProject.get(pid) ?? {};
                            const keys = [...(projects[pid]?.lines ?? []).map((l) => l.roleId), ...Object.keys(used)]
                              .filter((k, i, a) => a.indexOf(k) === i);
                            return keys.map((k, i) => {
                              const at = roles.findIndex((x) => x.id === k);
                              return {
                                key: k, name: roleNameOf(k, roles), color: roleColor(roles[at], at < 0 ? i : at),
                                signed: (projects[pid]?.lines ?? []).filter((l) => l.roleId === k).reduce((n, l) => n + l.days, 0),
                                used: used[k] ?? 0,
                              };
                            });
                          })(),
                        };
                      });

                      const renderLedger = (key: string) => {
                        const projId = key.split("|")[0];
                        const kind = key.split("|")[1];
                        const v = r.byProject[key];
                        const u = hourProjects.has(projId) ? "h" : "d";
                        const feed = entries
                          .filter((e) =>
                            e.userId === r.userId && e.projectId === projId &&
                            e.status !== "cancelled" && e.line !== "closure" &&
                            inScope(e.date) && e.line === kind)
                          .sort((a, b) => a.date.localeCompare(b.date));
                        return (
                          <>
                            <div className="cm-dl-head">
                              <span>Date</span><span>Status</span>
                              <span className="cm-r">{u === "h" ? "Hours" : "Days"}</span><span className="cm-r">Value</span>
                            </div>
                            {feed.length === 0 ? (
                              <p className="cm-empty" style={{ padding: "6px 4px" }}>No entries.</p>
                            ) : feed.map((e) => (
                              <div className="cm-dl-row" key={e.id}>
                                <span className="cm-dl-date" title={e.date}>
                                  {(() => { const d = new Date(e.date + "T00:00:00"); return isNaN(+d) ? e.date : d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" }); })()}
                                  {e.billingPeriod && <span className="cm-dl-moved">→ {e.billingPeriod}</span>}
                                </span>
                                <span className={`cm-dl-status is-${e.status}`}>{e.status}</span>
                                <span className="cm-r">{e.billable.toFixed(2)}</span>
                                <span className="cm-r">{Math.round(e.billable * v.rate).toLocaleString()} €</span>
                              </div>
                            ))}
                          </>
                        );
                      };

                      return (
                        <ConsultantModal
                          userId={r.userId}
                          name={r.name}
                          scopeLabel={scopeLabel}
                          scope={scope}
                          hoursPerDay={hoursPerDay}
                          ins={ins}
                          cap={showBonus ? cap : null}
                          showBonus={showBonus}
                          bonusInvoiced={bonusInvoiced}
                          cw={cw.available > 0 ? cw : null}
                          capMode={capMode}
                          onToggleCap={() => setCapMode((m) => (m === "worked" ? "billable" : "worked"))}
                          projectRows={projectRows}
                          projOpenKey={projOpen && projOpen.startsWith(r.userId + "|") ? projOpen.slice(r.userId.length + 1) : null}
                          onToggleProject={(key) => {
                            const full = `${r.userId}|${key}`;
                            setProjOpen(projOpen === full ? null : full);
                          }}
                          renderLedger={renderLedger}
                          onShiftPeriod={shiftPeriod}
                          canPrevPeriod={true}
                          canNextPeriod={canNextPeriod}
                          onClose={() => setExpanded(null)}
                        />
                      );
                    })()}
                  </Fragment>
                );
              })}
            </div>
          )}
        </section>

        {connOpen && (
          <div className="cn-backdrop" onMouseDown={() => setConnOpen(false)}>
            <div className="cn-modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
              <header className="cn-head">
                <div>
                  <span className="cn-eyebrow">{noCountName}</span>
                  <h3 className="cn-title">Who did what · which project · when</h3>
                </div>
                <div className="cn-tot">
                  <b>{(+connectorDaysTotal.toFixed(2)).toLocaleString()} d</b>
                  <span>{Math.round(connectorValueTotal).toLocaleString()} €</span>
                </div>
                <button className="cn-x" onClick={() => setConnOpen(false)} aria-label="Close">×</button>
              </header>
              <div className="cn-tbl">
                <div className="cn-tr cn-tr-h">
                  <span>Date</span><span>Consultant</span><span>Client · Project</span><span className="cn-r">Days</span><span className="cn-r">Value</span>
                </div>
                <div className="cn-scroll">
                  {connectorEntries.map((e, i) => (
                    <div className="cn-tr" key={i}>
                      <span className="cn-date">{fmtDay(e.date)}</span>
                      <span className="cn-user">{e.user}</span>
                      <span className="cn-proj"><ClientLogo className="mg-logo mg-logo-xs" name={e.client} /><b>{e.client}</b> · {e.project}{roles.filter((x) => !x.countsForTarget).length > 1 ? ` · ${e.role}` : ""}</span>
                      <span className="cn-r cn-d">{(+e.days.toFixed(2)).toLocaleString()}</span>
                      <b className="cn-r cn-v">{Math.round(e.value).toLocaleString()} €</b>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
      ) : tab === "backlog" ? (
        <div className="mg-backlog-wrap">
          <BacklogPanel
            entries={entries}
            projects={projects}
            clientNames={clientNames}
            typeNames={typeNames}
            people={people}
            roles={roles}
            hourProjects={hourProjects}
            hoursPerDay={hoursPerDay}
            scope={scope}
            anchor={anchor}
            rangeFrom={rangeFrom}
            rangeTo={rangeTo}
            mainRoleByService={mainRoleByService}
            asOf={backlogAsOf}
            lockUser={lvBacklog === "own" && access.team.length <= 1 ? access.team[0] ?? "__nobody" : undefined}
            onlyUsers={lvBacklog === "own" && access.team.length > 1 ? access.team : undefined}
            homeLink={homeLink}
          />
          {loadingAll && <LoadingOverlay subtle />}
        </div>
      ) : tab === "billing" && isBilling && billKind === "licenses" ? (
        <LicenseBilling view={licView} slot={licSlot} />
      ) : tab === "billing" ? (
        <BillingPanel
          entries={billingScope.entries}
          projects={billingScope.projects}
          clientNames={clientNames}
          typeNames={typeNames}
          people={people}
          roles={roles}
          hourProjects={hourProjects}
          anchor={anchor}
          cutoffs={cutoffs}
          defaultCutoffDay={defaultCutoffDay}
          homeLink={homeLink}
          view={billView}
          onView={setBillView}
          newSlot={billSlot}
        />
      ) : tab === "bonus" ? (
        <BonusPanel
          entries={entries.map((e) => ({
            id: e.id, userId: e.userId, projectId: e.projectId, date: e.date,
            billable: e.billable, status: e.status, line: e.line, typeId: e.typeId,
            billingPeriod: e.billingPeriod, durationMin: e.durationMin,
          }))}
          projects={projects}
          people={people}
          clientNames={clientNames}
          clientTypeIds={clientTypeIds}
          clientRoles={roles}
          cutoffs={cutoffs}
          defaultCutoffDay={defaultCutoffDay}
          asOf={bonusAsOf}
          hourProjects={hourProjects}
          hoursPerDay={hoursPerDay}
          onlyUser={lvBonus === "own" && access.team.length <= 1 ? access.team[0] ?? "__nobody" : undefined}
          onlyUsers={lvBonus === "own" && access.team.length > 1 ? access.team : undefined}
          canEdit={lv("settings") === "all" && lvBonus === "all"}
          canPay={lvBonus === "all"}
          legacy={{ general: genBonus, perPerson: capacity, lag: bonusLag }}
        />
      ) : tab === "department" ? (
        <DeptDrive key={deptNow?.key ?? "none"} people={people} myId={access.userId} dept={deptNow} noSpace={deptList !== null && deptSpaces.length === 0} />
      ) : (
        <IncomingPanel />
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════
   Management › Department — the department's shared directory
   (65_department_drive.sql). Folders of any depth, uploaded files, links and
   notes; personal pins; a search that looks at everything as you type.
   ═══════════════════════════════════════════════════════════════════════ */
interface DdFolder { id: string; dept_key: string; parent_id: string | null; name: string; color: string | null; sort: number; created_by: string | null; created_at: string; updated_at: string }
interface DdItem {
  id: string; dept_key: string; folder_id: string | null; kind: "file" | "link" | "note" | "table"; name: string;
  storage_path: string | null; mime: string | null; size_bytes: number | null; url: string | null; body: string | null; tags: string[];
  created_by: string | null; updated_by: string | null; created_at: string; updated_at: string;
}
const DD_BUCKET = "dept-files";
const DD_MISSING = /relation|does not exist|schema cache|Could not find the table/i;
const ddNorm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const ddSize = (b: number | null) => (!b ? "" : b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`);
/** What a file is, as a short label and a colour. */
function ddKind(it: Pick<DdItem, "kind" | "name" | "mime">): { label: string; color: string } {
  if (it.kind === "link") return { label: "LINK", color: "#3c8fd6" };
  if (it.kind === "note") return { label: "NOTE", color: "#e0a13c" };
  if (it.kind === "table") return { label: "TABLE", color: "#12915f" };
  const ext = it.name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf" || it.mime === "application/pdf") return { label: "PDF", color: "#d64545" };
  if (["doc", "docx", "odt", "rtf", "txt", "md"].includes(ext)) return { label: ext === "txt" || ext === "md" ? "TXT" : "DOC", color: "#2b6cd9" };
  if (["xls", "xlsx", "csv", "ods"].includes(ext)) return { label: ext === "csv" ? "CSV" : "XLS", color: "#12915f" };
  if (["ppt", "pptx", "key", "odp"].includes(ext)) return { label: "PPT", color: "#e0662b" };
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "avif"].includes(ext) || it.mime?.startsWith("image/")) return { label: "IMG", color: "#8b5cf6" };
  if (["mp4", "mov", "webm", "avi"].includes(ext) || it.mime?.startsWith("video/")) return { label: "VID", color: "#db2777" };
  if (["zip", "rar", "7z", "gz"].includes(ext)) return { label: "ZIP", color: "#64748b" };
  return { label: ext ? ext.slice(0, 4).toUpperCase() : "FILE", color: "#64748b" };
}
const isImg = (it: DdItem) => ddKind(it).label === "IMG";

const DdIco = {
  folder: <svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h4.1c.7 0 1.3.3 1.8.8L12.6 6H18.5A2.5 2.5 0 0 1 21 8.5v9A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z" /></svg>,
  search: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>,
  pin: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4h6l-1 5 3 3v2H7v-2l3-3z" /><path d="M12 14v6" /></svg>,
  pinOn: <svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4h6l-1 5 3 3v2H7v-2l3-3z" /><path d="M12 14v6" fill="none" /></svg>,
  plus: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>,
  up: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4M7 9l5-5 5 5M5 20h14" /></svg>,
  link: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></svg>,
  note: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5M9 13h7M9 17h5" /></svg>,
  table: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9.5h18M3 15h18M9 4v16" /></svg>,
  newFolder: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M12 11v5M9.5 13.5h5" /></svg>,
  grid: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"><rect x="4" y="4" width="7" height="7" rx="1.6" /><rect x="13" y="4" width="7" height="7" rx="1.6" /><rect x="4" y="13" width="7" height="7" rx="1.6" /><rect x="13" y="13" width="7" height="7" rx="1.6" /></svg>,
  list: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" /></svg>,
  more: <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>,
  chev: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>,
  x: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>,
  dl: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>,
  ext: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>,
  home: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V20h14V9.5" /></svg>,
  clock: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>,
};

/* The department's directory works like a client's (Clients › Folders): a tree on the left,
   the open folder as cards or a list, real app logos, pick several (click · ⌘/Ctrl · Shift ·
   drag a box), drag onto a folder, cut / copy / paste / duplicate, rename in place, right-click
   menus everywhere, back / forward / up, search, drop files from the computer. Links, notes and
   tables live next to the files. Same look as the client explorer (its xpl- styles). */
type DxKey = string;                       // "d:<folder id>" or "f:<item id>"
const dxD = (id: string) => `d:${id}`;
const dxF = (id: string) => `f:${id}`;
const dxIsD = (k: DxKey) => k.startsWith("d:");
const dxId = (k: DxKey) => k.slice(2);
type DxSort = "name" | "kind" | "size" | "date";
type DxRow = { key: DxKey; kind: "folder"; f: DdFolder } | { key: DxKey; kind: "item"; f: DdItem };
const DX_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const DX_MOD = DX_MAC ? "⌘" : "Ctrl+";
const DX_ICO = {
  link: "M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1",
  note: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5",
  table: "M3 4h18v16H3zM3 9.5h18M3 15h18M9 4v16",
  plus: "M12 5v14M5 12h14",
};
const dxRead = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const dxWrite = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } };
const dxSafe = (n: string) => n.replace(/[^\w.\-]+/g, "_");
const dxDate = (iso?: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso), now = new Date();
  if (d.toDateString() === now.toDateString()) return `Today, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
};
const DX_WORDS: Record<string, string> = { MSG: "E-mail", EML: "E-mail", PDF: "PDF document", DOC: "Word document", XLS: "Spreadsheet", CSV: "CSV table", PPT: "Presentation", IMG: "Image", VID: "Video", ZIP: "Archive", TXT: "Text", LINK: "Link", NOTE: "Note", TABLE: "Table" };
const dxWord = (it: DdItem) => { const l = ddKind(it).label; return DX_WORDS[l] ?? `${l} file`; };
/** A file shows its real app logo; links, notes and tables a labelled page. */
function DxArt({ it, thumb, size }: { it: DdItem; thumb?: string; size: number }) {
  if (it.kind === "file") return <FileArt f={{ name: it.name, mime: it.mime }} thumb={thumb} size={size} />;
  const tone = it.kind === "link" ? "sky" : it.kind === "note" ? "orange" : "green";
  const label = it.kind === "link" ? "LINK" : it.kind === "note" ? "NOTE" : "TABLE";
  return (
    <span className={`xpl-doc is-${tone} dx-doc`} style={{ width: size * 0.78, height: size } as CSSProperties}>
      <svg viewBox="0 0 44 56" aria-hidden="true">
        <path className="xpl-doc-page" d="M6 2h22l14 14v34a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4z" />
        <path className="xpl-doc-fold" d="M28 2v10a4 4 0 0 0 4 4h10z" />
      </svg>
      <i className="dx-doc-ico"><Ic d={DX_ICO[it.kind]} s={Math.max(10, Math.round(size * 0.3))} /></i>
      <b>{label}</b>
    </span>
  );
}

/** Many departments: one raised pill (colour dot · name · chevron) that opens a list. */
function DeptMenu({ spaces, value, onPick }: { spaces: Department[]; value: string | null; onPick: (k: string) => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const cur = spaces.find((d) => d.key === value) ?? spaces[0];
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div className={`mg-dm ${open ? "is-open" : ""}`} ref={wrap}>
      <button type="button" className="mg-dm-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} style={{ ["--dc" as string]: cur?.color ?? "#12b57f" } as CSSProperties}>
        <i className="mg-dm-dot" />
        <span>{cur?.name ?? "Department"}</span>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="mg-dm-pop" role="listbox" aria-label="Department">
          <div className="mg-dm-list">
            {spaces.map((d) => (
              <button key={d.key} type="button" role="option" aria-selected={d.key === cur?.key} className={d.key === cur?.key ? "is-on" : ""}
                onClick={() => { onPick(d.key); setOpen(false); }} style={{ ["--dc" as string]: d.color } as CSSProperties}>
                <i className="mg-dm-dot" /><span>{d.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** The department picker in Management's header (Department tab). */
function DeptPick({ spaces, value, onPick }: { spaces: Department[]; value: string | null; onPick: (k: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useSegSlider(ref, `${value}|${spaces.map((d) => d.key).join(",")}`);
  if (!spaces.length) return null;
  if (spaces.length > 5) return <DeptMenu spaces={spaces} value={value} onPick={onPick} />;
  return (
    <div className="mg-seg mg-dseg" ref={ref} role="tablist" aria-label="Department">
      <span className="mg-seg-slider" />
      {spaces.map((d) => (
        <button key={d.key} role="tab" aria-selected={d.key === value} className={d.key === value ? "is-on" : ""} onClick={() => onPick(d.key)} style={{ ["--dc" as string]: d.color } as CSSProperties}>
          <i className="mg-dseg-dot" />{d.name}
        </button>
      ))}
    </div>
  );
}

function DeptDrive({ people, myId, dept, noSpace }: { people: Record<string, string>; myId: string | null; dept: Department | null; noSpace: boolean }) {
  const space = dept?.key ?? null;
  const deptName = dept?.name ?? "Department";
  const [folders, setFolders] = useState<DdFolder[]>([]);
  const [items, setItems] = useState<DdItem[]>([]);
  const [tenant, setTenant] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [missing, setMissing] = useState(false);
  const [cwd, setCwdRaw] = useState<string | null>(null);
  const [hist, setHist] = useState<{ back: (string | null)[]; fwd: (string | null)[] }>({ back: [], fwd: [] });
  const [view, setViewRaw] = useState<"grid" | "list">(() => dxRead<"grid" | "list">("dx.view", "grid"));
  const [sort, setSortRaw] = useState<{ k: DxSort; asc: boolean }>(() => dxRead("dx.sort", { k: "name" as DxSort, asc: true }));
  const [sel, setSel] = useState<Set<DxKey>>(() => new Set());
  const anchor = useRef<DxKey | null>(null);
  const [renaming, setRenaming] = useState<DxKey | null>(null);
  const [treeRen, setTreeRen] = useState<string | null>(null);   // a folder being renamed in the tree
  const [clip, setClip] = useState<{ mode: "cut" | "copy"; keys: DxKey[] } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [ask, setAsk] = useState<DxKey[] | null>(null);
  const [dlg, setDlg] = useState<null | { k: "link"; item?: DdItem } | { k: "note"; item?: DdItem } | { k: "table"; item: DdItem }>(null);
  const [drag, setDrag] = useState<DxKey[] | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [osOver, setOsOver] = useState(false);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [busy, setBusy] = useState<{ n: number; done: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [openTree, setOpenTree] = useState<Set<string>>(() => new Set(dxRead<string[]>("dx.tree", [])));
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const uploadTo = useRef<string | null>(null);

  const setView = (v: "grid" | "list") => { setViewRaw(v); dxWrite("dx.view", v); };
  const setSort = (k: DxSort) => setSortRaw((s) => { const n = { k, asc: s.k === k ? !s.asc : true }; dxWrite("dx.sort", n); return n; });
  const flash = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast((t) => (t === m ? null : t)), 3200); }, []);
  const fail = (e: { message: string } | null | undefined) => { if (e) setErr(DD_MISSING.test(e.message) ? "Run 65_department_drive.sql in Supabase first." : e.message); };

  useEffect(() => {
    if (!myId) return;
    void supabase.from("profiles").select("tenant_id").eq("id", myId).maybeSingle().then(({ data }: any) => setTenant(data?.tenant_id ?? null));
  }, [myId]);

  /* ---------- load ---------- */
  const load = useCallback(async () => {
    if (!space) return;
    const [f, i] = await Promise.all([
      supabase.from("dept_folders").select("*").eq("dept_key", space).order("sort").order("name").range(0, 9999),
      supabase.from("dept_items").select("*").eq("dept_key", space).order("created_at", { ascending: false }).range(0, 19999),
    ]);
    setMissing([f, i].some((r: any) => r.error && DD_MISSING.test(r.error.message)));
    setFolders(((f as any).data ?? []) as DdFolder[]);
    setItems((((i as any).data ?? []) as DdItem[]).map((x) => ({ ...x, tags: x.tags ?? [] })));
    setReady(true);
  }, [space]);
  useEffect(() => { setReady(false); setCwdRaw(null); setHist({ back: [], fwd: [] }); setSel(new Set()); setQ(""); setClip(null); setErr(null); void load(); }, [load]);

  /* ---------- the shape of the directory ---------- */
  const byId = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const kids = useMemo(() => {
    const m = new Map<string | null, DdFolder[]>();
    folders.forEach((f) => { const k = f.parent_id ?? null; (m.get(k) ?? m.set(k, []).get(k)!).push(f); });
    m.forEach((xs) => xs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
    return m;
  }, [folders]);
  const itemsIn = useMemo(() => {
    const m = new Map<string | null, DdItem[]>();
    items.forEach((f) => { const k = f.folder_id ?? null; (m.get(k) ?? m.set(k, []).get(k)!).push(f); });
    return m;
  }, [items]);
  const pathOf = useCallback((id: string | null): DdFolder[] => {
    const out: DdFolder[] = []; let cur = id; let guard = 0;
    while (cur && guard++ < 64) { const f = byId.get(cur); if (!f) break; out.unshift(f); cur = f.parent_id; }
    return out;
  }, [byId]);
  const subtree = useCallback((id: string): Set<string> => {
    const s = new Set([id]); const walk = (p: string) => (kids.get(p) ?? []).forEach((c) => { s.add(c.id); walk(c.id); }); walk(id); return s;
  }, [kids]);
  const countIn = useCallback((id: string) => (kids.get(id)?.length ?? 0) + (itemsIn.get(id)?.length ?? 0), [kids, itemsIn]);
  const deepSize = useCallback((id: string) => { const s = subtree(id); return items.filter((f) => f.folder_id && s.has(f.folder_id)).reduce((t, f) => t + (f.size_bytes ?? 0), 0); }, [subtree, items]);
  useEffect(() => { if (ready && cwd && !byId.has(cwd)) setCwdRaw(null); }, [ready, cwd, byId]);

  /* ---------- what's shown (the search looks at names, notes, links, tables, tags and who added things) ---------- */
  const words = useMemo(() => ddNorm(q).split(/\s+/).filter(Boolean), [q]);
  const searching = words.length > 0;
  const rows: DxRow[] = useMemo(() => {
    const hit = (txt: string) => { const n = ddNorm(txt); return words.every((w) => n.includes(w)); };
    const fo = searching ? folders.filter((f) => hit(f.name)) : kids.get(cwd) ?? [];
    const fi = searching
      ? items.filter((it) => hit([it.name, it.kind === "table" ? dtSearchText(it.body) : it.body ?? "", it.url ?? "", (it.tags ?? []).join(" "), people[it.created_by ?? ""] ?? ""].join(" ")))
      : itemsIn.get(cwd) ?? [];
    const dir = sort.asc ? 1 : -1;
    const cmpName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    const fs = [...fo].sort((a, b) => (sort.k === "date" ? String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) : sort.k === "size" ? countIn(a.id) - countIn(b.id) : cmpName(a.name, b.name)) * dir || cmpName(a.name, b.name));
    const ff = [...fi].sort((a, b) => (sort.k === "date" ? a.updated_at.localeCompare(b.updated_at) : sort.k === "size" ? (a.size_bytes ?? 0) - (b.size_bytes ?? 0)
      : sort.k === "kind" ? dxWord(a).localeCompare(dxWord(b)) : cmpName(a.name, b.name)) * dir || cmpName(a.name, b.name));
    return [...fs.map((f) => ({ key: dxD(f.id), kind: "folder" as const, f })), ...ff.map((f) => ({ key: dxF(f.id), kind: "item" as const, f }))];
  }, [words, searching, folders, items, kids, itemsIn, cwd, sort, countIn, people]);
  const rowKeys = useMemo(() => rows.map((r) => r.key), [rows]);
  useEffect(() => { setSel((s) => { const n = new Set([...s].filter((k) => rowKeys.includes(k))); return n.size === s.size ? s : n; }); }, [rowKeys]);

  /* ---------- image previews ---------- */
  useEffect(() => {
    const need = rows.filter((r) => r.kind === "item" && r.f.kind === "file" && r.f.storage_path && isImg(r.f) && !/\.heic$/i.test(r.f.name) && !thumbs[r.f.id]).map((r) => r.f as DdItem).slice(0, 60);
    if (!need.length) return;
    let off = false;
    supabase.storage.from(DD_BUCKET).createSignedUrls(need.map((f) => f.storage_path!), 3600).then(({ data }: any) => {
      if (off || !data) return;
      const m: Record<string, string> = {};
      data.forEach((d: any, i: number) => { if (d?.signedUrl) m[need[i].id] = d.signedUrl; });
      setThumbs((t) => ({ ...t, ...m }));
    }).catch(() => {});
    return () => { off = true; };
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- moving around ---------- */
  const go = (id: string | null, push = true) => {
    if (id === cwd && !searching) return;
    if (push) setHist((h) => ({ back: [...h.back, cwd].slice(-50), fwd: [] }));
    setCwdRaw(id); setSel(new Set()); anchor.current = null; setRenaming(null); setQ("");
    if (id) setOpenTree((t) => { const n = new Set(t); pathOf(id).forEach((f) => n.add(f.id)); return n; });
    rootRef.current?.focus({ preventScroll: true });
  };
  const back = () => setHist((h) => { if (!h.back.length) return h; const to = h.back[h.back.length - 1]; setCwdRaw(to); setSel(new Set()); return { back: h.back.slice(0, -1), fwd: [cwd, ...h.fwd] }; });
  const fwd = () => setHist((h) => { if (!h.fwd.length) return h; const to = h.fwd[0]; setCwdRaw(to); setSel(new Set()); return { back: [...h.back, cwd], fwd: h.fwd.slice(1) }; });
  const up = () => { if (cwd) go(byId.get(cwd)?.parent_id ?? null); };
  const toggleTree = (id: string) => setOpenTree((t) => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); dxWrite("dx.tree", [...n]); return n; });

  /* ---------- the work ---------- */
  const uniqueName = (parent: string | null, base: string) => {
    const taken = new Set((kids.get(parent) ?? []).map((f) => f.name.toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let i = 2; i < 999; i++) { const n = `${base} ${i}`; if (!taken.has(n.toLowerCase())) return n; }
    return `${base} ${Date.now()}`;
  };
  const newFolder = async (parent: string | null = cwd) => {
    if (!space) return;
    const name = uniqueName(parent, "New folder");
    const { data, error } = await supabase.from("dept_folders").insert({ dept_key: space, parent_id: parent, name, sort: kids.get(parent)?.length ?? 0 }).select("*").single();
    if (error || !data) { fail(error ?? { message: "The folder couldn't be made." }); return; }
    setFolders((xs) => [...xs, data as DdFolder]);
    if (parent !== cwd) go(parent);
    window.setTimeout(() => { setSel(new Set([dxD((data as DdFolder).id)])); setRenaming(dxD((data as DdFolder).id)); }, 0);
  };
  const rename = async (key: DxKey, raw: string) => {
    setRenaming(null);
    const name = raw.replace(/\s+/g, " ").trim();
    if (!name) return;
    const now = new Date().toISOString();
    if (dxIsD(key)) {
      const f = byId.get(dxId(key)); if (!f || f.name === name) return;
      setFolders((xs) => xs.map((x) => (x.id === f.id ? { ...x, name, updated_at: now } : x)));
      const { error } = await supabase.from("dept_folders").update({ name, updated_at: now }).eq("id", f.id);
      fail(error);
    } else {
      const f = items.find((x) => x.id === dxId(key)); if (!f || f.name === name) return;
      setItems((xs) => xs.map((x) => (x.id === f.id ? { ...x, name, updated_at: now } : x)));
      const { error } = await supabase.from("dept_items").update({ name, updated_at: now, updated_by: myId }).eq("id", f.id);
      fail(error);
    }
    rootRef.current?.focus({ preventScroll: true });
  };
  /** Only the outermost of what's picked (a folder takes everything inside it along). */
  const outer = (keys: DxKey[]): DxKey[] => {
    const dIds = keys.filter(dxIsD).map(dxId);
    const inside = (folderId: string | null) => { let c = folderId; let g = 0; while (c && g++ < 64) { if (dIds.includes(c)) return true; c = byId.get(c)?.parent_id ?? null; } return false; };
    return keys.filter((k) => (dxIsD(k) ? !inside(byId.get(dxId(k))?.parent_id ?? null) : !inside(items.find((f) => f.id === dxId(k))?.folder_id ?? null)));
  };
  const canInto = (keys: DxKey[], target: string | null) => !keys.some((k) => dxIsD(k) && target !== null && subtree(dxId(k)).has(target));
  const moveTo = async (keys: DxKey[], target: string | null) => {
    const ks = outer(keys);
    if (!canInto(ks, target)) { flash("A folder can't go inside itself"); return; }
    const dIds = ks.filter(dxIsD).map(dxId).filter((id) => (byId.get(id)?.parent_id ?? null) !== target);
    const fIds = ks.filter((k) => !dxIsD(k)).map(dxId).filter((id) => (items.find((f) => f.id === id)?.folder_id ?? null) !== target);
    if (!dIds.length && !fIds.length) return;
    const now = new Date().toISOString();
    setFolders((xs) => xs.map((f) => (dIds.includes(f.id) ? { ...f, parent_id: target } : f)));
    setItems((xs) => xs.map((f) => (fIds.includes(f.id) ? { ...f, folder_id: target } : f)));
    const [a, b] = await Promise.all([
      dIds.length ? supabase.from("dept_folders").update({ parent_id: target, updated_at: now }).in("id", dIds) : Promise.resolve({ error: null }),
      fIds.length ? supabase.from("dept_items").update({ folder_id: target, updated_at: now, updated_by: myId }).in("id", fIds) : Promise.resolve({ error: null }),
    ]);
    const e = (a as any).error ?? (b as any).error;
    if (e) { fail(e); return; }
    const n = dIds.length + fIds.length;
    flash(`${n} item${n === 1 ? "" : "s"} moved to ${target ? `“${byId.get(target)?.name}”` : deptName}`);
  };
  const copyItem = async (f: DdItem, target: string | null, asCopy = false): Promise<DdItem | null> => {
    if (!space) return null;
    const name = asCopy ? (f.kind === "file" ? f.name.replace(/(\.[^.]+)?$/, (m) => ` copy${m}`) : `${f.name} copy`) : f.name;
    let path: string | null = null;
    if (f.kind === "file" && f.storage_path) {
      if (!tenant) return null;
      path = `${tenant}/${space}/${crypto.randomUUID()}_${dxSafe(name)}`;
      const cp = await supabase.storage.from(DD_BUCKET).copy(f.storage_path, path);
      if (cp.error) { setErr(`${f.name}: ${cp.error.message}`); return null; }
    }
    const { data, error } = await supabase.from("dept_items").insert({ dept_key: space, folder_id: target, kind: f.kind, name, storage_path: path, mime: f.mime, size_bytes: f.size_bytes, url: f.url, body: f.body, tags: f.tags ?? [], updated_by: myId }).select("*").single();
    if (error || !data) { setErr(`${f.name}: ${error?.message}`); if (path) await supabase.storage.from(DD_BUCKET).remove([path]); return null; }
    return { ...(data as DdItem), tags: (data as DdItem).tags ?? [] };
  };
  const copyTo = async (keys: DxKey[], target: string | null) => {
    if (!space) return;
    const ks = outer(keys);
    if (!canInto(ks, target)) { flash("A folder can't be copied inside itself"); return; }
    const total = ks.reduce((t, k) => t + (dxIsD(k) ? items.filter((f) => f.folder_id && subtree(dxId(k)).has(f.folder_id)).length + 1 : 1), 0);
    setBusy({ n: total, done: 0 });
    const newF: DdFolder[] = [], newI: DdItem[] = [];
    const tick = () => setBusy((b) => (b ? { ...b, done: b.done + 1 } : b));
    const copyFolder = async (src: DdFolder, parent: string | null, name: string) => {
      const { data, error } = await supabase.from("dept_folders").insert({ dept_key: space, parent_id: parent, name, color: src.color, sort: src.sort }).select("*").single();
      tick();
      if (error || !data) { fail(error ?? { message: "Copy stopped." }); return; }
      newF.push(data as DdFolder);
      for (const f of itemsIn.get(src.id) ?? []) { const c = await copyItem(f, (data as DdFolder).id); tick(); if (c) newI.push(c); }
      for (const c of kids.get(src.id) ?? []) await copyFolder(c, (data as DdFolder).id, c.name);
    };
    for (const k of ks) {
      if (dxIsD(k)) {
        const src = byId.get(dxId(k)); if (!src) continue;
        const same = (src.parent_id ?? null) === target;
        await copyFolder(src, target, same ? uniqueName(target, `${src.name} copy`) : uniqueName(target, src.name));
      } else {
        const src = items.find((f) => f.id === dxId(k)); if (!src) continue;
        const c = await copyItem(src, target, (src.folder_id ?? null) === target); tick(); if (c) newI.push(c);
      }
    }
    setFolders((xs) => [...xs, ...newF]); setItems((xs) => [...newI, ...xs]);
    setBusy(null);
    flash(`${ks.length} item${ks.length === 1 ? "" : "s"} copied to ${target ? `“${byId.get(target)?.name}”` : deptName}`);
  };
  const paste = async (target: string | null = cwd) => {
    if (!clip) return;
    if (clip.mode === "cut") { await moveTo(clip.keys, target); setClip(null); }
    else await copyTo(clip.keys, target);
  };
  const remove = async (keys: DxKey[]) => {
    setAsk(null);
    const ks = outer(keys);
    const dIds = ks.filter(dxIsD).map(dxId);
    const all = new Set<string>(); dIds.forEach((id) => subtree(id).forEach((x) => all.add(x)));
    const fIds = new Set(ks.filter((k) => !dxIsD(k)).map(dxId));
    const gone = items.filter((f) => fIds.has(f.id) || (f.folder_id && all.has(f.folder_id)));
    setFolders((xs) => xs.filter((f) => !all.has(f.id)));
    setItems((xs) => xs.filter((f) => !gone.some((g) => g.id === f.id)));
    setSel(new Set());
    if (cwd && all.has(cwd)) setCwdRaw(null);
    const paths = gone.map((f) => f.storage_path).filter(Boolean) as string[];
    for (let i = 0; i < paths.length; i += 100) await supabase.storage.from(DD_BUCKET).remove(paths.slice(i, i + 100));
    if (fIds.size) { const { error } = await supabase.from("dept_items").delete().in("id", [...fIds]); fail(error); }
    if (dIds.length) { const { error } = await supabase.from("dept_folders").delete().in("id", dIds); fail(error); }
    flash(`${ks.length} item${ks.length === 1 ? "" : "s"} deleted`);
  };
  const upload = async (list: FileList | File[], target: string | null = cwd) => {
    const arr = Array.from(list).filter((f) => f.size > 0 || f.type);
    if (!arr.length || !space) return;
    if (!tenant) { setErr("Still loading — try again in a moment."); return; }
    setErr(null); setBusy({ n: arr.length, done: 0 });
    const made: DdItem[] = [];
    await Promise.all(arr.map(async (f) => {
      const path = `${tenant}/${space}/${crypto.randomUUID()}_${dxSafe(f.name)}`;
      const upr = await supabase.storage.from(DD_BUCKET).upload(path, f, { contentType: f.type || undefined });
      if (upr.error) {
        setErr(`${f.name}: ${/bucket|not found/i.test(upr.error.message) ? "run 65_department_drive.sql (storage bucket missing)" : upr.error.message}`);
        setBusy((b) => (b ? { ...b, done: b.done + 1 } : b)); return;
      }
      const { data, error } = await supabase.from("dept_items").insert({ dept_key: space, folder_id: target, kind: "file", name: f.name, storage_path: path, mime: f.type || null, size_bytes: f.size }).select("*").single();
      if (error || !data) { setErr(`${f.name}: ${error?.message}`); await supabase.storage.from(DD_BUCKET).remove([path]); }
      else made.push({ ...(data as DdItem), tags: [] });
      setBusy((b) => (b ? { ...b, done: b.done + 1 } : b));
    }));
    setItems((xs) => [...made, ...xs]);
    setBusy(null);
    if (made.length) { flash(`${made.length} file${made.length === 1 ? "" : "s"} uploaded${target !== cwd ? ` to “${target ? byId.get(target)?.name : deptName}”` : ""}`); if (target === cwd) setSel(new Set(made.map((f) => dxF(f.id)))); }
    if (inputRef.current) inputRef.current.value = "";
  };
  const openItem = async (it: DdItem, download = false) => {
    if (it.kind === "link") { if (it.url) window.open(/^https?:\/\//i.test(it.url) ? it.url : `https://${it.url}`, "_blank", "noopener"); return; }
    if (it.kind === "note") { setDlg({ k: "note", item: it }); return; }
    if (it.kind === "table") { setDlg({ k: "table", item: it }); return; }
    if (!it.storage_path) return;
    const { data, error } = await supabase.storage.from(DD_BUCKET).createSignedUrl(it.storage_path, 300, download ? { download: it.name } : undefined);
    if (error || !data?.signedUrl) { fail(error ?? { message: "The file couldn't be opened." }); return; }
    window.open(data.signedUrl, "_blank", "noopener");
  };
  const openKey = (k: DxKey) => {
    if (dxIsD(k)) go(dxId(k));
    else { const f = items.find((x) => x.id === dxId(k)); if (f) void openItem(f); }
  };
  const createTable = async (target: string | null = cwd) => {
    if (!space) return;
    const row = { dept_key: space, folder_id: target, kind: "table", name: DT_PRESETS.blank.name, body: JSON.stringify({ v: 1, cols: DT_PRESETS.blank.cols, rows: [] }), updated_by: myId, updated_at: new Date().toISOString() };
    const { data, error } = await supabase.from("dept_items").insert(row).select("*").single();
    if (error) { fail(/check|kind/i.test(error.message) ? { message: "Run 70_dept_tables.sql in Supabase to add tables." } : error); return; }
    const now = new Date().toISOString(); const d0 = data as DdItem; const it = { ...d0, created_at: d0.created_at ?? now, updated_at: d0.updated_at ?? now, tags: [] };
    setItems((xs) => [it, ...xs]); setSel(new Set([dxF(it.id)])); setDlg({ k: "table", item: it });
  };
  const newTarget = useRef<string | null>(null);
  const saveLinkOrNote = async (kind: "link" | "note", v: { name: string; url?: string; body?: string }, item?: DdItem) => {
    const row: Record<string, unknown> = { name: v.name.trim() || (kind === "link" ? (v.url ?? "").replace(/^https?:\/\/(www\.)?/, "").split("/")[0] : "Untitled note"), url: kind === "link" ? v.url?.trim() || null : null, body: v.body ?? null, updated_at: new Date().toISOString(), updated_by: myId };
    if (item) {
      const { error } = await supabase.from("dept_items").update(row).eq("id", item.id);
      if (error) { fail(error); return false; }
      setItems((xs) => xs.map((x) => (x.id === item.id ? { ...x, ...(row as Partial<DdItem>) } : x)));
    } else {
      const { data, error } = await supabase.from("dept_items").insert({ ...row, dept_key: space, folder_id: newTarget.current, kind }).select("*").single();
      if (error) { fail(error); return false; }
      setItems((xs) => [{ ...(data as DdItem), tags: [] }, ...xs]);
      if (newTarget.current === cwd) setSel(new Set([dxF((data as DdItem).id)]));
    }
    return true;
  };
  const newLink = (target: string | null = cwd) => { newTarget.current = target; setDlg({ k: "link" }); };
  const newNote = (target: string | null = cwd) => { newTarget.current = target; setDlg({ k: "note" }); };
  const askUpload = (target: string | null = cwd) => { uploadTo.current = target; inputRef.current?.click(); };

  /* ---------- picking ---------- */
  const pickDown = (e: ReactMouseEvent, k: DxKey) => {
    if (e.button !== 0) return;
    rootRef.current?.focus({ preventScroll: true });
    if (e.shiftKey && anchor.current && rowKeys.includes(anchor.current)) {
      const a = rowKeys.indexOf(anchor.current), b = rowKeys.indexOf(k);
      const range = rowKeys.slice(Math.min(a, b), Math.max(a, b) + 1);
      setSel((s) => (e.metaKey || e.ctrlKey ? new Set([...s, ...range]) : new Set(range)));
      return;
    }
    if (e.metaKey || e.ctrlKey) { setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; }); anchor.current = k; return; }
    if (!sel.has(k)) setSel(new Set([k]));
    anchor.current = k;
  };
  const pickClick = (e: ReactMouseEvent, k: DxKey) => {
    if (e.shiftKey || e.metaKey || e.ctrlKey || drag) return;
    if (sel.size > 1) setSel(new Set([k]));
  };
  const picked = (k?: DxKey) => (k && !sel.has(k) ? [k] : [...sel]);

  /* ---------- the box (drag on the empty space) ---------- */
  const boxBase = useRef<Set<DxKey>>(new Set());
  const startBox = (e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest("[data-key], .xpl-head, .xpl-ren, button, input")) return;
    const area = areaRef.current; if (!area) return;
    rootRef.current?.focus({ preventScroll: true });
    const r = area.getBoundingClientRect();
    const x = e.clientX - r.left + area.scrollLeft, y = e.clientY - r.top + area.scrollTop;
    boxBase.current = e.shiftKey || e.metaKey || e.ctrlKey ? new Set(sel) : new Set();
    if (!boxBase.current.size) setSel(new Set());
    setBox({ x0: x, y0: y, x1: x, y1: y });
    e.preventDefault();
  };
  useEffect(() => {
    if (!box) return;
    const move = (e: MouseEvent) => {
      const area = areaRef.current; if (!area) return;
      const r = area.getBoundingClientRect();
      const x1 = e.clientX - r.left + area.scrollLeft, y1 = e.clientY - r.top + area.scrollTop;
      setBox((b) => (b ? { ...b, x1, y1 } : b));
      const L = Math.min(box.x0, x1), R = Math.max(box.x0, x1), T = Math.min(box.y0, y1), B = Math.max(box.y0, y1);
      if (R - L < 4 && B - T < 4) return;
      const hit = new Set(boxBase.current);
      area.querySelectorAll<HTMLElement>("[data-key]").forEach((el) => {
        const er = el.getBoundingClientRect();
        const ex = er.left - r.left + area.scrollLeft, ey = er.top - r.top + area.scrollTop;
        if (ex < R && ex + er.width > L && ey < B && ey + er.height > T) hit.add(el.dataset.key!);
      });
      setSel(hit);
      if (e.clientY > r.bottom - 24) area.scrollTop += 14; else if (e.clientY < r.top + 24) area.scrollTop -= 14;
    };
    const upH = () => setBox(null);
    document.addEventListener("mousemove", move); document.addEventListener("mouseup", upH);
    return () => { document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", upH); };
  }, [box?.x0, box?.y0]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- drag & drop ---------- */
  const DT = "application/x-dept-explorer";
  const dragStart = (e: ReactDragEvent, k: DxKey) => {
    const ks = outer(picked(k));
    if (!sel.has(k)) setSel(new Set([k]));
    setDrag(ks);
    e.dataTransfer.effectAllowed = "copyMove";
    e.dataTransfer.setData(DT, ks.join(","));
    const g = document.createElement("div");
    g.className = "xpl-ghost";
    const first = rows.find((r) => r.key === ks[0]);
    const nm = first ? first.f.name : "Items";
    g.innerHTML = `<i class="${dxIsD(ks[0]) ? "is-d" : ""}"></i><b></b>${ks.length > 1 ? `<em>${ks.length}</em>` : ""}`;
    (g.querySelector("b") as HTMLElement).textContent = ks.length > 1 ? `${nm} + ${ks.length - 1} more` : nm;
    document.body.appendChild(g);
    e.dataTransfer.setDragImage(g, 20, 20);
    window.setTimeout(() => g.remove(), 0);
  };
  const dragEnd = () => { setDrag(null); setDropOn(null); };
  const isOs = (e: ReactDragEvent) => Array.from(e.dataTransfer.types).includes("Files") && !Array.from(e.dataTransfer.types).includes(DT);
  const dropProps = (target: string | null, tag: string) => ({
    onDragOver: (e: ReactDragEvent) => {
      if (drag) { if (!canInto(drag, target)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = e.altKey ? "copy" : "move"; }
      else if (isOs(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; }
      else return;
      if (dropOn !== tag) setDropOn(tag);
    },
    onDragLeave: (e: ReactDragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node) && dropOn === tag) setDropOn(null); },
    onDrop: (e: ReactDragEvent) => {
      e.preventDefault(); e.stopPropagation(); setDropOn(null); setOsOver(false);
      if (drag) { const ks = drag; setDrag(null); if (e.altKey) void copyTo(ks, target); else void moveTo(ks, target); }
      else if (e.dataTransfer.files?.length) void upload(e.dataTransfer.files, target);
    },
  });

  /* ---------- menus ---------- */
  const tidy = (xs: MenuItem[]) => xs.filter((x, i, a) => x !== "sep" || (i > 0 && a[i - 1] !== "sep" && i < a.length - 1));
  const newItems = (target: string | null): MenuItem[] => [
    { label: "New folder", icon: "plusf", keys: `${DX_MAC ? "⇧⌘" : "Ctrl+Shift+"}N`, run: () => void newFolder(target) },
    { label: "Upload files", icon: "upload", run: () => askUpload(target) },
    { label: "New link", icon: DX_ICO.link, run: () => newLink(target) },
    { label: "New note", icon: DX_ICO.note, run: () => newNote(target) },
    { label: "New table", icon: DX_ICO.table, run: () => void createTable(target) },
  ];
  const itemMenu = (k: DxKey, at: { x: number; y: number }) => {
    if (!sel.has(k)) { setSel(new Set([k])); anchor.current = k; }
    const ks = picked(k);
    const one = ks.length === 1 ? ks[0] : null;
    const oneFolder = one && dxIsD(one) ? byId.get(dxId(one)) : null;
    const oneItem = one && !dxIsD(one) ? items.find((f) => f.id === dxId(one)) : null;
    const n = ks.length;
    const files = ks.filter((x) => !dxIsD(x)).map((x) => items.find((y) => y.id === dxId(x))).filter((f): f is DdItem => !!f && f.kind === "file");
    const list: MenuItem[] = [
      ...(oneFolder ? [{ label: "Open", icon: "into", keys: "↵", run: () => go(oneFolder.id) } as MenuItem] : []),
      ...(oneItem ? [{ label: oneItem.kind === "link" ? "Open link" : oneItem.kind === "table" ? "Open table" : oneItem.kind === "note" ? "Open note" : "Open", icon: "open", keys: "↵", run: () => void openItem(oneItem) } as MenuItem] : []),
      ...(oneItem?.kind === "file" ? [{ label: "Download", icon: "download", run: () => void openItem(oneItem, true) } as MenuItem] : []),
      ...(oneItem?.kind === "link" ? [{ label: "Edit link", icon: "rename", run: () => setDlg({ k: "link", item: oneItem }) } as MenuItem] : []),
      ...(!one && files.length === n ? [{ label: `Download ${n} files`, icon: "download", run: () => files.forEach((f) => void openItem(f, true)) } as MenuItem] : []),
      ...(searching && one ? [{ label: "Show where it is", icon: "into", run: () => { const parent = dxIsD(one) ? byId.get(dxId(one))?.parent_id ?? null : items.find((f) => f.id === dxId(one))?.folder_id ?? null; go(parent); window.setTimeout(() => setSel(new Set([one])), 0); } } as MenuItem] : []),
      "sep",
      ...(one ? [{ label: "Rename", icon: "rename", keys: "F2", run: () => setRenaming(one) } as MenuItem] : []),
      ...(oneFolder ? [{ label: "New folder inside", icon: "plusf", run: () => void newFolder(oneFolder.id) } as MenuItem, { label: "Upload files here", icon: "upload", run: () => askUpload(oneFolder.id) } as MenuItem] : []),
      "sep",
      { label: n > 1 ? `Cut ${n} items` : "Cut", icon: "cut", keys: `${DX_MOD}X`, run: () => { setClip({ mode: "cut", keys: outer(ks) }); flash(`${n} item${n === 1 ? "" : "s"} cut — paste them where they go (${DX_MOD}V)`); } },
      { label: n > 1 ? `Copy ${n} items` : "Copy", icon: "copy", keys: `${DX_MOD}C`, run: () => { setClip({ mode: "copy", keys: outer(ks) }); flash(`${n} item${n === 1 ? "" : "s"} copied — paste with ${DX_MOD}V`); } },
      ...(oneFolder && clip ? [{ label: `Paste into “${oneFolder.name}”`, icon: "paste", run: () => void paste(oneFolder.id) } as MenuItem] : []),
      { label: "Duplicate", icon: "dup", keys: `${DX_MOD}D`, run: () => void copyTo(ks, cwd) },
      "sep",
      { label: n > 1 ? `Delete ${n} items` : "Delete", icon: "trash", keys: "⌫", danger: true, run: () => setAsk(ks) },
    ];
    setMenu({ ...at, items: tidy(list) });
  };
  /** Right-click on a folder in the tree: the folder's own actions (rename right there). */
  const treeMenu = (f: DdFolder, at: { x: number; y: number }) => {
    const k = dxD(f.id);
    const list: MenuItem[] = [
      { label: "Open", icon: "into", run: () => go(f.id) },
      "sep",
      { label: "Rename", icon: "rename", keys: "F2", run: () => setTreeRen(f.id) },
      { label: "New folder inside", icon: "plusf", run: () => void newFolder(f.id) },
      { label: "Upload files here", icon: "upload", run: () => askUpload(f.id) },
      "sep",
      { label: "Cut", icon: "cut", keys: `${DX_MOD}X`, run: () => { setClip({ mode: "cut", keys: [k] }); flash(`“${f.name}” cut — paste it where it goes (${DX_MOD}V)`); } },
      { label: "Copy", icon: "copy", keys: `${DX_MOD}C`, run: () => { setClip({ mode: "copy", keys: [k] }); flash(`“${f.name}” copied — paste with ${DX_MOD}V`); } },
      ...(clip ? [{ label: `Paste into “${f.name}”`, icon: "paste", run: () => void paste(f.id) } as MenuItem] : []),
      { label: "Duplicate", icon: "dup", run: () => void copyTo([k], f.parent_id ?? null) },
      "sep",
      { label: "Delete", icon: "trash", danger: true, run: () => setAsk([k]) },
    ];
    setMenu({ ...at, items: list });
  };
  const bgMenu = (at: { x: number; y: number }, target: string | null = cwd) => {
    setSel(new Set());
    const list: MenuItem[] = [
      ...newItems(target),
      { label: clip ? `Paste ${clip.keys.length} item${clip.keys.length === 1 ? "" : "s"}` : "Paste", icon: "paste", keys: `${DX_MOD}V`, disabled: !clip, run: () => void paste(target) },
      "sep",
      { label: "Select all", icon: "all", keys: `${DX_MOD}A`, disabled: !rows.length, run: () => setSel(new Set(rowKeys)) },
      { label: view === "grid" ? "View as list" : "View as cards", icon: view === "grid" ? "list" : "grid", run: () => setView(view === "grid" ? "list" : "grid") },
      "sep",
      ...(["name", "kind", "date", "size"] as DxSort[]).map((k) => ({ label: `Sort by ${k === "date" ? "last changed" : k}${sort.k === k ? (sort.asc ? "  ↑" : "  ↓") : ""}`, icon: "sort", run: () => setSort(k) }) as MenuItem),
      ...(target ? ["sep" as const, { label: "Go up a level", icon: "up", keys: `${DX_MOD}↑`, run: () => up() } as MenuItem] : []),
    ];
    setMenu({ ...at, items: tidy(list) });
  };

  /* ---------- keys ---------- */
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT" && !(e.target as HTMLElement)?.isContentEditable) {
        e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const colsNow = () => {
    const g = areaRef.current?.querySelector<HTMLElement>(".xpl-grid");
    if (!g) return 1;
    return Math.max(1, getComputedStyle(g).gridTemplateColumns.split(" ").filter(Boolean).length);
  };
  const onKey = (e: ReactKeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea") || menu || ask || dlg) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key;
    const cur = anchor.current && rowKeys.includes(anchor.current) ? anchor.current : [...sel][0];
    const step = (by: number) => {
      if (!rowKeys.length) return;
      const i = cur ? rowKeys.indexOf(cur) : -1;
      const j = Math.max(0, Math.min(rowKeys.length - 1, i < 0 ? 0 : i + by));
      const nk = rowKeys[j];
      if (e.shiftKey && anchor.current) {
        const a = rowKeys.indexOf(anchor.current);
        setSel(new Set(rowKeys.slice(Math.min(a, j), Math.max(a, j) + 1)));
      } else { setSel(new Set([nk])); anchor.current = nk; }
      areaRef.current?.querySelector(`[data-key="${nk}"]`)?.scrollIntoView({ block: "nearest" });
    };
    if (mod && k.toLowerCase() === "a") { e.preventDefault(); setSel(new Set(rowKeys)); }
    else if (mod && k.toLowerCase() === "c" && sel.size) { e.preventDefault(); setClip({ mode: "copy", keys: outer([...sel]) }); flash(`${sel.size} item${sel.size === 1 ? "" : "s"} copied`); }
    else if (mod && k.toLowerCase() === "x" && sel.size) { e.preventDefault(); setClip({ mode: "cut", keys: outer([...sel]) }); flash(`${sel.size} item${sel.size === 1 ? "" : "s"} cut`); }
    else if (mod && k.toLowerCase() === "v" && clip) { e.preventDefault(); void paste(sel.size === 1 && dxIsD([...sel][0]) && e.shiftKey ? dxId([...sel][0]) : cwd); }
    else if (mod && k.toLowerCase() === "d" && sel.size) { e.preventDefault(); void copyTo([...sel], cwd); }
    else if (mod && e.shiftKey && k.toLowerCase() === "n") { e.preventDefault(); void newFolder(cwd); }
    else if (mod && k === "ArrowUp") { e.preventDefault(); up(); }
    else if (mod && k === "ArrowDown" && cur) { e.preventDefault(); openKey(cur); }
    else if (mod && k === "[") { e.preventDefault(); back(); }
    else if (mod && k === "]") { e.preventDefault(); fwd(); }
    else if (k === "Enter" && sel.size === 1) { e.preventDefault(); openKey([...sel][0]); }
    else if (k === "F2" && sel.size === 1) { e.preventDefault(); setRenaming([...sel][0]); }
    else if ((k === "Delete" || k === "Backspace") && sel.size) { e.preventDefault(); setAsk([...sel]); }
    else if (k === "Escape") { if (sel.size) setSel(new Set()); else if (clip) setClip(null); }
    else if (k === "ArrowRight") { e.preventDefault(); step(1); }
    else if (k === "ArrowLeft") { e.preventDefault(); step(-1); }
    else if (k === "ArrowDown") { e.preventDefault(); step(view === "grid" ? colsNow() : 1); }
    else if (k === "ArrowUp") { e.preventDefault(); step(view === "grid" ? -colsNow() : -1); }
  };

  /* ---------- pieces ---------- */
  const cutSet = useMemo(() => new Set(clip?.mode === "cut" ? clip.keys : []), [clip]);
  const renameBox = (k: DxKey, value: string, file: boolean) => (
    <input className="xpl-ren" autoFocus defaultValue={value} spellCheck={false}
      onFocus={(e) => { const v = e.target.value; const dot = file ? v.lastIndexOf(".") : -1; e.target.setSelectionRange(0, dot > 0 ? dot : v.length); }}
      onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") void rename(k, (e.target as HTMLInputElement).value); if (e.key === "Escape") { setRenaming(null); rootRef.current?.focus({ preventScroll: true }); } }}
      onBlur={(e) => void rename(k, e.target.value)} />
  );
  const placeName = (r: DxRow) => {
    const parent = r.kind === "folder" ? r.f.parent_id : r.f.folder_id;
    const p = pathOf(parent ?? null);
    return p.length ? p.map((x) => x.name).join(" › ") : deptName;
  };
  const itemTitle = (r: DxRow) => {
    if (r.kind !== "item") return undefined;
    if (r.f.kind === "link") return r.f.url ?? undefined;
    if (r.f.kind === "note") return (r.f.body ?? "").slice(0, 300) || undefined;
    return undefined;
  };
  const itemProps = (r: DxRow) => ({
    "data-key": r.key,
    className: `${sel.has(r.key) ? "is-sel" : ""} ${cutSet.has(r.key) ? "is-cut" : ""} ${dropOn === r.key ? "is-drop" : ""} ${drag?.includes(r.key) ? "is-drag" : ""}`,
    draggable: renaming !== r.key,
    onMouseDown: (e: ReactMouseEvent) => pickDown(e, r.key),
    onClick: (e: ReactMouseEvent) => pickClick(e, r.key),
    onDoubleClick: () => openKey(r.key),
    onContextMenu: (e: ReactMouseEvent) => { e.preventDefault(); e.stopPropagation(); itemMenu(r.key, { x: e.clientX, y: e.clientY }); },
    onDragStart: (e: ReactDragEvent) => dragStart(e, r.key),
    onDragEnd: dragEnd,
    ...(r.kind === "folder" ? dropProps(r.f.id, r.key) : {}),
    title: itemTitle(r),
  });
  const metaOf = (it: DdItem) => it.kind === "file" ? [ddSize(it.size_bytes), dxDate(it.updated_at)].filter(Boolean).join(" · ")
    : it.kind === "link" ? (it.url ?? "").replace(/^https?:\/\/(www\.)?/, "").split("/")[0] || "Link"
    : it.kind === "table" ? `${dtParse(it.body).rows.length} rows · ${dxDate(it.updated_at)}` : `Note · ${dxDate(it.updated_at)}`;

  const tree = (parent: string | null, depth: number): ReactNode => (kids.get(parent) ?? []).map((f) => {
    const hasKids = (kids.get(f.id)?.length ?? 0) > 0;
    const open = openTree.has(f.id);
    const tag = `tree:${f.id}`;
    return (
      <div key={f.id} className="xpl-tn">
        <div className={`xpl-tr ${cwd === f.id && !searching ? "is-on" : ""} ${dropOn === tag ? "is-drop" : ""}`} style={{ ["--d" as string]: depth } as CSSProperties}
          onClick={() => { if (treeRen !== f.id) go(f.id); }} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); treeMenu(f, { x: e.clientX, y: e.clientY }); }}
          onKeyDown={(e) => { if (e.key === "F2" && treeRen !== f.id) { e.preventDefault(); e.stopPropagation(); setTreeRen(f.id); } }} tabIndex={-1}
          draggable={treeRen !== f.id} onDragStart={(e) => { setSel(new Set([dxD(f.id)])); dragStart(e, dxD(f.id)); }} onDragEnd={dragEnd}
          {...dropProps(f.id, tag)}>
          <button type="button" className={`xpl-tchev ${hasKids ? "" : "is-none"} ${open ? "is-open" : ""}`} onClick={(e) => { e.stopPropagation(); toggleTree(f.id); }} tabIndex={-1} aria-label={open ? "Fold" : "Unfold"}>
            <Ic d="chev" s={12} />
          </button>
          <FolderArt size={18} open={dropOn === tag || cwd === f.id} />
          {treeRen === f.id ? (
            <input className="xpl-ren dx-tren" autoFocus defaultValue={f.name} spellCheck={false}
              onFocus={(e) => e.target.select()}
              onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { setTreeRen(null); void rename(dxD(f.id), (e.target as HTMLInputElement).value); } if (e.key === "Escape") { setTreeRen(null); rootRef.current?.focus({ preventScroll: true }); } }}
              onBlur={(e) => { setTreeRen(null); void rename(dxD(f.id), e.target.value); }} />
          ) : (
            <span className="xpl-tl" title="Double-click to rename" onDoubleClick={(e) => { e.stopPropagation(); setTreeRen(f.id); }}>{f.name}</span>
          )}
        </div>
        {hasKids && open && <div className="xpl-tk">{tree(f.id, depth + 1)}</div>}
      </div>
    );
  });

  if (noSpace) return <div className="dd-empty-page"><b>No department to show</b><p>You aren't in a department yet. Ask an administrator to place you in one in Settings → Organization.</p></div>;

  const path = pathOf(cwd);
  const selItems = [...sel].filter((k) => !dxIsD(k)).map((k) => items.find((f) => f.id === dxId(k))).filter(Boolean) as DdItem[];
  const selSize = selItems.reduce((t, f) => t + (f.size_bytes ?? 0), 0) + [...sel].filter(dxIsD).reduce((t, k) => t + deepSize(dxId(k)), 0);
  const here = cwd ? byId.get(cwd)?.name ?? "this folder" : deptName;
  const askKeys = ask ? outer(ask) : [];
  const askInside = askKeys.filter(dxIsD).reduce((t, k) => { const s = subtree(dxId(k)); return t + (s.size - 1) + items.filter((f) => f.folder_id && s.has(f.folder_id)).length; }, 0);

  return (
    <div className={`xpl dx is-${view} ${drag ? "is-dragging" : ""} ${box ? "is-boxing" : ""}`} ref={rootRef} tabIndex={0} onKeyDown={onKey}
      style={{ ["--dc" as string]: dept?.color ?? "#12b57f" } as CSSProperties}
      onDragEnter={(e) => { if (isOs(e)) setOsOver(true); }}
      onDragLeave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOsOver(false); }}
      onDrop={() => setOsOver(false)}>
      {/* ---------- the bar ---------- */}
      <div className="xpl-bar">
        <div className="xpl-nav">
          <button type="button" onClick={back} disabled={!hist.back.length} title={`Back (${DX_MOD}[)`} aria-label="Back"><Ic d="back" /></button>
          <button type="button" onClick={fwd} disabled={!hist.fwd.length} title={`Forward (${DX_MOD}])`} aria-label="Forward"><Ic d="fwd" /></button>
          <button type="button" onClick={up} disabled={!cwd} title={`Up a level (${DX_MOD}↑)`} aria-label="Up a level"><Ic d="up" /></button>
        </div>
        <nav className="xpl-crumbs" aria-label="Where you are">
          <button type="button" className={`xpl-crumb ${!cwd ? "is-cur" : ""} ${dropOn === "crumb:root" ? "is-drop" : ""}`} onClick={() => go(null)} {...dropProps(null, "crumb:root")}
            onContextMenu={(e) => { e.preventDefault(); bgMenu({ x: e.clientX, y: e.clientY }, null); }}>
            <Ic d="home" s={14} />{deptName}
          </button>
          {path.map((f) => (
            <span key={f.id} className="xpl-crumb-w">
              <Ic d="chev" s={12} />
              <button type="button" className={`xpl-crumb ${cwd === f.id ? "is-cur" : ""} ${dropOn === `crumb:${f.id}` ? "is-drop" : ""}`} onClick={() => go(f.id)} {...dropProps(f.id, `crumb:${f.id}`)}
                onContextMenu={(e) => { e.preventDefault(); bgMenu({ x: e.clientX, y: e.clientY }, f.id); }}>{f.name}</button>
            </span>
          ))}
        </nav>
        <label className={`xpl-search ${q ? "has-q" : ""}`}>
          <Ic d="search" s={15} />
          <input ref={searchRef} value={q} onChange={(e) => { setQ(e.target.value); setSel(new Set()); }} placeholder="Search everything" onKeyDown={(e) => { if (e.key === "Escape") { setQ(""); rootRef.current?.focus(); } }} />
          {q && <button type="button" onClick={() => setQ("")} aria-label="Clear"><Ic d="x" s={13} /></button>}
        </label>
        <div className="xpl-views" role="tablist" aria-label="View">
          <button type="button" role="tab" aria-selected={view === "grid"} className={view === "grid" ? "is-on" : ""} onClick={() => setView("grid")} title="Cards"><Ic d="grid" s={15} /></button>
          <button type="button" role="tab" aria-selected={view === "list"} className={view === "list" ? "is-on" : ""} onClick={() => setView("list")} title="List"><Ic d="list" s={15} /></button>
        </div>
        <button type="button" className="xpl-btn" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 6, items: newItems(cwd).filter((x) => x === "sep" || x.icon !== "upload") }); }}>
          <Ic d={DX_ICO.plus} s={15} />New
        </button>
        <button type="button" className="xpl-btn is-primary" onClick={() => askUpload(cwd)}><Ic d="upload" s={15} />Upload</button>
        <input ref={inputRef} type="file" multiple hidden onChange={(e) => { if (e.target.files) void upload(e.target.files, uploadTo.current); }} />
      </div>

      {missing && <p className="xpl-err" role="alert">Run <code>65_department_drive.sql</code> in Supabase (SQL editor) to switch the department directory on.</p>}
      {err && <p className="xpl-err" role="alert">{err}<button type="button" onClick={() => setErr(null)} aria-label="Dismiss"><Ic d="x" s={13} /></button></p>}

      <div className="xpl-body">
        {/* ---------- the tree ---------- */}
        <aside className="xpl-side" aria-label="Folders">
          <div className={`xpl-tr is-root ${!cwd && !searching ? "is-on" : ""} ${dropOn === "tree:root" ? "is-drop" : ""}`} onClick={() => go(null)}
            onContextMenu={(e) => { e.preventDefault(); bgMenu({ x: e.clientX, y: e.clientY }, null); }} {...dropProps(null, "tree:root")}>
            <span className="xpl-tchev is-none" />
            <span className="xpl-thome dx-thome"><Ic d="home" s={14} /></span>
            <span className="xpl-tl">{deptName}</span>
            <em>{folders.length + items.length}</em>
          </div>
          <div className="xpl-tk">{tree(null, 1)}</div>
        </aside>

        {/* ---------- the folder ---------- */}
        <div className="xpl-main">
          <div className={`xpl-area ${osOver ? "is-os" : ""} ${dropOn === "area" ? "is-drop" : ""}`} ref={areaRef}
            onMouseDown={startBox}
            onContextMenu={(e) => { if ((e.target as HTMLElement).closest("[data-key]")) return; e.preventDefault(); bgMenu({ x: e.clientX, y: e.clientY }); }}
            {...dropProps(cwd, "area")}>
            {searching && <div className="xpl-searchnote">{rows.length ? `${rows.length} found for “${q.trim()}” in ${deptName}` : `Nothing found for “${q.trim()}” — the search looks at names, notes, links, tables and who added things`}</div>}
            {!ready ? (
              <div className="xpl-skel">{Array.from({ length: 8 }, (_, i) => <span key={i} />)}</div>
            ) : !rows.length && !searching ? (
              <div className="xpl-empty">
                <FolderArt size={88} />
                <b>{cwd ? "This folder is empty" : `Build ${deptName}'s directory`}</b>
                <span>Drop files here, or right-click for a new folder, link, note or table — procedures, templates, contracts, onboarding…</span>
                <div>
                  <button type="button" className="xpl-btn" onClick={() => void newFolder(cwd)}><Ic d="plusf" s={15} />New folder</button>
                  <button type="button" className="xpl-btn is-primary" onClick={() => askUpload(cwd)}><Ic d="upload" s={15} />Upload files</button>
                </div>
              </div>
            ) : view === "grid" ? (
              <div className="xpl-grid">
                {rows.map((r, i) => (
                  <div key={r.key} {...itemProps(r)} className={`xpl-card is-${r.kind === "folder" ? "folder" : "file"} ${itemProps(r).className}`} style={{ ["--i" as string]: Math.min(i, 24) } as CSSProperties}>
                    <span className="xpl-card-art">
                      {r.kind === "folder" ? <FolderArt size={62} open={dropOn === r.key} count={countIn(r.f.id)} /> : <DxArt it={r.f} thumb={thumbs[r.f.id]} size={58} />}
                    </span>
                    {renaming === r.key ? renameBox(r.key, r.f.name, r.kind === "item" && r.f.kind === "file") : <b className="xpl-card-n">{r.f.name}</b>}
                    {(searching || r.kind !== "folder") && <small>{searching ? placeName(r) : metaOf(r.f as DdItem)}</small>}
                  </div>
                ))}
              </div>
            ) : (
              <div className="xpl-list dx-list" role="grid">
                <div className="xpl-head" role="row">
                  {([["name", "Name"], ["kind", "Kind"], ["size", "Size"], ["date", "Last changed"]] as [DxSort, string][]).map(([k, l]) => (
                    <button key={k} type="button" className={`xpl-h-${k} ${sort.k === k ? "is-on" : ""}`} onClick={() => setSort(k)}>
                      {l}{sort.k === k && <span className={`xpl-h-arrow ${sort.asc ? "" : "is-desc"}`}>↑</span>}
                    </button>
                  ))}
                  <span className="dx-h-who">Added by</span>
                </div>
                {rows.map((r, i) => (
                  <div key={r.key} role="row" {...itemProps(r)} className={`xpl-row is-${r.kind === "folder" ? "folder" : "file"} ${itemProps(r).className}`} style={{ ["--i" as string]: Math.min(i, 24) } as CSSProperties}>
                    <span className="xpl-c-name">
                      <span className="xpl-c-art">{r.kind === "folder" ? <FolderArt size={26} open={dropOn === r.key} /> : <DxArt it={r.f} thumb={thumbs[r.f.id]} size={26} />}</span>
                      {renaming === r.key ? renameBox(r.key, r.f.name, r.kind === "item" && r.f.kind === "file") : (
                        <span className="xpl-c-t"><b>{r.f.name}</b>{searching ? <small>{placeName(r)}</small> : r.kind === "item" && r.f.kind === "link" ? <small>{r.f.url}</small> : null}</span>
                      )}
                    </span>
                    <span className="xpl-c-kind">{r.kind === "folder" ? "Folder" : dxWord(r.f)}</span>
                    <span className="xpl-c-size">{r.kind === "folder" ? `${countIn(r.f.id)} item${countIn(r.f.id) === 1 ? "" : "s"}` : r.f.kind === "table" ? `${dtParse(r.f.body).rows.length} rows` : ddSize(r.f.size_bytes) || "—"}</span>
                    <span className="xpl-c-date">{dxDate(r.f.updated_at || r.f.created_at)}</span>
                    <span className="dx-c-who">{people[r.f.created_by ?? ""] ?? "—"}</span>
                  </div>
                ))}
              </div>
            )}
            {box && (Math.abs(box.x1 - box.x0) > 3 || Math.abs(box.y1 - box.y0) > 3) && (
              <span className="xpl-box" style={{ left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }} />
            )}
            {osOver && !drag && <div className="xpl-osdrop"><Ic d="upload" s={22} /><b>Drop to upload</b><span>into {dropOn?.startsWith("d:") ? `“${byId.get(dxId(dropOn))?.name}”` : here}</span></div>}
          </div>
          <div className="xpl-status">
            <span>{rows.length} item{rows.length === 1 ? "" : "s"}{sel.size ? <> · <b>{sel.size} picked</b>{selSize ? ` · ${ddSize(selSize)}` : ""}</> : null}</span>
            {clip && <span className="xpl-clip"><Ic d={clip.mode === "cut" ? "cut" : "copy"} s={13} />{clip.keys.length} {clip.mode === "cut" ? "cut" : "copied"} — {DX_MOD}V pastes into {here}<button type="button" onClick={() => setClip(null)} aria-label="Forget"><Ic d="x" s={12} /></button></span>}
            <span className="xpl-tipline">Right-click for more · drag to move ({DX_MAC ? "⌥" : "Alt"} to copy) · Shift / {DX_MAC ? "⌘" : "Ctrl"} to pick several · / to search</span>
          </div>
        </div>
      </div>

      {busy && <div className="xpl-busy" role="status"><i style={{ ["--p" as string]: `${Math.round((busy.done / Math.max(1, busy.n)) * 100)}%` } as CSSProperties} />Working… {busy.done} / {busy.n}</div>}
      {toast && !busy && <div className="xpl-toast" role="status">{toast}</div>}
      {menu && <Menu at={{ x: menu.x, y: menu.y }} items={menu.items} onClose={() => setMenu(null)} />}

      {ask && createPortal(
        <div className="xpl-modal-back" onMouseDown={() => setAsk(null)}>
          <div className="xpl-modal" role="alertdialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
            <span className="xpl-modal-ico is-danger"><Ic d="trash" s={22} /></span>
            <b>Delete {askKeys.length === 1 ? `“${(askKeys[0] && (dxIsD(askKeys[0]) ? byId.get(dxId(askKeys[0]))?.name : items.find((f) => f.id === dxId(askKeys[0]))?.name)) ?? "it"}”` : `${askKeys.length} items`}?</b>
            <p>{askInside ? `${askInside} more inside ${askKeys.filter(dxIsD).length === 1 ? "that folder" : "those folders"} go too. ` : ""}It goes for everyone in {deptName}. This can't be undone.</p>
            <div>
              <button type="button" className="xpl-btn" onClick={() => setAsk(null)} autoFocus>Cancel</button>
              <button type="button" className="xpl-btn is-danger" onClick={() => void remove(ask)}>Delete</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {dlg?.k === "link" && <DdLinkDialog item={dlg.item} onClose={() => setDlg(null)} onSave={async (v) => { if (await saveLinkOrNote("link", v, dlg.item)) setDlg(null); }} />}
      {dlg?.k === "table" && <DdTableEditor item={dlg.item} people={people} onClose={() => setDlg(null)}
        onSaved={(it) => setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, name: it.name, body: it.body, updated_at: it.updated_at } : x)))} />}
      {dlg?.k === "note" && <DdNoteDialog item={dlg.item} onClose={() => setDlg(null)} onSave={async (v) => { if (await saveLinkOrNote("note", v, dlg.item)) setDlg(null); }} />}
    </div>
  );
}

function DdModal({ title, children, foot, onClose }: { title: string; children: ReactNode; foot?: ReactNode; onClose: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return createPortal(
    <div className="dd-modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dd-modal" role="dialog" aria-modal="true" aria-label={title}>
        <header><h3>{title}</h3><button className="dd-x" onClick={onClose} aria-label="Close">{DdIco.x}</button></header>
        <div className="dd-modal-body">{children}</div>
        {foot && <footer>{foot}</footer>}
      </div>
    </div>,
    document.body,
  );
}
function DdLinkDialog({ item, onSave, onClose }: { item?: DdItem; onSave: (v: { name: string; url: string; body: string }) => void | Promise<void>; onClose: () => void }) {
  const [url, setUrl] = useState(item?.url ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [body, setBody] = useState(item?.body ?? "");
  const ok = /^(https?:\/\/)?[^\s.]+\.[^\s]{2,}/i.test(url.trim());
  return (
    <DdModal title={item ? "Edit link" : "New link"} onClose={onClose} foot={<><button className="dd-btn" onClick={onClose}>Cancel</button><button className="dd-btn is-primary" disabled={!ok} onClick={() => void onSave({ name, url: url.trim(), body })}>{item ? "Save" : "Add link"}</button></>}>
      <label className="dd-fld"><span>Address</span><input className="dd-input" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" /></label>
      <label className="dd-fld"><span>Name</span><input className="dd-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Holiday calendar (optional)" /></label>
      <label className="dd-fld"><span>Description</span><textarea className="dd-input" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What it is, when to use it (optional) — the search finds it" /></label>
    </DdModal>
  );
}
function DdNoteDialog({ item, onSave, onClose }: { item?: DdItem; onSave: (v: { name: string; body: string }) => void | Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(item?.name ?? "");
  const [body, setBody] = useState(item?.body ?? "");
  return (
    <DdModal title={item ? "Note" : "New note"} onClose={onClose} foot={<><button className="dd-btn" onClick={onClose}>Close</button><button className="dd-btn is-primary" disabled={!name.trim() && !body.trim()} onClick={() => void onSave({ name, body })}>Save note</button></>}>
      <input className="dd-input dd-note-title" autoFocus={!item} value={name} onChange={(e) => setName(e.target.value)} placeholder="Title" />
      <textarea className="dd-input dd-note-body" rows={14} autoFocus={!!item} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write the procedure, the checklist, the contacts…" />
    </DdModal>
  );
}

/* =====================================================================
   Department › Tables: a sheet of rows and columns kept in the directory
   (users and access, contacts, inventories…). Each column has a type:
   text, a client / company / team member (a link to them), a web address,
   an e-mail, a hidden value (passwords), a number, a date or a tick.
   Stored in dept_items (kind "table", the sheet as JSON in body).
   ===================================================================== */
type DtType = "text" | "client" | "company" | "person" | "url" | "email" | "secret" | "number" | "date" | "check";
interface DtCol { id: string; name: string; type: DtType; width?: number }
interface DtRow { id: string; c: Record<string, string> }
interface DtData { v: 1; cols: DtCol[]; rows: DtRow[] }
const dtId = () => Math.random().toString(36).slice(2, 10);
const DT_TYPES: { t: DtType; label: string; hint: string; icon: string }[] = [
  { t: "text", label: "Text", hint: "Anything", icon: "M5 6h14M12 6v12M9 18h6" },
  { t: "client", label: "Client", hint: "Links to the client", icon: "M3 8h18v12H3zM8 8V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3" },
  { t: "company", label: "Company", hint: "Links to the company", icon: "M3 21h18M5 21V5l7-3v19M19 21V9l-7-3" },
  { t: "person", label: "Team member", hint: "Someone in the team", icon: "M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10z" },
  { t: "url", label: "Web address", hint: "Opens in a new tab", icon: "M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" },
  { t: "email", label: "E-mail", hint: "Click to write", icon: "M4 5h16v14H4zM4 6l8 7 8-7" },
  { t: "secret", label: "Hidden", hint: "Passwords, keys: shown as •••• until revealed", icon: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4" },
  { t: "number", label: "Number", hint: "Sorted as a number", icon: "M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" },
  { t: "date", label: "Date", hint: "A day", icon: "M3 9h18M8 3v4M16 3v4M5 5h14v16H5z" },
  { t: "check", label: "Tick", hint: "Yes / no", icon: "M5 12l5 5 9-10" },
];
const dtTypeOf = (t: DtType) => DT_TYPES.find((x) => x.t === t) ?? DT_TYPES[0];
const DtI = ({ d, className }: { d: string; className?: string }) => <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
/** A link cell keeps the id and the name it had: "id|Name". */
const dtSplit = (v: string | undefined) => { const s = v ?? ""; const i = s.indexOf("|"); return i < 0 ? { id: s, label: s } : { id: s.slice(0, i), label: s.slice(i + 1) }; };
export function dtParse(body: string | null | undefined): DtData {
  try {
    const d = JSON.parse(body || "{}");
    const cols: DtCol[] = Array.isArray(d.cols) ? d.cols.filter((c: any) => c && c.id).map((c: any) => ({ id: String(c.id), name: String(c.name ?? ""), type: (DT_TYPES.some((t) => t.t === c.type) ? c.type : "text") as DtType, width: c.width ? Number(c.width) : undefined })) : [];
    const rows: DtRow[] = Array.isArray(d.rows) ? d.rows.filter((r: any) => r && r.id).map((r: any) => ({ id: String(r.id), c: typeof r.c === "object" && r.c ? r.c : {} })) : [];
    return { v: 1, cols, rows };
  } catch { return { v: 1, cols: [], rows: [] }; }
}
/** What search reads in a table: everything but the hidden columns. */
export function dtSearchText(body: string | null | undefined): string {
  const d = dtParse(body);
  const vis = d.cols.filter((c) => c.type !== "secret");
  return [vis.map((c) => c.name).join(" "), ...d.rows.map((r) => vis.map((c) => (["client", "company", "person"].includes(c.type) ? dtSplit(r.c[c.id]).label : r.c[c.id] ?? "")).join(" "))].join(" ");
}
export const DT_PRESETS: Record<string, { name: string; cols: DtCol[] }> = {
  blank: { name: "Untitled table", cols: [{ id: dtId(), name: "Name", type: "text", width: 220 }, { id: dtId(), name: "Notes", type: "text", width: 320 }] },
  access: { name: "Environments & access", cols: [
    { id: dtId(), name: "Client", type: "client", width: 190 }, { id: dtId(), name: "Environment", type: "text", width: 170 },
    { id: dtId(), name: "URL", type: "url", width: 220 }, { id: dtId(), name: "User", type: "text", width: 170 },
    { id: dtId(), name: "Password", type: "secret", width: 170 }, { id: dtId(), name: "Notes", type: "text", width: 240 },
  ] },
};

function DtPick({ type, anchor, people, onPick, onClose }: { type: "client" | "company" | "person"; anchor: DOMRect; people: Record<string, string>; onPick: (v: string | null) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ id: string; name: string }[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(async () => {
      if (type === "person") {
        const f = ddNorm(q);
        setRes(Object.entries(people).filter(([, n]) => !f || ddNorm(n).includes(f)).slice(0, 30).map(([id, name]) => ({ id, name })));
        return;
      }
      let qy = supabase.from(type === "client" ? "clients" : "companies").select("id, name").order("name").limit(25);
      if (q.trim()) qy = qy.ilike("name", `%${q.trim()}%`);
      const { data } = await qy;
      if (alive) setRes(((data ?? []) as any[]).map((r) => ({ id: String(r.id), name: r.name ?? "" })));
    }, q ? 180 : 0);
    return () => { alive = false; window.clearTimeout(t); };
  }, [q, type]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const tm = window.setTimeout(() => document.addEventListener("mousedown", down), 0);
    return () => { window.clearTimeout(tm); document.removeEventListener("mousedown", down); };
  }, [onClose]);
  const top = anchor.bottom + 320 < window.innerHeight ? anchor.bottom + 4 : Math.max(8, anchor.top - 324);
  return createPortal(
    <div ref={ref} className="dt-pick" style={{ left: Math.min(anchor.left, window.innerWidth - 290), top }}>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={type === "client" ? "Find a client…" : type === "company" ? "Find a company…" : "Find someone…"}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } if (e.key === "Enter" && res[0]) onPick(`${res[0].id}|${res[0].name}`); }} />
      <div className="dt-pick-list">
        {res.map((r) => <button key={r.id} type="button" onClick={() => onPick(`${r.id}|${r.name}`)}>{r.name}</button>)}
        {!res.length && <p>Nothing found.</p>}
      </div>
      <button type="button" className="dt-pick-clear" onClick={() => onPick(null)}>Clear</button>
    </div>,
    document.body,
  );
}

/** The sheet, full screen: edit the cells in place; saves by itself. */
function DdTableEditor({ item, people, onSaved, onClose }: { item: DdItem; people: Record<string, string>; onSaved: (it: DdItem) => void; onClose: () => void }) {
  const navigate = useNavigate();
  const [name, setName] = useState(item.name);
  const [data, setData] = useState<DtData>(() => dtParse(item.body));
  const [edit, setEdit] = useState<{ r: string; c: string } | null>(null);
  const [draft, setDraft] = useState("");
  const [pick, setPick] = useState<{ r: string; c: string; rect: DOMRect } | null>(null);
  const [colMenu, setColMenu] = useState<{ c: string; rect: DOMRect } | null>(null);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ c: string; dir: 1 | -1 } | null>(null);
  // drag & drop: a column by its header, a row by its handle (the number)
  const [dragC, setDragC] = useState<string | null>(null);
  const [dropC, setDropC] = useState<{ id: string; after: boolean } | null>(null);
  const [dragR, setDragR] = useState<string | null>(null);
  const [dropR, setDropR] = useState<{ id: string; after: boolean } | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const first = useRef(true);
  // saves a moment after each change
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = window.setTimeout(async () => {
      setState("saving");
      const row = { name: name.trim() || "Untitled table", body: JSON.stringify(data), updated_at: new Date().toISOString() };
      const { error } = await supabase.from("dept_items").update(row).eq("id", item.id);
      if (error) { setState("error"); return; }
      onSaved({ ...item, ...row });
      setState("saved"); window.setTimeout(() => setState((s) => (s === "saved" ? "idle" : s)), 1400);
    }, 700);
    return () => window.clearTimeout(t);
  }, [data, name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (colMenu) { setColMenu(null); return; }
      if (pick) { setPick(null); return; }
      if (!edit) onClose();
    };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [edit, pick, colMenu, onClose]);

  const setCell = (r: string, c: string, v: string | null) => setData((d) => ({ ...d, rows: d.rows.map((x) => (x.id === r ? { ...x, c: { ...x.c, [c]: v ?? "" } } : x)) }));
  const addRow = () => { const r = { id: dtId(), c: {} }; setData((d) => ({ ...d, rows: [...d.rows, r] })); const c0 = data.cols[0]; if (c0) window.setTimeout(() => startEdit(r.id, c0.id, ""), 30); };
  const delRow = (r: string) => setData((d) => ({ ...d, rows: d.rows.filter((x) => x.id !== r) }));
  const addCol = (type: DtType = "text") => { const c: DtCol = { id: dtId(), name: dtTypeOf(type).label, type, width: 180 }; setData((d) => ({ ...d, cols: [...d.cols, c] })); };
  const patchCol = (id: string, p: Partial<DtCol>) => setData((d) => ({ ...d, cols: d.cols.map((c) => (c.id === id ? { ...c, ...p } : c)) }));
  const moveCol = (id: string, by: number) => setData((d) => { const i = d.cols.findIndex((c) => c.id === id), j = i + by; if (j < 0 || j >= d.cols.length) return d; const cols = [...d.cols]; [cols[i], cols[j]] = [cols[j], cols[i]]; return { ...d, cols }; });
  const delCol = (id: string) => setData((d) => ({ ...d, cols: d.cols.filter((c) => c.id !== id), rows: d.rows.map((r) => { const c = { ...r.c }; delete c[id]; return { ...r, c }; }) }));
  const usePreset = (k: keyof typeof DT_PRESETS) => { setData({ v: 1, cols: DT_PRESETS[k].cols.map((c) => ({ ...c, id: dtId() })), rows: [] }); if (!name.trim() || name === "Untitled table") setName(DT_PRESETS[k].name); };
  const startEdit = (r: string, c: string, v: string) => { setEdit({ r, c }); setDraft(v); };
  const commit = (next?: "down" | "right") => {
    if (!edit) return;
    setCell(edit.r, edit.c, draft);
    const ri = rowsShown.findIndex((x) => x.id === edit.r), ci = data.cols.findIndex((x) => x.id === edit.c);
    setEdit(null);
    if (next === "down" && ri >= 0) {
      if (ri === rowsShown.length - 1) addRow();
      else { const rr = rowsShown[ri + 1]; startEdit(rr.id, edit.c, rr.c[edit.c] ?? ""); }
    }
    if (next === "right" && ci >= 0 && ci < data.cols.length - 1) {
      const cc = data.cols[ci + 1];
      if (["text", "url", "email", "secret", "number", "date"].includes(cc.type)) startEdit(edit.r, cc.id, data.rows.find((x) => x.id === edit.r)?.c[cc.id] ?? "");
    }
  };
  const copy = (k: string, v: string) => { void navigator.clipboard?.writeText(v).then(() => { setCopied(k); window.setTimeout(() => setCopied((x) => (x === k ? null : x)), 1300); }); };
  // resize a column by dragging the edge of its header
  const resize = (e: ReactPointerEvent<HTMLSpanElement>, c: DtCol) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = c.width ?? 180;
    const mv = (ev: PointerEvent) => patchCol(c.id, { width: Math.max(80, Math.min(640, w0 + ev.clientX - x0)) });
    const up = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  };
  const textOf = (c: DtCol, v: string | undefined) => (["client", "company", "person"].includes(c.type) ? dtSplit(v).label : v ?? "");
  const f = ddNorm(q.trim());
  let rowsShown = data.rows.filter((r) => !f || ddNorm(data.cols.filter((c) => c.type !== "secret").map((c) => textOf(c, r.c[c.id])).join(" ")).includes(f));
  const sortCol = sort ? data.cols.find((x) => x.id === sort.c) : undefined;
  const sorted = (list: DtRow[]) => (!sort || !sortCol ? list : [...list].sort((a, b) => {
    const x = textOf(sortCol, a.c[sortCol.id]), y = textOf(sortCol, b.c[sortCol.id]);
    if (!x && y) return 1; if (x && !y) return -1;
    return (sortCol.type === "number" ? (Number(x) || 0) - (Number(y) || 0) : x.localeCompare(y, undefined, { numeric: true })) * sort.dir;
  }));
  rowsShown = sorted(rowsShown);
  const moveColTo = (from: string, to: string, after: boolean) => {
    if (from === to) return;
    setData((d) => {
      const moving = d.cols.find((c) => c.id === from); if (!moving) return d;
      const cols = d.cols.filter((c) => c.id !== from);
      const i = cols.findIndex((c) => c.id === to); if (i < 0) return d;
      cols.splice(i + (after ? 1 : 0), 0, moving);
      return { ...d, cols };
    });
  };
  // a row dropped keeps the order on screen (a sorted view becomes the table's own order)
  const moveRowTo = (from: string, to: string, after: boolean) => {
    if (from === to) return;
    const base = sorted(data.rows);
    const moving = base.find((r) => r.id === from); if (!moving) return;
    const rows = base.filter((r) => r.id !== from);
    const i = rows.findIndex((r) => r.id === to); if (i < 0) return;
    rows.splice(i + (after ? 1 : 0), 0, moving);
    setData((d) => ({ ...d, rows }));
    setSort(null);
  };
  const endDrag = () => { setDragC(null); setDropC(null); setDragR(null); setDropR(null); };
  const colDrop = (c: string) => (dropC?.id === c && dragC && dragC !== c ? (dropC.after ? " is-drop-r" : " is-drop-l") : "") + (dragC === c ? " is-dragging" : "");
  const cellView = (r: DtRow, c: DtCol) => {
    const v = r.c[c.id] ?? "";
    const key = `${r.id}:${c.id}`;
    if (c.type === "check") return <button type="button" className={`dt-check ${v === "1" ? "is-on" : ""}`} onClick={() => setCell(r.id, c.id, v === "1" ? "" : "1")} aria-label={v === "1" ? "Yes" : "No"}><DtI d="M5 12l5 5 9-10" /></button>;
    if (["client", "company", "person"].includes(c.type)) {
      const { id, label } = dtSplit(v);
      return (
        <div className="dt-linkcell" onClick={(e) => setPick({ r: r.id, c: c.id, rect: e.currentTarget.getBoundingClientRect() })}>
          {id ? (
            <button type="button" className={`dt-chip is-${c.type}`} title={c.type === "person" ? label : `Open ${label}`}
              onClick={(e) => {
                e.stopPropagation();
                if (c.type === "client") { onClose(); navigate(`/clients?client=${id}`); }
                else if (c.type === "company") { onClose(); navigate("/companies", { state: { focusCompanyId: id } }); }
                else setPick({ r: r.id, c: c.id, rect: (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect() });
              }}>
              <DtI d={dtTypeOf(c.type).icon} />{label}{c.type !== "person" && <DtI d="M7 17 17 7M8 7h9v9" className="dt-go" />}
            </button>
          ) : <span className="dt-ph">Pick…</span>}
        </div>
      );
    }
    const show = c.type !== "secret" || shown.has(key);
    const display = !v ? <span className="dt-ph"> </span>
      : c.type === "secret" && !show ? <span className="dt-dots">••••••••</span>
      : c.type === "url" ? <a href={/^https?:\/\//i.test(v) ? v : `https://${v}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{v.replace(/^https?:\/\/(www\.)?/, "")}</a>
      : c.type === "email" ? <a href={`mailto:${v}`} onClick={(e) => e.stopPropagation()}>{v}</a>
      : c.type === "date" ? new Date(`${v}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
      : v;
    return (
      <div className={`dt-val is-${c.type}`} onClick={() => startEdit(r.id, c.id, v)}>
        <span className="dt-txt">{display}</span>
        {v && (c.type === "secret" || c.type === "text" || c.type === "url" || c.type === "email") && (
          <span className="dt-tools" onClick={(e) => e.stopPropagation()}>
            {c.type === "secret" && <button type="button" onClick={() => setShown((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; })} title={show ? "Hide" : "Show"} aria-label={show ? "Hide" : "Show"}>
              <DtI d={show ? "M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6A17 17 0 0 0 2 12s4 7 10 7a9.6 9.6 0 0 0 5.4-1.6" : "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"} /></button>}
            <button type="button" onClick={() => copy(key, v)} title="Copy" aria-label="Copy">{copied === key ? <DtI d="M5 12l5 5 9-10" /> : <DtI d="M9 9h11v11H9zM5 15H4V4h11v1" />}</button>
          </span>
        )}
      </div>
    );
  };
  const cm = colMenu ? data.cols.find((c) => c.id === colMenu.c) : null;
  const total = data.cols.reduce((n, c) => n + (c.width ?? 180), 0) + 44 + 48;
  return createPortal(
    <div className="dt-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dt" role="dialog" aria-modal="true" aria-label={name}>
        <header className="dt-head">
          <span className="dt-badge"><DtI d="M3 5h18v14H3zM3 10h18M3 15h18M9 5v14" /></span>
          <input className="dt-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Table name" />
          <span className={`dt-state is-${state}`}>{state === "saving" ? "Saving…" : state === "saved" ? "Saved" : state === "error" ? "Not saved" : `${data.rows.length} row${data.rows.length === 1 ? "" : "s"}`}</span>
          <span className="dt-grow" />
          <label className="dt-search"><DtI d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find in the table…" /></label>
          <button type="button" className="dt-btn" onClick={(e) => setColMenu({ c: "__new", rect: e.currentTarget.getBoundingClientRect() })}><DtI d="M12 5v14M5 12h14" />Column</button>
          <button type="button" className="dt-btn is-primary" onClick={addRow}><DtI d="M12 5v14M5 12h14" />Row</button>
          <button type="button" className="dt-x" onClick={onClose} aria-label="Close"><DtI d="M18 6 6 18M6 6l12 12" /></button>
        </header>
        {data.cols.some((c) => c.type === "secret") && (
          <p className="dt-warn"><DtI d="M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4" />Hidden values show as •••• and are only revealed on request — but anyone who can open this department can reveal them. Keep only what the team needs here.</p>
        )}
        <div className="dt-scroll">
          {!data.rows.length && data.cols.length <= 2 && (
            <div className="dt-start">
              <b>Start from a layout</b>
              <div>
                <button type="button" onClick={() => usePreset("access")}><DtI d="M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4" /><span><b>Environments & access</b><em>Client · environment · URL · user · password · notes</em></span></button>
                <button type="button" onClick={addRow}><DtI d="M3 5h18v14H3zM3 10h18M9 5v14" /><span><b>Keep these columns</b><em>Add your first row, change the columns any time</em></span></button>
              </div>
            </div>
          )}
          <table className="dt-table" style={{ minWidth: total }}>
            <colgroup><col style={{ width: 44 }} />{data.cols.map((c) => <col key={c.id} style={{ width: c.width ?? 180 }} />)}<col /></colgroup>
            <thead>
              <tr>
                <th className="dt-num">#</th>
                {data.cols.map((c) => (
                  <th key={c.id} className={colDrop(c.id).trim()}
                    onDragOver={(e) => { if (!dragC) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; const b = e.currentTarget.getBoundingClientRect(); const after = e.clientX > b.left + b.width / 2; if (dropC?.id !== c.id || dropC.after !== after) setDropC({ id: c.id, after }); }}
                    onDrop={(e) => { e.preventDefault(); if (dragC && dropC) moveColTo(dragC, dropC.id, dropC.after); endDrag(); }}>
                    <button type="button" className="dt-th" draggable title="Drag to move · click for options"
                      onDragStart={(e) => { setDragC(c.id); setColMenu(null); setEdit(null); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.name); }}
                      onDragEnd={endDrag}
                      onClick={(e) => setColMenu({ c: c.id, rect: e.currentTarget.getBoundingClientRect() })}>
                      <DtI d={dtTypeOf(c.type).icon} /><span>{c.name || "Untitled"}</span>
                      {sort?.c === c.id && <em>{sort.dir === 1 ? "↑" : "↓"}</em>}
                    </button>
                    <span className="dt-resize" draggable={false} onDragStart={(e) => e.preventDefault()} onPointerDown={(e) => resize(e, c)} />
                  </th>
                ))}
                <th className="dt-addc"><button type="button" onClick={(e) => setColMenu({ c: "__new", rect: e.currentTarget.getBoundingClientRect() })} aria-label="Add a column"><DtI d="M12 5v14M5 12h14" /></button></th>
              </tr>
            </thead>
            <tbody>
              {rowsShown.map((r, i) => (
                <tr key={r.id} className={(dragR === r.id ? "is-dragging" : "") + (dropR?.id === r.id && dragR && dragR !== r.id ? (dropR.after ? " is-drop-b" : " is-drop-t") : "")}
                  onDragOver={(e) => { if (!dragR) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; const b = e.currentTarget.getBoundingClientRect(); const after = e.clientY > b.top + b.height / 2; if (dropR?.id !== r.id || dropR.after !== after) setDropR({ id: r.id, after }); }}
                  onDrop={(e) => { e.preventDefault(); if (dragR && dropR) moveRowTo(dragR, dropR.id, dropR.after); endDrag(); }}>
                  <td className="dt-num">
                    <span className="dt-grip" draggable title="Drag to move the row"
                      onDragStart={(e) => { setDragR(r.id); setEdit(null); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.id); const tr = e.currentTarget.closest("tr"); if (tr) e.dataTransfer.setDragImage(tr, 20, 20); }}
                      onDragEnd={endDrag}>
                      <b>{i + 1}</b><DtI d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" />
                    </span>
                  </td>
                  {data.cols.map((c) => (
                    <td key={c.id} className={(edit?.r === r.id && edit.c === c.id ? "is-edit" : "") + colDrop(c.id)}>
                      {edit?.r === r.id && edit.c === c.id ? (
                        <input className="dt-in" autoFocus type={c.type === "number" ? "number" : c.type === "date" ? "date" : "text"} value={draft}
                          onChange={(e) => setDraft(e.target.value)} onBlur={() => commit()}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") { e.preventDefault(); commit("down"); }
                            if (e.key === "Tab") { e.preventDefault(); commit("right"); }
                            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEdit(null); }
                          }} />
                      ) : cellView(r, c)}
                    </td>
                  ))}
                  <td className="dt-rowx"><button type="button" onClick={() => delRow(r.id)} title="Delete row" aria-label="Delete row"><DtI d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></button></td>
                </tr>
              ))}
              <tr className="dt-addrow"><td colSpan={data.cols.length + 2}><button type="button" onClick={addRow}><DtI d="M12 5v14M5 12h14" />Add a row</button>{q && rowsShown.length !== data.rows.length && <em>{data.rows.length - rowsShown.length} hidden by the search</em>}</td></tr>
            </tbody>
          </table>
        </div>
        {pick && (() => {
          const c = data.cols.find((x) => x.id === pick.c);
          if (!c || !["client", "company", "person"].includes(c.type)) return null;
          return <DtPick type={c.type as "client" | "company" | "person"} anchor={pick.rect} people={people} onClose={() => setPick(null)}
            onPick={(v) => { setCell(pick.r, pick.c, v); setPick(null); }} />;
        })()}
        {colMenu && createPortal(
          <>
            <div className="dt-scrim" onMouseDown={() => setColMenu(null)} />
            <div className="dt-cm" style={{ left: Math.min(colMenu.rect.left, window.innerWidth - 300), top: Math.min(colMenu.rect.bottom + 6, window.innerHeight - 420) }}>
              {cm ? (
                <>
                  <input className="dt-cm-name" autoFocus value={cm.name} onChange={(e) => patchCol(cm.id, { name: e.target.value })} placeholder="Column name" onKeyDown={(e) => { if (e.key === "Enter") setColMenu(null); }} />
                  <span className="dt-cm-k">Type</span>
                  <div className="dt-cm-types">
                    {DT_TYPES.map((t) => <button key={t.t} type="button" className={cm.type === t.t ? "is-on" : ""} onClick={() => patchCol(cm.id, { type: t.t })} title={t.hint}><DtI d={t.icon} />{t.label}</button>)}
                  </div>
                  <div className="dt-cm-row">
                    <button type="button" onClick={() => { setSort(sort?.c === cm.id && sort.dir === 1 ? { c: cm.id, dir: -1 } : { c: cm.id, dir: 1 }); setColMenu(null); }}>Sort {sort?.c === cm.id && sort.dir === 1 ? "Z → A" : "A → Z"}</button>
                    <button type="button" onClick={() => moveCol(cm.id, -1)} aria-label="Move left">←</button>
                    <button type="button" onClick={() => moveCol(cm.id, 1)} aria-label="Move right">→</button>
                  </div>
                  <button type="button" className="dt-cm-del" onClick={() => { delCol(cm.id); setColMenu(null); }}>Delete column</button>
                </>
              ) : (
                <>
                  <span className="dt-cm-k">New column</span>
                  <div className="dt-cm-types is-list">
                    {DT_TYPES.map((t) => <button key={t.t} type="button" onClick={() => { addCol(t.t); setColMenu(null); }}><DtI d={t.icon} /><span><b>{t.label}</b><em>{t.hint}</em></span></button>)}
                  </div>
                </>
              )}
            </div>
          </>,
          document.body,
        )}
      </div>
    </div>,
    document.body,
  );
}
