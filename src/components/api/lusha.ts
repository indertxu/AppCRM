/* =====================================================================
   Lusha — contact and company enrichment (edge function "lusha", SQL 170).
   One API key per company, connected in Settings › Integrations › Lusha; it stays on the server.
   ===================================================================== */
import { supabase } from "./supabase";

export type LushaCredits = { total: number; used: number; remaining: number };
export type LushaStatus = { connected: boolean; mine?: boolean; account?: { id: string; connected_at: string; status: string }; credits?: LushaCredits | null; error?: string | null };
export type LushaContact = {
  id: string | null; firstName: string | null; lastName: string | null; fullName: string | null;
  jobTitle: string | null; seniority: string | null; departments: string[];
  emails: { email: string; type: string; confidence: string | null }[];
  phones: { number: string; type: string; doNotCall: boolean }[];
  linkedin: string | null; city: string | null; state: string | null; country: string | null; countryIso2: string | null;
  company: { name: string | null; domain: string | null; industry: string | null } | null;
  partial: boolean; updated: string | null;
};
export type LushaCompany = {
  id: string | null; name: string | null; domain: string | null; description: string | null;
  industry: string | null; subIndustry: string | null; employees: string | null;
  revenue: { min: number | null; max: number | null } | null; founded: number | null;
  city: string | null; state: string | null; country: string | null; countryIso2: string | null; postalCode: string | null;
  linkedin: string | null; logo: string | null;
};

/** Lusha's own logo, as lusha.com serves it (Google's favicon service first, DuckDuckGo's if that fails). */
export const LUSHA_LOGOS = ["https://www.google.com/s2/favicons?domain=lusha.com&sz=128", "https://icons.duckduckgo.com/ip3/lusha.com.ico"];

async function call(action: string, payload: object = {}): Promise<any> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { error: "Your session ended — reload the page and sign in again." };
  let res: Response;
  try {
    res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/lusha`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json", apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string },
      body: JSON.stringify({ action, ...payload }),
    });
  } catch { return { error: "The Lusha service isn't reachable.", missing: true }; }
  if (res.status === 404) return { error: "The Lusha service isn't installed yet.", missing: true };
  const text = await res.text();
  try { return text ? JSON.parse(text) : {}; } catch { return { error: text.slice(0, 200) }; }
}

/** Is Lusha connected for this company? (cached for the session; `fresh` re-asks) */
let statusRead: Promise<LushaStatus> | null = null;
export function lushaStatus(fresh = false, withCredits = false): Promise<LushaStatus> {
  if (withCredits) return call("status", { credits: true }).then((r) => (r?.error && r.connected == null ? { connected: false, error: r.error } : r));
  if (!statusRead || fresh) statusRead = call("status").then((r) => (r?.error && r.connected == null ? { connected: false } : r)).catch(() => ({ connected: false }));
  return statusRead;
}
export async function lushaConnect(apiKey: string): Promise<{ credits?: LushaCredits | null; error?: string }> {
  const r = await call("connect", { apiKey });
  statusRead = null;
  return r?.error ? { error: r.error } : { credits: r.credits ?? null };
}
export async function lushaDisconnect(): Promise<{ error?: string }> {
  const r = await call("disconnect");
  statusRead = null;
  return r?.error ? { error: r.error } : {};
}
export async function lushaContact(q: { email?: string | null; linkedinUrl?: string | null; firstName?: string | null; lastName?: string | null; companyName?: string | null; companyDomain?: string | null }): Promise<{ contact?: LushaContact | null; reason?: string | null; error?: string }> {
  const r = await call("contact", q);
  return r?.error ? { error: r.error } : { contact: r.contact ?? null, reason: r.reason ?? null };
}
export async function lushaCompany(q: { domain?: string | null; name?: string | null }): Promise<{ company?: LushaCompany | null; reason?: string | null; error?: string }> {
  const r = await call("company", q);
  return r?.error ? { error: r.error } : { company: r.company ?? null, reason: r.reason ?? null };
}

/* ---------- prospecting: find new people / companies in Lusha (search is a preview; e-mails and phones are revealed on import) ---------- */
export type LushaKind = "contacts" | "companies";
export type LushaPeek = {
  id: string; firstName: string | null; lastName: string | null; fullName: string | null;
  jobTitle: string | null; seniority: string | null; departments: string[];
  company: { id: string | null; name: string | null; domain: string | null; industry: string | null } | null;
  city: string | null; state: string | null; country: string | null; countryIso2: string | null; linkedin: string | null;
  has: string[]; canReveal: any; error: string | null;
};
export type LushaCoPeek = {
  id: string; name: string | null; domain: string | null; industry: string | null; subIndustry: string | null; employees: string | null;
  city: string | null; state: string | null; country: string | null; countryIso2: string | null; linkedin: string | null; logo: string | null; description: string | null; error: string | null;
};
export type LushaFilterVal = { id: string; name: string; raw: any };

/** A filter's values (seniority, departments, countries…; locations need a query). */
export async function lushaFilters(kind: LushaKind, type: string, query?: string): Promise<{ values: LushaFilterVal[]; error?: string }> {
  const r = await call("filters", { kind, type, query });
  if (r?.error) return { values: [], error: r.error };
  const vals: LushaFilterVal[] = (Array.isArray(r?.values) ? r.values : []).map((v: any) => {
    if (typeof v === "string" || typeof v === "number") return { id: String(v), name: String(v), raw: v };
    const name = v?.name ?? v?.label ?? v?.value ?? v?.displayName ?? [v?.city, v?.state, v?.country].filter(Boolean).join(", ");
    return { id: String(v?.id ?? v?.value ?? v?.key ?? name), name: String(name ?? ""), raw: v };
  }).filter((v: LushaFilterVal) => v.name);
  return { values: vals };
}
export async function lushaProspect(kind: LushaKind, filters: object, page = 0, size = 25): Promise<{ results: (LushaPeek | LushaCoPeek)[]; total: number | null; totalDescription?: string | null; error?: string }> {
  const r = await call("prospect", { kind, filters, page, size });
  if (r?.error) return { results: [], total: null, error: r.error };
  return { results: r.results ?? [], total: typeof r.total === "number" ? r.total : null, totalDescription: r.totalDescription ?? null };
}
/** The full records of up to 100 search results: e-mails / phones for people (credits), the details for companies. */
export async function lushaReveal(kind: LushaKind, ids: string[], reveal?: ("emails" | "phones")[]): Promise<{ results: ((LushaContact | LushaCompany) & { id: string })[]; error?: string }> {
  const r = await call("reveal", { kind, ids, reveal });
  if (r?.error) return { results: [], error: r.error };
  return { results: r.results ?? [] };
}

/* ---------- AutoSync (SQL 181): workflows that keep contacts up to date from Lusha; changes wait to be applied ---------- */
export type LushaSyncScope = "all" | "open_deals" | "clients" | "list";
export type LushaSyncRule = {
  id: string; name: string; active: boolean; scope: LushaSyncScope; list_id: string | null;
  fields: string[]; reveal: string[]; stale_days: number; max_per_run: number; cadence: "weekly" | "monthly" | "manual";
  last_run_at: string | null; next_run_at: string | null; created_at: string; updated_at?: string;
};
export type LushaSyncRun = { id: string; rule_id: string | null; started_at: string; finished_at: string | null; status: "running" | "done" | "failed"; checked: number; found: number; changes: number; credits: number; error: string | null };
export type LushaSyncChange = { id: string; contact_id: string; rule_id: string | null; field: string; old_value: string | null; new_value: string; detail: string | null; status: string; created_at: string };

export async function lushaSyncRun(ruleId: string): Promise<{ run?: LushaSyncRun | null; error?: string }> {
  const r = await call("sync_run", { ruleId });
  return r?.error && !r.run ? { error: r.error } : { run: r.run ?? null, error: r.run?.status === "failed" ? r.run.error ?? undefined : undefined };
}
export async function lushaSyncApply(ids: string[], dismiss = false): Promise<{ applied?: number; error?: string }> {
  const r = await call("sync_apply", { ids, dismiss });
  return r?.error ? { error: r.error, applied: r.applied } : { applied: r.applied ?? r.dismissed ?? 0 };
}
