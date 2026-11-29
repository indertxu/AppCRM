/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * BASE · Product tracking: what was sent to a client and whether it arrived.
 * (SQL 164 shipments / shipment_lines / shipment_events / stock_moves,
 *  SQL 165 shipments.entry_id / delivered_entry_id.)
 *
 * For now the app shows two phases:
 *   Sent       it left us (in_transit, out_for_delivery, exception…; also not sent yet)
 *   Delivered  the client has it
 * (+ Returned / Cancelled, shown apart.)
 *
 * The calendar drives them: logging a "Shipment" creates its shipment as Sent
 * (and takes the units out of stock); logging "Delivered" marks the picked
 * shipments as Delivered. Editing / deleting those calendar entries keeps the
 * shipments in step.
 */
import { supabase } from "../../components/api/supabase";

export type Phase = "sent" | "delivered" | "returned";
export const PHASE_LABEL: Record<Phase, string> = { sent: "Sent", delivered: "Delivered", returned: "Returned" };
export const phaseOf = (status: string): Phase =>
  status === "delivered" ? "delivered" : status === "returned" || status === "cancelled" ? "returned" : "sent";

export interface ShipLine { product_id: string | null; description: string; quantity: number; serial_numbers: string[] }
export interface ShipEvent { at: string; status: string; location: string | null; note: string | null }
export interface Shipment {
  id: string; number: string | null; client_id: string | null; status: string; phase: Phase;
  carrier: string | null; service: string | null; tracking_number: string | null;
  shipped_at: string | null; eta: string | null; delivered_at: string | null; signed_by: string | null;
  issue: string | null; notes: string | null; created_at: string; invoice_id: string | null;
  entry_id: string | null; delivered_entry_id: string | null; ship_to: Record<string, any>;
  lines: ShipLine[]; events?: ShipEvent[];
}

const COLS = "id, number, client_id, status, carrier, service, tracking_number, shipped_at, eta, delivered_at, signed_by, issue, notes, created_at, invoice_id, entry_id, delivered_entry_id, ship_to, shipment_lines(product_id, description, quantity, serial_numbers, sort)";
const toShip = (r: any): Shipment => ({
  id: String(r.id), number: r.number ?? null, client_id: r.client_id ?? null, status: String(r.status), phase: phaseOf(String(r.status)),
  carrier: r.carrier ?? null, service: r.service ?? null, tracking_number: r.tracking_number ?? null,
  shipped_at: r.shipped_at ?? null, eta: r.eta ?? null, delivered_at: r.delivered_at ?? null, signed_by: r.signed_by ?? null,
  issue: r.issue ?? null, notes: r.notes ?? null, created_at: String(r.created_at), invoice_id: r.invoice_id ?? null,
  entry_id: r.entry_id ?? null, delivered_entry_id: r.delivered_entry_id ?? null, ship_to: r.ship_to ?? {},
  lines: ((r.shipment_lines ?? []) as any[]).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)).map((l) => ({
    product_id: l.product_id ?? null, description: String(l.description ?? ""), quantity: Number(l.quantity) || 0, serial_numbers: l.serial_numbers ?? [],
  })),
});
/** The day a shipment counts for: when it left (or was made). */
export const sentOn = (s: Shipment) => s.shipped_at ?? s.created_at;
/** "2 × Brazo Edge Box · 1 × Welcome Kit" */
export const whatOf = (s: Shipment) => s.lines.map((l) => `${+l.quantity.toFixed(2)} × ${l.description}`).join(" · ") || "Shipment";

/** Every shipment of a client, newest first, with its tracking timeline. */
export async function loadClientShipments(clientId: string): Promise<Shipment[]> {
  const { data, error } = await supabase.from("shipments").select(`${COLS}, shipment_events(at, status, location, note)`)
    .eq("client_id", clientId).order("created_at", { ascending: false }).limit(300);
  if (error) throw new Error(/relation|does not exist|schema cache/i.test(error.message) ? "Product tracking needs src/base/sql/164 and 165 in Supabase." : error.message);
  return ((data ?? []) as any[]).map((r) => ({
    ...toShip(r),
    events: ((r.shipment_events ?? []) as any[]).map((e) => ({ at: String(e.at), status: String(e.status), location: e.location ?? null, note: e.note ?? null }))
      .sort((a, b) => b.at.localeCompare(a.at)),
  }));
}

/** What's on its way (sent, not delivered yet) — for a client, or for everyone (to see who has something coming). */
export async function loadOnTheWay(clientId?: string | null): Promise<Shipment[]> {
  let q = supabase.from("shipments").select(COLS).not("status", "in", "(delivered,returned,cancelled)").order("shipped_at", { ascending: true, nullsFirst: false }).limit(500);
  if (clientId) q = q.eq("client_id", clientId);
  const { data, error } = await q;
  if (error) throw new Error(/relation|does not exist|schema cache/i.test(error.message) ? "Product tracking needs src/base/sql/164 and 165 in Supabase." : error.message);
  return ((data ?? []) as any[]).map(toShip);
}

/** The shipments a "Delivered" calendar entry marked. */
export async function loadDeliveredBy(entryId: string): Promise<Shipment[]> {
  const { data } = await supabase.from("shipments").select(COLS).eq("delivered_entry_id", entryId);
  return ((data ?? []) as any[]).map(toShip);
}

const tsOf = (date: string, min: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d, Math.floor(min / 60), min % 60).toISOString();
};

/**
 * A "Shipment" calendar entry was saved: its shipment (one per entry) is created
 * as Sent, or kept in step (day, product, quantity, carrier, tracking). The units
 * leave the default warehouse when it's first created.
 */
export async function syncSentFromEntry(p: {
  entryId: string; clientId: string; productId: string; productName: string; quantity: number; date: string; startMin: number;
  notes: string | null; carrier?: string | null; tracking?: string | null; invoiceId?: string | null; userId: string;
}): Promise<string | null> {
  try {
    const at = tsOf(p.date, p.startMin);
    const { data: had } = await supabase.from("shipments").select("id, status").eq("entry_id", p.entryId).maybeSingle();
    const base: Record<string, unknown> = {
      client_id: p.clientId, shipped_at: at, notes: p.notes, carrier: p.carrier || null, tracking_number: p.tracking || null, updated_at: new Date().toISOString(),
      ...(p.invoiceId ? { invoice_id: p.invoiceId } : {}),
    };
    if (had?.id) {
      const { error } = await supabase.from("shipments").update(base).eq("id", had.id);
      if (error) return error.message;
      await supabase.from("shipment_lines").update({ product_id: p.productId, description: p.productName, quantity: p.quantity }).eq("shipment_id", had.id);
      await supabase.from("stock_moves").update({ product_id: p.productId, quantity: -p.quantity, at }).eq("shipment_id", had.id).eq("reason", "shipment");
      return null;
    }
    // the client's address, the default warehouse, the next number
    const [{ data: c }, { data: w }, { data: last }] = await Promise.all([
      supabase.from("clients").select("name, address").eq("id", p.clientId).maybeSingle(),
      supabase.from("warehouses").select("id, name").eq("is_default", true).limit(1).maybeSingle(),
      supabase.from("shipments").select("number").like("number", `SHP-${p.date.slice(0, 4)}-%`).order("number", { ascending: false }).limit(1).maybeSingle(),
    ]);
    const n = Number(String((last as any)?.number ?? "").match(/(\d+)$/)?.[1] ?? 0) + 1;
    const a = ((c as any)?.address ?? {}) as Record<string, any>;
    const { data: s, error } = await supabase.from("shipments").insert({
      ...base, number: `SHP-${p.date.slice(0, 4)}-${String(n).padStart(4, "0")}`, status: "in_transit", entry_id: p.entryId, owner_id: p.userId,
      warehouse_id: (w as any)?.id ?? null, planned_ship_date: p.date,
      ship_to: { name: (c as any)?.name ?? null, street: a.street ?? null, number: a.number ?? null, details: a.details ?? null, postalCode: a.postalCode ?? null, city: a.city ?? null, country: a.country ?? null },
    }).select("id").single();
    if (error || !s) return error?.message ?? "The shipment couldn't be made.";
    const sid = String((s as any).id);
    await supabase.from("shipment_lines").insert({ shipment_id: sid, product_id: p.productId, description: p.productName, quantity: p.quantity });
    await supabase.from("shipment_events").insert({ shipment_id: sid, at, status: "in_transit", location: (w as any)?.name ?? null, note: "Sent — logged in the calendar" });
    await supabase.from("stock_moves").insert({ product_id: p.productId, warehouse_id: (w as any)?.id ?? null, quantity: -p.quantity, reason: "shipment", shipment_id: sid, reference: `SHP-${p.date.slice(0, 4)}-${String(n).padStart(4, "0")}`, at, note: (c as any)?.name ?? null });
    return null;
  } catch (x: any) {
    return String(x?.message ?? x);
  }
}

/** A "Shipment" entry was deleted: its shipment goes too (with its stock move, so the units are back). */
export async function dropSentForEntry(entryId: string): Promise<void> {
  const { data } = await supabase.from("shipments").select("id").eq("entry_id", entryId);
  const ids = ((data ?? []) as any[]).map((r) => String(r.id));
  if (!ids.length) return;
  await supabase.from("stock_moves").delete().in("shipment_id", ids);
  await supabase.from("shipments").delete().in("id", ids);
}

/** A "Delivered" calendar entry: these shipments reached the client (on that day, at that time). */
export async function markDelivered(ids: string[], p: { entryId: string; date: string; startMin: number; signedBy?: string | null; note?: string | null }): Promise<string | null> {
  if (!ids.length) return null;
  const at = tsOf(p.date, p.startMin);
  // the ones this entry marked before but no longer does: back to Sent
  const { data: before } = await supabase.from("shipments").select("id").eq("delivered_entry_id", p.entryId);
  const dropped = ((before ?? []) as any[]).map((r) => String(r.id)).filter((id) => !ids.includes(id));
  if (dropped.length) await undoDelivered(p.entryId, dropped);
  const { error } = await supabase.from("shipments").update({
    status: "delivered", delivered_at: at, delivered_entry_id: p.entryId, signed_by: p.signedBy || null, updated_at: new Date().toISOString(),
  }).in("id", ids);
  if (error) return /delivered_entry_id/.test(error.message) ? "This needs src/base/sql/165_base_shipment_entries.sql in Supabase." : error.message;
  // one "Delivered" step on each timeline (moved, not duplicated, when the entry is edited)
  await supabase.from("shipment_events").delete().in("shipment_id", ids).eq("status", "delivered").like("note", "Delivered — logged in the calendar%");
  await supabase.from("shipment_events").insert(ids.map((id) => ({
    shipment_id: id, at, status: "delivered", location: null,
    note: `Delivered — logged in the calendar${p.signedBy ? ` · received by ${p.signedBy}` : ""}${p.note ? ` · ${p.note}` : ""}`,
  })));
  return null;
}

/** A "Delivered" entry was deleted (or no longer covers some): those shipments are Sent again. */
export async function undoDelivered(entryId: string, only?: string[]): Promise<void> {
  let q = supabase.from("shipments").select("id").eq("delivered_entry_id", entryId);
  if (only?.length) q = q.in("id", only);
  const { data } = await q;
  const ids = ((data ?? []) as any[]).map((r) => String(r.id));
  if (!ids.length) return;
  await supabase.from("shipments").update({ status: "in_transit", delivered_at: null, delivered_entry_id: null, signed_by: null, updated_at: new Date().toISOString() }).in("id", ids);
  await supabase.from("shipment_events").delete().in("shipment_id", ids).eq("status", "delivered").like("note", "Delivered — logged in the calendar%");
}
