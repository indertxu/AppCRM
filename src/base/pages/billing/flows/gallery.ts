/* BASE 2026-11-30 · Pictures for invoice blueprints: a small library of banners (original artwork made for Next),
   plus the helpers that turn a picture into what a blueprint stores. A library banner is stored as "g:<key>" (the
   edge function billing-flows carries the same pictures, supabase/functions/billing-flows/gallery.ts — keep them in
   step); their own picture as a data: URL the function decodes (no storage bucket needed). Plus: dark or light. */
import aurora from "./gallery/aurora.jpg";
import waves from "./gallery/waves.jpg";
import contour from "./gallery/contour.jpg";
import prism from "./gallery/prism.jpg";
import sunset from "./gallery/sunset.jpg";
import linen from "./gallery/linen.jpg";
import gold from "./gallery/gold.jpg";

export interface Banner { key: string; label: string; url: string; tone: "dark" | "light"; accent: string }
export const BANNERS: Banner[] = [
  { key: "aurora", label: "Aurora", url: aurora, tone: "dark", accent: "#0a6f4d" },
  { key: "waves", label: "Hills", url: waves, tone: "light", accent: "#0f7552" },
  { key: "contour", label: "Contour", url: contour, tone: "dark", accent: "#1a8a68" },
  { key: "prism", label: "Prism", url: prism, tone: "dark", accent: "#5b3fd6" },
  { key: "sunset", label: "Sunset", url: sunset, tone: "dark", accent: "#d6456b" },
  { key: "linen", label: "Linen", url: linen, tone: "light", accent: "#0a6f4d" },
  { key: "gold", label: "Gold", url: gold, tone: "dark", accent: "#a8823a" },
];
/** Banner heights (pt on an A4 page). */
export const BANNER_H = { slim: 90, medium: 130, tall: 180 } as const;

const readAs = (b: Blob) => new Promise<string>((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => ko(new Error("Couldn't read the picture.")); r.readAsDataURL(b); });
const loadImg = (src: string) => new Promise<HTMLImageElement>((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error("That file isn't a picture we can read.")); i.src = src; });

/** Dark or light where the heading goes (the left 60%). */
async function toneOfImg(img: HTMLImageElement): Promise<"dark" | "light"> {
  const c = document.createElement("canvas"); c.width = 60; c.height = 20;
  const x = c.getContext("2d")!; x.drawImage(img, 0, 0, 60, 20);
  const px = x.getImageData(0, 0, 36, 20).data;
  let sum = 0; for (let i = 0; i < px.length; i += 4) sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
  return sum / (px.length / 4) < 150 ? "dark" : "light";
}

/** A library banner, as stored on a blueprint ("g:<key>"). */
export function bannerOf(key: string): { data: string; tone: "dark" | "light"; accent: string } | null {
  const b = BANNERS.find((x) => x.key === key);
  return b ? { data: `g:${b.key}`, tone: b.tone, accent: b.accent } : null;
}
/** What a browser can show for a stored picture ("g:<key>" → the library file). */
export const picSrc = (v?: string | null) => (v?.startsWith("g:") ? BANNERS.find((x) => `g:${x.key}` === v)?.url ?? "" : v ?? "");

/** A banner of their own: at most 1600 px wide, JPEG (the PDF stays light). */
export async function bannerFromFile(f: File | string): Promise<{ data: string; tone: "dark" | "light" }> {
  if (typeof f !== "string" && f.size > 15 * 1024 * 1024) throw new Error("That picture is too big (15 MB at most).");
  const img = await loadImg(typeof f === "string" ? f : await readAs(f));
  const k = Math.min(1, 1600 / img.width);
  const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const x = c.getContext("2d")!; x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  return { data: c.toDataURL("image/jpeg", 0.82), tone: await toneOfImg(img) };
}

/** A logo of their own: at most 640 px wide, PNG (keeps a transparent background). */
export async function logoFromFile(f: File): Promise<string> {
  if (f.size > 8 * 1024 * 1024) throw new Error("That logo is too big (8 MB at most).");
  const img = await loadImg(await readAs(f));
  const k = Math.min(1, 640 / img.width, 320 / img.height);
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/png");
}
