/* =====================================================================
   BASE · Billing › Workflows — a blueprint's real first page as a small
   picture (the "mini invoice" on the cards and the workflow rows).
   The PDF is made by billing-flows (the same as the client gets), drawn
   once with pdf.js and kept as a JPEG: in memory and in localStorage, so a
   page that comes back shows it at once. Asked one at a time (a queue), so a
   grid of cards doesn't fire every request together. While it's on its way
   the drawn sketch (BpThumb) stands in.
   ===================================================================== */
import { useEffect, useState } from "react";
import { pdfjs } from "./PdfPaper";
import { pdfOf, type Entity, type PdfDesign } from "./flowsApi";
import { BpThumb } from "./flowsUi";

const LS = "bf.thumbs.v1";
const KEEP = 24;
const MEM = new Map<string, Promise<string | null>>();
let queue: Promise<unknown> = Promise.resolve();

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36) + "." + s.length.toString(36);
}
function lsGet(k: string): string | null {
  try { return (JSON.parse(localStorage.getItem(LS) || "{}") as Record<string, string>)[k] ?? null; } catch { return null; }
}
function lsPut(k: string, v: string) {
  try {
    const o = JSON.parse(localStorage.getItem(LS) || "{}") as Record<string, string>;
    delete o[k]; o[k] = v;
    const ks = Object.keys(o);
    while (ks.length > KEEP) delete o[ks.shift()!];
    localStorage.setItem(LS, JSON.stringify(o));
  } catch { /* full or blocked: memory only */ }
}

type Ent = Partial<Entity> | null | undefined;
export function thumbKey(d: PdfDesign, e: Ent) {
  return hash(JSON.stringify([d, e ? [e.id, e.name, e.legal_name, e.tax_id, e.street, e.postal_code, e.city, e.iban, e.email, e.logo_url, e.color, e.website] : null]));
}

export function thumbOf(d: PdfDesign, e: Ent): Promise<string | null> {
  const k = thumbKey(d, e);
  const m = MEM.get(k);
  if (m) return m;
  const hit = lsGet(k);
  if (hit) { const p = Promise.resolve(hit); MEM.set(k, p); return p; }
  const p = queue.then(async () => {
    const r = await pdfOf({ design: d, entity: e ?? undefined });
    if ("error" in r) return null;
    URL.revokeObjectURL(r.url);
    const lib = await pdfjs();
    const doc = await lib.getDocument({ data: r.bytes.slice() }).promise;
    const pg = await doc.getPage(1);
    const v1 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: 560 / v1.width });
    const cv = document.createElement("canvas");
    cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
    const cx = cv.getContext("2d")!;
    cx.fillStyle = "#fff"; cx.fillRect(0, 0, cv.width, cv.height);
    await pg.render({ canvasContext: cx, viewport: vp, canvas: cv }).promise;
    void doc.destroy?.();
    const url = cv.toDataURL("image/jpeg", 0.84);
    lsPut(k, url);
    return url;
  }).catch(() => { MEM.delete(k); return null; });
  queue = p;
  MEM.set(k, p);
  if (MEM.size > 64) MEM.delete(MEM.keys().next().value!);
  return p;
}

/** The first page of the invoice this design makes: the sketch until the real one is drawn, then the real one fades in. */
export function PdfThumb({ d, ent, className }: { d: PdfDesign; ent: Entity | null; className?: string }) {
  const key = thumbKey(d, ent);
  const [src, setSrc] = useState<{ k: string; u: string } | null>(() => { const u = lsGet(key); return u ? { k: key, u } : null; });
  useEffect(() => {
    let alive = true;
    if (src?.k === key) return;
    void thumbOf(d, ent).then((u) => { if (alive && u) setSrc({ k: key, u }); });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = src?.k === key;
  return (
    <span className={`bf-pthumb ${ready ? "is-ready" : ""} ${className ?? ""}`}>
      {!ready && <BpThumb d={d} ent={ent} />}
      {ready && <img src={src!.u} alt="" draggable={false} />}
    </span>
  );
}
