/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Bridge — each client's own portal (Enterprise, 2026-12-21, SQL 222).
 * The client's people sign in with their own e-mail + password (bridge_users, never app users);
 * everything they see comes from bridge_view(session) — the same payload the team previews with
 * bridge_preview(client). Files open through the bridge-files edge function (signed, 2 minutes).
 */
import { supabase } from "../../api/supabase";

export interface BridgePhase { name: string; planned: number; done: number; booked: number; tasks: string[] }
export interface BridgeNext { date: string; start: number | null; end: number | null; phase: string | null }
export interface BridgeInvoice { number: string | null; status: "paid" | "sent" | "overdue"; sent: string | null; due: string | null; paid: string | null; net: number | null; days: number | null }
export interface BridgeMonth { period: string; done: number; planned: number; invoice: BridgeInvoice | null; estimate: number | null }
export interface BridgeProject {
  id: string; service: string | null; status: string; kickoff: string | null; end: string | null;
  sold: number; value: number | null; done: number; booked: number; last: string | null;
  phases: BridgePhase[]; next: BridgeNext[]; months: BridgeMonth[];
}
export interface BridgeFolder { id: string; parent: string | null; name: string }
export interface BridgeFile { id: string; folder: string; name: string; mime: string | null; size: number | null; at: string; note: string | null }
export interface BridgeData {
  client: { name: string } | null; company: { name: string } | null; welcome: string | null; show_amounts: boolean;
  booking: { slug: string; title: string | null; intro: string | null; durations: number[] | null } | null;
  projects: BridgeProject[]; folders: BridgeFolder[]; files: BridgeFile[];
  me?: { email: string; name: string | null } | null;
}

const KEY = "next.bridge.session";
export const bridgeToken = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const setBridgeToken = (t: string | null) => { try { if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch { /* private mode */ } };

export async function bridgeLogin(email: string, password: string): Promise<{ token?: string; error?: string }> {
  const { data, error } = await supabase.rpc("bridge_login", { p_email: email, p_password: password });
  if (error) return { error: error.message };
  return (data ?? {}) as any;
}
export async function bridgeWelcome(token: string): Promise<{ email: string; name: string | null; client: string | null; company: string | null; has_password: boolean } | null> {
  const { data } = await supabase.rpc("bridge_welcome", { p_token: token });
  return (data as any) ?? null;
}
export async function bridgeSetPassword(token: string, password: string): Promise<{ token?: string; error?: string }> {
  const { data, error } = await supabase.rpc("bridge_set_password", { p_token: token, p_password: password });
  if (error) return { error: error.message };
  return (data ?? {}) as any;
}
export async function bridgeView(token: string): Promise<BridgeData | "session" | null> {
  const { data, error } = await supabase.rpc("bridge_view", { p_token: token });
  if (error) return null;
  if ((data as any)?.error === "session") return "session";
  return data as BridgeData;
}
export async function bridgeLogout(token: string) { await supabase.rpc("bridge_logout", { p_token: token }); }

/** a short-lived link to a shared file (the portal) */
export async function bridgeFileUrl(token: string, file: string, download: boolean): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke("bridge-files", { body: { token, file, download } });
  if (error) return null;
  return (data as any)?.url ?? null;
}

/* ---------- the team's side ---------- */
export interface BridgePortalRow { id: string; client_id: string; is_on: boolean; show_amounts: boolean; booking_page_id: string | null; welcome: string | null }
export interface BridgeUserRow { id: string; portal_id: string; email: string; name: string | null; is_on: boolean; has_password: boolean; invited_at: string | null; last_login: string | null; created_at: string }

export const bridgeUrl = (path = "") => `${window.location.origin}/bridge${path}`;

export async function bridgePreview(clientId: string): Promise<BridgeData | null> {
  const { data } = await supabase.rpc("bridge_preview", { p_client: clientId });
  return (data as any) ?? null;
}
/** a new invite / reset link for a client person (the old one stops working) */
export async function bridgeInviteLink(userId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("bridge_invite", { p_user: userId });
  if (error || !data) return null;
  return bridgeUrl(`/welcome/${data as string}`);
}

/** the team sets a client person's password (SQL 223); signs them out everywhere */
export async function bridgeTeamSetPassword(userId: string, password: string): Promise<{ ok?: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("bridge_team_set_password", { p_user: userId, p_password: password });
  if (error) return { error: /bridge_team_set_password/.test(error.message) ? "Setting passwords here needs SQL 223 in the database." : error.message };
  return (data ?? {}) as any;
}

/** a readable random password: 3 short words-ish chunks + digits (14+ characters) */
export function bridgeMakePassword(): string {
  const a = "abcdefghjkmnpqrstuvwxyz", A = "ABCDEFGHJKLMNPQRSTUVWXYZ", d = "23456789";
  const r = (s: string, n: number) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => s[x % s.length]).join("");
  return `${r(A, 1)}${r(a, 4)}-${r(a, 4)}-${r(d, 4)}`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
/** the invite e-mail, sent from the team member's own Outlook */
export function bridgeInviteMail(o: { name: string | null; clientName: string; link: string; reset?: boolean }) {
  const first = (o.name || "").trim().split(/\s+/)[0];
  const subject = o.reset ? `A new password for your project space · ${o.clientName}` : `Your project space with us · ${o.clientName}`;
  const html = `<div style="font-family:Inter,Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.6;color:#111815;max-width:560px">
<p>${first ? `Hi ${esc(first)},` : "Hi,"}</p>
<p>${o.reset
    ? "Here is a link to choose a new password for your project space."
    : `We've opened a space for <b>${esc(o.clientName)}</b> where you'll always find the project documents, how the work is going, billing month by month, and a button to book time with us.`}</p>
<p style="margin:22px 0"><a href="${esc(o.link)}" style="display:inline-block;padding:12px 20px;border-radius:12px;background:#0a6a4a;color:#ffffff;font-weight:700;text-decoration:none">Choose your password</a></p>
<p style="font-size:13px;color:#5c6a64">The link works once, for 14 days. After that, sign in at <a href="${esc(bridgeUrl())}" style="color:#0a6a4a">${esc(bridgeUrl())}</a> with this e-mail address and your password.</p>
</div>`;
  return { subject, html };
}
