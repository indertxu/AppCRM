/* =====================================================================
   BASE · AI — the client side of the edge function ai-gateway (sql 169).
   May this company use AI now (switched on by the superadmin, within its monthly € limit),
   and the calls. Attachments are made small here, before they travel: pictures to a
   ≤1200 px JPEG, a PDF to a picture of its first page — far fewer tokens than the file.
   ===================================================================== */
import { supabase } from "../../components/api/supabase";
import { pdfjs } from "../pages/billing/flows/PdfPaper";

export interface AiAllowance { allowed: boolean; reason: "off" | "limit" | "no_company" | null; limit_eur?: number; used_eur?: number; left_eur?: number }
/** session false: the sign-in this browser holds was ended elsewhere (the server answers "Session not found") — AI is fine,
 *  the person has to sign in again. */
export interface AiStatus { allowance: AiAllowance | null; has_key: boolean; session?: boolean }
/** kind "document": a page of a PDF (their invoice) — read for its style, never put on the invoice as a picture. */
export interface AiFile { name: string; type: string; data: string; preview: string; kind: "document" | "image"; w: number; h: number }

export async function aiStatus(): Promise<AiStatus> {
  const ask = () => supabase.functions.invoke("ai-gateway", { body: { action: "status" } });
  let { data, error } = await ask();
  // 401: the session behind this browser's token is gone — a fresh token may fix it; if not, they must sign in again
  if (error && (error as any)?.context?.status === 401) {
    const { error: rErr } = await supabase.auth.refreshSession();
    if (rErr) return { allowance: null, has_key: false, session: false };
    ({ data, error } = await ask());
    if (error && (error as any)?.context?.status === 401) return { allowance: null, has_key: false, session: false };
  }
  if (error || !data) return { allowance: null, has_key: false };
  return { allowance: (data as any).allowance ?? null, has_key: !!(data as any).has_key, session: true };
}

/** A feature call. Errors come back as { error, code } ("ai_off", "ai_limit", "no_key"…). */
export async function aiCall<T>(action: string, payload: object): Promise<T | { error: string; code?: string }> {
  const { data, error } = await supabase.functions.invoke("ai-gateway", { body: { action, ...payload } });
  if (!error) return (data ?? {}) as T;
  try { const b = await (error as any).context?.json?.(); if (b?.error) return { error: String(b.error), code: b.code }; } catch { /* not JSON */ }
  return { error: String((error as any)?.message ?? error) };
}

export const aiWhyNot = (a: AiAllowance | null | undefined) =>
  !a ? "AI isn't available right now." : a.reason === "limit" ? "Your company has used this month's AI allowance." : a.reason === "off" ? "AI isn't switched on for your company — ask your platform administrator." : "AI isn't available for your account.";

const canvasJpeg = (c: HTMLCanvasElement) => c.toDataURL("image/jpeg", 0.82);
const fit = (w: number, h: number, max = 1200) => { const k = Math.min(1, max / Math.max(w, h)); return [Math.round(w * k), Math.round(h * k)]; };

/** A picture or a PDF, ready to send: a small JPEG (base64) and a preview URL. */
export async function aiFileOf(f: File): Promise<AiFile> {
  if (f.size > 15 * 1024 * 1024) throw new Error(`${f.name} is too big (15 MB at most).`);
  let url = "", kind: AiFile["kind"] = "image", W = 0, H = 0;
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) {
    const lib = await pdfjs();
    const doc = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
    const pg = await doc.getPage(1);
    const v1 = pg.getViewport({ scale: 1 });
    const [w] = fit(v1.width, v1.height);
    const vp = pg.getViewport({ scale: w / v1.width });
    const cv = document.createElement("canvas"); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
    const ctx = cv.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
    await pg.render({ canvasContext: ctx, viewport: vp }).promise;
    url = canvasJpeg(cv); kind = "document"; W = cv.width; H = cv.height;
  } else if (/^image\//.test(f.type)) {
    const src = URL.createObjectURL(f);
    try {
      const img = await new Promise<HTMLImageElement>((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error(`${f.name} couldn't be read.`)); i.src = src; });
      const [w, h] = fit(img.naturalWidth, img.naturalHeight);
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const ctx = cv.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
      url = canvasJpeg(cv); W = img.naturalWidth; H = img.naturalHeight;
    } finally { URL.revokeObjectURL(src); }
  } else throw new Error(`${f.name}: pictures (PNG, JPG) or a PDF only.`);
  return { name: f.name, type: "image/jpeg", data: url.split(",")[1] ?? "", preview: url, kind, w: W, h: H };
}
