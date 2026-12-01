/* =====================================================================
   BASE · Billing › Workflows — data (SQL 156) and the "billing-flows"
   edge function (the PDF and the sending).
   ===================================================================== */
import { supabase } from "../../../../components/api/supabase";

export type FlowTrigger = "billing_day" | "issued" | "before_due" | "overdue";
export type AudMode = "all" | "only" | "except";
export interface BillFlow {
  id: string; name: string; status: "draft" | "active" | "paused"; position: number;
  trigger: FlowTrigger; trigger_days: number;
  audience: { mode: AudMode; client_ids: string[] };
  entity_id: string | null; blueprint_id: string | null; template_id: string | null;
  sender_account: string | null; from_address: string | null; cc: string[];
  attach_pdf: boolean; send_drafts: boolean;
  activated_at: string | null; last_run_at: string | null; last_error: string | null;
  created_at: string; updated_at: string;
}
export interface PdfDesign {
  layout: "classic" | "band" | "minimal"; accent: string; lang: "en" | "es"; title: string; font: "sans" | "serif" | "geometric";
  show_logo: boolean; show_due: boolean; show_contact: boolean; notes: string; pay_text: string; footer: string;
  /** BASE 2026-11-30 · the e-mail: plain text, or "styled" (a branded card built from `mail_text`; the HTML goes in email_body). */
  mail_style?: "plain" | "styled";
  /** The message as written, when styled (email_body then holds the HTML made from it). */
  mail_text?: string;
  /** Styled: a box with the invoice number, total and due date under the message. */
  mail_summary?: boolean;
  /** BASE 2026-11-30 · pictures. A banner across the top (data: URL, or https), its height in pt, whether it's dark (white text
   *  on it) or light, and which library banner it is ("custom" = their own). A logo of this blueprint's own (else the company's). */
  header_image?: string;
  header_h?: number;
  header_tone?: "dark" | "light";
  header_key?: string;
  logo_image?: string;
  /** BASE 2026-11-30 · the finer look (billing-flows draws it): a deep second colour (band / solid table head / total pill), a
   *  highlight colour, the band's fill, the key figures (strip or cards), the table head, the total, a circle on the band. */
  dark?: string;
  accent2?: string;
  band_fill?: "accent" | "dark";
  summary?: "auto" | "none" | "strip" | "cards";
  table_head?: "auto" | "line" | "tint" | "solid";
  total_style?: "text" | "pill";
  decor?: "none" | "circle";
  /** How to pay: "box" (default) beside the totals, or "text", a line under the notes. */
  pay_style?: "box" | "text";
}
export interface Blueprint { id: string; name: string; design: PdfDesign; email_subject: string; email_body: string; is_default: boolean; updated_at: string }
export interface Entity {
  id: string; name: string; legal_name: string; tax_id: string; street: string; postal_code: string; city: string; province: string;
  country: string; email: string; phone: string; website: string; iban: string; logo_url: string; color: string; is_default: boolean;
}
export interface FlowSend { id: string; flow_id: string | null; invoice_id: string; step: string; to_address: string | null; status: "sent" | "failed"; error: string | null; created_at: string }
export interface MkTpl { id: string; name: string; subject: string }

export const DESIGN_DEFAULT: PdfDesign = {
  layout: "classic", accent: "#0a6f4d", lang: "es", title: "", font: "sans", show_logo: true, show_due: true, show_contact: true,
  notes: "", pay_text: "", footer: "",
};
export const ENTITY_EMPTY: Omit<Entity, "id"> = {
  name: "", legal_name: "", tax_id: "", street: "", postal_code: "", city: "", province: "", country: "ES",
  email: "", phone: "", website: "", iban: "", logo_url: "", color: "", is_default: false,
};
export const flowEmpty = (position: number): Omit<BillFlow, "id" | "created_at" | "updated_at"> => ({
  name: "", status: "draft", position, trigger: "billing_day", trigger_days: 3, audience: { mode: "all", client_ids: [] },
  entity_id: null, blueprint_id: null, template_id: null, sender_account: null, from_address: null, cc: [],
  attach_pdf: true, send_drafts: true, activated_at: null, last_run_at: null, last_error: null,
});
export const TRIGGER_LABEL: Record<FlowTrigger, string> = {
  billing_day: "On the billing day", issued: "When an invoice is sent", before_due: "Before it's due", overdue: "When it's overdue",
};
export const triggerText = (f: Pick<BillFlow, "trigger" | "trigger_days" | "send_drafts">) =>
  f.trigger === "before_due" ? `${f.trigger_days} day${f.trigger_days === 1 ? "" : "s"} before it's due`
  : f.trigger === "overdue" ? (f.trigger_days ? `${f.trigger_days} day${f.trigger_days === 1 ? "" : "s"} overdue` : "The day it's overdue")
  : f.trigger === "billing_day" ? (f.send_drafts ? "On the billing day" : "On the billing day · once reviewed")
  : "When an invoice is sent";
/* BASE 2026-11-30: the same variables in the invoice texts (note, how to pay, footer) and in the e-mail — the billing-flows
   function fills them; the breakdowns come from what was logged in the Calendar on that invoice (hours, products). */
export interface VarDef { key: string; label: string; hint: string }
export const VAR_GROUPS: { k: string; label: string; vars: VarDef[] }[] = [
  { k: "invoice", label: "Invoice", vars: [
    { key: "invoice_number", label: "Invoice no.", hint: "2026-0042" }, { key: "invoice_total", label: "Total", hint: "With tax" },
    { key: "issue_date", label: "Issue date", hint: "" }, { key: "due_date", label: "Due date", hint: "" }, { key: "period", label: "Period", hint: "Month billed" },
  ] },
  { k: "client", label: "Client", vars: [
    { key: "client", label: "Client", hint: "Its name" }, { key: "first_name", label: "First name", hint: "Of the billing contact" },
  ] },
  { k: "company", label: "Your company", vars: [
    { key: "issuer", label: "Company", hint: "The issuing company" }, { key: "iban", label: "IBAN", hint: "" },
    { key: "issuer_email", label: "Company e-mail", hint: "" }, { key: "issuer_phone", label: "Company phone", hint: "" }, { key: "issuer_website", label: "Website", hint: "" },
  ] },
  { k: "services", label: "Services", vars: [
    { key: "hours_total", label: "Hours", hint: "All the hours on it" }, { key: "services", label: "Services", hint: "Which services" },
    { key: "work_days", label: "Days worked", hint: "e.g. 3, 4 and 10 Nov" }, { key: "work_breakdown", label: "Hours breakdown", hint: "A line per service: hours and days" },
  ] },
  { k: "products", label: "Products", vars: [
    { key: "units_total", label: "Units", hint: "All the units on it" }, { key: "products", label: "Products", hint: "Which products" },
    { key: "shipped_dates", label: "Shipped on", hint: "Days they left" }, { key: "delivered_dates", label: "Delivered on", hint: "Days they arrived" },
    { key: "products_breakdown", label: "Products breakdown", hint: "A line per product: sent and delivered" },
  ] },
  { k: "all", label: "Everything", vars: [{ key: "breakdown", label: "Full breakdown", hint: "Hours and products, a line each" }] },
];
export const MAIL_VARS: { key: string; label: string }[] = VAR_GROUPS.flatMap((g) => g.vars.map((v) => ({ key: v.key, label: v.label })));

/** Ready-made sentences that explain an invoice, for the note and the e-mail. */
export const QUICK_TEXTS: Record<"en" | "es", { k: string; label: string; text: string }[]> = {
  es: [
    { k: "hours", label: "Explain the hours", text: "Esta factura corresponde a {{hours_total}} de trabajo en {{services}}, los días {{work_days}}:\n{{work_breakdown}}" },
    { k: "products", label: "Explain the products", text: "Esta factura corresponde a {{units_total}} de {{products}}, enviados el {{shipped_dates}} y entregados el {{delivered_dates}}:\n{{products_breakdown}}" },
    { k: "all", label: "Everything on it", text: "Detalle de lo facturado:\n{{breakdown}}" },
  ],
  en: [
    { k: "hours", label: "Explain the hours", text: "This invoice covers {{hours_total}} of work on {{services}}, on {{work_days}}:\n{{work_breakdown}}" },
    { k: "products", label: "Explain the products", text: "This invoice covers {{units_total}} of {{products}}, shipped on {{shipped_dates}} and delivered on {{delivered_dates}}:\n{{products_breakdown}}" },
    { k: "all", label: "Everything on it", text: "What this invoice is for:\n{{breakdown}}" },
  ],
};

/** Ready-made "How to pay" and footer (legal) lines — edit the [bracketed] bits. */
export const QUICK_PAY: Record<"en" | "es", { k: string; label: string; text: string }[]> = {
  es: [
    { k: "transfer", label: "Bank transfer", text: "Pago por transferencia a IBAN {{iban}} indicando la factura {{invoice_number}}." },
    { k: "due", label: "Before the due date", text: "Pagar antes del {{due_date}} a IBAN {{iban}} · Ref. {{invoice_number}}" },
    { k: "debit", label: "Direct debit", text: "Se cargará por domiciliación bancaria en su cuenta el {{due_date}}." },
    { k: "card", label: "Card or transfer", text: "Puede pagar con tarjeta o por transferencia a IBAN {{iban}}. Dudas: {{issuer_email}}" },
  ],
  en: [
    { k: "transfer", label: "Bank transfer", text: "Pay by bank transfer to IBAN {{iban}}, quoting invoice {{invoice_number}}." },
    { k: "due", label: "Before the due date", text: "Please pay by {{due_date}} to IBAN {{iban}} · Ref. {{invoice_number}}" },
    { k: "debit", label: "Direct debit", text: "This amount will be collected from your account by direct debit on {{due_date}}." },
    { k: "card", label: "Card or transfer", text: "Pay by card or by transfer to IBAN {{iban}}. Questions: {{issuer_email}}" },
  ],
};
export const QUICK_LEGAL: Record<"en" | "es", { k: string; label: string; text: string }[]> = {
  es: [
    { k: "registry", label: "Company register", text: "{{issuer}} · Inscrita en el Registro Mercantil de [ciudad], Tomo [ ], Folio [ ], Hoja [ ]." },
    { k: "gdpr", label: "Data protection", text: "{{issuer}} trata sus datos para gestionar la facturación. Puede ejercer sus derechos en {{issuer_email}}." },
    { k: "late", label: "Late payment", text: "Los pagos fuera de plazo devengarán los intereses de demora de la Ley 3/2004." },
    { k: "reverse", label: "Reverse charge", text: "Inversión del sujeto pasivo (art. 84.Uno.2º Ley 37/1992)." },
    { k: "exempt", label: "VAT exempt", text: "Operación exenta de IVA (art. 20 Ley 37/1992)." },
  ],
  en: [
    { k: "registry", label: "Company register", text: "{{issuer}} · Registered in [city], company number [ ]." },
    { k: "gdpr", label: "Data protection", text: "{{issuer}} processes your data to manage billing. Exercise your rights at {{issuer_email}}." },
    { k: "late", label: "Late payment", text: "Late payments accrue statutory interest." },
    { k: "reverse", label: "Reverse charge", text: "Reverse charge — VAT to be accounted for by the recipient." },
    { k: "exempt", label: "VAT exempt", text: "VAT exempt supply." },
  ],
};

/** What the variables read as on the sample invoice (the preview; the function's own sample matches). */
export function sampleVars(lang: "en" | "es", ent: Partial<Entity> | null): Record<string, string> {
  const es = lang === "es";
  const y = new Date().getFullYear();
  const day = (n: number) => { const d = new Date(Date.now() + n * 86400000); const m = d.getMonth(); return `${d.getDate()} ${(es ? ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"] : ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"])[m]} ${d.getFullYear()}`; };
  const issuer = ent?.name || ent?.legal_name || (es ? "Tu empresa" : "Your company");
  return {
    invoice_number: `${y}-0042`, number: `${y}-0042`, invoice_total: es ? "6.234,53 €" : "€6,234.53", total: es ? "6.234,53 €" : "€6,234.53",
    issue_date: day(0), due_date: day(30), period: new Date().toLocaleDateString(es ? "es-ES" : "en-GB", { month: "long", year: "numeric" }),
    client: "Sample Client S.L.", first_name: "Ana", company: issuer,
    issuer, iban: ent?.iban || "ES12 3456 7890 1234 5678 9012", issuer_email: ent?.email || "billing@yourcompany.com",
    issuer_phone: ent?.phone || "+34 910 000 000", issuer_website: ent?.website || "yourcompany.com",
    hours_total: es ? "46,5 h" : "46.5 h", work_days: es ? "3, 4, 10, 17 y 24 nov" : "3, 4, 10, 17 and 24 Nov",
    services: es ? "Implantación, Soporte" : "Implementation, Support",
    work_breakdown: es ? "• Implantación — 38 h · 3, 4, 10 y 17 nov\n• Soporte — 8,5 h · 24 nov" : "• Implementation — 38 h · 3, 4, 10 and 17 Nov\n• Support — 8.5 h · 24 Nov",
    units_total: es ? "4 uds." : "4 units", products: "Brazo Welcome Kit, Scan Supplies Pack",
    shipped_dates: es ? "5 y 12 nov" : "5 and 12 Nov", delivered_dates: es ? "7 y 14 nov" : "7 and 14 Nov",
    products_breakdown: es ? "• 3 × Brazo Welcome Kit — enviado 5 nov · entregado 7 nov\n• 1 × Scan Supplies Pack — enviado 12 nov · entregado 14 nov"
      : "• 3 × Brazo Welcome Kit — sent 5 Nov · delivered 7 Nov\n• 1 × Scan Supplies Pack — sent 12 Nov · delivered 14 Nov",
    get breakdown() { return [this.work_breakdown, this.products_breakdown].join("\n"); },
  } as Record<string, string>;
}

const escH = (v: string) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** The styled e-mail: a branded card (the {{fields}} stay in it — the function fills them when it sends). Table layout and
 *  inline styles only, so Gmail and Outlook show it as drawn. */
export function styledMailHtml(text: string, o: { accent: string; lang: "en" | "es"; summary: boolean; head?: string; hi?: string }): string {
  const ok = (c?: string) => !!c && /^#[0-9a-f]{6}$/i.test(c);
  const ac = ok(o.accent) ? o.accent : "#0a6f4d";
  // BASE 2026-11-30 · the header in the blueprint's band colour (deep when the band is), the total in its highlight
  const lum = (c: string) => { const n = parseInt(c.slice(1), 16); return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
  const head = ok(o.head) ? o.head! : ac, light = lum(head) >= 0.58;
  // the total sits on a pale box: a light highlight (lime…) would vanish there, so then it takes the header's (or main) colour
  const tot = ok(o.hi) && lum(o.hi!) < 0.58 ? o.hi! : !light ? head : ac;
  const hc = light ? "#101a15" : "#ffffff", hs = light ? "rgba(16,26,21,.7)" : "rgba(255,255,255,.8)";
  const es = o.lang === "es";
  const paras = String(text ?? "").trim().split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${escH(p).replace(/\n/g, "<br>")}</p>`).join("");
  const cell = (k: string, v: string, right = false) => `<td style="padding:14px 18px;${right ? "text-align:right;" : ""}"><div style="font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#7b8a83;font-weight:700">${k}</div><div style="margin-top:4px;font-size:16px;font-weight:700;color:#101a15">${v}</div></td>`;
  const summary = o.summary
    ? `<tr><td style="padding:4px 32px 26px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;background:#f3f7f5;border-radius:14px;border:1px solid #e3ebe7"><tr>${cell(es ? "Factura" : "Invoice", "{{invoice_number}}")}${cell(es ? "Vence" : "Due", "{{due_date}}")}${cell("Total", `<span style="color:${tot}">{{invoice_total}}</span>`, true)}</tr></table></td></tr>`
    : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f4f2;padding:28px 12px"><tr><td align="center">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #e3ebe7;font-family:Arial,Helvetica,sans-serif">`
    + `<tr><td style="background:${head};padding:22px 32px"><div style="font-size:18px;font-weight:700;color:${hc}">{{issuer}}</div><div style="margin-top:2px;font-size:12.5px;color:${hs}">${es ? "Factura" : "Invoice"} {{invoice_number}}</div></td></tr>`
    + `<tr><td style="padding:28px 32px 12px;font-size:14.5px;line-height:1.65;color:#1b2420">${paras}</td></tr>`
    + summary
    + `<tr><td style="padding:16px 32px 20px;border-top:1px solid #edf1ef;font-size:12px;line-height:1.6;color:#7b8a83">{{issuer}} · {{issuer_email}} · {{issuer_phone}}<br>${es ? "La factura va adjunta en PDF." : "The invoice is attached as a PDF."}</td></tr>`
    + `</table></td></tr></table>`;
}
/** The styled e-mail's colours from a blueprint: header = the band's colour, total = the highlight. */
export const mailLook = (d: PdfDesign) => {
  const deep = /^#[0-9a-f]{6}$/i.test(d.dark ?? "") ? d.dark! : (() => {
    const m = /^#?([0-9a-f]{6})$/i.exec(d.accent || ""); if (!m) return d.accent;
    const v = parseInt(m[1], 16); return `#${[(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => Math.round(c * 0.38).toString(16).padStart(2, "0")).join("")}`;
  })();
  return { accent: d.accent, head: d.layout === "band" && d.band_fill === "dark" ? deep : d.accent, hi: d.accent2 || undefined };
};
/** Fills {{fields}} for the preview (values escaped; their line breaks kept). */
export function fillSample(tpl: string, v: Record<string, string>, html: boolean): string {
  return String(tpl ?? "").replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, k: string) => {
    const x = v[k.toLowerCase()] ?? "";
    return html ? escH(x).replace(/\n/g, "<br>") : x;
  });
}
export const DEFAULT_MAIL = {
  en: { subject: "Invoice {{invoice_number}} from {{issuer}}", body: "Hello {{first_name}},\n\nPlease find attached invoice {{invoice_number}} for {{invoice_total}}, due on {{due_date}}.\n\nThank you,\n{{issuer}}" },
  es: { subject: "Factura {{invoice_number}} de {{issuer}}", body: "Hola {{first_name}},\n\nTe adjuntamos la factura {{invoice_number}} por {{invoice_total}}, con vencimiento el {{due_date}}.\n\nGracias,\n{{issuer}}" },
};

const NEEDS = "Billing workflows need src/base/sql/156_base_billing_flows.sql in Supabase.";
const fail = (m: string) => new Error(/does not exist|schema cache|relation/i.test(m) ? NEEDS : m);
export const needsSql = (e: unknown) => String((e as Error)?.message ?? e) === NEEDS;

const toFlow = (r: any): BillFlow => ({
  ...r, trigger_days: Number(r.trigger_days) || 0, cc: r.cc ?? [],
  audience: { mode: r.audience?.mode === "only" || r.audience?.mode === "except" ? r.audience.mode : "all", client_ids: Array.isArray(r.audience?.client_ids) ? r.audience.client_ids : [] },
});
const toBp = (r: any): Blueprint => ({ ...r, design: { ...DESIGN_DEFAULT, ...(r.design ?? {}) } });

export async function loadFlowsAll(): Promise<{ flows: BillFlow[]; blueprints: Blueprint[]; entities: Entity[]; sends: FlowSend[] }> {
  const [f, b, e, s] = await Promise.all([
    supabase.from("base_billing_flows").select("*").order("position").order("created_at"),
    supabase.from("base_billing_blueprints").select("*").order("created_at"),
    supabase.from("base_billing_entities").select("*").order("created_at"),
    supabase.from("base_billing_flow_sends").select("id, flow_id, invoice_id, step, to_address, status, error, created_at").order("created_at", { ascending: false }).limit(300),
  ]);
  const err = f.error || b.error || e.error;
  if (err) throw fail(err.message);
  return { flows: (f.data ?? []).map(toFlow), blueprints: (b.data ?? []).map(toBp), entities: (e.data ?? []) as Entity[], sends: (s.data ?? []) as FlowSend[] };
}
export async function loadMkTemplates(): Promise<MkTpl[]> {
  const { data } = await supabase.from("mk_templates").select("id, name, subject").order("name");
  return (data ?? []) as MkTpl[];
}

async function upsert<T extends { id?: string | null }>(table: string, row: T): Promise<any> {
  const { id, ...rest } = row as any;
  const body = { ...rest, updated_at: new Date().toISOString() };
  const res = id ? await supabase.from(table).update(body).eq("id", id).select("*").single() : await supabase.from(table).insert(body).select("*").single();
  if (res.error) throw fail(res.error.message);
  return res.data;
}
export async function saveFlow(f: Partial<BillFlow> & { id?: string | null }): Promise<BillFlow> {
  const row: any = { ...f };
  delete row.created_at; delete row.last_run_at; delete row.last_error;
  return toFlow(await upsert("base_billing_flows", row));
}
export async function saveBlueprint(b: Partial<Blueprint> & { id?: string | null }): Promise<Blueprint> {
  const row: any = { ...b }; delete row.updated_at;
  return toBp(await upsert("base_billing_blueprints", row));
}
export async function saveEntity(e: Partial<Entity> & { id?: string | null }): Promise<Entity> {
  return (await upsert("base_billing_entities", e)) as Entity;
}
/** Only one default: the others lose it. */
export async function makeDefault(table: "base_billing_entities" | "base_billing_blueprints", id: string) {
  await supabase.from(table).update({ is_default: false }).neq("id", id);
  const { error } = await supabase.from(table).update({ is_default: true }).eq("id", id);
  if (error) throw fail(error.message);
}
export async function removeRow(table: "base_billing_flows" | "base_billing_blueprints" | "base_billing_entities", id: string) {
  const { error } = await supabase.from(table).delete().eq("id", id);
  if (error) throw fail(error.message);
}
export async function reorderFlows(ids: string[]) {
  await Promise.all(ids.map((id, i) => supabase.from("base_billing_flows").update({ position: i }).eq("id", id)));
}

/* ---------- the edge function ---------- */
async function fn(action: string, payload: object): Promise<any> {
  const { data, error } = await supabase.functions.invoke("billing-flows", { body: { action, ...payload } });
  if (!error) return data ?? {};
  try { const b = await (error as any).context?.json?.(); if (b?.error) return b; } catch { /* not JSON */ }
  const m = String((error as any)?.message ?? error);
  return { error: /Failed to send|fetch|404|not found/i.test(m) ? "The billing workflows service isn't reachable yet." : m };
}
/** BASE 2026-12-01 · "Send invoices" (To invoice): e-mail these drafts now, each the way its workflow would (company, mailbox,
 *  e-mail, PDF); a draft no workflow covers goes from `senderAccount`. Sent ones become "sent". At most 25 per call. */
export interface SendResult { id: string; ok: boolean; error: string | null; to?: string; retry?: boolean }
export async function sendDrafts(ids: string[], senderAccount: string | null): Promise<{ results: SendResult[] } | { error: string }> {
  const r = await fn("send", { ids: ids.slice(0, 25), sender_account: senderAccount });
  return r?.error ? { error: String(r.error) } : { results: (r.results ?? []) as SendResult[] };
}
/** The invoice as the client gets it (a sample invoice when none is given). */
export async function pdfOf(o: { invoiceId?: string; design?: PdfDesign; entity?: Partial<Entity> | null; entityId?: string | null; blueprintId?: string | null; flowId?: string }): Promise<{ url: string; name: string; bytes: Uint8Array } | { error: string }> {
  const r = await fn("pdf", o);
  if (!r?.pdf) return { error: String(r?.error ?? "Couldn't make the PDF.") };
  const bin = atob(r.pdf); const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return { url: URL.createObjectURL(new Blob([b], { type: "application/pdf" })), name: String(r.name ?? "invoice.pdf"), bytes: b };
}
export async function runFlow(id: string): Promise<{ sent: number; failed: number; errors: string[] } | { error: string }> {
  const r = await fn("run", { id });
  return r?.error ? { error: String(r.error) } : { sent: Number(r.sent) || 0, failed: Number(r.failed) || 0, errors: r.errors ?? [] };
}
export async function testFlow(flowId: string): Promise<{ ok: boolean; error: string | null; to?: string; number?: string }> {
  const r = await fn("test", { flowId });
  return { ok: !!r?.ok, error: r?.ok ? null : String(r?.error ?? "Couldn't send the test."), to: r?.to, number: r?.number };
}
