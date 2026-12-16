import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/* =====================================================================
   maya-linkedin — BASE · Maya › Messages: direct messages on LinkedIn, Instagram, Facebook, X and TikTok
   (SQL 213 → 217, 2026-12-15). Source: supabase/functions/maya-linkedin/index.ts (made by the Base chat).

   Campaigns of direct messages (mk_dm_campaigns): each with its networks, its goal (a demo, the permission to e-mail,
   a resource, a call, an event, a relationship, an introduction — Maya proposes them, or your own) and who: static
   lists, Find people searches and/or a free description. People's profiles on Instagram / Facebook / X / TikTok are
   looked up with web search (ai-gateway dm_find; kept in mk_dm_lookups, found or not); a free description finds new
   people on those networks.
   How each network starts: LinkedIn — invitation with a note, then the conversation once they accept. Instagram,
   Facebook, X, TikTok — a first message straight away; following first is an option per network (nets[net].follow,
   off by default: nobody is followed unless you want it): Instagram and X follow, then write a little later (X with
   closed messages: wait for them to follow back); TikTok follows and writes once they follow back. Then the same for all:
   Maya reads their replies and answers 20–90 min later, one gentle nudge after ~5 quiet days, a handoff when only the
   real person should answer, a stop at any no. The goal reached → state 'consent' ("Goal reached"); the e-mail goal
   also saves the consent (mk_consents) and puts them in the chosen Maya campaign.

   The actions run in the user's own Chrome, in the extension (extensions/maya-linkedin, "Maya — mensajes directos"),
   one at a time, at a person's pace: only within the hours and days set, minutes between actions, each network with
   its own daily limits. Any warning, verification or sign-out pauses that network until someone resumes it.

   From the app (signed in):
     POST { action: "pair", label? }         → { code }
     POST { action: "revoke", device }       → { ok }
     POST { action: "resume", network? }     → { ok }     after a pause (no network = every network)
     POST { action: "skip", lead }           → { ok }
     POST { action: "say", lead, text }      → { ok }
     POST { action: "find", campaign }       → { note }   look for people now (web search, within the AI allowance)
   From the extension (header x-maya-device):
     POST { action: "hello", li_name?, li_url?, version? } → { on, paused, label }
     POST { action: "next" }                 → { wait, why } | { act: { id, kind, network, url, text, name } }
     POST { action: "done", id, ok, code?, error?, data? }   data (check): { connected, pending, messages: [{ me, text }] }
     POST { action: "alert", kind, detail, network? }       → pauses that network
   Writing: ai-gateway "li_turn" (any network, any goal); finding: ai-gateway "dm_find" — both x-cs-cron, within the
   company's AI allowance, metered to the user who paired the extension.
   ===================================================================== */

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const admin = createClient(URL_, SVC);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info, x-maya-device",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });
const errMsg = (e: unknown) => String((e as Error)?.message ?? e);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const later = (p: Promise<unknown>) => { const er = (globalThis as any).EdgeRuntime; if (er?.waitUntil) er.waitUntil(p.catch(() => {})); else p.catch(() => {}); };

async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const norm = (s: string) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const b64url = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/* ---------- the networks ---------- */
type Net = "linkedin" | "instagram" | "facebook" | "x" | "tiktok";
const NETS: Net[] = ["linkedin", "instagram", "facebook", "x", "tiktok"];
const NET_NAME: Record<Net, string> = { linkedin: "LinkedIn", instagram: "Instagram", facebook: "Facebook", x: "X", tiktok: "TikTok" };
/** how a network starts: invite (with a note) · follow (then write) · dm (write straight away) · follow_back (follow, write once they follow back).
 *  Following first is the user's choice per network (Networks › "Follow before writing", off by default); Facebook always writes. */
type Start = "invite" | "follow" | "dm" | "follow_back";
const followsFirst = (st: any, net: Net) => net !== "linkedin" && net !== "facebook" && !!st?.nets?.[net]?.follow;
/** LinkedIn (2026-12-16): an invitation by default, or — Networks › "Start with: Direct message" — a message without one
 *  (Open Profiles; InMail credits only when allowed), with `fallback` "invite" or "skip" for who can't get one */
const liDm = (st: any) => st?.nets?.linkedin?.start === "dm";
const startOf = (st: any, net: Net): Start => net === "linkedin" ? (liDm(st) ? "dm" : "invite") : !followsFirst(st, net) ? "dm" : net === "tiktok" ? "follow_back" : "follow";
/** a first message on LinkedIn to someone you're not connected with */
const isCold = (k: any) => k === "cold";
/** each network's daily limits when not set: first contacts (invitations / follows / first messages), messages, visits */
const LIM0: Record<Net, { first: number; msgs: number; visits: number }> = {
  linkedin: { first: 12, msgs: 25, visits: 60 }, instagram: { first: 8, msgs: 20, visits: 40 }, facebook: { first: 6, msgs: 20, visits: 40 },
  x: { first: 10, msgs: 25, visits: 50 }, tiktok: { first: 10, msgs: 20, visits: 40 },
};
/** a profile's one kept form on each network */
function profileOf(net: Net, raw: string): string | null {
  const s = String(raw ?? "").trim();
  let m: RegExpMatchArray | null;
  if (net === "linkedin") { m = s.match(/linkedin\.com\/in\/([^/?#\s]+)/i); return m ? `https://www.linkedin.com/in/${decodeURIComponent(m[1]).toLowerCase()}/` : null; }
  if (net === "instagram") { m = s.match(/instagram\.com\/([A-Za-z0-9._]{1,30})/i); return m && !/^(p|reel|explore|stories|accounts)$/i.test(m[1]) ? `https://www.instagram.com/${m[1].toLowerCase()}/` : null; }
  if (net === "facebook") {
    m = s.match(/facebook\.com\/profile\.php\?id=(\d+)/i); if (m) return `https://www.facebook.com/profile.php?id=${m[1]}`;
    m = s.match(/facebook\.com\/([A-Za-z0-9.]{5,})/i); return m && !/^(groups|events|pages|watch|marketplace|people)$/i.test(m[1]) ? `https://www.facebook.com/${m[1].toLowerCase()}` : null;
  }
  if (net === "x") { m = s.match(/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})/i); return m && !/^(i|search|hashtag|intent|home|explore|messages)$/i.test(m[1]) ? `https://x.com/${m[1]}` : null; }
  if (net === "tiktok") { m = s.match(/tiktok\.com\/@([A-Za-z0-9._]{2,24})/i); return m ? `https://www.tiktok.com/@${m[1].toLowerCase()}` : null; }
  return null;
}
const handleOf = (net: Net, url: string) => net === "linkedin" ? null : (url.match(/(?:\.com\/@?|id=)([A-Za-z0-9._]+)\/?$/)?.[1] ?? null);

/* prospects keep the country's name ("Spain"); Privacy keeps codes ("ES") */
const ISO: Record<string, string> = {
  spain: "ES", "españa": "ES", espana: "ES", portugal: "PT", germany: "DE", alemania: "DE", deutschland: "DE", austria: "AT", "österreich": "AT",
  switzerland: "CH", suiza: "CH", italy: "IT", italia: "IT", france: "FR", francia: "FR", netherlands: "NL", "the netherlands": "NL", "países bajos": "NL", holland: "NL",
  belgium: "BE", "bélgica": "BE", ireland: "IE", irlanda: "IE", "united kingdom": "GB", uk: "GB", "reino unido": "GB", "great britain": "GB", england: "GB",
  denmark: "DK", sweden: "SE", norway: "NO", finland: "FI", poland: "PL", luxembourg: "LU", greece: "GR", "czech republic": "CZ", czechia: "CZ",
  mexico: "MX", "méxico": "MX", colombia: "CO", argentina: "AR", chile: "CL", peru: "PE", "perú": "PE", brazil: "BR", brasil: "BR", "united states": "US", usa: "US",
};
const isoOf = (c: unknown) => { const s = String(c ?? "").trim(); if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase(); return ISO[s.toLowerCase()] ?? ""; };
const langOf = (iso: string) =>
  ["ES", "MX", "CO", "AR", "CL", "PE"].includes(iso) ? "es" : ["PT", "BR"].includes(iso) ? "pt" : ["DE", "AT", "CH"].includes(iso) ? "de"
  : iso === "IT" ? "it" : ["FR", "BE", "LU"].includes(iso) ? "fr" : iso === "NL" ? "nl" : iso ? "en" : "es";

/* ---------- time: the window set in Maya › Messages, in its time zone ---------- */
function local(tz: string, at = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz || "Europe/Madrid", weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(String(p.weekday));
  return { dow: dow === 0 ? 7 : dow, h: Number(p.hour), m: Number(p.minute), s: Number(p.second) };
}
const inWindow = (st: any, at = Date.now()) => {
  const l = local(st.tz, at);
  return (st.days ?? [1, 2, 3, 4, 5]).includes(l.dow) && l.h >= st.hour_from && l.h < st.hour_to;
};
function windowFrom(st: any, at: number): number {
  let t = at;
  for (let i = 0; i < 7 * 48 && !inWindow(st, t); i++) t += 30 * MIN;
  return t === at ? t : t + rnd(2, 25) * MIN;
}
const dayStart = (tz: string) => { const l = local(tz); return Date.now() - ((l.h * 60 + l.m) * 60 + l.s) * 1000; };

/* ---------- the company's pieces ---------- */
async function settingsOf(tenant: string): Promise<any> {
  const { data } = await admin.from("mk_li_settings").select("*").eq("tenant_id", tenant).maybeSingle();
  return data ?? { tenant_id: tenant, is_on: false, invites_day: 12, msgs_day: 25, visits_day: 60, hour_from: 9, hour_to: 18, days: [1, 2, 3, 4, 5], tz: "Europe/Madrid", hooks: ["question", "report"], tone: "cercano y profesional", premium: false, min_score: 0, nets: {} };
}
/** a network's switch, limits and pause (LinkedIn keeps its own columns from SQL 213) */
function netOf(st: any, net: Net) {
  if (net === "linkedin") return { on: st.nets?.linkedin?.on !== false, first: st.invites_day ?? 12, msgs: st.msgs_day ?? 25, visits: st.visits_day ?? 60, paused: st.paused_reason ?? null };
  const n = st.nets?.[net] ?? {};
  return { on: !!n.on, first: Number(n.first ?? LIM0[net].first), msgs: Number(n.msgs ?? LIM0[net].msgs), visits: Number(n.visits ?? LIM0[net].visits), paused: n.paused ?? null };
}
async function pause(tenant: string, net: Net | null, reason: string, user?: string | null) {
  const st = await settingsOf(tenant);
  if (!net || net === "linkedin") await admin.from("mk_li_settings").upsert({ tenant_id: tenant, paused_reason: reason, paused_at: new Date().toISOString() }, { onConflict: "tenant_id" });
  else await admin.from("mk_li_settings").upsert({ tenant_id: tenant, nets: { ...(st.nets ?? {}), [net]: { ...(st.nets?.[net] ?? {}), paused: reason, paused_at: new Date().toISOString() } } }, { onConflict: "tenant_id" });
  let q = admin.from("mk_li_actions").update({ status: "pending", claimed_at: null, device_id: null }).eq("tenant_id", tenant).eq("status", "claimed");
  if (net) q = q.eq("network", net);
  await q;
  if (user) { try { await admin.rpc("alert_push", { p_user: user, p_tenant: tenant, p_kind: "mk_linkedin", p_title: `Maya paused ${net ? NET_NAME[net] : "the messages"}`, p_body: reason, p_ref_type: null, p_ref_id: null, p_at: new Date().toISOString() }); } catch { /* never block */ } }
}
async function tell(dev: any, title: string, body: string, lead?: string) {
  try { await admin.rpc("alert_push", { p_user: dev.user_id, p_tenant: dev.tenant_id, p_kind: "mk_linkedin", p_title: title, p_body: body, p_ref_type: lead ? "mk_li_lead" : null, p_ref_id: lead ?? null, p_at: new Date().toISOString() }); } catch { /* never block */ }
}
const campCache = new Map<string, any>();
async function campOf(id: string | null): Promise<any | null> {
  if (!id) return null;
  if (campCache.has(id)) return campCache.get(id);
  const { data } = await admin.from("mk_dm_campaigns").select("*").eq("id", id).maybeSingle();
  campCache.set(id, data ?? null);
  return data ?? null;
}
const goalOf = (c: any) => (c?.goal && typeof c.goal === "object" && c.goal.key ? c.goal : { key: "email", label: "Permission to e-mail" });

/* ---------- the AI: ai-gateway li_turn and dm_find ---------- */
async function cronKey(): Promise<string> {
  const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
  if (!(k as any)?.key) throw new Error("The server key for scheduled jobs (cs_cron_key) is missing.");
  return (k as any).key;
}
async function gateway(body: any, ms = 60_000): Promise<any> {
  const r = await fetch(`${URL_}/functions/v1/ai-gateway`, {
    method: "POST", signal: AbortSignal.timeout(ms),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${SVC}`, apikey: SVC, "x-cs-cron": await cronKey() },
    body: JSON.stringify(body),
  });
  const b = await r.json().catch(() => ({}));
  if (b?.error) throw new Error(b.error === "ai_off" ? "The AI is switched off or this month's allowance is used up." : String(b.error));
  return b;
}
async function aiTurn(dev: any, st: any, lead: any, stage: "invite" | "opener" | "reply" | "followup"): Promise<any> {
  const camp = await campOf(lead.campaign_id);
  const goal = goalOf(camp);
  const [{ data: tn }, { data: ab }, { data: msgs }] = await Promise.all([
    admin.from("tenants").select("name").eq("id", dev.tenant_id).maybeSingle(),
    admin.from("company_about").select("website, about, customers").eq("tenant_id", dev.tenant_id).maybeSingle(),
    admin.from("mk_li_msgs").select("dir, kind, body, at").eq("lead_id", lead.id).order("at", { ascending: true }).limit(40),
  ]);
  return await gateway({
    action: "li_turn", tenant: dev.tenant_id, user: dev.user_id, stage, network: lead.network ?? "linkedin",
    seller: { person: dev.li_name ?? null, company: (tn as any)?.name ?? "", website: (ab as any)?.website ?? null, about: (ab as any)?.about ?? null, customers: (ab as any)?.customers ?? null },
    lead: { first_name: lead.first_name, last_name: lead.last_name, title: lead.title, company: lead.company, industry: lead.industry, country: lead.country, lang: lead.lang, email: lead.email ?? null, handle: lead.handle ?? null, match_note: lead.match_note ?? null },
    history: ((msgs ?? []) as any[]).map((m) => ({ me: m.dir === "out", kind: m.kind, text: m.body })),
    settings: {
      goal, tone: camp?.tone ?? st.tone ?? null, premium: !!st.premium,
      cold: (lead.network ?? "linkedin") === "linkedin" && !lead.connected_at && liDm(st),
      hooks: goal.key === "email" && (goal.offer || st.report_title) ? ["question", "report"] : ["question"],
      report_title: goal.offer || st.report_title || null, report_desc: st.report_desc ?? null, report_url: goal.link || st.report_url || null,
    },
  });
}

/* ---------- who a campaign writes to ---------- */
interface Person { key: string; prospect_id?: string; contact_id?: string; first_name: string | null; last_name: string | null; title: string | null; company: string | null; industry?: string | null; country: string; email: string | null; linkedin: string | null; score?: number | null; source: "list" | "search" }
/** the people of a campaign's lists (static) and Find people searches, in the countries it allows */
async function audience(tenant: string, camp: any, limit = 600): Promise<Person[]> {
  const a = camp.audience ?? {};
  const cs: string[] = Array.isArray(camp.countries) && camp.countries.length ? camp.countries.map(isoOf).filter(Boolean) : [];
  const out: Person[] = [];
  const plans: string[] = Array.isArray(a.plans) ? a.plans.slice(0, 20) : [];
  if (plans.length) {
    const { data } = await admin.from("mk_prospects").select("id, first_name, last_name, title, country, linkedin, company_name, company_industry, email, contact_id, score, status")
      .eq("tenant_id", tenant).in("plan_id", plans).neq("status", "skipped").gte("score", camp.min_score ?? 0).order("score", { ascending: false, nullsFirst: false }).limit(limit);
    for (const p of (data ?? []) as any[]) out.push({ key: `p:${p.id}`, prospect_id: p.id, contact_id: p.contact_id ?? undefined, first_name: p.first_name, last_name: p.last_name, title: p.title, company: p.company_name, industry: p.company_industry, country: isoOf(p.country), email: p.email ?? null, linkedin: p.linkedin ?? null, score: p.score, source: "search" });
  }
  const lists: string[] = Array.isArray(a.lists) ? a.lists.slice(0, 20) : [];
  if (lists.length) {
    const { data: mem } = await admin.from("marketing_list_members").select("contact_id").eq("tenant_id", tenant).in("list_id", lists).not("contact_id", "is", null).limit(3000);
    const ids = [...new Set(((mem ?? []) as any[]).map((m) => m.contact_id))].slice(0, limit);
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await admin.from("contacts").select("id, first_name, last_name, position, country, linkedin, email, marketing_opt_out").in("id", ids.slice(i, i + 200));
      for (const c of (data ?? []) as any[]) if (!c.marketing_opt_out) out.push({ key: `c:${c.id}`, contact_id: c.id, first_name: c.first_name, last_name: c.last_name, title: c.position, company: null, country: isoOf(c.country), email: c.email ?? null, linkedin: c.linkedin ?? null, source: "list" });
    }
  }
  return cs.length ? out.filter((p) => !p.country || cs.includes(p.country)) : out;
}
/** a lead row for a person on a network, unless there's one already */
async function addLead(tenant: string, camp: any, net: Net, url: string, p: Omit<Partial<Person>, "source"> & { why?: string | null; source: string }): Promise<any | null> {
  const iso = isoOf(p.country);
  const { data, error } = await admin.from("mk_li_leads").insert({
    tenant_id: tenant, campaign_id: camp?.id ?? null, network: net, profile_url: url, handle: handleOf(net, url), source: p.source, match_note: p.why ?? null,
    prospect_id: p.prospect_id ?? null, contact_id: p.contact_id ?? null, first_name: p.first_name ?? null, last_name: p.last_name ?? null, title: p.title ?? null,
    company: p.company ?? null, industry: p.industry ?? null, country: iso || null, lang: langOf(iso), email: p.email ?? null, state: "queued",
  }).select("*").single();
  return error ? null : data;
}

/** look for people for a campaign: profiles of its people on the networks (web search), and the free description */
async function findFor(dev: { tenant_id: string; user_id: string }, camp: any): Promise<string> {
  const tenant = camp.tenant_id;
  const nets = ((camp.networks ?? []) as Net[]).filter((n) => NETS.includes(n));
  const cold = nets.filter((n) => n !== "linkedin");
  await admin.from("mk_dm_campaigns").update({ found_at: new Date().toISOString() }).eq("id", camp.id);
  const notes: string[] = [];
  try {
    // 1 · people of the lists / searches without a look-up on the cold networks yet
    let people: Person[] = [];
    if (cold.length) {
      const all = await audience(tenant, camp, 400);
      if (all.length) {
        const { data: seen } = await admin.from("mk_dm_lookups").select("person_key, network").eq("tenant_id", tenant).in("person_key", all.map((p) => p.key).slice(0, 400));
        const done = new Set(((seen ?? []) as any[]).map((r) => `${r.person_key}|${r.network}`));
        people = all.filter((p) => cold.some((n) => !done.has(`${p.key}|${n}`))).slice(0, 8);
      }
    }
    const free = camp.audience?.free_on && String(camp.audience?.free ?? "").trim() ? String(camp.audience.free).trim() : "";
    if (!people.length && !free) { await admin.from("mk_dm_campaigns").update({ find_note: "Everyone in the lists has been looked up already." }).eq("id", camp.id); return "Nothing new to look up."; }
    const { data: have } = await admin.from("mk_li_leads").select("profile_url").eq("tenant_id", tenant).eq("campaign_id", camp.id).limit(500);
    const [{ data: tn }, { data: ab }] = await Promise.all([
      admin.from("tenants").select("name").eq("id", tenant).maybeSingle(),
      admin.from("company_about").select("about").eq("tenant_id", tenant).maybeSingle(),
    ]);
    const r = await gateway({
      action: "dm_find", tenant, user: dev.user_id, networks: people.length ? cold : nets,
      people: people.map((p) => ({ key: p.key, first_name: p.first_name, last_name: p.last_name, title: p.title, company: p.company, country: p.country, linkedin: p.linkedin })),
      free: free ? { text: free, want: 10 } : null, seller: { company: (tn as any)?.name ?? "", about: (ab as any)?.about ?? "" },
      exclude: ((have ?? []) as any[]).map((h) => h.profile_url),
    }, 140_000);
    // the look-ups: found or not, so nobody is searched twice
    const rows: any[] = [];
    let got = 0;
    for (const p of people) for (const n of cold) {
      const m = (r.matches ?? []).find((x: any) => x.key === p.key && x.network === n);
      const url = m ? profileOf(n, m.url) : null;
      rows.push({ tenant_id: tenant, person_key: p.key, network: n, url, conf: m?.conf ?? null, why: m?.why ?? null, at: new Date().toISOString() });
      if (url) { const l = await addLead(tenant, camp, n, url, { ...p, why: m?.why ?? null, source: p.source }); if (l) got++; }
    }
    if (rows.length) await admin.from("mk_dm_lookups").upsert(rows, { onConflict: "tenant_id,person_key,network" });
    if (people.length) notes.push(`Looked up ${people.length} ${people.length === 1 ? "person" : "people"}: ${got} profile${got === 1 ? "" : "s"} found`);
    let fresh = 0;
    for (const f of (r.found ?? []) as any[]) {
      const n = f.network as Net, url = profileOf(n, f.url);
      if (!url || !nets.includes(n)) continue;
      const l = await addLead(tenant, camp, n, url, { first_name: f.first_name || null, last_name: f.last_name || null, title: f.title || null, company: f.company || null, country: f.country || "", email: null, why: f.why || null, source: "free" });
      if (l) fresh++;
    }
    if (free) notes.push(`${fresh} new from your description`);
    const note = notes.join(" · ") || "Nothing found this time.";
    await admin.from("mk_dm_campaigns").update({ find_note: note, last_error: null }).eq("id", camp.id);
    return note;
  } catch (e) {
    await admin.from("mk_dm_campaigns").update({ last_error: errMsg(e).slice(0, 300) }).eq("id", camp.id);
    throw e;
  }
}

/** the next person for a campaign on a network: one found already, or (LinkedIn) one of its people with a profile */
async function newLead(dev: any, camp: any, net: Net): Promise<any | null> {
  const tenant = dev.tenant_id;
  const { data: q } = await admin.from("mk_li_leads").select("*").eq("tenant_id", tenant).eq("campaign_id", camp.id).eq("network", net).eq("state", "queued").order("created_at").limit(1);
  const ready = ((q ?? []) as any[])[0];
  if (ready) return ready;
  if (net === "linkedin") {
    const ppl = (await audience(tenant, camp, 600)).map((p) => ({ ...p, url: p.linkedin ? profileOf("linkedin", p.linkedin) : null })).filter((p) => p.url);
    for (let i = 0; i < ppl.length; i += 200) {
      const part = ppl.slice(i, i + 200);
      const { data: have } = await admin.from("mk_li_leads").select("profile_url").eq("tenant_id", tenant).in("profile_url", part.map((p) => p.url!));
      const seen = new Set(((have ?? []) as any[]).map((h) => h.profile_url));
      for (const p of part) if (!seen.has(p.url!)) { const l = await addLead(tenant, camp, "linkedin", p.url!, { ...p, source: p.source }); if (l) return l; }
    }
  }
  // nobody ready on this network: Maya looks for more (web search) in the background, at most every 6 hours
  const stale = !camp.found_at || Date.now() - Date.parse(camp.found_at) > 6 * HOUR;
  const wants = net !== "linkedin" || (camp.audience?.free_on && camp.audience?.free);
  if (stale && wants) { camp.found_at = new Date().toISOString(); later(findFor(dev, camp)); }
  return null;
}

/* ---------- the plan: what the extension does next ---------- */
async function doneToday(tenant: string, tz: string) {
  const since = new Date(dayStart(tz)).toISOString();
  const { data } = await admin.from("mk_li_actions").select("kind, msg_kind, network").eq("tenant_id", tenant).in("status", ["done", "claimed"]).gte("claimed_at", since).limit(3000);
  const n: Record<string, { first: number; msgs: number; visits: number }> = {};
  for (const r of (data ?? []) as any[]) {
    const k = (n[r.network ?? "linkedin"] ??= { first: 0, msgs: 0, visits: 0 });
    if (r.kind === "invite" || (r.kind === "message" && (isCold(r.msg_kind) || (r.msg_kind === "opener" && r.network !== "linkedin")))) k.first++;
    else if (r.kind === "message") k.msgs++;
    else k.visits++;
  }
  return n;
}
const usedOf = (used: Record<string, any>, net: string) => used[net] ?? { first: 0, msgs: 0, visits: 0 };

/** a first contact on a network: LinkedIn invitation (note), a follow, or the first message */
async function firstAction(dev: any, st: any, lead: any, net: Net, iso: string): Promise<any | null> {
  const how = startOf(st, net);
  if (how === "invite") {
    const w = await aiTurn(dev, st, lead, "invite");
    const text = String(w?.text ?? "").trim().slice(0, st.premium ? 300 : 200);
    const { data: a } = await admin.from("mk_li_actions").insert({ tenant_id: dev.tenant_id, lead_id: lead.id, network: net, kind: "invite", body: text || null, due_at: iso }).select("*").single();
    return a;
  }
  if (how === "follow" || how === "follow_back") {
    const { data: a } = await admin.from("mk_li_actions").insert({ tenant_id: dev.tenant_id, lead_id: lead.id, network: net, kind: "invite", body: null, due_at: iso }).select("*").single();
    return a;
  }
  const w = await aiTurn(dev, st, lead, "opener");
  if (!w?.text) return null;
  const li = net === "linkedin";
  const { data: a } = await admin.from("mk_li_actions").insert({ tenant_id: dev.tenant_id, lead_id: lead.id, network: net, kind: "message", msg_kind: li ? "cold" : "opener", body: String(w.text),
    ...(li ? { result: { subject: String(w.subject ?? "").trim().slice(0, 80) || null } } : {}), due_at: iso }).select("*").single();
  return a;
}

async function plan(dev: any, st: any, used: Record<string, any>): Promise<any | null> {
  const iso = new Date().toISOString();
  const { data: cs } = await admin.from("mk_dm_campaigns").select("*").eq("tenant_id", dev.tenant_id).eq("is_on", true);
  const camps = ((cs ?? []) as any[]);
  for (const c of camps) campCache.set(c.id, c);
  const nets = NETS.filter((n) => { const s = netOf(st, n); return s.on && !s.paused; }).sort(() => Math.random() - 0.5);
  // 1 · people to look at again (did they accept, follow back, write?)
  for (const net of nets) {
    if (usedOf(used, net).visits >= netOf(st, net).visits) continue;
    const { data: due } = await admin.from("mk_li_leads").select("id").eq("tenant_id", dev.tenant_id).eq("network", net).in("state", ["invited", "connected", "talking"])
      .lte("next_check_at", iso).order("next_check_at", { ascending: true }).limit(1);
    const l = ((due ?? []) as any[])[0];
    if (!l) continue;
    const { data: busy } = await admin.from("mk_li_actions").select("id").eq("lead_id", l.id).in("status", ["pending", "claimed"]).eq("kind", "check").limit(1);
    if ((busy ?? []).length) continue;
    const { data: a } = await admin.from("mk_li_actions").insert({ tenant_id: dev.tenant_id, lead_id: l.id, network: net, kind: "check", due_at: iso }).select("*").single();
    if (a) return a;
  }
  // 2 · someone new, on a network with room, for one of the campaigns that are on
  for (const net of nets) {
    if (usedOf(used, net).first >= netOf(st, net).first) continue;
    const { data: wait } = await admin.from("mk_li_actions").select("id").eq("tenant_id", dev.tenant_id).eq("network", net).in("kind", ["invite", "message"]).in("msg_kind", ["opener", "cold"]).in("status", ["pending", "claimed"]).limit(1);
    const { data: wait2 } = await admin.from("mk_li_actions").select("id").eq("tenant_id", dev.tenant_id).eq("network", net).eq("kind", "invite").in("status", ["pending", "claimed"]).limit(1);
    if ((wait ?? []).length || (wait2 ?? []).length) continue;
    for (const camp of camps.filter((c) => (c.networks ?? []).includes(net)).sort(() => Math.random() - 0.5)) {
      const lead = await newLead(dev, camp, net);
      if (!lead) continue;
      try {
        const a = await firstAction(dev, st, lead, net, iso);
        if (a) return a;
      } catch (e) {
        await admin.from("mk_li_leads").update({ state: "failed", error: errMsg(e).slice(0, 300), updated_at: iso }).eq("id", lead.id);
        if (/AI is switched off|allowance/i.test(errMsg(e))) { await pause(dev.tenant_id, null, errMsg(e), dev.user_id); return null; }
      }
    }
  }
  return null;
}

/* ---------- what came back from the networks ---------- */
async function addMsgs(lead: any, rows: { dir: "in" | "out"; kind: string; body: string }[]): Promise<any[]> {
  const ins = [];
  for (const r of rows) { const body = String(r.body ?? "").trim(); if (body) ins.push({ tenant_id: lead.tenant_id, lead_id: lead.id, dir: r.dir, kind: r.kind, body: body.slice(0, 4000), hash: await sha(`${r.dir}|${norm(body)}`) }); }
  if (!ins.length) return [];
  const { data } = await admin.from("mk_li_msgs").upsert(ins, { onConflict: "lead_id,dir,hash", ignoreDuplicates: true }).select("id, dir, body");
  return (data ?? []) as any[];
}
async function queueMsg(st: any, lead: any, kind: string, text: string, delayMs: number) {
  await admin.from("mk_li_actions").update({ status: "cancelled" }).eq("lead_id", lead.id).eq("kind", "message").eq("status", "pending");
  const due = windowFrom(st, Date.now() + delayMs);
  await admin.from("mk_li_actions").insert({ tenant_id: lead.tenant_id, lead_id: lead.id, network: lead.network ?? "linkedin", kind: "message", msg_kind: kind, body: text, due_at: new Date(due).toISOString() });
}

/** an e-mail yes: a consent, a contact, and the Maya campaign chosen in this DM campaign */
async function grant(dev: any, lead: any, quote: string, email: string) {
  const camp = await campOf(lead.campaign_id);
  const net = (lead.network ?? "linkedin") as Net;
  const em = email.trim().toLowerCase(), now = new Date().toISOString();
  let cid: string | null = lead.contact_id ?? null;
  if (!cid) { const { data: c } = await admin.from("contacts").select("id").eq("tenant_id", lead.tenant_id).ilike("email", em).limit(1); cid = ((c ?? []) as any[])[0]?.id ?? null; }
  if (!cid) {
    const { data: c } = await admin.from("contacts").insert({ tenant_id: lead.tenant_id, first_name: lead.first_name, last_name: lead.last_name, position: lead.title, email: em, country: lead.country, linkedin: net === "linkedin" ? lead.profile_url : null }).select("id").single();
    cid = (c as any)?.id ?? null;
  }
  const { error: ce } = await admin.from("mk_consents").insert({ tenant_id: lead.tenant_id, email: em, basis: "consent", source: NET_NAME[net], note: `${lead.profile_url} · "${quote.slice(0, 400)}"`, given_at: now, created_by: dev.user_id });
  if (ce && ce.code !== "23505") throw new Error(ce.message);
  if (lead.prospect_id) await admin.from("mk_prospects").update({ contact_id: cid, email: em }).eq("id", lead.prospect_id);
  if (camp?.series_id && cid) {
    let list = camp.list_id as string | null;
    if (list) { const { data: l } = await admin.from("marketing_lists").select("id").eq("id", list).maybeSingle(); if (!l) list = null; }
    if (!list) {
      const { data: l } = await admin.from("marketing_lists").insert({ tenant_id: lead.tenant_id, name: `${camp.name} · con permiso`, description: "People who said yes in direct messages (Maya › Messages).", entity: "contacts", kind: "static", definition: {}, created_by: dev.user_id }).select("id").single();
      list = (l as any)?.id ?? null;
      if (list) await admin.from("mk_dm_campaigns").update({ list_id: list }).eq("id", camp.id);
    }
    if (list) {
      const { data: m } = await admin.from("marketing_list_members").select("id").eq("list_id", list).eq("contact_id", cid).limit(1);
      if (!(m ?? []).length) await admin.from("marketing_list_members").insert({ tenant_id: lead.tenant_id, list_id: list, contact_id: cid });
      const { data: s } = await admin.from("mk_recurring").select("id, maya, list_id").eq("id", camp.series_id).maybeSingle();
      if (s) {
        const maya = (s as any).maya ?? {};
        const ids: string[] = Array.isArray(maya.list_ids) && maya.list_ids.length ? maya.list_ids : (s as any).list_id ? [(s as any).list_id] : [];
        if (!ids.includes(list)) await admin.from("mk_recurring").update({ maya: { ...maya, list_ids: [...ids, list] } }).eq("id", camp.series_id);
      }
    }
  }
  await admin.from("mk_li_leads").update({ email: em, contact_id: cid }).eq("id", lead.id);
}

async function afterCheck(dev: any, st: any, lead: any, data: any) {
  const now = Date.now(), iso = new Date(now).toISOString();
  const net = (lead.network ?? "linkedin") as Net;
  const msgs = (Array.isArray(data?.messages) ? data.messages : []).slice(-40) as { me: boolean; text: string }[];
  const fresh = await addMsgs(lead, msgs.map((m) => ({ dir: m.me ? "out" as const : "in" as const, kind: "message", body: m.text })));
  const newIn = fresh.filter((m) => m.dir === "in");
  const patch: any = { updated_at: iso, error: null };
  let state = lead.state as string;
  if (data?.connected && state === "invited") { state = "connected"; patch.connected_at = iso; }
  if (newIn.length) { patch.last_in_at = iso; if (state === "invited" || state === "connected") state = "talking"; }
  patch.state = state;
  await admin.from("mk_li_leads").update(patch).eq("id", lead.id);
  const cur = { ...lead, ...patch };
  const who = [cur.first_name, cur.last_name].filter(Boolean).join(" ") || cur.handle || "Someone";

  // they wrote: Maya reads the whole conversation and answers (20–90 min later)
  if (newIn.length) {
    await admin.from("mk_li_actions").update({ status: "cancelled" }).eq("lead_id", lead.id).eq("kind", "message").eq("status", "pending");
    const w = await aiTurn(dev, st, cur, "reply");
    await admin.from("mk_li_leads").update({ intent: String(w?.intent ?? "other"), note: String(w?.why ?? "").slice(0, 400) || null }).eq("id", lead.id);
    if (w?.consent && w?.email) await grant(dev, cur, String(w.consent_quote ?? newIn.map((m) => m.body).join(" ")), String(w.email));
    if (w?.action === "handoff") {
      await admin.from("mk_li_leads").update({ state: "handoff", next_check_at: null }).eq("id", lead.id);
      await tell(dev, `${who} on ${NET_NAME[net]} needs you`, String(w?.why ?? "A question only you can answer."), lead.id);
      return;
    }
    if (w?.text) await queueMsg(st, cur, "reply", String(w.text), rnd(20, 90) * MIN);
    if (w?.goal_met) {
      await admin.from("mk_li_leads").update({ state: "consent", consent_at: iso, intent: "goal", next_check_at: new Date(now + rnd(20, 30) * HOUR).toISOString() }).eq("id", lead.id);
      const camp = await campOf(lead.campaign_id);
      await tell(dev, `${who}: goal reached on ${NET_NAME[net]}`, `${goalOf(camp).label ?? "The goal"}${w?.email ? ` — ${w.email}` : ""}. ${String(w?.why ?? "")}`.slice(0, 300), lead.id);
      return;
    }
    if (w?.action === "stop") await admin.from("mk_li_leads").update({ state: "declined", next_check_at: null }).eq("id", lead.id);
    else await admin.from("mk_li_leads").update({ next_check_at: new Date(now + rnd(4, 7) * HOUR).toISOString() }).eq("id", lead.id);
    return;
  }

  // goal reached already: keep an eye on the conversation for a few days (they may write again), then stop looking
  if (state === "consent") {
    const old = cur.consent_at && now - Date.parse(cur.consent_at) > 10 * DAY;
    await admin.from("mk_li_leads").update({ next_check_at: old ? null : new Date(now + rnd(20, 30) * HOUR).toISOString() }).eq("id", lead.id);
    return;
  }

  // just accepted / followed back: the first message — LinkedIn a day or so later, the others a few hours later
  if (state === "connected") {
    const { data: q } = await admin.from("mk_li_msgs").select("id").eq("lead_id", lead.id).eq("dir", "out").neq("kind", "invite").limit(1);
    const { data: p } = await admin.from("mk_li_actions").select("id").eq("lead_id", lead.id).eq("kind", "message").in("status", ["pending", "claimed"]).limit(1);
    if (!(q ?? []).length && !(p ?? []).length) {
      const w = await aiTurn(dev, st, cur, "opener");
      if (w?.text) await queueMsg(st, cur, "opener", String(w.text), net === "linkedin" ? rnd(16, 40) * HOUR : rnd(2, 8) * HOUR);
    }
    await admin.from("mk_li_leads").update({ next_check_at: new Date(now + rnd(20, 30) * HOUR).toISOString() }).eq("id", lead.id);
    return;
  }

  // invited / followed and nothing back: LinkedIn three weeks, the others two
  if (state === "invited") {
    const old = lead.invited_at && now - Date.parse(lead.invited_at) > (net === "linkedin" ? 21 : 14) * DAY;
    await admin.from("mk_li_leads").update(old ? { state: "no_reply", next_check_at: null } : { next_check_at: new Date(now + rnd(40, 56) * HOUR).toISOString() }).eq("id", lead.id);
    return;
  }

  // talking, the last word was ours: one gentle nudge after ~5 days, then it stops
  if (state === "talking") {
    const quiet = now - Date.parse(cur.last_out_at ?? cur.connected_at ?? iso);
    const lastIn = Date.parse(cur.last_in_at ?? "1970-01-01");
    const ours = Date.parse(cur.last_out_at ?? "1970-01-01") > lastIn;
    if (ours && quiet > 5 * DAY && (cur.followups ?? 0) < 1) {
      const w = await aiTurn(dev, st, cur, "followup");
      if (w?.text) { await queueMsg(st, cur, "followup", String(w.text), rnd(1, 4) * HOUR); await admin.from("mk_li_leads").update({ followups: (cur.followups ?? 0) + 1 }).eq("id", lead.id); }
    } else if (ours && quiet > 7 * DAY && (cur.followups ?? 0) >= 1) {
      await admin.from("mk_li_leads").update({ state: "no_reply", next_check_at: null }).eq("id", lead.id);
      return;
    }
    await admin.from("mk_li_leads").update({ next_check_at: new Date(now + rnd(10, 26) * HOUR).toISOString() }).eq("id", lead.id);
  }
}

/* ---------- the requests ---------- */
async function device(req: Request): Promise<any | null> {
  const t = req.headers.get("x-maya-device");
  if (!t || t.length < 20) return null;
  const { data } = await admin.from("mk_li_devices").select("*").eq("token_hash", await sha(t)).is("revoked_at", null).maybeSingle();
  return data ?? null;
}

const WARN: Record<string, string> = {
  checkpoint: "asked for a security check. Do it yourself there, then resume in Maya › Messages.",
  limit: "says a limit was reached. Maya waits; resume in a few days.",
  restricted: "shows a restriction or a warning on the account. That network stopped — check it before resuming.",
  signed_out: "isn't signed in in Chrome. Sign in, then resume in Maya › Messages.",
};

async function fromDevice(dev: any, b: any): Promise<Response> {
  const now = Date.now(), iso = new Date(now).toISOString();
  const action = String(b?.action ?? "");
  await admin.from("mk_li_devices").update({ last_seen: iso, ...(b?.version ? { version: String(b.version).slice(0, 20) } : {}) }).eq("id", dev.id);
  const st = await settingsOf(dev.tenant_id);

  if (action === "hello") {
    const up: any = {};
    if (b?.li_name) up.li_name = String(b.li_name).slice(0, 120);
    if (b?.li_url) up.li_url = profileOf("linkedin", String(b.li_url)) ?? null;
    if (Object.keys(up).length) await admin.from("mk_li_devices").update(up).eq("id", dev.id);
    return json({ on: !!st.is_on, paused: st.paused_reason ?? null, label: dev.label ?? null });
  }

  if (action === "alert") {
    const net = (NETS.includes(b?.network) ? b.network : "linkedin") as Net;
    await pause(dev.tenant_id, net, `${NET_NAME[net]} ${WARN[String(b?.kind)] ?? "stopped the extension."}${b?.detail ? ` (${String(b.detail).slice(0, 160)})` : ""}`, dev.user_id);
    return json({ ok: true });
  }

  if (action === "next") {
    if (!st.is_on) return json({ wait: 600, why: "off" });
    if (!inWindow(st, now)) return json({ wait: 900, why: "outside_hours" });
    if (dev.next_at && Date.parse(dev.next_at) > now) return json({ wait: Math.ceil((Date.parse(dev.next_at) - now) / 1000), why: "pace" });
    await admin.from("mk_li_actions").update({ status: "pending", claimed_at: null, device_id: null }).eq("tenant_id", dev.tenant_id).eq("status", "claimed").lt("claimed_at", new Date(now - 15 * MIN).toISOString());
    const used = await doneToday(dev.tenant_id, st.tz);
    const live = (n: string) => { const s = netOf(st, n as Net); return s.on && !s.paused; };
    const room = (x: any) => {
      const n = (x.network ?? "linkedin") as Net, s = netOf(st, n), u = usedOf(used, n);
      if (!live(n)) return false;
      if (x.kind === "invite" || (x.kind === "message" && (isCold(x.msg_kind) || (x.msg_kind === "opener" && n !== "linkedin")))) return u.first < s.first;
      return x.kind === "message" ? u.msgs < s.msgs : u.visits < s.visits;
    };
    const { data: due } = await admin.from("mk_li_actions").select("*").eq("tenant_id", dev.tenant_id).eq("status", "pending").lte("due_at", iso).order("due_at", { ascending: true }).limit(30);
    let a: any = ((due ?? []) as any[]).find(room) ?? null;
    if (!a) a = await plan(dev, st, used);
    if (!a) return json({ wait: 1200, why: NETS.some(live) ? "nothing_due" : "paused" });
    const { data: took } = await admin.from("mk_li_actions").update({ status: "claimed", claimed_at: iso, device_id: dev.id }).eq("id", a.id).eq("status", "pending").select("id");
    if (!(took ?? []).length) return json({ wait: 30, why: "race" });
    const gap = a.kind === "check" ? rnd(1.5, 4) : rnd(4, 11);
    await admin.from("mk_li_devices").update({ next_at: new Date(now + gap * MIN).toISOString() }).eq("id", dev.id);
    const { data: lead } = await admin.from("mk_li_leads").select("profile_url, first_name, last_name, handle, network, connected_at").eq("id", a.lead_id).maybeSingle();
    const net = (lead as any)?.network ?? a.network ?? "linkedin";
    // a follow on X when messages were closed is still a follow; on Instagram it is a follow too
    // LinkedIn without a connection (Start with: Direct message): the extension may write through Open Profile / InMail
    const cold = net === "linkedin" && !(lead as any)?.connected_at && liDm(st);
    const li = cold ? { cold: true, inmail: !!st.nets?.linkedin?.inmail, subject: a.result?.subject ?? null } : {};
    return json({ act: { id: a.id, kind: a.kind, network: net, ...li, url: (lead as any)?.profile_url, text: a.body ?? null, name: [(lead as any)?.first_name, (lead as any)?.last_name].filter(Boolean).join(" ") || (lead as any)?.handle || "" } });
  }

  if (action === "done") {
    const { data: a } = await admin.from("mk_li_actions").select("*").eq("id", String(b?.id ?? "")).eq("tenant_id", dev.tenant_id).maybeSingle();
    if (!a) return json({ error: "Unknown action" }, 404);
    const { data: lead } = await admin.from("mk_li_leads").select("*").eq("id", (a as any).lead_id).maybeSingle();
    const net = ((lead as any)?.network ?? "linkedin") as Net;
    if (!b?.ok) {
      const code = String(b?.code ?? "");
      await admin.from("mk_li_actions").update({ status: "failed", done_at: iso, error: String(b?.error ?? code).slice(0, 300), result: b?.data ?? null }).eq("id", (a as any).id);
      if (lead) {
        // X with closed messages: follow instead, and write once they follow back
        if (net === "x" && code === "cannot_message" && (a as any).msg_kind === "opener" && followsFirst(st, net)) {
          await admin.from("mk_li_actions").insert({ tenant_id: dev.tenant_id, lead_id: (lead as any).id, network: net, kind: "invite", body: null, due_at: new Date(windowFrom(st, now + rnd(10, 60) * MIN)).toISOString() });
          await admin.from("mk_li_leads").update({ error: "Their messages are closed: Maya follows them and writes if they follow back.", updated_at: iso }).eq("id", (lead as any).id);
          return json({ ok: true });
        }
        // LinkedIn direct message that couldn't go (no Open Profile, no InMail): an invitation if the user wants one, else skip
        if (net === "linkedin" && isCold((a as any).msg_kind) && ["cannot_message", "needs_inmail"].includes(code) && st.nets?.linkedin?.fallback === "invite") {
          const w = await aiTurn(dev, st, { ...(lead as any), connected_at: null }, "invite").catch(() => null);
          const text = String(w?.text ?? "").trim().slice(0, st.premium ? 300 : 200);
          await admin.from("mk_li_actions").insert({ tenant_id: dev.tenant_id, lead_id: (lead as any).id, network: net, kind: "invite", body: text || null, due_at: new Date(windowFrom(st, now + rnd(10, 60) * MIN)).toISOString() });
          await admin.from("mk_li_leads").update({ error: "They can't get a message without connecting: Maya sends an invitation instead.", updated_at: iso }).eq("id", (lead as any).id);
          return json({ ok: true });
        }
        const gone = ["not_found", "cannot_invite", "cannot_message", "needs_inmail", "out_of_network", "private"].includes(code);
        await admin.from("mk_li_leads").update(gone ? { state: "skipped", error: String(b?.error ?? code).slice(0, 300), next_check_at: null, updated_at: iso } : { error: String(b?.error ?? code).slice(0, 300), next_check_at: new Date(now + 6 * HOUR).toISOString(), updated_at: iso }).eq("id", (lead as any).id);
      }
      return json({ ok: true });
    }
    await admin.from("mk_li_actions").update({ status: "done", done_at: iso, result: b?.data ?? null }).eq("id", (a as any).id);
    if (!lead) return json({ ok: true });
    try {
      if ((a as any).kind === "invite") {
        const already = String(b?.data?.already ?? "");
        if ((a as any).body) await addMsgs(lead, [{ dir: "out", kind: "invite", body: (a as any).body }]);
        if (already === "connected") await admin.from("mk_li_leads").update({ state: "connected", connected_at: iso, next_check_at: iso, updated_at: iso }).eq("id", (lead as any).id);
        else {
          await admin.from("mk_li_leads").update({ state: "invited", invited_at: iso, next_check_at: new Date(now + (net === "linkedin" ? rnd(36, 54) : rnd(20, 40)) * HOUR).toISOString(), updated_at: iso }).eq("id", (lead as any).id);
          // Instagram: after the follow, the first message a little later (it lands in their requests)
          if (startOf(st, net) === "follow") {
            const w = await aiTurn(dev, st, lead, "opener");
            if (w?.text) await queueMsg(st, { ...(lead as any), state: "invited" }, "opener", String(w.text), rnd(45, 180) * MIN);
          }
        }
      } else if ((a as any).kind === "message") {
        await addMsgs(lead, [{ dir: "out", kind: (a as any).msg_kind ?? "message", body: (a as any).body }]);
        const st0 = (lead as any).state;
        const nx = ["queued", "invited", "connected"].includes(st0) ? "talking" : st0;
        await admin.from("mk_li_leads").update({ state: nx, last_out_at: iso, ...(st0 === "queued" ? { invited_at: iso } : {}), next_check_at: new Date(now + rnd(3, 6) * HOUR).toISOString(), updated_at: iso }).eq("id", (lead as any).id);
      } else if ((a as any).kind === "check") {
        await afterCheck(dev, st, lead, b?.data ?? {});
      }
    } catch (e) {
      await admin.from("mk_li_leads").update({ error: errMsg(e).slice(0, 300), next_check_at: new Date(now + 6 * HOUR).toISOString() }).eq("id", (lead as any).id);
      if (/AI is switched off|allowance/i.test(errMsg(e))) await pause(dev.tenant_id, null, errMsg(e), dev.user_id);
    }
    return json({ ok: true });
  }
  return json({ error: "Unknown action" }, 400);
}

async function fromApp(req: Request, b: any): Promise<Response> {
  const asUser = createClient(URL_, ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: u } = await asUser.auth.getUser();
  if (!u?.user) return json({ error: "Sign in first." }, 401);
  const { data: tenant } = await asUser.rpc("current_tenant");
  if (!tenant) return json({ error: "No company." }, 403);
  const action = String(b?.action ?? "");
  if (action === "pair") {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const token = btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const { error } = await admin.from("mk_li_devices").insert({ tenant_id: tenant, user_id: u.user.id, token_hash: await sha(token), label: String(b?.label ?? "Chrome").slice(0, 60) });
    if (error) return json({ error: error.message }, 500);
    return json({ code: b64url(JSON.stringify({ u: URL_, a: ANON, t: token })) });
  }
  if (action === "revoke") {
    await admin.from("mk_li_devices").update({ revoked_at: new Date().toISOString() }).eq("id", String(b?.device ?? "")).eq("tenant_id", tenant);
    return json({ ok: true });
  }
  if (action === "resume") {
    const st = await settingsOf(tenant as string);
    const net = NETS.includes(b?.network) ? (b.network as Net) : null;
    const nets = { ...(st.nets ?? {}) };
    for (const n of NETS) if (n !== "linkedin" && (!net || net === n) && nets[n]) nets[n] = { ...nets[n], paused: null, paused_at: null };
    await admin.from("mk_li_settings").update({ ...(!net || net === "linkedin" ? { paused_reason: null, paused_at: null } : {}), nets, updated_by: u.user.id, updated_at: new Date().toISOString() }).eq("tenant_id", tenant);
    return json({ ok: true });
  }
  if (action === "skip") {
    const id = String(b?.lead ?? "");
    await admin.from("mk_li_leads").update({ state: "skipped", next_check_at: null, updated_at: new Date().toISOString() }).eq("id", id).eq("tenant_id", tenant);
    await admin.from("mk_li_actions").update({ status: "cancelled" }).eq("lead_id", id).eq("status", "pending");
    return json({ ok: true });
  }
  if (action === "say") {
    const id = String(b?.lead ?? ""), text = String(b?.text ?? "").trim().slice(0, 1900);
    if (!text) return json({ error: "Write the message first." }, 400);
    const { data: lead } = await admin.from("mk_li_leads").select("*").eq("id", id).eq("tenant_id", tenant).maybeSingle();
    if (!lead) return json({ error: "Not found" }, 404);
    await admin.from("mk_li_actions").update({ status: "cancelled" }).eq("lead_id", id).eq("kind", "message").eq("status", "pending");
    await admin.from("mk_li_actions").insert({ tenant_id: tenant, lead_id: id, network: (lead as any).network ?? "linkedin", kind: "message", msg_kind: "message", body: text, due_at: new Date().toISOString() });
    if ((lead as any).state === "handoff") await admin.from("mk_li_leads").update({ state: "talking", next_check_at: new Date(Date.now() + 4 * HOUR).toISOString() }).eq("id", id);
    return json({ ok: true });
  }
  if (action === "find") {
    const { data: camp } = await admin.from("mk_dm_campaigns").select("*").eq("id", String(b?.campaign ?? "")).eq("tenant_id", tenant).maybeSingle();
    if (!camp) return json({ error: "That campaign isn't there any more." }, 404);
    try { return json({ note: await findFor({ tenant_id: tenant as string, user_id: u.user.id }, camp) }); }
    catch (e) { return json({ error: errMsg(e) }); }
  }
  return json({ error: "Unknown action" }, 400);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  campCache.clear();
  try {
    const b = await req.json().catch(() => ({}));
    if (req.headers.get("x-maya-device")) {
      const dev = await device(req);
      if (!dev) return json({ error: "This extension isn't connected (or was disconnected). Paste a new code from Maya › Messages.", code: "unpaired" }, 401);
      return await fromDevice(dev, b);
    }
    return await fromApp(req, b);
  } catch (e) {
    return json({ error: errMsg(e) }, 500);
  }
});
