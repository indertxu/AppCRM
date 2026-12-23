// =====================================================================
// Supabase Edge Function: bridge-files (Enterprise, 2026-12-21 · SQL 222)
// Bridge, the client portal: a short-lived link to a document the team shared.
// The portal has no app sign-in, so it can't sign storage links itself.
//
// POST { token, file, download? }
//   token    the portal session (bridge_login / bridge_set_password)
//   file     client_files.id
//   download true → the link downloads with the file's name; false → opens it
//   → { url }   or { error } (404 when the session is gone or the file isn't shared)
// bridge_file_path() (service role only) checks the session and that the file sits in a
// folder shared on that client's portal (or below one).
// =====================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BUCKET = "client-files";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let body: { token?: string; file?: string; download?: boolean };
  try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  const token = String(body.token ?? "");
  const file = String(body.file ?? "");
  if (!token || !/^[0-9a-f-]{36}$/i.test(file)) return json({ error: "bad request" }, 400);

  const { data: hit, error } = await admin.rpc("bridge_file_path", { p_token: token, p_file: file });
  if (error) return json({ error: error.message }, 500);
  const f = hit as { path: string; name: string } | null;
  if (!f?.path) return json({ error: "not shared or signed out" }, 404);

  const { data: signed, error: sErr } = await admin.storage.from(BUCKET)
    .createSignedUrl(f.path, 120, body.download ? { download: f.name } : undefined);
  if (sErr || !signed?.signedUrl) return json({ error: sErr?.message ?? "could not sign" }, 500);
  return json({ url: signed.signedUrl });
});
