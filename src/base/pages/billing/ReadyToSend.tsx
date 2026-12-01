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
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../components/api/supabase";
import { myConnections, type MailAcct } from "../../../components/api/marketingHub";
import { getLang } from "../../../components/framework/i18n/i18n";
import { aiCall, aiStatus, aiWhyNot, type AiStatus } from "../../api/ai";
import ClientLogo from "./ClientLogo";
import { IC } from "./InvoiceModal";
import { fmtDate, lineAmount, loadSeller, money, money0, round2, todayIso, type BClient, type Draft, type InvLine, type Invoice, type WorkEntry } from "./billingApi";
import { loadFlowsAll, sendDrafts, type BillFlow, type Entity, type SendResult } from "./flows/flowsApi";
import { checkDrafts, mailsOf, type ReadyCheck, type ReadyFix, type ReadyLevel } from "./readyCheck";
import "./ReadyToSend.css";

const Ico = ({ d, s = 16 }: { d: string; s?: number }) => (
  <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const WARN = "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z";
const LOCK = "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4";
const SPARK = "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z";
const WAND = "M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M15 9h.01M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5";
const LEVELS: { k: ReadyLevel; t: string }[] = [{ k: "ready", t: "Ready" }, { k: "check", t: "To review" }, { k: "blocked", t: "Blocked" }];
const ORDER: Record<ReadyLevel, number> = { blocked: 0, check: 1, ready: 2 };

type AiFixRaw = { type: "line" | "notes" | "vat"; line?: number; value: string };
type AiVerdict = { id: string; verdict: "ok" | "attention" | "stop"; findings: { text: string; fix?: AiFixRaw }[] };
type AiReview = { summary: string; invoices: AiVerdict[]; model?: string };
type AnyFix = ReadyFix | { kind: "ai"; label: string; raw: AiFixRaw };
/** One thing to review on one invoice — from the rules or from the AI, shown the same way. */
type Item = { key: string; src: "rule" | "ai"; lv: "block" | "warn"; text: string; how?: string; fix?: AnyFix };

const aiLabel = (f: AiFixRaw) => (f.type === "line" ? "Rewrite the line" : f.type === "notes" ? "Use the corrected notes" : `Set VAT to ${f.value}%`);

interface Props {
  drafts: Invoice[]; all: Invoice[]; clientOf: Map<string, BClient>; unbilled: WorkEntry[];
  nameOf: (i: Invoice) => string; siteOf: (id: string | null, email?: string | null) => string;
  /** Change a draft and save it (the page loads it as a Draft, the change runs, it's saved). */
  fixDraft: (inv: Invoice, change: (d: Draft) => Draft) => Promise<void>;
  /** The invoice lines for some work entries (the client's rate, the services' names). */
  workLines: (entries: WorkEntry[], clientId: string | null) => InvLine[];
  reload: () => Promise<void>;
  onOpen: (inv: Invoice) => void; onSent: () => void; onClose: () => void;
}

export default function ReadyToSend({ drafts: draftsIn, all, clientOf, unbilled, nameOf, siteOf, fixDraft, workLines, reload, onOpen, onSent, onClose }: Props) {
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
  const [revBusy, setRevBusy] = useState(false);
  const [revErr, setRevErr] = useState<string | null>(null);
  const [aiDone, setAiDone] = useState<Set<string>>(new Set());
  const [fixing, setFixing] = useState<Set<string>>(new Set());
  const [fixAllBusy, setFixAllBusy] = useState<{ done: number; of: number } | null>(null);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy && !fixAllBusy) close(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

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
        const [fa, mc, s] = await Promise.all([loadFlowsAll().catch(() => null), myConnections().catch(() => null), loadSeller().catch(() => null)]);
        setFlows(fa?.flows ?? []); setEnts(fa?.entities ?? []);
        const mail = (mc?.mail ?? []).filter((b) => b.status !== "error");
        setBoxes(mail); setFb(mail[0]?.id ?? null);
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
      if (aiDone.has(`${c.inv.id}:${i}`)) return;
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
  [checks, rev, aiDone, common, nameOf]);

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
    for (const f of fixes) {
      if (f.kind === "ai") {
        const { type, line, value } = f.raw;
        if (type === "line" && line !== undefined && n.lines[line]) n.lines[line].description = value;
        if (type === "notes") n.notes = value;
        if (type === "vat") { const v = Number(String(value).replace(",", ".")); if (v >= 0 && v <= 30) n.tax_rate = v; }
      } else if (f.kind === "date_today") n.issue_date = todayIso();
      else if (f.kind === "due_terms") n.payment_days = f.days;
      else if (f.kind === "bill_to") n.bill_to = { ...n.bill_to, ...f.patch };
    }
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
      setAiDone((s) => { const n = new Set(s); fx.filter((i) => i.src === "ai").forEach((i) => n.add(`${c.inv.id}:${i.key.slice(1)}`)); return n; });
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

  /* ---------- the AI review ---------- */
  const aiOk = !!ai?.has_key && !!ai.allowance?.allowed;
  const review = async () => {
    if (!checks || revBusy) return;
    setRevBusy(true); setRevErr(null);
    const invoices = checks.filter((c) => !res?.get(c.inv.id)?.ok).slice(0, 60).map((c) => {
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
    const got = new Map<string, AiVerdict>(); let firstErr: string | null = null;
    for (let i = 0; i < chunks.length; i += 3) {
      const rs = await Promise.all(chunks.slice(i, i + 3).map((ch) => aiCall<AiReview>("invoice_review", { invoices: ch, lang: getLang(), issuer: checks[0]?.route.ent?.name ?? "" })));
      rs.forEach((r) => {
        if ("error" in r) { firstErr = firstErr ?? r.error; return; }
        r.invoices.forEach((x: any) => got.set(x.id, { id: x.id, verdict: x.verdict, findings: Array.isArray(x.findings) ? x.findings : (x.points ?? []).map((t: string) => ({ text: t })) }));
      });
      if (firstErr && !got.size) break;
    }
    setRevBusy(false);
    if (!got.size) { setRevErr(firstErr ?? "The AI gave no review — try again."); return; }
    setAiDone(new Set()); setRev(got);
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

  return createPortal(
    <div className={`bzi-backdrop ${closing ? "is-closing" : ""}`} onMouseDown={(e) => { if (e.target === e.currentTarget && !locked) close(); }}>
      <div className="bzi-modal rts" role="dialog" aria-modal="true" aria-label="Send invoices">
        <header className="rts-h">
          <span className="rts-h-ico"><Ico d={IC.send} s={19} /></span>
          <div className="rts-h-t">
            <h2>Send invoices</h2>
            <p>{`${drafts.length} draft${drafts.length === 1 ? "" : "s"} · ${money0(draftTotal)} with tax`}<span>·</span>nothing goes out until you press Send</p>
          </div>
          <button className={`rts-ai ${rev ? "is-done" : ""} ${revBusy ? "is-busy" : ""}`} onClick={() => void review()} disabled={!aiOk || !checks || revBusy || locked}
            title={!ai ? "" : aiOk ? "The AI reads every draft — descriptions, prices, VAT, dates, notes — and adds what to fix to each one (about 0.1 cent per 8)" : aiWhyNot(ai.allowance)}>
            <Ico d={SPARK} s={15} />{revBusy ? "Reading the invoices…" : rev ? "Review again with AI" : "Review with AI"}
          </button>
          <button className="rts-x" onClick={close} disabled={locked} aria-label="Close"><Ico d={IC.x} s={18} /></button>
        </header>

        <div className="rts-top">
          <div className="rts-tabs" role="tablist">
            <button role="tab" aria-selected={tab === "all"} className={tab === "all" ? "is-on" : ""} onClick={() => setTab("all")}>All<em>{checks ? rows.length : "–"}</em></button>
            {LEVELS.map((l) => (
              <button key={l.k} role="tab" aria-selected={tab === l.k} className={`is-${l.k} ${tab === l.k ? "is-on" : ""}`} onClick={() => setTab(l.k)}><i />{l.t}<em>{checks ? count(l.k) : "–"}</em></button>
            ))}
          </div>
          <span className="rts-sp" />
          {rev && <span className="rts-aitag"><Ico d={SPARK} s={13} />Rules + AI</span>}
          {revErr && <span className="rts-aierr"><Ico d={WARN} s={13} />{revErr}</span>}
          {fixable > 0 && !res && (
            <button className="rts-fixall" onClick={() => void fixAll()} disabled={locked || fixing.size > 0}>
              <Ico d={WAND} s={15} />{fixAllBusy ? `Fixing ${fixAllBusy.done} of ${fixAllBusy.of}…` : `Fix all for me · ${fixable}`}
            </button>
          )}
        </div>
        {common.length > 0 && (
          <div className="rts-common">
            <b>On every invoice</b>
            {common.map((x, k) => <span key={k}><Ico d={x.lv === "block" ? LOCK : WARN} s={13} /><em>{x.t}</em>{x.how && <small>{x.how}</small>}</span>)}
          </div>
        )}

        <div className="rts-main">
          <div className="rts-lwrap">
            <div className="rts-head">
              <button className={`rts-ck ${allOn ? "is-on" : ""}`} onClick={toggleAll} aria-label="Tick all" disabled={locked || !can.length}><Ico d={IC.check} s={12} /></button>
              <span>Client</span><span>Status</span><span>What to review</span><span>Goes to</span><span className="is-r">Total</span>
            </div>
            <div className="rts-list">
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
                      <Ico d={level === "blocked" && !r?.ok ? LOCK : IC.check} s={12} />
                    </button>
                    <span className="rts-inv">
                      <ClientLogo name={nameOf(c.inv)} website={siteOf(c.inv.client_id, c.inv.bill_to?.email)} size={32} />
                      <span><b>{nameOf(c.inv)}</b><small><span className="rts-num">{c.inv.number || "No number"}</span> · {fmtDate(c.inv.issue_date)}</small></span>
                    </span>
                    <span><i className={`rts-pill is-${st}`}>
                      <Ico d={st === "ready" || st === "sent" ? IC.check : st === "blocked" ? LOCK : st === "fail" ? IC.x : WARN} s={12} />
                      {st === "sent" ? "E-mailed" : st === "fail" ? "Not sent" : st === "ready" ? "Ready" : st === "blocked" ? "Blocked" : `${items.length} to review`}
                    </i></span>
                    <span className="rts-what">
                      {r && !r.ok ? <span className="is-err">{r.error}</span>
                        : r?.ok ? <span className="is-mute">{r.to ? `to ${r.to}` : ""}</span>
                          : items.length ? <span>{items[0].text}</span>
                            : <span className="is-mute">{level === "ready" ? "Nothing to change" : "See the notice above"}</span>}
                      {!r && items.length > 1 && <em>{`+${items.length - 1}`}</em>}
                      {!r && nFix > 0 && <i className="rts-st-fix" title={`${nFix} can be fixed for you`}><Ico d={WAND} s={11} />{nFix}</i>}
                      {!r && rev?.has(c.inv.id) && <i className="rts-st-ai" title="Reviewed by AI"><Ico d={SPARK} s={11} /></i>}
                    </span>
                    <span className="rts-to"><b>{to || "—"}</b><small>{c.route.box ? c.route.box.email : "no mailbox"}</small></span>
                    <span className="rts-amt"><b>{money(c.inv.amount)}</b><small>{`${c.inv.tax_rate}% VAT`}</small></span>
                  </div>
                );
              })}
            </div>
          </div>

          <aside className="rts-pane">
            {!now ? <div className="rts-pane-empty">{checks ? "Pick an invoice to see its review." : ""}</div> : (() => {
              const { c, level, items } = now;
              const r = res?.get(c.inv.id);
              const ls = lines?.get(c.inv.id) ?? [];
              const to = mailsOf(c.inv.bill_to?.email || (c.inv.client_id ? clientOf.get(c.inv.client_id)?.email : "")).join(", ");
              const fx = items.filter((i) => i.fix);
              const on = !!sel?.has(c.inv.id) && level !== "blocked";
              const isFixing = fixing.has(c.inv.id);
              return (
                <div className="rts-pane-in" key={c.inv.id}>
                  <div className="rts-p-h">
                    <ClientLogo name={nameOf(c.inv)} website={siteOf(c.inv.client_id, c.inv.bill_to?.email)} size={40} />
                    <span><b>{nameOf(c.inv)}</b><small>{c.inv.number || "No number"} · {fmtDate(c.inv.issue_date)}{c.inv.due_date ? <> · due {fmtDate(c.inv.due_date)}</> : null}</small></span>
                    <span className="rts-p-tot"><b>{money(c.inv.amount)}</b><small>{`${money(c.inv.net)} + ${c.inv.tax_rate}% VAT`}</small></span>
                  </div>
                  <div className="rts-p-route"><Ico d={IC.mail} s={14} /><span>To <b>{to || "—"}</b>{c.route.box ? <> from <b>{c.route.box.email}</b></> : null}{c.route.flow ? <> · {c.route.flow.name}</> : null}</span></div>

                  <div className="rts-p-sec">
                    <div className="rts-p-sec-h">
                      <b>{r?.ok ? "Sent" : items.length ? `What to review · ${items.length}` : "Review"}</b>
                      {!r && fx.length > 1 && <button className="rts-btn is-sm is-fix" onClick={() => void fixOne(c, items)} disabled={isFixing || locked}><Ico d={WAND} s={13} />{isFixing ? "Fixing…" : `Fix all ${fx.length}`}</button>}
                    </div>
                    {r?.ok ? <div className="rts-p-ok"><Ico d={IC.check} s={18} /><span><b>E-mailed</b><small>{r.to ? `to ${r.to}` : ""}</small></span></div>
                      : r && !r.ok ? <div className="rts-p-item is-block"><i>!</i><span><b>Not sent</b><small>{r.error}</small></span></div>
                        : !items.length ? (
                          <div className={`rts-p-ok ${level === "blocked" ? "is-block" : level === "check" ? "is-warn" : ""}`}>
                            <Ico d={level === "ready" ? IC.check : WARN} s={18} />
                            <span><b>{level === "ready" ? "Ready to send" : "Only the notice above"}</b><small>{level === "ready" ? (rev?.has(c.inv.id) ? "The rules and the AI found nothing to change." : "The rules found nothing to change.") : ""}</small></span>
                          </div>
                        ) : items.map((it, k) => (
                          <div key={it.key} className={`rts-p-item is-${it.lv}`}>
                            <i>{k + 1}</i>
                            <span>
                              <b className={it.src === "ai" ? "notranslate" : ""}>{it.text}</b>
                              {it.how && <small>{it.how}</small>}
                              <em className={`rts-src is-${it.src}`}>{it.src === "ai" ? <><Ico d={SPARK} s={10} />AI</> : "Rule"}</em>
                            </span>
                            {it.fix && <button className="rts-btn is-sm is-fix" onClick={() => void fixOne(c, [it])} disabled={isFixing || locked}><Ico d={WAND} s={13} />{it.fix.label}</button>}
                          </div>
                        ))}
                  </div>

                  <div className="rts-p-sec">
                    <div className="rts-p-sec-h"><b>{`Lines · ${ls.length}`}</b></div>
                    <div className="rts-p-lines">
                      {ls.length ? ls.map((l, k) => (
                        <span key={k}><em>{l.description || "—"}</em><i>{`${l.quantity} ${l.unit || ""} × ${money(l.unit_price)}`}</i><u>{money(lineAmount(l))}</u></span>
                      )) : <span className="is-mute">No lines</span>}
                    </div>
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
        {err && <p className="bzi-err rts-err">{err}</p>}

        <footer className="rts-foot">
          {uncovered && boxes.length > 0 && !res ? (
            <label className="rts-fb">
              <Ico d={IC.mail} s={14} /><span>No workflow covers some — send those from</span>
              <select value={fb ?? ""} onChange={(e) => setFb(e.target.value || null)} disabled={locked}>
                {boxes.map((b) => <option key={b.id} value={b.id}>{b.email}</option>)}
              </select>
            </label>
          ) : res && !busy ? (
            <span className="rts-sum"><b><Ico d={IC.check} s={14} />{`${sentN} sent`}</b>{failN ? <em>{`${failN} not sent`}</em> : null}</span>
          ) : <span />}
          <span className="bzi-sp" />
          {busy && <span className="rts-prog"><i style={{ width: `${(busy.done / busy.of) * 100}%` }} /></span>}
          <button className="rts-btn" onClick={close} disabled={locked}>{res ? "Done" : "Cancel"}</button>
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
