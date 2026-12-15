// =====================================================================
// Supabase Edge Function: marketing-hub   (Enterprise · Marketing)
//
// Sends and publishes through the accounts people connected in
// Settings › Integrations (connected_accounts / connected_account_tokens,
// SQL 119 + 124 — the same rows Base's "connected-accounts" function keeps).
//
// Actions (POST):
//   mail_send     { accountId, to[], subject, html, from?, replyTo?, ref? }   caller's JWT
//                 One e-mail from one of the caller's own Gmail / Outlook accounts
//                 (Gmail API users.messages.send · Microsoft Graph /me/sendMail).
//                 "from" = another address of that mailbox (Gmail "Send mail as" alias,
//                 Microsoft 365 "Send as" / shared mailbox) — the provider checks it.
//   social_publish { postId }   caller's JWT
//                 Publishes the post's LinkedIn text now on the caller's LinkedIn profile
//                 (or the account the post names in auto_accounts.linkedin, when it is the caller's);
//                 auto_accounts.linkedin_as = a company page's number (connected_assets linkedin_org of that
//                 person's LinkedIn sign-in) → posted as the page (needs LinkedIn's Community Management API).
//   smtp_connect  { email, password, host?, port?, label? }   caller's JWT
//                 A mailbox reached by SMTP (IONOS Mail…): signs in once to check it, then keeps it
//                 (connected_accounts provider "smtp", settings {host, port, label} — SQL 145; the password
//                 in connected_account_tokens, read only here). No host: tries IONOS' servers.
//   smtp_check    { id }   signs in again (Settings › Integrations › Check now)
//   smtp_probe    { host }   reaches an IONOS SMTP server without signing in (network check)
//   link_meta     { url }   caller's JWT — the page's own preview (Open Graph: title, description, picture)
//   li_people     {}   caller's JWT — colleagues who connected LinkedIn (name + member URN), to @mention them
//   li_resolve    { ref }   caller's JWT — a LinkedIn company page (link, vanity name or number) → its name + URN,
//                 looked up with the caller's LinkedIn sign-in, to @mention it
//   (posts: marketing_posts.mentions [{name, urn}] become LinkedIn @mentions, #words LinkedIn hashtags,
//    and a link without a picture goes out as a link card with the page's own picture — SQL 146)
//   wf_due        {}   header x-cs-cron (pg_cron, SQL 149, every 5 min): marketing workflows move along
//   rec_due       {}   header x-cs-cron (pg_cron 'marketing-recurring', SQL 182/183, every 5 min): recurring campaigns
//                 sent by the server — starts the due ones (recipients), sends their e-mails, moves each series on
//                 (BASE · Clickwise automatic series; Enterprise: copy as is)
//   wf_run        { id }   caller's JWT — one active workflow now (just switched on / "Run now")
//   wf_test       { to, gap, lane, flow, sender_account, from_address, name }   caller's JWT — the e-mails of the
//                 workflow as it is in the editor, to one address, gap seconds apart (max 2 min in all)
//   social_due    {}   header x-cs-cron = cs_cron_key.key (pg_cron, SQL 144, every 5 min)
//                 Publishes every scheduled post whose time has come and that names a
//                 LinkedIn account in auto_accounts.linkedin — and (SQL 208, Maya › Social) a Facebook page
//                 (auto_accounts.facebook = connected_assets id) or an Instagram account (auto_accounts.instagram).
//   social_publish { postId, network? "facebook" | "instagram", asset? }   publishes that part now
//
// Results go to marketing_posts.results.linkedin = { url, urn, auto_at } or { auto_error }.
// A post only for LinkedIn becomes "published"; with other networks it stays "scheduled"
// (Ready) so the rest are published by hand.
//
// Secrets (already set for connected-accounts): GOOGLE_CLIENT_ID / _SECRET, MS_CLIENT_ID / _SECRET.
// SMTP goes out on port 465 (implicit TLS); 587 (STARTTLS) is tried only when asked for.
// =====================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cs-cron",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const errMsg = (e: unknown) => String((e as Error)?.message ?? e);

async function caller(req: Request): Promise<{ id: string; tenant: string } | null> {
  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: prof } = await admin.from("profiles").select("tenant_id").eq("id", data.user.id).maybeSingle();
  if (!(prof as any)?.tenant_id) return null;
  return { id: data.user.id, tenant: (prof as any).tenant_id };
}

/* ---------- tokens of a connected account ---------- */
type Acc = { id: string; provider: string; user_id: string; tenant_id: string; email: string; display_name: string | null; services: string[] };
const TOKEN_URL: Record<string, string> = {
  google: "https://oauth2.googleapis.com/token",
  microsoft: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
};
const creds = (p: string) => p === "google"
  ? { id: Deno.env.get("GOOGLE_CLIENT_ID") ?? "", secret: Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "" }
  : { id: Deno.env.get("MS_CLIENT_ID") ?? "", secret: Deno.env.get("MS_CLIENT_SECRET") ?? "" };
const mark = (id: string, status: "active" | "error", last_error: string | null) =>
  admin.from("connected_accounts").update({ status, last_error, updated_at: new Date().toISOString() }).eq("id", id);

async function accountAndToken(accountId: string): Promise<{ acc: Acc; token: string }> {
  const { data: acc } = await admin.from("connected_accounts").select("id, provider, user_id, tenant_id, email, display_name, services").eq("id", accountId).maybeSingle();
  if (!acc) throw new Error("That account isn't connected any more (Settings › Integrations).");
  const { data: t } = await admin.from("connected_account_tokens").select("*").eq("account_id", accountId).maybeSingle();
  if (!t) throw new Error("No sign-in stored for that account — connect it again in Settings › Integrations.");
  const a = acc as Acc, tk = t as any;
  const exp = tk.expires_at ? new Date(tk.expires_at).getTime() : 0;
  if (tk.access_token && exp - Date.now() > 120_000) return { acc: a, token: tk.access_token };
  if (a.provider === "linkedin" || a.provider === "meta") {
    if (!tk.refresh_token) { await mark(a.id, "error", `Access expired — sign in to ${a.provider === "linkedin" ? "LinkedIn" : "Meta"} again.`); throw new Error(`Access to ${a.email} expired — connect it again in Settings › Integrations.`); }
  }
  if (!TOKEN_URL[a.provider]) throw new Error("This account can't renew its access here.");
  const c = creds(a.provider);
  const res = await fetch(TOKEN_URL[a.provider], {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, grant_type: "refresh_token", refresh_token: tk.refresh_token ?? "" }),
  });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) {
    const m = j.error_description || j.error || `Token error ${res.status}`;
    await mark(a.id, "error", m);
    throw new Error(`Couldn't renew access to ${a.email}: ${m} — connect it again in Settings › Integrations.`);
  }
  await admin.from("connected_account_tokens").update({
    access_token: j.access_token, refresh_token: j.refresh_token ?? tk.refresh_token,
    expires_at: new Date(Date.now() + (j.expires_in ?? 3600) * 1000).toISOString(), updated_at: new Date().toISOString(),
  }).eq("account_id", a.id);
  await mark(a.id, "active", null);
  return { acc: a, token: j.access_token };
}

/* ---------- mail ---------- */
const b64 = (s: string) => { const b = new TextEncoder().encode(s); let x = ""; for (let i = 0; i < b.length; i += 0x8000) x += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(x); };
const b64url = (s: string) => b64(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const encWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const cleanAddr = (s: unknown) => String(s ?? "").trim().replace(/[\r\n<>"]/g, "");
const okAddr = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

async function sendGmail(token: string, m: { to: string[]; subject: string; html: string; from: string; replyTo?: string | null; thread?: MailThread }) {
  const lines = [
    `From: ${m.from}`, `To: ${m.to.join(", ")}`, `Subject: ${encWord(m.subject)}`,
    ...(m.thread?.messageId ? [`Message-ID: ${m.thread.messageId}`] : []), ...threadHeaders(m.thread),
    ...(m.replyTo ? [`Reply-To: ${m.replyTo}`] : []),
    "MIME-Version: 1.0", "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "",
    (b64(m.html).match(/.{1,76}/g) ?? []).join("\r\n"),
  ];
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: b64url(lines.join("\r\n")) }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (r.status === 429) return { ok: false, error: "throttled", retryAfter: Number(r.headers.get("retry-after")) || 60 };
  if (!r.ok) {
    const msg = j?.error?.message || `Gmail error ${r.status}`;
    if (/insufficient|scope/i.test(msg)) return { ok: false, error: "This Gmail account can't send yet: connect it again in Settings › Integrations (allow sending)." };
    return { ok: false, error: msg };
  }
  if (m.thread) {
    // the Message-ID it really went out with (Gmail may set its own), so a follow-up can answer it
    try {
      const g = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${j.id}?format=metadata&metadataHeaders=Message-ID`, { headers: { Authorization: `Bearer ${token}` } });
      const gj: any = g.ok ? await g.json() : null;
      const real = (gj?.payload?.headers ?? []).find((h: any) => /^message-id$/i.test(h?.name ?? ""))?.value ?? null;
      return { ok: true, messageId: real ?? m.thread.messageId ?? j.id ?? null };
    } catch { return { ok: true, messageId: m.thread.messageId ?? j.id ?? null }; }
  }
  return { ok: true, messageId: j.id ?? null };
}
async function sendGraph(token: string, m: { to: string[]; subject: string; html: string; from: string | null; replyTo?: string | null }) {
  const msg: any = { subject: m.subject, body: { contentType: "HTML", content: m.html }, toRecipients: m.to.map((a) => ({ emailAddress: { address: a } })) };
  if (m.from) msg.from = { emailAddress: { address: m.from } };
  if (m.replyTo) msg.replyTo = [{ emailAddress: { address: m.replyTo } }];
  const r = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ message: msg, saveToSentItems: true }),
  });
  if (r.status === 429) return { ok: false, error: "throttled", retryAfter: Number(r.headers.get("retry-after")) || 30 };
  if (!r.ok) {
    const j: any = await r.json().catch(() => ({}));
    const code = j?.error?.code ?? "", msg2 = j?.error?.message || `Microsoft error ${r.status}`;
    if (/ErrorSendAsDenied|SendAs/i.test(code + msg2)) return { ok: false, error: `This mailbox may not send as ${m.from}: in Microsoft 365, give your user “Send as” on it.` };
    if (/Authorization_RequestDenied|AccessDenied|scope/i.test(code + msg2)) return { ok: false, error: "This Outlook account can't send yet: connect it again in Settings › Integrations." };
    if (/UnknownError|ServiceUnavailable|InternalServer|ServerBusy/i.test(code) || r.status >= 500) return { ok: false, error: "Microsoft server error — press Retry", retryAfter: 20 };
    return { ok: false, error: msg2 };
  }
  return { ok: true, messageId: null };
}

/* ---------- SMTP (IONOS Mail and the like): a small client over TLS ---------- */
const IONOS_HOSTS = ["smtp.ionos.es", "smtp.ionos.com", "smtp.ionos.de", "smtp.ionos.co.uk", "smtp.ionos.fr", "smtp.ionos.it", "smtp.ionos.mx"];
class SmtpError extends Error { constructor(public code: number, msg: string) { super(msg); } }
type SmtpCfg = { host: string; port: number; user: string; pass: string };
async function smtpSession(cfg: SmtpCfg, job?: { from: string; to: string[]; data: string }): Promise<string> {
  const enc = new TextEncoder(), dec = new TextDecoder();
  let conn: any = cfg.port === 465 ? await Deno.connectTls({ hostname: cfg.host, port: cfg.port }) : await Deno.connect({ hostname: cfg.host, port: cfg.port });
  let buf = "";
  const readLine = async (): Promise<string> => {
    while (!buf.includes("\r\n")) {
      const chunk = new Uint8Array(8192);
      const n = await conn.read(chunk);
      if (n === null) throw new SmtpError(0, "The mail server closed the connection.");
      buf += dec.decode(chunk.subarray(0, n));
    }
    const i = buf.indexOf("\r\n"); const line = buf.slice(0, i); buf = buf.slice(i + 2); return line;
  };
  const read = async () => { let text = ""; for (;;) { const l = await readLine(); text += l.slice(4) + " "; if (l[3] !== "-") return { code: Number(l.slice(0, 3)), text: text.trim() }; } };
  const write = async (str: string) => { const b = enc.encode(str); let o = 0; while (o < b.length) o += await conn.write(b.subarray(o)); };
  const cmd = async (line: string, ok: number[]) => { await write(line + "\r\n"); const r = await read(); if (!ok.includes(r.code)) throw new SmtpError(r.code, r.text); return r; };
  const run = async () => {
    const hi = await read(); if (hi.code !== 220) throw new SmtpError(hi.code, hi.text);
    let ehlo = await cmd("EHLO next-crm", [250]);
    if (cfg.port !== 465) {
      if (!/STARTTLS/i.test(ehlo.text)) throw new SmtpError(0, "This server doesn't offer an encrypted connection on that port.");
      await cmd("STARTTLS", [220]);
      conn = await Deno.startTls(conn, { hostname: cfg.host });
      ehlo = await cmd("EHLO next-crm", [250]);
    }
    if (!job && !cfg.user) { await write("QUIT\r\n"); return hi.text; }
    await cmd(`AUTH PLAIN ${b64(`\u0000${cfg.user}\u0000${cfg.pass}`)}`, [235]);
    if (job) {
      await cmd(`MAIL FROM:<${job.from}>`, [250]);
      for (const r of job.to) await cmd(`RCPT TO:<${r}>`, [250, 251]);
      await cmd("DATA", [354]);
      const r = await cmd(job.data.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..") + "\r\n.", [250]);
      await write("QUIT\r\n").catch(() => {});
      return r.text;
    }
    await write("QUIT\r\n").catch(() => {});
    return "ok";
  };
  try {
    return await Promise.race([run(), new Promise<string>((_, rej) => setTimeout(() => rej(new SmtpError(0, "The mail server didn't answer in time.")), 25_000))]);
  } finally { try { conn.close(); } catch { /* closed */ } }
}
const smtpFriendly = (e: unknown, host: string) => {
  const err = e as SmtpError, code = err?.code ?? 0, m = String(err?.message ?? e);
  if (code === 535 || code === 534 || /auth/i.test(m) && code >= 500) return "The address or the password wasn't accepted.";
  if (code === 550 || code === 553 || code === 554) return `${host} refused it: ${m}`;
  if (code === 421 || code === 450 || code === 451 || code === 452) return `throttled:${m}`;
  if (/connection refused|timed out|didn't answer|dns|resolve|os error/i.test(m)) return `Couldn't reach ${host}: ${m}`;
  return m;
};
/** Threading headers: our own Message-ID, the e-mail it answers and the whole chain, and Outlook's conversation
 *  headers (Thread-Topic / Thread-Index) so Exchange puts a follow-up in the same conversation. */
type MailThread = { messageId?: string; inReplyTo?: string | null; references?: string[]; topic?: string | null; index?: string | null };
const threadHeaders = (t?: MailThread) => t ? [
  ...(t.inReplyTo ? [`In-Reply-To: ${t.inReplyTo}`] : []),
  ...(t.references?.length ? [`References: ${t.references.join(" ")}`] : []),
  ...(t.topic ? [`Thread-Topic: ${encWord(t.topic)}`] : []),
  ...(t.index ? [`Thread-Index: ${t.index}`] : []),
] : [];
function mimeMail(m: { from: string; fromName?: string | null; to: string[]; subject: string; html: string; replyTo?: string | null; domain: string; thread?: MailThread }) {
  const id = m.thread?.messageId ?? `<${crypto.randomUUID()}@${m.domain}>`;
  return [
    `From: ${m.fromName ? `${encWord(m.fromName)} <${m.from}>` : m.from}`, `To: ${m.to.join(", ")}`, `Subject: ${encWord(m.subject)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`, `Message-ID: ${id}`,
    ...threadHeaders(m.thread),
    ...(m.replyTo ? [`Reply-To: ${m.replyTo}`] : []),
    "MIME-Version: 1.0", "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "",
    (b64(m.html).match(/.{1,76}/g) ?? []).join("\r\n"),
  ].join("\r\n");
}

/* ---------- links: the page's own preview (Open Graph) ---------- */
type LinkMeta = { url: string; title: string | null; description: string | null; image: string | null; site: string | null };
const decodeEnt = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const attrOf = (tag: string, name: string): string | null => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i"));
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
};
/** fetch, and once more over HTTP/1.1 when a server trips over HTTP/2 */
let h1Client: any = undefined;
async function grab(url: string, init: RequestInit = {}): Promise<Response> {
  try { return await fetch(url, init); }
  catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    if (h1Client === undefined) { try { h1Client = (Deno as any).createHttpClient?.({ http2: false }) ?? null; } catch { h1Client = null; } }
    if (!h1Client) throw e;
    return await fetch(url, { ...init, client: h1Client } as any);
  }
}
const privateHost = (h: string) => /^(localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]|\[f[cd])/i.test(h);
/** The page's own card; when the site won't talk to this server (TLS quirks, bot walls), a preview service reads it. */
async function linkMeta(raw: string): Promise<LinkMeta> {
  try {
    const m = await linkMetaDirect(raw);
    if (m.title || m.image) return m;
    return (await linkMetaService(m.url).catch(() => null)) ?? m;
  } catch (e) {
    const viaService = await linkMetaService(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`).catch(() => null);
    if (viaService) return viaService;
    throw e;
  }
}
async function linkMetaService(url: string): Promise<LinkMeta | null> {
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 9000);
  try {
    const r = await fetch(`https://api.microlink.io/?url=${encodeURIComponent(url)}`, { signal: ctl.signal });
    const j: any = await r.json().catch(() => ({}));
    const d = j?.data;
    if (!r.ok || j?.status !== "success" || !d || (!d.title && !d.image?.url)) return null;
    return { url: d.url || url, title: d.title ? String(d.title).slice(0, 300) : null, description: d.description ? String(d.description).slice(0, 500) : null,
      image: d.image?.url ?? d.logo?.url ?? null, site: d.publisher || new URL(d.url || url).hostname.replace(/^www\./, "") };
  } finally { clearTimeout(tm); }
}
async function linkMetaDirect(raw: string): Promise<LinkMeta> {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`); } catch { throw new Error("That isn't a web link."); }
  if (!/^https?:$/.test(u.protocol) || privateHost(u.hostname)) throw new Error("That isn't a public web link.");
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 9000);
  try {
    const r = await grab(u.toString(), { redirect: "follow", signal: ctl.signal, headers: {
      "User-Agent": "Mozilla/5.0 (compatible; LinkedInBot/1.0; +http://www.linkedin.com) NextCRM/1.0", Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", "Accept-Language": "es,en;q=0.8",
    } });
    const final = r.url || u.toString();
    const ct = r.headers.get("content-type") ?? "";
    if (ct.startsWith("image/")) { try { await r.body?.cancel(); } catch { /* */ } return { url: final, title: null, description: null, image: final, site: new URL(final).hostname.replace(/^www\./, "") }; }
    if (!r.ok) throw new Error(`The page answered ${r.status}.`);
    let html = "";
    const reader = r.body?.getReader(); const dec = new TextDecoder();
    if (reader) {
      let total = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.length; html += dec.decode(value, { stream: true }); if (total > 800_000 || /<\/head>/i.test(html)) break; }
      try { await reader.cancel(); } catch { /* */ }
    }
    const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]);
    const map = new Map<string, string>();
    for (const t of metas) {
      const k = (attrOf(t, "property") ?? attrOf(t, "name") ?? attrOf(t, "itemprop"))?.toLowerCase();
      const c = attrOf(t, "content");
      if (k && c && !map.has(k)) map.set(k, decodeEnt(c).trim());
    }
    const title = map.get("og:title") || map.get("twitter:title") || decodeEnt(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? "").trim() || null;
    const description = map.get("og:description") || map.get("twitter:description") || map.get("description") || null;
    let image = map.get("og:image:secure_url") || map.get("og:image") || map.get("og:image:url") || map.get("twitter:image") || map.get("twitter:image:src") || map.get("image") || null;
    if (!image) { const l = html.match(/<link\b[^>]*rel=["']?(?:image_src|apple-touch-icon)["']?[^>]*>/i)?.[0]; if (l) image = attrOf(l, "href"); }
    if (image) { try { image = new URL(image, final).toString(); } catch { image = null; } }
    return { url: final, title: title ? title.slice(0, 300) : null, description: description ? description.slice(0, 500) : null, image, site: map.get("og:site_name") || new URL(final).hostname.replace(/^www\./, "") };
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw new Error("The page took too long to answer.");
    throw e;
  } finally { clearTimeout(tm); }
}

/* ---------- LinkedIn ---------- */
type Mention = { name: string; urn: string };
/** LinkedIn's "little text": reserved characters escaped, @Name → a real mention, #word → a hashtag. */
function liCommentary(text: string, mentions: Mention[]): string {
  const esc = (c: string) => (/[\\|{}@\[\]()<>#*_~]/.test(c) ? `\\${c}` : c);
  const ms = (Array.isArray(mentions) ? mentions : []).filter((m) => m?.name && /^urn:li:(person|organization):[\w-]+$/.test(String(m.urn)))
    .sort((a, b) => b.name.length - a.name.length);
  const tag = /[\p{L}\p{N}_]+/uy;
  let out = "", i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "@") {
      const m = ms.find((x) => text.startsWith(x.name, i + 1));
      if (m) { out += `@[${m.name.replace(/[\[\]]/g, "")}](${m.urn})`; i += 1 + m.name.length; continue; }
    }
    if (c === "#" && (i === 0 || /[\s(.,;:!?¡¿"'«]/.test(text[i - 1]))) {
      tag.lastIndex = i + 1; const h = tag.exec(text);
      if (h) { out += `{hashtag|\\#|${h[0]}}`; i += 1 + h[0].length; continue; }
    }
    out += esc(c); i++;
  }
  return out;
}
const liHeaders = (token: string, v: string) => ({ Authorization: `Bearer ${token}`, "LinkedIn-Version": v, "X-Restli-Protocol-Version": "2.0.0" });
/** A company page's number and name from its public page (when the API won't look it up). */
async function liOrgPage(vanity: string): Promise<{ id: string; name: string | null } | null> {
  const uas = [
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (compatible; LinkedInBot/1.0; +http://www.linkedin.com)",
  ];
  for (const ua of uas) {
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
      const r = await grab(`https://www.linkedin.com/company/${encodeURIComponent(vanity)}/`, { redirect: "follow", signal: ctl.signal, headers: { "User-Agent": ua, Accept: "text/html", "Accept-Language": "en-US,en;q=0.8" } });
      clearTimeout(tm);
      if (!r.ok) continue;
      const html = (await r.text()).slice(0, 2_000_000);
      const id = html.match(/urn:li:(?:organization|company|fsd_company):(\d{3,})/)?.[1] ?? html.match(/"(?:companyId|organizationId|objectUrn)"\s*:\s*"?(?:urn:li:company:)?(\d{3,})/)?.[1]
        ?? html.match(/currentCompany=(?:%5B%22|\[")(\d{3,})/)?.[1] ?? html.match(/[?&]f_C=(\d{3,})/)?.[1];
      const t = html.match(/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)/i)?.[1] ?? html.match(/<title>([^<]+)/i)?.[1] ?? null;
      const name = t ? decodeEnt(t).replace(/\s*[|\-–]\s*LinkedIn.*$/i, "").replace(/^LinkedIn\s*[|\-–]\s*/i, "").trim() || null : null;
      if (id) return { id, name };
    } catch { /* next */ }
  }
  return null;
}
/** A LinkedIn company page (link, vanity name or number) → { name, urn }. The API first (a member's sign-in);
 *  when it won't, the public page. `checked` = the name came from LinkedIn as the page writes it. */
async function liOrg(token: string, ref: string): Promise<{ name: string | null; urn: string; vanity: string | null; checked: boolean }> {
  const m = ref.match(/linkedin\.com\/(?:company|school|showcase)\/([^/?#\s]+)/i);
  const key = decodeURIComponent(m ? m[1] : ref.replace(/^@/, "")).trim();
  if (!key) throw new Error("Paste the company's LinkedIn page link.");
  let last = "";
  for (const v of LI_VERSIONS) {
    const r = /^\d+$/.test(key)
      ? await fetch(`${LI}/rest/organizationsLookup?ids=List(${key})`, { headers: liHeaders(token, v) })
      : await fetch(`${LI}/rest/organizations?q=vanityName&vanityName=${encodeURIComponent(key)}`, { headers: liHeaders(token, v) });
    const j: any = await r.json().catch(() => ({}));
    if (r.ok) {
      const o = /^\d+$/.test(key) ? j?.results?.[key] : j?.elements?.[0];
      if (!o?.id) throw new Error("LinkedIn has no company page by that name.");
      const name = o.localizedName ?? o.name?.localized?.[Object.keys(o.name?.localized ?? {})[0]] ?? key;
      return { name: String(name), urn: `urn:li:organization:${o.id}`, vanity: o.vanityName ?? null, checked: true };
    }
    last = j?.message || `LinkedIn error ${r.status}`;
    if (!(r.status === 426 || /version/i.test(last))) break;
  }
  if (/^\d+$/.test(key)) return { name: null, urn: `urn:li:organization:${key}`, vanity: null, checked: false };
  const pg = await liOrgPage(key);
  if (pg) return { name: pg.name, urn: `urn:li:organization:${pg.id}`, vanity: key, checked: !!pg.name };
  throw new Error("LinkedIn didn't give this page's number. Open the page on LinkedIn, copy the number from a link like linkedin.com/company/1234567, and paste it.");
}
/** A member's own name + URN (their sign-in); kept in connected_accounts.settings so it's asked once. */
async function liMe(accountId: string): Promise<{ name: string; urn: string; picture: string | null } | null> {
  const { data: a } = await admin.from("connected_accounts").select("settings, display_name").eq("id", accountId).maybeSingle();
  const st = ((a as any)?.settings ?? {}) as any;
  if (st.urn && st.li_name) return { name: st.li_name, urn: st.urn, picture: st.picture ?? null };
  try {
    const { token } = await accountAndToken(accountId);
    const r = await fetch(`${LI}/v2/userinfo`, { headers: { Authorization: `Bearer ${token}` } });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || !j.sub) return null;
    const me = { name: String(j.name || [j.given_name, j.family_name].filter(Boolean).join(" ") || (a as any)?.display_name || ""), urn: `urn:li:person:${j.sub}`, picture: j.picture ?? null };
    await admin.from("connected_accounts").update({ settings: { ...st, urn: me.urn, li_name: me.name, picture: me.picture } }).eq("id", accountId);
    return me;
  } catch { return null; }
}
const LI = "https://api.linkedin.com";
const LI_VERSIONS = ["202610", "202607", "202604", "202601", "202510"];
async function liPerson(token: string): Promise<string> {
  const r = await fetch(`${LI}/v2/userinfo`, { headers: { Authorization: `Bearer ${token}` } });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.sub) throw new Error(j?.message || `LinkedIn error ${r.status} — connect LinkedIn again in Settings › Integrations.`);
  return `urn:li:person:${j.sub}`;
}
/** A picture for the post (LinkedIn Images API): its URN, or null when it can't be uploaded. */
async function liImage(token: string, owner: string, version: string, url: string): Promise<string | null> {
  try {
    const init = await fetch(`${LI}/rest/images?action=initializeUpload`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "LinkedIn-Version": version, "X-Restli-Protocol-Version": "2.0.0", "Content-Type": "application/json" },
      body: JSON.stringify({ initializeUploadRequest: { owner } }),
    });
    const j: any = await init.json().catch(() => ({}));
    const up = j?.value?.uploadUrl, urn = j?.value?.image;
    if (!init.ok || !up || !urn) return null;
    let img = await grab(url).catch(() => null);
    // LinkedIn takes JPG, PNG and GIF: WebP, AVIF, SVG… go through an image converter first
    if (!img?.ok || !/image\/(jpe?g|png|gif)/i.test(img.headers.get("content-type") ?? "")) {
      try { await img?.body?.cancel(); } catch { /* */ }
      img = await fetch(`https://wsrv.nl/?url=${encodeURIComponent(url)}&output=jpg&w=1200&we`).catch(() => null);
    }
    if (!img?.ok) return null;
    const put = await fetch(up, { method: "PUT", headers: { Authorization: `Bearer ${token}` }, body: new Uint8Array(await img.arrayBuffer()) });
    return put.ok ? urn : null;
  } catch { return null; }
}
async function liPost(token: string, text: string, link: string | null, imageUrl: string | null, mentions: Mention[] = [], meta: LinkMeta | null = null, org: string | null = null): Promise<{ urn: string; url: string }> {
  // a company page (urn:li:organization:…) needs w_organization_social — LinkedIn's Community Management API
  const author = org ? `urn:li:organization:${org}` : await liPerson(token);
  let last = "";
  // a link without a picture: LinkedIn shows a card only with the page's picture, title and summary sent along
  const card = !imageUrl && link ? (meta?.url === link || meta?.image ? meta : await linkMeta(link).catch(() => null)) : null;
  let thumb: string | null = null, pic: string | null = null;
  for (const v of LI_VERSIONS) {
    if (imageUrl && !pic) pic = await liImage(token, author, v, imageUrl);
    if (card?.image && !thumb) thumb = await liImage(token, author, v, card.image);
    // a picture and a link: the link goes at the end of the text (a post has one or the other)
    const words = pic && link && !text.includes(link) ? `${text}\n\n${link}` : text;
    const body: any = {
      author, commentary: liCommentary(words, mentions), visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false,
    };
    if (pic) body.content = { media: { id: pic } };
    if (!body.content && link) body.content = { article: {
      source: link, title: (card?.title || link.replace(/^https?:\/\/(www\.)?/, "")).slice(0, 200),
      ...(card?.description ? { description: card.description.slice(0, 250) } : {}), ...(thumb ? { thumbnail: thumb } : {}),
    } };
    const r = await fetch(`${LI}/rest/posts`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "LinkedIn-Version": v, "X-Restli-Protocol-Version": "2.0.0", "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (r.ok) {
      const urn = r.headers.get("x-restli-id") ?? r.headers.get("x-linkedin-id") ?? "";
      return { urn, url: urn ? `https://www.linkedin.com/feed/update/${urn}/` : "https://www.linkedin.com/in/me/recent-activity/all/" };
    }
    const j: any = await r.json().catch(() => ({}));
    last = j?.message || `LinkedIn error ${r.status}`;
    if (org && (r.status === 401 || r.status === 403)) throw new Error("LinkedIn doesn't let this connection post as the company page — connect the company pages again in Settings › Integrations › LinkedIn.");
    if (!(r.status === 426 || /version/i.test(last))) break;          // only an unknown API version is worth another try
  }
  // older API that every member app still has (text + link)
  const ugc: any = {
    author, lifecycleState: "PUBLISHED", visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
    specificContent: { "com.linkedin.ugc.ShareContent": { shareCommentary: { text }, shareMediaCategory: link ? "ARTICLE" : "NONE", ...(link ? { media: [{ status: "READY", originalUrl: link }] } : {}) } },
  };
  const r2 = await fetch(`${LI}/v2/ugcPosts`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "X-Restli-Protocol-Version": "2.0.0", "Content-Type": "application/json" }, body: JSON.stringify(ugc) });
  if (!r2.ok) { const j2: any = await r2.json().catch(() => ({})); throw new Error(j2?.message || last || `LinkedIn error ${r2.status}`); }
  const urn = r2.headers.get("x-restli-id") ?? ((await r2.json().catch(() => ({}))) as any)?.id ?? "";
  return { urn, url: urn ? `https://www.linkedin.com/feed/update/${urn}/` : "https://www.linkedin.com/in/me/recent-activity/all/" };
}

/* Facebook pages and Instagram business accounts (Base · Maya › Social, SQL 208): published with the page's own token
   (connected_asset_tokens, kept by connected-accounts when Meta is connected with "facebook" / "instagram").
   Facebook: a photo post (/photos, the text as caption) or a text/link post (/feed). Instagram: a picture is required —
   /media (image_url + caption) then /media_publish (tried again while Instagram is still processing it). */
const FBG = "https://graph.facebook.com/v26.0";
async function fbPost(path: string, params: Record<string, string>): Promise<any> {
  const r = await fetch(`${FBG}${path}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || j?.error) { const e: any = new Error(j?.error?.error_user_msg || j?.error?.message || `Meta ${r.status}`); e.code = j?.error?.code; e.sub = j?.error?.error_subcode; throw e; }
  return j;
}
/** the page / Instagram account of the post and the page's token (Instagram publishes with its page's token) */
async function metaTarget(assetId: string, tenant: string, kind: "facebook" | "instagram"): Promise<{ id: string; token: string }> {
  const { data: a } = await admin.from("connected_assets").select("id, account_id, tenant_id, kind, external_id, extra").eq("id", assetId).maybeSingle();
  const want = kind === "facebook" ? "facebook_page" : "instagram";
  if (!a || (a as any).tenant_id !== tenant || (a as any).kind !== want) throw new Error(kind === "facebook" ? "That Facebook page isn't connected any more (Settings › Integrations › Meta)." : "That Instagram account isn't connected any more (Settings › Integrations › Meta).");
  let pageAsset = (a as any).id as string;
  if (kind === "instagram") {
    const { data: pg } = await admin.from("connected_assets").select("id").eq("account_id", (a as any).account_id).eq("kind", "facebook_page").eq("external_id", String((a as any).extra?.page_id ?? "")).maybeSingle();
    if (!pg) throw new Error("The Facebook page this Instagram account belongs to isn't connected — connect Meta again with Facebook and Instagram.");
    pageAsset = (pg as any).id;
  }
  const { data: t } = await admin.from("connected_asset_tokens").select("access_token").eq("asset_id", pageAsset).maybeSingle();
  if (!(t as any)?.access_token) throw new Error("No access stored for that page — connect Meta again in Settings › Integrations.");
  return { id: String((a as any).external_id), token: String((t as any).access_token) };
}
/** Publish one post's Facebook or Instagram part; writes the outcome on the post. */
async function publishMeta(post: any, net: "facebook" | "instagram", assetId: string): Promise<{ ok: boolean; url?: string; error?: string }> {
  const text = String(post.variants?.[net]?.text ?? "").trim() || String(post.body ?? "");
  const link = post.link_url ? String(post.link_url).trim() : null;
  const img = (Array.isArray(post.media) ? post.media : []).find((m: any) => m?.kind !== "video" && m?.url)?.url ?? null;
  const results = { ...(post.results ?? {}) };
  const now = new Date().toISOString();
  try {
    if (!text.trim() && !img) throw new Error("The post has no text.");
    const { id, token } = await metaTarget(assetId, post.tenant_id, net);
    let url = "", rid = "";
    if (net === "facebook") {
      const msg = link && !text.includes(link) && img ? `${text}\n\n${link}` : text;
      const j = img ? await fbPost(`/${id}/photos`, { url: img, caption: msg, access_token: token })
                    : await fbPost(`/${id}/feed`, { message: msg, ...(link ? { link } : {}), access_token: token });
      rid = String(j.post_id ?? j.id ?? "");
      url = rid ? `https://www.facebook.com/${rid}` : "";
    } else {
      if (!img) throw new Error("Instagram needs a picture or a video.");
      const c = await fbPost(`/${id}/media`, { image_url: img, caption: text.slice(0, 2200), access_token: token });
      let pub: any = null;
      for (let i = 0; i < 6 && !pub; i++) {
        try { pub = await fbPost(`/${id}/media_publish`, { creation_id: String(c.id), access_token: token }); }
        catch (e: any) { if (e?.code === 9007 || /not ready|not finished|processing/i.test(String(e?.message))) await new Promise((r) => setTimeout(r, 3000)); else throw e; }
      }
      if (!pub) throw new Error("Instagram is still processing the picture — it will be tried again.");
      rid = String(pub.id ?? "");
      try { const r = await fetch(`${FBG}/${rid}?fields=permalink&access_token=${encodeURIComponent(token)}`); const j: any = await r.json(); url = String(j?.permalink ?? ""); } catch { /* no link */ }
    }
    results[net] = { ...(results[net] ?? {}), url, id: rid, auto_at: now, auto_account: assetId, auto_error: null };
    const all = (post.networks ?? []).every((n: string) => results[n]?.auto_at);
    await admin.from("marketing_posts").update({ results, updated_at: now, ...(all ? { status: "published", published_at: now } : {}) }).eq("id", post.id);
    return { ok: true, url };
  } catch (e) {
    results[net] = { ...(results[net] ?? {}), auto_error: errMsg(e), auto_tried_at: now };
    const only = (post.networks ?? []).every((n: string) => n === net);
    await admin.from("marketing_posts").update({ results, updated_at: now, ...(only && post.status === "scheduled" ? { status: "failed" } : {}) }).eq("id", post.id);
    return { ok: false, error: errMsg(e) };
  }
}

/** Publish one post's LinkedIn part with an account; writes the outcome on the post. */
/* ---- measuring the posts (SQL 210/211) for Maya's best time ----
   Each published post is measured ONCE per network, at the same age — about 48 h after it went out (between 48 h and 14 days;
   the age is kept, the model only uses posts measured by 96 h): impressions (or reach / views) and engagement (reactions,
   comments, shares, saves, clicks) into results.<net>.m48. LinkedIn gives impressions only for company pages
   (organizationalEntityShareStatistics); as a person, just reactions and comments. Once a day per company the followers'
   countries (Instagram follower demographics) go to mk_social_series.audience, for the audience's time zone. */
async function liGet(token: string, path: string): Promise<any> {
  let last = "";
  for (const v of LI_VERSIONS) {
    const res = await fetch(`${LI}${path}`, { headers: { Authorization: `Bearer ${token}`, "LinkedIn-Version": v, "X-Restli-Protocol-Version": "2.0.0" } });
    if (res.status === 426) continue;
    const j: any = await res.json().catch(() => ({}));
    if (res.ok) return j;
    last = j?.message || `LinkedIn ${res.status}`;
    if (res.status !== 400) break;
  }
  throw new Error(last || "LinkedIn didn't answer");
}
/** the first of these Meta insight metrics that the post gives (they are being renamed: views ← impressions) */
async function metaInsight(id: string, token: string, metrics: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const m of metrics) {
    try {
      const r = await fetch(`${FBG}/${encodeURIComponent(id)}/insights?metric=${m}&access_token=${encodeURIComponent(token)}`);
      const j: any = await r.json().catch(() => ({}));
      if (!r.ok || j?.error) continue;
      const row = (j.data ?? [])[0];
      const v = Number(row?.values?.[0]?.value ?? row?.total_value?.value ?? NaN);
      if (Number.isFinite(v)) out[m] = v;
    } catch { /* that metric isn't there */ }
  }
  return out;
}
async function postStats(max = 8): Promise<number> {
  const now = Date.now(), since = new Date(now - 14 * 864e5).toISOString(), until = new Date(now - 48 * 3600e3).toISOString();
  const { data } = await admin.from("marketing_posts").select("id, tenant_id, networks, results, auto_accounts, published_at")
    .eq("status", "published").gte("published_at", since).lte("published_at", until).not("auto_accounts", "is", null).order("published_at", { ascending: true }).limit(150);
  let done = 0;
  for (const post of (data ?? []) as any[]) {
    if (done >= max) break;
    const results = { ...(post.results ?? {}) };
    let touched = false;
    for (const n of ["linkedin", "facebook", "instagram"] as const) {
      const r = results[n];
      if (!r?.auto_at || !post.auto_accounts?.[n] || r.m48) continue;
      const age = (now - new Date(r.auto_at).getTime()) / 3600e3;
      if (age < 48 || (r.m48_tried && now - new Date(r.m48_tried).getTime() < 6 * 3600e3)) continue;
      const at = new Date().toISOString();
      try {
        let m: Record<string, number | null> | null = null;
        if (n === "linkedin" && r.urn) {
          const { token } = await accountAndToken(String(r.auto_account ?? post.auto_accounts.linkedin));
          const sa = await liGet(token, `/rest/socialActions/${encodeURIComponent(String(r.urn))}`);
          m = { impressions: null, likes: Number(sa?.likesSummary?.totalLikes ?? 0), comments: Number(sa?.commentsSummary?.aggregatedTotalComments ?? sa?.commentsSummary?.totalFirstLevelComments ?? 0), shares: 0, clicks: 0, saves: 0 };
          const org = String(post.auto_accounts.linkedin_as ?? "").replace(/\D/g, "");
          if (org) {
            try {
              const kind = String(r.urn).startsWith("urn:li:share:") ? "shares" : "ugcPosts";
              const st = await liGet(token, `/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(`urn:li:organization:${org}`)}&${kind}=List(${encodeURIComponent(String(r.urn))})`);
              const t = st?.elements?.[0]?.totalShareStatistics;
              if (t) m = { impressions: Number(t.impressionCount ?? 0) || null, likes: Number(t.likeCount ?? m.likes), comments: Number(t.commentCount ?? m.comments), shares: Number(t.shareCount ?? 0), clicks: Number(t.clickCount ?? 0), saves: 0 };
            } catch { /* no page statistics with this sign-in: reactions only */ }
          }
        } else if ((n === "facebook" || n === "instagram") && r.id) {
          const { token } = await metaTarget(String(post.auto_accounts[n]), post.tenant_id, n);
          const fields = n === "instagram" ? "like_count,comments_count" : "reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares";
          const res = await fetch(`${FBG}/${encodeURIComponent(String(r.id))}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(token)}`);
          const j: any = await res.json().catch(() => ({}));
          if (!res.ok || j?.error) throw new Error(j?.error?.message || `Meta ${res.status}`);
          if (n === "instagram") {
            const ins = await metaInsight(String(r.id), token, ["views", "impressions", "reach", "saved", "shares"]);
            m = { impressions: ins.views ?? ins.impressions ?? null, reach: ins.reach ?? null, likes: Number(j.like_count ?? 0), comments: Number(j.comments_count ?? 0), shares: ins.shares ?? 0, saves: ins.saved ?? 0, clicks: 0 };
          } else {
            const ins = await metaInsight(String(r.id), token, ["post_impressions", "post_media_view", "post_impressions_unique", "post_clicks"]);
            m = { impressions: ins.post_impressions ?? ins.post_media_view ?? null, reach: ins.post_impressions_unique ?? null, likes: Number(j.reactions?.summary?.total_count ?? 0), comments: Number(j.comments?.summary?.total_count ?? 0), shares: Number(j.shares?.count ?? 0), clicks: ins.post_clicks ?? 0, saves: 0 };
          }
        }
        if (m) { results[n] = { ...r, m48: { ...m, age_h: Math.round(age), at }, m48_tried: at, m48_error: null }; touched = true; }
      } catch (e) {
        results[n] = { ...r, m48_tried: at, m48_error: errMsg(e) }; touched = true;
      }
    }
    if (touched) { await admin.from("marketing_posts").update({ results }).eq("id", post.id); done++; }
  }
  return done;
}
/** once a day, one company: its Instagram followers by country → every series of the company (audience) */
async function audienceRefresh(): Promise<number> {
  const old = new Date(Date.now() - 864e5).toISOString();
  const { data } = await admin.from("mk_social_series").select("id, tenant_id, networks, audience").not("networks->instagram->>asset", "is", null)
    .or(`audience.is.null,audience->>at.lt.${old}`).limit(1);
  const s = ((data ?? []) as any[])[0];
  if (!s) return 0;
  const at = new Date().toISOString();
  let audience: any = { countries: null, source: "instagram", at };
  try {
    const { id, token } = await metaTarget(String(s.networks.instagram.asset), s.tenant_id, "instagram");
    const r = await fetch(`${FBG}/${encodeURIComponent(id)}/insights?metric=follower_demographics&period=lifetime&metric_type=total_value&breakdown=country&access_token=${encodeURIComponent(token)}`);
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) throw new Error(j?.error?.message || `Meta ${r.status}`);
    const rows = j?.data?.[0]?.total_value?.breakdowns?.[0]?.results ?? [];
    const countries: Record<string, number> = {};
    for (const x of rows) { const k = String(x?.dimension_values?.[0] ?? "").toUpperCase(); if (k) countries[k] = Number(x?.value ?? 0); }
    audience = { countries: Object.keys(countries).length ? countries : null, source: "instagram", at };
  } catch (e) { audience = { countries: null, source: "instagram", at, error: errMsg(e) }; }
  await admin.from("mk_social_series").update({ audience }).eq("tenant_id", s.tenant_id);
  return 1;
}

async function publishLinkedIn(post: any, accountId: string): Promise<{ ok: boolean; url?: string; error?: string }> {
  const text = String(post.variants?.linkedin?.text ?? "").trim() || String(post.body ?? "");
  const link = post.link_url ? String(post.link_url).trim() : null;           // its card, even when the text also has it
  const img = (Array.isArray(post.media) ? post.media : []).find((m: any) => m?.kind !== "video" && m?.url)?.url ?? null;
  const results = { ...(post.results ?? {}) };
  const now = new Date().toISOString();
  try {
    if (!text.trim()) throw new Error("The post has no text.");
    let { acc, token } = await accountAndToken(accountId);
    if (acc.provider !== "linkedin") throw new Error("That account isn't a LinkedIn account.");
    // post as a company page: one this person's LinkedIn sign-in administers (connected_assets, kind linkedin_org)
    const asOrg = String(post.auto_accounts?.linkedin_as ?? "").replace(/\D/g, "") || null;
    if (asOrg) {
      const { data: pgs } = await admin.from("connected_assets").select("account_id").eq("kind", "linkedin_org").eq("external_id", asOrg).eq("user_id", acc.user_id);
      const own = ((pgs ?? []) as any[]).find((x) => x.account_id === accountId) ?? (pgs as any[] | null)?.[0];
      if (!own) throw new Error("That company page isn't connected to this LinkedIn account — connect the company pages in Settings › Integrations › LinkedIn, or post as yourself.");
      if (own.account_id !== accountId) ({ acc, token } = await accountAndToken(own.account_id));
    }
    const out = await liPost(token, text.slice(0, 3000), link, img, Array.isArray(post.mentions) ? post.mentions : [], post.link_preview ?? null, asOrg);
    results.linkedin = { ...(results.linkedin ?? {}), url: out.url, urn: out.urn, auto_at: now, auto_account: accountId, auto_error: null };
    const onlyLi = (post.networks ?? []).every((n: string) => n === "linkedin");
    await admin.from("marketing_posts").update({
      results, updated_at: now,
      ...(onlyLi ? { status: "published", published_at: now } : {}),
    }).eq("id", post.id);
    return { ok: true, url: out.url };
  } catch (e) {
    results.linkedin = { ...(results.linkedin ?? {}), auto_error: errMsg(e), auto_tried_at: now };
    const onlyLi = (post.networks ?? []).every((n: string) => n === "linkedin");
    await admin.from("marketing_posts").update({ results, updated_at: now, ...(onlyLi && post.status === "scheduled" ? { status: "failed" } : {}) }).eq("id", post.id);
    return { ok: false, error: errMsg(e) };
  }
}

/* =====================================================================
   Workflows (SQL 149): start by themselves when something happens, then run steps.
     trigger  campaign { campaign_id, event: sent | opened | clicked | replied | not_opened, days }
              post     { post_id | null (any), networks: [] | null, list_id | null }   once per post (and per person of a fixed list)
              form     { form_id | null (any) }                                         once per answer
              backfill: also what happened before the workflow was switched on
     steps    email  { template_id, wait_days, thread?, weekdays? }   a Marketing template, as a tracked send (marketing_sends.workflow_id);
                     weekdays: a send due on a Saturday / Sunday (Madrid) moves to the Monday after
              branch { days, paths: { replied, opened, none } }   waits for the e-mail before it
              task   { title, notes, assign: owner | creator | contact | <profile id>, due_days, wait_days }
              stop
   Runs: mk_workflow_runs (node = "2" or "2/opened/0"); log: mk_workflow_events.
   E-mails go from the workflow's connected account (Gmail / Outlook / IONOS), or its creator's own Outlook.
   ===================================================================== */
type WfNode = { id?: string; type: "email" | "branch" | "task" | "stop"; template_id?: string; wait_days?: number; days?: number;
  paths?: { replied?: WfNode[]; opened?: WfNode[]; none?: WfNode[] }; title?: string; notes?: string; assign?: string; due_days?: number;
  /** e-mail: a reply to the e-mail before it in this run — same thread */
  thread?: boolean;
  /** e-mail: never on a Saturday or Sunday (Madrid time) — it waits for the Monday after, same time */
  weekdays?: boolean };
const WF_DAY = 86400000;
const WF_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const wfLc = (s: unknown) => String(s ?? "").trim().toLowerCase();
function wfNodeAt(root: WfNode[], ptr: string | null): WfNode | null {
  if (!ptr) return null;
  const parts = ptr.split("/");
  let list: WfNode[] | undefined = root;
  let node: WfNode | null = null;
  for (let k = 0; k < parts.length; k += 2) {
    node = list?.[Number(parts[k])] ?? null;
    if (!node) return null;
    if (k + 1 < parts.length) list = node.paths?.[parts[k + 1] as "replied"] ?? [];
  }
  return node;
}
function wfNextPtr(root: WfNode[], ptr: string): string | null {
  const parts = ptr.split("/");
  const sib = [...parts.slice(0, -1), String(Number(parts[parts.length - 1]) + 1)].join("/");
  if (wfNodeAt(root, sib)) return sib;
  if (parts.length < 3) return null;
  return wfNextPtr(root, parts.slice(0, -2).join("/"));
}
function wfLanePtr(root: WfNode[], ptr: string, lane: string): string | null {
  const n = wfNodeAt(root, ptr);
  return (n?.paths?.[lane as "replied"] ?? []).length ? `${ptr}/${lane}/0` : wfNextPtr(root, ptr);
}
/** If `at` falls on a weekend (Madrid time): the same time on the Monday after; else null. */
const wfWeekendShift = (at: number): number | null => {
  const wd = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", weekday: "short" }).format(new Date(at));
  return wd === "Sat" ? at + 2 * WF_DAY : wd === "Sun" ? at + WF_DAY : null;
};
const wfDelay = (n: WfNode | null) => (n && (n.type === "email" || n.type === "task") ? Math.max(0, Number(n.wait_days) || 0) * WF_DAY : 0);
const wfFill = (text: string, vars: Record<string, string>, html: boolean) =>
  String(text ?? "").replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, k) => { const v = vars[String(k).toLowerCase()] ?? ""; return html ? v.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!)) : v; });
const WF_TRACK = `${(Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "")}/functions/v1/manage-users`;
const wfTrackUrl = (kind: "o" | "c" | "u", sendId: string, u?: string) => `${WF_TRACK}?mk=${kind}&s=${sendId}${u ? `&u=${encodeURIComponent(u)}` : ""}`;
const wfAttr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The person's own Outlook (Integrations › Outlook, outlook_tokens): a fresh token. */
async function wfOutlookToken(userId: string): Promise<string | null> {
  const { data } = await admin.from("outlook_tokens").select("*").eq("user_id", userId).maybeSingle();
  if (!data) return null;
  if (Date.now() < new Date((data as any).expires_at).getTime() - 60_000) return (data as any).access_token;
  const sc = String((data as any).scopes ?? "").split(/\s+/).filter(Boolean).map((x) => x.replace(/^https:\/\/graph\.microsoft\.com\//i, "")).filter((x) => !/^(openid|profile|email)$/i.test(x));
  const scope = [...new Set([...(sc.length ? sc : ["Calendars.ReadWrite", "User.Read"]), "offline_access"])].join(" ");
  const c = creds("microsoft");
  const r = await fetch(TOKEN_URL.microsoft, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, grant_type: "refresh_token", refresh_token: (data as any).refresh_token ?? "", scope }) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) return null;
  await admin.from("outlook_tokens").update({ access_token: j.access_token, refresh_token: j.refresh_token ?? (data as any).refresh_token, expires_at: new Date(Date.now() + (j.expires_in ?? 3600) * 1000).toISOString() }).eq("user_id", userId);
  return j.access_token;
}
/* ---------- threads: a follow-up step answers the e-mail before it ---------- */
const wfMsgId = (sid: string, box: string) => `<${sid}@${(box.split("@")[1] || "mail").toLowerCase()}>`;
const wfValidId = (s: unknown) => /^<[^<>\s@]+@[^<>\s@]+>$/.test(String(s ?? ""));
const FT_EPOCH = 11644473600000n;
const wfFt = (ms: number) => (BigInt(Math.round(ms)) + FT_EPOCH) * 10000n;
/** Outlook's Thread-Index: a 22-byte header (time + the first e-mail's id) and 5 bytes per reply. */
function wfThreadIndex(rootId: string, rootMs: number, replyMs: number[]): string {
  const ft = wfFt(rootMs);
  const b = new Uint8Array(22 + 5 * replyMs.length);
  for (let k = 0; k < 6; k++) b[k] = Number((ft >> BigInt(8 * (7 - k))) & 0xffn);
  const hex = rootId.replace(/-/g, "");
  for (let k = 0; k < 16; k++) b[6 + k] = parseInt(hex.slice(k * 2, k * 2 + 2), 16) || 0;
  const base = (ft >> 16n) << 16n;
  replyMs.forEach((ms, j) => {
    let d = wfFt(ms) - base; if (d < 0n) d = 0n;
    const v = d < (1n << 49n) ? ((d >> 18n) & 0x7fffffffn) << 8n : (1n << 39n) | (((d >> 23n) & 0x7fffffffn) << 8n);
    for (let k = 0; k < 5; k++) b[22 + 5 * j + k] = Number((v >> BigInt(8 * (4 - k))) & 0xffn);
  });
  let x = ""; b.forEach((c) => { x += String.fromCharCode(c); });
  return btoa(x);
}
/** What an e-mail of this run looked like: its subject and body, rendered again from its step's template. */
function wfRender(flow: WfNode[], tpls: Map<string, any>, s: any): { subject: string; body: string } | null {
  const node = wfNodeAt(flow, s.wf_node ?? null);
  const t = node?.template_id ? tpls.get(node.template_id) : null;
  if (!t) return null;
  const vals = { ...(s.merge ?? {}), unsubscribe_url: wfTrackUrl("u", s.id), unsubscribe_email: "" } as Record<string, string>;
  return { subject: wfFill(String(t.subject ?? t.name ?? ""), vals, false).replace(/\s+/g, " ").trim() || "(no subject)", body: wfFill(String(t.body_html ?? ""), vals, true) };
}
const wfEsc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
/** For a step sent as a reply: the e-mails before it in the run (newest first, back to the one that started the
 *  thread), the subject "RE: <first subject>", the headers that thread it and the earlier e-mails quoted below. */
async function wfThreadOf(wf: any, flow: WfNode[], tpls: Map<string, any>, runId: string, sid: string, sidAt: number) {
  const { data } = await admin.from("marketing_sends").select("id, wf_node, merge, message_id, sent_at, created_at, email")
    .eq("wf_run", runId).eq("status", "sent").neq("id", sid).order("sent_at", { ascending: false }).limit(12);
  return wfThreadFrom(wf, flow, tpls, (data ?? []) as any[], sidAt);
}
/** The same from the e-mails already sent (newest first) — a run's, or a test's kept in memory. */
async function wfThreadFrom(wf: any, flow: WfNode[], tpls: Map<string, any>, prev: any[], sidAt: number) {
  if (!prev.length) return null;
  const chain: any[] = [];
  for (const s of prev) { chain.push(s); if (!wfNodeAt(flow, s.wf_node ?? null)?.thread) break; }
  const root = chain[chain.length - 1];
  const rootMail = wfRender(flow, tpls, root);
  if (!rootMail) return null;
  const topic = rootMail.subject.replace(/^((re|fw|fwd|rv|aw)\s*:\s*)+/i, "");
  // who it's from, for the quoted headers
  let fromName = "", fromAddr = "";
  if (wf.sender_account) {
    const { data: acc } = await admin.from("connected_accounts").select("email, display_name").eq("id", wf.sender_account).maybeSingle();
    fromAddr = cleanAddr(wf.from_address) || String((acc as any)?.email ?? ""); fromName = String((acc as any)?.display_name ?? "");
  }
  const es = /\b(que|para|con|los|las|una|nuestro|equipo|saludos|gracias)\b/i.test(rootMail.body.replace(/<[^>]+>/g, " "));
  const L = es ? { from: "De", sent: "Enviado el", to: "Para", subject: "Asunto" } : { from: "From", sent: "Sent", to: "To", subject: "Subject" };
  const when = (iso: string) => new Date(iso).toLocaleString(es ? "es-ES" : "en-GB", { timeZone: "Europe/Madrid", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const quote = chain.map((s) => {
    const m = wfRender(flow, tpls, s);
    if (!m) return "";
    const subj = wfNodeAt(flow, s.wf_node ?? null)?.thread && s.id !== root.id ? `RE: ${topic}` : m.subject;
    const who = fromName ? `${wfEsc(fromName)} &lt;${wfEsc(fromAddr)}&gt;` : wfEsc(fromAddr);
    return `<div style="border:none;border-top:solid #e1e1e1 1pt;padding:8px 0 0;margin:20px 0 12px;font-family:Calibri,Arial,Helvetica,sans-serif;font-size:13px;line-height:1.45;color:#1b1f1b">`
      + `<b>${L.from}:</b> ${who}<br><b>${L.sent}:</b> ${wfEsc(when(s.sent_at ?? s.created_at))}<br><b>${L.to}:</b> ${wfEsc(String(s.email ?? ""))}<br><b>${L.subject}:</b> ${wfEsc(subj)}</div>`
      + `<div>${m.body}</div>`;
  }).join("");
  const ids = [...chain].reverse().map((s) => s.message_id).filter(wfValidId) as string[];
  const linked = wfValidId(root.message_id);
  const replies = [...chain].reverse().slice(1).map((s) => Date.parse(s.created_at));
  return {
    subject: `RE: ${topic}`,
    quote,
    thread: {
      inReplyTo: wfValidId(chain[0].message_id) ? chain[0].message_id : null,
      references: ids,
      topic,
      // only when the first one went out with its own Thread-Index (sent after this was added)
      index: linked ? wfThreadIndex(root.id, Date.parse(root.created_at), [...replies, sidAt]) : null,
    } as MailThread,
  };
}

/** One e-mail from the workflow's sender. */
async function wfSend(wf: any, to: string, subject: string, html: string, th?: { sid: string } & MailThread): Promise<{ ok: boolean; error?: string; retry?: boolean; messageId?: string | null }> {
  const replyTo = null;
  if (wf.sender_account) {
    const { data: acc } = await admin.from("connected_accounts").select("id, tenant_id, provider, email, display_name, settings").eq("id", wf.sender_account).maybeSingle();
    if (!acc || (acc as any).tenant_id !== wf.tenant_id) return { ok: false, error: "The sender account isn't connected any more (Settings › Integrations)." };
    const alias = cleanAddr(wf.from_address);
    if ((acc as any).provider === "smtp") {
      const { data: t } = await admin.from("connected_account_tokens").select("access_token").eq("account_id", (acc as any).id).maybeSingle();
      const st = (acc as any).settings ?? {}, box = String((acc as any).email);
      try {
        const thread = th ? { ...th, messageId: wfMsgId(th.sid, box) } : undefined;
        const data = mimeMail({ from: alias && okAddr(alias) ? alias : box, fromName: (acc as any).display_name ?? null, to: [to], subject, html, replyTo, domain: box.split("@")[1] || "mail", thread });
        const answer = await smtpSession({ host: st.host, port: st.port ?? 465, user: box, pass: (t as any)?.access_token ?? "" }, { from: box, to: [to], data });
        return { ok: true, messageId: thread?.messageId ?? answer.match(/[\w.-]{8,}/)?.[0] ?? null };
      } catch (e) { const m = smtpFriendly(e, st.host); return m.startsWith("throttled:") ? { ok: false, error: "throttled", retry: true } : { ok: false, error: m }; }
    }
    try {
      const { token } = await accountAndToken((acc as any).id);
      const r = (acc as any).provider === "google"
        ? await sendGmail(token, { to: [to], subject, html, from: alias && okAddr(alias) ? alias : (acc as any).email, replyTo, thread: th ? { ...th, messageId: wfMsgId(th.sid, String((acc as any).email)) } : undefined })
        : await sendGraph(token, { to: [to], subject, html, from: alias && okAddr(alias) && alias.toLowerCase() !== wfLc((acc as any).email) ? alias : null, replyTo });
      return r.ok ? { ok: true, messageId: (r as any).messageId ?? null } : { ok: false, error: r.error, retry: r.error === "throttled" || !!(r as any).retryAfter };
    } catch (e) { return { ok: false, error: errMsg(e) }; }
  }
  const owner = wf.created_by;
  const token = owner ? await wfOutlookToken(owner).catch(() => null) : null;
  if (!token) return { ok: false, error: "No sender: pick an account to send from (Gmail, Outlook or IONOS), or connect your Outlook." };
  const r = await sendGraph(token, { to: [to], subject, html, from: null, replyTo });
  return r.ok ? { ok: true } : { ok: false, error: r.error, retry: r.error === "throttled" || !!(r as any).retryAfter };
}

/** Replies to marketing e-mails (workflow ones and the campaigns workflows listen to), from the synced mailboxes. */
async function wfScanReplies(tenant: string, campaignIds: string[]) {
  const since = new Date(Date.now() - 30 * WF_DAY).toISOString();
  const or = [`workflow_id.not.is.null`, ...(campaignIds.length ? [`campaign_id.in.(${campaignIds.join(",")})`] : [])].join(",");
  const { data: sends } = await admin.from("marketing_sends").select("id, email, sent_at, campaign_id").eq("tenant_id", tenant).eq("status", "sent").is("replied_at", null).gte("sent_at", since).or(or).limit(5000);
  const list = (sends ?? []) as any[];
  if (!list.length) return 0;
  const by = new Map<string, any[]>();
  list.forEach((s) => { const k = wfLc(s.email); if (k) by.set(k, [...(by.get(k) ?? []), s]); });
  const { data: msgs } = await admin.from("ticket_mail_messages").select("from_email, received_at").eq("tenant_id", tenant).eq("direction", "in").gte("received_at", since).limit(20000);
  let n = 0;
  for (const m of (msgs ?? []) as any[]) {
    const ss = by.get(wfLc(m.from_email)); if (!ss) continue;
    for (const s of ss) {
      if (s._done || !s.sent_at || m.received_at < s.sent_at) continue;
      s._done = true; n++;
      await admin.from("marketing_sends").update({ replied_at: m.received_at }).eq("id", s.id).is("replied_at", null);
      await admin.from("marketing_events").insert({ tenant_id: tenant, campaign_id: s.campaign_id, send_id: s.id, kind: "reply" });
    }
  }
  return n;
}

/** People's details for e-mails and tasks (contact + its first company). */
/** A test of a workflow as it is in the editor (saved or not): every e-mail step along one path goes to one address,
 *  a few seconds apart instead of the days set — threads, quotes and the sender exactly as for real. Tasks and
 *  checks don't run (a check follows the lane asked for); nothing is tracked or counted. */
async function wfTest(me: { id: string; tenant: string }, p: any) {
  const to = cleanAddr(p.to);
  if (!okAddr(to)) return { error: "Write the e-mail address to send the test to." };
  const flow: WfNode[] = Array.isArray(p.flow) ? p.flow : [];
  const wf = { id: null, tenant_id: me.tenant, name: String(p.name ?? "") || "Test", sender_account: p.sender_account || null, from_address: p.from_address || null, created_by: me.id };
  const { data: tp } = await admin.from("mk_templates").select("id, name, subject, preheader, body_html").eq("tenant_id", me.tenant);
  const tpls = new Map(((tp ?? []) as any[]).map((x) => [x.id, x]));
  const lane = ["replied", "opened", "none"].includes(p.lane) ? p.lane : "none";
  const steps: { ptr: string; node: WfNode }[] = [];
  let ptr: string | null = flow.length ? "0" : null;
  for (let guard = 0; ptr && guard < 60; guard++) {
    const n = wfNodeAt(flow, ptr);
    if (!n || n.type === "stop") break;
    if (n.type === "email") steps.push({ ptr, node: n });
    ptr = n.type === "branch" ? wfLanePtr(flow, ptr, lane) : wfNextPtr(flow, ptr);
  }
  if (!steps.length) return { error: "There's no e-mail step to test." };
  let gap = Math.max(0, Math.min(120, Math.round(Number(p.gap) || 0)));
  if (steps.length > 1 && gap * (steps.length - 1) > 120) gap = Math.floor(120 / (steps.length - 1));
  // the person: the contact with that address, else whoever runs the test
  const { data: ct } = await admin.from("contacts").select("id").eq("tenant_id", me.tenant).ilike("email", to).limit(1);
  let who = await wfPerson((ct as any[] | null)?.[0]?.id ?? null, { email: to, name: "" });
  if (!(ct ?? []).length) {
    const { data: pr } = await admin.from("profiles").select("first_name, last_name").eq("id", me.id).maybeSingle();
    who = await wfPerson(null, { email: to, name: [(pr as any)?.first_name, (pr as any)?.last_name].filter(Boolean).join(" ") });
  }
  const vars = { ...who.vars, email: to, workflow: wf.name, list_name: "Test" } as Record<string, string>;
  const sent: any[] = [];
  const results: { step: number; subject: string | null; ok: boolean; error: string | null; at: string }[] = [];
  for (let k = 0; k < steps.length; k++) {
    if (k > 0 && gap) await new Promise((r) => setTimeout(r, gap * 1000));
    const { ptr: at, node } = steps[k];
    const t = node.template_id ? tpls.get(node.template_id) : null;
    if (!t) { results.push({ step: k + 1, subject: null, ok: false, error: "This step has no template.", at: new Date().toISOString() }); continue; }
    const sid = crypto.randomUUID(), sidAt = Date.now();
    const vals = { ...vars, unsubscribe_url: wfTrackUrl("u", sid), unsubscribe_email: "" };
    const body = wfFill(String(t.body_html ?? ""), vals, true);
    const pre = t.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${wfAttr(wfFill(t.preheader, vals, false))}</div>` : "";
    const tr = node.thread ? await wfThreadFrom(wf, flow, tpls, [...sent].reverse(), sidAt).catch(() => null) : null;
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1b1f1b;max-width:640px">${pre}${body}${tr?.quote ?? ""}</div>`;
    const own = wfFill(String(t.subject ?? t.name ?? ""), vals, false).replace(/\s+/g, " ").trim() || "(no subject)";
    const subject = tr?.subject ?? own;
    const res = await wfSend(wf, to, subject, html, tr ? { sid, ...tr.thread } : { sid, topic: own.replace(/^((re|fw|fwd|rv|aw)\s*:\s*)+/i, ""), index: wfThreadIndex(sid, sidAt, []) });
    results.push({ step: k + 1, subject, ok: res.ok, error: res.ok ? null : (res.error === "throttled" ? "The mail server asked to slow down — try again in a minute." : res.error ?? "Failed"), at: new Date().toISOString() });
    if (res.ok) sent.push({ id: sid, wf_node: at, merge: vars, message_id: res.messageId ?? null, sent_at: new Date().toISOString(), created_at: new Date(sidAt).toISOString(), email: to });
  }
  return { ok: results.some((r) => r.ok), gap, results };
}

async function wfPerson(contactId: string | null, fallback: { email?: string | null; name?: string | null }) {
  let c: any = null, co: any = null;
  if (contactId) {
    c = (await admin.from("contacts").select("id, first_name, last_name, email, position, city, marketing_opt_out").eq("id", contactId).maybeSingle()).data;
    const link = (await admin.from("company_contacts").select("company_id").eq("contact_id", contactId).limit(1)).data?.[0];
    if (link) co = (await admin.from("companies").select("id, name, city").eq("id", (link as any).company_id).maybeSingle()).data;
  }
  const first = c?.first_name ?? String(fallback.name ?? "").split(" ")[0] ?? "";
  const full = [c?.first_name, c?.last_name].filter(Boolean).join(" ") || String(fallback.name ?? "");
  return {
    contact: c, company: co,
    email: String(c?.email || fallback.email || "").trim(),
    vars: { first_name: first, last_name: c?.last_name ?? "", full_name: full, email: String(c?.email || fallback.email || ""), company: co?.name ?? "", position: c?.position ?? "", city: c?.city ?? co?.city ?? "" } as Record<string, string>,
  };
}

/** New runs for what happened since the last look (or since it was switched on). */
async function wfEnrol(wf: any): Promise<number> {
  const tr = wf.trigger ?? {};
  const after = tr.backfill ? "1970-01-01T00:00:00Z" : (wf.activated_at ?? wf.created_at);
  const rows: any[] = [];
  const add = (source: string, x: Record<string, unknown>) => rows.push({ tenant_id: wf.tenant_id, workflow_id: wf.id, source, status: "active", node: "0", next_at: new Date().toISOString(), ...x });
  if (tr.kind === "campaign" && tr.campaign_id) {
    const ev = String(tr.event ?? "opened");
    let q = admin.from("marketing_sends").select("id, contact_id, email, name, merge, sent_at, opened_at, clicked_at, replied_at, bounced_at, unsubscribed_at")
      .eq("campaign_id", tr.campaign_id).eq("status", "sent").limit(5000);
    if (ev === "opened") q = q.not("opened_at", "is", null).gte("opened_at", after);
    else if (ev === "clicked") q = q.not("clicked_at", "is", null).gte("clicked_at", after);
    else if (ev === "replied") q = q.not("replied_at", "is", null).gte("replied_at", after);
    else if (ev === "not_opened") {
      const d = Math.max(0, Number(tr.days) || 3);
      q = q.is("opened_at", null).is("bounced_at", null).is("unsubscribed_at", null).lte("sent_at", new Date(Date.now() - d * WF_DAY).toISOString()).gte("sent_at", new Date(new Date(after).getTime() - d * WF_DAY).toISOString());
    } else q = q.gte("sent_at", after);
    const { data } = await q;
    ((data ?? []) as any[]).forEach((s) => add(`send:${s.id}`, { contact_id: s.contact_id, email: s.email, name: s.name, merge: { ...(s.merge ?? {}), trigger_send: s.id } }));
  } else if (tr.kind === "form") {
    let q = admin.from("mk_form_responses").select("id, form_id, contact_id, company_id, email, created_at").eq("tenant_id", wf.tenant_id).gte("created_at", after).order("created_at").limit(2000);
    if (tr.form_id) q = q.eq("form_id", tr.form_id);
    const { data } = await q;
    const forms = new Map(((await admin.from("mk_forms").select("id, name").eq("tenant_id", wf.tenant_id)).data ?? []).map((f: any) => [f.id, f.name]));
    ((data ?? []) as any[]).forEach((r) => add(`form:${r.id}`, { contact_id: r.contact_id, company_id: r.company_id, email: r.email, merge: { form_name: forms.get(r.form_id) ?? "" } }));
  } else if (tr.kind === "post") {
    let q = admin.from("marketing_posts").select("id, title, body, networks, published_at, results, status").eq("tenant_id", wf.tenant_id).eq("status", "published").gte("published_at", after).limit(200);
    if (tr.post_id) q = q.eq("id", tr.post_id);
    const { data } = await q;
    const nets: string[] = Array.isArray(tr.networks) ? tr.networks : [];
    const posts = ((data ?? []) as any[]).filter((p) => !nets.length || (p.networks ?? []).some((n: string) => nets.includes(n)));
    let people: { contact_id: string; email: string | null; name: string | null }[] = [];
    if (posts.length && tr.list_id) {
      const { data: mem } = await admin.from("marketing_list_members").select("contact_id, company_id").eq("list_id", tr.list_id).limit(20000);
      const cts = new Set<string>(), cos = new Set<string>();
      ((mem ?? []) as any[]).forEach((m) => { if (m.contact_id) cts.add(m.contact_id); else if (m.company_id) cos.add(m.company_id); });
      if (cos.size) ((await admin.from("company_contacts").select("contact_id").in("company_id", [...cos].slice(0, 2000))).data ?? []).forEach((x: any) => cts.add(x.contact_id));
      for (let i = 0; i < [...cts].length; i += 500) {
        const { data: cs } = await admin.from("contacts").select("id, email, first_name, last_name").in("id", [...cts].slice(i, i + 500));
        ((cs ?? []) as any[]).forEach((c) => people.push({ contact_id: c.id, email: c.email, name: [c.first_name, c.last_name].filter(Boolean).join(" ") }));
      }
    }
    for (const p of posts) {
      const merge = { post_title: p.title || String(p.body ?? "").slice(0, 80), post_url: p.results?.linkedin?.url ?? "" };
      if (tr.list_id) people.forEach((x) => add(`post:${p.id}:${x.contact_id}`, { contact_id: x.contact_id, email: x.email, name: x.name, merge }));
      else add(`post:${p.id}`, { merge });
    }
  }
  if (!rows.length) return 0;
  let made = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const { data, error } = await admin.from("mk_workflow_runs").upsert(rows.slice(i, i + 500), { onConflict: "workflow_id,source", ignoreDuplicates: true }).select("id");
    if (!error) made += (data ?? []).length;
  }
  if (made) await admin.from("mk_workflow_events").insert({ tenant_id: wf.tenant_id, workflow_id: wf.id, kind: "enrol", detail: { made } });
  return made;
}

/** Moves one run along: the step it's on, then the next ones that are due now; stops at a wait. */
async function wfAdvance(wf: any, flow: WfNode[], r: any, tpls: Map<string, any>, lim: { budget: number; deadline: number }, stats: any) {
  let ptr: string | null = r.node ?? "0";
  let waitUntil: string | null = r.wait_until ?? null;
  let lastSend: string | null = r.last_send_id ?? null;
  const ev = (node: string | null, kind: string, detail: Record<string, unknown> = {}) =>
    admin.from("mk_workflow_events").insert({ tenant_id: wf.tenant_id, workflow_id: wf.id, run_id: r.id, node, kind, detail }).then(() => {}, () => {});
  const save = (patch: Record<string, unknown>) => admin.from("mk_workflow_runs").update({ ...patch, last_send_id: lastSend, updated_at: new Date().toISOString() }).eq("id", r.id);
  const finish = async (status = "done", error: string | null = null) => { await ev(ptr, status === "done" ? "end" : status, error ? { error } : {}); await save({ status, next_at: null, wait_until: null, node: ptr ?? r.node, error }); stats.finished++; };
  const go = async (next: string | null, minGap = 0): Promise<boolean> => {
    if (!next) { await finish(); return false; }
    const wait = Math.max(wfDelay(wfNodeAt(flow, next)), minGap);
    ptr = next; waitUntil = null;
    if (wait > 0) { await save({ node: next, wait_until: null, next_at: new Date(Date.now() + wait).toISOString() }); return false; }
    return true;
  };
  const who = await wfPerson(r.contact_id ?? null, { email: r.email, name: r.name });
  const vars = { ...who.vars, ...(r.merge ?? {}), workflow: wf.name ?? "" } as Record<string, string>;
  for (let guard = 0; guard < 16; guard++) {
    const n = wfNodeAt(flow, ptr);
    if (!n || n.type === "stop") { await finish(); return; }

    if (n.type === "email") {
      // "not on weekends": a Saturday or Sunday waits for Monday
      const mon = n.weekdays ? wfWeekendShift(Date.now()) : null;
      if (mon) { await save({ node: ptr, wait_until: null, next_at: new Date(mon).toISOString() }); return; }
      const t = n.template_id ? tpls.get(n.template_id) : null;
      const to = who.email;
      let skip: string | null = null;
      if (!t) skip = "The template of this step was deleted.";
      else if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) skip = "No e-mail address.";
      else if (who.contact?.marketing_opt_out) skip = "Unsubscribed.";
      else {
        const { data: un } = await admin.from("marketing_unsubscribes").select("id").eq("tenant_id", wf.tenant_id).ilike("email", to).limit(1);
        if ((un ?? []).length) skip = "Unsubscribed.";
        else skip = await pvGate(wf.tenant_id, to, r.contact_id ?? null);           // privacy (SQL 212)
      }
      if (!skip) {
        // an interrupted run doesn't send the same step twice
        const { data: done } = await admin.from("marketing_sends").select("id").eq("wf_run", r.id).eq("wf_node", ptr).eq("status", "sent").limit(1);
        if ((done ?? []).length) lastSend = (done as any[])[0].id;
        else {
          if (lim.budget <= 0 || Date.now() > lim.deadline) { await save({ node: ptr }); return; }
          lim.budget -= 1;
          const ins = await admin.from("marketing_sends").insert({ tenant_id: wf.tenant_id, campaign_id: null, workflow_id: wf.id, wf_run: r.id, wf_node: ptr, contact_id: r.contact_id ?? null,
            email: to, name: vars.full_name || null, merge: vars, status: "claimed", claimed_at: new Date().toISOString() }).select("id, created_at").single();
          if (ins.error) { await finish("failed", ins.error.message); return; }
          const sid = (ins.data as any).id as string;
          const sidAt = Date.parse((ins.data as any).created_at) || Date.now();
          const vals = { ...vars, unsubscribe_url: wfTrackUrl("u", sid), unsubscribe_email: "" };
          const links: string[] = [];
          let body = String(t.body_html ?? "").replace(/(<a\b[^>]*?\bhref=")([^"]+)(")/gi, (m: string, a: string, href: string, z: string) => {
            const raw = href.replace(/&amp;/g, "&");
            if (!/^https?:\/\//i.test(raw) || raw.includes("{{") || raw.startsWith(WF_TRACK)) return m;
            links.push(raw); return a + wfAttr(wfTrackUrl("c", sid, raw)) + z;
          });
          body = wfFill(body, vals, true);
          const pre = t.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${wfAttr(wfFill(t.preheader, vals, false))}</div>` : "";
          const pixel = `<img src="${wfTrackUrl("o", sid)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0">`;
          // a reply in the same thread: "RE: <first subject>", answering the one before, the earlier ones quoted below
          const tr = n.thread ? await wfThreadOf(wf, flow, tpls, r.id, sid, sidAt).catch(() => null) : null;
          const notice = await pvNotice(wf.tenant_id, sid, to, r.contact_id ?? null, body).catch(() => "");
          const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1b1f1b;max-width:640px">${pre}${body}${notice}${pixel}${tr?.quote ?? ""}</div>`;
          const own = wfFill(String(t.subject ?? t.name ?? ""), vals, false).replace(/\s+/g, " ").trim() || "(no subject)";
          const subject = tr?.subject ?? own;
          // every workflow e-mail carries its own Message-ID and starts (or continues) an Outlook conversation
          const res = await wfSend(wf, to, subject, html, tr ? { sid, ...tr.thread }
            : { sid, topic: own.replace(/^((re|fw|fwd|rv|aw)\s*:\s*)+/i, ""), index: wfThreadIndex(sid, sidAt, []) });
          if (res.ok) {
            await admin.from("marketing_sends").update({ status: "sent", sent_at: new Date().toISOString(), message_id: res.messageId ?? null, links }).eq("id", sid);
            lastSend = sid; stats.sent++;
            await ev(ptr, "email", { template: t.name, to, send: sid });
          } else if (res.retry) {
            await admin.from("marketing_sends").delete().eq("id", sid);
            await save({ node: ptr, next_at: new Date(Date.now() + 15 * 60_000).toISOString() }); return;
          } else {
            await admin.from("marketing_sends").update({ status: "failed", error: String(res.error ?? "Failed").slice(0, 500), links }).eq("id", sid);
            stats.failed++;
            await ev(ptr, "error", { template: t.name, to, error: res.error });
            await admin.from("mk_workflows").update({ last_error: `${to}: ${res.error}` }).eq("id", wf.id);
            // a sender problem: try again tomorrow rather than skipping people
            await save({ node: ptr, next_at: new Date(Date.now() + WF_DAY).toISOString() }); return;
          }
        }
      } else { stats.skipped++; await ev(ptr, "skip", { template: t?.name ?? null, reason: skip }); }
      const next = wfNextPtr(flow, ptr!);
      if (!(await go(next, wfNodeAt(flow, next)?.type === "email" ? 3600_000 : 0))) return;
      continue;
    }

    if (n.type === "task") {
      const people = new Set<string>();
      const a = String(n.assign ?? "owner");
      if (a === "owner") { if (wf.owner_id) people.add(wf.owner_id); }
      else if (a === "creator") { if (wf.created_by) people.add(wf.created_by); }
      else if (a === "contact") {
        if (r.contact_id) ((await admin.from("contact_assignees").select("profile_id").eq("contact_id", r.contact_id)).data ?? []).forEach((x: any) => people.add(x.profile_id));
      } else if (WF_UUID.test(a)) people.add(a);
      if (!people.size) { const f = wf.owner_id ?? wf.created_by; if (f) people.add(f); }
      const title = wfFill(String(n.title || "Follow up with {{full_name}}"), vars, false).replace(/\s+/g, " ").trim().slice(0, 300) || "Follow up";
      let what = "";
      if (lastSend) {
        const s = (await admin.from("marketing_sends").select("opened_at, clicked_at, replied_at").eq("id", lastSend).maybeSingle()).data as any;
        if (s) what = s.replied_at ? "replied to the e-mail" : s.clicked_at ? "clicked a link in the e-mail" : s.opened_at ? "opened the e-mail" : "hasn't opened the e-mail";
      }
      const desc = [wfFill(String(n.notes ?? ""), vars, false), `From the marketing workflow "${wf.name}"${vars.full_name || r.email ? ` — ${vars.full_name || r.email}${vars.company ? ` (${vars.company})` : ""}${what ? ` ${what}` : ""}` : ""}.`].filter(Boolean).join("\n\n");
      const due = new Date(Date.now() + Math.max(0, Number(n.due_days) || 0) * WF_DAY).toISOString();
      let made = 0;
      for (const p of people) {
        const { error } = await admin.from("tracking_tasks").insert({ tenant_id: wf.tenant_id, tracking_id: null, title, description: desc, kind: "quick", priority: "normal", status: "todo", progress: 0,
          due_at: due, assignee_id: p, company_id: r.company_id ?? who.company?.id ?? null, requester_contact_id: r.contact_id ?? null, source: "manual", external_ref: `mk-wf:${wf.id}:${r.id}:${ptr}`, created_by: wf.created_by ?? p });
        if (!error) made++;
      }
      stats.tasks += made;
      await ev(ptr, "task", { title, people: [...people], made });
      if (!(await go(wfNextPtr(flow, ptr!)))) return;
      continue;
    }

    if (n.type === "branch") {
      const days = Math.max(0, Number(n.days) || 0);
      if (!waitUntil || r.node !== ptr) { waitUntil = new Date(Date.now() + days * WF_DAY).toISOString(); r.node = ptr; }
      const s = lastSend ? (await admin.from("marketing_sends").select("opened_at, clicked_at, replied_at").eq("id", lastSend).maybeSingle()).data as any : null;
      let lane: string | null = null;
      if (s?.replied_at) lane = "replied";
      else if (Date.now() >= new Date(waitUntil).getTime()) lane = s?.opened_at || s?.clicked_at ? "opened" : "none";
      if (!lane) {
        const nextCheck = Math.min(new Date(waitUntil).getTime(), Date.now() + 3600_000);
        await save({ node: ptr, wait_until: waitUntil, next_at: new Date(Math.max(nextCheck, Date.now() + 5 * 60_000)).toISOString() });
        return;
      }
      stats.branched++;
      await ev(ptr, "branch", { lane });
      if (!(await go(wfLanePtr(flow, ptr!, lane)))) return;
      continue;
    }
    await finish(); return;
  }
  await save({ node: ptr, wait_until: waitUntil });
}

/** Every active workflow (of one company, or of all): new runs, then each due run a step further. */
async function wfDue(only?: { tenant?: string; id?: string }) {
  const deadline = Date.now() + 110_000;
  let q = admin.from("mk_workflows").select("*").eq("status", "active");
  if (only?.tenant) q = q.eq("tenant_id", only.tenant);
  if (only?.id) q = q.eq("id", only.id);
  const { data: wfs } = await q;
  const stats = { enrolled: 0, sent: 0, failed: 0, skipped: 0, tasks: 0, branched: 0, finished: 0, replies: 0 };
  const lim = { budget: 80, deadline };
  const tenants = new Set(((wfs ?? []) as any[]).map((w) => w.tenant_id));
  for (const t of tenants) {
    const cids = ((wfs ?? []) as any[]).filter((w) => w.tenant_id === t && w.trigger?.kind === "campaign" && w.trigger?.campaign_id).map((w) => w.trigger.campaign_id);
    stats.replies += await wfScanReplies(t, cids).catch(() => 0);
  }
  for (const wf of (wfs ?? []) as any[]) {
    if (Date.now() > deadline) break;
    try {
      stats.enrolled += await wfEnrol(wf);
      const flow = (Array.isArray(wf.flow) ? wf.flow : wf.flow?.nodes ?? []) as WfNode[];
      const { data: tp } = await admin.from("mk_templates").select("id, name, subject, preheader, body_html").eq("tenant_id", wf.tenant_id);
      const tpls = new Map(((tp ?? []) as any[]).map((x) => [x.id, x]));
      const { data: runs } = await admin.from("mk_workflow_runs").select("*").eq("workflow_id", wf.id).eq("status", "active").lte("next_at", new Date().toISOString()).order("next_at").limit(200);
      for (const r of (runs ?? []) as any[]) {
        if (Date.now() > deadline || lim.budget <= 0) break;
        await wfAdvance(wf, flow, r, tpls, lim, stats);
      }
      await admin.from("mk_workflows").update({ last_run_at: new Date().toISOString() }).eq("id", wf.id);
    } catch (e) {
      await admin.from("mk_workflows").update({ last_error: errMsg(e), last_run_at: new Date().toISOString() }).eq("id", wf.id);
    }
  }
  return stats;
}

/* ---------------------------------------------------------------------
   Recurring campaigns sent by the SERVER (SQL 182 + 183) — BASE (Clickwise automatic series), for Enterprise to copy.
   rec_due (pg_cron 'marketing-recurring' every 5 min, x-cs-cron):
     0 · a plain series (mk_recurring.ai = false) whose time has come → a campaign from its next e-mail
         (emails[] in order; after_last "repeat" starts again, "stop" ends it). AI series are written by
         ai-gateway rec_prepare up to 3 h before, so here they are already campaigns.
     1 · a server campaign (server_send) whose scheduled_at has come → who gets it (mk_server_recipients:
         the list's people, minus anyone e-mailed in the series' last avoid_days, at most max_per_send)
         → queued sends → status sending; its series moves on to the next date (or ends).
     2 · sending: one e-mail at a time (claimed first, so a browser tab can never send the same row),
         tracked like the workflows' (open pixel, clicks, unsubscribe), from the series' account
         (or the creator's Outlook); finished → status sent with its stats.
   A paused / stopped series keeps its prepared campaign from going out.
   --------------------------------------------------------------------- */
interface RecSchedule { kind: "every" | "dates"; n?: number; unit?: "day" | "week" | "month"; days?: number[]; time?: string; start?: string; dates?: string[]; end?: { kind: "never" | "count" | "until"; n?: number; date?: string } }
const recTzOff = (ms: number) => {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms));
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  return (Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - ms) / 60000;
};
const recMadrid = (y: number, mo: number, d: number, h: number, mi: number) => { const wall = Date.UTC(y, mo, d, h, mi); let ms = wall - recTzOff(wall) * 60000; ms = wall - recTzOff(ms) * 60000; return ms; };
const recDow = (y: number, mo: number, d: number) => ((new Date(Date.UTC(y, mo, d)).getUTCDay() + 6) % 7) + 1;
const recHm = (t?: string) => { const [h, m] = String(t || "09:00").split(":").map(Number); return [Number.isFinite(h) ? h : 9, Number.isFinite(m) ? m : 0]; };
const recYmd = (s?: string) => { const [y, m, d] = String(s || "").split("-").map(Number); return y && m && d ? [y, m - 1, d] : null; };
const recLocal = (s: string) => { const [d, t] = String(s).split("T"); const a = recYmd(d); if (!a) return NaN; const [h, m] = recHm(t); return recMadrid(a[0], a[1], a[2], h, m); };
/** the same maths as the app's brain/series.ts recNext — keep them equal */
function recNext(s: RecSchedule, afterMs: number, sent = 0): number | null {
  const end = s?.end ?? { kind: "never" };
  if (end.kind === "count" && sent >= Math.max(1, Number(end.n) || 1)) return null;
  const u = end.kind === "until" ? recYmd(end.date) : null;
  const until = u ? recMadrid(u[0], u[1], u[2], 23, 59) : Infinity;
  let cand: number | null = null;
  if (s?.kind === "dates") {
    cand = (s.dates ?? []).map(recLocal).filter((x) => Number.isFinite(x) && x > afterMs).sort((a, b) => a - b)[0] ?? null;
  } else {
    const st = recYmd(s?.start);
    if (!st) return null;
    const [y, mo, d] = st;
    const [h, mi] = recHm(s.time);
    const n = Math.max(1, Math.round(Number(s.n) || 1));
    if (s.unit === "day") {
      for (let k = 0; k < 4000 && cand == null; k++) { const ms = recMadrid(y, mo, d + k * n, h, mi); if (ms > afterMs) cand = ms; }
    } else if (s.unit === "month") {
      for (let k = 0; k < 1200 && cand == null; k += n) { const last = new Date(Date.UTC(y, mo + k + 1, 0)).getUTCDate(); const ms = recMadrid(y, mo + k, Math.min(d, last), h, mi); if (ms > afterMs) cand = ms; }
    } else {
      const days = [...new Set((s.days ?? []).filter((x) => x >= 1 && x <= 7))].sort((a, b) => a - b);
      const ds = days.length ? days : [recDow(y, mo, d)];
      const monday = d - (recDow(y, mo, d) - 1);
      for (let w = 0; w < 600 * n && cand == null; w += n) {
        for (const dd of ds) { const day = monday + w * 7 + (dd - 1); if (day < d) continue; const ms = recMadrid(y, mo, day, h, mi); if (ms > afterMs) { cand = ms; break; } }
      }
    }
  }
  if (cand == null || cand > until) return null;
  return cand;
}
const recFmt = (ms: number) => new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(ms));


/* ---------- the best moment to send a Maya campaign (SQL 215, 2026-12-15) ----------
   Each weekday × hour (Madrid, 7:00–19:00) is a Beta model of "this e-mail gets a reply": success = replies (1) and
   clicks (½) of every e-mail the company sent in the last year, plus opens as a weak signal (×0.15). The prior is what
   works in B2B (Tue–Thu mornings best, weekends worst) scaled to the company's own rate, worth 25 e-mails a slot — the
   company's data takes over as it grows. Each run draws from every slot of the next 4 days (Thompson sampling: the best
   on average wins most often, the uncertain ones still get tried) and goes at the earliest slot within 85% of the best,
   so strong days aren't skipped for a slightly better one later. */
const ST_DAY = [0, 0.95, 1.1, 1.1, 1.05, 0.85, 0.35, 0.3];
const ST_HOUR: Record<number, number> = { 7: 0.6, 8: 1.05, 9: 1.2, 10: 1.15, 11: 1, 12: 0.85, 13: 0.7, 14: 0.8, 15: 0.95, 16: 0.95, 17: 0.8, 18: 0.6, 19: 0.45 };
const ST_HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
interface StRow { dow: number; hour: number; n: number; pos: number | string; opens: number }
interface StSlot { dow: number; hour: number; a: number; b: number; mean: number; n: number }
interface StModel { slots: StSlot[]; n: number; replies: number; conf: "low" | "medium" | "high" }
function stModel(rows: StRow[]): StModel {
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
function stNext(model: StModel, fromMs: number, draw: boolean): { at: number; dow: number; hour: number } | null {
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
const stTop = (model: StModel, k = 3) => [...model.slots].sort((a, b) => b.mean - a.mean).slice(0, k).map((s) => ({ dow: s.dow, hour: s.hour, rate: Math.round(s.mean * 1000) / 10 }));

/** a Maya campaign on "Best time": the next batch's moment, drawn from the company's own e-mails (SQL 215) */
async function stBestFor(series: any, fromMs: number): Promise<{ at: number; best: any } | null> {
  const { data, error } = await admin.rpc("mk_send_times_for", { p_tenant: series.tenant_id });
  if (error) return null;
  const model = stModel((data ?? []) as StRow[]);
  const nx = stNext(model, Math.max(fromMs, Date.now()), true);
  if (!nx) return null;
  return { at: nx.at, best: { next: new Date(nx.at).toISOString(), dow: nx.dow, hour: nx.hour, top: stTop(model), n: model.n, replies: model.replies, conf: model.conf, at: new Date().toISOString() } };
}

/** the series moves on: its next date, or it ends (a Maya campaign on "Best time": the moment Maya draws, SQL 215) */
async function recAdvance(series: any, fromMs: number, campaignId: string | null) {
  const sent = (Number(series.sent_count) || 0) + (campaignId ? 1 : 0);
  let next = recNext(series.schedule ?? {}, fromMs, sent);
  let best: any = null;
  if (next != null && series.kind === "maya" && series.maya?.timing === "best") {
    try { const b = await stBestFor(series, fromMs); if (b) { next = b.at; best = b.best; } } catch { /* the fixed hour, as before */ }
  }
  await admin.from("mk_recurring").update({
    ...(best ? { best } : {}),
    sent_count: sent, ...(campaignId ? { last_at: new Date().toISOString(), last_campaign_id: campaignId } : {}),
    next_at: next == null ? null : new Date(next).toISOString(),
    ...(next == null ? { status: "ended", ended_at: new Date().toISOString() } : {}), updated_at: new Date().toISOString(),
  }).eq("id", series.id);
}

/* ENTERPRISE 2026-12-04 · a series' own form in each e-mail (SQL 184, mk_recurring.form mode "one"; the AI-written
   form of each send is made by ai-gateway rec_prepare). The same block as ai-gateway's recFormBlock — keep them alike. */
const recFEsc = (x: string) => String(x ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** The form block in the e-mail (forms/formsKit.tsx emailBlock, without the coloured edge). */
function recFormBlock(form: any, origin: string, campaignName: string): string {
  const st = form.settings ?? {};
  const accent = /^#[0-9a-f]{6}$/i.test(String(st.accent ?? "")) ? st.accent : "#0f8a5f";
  const base = `${origin.replace(/\/+$/, "")}/f/${form.token}?e={{email}}&utm_source=email&utm_campaign=${encodeURIComponent(campaignName)}`;
  const q = (form.fields ?? []).find((f: any) => ["single", "yes_no", "rating", "nps", "scale"].includes(f.type));
  let quick = "";
  if (q) {
    const yes = form.lang === "en" ? ["Yes", "No"] : ["Sí", "No"];
    const vals: string[] = q.type === "single" ? (q.options ?? []).slice(0, 6) : q.type === "yes_no" ? yes : q.type === "rating" ? ["1", "2", "3", "4", "5"]
      : q.type === "nps" ? Array.from({ length: 11 }, (_, i) => String(i)) : Array.from({ length: Math.min(10, Math.max(3, q.max || 5)) }, (_, i) => String(i + 1));
    const small = vals.length > 6;
    const cells = vals.map((v) => `<td style="padding:3px"><a href="${recFEsc(`${base}&q=${q.id}&a=${encodeURIComponent(v)}`)}" style="display:block;min-width:${small ? 28 : 64}px;padding:${small ? "8px 6px" : "10px 14px"};border:1px solid #d6dfda;border-radius:8px;background:#ffffff;color:#14211b;font-size:${small ? 13 : 14}px;font-weight:600;text-align:center;text-decoration:none">${recFEsc(q.type === "rating" ? "★".repeat(Number(v)) : v)}</a></td>`).join("");
    quick = `<p style="margin:14px 0 6px;font-size:14px;font-weight:600;color:#14211b">${recFEsc(q.label)}</p><table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate"><tr>${cells}</tr></table>`;
  }
  const btn = q ? (form.lang === "en" ? "Answer the rest" : "Responder el resto") : st.button || (form.lang === "en" ? "Fill in the form" : "Rellenar el formulario");
  return `<div data-mkform="${recFEsc(form.token)}" style="margin:18px 0 22px;padding:18px 20px;border:1px solid #dfe7e2;border-radius:12px;background:#f6f9f7">`
    + `<p style="margin:0 0 4px;font-size:16px;font-weight:700;color:#14211b">${recFEsc(st.title || form.name)}</p>`
    + (st.intro ? `<p style="margin:0;font-size:13.5px;color:#4b5b54">${recFEsc(st.intro)}</p>` : "")
    + quick
    + `<p style="margin:16px 0 0"><a href="${recFEsc(base)}" style="display:inline-block;padding:11px 20px;border-radius:8px;background:${accent};color:#ffffff;font-size:14px;font-weight:700;text-decoration:none">${recFEsc(btn)} →</a></p>`
    + `</div>`;
}
/** the block goes where the e-mail says {{form}}, else just before the footer (<!--mk-footer-->), else at the end */
function recPutForm(body: string, block: string): string {
  if (body.includes("{{form}}")) return body.replace("{{form}}", block);
  const i = body.indexOf("<!--mk-footer-->");
  if (i >= 0) return body.slice(0, i) + block + body.slice(i);
  const j = body.search(/<\/body>/i);
  return j >= 0 ? body.slice(0, j) + block + body.slice(j) : body + block;
}

/** 0 · plain series: a campaign from the next e-mail of the list it keeps */
async function recPlainDue(stats: any) {
  const { data: due } = await admin.from("mk_recurring").select("*").eq("status", "active").eq("ai", false).lte("next_at", new Date().toISOString()).limit(20);
  for (const s of (due ?? []) as any[]) {
    // Maya › Campaigns as a sequence (SQL 196): each person through e-mails 1, 2, 3… at their own pace
    if (s.kind === "maya" && Array.isArray(s.maya?.seq?.steps) && s.maya.seq.steps.length) { await seqDue(s, stats).catch((e) => console.error("seq due", s.id, errMsg(e))); continue; }
    const mails = Array.isArray(s.emails) ? s.emails : [];
    const i = Number(s.sent_count) || 0;
    if (!mails.length || !s.list_id || (s.after_last === "stop" && i >= mails.length)) {
      await admin.from("mk_recurring").update({ status: "ended", ended_at: new Date().toISOString(), next_at: null, last_error: mails.length && s.list_id ? null : "No e-mail or list to send." }).eq("id", s.id);
      continue;
    }
    const { data: have } = await admin.from("marketing_campaigns").select("id").eq("recurring_id", s.id).eq("scheduled_at", s.next_at).limit(1);
    if ((have ?? []).length) continue;                                 // already made, waiting to start
    const m = mails[i % mails.length] ?? {};
    let subject = String(m.subject ?? ""), pre = m.preheader ?? null, body = String(m.body_html ?? ""), tplName: string | null = null;
    if (m.template_id) {
      const { data: t } = await admin.from("mk_templates").select("name, subject, preheader, body_html").eq("id", m.template_id).maybeSingle();
      if (t) { subject = subject || (t as any).subject; pre = pre ?? (t as any).preheader; body = body || (t as any).body_html; tplName = (t as any).name; }
    }
    // the series' form in the e-mail (ENTERPRISE, SQL 184)
    let formId: string | null = null;
    const fc = (s.form ?? {}) as any;
    if (fc.on && fc.form_id) {
      const { data: fm } = await admin.from("mk_forms").select("id, name, token, status, fields, settings").eq("id", fc.form_id).eq("tenant_id", s.tenant_id).maybeSingle();
      if (fm) {
        if ((fm as any).status !== "live") await admin.from("mk_forms").update({ status: "live", updated_at: new Date().toISOString() }).eq("id", (fm as any).id);
        body = recPutForm(body, recFormBlock({ ...(fm as any), lang: s.lang }, String(fc.origin ?? "").trim() || "https://nextcrm.atebiz.com", `${s.name} · ${recFmt(Date.parse(s.next_at))}`));
        formId = (fm as any).id;
      } else await admin.from("mk_recurring").update({ last_error: "The series' form was deleted — the e-mail goes without it." }).eq("id", s.id);
    } else body = body.replace("{{form}}", "");
    const { data: c, error } = await admin.from("marketing_campaigns").insert({
      tenant_id: s.tenant_id, created_by: s.created_by, status: "scheduled", scheduled_at: s.next_at, server_send: true, recurring_id: s.id,
      name: `${s.name} · ${recFmt(Date.parse(s.next_at))}`, list_id: s.list_id, subject, preheader: pre, body_html: body,
      template_id: m.template_id ?? null, template_name: tplName, sender_account: s.sender_account, from_mailbox: s.from_address, reply_to: s.reply_to,
      track_opens: s.track_opens !== false, track_clicks: s.track_clicks !== false, tags: ["recurring"], ...(formId ? { form_id: formId } : {}),
    }).select("id").single();
    if (error) { await admin.from("mk_recurring").update({ last_error: error.message }).eq("id", s.id); continue; }
    stats.created++;
    void c;
  }
}

/* ---------------------------------------------------------------------
   Maya › Campaigns as a SEQUENCE (Base, 2026-12-08, SQL 196). On each date of the campaign's schedule:
   the follow-ups first (people waiting for e-mail 3, then 2 — each after its wait, if they haven't replied), then
   e-mail 1 for the new people (and those whose "everyone again" window opened), at most max_per_send in all.
   Each e-mail may have active versions (A/B): its people are split between them. Each (e-mail, version) is one
   campaign (seq_step / seq_variant) whose sends recSend sends like any other. When Maya has writing to do — the next
   follow-up while people already got the last written one, or an A/B round to judge — ai_due wakes ai-gateway seq_prepare.
   --------------------------------------------------------------------- */
/* "everyone again" as rounds (SQL 197): round n opens (n-1) periods after again_from — the same dates as grow.ts roundDate */
const seqDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
function seqAdd(day: string, n: number, unit: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (unit !== "months") return new Date(Date.UTC(y, m - 1, d + (unit === "weeks" ? 7 : 1) * n)).toISOString().slice(0, 10);
  const tm = m - 1 + n, yy = y + Math.floor(tm / 12), mm = ((tm % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, "0")}-${String(Math.min(d, new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate())).padStart(2, "0")}`;
}
const seqRoundDate = (m: any, from: string, n: number) => seqAdd(from, (n - 1) * Math.max(1, Number(m.again) || 1), m.again_unit === "weeks" || m.again_unit === "days" ? m.again_unit : "months");
const seqRoundNow = (m: any, from: string, today: string) => { if (!(Number(m.again) > 0)) return 1; let n = 1; while (n < 400 && seqRoundDate(m, from, n + 1) <= today) n++; return n; };

/* each person in their own language — the same table as the app's grow.ts langOf, and its srcKey hash */
const MK_C_LANG: Record<string, string> = {};
for (const [l, xs] of Object.entries({
  es: "es,spain,espana,mx,mexico,ar,argentina,co,colombia,cl,chile,pe,peru,ve,venezuela,ec,ecuador,gt,guatemala,cu,cuba,bo,bolivia,do,dominican republic,republica dominicana,hn,honduras,py,paraguay,sv,el salvador,ni,nicaragua,cr,costa rica,pa,panama,uy,uruguay,pr,puerto rico,gq,equatorial guinea,guinea ecuatorial",
  pt: "pt,portugal,br,brazil,brasil,ao,angola,mz,mozambique,mocambique,cv,cape verde,cabo verde,gw,guinea-bissau,guine-bissau,st,sao tome and principe,tl,timor-leste",
  fr: "fr,france,be,belgium,belgique,lu,luxembourg,mc,monaco,ma,morocco,maroc,dz,algeria,algerie,tn,tunisia,tunisie,sn,senegal,ci,cote d'ivoire,ivory coast,cm,cameroon,cameroun",
  de: "de,germany,deutschland,alemania,at,austria,osterreich,ch,switzerland,schweiz,suiza,li,liechtenstein",
  it: "it,italy,italia,sm,san marino,va,vatican",
})) for (const k of xs.split(",")) MK_C_LANG[k.trim()] = l;
const mkLangOf = (c: unknown): string => { const k = String(c ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase(); return k ? MK_C_LANG[k] ?? "en" : ""; };
const mkTrKey = (m: any): string => {
  const t = JSON.stringify([m?.subject ?? "", m?.preheader ?? "", m?.paragraphs ?? [], m?.cta_label ?? "", m?.ps ?? ""]);
  let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

async function seqDue(s: any, stats: any) {
  const m = s.maya ?? {}, seq = m.seq ?? {}, steps: any[] = Array.isArray(seq.steps) ? seq.steps : [];
  // 2026-12-10: e-mail 2, 3… (up to 8) go to each person who didn't reply, one "everyone again" period after the one
  // before (no period: only e-mail 1); Maya rewrites each e-mail as she learns (its iterations: the versions)
  // 2026-12-15: at most TWO e-mails to a person who doesn't reply — e-mail 1 and one follow-up (steps 3+ never go out)
  const gapDays = Number(m.again) > 0 ? Math.max(1, Number(m.again)) * (m.again_unit === "days" ? 1 : m.again_unit === "weeks" ? 7 : 30) : 0;
  const lists: string[] = Array.isArray(m.list_ids) && m.list_ids.length ? m.list_ids : s.list_id ? [s.list_id] : [];
  const at = Date.parse(s.next_at) || Date.now();
  if (!lists.length) { await admin.from("mk_recurring").update({ last_error: "Nobody to send to: choose who gets it." }).eq("id", s.id); await recAdvance(s, at, null); return; }
  let left = Math.max(1, Math.min(2000, Number(s.max_per_send) || 50));
  let last: string | null = null, sent = 0, aiNeed = false, note: string | null = null, aiAt: string | null = null;
  // the mailboxes it goes out from (SQL 199): several sending addresses take turns, each at most sender_cap a day
  // (across all campaigns), so no account gets burned; "" = the creator's own Outlook. One mailbox: as before.
  const pickd = Array.isArray(m.senders) && m.senders.length > 0;
  let senders: string[] = [...new Set<string>((pickd ? m.senders : [s.sender_account ?? ""]).map((v: unknown) => String(v ?? "")))];
  const idsOf = (xs: string[]) => xs.filter((v) => /^[0-9a-f-]{36}$/i.test(v));
  const boxes: Record<string, string> = {};
  if (idsOf(senders).length) {
    const { data: acs } = await admin.from("connected_accounts").select("id, email, status").in("id", idsOf(senders));
    for (const a of (acs ?? []) as any[]) boxes[a.id] = a.status === "error" ? "" : a.email;
    if (pickd) senders = senders.filter((v) => v === "" || !!boxes[v]);          // gone or signed out: skipped
  }
  const capEach = Math.max(1, Math.min(2000, Number(m.sender_cap) || 40));
  const used: Record<string, number> = {};
  // everyone it can (2026-12-09): the only limit is each mailbox's own a day (one mailbox too)
  if (idsOf(senders).length) { const { data: u } = await admin.rpc("mk_sender_today", { p_ids: idsOf(senders) }); for (const r of (u ?? []) as any[]) used[r.account] = Number(r.n) || 0; }
  const room: Record<string, number> = Object.fromEntries(senders.map((v) => [v, Math.max(0, capEach - (used[v] ?? 0))]));
  left = Math.min(left, senders.reduce((t, v) => t + room[v], 0));
  if (!senders.length || left <= 0) {
    await recAdvance(s, at, null);
    await admin.from("mk_recurring").update({ last_error: !senders.length ? "None of the campaign's mailboxes can send: connect them again (Settings › Integrations)." : "Every mailbox reached its limit for today — it goes on tomorrow." }).eq("id", s.id);
    return;
  }
  /** a day's e-mail to these people: one campaign per mailbox, the people shared out in turn while each has room */
  const launch = async (who: any[], x: { step: number; variant: string; name: string; subject: string; pre: string | null; html: string; tags: string[] }) => {
    const parts = new Map<string, any[]>();
    let j = 0;
    for (const p of who) {
      let t = 0;
      while (t < senders.length && room[senders[j % senders.length]] <= 0) { j++; t++; }
      if (t >= senders.length) break;
      const acc = senders[j % senders.length]; j++; room[acc]--;
      if (!parts.has(acc)) parts.set(acc, []);
      parts.get(acc)!.push(p);
    }
    for (const [acc, list] of parts) {
      const own = acc === String(s.sender_account ?? "");
      const { data: c, error: ce } = await admin.from("marketing_campaigns").insert({
        tenant_id: s.tenant_id, created_by: s.created_by, status: "sending", started_at: new Date().toISOString(), scheduled_at: s.next_at, server_send: true, recurring_id: s.id,
        seq_step: x.step, seq_variant: x.variant, name: `${x.name}${parts.size > 1 && boxes[acc] ? ` · ${boxes[acc]}` : ""}`, list_id: lists[0],
        subject: x.subject, preheader: x.pre, body_html: x.html,
        sender_account: acc || null, from_mailbox: own ? s.from_address : null, reply_to: s.reply_to, track_opens: s.track_opens !== false, track_clicks: s.track_clicks !== false,
        tags: x.tags, stats: { total: list.length, queued: list.length, sent: 0, failed: 0, skipped: 0 },
      }).select("id").single();
      if (ce || !c) { note = ce?.message ?? "The campaign couldn't be made."; continue; }
      const rows = list.map((p) => ({
        tenant_id: s.tenant_id, campaign_id: (c as any).id, contact_id: p.contact_id, email: p.email, name: [p.first_name, p.last_name].filter(Boolean).join(" ") || null, status: "queued",
        merge: { first_name: p.first_name, last_name: p.last_name, full_name: [p.first_name, p.last_name].filter(Boolean).join(" "), email: p.email, company: p.company, position: p.job, city: p.city },
      }));
      for (let q = 0; q < rows.length; q += 500) await admin.from("marketing_sends").insert(rows.slice(q, q + 500));
      last = (c as any).id; sent += list.length; left -= list.length; stats.started++;
    }
  };
  // each person in their own language (SQL 200): one e-mail's people split by the language of their country; a version
  // goes in a language only when its translation is current (made from this text), else in the campaign's language
  const base = String(s.lang || "es"), byLang = m.auto_lang !== false;
  const launchL = async (who: any[], o: any, x: { step: number; variant: string; name: string; tags: string[] }) => {
    const groups = new Map<string, any[]>();
    const tr = o?.tr && typeof o.tr === "object" ? o.tr : {};
    const key = mkTrKey(o.mail);
    const ok = (L: string) => L === base || (tr[L]?.html && tr[L]?.src === key);
    if (byLang && Object.keys(tr).length) {
      const cids = who.map((p) => p.contact_id).filter(Boolean), cmap: Record<string, string> = {};
      for (let i = 0; i < cids.length; i += 400) { const { data } = await admin.from("contacts").select("id, country").in("id", cids.slice(i, i + 400)); for (const r of (data ?? []) as any[]) cmap[r.id] = r.country; }
      for (const p of who) { let L = mkLangOf(cmap[p.contact_id]) || base; if (!ok(L)) L = base; if (!groups.has(L)) groups.set(L, []); groups.get(L)!.push(p); }
    } else groups.set(base, who);
    for (const [L, list] of groups) {
      const t = L === base ? { subject: o.mail.subject, pre: o.mail.preheader || null, html: o.html } : { subject: tr[L].mail.subject, pre: tr[L].mail.preheader || null, html: tr[L].html };
      await launch(list, { ...x, name: `${x.name}${groups.size > 1 ? ` · ${L.toUpperCase()}` : ""}`, subject: String(t.subject), pre: t.pre, html: String(t.html) });
    }
  };
  // the rounds: which one is open today, and when Maya drafts the next one
  const today = seqDay(), again = false as boolean;   // 2026-12-10: no rounds by date any more — e-mail 2, 3… per person (gapDays)
  const from = String(m.again_from || s.only_since || s.created_at || today).slice(0, 10);
  const rounds: any[] = Array.isArray(seq.rounds) ? seq.rounds : [];
  const rNow = again ? seqRoundNow(m, from, today) : 1;
  if (again && seq.auto) {
    const n1 = rNow + 1;
    if (!rounds.some((r) => Number(r.n) === n1 && r.html)) {
      const draft = seqAdd(seqRoundDate(m, from, n1), -Math.max(1, Number(m.draft_days) || 3), "days");
      if (draft <= today) aiNeed = true; else aiAt = `${draft}T07:00:00Z`;
    }
  }
  /** this round's new e-mail, to everyone who already got the campaign and didn't reply (before the new people's e-mail 1) */
  const roundSend = async () => {
    if (!again || rNow < 2) return;
    const r = rounds.find((x) => Number(x.n) === rNow);
    if (!r?.html || !r?.mail?.subject) { if (seq.auto) aiNeed = true; else note = `Round ${rNow}'s e-mail isn't written yet — write it in The e-mails.`; return; }
    if (m.round_ok && !r.ok_at) { note = `Round ${rNow}'s e-mail is waiting for your OK.`; return; }
    const { data: ppl, error } = await admin.rpc("mk_round_recipients", { p_series: s.id, p_round: rNow, p_open: `${seqRoundDate(m, from, rNow)}T00:00:00Z`, p_last_step: steps.length, p_max: left });
    if (error) { note = `Who gets round ${rNow}: ${error.message}`; return; }
    const who = (ppl ?? []) as any[];
    if (!who.length) return;
    await launchL(who, r, { step: 0, variant: `R${rNow}`, name: `${s.name} · R${rNow} · ${recFmt(at)}`, tags: ["maya", "sequence", "round"] });
  };
  for (let i = steps.length - 1; i >= 0 && left > 0; i--) {
    if (i === 0) { await roundSend().catch((e) => { note = `Round ${rNow}: ${errMsg(e)}`; }); if (left <= 0) break; }
    const k = i + 1, st = steps[i] ?? {};
    if (k > 2) continue;                       // two e-mails at most
    if (k > 1 && !gapDays) continue;
    const vars = (Array.isArray(st.variants) ? st.variants : []).filter((v: any) => !v.retired && v.html && v.mail?.subject);
    if (!vars.length) { if (k > 1 && seq.auto) aiNeed = true; continue; }
    const { data: ppl, error } = await admin.rpc("mk_seq_recipients", { p_series: s.id, p_step: k, p_wait_days: k === 1 ? 0 : gapDays, p_max: left });
    if (error) { await admin.from("mk_recurring").update({ last_error: `Who gets e-mail ${k}: ${error.message}` }).eq("id", s.id); continue; }
    const people = (ppl ?? []) as any[];
    if (!people.length) continue;
    // split between the active versions, in turn
    const groups: any[][] = vars.map(() => []);
    people.forEach((p, j) => groups[j % vars.length].push(p));
    for (let g = 0; g < vars.length; g++) {
      const v = vars[g], who = groups[g];
      if (!who.length) continue;
      await launchL(who, v, { step: k, variant: String(v.id ?? "A"), name: `${s.name} · ${k}${vars.length > 1 ? String(v.id ?? "") : ""} · ${recFmt(at)}`, tags: ["maya", "sequence"] });
    }
    // the last written e-mail went out and there is room for one more: Maya writes the next follow-up
    // the last e-mail went out and there's room for one more: Maya writes the next one (from how these did)
    if (k === steps.length && seq.auto && gapDays && steps.length < 2) aiNeed = true;
    if (seq.auto) aiNeed = true;   // an A/B round to judge, or a new iteration to write when it has taught enough
  }
  await recAdvance(s, at, last);
  const due = aiNeed ? new Date().toISOString() : aiAt && (!s.ai_due || aiAt < s.ai_due) ? aiAt : null;
  await admin.from("mk_recurring").update({ last_error: note ?? (sent ? null : "Nobody to send to this time (everyone is waiting for their next e-mail, or the lists are empty)."), ...(due ? { ai_due: due } : {}) }).eq("id", s.id);
}

/** 1 · a server campaign whose time has come: who gets it, then sending */
async function recStart(c: any, stats: any) {
  const series = c.recurring_id ? (await admin.from("mk_recurring").select("*").eq("id", c.recurring_id).maybeSingle()).data as any : null;
  if (c.recurring_id && !series) { await admin.from("marketing_campaigns").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", c.id); return; }
  if (series && series.status !== "active") return;                  // paused or stopped: it waits (or never goes)
  const { data: took } = await admin.from("marketing_campaigns").update({ status: "sending", started_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", c.id).eq("status", "scheduled").select("id");
  if (!(took ?? []).length) return;                                  // somebody else started it
  const avoid = series ? Math.max(0, Number(series.avoid_days) || 0) : 0;
  const max = series ? Math.max(1, Math.min(5000, Number(series.max_per_send) || 300)) : 5000;
  const { data: people, error } = await admin.rpc("mk_server_recipients", { p_campaign: c.id, p_avoid_days: avoid, p_max: max });
  if (error) {
    await admin.from("marketing_campaigns").update({ status: "paused", updated_at: new Date().toISOString() }).eq("id", c.id);
    if (series) await admin.from("mk_recurring").update({ last_error: `Who gets it: ${error.message}` }).eq("id", series.id);
    return;
  }
  const rows = ((people ?? []) as any[]).map((p) => ({
    tenant_id: c.tenant_id, campaign_id: c.id, contact_id: p.contact_id, email: p.email, name: [p.first_name, p.last_name].filter(Boolean).join(" ") || null, status: "queued",
    merge: { first_name: p.first_name, last_name: p.last_name, full_name: [p.first_name, p.last_name].filter(Boolean).join(" "), email: p.email, company: p.company, position: p.job, city: p.city },
  }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error: e } = await admin.from("marketing_sends").insert(rows.slice(i, i + 500));
    if (e && !/duplicate|unique/i.test(e.message)) { if (series) await admin.from("mk_recurring").update({ last_error: e.message }).eq("id", series.id); }
  }
  await admin.from("marketing_campaigns").update({ stats: { total: rows.length, queued: rows.length, sent: 0, failed: 0, skipped: 0 } }).eq("id", c.id);
  if (series) {
    await recAdvance(series, Math.max(Date.parse(c.scheduled_at) || Date.now(), Date.parse(series.next_at ?? "") || 0), c.id);
    if (!rows.length) await admin.from("mk_recurring").update({ last_error: "Nobody to send to this time (everyone was e-mailed recently, or the audience is empty)." }).eq("id", series.id);
    else await admin.from("mk_recurring").update({ last_error: null }).eq("id", series.id);
  }
  stats.started++;
}

async function recStats(cid: string) {
  const s = { total: 0, queued: 0, sent: 0, failed: 0, skipped: 0 } as Record<string, number>;
  for (const st of ["queued", "claimed", "sent", "failed", "skipped"]) {
    const { count } = await admin.from("marketing_sends").select("id", { count: "exact", head: true }).eq("campaign_id", cid).eq("status", st);
    const k = st === "claimed" ? "queued" : st;
    s[k] = (s[k] ?? 0) + (count ?? 0);
  }
  s.total = s.queued + s.sent + s.failed;
  return s;
}

/** 2 · sends the queued e-mails of one server campaign (until the time box or the budget runs out) */
/* ---- privacy (SQL 212): who may get a cold e-mail, and the GDPR art. 14 notice on each one ----
   mk_privacy_gate says why an e-mail must not go (personal address, blocked country / source, a country where only consent
   or an existing relationship allows it…). The notice says who writes, why, where the address came from (Lusha, Apollo,
   Hunter, an import, the CRM) and links to the person's own page (the app's /d/<send>): see, download, erase, object. */
const PV_SRC: Record<string, [string, string]> = {
  lusha: ["Lusha, un directorio de datos profesionales", "Lusha, a business contact directory"],
  apollo: ["Apollo, un directorio de datos profesionales", "Apollo, a business contact directory"],
  hunter: ["Hunter, que recoge direcciones profesionales publicadas en la web", "Hunter, which collects business addresses published on the web"],
  import: ["una lista de contactos importada", "an imported contact list"],
  crm: ["nuestro registro de contactos profesionales", "our record of business contacts"],
};
const pvCache = new Map<string, any>();
async function pvSettings(tenant: string): Promise<any> {
  if (pvCache.has(tenant)) return pvCache.get(tenant);
  const [{ data: pv }, { data: tn }] = await Promise.all([
    admin.from("mk_privacy").select("*").eq("tenant_id", tenant).maybeSingle(),
    admin.from("tenants").select("name").eq("id", tenant).maybeSingle(),
  ]);
  const v = { ...(pv ?? { notice_on: true }), tenant_name: (tn as any)?.name ?? "" };
  pvCache.set(tenant, v);
  return v;
}
/** null = it may go; otherwise why not. A missing SQL 212 never stops sending. */
async function pvGate(tenant: string, email: string, contact: string | null): Promise<string | null> {
  const { data, error } = await admin.rpc("mk_privacy_gate", { p_tenant: tenant, p_email: email, p_contact: contact });
  return error ? null : ((data as string | null) || null);
}
/** the art. 14 line under the e-mail (empty when switched off) */
async function pvNotice(tenant: string, sendId: string, email: string, contact: string | null, body: string): Promise<string> {
  const pv = await pvSettings(tenant);
  if (pv.notice_on === false) return "";
  const { data: src } = await admin.rpc("mk_privacy_source", { p_tenant: tenant, p_email: email, p_contact: contact });
  const es = /\b(que|para|con|los|las|una|nuestro|equipo|saludos|gracias|hola)\b/i.test(body.replace(/<[^>]+>/g, " "));
  const k = String((src as any)?.source ?? "crm");
  const from = (PV_SRC[k] ?? PV_SRC.crm)[es ? 0 : 1];
  const at = (src as any)?.at ? new Date((src as any).at).toLocaleDateString(es ? "es-ES" : "en-GB", { month: "long", year: "numeric" }) : "";
  const who = wfEsc(String(pv.controller_name || pv.tenant_name || ""));
  const link = pv.app_url ? `${String(pv.app_url).replace(/\/$/, "")}/d/${sendId}` : "";
  const mail = pv.privacy_email ? wfEsc(String(pv.privacy_email)) : "";
  const a = (u: string, t: string) => `<a href="${wfAttr(u)}" style="color:#8a948f">${t}</a>`;
  const txt = es
    ? `${who ? `${who} es responsable de tus datos. ` : ""}Te escribimos por tu puesto profesional, con base en el interés legítimo (art. 6.1.f RGPD). Obtuvimos tu dirección de ${wfEsc(from)}${at ? `, en ${at}` : ""}. ${link ? `Puedes ver qué datos tenemos, descargarlos, pedir que los borremos u oponerte ${a(link, "aquí")}` : mail ? `Para ver, borrar u oponerte a tus datos escribe a ${a(`mailto:${mail}`, mail)}` : "Para ver, borrar u oponerte a tus datos responde a este correo"}${link && mail ? `, o escribir a ${a(`mailto:${mail}`, mail)}` : ""}.`
    : `${who ? `${who} is responsible for your data. ` : ""}We write to you about your professional role, on the basis of legitimate interest (GDPR art. 6.1.f). We got your address from ${wfEsc(from)}${at ? `, in ${at}` : ""}. ${link ? `You can see what we hold, download it, have it erased or object ${a(link, "here")}` : mail ? `To see, erase or object to your data write to ${a(`mailto:${mail}`, mail)}` : "To see, erase or object to your data reply to this e-mail"}${link && mail ? `, or write to ${a(`mailto:${mail}`, mail)}` : ""}.`;
  return `<p style="margin:14px 0 0;font-size:11px;line-height:1.5;color:#8a948f">${txt}</p>`;
}

async function recSend(c: any, lim: { budget: number; deadline: number }, stats: any) {
  // e-mails a crashed run claimed and never finished go back to the queue
  await admin.from("marketing_sends").update({ status: "queued", claimed_at: null }).eq("campaign_id", c.id).eq("status", "claimed").lt("claimed_at", new Date(Date.now() - 10 * 60_000).toISOString());
  const sender = { tenant_id: c.tenant_id, sender_account: c.sender_account, from_address: c.from_mailbox, created_by: c.created_by };
  let pace = 0;
  if (c.sender_account) {
    const { data: acc } = await admin.from("connected_accounts").select("provider").eq("id", c.sender_account).maybeSingle();
    pace = (acc as any)?.provider === "smtp" ? 7_300 : 1_500;          // IONOS: 500 an hour · Gmail / Outlook: ~40 a minute
  } else pace = 1_500;
  while (Date.now() < lim.deadline && lim.budget > 0) {
    const { data: nx } = await admin.from("marketing_sends").select("id").eq("campaign_id", c.id).eq("status", "queued").order("created_at").limit(1);
    const id = ((nx ?? []) as any[])[0]?.id;
    if (!id) {
      const { count } = await admin.from("marketing_sends").select("id", { count: "exact", head: true }).eq("campaign_id", c.id).eq("status", "claimed");
      if (!count) {
        await admin.from("marketing_campaigns").update({ status: "sent", finished_at: new Date().toISOString(), stats: await recStats(c.id), updated_at: new Date().toISOString() }).eq("id", c.id);
        stats.finished++;
      }
      return;
    }
    const { data: cl } = await admin.from("marketing_sends").update({ status: "claimed", claimed_at: new Date().toISOString() }).eq("id", id).eq("status", "queued").select("*");
    const row = ((cl ?? []) as any[])[0];
    if (!row) continue;                                               // a browser tab took it
    lim.budget--;
    const to = String(row.email ?? "").trim();
    const { data: un } = await admin.from("marketing_unsubscribes").select("id").eq("tenant_id", c.tenant_id).ilike("email", to).limit(1);
    if ((un ?? []).length || !okAddr(to)) { await admin.from("marketing_sends").update({ status: "skipped", error: (un ?? []).length ? "Unsubscribed." : "No e-mail address." }).eq("id", row.id); stats.skipped++; continue; }
    // privacy (SQL 212): who may not get it, said on the send
    const why = await pvGate(c.tenant_id, to, row.contact_id ?? null);
    if (why) { await admin.from("marketing_sends").update({ status: "skipped", error: why }).eq("id", row.id); stats.skipped++; continue; }
    const vals = { ...(row.merge ?? {}), unsubscribe_url: wfTrackUrl("u", row.id), unsubscribe_email: "" } as Record<string, string>;
    const links: string[] = [];
    let body = String(c.body_html ?? "");
    if (c.track_clicks !== false) body = body.replace(/(<a\b[^>]*?\bhref=")([^"]+)(")/gi, (m: string, a: string, href: string, z: string) => {
      const raw = href.replace(/&amp;/g, "&");
      if (!/^https?:\/\//i.test(raw) || raw.includes("{{") || raw.startsWith(WF_TRACK)) return m;
      links.push(raw); return a + wfAttr(wfTrackUrl("c", row.id, raw)) + z;
    });
    body = wfFill(body, vals, true);
    const pre = c.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${wfAttr(wfFill(c.preheader, vals, false))}</div>` : "";
    const pixel = c.track_opens !== false ? `<img src="${wfTrackUrl("o", row.id)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0">` : "";
    const notice = await pvNotice(c.tenant_id, row.id, to, row.contact_id ?? null, body).catch(() => "");
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1b1f1b">${pre}${body}${notice}${pixel}</div>`;
    const subject = wfFill(String(c.subject ?? c.name ?? ""), vals, false).replace(/\s+/g, " ").trim() || "(no subject)";
    const res = await wfSend(sender, to, subject, html);
    if (res.ok) {
      await admin.from("marketing_sends").update({ status: "sent", sent_at: new Date().toISOString(), message_id: res.messageId ?? null, error: null, links }).eq("id", row.id);
      stats.sent++;
    } else if (res.retry) {
      await admin.from("marketing_sends").update({ status: "queued", claimed_at: null }).eq("id", row.id);
      return;                                                         // the mail server asked to slow down: next round
    } else if (/isn't connected any more|No sender|can't send mail|ErrorAccessDenied|SendAsDenied/i.test(String(res.error ?? ""))) {
      // nothing will go out from this account: stop here and say so on the series
      await admin.from("marketing_sends").update({ status: "queued", claimed_at: null }).eq("id", row.id);
      await admin.from("marketing_campaigns").update({ status: "paused", updated_at: new Date().toISOString() }).eq("id", c.id);
      if (c.recurring_id) await admin.from("mk_recurring").update({ last_error: String(res.error).slice(0, 400) }).eq("id", c.recurring_id);
      return;
    } else {
      await admin.from("marketing_sends").update({ status: "failed", error: String(res.error ?? "Failed").slice(0, 500), links }).eq("id", row.id);
      stats.failed++;
    }
    if (stats.sent % 10 === 0) await admin.from("marketing_campaigns").update({ stats: await recStats(c.id) }).eq("id", c.id);
    await new Promise((ok) => setTimeout(ok, pace));
  }
  await admin.from("marketing_campaigns").update({ stats: await recStats(c.id) }).eq("id", c.id);
}

/* ---------------------------------------------------------------------
   Booking page (Base, 2026-12-08, SQL 195): the e-mail to the person who booked, once you accept or decline —
   from the page's mailbox (or your Outlook), in the page's language; accepted ones carry an "add to calendar" link.
   --------------------------------------------------------------------- */
const BK_TXT: Record<string, Record<string, string>> = {
  es: { ok_s: "Confirmado: {when}", no_s: "Sobre tu reserva del {when}", hi: "Hola {name},", ok: "Te confirmo nuestra reunión del <b>{when}</b> ({min} min).", no: "Lo siento, al final no puedo el <b>{when}</b>.", again: "Si quieres, elige otro hueco aquí: {link}", where: "Dónde", add: "Añadir a mi calendario", bye: "Un saludo," },
  en: { ok_s: "Confirmed: {when}", no_s: "About your booking on {when}", hi: "Hi {name},", ok: "Our meeting on <b>{when}</b> ({min} min) is confirmed.", no: "Sorry, I can't make it on <b>{when}</b> after all.", again: "If you like, pick another time here: {link}", where: "Where", add: "Add to my calendar", bye: "Best," },
  pt: { ok_s: "Confirmado: {when}", no_s: "Sobre a sua marcação de {when}", hi: "Olá {name},", ok: "Confirmo a nossa reunião de <b>{when}</b> ({min} min).", no: "Lamento, afinal não posso em <b>{when}</b>.", again: "Se quiser, escolha outro horário aqui: {link}", where: "Onde", add: "Adicionar ao meu calendário", bye: "Cumprimentos," },
};
async function bookingMail(b: any, uid: string): Promise<{ ok: boolean; error?: string }> {
  const { data: pg } = await admin.from("mk_booking_pages").select("*").eq("id", b.page_id).maybeSingle();
  const { data: pr } = await admin.from("profiles").select("first_name, last_name").eq("id", uid).maybeSingle();
  const lang = BK_TXT[(pg as any)?.lang] ? (pg as any).lang : "es", T = BK_TXT[lang];
  const tz = (pg as any)?.tz || "Europe/Madrid";
  const when = new Intl.DateTimeFormat(lang === "en" ? "en-GB" : lang === "pt" ? "pt-PT" : "es-ES", { timeZone: tz, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(b.start_at));
  const min = Math.round((Date.parse(b.end_at) - Date.parse(b.start_at)) / 60000);
  const fill = (s: string) => s.replace("{when}", wfEsc(when)).replace("{min}", String(min)).replace("{name}", wfEsc(String(b.name).split(" ")[0]));
  const me = [(pr as any)?.first_name, (pr as any)?.last_name].filter(Boolean).join(" ");
  const ok = b.status === "accepted";
  const link = `${Deno.env.get("APP_ORIGIN") || "https://nextcrm.atebiz.com"}/b/${(pg as any)?.slug ?? ""}`;
  const where = String((pg as any)?.location ?? "").trim();
  const z = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const gcal = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`${(pg as any)?.title || "Meeting"} · ${me}`)}&dates=${z(Date.parse(b.start_at))}/${z(Date.parse(b.end_at))}${where ? `&location=${encodeURIComponent(where)}` : ""}`;
  const pp = (x: string) => `<p style="margin:0 0 14px">${x}</p>`;
  const html = [
    pp(fill(T.hi)), pp(fill(ok ? T.ok : T.no)),
    ok && where ? pp(`${T.where}: ${/^https?:\/\//i.test(where) ? `<a href="${wfEsc(where)}">${wfEsc(where)}</a>` : wfEsc(where)}`) : "",
    ok ? `<p style="margin:4px 0 20px"><a href="${wfEsc(gcal)}" style="display:inline-block;background:#0f3d2e;color:#ffffff;text-decoration:none;font-weight:bold;padding:10px 18px;border-radius:9px">${T.add}</a></p>` : pp(T.again.replace("{link}", `<a href="${wfEsc(link)}">${wfEsc(link.replace(/^https?:\/\//, ""))}</a>`)),
    b.answer ? pp(wfEsc(b.answer).replace(/\n/g, "<br>")) : "",
    pp(`${T.bye}<br>${wfEsc(me)}`),
  ].join("");
  const r = await wfSend({ tenant_id: b.tenant_id, sender_account: (pg as any)?.sender_account ?? null, from_address: null, created_by: uid }, b.email, fill(ok ? T.ok_s : T.no_s), html);
  if (r.ok) await admin.from("mk_bookings").update({ mailed_at: new Date().toISOString() }).eq("id", b.id);
  return { ok: r.ok, error: r.error };
}

/* =====================================================================
   Maya answers replies until the demo (SQL 214, 2026-12-15)
   Every 5 min (pg_cron 'marketing-mail-replies' → action mail_due): reads what came back to the people Maya wrote to in
   the last 60 days — the campaign owner's Outlook (campaigns sent from it), the Gmail accounts campaigns send from, and
   the synced mailboxes (ticket_mail_messages) — and for each real reply (not an automatic one):
     · marks the send replied (so the follow-up never goes) and keeps the message in mk_mail_msgs;
     · Maya reads the whole thread (ai-gateway "mail_turn") and writes the answer, sent 12–40 min later on a weekday
       between 8:30 and 19:30 (Madrid), in the same thread, from the same mailbox — as many times as needed until the demo;
     · any no → it stops (one short, kind line at most) and they go to the unsubscribes: never written to again;
     · anything only a person should answer (a price, a call at a set time, "is this automated?", a complaint…) → handed
       off: Maya stops in that conversation and the owner gets a notice;
     · a booking for their address → "demo": done, the owner takes it from there.
   ===================================================================== */
const MAIL_DAY = 86_400_000;
const AUTO_RX = /^(re:\s*)?(automatic reply|auto(matic)?[- ]?reply|autoreply|respuesta autom[aá]tica|out of (the )?office|fuera de (la )?oficina|ausencia|abwesenheit|r[ée]ponse automatique|absence|risposta automatica|resposta autom[aá]tica|undeliverable|no se puede entregar|delivery status notification|mail delivery (failed|subsystem)|returned mail|no entregado)/i;
const mailText = (html: string) => String(html ?? "")
  .replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d)[^>]*>/gi, "\n").replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();
/** their own words: everything from the quoted earlier e-mail on is cut */
function mailCut(t: string): string {
  const lines = String(t ?? "").split(/\r?\n/);
  const out: string[] = [];
  for (const l of lines) {
    const s = l.trim();
    if (/^>/.test(s)) break;
    if (/^(on .{4,120} wrote:|el .{4,160} escribi[oó]:|le .{4,120} a écrit|am .{4,120} schrieb|il .{4,120} ha scritto|em .{4,120} escreveu)/i.test(s)) break;
    if (/^-{2,}\s*(original message|mensaje original|forwarded message)/i.test(s)) break;
    if (/^(from|de|von|da):\s.+@/i.test(s)) break;
    if (/^_{8,}$/.test(s)) break;
    out.push(l);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
function madridParts(at: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return { dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(String(p.weekday)), mins: Number(p.hour) * 60 + Number(p.minute) };
}
/** a person's moment: a weekday, 8:30–19:30 Madrid (else the next one, a few minutes after it opens) */
function mailHumanAt(at: number): number {
  let t = at;
  for (let i = 0; i < 7 * 96; i++) { const p = madridParts(t); if (p.dow >= 1 && p.dow <= 5 && p.mins >= 510 && p.mins < 1170) break; t += 15 * 60_000; }
  return t === at ? t : t + (5 + Math.random() * 35) * 60_000;
}
const mailHtml = (paras: string[], sig: string | null) => {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const link = (s: string) => esc(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
  const ps = paras.map((p) => `<p style="margin:0 0 12px">${link(p).replace(/\n/g, "<br>")}</p>`).join("");
  const sg = sig ? `<p style="margin:16px 0 0">${esc(sig).replace(/\n/g, "<br>")}</p>` : "";
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1d1d1d">${ps}${sg}</div>`;
};
async function mailScanAt(key: string, fallbackMs: number): Promise<number> {
  const { data } = await admin.from("mk_mail_scan").select("last_at").eq("key", key).maybeSingle();
  return Math.max(Date.now() - 7 * MAIL_DAY, (data as any)?.last_at ? Date.parse((data as any).last_at) - 10 * 60_000 : Date.now() - fallbackMs);
}
const mailScanned = (key: string) => admin.from("mk_mail_scan").upsert({ key, last_at: new Date().toISOString() }, { onConflict: "key" });
function b64urlDecode(s: string): string {
  const b = atob(String(s ?? "").replace(/-/g, "+").replace(/_/g, "/"));
  const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return new TextDecoder().decode(u);
}
function gmailBody(p: any): { text: string; html: string } {
  let text = "", html = "";
  const walk = (x: any) => {
    if (!x) return;
    if (x.mimeType === "text/plain" && x.body?.data && !text) text = b64urlDecode(x.body.data);
    else if (x.mimeType === "text/html" && x.body?.data && !html) html = b64urlDecode(x.body.data);
    (x.parts ?? []).forEach(walk);
  };
  walk(p);
  return { text, html };
}

type InMail = { source: "outlook" | "gmail" | "mailbox"; ext_id: string; internet_id: string | null; graph_id: string | null; account: string; from: string; subject: string; body: string; refs: string | null; at: string };

async function mailDue() {
  const deadline = Date.now() + 100_000;
  const stats = { read: 0, replies: 0, answered: 0, sent: 0, stopped: 0, handoffs: 0, demos: 0, errors: 0 };
  const since60 = new Date(Date.now() - 60 * MAIL_DAY).toISOString();
  // 1 · who Maya wrote to: the sends of her campaigns in the last 60 days, the latest per address
  const { data: series } = await admin.from("mk_recurring").select("id, tenant_id, name, created_by, maya, brief, from_address, status").eq("kind", "maya");
  const sById = new Map(((series ?? []) as any[]).map((s) => [s.id, s]));
  if (!sById.size) return stats;
  const camps: any[] = [];
  const ids = [...sById.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await admin.from("marketing_campaigns").select("id, tenant_id, recurring_id, sender_account, created_by, subject, body_html").in("recurring_id", ids.slice(i, i + 100)).gte("created_at", since60).limit(5000);
    camps.push(...((data ?? []) as any[]));
  }
  const cById = new Map(camps.map((c) => [c.id, c]));
  const last = new Map<string, any>();      // tenant|email → the latest send
  const cids = [...cById.keys()];
  for (let i = 0; i < cids.length; i += 80) {
    const { data } = await admin.from("marketing_sends").select("id, tenant_id, campaign_id, email, contact_id, name, merge, sent_at, replied_at").in("campaign_id", cids.slice(i, i + 80)).eq("status", "sent").limit(20000);
    for (const s of (data ?? []) as any[]) {
      const k = `${s.tenant_id}|${wfLc(s.email)}`, p = last.get(k);
      if (!p || String(s.sent_at) > String(p.sent_at)) last.set(k, s);
    }
  }
  const byEmail = new Map<string, any[]>();  // email → sends (any tenant)
  for (const s of last.values()) { const e = wfLc(s.email); byEmail.set(e, [...(byEmail.get(e) ?? []), s]); }

  // 2 · what came back
  const got: { m: InMail; send: any }[] = [];
  const take = (m: InMail, tenant?: string) => {
    for (const s of byEmail.get(wfLc(m.from)) ?? []) {
      if (tenant && s.tenant_id !== tenant) continue;
      if (!s.sent_at || m.at < s.sent_at) continue;
      got.push({ m, send: s });
    }
  };
  // a · the owners' Outlook (campaigns that went out from it)
  const owners = new Set<string>();
  for (const s of last.values()) { const c = cById.get(s.campaign_id); if (c && !c.sender_account && (c.created_by || sById.get(c.recurring_id)?.created_by)) owners.add(c.created_by || sById.get(c.recurring_id).created_by); }
  for (const u of owners) {
    if (Date.now() > deadline - 60_000) break;
    try {
      const token = await wfOutlookToken(u);
      if (!token) continue;
      const key = `outlook:${u}`, from = new Date(await mailScanAt(key, 3 * MAIL_DAY)).toISOString();
      let url: string | null = `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$filter=receivedDateTime ge ${from}&$orderby=receivedDateTime desc&$top=50&$select=id,internetMessageId,subject,from,receivedDateTime,bodyPreview,uniqueBody,body`;
      for (let page = 0; url && page < 4; page++) {
        const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' } });
        if (!r.ok) break;
        const j: any = await r.json();
        for (const x of (j.value ?? []) as any[]) {
          const addr = wfLc(x.from?.emailAddress?.address);
          if (!byEmail.has(addr)) continue;
          take({ source: "outlook", ext_id: String(x.id), internet_id: x.internetMessageId ?? null, graph_id: String(x.id), account: "", from: addr, subject: String(x.subject ?? ""), body: String(x.uniqueBody?.content || x.body?.content || x.bodyPreview || ""), refs: null, at: String(x.receivedDateTime) });
        }
        url = j["@odata.nextLink"] ?? null;
      }
      await mailScanned(key);
    } catch (e) { stats.errors++; console.error("mail outlook", u, errMsg(e)); }
  }
  // b · the Gmail accounts campaigns send from
  const accIds = [...new Set(camps.map((c) => c.sender_account).filter(Boolean))] as string[];
  if (accIds.length) {
    const { data: accs } = await admin.from("connected_accounts").select("id, provider, tenant_id, status").in("id", accIds);
    for (const a of ((accs ?? []) as any[]).filter((x) => x.provider === "google" && x.status !== "error")) {
      if (Date.now() > deadline - 60_000) break;
      try {
        const { token } = await accountAndToken(a.id);
        const key = `gmail:${a.id}`, from = await mailScanAt(key, 3 * MAIL_DAY);
        const lr = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(`in:inbox after:${Math.floor(from / 1000)}`)}&maxResults=50`, { headers: { Authorization: `Bearer ${token}` } });
        if (!lr.ok) continue;
        const lj: any = await lr.json();
        for (const it of (lj.messages ?? []) as any[]) {
          const g = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${it.id}?format=full`, { headers: { Authorization: `Bearer ${token}` } });
          if (!g.ok) continue;
          const gj: any = await g.json();
          const H = (n: string) => (gj.payload?.headers ?? []).find((h: any) => String(h.name).toLowerCase() === n)?.value ?? null;
          const addr = wfLc(String(H("from") ?? "").match(/<([^>]+)>/)?.[1] ?? H("from"));
          if (!byEmail.has(addr)) continue;
          const b = gmailBody(gj.payload);
          take({ source: "gmail", ext_id: String(gj.id), internet_id: H("message-id"), graph_id: null, account: a.id, from: addr, subject: String(H("subject") ?? ""), body: b.text || mailText(b.html), refs: H("references"), at: new Date(Number(gj.internalDate) || Date.now()).toISOString() }, a.tenant_id);
        }
        await mailScanned(key);
      } catch (e) { stats.errors++; console.error("mail gmail", a.id, errMsg(e)); }
    }
  }
  // c · the synced mailboxes
  try {
    const key = "mailbox:all", from = new Date(await mailScanAt(key, 3 * MAIL_DAY)).toISOString();
    const ems = [...byEmail.keys()];
    for (let i = 0; i < ems.length && Date.now() < deadline - 50_000; i += 150) {
      const { data } = await admin.from("ticket_mail_messages").select("id, tenant_id, internet_message_id, from_email, subject, snippet, body_html, received_at").eq("direction", "in").gte("received_at", from).in("from_email", ems.slice(i, i + 150)).limit(500);
      for (const x of (data ?? []) as any[]) take({ source: "mailbox", ext_id: String(x.id), internet_id: x.internet_message_id ?? null, graph_id: null, account: "", from: wfLc(x.from_email), subject: String(x.subject ?? ""), body: mailText(x.body_html || x.snippet || ""), refs: null, at: String(x.received_at) }, x.tenant_id);
    }
    await mailScanned(key);
  } catch (e) { stats.errors++; console.error("mail mailbox", errMsg(e)); }

  // 3 · each real reply: kept, the send marked replied, the conversation told
  for (const { m, send } of got.sort((a, b) => (a.m.at < b.m.at ? -1 : 1))) {
    stats.read++;
    if (AUTO_RX.test(m.subject.trim())) continue;                     // out of office, bounces: not a reply
    const body = mailCut(mailText(m.body)).slice(0, 6000);
    if (!body) continue;
    const c = cById.get(send.campaign_id);
    const sid = c?.recurring_id;
    if (!sid) continue;
    let { data: conv } = await admin.from("mk_mail_conv").select("*").eq("series_id", sid).eq("email", wfLc(m.from)).maybeSingle();
    if (!conv) {
      const { data: un } = await admin.from("marketing_unsubscribes").select("id").eq("tenant_id", send.tenant_id).ilike("email", wfLc(m.from)).limit(1);
      const ins = await admin.from("mk_mail_conv").insert({ tenant_id: send.tenant_id, series_id: sid, contact_id: send.contact_id, email: wfLc(m.from), name: send.name, last_send: send.id, state: (un ?? []).length ? "declined" : "talking" }).select("*").single();
      conv = ins.data;
      if (!conv) continue;
    }
    if (m.internet_id) { const { data: dup } = await admin.from("mk_mail_msgs").select("id").eq("conv_id", (conv as any).id).eq("internet_id", m.internet_id).limit(1); if ((dup ?? []).length) continue; }
    const { data: msg, error: me } = await admin.from("mk_mail_msgs").insert({ tenant_id: send.tenant_id, conv_id: (conv as any).id, dir: "in", source: m.source, ext_id: m.ext_id, internet_id: m.internet_id, graph_id: m.graph_id, account: m.account, subject: m.subject.slice(0, 300), refs: m.refs, body, at: m.at }).select("id").single();
    if (me || !msg) continue;                                          // already kept
    stats.replies++;
    if (!send.replied_at) {
      await admin.from("marketing_sends").update({ replied_at: m.at, reply_preview: body.replace(/\s+/g, " ").slice(0, 400) }).eq("id", send.id).is("replied_at", null);
      await admin.from("marketing_events").insert({ tenant_id: send.tenant_id, campaign_id: send.campaign_id, send_id: send.id, kind: "reply" });
      send.replied_at = m.at;
    }
    const st = (conv as any).state;
    const patch: any = { last_in_at: m.at, updated_at: new Date().toISOString(), reply_to: (msg as any).id };
    if (st === "talking") { patch.needs_turn = true; patch.draft = null; patch.draft_at = null; }
    else if (st === "declined" || st === "closed") {
      patch.state = "handoff"; patch.note = "Wrote again after saying no — have a look yourself.";
      const s = sById.get(sid);
      if (s?.created_by) { try { await admin.rpc("alert_push", { p_user: s.created_by, p_tenant: send.tenant_id, p_kind: "mk_reply", p_title: `${send.name || m.from} wrote again`, p_body: body.slice(0, 160), p_ref_type: "mk_mail_conv", p_ref_id: (conv as any).id, p_at: new Date().toISOString() }); } catch { /* never block */ } }
    }
    await admin.from("mk_mail_conv").update(patch).eq("id", (conv as any).id);
  }

  // 4 · a booking for their address: the demo is in — Maya is done there
  const { data: open } = await admin.from("mk_mail_conv").select("id, tenant_id, series_id, email, name, created_at").in("state", ["talking", "handoff"]).limit(500);
  for (const cv of (open ?? []) as any[]) {
    const { data: b } = await admin.from("mk_bookings").select("id, start_at").eq("tenant_id", cv.tenant_id).ilike("email", cv.email).gte("created_at", cv.created_at).limit(1);
    if (!(b ?? []).length) continue;
    stats.demos++;
    await admin.from("mk_mail_conv").update({ state: "demo", draft: null, draft_at: null, needs_turn: false, note: "Booked a demo.", updated_at: new Date().toISOString() }).eq("id", cv.id);
  }

  // 5 · Maya reads the new messages and writes her answer
  const { data: turns } = await admin.from("mk_mail_conv").select("*").eq("state", "talking").eq("needs_turn", true).order("last_in_at").limit(8);
  for (const cv of (turns ?? []) as any[]) {
    if (Date.now() > deadline - 25_000) break;
    try {
      const s = sById.get(cv.series_id);
      if (!s) continue;
      const w = await mailTurn(cv, s);
      const note = String(w?.why ?? "").slice(0, 400) || null;
      const patch: any = { needs_turn: false, intent: w?.intent ?? null, note, updated_at: new Date().toISOString(), error: null };
      const paras = (Array.isArray(w?.paragraphs) ? w.paragraphs : []).map((x: unknown) => String(x ?? "").trim()).filter(Boolean);
      if (w?.action === "reply" && paras.length) { patch.draft = paras.join("\n\n"); patch.draft_at = new Date(mailHumanAt(Date.now() + (12 + Math.random() * 28) * 60_000)).toISOString(); stats.answered++; }
      else if (w?.action === "stop") {
        patch.state = "declined"; stats.stopped++;
        if (paras.length) { patch.draft = paras.join("\n\n"); patch.draft_at = new Date(mailHumanAt(Date.now() + (10 + Math.random() * 20) * 60_000)).toISOString(); }
        const { data: un } = await admin.from("marketing_unsubscribes").select("id").eq("tenant_id", cv.tenant_id).ilike("email", cv.email).limit(1);
        if (!(un ?? []).length) await admin.from("marketing_unsubscribes").insert({ tenant_id: cv.tenant_id, email: wfLc(cv.email), reason: "Said no to Maya", source: "reply" });
      } else if (w?.action === "handoff") {
        patch.state = "handoff"; stats.handoffs++;
        if (s.created_by) { try { await admin.rpc("alert_push", { p_user: s.created_by, p_tenant: cv.tenant_id, p_kind: "mk_reply", p_title: `${cv.name || cv.email} needs you`, p_body: note ?? "A question only you can answer.", p_ref_type: "mk_mail_conv", p_ref_id: cv.id, p_at: new Date().toISOString() }); } catch { /* never block */ } }
      } else if (w?.action === "demo") { patch.state = "demo"; stats.demos++; }
      await admin.from("mk_mail_conv").update(patch).eq("id", cv.id);
    } catch (e) {
      stats.errors++;
      await admin.from("mk_mail_conv").update({ error: errMsg(e).slice(0, 300), updated_at: new Date().toISOString() }).eq("id", cv.id);
      if (/switched off|allowance|ai_off/i.test(errMsg(e))) break;
    }
  }

  // 6 · the answers whose moment has come: in the same thread, from the same mailbox
  const { data: due } = await admin.from("mk_mail_conv").select("*").in("state", ["talking", "declined"]).not("draft", "is", null).lte("draft_at", new Date().toISOString()).limit(12);
  for (const cv of (due ?? []) as any[]) {
    if (Date.now() > deadline - 8_000) break;
    try {
      const s = sById.get(cv.series_id);
      const { data: theirs } = await admin.from("mk_mail_msgs").select("*").eq("id", cv.reply_to).maybeSingle();
      const send = (await admin.from("marketing_sends").select("id, campaign_id").eq("id", cv.last_send).maybeSingle()).data as any;
      const camp = send ? cById.get(send.campaign_id) ?? (await admin.from("marketing_campaigns").select("id, tenant_id, recurring_id, sender_account, created_by, subject").eq("id", send.campaign_id).maybeSingle()).data : null;
      const sig = String(s?.maya?.signature ?? "").trim() || null;
      const html = mailHtml(String(cv.draft).split(/\n{2,}/), sig);
      const subj0 = String((theirs as any)?.subject || camp?.subject || "").trim();
      const subject = /^(re|aw|rv|sv)\s*:/i.test(subj0) ? subj0 : `Re: ${subj0}`;
      let ok = false, err: string | null = null, mid: string | null = null;
      if ((theirs as any)?.source === "outlook" && (theirs as any)?.graph_id) {
        const owner = camp?.created_by || s?.created_by;
        const token = owner ? await wfOutlookToken(owner) : null;
        if (!token) err = "Outlook isn't connected for the campaign's owner.";
        else {
          const r = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent((theirs as any).graph_id)}/reply`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ comment: html }) });
          ok = r.ok || r.status === 202; if (!ok) err = `Outlook ${r.status}: ${(await r.text().catch(() => "")).slice(0, 160)}`;
        }
      } else {
        const acct = camp?.sender_account || ((theirs as any)?.source === "gmail" ? (theirs as any).account : null) || null;
        const refs = [...String((theirs as any)?.refs ?? "").split(/\s+/).filter((x) => wfValidId(x)), ...(wfValidId((theirs as any)?.internet_id) ? [(theirs as any).internet_id] : [])];
        const r = await wfSend({ tenant_id: cv.tenant_id, sender_account: acct, from_address: s?.from_address ?? null, created_by: camp?.created_by || s?.created_by }, cv.email, subject, html,
          { sid: `${cv.id.slice(0, 8)}-${Date.now().toString(36)}`, inReplyTo: wfValidId((theirs as any)?.internet_id) ? (theirs as any).internet_id : null, references: refs.slice(-10), topic: subj0.replace(/^(re|aw|rv|sv)\s*:\s*/i, "") || null });
        ok = r.ok; err = r.ok ? null : r.error ?? "Not sent"; mid = r.messageId ?? null;
      }
      if (!ok) { await admin.from("mk_mail_conv").update({ error: String(err).slice(0, 300), draft_at: new Date(Date.now() + 30 * 60_000).toISOString(), updated_at: new Date().toISOString() }).eq("id", cv.id); stats.errors++; continue; }
      await admin.from("mk_mail_msgs").insert({ tenant_id: cv.tenant_id, conv_id: cv.id, dir: "out", source: "maya", ext_id: `maya:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`, internet_id: mid, account: camp?.sender_account ?? "", subject, body: String(cv.draft), at: new Date().toISOString() });
      await admin.from("mk_mail_conv").update({ draft: null, draft_at: null, turns: (cv.turns ?? 0) + 1, last_out_at: new Date().toISOString(), error: null, updated_at: new Date().toISOString(), ...(cv.state === "declined" ? { state: "declined" } : {}) }).eq("id", cv.id);
      stats.sent++;
    } catch (e) { stats.errors++; await admin.from("mk_mail_conv").update({ error: errMsg(e).slice(0, 300) }).eq("id", cv.id); }
  }
  return stats;
}

/** Maya's turn in one conversation: ai-gateway "mail_turn" with the thread and what she knows */
async function mailTurn(cv: any, s: any): Promise<any> {
  const [{ data: k }, { data: tn }, { data: ab }, { data: msgs }, { data: ours }, { data: ct }] = await Promise.all([
    admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle(),
    admin.from("tenants").select("name").eq("id", cv.tenant_id).maybeSingle(),
    admin.from("company_about").select("website, about, customers").eq("tenant_id", cv.tenant_id).maybeSingle(),
    admin.from("mk_mail_msgs").select("dir, body, subject, at").eq("conv_id", cv.id).order("at").limit(40),
    admin.from("marketing_sends").select("sent_at, merge, campaign_id, marketing_campaigns!inner(subject, body_html, recurring_id)").eq("tenant_id", cv.tenant_id).ilike("email", cv.email).eq("status", "sent").eq("marketing_campaigns.recurring_id", cv.series_id).order("sent_at").limit(3),
    cv.contact_id ? admin.from("contacts").select("first_name, last_name, position, country").eq("id", cv.contact_id).maybeSingle() : Promise.resolve({ data: null } as any),
  ]);
  if (!(k as any)?.key) throw new Error("The server key for scheduled jobs (cs_cron_key) is missing.");
  const merge = (t: string, mg: any) => String(t ?? "").replace(/\{\{\s*(\w+)\s*\}\}/g, (_x, f) => String(mg?.[f] ?? ""));
  const sent = ((ours ?? []) as any[]).map((o) => ({ at: o.sent_at, subject: merge(o.marketing_campaigns?.subject, o.merge), text: mailText(merge(o.marketing_campaigns?.body_html, o.merge)).slice(0, 2500) }));
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/ai-gateway`, {
    method: "POST", signal: AbortSignal.timeout(60_000),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`, apikey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, "x-cs-cron": (k as any).key },
    body: JSON.stringify({
      action: "mail_turn", tenant: cv.tenant_id, user: s.created_by, ref: s.id,
      seller: { company: (tn as any)?.name ?? "", website: (ab as any)?.website ?? null, about: (ab as any)?.about ?? null, customers: (ab as any)?.customers ?? null, signature: s.maya?.signature ?? null },
      campaign: { name: s.name, brief: s.brief ?? null, notes: s.maya?.notes ?? null, goals: s.maya?.goals ?? [], demo_link: s.maya?.links?.demo ?? null },
      lead: { name: cv.name ?? [(ct as any)?.first_name, (ct as any)?.last_name].filter(Boolean).join(" "), email: cv.email, job: (ct as any)?.position ?? null, country: (ct as any)?.country ?? null },
      sent, thread: ((msgs ?? []) as any[]).map((m) => ({ me: m.dir === "out", text: m.body, at: m.at })), turns: cv.turns ?? 0,
    }),
  });
  const b = await r.json().catch(() => ({}));
  if (b?.error) throw new Error(b.error === "ai_off" ? "The AI is switched off or this month's allowance is used up." : String(b.error));
  return b;
}

async function recDue() {
  const deadline = Date.now() + 110_000;
  const stats = { created: 0, started: 0, sent: 0, failed: 0, skipped: 0, finished: 0 };
  const lim = { budget: 70, deadline };
  await recPlainDue(stats).catch(() => {});
  const { data: due } = await admin.from("marketing_campaigns").select("*").eq("server_send", true).eq("status", "scheduled").lte("scheduled_at", new Date().toISOString()).order("scheduled_at").limit(10);
  for (const c of (due ?? []) as any[]) { if (Date.now() > deadline) break; await recStart(c, stats).catch((e) => console.error("rec start", c.id, errMsg(e))); }
  const { data: live } = await admin.from("marketing_campaigns").select("*").eq("server_send", true).eq("status", "sending").order("started_at").limit(10);
  for (const c of (live ?? []) as any[]) { if (Date.now() > deadline || lim.budget <= 0) break; await recSend(c, lim, stats).catch((e) => console.error("rec send", c.id, errMsg(e))); }
  return stats;
}


Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const { action, ...p } = body ?? {};

    if (action === "social_due") {
      const key = req.headers.get("x-cs-cron") ?? "";
      const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
      if (!key || !(k as any)?.key || key !== (k as any).key) return json({ error: "Not allowed" }, 401);
      const { data: due } = await admin.from("marketing_posts").select("*")
        .eq("status", "scheduled").lte("scheduled_at", new Date().toISOString()).not("auto_accounts", "is", null).limit(25);
      const out: any[] = [];
      for (const post of (due ?? []) as any[]) {
        // LinkedIn, and (SQL 208) Facebook pages and Instagram accounts named in auto_accounts
        for (const n of ["linkedin", "facebook", "instagram"] as const) {
          const r0 = post.results?.[n];
          if (!post.auto_accounts?.[n] || r0?.auto_at || r0?.auto_error || !(post.networks ?? []).includes(n)) continue;
          const r = n === "linkedin" ? await publishLinkedIn(post, String(post.auto_accounts.linkedin)) : await publishMeta(post, n, String(post.auto_accounts[n]));
          out.push({ id: post.id, network: n, ...r });
          const { data: fresh } = await admin.from("marketing_posts").select("*").eq("id", post.id).maybeSingle();
          if (fresh) Object.assign(post, fresh);
        }
      }
      // and the 48 h measure of what went out + the followers' countries (Maya's best time, SQL 210/211) — never stopping the publishing
      let stats = 0, audience = 0;
      try { stats = await postStats(); } catch { /* next run */ }
      try { audience = await audienceRefresh(); } catch { /* tomorrow */ }
      return json({ done: out.length, out, stats, audience });
    }

    if (action === "wf_due") {
      pvCache.clear();
      const key = req.headers.get("x-cs-cron") ?? "";
      const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
      if (!key || !(k as any)?.key || key !== (k as any).key) return json({ error: "Not allowed" }, 401);
      return json(await wfDue());
    }

    // Maya answers replies until the demo (SQL 214): every 5 min from pg_cron 'marketing-mail-replies'
    if (action === "mail_due") {
      const key = req.headers.get("x-cs-cron") ?? "";
      const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
      if (!key || !(k as any)?.key || key !== (k as any).key) return json({ error: "Not allowed" }, 401);
      return json(await mailDue());
    }

    if (action === "rec_due") {
      pvCache.clear();
      const key = req.headers.get("x-cs-cron") ?? "";
      const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
      if (!key || !(k as any)?.key || key !== (k as any).key) return json({ error: "Not allowed" }, 401);
      return json(await recDue());
    }

    // test path for the cron key: look a company page up with one account
    if (action === "li_resolve_test") {
      const key = req.headers.get("x-cs-cron") ?? "";
      const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
      if (!key || key !== (k as any)?.key) return json({ error: "Not allowed" }, 401);
      try {
        const { token } = await accountAndToken(String(p.accountId));
        const out: any = { org: null, me: await liMe(String(p.accountId)), meta: p.url ? await linkMeta(String(p.url)).catch((e) => ({ error: errMsg(e) })) : null };
        try { out.org = await liOrg(token, String(p.ref ?? "konsolidator")); } catch (e) { out.org = { error: errMsg(e) }; }
        try { out.num = await liOrg(token, "2351906"); } catch (e) { out.num = { error: errMsg(e) }; }
        if (p.img && out.me?.urn) { for (const v of LI_VERSIONS) { out.thumb = await liImage(token, out.me.urn, v, String(p.img)); if (out.thumb) break; } }
        out.commentary = liCommentary(String(p.text ?? "Hola @Konsolidator #finanzas (test) *x*"), out.org?.urn ? [{ name: "Konsolidator", urn: out.org.urn }] : []);
        return json(out);
      } catch (e) { return json({ error: errMsg(e) }); }
    }

    if (action === "smtp_probe") {
      const host = String(p.host ?? "").toLowerCase();
      if (!/^smtp\.ionos\.[a-z.]+$/.test(host)) return json({ error: "Only IONOS hosts." }, 400);
      try { return json({ ok: true, greeting: await smtpSession({ host, port: Number(p.port) || 465, user: "", pass: "" }) }); }
      catch (e) { return json({ ok: false, error: String((e as Error).message ?? e) }); }
    }

    const me = await caller(req);
    if (!me) return json({ error: "Not authenticated" }, 401);

    // Booking page (Base, SQL 195): the answer to a booking request, by e-mail from your mailbox (after mk_booking_decide)
    if (action === "booking_mail") {
      const { data: b } = await admin.from("mk_bookings").select("*").eq("id", String(p.id ?? "")).maybeSingle();
      if (!b || (b as any).user_id !== me.id) return json({ error: "That booking isn't yours." }, 403);
      if ((b as any).status === "pending") return json({ error: "Answer it first." }, 400);
      if ((b as any).mailed_at) return json({ ok: true, already: true });
      return json(await bookingMail(b as any, me.id));
    }

    if (action === "link_meta") {
      try { return json({ meta: await linkMeta(String(p.url ?? "")) }); }
      catch (e) { return json({ error: errMsg(e) }); }
    }

    if (action === "li_people") {
      const { data: rows } = await admin.from("connected_accounts").select("id, user_id, status").eq("tenant_id", me.tenant).eq("provider", "linkedin");
      const seen = new Set<string>(); const people: any[] = [];
      for (const a of (rows ?? []) as any[]) {
        const m = await liMe(a.id);
        if (m && !seen.has(m.urn)) { seen.add(m.urn); people.push({ ...m, me: a.user_id === me.id }); }
      }
      return json({ people });
    }

    if (action === "li_resolve") {
      const { data: mine } = await admin.from("connected_accounts").select("id").eq("user_id", me.id).eq("provider", "linkedin").order("connected_at").limit(1);
      let accId = (mine as any)?.[0]?.id as string | undefined;
      if (!accId) {
        const { data: any1 } = await admin.from("connected_accounts").select("id").eq("tenant_id", me.tenant).eq("provider", "linkedin").eq("status", "active").limit(1);
        accId = (any1 as any)?.[0]?.id;
      }
      if (!accId) return json({ error: "Connect LinkedIn in Settings › Integrations to tag companies." });
      try { const { token } = await accountAndToken(accId); return json({ org: await liOrg(token, String(p.ref ?? "")) }); }
      catch (e) { return json({ error: errMsg(e) }); }
    }

    if (action === "smtp_connect") {
      const email = cleanAddr(p.email).toLowerCase();
      const pass = String(p.password ?? "");
      if (!okAddr(email)) return json({ error: "Write the whole e-mail address." }, 400);
      if (!pass) return json({ error: "Write the mailbox's password." }, 400);
      const port = [465, 587].includes(Number(p.port)) ? Number(p.port) : 465;
      const want = String(p.host ?? "").trim().toLowerCase();
      if (want && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(want)) return json({ error: "That server name doesn't look right." }, 400);
      const hosts = want ? [want] : IONOS_HOSTS;
      let host = "", last = "";
      for (const h of hosts) {
        try { await smtpSession({ host: h, port, user: email, pass }); host = h; break; }
        catch (e) { last = smtpFriendly(e, h); if (want) break; }
      }
      if (!host) return json({ error: want ? last : `None of IONOS' servers accepted it: ${last}` }, 400);
      const label = String(p.label ?? "").trim() || (/ionos/.test(host) ? "IONOS" : host);
      const row = {
        tenant_id: me.tenant, user_id: me.id, provider: "smtp", email, display_name: String(p.name ?? "").trim() || null, services: ["mail"],
        settings: { host, port, label }, scopes: null, status: "active", last_error: null, updated_at: new Date().toISOString(),
      };
      const up = await admin.from("connected_accounts").upsert(row, { onConflict: "user_id,provider,email" }).select("id, provider, email, display_name, services, status, last_error, connected_at, updated_at, settings").single();
      if (up.error) return json({ error: up.error.message }, 400);
      await admin.from("connected_account_tokens").upsert({
        account_id: (up.data as any).id, access_token: pass, refresh_token: null,
        expires_at: new Date(Date.now() + 10 * 365 * 86400_000).toISOString(), updated_at: new Date().toISOString(),
      });
      return json({ account: up.data });
    }

    if (action === "smtp_check") {
      const { data: acc } = await admin.from("connected_accounts").select("id, user_id, provider, email, settings").eq("id", p.id).maybeSingle();
      if (!acc || (acc as any).user_id !== me.id || (acc as any).provider !== "smtp") return json({ error: "Account not found." }, 404);
      const { data: t } = await admin.from("connected_account_tokens").select("access_token").eq("account_id", p.id).maybeSingle();
      const st = (acc as any).settings ?? {};
      try {
        await smtpSession({ host: st.host, port: st.port ?? 465, user: (acc as any).email, pass: (t as any)?.access_token ?? "" });
        await mark(p.id, "active", null);
        return json({ status: "active" });
      } catch (e) {
        const m = smtpFriendly(e, st.host);
        await mark(p.id, "error", m);
        return json({ status: "error", error: m });
      }
    }

    if (action === "mail_send") {
      const to = (Array.isArray(p.to) ? p.to : []).map(cleanAddr).filter(okAddr);
      if (!to.length) return json({ error: "No valid address to send to." }, 400);
      const { data: acc } = await admin.from("connected_accounts").select("id, user_id, provider, services, email").eq("id", p.accountId).maybeSingle();
      if (!acc || (acc as any).user_id !== me.id) return json({ error: "You can only send from your own connected accounts — the person who connected it has to send this campaign." }, 403);
      if (!["google", "microsoft", "smtp"].includes((acc as any).provider)) return json({ error: "Only Gmail, Outlook and SMTP (IONOS) accounts send e-mail." }, 400);
      const alias = cleanAddr(p.from);
      const replyTo = cleanAddr(p.replyTo) || null;
      if ((acc as any).provider === "smtp") {
        const { data: full } = await admin.from("connected_accounts").select("settings, display_name").eq("id", (acc as any).id).maybeSingle();
        const { data: t } = await admin.from("connected_account_tokens").select("access_token").eq("account_id", (acc as any).id).maybeSingle();
        const st = (full as any)?.settings ?? {};
        const box = String((acc as any).email);
        const from = alias && okAddr(alias) ? alias : box;
        try {
          const data = mimeMail({ from, fromName: (full as any)?.display_name ?? null, to, subject: String(p.subject ?? "").slice(0, 900), html: String(p.html ?? ""), replyTo: replyTo && okAddr(replyTo) ? replyTo : null, domain: box.split("@")[1] || "mail" });
          const answer = await smtpSession({ host: st.host, port: st.port ?? 465, user: box, pass: (t as any)?.access_token ?? "" }, { from: box, to, data });
          return json({ ok: true, messageId: answer.match(/[\w.-]{8,}/)?.[0] ?? null });
        } catch (e) {
          const m = smtpFriendly(e, st.host);
          if (m.startsWith("throttled:")) return json({ ok: false, error: "throttled", retryAfter: 120 });
          if (/password wasn't accepted/.test(m)) await mark((acc as any).id, "error", m);
          return json({ ok: false, error: m });
        }
      }
      const { token } = await accountAndToken((acc as any).id);
      const m = { to, subject: String(p.subject ?? "").slice(0, 900), html: String(p.html ?? ""), replyTo: replyTo && okAddr(replyTo) ? replyTo : null };
      const r = (acc as any).provider === "google"
        ? await sendGmail(token, { ...m, from: alias && okAddr(alias) ? alias : (acc as any).email })
        : await sendGraph(token, { ...m, from: alias && okAddr(alias) && alias.toLowerCase() !== String((acc as any).email).toLowerCase() ? alias : null });
      return json(r, r.ok ? 200 : 200);
    }

    // a test: the e-mails of the workflow in the editor to one address, seconds apart
    if (action === "wf_test") return json(await wfTest(me, p));

    // a Maya conversation by hand (SQL 214): take it back to Maya, stop it, or write the next answer yourself
    if (action === "mail_conv") {
      const { data: cv } = await admin.from("mk_mail_conv").select("*").eq("id", String(p.id ?? "")).eq("tenant_id", me.tenant).maybeSingle();
      if (!cv) return json({ error: "Not found" }, 404);
      const now = new Date().toISOString();
      if (p.do === "resume") await admin.from("mk_mail_conv").update({ state: "talking", needs_turn: true, note: null, updated_at: now }).eq("id", (cv as any).id);
      else if (p.do === "stop") await admin.from("mk_mail_conv").update({ state: "closed", draft: null, draft_at: null, needs_turn: false, updated_at: now }).eq("id", (cv as any).id);
      else if (p.do === "say") {
        const text = String(p.text ?? "").trim().slice(0, 6000);
        if (!text) return json({ error: "Write the answer first." }, 400);
        await admin.from("mk_mail_conv").update({ state: "talking", draft: text, draft_at: now, needs_turn: false, updated_at: now }).eq("id", (cv as any).id);
      } else return json({ error: "Unknown" }, 400);
      return json({ ok: true });
    }

    // a workflow now (switched on, or "Run now"): new runs and the steps that are due
    if (action === "wf_run") {
      const { data: wf } = await admin.from("mk_workflows").select("id, tenant_id, status").eq("id", p.id).maybeSingle();
      if (!wf || (wf as any).tenant_id !== me.tenant) return json({ error: "Workflow not found." }, 404);
      if ((wf as any).status !== "active") return json({ error: "Switch the workflow on first." }, 400);
      return json(await wfDue({ id: (wf as any).id }));
    }

    if (action === "social_publish") {
      const { data: post } = await admin.from("marketing_posts").select("*").eq("id", p.postId).maybeSingle();
      if (!post || (post as any).tenant_id !== me.tenant) return json({ error: "Post not found." }, 404);
      // a Facebook page / Instagram account (SQL 208): the one the post names, of this company
      if (p.network === "facebook" || p.network === "instagram") {
        const asset = String((post as any).auto_accounts?.[p.network] ?? p.asset ?? "");
        if (!asset) return json({ error: p.network === "facebook" ? "Pick the Facebook page first." : "Pick the Instagram account first." }, 400);
        return json(await publishMeta(post, p.network, asset), 200);
      }
      let accId = String((post as any).auto_accounts?.linkedin ?? "");
      if (accId) {
        const { data: a } = await admin.from("connected_accounts").select("user_id").eq("id", accId).maybeSingle();
        if ((a as any)?.user_id !== me.id) accId = "";
      }
      if (!accId) {
        const { data: mine } = await admin.from("connected_accounts").select("id").eq("user_id", me.id).eq("provider", "linkedin").order("connected_at").limit(1);
        accId = (mine as any)?.[0]?.id ?? "";
      }
      if (!accId) return json({ error: "Connect your LinkedIn in Settings › Integrations first." }, 400);
      const r = await publishLinkedIn(post, accId);
      return json(r, 200);
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: errMsg(e) }, 500);
  }
});
