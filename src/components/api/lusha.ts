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
