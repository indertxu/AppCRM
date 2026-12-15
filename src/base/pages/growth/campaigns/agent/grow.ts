/* =====================================================================
   BASE: a copy of Enterprise's src/components/pages/contacts/agent/grow.ts (2026-12-05, imports adjusted) — keep them the same.
   ENTERPRISE · Maya › Find people + Inbound leads — shared pieces (2026-12-05, SQL 185).
   The prospecting plan (who to find), the calls to the lusha / ai-gateway functions, and the quality score
   used for people who come in through forms (the same idea as the server's score for Lusha people).
   ===================================================================== */
import { supabase } from "../../../../../components/api/supabase";
import type { SeriesRow } from "../series/MkSeries";
import { useEffect, useRef } from "react";
import type { MailAcct } from "../../../../../components/api/marketingHub";

export interface Icp { titles: string[]; countries: string[]; sizes: string[]; keywords: string[]; competitors: string[]; notes: string }
export interface Plan {
  id: string; name: string; status: "draft" | "active" | "paused"; icp: Icp; monthly_credits: number; reveal_tiers: string[]; per_run: number;
  cadence: "manual" | "daily" | "weekly"; list_id: string | null; next_run_at: string | null; last_run_at: string | null; last_error: string | null; created_at: string;
  /** SQL 192: when it looks by itself — the hour (0–23), the weekdays of a weekly search (ISO 1 Mon … 7 Sun), the time zone */
  run_hour?: number; run_days?: number[]; run_tz?: string;
  /** where the search looks (SQL 187): lusha · apollo · hunter (people) · web · wikidata · gleif (companies) */
  sources: string[];
  /** SQL 188: before each search Maya adds companies that fit (web + the picked company sources), then looks for their people */
  find_companies?: boolean;
}
export interface Account { id: string; plan_id: string; name: string; domain: string | null; country: string | null; city: string | null; sector: string | null; size: string | null; why: string | null; source: "web" | "manual" | "lusha" | "apollo" | "hunter" | "gleif" | "wikidata"; source_url: string | null; fit: number | null; verified: boolean; status: "target" | "excluded"; created_at: string }
export interface Prospect {
  id: string; plan_id: string | null; source_id: string; first_name: string | null; last_name: string | null; title: string | null; seniority: string | null;
  country: string | null; city: string | null; linkedin: string | null; company_name: string | null; company_domain: string | null; company_industry: string | null;
  has_email: boolean; email_verified: boolean; has_phone: boolean; score: number; tier: "A" | "B" | "C"; reasons: string[];
  status: "found" | "revealed" | "imported" | "skipped" | "no_data" | "in_crm"; email: string | null; contact_id: string | null; credits: number; found_at: string; revealed_at: string | null; imported_at: string | null;
}
export interface Run { id: string; plan_id: string; started_at: string; finished_at: string | null; status: "running" | "done" | "failed"; looked: number; fresh: number; tier_a: number; tier_b: number; revealed: number; imported: number; credits: number; error: string | null; beat_at?: string | null; hops?: number }

/** what the pages get from Marketing */
export interface GrowWorld {
  bar: HTMLElement | null;
  toast: (s: string) => void;
  lists: { id: string; name: string; kind: string; entity: string; member_count?: number | null }[];
  me: { id: string | null; email: string; company: string };
  reload: () => void;
  newSeries: (seed: Partial<SeriesRow>) => void;
  go: (k: "forms" | "website" | "series" | "audiences" | "agent" | "prospect" | "inbound" | "mcamp") => void;
  /** the mailboxes campaigns can go from (Settings › Integrations) and the person's Outlook, if connected */
  accounts: MailAcct[]; outlookMail: string | null;
}

export const SIZE_KEYS = ["1–10", "11–50", "51–200", "201–500", "501–1k", "1k–5k", "5k+"];
export const ROLE_IDEAS = ["CFO", "Chief Financial Officer", "Finance Director", "Director Financiero", "Director Financeiro", "Controller", "Head of Finance", "CEO", "Founder", "Managing Director", "Director General"];
export const blankIcp = (): Icp => ({ titles: ["CFO", "Chief Financial Officer", "Finance Director", "Director Financiero", "Controller"], countries: ["Spain", "Portugal"], sizes: ["51–200", "201–500", "501–1k", "1k–5k"], keywords: [], competitors: [], notes: "" });
export const icpOf = (x: any): Icp => ({ ...blankIcp(), titles: [], countries: [], sizes: [], ...(x ?? {}) });
export const fmtN = (n: number) => Math.round(n || 0).toLocaleString("en-GB");
export const fmtAgo = (iso: string | null) => {
  if (!iso) return "—";
  const m = (Date.now() - Date.parse(iso)) / 60000;
  return m < 2 ? "just now" : m < 60 ? `${Math.round(m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : m < 2880 ? "yesterday" : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

export const fmtIn = (iso: string | null) => {
  if (!iso) return "—";
  const m = (Date.parse(iso) - Date.now()) / 60000;
  return m <= 5 ? "in a few minutes" : m < 60 ? `in ${Math.round(m)} min` : m < 1440 ? `in ${Math.round(m / 60)} h` : m < 2880 ? "tomorrow" : `on ${new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}`;
};

async function fn<T>(name: string, body: object): Promise<T & { error?: string; code?: string }> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (!error) return (data ?? {}) as any;
  try {
    const b = await (error as any).context?.json?.();
    // an older function on the server that doesn't know this action yet
    if (b?.error && /unknown action/i.test(String(b.error))) return { error: `The server doesn't have this yet — the "${name}" function needs deploying.`, code: "not_deployed" } as any;
    if (b?.error) return { error: String(b.error), code: b.code } as any;
  } catch { /* not JSON */ }
  return { error: String((error as any)?.message ?? error) } as any;
}
/** BASE (SQL 187): the other sources' keys and the free company sources (all in the "lusha" function) */
export type SrcState = { lusha: boolean; apollo: { connected: boolean; credits?: { total: number; used: number; remaining: number } | null; error?: string | null }; hunter: { connected: boolean; credits?: { total: number; used: number; remaining: number } | null; error?: string | null } };
export const srcStatus = (credits = false) => fn<Partial<SrcState>>("lusha", { action: "src_status", credits });
export const srcConnect = (provider: "apollo" | "hunter", apiKey: string) => fn<{ ok?: boolean; credits?: { total: number; used: number; remaining: number } | null }>("lusha", { action: "src_connect", provider, apiKey });
export const srcDisconnect = (provider: "apollo" | "hunter") => fn<{ ok?: boolean }>("lusha", { action: "src_disconnect", provider });
export const prospectCompanies = (planId: string) => fn<{ added?: number; by?: Record<string, number>; errors?: string[] }>("lusha", { action: "prospect_companies", planId });
export const prospectRun = (planId: string, findOnly: boolean) => fn<{ run?: Run | null }>("lusha", { action: "prospect_run", planId, findOnly });
/** the search runs on the server and goes on if you leave: { started } (or { running } when one is already going) */
export const prospectStart = (planId: string) => fn<{ started?: boolean; running?: boolean; run?: Run | null }>("lusha", { action: "prospect_run", planId, findOnly: true, background: true });
/** a run still going (one older than 4 minutes was cut off by the server) */
/** running, with a sign of life in the last 4 minutes (engine v2, SQL 203: a long search hands over between calls and beats) */
export const isLive = (r: Run | null | undefined) => !!r && r.status === "running" && Date.now() - new Date(r.beat_at ?? r.started_at).getTime() < 4 * 60_000;

/* when a search looks by itself (same rule as the lusha function) */
export const DAYS: { n: number; s: string; l: string }[] = [
  { n: 1, s: "Mo", l: "Monday" }, { n: 2, s: "Tu", l: "Tuesday" }, { n: 3, s: "We", l: "Wednesday" }, { n: 4, s: "Th", l: "Thursday" },
  { n: 5, s: "Fr", l: "Friday" }, { n: 6, s: "Sa", l: "Saturday" }, { n: 7, s: "Su", l: "Sunday" },
];
export const myTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Madrid"; } catch { return "Europe/Madrid"; } };
const tzOff = (tz: string, at: number) => {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(at / 1000) * 1000;
};
export function nextRunAt(p: Pick<Plan, "cadence" | "run_hour" | "run_days" | "run_tz">, from = Date.now()): string | null {
  if (p.cadence !== "daily" && p.cadence !== "weekly") return null;
  let tz = p.run_tz || myTz();
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { tz = "Europe/Madrid"; }
  const hour = Math.max(0, Math.min(23, Math.round(p.run_hour ?? 8)));
  const days = p.cadence === "daily" ? [1, 2, 3, 4, 5, 6, 7] : (p.run_days?.length ? p.run_days : [1]);
  const local = new Date(from + tzOff(tz, from));
  for (let i = 0; i < 9; i++) {
    const d = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + i, hour));
    if (!days.includes(d.getUTCDay() || 7)) continue;
    let t = d.getTime() - tzOff(tz, d.getTime());
    t = d.getTime() - tzOff(tz, t);
    if (t > from + 60_000) return new Date(t).toISOString();
  }
  return null;
}
export const hourText = (h?: number) => `${String(Math.max(0, Math.min(23, h ?? 8))).padStart(2, "0")}:00`;
/** for the overview: "Every day" / "Every week" + the weekdays (short, each its own word so they translate) / "When you ask" */
export function whenOf(p: Pick<Plan, "cadence" | "run_hour" | "run_days">): { what: string; days: string[]; hour: string } {
  if (p.cadence === "daily") return { what: "Every day", days: [], hour: hourText(p.run_hour) };
  if (p.cadence === "weekly") { const ds = (p.run_days?.length ? p.run_days : [1]).slice().sort((a, b) => a - b); return { what: ds.length === 7 ? "Every day" : "Every week", days: ds.length === 7 ? [] : ds.map((n) => DAYS[n - 1].s), hour: hourText(p.run_hour) }; }
  return { what: "When you ask", days: [], hour: "" };
}
export const prospectReveal = (planId: string, ids: string[]) => fn<{ revealed?: number; imported?: number; credits?: number }>("lusha", { action: "prospect_reveal", planId, ids });
export const prospectWeb = (icp: Icp, exclude: string[], company: string) =>
  fn<{ accounts?: Omit<Account, "id" | "plan_id" | "source" | "status" | "created_at">[]; web?: boolean; searches?: number }>("ai-gateway", { action: "mk_prospect_web", icp, exclude, company, want: 20 });
/** About your company (Settings › Your account, SQL 189) — what Maya knows about the company */
export type About = { website: string | null; about: string | null; customers: string | null; mission: string | null; goal: string | null; updated_at?: string | null };
export const loadAbout = async (): Promise<About | null> => {
  const { data, error } = await supabase.from("company_about").select("website, about, customers, mission, goal, updated_at").maybeSingle();
  return error ? null : ((data as About | null) ?? null);
};
export const aboutFilled = (a: About | null) => !!a && !!(a.about?.trim() || a.customers?.trim() || a.website?.trim());
/** Maya proposes who to look for from About your company (AI, ai-gateway mk_prospect_suggest) */
export type IcpSuggest = { titles?: string[]; countries?: string[]; sizes?: string[]; keywords?: string[]; competitors?: string[]; why?: string; web?: boolean };
export const prospectSuggest = (about: About, icp: Icp, company: string) => {
  const { updated_at: _u, ...a } = about;
  return fn<IcpSuggest>("ai-gateway", { action: "mk_prospect_suggest", about: a, icp, company });
};
/** Maya's last proposal, kept for the whole company (SQL 190 mk_icp_suggest) — the next search reuses it, no AI */
export const loadSuggest = async (): Promise<{ data: IcpSuggest; at: string } | null> => {
  const { data, error } = await supabase.from("mk_icp_suggest").select("data, created_at").maybeSingle();
  if (error || !data) return null;
  return { data: (data as { data: IcpSuggest }).data ?? {}, at: (data as { created_at: string }).created_at };
};
export const saveSuggest = async (d: IcpSuggest) => {
  const { web: _w, ...data } = d;
  await supabase.from("mk_icp_suggest").upsert({ data, created_at: new Date().toISOString() }, { onConflict: "tenant_id" });
};
export const lushaCredits = () => fn<{ connected?: boolean; credits?: { total: number; used: number; remaining: number } | null }>("lusha", { action: "status", credits: true });
export const monthStartIso = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };

/* ---------- the quality of someone who came in by a form (no Lusha signals: role, e-mail, country) ---------- */
const norm = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const SENIOR = /\b(chief|cfo|ceo|coo|cto|cmo|founder|owner|president|partner|managing director|director|head of|vp|vice[- ]president|general manager|gerente|socio|fundador|consejero|presidente|administrador)\b/i;
export const FREE_MAIL = /@(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|msn|aol|proton(mail)?|gmx|telefonica|movistar)\./i;
export function leadScore(c: { position?: string | null; email?: string | null; country?: string | null }, icp: Icp, countryName: (code: string) => string) {
  let s = 0; const why: string[] = [];
  const t = String(c.position ?? ""), tl = norm(t);
  const titles = (icp.titles ?? []).map(norm).filter(Boolean);
  if (tl && titles.some((x) => tl.includes(x) || x.split(" ").every((w) => w.length < 3 || tl.includes(w)))) { s += 45; why.push(`Role: ${t}`); }
  else if (SENIOR.test(t)) { s += 25; why.push("Senior role"); }
  else if (t) s += 6;
  const em = String(c.email ?? "");
  if (em && !FREE_MAIL.test(em)) { s += 20; why.push("Work e-mail"); } else if (em) { s += 4; why.push("Personal e-mail"); }
  const cn = c.country ? (/^[A-Z]{2}$/.test(c.country) ? countryName(c.country) : c.country) : "";
  if (cn && (icp.countries ?? []).map(norm).includes(norm(cn))) { s += 12; why.push(cn); }
  s = Math.min(100, s);
  return { score: s, tier: (s >= 60 ? "A" : s >= 35 ? "B" : "C") as "A" | "B" | "C", why };
}

/* =====================================================================
   Maya › Campaigns (Base, 2026-12-08, SQL 193): automatic e-mail campaigns. Each one is a series (mk_recurring,
   kind "maya", ai = false) with ONE e-mail Maya wrote from its goal, repeating on its schedule; the server
   (marketing-hub rec_due) sends each date to the list's people this campaign hasn't e-mailed yet — or not in the
   last N months ("everyone again every 3 months") — at most max_per_send a day.
   ===================================================================== */
export type CampGoal = "demo" | "buy" | "reply" | "form" | "content" | "event";
export const GOALS: { k: CampGoal; label: string; url: string }[] = [
  { k: "demo", label: "Book a demo", url: "Booking link, e.g. calendly.com/you/30min" },
  { k: "buy", label: "Buy on the website", url: "Product or pricing page" },
  { k: "reply", label: "Reply to the e-mail", url: "" },
  { k: "form", label: "Answer a form", url: "The form's link" },
  { k: "content", label: "Read or download", url: "The guide, case or video" },
  { k: "event", label: "Sign up to an event", url: "The sign-up page" },
];
export interface CampMail { subject: string; subjects?: string[]; preheader: string; paragraphs: string[]; cta_label: string; cta_url: string; why?: string; /** P.S. after the signature (without the prefix) */ ps?: string }
export interface CampMaya {
  /** several goals (the first is the main one: its link is the button); each goal with a link keeps it here */
  goals: CampGoal[]; links: Partial<Record<CampGoal, string>>; notes: string;
  /** who: marketing lists + Find people searches (their list); list_ids = all the lists the server reads (SQL 194) */
  lists: string[]; plans: string[]; list_ids?: string[];
  /** @deprecated first version: one goal, one link */ goal?: CampGoal; url?: string;
  /** who: everyone in the list (new people as they arrive) / only people who arrive from the launch on */
  start: "all" | "new";
  /** everyone again every N weeks / months (0 = never: each person goes through the e-mails once). A new round is a
   *  NEW e-mail (seq.rounds), drafted draft_days before its date from what the earlier ones taught (2026-12-08) */
  again: number; again_unit?: "days" | "weeks" | "months";
  /** the first day of round 1 (set when the campaign is first switched on); round n opens (n-1) periods later */
  again_from?: string | null;
  /** Maya drafts the round's e-mail this many days before it goes, so you can read it */
  draft_days?: number;
  /** how draft_days is shown: in days or in weeks */
  draft_unit?: "days" | "weeks";
  /** the signature as plain text (signature) or as HTML — yours, pasted, with pictures (sig_html, cleaned) */
  sig_mode?: "text" | "html"; sig_html?: string;
  /** the mailboxes it goes out from, taking turns (connected account ids, "" = your Outlook); each at most sender_cap a day (SQL 199) */
  senders?: string[]; sender_cap?: number;
  /** each person in their own language, from their country (default on); langs = the ones the lists need besides the campaign's */
  auto_lang?: boolean; langs?: string[];
  /** the round's e-mail waits for your OK before it goes */
  round_ok?: boolean;
  rhythm: "daily" | "weekdays" | "weekly"; days: number[]; hour: number;
  /** "best": each batch goes when Maya expects most replies (SQL 215); "fixed" / unset: every day at `hour` */
  timing?: "best" | "fixed";
  /** @deprecated before the sequence: one e-mail (it becomes e-mail 1, version A) */ mail?: CampMail | null;
  signature: string; written_at?: string | null;
  /** the sequence (SQL 196): e-mail 1 when they come in, then the follow-ups; each e-mail with its versions (A/B) */
  seq: CampSeq;
}
/** one version of an e-mail of the sequence: the text, its HTML for the server, who wrote it, and how its A/B round ended */
/** a translation of an e-mail (2026-12-09): src = srcKey of the original it was made from (outdated when they differ) */
export interface CampTr { mail: CampMail; html?: string; src: string }
export interface SeqVar { id: string; mail: CampMail; html?: string; by?: "maya" | "you"; written_at?: string; retired?: string; winner_at?: string; result?: unknown; tr?: Record<string, CampTr> }
export interface SeqStep { id: string; wait_days: number; variants: SeqVar[] }
export interface CampSeq {
  steps: SeqStep[];
  /** Maya writes the next follow-ups and new challengers by herself, from the results (the yes to the AI) */
  auto: boolean;
  /** A/B: versions of each e-mail compete, the best stays */
  ab: boolean;
  /** at most this many e-mails per person (2–6) */
  max: number;
  log?: { at: string; t: string }[];
  /** "everyone again": one new e-mail per round (round 2, 3…), for everyone who already got the earlier ones */
  rounds?: SeqRound[];
}
/** the e-mail of a new round: written by Maya (draft_days before `at`) or by you; ok_at = your OK when the campaign asks for it */
export interface SeqRound { n: number; at: string; mail?: CampMail; html?: string; by?: "maya" | "you"; written_at?: string; ok_at?: string | null; tr?: Record<string, CampTr> }
/** dates as YYYY-MM-DD (Madrid, like every series) */
const ymd = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
export const addPeriod = (day: string, n: number, unit: "weeks" | "months" | "days"): string => {
  const [y, m, d] = day.split("-").map(Number);
  if (unit !== "months") { const t = new Date(Date.UTC(y, m - 1, d + (unit === "weeks" ? 7 : 1) * n)); return t.toISOString().slice(0, 10); }
  const tm = m - 1 + n, yy = y + Math.floor(tm / 12), mm = ((tm % 12) + 12) % 12;
  return ymd(yy, mm, Math.min(d, new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate()));
};
/** round n's first day (round 1 = the start) */
export const againUnit = (m: CampMaya): "days" | "weeks" | "months" => (m.again_unit === "days" || m.again_unit === "weeks" ? m.again_unit : "months");
export const roundDate = (m: CampMaya, from: string, n: number) => addPeriod(from, (n - 1) * Math.max(1, m.again || 1), againUnit(m));
/** the period between rounds, in days (to keep the draft inside it) */
export const againDays = (m: CampMaya) => Math.max(1, m.again || 1) * (againUnit(m) === "months" ? 30 : againUnit(m) === "weeks" ? 7 : 1);
/** the round running on `today` (1 when "everyone again" is off) */
export const roundNow = (m: CampMaya, from: string, today: string) => { if (!m.again) return 1; let n = 1; while (n < 400 && roundDate(m, from, n + 1) <= today) n++; return n; };
export const roundFrom = (m: CampMaya, created?: string | null) => m.again_from || (created ?? "").slice(0, 10) || new Date().toISOString().slice(0, 10);
export const againText = (m: CampMaya) => { const u = againUnit(m); return !m.again ? "once each" : `again every ${m.again === 1 ? u.slice(0, -1) : `${m.again} ${u}`}`; };
/** the signature that goes under the e-mail: HTML when chosen, else the text */
export const sigOf = (m: CampMaya) => (m.sig_mode === "html" && m.sig_html?.trim() ? { html: m.sig_html } : { text: m.signature });
export const SEQ_WAITS = [2, 3, 4, 5, 7, 10, 14];
export const blankSeq = (): CampSeq => ({ steps: [{ id: "s1", wait_days: 0, variants: [] }], auto: true, ab: false, max: 1 });
/** how each e-mail / version did (SQL 196 mk_seq_stats) */
export interface SeqStat { step: number; variant: string; sent: number; opened: number; clicked: number; replied: number; first_at: string | null; waiting: number }
export const seqStats = async (id: string): Promise<SeqStat[]> => { const { data, error } = await supabase.rpc("mk_seq_stats", { p_series: id }); return error ? [] : ((data ?? []) as SeqStat[]); };
export interface Camp {
  id: string; name: string; status: "draft" | "active" | "paused" | "ended"; list_id: string | null; schedule: any; emails: any[];
  sender_account: string | null; from_address: string | null; reply_to: string | null; avoid_days: number; max_per_send: number; lang: string;
  next_at: string | null; sent_count: number; last_at: string | null; last_error: string | null; maya: CampMaya; series_avoid_days: number; only_since: string | null;
  created_at: string; updated_at: string;
  /** when Maya has writing to do (SQL 196): the next follow-up, an A/B round, or a round's new e-mail on its draft day */
  ai_due?: string | null;
  /** what Maya chose for the next batch on "Best time", and why (SQL 215) */
  best?: CampBest | null;
}
export const CAMP_COLS = "id, name, status, list_id, schedule, emails, sender_account, from_address, reply_to, avoid_days, max_per_send, lang, next_at, sent_count, last_at, last_error, maya, series_avoid_days, only_since, created_at, updated_at, ai_due, best";
/** a notification (Maya drafted a round's e-mail) opens its campaign: Growth › Campaigns takes it once */
let campWant: string | null = null;
export const setCampWant = (id: string | null) => { campWant = id; if (id) window.dispatchEvent(new CustomEvent("next:mk-camp")); };
export const takeCampWant = () => { const x = campWant; campWant = null; return x; };
/* BASE (2026-12-15): "new …" from Maya's Actions menu, for one of her pages — open already or about to open */
export type MayaNew = "search" | "campaign" | "series";
let mayaNewWant: MayaNew | null = null;
export const askMayaNew = (k: MayaNew) => { mayaNewWant = k; window.dispatchEvent(new CustomEvent("next:maya-new")); };
/** the page runs `run` once when asked for its kind of "new" (on opening, or while open) */
export function useMayaNew(k: MayaNew, run: () => void) {
  const fn = useRef(run);
  fn.current = run;
  useEffect(() => {
    const take = () => { if (mayaNewWant !== k) return; mayaNewWant = null; fn.current(); };
    take();
    window.addEventListener("next:maya-new", take);
    return () => window.removeEventListener("next:maya-new", take);
  }, [k]);
}
export const blankMaya = (signature = ""): CampMaya => ({ goals: ["demo", "reply"], links: {}, notes: "", lists: [], plans: [], start: "all", again: 4, again_unit: "days", draft_days: 3, round_ok: true, rhythm: "daily", days: [1, 2, 3, 4, 5], hour: 9, timing: "best", signature, seq: blankSeq() });
export const mayaOf = (x: any, signature = "", listId: string | null = null): CampMaya => {
  const m = { ...blankMaya(signature), ...(x ?? {}) } as CampMaya;
  // the first version had one goal + one link + the series' own list
  if (!x?.goals && x?.goal) { m.goals = [x.goal]; m.links = x.url ? { [x.goal]: x.url } : {}; }
  if (!x?.lists && listId) m.lists = [listId];
  m.goals = m.goals.length ? m.goals : ["demo"];
  // before the sequence: its one e-mail is e-mail 1, version A
  if (!x?.seq) m.seq = { ...blankSeq(), steps: [{ id: "s1", wait_days: 0, variants: x?.mail ? [{ id: "A", mail: x.mail, by: "maya" }] : [] }] };
  if (!m.seq.steps.length) m.seq.steps = [{ id: "s1", wait_days: 0, variants: [] }];
  // every day (2026-12-09): e-mail 1 to whoever is new and the follow-ups as they fall due — no days to choose
  m.rhythm = "daily";
  // 2026-12-10: e-mail 1, then — with an "again" period — e-mail 2, 3… up to 8 to whoever didn't reply, each one
  // period after the one before; Maya rewrites each e-mail as she learns (every version is an iteration)
  m.seq = { ...m.seq, max: m.again > 0 ? 8 : 1 };
  return m;
};
/** the link of the button: the first goal that has one */
export const mainLink = (m: CampMaya) => { for (const g of m.goals) { const u = campUrl(m.links[g] ?? ""); if (u && g !== "reply") return u; } return ""; };
/** the series' schedule (Madrid time, as every series) from the campaign's rhythm */
export const campSchedule = (m: CampMaya, start: string) => ({
  kind: "every", n: 1, unit: m.rhythm === "daily" ? "day" : "week", days: m.rhythm === "weekdays" ? [1, 2, 3, 4, 5] : m.rhythm === "weekly" ? (m.days.length ? m.days : [1]) : undefined,
  time: hourText(m.hour), start, end: { kind: "never" },
});
export const campWrite = (b: { goals: CampGoal[]; links: Partial<Record<CampGoal, string>>; notes: string; lang: string; company: string; audience: { name: string; description?: string; sample?: { job: string; company: string; country: string }[] }; previous?: { subject: string; paragraphs: string[] } | null;
  /** improve the e-mail on screen: what the person asks, and the current e-mail */ improve?: string; current?: CampMail | null;
  /** an e-mail of the sequence: which one, and the earlier ones with their numbers */ sequence?: { step: number; previous?: unknown[] };
  /** a new round's e-mail ("everyone again"): which round; sequence.previous has the earlier e-mails and how they did */ round?: number;
  /** the campaign it is for: its AI cost is counted on it (SQL 205) */ ref?: string }) =>
  fn<CampMail>("ai-gateway", { action: "mk_campaign_write", ...b });
export interface Sample { contact_id: string; email: string; first_name: string; last_name: string; job: string; city: string; company: string; country: string }
/** several lists at once (SQL 194): people with an e-mail, each counted once */
export const listsSample = async (ids: string[], n = 3): Promise<Sample[]> => { if (!ids.length) return []; const { data, error } = await supabase.rpc("mk_lists_sample", { p_lists: ids, p_n: n }); return error ? [] : ((data ?? []) as Sample[]); };
/** a sending mailbox of your own (any SMTP: IONOS, Google Workspace, Microsoft 365, Zoho, your domain) — the password goes
 *  straight to the server (marketing-hub smtp_connect, kept in connected_account_tokens) and never comes back */
export interface SenderBox { id: string; email: string; display_name: string | null; status: string; settings?: { host?: string; label?: string } | null }
export const addSender = async (b: { email: string; password: string; name?: string; host?: string; port?: number }) => {
  const r = await fn<{ account?: SenderBox }>("marketing-hub", { action: "smtp_connect", email: b.email, password: b.password, name: b.name || null, host: b.host || null, port: b.port ?? 465, label: "Campaigns" });
  return r.error ? { error: r.error } : { account: r.account ?? null };
};
/* ---- each person in their own language (2026-12-09, SQL 200) — the same table as marketing-hub / ai-gateway ---- */
export const MAIL_LANGS: [string, string][] = [["es", "Spanish"], ["en", "English"], ["pt", "Portuguese"], ["fr", "French"], ["de", "German"], ["it", "Italian"]];
const C_LANG: Record<string, string> = {};
const putL = (l: string, xs: string) => xs.split(",").forEach((k) => { C_LANG[k.trim()] = l; });
putL("es", "es,spain,espana,mx,mexico,ar,argentina,co,colombia,cl,chile,pe,peru,ve,venezuela,ec,ecuador,gt,guatemala,cu,cuba,bo,bolivia,do,dominican republic,republica dominicana,hn,honduras,py,paraguay,sv,el salvador,ni,nicaragua,cr,costa rica,pa,panama,uy,uruguay,pr,puerto rico,gq,equatorial guinea,guinea ecuatorial");
putL("pt", "pt,portugal,br,brazil,brasil,ao,angola,mz,mozambique,mocambique,cv,cape verde,cabo verde,gw,guinea-bissau,guine-bissau,st,sao tome and principe,tl,timor-leste");
putL("fr", "fr,france,be,belgium,belgique,lu,luxembourg,mc,monaco,ma,morocco,maroc,dz,algeria,algerie,tn,tunisia,tunisie,sn,senegal,ci,cote d'ivoire,ivory coast,cm,cameroon,cameroun");
putL("de", "de,germany,deutschland,alemania,at,austria,osterreich,ch,switzerland,schweiz,suiza,li,liechtenstein");
putL("it", "it,italy,italia,sm,san marino,va,vatican");
/** a person's language from their country (code or name, any case or accents); "" when unknown */
export const langOf = (country: string | null | undefined): string => {
  const k = String(country ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  return k ? C_LANG[k] ?? "en" : "";
};
/** what a translation was made from (the same hash on the server) */
export const srcKey = (m: CampMail): string => {
  const s = JSON.stringify([m.subject ?? "", m.preheader ?? "", m.paragraphs ?? [], m.cta_label ?? "", m.ps ?? ""]);
  let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};
/** the countries of the people in these lists (each e-mail once) */
export const listsCountries = async (ids: string[]): Promise<{ country: string; n: number }[]> => {
  if (!ids.length) return [];
  const { data, error } = await supabase.rpc("mk_lists_countries", { p_lists: ids });
  return error ? [] : ((data ?? []) as { country: string; n: number }[]);
};
/** Maya translates an e-mail as a native writer of that language would write it (ai-gateway mk_campaign_translate) */
export const campTranslate = (mail: CampMail, from: string, to: string, ref?: string) =>
  fn<Partial<CampMail>>("ai-gateway", { action: "mk_campaign_translate", ref, from, to, mail: { subject: mail.subject, subjects: mail.subjects ?? [], preheader: mail.preheader, paragraphs: mail.paragraphs, cta_label: mail.cta_label, ps: mail.ps ?? "" } });

/** everyone in the lists, each e-mail once, a page at a time (SQL 198) — in_lists: in how many of these lists */
export interface ListPerson extends Sample { in_lists: number }
/** who got each e-mail × iteration of a campaign and what came of it (SQL 201) */
export interface CampPerson {
  step: number; variant: string; send_id: string; contact_id: string | null; email: string; name: string; job: string; company: string;
  sent_at: string; opened_at: string | null; clicked_at: string | null; replied_at: string | null; reply: string | null;
  booked_at: string | null; booked_for: string | null; booking_status: string | null;
}
export const campPeople = async (id: string): Promise<CampPerson[]> => {
  const { data, error } = await supabase.rpc("mk_campaign_people", { p_series: id });
  return error ? [] : ((data ?? []) as CampPerson[]);
};
/** a campaign's own AI calls: writing, translating, the sequence job (SQL 205 — counted from 2026-12-11 on) */
export interface CampAi { at: string; eur: number; tokens: number; feature: string }
export const campAi = async (id: string): Promise<CampAi[]> => {
  const { data, error } = await supabase.rpc("mk_campaign_ai", { p_series: id });
  return error ? [] : ((data ?? []) as CampAi[]).map((r) => ({ ...r, eur: Number(r.eur) || 0, tokens: Number(r.tokens) || 0 }));
};
/** how each demo of a campaign was traced to its e-mail (SQL 207): "link" = booked from that e-mail's link, "last" = the last e-mail before booking */
export const campDemos = async (id: string): Promise<Map<string, "link" | "last">> => {
  const { data, error } = await supabase.rpc("mk_campaign_demos", { p_series: id });
  return new Map(error ? [] : ((data ?? []) as { send_id: string; how: "link" | "last" }[]).map((r) => [r.send_id, r.how]));
};
/** where a campaign's people came from: each list / Maya search — in it now, written to, replied, demos (SQL 205) */
export interface CampList { list_id: string; name: string; from_search: boolean; people: number; reached: number; replied: number; demos: number }
export const campLists = async (id: string): Promise<CampList[]> => {
  const { data, error } = await supabase.rpc("mk_campaign_lists", { p_series: id });
  return error ? [] : ((data ?? []) as CampList[]);
};
export const listsPeople = async (ids: string[], q: string, offset: number, limit = 60): Promise<ListPerson[] | null> => {
  if (!ids.length) return [];
  const { data, error } = await supabase.rpc("mk_lists_people", { p_lists: ids, p_q: q.trim() || null, p_limit: limit, p_offset: offset });
  return error ? null : ((data ?? []) as ListPerson[]);
};
/** the counts behind "N people" (SQL 198): distinct e-mails, list entries, the same e-mail on two contacts, people without an e-mail */
export interface ListCounts { people: number; entries: number; no_email: number; same_email: number }
export const listsCounts = async (ids: string[]): Promise<ListCounts | null> => { if (!ids.length) return null; const { data, error } = await supabase.rpc("mk_lists_counts", { p_lists: ids }); return error ? null : (data as ListCounts); };
export const listsReach = async (ids: string[]): Promise<number | null> => { if (!ids.length) return 0; const { data, error } = await supabase.rpc("mk_lists_reach", { p_lists: ids }); return error ? null : Number(data ?? 0); };

const cEsc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const C_GREET: Record<string, string> = { es: "Hola {{first_name}},", en: "Hi {{first_name}},", pt: "Olá {{first_name}},", it: "Ciao {{first_name}},", de: "Hallo {{first_name}},", fr: "Bonjour {{first_name}}," };
const C_BYE: Record<string, string> = { es: "Un saludo,", en: "Best,", pt: "Cumprimentos,", it: "Un saluto,", de: "Viele Grüße,", fr: "Bien à vous," };
const C_UNSUB: Record<string, [string, string]> = { es: ["¿Prefieres no recibir más correos?", "Darte de baja"], en: ["Rather not hear from us?", "Unsubscribe"], pt: ["Prefere não receber mais e-mails?", "Cancelar subscrição"], it: ["Preferisci non ricevere altre e-mail?", "Annulla l'iscrizione"], de: ["Keine E-Mails mehr?", "Abmelden"], fr: ["Vous préférez ne plus recevoir d'e-mails ?", "Se désabonner"] };
/** the first letter in capitals (after ¿ ¡ " « ( and a list dash) */
export const capFirst = (x: string) => String(x ?? "").replace(/^(\s*(?:[-•]\s*)?[¿¡"«(]*)(\p{Ll})/u, (_m, a: string, c: string) => a + c.toUpperCase());
export const campUrl = (u: string) => { const t = String(u ?? "").trim(); return !t ? "" : /^(https?:|mailto:)/i.test(t) ? t : `https://${t}`; };
/** the e-mail around Maya's parts: greeting, paragraphs, one button, sign-off with the signature, unsubscribe line */
const C_PS: Record<string, string> = { es: "P. D.:", en: "P.S.", pt: "P.S.", it: "P.S.", de: "PS:", fr: "P.-S. :" };
export function campHtml(m: CampMail, lang: string, signature: string | { text?: string; html?: string }): string {
  const sg = typeof signature === "string" ? { text: signature } : signature;
  const p = (x: string, st = "margin:0 0 14px") => `<p style="${st}">${x}</p>`;
  const url = campUrl(m.cta_url);
  const sig = sg.html?.trim() ? "" : cEsc(sg.text ?? "").replace(/\n/g, "<br>");
  const [uq, ul] = C_UNSUB[lang] ?? C_UNSUB.en;
  // a paragraph whose lines start with "- " is a list
  const block = (x: string): string => {
    const lines = x.split("\n").map((l) => l.trim()).filter(Boolean);
    const items = lines.filter((l) => /^[-•]\s+/.test(l));
    if (items.length >= 2 && items.length === lines.length) return `<ul style="margin:0 0 16px;padding-left:20px">${items.map((l) => `<li style="margin:0 0 6px">${cEsc(l.replace(/^[-•]\s+/, ""))}</li>`).join("")}</ul>`;
    if (items.length >= 2) { const head = lines.filter((l) => !/^[-•]\s+/.test(l)); return p(cEsc(head.join(" "))) + block(items.join("\n")); }
    return p(cEsc(x).replace(/\n/g, "<br>"));
  };
  return `<div style="font-size:15px;line-height:1.6;color:#1b1f1b">${[
    p(C_GREET[lang] ?? C_GREET.en),
    ...m.paragraphs.filter((x) => x.trim()).map(block),
    m.cta_label && url ? `<p style="margin:6px 0 22px"><a href="${cEsc(url)}" style="display:inline-block;background:#0f3d2e;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px">${cEsc(m.cta_label)}</a></p>` : "",
    p(`${C_BYE[lang] ?? C_BYE.en}${sig ? `<br>${sig}` : ""}`, sg.html?.trim() ? "margin:0 0 10px" : undefined),
    sg.html?.trim() ? `<div style="margin:0 0 14px">${sg.html}</div>` : "",
    m.ps?.trim() ? p(`<b>${C_PS[lang] ?? C_PS.en}</b> ${cEsc(m.ps.trim())}`, "margin:16px 0 0;color:#3a4741") : "",
    p(`${cEsc(uq)} <a href="{{unsubscribe_url}}" style="color:#8a948f">${cEsc(ul)}</a>`, "margin:24px 0 0;font-size:12px;color:#8a948f"),
  ].join("")}</div>`;
}
/** a person's values in the e-mail (preview) — the server fills the same fields when sending */
export const campFill = (s: string, x: Partial<Sample>) => s.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k: string) => {
  const v: Record<string, string> = { first_name: x.first_name ?? "", last_name: x.last_name ?? "", full_name: [x.first_name, x.last_name].filter(Boolean).join(" "), email: x.email ?? "", company: x.company ?? "", position: x.job ?? "", city: x.city ?? "", unsubscribe_url: "#" };
  return cEsc(v[k] ?? "");
});

/* ---------- each person's phase in Maya's campaigns (SQL 214, 2026-12-15) ----------
   Two e-mails at most to whoever doesn't reply; whoever replies, Maya answers until the demo; any no stops it. */
export type PersonPhase = "new" | "sent_1" | "sent_2" | "no_reply" | "talking" | "handoff" | "demo" | "declined" | "unsubscribed" | "bounced";
export interface PersonStatus { contact_id: string | null; email: string; sent: number; first_at: string | null; last_at: string | null; replied_at: string | null; state: PersonPhase; conv_state: string | null; turns: number; series_id: string | null; series: string | null }
export const PHASE: Record<PersonPhase, { label: string; tone: "ok" | "warn" | "off" | "on" | "no" }> = {
  new: { label: "Not written to", tone: "off" },
  sent_1: { label: "E-mail 1 sent", tone: "on" },
  sent_2: { label: "Follow-up sent", tone: "on" },
  no_reply: { label: "No reply (2 e-mails)", tone: "off" },
  talking: { label: "Replied · Maya answers", tone: "ok" },
  handoff: { label: "Replied · needs you", tone: "warn" },
  demo: { label: "Demo booked", tone: "ok" },
  declined: { label: "Said no", tone: "no" },
  unsubscribed: { label: "Unsubscribed", tone: "no" },
  bounced: { label: "Bounced", tone: "no" },
};
export const peopleStatus = async (contacts: string[], emails: string[] = []): Promise<Map<string, PersonStatus>> => {
  const out = new Map<string, PersonStatus>();
  for (let i = 0; i < Math.max(contacts.length, emails.length); i += 400) {
    const { data, error } = await supabase.rpc("mk_people_status", { p_contacts: contacts.slice(i, i + 400), p_emails: emails.slice(i, i + 400) });
    if (error) break;
    for (const r of (data ?? []) as PersonStatus[]) { if (r.contact_id) out.set(r.contact_id, r); out.set(r.email, r); }
  }
  return out;
};
/** Maya's e-mail conversation with one person in one campaign */
export interface MailConv { id: string; state: string; turns: number; draft: string | null; draft_at: string | null; intent: string | null; note: string | null; error: string | null; last_in_at: string | null }
export interface MailMsg { id: string; dir: "in" | "out"; body: string; subject: string | null; at: string }
export const mailConv = async (series: string, email: string): Promise<{ conv: MailConv | null; msgs: MailMsg[] }> => {
  const { data: c } = await supabase.from("mk_mail_conv").select("id, state, turns, draft, draft_at, intent, note, error, last_in_at").eq("series_id", series).eq("email", email.trim().toLowerCase()).maybeSingle();
  if (!c) return { conv: null, msgs: [] };
  const { data: m } = await supabase.from("mk_mail_msgs").select("id, dir, body, subject, at").eq("conv_id", (c as MailConv).id).order("at");
  return { conv: c as MailConv, msgs: (m ?? []) as MailMsg[] };
};

/* ---------- the best moment to send a Maya campaign (SQL 215, 2026-12-15) ----------
   Each weekday × hour (Madrid, 7:00–19:00) is a Beta model of "this e-mail gets a reply": success = replies (1) and
   clicks (½) of every e-mail the company sent in the last year, plus opens as a weak signal (×0.15). The prior is what
   works in B2B (Tue–Thu mornings best, weekends worst) scaled to the company's own rate, worth 25 e-mails a slot — the
   company's data takes over as it grows. Each run draws from every slot of the next 4 days (Thompson sampling: the best
   on average wins most often, the uncertain ones still get tried) and goes at the earliest slot within 85% of the best,
   so strong days aren't skipped for a slightly better one later. */
export const ST_DAY = [0, 0.95, 1.1, 1.1, 1.05, 0.85, 0.35, 0.3];
const ST_HOUR: Record<number, number> = { 7: 0.6, 8: 1.05, 9: 1.2, 10: 1.15, 11: 1, 12: 0.85, 13: 0.7, 14: 0.8, 15: 0.95, 16: 0.95, 17: 0.8, 18: 0.6, 19: 0.45 };
const ST_HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
export interface StRow { dow: number; hour: number; n: number; pos: number | string; opens: number }
interface StSlot { dow: number; hour: number; a: number; b: number; mean: number; n: number }
export interface StModel { slots: StSlot[]; n: number; replies: number; conf: "low" | "medium" | "high" }
export function stModel(rows: StRow[]): StModel {
  const by = new Map(rows.map((r) => [`${r.dow}|${r.hour}`, r]));
  let N = 0, W = 0, R = 0;
  for (const r of rows) { const n = Number(r.n) || 0, pos = Number(r.pos) || 0, o = Number(r.opens) || 0; N += n; W += pos + 0.15 * o; R += pos; }
  const p0 = Math.min(0.5, Math.max(0.005, (W + 0.5) / (N + 10)));
  const slots: StSlot[] = [];
  for (let dow = 1; dow <= 7; dow++) for (const h of ST_HOURS) {
    const r = by.get(`${dow}|${h}`), n = Number(r?.n) || 0, w = (Number(r?.pos) || 0) + 0.15 * (Number(r?.opens) || 0);
    const m = Math.min(0.9, Math.max(0.001, p0 * ST_DAY[dow] * ST_HOUR[h]));
    const a = 25 * m + w, b = 25 * (1 - m) + Math.max(0, n - w);
    slots.push({ dow, hour: h, a, b, mean: a / (a + b), n });
  }
  return { slots, n: N, replies: Math.round(R), conf: N < 150 ? "low" : N < 800 ? "medium" : "high" };
}
function stGamma(k: number): number {
  if (k < 1) return stGamma(k + 1) * Math.pow(Math.random(), 1 / k);
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x = 0, v = 0;
    do { const u1 = Math.random() || 1e-12, u2 = Math.random(); x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); v = 1 + c * x; } while (v <= 0);
    v = v * v * v; const u = Math.random();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
const stBeta = (a: number, b: number) => { const x = stGamma(a), y = stGamma(b); return x / (x + y); };
const stOff = (ms: number) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
};
const stAt = (y: number, mo: number, d: number, h: number, mi: number) => { const wall = Date.UTC(y, mo, d, h, mi); let t = wall - stOff(wall); t = wall - stOff(t); return t; };
/** the next moment to send: drawn (the server) or the plain best guess (the app) */
export function stNext(model: StModel, fromMs: number, draw: boolean): { at: number; dow: number; hour: number } | null {
  const loc = new Date(fromMs + stOff(fromMs));
  const cand: { at: number; dow: number; hour: number; s: number }[] = [];
  for (let i = 0; i < 4; i++) {
    const day = new Date(Date.UTC(loc.getUTCFullYear(), loc.getUTCMonth(), loc.getUTCDate() + i));
    const dow = day.getUTCDay() || 7;
    for (const sl of model.slots.filter((x) => x.dow === dow)) {
      const at = stAt(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), sl.hour, 0);
      if (at <= fromMs + 10 * 60_000) continue;
      cand.push({ at, dow, hour: sl.hour, s: draw ? stBeta(sl.a, sl.b) : sl.mean });
    }
  }
  if (!cand.length) return null;
  const top = Math.max(...cand.map((c) => c.s));
  const pick = cand.sort((a, b) => a.at - b.at).find((c) => c.s >= 0.85 * top)!;
  return { at: pick.at + Math.round((draw ? 2 + Math.random() * 46 : 5) * 60_000), dow: pick.dow, hour: pick.hour };
}
/** the three best slots on average, for the campaign page */
export const stTop = (model: StModel, k = 3) => [...model.slots].sort((a, b) => b.mean - a.mean).slice(0, k).map((s) => ({ dow: s.dow, hour: s.hour, rate: Math.round(s.mean * 1000) / 10 }));
/** the company's e-mails by weekday × hour, as the model (null when SQL 215 isn't there yet) */
export const sendModel = async (): Promise<StModel | null> => {
  const { data, error } = await supabase.rpc("mk_send_times");
  return error ? null : stModel((data ?? []) as StRow[]);
};
export interface CampBest { next: string; dow: number; hour: number; top: { dow: number; hour: number; rate: number }[]; n: number; replies: number; conf: "low" | "medium" | "high"; at: string }
