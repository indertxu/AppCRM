// Supabase Edge Function: mail-signals — what comes back from a client's mailbox that isn't the client (163_cs_mail_signals.sql)
//   cron   — hourly at :03 (x-cs-cron header, mail_signals_due()), before the CS run at :07: every company
//   check  — your company, now ({ action: "check" })
//   message — one e-mail a client sent us, in full ({ action: "message", message_id }): from the synced ticket mailbox, else Outlook
// Reads the mailboxes cs-engine reads (each person's Outlook with mail, or the organisation's access; the team mailboxes)
// and the synced ticket mailboxes, and sorts out:
//   auto          an automatic reply (out of office, autoresponder, "declined (away)") — not a reply, not an open
//   left_company  "X no longer works here / has left the company" (with the new person when it says who)
//   mailbox_gone  "this address doesn't exist" (a non-delivery report, 5.1.1…) or "this mailbox is no longer in use"
//   bounce        any other delivery failure
// Writes mail_signals; cs_apply_mail_signals() marks the log, takes back the replies that were automatic and opens the contact changes.
// Secrets: MS_CLIENT_ID, MS_CLIENT_SECRET (the same Microsoft app as cs-engine).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MS_CLIENT_ID = Deno.env.get("MS_CLIENT_ID")!;
const MS_CLIENT_SECRET = Deno.env.get("MS_CLIENT_SECRET")!;
const TOKEN_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const GRAPH = "https://graph.microsoft.com/v1.0";
const BASE_SCOPE = "Calendars.ReadWrite offline_access User.Read";
const DAY = 86400000;
const FIRST_DAYS = 14;   // older automatic replies are found by their subject (cs_apply_mail_signals)

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const lc = (s: unknown) => String(s ?? "").trim().toLowerCase();
const dom = (e: unknown) => lc(e).split("@")[1] ?? "";
const EMAIL_OK = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/* ---------------- Outlook access (as cs-engine) ---------------- */
const normScopes = (s: unknown) => String(s ?? "").split(/\s+/).filter(Boolean).map((x) => x.replace(/^https:\/\/graph\.microsoft\.com\//i, "")).join(" ");
const hasMail = (scopes: string | null | undefined) => /(^|\s)Mail\.Read/i.test(normScopes(scopes));
function scopeOfRow(row: any): string {
  const sc = normScopes(row?.scopes);
  if (!sc) return BASE_SCOPE;
  const parts = new Set(sc.split(" ").filter((x) => !/^(openid|profile|email)$/i.test(x)));
  parts.add("offline_access");
  return [...parts].join(" ");
}
async function accessTokenFor(userId: string): Promise<string | null> {
  const { data } = await admin.from("outlook_tokens").select("*").eq("user_id", userId).maybeSingle();
  if (!data) return null;
  if (Date.now() < new Date((data as any).expires_at).getTime() - 60_000) return (data as any).access_token;
  const res = await fetch(TOKEN_URL, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: MS_CLIENT_ID, client_secret: MS_CLIENT_SECRET, grant_type: "refresh_token", refresh_token: (data as any).refresh_token, scope: scopeOfRow(data) }),
  });
  if (!res.ok) return null;
  const tok = await res.json();
  await admin.from("outlook_tokens").update({
    access_token: tok.access_token, refresh_token: tok.refresh_token ?? (data as any).refresh_token,
    expires_at: new Date(Date.now() + (tok.expires_in ?? 3600) * 1000).toISOString(),
  }).eq("user_id", userId);
  return tok.access_token;
}
const appTokens = new Map<string, string | null>();
async function appToken(domain: string): Promise<string | null> {
  if (!domain) return null;
  if (appTokens.has(domain)) return appTokens.get(domain)!;
  let tok: string | null = null;
  try {
    const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(domain)}/oauth2/v2.0/token`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: MS_CLIENT_ID, client_secret: MS_CLIENT_SECRET, grant_type: "client_credentials", scope: "https://graph.microsoft.com/.default" }),
    });
    if (res.ok) {
      const j = await res.json();
      const roles: string[] = (() => { try { return JSON.parse(atob(String(j.access_token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).roles ?? []; } catch { return []; } })();
      if (roles.some((r) => /^Mail\.(Read|ReadBasic|ReadWrite)(\.All)?$/i.test(r))) tok = j.access_token;
    }
  } catch { /* no organisation access */ }
  appTokens.set(domain, tok);
  return tok;
}

/* ---------------- who is who ---------------- */
const ROBOT = /^(mailer-daemon|postmaster|microsoftexchange[0-9a-f]*|mail-?daemon|bounces?|mdaemon|mailerdaemon|no-?reply-?bounce)([+._-]|@)/i;
async function book(tenant: string) {
  const [cl, pr, tk] = await Promise.all([
    admin.from("clients").select("id, company_id, contacts").eq("tenant_id", tenant),
    admin.from("profiles").select("id, email").eq("tenant_id", tenant),
    admin.from("outlook_tokens").select("user_id, account_email"),
  ]);
  const clients = (cl.data ?? []) as any[];
  const byEmail = new Map<string, string[]>();
  const add = (email: unknown, client: string) => {
    const e = lc(email);
    if (!EMAIL_OK.test(e)) return;
    const xs = byEmail.get(e) ?? [];
    if (!xs.includes(client)) xs.push(client);
    byEmail.set(e, xs);
  };
  clients.forEach((c) => (Array.isArray(c.contacts) ? c.contacts : []).forEach((x: any) => add(x?.email, c.id)));
  const ofCo = new Map<string, string[]>();
  clients.forEach((c) => { if (c.company_id) ofCo.set(c.company_id, [...(ofCo.get(c.company_id) ?? []), c.id]); });
  const coIds = [...ofCo.keys()];
  for (let i = 0; i < coIds.length; i += 100) {
    const { data: links } = await admin.from("company_contacts").select("company_id, contact_id").in("company_id", coIds.slice(i, i + 100));
    const ls = (links ?? []) as any[];
    const ids = [...new Set(ls.map((l) => l.contact_id))];
    const mails = new Map<string, string>();
    for (let j = 0; j < ids.length; j += 200) {
      const { data: cts } = await admin.from("contacts").select("id, email").in("id", ids.slice(j, j + 200)).not("email", "is", null);
      ((cts ?? []) as any[]).forEach((k) => mails.set(k.id, k.email));
    }
    ls.forEach((l) => { const e = mails.get(l.contact_id); if (e) (ofCo.get(l.company_id) ?? []).forEach((cid) => add(e, cid)); });
  }
  // what our own e-mails went to (a contact may have been taken off the client since)
  const { data: sent } = await admin.from("cs_email_log").select("client_id, to_emails").eq("tenant_id", tenant).eq("status", "sent").gte("sent_at", new Date(Date.now() - 120 * DAY).toISOString()).limit(20000);
  ((sent ?? []) as any[]).forEach((l) => (l.to_emails ?? []).forEach((e: string) => l.client_id && add(e, l.client_id)));
  const mine = new Set(((pr.data ?? []) as any[]).map((p) => p.id));
  const own = new Set([...((pr.data ?? []) as any[]).map((p) => dom(p.email)), ...((tk.data ?? []) as any[]).filter((t) => mine.has(t.user_id)).map((t) => dom(t.account_email))].filter(Boolean));
  return { byEmail, own };
}
type Book = Awaited<ReturnType<typeof book>>;

/* ---------------- what a message is ---------------- */
const AUTO_SUBJ = new RegExp("^\\W*(automatic reply|auto(matic)?[ -]?(reply|response|answer|antwort|respuesta|resposta)|autoreply|autoresponder"
  + "|out of (the )?office|ooo\\b|away from (the |my )?(office|desk)|on (annual )?leave\\b|on (vacation|holiday)"
  + "|respuesta autom[aá]tica|fuera de (la )?oficina|rechazado \\(ausente\\)|declined \\(away\\)|resposta autom[aá]tica|fora do escrit[oó]rio"
  + "|r[ée]ponse automatique|absent du bureau|absence du bureau|automatische antwort|abwesenheitsnotiz|nicht im b[uü]ro"
  + "|risposta automatica|fuori (sede|ufficio)|automatisch antwoord|niet aanwezig|autosvar|automaattinen vastaus|odpowied[zź] automatyczna"
  + "|(absence|absent|ausente|ausencia|aus[eê]ncia|assente|afwezig|abwesend|fr[aå]nvarande)\\s*[:(\\[-])", "i");
const NDR_SUBJ = /(undeliverable|undelivered|delivery (status notification|has failed|failure|failed)|mail delivery (failed|failure|subsystem)|returned mail|returned to sender|non[- ]?delivery|failure notice|could not be delivered|no se puede entregar|no entregad|no se ha podido entregar|n[aã]o (foi poss[ií]vel )?entreg|unzustellbar|nicht zustellbar|non remis|impossible de remettre|non recapitabile|onbestelbaar|kan niet worden bezorgd)/i;
const LEFT = new RegExp([
  "no longer (with|at|employed|part of|working (at|for|with)|works? (at|for|with|here|in)|in the company|in (this|that) role|in (this|my) position)",
  "(has|have|had) (now )?left (the company|the organi[sz]ation|the firm|the business|us|our company|[A-Z][\\w&.-]+)",
  "\\bleft the (company|organi[sz]ation|firm|business)", "is not (with|at) (the company|us) any ?more",
  "ya no (trabaja|trabajo|forma parte|formo parte|est[aá] en|pertenece|presta servicios|se encuentra en (la|esta) (empresa|compa[ñn][ií]a))",
  "(dej[oó]|ha dejado) (la empresa|la compa[ñn][ií]a|de trabajar|de formar parte|de prestar)", "no (forma|formo) parte de",
  "n[aã]o (trabalha|trabalho|faz|fa[çc]o) mais", "j[aá] n[aã]o (trabalha|trabalho|faz parte)", "deixou (a empresa|a companhia|de trabalhar|de fazer parte)",
  "ne fait plus partie", "ne travaille plus", "a quitt[ée] (la soci[ée]t[ée]|l'entreprise|le groupe)", "n'est plus (en poste|chez|dans|employ)",
  "nicht mehr (im unternehmen|bei|f[uü]r|t[aä]tig|besch[aä]ftigt|in unserem)", "(hat|haben) (das|unser) unternehmen verlassen", "ist ausgeschieden",
  "non lavora pi[uù]", "non fa pi[uù] parte", "ha lasciato (l'azienda|la societ[aà]|il gruppo)", "non [eè] pi[uù] (in|presso|con)",
  "niet meer (werkzaam|in dienst|werkt)", "is uit dienst", "werkt niet meer",
].join("|"), "i");
const GONE = new RegExp([
  "(address|mailbox|recipient|user|account|e-?mail)[^.\\n]{0,60}(not found|doesn'?t exist|does not exist|unknown|couldn'?t be found|could not be found|no longer exists?|disabled|deactivated|is not valid|invalid|has been (closed|removed|deleted))",
  "\\b5\\.1\\.(1|10)\\b", "\\b5\\.4\\.1\\b", "\\b550[ -]5\\.1\\.", "user unknown", "no such (user|mailbox|recipient)", "recipient (address )?rejected",
  "(this|esta|este|cette|diese|questa|deze) (mailbox|address|e-?mail( address)?|cuenta|direcci[oó]n|buz[oó]n|caixa|adresse|postfach|casella|indirizzo)[^.\\n]{0,60}(no longer (in use|monitored|active|checked|valid)|is not monitored|ya no (est[aá]|se) (activa|usa|utiliza|monitoriza|revisa)|no est[aá] (activa|operativa)|deixou de|n'est plus (active|consult)|wird nicht mehr|non [eè] pi[uù] (attiv|controllat)|niet meer (actief|in gebruik))",
  "la direcci[oó]n[^.\\n]{0,40}no existe", "no existe", "existiert nicht", "n'existe pas", "non esiste", "n[aã]o existe", "bestaat niet",
].join("|"), "i");
const EMAIL_RX = /[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const capName = (x: string) => x.replace(/(^|[\s'’-])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase());
/** the new person, when the message says who: "contact Jane Doe (jane@x.com)" / "Jane Doe <jane@x.com>" / the address alone */
function newPerson(text: string, about: string, book: Book, skip: Set<string>): { email: string | null; name: string | null } {
  const found = [...text.matchAll(EMAIL_RX)].map((m) => ({ e: lc(m[0]).replace(/[.]+$/, ""), at: m.index ?? 0 }))
    .filter((x) => x.e !== about && !skip.has(x.e) && !book.own.has(dom(x.e)) && !ROBOT.test(x.e) && !/^(info|admin|support|soporte|contact|contacto|hello|hola|office|oficina|reception|recepcion)@/.test(x.e));
  const pick = found.find((x) => dom(x.e) === dom(about)) ?? found[0] ?? null;
  let name: string | null = null;
  if (pick) {
    const before = text.slice(Math.max(0, pick.at - 70), pick.at);
    const m = before.match(/(\p{Lu}[\p{L}'-]+(?:\s+(?:de |del |da |van |von |la )?\p{Lu}[\p{L}'-]+){1,3})\s*[(<\[:–-]*\s*$/u);
    if (m && !/^(Mr|Mrs|Ms|Dear|Hola|Hello|Email|Mail|Correo|Contact|Contacte|Contacto)\b/.test(m[1])) name = m[1];
    if (!name) {
      const after = text.slice(pick.at + pick.e.length, pick.at + pick.e.length + 50).match(/^\s*[)>\]]?\s*\(?\s*(\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+){1,2})\s*\)?/u);
      if (after) name = after[1];
    }
    if (!name) {
      const loc = pick.e.split("@")[0];
      if (/^[a-z]+[._-][a-z]+$/.test(loc)) name = capName(loc.replace(/[._-]/g, " "));
    }
  } else {
    const m = text.match(/(?:contact|reach out to|write to|get in touch with|contacte con|contactar con|p[oó]ngase en contacto con|dir[ií]jase a|escriba a|contactez|wenden sie sich (?:bitte )?an|contattare|neem contact op met)\s+(?:(?:my|our) (?:colleague|successor) |a |mi compa[ñn]er[oa] |con |à )?(\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+){1,2})/u);
    if (m) name = m[1];
  }
  return { email: pick?.e ?? null, name };
}
const textOf = (html: string) => html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n")
  .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
/** the first part only (what the autoresponder wrote, not our e-mail quoted under it) */
const ownPart = (t: string) => t.split(/\n(?:-{2,}\s*Original Message|_{5,}|From:\s|De:\s|Von:\s|Da:\s|Van:\s|Le .{5,60} a [ée]crit|On .{5,80} wrote:|El .{5,80} escribi[oó])/i)[0].slice(0, 3000);

type Msg = { id?: string; from: string; fromName: string; subject: string; preview: string; received: string; messageId: string; headers?: { name: string; value: string }[]; cls?: string };
type Sig = { message_id: string; about_email: string; client_id: string | null; from_email: string; kind: string; subject: string; preview: string; suggested_email: string | null; suggested_name: string | null; received_at: string };
const isAutoMsg = (m: Msg) => {
  if (/Rules\.(Oof|Reply)Template|AutoReply|OutOfOffice/i.test(m.cls ?? "")) return true;
  for (const h of m.headers ?? []) {
    const n = lc(h.name), v = lc(h.value);
    if (n === "auto-submitted" && v && v !== "no") return true;
    if ((n === "x-autoreply" || n === "x-autorespond" || n === "x-autoresponse") && v) return true;
    if (n === "precedence" && v === "auto_reply") return true;
    if (n === "x-ms-exchange-generated-message-source" && /mailbox rules|oof|auto/i.test(v)) return true;
  }
  return AUTO_SUBJ.test(m.subject);
};
const isNdr = (m: Msg) => /^REPORT\..*(NDR|DR)\b/i.test(m.cls ?? "") || ((ROBOT.test(m.from) || /mail delivery (system|subsystem)|postmaster|mailer-daemon/i.test(m.fromName)) && NDR_SUBJ.test(m.subject))
  || /^\W*(undeliverable|non remis|unzustellbar|no se puede entregar)\s*:/i.test(m.subject);

/** One message → the signals in it (none for an ordinary e-mail). `full` gives the whole text when it's needed. */
async function classify(m: Msg, b: Book, mailbox: string, full: () => Promise<string>): Promise<Sig[]> {
  if (!m.messageId || !m.from || m.from === mailbox || b.own.has(dom(m.from))) return [];
  const base = { message_id: m.messageId, from_email: m.from, subject: m.subject.slice(0, 300), received_at: m.received };
  if (isNdr(m)) {
    const text = `${m.subject}\n${await full()}`;
    const about = [...new Set([...text.matchAll(EMAIL_RX)].map((x) => lc(x[0]).replace(/[.]+$/, "")))].filter((e) => b.byEmail.has(e));
    if (!about.length) return [];
    const kind = GONE.test(text) ? "mailbox_gone" : "bounce";
    const short = text.replace(/\s+/g, " ").slice(0, 600);
    return about.map((e) => ({ ...base, about_email: e, client_id: b.byEmail.get(e)?.[0] ?? null, kind, preview: short, suggested_email: null, suggested_name: null }));
  }
  const clients = b.byEmail.get(m.from);
  if (!clients?.length) return [];
  const auto = isAutoMsg(m);
  const reply = /^\s*(re|aw|sv|rv|res|antw|r)\s*:/i.test(m.subject);
  if (!auto && (reply || !LEFT.test(m.preview))) return [];
  const text = ownPart(await full() || m.preview);
  const left = LEFT.test(text), gone = !left && GONE.test(text);
  if (!auto && !left && !gone) return [];
  const kind = left ? "left_company" : gone ? "mailbox_gone" : "auto";
  const np = left || gone ? newPerson(text, m.from, b, new Set([mailbox])) : { email: null, name: null };
  return [{ ...base, about_email: m.from, client_id: clients[0], kind, preview: text.replace(/\s+/g, " ").slice(0, 600), suggested_email: np.email, suggested_name: np.name }];
}

/* ---------------- reading the mailboxes ---------------- */
async function readBox(tenant: string, address: string, token: string, base: string, via: string, b: Book, maxPages: number, deadline: number) {
  const out = { mailbox: address, scanned: 0, found: 0, error: null as string | null, more: false };
  const { data: st } = await admin.from("mail_signal_sync").select("*").eq("mailbox", address).maybeSingle();
  const after = new Date((st as any)?.read_after ?? Date.now() - FIRST_DAYS * DAY).toISOString();
  const sel = "id,from,subject,bodyPreview,receivedDateTime,internetMessageId,internetMessageHeaders,isDraft";
  const ext = `&$expand=${encodeURIComponent("singleValueExtendedProperties($filter=id eq 'String 0x001A')")}`;
  const first = (withExt: boolean) => `${GRAPH}${base}/messages?$select=${sel}${withExt ? ext : ""}&$filter=${encodeURIComponent(`receivedDateTime ge ${after}`)}&$orderby=receivedDateTime%20asc&$top=100`;
  let url: string | null = first(true);
  let newest = after, triedPlain = false;
  const sigs: Sig[] = [];
  const prev: Record<string, unknown>[] = [];
  const H = { Authorization: `Bearer ${token}`, Prefer: 'outlook.timezone="UTC"' };
  for (let p = 0; url && p < maxPages && Date.now() < deadline; p++) {
    const res: Response = await fetch(url, { headers: H });
    if (res.status === 400 && !triedPlain && p === 0) { triedPlain = true; url = first(false); p--; continue; }
    if (res.status === 429) { out.error = "Outlook is busy, it carries on later"; break; }
    if (res.status === 404) { out.error = "no mailbox"; break; }
    if (!res.ok) { out.error = `Outlook said: ${(await res.text()).slice(0, 200)}`; break; }
    const j = await res.json();
    for (const m of (j.value ?? []) as any[]) {
      out.scanned++;
      if (m.receivedDateTime) { const t = new Date(m.receivedDateTime).toISOString(); if (t > newest) newest = t; }
      if (m.isDraft) continue;
      const msg: Msg = {
        id: m.id, from: lc(m.from?.emailAddress?.address), fromName: String(m.from?.emailAddress?.name ?? ""), subject: String(m.subject ?? "").trim(),
        preview: String(m.bodyPreview ?? ""), received: m.receivedDateTime, messageId: m.internetMessageId, headers: m.internetMessageHeaders ?? [],
        cls: (m.singleValueExtendedProperties ?? []).find((x: any) => /0x001A/i.test(x.id))?.value,
      };
      let body: string | null = null;
      const full = async () => {
        if (body != null) return body;
        body = msg.preview;
        try {
          const r = await fetch(`${GRAPH}${base}/messages/${encodeURIComponent(msg.id!)}?$select=body`, { headers: { ...H, Prefer: 'outlook.timezone="UTC", outlook.body-content-type="text"' } });
          if (r.ok) { const x = await r.json(); body = String(x.body?.content ?? msg.preview).replace(/\r/g, "").slice(0, 20000); }
        } catch { /* the preview will do */ }
        return body;
      };
      const got = await classify(msg, b, address, full);
      sigs.push(...got);
      // what a client wrote (for the report's People: the reply itself)
      if (!got.length && msg.messageId && b.byEmail.has(msg.from)) prev.push({ tenant_id: tenant, message_id: msg.messageId, mailbox: address, from_email: msg.from, subject: msg.subject.slice(0, 300), preview: msg.preview.slice(0, 600), received_at: msg.received });
    }
    url = j["@odata.nextLink"] ?? null;
  }
  for (let i = 0; i < prev.length; i += 200) await admin.from("mail_previews").upsert(prev.slice(i, i + 200), { onConflict: "tenant_id,message_id", ignoreDuplicates: true });
  out.more = !!url && !out.error;
  let saved = true;
  for (let i = 0; i < sigs.length; i += 200) {
    const { error } = await admin.from("mail_signals").upsert(sigs.slice(i, i + 200).map((s) => ({ ...s, tenant_id: tenant, mailbox: address })), { onConflict: "tenant_id,message_id,about_email", ignoreDuplicates: true });
    if (error) { out.error = error.message; saved = false; break; }
  }
  out.found = sigs.length;
  await admin.from("mail_signal_sync").upsert({
    mailbox: address, tenant_id: tenant, read_after: saved && out.error !== "no mailbox" ? newest : after, via,
    scanned: (Number((st as any)?.scanned) || 0) + out.scanned, found: (Number((st as any)?.found) || 0) + out.found,
    last_run_at: new Date().toISOString(), last_error: out.error,
  });
  return out;
}
/** the synced ticket mailboxes (Gmail, Outlook, IONOS…): already in ticket_mail_messages */
async function readTickets(tenant: string, b: Book) {
  const key = `tickets:${tenant}`;
  const { data: st } = await admin.from("mail_signal_sync").select("*").eq("mailbox", key).maybeSingle();
  const after = new Date((st as any)?.read_after ?? Date.now() - FIRST_DAYS * DAY).toISOString();
  const { data } = await admin.from("ticket_mail_messages").select("internet_message_id, graph_id, from_email, from_name, subject, snippet, body_html, received_at")
    .eq("tenant_id", tenant).eq("direction", "in").gt("received_at", after).order("received_at").limit(1000);
  const rows = (data ?? []) as any[];
  const sigs: Sig[] = [];
  let newest = after;
  for (const r of rows) {
    if (r.received_at > newest) newest = r.received_at;
    const msg: Msg = { from: lc(r.from_email), fromName: String(r.from_name ?? ""), subject: String(r.subject ?? "").trim(), preview: String(r.snippet ?? ""), received: r.received_at, messageId: r.internet_message_id || r.graph_id };
    sigs.push(...(await classify(msg, b, "", async () => (r.body_html ? textOf(String(r.body_html)) : msg.preview))));
  }
  if (sigs.length) await admin.from("mail_signals").upsert(sigs.map((s) => ({ ...s, tenant_id: tenant, mailbox: "tickets" })), { onConflict: "tenant_id,message_id,about_email", ignoreDuplicates: true });
  await admin.from("mail_signal_sync").upsert({ mailbox: key, tenant_id: tenant, read_after: newest, via: "tickets", scanned: (Number((st as any)?.scanned) || 0) + rows.length, found: (Number((st as any)?.found) || 0) + sigs.length, last_run_at: new Date().toISOString(), last_error: null });
  return { mailbox: "tickets", scanned: rows.length, found: sigs.length };
}

async function runTenant(tenant: string, maxPages: number, deadline: number) {
  const b = await book(tenant);
  const boxes: any[] = [];
  if (!b.byEmail.size) return { tenant, boxes, applied: null };
  // people's mailboxes
  const { data: profs } = await admin.from("profiles").select("id, email, active").eq("tenant_id", tenant);
  const ids = ((profs ?? []) as any[]).filter((p) => p.active !== false).map((p) => p.id);
  const { data: toks } = await admin.from("outlook_tokens").select("user_id, scopes, account_email").in("user_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
  const tokOf = new Map(((toks ?? []) as any[]).map((t) => [t.user_id, t]));
  const done = new Set<string>();
  for (const p of (profs ?? []) as any[]) {
    if (Date.now() > deadline || p.active === false) continue;
    const t = tokOf.get(p.id);
    let token: string | null = null, base = "/me", via = "own", address = lc(t?.account_email || p.email);
    if (t && hasMail(t.scopes)) token = await accessTokenFor(p.id).catch(() => null);
    if (!token && p.email) { const app = await appToken(dom(p.email)); if (app) { token = app; address = lc(p.email); base = `/users/${encodeURIComponent(address)}`; via = "organisation"; } }
    if (!token || !address || done.has(address)) continue;
    done.add(address);
    boxes.push(await readBox(tenant, address, token, base, via, b, maxPages, deadline).catch((e) => ({ mailbox: address, error: errMsg(e) })));
  }
  // team mailboxes (CS Iberia…)
  const [s, tb] = await Promise.all([
    admin.from("cs_sequences").select("from_address").eq("tenant_id", tenant).not("from_address", "is", null),
    admin.from("ticket_mailboxes").select("address, kind, active").eq("tenant_id", tenant),
  ]);
  const team = [...new Set([...((s.data ?? []) as any[]).map((x) => lc(x.from_address)), ...((tb.data ?? []) as any[]).filter((x) => x.kind !== "personal" && x.active !== false).map((x) => lc(x.address))])].filter((x) => EMAIL_OK.test(x) && !done.has(x));
  for (const address of team) {
    if (Date.now() > deadline) break;
    let token = await appToken(dom(address)), via = "organisation";
    if (!token) {
      for (const t of (toks ?? []) as any[]) {
        if (!/Mail\.Read\.Shared/i.test(String(t.scopes ?? ""))) continue;
        const tok = await accessTokenFor(t.user_id).catch(() => null);
        if (!tok) continue;
        const r = await fetch(`${GRAPH}/users/${encodeURIComponent(address)}/messages?$top=1&$select=id`, { headers: { Authorization: `Bearer ${tok}` } });
        if (r.ok) { token = tok; via = t.account_email ?? "someone"; break; }
      }
    }
    if (!token) continue;
    done.add(address);
    boxes.push(await readBox(tenant, address, token, `/users/${encodeURIComponent(address)}`, via, b, maxPages, deadline).catch((e) => ({ mailbox: address, error: errMsg(e) })));
  }
  boxes.push(await readTickets(tenant, b).catch((e) => ({ mailbox: "tickets", error: errMsg(e) })));
  const { data: applied, error } = await admin.rpc("cs_apply_mail_signals", { p_tenant: tenant });
  return { tenant, boxes, applied: error ? { error: error.message } : applied };
}

/** A token that can read this mailbox: its owner's Outlook, the organisation's access, or someone with "Mail.Read.Shared". */
async function tokenForBox(tenant: string, address: string): Promise<string | null> {
  const { data: prof } = await admin.from("profiles").select("id").eq("tenant_id", tenant).ilike("email", address).maybeSingle();
  const { data: toks } = await admin.from("outlook_tokens").select("user_id, scopes, account_email");
  const mine = ((toks ?? []) as any[]);
  const own = mine.find((t) => lc(t.account_email) === address || t.user_id === (prof as any)?.id);
  if (own && hasMail(own.scopes)) { const t = await accessTokenFor(own.user_id).catch(() => null); if (t) return t; }
  const app = await appToken(dom(address));
  if (app) return app;
  const { data: team } = await admin.from("profiles").select("id").eq("tenant_id", tenant);
  const ids = new Set(((team ?? []) as any[]).map((x) => x.id));
  for (const t of mine) {
    if (!ids.has(t.user_id) || !/Mail\.Read\.Shared/i.test(String(t.scopes ?? ""))) continue;
    const tok = await accessTokenFor(t.user_id).catch(() => null);
    if (tok) return tok;
  }
  return null;
}
async function oneMessage(tenant: string, messageId: string) {
  // the synced ticket mailboxes have it already
  const { data: tm } = await admin.from("ticket_mail_messages").select("from_name, from_email, to_recipients, cc_recipients, subject, body_html, snippet, received_at")
    .eq("tenant_id", tenant).eq("internet_message_id", messageId).limit(1).maybeSingle();
  if (tm) {
    const r = tm as any;
    const names = (x: any) => (Array.isArray(x) ? x.map((y: any) => y?.email ?? y?.address ?? y?.emailAddress?.address ?? "").filter(Boolean) : []);
    return { subject: r.subject, from: r.from_email, fromName: r.from_name, to: names(r.to_recipients), cc: names(r.cc_recipients), received: r.received_at, html: r.body_html ?? null, text: r.body_html ? null : r.snippet ?? "" };
  }
  const { data: pv } = await admin.from("mail_previews").select("mailbox").eq("tenant_id", tenant).eq("message_id", messageId).limit(1).maybeSingle();
  const boxes: string[] = [];
  if ((pv as any)?.mailbox) boxes.push(lc((pv as any).mailbox));
  const [s, tb, pr] = await Promise.all([
    admin.from("cs_sequences").select("from_address").eq("tenant_id", tenant).not("from_address", "is", null),
    admin.from("ticket_mailboxes").select("address, kind, active").eq("tenant_id", tenant),
    admin.from("mail_signal_sync").select("mailbox").eq("tenant_id", tenant),
  ]);
  [...((s.data ?? []) as any[]).map((x) => x.from_address), ...((tb.data ?? []) as any[]).filter((x) => x.active !== false).map((x) => x.address), ...((pr.data ?? []) as any[]).map((x) => x.mailbox)]
    .map(lc).filter((x) => EMAIL_OK.test(x) && !boxes.includes(x)).forEach((x) => boxes.push(x));
  const q = `$filter=${encodeURIComponent(`internetMessageId eq '${messageId.replace(/'/g, "''")}'`)}&$select=subject,from,toRecipients,ccRecipients,receivedDateTime,body&$top=1`;
  for (const box of boxes.slice(0, 10)) {
    const tok = await tokenForBox(tenant, box);
    if (!tok) continue;
    const r = await fetch(`${GRAPH}/users/${encodeURIComponent(box)}/messages?${q}`, { headers: { Authorization: `Bearer ${tok}`, Prefer: 'outlook.timezone="UTC"' } });
    if (!r.ok) continue;
    const m = ((await r.json()).value ?? [])[0];
    if (!m) continue;
    const addrs = (xs: any[]) => (xs ?? []).map((x) => x?.emailAddress?.address).filter(Boolean);
    const html = String(m.body?.contentType ?? "").toLowerCase() === "html" ? String(m.body?.content ?? "") : null;
    return { subject: m.subject, from: m.from?.emailAddress?.address, fromName: m.from?.emailAddress?.name, to: addrs(m.toRecipients), cc: addrs(m.ccRecipients), received: m.receivedDateTime, html, text: html ? null : String(m.body?.content ?? ""), mailbox: box };
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const t0 = Date.now();
    const cronKey = req.headers.get("x-cs-cron");
    if (cronKey) {
      const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
      if (!k || (k as any).key !== cronKey) return json({ error: "Forbidden" }, 403);
      // every company that sends customer-success e-mails
      const { data } = await admin.from("cs_email_log").select("tenant_id").eq("status", "sent").gte("sent_at", new Date(Date.now() - 120 * DAY).toISOString()).limit(20000);
      const tenants = [...new Set(((data ?? []) as any[]).map((x) => x.tenant_id).filter(Boolean))];
      const out = [];
      for (const t of tenants) {
        if (Date.now() > t0 + 120_000) break;
        out.push(await runTenant(t, 8, t0 + 120_000).catch((e) => ({ tenant: t, error: errMsg(e) })));
      }
      return json({ ok: true, tenants: out });
    }
    const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { data: u } = token ? await admin.auth.getUser(token) : { data: null as any };
    const userId = u?.user?.id;
    if (!userId) return json({ error: "Not authenticated" }, 401);
    const body = await req.json().catch(() => ({}));
    if (body.action !== "check" && body.action !== "message") return json({ error: "Unknown action" }, 400);
    const { data: prof } = await admin.from("profiles").select("tenant_id").eq("id", userId).maybeSingle();
    const tenant = (prof as any)?.tenant_id;
    if (!tenant) return json({ error: "No company." }, 400);
    if (body.action === "message") {
      const id = String(body.message_id ?? "").trim();
      if (!id) return json({ error: "Which e-mail?" }, 400);
      const m = await oneMessage(tenant, id);
      return m ? json({ ok: true, message: m }) : json({ ok: false, error: "That e-mail isn't in any mailbox we can read." });
    }
    return json({ ok: true, ...(await runTenant(tenant, 4, t0 + 50_000)) });
  } catch (e) {
    return json({ error: errMsg(e) }, 500);
  }
});
