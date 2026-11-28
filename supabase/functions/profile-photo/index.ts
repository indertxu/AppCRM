// =====================================================================
// Supabase Edge Function: profile-photo (Enterprise, 2026-11-20 · Outlook 2026-11-26)
// Profile photos from the accounts people connected to Next. Stored in the public bucket "avatars"
// (<user id>/<random>.jpg — SQL 158) with the link on profiles.avatar_url; their older photos go.
//
// POST { action: "linkedin" }   your LinkedIn photo (Sign In with LinkedIn / OpenID: /v2/userinfo → picture)
//   → { url }  or  { needConnect: true, error }  when there's no working LinkedIn sign-in yet.
// POST { action: "outlook" }    your Microsoft 365 / Outlook photo (Graph /me/photo — User.Read is enough)
//   → { url }  or  { needConnect: true, error }  when Outlook isn't connected / has no photo.
// POST { action: "auto" }       fills the photos nobody set yet, for you and your company's people:
//   for everyone of your tenant WITHOUT a photo → LinkedIn first (if connected), else Outlook (if connected).
//   Never replaces a photo someone already has. → { filled: [{ id, from }], checked }
// Tokens: LinkedIn from connected_accounts + connected_account_tokens; Outlook from outlook_tokens
// (outlook-sync's sign-in) or a Microsoft connected account — refreshed here when they've expired.
// =====================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const GRAPH = "https://graph.microsoft.com/v1.0";
const MS_TOKEN = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const MS_ID = Deno.env.get("MS_CLIENT_ID") ?? "", MS_SECRET = Deno.env.get("MS_CLIENT_SECRET") ?? "";

type Pic = { bytes: Uint8Array; type: string };

/* ---------------- LinkedIn ---------------- */
async function linkedInPicture(uid: string): Promise<{ pic: Pic | null; connected: boolean; sawToken: boolean }> {
  const { data: accs } = await admin.from("connected_accounts").select("id, updated_at").eq("user_id", uid).eq("provider", "linkedin").order("updated_at", { ascending: false });
  if (!accs?.length) return { pic: null, connected: false, sawToken: false };
  let sawToken = false;
  for (const a of accs as any[]) {
    const { data: t } = await admin.from("connected_account_tokens").select("access_token").eq("account_id", a.id).maybeSingle();
    const tok = (t as any)?.access_token;
    if (!tok) continue;
    sawToken = true;
    const r = await fetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${tok}` } });
    if (!r.ok) continue;
    const j = await r.json().catch(() => ({}));
    if (!j?.picture) continue;
    const img = await fetch(String(j.picture));
    if (!img.ok) continue;
    return { pic: { bytes: new Uint8Array(await img.arrayBuffer()), type: img.headers.get("content-type") || "image/jpeg" }, connected: true, sawToken };
  }
  return { pic: null, connected: true, sawToken };
}

/* ---------------- Outlook / Microsoft 365 ---------------- */
async function msRefresh(refresh: string, scopes: string | null): Promise<any | null> {
  if (!refresh || !MS_ID || !MS_SECRET) return null;
  const sc = String(scopes ?? "").split(/\s+/).filter(Boolean).map((x) => x.replace(/^https:\/\/graph\.microsoft\.com\//i, "")).filter((x) => !/^(openid|profile|email)$/i.test(x));
  const scope = [...new Set([...(sc.length ? sc : ["Calendars.ReadWrite", "User.Read"]), "offline_access"])].join(" ");
  const r = await fetch(MS_TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: MS_ID, client_secret: MS_SECRET, grant_type: "refresh_token", refresh_token: refresh, scope }) });
  const j: any = await r.json().catch(() => ({}));
  return r.ok && j.access_token ? j : null;
}
/** Every working Microsoft token the person has (outlook-sync's first, then a Microsoft connected account). */
async function outlookTokens(uid: string): Promise<{ tokens: string[]; connected: boolean }> {
  const out: string[] = [];
  let connected = false;
  const { data: o } = await admin.from("outlook_tokens").select("*").eq("user_id", uid).maybeSingle();
  if (o) {
    connected = true;
    const row = o as any;
    if (row.access_token && Date.now() < new Date(row.expires_at).getTime() - 60_000) out.push(row.access_token);
    else {
      const j = await msRefresh(row.refresh_token, row.scopes);
      if (j) {
        await admin.from("outlook_tokens").update({ access_token: j.access_token, refresh_token: j.refresh_token ?? row.refresh_token, expires_at: new Date(Date.now() + (j.expires_in ?? 3600) * 1000).toISOString() }).eq("user_id", uid);
        out.push(j.access_token);
      }
    }
  }
  const { data: accs } = await admin.from("connected_accounts").select("id, services").eq("user_id", uid).eq("provider", "microsoft");
  for (const a of (accs ?? []) as any[]) {
    connected = true;
    const { data: t } = await admin.from("connected_account_tokens").select("*").eq("account_id", a.id).maybeSingle();
    const row = t as any;
    if (!row) continue;
    if (row.access_token && row.expires_at && new Date(row.expires_at).getTime() - Date.now() > 120_000) { out.push(row.access_token); continue; }
    // a short-lived User.Read token just for the photo (not stored: the account keeps its own wider token)
    const j = await msRefresh(row.refresh_token, "User.Read");
    if (j) out.push(j.access_token);
  }
  return { tokens: out, connected };
}
async function outlookPicture(uid: string): Promise<{ pic: Pic | null; connected: boolean }> {
  const { tokens, connected } = await outlookTokens(uid);
  for (const tok of tokens) {
    // a sharp square first (432 px), else whatever size the account has
    for (const p of ["/me/photos/432x432/$value", "/me/photo/$value"]) {
      const r = await fetch(GRAPH + p, { headers: { Authorization: `Bearer ${tok}` } });
      if (!r.ok) { await r.body?.cancel().catch(() => {}); continue; }
      const type = r.headers.get("content-type") || "image/jpeg";
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes.length > 200 && /^image\//.test(type)) return { pic: { bytes, type }, connected };
    }
  }
  return { pic: null, connected };
}

/* ---------------- storing it ---------------- */
async function store(uid: string, pic: Pic, onlyIfEmpty: boolean): Promise<{ url?: string; error?: string }> {
  const type = /^image\//.test(pic.type) ? pic.type : "image/jpeg";
  const ext = /png/.test(type) ? "png" : /webp/.test(type) ? "webp" : "jpg";
  const path = `${uid}/${crypto.randomUUID()}.${ext}`;
  const up = await admin.storage.from("avatars").upload(path, pic.bytes, { contentType: type, upsert: false, cacheControl: "31536000" });
  if (up.error) return { error: up.error.message };
  const url = admin.storage.from("avatars").getPublicUrl(path).data.publicUrl;
  let q = admin.from("profiles").update({ avatar_url: url }).eq("id", uid);
  if (onlyIfEmpty) q = q.is("avatar_url", null);
  const { data: done, error: pe } = await q.select("id");
  if (pe || !done?.length) { await admin.storage.from("avatars").remove([path]); return { error: pe?.message ?? "already has a photo" }; }
  const { data: list } = await admin.storage.from("avatars").list(uid);
  const old = ((list ?? []) as any[]).map((x) => `${uid}/${x.name}`).filter((p) => p !== path);
  if (old.length) await admin.storage.from("avatars").remove(old);
  return { url };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const jwt = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { data: u, error: ue } = await admin.auth.getUser(jwt);
    if (ue || !u?.user) return json({ error: "Not authenticated" }, 401);
    const uid = u.user.id;
    const { action } = await req.json().catch(() => ({ action: null }));

    if (action === "linkedin") {
      const li = await linkedInPicture(uid);
      if (!li.pic) {
        return json({ needConnect: true, error: li.sawToken
          ? "LinkedIn didn't give a photo — sign in with LinkedIn again (or check your photo is visible on LinkedIn)."
          : "Sign in with LinkedIn once so Next can read your photo." });
      }
      const r = await store(uid, li.pic, false);
      return r.url ? json({ url: r.url }) : json({ error: r.error }, 500);
    }

    if (action === "outlook") {
      const ol = await outlookPicture(uid);
      if (!ol.pic) {
        return json({ needConnect: !ol.connected, error: ol.connected
          ? "Your Outlook account has no profile photo (or Microsoft didn't give it) — add one in Microsoft 365 and try again."
          : "Connect your Outlook in Settings › Integrations first." });
      }
      const r = await store(uid, ol.pic, false);
      return r.url ? json({ url: r.url }) : json({ error: r.error }, 500);
    }

    if (action === "auto") {
      // you and the people of your company who have no photo yet
      const { data: me } = await admin.from("profiles").select("tenant_id").eq("id", uid).maybeSingle();
      const tenant = (me as any)?.tenant_id ?? null;
      let q = admin.from("profiles").select("id").is("avatar_url", null).limit(40);
      q = tenant ? q.eq("tenant_id", tenant) : q.eq("id", uid);
      const { data: rows } = await q;
      const ids = ((rows ?? []) as any[]).map((r) => r.id as string);
      if (!ids.length) return json({ filled: [], checked: 0 });
      // only people with something connected
      const [{ data: ot }, { data: ca }] = await Promise.all([
        admin.from("outlook_tokens").select("user_id").in("user_id", ids),
        admin.from("connected_accounts").select("user_id, provider").in("user_id", ids).in("provider", ["linkedin", "microsoft"]),
      ]);
      const hasLi = new Set(((ca ?? []) as any[]).filter((r) => r.provider === "linkedin").map((r) => r.user_id));
      const hasMs = new Set([...((ot ?? []) as any[]).map((r) => r.user_id), ...((ca ?? []) as any[]).filter((r) => r.provider === "microsoft").map((r) => r.user_id)]);
      const todo = ids.filter((id) => hasLi.has(id) || hasMs.has(id)).slice(0, 15);
      const filled: { id: string; from: string }[] = [];
      for (const id of todo) {
        try {
          let pic: Pic | null = null, from = "";
          if (hasLi.has(id)) { pic = (await linkedInPicture(id)).pic; from = "linkedin"; }
          if (!pic && hasMs.has(id)) { pic = (await outlookPicture(id)).pic; from = "outlook"; }
          if (!pic) continue;
          const r = await store(id, pic, true);
          if (r.url) filled.push({ id, from });
        } catch { /* one person's account failing doesn't stop the others */ }
      }
      return json({ filled, checked: todo.length });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: (e as Error)?.message ?? "Something went wrong" }, 500);
  }
});
