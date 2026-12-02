/* =====================================================================
   BASE · Billing › To invoice — "Send invoices".
   Every draft is checked by plain rules (readyCheck.ts) and, if you ask,
   read by the AI (ai-gateway "invoice_review", Haiku, ≈ 0.1 cent per 8).
   Both answers become ONE review per invoice: what's wrong, how to fix it,
   and — when the app can — a Fix button that changes the draft for you
   (add the work left out, copy the client's e-mail / tax ID, date it
   today, a clearer line, the notes, the VAT). "Fix all" does every one.
   Ready = nothing left to review. Then you send the ticked ones in one go
   (billing-flows "send"): each is e-mailed with its PDF and becomes sent.
   ===================================================================== */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../components/api/supabase";
import { myConnections, type MailAcct } from "../../../components/api/marketingHub";
import { getLang } from "../../../components/framework/i18n/i18n";
import { aiCall, aiStatus, aiWhyNot, type AiStatus } from "../../api/ai";
import ClientLogo from "./ClientLogo";
import { IC } from "./InvoiceModal";
import { fmtDate, lineAmount, loadSeller, money, money0, round2, todayIso, type BClient, type Draft, type InvLine, type Invoice, type WorkEntry } from "./billingApi";
import { pdfjs } from "./flows/PdfPaper";
import { loadFlowsAll, pdfOf, sendDrafts, type BillFlow, type Entity, type SendResult } from "./flows/flowsApi";
import { checkDrafts, mailsOf, type ReadyCheck, type ReadyFix, type ReadyLevel } from "./readyCheck";
import "./ReadyToSend.css";

const Ico = ({ d, s = 16 }: { d: string; s?: number }) => (
  <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const WARN = "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z";
const LOCK = "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4";
const SPARK = "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z";
const WAND = "M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M15 9h.01M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5";
const CHEV = "m6 9 6 6 6-6";
const ZOOM = "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.3-4.3M11 8v6M8 11h6";
const DL = "M12 3v12M7 10l5 5 5-5M5 21h14";
const LEVELS: { k: ReadyLevel; t: string }[] = [{ k: "ready", t: "Ready" }, { k: "check", t: "To review" }, { k: "blocked", t: "Blocked" }];
const ORDER: Record<ReadyLevel, number> = { blocked: 0, check: 1, ready: 2 };

type AiFixRaw = { type: "line" | "notes" | "vat" | "issue_date" | "due_date"; line?: number; value: string };
type AiVerdict = { id: string; verdict: "ok" | "attention" | "stop"; findings: { text: string; fix?: AiFixRaw }[] };
type AiReview = { summary: string; invoices: AiVerdict[]; model?: string };
type AnyFix = ReadyFix | { kind: "ai"; label: string; raw: AiFixRaw };
/** One thing to review on one invoice — from the rules or from the AI, shown the same way. */
type Item = { key: string; src: "rule" | "ai"; lv: "block" | "warn"; text: string; how?: string; fix?: AnyFix };

const aiLabel = (f: AiFixRaw) => (f.type === "line" ? "Rewrite the line" : f.type === "notes" ? "Use the corrected notes"
  : f.type === "issue_date" ? `Date it ${fmtDate(f.value)}` : f.type === "due_date" ? `Due ${fmtDate(f.value)}` : `Set VAT to ${f.value}%`);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
/** A fingerprint of what the AI reads of a draft: while it's the same, the last review still holds. */
function sigOf(inv: Invoice, ls: InvLine[]) {
  const t = JSON.stringify([inv.number, inv.issue_date, inv.due_date, Number(inv.tax_rate), inv.notes ?? "", inv.client_id, inv.bill_to ?? {},
    ls.map((l) => [l.description, Number(l.quantity), l.unit ?? "", Number(l.unit_price)])]);
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `${(h >>> 0).toString(36)}.${t.length.toString(36)}`;
}

interface Props {
  drafts: Invoice[]; all: Invoice[]; clientOf: Map<string, BClient>; unbilled: WorkEntry[];
  nameOf: (i: Invoice) => string; siteOf: (id: string | null, email?: string | null) => string;
  /** Change a draft and save it (the page loads it as a Draft, the change runs, it's saved). */
  fixDraft: (inv: Invoice, change: (d: Draft) => Draft) => Promise<void>;
  /** The invoice lines for some work entries (the client's rate, the services' names). */
  workLines: (entries: WorkEntry[], clientId: string | null) => InvLine[];
  reload: () => Promise<void>;
  onOpen: (inv: Invoice) => void; onSent: () => void; onClose: () => void;
  /** The mailbox picked first for the ones no workflow covers (the billing agent's). */
  defaultBox?: string | null;
}

export default function ReadyToSend({ drafts: draftsIn, all, clientOf, unbilled, nameOf, siteOf, fixDraft, workLines, reload, onOpen, onSent, onClose, defaultBox }: Props) {
  // the drafts of this session: kept when they leave the page's list after being sent (they show "E-mailed"), refreshed when fixed
  const [drafts, setDrafts] = useState(draftsIn);
  useEffect(() => { setDrafts((ds) => ds.map((d) => draftsIn.find((x) => x.id === d.id) ?? d)); }, [draftsIn]);
  const [closing, setClosing] = useState(false);
  const close = () => { setClosing(true); setTimeout(onClose, 200); };
  const [lines, setLines] = useState<Map<string, InvLine[]> | null>(null);
  const [flows, setFlows] = useState<BillFlow[]>([]);
  const [ents, setEnts] = useState<Entity[]>([]);
  const [boxes, setBoxes] = useState<MailAcct[]>([]);
  const [seller, setSeller] = useState<Partial<Entity> | null>(null);
  const [fb, setFb] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<ReadyLevel | "all">("all");
  const [sel, setSel] = useState<Set<string> | null>(null);
  const [cur, setCur] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ done: number; of: number } | null>(null);
  const [res, setRes] = useState<Map<string, SendResult> | null>(null);
  const [ai, setAi] = useState<AiStatus | null>(null);
  const [rev, setRev] = useState<Map<string, AiVerdict> | null>(null);
  const [revAt, setRevAt] = useState<string | null>(null);
  const [revBusy, setRevBusy] = useState(false);
  const [revErr, setRevErr] = useState<string | null>(null);
  // the reviews kept in base_invoice_reviews: the fingerprint each one was made (or re-signed) on
  const [sigs, setSigs] = useState<Map<string, string>>(new Map());
  // drafts changed here by a Fix: the review still holds, it's re-signed on their new content
  const [resign, setResign] = useState<Set<string>>(new Set());
  const [fixing, setFixing] = useState<Set<string>>(new Set());
  const [fixAllBusy, setFixAllBusy] = useState<{ done: number; of: number } | null>(null);
  // the invoice as the client gets it: page 1 of its PDF, drawn again after a fix
  const [pdfs, setPdfs] = useState<Map<string, Paper>>(new Map());
  const [ver, setVer] = useState<Map<string, number>>(new Map());
  const [zoom, setZoom] = useState(false);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key !== "Escape") return; if (zoom) setZoom(false); else if (!busy && !fixAllBusy) close(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const loadKept = async (ids: string[]) => {
    const out = new Map<string, { sig: string; verdict: AiVerdict["verdict"]; findings: AiVerdict["findings"] }>() as Map<string, { sig: string; verdict: AiVerdict["verdict"]; findings: AiVerdict["findings"] }> & { at?: string | null };
    let at: string | null = null;
    try {
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase.from("base_invoice_reviews").select("invoice_id, sig, verdict, findings, reviewed_at").in("invoice_id", ids.slice(i, i + 200));
        if (error) break; // not set up yet (SQL 176): no kept reviews
        (data ?? []).forEach((r: any) => {
          out.set(r.invoice_id, { sig: r.sig, verdict: r.verdict, findings: Array.isArray(r.findings) ? r.findings : [] });
          if (!at || r.reviewed_at > at) at = r.reviewed_at;
        });
      }
    } catch { /* none kept */ }
    out.at = at;
    return out;
  };
  const keep = (rows: { id: string; sig: string; v: AiVerdict; model?: string; fresh: boolean }[]) => {
    if (!rows.length) return;
    void supabase.from("base_invoice_reviews").upsert(rows.map((r) => ({ invoice_id: r.id, sig: r.sig, verdict: r.v.verdict, findings: r.v.findings, model: r.model ?? null, ...(r.fresh ? { reviewed_at: new Date().toISOString() } : {}) })), { onConflict: "invoice_id" })
      .then(({ error }: { error: { message: string } | null }) => { if (error) console.warn("[send invoices] review not kept:", error.message); });
  };
  const loadLinesOf = async (ids: string[]) => {
    const ls: any[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await supabase.from("invoice_lines").select("invoice_id, description, quantity, unit, unit_price, sort").in("invoice_id", ids.slice(i, i + 200)).order("sort");
      if (error) throw new Error(error.message);
      ls.push(...(data ?? []));
    }
    const m = new Map<string, InvLine[]>(ids.map((id) => [id, []]));
    ls.forEach((l) => m.get(l.invoice_id)?.push({ key: "", description: l.description ?? "", quantity: Number(l.quantity) || 0, unit: l.unit ?? "", unit_price: Number(l.unit_price) || 0 }));
    return m;
  };
  // everything the rules need: the drafts' lines, the workflows and companies, the mailboxes, Billing's seller
  useEffect(() => {
    void aiStatus().then(setAi).catch(() => setAi(null));
    (async () => {
      try {
        const m = await loadLinesOf(drafts.map((d) => d.id));
        const [fa, mc, s, kept] = await Promise.all([loadFlowsAll().catch(() => null), myConnections().catch(() => null), loadSeller().catch(() => null), loadKept(drafts.map((d) => d.id))]);
        // the last AI review of each draft that hasn't changed since: shown again, no new call
        const got = new Map<string, AiVerdict>(), sg = new Map<string, string>();
        drafts.forEach((d) => {
          const k = kept.get(d.id);
          if (k && k.sig === sigOf(d, m.get(d.id) ?? [])) { got.set(d.id, { id: d.id, verdict: k.verdict, findings: k.findings }); sg.set(d.id, k.sig); }
        });
        if (got.size) { setRev(got); setSigs(sg); setRevAt(kept.at ?? null); }
        setFlows(fa?.flows ?? []); setEnts(fa?.entities ?? []);
        const mail = (mc?.mail ?? []).filter((b) => b.status !== "error");
        setBoxes(mail); setFb((defaultBox && mail.some((b) => b.id === defaultBox) ? defaultBox : mail[0]?.id) ?? null);
        setSeller(s ? { name: s.name, legal_name: s.name, tax_id: s.tax_id, street: s.street, postal_code: s.postal_code, city: s.city, iban: s.iban, email: s.email } : null);
        setLines(m);
      } catch (e) { setErr((e as Error).message); setLines(new Map()); }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const checks = useMemo(() => !lines ? null : checkDrafts({ drafts, all, lines, clientOf, unbilled, flows, ents, boxes, fallbackBox: fb, seller }),
    [lines, drafts, all, clientOf, unbilled, flows, ents, boxes, fb, seller]);

  // a notice every draft has (e.g. the company has no IBAN) is said once, above the list
  const common = useMemo(() => {
    const live = (checks ?? []).filter((c) => !res?.get(c.inv.id)?.ok);
    if (live.length < 2) return [] as ReadyCheck["issues"];
    return live[0].issues.filter((x) => live.every((c) => c.issues.some((y) => y.t === x.t)));
  }, [checks, res]);

  /** The one review of an invoice: the rules' points (not the common ones) and the AI's, each with how to fix it. */
  const itemsOf = (c: ReadyCheck): Item[] => {
    const out: Item[] = c.issues.filter((x) => !common.some((y) => y.t === x.t)).map((x, i) => ({ key: `r${i}`, src: "rule", lv: x.lv, text: x.t, how: x.how, fix: x.fix }));
    const a = rev?.get(c.inv.id);
    a?.findings.forEach((f, i) => {
      out.push({ key: `a${i}`, src: "ai", lv: a.verdict === "stop" ? "block" : "warn", text: f.text, fix: f.fix ? { kind: "ai", label: aiLabel(f.fix), raw: f.fix } : undefined });
    });
    return out;
  };
  /** Rules and AI together: blocked only by the rules; anything left to review (either source) keeps it out of Ready. */
  const levelOf = (c: ReadyCheck): ReadyLevel => {
    if (c.level === "blocked") return "blocked";
    // a notice every draft has (said once on top) doesn't hold them all back
    return itemsOf(c).length ? "check" : "ready";
  };
  const rows = useMemo(() => (checks ?? []).map((c) => ({ c, level: levelOf(c), items: itemsOf(c) }))
    .sort((a, b) => ORDER[a.level] - ORDER[b.level] || nameOf(a.c.inv).localeCompare(nameOf(b.c.inv))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [checks, rev, common, nameOf]);

  // ticked: the ready ones; when a review adds something to one, it's unticked (you can tick it back)
  useEffect(() => {
    if (!checks) return;
    setSel((s) => {
      if (s === null) return new Set(rows.filter((r) => r.level === "ready").map((r) => r.c.inv.id));
      return new Set([...s].filter((id) => { const r = rows.find((x) => x.c.inv.id === id); return r && r.level !== "blocked"; }));
    });
    setCur((x) => x ?? rows[0]?.c.inv.id ?? null);
  }, [checks]); // eslint-disable-line react-hooks/exhaustive-deps

  const count = (l: ReadyLevel) => rows.filter((r) => r.level === l && !res?.get(r.c.inv.id)?.ok).length;
  const shown = rows.filter((r) => tab === "all" || r.level === tab);
  const picked = rows.filter((r) => sel?.has(r.c.inv.id) && r.level !== "blocked" && !res?.get(r.c.inv.id)?.ok);
  const total = round2(picked.reduce((a, r) => a + r.c.inv.amount, 0));
  const draftTotal = round2(drafts.reduce((a, i) => a + i.amount, 0));
  const uncovered = rows.some((r) => r.c.route.fallback);
  const fixable = rows.filter((r) => !res?.get(r.c.inv.id)?.ok).reduce((a, r) => a + r.items.filter((i) => i.fix).length, 0);
  const tick = (id: string, lv: ReadyLevel) => { if (lv === "blocked" || busy || res?.get(id)?.ok) return; setSel((s) => { const n = new Set(s ?? []); if (n.has(id)) n.delete(id); else n.add(id); return n; }); };
  const can = shown.filter((r) => r.level !== "blocked" && !res?.get(r.c.inv.id)?.ok);
  const allOn = can.length > 0 && can.every((r) => sel?.has(r.c.inv.id));
  const toggleAll = () => setSel((s) => { const n = new Set(s ?? []); can.forEach((r) => (allOn ? n.delete(r.c.inv.id) : n.add(r.c.inv.id))); return n; });

  /* ---------- fixes ---------- */
  const change = (c: ReadyCheck, fixes: AnyFix[]) => (d: Draft): Draft => {
    const n: Draft = { ...d, lines: d.lines.map((l) => ({ ...l })), bill_to: { ...d.bill_to }, entry_ids: [...d.entry_ids] };
    let due: string | null = null;
    for (const f of fixes) {
      if (f.kind === "ai") {
        const { type, line, value } = f.raw;
        if (type === "line" && line !== undefined && n.lines[line]) n.lines[line].description = value;
        if (type === "notes") n.notes = value;
        if (type === "vat") { const v = Number(String(value).replace(",", ".")); if (v >= 0 && v <= 30) n.tax_rate = v; }
        if (type === "issue_date" && ISO.test(value)) n.issue_date = value;
        if (type === "due_date" && ISO.test(value)) due = value;
      } else if (f.kind === "date_today") n.issue_date = todayIso();
      else if (f.kind === "due_terms") n.payment_days = f.days;
      else if (f.kind === "bill_to") n.bill_to = { ...n.bill_to, ...f.patch };
    }
    // a due date is kept as days after the issue date (after a new issue date, if both change)
    if (due) n.payment_days = Math.max(0, dayDiff(n.issue_date, due));
    // work left out goes last (the AI's line numbers stay right)
    fixes.forEach((f) => {
      if (f.kind !== "add_work") return;
      const fresh = f.entries.filter((e) => !n.entry_ids.includes(e.id));
      n.lines = [...n.lines, ...workLines(fresh, c.inv.client_id)];
      n.entry_ids = [...n.entry_ids, ...fresh.map((e) => e.id)];
    });
    return n;
  };
  const fixOne = async (c: ReadyCheck, items: Item[], quiet = false) => {
    const fx = items.filter((i) => i.fix);
    if (!fx.length) return;
    setFixing((s) => new Set(s).add(c.inv.id)); setErr(null);
    try {
      await fixDraft(c.inv, change(c, fx.map((i) => i.fix!)));
      // the AI's points just fixed leave its review; the rest stay, re-signed on the new content (effect below)
      const gone = new Set(fx.filter((i) => i.src === "ai").map((i) => Number(i.key.slice(1))));
      if (gone.size) setRev((m) => {
        const v = m?.get(c.inv.id); if (!m || !v) return m;
        const findings = v.findings.filter((_, k) => !gone.has(k));
        return new Map(m).set(c.inv.id, { ...v, findings, verdict: findings.length ? v.verdict : "ok" });
      });
      if (rev?.has(c.inv.id)) setResign((x) => new Set(x).add(c.inv.id));
      setVer((v) => new Map(v).set(c.inv.id, (v.get(c.inv.id) ?? 0) + 1));
      const m = await loadLinesOf([c.inv.id]);
      setLines((ls) => new Map([...(ls ?? new Map()), ...m]));
      if (!quiet) await reload();
    } catch (e) { setErr((e as Error).message); }
    setFixing((s) => { const n = new Set(s); n.delete(c.inv.id); return n; });
  };
  const fixAll = async () => {
    const todo = rows.filter((r) => !res?.get(r.c.inv.id)?.ok && r.items.some((i) => i.fix));
    if (!todo.length) return;
    setFixAllBusy({ done: 0, of: todo.length });
    for (let i = 0; i < todo.length; i++) { await fixOne(todo[i].c, todo[i].items, true); setFixAllBusy({ done: i + 1, of: todo.length }); }
    await reload();
    setFixAllBusy(null);
  };

  // a kept review follows its draft: re-signed after a Fix made here, dropped when the draft changed some other way
  useEffect(() => {
    if (!rev || !lines) return;
    const again: { id: string; sig: string; v: AiVerdict; fresh: boolean }[] = [];
    const stale: string[] = [];
    rev.forEach((v, id) => {
      const inv = drafts.find((d) => d.id === id);
      if (!inv || res?.get(id)?.ok) return;
      const now = sigOf(inv, lines.get(id) ?? []);
      const was = sigs.get(id);
      if (resign.has(id)) { if (now !== was) again.push({ id, sig: now, v, fresh: false }); }
      else if (was && now !== was) stale.push(id);
    });
    if (again.length) { keep(again); setSigs((m) => { const n = new Map(m); again.forEach((r) => n.set(r.id, r.sig)); return n; }); }
    if (stale.length) setRev((m) => { if (!m) return m; const n = new Map(m); stale.forEach((id) => n.delete(id)); return n; });
  }, [rev, lines, drafts, resign]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- the AI review ---------- */
  const aiOk = !!ai?.has_key && !!ai.allowance?.allowed;
  // the drafts the AI hasn't read yet, or that changed since: only those are sent (all of them again if none)
  const unread = (checks ?? []).filter((c) => !res?.get(c.inv.id)?.ok && !rev?.has(c.inv.id));
  const review = async () => {
    if (!checks || revBusy) return;
    setRevBusy(true); setRevErr(null);
    const todo = unread.length ? unread : checks.filter((c) => !res?.get(c.inv.id)?.ok);
    const invoices = todo.slice(0, 60).map((c) => {
      const cl = c.inv.client_id ? clientOf.get(c.inv.client_id) : undefined;
      const past = all.filter((x) => x.id !== c.inv.id && x.client_id && x.client_id === c.inv.client_id && (x.status === "sent" || x.status === "paid"))
        .sort((a, b) => b.issue_date.localeCompare(a.issue_date)).slice(0, 4).map((x) => [x.issue_date, x.amount]);
      return {
        id: c.inv.id, number: c.inv.number, client: nameOf(c.inv), client_tax: !!(c.inv.bill_to?.vat || cl?.vat), issue: c.inv.issue_date, due: c.inv.due_date ?? "",
        vat: c.inv.tax_rate, net: c.inv.net, total: c.inv.amount, notes: c.inv.notes ?? "",
        lines: (lines?.get(c.inv.id) ?? []).map((l) => [l.description, l.quantity, l.unit, l.unit_price]), past, flags: c.issues.map((x) => x.t),
      };
    });
    // 8 drafts a call (the answer stays short and whole), three calls at a time — the brief is cached, so extra calls cost little
    const chunks: (typeof invoices)[] = [];
    for (let i = 0; i < invoices.length; i += 8) chunks.push(invoices.slice(i, i + 8));
    const got = new Map<string, AiVerdict>(); let firstErr: string | null = null; let model: string | undefined;
    for (let i = 0; i < chunks.length; i += 3) {
      const rs = await Promise.all(chunks.slice(i, i + 3).map((ch) => aiCall<AiReview>("invoice_review", { invoices: ch, lang: getLang(), issuer: checks[0]?.route.ent?.name ?? "" })));
      rs.forEach((r) => {
        if ("error" in r) { firstErr = firstErr ?? r.error; return; }
        model = model ?? r.model;
        r.invoices.forEach((x: any) => got.set(x.id, { id: x.id, verdict: x.verdict, findings: Array.isArray(x.findings) ? x.findings : (x.points ?? []).map((t: string) => ({ text: t })) }));
      });
      if (firstErr && !got.size) break;
    }
    setRevBusy(false);
    if (!got.size) { setRevErr(firstErr ?? "The AI gave no review — try again."); return; }
    // kept, each with the fingerprint of what was read: next time it shows again while the draft stays the same
    const sg = new Map(sigs);
    const rows = [...got.values()].map((v) => {
      const c = checks.find((x) => x.inv.id === v.id)!;
      const sig = sigOf(c.inv, lines?.get(v.id) ?? []);
      sg.set(v.id, sig);
      return { id: v.id, sig, v, model, fresh: true };
    });
    keep(rows); setSigs(sg); setRevAt(new Date().toISOString());
    setResign((x) => { const n = new Set(x); got.forEach((_, id) => n.delete(id)); return n; });
    setRev((m) => new Map([...(m ?? new Map()), ...got]));
    if (firstErr) setRevErr(firstErr);
  };

  /* ---------- sending ---------- */
  const send = async () => {
    const ids = picked.map((r) => r.c.inv.id);
    if (!ids.length) return;
    setErr(null); setBusy({ done: 0, of: ids.length });
    const out = new Map(res ?? []);
    for (let i = 0; i < ids.length; i += 8) {
      const r = await sendDrafts(ids.slice(i, i + 8), fb);
      if ("error" in r) { setErr(r.error); break; }
      r.results.forEach((x) => out.set(x.id, x));
      setRes(new Map(out)); setBusy({ done: Math.min(ids.length, i + 8), of: ids.length });
    }
    setBusy(null);
    if ([...out.values()].some((x) => x.ok)) onSent();
  };
  const sentN = res ? [...res.values()].filter((x) => x.ok).length : 0;
  const failN = res ? [...res.values()].filter((x) => !x.ok).length : 0;

  const now = rows.find((r) => r.c.inv.id === cur) ?? null;
  const locked = !!busy || !!fixAllBusy;
  const live = rows.filter((r) => !res?.get(r.c.inv.id)?.ok);
  const nReady = count("ready"), nCheck = count("check"), nBlock = count("blocked");
  const pct = (n: number) => `${live.length ? (n / live.length) * 100 : 0}%`;

  /* ---------- the invoice as the client gets it (page 1 of the real PDF) ---------- */
  const nowId = now?.c.inv.id ?? null;
  const nowFlow = now?.c.route.flow?.id;
  useEffect(() => {
    if (!nowId) return;
    const k = `${nowId}:${ver.get(nowId) ?? 0}`;
    if (pdfs.get(nowId)?.k === k) return;
    const t = setTimeout(() => {
      void paperOf(nowId, nowFlow).then((p) => setPdfs((m) => {
        const old = m.get(nowId); if (old?.url && old.url !== p.url) URL.revokeObjectURL(old.url);
        return new Map(m).set(nowId, { ...p, k });
      }));
    }, 200);
    return () => clearTimeout(t);
  }, [nowId, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const zp = nowId ? pdfs.get(nowId) : undefined;
  useEffect(() => { setZoom(false); }, [nowId]);
  useEffect(() => () => { pdfs.forEach((p) => p.url && URL.revokeObjectURL(p.url)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return createPortal(
    <div className={`bzi-backdrop ${closing ? "is-closing" : ""}`} onMouseDown={(e) => { if (e.target === e.currentTarget && !locked) close(); }}>
      <div className="bzi-modal rts" role="dialog" aria-modal="true" aria-label="Send invoices">
        <header className="rts-h">
          <span className="rts-h-ico"><Ico d={IC.send} s={18} /></span>
          <div className="rts-h-t">
            <h2>Send invoices</h2>
            <p>{`${drafts.length} draft${drafts.length === 1 ? "" : "s"} · ${money0(draftTotal)} with VAT · nothing goes out until you press Send`}</p>
          </div>
          <div className="rts-meter" aria-label="How many are ready">
            <span className="rts-meter-t"><b>{checks ? nReady : "–"}</b>{`of ${live.length || drafts.length} ready`}</span>
            <span className="rts-meter-bar">
              <i className="is-ready" style={{ width: pct(nReady) }} /><i className="is-check" style={{ width: pct(nCheck) }} /><i className="is-blocked" style={{ width: pct(nBlock) }} />
            </span>
          </div>
          <button className={`rts-ai ${rev ? "is-done" : ""} ${revBusy ? "is-busy" : ""}`} onClick={() => void review()} disabled={!aiOk || !checks || revBusy || locked}
            title={!ai ? "" : aiOk ? rev?.size && unread.length ? "Only the drafts the AI hasn't read, or that changed since its last review, are sent — the rest keep their review" : "The AI reads every draft — descriptions, prices, VAT, dates, notes — and adds what to fix to each one (about 0.1 cent per 8)" : aiWhyNot(ai.allowance)}>
            <Ico d={SPARK} s={15} />{revBusy ? "Reading the invoices…" : rev?.size && unread.length ? `Review ${unread.length} new with AI` : rev?.size ? "Review again with AI" : "Review with AI"}
          </button>
          <button className="rts-x" onClick={close} disabled={locked} aria-label="Close"><Ico d={IC.x} s={17} /></button>
        </header>

        <div className="rts-main">
          <section className="rts-left">
            <div className="rts-top">
              <div className="rts-tabs" role="tablist">
                <button role="tab" aria-selected={tab === "all"} className={tab === "all" ? "is-on" : ""} onClick={() => setTab("all")}>All<em>{checks ? rows.length : "–"}</em></button>
                {LEVELS.map((l) => (
                  <button key={l.k} role="tab" aria-selected={tab === l.k} className={`is-${l.k} ${tab === l.k ? "is-on" : ""}`} onClick={() => setTab(l.k)}><i />{l.t}<em>{checks ? count(l.k) : "–"}</em></button>
                ))}
              </div>
              <span className="rts-sp" />
              {revErr && <span className="rts-aierr" title={revErr}><Ico d={WARN} s={13} />{revErr}</span>}
              {!!rev?.size && !revErr && <span className="rts-aitag" title="The AI's last review is kept: it shows again while the drafts stay the same"><Ico d={SPARK} s={12} />{revAt ? `AI review · ${fmtDate(revAt.slice(0, 10))} ${new Date(revAt).toTimeString().slice(0, 5)}` : "Rules + AI"}</span>}
              {fixable > 0 && !res && (
                <button className="rts-fixall" onClick={() => void fixAll()} disabled={locked || fixing.size > 0}>
                  <Ico d={WAND} s={14} />{fixAllBusy ? `Fixing ${fixAllBusy.done} of ${fixAllBusy.of}…` : "Fix all for me"}{!fixAllBusy && <em>{fixable}</em>}
                </button>
              )}
            </div>
            {common.length > 0 && (
              <div className="rts-common">
                <b>On every invoice</b>
                {common.map((x, k) => <span key={k} title={x.how}><Ico d={x.lv === "block" ? LOCK : WARN} s={13} /><em>{x.t}</em>{x.how && <small>{x.how}</small>}</span>)}
              </div>
            )}

            <div className="rts-list">
              <div className="rts-head">
                <button className={`rts-ck ${allOn ? "is-on" : ""}`} onClick={toggleAll} aria-label="Tick all" disabled={locked || !can.length}><Ico d={IC.check} s={11} /></button>
                <span>Client</span><span>Status</span><span>What to review</span><span>Recipient</span><span className="is-r">Total</span>
              </div>
              {!checks && [0, 1, 2, 3, 4, 5, 6, 7].map((i) => <div key={i} className="rts-skel" style={{ animationDelay: `${i * 0.08}s` }} />)}
              {checks && shown.length === 0 && <p className="rts-none">{drafts.length ? "Nothing here." : "No drafts waiting."}</p>}
              {shown.map(({ c, level, items }) => {
                const r = res?.get(c.inv.id);
                const on = !!sel?.has(c.inv.id) && level !== "blocked";
                const nFix = items.filter((i) => i.fix).length;
                const st = r ? (r.ok ? "sent" : "fail") : level;
                const to = mailsOf(c.inv.bill_to?.email || (c.inv.client_id ? clientOf.get(c.inv.client_id)?.email : "")).join(", ");
                return (
                  <div key={c.inv.id} className={`rts-row is-${st} ${on ? "is-on" : ""} ${cur === c.inv.id ? "is-cur" : ""} ${fixing.has(c.inv.id) ? "is-fixing" : ""}`} onClick={() => setCur(c.inv.id)}>
                    <button className={`rts-ck ${on || r?.ok ? "is-on" : ""}`} disabled={level === "blocked" || locked || !!r?.ok} aria-label={on ? "Leave it out" : "Include it"}
                      onClick={(e) => { e.stopPropagation(); tick(c.inv.id, level); }}>
                      <Ico d={level === "blocked" && !r?.ok ? LOCK : IC.check} s={11} />
                    </button>
                    <span className="rts-inv">
                      <ClientLogo name={nameOf(c.inv)} website={siteOf(c.inv.client_id, c.inv.bill_to?.email)} size={34} />
                      <span><b>{nameOf(c.inv)}</b><small><span className="rts-num">{c.inv.number || "No number"}</span>{` · ${fmtDate(c.inv.issue_date)}`}</small></span>
                    </span>
                    <span><i className={`rts-pill is-${st}`}><u />
                      {st === "sent" ? "E-mailed" : st === "fail" ? "Not sent" : st === "ready" ? "Ready" : st === "blocked" ? "Blocked" : `${items.length} to review`}
                    </i></span>
                    <span className="rts-what">
                      {r && !r.ok ? <span className="is-err">{r.error}</span>
                        : r?.ok ? <span className="is-mute">{r.to ? `Sent to ${r.to}` : "Sent"}</span>
                          : items.length ? <span className={items[0].src === "ai" ? "notranslate" : ""}>{items[0].text}</span>
                            : <span className="is-mute">{level === "ready" ? "Nothing to change" : "See the notice above"}</span>}
                      {!r && items.length > 1 && <em>{`+${items.length - 1}`}</em>}
                      {!r && nFix > 0 && <i className="rts-st-fix" title={`${nFix} can be fixed for you`}><Ico d={WAND} s={11} />{nFix}</i>}
                      {!r && rev?.has(c.inv.id) && <i className="rts-st-ai" title="Reviewed by AI"><Ico d={SPARK} s={10} /></i>}
                    </span>
                    <span className="rts-to">{to || <em>No e-mail</em>}</span>
                    <span className="rts-amt"><b>{money(c.inv.amount)}</b><small>{`${c.inv.tax_rate}% VAT`}</small></span>
                  </div>
                );
              })}
            </div>
          </section>

          <aside className="rts-pane">
            {!now ? <div className="rts-pane-empty">{checks ? "Pick an invoice to see its review." : ""}</div> : (() => {
              const { c, level, items } = now;
              const r = res?.get(c.inv.id);
              const ls = lines?.get(c.inv.id) ?? [];
              const to = mailsOf(c.inv.bill_to?.email || (c.inv.client_id ? clientOf.get(c.inv.client_id)?.email : "")).join(", ");
              const fx = items.filter((i) => i.fix);
              const on = !!sel?.has(c.inv.id) && level !== "blocked";
              const isFixing = fixing.has(c.inv.id);
              const paper = pdfs.get(c.inv.id);
              const paperOk = paper && paper.k === `${c.inv.id}:${ver.get(c.inv.id) ?? 0}`;
              const st = r ? (r.ok ? "sent" : "fail") : level;
              return (
                <div className="rts-pane-in" key={c.inv.id}>
                  <div className="rts-p-scroll">
                    <div className="rts-p-h">
                      <ClientLogo name={nameOf(c.inv)} website={siteOf(c.inv.client_id, c.inv.bill_to?.email)} size={44} />
                      <span className="rts-p-n"><b>{nameOf(c.inv)}</b><small>{`${c.inv.number || "No number"} · ${fmtDate(c.inv.issue_date)}${c.inv.due_date ? ` · due ${fmtDate(c.inv.due_date)}` : ""}`}</small></span>
                      <span className="rts-p-tot"><b>{money(c.inv.amount)}</b><small>{`${money(c.inv.net)} + ${c.inv.tax_rate}% VAT`}</small></span>
                    </div>

                    <div className={`rts-p-state is-${st}`}>
                      <span className="rts-p-state-ico"><Ico d={st === "ready" || st === "sent" ? IC.check : st === "blocked" || st === "fail" ? LOCK : WARN} s={15} /></span>
                      <span>
                        <b>{st === "sent" ? "E-mailed" : st === "fail" ? "Not sent" : st === "ready" ? "Ready to send" : st === "blocked" ? "Blocked — fix it before it can go" : `${items.length} thing${items.length === 1 ? "" : "s"} to review`}</b>
                        <small>{r?.ok ? (r.to ? `to ${r.to}` : "") : r ? r.error : st === "ready" ? (rev?.has(c.inv.id) ? "The rules and the AI found nothing to change." : "The rules found nothing to change.") : fx.length ? `${fx.length} can be fixed for you` : "Open the invoice to change it."}</small>
                      </span>
                      {!r && fx.length > 0 && <button className="rts-btn is-sm is-fix" onClick={() => void fixOne(c, items)} disabled={isFixing || locked}><Ico d={WAND} s={13} />{isFixing ? "Fixing…" : fx.length > 1 ? `Fix all ${fx.length}` : "Fix it"}</button>}
                    </div>

                    {!r && items.length > 0 && (
                      <ol className="rts-p-items">
                        {items.map((it, k) => (
                          <li key={it.key} className={`is-${it.lv}`}>
                            <i>{k + 1}</i>
                            <span>
                              <b className={it.src === "ai" ? "notranslate" : ""}>{it.text}</b>
                              {it.how && <small>{it.how}</small>}
                              <span className="rts-p-it-f">
                                <em className={`rts-src is-${it.src}`}>{it.src === "ai" ? <><Ico d={SPARK} s={10} />AI</> : "Rule"}</em>
                                {it.fix && <button className="rts-link" onClick={() => void fixOne(c, [it])} disabled={isFixing || locked}><Ico d={WAND} s={12} />{it.fix.label}</button>}
                              </span>
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}

                    <div className="rts-p-sec"><b>What the client gets</b></div>
                    <div className="rts-mail">
                      <div className="rts-mail-r"><span>From</span><span className="rts-mail-v"><Prov k={c.route.box?.kind} />{c.route.box ? c.route.box.email : <em>No mailbox</em>}{c.route.flow && <i>{c.route.flow.name}</i>}</span></div>
                      <div className="rts-mail-r"><span>To</span><span className="rts-mail-v">{to || <em>No billing e-mail</em>}</span></div>
                      <div className="rts-mail-r"><span>Attached</span><span className="rts-mail-v"><span className="rts-pdfic">PDF</span>{paperOk && paper!.name ? paper!.name : `${c.inv.number || "invoice"}.pdf`}</span></div>
                    </div>
                    <button className={`rts-paper ${paperOk && paper!.img ? "is-ready" : ""}`} onClick={() => paperOk && paper!.img && setZoom(true)} disabled={!(paperOk && paper!.img)} aria-label="See the invoice larger">
                      {paperOk && paper!.img ? <><img src={paper!.img} alt="" draggable={false} /><span className="rts-paper-z"><Ico d={ZOOM} s={14} />See it larger</span></>
                        : paperOk && paper!.err ? (
                          <span className="rts-paper-lines">
                            {ls.map((l, k) => <span key={k}><em>{l.description || "—"}</em><i>{`${l.quantity} ${l.unit || ""} × ${money(l.unit_price)}`}</i><u>{money(lineAmount(l))}</u></span>)}
                            {!ls.length && <span className="is-mute">No lines</span>}
                          </span>
                        ) : <span className="rts-paper-skel"><i /><i /><i /><i /><i /></span>}
                    </button>
                  </div>

                  <div className="rts-p-foot">
                    <button className="rts-btn is-sm" onClick={() => onOpen(c.inv)} disabled={locked}><Ico d={IC.pen} s={13} />Open the invoice</button>
                    <span className="rts-sp" />
                    {!r?.ok && level !== "blocked" && (
                      <button className={`rts-btn is-sm ${on ? "is-in" : ""}`} onClick={() => tick(c.inv.id, level)} disabled={locked}>
                        <Ico d={on ? IC.check : IC.plus} s={13} />{on ? "In this send" : "Include it in this send"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
          </aside>
        </div>
        {zoom && zp?.img && (
          <div className="rts-zoom" onClick={() => setZoom(false)}>
            <img src={zp.img} alt="" />
            <span className="rts-zoom-bar" onClick={(e) => e.stopPropagation()}>
              {zp.url && <a className="rts-btn is-sm" href={zp.url} download={zp.name || "invoice.pdf"}><Ico d={DL} s={13} />Download the PDF</a>}
              <button className="rts-btn is-sm" onClick={() => setZoom(false)}><Ico d={IC.x} s={13} />Close</button>
            </span>
          </div>
        )}
        {err && <p className="bzi-err rts-err">{err}</p>}

        <footer className="rts-foot">
          {res && !busy ? (
            <span className="rts-sum"><b><Ico d={IC.check} s={14} />{`${sentN} sent`}</b>{failN ? <em>{`${failN} not sent`}</em> : null}</span>
          ) : uncovered && boxes.length > 0 ? (
            <MailPicker boxes={boxes} value={fb} onChange={setFb} disabled={locked} />
          ) : uncovered ? (
            <span className="rts-fb-none"><Ico d={WARN} s={14} />No mailbox connected — add one in Settings › Integrations</span>
          ) : <span className="rts-fb-none is-ok"><Ico d={IC.mail} s={14} />Each one goes from its workflow's mailbox</span>}
          <span className="bzi-sp" />
          {busy && <span className="rts-prog"><i style={{ width: `${(busy.done / busy.of) * 100}%` }} /></span>}
          <button className="rts-btn is-ghost" onClick={close} disabled={locked}>{res ? "Done" : "Cancel"}</button>
          {!(res && !busy && !picked.length) && (
            <button className="rts-btn is-primary" disabled={locked || !picked.length} onClick={() => void send()}>
              <Ico d={IC.send} s={15} />
              {busy ? `Sending ${busy.done} of ${busy.of}…` : picked.length ? <>{`Send ${picked.length} invoice${picked.length === 1 ? "" : "s"}`}<em>{money0(total)}</em></> : "Tick the ones to send"}
            </button>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/* ---------- the invoice's first page, as a picture ---------- */
type Paper = { k: string; img: string | null; url: string | null; name: string | null; err?: string };
async function paperOf(invoiceId: string, flowId?: string): Promise<Omit<Paper, "k">> {
  try {
    const r = await pdfOf({ invoiceId, flowId });
    if ("error" in r) return { img: null, url: null, name: null, err: r.error };
    const lib = await pdfjs();
    const doc = await lib.getDocument({ data: r.bytes.slice() }).promise;
    const pg = await doc.getPage(1);
    const v1 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: 1100 / v1.width });
    const cv = document.createElement("canvas");
    cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
    const cx = cv.getContext("2d")!;
    cx.fillStyle = "#fff"; cx.fillRect(0, 0, cv.width, cv.height);
    await pg.render({ canvasContext: cx, viewport: vp, canvas: cv }).promise;
    void doc.destroy?.();
    return { img: cv.toDataURL("image/jpeg", 0.9), url: r.url, name: r.name };
  } catch (e) { return { img: null, url: null, name: null, err: (e as Error).message }; }
}

/* ---------- the mailbox the uncovered ones go from: the app's own menu, not the browser's ---------- */
const PROV: Record<string, { l: string; n: string }> = { gmail: { l: "G", n: "Gmail" }, outlook: { l: "O", n: "Outlook" }, ionos: { l: "@", n: "SMTP" } };
function Prov({ k }: { k?: string }) {
  return <span className={`rts-prov is-${k ?? "none"}`} aria-hidden="true">{k ? PROV[k]?.l ?? "@" : <Ico d={IC.mail} s={12} />}</span>;
}
function MailPicker({ boxes, value, onChange, disabled }: { boxes: MailAcct[]; value: string | null; onChange: (id: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); setOpen(false); } };
    document.addEventListener("mousedown", out, true);
    window.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", out, true); window.removeEventListener("keydown", esc, true); };
  }, [open]);
  const cur = boxes.find((b) => b.id === value) ?? null;
  return (
    <div className="rts-mp" ref={ref}>
      <button className={`rts-mp-btn ${open ? "is-open" : ""}`} onClick={() => setOpen(!open)} disabled={disabled} aria-haspopup="listbox" aria-expanded={open}
        title="The invoices no workflow covers go from this mailbox">
        <Prov k={cur?.kind} />
        <span><small>Send the uncovered ones from</small><b>{cur?.email ?? "Pick a mailbox"}</b></span>
        <Ico d={CHEV} s={15} />
      </button>
      {open && (
        <div className="rts-mp-menu" role="listbox">
          <p className="rts-mp-h">Your mailboxes</p>
          {boxes.map((b) => (
            <button key={b.id} role="option" aria-selected={b.id === value} className={b.id === value ? "is-on" : ""} onClick={() => { onChange(b.id); setOpen(false); }}>
              <Prov k={b.kind} />
              <span><b>{b.email}</b><small>{[PROV[b.kind]?.n, b.display_name].filter(Boolean).join(" · ")}</small></span>
              <Ico d={IC.check} s={15} />
            </button>
          ))}
          <p className="rts-mp-f">Connect another one in Settings › Integrations</p>
        </div>
      )}
    </div>
  );
}
