/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useMemo, useRef, useState } from "react";
import { PageCover } from "../../framework/AppLayout";
import { useNavigate } from "react-router-dom";
import { supabase } from "../../api/supabase";
import { loadInactiveIds } from "../../framework/peopleStatus";
import { useAuth } from "../../api/AuthProvider";
import {
  loadSalesMeetings, loadMyDeals, createSalesMeeting, deleteSalesMeeting, updateSalesMeeting,
  loadSalesBlocks, createSalesBlock, deleteSalesBlock, loadMyLinks,
  dealsForCompany, contactsOfCompany, loadMeetingDetail, saveMeetingEdit,
  type SalesBlock,
  type SalesMeeting, type MeetingKind,
} from "./salesCalendarApi";
import InvitesTray from "./InvitesTray";
import { useCalendarMarketing, MarketingSwitch, MarketingStats, MarketingCalendar } from "./CalendarMarketing";
import CalendarSettingsModal from "./CalendarSettingsModal";
import { loadMyInvites, inviteToEntry, busyAt, type InviteCard } from "./invitesApi";
import { syncEntryEverywhere as syncCalendarEntry } from "../../api/calendarPush";
import { connectOutlook, useOutlookEvents, outlookOnDay, outlookNotLogged, outlookTime, placeOf, OUTLOOK_EVENTS_SQL, type OutlookEvent } from "../../api/outlookSync";
import HomeTodo from "../homepage/shared/HomeTodo";
import { JumpPicker, OutlookCard, OutlookStatusCard, JoinCall } from "./CalendarPage";
import "./CalendarPage.css";
import "./SalesCalendar.css";
import "./CalendarModern.css";
import { ClientLogo } from "../clients/ClientWorkspace";
import { useCalendarSources } from "../../api/calendarSources";
import { useGoogleEvents } from "../../api/googleCalendar";
import { BRANDS } from "../settings/integrations/brandIcons";

import { PicOr } from "../../framework/avatars";
/** Outlook's calendar mark (the header's "other calendars" drop-down). */
const OlIco = ({ s = 13 }: { s?: number }) => (
  <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 2v3M16 2v3M3.5 9h17M5 4.5h14A1.5 1.5 0 0 1 20.5 6v13A1.5 1.5 0 0 1 19 20.5H5A1.5 1.5 0 0 1 3.5 19V6A1.5 1.5 0 0 1 5 4.5zM12 17.2a2.7 2.7 0 1 0 0-5.4 2.7 2.7 0 0 0 0 5.4z" /></svg>
);
/** Google Calendar's mark (its own colour comes from CSS). */
const GIco = ({ s = 13 }: { s?: number }) => (
  <svg viewBox="0 0 24 24" width={s} height={s} aria-hidden="true"><path d={BRANDS.gcal?.path ?? ""} fill="currentColor" /></svg>
);
const srcName = (ev: OutlookEvent) => (ev.src === "google" ? "Google Calendar" : "Outlook");
type ScLine = "meetings" | "hours" | "deals" | "blocks";
const SC_LINES: { id: ScLine; label: string; hint: string }[] = [
  { id: "meetings", label: "Meetings", hint: "Meetings booked this week" },
  { id: "hours", label: "Client time", hint: "Hours spent with clients" },
  { id: "deals", label: "Deals moved", hint: "Deals touched by a meeting" },
  { id: "blocks", label: "Own work", hint: "Hours blocked for own work" },
];

const DOW = ["MON", "TUE", "WED", "THU", "FRI"];
const KINDS: { id: MeetingKind; label: string; icon: string }[] = [
  { id: "teams", label: "Teams", icon: "M15 10l4.5-2.6v9.2L15 14M4 6h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" },
  { id: "phone", label: "Phone", icon: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3-8.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .3 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.2a2 2 0 0 1 2.1-.5c.9.4 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" },
  { id: "in_person", label: "In person", icon: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" },
];

const startOfWeek = (d: Date) => {
  const x = new Date(d);
  const day = x.getDay();
  x.setDate(x.getDate() - (day === 0 ? 6 : day - 1));
  x.setHours(0, 0, 0, 0);
  return x;
};
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const sameDay = (a: Date, b: Date) => isoOf(a) === isoOf(b);
const fmtHour = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;
const lasts = (mins: number) =>
  mins < 60 ? `${mins}m` : mins % 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins / 60}h`;

/** ISO-8601 week number. */
const isoWeekOf = (d: Date) => {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  return Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
};

const hhmm = (d: Date) => {
  // A bad date used to print NaN:NaN straight onto the calendar.
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return "--:--";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** Minutes a meeting lasts, never NaN and never zero. */
const durOf = (m: { duration_min?: number | null }) => {
  const n = Number(m?.duration_min);
  return Number.isFinite(n) && n > 0 ? n : 60;
};

/** Fallback until the configured hours arrive. */
const DEFAULT_START = 8 * 60;
const DEFAULT_END = 20 * 60;

interface DayHours {
  weekday: number;
  visible_from: number; visible_to: number;
  work_from: number; work_to: number;
  lunch_from: number | null; lunch_to: number | null;
  closed: boolean;
  remote: boolean;
}

/** A dropdown that matches the app instead of the browser's own. */
function Picker({ value, options, onChange, placeholder, logos }: {
  value: string;
  options: { id: string; label: string }[];
  onChange: (v: string) => void;
  placeholder?: string;
  /** The options are companies: each shows its logo (from its website), else its initials. */
  logos?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    const id = window.setTimeout(() => document.addEventListener("click", onClick), 0);
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const current = options.find((o) => o.id === value);
  return (
    <div className="sc-pick" ref={ref}>
      <button type="button" className={`sc-pick-btn ${open ? "is-open" : ""}`} onClick={() => setOpen((v) => !v)}>
        {logos && current && <ClientLogo name={current.label} companyId={current.id} className="sc-pick-logo" />}
        <span>{current?.label ?? placeholder ?? "Choose"}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      {open && (
        <div className="sc-pick-pop" role="listbox">
          {options.length === 0 && <p className="sc-pick-empty">Nothing to pick</p>}
          {options.map((o, i) => (
            <button key={o.id} type="button" role="option" aria-selected={o.id === value}
              className={`sc-pick-opt ${o.id === value ? "is-on" : ""}`}
              style={{ animationDelay: `${i * 18}ms` }}
              onClick={() => { onChange(o.id); setOpen(false); }}>
              {logos ? <span className="sc-pick-co"><ClientLogo name={o.label} companyId={o.id} className="sc-pick-logo" /><span>{o.label}</span></span> : o.label}
              {o.id === value && (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5"/></svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Picking people the way a mail client does: those already chosen sit as chips,
 * and a search field drops a short list underneath. Beats two long lists cut
 * off at the top and bottom fighting for room.
 */
function PeoplePicker({ options, value, onChange, placeholder }: {
  options: { id: string; label: string }[];
  value: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) { setOpen(false); setQ(""); }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    const id = window.setTimeout(() => document.addEventListener("click", onClick), 0);
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const chosen = options.filter((o) => value.includes(o.id));
  const needle = q.trim().toLowerCase();
  const rest = options.filter((o) => !value.includes(o.id) && (!needle || o.label.toLowerCase().includes(needle)));

  return (
    <div className="pp" ref={ref}>
      <div className={`pp-box ${open ? "is-open" : ""}`} onClick={() => setOpen(true)}>
        {chosen.map((c) => (
          <span className="pp-chip" key={c.id}>
            <i>{c.label.charAt(0).toUpperCase()}</i>
            {c.label.split(" · ")[0]}
            <button type="button" onClick={(e) => { e.stopPropagation(); onChange(value.filter((v) => v !== c.id)); }}
              aria-label={`Remove ${c.label}`}>×</button>
          </span>
        ))}
        <input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          placeholder={chosen.length ? "" : placeholder} />
      </div>

      {open && rest.length > 0 && (
        <div className="pp-pop">
          {rest.slice(0, 6).map((o, i) => (
            <button key={o.id} type="button" className="pp-opt"
              style={{ animationDelay: `${i * 18}ms` }}
              onClick={() => { onChange([...value, o.id]); setQ(""); }}>
              <i>{o.label.charAt(0).toUpperCase()}</i>
              <span>{o.label}</span>
            </button>
          ))}
          {rest.length > 6 && <p className="pp-more">{rest.length - 6} more — keep typing</p>}
        </div>
      )}
    </div>
  );
}

/**
 * A time you can type or pick.
 *
 * Two boxes, hours and minutes: typing two digits moves you on to the next
 * without reaching for the mouse, and each box also drops a list for when it
 * is quicker to choose than to type.
 */
function TimeBox({ mins, onChange, hours }: {
  mins: number;
  onChange: (m: number) => void;
  hours: number[];
}) {
  const [open, setOpen] = useState<"h" | "m" | null>(null);
  const [draft, setDraft] = useState<{ part: "h" | "m"; text: string } | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  const minRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(null); } };
    const id = window.setTimeout(() => document.addEventListener("click", onClick), 0);
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const h = Math.floor(mins / 60);
  const m = mins % 60;
  // The list offers the configured hours, but any hour of the day can be
  // typed: clamping to the grid turned 20:30 into 06:30.

  const shown = (part: "h" | "m") =>
    draft?.part === part ? draft.text : String(part === "h" ? h : m).padStart(2, "0");

  /**
   * Digits are collected here rather than read back off the input: setting the
   * value moves the caret to the front, so the second keystroke landed before
   * the first and 20 came out as 02.
   */
  const press = (part: "h" | "m", key: string) => {
    // Read through the updater: the handler closes over the draft from the
    // render it was made in, so the second keystroke saw an empty one and 20
    // collapsed back to 0.
    setDraft((cur) => {
      const sofar = cur?.part === part ? cur.text : "";
      const digits = (sofar + key).slice(-2);
      if (digits.length < 2) return { part, text: digits };

      const n = Number(digits);
      if (part === "h") {
        onChange(Math.min(23, n) * 60 + m);
        // Two digits in and the minutes are what you want next.
        window.setTimeout(() => { minRef.current?.focus(); minRef.current?.select(); }, 0);
      } else {
        onChange(h * 60 + Math.min(59, n));
      }
      return null;
    });
  };

  /** Whatever half-typed value is left when the box loses focus. */
  const settle = (part: "h" | "m") => {
    if (draft?.part !== part) return;
    const n = Number(draft.text);
    if (draft.text && !Number.isNaN(n)) {
      if (part === "h") onChange(Math.min(23, n) * 60 + m);
      else onChange(h * 60 + Math.min(59, n));
    }
    setDraft(null);
  };

  return (
    <div className="tb" ref={ref}>
      <div className="tb-part">
        <input className="tb-in" inputMode="numeric" maxLength={2}
          value={shown("h")}
          onFocus={(e) => { e.target.select(); setOpen("h"); }}
          onKeyDown={(e) => {
            if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press("h", e.key); }
            else if (e.key === "Backspace") { e.preventDefault(); setDraft({ part: "h", text: "" }); }
          }}
          onChange={() => {}}
          onBlur={() => settle("h")}
          aria-label="Hour" />
        {open === "h" && (
          <div className="tb-pop">
            {Array.from({ length: 24 }, (_, x) => x).map((x) => (
              <button key={x} type="button"
                className={`${x === h ? "is-on" : ""} ${hours.includes(x) ? "" : "is-off"}`}
                onClick={() => { onChange(x * 60 + m); setOpen(null); }}>
                {String(x).padStart(2, "0")}
              </button>
            ))}
          </div>
        )}
      </div>

      <span className="tb-colon">:</span>

      <div className="tb-part">
        <input className="tb-in" inputMode="numeric" maxLength={2} ref={minRef}
          value={shown("m")}
          onFocus={(e) => { e.target.select(); setOpen("m"); }}
          onKeyDown={(e) => {
            if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press("m", e.key); }
            else if (e.key === "Backspace") { e.preventDefault(); setDraft({ part: "m", text: "" }); }
          }}
          onChange={() => {}}
          onBlur={() => settle("m")}
          aria-label="Minutes" />
        {open === "m" && (
          <div className="tb-pop">
            {[0, 15, 30, 45].map((x) => (
              <button key={x} type="button" className={x === m ? "is-on" : ""}
                onClick={() => { onChange(h * 60 + x); setOpen(null); }}>
                {String(x).padStart(2, "0")}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function SalesCalendar() {
  const navigate = useNavigate();
  const { session } = useAuth();
  const myId = session?.user?.id ?? "";

  const [weekStart, setWeekStart] = useState<Date>(() => startOfWeek(new Date()));
  /** the megaphone: the week of e-mail campaigns and social posts instead of the meetings (CalendarMarketing.tsx) */
  const mk = useCalendarMarketing("week", weekStart, weekStart);

  /**
   * Other people's weeks, laid over your own. Same rules as the consultancy
   * calendar: anyone can look someone up, and how much of it they read depends
   * on where they sit.
   */
  const [alsoView, setAlsoView] = useState<string[]>([]);
  const [people, setPeople] = useState<{ id: string; name: string; role: string; department: string }[]>([]);
  const [canSeeDetail, setCanSeeDetail] = useState(false);
  const [detailDept, setDetailDept] = useState<string | null>(null);
  const [whoQ, setWhoQ] = useState("");
  const [whoOpen, setWhoOpen] = useState(false);
  const [scLine, setScLine] = useState<ScLine>(() => { try { return (localStorage.getItem("sc.statLine") as ScLine) || "meetings"; } catch { return "meetings"; } });
  const [lineOpen, setLineOpen] = useState(false);
  const lineRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!lineOpen) return;
    const off = (e: MouseEvent) => { if (lineRef.current && !lineRef.current.contains(e.target as Node)) setLineOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [lineOpen]);
  const [todoOpen, setTodoOpen] = useState(() => { try { return localStorage.getItem("cal.todo") === "1"; } catch { return false; } });
  const [todoSeen, setTodoSeen] = useState(false);
  useEffect(() => { if (todoOpen) setTodoSeen(true); }, [todoOpen]);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [navDir, setNavDir] = useState<1 | -1>(1);
  const moveTo = (d: Date) => {
    const t = startOfWeek(d);
    setNavDir(t.getTime() < weekStart.getTime() ? -1 : 1);
    setWeekStart(t);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.closest("input, textarea, select, [contenteditable=true]") || document.querySelector("[role=dialog]")) return;
      if (e.key === "ArrowLeft") { e.preventDefault(); moveTo(addDays(weekStart, -7)); }
      else if (e.key === "ArrowRight") { e.preventDefault(); moveTo(addDays(weekStart, 7)); }
      else if (e.key === "t" || e.key === "T") moveTo(new Date());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const toggleTodo = () => setTodoOpen((v) => { try { localStorage.setItem("cal.todo", v ? "0" : "1"); } catch { /* ignore */ } return !v; });
  const whoRef = useRef<HTMLDivElement | null>(null);

  const seenIds = useMemo(() => [myId, ...alsoView].filter(Boolean), [myId, alsoView]);
  const seenKey = seenIds.join(",");
  const viewingOther = alsoView.length > 0;
  const OVERLAY = ["#12b57f", "#5b8def", "#d98324", "#a259d9"];
  const colourOf = (uid: string) => OVERLAY[Math.max(0, seenIds.indexOf(uid))] ?? OVERLAY[0];
  const nameOf = (uid: string) => people.find((p) => p.id === uid)?.name ?? "";
  const toggleView = (uid: string) => {
    if (uid === myId) return;
    setAlsoView((xs) => xs.includes(uid) ? xs.filter((x) => x !== uid)
      : xs.length >= 3 ? xs : [...xs, uid]);
  };

  /** Yours reads in full; someone else's only where you are allowed. */
  const opaque = (uid: string) => {
    if (uid === myId) return false;
    if (canSeeDetail && !detailDept) return false;
    if (canSeeDetail && detailDept) {
      return (people.find((x) => x.id === uid)?.department ?? "") !== detailDept;
    }
    return true;
  };

  useEffect(() => {
    if (!myId) return;
    (async () => {
      const { data: me } = await supabase.from("profiles")
        .select("role, department, is_superadmin").eq("id", myId).maybeSingle();
      const r = (me as any)?.role ?? "";
      const boss = (me as any)?.is_superadmin === true || r === "boss";
      const manager = ["consultancy_manager", "sales_manager", "customer_success_manager"].includes(r);
      setCanSeeDetail(boss || manager);
      if (manager && !boss) setDetailDept((me as any)?.department ?? null);

      const [{ data }, former] = await Promise.all([
        supabase.from("profiles").select("id, first_name, last_name, username, email, role, department"),
        loadInactiveIds().catch(() => new Set<string>()),
      ]);
      setPeople(((data ?? []) as any[]).filter((x) => !former.has(x.id)).map((x) => ({
        id: x.id,
        name: [x.first_name, x.last_name].filter(Boolean).join(" ") || x.username || x.email || "Unnamed",
        role: x.role ?? "", department: x.department ?? "",
      })).sort((a, b) => a.name.localeCompare(b.name)));
    })();
  }, [myId]);

  useEffect(() => {
    if (!whoOpen) return;
    const onClick = (e: MouseEvent) => {
      if (whoRef.current && !whoRef.current.contains(e.target as Node)) setWhoOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setWhoOpen(false); };
    const id = window.setTimeout(() => document.addEventListener("click", onClick), 0);
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [whoOpen]);
  const [meetings, setMeetings] = useState<SalesMeeting[]>([]);
  const [deals, setDeals] = useState<{ id: string; label: string; phase_id: string | null }[]>([]);
  const [blocks, setBlocks] = useState<SalesBlock[]>([]);
  /** Invitations waiting on this person, whatever kind of event they are. */
  const [invites, setInvites] = useState<InviteCard[]>([]);
  const [trayOpen, setTrayOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!trayOpen) return;
    const onClick = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) setTrayOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setTrayOpen(false); };
    const id = window.setTimeout(() => document.addEventListener("click", onClick), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [trayOpen]);
  const [showSettings, setShowSettings] = useState(false);
  const [vacAllowance, setVacAllowance] = useState(22);
  useEffect(() => {
    supabase.from("tenant_settings").select("vacation_allowance").maybeSingle()
      .then(({ data }) => { if (data) setVacAllowance(Number((data as any).vacation_allowance) || 22); })
      .catch(() => {});
  }, []);
  const [links, setLinks] = useState<{ companies: { id: string; label: string }[]; contacts: { id: string; label: string }[] }>({ companies: [], contacts: [] });
  const [loading, setLoading] = useState(true);
  /** First load only — later week changes refresh in place under the small inline hint. */
  const [booted, setBooted] = useState(false);
  const [draft, setDraft] = useState<{ day: Date; hour: number } | null>(null);
  const [drag, setDrag] = useState<{ id: string; grab: number } | null>(null);
  const [dropAt, setDropAt] = useState<{ iso: string; min: number; len: number } | null>(null);
  useEffect(() => { if (!drag) setDropAt(null); }, [drag]);
  const [editing, setEditing] = useState<SalesMeeting | null>(null);
  /** Which block is one click away from being removed. */
  const [killing, setKilling] = useState<string | null>(null);

  /**
   * The same working hours the consultancy calendar uses: whatever is set for
   * this person, their department, or the company, in that order.
   */
  const [hoursByDay, setHoursByDay] = useState<Record<number, DayHours>>({});
  useEffect(() => {
    if (!myId) return;
    (async () => {
      const { data: prof } = await supabase.from("profiles")
        .select("department").eq("id", myId).maybeSingle();
      const dept = (prof as any)?.department ?? null;
      const { data } = await supabase.from("calendar_hours").select("*");
      const all = (data ?? []) as any[];
      const pick = (wd: number) =>
        all.find((r) => r.weekday === wd && r.scope === "user" && r.scope_ref === myId)
        ?? (dept ? all.find((r) => r.weekday === wd && r.scope === "department" && r.scope_ref === dept) : undefined)
        ?? all.find((r) => r.weekday === wd && r.scope === "company");
      const out: Record<number, DayHours> = {};
      for (let wd = 0; wd < 7; wd++) { const r = pick(wd); if (r) out[wd] = r as DayHours; }
      setHoursByDay(out);
    })();
  }, [myId]);

  const { DAY_START, DAY_END, SPAN, HOURS } = useMemo(() => {
    const open = Object.values(hoursByDay).filter((d) => !d.closed);
    const from = open.length ? Math.min(...open.map((d) => d.visible_from)) : DEFAULT_START;
    const to = open.length ? Math.max(...open.map((d) => d.visible_to)) : DEFAULT_END;
    const s = Math.floor(from / 60) * 60;
    const e = Math.ceil(to / 60) * 60;
    const hrs: number[] = [];
    for (let h = s / 60; h < e / 60; h++) hrs.push(h);
    return { DAY_START: s, DAY_END: e, SPAN: Math.max(60, e - s), HOURS: hrs };
  }, [hoursByDay]);
  const colRefs = useRef<Record<string, HTMLDivElement | null>>({});

  /** Dropping a meeting on a new slot moves it; the deal keeps it either way. */
  useEffect(() => {
    if (!drag) return;
    const up = () => setDrag(null);
    document.addEventListener("mouseup", up);
    return () => document.removeEventListener("mouseup", up);
  }, [drag]);

  const dropOn = async (day: Date, clientY: number) => {
    if (!drag) return;
    const el = colRefs.current[isoOf(day)];
    if (!el) return;
    const box = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientY - box.top) / box.height));
    const mins = Math.round((DAY_START + ratio * SPAN - drag.grab) / 15) * 15;
    const at = new Date(day);
    at.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
    setDrag(null);
    await updateSalesMeeting(drag.id, { meet_at: at.toISOString() });
    void syncCalendarEntry(drag.id);
    load();
  };

  const days = useMemo(() => Array.from({ length: 5 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const today = new Date();

  /* ---- your Outlook, read only (grey blocks); "Make it a meeting" turns one into a meeting ---- */
  const [olOn, setOlOn] = useState<boolean>(() => { try { return !!new URLSearchParams(window.location.search).get("outlook") || localStorage.getItem("cal.outlook") !== "0"; } catch { return true; } });
  const [olPick, setOlPick] = useState<{ ev: OutlookEvent; anchor: DOMRect | null } | null>(null);
  const [fromOl, setFromOl] = useState<OutlookEvent | null>(null);
  const olTo = useMemo(() => addDays(weekStart, 7), [weekStart]);
  // Settings › Calendar › My calendars: Google Calendar, Outlook or both (per person, per account)
  const calSrc = useCalendarSources();
  const olAllowed = calSrc.microsoft && !calSrc.hidden.includes("microsoft:primary");
  const ol = useOutlookEvents(weekStart, olTo, olOn && olAllowed && !!myId);
  const [gOn, setGOn] = useState<boolean>(() => { try { return localStorage.getItem("cal.google") !== "0"; } catch { return true; } });
  const setGShown = (on: boolean) => { setGOn(on); try { localStorage.setItem("cal.google", on ? "1" : "0"); } catch { /* ignore */ } };
  const g = useGoogleEvents(weekStart, olTo, gOn && calSrc.google && !!myId, calSrc.hidden);
  const gHas = calSrc.google && (g.accounts ?? []).some((a) => !calSrc.hidden.includes(`google:${a.id}`));
  /** Outlook ids your entries of the week already stand for. */
  const [olLinked, setOlLinked] = useState<{ ids: Set<string>; slots: { date: Date; startMin: number; endMin: number }[] }>({ ids: new Set(), slots: [] });
  useEffect(() => {
    if (!myId || !(olOn || gOn)) return;
    let alive = true;
    supabase.from("calendar_entries").select("*").eq("user_id", myId).gte("entry_date", isoOf(weekStart)).lte("entry_date", isoOf(addDays(weekStart, 6)))
      .then(({ data }) => {
        if (!alive) return;
        const rows = (data ?? []) as any[];
        setOlLinked({
          ids: new Set(rows.flatMap((r) => [r.outlook_event_id, r.outlook_source_id]).filter(Boolean)),
          slots: rows.map((r) => { const [y, m, dd] = String(r.entry_date).slice(0, 10).split("-").map(Number); return { date: new Date(y, m - 1, dd), startMin: Number(r.start_min) || 0, endMin: Number(r.end_min) || 0 }; }),
        });
      });
    return () => { alive = false; };
  }, [myId, olOn, gOn, weekStart, meetings, blocks]);
  const olShown = useMemo(() => {
    const outside = [...(olOn && olAllowed ? ol.events : []), ...(gOn && gHas ? g.events : [])];
    return outside.length ? outlookNotLogged(outside.filter((e) => !olLinked.ids.has(e.id)), olLinked.slots) : [];
  }, [olOn, olAllowed, ol.events, gOn, gHas, g.events, olLinked]);
  const olCount = olShown.filter((e) => e.src !== "google").length;
  const gCount = olShown.length - olCount;
  const [olInfo, setOlInfo] = useState<DOMRect | null>(null);
  const setOlShown = (on: boolean) => { setOlOn(on); try { localStorage.setItem("cal.outlook", on ? "1" : "0"); } catch { /* ignore */ } };
  // the "other calendars" drop-down (Outlook / Google on and off)
  const [srcOpen, setSrcOpen] = useState(false);
  const srcRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!srcOpen) return;
    const down = (e: MouseEvent) => { if (srcRef.current && !srcRef.current.contains(e.target as Node)) setSrcOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setSrcOpen(false); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [srcOpen]);
  const olOf = (d: Date) => {
    const all = olShown.map((ev) => ({ ev, on: outlookOnDay(ev, d) })).filter((x) => x.on);
    const tags = all.filter((x) => x.on === "allday" || (x.on as { endMin: number }).endMin <= DAY_START || (x.on as { startMin: number }).startMin >= DAY_END);
    return { tags, timed: all.filter((x) => !tags.includes(x)) };
  };
  // Home › an Outlook event: /calendar?outlook=<id>&d=<YYYY-MM-DD>
  const [olWanted, setOlWanted] = useState<{ id: string; day: Date } | null>(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      const id = q.get("outlook"), d = q.get("d");
      if (!id || !d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
      const [y, m, dd] = d.split("-").map(Number);
      return { id, day: new Date(y, m - 1, dd) };
    } catch { return null; }
  });
  useEffect(() => {
    if (!olWanted) return;
    const wk = startOfWeek(olWanted.day);
    if (wk.getTime() !== weekStart.getTime()) { setWeekStart(wk); return; }
    if (ol.loading) return;
    const ev = ol.events.find((x) => x.id === olWanted.id);
    if (ev) setOlPick({ ev, anchor: null });
    setOlWanted(null);
    navigate("/calendar", { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [olWanted, weekStart, ol.loading, ol.events]);

  const load = async () => {
    if (!myId) return;
    setLoading(true);
    const [ms, ds, bs, lk] = await Promise.all([
      loadSalesMeetings(seenIds, isoOf(weekStart), isoOf(addDays(weekStart, 6))).catch(() => []),
      loadMyDeals([myId]).catch(() => []),
      loadSalesBlocks(seenIds, isoOf(weekStart), isoOf(addDays(weekStart, 6))).catch(() => []),
      loadMyLinks(myId).catch(() => ({ companies: [], contacts: [] })),
    ]);
    setMeetings(ms);
    setDeals(ds);
    setBlocks(bs);
    setLinks(lk);
    loadMyInvites(myId).then(setInvites).catch(() => {});
    setLoading(false);
    setBooted(true);
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [seenKey, weekStart.getTime()]);

  /**
   * Meetings that overlap share the width instead of covering each other.
   * Each one gets a lane; the lane count is however many run at once.
   */
  /** Everything on a day, meetings and blocks together, each in its own lane. */
  const dayLanes = (d: Date) => {
    const many = seenIds.length > 1;
    const raw = [
      ...meetings.filter((m) => sameDay(new Date(m.meet_at), d)).map((m) => {
        const at = new Date(m.meet_at);
        const from = at.getHours() * 60 + at.getMinutes();
        return { id: m.id, uid: m.assignee_id ?? myId, from, to: from + durOf(m), m, b: null as any, o: null as OutlookEvent | null };
      }),
      ...blocks.filter((b) => b.entry_date === isoOf(d))
        .map((b) => ({ id: b.id, uid: b.user_id ?? myId, from: b.start_min, to: b.end_min, m: null as any, b, o: null as OutlookEvent | null })),
      ...olOf(d).timed.map(({ ev, on }) => {
        const o = on as { startMin: number; endMin: number };
        const from = Math.max(DAY_START, o.startMin);
        return { id: `ol:${ev.id}`, uid: many ? "__outlook" : myId, from, to: Math.max(from + 15, Math.min(DAY_END, o.endMin)), m: null as any, b: null as any, o: ev as OutlookEvent | null };
      }),
    ].sort((a, b2) => a.from - b2.from || a.to - b2.to);

    if (many) {
      // One column per person who has something today, and their own clashes
      // merged into a single Busy block.
      const present = [...seenIds, "__outlook"].filter((uid) => raw.some((x) => x.uid === uid));
      const slice = 100 / Math.max(1, present.length);
      const out: any[] = [];
      present.forEach((uid, col) => {
        const mine = raw.filter((x) => x.uid === uid);
        let run: any[] = [];
        const flush = () => {
          if (!run.length) return;
          out.push({
            ...run[0],
            from: Math.min(...run.map((r) => r.from)),
            to: Math.max(...run.map((r) => r.to)),
            left: col * slice, width: slice, lane: 0, merged: run.length,
          });
          run = [];
        };
        mine.forEach((x) => {
          if (run.length && x.from < Math.max(...run.map((r) => r.to))) run.push(x);
          else { flush(); run = [x]; }
        });
        flush();
      });
      return out;
    }

    const items = raw;
    const free: number[] = [];
    const placed = items.map((x) => {
      let lane = free.findIndex((end) => end <= x.from);
      if (lane === -1) { lane = free.length; free.push(x.to); } else { free[lane] = x.to; }
      return { ...x, lane };
    });
    return placed.map((x, _i, all) => {
      const lanes = all.filter((o) => o.from < x.to && o.to > x.from)
                       .reduce((n, o) => Math.max(n, o.lane + 1), 1);
      return { ...x, lanes, left: (x.lane / lanes) * 100, width: 100 / lanes, merged: 1 };
    });
  };
  const dayBlocks = (d: Date) => dayLanes(d).filter((x: any) => x.b);


  const statOf = (uid: string) => {
    const ms = meetings.filter((m) => (m.assignee_id ?? myId) === uid);
    const bs = blocks.filter((b) => (b.user_id ?? myId) === uid);
    const hrs = (m: number) => (m / 60).toFixed(1).replace(/\.0$/, "");
    if (scLine === "hours") return { v: hrs(ms.reduce((n, m) => n + durOf(m), 0)), u: "h", sub: `${ms.length} meetings` };
    if (scLine === "deals") return { v: String(new Set(ms.map((m) => m.tracking_id).filter(Boolean)).size), u: " deals", sub: `${new Set(ms.map((m) => m.company_name).filter(Boolean)).size} companies` };
    if (scLine === "blocks") return { v: hrs(bs.reduce((n, b) => n + Math.max(0, b.end_min - b.start_min), 0)), u: "h", sub: `${bs.length} blocks` };
    return { v: String(ms.length), u: "", sub: KINDS.map((k) => ({ k, n: ms.filter((m) => m.kind === k.id).length })).filter((x) => x.n).map((x) => `${x.n} ${x.k.label}`).join(" · ") || "none yet" };
  };
  const todaysMine = meetings.filter((m) => (m.assignee_id ?? myId) === myId && sameDay(new Date(m.meet_at), today)).sort((a, b) => +new Date(a.meet_at) - +new Date(b.meet_at));
  const nextUp = todaysMine.find((m) => new Date(m.meet_at).getTime() + durOf(m) * 60000 > Date.now());

  const atThisWeek = startOfWeek(new Date()).getTime() === startOfWeek(weekStart).getTime();
  return (
    <div className="sc cal-ov cal-v3 cal-mod" aria-busy={loading}>
      <header className="cv-bar">
        <div className="cv-l">
          <button className="cal-home" onClick={() => navigate("/home")} aria-label="Back to home" title="Home">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <div className="cv-title">
            <h1 className="cal-title">Calendar</h1>
            <span className="cv-title-sub">Sales · Week {isoWeekOf(weekStart)}</span>
          </div>
          <div className="cv-nav">
            {/* Today only shows once you leave this week (it slides in and out) */}
            <span className={`cv-nav-todaywrap ${atThisWeek ? "is-here" : ""}`} aria-hidden={atThisWeek}>
              <span className="cv-nav-todayin">
                <button className="cv-nav-today" onClick={() => moveTo(new Date())} title="Jump to this week (T)" tabIndex={atThisWeek ? -1 : 0}>Today</button>
                <span className="cv-nav-sep" />
              </span>
            </span>
            <button className="cv-nav-arrow" onClick={() => moveTo(addDays(weekStart, -7))} aria-label="Previous week" title="Previous (←)">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <div className="cv-nav-range-wrap">
              <button className={`cv-nav-range ${jumpOpen ? "is-open" : ""}`} onClick={() => setJumpOpen((v) => !v)} title="Pick a date">
                <span key={weekStart.getTime()} className={navDir === 1 ? "is-next" : "is-prev"}>
                  {weekStart.toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                  {" – "}
                  {addDays(weekStart, mk.on ? 6 : 4).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                </span>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
              </button>
              {jumpOpen && <JumpPicker value={weekStart} onPick={moveTo} onClose={() => setJumpOpen(false)} />}
            </div>
            <button className="cv-nav-arrow" onClick={() => moveTo(addDays(weekStart, 7))} aria-label="Next week" title="Next (→)">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18l6-6-6-6" /></svg>
            </button>
          </div>
        </div>

        {/* One line of figures: the measure you pick, for everyone on screen. */}
        {mk.on ? <MarketingStats mk={mk} view="week" /> : (
        <div className="cv-stats">
          <div className="cv-line" ref={lineRef}>
            <button type="button" className={`cv-line-btn ${lineOpen ? "is-open" : ""}`} onClick={() => setLineOpen((v) => !v)} title="What the figures count">
              {SC_LINES.find((l) => l.id === scLine)?.label}
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
            </button>
            {lineOpen && (
              <div className="cv-line-pop" role="listbox">
                {SC_LINES.map((l) => (
                  <button key={l.id} type="button" role="option" aria-selected={scLine === l.id} className={scLine === l.id ? "is-on" : ""}
                    onClick={() => { setScLine(l.id); setLineOpen(false); try { localStorage.setItem("sc.statLine", l.id); } catch { /* ignore */ } }}>
                    <b>{l.label}</b><small>{l.hint}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
          {seenIds.slice(0, 4).map((uid) => {
            const st = statOf(uid);
            return (
              <div key={uid} className="cv-stat" title={`${uid === myId ? "You" : nameOf(uid)}: ${st.v}${st.u} · ${st.sub}`}>
                {viewingOther && <i className="cv-stat-dot" style={{ background: colourOf(uid) }} />}
                {viewingOther && <span className="cv-stat-who">{uid === myId ? "You" : (nameOf(uid) || "").split(" ")[0]}</span>}
                <b>{st.v}<em>{st.u}</em></b>
                {!viewingOther && <span className="cv-stat-sub">{st.sub}</span>}
              </div>
            );
          })}
          <div className={`cv-stat is-today ${nextUp ? "is-next" : ""}`} title="Today">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
            <span>{nextUp ? `Next ${hhmm(new Date(nextUp.meet_at))} · ${nextUp.company_name ?? nextUp.title ?? "Meeting"}` : todaysMine.length ? "Done for today" : "Nothing today"}</span>
          </div>
        </div>
        )}

        <div className="cv-r">
          {!mk.on && people.length > 1 && (
            <div className="cal-who" ref={whoRef}>
              <button type="button" className={`cal-who-btn ${whoOpen ? "is-open" : ""}`}
                onClick={() => setWhoOpen((v) => !v)} aria-expanded={whoOpen}>
                <span className="cal-who-stack">
                  {seenIds.slice(0, 4).map((uid, i) => (
                    <i key={uid} style={{ background: colourOf(uid), zIndex: 4 - i }}>
                      <PicOr id={uid}>{(uid === myId ? "You" : nameOf(uid) || "?").slice(0, 1).toUpperCase()}</PicOr>
                    </i>
                  ))}
                </span>
                <span className="cal-who-txt">
                  <b>{alsoView.length === 0 ? "My calendar" : `You + ${alsoView.length}`}</b>
                </span>
                <svg className="cal-who-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6"/></svg>
              </button>

              {whoOpen && (() => {
                const me = people.find((pp) => pp.id === myId);
                const wq = whoQ.trim().toLowerCase();
                const others = people.filter((pp) => pp.id !== myId && (!wq || pp.name.toLowerCase().includes(wq) || pp.role.toLowerCase().includes(wq)));
                return (
                <div className="cal-who-pop cwp" role="listbox" aria-multiselectable="true">
                  <div className="cwp-head">
                    <span><b>Calendars on your week</b><small>Lay up to three colleagues over yours</small></span>
                    <em className={alsoView.length >= 3 ? "is-full" : ""}>{alsoView.length}/3</em>
                  </div>
                  {people.length > 7 && (
                    <label className="cwp-search">
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /></svg>
                      <input autoFocus value={whoQ} placeholder="Find a colleague…" onChange={(x) => setWhoQ(x.target.value)} />
                    </label>
                  )}
                  {me && (
                    <div className="cwp-me">
                      <span className="cwp-av" style={{ background: colourOf(myId) }}><PicOr name={me.name}>{(me.name || "?").slice(0, 1).toUpperCase()}</PicOr></span>
                      <span className="cwp-t"><b>{me.name} <i>you</i></b><small>Always shown</small></span>
                    </div>
                  )}
                  <div className="cwp-list">
                    {others.length === 0 && <p className="cwp-empty">{wq ? "Nobody matches." : "Nobody else to show."}</p>}
                    {others.map((pp, i) => {
                      const on = seenIds.includes(pp.id);
                      const full = !on && alsoView.length >= 3;
                      return (
                        <button key={pp.id} type="button" role="option" aria-selected={on}
                          className={`cwp-row ${on ? "is-on" : ""} ${full ? "is-full" : ""}`}
                          style={{ ["--c" as string]: colourOf(pp.id), animationDelay: `${Math.min(i, 12) * 18}ms` }}
                          disabled={full} title={full ? "Three colleagues already — take one off first" : undefined}
                          onClick={() => toggleView(pp.id)}>
                          <span className="cwp-av"><PicOr name={pp.name}>{(pp.name || "?").slice(0, 1).toUpperCase()}</PicOr></span>
                          <span className="cwp-t"><b>{pp.name}</b><small>{pp.role.replace(/_/g, " ")}</small></span>
                          <span className="cwp-tick" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
                        </button>
                      );
                    })}
                  </div>
                  {alsoView.length > 0 && (
                    <button type="button" className="cwp-clear" onClick={() => setAlsoView([])}>Only my calendar</button>
                  )}
                </div>
                );
              })()}
            </div>
          )}
          <div className="cv-icons">
          <MarketingSwitch mk={mk} />
          {!mk.on && (olAllowed || gHas) && (() => {
            const olWarn = olOn && !ol.loading && (!!ol.error || !ol.connected);
            const gWarn = gOn && !g.loading && !!g.error;
            const shownN = (olOn && ol.connected && !ol.error ? olCount : 0) + (gOn && !g.error ? gCount : 0);
            const anyOn = (olAllowed && olOn) || (gHas && gOn);
            return (
            <div className="cal-src-wrap" ref={srcRef}>
              <button type="button" className={`cal-gear cal-srcbtn ${anyOn ? "is-on" : ""} ${olWarn || gWarn ? "is-warn" : ""} ${srcOpen ? "is-open" : ""}`}
                onClick={() => setSrcOpen((v) => !v)} aria-haspopup="menu" aria-expanded={srcOpen}
                title={anyOn ? `Other calendars: ${[olAllowed && olOn ? "Outlook" : "", gHas && gOn ? "Google" : ""].filter(Boolean).join(" + ")}` : "Other calendars: hidden"}>
                <span className="cal-src-glyphs" aria-hidden="true">
                  {olAllowed && <span className={`cal-src-g is-ol ${olOn ? "is-on" : ""}`}><OlIco s={13} /></span>}
                  {gHas && <span className={`cal-src-g is-g ${gOn ? "is-on" : ""}`}><GIco s={13} /></span>}
                </span>
                <svg className="cal-src-chev" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                {shownN > 0 && <span className="cal-olbtn-n">{shownN}</span>}
              </button>
              {srcOpen && (
                <div className="cal-src-menu" role="menu" aria-label="Other calendars">
                  <div className="cal-src-head"><b>Other calendars</b><small>Show their events in your agenda</small></div>
                  {olAllowed && (
                    <div className={`cal-src-row is-ol ${olOn ? "is-on" : ""}`}>
                      <span className="cal-src-ico"><OlIco s={17} /></span>
                      <span className="cal-src-t">
                        <b>Outlook</b>
                        <small className={olWarn ? "is-warn" : ""}>
                          {!olOn ? "Hidden" : ol.loading ? "Loading…" : !ol.connected ? "Not connected" : ol.error ? "Couldn't load it" : `${olCount} event${olCount === 1 ? "" : "s"} in view`}
                        </small>
                      </span>
                      {olWarn && <button type="button" className="cal-src-fix" onClick={(x) => { setSrcOpen(false); setOlInfo(x.currentTarget.getBoundingClientRect()); }}>{!ol.connected ? "Connect" : "Fix"}</button>}
                      <button type="button" role="menuitemcheckbox" aria-checked={olOn} className={`cal-src-sw ${olOn ? "is-on" : ""}`} onClick={() => setOlShown(!olOn)} aria-label={olOn ? "Hide Outlook events" : "Show Outlook events"}><i /></button>
                    </div>
                  )}
                  {gHas && (
                    <div className={`cal-src-row is-g ${gOn ? "is-on" : ""}`}>
                      <span className="cal-src-ico"><GIco s={17} /></span>
                      <span className="cal-src-t">
                        <b>Google Calendar</b>
                        <small className={gWarn ? "is-warn" : ""} title={gWarn ? g.error : undefined}>
                          {!gOn ? "Hidden" : g.loading ? "Loading…" : g.error ? "Couldn't load it" : `${gCount} event${gCount === 1 ? "" : "s"} in view`}
                        </small>
                      </span>
                      {gWarn && <button type="button" className="cal-src-fix" onClick={() => g.reload()}>Retry</button>}
                      <button type="button" role="menuitemcheckbox" aria-checked={gOn} className={`cal-src-sw ${gOn ? "is-on" : ""}`} onClick={() => setGShown(!gOn)} aria-label={gOn ? "Hide Google Calendar events" : "Show Google Calendar events"}><i /></button>
                    </div>
                  )}
                  <button type="button" className="cal-src-more" onClick={() => { setSrcOpen(false); navigate("/settings", { state: { settingsView: "calendarpage" } }); }}>
                    Choose which calendars and accounts <span aria-hidden="true">→</span>
                  </button>
                </div>
              )}
            </div>
            );
          })()}
          <div className="cal-bell-wrap" ref={bellRef}>
          <button className="cal-bell" onClick={() => setTrayOpen((v) => !v)}
            aria-label={`${invites.length} invitations`} title="Invitations">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/></svg>
            {invites.length > 0 && <span className="cal-bell-dot">{invites.length}</span>}
          </button>
          {trayOpen && (
            <InvitesTray invites={invites} userId={myId}
              unit={() => "d"}
              onChanged={() => { load(); }}
              onClose={() => setTrayOpen(false)} />
          )}
        </div>
          {!mk.on && (
          <button className="cal-btn cal-gear" onClick={() => setShowSettings(true)} aria-label="Calendar settings" title="Calendar settings">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          </button>
          )}
          </div>
          <button className={`cv-todo-btn ${todoOpen ? "is-on" : ""}`} onClick={toggleTodo} title={todoOpen ? "Hide your to-do" : "Show your to-do"} aria-pressed={todoOpen}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" /></svg>
            To-do
          </button>
        </div>
      </header>

      <div className={`cv-main ${todoOpen ? "has-todo" : ""}`}>
      <section className="cv-cal">
      {mk.on ? <MarketingCalendar mk={mk} view="week" weekStart={weekStart} monthAnchor={weekStart} /> : (
      <div className="sc-grid" style={{ ["--sc-h" as string]: `${HOURS.length * 62}px` }}>
        <div className="sc-corner" />

        <div className="sc-head-days">
          {days.map((d, i) => (
            <div className={`sc-head-day ${sameDay(d, today) ? "is-today" : ""}`} key={isoOf(d)}>
              {(() => {
                const n = meetings.filter((m) => (m.assignee_id ?? myId) === myId && sameDay(new Date(m.meet_at), d)).length;
                return (
                  <>
                    <span className="cv-hd-date">{d.getDate()}</span>
                    <span className="cv-hd-txt">
                      <span className="sc-dow">
                        {DOW[i]}
                        {hoursByDay[d.getDay()]?.remote && <em className="cv-hd-tag" title="Remote day">Remote</em>}
                      </span>
                      <span className="cv-hd-load">
                        <span className="cv-hd-bar"><i className="is-done" style={{ width: `${Math.min(100, n * 25)}%` }} /></span>
                        <b>{n}</b><em>&nbsp;{n === 1 ? "meeting" : "meetings"}</em>
                      </span>
                    </span>
                  </>
                );
              })()}
            </div>
          ))}
        </div>

        <div className="sc-times">
          {HOURS.map((h) => (
            <div className="sc-time" key={h}>
              <span>{fmtHour(h)}</span>
            </div>
          ))}
        </div>

        <div className="sc-days">
          {days.map((d) => (
            <div className={`sc-col ${sameDay(d, today) ? "is-today" : ""} ${drag ? "is-dropping" : ""} ${hoursByDay[d.getDay()]?.remote ? "is-remote" : ""}`}
              key={isoOf(d)}
              ref={(el) => { colRefs.current[isoOf(d)] = el; }}
              onMouseUp={(e) => { setDropAt(null); dropOn(d, e.clientY); }}
              onMouseMove={(e) => {
                if (!drag) return;
                const mv = meetings.find((x) => x.id === drag.id);
                if (!mv) return;
                const box = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientY - box.top) / box.height));
                const min = Math.round((DAY_START + ratio * SPAN - drag.grab) / 15) * 15;
                if (!dropAt || dropAt.iso !== isoOf(d) || dropAt.min !== min) setDropAt({ iso: isoOf(d), min, len: durOf(mv) });
              }}>
              {drag && dropAt && dropAt.iso === isoOf(d) && (
                <span className="cv-ghost is-move" style={{ top: `${((dropAt.min - DAY_START) / SPAN) * 100}%`, height: `${(dropAt.len / SPAN) * 100}%` }}>
                  <b>Move here</b>
                  <em>{hhmm(new Date(2000, 0, 1, Math.floor(dropAt.min / 60), dropAt.min % 60))} · {dropAt.len} min</em>
                </span>
              )}
              {days.some((x) => sameDay(x, today)) && (() => {
                const nm = today.getHours() * 60 + today.getMinutes();
                if (nm < DAY_START || nm > DAY_END) return null;
                return (
                  <span className={`sc-now ${sameDay(d, today) ? "" : "is-faint"}`} style={{ top: `${((nm - DAY_START) / SPAN) * 100}%` }}>
                    {sameDay(d, today) && <em>{hhmm(today)}</em>}
                  </span>
                );
              })()}
              {(() => {
                const hd = hoursByDay[d.getDay()];
                if (!hd) return null;
                const pc = (m: number) => ((m - DAY_START) / SPAN) * 100;
                if (hd.closed) return <span className="sc-off is-closed" style={{ top: 0, height: "100%" }} />;
                return (
                  <>
                    {hd.work_from > DAY_START && (
                      <span className="sc-off" style={{ top: 0, height: `${pc(hd.work_from)}%` }} />
                    )}
                    {hd.work_to < DAY_END && (
                      <span className="sc-off" style={{ top: `${pc(hd.work_to)}%`, height: `${100 - pc(hd.work_to)}%` }} />
                    )}
                    {hd.lunch_from != null && hd.lunch_to != null && (
                      <span className="sc-lunch"
                        style={{ top: `${pc(hd.lunch_from)}%`, height: `${pc(hd.lunch_to) - pc(hd.lunch_from)}%` }} />
                    )}
                  </>
                );
              })()}

              {HOURS.map((h) => (
                <button className="sc-slot" key={h} data-at={fmtHour(h)}
                  onClick={() => setDraft({ day: d, hour: h })}
                  aria-label={`Book a meeting at ${fmtHour(h)}`} />
              ))}

              {(() => {
                const tags = olOf(d).tags;
                if (!tags.length) return null;
                return (
                  <span className="cal-oltags">
                    {tags.slice(0, 3).map(({ ev, on }) => (
                      <button type="button" key={ev.id} className={`cal-oltag ${ev.src === "google" ? "is-g" : ""}`} title={`${ev.subject} · ${on === "allday" ? "All day" : `${outlookTime(ev.start)} – ${outlookTime(ev.end)}`} · ${srcName(ev)}`}
                        onClick={(x) => { x.stopPropagation(); setOlPick({ ev, anchor: x.currentTarget.getBoundingClientRect() }); }}>
                        {on === "allday" ? null : <b>{outlookTime(ev.start)}</b>}<span>{ev.subject}</span>
                      </button>
                    ))}
                    {tags.length > 3 && <em>+{tags.length - 3}</em>}
                  </span>
                );
              })()}
              {dayLanes(d).filter((x: any) => x.o).map(({ o, from, to, left, width, merged, lane }: any, oi: number) => (
                <div key={`ol-${o.id}`} className={`cal-ol ${o.src === "google" ? "is-g" : ""} ${to - from <= 45 ? "is-short" : ""} ${merged === 1 && o.joinUrl ? "has-join" : ""} ${merged === 1 && o.joinUrl && Date.now() >= new Date(o.start).getTime() - 600000 && Date.now() < new Date(o.end).getTime() ? "has-live" : ""} is-${o.showAs}`}
                  style={{ top: `${((from - DAY_START) / SPAN) * 100}%`, height: `${((to - from) / SPAN) * 100}%`, left: `calc(${left}% + 3px)`, width: `calc(${width}% - 6px)`, zIndex: 1 + (lane ?? 0), ["--i" as string]: oi }}
                  role="button" tabIndex={0} title={`${o.subject} · ${srcName(o)}`}
                  onMouseDown={(x) => x.stopPropagation()}
                  onClick={(x) => { x.stopPropagation(); setOlPick({ ev: o, anchor: x.currentTarget.getBoundingClientRect() }); }}
                  onKeyDown={(x) => { if (x.key === "Enter") setOlPick({ ev: o, anchor: x.currentTarget.getBoundingClientRect() }); }}>
                  <span className="cal-ol-title">{merged > 1 ? `${merged} in ${srcName(o)}` : o.subject}</span>
                  <span className="cal-ol-time">{hhmm(new Date(2000, 0, 1, Math.floor(from / 60), from % 60))} – {hhmm(new Date(2000, 0, 1, Math.floor(to / 60), to % 60))}{merged === 1 && placeOf(o) ? ` · ${placeOf(o)}` : ""}</span>
                  {merged === 1 && <JoinCall ev={o} />}
                </div>
              ))}
              {dayBlocks(d).map(({ b, left, width, merged }: any, bi: number) => {
                const top = ((b.start_min - DAY_START) / SPAN) * 100;
                const h = ((b.end_min - b.start_min) / SPAN) * 100;
                return (
                  <div className={`sc-ev ${b.invite_id ? "is-invited" : "is-work"} ${opaque(b.user_id ?? myId) || merged > 1 ? "is-opaque" : ""}`} key={b.id}
                    style={{
                      top: `${Math.max(0, top)}%`, height: `${Math.max(3.5, h)}%`,
                      left: `calc(${left}% + 3px)`,
                      width: `calc(${width}% - 6px)`,
                      zIndex: 1,
                      ["--i" as string]: bi,
                      ...(viewingOther ? {
                        borderLeftColor: colourOf(b.user_id ?? myId),
                        background: `color-mix(in srgb, ${colourOf(b.user_id ?? myId)} 14%, #fff)`,
                      } : null),
                    }}
                    title={opaque(b.user_id ?? myId) || merged > 1
                      ? `${nameOf(b.user_id ?? myId)} · busy`
                      : (b.notes ?? b.title)}>
                    <span className="sc-ev-top">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M4 12h16M4 17h10"/></svg>
                      <b>{merged > 1 ? `Busy · ${merged}` : opaque(b.user_id ?? myId) ? "Busy" : (b.title || (b.invite_id ? "Invited" : "Work"))}</b>
                      <em>{String(Math.floor(b.start_min / 60)).padStart(2, "0")}:{String(b.start_min % 60).padStart(2, "0")}</em>
                    </span>
                    {(b.company_name || b.contact_name || b.notes) && (
                      <span className="sc-ev-title">
                        {b.company_name ?? b.contact_name ?? b.notes}
                      </span>
                    )}
                    {!opaque(b.user_id ?? myId) && merged === 1 && (
                    <span className="sc-ev-acts">
                      <button className={`sc-ev-del ${killing === b.id ? "is-armed" : ""}`}
                        title={killing === b.id ? "Click again to remove" : "Remove"}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (killing !== b.id) {
                            setKilling(b.id);
                            window.setTimeout(() => setKilling((k) => (k === b.id ? null : k)), 3000);
                            return;
                          }
                          setKilling(null);
                          deleteSalesBlock(b.id).then(load);
                        }}
                        aria-label="Remove">
                        {killing === b.id ? "Sure?" : (
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>
                        )}
                      </button>
                    </span>
                    )}
                  </div>
                );
              })}

              {dayLanes(d).filter((x: any) => x.m).map(({ m, left, width, merged }: any, mi: number) => {
                const at = new Date(m.meet_at);
                const mins = at.getHours() * 60 + at.getMinutes();
                const top = ((mins - DAY_START) / SPAN) * 100;
                const kind = KINDS.find((k) => k.id === m.kind) ?? KINDS[2];
                return (
                  <div className={`sc-ev is-${m.kind} ${m.status === "won" ? "is-won" : m.status === "lost" ? "is-lost" : ""} ${opaque(m.assignee_id ?? myId) || merged > 1 ? "is-opaque" : ""}`}
                    key={m.id}
                    style={{
                      top: `${Math.max(0, top)}%`,
                      height: `${Math.max(3.5, (durOf(m) / SPAN) * 100)}%`,
                      left: `calc(${left}% + 3px)`,
                      width: `calc(${width}% - 6px)`,
                      zIndex: 2,
                      ["--i" as string]: mi + 1,
                      ...(viewingOther ? {
                        borderLeftColor: colourOf(m.assignee_id ?? myId),
                        background: `color-mix(in srgb, ${colourOf(m.assignee_id ?? myId)} 14%, #fff)`,
                      } : null),
                    }}
                    onMouseDown={(e) => {
                      if ((e.target as HTMLElement).closest(".sc-ev-acts")) return;
                      if (opaque(m.assignee_id ?? myId) || merged > 1) return;
                      const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      const grabbed = ((e.clientY - box.top) / box.height) * durOf(m);
                      setDrag({ id: m.id, grab: grabbed });
                    }}
                    onClick={(e) => {
                      // A drag should not also open the editor.
                      if (drag) { e.preventDefault(); return; }
                      if (opaque(m.assignee_id ?? myId) || merged > 1) return;
                      setEditing(m);
                    }}
                    title={opaque(m.assignee_id ?? myId) || merged > 1
                      ? `${nameOf(m.assignee_id ?? myId)} · busy`
                      : [m.company_name, m.title, m.notes].filter(Boolean).join(" · ")}>
                    <span className="sc-ev-top">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={kind.icon} /></svg>
                      <b>{merged > 1 ? `Busy · ${merged}` : opaque(m.assignee_id ?? myId) ? "Busy" : m.company_name}</b>
                      <em>{hhmm(at)}–{hhmm(new Date(at.getTime() + durOf(m) * 60000))}</em>
                    </span>
                    {merged === 1 && !opaque(m.assignee_id ?? myId) && <span className="sc-ev-title">{m.title}</span>}
                    {merged === 1 && !opaque(m.assignee_id ?? myId) && m.notes && <span className="sc-ev-note">{m.notes}</span>}
                    {!opaque(m.assignee_id ?? myId) && merged === 1 && (
                    <span className="sc-ev-acts">
                      <button title="Edit"
                        onClick={(e) => { e.stopPropagation(); setEditing(m); }}
                        aria-label="Edit meeting">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
                      </button>
                      {m.tracking_id && (
                        <button title="Open the deal"
                          onClick={(e) => { e.stopPropagation(); navigate(`/sales?tracking=${m.tracking_id}`); }}
                          aria-label="Open the deal">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17L17 7M9 7h8v8"/></svg>
                        </button>
                      )}
                      <button className={`sc-ev-del ${killing === m.id ? "is-armed" : ""}`}
                        title={killing === m.id ? "Click again to remove" : "Remove"}
                        onClick={(e) => {
                          e.stopPropagation();
                          // Two taps to delete: the first arms it, the second does it.
                          if (killing !== m.id) {
                            setKilling(m.id);
                            window.setTimeout(() => setKilling((k) => (k === m.id ? null : k)), 3000);
                            return;
                          }
                          setKilling(null);
                          deleteSalesMeeting(m.id).then(load);
                        }}
                        aria-label="Remove meeting">
                        {killing === m.id ? "Sure?" : (
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>
                        )}
                      </button>
                    </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      )}

      </section>
      <aside className="cv-todo" aria-label="Your to-do" aria-hidden={!todoOpen}>
        <div className="cv-todo-in">{(todoOpen || todoSeen) && <HomeTodo />}</div>
      </aside>
      </div>

      <PageCover show={!booted && !!myId} label="Loading the sales calendar" />

      {showSettings && (
        // A rep only gets the time-off tab; targets, cutoffs and work types
        // belong to delivery, so they go in empty and stay hidden by role.
        <CalendarSettingsModal
          types={[]}
          setTypes={() => {}}
          targets={{ minPerDay: 0, minPerWeek: 0, minPerMonth: 0, highPerDay: 0, highPerWeek: 0, highPerMonth: 0 }}
          setTargets={() => {}}
          hideTargets
          vacationAllowance={vacAllowance}
          onClose={() => setShowSettings(false)}
        />
      )}

      {olInfo && (
        <OutlookStatusCard anchor={olInfo} connected={ol.connected} error={ol.error}
          onRetry={() => { setOlInfo(null); ol.reload(); }} onConnect={() => { setOlInfo(null); void connectOutlook(); }}
          onHide={() => { setOlInfo(null); setOlShown(false); }} onClose={() => setOlInfo(null)} />
      )}
      {olPick && (
        <OutlookCard ev={olPick.ev} anchor={olPick.anchor} logLabel="Make it a meeting"
          onLog={() => { const ev = olPick.ev; const s = new Date(ev.start); setOlPick(null); setFromOl(ev); setDraft({ day: new Date(s.getFullYear(), s.getMonth(), s.getDate()), hour: s.getHours() }); }}
          onClose={() => setOlPick(null)} />
      )}

      {(draft || editing) && (
        <NewMeeting
          edit={editing}
          fromOutlook={editing ? null : fromOl}
          day={editing ? new Date(`${editing.meet_at.slice(0, 10)}T00:00:00`) : draft!.day}
          hour={editing ? Math.floor(new Date(editing.meet_at).getHours()) : draft!.hour}
          deals={deals}
          userId={myId}
          hours={HOURS}
          links={links}
          onClose={() => { setDraft(null); setEditing(null); setFromOl(null); }}
          onSaved={() => { setDraft(null); setEditing(null); setFromOl(null); load(); }}
        />
      )}
    </div>
  );
}

function NewMeeting({ day, hour, deals, userId, hours, links, edit, fromOutlook, onClose, onSaved }: {
  day: Date; hour: number; hours: number[];
  /** Made from an Outlook event: its title and time, and the new entry points back at it. */
  fromOutlook?: OutlookEvent | null;
  /** When set, the modal edits that meeting instead of creating one. */
  edit?: SalesMeeting | null;
  deals: { id: string; label: string; phase_id: string | null }[];
  links: { companies: { id: string; label: string }[]; contacts: { id: string; label: string }[] };
  userId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  /** A rep's week is meetings and the work around them, so the modal does both. */
  const [mode, setMode] = useState<"meeting" | "work">("meeting");
  /** A meeting is with a company, or with loose contacts. */
  const [withWhat, setWithWhat] = useState<"company" | "contacts">("company");
  const [companyId, setCompanyId] = useState("");
  const [people, setPeople] = useState<string[]>([]);
  const [coContacts, setCoContacts] = useState<{ id: string; label: string }[]>([]);
  const [coDeals, setCoDeals] = useState<{ id: string; label: string; phase_id: string | null }[]>([]);
  const [dealId, setDealId] = useState("");

  // Picking a company brings its people and any open deals it has.
  useEffect(() => {
    if (!companyId) { setCoContacts([]); setCoDeals([]); setDealId(""); return; }
    (async () => {
      const [cs, ds] = await Promise.all([
        contactsOfCompany(companyId).catch(() => []),
        dealsForCompany(companyId).catch(() => []),
      ]);
      setCoContacts(cs);
      setCoDeals(ds);
      setDealId(ds[0]?.id ?? "");
      setPeople([]);
    })();
  }, [companyId]);
  const olSlot = useMemo(() => {
    if (!fromOutlook) return null;
    const on = outlookOnDay(fromOutlook, day);
    if (!on || on === "allday") return null;
    const s = Math.round(on.startMin / 15) * 15;
    return { s, e: Math.max(s + 15, Math.round(on.endMin / 15) * 15) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [title, setTitle] = useState(fromOutlook?.subject ?? "");
  const [kind, setKind] = useState<MeetingKind>(fromOutlook ? (fromOutlook.online ? "teams" : fromOutlook.location ? "in_person" : "teams") : "teams");
  const [startMin, setStartMin] = useState(olSlot?.s ?? hour * 60);
  const [endMin, setEndMin] = useState(olSlot?.e ?? hour * 60 + 60);
  const [note, setNote] = useState("");
  /** Colleagues summoned to this, on either kind of event. */
  const [summon, setSummon] = useState<string[]>([]);
  const [mateQ, setMateQ] = useState("");
  const [mates, setMates] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    Promise.all([supabase.from("profiles").select("id, first_name, last_name, username, email"), loadInactiveIds().catch(() => new Set<string>())])
      .then(([{ data }, former]) => {
        setMates(((data ?? []) as any[])
          .filter((p) => p.id !== userId && !former.has(p.id))
          .map((p) => ({
            id: p.id,
            label: [p.first_name, p.last_name].filter(Boolean).join(" ") || p.username || p.email || "Unnamed",
          }))
          .sort((a, b) => a.label.localeCompare(b.label)));
      });
  }, [userId]);

  /** Who is already booked while this event runs. */
  const [busy2, setBusy2] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!mates.length) return;
    const at = new Date(day);
    busyAt(mates.map((m) => m.id), isoOf(at), startMin, endMin, edit?.id)
      .then(setBusy2).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mates, day, startMin, endMin]);
  const [linkKind, setLinkKind] = useState<"none" | "company" | "contact">("none");
  const [linkId, setLinkId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(!edit);

  // Reopening a meeting fills the form with what it already says.
  useEffect(() => {
    if (!edit) return;
    loadMeetingDetail(edit.id).then((d) => {
      if (!d) { setLoaded(true); return; }
      setTitle(d.title);
      setKind(d.meeting_kind);
      setStartMin(d.start_min);
      setEndMin(d.end_min);
      setNote(d.notes ?? "");
      setPeople(d.contact_ids);
      setSummon(d.summoned_ids);
      if (d.company_id) { setWithWhat("company"); setCompanyId(d.company_id); }
      else setWithWhat("contacts");
      setDealId(d.tracking_id ?? "");
      setLoaded(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);


  // Moving the start carries the end along, so it can never end before it starts.
  const setStart = (v: number) => {
    const span = endMin - startMin;
    setStartMin(v);
    setEndMin(v + Math.max(15, span));
  };

  /** Made from an Outlook event: point the new entry at it, and leave Outlook alone (true = linked). */
  const linkOutlook = async (entryId: string): Promise<boolean> => {
    if (!fromOutlook) return false;
    const { error } = await supabase.from("calendar_entries").update({ outlook_source_id: fromOutlook.id }).eq("id", entryId);
    if (error && /outlook_source_id/i.test(error.message)) window.alert(OUTLOOK_EVENTS_SQL);
    return true;
  };

  /** Invite whoever was summoned to the event just created. */
  const sendInvites = async (entryId: string) => {
    if (!summon.length) return null;
    return inviteToEntry(entryId, userId, summon.map((s) => ({ id: s, billable: 0 })), "sales");
  };

  const save = async () => {
    if (!title.trim()) { setErr(mode === "meeting" ? "Give the meeting a name." : "Give the block a title."); return; }
    setBusy(true); setErr(null);

    if (edit) {
      const at = new Date(day);
      const e = await saveMeetingEdit({
        id: edit.id, organiser_id: userId,
        tracking_id: dealId || null,
        phase_id: coDeals.find((d) => d.id === dealId)?.phase_id ?? null,
        company_id: withWhat === "company" ? companyId : null,
        title: title.trim(),
        entry_date: isoOf(at),
        date_key: `${at.getFullYear()}-${at.getMonth()}-${at.getDate()}`,
        start_min: startMin, end_min: endMin,
        meeting_kind: kind, notes: note.trim() || null,
        contact_ids: people, summoned_ids: summon,
      });
      setBusy(false);
      if (e) { setErr(e); return; }
      void syncCalendarEntry(edit.id);
      onSaved();
      return;
    }

    if (mode === "meeting") {
      if (withWhat === "company" && !companyId) { setBusy(false); setErr("Pick a company."); return; }
      if (withWhat === "contacts" && people.length === 0) { setBusy(false); setErr("Pick at least one contact."); return; }
      const at = new Date(day);
      at.setHours(Math.floor(startMin / 60), startMin % 60, 0, 0);
      const deal = coDeals.find((d) => d.id === dealId);
      const res = await createSalesMeeting({
        tracking_id: dealId || null,
        phase_id: deal?.phase_id ?? null,
        company_id: withWhat === "company" ? companyId : null,
        title: title.trim(), meet_at: at.toISOString(), duration_min: Math.max(15, endMin - startMin),
        kind, assignee_id: userId, contact_ids: people,
      });
      setBusy(false);
      if (res.error) { setErr(res.error); return; }
      if (res.id) {
        const iErr = await sendInvites(res.id);
        if (!(await linkOutlook(res.id))) void syncCalendarEntry(res.id);
        if (iErr) { setErr(`Meeting saved, but the invitations failed: ${iErr}`); return; }
      }
    } else {
      const res = await createSalesBlock({
        user_id: userId, title: title.trim(),
        date_key: `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`,
        entry_date: isoOf(day), start_min: startMin, end_min: endMin,
        notes: note.trim() || null,
        company_id: linkKind === "company" ? linkId || null : null,
        contact_id: linkKind === "contact" ? linkId || null : null,
      });
      setBusy(false);
      if (res.error) { setErr(res.error); return; }
      if (res.id) {
        const iErr = await sendInvites(res.id);
        if (!(await linkOutlook(res.id))) void syncCalendarEntry(res.id);
        if (iErr) { setErr(`Block saved, but the invitations failed: ${iErr}`); return; }
      }
    }
    onSaved();
  };

  const linkOptions = linkKind === "company" ? links.companies : links.contacts;

  // Whoever is already summoned stays on top, so they never scroll out of view.
  const shownMates = useMemo(() => {
    const needle = mateQ.trim().toLowerCase();
    const list = needle ? mates.filter((m) => m.label.toLowerCase().includes(needle)) : mates;
    return [...list].sort((a, b) =>
      Number(summon.includes(b.id)) - Number(summon.includes(a.id)) || a.label.localeCompare(b.label));
  }, [mates, mateQ, summon]);

  return (
    <div className="sc-backdrop" onMouseDown={onClose}>
      <div className="sc-modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="sc-modal-head">
          <div>
            <span className="sc-eyebrow">{edit ? "Edit meeting" : fromOutlook ? "From Outlook" : mode === "meeting" ? "New meeting" : "Block time"}</span>
            <h2 className="sc-modal-title">
              {day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
            </h2>
          </div>
          <button className="sc-x" onClick={onClose} aria-label="Close">×</button>
        </div>

        {!edit && <div className="sc-modes" data-mode={mode}>
          <button type="button" className={mode === "meeting" ? "is-on" : ""} onClick={() => setMode("meeting")}>
            Meeting with a client
          </button>
          <button type="button" className={mode === "work" ? "is-on" : ""} onClick={() => setMode("work")}>
            Own work
          </button>
        </div>}

        <div className="sc-cols">
          <section className="sc-card">
            <h3 className="sc-card-head">{mode === "meeting" ? "The meeting" : "The work"}</h3>
          <div className="sc-col-l">
            <div className="sc-f">
              <label>{mode === "meeting" ? "Meeting name" : "What are you doing"}</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)}
                placeholder={mode === "meeting" ? "e.g. Proposal walkthrough" : "e.g. Prospecting calls"} autoFocus />
            </div>

            {mode === "meeting" ? (
              <>
                <div className="sc-f">
                  <label>Who with</label>
                  <div className="sc-linkseg sc-seg2">
                    <button type="button" className={withWhat === "company" ? "is-on" : ""}
                      onClick={() => { setWithWhat("company"); setPeople([]); }}>A company</button>
                    <button type="button" className={withWhat === "contacts" ? "is-on" : ""}
                      onClick={() => { setWithWhat("contacts"); setCompanyId(""); setPeople([]); }}>Contacts only</button>
                  </div>
                </div>

                {withWhat === "company" ? (
                  <>
                    <div className="sc-f">
                      <label>Company</label>
                      <Picker value={companyId} onChange={setCompanyId}
                        placeholder={links.companies.length ? "Pick a company" : "No company assigned to you"}
                        options={links.companies} logos />
                    </div>

                    {coDeals.length > 1 && (
                      <div className="sc-f">
                        <label>Add it to which deal</label>
                        <Picker value={dealId} onChange={setDealId}
                          options={[...coDeals, { id: "", label: "Keep it off the deals" }]} />
                      </div>
                    )}
                    {coDeals.length === 1 && (
                      <p className="sc-hint">
                        Goes on the <b>{coDeals[0].label}</b> deal, so it shows in the tracker too.
                      </p>
                    )}
                    {companyId && coDeals.length === 0 && (
                      <p className="sc-hint">No open deal here, so this meeting stands on its own.</p>
                    )}

                    {coContacts.length > 0 && (
                      <div className="sc-f">
                        <label>Who is coming <em>optional</em></label>
                        <PeoplePicker options={coContacts} value={people} onChange={setPeople}
                          placeholder="Search their people…" />
                      </div>
                    )}
                  </>
                ) : (
                  <div className="sc-f">
                    <label>Contacts <em>pick one or more</em></label>
                    <PeoplePicker options={links.contacts} value={people} onChange={setPeople}
                      placeholder="Search your contacts…" />
                  </div>
                )}

                <div className="sc-f">
                  <label>How</label>
                  <div className="sc-kinds">
                    {KINDS.map((k) => (
                      <button key={k.id} type="button"
                        className={`sc-kind ${kind === k.id ? "is-on" : ""}`}
                        onClick={() => setKind(k.id)}>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={k.icon} /></svg>
                        {k.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="sc-f">
                  <label>Link it to someone (optional)</label>
                  <div className="sc-linkrow">
                    <div className="sc-linkseg">
                      {(["none", "company", "contact"] as const).map((k) => (
                        <button key={k} type="button" className={linkKind === k ? "is-on" : ""}
                          onClick={() => { setLinkKind(k); setLinkId(""); }}>
                          {k === "none" ? "Nobody" : k === "company" ? "Company" : "Contact"}
                        </button>
                      ))}
                    </div>
                  </div>
                  {linkKind !== "none" && (
                    <Picker value={linkId} onChange={(v) => { setLinkId(v); if (linkKind === "company") setCompanyId(v); }}
                      placeholder={linkOptions.length ? `Pick a ${linkKind}` : `No ${linkKind} assigned to you`}
                      options={linkOptions} logos={linkKind === "company"} />
                  )}

                  {linkKind === "company" && linkId && coContacts.length > 0 && (
                    <div style={{ marginTop: 8 }}>
                      <PeoplePicker options={coContacts} value={people} onChange={setPeople}
                        placeholder="Search their people…" />
                    </div>
                  )}
                </div>

                <div className="sc-f">
                  <label>How</label>
                  <div className="sc-kinds">
                    {KINDS.map((k) => (
                      <button key={k.id} type="button"
                        className={`sc-kind ${kind === k.id ? "is-on" : ""}`}
                        onClick={() => setKind(k.id)}>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={k.icon} /></svg>
                        {k.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="sc-f">
                  <label>Notes (optional)</label>
                  <textarea className="sc-note" rows={3} value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="What this time is for" />
                </div>
              </>
            )}

            <div className="sc-when">
              <span className="sc-when-head">When</span>

              {/* Start and end pick the same way: a time, not a time and a
                  duration in two different shapes. */}
              <div className="sc-when-row">
                <span>Starts</span>
                <TimeBox mins={startMin} onChange={setStart} hours={hours} />
              </div>

              <div className="sc-when-row sc-when-end">
                <span>Ends</span>
                <TimeBox mins={endMin}
                  onChange={(v) => setEndMin(Math.max(startMin + 15, v))}
                  hours={hours} />
              </div>

              <div className="sc-when-out">
                <i>{lasts(endMin - startMin)}</i>
              </div>
            </div>
          </div>
          </section>

          <section className="sc-card sc-card-team">
            <h3 className="sc-card-head">Summon colleagues</h3>
          <div className="sc-col-r">

            <div className="sc-team-search">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
              <input value={mateQ} onChange={(e) => setMateQ(e.target.value)} placeholder="Search the team…" />
              {mateQ && <button type="button" onClick={() => setMateQ("")} aria-label="Clear"><svg className="x-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg></button>}
            </div>

            <div className="sc-team">
              {shownMates.length === 0 && <p className="sc-hint">Nobody matches that.</p>}
              {shownMates.map((c) => (
                <button key={c.id} type="button"
                  className={`sc-mate ${summon.includes(c.id) ? "is-on" : ""}`}
                  onClick={() => setSummon((xs) => xs.includes(c.id) ? xs.filter((x) => x !== c.id) : [...xs, c.id])}>
                  <i>{c.label.charAt(0).toUpperCase()}</i>
                  <span>{c.label}</span>
                  <b className={`sc-free ${busy2.has(c.id) ? "is-busy" : ""}`}>
                    {busy2.has(c.id) ? "Busy" : "Free"}
                  </b>
                  <em>{summon.includes(c.id) ? "✓" : "+"}</em>
                </button>
              ))}
            </div>
            {summon.length > 0 && (
              <p className="sc-hint">{summon.length} {summon.length === 1 ? "person gets" : "people get"} an invitation.</p>
            )}
          </div>
          </section>
        </div>

        {err && <p className="sc-err">{err}</p>}

        <div className="sc-actions">
          <button className="sc-cancel" onClick={onClose}>Cancel</button>
          <button className="sc-save" onClick={save} disabled={busy || !loaded}>
            {busy ? "Saving…" : edit ? "Save changes" : mode === "meeting" ? "Book meeting" : "Block time"}
          </button>
        </div>
      </div>
    </div>
  );
}