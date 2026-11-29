import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/* =====================================================================
   ai-gateway — BASE · the one door to Claude for the app's AI features (sql 169).
   Source: supabase/functions/ai-gateway/index.ts (made by the Base chat).

   Every call: who is asking → may their company use AI now (ai_allowance(): switched on by the
   superadmin, under its monthly € limit) → Claude → the tokens written to platform_ai_usage
   (priced in € by the database), even when the answer failed.

   POST { action: "status" }                 → { allowance, has_key, model }      anyone signed in
   POST { action: "test" }                   → { ok, model, ms, error? }          superadmin: a tiny call to check the key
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
    void model;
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
