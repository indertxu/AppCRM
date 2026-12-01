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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const me = await caller(req);
    if (!me) return json({ error: "Not authenticated" }, 401);
    const { action, ...p } = await req.json();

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
