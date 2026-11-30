import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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

interface Spend { model: string; input: number; output: number }
const spend = (meter: Spend[], out: any, model: string) => {
  const u = out?.usage;
  if (!u) return;
  meter.push({
    model: String(out?.model ?? model),
    input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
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
// A try costs ≈ 5k tokens in + 1.5k out ≈ $0.001–0.002.
const BP_MODEL = Deno.env.get("AI_MODEL_BLUEPRINT") || "claude-haiku-5-5";
const VARS_DOC = "Variables ({{key}}, filled per invoice): invoice_number invoice_total issue_date due_date period client first_name issuer iban issuer_email issuer_phone issuer_website hours_total services work_days work_breakdown(list: service — hours · days) units_total products shipped_dates delivered_dates products_breakdown(list: product — sent · delivered) breakdown(both lists)";
const BP_PROPS = {
  name: { type: "string", description: "≤40 chars" },
  why: { type: "string", description: "1-2 sentences for the user, their language" },
  layout: { type: "string", enum: ["classic", "band", "minimal"], description: "classic: details on top, coloured rule at foot · band: accent band across the top · minimal: black on white" },
  accent: { type: "string", description: "#rrggbb" },
  font: { type: "string", enum: ["sans", "serif"] },
  lang: { type: "string", enum: ["es", "en"] },
  title: { type: "string", description: "heading; '' = Factura/Invoice" },
  show_logo: { type: "boolean" }, show_due: { type: "boolean" }, show_contact: { type: "boolean" },
  notes: { type: "string", description: "under the totals, ≤400 chars" },
  pay_text: { type: "string", description: "how to pay; '' = standard" },
  footer: { type: "string", description: "legal, ≤3 short lines, [brackets] for data to fill" },
  email_subject: { type: "string" },
  mail_style: { type: "string", enum: ["plain", "styled"] },
  mail_summary: { type: "boolean", description: "styled: box with number/due/total" },
  mail_text: { type: "string", description: "plain text, blank line between paragraphs, ≤700 chars" },
  banner: { type: "string", enum: ["keep", "none", "aurora", "waves", "contour", "prism", "sunset", "linen", "gold", "img1", "img2", "img3"],
    description: "picture across the top. Library: aurora dark green glow · waves light mint-to-forest hills · contour dark green topographic lines · prism dark indigo-cyan low-poly · sunset dark coral-amber · linen pale paper · gold charcoal + gold lines. imgN = attached image N (only a photo/brand picture, never an invoice or a logo)" },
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
      faithful: { type: "object", description: "Keeps their layout, colour, font, language unless asked; better wording; follows the attachments' style", properties: BP_PROPS, required: BP_REQ },
      fresh: { type: "object", description: "Independent fresh take, still professional", properties: BP_PROPS, required: BP_REQ },
    },
    required: ["observations", "faithful", "fresh"],
  },
};
const HEX = /^#[0-9a-f]{6}$/i;
const BANNERS = ["keep", "none", "aurora", "waves", "contour", "prism", "sunset", "linen", "gold"];
const clean = (x: any, cur: any) => {
  const s = (v: unknown, max = 2000) => String(v ?? "").slice(0, max);
  return {
    name: s(x?.name, 60), why: s(x?.why, 400),
    layout: ["classic", "band", "minimal"].includes(x?.layout) ? x.layout : cur?.layout ?? "classic",
    accent: HEX.test(String(x?.accent ?? "")) ? String(x.accent).toLowerCase() : cur?.accent ?? "#0a6f4d",
    font: x?.font === "serif" ? "serif" : "sans", lang: x?.lang === "en" ? "en" : "es",
    title: s(x?.title, 40), show_logo: x?.show_logo !== false, show_due: x?.show_due !== false, show_contact: x?.show_contact !== false,
    notes: s(x?.notes, 900), pay_text: s(x?.pay_text, 400), footer: s(x?.footer, 400),
    email_subject: s(x?.email_subject, 160), mail_style: x?.mail_style === "styled" ? "styled" : "plain", mail_summary: x?.mail_summary !== false, mail_text: s(x?.mail_text, 3000),
    banner: BANNERS.includes(x?.banner) || /^img[1-3]$/.test(String(x?.banner)) ? x.banner : "keep",
    banner_h: Math.max(80, Math.min(200, Number(x?.banner_h) || 130)),
    logo: ["keep", "company"].includes(x?.logo) || /^img[1-3]$/.test(String(x?.logo)) ? x.logo : "keep",
  };
};
/** Only what matters, no empties (fewer tokens). */
const compact = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v !== null && v !== undefined).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 900) : v]));
interface InFile { name?: string; type?: string; data?: string }
async function blueprintImprove(b: any, meter: Spend[]) {
  const cur = b?.current ?? {};
  const d = cur.design ?? {};
  const setup = compact({
    layout: d.layout, accent: d.accent, font: d.font, lang: d.lang, title: d.title, show_logo: d.show_logo, show_due: d.show_due, show_contact: d.show_contact,
    notes: d.notes, pay_text: d.pay_text, footer: d.footer, email_subject: cur.email_subject, mail_style: d.mail_style, mail_text: cur.mail_text,
    banner: typeof d.banner === "string" ? d.banner.slice(0, 20) : undefined, banner_h: d.banner && d.banner !== "none" ? d.header_h : undefined, logo: typeof d.logo === "string" ? d.logo.slice(0, 10) : undefined,
  });
  const files: InFile[] = (Array.isArray(b?.files) ? b.files : []).slice(0, 3);
  const content: any[] = [];
  for (const [i, f] of files.entries()) {
    const data = String(f?.data ?? "");
    if (!data || data.length > 3_000_000) continue;
    if (/^image\/(png|jpeg|webp)$/.test(String(f.type))) { content.push({ type: "text", text: `img${i + 1}:` }); content.push({ type: "image", source: { type: "base64", media_type: f.type, data } }); }
  }
  const ent = b?.company ?? {};
  const ask = String(b?.instructions ?? "").trim().slice(0, 1500);
  content.push({ type: "text", text: [
    `Company: ${[ent.name, ent.legal_name].filter(Boolean).join(" / ").slice(0, 120) || "-"}`,
    `Current blueprint: ${JSON.stringify(setup)}`,
    content.length ? "Images: their own invoice(s)/brand. Take style, colours, tone and wording; never copy names, IBAN, tax IDs, registry data (use variables or [brackets]). A logo among them → logo imgN; a brand photo → may be the banner." : "",
    "Pictures make it feel designed: give at least the fresh one a banner that suits the brand and accent (dark banner: band or classic; light: any).",
    `Request: ${ask || "make it look and read better"}`,
    VARS_DOC,
    "Write in the blueprint's language. Real, trustworthy, concise. No invented facts. Return both with the tool.",
  ].filter(Boolean).join("\n") });
  const out = await claude(meter, {
    model: BP_MODEL, max_tokens: 2500,
    system: "You set an invoice template app's settings (only the fields of the tool: the app draws the PDF and e-mail itself).",
    tools: [BP_TOOL], tool_choice: { type: "tool", name: BP_TOOL.name },
    messages: [{ role: "user", content }],
  });
  const use = (out?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === BP_TOOL.name)?.input;
  if (!use?.faithful || !use?.fresh) throw new Error("Claude gave no blueprints — try again.");
  const u = out?.usage ?? {};
  return { observations: String(use.observations ?? "").slice(0, 400), faithful: clean(use.faithful, d), fresh: clean(use.fresh, d), model: out?.model ?? BP_MODEL,
    tokens: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0 } };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const meter: Spend[] = [];
  let feature = "other";
  let asUser: any = null;
  let uid = "";
  try {
    asUser = createClient(URL, ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: u } = await asUser.auth.getUser();
    if (!u?.user) return json({ error: "Sign in first." }, 401);
    uid = u.user.id;
    const b = await req.json().catch(() => ({}));
    const action = String(b?.action ?? "status");
    const { data: plat } = await asUser.from("ai_platform").select("default_model").maybeSingle(); // superadmin only (RLS): null for others
    const model = Deno.env.get("AI_MODEL") || plat?.default_model || "claude-sonnet-5-5";

    if (action === "status") {
      const { data: allow } = await asUser.rpc("ai_allowance");
      return json({ allowance: allow ?? null, has_key: !!KEY, model });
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
        await asUser.from("platform_ai_usage").insert(meter.map((m) => ({ user_id: uid, feature, model: m.model, input_tokens: m.input, output_tokens: m.output })));
      } catch { /* never let metering break the answer */ }
    }
  }
});
