/* eslint-disable @typescript-eslint/no-explicit-any */
/* =====================================================================
   Customer success › E-mails › Audiences (2026-11-29, 166_cs_audiences.sql)
   · a saved audience is either a rule (priorities, health, types, picked clients) or a fixed list of people;
   · a list of people is usually made from a campaign that went out: "everyone who replied to e-mail 2",
     "opened but didn't reply in the last week"… (CsAudienceMaker, in the campaign's report);
   · a campaign takes one in its first step (csAudienceApply: it copies it into the campaign's own audience).
   ===================================================================== */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "../../../components/api/supabase";
import type { CsAudience, CsMailLog, CsSequence, CsTemplate } from "./useClientsData";
import { OfferRuleChips } from "./CsOfferMatrix";
import { csOfferingName, useCsOfferings } from "./csOfferings";
import "./CsAudiences.css";

export interface CsAudienceMember { client_id: string | null; email: string; name?: string | null }
export interface CsAudienceRec {
  id: string; name: string; description: string | null; kind: "rules" | "people";
  rules: CsAudience; members: CsAudienceMember[];
  source_sequence_id: string | null; source_filter: any; created_by: string | null; created_at: string; updated_at?: string;
}
export const NEEDS_AUDIENCES = "Saved audiences need 166_cs_audiences.sql in Supabase.";

export async function loadCsAudiences(): Promise<{ rows: CsAudienceRec[]; ready: boolean }> {
  const { data, error } = await supabase.from("cs_audiences").select("*").order("created_at", { ascending: false });
  if (error) return { rows: [], ready: !/cs_audiences|relation|schema cache/i.test(error.message) };
  return { rows: ((data ?? []) as any[]).map((r) => ({ ...r, rules: r.rules ?? {}, members: Array.isArray(r.members) ? r.members : [] })), ready: true };
}
export async function saveCsAudience(r: Partial<CsAudienceRec>): Promise<{ row: CsAudienceRec | null; error: string | null }> {
  const body: any = { name: (r.name ?? "").trim() || "New audience", description: r.description ?? null, kind: r.kind ?? "rules", rules: r.rules ?? {}, members: r.members ?? [],
    source_sequence_id: r.source_sequence_id ?? null, source_filter: r.source_filter ?? null, updated_at: new Date().toISOString() };
  const res = r.id ? await supabase.from("cs_audiences").update(body).eq("id", r.id).select().single() : await supabase.from("cs_audiences").insert(body).select().single();
  if (res.error) return { row: null, error: /cs_audiences|relation|schema cache/i.test(res.error.message) ? NEEDS_AUDIENCES : res.error.message };
  const d = res.data as any;
  return { row: { ...d, rules: d.rules ?? {}, members: Array.isArray(d.members) ? d.members : [] }, error: null };
}
export async function deleteCsAudience(id: string): Promise<string | null> {
  const { error } = await supabase.from("cs_audiences").delete().eq("id", id);
  return error ? error.message : null;
}

/** What a campaign's audience becomes when it takes a saved one: a rule stays a rule; a list of people becomes
 *  "only these clients", every address of theirs that isn't on the list switched off, sent to all of them. */
export function csAudienceApply(rec: CsAudienceRec, accounts: { id: string; contacts: { email?: string | null }[] }[]):
  { who: "filters" | "picked"; audience: CsAudience & { audience_id?: string; audience_name?: string }; recipients?: "all" } {
  const tag = { audience_id: rec.id, audience_name: rec.name };
  if (rec.kind === "rules") {
    const r = rec.rules ?? {};
    const picked = (r.clients ?? []).length > 0;
    return { who: picked ? "picked" : "filters", audience: { ...r, exclude_emails: r.exclude_emails ?? [], ...tag } };
  }
  const keep = new Set(rec.members.map((m) => m.email.trim().toLowerCase()));
  const ids = [...new Set(rec.members.map((m) => m.client_id).filter(Boolean))] as string[];
  const off = new Set<string>();
  for (const id of ids) {
    const c = accounts.find((x) => x.id === id);
    for (const ct of c?.contacts ?? []) { const e = String(ct.email ?? "").trim().toLowerCase(); if (e && /@/.test(e) && !keep.has(e)) off.add(e); }
  }
  return { who: "picked", audience: { clients: ids, exclude: [], exclude_emails: [...off], ...tag }, recipients: "all" };
}

/* ---- small icons ---- */
const AP: Record<string, string> = {
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  plus: "M12 5v14M5 12h14", check: "M20 6 9 17l-5-5", x: "M6 6l12 12M18 6L6 18", trash: "M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z", send: "M22 2 11 13M22 2l-7 20-4-9-9-4z", filter: "M3 5h18l-7 8v6l-4 2v-8z",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6", grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3", building: "M3 21h18M5 21V7l7-4 7 4v14M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1",
};
const Ai = ({ n, s = 14 }: { n: keyof typeof AP; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={AP[n]} /></svg>
);
const ms = (s: string | null | undefined) => (s ? new Date(s).getTime() : NaN);
const dShort = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—");
const lc = (s: unknown) => String(s ?? "").trim().toLowerCase();

/* =====================================================================
   The maker: an audience out of a campaign that went out
   ===================================================================== */
type Ev = "sent" | "opened" | "not_opened" | "clicked" | "not_clicked" | "replied" | "not_replied" | "auto" | "failed";
const EVS: { k: Ev; label: string; hint: string }[] = [
  { k: "sent", label: "Got it", hint: "it reached them" },
  { k: "opened", label: "Opened", hint: "pictures loaded" },
  { k: "not_opened", label: "Didn't open", hint: "got it, never opened" },
  { k: "clicked", label: "Clicked", hint: "a link in it" },
  { k: "not_clicked", label: "Didn't click", hint: "got it, no click" },
  { k: "replied", label: "Replied", hint: "a real answer" },
  { k: "not_replied", label: "Didn't reply", hint: "got it, no answer" },
  { k: "auto", label: "Automatic reply", hint: "out of office…" },
  { k: "failed", label: "Didn't arrive", hint: "failed or bounced" },
];
const Row = ({ k, children }: { k: string; children: ReactNode }) => <div className="au-r"><span className="au-k">{k}</span><div className="au-v">{children}</div></div>;
type Pr = { email: string; name: string; client_id: string | null; rows: CsMailLog[] };

export function CsAudienceMaker({ q, rows, templates, clients, badEmails, noAuto, isBot, onSaved }: {
  q: CsSequence; rows: CsMailLog[]; templates: CsTemplate[];
  clients: { id: string; name: string; contacts: { name?: string; email?: string }[] }[];
  /** addresses that came back as gone / left (To update): left out by default */
  badEmails: Set<string>;
  noAuto: boolean; isBot: (l: CsMailLog) => boolean;
  onSaved: (r: CsAudienceRec) => void;
}) {
  const tplName = (id: string | null | undefined) => templates.find((t) => t.id === id)?.name ?? "Deleted blueprint";
  /* the e-mails ("phases") it sent, in the order of its steps */
  const phases = useMemo(() => {
    const order = ((q.flow?.nodes ?? []) as any[]).filter((n) => n?.type === "email").map((n) => String(n.id));
    const m = new Map<string, { k: string; tpl: string | null; first: number; n: number }>();
    for (const l of rows) {
      const k = l.node || l.template_id || "—";
      const x = m.get(k) ?? { k, tpl: l.template_id, first: ms(l.sent_at), n: 0 };
      x.n++; x.first = Math.min(x.first, ms(l.sent_at) || Infinity); m.set(k, x);
    }
    return [...m.values()].sort((a, b) => {
      const ia = order.indexOf(a.k), ib = order.indexOf(b.k);
      return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib) || a.first - b.first;
    }).map((x, i) => ({ ...x, label: `E-mail ${i + 1}`, sub: tplName(x.tpl) }));
  }, [rows, q.flow]); // eslint-disable-line react-hooks/exhaustive-deps
  const versions = useMemo(() => [...new Set(rows.map((l) => l.variant || "Main version"))], [rows]);

  const [evs, setEvs] = useState<Ev[]>(["replied"]);
  const [match, setMatch] = useState<"any" | "all">("any");
  const [steps, setSteps] = useState<string[]>([]);
  const [vers, setVers] = useState<string[]>([]);
  const [dateOf, setDateOf] = useState<"sent" | "event">("event");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [cls, setCls] = useState<string[]>([]);
  const [noBad, setNoBad] = useState(true);
  const [level, setLevel] = useState<"people" | "clients">("people");
  const [name, setName] = useState("");
  const [named, setNamed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [find, setFind] = useState("");
  const flip = <T,>(xs: T[], v: T) => (xs.includes(v) ? xs.filter((x) => x !== v) : [...xs, v]);

  /* everyone it went to, with their rows of the chosen e-mails / versions */
  const people = useMemo(() => {
    const m = new Map<string, Pr>();
    for (const l of rows) {
      if (steps.length && !steps.includes(l.node || l.template_id || "—")) continue;
      if (vers.length && !vers.includes(l.variant || "Main version")) continue;
      if (cls.length && !cls.includes(l.client_id ?? "")) continue;
      for (const e of l.to_emails ?? []) {
        const k = lc(e); if (!k) continue;
        const c = clients.find((x) => x.id === l.client_id);
        const nm = c?.contacts.find((x) => lc(x.email) === k)?.name ?? "";
        const p = m.get(k) ?? { email: k, name: nm, client_id: l.client_id, rows: [] };
        p.rows.push(l); m.set(k, p);
      }
    }
    return [...m.values()];
  }, [rows, steps, vers, cls, clients]);

  const t0 = from ? new Date(from + "T00:00:00").getTime() : -Infinity;
  const t1 = to ? new Date(to + "T23:59:59").getTime() : Infinity;
  const inRange = (s: string | null | undefined) => { const t = ms(s); return Number.isFinite(t) && t >= t0 && t <= t1; };
  const evAt = (l: CsMailLog, e: Ev): string | null => {
    const x = l as any;
    const bot = noAuto && isBot(l);
    switch (e) {
      case "sent": return l.status === "sent" ? l.sent_at : null;
      case "opened": return l.opened_at && !bot ? l.opened_at : null;
      case "clicked": return l.clicked_at && !bot ? l.clicked_at : null;
      case "replied": return l.replied_at ?? null;
      case "auto": return x.auto_reply_at ?? null;
      case "failed": return l.status === "failed" || x.bounced_at ? (x.bounced_at ?? l.sent_at) : null;
      default: return null;
    }
  };
  const holds = (p: Pr, e: Ev): boolean => {
    const dated = (from || to);
    if (e.startsWith("not_")) {
      const pos = e.slice(4) as Ev;
      const got = p.rows.filter((l) => l.status === "sent" && (!dated || inRange(l.sent_at)));
      return got.length > 0 && !got.some((l) => evAt(l, pos));
    }
    return p.rows.some((l) => { const at = evAt(l, e); if (!at) return false; return !dated || inRange(dateOf === "event" ? at : l.sent_at); });
  };
  const kept = people.filter((p) => (!noBad || !badEmails.has(p.email)) && (!evs.length || (match === "any" ? evs.some((e) => holds(p, e)) : evs.every((e) => holds(p, e)))));
  const nClients = new Set(kept.map((p) => p.client_id).filter(Boolean)).size;
  const clientName = (id: string | null) => clients.find((c) => c.id === id)?.name ?? "—";

  /* a name that says what it is, until it's written by hand */
  const auto = useMemo(() => {
    const what = evs.length ? evs.map((e) => EVS.find((x) => x.k === e)!.label.toLowerCase()).join(match === "any" ? " or " : " and ") : "got it";
    const st = steps.length ? ` · ${steps.map((s) => phases.find((x) => x.k === s)?.label ?? "").join(", ")}` : "";
    return `${what[0].toUpperCase()}${what.slice(1)}${st} — ${q.name || "campaign"}`;
  }, [evs, match, steps, phases, q.name]);
  useEffect(() => { if (!named) setName(auto); }, [auto, named]);

  const save = async () => {
    if (!kept.length) return;
    setBusy(true); setMsg(null);
    const filter = { events: evs, match, steps, versions: vers, date_of: dateOf, from: from || null, to: to || null, clients: cls, leave_out_gone: noBad, level };
    const rec: Partial<CsAudienceRec> = level === "clients"
      ? { name, kind: "rules", rules: { clients: [...new Set(kept.map((p) => p.client_id).filter(Boolean))] as string[] }, members: [], source_sequence_id: q.id, source_filter: filter,
          description: `${nClients} client${nClients === 1 ? "" : "s"} from “${q.name}”` }
      : { name, kind: "people", members: kept.map((p) => ({ client_id: p.client_id, email: p.email, name: p.name || null })), source_sequence_id: q.id, source_filter: filter,
          description: `${kept.length} ${kept.length === 1 ? "person" : "people"} at ${nClients} client${nClients === 1 ? "" : "s"} from “${q.name}”` };
    const r = await saveCsAudience(rec);
    setBusy(false);
    if (r.error || !r.row) { setMsg({ ok: false, t: r.error ?? "Couldn't save it." }); return; }
    setMsg({ ok: true, t: `Saved “${r.row.name}” — it's in E-mails › Audiences, ready for a new campaign.` });
    onSaved(r.row);
  };

  const shown = find.trim() ? kept.filter((p) => `${p.name} ${p.email} ${clientName(p.client_id)}`.toLowerCase().includes(find.trim().toLowerCase())) : kept;
  const badge = (p: Pr) => {
    const has = (e: Ev) => p.rows.some((l) => evAt(l, e));
    return (
      <span className="au-tags">
        {has("replied") ? <em className="is-replied">Replied</em> : has("clicked") ? <em className="is-clicked">Clicked</em> : has("opened") ? <em className="is-opened">Opened</em> : has("sent") ? <em className="is-sent">Got it</em> : null}
        {has("auto") && <em className="is-auto">Auto-reply</em>}
        {has("failed") && <em className="is-failed">Didn't arrive</em>}
      </span>
    );
  };

  return (
    <section className="cw-card cw-box cr-box cr-fill au-mk">
      <div className="au-mk-b">
        <div className="au-form">
          <header className="au-h"><span className="au-hi"><Ai n="users" s={16} /></span><div><b>Create an audience from this campaign</b><i>Pick who — it's saved as a list of people you can send a new campaign to.</i></div></header>
          <Row k="Who">
            <div className="au-chips">
              {EVS.map((e) => <button key={e.k} type="button" className={`au-chip ${evs.includes(e.k) ? "is-on" : ""}`} onClick={() => setEvs((x) => flip(x, e.k))} title={e.hint}>{evs.includes(e.k) && <Ai n="check" s={11} />}{e.label}</button>)}
            </div>
            {evs.length > 1 && (
              <div className="au-seg" role="radiogroup" aria-label="Match">
                <button type="button" role="radio" aria-checked={match === "any"} className={match === "any" ? "is-on" : ""} onClick={() => setMatch("any")}>Any of them</button>
                <button type="button" role="radio" aria-checked={match === "all"} className={match === "all" ? "is-on" : ""} onClick={() => setMatch("all")}>All of them</button>
              </div>
            )}
          </Row>
          {phases.length > 1 && (
            <Row k="E-mail">
              <div className="au-chips">
                <button type="button" className={`au-chip ${!steps.length ? "is-on" : ""}`} onClick={() => setSteps([])}>Any e-mail</button>
                {phases.map((p) => <button key={p.k} type="button" className={`au-chip ${steps.includes(p.k) ? "is-on" : ""}`} onClick={() => setSteps((x) => flip(x, p.k))} title={p.sub}><b>{p.label}</b><i>{p.sub}</i></button>)}
              </div>
            </Row>
          )}
          {versions.length > 1 && (
            <Row k="Version">
              <div className="au-chips">
                <button type="button" className={`au-chip ${!vers.length ? "is-on" : ""}`} onClick={() => setVers([])}>Any version</button>
                {versions.map((v) => <button key={v} type="button" className={`au-chip ${vers.includes(v) ? "is-on" : ""}`} onClick={() => setVers((x) => flip(x, v))}>{v}</button>)}
              </div>
            </Row>
          )}
          <Row k="When">
            <div className="au-when">
              <div className="au-seg" role="radiogroup" aria-label="Date of">
                <button type="button" role="radio" aria-checked={dateOf === "event"} className={dateOf === "event" ? "is-on" : ""} onClick={() => setDateOf("event")}>They did it</button>
                <button type="button" role="radio" aria-checked={dateOf === "sent"} className={dateOf === "sent" ? "is-on" : ""} onClick={() => setDateOf("sent")}>It was sent</button>
              </div>
              <label className="au-date"><span>from</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
              <label className="au-date"><span>to</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
              {(from || to) && <button type="button" className="au-link" onClick={() => { setFrom(""); setTo(""); }}>Any time</button>}
            </div>
          </Row>
          <Row k="Clients">
            <select className="au-sel" value="" onChange={(e) => { const v = e.target.value; if (v) setCls((x) => (x.includes(v) ? x : [...x, v])); }}>
              <option value="">{cls.length ? "Add a client…" : "Every client"}</option>
              {[...new Set(rows.map((l) => l.client_id).filter(Boolean))].map((id) => ({ id: id as string, n: clientName(id as string) })).sort((a, b) => a.n.localeCompare(b.n)).map((c) => <option key={c.id} value={c.id}>{c.n}</option>)}
            </select>
            {cls.map((id) => <button key={id} type="button" className="au-chip is-on" onClick={() => setCls((x) => x.filter((y) => y !== id))}>{clientName(id)}<Ai n="x" s={11} /></button>)}
          </Row>
          <Row k="Leave out">
            <label className="au-check"><input type="checkbox" checked={noBad} onChange={(e) => setNoBad(e.target.checked)} /><span>Addresses in “To update” (left the company, gone, bounced){badEmails.size ? ` · ${[...badEmails].filter((e) => people.some((p) => p.email === e)).length}` : ""}</span></label>
          </Row>
          <Row k="Save as">
            <div className="au-seg" role="radiogroup" aria-label="Level">
              <button type="button" role="radio" aria-checked={level === "people"} className={level === "people" ? "is-on" : ""} onClick={() => setLevel("people")}>These people</button>
              <button type="button" role="radio" aria-checked={level === "clients"} className={level === "clients" ? "is-on" : ""} onClick={() => setLevel("clients")}>Their clients (everyone there)</button>
            </div>
          </Row>
          <div className="au-save">
            <input className="au-name" value={name} onChange={(e) => { setName(e.target.value); setNamed(true); }} placeholder="Name the audience" aria-label="Audience name" />
            <button type="button" className="au-go" disabled={busy || !kept.length || !name.trim()} onClick={() => void save()}><Ai n="check" s={14} />{busy ? "Saving…" : `Save audience · ${level === "people" ? `${kept.length} ${kept.length === 1 ? "person" : "people"}` : `${nClients} client${nClients === 1 ? "" : "s"}`}`}</button>
          </div>
          {msg && <p className={`au-msg ${msg.ok ? "is-ok" : "is-err"}`} role="status">{msg.t}</p>}
        </div>
        <aside className="au-prev">
          <div className="au-prev-h">
            <span className="au-big"><b>{kept.length}</b><i>{kept.length === 1 ? "person" : "people"}</i></span>
            <span className="au-big"><b>{nClients}</b><i>client{nClients === 1 ? "" : "s"}</i></span>
            <label className="au-find"><Ai n="search" s={13} /><input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find…" /></label>
          </div>
          <div className="au-list">
            {shown.slice(0, 300).map((p) => (
              <div key={p.email} className="au-li">
                <span className="au-av">{(p.name || p.email).replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}</span>
                <span className="au-lt"><b>{p.name || p.email}</b><i>{p.name ? `${p.email} · ` : ""}{clientName(p.client_id)}</i></span>
                {badge(p)}
                <small>{dShort(p.rows.map((l) => l.replied_at || l.clicked_at || l.opened_at || l.sent_at).filter(Boolean).sort().pop())}</small>
              </div>
            ))}
            {!kept.length && <p className="au-empty">Nobody matches. Tick other boxes on the left.</p>}
            {shown.length > 300 && <p className="au-empty">… and {shown.length - 300} more.</p>}
          </div>
        </aside>
      </div>
    </section>
  );
}

/* =====================================================================
   The Audiences page (E-mails › view menu › Audiences)
   ===================================================================== */
export function CsAudiencesView({ rows, ready, sequences, reach, priorities, health, types, clients, onUse, onChanged, search = "" }: {
  rows: CsAudienceRec[]; ready: boolean; sequences: CsSequence[];
  /** how many clients / people a rule reaches today */
  reach: (a: CsAudience) => { clients: number; people: number };
  priorities: { k: string; l: string }[]; health: { k: string; l: string }[]; types: { id: string; name: string }[];
  clients: { id: string; name: string }[];
  onUse: (r: CsAudienceRec) => void; onChanged: () => void; search?: string;
}) {
  const [edit, setEdit] = useState<Partial<CsAudienceRec> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const n = search.trim().toLowerCase();
  const shown = n ? rows.filter((r) => `${r.name} ${r.description ?? ""}`.toLowerCase().includes(n)) : rows;
  const srcName = (id: string | null) => sequences.find((s) => s.id === id)?.name ?? null;
  const size = (r: CsAudienceRec) => (r.kind === "people"
    ? { clients: new Set(r.members.map((m) => m.client_id).filter(Boolean)).size, people: r.members.length }
    : reach(r.rules ?? {}));
  const save = async () => {
    if (!edit) return;
    setBusy(true); setErr(null);
    const r = await saveCsAudience(edit);
    setBusy(false);
    if (r.error) { setErr(r.error); return; }
    setEdit(null); onChanged();
  };
  const del = async (id: string) => { setBusy(true); const e = await deleteCsAudience(id); setBusy(false); setAsk(null); if (e) setErr(e); else onChanged(); };
  const er = edit?.rules ?? {};
  const setR = (p: Partial<CsAudience>) => setEdit((x) => (x ? { ...x, rules: { ...(x.rules ?? {}), ...p } } : x));
  const togR = (k: "priorities" | "health" | "types", v: string) => setR({ [k]: (er[k] ?? []).includes(v) ? (er[k] ?? []).filter((x) => x !== v) : [...(er[k] ?? []), v] });

  if (!ready) return <div className="au-page"><p className="au-empty is-big">{NEEDS_AUDIENCES}</p></div>;
  return (
    <div className="au-page">
      <div className="au-top">
        <div><b>Audiences</b><i>Saved groups to send campaigns to — by rule, or people picked out of a campaign that went out (its report › Create audience).</i></div>
        <button type="button" className="au-go" onClick={() => setEdit({ name: "", kind: "rules", rules: {} })}><Ai n="plus" s={14} />New audience</button>
      </div>
      {err && <p className="au-msg is-err">{err}</p>}
      {!shown.length ? (
        <div className="au-none"><span className="au-hi is-big"><Ai n="users" s={22} /></span><b>{rows.length ? "Nothing matches" : "No audiences yet"}</b>
          <i>Make one here by rule (priority, health, type, clients), or open a campaign's report and press “Create audience” to keep who opened, clicked or replied.</i></div>
      ) : (
        <div className="au-grid">
          {shown.map((r, i) => {
            const s = size(r); const src = srcName(r.source_sequence_id);
            return (
              <article key={r.id} className={`au-card ${open === r.id ? "is-open" : ""}`} style={{ ["--i" as any]: i }}>
                <header>
                  <span className={`au-hi ${r.kind === "people" ? "is-people" : ""}`}><Ai n={r.kind === "people" ? "users" : "filter"} s={15} /></span>
                  <div className="au-ct"><b title={r.name}>{r.name}</b><i>{r.kind === "people" ? (src ? `From “${src}”` : "A list of people") : "By rule · updates by itself"}</i></div>
                </header>
                <div className="au-nums">
                  <span><b>{s.people}</b><i>{s.people === 1 ? "person" : "people"}</i></span>
                  <span><b>{s.clients}</b><i>client{s.clients === 1 ? "" : "s"}</i></span>
                  <span className="is-wide"><b>{dShort(r.updated_at ?? r.created_at)}</b><i>saved</i></span>
                </div>
                {r.kind === "rules" ? (
                  <p className="au-desc">{[
                    (r.rules.priorities ?? []).length ? `Priority: ${(r.rules.priorities ?? []).map((k) => priorities.find((p) => p.k === k)?.l ?? k).join(", ")}` : "",
                    (r.rules.health ?? []).length ? `Health: ${(r.rules.health ?? []).map((k) => health.find((p) => p.k === k)?.l ?? k).join(", ")}` : "",
                    (r.rules.types ?? []).length ? `Type: ${(r.rules.types ?? []).map((k) => types.find((p) => p.id === k)?.name ?? k).join(", ")}` : "",
                    (r.rules.offers ?? []).length ? (r.rules.offers ?? []).map((x) => (x.has ? `Has ${csOfferingName(x.id)}` : `No ${csOfferingName(x.id)}`)).join(", ") : "",
                    (r.rules.clients ?? []).length ? `${(r.rules.clients ?? []).length} picked client${(r.rules.clients ?? []).length === 1 ? "" : "s"}` : "",
                  ].filter(Boolean).join(" · ") || "Every client"}</p>
                ) : <p className="au-desc">{r.description || `${r.members.length} people`}</p>}
                {open === r.id && r.kind === "people" && (
                  <div className="au-mem">{r.members.slice(0, 80).map((m) => <span key={m.email} title={m.email}><b>{m.name || m.email}</b><i>{clients.find((c) => c.id === m.client_id)?.name ?? ""}</i></span>)}{r.members.length > 80 && <i>… and {r.members.length - 80} more</i>}</div>
                )}
                <footer>
                  {r.kind === "people" && <button type="button" className="au-rb" onClick={() => setOpen(open === r.id ? null : r.id)} title="Who's in it" aria-label="Who's in it"><Ai n="users" s={14} /></button>}
                  {ask === r.id ? (
                    <span className="au-ask"><i>Delete it?</i><button type="button" className="is-del" disabled={busy} onClick={() => void del(r.id)}>Delete</button><button type="button" onClick={() => setAsk(null)}>Keep</button></span>
                  ) : <button type="button" className="au-rb" onClick={() => setAsk(r.id)} title="Delete" aria-label="Delete"><Ai n="trash" s={14} /></button>}
                  <span className="au-sp" />
                  <button type="button" className="au-pill" onClick={() => setEdit({ ...r })}><Ai n="edit" s={13} />{r.kind === "rules" ? "Edit" : "Rename"}</button>
                  <button type="button" className="au-pill is-lime" onClick={() => onUse(r)}><Ai n="send" s={13} />New campaign</button>
                </footer>
              </article>
            );
          })}
        </div>
      )}
      {edit && (
        <div className="au-back" onMouseDown={(e) => { if (e.target === e.currentTarget) setEdit(null); }}>
          <div className="au-dlg" role="dialog" aria-modal="true" aria-label="Audience">
            <header><span className="au-hi"><Ai n={edit.kind === "people" ? "users" : "filter"} s={15} /></span><b>{edit.id ? (edit.kind === "people" ? "Rename the audience" : "Edit the audience") : "New audience"}</b>
              <button type="button" className="au-rb" onClick={() => setEdit(null)} aria-label="Close"><Ai n="x" s={14} /></button></header>
            <input className="au-name" autoFocus value={edit.name ?? ""} onChange={(e) => setEdit((x) => (x ? { ...x, name: e.target.value } : x))} placeholder="Name it — e.g. High priority at risk" />
            {edit.kind !== "people" && <>
              <div className="au-r"><span className="au-k">Priority</span><div className="au-chips">{priorities.map((p) => <button key={p.k} type="button" className={`au-chip ${(er.priorities ?? []).includes(p.k) ? "is-on" : ""}`} onClick={() => togR("priorities", p.k)}>{p.l}</button>)}</div></div>
              <div className="au-r"><span className="au-k">Health</span><div className="au-chips">{health.map((p) => <button key={p.k} type="button" className={`au-chip ${(er.health ?? []).includes(p.k) ? "is-on" : ""}`} onClick={() => togR("health", p.k)}>{p.l}</button>)}</div></div>
              <OfferRow value={er.offers} onChange={(v) => setR({ offers: v })} />
              {types.length > 0 && <div className="au-r"><span className="au-k">Type</span><div className="au-chips">{types.map((p) => <button key={p.id} type="button" className={`au-chip ${(er.types ?? []).includes(p.id) ? "is-on" : ""}`} onClick={() => togR("types", p.id)}>{p.name}</button>)}</div></div>}
              <div className="au-r"><span className="au-k">Clients</span><div className="au-v">
                <select className="au-sel" value="" onChange={(e) => { const v = e.target.value; if (v && !(er.clients ?? []).includes(v)) setR({ clients: [...(er.clients ?? []), v] }); }}>
                  <option value="">{(er.clients ?? []).length ? "Add a client…" : "Any client (or pick some)"}</option>
                  {clients.filter((c) => !(er.clients ?? []).includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                {(er.clients ?? []).map((id) => <button key={id} type="button" className="au-chip is-on" onClick={() => setR({ clients: (er.clients ?? []).filter((x) => x !== id) })}>{clients.find((c) => c.id === id)?.name ?? "Client"}<Ai n="x" s={11} /></button>)}
              </div></div>
              <p className="au-hint">{(() => { const s = reach(er); return `Today: ${s.clients} client${s.clients === 1 ? "" : "s"} · ${s.people} ${s.people === 1 ? "person" : "people"}. Nothing ticked in a row means any.`; })()}</p>
            </>}
            <div className="au-dlg-f">
              <button type="button" className="au-pill" onClick={() => setEdit(null)}>Cancel</button>
              <button type="button" className="au-go" disabled={busy || !(edit.name ?? "").trim()} onClick={() => void save()}><Ai n="check" s={14} />{busy ? "Saving…" : "Save"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** The products row of the audience dialog (only once there are products in Accounts › Products). */
function OfferRow({ value, onChange }: { value?: { id: string; has: boolean }[]; onChange: (v: { id: string; has: boolean }[]) => void }) {
  if (!useCsOfferings().offerings.length) return null;
  return <div className="au-r"><span className="au-k">Products</span><div className="au-chips"><OfferRuleChips chip="au-chip" value={value} onChange={onChange} /></div></div>;
}
