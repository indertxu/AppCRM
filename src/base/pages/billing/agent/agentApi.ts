/* =====================================================================
   BASE 2026-12-01 · Billing › Agent — the billing agent's data (SQL 177).
   The checks are plain rules run by billing-flows (agent_run / agent_due, see
   supabase/functions/billing-flows/agent.ts): this file reads the setup and the
   reports, words the findings, and turns what the user asks for — a click on
   "Fix all", or an instruction the AI translated into operations — into concrete
   changes to the drafts (a plan the user approves first). Nothing here is AI.
   ===================================================================== */
import { supabase } from "../../../../components/api/supabase";
import { aiCall } from "../../../api/ai";
import { getLang } from "../../../../components/framework/i18n/i18n";
import { fmtDate, lineAmount, money, money0, round2, type Draft, type InvLine, type Invoice, type WorkEntry } from "../billingApi";

/* ---------- rules ---------- */
export type RuleKey = "data" | "dates" | "client" | "deviation" | "max_total" | "duplicate" | "unbilled" | "vat" | "vague" | "zero" | "routing" | "iban" | "contract" | "stale";
export type RuleCfg = { on: boolean; [k: string]: number | boolean };
export type AgentRules = Record<RuleKey, RuleCfg>;
export const RULE_DEFAULTS: AgentRules = {
  data: { on: true }, dates: { on: true, terms: true }, client: { on: true }, deviation: { on: true, pct: 25, history: 6, min: 3 },
  max_total: { on: false, amount: 10000 }, duplicate: { on: true, days: 45 }, unbilled: { on: true }, vat: { on: true },
  vague: { on: true, min: 12 }, zero: { on: true }, routing: { on: true }, iban: { on: true },
  contract: { on: true, tol: 2 }, stale: { on: true, days: 21 },
};
export type ParamDef = { key: string; label: string; unit?: string; min: number; max: number; step?: number; kind?: "num" | "bool" };
export const RULE_META: { k: RuleKey; t: string; d: string; icon: string; fixes: string | null; locked?: boolean; params?: ParamDef[] }[] = [
  { k: "data", t: "Missing data", d: "Number, lines, total, billing e-mail, client, mailbox and your company's tax ID and address. Without them it can't go.", icon: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z", fixes: "Uses the client's e-mail when the invoice has none", locked: true },
  { k: "contract", t: "Contract fees", d: "Fees checked against the client's signed recurring products: the price, a contract that ended, the same fee twice, a fee missing.", icon: "M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3", fixes: "Sets the contract's price",
    params: [{ key: "tol", label: "Price tolerance", unit: "%", min: 0, max: 50 }] },
  { k: "deviation", t: "Far from the client's usual", d: "The total is compared with the median of the client's last invoices. Automatic invoices from logged work get 3× the room; a client whose deviation you ignored twice gets twice the room.", icon: "M3 17l6-6 4 4 8-8M14 7h7v7", fixes: "Scales the prices so it deviates no more than the limit",
    params: [{ key: "pct", label: "Allowed deviation", unit: "%", min: 5, max: 200, step: 5 }, { key: "history", label: "Invoices compared", min: 2, max: 24 }, { key: "min", label: "Needs at least", unit: "invoices", min: 1, max: 12 }] },
  { k: "dates", t: "Dates", d: "Not dated in the future, not due before it's issued, and due when the client's terms say.", icon: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", fixes: "Dates it today / sets the client's terms",
    params: [{ key: "terms", label: "Check the client's payment terms", min: 0, max: 1, kind: "bool" }] },
  { k: "client", t: "Client data on the invoice", d: "The client's tax ID and address are printed on the invoice.", icon: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", fixes: "Copies them from the client's card" },
  { k: "unbilled", t: "Work not invoiced", d: "Hours and shipments logged up to the invoice's date that aren't on any invoice.", icon: "M12 8v4l3 3M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z", fixes: "Adds them to the invoice" },
  { k: "vat", t: "VAT unlike the client's", d: "The VAT rate isn't the one on the client's card.", icon: "M19 5 5 19M6.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM17.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z", fixes: "Sets the client's rate" },
  { k: "vague", t: "Unclear lines", d: "Lines like “Services” or “Misc” that don't say what's charged.", icon: "M4 6h16M4 12h10M4 18h7", fixes: "Adds the period billed",
    params: [{ key: "min", label: "Shorter than", unit: "characters", min: 3, max: 40 }] },
  { k: "duplicate", t: "Possible duplicates", d: "The same total for the same client a short time apart.", icon: "M8 8h12v12H8zM4 16V4h12", fixes: null,
    params: [{ key: "days", label: "Within", unit: "days", min: 7, max: 120 }] },
  { k: "max_total", t: "Large amounts", d: "Invoices over an amount always get a look.", icon: "M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6", fixes: null,
    params: [{ key: "amount", label: "Over", unit: "€", min: 100, max: 1000000, step: 100 }] },
  { k: "zero", t: "Lines at 0", d: "Lines with no quantity or no price.", icon: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM4.9 4.9l14.2 14.2", fixes: null },
  { k: "routing", t: "No workflow", d: "No active workflow covers the client: it goes from the agent's mailbox, with the default company and blueprint.", icon: "M5 3v6M5 15v6M5 9a3 3 0 0 0 3 3h8a3 3 0 0 1 3 3v6M19 3v6", fixes: null },
  { k: "stale", t: "Forgotten drafts", d: "Drafts left unsent for too long.", icon: "M12 8v4l3 3M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z", fixes: "Dates it today",
    params: [{ key: "days", label: "Older than", unit: "days", min: 3, max: 120 }] },
  { k: "iban", t: "No IBAN", d: "Your issuing company has no IBAN, so clients don't see where to pay.", icon: "M3 21h18M3 10h18M5 6l7-3 7 3M4 10v11M20 10v11M8 14v3M12 14v3M16 14v3", fixes: null },
];
export const ruleName = (k: string) => RULE_META.find((r) => r.k === k)?.t ?? k;
export const rulesOf = (raw: Partial<Record<RuleKey, Partial<RuleCfg>>> | null | undefined): AgentRules =>
  Object.fromEntries((Object.keys(RULE_DEFAULTS) as RuleKey[]).map((k) => [k, { ...RULE_DEFAULTS[k], ...(raw?.[k] ?? {}) }])) as AgentRules;

/* ---------- what a report holds (as billing-flows writes it) ---------- */
export type AgentFix =
  | { kind: "bill_to"; patch: Record<string, string> }
  | { kind: "issue_date"; value: string }
  | { kind: "due_days"; days: number }
  | { kind: "vat"; rate: number }
  | { kind: "scale"; target: number }
  | { kind: "add_work"; entry_ids: string[] }
  | { kind: "describe"; line: number; value: string }
  | { kind: "line_price"; line: number; value: number };
export type Finding = { rule: RuleKey; code: string; lv: "block" | "warn"; p?: Record<string, any>; fix?: AgentFix };
export type Item = {
  id: string; number: string; client: string; client_id: string | null; issue_date: string; due_date: string | null;
  net: number; total: number; vat: number; median: number | null; level: "ready" | "check" | "blocked"; findings: Finding[]; to: string; flow: string | null;
};
export type Summary = { drafts: number; ready: number; check: number; blocked: number; total: number; ready_total: number; fixable: number; by_rule: Record<string, number>; ignored: number };
export interface Run { id: string; trigger: "manual" | "schedule"; started_at: string; finished_at: string | null; summary: Summary; items: Item[]; emailed_to: string[]; email_error: string | null }

/** dom (monthly): the day it repeats on — 1-28, 0 the last day, -N N days before the month ends (see dayIn). */
export interface Schedule { mode: "manual" | "once" | "weekly" | "monthly"; at?: string; at_utc?: string; tz?: string; app?: string; dom?: number }
export interface Agent {
  tenant_id?: string; enabled: boolean; entity_id: string | null; blueprint_id: string | null; sender_account: string | null; report_to: string[];
  rules: Partial<Record<RuleKey, Partial<RuleCfg>>>; schedule: Schedule; next_run_at: string | null; ignored: { invoice_id: string; rule: string }[]; last_run_at: string | null;
  /** SQL 178: billing day, the summary e-mails, and when the cron next has something to do for them */
  billing?: Billing; reports?: Digest[]; due_at?: string | null;
}
export const AGENT_EMPTY: Agent = { enabled: false, entity_id: null, blueprint_id: null, sender_account: null, report_to: [], rules: {}, schedule: { mode: "manual" }, next_run_at: null, ignored: [], last_run_at: null };

/* ---------- BASE 2026-12-02 · billing day and summary e-mails (SQL 178) — plain figures, no AI ---------- */
export type Every = "daily" | "weekly" | "biweekly" | "monthly";
/** A summary e-mail. weekday: 0 = Monday (weekly / every two weeks); day: 1-28, 0 = the last day (monthly). */
export interface Digest { id: string; on: boolean; every: Every; at: string; weekday: number; day: number; next_at?: string | null }
/** Billing day: the drafts with nothing to review go out — never ("off"), once you approve that date, or by themselves. */
export interface Billing {
  on: boolean; day: number; at: string; send: "off" | "approve" | "auto";
  /** the billing date you approved; the last one that ran; one that waited for you; one half sent (server) */
  approved?: string | null; last?: string | null; waiting?: string | null; cont?: unknown; next_at?: string | null;
}
export const BILLING_DEFAULT: Billing = { on: false, day: 1, at: "09:00", send: "approve" };
export const DIGEST_TPL: { every: Every; t: string; d: string; at: string }[] = [
  { every: "daily", t: "Daily summary", d: "Every morning: what went out yesterday, the month so far, the drafts and what already looks off.", at: "08:00" },
  { every: "weekly", t: "Weekly summary", d: "Once a week: the last 7 days invoiced, the month so far, billing day and what's overdue.", at: "08:00" },
  { every: "biweekly", t: "Every two weeks", d: "The last 14 days, the month so far and the drafts waiting.", at: "08:00" },
  { every: "monthly", t: "Monthly summary", d: "Once a month: the last 30 days, what's waiting and what's overdue.", at: "08:00" },
];
export const digestName = (e: Every) => DIGEST_TPL.find((x) => x.every === e)?.t ?? "Summary";
const WD_L = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const ordinal = (d: number) => (!d ? "last day" : `${d}${[, "st", "nd", "rd"][d % 10 > 3 || [11, 12, 13].includes(d) ? 0 : d % 10] ?? "th"}`);
/** The day of the month a day setting falls on: 1-28 that day, 0 the last, -N N days before the last. */
export const dayIn = (y: number, m0: number, day: number) => { const last = new Date(y, m0 + 1, 0).getDate(); return day > 0 ? Math.min(day, last) : Math.max(1, last + day); };
/** A day setting in words, to go after "on": "the 1st" · "the last day" · "3 days before the month ends". */
export const dayWords = (d: number) => (d > 0 ? `the ${ordinal(d)}` : d === 0 ? "the last day" : `${-d} day${d === -1 ? "" : "s"} before the month ends`);
/** "On the 1st at 09:00" · "3 days before the month ends, at 09:00" */
export const whenWords = (d: number, at: string) => (d >= 0 ? `On ${dayWords(d)} at ${at}` : `${dayWords(d)[0].toUpperCase()}${dayWords(d).slice(1)}, at ${at}`);
export function everyText(r: Pick<Digest, "every" | "at" | "weekday" | "day">): string {
  if (r.every === "daily") return `Every day at ${r.at}`;
  if (r.every === "weekly") return `Every ${WD_L[r.weekday] ?? "Monday"} at ${r.at}`;
  if (r.every === "biweekly") return `Every other ${WD_L[r.weekday] ?? "Monday"} at ${r.at}`;
  return r.day < 0 ? `Every month, ${-r.day} day${r.day === -1 ? "" : "s"} before it ends, at ${r.at}` : `Every month on ${dayWords(r.day)} at ${r.at}`;
}
/** The next moment (local time) a repeating time comes, after `from`. */
export function firstAt(every: Every, at: string, weekday: number, day: number, from = new Date()): string {
  const [h, m] = (at || "09:00").split(":").map(Number);
  const t = new Date(from); t.setSeconds(0, 0); t.setHours(h || 0, m || 0);
  const onDay = (x: Date) => { x.setDate(dayIn(x.getFullYear(), x.getMonth(), day)); };
  if (every === "daily") { if (t <= from) t.setDate(t.getDate() + 1); }
  else if (every === "weekly" || every === "biweekly") { t.setDate(t.getDate() + ((weekday - ((t.getDay() + 6) % 7) + 7) % 7)); if (t <= from) t.setDate(t.getDate() + 7); }
  else { onDay(t); if (t <= from) { t.setDate(1); t.setMonth(t.getMonth() + 1); onDay(t); } }
  return t.toISOString();
}
/** Billing day and the summaries with their next moment, and the agent's due_at (what the cron looks at). */
export function withPlan(b: Billing, reports: Digest[]): { billing: Billing; reports: Digest[]; due_at: string | null } {
  const billing: Billing = { ...b, next_at: b.on ? firstAt("monthly", b.at, 0, b.day) : null };
  const rs = reports.map((r) => ({ ...r, next_at: r.on ? firstAt(r.every, r.at, r.weekday, r.day) : null }));
  const xs = [billing.next_at, ...rs.map((r) => r.next_at)].filter(Boolean).map((x) => Date.parse(x as string));
  return { billing, reports: rs, due_at: xs.length ? new Date(Math.min(...xs)).toISOString() : null };
}
/** The local date (YYYY-MM-DD) of a moment. */
export const dayOf = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** The e-mail a report would send now, with the company's real figures (nothing is sent). */
export async function previewReport(kind: "review" | "billing" | "digest", every: Every | null, agent: Partial<Agent>): Promise<{ subject: string; html: string } | { error: string }> {
  const { data, error } = await supabase.functions.invoke("billing-flows", { body: { action: "agent_preview", kind, every, agent } });
  if (!error && (data as any)?.html) return data as { subject: string; html: string };
  try { const b = await (error as any)?.context?.json?.(); if (b?.error) return { error: String(b.error) }; } catch { /* not JSON */ }
  const m = String((error as any)?.message ?? error ?? "");
  return { error: /Unknown action|Failed to send|fetch|404|not found/i.test(m) || !m ? "The preview needs billing-flows deployed again." : m };
}

export async function loadAgent(): Promise<Agent | null> {
  const { data, error } = await supabase.from("base_billing_agent").select("*").maybeSingle();
  if (error) throw new Error(/does not exist|relation/i.test(error.message) ? "The billing agent needs src/base/sql/177_base_billing_agent.sql in Supabase." : error.message);
  return (data as Agent) ?? null;
}
export async function saveAgent(a: Partial<Agent>, exists: boolean): Promise<Agent> {
  const body = { ...a, updated_at: new Date().toISOString() } as any;
  delete body.tenant_id;
  const r = exists
    ? await supabase.from("base_billing_agent").update(body).not("tenant_id", "is", null).select("*").single()
    : await supabase.from("base_billing_agent").insert(body).select("*").single();
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? null) as Agent;
}
export async function loadRuns(): Promise<Run[]> {
  const { data } = await supabase.from("base_billing_agent_runs").select("*").order("started_at", { ascending: false }).limit(15);
  return (data ?? []) as Run[];
}
export async function runAgent(email: boolean): Promise<Run | { error: string }> {
  const { data, error } = await supabase.functions.invoke("billing-flows", { body: { action: "agent_run", email } });
  if (!error) return (data as any)?.run ?? { error: "The agent gave no report." };
  try { const b = await (error as any).context?.json?.(); if (b?.error) return { error: String(b.error) }; } catch { /* not JSON */ }
  const m = String((error as any)?.message ?? error);
  return { error: /Failed to send|fetch|404|not found/i.test(m) ? "The billing service isn't reachable yet (deploy billing-flows)." : m };
}

/** When a schedule next runs, from now (null: only on request, or a one-off that has passed). Local time → UTC by the browser. */
export function withNext(s: Schedule): { schedule: Schedule; next_run_at: string | null } {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const app = window.location.origin;
  if (s.mode === "manual" || !s.at) return { schedule: { mode: s.mode, at: s.at, tz, app }, next_run_at: null };
  const at = new Date(s.at); // "YYYY-MM-DDTHH:mm" is read as local time
  if (isNaN(+at)) return { schedule: { ...s, tz, app }, next_run_at: null };
  const now = new Date();
  const t = new Date(at);
  if (s.mode !== "once") {
    while (t <= now) {
      if (s.mode === "weekly") t.setDate(t.getDate() + 7);
      else { const d = typeof s.dom === "number" ? s.dom : at.getDate(); t.setDate(1); t.setMonth(t.getMonth() + 1); t.setDate(dayIn(t.getFullYear(), t.getMonth(), d)); }
    }
  }
  return { schedule: { ...s, at_utc: at.toISOString(), tz, app }, next_run_at: t > now ? t.toISOString() : null };
}
const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export function scheduleText(s: Schedule, next: string | null): string {
  if (s.mode === "manual" || !s.at) return "Only when you ask";
  const at = new Date(s.at);
  const hm = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  const when = next ? `next ${fmtDate(next.slice(0, 10))}` : "";
  if (s.mode === "once") return next ? `Once, ${fmtDate(s.at.slice(0, 10))} at ${hm}` : "Ran once — pick a new date";
  if (s.mode === "weekly") return `Every ${WD[at.getDay()]} at ${hm}${when ? ` · ${when}` : ""}`;
  const dom = typeof s.dom === "number" ? s.dom : at.getDate();
  return `${dom < 0 ? `Every month, ${-dom} day${dom === -1 ? "" : "s"} before it ends, at ${hm}` : `Every month on ${dayWords(dom)} at ${hm}`}${when ? ` · ${when}` : ""}`;
}

/* ---------- a finding in words ---------- */
const what = (w: string) => (w === "both" ? "tax ID or address" : w === "tax" ? "tax ID" : "address");
export function findingText(f: Finding): string {
  const p = f.p ?? {};
  switch (f.code) {
    case "no_number": return "No invoice number";
    case "dup_number": return `Number ${p.number} is used twice`;
    case "no_lines": return "No lines";
    case "zero_total": return "The total is 0";
    case "zero_lines": return `${p.n} line${p.n === 1 ? "" : "s"} at 0`;
    case "future": return `Dated in the future (${fmtDate(p.date)})`;
    case "due_before": return "Due before it's issued";
    case "due_terms": return `Due in ${p.days} days; the client's terms are ${p.terms}`;
    case "no_email": return "No billing e-mail";
    case "bad_email": return `Billing e-mail looks wrong (${p.email})`;
    case "no_client": return "No client name";
    case "client_missing": return `The client has no ${what(p.what)}`;
    case "copy_client": return p.what === "both" ? "The client's tax ID and address aren't on it" : p.what === "tax" ? "The client's tax ID isn't on it" : "The client's address isn't on it";
    case "no_flow": return "No active workflow covers this client";
    case "no_box": return "No mailbox to send it from";
    case "ent_missing": return `${p.name || "Your company"} has no ${what(p.what)}`;
    case "no_iban": return `${p.name || "Your company"} has no IBAN`;
    case "vat": return `VAT at ${p.rate}%; the client's is ${p.client}%`;
    case "vague": return `Line ${p.line} (“${p.text}”) doesn't say what's charged`;
    case "over_usual": return `${p.dev}% above the client's usual (${money0(p.median)})`;
    case "under_usual": return `${Math.abs(p.dev)}% below the client's usual (${money0(p.median)})`;
    case "duplicate": return `Same total as ${p.number || "another draft"} (${fmtDate(p.date)})`;
    case "unbilled": return `${p.h ? `${p.h} h` : ""}${p.h && p.sh ? " and " : ""}${p.sh ? `${p.sh} shipment${p.sh === 1 ? "" : "s"}` : ""} logged by then, not invoiced`;
    case "over_max": return `Over ${money0(p.amount)}`;
    case "stale": return `A draft for ${p.days} days`;
    case "contract_ended": return p.ended ? `Line ${p.line}: the ${p.product} contract ended on ${fmtDate(p.ended)}` : `Line ${p.line}: the ${p.product} contract has ended`;
    case "contract_price": return p.unit === "month" ? `Line ${p.line}: ${p.product} at ${money(p.got)}; the contract says ${money(p.exp)} a month` : `Line ${p.line}: ${p.product} at ${money(p.got)}; the contract says ${money(p.exp)} a year`;
    case "contract_twice": return `Line ${p.line}: ${p.product} is on ${p.number} already (${fmtDate(p.date)})`;
    case "contract_missing": return `The ${p.product} fee (${money(p.fee)}) is missing`;
  }
  return f.code;
}
/** A finding's key figure, to show big on the right of its draft ("−82%" · "usual 1.248 €"); null: it has none. */
export function findingKey(f: Finding): { v: string; s: string; dir?: "up" | "down" } | null {
  const p = f.p ?? {};
  switch (f.code) {
    case "over_usual": return { v: `+${p.dev}%`, s: `usual ${money0(p.median)}`, dir: "up" };
    case "under_usual": return { v: `−${Math.abs(p.dev)}%`, s: `usual ${money0(p.median)}`, dir: "down" };
    case "due_terms": return { v: `${p.days} days`, s: `client's terms ${p.terms} days` };
    case "vat": return { v: `${p.rate}%`, s: `client's VAT ${p.client}%` };
    case "future": return { v: fmtDate(p.date), s: "in the future" };
    case "zero_lines": return { v: `${p.n} at 0`, s: p.n === 1 ? "line" : "lines" };
    case "unbilled": return { v: [p.h ? `${p.h} h` : "", p.sh ? `${p.sh} shipment${p.sh === 1 ? "" : "s"}` : ""].filter(Boolean).join(" + "), s: "not invoiced" };
    case "duplicate": return p.number ? { v: String(p.number), s: "same total" } : null;
    case "over_max": return { v: `> ${money0(p.amount)}`, s: "your limit" };
    case "stale": return { v: `${p.days} days`, s: "as a draft" };
    case "contract_price": return { v: money(p.exp), s: p.unit === "month" ? "contract, a month" : "contract, a year", dir: p.got > p.exp ? "up" : "down" };
    case "contract_missing": return { v: money(p.fee), s: "fee missing" };
    case "contract_twice": return p.number ? { v: String(p.number), s: "billed there" } : null;
  }
  return null;
}
export function fixText(x: AgentFix, it?: Item): string {
  switch (x.kind) {
    case "bill_to": return x.patch.email ? "Use the client's e-mail" : "Copy it from the client";
    case "issue_date": return `Date it ${fmtDate(x.value)}`;
    case "due_days": return `Due in ${x.days} days`;
    case "vat": return `Set VAT to ${x.rate}%`;
    case "scale": return it ? `Bring it to ${money(x.target)}` : "Scale the prices";
    case "add_work": return "Add them to the invoice";
    case "describe": return `Rename to “${x.value}”`;
    case "line_price": return `Set the price to ${money(x.value)}`;
  }
}

/* ---------- what the user asks for → a plan → changes ---------- */
export type Scope = { clients?: string[]; numbers?: string[]; levels?: Item["level"][]; min_total?: number; max_total?: number; rules?: string[] };
export type Op = { op: "fix" | "cap" | "ignore" | "set_vat" | "set_due_days" | "set_issue_date" | "rule" | "send"; rules?: string[]; pct?: number; rate?: number; days?: number; date?: string; rule?: string; on?: boolean; params?: Record<string, number | boolean>; scope?: Scope };
/** One line of a plan: what it does, to which drafts, and the changes. */
export type Step = { title: string; detail: string; ids: string[]; fixes: Map<string, AgentFix[]>; ignore: { invoice_id: string; rule: string }[]; rules: Partial<Record<RuleKey, Partial<RuleCfg>>> | null; send: boolean; delta: number };
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
export function inScope(it: Item, s?: Scope) {
  if (!s) return true;
  if (s.clients?.length && !s.clients.some((c) => { const a = norm(c), b = norm(it.client); return !!a && (b.includes(a) || a.includes(b)); })) return false;
  if (s.numbers?.length && !s.numbers.includes(it.number)) return false;
  if (s.levels?.length && !s.levels.includes(it.level)) return false;
  if (s.min_total !== undefined && it.total < s.min_total) return false;
  if (s.max_total !== undefined && it.total > s.max_total) return false;
  if (s.rules?.length && !it.findings.some((f) => s.rules!.includes(f.rule))) return false;
  return true;
}
const plural = (n: number, w = "draft") => `${n} ${w}${n === 1 ? "" : "s"}`;
export function planOf(ops: Op[], items: Item[]): Step[] {
  const steps: Step[] = [];
  const blank = (): Step => ({ title: "", detail: "", ids: [], fixes: new Map(), ignore: [], rules: null, send: false, delta: 0 });
  for (const o of ops) {
    const its = items.filter((i) => inScope(i, o.scope));
    const st = blank();
    const put = (it: Item, f: AgentFix) => { st.fixes.set(it.id, [...(st.fixes.get(it.id) ?? []), f]); if (!st.ids.includes(it.id)) st.ids.push(it.id); };
    if (o.op === "fix") {
      its.forEach((it) => it.findings.forEach((f) => { if (f.fix && (!o.rules?.length || o.rules.includes(f.rule))) { put(it, f.fix); if (f.fix.kind === "scale") st.delta += f.fix.target - it.total; } }));
      const rs = o.rules?.length ? o.rules.map(ruleName).join(", ") : "everything the agent can fix";
      st.title = `Fix: ${rs}`; st.detail = `${plural(st.ids.length)} changed`;
    } else if (o.op === "cap") {
      const pct = Math.max(1, Number(o.pct) || 25) / 100;
      its.forEach((it) => {
        if (!it.median || !(it.total > 0)) return;
        const dev = it.total / it.median - 1;
        if (Math.abs(dev) <= pct) return;
        const target = round2(it.median * (1 + Math.sign(dev) * pct));
        put(it, { kind: "scale", target }); st.delta += target - it.total;
      });
      st.title = `Bring every draft within ${Math.round(pct * 100)}% of its client's usual`;
      st.detail = `${plural(st.ids.length)} scaled · ${st.delta >= 0 ? "+" : "−"}${money0(Math.abs(st.delta))} in total`;
    } else if (o.op === "ignore") {
      its.forEach((it) => it.findings.forEach((f) => { if (!o.rules?.length || o.rules.includes(f.rule)) { st.ignore.push({ invoice_id: it.id, rule: f.rule }); if (!st.ids.includes(it.id)) st.ids.push(it.id); } }));
      st.title = `Ignore: ${o.rules?.length ? o.rules.map(ruleName).join(", ") : "everything found"}`; st.detail = `on ${plural(st.ids.length)}, from now on`;
    } else if (o.op === "set_vat" && o.rate !== undefined) {
      its.filter((it) => it.vat !== o.rate).forEach((it) => put(it, { kind: "vat", rate: o.rate! }));
      st.title = `Set VAT to ${o.rate}%`; st.detail = `${plural(st.ids.length)} changed`;
    } else if (o.op === "set_due_days" && o.days !== undefined) {
      its.forEach((it) => put(it, { kind: "due_days", days: o.days! }));
      st.title = `Due ${o.days} days after they're issued`; st.detail = `${plural(st.ids.length)} changed`;
    } else if (o.op === "set_issue_date" && o.date) {
      its.filter((it) => it.issue_date !== o.date).forEach((it) => put(it, { kind: "issue_date", value: o.date! }));
      st.title = `Date them ${fmtDate(o.date)}`; st.detail = `${plural(st.ids.length)} changed`;
    } else if (o.op === "rule" && o.rule && o.rule in RULE_DEFAULTS) {
      st.rules = { [o.rule as RuleKey]: { ...(o.on !== undefined ? { on: o.on } : {}), ...(o.params ?? {}) } };
      const ps = Object.entries(o.params ?? {}).map(([k, v]) => `${k} ${v}`).join(", ");
      st.title = `${o.on === false ? "Stop checking" : "Check"}: ${ruleName(o.rule)}${ps ? ` (${ps})` : ""}`; st.detail = "From the next report on";
    } else if (o.op === "send") {
      its.filter((it) => it.level === "ready").forEach((it) => st.ids.push(it.id));
      st.send = true; st.title = "Open the send panel"; st.detail = `${plural(st.ids.length)} ready`;
    } else continue;
    steps.push(st);
  }
  return steps;
}

/** One draft changed by a list of fixes: data first, then the lines; scaling last so the total lands where it should. */
export function applyFixes(d: Draft, fixes: AgentFix[], work: (ids: string[], d: Draft) => InvLine[]): Draft {
  const n: Draft = { ...d, lines: d.lines.map((l) => ({ ...l })), bill_to: { ...d.bill_to }, entry_ids: [...d.entry_ids] };
  const order: AgentFix["kind"][] = ["bill_to", "issue_date", "due_days", "vat", "describe", "line_price", "add_work", "scale"];
  [...fixes].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)).forEach((f) => {
    if (f.kind === "bill_to") n.bill_to = { ...n.bill_to, ...f.patch };
    else if (f.kind === "issue_date") n.issue_date = f.value;
    else if (f.kind === "due_days") n.payment_days = Math.max(0, f.days);
    else if (f.kind === "vat") n.tax_rate = f.rate;
    else if (f.kind === "describe") { if (n.lines[f.line]) n.lines[f.line].description = f.value; }
    else if (f.kind === "line_price") { if (n.lines[f.line]) n.lines[f.line].unit_price = f.value; }
    else if (f.kind === "add_work") {
      const fresh = f.entry_ids.filter((id) => !n.entry_ids.includes(id));
      if (fresh.length) { n.lines = [...n.lines, ...work(fresh, n)]; n.entry_ids = [...n.entry_ids, ...fresh]; }
    } else if (f.kind === "scale") {
      const net = n.lines.reduce((a, l) => a + lineAmount(l), 0);
      const total = net * (1 + (Number(n.tax_rate) || 0) / 100);
      if (total > 0) { const k = f.target / total; n.lines = n.lines.map((l) => ({ ...l, unit_price: round2((Number(l.unit_price) || 0) * k) })); }
    }
  });
  return n;
}

/** The AI's part: an instruction in the user's words → operations (billing-flows never sees it; the app plans and asks). */
export async function askAgent(text: string, run: Run | null, rules: AgentRules, items?: Item[]): Promise<{ reply: string; ops: Op[] } | { error: string }> {
  const its = items ?? run?.items ?? [];
  const r = await aiCall<{ reply: string; ops: Op[] }>("agent_command", {
    text, lang: getLang(), by_rule: run?.summary.by_rule ?? {}, rules,
    clients: [...new Set(its.map((i) => i.client))],
    // the report on screen, compact, so questions about it can be answered (BASE 2026-12-02)
    items: its.slice(0, 120).map((i) => ({ c: i.client, n: i.number, t: Math.round(i.total), u: i.median ? Math.round(i.median) : null, l: i.level, f: i.findings.map((f) => f.code) })),
  });
  return "error" in r ? { error: r.error } : { reply: r.reply ?? "", ops: Array.isArray(r.ops) ? r.ops : [] };
}

/* ---------- BASE 2026-12-20 · Collections: what's overdue, how each client usually pays, the reminders sent ---------- */
export type Overdue = {
  inv: Invoice; late: number; amount: number;
  /** reminders sent so far (the workflows' and the agent's), the last one's day */
  reminders: number; lastReminder: string | null;
  /** the client's habit: days late on average over its paid invoices (null: not enough history) */
  habit: number | null;
};
export type Collections = { items: Overdue[]; total: number; buckets: { k: string; n: number; amount: number }[]; avgLate: number; dueSoon: { n: number; amount: number } };
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
export async function loadCollections(invoices: Invoice[], today: string): Promise<Collections> {
  const over = invoices.filter((i) => i.status === "sent" && !i.paid_date && i.due_date && i.due_date < today);
  const sends = new Map<string, string[]>();
  const ids = over.map((i) => i.id);
  for (let k = 0; k < ids.length; k += 200) {
    const { data } = await supabase.from("base_billing_flow_sends").select("invoice_id, step, created_at").eq("status", "sent")
      .in("invoice_id", ids.slice(k, k + 200)).or("step.like.overdue%,step.like.before_due%");
    ((data ?? []) as any[]).forEach((r) => { const a = sends.get(r.invoice_id) ?? []; a.push(String(r.created_at).slice(0, 10)); sends.set(r.invoice_id, a); });
  }
  // how late each client pays (its paid invoices with a due date)
  const lateBy = new Map<string, number[]>();
  invoices.filter((i) => i.paid_date && i.due_date && i.client_id).forEach((i) => { const a = lateBy.get(i.client_id!) ?? []; a.push(dayDiff(i.due_date!, i.paid_date!)); lateBy.set(i.client_id!, a); });
  const items: Overdue[] = over.map((inv) => {
    const s = (sends.get(inv.id) ?? []).sort();
    const h = inv.client_id ? lateBy.get(inv.client_id) ?? [] : [];
    return { inv, late: dayDiff(inv.due_date!, today), amount: Number(inv.amount) || 0, reminders: s.length, lastReminder: s[s.length - 1] ?? null,
      habit: h.length >= 2 ? Math.round(h.reduce((a, b) => a + b, 0) / h.length) : null };
  }).sort((a, b) => b.late * b.amount - a.late * a.amount);
  const B: [string, number, number][] = [["1–30 days", 1, 30], ["31–60 days", 31, 60], ["61–90 days", 61, 90], ["Over 90 days", 91, 1e9]];
  const soon = invoices.filter((i) => i.status === "sent" && !i.paid_date && i.due_date && i.due_date >= today && dayDiff(today, i.due_date) <= 14);
  return {
    items, total: round2(items.reduce((a, x) => a + x.amount, 0)),
    buckets: B.map(([k, lo, hi]) => { const xs = items.filter((x) => x.late >= lo && x.late <= hi); return { k, n: xs.length, amount: round2(xs.reduce((a, x) => a + x.amount, 0)) }; }),
    avgLate: items.length ? Math.round(items.reduce((a, x) => a + x.late, 0) / items.length) : 0,
    dueSoon: { n: soon.length, amount: round2(soon.reduce((a, i) => a + (Number(i.amount) || 0), 0)) },
  };
}
/** Payment reminders for these overdue invoices, now (billing-flows agent_remind; 25 at a time). */
export async function remindInvoices(ids: string[]): Promise<{ id: string; ok: boolean; error: string | null; to?: string }[] | { error: string }> {
  const out: { id: string; ok: boolean; error: string | null; to?: string }[] = [];
  for (let k = 0; k < ids.length; k += 25) {
    const { data, error } = await supabase.functions.invoke("billing-flows", { body: { action: "agent_remind", ids: ids.slice(k, k + 25) } });
    if (error) {
      try { const b = await (error as any).context?.json?.(); if (b?.error) return { error: /Unknown action/.test(b.error) ? "Deploy billing-flows to send reminders." : String(b.error) }; } catch { /* not JSON */ }
      return { error: String((error as any)?.message ?? error) };
    }
    out.push(...(((data as any)?.results ?? []) as any[]));
  }
  return out;
}

export type { Invoice, WorkEntry };
