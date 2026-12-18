/* eslint-disable @typescript-eslint/no-explicit-any */
/* =====================================================================
   Customer success › what we offer clients (175_cs_offerings.sql, 2026-12-02)
   · an offering: Consolidation, Data warehouse, Financial reporting, Power BI reporting… or anything custom;
     optionally tied to catalog products (product_ids)
   · a mark per client × offering: has it / doesn't have it; no mark = "has it" when one of its products is on
     an active product line of the client (the same rule the cs-engine applies), else unknown
   · audiences filter on it: audience.offers = [{ id, has }] — every one must hold
   One small store for the whole page: the matrix, the filters, the audience editors and the summaries share it.
   ===================================================================== */
import { useEffect, useState } from "react";
import { supabase } from "../../../components/api/supabase";

export interface CsOffering { id: string; name: string; product_ids: string[]; color: string | null; sort: number }
/** client id → offering id → has it (true) / doesn't (false) */
export type CsOfferMarks = Record<string, Record<string, boolean>>;
export type CsOfferState = "has" | "auto" | "no" | "none";
export interface CsOfferRule { id: string; has: boolean }
export const NEEDS_OFFERINGS = "The products matrix needs 175_cs_offerings.sql in Supabase.";
export const OFFER_COLORS = ["#9fd431", "#1fb98a", "#2b8ad6", "#8b5cf6", "#e0a020", "#e2557a", "#14a3b8", "#6b7d74"];

interface Store { loaded: boolean; ready: boolean; offerings: CsOffering[]; marks: CsOfferMarks }
let st: Store = { loaded: false, ready: true, offerings: [], marks: {} };
let loading: Promise<void> | null = null;
const subs = new Set<() => void>();
const emit = (next: Partial<Store>) => { st = { ...st, ...next }; subs.forEach((f) => f()); };
const missing = (m: string) => /cs_offerings|cs_client_offerings|relation|schema cache/i.test(m);

export function reloadCsOfferings(): Promise<void> {
  loading = (async () => {
    const [o, m] = await Promise.all([
      supabase.from("cs_offerings").select("id, name, product_ids, color, sort").order("sort", { ascending: true }),
      supabase.from("cs_client_offerings").select("client_id, offering_id, has"),
    ]);
    if (o.error) { emit({ loaded: true, ready: !missing(o.error.message), offerings: [], marks: {} }); return; }
    const marks: CsOfferMarks = {};
    ((m.data ?? []) as any[]).forEach((r) => { (marks[r.client_id] ??= {})[r.offering_id] = !!r.has; });
    const offerings = ((o.data ?? []) as any[]).map((r) => ({ id: r.id, name: r.name, product_ids: Array.isArray(r.product_ids) ? r.product_ids : [], color: r.color ?? null, sort: Number(r.sort) || 0 }))
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
    emit({ loaded: true, ready: true, offerings, marks });
  })().finally(() => { loading = null; });
  return loading;
}
/** The offerings and the marks; loads them the first time anything asks. */
export function useCsOfferings(): Store {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((x) => x + 1);
    subs.add(f);
    if (!st.loaded && !loading) void reloadCsOfferings();
    return () => { subs.delete(f); };
  }, []);
  return st;
}
export const csOfferingName = (id: string) => st.offerings.find((o) => o.id === id)?.name ?? "a product";

/** A product line that counts (same test as the cs-engine): active / signed / live, or no status, and not ended. */
export const offerLineCounts = (l: any) => {
  const s = String(l?.status ?? "");
  const end = l?.ends_on ? String(l.ends_on).slice(0, 10) : "";
  return (!s || /active|signed|live/i.test(s)) && !(end && end <= new Date().toISOString().slice(0, 10));
};
export function offerState(o: CsOffering, clientId: string, lines: any[], marks: CsOfferMarks = st.marks): CsOfferState {
  const m = marks[clientId]?.[o.id];
  if (m === true) return "has";
  if (m === false) return "no";
  if (o.product_ids.length && lines.some((l) => l.client_id === clientId && o.product_ids.includes(l.product_id) && offerLineCounts(l))) return "auto";
  return "none";
}
/** offering id → has it, for every offering (what csFits and the filters read) */
export function offersOf(clientId: string, lines: any[], offerings: CsOffering[] = st.offerings, marks: CsOfferMarks = st.marks): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  offerings.forEach((o) => { const s = offerState(o, clientId, lines, marks); out[o.id] = s === "has" || s === "auto"; });
  return out;
}
export const offersFit = (rules: CsOfferRule[] | undefined, has: Record<string, boolean> | undefined) =>
  !(rules ?? []).length || (rules ?? []).every((r) => !!has?.[r.id] === !!r.has);

/* ---- writes (the screen changes at once; a failure puts it back) ---- */
export async function setOfferMark(clientIds: string[], offeringId: string, has: boolean | null): Promise<string | null> {
  const before = st.marks;
  const marks: CsOfferMarks = { ...st.marks };
  clientIds.forEach((c) => { const x = { ...(marks[c] ?? {}) }; if (has == null) delete x[offeringId]; else x[offeringId] = has; marks[c] = x; });
  emit({ marks });
  const res = has == null
    ? await supabase.from("cs_client_offerings").delete().eq("offering_id", offeringId).in("client_id", clientIds)
    : await supabase.from("cs_client_offerings").upsert(clientIds.map((c) => ({ client_id: c, offering_id: offeringId, has, updated_at: new Date().toISOString() })), { onConflict: "client_id,offering_id" });
  if (res.error) { emit({ marks: before }); return missing(res.error.message) ? NEEDS_OFFERINGS : res.error.message; }
  return null;
}
export async function saveOffering(o: Partial<CsOffering> & { name: string }): Promise<{ row: CsOffering | null; error: string | null }> {
  const body: any = { name: o.name.trim() || "Product", product_ids: o.product_ids ?? [], color: o.color ?? null, sort: o.sort ?? (Math.max(0, ...st.offerings.map((x) => x.sort)) + 1) };
  const res = o.id ? await supabase.from("cs_offerings").update(body).eq("id", o.id).select().single() : await supabase.from("cs_offerings").insert(body).select().single();
  if (res.error) return { row: null, error: missing(res.error.message) ? NEEDS_OFFERINGS : res.error.message };
  const d: any = res.data ?? { ...body, id: o.id };
  const row: CsOffering = { id: d.id, name: d.name, product_ids: Array.isArray(d.product_ids) ? d.product_ids : [], color: d.color ?? null, sort: Number(d.sort) || 0 };
  emit({ offerings: o.id ? st.offerings.map((x) => (x.id === o.id ? row : x)) : [...st.offerings, row] });
  return { row, error: null };
}
export async function deleteOffering(id: string): Promise<string | null> {
  const { error } = await supabase.from("cs_offerings").delete().eq("id", id);
  if (error) return error.message;
  const marks: CsOfferMarks = {};
  Object.entries(st.marks).forEach(([c, xs]) => { const { [id]: _drop, ...rest } = xs; marks[c] = rest; });
  emit({ offerings: st.offerings.filter((o) => o.id !== id), marks });
  return null;
}
export async function moveOffering(id: string, dir: -1 | 1): Promise<void> {
  const xs = [...st.offerings]; const i = xs.findIndex((o) => o.id === id); const j = i + dir;
  if (i < 0 || j < 0 || j >= xs.length) return;
  [xs[i], xs[j]] = [xs[j], xs[i]];
  const next = xs.map((o, k) => ({ ...o, sort: k + 1 }));
  emit({ offerings: next });
  await Promise.all([next[i], next[j]].map((o) => supabase.from("cs_offerings").update({ sort: o.sort }).eq("id", o.id)));
}
