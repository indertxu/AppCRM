// Frontend helper for one-way Outlook sync. Lives in src/api/ alongside supabase.ts.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";

const CLIENT_ID = import.meta.env.VITE_MS_CLIENT_ID as string;
const AUTH_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
const SCOPES = "Calendars.ReadWrite offline_access User.Read";
/** Asked when connecting "with mail" (ticket desk e-mail, campaigns). Users of tenants that block
 *  user consent need an admin to grant these once (Azure › API permissions › Grant admin consent). */
const MAIL_SCOPES = "Mail.Read Mail.Send Mail.Read.Shared Mail.Send.Shared"; // read + send only (least privilege)
const REDIRECT_URI = `${window.location.origin}/settings`; // must match Azure redirect URIs

// --- PKCE helpers (required for SPA registrations) ---
function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomVerifier(): string {
  const arr = new Uint8Array(48);
  crypto.getRandomValues(arr);
  return base64url(arr);
}
async function challengeOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/** Call the outlook-sync Edge Function with the user's session token.
 *  Always resolves to an object; on an HTTP error it carries `error` and `httpStatus`. */
async function call(action: string, payload: object = {}, fn = "outlook-sync"): Promise<any> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Not signed in");
  const res = await fetch(
    `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${fn}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
      },
      body: JSON.stringify({ action, ...payload }),
    },
  );
  const text = await res.text();
  let body: any;
  try { body = text ? JSON.parse(text) : {}; } catch { body = { error: text.slice(0, 300) }; }
  if (!res.ok) {
    body = body && typeof body === "object" ? body : {};
    body.httpStatus = res.status;
    if (!body.error) body.error = body.message || body.msg || `HTTP ${res.status}`;
  }
  return body;
}

/* ─────────────── connecting ───────────────
   Microsoft's sign-in opens in a small POPUP window. When Microsoft sends that
   popup back to /settings?code=…&state=…, the popup hands the code to this
   window and closes itself. This window never reloads, so you stay signed in and
   the code is used within a second (Microsoft codes expire quickly).

   Why not a full-page redirect: on the way back, Supabase also reads "?code=" from
   the URL (it uses the same name for its own sign-ins), fails with Microsoft's code
   and signs you out — the code then expires while you log in again
   (AADSTS70008). A full-page redirect is only used if the browser blocks popups,
   and even then the code is taken out of the URL before Supabase sees it. */
const PENDING_KEY = "ms_oauth_pending";
const ERROR_KEY = "ms_oauth_error";
const RETURN_KEY = "ms_oauth_return";       // popup → main window (storage event fallback)
const CHANNEL = "next-ms-outlook";
const POPUP_PREFIX = "popup.";              // state of popup sign-ins starts with this
/** Fired on window when a connection attempt finishes: detail = { connected, error? }. */
export const OUTLOOK_CONNECTION_EVENT = "next:outlook-connection";
const ss = {
  get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch { /* ignore */ } },
  del: (k: string) => { try { sessionStorage.removeItem(k); } catch { /* ignore */ } },
};
const OAUTH_PARAMS = ["code", "state", "session_state", "error", "error_description", "error_uri", "client_info", "iss"];

/* Runs the moment the app loads (in the popup, or in this window after a redirect). */
(function captureMicrosoftReturn() {
  try {
    const url = new URL(window.location.href);
    const state = url.searchParams.get("state");
    const code = url.searchParams.get("code");
    const err = url.searchParams.get("error");
    if (!state || (!code && !err)) return;
    const isPopupReturn = state.startsWith(POPUP_PREFIX);
    const expected = ss.get("ms_oauth_state");
    if (!isPopupReturn && (!expected || state !== expected)) return; // not ours (e.g. a Supabase sign-in)
    const error = err ? url.searchParams.get("error_description") || err : null;
    // Take it out of the URL before Supabase or any route sees it.
    OAUTH_PARAMS.forEach((k) => url.searchParams.delete(k));
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    if (isPopupReturn) {
      // We are the popup: give the code to the main window and close.
      const msg = { type: "ms-outlook-return", code, state, error, at: Date.now() };
      try { const bc = new BroadcastChannel(CHANNEL); bc.postMessage(msg); bc.close(); } catch { /* old browser */ }
      try { window.opener?.postMessage(msg, window.location.origin); } catch { /* opener gone */ }
      try { localStorage.setItem(RETURN_KEY, JSON.stringify(msg)); } catch { /* ignore */ }
      try { document.title = "Outlook connected"; } catch { /* ignore */ }
      setTimeout(() => { try { window.close(); } catch { /* ignore */ } }, 150);
      return;
    }
    // Same-window return (popup was blocked): keep the code for this tab.
    if (code) ss.set(PENDING_KEY, JSON.stringify({ code, verifier: ss.get("ms_pkce_verifier") ?? "", withMail: ss.get("ms_oauth_mail") === "1" }));
    else if (error) ss.set(ERROR_KEY, error);
    ss.del("ms_oauth_state");
  } catch { /* never break start-up */ }
})();

/** Why the last connection attempt failed (null if it didn't). */
export const outlookConnectError = (): string | null => ss.get(ERROR_KEY);

/**
 * Connect Outlook: opens Microsoft's sign-in in a popup and finishes the
 * connection here. Resolves when it's done (true = connected). Falls back to a
 * full-page redirect if the browser blocks the popup.
 */
export async function connectOutlook(opts: { withMail?: boolean } = {}): Promise<boolean> {
  const withMail = !!opts.withMail;
  const scope = withMail ? `${SCOPES} ${MAIL_SCOPES}` : SCOPES;
  ss.del(ERROR_KEY);
  ss.del(PENDING_KEY);
  // A leftover "<…>-code-verifier" from an earlier Supabase sign-in is what makes
  // Supabase grab Microsoft's code. You're signed in already, so it can go.
  try { Object.keys(localStorage).filter((k) => k.endsWith("-code-verifier")).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
  try { localStorage.removeItem(RETURN_KEY); } catch { /* ignore */ }

  const verifier = randomVerifier();
  const challenge = await challengeOf(verifier);
  const authUrl = (state: string) => `${AUTH_URL}?${new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    response_mode: "query",
    scope,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  })}`;

  const state = POPUP_PREFIX + crypto.randomUUID();
  const w = 520, h = 680;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - w) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - h) / 2));
  const popup = window.open(authUrl(state), "ms-outlook-connect", `popup=yes,width=${w},height=${h},left=${left},top=${top}`);

  if (!popup) {
    // Popups blocked: full-page redirect (the code is still taken out of the URL on the way back).
    const plain = crypto.randomUUID();
    ss.set("ms_oauth_state", plain);
    ss.set("ms_pkce_verifier", verifier);
    ss.set("ms_oauth_mail", withMail ? "1" : "");
    window.location.href = authUrl(plain);
    return false;
  }

  return new Promise<boolean>((resolve) => {
    let done = false;
    let bc: BroadcastChannel | null = null;
    const finish = async (msg: any) => {
      if (done || !msg || msg.type !== "ms-outlook-return" || msg.state !== state) return;
      done = true; cleanup();
      try { popup.close(); } catch { /* ignore */ }
      if (msg.error || !msg.code) {
        const error = String(msg.error || "Microsoft didn't return a code.");
        ss.set(ERROR_KEY, error);
        window.dispatchEvent(new CustomEvent(OUTLOOK_CONNECTION_EVENT, { detail: { connected: false, error } }));
        resolve(false); return;
      }
      ss.set(PENDING_KEY, JSON.stringify({ code: msg.code, verifier, withMail }));
      resolve(await completeOutlookConnect());
    };
    const onMessage = (e: MessageEvent) => { if (e.origin === window.location.origin) void finish(e.data); };
    const onStorage = (e: StorageEvent) => { if (e.key === RETURN_KEY && e.newValue) { try { void finish(JSON.parse(e.newValue)); } catch { /* ignore */ } } };
    try { bc = new BroadcastChannel(CHANNEL); bc.onmessage = (e) => void finish(e.data); } catch { bc = null; }
    window.addEventListener("message", onMessage);
    window.addEventListener("storage", onStorage);
    // The user closed the popup without finishing.
    const poll = window.setInterval(() => {
      let closed = false;
      try { closed = popup.closed; } catch { closed = false; }
      if (closed && !done) {
        window.setTimeout(() => {
          if (done) return;
          try { const raw = localStorage.getItem(RETURN_KEY); if (raw) { void finish(JSON.parse(raw)); return; } } catch { /* ignore */ }
          done = true; cleanup(); resolve(false);
        }, 800);
        window.clearInterval(poll);
      }
    }, 500);
    function cleanup() {
      window.clearInterval(poll);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("storage", onStorage);
      try { bc?.close(); } catch { /* ignore */ }
      try { localStorage.removeItem(RETURN_KEY); } catch { /* ignore */ }
    }
  });
}

/**
 * Finish connecting after coming back from Microsoft. Safe to call any time
 * (Settings calls it on load; it also runs by itself once you're signed in).
 * Returns true if a connection was completed now.
 */
let inflight: Promise<boolean> | null = null;
export async function completeOutlookConnect(): Promise<boolean> {
  if (inflight) return inflight;
  const raw = ss.get(PENDING_KEY);
  if (!raw) return false;
  inflight = (async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return false; // keep it until you've signed in
    let pending: { code: string; verifier: string; withMail?: boolean };
    try { pending = JSON.parse(raw); } catch { ss.del(PENDING_KEY); return false; }
    ss.del(PENDING_KEY); // a Microsoft code works only once
    let r: any;
    try { r = await call("connect", { code: pending.code, redirectUri: REDIRECT_URI, codeVerifier: pending.verifier, withMail: !!pending.withMail }); }
    catch (e) { r = { error: (e as Error)?.message ?? String(e) }; }
    ss.del("ms_pkce_verifier");
    ss.del("ms_oauth_mail");
    const connected = !!r?.connected;
    let error = connected ? null : String(r?.error?.message ?? r?.error_description ?? r?.error ?? "Microsoft didn't accept the connection.");
    if (error && /AADSTS70008|AADSTS54005|expired|already redeemed/i.test(error)) {
      error = "Microsoft's sign-in code expired before it could be used. Click Connect Outlook again — it now finishes straight away.";
    }
    if (connected) ss.del(ERROR_KEY); else { ss.set(ERROR_KEY, error!); console.warn("[outlook] connect failed:", r); }
    window.dispatchEvent(new CustomEvent(OUTLOOK_CONNECTION_EVENT, { detail: { connected, error } }));
    return connected;
  })().finally(() => { inflight = null; });
  return inflight;
}
// If you had to sign in again on the way back, finish as soon as you are.
supabase.auth.onAuthStateChange?.((_event: string, session: unknown) => {
  if (session && ss.get(PENDING_KEY)) setTimeout(() => { void completeOutlookConnect(); }, 0);
});

export async function outlookStatus(): Promise<boolean> {
  const r = await call("status");
  return !!r.connected;
}
export async function disconnectOutlook(): Promise<void> {
  await call("disconnect");
}

export interface OutlookEntryPayload {
  outlookEventId?: string | null;
  date: string;         // 'YYYY-MM-DD'
  startMin: number;
  endMin: number;
  workType?: string;
  client?: string;
  project?: string;
  phase?: string;
  tasks?: string;
  notes?: string;
  timeZone?: string;
  /* A meeting booked on a Sales deal (kind "meeting"): */
  kind?: "meeting";
  deal?: string;
  meetingType?: string;
  /** "Description of work": what was written on the meeting. */
  description?: string;
  /** People to invite (Outlook emails them the invitation). */
  attendees?: { email: string; name?: string }[];
  /** Ask Outlook for a Teams link. */
  online?: boolean;
  location?: string;
  /** Event title. Older callers leave it out and the function builds one. */
  subject?: string;
  /** Rows of the details table in the event body, in order. */
  details?: [string, string][];
  /** A meeting deleted in Outlook gets a new event instead of being reported gone. */
  recreate?: boolean;
}

export interface OutlookSyncResult {
  ok: boolean;
  /** Event id to store (the existing one if nothing changed). */
  eventId: string | null;
  /** Outlook isn't connected for this user. */
  skipped?: boolean;
  /** What went wrong, in words, when ok is false. */
  error?: string;
  /** Meetings: how many people got an invitation. */
  invited?: number;
  /** Meetings: Teams link (if one was created). */
  joinUrl?: string | null;
  /** Meetings: a Teams link was asked for but this account can't create one. */
  teamsSkipped?: boolean;
  /** Meetings: the event was deleted (or cancelled) in Outlook. */
  gone?: boolean;
}
const errText = (e: unknown) =>
  typeof e === "string" ? e : (e as any)?.message ?? (e as any)?.error?.message ?? (e ? JSON.stringify(e).slice(0, 300) : "Unknown error");

/** Create or update the Outlook event for an entry, and say what happened. */
export async function syncEntryToOutlookDetailed(p: OutlookEntryPayload): Promise<OutlookSyncResult> {
  try {
    const r = await call("upsert", p);
    if (r?.gone) return { ok: false, gone: true, eventId: null, error: "This meeting was deleted in Outlook." };
    if (r?.skipped) return { ok: false, skipped: true, eventId: p.outlookEventId ?? null, error: "Outlook isn't connected for your user — Settings → Interface → Connect Outlook." };
    if (r?.outlookEventId) return { ok: true, eventId: r.outlookEventId, invited: r.invited, joinUrl: r.joinUrl ?? null, teamsSkipped: !!r.teamsSkipped };
    if (r?.httpStatus === 404) return { ok: false, eventId: p.outlookEventId ?? null, error: "The outlook-sync function isn't deployed in Supabase (Edge Functions)." };
    if (r?.httpStatus === 401) return { ok: false, eventId: p.outlookEventId ?? null, error: "Supabase rejected the call (401). Sign out and in again." };
    return { ok: false, eventId: p.outlookEventId ?? null, error: r?.error ? errText(r.error) : `Unexpected answer from outlook-sync: ${JSON.stringify(r).slice(0, 200)}` };
  } catch (e) {
    return { ok: false, eventId: p.outlookEventId ?? null, error: `Couldn't reach outlook-sync: ${errText(e)}` };
  }
}

/** Create or update the Outlook event for an entry. Returns the event id to store. */
export async function syncEntryToOutlook(p: OutlookEntryPayload): Promise<string | null> {
  const r = await syncEntryToOutlookDetailed(p);
  if (!r.ok && !r.skipped) console.warn("[outlook] sync failed:", r.error);
  return r.eventId; // never block saving on a sync failure
}

/**
 * Delete the Outlook event for an entry (best-effort). With the entry id, a
 * deal meeting is removed from its organiser's Outlook even when a teammate
 * deletes it — call this BEFORE deleting the row, so the function can read it.
 */
export async function deleteEntryFromOutlook(outlookEventId?: string | null, entryId?: string | null): Promise<void> {
  if (!outlookEventId) return;
  const p = { outlookEventId, ...(entryId ? { entryId } : {}) };
  try {
    // outlook-meeting cancels a meeting with invitees (instead of leaving a "Canceled:" copy
    // behind) and clears any copy left in the mailbox; outlook-sync is the fallback.
    const r = await call("delete", p, "outlook-meeting");
    if (!r || r.httpStatus || (!r.deleted && !r.skipped)) await call("delete", p);
  } catch { try { await call("delete", p); } catch { /* ignore */ } }
}

/** The addresses of my own Outlook mailbox (lower case), so I'm never invited to my own meeting. Cached per session. */
let myAddrs: Promise<string[]> | null = null;
export function myOutlookAddresses(): Promise<string[]> {
  if (!myAddrs) {
    myAddrs = call("me", {}, "outlook-meeting")
      .then((r) => (Array.isArray(r?.addresses) ? (r.addresses as string[]).map((a) => a.toLowerCase()) : []))
      .catch(() => []);
    myAddrs.then((a) => { if (!a.length) setTimeout(() => { myAddrs = null; }, 60_000); });
  }
  return myAddrs;
}

/**
 * Deal meetings that were deleted or cancelled in Outlook. The function has
 * already removed them from the CRM; this returns their ids so the page can
 * drop them too. Any problem (not deployed yet, Microsoft down…) → [] and
 * nothing changes.
 */
export async function meetingsGoneFromOutlook(entryIds: string[]): Promise<string[]> {
  if (!entryIds.length) return [];
  try {
    const r = await call("check", { entryIds });
    return Array.isArray(r?.gone) ? (r.gone as string[]) : [];
  } catch {
    return [];
  }
}

/* ===========================================================================
   Any calendar entry → its organiser's Outlook
   ---------------------------------------------------------------------------
   Reads the entry and everything it points at (type of work, client, project,
   phase and tasks, company, deal, contacts, summoned colleagues) and puts it
   in the event: a clear subject, a details table, the notes, and the people
   as attendees so Outlook invites them. Only events still to come invite
   anyone: logging yesterday's work must not email a meeting request.
   Colleagues summoned are always attendees; for a sales meeting the contacts
   picked under "Who with" are too. Client contacts on delivery work are
   listed in the body, not invited.
   =========================================================================== */
const KIND_LABEL: Record<string, string> = { teams: "Teams meeting", meet: "Google Meet", phone: "Phone call", in_person: "In person" };
const LINE_LABEL: Record<string, string> = { consultor: "Consultancy", supervision: "Project management", connector: "Connector", closure: "Project closure", sales: "Sales" };
const fullName = (r: any) => [r?.first_name, r?.last_name].filter(Boolean).join(" ") || r?.username || r?.email || "";

/** What an entry's calendar event says and who it invites (Outlook here, Google in calendarPush.ts). */
export interface EntryInvite {
  isMeeting: boolean; subject: string; details: [string, string][]; notes: string;
  attendees: { email: string; name: string }[]; online: boolean; location?: string; place: string;
  workType: string; client: string; project: string; phase: string; tasks: string;
}
export async function entryInvite(e: any, me: { id: string; email?: string | null }): Promise<EntryInvite> {
  const entryId = e.id as string;
  const ids = (v: unknown) => String(v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const isMeeting = e.kind === "meeting";
  const ownLine = e.billing_line === "closure" || e.billing_line === "sales";
  const [wt, cl, pj, co, trk, inv, mc, ct, rl] = await Promise.all([
    e.work_type_id ? supabase.from("work_types").select("name").eq("id", e.work_type_id).maybeSingle() : Promise.resolve({ data: null }),
    e.client_id ? supabase.from("clients").select("name").eq("id", e.client_id).maybeSingle() : Promise.resolve({ data: null }),
    e.project_id ? supabase.from("projects").select("*").eq("id", e.project_id).maybeSingle() : Promise.resolve({ data: null }),
    e.company_id ? supabase.from("companies").select("name").eq("id", e.company_id).maybeSingle() : Promise.resolve({ data: null }),
    e.tracking_id ? supabase.from("trackings").select("deal_name, company_id").eq("id", e.tracking_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("entry_invites").select("invitee_id, status").eq("entry_id", entryId),
    isMeeting ? supabase.from("meeting_contacts").select("contact_id").eq("meeting_id", entryId) : Promise.resolve({ data: [] }),
    e.contact_id ? supabase.from("contacts").select("id, first_name, last_name, email").eq("id", e.contact_id).maybeSingle() : Promise.resolve({ data: null }),
    // The role the time is logged on (a catalogue role); old entries only have their line.
    e.role_id && !ownLine ? supabase.from("client_roles").select("name").eq("id", e.role_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const roleLabel = ((rl as any).data?.name as string) || LINE_LABEL[e.billing_line] || "";
  const project = (pj as any).data;
  let service = "";
  if (project?.service_id || project?.project_type_id) {
    const { data: sv } = await supabase.from("services").select("name").eq("id", project.service_id ?? project.project_type_id).maybeSingle();
    service = (sv as any)?.name ?? "";
  }
  const projectName = project ? (project.name || [service || "Project", project.kickoff_date].filter(Boolean).join(" · ")) : "";
  const phases: any[] = Array.isArray(project?.phases) ? project.phases : [];
  const phaseName = phases.find((p) => p.id === e.phase_id)?.name ?? "";
  const taskSet = new Set(ids(e.task_ids));
  const tasks = phases.flatMap((p) => (p.tasks ?? []).filter((t: any) => taskSet.has(t.id)).map((t: any) => `${t.name}${p.name ? ` (${p.name})` : ""}`));
  const clientContacts = (Array.isArray(project?.contacts) ? project.contacts : []).filter((c: any) => ids(e.attendees).includes(c.id));

  let companyName = ((co as any).data?.name as string) ?? "";
  const dealName = ((trk as any).data?.deal_name as string) ?? "";
  if (!companyName && (trk as any).data?.company_id) {
    const { data: c2 } = await supabase.from("companies").select("name").eq("id", (trk as any).data.company_id).maybeSingle();
    companyName = (c2 as any)?.name ?? "";
  }

  // People: summoned colleagues, and for a meeting the contacts it is with.
  const invitedIds = (((inv as any).data ?? []) as any[]).filter((i) => i.status !== "declined").map((i) => i.invitee_id);
  const contactIds = (((mc as any).data ?? []) as any[]).map((m) => m.contact_id);
  const [{ data: profs }, { data: cons }] = await Promise.all([
    invitedIds.length ? supabase.from("profiles").select("id, first_name, last_name, username, email").in("id", invitedIds) : Promise.resolve({ data: [] }),
    contactIds.length ? supabase.from("contacts").select("id, first_name, last_name, email").in("id", contactIds) : Promise.resolve({ data: [] }),
  ]);
  const colleagues = ((profs ?? []) as any[]).filter((r) => r.id !== me.id).map((r) => ({ email: r.email as string, name: fullName(r) }));
  const contacts = ((cons ?? []) as any[]).map((r) => ({ email: r.email as string, name: fullName(r) }));
  const linkedContact = (ct as any).data ? { email: (ct as any).data.email, name: fullName((ct as any).data) } : null;

  const end = new Date(`${e.entry_date}T${String(Math.floor(e.end_min / 60)).padStart(2, "0")}:${String(e.end_min % 60).padStart(2, "0")}:00`);
  const upcoming = end.getTime() > Date.now();
  const attendees = upcoming
    ? [
        ...colleagues,
        ...(isMeeting ? contacts : []),
        // Client people picked on a consultancy entry are invited too.
        ...clientContacts.map((c: any) => ({ email: String(c.email ?? "").trim(), name: c.name || c.email })),
      ].filter((a) => a.email && a.email.toLowerCase() !== (me.email ?? "").toLowerCase())
    : [];

  const wtName = ((wt as any).data?.name as string) ?? "";
  const clientName = ((cl as any).data?.name as string) ?? "";
  const how = KIND_LABEL[e.meeting_kind ?? ""] ?? "";
  const unit = e.billing_line === "sales" ? "" : `${Number(e.billable) || 0}`;
  const details: [string, string][] = isMeeting
    ? [
        ["Meeting", how],
        ["Company", companyName],
        ["Deal", dealName && dealName !== companyName ? dealName : ""],
        ["With", contacts.map((c) => c.name).join(", ")],
        ["Team", colleagues.map((c) => c.name).join(", ")],
      ]
    : [
        ["Type of work", wtName],
        ["How", how],
        ["Client", clientName || companyName],
        ["Project", projectName],
        ["Phase", phaseName],
        ["Tasks", tasks.join("\n")],
        ["Role", roleLabel],
        ["Billable", e.client_id && unit !== "0" ? unit : ""],
        ["Client people", clientContacts.map((c: any) => c.name).filter(Boolean).join(", ")],
        ["Contact", linkedContact?.name ?? ""],
        ["Team", colleagues.map((c) => c.name).join(", ")],
        ["Status", e.billing_line === "sales" ? "" : e.status === "confirmed" ? "Took place" : e.status === "cancelled" ? "Did not take place" : ""],
      ];
  // what the person chose to leave out of the invite everyone sees (115_invite_bill_mode.sql); by default, what is billed
  const hide = new Set<string>(Array.isArray(e.outlook_hide) ? e.outlook_hide : ["billable"]);
  const KEY: Record<string, string> = { "Type of work": "work_type", How: "how", Meeting: "how", Client: "client", Company: "client", Project: "project", Phase: "phase", Tasks: "tasks", Role: "role", Billable: "billable", "Client people": "client_people", Contact: "contact", Team: "team", With: "with", Deal: "deal", Status: "status" };
  // The calendar event (Outlook / Google) carries your notes and nothing else: no summary of the entry's settings.
  // (`details` is kept, empty, for the callers; `hide` / KEY stay for older entries' saved choice and are not used.)
  void hide; void KEY; void details;
  const shown: [string, string][] = [];
  const notesOut = String(e.notes ?? "").trim();
  const subject = isMeeting
    ? [companyName || contacts[0]?.name, e.name || e.title].filter(Boolean).join(" · ") || "Meeting"
    : [e.status === "cancelled" ? "Cancelled:" : "", [clientName || companyName, e.name || e.title || wtName || "Work"].filter(Boolean).join(" · ")].filter(Boolean).join(" ");

  return {
    isMeeting, subject, details: shown, notes: notesOut, attendees,
    online: e.meeting_kind === "teams" || e.meeting_kind === "meet",
    location: e.meeting_kind === "in_person" ? (companyName || clientName || undefined) : undefined,
    place: companyName || clientName,
    // empty on purpose: outlook-sync builds a summary table from these when no details are given
    workType: "", client: "", project: "", phase: "", tasks: "",
  };
}

export async function syncCalendarEntry(entryId: string): Promise<OutlookSyncResult> {
  try {
    const [{ data: auth }, { data: row }] = await Promise.all([
      supabase.auth.getUser(),
      supabase.from("calendar_entries").select("*").eq("id", entryId).maybeSingle(),
    ]);
    const e = row as any;
    const me = auth?.user;
    if (!e || !me) return { ok: false, eventId: null, error: "Entry not found" };
    // Logged from an Outlook event (73_outlook_events.sql): that event stays as it is in Outlook.
    if (e.outlook_source_id) return { ok: true, skipped: true, eventId: null };
    // The function writes to the signed-in user's own calendar.
    if (e.user_id !== me.id) return { ok: false, skipped: true, eventId: e.outlook_event_id ?? null };
    // the same time on another role (SQL 152): its entry is the one in the calendar
    if (e.split_of) return { ok: true, skipped: true, eventId: null };
    // left out of Outlook for this entry (SQL 152): an event it had goes
    if (e.calendars && e.calendars.outlook === false) {
      if (e.outlook_event_id) {
        await deleteEntryFromOutlook(e.outlook_event_id, entryId).catch(() => {});
        await supabase.from("calendar_entries").update({ outlook_event_id: null }).eq("id", entryId);
      }
      return { ok: true, skipped: true, eventId: null };
    }

    const inv = await entryInvite(e, me);
    // Google Meet (calendarPush.ts): the Google calendar sends the invites and holds the call, Outlook only keeps the time
    const meet = e.meeting_kind === "meet";
    const r = await syncEntryToOutlookDetailed({
      outlookEventId: e.outlook_event_id ?? null,
      date: e.entry_date,
      startMin: e.start_min,
      endMin: e.end_min,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      kind: inv.isMeeting ? "meeting" : undefined,
      recreate: true,
      subject: inv.subject,
      details: inv.details,
      description: inv.notes,
      notes: inv.notes,
      attendees: meet ? [] : inv.attendees,
      online: e.meeting_kind === "teams",
      location: inv.location,
      // older outlook-sync reads these
      workType: inv.workType, client: inv.client, project: inv.project, phase: inv.phase, tasks: inv.tasks,
    });
    if (r.ok && r.eventId && r.eventId !== e.outlook_event_id) {
      await supabase.from("calendar_entries").update({ outlook_event_id: r.eventId }).eq("id", entryId);
    }
    if (!r.ok && !r.skipped) console.warn("[outlook] entry", entryId, "not synced:", r.error);
    return r;
  } catch (err: any) {
    return { ok: false, eventId: null, error: err?.message ?? String(err) };
  }
}

/** Remove an entry's Outlook event, reading its id first. Call before deleting the row. */
export async function unsyncCalendarEntry(entryId: string): Promise<void> {
  const { data } = await supabase.from("calendar_entries").select("outlook_event_id").eq("id", entryId).maybeSingle();
  const ev = (data as any)?.outlook_event_id ?? null;
  if (ev) await Promise.race([deleteEntryFromOutlook(ev, entryId), new Promise((r) => setTimeout(r, 8000))]);
}

/* ---------- E-mail through Outlook (Microsoft Graph, via the outlook-sync function) ---------- */
/** One e-mail to send. `from` = a shared / department mailbox the user may send as (empty = the user's own). */
export interface OutlookMail {
  to: string[]; cc?: string[]; bcc?: string[];
  subject: string; html: string;
  from?: string | null; replyTo?: string | null;
  /** Free tag stored with the send (e.g. "campaign:<id>", "ticket:<id>"). */
  ref?: string | null;
}
export interface OutlookMailResult {
  ok: boolean; error: string | null; messageId?: string | null;
  /** Microsoft is throttling: wait this many seconds before the next send (about 30 mails / minute / mailbox). */
  retryAfter?: number;
  /** The Outlook connection has no mail permission yet: connect again "with mail". */
  needsMailPermission?: boolean;
}
/** Sends one e-mail through the user's Outlook connection (outlook-sync › mail_send). */
export async function sendOutlookMail(m: OutlookMail): Promise<OutlookMailResult> {
  try {
    const r = await call("mail_send", m);
    if (r?.error) {
      const e = String(r.error);
      if (e === "mail_scope_missing") return { ok: false, error: "Your Outlook connection can't send mail yet: connect it again with mail.", needsMailPermission: true };
      if (e === "throttled") return { ok: false, error: "Outlook is limiting sends; trying again shortly.", retryAfter: Number(r.retryAfter) || 30 };
      return { ok: false, error: e };
    }
    return { ok: true, error: null, messageId: r?.messageId ?? null };
  } catch (e: any) { return { ok: false, error: e?.message ?? "Could not send." }; }
}

export interface FoundSignature { html: string; text: string; sentAt: string | null }
/** The signatures at the end of the e-mails you sent lately (Outlook keeps them nowhere else Graph can read). */
export async function findOutlookSignatures(): Promise<{ signatures: FoundSignature[]; error: string | null; needsMailPermission?: boolean }> {
  try {
    const r = await call("mail_signatures");
    if (r?.error) {
      const e = String(r.error);
      if (e === "mail_scope_missing") return { signatures: [], error: "Your Outlook connection can't read mail yet: connect it again with mail.", needsMailPermission: true };
      if (e === "Unknown action") return { signatures: [], error: "Bringing signatures from Outlook needs the latest outlook-sync function (deploy it once)." };
      return { signatures: [], error: e };
    }
    return { signatures: Array.isArray(r?.signatures) ? r.signatures : [], error: null };
  } catch (e: any) { return { signatures: [], error: e?.message ?? "Could not read Outlook." }; }
}

export interface OutlookMailStatus { connected: boolean; mail: boolean; email: string | null; needsSql?: boolean }
/** Is Outlook connected, and with mail? */
export async function outlookMailStatus(): Promise<OutlookMailStatus> {
  try {
    const r = await call("mail_status");
    if (r?.error) return { connected: false, mail: false, email: null };
    return { connected: !!r.connected, mail: !!r.mail, email: r.email ?? null, needsSql: !!r.needsSql };
  } catch { return { connected: false, mail: false, email: null }; }
}
export interface MailSyncResult { read?: number; stored?: number; threaded?: number; created?: number; ignored?: number; inbox?: number; unknown?: number; errors?: string[]; skipped?: string; note?: string; error?: string }
/** Reads new mail of the desk's mailboxes into the ticket desk (threads, rules, Inbox). */
export async function syncTicketMail(): Promise<MailSyncResult> {
  try { return (await call("mail_sync")) as MailSyncResult; } catch (e: any) { return { error: e?.message ?? "Sync failed." }; }
}
/** One attachment of a received e-mail, as a Blob to download. */
export async function fetchMailAttachment(messageId: string, attachmentId: string): Promise<{ blob: Blob; name: string } | { error: string }> {
  try {
    const r = await call("mail_attachment", { messageId, attachmentId });
    if (r?.error) return { error: String(r.error) };
    const bin = atob(String(r.contentBytes ?? ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { blob: new Blob([bytes], { type: r.contentType || "application/octet-stream" }), name: r.name || "attachment" };
  } catch (e: any) { return { error: e?.message ?? "Could not download." }; }
}


/* ===========================================================================
   Reading the user's own Outlook calendar (outlook-sync › events)
   ---------------------------------------------------------------------------
   Shown read-only on the calendars (grey blocks) and on the home page; one
   click logs an event as an entry (calendar_entries.outlook_source_id points
   back at it, so it isn't shown twice). Events the CRM put in Outlook itself
   are left out by the function.
   =========================================================================== */
export interface OutlookEvent {
  id: string; subject: string;
  /** UTC ISO instants */
  start: string; end: string;
  allDay: boolean;
  showAs: "free" | "tentative" | "busy" | "oof" | "workingElsewhere" | "unknown" | string;
  location: string | null; organizer: string | null; isOrganizer: boolean;
  online: boolean; joinUrl: string | null; webLink: string | null;
  preview: string; attendees: number; private: boolean; recurring: boolean;
  /** Where it comes from: Outlook (unset) or a connected Google Calendar (api/googleCalendar.ts). */
  src?: "google";
  /** Google: the account's address. */
  account?: string;
  /** Google: the connected account's id (its token answers the invitation). */
  accountId?: string;
  /** My answer to the invitation: accepted / tentative / declined / none (not answered yet). */
  response?: "accepted" | "tentative" | "declined" | "none";
  /** An invitation I can answer (I'm a guest, not the organiser). */
  canRespond?: boolean;
}
export type EventAnswer = "accepted" | "tentative" | "declined";
/** Answer an Outlook invitation (Yes / Maybe / No); the organiser is told when they asked for answers. */
export async function respondOutlookEvent(id: string, answer: EventAnswer): Promise<string | null> {
  try {
    const r = await call("respond", { id, answer });
    if (r?.ok) { olCache.clear(); return null; }
    if (r?.error === "Unknown action") return "Deploy the latest outlook-sync function to answer invitations from here.";
    if (r?.httpStatus === 404) return "Outlook can't find this event any more.";
    return errText(r?.error ?? "Outlook didn't take the answer.");
  } catch (e) { return errText(e); }
}
/** The video-call link in free text (a location, a description): Google Meet, Zoom, Teams, Webex, Whereby, Jitsi. */
const CALL_RE = /https?:\/\/(?:meet\.google\.com\/[a-z0-9-]+|[\w.-]*zoom\.us\/(?:j|my|w)\/[^\s"'<>)]+|teams\.microsoft\.com\/l\/meetup-join\/[^\s"'<>)]+|teams\.live\.com\/meet\/[^\s"'<>)]+|[\w.-]+\.webex\.com\/[^\s"'<>)]+|whereby\.com\/[^\s"'<>)]+|meet\.jit\.si\/[^\s"'<>)]+)/i;
export function callLinkIn(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) { const m = t ? CALL_RE.exec(t.replace(/&amp;/g, "&")) : null; if (m) return m[0].replace(/[.,;]+$/, ""); }
  return null;
}
/** What a join link opens, for its button: "Google Meet", "Zoom", "Teams"… */
export function callName(url: string): { name: string; color: string } {
  const u = url.toLowerCase();
  if (u.includes("meet.google.com")) return { name: "Google Meet", color: "#1a73e8" };
  if (u.includes("zoom.us")) return { name: "Zoom", color: "#0b5cff" };
  if (u.includes("teams.microsoft.com") || u.includes("teams.live.com")) return { name: "Teams", color: "#5b5fc7" };
  if (u.includes("webex.com")) return { name: "Webex", color: "#07a36b" };
  return { name: "the call", color: "#0c875f" };
}
/** The desktop app's address for a call link (Teams, Zoom), or null when it only opens in the browser. */
export function callAppLink(url: string): { app: "teams" | "zoom"; href: string } | null {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    if ((h === "teams.microsoft.com" || h.endsWith(".teams.microsoft.com")) && u.pathname.startsWith("/l/")) return { app: "teams", href: `msteams:${u.pathname}${u.search}${u.hash}` };
    if (h === "teams.live.com" && u.pathname.startsWith("/meet/")) return { app: "teams", href: `msteams://teams.live.com${u.pathname}${u.search}` };
    const z = /^\/(?:j|w)\/(\d{8,12})/.exec(u.pathname);
    if ((h === "zoom.us" || h.endsWith(".zoom.us")) && z) {
      const q = new URLSearchParams({ action: "join", confno: z[1] });
      const pwd = u.searchParams.get("pwd"); if (pwd) q.set("pwd", pwd);
      return { app: "zoom", href: `zoommtg://zoom.us/join?${q}` };
    }
  } catch { /* not a URL */ }
  return null;
}
const APP_KEY = "next.callApp";
const appMemo = (): Record<string, { ok: boolean; at: number }> => { try { return JSON.parse(localStorage.getItem(APP_KEY) || "{}") || {}; } catch { return {}; } };
const appRemember = (app: string, ok: boolean) => { try { localStorage.setItem(APP_KEY, JSON.stringify({ ...appMemo(), [app]: { ok, at: Date.now() } })); } catch { /* private window */ } };
/**
 * Join a call in its desktop app when it's installed (Teams, Zoom), else in the browser.
 * Tries the app's link; if the page doesn't lose focus within ~1.2 s (no app answered), opens the web link in a
 * new tab. A computer found without the app goes straight to the browser for a week, then the app is tried again.
 * Returns false when the caller should just follow the web link itself (no app for this kind of call).
 */
export function openCall(url: string): boolean {
  const a = callAppLink(url);
  if (!a || typeof window === "undefined") return false;
  const m = appMemo()[a.app];
  if (m && !m.ok && Date.now() - m.at < 7 * 86400_000) return false;
  let left = false;
  const gone = () => { left = true; };
  const vis = () => { if (document.visibilityState === "hidden") left = true; };
  window.addEventListener("blur", gone);
  document.addEventListener("visibilitychange", vis);
  // Firefox shows an error page for a scheme nobody handles: try it in a hidden frame there
  if (/firefox/i.test(navigator.userAgent)) {
    const f = document.createElement("iframe");
    f.style.display = "none"; f.src = a.href; document.body.appendChild(f);
    setTimeout(() => f.remove(), 3000);
  } else {
    window.location.href = a.href;
  }
  setTimeout(() => {
    window.removeEventListener("blur", gone);
    document.removeEventListener("visibilitychange", vis);
    appRemember(a.app, left);
    if (!left) window.open(url, "_blank", "noopener,noreferrer");
  }, 1200);
  return true;
}
/** Where an event is, unless that's only a link (the call link goes on the Join button instead). */
export const placeOf = (ev: { location: string | null }) => {
  const l = ev.location?.trim();
  if (!l || /^https?:\/\/\S+$/i.test(l)) return null;
  // "Reunión de Microsoft Teams", "Microsoft Teams Meeting", "Google Meet"…: the Join button already says it
  if (/^(?:(?:reuni[oó]n de |microsoft )?(?:microsoft )?teams(?: meeting|-besprechung|-vergadering)?|microsoft teams meeting|reuni[oó]n de microsoft teams|google meet|zoom(?: meeting)?)$/i.test(l)) return null;
  return l;
};
/** An event's text without the call's boilerplate (Teams / Zoom / Meet invitations), links and rules. */
export function cleanPreview(t: string | null | undefined): string {
  let s = String(t ?? "").replace(/\r/g, "");
  const cut = s.search(/_{5,}|-{8,}|reuni[oó]n de microsoft teams|microsoft teams(?: meeting|-besprechung|-vergadering)|join zoom meeting|unirse a la reuni[oó]n de zoom|(?:join|unirse|participar) (?:with|con) google meet|[uú]nase a la reuni[oó]n|join the meeting now|join on your computer/i);
  if (cut >= 0) s = s.slice(0, cut);
  return s.replace(/https?:\/\/\S+/g, "").replace(/[ \t\u00a0]+/g, " ").replace(/\s*\n\s*/g, "\n").replace(/\n{2,}/g, "\n").trim();
}
export interface OutlookEventsResult { connected: boolean; events: OutlookEvent[]; error?: string }
/** Fired when someone logs an Outlook event (or wants the calendars re-read). */
export const OUTLOOK_EVENTS_EVENT = "next:outlook-events";
export const OUTLOOK_EVENTS_SQL = "Run 73_outlook_events.sql in Supabase to link entries to Outlook events.";
const olCache = new Map<string, { at: number; p: Promise<OutlookEventsResult> }>();
const OL_TTL = 3 * 60000;
/** The user's Outlook events from `from` to `to` (cached for a few minutes). */
export function fetchOutlookEvents(from: Date, to: Date, fresh = false): Promise<OutlookEventsResult> {
  const key = `${from.toISOString()}|${to.toISOString()}`;
  const hit = olCache.get(key);
  if (hit && !fresh && Date.now() - hit.at < OL_TTL) return hit.p;
  const p = (async (): Promise<OutlookEventsResult> => {
    try {
      const r = await call("events", { from: from.toISOString(), to: to.toISOString() });
      if (r?.httpStatus === 404) return { connected: true, events: [], error: "The outlook-sync function isn't deployed yet." };
      if (r?.error === "Unknown action") return { connected: true, events: [], error: "Deploy the latest outlook-sync function to read Outlook events." };
      if (r?.error && !Array.isArray(r?.events)) return { connected: r?.connected !== false, events: [], error: errText(r.error) };
      return { connected: r?.connected !== false, events: Array.isArray(r?.events) ? (r.events as OutlookEvent[]).filter((e) => e?.id && e.start && e.end).map((e) => (e.joinUrl ? e : { ...e, joinUrl: callLinkIn(e.location, e.preview) })) : [], error: r?.error ? errText(r.error) : undefined };
    } catch (e) {
      return { connected: true, events: [], error: errText(e) };
    }
  })();
  olCache.set(key, { at: Date.now(), p });
  p.then((r) => { if (r.error) olCache.delete(key); }).catch(() => olCache.delete(key));
  return p;
}
/** Outlook events of a window, re-read when asked (OUTLOOK_EVENTS_EVENT) or when the connection changes. */
export function useOutlookEvents(from: Date, to: Date, enabled = true): OutlookEventsResult & { loading: boolean; reload: () => void } {
  const [st, setSt] = useState<OutlookEventsResult & { loading: boolean }>({ connected: true, events: [], loading: enabled });
  const [tick, setTick] = useState(0);
  const fromKey = from.getTime(), toKey = to.getTime();
  const reload = useCallback(() => { olCache.clear(); setTick((t) => t + 1); }, []);
  useEffect(() => {
    if (!enabled) { setSt((s) => ({ ...s, loading: false })); return; }
    let alive = true;
    setSt((s) => ({ ...s, loading: true }));
    fetchOutlookEvents(new Date(fromKey), new Date(toKey), tick > 0).then((r) => { if (alive) setSt({ ...r, loading: false }); });
    return () => { alive = false; };
  }, [fromKey, toKey, enabled, tick]);
  useEffect(() => {
    const f = () => reload();
    window.addEventListener(OUTLOOK_EVENTS_EVENT, f);
    window.addEventListener(OUTLOOK_CONNECTION_EVENT, f);
    return () => { window.removeEventListener(OUTLOOK_EVENTS_EVENT, f); window.removeEventListener(OUTLOOK_CONNECTION_EVENT, f); };
  }, [reload]);
  return { ...st, reload };
}
const localMidnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** An all-day event's day boundary: Outlook gives midnight in the event's zone, read back in UTC — round to the nearest day. */
const allDayEdge = (iso: string) => {
  const d = new Date(iso);
  const utcDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  if (d.getUTCHours() >= 12) utcDay.setUTCDate(utcDay.getUTCDate() + 1);
  return new Date(utcDay.getUTCFullYear(), utcDay.getUTCMonth(), utcDay.getUTCDate());
};
/**
 * Where an event falls on one local day: "allday", minutes after midnight (start / end,
 * clipped to that day), or null when it isn't on that day.
 */
export function outlookOnDay(e: OutlookEvent, day: Date): "allday" | { startMin: number; endMin: number } | null {
  const d0 = localMidnight(day), d1 = new Date(d0); d1.setDate(d1.getDate() + 1);
  if (e.allDay) {
    const s = allDayEdge(e.start), en = allDayEdge(e.end);
    return d0 >= s && d0 < (en > s ? en : new Date(s.getTime() + 86400000)) ? "allday" : null;
  }
  const s = new Date(e.start), en = new Date(e.end);
  if (!(en > d0) || !(s < d1)) return null;
  const a = s < d0 ? d0 : s, b = en > d1 ? d1 : en;
  const startMin = Math.round((a.getTime() - d0.getTime()) / 60000);
  const endMin = Math.max(startMin + 15, Math.round((b.getTime() - d0.getTime()) / 60000));
  return { startMin, endMin: Math.min(1440, endMin) };
}
/** "09:30" in local time. */
export const outlookTime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
/**
 * The events still to show: not logged already (an entry points at them) and not the same slot as
 * one of your entries (the CRM's own events, or something you logged by hand).
 */
export function outlookNotLogged(events: OutlookEvent[], entries: { date: Date; startMin: number; endMin: number; outlookEventId?: string | null; outlookSourceId?: string | null }[]): OutlookEvent[] {
  const linked = new Set(entries.flatMap((x) => [x.outlookEventId, x.outlookSourceId]).filter(Boolean) as string[]);
  return events.filter((ev) => {
    if (linked.has(ev.id)) return false;
    if (ev.allDay) return true;
    const s = new Date(ev.start);
    const on = outlookOnDay(ev, s);
    if (!on || on === "allday") return true;
    return !entries.some((x) => localMidnight(x.date).getTime() === localMidnight(s).getTime()
      && Math.abs(x.startMin - on.startMin) <= 5 && Math.abs(x.endMin - on.endMin) <= 5);
  });
}
