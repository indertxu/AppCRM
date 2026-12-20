// =====================================================================
// Supabase Edge Function: billing-flows   (BASE · Billing › Workflows, SQL 156)
// Source: supabase/functions/billing-flows/index.ts (adopted by Enterprise 2026-11-23 from the Base chat's
// src/base/requests/billing-flows.index.ts.txt v1 — same actions, same behaviour for Base companies).
//
// Enterprise companies (tenants.plan = 'enterprise') bill per project and month: their invoices carry
// project_id. Those are taken too, once Billing has stamped them with who they go to (bill_to), a number,
// the VAT rate and their lines (invoice_lines) — Billing does that when an invoice is marked as sent.
// Older Enterprise invoices without that stamp are left alone. "billing_day" never fits them (no auto
// invoices in Enterprise): Enterprise workflows use issued / before_due / overdue.
//
// What happens to an invoice once it exists: the workflows (base_billing_flows)
// e-mail it to the client's billing address with the invoice as a PDF, from the
// mailbox and issuing company each workflow names.
//
// Actions (POST):
//   due   {}                     header x-cs-cron (pg_cron "base-billing-flows", hourly :17): every company
//   run   { id }                 caller's JWT — one active workflow now ("Run now" / just switched on)
//   pdf   { invoiceId?, blueprintId?, design?, entityId?, entity?, flowId? }   caller's JWT
//                                → { pdf: base64, name } — the PDF as the client gets it (a sample invoice
//                                  when no invoiceId), for the blueprint preview and "Download PDF"
//   test  { flowId, invoiceId? } caller's JWT — the workflow's e-mail + PDF, sent to the caller only
//   send  { ids, sender_account }  caller's JWT — "Send invoices" in To invoice (BASE 2026-12-01)
//   agent_run { email? }         caller's JWT — the billing agent checks every draft now (agent.ts) and stores the
//                                report; email: true also e-mails it (BASE 2026-12-01, SQL 177)
//   agent_due {}                 header x-cs-cron (pg_cron "base-billing-agent", every 10 min): the agents whose
//                                next_run_at has come run and e-mail their report; since SQL 178 also billing day
//                                (the ready drafts go out by themselves / once approved) and the summary e-mails
//   agent_link { token, go? }     no sign-in: a button from an agent e-mail (the app's /a/<token> page). Without go,
//                                what it would do; with go, it does it: approve billing day (the ready ones / all),
//                                send now (the ready ones / all), mark an overdue invoice paid. HMAC-signed, 21 days.
//   agent_remind { ids }         caller's JWT — the agent's Collections: a payment reminder for each overdue invoice now
//                                (its overdue workflow's mailbox / template, else the agent's), logged as step
//                                "overdue:agent:<day>" — one a day per invoice (BASE 2026-12-20)
//   agent_preview { kind, every? }  caller's JWT — the e-mail a report would send now (review | billing | digest),
//                                with the company's real figures, for the agent's settings (BASE 2026-12-02)
//
// Triggers: billing_day (the invoices the cutoff made — drafts are sent and marked sent when the
// workflow says so), issued (any invoice once marked sent), before_due N days, overdue N days.
// One e-mail per invoice and step (base_billing_flow_sends): the first workflow (by position) whose
// trigger and clients fit takes it. Mail goes out through connected_accounts (Gmail, Outlook, SMTP)
// with the secrets the other functions already use: GOOGLE_CLIENT_ID / _SECRET, MS_CLIENT_ID / _SECRET.
// =====================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, rectangle, clip, endPath } from "https://esm.sh/pdf-lib@1.17.1";
import fontkit from "https://esm.sh/@pdf-lib/fontkit@1.1.1";
import { GALLERY } from "./gallery.ts";
import { FONTS } from "./fonts.ts";
import { advance, billingHtml, checkAll, digestHtml, nextRun, reportHtml, rulesOf, windowOf, type AClient, type AContract, type AData, type AInv, type ALine, type Acts, type AProdLine, type AWork, type BillingOut, type DigestData, type Every } from "./agent.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cs-cron",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const errMsg = (e: unknown) => String((e as Error)?.message ?? e);

async function caller(req: Request): Promise<{ id: string; tenant: string; email: string } | null> {
  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: prof } = await admin.from("profiles").select("tenant_id").eq("id", data.user.id).maybeSingle();
  if (!(prof as any)?.tenant_id) return null;
  return { id: data.user.id, tenant: (prof as any).tenant_id, email: data.user.email ?? "" };
}

/* ---------- tokens of a connected account (as marketing-hub) ---------- */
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
  if (!acc) throw new Error("That mailbox isn't connected any more (Settings › Integrations).");
  const { data: t } = await admin.from("connected_account_tokens").select("*").eq("account_id", accountId).maybeSingle();
  if (!t) throw new Error("No sign-in stored for that mailbox — connect it again in Settings › Integrations.");
  const a = acc as Acc, tk = t as any;
  const exp = tk.expires_at ? new Date(tk.expires_at).getTime() : 0;
  if (tk.access_token && exp - Date.now() > 120_000) return { acc: a, token: tk.access_token };
  if (!TOKEN_URL[a.provider]) throw new Error("This mailbox can't renew its access here.");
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

/* ---------- mail with a PDF attached ---------- */
type Att = { name: string; type: string; bytes: Uint8Array };
type Mail = { to: string[]; cc: string[]; subject: string; html: string; from: string | null; replyTo?: string | null; attachments: Att[] };
const b64bytes = (b: Uint8Array) => { let x = ""; for (let i = 0; i < b.length; i += 0x8000) x += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(x); };
const b64 = (s: string) => b64bytes(new TextEncoder().encode(s));
const b64url = (s: string) => b64(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const encWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const cleanAddr = (s: unknown) => String(s ?? "").trim().replace(/[\r\n<>"]/g, "");
const okAddr = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const wrap76 = (s: string) => (s.match(/.{1,76}/g) ?? []).join("\r\n");

function mime(m: Mail & { fromName?: string | null; fromAddr: string; domain: string }) {
  const bound = `nx_${crypto.randomUUID().replace(/-/g, "")}`;
  const head = [
    `From: ${m.fromName ? `${encWord(m.fromName)} <${m.fromAddr}>` : m.fromAddr}`, `To: ${m.to.join(", ")}`,
    ...(m.cc.length ? [`Cc: ${m.cc.join(", ")}`] : []), `Subject: ${encWord(m.subject)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`, `Message-ID: <${crypto.randomUUID()}@${m.domain}>`,
    ...(m.replyTo ? [`Reply-To: ${m.replyTo}`] : []), "MIME-Version: 1.0",
  ];
  if (!m.attachments.length) return [...head, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap76(b64(m.html))].join("\r\n");
  const parts = [
    `--${bound}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap76(b64(m.html)),
    ...m.attachments.flatMap((a) => [
      `--${bound}`, `Content-Type: ${a.type}; name="${encWord(a.name)}"`, "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${encWord(a.name)}"`, "", wrap76(b64bytes(a.bytes)),
    ]),
    `--${bound}--`,
  ];
  return [...head, `Content-Type: multipart/mixed; boundary="${bound}"`, "", ...parts].join("\r\n");
}

async function sendGmail(token: string, raw: string) {
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: b64url(raw) }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = j?.error?.message || `Gmail error ${r.status}`;
    if (/insufficient|scope/i.test(msg)) return { ok: false, error: "This Gmail account can't send yet: connect it again in Settings › Integrations (allow sending)." };
    return { ok: false, error: msg };
  }
  return { ok: true, error: null };
}
async function sendGraph(token: string, m: Mail) {
  const msg: any = {
    subject: m.subject, body: { contentType: "HTML", content: m.html },
    toRecipients: m.to.map((a) => ({ emailAddress: { address: a } })),
    ccRecipients: m.cc.map((a) => ({ emailAddress: { address: a } })),
    attachments: m.attachments.map((a) => ({ "@odata.type": "#microsoft.graph.fileAttachment", name: a.name, contentType: a.type, contentBytes: b64bytes(a.bytes) })),
  };
  if (m.from) msg.from = { emailAddress: { address: m.from } };
  if (m.replyTo) msg.replyTo = [{ emailAddress: { address: m.replyTo } }];
  const r = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ message: msg, saveToSentItems: true }),
  });
  if (!r.ok) {
    const j: any = await r.json().catch(() => ({}));
    const code = j?.error?.code ?? "", msg2 = j?.error?.message || `Microsoft error ${r.status}`;
    if (/ErrorSendAsDenied|SendAs/i.test(code + msg2)) return { ok: false, error: `This mailbox may not send as ${m.from}: in Microsoft 365, give the user “Send as” on it.` };
    if (/Authorization_RequestDenied|AccessDenied|scope/i.test(code + msg2)) return { ok: false, error: "This Outlook account can't send yet: connect it again in Settings › Integrations." };
    return { ok: false, error: msg2 };
  }
  return { ok: true, error: null };
}

/* ---------- SMTP (IONOS Mail and the like) ---------- */
const IONOS_HOSTS = ["smtp.ionos.es", "smtp.ionos.com", "smtp.ionos.de"];
class SmtpError extends Error { constructor(public code: number, msg: string) { super(msg); } }
type SmtpCfg = { host: string; port: number; user: string; pass: string };
async function smtpSession(cfg: SmtpCfg, job: { from: string; to: string[]; data: string }): Promise<string> {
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
    await cmd("EHLO next-crm", [250]);
    if (cfg.port !== 465) { await cmd("STARTTLS", [220]); conn = await Deno.startTls(conn, { hostname: cfg.host }); await cmd("EHLO next-crm", [250]); }
    await cmd(`AUTH PLAIN ${b64(`\u0000${cfg.user}\u0000${cfg.pass}`)}`, [235]);
    await cmd(`MAIL FROM:<${job.from}>`, [250]);
    for (const r of job.to) await cmd(`RCPT TO:<${r}>`, [250, 251]);
    await cmd("DATA", [354]);
    const r = await cmd(job.data.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..") + "\r\n.", [250]);
    await write("QUIT\r\n").catch(() => {});
    return r.text;
  };
  try {
    return await Promise.race([run(), new Promise<string>((_, rej) => setTimeout(() => rej(new SmtpError(0, "The mail server didn't answer in time.")), 40_000))]);
  } finally { try { conn.close(); } catch { /* closed */ } }
}

/** One e-mail from a connected mailbox (Gmail / Outlook / SMTP). `from` = another address of that mailbox. */
async function sendVia(accountId: string, m: Mail): Promise<{ ok: boolean; error: string | null; box?: string }> {
  try {
    const { data: acc } = await admin.from("connected_accounts").select("id, provider, email, display_name, settings").eq("id", accountId).maybeSingle();
    if (!acc) return { ok: false, error: "The workflow's mailbox isn't connected any more (Settings › Integrations)." };
    const a = acc as any;
    const alias = m.from && okAddr(m.from) ? m.from : null;
    if (a.provider === "smtp") {
      const { data: t } = await admin.from("connected_account_tokens").select("access_token").eq("account_id", a.id).maybeSingle();
      const st = a.settings ?? {};
      const from = alias ?? a.email;
      const data = mime({ ...m, fromAddr: from, fromName: a.display_name ?? null, domain: String(from).split("@")[1] || "next.local" });
      const hosts = st.host ? [st.host] : IONOS_HOSTS;
      let last: unknown = null;
      for (const host of hosts) {
        try { await smtpSession({ host, port: st.port ?? 465, user: a.email, pass: (t as any)?.access_token ?? "" }, { from: a.email, to: [...m.to, ...m.cc], data }); return { ok: true, error: null, box: a.email }; }
        catch (e) { last = e; if ((e as SmtpError).code) break; }
      }
      const code = (last as SmtpError)?.code ?? 0;
      return { ok: false, error: code === 535 || code === 534 ? "The mailbox's password wasn't accepted — check it in Settings › Integrations." : errMsg(last) };
    }
    if (a.provider !== "google" && a.provider !== "microsoft") return { ok: false, error: "Only Gmail, Outlook and SMTP mailboxes send e-mail." };
    const { token } = await accountAndToken(a.id);
    if (a.provider === "google") {
      const r = await sendGmail(token, mime({ ...m, fromAddr: alias ?? a.email, domain: String(a.email).split("@")[1] || "gmail.com" }));
      return { ...r, box: a.email };
    }
    const r = await sendGraph(token, { ...m, from: alias && alias.toLowerCase() !== String(a.email).toLowerCase() ? alias : null });
    return { ...r, box: a.email };
  } catch (e) { return { ok: false, error: errMsg(e) }; }
}

/* ---------- the invoice as a PDF (one renderer: what the preview shows is what the client gets) ---------- */
interface PdfDesign {
  layout?: "classic" | "band" | "minimal";
  accent?: string;
  lang?: "en" | "es";
  title?: string;
  font?: "sans" | "serif" | "geometric";
  show_logo?: boolean;
  show_due?: boolean;
  show_contact?: boolean;
  notes?: string;
  pay_text?: string;
  footer?: string;
  /** BASE 2026-11-30 · pictures: a banner across the top ("g:<key>" from the library, a data: URL or https), how tall (pt), whether it's dark (white text on it)
   *  or light, and a logo of the blueprint's own (else the issuing company's). */
  header_image?: string;
  header_h?: number;
  header_tone?: "dark" | "light";
  logo_image?: string;
  /** BASE 2026-11-30 · the finer look (so a blueprint can follow an invoice of theirs): a deep second colour (band, solid table
   *  head, total pill), a highlight colour (number on the band, the total's card / pill, the foot strip), the band's fill, the
   *  key figures (none / a strip / cards), the table head (line / tint / solid), the total (text / pill), a circle on the band. */
  dark?: string;
  accent2?: string;
  band_fill?: "accent" | "dark";
  summary?: "auto" | "none" | "strip" | "cards";
  table_head?: "auto" | "line" | "tint" | "solid";
  total_style?: "text" | "pill";
  decor?: "none" | "circle";
  /** "box" (default): how to pay in a box beside the totals; "text": a line under the notes. */
  pay_style?: "box" | "text";
}
interface PdfEntity {
  name?: string; legal_name?: string; tax_id?: string; street?: string; postal_code?: string; city?: string; province?: string;
  country?: string; email?: string; phone?: string; website?: string; iban?: string; logo_url?: string;
}
interface PdfLine { description: string; quantity: number; unit?: string; unit_price: number }
interface PdfInvoice {
  number: string; issue_date: string; due_date?: string | null; tax_rate: number; notes?: string | null;
  bill_to: { name?: string; legal_name?: string; vat?: string; address?: string; email?: string; contact?: string };
  lines: PdfLine[];
}
const PDF_TXT = {
  en: { invoice: "Invoice", billTo: "Bill to", from: "From", issued: "Issued", due: "Due", number: "Number", desc: "Description", qty: "Quantity", price: "Price", amount: "Amount", net: "Subtotal", tax: "Tax", total: "Total", vat: "VAT", page: "Page", of: "of", payTo: "Pay to", howToPay: "How to pay", ref: "Reference", hours: "Hours", units: "Units", amountDue: "Amount due" },
  es: { invoice: "Factura", billTo: "Facturar a", from: "Emisor", issued: "Fecha", due: "Vencimiento", number: "Número", desc: "Concepto", qty: "Cantidad", price: "Precio", amount: "Importe", net: "Base imponible", tax: "IVA", total: "Total", vat: "NIF", page: "Página", of: "de", payTo: "Pagar a", howToPay: "Cómo pagar", ref: "Referencia", hours: "Horas", units: "Unidades", amountDue: "Total a pagar" },
};
const UNIT_TXT: Record<string, { en: [string, string]; es: [string, string] }> = {
  h: { en: ["h", "h"], es: ["h", "h"] }, day: { en: ["day", "days"], es: ["día", "días"] }, unit: { en: ["unit", "units"], es: ["ud.", "uds."] },
  month: { en: ["month", "months"], es: ["mes", "meses"] }, year: { en: ["year", "years"], es: ["año", "años"] },
};
const MON_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MON_ES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const pdfDate = (s: string | null | undefined, lang: "en" | "es") => {
  if (!s) return "—";
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return lang === "es" ? `${d} ${MON_ES[m - 1]} ${y}` : `${d} ${MON_EN[m - 1]} ${y}`;
};
/** "2026-11" → "noviembre de 2026" / "November 2026" (anything else as it is). */
const MON_LONG = { es: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"], en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] };
const periodTxt = (p: string | null | undefined, lang: "en" | "es") => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(p ?? "").trim());
  if (!m) return String(p ?? "");
  const mo = MON_LONG[lang][Number(m[2]) - 1] ?? m[2];
  return lang === "es" ? `${mo} de ${m[1]}` : `${mo} ${m[1]}`;
};
const pdfMoney = (n: number, lang: "en" | "es") => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const neg = v < 0, a = Math.abs(v);
  const [i, f] = a.toFixed(2).split(".");
  const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, lang === "es" ? "." : ",");
  return lang === "es" ? `${neg ? "-" : ""}${g},${f} €` : `${neg ? "-" : ""}€${g}.${f}`;
};
const pdfQty = (n: number, lang: "en" | "es") => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const s = Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, "");
  return lang === "es" ? s.replace(".", ",") : s;
};
/* ---------- what an invoice is for (BASE 2026-11-30) ----------
   Variables for the invoice texts and the e-mail, from what was logged in the calendar on that invoice
   (calendar_entries.invoice_id): hours by service and the days worked; products shipped and delivered (shipments).
   Invoices with nothing logged on them (Enterprise project invoices, manual ones) get them empty. */
const dayList = (days: string[], lang: "en" | "es") => {
  const ds = [...new Set(days.filter(Boolean).map((d) => d.slice(0, 10)))].sort();
  if (!ds.length) return "";
  const byMonth = new Map<string, number[]>();
  ds.forEach((d) => { const k = d.slice(0, 7); byMonth.set(k, [...(byMonth.get(k) ?? []), Number(d.slice(8, 10))]); });
  const and = lang === "es" ? " y " : " and ";
  const join = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")}${and}${xs[xs.length - 1]}`);
  return join([...byMonth].map(([ym, nums]) => { const m = Number(ym.slice(5, 7)) - 1; return `${join(nums.map(String))} ${lang === "es" ? MON_ES[m] : MON_EN[m]}`; }));
};
const SAMPLE_BREAKDOWN: Record<"en" | "es", Record<string, string>> = {
  es: {
    hours_total: "46,5 h", work_days: "3, 4, 10, 17 y 24 nov", services: "Implantación, Soporte",
    work_breakdown: "• Implantación — 38 h · 3, 4, 10 y 17 nov\n• Soporte — 8,5 h · 24 nov",
    units_total: "4 uds.", products: "Brazo Welcome Kit, Scan Supplies Pack", shipped_dates: "5 y 12 nov", delivered_dates: "7 y 14 nov",
    products_breakdown: "• 3 × Brazo Welcome Kit — enviado 5 nov · entregado 7 nov\n• 1 × Scan Supplies Pack — enviado 12 nov · entregado 14 nov",
  },
  en: {
    hours_total: "46.5 h", work_days: "3, 4, 10, 17 and 24 Nov", services: "Implementation, Support",
    work_breakdown: "• Implementation — 38 h · 3, 4, 10 and 17 Nov\n• Support — 8.5 h · 24 Nov",
    units_total: "4 units", products: "Brazo Welcome Kit, Scan Supplies Pack", shipped_dates: "5 and 12 Nov", delivered_dates: "7 and 14 Nov",
    products_breakdown: "• 3 × Brazo Welcome Kit — sent 5 Nov · delivered 7 Nov\n• 1 × Scan Supplies Pack — sent 12 Nov · delivered 14 Nov",
  },
};
const withAll = (v: Record<string, string>) => ({ ...v, breakdown: [v.work_breakdown, v.products_breakdown].filter(Boolean).join("\n") });
async function breakdownOf(invoiceId: string | null | undefined, lang: "en" | "es"): Promise<Record<string, string>> {
  if (!invoiceId) return withAll(SAMPLE_BREAKDOWN[lang]);
  const empty = { hours_total: "", work_days: "", services: "", work_breakdown: "", units_total: "", products: "", shipped_dates: "", delivered_dates: "", products_breakdown: "" };
  try {
    const { data } = await admin.from("calendar_entries").select("id, kind, entry_date, start_min, end_min, billable, product_id, quantity, name, project_id, status")
      .eq("invoice_id", invoiceId).in("kind", ["client_work", "shipment"]).order("entry_date");
    const rows = ((data ?? []) as any[]).filter((r) => r.status !== "cancelled");
    if (!rows.length) return withAll(empty);
    const work = rows.filter((r) => r.kind === "client_work"), ships = rows.filter((r) => r.kind === "shipment");
    const hoursOf = (r: any) => Number(r.billable) || Math.max(0, ((Number(r.end_min) || 0) - (Number(r.start_min) || 0)) / 60);
    // services: the entry's project → its service's name
    const pids = [...new Set(work.map((r) => r.project_id).filter(Boolean))];
    const svcOf = new Map<string, string>();
    if (pids.length) {
      const { data: ps } = await admin.from("projects").select("id, service_id").in("id", pids);
      const sids = [...new Set(((ps ?? []) as any[]).map((p) => p.service_id).filter(Boolean))];
      const { data: ss } = sids.length ? await admin.from("services").select("id, name").in("id", sids) : { data: [] as any[] };
      const sn = new Map(((ss ?? []) as any[]).map((x) => [String(x.id), String(x.name ?? "")]));
      ((ps ?? []) as any[]).forEach((p) => svcOf.set(String(p.id), sn.get(String(p.service_id)) || ""));
    }
    const general = lang === "es" ? "Servicios" : "Services";
    const groups = new Map<string, { h: number; days: string[] }>();
    work.forEach((r) => { const k = (r.project_id && svcOf.get(String(r.project_id))) || general; const g = groups.get(k) ?? { h: 0, days: [] }; g.h += hoursOf(r); g.days.push(r.entry_date); groups.set(k, g); });
    const hTotal = work.reduce((a, r) => a + hoursOf(r), 0);
    // products: name, units, when it left and when it arrived
    const { data: sh } = ships.length ? await admin.from("shipments").select("entry_id, status, shipped_at, delivered_at, delivered_entry_id").in("entry_id", ships.map((r) => r.id)) : { data: [] as any[] };
    const shOf = new Map(((sh ?? []) as any[]).map((x) => [String(x.entry_id), x]));
    const delIds = ((sh ?? []) as any[]).map((x) => x.delivered_entry_id).filter(Boolean);
    const { data: de } = delIds.length ? await admin.from("calendar_entries").select("id, entry_date").in("id", delIds) : { data: [] as any[] };
    const delDay = new Map(((de ?? []) as any[]).map((x) => [String(x.id), String(x.entry_date)]));
    const prodIds = [...new Set(ships.map((r) => r.product_id).filter(Boolean))];
    const { data: pr } = prodIds.length ? await admin.from("products").select("id, name").in("id", prodIds) : { data: [] as any[] };
    const pn = new Map(((pr ?? []) as any[]).map((x) => [String(x.id), String(x.name ?? "")]));
    const nameOf = (r: any) => String(r.name ?? "").replace(/^\d+\s*×\s*/, "").trim() || pn.get(String(r.product_id)) || (lang === "es" ? "Producto" : "Product");
    const sent: string[] = [], got: string[] = [];
    const pLines = ships.map((r) => {
      const x = shOf.get(String(r.id));
      const out = x?.shipped_at ? String(x.shipped_at).slice(0, 10) : r.entry_date;
      const arr = x ? (x.delivered_entry_id && delDay.get(String(x.delivered_entry_id))) || (x.delivered_at ? String(x.delivered_at).slice(0, 10) : "") : "";
      if (out) sent.push(out); if (arr) got.push(arr);
      const q = Number(r.quantity) || 1;
      const when = [out ? `${lang === "es" ? "enviado" : "sent"} ${dayList([out], lang)}` : "", arr ? `${lang === "es" ? "entregado" : "delivered"} ${dayList([arr], lang)}` : ""].filter(Boolean).join(" · ");
      return `• ${pdfQty(q, lang)} × ${nameOf(r)}${when ? ` — ${when}` : ""}`;
    });
    const units = ships.reduce((a, r) => a + (Number(r.quantity) || 1), 0);
    return withAll({
      hours_total: work.length ? `${pdfQty(hTotal, lang)} h` : "",
      work_days: dayList(work.map((r) => r.entry_date), lang),
      services: [...groups.keys()].join(", "),
      work_breakdown: [...groups].map(([k, g]) => `• ${k} — ${pdfQty(g.h, lang)} h · ${dayList(g.days, lang)}`).join("\n"),
      units_total: ships.length ? `${pdfQty(units, lang)} ${lang === "es" ? (units === 1 ? "ud." : "uds.") : units === 1 ? "unit" : "units"}` : "",
      products: [...new Set(ships.map(nameOf))].join(", "),
      shipped_dates: dayList(sent, lang), delivered_dates: dayList(got, lang),
      products_breakdown: pLines.join("\n"),
    });
  } catch { return withAll(empty); }
}

const hexRgb = (h: string, fb = "#0a6f4d") => {
  const m = /^#?([0-9a-f]{6})$/i.exec((h || "").trim()) ?? /^#?([0-9a-f]{6})$/i.exec(fb)!;
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
const shade = (c: any, k: number) => (k < 0
  ? rgb(c.red * (1 + k), c.green * (1 + k), c.blue * (1 + k))
  : rgb(c.red + (1 - c.red) * k, c.green + (1 - c.green) * k, c.blue + (1 - c.blue) * k));
const lum = (c: any) => 0.299 * c.red + 0.587 * c.green + 0.114 * c.blue;
const fromB64 = (b64: string) => { const bin = atob(b64); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
/** Standard PDF fonts only know Latin-1 + a few: anything else becomes "?" instead of breaking the file. */
const WIN_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const safe = (s: unknown) => String(s ?? "").replace(/\r/g, "").replace(/[^\n\x20-\x7e\xa0-\xff]/g, (c) => (WIN_EXTRA.includes(c) ? c : c === "→" ? "->" : c === "≈" ? "~" : "?"));
const pdfVars = (s: string, v: Record<string, string>) => String(s ?? "").replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, k: string) => v[k.toLowerCase()] ?? "");

type PdfImg = { bytes: Uint8Array; type: "png" | "jpg" };
async function renderInvoicePdf(inv: PdfInvoice, ent: PdfEntity, d: PdfDesign, logo?: PdfImg | null, extra: Record<string, string> = {}, hero?: PdfImg | null): Promise<Uint8Array> {
  const lang = d.lang === "es" ? "es" : "en";
  const T = PDF_TXT[lang];
  const layout = d.layout ?? "classic";
  const accent = hexRgb(d.accent ?? "", "#0a6f4d");
  const ink = rgb(0.06, 0.12, 0.1), soft = rgb(0.38, 0.45, 0.42), line = rgb(0.88, 0.91, 0.9), white = rgb(1, 1, 1);
  const isHex = (v?: string) => /^#?[0-9a-f]{6}$/i.test(String(v ?? "").trim());
  const deep = isHex(d.dark) ? hexRgb(d.dark!) : shade(accent, -0.62); // the deep tone: band, solid table head, total pill
  const hi = isHex(d.accent2) ? hexRgb(d.accent2!) : null;              // the highlight
  const onColor = (c: any) => (lum(c) < 0.58 ? white : ink);
  const summary = d.summary && d.summary !== "auto" ? d.summary : layout === "band" ? "strip" : "dates";
  const tableHead = d.table_head && d.table_head !== "auto" ? d.table_head : layout === "band" ? "tint" : "line";
  const pill = d.total_style === "pill";
  const doc = await PDFDocument.create();
  const serif = d.font === "serif";
  let F: any = null, B: any = null;
  if (d.font === "geometric") {
    // Poppins (OFL), carried by the function and subset into the PDF
    try { doc.registerFontkit(fontkit); F = await doc.embedFont(fromB64(FONTS.regular), { subset: true }); B = await doc.embedFont(fromB64(FONTS.bold), { subset: true }); } catch { F = B = null; }
  }
  if (!F || !B) {
    F = await doc.embedFont(serif ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
    B = await doc.embedFont(serif ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold);
  }
  doc.setTitle(safe(`${d.title || T.invoice} ${inv.number}`));
  doc.setAuthor(safe(ent.legal_name || ent.name || ""));
  doc.setCreator("Next");
  const W = 595.28, H = 841.89, M = 48;
  const net = Math.round(inv.lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unit_price) || 0), 0) * 100) / 100;
  const tax = Math.round(net * (Number(inv.tax_rate) || 0)) / 100;
  const total = Math.round((net + tax) * 100) / 100;
  const vars: Record<string, string> = {
    number: inv.number, iban: ent.iban || "", company: ent.legal_name || ent.name || "", client: inv.bill_to.legal_name || inv.bill_to.name || "",
    total: pdfMoney(total, lang), due_date: pdfDate(inv.due_date, lang), issue_date: pdfDate(inv.issue_date, lang),
    email: ent.email || "", phone: ent.phone || "", website: ent.website || "",
    // the same names as in the e-mail (BASE 2026-11-30)
    issuer: ent.name || ent.legal_name || "", issuer_email: ent.email || "", issuer_phone: ent.phone || "", issuer_website: ent.website || "",
    invoice_number: inv.number, invoice_total: pdfMoney(total, lang), first_name: String(inv.bill_to.contact ?? "").trim().split(/\s+/)[0] || "",
    period: periodTxt(inv.issue_date.slice(0, 7), lang),
    ...extra,
  };

  let page = doc.addPage([W, H]);
  const pages = [page];
  const text = (s: string, x: number, y: number, o: { f?: any; size?: number; color?: any; right?: boolean; center?: boolean } = {}) => {
    const f = o.f ?? F, size = o.size ?? 10, str = safe(s);
    const w = f.widthOfTextAtSize(str, size);
    page.drawText(str, { x: o.right ? x - w : o.center ? x - w / 2 : x, y, size, font: f, color: o.color ?? ink });
  };
  const wrap = (s: string, maxW: number, f = F, size = 10): string[] => {
    const out: string[] = [];
    safe(s).split("\n").forEach((para) => {
      let cur = "";
      para.split(/\s+/).filter(Boolean).forEach((w) => {
        const t = cur ? `${cur} ${w}` : w;
        if (f.widthOfTextAtSize(t, size) <= maxW) cur = t;
        else {
          if (cur) out.push(cur);
          let rest = w;
          while (f.widthOfTextAtSize(rest, size) > maxW && rest.length > 1) {
            let k = rest.length; while (k > 1 && f.widthOfTextAtSize(rest.slice(0, k), size) > maxW) k--;
            out.push(rest.slice(0, k)); rest = rest.slice(k);
          }
          cur = rest;
        }
      });
      out.push(cur);
    });
    while (out.length && !out[out.length - 1]) out.pop();
    return out;
  };

  /* --- the issuer and the logo --- */
  const issuer = [
    ent.legal_name || ent.name || "",
    ent.tax_id ? `${T.vat} ${ent.tax_id}` : "",
    ent.street || "",
    [ent.postal_code, ent.city].filter(Boolean).join(" "),
    [ent.province && ent.province !== ent.city ? ent.province : "", ent.country && ent.country !== "ES" ? ent.country : ""].filter(Boolean).join(", "),
    d.show_contact !== false ? [ent.email, ent.phone].filter(Boolean).join(" · ") : "",
    d.show_contact !== false ? ent.website || "" : "",
  ].filter(Boolean);
  let img: any = null;
  if (logo && d.show_logo !== false) { try { img = logo.type === "png" ? await doc.embedPng(logo.bytes) : await doc.embedJpg(logo.bytes); } catch { img = null; } }
  const drawLogo = (x: number, yTop: number, maxW: number, maxH: number, right: boolean) => {
    if (!img) return 0;
    const s = Math.min(maxW / img.width, maxH / img.height, 1);
    const w = img.width * s, h = img.height * s;
    page.drawImage(img, { x: right ? x - w : x, y: yTop - h, width: w, height: h });
    return h;
  };
  /** A rounded white card (the logo sits on it over a picture). */
  /** A rounded box (top-left at x, yTop). */
  const rr = (x: number, yTop: number, w: number, h: number, r: number, color: any, opacity = 1) => {
    r = Math.min(r, h / 2, w / 2);
    page.drawSvgPath(`M${r},0 H${w - r} A${r},${r} 0 0 1 ${w},${r} V${h - r} A${r},${r} 0 0 1 ${w - r},${h} H${r} A${r},${r} 0 0 1 0,${h - r} V${r} A${r},${r} 0 0 1 ${r},0 Z`, { x, y: yTop, color, opacity });
  };
  const card = (x: number, yTop: number, w: number, h: number, r = 10) => rr(x, yTop, w, h, r, white, 0.96);
  /** The logo on its card, right-aligned at x, centred on yMid; returns the card's height. */
  const logoCard = (x: number, yMid: number, maxW: number, maxH: number) => {
    if (!img) return 0;
    const s = Math.min(maxW / img.width, maxH / img.height, 1);
    const w = img.width * s, h = img.height * s, px = 14, py = 10;
    card(x - w - 2 * px, yMid + h / 2 + py, w + 2 * px, h + 2 * py);
    page.drawImage(img, { x: x - w - px, y: yMid - h / 2, width: w, height: h });
    return h + 2 * py;
  };
  // the banner: the picture covers the box (cropped, never stretched)
  let heroImg: any = null;
  if (hero) { try { heroImg = hero.type === "png" ? await doc.embedPng(hero.bytes) : await doc.embedJpg(hero.bytes); } catch { heroImg = null; } }
  const hh = heroImg ? Math.max(70, Math.min(240, Number(d.header_h) || 130)) : 0;
  const heroDark = d.header_tone !== "light";
  if (heroImg) {
    const k = Math.max(W / heroImg.width, hh / heroImg.height);
    const iw = heroImg.width * k, ih = heroImg.height * k;
    page.pushOperators(pushGraphicsState(), rectangle(0, H - hh, W, hh), clip(), endPath());
    page.drawImage(heroImg, { x: (W - iw) / 2, y: H - hh - (ih - hh) / 2, width: iw, height: ih });
    page.pushOperators(popGraphicsState());
  }
  // the title may carry variables ("Factura · {{client}}"); a long one shrinks to fit its room
  const title = pdfVars(d.title || "", vars).trim() || T.invoice;
  const fitSize = (t: string, size: number, room: number, min = 14) => { let z = size; while (z > min && B.widthOfTextAtSize(safe(t), z) > room) z -= 1; return z; };
  let y = H - M;
  /** The key figures under the parties: a strip, or cards (the total's card in the highlight). Returns the y under them. */
  const keyFigures = (yTop: number) => {
    if (summary === "none" || summary === "dates") return yTop;
    const due: [string, string] | null = d.show_due !== false && inv.due_date ? [T.due, pdfDate(inv.due_date, lang)] : null;
    if (summary === "strip") {
      page.drawRectangle({ x: M, y: yTop - 34, width: W - 2 * M, height: 40, color: rgb(0.965, 0.975, 0.97) });
      const cells: [string, string][] = [[T.number, inv.number], [T.issued, pdfDate(inv.issue_date, lang)], ...(due ? [due] : []), [T.total, pdfMoney(total, lang)]];
      const cw = (W - 2 * M) / cells.length;
      cells.forEach(([k, v], i) => { text(k.toUpperCase(), M + 12 + i * cw, yTop - 8, { f: B, size: 7, color: soft }); text(v, M + 12 + i * cw, yTop - 24, { f: B, size: 10.5 }); });
      return yTop - 62;
    }
    // cards: the due date, the hours / units of the period when there are any, the total
    const cells: [string, string][] = [];
    cells.push(due ?? [T.issued, pdfDate(inv.issue_date, lang)]);
    if (vars.hours_total) cells.push([T.hours, vars.hours_total]);
    if (vars.units_total) cells.push([T.units, vars.units_total]);
    if (cells.length < 3) cells.unshift([T.number, inv.number]);
    if (cells.length < 3 && due) cells.splice(1, 0, [T.issued, pdfDate(inv.issue_date, lang)]);
    cells.push([T.amountDue, pdfMoney(total, lang)]);
    const gap = 7, cw = (W - 2 * M - gap * (cells.length - 1)) / cells.length, ch = 50;
    const tint = shade(accent, 0.93);
    cells.forEach(([k, v], i) => {
      const last = i === cells.length - 1, x = M + i * (cw + gap);
      const bg = last ? hi ?? accent : tint;
      rr(x, yTop + 4, cw, ch, 10, bg);
      const fg = last ? onColor(bg) : ink;
      text(k.toUpperCase(), x + 12, yTop - 10, { f: B, size: 7, color: last ? fg : soft });
      text(v, x + 12, yTop - 30, { f: B, size: 12.5, color: fg });
    });
    return yTop - ch - 22;
  };

  if (layout === "band") {
    const fill = d.band_fill === "dark" ? deep : accent;
    const bandH = heroImg ? Math.max(hh, 110) : Math.max(110, Math.min(200, Number(d.header_h) || 130));
    if (!heroImg) {
      page.drawRectangle({ x: 0, y: H - bandH, width: W, height: bandH, color: fill });
      if (d.decor === "circle") {
        page.pushOperators(pushGraphicsState(), rectangle(0, H - bandH, W, bandH), clip(), endPath());
        page.drawCircle({ x: W - 70, y: H - 18, size: bandH * 1.05, color: shade(fill, lum(fill) < 0.5 ? 0.09 : -0.07) });
        if (hi) page.drawCircle({ x: W - 46, y: H - bandH + 16, size: 6, color: hi });
        page.pushOperators(popGraphicsState());
      }
    }
    const on = heroImg ? (heroDark ? white : ink) : onColor(fill);
    const ty = H - bandH / 2;
    text(title, M, ty + 2, { f: B, size: fitSize(title, 30, W - 2 * M - 190), color: on });
    text(`${inv.number}  ·  ${pdfDate(inv.issue_date, lang)}`, M, ty - 20, { size: 11, color: hi && !heroImg && lum(fill) < 0.5 ? hi : on, f: B });
    if (img) logoCard(W - M, ty, 150, 46);
    else text(ent.name || ent.legal_name || "", W - M, ty + 2, { f: B, size: 15, color: on, right: true });
    y = H - bandH - 30;
    const colW = (W - 2 * M - 30) / 2;
    text(T.from.toUpperCase(), M, y, { f: B, size: 7.5, color: soft });
    text(T.billTo.toUpperCase(), M + colW + 30, y, { f: B, size: 7.5, color: soft });
    let yl = y - 15, yr = y - 15;
    issuer.forEach((s, i) => { wrap(s, colW, i ? F : B, i ? 9 : 10).forEach((l) => { text(l, M, yl, { f: i ? F : B, size: i ? 9 : 10, color: i ? soft : ink }); yl -= 13; }); });
    const bt = [inv.bill_to.legal_name || inv.bill_to.name || "", inv.bill_to.vat ? `${T.vat} ${inv.bill_to.vat}` : "", inv.bill_to.address || "", inv.bill_to.email || ""].filter(Boolean);
    bt.forEach((s, i) => { wrap(s, colW, i ? F : B, i ? 9 : 10).forEach((l) => { text(l, M + colW + 30, yr, { f: i ? F : B, size: i ? 9 : 10, color: i ? soft : ink }); yr -= 13; }); });
    y = Math.min(yl, yr) - 14;
    y = keyFigures(y);
  } else {
    const minimal = layout === "minimal";
    // with a banner everything starts under it, and the logo sits on a card across its lower edge
    const top = heroImg ? H - hh + M - 22 : H;
    let yr = top - M;
    if (heroImg && img) { const ch = logoCard(W - M, H - hh, 160, 44); yr = H - hh - ch / 2 - 16; }
    else { const lh = drawLogo(W - M, yr, 160, 56, true); if (lh) yr -= lh + 12; }
    issuer.forEach((s, i) => { text(s, W - M, yr - 9, { f: i ? F : B, size: i ? 9 : 10.5, color: i ? soft : ink, right: true }); yr -= i ? 12.5 : 15; });
    text(minimal ? title.toUpperCase() : title, M, top - M - 26, { f: B, size: minimal ? fitSize(title.toUpperCase(), 15, W - 2 * M - 200, 10) : fitSize(title, 30, W - 2 * M - 200), color: minimal ? ink : accent });
    if (minimal) page.drawRectangle({ x: M, y: top - M - 36, width: 26, height: 2, color: accent });
    text(inv.number, M, top - M - (minimal ? 52 : 46), { size: 11, color: soft });
    y = Math.min(yr, top - M - 70) - 22;
    text(T.billTo.toUpperCase(), M, y, { f: B, size: 7.5, color: soft });
    let yl = y - 15;
    const bt = [inv.bill_to.legal_name || inv.bill_to.name || "", inv.bill_to.vat ? `${T.vat} ${inv.bill_to.vat}` : "", inv.bill_to.address || "", inv.bill_to.email || ""].filter(Boolean);
    bt.forEach((s, i) => { wrap(s, 260, i ? F : B, i ? 9.5 : 11).forEach((l) => { text(l, M, yl, { f: i ? F : B, size: i ? 9.5 : 11, color: i ? soft : ink }); yl -= i ? 13 : 15; }); });
    let yd = y;
    if (summary === "dates") {
      const cells: [string, string][] = [[T.issued, pdfDate(inv.issue_date, lang)], ...(d.show_due !== false && inv.due_date ? [[T.due, pdfDate(inv.due_date, lang)] as [string, string]] : [])];
      cells.forEach(([k, v]) => { text(k.toUpperCase(), W - M - 150, yd, { f: B, size: 7.5, color: soft }); text(v, W - M - 150, yd - 15, { f: B, size: 11 }); yd -= 36; });
    }
    y = Math.min(yl, yd + 6) - 20;
    if (summary !== "dates") y = keyFigures(y + 6);
  }

  /* --- the lines --- */
  const cx = { desc: M, qty: W - M - 200, price: W - M - 100, amt: W - M };
  const boxed = tableHead === "tint" || tableHead === "solid";
  const pad = boxed ? 10 : 0;
  const head = () => {
    if (tableHead === "tint") page.drawRectangle({ x: M, y: y - 7, width: W - 2 * M, height: 23, color: accent, opacity: 0.1 });
    if (tableHead === "solid") rr(M, y + 16, W - 2 * M, 25, 8, deep);
    const c = tableHead === "solid" ? onColor(deep) : tableHead === "tint" ? accent : soft;
    text(T.desc.toUpperCase(), cx.desc + pad, y, { f: B, size: 7.5, color: c });
    text(T.qty.toUpperCase(), cx.qty, y, { f: B, size: 7.5, color: c, right: true });
    text(T.price.toUpperCase(), cx.price, y, { f: B, size: 7.5, color: c, right: true });
    text(T.amount.toUpperCase(), cx.amt - pad, y, { f: B, size: 7.5, color: c, right: true });
    if (!boxed) page.drawLine({ start: { x: M, y: y - 7 }, end: { x: W - M, y: y - 7 }, thickness: layout === "minimal" ? 0.6 : 1.6, color: layout === "minimal" ? ink : accent });
    y -= boxed ? 28 : 24;
  };
  const newPage = () => { page = doc.addPage([W, H]); pages.push(page); y = H - M - 10; head(); };
  head();
  inv.lines.forEach((l) => {
    const desc = wrap(l.description || "—", cx.qty - 70 - cx.desc - pad, F, 9.5);
    const h = (desc.length - 1) * 12.5 + 9;
    if (y - h < M + 150) newPage();
    desc.forEach((s, i) => text(s, cx.desc + pad, y - i * 12.5, { size: 9.5 }));
    const u = l.unit ? (UNIT_TXT[l.unit]?.[lang][Math.abs(Number(l.quantity)) === 1 ? 0 : 1] ?? l.unit) : "";
    text(`${pdfQty(l.quantity, lang)}${u ? ` ${u}` : ""}`, cx.qty, y, { size: 9.5, right: true });
    text(pdfMoney(l.unit_price, lang), cx.price, y, { size: 9.5, right: true, color: soft });
    text(pdfMoney((Number(l.quantity) || 0) * (Number(l.unit_price) || 0), lang), cx.amt - pad, y, { size: 9.5, right: true, f: B });
    y -= h;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: line });
    y -= 16;
  });

  /* --- totals, and how to pay beside them --- */
  if (y < M + 170) newPage();
  y -= 8;
  const tx = W - M - 220;
  // "How to pay" as a box to the left of the totals (pay_style "text": the old line under the notes)
  const payRaw = pdfVars(d.pay_text || (ent.iban ? `IBAN {{iban}}\n${T.ref} {{invoice_number}}` : ""), vars).trim();
  const payBox = d.pay_style !== "text" && !!payRaw;
  const yTop = y;
  if (payBox) {
    const bw = tx - M - 28, ls = wrap(payRaw, bw - 28, F, 9.5);
    const extra = d.show_due !== false && inv.due_date && !/\{\{\s*due_date|due|vence/i.test(d.pay_text || "") ? 1 : 0;
    const bh = 30 + (ls.length + extra) * 13.5 + 8;
    rr(M, yTop + 12, bw, bh, 12, shade(accent, 0.93));
    page.drawRectangle({ x: M, y: yTop + 12 - bh + 12, width: 3, height: bh - 24, color: accent });
    text(T.howToPay.toUpperCase(), M + 16, yTop - 4, { f: B, size: 7.5, color: layout === "minimal" ? ink : accent });
    let yy = yTop - 20;
    ls.forEach((l, i) => { text(l, M + 16, yy, { f: i === 0 ? B : F, size: 9.5, color: ink }); yy -= 13.5; });
    if (extra) text(`${T.due}: ${pdfDate(inv.due_date, lang)}`, M + 16, yy, { size: 9.5, color: soft });
  }
  const row = (k: string, v: string, big = false) => {
    text(k, tx, y, { f: big ? B : F, size: big ? 12 : 9.5, color: big ? ink : soft });
    text(v, W - M, y, { f: B, size: big ? 13 : 9.5, right: true, color: big && layout !== "minimal" ? accent : ink });
    y -= big ? 22 : 16;
  };
  row(T.net, pdfMoney(net, lang));
  row(`${T.tax} ${pdfQty(inv.tax_rate, lang)}%`, pdfMoney(tax, lang));
  if (pill) {
    y -= 8;
    rr(tx - 12, y + 19, W - M - tx + 12, 32, 10, deep);
    text(T.total, tx, y, { f: B, size: 11.5, color: onColor(deep) });
    text(pdfMoney(total, lang), W - M - 12, y - 1, { f: B, size: 13.5, right: true, color: hi ?? onColor(deep) });
    y -= 30;
  } else {
    page.drawLine({ start: { x: tx, y: y + 9 }, end: { x: W - M, y: y + 9 }, thickness: 1.2, color: layout === "minimal" ? ink : accent });
    y -= 6;
    row(T.total, pdfMoney(total, lang), true);
  }
  if (payBox) {
    const ls = wrap(payRaw, tx - M - 56, F, 9.5).length + (d.show_due !== false && inv.due_date && !/\{\{\s*due_date|due|vence/i.test(d.pay_text || "") ? 1 : 0);
    y = Math.min(y, yTop + 12 - (30 + ls * 13.5 + 8) - 10);
  }

  /* --- notes: a line ending in ":" is a small heading, a "• " line a bullet (the breakdowns) --- */
  const blocks = [inv.notes || "", pdfVars(d.notes || "", vars), payBox ? "" : payRaw].map((s) => s.trim()).filter(Boolean);
  y -= 14;
  const roomFor = (h: number) => { if (y - h < M + 40) { page = doc.addPage([W, H]); pages.push(page); y = H - M; } };
  blocks.forEach((b) => {
    safe(b).split("\n").forEach((raw) => {
      const ln = raw.trim();
      if (!ln) { y -= 6; return; }
      if (/^[•·\-–]\s*/.test(ln)) {
        const ls = wrap(ln.replace(/^[•·\-–]\s*/, ""), W - 2 * M - 70, F, 9);
        roomFor(ls.length * 12.5);
        page.drawCircle({ x: M + 4, y: y + 3, size: 1.7, color: layout === "minimal" ? ink : accent });
        ls.forEach((s) => { text(s, M + 13, y, { size: 9, color: ink }); y -= 12.5; });
      } else if (/:$/.test(ln) && ln.length <= 70) {
        roomFor(30); y -= 3;
        text(ln.replace(/:$/, ""), M, y, { f: B, size: 9.5, color: ink }); y -= 15;
      } else {
        const ls = wrap(ln, W - 2 * M - 60, F, 9);
        roomFor(ls.length * 12.5);
        ls.forEach((s) => { text(s, M, y, { size: 9, color: soft }); y -= 12.5; });
      }
    });
    y -= 8;
  });

  /* --- footer + page numbers --- */
  const foot = pdfVars(d.footer || "", vars).trim();
  pages.forEach((p, i) => {
    page = p;
    if (foot) wrap(foot, W - 2 * M - 80, F, 7.5).slice(0, 3).forEach((s, k) => text(s, M, 30 - k * 10 + 10, { size: 7.5, color: soft }));
    if (pages.length > 1) text(`${T.page} ${i + 1} ${T.of} ${pages.length}`, W - M, 30, { size: 7.5, color: soft, right: true });
    if (layout === "classic") p.drawRectangle({ x: 0, y: 0, width: W, height: 4, color: hi ?? accent });
    else if (layout === "band" && hi) p.drawRectangle({ x: 0, y: 0, width: W, height: 5, color: hi });
  });
  return await doc.save();
}

/* ---------- the company's billing setup ---------- */
type Flow = {
  id: string; tenant_id: string; name: string; status: string; position: number; trigger: string; trigger_days: number;
  audience: { mode?: "all" | "only" | "except"; client_ids?: string[] } | null; entity_id: string | null; blueprint_id: string | null;
  template_id: string | null; sender_account: string | null; from_address: string | null; cc: string[] | null;
  attach_pdf: boolean; send_drafts: boolean; activated_at: string | null; created_at: string;
};
type Inv = {
  id: string; tenant_id: string; number: string; client_id: string | null; status: string; issue_date: string; due_date: string | null;
  sent_date: string | null; paid_date: string | null; net: number; amount: number; tax_rate: number; notes: string | null; bill_to: any;
  source: string | null; created_at: string; entity_id: string | null; period: string | null;
};
type Ctx = { tenant: string; entities: any[]; blueprints: any[]; seller: any; templates: Map<string, any>; clients: Map<string, any> };
const INV_COLS = "id, tenant_id, number, client_id, status, issue_date, due_date, sent_date, paid_date, net, amount, tax_rate, notes, bill_to, source, created_at, entity_id, period";

async function ctxOf(tenant: string): Promise<Ctx> {
  const [{ data: ents }, { data: bps }, { data: set }, { data: ten }, { data: cls }] = await Promise.all([
    admin.from("base_billing_entities").select("*").eq("tenant_id", tenant).order("created_at"),
    admin.from("base_billing_blueprints").select("*").eq("tenant_id", tenant).order("created_at"),
    admin.from("base_billing_settings").select("*").eq("tenant_id", tenant).maybeSingle(),
    admin.from("tenants").select("name").eq("id", tenant).maybeSingle(),
    admin.from("clients").select("id, name").eq("tenant_id", tenant),
  ]);
  const s = (set ?? {}) as any;
  return {
    tenant, entities: (ents ?? []) as any[], blueprints: (bps ?? []) as any[], templates: new Map(),
    clients: new Map(((cls ?? []) as any[]).map((c) => [c.id, c])),
    seller: {
      name: s.seller_name || (ten as any)?.name || "", legal_name: s.seller_name || (ten as any)?.name || "", tax_id: s.seller_tax_id ?? "", street: s.seller_street ?? "",
      postal_code: s.seller_postal_code ?? "", city: s.seller_city ?? "", province: s.seller_province ?? "", country: s.seller_country || "ES",
      iban: s.seller_iban ?? "", email: s.seller_email ?? "", phone: "", website: "", logo_url: "",
    },
  };
}
/** The invoice's issuer: its own (stamped), the workflow's, the default company, else Billing's seller settings. */
const entityFor = (c: Ctx, ...ids: (string | null | undefined)[]) => {
  for (const id of ids) { const e = id && c.entities.find((x) => x.id === id); if (e) return e; }
  return c.entities.find((x) => x.is_default) ?? c.entities[0] ?? c.seller;
};
const blueprintFor = (c: Ctx, id?: string | null) => (id && c.blueprints.find((x) => x.id === id)) || c.blueprints.find((x) => x.is_default) || c.blueprints[0] || null;

const logoCache = new Map<string, { bytes: Uint8Array; type: "png" | "jpg" } | null>();
async function logoOf(url: string): Promise<{ bytes: Uint8Array; type: "png" | "jpg" } | null> {
  const u = String(url ?? "").trim();
  if (!/^https:\/\//i.test(u)) return null;
  if (logoCache.has(u)) return logoCache.get(u)!;
  let out: { bytes: Uint8Array; type: "png" | "jpg" } | null = null;
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(u, { signal: ctl.signal }); clearTimeout(tm);
    if (r.ok) {
      const b = new Uint8Array(await r.arrayBuffer());
      if (b.length < 3_000_000) {
        if (b[0] === 0x89 && b[1] === 0x50) out = { bytes: b, type: "png" };
        else if (b[0] === 0xff && b[1] === 0xd8) out = { bytes: b, type: "jpg" };
      }
    }
  } catch { out = null; }
  logoCache.set(u, out);
  return out;
}

async function linesOf(invoiceId: string): Promise<PdfLine[]> {
  const { data } = await admin.from("invoice_lines").select("description, quantity, unit, unit_price, sort").eq("invoice_id", invoiceId).order("sort");
  return ((data ?? []) as any[]).map((l) => ({ description: l.description ?? "", quantity: Number(l.quantity) || 0, unit: l.unit ?? "", unit_price: Number(l.unit_price) || 0 }));
}
const SAMPLE: PdfInvoice = {
  number: `${new Date().getFullYear()}-0042`, issue_date: new Date().toISOString().slice(0, 10),
  due_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), tax_rate: 21, notes: "",
  bill_to: { name: "Sample client", legal_name: "Sample Client S.L.", vat: "B12345678", address: "Calle de Alcalá 12, 28014 Madrid", email: "billing@client.com", contact: "Ana García" },
  lines: [
    { description: "Consulting · Implementation (3 Nov – 28 Nov)", quantity: 46.5, unit: "h", unit_price: 85 },
    { description: "Annual licence", quantity: 1, unit: "year", unit_price: 1200 },
  ],
};
/** A picture of the blueprint: "g:<key>" (the banner library), a data: URL (their own upload) or an https link. */
function imgOf(src: string | undefined | null): Promise<PdfImg | null> | PdfImg | null {
  let s = String(src ?? "").trim();
  if (!s) return null;
  if (s.startsWith("g:")) { const g = GALLERY[s.slice(2)]; if (!g) return null; s = `data:image/jpeg;base64,${g}`; }
  const m = /^data:image\/(png|jpe?g);base64,([a-z0-9+/=\s]+)$/i.exec(s);
  if (m) {
    try {
      const bin = atob(m[2].replace(/\s+/g, ""));
      if (bin.length > 3_000_000) return null;
      const b = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
      if (b[0] === 0x89 && b[1] === 0x50) return { bytes: b, type: "png" };
      if (b[0] === 0xff && b[1] === 0xd8) return { bytes: b, type: "jpg" };
    } catch { /* not a picture */ }
    return null;
  }
  return logoOf(s);
}
async function pdfFor(inv: PdfInvoice, ent: any, design: PdfDesign, extra: Record<string, string> = {}) {
  const d = design ?? {};
  const logo = d.show_logo === false ? null : (d.logo_image ? await imgOf(d.logo_image) : null) ?? await logoOf(ent?.logo_url ?? "");
  const hero = d.header_image ? await imgOf(d.header_image) : null;
  return await renderInvoicePdf(inv, ent ?? {}, d, logo, extra, hero);
}
const fileName = (inv: { number: string }, ent: any, lang: string) =>
  `${lang === "es" ? "Factura" : "Invoice"} ${inv.number}${ent?.name ? ` - ${ent.name}` : ""}.pdf`.replace(/[\\/:*?"<>|]+/g, "-");

/* ---------- the e-mail ---------- */
const escHtml = (v: string) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fillHtml = (tpl: string, v: Record<string, string>) => String(tpl ?? "").replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, k: string) => escHtml(v[k.toLowerCase()] ?? ""));
/** In a body a value's line breaks stay line breaks (the breakdowns are lists). */
const fillHtmlBody = (tpl: string, v: Record<string, string>) => String(tpl ?? "").replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, k: string) => escHtml(v[k.toLowerCase()] ?? "").replace(/\n/g, "<br>"));
const emailHtml = (inner: string) => `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1b1f1b;max-width:640px">${inner}</div>`;
const textToHtml = (t: string) => String(t ?? "").split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${p.replace(/\n/g, "<br>")}</p>`).join("");
const DEFAULT_MAIL = {
  en: { subject: "Invoice {{invoice_number}} from {{issuer}}", body: "Hello {{first_name}},\n\nPlease find attached invoice {{invoice_number}} for {{invoice_total}}, due on {{due_date}}.\n\nThank you,\n{{issuer}}" },
  es: { subject: "Factura {{invoice_number}} de {{issuer}}", body: "Hola {{first_name}},\n\nTe adjuntamos la factura {{invoice_number}} por {{invoice_total}}, con vencimiento el {{due_date}}.\n\nGracias,\n{{issuer}}" },
};
const REMIND = {
  en: { before: "Reminder: invoice {{invoice_number}} is due on {{due_date}}", over: "Invoice {{invoice_number}} is overdue",
    beforeBody: "Hello {{first_name}},\n\nA friendly reminder that invoice {{invoice_number}} for {{invoice_total}} is due on {{due_date}}. It's attached again for convenience.\n\nThank you,\n{{issuer}}",
    overBody: "Hello {{first_name}},\n\nOur records show invoice {{invoice_number}} for {{invoice_total}}, due on {{due_date}}, is still unpaid. Could you take a look? It's attached again.\n\nThank you,\n{{issuer}}" },
  es: { before: "Recordatorio: la factura {{invoice_number}} vence el {{due_date}}", over: "La factura {{invoice_number}} está vencida",
    beforeBody: "Hola {{first_name}},\n\nTe recordamos que la factura {{invoice_number}} por {{invoice_total}} vence el {{due_date}}. Te la adjuntamos de nuevo.\n\nGracias,\n{{issuer}}",
    overBody: "Hola {{first_name}},\n\nSegún nuestros registros, la factura {{invoice_number}} por {{invoice_total}}, con vencimiento el {{due_date}}, sigue pendiente. ¿Podrías revisarla? Te la adjuntamos de nuevo.\n\nGracias,\n{{issuer}}" },
};
function varsOf(inv: Inv | PdfInvoice, ent: any, lang: "en" | "es", c?: Ctx, extra: Record<string, string> = {}): Record<string, string> {
  const bt = inv.bill_to ?? {};
  const contact = String(bt.contact ?? "").trim();
  const [first, ...rest] = contact.split(/\s+/);
  const lines = (inv as PdfInvoice).lines;
  const total = lines ? Math.round(lines.reduce((s, l) => s + l.quantity * l.unit_price, 0) * (1 + inv.tax_rate / 100) * 100) / 100 : Number((inv as Inv).amount) || 0;
  const client = ((inv as Inv).client_id && c?.clients.get((inv as Inv).client_id!)?.name) || bt.name || bt.legal_name || "";
  return {
    first_name: first || "", last_name: rest.join(" "), full_name: contact, company: client, client, email: bt.email ?? "",
    invoice_number: inv.number, number: inv.number, invoice_total: pdfMoney(total, lang), total: pdfMoney(total, lang),
    issue_date: pdfDate(inv.issue_date, lang), due_date: pdfDate(inv.due_date ?? null, lang),
    period: periodTxt((inv as Inv).period ?? inv.issue_date.slice(0, 7), lang), issuer: ent?.name || ent?.legal_name || "", iban: ent?.iban ?? "",
    issuer_email: ent?.email ?? "", issuer_phone: ent?.phone ?? "", issuer_website: ent?.website ?? "",
    ...extra,
  };
}
async function mailOf(c: Ctx, f: Flow, inv: Inv | PdfInvoice, ent: any, bp: any, step: string, extra: Record<string, string> = {}): Promise<{ subject: string; html: string }> {
  const lang: "en" | "es" = bp?.design?.lang === "es" ? "es" : "en";
  const v = varsOf(inv, ent, lang, c, extra);
  if (!v.first_name) v.first_name = lang === "es" ? "equipo" : "there";
  if (f.template_id) {
    if (!c.templates.has(f.template_id)) {
      const { data } = await admin.from("mk_templates").select("subject, body_html").eq("id", f.template_id).maybeSingle();
      c.templates.set(f.template_id, data ?? null);
    }
    const t = c.templates.get(f.template_id);
    if (t) {
      const body = String(t.body_html ?? "").replace(/<!--mk-footer-->[\s\S]*?<!--\/mk-footer-->/g, "");
      return { subject: fillHtml(t.subject || DEFAULT_MAIL[lang].subject, v).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"'), html: emailHtml(fillHtmlBody(body, v)) };
    }
  }
  const remind = step.startsWith("before_due") ? "before" : step.startsWith("overdue") ? "over" : null;
  const subject = remind ? REMIND[lang][remind] : (bp?.email_subject || DEFAULT_MAIL[lang].subject);
  const body = remind ? REMIND[lang][remind === "before" ? "beforeBody" : "overBody"] : (bp?.email_body || DEFAULT_MAIL[lang].body);
  const plain = (s: string) => String(s ?? "").replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, k: string) => v[k.toLowerCase()] ?? "");
  return { subject: plain(subject).replace(/\n/g, " "), html: emailHtml(/<[a-z][\s\S]*>/i.test(body) ? fillHtmlBody(body, v) : textToHtml(escHtml(plain(body)))) };
}

/* ---------- Base vs Enterprise ---------- */
const planCache = new Map<string, string>();
async function planOf(tenant: string): Promise<string> {
  if (planCache.has(tenant)) return planCache.get(tenant)!;
  const { data } = await admin.from("tenants").select("plan").eq("id", tenant).maybeSingle();
  const p = String((data as any)?.plan ?? "enterprise");
  planCache.set(tenant, p);
  return p;
}
/** The invoices a company's workflows look at: Base's own (no project), or Enterprise's stamped project invoices. */
/** The tenant's invoices, as a query still to be filtered. Wrapped in { q }: a Supabase query is a thenable, so an
 *  async function returning it bare would run it (its caller would get the rows, not the query). BASE 2026-12-01. */
async function invoiceQuery(tenant: string) {
  const q = admin.from("invoices").select(INV_COLS).eq("tenant_id", tenant);
  return { q: (await planOf(tenant)) === "base" ? q.is("project_id", null) : q };
}
const stampedRaw = (i: Inv) => !!i.bill_to && typeof i.bill_to === "object" && Object.keys(i.bill_to).length > 0;

/** Base: every invoice (as before). Enterprise: only the stamped ones. */
const keepFor = (plan: string) => (i: Inv) => plan === "base" || stampedRaw(i);

/* ---------- the engine ---------- */
const today = () => new Date().toISOString().slice(0, 10);
const dayAdd = (s: string, n: number) => new Date(Date.parse(s.slice(0, 10) + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const stepOf = (f: Flow) => (f.trigger === "before_due" ? `before_due:${f.trigger_days}` : f.trigger === "overdue" ? `overdue:${f.trigger_days}` : "invoice");
const inAudience = (f: Flow, inv: Inv) => {
  const a = f.audience ?? {}; const ids = a.client_ids ?? [];
  if (a.mode === "only") return !!inv.client_id && ids.includes(inv.client_id);
  if (a.mode === "except") return !inv.client_id || !ids.includes(inv.client_id);
  return true;
};
/** Does this invoice wake this workflow up today? */
function fits(f: Flow, inv: Inv, t: string): boolean {
  if (inv.status === "void" || inv.status === "paid") return false;
  const on = (f.activated_at ?? f.created_at).slice(0, 10);
  const n = Math.max(0, Number(f.trigger_days) || 0);
  switch (f.trigger) {
    case "billing_day":
      return inv.source === "auto" && inv.created_at >= (f.activated_at ?? f.created_at) && (inv.status === "sent" || (inv.status === "draft" && f.send_drafts));
    case "issued":
      return inv.status === "sent" && (inv.sent_date ?? inv.issue_date) >= on;
    case "before_due":
      return inv.status === "sent" && !!inv.due_date && t >= dayAdd(inv.due_date, -n) && t <= inv.due_date && dayAdd(inv.due_date, -n) >= on;
    case "overdue":
      return inv.status === "sent" && !!inv.due_date && t >= dayAdd(inv.due_date, n) && dayAdd(inv.due_date, n) >= on;
  }
  return false;
}

async function sendOne(c: Ctx, f: Flow, inv: Inv, step: string, toOverride?: string): Promise<{ ok: boolean; error: string | null; to: string }> {
  const to = toOverride ? [toOverride] : String(inv.bill_to?.email ?? "").split(/[;,\s]+/).map(cleanAddr).filter(okAddr);
  if (!to.length) return { ok: false, error: "The invoice has no billing e-mail.", to: "" };
  if (!f.sender_account) return { ok: false, error: "The workflow has no mailbox to send from.", to: to.join(", ") };
  const ent = entityFor(c, inv.entity_id, f.entity_id);
  const bp = blueprintFor(c, f.blueprint_id);
  const design: PdfDesign = bp?.design ?? {};
  const lang = design.lang === "es" ? "es" : "en";
  const atts: Att[] = [];
  const extra = await breakdownOf(inv.id, lang);
  if (f.attach_pdf) {
    const pdfInv: PdfInvoice = { number: inv.number, issue_date: inv.issue_date, due_date: inv.due_date, tax_rate: Number(inv.tax_rate) || 0, notes: inv.notes, bill_to: inv.bill_to ?? {}, lines: await linesOf(inv.id) };
    atts.push({ name: fileName(inv, ent, lang), type: "application/pdf", bytes: await pdfFor(pdfInv, ent, design, extra) });
  }
  const { subject, html } = await mailOf(c, f, inv, ent, bp, step, extra);
  const cc = toOverride ? [] : (f.cc ?? []).map(cleanAddr).filter(okAddr);
  const r = await sendVia(f.sender_account, { to, cc, subject, html, from: f.from_address, replyTo: null, attachments: atts });
  return { ok: r.ok, error: r.error, to: to.join(", ") };
}

/** Every active workflow (of one company / one workflow): what's due goes out. */
async function runFlows(only: { tenant?: string; id?: string }): Promise<{ sent: number; failed: number; checked: number; errors: string[] }> {
  let q = admin.from("base_billing_flows").select("*").eq("status", "active").order("position").order("created_at");
  if (only.tenant) q = q.eq("tenant_id", only.tenant);
  const { data: fl } = await q;
  const flows = (fl ?? []) as Flow[];
  const out = { sent: 0, failed: 0, checked: 0, errors: [] as string[] };
  const t = today();
  const started = Date.now();
  const byTenant = new Map<string, Flow[]>();
  flows.forEach((f) => byTenant.set(f.tenant_id, [...(byTenant.get(f.tenant_id) ?? []), f]));
  for (const [tenant, tf] of byTenant) {
    if (Date.now() - started > 110_000) break;
    const oldest = tf.reduce((m, f) => ((f.activated_at ?? f.created_at) < m ? (f.activated_at ?? f.created_at) : m), tf[0].activated_at ?? tf[0].created_at);
    const { data: invs } = await (await invoiceQuery(tenant)).q
      .in("status", ["draft", "sent"]).gte("created_at", dayAdd(oldest, -400)).limit(5000);
    const list = ((invs ?? []) as Inv[]).filter(keepFor(await planOf(tenant)));
    if (!list.length) continue;
    const { data: done } = await admin.from("base_billing_flow_sends").select("invoice_id, step, status").eq("tenant_id", tenant).in("invoice_id", list.map((i) => i.id).slice(0, 4000));
    const taken = new Set<string>(), fails = new Map<string, number>();
    ((done ?? []) as any[]).forEach((r) => { const k = `${r.invoice_id}|${r.step}`; if (r.status === "sent") taken.add(k); else fails.set(k, (fails.get(k) ?? 0) + 1); });
    const c = await ctxOf(tenant);
    const flowErr = new Map<string, string | null>();
    let n = 0;
    for (const inv of list) {
      for (const f of tf) {
        const step = stepOf(f), k = `${inv.id}|${step}`;
        if (taken.has(k)) continue;
        if ((fails.get(k) ?? 0) >= 3) { taken.add(k); continue; }
        if (!fits(f, inv, t) || !inAudience(f, inv)) continue;
        taken.add(k);
        if (only.id && f.id !== only.id) continue;
        if (++n > 40 || Date.now() - started > 120_000) break;
        out.checked++;
        const r = await sendOne(c, f, inv, step).catch((e) => ({ ok: false, error: errMsg(e), to: "" }));
        await admin.from("base_billing_flow_sends").insert({ tenant_id: tenant, flow_id: f.id, invoice_id: inv.id, step, to_address: r.to || null, status: r.ok ? "sent" : "failed", error: r.ok ? null : r.error });
        if (r.ok) {
          out.sent++;
          const patch: Record<string, unknown> = {};
          if (!inv.entity_id) patch.entity_id = entityFor(c, f.entity_id)?.id ?? null;
          if (inv.status === "draft") { patch.status = "sent"; patch.sent_date = t; }
          if (patch.entity_id === null) delete patch.entity_id;
          if (Object.keys(patch).length) await admin.from("invoices").update(patch).eq("id", inv.id);
          if (!flowErr.has(f.id)) flowErr.set(f.id, null);
        } else { out.failed++; flowErr.set(f.id, `${inv.number}: ${r.error}`); out.errors.push(`${f.name} · ${inv.number}: ${r.error}`); }
      }
    }
    const now = new Date().toISOString();
    for (const f of tf) {
      if (only.id && f.id !== only.id) continue;
      const e = flowErr.get(f.id);
      await admin.from("base_billing_flows").update(e === undefined ? { last_run_at: now } : { last_run_at: now, last_error: e }).eq("id", f.id);
    }
  }
  return out;
}


/* ---------- BASE 2026-12-01 · the billing agent (SQL 177, agent.ts): data, a run, the report e-mail ---------- */
const addrOf = (a: any): string => {
  if (!a) return "";
  if (typeof a === "string") return a;
  return [[a.street, a.number ?? a.addr_number].filter(Boolean).join(" "), [a.postal_code ?? a.zip, a.city].filter(Boolean).join(" "), a.country].filter(Boolean).join(", ");
};
async function agentData(tenant: string, agent: any): Promise<{ data: AData; ctx: Ctx }> {
  const plan = await planOf(tenant);
  const keep = keepFor(plan);
  const yearAgo = dayAdd(today(), -400);
  const [{ data: dr }, { data: pa }, { data: cl }, { data: fl }, { data: acc }, c] = await Promise.all([
    (await invoiceQuery(tenant)).q.eq("status", "draft").limit(2000),
    (await invoiceQuery(tenant)).q.in("status", ["sent", "paid", "void"]).gte("issue_date", yearAgo).limit(8000),
    admin.from("clients").select("id, name, legal_name, vat_number, address, payment_days, taxed, tax_rate, contacts, company_id").eq("tenant_id", tenant).limit(5000),
    admin.from("base_billing_flows").select("id, name, trigger, status, audience, entity_id, sender_account").eq("tenant_id", tenant),
    admin.from("connected_accounts").select("id, provider, services, status").eq("tenant_id", tenant),
    ctxOf(tenant),
  ]);
  const drafts = ((dr ?? []) as Inv[]).filter(keep) as unknown as AInv[];
  // the lines of the drafts
  const lines = new Map<string, ALine[]>(drafts.map((d) => [d.id, []]));
  const ids = drafts.map((d) => d.id);
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await admin.from("invoice_lines").select("invoice_id, description, quantity, unit, unit_price, sort, product_id").in("invoice_id", ids.slice(i, i + 200)).order("sort");
    ((data ?? []) as any[]).forEach((l) => lines.get(l.invoice_id)?.push({ invoice_id: l.invoice_id, description: l.description ?? "", quantity: Number(l.quantity) || 0, unit: l.unit ?? "", unit_price: Number(l.unit_price) || 0, product_id: l.product_id ?? null }));
  }
  // BASE 2026-12-20 · the contract rule: the clients' recurring contracts, when each product was billed, product names
  const past = ((pa ?? []) as Inv[]).filter(keep) as unknown as AInv[];
  const contracts: AContract[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data } = await admin.from("client_products").select("id, client_id, product_id, recurring, status, period, billing_cycle, start_date, signing_date, term_years, auto_renew, renew_years, ends_on, price, quantity, discount_mode, discount_value, annual_increase_pct, breakdown, schedule, source_invoice_id")
      .eq("tenant_id", tenant).eq("recurring", true).range(from, from + 999);
    contracts.push(...((data ?? []) as AContract[]));
    if (!data || data.length < 1000) break;
  }
  const invById = new Map([...drafts, ...past].map((x) => [x.id, x]));
  const prodLines: AProdLine[] = [];
  if (contracts.length) {
    const all = [...invById.keys()];
    for (let i = 0; i < all.length; i += 200) {
      const { data } = await admin.from("invoice_lines").select("invoice_id, product_id").in("invoice_id", all.slice(i, i + 200)).not("product_id", "is", null);
      ((data ?? []) as any[]).forEach((l) => { const x = invById.get(l.invoice_id)!; prodLines.push({ invoice_id: l.invoice_id, client_id: x.client_id, product_id: l.product_id, issue_date: x.issue_date, status: x.status, number: x.number }); });
    }
  }
  const products = new Map<string, string>();
  const pIds = [...new Set(contracts.map((k) => k.product_id).filter(Boolean))] as string[];
  for (let i = 0; i < pIds.length; i += 200) {
    const { data } = await admin.from("products").select("id, name").in("id", pIds.slice(i, i + 200));
    ((data ?? []) as any[]).forEach((x) => products.set(x.id, x.name ?? ""));
  }
  const { data: bset } = await admin.from("base_billing_settings").select("*").eq("tenant_id", tenant).maybeSingle();
  const billContracts = !!(bset as any)?.bill_contracts;   // SQL 221: Billing bills them by itself
  // clients, with their company's data when the client has none (as Billing does)
  const cls = (cl ?? []) as any[];
  const coIds = [...new Set(cls.map((x) => x.company_id).filter(Boolean))];
  const cos: Record<string, any> = {};
  for (let i = 0; i < coIds.length; i += 200) {
    const { data } = await admin.from("companies").select("id, legal_name, vat_number, street, addr_number, postal_code, city, country, email").in("id", coIds.slice(i, i + 200));
    ((data ?? []) as any[]).forEach((x) => { cos[x.id] = x; });
  }
  const clients = new Map<string, AClient>(cls.map((x) => {
    const co = x.company_id ? cos[x.company_id] : null;
    const contacts = Array.isArray(x.contacts) ? x.contacts : [];
    const billing = contacts.find((k: any) => k?.billing) ?? contacts[0] ?? null;
    return [x.id, {
      id: x.id, name: x.name ?? "", legal_name: x.legal_name || co?.legal_name || x.name || "", vat: x.vat_number || co?.vat_number || "",
      address: addrOf(x.address) || (co ? addrOf({ street: co.street, number: co.addr_number, postal_code: co.postal_code, city: co.city, country: co.country }) : ""),
      email: billing?.email || co?.email || "", payment_days: Number(x.payment_days) || 30,
      tax_rate: x.taxed === false ? 0 : x.tax_rate != null ? Number(x.tax_rate) : 21,
    }];
  }));
  // work and shipments logged up to today and not on any invoice
  const work: AWork[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data } = await admin.from("calendar_entries").select("id, client_id, entry_date, kind, start_min, end_min, billable")
      .eq("tenant_id", tenant).in("kind", ["client_work", "shipment"]).is("invoice_id", null).not("client_id", "is", null)
      .lte("entry_date", today()).neq("status", "cancelled").order("entry_date").range(from, from + 999);
    ((data ?? []) as any[]).forEach((w) => work.push({ id: w.id, client_id: w.client_id, date: w.entry_date, kind: w.kind,
      hours: Number(w.billable) || Math.max(0, ((Number(w.end_min) || 0) - (Number(w.start_min) || 0)) / 60) }));
    if (!data || data.length < 1000) break;
  }
  const boxes = new Set(((acc ?? []) as any[]).filter((a) => ["google", "microsoft", "smtp"].includes(a.provider) && (a.services ?? []).includes("mail") && a.status !== "error").map((a) => a.id));
  const bp = blueprintFor(c, agent?.blueprint_id);
  return {
    ctx: c,
    data: {
      drafts, lines, past, clients, work, flows: (fl ?? []) as any[], contracts, prodLines, products, billContracts,
      entities: c.entities, seller: c.seller, agent: { entity_id: agent?.entity_id ?? null, sender_account: agent?.sender_account ?? null }, boxes,
      lang: bp?.design?.lang === "en" ? "en" : "es",
    },
  };
}

/** One run of a company's agent: the report is stored; with `email` it's also sent to report_to from the agent's mailbox. */
async function agentRun(tenant: string, o: { trigger: "manual" | "schedule"; email: boolean; by?: string | null; fallbackTo?: string | null }) {
  const { data: ag } = await admin.from("base_billing_agent").select("*").eq("tenant_id", tenant).maybeSingle();
  const agent = (ag ?? {}) as any;
  const started = new Date().toISOString();
  const { data: d, ctx } = await agentData(tenant, agent);
  const { items, summary } = checkAll(d, rulesOf(agent.rules), Array.isArray(agent.ignored) ? agent.ignored : [], today());
  let emailed: string[] = [], emailErr: string | null = null;
  if (o.email) {
    const to = ((agent.report_to ?? []) as string[]).map(cleanAddr).filter(okAddr);
    if (!to.length && o.fallbackTo && okAddr(o.fallbackTo)) to.push(o.fallbackTo);
    if (!agent.sender_account) emailErr = "The agent has no mailbox to send the report from.";
    else if (!to.length) emailErr = "Nobody to send the report to.";
    else {
      const ent = entityFor(ctx, agent.entity_id);
      const lang = d.lang;
      const when = new Intl.DateTimeFormat(lang === "es" ? "es-ES" : "en-GB", { dateStyle: "long", timeStyle: "short", timeZone: String(agent.schedule?.tz || "Europe/Madrid") }).format(new Date());
      const url = appUrl(agent);
      const html = reportHtml({ company: ent?.name || ent?.legal_name || "", lang, summary, items, url, when, billing: billNote(agent), acts: await actsFor(tenant, agent).catch(() => null) });
      const subject = lang === "es"
        ? `Agente de facturación · ${summary.ready} listas, ${summary.check} por revisar${summary.blocked ? `, ${summary.blocked} bloqueadas` : ""}`
        : `Billing agent · ${summary.ready} ready, ${summary.check} to review${summary.blocked ? `, ${summary.blocked} blocked` : ""}`;
      const r = await sendVia(agent.sender_account, { to, cc: [], subject, html, from: null, attachments: [] });
      if (r.ok) emailed = to; else emailErr = r.error;
    }
  }
  const { data: run } = await admin.from("base_billing_agent_runs").insert({
    tenant_id: tenant, trigger: o.trigger, started_at: started, finished_at: new Date().toISOString(), summary, items, emailed_to: emailed, email_error: emailErr, created_by: o.by ?? null,
  }).select("*").single();
  if (ag) await admin.from("base_billing_agent").update({ last_run_at: new Date().toISOString() }).eq("tenant_id", tenant);
  // only the last 60 reports are kept
  const { data: old } = await admin.from("base_billing_agent_runs").select("id").eq("tenant_id", tenant).order("started_at", { ascending: false }).range(60, 200);
  if (old?.length) await admin.from("base_billing_agent_runs").delete().in("id", (old as any[]).map((x) => x.id));
  return run;
}

/** These drafts go out now (BASE 2026-12-01 "Send invoices"; since 2026-12-02 also the agent on billing day). Each one the
 *  way its workflow would send it; one no workflow covers goes from `fb`. Sent → "sent" today, logged as its "invoice" step. */
async function sendDrafts(tenant: string, ids: string[], fb: string | null, budgetMs = 100_000): Promise<{ id: string; ok: boolean; error: string | null; to?: string; retry?: boolean }[]> {
  const [{ data: invs }, { data: fl }, { data: done }] = await Promise.all([
    (await invoiceQuery(tenant)).q.in("id", ids),
    admin.from("base_billing_flows").select("*").eq("tenant_id", tenant).eq("status", "active").order("position").order("created_at"),
    admin.from("base_billing_flow_sends").select("invoice_id").eq("tenant_id", tenant).eq("step", "invoice").eq("status", "sent").in("invoice_id", ids),
  ]);
  const flows = ((fl ?? []) as Flow[]).filter((f) => f.trigger === "billing_day" || f.trigger === "issued");
  const mailed = new Set(((done ?? []) as any[]).map((r) => r.invoice_id));
  const c = await ctxOf(tenant);
  const t = today(), started = Date.now();
  const results: { id: string; ok: boolean; error: string | null; to?: string; retry?: boolean }[] = [];
  for (const id of ids) {
    const inv = ((invs ?? []) as Inv[]).find((i) => i.id === id);
    if (!inv) { results.push({ id, ok: false, error: "Invoice not found." }); continue; }
    if (inv.status !== "draft") { results.push({ id, ok: false, error: "It isn't a draft any more." }); continue; }
    if (mailed.has(id)) { results.push({ id, ok: false, error: "It was e-mailed already." }); continue; }
    if (Date.now() - started > budgetMs) { results.push({ id, ok: false, error: "Not sent yet — try again.", retry: true }); continue; }
    const match = flows.find((f) => inAudience(f, inv)) ?? null;
    const f: Flow = match ?? {
      id: "", tenant_id: tenant, name: "", status: "active", position: 0, trigger: "issued", trigger_days: 0, audience: null,
      entity_id: null, blueprint_id: null, template_id: null, sender_account: fb, from_address: null, cc: [], attach_pdf: true,
      send_drafts: true, activated_at: null, created_at: inv.created_at,
    };
    if (!f.sender_account) { results.push({ id, ok: false, error: match ? `“${match.name}” has no mailbox.` : "No mailbox to send from." }); continue; }
    const r = await sendOne(c, f, inv, "invoice").catch((e) => ({ ok: false, error: errMsg(e), to: "" }));
    await admin.from("base_billing_flow_sends").insert({ tenant_id: tenant, flow_id: match?.id ?? null, invoice_id: inv.id, step: "invoice", to_address: r.to || null, status: r.ok ? "sent" : "failed", error: r.ok ? null : r.error });
    if (r.ok) {
      const patch: Record<string, unknown> = { status: "sent", sent_date: t };
      const ent = entityFor(c, inv.entity_id, f.entity_id);
      if (!inv.entity_id && ent?.id) patch.entity_id = ent.id;
      await admin.from("invoices").update(patch).eq("id", inv.id);
    }
    results.push({ id, ok: r.ok, error: r.ok ? null : r.error, to: r.to });
  }
  return results;
}

/* ---------- BASE 2026-12-02 · billing day and summary e-mails (SQL 178, agent.ts) — plain figures, no AI ---------- */
const tzOf = (agent: any) => String(agent?.schedule?.tz || "Europe/Madrid");
/** The date (YYYY-MM-DD) a moment falls on in the company's time zone. */
const localDay = (iso: string, tz: string) => { try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso)); } catch { return iso.slice(0, 10); } };
/** The app's address for the e-mails' links and buttons: the APP_URL secret, else where the agent was set up — never a
 *  local dev server (BASE 2026-12-20: saved from localhost:5174, every button in the e-mails pointed there). */
const appRoot = (agent: any): string | null => {
  const env = (Deno.env.get("APP_URL") ?? "").trim();
  if (env) return env.replace(/\/$/, "");
  const saved = String(agent?.schedule?.app ?? "").trim();
  return saved && !/^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(saved) ? saved.replace(/\/$/, "") : null;
};
const appUrl = (agent: any) => { const b = appRoot(agent); return b ? `${b}/billing?view=agent` : null; };
/** The next billing day, as the review e-mail mentions it. */
function billNote(agent: any): { date: string; send: string; approved: boolean } | null {
  const b = agent?.billing ?? {};
  if (!b.on || !b.next_at || !b.send || b.send === "off") return null;
  const date = localDay(String(b.next_at), tzOf(agent));
  return { date, send: String(b.send), approved: b.approved === date };
}
/** The earliest moment the cron has something to do for this agent (billing day, a summary, a billing day half sent). */
function dueOf(b: any, reports: any[]): string | null {
  const xs: number[] = [];
  if (b?.on && b.next_at) xs.push(Date.parse(b.next_at));
  if (b?.cont) xs.push(Date.now() + 5 * 60_000);
  (reports ?? []).forEach((r: any) => { if (r?.on && r.next_at) xs.push(Date.parse(r.next_at)); });
  const ok = xs.filter((x) => Number.isFinite(x));
  return ok.length ? new Date(Math.min(...ok)).toISOString() : null;
}
async function mailReport(agent: any, m: { subject: string; html: string }): Promise<string | null> {
  const to = ((agent.report_to ?? []) as string[]).map(cleanAddr).filter(okAddr);
  if (!agent.sender_account) return "The agent has no mailbox to send from.";
  if (!to.length) return "Nobody to send it to.";
  const r = await sendVia(agent.sender_account, { to, cc: [], subject: m.subject, html: m.html, from: null, attachments: [] });
  return r.ok ? null : r.error;
}

/** A summary: what was invoiced in the period and this month, the drafts and their rules, billing day, what's overdue. */
async function digestOf(tenant: string, agent: any, every: Every, preview = false): Promise<{ subject: string; html: string }> {
  const tz = tzOf(agent);
  const t = localDay(new Date().toISOString(), tz);
  const w = windowOf(every, t);
  const monthStart = `${t.slice(0, 8)}01`;
  const since = w.from < monthStart ? w.from : monthStart;
  const { data: dd, ctx } = await agentData(tenant, agent);
  const { items, summary } = checkAll(dd, rulesOf(agent.rules), Array.isArray(agent.ignored) ? agent.ignored : [], today());
  const keep = keepFor(await planOf(tenant));
  const [{ data: sr }, { data: od }] = await Promise.all([
    (await invoiceQuery(tenant)).q.in("status", ["sent", "paid"]).gte("sent_date", since).limit(5000),
    (await invoiceQuery(tenant)).q.eq("status", "sent").lt("due_date", t).limit(3000),
  ]);
  const nameOf = (i: Inv) => String(i.bill_to?.legal_name || i.bill_to?.name || (i.client_id && dd.clients.get(i.client_id)?.name) || "—");
  const day = (i: Inv) => String(i.sent_date ?? i.issue_date).slice(0, 10);
  const sentAll = ((sr ?? []) as Inv[]).filter(keep);
  const sent = sentAll.filter((i) => day(i) >= w.from && day(i) <= w.to).sort((a, b) => day(b).localeCompare(day(a)) || (Number(b.amount) || 0) - (Number(a.amount) || 0))
    .map((i) => ({ number: i.number, client: nameOf(i), amount: Number(i.amount) || 0, date: day(i) }));
  const month = sentAll.filter((i) => day(i) >= monthStart && day(i) <= t);
  const over = ((od ?? []) as Inv[]).filter(keep).map((i) => ({ number: i.number, client: nameOf(i), amount: Number(i.amount) || 0, days: Math.max(1, Math.round((Date.parse(`${t}T12:00:00Z`) - Date.parse(`${i.due_date}T12:00:00Z`)) / 864e5)) }))
    .sort((a, b) => b.amount - a.amount);
  const bill = agent?.billing ?? {};
  const bDate = bill.on && bill.next_at ? localDay(String(bill.next_at), tz) : null;
  const d: DigestData = {
    every, from: w.from, to: w.to, sent,
    month: { count: month.length, total: Math.round(month.reduce((a, i) => a + (Number(i.amount) || 0), 0) * 100) / 100 },
    drafts: summary, items,
    billing: { date: bDate, days: bDate ? Math.round((Date.parse(`${bDate}T12:00:00Z`) - Date.parse(`${t}T12:00:00Z`)) / 864e5) : null, send: String(bill.send ?? "off") },
    overdue: { count: over.length, total: Math.round(over.reduce((a, x) => a + x.amount, 0) * 100) / 100, top: over.slice(0, 5) },
  };
  const base = appBase(agent);
  if (base && !preview) for (const x of d.overdue.top) { const id = ((od ?? []) as Inv[]).find((i) => i.number === x.number)?.id; if (id) (x as any).paid = `${base}/a/${await signLink({ t: tenant, a: "paid", i: id })}`; }
  else if (preview) d.overdue.top.forEach((x) => { (x as any).paid = "#"; });
  const ent = entityFor(ctx, agent.entity_id);
  return digestHtml({ company: ent?.name || ent?.legal_name || "", lang: dd.lang, url: appUrl(agent), d });
}

/** Billing day: the drafts with nothing to review go out (by themselves, or once that date was approved).
 *  `dry`: only what would happen (the settings' preview). `more`: time ran out — the cron goes on in a few minutes. */
async function billingOf(tenant: string, agent: any, date: string, dry = false): Promise<{ out: BillingOut[]; more: boolean; send: boolean; lang: "es" | "en"; company: string; left: any }> {
  const b = agent?.billing ?? {};
  const send = b.send === "auto" || (b.send === "approve" && b.approved === date) || !!b.cont?.now;
  const { data: dd, ctx } = await agentData(tenant, agent);
  const { items, summary } = checkAll(dd, rulesOf(agent.rules), Array.isArray(agent.ignored) ? agent.ignored : [], today());
  const ids: string[] | null = Array.isArray(b.cont?.ids) ? b.cont.ids : null;
  const ready = ids ? items.filter((i) => ids.includes(i.id)) : b.send === "approve" && b.approved_scope === "all" ? items : items.filter((i) => i.level === "ready");
  const out: BillingOut[] = []; let more = false;
  if (send && dry) ready.forEach((i) => out.push({ number: i.number, client: i.client, amount: i.total, ok: true, error: null }));
  else if (send) {
    const started = Date.now();
    for (let k = 0; k < ready.length && !more; k += 25) {
      const left = 100_000 - (Date.now() - started);
      if (left < 8000) { more = true; break; }
      const rs = await sendDrafts(tenant, ready.slice(k, k + 25).map((i) => i.id), agent.sender_account ?? null, left);
      for (const r of rs) {
        if (r.retry) { more = true; continue; }
        const it = ready.find((i) => i.id === r.id)!;
        out.push({ number: it.number, client: it.client, amount: it.total, ok: r.ok, error: r.error });
      }
    }
  }
  const ent = entityFor(ctx, agent.entity_id);
  return { out, more, send, lang: dd.lang, company: ent?.name || ent?.legal_name || "", left: summary };
}

/** What agent_due does for one company: the month-end review, billing day, the summaries that are due. */
async function agentDue(a: any, now: Date): Promise<{ ok: boolean; error?: string }[]> {
  const res: { ok: boolean; error?: string }[] = [];
  const tz = tzOf(a);
  // the month-end review (SQL 177)
  if (a.next_run_at && Date.parse(a.next_run_at) <= +now) {
    await admin.from("base_billing_agent").update({ next_run_at: nextRun(a.schedule, now) }).eq("tenant_id", a.tenant_id);
    try { const r: any = await agentRun(a.tenant_id, { trigger: "schedule", email: true }); res.push({ ok: !r?.email_error, error: r?.email_error ?? undefined }); }
    catch (e) { res.push({ ok: false, error: errMsg(e) }); }
  }
  const b: any = { ...(a.billing ?? {}) };
  const reports: any[] = (Array.isArray(a.reports) ? a.reports : []).map((r: any) => ({ ...r }));
  const jobs: (() => Promise<void>)[] = [];
  // billing day (or one that ran out of time)
  if (b.cont || (b.on && b.next_at && Date.parse(b.next_at) <= +now)) {
    const date: string = b.cont?.date ?? localDay(String(b.next_at), tz);
    const prev: BillingOut[] = Array.isArray(b.cont?.out) ? b.cont.out : [];
    if (!b.cont) { b.next_at = advance(String(b.next_at), "monthly", Number(b.day) || 0, now); b.cont = { date, out: [] }; }
    jobs.push(async () => {
      try {
        const r = await billingOf(a.tenant_id, { ...a, billing: b }, date);
        const all = [...prev, ...r.out];
        if (r.more) { b.cont = { date, out: all }; return; }
        delete b.cont;
        b.last = date; b.waiting = b.send === "approve" && !r.send ? date : null;
        const acts = b.waiting ? await actsFor(a.tenant_id, a, { now: true, date }).catch(() => null) : null;
        const err = await mailReport(a, billingHtml({ company: r.company, lang: r.lang, url: appUrl(a), date, send: b.send, approved: r.send, out: all, left: r.left, acts }));
        res.push({ ok: !err, error: err ?? undefined });
      } catch (e) { delete b.cont; res.push({ ok: false, error: errMsg(e) }); }
    });
  }
  // the summaries
  for (const r of reports) {
    if (!r?.on || !r.next_at || Date.parse(r.next_at) > +now) continue;
    r.next_at = advance(String(r.next_at), r.every as Every, Number(r.day) || 0, now);
    jobs.push(async () => {
      try { const err = await mailReport(a, await digestOf(a.tenant_id, a, r.every as Every)); res.push({ ok: !err, error: err ?? undefined }); }
      catch (e) { res.push({ ok: false, error: errMsg(e) }); }
    });
  }
  if (!jobs.length) {
    await admin.from("base_billing_agent").update({ due_at: dueOf(b, reports) }).eq("tenant_id", a.tenant_id);
    return res;
  }
  // moved on first, so a failure doesn't fire every 10 minutes
  await admin.from("base_billing_agent").update({ billing: b, reports, due_at: dueOf(b, reports) }).eq("tenant_id", a.tenant_id);
  for (const j of jobs) await j();
  await admin.from("base_billing_agent").update({ billing: b, due_at: dueOf(b, reports) }).eq("tenant_id", a.tenant_id);
  return res;
}

/* ---------- BASE 2026-12-02 · the e-mails' buttons: signed links to the app's /a/<token> page → agent_link ---------- */
type LinkP = { t: string; a: "approve" | "send" | "paid"; s?: "ready" | "all"; d?: string | null; i?: string | null; x: number };
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (t: string) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((t.length + 3) % 4)), (c) => c.charCodeAt(0));
let LINK_KEY: CryptoKey | null = null;
/** The key the links are signed with: derived from the cron key (server-only), so there's no new secret to set. */
async function linkKey(): Promise<CryptoKey> {
  if (LINK_KEY) return LINK_KEY;
  const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
  const raw = String((k as any)?.key ?? "");
  if (!raw) throw new Error("The links can't be signed (no cron key).");
  LINK_KEY = await crypto.subtle.importKey("raw", new TextEncoder().encode(`base-agent-link:${raw}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return LINK_KEY;
}
const sigOf = async (body: string) => b64u(new Uint8Array(await crypto.subtle.sign("HMAC", await linkKey(), new TextEncoder().encode(body))).slice(0, 18));
async function signLink(p: Omit<LinkP, "x">, days = 21): Promise<string> {
  const body = b64u(new TextEncoder().encode(JSON.stringify({ ...p, x: Date.now() + days * 864e5 })));
  return `${body}.${await sigOf(body)}`;
}
async function readLink(tok: string): Promise<LinkP | "expired" | null> {
  const [body, sig] = String(tok || "").split(".");
  if (!body || !sig || (await sigOf(body)) !== sig) return null;
  try { const p = JSON.parse(new TextDecoder().decode(unb64u(body))); if (!p?.t || !p?.a) return null; return Date.now() > Number(p.x) ? "expired" : p; } catch { return null; }
}
const appBase = (agent: any) => appRoot(agent);
/** The four buttons for a report: approve billing day (ready / all) — when billing day waits for your approval — and send now. */
async function actsFor(tenant: string, agent: any, o: { now?: boolean; date?: string | null } = {}): Promise<Acts | null> {
  const base = appBase(agent);
  if (!base) return null;
  const u = async (p: Omit<LinkP, "x">) => `${base}/a/${await signLink(p)}`;
  const b = agent?.billing ?? {};
  const date = o.date ?? (b.on && b.send === "approve" && b.next_at ? localDay(String(b.next_at), tzOf(agent)) : null);
  return {
    date, now: !!o.now,
    approveReady: date ? await u({ t: tenant, a: "approve", s: "ready", d: date }) : null,
    approveAll: date ? await u({ t: tenant, a: "approve", s: "all", d: date }) : null,
    sendReady: o.now ? null : await u({ t: tenant, a: "send", s: "ready" }),
    sendAll: o.now ? null : await u({ t: tenant, a: "send", s: "all" }),
  };
}
/** What a link would do now (fresh figures), and whether it already happened. */
async function linkInfo(p: LinkP) {
  const { data: ag } = await admin.from("base_billing_agent").select("*").eq("tenant_id", p.t).maybeSingle();
  const agent: any = ag ?? {};
  const { data: dd, ctx } = await agentData(p.t, agent);
  const ent = entityFor(ctx, agent.entity_id);
  const company = ent?.name || ent?.legal_name || "";
  if (p.a === "paid") {
    const { data: inv } = await admin.from("invoices").select("id, number, amount, status, paid_date, client_id, bill_to").eq("id", p.i ?? "").eq("tenant_id", p.t).maybeSingle();
    if (!inv) return { lang: dd.lang, company, a: p.a, state: "gone" };
    const i: any = inv;
    return { lang: dd.lang, company, a: p.a, state: i.status === "paid" ? "done" : i.status === "sent" ? "ready" : "gone",
      invoice: { number: i.number, client: String(i.bill_to?.legal_name || i.bill_to?.name || (i.client_id && dd.clients.get(i.client_id)?.name) || "—"), amount: Number(i.amount) || 0, paid_date: i.paid_date } };
  }
  const { items, summary } = checkAll(dd, rulesOf(agent.rules), Array.isArray(agent.ignored) ? agent.ignored : [], today());
  const pool = p.s === "all" ? items : items.filter((i) => i.level === "ready");
  const b = agent.billing ?? {};
  const done = p.a === "approve" && b.approved === p.d && (b.approved_scope ?? "ready") === (p.s ?? "ready");
  return { lang: dd.lang, company, a: p.a, s: p.s ?? "ready", date: p.d ?? null, state: done ? "done" : pool.length ? "ready" : "none",
    count: pool.length, total: Math.round(pool.reduce((a, i) => a + i.total, 0) * 100) / 100, check: pool.filter((i) => i.level !== "ready").length, drafts: summary.drafts,
    waiting: p.a === "approve" && !!p.d && (b.waiting === p.d || p.d <= localDay(new Date().toISOString(), tzOf(agent))) };
}
/** Does what a link says. Sending: what fits in ~100 s goes now, the rest a few minutes later (billing.cont). */
async function linkDo(p: LinkP) {
  const { data: ag } = await admin.from("base_billing_agent").select("*").eq("tenant_id", p.t).maybeSingle();
  const agent: any = ag ?? {};
  if (p.a === "paid") {
    const { data } = await admin.from("invoices").update({ status: "paid", paid_date: localDay(new Date().toISOString(), tzOf(agent)) }).eq("id", p.i ?? "").eq("tenant_id", p.t).eq("status", "sent").select("id");
    return { ok: true, n: data?.length ?? 0 };
  }
  const b: any = { ...(agent.billing ?? {}) };
  if (p.a === "approve") {
    b.approved = p.d; b.approved_scope = p.s ?? "ready";
    const now = !!p.d && (b.waiting === p.d || p.d <= localDay(new Date().toISOString(), tzOf(agent)));
    if (now) { b.waiting = null; b.cont = { date: p.d, out: [] }; }
    await admin.from("base_billing_agent").update({ billing: b, due_at: now ? new Date().toISOString() : dueOf(b, agent.reports ?? []) }).eq("tenant_id", p.t);
    return { ok: true, now };
  }
  // send now
  const { data: dd } = await agentData(p.t, agent);
  const { items } = checkAll(dd, rulesOf(agent.rules), Array.isArray(agent.ignored) ? agent.ignored : [], today());
  const pool = p.s === "all" ? items : items.filter((i) => i.level === "ready");
  const out: BillingOut[] = []; const started = Date.now(); let left: string[] = [];
  for (let k = 0; k < pool.length; k += 25) {
    const budget = 95_000 - (Date.now() - started);
    if (budget < 8000) { left = pool.slice(k).map((i) => i.id); break; }
    const rs = await sendDrafts(p.t, pool.slice(k, k + 25).map((i) => i.id), agent.sender_account ?? null, budget);
    for (const r of rs) {
      if (r.retry) { left.push(r.id); continue; }
      const it = pool.find((i) => i.id === r.id)!;
      out.push({ number: it.number, client: it.client, amount: it.total, ok: r.ok, error: r.error });
    }
    if (left.length) { left = [...left, ...pool.slice(k + 25).map((i) => i.id)]; break; }
  }
  if (left.length) {
    b.cont = { date: localDay(new Date().toISOString(), tzOf(agent)), out, ids: left, now: true };
    await admin.from("base_billing_agent").update({ billing: b, due_at: new Date(Date.now() + 60_000).toISOString() }).eq("tenant_id", p.t);
  }
  return { ok: true, sent: out.filter((x) => x.ok).length, failed: out.filter((x) => !x.ok).map((x) => ({ number: x.number, client: x.client, error: x.error })), more: left.length,
    total: Math.round(out.filter((x) => x.ok).reduce((a, x) => a + x.amount, 0) * 100) / 100 };
}

/** BASE 2026-12-20 · a payment reminder for each of these overdue invoices: from the first active overdue workflow whose
 *  clients include it (its mailbox, company, template), else from the agent's mailbox with the standard reminder text.
 *  One a day per invoice (step "overdue:agent:<day>", the unique index on sent steps keeps it so). */
async function remindOverdue(tenant: string, ids: string[]): Promise<{ id: string; ok: boolean; error: string | null; to?: string }[]> {
  const [{ data: invs }, { data: fl }, { data: ag }] = await Promise.all([
    (await invoiceQuery(tenant)).q.in("id", ids),
    admin.from("base_billing_flows").select("*").eq("tenant_id", tenant).eq("status", "active").eq("trigger", "overdue").order("position").order("created_at"),
    admin.from("base_billing_agent").select("sender_account, entity_id, blueprint_id").eq("tenant_id", tenant).maybeSingle(),
  ]);
  const c = await ctxOf(tenant);
  const t = today(), step = `overdue:agent:${t}`;
  const { data: done } = await admin.from("base_billing_flow_sends").select("invoice_id").eq("tenant_id", tenant).eq("step", step).eq("status", "sent").in("invoice_id", ids);
  const sentToday = new Set(((done ?? []) as any[]).map((r) => r.invoice_id));
  const out: { id: string; ok: boolean; error: string | null; to?: string }[] = [];
  for (const id of ids) {
    const inv = ((invs ?? []) as Inv[]).find((i) => i.id === id);
    if (!inv) { out.push({ id, ok: false, error: "Invoice not found." }); continue; }
    if (inv.status !== "sent" || inv.paid_date) { out.push({ id, ok: false, error: "It isn't waiting for payment." }); continue; }
    if (!inv.due_date || inv.due_date >= t) { out.push({ id, ok: false, error: "It isn't overdue." }); continue; }
    if (sentToday.has(id)) { out.push({ id, ok: false, error: "A reminder went out today already." }); continue; }
    const match = ((fl ?? []) as Flow[]).find((f) => inAudience(f, inv)) ?? null;
    const a: any = ag ?? {};
    const f: Flow = match ?? {
      id: "", tenant_id: tenant, name: "", status: "active", position: 0, trigger: "overdue", trigger_days: 0, audience: null,
      entity_id: a.entity_id ?? null, blueprint_id: a.blueprint_id ?? null, template_id: null, sender_account: a.sender_account ?? null, from_address: null, cc: [], attach_pdf: true,
      send_drafts: false, activated_at: null, created_at: inv.created_at,
    };
    if (!f.sender_account) { out.push({ id, ok: false, error: match ? `“${match.name}” has no mailbox.` : "The agent has no mailbox to send from." }); continue; }
    const r = await sendOne(c, f, inv, step).catch((e) => ({ ok: false, error: errMsg(e), to: "" }));
    await admin.from("base_billing_flow_sends").insert({ tenant_id: tenant, flow_id: match?.id ?? null, invoice_id: inv.id, step, to_address: r.to || null, status: r.ok ? "sent" : "failed", error: r.ok ? null : r.error });
    out.push({ id, ok: r.ok, error: r.ok ? null : r.error, to: r.to });
  }
  return out;
}

/* ---------- requests ---------- */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const p: any = await req.json().catch(() => ({}));
    const action = String(p.action ?? "");

    if (action === "due") {
      const key = req.headers.get("x-cs-cron") ?? "";
      const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
      if (!key || !k || (k as any).key !== key) return json({ error: "Not allowed." }, 403);
      return json(await runFlows({}));
    }

    if (action === "agent_due") {
      const key = req.headers.get("x-cs-cron") ?? "";
      const { data: k } = await admin.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
      if (!key || !k || (k as any).key !== key) return json({ error: "Not allowed." }, 403);
      const now = new Date(), iso = now.toISOString();
      const { data: due } = await admin.from("base_billing_agent").select("*").eq("enabled", true).or(`next_run_at.lte.${iso},due_at.lte.${iso}`).limit(20);
      const out: { tenant: string; ok: boolean; error?: string }[] = [];
      for (const a of (due ?? []) as any[]) {
        try { (await agentDue(a, now)).forEach((r) => out.push({ tenant: a.tenant_id, ...r })); }
        catch (e) { out.push({ tenant: a.tenant_id, ok: false, error: errMsg(e) }); }
      }
      return json({ ran: out });
    }

    if (action === "agent_link") {
      const lp = await readLink(String(p.token ?? ""));
      if (lp === "expired") return json({ error: "expired" }, 410);
      if (!lp) return json({ error: "invalid" }, 400);
      return json(p.go ? await linkDo(lp) : await linkInfo(lp));
    }

    const me = await caller(req);
    if (!me) return json({ error: "Sign in first." }, 401);

    /* BASE 2026-12-02 · the e-mail a report would send now, for the agent's settings (nothing is sent) */
    if (action === "agent_preview") {
      const { data: ag } = await admin.from("base_billing_agent").select("*").eq("tenant_id", me.tenant).maybeSingle();
      const over = p.agent && typeof p.agent === "object" ? p.agent : {};
      const agent: any = { ...(ag ?? {}) };
      for (const k of ["rules", "billing", "entity_id", "blueprint_id", "schedule", "report_to"]) if (k in over) agent[k] = over[k];
      const kind = String(p.kind ?? "digest");
      if (kind === "digest") return json(await digestOf(me.tenant, agent, (["daily", "weekly", "biweekly", "monthly"].includes(p.every) ? p.every : "daily") as Every, true));
      const fake = (o: { now?: boolean; date?: string | null } = {}): Acts => {
        const b = agent.billing ?? {}; const date = o.date ?? (b.on && b.send === "approve" && b.next_at ? localDay(String(b.next_at), tz) : null);
        return { date, now: !!o.now, approveReady: date ? "#" : null, approveAll: date ? "#" : null, sendReady: o.now ? null : "#", sendAll: o.now ? null : "#" };
      };
      const tz = tzOf(agent);
      if (kind === "billing") {
        const date = agent.billing?.next_at ? localDay(String(agent.billing.next_at), tz) : today();
        const r = await billingOf(me.tenant, agent, date, true);
        return json(billingHtml({ company: r.company, lang: r.lang, url: appUrl(agent), date, send: agent.billing?.send ?? "approve", approved: r.send, out: r.out, left: r.left, acts: fake({ now: true, date }) }));
      }
      const { data: dd, ctx } = await agentData(me.tenant, agent);
      const { items, summary } = checkAll(dd, rulesOf(agent.rules), Array.isArray(agent.ignored) ? agent.ignored : [], today());
      const ent = entityFor(ctx, agent.entity_id);
      const when = new Intl.DateTimeFormat(dd.lang === "es" ? "es-ES" : "en-GB", { dateStyle: "long", timeStyle: "short", timeZone: tz }).format(new Date());
      const html = reportHtml({ company: ent?.name || ent?.legal_name || "", lang: dd.lang, summary, items, url: appUrl(agent), when, billing: billNote(agent), acts: fake() });
      const subject = dd.lang === "es" ? `Agente de facturación · ${summary.ready} listas, ${summary.check} por revisar${summary.blocked ? `, ${summary.blocked} bloqueadas` : ""}`
        : `Billing agent · ${summary.ready} ready, ${summary.check} to review${summary.blocked ? `, ${summary.blocked} blocked` : ""}`;
      return json({ subject, html });
    }

    /* BASE 2026-12-20 · Collections: payment reminders for overdue invoices, now (the user picked them in the agent) */
    if (action === "agent_remind") {
      const ids: string[] = (Array.isArray(p.ids) ? p.ids : []).map(String).filter(Boolean).slice(0, 25);
      if (!ids.length) return json({ results: [] });
      return json({ results: await remindOverdue(me.tenant, ids) });
    }

    if (action === "agent_run") {
      const run = await agentRun(me.tenant, { trigger: "manual", email: !!p.email, by: me.id, fallbackTo: me.email });
      return json({ run });
    }

    if (action === "run") {
      const { data: f } = await admin.from("base_billing_flows").select("id, tenant_id, status").eq("id", p.id).maybeSingle();
      if (!f || (f as any).tenant_id !== me.tenant) return json({ error: "Workflow not found." }, 404);
      if ((f as any).status !== "active") return json({ error: "Switch the workflow on first." }, 400);
      return json(await runFlows({ tenant: me.tenant, id: (f as any).id }));
    }

    /* BASE 2026-12-01 · "Send invoices" in To invoice: these drafts go out now, in one go. Each one the way its workflow
       would send it (the first active billing-day / issued workflow whose clients include it: company, mailbox, e-mail, PDF);
       a draft no workflow covers goes from `sender_account` (a mailbox of this company) with the default company and blueprint.
       Sent → the invoice becomes "sent" (sent today) and the e-mail is logged as its "invoice" step, so no workflow sends it again. */
    if (action === "send") {
      const ids: string[] = (Array.isArray(p.ids) ? p.ids : []).map(String).filter(Boolean).slice(0, 25);
      if (!ids.length) return json({ results: [] });
      const fb = p.sender_account ? String(p.sender_account) : null;
      if (fb) {
        const { data: a } = await admin.from("connected_accounts").select("id, tenant_id").eq("id", fb).maybeSingle();
        if (!a || (a as any).tenant_id !== me.tenant) return json({ error: "That mailbox isn't one of this company's." }, 400);
      }
      return json({ results: await sendDrafts(me.tenant, ids, fb) });
    }

    if (action === "pdf") {
      const c = await ctxOf(me.tenant);
      let flow: any = null;
      if (p.flowId) { const { data } = await admin.from("base_billing_flows").select("*").eq("id", p.flowId).eq("tenant_id", me.tenant).maybeSingle(); flow = data; }
      let inv: PdfInvoice = SAMPLE, invEnt: string | null = null;
      if (p.invoiceId) {
        const { data } = await admin.from("invoices").select(INV_COLS).eq("id", p.invoiceId).eq("tenant_id", me.tenant).maybeSingle();
        if (!data) return json({ error: "Invoice not found." }, 404);
        const r = data as Inv; invEnt = r.entity_id;
        inv = { number: r.number, issue_date: r.issue_date, due_date: r.due_date, tax_rate: Number(r.tax_rate) || 0, notes: r.notes, bill_to: r.bill_to ?? {}, lines: await linesOf(r.id) };
      }
      const ent = p.entity && typeof p.entity === "object" ? p.entity : entityFor(c, p.entityId, invEnt, flow?.entity_id);
      const design: PdfDesign = p.design && typeof p.design === "object" ? p.design : (blueprintFor(c, p.blueprintId ?? flow?.blueprint_id)?.design ?? {});
      const bytes = await pdfFor(inv, ent, design, await breakdownOf(p.invoiceId ?? null, design.lang === "es" ? "es" : "en"));
      return json({ pdf: b64bytes(bytes), name: fileName(inv, ent, design.lang === "es" ? "es" : "en") });
    }

    if (action === "test") {
      const { data: f } = await admin.from("base_billing_flows").select("*").eq("id", p.flowId).eq("tenant_id", me.tenant).maybeSingle();
      if (!f) return json({ error: "Save the workflow first." }, 404);
      if (!okAddr(me.email)) return json({ error: "Your sign-in has no e-mail to send the test to." }, 400);
      const c = await ctxOf(me.tenant);
      let inv: Inv | null = null;
      if (p.invoiceId) { const { data } = await admin.from("invoices").select(INV_COLS).eq("id", p.invoiceId).eq("tenant_id", me.tenant).maybeSingle(); inv = data as Inv; }
      if (!inv) {
        const { data } = await (await invoiceQuery(me.tenant)).q.neq("status", "void").order("created_at", { ascending: false }).limit(200);
        const xs = ((data ?? []) as Inv[]).filter(keepFor(await planOf(me.tenant)));
        inv = xs.find((x) => inAudience(f as Flow, x)) ?? xs[0] ?? null;
      }
      if (!inv) return json({ error: "There's no invoice to try it with yet." }, 400);
      const r = await sendOne(c, f as Flow, inv, stepOf(f as Flow), me.email);
      return json({ ok: r.ok, error: r.error, to: me.email, number: inv.number });
    }

    return json({ error: `Unknown action "${action}".` }, 400);
  } catch (e) {
    return json({ error: errMsg(e) }, 500);
  }
});
