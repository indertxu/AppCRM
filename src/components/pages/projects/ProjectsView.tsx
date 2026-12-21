import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type MouseEvent as RMouseEvent, type DragEvent as RDragEvent } from "react";
import { countryLabel } from "../contacts/contactProfile";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import type { Client, Project, ProjectType, ClientRole, Blueprint } from "../clients/clientsTypes";
import { projectValue, legacyRoleMap, resolvedLinesOf, lineRate, totalDiscountOf, roleNameOf, roleColor, roleCounts, projectStatusOf, PROJECT_STATUS_LABEL, daysBetweenIso, holdDaysIn, type ProjectStatus, type HoldPeriod } from "../clients/clientsTypes";
import DatePicker from "../../framework/DatePicker";
import { supabase } from "../../api/supabase";
import { ClientLogo, ClientMail, type Person } from "../clients/ClientWorkspace";
import { applyView, emptyView, useStoredView, useSavedViews, FilterBar, FilterChips, type FField } from "../companies/CompaniesPage";
import { ColumnHead } from "../../framework/ColumnHead";
import Select from "../../framework/Select";
import { loadPrefs, savePref } from "../companies/companiesApi";

import { PicOr } from "../../framework/avatars";
import ClientExplorer from "../clients/ClientExplorer";
export type Usage = Record<string, { done: number; booked: number }>;
export type ProjectsViewMode = "list" | "canvas";

interface Props {
  clients: Client[];
  projects: Project[];
  projectTypes: ProjectType[];
  usage: Usage;
  /** Every role, to name and colour each project's role lines. */
  roles: ClientRole[];
  onOpenProject: (c: Client, p: Project) => void;
  /** Open / on hold / closed (closed carries its end date). Resolves false when it wasn't saved. */
  onSetStatus: (p: Project, status: ProjectStatus, endDate: string | null) => Promise<boolean> | void;
  /** The project's pauses, edited by hand. */
  onSetHolds?: (p: Project, holds: HoldPeriod[]) => Promise<boolean> | void;
  /** List of cards or the phase canvas (blueprints). */
  view?: ProjectsViewMode;
  /** The services' phase blueprints (order of the canvas columns). */
  blueprints?: Blueprint[];
  /** Where the search and the Filters / Views buttons go (the page's dark header); above the list when not given. */
  toolsSlot?: HTMLElement | null;
  /** Bumped by the page's Actions › Columns: opens the columns window. */
  colsSignal?: number;
}

/* ---- the list's columns: Project is always first; the rest are yours to pick, order and drag (saved per person) ---- */
const PCOL_DEFAULT = ["dates", "roles", "value", "status"];
/* ---- the figures on top: pick up to 6 (saved per person); a card can carry a second figure, shown on click ---- */
const PKPI_DEFAULT = [["count"], ["sold"], ["delivered"], ["value"]];
const PKPI_ICON: Record<string, string> = {
  count: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  sold: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  delivered: "M23 6l-9.5 9.5-5-5L1 18M17 6h6v6",
  value: "M4 10h12M4 14h9M19 6a7.7 7.7 0 0 0-5.2-2A7.9 7.9 0 0 0 6 12c0 4.4 3.5 8 7.8 8 2 0 3.8-.8 5.2-2",
  done_value: "M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6",
  left: "M12 6v6l4 2M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20",
  booked: "M3 9h18M7 3v4M17 3v4M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2",
  over: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0",
  hold: "M10 15V9M14 15V9M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20",
  ending: "M4 22V4a1 1 0 0 1 1-1h11l-2 4 2 4H5",
  started: "M5 12h14M12 5l7 7-7 7",
  avg_value: "M3 3v18h18M7 15l4-4 3 3 5-6",
};


/* Figures on the dark header — same glass cards as Clients (.cl-ov .cx-kpi). */
const kIco = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const kSpot = (e: { clientX: number; clientY: number; currentTarget: HTMLElement }) => {
  const el = e.currentTarget, b = el.getBoundingClientRect();
  el.style.setProperty("--mx", `${e.clientX - b.left}px`); el.style.setProperty("--my", `${e.clientY - b.top}px`);
};

export default function ProjectsView({
  clients, projects, projectTypes, usage, roles, onOpenProject, onSetStatus, onSetHolds, view = "list", blueprints = [], toolsSlot = null, colsSignal = 0,
}: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const activity = useProjectActivity(projects);
  const [q, setQ] = useState("");
  /** What the Filters panel and the column headers filter and sort by (kept on this browser between visits). */
  const [pview, setPView] = useStoredView("np-projects-view", emptyView());
  const [savedViews, setSavedViews] = useSavedViews("projectViews");
  const [filtersOpenTick, setFiltersOpenTick] = useState(0);
  /** Rate unit per service: a project reads in hours or days as its service says. */
  const [units, setUnits] = useState<Record<string, "hour" | "day">>({});
  useEffect(() => {
    supabase.from("services").select("id, rate_unit").then(({ data }) => {
      const out: Record<string, "hour" | "day"> = {};
      (data ?? []).forEach((r: any) => { out[r.id] = r.rate_unit === "hour" ? "hour" : "day"; });
      setUnits(out);
    });
  }, []);
  const unitOf = (p: Project) => (units[p.projectTypeId] === "hour" ? "h" : "d");

  // Names for the consultant filter — TeamMember.name is often empty, so resolve
  // ids to names from the people list.
  const [people, setPeople] = useState<Record<string, string>>({});
  useEffect(() => {
    supabase.functions.invoke("manage-users", { body: { action: "list" } }).then(({ data }: any) => {
      const out: Record<string, string> = {};
      ((data?.users ?? []) as any[]).forEach((u) => {
        out[u.id] = [u.first_name, u.last_name].filter(Boolean).join(" ") || u.username || u.email || "—";
      });
      setPeople((cur) => ({ ...cur, ...out }));
    }).catch(() => {});
    // Also from the profiles (names of people who logged time but aren't listed above)
    supabase.from("profiles").select("id, first_name, last_name, email").then(({ data }: any) => {
      const out: Record<string, string> = {};
      ((data ?? []) as any[]).forEach((u) => { out[u.id] = [u.first_name, u.last_name].filter(Boolean).join(" ") || u.email || ""; });
      setPeople((cur) => ({ ...out, ...cur }));
    });
  }, []);
  const personName = (id: string, fallback?: string) => people[id] || (fallback && fallback !== "—" ? fallback : "") || "Unknown";

  const clientName = (id: string) => clients.find((c) => c.id === id)?.name ?? "—";
  const typeName = (id: string) => projectTypes.find((t) => t.id === id)?.name ?? "No service";

  const legacy = useMemo(() => legacyRoleMap(roles), [roles]);
  /** The project's roles with what was sold and what is done / booked on each.
   *  A role with time logged but not sold on the project shows too (0 sold). */
  const roleRowsOf = (p: Project) => {
    const lines = resolvedLinesOf(p, legacy);
    const rows = lines.map((l) => ({ roleId: l.roleId, signed: l.days, done: 0, booked: 0 }));
    const prefix = `${p.id}|`;
    for (const [k, u] of Object.entries(usage)) {
      if (!k.startsWith(prefix)) continue;
      const roleId = k.slice(prefix.length);
      let r = rows.find((x) => x.roleId === roleId);
      if (!r) { r = { roleId, signed: 0, done: 0, booked: 0 }; rows.push(r); }
      r.done += u.done; r.booked += u.booked;
    }
    return rows;
  };
  const totalSigned = (p: Project) => roleRowsOf(p).reduce((s, r) => s + r.signed, 0);
  const totalUsed = (p: Project) => roleRowsOf(p).reduce((s, r) => s + r.done, 0);
  const totalBooked = (p: Project) => roleRowsOf(p).reduce((s, r) => s + r.booked, 0);
  const progressOf = (p: Project) => {
    const t = totalSigned(p);
    return t > 0 ? (totalUsed(p) / t) * 100 : 0;
  };
  const leftOf = (p: Project) => totalSigned(p) - totalUsed(p) - totalBooked(p);

  // People who appear on at least one project's team, for the consultant filter.
  const consultantOptions = useMemo(() => {
    const byId = new Map<string, string>();
    projects.forEach((p) => (p.team ?? []).forEach((m) => {
      if (m.userId && !byId.has(m.userId)) byId.set(m.userId, personName(m.userId, m.name));
    }));
    return Array.from(byId, ([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, people]);

  /** What the column headers can filter and sort on. */
  const projFields: FField<Project>[] = (() => {
    const rank = { open: "1", on_hold: "2", closed: "3" } as const;
    const roleOpts = [...new Set(projects.flatMap((p) => roleRowsOf(p).map((r) => r.roleId)))]
      .map((id) => ({ value: id, label: roleNameOf(id, roles) })).sort((a, b) => a.label.localeCompare(b.label));
    return [
      { key: "client", label: "Client", group: "Project", type: "select", get: (p) => p.clientId, options: () => clients.map((c) => ({ value: c.id, label: c.name })).sort((a, b) => a.label.localeCompare(b.label)) },
      { key: "service", label: "Service", group: "Project", type: "select", get: (p) => p.projectTypeId ?? "", options: () => projectTypes.map((t) => ({ value: t.id, label: t.name })) },
      { key: "team", label: "Consultants", group: "Project", type: "multi", get: (p) => (p.team ?? []).map((m) => m.userId).filter(Boolean), options: () => consultantOptions },
      { key: "kickoff", label: "Kick-off", group: "Dates", type: "date", get: (p) => p.kickoffDate || null },
      { key: "end", label: "End", group: "Dates", type: "date", get: (p) => p.endDate || null },
      { key: "roles", label: "Roles sold", group: "Delivery", type: "multi", get: (p) => roleRowsOf(p).map((r) => r.roleId), options: () => roleOpts },
      { key: "progress", label: "Delivered (%)", group: "Delivery", type: "number", get: (p) => Math.round(progressOf(p)) },
      { key: "left", label: "Days left", group: "Delivery", type: "number", get: (p) => +leftOf(p).toFixed(2) },
      { key: "signed", label: "Days sold", group: "Delivery", type: "number", get: (p) => totalSigned(p) },
      { key: "done", label: "Days done", group: "Delivery", type: "number", get: (p) => +totalUsed(p).toFixed(2) },
      { key: "booked", label: "Days booked", group: "Delivery", type: "number", get: (p) => +totalBooked(p).toFixed(2) },
      { key: "signing", label: "Signed on", group: "Dates", type: "date", get: (p) => p.signingDate || null },
      { key: "value", label: "Value (€)", group: "Value", type: "number", get: (p) => Math.round(projectValue(p)) },
      { key: "status", label: "Status", group: "Project", type: "select", get: (p) => projectStatusOf(p.status), sort: (p) => rank[projectStatusOf(p.status)],
        options: () => [{ value: "open", label: PROJECT_STATUS_LABEL.open }, { value: "on_hold", label: PROJECT_STATUS_LABEL.on_hold }, { value: "closed", label: PROJECT_STATUS_LABEL.closed }] },
    ];
  })();
  const fieldOf = (k: string) => projFields.find((f) => f.key === k);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = projects.filter((p) => {
      if (!needle) return true;
      return (
        clientName(p.clientId).toLowerCase().includes(needle) ||
        typeName(p.projectTypeId).toLowerCase().includes(needle) ||
        (p.legalName ?? "").toLowerCase().includes(needle) ||
        (p.vatNumber ?? "").toLowerCase().includes(needle)
      );
    });

    // the column headers' filters, and their sort when one is picked
    const byHead = applyView(list, projFields, { ...pview, sort: [] });
    if (pview.sort.length) return applyView(byHead, projFields, { match: "all", conds: [], sort: pview.sort }, (a, b) => (b.kickoffDate || "").localeCompare(a.kickoffDate || ""));
    return byHead.sort((a, b) => {
      // most recent: open first, then on hold, then closed; newest kick-off first
      const rank = { open: 0, on_hold: 1, closed: 2 } as const;
      const s = rank[projectStatusOf(a.status)] - rank[projectStatusOf(b.status)];
      if (s !== 0) return s;
      return (b.kickoffDate || "").localeCompare(a.kickoffDate || "");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, usage, q, clients, projectTypes, pview, people, roles]);

  /* ---- the figures on top ---- */
  const splitSum = (rows: Project[], f: (p: Project) => number) => rows.reduce((acc, p) => {
    acc[units[p.projectTypeId] === "hour" ? "hours" : "days"] += f(p); return acc;
  }, { days: 0, hours: 0 });
  const dh = (x: { days: number; hours: number }): { v: ReactNode; unit?: string } => {
    const d = +x.days.toFixed(1), h = +x.hours.toFixed(1);
    if (h && !d) return { v: h.toLocaleString(), unit: "h" };
    if (!h) return { v: d.toLocaleString(), unit: "d" };
    return { v: <>{d.toLocaleString()}<em>d</em><em className="pj-kpi-plus">/</em>{h.toLocaleString()}</>, unit: "h" };
  };
  const today = new Date().toISOString().slice(0, 10);
  const in30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const money = (n: number) => Math.round(n).toLocaleString();
  const PKPIS: { key: string; label: string; calc: (rows: Project[]) => { v: ReactNode; unit?: string; sub?: string; bar?: number } }[] = [
    { key: "count", label: "Projects", calc: (rows) => {
      const open = rows.filter((p) => projectStatusOf(p.status) === "open").length, hold = rows.filter((p) => projectStatusOf(p.status) === "on_hold").length;
      return { v: rows.length, sub: `${open} open${hold ? ` · ${hold} on hold` : ""}` };
    } },
    { key: "sold", label: "Sold", calc: (rows) => ({ ...dh(splitSum(rows, totalSigned)), sub: "committed to deliver" }) },
    { key: "delivered", label: "Delivered", calc: (rows) => {
      const s0 = rows.reduce((a, p) => a + totalSigned(p), 0), d0 = rows.reduce((a, p) => a + totalUsed(p), 0);
      const pc = s0 > 0 ? Math.round((d0 / s0) * 100) : 0;
      return { v: pc, unit: "%", bar: pc, sub: undefined };
    } },
    { key: "value", label: "Contract value", calc: (rows) => ({ v: money(rows.reduce((a, p) => a + projectValue(p), 0)), unit: "€", sub: `across ${rows.length} project${rows.length === 1 ? "" : "s"}` }) },
    { key: "done_value", label: "Value delivered", calc: (rows) => {
      const all = rows.reduce((a, p) => a + projectValue(p), 0);
      const got = rows.reduce((a, p) => { const sv = totalSigned(p); return a + (sv > 0 ? projectValue(p) * Math.min(1, totalUsed(p) / sv) : 0); }, 0);
      return { v: money(got), unit: "€", sub: all > 0 ? `${Math.round((got / all) * 100)}% of the contract value` : undefined };
    } },
    { key: "left", label: "Still to plan", calc: (rows) => ({ ...dh(splitSum(rows, (p) => Math.max(0, leftOf(p)))), sub: "sold, not done or booked yet" }) },
    { key: "booked", label: "Booked ahead", calc: (rows) => ({ ...dh(splitSum(rows, totalBooked)), sub: "planned in the calendar" }) },
    { key: "over", label: "Over budget", calc: (rows) => {
      const n = rows.filter((p) => { const sv = totalSigned(p); return sv > 0 && totalUsed(p) + totalBooked(p) > sv; }).length;
      return { v: n, sub: n === 1 ? "project past what was sold" : "projects past what was sold" };
    } },
    { key: "hold", label: "On hold", calc: (rows) => ({ v: rows.filter((p) => projectStatusOf(p.status) === "on_hold").length, sub: "projects paused" }) },
    { key: "ending", label: "Ending in 30 days", calc: (rows) => {
      const xs = rows.filter((p) => projectStatusOf(p.status) === "open" && p.endDate && p.endDate >= today && p.endDate <= in30);
      return { v: xs.length, sub: xs.length ? `next: ${clientName([...xs].sort((a, b) => a.endDate.localeCompare(b.endDate))[0].clientId)}` : "nothing due to end" };
    } },
    { key: "started", label: "Kicked off this month", calc: (rows) => ({ v: rows.filter((p) => (p.kickoffDate || "").slice(0, 7) === today.slice(0, 7)).length, sub: "new projects" }) },
    { key: "avg_value", label: "Average value", calc: (rows) => ({ v: rows.length ? money(rows.reduce((a, p) => a + projectValue(p), 0) / rows.length) : "0", unit: "€", sub: "per project" }) },
  ];
  const kpiOf = (k: string) => PKPIS.find((x) => x.key === k);
  const kpiOpts = PKPIS.map((k) => ({ value: k.key, label: k.label }));
  const [slots, setSlots] = useState<string[][]>(PKPI_DEFAULT);
  const [shownAlt, setShownAlt] = useState<Record<number, number>>({});
  const [kpiEdit, setKpiEdit] = useState(false);
  const [slotEdit, setSlotEdit] = useState<{ i: number; top: number; left: number } | null>(null);
  /* ---- the columns ---- */
  const [cols, setCols] = useState<string[]>(PCOL_DEFAULT);
  const [colEdit, setColEdit] = useState(false);
  /** Where the canvas puts its service pick (right of Views, in the header). */
  const [pickSlot, setPickSlot] = useState<HTMLSpanElement | null>(null);
  const [dragCol, setDragCol] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<{ key: string; after: boolean } | null>(null);
  useEffect(() => { if (colsSignal) setColEdit(true); }, [colsSignal]);
  useEffect(() => {
    loadPrefs().then((p) => {
      if (Array.isArray(p.projectKpiSlots) && p.projectKpiSlots.length) {
        const xs = (p.projectKpiSlots as string[][]).map((sl) => (Array.isArray(sl) ? sl.filter((k) => PKPI_ICON[k]).slice(0, 2) : [])).filter((sl) => sl.length);
        if (xs.length) setSlots(xs);
      }
      if (Array.isArray(p.projectColumns) && p.projectColumns.length) setCols((p.projectColumns as string[]).filter((k) => k !== "project"));
    }).catch(() => {});
  }, []);
  const saveSlots = (next: string[][]) => {
    const clean = next.map((sl) => sl.filter(Boolean).slice(0, 2)).filter((sl) => sl.length);
    if (!clean.length) return;
    setSlots(clean);
    savePref("projectKpiSlots", clean).catch(() => {});
  };
  const inSlots = (k: string) => slots.some((sl) => sl.includes(k));
  const toggleKpi = (k: string) => {
    if (inSlots(k)) saveSlots(slots.map((sl) => sl.filter((x) => x !== k)));
    else if (slots.length < 6) saveSlots([...slots, [k]]);
  };
  const setSlot = (i: number, primary: string, alternate: string) => {
    saveSlots(slots.map((sl, j) => (j === i ? [primary, alternate].filter((x, n, arr) => x && arr.indexOf(x) === n) : sl)));
    setShownAlt((x) => ({ ...x, [i]: 0 }));
  };
  const saveCols = (next: string[]) => { setCols(next); savePref("projectColumns", next).catch(() => {}); };
  /** Drop the dragged column before / after another (header or the columns window). */
  const dropCol = (on: string, after: boolean) => {
    if (!dragCol || dragCol === on) return;
    const next = cols.filter((x) => x !== dragCol);
    next.splice(next.indexOf(on) + (after ? 1 : 0), 0, dragCol);
    saveCols(next);
  };
  const num2 = (n: number) => +n.toFixed(2);
  const dayIn = (iso?: string) => { if (!iso) return null; const d = Math.round((Date.parse(iso) - Date.parse(today)) / 864e5); return d; };
  const PCOLS: { key: string; label: string; group: string; w: string; align?: "left"; fields: string[]; sortKey: string; name?: string; cell: (p: Project) => ReactNode }[] = [
    { key: "dates", label: "Dates", group: "Dates", w: "minmax(132px, .9fr)", fields: ["kickoff", "end"], sortKey: "kickoff", cell: (p) => (
      <div className="pv-cell pv-cell-dates"><span><em>Kick</em>{p.kickoffDate ? fmtShortY(p.kickoffDate) : "—"}</span><span><em>End</em>{p.endDate ? fmtShortY(p.endDate) : "—"}</span></div>
    ) },
    { key: "kickoff", label: "Kick-off", group: "Dates", w: "minmax(92px, .7fr)", fields: ["kickoff"], sortKey: "kickoff", cell: (p) => <div className="pv-cell pv-cell-date">{p.kickoffDate ? fmtShortY(p.kickoffDate) : "—"}</div> },
    { key: "end", label: "End", group: "Dates", w: "minmax(100px, .75fr)", fields: ["end"], sortKey: "end", cell: (p) => {
      const d = projectStatusOf(p.status) === "closed" ? null : dayIn(p.endDate);
      return <div className="pv-cell pv-cell-date">{p.endDate ? fmtShortY(p.endDate) : "—"}{d != null && d >= 0 && d <= 30 && <small className="pv-soon">in {d} day{d === 1 ? "" : "s"}</small>}{d != null && d < 0 && <small className="pv-soon is-late">{-d} day{d === -1 ? "" : "s"} late</small>}</div>;
    } },
    { key: "signing", label: "Signed on", group: "Dates", w: "minmax(92px, .7fr)", fields: ["signing"], sortKey: "signing", cell: (p) => <div className="pv-cell pv-cell-date">{p.signingDate ? fmtShortY(p.signingDate) : "—"}</div> },
    { key: "service", label: "Service", group: "Project", w: "minmax(110px, .9fr)", fields: ["service"], sortKey: "service", cell: (p) => <div className="pv-cell pv-cell-txt"><span className="pv-chip">{typeName(p.projectTypeId)}</span></div> },
    { key: "team", label: "Consultants", group: "Project", w: "minmax(96px, .8fr)", fields: ["team"], sortKey: "team", cell: (p) => {
      const t = (p.team ?? []).filter((m) => m.userId || m.name);
      if (!t.length) return <div className="pv-cell pv-cell-team"><span className="pv-none">—</span></div>;
      return (
        <div className="pv-cell pv-cell-team" title={t.map((m) => personName(m.userId, m.name)).join(", ")}>
          {t.slice(0, 4).map((m, n) => <i key={m.userId || n}><PicOr name={personName(m.userId, m.name)}>{initialsOf(personName(m.userId, m.name))}</PicOr></i>)}
          {t.length > 4 && <i className="is-more">+{t.length - 4}</i>}
        </div>
      );
    } },
    { key: "roles", label: "Roles · done / sold", name: "Roles", group: "Delivery", w: "minmax(260px, 2.6fr)", align: "left", fields: ["roles", "progress", "left"], sortKey: "progress", cell: (p) => (
      <div className="pv-cell pv-cell-roles">
        {(() => {
          const rows = roleRowsOf(p);
          if (!rows.length) return <span className="pv-none">No roles sold</span>;
          return rows.map((r) => {
            const left = +(r.signed - r.done - r.booked).toFixed(2);
            const pct = (n: number) => (r.signed > 0 ? Math.min(100, (n / r.signed) * 100) : n > 0 ? 100 : 0);
            const at = roles.findIndex((x) => x.id === r.roleId);
            const counts = roleCounts(r.roleId, roles);
            return (
              <div className={`pv-role ${counts ? "" : "is-nocount"}`} key={r.roleId} style={{ ["--c" as any]: roleColor(roles[at], at < 0 ? 0 : at) }}
                title={counts ? undefined : "Doesn't count for the consultant's billing"}>
                <span className="pv-role-nm"><i />{roleNameOf(r.roleId, roles)}</span>
                <div className="pv-track">
                  <div className="pv-fill" style={{ width: `${pct(r.done + r.booked)}%` }} />
                  <div className="pv-fill is-done" style={{ width: `${pct(r.done)}%` }} />
                </div>
                <span className="pv-figs">
                  <b>{+r.done.toFixed(2)}</b>/{r.signed}{unitOf(p)}
                  <i className={left < 0 ? "is-over" : ""}>
                    {left < 0 ? `${Math.abs(left).toFixed(2)}${unitOf(p)} over` : `${left.toFixed(2)}${unitOf(p)} left`}
                  </i>
                </span>
              </div>
            );
          });
        })()}
      </div>
    ) },
    { key: "progress", label: "Delivered", group: "Delivery", w: "minmax(96px, .8fr)", fields: ["progress"], sortKey: "progress", cell: (p) => {
      const pc = Math.round(progressOf(p));
      return <div className="pv-cell pv-cell-prog"><span className="pv-ring" style={{ ["--p" as any]: Math.min(100, pc) }}><i /></span><b>{pc}%</b></div>;
    } },
    { key: "signed", label: "Sold", group: "Delivery", w: "minmax(64px, .55fr)", fields: ["signed"], sortKey: "signed", cell: (p) => <div className="pv-cell pv-cell-num">{num2(totalSigned(p))}<em>{unitOf(p)}</em></div> },
    { key: "done", label: "Done", group: "Delivery", w: "minmax(64px, .55fr)", fields: ["done"], sortKey: "done", cell: (p) => <div className="pv-cell pv-cell-num">{num2(totalUsed(p))}<em>{unitOf(p)}</em></div> },
    { key: "booked", label: "Booked", group: "Delivery", w: "minmax(64px, .55fr)", fields: ["booked"], sortKey: "booked", cell: (p) => <div className="pv-cell pv-cell-num">{num2(totalBooked(p))}<em>{unitOf(p)}</em></div> },
    { key: "left", label: "Left", group: "Delivery", w: "minmax(72px, .6fr)", fields: ["left"], sortKey: "left", cell: (p) => {
      const l = num2(leftOf(p));
      return <div className={`pv-cell pv-cell-num ${l < 0 ? "is-over" : ""}`}>{l < 0 ? `${-l}` : l}<em>{unitOf(p)}{l < 0 ? " over" : ""}</em></div>;
    } },
    { key: "value", label: "Value", group: "Value", w: "minmax(92px, .75fr)", fields: ["value"], sortKey: "value", cell: (p) => <div className="pv-cell pv-cell-value">{Math.round(projectValue(p)).toLocaleString()}<em>€</em></div> },
    { key: "status", label: "Status", group: "Project", w: "128px", fields: ["status"], sortKey: "status", cell: (p) => (
      <div className="pv-cell pv-cell-act"><StatusPicker status={p.status} endDate={p.endDate} onChange={(s, end) => onSetStatus(p, s, end)} /></div>
    ) },
  ];
  const colDefs = cols.map((k) => PCOLS.find((c) => c.key === k)).filter(Boolean) as typeof PCOLS;
  const gridCols = `minmax(210px, 1.5fr) ${colDefs.map((c) => c.w).join(" ")}`;
  const headDrag = (k: string) => ({
    draggable: true,
    onDragStart: (e: RDragEvent) => { setDragCol(k); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", k); } catch { /* */ } },
    onDragEnd: () => { setDragCol(null); setDragOver(null); },
    onDragOver: (e: RDragEvent) => {
      if (!dragCol) return;
      e.preventDefault(); e.dataTransfer.dropEffect = "move";
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      if (dragOver?.key !== k || dragOver.after !== after) setDragOver({ key: k, after });
    },
    onDrop: (e: RDragEvent) => { e.preventDefault(); if (dragOver) dropCol(k, dragOver.after); setDragCol(null); setDragOver(null); },
  });

  const tools = (
    <div className="cx-tools">
      <label className="cx-search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a client, service or VAT…" />
        {q && <button onClick={() => setQ("")} aria-label="Clear"><svg className="x-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg></button>}
      </label>
      <FilterBar fields={projFields} view={pview} onView={setPView} total={projects.length} shown={shown.length} noun={["project", "projects"]}
        saved={savedViews} onSaved={setSavedViews} openSignal={filtersOpenTick} />
      {view === "canvas" && <span className="pjc-slot" ref={setPickSlot} />}
    </div>
  );

  return (
    <>
      <div className={`cx-kpis pj-kpis ${slots.length >= 5 ? "is-many" : ""}`} style={{ ["--n" as any]: slots.length }}>
        {slots.map((sl, i) => {
          const at = (shownAlt[i] ?? 0) % sl.length;
          const k = kpiOf(sl[at]);
          if (!k) return null;
          const r = k.calc(shown);
          const two = sl.length > 1;
          const flip = () => { if (two) setShownAlt((x) => ({ ...x, [i]: at + 1 })); };
          return (
            <div className={`cx-kpi pj-kpi ${two ? "is-alt" : ""} ${shownAlt[i] != null ? "is-flipped" : ""}`} key={`slot-${i}-${sl.join("|")}`} style={{ ["--i" as any]: i }} onPointerMove={kSpot}
              role={two ? "button" : undefined} tabIndex={two ? 0 : undefined} title={two ? `Click to show ${kpiOf(sl[(at + 1) % sl.length])?.label}` : undefined}
              onClick={flip} onKeyDown={(e) => { if (e.key === "Enter") flip(); }}>
              <span className="cx-kpi-top">
                <span className="cx-kpi-ico" key={`ico-${k.key}`}>{kIco(PKPI_ICON[k.key])}</span><span className="cx-kpi-k" key={`k-${k.key}`}>{k.label}</span>
                {two && <span className="cx-kpi-dots" aria-hidden="true">{sl.map((_, n) => <i key={n} className={n === at ? "is-on" : ""} />)}</span>}
                <button className="cx-kpi-swap" aria-label="Change this figure" title="Change this figure"
                  onClick={(e) => { e.stopPropagation(); const bx = (e.currentTarget.closest(".cx-kpi") as HTMLElement).getBoundingClientRect(); setSlotEdit({ i, top: bx.bottom + 8, left: Math.max(8, Math.min(bx.left, window.innerWidth - 328)) }); }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m17 1 4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" /></svg>
                </button>
              </span>
              <b className="cx-kpi-v" key={`v-${k.key}`}>{r.v}{r.unit && <em>{r.unit}</em>}</b>
              {r.sub && <span className="cx-kpi-sub" key={`s-${k.key}`}>{r.sub}</span>}
              {r.bar != null && <span className="cx-kpi-bar" key={`b-${k.key}`}><i style={{ width: `${Math.max(0, Math.min(100, r.bar))}%` }} /></span>}
              {two && shownAlt[i] != null && <span className="cx-kpi-sweep" key={`sw-${shownAlt[i]}`} aria-hidden="true" />}
            </div>
          );
        })}
        <div className="cx-kpi-edit">
          <button className={kpiEdit ? "is-on" : ""} onClick={() => setKpiEdit((v) => !v)} title="Choose the figures" aria-label="Choose the figures">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" /></svg>
          </button>
          {kpiEdit && (
            <>
              <div className="cx-kpi-scrim" onMouseDown={() => setKpiEdit(false)} />
              <div className="cx-kpi-pop" role="dialog" aria-label="Choose the figures">
                <b>Figures on top</b>
                <small>Up to 6 cards — remembered for you. Use ⇄ on a card to swap it or give it a second figure.</small>
                <div className="cx-kpi-opts">
                  {PKPIS.map((k) => {
                    const on = inSlots(k.key);
                    return (
                      <button key={k.key} className={on ? "is-on" : ""} onClick={() => toggleKpi(k.key)} disabled={!on && slots.length >= 6}>
                        <i>{on && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}</i>
                        <span className="cx-kpi-o-ico">{kIco(PKPI_ICON[k.key])}</span>{k.label}
                      </button>
                    );
                  })}
                </div>
                <button type="button" className="pj-kpi-reset" onClick={() => { saveSlots(PKPI_DEFAULT); setShownAlt({}); }}>Back to the default figures</button>
              </div>
            </>
          )}
        </div>
      </div>

      {slotEdit && slots[slotEdit.i] && (
        <>
          <div className="cx-kpi-scrim" onMouseDown={() => setSlotEdit(null)} />
          <div className="cx-slot-pop" style={{ top: slotEdit.top, left: slotEdit.left }} role="dialog" aria-label="Change this figure">
            <b>Card {slotEdit.i + 1}</b>
            <small>Pick what it shows. Add a second figure and click the card to switch.</small>
            <label><span>Shows</span>
              <Select value={slots[slotEdit.i][0]} onChange={(v) => v && setSlot(slotEdit.i, v, slots[slotEdit.i][1] ?? "")} options={kpiOpts} />
            </label>
            <label><span>Switches with</span>
              <Select value={slots[slotEdit.i][1] ?? ""} onChange={(v) => setSlot(slotEdit.i, slots[slotEdit.i][0], v)}
                options={[{ value: "", label: "— Nothing, one figure" }, ...kpiOpts.filter((o) => o.value !== slots[slotEdit.i][0])]} />
            </label>
            <div className="cx-slot-act">
              {slots.length > 1 && <button className="is-del" onClick={() => { saveSlots(slots.filter((_, j) => j !== slotEdit.i)); setShownAlt({}); setSlotEdit(null); }}>Remove card</button>}
              <button className="is-ok" onClick={() => setSlotEdit(null)}>Done</button>
            </div>
          </div>
        </>
      )}

      <section className="cx-sheet pj-sheet">
      {toolsSlot ? createPortal(tools, toolsSlot) : tools}
      <FilterChips fields={projFields} view={pview} onView={setPView} onEdit={() => setFiltersOpenTick((x) => x + 1)} shown={shown.length} total={projects.length} noun={["project", "projects"]} />

      {shown.length === 0 ? (
        <p className="cl-hint">No projects match those filters.</p>
      ) : view === "canvas" ? (
        <ProjectCanvas projects={shown} activity={activity} blueprints={blueprints} projectTypes={projectTypes}
          clientName={clientName} typeName={typeName} personName={personName} progressOf={progressOf} onOpen={(p) => setOpenId(p.id)} pickSlot={pickSlot} />
      ) : (
        <div className="pv-scroll" onScroll={(e) => { const el = e.currentTarget; el.classList.toggle("is-wide", el.scrollLeft > 2); }}>
        <div className={`pv-list ${dragCol ? "is-dragging" : ""}`} style={{ ["--pv-cols" as any]: gridCols } as CSSProperties}>
          <div className="pv-hrow">
            <span className="pv-h-proj"><ColumnHead label="Project" view={pview} onView={setPView} rows={projects} fields={[fieldOf("client"), fieldOf("service"), fieldOf("team")]} sortKey="client" /></span>
            {colDefs.map((c) => (
              <span key={c.key} {...headDrag(c.key)}
                className={`ch-cell pv-h ${c.align === "left" ? "is-left" : ""} ${dragCol === c.key ? "is-dragging" : ""} ${dragOver?.key === c.key && dragCol !== c.key ? (dragOver.after ? "is-over-r" : "is-over-l") : ""}`}
                title="Click to sort or filter · drag to move">
                <i className="pv-h-grip" aria-hidden="true"><svg viewBox="0 0 8 14"><circle cx="2" cy="2" r="1.2" /><circle cx="6" cy="2" r="1.2" /><circle cx="2" cy="7" r="1.2" /><circle cx="6" cy="7" r="1.2" /><circle cx="2" cy="12" r="1.2" /><circle cx="6" cy="12" r="1.2" /></svg></i>
                <ColumnHead label={c.label} name={c.name} view={pview} onView={setPView} rows={projects} fields={c.fields.map(fieldOf)} sortKey={c.sortKey} />
              </span>
            ))}
          </div>

          {shown.map((p) => {
            const st = projectStatusOf(p.status);
            return (
              <div className={`pv-row is-clickable ${st === "closed" ? "is-closed" : st === "on_hold" ? "is-hold" : ""}`} key={p.id} role="button" tabIndex={0}
                style={{ ["--i" as any]: Math.min(shown.indexOf(p), 14) } as CSSProperties}
                onClick={(e) => { if ((e.target as HTMLElement).closest("button, a, input")) return; setOpenId(p.id); }}
                onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) setOpenId(p.id); }}>
                <div className="pv-cell pv-cell-id">
                  <ClientLogo className="cx-av pj-logo" name={clientName(p.clientId)} clientId={p.clientId} />
                  <span className="pj-id">
                    <span className="pv-client">{clientName(p.clientId)}</span>
                    <span className="pv-type">
                      {typeName(p.projectTypeId)}
                      {st === "on_hold" && (() => { const h = (p.holdPeriods ?? []).find((x) => !x.to); return h ? <em className="pv-hold-since">· on hold since {fmtShort(h.from)}</em> : null; })()}
                    </span>
                  </span>
                </div>
                {colDefs.map((c) => <div className={`pv-c ${c.align === "left" ? "is-left" : ""} pv-c-${c.key}`} key={c.key}>{c.cell(p)}</div>)}
              </div>
            );
          })}
        </div>
        </div>
      )}
      </section>

      {colEdit && (
        <div className="dw-backdrop" onMouseDown={() => setColEdit(false)}>
          <div className="dw dw-narrow cx-coled pj-coled" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Columns">
            <div className="dw-head">
              <div>
                <span className="dw-eyebrow">Configure</span>
                <h2 className="dw-title">Project list columns</h2>
              </div>
              <button className="dw-x" onClick={() => setColEdit(false)}>×</button>
            </div>
            <div className="dw-body">
              <div className="dw-sec">
                <p className="dw-sec-title">Columns in the list</p>
                <p className="dw-empty-hint" style={{ marginTop: 0 }}>Project is always first. Drag to reorder — here or on the column headers — and × to hide. Saved for you.</p>
                <div className="cf-cols">
                  <div className="cf-col cf-col-fixed"><span className="cf-col-grip">⋮⋮</span>Project<span className="cf-col-tag">fixed</span></div>
                  {colDefs.map((c) => (
                    <div key={c.key} className={`cf-col ${dragCol === c.key ? "is-dragging" : ""} ${dragOver?.key === c.key ? "is-over" : ""}`} draggable
                      onDragStart={(e) => { setDragCol(c.key); e.dataTransfer.effectAllowed = "move"; }}
                      onDragEnd={() => { setDragCol(null); setDragOver(null); }}
                      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; const r = e.currentTarget.getBoundingClientRect(); const after = e.clientY > r.top + r.height / 2; if (dragOver?.key !== c.key || dragOver.after !== after) setDragOver({ key: c.key, after }); }}
                      onDrop={(e) => { e.preventDefault(); if (dragOver) dropCol(c.key, dragOver.after); setDragCol(null); setDragOver(null); }}>
                      <span className="cf-col-grip">⋮⋮</span>
                      {c.name ?? c.label}<em className="cx-coled-g">{c.group}</em>
                      <button className="cf-col-x" onClick={() => saveCols(cols.filter((x) => x !== c.key))} aria-label={`Hide ${c.name ?? c.label}`}>×</button>
                    </div>
                  ))}
                </div>
                <div className="cf-col-add">
                  <Select value="" onChange={(v) => v && saveCols([...cols, v])} placeholder="+ Add column"
                    options={PCOLS.filter((c) => !cols.includes(c.key)).map((c) => ({ value: c.key, label: c.name ?? c.label, hint: c.group }))} />
                </div>
              </div>
              <div className="dw-sec">
                <button className="cx-col-reset" onClick={() => saveCols(PCOL_DEFAULT)}>Reset to default columns</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {(() => {
        const p = openId ? projects.find((x) => x.id === openId) : null;
        if (!p) return null;
        const c = clients.find((x) => x.id === p.clientId);
        return (
          <ProjectDrawer project={p} client={c} serviceName={typeName(p.projectTypeId)} unit={unitOf(p)}
            blueprintName={(() => { const pt = projectTypes.find((t) => t.id === p.projectTypeId); return pt?.blueprintId ? blueprints.find((b) => b.id === pt.blueprintId)?.name : undefined; })()}
            roleRows={roleRowsOf(p)} roles={roles} activity={activity} personName={personName}
            onClose={() => setOpenId(null)}
            onEdit={c ? () => { setOpenId(null); onOpenProject(c, p); } : undefined}
            onSetStatus={(s, end) => onSetStatus(p, s, end)}
            onSetHolds={onSetHolds ? (h) => onSetHolds(p, h) : undefined} />
        );
      })()}
    </>
  );
}
/* ===================================================================== */
/*  Status: open / on hold / closed, picked from the list or the popup   */
/* ===================================================================== */
const ST_ORDER: ProjectStatus[] = ["open", "on_hold", "closed"];
const ST_HINT: Record<ProjectStatus, string> = {
  open: "Work goes on. Counts in the backlog.",
  on_hold: "Paused. Kept apart from the active backlog.",
  closed: "Finished. Leaves the backlog.",
};
const ST_ICON: Record<ProjectStatus, ReactNode> = {
  open: <path d="M8 5.5v13l10.5-6.5z" />,
  on_hold: <path d="M9 5.5v13M15 5.5v13" />,
  closed: <path d="M5 12.5l4.5 4.5L19 7.5" />,
};
const fmtShortY = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" });
const fmtShort = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};
const POP_W = 272;

export function StatusPicker({ status, endDate, onChange, tone = "light" }: {
  status?: string; endDate?: string; tone?: "light" | "dark";
  onChange: (s: ProjectStatus, end: string | null) => Promise<boolean> | boolean | void;
}) {
  const cur = projectStatusOf(status);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"pick" | "close">("pick");
  const [end, setEnd] = useState("");
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number }>({ left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const place = () => {
    const r = btnRef.current?.getBoundingClientRect(); if (!r) return;
    const below = window.innerHeight - r.bottom;
    const up = below < 330 && r.top > below;
    const left = Math.max(8, Math.min(tone === "dark" ? r.left : r.right - POP_W, window.innerWidth - POP_W - 8));
    setPos(up ? { bottom: window.innerHeight - r.top + 6, left } : { top: r.bottom + 6, left });
  };
  const show = () => { place(); setStep("pick"); setOpen(true); };
  const hide = () => { setOpen(false); setStep("pick"); btnRef.current?.focus(); };

  useEffect(() => {
    if (!open) return;
    // the date picker opens above this menu: its clicks and Esc are its own
    const inDate = (t: EventTarget | null) => t instanceof Element && !!t.closest(".dp-pop, .dp-layer");
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || btnRef.current?.contains(t) || inDate(e.target)) return;
      setOpen(false); setStep("pick");
    };
    const key = (e: KeyboardEvent) => {
      if (document.querySelector(".dp-pop")) return;
      if (e.key === "Escape") {
        e.stopPropagation(); e.preventDefault();
        if (step === "close") setStep("pick"); else hide();
        return;
      }
      if (step === "pick" && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        const opts = Array.from(popRef.current?.querySelectorAll<HTMLButtonElement>(".pjst-opt") ?? []);
        if (!opts.length) return;
        e.preventDefault();
        const i = opts.indexOf(document.activeElement as HTMLButtonElement);
        opts[(i + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length].focus();
      }
    };
    const away = (e: Event) => { if (popRef.current?.contains(e.target as Node) || document.querySelector(".dp-pop")) return; setOpen(false); setStep("pick"); };
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, step]);
  // focus the current choice when the menu opens
  useEffect(() => {
    if (open && step === "pick") popRef.current?.querySelector<HTMLButtonElement>(".pjst-opt.is-on")?.focus();
  }, [open, step]);

  const apply = async (s: ProjectStatus, d: string | null) => {
    setOpen(false); setStep("pick");
    setBusy(true);
    try { await onChange(s, d); } finally { setBusy(false); }
  };
  const choose = (s: ProjectStatus) => {
    if (s === "closed") { setEnd(endDate || todayIso()); setStep("close"); return; }
    if (s === cur) { hide(); return; }
    void apply(s, null);
  };

  return (
    <>
      <button ref={btnRef} type="button" className={`pjst pjst-${tone} is-${cur} ${open ? "is-menu" : ""} ${busy ? "is-busy" : ""}`}
        aria-haspopup="menu" aria-expanded={open}
        title={cur === "closed" && endDate ? `Closed on ${fmtShort(endDate)} · change status` : "Change status"}
        onClick={(e) => { e.stopPropagation(); if (open) hide(); else show(); }}>
        <i className="pjst-dot" />
        <span>{PROJECT_STATUS_LABEL[cur]}</span>
        <svg className="pjst-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M7 10l5 5 5-5" /></svg>
      </button>
      {open && createPortal(
        <div ref={popRef} className={`pjst-pop ${pos.bottom !== undefined ? "is-up" : ""}`} role="menu" aria-label="Project status"
          style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: POP_W }}
          onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
          {step === "pick" ? (
            <>
              <span className="pjst-k">Project status</span>
              {ST_ORDER.map((s) => (
                <button key={s} type="button" role="menuitemradio" aria-checked={s === cur}
                  className={`pjst-opt is-${s} ${s === cur ? "is-on" : ""}`} onClick={() => choose(s)}>
                  <span className="pjst-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{ST_ICON[s]}</svg></span>
                  <span className="pjst-t">
                    <b>{PROJECT_STATUS_LABEL[s]}</b>
                    <small>{s === "closed" && cur === "closed" && endDate ? `Ended ${fmtShort(endDate)} · change the date` : ST_HINT[s]}</small>
                  </span>
                  {s === cur && <svg className="pjst-tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
                </button>
              ))}
            </>
          ) : (
            <div className="pjst-close">
              <span className="pjst-k">{cur === "closed" ? "Change the end date" : "Close the project"}</span>
              <label className="pjst-lbl">End date</label>
              <DatePicker value={end} onChange={setEnd} />
              <p className="pjst-note">{cur === "closed" ? "The project stays closed." : "It leaves the backlog. Days not delivered stay unbilled. You can reopen it any time."}</p>
              <div className="pjst-acts">
                <button type="button" className="pjst-btn" onClick={() => setStep("pick")}>Back</button>
                <button type="button" className="pjst-btn is-go" disabled={!end} onClick={() => void apply("closed", end)}>
                  {cur === "closed" ? "Save date" : "Close project"}
                </button>
              </div>
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

/** The project's pauses: when it went on hold and when it came back. Recorded when the status changes,
 *  editable here. Time on hold doesn't count in the project's duration (Management › Backlog). */
function HoldPanel({ project: p, status, onSave }: {
  project: Project; status: ProjectStatus; onSave?: (h: HoldPeriod[]) => Promise<boolean> | void;
}) {
  const holds = p.holdPeriods ?? [];
  const today = todayIso();
  const [busy, setBusy] = useState(false);
  if (!holds.length && status !== "on_hold") return null;
  const save = async (next: HoldPeriod[]) => {
    if (!onSave) return;
    setBusy(true);
    try { await onSave(next.map((h) => ({ from: h.from, to: h.to && h.to < h.from ? h.from : h.to }))); } finally { setBusy(false); }
  };
  const put = (i: number, h: HoldPeriod) => save(holds.map((x, k) => (k === i ? h : x)));
  const openOne = holds.find((h) => !h.to) ?? null;
  const total = holds.reduce((n, h) => n + Math.max(0, daysBetweenIso(h.from, h.to ?? today)), 0);
  const end = status === "closed" && p.endDate ? p.endDate : today;
  const running = p.kickoffDate && p.kickoffDate <= end ? daysBetweenIso(p.kickoffDate, end) : null;
  const held = p.kickoffDate ? holdDaysIn(holds, p.kickoffDate, end) : 0;
  const editable = !!onSave;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return (
    <div className={`pjd-hold ${status === "on_hold" ? "is-now" : ""} ${busy ? "is-busy" : ""}`}>
      <div className="pjd-hold-top">
        <span className="pjd-hold-ico"><Ico d={<path d="M9 5.5v13M15 5.5v13" />} /></span>
        <div className="pjd-hold-t">
          <b>
            {status === "on_hold"
              ? openOne ? `On hold since ${fmtShort(openOne.from)} · ${plural(Math.max(0, daysBetweenIso(openOne.from, today)), "day")}` : "On hold — since when?"
              : `Paused ${holds.length === 1 ? "once" : `${holds.length} times`} · ${plural(total, "day")} on hold`}
          </b>
          <small>
            {running != null
              ? <>{plural(running, "day")} since kickoff · <em>{plural(held, "day")} on hold</em> · <strong>{plural(Math.max(0, running - held), "day")} of work</strong>. Time on hold doesn't count in the average project length.</>
              : "Time on hold doesn't count in the average project length."}
          </small>
        </div>
      </div>
      {(holds.length > 0 || (status === "on_hold" && editable)) && (
        <div className="pjd-hold-list">
          {holds.map((h, i) => {
            const live = !h.to && status === "on_hold";
            return (
              <div key={`${i}-${h.from}`} className={`pjd-hold-row ${live ? "is-live" : ""}`}>
                <span className="pjd-hold-k">On hold</span>
                {editable ? <DatePicker value={h.from} maxDate={h.to ?? today} onChange={(v) => put(i, { ...h, from: v })} /> : <b>{fmtShort(h.from)}</b>}
                <span className="pjd-hold-k">Back</span>
                {live ? <span className="pjd-hold-still"><i />Still on hold</span>
                  : editable ? <DatePicker value={h.to ?? ""} placeholder="Pick the day" onChange={(v) => put(i, { ...h, to: v })} />
                  : <b>{h.to ? fmtShort(h.to) : "—"}</b>}
                <span className="pjd-hold-n">{Math.max(0, daysBetweenIso(h.from, h.to ?? today))}<i>d</i></span>
                {editable && <button type="button" className="pjd-hold-x" title="Remove this pause" aria-label="Remove this pause" onClick={() => save(holds.filter((_, k) => k !== i))}><Ico d={<path d="M6 6l12 12M18 6L6 18" />} /></button>}
              </div>
            );
          })}
          {editable && status === "on_hold" && !openOne && (
            <div className="pjd-hold-row is-live">
              <span className="pjd-hold-k">On hold</span>
              <DatePicker value="" placeholder="Since when?" maxDate={today} onChange={(v) => save([...holds, { from: v, to: null }])} />
              <span className="pjd-hold-k">Back</span>
              <span className="pjd-hold-still"><i />Still on hold</span>
              <span className="pjd-hold-n" />
              <span />
            </div>
          )}
          {editable && (
            <button type="button" className="pjd-hold-add" onClick={() => {
              const d = new Date(); d.setDate(d.getDate() - 7);
              const from = d.toISOString().slice(0, 10);
              save([...holds, { from, to: today }]);
            }}><Ico d={<path d="M12 5v14M5 12h14" />} />Add an earlier pause</button>
          )}
        </div>
      )}
    </div>
  );
}

/* ===================================================================== */
/*  Activity: the time logged on every project (phases, people, dates)   */
/* ===================================================================== */
export interface ProjectEntry {
  id: string; projectId: string; phaseId: string; taskIds: string; date: string;
  status: string; billable: number; userId: string; notes: string; roleId: string; line: string;
  startMin: number; endMin: number;
}
export interface ProjectBill { id: string; projectId: string; period: string; net: number; amount: number; days: number; createdAt: string }
/** An invoice as Management › Billing tracks it (invoices table): sent → paid. */
export interface ProjectInvoice { id: string; projectId: string; period: string; net: number; amount: number; days: number; sentDate: string; dueDate: string; paidDate: string; status: string }
export interface ProjectActivity {
  ready: boolean;
  byProject: Map<string, ProjectEntry[]>;
  bills: Map<string, ProjectBill[]>;
  invoices: Map<string, ProjectInvoice[]>;
}
const todayIso = () => new Date().toISOString().slice(0, 10);
/** An entry that already happened (confirmed, or a planned one in the past) — it says where the work is. */
const isDone = (e: ProjectEntry) => e.status === "confirmed";
const happened = (e: ProjectEntry) => e.status !== "cancelled" && (isDone(e) || e.date <= todayIso());

/** Every calendar entry on a project (read once, paged) and the bills drawn from them. */
function useProjectActivity(projects: Project[]): ProjectActivity {
  const [state, setState] = useState<ProjectActivity>({ ready: false, byProject: new Map(), bills: new Map(), invoices: new Map() });
  const key = projects.length;
  useEffect(() => {
    if (!projects.length) return;
    let alive = true;
    (async () => {
      const rows: any[] = [];
      for (let from = 0; from < 50000; from += 1000) {
        const { data, error } = await supabase.from("calendar_entries")
          .select("id, project_id, phase_id, task_ids, entry_date, date_key, status, billable, user_id, notes, role_id, billing_line, start_min, end_min")
          .not("project_id", "is", null).order("entry_date", { ascending: false }).range(from, from + 999);
        if (error || !data) break;
        rows.push(...data);
        if (data.length < 1000) break;
      }
      const byProject = new Map<string, ProjectEntry[]>();
      rows.forEach((r) => {
        if (!r.project_id || r.status === "cancelled") return;
        const e: ProjectEntry = {
          id: r.id, projectId: r.project_id, phaseId: r.phase_id ?? "", taskIds: r.task_ids ?? "",
          date: String(r.entry_date ?? "").slice(0, 10), status: r.status || "planned", billable: Number(r.billable) || 0,
          userId: r.user_id ?? "", notes: r.notes ?? "", roleId: r.role_id ?? "", line: r.billing_line ?? "consultor",
          startMin: Number(r.start_min) || 0, endMin: Number(r.end_min) || 0,
        };
        (byProject.get(e.projectId) ?? byProject.set(e.projectId, []).get(e.projectId)!).push(e);
      });
      byProject.forEach((l) => l.sort((a, b) => b.date.localeCompare(a.date) || b.startMin - a.startMin));
      const bills = new Map<string, ProjectBill[]>();
      const { data: snaps } = await supabase.from("invoice_snapshots").select("id, project_id, period, net, amount, days, created_at");
      ((snaps ?? []) as any[]).forEach((r) => {
        if (!r.project_id) return;
        const b: ProjectBill = { id: r.id, projectId: r.project_id, period: r.period ?? "", net: Number(r.net) || 0, amount: Number(r.amount) || 0, days: Number(r.days) || 0, createdAt: r.created_at ?? "" };
        (bills.get(b.projectId) ?? bills.set(b.projectId, []).get(b.projectId)!).push(b);
      });
      bills.forEach((l) => l.sort((a, b) => b.period.localeCompare(a.period)));
      // the invoice phase each bill is in (Management › Billing: sent / paid), read-only
      const invoices = new Map<string, ProjectInvoice[]>();
      const { data: inv } = await supabase.from("invoices").select("*");
      ((inv ?? []) as any[]).forEach((r) => {
        if (!r.project_id) return;
        const i: ProjectInvoice = {
          id: r.id, projectId: r.project_id, period: r.period ?? "", net: Number(r.net) || 0, amount: Number(r.amount) || 0, days: Number(r.days) || 0,
          sentDate: r.sent_date ?? "", dueDate: r.due_date ?? "", paidDate: r.paid_date ?? "", status: r.status ?? "sent",
        };
        (invoices.get(i.projectId) ?? invoices.set(i.projectId, []).get(i.projectId)!).push(i);
      });
      invoices.forEach((l) => l.sort((a, b) => b.period.localeCompare(a.period)));
      if (alive) setState({ ready: true, byProject, bills, invoices });
    })().catch(() => { if (alive) setState((s) => ({ ...s, ready: true })); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

/** Where a project stands on its phases: done / booked per phase, the phase it's in, last activity. */
function phaseState(p: Project, entries: ProjectEntry[]) {
  const phases = (p.phases ?? []).map((ph) => ({ id: ph.id, name: ph.name, planned: Number(ph.days) || 0, done: 0, booked: 0, last: "" }));
  let unphased = 0;
  entries.forEach((e) => {
    const ph = phases.find((x) => x.id === e.phaseId);
    if (!ph) { if (isDone(e)) unphased += e.billable; return; }
    if (isDone(e)) ph.done += e.billable; else ph.booked += e.billable;
    if (happened(e) && e.date > ph.last) ph.last = e.date;
  });
  const lastEntry = entries.find(happened) ?? null;
  const lastPhased = entries.find((e) => happened(e) && phases.some((x) => x.id === e.phaseId)) ?? null;
  let current = lastPhased ? phases.findIndex((x) => x.id === lastPhased.phaseId) : -1;
  if (current < 0) current = phases.findIndex((x) => x.done < x.planned);
  if (current < 0 && phases.length) current = phases.length - 1;
  const started = entries.some(happened);
  return { phases, current, lastDate: lastEntry?.date ?? "", started, unphased };
}
const daysAgo = (iso: string) => (iso ? Math.round((Date.parse(todayIso()) - Date.parse(iso)) / 86400000) : null);
const agoText = (iso: string) => {
  const d = daysAgo(iso);
  if (d == null) return "No activity yet";
  if (d <= 0) return d < 0 ? `Booked ${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : "Today";
  if (d === 1) return "Yesterday";
  if (d < 14) return `${d} days ago`;
  if (d < 60) return `${Math.round(d / 7)} weeks ago`;
  return `${Math.round(d / 30)} months ago`;
};
const STALE_DAYS = 14;
const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
const fmtDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");
const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ""));
/** Weekly activity (last 8 weeks) for a spark line. */
function weeklySpark(entries: ProjectEntry[]): number[] {
  const out = new Array(8).fill(0);
  const t = Date.parse(todayIso());
  entries.forEach((e) => {
    if (!happened(e)) return;
    const w = Math.floor((t - Date.parse(e.date)) / (7 * 86400000));
    if (w >= 0 && w < 8) out[7 - w] += e.billable;
  });
  return out;
}

/* ===================================================================== */
/*  Loading scene                                                         */
/* ===================================================================== */
/** The page's loading scene: a building-blocks mark that assembles itself, over shimmering skeleton cards. */
export function ProjectsLoader() {
  return (
    <div className="pjl" role="status" aria-live="polite">
      <div className="pjl-mark" aria-hidden="true">
        <svg viewBox="0 0 120 120">
          <g className="pjl-cube">
            <path className="pjl-top" d="M60 18 96 38 60 58 24 38z" />
            <path className="pjl-left" d="M24 38 60 58v42L24 80z" />
            <path className="pjl-right" d="M96 38 60 58v42l36-20z" />
          </g>
          <path className="pjl-path" d="M33 72l11-9 9 6 12-14" />
          <g className="pjl-bars"><rect x="70" y="72" width="5" height="12" rx="1.5" /><rect x="78" y="66" width="5" height="18" rx="1.5" /><rect x="86" y="60" width="5" height="24" rx="1.5" /></g>
        </svg>
        <span className="pjl-ring" />
      </div>
      <div className="pjl-txt"><b>Loading projects</b><span>Reading phases, people and the time logged…</span></div>
      <div className="pjl-skel">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="pjl-row" style={{ ["--i" as any]: i } as CSSProperties}>
            <i className="is-a" /><i className="is-b" /><i className="is-c" /><i className="is-d" />
          </div>
        ))}
      </div>
    </div>
  );
}

/* ===================================================================== */
/*  Canvas: where every project stands on its blueprint                  */
/* ===================================================================== */
function ProjectCanvas({ projects, activity, blueprints, projectTypes, clientName, typeName, personName, progressOf, onOpen, pickSlot }: {
  projects: Project[]; activity: ProjectActivity; blueprints: Blueprint[]; projectTypes: ProjectType[];
  clientName: (id: string) => string; typeName: (id: string) => string; personName: (id: string, fb?: string) => string;
  progressOf: (p: Project) => number; onOpen: (p: Project) => void;
  /** The header spot for the service drop-down (right of Views); above the board when not given. */
  pickSlot?: HTMLElement | null;
}) {
  // One lane per service: its blueprint's phases are the columns (or the phases its projects carry).
  const lanes = useMemo(() => {
    const bySvc = new Map<string, Project[]>();
    projects.forEach((p) => { const k = p.projectTypeId || "-"; (bySvc.get(k) ?? bySvc.set(k, []).get(k)!).push(p); });
    return Array.from(bySvc, ([svc, list]) => {
      const pt = projectTypes.find((t) => t.id === svc);
      const bp = pt?.blueprintId ? blueprints.find((b) => b.id === pt.blueprintId) : undefined;
      const names: string[] = [];
      (bp?.phases ?? []).forEach((ph) => { if (!names.includes(ph.name)) names.push(ph.name); });
      list.forEach((p) => (p.phases ?? []).forEach((ph) => { if (!names.includes(ph.name)) names.push(ph.name); }));
      const cols: { key: string; name: string; items: { p: Project; st: ReturnType<typeof phaseState> }[] }[] =
        names.map((n) => ({ key: n, name: n, items: [] }));
      const none = { key: "__none", name: "No phases yet", items: [] as { p: Project; st: ReturnType<typeof phaseState> }[] };
      const hold = { key: "__hold", name: "On hold", items: [] as { p: Project; st: ReturnType<typeof phaseState> }[] };
      const done = { key: "__done", name: "Finished", items: [] as { p: Project; st: ReturnType<typeof phaseState> }[] };
      list.forEach((p) => {
        const st = phaseState(p, activity.byProject.get(p.id) ?? []);
        if (projectStatusOf(p.status) === "closed") { done.items.push({ p, st }); return; }
        if (projectStatusOf(p.status) === "on_hold") { hold.items.push({ p, st }); return; }
        const cur = st.phases[st.current];
        const col = cur ? cols.find((c) => c.name === cur.name) : undefined;
        (col ?? none).items.push({ p, st });
      });
      const all = [...cols, ...(none.items.length ? [none] : []), ...(hold.items.length ? [hold] : []), done];
      return { svc, name: svc === "-" ? "No service" : typeName(svc), blueprint: bp?.name ?? null, count: list.length, cols: all };
    }).sort((a, b) => b.count - a.count);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, activity, blueprints, projectTypes]);

  // One canvas at a time: pick which service's phases to look at (remembered on this computer)
  const [pickRaw, setPickRaw] = useState<string | null>(() => { try { return localStorage.getItem("pj.canvas.svc"); } catch { return null; } });
  const pick = lanes.find((l) => l.svc === pickRaw)?.svc ?? lanes[0]?.svc ?? null;
  const setPick = (svc: string) => { setPickRaw(svc); try { localStorage.setItem("pj.canvas.svc", svc); } catch { /* private mode */ } };
  const lane = lanes.find((l) => l.svc === pick) ?? null;

  // The drop-down: a pill like Views; its menu floats on the page (never clipped by the header)
  const [menu, setMenu] = useState<{ left: number; top: number; w: number } | null>(null);
  const pickBtn = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const openMenu = () => {
    const r = pickBtn.current?.getBoundingClientRect(); if (!r) return;
    const w = Math.max(320, r.width);
    setMenu({ left: Math.max(12, Math.min(r.left, window.innerWidth - w - 12)), top: r.bottom + 8, w });
  };
  useEffect(() => {
    if (!menu) return;
    const down = (e: MouseEvent) => { const n = e.target as Node; if (!menuRef.current?.contains(n) && !pickBtn.current?.contains(n)) setMenu(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null); };
    const away = () => setMenu(null);
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key); window.addEventListener("resize", away);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); window.removeEventListener("resize", away); };
  }, [menu]);
  const cube = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2.8l8.6 4.6v9.2L12 21.2l-8.6-4.6V7.4z" /><path d="M3.4 7.4L12 12l8.6-4.6M12 12v9.2" /></svg>;
  const picker = lanes.length > 0 && (
    <button type="button" ref={pickBtn} className={`pjc-dd ${menu ? "is-open" : ""}`} aria-haspopup="listbox" aria-expanded={!!menu} onClick={() => (menu ? setMenu(null) : openMenu())}
      title={lane?.blueprint ? `Blueprint · ${lane.blueprint}` : "Which service's phases to see"}>
      <span className="pjc-dd-ico">{cube}</span>
      <b>{lane?.name ?? "Pick a service"}</b>
      {lane && <em>{lane.count}</em>}
      <svg className="pjc-dd-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
    </button>
  );

  // Drag the background to pan sideways
  const panRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; sl: number; st: number } | null>(null);
  const onDown = (e: RMouseEvent) => {
    if ((e.target as HTMLElement).closest(".pjc-card, button, .pjc-col-body")) return;
    const el = panRef.current; if (!el) return;
    drag.current = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop };
    el.classList.add("is-panning");
  };
  useEffect(() => {
    const move = (e: MouseEvent) => {
      const d = drag.current, el = panRef.current; if (!d || !el) return;
      el.scrollLeft = d.sl - (e.clientX - d.x);
    };
    const up = () => { drag.current = null; panRef.current?.classList.remove("is-panning"); };
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
  }, []);

  return (
    <div className="pjc is-one">
      {pickSlot ? (picker ? createPortal(picker, pickSlot) : null) : <div className="pjc-pick">{picker}</div>}
      {menu && createPortal(
        <div className="pjc-dd-menu" ref={menuRef} role="listbox" aria-label="Which service's phases to see" style={{ left: menu.left, top: menu.top, width: menu.w } as CSSProperties}>
          <span className="pjc-dd-menu-h">Phases of</span>
          {lanes.map((l) => (
            <button type="button" role="option" aria-selected={l.svc === pick} key={l.svc} className={`pjc-dd-opt ${l.svc === pick ? "is-on" : ""}`} onClick={() => { setPick(l.svc); setMenu(null); }}>
              <span className="pjc-dd-ico">{cube}</span>
              <span className="pjc-dd-opt-t"><b>{l.name}</b><small>{l.blueprint ? `Blueprint · ${l.blueprint}` : "No blueprint"}</small></span>
              <em>{l.count}</em>
            </button>
          ))}
        </div>, document.body)}
      {!activity.ready && <span className="pjc-wait is-float"><span className="pjc-spin" />Reading the time logged…</span>}
      {!lane && <div className="pjc-none">No projects to show.</div>}
      {lane && (
        <div className="pjc-board" ref={panRef} onMouseDown={onDown} key={lane.svc}>
          <div className="pjc-cols">
            {lane.cols.map((col, ci) => (
              <div key={col.key} className={`pjc-col ${col.key === "__done" ? "is-done" : col.key === "__hold" ? "is-hold" : col.key === "__none" ? "is-none" : ""}`} style={{ ["--ci" as any]: ci } as CSSProperties}>
                <div className="pjc-col-h">
                  {col.key.startsWith("__") ? <span className="pjc-step is-flag">{col.key === "__done" ? "✓" : col.key === "__hold" ? "❚❚" : "–"}</span> : <span className="pjc-step">{ci + 1}</span>}
                  <span className="pjc-col-nm" title={col.name}>{col.name}</span>
                  <span className="pjc-col-n">{col.items.length}</span>
                </div>
                <div className="pjc-col-body">
                  {col.items.length === 0 && <span className="pjc-empty">—</span>}
                  {col.items.map(({ p, st }, k) => {
                    const ph = st.phases[st.current];
                    const phPct = ph && ph.planned > 0 ? Math.min(100, (ph.done / ph.planned) * 100) : 0;
                    const ago = daysAgo(st.lastDate);
                    const live = projectStatusOf(p.status) === "open";
                    const stale = live && st.started && ago != null && ago > STALE_DAYS;
                    const spark = weeklySpark(activity.byProject.get(p.id) ?? []);
                    const max = Math.max(...spark, 0.01);
                    const team = Array.from(new Set((p.team ?? []).map((m) => m.userId).filter(Boolean)));
                    return (
                      <button type="button" key={p.id} className={`pjc-card ${stale ? "is-stale" : ""} ${!st.started && live ? "is-new" : ""}`}
                        style={{ ["--k" as any]: k } as CSSProperties} onClick={() => onOpen(p)}>
                        <span className="pjc-card-top">
                          <ClientLogo className="pjc-logo" name={clientName(p.clientId)} clientId={p.clientId} />
                          <b title={clientName(p.clientId)}>{clientName(p.clientId)}</b>
                          <i className="pjc-pct">{Math.round(progressOf(p))}%</i>
                        </span>
                        {ph && col.key !== "__done" && col.key !== "__hold" && (
                          <span className="pjc-ph">
                            <span className="pjc-ph-bar"><i style={{ width: `${phPct}%` }} /></span>
                            <span className="pjc-ph-t">{num(+ph.done.toFixed(2))}/{num(ph.planned)}d in this phase</span>
                          </span>
                        )}
                        <span className="pjc-spark" aria-hidden="true">
                          {spark.map((v, i) => <i key={i} style={{ height: `${Math.max(8, (v / max) * 100)}%`, opacity: v ? 1 : 0.35 }} />)}
                        </span>
                        <span className="pjc-card-foot">
                          <span className={`pjc-ago ${stale ? "is-stale" : ""}`}>
                            {!st.started && live ? "Not started" : stale ? `Quiet for ${ago} days` : agoText(st.lastDate)}
                          </span>
                          <span className="pjc-avs">
                            {team.slice(0, 3).map((u) => <i key={u} title={personName(u)}><PicOr name={personName(u)}>{initialsOf(personName(u))}</PicOr></i>)}
                            {team.length > 3 && <i className="is-more">+{team.length - 3}</i>}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ===================================================================== */
/*  The project popup                                                     */
/* ===================================================================== */
type RoleRow = { roleId: string; signed: number; done: number; booked: number };
const SEC_ICON: Record<string, ReactNode> = {
  overview: <path d="M4 13h4v7H4zM10 8h4v12h-4zM16 4h4v16h-4z" />,
  phases: <><path d="M4 6h16M4 12h10M4 18h6" /><circle cx="19" cy="12" r="2" /><circle cx="15" cy="18" r="2" /></>,
  team: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 20a5.5 5.5 0 0 1 11 0" /><circle cx="17.5" cy="9" r="2.4" /><path d="M16 14.2a4.8 4.8 0 0 1 4.5 4.8" /></>,
  activity: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  billing: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
  details: <><circle cx="12" cy="12" r="9" /><path d="M12 8v.01M11 12h1v5h1" /></>,
  folders: <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />,
  tasks: <><rect x="3.5" y="3.5" width="17" height="17" rx="4" /><path d="M8 12.5l3 3 5-6" /></>,
  emails: <><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M3.5 7l8.5 6 8.5-6" /></>,
};
/** What each tab of the project's pop-up is about (shown under its title). */
const TAB_HINT: Record<string, string> = {
  overview: "Where the project stands",
  phases: "From the service's blueprint · progress from the time logged",
  team: "Who's on it and what they've done",
  activity: "Time logged on the project, newest first",
  billing: "From the Billing page · updates as invoices are sent and paid",
  tasks: "The client's tasks · the same list as in the client's pop-up",
  details: "Timeline, billing entity, delivery and contacts",
};
/** A figure that counts up when it first shows (and eases to new values). */
function CountUp({ v, fmt }: { v: number; fmt: (n: number) => string }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now(); const a = from.current; const dur = 900;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setShown(v); from.current = v; return; }
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / dur); const e = 1 - Math.pow(1 - k, 3);
      setShown(a + (v - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = v;
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); from.current = v; };
  }, [v]);
  return <>{fmt(shown)}</>;
}

const Ico = ({ d }: { d: ReactNode }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;

/** A timeline that shows its first 10 rows and scrolls inside for the rest (fades at the edges while there's more). */
function ActivityList({ title, total, upcoming, children }: { title: string; total: number; upcoming?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ top: false, bottom: total > 10 });
  const onScroll = () => {
    const el = ref.current; if (!el) return;
    setEdge({ top: el.scrollTop > 4, bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 4 });
  };
  useEffect(onScroll, [total]);
  return (
    <div className={`pjd-al ${total > 10 ? "is-scroll" : ""} ${edge.top ? "has-top" : ""} ${edge.bottom ? "has-bottom" : ""}`}>
      <div className="pjd-tl-k">{title}<em>{total}</em></div>
      <ul ref={ref} className={`pjd-tl ${upcoming ? "is-next" : ""}`} onScroll={onScroll}>{children}</ul>
      {total > 10 && edge.bottom && <span className="pjd-al-more">{total - 10} more · scroll</span>}
    </div>
  );
}

function ProjectDrawer({ project: p, client, serviceName, blueprintName, unit, roleRows, roles, activity, personName, onClose, onEdit, onSetStatus, onSetHolds }: {
  project: Project; client?: Client; serviceName: string; blueprintName?: string; unit: string; roleRows: RoleRow[]; roles: ClientRole[];
  activity: ProjectActivity; personName: (id: string, fb?: string) => string;
  onClose: () => void; onEdit?: () => void; onSetStatus: (s: ProjectStatus, end: string | null) => Promise<boolean> | void;
  onSetHolds?: (h: HoldPeriod[]) => Promise<boolean> | void;
}) {
  const navigate = useNavigate();
  const entries = activity.byProject.get(p.id) ?? [];
  const st = phaseState(p, entries);
  const bills = activity.bills.get(p.id) ?? [];
  const status = projectStatusOf(p.status);
  const closed = status === "closed";
  const sold = roleRows.reduce((s, r) => s + r.signed, 0);
  const done = roleRows.reduce((s, r) => s + r.done, 0);
  const booked = roleRows.reduce((s, r) => s + r.booked, 0);
  const left = sold - done - booked;
  const pct = sold > 0 ? Math.min(100, (done / sold) * 100) : 0;
  const value = projectValue(p);
  const doneValue = sold > 0 ? (value * done) / sold : 0;
  const [sec, setSec] = useState("overview");
  /** Open tasks (the Tasks tab reports it, for the menu's count). */
  const [taskCount, setTaskCount] = useState(0);
  // the client's open tasks, for the menu (the tab keeps its own list)
  useEffect(() => {
    if (!client) return;
    let live = true;
    void supabase.from("client_tasks").select("id", { count: "exact", head: true }).eq("client_id", client.id).eq("done", false)
      .then(({ count }) => { if (live && count != null) setTaskCount(count); });
    return () => { live = false; };
  }, [client?.id]);
  const bodyRef = useRef<HTMLDivElement>(null);
  /** The phase row the map just jumped to (a short glow). */
  const [flashPh, setFlashPh] = useState<string | null>(null);
  const jumpPhase = (id: string) => {
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-ph="${id}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    setFlashPh(null);
    window.requestAnimationFrame(() => setFlashPh(id));
    window.setTimeout(() => setFlashPh((x) => (x === id ? null : x)), 1400);
  };
  const SECS = [
    { id: "overview", label: "Overview" },
    { id: "phases", label: "Phases", n: st.phases.length },
    { id: "team", label: "Team", n: new Set([...(p.team ?? []).map((m) => m.userId), ...entries.map((e) => e.userId)].filter(Boolean)).size },
    { id: "activity", label: "Recent activity", n: entries.filter(happened).length },
    { id: "billing", label: "Billing", n: new Set([...bills.map((b) => b.period), ...(activity.invoices.get(p.id) ?? []).map((i) => i.period)]).size },
    ...(client ? [{ id: "tasks", label: "Tasks", n: taskCount || undefined }, { id: "emails", label: "Emails" }, { id: "folders", label: "Folders" }] : []),
    { id: "details", label: "Details & contacts" },
  ];
  // Esc closes; the section in view lights up in the menu
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Tabs: one section at a time; the body starts at the top of each
  const go = (id: string) => {
    if (id === sec) return;
    setSec(id);
    bodyRef.current?.scrollTo({ top: 0 });
  };
  const roleIdx = (id: string) => roles.findIndex((r) => r.id === id);
  // people: team members and anyone who logged time
  const people = useMemo(() => {
    const m = new Map<string, { id: string; done: number; booked: number; last: string; onTeam: boolean }>();
    (p.team ?? []).forEach((t) => { if (t.userId) m.set(t.userId, { id: t.userId, done: 0, booked: 0, last: "", onTeam: true }); });
    entries.forEach((e) => {
      if (!e.userId) return;
      const r = m.get(e.userId) ?? { id: e.userId, done: 0, booked: 0, last: "", onTeam: false };
      if (isDone(e)) r.done += e.billable; else r.booked += e.billable;
      if (happened(e) && e.date > r.last) r.last = e.date;
      m.set(e.userId, r);
    });
    return Array.from(m.values()).sort((a, b) => b.done - a.done);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.id, entries.length]);
  const phaseName = (id: string) => p.phases?.find((x) => x.id === id)?.name ?? "";
  // the latest 10 in view, the rest in the list's own scroll
  const recentAll = entries.filter(happened);
  const upcomingAll = entries.filter((e) => !happened(e)).reverse();
  const invs = activity.invoices.get(p.id) ?? [];
  const invNet = (i: ProjectInvoice) => (i.net > 0 || i.amount === 0 ? i.net : i.amount);
  const today = todayIso();
  // every billed period, whether it only has a bill snapshot or already an invoice (invoice amount wins)
  const periods = Array.from(new Set([...invs.map((i) => i.period), ...bills.map((b) => b.period)])).sort((x, y) => y.localeCompare(x));
  const billedTotal = periods.reduce((s, per) => { const i = invs.find((x) => x.period === per); return s + (i ? invNet(i) : bills.find((x) => x.period === per)?.net ?? 0); }, 0);
  const paidInv = invs.filter((i) => i.status === "paid");
  const awaitInv = invs.filter((i) => i.status !== "paid");
  const overdueInv = awaitInv.filter((i) => i.dueDate && i.dueDate < today);
  const paidTotal = paidInv.reduce((s, i) => s + invNet(i), 0);
  const awaitTotal = awaitInv.reduce((s, i) => s + invNet(i), 0);
  const overdueTotal = overdueInv.reduce((s, i) => s + invNet(i), 0);
  // bills not invoiced yet: billed periods with no invoice row
  const toInvoice = bills.filter((b) => !invs.some((i) => i.period === b.period));
  const toInvoiceTotal = toInvoice.reduce((s, b) => s + b.net, 0);
  const moneyBase = Math.max(value, billedTotal, paidTotal + awaitTotal + toInvoiceTotal, 1);
  const eur = (n: number) => `${Math.round(n).toLocaleString()} €`;
  /** What each day is valued at, per role (the rate sold, after its discount). */
  const rateLines = resolvedLinesOf(p, legacyRoleMap(roles)).filter((l) => l.days > 0 || l.rate > 0);
  const soldDays = rateLines.reduce((t, l) => t + l.days, 0);
  const projDiscount = totalDiscountOf(p);
  const time = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const ago = daysAgo(st.lastDate);
  const stale = status === "open" && st.started && ago != null && ago > STALE_DAYS;

  return createPortal(
    <div className="pjd-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pjd" role="dialog" aria-modal="true" aria-label={`${client?.name ?? "Project"} · ${serviceName}`}>
        <header className="pjd-hero">
          <div className="pjd-hero-l">
            <ClientLogo className="pjd-av" name={client?.name ?? "?"} clientId={client?.id ?? p.clientId} />
            <div className="pjd-hero-t">
              <h2>{client?.name ?? "Project"}</h2>
              <div className="pjd-chips">
                <StatusPicker tone="dark" status={p.status} endDate={p.endDate} onChange={onSetStatus} />
                <span className="pjd-chip is-svc" title={blueprintName ? `Blueprint · ${blueprintName}` : undefined}><Ico d={<><path d="M12 2.8l8.6 4.6v9.2L12 21.2l-8.6-4.6V7.4z" /><path d="M3.4 7.4L12 12l8.6-4.6M12 12v9.2" /></>} />{serviceName || "No service"}</span>
                {st.phases[st.current] && !closed && <span className="pjd-chip">Phase {st.current + 1}/{st.phases.length} · {st.phases[st.current].name}</span>}
                <span className={`pjd-chip ${stale ? "is-warn" : ""}`}>{stale ? `Quiet for ${ago} days` : agoText(st.lastDate)}</span>
                {client && <button type="button" className="pjd-chip is-link" onClick={() => { onClose(); navigate(`/clients?client=${client.id}`); }}>Open client →</button>}
              </div>
            </div>
          </div>
          <div className="pjd-hero-r">
            <div className={`pjd-hk is-del ${pct >= 100 ? "is-full" : ""}`} title={`${num(+done.toFixed(2))} of ${num(sold)}${unit} delivered`}>
              <span className="pjd-hk-ring" aria-hidden="true">
                <svg viewBox="0 0 40 40"><circle className="is-bg" cx="20" cy="20" r="16" /><circle className="is-fg" cx="20" cy="20" r="16" pathLength={100} strokeDasharray={`${Math.max(0.01, pct)} 100`} /></svg>
              </span>
              <span className="pjd-hk-t"><span className="pjd-hk-k">Delivered</span><b className="pjd-hk-v">{Math.round(pct)}<i>%</i></b></span>
            </div>
            <div className="pjd-hk"><span className="pjd-hk-k">Done</span><b className="pjd-hk-v">{num(+done.toFixed(2))}<i>/ {num(sold)}{unit}</i></b></div>
            <div className="pjd-hk"><span className="pjd-hk-k">Value</span><b className="pjd-hk-v">{Math.round(value).toLocaleString()}<i>€</i></b></div>
            <button type="button" className="pjd-x" onClick={onClose} aria-label="Close"><Ico d={<path d="M6 6l12 12M18 6L6 18" />} /></button>
          </div>
        </header>

        <div className="pjd-main">
          <nav className="pjd-nav" aria-label="Sections">
            <span className="pjd-nav-k">Project</span>
            <div className="pjd-nav-card">
            {SECS.map((x) => (
              <button type="button" key={x.id} className={`pjd-nav-i ${sec === x.id ? "is-on" : ""}`} onClick={() => go(x.id)}>
                <span className="pjd-nav-ico"><Ico d={SEC_ICON[x.id]} /></span>
                <span>{x.label}</span>
                {x.n ? <em>{x.n}</em> : null}
              </button>
            ))}
            </div>
            <div className="pjd-nav-foot">
              {onEdit && <button type="button" className="pjd-btn" onClick={onEdit}><Ico d={<path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />} />Edit project</button>}
            </div>
          </nav>

          <div className={`pjd-body is-tabs ${sec === "emails" || sec === "folders" ? "is-fixed" : ""}`} data-tab={sec} ref={bodyRef} key={sec}>
            {TAB_HINT[sec] && (
              <header className="pjd-tabhead">
                <span className="pjd-tabhead-ico"><Ico d={SEC_ICON[sec]} /></span>
                <div className="pjd-tabhead-t"><h2>{SECS.find((x) => x.id === sec)?.label}</h2><small>{TAB_HINT[sec]}</small></div>
              </header>
            )}
            {/* ---- Overview ---- */}
            <section className="pjd-sec" data-sec="overview">
              <HoldPanel project={p} status={status} onSave={onSetHolds} />
              {/* delivery at a glance: the ring, the four figures and the bar */}
              <div className="pjd-ov">
                <div className={`pjd-ov-ring ${pct >= 100 ? "is-full" : ""}`} aria-label={`${Math.round(pct)}% delivered`}>
                  <svg viewBox="0 0 120 120" aria-hidden="true">
                    <circle className="is-bg" cx="60" cy="60" r="50" />
                    <circle className="is-bk" cx="60" cy="60" r="50" pathLength={100} strokeDasharray={`${Math.max(0.01, sold > 0 ? Math.min(100, ((done + booked) / sold) * 100) : 0)} 100`} />
                    <circle className="is-fg" cx="60" cy="60" r="50" pathLength={100} strokeDasharray={`${Math.max(0.01, pct)} 100`} />
                  </svg>
                  <span className="pjd-ov-ring-t"><b>{Math.round(pct)}<i>%</i></b><em>delivered</em></span>
                </div>
                <div className="pjd-ov-r">
                  <div className="pjd-ov-stats">
                    <div className="pjd-ov-s is-sold"><span>Sold</span><b>{num(sold)}<i>{unit}</i></b><em>{Math.round(value).toLocaleString()} €</em></div>
                    <div className="pjd-ov-s is-done"><span><i />Done</span><b>{num(+done.toFixed(2))}<i>{unit}</i></b><em>{Math.round(doneValue).toLocaleString()} € delivered</em></div>
                    <div className="pjd-ov-s is-booked"><span><i />Booked</span><b>{num(+booked.toFixed(2))}<i>{unit}</i></b><em>planned ahead</em></div>
                    <div className={`pjd-ov-s is-left ${left < 0 ? "is-over" : ""}`}><span><i />{left < 0 ? "Over" : "Left"}</span><b>{num(+Math.abs(left).toFixed(2))}<i>{unit}</i></b><em>{left < 0 ? "beyond what was sold" : "still to plan"}</em></div>
                  </div>
                  <div className="pjd-meter" aria-hidden="true">
                    <i className="is-done" style={{ width: `${sold > 0 ? Math.min(100, (done / sold) * 100) : 0}%` }} />
                    <i className="is-booked" style={{ width: `${sold > 0 ? Math.min(100 - Math.min(100, (done / sold) * 100), (booked / sold) * 100) : 0}%` }} />
                  </div>
                </div>
              </div>
            </section>

            {/* ---- Overview: where each role stands ---- */}
            <section className="pjd-sec is-roles" data-sec="overview">
              <header className="pjd-card-h"><span className="pjd-card-ico"><Ico d={SEC_ICON.team} /></span><div><b>Roles</b><em>Done and booked against what was sold</em></div></header>
              <div className="pjd-roles">
                {roleRows.length === 0 && <p className="pjd-empty">No roles sold on this project.</p>}
                {roleRows.map((r) => {
                  const i = roleIdx(r.roleId);
                  const w = (n: number) => (r.signed > 0 ? Math.min(100, (n / r.signed) * 100) : n > 0 ? 100 : 0);
                  return (
                    <div key={r.roleId} className="pjd-role" style={{ ["--c" as any]: roleColor(roles[i], i < 0 ? 0 : i) } as CSSProperties}>
                      <span className="pjd-role-nm"><i />{roleNameOf(r.roleId, roles)}</span>
                      <span className="pjd-track"><i className="is-b" style={{ width: `${w(r.done + r.booked)}%` }} /><i style={{ width: `${w(r.done)}%` }} /></span>
                      <span className="pjd-role-f"><b>{num(+r.done.toFixed(2))}</b> / {num(r.signed)}{unit}{r.booked ? <em> +{num(+r.booked.toFixed(2))} booked</em> : null}</span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* ---- Overview: tiles that open the other tabs ---- */}
            <div className="pjd-tiles" data-sec="overview">
              <button type="button" className="pjd-tile" onClick={() => go("phases")}>
                <span className="pjd-tile-ico"><Ico d={SEC_ICON.phases} /></span><span className="pjd-tile-k">Phase</span>
                <b>{closed ? "Finished" : st.phases[st.current]?.name ?? "No phases"}</b>
                <em>{st.phases.length ? `${Math.min(st.current + 1, st.phases.length)} of ${st.phases.length}` : "Apply the blueprint"}</em>
              </button>
              <button type="button" className="pjd-tile" onClick={() => go("team")}>
                <span className="pjd-tile-ico"><Ico d={SEC_ICON.team} /></span><span className="pjd-tile-k">Team</span>
                <b>{people.length} {people.length === 1 ? "person" : "people"}</b>
                <em>{people[0] ? `Most time: ${personName(people[0].id)}` : "Nobody yet"}</em>
              </button>
              <button type="button" className={`pjd-tile ${stale ? "is-warn" : ""}`} onClick={() => go("activity")}>
                <span className="pjd-tile-ico"><Ico d={SEC_ICON.activity} /></span><span className="pjd-tile-k">Last activity</span>
                <b>{st.lastDate ? fmtDate(st.lastDate) : "None yet"}</b>
                <em>{stale ? `Quiet for ${ago} days` : agoText(st.lastDate)}</em>
              </button>
              {client && (
                <button type="button" className="pjd-tile" onClick={() => go("tasks")}>
                  <span className="pjd-tile-ico"><Ico d={SEC_ICON.tasks} /></span><span className="pjd-tile-k">Tasks</span>
                  <b>{taskCount} open</b><em>The client's to-do</em>
                </button>
              )}
              <button type="button" className="pjd-tile" onClick={() => go("billing")}>
                <span className="pjd-tile-ico"><Ico d={SEC_ICON.billing} /></span><span className="pjd-tile-k">Billing</span>
                <b>{eur(billedTotal)}</b><em>billed of {eur(value)}</em>
              </button>
            </div>

            {/* ---- Phases ---- */}
            <section className="pjd-sec" data-sec="phases">
              <h3 className="pjd-h"><span className="pjd-h-ico"><Ico d={SEC_ICON.phases} /></span>Phases<em>{st.phases.length ? "From the service's blueprint · progress from the time logged" : ""}</em></h3>
              {st.phases.length === 0 ? <p className="pjd-empty">This project has no phases. Edit it to apply its service's blueprint.</p> : (
                <>
                <div className="pjd-flow">
                  {st.phases.map((ph, i) => {
                    const w = ph.planned > 0 ? Math.min(100, (ph.done / ph.planned) * 100) : ph.done > 0 ? 100 : 0;
                    const state = closed || (ph.planned > 0 && ph.done >= ph.planned) ? "is-done" : i === st.current ? "is-now" : i < st.current ? "is-past" : "is-next";
                    return (
                      <button type="button" key={ph.id} className={`pjd-flow-i ${state}`} style={{ ["--w" as any]: `${w}%`, ["--i" as any]: i } as CSSProperties}
                        onClick={() => jumpPhase(ph.id)} title={ph.name}>
                        <span className="pjd-flow-dot">{state === "is-done" ? "✓" : i + 1}</span>
                        <b>{ph.name}</b>
                        <span className="pjd-flow-bar"><i /></span>
                        <em>{`${num(+ph.done.toFixed(2))}/${num(ph.planned)}${unit}`}</em>
                      </button>
                    );
                  })}
                </div>
                <ol className="pjd-phl">
                  {st.phases.map((ph, i) => {
                    const w = ph.planned > 0 ? Math.min(100, (ph.done / ph.planned) * 100) : ph.done > 0 ? 100 : 0;
                    const state = closed || (ph.planned > 0 && ph.done >= ph.planned) ? "is-done" : i === st.current ? "is-now" : i < st.current ? "is-past" : "is-next";
                    const tasks = p.phases?.find((x) => x.id === ph.id)?.tasks ?? [];
                    return (
                      <li key={ph.id} data-ph={ph.id} className={`pjd-phr ${state} ${flashPh === ph.id ? "is-flash" : ""}`} style={{ ["--w" as any]: `${w}%`, ["--i" as any]: i } as CSSProperties}>
                        <span className="pjd-phr-dot">{state === "is-done" ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> : i + 1}</span>
                        <div className="pjd-phr-main">
                          <div className="pjd-phr-top">
                            <b>{ph.name}</b>
                            {state === "is-now" && <span className="pjd-now">Now</span>}
                          </div>
                          <span className="pjd-phr-last">{ph.last ? `Last worked ${fmtDate(ph.last)}` : "Not worked yet"}</span>
                          {tasks.length > 0 && (
                            <div className="pjd-phr-tasks">
                              {tasks.slice(0, 8).map((t, k) => <span key={k}>{t.name}</span>)}
                              {tasks.length > 8 && <span className="is-more">{`+${tasks.length - 8}`}</span>}
                            </div>
                          )}
                        </div>
                        <div className="pjd-phr-prog">
                          <div className="pjd-phr-num">
                            <b>{num(+ph.done.toFixed(2))}</b><em>{`/ ${num(ph.planned)}${unit}`}</em>
                            <i>{`${Math.round(w)}%`}</i>
                          </div>
                          <span className="pjd-phr-bar"><i /></span>
                          {ph.booked > 0 && <small>{`+${num(+ph.booked.toFixed(2))}${unit} booked`}</small>}
                        </div>
                      </li>
                    );
                  })}
                </ol>
                </>
              )}
              {st.unphased > 0 && <p className="pjd-note">{num(+st.unphased.toFixed(2))}{unit} logged without a phase.</p>}
            </section>

            {/* ---- Team ---- */}
            <section className="pjd-sec" data-sec="team">
              <h3 className="pjd-h"><span className="pjd-h-ico"><Ico d={SEC_ICON.team} /></span>Team</h3>
              {people.length === 0 ? <p className="pjd-empty">Nobody on the team yet.</p> : (
                <ul className="pjd-people">
                  {people.map((u) => (
                    <li key={u.id}>
                      <span className="pjd-pav"><PicOr name={personName(u.id)}>{initialsOf(personName(u.id))}</PicOr></span>
                      <span className="pjd-pp"><b>{personName(u.id)}</b><em>{u.onTeam ? "On the team" : "Logged time"}{u.last ? ` · last ${fmtDate(u.last)}` : ""}</em></span>
                      <span className="pjd-pf"><b>{num(+u.done.toFixed(2))}{unit}</b><em>{u.booked ? `+${num(+u.booked.toFixed(2))}${unit} booked` : "done"}</em></span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* ---- Activity ---- */}
            <section className="pjd-sec" data-sec="activity">
              <h3 className="pjd-h"><span className="pjd-h-ico"><Ico d={SEC_ICON.activity} /></span>Recent activity{!activity.ready && <em>Loading…</em>}</h3>
              {activity.ready && recentAll.length === 0 && upcomingAll.length === 0 && <p className="pjd-empty">No time logged on this project yet.</p>}
              {upcomingAll.length > 0 && (
                <ActivityList title="Coming up" total={upcomingAll.length} upcoming>
                  {upcomingAll.map((e) => (
                    <li key={e.id} className="is-next">
                      <span className="pjd-tl-s" aria-hidden="true" />
                      <span className="pjd-tl-d">{fmtDate(e.date)}</span>
                      <span className="pjd-tl-b"><b>{personName(e.userId)}</b>{phaseName(e.phaseId) && <i>{phaseName(e.phaseId)}</i>}{e.notes && <em title={e.notes}>{e.notes}</em>}</span>
                      <span className="pjd-tl-t"><span className="pjd-tl-h">{`${time(e.startMin)}–${time(e.endMin)}`}</span><b className={e.billable ? "" : "is-zero"}>{`${num(e.billable)}${unit}`}</b></span>
                    </li>
                  ))}
                </ActivityList>
              )}
              {recentAll.length > 0 && (
                <ActivityList title="Latest" total={recentAll.length}>
                  {recentAll.map((e) => (
                    <li key={e.id} className={isDone(e) ? "is-done" : "is-open"}>
                      <span className="pjd-tl-s" aria-hidden="true" />
                      <span className="pjd-tl-d">{fmtDate(e.date)}</span>
                      <span className="pjd-tl-b"><b>{personName(e.userId)}</b>{phaseName(e.phaseId) && <i>{phaseName(e.phaseId)}</i>}{e.notes && <em title={e.notes}>{e.notes}</em>}</span>
                      <span className="pjd-tl-t"><span className={`pjd-tl-st ${isDone(e) ? "is-done" : ""}`}>{isDone(e) ? "Confirmed" : "Not confirmed"}</span><b className={e.billable ? "" : "is-zero"}>{`${num(e.billable)}${unit}`}</b></span>
                    </li>
                  ))}
                </ActivityList>
              )}
            </section>

            {/* ---- Billing ---- */}
            <section className="pjd-sec" data-sec="billing">
              <h3 className="pjd-h"><span className="pjd-h-ico"><Ico d={SEC_ICON.billing} /></span>Billing<em>From the Billing page · updates as invoices are sent and paid</em></h3>
              <div className="pjd-money">
                <div className="pjd-mk is-value">
                  <div className="pjd-mk-txt">
                    <span>Contract value</span>
                    <b><CountUp v={value} fmt={eur} /></b>
                    <em>{p.paymentDays ? `Pay in ${p.paymentDays} days` : "No payment terms"}</em>
                  </div>
                  <span className="pjd-ring" style={{ ["--b" as any]: Math.min(100, (billedTotal / Math.max(value, 1)) * 100), ["--p" as any]: Math.min(100, (paidTotal / Math.max(value, 1)) * 100) } as CSSProperties}
                    title={`${Math.round((billedTotal / Math.max(value, 1)) * 100)}% billed · ${Math.round((paidTotal / Math.max(value, 1)) * 100)}% paid`}>
                    <svg viewBox="0 0 64 64" aria-hidden="true">
                      <circle className="is-track" cx="32" cy="32" r="27" pathLength={100} />
                      <circle className="is-billed" cx="32" cy="32" r="27" pathLength={100} />
                      <circle className="is-paid" cx="32" cy="32" r="27" pathLength={100} />
                    </svg>
                    <b>{`${Math.round((billedTotal / Math.max(value, 1)) * 100)}%`}</b>
                    <small>billed</small>
                  </span>
                </div>
                <div className="pjd-mk is-billed" style={{ ["--s" as any]: `${Math.min(100, (billedTotal / moneyBase) * 100)}%` } as CSSProperties}>
                  <span><i />Billed so far</span><b><CountUp v={billedTotal} fmt={eur} /></b>
                  <em>{periods.length} period{periods.length === 1 ? "" : "s"}{toInvoice.length ? ` · ${toInvoice.length} not invoiced yet` : ""}</em>
                  <span className="pjd-mk-bar" aria-hidden="true"><i /></span>
                </div>
                <div className={`pjd-mk is-await ${overdueTotal > 0 ? "has-overdue" : ""}`} style={{ ["--s" as any]: `${Math.min(100, (awaitTotal / moneyBase) * 100)}%` } as CSSProperties}>
                  <span><i />Awaiting payment</span><b><CountUp v={awaitTotal} fmt={eur} /></b>
                  <em>{awaitInv.length ? `${awaitInv.length} invoice${awaitInv.length === 1 ? "" : "s"}${overdueInv.length ? ` · ${overdueInv.length} overdue` : ""}` : "Nothing pending"}</em>
                  <span className="pjd-mk-bar" aria-hidden="true"><i /></span>
                </div>
                <div className="pjd-mk is-paid" style={{ ["--s" as any]: `${Math.min(100, (paidTotal / moneyBase) * 100)}%` } as CSSProperties}>
                  <span><i />Already paid</span><b><CountUp v={paidTotal} fmt={eur} /></b>
                  <em>{paidInv.length ? `${paidInv.length} invoice${paidInv.length === 1 ? "" : "s"}` : "Nothing paid yet"}</em>
                  <span className="pjd-mk-bar" aria-hidden="true"><i /></span>
                </div>
              </div>
              <div className="pjd-mbar" aria-hidden="true">
                <i className="is-paid" style={{ width: `${(paidTotal / moneyBase) * 100}%` }} />
                <i className="is-await" style={{ width: `${((awaitTotal - overdueTotal) / moneyBase) * 100}%` }} />
                <i className="is-overdue" style={{ width: `${(overdueTotal / moneyBase) * 100}%` }} />
                <i className="is-toinv" style={{ width: `${(toInvoiceTotal / moneyBase) * 100}%` }} />
              </div>
              <div className="pjd-mlegend">
                <span className="is-paid"><i />Paid<b>{eur(paidTotal)}</b></span>
                <span className="is-await"><i />Awaiting<b>{eur(Math.max(0, awaitTotal - overdueTotal))}</b></span>
                {overdueTotal > 0 && <span className="is-overdue"><i />Overdue<b>{eur(overdueTotal)}</b></span>}
                {toInvoiceTotal > 0 && <span className="is-toinv"><i />Billed, not invoiced<b>{eur(toInvoiceTotal)}</b></span>}
                <span className="is-rest"><i />Still to bill<b>{eur(Math.max(0, value - billedTotal))}</b></span>
              </div>
              {rateLines.length > 0 && (
                <div className="pjd-rates">
                  <div className="pjd-rates-h"><b>Day rates</b><em>What each day is valued at, by role</em></div>
                  <div className="pjd-rates-g">
                    {rateLines.map((l) => {
                      const i = roleIdx(l.roleId);
                      const net = lineRate(l);
                      return (
                        <div key={l.roleId} className="pjd-rate" style={{ ["--c" as any]: roleColor(roles[i], i < 0 ? 0 : i) } as CSSProperties}>
                          <span className="pjd-rate-nm"><i />{roleNameOf(l.roleId, roles)}</span>
                          <span className="pjd-rate-v"><b>{eur(net)}</b><em>/ day</em>{net < l.rate && <s>{eur(l.rate)}</s>}</span>
                          <span className="pjd-rate-f">{`${num(l.days)}${unit} sold · ${eur(l.days * net)}`}</span>
                        </div>
                      );
                    })}
                    {(rateLines.length > 1 || projDiscount > 0) && soldDays > 0 && (
                      <div className="pjd-rate is-avg">
                        <span className="pjd-rate-nm">Average</span>
                        <span className="pjd-rate-v"><b>{eur(value / soldDays)}</b><em>/ day</em></span>
                        <span className="pjd-rate-f">{projDiscount > 0 ? `after the ${eur(projDiscount)} project discount` : `${num(soldDays)}${unit} sold in all`}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {bills.length === 0 && invs.length === 0 ? <p className="pjd-empty">Nothing billed yet.</p> : (
                <div className="pjd-inv">
                  <div className="pjd-inv-h"><span>Period</span><span>Days</span><span>Sent</span><span>Due / paid</span><span>Status</span><span className="is-r">Amount</span></div>
                  {periods.map((per, k) => {
                    const i = invs.find((x) => x.period === per);
                    const b = bills.find((x) => x.period === per);
                    const st = !i ? "toinvoice" : i.status === "paid" ? "paid" : i.dueDate && i.dueDate < today ? "overdue" : "awaiting";
                    const label = st === "paid" ? "Paid" : st === "overdue" ? "Overdue" : st === "awaiting" ? "Awaiting payment" : "Not invoiced";
                    return (
                      <div key={per || i?.id || b?.id} className={`pjd-inv-r is-${st}`} style={{ ["--k" as any]: k } as CSSProperties}>
                        <b>{per || "—"}</b>
                        <span>{num(+((i?.days || b?.days) ?? 0).toFixed(2))}{unit}</span>
                        <span>{i?.sentDate ? fmtDate(i.sentDate) : "—"}</span>
                        <span>{st === "paid" ? fmtDate(i!.paidDate) : i?.dueDate ? fmtDate(i.dueDate) : "—"}</span>
                        <span><em className={`pjd-st is-${st}`}><i />{label}</em></span>
                        <span className="is-r"><b>{eur(i ? invNet(i) : b?.net ?? 0)}</b></span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* ---- Folders: the client's directory, the same explorer as the client's pop-up ---- */}
            {client && sec === "tasks" && (
              <section className="pjd-sec is-tasks" data-sec="tasks">
                <ProjectTasks clientId={client.id} onCount={setTaskCount} />
              </section>
            )}
            {client && sec === "emails" && (
              <section className="pjd-sec is-mail" data-sec="emails">
                <div className="cw-backdrop pjd-embed"><div className="cw pjd-embed-cw"><div className="cw-panel is-emails pjd-embed-p">
                  <ClientMail client={client} persons={(p.contacts ?? []).map((k, i): Person => ({ key: `pc${i}`, id: null, name: k.name ?? "", position: k.position ?? "", email: k.email ?? "", phone: k.phone ?? "", billing: !!k.billing, crm: false, c: null }))} />
                </div></div></div>
              </section>
            )}
            {client && sec === "folders" && (
              <section className="pjd-sec is-folders" data-sec="folders">
                <div className="pjd-folders"><ClientExplorer clientId={client.id} tenantId={null} title="Folders" hint={`${client.name}'s folders: the same directory as in the client's pop-up.`} /></div>
              </section>
            )}

            {/* ---- Details ---- */}
            <section className="pjd-sec" data-sec="details">
              <h3 className="pjd-h"><span className="pjd-h-ico"><Ico d={SEC_ICON.details} /></span>Details &amp; contacts</h3>
              <div className="pjd-det">
                <div className="pjd-det-card">
                  <span className="pjd-det-k">Timeline</span>
                  <div className="pjd-det-tl">
                    <div><i /><span>Signed</span><b>{fmtDate(p.signingDate)}</b></div>
                    <div><i /><span>Kick-off</span><b>{fmtDate(p.kickoffDate)}</b></div>
                    <div className={p.endDate ? "" : "is-open"}><i /><span>{closed ? "Finished" : "End"}</span><b>{p.endDate ? fmtDate(p.endDate) : "Open-ended"}</b></div>
                  </div>
                </div>
                <div className="pjd-det-card">
                  <span className="pjd-det-k">Billing entity</span>
                  <dl className="pjd-det-dl">
                    <div><dt>Legal name</dt><dd>{p.legalName || client?.name || "—"}</dd></div>
                    <div><dt>VAT</dt><dd>{p.vatNumber || "—"}</dd></div>
                    <div><dt>Address</dt><dd>{[[p.address?.street, p.address?.number].filter(Boolean).join(" "), [p.address?.postalCode, p.address?.city].filter(Boolean).join(" "), p.address?.country ? countryLabel(p.address.country) : ""].filter(Boolean).join(", ") || "—"}</dd></div>
                    <div><dt>Tax</dt><dd>{p.taxed ? `${p.taxRate}% VAT` : "Not taxed"}</dd></div>
                    <div><dt>Payment terms</dt><dd>{p.paymentDays ? `${p.paymentDays} days` : "—"}</dd></div>
                  </dl>
                </div>
                <div className="pjd-det-card">
                  <span className="pjd-det-k">Delivery</span>
                  <dl className="pjd-det-dl">
                    <div><dt>Service</dt><dd>{serviceName || "—"}</dd></div>
                    <div><dt>Blueprint</dt><dd>{blueprintName || "—"}</dd></div>
                    <div><dt>Owners</dt><dd className="pjd-det-own">{(p.team ?? []).length ? (p.team ?? []).map((t) => (
                      <span key={t.id || t.userId} title={t.role}><i><PicOr name={personName(t.userId, t.name)}>{initialsOf(personName(t.userId, t.name))}</PicOr></i>{personName(t.userId, t.name)}</span>
                    )) : "—"}</dd></div>
                  </dl>
                </div>
              </div>
              <span className="pjd-det-k is-out">Contacts <em>{(p.contacts ?? []).length}</em></span>
              {(p.contacts ?? []).length === 0 ? <p className="pjd-empty">No contacts on this project. Edit it to add who the client's people are.</p> : (
                <div className="pjd-cards">
                  {(p.contacts ?? []).map((k) => (
                    <div key={k.id ?? k.name} className="pjd-card">
                      <span className="pjd-card-av"><PicOr name={k.name ?? ""}>{initialsOf(k.name ?? "")}</PicOr></span>
                      <div className="pjd-card-t">
                        <b>{k.name || "—"}</b>
                        <em>{k.position || "Contact"}{k.billing ? <span className="pjd-card-tag">Billing</span> : null}</em>
                      </div>
                      <div className="pjd-card-a">
                        {k.email && <a href={`mailto:${k.email}`} title={k.email} aria-label={`Email ${k.name}`}><Ico d={<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></>} /></a>}
                        {k.phone && <a href={`tel:${k.phone.replace(/\s+/g, "")}`} title={k.phone} aria-label={`Call ${k.name}`}><Ico d={<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />} /></a>}
                      </div>
                      {(k.email || k.phone) && <span className="pjd-card-sub">{[k.email, k.phone].filter(Boolean).join(" · ")}</span>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ===================================================================== */
/*  Tasks in the project's pop-up: the client's to-do (client_tasks)     */
/* ===================================================================== */
type PTask = { id: string; title: string; done: boolean; priority: string; due_at: string | null; created_at: string };
function ProjectTasks({ clientId, onCount }: { clientId: string; onCount: (n: number) => void }) {
  const [list, setList] = useState<PTask[] | null>(null);
  const [draft, setDraft] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<"open" | "late" | "done" | "all">("open");
  useEffect(() => {
    let live = true;
    void supabase.from("client_tasks").select("id,title,done,priority,due_at,created_at").eq("client_id", clientId).order("created_at", { ascending: false })
      .then(({ data, error }) => { if (!live) return; if (error) setErr(error.message); setList(((data ?? []) as any[]).map((r) => ({ ...r, done: !!r.done, priority: r.priority || "normal" }))); });
    return () => { live = false; };
  }, [clientId]);
  const todayIso = new Date().toISOString().slice(0, 10);
  const isLate = (x: PTask) => !x.done && !!x.due_at && x.due_at.slice(0, 10) < todayIso;
  const all = list ?? [];
  const open = all.filter((x) => !x.done), late = all.filter(isLate), done = all.filter((x) => x.done);
  useEffect(() => { if (list) onCount(open.length); }, [list, open.length, onCount]);
  const shown = filter === "open" ? open : filter === "late" ? late : filter === "done" ? done : all;
  const add = async () => {
    const title = draft.trim(); if (!title || busy) return;
    setBusy(true); setErr(null);
    const { data: u } = await supabase.auth.getUser();
    const { data, error } = await supabase.from("client_tasks").insert({ client_id: clientId, title, due_at: due ? `${due}T18:00:00` : null, priority: "normal", status: "todo", done: false, created_by: u.user?.id ?? null })
      .select("id,title,done,priority,due_at,created_at").single();
    setBusy(false);
    if (error || !data) { setErr(error?.message ?? "Could not add the task."); return; }
    setList((xs) => [{ ...(data as any), done: false, priority: (data as any).priority || "normal" }, ...(xs ?? [])]);
    setDraft(""); setDue(""); if (filter === "done") setFilter("open");
  };
  const flip = async (x: PTask) => {
    const d = !x.done;
    setList((xs) => (xs ?? []).map((y) => (y.id === x.id ? { ...y, done: d } : y)));
    const { error } = await supabase.from("client_tasks").update({ done: d, status: d ? "done" : "todo" }).eq("id", x.id);
    if (error) { setErr(error.message); setList((xs) => (xs ?? []).map((y) => (y.id === x.id ? { ...y, done: !d } : y))); }
  };
  const dueLabel = (iso: string) => {
    const days = Math.round((+new Date(`${iso.slice(0, 10)}T12:00:00`) - +new Date(`${todayIso}T12:00:00`)) / 86400000);
    return days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday" : days < 0 ? `${-days}d late` : days < 7 ? `In ${days}d` : fmtDate(iso);
  };
  return (
    <div className="pjd-tk">
      <div className={`pjd-tk-add ${draft.trim() ? "is-typing" : ""}`}>
        <span className="pjd-tk-add-ico"><Ico d={<path d="M12 5v14M5 12h14" />} /></span>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add a task for this client…" onKeyDown={(e) => { if (e.key === "Enter") void add(); }} />
        <span className="pjd-tk-due"><DatePicker value={due} onChange={setDue} placeholder="Due date" /></span>
        <button type="button" className="pjd-tk-go" disabled={!draft.trim() || busy} onClick={() => void add()}>{busy ? "Adding…" : "Add"}</button>
      </div>
      {err && <p className="pjd-note is-err">{err}</p>}
      <div className="pjd-tk-seg" role="tablist" aria-label="Which tasks">
        {([["open", "Open", open.length], ["late", "Overdue", late.length], ["done", "Done", done.length], ["all", "All", all.length]] as const).map(([k, label, n]) => (
          <button type="button" role="tab" aria-selected={filter === k} key={k} className={`${filter === k ? "is-on" : ""} ${k === "late" && n ? "is-late" : ""}`} onClick={() => setFilter(k)}>{label}<em>{n}</em></button>
        ))}
      </div>
      {list == null ? <p className="pjd-empty">Loading tasks…</p> : shown.length === 0 ? (
        <div className="pjd-tk-none"><span><Ico d={SEC_ICON.tasks} /></span><b>{filter === "late" ? "Nothing overdue." : filter === "done" ? "No finished tasks yet." : all.length ? "All caught up." : "No tasks for this client yet."}</b></div>
      ) : (
        <ul className="pjd-tk-list">
          {shown.map((x, i) => (
            <li key={x.id} className={`pjd-tk-row ${x.done ? "is-done" : ""}`} data-p={x.priority} style={{ ["--i" as any]: Math.min(i, 12) } as CSSProperties}>
              <button type="button" className="pjd-tk-check" aria-pressed={x.done} aria-label={x.done ? "Mark as open" : "Mark as done"} onClick={() => void flip(x)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              </button>
              <span className="pjd-tk-title">{x.title}</span>
              {x.priority !== "normal" && <span className={`pjd-tk-pri is-${x.priority}`}>{x.priority}</span>}
              {x.due_at && !x.done && <span className={`pjd-tk-when ${isLate(x) ? "is-late" : ""}`}>{dueLabel(x.due_at)}</span>}
              {x.done && <span className="pjd-tk-when">Done</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
