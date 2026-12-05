// =====================================================================
// Supabase Edge Function: lusha  (Enterprise, 2026-11-30)
//
// Lusha — B2B data: work e-mails, phones, job titles and company details. One API key per company
// (tenant), pasted in Settings › Integrations › Lusha. It is checked with Lusha, stored in
// connected_account_tokens (provider 'lusha', SQL 170) and never sent back to the browser.
// Anyone in the tenant can then enrich a contact or a company from its panel.
//
// Lusha API v3 (https://api.lusha.com/v3, header "api_key"):
//   GET  /account/usage                 credits { total, used, remaining } — checks the key
//   POST /contacts/search-and-enrich    one contact by e-mail, LinkedIn URL, or first + last name + company
//   POST /companies/search-and-enrich   one company by domain or name
//
// Actions (POST, the caller's Supabase JWT identifies the user):
//   status      { credits? }   { connected, account?, credits? }
//   connect     { apiKey }     checks the key, stores it (one Lusha account per tenant)
//   disconnect  {}             removes the tenant's Lusha key
//   contact     { email?, linkedinUrl?, firstName?, lastName?, companyName?, companyDomain? }
//   company     { domain?, name? }
//   (2026-12-01, prospecting — find new people / companies like in LinkedIn, then import them)
//   filters     { kind: "contacts"|"companies", type, query? }   GET /v3/{kind}/prospecting/filters/{type}
//   prospect    { kind, filters, page?, size? }                  POST /v3/{kind}/prospecting (a preview: no e-mails / phones)
//   reveal      { kind, ids, reveal? }                           POST /v3/{kind}/enrich (e-mails / phones cost credits)
//   (2026-12-03, AutoSync — SQL 181: our own "CRM AutoSync", which Lusha only offers for Salesforce / HubSpot)
//   sync_run    { ruleId }          runs a workflow now: checks its contacts against Lusha, keeps what changed to review
//   sync_apply  { ids, dismiss? }   writes the chosen changes to the contacts (or dismisses them)
//   cron        (x-cs-cron header, lusha_sync_due() hourly) every company's workflows whose time has come
//   (2026-12-05, Maya › Prospecting — SQL 185)
//   prospect_run     { planId, findOnly? }   look for new people (preview, free), score them; reveal the best within the plan's monthly credits; import
//   prospect_reveal  { ids, planId? }        reveal + import the chosen people now (credits)
//   prospect_due     (x-cs-cron, mk_prospect_due() hourly) the plans that are on and due
// =====================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const API = "https://api.lusha.com/v3";

async function caller(req: Request): Promise<{ id: string; tenant: string } | null> {
  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: prof } = await admin.from("profiles").select("tenant_id").eq("id", data.user.id).maybeSingle();
  if (!(prof as any)?.tenant_id) return null;
  return { id: data.user.id, tenant: (prof as any).tenant_id };
}

/** Lusha's answer, or a readable error. */
async function lusha(key: string, path: string, body?: unknown): Promise<any> {
  const res = await fetch(`${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: { api_key: key, "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { /* not json */ }
  if (!res.ok) {
    const why = res.status === 401 ? "Lusha didn't accept the API key."
      : res.status === 402 ? "No Lusha credits left."
      : res.status === 403 ? "This Lusha account can't use the API (inactive, or API v3 not enabled on the plan)."
      : res.status === 429 ? "Lusha's rate limit was reached — try again in a minute."
      : (data?.message ? `Lusha: ${Array.isArray(data.message) ? data.message.join(", ") : data.message}` : `Lusha answered ${res.status}.`);
    const e = new Error(why) as Error & { status?: number }; e.status = res.status; throw e;
  }
  return data;
}

/** The tenant's Lusha account and key (the newest, if several). */
async function tenantKey(tenant: string): Promise<{ id: string; key: string; account: any } | null> {
  const { data: accs } = await admin.from("connected_accounts").select("id, email, display_name, user_id, status, last_error, connected_at, updated_at")
    .eq("tenant_id", tenant).eq("provider", "lusha").order("updated_at", { ascending: false }).limit(1);
  const acc = (accs ?? [])[0] as any;
  if (!acc) return null;
  const { data: t } = await admin.from("connected_account_tokens").select("access_token").eq("account_id", acc.id).maybeSingle();
  const key = (t as any)?.access_token;
  return key ? { id: acc.id, key, account: acc } : null;
}

const credits = (u: any) => (u?.credits ? { total: Number(u.credits.total ?? 0), used: Number(u.credits.used ?? 0), remaining: Number(u.credits.remaining ?? 0) } : null);
const clean = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const domainOf = (v: unknown) => {
  const s = clean(v); if (!s) return undefined;
  return s.toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:@]/)[0] || undefined;
};

/** One contact, in the shape the app uses. */
function contactOut(r: any) {
  if (!r || r.error) return null;
  const emails = (r.emails ?? []).filter((e: any) => e?.email).map((e: any) => ({ email: String(e.email), type: e.type ?? "unknown", confidence: e.confidence ?? null }));
  const phones = (r.phones ?? []).filter((p: any) => p?.number).map((p: any) => ({ number: String(p.number), type: p.type ?? "unknown", doNotCall: !!p.doNotCall }));
  return {
    id: r.id ?? null, firstName: r.firstName ?? null, lastName: r.lastName ?? null, fullName: r.fullName ?? null,
    jobTitle: r.jobTitle?.title ?? null, seniority: r.jobTitle?.seniority ?? null, departments: r.jobTitle?.departments ?? [],
    emails, phones,
    linkedin: r.socialLinks?.linkedin ?? null,
    city: r.location?.city ?? null, state: r.location?.state ?? null, country: r.location?.country ?? null, countryIso2: r.location?.countryIso2 ?? null,
    company: r.company ? { name: r.company.name ?? null, domain: r.company.domain ?? null, industry: r.company.industry ?? null } : null,
    partial: !!r.partialProfile, updated: r.updateDate ?? null,
  };
}
/** One company, in the shape the app uses. */
function companyOut(r: any) {
  if (!r || r.error) return null;
  const ec = r.employeeCount ?? {};
  const employees = ec.exact != null ? String(ec.exact) : ec.min != null || ec.max != null ? `${ec.min ?? "?"}–${ec.max ?? "?"}` : null;
  const rr = r.revenueRange ?? {};
  return {
    id: r.id ?? null, name: r.name ?? null, domain: r.domain ?? null, description: r.description ?? null,
    industry: r.industry ?? null, subIndustry: r.subIndustry ?? null, employees,
    revenue: rr.min != null || rr.max != null ? { min: rr.min ?? null, max: rr.max ?? null } : null,
    founded: r.yearFounded ?? null,
    city: r.location?.city ?? null, state: r.location?.state ?? null, country: r.location?.country ?? null, countryIso2: r.location?.countryIso2 ?? null,
    postalCode: r.location?.zipCode ?? null,
    linkedin: r.socialLinks?.linkedin ?? null, logo: r.logoUrl ?? null,
  };
}

/** A search result, before anything is revealed. */
function peekContact(r: any) {
  if (!r) return null;
  const loc = r.location ?? {};
  return {
    id: String(r.id ?? ""), firstName: r.firstName ?? null, lastName: r.lastName ?? null, fullName: r.fullName ?? ([r.firstName, r.lastName].filter(Boolean).join(" ") || null),
    jobTitle: r.jobTitle?.title ?? (typeof r.jobTitle === "string" ? r.jobTitle : null), seniority: r.jobTitle?.seniority ?? null, departments: r.jobTitle?.departments ?? [],
    company: r.company ? { id: r.company.id ?? null, name: r.company.name ?? null, domain: r.company.domain ?? r.company.fqdn ?? null, industry: r.company.industry ?? r.company.mainIndustry ?? null } : null,
    city: loc.city ?? null, state: loc.state ?? null, country: loc.country ?? null, countryIso2: loc.countryIso2 ?? null,
    linkedin: r.socialLinks?.linkedin ?? null,
    has: Array.isArray(r.has) ? r.has : [], canReveal: r.canReveal ?? null, error: r.error?.code ?? r.error?.message ?? null,
  };
}
function peekCompany(r: any) {
  if (!r) return null;
  const loc = r.location ?? r.headquarters ?? {};
  const ec = r.employeeCount ?? r.employees ?? r.companySize ?? {};
  const employees = typeof ec === "string" || typeof ec === "number" ? String(ec) : ec.exact != null ? String(ec.exact) : ec.min != null || ec.max != null ? `${ec.min ?? "?"}–${ec.max ?? "?"}` : null;
  return {
    id: String(r.id ?? ""), name: r.name ?? r.companyName ?? null, domain: r.domain ?? r.fqdn ?? r.website ?? null,
    industry: r.industry ?? r.mainIndustry ?? (Array.isArray(r.industries) ? r.industries[0] : null) ?? null, subIndustry: r.subIndustry ?? null, employees,
    city: loc.city ?? null, state: loc.state ?? null, country: loc.country ?? null, countryIso2: loc.countryIso2 ?? null,
    linkedin: r.socialLinks?.linkedin ?? r.linkedinUrl ?? null, logo: r.logoUrl ?? r.logo ?? null, description: r.description ?? null,
    error: r.error?.code ?? r.error?.message ?? null,
  };
}
const KINDS = new Set(["contacts", "companies"]);

/* ============================== AutoSync ============================== */
const DAY = 86400_000;
const norm = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "").replace(/^00/, "");
const liKey = (v: unknown) => String(v ?? "").toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^([a-z]{2,3}\.)?(www\.)?/, "").split(/[?#]/)[0].replace(/\/+$/, "");
const liUrl = (v: unknown) => { const k = liKey(v); return k ? `https://www.${k}` : ""; };
const coKey = (v: unknown) => norm(v).replace(/[.,]/g, " ").replace(/\b(s\.?l\.?u?|s\.?a\.?u?|sl|sa|slu|sau|ltd|limited|inc|gmbh|bv|srl|spa|group|grupo|holding)\b/g, "").replace(/\s+/g, " ").trim();
const PUBLIC_MAIL = /@(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|msn|aol|proton(mail)?|gmx)\./i;
const nextRun = (cadence: string) => (cadence === "weekly" ? new Date(Date.now() + 7 * DAY).toISOString() : cadence === "monthly" ? new Date(Date.now() + 30 * DAY).toISOString() : null);
type Change = { contact_id: string; field: string; old_value: string | null; new_value: string; detail: string | null };

/** What Lusha knows that differs from the contact — only the fields the workflow compares. */
function diffContact(c: any, cos: { name: string; website: string | null }[], l: any, fields: Set<string>): Change[] {
  const out: Change[] = [];
  const put = (field: string, oldV: unknown, newV: unknown, detail?: string | null) => {
    const nv = String(newV ?? "").trim(); if (!nv) return;
    out.push({ contact_id: c.id, field, old_value: String(oldV ?? "").trim() || null, new_value: nv, detail: detail || null });
  };
  const title = l.jobTitle?.title;
  if (fields.has("position") && title && norm(title) !== norm(c.position)) put("position", c.position, title, [l.jobTitle?.seniority, ...(l.jobTitle?.departments ?? [])].filter(Boolean).join(" · "));
  const li = l.socialLinks?.linkedin;
  if (fields.has("linkedin") && li && liKey(li) !== liKey(c.linkedin)) put("linkedin", c.linkedin, liUrl(li));
  const city = l.location?.city;
  if (fields.has("city") && city && norm(city) !== norm(c.city)) put("city", c.city, city);
  const iso = String(l.location?.countryIso2 ?? "").toUpperCase();
  const cur = String(c.country ?? "").trim();
  if (fields.has("country") && /^[A-Z]{2}$/.test(iso) && (!cur || (/^[a-z]{2}$/i.test(cur) && cur.toUpperCase() !== iso))) put("country", cur, iso, l.location?.country ?? null);
  // a new company: nothing the contact is linked to (by name, website or e-mail domain) matches Lusha's
  const lc = l.company; const lcName = lc?.name ? String(lc.name) : ""; const lcDom = String(lc?.domain ?? "").toLowerCase().replace(/^www\./, "");
  if (fields.has("company") && lcName) {
    const mailDom = String(c.email ?? "").toLowerCase().split("@")[1] ?? "";
    const same = cos.some((co) => {
      const d = String(co.website ?? "").toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:]/)[0];
      const a = coKey(co.name), b = coKey(lcName);
      return (lcDom && d && d === lcDom) || (a && b && (a === b || a.includes(b) || b.includes(a)));
    }) || (!!lcDom && mailDom === lcDom && !PUBLIC_MAIL.test(String(c.email ?? "")));
    if (!same) put("company", cos.map((x) => x.name).join(", "), lcName, lcDom || null);
  }
  if (fields.has("email")) {
    const emails = ((l.emails ?? []) as any[]).filter((e) => e?.email).sort((a, b) => (a.type === "work" ? -1 : 0) - (b.type === "work" ? -1 : 0));
    if (emails.length && !emails.some((e) => String(e.email).toLowerCase() === String(c.email ?? "").trim().toLowerCase())) put("email", c.email, emails[0].email, [emails[0].type, emails[0].confidence].filter(Boolean).join(" · "));
  }
  if (fields.has("phone")) {
    const phones = ((l.phones ?? []) as any[]).filter((p) => p?.number);
    const has = (cur: unknown) => { const d = digits(cur); return !!d && phones.some((p) => { const x = digits(p.number); return x.endsWith(d.slice(-9)) || d.endsWith(x.slice(-9)); }); };
    const mob = phones.filter((p) => p.type === "mobile").sort((a, b) => Number(!!a.doNotCall) - Number(!!b.doNotCall))[0];
    const land = phones.filter((p) => p.type !== "mobile").sort((a, b) => Number(!!a.doNotCall) - Number(!!b.doNotCall))[0];
    if (mob && !has(c.phone)) put("phone", c.phone, mob.number, mob.doNotCall ? "mobile · do not call" : "mobile");
    if (land && !has(c.landline) && !has(c.phone)) put("landline", c.landline, land.number, `${land.type}${land.doNotCall ? " · do not call" : ""}`);
  }
  return out;
}

/** Runs one workflow: its contacts (oldest check first) against Lusha, 100 at a time; what changed is kept to review. */
async function runRule(rule: any, startedBy: string | null, deadline: number): Promise<{ run?: any; error?: string }> {
  const t = await tenantKey(rule.tenant_id);
  const { data: run } = await admin.from("lusha_sync_runs").insert({ tenant_id: rule.tenant_id, rule_id: rule.id, started_by: startedBy }).select("*").single();
  const finish = async (patch: Record<string, unknown>) => {
    const done = { finished_at: new Date().toISOString(), ...patch };
    const { data } = await admin.from("lusha_sync_runs").update(done).eq("id", (run as any).id).select("*").single();
    await admin.from("lusha_sync_rules").update({ last_run_at: new Date().toISOString(), next_run_at: nextRun(rule.cadence) }).eq("id", rule.id);
    return data;
  };
  if (!t) return { run: await finish({ status: "failed", error: "Lusha isn't connected — Settings › Integrations › Lusha." }) };
  const { data: idsRaw, error: ce } = await admin.rpc("lusha_sync_candidates", { p_rule: rule.id, p_limit: rule.max_per_run });
  if (ce) return { run: await finish({ status: "failed", error: ce.message }) };
  const ids = ((idsRaw ?? []) as string[]).filter(Boolean);
  const reveal = ((rule.reveal ?? []) as string[]).filter((x) => x === "emails" || x === "phones");
  const fields = new Set<string>([...((rule.fields ?? []) as string[]), ...(reveal.includes("emails") ? ["email"] : []), ...(reveal.includes("phones") ? ["phone"] : [])]);
  let checked = 0, found = 0, credits = 0, made = 0, note: string | null = null;
  for (let i = 0; i < ids.length; i += 100) {
    if (Date.now() > deadline) { note = "Stopped for time — the rest go in the next run."; break; }
    const part = ids.slice(i, i + 100);
    const [{ data: cts }, { data: links }] = await Promise.all([
      admin.from("contacts").select("id, first_name, last_name, email, linkedin, position, city, country, phone, landline").in("id", part),
      admin.from("company_contacts").select("contact_id, company_id").in("contact_id", part),
    ]);
    const coIds = [...new Set(((links ?? []) as any[]).map((x) => x.company_id))];
    const { data: cos } = coIds.length ? await admin.from("companies").select("id, name, website").in("id", coIds) : { data: [] as any[] };
    const coById = new Map(((cos ?? []) as any[]).map((x) => [x.id, x]));
    const cosOf = new Map<string, { name: string; website: string | null }[]>();
    ((links ?? []) as any[]).forEach((x) => { const co = coById.get(x.company_id); if (co) cosOf.set(x.contact_id, [...(cosOf.get(x.contact_id) ?? []), { name: co.name ?? "", website: co.website ?? null }]); });
    const byId = new Map(((cts ?? []) as any[]).map((c) => [c.id, c]));
    // who Lusha can look for: an e-mail, a LinkedIn profile, or first + last name with the company
    const ask: any[] = [];
    part.forEach((id) => {
      const c = byId.get(id); if (!c) return;
      const em = String(c.email ?? "").trim(), li = String(c.linkedin ?? "").trim();
      const co = (cosOf.get(id) ?? [])[0];
      const dom = co?.website ? String(co.website).toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:]/)[0] : "";
      if (/@/.test(em)) ask.push({ clientReferenceId: id, email: em });
      else if (/linkedin\.com/i.test(li)) ask.push({ clientReferenceId: id, linkedinUrl: liUrl(li) });
      else if (c.first_name && c.last_name && (co?.name || dom)) ask.push({ clientReferenceId: id, firstName: c.first_name, lastName: c.last_name, ...(co?.name ? { companyName: co.name } : {}), ...(dom ? { companyDomain: dom } : {}) });
    });
    const seen = new Set(part.filter((id) => byId.has(id)));
    let results: any[] = [];
    if (ask.length) {
      try {
        const r = await lusha(t.key, "/contacts/search-and-enrich", { contacts: ask, ...(reveal.length ? { reveal } : {}) });
        results = Array.isArray(r?.results) ? r.results : [];
        credits += Number(r?.billing?.creditsCharged ?? 0) || 0;
      } catch (e) {
        const st = (e as any).status;
        if (st === 401) await admin.from("connected_accounts").update({ status: "error", last_error: "Lusha didn't accept the API key." }).eq("id", t.id);
        note = String((e as Error).message ?? e);
        if (!checked) return { run: await finish({ status: "failed", error: note, credits }) };
        break;
      }
    }
    const changes: Change[] = [];
    const checks: any[] = [];
    const hitOf = new Map(results.map((x) => [String(x?.clientReferenceId ?? ""), x]));
    seen.forEach((id) => {
      const hit = hitOf.get(id);
      const ok = !!hit && !hit.error;
      checks.push({ contact_id: id, tenant_id: rule.tenant_id, checked_at: new Date().toISOString(), found: ok, lusha_id: ok ? String(hit.id ?? "") || null : null });
      if (ok) { found++; changes.push(...diffContact(byId.get(id), cosOf.get(id) ?? [], hit, fields)); }
    });
    checked += seen.size;
    if (checks.length) await admin.from("lusha_contact_checks").upsert(checks, { onConflict: "contact_id" });
    if (changes.length) {
      // not twice: a change still waiting, or one already dismissed, for the same value
      const { data: prev } = await admin.from("lusha_sync_changes").select("contact_id, field, new_value, status").in("contact_id", [...new Set(changes.map((x) => x.contact_id))]).in("status", ["pending", "dismissed"]);
      const known = new Set(((prev ?? []) as any[]).map((x) => `${x.contact_id}|${x.field}|${norm(x.new_value)}`));
      const pendingKey = new Set(((prev ?? []) as any[]).filter((x) => x.status === "pending").map((x) => `${x.contact_id}|${x.field}`));
      const fresh = changes.filter((x) => !known.has(`${x.contact_id}|${x.field}|${norm(x.new_value)}`));
      // a newer value replaces the one still waiting for the same field
      const stale = fresh.filter((x) => pendingKey.has(`${x.contact_id}|${x.field}`));
      for (const x of stale) await admin.from("lusha_sync_changes").update({ status: "dismissed", decided_at: new Date().toISOString() }).eq("contact_id", x.contact_id).eq("field", x.field).eq("status", "pending");
      if (fresh.length) {
        await admin.from("lusha_sync_changes").insert(fresh.map((x) => ({ ...x, tenant_id: rule.tenant_id, run_id: (run as any).id, rule_id: rule.id })));
        made += fresh.length;
      }
    }
  }
  return { run: await finish({ status: "done", checked, found, changes: made, credits, error: note }) };
}

/** Writes chosen changes into the contacts (a new company becomes a line in the notes). */
async function applyChanges(tenant: string, ids: string[], userId: string): Promise<{ applied: number; error?: string }> {
  const { data: rows } = await admin.from("lusha_sync_changes").select("*").eq("tenant_id", tenant).eq("status", "pending").in("id", ids);
  const list = (rows ?? []) as any[];
  if (!list.length) return { applied: 0 };
  const byContact = new Map<string, any[]>();
  list.forEach((x) => byContact.set(x.contact_id, [...(byContact.get(x.contact_id) ?? []), x]));
  const { data: cts } = await admin.from("contacts").select("id, notes").eq("tenant_id", tenant).in("id", [...byContact.keys()]);
  const notesOf = new Map(((cts ?? []) as any[]).map((c) => [c.id, c.notes ?? ""]));
  const day = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  let applied = 0;
  for (const [cid, xs] of byContact) {
    if (!notesOf.has(cid)) continue;
    const patch: Record<string, unknown> = {};
    for (const x of xs) {
      if (["position", "linkedin", "city", "country", "email", "phone", "landline"].includes(x.field)) patch[x.field] = x.new_value;
      if (x.field === "company") patch.notes = [String(patch.notes ?? notesOf.get(cid) ?? "").trim(), `Lusha (${day}): now at ${x.new_value}${x.detail ? ` (${x.detail})` : ""}`].filter(Boolean).join("\n");
    }
    const { error } = await admin.from("contacts").update(patch).eq("id", cid).eq("tenant_id", tenant);
    if (error) return { applied, error: error.message };
    await admin.from("lusha_sync_changes").update({ status: "applied", decided_by: userId, decided_at: new Date().toISOString() }).in("id", xs.map((x) => x.id));
    applied += xs.length;
  }
  return { applied };
}

/* ====================== Maya › Prospecting (SQL 185) ======================
   A plan says who to find (roles, countries, company sizes, sector words, target companies). Each run:
     1. looks through Lusha's prospecting search — a PREVIEW, no credits: names, titles, company, whether a work
        e-mail exists — first at the plan's target companies, then for the plan's roles / countries / sizes / words;
     2. keeps each new person once (mk_prospects), with a quality score and tier (A / B / C);
     3. reveals e-mails (the only step that costs credits) for the best tiers first, within the plan's monthly budget;
     4. imports them into the CRM (contacts + their companies + the plan's list, made if missing).
   Nothing is scraped from social networks: the people come from Lusha. */
const VERIFIED_RE = /verif|valid|deliverable|^a\+?$|high|confirmed/i;
const SENIOR_RE = /\b(chief|cfo|ceo|coo|cto|cmo|founder|co-?founder|owner|president|partner|managing director|director|head of|vp|vice[- ]president|general manager|gerente|director[a]? general|socio|fundador[a]?|consejero|presidente|administrador)\b/i;
const FIN_RE = /\b(financ|cfo|controller|controll|accounting|contab|tesorer|treasur|fiscal|tax|audit|consolidat)/i;
const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };
const SIZE_SET: Record<string, { min: number; max: number }> = {
  "1–10": { min: 1, max: 10 }, "11–50": { min: 11, max: 50 }, "51–200": { min: 51, max: 200 }, "201–500": { min: 201, max: 500 },
  "501–1k": { min: 501, max: 1000 }, "1k–5k": { min: 1001, max: 5000 }, "5k+": { min: 5001, max: 10000000 },
};
const strs = (v: unknown, n = 40) => (Array.isArray(v) ? v : []).map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, n);

/** Lusha's filters for a plan (target companies' domains, or the plan's roles / countries / sizes / words). */
function planFilters(icp: any, domains: string[] | null, emailPoint: string | null) {
  const ct: Record<string, unknown> = {}, co: Record<string, unknown> = {};
  const titles = strs(icp.titles, 30);
  if (titles.length) ct.jobTitles = titles;
  const countries = strs(icp.countries, 20);
  if (countries.length) ct.locations = countries.map((c) => ({ country: c }));
  if (emailPoint) ct.existingDataPoints = [emailPoint];
  if (domains?.length) co.domains = domains;
  else {
    const sizes = strs(icp.sizes, 7).map((k) => SIZE_SET[k]).filter(Boolean);
    if (sizes.length) co.sizes = sizes;
    const kw = strs(icp.keywords, 15);
    if (kw.length) co.keywords = kw;
  }
  return { contacts: { include: ct }, ...(Object.keys(co).length ? { companies: { include: co } } : {}) };
}

/** How good a lead this is for the plan: 0–100, the tier and why. */
function scorePerson(p: any, icp: any, targets: Set<string>) {
  let s = 0; const why: string[] = [];
  const title = String(p.jobTitle ?? ""), tl = norm(title);
  const titles = strs(icp.titles, 30).map(norm).filter(Boolean);
  const exact = titles.find((t) => tl.includes(t) || t.split(" ").every((w) => w.length < 3 || tl.includes(w)));
  if (exact) { s += 40; why.push(`Role: ${title}`); }
  else if (SENIOR_RE.test(title)) { s += 22; why.push("Senior role"); }
  const sen = norm(p.seniority);
  if (/c.?level|founder|owner|partner|president/.test(sen)) { s += 14; why.push("C-level"); }
  else if (/vp|vice|director|head/.test(sen)) { s += 9; why.push("Director"); }
  else if (/manager/.test(sen)) s += 4;
  if (FIN_RE.test(`${title} ${(p.departments ?? []).join(" ")}`) && titles.some((t) => FIN_RE.test(t))) { s += 5; why.push("Finance"); }
  const em = Array.isArray(p.canReveal) ? p.canReveal.find((c: any) => c?.field === "emails") : null;
  const hasEmail = (p.has ?? []).some((h: string) => /mail/i.test(h)) || !!em;
  const verified = hasEmail && VERIFIED_RE.test(String(em?.availability ?? ""));
  if (hasEmail) { s += 14; why.push("Work e-mail"); }
  if (verified) { s += 8; why.push("Verified"); }
  const hasPhone = (p.has ?? []).some((h: string) => /phone/i.test(h));
  if (hasPhone) s += 2;
  const countries = strs(icp.countries, 20).map(norm);
  if (countries.length && (countries.includes(norm(p.country)) || countries.includes(norm(p.countryIso2)))) { s += 8; why.push(p.country ?? p.countryIso2); }
  const dom = String(p.company?.domain ?? "").toLowerCase().replace(/^www\./, "");
  if (dom && targets.has(dom)) { s += 12; why.push("Target company"); }
  const kw = strs(icp.keywords, 15).map(norm).filter(Boolean);
  if (kw.length && kw.some((k) => norm(p.company?.industry).includes(k))) { s += 5; why.push("Sector"); }
  s = Math.max(0, Math.min(100, s));
  return { score: s, tier: s >= 70 ? "A" : s >= 50 ? "B" : "C", reasons: why.slice(0, 6), hasEmail, verified, hasPhone };
}

async function emailPointOf(key: string): Promise<string> {
  try {
    const r = await lusha(key, "/contacts/prospecting/filters/existingDataPoints");
    const raw: any[] = Array.isArray(r) ? r : Array.isArray(r?.values) ? r.values : Array.isArray(r?.data) ? r.data : [];
    const hit = raw.find((x) => /work.?e?mail|^e?mail/i.test(`${x?.id ?? ""} ${x?.name ?? x?.value ?? ""}`));
    return String(hit?.id ?? hit?.value ?? "work_email");
  } catch { return "work_email"; }
}

/** Looks at up to `limit` people (preview, no credits) and keeps the new ones. */
async function prospectFind(plan: any, key: string, deadline: number, limit: number, run: any) {
  const icp = plan.icp ?? {};
  const cursor = { ...(plan.cursor ?? {}) } as Record<string, number>;
  const { data: accs } = await admin.from("mk_prospect_accounts").select("domain").eq("plan_id", plan.id).eq("status", "target").not("domain", "is", null).order("created_at").limit(600);
  const domains = ((accs ?? []) as any[]).map((a) => String(a.domain).toLowerCase().replace(/^www\./, "")).filter(Boolean);
  const targets = new Set(domains);
  const point = await emailPointOf(key);
  const searches: { filters: any; kind: "acc" | "icp" }[] = [];
  if (domains.length) {
    const at = (cursor.acc ?? 0) % domains.length;
    searches.push({ filters: planFilters(icp, domains.slice(at, at + 40), point), kind: "acc" });
    cursor.acc = at + 40 >= domains.length ? 0 : at + 40;
  }
  const hasIcp = strs(icp.titles).length || strs(icp.keywords).length || strs(icp.countries).length;
  let looked = 0, fresh = 0, a = 0, b = 0;
  const size = Math.max(10, Math.min(100, limit));   // a small run asks Lusha for a small page (its prospecting takes 10–100), not 100
  const handle = async (rows: any[]) => {
    if (!rows.length) return;
    const ids = rows.map((r) => String(r.id)).filter(Boolean);
    const { data: had } = await admin.from("mk_prospects").select("source_id").eq("tenant_id", plan.tenant_id).eq("source", "lusha").in("source_id", ids);
    const seen = new Set(((had ?? []) as any[]).map((x) => x.source_id));
    const lis = rows.map((r) => liKey(r.socialLinks?.linkedin)).filter(Boolean);
    const inCrm = new Set<string>();
    for (let i = 0; i < lis.length; i += 50) {
      const part = lis.slice(i, i + 50).map((h) => h.split("/").filter(Boolean).pop() ?? "").filter((h) => /^[\w\-.%]+$/.test(h));
      if (!part.length) continue;
      const { data } = await admin.from("contacts").select("linkedin").eq("tenant_id", plan.tenant_id).or(part.map((h) => `linkedin.ilike.%${h}%`).join(","));
      ((data ?? []) as any[]).forEach((c) => inCrm.add(liKey(c.linkedin)));
    }
    const out: any[] = [];
    for (const r of rows) {
      const p = peekContact(r); if (!p || !p.id || seen.has(p.id)) continue;
      const sc = scorePerson({ ...p, canReveal: r.canReveal ?? p.canReveal }, icp, targets);
      const li = liKey(p.linkedin);
      out.push({
        tenant_id: plan.tenant_id, plan_id: plan.id, source: "lusha", source_id: p.id,
        first_name: p.firstName, last_name: p.lastName, title: p.jobTitle, seniority: p.seniority, departments: p.departments ?? [],
        country: p.countryIso2 ? String(p.countryIso2).toUpperCase() : p.country, city: p.city, linkedin: li ? liUrl(li) : null,
        company_name: p.company?.name ?? null, company_domain: p.company?.domain ? String(p.company.domain).toLowerCase().replace(/^www\./, "") : null, company_industry: p.company?.industry ?? null,
        has_email: sc.hasEmail, email_verified: sc.verified, has_phone: sc.hasPhone, score: sc.score, tier: sc.tier, reasons: sc.reasons,
        status: li && inCrm.has(li) ? "in_crm" : "found",
      });
      if (sc.tier === "A") a++; else if (sc.tier === "B") b++;
    }
    if (out.length) {
      const { error } = await admin.from("mk_prospects").upsert(out, { onConflict: "tenant_id,source,source_id", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
      fresh += out.length;
    }
  };
  const go = async (filters: any, page: number) => {
    let r: any;
    try { r = await lusha(key, "/contacts/prospecting", { pagination: { page, size }, filters, options: { includePartialProfiles: true } }); }
    catch (e) {
      // a data-point filter this account can't use: try once without it
      if ((e as any).status === 400 && filters?.contacts?.include?.existingDataPoints) {
        delete filters.contacts.include.existingDataPoints;
        r = await lusha(key, "/contacts/prospecting", { pagination: { page, size }, filters, options: { includePartialProfiles: true } });
      } else throw e;
    }
    const rows: any[] = Array.isArray(r?.results) ? r.results : Array.isArray(r?.data) ? r.data : [];
    looked += rows.length;
    await handle(rows);
    return rows.length;
  };
  for (const s of searches) { if (Date.now() > deadline - 25_000) break; await go(s.filters, 0); }
  if (hasIcp) {
    let page = cursor.page ?? 0;
    while (looked < limit && Date.now() < deadline - 25_000) {
      const n = await go(planFilters(icp, null, point), page);
      if (n < size) { page = 0; break; }
      page += 1;
      if (page > 900) { page = 0; break; }
    }
    cursor.page = page;
  }
  run.looked += looked; run.fresh += fresh; run.tier_a += a; run.tier_b += b;
  return cursor;
}

/** Reveals the e-mails of the chosen prospects (credits) and returns how many came back with one. */
async function prospectReveal(tenant: string, key: string, rows: any[], run: any, deadline: number) {
  let got = 0;
  for (let i = 0; i < rows.length && Date.now() < deadline - 15_000; i += 100) {
    const part = rows.slice(i, i + 100);
    let r = await lusha(key, "/contacts/enrich", { ids: part.map((x) => x.source_id), reveal: ["emails"] });
    let res: any[] = Array.isArray(r?.results) ? r.results : [];
    for (let k = 0; k < 6 && r?.job?.id; k++) {
      await new Promise((ok) => setTimeout(ok, Math.min(5, Math.max(1, Number(r.job.retryAfter) || 2)) * 1000));
      const j = await lusha(key, `/contacts/jobs/${encodeURIComponent(r.job.id)}`);
      const more: any[] = Array.isArray(j?.results) ? j.results : Array.isArray(j?.contacts) ? j.contacts : [];
      if (more.length) { const by = new Map(res.map((x) => [String(x.id), x])); more.forEach((m) => by.set(String(m.id), { ...(by.get(String(m.id)) ?? {}), ...m })); res = [...by.values()]; }
      if (j?.status !== "processing") break;
      r = j;
    }
    const by = new Map(res.map((x) => [String(x?.id ?? ""), x]));
    const now = new Date().toISOString();
    for (const p of part) {
      const c = contactOut(by.get(String(p.source_id)));
      const email = (c?.emails ?? []).slice().sort((a: any, b: any) => (a.type === "work" ? -1 : 0) - (b.type === "work" ? -1 : 0))[0]?.email?.toLowerCase() ?? null;
      const patch: Record<string, unknown> = email
        ? { status: "revealed", email, revealed_at: now, credits: 1, first_name: c?.firstName ?? p.first_name, last_name: c?.lastName ?? p.last_name, title: c?.jobTitle ?? p.title, linkedin: c?.linkedin ? liUrl(c.linkedin) : p.linkedin, city: c?.city ?? p.city, country: c?.countryIso2 ? String(c.countryIso2).toUpperCase() : p.country }
        : { status: "no_data", revealed_at: now };
      await admin.from("mk_prospects").update(patch).eq("id", p.id).eq("tenant_id", tenant);
      if (email) { got++; Object.assign(p, patch); }
    }
  }
  run.revealed += got; run.credits += got;
  return got;
}

/** The plan's list (a fixed list of contacts, made the first time). */
async function prospectList(plan: any): Promise<string | null> {
  if (plan.list_id) return plan.list_id;
  const { data, error } = await admin.from("marketing_lists").insert({
    tenant_id: plan.tenant_id, name: `Maya · ${plan.name || "Prospects"}`, description: "People Maya found and imported (Prospecting)", entity: "contacts", kind: "static",
    definition: { groups: [{ id: "g1", match: "all", conds: [] }], groupsMatch: "any", dealScope: "direct", who: "all" }, member_count: 0, folder: "Maya", created_by: plan.created_by,
  }).select("id").single();
  if (error || !data) return null;
  await admin.from("mk_prospect_plans").update({ list_id: (data as any).id }).eq("id", plan.id);
  plan.list_id = (data as any).id;
  return plan.list_id;
}

/** Revealed prospects → contacts (+ companies, + the plan's list). People already in the CRM are linked, not doubled. */
async function prospectImport(plan: any, rows: any[], run: any) {
  const tenant = plan.tenant_id;
  const todo = rows.filter((r) => r.email && r.status === "revealed");
  if (!todo.length) return 0;
  const ex = new Map<string, string>();
  for (let i = 0; i < todo.length; i += 200) {
    const { data } = await admin.from("contacts").select("id, email").eq("tenant_id", tenant).in("email", todo.slice(i, i + 200).map((r) => r.email));
    ((data ?? []) as any[]).forEach((c) => ex.set(String(c.email).toLowerCase(), c.id));
  }
  // companies: by website domain, else by name; made when missing
  const coId = new Map<string, string>();
  const doms = [...new Set(todo.map((r) => r.company_domain).filter(Boolean))] as string[];
  for (let i = 0; i < doms.length; i += 40) {
    const part = doms.slice(i, i + 40);
    const { data } = await admin.from("companies").select("id, website").eq("tenant_id", tenant).or(part.map((d) => `website.ilike.%${d}%`).join(","));
    ((data ?? []) as any[]).forEach((c) => { const d = String(c.website ?? "").toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:]/)[0]; if (d) coId.set(`d:${d}`, c.id); });
  }
  const names = [...new Set(todo.filter((r) => !r.company_domain && r.company_name).map((r) => r.company_name))] as string[];
  if (names.length) {
    const { data } = await admin.from("companies").select("id, name").eq("tenant_id", tenant).in("name", names.slice(0, 300));
    ((data ?? []) as any[]).forEach((c) => coId.set(`n:${coKey(c.name)}`, c.id));
  }
  const newCos = new Map<string, any>();
  for (const r of todo) {
    const k = r.company_domain ? `d:${r.company_domain}` : r.company_name ? `n:${coKey(r.company_name)}` : "";
    if (!k || coId.has(k) || newCos.has(k)) continue;
    newCos.set(k, { tenant_id: tenant, name: r.company_name || r.company_domain, website: r.company_domain, country: /^[A-Z]{2}$/.test(String(r.country ?? "")) ? r.country : null, source: "Maya · Prospecting", created_by: plan.created_by });
  }
  const coKeys = [...newCos.keys()];
  for (let i = 0; i < coKeys.length; i += 200) {
    const part = coKeys.slice(i, i + 200);
    const { data } = await admin.from("companies").insert(part.map((k) => newCos.get(k))).select("id");
    ((data ?? []) as any[]).forEach((c, j) => coId.set(part[j], c.id));
  }
  const { data: batch } = await admin.from("import_batches").insert({ tenant_id: tenant, entity: "contact", file_name: `Maya · ${plan.name || "Prospecting"}`, created_by: plan.created_by, rows_created: 0, rows_updated: 0 }).select("id").single();
  const fresh = todo.filter((r) => !ex.has(r.email));
  let made = 0;
  for (let i = 0; i < fresh.length; i += 200) {
    const part = fresh.slice(i, i + 200);
    const { data, error } = await admin.from("contacts").insert(part.map((r) => ({
      tenant_id: tenant, first_name: r.first_name || "—", last_name: r.last_name || null, position: r.title, email: r.email, linkedin: r.linkedin,
      city: r.city, country: /^[A-Z]{2}$/.test(String(r.country ?? "")) ? r.country : null, import_batch_id: (batch as any)?.id ?? null, imported_by: plan.created_by, imported_at: new Date().toISOString(),
    }))).select("id");
    if (error) throw new Error(error.message);
    const ids = ((data ?? []) as any[]).map((c) => c.id);
    ids.forEach((id, j) => ex.set(part[j].email, id));
    const links = ids.map((id, j) => { const r = part[j]; const cid = (r.company_domain && coId.get(`d:${r.company_domain}`)) || (r.company_name && coId.get(`n:${coKey(r.company_name)}`)) || null; return cid ? { tenant_id: tenant, contact_id: id, company_id: cid } : null; }).filter(Boolean);
    if (links.length) await admin.from("company_contacts").insert(links);
    made += ids.length;
  }
  if ((batch as any)?.id) await admin.from("import_batches").update({ rows_created: made }).eq("id", (batch as any).id);
  const now = new Date().toISOString();
  for (const r of todo) {
    const cid = ex.get(r.email);
    await admin.from("mk_prospects").update({ status: "imported", contact_id: cid ?? null, imported_at: now }).eq("id", r.id).eq("tenant_id", tenant);
  }
  const listId = await prospectList(plan);
  if (listId) {
    const ids = [...new Set(todo.map((r) => ex.get(r.email)).filter(Boolean))] as string[];
    const { data: cur } = await admin.from("marketing_list_members").select("contact_id").eq("list_id", listId);
    const have = new Set(((cur ?? []) as any[]).map((m) => m.contact_id));
    const add = ids.filter((id) => !have.has(id));
    for (let i = 0; i < add.length; i += 500) await admin.from("marketing_list_members").insert(add.slice(i, i + 500).map((id) => ({ tenant_id: tenant, list_id: listId, contact_id: id })));
    await admin.from("marketing_lists").update({ member_count: have.size + add.length, updated_at: now }).eq("id", listId);
  }
  run.imported += todo.length;
  return made;
}

/** One run of a plan: find (free) → reveal the best within the month's budget → import. `reveal` = also spend credits. */
async function runPlan(plan: any, userId: string | null, deadline: number, reveal = true): Promise<{ run?: any; error?: string }> {
  const t = await tenantKey(plan.tenant_id);
  const run: any = { tenant_id: plan.tenant_id, plan_id: plan.id, by_user: userId, looked: 0, fresh: 0, tier_a: 0, tier_b: 0, revealed: 0, imported: 0, credits: 0 };
  const next = plan.cadence === "daily" ? new Date(Date.now() + DAY).toISOString() : plan.cadence === "weekly" ? new Date(Date.now() + 7 * DAY).toISOString() : null;
  if (!t) {
    await admin.from("mk_prospect_plans").update({ last_error: "Lusha isn't connected — Settings › Integrations › Lusha.", next_run_at: next, last_run_at: new Date().toISOString() }).eq("id", plan.id);
    return { error: "Lusha isn't connected — Settings › Integrations › Lusha." };
  }
  const { data: started } = await admin.from("mk_prospect_runs").insert({ ...run, status: "running" }).select("id").single();
  let err: string | null = null, cursor = plan.cursor ?? {};
  try {
    cursor = await prospectFind(plan, t.key, deadline, Math.max(1, Math.min(2000, Number(plan.per_run) || 200)), run);   // SQL 186: 1–2,000
    if (reveal && plan.monthly_credits > 0) {
      const { data: spent } = await admin.from("mk_prospects").select("credits").eq("plan_id", plan.id).gte("revealed_at", monthStart()).gt("credits", 0);
      const used = ((spent ?? []) as any[]).reduce((s, x) => s + Number(x.credits || 0), 0);
      const left = Math.max(0, plan.monthly_credits - used);
      if (left > 0) {
        const tiers = (Array.isArray(plan.reveal_tiers) && plan.reveal_tiers.length ? plan.reveal_tiers : ["A"]).filter((x: string) => ["A", "B", "C"].includes(x));
        const { data: best } = await admin.from("mk_prospects").select("*").eq("plan_id", plan.id).eq("status", "found").eq("has_email", true).in("tier", tiers)
          .order("score", { ascending: false }).order("found_at", { ascending: false }).limit(Math.min(left, 500));
        const rows = (best ?? []) as any[];
        if (rows.length) { await prospectReveal(plan.tenant_id, t.key, rows, run, deadline); await prospectImport(plan, rows, run); }
      }
    }
  } catch (e) {
    err = String((e as Error).message ?? e);
    if ((e as any).status === 401) await admin.from("connected_accounts").update({ status: "error", last_error: "Lusha didn't accept the API key." }).eq("id", t.id);
  }
  await admin.from("mk_prospect_runs").update({ ...run, status: err ? "failed" : "done", error: err, finished_at: new Date().toISOString() }).eq("id", (started as any)?.id);
  await admin.from("mk_prospect_plans").update({ cursor, last_run_at: new Date().toISOString(), next_run_at: plan.status === "active" ? next : plan.next_run_at, last_error: err, updated_at: new Date().toISOString() }).eq("id", plan.id);
  return { run: { ...run, id: (started as any)?.id, status: err ? "failed" : "done", error: err }, error: err ?? undefined };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    // hourly (lusha_sync_due): every company's AutoSync workflows whose time has come
    const raw = await req.json().catch(() => ({}));
    const cronKey = req.headers.get("x-cs-cron");
    if (cronKey) {
      const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
      if (!k || (k as any).key !== cronKey) return json({ error: "Forbidden" }, 403);
      const deadline = Date.now() + 120_000;
      // hourly (mk_prospect_due, SQL 185): Maya's prospecting plans whose time has come
      if (raw?.action === "prospect_due") {
        const { data: due } = await admin.from("mk_prospect_plans").select("*").eq("status", "active").neq("cadence", "manual").lte("next_run_at", new Date().toISOString()).order("next_run_at").limit(5);
        let n = 0;
        for (const pl of (due ?? []) as any[]) {
          if (Date.now() > deadline - 40_000) break;
          const share = Math.min(deadline, Date.now() + Math.max(40_000, (deadline - Date.now()) / Math.max(1, ((due ?? []) as any[]).length - n)));
          try { await runPlan(pl, null, share); } catch { /* written on the plan */ }
          n++;
        }
        return json({ ok: true, plans: n });
      }
      const { data: due } = await admin.from("lusha_sync_rules").select("*").eq("active", true).neq("cadence", "manual").lte("next_run_at", new Date().toISOString()).order("next_run_at").limit(20);
      const runs: any[] = [];
      for (const r of (due ?? []) as any[]) {
        if (Date.now() > deadline - 20_000) break;
        try { runs.push((await runRule(r, null, deadline)).run); } catch (e) { runs.push({ rule: r.id, error: String((e as Error).message ?? e) }); }
      }
      return json({ ok: true, runs: runs.length });
    }
    const me = await caller(req);
    if (!me) return json({ error: "Not authenticated" }, 401);
    const { action, ...p } = raw ?? {};

    if (action === "status") {
      const t = await tenantKey(me.tenant);
      if (!t) return json({ connected: false });
      let c = null, error = null;
      if (p.credits) { try { c = credits(await lusha(t.key, "/account/usage")); } catch (e) { error = String((e as Error).message ?? e); } }
      return json({ connected: true, mine: t.account.user_id === me.id, account: { id: t.id, connected_at: t.account.connected_at, status: t.account.status }, credits: c, error });
    }

    if (action === "connect") {
      const key = String(p.apiKey ?? "").trim();
      if (key.length < 16 || /\s/.test(key)) return json({ error: "Paste the whole API key from Lusha › Settings › API." }, 400);
      let usage: any;
      try { usage = await lusha(key, "/account/usage"); } catch (e) { return json({ error: String((e as Error).message ?? e) }, 400); }
      const row = {
        tenant_id: me.tenant, user_id: me.id, provider: "lusha", email: "lusha", display_name: "Lusha", services: ["lusha"],
        scopes: null, status: "active", last_error: null, updated_at: new Date().toISOString(),
      };
      const up = await admin.from("connected_accounts").upsert(row, { onConflict: "user_id,provider,email" })
        .select("id, provider, email, display_name, services, status, last_error, connected_at, updated_at").single();
      if (up.error) return json({ error: /provider_check/.test(up.error.message) ? "Run 170_lusha_provider.sql in Supabase first." : up.error.message }, 400);
      const accId = (up.data as any).id;
      await admin.from("connected_account_tokens").upsert({
        account_id: accId, access_token: key, refresh_token: null,
        expires_at: new Date(Date.now() + 10 * 365 * 86400_000).toISOString(), updated_at: new Date().toISOString(),
      });
      // one Lusha key per company: older ones (anyone's) go
      await admin.from("connected_accounts").delete().eq("tenant_id", me.tenant).eq("provider", "lusha").neq("id", accId);
      return json({ account: up.data, credits: credits(usage) });
    }

    if (action === "disconnect") {
      await admin.from("connected_accounts").delete().eq("tenant_id", me.tenant).eq("provider", "lusha");
      return json({ ok: true });
    }

    if (action === "filters" || action === "prospect" || action === "reveal") {
      const t = await tenantKey(me.tenant);
      if (!t) return json({ error: "Lusha isn't connected — Settings › Integrations › Lusha.", notConnected: true }, 400);
      const kind = String(p.kind ?? "contacts");
      if (!KINDS.has(kind)) return json({ error: "Unknown kind" }, 400);
      try {
        if (action === "filters") {
          const type = String(p.type ?? "");
          if (!/^[A-Za-z]{2,40}$/.test(type)) return json({ error: "Unknown filter" }, 400);
          const q = clean(p.query);
          const r = await lusha(t.key, `/${kind}/prospecting/filters/${type}${q ? `?query=${encodeURIComponent(q.slice(0, 256))}` : ""}`);
          const raw = Array.isArray(r) ? r : Array.isArray(r?.values) ? r.values : Array.isArray(r?.data) ? r.data : Array.isArray(r?.results) ? r.results : [];
          return json({ values: raw });
        }
        if (action === "prospect") {
          const size = Math.min(100, Math.max(10, Number(p.size) || 25));
          const page = Math.min(1000, Math.max(0, Number(p.page) || 0));
          const filters = p.filters && typeof p.filters === "object" ? p.filters : {};
          const r = await lusha(t.key, `/${kind}/prospecting`, { pagination: { page, size }, filters, options: { includePartialProfiles: true } });
          const rows = Array.isArray(r?.results) ? r.results : Array.isArray(r?.data) ? r.data : [];
          return json({
            results: rows.map(kind === "contacts" ? peekContact : peekCompany).filter(Boolean),
            total: r?.pagination?.total ?? r?.totalResults ?? null, totalDescription: r?.pagination?.totalDescription ?? null,
            page, size, requestId: r?.requestId ?? null, billing: r?.billing ?? null,
          });
        }
        // reveal: the full records (e-mails and phones for people) of up to 100 search results
        const ids = (Array.isArray(p.ids) ? p.ids : []).map((x: unknown) => String(x)).filter(Boolean).slice(0, 100);
        if (!ids.length) return json({ error: "Nothing to reveal" }, 400);
        const body: Record<string, unknown> = { ids };
        if (kind === "contacts" && Array.isArray(p.reveal) && p.reveal.length) body.reveal = p.reveal.filter((x: unknown) => x === "emails" || x === "phones");
        let r = await lusha(t.key, `/${kind}/enrich`, body);
        let rows: any[] = Array.isArray(r?.results) ? r.results : [];
        // an async provider still working: poll its job for up to ~20 s, then keep what we have
        for (let i = 0; i < 8 && r?.job?.id && kind === "contacts"; i++) {
          await new Promise((res) => setTimeout(res, Math.min(5, Math.max(1, Number(r.job.retryAfter) || 2)) * 1000));
          const j = await lusha(t.key, `/contacts/jobs/${encodeURIComponent(r.job.id)}`);
          const more: any[] = Array.isArray(j?.results) ? j.results : Array.isArray(j?.contacts) ? j.contacts : [];
          if (more.length) { const byId = new Map(rows.map((x) => [String(x.id), x])); more.forEach((m) => byId.set(String(m.id), { ...(byId.get(String(m.id)) ?? {}), ...m })); rows = [...byId.values()]; }
          if (j?.status !== "processing") break;
          r = j;
        }
        return json({ results: rows.map((x) => ({ ...(kind === "contacts" ? contactOut(x) : companyOut(x)), id: String(x?.id ?? ""), error: x?.error?.code ?? null })), billing: r?.billing ?? null });
      } catch (e) {
        const status = (e as any).status;
        if (status === 401) await admin.from("connected_accounts").update({ status: "error", last_error: "Lusha didn't accept the API key." }).eq("id", t.id);
        return json({ error: String((e as Error).message ?? e) }, 400);
      }
    }

    // Maya › Prospecting: run a plan now (find + score; reveal within its budget unless find_only), or reveal + import chosen people
    if (action === "prospect_run") {
      const { data: plan } = await admin.from("mk_prospect_plans").select("*").eq("id", String(p.planId ?? "")).eq("tenant_id", me.tenant).maybeSingle();
      if (!plan) return json({ error: "That plan isn't there any more." }, 404);
      const r = await runPlan(plan, me.id, Date.now() + 110_000, !p.findOnly);
      return json({ run: r.run ?? null, error: r.error ?? null });
    }
    if (action === "prospect_reveal") {
      const t = await tenantKey(me.tenant);
      if (!t) return json({ error: "Lusha isn't connected — Settings › Integrations › Lusha.", notConnected: true }, 400);
      const ids = (Array.isArray(p.ids) ? p.ids : []).map((x: unknown) => String(x)).filter(Boolean).slice(0, 300);
      if (!ids.length) return json({ error: "Nothing chosen" }, 400);
      const { data: rows } = await admin.from("mk_prospects").select("*").eq("tenant_id", me.tenant).in("id", ids).in("status", ["found", "revealed"]);
      const list = (rows ?? []) as any[];
      if (!list.length) return json({ error: "They were already revealed or imported." }, 400);
      const planId = String(p.planId ?? list[0].plan_id ?? "");
      const { data: plan } = await admin.from("mk_prospect_plans").select("*").eq("id", planId).eq("tenant_id", me.tenant).maybeSingle();
      if (!plan) return json({ error: "That plan isn't there any more." }, 404);
      const run: any = { tenant_id: me.tenant, plan_id: plan.id, by_user: me.id, looked: 0, fresh: 0, tier_a: 0, tier_b: 0, revealed: 0, imported: 0, credits: 0 };
      try {
        const deadline = Date.now() + 110_000;
        const toReveal = list.filter((x) => x.status === "found");
        if (toReveal.length) await prospectReveal(me.tenant, t.key, toReveal, run, deadline);
        await prospectImport(plan, list, run);
        await admin.from("mk_prospect_runs").insert({ ...run, status: "done", finished_at: new Date().toISOString() });
        return json({ revealed: run.revealed, imported: run.imported, credits: run.credits });
      } catch (e) {
        return json({ error: String((e as Error).message ?? e), revealed: run.revealed, imported: run.imported }, 400);
      }
    }

    if (action === "sync_run") {
      const { data: rule } = await admin.from("lusha_sync_rules").select("*").eq("id", String(p.ruleId ?? "")).eq("tenant_id", me.tenant).maybeSingle();
      if (!rule) return json({ error: "That workflow isn't there any more." }, 404);
      const r = await runRule(rule, me.id, Date.now() + 120_000);
      return json({ run: r.run ?? null, error: r.error ?? null });
    }
    if (action === "sync_apply") {
      const ids = (Array.isArray(p.ids) ? p.ids : []).map((x: unknown) => String(x)).filter(Boolean).slice(0, 2000);
      if (!ids.length) return json({ error: "Nothing chosen" }, 400);
      if (p.dismiss) {
        const { error } = await admin.from("lusha_sync_changes").update({ status: "dismissed", decided_by: me.id, decided_at: new Date().toISOString() }).eq("tenant_id", me.tenant).eq("status", "pending").in("id", ids);
        return json(error ? { error: error.message } : { dismissed: ids.length });
      }
      const r = await applyChanges(me.tenant, ids, me.id);
      return json(r.error ? { error: r.error, applied: r.applied } : { applied: r.applied });
    }

    if (action === "contact" || action === "company") {
      const t = await tenantKey(me.tenant);
      if (!t) return json({ error: "Lusha isn't connected — Settings › Integrations › Lusha.", notConnected: true }, 400);
      try {
        if (action === "contact") {
          const email = clean(p.email), linkedinUrl = clean(p.linkedinUrl), firstName = clean(p.firstName), lastName = clean(p.lastName);
          const companyName = clean(p.companyName), companyDomain = domainOf(p.companyDomain);
          const who: Record<string, string> = {};
          if (email) who.email = email;
          else if (linkedinUrl) who.linkedinUrl = linkedinUrl;
          else if (firstName && lastName && (companyName || companyDomain)) {
            who.firstName = firstName; who.lastName = lastName;
            if (companyName) who.companyName = companyName;
            if (companyDomain) who.companyDomain = companyDomain;
          } else return json({ error: "Lusha needs an e-mail, a LinkedIn profile, or first + last name with the company." }, 400);
          const r = await lusha(t.key, "/contacts/search-and-enrich", { contacts: [{ clientReferenceId: "next", ...who }], options: { includePartialProfiles: true } });
          const hit = (r?.results ?? [])[0];
          const out = contactOut(hit);
          const err = hit?.error;
          return json({ contact: out, found: !!out, reason: err?.code === "COMPLIANCE_RESTRICTED" ? "Lusha can't share this person's data (privacy restriction)." : !out ? "Lusha has no profile for this person." : null,
            billing: r?.billing ?? null });
        }
        const domain = domainOf(p.domain), name = clean(p.name);
        if (!domain && !name) return json({ error: "Lusha needs the company's website or name." }, 400);
        const r = await lusha(t.key, "/companies/search-and-enrich", { companies: [{ clientReferenceId: "next", ...(domain ? { domain } : { name }) }], options: { includePartialProfiles: true } });
        const hit = (r?.results ?? [])[0];
        const out = companyOut(hit);
        return json({ company: out, found: !!out, reason: !out ? "Lusha has no profile for this company." : null, billing: r?.billing ?? null });
      } catch (e) {
        const status = (e as any).status;
        if (status === 401) await admin.from("connected_accounts").update({ status: "error", last_error: "Lusha didn't accept the API key." }).eq("id", t.id);
        return json({ error: String((e as Error).message ?? e) }, 400);
      }
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
