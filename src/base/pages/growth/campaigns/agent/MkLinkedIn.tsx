/* =====================================================================
   Maya › Messages (Base, SQL 213 → 217, 2026-12-15) — direct messages on LinkedIn, Instagram, Facebook, X and TikTok.
   Campaigns of direct messages: each with its networks, its goal (Maya proposes several — a demo, the permission to
   e-mail, a resource, a call, an event, a relationship, an introduction — or your own) and who: static lists, Find
   people searches and/or a free description Maya searches on the networks herself (web search). She writes as you, a
   real conversation first, the goal only when it comes naturally; a no stops it, a question only you can answer comes
   to you. The permission-to-e-mail goal saves a consent and puts them in the Maya campaign chosen (SQL 213's flow).
   It runs in the user's own Chrome through the extension (extensions/maya-linkedin, "Maya — mensajes directos"),
   paired with a code from this page; the edge function "maya-linkedin" sets the pace and each network's limits.
   It opens on the list of campaigns (like Campaigns, Social and Find people: a band with the totals, one row each);
   a campaign opens in the rail + panel layout of Privacy (its classes, MkPrivacy.css) — Set-up, its People, and the
   shared Networks and Extension — and "Networks & extension" in the bar opens those without a campaign. Plus MkLinkedIn.css.
   (The file keeps its name — the Maya tab is still "mlinkedin" — the page is Messages.)
   ===================================================================== */
import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent as RME, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../../../components/api/supabase";
import Select from "../../../../framework/Select";
import { AGENT } from "./MkAgent";
import { fmtN, type GrowWorld } from "./grow";
import { MayaHead, MayaBack } from "./MayaHead";
import { MxPick, TONE_OPTS, prioParse, prioJoin, type PickOption } from "./Pick";
import "./MkGrow.css";
import "./MkPrivacy.css";
import "./MkLinkedIn.css";

const P = (d: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const I = {
  li: P(<><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M8 10v6M8 7.5v.01M12 16v-3.5a2 2 0 0 1 4 0V16M12 10v6" /></>),
  ig: P(<><rect x="3.5" y="3.5" width="17" height="17" rx="5" /><circle cx="12" cy="12" r="4" /><path d="M17 7v.01" /></>),
  fb: P(<><path d="M14.5 8.5H16V5.5h-2a3.5 3.5 0 0 0-3.5 3.5v2H8.5v3h2V21h3v-7h2.3l.5-3h-2.8V9.5a1 1 0 0 1 1-1z" /></>),
  xx: P(<><path d="M4.5 4.5l15 15M19.5 4.5l-15 15" /></>),
  tt: P(<><path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5" /><path d="M14 3c.5 2.6 2.3 4.3 5 4.5" /></>),
  dm: P(<><path d="M4 5h16v11H9l-5 4z" /><path d="M8 9h8M8 12h5" /></>),
  plug: P(<><path d="M9 7V3M15 7V3M6 7h12v4a6 6 0 0 1-12 0z" /><path d="M12 17v4" /></>),
  pace: P(<><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M9 2h6" /></>),
  target: P(<><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="0.8" fill="currentColor" /></>),
  people: P(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.4 3.3-5.5 6.5-5.5s5.7 2.1 6.5 5.5" /><circle cx="17" cy="9" r="2.8" /><path d="M16 14.6c2.7.2 4.6 2.1 5.3 5.4" /></>),
  spark: P(<path d="M12 3l1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z" />),
  search: P(<><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>),
  ok: P(<path d="M5 12.5l4.5 4.5L19 7.5" />),
  x: P(<path d="M6 6l12 12M18 6L6 18" />),
  plus: P(<path d="M12 5v14M5 12h14" />),
  minus: P(<path d="M5 12h14" />),
  copy: P(<><rect x="8" y="8" width="12" height="12" rx="3" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>),
  warn: P(<><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17h.01" /></>),
  send: P(<><path d="M4 12l16-8-6 16-3-6z" /><path d="M11 14l9-10" /></>),
  link: P(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>),
  doc: P(<><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5M10 13h6M10 17h4" /></>),
  chev: P(<path d="M9 6l6 6-6 6" />),
  back: P(<path d="M15 6l-6 6 6 6" />),
  play: P(<path d="M8 5l11 7-11 7z" />),
  user: P(<><circle cx="12" cy="8" r="4" /><path d="M4 20c1.5-3.5 4.4-5 8-5s6.5 1.5 8 5" /></>),
  trash: P(<><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></>),
  cal: P(<><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>),
  globe: P(<><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17" /></>),
};

type Net = "linkedin" | "instagram" | "facebook" | "x" | "tiktok";
/* start: how it begins writing straight away · startF: with "Follow before writing" on (null: no such option) */
const NETS: { k: Net; label: string; ico: ReactNode; color: string; start: string; startF: string | null; risk: "low" | "mid" | "high"; lim: Lim; max: Lim }[] = [
  { k: "linkedin", label: "LinkedIn", ico: I.li, color: "#0a66c2", start: "Invitation with a short note, then the conversation once they accept", startF: null, risk: "mid", lim: { first: 12, msgs: 25, visits: 60 }, max: { first: 40, msgs: 60, visits: 150 } },
  { k: "instagram", label: "Instagram", ico: I.ig, color: "#d62976", start: "A first message straight away (it lands in their requests)", startF: "Follow, then a first message a little later", risk: "high", lim: { first: 8, msgs: 20, visits: 40 }, max: { first: 25, msgs: 50, visits: 100 } },
  { k: "facebook", label: "Facebook", ico: I.fb, color: "#1877f2", start: "A first message on Messenger (it lands in their requests)", startF: null, risk: "mid", lim: { first: 6, msgs: 20, visits: 40 }, max: { first: 25, msgs: 50, visits: 100 } },
  { k: "x", label: "X", ico: I.xx, color: "#111827", start: "A first message straight away; if their messages are closed, nothing", startF: "Follow, then a first message; if theirs are closed, write once they follow back", risk: "mid", lim: { first: 10, msgs: 25, visits: 50 }, max: { first: 30, msgs: 60, visits: 120 } },
  { k: "tiktok", label: "TikTok", ico: I.tt, color: "#ee1d52", start: "A first message straight away, when their messages are open", startF: "Follow, and write once they follow back", risk: "high", lim: { first: 10, msgs: 20, visits: 40 }, max: { first: 25, msgs: 50, visits: 100 } },
];
const NET = Object.fromEntries(NETS.map((n) => [n.k, n])) as Record<Net, (typeof NETS)[number]>;
interface Lim { first: number; msgs: number; visits: number }
interface NetSet { on?: boolean; first?: number; msgs?: number; visits?: number; follow?: boolean; paused?: string | null; paused_at?: string | null;
  /** LinkedIn (2026-12-16): start with an invitation (default) or a direct message without one; InMail credits allowed; and when someone can't get a message, skip them or invite them */
  start?: "invite" | "dm"; inmail?: boolean; fallback?: "skip" | "invite" }
/** the countries offered in Who (any other ISO code can be added) */
const COUNTRIES: [string, string][] = [["ES", "Spain"], ["PT", "Portugal"], ["FR", "France"], ["DE", "Germany"], ["IT", "Italy"], ["NL", "Netherlands"], ["BE", "Belgium"], ["GB", "United Kingdom"], ["IE", "Ireland"],
  ["AT", "Austria"], ["CH", "Switzerland"], ["LU", "Luxembourg"], ["DK", "Denmark"], ["SE", "Sweden"], ["PL", "Poland"], ["MX", "Mexico"], ["CO", "Colombia"], ["AR", "Argentina"], ["CL", "Chile"], ["PE", "Peru"], ["US", "United States"]];
const flag = (k: string) => (/^[A-Z]{2}$/.test(k) ? String.fromCodePoint(...[...k].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "");

interface LiSet {
  is_on: boolean; invites_day: number; msgs_day: number; visits_day: number; hour_from: number; hour_to: number; days: number[]; tz: string;
  hooks: string[]; report_title: string | null; report_desc: string | null; report_url: string | null; tone: string; premium: boolean;
  countries: string[] | null; series_id: string | null; list_id: string | null; min_score: number; paused_reason: string | null; paused_at: string | null;
  nets?: Partial<Record<Net, NetSet>>;
}
const blank = (): LiSet => ({ is_on: false, invites_day: 12, msgs_day: 25, visits_day: 60, hour_from: 9, hour_to: 18, days: [1, 2, 3, 4, 5], tz: "Europe/Madrid",
  hooks: ["question", "report"], report_title: null, report_desc: null, report_url: null, tone: "cercano y profesional", premium: false, countries: null, series_id: null, list_id: null, min_score: 0, paused_reason: null, paused_at: null, nets: {} });
interface Goal { key: string; label?: string; ask?: string; offer?: string; link?: string; success?: string; why?: string; networks?: Net[];
  /** the next goals, in order of priority (2026-12-16): Maya works towards the first, the others when it doesn't fit */
  also?: Goal[] }
interface Camp {
  id: string; name: string; is_on: boolean; networks: Net[]; goal: Goal; ideas: Goal[] | null;
  audience: { lists?: string[]; plans?: string[]; free?: string; free_on?: boolean }; tone: string; countries: string[] | null; min_score: number;
  series_id: string | null; list_id: string | null; found_at: string | null; find_note: string | null; last_error: string | null; created_at?: string;
}
interface Dev { id: string; label: string | null; li_name: string | null; li_url: string | null; version: string | null; last_seen: string | null; revoked_at: string | null; created_at: string }
interface Lead {
  id: string; profile_url: string; network: Net | null; campaign_id: string | null; handle: string | null; source: string | null; match_note: string | null;
  first_name: string | null; last_name: string | null; title: string | null; company: string | null; country: string | null; email: string | null; state: string; intent: string | null; note: string | null; error: string | null;
  invited_at: string | null; connected_at: string | null; last_in_at: string | null; last_out_at: string | null; updated_at: string;
}
interface Msg { id: string; dir: "in" | "out"; kind: string; body: string; at: string }
interface Act { id: string; kind: string; msg_kind: string | null; body: string | null; due_at: string; status: string }
interface Opt { id: string; name: string; n?: number | null }

/* the goals to start from; Maya's own proposals (dm_goals) come first */
const GOALS: { key: string; label: string; hint: string; ico: ReactNode }[] = [
  { key: "demo", label: "Book a demo", hint: "A conversation first; the demo when they show interest, with your booking link", ico: I.target },
  { key: "email", label: "Permission to e-mail", hint: "Needed in Spain and other countries before cold e-mail: their yes becomes a consent and the e-mails start", ico: I.send },
  { key: "resource", label: "Share a resource", hint: "A report, a guide or a benchmark they say yes to", ico: I.doc },
  { key: "call", label: "A short call", hint: "Fifteen minutes to talk about how they do it", ico: I.user },
  { key: "event", label: "Invite to an event", hint: "A webinar, a breakfast, a talk", ico: I.globe },
  { key: "relationship", label: "Start a relationship", hint: "No ask: learn how they work, share something useful", ico: I.dm },
  { key: "referral", label: "Find the right person", hint: "Who handles it in their company, and an introduction", ico: I.people },
  { key: "custom", label: "Your own", hint: "Say what Maya should get, and when it counts as done", ico: I.spark },
];
const goalName1 = (g: Goal | null | undefined) => (g?.label?.trim() || GOALS.find((x) => x.key === g?.key)?.label || "No goal yet");
/** the first goal, and how many more come after it */
const goalName = (g: Goal | null | undefined) => `${goalName1(g)}${g?.also?.length ? ` +${g.also.length}` : ""}`;
const STATES: [string, string, "ok" | "warn" | "off" | "n"][] = [
  ["handoff", "Needs you", "warn"], ["consent", "Goal reached", "ok"], ["talking", "Talking", "n"], ["connected", "Accepted", "n"], ["invited", "Waiting", "off"],
  ["queued", "Found", "off"], ["declined", "Declined", "off"], ["no_reply", "No reply", "off"], ["skipped", "Skipped", "off"], ["failed", "Failed", "warn"],
];
const DAYS: [number, string][] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]];
const ago = (iso: string | null) => {
  if (!iso) return "—";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const netsOf = (st: LiSet, k: Net): Required<Pick<NetSet, "on" | "first" | "msgs" | "visits">> & { paused: string | null } => k === "linkedin"
  ? { on: st.nets?.linkedin?.on !== false, first: st.invites_day, msgs: st.msgs_day, visits: st.visits_day, paused: st.paused_reason }
  : { on: !!st.nets?.[k]?.on, first: st.nets?.[k]?.first ?? NET[k].lim.first, msgs: st.nets?.[k]?.msgs ?? NET[k].lim.msgs, visits: st.nets?.[k]?.visits ?? NET[k].lim.visits, paused: st.nets?.[k]?.paused ?? null };
/** how it starts on a network with this company's choice (follow first or not) */
const liDm = (st: LiSet | null) => st?.nets?.linkedin?.start === "dm";
const startOf = (st: LiSet | null, k: Net) => {
  if (k === "linkedin" && liDm(st)) return st?.nets?.linkedin?.inmail ? "A direct message, no invitation — Open Profiles free, the rest with InMail" : "A direct message, no invitation — only to Open Profiles";
  const n = NET[k]; return n.startF && st?.nets?.[k]?.follow ? n.startF : n.start;
};
const Badge = ({ n, size = "md" }: { n: Net | null | undefined; size?: "sm" | "md" }) => {
  const m = NET[(n ?? "linkedin") as Net] ?? NET.linkedin;
  return <i className={`mdm-nb is-${size}`} style={{ ["--n" as string]: m.color } as CSSProperties} title={m.label} aria-label={m.label}>{m.ico}</i>;
};
/** the card under the pointer leans towards it a little, and a soft light follows (as on Campaigns and Find people) */
function tilt(e: RME<HTMLDivElement>) {
  const el = (e.target as HTMLElement).closest<HTMLElement>(".gp-card, .gp-kpi");
  if (!el) return;
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height, k = el.classList.contains("gp-card") ? 1.2 : 6;
  el.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`); el.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
  el.style.setProperty("--rx", `${((0.5 - y) * k).toFixed(2)}deg`); el.style.setProperty("--ry", `${((x - 0.5) * k).toFixed(2)}deg`);
}
const blankCamp = (n: number): Omit<Camp, "id"> => ({
  name: `Campaign ${n}`, is_on: false, networks: ["linkedin"], goal: { key: "demo" }, ideas: null, audience: { lists: [], plans: [], free: "", free_on: false },
  tone: "cercano y profesional", countries: null, min_score: 0, series_id: null, list_id: null, found_at: null, find_note: null, last_error: null,
});

export default function MkLinkedIn({ w }: { w: GrowWorld }) {
  const [st, setSt] = useState<LiSet | null>(null);
  const [saved, setSaved] = useState("");
  const [missing, setMissing] = useState(false);
  const [devs, setDevs] = useState<Dev[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [today, setToday] = useState<Record<string, Lim>>({});
  const [camps, setCamps] = useState<Camp[]>([]);
  const [mayaCamps, setMayaCamps] = useState<Opt[]>([]);
  const [lists, setLists] = useState<Opt[]>([]);
  const [plans, setPlans] = useState<Opt[]>([]);
  const [consentCs, setConsentCs] = useState<string[]>([]);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState("camps");
  /** the list of campaigns first; "settings" = People · Networks · Extension without a campaign */
  const [view, setView] = useState<"list" | "settings">("list");
  const [arm, setArm] = useState<string | null>(null);
  const [dir, setDir] = useState(1);
  const [filter, setFilter] = useState<string | null>(null);
  const [netF, setNetF] = useState<Net | null>(null);
  const [open, setOpen] = useState<Lead | null>(null);
  const [chat, setChat] = useState<{ msgs: Msg[]; acts: Act[] } | null>(null);
  const [draft, setDraft] = useState("");
  const [ed, setEd] = useState<Camp | null>(null);
  const [edSaved, setEdSaved] = useState("");
  const [proposing, setProposing] = useState(false);
  const [finding, setFinding] = useState(false);
  /** your own booking page (SQL 195): its link, for the demo and call goals — as in Campaigns */
  const [myBk, setMyBk] = useState<string | null>(null);
  useEffect(() => {
    void supabase.auth.getUser().then(async ({ data }) => {
      const uid = data.user?.id; if (!uid) return;
      const { data: pg, error } = await supabase.from("mk_booking_pages").select("slug").eq("user_id", uid).maybeSingle();
      setMyBk(!error && pg ? `${window.location.origin}/b/${(pg as { slug: string }).slug}` : null);
    });
  }, []);

  const load = async () => {
    const r = await supabase.from("mk_li_settings").select("*").maybeSingle();
    if (r.error) { setMissing(/does not exist|schema cache/i.test(r.error.message)); setSt(blank()); return; }
    const row = { ...blank(), ...((r.data as LiSet | null) ?? {}) };
    row.nets = row.nets ?? {};
    setSt(row); setSaved(JSON.stringify(row));
    const since = new Date(); since.setHours(0, 0, 0, 0);
    const [d, l, a, c, mc, ls, pl, pv] = await Promise.all([
      supabase.from("mk_li_devices").select("id, label, li_name, li_url, version, last_seen, revoked_at, created_at").is("revoked_at", null).order("created_at", { ascending: false }),
      supabase.from("mk_li_leads").select("*").order("updated_at", { ascending: false }).limit(800),
      supabase.from("mk_li_actions").select("kind, msg_kind, network").in("status", ["done", "claimed"]).gte("claimed_at", since.toISOString()).limit(3000),
      supabase.from("mk_dm_campaigns").select("*").order("created_at"),
      supabase.from("mk_recurring").select("id, name, status").eq("kind", "maya").order("created_at"),
      supabase.from("marketing_lists").select("id, name, member_count").eq("kind", "static").order("name"),
      supabase.from("mk_prospect_plans").select("id, name").order("created_at"),
      supabase.from("mk_privacy").select("consent_countries").maybeSingle(),
    ]);
    if (c.error && /does not exist|schema cache/i.test(c.error.message)) setMissing(true);
    setDevs((d.data ?? []) as Dev[]);
    setLeads(((l.data ?? []) as Lead[]).map((x) => ({ ...x, network: (x.network ?? "linkedin") as Net })));
    const n: Record<string, Lim> = {};
    for (const x of (a.data ?? []) as { kind: string; msg_kind: string | null; network: string | null }[]) {
      const k = (n[x.network ?? "linkedin"] ??= { first: 0, msgs: 0, visits: 0 });
      if (x.kind === "invite" || (x.kind === "message" && (x.msg_kind === "cold" || (x.msg_kind === "opener" && x.network !== "linkedin")))) k.first++; else if (x.kind === "message") k.msgs++; else k.visits++;
    }
    setToday(n);
    setCamps(((c.data ?? []) as Camp[]).map((x) => ({ ...x, networks: (x.networks ?? ["linkedin"]) as Net[], goal: x.goal ?? { key: "demo" }, audience: x.audience ?? {} })));
    setMayaCamps(((mc.data ?? []) as Opt[]));
    setLists(((ls.data ?? []) as any[]).map((x) => ({ id: x.id, name: x.name, n: x.member_count })));
    setPlans(((pl.data ?? []) as Opt[]));
    setConsentCs(((pv.data as any)?.consent_countries ?? []) as string[]);
  };
  useEffect(() => { void load(); const t = window.setInterval(() => { void load(); }, 60000); return () => window.clearInterval(t); }, []);
  const setDirty = !!st && JSON.stringify(st) !== saved;
  const edDirty = !!ed && JSON.stringify(ed) !== edSaved;
  const dirty = setDirty || edDirty;
  const set = (x: Partial<LiSet>) => setSt((p) => (p ? { ...p, ...x } : p));
  const setNet = (k: Net, x: NetSet) => setSt((p) => (p ? { ...p, nets: { ...(p.nets ?? {}), [k]: { ...(p.nets?.[k] ?? {}), ...x } } } : p));
  const setE = (x: Partial<Camp>) => setEd((p) => (p ? { ...p, ...x } : p));
  const setAud = (x: Partial<Camp["audience"]>) => setEd((p) => (p ? { ...p, audience: { ...p.audience, ...x } } : p));
  const setGoal = (x: Partial<Goal>) => setEd((p) => (p ? { ...p, goal: { ...p.goal, ...x } } : p));

  const saveSettings = async () => {
    if (!st) return false;
    const { data: u } = await supabase.auth.getUser();
    // a pause set by the server since this page loaded stays (the server owns paused / paused_at)
    const { data: now } = await supabase.from("mk_li_settings").select("nets, paused_reason").maybeSingle();
    const srv = ((now as any)?.nets ?? {}) as Partial<Record<Net, NetSet>>;
    const nets = Object.fromEntries(Object.entries(st.nets ?? {}).map(([k, v]) => [k, { ...v, paused: srv[k as Net]?.paused ?? null, paused_at: srv[k as Net]?.paused_at ?? null }]));
    const { paused_reason: _p, paused_at: _pa, list_id: _l, ...rest } = st;
    const { error } = await supabase.from("mk_li_settings").upsert({ ...rest, nets, updated_by: u?.user?.id ?? null, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" });
    if (error) { w.toast(error.message); return false; }
    return true;
  };
  const saveCamp = async (c: Camp | null = ed) => {
    if (!c) return false;
    const { id, found_at: _f, find_note: _fn, last_error: _le, list_id: _li, created_at: _c, ...row } = c;
    const { error } = await supabase.from("mk_dm_campaigns").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) { w.toast(error.message); return false; }
    setCamps((xs) => xs.map((x) => (x.id === id ? c : x)));
    if (ed?.id === id) setEdSaved(JSON.stringify(c));
    return true;
  };
  const save = async () => {
    setBusy(true);
    const ok = (!setDirty || await saveSettings()) && (!edDirty || await saveCamp());
    setBusy(false);
    if (ok) { w.toast("Saved"); if (setDirty) await load(); }
  };
  const undo = () => { try { if (setDirty) setSt(JSON.parse(saved)); if (edDirty) setEd(JSON.parse(edSaved)); } catch { /* as it is */ } };
  const call = async (body: Record<string, unknown>) => {
    const { data, error } = await supabase.functions.invoke("maya-linkedin", { body });
    if (error || (data as any)?.error) { w.toast((data as any)?.error ?? (/not found|404|Failed to send/i.test(String(error?.message)) ? "The maya-linkedin function isn't deployed yet." : error?.message ?? "Error")); return null; }
    return data as any;
  };
  const pair = async () => { setBusy(true); const r = await call({ action: "pair", label: "Chrome" }); setBusy(false); if (r?.code) { setCode(r.code); await load(); } };
  const openLead = async (l: Lead) => {
    setOpen(l); setDraft(""); setChat(null);
    const [m, a] = await Promise.all([
      supabase.from("mk_li_msgs").select("id, dir, kind, body, at").eq("lead_id", l.id).order("at"),
      supabase.from("mk_li_actions").select("id, kind, msg_kind, body, due_at, status").eq("lead_id", l.id).in("status", ["pending", "claimed"]).order("due_at"),
    ]);
    setChat({ msgs: (m.data ?? []) as Msg[], acts: (a.data ?? []) as Act[] });
  };
  const openCamp = (c: Camp) => { setEd(c); setEdSaved(JSON.stringify(c)); setTab("camps"); setDir(1); setOpen(null); setFilter(null); setNetF(null); };
  const toList = () => { if (edDirty && !window.confirm("Leave without saving?")) return; setEd(null); setView("list"); setOpen(null); setFilter(null); };
  const newCamp = async () => {
    setBusy(true);
    const { data, error } = await supabase.from("mk_dm_campaigns").insert(blankCamp(camps.length + 1)).select("*").single();
    setBusy(false);
    if (error || !data) { w.toast(error?.message ?? "Couldn't create it."); return; }
    const c = { ...(data as Camp), networks: ((data as Camp).networks ?? ["linkedin"]) as Net[] };
    setCamps((xs) => [...xs, c]); openCamp(c);
  };
  const toggleCamp = async (c: Camp) => {
    const on = !c.is_on;
    if (on && (!c.networks.length || !c.goal?.key)) { w.toast("Choose its networks and goal first."); return; }
    if (on && !window.confirm(`${AGENT.name} uses the AI to write each message of “${c.name}”, and web searches to find people's profiles (within your company's AI allowance). Switch it on?`)) return;
    const next = { ...c, is_on: on };
    if (await saveCamp(next)) { if (ed?.id === c.id) { setEd(next); setEdSaved(JSON.stringify(next)); } w.toast(on ? "On" : "Off"); }
  };
  const dropCamp = async (c: Camp) => {
    if (!window.confirm(`Delete “${c.name}”? The people and conversations stay in People.`)) return;
    const { error } = await supabase.from("mk_dm_campaigns").delete().eq("id", c.id);
    if (error) { w.toast(error.message); return; }
    setCamps((xs) => xs.filter((x) => x.id !== c.id)); setEd(null); setView("list"); w.toast("Deleted");
  };
  const propose = async () => {
    if (!ed) return;
    if (!window.confirm(`${AGENT.name} uses the AI to propose goals that fit your company (within your company's AI allowance). Go ahead?`)) return;
    setProposing(true);
    const { data, error } = await supabase.functions.invoke("ai-gateway", { body: { action: "dm_goals", networks: ed.networks } });
    setProposing(false);
    const ideas = ((data as any)?.ideas ?? []) as Goal[];
    if (error || !ideas.length) { w.toast((data as any)?.error ?? "Couldn't propose goals now."); return; }
    // only the proposals are kept now; the rest of the campaign waits for Save as it is
    const { error: e2 } = await supabase.from("mk_dm_campaigns").update({ ideas }).eq("id", ed.id);
    if (e2) { w.toast(e2.message); return; }
    setEd((p) => (p ? { ...p, ideas } : p));
    setEdSaved((x) => { try { return JSON.stringify({ ...JSON.parse(x), ideas }); } catch { return x; } });
    setCamps((xs) => xs.map((c) => (c.id === ed.id ? { ...c, ideas } : c)));
  };
  const findNow = async () => {
    if (!ed) return;
    if (edDirty && !(await saveCamp())) return;
    if (!window.confirm(`${AGENT.name} uses the AI and web searches to look for these people on the networks (within your company's AI allowance). Go ahead?`)) return;
    setFinding(true);
    const r = await call({ action: "find", campaign: ed.id });
    setFinding(false);
    if (r?.note) { w.toast(r.note); setEd((p) => (p ? { ...p, find_note: r.note, found_at: new Date().toISOString() } : p)); void load(); }
  };

  /** People: a campaign's own when one is open, everyone's otherwise */
  const scoped = useMemo(() => (ed ? leads.filter((l) => l.campaign_id === ed.id) : leads), [leads, ed?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => {
    const xs = scoped.filter((l) => !netF || l.network === netF);
    return Object.fromEntries(STATES.map(([k]) => [k, xs.filter((l) => l.state === k).length]));
  }, [scoped, netF]);
  if (!st) return <div className="mkx-page mg gp mpv"><div className="gp-card mpv-load"><span className="mg-spin" /></div></div>;

  const live = devs.filter((d) => d.last_seen && Date.now() - Date.parse(d.last_seen) < 15 * 60000);
  const onNets = NETS.filter((n) => netsOf(st, n.k).on);
  const paused = NETS.filter((n) => netsOf(st, n.k).paused);
  const campsOn = camps.filter((c) => c.is_on);
  type Tone = "ok" | "off" | "warn" | "n";
  const TABS: { k: string; n: string; ico: ReactNode; t: string; sub: string; st: [Tone, string] }[] = [
    ...(ed ? [{ k: "camps", n: "Set-up", ico: I.target, t: "Set-up", sub: "Its networks, its goal and who it writes to",
      st: (!ed.networks.length || !ed.goal?.key ? ["warn", "To do"] : ed.is_on ? ["ok", "On"] : ["off", "Off"]) as [Tone, string] }] : []),
    { k: "people", n: "People", ico: I.people, t: "People", sub: ed ? "Everyone this campaign is talking to, and where each conversation is" : "Everyone Maya is talking to, on every network, and where each conversation is", st: counts.handoff ? ["warn", `${counts.handoff} need you`] : ["n", fmtN(scoped.length)] },
    { k: "nets", n: "Networks", ico: I.pace, t: "Networks and rhythm", sub: "Which networks, how much a day on each, and the hours — like a person", st: paused.length ? ["warn", "Paused"] : st.is_on ? ["ok", `${onNets.length} on`] : ["off", "Off"] },
    { k: "conn", n: "Extension", ico: I.plug, t: "Maya in your Chrome", sub: "The extension does the clicks with your accounts, in a tab of its own", st: live.length ? ["ok", "Connected"] : devs.length ? ["warn", "Not seen"] : ["warn", "Missing"] },
  ];
  const curI = Math.max(0, TABS.findIndex((x) => x.k === tab));
  const cur = TABS[curI];
  const pick = (k: string) => { const j = TABS.findIndex((x) => x.k === k); if (j === curI) { setOpen(null); return; } setDir(j > curI ? 1 : -1); setTab(k); setOpen(null); };
  const light = (e: RME) => {
    const t = e.target as HTMLElement;
    for (const el of [t.closest<HTMLElement>(".mpv-lit"), t.closest<HTMLElement>(".mpv-card")]) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${Math.round(e.clientX - r.left)}px`); el.style.setProperty("--my", `${Math.round(e.clientY - r.top)}px`);
    }
  };
  const sw = (on: boolean, onClick: () => void, label: string) => <button type="button" role="switch" aria-checked={on} aria-label={label} className={`mpv-sw ${on ? "is-on" : ""}`} onClick={onClick}><u /></button>;
  const row = (label: string, ctl: ReactNode, hint?: string) => <div className="mpv-line mpv-lit"><span><b>{label}</b>{hint && <em>{hint}</em>}</span>{ctl}</div>;
  const step = (v: number, lo: number, hi: number, put: (n: number) => void, unit: string) => (
    <span className="mpv-step"><button type="button" onClick={() => put(Math.max(lo, v - 1))} aria-label="Fewer">{I.minus}</button><b>{unit.startsWith(":") ? `${v}${unit}` : unit ? `${v} ${unit}` : String(v)}</b><button type="button" onClick={() => put(Math.min(hi, v + 1))} aria-label="More">{I.plus}</button></span>
  );
  const box = (title: string, body: ReactNode, cls = "") => <div className={`mpv-box ${cls}`}><b className="mpv-box-t">{title}</b>{body}</div>;
  const sect = (title: string, sub: string, body: ReactNode, ico: ReactNode) => (
    <section className="mdm-sec mpv-lit"><header><i>{ico}</i><span><b>{title}</b>{sub && <em>{sub}</em>}</span></header>{body}</section>
  );

  let main: ReactNode = null, aside: ReactNode = null;
  switch (cur.k) {
    case "camps": {
      if (!ed) break;
      const g = ed.goal ?? { key: "demo" };
      const gAll: Goal[] = [g, ...(g.also ?? [])];
      const has = (...ks: string[]) => gAll.some((x) => ks.includes(x.key));
      const aud = ed.audience ?? {};
      const mine = leads.filter((l) => l.campaign_id === ed.id);
      const cs = ed.countries ?? [];
      // 2026-12-16: no right panel — "How it goes" is a strip on top, Goal and Who side by side
      const flow: [string, string][] = [
        [ed.networks.includes("linkedin") && !liDm(st) ? "Invitation with a note" : "A first, personal message", ed.networks.includes("linkedin") && !liDm(st) ? "On LinkedIn · a message elsewhere" : "Short, about them"],
        ["One open question", "About their work"],
        ["A real conversation", "Replies within the hour"],
        [goalName1(g), "Only when it's natural"],
        ["A no stops it", "Hard ones come to you"],
      ];
      main = (
        <div className="mdm-cfg">
          {ed.last_error && <p className="mli-why is-warn">{I.warn}<span>{ed.last_error}</span></p>}
          <ol className="mdm-flow" aria-label="How it goes">
            <li className="mdm-flow-t"><b>How it goes</b></li>
            {flow.map(([t, h], j) => <li key={j} className={j === 3 ? "is-goal" : j === 4 ? "is-stop" : ""} style={{ animationDelay: `${0.05 * j}s` }}><i>{j === 3 ? I.target : j + 1}</i><span><b>{t}</b><em>{h}</em></span></li>)}
          </ol>
          {sect("Networks", "Where Maya writes for this campaign", (
            <div className="mdm-nets">{NETS.map((n) => {
              const on = ed.networks.includes(n.k), s = netsOf(st, n.k);
              return (
                <button key={n.k} type="button" className={`mdm-net ${on ? "is-on" : ""}`} style={{ ["--n" as string]: n.color } as CSSProperties} aria-pressed={on}
                  onClick={() => setE({ networks: on ? ed.networks.filter((x) => x !== n.k) : [...ed.networks, n.k] })}>
                  <Badge n={n.k} /><b>{n.label}</b>{on && !s.on && <small>off in Networks</small>}{on && s.paused && <small className="is-warn">paused</small>}
                </button>
              );
            })}</div>
          ), I.globe)}
          <div className="mdm-cols">
          {sect("Goal", "What Maya works towards — she proposes some for you", (
            <>
              {(() => {
                const ideas = ed.ideas ?? [];
                const opts: PickOption[] = [
                  ...ideas.map((x, k) => ({ k: `idea:${k}`, label: x.label ?? "", ico: I.spark, hint: x.why, group: `${AGENT.name} proposes`, badge: x.networks?.length ? <span className="mdm-idea-n">{x.networks.map((n) => <Badge key={n} n={n} size="sm" />)}</span> : undefined })),
                  ...GOALS.map((x) => ({ k: `p:${x.key}`, label: x.label, ico: x.ico, hint: x.hint, group: ideas.length ? "Goals" : undefined })),
                ];
                const keyOf = (x: Goal) => { const at = ideas.findIndex((y) => y.key === x.key && (y.label ?? "") === (x.label ?? "")); return at >= 0 ? `idea:${at}` : `p:${x.key}`; };
                const goalOfKey = (k: string): Goal | null => {
                  if (k.startsWith("idea:")) { const x = ideas[Number(k.slice(5))]; return x ? { key: x.key, label: x.label, ask: x.ask, offer: x.offer, success: x.success } : null; }
                  return k.startsWith("p:") ? { key: k.slice(2) } : null;
                };
                return (
                  <div className="mdm-goalrow">
                    <MxPick ordered max={4} value={gAll.map(keyOf)} options={opts} empty="Choose the goals"
                      note={ideas.length ? "The order you pick them in is the priority: Maya goes for the first, the next ones when it doesn't fit" : `The order is the priority · press “${AGENT.name}, propose goals” for ones made for your company`}
                      onChange={(ks) => {
                        const gs = ks.map(goalOfKey).filter(Boolean) as Goal[];
                        if (!gs.length) return;
                        // the first carries what's shared (what Maya offers, the link…) unless the idea brings its own
                        const first = { ...gs[0], ask: gs[0].ask ?? g.ask, offer: gs[0].offer ?? g.offer, success: gs[0].success ?? g.success, link: g.link };
                        setE({ goal: { ...first, also: gs.slice(1) } });
                      }} />
                    <button type="button" className="mdm-propose" onClick={() => void propose()} disabled={proposing} title="For what you sell and to whom">
                      {proposing ? <span className="mg-spin is-sm" /> : I.spark}<span>{ideas.length ? "Propose again" : `${AGENT.name}, propose goals`}</span></button>
                  </div>
                );
              })()}
              <div className="mpv-form">
                {g.key === "custom" && <label className="mpv-f is-wide"><span>The goal</span><span className="mpv-in"><i>{I.target}</i><input value={g.label ?? ""} onChange={(e) => setGoal({ label: e.target.value })} placeholder="e.g. A visit to our stand at the fair" /></span></label>}
                <label className="mpv-f is-wide"><span>{g.key === "relationship" ? "What Maya wants to learn or share" : "What Maya offers or asks"}</span>
                  <textarea className="mdm-ta" rows={2} value={g.ask ?? ""} onChange={(e) => setGoal({ ask: e.target.value })} placeholder={g.key === "demo" ? "e.g. A 20-minute demo of the group close, with their own figures" : g.key === "email" ? "e.g. The benchmark of closing days in Spanish groups, and now and then an e-mail on reporting" : "In one or two lines, for this company"} /></label>
                {has("resource", "event", "email", "referral") && <label className="mpv-f is-wide"><span>{g.key === "event" ? "The event" : g.key === "referral" ? "Who you're looking for" : "What exactly"}</span><span className="mpv-in"><i>{I.doc}</i><input value={g.offer ?? ""} onChange={(e) => setGoal({ offer: e.target.value })} placeholder={g.key === "event" ? "Webinar: IFRS 18 in practice, 20 Jan" : g.key === "referral" ? "Whoever runs the consolidation" : "Benchmark: closing days in Spanish groups"} /></span></label>}
                {has("demo", "call", "resource", "event") && <label className="mpv-f is-wide"><span>{has("demo", "call") ? "Booking link (given only when they say yes)" : "Link (given only when they say yes)"}</span>
                  <span className="mpv-in mdm-link"><i>{I.link}</i><input value={g.link ?? ""} onChange={(e) => setGoal({ link: e.target.value })} placeholder="https://…" />
                    {has("demo", "call") && (myBk
                      ? <button type="button" className={`mdm-own ${g.link === myBk ? "is-on" : ""}`} onClick={(e) => { e.preventDefault(); setGoal({ link: myBk }); }} title={myBk}>{g.link === myBk ? I.ok : I.cal}<span>My booking page</span></button>
                      : <a className="mdm-own" href="/calendar" title="Make your booking page in Calendar">{I.cal}<span>Make my booking page</span></a>)}</span></label>}
                {g.key === "custom" && <label className="mpv-f is-wide"><span>When it counts as reached</span><span className="mpv-in"><i>{I.ok}</i><input value={g.success ?? ""} onChange={(e) => setGoal({ success: e.target.value })} placeholder="They say they'll come" /></span></label>}
              </div>
              {has("email") && row("After the yes", <span className="mli-sel" data-sel-modern=""><Select value={ed.series_id ?? ""} onChange={(v) => setE({ series_id: v || null })} aria-label="Maya campaign" placeholder="Choose a Maya campaign" options={mayaCamps.map((c) => ({ value: c.id, label: c.name }))} /></span>,
                "Their yes is saved in Privacy › Consents with their words, and they join this Maya campaign's e-mails.")}
              <div className="mpv-f is-wide"><span>Tone <small className="mdm-fh">one or several, in order of priority</small></span>
                <MxPick ordered own max={4} value={prioParse(ed.tone)} onChange={(l) => setE({ tone: prioJoin(l) })} options={TONE_OPTS.map((o) => ({ ...o, ico: I.dm }))} empty="Choose the tone" note="The order you pick them in is the priority" /></div>
            </>
          ), I.target)}
          {sect("Who", "", (
            <>
              <div className="mpv-f is-wide"><span>Lists and searches <small className="mdm-fh">your fixed lists and everyone a Find people search finds</small></span>
                <MxPick search value={[...(aud.lists ?? []).map((x) => `l:${x}`), ...(aud.plans ?? []).map((x) => `s:${x}`)]}
                  onChange={(v) => setAud({ lists: v.filter((x) => x.startsWith("l:")).map((x) => x.slice(2)), plans: v.filter((x) => x.startsWith("s:")).map((x) => x.slice(2)) })}
                  empty={lists.length || plans.length ? "Choose lists or searches" : "No lists or searches yet"}
                  options={[
                    ...plans.map((p) => ({ k: `s:${p.id}`, label: p.name, ico: I.search, hint: "Find people · everyone it finds", group: "Find people searches" })),
                    ...lists.map((l) => ({ k: `l:${l.id}`, label: l.name, ico: I.people, hint: l.n != null ? `${fmtN(l.n)} people` : "Fixed list", group: "Lists" })),
                  ]} /></div>
              <div className={`mdm-free ${aud.free_on ? "is-on" : ""}`}>
                <div className="mdm-free-h"><i>{I.search}</i><span><b>Free search</b><em>{`${AGENT.name} looks for new people on the networks from your description`}</em></span>{sw(!!aud.free_on, () => setAud({ free_on: !aud.free_on }), "Free search")}</div>
                {aud.free_on && <textarea className="mdm-ta" rows={2} value={aud.free ?? ""} onChange={(e) => setAud({ free: e.target.value })} placeholder="e.g. CFOs and controllers of Spanish groups with several companies who post about closing or reporting" />}
              </div>
              <div className="mpv-f is-wide"><span>Countries <small className="mdm-fh">none chosen = anyone</small></span>
                <div className="mdm-goalrow">
                  <MxPick search own ownLabel="Another country (ISO code, e.g. NO)" value={cs} onChange={(v) => { const xs = v.map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z]{2}$/.test(x)); setE({ countries: xs.length ? xs : null }); }} empty="Anyone"
                    options={COUNTRIES.map(([k, l]) => ({ k, label: l, ico: <span className="mdm-flag">{flag(k)}</span>, hint: k }))} />
                  {consentCs.length > 0 && <button type="button" className="mdm-propose is-soft" onClick={() => setE({ countries: consentCs })} title="The countries that need consent before e-mail (Privacy)"><span>{consentCs.map(flag).join(" ")}</span><span>Consent countries</span></button>}
                </div></div>
              <div className="mdm-find">
                <span><b>{fmtN(mine.length)}</b><em>{mine.length === 1 ? "person so far" : "people so far"}</em></span>
                <span className="mdm-find-n">{NETS.filter((n) => ed.networks.includes(n.k)).map((n) => <u key={n.k}><Badge n={n.k} size="sm" />{fmtN(mine.filter((l) => l.network === n.k).length)}</u>)}</span>
                <em className="mdm-find-t">{ed.find_note ? `${ed.find_note}${ed.found_at ? ` · ${ago(ed.found_at)}` : ""}` : "Maya looks by herself when a network runs out of people (every 6 h at most)."}</em>
                <button type="button" className="mpv-b is-main" onClick={() => void findNow()} disabled={finding}>{finding ? <span className="mg-spin" /> : I.search}{finding ? "Looking…" : "Look now"}</button>
              </div>
            </>
          ), I.people)}
          </div>
          <div className="mdm-danger"><span><b>Delete this campaign</b><em>The people and their conversations stay in People.</em></span><button type="button" className="mpv-b" onClick={() => void dropCamp(ed)}>{I.trash}Delete</button></div>
        </div>
      );
      break;
    }
    case "nets": {
      // 2026-12-16 v2: no right panel — each network shows today's use in its own limits; rhythm (on/off, hours, days) on top
      const li = st.nets?.linkedin ?? {};
      const opt = (label: string, hint: string, ctl: ReactNode, cls = "") => <div className={`mdm-opt ${cls}`}><span><b>{label}</b><em>{hint}</em></span>{ctl}</div>;
      const seg = <T extends string>(v: T, opts: [T, string, ReactNode?][], put: (x: T) => void, label: string) => (
        <span className="mdm-seg" role="radiogroup" aria-label={label}>{opts.map(([k, l, ico]) => <button key={k} type="button" role="radio" aria-checked={v === k} className={v === k ? "is-on" : ""} onClick={() => put(k)}>{ico}<span>{l}</span></button>)}</span>
      );
      const lim = (label: string, v: number, lo: number, hi: number, used: number, put: (n: number) => void) => (
        <div className="mdm-lim"><span><em>{label}</em><small>{`${used} of ${v} today`}</small></span>{step(v, lo, hi, put, "a day")}
          <i><s style={{ width: `${Math.min(100, (used / Math.max(1, v)) * 100)}%` }} /></i></div>
      );
      main = (
        <div className="mdm-cfg mdm-netpage">
          {paused.map((n) => (
            <div key={n.k} className="mli-paused mpv-lit"><i>{I.warn}</i><span><b>{`${n.label} paused`}</b><em>{netsOf(st, n.k).paused}</em></span>
              <button type="button" className="mpv-b is-main" onClick={async () => { if (await call({ action: "resume", network: n.k })) { w.toast("Resumed"); void load(); } }}>{I.play}Resume</button></div>
          ))}
          <div className="mdm-rh">
            <div className={`mdm-rh-c mdm-rh-on ${st.is_on ? "is-on" : ""}`}>
              <i>{I.dm}</i><span><b>{`${AGENT.name} writes by direct message`}</b><em>{st.is_on ? "Start low and raise slowly — like a person" : "Off: the extension waits and does nothing, on every network."}</em></span>
              {sw(st.is_on, () => set({ is_on: !st.is_on }), "On")}
            </div>
            <div className="mdm-rh-c mdm-rh-t">
              <i>{I.pace}</i><span><b>When</b><em>{st.tz}</em></span>
              <span className="mpv-ctl">{step(st.hour_from, 0, 23, (n) => set({ hour_from: Math.min(n, st.hour_to - 1) }), ":00")}<em className="mli-to">to</em>{step(st.hour_to, 1, 24, (n) => set({ hour_to: Math.max(n, st.hour_from + 1) }), ":00")}</span>
              <span className="mli-days">{DAYS.map(([d, l]) => <button key={d} type="button" className={st.days.includes(d) ? "is-on" : ""} onClick={() => set({ days: st.days.includes(d) ? st.days.filter((x) => x !== d) : [...st.days, d].sort() })}>{l}</button>)}</span>
            </div>
          </div>
          <div className="mdm-netcards">{NETS.map((n, j) => {
            const s = netsOf(st, n.k), u = today[n.k] ?? { first: 0, msgs: 0, visits: 0 };
            const put = (x: Partial<Lim>) => n.k === "linkedin" ? set({ ...(x.first != null ? { invites_day: x.first } : {}), ...(x.msgs != null ? { msgs_day: x.msgs } : {}), ...(x.visits != null ? { visits_day: x.visits } : {}) }) : setNet(n.k, x);
            const fol = !!st.nets?.[n.k]?.follow;
            const dm = n.k === "linkedin" && li.start === "dm";
            const firstL = n.k === "linkedin" ? (dm ? "First messages" : "Invitations") : fol && n.startF ? "New people (follows)" : "First messages";
            return (
              <div key={n.k} className={`mdm-nc mpv-lit ${s.on ? "is-on" : ""}`} style={{ ["--n" as string]: n.color, animationDelay: `${j * 0.05}s` } as CSSProperties}>
                <div className="mdm-nc-h"><Badge n={n.k} /><span><b>{n.label}</b><em>{startOf(st, n.k)}</em></span>
                  <u className={`is-${n.risk}`}>{n.risk === "high" ? "Strict" : n.risk === "mid" ? "Careful" : "Easy"}</u>
                  {sw(s.on, () => setNet(n.k, { on: !s.on }), `${n.label} on or off`)}</div>
                {s.on && (
                  <div className="mdm-nc-b2">
                    {n.k === "linkedin" && <div className="mdm-opts">
                      {opt("Start with", dm ? "LinkedIn only lets you write without being connected to Open Profiles (free) or with InMail credits (Premium)." : "They accept, then the conversation starts",
                        seg<"invite" | "dm">(dm ? "dm" : "invite", [["invite", "Invitation with a note", I.user], ["dm", "Direct message", I.send]], (v) => setNet("linkedin", { start: v }), "Start with"), "is-wide")}
                      {dm && opt("Use InMail credits", li.inmail ? "Premium: people without an Open Profile get an InMail (it uses your credits)" : "Off: only people with an Open Profile", sw(!!li.inmail, () => setNet("linkedin", { inmail: !li.inmail }), "Use InMail credits"))}
                      {dm && opt("If they can't get a message", li.fallback === "invite" ? "Maya sends them an invitation with a note instead" : "Maya leaves them out — nobody gets an invitation",
                        seg<"skip" | "invite">(li.fallback === "invite" ? "invite" : "skip", [["skip", "Skip them"], ["invite", "Invite them"]], (v) => setNet("linkedin", { fallback: v }), "If they can't get a message"))}
                      {(!dm || li.fallback === "invite") && opt("LinkedIn Premium", "Invitation notes up to 300 characters (else 200)", sw(st.premium, () => set({ premium: !st.premium }), "Premium"))}
                    </div>}
                    {n.startF && <div className="mdm-opts">{opt("Follow before writing", fol ? `${AGENT.name} follows each person first — it shows on your account.` : "Off: nobody is followed; she only writes.", sw(fol, () => setNet(n.k, { follow: !fol }), `Follow before writing on ${n.label}`), "is-wide")}</div>}
                    <div className="mdm-lims">
                      {lim(firstL, s.first, 1, n.max.first, u.first, (v) => put({ first: v }))}
                      {lim("Messages", s.msgs, 1, n.max.msgs, u.msgs, (v) => put({ msgs: v }))}
                      {lim("Profile visits", s.visits, 5, n.max.visits, u.visits, (v) => put({ visits: v }))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}</div>
          <p className="mdm-safe"><i>{I.warn}</i><span>If a network shows a warning, a security check or signs you out, that network stops and you get a notice — Maya never tries to get past one.</span></p>
        </div>
      );
      break;
    }
    case "conn":
      main = (
        <>
          {devs.length ? <div className="mpv-list">{devs.map((d) => {
            const on = d.last_seen && Date.now() - Date.parse(d.last_seen) < 15 * 60000;
            return (
              <div key={d.id} className="mpv-ci mpv-lit">
                <i className="mpv-av" aria-hidden="true">{I.plug}</i>
                <span><b>{d.li_name || d.label || "Chrome"}</b><em><s className={`mpv-dot ${on ? "is-active" : ""}`} />{on ? `Working · seen ${ago(d.last_seen)}` : d.last_seen ? `Last seen ${ago(d.last_seen)}` : "Paired — waiting for the extension"}{d.version ? ` · v${d.version}` : ""}{d.version && /^1\./.test(d.version) ? " · update it for the new networks" : d.version && /^2\.0\./.test(d.version) && liDm(st) ? " · update it to write on LinkedIn without invitations" : ""}</em></span>
                <button type="button" onClick={async () => { if (await call({ action: "revoke", device: d.id })) { w.toast("Disconnected"); void load(); } }} aria-label="Disconnect" title="Disconnect">{I.x}</button>
              </div>
            );
          })}</div> : <p className="mpv-empty"><i>{I.plug}</i>The extension isn't connected yet.</p>}
          <div className="mpv-sub mpv-lit">
            <b>Connect the extension</b>
            <ol className="mli-steps">
              <li><b>Install or update it</b><em>In Chrome open chrome://extensions, switch on Developer mode, choose "Load unpacked" and pick the folder extensions/maya-linkedin of the project. Already installed? Press its reload button: Chrome asks for the new networks.</em></li>
              <li><b>Get a code</b><em>Press the button below: the code works once and connects that Chrome to your company.</em></li>
              <li><b>Paste it</b><em>Open the extension (the Maya icon) and paste the code. Keep Chrome signed in to every network you switch on.</em></li>
              <li><b>Test each network</b><em>Open someone's profile on each network and press "Probar en esta pestaña" in the extension: it says which buttons and messages it finds, without clicking anything.</em></li>
            </ol>
            <div className="mli-code-row">
              <button type="button" className="mpv-b is-main" disabled={busy} onClick={() => void pair()}>{I.plug}{code ? "Another code" : "Get a connection code"}</button>
              {code && <span className="mli-code"><code>{code.slice(0, 28)}…</code><button type="button" className="mpv-b" onClick={() => { void navigator.clipboard.writeText(code); w.toast("Copied"); }}>{I.copy}Copy</button></span>}
            </div>
          </div>
        </>
      );
      aside = box("Signed in?", (
        <ol className="mdm-starts">{NETS.map((n) => <li key={n.k}><Badge n={n.k} size="sm" /><span><b>{n.label}</b><em>{netsOf(st, n.k).on ? (netsOf(st, n.k).paused ? "Paused — see Networks" : "On: keep Chrome signed in") : "Off"}</em></span></li>)}</ol>
      ), "is-preview");
      break;
    default: {
      const list = scoped.filter((l) => (!filter || l.state === filter) && (!netF || l.network === netF));
      const campName = (id: string | null) => camps.find((c) => c.id === id)?.name ?? null;
      main = open ? (
        <div className="mli-convo">
          <div className="mli-convo-h">
            <button type="button" className="mcv-rback mli-back" onClick={() => setOpen(null)} aria-label="Back">{I.back}</button>
            <Badge n={open.network} />
            <span><b>{[open.first_name, open.last_name].filter(Boolean).join(" ") || open.handle || "—"}</b><em>{[open.title, open.company, campName(open.campaign_id)].filter(Boolean).join(" · ")}</em></span>
            <a className="mpv-b" href={open.profile_url} target="_blank" rel="noreferrer">{I.link}Profile</a>
            {!["skipped", "consent"].includes(open.state) && <button type="button" className="mpv-b" onClick={async () => { if (await call({ action: "skip", lead: open.id })) { w.toast("Skipped"); setOpen(null); void load(); } }}>{I.x}Skip</button>}
          </div>
          {open.match_note && <p className="mli-why">{I.search}<span>{open.match_note}</span></p>}
          {open.note && <p className={`mli-why ${open.state === "handoff" ? "is-warn" : ""}`}>{open.state === "handoff" ? I.warn : I.dm}<span>{open.note}</span></p>}
          <div className="mli-chat">
            {!chat ? <span className="mg-spin" /> : chat.msgs.length ? chat.msgs.map((m) => (
              <p key={m.id} className={`${m.dir === "out" ? "is-me" : ""} ${m.kind === "invite" ? "is-note" : ""}`}>{m.kind === "invite" && <em>Invitation note</em>}{m.body}<small>{ago(m.at)}</small></p>
            )) : <p className="mli-none">Nothing written yet.</p>}
            {chat?.acts.filter((a) => a.kind !== "check").map((a) => (
              <p key={a.id} className="is-me is-next"><em>{`${a.kind === "invite" ? (open.network === "linkedin" ? "Invitation" : "Follow") : "Next message"} · ${when(a.due_at)}`}</em>{a.body ?? ""}</p>
            ))}
          </div>
          {open.state !== "skipped" && (
            <form className="mli-say" onSubmit={async (e) => { e.preventDefault(); if (!draft.trim()) return; if (await call({ action: "say", lead: open.id, text: draft })) { w.toast("It goes out with the next action"); void openLead(open); setDraft(""); } }}>
              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={2} placeholder="Write it yourself — it replaces Maya's next message" />
              <button type="submit" className="mpv-b is-main" aria-label="Send">{I.send}</button>
            </form>
          )}
        </div>
      ) : (
        <>
          <div className="mdm-netf">
            <button type="button" className={!netF ? "is-on" : ""} onClick={() => setNetF(null)}>Every network</button>
            {NETS.filter((n) => scoped.some((l) => l.network === n.k)).map((n) => <button key={n.k} type="button" className={netF === n.k ? "is-on" : ""} onClick={() => setNetF(netF === n.k ? null : n.k)}><Badge n={n.k} size="sm" />{n.label}<u>{fmtN(scoped.filter((l) => l.network === n.k).length)}</u></button>)}
          </div>
          <div className="mli-pipe">
            <button type="button" className={!filter ? "is-on" : ""} onClick={() => setFilter(null)}>All<u>{fmtN(scoped.filter((l) => !netF || l.network === netF).length)}</u></button>
            {STATES.filter(([k]) => counts[k]).map(([k, l, tone]) => <button key={k} type="button" className={`${filter === k ? "is-on" : ""} is-${tone}`} onClick={() => setFilter(filter === k ? null : k)}>{l}<u>{fmtN(counts[k])}</u></button>)}
          </div>
          {list.length ? <div className="mpv-list">{list.slice(0, 200).map((l) => {
            const s = STATES.find(([k]) => k === l.state);
            return (
              <button key={l.id} type="button" className="mpv-li mpv-lit mdm-row" onClick={() => void openLead(l)}>
                <i className="mdm-av"><i className="mpv-av" aria-hidden="true">{((l.first_name || l.handle || "·").trim()[0] ?? "·").toUpperCase()}</i><Badge n={l.network} size="sm" /></i>
                <span><b>{[l.first_name, l.last_name].filter(Boolean).join(" ") || (l.handle ? `@${l.handle}` : l.profile_url)}</b><em>{[l.title, l.company, campName(l.campaign_id)].filter(Boolean).join(" · ") || "—"}{` · ${ago(l.last_in_at ?? l.last_out_at ?? l.invited_at ?? l.updated_at)}`}</em></span>
                <u className={s?.[2] === "ok" ? "is-ok" : s?.[2] === "warn" ? "" : "is-draft"}>{s?.[1] ?? l.state}</u>
                <span className="mpv-chev">{I.chev}</span>
              </button>
            );
          })}</div> : <p className="mpv-empty"><i>{I.people}</i>{scoped.length ? "Nobody in this state." : ed ? "Nobody yet — switch the campaign on and keep Chrome open." : "Nobody yet — make a campaign, switch it on and keep Chrome open."}</p>}
        </>
      );
    }
  }
  const allOn = st.is_on && campsOn.length > 0 && live.length > 0;

  /* ---------- first: the list of campaigns ---------- */
  if (!ed && view === "list") {
    const tools = (
      <div className="em-tools mg-tools gp-tools">
        <button type="button" className="mdm-setb" onClick={() => { setView("settings"); setTab(paused.length || !live.length ? (live.length ? "nets" : "conn") : "nets"); setDir(1); }} title="People, networks and the extension">
          {I.pace}<span>Networks &amp; extension</span>{(paused.length > 0 || !live.length) && <i className="is-warn" />}</button>
        <button type="button" className="gp-newb" onClick={() => void newCamp()} disabled={busy} title="New campaign" aria-label="New campaign">{I.plus}</button>
      </div>
    );
    const nOf = (id: string) => { const m = leads.filter((l) => l.campaign_id === id); const n = (k: string) => m.filter((l) => l.state === k).length; return { all: m.length, talk: n("talking") + n("connected"), goal: n("consent"), you: n("handoff"), last: m.reduce((t, l) => (l.updated_at > t ? l.updated_at : t), "") }; };
    const T = { all: leads.length, talk: leads.filter((l) => l.state === "talking" || l.state === "connected").length, goal: leads.filter((l) => l.state === "consent").length, you: leads.filter((l) => l.state === "handoff").length };
    const kpi = (i: number, label: string, v: number, sub: string, lime = false) => <div className={`gp-kpi ${lime ? "is-lime" : ""}`} style={{ ["--i" as string]: i } as CSSProperties}><span>{label}</span><b>{fmtN(v)}</b><em>{sub}</em></div>;
    return (
      <div className="mkx-page mg gp mdm-ov" onMouseMove={tilt}>
        {w.bar && createPortal(tools, w.bar)}
        {missing && <div className="mpv-warn">{I.warn}<span>Messages needs <b>sql/217_base_mk_dm.sql</b> in Supabase and the <b>maya-linkedin</b> function deployed.</span></div>}
        <section className="gp-band is-ov mdm-ovband" style={{ ["--i" as string]: 0 } as CSSProperties}>
          <i className="gp-glow" aria-hidden="true" />
          <div className="gp-id">
            <span className="gp-eyebrow">{I.dm}{`${AGENT.name} · Messages`}</span>
            <h3 className="gp-ov-t">Your message campaigns</h3>
            <span className={`gp-chip ${campsOn.length ? "is-on" : ""}`}><i />{`${camps.length} campaign${camps.length === 1 ? "" : "s"} · ${campsOn.length} on`}</span>
          </div>
          <div className="gp-kpis">
            {kpi(1, "People", T.all, "found and written to")}
            {kpi(2, "Talking", T.talk, "conversations open")}
            {kpi(3, "Goal reached", T.goal, "demos, yeses, sign-ups…", true)}
            {kpi(4, "Need you", T.you, "a question only you can answer")}
          </div>
        </section>
        {camps.length ? (
          <section className="gp-card gp-ovl mdm-ovl" style={{ ["--i" as string]: 1 } as CSSProperties}>
            <div className="gp-ovl-h"><span>Campaign</span><span>State</span><span>Networks</span><span>Conversations</span><span>Last activity</span><span /></div>
            {camps.map((c) => {
              const n = nOf(c.id);
              const go = (e: { key?: string; preventDefault?: () => void }) => { if (!e.key || e.key === "Enter" || e.key === " ") { e.preventDefault?.(); openCamp(c); } };
              const who = [...(c.audience?.lists ?? []).map((id) => lists.find((l) => l.id === id)?.name), ...(c.audience?.plans ?? []).map((id) => plans.find((p) => p.id === id)?.name), c.audience?.free_on ? "free search" : null].filter(Boolean) as string[];
              return (
                <div key={c.id} role="button" tabIndex={0} className={`gp-ovl-r ${c.is_on ? "is-active" : "is-off"}`} onClick={go} onKeyDown={go}>
                  <span className="gp-ovl-name"><i className="gp-plan-ico">{GOALS.find((x) => x.key === c.goal?.key)?.ico ?? I.target}</i><span><b>{c.name}</b><em>{goalName(c.goal)}{who.length ? ` · ${who.slice(0, 2).join(", ")}${who.length > 2 ? ` +${who.length - 2}` : ""}` : ""}</em></span></span>
                  <span className={`gp-ovl-run ${c.is_on ? "is-on" : ""}`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    <button type="button" role="switch" aria-checked={c.is_on} className={`gp-swb ${c.is_on ? "is-on" : ""}`} onClick={() => void toggleCamp(c)} aria-label={c.is_on ? "Switch it off" : "Switch it on"}><u /></button>
                    <span><b>{c.is_on ? "On" : "Off"}</b><em>{c.last_error ? <i className="mdm-err">{c.last_error}</i> : c.is_on ? "writing at a person's pace" : "nothing goes out"}</em></span>
                  </span>
                  <span className="mdm-ovl-nets">{c.networks.length ? c.networks.map((k) => <Badge key={k} n={k} size="sm" />) : <em>—</em>}</span>
                  <span className="gp-ovl-nums">
                    <span><b>{fmtN(n.all)}</b><small>People</small></span>
                    <span><b>{fmtN(n.talk)}</b><small>Talking</small></span>
                    <span className="is-a"><b>{fmtN(n.goal)}</b><small>Goal</small></span>
                    <span className={n.you ? "is-warn" : ""}><b>{fmtN(n.you)}</b><small>Need you</small></span>
                  </span>
                  <span className="gp-ovl-m"><b>{n.last ? ago(n.last) : "—"}</b><small>{c.find_note ? "people found" : "no one yet"}</small></span>
                  <span className="gp-ovl-act">
                    <button type="button" className={`gp-del ${arm === c.id ? "is-armed" : ""}`} title="Delete this campaign" aria-label="Delete this campaign"
                      onClick={(e) => { e.stopPropagation(); if (arm !== c.id) { setArm(c.id); window.setTimeout(() => setArm((x) => (x === c.id ? null : x)), 3500); return; } setArm(null); void (async () => { const { error } = await supabase.from("mk_dm_campaigns").delete().eq("id", c.id); if (error) { w.toast(error.message); return; } setCamps((xs) => xs.filter((x) => x.id !== c.id)); w.toast("Deleted"); })(); }}>
                      {I.trash}{arm === c.id && <span>Delete?</span>}</button>
                    <s>{I.chev}</s>
                  </span>
                </div>
              );
            })}
          </section>
        ) : (
          <div className="mdm-hero mpv-lit">
            <i>{I.dm}</i>
            <b>{`${AGENT.name} writes by direct message`}</b>
            <em>On LinkedIn, Instagram, Facebook, X and TikTok — a real conversation first, then the goal you choose: a demo, the permission to e-mail, a resource, a call… She can find the people on each network herself.</em>
            <button type="button" className="mpv-b is-main" onClick={() => void newCamp()} disabled={busy}>{I.plus}First campaign</button>
          </div>
        )}
      </div>
    );
  }

  /* the page's header (2026-12-16, MayaHead, as in Campaigns and Find people): in a campaign its tile, name, how it is,
     its networks and on / off; in Networks & extension what they are. The way back is first in the rail. */
  const head = ed ? (
    <MayaHead ico={GOALS.find((x) => x.key === ed.goal?.key)?.ico ?? I.target} name={ed.name} onName={(v) => setE({ name: v })} placeholder="Campaign name"
      tone={ed.last_error ? "warn" : ed.is_on ? "on" : edDirty ? "draft" : "off"}
      status={ed.is_on ? "On" : edDirty ? "Draft · not saved yet" : "Off"} sub={goalName(ed.goal)}
      extra={ed.networks.length ? ed.networks.map((k) => <Badge key={k} n={k} size="sm" />) : null}
      toggle={{ on: ed.is_on, label: ed.is_on ? "On" : "Switch it on", onClick: () => void toggleCamp(ed) }} />
  ) : (
    <MayaHead ico={I.pace} name="Networks & extension" tone={paused.length ? "paused" : allOn ? "on" : "off"}
      status={paused.length ? `${paused.map((n) => n.label).join(", ")} paused` : allOn ? `${campsOn.length} campaign${campsOn.length === 1 ? "" : "s"} working` : !live.length ? "Extension not seen" : "Nothing going out"}
      sub="Shared by every campaign" />
  );
  return (
    <div className="mkx-page mg gp mpv mli mdm">
      {w.bar && createPortal(head, w.bar)}
      {missing && <div className="mpv-warn">{I.warn}<span>Messages needs <b>sql/217_base_mk_dm.sql</b> in Supabase and the <b>maya-linkedin</b> function deployed.</span></div>}
      <div className="mpv-shell" onMouseMove={light}>
        <nav className="mpv-card mpv-rail" aria-label="Messages">
          <MayaBack label="All campaigns" onClick={toList} ico={I.back} />
          {!ed && (
          <div className={`mpv-sc ${allOn ? "is-all" : ""}`}>
              <div className="mpv-sc-h"><i>{I.dm}</i>
                <span><b>{allOn ? `${campsOn.length} campaign${campsOn.length === 1 ? "" : "s"} working` : !live.length ? "Extension not seen" : !campsOn.length ? "No campaign on" : "Switched off"}</b><em>{onNets.length ? onNets.map((n) => n.label).join(" · ") : "No network on yet"}</em></span></div>
              <div className="mpv-sc-bar">{NETS.map((n, j) => {
                const s = netsOf(st, n.k);
                return <button key={n.k} type="button" className={s.paused ? "is-warn" : s.on ? "is-ok" : ""} style={{ animationDelay: `${0.15 + j * 0.07}s` }} onClick={() => pick("nets")} title={`${n.label} · ${s.paused ? "paused" : s.on ? "on" : "off"}`} aria-label={`${n.label} · ${s.paused ? "paused" : s.on ? "on" : "off"}`} />;
              })}</div>
            </div>
          )}
          <div className="mpv-nav">
            <s className="mpv-ind" aria-hidden="true" style={{ transform: `translateY(${curI * 54}px)` }} />
            {TABS.map((x) => (
              <button key={x.k} type="button" className={x.k === cur.k ? "is-on" : ""} onClick={() => pick(x.k)} aria-current={x.k === cur.k ? "page" : undefined}>
                <i>{x.ico}</i><span>{x.n}</span><u className={`is-${x.st[0]}`}>{x.st[1]}</u>
              </button>
            ))}
          </div>
          <p className="mpv-legal"><i>{I.warn}</i><span>None of these networks allows automation in its terms, and they can restrict the account. Keep the limits low.</span></p>
        </nav>
        <section className="mpv-card mpv-panel">
          <header>
            <i key={`i-${cur.k}`}>{cur.ico}</i>
            <span key={`t-${cur.k}-${ed?.id ?? ""}`} className={dir > 0 ? "is-dn" : "is-up"}><b>{cur.t}</b><em>{cur.sub}</em></span>
            {dirty && <span className="mpv-save"><em><s />Unsaved changes</em>
              <button type="button" className="mpv-b" onClick={undo}>Undo</button>
              <button type="button" className="mpv-b is-main" disabled={busy} onClick={() => void save()}>{I.ok}Save</button></span>}
          </header>
          <div className={`mpv-pb ${dir > 0 ? "is-dn" : "is-up"}`} key={`b-${cur.k}-${open?.id ?? ""}-${ed?.id ?? ""}`}>
            <div className={`mpv-split ${aside ? "" : "is-one"}`}>
              <div className="mpv-main">{main}</div>
              {aside && <aside className="mpv-aside">{aside}</aside>}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
