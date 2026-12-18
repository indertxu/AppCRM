/* eslint-disable @typescript-eslint/no-explicit-any */
/* =====================================================================
   Customer success › Automatic e-mails › Campaigns & sequences, in the modern look
   (light canvas, white cards with big radii, a deep pine and a neon lime figure,
   icons in circles) — and the report of each one: how many got it, opened it,
   clicked, replied, when, who, per client, per version, per e-mail.
   Reads cs_email_log (88_cs_followups.sql + 114_cs_flows.sql: opened_at, opens,
   clicked_at, clicks, replied_at, variant, node).
   ===================================================================== */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../components/api/supabase";
import { ColumnHead } from "../../framework/ColumnHead";
import { applyView, emptyView, type FField, type FView } from "../companies/CompaniesPage";
import { LANES, flowOf, flowDays, dayFmt, type CsFlowNode } from "./CsFlow";
import JourneyRoad, { type JrStop } from "../../framework/JourneyRoad";
import { downloadBlob, tableToXlsx, type ExportCell } from "../../framework/exportFile";
import type { CsMailLog, CsRun, CsSequence, CsTemplate } from "./useClientsData";
import { CsAudienceMaker, type CsAudienceRec } from "./CsAudiences";
import "./CsCampaigns.css";

const P: Record<string, string> = {
  send: "M22 2 11 13M22 2l-7 20-4-9-9-4z",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6",
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  click: "M9 9l5 12 1.8-5.2L21 14zM7.2 2.2 8 5.1M5.1 8l-2.9-.8M14 4.1 12 6.2M6.2 12l-2.1 2",
  reply: "M9 17l-5-5 5-5M4 12h11a5 5 0 0 1 5 5v2",
  alert: "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  repeat: "m17 1 4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3",
  trash: "M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  x: "M6 6l12 12M18 6L6 18",
  arrow: "M5 12h14M13 6l6 6-6 6",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  down: "M12 3v12M6 11l6 6 6-6M4 21h16",
  refresh: "M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
  layers: "M12 2 2 7l10 5 10-5zM2 17l10 5 10-5M2 12l10 5 10-5",
  check: "M20 6 9 17l-5-5",
  play: "M5 3l14 9-14 9z",
  map: "M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14",
  flag: "M5 22V4M5 4h11l-2 4 2 4H5",
  task: "M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9",
  building: "M3 21h18M5 21V7l7-4 7 4v14M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1",
};
const Ico = ({ n, s = 16 }: { n: keyof typeof P; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>
);

/** a card's head, as in the client pop-up (cw-sh): an icon in a tinted circle, the title, a line under it, tools on the right */
function Sh({ icon, tone, title, sub, children }: { icon: keyof typeof P; tone: string; title: string; sub?: ReactNode; children?: ReactNode }) {
  return <header className="cw-sh"><span className="cw-sh-ico" data-tone={tone}><Ico n={icon} s={16} /></span><div className="cw-sh-t"><h3>{title}</h3>{sub && <small>{sub}</small>}</div>{children && <div className="cw-sh-tools">{children}</div>}</header>;
}

export interface CcClient { id: string; name: string; contacts: { name?: string; email?: string }[] }
/** an automatic reply's subject (as cs_auto_subject in 163_cs_mail_signals.sql) */
const AUTO_SUBJ_RX = new RegExp("^\\W*(automatic reply|auto(matic)?[ -]?(reply|response|answer|antwort|respuesta|resposta)|autoreply|autoresponder|out of (the )?office|ooo\\b|away from (the |my )?(office|desk)"
  + "|respuesta autom[aá]tica|fuera de (la )?oficina|rechazado \\(ausente\\)|declined \\(away\\)|resposta autom[aá]tica|r[ée]ponse automatique|automatische antwort|risposta automatica|automatisch antwoord"
  + "|(absence|absent|ausente|ausencia|assente|afwezig|abwesend)\\s*[:(\\[-])", "i");
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const ms = (d: string | null | undefined) => (d ? new Date(d).getTime() : NaN);
const dShort = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—");
const dTime = (d: string | null | undefined) => (d ? new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "");
const dFull = (d: string | null | undefined) => (d ? `${new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} · ${dTime(d)}` : "—");
/** how long after it went out: "4 min", "2 h", "3 d" */
const after = (a: string | null | undefined, b: string | null | undefined) => {
  const m = (ms(b) - ms(a)) / 60000;
  if (!Number.isFinite(m) || m < 0) return "";
  return m < 1 ? "< 1 min" : m < 60 ? `${Math.round(m)} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};
/** an open in the first minute (or a click at the very moment it opened): most often a mail filter checking the e-mail, not a person */
export const ccAuto = (l: CsMailLog) => !!l.opened_at && (ms(l.opened_at) - ms(l.sent_at) < 60_000 || (!!l.clicked_at && Math.abs(ms(l.clicked_at) - ms(l.opened_at)) < 1500 && ms(l.opened_at) - ms(l.sent_at) < 5 * 60_000));

/** what came back that wasn't the client (163_cs_mail_signals.sql) */
type Lg = CsMailLog & { auto_reply_at?: string | null; auto_kind?: string | null; bounced_at?: string | null };
type Stage = "failed" | "skipped" | "replied" | "clicked" | "opened" | "sent";
const stageOf = (l: CsMailLog, noAuto: boolean): Stage => {
  if (l.status === "failed") return "failed";
  if (l.status === "skipped") return "skipped";
  if (l.replied_at) return "replied";
  const bot = noAuto && ccAuto(l);
  if (l.clicked_at && !bot) return "clicked";
  if (l.opened_at && !bot) return "opened";
  return "sent";
};
const STAGE_LABEL: Record<Stage, string> = { failed: "Failed", skipped: "Skipped", replied: "Replied", clicked: "Clicked", opened: "Opened", sent: "Not opened" };

interface Stats { sent: number; opened: number; clicked: number; replied: number; failed: number; skipped: number; auto: number }
function statsOf(rows: CsMailLog[], noAuto = false): Stats {
  const s: Stats = { sent: 0, opened: 0, clicked: 0, replied: 0, failed: 0, skipped: 0, auto: 0 };
  for (const l of rows) {
    if (l.status === "failed") { s.failed++; continue; }
    if (l.status === "skipped") { s.skipped++; continue; }
    if (l.status !== "sent") continue;
    s.sent++;
    const bot = ccAuto(l);
    if (bot) s.auto++;
    const st = stageOf(l, noAuto);
    if (st === "replied" || st === "clicked" || st === "opened") s.opened++;
    if (st === "replied" ? !!l.clicked_at && !(noAuto && bot) : st === "clicked") s.clicked++;
    if (st === "replied") s.replied++;
  }
  return s;
}

/* =====================================================================
   The board: figures for the last 30 days, then one card per campaign / sequence
   ===================================================================== */
export function CsCampaignBoard({ sequences, runs, log, templates, clients, peopleName, audience, reach, sending, kind, setKind,
  onEdit, onSend, onCopy, onDelete, onToggle, onOpenClient, empty, search = "", hideKinds = false, layout = "cards", onAudience, onAgain }: {
  sequences: CsSequence[]; runs: CsRun[]; log: CsMailLog[]; templates: CsTemplate[]; clients: CcClient[];
  peopleName: (id: string | null | undefined) => string;
  audience: (q: CsSequence) => string; reach: (q: CsSequence) => { clients: number; people: number };
  sending: string | null; kind: "all" | "campaign" | "sequence"; setKind: (k: "all" | "campaign" | "sequence") => void;
  onEdit: (q: CsSequence) => void; onSend: (q: CsSequence) => void; onCopy: (q: CsSequence) => void; onDelete: (q: CsSequence) => void;
  onToggle: (q: CsSequence) => void; onOpenClient: (id: string, fromReport?: boolean) => void; empty: ReactNode;
  /** The page header's search, and whether its view menu already picks campaigns / sequences (2026-11-26). */
  search?: string; hideKinds?: boolean;
  /** cards (the default) or a list — the switch in the page header (2026-11-28) */
  layout?: "cards" | "list";
  /** an audience was made in a report */
  onAudience?: (r: CsAudienceRec) => void;
  /** the report's "Send again": asks how (now, or on a new timing) */
  onAgain?: (q: CsSequence) => void;
}) {
  /** coming back from a client opened in a report (ClientsPage › openFromFollowUps): that report again, on the same view */
  const [back0] = useState<{ q: string; view?: string } | null>(() => {
    try {
      if (!sessionStorage.getItem("cs-rep-reopen")) return null;
      sessionStorage.removeItem("cs-rep-reopen");
      return JSON.parse(sessionStorage.getItem("cs-rep-back") || "null");
    } catch { return null; }
  });
  const [rep, setRep] = useState<string | null>(back0?.q ?? null);
  const since = Date.now() - 30 * 864e5;
  const recent = log.filter((l) => l.sequence_id && ms(l.sent_at) > since);
  const s30 = statsOf(recent, true);
  const clients30 = new Set(recent.filter((l) => l.status === "sent").map((l) => l.client_id)).size;
  const tplName = (id: string | null | undefined) => templates.find((t) => t.id === id)?.name ?? "—";
  const isCamp = (q: CsSequence) => q.kind === "campaign";
  const needle = search.trim().toLowerCase();
  const base = sequences.filter((q) => kind === "all" || (kind === "campaign" ? isCamp(q) : !isCamp(q)))
    .filter((q) => !needle || `${q.name ?? ""} ${audience(q)}`.toLowerCase().includes(needle))
    // what's going on first: sending, then the latest sent, then what's on, then drafts
    .map((q) => ({ q, at: Math.max(ms(q.launched_at) || 0, ...log.filter((l) => l.sequence_id === q.id).slice(0, 1).map((l) => ms(l.sent_at))) }))
    .sort((a, b) => (b.at || 0) - (a.at || 0) || String(b.q.created_at ?? "").localeCompare(String(a.q.created_at ?? "")));
  /* filtered and sorted from the column headers, like every other list (2026-11-29) */
  type BRow = { q: CsSequence; name: string; type: string; status: string; sent: number; opened: number; clicked: number; replied: number; from: string; last: string | null };
  const bRows: BRow[] = base.map(({ q, at }) => {
    const st = statsOf(log.filter((l) => l.sequence_id === q.id), true);
    const going = runs.some((r) => r.sequence_id === q.id && r.status === "active");
    const camp = isCamp(q);
    return {
      q, name: q.name || "Untitled", type: camp ? "Campaign" : "Sequence",
      status: camp ? (q.launched_at ? (going ? "Sending" : "Sent") : "Draft") : (q.active ? "On" : "Off"),
      sent: st.sent, opened: pct(st.opened, st.sent), clicked: pct(st.clicked, st.sent), replied: st.replied,
      from: q.from_address || (q.sender === "owner" ? "Each client's owner" : peopleName(q.created_by)),
      last: at ? new Date(at).toISOString() : null,
    };
  });
  const uq = (xs: string[]) => [...new Set(xs)].sort().map((v) => ({ value: v, label: v }));
  const BF: Record<string, FField<BRow>> = {
    name: { key: "name", label: "Name", group: "", type: "text", get: (r) => r.name, sort: (r) => r.name.toLowerCase() },
    type: { key: "type", label: "Type", group: "", type: "select", get: (r) => r.type, options: () => uq(bRows.map((r) => r.type)) },
    status: { key: "status", label: "Status", group: "", type: "select", get: (r) => r.status, options: () => uq(bRows.map((r) => r.status)) },
    last: { key: "last", label: "Last sent", group: "", type: "date", get: (r) => r.last },
    sent: { key: "sent", label: "Sent", group: "", type: "number", get: (r) => r.sent },
    opened: { key: "opened", label: "Opened %", group: "", type: "number", get: (r) => r.opened },
    clicked: { key: "clicked", label: "Clicked %", group: "", type: "number", get: (r) => r.clicked },
    replied: { key: "replied", label: "Replied", group: "", type: "number", get: (r) => r.replied },
    from: { key: "from", label: "From", group: "", type: "select", get: (r) => r.from, options: () => uq(bRows.map((r) => r.from)) },
  };
  const [bv, setBv] = useState<FView>(() => emptyView([]));
  const shown = applyView(bRows, Object.values(BF), bv).map((r) => r.q);
  const bFiltered = bv.conds.length > 0;
  const open = sequences.find((q) => q.id === rep) ?? null;
  const nCamp = sequences.filter(isCamp).length;
  return (
    <div className="cc">
      {sequences.length > 0 && (
        /* the same five cards as Accounts (pine, lime, then white), so the two tabs read alike */
        <section className="cx-kpis cs4-kpis csa-kpis csa-kpis-mail" aria-label="The last 30 days" style={{ ["--n" as any]: 5 }}>
          <div className="cx-kpi tone-mint csa-kpi is-sent" style={{ ["--i" as any]: 0 }}>
            <span className="cx-kpi-top"><span className="cx-kpi-ico"><Ico n="send" s={15} /></span><span className="cx-kpi-k">E-mails sent</span></span>
            <b className="cx-kpi-v">{s30.sent}</b>
            <span className="cx-kpi-sub">{`to ${clients30} client${clients30 === 1 ? "" : "s"} · last 30 days`}</span>
          </div>
          <div className="cx-kpi tone-mint csa-kpi is-opened" style={{ ["--i" as any]: 1 }}>
            <span className="cx-kpi-top"><span className="cx-kpi-ico"><Ico n="eye" s={15} /></span><span className="cx-kpi-k">Opened</span></span>
            <b className="cx-kpi-v">{pct(s30.opened, s30.sent)}%</b>
            <span className="cx-kpi-sub">{`${s30.opened} of ${s30.sent}${s30.auto ? ` · ${s30.auto} filter opens left out` : ""}`}</span>
          </div>
          <div className="cx-kpi tone-mint csa-kpi is-clicked" style={{ ["--i" as any]: 2 }}>
            <span className="cx-kpi-top"><span className="cx-kpi-ico"><Ico n="click" s={15} /></span><span className="cx-kpi-k">Clicked</span></span>
            <b className="cx-kpi-v">{pct(s30.clicked, s30.sent)}%</b>
            <span className="cx-kpi-sub">{`${s30.clicked} people clicked a link`}</span>
          </div>
          <div className="cx-kpi tone-mint csa-kpi is-replied" style={{ ["--i" as any]: 3 }}>
            <span className="cx-kpi-top"><span className="cx-kpi-ico"><Ico n="reply" s={15} /></span><span className="cx-kpi-k">Replied</span></span>
            <b className="cx-kpi-v">{s30.replied}</b>
            <span className="cx-kpi-sub">{pct(s30.replied, s30.sent)}% of e-mails sent{s30.failed ? <> · <em className="is-bad">{s30.failed} failed</em></> : ""}</span>
          </div>
          <div className="cx-kpi tone-mint csa-kpi is-live" style={{ ["--i" as any]: 4 }}>
            <span className="cx-kpi-top"><span className="cx-kpi-ico"><Ico n="clock" s={15} /></span><span className="cx-kpi-k">Running</span></span>
            <b className="cx-kpi-v">{sequences.filter((q) => q.kind !== "campaign" && q.active).length}</b>
            <span className="cx-kpi-sub">{`sequence${sequences.filter((q) => q.kind !== "campaign" && q.active).length === 1 ? "" : "s"} on · ${nCamp} campaign${nCamp === 1 ? "" : "s"}`}</span>
          </div>
        </section>
      )}
      {sequences.length > 0 && !hideKinds && (
        <div className="cc-bar">
          <div className="cc-pills" role="tablist" aria-label="Show">
            {([["all", "Everything", sequences.length], ["campaign", "Campaigns", nCamp], ["sequence", "Sequences", sequences.length - nCamp]] as const).map(([k, l, n]) => (
              <button key={k} type="button" role="tab" aria-selected={kind === k} className={kind === k ? "is-on" : ""} onClick={() => setKind(k)}>{l}<em>{n}</em></button>
            ))}
          </div>
        </div>
      )}
      {!sequences.length ? empty : (
        <div className={`cc-grid ${layout === "list" ? "is-list" : ""}`}>
          {bRows.length > 0 && (
            <div className={`cc-lh ${layout === "list" ? "" : "is-bar"}`}>
              <ColumnHead label="Campaign / sequence" view={bv} onView={setBv} rows={bRows} fields={[BF.name, BF.type, BF.status]} className="cc-th" />
              <ColumnHead label="Sent" view={bv} onView={setBv} rows={bRows} fields={[BF.sent, BF.last]} className="cc-th" />
              <ColumnHead label="Opened" view={bv} onView={setBv} rows={bRows} fields={[BF.opened]} className="cc-th" />
              <ColumnHead label="Clicked" view={bv} onView={setBv} rows={bRows} fields={[BF.clicked]} className="cc-th" />
              <ColumnHead label="Replied" view={bv} onView={setBv} rows={bRows} fields={[BF.replied]} className="cc-th" />
              <ColumnHead label="From · next" name="From" view={bv} onView={setBv} rows={bRows} fields={[BF.from]} className="cc-th is-from" />
              <span className="cc-lh-n">{bFiltered && <>{shown.length} of {bRows.length}<button type="button" onClick={() => setBv((v) => ({ ...v, conds: [] }))}>Clear</button></>}</span>
            </div>
          )}
          {!shown.length && (needle || bFiltered) && <p className="cc-none">Nothing matches{needle ? ` “${search}”` : " these filters"}.</p>}
          {shown.map((q, i) => {
            const mine = log.filter((l) => l.sequence_id === q.id);
            const st = statsOf(mine, true);
            const going = runs.filter((r) => r.sequence_id === q.id && r.status === "active");
            const camp = isCamp(q);
            const launched = camp ? !!q.launched_at : mine.length > 0;
            const r = reach(q);
            const next = going.filter((x) => x.next_at).sort((a, b) => a.next_at!.localeCompare(b.next_at!))[0];
            const status = camp
              ? (q.launched_at ? (going.length ? { t: "Sending", c: "is-going" } : { t: `Sent ${dShort(q.launched_at)}`, c: "is-sent" }) : { t: "Draft", c: "is-draft" })
              : (q.active ? { t: "On", c: "is-on" } : { t: "Off", c: "is-off" });
            const from = q.from_address || (q.sender === "owner" ? "each client's owner" : peopleName(q.created_by));
            return (
              <article key={q.id} className={`cc-card is-live ${launched ? "" : "is-draft"}`} style={{ ["--i" as any]: i }} title={launched ? "Open the report" : "Open it"}
                onClick={(e) => { if (!(e.target as Element).closest("button")) { if (launched) setRep(q.id); else onEdit(q); } }}>
                <header className="cc-card-h">
                  <span className={`cc-ico ${camp ? "is-camp" : ""}`}><Ico n={camp ? "send" : "repeat"} s={17} /></span>
                  <div className="cc-card-t">
                    <b title={q.name}>{q.name || "Untitled"}</b>
                    <i>{`${camp ? "One-time campaign" : "Sequence"} · ${audience(q)}`}</i>
                  </div>
                  {camp ? <span className={`cc-st ${status.c}`}>{status.c === "is-going" && <span className="cc-pulse" />}{status.t}</span>
                    : <button type="button" role="switch" aria-checked={q.active} className={`cc-sw ${q.active ? "is-on" : ""}`} onClick={() => onToggle(q)}><i />{q.active ? "On" : "Off"}</button>}
                </header>
                {launched ? (
                  <div className="cc-funnel" aria-label="How it's going">
                    {([["Sent", st.sent, 100, "send"], ["Opened", st.opened, pct(st.opened, st.sent), "eye"], ["Clicked", st.clicked, pct(st.clicked, st.sent), "click"], ["Replied", st.replied, pct(st.replied, st.sent), "reply"]] as const).map(([l, n, p, ic], k) => (
                      <div key={l} className={`cc-fu is-${k}`}>
                        <span className="cc-fu-k"><Ico n={ic} s={12} />{l}</span>
                        <b>{k === 0 ? n : `${p}%`}</b>
                        <span className="cc-fu-bar"><i style={{ width: `${k === 0 ? (st.sent ? 100 : 0) : p}%` }} /></span>
                        <small>{k === 0 ? (st.failed ? `${st.failed} failed` : going.length ? `${going.length} to go` : "delivered") : `${n} of ${st.sent}`}</small>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="cc-plan">
                    <span><b>{r.clients}</b><i>client{r.clients === 1 ? "" : "s"}</i></span>
                    <span><b>{r.people}</b><i>{r.people === 1 ? "person" : "people"}</i></span>
                    <span className="is-wide"><b title={tplName(q.steps[0]?.template_id)}>{tplName(q.steps[0]?.template_id)}</b><i>{q.steps.length > 1 ? `+ ${q.steps.length - 1} more e-mail${q.steps.length === 2 ? "" : "s"}` : "the e-mail"}</i></span>
                  </div>
                )}
                <div className="cc-notes">
                  <p className="cc-note" title={`From ${from}`}><Ico n="mail" s={12} /><span>From {from} · to {q.recipients === "all" ? "every contact" : q.recipients === "billing" ? "the billing contact" : "the main contact"}</span></p>
                  {!camp && launched && (
                    <p className="cc-note"><Ico n="clock" s={12} /><span>{q.active ? (next?.next_at ? `Next e-mail ${dShort(next.next_at)} · ${going.length} client${going.length === 1 ? "" : "s"} in it` : `${going.length} client${going.length === 1 ? "" : "s"} in it`) : "Switched off — no more e-mails go out"}</span></p>
                  )}
                </div>
                <footer className="cc-card-f">
                  <span className="cc-sp" />
                  <button type="button" className="cc-rb" title={camp && q.launched_at ? "Copy, to send it again" : "Copy"} aria-label="Copy" onClick={() => onCopy(q)}><Ico n="repeat" s={14} /></button>
                  <button type="button" className="cc-rb" title="Delete" aria-label="Delete" onClick={() => onDelete(q)}><Ico n="trash" s={14} /></button>
                  <button type="button" className="cc-pill" onClick={() => onEdit(q)}><Ico n={camp && q.launched_at ? "eye" : "edit"} s={13} />{camp && q.launched_at ? "Settings" : "Edit"}</button>
                  {launched ? <button type="button" className="cc-pill is-lime" onClick={() => setRep(q.id)}><Ico n="chart" s={13} />Report</button>
                    : camp ? <button type="button" className="cc-pill is-dark" disabled={sending === q.id} onClick={() => onSend(q)}><Ico n="send" s={13} />{sending === q.id ? "Sending…" : "Send now"}</button> : null}
                </footer>
              </article>
            );
          })}
        </div>
      )}
      {open && <CsCampaignReport q={open} log={log} runs={runs} templates={templates} clients={clients} peopleName={peopleName} audience={audience(open)}
        onClose={() => setRep(null)} onEdit={() => { setRep(null); onEdit(open); }} onCopy={() => { if (onAgain) { setRep(null); onAgain(open); } else onCopy(open); }} onOpenClient={(id) => { setRep(null); onOpenClient(id, true); }}
        startView={back0?.q === open.id ? back0.view : undefined} onAudience={onAudience} />}
    </div>
  );
}

/* =====================================================================
   Where the campaign is today: day N of M, the phase it's in, what comes next,
   and every step on a time line — when it was planned and when it really went out.
   clockOf() works it out; <ClockLine> draws the line; the Overview shows where it is, Journey the line.
   ===================================================================== */
type ClockMs = { key: string; day: number; label: string; kind: CsFlowNode["type"]; lane: string; sent: number; replied: number; firstAt: number; waiting: number; ids: string[] };
type Clock = NonNullable<ReturnType<typeof clockOf>>;
const DAYMS = 864e5;
const LANE_SHORT: Record<string, string> = { replied: "Replied", opened: "Opened", none: "No open" };
function clockOf(q: CsSequence, rows: CsMailLog[], runs: CsRun[], tplName: (id: string | null | undefined) => string) {
  const camp = q.kind === "campaign";
  const nodes = flowOf(q);
  const days = flowDays(nodes);
  const sent = rows.filter((l) => l.status === "sent");
  const t0 = q.launched_at ? ms(q.launched_at) : sent.length ? Math.min(...sent.map((l) => ms(l.sent_at))) : NaN;
  if (!Number.isFinite(t0)) return null;
  const active = runs.filter((r) => r.sequence_id === q.id && r.status === "active");
  const start = new Date(t0); start.setHours(0, 0, 0, 0);
  const fmt = dayFmt(start);
  const now = Date.now();
  const today = Math.max(0, Math.floor((now - start.getTime()) / DAYMS));
  const list: ClockMs[] = [];
  const walk = (xs: CsFlowNode[], path: string, lane: string) => xs.forEach((n, i) => {
    const p = path ? `${path}/${i}` : String(i);
    const r = days.at[p]; if (!r) return;
    const mine = sent.filter((l) => l.node === n.id);
    const label = n.type === "email" ? tplName(n.template_id) : n.type === "task" ? (n.title || "Task").replace(/\{\{[^}]+\}\}/g, "…").replace(/\s+…/g, " …") : n.type === "branch" ? "Check who replied" : "End";
    const day = n.type === "branch" ? r.hi + Math.max(0, Number(n.days) || 0) : r.hi;   // the latest it can be: when it happens for the ones who don't reply
    list.push({ key: p, day, label, kind: n.type, lane, sent: mine.length, replied: mine.filter((l) => l.replied_at).length,
      firstAt: mine.length ? Math.min(...mine.map((l) => ms(l.sent_at))) : NaN, waiting: active.filter((x) => x.node === n.id).length, ids: [n.id] });
    if (n.type === "branch") LANES.forEach((l) => walk(n.paths?.[l.k] ?? [], `${p}/${l.k}`, l.k));
  });
  walk(nodes, "", "");
  // old straight sequences carry no node on their e-mails: the n-th e-mail is step n
  if (list.length && !list.some((m) => m.sent)) {
    list.filter((m) => m.kind === "email").forEach((m, i) => {
      const xs = sent.filter((l) => Number(l.step) === i);
      m.sent = xs.length; m.replied = xs.filter((l) => l.replied_at).length; m.firstAt = xs.length ? Math.min(...xs.map((l) => ms(l.sent_at))) : NaN;
    });
  }
  const endDay = Math.max(days.end?.hi ?? 0, ...list.map((m) => m.day), 0);
  const lastSent = sent.length ? Math.max(...sent.map((l) => ms(l.sent_at))) : NaN;
  const done = camp && active.length === 0 && (today >= endDay || !list.some((m) => m.kind === "email" && !m.sent && !m.lane));
  // what's next: the soonest of the clients still in it; else the next step on the calendar
  const nextRun = active.map((r) => ({ r, t: ms(r.wait_until) || ms(r.next_at) })).filter((x) => Number.isFinite(x.t)).sort((a, b) => a.t - b.t)[0] ?? null;
  const byNode = nextRun ? list.find((m) => m.ids.includes(String(nextRun.r.node ?? ""))) ?? null : null;
  const nextMs = done ? null : byNode ?? list.filter((m) => m.kind !== "stop" && !m.sent && m.day >= today).sort((a, b) => a.day - b.day)[0] ?? null;
  const nextN = nextRun ? active.filter((r) => (r.node ?? null) === (nextRun.r.node ?? null)).length : nextMs?.waiting ?? 0;
  const nextAt = nextRun ? Math.max(now, nextRun.t) : nextMs ? start.getTime() + nextMs.day * DAYMS : NaN;
  const left = Math.max(0, endDay - today);
  const lastDay = Math.max(0, Math.floor(((Number.isFinite(lastSent) ? lastSent : now) - start.getTime()) / DAYMS));
  const phase = !camp ? "Always on" : done ? "Finished" : nextMs?.kind === "branch" ? "Waiting for replies" : today === 0 ? "Going out" : "Following up";
  const title = !camp ? `${active.length} client${active.length === 1 ? "" : "s"} in it` : done ? `Finished ${fmt(lastDay)}` : `Day ${today} of ${endDay}`;
  const sub = !camp ? `since ${fmt(0, { day: "numeric", month: "short", year: "numeric" })}`
    : done ? `ran ${endDay} day${endDay === 1 ? "" : "s"} from ${fmt(0)} · replies still count`
    : left ? `${left} day${left === 1 ? "" : "s"} to go · ends ${fmt(endDay, { weekday: "short", day: "numeric", month: "short" })}` : `last steps today`;
  const inDays = (t: number) => { const d = Math.round((t - now) / DAYMS); return d <= 0 ? (t - now < 2 * 36e5 ? "within the hour" : "today") : d === 1 ? "tomorrow" : `in ${d} days`; };
  const nextWhen = Number.isFinite(nextAt) ? `${new Date(nextAt).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} · ${inDays(nextAt)}` : "";
  return { camp, start, fmt, now, today, list, endDay, done, nextMs, nextN, nextWhen, phase, title, sub, active: active.length, sentN: sent.length, lastSent };
}
const laneText = (m: ClockMs) => (m.lane ? LANE_SHORT[m.lane] ?? "" : "");
function ClockLine({ c }: { c: Clock }) {
  const [hov, setHov] = useState<number | null>(null);
  const span = Math.max(c.endDay, c.done ? 0 : c.today, 1);
  const byDay = new Map<number, ClockMs[]>();
  c.list.filter((m) => m.kind !== "stop").forEach((m) => byDay.set(m.day, [...(byDay.get(m.day) ?? []), m]));
  const marks = [...byDay.entries()].sort((a, b) => a[0] - b[0]);
  const xs = marks.map(([d]) => Math.min(100, (d / span) * 100));
  const todayX = Math.min(100, ((c.now - c.start.getTime()) / DAYMS / span) * 100);
  return (
    <div className={`cr-clock-line ${hov != null ? "is-hov" : ""}`} style={{ ["--today" as any]: `${c.done ? 100 : todayX}%` }} onMouseLeave={() => setHov(null)}>
      <span className="cr-clock-track"><span className="cr-clock-fill" /></span>
      {marks.map(([d, ms2], i) => {
        const x = xs[i];
        // room for the label: up to the next ones on its row (they take turns above / below)
        const gp = i >= 2 ? x - xs[i - 2] : Infinity, gn = i + 2 < xs.length ? xs[i + 2] - x : Infinity;
        const al = x < 9 ? "l" : x > 91 ? "r" : "c";
        const room = Math.max(8, Math.min(46, al === "l" ? gn * 0.7 : al === "r" ? gp * 0.7 : Math.min(gp, gn) - 1, al === "c" ? Math.min(x, 100 - x) * 2 : 100));
        const past = ms2.some((m) => m.sent > 0) || d < c.today;
        const isNext = !!c.nextMs && ms2.includes(c.nextMs);
        const real = ms2.filter((m) => Number.isFinite(m.firstAt)).map((m) => m.firstAt);
        const nSent = ms2.reduce((n, m) => n + m.sent, 0), nRep = ms2.reduce((n, m) => n + m.replied, 0);
        const head = isNext ? c.nextMs! : ms2[0];
        const ic: keyof typeof P = head.kind === "branch" ? "reply" : head.kind === "task" ? "task" : "send";
        const when = isNext ? `Next · ${c.nextWhen}${c.nextN ? ` · ${c.nextN} client${c.nextN === 1 ? "" : "s"}` : ""}`
          : real.length ? `${dShort(new Date(Math.min(...real)).toISOString())} · ${nSent} sent${nRep ? ` · ${nRep} replied` : ""}` : `planned ${c.fmt(d)}`;
        return (
          <Fragment key={d}>
            <span className={`cr-clock-dot ${past ? "is-past" : ""} ${isNext ? "is-next" : ""} ${hov === i ? "is-hov" : ""}`} style={{ left: `${x}%`, ["--i" as any]: i }} onMouseEnter={() => setHov(i)}><Ico n={ic} s={10} /></span>
            <span className={`cr-clock-lab is-${al} ${i % 2 ? "is-dn" : "is-up"} ${past ? "is-past" : ""} ${isNext ? "is-next" : ""} ${hov === i ? "is-hov" : ""}`} style={{ left: `${x}%`, maxWidth: `${room}%`, ["--i" as any]: i }}
              onMouseEnter={() => setHov(i)}>
              <b>{laneText(head) && <em className={`cr-clock-lane is-${head.lane}`}>{laneText(head)}</em>}<span>{head.label}</span>{ms2.length > 1 && <small>+{ms2.length - 1}</small>}</b>
              <i>{when}</i>
            </span>
          </Fragment>
        );
      })}
      {hov != null && marks[hov] && (() => {
        const [d, ms2] = marks[hov]; const x = xs[hov];
        return (
          <div className={`cr-clock-pop ${hov % 2 ? "is-up" : "is-dn"} ${x < 20 ? "is-l" : x > 80 ? "is-r" : ""}`} style={{ left: `${x}%` }} key={d}>
            <span className="cr-clock-pop-d">Day {d} · {c.fmt(d, { weekday: "short", day: "numeric", month: "short" })}{d === c.today ? " · today" : d < c.today ? "" : ` · in ${d - c.today} day${d - c.today === 1 ? "" : "s"}`}</span>
            {ms2.map((m) => (
              <span key={m.key} className={`cr-clock-pop-r ${m.sent ? "is-past" : ""}`}>
                <em className={`cr-clock-pop-ic is-${m.kind}`}><Ico n={m.kind === "branch" ? "reply" : m.kind === "task" ? "task" : "send"} s={10} /></em>
                <span><b>{laneText(m) && <i className={`cr-clock-lane is-${m.lane}`}>{laneText(m)}</i>}{m.label}</b>
                  <small>{m.kind === "branch" ? "who replied, who opened, who didn't — each path goes its way" : m.sent ? `${m.sent} sent${m.replied ? ` · ${m.replied} replied` : ""}${Number.isFinite(m.firstAt) ? ` · ${dFull(new Date(m.firstAt).toISOString())}` : ""}` : m.waiting ? `${m.waiting} client${m.waiting === 1 ? "" : "s"} waiting for it` : m.kind === "task" ? "a task for the client's owner" : "not yet"}</small></span>
              </span>
            ))}
          </div>
        );
      })()}
      {!c.done && <span className={`cr-clock-today ${xs.some((x) => Math.abs(x - todayX) < 4) ? "is-bare" : ""}`} style={{ left: `${todayX}%` }} title={`Today, ${new Date(c.now).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`}><b>Today</b></span>}
    </div>
  );
}
/* =====================================================================
   The report of one campaign / sequence
   ===================================================================== */
export function CsCampaignReport({ q, log, runs, templates, clients, peopleName, audience, onClose, onEdit, onCopy, onOpenClient: openClientUp, startView, onAudience }: {
  q: CsSequence; log: CsMailLog[]; runs: CsRun[]; templates: CsTemplate[]; clients: CcClient[];
  peopleName: (id: string | null | undefined) => string; audience: string;
  onClose: () => void; onEdit: () => void; onCopy: () => void; onOpenClient: (id: string) => void;
  /** the view to open on (back from a client) */
  startView?: string;
  /** an audience made here (Create audience) was saved */
  onAudience?: (r: CsAudienceRec) => void;
}) {
  const [rows, setRows] = useState<CsMailLog[] | null>(null);
  const [at, setAt] = useState<number>(0);
  const [busy, setBusy] = useState(false);
  const [noAuto, setNoAuto] = useState(true);
  const [qq, setQq] = useState("");
  const [shut, setShut] = useState(false);
  const scRef = useRef<HTMLDivElement | null>(null);
  const load = async () => {
    setBusy(true);
    const { data, error } = await supabase.from("cs_email_log").select("*").eq("sequence_id", q.id).order("sent_at", { ascending: false }).limit(5000);
    setRows(error || !Array.isArray(data) ? log.filter((l) => l.sequence_id === q.id) : (data as CsMailLog[]));
    setAt(Date.now()); setBusy(false);
  };
  useEffect(() => { void load(); const h = window.setInterval(() => void load(), 60_000); return () => window.clearInterval(h); }, [q.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { setShut(true); window.setTimeout(onClose, 200); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", k);
    const html = document.documentElement; const prev = html.style.overflow; html.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); html.style.overflow = prev; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const all = rows ?? [];
  const st = statsOf(all, noAuto);
  const going = runs.filter((r) => r.sequence_id === q.id && r.status === "active").length;
  const camp = q.kind === "campaign";
  const first = all.length ? all.reduce((m, l) => (ms(l.sent_at) < ms(m.sent_at) ? l : m), all[0]) : null;
  const tplName = (id: string | null | undefined) => templates.find((t) => t.id === id)?.name ?? "Deleted blueprint";
  const client = (id: string | null | undefined) => clients.find((c) => c.id === id) ?? null;
  const person = (l: CsMailLog) => {
    const em = (l.to_emails ?? [])[0] ?? "";
    const c = client(l.client_id);
    const nm = c?.contacts.find((x) => (x.email ?? "").toLowerCase() === em.toLowerCase())?.name ?? "";
    return { name: nm, email: (l.to_emails ?? []).join(", ") };
  };
  const from = q.from_address || (q.sender === "owner" ? "each client's owner" : peopleName(q.launched_by ?? q.created_by));

  /* ---- over time: first opens and clicks, by hour (by day once it's longer than two days) ---- */
  const time = useMemo(() => {
    const sent = all.filter((l) => l.status === "sent");
    if (!sent.length) return null;
    const t0 = Math.min(...sent.map((l) => ms(l.sent_at)));
    const evs = sent.flatMap((l) => [ms(l.opened_at), ms(l.clicked_at), ms(l.replied_at)]).filter(Number.isFinite);
    const t1 = Math.max(Date.now(), ...evs);
    const span = t1 - t0;
    const step = span <= 8 * 36e5 ? 6e5 * (span <= 3 * 36e5 ? 1 : 3) : span <= 2 * 864e5 ? 36e5 : span <= 45 * 864e5 ? 864e5 : 7 * 864e5;
    const start = step <= 36e5 ? Math.floor(t0 / step) * step : (() => { const d = new Date(t0); d.setHours(0, 0, 0, 0); return d.getTime(); })();
    const n = Math.max(1, Math.min(60, Math.ceil((t1 - start) / step)));
    const b = Array.from({ length: n }, (_, k) => ({ at: start + k * step, opens: 0, clicks: 0, replies: 0 }));
    const put = (t: number, key: "opens" | "clicks" | "replies") => { if (!Number.isFinite(t)) return; const k = Math.min(n - 1, Math.max(0, Math.floor((t - start) / step))); b[k][key]++; };
    for (const l of sent) {
      const bot = noAuto && ccAuto(l);
      if (!bot) { put(ms(l.opened_at), "opens"); put(ms(l.clicked_at), "clicks"); }
      put(ms(l.replied_at), "replies");
    }
    const max = Math.max(1, ...b.map((x) => x.opens + x.replies), ...b.map((x) => x.clicks));
    const lab = (t: number) => (step <= 36e5 ? new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" }));
    const peak = b.reduce((m, x) => (x.opens > m.opens ? x : m), b[0]);
    return { b, max, lab, step, peak };
  }, [rows, noAuto]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- per client ---- */
  const byClient = useMemo(() => {
    const m = new Map<string, CsMailLog[]>();
    for (const l of all) { const k = l.client_id ?? "—"; m.set(k, [...(m.get(k) ?? []), l]); }
    const rank: Record<Stage, number> = { replied: 5, clicked: 4, opened: 3, sent: 2, skipped: 1, failed: 0 };
    return [...m.entries()].map(([id, ls]) => {
      const s = statsOf(ls, noAuto);
      const best = ls.map((l) => stageOf(l, noAuto)).sort((a, b) => rank[b] - rank[a])[0] ?? "sent";
      const last = ls.flatMap((l) => [l.replied_at, l.clicked_at, l.opened_at]).filter(Boolean).sort().pop() ?? null;
      return { id, name: client(id)?.name ?? "Client", s, best, n: ls.length, last };
    }).sort((a, b) => rank[b.best] - rank[a.best] || b.s.opened - a.s.opened || a.name.localeCompare(b.name));
  }, [rows, noAuto, clients]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- versions and e-mails (steps) ---- */
  const groups = (key: (l: CsMailLog) => string) => {
    const m = new Map<string, CsMailLog[]>();
    for (const l of all) m.set(key(l), [...(m.get(key(l)) ?? []), l]);
    return [...m.entries()].map(([k, ls]) => ({ k, s: statsOf(ls, noAuto) })).sort((a, b) => b.s.sent - a.s.sent);
  };
  const versions = groups((l) => l.variant || "Main version");
  const emails = groups((l) => l.template_id ?? "—");

  const exportXlsx = () => {
    const cols: [string, "text" | "number" | "date"][] = [["Client", "text"], ["Name", "text"], ["E-mail", "text"], ["Version", "text"], ["E-mail sent", "text"], ["Status", "text"],
      ["Sent", "date"], ["Opened", "date"], ["Opens", "number"], ["Clicked", "date"], ["Clicks", "number"], ["Replied", "date"], ["Mail filter?", "text"], ["Error", "text"]];
    const out: ExportCell[][] = all.map((l) => {
      const p = person(l);
      return [client(l.client_id)?.name ?? "", p.name, p.email, l.variant || "Main version", tplName(l.template_id), STAGE_LABEL[stageOf(l, false)],
        l.sent_at ? { date: l.sent_at } : null, l.opened_at ? { date: l.opened_at } : null, Number(l.opens) || (l.opened_at ? 1 : 0),
        l.clicked_at ? { date: l.clicked_at } : null, Number(l.clicks) || (l.clicked_at ? 1 : 0), l.replied_at ? { date: l.replied_at } : null, ccAuto(l) ? "Probably" : "", l.error ?? ""];
    });
    downloadBlob(tableToXlsx({ columns: cols.map(([label, format]) => ({ label, format })), rows: out }, "Report"), `${(q.name || "campaign").replace(/[\\/:*?"<>|]+/g, "-")} — report.xlsx`);
  };

  /* ---- the pop-up, built like the client pop-up: a header card (with the actions), a side menu, one page at a time ---- */
  type View = "over" | "journey" | "people" | "clients" | "cmp" | "changes" | "audience";
  const [view, setView] = useState<View>(() => (["over", "journey", "people", "clients", "cmp", "changes", "audience"].includes(startView ?? "") ? startView as View : "over"));
  /** a client opened from here: the browser's Back brings this report back, on this view */
  const onOpenClient = (id: string) => {
    try { sessionStorage.setItem("cs-rep-back", JSON.stringify({ q: q.id, view })); } catch { /* private mode */ }
    openClientUp(id);
  };
  const clientsN = byClient.filter((c) => c.s.sent).length;
  const openedClients = byClient.filter((c) => c.best === "replied" || c.best === "clicked" || c.best === "opened").length;
  const cmp = versions.length > 1 ? { t: "Versions", hint: "Which version works best", ic: "layers" as const, rows: versions.map((v) => ({ k: v.k, name: v.k, s: v.s })) }
    : emails.length > 1 ? { t: "E-mails", hint: "Each e-mail of the sequence", ic: "mail" as const, rows: emails.map((v) => ({ k: v.k, name: tplName(v.k), s: v.s })) } : null;
  const bestK = cmp && cmp.rows.length > 1 ? cmp.rows.reduce((m, r) => (pct(r.s.replied + r.s.opened, r.s.sent) > pct(m.s.replied + m.s.opened, m.s.sent) ? r : m), cmp.rows[0]).k : null;
  const sentAt = q.launched_at ?? first?.sent_at ?? null;
  const ini = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  /* ---- Contact changes (163_cs_mail_signals.sql): what came back from the clients' mailboxes that wasn't them —
     left the company, the address doesn't exist, couldn't be delivered. Update the contact, remove it, or leave it. ---- */
  type MIssue = { id: string; email: string; client_id: string | null; contact_id: string | null; contact_name: string | null; kind: "left_company" | "mailbox_gone" | "bounce";
    subject: string | null; detail: string | null; suggested_email: string | null; suggested_name: string | null; received_at: string | null; seen: number | null;
    status: "open" | "updated" | "removed" | "ignored"; new_email: string | null; resolved_at: string | null; mailbox: string | null };
  const [issues, setIssues] = useState<MIssue[] | null>(null);
  const loadIssues = async () => {
    const { data, error } = await supabase.from("contact_mail_issues").select("*").order("received_at", { ascending: false }).limit(2000);
    setIssues(error || !Array.isArray(data) ? [] : (data as MIssue[]));
  };
  useEffect(() => { void loadIssues(); }, [q.id, at]); // eslint-disable-line react-hooks/exhaustive-deps
  const lce = (s: unknown) => String(s ?? "").trim().toLowerCase();
  const sentTo = new Set(all.flatMap((l) => (l.to_emails ?? []).map(lce)));
  const mIssues = (issues ?? []).filter((i) => sentTo.has(i.email));
  const mOpen = mIssues.filter((i) => i.status === "open");
  const VIEWS: { v: View; label: string; icon: keyof typeof P; n?: number }[] = [
    { v: "over", label: "Overview", icon: "chart" },
    { v: "journey", label: "Journey", icon: "map" },
    { v: "people", label: "People", icon: "users", n: all.length },
    { v: "clients", label: "Clients", icon: "building", n: byClient.length },
    ...(cmp ? [{ v: "cmp" as View, label: cmp.t, icon: cmp.ic, n: cmp.rows.length }] : []),
    { v: "changes", label: "To update", icon: "alert", n: mOpen.length },
    { v: "audience", label: "Create audience", icon: "users" },
  ];
  const sideRef = useRef<HTMLElement | null>(null);
  const [ink, setInk] = useState<{ y: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const b = sideRef.current?.querySelector<HTMLElement>(`[data-v="${view}"]`);
    if (b) setInk((o) => (o && o.y === b.offsetTop && o.h === b.offsetHeight ? o : { y: b.offsetTop, h: b.offsetHeight }));
  });
  const upd = busy ? "Updating…" : at ? `Updated ${new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "";
  const RANK: Record<Stage, number> = { replied: 0, clicked: 1, opened: 2, sent: 3, skipped: 4, failed: 5 };
  const STAGE_OPTS = (["replied", "clicked", "opened", "sent", "skipped", "failed"] as Stage[]).map((k) => ({ value: k, label: STAGE_LABEL[k] }));
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }));
  const qn = qq.trim().toLowerCase();

  /* ---- People: one row per e-mail, headers sort and filter (as on every list) ---- */
  type PRow = { id: string; l: CsMailLog; who: string; email: string; named: boolean; client: string; version: string; stage: Stage; sent: string | null; opened: string | null; clicked: string | null; replied: string | null; bot: boolean };
  const pRows: PRow[] = all.map((l) => {
    const p = person(l);
    return { id: l.id, l, who: p.name || p.email || "—", email: p.email, named: !!p.name, client: client(l.client_id)?.name ?? "—", version: l.variant || "Main version",
      stage: stageOf(l, noAuto), sent: l.sent_at ?? null, opened: l.opened_at ?? null, clicked: l.clicked_at ?? null, replied: l.replied_at ?? null, bot: ccAuto(l) };
  });
  const PF: Record<string, FField<PRow>> = {
    who: { key: "who", label: "Person", group: "", type: "text", get: (r) => `${r.who} ${r.email}` , sort: (r) => r.who.toLowerCase() },
    client: { key: "client", label: "Client", group: "", type: "select", get: (r) => r.client, options: () => uniq(pRows.map((r) => r.client)) },
    version: { key: "version", label: "Version", group: "", type: "select", get: (r) => r.version, options: () => uniq(pRows.map((r) => r.version)) },
    sent: { key: "sent", label: "Sent", group: "", type: "date", get: (r) => r.sent },
    opened: { key: "opened", label: "Opened", group: "", type: "date", get: (r) => r.opened },
    clicked: { key: "clicked", label: "Clicked", group: "", type: "date", get: (r) => r.clicked },
    replied: { key: "replied", label: "Replied", group: "", type: "date", get: (r) => r.replied },
    stage: { key: "stage", label: "Status", group: "", type: "select", get: (r) => r.stage, options: () => STAGE_OPTS, sort: (r) => RANK[r.stage] },
  };
  const [pv, setPv] = useState<FView>(() => emptyView([{ key: "stage", dir: "asc" }]));
  const pSearched = qn ? pRows.filter((r) => `${r.who} ${r.email} ${r.client}`.toLowerCase().includes(qn)) : pRows;
  const pList = applyView(pSearched, Object.values(PF), pv);

  /* ---- Clients: one row per client ---- */
  type CRow = { id: string; name: string; best: Stage; sent: number; opened: number; clicked: number; replied: number; failed: number; last: string | null; n: number };
  const cRows: CRow[] = byClient.map((c) => ({ id: c.id, name: c.name, best: c.best, sent: c.s.sent, opened: c.s.opened, clicked: c.s.clicked, replied: c.s.replied, failed: c.s.failed + c.s.skipped, last: c.last, n: c.n }));
  const CF: Record<string, FField<CRow>> = {
    name: { key: "name", label: "Client", group: "", type: "text", get: (r) => r.name },
    best: { key: "best", label: "Ended at", group: "", type: "select", get: (r) => r.best, options: () => STAGE_OPTS, sort: (r) => RANK[r.best] },
    sent: { key: "sent", label: "Sent", group: "", type: "number", get: (r) => r.sent },
    opened: { key: "opened", label: "Opened", group: "", type: "number", get: (r) => r.opened },
    clicked: { key: "clicked", label: "Clicked", group: "", type: "number", get: (r) => r.clicked },
    replied: { key: "replied", label: "Replied", group: "", type: "number", get: (r) => r.replied },
    last: { key: "last", label: "Last activity", group: "", type: "date", get: (r) => r.last },
  };
  const [cv, setCv] = useState<FView>(() => emptyView([{ key: "best", dir: "asc" }]));
  const cSearched = qn ? cRows.filter((r) => r.name.toLowerCase().includes(qn)) : cRows;
  const cList = applyView(cSearched, Object.values(CF), cv);

  /* ---- Versions / e-mails ---- */
  type VRow = { k: string; name: string; sent: number; opened: number; clicked: number; replied: number };
  const vRows: VRow[] = (cmp?.rows ?? []).map((r) => ({ k: r.k, name: r.name, sent: r.s.sent, opened: pct(r.s.opened, r.s.sent), clicked: pct(r.s.clicked, r.s.sent), replied: pct(r.s.replied, r.s.sent) }));
  const VF: Record<string, FField<VRow>> = {
    name: { key: "name", label: cmp?.t === "Versions" ? "Version" : "E-mail", group: "", type: "text", get: (r) => r.name },
    sent: { key: "sent", label: "Sent", group: "", type: "number", get: (r) => r.sent },
    opened: { key: "opened", label: "Opened %", group: "", type: "number", get: (r) => r.opened },
    clicked: { key: "clicked", label: "Clicked %", group: "", type: "number", get: (r) => r.clicked },
    replied: { key: "replied", label: "Replied %", group: "", type: "number", get: (r) => r.replied },
  };
  const [vv, setVv] = useState<FView>(() => emptyView([{ key: "sent", dir: "desc" }]));
  const vList = applyView(qn ? vRows.filter((r) => r.name.toLowerCase().includes(qn)) : vRows, Object.values(VF), vv);

  /* ---- Journey: where each client ended up, and (a sequence) where each one is in its steps ---- */
  const [jq, setJq] = useState("");
  const jn = jq.trim().toLowerCase();
  const hit = (name: string) => !!jn && name.toLowerCase().includes(jn);
  const found = jn ? byClient.filter((c) => hit(c.name)) : [];
  const myRuns = runs.filter((r) => r.sequence_id === q.id);
  const flowNodes: CsFlowNode[] = flowOf(q);
  // a tree keeps each step's id on the log and the runs; the older plain lists keep its place (0, 1, 2…)
  const legacy = !((q.flow as any)?.nodes?.length);
  const nk = (n: CsFlowNode) => (legacy ? String(flowNodes.indexOf(n)) : n.id);
  const lk = (x: { node?: string | null; step?: number | null }) => x.node ?? String(x.step ?? 0);
  const live = (r: CsRun) => r.status === "active" || r.status === "paused";
  const nodeByKey = (key: string | null | undefined, ns: CsFlowNode[] = flowNodes): CsFlowNode | null => {
    if (key == null) return null;
    for (const n of ns) { if (nk(n) === key) return n; for (const ln of LANES) { const x = nodeByKey(key, n.paths?.[ln.k] ?? []); if (x) return x; } }
    return null;
  };
  const nowAt = (clientId: string) => { const r = myRuns.find((x) => x.client_id === clientId && live(x)); const n = r ? nodeByKey(lk(r)) : null; return n ? ` · now at ${nodeTitle(n)}` : r?.status === "done" ? " · finished" : ""; };
  const nodeTitle = (n: CsFlowNode) => n.type === "email" ? tplName(n.template_id) : n.type === "task" ? (n.title || "A task") : n.type === "stop" ? "The end" : `Wait ${n.days ?? 0} d and check`;
  /* the tasks its steps made (cs-engine: tracking_tasks, external_ref "cs-seq:<sequence>:<run>:<step>") — who picked them up */
  type JTask = { id: string; title: string; status: string | null; done: boolean | null; progress: number | null; assignee_id: string | null; due_at: string | null; completed_at: string | null; created_at: string; client_id: string | null };
  const [tasks, setTasks] = useState<JTask[]>([]);
  useEffect(() => {
    let off = false;
    void supabase.from("tracking_tasks").select("id, title, status, done, progress, assignee_id, due_at, completed_at, created_at, client_id")
      .like("external_ref", `cs-seq:${q.id}:%`).order("created_at").limit(2000)
      .then(({ data }) => { if (!off && Array.isArray(data)) setTasks(data as JTask[]); });
    return () => { off = true; };
  }, [q.id, at]);
  type TState = "done" | "accepted" | "late" | "waiting";
  const taskState = (t: JTask): TState => t.done || t.status === "done" || t.completed_at ? "done"
    : (t.status && t.status !== "todo") || (t.progress ?? 0) > 0 ? "accepted" : t.due_at && ms(t.due_at) < Date.now() ? "late" : "waiting";
  const TASK_LABEL: Record<TState, string> = { done: "Done", accepted: "Accepted", late: "Not picked up · late", waiting: "Not picked up yet" };

  /* each client's rounds: the e-mails it got, in order (one round = one step; everyone it went to at that client) */
  type Round = { key: string; n: number; name: string; at: string | null; stage: Stage; people: number; first: number };
  const SR: Record<Stage, number> = { replied: 5, clicked: 4, opened: 3, sent: 2, skipped: 1, failed: 0 };
  const logByClient = new Map<string, CsMailLog[]>();
  for (const l of all) { const k = l.client_id ?? "—"; const a = logByClient.get(k); if (a) a.push(l); else logByClient.set(k, [l]); }
  const roundsOf = (cid: string): Round[] => {
    const g = new Map<string, CsMailLog[]>();
    for (const l of logByClient.get(cid) ?? []) { const k = lk(l); const a = g.get(k); if (a) a.push(l); else g.set(k, [l]); }
    return [...g.entries()].map(([k, xs]) => ({
      key: k, n: 0, name: tplName(xs[0].template_id), people: xs.length, first: Math.min(...xs.map((x) => ms(x.sent_at)).filter(Number.isFinite)),
      at: xs.map((x) => x.sent_at).filter(Boolean).sort()[0] ?? null, stage: xs.map((x) => stageOf(x, noAuto)).sort((a, b) => SR[b] - SR[a])[0],
    })).sort((a, b) => a.first - b.first).map((r, i) => ({ ...r, n: i + 1 }));
  };
  type JRow = { id: string; name: string; best: Stage; rounds: Round[]; nRounds: number; before: number | null; tasks: JTask[]; nTasks: number; last: string | null };
  const jRows: JRow[] = byClient.map((c) => {
    const rs = roundsOf(c.id); const r = rs.findIndex((x) => x.stage === "replied");
    const ts = tasks.filter((t) => (t.client_id ?? "—") === c.id);
    return { id: c.id, name: c.name, best: c.best, rounds: rs, nRounds: rs.length, before: r >= 0 ? r + 1 : null, tasks: ts, nTasks: ts.length, last: c.last };
  });
  const maxRound = Math.max(0, ...jRows.map((r) => r.nRounds));
  const roundStats = Array.from({ length: Math.min(maxRound, 6) }, (_, i) => ({
    n: i + 1, clients: jRows.filter((r) => r.nRounds > i).length, replied: jRows.filter((r) => r.before === i + 1).length,
  }));
  const repliedRows = jRows.filter((r) => r.before != null);
  const avgBefore = repliedRows.length ? repliedRows.reduce((a, r) => a + (r.before ?? 0), 0) / repliedRows.length : null;
  /* ---- Journey as a road: stops left to right (sent → got it → opened → clicked → replied); the road narrows with the
     clients that go on, and at each stop stand the ones who stopped there. The clients are read in the list on the right. ---- */
  const OUT_LABEL: Record<string, string> = { replied: "Replied", clicked: "Clicked", opened: "Opened", none: "Didn't open", failed: "Couldn't go out", wait: "Didn't get it" };
  const outOf = (st: Stage) => (st === "sent" ? "none" : st === "failed" || st === "skipped" ? "failed" : st);
  const taskBest = (r: JRow): TState | null => {
    const s2 = r.tasks.map(taskState);
    return !s2.length ? null : s2.includes("done") ? "done" : s2.includes("accepted") ? "accepted" : s2.includes("late") ? "late" : "waiting";
  };
  const ordW = (n: number) => (n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);
  type Stop = { k: string; park: string; label: string; ic: keyof typeof P; reached: number; clients: JRow[]; sub: string };
  const jm = (() => {
    const N = Math.max(1, jRows.length);
    const by = (k: string) => jRows.filter((r) => outOf(r.best) === k);
    const fail = by("failed"), none = by("none"), op = by("opened"), cl = by("clicked"), rep = by("replied");
    const stops: Stop[] = [
      { k: "start", park: "failed", label: camp ? "Sent to" : "In it", ic: "users", reached: jRows.length, clients: fail, sub: audience },
      { k: "got", park: "none", label: "Got it", ic: "send", reached: jRows.length - fail.length, clients: none, sub: roundStats.slice(0, 3).map((r) => `${ordW(r.n)} e-mail ${r.clients}`).join(" · ") },
      { k: "opened", park: "opened", label: "Opened", ic: "eye", reached: op.length + cl.length + rep.length, clients: op, sub: "" },
      { k: "clicked", park: "clicked", label: "Clicked", ic: "click", reached: cl.length + rep.length, clients: cl, sub: "" },
      { k: "replied", park: "replied", label: "Replied", ic: "reply", reached: rep.length, clients: rep, sub: avgBefore == null ? "nobody yet" : `after ${avgBefore.toFixed(avgBefore % 1 ? 1 : 0)} e-mail${avgBefore === 1 ? "" : "s"} on average` },
    ];
    return { stops, N };
  })();
  // the side panel's tabs: where they stopped
  const orb = { rings: jm.stops.filter((s) => s.clients.length || s.park === "replied").map((s) => ({ k: s.park, label: OUT_LABEL[s.park], clients: s.clients })).reverse() };
  const [selNode, setSelNode] = useState<string | null>(null);
  const [selClient, setSelClient] = useState<string | null>(null);
  const ringKey = selNode ?? orb.rings.find((g) => g.clients.length)?.k ?? "replied";
  const ringSel = orb.rings.find((g) => g.k === ringKey) ?? null;
  const focusIds = selClient ? [selClient] : found.length ? found.map((c) => c.id) : null;
  const clientRow = (id: string) => jRows.find((r) => r.id === id) ?? null;
  const panelClient = selClient ? clientRow(selClient) : found.length === 1 ? clientRow(found[0].id) : null;
  // how far the focused clients went (the road lights up to there)
  const stopOf = (r: JRow) => jm.stops.findIndex((s) => s.park === outOf(r.best));
  const focusReach = focusIds ? Math.max(-1, ...focusIds.map((id) => { const r = clientRow(id); return r ? stopOf(r) : -1; })) : -1;
  const dotsOf = (r: JRow) => [
    ...r.rounds.map((x) => <i key={x.key} className={`is-${outOf(x.stage)}`} title={`E-mail ${x.n}: ${OUT_LABEL[outOf(x.stage)]}`} />),
    ...(taskBest(r) ? [<i key="t" className={`is-t-${taskBest(r)} is-tk`} title={`Task: ${TASK_LABEL[taskBest(r)!]}`} />] : []),
  ];

  const autoN = all.filter((l) => !!(l as Lg).auto_reply_at).length;
  const bouncedN = all.filter((l) => !!(l as Lg).bounced_at).length;
  const [miTab, setMiTab] = useState<"open" | "done">("open");
  const [miSel, setMiSel] = useState<string | null>(null);
  const [miQ, setMiQ] = useState("");
  const miShown = mIssues.filter((i) => (miTab === "open" ? i.status === "open" : i.status !== "open"))
    .filter((i) => !miQ.trim() || `${i.contact_name ?? ""} ${i.email} ${client(i.client_id)?.name ?? ""}`.toLowerCase().includes(miQ.trim().toLowerCase()));
  const miCur = miShown.find((i) => i.id === miSel) ?? miShown[0] ?? null;
  const [miName, setMiName] = useState("");
  const [miMail, setMiMail] = useState("");
  const [miAsk, setMiAsk] = useState(false);
  const [miBusy, setMiBusy] = useState(false);
  const [miMsg, setMiMsg] = useState<{ ok: boolean; t: string } | null>(null);
  useEffect(() => { if (!miMsg) return; const h = window.setTimeout(() => setMiMsg(null), 6000); return () => window.clearTimeout(h); }, [miMsg]);
  const [miChecking, setMiChecking] = useState<string | null>(null);
  useEffect(() => {
    setMiName(miCur?.suggested_name ?? "");
    setMiMail(miCur?.suggested_email ?? "");
    setMiAsk(false);
  }, [miCur?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const MI_KIND: Record<MIssue["kind"], { t: string; d: string; ic: keyof typeof P }> = {
    left_company: { t: "Left the company", d: "Their mailbox answered that this person doesn't work there any more.", ic: "users" },
    mailbox_gone: { t: "Address doesn't exist", d: "The e-mail came back: this address isn't there any more (or isn't read).", ic: "x" },
    bounce: { t: "Couldn't be delivered", d: "The e-mail came back undelivered. It may be a full mailbox or a filter: worth a look.", ic: "alert" },
  };
  const MI_DONE: Record<string, string> = { updated: "Updated", removed: "Removed", ignored: "Left as it is" };
  const whoOf = (i: MIssue) => i.contact_name || client(i.client_id)?.contacts.find((x) => lce(x.email) === i.email)?.name || i.email;
  const EMAIL_OK = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  const likeEsc = (e: string) => e.replace(/[\\%_]/g, (c) => `\\${c}`);
  /** the client's own list of people (clients.contacts): the address replaced, or taken off */
  const fixClientLists = async (old: string, repl: { name: string; email: string } | null, also: string | null) => {
    const ids = [...new Set([...(also ? [also] : []), ...clients.filter((c) => c.contacts.some((x) => lce(x.email) === old)).map((c) => c.id)])];
    if (!ids.length) return 0;
    const { data, error } = await supabase.from("clients").select("id, contacts").in("id", ids);
    if (error) throw error;
    let n = 0;
    for (const row of (data ?? []) as { id: string; contacts: any }[]) {
      const arr: any[] = Array.isArray(row.contacts) ? row.contacts : [];
      if (!arr.some((x) => lce(x?.email) === old)) continue;
      const next = repl ? arr.map((x) => (lce(x?.email) === old ? { ...x, email: repl.email, ...(repl.name ? { name: repl.name } : {}) } : x)) : arr.filter((x) => lce(x?.email) !== old);
      const { error: e2 } = await supabase.from("clients").update({ contacts: next }).eq("id", row.id);
      if (e2) throw e2;
      n++;
    }
    return n;
  };
  const resolve = async (i: MIssue, status: MIssue["status"], extra: Partial<MIssue> = {}) => {
    const { data: u } = await supabase.auth.getUser();
    const open = status === "open";
    const { error } = await supabase.from("contact_mail_issues").update({ status, ...extra, resolved_at: open ? null : new Date().toISOString(), resolved_by: open ? null : u.user?.id ?? null, updated_at: new Date().toISOString() }).eq("id", i.id);
    if (error) throw error;
    setIssues((xs) => (xs ?? []).map((x) => (x.id === i.id ? { ...x, status, ...extra, resolved_at: open ? null : new Date().toISOString() } : x)));
  };
  const miRun = async (fn: () => Promise<string>) => {
    setMiBusy(true); setMiMsg(null);
    try { setMiMsg({ ok: true, t: await fn() }); } catch (e: any) { setMiMsg({ ok: false, t: e?.message ?? String(e) }); }
    setMiBusy(false);
  };
  const miUpdate = (i: MIssue) => miRun(async () => {
    const email = lce(miMail), name = miName.trim();
    if (!EMAIL_OK.test(email)) throw new Error("Write a valid e-mail address.");
    const parts = name.split(/\s+/).filter(Boolean);
    const patch: Record<string, unknown> = { email };
    if (name) { patch.first_name = parts[0]; patch.last_name = parts.slice(1).join(" ") || null; }
    const { data: cs, error } = await supabase.from("contacts").update(patch).ilike("email", likeEsc(i.email)).select("id");
    if (error) throw error;
    const nc = await fixClientLists(i.email, { name, email }, i.client_id);
    await resolve(i, "updated", { new_email: email });
    const n = (cs ?? []).length;
    return n || nc ? `Updated${n ? ` in Contacts` : ""}${n && nc ? " and" : ""}${nc ? ` at ${nc === 1 ? (client(i.client_id)?.name ?? "the client") : `${nc} clients`}` : ""}. New e-mails go to ${email}.`
      : `${email} saved here, but ${i.email} wasn't in Contacts or on a client any more.`;
  });
  const miRemove = (i: MIssue) => miRun(async () => {
    const { data: cs, error } = await supabase.from("contacts").delete().ilike("email", likeEsc(i.email)).select("id");
    if (error) throw error;
    const nc = await fixClientLists(i.email, null, i.client_id);
    await resolve(i, "removed");
    setMiAsk(false);
    return `${whoOf(i)} removed${(cs ?? []).length ? " from Contacts" : ""}${nc ? `${(cs ?? []).length ? " and" : ""} from ${nc === 1 ? (client(i.client_id)?.name ?? "the client") : `${nc} clients`}` : ""}.`;
  });
  const miCheck = async () => {
    setMiChecking("Reading the mailboxes…");
    const { data, error } = await supabase.functions.invoke("mail-signals", { body: { action: "check" } });
    const n = ((data as any)?.boxes ?? []).reduce((s: number, b: any) => s + (Number(b?.found) || 0), 0);
    setMiChecking(error ? "Couldn't read them now" : n ? `${n} new thing${n === 1 ? "" : "s"} found` : "Nothing new");
    await Promise.all([loadIssues(), load()]);
    window.setTimeout(() => setMiChecking(null), 4000);
  };

  /* ---- What they wrote: the e-mails that came in from a client after one of ours (client_contacts_log, mail_previews),
     the whole one from the mailbox (mail-signals › message). Opened from People › Replied. ---- */
  type InMail = { id: string; at: string; subject: string; from: string; name: string; ext: string | null; auto: string | null; preview: string | null };
  type MailBody = { subject?: string; from?: string; fromName?: string; to?: string[]; cc?: string[]; received?: string; html?: string | null; text?: string | null };
  const [mailFor, setMailFor] = useState<CsMailLog | null>(null);
  const [inbox, setInbox] = useState<InMail[] | null>(null);
  const [mSel, setMSel] = useState<string | null>(null);
  const [mBody, setMBody] = useState<Record<string, { m?: MailBody; err?: string; busy?: boolean }>>({});
  useEffect(() => {
    if (!mailFor?.client_id) { setInbox(null); return; }
    let off = false;
    setInbox(null); setMSel(null);
    void (async () => {
      const cid = mailFor.client_id!, since = mailFor.sent_at;
      let r: { data: any; error: any } = await supabase.from("client_contacts_log").select("id, contacted_at, reason, contact_email, contact_name, external_id, auto_kind, preview")
        .eq("client_id", cid).eq("direction", "in").gte("contacted_at", since).order("contacted_at").limit(30);
      if (r.error) r = await supabase.from("client_contacts_log").select("id, contacted_at, reason, contact_email, contact_name, external_id")
        .eq("client_id", cid).eq("direction", "in").gte("contacted_at", since).order("contacted_at").limit(30);
      const xs = (r.data ?? []) as any[];
      const ids = xs.map((x) => x.external_id).filter(Boolean) as string[];
      const pv = ids.length ? await supabase.from("mail_previews").select("message_id, preview").in("message_id", ids) : { data: [] as any[], error: null };
      const pm = new Map(((pv.data ?? []) as any[]).map((p) => [p.message_id as string, p.preview as string]));
      if (off) return;
      const list: InMail[] = xs.map((x) => ({ id: x.id, at: x.contacted_at, subject: x.reason ?? "", from: x.contact_email ?? "", name: x.contact_name ?? "", ext: x.external_id ?? null,
        auto: x.auto_kind ?? (AUTO_SUBJ_RX.test(x.reason ?? "") ? "auto" : null), preview: x.preview ?? (x.external_id ? pm.get(x.external_id) ?? null : null) }));
      setInbox(list);
      setMSel((list.find((m) => !m.auto) ?? list[0])?.id ?? null);
    })();
    return () => { off = true; };
  }, [mailFor?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const mCur = inbox?.find((m) => m.id === mSel) ?? null;
  useEffect(() => {
    const ext = mCur?.ext;
    if (!ext || mBody[ext]) return;
    setMBody((b) => ({ ...b, [ext]: { busy: true } }));
    void supabase.functions.invoke("mail-signals", { body: { action: "message", message_id: ext } }).then(({ data, error }) => {
      const m = (data as any)?.message as MailBody | undefined;
      setMBody((b) => ({ ...b, [ext]: m ? { m } : { err: (data as any)?.error || (error ? "The mailbox couldn't be read now." : "That e-mail isn't in a mailbox we can read.") } }));
    });
  }, [mCur?.ext]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!mailFor) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setMailFor(null); } };
    document.addEventListener("keydown", k, true);
    return () => document.removeEventListener("keydown", k, true);
  }, [mailFor]);
  const mailDoc = (html: string) => `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>
    html,body{margin:0;padding:0;background:#fff}body{font:13px/1.55 Inter,system-ui,-apple-system,sans-serif;color:#111815;padding:2px 4px 12px;overflow-wrap:anywhere}
    img{max-width:100%;height:auto}table{max-width:100%}blockquote{margin:0 0 0 6px;padding-left:10px;border-left:2px solid #dfe3e1;color:#7b8580}
    a{color:#1d8a62}p{margin:0 0 8px}</style></head><body>${html}</body></html>`;

  const jClock = clockOf(q, all, runs, tplName);
  const search = (v: string, set: (v: string) => void, ph: string) => (
    <label className="cr-search"><Ico n="search" s={14} /><input value={v} onChange={(e) => set(e.target.value)} placeholder={ph} aria-label={ph} />{v && <button type="button" onClick={() => set("")} aria-label="Clear"><Ico n="x" s={12} /></button>}</label>
  );

  return createPortal(
    <div className={`cw-backdrop cr-bd ${shut ? "is-closing" : ""}`} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="cw cr" role="dialog" aria-modal="true" aria-label={`${q.name}: report`} onMouseDown={(e) => e.stopPropagation()}>
        <header className="cw-head">
          <div className="cw-head-row">
            <div className="cw-id">
              <span className={`cw-av cr-ava ${camp ? "is-camp" : ""}`}><Ico n={camp ? "send" : "repeat"} s={22} /></span>
              <div className="cw-id-t">
                <h2 className="cw-name" title={q.name || "Untitled"}>{q.name || "Untitled"}</h2>
                <div className="cw-tags">
                  <span className={`cw-tag cr-kindtag ${camp ? "is-camp" : ""}`} style={{ ["--i" as any]: 0 }}><i />{camp ? "One-time campaign" : "Sequence"}{!camp && (q.active ? " · on" : " · off")}</span>
                  {sentAt && <span className="cw-tag" style={{ ["--i" as any]: 1 }}><Ico n="clock" s={12} />{camp ? "Sent" : "Since"} {dFull(sentAt)}</span>}
                  <span className="cw-tag" style={{ ["--i" as any]: 2 }}><Ico n="users" s={12} />{audience}</span>
                  <span className="cw-tag cr-from" style={{ ["--i" as any]: 3 }} title={`From ${from}`}><Ico n="mail" s={12} />{from}</span>
                </div>
              </div>
            </div>
            {all.length > 0 && view !== "over" && (
              <div className="cw-kpis cr-kpis">
                <div className="cw-kpi" style={{ ["--i" as any]: 0 }}><span className="cw-kpi-v">{st.sent}<em>sent</em></span><span className="cw-kpi-k">to {clientsN} client{clientsN === 1 ? "" : "s"}</span></div>
                {([["opened", st.opened], ["replied", st.replied]] as const).map(([k, n], i) => (
                  <div key={k} className={`cw-kpi is-${k}`} style={{ ["--i" as any]: i + 1 }} title={`${n} of ${st.sent} ${k}`}>
                    <span className="cw-kpi-v">{pct(n, st.sent)}<em>%</em></span>
                    <span className="cw-kpi-k">{k}<span className="cr-kbar"><i style={{ width: `${pct(n, st.sent)}%` }} /></span></span>
                  </div>
                ))}
              </div>
            )}
            <div className="cr-hacts">
              <button type="button" className="cw-icon-btn cr-ib" onClick={exportXlsx} disabled={!all.length} aria-label="Export to Excel" title="Export to Excel"><Ico n="down" s={16} /></button>
              <button type="button" className="cw-icon-btn cr-ib" onClick={onEdit} aria-label="Settings" title="Settings"><Ico n="edit" s={15} /></button>
              <button type="button" className="cw-btn-primary cr-go" onClick={onCopy} title="Send it again — now, or on a new timing"><Ico n="repeat" s={14} />Send again</button>
            </div>
            <button type="button" className="cw-x" onClick={close} aria-label="Close"><Ico n="x" s={18} /></button>
          </div>
        </header>

        <div className="cw-layout cr-layout">
          <aside className="cw-side">
            <span className="cw-side-k">{camp ? "Campaign" : "Sequence"}</span>
            <nav className="cw-side-nav" ref={sideRef} role="tablist" aria-orientation="vertical">
              {ink && <span className="cw-side-ink" style={{ transform: `translateY(${ink.y}px)`, height: ink.h }} aria-hidden="true" />}
              {VIEWS.map((t, i) => (
                <div className={`cw-side-grp ${view === t.v ? "is-on" : ""}`} key={t.v}>
                  <button type="button" data-v={t.v} role="tab" aria-selected={view === t.v} className={`cw-side-item ${view === t.v ? "is-on" : ""}`} style={{ ["--i" as any]: i }} onClick={() => setView(t.v)} disabled={!all.length && t.v !== "over"}>
                    <i className="cw-side-ico"><Ico n={t.icon} s={15} /></i>
                    <span className="cw-side-t"><b>{t.label}</b></span>
                    {t.n != null && <em>{t.n}</em>}
                  </button>
                </div>
              ))}
            </nav>
            <div className="cw-side-foot">
              {st.auto > 0 && (
                <button type="button" role="switch" aria-checked={noAuto} className={`cw-side-health cr-filt ${noAuto ? "is-ok" : ""}`} onClick={() => setNoAuto(!noAuto)}
                  title="An open in the first minute is usually a company's mail filter checking the e-mail, not a person reading it.">
                  <span><b>{noAuto ? "Mail filters left out" : "Mail filters counted"}</b><small>{st.auto} open{st.auto === 1 ? "" : "s"} in the first minute</small></span>
                  <i className="cr-sw" aria-hidden="true" />
                </button>
              )}
              <button type="button" className="cw-side-health cr-upd" onClick={() => void load()} title="It updates by itself every minute">
                <Ico n="refresh" s={13} /><span><b>{upd || "Update"}</b><small>Updates every minute</small></span>
              </button>
            </div>
          </aside>

          <div className={`cw-body ${view !== "over" && all.length ? "is-fixed" : ""}`} ref={scRef}>
            <div className={`cw-panel cr-panel is-${view}`} key={view}>
              {rows == null ? <div className="cc-load"><span /><span /><span /><span /></div> : !all.length ? (
                <section className="cw-card cw-box cr-box">
                  <div className="cc-empty"><span className="cc-ico is-big"><Ico n="clock" s={20} /></span><b>Nothing sent yet</b><i>{going ? `${going} client${going === 1 ? "" : "s"} get it on the next hourly run.` : "Once it goes out, every e-mail shows here: who opened it, clicked and replied."}</i></div>
                </section>
              ) : view === "over" ? (<>
                <section className="cr-ov-hero">
                  {jClock && (
                    <div className="cr-ov-now">
                      <span className={`cr-clock-st ${jClock.done ? "is-done" : jClock.camp ? "is-live" : "is-on"}`}><i />{jClock.phase}</span>
                      <span className="cr-ov-day"><b>{jClock.title}</b><i>{jClock.sub}</i></span>
                      {jClock.nextMs && (
                        <button type="button" className="cr-ov-next" onClick={() => setView("journey")} title="See it on the journey">
                          <em>Next</em><b>{jClock.nextMs.label}</b><i>{jClock.nextWhen}{jClock.nextN ? ` · ${jClock.nextN} client${jClock.nextN === 1 ? "" : "s"}` : ""}</i><Ico n="arrow" s={13} />
                        </button>
                      )}
                    </div>
                  )}
                  <div className="cr-ov-fun">
                    {([
                      ["send", "Sent", String(st.sent), `${clientsN} client${clientsN === 1 ? "" : "s"}${st.failed ? ` · ${st.failed} failed` : ""}`, 100, "is-sent"],
                      ["eye", "Opened", `${pct(st.opened, st.sent)}%`, `${st.opened} e-mail${st.opened === 1 ? "" : "s"}`, pct(st.opened, st.sent), "is-opened"],
                      ["click", "Clicked", `${pct(st.clicked, st.sent)}%`, `${st.clicked} e-mail${st.clicked === 1 ? "" : "s"}`, pct(st.clicked, st.sent), "is-clicked"],
                      ["reply", "Replied", `${pct(st.replied, st.sent)}%`, `${st.replied} repl${st.replied === 1 ? "y" : "ies"}`, pct(st.replied, st.sent), "is-replied"],
                    ] as const).map(([ic, k, v, sub, w, cls], i) => (
                      <div key={k} className={`cr-ov-f ${cls}`} style={{ ["--i" as any]: i }}>
                        <span className="cr-ov-fk"><Ico n={ic} s={13} />{k}</span>
                        <b className="cr-ov-fv">{v}</b>
                        <span className="cr-ov-fb"><i style={{ width: `${Math.max(w, w ? 2 : 0)}%` }} /></span>
                        <span className="cr-ov-fs">{sub}</span>
                      </div>
                    ))}
                  </div>
                </section>

                <div className="cr-ov-row">
                  <section className="cw-card cw-box cr-box cr-ov-act">
                    <Sh icon="chart" tone="green" title="Activity" sub={time && time.peak.opens ? `Busiest ${time.step <= 36e5 ? `around ${time.lab(time.peak.at)}` : `on ${time.lab(time.peak.at)}`}` : "No opens yet"}>
                      <span className="cr-legend"><i className="is-o" />Opens<i className="is-rp" />Replies</span>
                    </Sh>
                    {time ? (
                      <div className="cr-chart">
                        <div className="cr-bars" style={{ ["--n" as any]: time.b.length }}>
                          {time.b.map((x, k) => (
                            <div key={k} className="cr-col" title={`${time.lab(x.at)}${time.step <= 36e5 ? ` ${dShort(new Date(x.at).toISOString())}` : ""} — ${x.opens} open${x.opens === 1 ? "" : "s"} · ${x.replies} repl${x.replies === 1 ? "y" : "ies"}`}>
                              <i className="is-o" style={{ height: `${(x.opens / time.max) * 100}%` }} />
                              <i className="is-rp" style={{ height: `${(x.replies / time.max) * 100}%` }} />
                            </div>
                          ))}
                        </div>
                        <div className="cr-ax">
                          {time.b.map((x, k) => { const every = Math.max(1, Math.ceil(time.b.length / 7)); return <span key={k}>{k % every === 0 ? time.lab(x.at) : ""}</span>; })}
                        </div>
                      </div>
                    ) : <p className="cc-muted">Nothing yet.</p>}
                  </section>

                  <section className="cw-card cw-box cr-box cr-ov-gl">
                    <Sh icon="flag" tone="violet" title="At a glance" sub={`${clientsN} client${clientsN === 1 ? "" : "s"} · ${byClient.filter((c) => c.best === "replied").length} replied`} />
                    <div className="cr-ov-list">
                      {([
                        { ic: "reply", tone: "is-good", n: byClient.filter((c) => c.best === "replied").length, t: (n: number) => `client${n === 1 ? "" : "s"} wrote back`, go: "clients" as View, show: true },
                        { ic: "eye", tone: "", n: openedClients, t: () => `of ${byClient.length} clients opened it`, go: "clients" as View, show: true },
                        { ic: "clock", tone: "is-mute", n: byClient.filter((c) => c.best === "sent").length, t: (n: number) => `client${n === 1 ? "" : "s"} haven't opened it yet`, go: "clients" as View, show: byClient.some((c) => c.best === "sent") },
                        { ic: "layers", tone: "", n: null, t: () => { const b = cmp?.rows.find((r) => r.k === bestK); return b ? `${b.name} does best · ${pct(b.s.replied, b.s.sent)}% replied` : ""; }, go: "cmp" as View, show: !!(cmp && bestK) },
                        { ic: "alert", tone: "is-warn", n: mOpen.length, t: (n: number) => `contact${n === 1 ? "" : "s"} to update (left, bounced)`, go: "changes" as View, show: mOpen.length > 0 },
                        { ic: "alert", tone: "is-warn", n: st.failed, t: (n: number) => `e-mail${n === 1 ? "" : "s"} couldn't go out`, go: "people" as View, show: st.failed > 0 },
                        { ic: "shield", tone: "is-mute", n: autoN, t: (n: number) => `automatic repl${n === 1 ? "y" : "ies"} not counted`, go: "people" as View, show: autoN > 0 },
                      ]).filter((x) => x.show).slice(0, 5).map((x, i) => (
                        <button key={i} type="button" className={`cr-ov-li ${x.tone}`} style={{ ["--i" as any]: i }} onClick={() => setView(x.go)}>
                          <span className="cr-ov-lic"><Ico n={x.ic as keyof typeof P} s={14} /></span>
                          <span className="cr-ov-lt">{x.n != null && <b>{x.n}</b>}{x.t(x.n ?? 0)}</span>
                          <Ico n="arrow" s={13} />
                        </button>
                      ))}
                    </div>
                  </section>
                </div>
              </>) : view === "journey" ? (
                <section className="cw-card cw-box cr-box cr-fill cr-jr">
                  {jClock && (
                    <div className={`cr-jtop ${jClock.camp ? "has-line" : ""} ${jClock.done ? "is-done" : ""}`}>
                      <div className="cr-jst" title={`${jClock.phase}: ${jClock.title} · ${jClock.sub}`}>
                        <span className="cr-jst-ph"><i />{jClock.phase}</span>
                        <b>{jClock.title}</b>
                        <span className="cr-jst-sub">{jClock.sub}</span>
                      </div>
                      {jClock.camp && <ClockLine c={jClock} />}
                    </div>
                  )}
                  <div className="cr-sk-wrap">
                    <div className="cr-jm-box">
                      <JourneyRoad total={jm.N} focusTo={focusIds ? focusReach : null}
                        stops={jm.stops.map((st, k): JrStop => ({
                          key: st.k, label: st.label, icon: <Ico n={st.ic} s={18} />, tone: st.k as JrStop["tone"], reached: st.reached, sub: st.sub || undefined, goal: st.k === "replied",
                          hit: !!focusIds && st.clients.some((c) => focusIds.includes(c.id)), off: !!focusIds && k > focusReach,
                          park: st.clients.length || st.k === "replied" ? {
                            label: st.k === "replied" ? `${st.clients.length} made it` : st.k === "start" ? `${st.clients.length} couldn't go out` : `${st.clients.length} stopped here`,
                            tone: st.park, selected: ringKey === st.park && !panelClient,
                            people: st.clients.map((r) => { const tb = taskBest(r); return { id: r.id, name: r.name, ring: tb, hit: !!focusIds?.includes(r.id),
                              title: `${r.name} — ${r.before != null ? `replied after ${r.before} e-mail${r.before === 1 ? "" : "s"}` : `${r.nRounds} e-mail${r.nRounds === 1 ? "" : "s"}`}${tb ? ` · task ${TASK_LABEL[tb].toLowerCase()}` : ""}` }; }),
                          } : undefined,
                        }))}
                        onStop={(st) => { const p2 = jm.stops.find((x) => x.k === st.key)?.park; if (p2) { setSelClient(null); setSelNode(p2); } }}
                        onPark={(st) => { const p2 = jm.stops.find((x) => x.k === st.key)?.park; if (p2) { setSelClient(null); setSelNode(p2); } }}
                        onPerson={(id) => setSelClient(id)} />
                    </div>
                    <aside className="cr-sk-side">
                      <div className="cr-sk-find">{search(jq, (v) => { setJq(v); setSelClient(null); }, "Find a client")}</div>
                      {panelClient ? (
                        <div className="cr-sk-pn" key={`c${panelClient.id}`}>
                          <header className="cr-sk-ph">
                            {selClient && <button type="button" className="cr-sk-x" onClick={() => setSelClient(null)} aria-label="Back"><span className="cr-flip"><Ico n="arrow" s={13} /></span></button>}
                            <span className="cr-av">{ini(panelClient.name)}</span>
                            <span className="cr-sk-pt"><b>{panelClient.name}</b><i>{OUT_LABEL[outOf(panelClient.best)]} · {panelClient.nRounds} e-mail{panelClient.nRounds === 1 ? "" : "s"}{nowAt(panelClient.id)}</i></span>
                          </header>
                          <div className={`cr-sk-big ${panelClient.before != null ? "is-ok" : ""}`}>
                            <b>{panelClient.before == null ? "No reply yet" : panelClient.before === 1 ? "Replied to the 1st e-mail" : `Replied after ${panelClient.before} e-mails`}</b>
                            <i>{panelClient.before == null ? `${panelClient.nRounds} e-mail${panelClient.nRounds === 1 ? "" : "s"} sent so far` : `${panelClient.before - 1} follow-up${panelClient.before - 1 === 1 ? "" : "s"} needed`}</i>
                          </div>
                          <ol className="cr-sk-tl">
                            {panelClient.rounds.map((x) => (
                              <li key={x.key} className={`is-${outOf(x.stage)}`}>
                                <em>{x.n}</em><span><b>{x.name}</b><i>{dFull(x.at)} · {x.people} {x.people === 1 ? "person" : "people"}</i></span><small>{OUT_LABEL[outOf(x.stage)]}</small>
                              </li>
                            ))}
                            {panelClient.tasks.map((t) => {
                              const s3 = taskState(t); const who = peopleName(t.assignee_id) || "Someone";
                              return (
                                <li key={t.id} className={`is-task is-t-${s3}`}>
                                  <em><Ico n="task" s={11} /></em><span><b>{t.title}</b><i>{who}{t.due_at ? ` · due ${dShort(t.due_at)}` : ""}</i></span><small>{TASK_LABEL[s3]}</small>
                                </li>
                              );
                            })}
                          </ol>
                          {panelClient.id !== "—" && <button type="button" className="cw-ghost cr-sk-open" onClick={() => onOpenClient(panelClient.id)}>Open the client<Ico n="arrow" s={13} /></button>}
                        </div>
                      ) : (
                        <div className="cr-sk-pn" key={`r${found.length > 1 ? "found" : ringKey}`}>
                          {found.length > 1 ? (
                            <header className="cr-sk-ph"><span className="cr-sk-pt"><i>Found</i><b>{found.length} clients</b></span></header>
                          ) : (
                            <div className="cr-rtabs" role="tablist" aria-label="Ended at">
                              {orb.rings.map((g) => (
                                <button key={g.k} type="button" role="tab" aria-selected={ringKey === g.k} className={`is-${g.k} ${ringKey === g.k ? "is-on" : ""}`} onClick={() => setSelNode(g.k)} disabled={!g.clients.length}>
                                  <i />{g.label}<em>{g.clients.length}</em>
                                </button>
                              ))}
                            </div>
                          )}
                          <div className="cr-sk-list">
                            {(found.length > 1 ? (found.map((c) => clientRow(c.id)).filter(Boolean) as JRow[]) : ringSel?.clients ?? []).map((r) => {
                              const tb = taskBest(r); const t0 = r.tasks[0];
                              return (
                                <button key={r.id} type="button" className="cr-sk-li" onClick={() => setSelClient(r.id)}>
                                  <span className={`cr-av is-sm is-${outOf(r.best)}`}>{ini(r.name)}</span>
                                  <span className="cr-sk-lt"><b>{r.name}</b>
                                    <i>{r.before != null ? `replied after ${r.before} e-mail${r.before === 1 ? "" : "s"}` : `${r.nRounds} e-mail${r.nRounds === 1 ? "" : "s"} · no reply`}{tb && t0 ? ` · task: ${(peopleName(t0.assignee_id) || "someone").split(" ")[0]} ${TASK_LABEL[tb].toLowerCase()}` : ""}</i></span>
                                  <span className="cr-sk-dots">{dotsOf(r)}</span>
                                </button>
                              );
                            })}
                            {ringSel && !ringSel.clients.length && found.length <= 1 && <p className="cc-muted is-pad">Nobody here.</p>}
                          </div>
                        </div>
                      )}
                    </aside>
                  </div>
                </section>
              ) : view === "people" ? (
                <section className={`cw-card cw-box cr-box cr-fill cr-pp ${mailFor ? "has-mail" : ""}`}>
                  <div className="cr-bar-top">{search(qq, setQq, "Search a person or client")}<span className="cr-mute">{pList.length} of {pRows.length} e-mails</span></div>
                  <div className="cr-tbl-sc">
                    <div className="cr-tr is-h">
                      <ColumnHead label="Person" view={pv} onView={setPv} rows={pSearched} fields={[PF.who]} className="cr-th" />
                      <ColumnHead label="Client" view={pv} onView={setPv} rows={pSearched} fields={[PF.client, PF.version]} className="cr-th" />
                      <ColumnHead label="Sent" view={pv} onView={setPv} rows={pSearched} fields={[PF.sent]} className="cr-th" />
                      <ColumnHead label="Opened" view={pv} onView={setPv} rows={pSearched} fields={[PF.opened]} className="cr-th" />
                      <ColumnHead label="Clicked" view={pv} onView={setPv} rows={pSearched} fields={[PF.clicked]} className="cr-th" />
                      <ColumnHead label="Replied" view={pv} onView={setPv} rows={pSearched} fields={[PF.replied]} className="cr-th" />
                      <ColumnHead label="Status" view={pv} onView={setPv} rows={pSearched} fields={[PF.stage]} className="cr-th" />
                    </div>
                    {pList.map((r) => {
                      const l = r.l;
                      return (
                        <div key={r.id} className={`cr-tr is-${r.stage} ${r.bot && noAuto ? "is-bot" : ""} ${mailFor?.id === l.id ? "is-sel" : ""}`}>
                          <span className="cr-td-p"><span className="cr-av is-sm">{ini(r.who.replace(/@.*/, ""))}</span><span><b>{r.who}</b>{r.named && <i>{r.email}</i>}</span></span>
                          <span className="cr-td-c">{l.client_id ? <button type="button" onClick={() => onOpenClient(l.client_id!)}>{r.client}</button> : "—"}{l.variant && <em>{l.variant}</em>}</span>
                          <span className="cr-td-d"><b>{dShort(l.sent_at)}</b><i>{dTime(l.sent_at)}</i></span>
                          <span className="cr-td-d">{l.opened_at ? <><b>{after(l.sent_at, l.opened_at)} later</b><i>{dShort(l.opened_at)}{Number(l.opens) > 1 ? ` · ${l.opens}×` : ""}{r.bot ? " · filter?" : ""}</i></> : <i>—</i>}</span>
                          <span className="cr-td-d">{l.clicked_at ? <><b>{dShort(l.clicked_at)}</b><i>{dTime(l.clicked_at)}{Number(l.clicks) > 1 ? ` · ${l.clicks}×` : ""}</i></> : <i>—</i>}</span>
                          <span className="cr-td-d">{l.replied_at || (l as Lg).auto_reply_at ? (
                            <button type="button" className={`cr-rp-b ${l.replied_at ? "" : "cr-auto"} ${mailFor?.id === l.id ? "is-on" : ""}`} onClick={() => setMailFor(mailFor?.id === l.id ? null : l)}
                              title={l.replied_at ? "Read what they wrote" : "Out of office or another automatic answer: it doesn't count as a reply — read it"}>
                              <b>{l.replied_at ? dShort(l.replied_at) : "Auto-reply"}<Ico n="mail" s={11} /></b><i>{l.replied_at ? dTime(l.replied_at) : `${dShort((l as Lg).auto_reply_at)} · ${dTime((l as Lg).auto_reply_at)}`}</i>
                            </button>
                          ) : <i>—</i>}</span>
                          <span className="cr-td-s">{(l as Lg).bounced_at ? <em className="cr-tag is-failed" title={`Came back undelivered ${dFull((l as Lg).bounced_at)}`}>Bounced</em> : <em className={`cr-tag is-${r.stage}`}>{STAGE_LABEL[r.stage]}</em>}{l.error && <i title={l.error}>{l.error}</i>}</span>
                        </div>
                      );
                    })}
                    {!pList.length && <p className="cc-muted is-pad">No one here.</p>}
                  </div>
                  {mailFor && (() => {
                    const cl = client(mailFor.client_id); const got = mCur?.ext ? mBody[mCur.ext] : undefined;
                    return (
                      <aside className={`cr-mail ${inbox && !inbox.length ? "is-empty" : ""}`} role="dialog" aria-label="What they wrote" key={mailFor.id}>
                        <header className="cr-mail-h">
                          <span className="cr-av">{ini(cl?.name ?? "?")}</span>
                          <span className="cr-sk-pt"><b>{cl?.name ?? "—"}</b><i>What came in after the e-mail of {dShort(mailFor.sent_at)} · {dTime(mailFor.sent_at)}</i></span>
                          <button type="button" className="cr-sk-x" onClick={() => setMailFor(null)} aria-label="Close (Esc)" title="Close (Esc)"><Ico n="x" s={14} /></button>
                        </header>
                        {inbox == null ? <div className="cc-load"><span /><span /></div> : !inbox.length ? (
                          <p className="cc-muted is-pad">Nothing from them in the mailboxes we read.</p>
                        ) : (<>
                          {inbox.length > 1 && (
                            <div className="cr-mail-list" role="listbox" aria-label="Their e-mails">
                              {inbox.map((m) => (
                                <button key={m.id} type="button" role="option" aria-selected={m.id === mSel} className={`cr-mail-li ${m.id === mSel ? "is-on" : ""} ${m.auto ? "is-auto" : ""}`} onClick={() => setMSel(m.id)}>
                                  <span className="cr-mail-lt"><b>{m.name || m.from || "—"}</b><i>{m.subject || "(no subject)"}</i></span>
                                  {m.auto && <em className="cr-mail-tag">{m.auto === "auto" ? "Automatic" : m.auto === "left_company" ? "Left" : "Bounced"}</em>}
                                  <small>{dShort(m.at)} · {dTime(m.at)}</small>
                                </button>
                              ))}
                            </div>
                          )}
                          {mCur && (
                            <article className="cr-mail-msg">
                              <div className="cr-mail-mh">
                                <b>{got?.m?.subject || mCur.subject || "(no subject)"}</b>
                                <span><em>{got?.m?.fromName || mCur.name || got?.m?.from || mCur.from}</em>{(got?.m?.from || mCur.from) && <i>&lt;{got?.m?.from || mCur.from}&gt;</i>}</span>
                                <i>{dFull(got?.m?.received || mCur.at)}{got?.m?.to?.length ? ` · to ${got.m.to.join(", ")}` : ""}</i>
                                {mCur.auto && <p className="cr-mail-note"><Ico n="alert" s={12} />{mCur.auto === "auto" ? "An automatic reply: it doesn't count as a reply." : mCur.auto === "left_company" ? "Their mailbox says this person left: see To update." : "It came back undelivered: see To update."}</p>}
                              </div>
                              <div className="cr-mail-b">
                                {got?.m?.html ? <iframe className="cr-mail-fr" sandbox="" srcDoc={mailDoc(got.m.html)} title="The e-mail" />
                                  : got?.m?.text ? <div className="cr-mail-txt">{got.m.text}</div>
                                  : got?.busy || (!got && mCur.ext) ? <div className="cc-load"><span /><span /><span /></div>
                                  : (<>
                                    {mCur.preview ? <div className="cr-mail-txt">{mCur.preview}<span className="cr-mail-cut">…</span></div> : <p className="cc-muted">Only the subject is known.</p>}
                                    {got?.err && <p className="cr-mail-note is-soft">{got.err}{mCur.preview ? " These are its first lines." : ""}</p>}
                                  </>)}
                              </div>
                            </article>
                          )}
                        </>)}
                        {cl && <footer className="cr-mail-f"><button type="button" className="cw-ghost" onClick={() => onOpenClient(cl.id)}>Open the client<Ico n="arrow" s={13} /></button></footer>}
                      </aside>
                    );
                  })()}
                </section>
              ) : view === "clients" ? (
                <section className="cw-card cw-box cr-box cr-fill">
                  <div className="cr-bar-top">{search(qq, setQq, "Search a client")}<span className="cr-mute">{cList.length} of {cRows.length} clients</span></div>
                  <div className="cr-tbl-sc">
                    <div className="cr-tr is-h is-cl">
                      <ColumnHead label="Client" view={cv} onView={setCv} rows={cSearched} fields={[CF.name]} className="cr-th" />
                      <ColumnHead label="Ended at" view={cv} onView={setCv} rows={cSearched} fields={[CF.best]} className="cr-th" />
                      <ColumnHead label="Sent" view={cv} onView={setCv} rows={cSearched} fields={[CF.sent]} className="cr-th" />
                      <ColumnHead label="Opened" view={cv} onView={setCv} rows={cSearched} fields={[CF.opened]} className="cr-th" />
                      <ColumnHead label="Clicked" view={cv} onView={setCv} rows={cSearched} fields={[CF.clicked]} className="cr-th" />
                      <ColumnHead label="Replied" view={cv} onView={setCv} rows={cSearched} fields={[CF.replied]} className="cr-th" />
                      <ColumnHead label="Last activity" view={cv} onView={setCv} rows={cSearched} fields={[CF.last]} className="cr-th" />
                    </div>
                    {cList.map((r) => (
                      <button key={r.id} type="button" className={`cr-tr is-cl is-${r.best}`} onClick={() => r.id !== "—" && onOpenClient(r.id)} disabled={r.id === "—"}>
                        <span className="cr-td-p"><span className="cr-av is-sm">{ini(r.name)}</span><span><b>{r.name}</b><i>{r.n} e-mail{r.n === 1 ? "" : "s"}</i></span></span>
                        <span className="cr-td-s"><em className={`cr-tag is-${r.best}`}>{STAGE_LABEL[r.best]}</em></span>
                        <span className="cr-td-n">{r.sent}</span>
                        <span className="cr-td-n">{r.opened}<span className="cr-dots" aria-hidden="true">{Array.from({ length: Math.min(r.sent, 6) }, (_, k) => <i key={k} className={k < r.opened ? "is-on" : ""} />)}</span></span>
                        <span className="cr-td-n">{r.clicked || "—"}</span>
                        <span className="cr-td-n">{r.replied || "—"}</span>
                        <span className="cr-td-d">{r.last ? <><b>{dShort(r.last)}</b><i>{dTime(r.last)}</i></> : <i>—</i>}</span>
                      </button>
                    ))}
                    {!cList.length && <p className="cc-muted is-pad">No client here.</p>}
                  </div>
                </section>
              ) : view === "changes" ? (
                <section className="cw-card cw-box cr-box cr-fill cr-mi">
                  <div className="cr-bar-top">
                    {search(miQ, setMiQ, "Find a person or client")}
                    <div className="cr-rtabs cr-mi-tabs" role="tablist" aria-label="Show">
                      <button type="button" role="tab" aria-selected={miTab === "open"} className={miTab === "open" ? "is-on" : ""} onClick={() => setMiTab("open")}>To look at<em>{mOpen.length}</em></button>
                      <button type="button" role="tab" aria-selected={miTab === "done"} className={miTab === "done" ? "is-on" : ""} onClick={() => setMiTab("done")}>Dealt with<em>{mIssues.length - mOpen.length}</em></button>
                    </div>
                    <div className="cr-jr-facts cr-mi-facts">
                      <span className="cr-fact" title="Out of office and other automatic answers: they don't count as replies or opens"><em><Ico n="reply" s={12} /></em><span><b>{autoN} automatic repl{autoN === 1 ? "y" : "ies"}</b><i>not counted as replies</i></span></span>
                      <span className="cr-fact"><em><Ico n="alert" s={12} /></em><span><b>{bouncedN} bounced</b><i>came back undelivered</i></span></span>
                    </div>
                    <button type="button" className="cw-ghost cr-mi-check" onClick={() => void miCheck()} disabled={!!miChecking}><Ico n="refresh" s={13} />{miChecking ?? "Check mailboxes"}</button>
                  </div>
                  {issues == null ? <div className="cc-load"><span /><span /><span /></div> : !miShown.length ? (
                    <div className="cc-empty cr-mi-empty"><span className="cc-ico is-big"><Ico n={miTab === "open" ? "check" : "clock"} s={20} /></span>
                      <b>{miTab === "open" ? (mIssues.length ? "Nothing left to look at" : "Nothing came back") : "Nothing dealt with yet"}</b>
                      <i>{miTab === "open" ? "When a client's mailbox answers that someone left, or an address doesn't exist any more, it shows here to update or remove the contact." : "Contacts you update, remove or leave as they are show here."}</i></div>
                  ) : (
                    <div className="cr-sk-wrap cr-mi-wrap">
                      <div className="cr-mi-list" role="listbox" aria-label="Contact changes">
                        {miShown.map((i) => {
                          const k = MI_KIND[i.kind]; const who = whoOf(i);
                          return (
                            <button key={i.id} type="button" role="option" aria-selected={miCur?.id === i.id} className={`cr-mi-li is-${i.kind} ${miCur?.id === i.id ? "is-on" : ""}`} onClick={() => setMiSel(i.id)}>
                              <span className={`cr-av is-sm cr-mi-av is-${i.kind}`}>{ini(who.replace(/@.*/, ""))}</span>
                              <span className="cr-sk-lt"><b>{who}</b><i>{who !== i.email ? `${i.email} · ` : ""}{client(i.client_id)?.name ?? "—"}</i></span>
                              <em className={`cr-mi-tag is-${i.status === "open" ? i.kind : i.status}`}>{i.status === "open" ? k.t : MI_DONE[i.status]}</em>
                              <small className="cr-mi-when">{dShort(i.received_at)}</small>
                            </button>
                          );
                        })}
                      </div>
                      {miCur && (() => {
                        const i = miCur; const k = MI_KIND[i.kind]; const who = whoOf(i); const cl = client(i.client_id);
                        const sameMail = lce(miMail) === i.email;
                        return (
                          <aside className="cr-sk-side cr-mi-side">
                            <div className="cr-sk-pn" key={i.id}>
                              <header className="cr-sk-ph">
                                <span className={`cr-av cr-mi-av is-${i.kind}`}>{ini(who.replace(/@.*/, ""))}</span>
                                <span className="cr-sk-pt"><b title={who}>{who}</b><i>{i.email}{cl ? ` · ${cl.name}` : ""}</i></span>
                                {cl && <button type="button" className="cr-sk-x" onClick={() => onOpenClient(cl.id)} aria-label="Open the client" title="Open the client"><Ico n="arrow" s={13} /></button>}
                              </header>
                              <div className={`cr-mi-big is-${i.kind}`}>
                                <span className="cr-mi-bico"><Ico n={k.ic} s={16} /></span>
                                <span><b>{k.t}</b><i>{k.d}</i></span>
                              </div>
                              <figure className="cr-mi-quote">
                                <figcaption><b>{i.subject || "(no subject)"}</b><i>{dFull(i.received_at)}{Number(i.seen) > 1 ? ` · ${i.seen} times` : ""}</i></figcaption>
                                <blockquote>{i.detail || "—"}</blockquote>
                              </figure>
                              {i.status === "open" ? (
                                <div className="cr-mi-form">
                                  <span className="cr-mi-k">{i.kind === "left_company" ? "Who to write to now" : "The right address"}{i.suggested_email ? <em>found in their answer</em> : null}</span>
                                  <label className="cr-mi-in"><span>Name</span><input value={miName} onChange={(e) => setMiName(e.target.value)} placeholder={i.kind === "left_company" ? "The new person" : who !== i.email ? who : "Their name"} /></label>
                                  <label className="cr-mi-in"><span>E-mail</span><input type="email" value={miMail} onChange={(e) => setMiMail(e.target.value)} placeholder="name@company.com" /></label>
                                  <div className="cr-mi-acts">
                                    <button type="button" className="cw-btn-primary cr-go" disabled={miBusy || !EMAIL_OK.test(lce(miMail)) || sameMail} onClick={() => void miUpdate(i)}><Ico n="check" s={14} />Update the contact</button>
                                    <button type="button" className="cw-ghost" disabled={miBusy} onClick={() => void miRun(async () => { await resolve(i, "ignored"); return "Left as it is."; })}>Leave it</button>
                                  </div>
                                  {miAsk ? (
                                    <div className="cr-mi-ask" role="alertdialog" aria-label="Remove the contact">
                                      <b>Remove {who}?</b>
                                      <i>{i.email} is deleted from Contacts{cl ? ` and from ${cl.name}'s people` : ""}. It can't be undone.</i>
                                      <span><button type="button" className="cr-mi-del" disabled={miBusy} onClick={() => void miRemove(i)}><Ico n="trash" s={13} />Remove</button><button type="button" className="cw-ghost" onClick={() => setMiAsk(false)}>Cancel</button></span>
                                    </div>
                                  ) : (
                                    <button type="button" className="cr-mi-rm" disabled={miBusy} onClick={() => { setMiAsk(true); window.setTimeout(() => document.querySelector(".cr-mi-ask")?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60); }}><Ico n="trash" s={13} />Remove the contact</button>
                                  )}
                                </div>
                              ) : (
                                <div className="cr-mi-done">
                                  <b>{MI_DONE[i.status]}{i.status === "updated" && i.new_email ? `: now ${i.new_email}` : ""}</b>
                                  <i>{dFull(i.resolved_at)}</i>
                                  {i.status === "ignored" && <button type="button" className="cw-ghost" disabled={miBusy} onClick={() => void miRun(async () => { await resolve(i, "open"); return "Back in the list to look at."; })}>Look at it again</button>}
                                </div>
                              )}
                            </div>
                          </aside>
                        );
                      })()}
                    </div>
                  )}
                  {miMsg && <p className={`cr-mi-msg ${miMsg.ok ? "is-ok" : "is-err"}`} role="status" key={miMsg.t}><Ico n={miMsg.ok ? "check" : "alert"} s={13} />{miMsg.t}</p>}
                </section>
              ) : view === "audience" ? (
                <CsAudienceMaker q={q} rows={all} templates={templates} clients={clients} noAuto={noAuto} isBot={ccAuto}
                  badEmails={new Set(mIssues.filter((i) => i.status !== "ignored").map((i) => i.email))} onSaved={(r) => onAudience?.(r)} />
              ) : (
                <section className="cw-card cw-box cr-box cr-fill">
                  <div className="cr-bar-top">{search(qq, setQq, cmp?.t === "Versions" ? "Search a version" : "Search an e-mail")}<span className="cr-mute">{bestK ? `${cmp?.rows.find((r) => r.k === bestK)?.name} does best` : cmp?.hint}</span></div>
                  <div className="cr-tbl-sc">
                    <div className="cr-tr is-h is-v">
                      <ColumnHead label={VF.name.label} view={vv} onView={setVv} rows={vRows} fields={[VF.name]} className="cr-th" />
                      <ColumnHead label="Sent" view={vv} onView={setVv} rows={vRows} fields={[VF.sent]} className="cr-th" />
                      <ColumnHead label="Opened" view={vv} onView={setVv} rows={vRows} fields={[VF.opened]} className="cr-th" />
                      <ColumnHead label="Clicked" view={vv} onView={setVv} rows={vRows} fields={[VF.clicked]} className="cr-th" />
                      <ColumnHead label="Replied" view={vv} onView={setVv} rows={vRows} fields={[VF.replied]} className="cr-th" />
                    </div>
                    {vList.map((r) => (
                      <div key={r.k} className={`cr-tr is-v ${bestK === r.k ? "is-best" : ""}`}>
                        <span className="cr-td-p"><span className="cr-av is-sm"><Ico n={cmp?.ic ?? "layers"} s={13} /></span><span><b>{r.name}</b>{bestK === r.k && <i className="is-best">Does best</i>}</span></span>
                        <span className="cr-td-n">{r.sent}</span>
                        {([["o", r.opened], ["c", r.clicked], ["rp", r.replied]] as const).map(([k, v]) => (
                          <span key={k} className="cr-cmp-v"><b>{v}%</b><span className={`cr-bar is-sm is-${k}`}><i style={{ width: `${v}%` }} /></span></span>
                        ))}
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
