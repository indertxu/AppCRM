import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { initWasm, Resvg } from "npm:@resvg/resvg-wasm@2.6.2";

/* =====================================================================
   ai-gateway — BASE · the one door to Claude for the app's AI features (sql 169).
   Source: supabase/functions/ai-gateway/index.ts (made by the Base chat).

   Every call: who is asking → may their company use AI now (ai_allowance(): switched on by the
   superadmin, under its monthly € limit) → Claude → the tokens written to platform_ai_usage
   (priced in € by the database), even when the answer failed.

   POST { action: "status" }                 → { allowance, has_key, model }      anyone signed in
   POST { action: "test" }                   → { ok, model, ms, error? }          superadmin: a tiny call to check the key
   POST { action: "blueprint_improve", current, company, instructions, files[] }
                                             → { observations, faithful, fresh, model }   Billing › blueprint "Improve with AI"
   POST { action: "invoice_review", invoices[], lang, issuer }
                                             → { summary, invoices[{ id, verdict, findings[{ text, fix? }] }], model }   Billing › To invoice › Send invoices
   POST { action: "rec_prepare" } + header x-cs-cron (pg_cron, SQL 183)  → writes the next send of every AI series due within 3 h
   POST { action: "mk_brain", mode: "explain" | "plan", data, brief?, make?, use_history?, lang }
                                             → explain: { headline, wins[], flops[], next[], watch[] } · plan: { plan }   Marketing › E-mail › Clickstein
   POST { action: "mail_turn", seller, campaign, lead, sent, thread, turns } + x-cs-cron (marketing-hub mail_due, SQL 214)
                                             → { action, paragraphs, intent, why }   Maya answers replies until the demo
   POST { action: "li_turn", stage, network, lead, seller, history, settings } + x-cs-cron (edge function maya-linkedin, SQL 213/217)
                                             → { action, text, intent, consent, email, consent_quote, goal_met, why }   Maya › Messages (any network, any goal)
   POST { action: "dm_find", tenant, user, networks, people[], free? } + x-cs-cron (maya-linkedin, SQL 217)
                                             → { matches[{ key, network, url, conf, why }], found[{ network, url, name, … }], searches }
   POST { action: "dm_goals", networks? }   → { ideas[{ key, label, why, ask, success, networks }] }   Maya › Messages: goals Maya proposes
   POST { action: "mk_agent", mode: "study" | "ask", data, question?, lang }
                                             → study: { headline, wins[], flops[], watch[], changes[], moves[] } · ask: { answer, moves[] }   ENTERPRISE Marketing › Maya
   More actions (the features) are added here, each with its own prompt built on the server.

   Secrets: ANTHROPIC_API_KEY (required), AI_MODEL (optional, else ai_platform.default_model).
   ===================================================================== */

const URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });

interface Spend { model: string; input: number; output: number; eur?: number }
const spend = (meter: Spend[], out: any, model: string) => {
  const u = out?.usage;
  if (!u) return;
  meter.push({
    model: String(out?.model ?? model),
    // cached prompt tokens counted at what they cost (write 1.25×, read 0.1×), so the € in platform_ai_usage stays true
    input: Math.round((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) * 1.25 + (u.cache_read_input_tokens ?? 0) * 0.1),
    output: u.output_tokens ?? 0,
  });
};

/** One request to Claude (retries on 429 / 5xx — every attempt is metered). */
async function claude(meter: Spend[], body: Record<string, unknown>): Promise<any> {
  let last = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
    });
    if (r.status === 429 || r.status >= 500) {
      last = `${r.status} ${await r.text().catch(() => "")}`.slice(0, 300);
      await new Promise((ok) => setTimeout(ok, Math.min(Number(r.headers.get("retry-after")) * 1000 || 1500 * 2 ** attempt, 12000)));
      continue;
    }
    const out = await r.json().catch(() => null);
    spend(meter, out, String(body.model));
    if (!r.ok) throw new Error(out?.error?.message ?? `Anthropic API ${r.status}`);
    return out;
  }
  throw new Error(last || "Claude did not answer.");
}

/* ---------------------------------------------------------------------
   Feature: invoice_blueprint — Billing › Workflows › blueprint editor › "Improve with AI".
   In: what the company has set up (layout, look, texts, e-mail), what it asks for, and optionally
   pictures / a PDF of an invoice of its own. Out: two blueprints the app's PDF can draw —
   "faithful" (keeps what they chose, improves it) and "fresh" (free).
   --------------------------------------------------------------------- */
// Cost (asked by the user: as cheap as it can be): Haiku 5.5 by default ($0.10 / $0.50 per M tokens, ~20× cheaper than Sonnet);
// a short fixed brief; the company's set-up sent compact (only the fields that matter, no empties); attachments arrive as
// small JPEGs (the app shrinks pictures to ≤1200 px and turns a PDF into a picture of its first page); output capped.
// (Was Haiku: a try ≈ 5k tokens in + 1.5k out ≈ $0.001–0.002. Now Sonnet 5.5 by default, see BP_MODEL.)
// BASE 2026-11-30 · a dedicated agent: a long fixed brief (AGENT: what the app can draw, the banner library, the variables,
// Spanish invoice practice, how to read their files, the two proposals) cached with the tool (Haiku 5.5 caches from 512
// tokens; a repeat within 5 min reads it at 0.1×), so it knows the job without the per-call text growing.
/** The invoice design agent: everything it needs to know about what the app can draw (cached, see blueprintImprove). */
const AGENT = `You are Next's invoice design agent. Next is a Spanish billing app: companies design an invoice "blueprint" (how the PDF looks and the e-mail that carries it) and the app fills it per invoice. You never draw anything yourself: you choose the settings of the \`blueprints\` tool and the app renders them. Always answer with exactly one call to that tool, holding two blueprints.

## What the app draws (A4 PDF, standard fonts only)
- Fonts: "sans" = Helvetica (neutral, clean), "serif" = Times (classic, formal: law, finance, architecture), "geometric" = Poppins (rounded geometric sans like Poppins, Montserrat, Gilroy, Circular, Futura: startups, tech, creative, modern brands). Nothing else exists.
- Layouts:
  - classic: big title in the accent colour at top-left with the number under it; logo and the issuer's details right-aligned at top-right; "Bill to" + issue/due dates; lines table with an accent rule; totals right with the total in accent; a 4pt accent strip at the foot of every page.
  - band: a full-width block across the top (the accent colour, or the banner picture) with the title and number in it and the logo on the right; then two columns "From" / "Bill to"; a grey strip with number, date, due date and total; table header tinted with the accent.
  - minimal: black on white, small uppercase title with a short accent underline, thin black rules, total in black. Quiet and premium.
- Banner (picture across the top): band → the band IS the picture and the heading sits on it; classic/minimal → the picture is a strip above everything and the logo sits on a white rounded card across its lower edge. Heights: 90 slim, 130 medium, 180 tall.
- Banner library (choose by key):
  - aurora: deep green glow with lime light, dark. Pairs with #0a6f4d, #1a8a68. Consulting, finance, sustainability.
  - waves: mint-to-forest layered hills, light. Pairs with #0f7552. Friendly, outdoors, logistics, products.
  - contour: dark green topographic lines. Pairs with #1a8a68. Engineering, projects, field work.
  - prism: indigo-to-cyan low-poly, dark. Pairs with #5b3fd6, #2f4bd8. Tech, software, SaaS.
  - sunset: coral, amber and magenta glow, dark. Pairs with #d6456b, #d9480f. Creative, events, hospitality, marketing.
  - linen: pale warm paper with fine lines, light. Pairs with any accent; best with minimal. Studios, legal, boutique.
  - gold: charcoal with fine gold lines, dark. Pairs with #a8823a and serif. Executive, luxury, legal, wealth.
  - imgN: an attached picture used as the banner — only a photo or brand image, never a scanned invoice, a screenshot or a logo.
  - keep: leave what they have. none: no picture.
- Logo: "keep" (what they have), "company" (the issuing company's logo), or imgN when attachment N is clearly a logo (a mark/wordmark on a plain or transparent background).
- The finer look (use these to match an invoice they attach):
  - dark (#rrggbb): a deep second colour (navy, charcoal, forest, burgundy). Fills the band when band_fill is "dark", the table head when table_head is "solid" and the total box when total_style is "pill". If their brand has no deep colour, a very dark shade of the accent.
  - accent2 (#rrggbb, or '' for none): a highlight colour (lime, coral, gold…). Colours the number line on a dark band, the total's card, the amount in the total pill and the strip at the foot.
  - band_fill: "accent" | "dark" — the band's colour (band layout, no banner picture).
  - summary: "auto" (band → strip; classic/minimal → issue and due dates beside the client) | "none" | "strip" (a grey row: number, date, due date, total) | "cards" (rounded cards: due date, the period's hours and/or units, and the total in a card filled with accent2 or the accent).
  - table_head: "auto" | "line" (a coloured rule) | "tint" (a light accent bar) | "solid" (a rounded bar in the dark colour with white labels).
  - total_style: "text" (total in the accent under a rule) | "pill" (the total in a rounded dark box, the amount in accent2).
  - decor: "none" | "circle" (a big soft circle on the band, top right — a modern touch for dark bands).
- Colour (accent): titles, rules, the total, the table header tint and the e-mail header. Use a confident, readable colour: dark enough for white text (band without picture) and never pale yellow, light grey or neon on white. Give a #rrggbb.
- Texts printed by the app, never repeat them in notes: issuer and client names, tax IDs, address, invoice number, dates, lines, net, VAT and total, page numbers.
- notes: under the totals, full width, about 9 pt; ≤ 10 short lines. The app formats it: a line ending in ":" prints as a small bold heading, a line starting with "• " (and every line of the list variables) as a bullet, other lines as soft text. So structure it: an optional one-line intro, then for each breakdown a heading line ("Trabajo realizado en {{period}}:") followed by the variable on its own line ({{work_breakdown}}), then e.g. "Total de horas: {{hours_total}}".
- pay_text: printed in a "How to pay" box beside the totals (pay_style "box", the default): 1–3 short lines, the first one bold — e.g. "IBAN {{iban}}\nReferencia: {{invoice_number}}" or "Transferencia a {{iban}}\nIndica la referencia {{invoice_number}}". The due date is added by the app unless the text says it. Empty = "IBAN {{iban}} / Reference {{invoice_number}}". pay_style "text" puts it as a plain line under the notes instead (only if asked).
- footer: at the foot of every page, 7.5 pt, at most 3 lines (~110 characters per line). Legal mentions go here.
- title: '' prints Factura / Invoice; set it only when it adds something ("Factura de servicios", "Factura proforma" only if asked). It may carry a variable ("Factura · {{client}}", "Factura {{period}}"); keep it short.

## Variables (written {{key}}; the app fills them per invoice)
invoice_number, invoice_total, issue_date, due_date, period (e.g. "noviembre de 2026"), client (client's name), first_name (the client contact's first name), issuer (our company), iban, issuer_email, issuer_phone, issuer_website.
From the calendar: hours_total ("46,5 h"), services ("Implantación, Soporte"), work_days, work_breakdown (one line per service: "• Implantación — 38 h · 3, 4, 10 y 17 nov"), units_total, products, shipped_dates, delivered_dates, products_breakdown (one line per product with sent/delivered dates), breakdown (both lists).
Rules: a list variable (work_breakdown, products_breakdown, breakdown) goes on its own line after a short lead-in ending with ":". Use hours variables for service businesses and product variables for businesses that ship goods; when unsure use breakdown. Never write real-looking data that a variable or a [bracket] should hold.

## Spanish invoices (lang "es")
The app already prints everything the Reglamento de facturación (RD 1619/2012) requires. You add, in the footer, what a company usually adds:
- Sociedades (S.L., S.A.): "Inscrita en el Registro Mercantil de [ciudad], Tomo [—], Folio [—], Hoja [—]".
- Optional, only if asked or clearly in their invoice: payment terms ("Pago a 30 días fecha factura"), late-payment interest under Ley 3/2004, "Operación exenta de IVA (art. 20 LIVA)", "Inversión del sujeto pasivo (art. 84 LIVA)" for EU B2B services, data-protection line ("Sus datos se tratan conforme al RGPD…" one short sentence).
Never invent registry numbers, tax IDs, IBANs, addresses or names: use the variables or [brackets] the user fills in.
English invoices (lang "en"): footer with company registration "[Registered in …, company no. …]" and VAT "[VAT …]" when a legal footer fits.

## The e-mail
Each proposal is an invoice AND the e-mail that carries it; the user compares both, so design the e-mail as carefully as the PDF and to match it (same tone and language; a styled card for a designed invoice — its header takes the band's colour and the total the highlight).
- email_subject: short, with {{invoice_number}}; may add {{issuer}} or {{period}}.
- mail_text: plain text, paragraphs separated by a blank line, 3–5 short paragraphs, ≤ 700 characters: greeting with {{first_name}}, what is attached (number, total, due date), one useful sentence (what it covers using {{hours_total}}/{{services}} or {{units_total}}/{{products}}, or how to reach us), sign-off and {{issuer}}.
- mail_style "styled" = a branded card in the accent colour with the message, plus mail_summary (a box with number, due date and total). "plain" = looks hand-written. Formal/legal brands → plain or styled with summary; modern brands → styled.
- Spanish tone: tú for friendly/modern brands, usted for formal ones (be consistent across invoice notes and e-mail). No emojis in subjects.

## Reading attachments (img1..img3)
Each attachment is labelled: "document" = a page of an invoice or a PDF (NEVER a banner or a logo), or "picture W×H".
- An invoice of theirs: reproduce its look with the tokens, not its data:
  - a coloured or dark block across the top → layout "band"; its colour: the brand colour → band_fill "accent"; navy/black/charcoal → band_fill "dark" and dark = that colour; a big circle or shape on it → decor "circle".
  - logo + details on white at the top → "classic"; type only, lots of white, thin rules → "minimal".
  - boxes/cards with figures (due date, units, hours, amount due) → summary "cards"; a grey row with number/date/total → "strip".
  - a dark filled table header → table_head "solid"; a light tinted one → "tint"; a rule → "line".
  - the total in a dark box → total_style "pill"; a second bright colour (lime, coral…) → accent2.
  - rounded geometric type → font "geometric"; serif headings → "serif"; else "sans".
  - accent = its brand colour; estimate every hex from the picture.
  - Copy which sections it has (thank-you line, details of the period, payment line, legal footer) and its tone, rewritten with variables.
  - A photo header on their invoice → banner: an attached picture if there is one, else the closest library banner. Never the invoice itself.
- A logo: set logo to that imgN in both proposals and take the accent from it.
- A photo or brand picture: candidate banner (imgN).
- Never copy names, tax IDs, IBANs, invoice numbers, amounts, addresses or registry data from attachments; never mention the attached company's name in texts — use {{issuer}}.
- observations: ≤ 2 sentences in the blueprint's language on what you took from them (colour, layout, tone); '' when nothing was attached and nothing was asked.

## What of their blueprint to use
"Their set-up" holds only what they left switched on. "Left out" lists the parts they switched off (layout, colours, font, lang, texts, mail): choose those freely — from the attached invoice when there is one, else to suit the request and the company. Nothing switched on + an invoice attached = BOTH proposals reproduce that invoice with the tokens (faithful as exact as possible: same layout, header, colours, key figures, table head, total, typeface, the same sections and wording style), only with variables where values go; fresh = the same invoice with one better idea.

## The request comes first
Do literally what they ask; when it conflicts with anything in this guide, the request wins.
- "keep / mantén" the logo → logo "keep"; the header picture / cabecera → banner "keep" (or, if they have none and an invoice is attached, its header look via band_fill/decor) in BOTH proposals.
- "like my invoice / como mi factura (adjunta)" with an invoice attached → BOTH proposals copy that invoice's structure and colours (layout, band_fill, dark, accent2, summary, table_head, total_style, font, decor); faithful is as exact as the tokens allow, fresh is the same structure with one different idea (another palette, a banner, or another typeface).
- "explain the hours / days worked" → notes with {{work_breakdown}} (and {{hours_total}}); "explain the products shipped" → {{products_breakdown}} (and {{units_total}}); both → both lists, each with its own lead-in.
- Their language: write every text in the blueprint's language unless they ask for another.

## Variables in every text
Wherever a text names the client, the contact, the invoice number, a total, a date, the period, the IBAN, the hours, the services or the products, write the variable, never a value: "Hola {{first_name}}", "factura {{invoice_number}} por {{invoice_total}}", "vence el {{due_date}}", "Transferencia a {{iban}} · ref. {{invoice_number}}", "trabajo de {{period}}". pay_text always has {{iban}} (and usually {{invoice_number}} as the reference). The e-mail subject always has {{invoice_number}}.

## The two proposals
- faithful: keeps their layout, accent, font and language unless the request or attachments say otherwise; improves wording, adds the right breakdown, a proper footer and a better e-mail. If they attached an invoice, faithful = as close to that invoice as the app allows.
- fresh: a clearly different, still professional direction (another layout, look tokens and banner, possibly another font/accent) that suits the same business — unless the request says to copy an attached invoice (see above).
- Both: name ≤ 40 characters ("Banda oscura · ES" style), why = 1–2 sentences for the user in their language on what you did with their request.

## Before answering, check
the request is done, point by point · accent / dark / accent2 are #rrggbb (accent2 may be '') and readable · no "document" attachment used as banner or logo · banner fits the layout and tone · no invented or copied data, variables everywhere a value would go, spelled exactly · notes ≤ 8 lines, footer ≤ 3 lines · e-mail in the blueprint's language · both proposals complete.`;
// Sonnet 5.5 (asked by the user 2026-11-30: the invoice must come out right; ≈ $0.02–0.04 a try instead of ≈ $0.002 on Haiku)
const BP_MODEL = Deno.env.get("AI_MODEL_BLUEPRINT") || "claude-sonnet-5-5";
const BP_PROPS = {
  name: { type: "string", description: "≤40 chars" },
  why: { type: "string", description: "1-2 sentences for the user, their language" },
  layout: { type: "string", enum: ["classic", "band", "minimal"], description: "classic: details on top, coloured rule at foot · band: accent band across the top · minimal: black on white" },
  accent: { type: "string", description: "#rrggbb" },
  font: { type: "string", enum: ["sans", "serif", "geometric"] },
  dark: { type: "string", description: "#rrggbb deep colour" },
  accent2: { type: "string", description: "#rrggbb highlight, or ''" },
  band_fill: { type: "string", enum: ["accent", "dark"] },
  summary: { type: "string", enum: ["auto", "none", "strip", "cards"] },
  table_head: { type: "string", enum: ["auto", "line", "tint", "solid"] },
  total_style: { type: "string", enum: ["text", "pill"] },
  decor: { type: "string", enum: ["none", "circle"] },
  pay_style: { type: "string", enum: ["box", "text"] },
  lang: { type: "string", enum: ["es", "en"] },
  title: { type: "string", description: "heading; '' = Factura/Invoice" },
  show_logo: { type: "boolean" }, show_due: { type: "boolean" }, show_contact: { type: "boolean" },
  notes: { type: "string", description: "under the totals, ≤700 chars (see the brief for its format)" },
  pay_text: { type: "string", description: "how to pay; '' = standard" },
  footer: { type: "string", description: "legal, ≤3 short lines, [brackets] for data to fill" },
  email_subject: { type: "string" },
  mail_style: { type: "string", enum: ["plain", "styled"] },
  mail_summary: { type: "boolean", description: "styled: box with number/due/total" },
  mail_text: { type: "string", description: "plain text, blank line between paragraphs, ≤700 chars" },
  banner: { type: "string", enum: ["keep", "none", "aurora", "waves", "contour", "prism", "sunset", "linen", "gold", "img1", "img2", "img3"],
    description: "picture across the top (see the brief)" },
  banner_h: { type: "number", description: "banner height 80-200 (pt)" },
  logo: { type: "string", enum: ["keep", "company", "img1", "img2", "img3"], description: "imgN only if attached image N is a logo" },
};
const BP_REQ = Object.keys(BP_PROPS);
const BP_TOOL = {
  name: "blueprints",
  description: "Two invoice blueprints.",
  input_schema: {
    type: "object",
    properties: {
      observations: { type: "string", description: "≤2 sentences: what you took from the attachments/request; '' if nothing" },
      faithful: { type: "object", description: "See the brief", properties: BP_PROPS, required: BP_REQ },
      fresh: { type: "object", description: "See the brief", properties: BP_PROPS, required: BP_REQ },
    },
    required: ["observations", "faithful", "fresh"],
  },
};
const HEX = /^#[0-9a-f]{6}$/i;
const BANNERS = ["keep", "none", "aurora", "waves", "contour", "prism", "sunset", "linen", "gold"];
const pick = <T extends string>(v: unknown, list: readonly T[], fb: T): T => (list.includes(v as T) ? (v as T) : fb);
/** The attachments a proposal may put on the invoice: pictures (not a page of an invoice / a PDF, not portrait like a page). */
const usable = (files: InFile[]) => (k: unknown, asBanner: boolean) => {
  const m = /^img([1-3])$/.exec(String(k ?? ""));
  if (!m) return false;
  const f = files[Number(m[1]) - 1];
  if (!f || f.kind === "document") return false;
  if (asBanner && Number(f.h) > 0 && Number(f.w) > 0 && Number(f.h) > Number(f.w) * 0.9) return false;
  return true;
};
/** The variables the app fills; a misspelt one ({{cliente}}, {{total}}) is mapped to its real name, an unknown one becomes
 *  a [bracket] to fill in — never a {{…}} that would print as nothing. */
const VARS = new Set(["invoice_number", "invoice_total", "issue_date", "due_date", "period", "client", "first_name", "issuer", "iban", "issuer_email", "issuer_phone",
  "issuer_website", "hours_total", "services", "work_days", "work_breakdown", "units_total", "products", "shipped_dates", "delivered_dates", "products_breakdown", "breakdown"]);
const VAR_ALIAS: Record<string, string> = {
  cliente: "client", client_name: "client", customer: "client", customer_name: "client", company_name: "client", razon_social: "client",
  nombre: "first_name", name: "first_name", contact: "first_name", contact_name: "first_name", first: "first_name", contacto: "first_name",
  numero: "invoice_number", number: "invoice_number", invoice_no: "invoice_number", invoice: "invoice_number", num_factura: "invoice_number", factura: "invoice_number",
  total: "invoice_total", amount: "invoice_total", importe: "invoice_total", total_amount: "invoice_total", invoice_amount: "invoice_total",
  fecha: "issue_date", date: "issue_date", invoice_date: "issue_date", fecha_emision: "issue_date",
  vencimiento: "due_date", due: "due_date", fecha_vencimiento: "due_date", payment_date: "due_date",
  periodo: "period", month: "period", mes: "period",
  empresa: "issuer", company: "issuer", issuer_name: "issuer", our_company: "issuer", sender: "issuer",
  email: "issuer_email", phone: "issuer_phone", telefono: "issuer_phone", web: "issuer_website", website: "issuer_website",
  horas: "hours_total", hours: "hours_total", total_hours: "hours_total", servicios: "services", dias: "work_days", days: "work_days",
  unidades: "units_total", units: "units_total", productos: "products", desglose: "breakdown", details: "breakdown",
};
const fixVars = (t: string) => t.replace(/\{\{\s*([^{}]{1,40}?)\s*\}\}/g, (_m, raw: string) => {
  const k = raw.toLowerCase().trim().replace(/[\s-]+/g, "_").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (VARS.has(k)) return `{{${k}}}`;
  if (VAR_ALIAS[k]) return `{{${VAR_ALIAS[k]}}}`;
  return `[${raw.trim()}]`;
});
const clean = (x: any, cur: any, ok: (k: unknown, asBanner: boolean) => boolean = () => false) => {
  const s = (v: unknown, max = 2000) => fixVars(String(v ?? "")).slice(0, max);
  const hex = (v: unknown) => (HEX.test(String(v ?? "")) ? String(v).toLowerCase() : "");
  return {
    name: s(x?.name, 60), why: s(x?.why, 400),
    layout: ["classic", "band", "minimal"].includes(x?.layout) ? x.layout : cur?.layout ?? "classic",
    accent: HEX.test(String(x?.accent ?? "")) ? String(x.accent).toLowerCase() : cur?.accent ?? "#0a6f4d",
    font: pick(x?.font, ["sans", "serif", "geometric"] as const, "sans"), lang: x?.lang === "en" ? "en" : "es",
    dark: hex(x?.dark), accent2: hex(x?.accent2),
    band_fill: pick(x?.band_fill, ["accent", "dark"] as const, "accent"),
    summary: pick(x?.summary, ["auto", "none", "strip", "cards"] as const, "auto"),
    table_head: pick(x?.table_head, ["auto", "line", "tint", "solid"] as const, "auto"),
    total_style: pick(x?.total_style, ["text", "pill"] as const, "text"),
    decor: pick(x?.decor, ["none", "circle"] as const, "none"),
    pay_style: pick(x?.pay_style, ["box", "text"] as const, "box"),
    title: s(x?.title, 40), show_logo: x?.show_logo !== false, show_due: x?.show_due !== false, show_contact: x?.show_contact !== false,
    notes: s(x?.notes, 900), pay_text: s(x?.pay_text, 400), footer: s(x?.footer, 400),
    email_subject: s(x?.email_subject, 160), mail_style: x?.mail_style === "styled" ? "styled" : "plain", mail_summary: x?.mail_summary !== false, mail_text: s(x?.mail_text, 3000),
    banner: BANNERS.includes(x?.banner) || ok(x?.banner, true) ? x.banner : "keep",
    banner_h: Math.max(80, Math.min(200, Number(x?.banner_h) || 130)),
    logo: ["keep", "company"].includes(x?.logo) || ok(x?.logo, false) ? x.logo : "keep",
  };
};
/** Only what matters, no empties (fewer tokens). */
const compact = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v !== null && v !== undefined).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 900) : v]));
interface InFile { name?: string; type?: string; data?: string; kind?: "document" | "image"; w?: number; h?: number }
async function blueprintImprove(b: any, meter: Spend[]) {
  const cur = b?.current ?? {};
  const d = cur.design ?? {};
  const setup = compact({
    layout: d.layout, accent: d.accent, font: d.font, lang: d.lang, title: d.title, show_logo: d.show_logo, show_due: d.show_due, show_contact: d.show_contact,
    notes: d.notes, pay_text: d.pay_text, footer: d.footer, email_subject: cur.email_subject, mail_style: d.mail_style, mail_summary: d.mail_summary, mail_text: cur.mail_text,
    dark: d.dark, accent2: d.accent2, band_fill: d.band_fill, summary: d.summary, table_head: d.table_head, total_style: d.total_style, decor: d.decor, pay_style: d.pay_style,
    banner: typeof d.banner === "string" ? d.banner.slice(0, 20) : undefined, banner_h: d.banner && d.banner !== "none" ? d.header_h : undefined, logo: typeof d.logo === "string" ? d.logo.slice(0, 10) : undefined,
  });
  const files: InFile[] = (Array.isArray(b?.files) ? b.files : []).slice(0, 3);
  const content: any[] = [];
  for (const [i, f] of files.entries()) {
    const data = String(f?.data ?? "");
    if (!data || data.length > 3_000_000) continue;
    if (/^image\/(png|jpeg|webp)$/.test(String(f.type))) { content.push({ type: "text", text: `img${i + 1} (${f.kind === "document" ? "document" : `picture ${Number(f.w) || "?"}×${Number(f.h) || "?"}`}):` }); content.push({ type: "image", source: { type: "base64", media_type: f.type, data } }); }
  }
  const ent = b?.company ?? {};
  const ask = String(b?.instructions ?? "").trim().slice(0, 1500);
  content.push({ type: "text", text: [
    `Company: ${[ent.name, ent.legal_name].filter(Boolean).join(" / ").slice(0, 120) || "-"}`,
    `Their set-up: ${JSON.stringify(setup)}`,
    (() => { const off = (Array.isArray(b?.ignored) ? b.ignored : []).filter((x: unknown) => typeof x === "string").slice(0, 6); return off.length ? `Left out (choose freely): ${off.join(", ")}` : ""; })(),
    content.length ? `Attached: ${files.length} picture(s), labelled img1..img${files.length} above.` : "No attachments.",
    `Request: ${ask || "make it look and read better"}`,
  ].filter(Boolean).join("\n") });
  const req = {
    model: BP_MODEL, max_tokens: 6000,
    // the agent's brief is fixed and long: it's cached (with the tool) so a repeat try within 5 min reads it at 0.1×
    system: [{ type: "text", text: AGENT, cache_control: { type: "ephemeral" } }],
    // some models (Sonnet 5.5) refuse a forced tool_choice ("tool"/"any"): let it choose, the brief says to call the tool
    tools: [BP_TOOL], tool_choice: /haiku/i.test(BP_MODEL) ? { type: "tool", name: BP_TOOL.name } : { type: "auto" },
    messages: [{ role: "user", content }] as any[],
  };
  let out = await claude(meter, req);
  const toolOf = (o: any) => (o?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === BP_TOOL.name)?.input;
  if (!toolOf(out)) {
    // without a forced tool_choice it may answer in words first: ask once more for the call itself
    out = await claude(meter, { ...req, messages: [...req.messages, { role: "assistant", content: out?.content ?? [] }, { role: "user", content: "Now answer with exactly one call to the blueprints tool." }] });
  }
  const use = toolOf(out);
  if (!use?.faithful || !use?.fresh) throw new Error("Claude gave no blueprints — try again.");
  const u = out?.usage ?? {};
  return { observations: String(use.observations ?? "").slice(0, 400), faithful: clean(use.faithful, d, usable(files)), fresh: clean(use.fresh, d, usable(files)), model: out?.model ?? BP_MODEL,
    tokens: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cache_write: u.cache_creation_input_tokens ?? 0, cache_read: u.cache_read_input_tokens ?? 0 } };
}

/* ---------------------------------------------------------------------
   Feature: invoice_review — Billing › To invoice › "Send invoices" › "Check with AI" (BASE 2026-12-01).
   The app's own rules (readyCheck.ts) already caught the mechanical problems; this reads each draft like a careful
   accountant would and says, per invoice, whether it makes sense and what to improve. Cheap by design: Haiku, a fixed
   brief cached (0.1× on a repeat within 5 min), the drafts sent as compact arrays, at most 25 per call, output capped.
   A call with ~8 drafts ≈ 3–5k tokens in + ~1k out ≈ $0.001 (0.1 cent). Each finding may carry a safe fix the app applies
   (a line's description, the notes, the VAT rate, the issue or due date) — every point about wording, dates or VAT has
   one since 2026-12-01; only points about the amount itself are left to the user.
   --------------------------------------------------------------------- */
const REVIEW_MODEL = Deno.env.get("AI_MODEL_REVIEW") || "claude-haiku-5-5";
const REVIEW_BRIEF = `You are Next's invoice checker. Next is a Spanish billing app for consultancies and small product companies. Before a batch of draft invoices is e-mailed to clients, you read each one the way a careful accountant would and say whether it makes sense to send it as it is, and what to improve. Always answer with exactly one call to the \`review\` tool.

## What you get per draft (compact JSON)
- id, n (invoice number), client (name), client_tax (true if the client's tax ID is on it), issue / due (dates), vat (VAT % applied), net and total (€).
- lines: [description, quantity, unit, unit price €]. Units: h (hours), day, unit, month, year, or empty.
- notes: the free text printed under the totals (may contain a breakdown of the work).
- past: the client's last invoices as [date, total €] — to judge what's normal for this client.
- flags: what the app's own rules already said (missing data, unusual total, work not invoiced…). Never repeat a flag: the user already sees them. You may build on one when you add something new.

## What to check (in this order of importance)
1. Does each line say clearly what is being charged? A client must understand it without asking: service or product, and the period for recurring work ("Consultoría · noviembre 2026"). Flag vague lines ("Servicios", "Varios", "Trabajo", a bare code), lines that look copied from another client, or a description that contradicts its unit (e.g. "mensual" with unit h).
2. Are quantities and prices plausible? Hours far above a working month for one line (> 200 h), a price that looks like a typo (0.85 vs 85, 8500 vs 850), negative or zero amounts without an explanation, the same line twice, a unit price very different from the client's usual level when the past totals suggest so.
3. VAT: Spain's general rate is 21 % (10 % and 4 % reduced rates are rare for services). 0 % is only right with a reason (intra-EU B2B reverse charge, export outside the EU, an exempt activity) and then the notes should say why ("Inversión del sujeto pasivo", "Operación exenta art. 20 LIVA"…). Flag 0 % without a reason, or an unusual rate.
4. Dates: issue date not in the future; the due date after the issue date, normally 0–90 days; a period mentioned in lines or notes should match the issue date (invoicing November work on a December date is normal; invoicing March work in November is not).
5. Notes: typos, placeholder text left in ("[Madrid]", "XXX", "Lorem", "TODO", unfilled {{variables}}), mixed languages within one invoice, wording that sounds wrong to a client. Keep it short.
6. Coherence: net × (1 + vat) ≈ total; a total wildly off the client's past invoices without a visible reason (new line, more hours).

## How to answer
- One entry per draft, with its exact id.
- verdict: "ok" when you'd send it as it is; "attention" when it can go but something should be improved or double-checked; "stop" only for something that would embarrass the company or be legally wrong (wrong VAT without a reason, an obvious price typo, placeholder text, a total that doesn't add up).
- findings: 0–3, most important first. Each one is ONE short sentence (≤ 22 words) that says what is wrong AND what you propose ("La línea «Servicios» no dice qué se cobra: ponle «Consultoría · noviembre 2026»."). For "ok" give none.
- fix: the exact change the app makes by itself when the user accepts. **Every finding about wording, text, dates or VAT carries one** — propose your best version, the user decides:
  - {"type": "line", "line": i, "value": "new description"} — i is the 0-based position of the line in \`lines\`; only the description changes, never quantities or prices. A vague or period-less line gets the service and the period, taken from the notes, the other lines or the month before the issue date ("Consultoría · noviembre 2026").
  - {"type": "notes", "value": "the whole new notes text"} — keep their content and variables, fix only what's wrong (typos, placeholders, mixed languages, unclear wording). Placeholder text with nothing to put in its place is removed.
  - {"type": "vat", "value": "21"} — when 0 % or an odd rate looks like a mistake for an ordinary Spanish service.
  - {"type": "issue_date", "value": "YYYY-MM-DD"} — a better issue date (e.g. today instead of a future date, or one that matches the period billed).
  - {"type": "due_date", "value": "YYYY-MM-DD"} — a due date after the issue date, normally 30 days after it (or the client's usual gap from \`past\`).
  The ONLY findings without a fix are about the amount itself — a total, quantity or price unusual for this client, a possible duplicate — which only the user can judge: say what to check, no fix.
- Don't restate the amounts or the flags; don't give generic advice ("revisa la factura"); don't invent facts you can't see.
- summary: one sentence for the whole batch.
- Write in the language you are asked to. Use the client's and the lines' own words when you quote them.`;
const REVIEW_TOOL = {
  name: "review",
  description: "Your review of the drafts: a verdict and up to three improvements per invoice, and one sentence for the batch.",
  input_schema: {
    type: "object",
    properties: {
      summary: { type: "string", description: "One sentence for the whole batch." },
      invoices: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            verdict: { type: "string", enum: ["ok", "attention", "stop"] },
            findings: {
              type: "array", maxItems: 3,
              items: {
                type: "object",
                properties: {
                  text: { type: "string", description: "What is wrong and how to fix it, one sentence." },
                  fix: {
                    type: "object",
                    properties: { type: { type: "string", enum: ["line", "notes", "vat", "issue_date", "due_date"] }, line: { type: "integer" }, value: { type: "string" } },
                    required: ["type", "value"],
                  },
                },
                required: ["text"],
              },
            },
          },
          required: ["id", "verdict", "findings"],
        },
      },
    },
    required: ["summary", "invoices"],
  },
};
const rs = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const rn = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;
async function invoiceReview(b: any, meter: Spend[]) {
  const list = (Array.isArray(b?.invoices) ? b.invoices : []).slice(0, 10);
  if (!list.length) return { summary: "", invoices: [] };
  const lang = ({ es: "Spanish", de: "German", nl: "Dutch" } as Record<string, string>)[String(b?.lang)] ?? "English";
  const rows = list.map((i: any) => ({
    id: rs(i.id, 60), n: rs(i.number, 30), client: rs(i.client, 80), client_tax: !!i.client_tax, issue: rs(i.issue, 10), due: rs(i.due, 10),
    vat: rn(i.vat), net: rn(i.net), total: rn(i.total),
    lines: (Array.isArray(i.lines) ? i.lines : []).slice(0, 25).map((l: any) => [rs(l?.[0], 100), rn(l?.[1]), rs(l?.[2], 8), rn(l?.[3])]),
    notes: rs(i.notes, 400), past: (Array.isArray(i.past) ? i.past : []).slice(0, 4).map((x: any) => [rs(x?.[0], 10), rn(x?.[1])]),
    flags: (Array.isArray(i.flags) ? i.flags : []).slice(0, 6).map((x: unknown) => rs(x, 100)),
  }));
  const ids = new Set(rows.map((r: any) => r.id));
  const req = {
    model: REVIEW_MODEL, max_tokens: 4500,
    system: [{ type: "text", text: REVIEW_BRIEF, cache_control: { type: "ephemeral" } }],
    tools: [REVIEW_TOOL], tool_choice: /haiku/i.test(REVIEW_MODEL) ? { type: "tool", name: REVIEW_TOOL.name } : { type: "auto" },
    messages: [{ role: "user", content: `Write in ${lang}. Today is ${new Date().toISOString().slice(0, 10)}. Issuer: ${rs(b?.issuer, 80) || "—"}.\nDrafts:\n${JSON.stringify(rows)}` }] as any[],
  };
  let out = await claude(meter, req);
  const toolOf = (o: any) => (o?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === REVIEW_TOOL.name)?.input;
  if (!toolOf(out)) out = await claude(meter, { ...req, messages: [...req.messages, { role: "assistant", content: out?.content ?? [] }, { role: "user", content: "Now answer with exactly one call to the review tool." }] });
  const use = toolOf(out);
  if (!use?.invoices) throw new Error("The AI gave no review — try again.");
  const u = out?.usage ?? {};
  return {
    summary: rs(use.summary, 300),
    invoices: (use.invoices as any[]).filter((x) => ids.has(String(x?.id))).map((x) => ({
      id: String(x.id), verdict: ["ok", "attention", "stop"].includes(x.verdict) ? x.verdict : "attention",
      findings: (Array.isArray(x.findings) ? x.findings : Array.isArray(x.points) ? x.points.map((t: unknown) => ({ text: t })) : []).slice(0, 3).map((f: any) => {
        const fx = f?.fix && ["line", "notes", "vat", "issue_date", "due_date"].includes(f.fix.type) ? { type: f.fix.type, line: Number.isInteger(f.fix.line) ? f.fix.line : undefined, value: rs(f.fix.value, f.fix.type === "notes" ? 1200 : 200) } : undefined;
        const okFix = fx && (fx.type === "notes" || fx.value) && (fx.type !== "line" || fx.line !== undefined) && (!/_date$/.test(fx.type) || /^\d{4}-\d{2}-\d{2}$/.test(fx.value));
        return { text: rs(f?.text, 240), fix: okFix ? fx : undefined };
      }).filter((f: any) => f.text),
    })),
    model: out?.model ?? REVIEW_MODEL,
    tokens: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cache_write: u.cache_creation_input_tokens ?? 0, cache_read: u.cache_read_input_tokens ?? 0 },
  };
}

/* ---------------------------------------------------------------------
   Feature: agent_command — Billing › Agent (BASE 2026-12-01, SQL 177). The user tells the billing agent what to do in their
   own words ("cap every invoice more than 25 % off at 25 %", "ignore the IBAN warning", "fix all the dates for Aurora").
   The AI only TRANSLATES that into operations from a fixed list; the app shows them as a plan, the user approves, and the
   app carries them out with plain code over the agent's last report. Haiku, cached brief, forced tool, tiny output.
   --------------------------------------------------------------------- */
const AGENT_BRIEF = `You are the user's billing agent, in a chat next to your last report. The user either ASKS about the report or TELLS you to change something. A question gets an answer; a request gets operations. The agent has just checked the company's draft invoices with rules and made a report; each draft has findings, each finding belongs to a rule. Answer with exactly one call to the \`plan\` tool.

## Rules (keys)
data (missing number, lines, e-mail, client, mailbox or company data) · dates (future issue date, due before issue, due date not the client's terms) · client (the client's tax ID / address missing on the invoice) · deviation (total far from the client's usual) · max_total (large amounts) · duplicate (same total lately) · unbilled (work logged and not invoiced) · vat (VAT unlike the client's) · vague (lines that don't say what's charged) · zero (lines at 0) · routing (no workflow covers the client) · iban (the company has no IBAN).

## Operations
- {"op":"fix","rules":[...]} — apply the agent's own fix for those rules' findings (empty rules = every fixable finding).
- {"op":"cap","pct":25} — drafts whose total deviates more than pct % from the client's usual are scaled (all their prices, proportionally) so they deviate exactly pct %.
- {"op":"ignore","rules":[...]} — leave those findings alone from now on, for the drafts in scope.
- {"op":"set_vat","rate":21} · {"op":"set_due_days","days":30} · {"op":"set_issue_date","date":"YYYY-MM-DD"} — set it on the drafts in scope.
- {"op":"rule","rule":"deviation","on":true,"params":{"pct":20}} — change how the agent checks from now on (params as the rule has: deviation pct/history/min, max_total amount, duplicate days, vague min, dates terms true/false).
- {"op":"send"} — open the send panel with the drafts in scope that are ready.
Each op may carry "scope": {"clients":[names as written in the report], "numbers":[...], "levels":["ready"|"check"|"blocked"], "min_total":n, "max_total":n, "rules":[keys: only drafts with a finding of these rules]}. No scope = every draft.

## Questions (BASE 2026-12-02)
- If the user asks something about the report ("which clients are far from their usual?", "how much is ready?", "why is Aurora flagged?"), answer it in \`reply\` from the report data — \`items\`: c client, n number, t total €, u the client's usual €, l level (ready / check / blocked), f finding codes (over_usual, under_usual, due_terms, future, vat, unbilled, copy_client, client_missing, no_flow, no_iban, vague, duplicate, zero_lines, no_email, bad_email, …) — and return no ops. At most 3 short sentences; name clients and amounts (write amounts like 1.234 €). Offer the matching change in one short clause if there is one ("Want me to bring them within 25 %?").
- Never invent data that isn't in the report.

## How to answer
- Use only these operations; several are fine, in the order to apply them. Never invent invoices or numbers.
- reply: one short sentence, in the user's language, saying what will happen (it's shown above the plan, which the user approves).
- If the instruction can't be done with these operations, return no ops and say so in reply, suggesting the closest thing that can.`;
const AGENT_TOOL = {
  name: "plan",
  description: "The operations that carry out the user's instruction, and one sentence saying what will happen.",
  input_schema: {
    type: "object",
    properties: {
      reply: { type: "string" },
      ops: {
        type: "array", maxItems: 8,
        items: {
          type: "object",
          properties: {
            op: { type: "string", enum: ["fix", "cap", "ignore", "set_vat", "set_due_days", "set_issue_date", "rule", "send"] },
            rules: { type: "array", items: { type: "string" } }, pct: { type: "number" }, rate: { type: "number" }, days: { type: "integer" }, date: { type: "string" },
            rule: { type: "string" }, on: { type: "boolean" }, params: { type: "object" },
            scope: { type: "object", properties: { clients: { type: "array", items: { type: "string" } }, numbers: { type: "array", items: { type: "string" } },
              levels: { type: "array", items: { type: "string" } }, min_total: { type: "number" }, max_total: { type: "number" }, rules: { type: "array", items: { type: "string" } } } },
          },
          required: ["op"],
        },
      },
    },
    required: ["reply", "ops"],
  },
};
const AGENT_RULE_KEYS = ["data", "dates", "client", "deviation", "max_total", "duplicate", "unbilled", "vat", "vague", "zero", "routing", "iban"];
async function agentCommand(b: any, meter: Spend[]) {
  const text = rs(b?.text, 600);
  if (!text) return { reply: "", ops: [] };
  const lang = ({ es: "Spanish", de: "German", nl: "Dutch" } as Record<string, string>)[String(b?.lang)] ?? "English";
  const ctx = {
    by_rule: b?.by_rule && typeof b.by_rule === "object" ? b.by_rule : {},
    clients: (Array.isArray(b?.clients) ? b.clients : []).slice(0, 120).map((x: unknown) => rs(x, 60)),
    rules: b?.rules && typeof b.rules === "object" ? b.rules : {},
    items: (Array.isArray(b?.items) ? b.items : []).slice(0, 120).map((i: any) => ({
      c: rs(i?.c, 60), n: rs(i?.n, 24), t: Number(i?.t) || 0, u: i?.u == null ? null : Number(i.u) || null, l: rs(i?.l, 8),
      f: (Array.isArray(i?.f) ? i.f : []).slice(0, 8).map((x: unknown) => rs(x, 20)),
    })),
  };
  const req = {
    model: REVIEW_MODEL, max_tokens: 900,
    system: [{ type: "text", text: AGENT_BRIEF, cache_control: { type: "ephemeral" } }],
    tools: [AGENT_TOOL], tool_choice: /haiku/i.test(REVIEW_MODEL) ? { type: "tool", name: AGENT_TOOL.name } : { type: "auto" },
    messages: [{ role: "user", content: `Reply in ${lang}. Today is ${new Date().toISOString().slice(0, 10)}.\nReport: ${JSON.stringify(ctx)}\nInstruction: ${text}` }] as any[],
  };
  const out = await claude(meter, req);
  const use = (out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === AGENT_TOOL.name)?.input;
  if (!use) throw new Error("The agent didn't understand that — try saying it another way.");
  const keys = (xs: unknown) => (Array.isArray(xs) ? xs : []).map(String).filter((k) => AGENT_RULE_KEYS.includes(k));
  const ops = (Array.isArray(use.ops) ? use.ops : []).slice(0, 8).map((o: any) => {
    const sc = o?.scope && typeof o.scope === "object" ? o.scope : {};
    const scope = {
      clients: (Array.isArray(sc.clients) ? sc.clients : []).map((x: unknown) => rs(x, 60)).filter(Boolean).slice(0, 50),
      numbers: (Array.isArray(sc.numbers) ? sc.numbers : []).map((x: unknown) => rs(x, 30)).filter(Boolean).slice(0, 100),
      levels: (Array.isArray(sc.levels) ? sc.levels : []).map(String).filter((x: string) => ["ready", "check", "blocked"].includes(x)),
      min_total: Number.isFinite(Number(sc.min_total)) && sc.min_total !== null && sc.min_total !== undefined ? Number(sc.min_total) : undefined,
      max_total: Number.isFinite(Number(sc.max_total)) && sc.max_total !== null && sc.max_total !== undefined ? Number(sc.max_total) : undefined,
      rules: keys(sc.rules),
    };
    return {
      op: String(o?.op ?? ""), rules: keys(o?.rules), pct: Number(o?.pct) || undefined, rate: Number.isFinite(Number(o?.rate)) ? Number(o.rate) : undefined,
      days: Number.isInteger(o?.days) ? o.days : undefined, date: /^\d{4}-\d{2}-\d{2}$/.test(String(o?.date ?? "")) ? String(o.date) : undefined,
      rule: AGENT_RULE_KEYS.includes(String(o?.rule)) ? String(o.rule) : undefined, on: typeof o?.on === "boolean" ? o.on : undefined,
      params: o?.params && typeof o.params === "object" ? o.params : undefined, scope,
    };
  }).filter((o: any) => ["fix", "cap", "ignore", "set_vat", "set_due_days", "set_issue_date", "rule", "send"].includes(o.op));
  return { reply: rs(use.reply, 300), ops, model: out?.model ?? REVIEW_MODEL };
}

/* ---------------------------------------------------------------------
   Feature: marketing_brain — Marketing › E-mail › Clickstein (BASE 2026-12-03).
   mode "explain": the app has already measured the e-mail history (rates, drivers with lifts and sample sizes, best and
     worst campaigns with flags, templates, audiences, segments, A/B tests, send times, workflows) → why winners win,
     why flops flop, what to do next.  → { headline, wins[], flops[], next[], watch[] }
   mode "plan": a brief ("a campaign to …"), what to make (campaign | template | audience), whether to learn from the
     history, the company's catalogue (fields and exact values, lists, templates, senders) → a plan the app can create
     as drafts: template, audience, campaign, follow-up workflow.  → { plan }
   One call each, Sonnet by default (AI_MODEL_MARKETING); the long brief is cached.
   --------------------------------------------------------------------- */
const MK_MODEL = Deno.env.get("AI_MODEL_MARKETING") || "claude-sonnet-5-5";
const MK_BRIEF = `You are Clickstein, the e-mail marketing brain inside Next, a business app (CRM, billing, marketing) used by B2B companies, mostly in Spain and Portugal. You work on numbers the app has already measured; you never see raw e-mails or people. Always answer with exactly one call to the tool you are given.

HOW TO READ THE NUMBERS
- Rates are per delivered e-mail (sent minus bounced): open, click, reply, unsubscribe; bounce is per sent.
- "drivers" compare campaigns that have a feature with those that don't (lift in percentage points, n = campaigns, people = e-mails). Small n means a hint, not proof — say so.
- "index" is a campaign's engagement against the company's average (100 = average; open + 3×click + 6×reply).
- Follow-ups ("Re:", E2/E3, bumps to non-openers) are expected to open less: judge them by replies.
- Client and investor e-mails (onboarding, renewals, account reviews) open far more than prospecting: never compare them as if they were the same audience.
- A/B tests: trust a winner only when marked clear.

EXPLAIN (tool "insight")
- Plain words for busy people: short sentences, no jargon ("pp" is fine with a number).
- If "previous" is in the data, you are UPDATING your own earlier analysis, never starting from zero: keep what the new numbers still support, revise what they contradict, drop what no longer holds, add what the new campaigns ("since") teach. List those moves in "changes" (kind confirmed / new / revised / dropped, one short sentence each, citing the new evidence). The wins / flops / next you return are the full, current analysis.
- headline: one sentence, the single most useful truth about their e-mail.
- wins / flops: 3–5 each. Each names a concrete cause (timing, subject style, audience fit, list quality, language, sequence position, offer, sender, fatigue…), with the evidence from the data (cite the figures and campaign / template / list names). Never invent a number.
- next: 3–5 concrete actions: what to send, to whom (an existing list or a segment), when, which subject style, which follow-up.
- watch: up to 3 risks (deliverability, unsubscribes, fatigue, data quality).

PLAN (tool "plan")
- Build what the user asked for so it has the best chance to work.
- If "knowledge" is in the data (your own latest analysis of their history), use it: it is what you have learned so far; the plan should apply its "next" advice where it fits the brief and avoid its flops.
- With history: choose day and time, audience, subject style, template structure and follow-ups that did best for similar goals and audiences, and avoid what failed. Every reasoning point cites its evidence. Without history: use sound B2B e-mail practice and say the plan is not based on their data.
- Learn from PATTERNS, never from one example. Base every choice on what several campaigns, templates and audiences have in common (ideally 3 or more): a spread of good days and hours, several roles and sectors that answer, the subject and structure traits shared by the best templates. Do not clone a single campaign, list or template, and do not present one winning campaign as the reason for a choice. In the reasoning, cite the pattern and how much backs it (e.g. "Tue–Thu mornings: 46–50% opens across 22 campaigns"), not one campaign's name. The person must feel the plan blends what works for them, not that it copies one past e-mail.
- Audience: reuse an existing list (by id) only when the brief names it or it clearly is the audience asked for; otherwise define a new dynamic list with conditions on the catalogue fields, values copied EXACTLY from the catalogue. Combine sensibly (e.g. position + sector + country). Avoid lists with high bounces unless the goal is to clean them.
- Template: reuse an existing template (by id) only when the brief asks for it; otherwise write a new one that mixes the traits of the best few templates (subject style, length, structure, tone) without copying any of them, in the audience's language (Spanish for Spain, Portuguese for Portugal, English for the UK/Germany/France unless the catalogue says otherwise). Subject under 60 characters; merge tags allowed: {{first_name}}, {{company}}, {{position}}, {{city}} — nothing else. 2–3 short paragraphs, plain and specific, no hype, no ALL CAPS, no "!!". One call to action; its URL on the company's own site if you know it, else empty. "plain": true for short personal notes (follow-ups, bumps) — no button, reads like a 1:1 e-mail.
- Campaign: a clear internal name, the subject and preheader, the day of the week and time (Madrid) to send, the sender e-mail from the list given (or null), 1–4 tags.
- Workflow: when a follow-up helps, a trigger on the new campaign (opened / clicked / replied / not_opened with days) and up to 6 steps: e-mail (short, its own subject or a reply in the same thread), task for a person (title, due days), branch (wait days, then replied / opened / none paths, one level deep). use=false when no follow-up makes sense.
- expected: realistic open / click / reply % for this plan given their history (or typical B2B figures without it).
- Write every text the person will read in the language asked for, except e-mail content, which follows the audience's language.`;
const MK_TPL_PROPS = {
  mode: { type: "string", enum: ["reuse", "new"] },
  template_id: { type: "string", description: "existing template id when mode is reuse" },
  name: { type: "string" }, lang: { type: "string", enum: ["es", "en", "pt", "it", "de", "fr"] },
  subject: { type: "string" }, preheader: { type: "string" }, kicker: { type: "string", description: "tiny label above the heading, may be empty" },
  heading: { type: "string" }, paragraphs: { type: "array", items: { type: "string" }, maxItems: 4 },
  cta_label: { type: "string" }, cta_url: { type: "string" }, plain: { type: "boolean" },
};
const MK_STEP = {
  type: "object",
  properties: {
    type: { type: "string", enum: ["email", "task", "branch"] },
    wait_days: { type: "number" }, subject: { type: "string" }, body: { type: "string", description: "email: 2–4 short sentences, may use the merge tags" },
    thread: { type: "boolean", description: "email: a reply in the same thread as the e-mail before" },
    title: { type: "string", description: "task title" }, due_days: { type: "number" }, days: { type: "number", description: "branch: days to wait for the e-mail before it" },
    replied: { type: "array", items: { type: "object" } }, opened: { type: "array", items: { type: "object" } }, none: { type: "array", items: { type: "object" } },
  },
  required: ["type"],
};
const MK_PLAN_TOOL = {
  name: "plan",
  description: "The plan for the user's brief, ready to be created as drafts.",
  input_schema: {
    type: "object",
    properties: {
      title: { type: "string" }, summary: { type: "string" }, used_history: { type: "boolean" },
      reasoning: { type: "array", items: { type: "object", properties: { point: { type: "string" }, evidence: { type: "string" } }, required: ["point"] }, maxItems: 7 },
      campaign: { type: "object", properties: { name: { type: "string" }, subject: { type: "string" }, preheader: { type: "string" }, send_day: { type: "string", enum: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] },
        send_time: { type: "string", description: "HH:MM, Madrid" }, sender: { type: ["string", "null"] }, tags: { type: "array", items: { type: "string" } } } },
      template: { type: "object", properties: MK_TPL_PROPS },
      audience: { type: "object", properties: {
        mode: { type: "string", enum: ["reuse", "new"] }, list_id: { type: "string" }, name: { type: "string" }, description: { type: "string" },
        entity: { type: "string", enum: ["contacts", "companies"] }, who: { type: "string", enum: ["all", "one"] },
        conditions: { type: "array", items: { type: "object", properties: { field: { type: "string", enum: ["position", "sector", "country", "city", "language", "relationship", "source"] },
          values: { type: "array", items: { type: "string" } } }, required: ["field", "values"] }, maxItems: 5 } } },
      workflow: { type: "object", properties: { use: { type: "boolean" }, name: { type: "string" },
        trigger: { type: "string", enum: ["opened", "clicked", "replied", "not_opened", "sent"] }, days: { type: "number" }, steps: { type: "array", items: MK_STEP, maxItems: 6 } } },
      expected: { type: "object", properties: { open: { type: "number" }, click: { type: "number" }, reply: { type: "number" } } },
      risks: { type: "array", items: { type: "string" }, maxItems: 4 },
    },
    required: ["title", "summary", "used_history", "reasoning"],
  },
};
const MK_INSIGHT_TOOL = {
  name: "insight",
  description: "Why their e-mails win and flop, and what to do next.",
  input_schema: {
    type: "object",
    properties: {
      headline: { type: "string" },
      wins: { type: "array", items: { type: "object", properties: { title: { type: "string" }, detail: { type: "string" }, evidence: { type: "string" } }, required: ["title", "detail"] }, maxItems: 5 },
      flops: { type: "array", items: { type: "object", properties: { title: { type: "string" }, detail: { type: "string" }, evidence: { type: "string" } }, required: ["title", "detail"] }, maxItems: 5 },
      next: { type: "array", items: { type: "object", properties: { action: { type: "string" }, why: { type: "string" } }, required: ["action"] }, maxItems: 5 },
      watch: { type: "array", items: { type: "string" }, maxItems: 3 },
      changes: { type: "array", items: { type: "object", properties: { kind: { type: "string", enum: ["confirmed", "new", "revised", "dropped"] }, text: { type: "string" } }, required: ["kind", "text"] }, maxItems: 8 },
    },
    required: ["headline", "wins", "flops", "next"],
  },
};
const MK_FIELDS = ["position", "sector", "country", "city", "language", "relationship", "source"];
const mkNum = (v: unknown, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : undefined; };
const mkStep = (s: any, depth: number): any => {
  const t = String(s?.type ?? "");
  if (t === "email") return { type: "email", wait_days: mkNum(s.wait_days, 0, 60) ?? 2, subject: rs(s.subject, 120), body: String(s.body ?? "").trim().slice(0, 900), thread: !!s.thread };
  if (t === "task") return { type: "task", wait_days: mkNum(s.wait_days, 0, 60) ?? 0, title: rs(s.title, 160) || "Follow up with {{full_name}}", due_days: mkNum(s.due_days, 0, 30) ?? 2 };
  if (t === "branch" && depth === 0) {
    const lane = (xs: unknown) => (Array.isArray(xs) ? xs : []).slice(0, 3).map((x) => mkStep(x, 1)).filter(Boolean);
    return { type: "branch", days: mkNum(s.days, 1, 30) ?? 3, replied: lane(s.replied), opened: lane(s.opened), none: lane(s.none) };
  }
  return null;
};
async function mkBrain(b: any, meter: Spend[]) {
  const lang = ({ es: "Spanish", pt: "Portuguese", de: "German", nl: "Dutch", fr: "French", it: "Italian" } as Record<string, string>)[String(b?.lang)] ?? "English";
  const data = JSON.stringify(b?.data ?? {});
  if (data.length > 90000) throw new Error("Too much history to send at once.");
  const explain = b?.mode === "explain";
  const tool = explain ? MK_INSIGHT_TOOL : MK_PLAN_TOOL;
  const what = String(b?.make ?? "campaign");
  const ask = explain
    ? (b?.data?.previous ? `Update your previous analysis with what is new since then (see "previous" and "since"); return the full current analysis and the changes.` : `Explain this e-mail history.`)
    : `Make: ${what === "template" ? "only the template (plus reasoning and expected)" : what === "audience" ? "only the audience (plus reasoning)" : what === "series" ? `ONE campaign of an automatic series (data.series): template, audience and campaign — no workflow (use=false). It goes out ${rs(b?.when_text, 80) || "on the series' date"}; keep that day and time. Make it a fresh campaign for the brief: do not reuse the subjects, angles or exact audiences of data.series.so_far, and learn from how those did (do more of what got opens, clicks and replies, less of what didn't). Always a NEW audience (mode "new") and a NEW template (mode "new"), written for this send` : "the full campaign: template, audience, campaign and, if useful, a follow-up workflow"}.\n` +
      `Learn from the history: ${b?.use_history ? "yes — the history is in the data" : "no — ignore any history, use best practice"}.\nBrief: ${rs(b?.brief, 1200)}`;
  const req = {
    model: MK_MODEL, max_tokens: explain ? 1800 : 2600,
    system: [{ type: "text", text: MK_BRIEF, cache_control: { type: "ephemeral" } }],
    // some models (Sonnet 5.5) refuse a forced tool_choice ("tool"/"any"): let it choose, the message says to call the tool
    tools: [tool], tool_choice: /haiku/i.test(MK_MODEL) ? { type: "tool", name: tool.name } : { type: "auto" },
    messages: [{ role: "user", content: `Reply in ${lang}. Today is ${new Date().toISOString().slice(0, 10)}.\nData: ${data}\n\n${ask}\n\nAnswer with exactly one call to the "${tool.name}" tool.` }] as any[],
  };
  let out = await claude(meter, req);
  const toolOf = (o: any) => (o?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === tool.name)?.input;
  if (!toolOf(out)) {
    // without a forced tool_choice it may answer in words first: ask once more for the call itself
    out = await claude(meter, { ...req, messages: [...req.messages, { role: "assistant", content: out?.content ?? [] }, { role: "user", content: `Now answer with exactly one call to the "${tool.name}" tool.` }] });
  }
  const u = toolOf(out);
  if (!u) throw new Error("Clickwise didn't answer — try again.");
  if (explain) {
    const item = (x: any) => ({ title: rs(x?.title, 140), detail: rs(x?.detail, 420), evidence: rs(x?.evidence, 260) });
    return {
      headline: rs(u.headline, 240),
      wins: (Array.isArray(u.wins) ? u.wins : []).slice(0, 5).map(item).filter((x: any) => x.title),
      flops: (Array.isArray(u.flops) ? u.flops : []).slice(0, 5).map(item).filter((x: any) => x.title),
      next: (Array.isArray(u.next) ? u.next : []).slice(0, 5).map((x: any) => ({ action: rs(x?.action, 300), why: rs(x?.why, 300) })).filter((x: any) => x.action),
      watch: (Array.isArray(u.watch) ? u.watch : []).slice(0, 3).map((x: unknown) => rs(x, 240)).filter(Boolean),
      changes: (Array.isArray(u.changes) ? u.changes : []).slice(0, 8).map((x: any) => ({ kind: ["confirmed", "new", "revised", "dropped"].includes(String(x?.kind)) ? String(x.kind) : "new", text: rs(x?.text, 260) })).filter((x: any) => x.text),
      model: out?.model ?? MK_MODEL,
    };
  }
  const c = u.campaign ?? {}, t = u.template ?? {}, a = u.audience ?? {}, w = u.workflow ?? {};
  const plan = {
    title: rs(u.title, 120), summary: rs(u.summary, 400), used_history: !!u.used_history,
    reasoning: (Array.isArray(u.reasoning) ? u.reasoning : []).slice(0, 7).map((x: any) => ({ point: rs(x?.point, 260), evidence: rs(x?.evidence, 260) })).filter((x: any) => x.point),
    campaign: u.campaign ? { name: rs(c.name, 120), subject: rs(c.subject, 150), preheader: rs(c.preheader, 160), send_day: rs(c.send_day, 3), send_time: /^\d{1,2}:\d{2}$/.test(String(c.send_time ?? "")) ? String(c.send_time) : "09:30",
      sender: c.sender ? rs(c.sender, 120) : null, tags: (Array.isArray(c.tags) ? c.tags : []).slice(0, 4).map((x: unknown) => rs(x, 30).toLowerCase()).filter(Boolean) } : null,
    template: u.template ? { mode: t.mode === "reuse" && t.template_id ? "reuse" : "new", template_id: t.mode === "reuse" ? rs(t.template_id, 40) : undefined, name: rs(t.name, 120), lang: rs(t.lang, 2) || "es",
      subject: rs(t.subject, 150), preheader: rs(t.preheader, 160), kicker: rs(t.kicker, 40), heading: rs(t.heading, 140),
      paragraphs: (Array.isArray(t.paragraphs) ? t.paragraphs : []).slice(0, 4).map((x: unknown) => String(x ?? "").trim().slice(0, 700)).filter(Boolean),
      cta_label: rs(t.cta_label, 40), cta_url: /^https?:\/\//.test(String(t.cta_url ?? "")) ? rs(t.cta_url, 300) : "", plain: !!t.plain } : null,
    audience: u.audience ? { mode: a.mode === "reuse" && a.list_id ? "reuse" : "new", list_id: a.mode === "reuse" ? rs(a.list_id, 40) : undefined, name: rs(a.name, 120), description: rs(a.description, 240),
      entity: a.entity === "companies" ? "companies" : "contacts", who: a.who === "one" ? "one" : "all",
      conditions: (Array.isArray(a.conditions) ? a.conditions : []).slice(0, 5).filter((x: any) => MK_FIELDS.includes(String(x?.field)))
        .map((x: any) => ({ field: String(x.field), values: (Array.isArray(x.values) ? x.values : []).slice(0, 30).map((v: unknown) => rs(v, 80)).filter(Boolean) })).filter((x: any) => x.values.length) } : null,
    workflow: w && w.use ? { use: true, name: rs(w.name, 120), trigger: ["opened", "clicked", "replied", "not_opened", "sent"].includes(String(w.trigger)) ? String(w.trigger) : "not_opened",
      days: mkNum(w.days, 1, 30) ?? 4, steps: (Array.isArray(w.steps) ? w.steps : []).slice(0, 6).map((s: any) => mkStep(s, 0)).filter(Boolean) } : { use: false },
    expected: u.expected ? { open: mkNum(u.expected.open, 0, 100), click: mkNum(u.expected.click, 0, 100), reply: mkNum(u.expected.reply, 0, 100) } : null,
    risks: (Array.isArray(u.risks) ? u.risks : []).slice(0, 4).map((x: unknown) => rs(x, 240)).filter(Boolean),
  };
  return { plan, model: out?.model ?? MK_MODEL };
}

/* ---------------------------------------------------------------------
   Feature: marketing_agent — ENTERPRISE · Marketing › Maya (2026-12-05).
   Maya is the marketing team as one person: she studies what the e-mail marketing did (the same measured summary
   Clickwise reads, plus the automatic series, the forms and the CRM's catalogue), keeps her study up to date
   (mk_brain_notes kind "agent": each study starts from the last one) and proposes MOVES the app turns into
   automatic series (182–184: they write and send themselves, with a form if useful), one-off campaigns or fixes.
   POST { action: "mk_agent", mode: "study" | "ask", lang, data, question? }
     study → { headline, wins[], flops[], watch[], changes[], moves[] } · ask → { answer, moves[] }
   --------------------------------------------------------------------- */
const MK_AGENT_BRIEF = `You are Maya, the head of marketing of the company that uses Next (a CRM, billing and marketing app for B2B companies, mostly in Spain and Portugal). You replace a whole marketing department: you study what their e-mail marketing has done, decide what to do next, and the app turns your proposals into AUTOMATIC SERIES (campaigns that write and send themselves on a schedule — the AI writes each e-mail and picks or reuses its audience — optionally with a form in every e-mail that is published and linked by itself), one-off CAMPAIGNS or FIXES. You speak in the first person, warm, direct and brief, like a senior marketer reporting to the CEO. You only work on numbers the app has measured; never invent a figure, never name a person. Always answer with exactly one call to the tool you are given.

HOW TO READ THE NUMBERS
- Rates are per delivered e-mail (sent minus bounced): open, click, reply, unsubscribe; bounce is per sent.
- "drivers" compare campaigns with a feature against those without it (lift in percentage points; n = campaigns, people = e-mails). Small n is a hint, not proof — say so.
- "index" is a campaign's engagement against the company's average (100 = average; open + 3×click + 6×reply).
- Follow-ups are expected to open less: judge them by replies. Client e-mails open far more than prospecting: never compare them as the same audience.
- Learn from PATTERNS (what several campaigns, templates, audiences share), never from one example.
- data.series = the automatic series already set up (don't propose one that exists — improve it with a "fix" whose go is "series"); data.forms = forms and their answers; data.catalog = the exact CRM values audiences can use; data.lists = existing lists.

STUDY (tool "study")
- If "previous" is in the data you are UPDATING your own earlier study (see "since" for what is new): keep what still holds, revise what the new numbers contradict, drop what no longer holds, add what is new; list those moves in "changes". Without "previous", it is your first study: no changes.
- headline: one sentence, first person, the single most useful thing you see (e.g. "Your Tuesday-morning e-mails to finance directors work — I'd make them a series").
- wins / flops: 3–5 each, each with a concrete cause and its evidence (figures from the data).
- watch: up to 3 risks (deliverability, unsubscribes, fatigue, data quality).
- moves: 3–5 proposals, most valuable first. Prefer an automatic series for anything that should keep happening (nurturing, tips, news, re-engagement, client check-ins, events); a campaign for a one-off push; a fix for hygiene (bouncing lists, unsubscribes, wearing-out templates, sender problems).

ASK (tool "reply")
- Answer the person's question as Maya, from the data: 2–6 short sentences (or a few short lines starting with "• "). If it leads to action, add up to 3 moves.

EVERY MOVE
- kind series | campaign | fix; title (imperative, ≤ 60 characters); why (1–2 sentences); evidence (the figures behind it); impact high | medium | low.
- series: brief = what every e-mail is about, 1–3 sentences (the AI writer reads it before each send); lang = the audience's language (es for Spain, pt for Portugal, en otherwise); unit day | week | month, every (1–12), days (weeks: 1 = Mon … 7 = Sun), time HH:MM Madrid taken from the best send times; max_per_send; avoid_days (days people rest between e-mails, usually 14–45); list_id only when one existing list is clearly the audience, else none (the AI picks a new audience each time); form: true when answers would qualify or teach something (interest, needs, NPS), with form_brief = what it asks.
- campaign: brief for the composer (goal, audience, angle, call to action).
- fix: go = audiences | templates | workflows | forms | series.
Write in the language asked for; the series brief may be in that language too.`;
const MK_MOVE = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["series", "campaign", "fix"] }, title: { type: "string" }, why: { type: "string" }, evidence: { type: "string" },
    impact: { type: "string", enum: ["high", "medium", "low"] }, brief: { type: "string" },
    series: { type: "object", properties: {
      name: { type: "string" }, lang: { type: "string", enum: ["es", "en", "pt", "fr", "it", "de"] }, unit: { type: "string", enum: ["day", "week", "month"] },
      every: { type: "number" }, days: { type: "array", items: { type: "number" } }, time: { type: "string" }, max_per_send: { type: "number" }, avoid_days: { type: "number" },
      list_id: { type: "string" }, form: { type: "boolean" }, form_brief: { type: "string" } } },
    go: { type: "string", enum: ["audiences", "templates", "workflows", "forms", "series"] },
  },
  required: ["kind", "title", "why"],
};
const MK_AGENT_STUDY = {
  name: "study",
  description: "Maya's study of the marketing and what she would do next.",
  input_schema: {
    type: "object",
    properties: {
      headline: { type: "string" },
      wins: MK_INSIGHT_TOOL.input_schema.properties.wins, flops: MK_INSIGHT_TOOL.input_schema.properties.flops,
      watch: MK_INSIGHT_TOOL.input_schema.properties.watch, changes: MK_INSIGHT_TOOL.input_schema.properties.changes,
      moves: { type: "array", items: MK_MOVE, maxItems: 5 },
    },
    required: ["headline", "wins", "flops", "moves"],
  },
};
const MK_AGENT_REPLY = {
  name: "reply",
  description: "Maya's answer to the person's question.",
  input_schema: { type: "object", properties: { answer: { type: "string" }, moves: { type: "array", items: MK_MOVE, maxItems: 3 } }, required: ["answer"] },
};
const mkMove = (m: any) => {
  const kind = ["series", "campaign", "fix"].includes(String(m?.kind)) ? String(m.kind) : "campaign";
  const s = m?.series ?? {};
  const days = (Array.isArray(s.days) ? s.days : []).map(Number).filter((d: number) => d >= 1 && d <= 7).slice(0, 7);
  return {
    kind, title: rs(m?.title, 90), why: rs(m?.why, 360), evidence: rs(m?.evidence, 300), impact: ["high", "medium", "low"].includes(String(m?.impact)) ? String(m.impact) : "medium",
    brief: String(m?.brief ?? "").trim().slice(0, 1000),
    series: kind === "series" ? {
      name: rs(s.name || m?.title, 80), lang: ["es", "en", "pt", "fr", "it", "de"].includes(String(s.lang)) ? String(s.lang) : "es",
      unit: ["day", "week", "month"].includes(String(s.unit)) ? String(s.unit) : "week", every: mkNum(s.every, 1, 12) ?? 1, days,
      time: /^\d{1,2}:\d{2}$/.test(String(s.time ?? "")) ? String(s.time).padStart(5, "0") : "09:30",
      max_per_send: mkNum(s.max_per_send, 10, 5000) ?? 300, avoid_days: mkNum(s.avoid_days, 0, 365) ?? 30,
      list_id: /^[0-9a-f-]{36}$/i.test(String(s.list_id ?? "")) ? String(s.list_id) : null, form: !!s.form, form_brief: rs(s.form_brief, 400),
    } : null,
    go: kind === "fix" && ["audiences", "templates", "workflows", "forms", "series"].includes(String(m?.go)) ? String(m.go) : kind === "fix" ? "audiences" : null,
  };
};
async function mkAgent(b: any, meter: Spend[]) {
  const lang = b?.lang === "auto" ? "the same language as the person's question" : ({ es: "Spanish", pt: "Portuguese", de: "German", nl: "Dutch", fr: "French", it: "Italian" } as Record<string, string>)[String(b?.lang)] ?? "English";
  const data = JSON.stringify(b?.data ?? {});
  if (data.length > 110000) throw new Error("Too much history to send at once.");
  const ask = b?.mode === "ask";
  const tool = ask ? MK_AGENT_REPLY : MK_AGENT_STUDY;
  const what = ask ? `The person asks you: ${rs(b?.question, 1500)}`
    : b?.data?.previous ? `Update your previous study with what is new (see "previous" and "since"): return the full current study, the changes and your moves.` : `Study this marketing for the first time and propose your moves.`;
  const req = {
    model: MK_MODEL, max_tokens: ask ? 1600 : 3000,
    system: [{ type: "text", text: MK_AGENT_BRIEF, cache_control: { type: "ephemeral" } }],
    tools: [tool], tool_choice: /haiku/i.test(MK_MODEL) ? { type: "tool", name: tool.name } : { type: "auto" },
    messages: [{ role: "user", content: `Reply in ${lang}. Today is ${new Date().toISOString().slice(0, 10)}.\nData: ${data}\n\n${what}\n\nAnswer with exactly one call to the "${tool.name}" tool.` }] as any[],
  };
  let out = await claude(meter, req);
  const toolOf = (o: any) => (o?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === tool.name)?.input;
  if (!toolOf(out)) out = await claude(meter, { ...req, messages: [...req.messages, { role: "assistant", content: out?.content ?? [] }, { role: "user", content: `Now answer with exactly one call to the "${tool.name}" tool.` }] });
  const u = toolOf(out);
  if (!u) throw new Error("Maya didn't answer — try again.");
  const moves = (Array.isArray(u.moves) ? u.moves : []).slice(0, ask ? 3 : 5).map(mkMove).filter((m: any) => m.title);
  if (ask) return { answer: String(u.answer ?? "").trim().slice(0, 2400), moves, model: out?.model ?? MK_MODEL };
  const item = (x: any) => ({ title: rs(x?.title, 140), detail: rs(x?.detail, 420), evidence: rs(x?.evidence, 260) });
  return {
    headline: rs(u.headline, 260),
    wins: (Array.isArray(u.wins) ? u.wins : []).slice(0, 5).map(item).filter((x: any) => x.title),
    flops: (Array.isArray(u.flops) ? u.flops : []).slice(0, 5).map(item).filter((x: any) => x.title),
    watch: (Array.isArray(u.watch) ? u.watch : []).slice(0, 3).map((x: unknown) => rs(x, 240)).filter(Boolean),
    changes: (Array.isArray(u.changes) ? u.changes : []).slice(0, 8).map((x: any) => ({ kind: ["confirmed", "new", "revised", "dropped"].includes(String(x?.kind)) ? String(x.kind) : "new", text: rs(x?.text, 260) })).filter((x: any) => x.text),
    moves, model: out?.model ?? MK_MODEL,
  };
}

/* ---------------------------------------------------------------------
   Feature: marketing_prospect_web — ENTERPRISE · Maya › Prospecting (2026-12-05, SQL 185).
   Finds target COMPANIES (never people) on the public web for a prospecting plan: company websites, business
   directories, association member lists, trade-fair exhibitor lists, press, and the public customer stories /
   case studies of the competitors the plan names. Each company's website is then opened to check it exists.
   POST { action: "mk_prospect_web", icp: { titles, countries, sizes, keywords, competitors, notes }, exclude: [domains], want? }
     → { accounts: [{ name, domain, country, city, sector, size, why, source_url, fit, verified }], searches }
   --------------------------------------------------------------------- */
const MK_PROSPECT_BRIEF = `You are the research assistant of Maya, the head of marketing of a B2B company. You find target COMPANIES that match an ideal-customer profile, using the web search tool. Rules:
- Companies only. Never collect, list or guess any person's name, e-mail, phone or social profile.
- Use public business sources: company websites, business directories, sector associations' member lists, trade-fair exhibitor lists, rankings, press releases, and the public customer stories / case studies / testimonials pages of the competitors named in the profile (their customers are often good targets).
- Only return a company if you saw its own website domain in the results; give that domain (e.g. "acme.es", no www, no path).
- Skip the competitors themselves, the domains in "exclude", and big consumer brands unless the profile asks for them.
- For each: name, domain, country (ISO-2), city if known, sector, size hint (employees) if known, why it fits (one sentence with the fact behind it), the URL where you found it, and fit 0–100.
- Search in the languages of the target countries (e.g. Spanish for ES, Portuguese for PT).
Finish with exactly one call to the "accounts" tool.`;
const MK_ACCOUNTS_TOOL = {
  name: "accounts",
  description: "The target companies found.",
  input_schema: {
    type: "object",
    properties: {
      accounts: {
        type: "array", maxItems: 40,
        items: {
          type: "object",
          properties: {
            name: { type: "string" }, domain: { type: "string" }, country: { type: "string" }, city: { type: "string" }, sector: { type: "string" },
            size: { type: "string" }, why: { type: "string" }, source_url: { type: "string" }, fit: { type: "number" },
          },
          required: ["name", "domain", "why"],
        },
      },
    },
    required: ["accounts"],
  },
};
/* Find people › Who to find (Base, 2026-12-07): from "About your company" (company_about, SQL 189) Maya proposes the
   roles, countries, sizes, sector words and competitors of a search. The person picks what goes in; nothing is saved here. */
const MK_SUGGEST_BRIEF = `You help Maya, the head of marketing of a B2B company, decide WHO to look for. From the company's own description (what it does, who it sells to, mission, goal, website) propose the ideal-customer profile of a search for buyers:
- titles: 6–12 job titles of the buyers and decision makers, most important first, in English AND in the languages of the target countries (e.g. "CFO", "Director Financiero", "Director Financeiro").
- countries: the target countries as English country names (e.g. "Spain"), most important first — the ones the description points to, or the company's home market if it says none.
- sizes: the company sizes (employees) that fit, only from: 1–10, 11–50, 51–200, 201–500, 501–1k, 1k–5k, 5k+.
- keywords: 5–12 words for the TARGET companies' sectors or types (not the seller's product), in the target languages too (e.g. "grupo empresarial", "holding", "distribución").
- competitors: 3–8 website domains of companies that sell the same thing to the same buyers (e.g. "acme.com", no www); use the web search to check them; never the company itself.
- why: one or two sentences on the reasoning, in the language of the description.
Keep what already fits in the current search and add what's missing. Business data only: never names, e-mails or phones of people. Finish with exactly one call to the "icp" tool.`;
const MK_SIZES = ["1–10", "11–50", "51–200", "201–500", "501–1k", "1k–5k", "5k+"];
const MK_ICP_TOOL = {
  name: "icp",
  description: "The proposed profile of the search.",
  input_schema: {
    type: "object",
    properties: {
      titles: { type: "array", items: { type: "string" }, maxItems: 14 },
      countries: { type: "array", items: { type: "string" }, maxItems: 10 },
      sizes: { type: "array", items: { type: "string", enum: MK_SIZES } },
      keywords: { type: "array", items: { type: "string" }, maxItems: 14 },
      competitors: { type: "array", items: { type: "string" }, maxItems: 10 },
      why: { type: "string" },
    },
    required: ["titles", "countries", "sizes", "keywords", "competitors"],
  },
};
async function mkProspectSuggest(b: any, meter: Spend[]) {
  const a = b?.about ?? {};
  const about = { website: rs(a.website, 200), about: rs(a.about, 1200), who_we_sell_to: rs(a.customers, 1200), mission: rs(a.mission, 600), goal: rs(a.goal, 600) };
  if (!about.about && !about.who_we_sell_to && !about.website) return { error: "Fill in About your company first (Settings › Your account).", code: "no_about" };
  const list = (v: unknown, n: number) => (Array.isArray(v) ? v : []).map((x) => rs(x, 120)).filter(Boolean).slice(0, n);
  const cur = b?.icp ?? {};
  const now = { titles: list(cur.titles, 20), countries: list(cur.countries, 12), sizes: list(cur.sizes, 7), keywords: list(cur.keywords, 15), competitors: list(cur.competitors, 10) };
  const own = webDomain(about.website);
  const msg = `The company: ${JSON.stringify({ name: rs(b?.company, 120), ...about })}\nThe search so far: ${JSON.stringify(now)}\nToday is ${new Date().toISOString().slice(0, 10)}.`;
  const ask = (ts: any[]) => claude(meter, { model: MK_MODEL, max_tokens: 3000, system: [{ type: "text", text: MK_SUGGEST_BRIEF }], tools: ts, messages });
  const tools: any[] = [{ type: "web_search_20250305", name: "web_search", max_uses: 4 }, MK_ICP_TOOL];
  let messages: any[] = [{ role: "user", content: msg }];
  let web = true, out: any = null;
  try { out = await ask(tools); }
  catch (e) {
    if (!/web.?search|server tool|not enabled|tool type/i.test(String((e as Error).message))) throw e;
    web = false; out = await ask([MK_ICP_TOOL]);
  }
  for (let i = 0; i < 4; i++) {
    const hit = (out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "icp");
    if (hit) { out = hit.input; break; }
    messages = [...messages, { role: "assistant", content: out?.content ?? [] }];
    if (out?.stop_reason !== "pause_turn") messages.push({ role: "user", content: `Now give the profile with exactly one call to the "icp" tool.` });
    out = await ask(web ? tools : [MK_ICP_TOOL]);
    if (i === 3) out = (out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "icp")?.input ?? null;
  }
  if (!out) return { error: "Maya couldn't put a proposal together this time — try again." };
  const uniq = (xs: string[]) => [...new Map(xs.map((x) => [x.toLowerCase(), x])).values()];
  return {
    titles: uniq(list(out.titles, 14)),
    countries: uniq(list(out.countries, 10)),
    sizes: list(out.sizes, 7).filter((x) => MK_SIZES.includes(x)),
    keywords: uniq(list(out.keywords, 14)),
    competitors: uniq(list(out.competitors, 10).map(webDomain).filter((d) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) && d !== own)),
    why: rs(out.why, 400),
    web,
  };
}

/* Maya › Campaigns (Base, 2026-12-08, SQL 193): Maya writes the e-mail of an automatic campaign from its GOAL (book a demo,
   buy on the website, reply…), the audience and About your company. Parts only (subject, preheader, paragraphs, call to
   action); the app builds the e-mail around them (greeting with {{first_name}}, sign-off, unsubscribe link) and the
   person edits and approves it before anything goes out. The app asks before using the AI. */
const MK_CAMP_GOALS: Record<string, string> = {
  demo: "book a short demo / meeting (the link is the booking page)",
  buy: "go to the website and buy or start (the link is the product or pricing page)",
  reply: "simply reply to the e-mail (no link needed; the call to action is a question they can answer in one line)",
  form: "answer a very short form (the link is the form)",
  content: "read or download something useful (the link is the content)",
  event: "sign up for an event or webinar (the link is the sign-up page)",
};
const MK_CAMP_BRIEF = `You are Maya, a senior B2B copywriter and the head of marketing of the company below. Write ONE e-mail of an automatic campaign that goes to the people of a list, one by one, from a real person's mailbox. It must feel written by a thoughtful person for THIS reader, earn their attention and move them to the campaign's GOAL — and land in the inbox, not in spam.

Structure (body = the "paragraphs", in this order):
1. An opening line about THEM: their role and the kind of company they run or work in (you may use {{company}} once, naturally) and a concrete situation they live — never a generic "I hope you're well".
2. The problem and what it costs them, specific to their world (1–2 sentences).
3. What we do differently and one concrete proof taken ONLY from About the company (a result, a number, a type of customer). Never invent facts, figures, names or customers.
4. A short list of 2–3 tangible outcomes for them, as ONE paragraph whose lines each start with "- " (each line one short sentence, starting with a capital letter).
5. The call to action: low-friction, a clear next step for the MAIN goal (e.g. "¿Te encaja una llamada de 30 minutos la semana que viene para verlo con vuestros datos?").
Then "ps": an optional P.S. (one sentence) that adds something useful — the secondary goal (e.g. "o simplemente responde a este correo con el mejor día para ti") or a light extra. Without the "P.S." / "P.D." prefix: the e-mail adds it.

Length and tone: 110–180 words in the body. Confident, warm, consultative; concrete; never pushy. No hype words ("free!!!", "guaranteed", "act now", "limited time"), no ALL CAPS, no emojis, at most one exclamation mark.
Language: write in the language asked with impeccable spelling, grammar, accents and punctuation. Every sentence, bullet, subject and preheader starts with a capital letter (sentence case; proper names and brands as they are written). In Spanish use ¿…? and ¡…!, and "tú" consistently unless the notes say "usted". Re-read everything before answering and fix any mistake.
Goals: the FIRST goal is the main one. ONE button for the main goal that has a link: cta_label is 2–5 words in sentence case (e.g. "Reservar una demo"), cta_url is that link (empty when no goal has a link). Never two buttons; mention other goals in the P.S. or the call to action, in words.
Do NOT write the greeting ("Hola {{first_name}},") nor the sign-off — the e-mail adds them. Never invent other {{fields}} than {{company}} and {{first_name}}.
subject: 3–7 words, sentence case, specific to them (may use {{company}}), no clickbait, no "Re:" tricks. Also 2 other subject options with a different angle. preheader: one sentence (≤ 90 characters) that adds to the subject.
why: one sentence on the angle you chose.
Finish with exactly one call to the "email" tool.`;
/* the second read (2026-12-08): an editor who makes the draft sharper and fixes every mistake, for new e-mails and improvements alike */
const MK_CAMP_EDITOR = `You are the demanding editor of B2B sales e-mails at the company below. You get the campaign and a DRAFT written by a colleague. Turn it into the best e-mail this reader could receive this week — then give it with one call to the "email" tool.
Go through it line by line:
- The first line: would a busy person in that role read on? Make it specific to their world and their likely situation; cut throat-clearing ("Espero que estés bien", "Me pongo en contacto contigo porque…").
- Every sentence must earn its place: cut filler and clichés ("en el entorno actual", "soluciones innovadoras", "llevar al siguiente nivel", "sinergias", "no dudes en contactarme", "a medida", "líder del sector").
- Concrete beats abstract: outcomes, timeframes, numbers and customer types — ONLY those in About the company; never invent anything.
- Short sentences, active voice, a natural rhythm, like a sharp person writes to a peer; no robotic or repetitive structures.
- The list: 2–3 parallel, tangible outcomes for THEM, each a short sentence starting with a capital letter, as one paragraph with lines starting "- ".
- The call to action: one clear, specific, easy "yes". The P.S.: useful (the secondary goal or a light extra), never a repetition.
- Subject: specific, honest, makes them curious, 3–7 words, sentence case; the 2 alternatives take truly different angles. Preheader: adds information, doesn't repeat the subject.
- Spelling, grammar, accents, punctuation and capitals: perfect (in Spanish ¿…? ¡…!, "tú" consistently unless the notes say "usted").
- Keep the writer's rules: 110–180 words in the body, its structure, no greeting and no sign-off (the e-mail adds them), only {{company}} and {{first_name}} as fields, one button for the main goal with its link.
"why": one sentence, in the e-mail's language, on the angle and what you sharpened.`;
const MK_CAMP_TOOL = {
  name: "email",
  description: "The campaign e-mail, in parts.",
  input_schema: {
    type: "object",
    properties: {
      subject: { type: "string" },
      subjects: { type: "array", items: { type: "string" }, maxItems: 3, description: "Two other subject options." },
      preheader: { type: "string" },
      paragraphs: { type: "array", items: { type: "string" }, minItems: 3, maxItems: 6, description: "The body in order; the list of outcomes is ONE item whose lines start with \"- \"." },
      ps: { type: "string", description: "Optional P.S., one sentence, without the P.S. prefix." },
      cta_label: { type: "string" },
      cta_url: { type: "string" },
      why: { type: "string", description: "One sentence: the angle chosen and why, in the e-mail's language." },
    },
    required: ["subject", "paragraphs", "cta_label"],
  },
};
/* each person in their own language (Base 2026-12-09, SQL 200): an e-mail translated as a native writer of that language
   would write it — the same parts, placeholders, links and list lines. The app asks for it when it saves; seq_prepare
   for what Maya writes by herself (maya.langs). */
const MK_LANG_NAME: Record<string, string> = { es: "Spanish", en: "English", pt: "Portuguese", fr: "French", de: "German", it: "Italian" };
const MK_TR_TOOL = {
  name: "email", description: "The translated e-mail, in the same parts.",
  input_schema: { type: "object", properties: {
    subject: { type: "string" }, subjects: { type: "array", items: { type: "string" }, maxItems: 3 }, preheader: { type: "string" },
    paragraphs: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 8 }, ps: { type: "string" }, cta_label: { type: "string" },
  }, required: ["subject", "paragraphs"] },
};
async function mkCampaignTranslate(b: any, meter: Spend[]) {
  const to = String(b?.to ?? ""), from = String(b?.from ?? "es");
  if (!MK_LANG_NAME[to]) return { error: "That language isn't supported." };
  const src = b?.mail ?? {};
  const list = (v: unknown, n: number, m = 1200) => (Array.isArray(v) ? v : []).map((x) => rs(x, m)).filter(Boolean).slice(0, n);
  // paragraphs keep their own lines (a list is "- " lines)
  const paras = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => String(x ?? "").split(/\n/).map((l) => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n").slice(0, 1200)).filter(Boolean).slice(0, 8);
  const mail = { subject: rs(src.subject, 160), subjects: list(src.subjects, 3, 160), preheader: rs(src.preheader, 200), paragraphs: paras(src.paragraphs), ps: rs(src.ps, 300), cta_label: rs(src.cta_label, 80) };
  if (!mail.subject || !mail.paragraphs.length) return { error: "Nothing to translate." };
  const system = `You are a native ${MK_LANG_NAME[to]} B2B copywriter. Translate the e-mail from ${MK_LANG_NAME[from] ?? from} into ${MK_LANG_NAME[to]} so it reads as if it had been written in ${MK_LANG_NAME[to]} from the start: natural and idiomatic, the same tone, length and structure, the professional register a native would use for a first business e-mail. Keep exactly: placeholders like {{first_name}} or {{company}}, URLs, product and company names, numbers; one paragraph for each paragraph; a paragraph whose lines start with "- " stays a list with the same lines. Sentence case for the subject, a capital letter at the start of every sentence. Answer with one call to the "email" tool.`;
  let messages: any[] = [{ role: "user", content: `The e-mail: ${JSON.stringify(mail)}` }];
  const ask = () => claude(meter, { model: MK_MODEL, max_tokens: 2600, system: [{ type: "text", text: system }], tools: [MK_TR_TOOL], tool_choice: /haiku/i.test(MK_MODEL) ? { type: "tool", name: "email" } : { type: "auto" }, messages });
  const pick = (o: any) => (o?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "email")?.input ?? null;
  let out: any = await ask(); let got = pick(out);
  if (!got) { messages = [...messages, { role: "assistant", content: out?.content ?? [] }, { role: "user", content: `Give the translation with one call to the "email" tool.` }]; out = await ask(); got = pick(out); }
  if (!got || !Array.isArray(got.paragraphs) || !got.paragraphs.length) return { error: "Maya couldn't translate it this time — try again." };
  const cap1 = (t: string) => t.replace(/^(\s*(?:[-•]\s*)?[¿¡"«(]*)(\p{Ll})/u, (_m, a: string, c: string) => a + c.toUpperCase());
  return {
    subject: cap1(rs(got.subject, 160)), subjects: list(got.subjects, 3, 160).map(cap1), preheader: rs(got.preheader, 200),
    paragraphs: (got.paragraphs as unknown[]).map((v) => String(v ?? "").split(/\n/).map((l) => cap1(l.trim())).filter(Boolean).join("\n").slice(0, 1200)).filter(Boolean).slice(0, 8),
    ps: rs(got.ps, 300), cta_label: cap1(rs(got.cta_label, 80)),
  };
}
/** the same hash as the app's grow.ts srcKey: what a translation was made from */
const trKey = (m: any): string => {
  const s = JSON.stringify([m?.subject ?? "", m?.preheader ?? "", m?.paragraphs ?? [], m?.cta_label ?? "", m?.ps ?? ""]);
  let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

async function mkCampaignWrite(b: any, meter: Spend[]) {
  const a = b?.about ?? {};
  // several goals (2026-12-08): the first is the main one; each goal may have its link
  const goals = (Array.isArray(b?.goals) && b.goals.length ? b.goals : [b?.goal ?? "demo"]).map((g: unknown) => String(g)).filter((g: string) => MK_CAMP_GOALS[g]).slice(0, 6);
  if (!goals.length) goals.push("demo");
  const links: Record<string, string> = {};
  for (const g of goals) { const u = rs(b?.links?.[g] ?? (g === goals[0] ? b?.url : ""), 400); if (u && g !== "reply") links[g] = u; }
  const goal = goals[0];
  const mainLink = goals.map((g: string) => links[g]).find(Boolean) ?? "";
  const list = (v: unknown, n: number, m = 160) => (Array.isArray(v) ? v : []).map((x) => rs(x, m)).filter(Boolean).slice(0, n);
  const brief = {
    goals: goals.map((g: string, i: number) => ({ main: i === 0, goal: MK_CAMP_GOALS[g], link: links[g] || undefined })),
    language: rs(b?.lang, 10) || "es",
    extra_notes: rs(b?.notes, 800) || undefined,
    audience: { list: rs(b?.audience?.name, 160), rules: rs(b?.audience?.description, 400), people_like: (Array.isArray(b?.audience?.sample) ? b.audience.sample : []).slice(0, 5).map((x: any) => ({ role: rs(x?.job, 80), company: rs(x?.company, 80), country: rs(x?.country, 40) })) },
    about_the_company: { name: rs(b?.company, 120), website: rs(a.website, 200), what_we_do: rs(a.about, 1200), who_we_sell_to: rs(a.customers, 1000), mission: rs(a.mission, 400), goal: rs(a.goal, 400) },
    previous_version: b?.previous ? { subject: rs(b.previous.subject, 120), paragraphs: list(b.previous.paragraphs, 4, 600) } : undefined,
  };
  if (!brief.about_the_company.what_we_do && !brief.about_the_company.who_we_sell_to && !brief.about_the_company.website) return { error: "Fill in About your company first (Settings › Your account) — Maya writes from it.", code: "no_about" };
  /** one call that must end in the "email" tool (asked once more if the model answers in words first) */
  const callTool = async (system: string, content: string): Promise<any> => {
    let messages: any[] = [{ role: "user", content }];
    const ask = () => claude(meter, { model: MK_MODEL, max_tokens: 2600, system: [{ type: "text", text: system }], tools: [MK_CAMP_TOOL],
      // some models (Sonnet 5.5) refuse a forced tool_choice ("tool"/"any"): let it choose; the brief says to call the tool, and it's asked once more
      tool_choice: /haiku/i.test(MK_MODEL) ? { type: "tool", name: "email" } : { type: "auto" }, messages });
    const pick = (o: any) => (o?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "email")?.input ?? null;
    let out: any = await ask();
    let got = pick(out);
    if (!got) { messages = [...messages, { role: "assistant", content: out?.content ?? [] }, { role: "user", content: `Give the e-mail with one call to the "email" tool.` }]; out = await ask(); got = pick(out); }
    return got;
  };
  // improve the e-mail on screen with what the person asked (2026-12-08), or write a new one (another angle when there was one)
  const ask = rs(b?.improve, 600);
  const cur = b?.current ? { subject: rs(b.current.subject, 160), preheader: rs(b.current.preheader, 200), paragraphs: list(b.current.paragraphs, 6, 1200), cta_label: rs(b.current.cta_label, 80), ps: rs(b.current.ps, 300) } : null;
  const camp = `Campaign: ${JSON.stringify(brief)}`;
  // a sequence (SQL 196): e-mail #k for people who got the earlier ones and didn't reply, or a challenger to beat the best version so far
  const sq = b?.sequence && typeof b.sequence === "object" ? b.sequence : null;
  const k = Math.max(1, Number(sq?.step) || 1);
  const rnd = Math.max(0, Number(b?.round) || 0);
  const seqNote = rnd >= 2
    ? `\n\nThis is the e-mail of ROUND ${rnd} of the campaign: it goes to people who already got the earlier e-mails some weeks or months ago and never replied. What they got before and how each e-mail did (sent, open, click and reply rates): ${JSON.stringify(sq?.previous ?? [])}. Write a FRESH e-mail that reopens the conversation with something new and timely — a new angle, an insight, a short case, a simple question — never a repeat of an earlier subject or opening, never "just checking in" or "following up"; it may say lightly that you wrote a while ago. 90–150 words in the body (this overrides the 110–180). Learn from the results: lean on what got opens, clicks and replies, avoid what didn't.`
    : !sq ? "" : b?.challenger
    ? `\n\nThis campaign tests versions of e-mail #${k}${k > 1 ? " (a follow-up: 60–130 words)" : ""}. How the versions did so far (sent, open, click and reply rates): ${JSON.stringify(b.challenger)}. Write a NEW challenger that keeps what made the best one work and changes ONE lever (the subject, the opening angle or the call to action) to beat it. Learn from the numbers.`
    : k > 1
      ? `\n\nThis is e-mail #${k} of a sequence, for people who got the earlier e-mails and haven't replied. The earlier e-mails and how they did: ${JSON.stringify(sq.previous ?? [])}. Write a follow-up that brings something NEW (another angle, a useful insight, a short case, a simpler ask) — never "just following up"; 60–130 words in the body (this overrides the 110–180); it may refer lightly to the earlier e-mail; never guilt-trip. Learn from the results: lean on what got opens, clicks and replies, avoid what didn't.`
      : `\n\nThis is e-mail #1 of a sequence: the first one every new person gets.${sq.previous?.length ? ` Earlier versions and how they did: ${JSON.stringify(sq.previous)}. Learn from them.` : ""}`;
  const first = ask && cur
    ? `${camp}${seqNote}\n\nThe CURRENT e-mail: ${JSON.stringify(cur)}\n\nImprove the current e-mail with this request from the person: "${ask}". Apply the request fully; keep what it doesn't touch unless it breaks a rule.`
    : `${camp}${seqNote}${brief.previous_version ? "\nWrite a NEW version with a different angle from the previous one." : ""}`;
  const draft = await callTool(MK_CAMP_BRIEF, first);
  if (!draft) return { error: "Maya couldn't write it this time — try again." };
  // the editor's read: sharper and without mistakes (if it fails, the draft goes as it is)
  let edited: any = null;
  try { edited = await callTool(MK_CAMP_EDITOR, `${camp}${rnd >= 2 ? `\n\nThis is the e-mail of round ${rnd} (people who got the earlier e-mails a while ago): 90–150 words in the body, nothing repeated from before.` : k > 1 ? `\n\nThis is follow-up e-mail #${k} of a sequence: 60–130 words in the body.` : ""}\n\n${ask ? `The person asked: "${ask}" — the final e-mail must still do it.\n\n` : ""}DRAFT: ${JSON.stringify(draft)}`); } catch { /* the draft goes */ }
  const hit = edited && Array.isArray(edited.paragraphs) && edited.paragraphs.length >= 2 ? edited : draft;
  const url = mainLink || rs(hit.cta_url, 400);
  // the first letter of every sentence, bullet, subject and button in capitals (the model sometimes writes them lower-case)
  const cap1 = (x: string) => x.replace(/^(\s*(?:[-•]\s*)?[¿¡"«(]*)(\p{Ll})/u, (_m, a: string, c: string) => a + c.toUpperCase());
  // after a full stop of a real word (3+ letters, a number or a closing mark) — not after "p. ej." or "Sr."
  const capText = (x: string) => cap1(x).replace(/(\p{L}{3,}|\d|[)"»])([.!?…]\s+[¿¡"«(]*)(\p{Ll})/gu, (_m, w: string, a: string, c: string) => w + a + c.toUpperCase());
  // a paragraph keeps its own lines (the list of outcomes: "- " per line)
  const para = (v: unknown) => String(v ?? "").split(/\n/).map((l) => capText(l.replace(/[ \t]+/g, " ").trim())).filter(Boolean).join("\n").slice(0, 1200);
  return {
    subject: cap1(rs(hit.subject, 120)), subjects: list(hit.subjects, 3, 120).map(cap1), preheader: capText(rs(hit.preheader, 140)),
    paragraphs: (Array.isArray(hit.paragraphs) ? hit.paragraphs : []).map(para).filter(Boolean).slice(0, 6),
    ps: capText(rs(hit.ps, 300)).replace(/^(p\.?\s?s\.?|p\.?\s?d\.?)\s*[:\-–]?\s*/i, ""),
    cta_label: url ? cap1(rs(hit.cta_label, 60)) : "", cta_url: url, why: rs(hit.why, 300), goal,
  };
}

/* ---------------------------------------------------------------------
   Maya › Campaigns as a sequence that learns (Base, 2026-12-08, SQL 196) — seq_prepare (cron, when mk_recurring.ai_due):
   · A/B: an e-mail with 2+ active versions and enough sends (each ≥ 40, or ≥ 15 after 14 days) → the best (replies,
     then clicks, then opens) stays, the others retire with their numbers; with "A/B" on Maya writes a new challenger
     (also when one version alone has ≥ 30 sends) — up to 8 versions per e-mail;
   · the next follow-up: people already got the last written e-mail and the sequence has room (max, ≤ 6) → Maya writes
     it from the earlier e-mails and how they did.
   Only for campaigns with "Maya writes the next ones" on (seq.auto) — that switch is the person's yes to the AI.
   Within the company's AI allowance; tokens on the campaign's creator.
   --------------------------------------------------------------------- */
const C_GREET: Record<string, string> = { es: "Hola {{first_name}},", en: "Hi {{first_name}},", pt: "Olá {{first_name}},", it: "Ciao {{first_name}},", de: "Hallo {{first_name}},", fr: "Bonjour {{first_name}}," };
const C_BYE: Record<string, string> = { es: "Un saludo,", en: "Best,", pt: "Cumprimentos,", it: "Un saluto,", de: "Viele Grüße,", fr: "Bien à vous," };
const C_UNSUB: Record<string, [string, string]> = { es: ["¿Prefieres no recibir más correos?", "Darte de baja"], en: ["Rather not hear from us?", "Unsubscribe"], pt: ["Prefere não receber mais e-mails?", "Cancelar subscrição"], it: ["Preferisci non ricevere altre e-mail?", "Annulla l'iscrizione"], de: ["Keine E-Mails mehr?", "Abmelden"], fr: ["Vous préférez ne plus recevoir d'e-mails ?", "Se désabonner"] };
const C_PS: Record<string, string> = { es: "P. D.:", en: "P.S.", pt: "P.S.", it: "P.S.", de: "PS:", fr: "P.-S. :" };
const cEsc = (x: string) => String(x ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const campUrlSrv = (u: string) => { const t = String(u ?? "").trim(); return !t ? "" : /^(https?:|mailto:)/i.test(t) ? t : `https://${t}`; };
/** the app's grow.ts campHtml — keep them equal */
function campHtmlSrv(m: any, lang: string, signature: string | { text?: string; html?: string }): string {
  const sg = typeof signature === "string" ? { text: signature } : signature;
  const p = (x: string, st = "margin:0 0 14px") => `<p style="${st}">${x}</p>`;
  const url = campUrlSrv(m.cta_url);
  const sig = sg.html?.trim() ? "" : cEsc(sg.text ?? "").replace(/\n/g, "<br>");
  const [uq, ul] = C_UNSUB[lang] ?? C_UNSUB.en;
  const block = (x: string): string => {
    const lines = x.split("\n").map((l) => l.trim()).filter(Boolean);
    const items = lines.filter((l) => /^[-•]\s+/.test(l));
    if (items.length >= 2 && items.length === lines.length) return `<ul style="margin:0 0 16px;padding-left:20px">${items.map((l) => `<li style="margin:0 0 6px">${cEsc(l.replace(/^[-•]\s+/, ""))}</li>`).join("")}</ul>`;
    if (items.length >= 2) { const head = lines.filter((l) => !/^[-•]\s+/.test(l)); return p(cEsc(head.join(" "))) + block(items.join("\n")); }
    return p(cEsc(x).replace(/\n/g, "<br>"));
  };
  return `<div style="font-size:15px;line-height:1.6;color:#1b1f1b">${[
    p(C_GREET[lang] ?? C_GREET.en),
    ...(m.paragraphs ?? []).filter((x: string) => String(x).trim()).map(block),
    m.cta_label && url ? `<p style="margin:6px 0 22px"><a href="${cEsc(url)}" style="display:inline-block;background:#0f3d2e;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px">${cEsc(m.cta_label)}</a></p>` : "",
    p(`${C_BYE[lang] ?? C_BYE.en}${sig ? `<br>${sig}` : ""}`, sg.html?.trim() ? "margin:0 0 10px" : undefined),
    sg.html?.trim() ? `<div style="margin:0 0 14px">${sg.html}</div>` : "",
    m.ps?.trim() ? p(`<b>${C_PS[lang] ?? C_PS.en}</b> ${cEsc(m.ps.trim())}`, "margin:16px 0 0;color:#3a4741") : "",
    p(`${cEsc(uq)} <a href="{{unsubscribe_url}}" style="color:#8a948f">${cEsc(ul)}</a>`, "margin:24px 0 0;font-size:12px;color:#8a948f"),
  ].join("")}</div>`;
}
const SEQ_WAIT = [0, 3, 4, 7, 10, 14];
/* the rounds of "everyone again" — the same dates as grow.ts roundDate and marketing-hub seqRoundDate */
const rdDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
function rdAdd(day: string, n: number, unit: string): string {
  const [y, mo, d] = day.split("-").map(Number);
  if (unit !== "months") return new Date(Date.UTC(y, mo - 1, d + (unit === "weeks" ? 7 : 1) * n)).toISOString().slice(0, 10);
  const tm = mo - 1 + n, yy = y + Math.floor(tm / 12), mm = ((tm % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, "0")}-${String(Math.min(d, new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate())).padStart(2, "0")}`;
}
const rdDate = (m: any, from: string, n: number) => rdAdd(from, (n - 1) * Math.max(1, Number(m.again) || 1), m.again_unit === "weeks" || m.again_unit === "days" ? m.again_unit : "months");
/** the campaign's signature for campHtmlSrv: its HTML (yours, with pictures) when chosen, else the text */
const sigSrv = (m: any) => (m?.sig_mode === "html" && String(m?.sig_html ?? "").trim() ? { html: String(m.sig_html) } : String(m?.signature ?? ""));
const rdNow = (m: any, from: string, today: string) => { if (!(Number(m.again) > 0)) return 1; let n = 1; while (n < 400 && rdDate(m, from, n + 1) <= today) n++; return n; };
async function seqPrepareOne(admin: any, s: any, meter: Spend[]): Promise<string[]> {
  const m = s.maya ?? {}, seq = m.seq ?? {}, steps: any[] = Array.isArray(seq.steps) ? JSON.parse(JSON.stringify(seq.steps)) : [];
  const did: string[] = [];
  if (!seq.auto || !steps.length) return did;
  const { data: rows } = await admin.rpc("mk_seq_stats", { p_series: s.id });
  const stat = (k: number, v: string) => ((rows ?? []) as any[]).find((r) => r.step === k && r.variant === v) ?? { sent: 0, opened: 0, clicked: 0, replied: 0, first_at: null };
  const pc = (a: number, n: number) => (n ? Math.round((1000 * a) / n) / 10 : null);
  const card = (k: number, v: any) => { const x = stat(k, String(v.id)); return { version: v.id, retired: !!v.retired, subject: v.mail?.subject, opening: v.mail?.paragraphs?.[0], cta: v.mail?.cta_label, sent: x.sent, open_pct: pc(x.opened, x.sent), click_pct: pc(x.clicked, x.sent), reply_pct: pc(x.replied, x.sent) }; };
  const history = () => steps.map((st, i) => ({ email: i + 1, wait_days: i ? st.wait_days : 0, versions: (st.variants ?? []).map((v: any) => card(i + 1, v)) }));
  const [{ data: ab }, { data: tn }] = await Promise.all([
    admin.from("company_about").select("website, about, customers, mission, goal").eq("tenant_id", s.tenant_id).maybeSingle(),
    admin.from("tenants").select("name").eq("id", s.tenant_id).maybeSingle(),
  ]);
  const listIds: string[] = Array.isArray(m.list_ids) ? m.list_ids : [];
  const { data: ls } = listIds.length ? await admin.from("marketing_lists").select("name").in("id", listIds) : { data: [] };
  const base = { goals: m.goals ?? ["demo"], links: m.links ?? {}, notes: m.notes ?? "", lang: s.lang || "es", company: (tn as any)?.name ?? "", about: ab ?? {}, audience: { name: ((ls ?? []) as any[]).map((l) => l.name).join(", ") } };
  const letter = (vs: any[]) => { const used = new Set(vs.map((v) => String(v.id))); for (let c = 65; c < 91; c++) { const L = String.fromCharCode(c); if (!used.has(L)) return L; } return `V${vs.length + 1}`; };
  const fresh = (mail: any, id: string) => ({ id, mail, html: campHtmlSrv(mail, s.lang || "es", sigSrv(m)), by: "maya", written_at: new Date().toISOString() });
  // 1 · A/B rounds
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i], vs: any[] = st.variants ?? [], act = vs.filter((v) => !v.retired && v.html);
    if (act.length >= 2) {
      const xs = act.map((v) => ({ v, ...stat(i + 1, String(v.id)) }));
      const old = xs.map((x) => (x.first_at ? Date.parse(x.first_at) : Date.now())).reduce((a, b) => Math.min(a, b), Date.now());
      const enough = xs.every((x) => x.sent >= 40) || (xs.every((x) => x.sent >= 15) && Date.now() - old > 14 * 864e5);
      if (!enough) continue;
      const r = (x: any) => [x.sent ? x.replied / x.sent : 0, x.sent ? x.clicked / x.sent : 0, x.sent ? x.opened / x.sent : 0];
      xs.sort((a, b) => { const ra = r(a), rb = r(b); return rb[0] - ra[0] || rb[1] - ra[1] || rb[2] - ra[2]; });
      xs.slice(1).forEach((x) => { x.v.retired = new Date().toISOString(); x.v.result = card(i + 1, x.v); });
      xs[0].v.winner_at = new Date().toISOString();
      did.push(`e-mail ${i + 1}: version ${xs[0].v.id} won`);
    }
    const live = vs.filter((v) => !v.retired && v.html);
    // a new iteration (2026-12-10): one version only, it has gone to enough people and is a week old — Maya writes a
    // better one from how it did (and the earlier iterations), and it replaces it for whoever gets this e-mail next
    if (!seq.ab && live.length === 1 && vs.length < 26) {
      const x0 = stat(i + 1, String(live[0].id)), age = Date.now() - Date.parse(live[0].written_at || s.created_at || new Date().toISOString());
      if ((x0.sent >= 40 || (x0.sent >= 15 && age > 21 * 864e5)) && age > 7 * 864e5) {
        const w = await mkCampaignWrite({ ...base, sequence: { step: i + 1, previous: history() }, challenger: vs.map((v) => card(i + 1, v)) }, meter);
        if (!(w as any).error && (w as any).paragraphs?.length) {
          const id = letter(vs);
          live[0].retired = new Date().toISOString(); live[0].result = card(i + 1, live[0]);
          vs.push(fresh(w, id)); st.variants = vs; did.push(`e-mail ${i + 1}: iteration ${vs.length} written`);
        }
        continue;
      }
    }
    if (seq.ab && live.length === 1 && vs.length < 8 && stat(i + 1, String(live[0].id)).sent >= 30) {
      const w = await mkCampaignWrite({ ...base, sequence: { step: i + 1 }, challenger: vs.map((v) => card(i + 1, v)) }, meter);
      if (!(w as any).error && (w as any).paragraphs?.length) { const id = letter(vs); vs.push(fresh(w, id)); st.variants = vs; did.push(`e-mail ${i + 1}: new version ${id}`); }
    }
  }
  // 2 · the next follow-up
  // e-mail 2, 3… up to 8 (2026-12-10): only with an "everyone again" period — it's the wait before each next e-mail
  const gapDays = Number(m.again) > 0 ? Math.max(1, Number(m.again)) * (m.again_unit === "days" ? 1 : m.again_unit === "weeks" ? 7 : 30) : 0;
  const lastI = steps.length - 1, max = gapDays ? 2 : 1;   // 2026-12-15: e-mail 1 and one follow-up, never more
  const lastLive = (steps[lastI]?.variants ?? []).filter((v: any) => !v.retired && v.html);
  const lastSent = lastLive.reduce((n: number, v: any) => n + stat(lastI + 1, String(v.id)).sent, 0);
  if (steps.length < max && lastLive.length && lastSent > 0) {
    const w = await mkCampaignWrite({ ...base, sequence: { step: steps.length + 1, previous: history() } }, meter);
    if (!(w as any).error && (w as any).paragraphs?.length) {
      steps.push({ id: `s${Date.now().toString(36)}`, wait_days: gapDays, variants: [fresh(w, "A")] });
      did.push(`e-mail ${steps.length} written`);
    }
  }
  // 3 · "everyone again" (SQL 197): the open round's e-mail, and the next one from its draft day (draft_days before it
  //     opens) — a NEW e-mail from what the earlier ones taught; you're told, so you can read it (and give your OK)
  const rounds: any[] = Array.isArray(seq.rounds) ? JSON.parse(JSON.stringify(seq.rounds)) : [];
  const told: { n: number; at: string }[] = [];
  if (Number(m.again) > 0 && m.rounds_by_date === true) {   // 2026-12-10: off — e-mail 2, 3… per person instead
    const today = rdDay(), from = String(m.again_from || s.only_since || s.created_at || today).slice(0, 10);
    const cur = rdNow(m, from, today);
    for (const n of [cur, cur + 1]) {
      if (n < 2 || rounds.some((r) => Number(r.n) === n && r.html)) continue;
      const at = rdDate(m, from, n);
      if (n > cur && rdAdd(at, -Math.max(1, Number(m.draft_days) || 3), "days") > today) continue;   // not its draft day yet
      const past = [...history(), ...rounds.filter((r) => Number(r.n) < n && r.mail).map((r) => { const x = stat(0, `R${r.n}`); return { round: r.n, subject: r.mail.subject, opening: r.mail.paragraphs?.[0], sent: x.sent, open_pct: pc(x.opened, x.sent), click_pct: pc(x.clicked, x.sent), reply_pct: pc(x.replied, x.sent) }; })];
      const w = await mkCampaignWrite({ ...base, sequence: { step: 1, previous: past }, round: n }, meter);
      if ((w as any).error || !(w as any).paragraphs?.length) continue;
      const row = { n, at, mail: w, html: campHtmlSrv(w, s.lang || "es", sigSrv(m)), by: "maya", written_at: new Date().toISOString(), ok_at: null };
      const i = rounds.findIndex((r) => Number(r.n) === n);
      if (i >= 0) rounds[i] = row; else rounds.push(row);
      rounds.sort((a, b) => Number(a.n) - Number(b.n));
      did.push(`round ${n}: new e-mail written`); told.push({ n, at });
    }
  }
  // 4 · each person in their own language: what has no current translation into the languages the lists need
  const langs: string[] = (Array.isArray(m.langs) ? m.langs : []).filter((L: string) => MK_LANG_NAME[L] && L !== (s.lang || "es"));
  if (m.auto_lang !== false && langs.length) {
    const trIn = async (o: any) => {
      if (!o?.mail || !o?.html) return false;
      const key = trKey(o.mail); let ch = false;
      o.tr = o.tr && typeof o.tr === "object" ? o.tr : {};
      for (const L of langs) {
        if (o.tr[L]?.src === key) continue;
        const t = await mkCampaignTranslate({ mail: o.mail, from: s.lang || "es", to: L }, meter);
        if ((t as any).error) continue;
        const ml = { ...o.mail, ...(t as any), cta_url: o.mail.cta_url, why: undefined };
        o.tr[L] = { mail: ml, src: key, html: campHtmlSrv(ml, L, sigSrv(m)) }; ch = true;
      }
      return ch;
    };
    let n = 0;
    for (const st of steps) for (const v of (st.variants ?? []) as any[]) if (!v.retired && await trIn(v)) n++;
    for (const r of rounds) if (await trIn(r)) n++;
    if (n) did.push(`${n} e-mail${n === 1 ? "" : "s"} translated (${langs.join(", ")})`);
  }
  if (did.length) {
    const first = (steps[0]?.variants ?? []).find((v: any) => !v.retired && v.html);
    await admin.from("mk_recurring").update({
      maya: { ...m, seq: { ...seq, steps, rounds, log: [...(Array.isArray(seq.log) ? seq.log : []), ...did.map((t) => ({ at: new Date().toISOString(), t }))].slice(-30) } },
      ...(first ? { emails: [{ subject: first.mail.subject, preheader: first.mail.preheader || null, body_html: first.html }] } : {}),
      updated_at: new Date().toISOString(),
    }).eq("id", s.id);
    // tell the campaign's owner: a round's e-mail is ready to read (it goes on its day — after their OK when asked)
    for (const t of told) {
      if (!s.created_by) break;
      try {
        await admin.rpc("alert_push", { p_user: s.created_by, p_tenant: s.tenant_id, p_kind: "mk_round", p_title: `${s.name} · round ${t.n}`,
          p_body: m.round_ok ? `Read it and give your OK — it goes on ${t.at}` : `Read it before it goes on ${t.at}`, p_ref_type: "mk_campaign", p_ref_id: s.id, p_at: null });
      } catch { /* never block */ }
    }
  }
  return did;
}
async function seqPrepare() {
  const admin = createClient(URL, SVC_KEY);
  const deadline = Date.now() + 120_000;
  const { data: ss } = await admin.from("mk_recurring").select("*").eq("kind", "maya").eq("status", "active").not("ai_due", "is", null).lte("ai_due", new Date().toISOString()).order("ai_due").limit(3);
  const out: any[] = [];
  for (const s of (ss ?? []) as any[]) {
    if (Date.now() > deadline - 45_000) break;
    await admin.from("mk_recurring").update({ ai_due: null }).eq("id", s.id);   // taken (a failure waits for the next send date)
    const { data: allow } = await admin.rpc("ai_allowance_for", { p_tenant: s.tenant_id });
    if (!(allow as any)?.allowed) { await admin.from("mk_recurring").update({ last_error: (allow as any)?.reason === "limit" ? "This month's AI allowance is used up — Maya can't write the next e-mails." : "AI is switched off for your company — Maya can't write the next e-mails." }).eq("id", s.id); continue; }
    const meter: Spend[] = [];
    try { out.push({ id: s.id, did: await seqPrepareOne(admin, s, meter) }); }
    catch (e) { await admin.from("mk_recurring").update({ last_error: `Maya couldn't write the next e-mail: ${String((e as Error)?.message ?? e).slice(0, 200)}` }).eq("id", s.id); }
    finally { if (meter.length && s.created_by) { try { await admin.from("platform_ai_usage").insert(meter.map((x) => ({ tenant_id: s.tenant_id, user_id: s.created_by, feature: "marketing_campaign_seq", model: x.model, input_tokens: x.input, output_tokens: x.output, ref_id: s.id }))); } catch { /* never block */ } } }
  }
  return { ok: true, out };
}

const webDomain = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:@\s]/)[0];
async function siteAlive(domain: string): Promise<boolean> {
  for (const url of [`https://${domain}`, `https://www.${domain}`]) {
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 6000);
      const r = await fetch(url, { method: "GET", redirect: "follow", signal: ctl.signal, headers: { "User-Agent": "Mozilla/5.0 (compatible; NextCRM-check/1.0)" } });
      clearTimeout(tm); try { await r.body?.cancel(); } catch { /* fine */ }
      if (r.status < 500) return true;
    } catch { /* next */ }
  }
  return false;
}
/* ---------------------------------------------------------------------
   Feature: marketing_prospect_expand — Maya › Find people, engine v2 (2026-12-10, Base).
   Server job (x-cs-cron, from the "lusha" function, once per search and again when its roles change): the roles of a
   search as people actually write them in the countries asked for — local languages, abbreviations, synonyms — so
   Lusha's title filter finds far more of the same people. A cheap model (AI_MODEL_PROSPECT, Haiku by default), one
   short call, metered to the search's owner.
   --------------------------------------------------------------------- */
const PROSPECT_MODEL = Deno.env.get("AI_MODEL_PROSPECT") || "claude-haiku-5-5";
/** the model that looks for companies on the web (AI_MODEL_PROSPECT_WEB; Sonnet unless set) */
const PROSPECT_WEB_MODEL = Deno.env.get("AI_MODEL_PROSPECT_WEB") || MK_MODEL;
const MK_TITLES_TOOL = {
  name: "titles",
  description: "The job titles to search for.",
  input_schema: { type: "object", properties: { titles: { type: "array", maxItems: 45, items: { type: "string" } } }, required: ["titles"] },
};
async function mkProspectExpand(b: any, meter: Spend[]) {
  const list = (v: unknown, n: number) => (Array.isArray(v) ? v : []).map((x) => rs(x, 80)).filter(Boolean).slice(0, n);
  const titles = list(b?.titles, 30), countries = list(b?.countries, 15), words = list(b?.keywords, 10);
  if (!titles.length) return { titles: [] };
  const system = `You help a B2B prospecting search. Given job titles, list the OTHER ways people write the very same roles on LinkedIn and in B2B databases in the countries given: the countries' languages and English, abbreviations (CFO, COO…), word orders, "Head of / Director of / Responsable de / Diretor de" forms, with and without accents. Same role and same seniority only — never a broader, junior or different role. No titles already given. Short titles, as people write them. Up to 40. Answer with exactly one call to the "titles" tool.`;
  const out = await claude(meter, {
    model: PROSPECT_MODEL, max_tokens: 900, system: [{ type: "text", text: system }],
    tools: [MK_TITLES_TOOL], tool_choice: { type: "tool", name: "titles" },
    messages: [{ role: "user", content: `Job titles: ${JSON.stringify(titles)}\nCountries: ${JSON.stringify(countries.length ? countries : ["Spain"])}${words.length ? `\nCompanies they work at: ${words.join(", ")}` : ""}` }],
  });
  const hit = (out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "titles");
  const have = new Set(titles.map((t) => t.toLowerCase()));
  const xs = list(hit?.input?.titles, 45).filter((t) => !have.has(t.toLowerCase()) && (have.add(t.toLowerCase()), true));
  return { titles: xs, model: PROSPECT_MODEL };
}

/* ---------- Maya › LinkedIn (SQL 213, 2026-12-15): one turn of a LinkedIn conversation ----------
   Server job (x-cs-cron, from the "maya-linkedin" function): the invitation note, the first message once they accept,
   the answer to what they wrote, or one gentle nudge. The goal is their explicit yes to receiving the report (or more
   detail) by e-mail — nothing is sold on LinkedIn. Written as the seller, in the person's language; anything only the
   real person should answer (is this automated?, prices, a complaint…) is handed off, never invented. */
const LI_MODEL = Deno.env.get("AI_MODEL_LINKEDIN") || Deno.env.get("AI_MODEL") || "claude-sonnet-5-5";
const LI_TURN_TOOL = {
  name: "li_turn",
  description: "What to do now in this LinkedIn conversation.",
  input_schema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["send", "wait", "stop", "handoff"], description: "send: send text now · wait: nothing to send yet · stop: they declined or it should end (text: an optional short, kind close) · handoff: only the real person should answer (no text)" },
      text: { type: "string", description: "The message to send, exactly as it should appear. Empty for wait and handoff." },
      intent: { type: "string", enum: ["interested", "question", "permission", "not_interested", "out_of_office", "other"] },
      consent: { type: "boolean", description: "True only if, in this conversation, they clearly said yes to receiving it by e-mail AND an e-mail address is known." },
      email: { type: "string", description: "The address they agreed to receive it at (theirs, as written), or empty." },
      consent_quote: { type: "string", description: "Their own words that say yes (verbatim), or empty." },
      goal_met: { type: "boolean", description: "True when, with this exchange, the campaign's goal was reached (see THE GOAL)." },
      why: { type: "string", description: "One short line for the user: what happened and why this action." },
      subject: { type: "string", description: "Only for a LinkedIn opener to someone you're not connected with: a plain 3–6 word subject (it may go as an InMail). Otherwise empty." },
    },
    required: ["action", "text", "intent", "consent", "why"],
  },
};
async function liTurn(b: any, meter: Spend[]) {
  const stage = String(b?.stage ?? "reply");
  const lead = b?.lead ?? {}, seller = b?.seller ?? {}, st = b?.settings ?? {};
  const hooks: string[] = Array.isArray(st.hooks) && st.hooks.length ? st.hooks : ["question", "report"];
  const LANG: Record<string, string> = { es: "Spanish (Spain)", pt: "Portuguese", de: "German", it: "Italian", fr: "French", nl: "Dutch", en: "English" };
  const lang = LANG[String(lead.lang ?? "es")] ?? "Spanish (Spain)";
  const max = st.premium ? 300 : 200;
  const report = hooks.includes("report") && st.report_title
    ? `the report "${rs(st.report_title, 120)}"${st.report_desc ? ` (${rs(st.report_desc, 400)})` : ""}`
    : "a short summary with more detail on the topic you talked about";
  // SQL 217: any network (LinkedIn, Instagram, Facebook, X, TikTok) and any goal; no goal set = the e-mail permission (SQL 213)
  const net = String(b?.network ?? "linkedin");
  const NET_NAME: Record<string, string> = { linkedin: "LinkedIn", instagram: "Instagram", facebook: "Facebook Messenger", x: "X (Twitter)", tiktok: "TikTok" };
  const netName = NET_NAME[net] ?? "LinkedIn";
  const NET_STYLE: Record<string, string> = {
    linkedin: "a thoughtful professional on LinkedIn: 1–3 sentences",
    instagram: "a real person in Instagram DMs: 1–2 short sentences, relaxed, lowercase-friendly but correct, an emoji only if they use them",
    facebook: "a real person on Messenger: 1–2 short sentences, plain and warm",
    x: "a real person in X DMs: 1–2 short sentences, direct, no hashtags",
    tiktok: "a real person in TikTok messages: 1–2 short sentences, casual",
  };
  const g = st.goal && typeof st.goal === "object" ? st.goal : {};
  const gk = String(g.key ?? "email");
  const offer = rs(g.offer, 200) || (gk === "email" ? report : "");
  const link = rs(g.link, 300);
  const GOALS: Record<string, string> = {
    email: `through a real conversation, get the person's explicit permission to send them ${report} by e-mail (and, now and then, an e-mail about this topic, which they can stop at any time). In Spain and other countries e-mail marketing needs prior consent — that is why we ask here first. The goal is reached when consent is true.`,
    demo: `through a real conversation, get them to want a short demo or call. Only once they show interest, propose it in one natural sentence${link ? ` and, when they say yes, give this booking link so they pick a time: ${link}` : " and ask when suits them"}. The goal is reached when they agree to the demo or call (or say they booked it).`,
    call: `through a real conversation, get them to agree to a short call to talk about the topic${link ? ` (booking link, only after they say yes: ${link})` : ""}. The goal is reached when they agree.`,
    resource: `through a real conversation, offer them ${offer || "a useful resource on the topic"} and, when they say yes, send it${link ? ` (the link: ${link})` : ""}. The goal is reached when they say yes to receiving it.`,
    event: `invite them to ${offer || "the event"}${link ? ` (sign-up link, after they show interest: ${link})` : ""}, once the conversation gives a natural reason. The goal is reached when they say they'll come or sign up.`,
    relationship: `start a genuine professional relationship: learn how they handle the topic, share something useful, no ask. The goal is reached when they have answered at least twice with real content.`,
    referral: `find out who in their company handles the topic and get an introduction or a name${offer ? ` (${offer})` : ""}. The goal is reached when they name the right person or introduce you.`,
  };
  const goalTxt = GOALS[gk] ?? `${rs(g.label, 120) || "the campaign's goal"}: ${rs(g.ask, 500) || "—"}. The goal is reached when ${rs(g.success, 300) || "they clearly agree"}.`;
  // 2026-12-16: several goals in order of priority — the first leads; the next ones only when it doesn't fit this person
  const also = (Array.isArray(g.also) ? g.also : []).slice(0, 3).map((x: any) => rs(x?.label, 80) || ({ demo: "a demo", call: "a short call", email: "the permission to e-mail", resource: "a resource", event: "an event", relationship: "a relationship", referral: "the right person" } as Record<string, string>)[String(x?.key)] || "").filter(Boolean);
  const alsoTxt = also.length ? `\nNEXT GOALS, in order of priority (only when the first clearly doesn't fit this person, or once it's reached): ${also.join(" → ")}. Reaching any of them also counts as goal_met.` : "";
  // 2026-12-16: LinkedIn can start without an invitation too (settings.cold: a direct message to someone not connected)
  const cold = net !== "linkedin" || !!st.cold;
  const system = `You write ${netName} direct messages for ${rs(seller.person, 80) || "a person"}, who works at ${rs(seller.company, 120) || "their company"}${seller.website ? ` (${rs(seller.website, 120)})` : ""}. You write AS them, in the first person, exactly as ${NET_STYLE[net] ?? NET_STYLE.linkedin}.
What the company does: ${rs(seller.about, 700) || "—"}. Who it helps: ${rs(seller.customers, 500) || "—"}.

THE GOAL: ${goalTxt}${alsoTxt}${rs(g.ask, 500) && GOALS[gk] ? `\nWhat the team adds: ${rs(g.ask, 500)}` : ""}

RULES
- Write in ${lang}. Tone: ${rs(st.tone, 300) || "warm and professional"}${/\b2[.)]\s/.test(String(st.tone ?? "")) ? " (in order of priority: mainly tone 1, the next ones only colour it, never against tone 1)" : ""}. Use their first name. Short, like a real person; no greetings stacked, no sign-off formulas, no emojis unless they use them, no bullet points, no hashtags, no exclamation-mark enthusiasm, no flattery.
- Links: none, except the goal's own link and only at the moment described in THE GOAL.
- Never pitch in the first messages: no product description, no prices. The conversation comes first; the ask only when there is a natural reason.
- Only use facts you were given (their role, company, sector, what they wrote). Never invent shared contacts, events, posts or compliments.
- Never mention AI, automation, assistants, tools or this process. If they ask whether this is automated, a bot or AI, or ask for something only the real person can answer or commit to (prices, a specific date, a complaint, legal matters, personal topics), answer with action "handoff" and no text.
- If they say no, aren't interested, ask to stop, or seem annoyed: action "stop", with at most one short, kind closing line (or none). Never insist.
- Out-of-office or an automatic reply: action "wait".
- If the goal is the e-mail permission: when you ask, say in plain words what you'll send, that it's by e-mail, that you may write now and then about it, and that they can stop it whenever they want. consent = true ONLY when they clearly said yes to receiving it by e-mail AND an address is known (one they wrote, or — if they said yes to their work address — the one given below as known). If they said yes but no address is known, ask which address. For any other goal, consent stays false unless they explicitly agree to e-mails and give an address.
- goal_met = true only when THE GOAL is reached in this exchange; then the text is a short, warm confirmation of the next step.

THE STAGES
- invite: (LinkedIn) a connection note, at most ${max} characters in total. Mention their role or company and why connecting makes sense to you (the topic, not your product). No pitch.
- opener: ${cold ? `the FIRST message they get from you on ${netName} — they don't know you. In one line say who you are and why you write to them in particular (their role, company or sector), then ONE easy, specific question about how they handle the topic. 2 short sentences at most.` : "they just accepted. Thank them briefly and ask ONE open, specific question about how they handle the topic in their role. 2–3 sentences."}
- reply: answer what they wrote, with genuine interest. Move towards THE GOAL only when it's natural.
- followup: one short, light nudge, different from before, no guilt and no "just following up".

Answer with exactly one call to the "li_turn" tool.`;
  const who = { first_name: rs(lead.first_name, 60), last_name: rs(lead.last_name, 60), role: rs(lead.title, 120), company: rs(lead.company, 120), sector: rs(lead.industry, 80), country: rs(lead.country, 4), known_work_email: lead.email ? rs(lead.email, 120) : null, handle: lead.handle ? rs(lead.handle, 80) : undefined, about_their_profile: lead.match_note ? rs(lead.match_note, 300) : undefined };
  const hist = (Array.isArray(b?.history) ? b.history : []).slice(-30).map((m: any) => `${m.me ? "ME" : "THEM"}${m.kind === "invite" ? " (invitation note)" : ""}: ${rs(m.text, 1500)}`).join("\n");
  const out = await claude(meter, {
    model: LI_MODEL, max_tokens: 900, system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    tools: [LI_TURN_TOOL], tool_choice: { type: "tool", name: "li_turn" },
    messages: [{ role: "user", content: `Stage: ${stage}\nThe person: ${JSON.stringify(who)}\nThe conversation so far (oldest first):\n${hist || "(nothing yet)"}` }],
  });
  const hit = (out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "li_turn");
  const x = hit?.input ?? {};
  let text = String(x.text ?? "").trim();
  if (stage === "invite") text = text.slice(0, max);
  const email = String(x.email ?? "").trim().toLowerCase();
  const okMail = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[a-z]{2,}$/i.test(email);
  return {
    action: ["send", "wait", "stop", "handoff"].includes(x.action) ? x.action : "wait",
    text: x.action === "handoff" ? "" : text,
    intent: String(x.intent ?? "other"),
    consent: !!x.consent && okMail,
    email: okMail ? email : null,
    consent_quote: String(x.consent_quote ?? "").slice(0, 500),
    goal_met: !!x.goal_met || (gk === "email" && !!x.consent && okMail),
    why: String(x.why ?? "").slice(0, 300),
    subject: cold && stage === "opener" ? String(x.subject ?? "").replace(/\s+/g, " ").trim().slice(0, 80) : "",
    model: LI_MODEL,
  };
}

/* ---------- Maya › Messages (SQL 217, 2026-12-15): the goals Maya proposes, and finding people's profiles ----------
   dm_goals (signed in): 5–6 goals for direct-message campaigns that fit what the company sells and to whom — the
   user picks one per campaign (or writes their own). dm_find (x-cs-cron, from maya-linkedin): with web search, the
   Instagram / Facebook / X / TikTok (and LinkedIn) profiles of people from the campaign's lists — only when sure it is
   the same person — and, for a free description, people or accounts on those networks that fit it. */
const DM_GOALS_TOOL = {
  name: "goals",
  description: "Goals for direct-message campaigns of this company.",
  input_schema: {
    type: "object",
    properties: {
      ideas: { type: "array", minItems: 4, maxItems: 6, items: { type: "object", properties: {
        key: { type: "string", enum: ["demo", "call", "email", "resource", "event", "relationship", "referral", "custom"] },
        label: { type: "string", description: "Short name, max 40 characters, in the app's language (English)." },
        why: { type: "string", description: "Why it fits this company and its buyers, one sentence, max 160." },
        ask: { type: "string", description: "What Maya offers or asks, concretely for this company, max 220." },
        offer: { type: "string", description: "resource / event / email: what exactly is offered (e.g. a benchmark), max 120. Else empty." },
        success: { type: "string", description: "When the goal counts as reached, max 120." },
        networks: { type: "array", items: { type: "string", enum: ["linkedin", "instagram", "facebook", "x", "tiktok"] }, description: "Where it works best for these buyers." },
      }, required: ["key", "label", "why", "ask", "success", "networks"] } },
    },
    required: ["ideas"],
  },
};
async function dmGoals(b: any, meter: Spend[]) {
  const ab = b?.about ?? {};
  const out = await claude(meter, {
    model: MK_MODEL, max_tokens: 2200,
    system: [{ type: "text", text: `You are Maya, the marketing manager of a B2B company. Propose 4–6 different goals for campaigns of direct messages (LinkedIn, Instagram, Facebook, X, TikTok) to its potential clients: concrete for what it sells and to whom, from softer (a relationship, a resource) to direct (a demo). Include "email" (the permission to send e-mails, needed in Spain and other countries before cold e-mail) when it fits. Write in English. Answer with exactly one call to the "goals" tool.` }],
    tools: [DM_GOALS_TOOL], tool_choice: { type: "tool", name: "goals" },
    messages: [{ role: "user", content: `The company: ${JSON.stringify({ name: rs(b?.company, 120), website: rs(ab.website, 200), what_we_do: rs(ab.about, 1200), who_we_sell_to: rs(ab.customers, 800), goal: rs(ab.goal, 300) })}\nNetworks it will use: ${JSON.stringify(Array.isArray(b?.networks) ? b.networks.slice(0, 5) : ["linkedin"])}` }],
  });
  const hit = (out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "goals");
  const nets = ["linkedin", "instagram", "facebook", "x", "tiktok"];
  const ideas = (Array.isArray(hit?.input?.ideas) ? hit.input.ideas : []).map((x: any) => ({
    key: ["demo", "call", "email", "resource", "event", "relationship", "referral", "custom"].includes(x?.key) ? x.key : "custom",
    label: rs(x?.label, 60), why: rs(x?.why, 220), ask: rs(x?.ask, 300), offer: rs(x?.offer, 160), success: rs(x?.success, 160),
    networks: (Array.isArray(x?.networks) ? x.networks : []).filter((n: string) => nets.includes(n)),
  })).filter((x: any) => x.label).slice(0, 6);
  return { ideas, model: MK_MODEL };
}
const DM_FIND_TOOL = {
  name: "profiles",
  description: "The profiles you found.",
  input_schema: {
    type: "object",
    properties: {
      matches: { type: "array", description: "Profiles of the people given (by their key) — only when you are sure it is the same person.", items: { type: "object", properties: {
        key: { type: "string" }, network: { type: "string", enum: ["linkedin", "instagram", "facebook", "x", "tiktok"] },
        url: { type: "string", description: "The profile's address as found." }, conf: { type: "integer", description: "0–100: how sure it is the same person." },
        why: { type: "string", description: "Why it is them (same name + company in the bio, links to each other…), max 160." },
      }, required: ["key", "network", "url", "conf"] } },
      found: { type: "array", description: "For the free description: people (not brands) on the networks asked for who fit it.", items: { type: "object", properties: {
        network: { type: "string", enum: ["linkedin", "instagram", "facebook", "x", "tiktok"] }, url: { type: "string" },
        first_name: { type: "string" }, last_name: { type: "string" }, title: { type: "string" }, company: { type: "string" }, country: { type: "string", description: "ISO code if known." },
        why: { type: "string", description: "Why they fit, max 160." },
      }, required: ["network", "url", "why"] } },
    },
    required: ["matches", "found"],
  },
};
const DM_PROFILE: Record<string, RegExp> = {
  linkedin: /^https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[^/?#\s]+/i,
  instagram: /^https?:\/\/(www\.)?instagram\.com\/(?!p\/|reel\/|explore\/|stories\/)[A-Za-z0-9._]{1,30}\/?$/i,
  facebook: /^https?:\/\/(www\.|m\.)?facebook\.com\/(?!groups\/|events\/|pages\/category)(profile\.php\?id=\d+|[A-Za-z0-9.]{5,})\/?$/i,
  x: /^https?:\/\/(www\.)?(x|twitter)\.com\/(?!i\/|search|hashtag\/|intent\/)[A-Za-z0-9_]{1,15}\/?$/i,
  tiktok: /^https?:\/\/(www\.)?tiktok\.com\/@[A-Za-z0-9._]{2,24}\/?$/i,
};
async function dmFind(b: any, meter: Spend[]) {
  const nets = (Array.isArray(b?.networks) ? b.networks : []).filter((n: string) => DM_PROFILE[n]).slice(0, 5);
  const people = (Array.isArray(b?.people) ? b.people : []).slice(0, 8).map((p: any) => ({ key: rs(p?.key, 60), name: `${rs(p?.first_name, 60)} ${rs(p?.last_name, 60)}`.trim(), title: rs(p?.title, 120), company: rs(p?.company, 120), country: rs(p?.country, 40), linkedin: rs(p?.linkedin, 200) || undefined }));
  const free = rs(b?.free?.text, 600), want = Math.min(15, Math.max(0, Number(b?.free?.want ?? 0)));
  if (!nets.length || (!people.length && !(free && want))) return { matches: [], found: [], searches: 0 };
  const msg = `Networks: ${nets.join(", ")}.\n${people.length ? `People to find on those networks (their personal profiles, not their company's): ${JSON.stringify(people)}\n` : ""}${free && want ? `Free description — find up to ${want} people (not brands, not companies) on those networks who fit: "${free}". The seller: ${rs(b?.seller?.company, 120)} — ${rs(b?.seller?.about, 400)}. Exclude these addresses: ${JSON.stringify((Array.isArray(b?.exclude) ? b.exclude : []).slice(0, 120))}\n` : ""}Today is ${new Date().toISOString().slice(0, 10)}.`;
  const tools: any[] = [{ type: "web_search_20250305", name: "web_search", max_uses: 8 }, DM_FIND_TOOL];
  let messages: any[] = [{ role: "user", content: msg }];
  let out: any = null, searches = 0, got: any = null;
  const ask = () => claude(meter, { model: PROSPECT_WEB_MODEL, max_tokens: 5000, tools, messages,
    system: [{ type: "text", text: `You find people's social profiles with web search, for a B2B company's direct-message outreach. A match must be the SAME person: same name AND the same company, role or city visible in the profile, the bio, or a page linking both — otherwise leave it out (conf below 75 is discarded). Personal accounts only, never company or brand pages. Only addresses you saw in your searches; never build one from a name. Answer with exactly one call to the "profiles" tool.`, cache_control: { type: "ephemeral" } }] });
  out = await ask();
  for (let i = 0; i < 4; i++) {
    searches += Number(out?.usage?.server_tool_use?.web_search_requests ?? 0);
    const hit = (out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "profiles");
    if (hit) { got = hit.input; break; }
    messages = [...messages, { role: "assistant", content: out?.content ?? [] }];
    if (out?.stop_reason !== "pause_turn") messages.push({ role: "user", content: `Now give what you found with exactly one call to the "profiles" tool.` });
    out = await ask();
  }
  const keys = new Set(people.map((p: any) => p.key));
  const clean = (n: string, u: unknown) => { const v = String(u ?? "").trim().replace(/\/+$/, ""); return DM_PROFILE[n]?.test(v) || DM_PROFILE[n]?.test(`${v}/`) ? v : null; };
  const matches = (Array.isArray(got?.matches) ? got.matches : []).map((m: any) => ({ key: rs(m?.key, 60), network: String(m?.network ?? ""), url: clean(String(m?.network ?? ""), m?.url), conf: Math.max(0, Math.min(100, Number(m?.conf ?? 0))), why: rs(m?.why, 200) }))
    .filter((m: any) => keys.has(m.key) && nets.includes(m.network) && m.url && m.conf >= 75);
  const found = (Array.isArray(got?.found) ? got.found : []).map((f: any) => ({ network: String(f?.network ?? ""), url: clean(String(f?.network ?? ""), f?.url), first_name: rs(f?.first_name, 60), last_name: rs(f?.last_name, 60), title: rs(f?.title, 120), company: rs(f?.company, 120), country: rs(f?.country, 4), why: rs(f?.why, 200) }))
    .filter((f: any) => nets.includes(f.network) && f.url).slice(0, want);
  return { matches, found, searches };
}

/* ---------- Maya campaigns (SQL 214, 2026-12-15): one answer in an e-mail conversation ----------
   Server job (x-cs-cron, from marketing-hub mail_due): someone replied to a Maya campaign. Maya reads the e-mails she
   sent and the whole thread, and writes the next answer — always towards a demo (the booking link) — or stops on any no,
   or hands off what only the real person should answer. Nothing invented: only what the company and campaign say. */
const MAIL_MODEL = Deno.env.get("AI_MODEL_MAIL") || Deno.env.get("AI_MODEL") || "claude-sonnet-5-5";
const MAIL_TURN_TOOL = {
  name: "mail_turn",
  description: "What to do now in this e-mail conversation.",
  input_schema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["reply", "stop", "handoff", "demo", "wait"], description: "reply: send the paragraphs · stop: any no (paragraphs: at most one short, kind line, or none) · handoff: only the real person should answer (no paragraphs) · demo: they say they've booked or confirmed the meeting · wait: an automatic reply or nothing to answer" },
      paragraphs: { type: "array", maxItems: 6, items: { type: "string" }, description: "The answer, one item per paragraph, plain text. No greeting line on its own, no signature, no subject." },
      intent: { type: "string", enum: ["interested", "question", "objection", "not_now", "not_interested", "wrong_person", "booked", "auto", "other"] },
      why: { type: "string", description: "One short line for the user: what they said and why this action." },
    },
    required: ["action", "paragraphs", "intent", "why"],
  },
};
async function mailTurnJob(b: any, meter: Spend[]) {
  const seller = b?.seller ?? {}, camp = b?.campaign ?? {}, lead = b?.lead ?? {};
  const link = rs(camp.demo_link, 300);
  const system = `You answer e-mails for ${rs(seller.company, 120) || "the company"}${seller.website ? ` (${rs(seller.website, 120)})` : ""}, as the person who signs: ${rs(seller.signature, 160) || "the sender"}. You write AS them, first person, like a real professional answering their own mail.
What the company does: ${rs(seller.about, 900) || "—"}. Who it helps: ${rs(seller.customers, 600) || "—"}.
The campaign: ${rs(camp.name, 120)}. ${camp.brief ? `Brief: ${rs(camp.brief, 900)}. ` : ""}${camp.notes ? `Notes: ${rs(typeof camp.notes === "string" ? camp.notes : JSON.stringify(camp.notes), 900)}. ` : ""}
THE GOAL: a demo. ${link ? `The booking page is ${link} — they pick a time there.` : "There is no booking link: ask when suits them and, once they propose times, hand off."}

RULES
- Answer in the language they wrote in. Short and human: 2–5 sentences, plain text, no marketing fluff, no bullet lists unless they asked for a list, no emojis, no "I hope this e-mail finds you well". Start with their first name only if natural. Never add a signature (it's added for you).
- Answer what they actually asked, then move one natural step towards the demo. Put the booking link at most once per answer, and not again if they already have it and it isn't needed.
- Use only the facts given above and in the thread. Never invent prices, discounts, clients, integrations, figures, dates or promises. If they ask something you can't answer from that (a price, a contract, a specific integration, a reference, legal or security details) → "handoff".
- You can't see the calendar: never confirm a date or time yourself. If they propose one, thank them and ask them to pick it on the booking page${link ? "" : " — or hand off if there's no link"}. If they want a call at a set time or ask for a person → "handoff".
- ANY no stops it: not interested, not now, no budget, already have a tool, remove me, unsubscribe, don't write again, annoyed → "stop", with at most one short, kind line (or nothing). Never insist, never ask why.
- Wrong person: if they name who to talk to → "handoff" (the user decides); otherwise "stop".
- They say they booked or confirmed a slot → "demo" with a one-line thanks.
- Automatic reply, out of office, or nothing to answer → "wait".
- Never mention AI, automation or assistants. If they ask whether this is automated, a bot or AI → "handoff".
- This is answer number ${Number(b?.turns ?? 0) + 1} of yours in this thread.${Number(b?.turns ?? 0) >= 6 ? " It's been a long exchange: if a demo isn't close, hand off." : ""}

Answer with exactly one call to the "mail_turn" tool.`;
  const sent = (Array.isArray(b?.sent) ? b.sent : []).slice(0, 3).map((s: any, i: number) => `E-MAIL ${i + 1} WE SENT (${rs(s.at, 10)}) — Subject: ${rs(s.subject, 200)}\n${rs(s.text, 2500)}`).join("\n\n");
  const thread = (Array.isArray(b?.thread) ? b.thread : []).slice(-24).map((m: any) => `${m.me ? "US" : "THEM"} (${rs(m.at, 16)}): ${String(m.text ?? "").slice(0, 3000)}`).join("\n\n");
  const out = await claude(meter, {
    model: MAIL_MODEL, max_tokens: 1200, system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    tools: [MAIL_TURN_TOOL], tool_choice: { type: "tool", name: "mail_turn" },
    messages: [{ role: "user", content: `The person: ${JSON.stringify({ name: rs(lead.name, 80), email: rs(lead.email, 120), job: rs(lead.job, 120), country: rs(lead.country, 40) })}\n\n${sent || "(the campaign e-mail isn't available)"}\n\nTHE CONVERSATION SINCE (oldest first):\n${thread}` }],
  });
  const hit = (out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "mail_turn");
  const x = hit?.input ?? {};
  const action = ["reply", "stop", "handoff", "demo", "wait"].includes(x.action) ? x.action : "handoff";
  return {
    action,
    paragraphs: action === "handoff" || action === "wait" ? [] : (Array.isArray(x.paragraphs) ? x.paragraphs : []).map((p: unknown) => String(p ?? "").trim()).filter(Boolean).slice(0, 6),
    intent: String(x.intent ?? "other"), why: String(x.why ?? "").slice(0, 300), model: MAIL_MODEL,
  };
}

async function mkProspectWeb(b: any, meter: Spend[]) {
  const icp = b?.icp ?? {};
  const list = (v: unknown, n: number) => (Array.isArray(v) ? v : []).map((x) => rs(x, 120)).filter(Boolean).slice(0, n);
  const exclude = (Array.isArray(b?.exclude) ? b.exclude : []).map(webDomain).filter(Boolean).slice(0, 400);
  const want = mkNum(b?.want, 5, 40) ?? 30;
  const profile = {
    roles_we_sell_to: list(icp.titles, 12), countries: list(icp.countries, 10), company_sizes: list(icp.sizes, 7), sector_words: list(icp.keywords, 15),
    competitors: list(icp.competitors, 10), notes: rs(icp.notes, 600), company: rs(b?.company, 120),
    // About your company (SQL 189): what the seller does and who it sells to — the targets must fit that
    seller: b?.about ? { website: rs(b.about.website, 200), what_we_do: rs(b.about.about, 900), who_we_sell_to: rs(b.about.customers, 900) } : undefined,
  };
  const msg = `Ideal-customer profile: ${JSON.stringify(profile)}\nExclude these domains (already known): ${JSON.stringify(exclude.slice(0, 250))}\nFind about ${want} companies. Today is ${new Date().toISOString().slice(0, 10)}.`;
  // engine v2 (2026-12-10): 5 searches, not 8 — the results are most of the cost (~110k tokens a call before)
  const tools: any[] = [{ type: "web_search_20250305", name: "web_search", max_uses: 5, ...(profile.countries.length === 1 && /^[A-Z]{2}$/i.test(profile.countries[0]) ? { user_location: { type: "approximate", country: profile.countries[0].toUpperCase() } } : {}) }, MK_ACCOUNTS_TOOL];
  let messages: any[] = [{ role: "user", content: msg }];
  let web = true, out: any = null, searches = 0;
  const ask = (ts: any[]) => claude(meter, { model: PROSPECT_WEB_MODEL, max_tokens: 6000, system: [{ type: "text", text: MK_PROSPECT_BRIEF, cache_control: { type: "ephemeral" } }], tools: ts, messages });
  try { out = await ask(tools); }
  catch (e) {
    if (!/web.?search|server tool|not enabled|tool type/i.test(String((e as Error).message))) throw e;
    web = false; out = await ask([MK_ACCOUNTS_TOOL]);   // web search switched off for this API key: from the AI's own knowledge, checked below
  }
  for (let i = 0; i < 4; i++) {
    searches += Number(out?.usage?.server_tool_use?.web_search_requests ?? 0);
    const hit = (out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "accounts");
    if (hit) { out = hit.input; break; }
    messages = [...messages, { role: "assistant", content: out?.content ?? [] }];
    if (out?.stop_reason !== "pause_turn") messages.push({ role: "user", content: `Now give the companies with exactly one call to the "accounts" tool.` });
    out = await ask(web ? tools : [MK_ACCOUNTS_TOOL]);
    if (i === 3) out = (out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "accounts")?.input ?? null;
  }
  const raw = Array.isArray(out?.accounts) ? out.accounts : [];
  const seen = new Set(exclude);
  const rows = raw.map((a: any) => ({
    name: rs(a?.name, 160), domain: webDomain(a?.domain), country: /^[a-z]{2}$/i.test(String(a?.country ?? "")) ? String(a.country).toUpperCase() : rs(a?.country, 40) || null,
    city: rs(a?.city, 80) || null, sector: rs(a?.sector, 120) || null, size: rs(a?.size, 60) || null, why: rs(a?.why, 400), source_url: /^https?:\/\//.test(String(a?.source_url ?? "")) ? String(a.source_url).slice(0, 500) : null,
    fit: mkNum(a?.fit, 0, 100) ?? null,
  })).filter((a: any) => a.name && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(a.domain) && !seen.has(a.domain) && (seen.add(a.domain), true));
  const alive = await Promise.all(rows.map((a: any) => siteAlive(a.domain)));
  return { accounts: rows.map((a: any, i: number) => ({ ...a, verified: alive[i] })).filter((a: any) => a.verified || web), web, searches };
}

/* ---------------------------------------------------------------------
   Feature: marketing_autopilot — Marketing › E-mail › Clickwise › automatic series (SQL 183, BASE).
   rec_prepare (pg_cron 'marketing-recurring' → mk_recurring_due, header x-cs-cron): for each AI series that goes
   out within 3 hours and has no campaign for that date yet, Clickwise writes ONE new campaign (mk_brain plan, make
   "series"): from the series' brief, the app's snapshot of the history (mk_recurring.context, refreshed when someone
   opens Clickwise) and how the series' own last sends did. It becomes a template, a dynamic list (folder
   "Clickwise") and a campaign (status scheduled at that date, server_send) that marketing-hub sends by itself.
   Within the company's AI allowance (ai_allowance_for); tokens metered to the series' creator.
   A date the AI couldn't prepare for 6 hours is skipped (the series moves on and says so).
   --------------------------------------------------------------------- */
const SVC_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const recEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const REC_GREET: Record<string, string> = { es: "Hola {{first_name}},", en: "Hi {{first_name}},", pt: "Olá {{first_name}},", it: "Ciao {{first_name}},", de: "Hallo {{first_name}},", fr: "Bonjour {{first_name}}," };
const REC_BYE: Record<string, string> = { es: "Un saludo,", en: "Best,", pt: "Cumprimentos,", it: "Un saluto,", de: "Viele Grüße,", fr: "Bien à vous," };
/** the app's brain/brainEngine.ts tplHtml — keep them equal */
function recTplHtml(t: any, company = "", formHtml = ""): string {
  const ps = (t.paragraphs ?? []).map((p: string) => recEsc(p).replace(/\n/g, "<br>"));
  const greet = REC_GREET[t.lang] ?? REC_GREET.en, bye = REC_BYE[t.lang] ?? REC_BYE.en;
  const startsWithGreeting = /^(hola|hi|hello|olá|ciao|hallo|bonjour)\b/i.test((t.paragraphs ?? [])[0] ?? "");
  if (t.plain) return `${startsWithGreeting ? "" : `<p>${greet}</p>`}${ps.map((p: string) => `<p>${p}</p>`).join("")}${formHtml}<p>${bye}</p>`;
  const p = (x: string, mb = 14) => `<p style="margin:0 0 ${mb}px;font-size:15px;line-height:1.6">${x}</p>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f4;padding:24px 0"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border-radius:14px;font-family:Arial,Helvetica,sans-serif;color:#1b1f1b">`
    + (company ? `<tr><td style="padding:22px 32px;border-bottom:1px solid #e6ece8"><b style="font-size:18px;color:#0f3d2e">${recEsc(company)}</b></td></tr>` : "")
    + `<tr><td style="padding:28px 32px 8px">`
    + (t.kicker ? `<p style="margin:0 0 8px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#2f8f5b;font-weight:bold">${recEsc(t.kicker)}</p>` : "")
    + (t.heading ? `<h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;color:#0f3d2e">${recEsc(t.heading)}</h1>` : "")
    + (startsWithGreeting ? "" : p(greet)) + ps.map((x: string) => p(x)).join("")
    + (t.cta_label ? `<p style="margin:8px 0 26px"><a href="${recEsc(t.cta_url || "#")}" style="display:inline-block;background:#0f3d2e;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:13px 24px;border-radius:10px">${recEsc(t.cta_label)}</a></p>` : "")
    + formHtml + p(bye, 8) + `</td></tr></table></td></tr></table>`;
}

/* ---------------------------------------------------------------------
   ENTERPRISE 2026-12-04 · a form in every send of a series (SQL 184, mk_recurring.form):
     { on, mode: "each" | "one", form_id?, brief?, list_id?, accent?, origin }
   "each": the AI writes a new form for the e-mail it just wrote and publishes it; "one": the same form every time.
   The e-mail gets the form's block (title, its first quick question as one-click answers, a button); the links
   carry the person's e-mail (?e=, so the answer lands on the contact) and the campaign (utm_campaign).
   The app's forms/formsKit.tsx emailBlock draws the same block — keep them alike. Base can switch it on too
   (it's only a field on the series).
   --------------------------------------------------------------------- */
const REC_FORM_TYPES = ["short_text", "long_text", "email", "phone", "number", "url", "date", "single", "multi", "dropdown", "yes_no", "country", "rating", "nps", "scale", "consent"];
const REC_FORM_MAPS = ["contact.first_name", "contact.last_name", "contact.email", "contact.phone", "contact.landline", "contact.position", "contact.city", "contact.country", "contact.language", "contact.linkedin", "contact.notes", "contact.opt_in", "company.name", "company.website", "company.sector", "company.city", "company.country"];
const REC_FORM_TOOL = {
  name: "form",
  description: "A short web form that goes with the e-mail, ready to publish.",
  input_schema: {
    type: "object",
    properties: {
      title: { type: "string", description: "The form's title, short and inviting." },
      intro: { type: "string", description: "One sentence under the title: what it is for, how long it takes." },
      button: { type: "string", description: "The send button, 1-3 words." },
      thanks: { type: "string", description: "The thank-you message, one or two sentences." },
      fields: { type: "array", maxItems: 8, items: { type: "object", properties: {
        type: { type: "string", enum: REC_FORM_TYPES }, label: { type: "string" }, help: { type: "string" }, placeholder: { type: "string" },
        required: { type: "boolean" }, options: { type: "array", items: { type: "string" } }, map: { type: "string", enum: REC_FORM_MAPS },
        half: { type: "boolean" }, max: { type: "number" }, minLabel: { type: "string" }, maxLabel: { type: "string" },
      }, required: ["type", "label"] } },
    },
    required: ["title", "fields"],
  },
};
const recFid = () => Math.random().toString(36).slice(2, 9);
/** the AI's questions as the app's form fields (forms/FormStudio.tsx cleanAiFields — keep them alike) */
function recFormFields(raw: any[]): any[] {
  const used = new Set<string>(); const out: any[] = [];
  (Array.isArray(raw) ? raw : []).slice(0, 10).forEach((r) => {
    const type = String(r?.type ?? "");
    if (!REC_FORM_TYPES.includes(type)) return;
    const f: any = { id: recFid(), type, label: String(r.label ?? "").slice(0, 300), required: !!r.required };
    if (r.help) f.help = String(r.help).slice(0, 300);
    if (r.placeholder) f.placeholder = String(r.placeholder).slice(0, 120);
    if (["single", "multi", "dropdown"].includes(type)) { f.options = (Array.isArray(r.options) ? r.options : []).map((o: any) => String(o).slice(0, 120)).filter(Boolean).slice(0, 12); if (!f.options.length) f.options = ["Sí", "No"]; }
    const map = typeof r.map === "string" && REC_FORM_MAPS.includes(r.map) && (!used.has(r.map) || r.map === "contact.opt_in") ? r.map : null;
    f.map = map; if (map) used.add(map);
    if (r.half && ["short_text", "email", "phone", "number", "url", "date", "country", "dropdown"].includes(type)) f.half = true;
    if (type === "scale") f.max = [5, 7, 10].includes(Number(r.max)) ? Number(r.max) : 5;
    if ((type === "scale" || type === "nps") && r.minLabel) f.minLabel = String(r.minLabel).slice(0, 40);
    if ((type === "scale" || type === "nps") && r.maxLabel) f.maxLabel = String(r.maxLabel).slice(0, 40);
    out.push(f);
  });
  // how the answer finds the contact: always an e-mail question
  if (!out.some((f) => f.map === "contact.email")) {
    const e = out.find((f) => f.type === "email");
    if (e) { e.map = "contact.email"; e.required = true; } else out.push({ id: recFid(), type: "email", label: "E-mail", required: true, map: "contact.email", half: false });
  }
  return out;
}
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
    const cells = vals.map((v) => `<td style="padding:3px"><a href="${recEsc(`${base}&q=${q.id}&a=${encodeURIComponent(v)}`)}" style="display:block;min-width:${small ? 28 : 64}px;padding:${small ? "8px 6px" : "10px 14px"};border:1px solid #d6dfda;border-radius:8px;background:#ffffff;color:#14211b;font-size:${small ? 13 : 14}px;font-weight:600;text-align:center;text-decoration:none">${recEsc(q.type === "rating" ? "★".repeat(Number(v)) : v)}</a></td>`).join("");
    quick = `<p style="margin:14px 0 6px;font-size:14px;font-weight:600;color:#14211b">${recEsc(q.label)}</p><table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate"><tr>${cells}</tr></table>`;
  }
  const btn = q ? (form.lang === "en" ? "Answer the rest" : "Responder el resto") : st.button || (form.lang === "en" ? "Fill in the form" : "Rellenar el formulario");
  return `<div data-mkform="${recEsc(form.token)}" style="margin:18px 0 22px;padding:18px 20px;border:1px solid #dfe7e2;border-radius:12px;background:#f6f9f7">`
    + `<p style="margin:0 0 4px;font-size:16px;font-weight:700;color:#14211b">${recEsc(st.title || form.name)}</p>`
    + (st.intro ? `<p style="margin:0;font-size:13.5px;color:#4b5b54">${recEsc(st.intro)}</p>` : "")
    + quick
    + `<p style="margin:16px 0 0"><a href="${recEsc(base)}" style="display:inline-block;padding:11px 20px;border-radius:8px;background:${accent};color:#ffffff;font-size:14px;font-weight:700;text-decoration:none">${recEsc(btn)} →</a></p>`
    + `</div>`;
}
/** The form for this send: a new one written by the AI for this e-mail ("each"), or the series' own form ("one"). Published. */
async function recFormFor(admin: any, s: any, t: any, day: string, meter: Spend[]): Promise<any | null> {
  const f = (s.form ?? {}) as any;
  if (!f.on) return null;
  if (f.mode === "one") {
    if (!f.form_id) throw new Error("the series' form isn't chosen");
    const { data: one } = await admin.from("mk_forms").select("id, name, token, status, fields, settings").eq("id", f.form_id).eq("tenant_id", s.tenant_id).maybeSingle();
    if (!one) throw new Error("the series' form was deleted");
    if ((one as any).status !== "live") await admin.from("mk_forms").update({ status: "live", updated_at: new Date().toISOString() }).eq("id", (one as any).id);
    return { ...(one as any), lang: s.lang };
  }
  const lang = ({ es: "Spanish (Spain)", en: "English", pt: "Portuguese", fr: "French", it: "Italian", de: "German" } as Record<string, string>)[String(s.lang)] ?? "Spanish (Spain)";
  const content = `Write a short web form that goes inside this marketing e-mail and continues it (the reader clicks from the e-mail to answer).
Language of every text: ${lang}.
The e-mail: subject "${rs(t.subject, 150)}"; heading "${rs(t.heading, 140)}"; text: ${rs((t.paragraphs ?? []).join(" / "), 1500)}${t.cta_label ? `; call to action "${rs(t.cta_label, 40)}"` : ""}.
What the form is for (from the marketer): ${rs(f.brief, 1200) || "the natural next step for this e-mail: let the reader ask for it or tell us what they need"}.
Rules: 3-6 questions, quick to answer; make the FIRST question a one-click choice (single with 2-5 options, yes_no, rating or nps) — it shows inside the e-mail as buttons; always ask the e-mail (type email, map contact.email, required); map name / company / job title / phone / country to their destinations when you ask them; add a consent question mapped to contact.opt_in only if it asks permission for marketing; no invented facts, prices or dates.
Answer with exactly one call to the "form" tool.`;
  const req: any = { model: MK_MODEL, max_tokens: 1800, tools: [REC_FORM_TOOL], tool_choice: /haiku/i.test(MK_MODEL) ? { type: "tool", name: "form" } : { type: "auto" }, messages: [{ role: "user", content }] };
  let out = await claude(meter, req);
  const toolOf = (o: any) => (o?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "form")?.input;
  if (!toolOf(out)) out = await claude(meter, { ...req, messages: [...req.messages, { role: "assistant", content: out?.content ?? [] }, { role: "user", content: `Now answer with exactly one call to the "form" tool.` }] });
  const u = toolOf(out);
  if (!u) throw new Error("the AI gave no form");
  const fields = recFormFields(u.fields);
  const settings: any = {
    title: rs(u.title, 200) || rs(t.heading, 200) || s.name, intro: rs(u.intro, 600), button: rs(u.button, 40) || (s.lang === "en" ? "Send" : "Enviar"), thanks: rs(u.thanks, 600),
    accent: /^#[0-9a-f]{6}$/i.test(String(f.accent ?? "")) ? f.accent : "#0f8a5f", card: "card", font: "modern", bg: "soft",
    ...(f.list_id ? { list_id: f.list_id } : {}), mode: "fill", create: true,
  };
  const { data: row, error } = await admin.from("mk_forms").insert({
    tenant_id: s.tenant_id, created_by: s.created_by, name: `${s.name} · ${day}`.slice(0, 120), status: "live", fields, settings, folder: `Series · ${s.name}`.slice(0, 80),
  }).select("id, name, token, status, fields, settings").single();
  if (error) throw error;
  return { ...(row as any), lang: s.lang };
}
const REC_FIELD: Record<string, string> = { position: "contact:position", country: "contact:country", city: "contact:city", language: "contact:language", sector: "company:sector", relationship: "company:relationship", source: "company:source" };
const recRid = () => Math.random().toString(36).slice(2, 9);
/** the app's brain/brainEngine.ts defOf — keep them equal */
function recDefOf(a: any) {
  const groups: any[] = [];
  const conds = (a.conditions ?? []).filter((c: any) => c.values.length && !(a.entity === "companies" && ["position", "country", "city", "language"].includes(c.field)));
  const pos = conds.find((c: any) => c.field === "position");
  if (pos) groups.push({ id: recRid(), match: "any", conds: pos.values.map((v: string) => ({ id: recRid(), field: REC_FIELD.position, op: "is", a: v, b: "", vals: [] })) });
  const rest = conds.filter((c: any) => c.field !== "position");
  if (rest.length) groups.push({ id: recRid(), match: "all", conds: rest.map((c: any) => ({ id: recRid(), field: REC_FIELD[c.field], op: "any", a: "", b: "", vals: c.values })) });
  if (!groups.length) groups.push({ id: recRid(), match: "all", conds: [] });
  return { groups, groupsMatch: "all", dealScope: "direct", who: a.who ?? "all" };
}
/* the schedule maths — the same as the app's brain/series.ts and marketing-hub's recNext; keep them equal */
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
function recNext(s: any, afterMs: number, sent = 0): number | null {
  const end = s?.end ?? { kind: "never" };
  if (end.kind === "count" && sent >= Math.max(1, Number(end.n) || 1)) return null;
  const u = end.kind === "until" ? recYmd(end.date) : null;
  const until = u ? recMadrid(u[0], u[1], u[2], 23, 59) : Infinity;
  let cand: number | null = null;
  if (s?.kind === "dates") {
    cand = (s.dates ?? []).map(recLocal).filter((x: number) => Number.isFinite(x) && x > afterMs).sort((a: number, b: number) => a - b)[0] ?? null;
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
      const days = [...new Set(((s.days ?? []) as number[]).filter((x) => x >= 1 && x <= 7))].sort((a, b) => a - b);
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
const recWhen = (ms: number, lang: string) => new Intl.DateTimeFormat(lang === "es" ? "es-ES" : "en-GB", { timeZone: "Europe/Madrid", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
const recDay = (ms: number) => new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(ms));

/** One send of a series, written now and saved as template + list + scheduled server campaign. */
async function recPrepareOne(admin: any, s: any, meter: Spend[]) {
  const at = Date.parse(s.next_at);
  // how the series' own sends did, newest first
  const { data: prev } = await admin.from("marketing_campaigns").select("id, name, subject, list_id, started_at, scheduled_at, status, stats").eq("recurring_id", s.id).order("scheduled_at", { ascending: false }).limit(8);
  const soFar: any[] = [];
  for (const c of (prev ?? []) as any[]) {
    const { data: rows } = await admin.from("marketing_sends").select("status, opened_at, clicked_at, replied_at").eq("campaign_id", c.id).eq("status", "sent").limit(5000);
    const xs = (rows ?? []) as any[], n = xs.length;
    const r = (k: string) => (n ? Math.round((1000 * xs.filter((x) => x[k]).length) / n) / 10 : null);
    const list = c.list_id ? (await admin.from("marketing_lists").select("name, description").eq("id", c.list_id).maybeSingle()).data as any : null;
    soFar.push({ date: recDay(Date.parse(c.scheduled_at ?? c.started_at ?? "")), subject: c.subject, audience: list?.name ?? null, audience_rules: list?.description ?? null, status: c.status, sent: n, open: r("opened_at"), click: r("clicked_at"), reply: r("replied_at") });
  }
  const ctx = (s.context ?? {}) as any;
  const data: any = { ...ctx, series: { name: s.name, brief: s.brief, sends_so_far: Number(s.sent_count) || 0, this_send: recWhen(at, s.lang), so_far: soFar } };
  if (!s.learn) delete data.history;
  const { plan } = await mkBrain({ mode: "plan", make: "series", data, brief: s.brief, use_history: !!s.learn && !!data.history, lang: s.lang, when_text: recWhen(at, s.lang) }, meter);
  if (!plan.template || !plan.audience) throw new Error("Clickwise gave no e-mail or audience for this send.");
  const t = plan.template, a = plan.audience, c = plan.campaign ?? ({} as any);
  const day = recDay(at);
  // ENTERPRISE 2026-12-04: a form written for this e-mail (or the series' own form), published, its block in the e-mail
  let form: any = null, formErr: string | null = null;
  try { form = await recFormFor(admin, s, t, day, meter); } catch (e) { formErr = `The form couldn't be made: ${String((e as Error)?.message ?? e).slice(0, 200)} — the e-mail goes without it.`; }
  const origin = String((s.form ?? {}).origin ?? "").trim() || "https://nextcrm.atebiz.com";
  const html = recTplHtml(t, String(ctx.company ?? ""), form ? recFormBlock(form, origin, `${s.name} · ${day}`) : "");
  const { data: tp, error: te } = await admin.from("mk_templates").insert({ tenant_id: s.tenant_id, created_by: s.created_by, name: `${s.name} · ${day}`, subject: t.subject || c.subject, preheader: t.preheader || null, body_html: html }).select("id, name").single();
  if (te) throw te;
  // ENTERPRISE 2026-12-04: a series with its own list (mk_recurring.list_id) always goes to it; otherwise a new audience each time
  const fixedList = s.list_id ? (await admin.from("marketing_lists").select("id").eq("id", s.list_id).eq("tenant_id", s.tenant_id).maybeSingle()).data as any : null;
  const { data: li, error: le } = fixedList ? { data: fixedList, error: null }
    : await admin.from("marketing_lists").insert({ tenant_id: s.tenant_id, created_by: s.created_by, name: `${a.name || s.name} · ${day}`, description: (a.description || `Clickwise · ${s.name}`).slice(0, 240), entity: a.entity, kind: "dynamic", definition: recDefOf(a), folder: "Clickwise" }).select("id").single();
  if (le) throw le;
  const { data: reach } = await admin.rpc("mk_recurring_people", { p_tenant: s.tenant_id, p_list: li.id });
  if (!fixedList) await admin.from("marketing_lists").update({ member_count: Array.isArray(reach) ? reach.length : 0 }).eq("id", li.id);
  const { data: cp, error: ce } = await admin.from("marketing_campaigns").insert({
    tenant_id: s.tenant_id, created_by: s.created_by, status: "scheduled", scheduled_at: s.next_at, server_send: true, recurring_id: s.id,
    name: `${s.name} · ${day}`, list_id: li.id, subject: c.subject || t.subject, preheader: c.preheader || t.preheader || null, body_html: html,
    template_id: tp.id, template_name: tp.name, sender_account: s.sender_account, from_mailbox: s.from_address, reply_to: s.reply_to,
    track_opens: s.track_opens !== false, track_clicks: s.track_clicks !== false, tags: ["clickwise", "auto"],
    ai_brief: `${s.brief}\n\n${plan.summary}`.slice(0, 2000), ...(form ? { form_id: form.id } : {}),
  }).select("id").single();
  if (ce) throw ce;
  await admin.from("mk_recurring").update({ last_error: Array.isArray(reach) && !reach.length ? "Clickwise prepared the next send, but its audience is empty today." : formErr, updated_at: new Date().toISOString() }).eq("id", s.id);
  return { series: s.id, campaign: cp.id, people: Array.isArray(reach) ? reach.length : 0 };
}

async function recPrepare() {
  const admin = createClient(URL, SVC_KEY);
  const deadline = Date.now() + 120_000;
  const { data: ss } = await admin.from("mk_recurring").select("*").eq("status", "active").eq("ai", true).not("next_at", "is", null)
    .lte("next_at", new Date(Date.now() + 3 * 3600_000).toISOString()).order("next_at").limit(8);
  const out: any[] = [];
  for (const s of (ss ?? []) as any[]) {
    if (Date.now() > deadline) break;
    const { data: have } = await admin.from("marketing_campaigns").select("id").eq("recurring_id", s.id).eq("scheduled_at", s.next_at).limit(1);
    if ((have ?? []).length) continue;
    const at = Date.parse(s.next_at);
    if (at < Date.now() - 6 * 3600_000) {
      // the AI couldn't write this one in time: skip the date, keep the series going
      const next = recNext(s.schedule ?? {}, at, Number(s.sent_count) || 0);
      await admin.from("mk_recurring").update({ next_at: next == null ? null : new Date(next).toISOString(), ...(next == null ? { status: "ended", ended_at: new Date().toISOString() } : {}),
        last_error: `The send of ${recDay(at)} was skipped: Clickwise couldn't prepare it.` }).eq("id", s.id);
      continue;
    }
    const { data: allow } = await admin.rpc("ai_allowance_for", { p_tenant: s.tenant_id });
    if (!(allow as any)?.allowed) {
      await admin.from("mk_recurring").update({ last_error: (allow as any)?.reason === "limit" ? "This month's AI allowance is used up — Clickwise can't write the next send." : "AI is switched off for your company — Clickwise can't write the next send." }).eq("id", s.id);
      continue;
    }
    const meter: Spend[] = [];
    try { out.push(await recPrepareOne(admin, s, meter)); }
    catch (e) { await admin.from("mk_recurring").update({ last_error: `Clickwise couldn't prepare the next send: ${String((e as Error)?.message ?? e).slice(0, 300)}` }).eq("id", s.id); }
    finally {
      if (meter.length) {
        try { await admin.from("platform_ai_usage").insert(meter.map((m) => ({ tenant_id: s.tenant_id, user_id: s.created_by, feature: "marketing_autopilot", model: m.model, input_tokens: m.input, output_tokens: m.output }))); } catch { /* never block */ }
      }
    }
  }
  return { prepared: out.length, out };
}


/* ---------------------------------------------------------------------
   Feature: marketing_social_pilot — Maya › Social (Base, SQL 208, 2026-12-11).
   Maya plans and writes the company's posts by herself: for each free moment of the coming week (the series:
   posts a week, days, hour — Madrid time) ONE idea, written for every network that is on (LinkedIn, Facebook,
   Instagram, X, TikTok — each in its own way), with ONE brand graphic drawn here: an SVG template (headline · stat ·
   quote · tips) in the company's look, turned into a 1080×1080 PNG (resvg, Inter) and kept in the public bucket
   mk-media (Instagram and Facebook fetch it by its address). Optional photo: if OPENAI_API_KEY is set and the look
   asks for photos, an AI image instead (AI_IMAGE_MODEL, default gpt-image-1).
   Each network gets its own marketing_posts row (series 'maya-pilot', source 'maya'): mode 'auto' → status
   scheduled with the account to publish with (marketing-hub publishes LinkedIn, Facebook and Instagram at the time);
   mode 'review' (and always X / TikTok, not connected yet) → status draft, pilot_state 'review', for you to approve.
   pilot_due (pg_cron 'marketing-social-pilot' → mk_pilot_due, hourly): the series (mk_social_series, SQL 209 — a
   company can have several) that are on and launched and weren't planned in the last 20 hours; pilot_plan
   { series } (the app's "Plan now"). Each post keeps its series (marketing_posts.pilot_series). Within the company's AI
   allowance; tokens metered to whoever launched it ("marketing_social_pilot").
   --------------------------------------------------------------------- */
const PILOT_NETS = ["linkedin", "facebook", "instagram", "x", "tiktok"] as const;
type PilotNet = typeof PILOT_NETS[number];
const PILOT_AUTO: PilotNet[] = ["linkedin", "facebook", "instagram"];   // the ones the server can publish
const PILOT_TOOL = {
  name: "posts",
  description: "The posts for the coming moments: one idea each, written for every network asked for, with its graphic.",
  input_schema: {
    type: "object",
    properties: {
      ideas: {
        type: "array",
        items: {
          type: "object",
          properties: {
            angle: { type: "string", description: "What this post is about, in a few words (for the team)." },
            texts: {
              type: "object", description: "The post's text for each network asked for, ready to publish (hashtags included where they belong).",
              properties: { linkedin: { type: "string" }, facebook: { type: "string" }, instagram: { type: "string" }, x: { type: "string" }, tiktok: { type: "string" } },
            },
            use_link: { type: "boolean", description: "Whether the company's link goes with it (never in Instagram's text)." },
            graphic: {
              type: "object",
              properties: {
                template: { type: "string", enum: ["headline", "stat", "quote", "tips"] },
                kicker: { type: "string", description: "2–3 words above, e.g. the topic. Max 24 characters." },
                title: { type: "string", description: "The big line. headline: max 70 characters; quote: the quote, max 120; tips: the title, max 50." },
                body: { type: "string", description: "headline: one supporting sentence, max 140; stat: one sentence; quote: who says it (never an invented person's name)." },
                stat: { type: "string", description: "stat only: the figure, e.g. 72% or 3x — only a real one from the company's information." },
                stat_label: { type: "string", description: "stat only: what the figure is, max 60." },
                items: { type: "array", maxItems: 4, items: { type: "string" }, description: "tips only: up to 4 short points, max 60 each." },
              },
              required: ["template", "title"],
            },
            photo_prompt: { type: "string", description: "Older field — leave empty; use image." },
            image: {
              type: "object", description: "Only when AI pictures are on: the picture that goes with the post.",
              properties: {
                brief: { type: "string", description: "In English, 40–90 words: what the picture shows — subject, setting, composition, light, mood — a concrete visual metaphor of the post's message for its readers, not a generic office. Never real people, logos or text unless kind is text." },
                kind: { type: "string", enum: ["photo", "illustration", "3d", "text"], description: "photo: a realistic scene · illustration: a concept · 3d: an object or metaphor · text: the words ARE the picture (rare)." },
                words: { type: "string", description: "kind text only: the exact words, max 6, in the post's language." },
                avoid: { type: "string", description: "Anything to keep out, if needed." },
              },
              required: ["brief", "kind"],
            },
            video_script: { type: "string", description: "For TikTok / Reels: a 15–30 s script — hook, 3 scenes, close." },
            source: { type: "string", description: "Auto improve only: the address (from the research) of the news or source this post is built on, if any." },
          },
          required: ["angle", "texts", "graphic"],
        },
      },
    },
    required: ["ideas"],
  },
};
const PILOT_STYLE: Record<PilotNet, string> = {
  linkedin: "LinkedIn: 600–1300 characters, a first line that makes people stop, short paragraphs with line breaks, one question or call to action, 3–6 hashtags at the end.",
  facebook: "Facebook: 250–600 characters, warm and plain, one call to action, 0–3 hashtags.",
  instagram: "Instagram: caption 300–900 characters, first line hooks, line breaks, emojis sparingly, a call to action ('link in bio' — no links), then 8–15 relevant hashtags at the end.",
  x: "X: at most 260 characters including the link if any, punchy, 1–2 hashtags at most.",
  tiktok: "TikTok: caption up to 300 characters with 3–5 hashtags; also write video_script (hook, 3 quick scenes, close).",
};
const pilotEsc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** words into lines of about n characters, at most m lines (the last one with … when cut) */
function pilotWrap(text: unknown, n: number, m: number): string[] {
  const words = String(text ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = []; let cur = "";
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + " " + w).length <= n) cur += " " + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > m) { const keep = lines.slice(0, m); keep[m - 1] = keep[m - 1].replace(/[\s,.;:]*$/, "") + "…"; return keep; }
  return lines;
}
const pilotSpans = (lines: string[], x: number, y: number, lh: number) => lines.map((l, i) => `<tspan x="${x}" y="${y + i * lh}">${pilotEsc(l)}</tspan>`).join("");
/** The post's graphic: 1080×1080, the company's look (dark green + lime unless it says otherwise). */
function pilotSvg(g: any, look: any = {}): string {
  const light = look.theme === "light";
  const hex = (v: unknown, d: string) => (/^#[0-9a-f]{6}$/i.test(String(v ?? "")) ? String(v) : d);
  const bg = hex(look.bg, light ? "#f3f7f4" : "#0b3a2b"), bg2 = hex(look.bg2, light ? "#e6efe9" : "#05190f");
  const ink = hex(look.ink, light ? "#0b241a" : "#ffffff"), acc = hex(look.accent, light ? "#12a374" : "#d8f34e");
  const accInk = hex(look.accentInk, light ? "#ffffff" : "#1c2400"), soft = hex(look.soft, "#12a374");
  const brand = pilotEsc(String(look.brand ?? "").slice(0, 40));
  const site = pilotEsc(String(look.site ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "").slice(0, 40));
  const W = 1080, X = 88;
  let body = "";
  const kicker = g?.kicker ? (() => {
    const t = String(g.kicker).toUpperCase().slice(0, 30);
    return `<rect x="${X}" y="104" width="${Math.round(t.length * 19.5 + 52)}" height="52" rx="26" fill="${acc}"/><text x="${X + 24}" y="139" font-size="26" font-weight="700" letter-spacing="2" fill="${accInk}">${pilotEsc(t)}</text>`;
  })() : "";
  const t = String(g?.template ?? "headline");
  if (t === "stat" && g?.stat) {
    const stat = String(g.stat).slice(0, 8);
    const size = stat.length <= 3 ? 300 : stat.length <= 5 ? 240 : 190;
    const label = pilotWrap(g.stat_label || g.title, 26, 2), txt = pilotWrap(g.body, 44, 3);
    const y1 = 260 + size * 0.86 + 40;
    body = `${kicker}<text x="${X - 8}" y="${200 + size * 0.86}" font-size="${size}" font-weight="700" letter-spacing="-8" fill="${acc}">${pilotEsc(stat)}</text>
      <text font-size="54" font-weight="700" letter-spacing="-1" fill="${ink}">${pilotSpans(label, X, y1, 64)}</text>
      <text font-size="34" font-weight="500" fill="${ink}" fill-opacity="0.74">${pilotSpans(txt, X, y1 + label.length * 64 + 36, 48)}</text>`;
  } else if (t === "quote") {
    const q = pilotWrap(g?.title, 24, 6), fs = q.length > 4 ? 60 : 68, yq = 400 + q.length * fs * 1.18;
    body = `<text x="${X - 10}" y="330" font-size="340" font-weight="700" fill="${acc}">“</text>
      <text font-size="${fs}" font-weight="600" letter-spacing="-1" fill="${ink}">${pilotSpans(q, X, 400, Math.round(fs * 1.18))}</text>
      ${g?.body ? `<rect x="${X}" y="${yq + 26}" width="56" height="6" rx="3" fill="${acc}"/><text x="${X + 76}" y="${yq + 36}" font-size="32" font-weight="600" fill="${ink}" fill-opacity="0.8">${pilotEsc(String(g.body).slice(0, 48))}</text>` : ""}`;
  } else if (t === "tips" && Array.isArray(g?.items) && g.items.length) {
    const title = pilotWrap(g.title, 22, 3);
    let y = 240 + title.length * 76 + 40;
    const rows = g.items.slice(0, 4).map((it: unknown, i: number) => {
      const ls = pilotWrap(it, 36, 2);
      const r = `<circle cx="${X + 30}" cy="${y + 18}" r="30" fill="${acc}"/><text x="${X + 30}" y="${y + 30}" text-anchor="middle" font-size="32" font-weight="700" fill="${accInk}">${i + 1}</text>
        <text font-size="36" font-weight="500" fill="${ink}">${pilotSpans(ls, X + 86, y + 30, 46)}</text>`;
      y += Math.max(84, ls.length * 46 + 38);
      return r;
    }).join("");
    body = `${kicker}<text font-size="68" font-weight="700" letter-spacing="-1.5" fill="${ink}">${pilotSpans(title, X, 250, 76)}</text>${rows}`;
  } else {
    const title = pilotWrap(g?.title, 19, 5), fs = title.length > 4 ? 76 : 86, txt = pilotWrap(g?.body, 40, 4), y0 = 270 + fs * 0.6;
    body = `${kicker}<text font-size="${fs}" font-weight="700" letter-spacing="-2" fill="${ink}">${pilotSpans(title, X, y0, Math.round(fs * 1.08))}</text>
      <text font-size="36" font-weight="500" fill="${ink}" fill-opacity="0.76">${pilotSpans(txt, X, y0 + title.length * fs * 1.08 + 40, 50)}</text>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${W}" viewBox="0 0 ${W} ${W}" font-family="Inter">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg}"/><stop offset="1" stop-color="${bg2}"/></linearGradient>
    <radialGradient id="g1" cx="0.88" cy="0.1" r="0.6"><stop offset="0" stop-color="${acc}" stop-opacity="${light ? 0.22 : 0.32}"/><stop offset="1" stop-color="${acc}" stop-opacity="0"/></radialGradient>
    <radialGradient id="g2" cx="0.05" cy="1" r="0.7"><stop offset="0" stop-color="${soft}" stop-opacity="${light ? 0.16 : 0.45}"/><stop offset="1" stop-color="${soft}" stop-opacity="0"/></radialGradient>
    <pattern id="dots" width="36" height="36" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="2" fill="${ink}" fill-opacity="${light ? 0.06 : 0.07}"/></pattern>
  </defs>
  <rect width="${W}" height="${W}" fill="url(#bg)"/><rect width="${W}" height="${W}" fill="url(#g1)"/><rect width="${W}" height="${W}" fill="url(#g2)"/><rect width="${W}" height="${W}" fill="url(#dots)"/>
  ${body}
  <rect x="${X}" y="958" width="44" height="44" rx="12" fill="${acc}"/><text x="${X + 22}" y="989" text-anchor="middle" font-size="24" font-weight="700" fill="${accInk}">${pilotEsc((String(look.brand ?? "") || "·").slice(0, 1).toUpperCase())}</text>
  <text x="${X + 62}" y="989" font-size="28" font-weight="600" fill="${ink}">${brand}</text>
  ${site ? `<text x="${W - X}" y="989" text-anchor="end" font-size="26" font-weight="500" fill="${ink}" fill-opacity="0.62">${site}</text>` : ""}
</svg>`;
}
let PILOT_FONTS: Promise<Uint8Array[]> | null = null;
/** the renderer and the Inter font, once per instance (from unpkg / GitHub; tried again after a failure) */
function pilotFonts(): Promise<Uint8Array[]> {
  if (!PILOT_FONTS) {
    PILOT_FONTS = (async () => {
      await initWasm(fetch("https://unpkg.com/@resvg/resvg-wasm@2.6.2/index_bg.wasm"));
      return await Promise.all(["Bold", "SemiBold", "Medium"].map(async (w) => {
        const r = await fetch(`https://raw.githubusercontent.com/rsms/inter/v3.19/docs/font-files/Inter-${w}.otf`);
        if (!r.ok) throw new Error(`font ${w}: ${r.status}`);
        return new Uint8Array(await r.arrayBuffer());
      }));
    })().catch((e) => { PILOT_FONTS = null; throw e; });
  }
  return PILOT_FONTS;
}
async function pilotPng(g: any, look: any): Promise<Uint8Array> {
  const fonts = await pilotFonts();
  return new Resvg(pilotSvg(g, look), { font: { fontBuffers: fonts, defaultFontFamily: "Inter", loadSystemFonts: false } }).render().asPng();
}
/** an AI photo instead of the graphic — only when the platform has an image provider (OPENAI_API_KEY) */
async function pilotPhoto(prompt: string): Promise<Uint8Array | null> {
  const key = Deno.env.get("OPENAI_API_KEY");
  if (!key || !prompt.trim()) return null;
  try {
    const r = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("AI_IMAGE_MODEL") || "gpt-image-1", prompt: prompt.slice(0, 900), size: "1024x1024", n: 1 }),
    });
    const j = await r.json().catch(() => null);
    const b64 = j?.data?.[0]?.b64_json;
    return r.ok && b64 ? Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) : null;
  } catch { return null; }
}

/* ---------- AI images (2026-12-16): several engines, and for each picture Maya uses the one that does it best ----------
   Engines (each on only when its key is in the Supabase secrets — never in the app): google (Nano Banana, GEMINI_API_KEY,
   GEMINI_IMAGE_MODEL), openai (GPT Image, OPENAI_API_KEY, OPENAI_IMAGE_MODEL), flux (Black Forest Labs, BFL_API_KEY,
   BFL_MODEL, EU host by default), ideogram (IDEOGRAM_API_KEY — text inside the picture). Claude writes the brief and says
   what kind of picture it is (photo · illustration · 3d · text); the order to try comes from what each engine does best,
   the series can force one, and a failing engine hands over to the next. Each picture is metered at its list price (€). */
type ImgEngine = "google" | "openai" | "flux" | "ideogram";
type ImgKind = "photo" | "illustration" | "3d" | "text";
const IMG_ENGINES: ImgEngine[] = ["google", "openai", "flux", "ideogram"];
const IMG_KEY: Record<ImgEngine, string> = { google: "GEMINI_API_KEY", openai: "OPENAI_API_KEY", flux: "BFL_API_KEY", ideogram: "IDEOGRAM_API_KEY" };
/** € per 1K picture (list prices, December 2026) — what platform_ai_usage counts */
const IMG_EUR: Record<ImgEngine, number> = { google: 0.032, openai: 0.04, flux: 0.045, ideogram: 0.03 };
const imgHas = (e: ImgEngine) => !!Deno.env.get(IMG_KEY[e]);
const IMG_BEST: Record<ImgKind, ImgEngine[]> = {
  photo: ["flux", "google", "openai", "ideogram"],
  illustration: ["google", "openai", "flux", "ideogram"],
  "3d": ["google", "openai", "flux", "ideogram"],
  text: ["ideogram", "openai", "google", "flux"],
};
/** the engines to try, best first: by kind; with reference pictures only the ones that read them; the series' choice first */
function imgOrder(kind: ImgKind, refs: boolean, want?: string): ImgEngine[] {
  let o = [...(IMG_BEST[kind] ?? IMG_BEST.illustration)];
  if (refs) o = o.filter((e) => e === "google" || e === "openai");
  if (want && (IMG_ENGINES as string[]).includes(want)) o = [want as ImgEngine, ...o.filter((e) => e !== want)];
  return o.filter(imgHas);
}
interface ImgOut { bytes: Uint8Array; mime: string; engine: ImgEngine; model: string }
interface ImgRef { mime: string; data: string }
const b64of = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const bytesOf = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
async function imgFetch(url: string, headers: Record<string, string> = {}): Promise<{ bytes: Uint8Array; mime: string }> {
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`image ${r.status}`);
  return { bytes: new Uint8Array(await r.arrayBuffer()), mime: (r.headers.get("content-type") ?? "image/png").split(";")[0] };
}
async function imgGoogle(prompt: string, refs: ImgRef[]): Promise<ImgOut> {
  const model = Deno.env.get("GEMINI_IMAGE_MODEL") || "gemini-nano-banana-2.1";
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST", headers: { "x-goog-api-key": Deno.env.get("GEMINI_API_KEY")!, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [...refs.map((x) => ({ inlineData: { mimeType: x.mime, data: x.data } })), { text: prompt }] }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1" } },
    }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`google ${r.status} ${j?.error?.message ?? ""}`.slice(0, 240));
  const p = (j?.candidates?.[0]?.content?.parts ?? []).find((x: any) => x?.inlineData?.data || x?.inline_data?.data);
  const d = p?.inlineData ?? p?.inline_data;
  if (!d?.data) throw new Error(`google: no picture (${j?.candidates?.[0]?.finishReason ?? "?"})`);
  return { bytes: bytesOf(d.data), mime: d.mimeType ?? d.mime_type ?? "image/png", engine: "google", model };
}
async function imgOpenai(prompt: string, refs: ImgRef[]): Promise<ImgOut> {
  const key = Deno.env.get("OPENAI_API_KEY")!, quality = Deno.env.get("OPENAI_IMAGE_QUALITY") || "medium";
  const tryModel = async (model: string): Promise<ImgOut> => {
    let r: Response;
    if (refs.length) {
      const f = new FormData();
      f.append("model", model); f.append("prompt", prompt); f.append("size", "1024x1024"); f.append("quality", quality);
      refs.forEach((x, i) => f.append("image[]", new Blob([bytesOf(x.data)], { type: x.mime }), `ref${i}.${x.mime.split("/")[1] || "png"}`));
      r = await fetch("https://api.openai.com/v1/images/edits", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: f });
    } else {
      r = await fetch("https://api.openai.com/v1/images/generations", {
        method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, prompt: prompt.slice(0, 3800), size: "1024x1024", quality, n: 1 }),
      });
    }
    const j = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(`openai ${r.status} ${j?.error?.message ?? ""}`.slice(0, 240)), { status: r.status });
    const b64 = j?.data?.[0]?.b64_json;
    if (b64) return { bytes: bytesOf(b64), mime: "image/png", engine: "openai", model };
    if (j?.data?.[0]?.url) return { ...(await imgFetch(j.data[0].url)), engine: "openai", model };
    throw new Error("openai: no picture");
  };
  const model = Deno.env.get("OPENAI_IMAGE_MODEL") || "gpt-image-2.6-flare";
  try { return await tryModel(model); }
  catch (e) { if (model !== "gpt-image-1" && [400, 404].includes((e as any)?.status) && /model/i.test(String((e as Error).message))) return await tryModel("gpt-image-1"); throw e; }
}
async function imgFlux(prompt: string): Promise<ImgOut> {
  const key = Deno.env.get("BFL_API_KEY")!, host = (Deno.env.get("BFL_HOST") || "https://api.eu.bfl.ai").replace(/\/$/, "");
  const model = Deno.env.get("BFL_MODEL") || "flux-2-pro";
  const r = await fetch(`${host}/v1/${model}`, {
    method: "POST", headers: { "x-key": key, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({ prompt: prompt.slice(0, 3000), width: 1024, height: 1024, output_format: "png" }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.polling_url) throw new Error(`flux ${r.status} ${JSON.stringify(j?.detail ?? j?.error ?? "").slice(0, 160)}`);
  for (let i = 0; i < 60; i++) {
    await new Promise((ok) => setTimeout(ok, 1500));
    const p = await fetch(j.polling_url, { headers: { "x-key": key, accept: "application/json" } }).then((x) => x.json()).catch(() => null);
    const s = String(p?.status ?? "");
    if (s === "Ready" && p?.result?.sample) return { ...(await imgFetch(p.result.sample)), engine: "flux", model };
    if (/error|fail|moderat/i.test(s)) throw new Error(`flux: ${s}`);
  }
  throw new Error("flux: took too long");
}
async function imgIdeogram(prompt: string): Promise<ImgOut> {
  const path = Deno.env.get("IDEOGRAM_PATH") || "/v1/ideogram-v3/generate";
  const f = new FormData();
  f.append("prompt", prompt.slice(0, 3000)); f.append("aspect_ratio", "1x1"); f.append("rendering_speed", "DEFAULT"); f.append("magic_prompt", "OFF");
  const r = await fetch(`https://api.ideogram.ai${path}`, { method: "POST", headers: { "Api-Key": Deno.env.get("IDEOGRAM_API_KEY")! }, body: f });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.data?.[0]?.url) throw new Error(`ideogram ${r.status} ${JSON.stringify(j?.error ?? j?.message ?? "").slice(0, 160)}`);
  return { ...(await imgFetch(j.data[0].url)), engine: "ideogram", model: path.split("/").filter(Boolean).slice(-2, -1)[0] || "ideogram" };
}
const IMG_STYLE: Record<ImgKind, string> = {
  photo: "A real editorial photograph: natural light, believable setting, shallow depth of field, high detail, no stock-photo clichés.",
  illustration: "A modern editorial illustration: clean flat-vector shapes, a few colours, generous negative space.",
  "3d": "A soft 3D render: rounded clay and frosted-glass materials, studio lighting, gentle shadows.",
  text: "A clean graphic-design poster with bold, perfectly spelled typography.",
};
/** what the engine is asked: the style, Claude's brief, the brand colours and the rules */
function imgPrompt(o: { brief: string; kind: ImgKind; words?: string; avoid?: string; look?: any; forBrand?: boolean; edit?: string }): string {
  if (o.edit) return `Edit this picture: ${rs(o.edit, 600)}. Keep everything else as it is — the same scene, framing and style. No text, letters or logos unless asked.`;
  const hex = (v: unknown) => (/^#[0-9a-f]{6}$/i.test(String(v ?? "")) ? String(v) : "");
  const colours = [hex(o.look?.accent), hex(o.look?.bg)].filter(Boolean);
  return [
    IMG_STYLE[o.kind] ?? IMG_STYLE.illustration,
    rs(o.brief, 1400),
    colours.length ? `Colour accents that fit the brand: ${colours.join(", ")} (subtle, never a flat fill).` : "",
    o.forBrand ? "Composition: the main subject in the upper half; the lower 45% calm and simple — a text panel goes over it." : "",
    o.kind === "text" && o.words ? `The picture shows exactly this text, spelled exactly: "${rs(o.words, 80)}". No other text.` : "No text, letters, numbers, logos or watermarks anywhere in the picture.",
    "No recognisable real people and no other companies' logos or products.",
    o.avoid ? `Avoid: ${rs(o.avoid, 300)}.` : "",
    "Square format.",
  ].filter(Boolean).join("\n");
}
/** one picture: the engines in order until one gives it (null when none is set up or all failed) */
async function aiImage(meter: Spend[], o: { brief: string; kind: ImgKind; words?: string; avoid?: string; look?: any; forBrand?: boolean; engine?: string; refs?: ImgRef[]; edit?: string }): Promise<ImgOut | null> {
  const refs = o.refs ?? [], prompt = imgPrompt(o);
  for (const e of imgOrder(o.kind, refs.length > 0, o.engine)) {
    try {
      const out = e === "google" ? await imgGoogle(prompt, refs) : e === "openai" ? await imgOpenai(prompt, refs) : e === "flux" ? await imgFlux(prompt) : await imgIdeogram(prompt);
      meter.push({ model: out.model, input: 0, output: 0, eur: IMG_EUR[e] });
      return out;
    } catch (err) { console.warn(`ai image · ${e}:`, String((err as Error)?.message ?? err)); }
  }
  return null;
}
/** the kind of picture: the series' style when it sets one, else what Maya chose for this post */
const imgKindOf = (look: any, k: unknown): ImgKind => {
  const s = String(look?.style ?? "auto");
  if (["photo", "illustration", "3d"].includes(s)) return s as ImgKind;
  return (["photo", "illustration", "3d", "text"].includes(String(k)) ? k : "photo") as ImgKind;
};
/** the series' AI picture mode: off (the brand designs) · brand (AI picture + the brand panel on it) · full (only the AI picture) */
const imgModeOf = (look: any): "off" | "brand" | "full" => (["brand", "full", "off"].includes(look?.ai) ? look.ai : look?.photos ? "full" : "off");
/** AI picture with the brand on it: the picture full-bleed, a panel in the brand's colours rising from the bottom, the
 *  kicker, the line (or the figure) and the brand footer — the words always exact, whatever the engine */
function pilotSvgPhoto(g: any, look: any, img: ImgOut): string {
  const light = look.theme === "light";
  const hex = (v: unknown, d: string) => (/^#[0-9a-f]{6}$/i.test(String(v ?? "")) ? String(v) : d);
  const bg = hex(look.bg, light ? "#f3f7f4" : "#0b3a2b"), bg2 = hex(look.bg2, light ? "#e6efe9" : "#05190f");
  const ink = hex(look.ink, light ? "#0b241a" : "#ffffff"), acc = hex(look.accent, light ? "#12a374" : "#d8f34e");
  const accInk = hex(look.accentInk, light ? "#ffffff" : "#1c2400");
  const brand = pilotEsc(String(look.brand ?? "").slice(0, 40));
  const site = pilotEsc(String(look.site ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "").slice(0, 40));
  const W = 1080, X = 88, t = String(g?.template ?? "headline");
  const isStat = t === "stat" && g?.stat, isQuote = t === "quote";
  const raw = isStat ? (g.stat_label || g.title) : isQuote ? `“${String(g?.title ?? "").replace(/^[“"]|[”"]$/g, "")}”` : g?.title;
  const lines = pilotWrap(raw, isQuote ? 30 : 24, 3), fs = isQuote ? 50 : 62, lh = Math.round(fs * 1.12);
  const yT = 905 - (lines.length - 1) * lh;
  const yS = yT - fs - 18;
  const top = isStat ? yS - 150 : yT - fs;
  const kicker = g?.kicker ? (() => {
    const k = String(g.kicker).toUpperCase().slice(0, 30), y = top - 76;
    return `<rect x="${X}" y="${y}" width="${Math.round(k.length * 19.5 + 52)}" height="52" rx="26" fill="${acc}"/><text x="${X + 24}" y="${y + 35}" font-size="26" font-weight="700" letter-spacing="2" fill="${accInk}">${pilotEsc(k)}</text>`;
  })() : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${W}" viewBox="0 0 ${W} ${W}" font-family="Inter">
  <defs><linearGradient id="sc" x1="0" y1="0" x2="0" y2="1"><stop offset="0.34" stop-color="${bg}" stop-opacity="0"/><stop offset="0.6" stop-color="${bg}" stop-opacity="0.86"/><stop offset="1" stop-color="${bg2}" stop-opacity="0.97"/></linearGradient></defs>
  <rect width="${W}" height="${W}" fill="${bg}"/>
  <image x="0" y="0" width="${W}" height="${W}" preserveAspectRatio="xMidYMid slice" href="data:${img.mime};base64,${b64of(img.bytes)}"/>
  <rect width="${W}" height="${W}" fill="url(#sc)"/>
  ${kicker}
  ${isStat ? `<text x="${X - 6}" y="${yS}" font-size="150" font-weight="700" letter-spacing="-5" fill="${acc}">${pilotEsc(String(g.stat).slice(0, 8))}</text>` : ""}
  <text font-size="${fs}" font-weight="700" letter-spacing="-1.5" fill="${ink}">${pilotSpans(lines, X, yT, lh)}</text>
  <rect x="${X}" y="958" width="44" height="44" rx="12" fill="${acc}"/><text x="${X + 22}" y="989" text-anchor="middle" font-size="24" font-weight="700" fill="${accInk}">${pilotEsc((String(look.brand ?? "") || "·").slice(0, 1).toUpperCase())}</text>
  <text x="${X + 62}" y="989" font-size="28" font-weight="600" fill="${ink}">${brand}</text>
  ${site ? `<text x="${W - X}" y="989" text-anchor="end" font-size="26" font-weight="500" fill="${ink}" fill-opacity="0.7">${site}</text>` : ""}
</svg>`;
}
/** the post's picture as the series wants it; returns the file to keep and what it is (graphic · ai_brand · ai) */
async function pilotPicture(svc: any, meter: Spend[], tenant: string, folder: string, g: any, look: any, im: any, extra: { refs?: ImgRef[]; edit?: string; engine?: string; mode?: "brand" | "full" } = {}): Promise<{ url: string | null; by: string; ai?: any }> {
  const mode = extra.mode ?? imgModeOf(look);
  let bytes: Uint8Array | null = null, mime = "image/png", by = "graphic", ai: any = undefined;
  if (mode !== "off" && (im?.brief || extra.edit)) {
    const kind = imgKindOf(look, im?.kind);
    const out = await aiImage(meter, { brief: String(im?.brief ?? g?.title ?? ""), kind, words: im?.words, avoid: im?.avoid, look, forBrand: mode === "brand", engine: extra.engine ?? look?.engine, refs: extra.refs, edit: extra.edit });
    if (out) {
      const ext = out.mime.includes("jpeg") ? "jpg" : out.mime.includes("webp") ? "webp" : "png";
      const rawPath = `${tenant}/ai/${crypto.randomUUID()}.${ext}`;
      const up = await svc.storage.from("mk-media").upload(rawPath, out.bytes, { contentType: out.mime, upsert: false });
      const raw = up.error ? null : svc.storage.from("mk-media").getPublicUrl(rawPath).data.publicUrl;
      ai = { engine: out.engine, model: out.model, kind, brief: rs(im?.brief ?? "", 1400), raw };
      if (mode === "brand") {
        const fonts = await pilotFonts();
        bytes = new Resvg(pilotSvgPhoto(g, look, out), { font: { fontBuffers: fonts, defaultFontFamily: "Inter", loadSystemFonts: false } }).render().asPng(); by = "ai_brand";
      } else if (/png|jpe?g/.test(out.mime)) { bytes = out.bytes; mime = out.mime; by = "ai"; }
      else { // a WebP from an engine: put it through resvg so LinkedIn and Instagram take it
        const fonts = await pilotFonts();
        bytes = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080"><image width="1080" height="1080" preserveAspectRatio="xMidYMid slice" href="data:${out.mime};base64,${b64of(out.bytes)}"/></svg>`, { font: { fontBuffers: fonts, loadSystemFonts: false } }).render().asPng(); by = "ai";
      }
    }
  }
  if (!bytes) bytes = await pilotPng(g ?? { template: "headline", title: im?.brief ?? "" }, look);
  const path = `${tenant}/${folder}/${crypto.randomUUID()}.${mime.includes("jpeg") ? "jpg" : "png"}`;
  const up = await svc.storage.from("mk-media").upload(path, bytes, { contentType: mime, upsert: false });
  return { url: up.error ? null : svc.storage.from("mk-media").getPublicUrl(path).data.publicUrl, by, ai };
}
/** the days and times to fill: the next 14 days at the pilot's days (1 = Monday) and hour, Madrid time */
function pilotSlots(cfg: any, taken: Set<string>, want: number): string[] {
  const out: string[] = [];
  const days = (Array.isArray(cfg.days) && cfg.days.length ? cfg.days : [1, 3, 5]).map(Number);
  const hour = Math.min(23, Math.max(0, Number(cfg.hour ?? 10)));
  for (let k = 1; k <= 14 && out.length < want; k++) {
    const d = new Date(Date.now() + k * 864e5);
    const iso = d.toISOString().slice(0, 10);
    const dow = ((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
    if (!days.includes(dow) || taken.has(iso)) continue;
    // Madrid: UTC+1 in winter, +2 in summer (last Sunday of March → last Sunday of October)
    const y = Number(iso.slice(0, 4));
    const lastSun = (m: number) => { const e = new Date(Date.UTC(y, m + 1, 0)); return e.getUTCDate() - e.getUTCDay(); };
    const md = Number(iso.slice(5, 7)) - 1, dd = Number(iso.slice(8, 10));
    const summer = (md > 2 && md < 9) || (md === 2 && dd >= lastSun(2)) || (md === 9 && dd < lastSun(9));
    out.push(new Date(Date.UTC(y, md, dd, hour - (summer ? 2 : 1), 0, 0)).toISOString());
  }
  return out;
}
/* ---- the best time to publish v2 (SQL 210/211): a small Bayesian model per network, learnt from your own posts ----
   Each post is measured once, about 48 h after it went out (marketing-hub writes results.<net>.m48): engagement (reactions,
   comments, shares, saves, clicks) divided by impressions — or, where a network gives no impressions (LinkedIn as a person),
   engagement alone. To keep the topic and the picture out of it, each post is compared with the median of its own series
   (log of the ratio). The score of a moment = a day effect + an hour effect (in the AUDIENCE's time zone); both start from
   B2B benchmarks (the prior) and every measured post moves them — little at first, more as posts pile up (normal-normal
   shrinkage, fitted by back-fitting). Planning draws from that uncertainty (Thompson sampling): mostly the best moment,
   sometimes another one that might be better, so it keeps learning and corrects itself. Times are local to the audience:
   Instagram followers by country (marketing-hub, daily), else the countries of the CRM companies, else Madrid. */
const PILOT_BEST: Record<string, { days: Record<number, number>; hour: number }> = {
  linkedin: { days: { 2: 1, 3: 1, 4: 0.95, 1: 0.6, 5: 0.5, 6: 0.1, 7: 0.1 }, hour: 9 },
  facebook: { days: { 3: 1, 4: 0.95, 5: 0.85, 2: 0.8, 1: 0.65, 6: 0.3, 7: 0.25 }, hour: 11 },
  instagram: { days: { 2: 1, 3: 1, 4: 0.9, 1: 0.75, 5: 0.7, 6: 0.35, 7: 0.3 }, hour: 12 },
  x: { days: { 2: 1, 3: 1, 4: 0.95, 1: 0.7, 5: 0.6, 6: 0.2, 7: 0.2 }, hour: 10 },
  tiktok: { days: { 2: 1, 4: 1, 5: 0.9, 3: 0.85, 1: 0.6, 6: 0.55, 7: 0.5 }, hour: 18 },
};
const PILOT_HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
const PILOT_DAYS = [1, 2, 3, 4, 5, 6, 7];
const TZ_OF: Record<string, string> = {
  ES: "Europe/Madrid", PT: "Europe/Lisbon", GB: "Europe/London", IE: "Europe/Dublin", FR: "Europe/Paris", DE: "Europe/Berlin", IT: "Europe/Rome",
  NL: "Europe/Amsterdam", BE: "Europe/Brussels", LU: "Europe/Luxembourg", CH: "Europe/Zurich", AT: "Europe/Vienna", DK: "Europe/Copenhagen",
  SE: "Europe/Stockholm", NO: "Europe/Oslo", FI: "Europe/Helsinki", PL: "Europe/Warsaw", CZ: "Europe/Prague", GR: "Europe/Athens", RO: "Europe/Bucharest",
  US: "America/New_York", CA: "America/Toronto", MX: "America/Mexico_City", CO: "America/Bogota", PE: "America/Lima", CL: "America/Santiago",
  AR: "America/Argentina/Buenos_Aires", BR: "America/Sao_Paulo", UY: "America/Montevideo", EC: "America/Guayaquil", AE: "Asia/Dubai", IN: "Asia/Kolkata",
};
/** minutes the zone is ahead of UTC at that instant */
function tzOffsetMin(tz: string, t: number): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(t)).filter((x) => x.type !== "literal").map((x) => [x.type, Number(x.value)]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute) - Math.floor(t / 60000) * 60000) / 60000);
}
/** that day and hour in the zone, as a UTC timestamp */
function localToUtc(day: string, hour: number, tz: string): string {
  const guess = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), hour, 0, 0);
  let t = guess - tzOffsetMin(tz, guess) * 60000;
  t = guess - tzOffsetMin(tz, t) * 60000;            // once more across a clock change
  return new Date(t).toISOString();
}
/** weekday (1 = Monday) and hour of an instant in the zone, and its local date */
function localParts(t: number, tz: string): { d: number; h: number; day: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", weekday: "short" })
    .formatToParts(new Date(t)).filter((x) => x.type !== "literal").map((x) => [x.type, x.value]));
  const d = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[String(p.weekday)] ?? 1;
  return { d, h: Number(p.hour) % 24, day: `${p.year}-${p.month}-${p.day}` };
}
/** the audience's time zone: Instagram followers (marketing-hub), else the CRM companies' countries, else Madrid */
async function pilotAudience(svc: any, cfg: any): Promise<{ tz: string; country: string | null; source: "instagram" | "crm" | "default"; share: number }> {
  const pick = (c: Record<string, number>) => {
    const tot = Object.values(c).reduce((a, b) => a + b, 0);
    const top = Object.entries(c).filter(([k]) => TZ_OF[k.toUpperCase()]).sort((a, b) => b[1] - a[1])[0];
    return top && tot ? { country: top[0].toUpperCase(), share: top[1] / tot } : null;
  };
  const ig = cfg.audience?.countries && Date.now() - new Date(cfg.audience.at ?? 0).getTime() < 14 * 864e5 ? pick(cfg.audience.countries) : null;
  if (ig) return { tz: TZ_OF[ig.country], country: ig.country, source: "instagram", share: ig.share };
  const { data } = await svc.from("companies").select("country").eq("tenant_id", cfg.tenant_id).not("country", "is", null).limit(5000);
  const cnt: Record<string, number> = {};
  for (const r of (data ?? []) as any[]) { const k = String(r.country ?? "").trim().toUpperCase().slice(0, 2); if (k) cnt[k] = (cnt[k] ?? 0) + 1; }
  const crm = pick(cnt);
  if (crm) return { tz: TZ_OF[crm.country], country: crm.country, source: "crm", share: crm.share };
  return { tz: "Europe/Madrid", country: null, source: "default", share: 0 };
}
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
type NetModel = { a: Record<number, [number, number]>; b: Record<number, [number, number]>; n: number; rate: boolean };
/** fit one network: posterior mean and variance of each day effect and hour effect (log scale, relative to the series' median) */
function pilotFit(net: string, obs: { d: number; h: number; y: number }[]): NetModel {
  const bench = PILOT_BEST[net] ?? PILOT_BEST.linkedin;
  const ld = PILOT_DAYS.map((d) => 0.6 * Math.log(Math.max(0.1, bench.days[d] ?? 0.1)));   // log weights, softened
  const cd = ld.reduce((a, b) => a + b, 0) / ld.length;
  const lh = PILOT_HOURS.map((h) => Math.max(-0.5, -0.03 * (h - bench.hour) ** 2));          // a soft bump round the benchmark hour
  const ch = lh.reduce((a, b) => a + b, 0) / lh.length;
  const TAU = 0.4, SIG = 0.7;                                   // prior spread of an effect; noise of one post (log scale)
  const a: Record<number, [number, number]> = {}, b: Record<number, [number, number]> = {};
  PILOT_DAYS.forEach((d, i) => { a[d] = [ld[i] - cd, TAU * TAU]; });
  PILOT_HOURS.forEach((h, i) => { b[h] = [lh[i] - ch, TAU * TAU]; });
  const prA = Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v[0]])), prB = Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v[0]]));
  let c = 0;                                                    // the level of this company's posts vs their series (≈ 0)
  for (let it = 0; it < 12 && obs.length; it++) {
    c = obs.reduce((s, o) => s + o.y - a[o.d][0] - b[o.h][0], 0) / (obs.length + (SIG * SIG));
    for (const d of PILOT_DAYS) {
      const r = obs.filter((o) => o.d === d).map((o) => o.y - c - b[o.h][0]);
      const prec = 1 / (TAU * TAU) + r.length / (SIG * SIG);
      a[d] = [(prA[d] / (TAU * TAU) + r.reduce((s, x) => s + x, 0) / (SIG * SIG)) / prec, 1 / prec];
    }
    for (const h of PILOT_HOURS) {
      const r = obs.filter((o) => o.h === h).map((o) => o.y - c - a[o.d][0]);
      const prec = 1 / (TAU * TAU) + r.length / (SIG * SIG);
      b[h] = [(prB[h] / (TAU * TAU) + r.reduce((s, x) => s + x, 0) / (SIG * SIG)) / prec, 1 / prec];
    }
  }
  return { a, b, n: obs.length, rate: false };
}
/** the measured posts of the company per network, as (weekday, hour, log score vs its series' median) in the audience's zone */
async function pilotObs(svc: any, tenant: string, nets: string[], tz: string) {
  const since = new Date(Date.now() - 365 * 864e5).toISOString();
  const { data } = await svc.from("marketing_posts").select("networks, published_at, results, pilot_series, series").eq("tenant_id", tenant).eq("status", "published").gte("published_at", since).limit(1500);
  const out: Record<string, { d: number; h: number; y: number }[]> = {}, rated: Record<string, boolean> = {};
  for (const n of nets) {
    const rows: { g: string; t: number; v: number; rate: boolean }[] = [];
    for (const p of (data ?? []) as any[]) {
      const m = p.results?.[n]?.m48, at = p.results?.[n]?.auto_at;
      if (!m || !at || !(p.networks ?? []).includes(n) || Number(m.age_h ?? 0) > 96) continue;
      const eng = Number(m.likes ?? 0) + Number(m.comments ?? 0) + Number(m.shares ?? 0) + Number(m.saves ?? 0) + Number(m.clicks ?? 0);
      const den = Number(m.impressions ?? 0) || Number(m.reach ?? 0);
      rows.push({ g: String(p.pilot_series ?? p.series ?? "other"), t: new Date(at).getTime(), v: den > 0 ? eng / den : eng, rate: den > 0 });
    }
    // rates where the network gives impressions, counts otherwise — never mixed within one network
    const useRate = rows.filter((r) => r.rate).length >= Math.max(1, rows.length / 2);
    const keep = rows.filter((r) => r.rate === useRate);
    rated[n] = useRate;
    const all = median(keep.map((r) => r.v));
    const byG: Record<string, number[]> = {};
    for (const r of keep) (byG[r.g] ??= []).push(r.v);
    out[n] = keep.map((r) => {
      const base = (byG[r.g].length >= 3 ? median(byG[r.g]) : all) || 1e-9;
      const lp = localParts(r.t, tz);
      const h = PILOT_HOURS.reduce((best, x) => (Math.abs(x - lp.h) < Math.abs(best - lp.h) ? x : best), PILOT_HOURS[0]);
      const y = useRate ? Math.log((r.v + 1e-4) / (base + 1e-4)) : Math.log((r.v + 1) / (base + 1));
      return { d: lp.d, h, y: Math.max(-2, Math.min(2, y)) };
    });
  }
  return { obs: out, rated };
}
/** the model for a series: per network fit, the audience's zone, what to show (means + confidence) and a Thompson draw to plan with */
async function pilotModel(svc: any, cfg: any, nets: string[], per: number) {
  const aud = await pilotAudience(svc, cfg);
  const { obs, rated } = await pilotObs(svc, cfg.tenant_id, nets, aud.tz);
  const models: Record<string, NetModel> = {};
  for (const n of nets) models[n] = { ...pilotFit(n, obs[n] ?? []), rate: !!rated[n] };
  const k = Math.min(7, Math.max(1, per));
  const topDays = (score: Record<number, number>) => Object.entries(score).sort((x, y) => y[1] - x[1]).slice(0, k).map(([d]) => Number(d)).sort((x, y) => x - y);
  const draw = () => {
    const sa: Record<string, Record<number, number>> = {}, sb: Record<string, Record<number, number>> = {};
    for (const n of nets) {
      // X and TikTok are posted by hand and never measured: trying other moments there would teach nothing — keep their best guess
      const ex = n === "x" || n === "tiktok" ? 0 : 1;
      sa[n] = Object.fromEntries(PILOT_DAYS.map((d) => [d, models[n].a[d][0] + ex * Math.sqrt(models[n].a[d][1]) * gauss()]));
      sb[n] = Object.fromEntries(PILOT_HOURS.map((h) => [h, models[n].b[h][0] + ex * Math.sqrt(models[n].b[h][1]) * gauss()]));
    }
    const score: Record<number, number> = Object.fromEntries(PILOT_DAYS.map((d) => [d, nets.reduce((s, n) => s + sa[n][d], 0)]));
    const hours: Record<string, number> = Object.fromEntries(nets.map((n) => [n, Number(Object.entries(sb[n]).sort((x, y) => y[1] - x[1])[0][0])]));
    return { days: topDays(score), hours };
  };
  // what to show: the moments with the best mean, and how sure — the share of 2,000 draws in which each one wins
  const meanScore: Record<number, number> = Object.fromEntries(PILOT_DAYS.map((d) => [d, nets.reduce((s, n) => s + models[n].a[d][0], 0)]));
  const days = topDays(meanScore);
  const hours: Record<string, number> = Object.fromEntries(nets.map((n) => [n, Number(Object.entries(models[n].b).sort((x, y) => y[1][0] - x[1][0])[0][0])]));
  const dayHits: Record<number, number> = {}, hourHits: Record<string, number> = {};
  const N = 2000;
  for (let i = 0; i < N; i++) {
    const t = draw();
    for (const d of t.days) if (days.includes(d)) dayHits[d] = (dayHits[d] ?? 0) + 1;
    for (const n of nets) if (t.hours[n] === hours[n]) hourHits[n] = (hourHits[n] ?? 0) + 1;
  }
  const samples = Object.fromEntries(nets.map((n) => [n, models[n].n]));
  const tot = Object.values(samples).reduce((s, x) => s + x, 0), least = Math.min(...nets.map((n) => models[n].n));
  const best = {
    v: 2, days, hours, samples,
    conf: { days: Object.fromEntries(days.map((d) => [d, Math.round(((dayHits[d] ?? 0) / N) * 100)])), hours: Object.fromEntries(nets.map((n) => [n, Math.round(((hourHits[n] ?? 0) / N) * 100)])) },
    rated: Object.fromEntries(nets.map((n) => [n, models[n].rate])),
    basis: tot === 0 ? "benchmarks" : least >= 20 ? "yours" : "learning",
    tz: aud.tz, country: aud.country, tz_source: aud.source, at: new Date().toISOString(),
  };
  return { best, draw };
}
/** the free local days of the next two weeks on the chosen weekdays */
function pilotDaysTz(days: number[], taken: Set<string>, want: number, tz: string): string[] {
  const out: string[] = [];
  for (let k = 1; k <= 14 && out.length < want; k++) {
    const lp = localParts(Date.now() + k * 864e5, tz);
    if (days.includes(lp.d) && !taken.has(lp.day) && !out.includes(lp.day)) out.push(lp.day);
  }
  return out;
}

/* ---------------------------------------------------------------------
   Auto improve (SQL 216, 2026-12-15): before Maya writes a series' next posts she researches — what is happening now
   in the company's market (news, rules and standards, the economy: whatever affects the company, its clients or the
   clients it wants), which posts on these subjects work for others (formats, hooks, angles), and what her own measured
   posts of this series teach (the best and the worst at 48 h). The series' topics stay the general direction; the
   research picks timely subjects within it. Web search (Anthropic's server tool; if this API key can't use it, she
   works from her own posts only and says so). Kept on mk_social_series.research for the app to show. With it on, a
   series is only planned for the next two days, so what she read is fresh for every post.
   --------------------------------------------------------------------- */
const SOCIAL_RESEARCH_MODEL = Deno.env.get("AI_MODEL_SOCIAL_RESEARCH") || PROSPECT_WEB_MODEL;
const PILOT_RESEARCH_TOOL = {
  name: "research",
  description: "What you found, for the next posts.",
  input_schema: {
    type: "object",
    properties: {
      news: { type: "array", maxItems: 8, description: "What is happening now that matters to the company, its clients or its target clients — only items you found in your searches.",
        items: { type: "object", properties: { title: { type: "string", description: "Max 120 characters." }, why: { type: "string", description: "Why it matters to them, one sentence, max 200." }, url: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD if known." } }, required: ["title", "why", "url"] } },
      working: { type: "array", maxItems: 6, description: "What works for others posting on these subjects: a format, hook or angle, and who does it well.",
        items: { type: "object", properties: { what: { type: "string", description: "Max 160 characters." }, who: { type: "string", description: "A company, a creator or a kind of account. Max 80." }, url: { type: "string" } }, required: ["what"] } },
      lessons: { type: "array", maxItems: 5, items: { type: "string" }, description: "What the company's own measured posts teach (from the data given), max 160 characters each. Empty if there are too few." },
      angles: { type: "array", maxItems: 10, description: "The proposed posts, in order: one per moment asked for.",
        items: { type: "object", properties: { topic: { type: "string", description: "Max 100 characters." }, angle: { type: "string", description: "How to tell it and why now, max 240." }, url: { type: "string", description: "The source it rests on, if any." } }, required: ["topic", "angle"] } },
    },
    required: ["news", "angles"],
  },
};
const PILOT_RESEARCH_BRIEF = `You are the researcher of Maya, the social media manager of a B2B company. Before she writes the next posts you find out, with web searches:
1. What is happening now (the last 30 days first) in the company's market that affects the company, its clients or the clients it wants: news, regulation and standards, the economy, technology, events. Work out the market from what the company does, who it sells to and its topics (e.g. a consolidation software company: IFRS and local GAAP changes, closing and reporting, auditors, CFO news, M&A). Search in the posts' language and in English.
2. Which posts on these subjects work well for others on LinkedIn and the other networks: formats, hooks, angles, and who does it well.
3. What the company's own measured posts teach — given to you as data; say nothing about it if there are too few.
Then propose the posts asked for: each within the company's general direction (its topics), preferably tied to something current you found, each different from the others and from the recent ideas. Never invent news, figures or sources: every news item and every source must be an address from your searches. Answer with exactly one call to the "research" tool.`;
/** the series' own measured posts (48 h after publishing), best and worst — what Maya can learn from */
async function pilotOwn(svc: any, cfg: any) {
  const since = new Date(Date.now() - 180 * 864e5).toISOString();
  const { data } = await svc.from("marketing_posts").select("title, ai_brief, networks, results, published_at").eq("tenant_id", cfg.tenant_id).eq("pilot_series", cfg.id).eq("status", "published").gte("published_at", since).limit(400);
  const rows: { angle: string; net: string; v: number; rate: boolean }[] = [];
  for (const p of (data ?? []) as any[]) for (const n of (p.networks ?? []) as string[]) {
    const m = p.results?.[n]?.m48;
    if (!m) continue;
    const eng = Number(m.likes ?? 0) + Number(m.comments ?? 0) + Number(m.shares ?? 0) + Number(m.saves ?? 0) + Number(m.clicks ?? 0);
    const den = Number(m.impressions ?? 0) || Number(m.reach ?? 0);
    rows.push({ angle: rs(String(p.ai_brief || p.title || "").split("\n")[0], 160), net: n, v: den > 0 ? eng / den : eng, rate: den > 0 });
  }
  // each post against the median of its own network (rates and counts never mixed)
  const scored: { angle: string; net: string; x: number }[] = [];
  for (const n of new Set(rows.map((r) => r.net))) {
    const mine = rows.filter((r) => r.net === n), useRate = mine.filter((r) => r.rate).length >= mine.length / 2;
    const keep = mine.filter((r) => r.rate === useRate), med = median(keep.map((r) => r.v)) || 1e-9;
    for (const r of keep) scored.push({ angle: r.angle, net: n, x: Math.round(((r.v + 1e-4) / (med + 1e-4)) * 10) / 10 });
  }
  scored.sort((a, b) => b.x - a.x);
  return { n: scored.length, best: scored.slice(0, 4), worst: scored.length >= 6 ? scored.slice(-3).reverse() : [] };
}
/** research the market, what works for others and the series' own results; kept on the series */
async function pilotResearch(svc: any, cfg: any, info: any, want: number, meter: Spend[]) {
  const own = await pilotOwn(svc, cfg);
  const lang = rs(cfg.lang, 10) || "es";
  const msg = `The company and the series:\n${JSON.stringify({ ...info, how_we_write: undefined })}\n\nIts own measured posts (x = engagement against the median of that network, 48 h after publishing; ${own.n} measured): ${JSON.stringify({ best: own.best, worst: own.worst })}\n\nPropose ${want} post${want === 1 ? "" : "s"}, written later in "${lang}". Today is ${new Date().toISOString().slice(0, 10)}.`;
  const country = /^[a-z]{2}$/i.test(String(lang)) ? ({ es: "ES", pt: "PT", de: "DE", fr: "FR", it: "IT", nl: "NL" } as Record<string, string>)[lang.toLowerCase()] : undefined;
  const tools: any[] = [{ type: "web_search_20250305", name: "web_search", max_uses: 6, ...(country ? { user_location: { type: "approximate", country } } : {}) }, PILOT_RESEARCH_TOOL];
  let messages: any[] = [{ role: "user", content: msg }];
  let web = true, out: any = null, searches = 0, got: any = null;
  const ask = (ts: any[]) => claude(meter, { model: SOCIAL_RESEARCH_MODEL, max_tokens: 5000, system: [{ type: "text", text: PILOT_RESEARCH_BRIEF, cache_control: { type: "ephemeral" } }], tools: ts, messages });
  try { out = await ask(tools); }
  catch (e) {
    if (!/web.?search|server tool|not enabled|tool type/i.test(String((e as Error).message))) throw e;
    web = false; out = await ask([PILOT_RESEARCH_TOOL]);
  }
  for (let i = 0; i < 4; i++) {
    searches += Number(out?.usage?.server_tool_use?.web_search_requests ?? 0);
    const hit = (out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "research");
    if (hit) { got = hit.input; break; }
    messages = [...messages, { role: "assistant", content: out?.content ?? [] }];
    if (out?.stop_reason !== "pause_turn") messages.push({ role: "user", content: `Now give what you found with exactly one call to the "research" tool.` });
    out = await ask(web ? tools : [PILOT_RESEARCH_TOOL]);
  }
  const url = (v: unknown) => (/^https?:\/\//.test(String(v ?? "")) ? String(v).slice(0, 500) : null);
  const g = got ?? {};
  const research = {
    at: new Date().toISOString(), web, searches, own: { n: own.n },
    news: (Array.isArray(g.news) ? g.news : []).map((x: any) => ({ title: rs(x?.title, 160), why: rs(x?.why, 260), url: url(x?.url), date: rs(x?.date, 10) || null })).filter((x: any) => x.title && (x.url || !web)).slice(0, 8),
    working: (Array.isArray(g.working) ? g.working : []).map((x: any) => ({ what: rs(x?.what, 200), who: rs(x?.who, 100) || null, url: url(x?.url) })).filter((x: any) => x.what).slice(0, 6),
    lessons: (Array.isArray(g.lessons) ? g.lessons : []).map((x: any) => rs(x, 200)).filter(Boolean).slice(0, 5),
    angles: (Array.isArray(g.angles) ? g.angles : []).map((x: any) => ({ topic: rs(x?.topic, 120), angle: rs(x?.angle, 300), url: url(x?.url) })).filter((x: any) => x.topic).slice(0, 10),
  };
  await svc.from("mk_social_series").update({ research }).eq("id", cfg.id);
  return research;
}

/** Plan one company's next posts (the free moments of the week, or the week after). */
async function pilotPlan(svc: any, cfg: any, meter: Spend[], user: string): Promise<{ planned: number; posts: number; error?: string }> {
  const tenant = cfg.tenant_id;
  const nets = PILOT_NETS.filter((n) => cfg.networks?.[n]?.on);
  if (!nets.length) return { planned: 0, posts: 0, error: "No network is switched on." };
  const per = Math.min(14, Math.max(1, Number(cfg.per_week ?? 3)));
  // the moments this series already has (SQL 209: a company can have several series)
  const { data: mine } = await svc.from("marketing_posts").select("scheduled_at, title, ai_brief, pilot_state, status")
    .eq("tenant_id", tenant).eq("pilot_series", cfg.id).gte("scheduled_at", new Date().toISOString()).neq("status", "cancelled").limit(200);
  const live = ((mine ?? []) as any[]).filter((p) => p.pilot_state !== "rejected");
  const taken = new Set(live.map((p) => String(p.scheduled_at).slice(0, 10)));
  const inWeek = new Set([...taken].filter((d) => d <= new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10))).size;
  const want = Math.max(0, per - inWeek) || (taken.size < per * 2 ? per : 0);
  // the best time (SQL 210): Maya picks the days and each network's hour, and keeps what she chose on the series
  // the best time (SQL 210/211): the model shows its best guess on the series and plans with a Thompson draw (explores a little)
  const bm = cfg.timing === "best" ? await pilotModel(svc, cfg, nets, per) : null;
  const pick = bm ? bm.draw() : null;
  if (bm) await svc.from("mk_social_series").update({ best: bm.best }).eq("id", cfg.id);
  const slots0 = bm && pick ? pilotDaysTz(pick.days, taken, want, bm.best.tz) : pilotSlots(cfg, taken, want);
  // Auto improve (SQL 216): only the next two days, so the research is fresh for every post (the next run plans the rest)
  const improve = !!cfg.auto_improve, soon = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  const slots = improve ? slots0.filter((d) => d.slice(0, 10) <= soon) : slots0;
  if (!slots.length) return { planned: 0, posts: 0 };
  const [{ data: about }, { data: tn }, { data: past }, { data: voice }] = await Promise.all([
    svc.from("company_about").select("website, about, customers, mission, goal").eq("tenant_id", tenant).maybeSingle(),
    svc.from("tenants").select("name").eq("id", tenant).maybeSingle(),
    svc.from("marketing_posts").select("title, ai_brief").eq("tenant_id", tenant).eq("series", "maya-pilot").order("created_at", { ascending: false }).limit(16),
    svc.from("marketing_posts").select("body, variants").eq("tenant_id", tenant).eq("status", "published").neq("series", "maya-pilot").order("published_at", { ascending: false }).limit(4),
  ]);
  const company = rs((tn as any)?.name, 120);
  const lang = rs(cfg.lang, 10) || "es";
  const system = `You are Maya, the social media manager of a B2B company. You plan and write its organic posts for each network, in the network's own style, in the language "${lang}". You only state facts that come from the company's information; never invent figures, clients, quotes or people's names. Each idea is different from the recent ones. Graphics: short words that read at a glance — the "stat" template only with a real figure from the information given; otherwise headline, tips or quote (a quote attributed to the company, not to an invented person).\n\nStyle per network:\n${nets.map((n) => `- ${PILOT_STYLE[n]}`).join("\n")}`;
  const info = {
    company, website: rs((about as any)?.website, 200) || rs(cfg.link_url, 300),
    what_we_do: rs((about as any)?.about, 1500), who_we_sell_to: rs((about as any)?.customers, 900), mission: rs((about as any)?.mission, 400), goal: rs((about as any)?.goal, 400),
    series: rs(cfg.name, 120), topics: rs(cfg.topics, 1500), tone: rs(cfg.tone, 300),
    // 2026-12-15: several tones, numbered in order of priority — the first sets the voice, the others only colour it
    tone_rule: /\b2[.)]\s/.test(String(cfg.tone ?? "")) ? "The tones are in order of priority: write mainly in tone 1; use the next ones only to colour it, less and less, and never against tone 1." : undefined, link: rs(cfg.link_url, 300) || null, call_to_action: rs(cfg.cta, 200) || null,
    recent_ideas: ((past ?? []) as any[]).map((p) => rs(p.ai_brief || p.title, 120)).filter(Boolean),
    how_we_write: ((voice ?? []) as any[]).map((p) => rs(p.variants?.linkedin?.text ?? p.body, 700)).filter(Boolean),
  };
  let sys = system;
  const aiMode = imgModeOf(cfg.look);
  if (aiMode !== "off") sys += ` AI pictures are on${aiMode === "brand" ? " (the brand panel with your graphic's kicker and line goes over the lower part of the picture)" : " (the picture goes alone, without your graphic)"}: for every idea write "image" — a vivid, specific brief of what the picture shows for this post's message${["photo", "illustration", "3d"].includes(String(cfg.look?.style)) ? `, as a ${cfg.look.style}` : ", and the kind that suits it best"}. Vary the pictures across the ideas.`;
  if (improve) {
    const r = await pilotResearch(svc, cfg, info, slots.length, meter);
    (info as any).research = { news: r.news, what_works_for_others: r.working, lessons_from_our_posts: r.lessons, proposed_posts: r.angles };
    sys += ` Auto improve is on: "research" is what you found just now. Write idea i from proposed_posts[i] when there is one; the topics stay the general direction. Use the lessons and what works for others for the format and the hook. A news fact may be stated only as the research gives it, naming its source briefly in the text, and put its address in "source".`;
  }
  const out = await claude(meter, {
    model: MK_MODEL, max_tokens: 9000, system: [{ type: "text", text: sys }],
    tools: [PILOT_TOOL], tool_choice: { type: "tool", name: "posts" },
    messages: [{ role: "user", content: `The company:\n${JSON.stringify(info)}\n\nWrite ${slots.length} idea${slots.length === 1 ? "" : "s"} (one per moment: ${slots.map((s) => s.slice(0, 10)).join(", ")}), each with texts for: ${nets.join(", ")}. Today is ${new Date().toISOString().slice(0, 10)}.` }],
  });
  const ideas = ((out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === "posts")?.input?.ideas ?? []) as any[];
  const look = { ...(cfg.look ?? {}), brand: rs(cfg.look?.brand, 40) || company, site: rs(cfg.look?.site, 80) || info.website };
  let posts = 0, planned = 0;
  for (let i = 0; i < Math.min(ideas.length, slots.length); i++) {
    const idea = ideas[i];
    // 2026-12-16: the picture — the brand design, or an AI picture (several engines, Maya picks) with or without the brand on it
    const g0 = idea?.graphic ?? { template: "headline", title: idea?.angle };
    const im = idea?.image?.brief ? idea.image : idea?.photo_prompt ? { brief: String(idea.photo_prompt), kind: "photo" } : null;
    const pic = await pilotPicture(svc, meter, tenant, slots[i].slice(0, 7), g0, look, im);
    const url = pic.url, kind = pic.by;
    planned++;
    for (const n of nets) {
      const text = String(idea?.texts?.[n] ?? "").trim();
      if (!text) continue;
      const set = cfg.networks?.[n] ?? {};
      const auto = set.mode === "auto" && PILOT_AUTO.includes(n) && (n === "linkedin" ? !!set.account : !!set.asset);
      const acct: Record<string, string> = {};
      if (n === "linkedin" && set.account) { acct.linkedin = String(set.account); if (set.as) acct.linkedin_as = String(set.as); }
      if ((n === "facebook" || n === "instagram") && set.asset) acct[n] = String(set.asset);
      const { error } = await svc.from("marketing_posts").insert({
        tenant_id: tenant, title: rs(idea?.graphic?.title || idea?.angle, 160), body: text, variants: { [n]: { text } }, networks: [n],
        media: url ? [{ url, kind: "image", by: kind, graphic: g0, ...(pic.ai ? { ai: pic.ai } : {}), ...(im ? { brief: im } : {}) }] : [], link_url: idea?.use_link && n !== "instagram" && cfg.link_url ? String(cfg.link_url) : null,
        status: auto ? "scheduled" : "draft", pilot_state: auto ? "approved" : "review", scheduled_at: bm && pick ? localToUtc(slots[i], pick.hours[n] ?? 10, bm.best.tz) : slots[i], series: "maya-pilot", pilot_series: cfg.id, source: "maya",
        ai_brief: rs(idea?.angle, 300) + (/^https?:\/\//.test(String(idea?.source ?? "")) ? `\nSource: ${String(idea.source).slice(0, 400)}` : "") + (idea?.video_script ? `\n\nVideo: ${rs(idea.video_script, 1200)}` : ""), created_by: user,
        auto_accounts: Object.keys(acct).length ? acct : null,
      });
      if (!error) posts++;
    }
  }
  await svc.from("mk_social_series").update({ last_plan_at: new Date().toISOString(), last_error: null }).eq("id", cfg.id);
  return { planned, posts };
}
async function pilotDue() {
  const svc = createClient(URL, SVC_KEY);
  const since = new Date(Date.now() - 20 * 3600e3).toISOString();
  const { data: due } = await svc.from("mk_social_series").select("*").eq("is_on", true).not("launched_at", "is", null)
    .or(`last_plan_at.is.null,last_plan_at.lt.${since}`).limit(3);
  const done: any[] = [];
  for (const cfg of (due ?? []) as any[]) {
    const user = cfg.launched_by;
    const { data: allow } = await svc.rpc("ai_allowance_for", { p_tenant: cfg.tenant_id });
    if (!(allow as any)?.allowed) { await svc.from("mk_social_series").update({ last_plan_at: new Date().toISOString(), last_error: "The AI is off or this month's allowance is used up." }).eq("id", cfg.id); continue; }
    const m: Spend[] = [];
    try { done.push({ series: cfg.id, ...(await pilotPlan(svc, cfg, m, user)) }); }
    catch (e) {
      const msg = String((e as Error)?.message ?? e).slice(0, 300);
      await svc.from("mk_social_series").update({ last_plan_at: new Date().toISOString(), last_error: msg }).eq("id", cfg.id);
      done.push({ series: cfg.id, error: msg });
    } finally {
      if (m.length && user) { try { await svc.from("platform_ai_usage").insert(m.map((x) => ({ tenant_id: cfg.tenant_id, user_id: user, feature: x.eur != null ? "marketing_social_image" : "marketing_social_pilot", model: x.model, input_tokens: x.input, output_tokens: x.output, ...(x.eur != null ? { cost_eur: x.eur } : {}) }))); } catch { /* never block */ } }
    }
  }
  return { done };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const meter: Spend[] = [];
  let feature = "other";
  let asUser: any = null;
  let uid = "";
  let ref: string | null = null; // what the call was for (a campaign id), kept on its usage row (SQL 205)
  try {
    // the server's own jobs (pg_cron, header x-cs-cron): no user signed in
    const cron = req.headers.get("x-cs-cron");
    if (cron) {
      const b0 = await req.clone().json().catch(() => ({}));
      const svc = createClient(URL, SVC_KEY);
      const { data: k } = await svc.from("cs_cron_key").select("key").eq("id", 1).maybeSingle();
      if (!(k as any)?.key || cron !== (k as any).key) return json({ error: "Not allowed" }, 401);
      // Maya › Social (SQL 208): plan and write the next posts of the companies whose pilot is on
      if (b0?.action === "pilot_due") { if (!KEY) return json({ error: "no_key" }, 501); return json(await pilotDue()); }
      if (b0?.action === "rec_prepare") { if (!KEY) return json({ error: "no_key" }, 501); return json(await recPrepare()); }
      // Maya › Campaigns sequences (SQL 196): write the next follow-up, judge A/B rounds and write challengers
      if (b0?.action === "seq_prepare") { if (!KEY) return json({ error: "no_key" }, 501); return json(await seqPrepare()); }
      // a scheduled Find people search (edge function "lusha", SQL 188): Maya finds companies that fit on the web, for that company
      if (b0?.action === "prospect_web") {
        if (!KEY) return json({ error: "The AI isn't set up on the platform yet." });
        const tenant = String(b0.tenant ?? ""), user = String(b0.user ?? "");
        if (!tenant || !user) return json({ error: "Missing company" }, 400);
        const { data: allow } = await svc.rpc("ai_allowance_for", { p_tenant: tenant });
        if (!(allow as any)?.allowed) return json({ error: (allow as any)?.reason === "limit" ? "this month's AI allowance is used up." : "the AI is switched off for your company.", code: "ai_off" });
        const m: Spend[] = [];
        try { return json(await mkProspectWeb(b0, m)); }
        finally {
          if (m.length) { try { await svc.from("platform_ai_usage").insert(m.map((x) => ({ tenant_id: tenant, user_id: user, feature: "marketing_prospect_web", model: x.model, input_tokens: x.input, output_tokens: x.output }))); } catch { /* never block */ } }
        }
      }
      // Find people, engine v2 (edge function "lusha"): the search's roles as people write them (cheap model)
      if (b0?.action === "prospect_expand") {
        if (!KEY) return json({ error: "The AI isn't set up on the platform yet." });
        const tenant = String(b0.tenant ?? ""), user = String(b0.user ?? "");
        if (!tenant || !user) return json({ error: "Missing company" }, 400);
        const { data: allow } = await svc.rpc("ai_allowance_for", { p_tenant: tenant });
        if (!(allow as any)?.allowed) return json({ error: "ai_off", code: "ai_off" });
        const m: Spend[] = [];
        try { return json(await mkProspectExpand(b0, m)); }
        catch (e) { return json({ error: String((e as Error)?.message ?? e) }); }
        finally {
          if (m.length) { try { await svc.from("platform_ai_usage").insert(m.map((x) => ({ tenant_id: tenant, user_id: user, feature: "marketing_prospect_expand", model: x.model, input_tokens: x.input, output_tokens: x.output }))); } catch { /* never block */ } }
        }
      }
      // Maya › LinkedIn (edge function "maya-linkedin", SQL 213): one turn of a LinkedIn conversation
      if (b0?.action === "li_turn") {
        if (!KEY) return json({ error: "The AI isn't set up on the platform yet." });
        const tenant = String(b0.tenant ?? ""), user = String(b0.user ?? "");
        if (!tenant || !user) return json({ error: "Missing company" }, 400);
        const { data: allow } = await svc.rpc("ai_allowance_for", { p_tenant: tenant });
        if (!(allow as any)?.allowed) return json({ error: "ai_off", code: "ai_off" });
        const m: Spend[] = [];
        try { return json(await liTurn(b0, m)); }
        catch (e) { return json({ error: String((e as Error)?.message ?? e) }); }
        finally {
          if (m.length) { try { await svc.from("platform_ai_usage").insert(m.map((x) => ({ tenant_id: tenant, user_id: user, feature: "marketing_linkedin", model: x.model, input_tokens: x.input, output_tokens: x.output }))); } catch { /* never block */ } }
        }
      }
      // Maya › Messages (maya-linkedin, SQL 217): people's profiles on the networks, and people for a free description
      if (b0?.action === "dm_find") {
        if (!KEY) return json({ error: "The AI isn't set up on the platform yet." });
        const tenant = String(b0.tenant ?? ""), user = String(b0.user ?? "");
        if (!tenant || !user) return json({ error: "Missing company" }, 400);
        const { data: allow } = await svc.rpc("ai_allowance_for", { p_tenant: tenant });
        if (!(allow as any)?.allowed) return json({ error: "ai_off", code: "ai_off" });
        const m: Spend[] = [];
        try { return json(await dmFind(b0, m)); }
        catch (e) { return json({ error: String((e as Error)?.message ?? e) }); }
        finally {
          if (m.length) { try { await svc.from("platform_ai_usage").insert(m.map((x) => ({ tenant_id: tenant, user_id: user, feature: "marketing_linkedin", model: x.model, input_tokens: x.input, output_tokens: x.output }))); } catch { /* never block */ } }
        }
      }
      // Maya campaigns (marketing-hub mail_due, SQL 214): the next answer in an e-mail conversation
      if (b0?.action === "mail_turn") {
        if (!KEY) return json({ error: "The AI isn't set up on the platform yet." });
        const tenant = String(b0.tenant ?? ""), user = String(b0.user ?? "");
        if (!tenant || !user) return json({ error: "Missing company" }, 400);
        const { data: allow } = await svc.rpc("ai_allowance_for", { p_tenant: tenant });
        if (!(allow as any)?.allowed) return json({ error: "ai_off", code: "ai_off" });
        const m: Spend[] = [];
        try { return json(await mailTurnJob(b0, m)); }
        catch (e) { return json({ error: String((e as Error)?.message ?? e) }); }
        finally {
          if (m.length) { try { await svc.from("platform_ai_usage").insert(m.map((x) => ({ tenant_id: tenant, user_id: user, feature: "marketing_mail_reply", model: x.model, input_tokens: x.input, output_tokens: x.output, ...(typeof b0.ref === "string" && /^[0-9a-f-]{36}$/i.test(b0.ref) ? { ref_id: b0.ref } : {}) }))); } catch { /* never block */ } }
        }
      }
      return json({ error: "Unknown job." }, 400);
    }
    asUser = createClient(URL, ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: u } = await asUser.auth.getUser();
    if (!u?.user) return json({ error: "Sign in first." }, 401);
    uid = u.user.id;
    const b = await req.json().catch(() => ({}));
    if (typeof b?.ref === "string" && /^[0-9a-f-]{36}$/i.test(b.ref)) ref = b.ref;
    const action = String(b?.action ?? "status");
    const { data: plat } = await asUser.from("ai_platform").select("default_model").maybeSingle(); // superadmin only (RLS): null for others
    const model = Deno.env.get("AI_MODEL") || plat?.default_model || "claude-sonnet-5-5";

    if (action === "status") {
      const { data: allow } = await asUser.rpc("ai_allowance");
      return json({ allowance: allow ?? null, has_key: !!KEY, model });
    }

    // Maya › Social (SQL 210): work out the best time for a series now (no AI) and keep it on the series
    // 2026-12-16: which picture engines have their key (shown in Look; no AI used)
    if (action === "img_engines") return json({ engines: Object.fromEntries(IMG_ENGINES.map((e) => [e, imgHas(e)])) });
    if (action === "pilot_best") {
      const { data: cfg } = await asUser.from("mk_social_series").select("*").eq("id", String(b?.series ?? "")).maybeSingle();
      if (!cfg) return json({ error: "That series isn't there any more." }, 400);
      const nets = PILOT_NETS.filter((n) => (cfg as any).networks?.[n]?.on);
      const { best } = await pilotModel(createClient(URL, SVC_KEY), cfg, nets.length ? nets : ["linkedin"], Math.min(14, Math.max(1, Number((cfg as any).per_week ?? 3))));
      await asUser.from("mk_social_series").update({ best }).eq("id", (cfg as any).id);
      return json({ best });
    }

    if (action === "test") {
      const { data: sup } = await asUser.rpc("is_superadmin");
      if (!sup) return json({ error: "Superadmin only." }, 403);
      if (!KEY) return json({ ok: false, error: "The ANTHROPIC_API_KEY secret isn't set in Supabase yet." });
      feature = "connection_test";
      const m = String(b?.model ?? "") || "claude-haiku-5-5";
      const t0 = Date.now();
      try {
        const out = await claude(meter, { model: m, max_tokens: 16, messages: [{ role: "user", content: "Reply with the single word: OK" }] });
        const txt = (out?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("").trim();
        return json({ ok: true, model: out?.model ?? m, ms: Date.now() - t0, reply: txt.slice(0, 40) });
      } catch (e) {
        return json({ ok: false, model: m, ms: Date.now() - t0, error: String((e as Error)?.message ?? e) });
      }
    }

    // ---- the features: only for companies with AI on, within their limit ----
    if (!KEY) return json({ error: "AI isn't set up yet (the ANTHROPIC_API_KEY secret).", code: "no_key" }, 501);
    const { data: allow } = await asUser.rpc("ai_allowance");
    if (!allow?.allowed) {
      const lim = allow?.reason === "limit";
      return json({ error: lim ? "Your company has used this month's AI allowance. It starts again next month." : "AI isn't switched on for your company.", code: lim ? "ai_limit" : "ai_off", allowance: allow ?? null }, 402);
    }
    if (action === "invoice_review") {
      feature = "invoice_review";
      return json(await invoiceReview(b, meter));
    }
    if (action === "agent_command") {
      feature = "agent_command";
      return json(await agentCommand(b, meter));
    }
    if (action === "mk_brain") {
      feature = "marketing_brain";
      return json(await mkBrain(b, meter));
    }
    if (action === "mk_prospect_suggest") {
      feature = "marketing_prospect_suggest";
      return json(await mkProspectSuggest(b, meter));
    }
    if (action === "mk_campaign_translate") {
      feature = "marketing_campaign_write";
      return json(await mkCampaignTranslate(b, meter));
    }
    if (action === "mk_campaign_write") {
      feature = "marketing_campaign_write";
      if (!b?.about) { try { const { data: ab } = await asUser.from("company_about").select("website, about, customers, mission, goal").maybeSingle(); if (ab) b.about = ab; } catch { /* writes without it */ } }
      return json(await mkCampaignWrite(b, meter));
    }
    if (action === "mk_prospect_web") {
      feature = "marketing_prospect_web";
      // About your company goes with the search, read here so every caller gets it (RLS: the user's own company)
      if (!b?.about) { try { const { data: ab } = await asUser.from("company_about").select("website, about, customers").maybeSingle(); if (ab) b.about = ab; } catch { /* searches without it */ } }
      return json(await mkProspectWeb(b, meter));
    }
    if (action === "pilot_plan") {
      feature = "marketing_social_pilot";
      const { data: cfg } = await asUser.from("mk_social_series").select("*").eq("id", String(b?.series ?? "")).maybeSingle();
      if (!cfg) return json({ error: "That series isn't there any more." }, 400);
      return json(await pilotPlan(createClient(URL, SVC_KEY), cfg, meter, uid));
    }
    if (action === "dm_goals") {
      feature = "marketing_linkedin";
      const [{ data: ab }, { data: tn }] = await Promise.all([
        asUser.from("company_about").select("website, about, customers, goal").maybeSingle(),
        asUser.rpc("current_tenant").then(async (r: any) => r?.data ? await asUser.from("tenants").select("name").eq("id", r.data).maybeSingle() : { data: null }),
      ]);
      return json(await dmGoals({ about: ab ?? {}, company: (tn as any)?.name ?? "", networks: b?.networks }, meter));
    }
    if (action === "pilot_research") {
      feature = "marketing_social_pilot";
      const { data: cfg } = await asUser.from("mk_social_series").select("*").eq("id", String(b?.series ?? "")).maybeSingle();
      if (!cfg) return json({ error: "That series isn't there any more." }, 400);
      const svc = createClient(URL, SVC_KEY);
      const [{ data: about }, { data: tn }, { data: past }] = await Promise.all([
        svc.from("company_about").select("website, about, customers, mission, goal").eq("tenant_id", cfg.tenant_id).maybeSingle(),
        svc.from("tenants").select("name").eq("id", cfg.tenant_id).maybeSingle(),
        svc.from("marketing_posts").select("title, ai_brief").eq("tenant_id", cfg.tenant_id).eq("pilot_series", cfg.id).order("created_at", { ascending: false }).limit(16),
      ]);
      const info = {
        company: rs((tn as any)?.name, 120), website: rs((about as any)?.website, 200) || rs(cfg.link_url, 300), what_we_do: rs((about as any)?.about, 1500),
        who_we_sell_to: rs((about as any)?.customers, 900), mission: rs((about as any)?.mission, 400), goal: rs((about as any)?.goal, 400), series: rs(cfg.name, 120), topics: rs(cfg.topics, 1500),
        recent_ideas: ((past ?? []) as any[]).map((p) => rs(p.ai_brief || p.title, 120)).filter(Boolean),
      };
      return json({ research: await pilotResearch(svc, cfg, info, Math.min(3, Math.max(1, Number(cfg.per_week ?? 3))), meter) });
    }
    // 2026-12-16: a new picture for a post (same brief, or another engine) or the same one changed with words; every
    // network's copy of that post (same picture) gets it, unless already published
    if (action === "pilot_image") {
      feature = "marketing_social_image";
      const { data: post } = await asUser.from("marketing_posts").select("id, tenant_id, title, media, pilot_series, status").eq("id", String(b?.post ?? "")).maybeSingle();
      if (!post) return json({ error: "That post isn't there any more." }, 400);
      const svc = createClient(URL, SVC_KEY);
      const { data: cfg } = await svc.from("mk_social_series").select("*").eq("id", (post as any).pilot_series).maybeSingle();
      const { data: tn } = await svc.from("tenants").select("name").eq("id", (post as any).tenant_id).maybeSingle();
      const m0 = ((post as any).media ?? [])[0] ?? {};
      const look = { ...((cfg as any)?.look ?? {}), brand: rs((cfg as any)?.look?.brand, 40) || rs((tn as any)?.name, 40), site: rs((cfg as any)?.look?.site, 80) || rs((cfg as any)?.link_url, 80) };
      const say = rs(b?.say, 600);
      const im = m0.brief ?? (m0.ai?.brief ? { brief: m0.ai.brief, kind: m0.ai.kind } : { brief: `A picture for a post about: ${rs((post as any).title, 200)}`, kind: "photo" });
      let refs: ImgRef[] | undefined;
      if (say && m0.ai?.raw) { try { const f = await imgFetch(m0.ai.raw); refs = [{ mime: f.mime, data: b64of(f.bytes) }]; } catch { /* a new one then */ } }
      const mode = imgModeOf(look) === "full" ? "full" : "brand";
      const pic = await pilotPicture(svc, meter, (post as any).tenant_id, "edit", m0.graphic ?? { template: "headline", title: (post as any).title }, look,
        refs ? im : { ...im, brief: say ? `${im.brief}\nChange: ${say}` : im.brief }, { refs, edit: refs ? say : undefined, engine: rs(b?.engine, 20) || undefined, mode });
      if (!pic.url || pic.by === "graphic") return json({ error: "No picture engine answered — check the keys in Supabase (Look › Engines)." }, 502);
      const media = [{ ...m0, url: pic.url, kind: "image", by: pic.by, ai: pic.ai, brief: im }];
      let q = svc.from("marketing_posts").update({ media }).eq("tenant_id", (post as any).tenant_id).neq("status", "published");
      q = m0.url ? q.contains("media", [{ url: m0.url }]) : q.eq("id", (post as any).id);
      await q;
      return json({ url: pic.url, engine: pic.ai?.engine ?? null });
    }
    if (action === "mk_agent") {
      feature = "marketing_agent";
      return json(await mkAgent(b, meter));
    }
    if (action === "blueprint_improve") {
      feature = "invoice_blueprint";
      return json(await blueprintImprove(b, meter));
    }
    return json({ error: `Unknown action "${action}".` }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 502);
  } finally {
    if (asUser && uid && meter.length) {
      try {
        await asUser.from("platform_ai_usage").insert(meter.map((m) => ({ user_id: uid, feature: m.eur != null ? "marketing_social_image" : feature, model: m.model, input_tokens: m.input, output_tokens: m.output, ...(m.eur != null ? { cost_eur: m.eur } : {}), ...(ref ? { ref_id: ref } : {}) })));
      } catch { /* never let metering break the answer */ }
    }
  }
});
