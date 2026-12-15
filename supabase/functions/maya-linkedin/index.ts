import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/* =====================================================================
   maya-linkedin — BASE · Maya asks for permission on LinkedIn before any e-mail (SQL 213, 2026-12-15).
   Source: supabase/functions/maya-linkedin/index.ts (made by the Base chat).

   Where cold e-mail needs prior consent (Privacy › "Only with consent": Spain's LSSI art. 21…), Maya starts on
   LinkedIn: an invitation with a short note → an open question once they accept → when the conversation goes well, the
   offer of the report "by e-mail?" → their yes is saved as a consent (mk_consents, source LinkedIn, their words) and
   they join the campaign chosen in Maya › LinkedIn, so the e-mails start. Nothing is sold on LinkedIn.

   The actions run in the user's own Chrome, in the "Maya for LinkedIn" extension (extensions/maya-linkedin), which
   asks this function for one action at a time and reports what it saw. Everything at a person's pace: only within the
   hours and days set, a few minutes between actions, at most N invitations / messages / profile visits a day; a reply
   is answered 20–90 min later, the first message a day or so after they accept. Any LinkedIn warning, verification or
   sign-out pauses everything until someone resumes it in the app — it never tries to get past one.

   From the app (signed in):
     POST { action: "pair", label? }         → { code }   a one-time connection code for the extension (u, a, t in base64)
     POST { action: "revoke", device }       → { ok }
     POST { action: "resume" }               → { ok }     after a pause
     POST { action: "skip", lead }           → { ok }     never write to this person again
     POST { action: "say", lead, text }      → { ok }     a message written by hand, sent by the extension next
   From the extension (header x-maya-device: its token):
     POST { action: "hello", li_name?, li_url?, version? } → { on, paused, label }
     POST { action: "next" }                 → { wait: seconds, why } | { act: { id, kind, url, text, name } }
     POST { action: "done", id, ok, code?, error?, data? }   data (check): { connected, pending, messages: [{ me, text }] }
     POST { action: "alert", kind, detail }  → pauses (kind: checkpoint · limit · restricted · signed_out · other)

   Writing (the invitation note, the messages, reading their replies): ai-gateway job "li_turn" (x-cs-cron), within the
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

async function sha(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const norm = (s: string) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const b64url = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** https://www.linkedin.com/in/<slug>/ — the one form a profile is kept in */
function profileUrl(raw: string): string | null {
  const m = String(raw ?? "").match(/linkedin\.com\/in\/([^/?#\s]+)/i);
  return m ? `https://www.linkedin.com/in/${decodeURIComponent(m[1]).toLowerCase()}/` : null;
}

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
  : iso === "IT" ? "it" : ["FR", "BE", "LU"].includes(iso) ? "fr" : iso === "NL" ? "nl" : "en";

/* ---------- time: the window set in Maya › LinkedIn, in its time zone ---------- */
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
/** the first moment from `at` inside the window (half-hour steps, a week at most), plus a few minutes so it isn't on the dot */
function windowFrom(st: any, at: number): number {
  let t = at;
  for (let i = 0; i < 7 * 48 && !inWindow(st, t); i++) t += 30 * MIN;
  return t === at ? t : t + rnd(2, 25) * MIN;
}
const dayStart = (tz: string) => { const l = local(tz); return Date.now() - ((l.h * 60 + l.m) * 60 + l.s) * 1000; };

/* ---------- the company's pieces ---------- */
async function settingsOf(tenant: string): Promise<any> {
  const { data } = await admin.from("mk_li_settings").select("*").eq("tenant_id", tenant).maybeSingle();
  return data ?? { tenant_id: tenant, is_on: false, invites_day: 12, msgs_day: 25, visits_day: 60, hour_from: 9, hour_to: 18, days: [1, 2, 3, 4, 5], tz: "Europe/Madrid", hooks: ["question", "report"], tone: "cercano y profesional", premium: false, min_score: 0 };
}
async function countriesOf(tenant: string, st: any): Promise<string[]> {
  if (Array.isArray(st.countries) && st.countries.length) return st.countries.map(isoOf).filter(Boolean);
  const { data } = await admin.from("mk_privacy").select("consent_countries").eq("tenant_id", tenant).maybeSingle();
  const xs = ((data as any)?.consent_countries ?? []) as string[];
  return xs.length ? xs.map(isoOf).filter(Boolean) : ["ES"];
}
async function pause(tenant: string, reason: string, user?: string | null) {
  await admin.from("mk_li_settings").upsert({ tenant_id: tenant, paused_reason: reason, paused_at: new Date().toISOString() }, { onConflict: "tenant_id" });
  await admin.from("mk_li_actions").update({ status: "pending", claimed_at: null, device_id: null }).eq("tenant_id", tenant).eq("status", "claimed");
  if (user) { try { await admin.rpc("alert_push", { p_user: user, p_tenant: tenant, p_kind: "mk_linkedin", p_title: "Maya paused LinkedIn", p_body: reason, p_ref_type: null, p_ref_id: null, p_at: new Date().toISOString() }); } catch { /* never block */ } }
}
async function tell(dev: any, title: string, body: string, lead?: string) {
  try { await admin.rpc("alert_push", { p_user: dev.user_id, p_tenant: dev.tenant_id, p_kind: "mk_linkedin", p_title: title, p_body: body, p_ref_type: lead ? "mk_li_lead" : null, p_ref_id: lead ?? null, p_at: new Date().toISOString() }); } catch { /* never block */ }
}

/* ---------- the writing: ai-gateway li_turn ---------- */
async function aiTurn(dev: any, st: any, lead: any, stage: "invite" | "opener" | "reply" | "followup"): Promise<any> {
  const [{ data: k }, { data: tn }, { data: ab }, { data: msgs }] = await Promise.all([
    admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle(),
    admin.from("tenants").select("name").eq("id", dev.tenant_id).maybeSingle(),
    admin.from("company_about").select("website, about, customers").eq("tenant_id", dev.tenant_id).maybeSingle(),
    admin.from("mk_li_msgs").select("dir, kind, body, at").eq("lead_id", lead.id).order("at", { ascending: true }).limit(40),
  ]);
  if (!(k as any)?.key) throw new Error("The server key for scheduled jobs (cs_cron_key) is missing.");
  const r = await fetch(`${URL_}/functions/v1/ai-gateway`, {
    method: "POST", signal: AbortSignal.timeout(60_000),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${SVC}`, apikey: SVC, "x-cs-cron": (k as any).key },
    body: JSON.stringify({
      action: "li_turn", tenant: dev.tenant_id, user: dev.user_id, stage,
      seller: { person: dev.li_name ?? null, company: (tn as any)?.name ?? "", website: (ab as any)?.website ?? null, about: (ab as any)?.about ?? null, customers: (ab as any)?.customers ?? null },
      lead: { first_name: lead.first_name, last_name: lead.last_name, title: lead.title, company: lead.company, industry: lead.industry, country: lead.country, lang: lead.lang, email: lead.email ?? null },
      history: ((msgs ?? []) as any[]).map((m) => ({ me: m.dir === "out", kind: m.kind, text: m.body })),
      settings: { hooks: st.hooks ?? ["question", "report"], report_title: st.report_title ?? null, report_desc: st.report_desc ?? null, report_url: st.report_url ?? null, tone: st.tone ?? null, premium: !!st.premium },
    }),
  });
  const b = await r.json().catch(() => ({}));
  if (b?.error) throw new Error(b.error === "ai_off" ? "The AI is switched off or this month's allowance is used up." : String(b.error));
  return b;
}

/* ---------- the plan: what the extension does next ---------- */
async function doneToday(tenant: string, tz: string) {
  const since = new Date(dayStart(tz)).toISOString();
  const { data } = await admin.from("mk_li_actions").select("kind").eq("tenant_id", tenant).in("status", ["done", "claimed"]).gte("claimed_at", since).limit(2000);
  const n = { invite: 0, message: 0, check: 0 };
  for (const r of (data ?? []) as any[]) n[r.kind as "invite"] = (n[r.kind as "invite"] ?? 0) + 1;
  return n;
}

/** the next person to invite: a found prospect in a consent country, with a LinkedIn profile, not tried before */
async function newLead(tenant: string, st: any): Promise<any | null> {
  const cs = await countriesOf(tenant, st);
  for (let page = 0; page < 5; page++) {
    const { data: ps } = await admin.from("mk_prospects").select("id, first_name, last_name, title, country, linkedin, company_name, company_industry, email, contact_id, score")
      .eq("tenant_id", tenant).eq("status", "found").not("linkedin", "is", null).gte("score", st.min_score ?? 0)
      .order("score", { ascending: false, nullsFirst: false }).range(page * 200, page * 200 + 199);
    const cand = ((ps ?? []) as any[]).map((p) => ({ ...p, url: profileUrl(p.linkedin), iso: isoOf(p.country) })).filter((p) => p.url && cs.includes(p.iso));
    if (!cand.length) { if ((ps ?? []).length < 200) return null; continue; }
    const { data: have } = await admin.from("mk_li_leads").select("profile_url").eq("tenant_id", tenant).in("profile_url", cand.map((p) => p.url));
    const seen = new Set(((have ?? []) as any[]).map((h) => h.profile_url));
    const p = cand.find((x) => !seen.has(x.url));
    if (!p) continue;
    const { data: lead, error } = await admin.from("mk_li_leads").insert({
      tenant_id: tenant, prospect_id: p.id, contact_id: p.contact_id, profile_url: p.url, first_name: p.first_name, last_name: p.last_name, title: p.title,
      company: p.company_name, industry: p.company_industry, country: p.iso, lang: langOf(p.iso), email: p.email ?? null, state: "queued",
    }).select("*").single();
    if (error) continue;
    return lead;
  }
  return null;
}

async function plan(dev: any, st: any, used: { invite: number; message: number; check: number }): Promise<any | null> {
  const now = Date.now(), iso = new Date(now).toISOString();
  // 1 · people to look at again (did they accept? did they write?)
  if (used.check < st.visits_day) {
    const { data: due } = await admin.from("mk_li_leads").select("id").eq("tenant_id", dev.tenant_id).in("state", ["invited", "connected", "talking"])
      .lte("next_check_at", iso).order("next_check_at", { ascending: true }).limit(1);
    const l = ((due ?? []) as any[])[0];
    if (l) {
      const { data: busy } = await admin.from("mk_li_actions").select("id").eq("lead_id", l.id).in("status", ["pending", "claimed"]).eq("kind", "check").limit(1);
      if (!(busy ?? []).length) {
        const { data: a } = await admin.from("mk_li_actions").insert({ tenant_id: dev.tenant_id, lead_id: l.id, kind: "check", due_at: iso }).select("*").single();
        if (a) return a;
      }
    }
  }
  // 2 · a new invitation
  if (used.invite < st.invites_day) {
    const { data: wait } = await admin.from("mk_li_actions").select("id").eq("tenant_id", dev.tenant_id).eq("kind", "invite").in("status", ["pending", "claimed"]).limit(1);
    if ((wait ?? []).length) return null;
    const lead = await newLead(dev.tenant_id, st);
    if (!lead) return null;
    try {
      const w = await aiTurn(dev, st, lead, "invite");
      const max = st.premium ? 300 : 200;
      const text = String(w?.text ?? "").trim().slice(0, max);
      const { data: a } = await admin.from("mk_li_actions").insert({ tenant_id: dev.tenant_id, lead_id: lead.id, kind: "invite", body: text || null, due_at: iso }).select("*").single();
      return a;
    } catch (e) {
      await admin.from("mk_li_leads").update({ state: "failed", error: errMsg(e).slice(0, 300), updated_at: iso }).eq("id", lead.id);
      if (/AI is switched off|allowance/i.test(errMsg(e))) await pause(dev.tenant_id, errMsg(e), dev.user_id);
      return null;
    }
  }
  return null;
}

/* ---------- what came back from LinkedIn ---------- */
async function addMsgs(lead: any, rows: { dir: "in" | "out"; kind: string; body: string }[]): Promise<any[]> {
  const ins = [];
  for (const r of rows) { const body = String(r.body ?? "").trim(); if (body) ins.push({ tenant_id: lead.tenant_id, lead_id: lead.id, dir: r.dir, kind: r.kind, body: body.slice(0, 4000), hash: await sha(`${r.dir}|${norm(body)}`) }); }
  if (!ins.length) return [];
  const { data } = await admin.from("mk_li_msgs").upsert(ins, { onConflict: "lead_id,dir,hash", ignoreDuplicates: true }).select("id, dir, body");
  return (data ?? []) as any[];
}

/** a message for this person, at a human moment */
async function queueMsg(st: any, lead: any, kind: string, text: string, delayMs: number) {
  await admin.from("mk_li_actions").update({ status: "cancelled" }).eq("lead_id", lead.id).eq("kind", "message").eq("status", "pending");
  const due = windowFrom(st, Date.now() + delayMs);
  await admin.from("mk_li_actions").insert({ tenant_id: lead.tenant_id, lead_id: lead.id, kind: "message", msg_kind: kind, body: text, due_at: new Date(due).toISOString() });
}

/** their yes: a consent, a contact, and the campaign chosen in Maya › LinkedIn */
async function grant(dev: any, st: any, lead: any, quote: string, email: string) {
  const em = email.trim().toLowerCase(), now = new Date().toISOString();
  let cid: string | null = lead.contact_id ?? null;
  if (!cid) { const { data: c } = await admin.from("contacts").select("id").eq("tenant_id", lead.tenant_id).ilike("email", em).limit(1); cid = ((c ?? []) as any[])[0]?.id ?? null; }
  if (!cid) {
    const { data: c } = await admin.from("contacts").insert({ tenant_id: lead.tenant_id, first_name: lead.first_name, last_name: lead.last_name, position: lead.title, email: em, country: lead.country, linkedin: lead.profile_url }).select("id").single();
    cid = (c as any)?.id ?? null;
  }
  const { error: ce } = await admin.from("mk_consents").insert({ tenant_id: lead.tenant_id, email: em, basis: "consent", source: "LinkedIn", note: `${lead.profile_url} · "${quote.slice(0, 400)}"`, given_at: now, created_by: dev.user_id });
  if (ce && ce.code !== "23505") throw new Error(ce.message);
  if (lead.prospect_id) await admin.from("mk_prospects").update({ contact_id: cid, email: em }).eq("id", lead.prospect_id);
  // the campaign: a static list "LinkedIn · con permiso" that the campaign also sends to
  if (st.series_id && cid) {
    let list = st.list_id as string | null;
    if (list) { const { data: l } = await admin.from("marketing_lists").select("id").eq("id", list).maybeSingle(); if (!l) list = null; }
    if (!list) {
      const { data: l } = await admin.from("marketing_lists").insert({ tenant_id: lead.tenant_id, name: "LinkedIn · con permiso", description: "People who said yes on LinkedIn (Maya › LinkedIn).", entity: "contacts", kind: "static", definition: {}, created_by: dev.user_id }).select("id").single();
      list = (l as any)?.id ?? null;
      if (list) await admin.from("mk_li_settings").update({ list_id: list }).eq("tenant_id", lead.tenant_id);
    }
    if (list) {
      const { data: m } = await admin.from("marketing_list_members").select("id").eq("list_id", list).eq("contact_id", cid).limit(1);
      if (!(m ?? []).length) await admin.from("marketing_list_members").insert({ tenant_id: lead.tenant_id, list_id: list, contact_id: cid });
      const { data: s } = await admin.from("mk_recurring").select("id, maya, list_id").eq("id", st.series_id).maybeSingle();
      if (s) {
        const maya = (s as any).maya ?? {};
        const ids: string[] = Array.isArray(maya.list_ids) && maya.list_ids.length ? maya.list_ids : (s as any).list_id ? [(s as any).list_id] : [];
        if (!ids.includes(list)) await admin.from("mk_recurring").update({ maya: { ...maya, list_ids: [...ids, list] } }).eq("id", st.series_id);
      }
    }
  }
  await admin.from("mk_li_leads").update({ state: "consent", consent_at: now, email: em, contact_id: cid, intent: "permission", updated_at: now, next_check_at: null }).eq("id", lead.id);
  await tell(dev, `${[lead.first_name, lead.last_name].filter(Boolean).join(" ")} said yes on LinkedIn`, `${em} — the e-mails can start.`, lead.id);
}

async function afterCheck(dev: any, st: any, lead: any, data: any) {
  const now = Date.now(), iso = new Date(now).toISOString();
  const msgs = (Array.isArray(data?.messages) ? data.messages : []).slice(-40) as { me: boolean; text: string }[];
  const fresh = await addMsgs(lead, msgs.map((m) => ({ dir: m.me ? "out" as const : "in" as const, kind: m.me ? "message" : "message", body: m.text })));
  const newIn = fresh.filter((m) => m.dir === "in");
  const patch: any = { updated_at: iso, error: null };
  let state = lead.state as string;
  if (data?.connected && state === "invited") { state = "connected"; patch.connected_at = iso; }
  if (newIn.length) { patch.last_in_at = iso; if (state === "invited" || state === "connected") state = "talking"; }
  patch.state = state;
  await admin.from("mk_li_leads").update(patch).eq("id", lead.id);
  const cur = { ...lead, ...patch };

  // they wrote: Maya reads the whole conversation and answers (20–90 min later)
  if (newIn.length) {
    await admin.from("mk_li_actions").update({ status: "cancelled" }).eq("lead_id", lead.id).eq("kind", "message").eq("status", "pending");
    const w = await aiTurn(dev, st, cur, "reply");
    const intent = String(w?.intent ?? "other");
    await admin.from("mk_li_leads").update({ intent, note: String(w?.why ?? "").slice(0, 400) || null }).eq("id", lead.id);
    if (w?.consent && w?.email) await grant(dev, st, cur, String(w.consent_quote ?? newIn.map((m) => m.body).join(" ")), String(w.email));
    if (w?.action === "handoff") {
      await admin.from("mk_li_leads").update({ state: "handoff", next_check_at: null }).eq("id", lead.id);
      await tell(dev, `${cur.first_name ?? "Someone"} on LinkedIn needs you`, String(w?.why ?? "A question only you can answer."), lead.id);
      return;
    }
    if (w?.text) await queueMsg(st, cur, "reply", String(w.text), rnd(20, 90) * MIN);
    if (w?.action === "stop" && !(w?.consent && w?.email)) await admin.from("mk_li_leads").update({ state: "declined", next_check_at: null }).eq("id", lead.id);
    else if (!(w?.consent && w?.email)) await admin.from("mk_li_leads").update({ next_check_at: new Date(now + rnd(4, 7) * HOUR).toISOString() }).eq("id", lead.id);
    return;
  }

  // just accepted: the first message a day or so later
  if (state === "connected") {
    const { data: q } = await admin.from("mk_li_msgs").select("id").eq("lead_id", lead.id).eq("dir", "out").neq("kind", "invite").limit(1);
    const { data: p } = await admin.from("mk_li_actions").select("id").eq("lead_id", lead.id).eq("kind", "message").in("status", ["pending", "claimed"]).limit(1);
    if (!(q ?? []).length && !(p ?? []).length) {
      const w = await aiTurn(dev, st, cur, "opener");
      if (w?.text) await queueMsg(st, cur, "opener", String(w.text), rnd(16, 40) * HOUR);
    }
    await admin.from("mk_li_leads").update({ next_check_at: new Date(now + rnd(20, 30) * HOUR).toISOString() }).eq("id", lead.id);
    return;
  }

  // invited and not accepted after three weeks: left there
  if (state === "invited") {
    const old = lead.invited_at && now - Date.parse(lead.invited_at) > 21 * DAY;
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

async function fromDevice(dev: any, b: any): Promise<Response> {
  const now = Date.now(), iso = new Date(now).toISOString();
  const action = String(b?.action ?? "");
  await admin.from("mk_li_devices").update({ last_seen: iso, ...(b?.version ? { version: String(b.version).slice(0, 20) } : {}) }).eq("id", dev.id);
  const st = await settingsOf(dev.tenant_id);

  if (action === "hello") {
    const up: any = {};
    if (b?.li_name) up.li_name = String(b.li_name).slice(0, 120);
    if (b?.li_url) up.li_url = profileUrl(String(b.li_url)) ?? null;
    if (Object.keys(up).length) await admin.from("mk_li_devices").update(up).eq("id", dev.id);
    return json({ on: !!st.is_on, paused: st.paused_reason ?? null, label: dev.label ?? null });
  }

  if (action === "alert") {
    const kinds: Record<string, string> = {
      checkpoint: "LinkedIn asked for a security check. Do it yourself in LinkedIn, then resume in Maya › LinkedIn.",
      limit: "LinkedIn says the invitation limit was reached. Maya waits; resume in a few days.",
      restricted: "LinkedIn shows a restriction or a warning on the account. Everything stopped — check LinkedIn before resuming.",
      signed_out: "Chrome isn't signed in to LinkedIn. Sign in, then resume in Maya › LinkedIn.",
    };
    await pause(dev.tenant_id, `${kinds[String(b?.kind)] ?? "The extension stopped."}${b?.detail ? ` (${String(b.detail).slice(0, 160)})` : ""}`, dev.user_id);
    return json({ ok: true });
  }

  if (action === "next") {
    if (!st.is_on) return json({ wait: 600, why: "off" });
    if (st.paused_reason) return json({ wait: 600, why: "paused" });
    if (!inWindow(st, now)) return json({ wait: 900, why: "outside_hours" });
    if (dev.next_at && Date.parse(dev.next_at) > now) return json({ wait: Math.ceil((Date.parse(dev.next_at) - now) / 1000), why: "pace" });
    // anything claimed and never reported for 15 minutes goes back to the queue
    await admin.from("mk_li_actions").update({ status: "pending", claimed_at: null, device_id: null }).eq("tenant_id", dev.tenant_id).eq("status", "claimed").lt("claimed_at", new Date(now - 15 * MIN).toISOString());
    const used = await doneToday(dev.tenant_id, st.tz);
    const room = (k: string) => k === "invite" ? used.invite < st.invites_day : k === "message" ? used.message < st.msgs_day : used.check < st.visits_day;
    const { data: due } = await admin.from("mk_li_actions").select("*").eq("tenant_id", dev.tenant_id).eq("status", "pending").lte("due_at", iso).order("due_at", { ascending: true }).limit(20);
    let a: any = ((due ?? []) as any[]).find((x) => room(x.kind)) ?? null;
    if (!a) a = await plan(dev, st, used);
    if (!a) return json({ wait: 1200, why: used.invite >= st.invites_day ? "daily_limit" : "nothing_due" });
    const { data: took } = await admin.from("mk_li_actions").update({ status: "claimed", claimed_at: iso, device_id: dev.id }).eq("id", a.id).eq("status", "pending").select("id");
    if (!(took ?? []).length) return json({ wait: 30, why: "race" });
    // a person's pace: a few minutes after a message or an invitation, a little less after a look
    const gap = a.kind === "check" ? rnd(1.5, 4) : rnd(4, 11);
    await admin.from("mk_li_devices").update({ next_at: new Date(now + gap * MIN).toISOString() }).eq("id", dev.id);
    const { data: lead } = await admin.from("mk_li_leads").select("profile_url, first_name, last_name").eq("id", a.lead_id).maybeSingle();
    return json({ act: { id: a.id, kind: a.kind, url: (lead as any)?.profile_url, text: a.body ?? null, name: [(lead as any)?.first_name, (lead as any)?.last_name].filter(Boolean).join(" ") } });
  }

  if (action === "done") {
    const { data: a } = await admin.from("mk_li_actions").select("*").eq("id", String(b?.id ?? "")).eq("tenant_id", dev.tenant_id).maybeSingle();
    if (!a) return json({ error: "Unknown action" }, 404);
    const { data: lead } = await admin.from("mk_li_leads").select("*").eq("id", (a as any).lead_id).maybeSingle();
    if (!b?.ok) {
      const code = String(b?.code ?? "");
      await admin.from("mk_li_actions").update({ status: "failed", done_at: iso, error: String(b?.error ?? code).slice(0, 300), result: b?.data ?? null }).eq("id", (a as any).id);
      if (lead) {
        const gone = ["not_found", "cannot_invite", "cannot_message", "out_of_network"].includes(code);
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
        if (already === "connected") { await admin.from("mk_li_leads").update({ state: "connected", connected_at: iso, next_check_at: iso, updated_at: iso }).eq("id", (lead as any).id); }
        else await admin.from("mk_li_leads").update({ state: "invited", invited_at: iso, next_check_at: new Date(now + rnd(36, 54) * HOUR).toISOString(), updated_at: iso }).eq("id", (lead as any).id);
      } else if ((a as any).kind === "message") {
        await addMsgs(lead, [{ dir: "out", kind: (a as any).msg_kind ?? "message", body: (a as any).body }]);
        const nx = (lead as any).state === "connected" ? "talking" : (lead as any).state;
        await admin.from("mk_li_leads").update({ state: nx, last_out_at: iso, next_check_at: new Date(now + rnd(3, 6) * HOUR).toISOString(), updated_at: iso }).eq("id", (lead as any).id);
      } else if ((a as any).kind === "check") {
        await afterCheck(dev, st, lead, b?.data ?? {});
      }
    } catch (e) {
      await admin.from("mk_li_leads").update({ error: errMsg(e).slice(0, 300), next_check_at: new Date(now + 6 * HOUR).toISOString() }).eq("id", (lead as any).id);
      if (/AI is switched off|allowance/i.test(errMsg(e))) await pause(dev.tenant_id, errMsg(e), dev.user_id);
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
    await admin.from("mk_li_settings").update({ paused_reason: null, paused_at: null, updated_by: u.user.id, updated_at: new Date().toISOString() }).eq("tenant_id", tenant);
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
    await admin.from("mk_li_actions").insert({ tenant_id: tenant, lead_id: id, kind: "message", msg_kind: "message", body: text, due_at: new Date().toISOString() });
    if ((lead as any).state === "handoff") await admin.from("mk_li_leads").update({ state: "talking", next_check_at: new Date(Date.now() + 4 * HOUR).toISOString() }).eq("id", id);
    return json({ ok: true });
  }
  return json({ error: "Unknown action" }, 400);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json().catch(() => ({}));
    if (req.headers.get("x-maya-device")) {
      const dev = await device(req);
      if (!dev) return json({ error: "This extension isn't connected (or was disconnected). Paste a new code from Maya › LinkedIn.", code: "unpaired" }, 401);
      return await fromDevice(dev, b);
    }
    return await fromApp(req, b);
  } catch (e) {
    return json({ error: errMsg(e) }, 500);
  }
});
