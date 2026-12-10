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
//   (2026-12-06, Base — SQL 187: more sources — Apollo, Hunter, Wikidata, GLEIF; see "More sources" below)
//   src_status       { credits? }                 { lusha, apollo: { connected, credits? }, hunter: { connected, credits? } }
//   src_connect      { provider, apiKey }         checks and stores an Apollo / Hunter key (one per company)
//   src_disconnect   { provider }
//   prospect_companies { planId, want? }          companies from Wikidata / GLEIF / Hunter Discover into the search's targets
//   (2026-12-10, Base — SQL 203: engine v2, see "Engine v2" above prospectFind)
//   prospect_more    (x-cs-cron) the next call of a run whose time ran out with people still to find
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

/* ---------------------------------------------------------------------
   Engine v2 (2026-12-10, Base). Why a search of 1,000 brought ~100: it was ONE Lusha query with every filter at once
   (all roles × the countries × the sizes × every sector word × "has a work e-mail") — a small universe, ~150 people —
   and each run went back to its first page, so it saw the same people again. Now:
     · the search is split into SLICES, most precise first: the target companies (25 at a time, all of them), roles +
       countries + sizes + sector words, then each country on its own without the sector words (they narrow a lot),
       then the departments and senior levels the roles belong to (people whose title nobody wrote down);
     · the roles are widened once by Maya (a cheap model, cached on the search): the same role as people write it —
       local languages, abbreviations, synonyms ("CFO", "Director Financiero", "Diretor Financeiro", "Head of Finance"…);
     · every slice keeps its own page (Lusha's total says when it's done), so the next run goes on where this one stopped;
     · a run counts NEW people, not people looked at: it keeps going until it has the number asked for, and when the
       2½ minutes of one call run out it hands over to the next call (up to 12) — a search of 1,000 can find 1,000.
   --------------------------------------------------------------------- */
const MAX_HOPS = 12;
const hashKey = (x: unknown) => { const s = JSON.stringify(x); let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const uniqCi = (xs: string[]) => { const seen = new Set<string>(); return xs.filter((x) => { const k = norm(x); if (!k || seen.has(k)) return false; seen.add(k); return true; }); };

/** Lusha's values for a contact filter (seniority, departments…), once per instance. */
const FILTER_VALUES = new Map<string, { id: unknown; name: string }[]>();
async function lushaValues(key: string, types: string[]): Promise<{ id: unknown; name: string }[]> {
  for (const type of types) {
    if (FILTER_VALUES.has(type)) { const v = FILTER_VALUES.get(type)!; if (v.length) return v; continue; }
    let out: { id: unknown; name: string }[] = [];
    try {
      const r = await lusha(key, `/contacts/prospecting/filters/${type}`);
      const raw: any[] = Array.isArray(r) ? r : Array.isArray(r?.values) ? r.values : Array.isArray(r?.data) ? r.data : Array.isArray(r?.results) ? r.results : [];
      out = raw.map((x) => (typeof x === "string" ? { id: x, name: x } : { id: x?.id ?? x?.value ?? x?.name, name: String(x?.name ?? x?.value ?? x?.label ?? x?.id ?? "") })).filter((x) => x.id != null && x.name);
    } catch { out = []; }
    FILTER_VALUES.set(type, out);
    if (out.length) return out;
  }
  return [];
}
/** the departments a set of roles belongs to (Lusha's own names) */
const DEP_RE: [RegExp, RegExp][] = [
  [/financ|cfo|controll|contab|account|tesor|treasur|fiscal|tax|audit|consolid/i, /financ|account/i],
  [/sales|ventas|vendas|comercial|business develop|account exec|cro\b/i, /sales|business dev/i],
  [/marketing|cmo\b|brand|growth/i, /marketing/i],
  [/\bit\b|cto\b|cio\b|tecnolog|technolog|engineer|ingenier|desarroll|software|sistemas/i, /engineer|information tech|\bit\b/i],
  [/rrhh|recursos humanos|human res|\bhr\b|people|talent|chro/i, /human|people|\bhr\b/i],
  [/operac|operations|coo\b|logist|supply|compras|procure/i, /operation|logistic|supply|procure/i],
  [/legal|jur[ií]d|abogad|lawyer|counsel|compliance/i, /legal|compliance/i],
];
const SENIOR_LUSHA = /c.?(level|suite)|founder|owner|partner|president|vp|vice|director|head|executive/i;

/** the plan's roles as people actually write them: Maya widens them once (cheap model), kept on the search */
async function expandTitles(plan: any, cursor: Record<string, any>): Promise<string[]> {
  const icp = plan.icp ?? {};
  const base = strs(icp.titles, 30);
  if (!base.length) return [];
  const key = hashKey([base, strs(icp.countries, 20)]);
  if (cursor.xk === key && Array.isArray(cursor.xt)) return uniqCi([...base, ...cursor.xt]).slice(0, 60);
  if (!plan.created_by) return base;
  try {
    const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
    if (!(k as any)?.key) return base;
    const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/ai-gateway`, {
      method: "POST", signal: AbortSignal.timeout(30_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${svc}`, apikey: svc, "x-cs-cron": (k as any).key },
      body: JSON.stringify({ action: "prospect_expand", tenant: plan.tenant_id, user: plan.created_by, titles: base, countries: strs(icp.countries, 20), keywords: strs(icp.keywords, 15) }),
    });
    const b = await r.json().catch(() => ({}));
    if (b?.error || !Array.isArray(b?.titles)) return base;   // AI off / not deployed: the roles as written (tried again next run)
    const xs = uniqCi(strs(b.titles, 60)).filter((t) => !base.some((x) => norm(x) === norm(t)));
    cursor.xk = key; cursor.xt = xs;
    return uniqCi([...base, ...xs]).slice(0, 60);
  } catch { return base; }
}

type Slice = { k: string; filters: any; opts?: Record<string, unknown> };
/** the searches a plan is split into, most precise first (each keeps its own page in the plan's cursor) */
async function slicesOf(plan: any, key: string, titles: string[], domains: string[], point: string | null): Promise<Slice[]> {
  const icp = plan.icp ?? {};
  const countries = strs(icp.countries, 20);
  const sizes = strs(icp.sizes, 7).map((k) => SIZE_SET[k]).filter(Boolean);
  const kw = strs(icp.keywords, 15);
  const pt = point ? { existingDataPoints: [point] } : {};
  const loc = (cs: string[]) => (cs.length ? { locations: cs.map((c) => ({ country: c })) } : {});
  const roles = titles.length ? { jobTitles: titles } : {};
  const out: Slice[] = [];
  const add = (tag: string, filters: any, opts?: Record<string, unknown>) => out.push({ k: `${tag}.${hashKey(filters)}`, filters, opts });
  // 1 · the target companies, 25 at a time — the right roles there, at most 5 a company
  for (let i = 0; i < domains.length; i += 25) add("a", { contacts: { include: { ...roles, ...pt } }, companies: { include: { domains: domains.slice(i, i + 25) } } }, { maxContactsPerCompany: 5 });
  if (!titles.length && !kw.length && !countries.length) return out;
  const co = (withKw: boolean) => { const c: Record<string, unknown> = {}; if (sizes.length) c.sizes = sizes; if (withKw && kw.length) c.keywords = kw; return Object.keys(c).length ? { companies: { include: c } } : {}; };
  // 2 · precise: the roles, the countries, the sizes and the sector words
  if (kw.length) add("k", { contacts: { include: { ...roles, ...loc(countries), ...pt } }, ...co(true) }, { maxContactsPerCompany: 3 });
  // 3 · each country on its own, without the sector words
  for (const c of countries.length ? countries : [""]) add("c", { contacts: { include: { ...roles, ...loc(c ? [c] : []), ...pt } }, ...co(false) }, { maxContactsPerCompany: 3 });
  // 4 · broad: the departments and the senior levels the roles belong to (titles nobody wrote down), per country
  const words = [...titles, ...strs(icp.titles, 30)].join(" ");
  const want = DEP_RE.filter(([re]) => re.test(words)).map(([, lu]) => lu);
  if (want.length) {
    const [deps, sens] = await Promise.all([lushaValues(key, ["departments", "department"]), lushaValues(key, ["seniority", "seniorities", "seniorityIds"])]);
    const dn = deps.filter((d) => want.some((re) => re.test(d.name))).map((d) => d.name).slice(0, 6);
    const sid = sens.filter((s) => SENIOR_LUSHA.test(s.name)).map((s) => Number(s.id)).filter((n) => Number.isFinite(n)).slice(0, 8);
    if (dn.length && sid.length) for (const c of countries.length ? countries : [""]) add("d", { contacts: { include: { departments: dn, seniorityIds: sid, ...loc(c ? [c] : []), ...pt } }, ...co(false) }, { maxContactsPerCompany: 2 });
  }
  return out;
}

/** Looks through the plan's slices (preview, no credits) until `want` NEW people are kept. Returns the cursor and whether
 *  every slice is used up. Each slice goes on from its own page next time. */
async function prospectFind(plan: any, key: string, deadline: number, want: number, run: any, beat: () => Promise<void>) {
  const icp = plan.icp ?? {};
  const cursor = { ...(plan.cursor ?? {}) } as Record<string, any>;
  const { data: accs } = await admin.from("mk_prospect_accounts").select("domain").eq("plan_id", plan.id).eq("status", "target").not("domain", "is", null).order("created_at").limit(600);
  const domains = [...new Set(((accs ?? []) as any[]).map((a) => String(a.domain).toLowerCase().replace(/^www\./, "")).filter(Boolean))];
  const targets = new Set(domains);
  const point = await emailPointOf(key);
  const titles = await expandTitles(plan, cursor);
  const scoreIcp = { ...icp, titles: titles.length ? titles : strs(icp.titles, 30) };
  const slices = await slicesOf(plan, key, titles, domains, point);
  // the pages: one per slice; old slices (the search changed) are dropped
  const pages: Record<string, number> = {};
  for (const s of slices) pages[s.k] = Number((cursor.pg ?? {})[s.k] ?? 0);
  // everything used up: start again from the top at most once a week (new people come into Lusha all the time)
  if (slices.length && slices.every((s) => pages[s.k] < 0) && Date.now() / 1000 - Number(cursor.wrap ?? 0) > 7 * 86400) {
    for (const s of slices) pages[s.k] = 0;
    cursor.wrap = Math.floor(Date.now() / 1000);
  }
  const size = 100;
  let looked = 0, fresh = 0, a = 0, b = 0, lastBeat = Date.now(), got = 0, saw = 0;
  const handle = async (rows: any[]) => {
    if (!rows.length) return;
    const ids = rows.map((r) => String(r.id)).filter(Boolean);
    const { data: had } = await admin.from("mk_prospects").select("source_id").eq("tenant_id", plan.tenant_id).eq("source", "lusha").in("source_id", ids);
    const seen = new Set(((had ?? []) as any[]).map((x) => x.source_id));
    const lis = rows.filter((r) => !seen.has(String(r.id))).map((r) => liKey(r.socialLinks?.linkedin)).filter(Boolean);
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
      const sc = scorePerson({ ...p, canReveal: r.canReveal ?? p.canReveal }, scoreIcp, targets);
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
      fresh += out.length; got += out.length;
    }
  };
  /** one page of a slice; false when the slice is used up */
  const page = async (s: Slice): Promise<void> => {
    const pg = pages[s.k];
    const body = (f: any) => ({ pagination: { page: pg, size }, filters: f, options: { includePartialProfiles: true, ...(s.opts ?? {}) } });
    let r: any;
    try { r = await lusha(key, "/contacts/prospecting", body(s.filters)); }
    catch (e) {
      const st = (e as any).status;
      if (st !== 400) throw e;
      // a filter or an option this account can't use: once without the options and the e-mail data point
      const f = JSON.parse(JSON.stringify(s.filters));
      if (f?.contacts?.include) { delete f.contacts.include.existingDataPoints; if (Array.isArray(f.contacts.include.jobTitles)) f.contacts.include.jobTitles = f.contacts.include.jobTitles.slice(0, 20); }
      s.filters = f; s.opts = {};   // the rest of this run uses what Lusha took
      try { r = await lusha(key, "/contacts/prospecting", { pagination: { page: pg, size }, filters: f, options: { includePartialProfiles: true } }); }
      catch (e2) { if ((e2 as any).status === 400) { pages[s.k] = -1; return; } throw e2; }   // Lusha doesn't take this slice: skip it for good
    }
    const rows: any[] = Array.isArray(r?.results) ? r.results : Array.isArray(r?.data) ? r.data : [];
    const total = Number(r?.pagination?.total ?? r?.totalResults ?? NaN);
    looked += rows.length; saw += rows.length;
    await handle(rows);
    const next = pg + 1;
    pages[s.k] = rows.length < size || (Number.isFinite(total) && next * size >= total) || next > 1000 ? -1 : next;
  };
  const time = () => Date.now() < deadline - 20_000;
  outer: for (const s of slices) {
    while (pages[s.k] >= 0) {
      if (got >= want || !time() || saw > Math.max(2000, want * 25)) break outer;
      await page(s);
      if (Date.now() - lastBeat > 12_000) { lastBeat = Date.now(); run.looked += looked; run.fresh += fresh; run.tier_a += a; run.tier_b += b; looked = fresh = a = b = 0; await beat(); }
    }
  }
  run.looked += looked; run.fresh += fresh; run.tier_a += a; run.tier_b += b;
  cursor.pg = pages;
  delete cursor.page; delete cursor.acc;   // the old single cursor
  return { cursor, exhausted: !!slices.length && slices.every((s) => pages[s.k] < 0), slices: slices.length, got, timeUp: !time() };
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
  let todo = rows.filter((r) => r.email && r.status === "revealed");
  if (!todo.length) return 0;
  {
    const g = await crmGuard(tenant, [...new Set(todo.map((r) => domOf(r.company_domain)).filter(Boolean))] as string[], [], todo.map((r) => r.email));
    const out = todo.filter((r) => isGenericBox(r.email) || g.stop.has(String(r.email).toLowerCase()) || g.customer.has(domOf(r.company_domain)));
    if (out.length) {
      for (const r of out) await admin.from("mk_prospects").update({ status: "skipped", reasons: [isGenericBox(r.email) ? "Generic mailbox" : g.stop.has(String(r.email).toLowerCase()) ? "Unsubscribed or bounced" : "Already a customer", ...((r.reasons ?? []) as string[])] }).eq("id", r.id);
      const skip = new Set(out.map((r) => r.id));
      todo = todo.filter((r) => !skip.has(r.id));
      if (!todo.length) return 0;
    }
  }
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

/* =====================================================================
   (2026-12-06, Base — SQL 187) More sources for Maya › Find people. A plan's `sources` says where it looks:
     people:    lusha (above) · apollo (People API Search: free to look; /people/bulk_match reveals, Apollo credits)
                · hunter (Domain Search at the target companies: people come with their e-mail, 1 Hunter credit per company)
     companies: web (ai-gateway mk_prospect_web, from the app) · wikidata (SPARQL, free) · gleif (the LEI register, free)
                · hunter (Discover, free)
   Apollo and Hunter: one API key per company, like Lusha (connected_accounts provider 'apollo' / 'hunter', the key in
   connected_account_tokens), checked and stored here (src_status / src_connect / src_disconnect), never sent back.
   ===================================================================== */
type SrcProv = "apollo" | "hunter";
const SRC_NAME: Record<SrcProv, string> = { apollo: "Apollo", hunter: "Hunter" };
const PEOPLE_SRC = ["lusha", "apollo", "hunter"];
const sourcesOf = (plan: any): Set<string> => new Set((Array.isArray(plan?.sources) && plan.sources.length ? plan.sources : ["lusha", "web"]).map((x: unknown) => String(x)));

async function srcKey(tenant: string, prov: SrcProv): Promise<{ id: string; key: string } | null> {
  const { data: accs } = await admin.from("connected_accounts").select("id").eq("tenant_id", tenant).eq("provider", prov).order("updated_at", { ascending: false }).limit(1);
  const acc = (accs ?? [])[0] as any;
  if (!acc) return null;
  const { data: t } = await admin.from("connected_account_tokens").select("access_token").eq("account_id", acc.id).maybeSingle();
  const key = (t as any)?.access_token;
  return key ? { id: acc.id, key } : null;
}

async function apollo(key: string, path: string, body?: unknown): Promise<any> {
  const res = await fetch(`https://api.apollo.io/api/v1${path}`, {
    method: body ? "POST" : "GET",
    headers: { "X-Api-Key": key, "Content-Type": "application/json", Accept: "application/json", "Cache-Control": "no-cache" },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { /* not json */ }
  if (!res.ok) {
    const why = res.status === 401 ? "Apollo didn't accept the API key."
      : res.status === 403 ? "This Apollo plan or key can't use that part of the API (People Search needs an API key with access to it)."
      : res.status === 422 ? `Apollo: ${data?.error ?? "not enough credits or a wrong filter"}`
      : res.status === 429 ? "Apollo's rate limit was reached — try again in a minute."
      : (data?.error ? `Apollo: ${data.error}` : `Apollo answered ${res.status}.`);
    const e = new Error(why) as Error & { status?: number }; e.status = res.status; throw e;
  }
  return data;
}
async function hunter(key: string, path: string, params: Record<string, string> = {}, body?: unknown): Promise<any> {
  const q = new URLSearchParams({ ...params, api_key: key });
  const res = await fetch(`https://api.hunter.io/v2${path}?${q}`, {
    method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { /* not json */ }
  if (!res.ok) {
    const det = data?.errors?.[0]?.details ?? data?.errors?.[0]?.id ?? null;
    const why = res.status === 401 ? "Hunter didn't accept the API key."
      : res.status === 429 ? "Hunter's limit was reached (requests or monthly credits)."
      : res.status === 403 ? `Hunter refused it${det ? `: ${det}` : ""} (plan limit?).`
      : det ? `Hunter: ${det}` : `Hunter answered ${res.status}.`;
    const e = new Error(why) as Error & { status?: number }; e.status = res.status; throw e;
  }
  return data;
}
/** Is the key good? (and the credits, when the source says) */
async function srcCheck(prov: SrcProv, key: string): Promise<{ credits?: { total: number; used: number; remaining: number } | null; error?: string }> {
  try {
    if (prov === "apollo") {
      const r = await apollo(key, "/auth/health");
      if (r && r.is_logged_in === false) return { error: "Apollo didn't accept the API key." };
      return { credits: null };
    }
    const r = await hunter(key, "/account");
    const s = r?.data?.requests?.credits ?? r?.data?.requests?.searches ?? null;
    return { credits: s ? { total: Number(s.available ?? 0), used: Number(s.used ?? 0), remaining: Math.max(0, Number(s.available ?? 0) - Number(s.used ?? 0)) } : null };
  } catch (e) { return { error: String((e as Error).message ?? e) }; }
}

/** country names (the plan's, in English) ⇄ ISO-2 */
const ISO2 = (() => {
  const m = new Map<string, string>();
  try {
    const dn = new Intl.DisplayNames(["en"], { type: "region" });
    for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
      const cc = String.fromCharCode(a, b);
      const n = dn.of(cc);
      if (n && n !== cc) m.set(norm(n), cc);
    }
  } catch { /* no Intl regions */ }
  m.set("uk", "GB"); m.set("united kingdom", "GB"); m.set("usa", "US"); m.set("united states", "US");
  return m;
})();
const isoOf = (c: unknown) => { const s = String(c ?? "").trim(); return /^[A-Za-z]{2}$/.test(s) ? s.toUpperCase() : ISO2.get(norm(s)) ?? null; };

/** Normalised people from any source → mk_prospects (scored, the new ones only, never a person twice). */
type PersonIn = {
  source: "apollo" | "hunter"; source_id: string; first_name: string | null; last_name: string | null; title: string | null; seniority: string | null; departments: string[];
  country: string | null; city: string | null; linkedin: string | null; company_name: string | null; company_domain: string | null; company_industry: string | null;
  has_email: boolean; email_verified: boolean; has_phone: boolean; email?: string | null; credits?: number;
};
/* ---------------------------------------------------------------------
   The CRM's guard (2026-12-07): nobody already known, nobody who said no.
   · customers: people at a company the CRM marks as a client / customer / key account (by website domain)
   · in the CRM: the same LinkedIn, or the same name with an e-mail at the same domain
   · unsubscribed / bounced / opted out anywhere (marketing_unsubscribes, marketing_sends.bounced_at, contacts.marketing_opt_out)
   · generic mailboxes (info@, sales@ …) — never revealed, imported or written to
   --------------------------------------------------------------------- */
const GENERIC_BOX = /^(info|informacion|información|contact|contacto|hello|hola|admin|administracion|administración|office|oficina|sales|ventas|comercial|marketing|rrhh|hr|jobs|empleo|careers|support|soporte|help|ayuda|noreply|no-reply|webmaster|postmaster|accounts|facturacion|facturación|billing|reception|recepcion|recepción|general|mail|correo|team|equipo)[0-9._-]*@/i;
const isGenericBox = (e: string | null | undefined) => !!e && GENERIC_BOX.test(e.trim());
const CUSTOMER_REL = /client|customer|cliente|key account/i;
const domOf = (v: unknown) => String(v ?? "").toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:@\s]/)[0];
async function crmGuard(tenant: string, doms: string[], lis: string[], emails: string[]) {
  const customer = new Set<string>(), nameDom = new Map<string, string>(), li = new Map<string, string>(), stop = new Set<string>();
  for (let i = 0; i < doms.length; i += 40) {
    const part = doms.slice(i, i + 40);
    const { data: cos } = await admin.from("companies").select("website, relationship").eq("tenant_id", tenant).or(part.map((d) => `website.ilike.%${d}%`).join(","));
    ((cos ?? []) as any[]).forEach((c) => { const d = domOf(c.website); if (d && CUSTOMER_REL.test(JSON.stringify(c.relationship ?? ""))) customer.add(d); });
    const { data: cs } = await admin.from("contacts").select("id, first_name, last_name, email").eq("tenant_id", tenant).or(part.map((d) => `email.ilike.%@${d}`).join(","));
    ((cs ?? []) as any[]).forEach((c) => { const d = domOf(String(c.email ?? "").split("@")[1]); if (d) nameDom.set(`${norm(`${c.first_name ?? ""} ${c.last_name ?? ""}`)}@${d}`, c.id); });
  }
  const keys = [...new Set(lis.map(liKey).filter(Boolean))];
  for (let i = 0; i < keys.length; i += 40) {
    const { data } = await admin.from("contacts").select("id, linkedin").eq("tenant_id", tenant).or(keys.slice(i, i + 40).map((k) => `linkedin.ilike.%${k.split("/").filter(Boolean).pop()}%`).join(","));
    ((data ?? []) as any[]).forEach((c) => { const k = liKey(c.linkedin); if (k) li.set(k, c.id); });
  }
  const ems = [...new Set(emails.map((e) => e.toLowerCase()).filter(Boolean))];
  for (let i = 0; i < ems.length; i += 200) {
    const part = ems.slice(i, i + 200);
    const [u, b, o] = await Promise.all([
      admin.from("marketing_unsubscribes").select("email").eq("tenant_id", tenant).in("email", part),
      admin.from("marketing_sends").select("email").eq("tenant_id", tenant).in("email", part).not("bounced_at", "is", null),
      admin.from("contacts").select("email").eq("tenant_id", tenant).in("email", part).eq("marketing_opt_out", true),
    ]);
    for (const r of [...((u.data ?? []) as any[]), ...((b.data ?? []) as any[]), ...((o.data ?? []) as any[])]) stop.add(String(r.email).toLowerCase());
  }
  return { customer, nameDom, li, stop };
}

async function storePeople(plan: any, xs: PersonIn[], targets: Set<string>, run: any): Promise<any[]> {
  if (!xs.length) return [];
  const icp = plan.icp ?? {};
  // already seen from the same source
  const { data: had } = await admin.from("mk_prospects").select("source, source_id").eq("tenant_id", plan.tenant_id).in("source", [...new Set(xs.map((x) => x.source))]).in("source_id", xs.map((x) => x.source_id));
  const seen = new Set(((had ?? []) as any[]).map((r) => `${r.source}:${r.source_id}`));
  // the same person from another source: same LinkedIn, or the same name at the same company
  const doms = [...new Set(xs.map((x) => x.company_domain).filter(Boolean))] as string[];
  const same = new Set<string>();
  for (let i = 0; i < doms.length; i += 100) {
    const { data } = await admin.from("mk_prospects").select("first_name, last_name, company_domain, linkedin").eq("tenant_id", plan.tenant_id).in("company_domain", doms.slice(i, i + 100));
    ((data ?? []) as any[]).forEach((r) => { same.add(`n:${norm(`${r.first_name ?? ""} ${r.last_name ?? ""}`)}@${r.company_domain}`); if (r.linkedin) same.add(`l:${liKey(r.linkedin)}`); });
  }
  // already in the CRM: by e-mail (Hunter gives it) or LinkedIn
  const emails = xs.map((x) => (x.email ?? "").toLowerCase()).filter(Boolean);
  const inCrm = new Set<string>();
  for (let i = 0; i < emails.length; i += 200) {
    const { data } = await admin.from("contacts").select("email").eq("tenant_id", plan.tenant_id).in("email", emails.slice(i, i + 200));
    ((data ?? []) as any[]).forEach((c) => inCrm.add(String(c.email).toLowerCase()));
  }
  const guard = await crmGuard(plan.tenant_id, doms, xs.map((x) => x.linkedin ?? "").filter(Boolean), emails);
  const out: any[] = [];
  for (const x of xs) {
    if (!x.source_id || seen.has(`${x.source}:${x.source_id}`)) continue;
    const nk = `n:${norm(`${x.first_name ?? ""} ${x.last_name ?? ""}`)}@${x.company_domain}`;
    if ((x.company_domain && same.has(nk)) || (x.linkedin && same.has(`l:${liKey(x.linkedin)}`))) continue;
    same.add(nk); if (x.linkedin) same.add(`l:${liKey(x.linkedin)}`);
    const sc = scorePerson({
      jobTitle: x.title, seniority: x.seniority, departments: x.departments, country: x.country, countryIso2: isoOf(x.country),
      has: [x.has_email ? "emails" : "", x.has_phone ? "phones" : ""].filter(Boolean),
      canReveal: x.has_email ? [{ field: "emails", availability: x.email_verified ? "verified" : "" }] : null,
      company: { domain: x.company_domain, industry: x.company_industry },
    }, icp, targets);
    const email = (x.email ?? "").toLowerCase() || null;
    // the guard: a customer's people and people who said no are kept (so they're never paid for again) but skipped;
    // someone already in the CRM is marked so, with the contact
    const dom = domOf(x.company_domain);
    const crmId = (x.linkedin && guard.li.get(liKey(x.linkedin))) || (dom && guard.nameDom.get(`${norm(`${x.first_name ?? ""} ${x.last_name ?? ""}`)}@${dom}`)) || null;
    const why = dom && guard.customer.has(dom) ? "Already a customer" : email && guard.stop.has(email) ? "Unsubscribed or bounced" : isGenericBox(email) ? "Generic mailbox" : null;
    if (why) sc.reasons = [why, ...sc.reasons];
    else if (crmId) sc.reasons = ["Already in the CRM", ...sc.reasons];
    out.push({
      tenant_id: plan.tenant_id, plan_id: plan.id, source: x.source, source_id: x.source_id,
      first_name: x.first_name, last_name: x.last_name, title: x.title, seniority: x.seniority, departments: x.departments ?? [],
      country: isoOf(x.country) ?? x.country, city: x.city, linkedin: x.linkedin ? liUrl(x.linkedin) : null,
      company_name: x.company_name, company_domain: x.company_domain, company_industry: x.company_industry,
      has_email: sc.hasEmail || !!email, email_verified: sc.verified || x.email_verified, has_phone: sc.hasPhone, score: sc.score, tier: sc.tier, reasons: sc.reasons,
      status: why ? "skipped" : crmId || (email && inCrm.has(email)) ? "in_crm" : email ? "revealed" : "found", email, credits: x.credits ?? 0, ...(email ? { revealed_at: new Date().toISOString() } : {}),
      ...(crmId && !why ? { contact_id: crmId } : {}),
    });
    if (sc.tier === "A") run.tier_a++; else if (sc.tier === "B") run.tier_b++;
  }
  if (out.length) {
    const { data, error } = await admin.from("mk_prospects").upsert(out, { onConflict: "tenant_id,source,source_id", ignoreDuplicates: true }).select("*");
    if (error) throw new Error(error.message);
    run.fresh += out.length;
    return (data ?? []) as any[];
  }
  return [];
}

/** Apollo's people search (free to look): first at the target companies, then by roles / countries / sizes / words. */
async function apolloFind(plan: any, key: string, deadline: number, limit: number, run: any, targets: Set<string>, cursor: Record<string, number>) {
  const icp = plan.icp ?? {};
  const base: any = { per_page: 100 };   // a fixed page, so the saved page stays the same place (engine v2)
  const titles = strs(icp.titles, 30); if (titles.length) base.person_titles = titles;
  const countries = strs(icp.countries, 20); if (countries.length) base.person_locations = countries;
  const sizes = strs(icp.sizes, 7).map((k) => SIZE_SET[k]).filter(Boolean).map((s) => `${s.min},${Math.min(s.max, 1000000)}`);
  if (sizes.length) base.organization_num_employees_ranges = sizes;
  const kw = strs(icp.keywords, 15); if (kw.length) base.q_organization_keyword_tags = kw;
  const map = (p: any): PersonIn => {
    const o = p.organization ?? {};
    const dom = domainOf(o.primary_domain ?? o.website_url ?? p.organization_domain ?? null) ?? null;
    return {
      source: "apollo", source_id: String(p.id ?? ""), first_name: p.first_name ?? null, last_name: p.last_name ?? p.last_name_obfuscated ?? null,
      title: p.title ?? p.headline ?? null, seniority: p.seniority ?? null, departments: Array.isArray(p.departments) ? p.departments : [],
      country: p.country ?? null, city: p.city ?? null, linkedin: p.linkedin_url ?? null,
      company_name: o.name ?? p.organization_name ?? null, company_domain: dom, company_industry: o.industry ?? null,
      has_email: p.has_email === true || !!p.email_status || !!p.email, email_verified: /verified/i.test(String(p.email_status ?? "")), has_phone: !!p.has_direct_phone && p.has_direct_phone !== "No",
    };
  };
  const ask = async (body: any) => {
    const r = await apollo(key, "/mixed_people/api_search", body);
    const ps: any[] = Array.isArray(r?.people) ? r.people : Array.isArray(r?.contacts) ? r.contacts : [];
    run.looked += ps.length;
    await storePeople(plan, ps.map(map), targets, run);
    return ps.length;
  };
  const doms = [...targets];
  if (doms.length && Date.now() < deadline - 25_000) {
    const at = (cursor.apollo_acc ?? 0) % doms.length;
    await ask({ ...base, q_organization_domains_list: doms.slice(at, at + 40), page: 1 });
    cursor.apollo_acc = at + 40 >= doms.length ? 0 : at + 40;
  }
  if (titles.length || kw.length || countries.length) {
    // engine v2: until `limit` NEW people (not people looked at), each page going on from the last run
    let page = cursor.apollo ?? 1, got = 0;
    const f0 = run.fresh;
    while (run.fresh - f0 < limit && got < Math.max(2000, limit * 25) && Date.now() < deadline - 25_000) {
      const n = await ask({ ...base, page });
      got += n;
      if (n < base.per_page) { page = 1; break; }
      page += 1; if (page > 500) { page = 1; break; }
    }
    cursor.apollo = page;
  }
}
/** Apollo reveal: the work e-mails of the chosen people (Apollo credits). */
async function apolloReveal(tenant: string, key: string, rows: any[], run: any, deadline: number) {
  let got = 0;
  for (let i = 0; i < rows.length && Date.now() < deadline - 15_000; i += 10) {
    const part = rows.slice(i, i + 10);
    const r = await apollo(key, "/people/bulk_match", { details: part.map((x) => ({ id: x.source_id })), reveal_personal_emails: false });
    const ms: any[] = Array.isArray(r?.matches) ? r.matches : [];
    const by = new Map(ms.filter(Boolean).map((m) => [String(m.id ?? ""), m]));
    const now = new Date().toISOString();
    for (const p of part) {
      const m = by.get(String(p.source_id));
      const email = m?.email && !/email_not_unlocked|domain\.com$/i.test(m.email) ? String(m.email).toLowerCase() : null;
      const patch: Record<string, unknown> = email
        ? { status: "revealed", email, revealed_at: now, credits: 1, first_name: m.first_name ?? p.first_name, last_name: m.last_name ?? p.last_name, title: m.title ?? p.title, linkedin: m.linkedin_url ? liUrl(m.linkedin_url) : p.linkedin, city: m.city ?? p.city, country: isoOf(m.country) ?? p.country, email_verified: /verified/i.test(String(m.email_status ?? "")) }
        : { status: "no_data", revealed_at: now };
      await admin.from("mk_prospects").update(patch).eq("id", p.id).eq("tenant_id", tenant);
      if (email) { got++; Object.assign(p, patch); }
    }
  }
  run.revealed += got; run.credits += got;
  return got;
}
/** Hunter's Domain Search at target companies not searched yet: people with their e-mail (1 Hunter credit per company). */
async function hunterPeople(plan: any, key: string, deadline: number, maxDomains: number, run: any, targets: Set<string>, cursor: Record<string, number>): Promise<any[]> {
  const doms = [...targets];
  if (!doms.length || maxDomains <= 0) return [];
  const made: any[] = [];
  let at = (cursor.hunter ?? 0) % doms.length, n = 0;
  while (n < Math.min(maxDomains, doms.length) && Date.now() < deadline - 20_000) {
    const dom = doms[at];
    at = (at + 1) % doms.length; n++;
    let r: any;
    try { r = await hunter(key, "/domain-search", { domain: dom, limit: "10", type: "personal", seniority: "senior,executive" }); }
    catch (e) { if ((e as any).status === 429 || (e as any).status === 401) throw e; continue; }
    const d = r?.data ?? {};
    const es: any[] = Array.isArray(d.emails) ? d.emails : [];
    run.looked += es.length;
    const xs: PersonIn[] = es.filter((x) => x?.value).map((x, k) => ({
      source: "hunter", source_id: String(x.value).toLowerCase(), first_name: x.first_name ?? null, last_name: x.last_name ?? null, title: x.position ?? null, seniority: x.seniority ?? null,
      departments: x.department ? [x.department] : [], country: d.country ?? null, city: d.city ?? null, linkedin: x.linkedin ?? null,
      company_name: d.organization ?? null, company_domain: dom, company_industry: d.industry ?? null,
      has_email: true, email_verified: x.verification?.status === "valid" || Number(x.confidence ?? 0) >= 90, has_phone: !!x.phone_number, email: String(x.value), credits: k === 0 ? 1 : 0,
    }));
    if (!xs.length) continue;
    made.push(...await storePeople(plan, xs, targets, run));
    run.credits += 1;
  }
  cursor.hunter = at;
  run.revealed += made.length;
  return made;
}

/** Companies from the free sources (Wikidata, GLEIF, Hunter Discover) → mk_prospect_accounts (targets). */
/** websites for the search's GLEIF companies without one: their LEI (in source_url / why) → Wikidata P1278 → P856 */
async function gleifSites(planId: string, deadline: number): Promise<number> {
  const { data } = await admin.from("mk_prospect_accounts").select("id, why, source_url").eq("plan_id", planId).eq("source", "gleif").is("domain", null).limit(200);
  const rows = ((data ?? []) as any[]).map((a) => ({ id: a.id, lei: (String(a.source_url ?? "").match(/[A-Z0-9]{20}/) ?? String(a.why ?? "").match(/[A-Z0-9]{20}/) ?? [null])[0] })).filter((a) => a.lei);
  let n = 0;
  for (let i = 0; i < rows.length && Date.now() < deadline - 15_000; i += 80) {
    const part = rows.slice(i, i + 80);
    const q = `SELECT ?lei ?website WHERE { VALUES ?lei { ${part.map((r) => `"${r.lei}"`).join(" ")} } ?item wdt:P1278 ?lei ; wdt:P856 ?website . }`;
    const res = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { headers: { Accept: "application/sparql-results+json", "User-Agent": "NextCRM-Prospecting/1.0 (https://nextcrm.app; marketing)" }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) break;
    const site = new Map<string, string>();
    for (const x of ((await res.json())?.results?.bindings ?? []) as any[]) { const d = domainOf(x.website?.value); if (d && !site.has(x.lei.value)) site.set(x.lei.value, d); }
    for (const r of part) { const d = site.get(r.lei!); if (d) { await admin.from("mk_prospect_accounts").update({ domain: d, verified: true }).eq("id", r.id); n++; } }
  }
  return n;
}

async function prospectCompanies(plan: any, srcs: Set<string>, hunterKey: string | null, deadline: number, want = 40): Promise<{ added: number; by: Record<string, number>; errors: string[] }> {
  const icp = plan.icp ?? {};
  const isos = strs(icp.countries, 20).map(isoOf).filter(Boolean) as string[];
  const kw = strs(icp.keywords, 15).map(norm).filter(Boolean);
  const sizes = strs(icp.sizes, 7).map((k) => SIZE_SET[k]).filter(Boolean);
  const cursor = { ...(plan.cursor ?? {}) } as Record<string, number>;
  const { data: had } = await admin.from("mk_prospect_accounts").select("domain, name").eq("plan_id", plan.id).limit(5000);
  const haveDom = new Set(((had ?? []) as any[]).map((a) => String(a.domain ?? "").toLowerCase()).filter(Boolean));
  const haveName = new Set(((had ?? []) as any[]).map((a) => coKey(a.name)).filter(Boolean));
  const by: Record<string, number> = {}; const errors: string[] = [];
  const put = async (src: string, rows: any[]) => {
    const fresh = rows.filter((a) => a.name && (a.domain ? !haveDom.has(a.domain) : !haveName.has(coKey(a.name)))).slice(0, want);
    fresh.forEach((a) => { if (a.domain) haveDom.add(a.domain); haveName.add(coKey(a.name)); });
    if (!fresh.length) { by[src] = 0; return; }
    const { error } = await admin.from("mk_prospect_accounts").insert(fresh.map((a) => ({ tenant_id: plan.tenant_id, plan_id: plan.id, source: src, status: "target", verified: !!a.domain, ...a })));
    if (error) { errors.push(`${src}: ${error.message}`); by[src] = 0; } else by[src] = fresh.length;
  };
  const sizeOk = (n: number | null) => n == null || !sizes.length || sizes.some((s) => n >= s.min && n <= s.max);
  if (srcs.has("wikidata") && Date.now() < deadline - 30_000) {
    try {
      // light on purpose (the old one, with the label service and company types, timed out every time): companies of the
      // countries with a website and a head count inside the sizes asked for; names in the country's language, else English
      const cc = (isos.length ? isos : ["ES"]).slice(0, 6).map((c) => `"${c}"`).join(" ");
      const off = cursor.wikidata ?? 0;
      const lo = sizes.length ? Math.min(...sizes.map((s) => s.min)) : 50, hi = sizes.length ? Math.max(...sizes.map((s) => s.max)) : 10_000_000;
      const q = `SELECT ?item ?name ?website ?employees ?cc ?indName WHERE {
  VALUES ?cc { ${cc} } ?country wdt:P297 ?cc .
  ?item wdt:P17 ?country ; wdt:P1128 ?employees ; wdt:P856 ?website .
  FILTER(?employees >= ${lo} && ?employees <= ${hi})
  ?item rdfs:label ?name . FILTER(LANG(?name) IN ("es", "pt", "en", "da", "fr", "de", "it"))
  OPTIONAL { ?item wdt:P452 ?ind . ?ind rdfs:label ?indName . FILTER(LANG(?indName) = "es") }
} LIMIT 400 OFFSET ${off}`;
      const res = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { headers: { Accept: "application/sparql-results+json", "User-Agent": "NextCRM-Prospecting/1.0 (https://nextcrm.app; marketing)" }, signal: AbortSignal.timeout(50_000) });
      if (!res.ok) throw new Error(`Wikidata answered ${res.status}`);
      const raw = (await res.json())?.results?.bindings ?? [];
      cursor.wikidata = raw.length < 400 ? 0 : off + 400;
      // one row per company (a label per language): the Spanish / Portuguese name first
      const best = new Map<string, any>();
      const rank = (l: string) => ["es", "pt", "da", "en", "fr", "de", "it"].indexOf(l);
      for (const x of raw as any[]) { const id = x.item?.value; const l = x.name?.["xml:lang"] ?? "en"; const o = best.get(id); if (!o || rank(l) < rank(o.name?.["xml:lang"] ?? "en")) best.set(id, x); }
      const b = [...best.values()];
      const rows = (b as any[]).map((x) => ({
        name: x.name?.value ?? null, domain: domainOf(x.website?.value) ?? null, country: x.cc?.value ?? null, city: null,
        sector: x.indName?.value ?? null, size: x.employees?.value ? String(Math.round(Number(x.employees.value))) : null,
        why: "Wikidata", source_url: x.item?.value ?? null, emp: x.employees?.value ? Number(x.employees.value) : null,
      })).filter((a) => a.domain && !/^Q\d+$/.test(a.name ?? "") && sizeOk(a.emp) && (!kw.length || kw.some((k) => norm(`${a.sector ?? ""} ${a.name}`).includes(k))))
        .map(({ emp, ...a }) => a);
      await put("wikidata", rows);
    } catch (e) { errors.push(`Wikidata: ${String((e as Error).message ?? e)}`); }
  }
  if (srcs.has("gleif") && Date.now() < deadline - 25_000) {
    try {
      const rows: any[] = [];
      for (const c of (isos.length ? isos : ["ES"]).slice(0, 4)) {
        for (const k of (kw.length ? kw : [""]).slice(0, 4)) {
          const page = ((cursor[`gleif_${c}_${k}`] ?? 0) % 50) + 1;
          const q = new URLSearchParams({ "filter[entity.legalAddress.country]": c, "filter[entity.status]": "ACTIVE", "filter[entity.category]": "GENERAL", "page[size]": "50", "page[number]": String(page) });
          if (k) q.set("filter[fulltext]", k);
          const res = await fetch(`https://api.gleif.org/api/v1/lei-records?${q}`, { headers: { Accept: "application/vnd.api+json" }, signal: AbortSignal.timeout(25_000) });
          if (!res.ok) throw new Error(`GLEIF answered ${res.status}`);
          const d = (await res.json())?.data ?? [];
          cursor[`gleif_${c}_${k}`] = d.length < 50 ? 0 : page;
          (d as any[]).forEach((x) => { const e = x.attributes?.entity ?? {}; rows.push({ name: e.legalName?.name ?? null, domain: null, country: e.legalAddress?.country ?? c, city: e.legalAddress?.city ?? null, sector: null, size: null, why: `Official register (LEI ${x.attributes?.lei ?? x.id})`, source_url: `https://search.gleif.org/#/record/${x.attributes?.lei ?? x.id}` }); });
          if (Date.now() > deadline - 25_000) break;
        }
      }
      await put("gleif", rows);
    } catch (e) { errors.push(`GLEIF: ${String((e as Error).message ?? e)}`); }
  }
  // GLEIF gives no websites, and without one nobody can look for their people: the LEI in Wikidata often has it
  if (Date.now() < deadline - 20_000) {
    try { by.websites = await gleifSites(plan.id, deadline); } catch (e) { errors.push(`Websites: ${String((e as Error).message ?? e)}`); }
  }
  if (srcs.has("hunter") && hunterKey && Date.now() < deadline - 25_000) {
    try {
      const words = [kw.length ? kw.slice(0, 4).join(", ") : "", isos.length ? `in ${strs(icp.countries, 4).join(", ")}` : "", sizes.length ? `with ${strs(icp.sizes, 4).join(" or ")} employees` : ""].filter(Boolean).join(" ");
      const r = await hunter(hunterKey, "/discover", {}, { query: `Companies ${words}`.trim() });
      const d: any[] = Array.isArray(r?.data) ? r.data : [];
      await put("hunter", d.map((x) => ({ name: x.organization ?? x.name ?? x.domain ?? null, domain: domainOf(x.domain) ?? null, country: x.country ?? null, city: x.city ?? null, sector: x.industry ?? null, size: x.headcount ?? null, why: "Hunter Discover", source_url: null })).filter((a) => a.domain));
    } catch (e) { errors.push(`Hunter: ${String((e as Error).message ?? e)}`); }
  }
  await admin.from("mk_prospect_plans").update({ cursor: { ...(plan.cursor ?? {}), ...cursor } }).eq("id", plan.id);
  plan.cursor = { ...(plan.cursor ?? {}), ...cursor };
  return { added: Object.values(by).reduce((s, n) => s + n, 0), by, errors };
}

/** One run of a plan: find (free) → reveal the best within the month's budget → import. `reveal` = also spend credits. */
/** Maya on the web, for a scheduled search (no one signed in): the AI gateway's server job, the company's AI allowance applies */
async function webCompanies(plan: any, ms: number): Promise<string | null> {
  try {
    const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
    if (!(k as any)?.key) return null;
    const [{ data: have }, { data: tn }] = await Promise.all([
      admin.from("mk_prospect_accounts").select("domain").eq("plan_id", plan.id).not("domain", "is", null).limit(400),
      admin.from("tenants").select("name").eq("id", plan.tenant_id).maybeSingle(),
    ]);
    const { data: ab } = await admin.from("company_about").select("website, about, customers").eq("tenant_id", plan.tenant_id).maybeSingle();
    const exclude = ((have ?? []) as any[]).map((a) => String(a.domain).toLowerCase());
    const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), ms);
    const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/ai-gateway`, {
      method: "POST", signal: ac.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${svc}`, apikey: svc, "x-cs-cron": (k as any).key },
      body: JSON.stringify({ action: "prospect_web", tenant: plan.tenant_id, user: plan.created_by, icp: plan.icp ?? {}, exclude, company: (tn as any)?.name ?? "", about: ab ?? null, want: 20 }),
    }).finally(() => clearTimeout(tm));
    const b = await r.json().catch(() => ({}));
    if (b?.error) return /unknown job/i.test(String(b.error)) ? "Maya on the web: the ai-gateway function needs deploying." : `Maya on the web: ${b.error}`;
    const seen = new Set(exclude);
    const add = ((b?.accounts ?? []) as any[]).filter((a) => a?.domain && !seen.has(String(a.domain).toLowerCase()) && (seen.add(String(a.domain).toLowerCase()), true))
      .map((a) => ({ tenant_id: plan.tenant_id, plan_id: plan.id, name: a.name, domain: a.domain, country: a.country ?? null, city: a.city ?? null, sector: a.sector ?? null, size: a.size ?? null, why: a.why ?? null, source_url: a.source_url ?? null, fit: a.fit ?? null, verified: !!a.verified, source: "web", status: "target" }));
    if (add.length) { const { error } = await admin.from("mk_prospect_accounts").insert(add); if (error) return `Maya on the web: ${error.message}`; }
    return null;
  } catch (e) {
    return (e as Error)?.name === "AbortError" ? null : `Maya on the web: ${String((e as Error)?.message ?? e)}`; // out of time: next search tries again
  }
}

/* when a search looks by itself (SQL 192): daily at run_hour, or weekly on run_days (ISO 1 Mon … 7 Sun) at run_hour, in run_tz */
function tzOff(tz: string, at: number): number {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(at / 1000) * 1000;
}
function nextRunAt(plan: any, from = Date.now()): string | null {
  if (plan.cadence !== "daily" && plan.cadence !== "weekly") return null;
  let tz = String(plan.run_tz || "Europe/Madrid");
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { tz = "Europe/Madrid"; }
  const hour = Math.max(0, Math.min(23, Math.round(Number(plan.run_hour ?? 8))));
  const days = plan.cadence === "daily" ? [1, 2, 3, 4, 5, 6, 7] : ((Array.isArray(plan.run_days) && plan.run_days.length ? plan.run_days : [1]) as number[]).map(Number);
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

/** engine v2: the next call of the same run, when this one's time is up and there are people still to find */
async function kickMore(body: Record<string, unknown>): Promise<boolean> {
  try {
    const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
    if (!(k as any)?.key) return false;
    const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/lusha`, {
      method: "POST", signal: AbortSignal.timeout(20_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${svc}`, apikey: svc, "x-cs-cron": (k as any).key },
      body: JSON.stringify({ action: "prospect_more", ...body }),
    });
    const b = await r.json().catch(() => ({}));
    return !!b?.started;
  } catch { return false; }
}

async function runPlan(plan: any, userId: string | null, deadline: number, reveal = true, web = false, cont?: { runId: string; hop: number }): Promise<{ run?: any; error?: string }> {
  // where this search looks (SQL 187): people from Lusha / Apollo / Hunter, companies from Wikidata / GLEIF / Hunter (and the web, from the app)
  const srcs = sourcesOf(plan);
  const t = srcs.has("lusha") ? await tenantKey(plan.tenant_id) : null;
  const ap = srcs.has("apollo") ? await srcKey(plan.tenant_id, "apollo") : null;
  const hu = srcs.has("hunter") ? await srcKey(plan.tenant_id, "hunter") : null;
  const run: any = { tenant_id: plan.tenant_id, plan_id: plan.id, by_user: userId, looked: 0, fresh: 0, tier_a: 0, tier_b: 0, revealed: 0, imported: 0, credits: 0 };
  const next = nextRunAt(plan);
  const hop = cont?.hop ?? 0;
  // the run row first: the app (and the overview) shows "Searching…" while it's there, also after you leave the page;
  // a hand-over (engine v2) goes on with the same row and its numbers
  let runId: string | null = null;
  if (cont) {
    const { data: prev } = await admin.from("mk_prospect_runs").select("*").eq("id", cont.runId).maybeSingle();
    if (!prev) return { error: "That search isn't there any more." };
    for (const f of ["looked", "fresh", "tier_a", "tier_b", "revealed", "imported", "credits"]) run[f] = Number((prev as any)[f] ?? 0);
    run.by_user = (prev as any).by_user ?? userId;
    runId = cont.runId;
  } else {
    const { data: started } = await admin.from("mk_prospect_runs").insert({ ...run, status: "running", beat_at: new Date().toISOString() }).select("id").single();
    runId = (started as any)?.id ?? null;
  }
  /** the numbers so far, and "still alive" for the app (SQL 203 beat_at) */
  const beat = async () => { try { await admin.from("mk_prospect_runs").update({ looked: run.looked, fresh: run.fresh, tier_a: run.tier_a, tier_b: run.tier_b, beat_at: new Date().toISOString(), hops: hop }).eq("id", runId); } catch { /* never block */ } };
  if (cont) await beat();
  if (!t && !ap && !hu) {
    const want = PEOPLE_SRC.filter((x) => srcs.has(x));
    const msg = want.length
      ? `${want.map((x) => (x === "lusha" ? "Lusha" : SRC_NAME[x as SrcProv])).join(" / ")} isn't connected — Settings › Integrations.`
      : "Pick where to look for people (Lusha, Apollo or Hunter) in Who to find.";
    await admin.from("mk_prospect_runs").update({ status: "failed", error: msg, finished_at: new Date().toISOString() }).eq("id", runId);
    await admin.from("mk_prospect_plans").update({ last_error: msg, next_run_at: plan.status === "active" ? next : plan.next_run_at, last_run_at: new Date().toISOString() }).eq("id", plan.id);
    return { error: msg };
  }
  let err: string | null = null;
  const notes: string[] = [];
  const per = Math.max(1, Math.min(2000, Number(plan.per_run) || 200));   // SQL 186: 1–2,000 — NEW people per run (engine v2)
  let handedOver = false;
  try {
    // companies that fit first (SQL 188 "find_companies", on by default) — on the first call of a run only:
    // the free sources while there are fewer than 600 targets; Maya on the web (AI, € per call) only below 200 targets
    const findCo = plan.find_companies !== false && !cont;
    const { count: nTargets } = await admin.from("mk_prospect_accounts").select("id", { count: "exact", head: true }).eq("plan_id", plan.id).eq("status", "target");
    if (findCo && (nTargets ?? 0) < 600 && (srcs.has("wikidata") || srcs.has("gleif") || (srcs.has("hunter") && hu))) {
      const c = await prospectCompanies(plan, srcs, hu?.key ?? null, deadline);
      notes.push(...c.errors);
    }
    if (findCo && (!userId || web) && srcs.has("web") && plan.created_by && (nTargets ?? 0) < 200 && deadline - Date.now() > 95_000) {
      const e = await webCompanies(plan, Math.min(75_000, deadline - Date.now() - 35_000));
      if (e) notes.push(e);
    }
    const { data: accs } = await admin.from("mk_prospect_accounts").select("domain").eq("plan_id", plan.id).eq("status", "target").not("domain", "is", null).order("created_at").limit(600);
    const targets = new Set(((accs ?? []) as any[]).map((a) => String(a.domain).toLowerCase().replace(/^www\./, "")).filter(Boolean));
    let cursor: Record<string, any> = { ...(plan.cursor ?? {}) };
    // Lusha first for all of it, then Apollo for what's still missing (before, each got half and stopped there)
    let exhausted = !t, timeUp = false, failed = false;
    const fresh0 = run.fresh;
    if (t) {
      try {
        const f = await prospectFind({ ...plan, cursor }, t.key, deadline, per - (run.fresh - fresh0) - (cont ? Number(plan.cursor?.run_got ?? 0) : 0), run, beat);
        cursor = { ...cursor, ...f.cursor }; exhausted = f.exhausted; timeUp = f.timeUp;
        if (f.exhausted && !f.got) notes.push("Lusha has no more new people for this search — add roles or countries, or take out some sector words.");
      } catch (e) { failed = true; notes.push(String((e as Error).message ?? e)); if ((e as any).status === 401) await admin.from("connected_accounts").update({ status: "error", last_error: "Lusha didn't accept the API key." }).eq("id", t.id); }
    }
    const runGot = (cont ? Number(plan.cursor?.run_got ?? 0) : 0) + (run.fresh - fresh0);
    if (ap && runGot < per && Date.now() < deadline - 30_000) {
      const f1 = run.fresh;
      try { await apolloFind(plan, ap.key, deadline, per - runGot, run, targets, cursor); } catch (e) { notes.push(String((e as Error).message ?? e)); if ((e as any).status === 401) await admin.from("connected_accounts").update({ status: "error", last_error: "Apollo didn't accept the API key." }).eq("id", ap.id); }
      if (run.fresh - f1 > 0) exhausted = false;
    }
    const got = (cont ? Number(plan.cursor?.run_got ?? 0) : 0) + (run.fresh - fresh0);
    // engine v2: time ran out with people still to find and more to look at → the next call goes on with this run
    if (got < per && !exhausted && !failed && (timeUp || Date.now() >= deadline - 25_000) && hop < MAX_HOPS && runId) {
      plan.cursor = { ...cursor, run_got: got };
      await admin.from("mk_prospect_plans").update({ cursor: plan.cursor }).eq("id", plan.id);
      await beat();
      handedOver = await kickMore({ planId: plan.id, runId, hop: hop + 1, reveal });
      if (handedOver) return { run: { ...run, id: runId, status: "running", error: null } };
    }
    delete cursor.run_got;
    if (reveal && plan.monthly_credits > 0) {
      const { data: spent } = await admin.from("mk_prospects").select("credits").eq("plan_id", plan.id).gte("revealed_at", monthStart()).gt("credits", 0);
      const used = ((spent ?? []) as any[]).reduce((s, x) => s + Number(x.credits || 0), 0);
      let left = Math.max(0, plan.monthly_credits - used);
      const tiers = (Array.isArray(plan.reveal_tiers) && plan.reveal_tiers.length ? plan.reveal_tiers : ["A"]).filter((x: string) => ["A", "B", "C"].includes(x));
      const toImport: any[] = [];
      if (left > 0 && (t || ap)) {
        const { data: best } = await admin.from("mk_prospects").select("*").eq("plan_id", plan.id).eq("status", "found").eq("has_email", true).in("tier", tiers)
          .in("source", [t ? "lusha" : "", ap ? "apollo" : ""].filter(Boolean)).order("score", { ascending: false }).order("found_at", { ascending: false }).limit(Math.min(left, 500));
        const rows = (best ?? []) as any[];
        const lu = rows.filter((r) => r.source === "lusha"), apo = rows.filter((r) => r.source === "apollo");
        if (lu.length && t) { try { left -= await prospectReveal(plan.tenant_id, t.key, lu, run, deadline); } catch (e) { notes.push(String((e as Error).message ?? e)); } }
        if (apo.length && ap) { try { left -= await apolloReveal(plan.tenant_id, ap.key, apo, run, deadline); } catch (e) { notes.push(String((e as Error).message ?? e)); } }
        toImport.push(...rows);
      }
      // Hunter: people come with their e-mail, 1 credit per company searched — within what's left this month
      if (left > 0 && hu && targets.size) {
        try { const got2 = await hunterPeople(plan, hu.key, deadline, Math.min(left, 25), run, targets, cursor); toImport.push(...got2.filter((r) => r.status === "revealed" && tiers.includes(r.tier))); }
        catch (e) { notes.push(String((e as Error).message ?? e)); if ((e as any).status === 401) await admin.from("connected_accounts").update({ status: "error", last_error: "Hunter didn't accept the API key." }).eq("id", hu.id); }
      }
      if (toImport.length) await prospectImport(plan, toImport, run);
    }
    plan.cursor = cursor;
    // nothing found at all and every source failed: that's the error; otherwise the notes are just notes
    if (!run.looked && notes.length) err = notes.join(" · ");
  } catch (e) {
    err = String((e as Error).message ?? e);
  }
  const note = err ?? (notes.length ? notes.join(" · ").slice(0, 600) : null);
  await admin.from("mk_prospect_runs").update({ ...run, status: err ? "failed" : "done", error: note, finished_at: new Date().toISOString(), beat_at: new Date().toISOString(), hops: hop }).eq("id", runId);
  await admin.from("mk_prospect_plans").update({ cursor: plan.cursor ?? {}, last_run_at: new Date().toISOString(), next_run_at: plan.status === "active" ? next : plan.next_run_at, last_error: err, updated_at: new Date().toISOString() }).eq("id", plan.id);
  return { run: { ...run, id: runId, status: err ? "failed" : "done", error: note }, error: err ?? undefined };
}

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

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
      // engine v2: the next call of a search whose time ran out with people still to find (same run row)
      if (raw?.action === "prospect_more") {
        const { data: plan } = await admin.from("mk_prospect_plans").select("*").eq("id", String(raw.planId ?? "")).maybeSingle();
        const { data: rr } = await admin.from("mk_prospect_runs").select("id, status, by_user").eq("id", String(raw.runId ?? "")).maybeSingle();
        if (!plan || !rr || (rr as any).status !== "running") return json({ started: false });
        const job = runPlan(plan, (rr as any).by_user ?? null, Date.now() + 140_000, raw.reveal !== false, false, { runId: (rr as any).id, hop: Math.max(1, Number(raw.hop) || 1) }).catch(() => null);
        if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) { EdgeRuntime.waitUntil(job); return json({ started: true }); }
        await job;
        return json({ started: true });
      }
      // hourly (mk_prospect_due, SQL 185): Maya's prospecting plans whose time has come
      if (raw?.action === "prospect_due") {
        const { data: due } = await admin.from("mk_prospect_plans").select("*").eq("status", "active").neq("cadence", "manual").lte("next_run_at", new Date().toISOString()).order("next_run_at").limit(5);
        let n = 0;
        for (const pl of (due ?? []) as any[]) {
          if (Date.now() > deadline - 40_000) break;
          // engine v2: a search still going (handing over between calls) isn't started a second time
          const { data: alive } = await admin.from("mk_prospect_runs").select("id").eq("plan_id", pl.id).eq("status", "running").gte("beat_at", new Date(Date.now() - 4 * 60_000).toISOString()).limit(1);
          if ((alive ?? []).length) continue;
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

    // ---- the other sources (SQL 187): Apollo and Hunter keys, like Lusha's ----
    if (action === "src_status") {
      const out: Record<string, unknown> = { lusha: !!(await tenantKey(me.tenant)) };
      for (const prov of ["apollo", "hunter"] as SrcProv[]) {
        const k = await srcKey(me.tenant, prov);
        if (!k) { out[prov] = { connected: false }; continue; }
        const c = p.credits && prov === "hunter" ? await srcCheck(prov, k.key) : null;
        out[prov] = { connected: true, credits: c?.credits ?? null, error: c?.error ?? null };
      }
      return json(out);
    }
    if (action === "src_connect") {
      const prov = String(p.provider ?? "") as SrcProv;
      if (!SRC_NAME[prov]) return json({ error: "Unknown source" }, 400);
      const key = String(p.apiKey ?? "").trim();
      if (key.length < 16 || /\s/.test(key)) return json({ error: `Paste the whole API key from ${SRC_NAME[prov]}.` }, 400);
      const ck = await srcCheck(prov, key);
      if (ck.error) return json({ error: ck.error }, 400);
      const up = await admin.from("connected_accounts").upsert({
        tenant_id: me.tenant, user_id: me.id, provider: prov, email: prov, display_name: SRC_NAME[prov], services: [prov],
        scopes: null, status: "active", last_error: null, updated_at: new Date().toISOString(),
      }, { onConflict: "user_id,provider,email" }).select("id, provider, connected_at").single();
      if (up.error) return json({ error: /provider_check/.test(up.error.message) ? "Run 187_base_mk_prospect_sources.sql in Supabase first." : up.error.message }, 400);
      const accId = (up.data as any).id;
      await admin.from("connected_account_tokens").upsert({ account_id: accId, access_token: key, refresh_token: null, expires_at: new Date(Date.now() + 10 * 365 * 86400_000).toISOString(), updated_at: new Date().toISOString() });
      await admin.from("connected_accounts").delete().eq("tenant_id", me.tenant).eq("provider", prov).neq("id", accId);
      return json({ ok: true, account: up.data, credits: ck.credits ?? null });
    }
    if (action === "src_disconnect") {
      const prov = String(p.provider ?? "") as SrcProv;
      if (!SRC_NAME[prov]) return json({ error: "Unknown source" }, 400);
      await admin.from("connected_accounts").delete().eq("tenant_id", me.tenant).eq("provider", prov);
      return json({ ok: true });
    }
    // companies from the free sources (and Hunter Discover), for "Find companies that fit"
    if (action === "prospect_companies") {
      const { data: plan } = await admin.from("mk_prospect_plans").select("*").eq("id", String(p.planId ?? "")).eq("tenant_id", me.tenant).maybeSingle();
      if (!plan) return json({ error: "That search isn't there any more." }, 404);
      const srcs = sourcesOf(plan);
      const hu = srcs.has("hunter") ? await srcKey(me.tenant, "hunter") : null;
      const r = await prospectCompanies(plan, srcs, hu?.key ?? null, Date.now() + 100_000, Math.max(5, Math.min(100, Number(p.want) || 40)));
      return json(r);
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
      if (p.background) {
        // the search goes on on the server after the answer: you can leave the page (the overview shows it searching)
        const { data: live } = await admin.from("mk_prospect_runs").select("id, started_at, beat_at").eq("plan_id", plan.id).eq("status", "running").order("started_at", { ascending: false });
        // alive = a sign of life in the last 4 minutes (engine v2: a long search hands over between calls and beats)
        const fresh = ((live ?? []) as any[]).filter((r) => Date.now() - new Date(r.beat_at ?? r.started_at).getTime() < 4 * 60_000);
        const stale = ((live ?? []) as any[]).filter((r) => !fresh.includes(r)).map((r) => r.id);
        if (stale.length) await admin.from("mk_prospect_runs").update({ status: "failed", error: "Stopped before it finished", finished_at: new Date().toISOString() }).in("id", stale);
        if (fresh.length) return json({ running: true });
        const job = runPlan(plan, me.id, Date.now() + 140_000, !p.findOnly, true).catch(() => null);
        if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) { EdgeRuntime.waitUntil(job); return json({ started: true }); }
        const r = await job;
        return json({ run: r?.run ?? null, error: r?.error ?? null });
      }
      const r = await runPlan(plan, me.id, Date.now() + 110_000, !p.findOnly);
      return json({ run: r.run ?? null, error: r.error ?? null });
    }
    if (action === "prospect_reveal") {
      const t = await tenantKey(me.tenant);
      const ap = await srcKey(me.tenant, "apollo");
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
        const lu = toReveal.filter((x) => (x.source ?? "lusha") === "lusha"), apo = toReveal.filter((x) => x.source === "apollo");
        if (lu.length && !t) return json({ error: "Lusha isn't connected — Settings › Integrations › Lusha.", notConnected: true }, 400);
        if (apo.length && !ap) return json({ error: "Apollo isn't connected — Settings › Integrations › Apollo.", notConnected: true }, 400);
        if (lu.length) await prospectReveal(me.tenant, t!.key, lu, run, deadline);
        if (apo.length) await apolloReveal(me.tenant, ap!.key, apo, run, deadline);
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
