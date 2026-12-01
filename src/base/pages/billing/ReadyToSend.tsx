/* =====================================================================
   BASE · Billing › To invoice — "Send invoices": every draft checked by
   plain rules (readyCheck.ts), the ready ones ticked, the ones with a
   warning unticked with the reason, the blocked ones locked. You look
   them over and send them all in one go: each one is e-mailed with its
   PDF the way its workflow would (billing-flows "send") and becomes sent.
   Optional "Check with AI" (ai-gateway "invoice_review", Haiku, ≈ 0.1 cent
   a batch): reads each draft like an accountant and says what to improve.
   ===================================================================== */
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../components/api/supabase";
import { myConnections, type MailAcct } from "../../../components/api/marketingHub";
import { getLang } from "../../../components/framework/i18n/i18n";
import { aiCall, aiStatus, aiWhyNot, type AiStatus } from "../../api/ai";
import ClientLogo from "./ClientLogo";
import { IC } from "./InvoiceModal";
import { fmtDate, loadSeller, money, money0, round2, type BClient, type InvLine, type Invoice, type WorkEntry } from "./billingApi";
import { loadFlowsAll, sendDrafts, type BillFlow, type Entity, type SendResult } from "./flows/flowsApi";
import { checkDrafts, mailsOf, type ReadyCheck, type ReadyLevel } from "./readyCheck";
import "./ReadyToSend.css";

const Ico = ({ d, s = 16 }: { d: string; s?: number }) => (
  <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const WARN = "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z";
const LOCK = "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4";
const SPARK = "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z";
const LEVELS: { k: ReadyLevel; t: string }[] = [{ k: "ready", t: "Ready" }, { k: "check", t: "To check" }, { k: "blocked", t: "Blocked" }];
const ORDER: Record<ReadyLevel, number> = { ready: 0, check: 1, blocked: 2 };

type AiVerdict = { id: string; verdict: "ok" | "attention" | "stop"; points: string[] };
type AiReview = { summary: string; invoices: AiVerdict[]; model?: string; tokens?: { input: number; output: number; cache_read?: number } };

interface Props {
  drafts: Invoice[]; all: Invoice[]; clientOf: Map<string, BClient>; unbilled: WorkEntry[];
  nameOf: (i: Invoice) => string; siteOf: (id: string | null, email?: string | null) => string;
  onOpen: (inv: Invoice) => void; onSent: () => void; onClose: () => void;
}

export default function ReadyToSend({ drafts: draftsIn, all, clientOf, unbilled, nameOf, siteOf, onOpen, onSent, onClose }: Props) {
  // the drafts as they were when the panel opened: the sent ones stay on the list (with "E-mailed") after the page reloads
  const [drafts] = useState(draftsIn);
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
  const [busy, setBusy] = useState<{ done: number; of: number } | null>(null);
  const [res, setRes] = useState<Map<string, SendResult> | null>(null);
  const [ai, setAi] = useState<AiStatus | null>(null);
  const [rev, setRev] = useState<AiReview | null>(null);
  const [revBusy, setRevBusy] = useState(false);
  const [revErr, setRevErr] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const flip = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) close(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  // everything the rules need: the drafts' lines, the workflows and companies, the mailboxes, Billing's seller
  useEffect(() => {
    const ids = drafts.map((d) => d.id);
    void aiStatus().then(setAi).catch(() => setAi(null));
    (async () => {
      try {
        const ls: any[] = [];
        for (let i = 0; i < ids.length; i += 200) {
          const { data, error } = await supabase.from("invoice_lines").select("invoice_id, description, quantity, unit, unit_price, sort").in("invoice_id", ids.slice(i, i + 200)).order("sort");
          if (error) throw new Error(error.message);
          ls.push(...(data ?? []));
        }
        const m = new Map<string, InvLine[]>();
        ls.forEach((l) => { const x: InvLine = { key: "", description: l.description ?? "", quantity: Number(l.quantity) || 0, unit: l.unit ?? "", unit_price: Number(l.unit_price) || 0 }; const g = m.get(l.invoice_id); if (g) g.push(x); else m.set(l.invoice_id, [x]); });
        const [fa, mc, s] = await Promise.all([loadFlowsAll().catch(() => null), myConnections().catch(() => null), loadSeller().catch(() => null)]);
        setFlows(fa?.flows ?? []); setEnts(fa?.entities ?? []);
        const mail = (mc?.mail ?? []).filter((b) => b.status !== "error");
        setBoxes(mail); setFb(mail[0]?.id ?? null);
        setSeller(s ? { name: s.name, legal_name: s.name, tax_id: s.tax_id, street: s.street, postal_code: s.postal_code, city: s.city, iban: s.iban, email: s.email } : null);
        setLines(m);
      } catch (e) { setErr((e as Error).message); setLines(new Map()); }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const checks = useMemo(() => !lines ? null : checkDrafts({ drafts, all, lines, clientOf, unbilled, flows, ents, boxes, fallbackBox: fb, seller })
    .sort((a, b) => ORDER[a.level] - ORDER[b.level] || nameOf(a.inv).localeCompare(nameOf(b.inv))), [lines, drafts, all, clientOf, unbilled, flows, ents, boxes, fb, seller, nameOf]);
  // the ready ones ticked the first time; later (another mailbox) a draft that turns blocked is unticked
  useEffect(() => {
    if (!checks) return;
    setSel((s) => s === null ? new Set(checks.filter((c) => c.level === "ready").map((c) => c.inv.id)) : new Set([...s].filter((id) => checks.find((c) => c.inv.id === id)?.level !== "blocked")));
  }, [checks]);

  // a notice that every draft has (e.g. the company has no IBAN) is said once, above the list, not on every row
  const common = useMemo(() => {
    const live = (checks ?? []).filter((c) => !res?.get(c.inv.id)?.ok);
    if (live.length < 2) return [] as { lv: "block" | "warn"; t: string }[];
    return live[0].issues.filter((x) => live.every((c) => c.issues.some((y) => y.t === x.t)));
  }, [checks, res]);
  const own = (c: ReadyCheck) => c.issues.filter((x) => !common.some((y) => y.t === x.t));
  const aiOf = useMemo(() => new Map((rev?.invoices ?? []).map((x) => [x.id, x])), [rev]);
  const count = (l: ReadyLevel) => checks?.filter((c) => c.level === l).length ?? 0;
  const shown = (checks ?? []).filter((c) => tab === "all" || c.level === tab);
  const picked = (checks ?? []).filter((c) => sel?.has(c.inv.id) && c.level !== "blocked" && !res?.get(c.inv.id)?.ok);
  const total = round2(picked.reduce((a, c) => a + c.inv.amount, 0));
  const draftTotal = round2(drafts.reduce((a, i) => a + i.amount, 0));
  const uncovered = (checks ?? []).some((c) => c.route.fallback);
  const toggle = (c: ReadyCheck) => { if (c.level === "blocked" || busy || res?.get(c.inv.id)?.ok) return; setSel((s) => { const n = new Set(s ?? []); if (n.has(c.inv.id)) n.delete(c.inv.id); else n.add(c.inv.id); return n; }); };
  const can = shown.filter((c) => c.level !== "blocked" && !res?.get(c.inv.id)?.ok);
  const allOn = can.length > 0 && can.every((c) => sel?.has(c.inv.id));
  const toggleAll = () => setSel((s) => { const n = new Set(s ?? []); can.forEach((c) => (allOn ? n.delete(c.inv.id) : n.add(c.inv.id))); return n; });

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
    // 8 drafts a call (the answer stays short and whole), three calls at a time — the brief is cached, so the extra calls cost little
    const chunks: (typeof invoices)[] = [];
    for (let i = 0; i < invoices.length; i += 8) chunks.push(invoices.slice(i, i + 8));
    const got: AiVerdict[] = []; const sums: string[] = []; let model = ""; let firstErr: string | null = null;
    for (let i = 0; i < chunks.length; i += 3) {
      const rs = await Promise.all(chunks.slice(i, i + 3).map((ch) => aiCall<AiReview>("invoice_review", { invoices: ch, lang: getLang(), issuer: checks[0]?.route.ent?.name ?? "" })));
      rs.forEach((r) => { if ("error" in r) firstErr = firstErr ?? r.error; else { got.push(...r.invoices); if (r.summary) sums.push(r.summary); model = r.model ?? model; } });
      if (firstErr && !got.length) break;
    }
    setRevBusy(false);
    if (!got.length) { setRevErr(firstErr ?? "The AI gave no review — try again."); return; }
    const n = (v: AiVerdict["verdict"]) => got.filter((x) => x.verdict === v).length;
    const summary = chunks.length === 1 && sums[0] ? sums[0] : `${n("ok")} make sense · ${n("attention")} worth a look · ${n("stop")} not like this`;
    setRev({ summary, invoices: got, model });
    if (firstErr) setRevErr(firstErr);
    // a "stop" from the AI unticks that invoice (you can still tick it back)
    const stops = new Set(got.filter((x) => x.verdict === "stop").map((x) => x.id));
    if (stops.size) setSel((s) => new Set([...(s ?? [])].filter((id) => !stops.has(id))));
  };

  const send = async () => {
    const ids = picked.map((c) => c.inv.id);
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
  const fbBox = boxes.find((b) => b.id === fb);

  return createPortal(
    <div className={`bzi-backdrop ${closing ? "is-closing" : ""}`} onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) close(); }}>
      <div className="bzi-modal rts" role="dialog" aria-modal="true" aria-label="Send invoices">
        <header className="rts-h">
          <span className="rts-h-ico"><Ico d={IC.send} s={19} /></span>
          <div className="rts-h-t">
            <h2>Send invoices</h2>
            <p>{`${drafts.length} draft${drafts.length === 1 ? "" : "s"} · ${money0(draftTotal)} with tax`}<span>·</span>checked by simple rules — nothing goes out until you press Send</p>
          </div>
          <button className={`rts-ai ${rev ? "is-done" : ""} ${revBusy ? "is-busy" : ""}`} onClick={() => void review()} disabled={!aiOk || !checks || revBusy || !!busy}
            title={!ai ? "" : aiOk ? "A careful read of every draft: descriptions, prices, VAT, dates, notes — about 0.1 cent" : aiWhyNot(ai.allowance)}>
            <Ico d={SPARK} s={15} />{revBusy ? "Reading the invoices…" : rev ? "Check again with AI" : "Check with AI"}
          </button>
          <button className="rts-x" onClick={close} disabled={!!busy} aria-label="Close"><Ico d={IC.x} s={18} /></button>
        </header>

        <div className="rts-body">
          <div className="rts-bar2">
            <div className="rts-tabs" role="tablist">
              <button role="tab" aria-selected={tab === "all"} className={tab === "all" ? "is-on" : ""} onClick={() => setTab("all")}>All<em>{checks?.length ?? "–"}</em></button>
              {LEVELS.map((l) => (
                <button key={l.k} role="tab" aria-selected={tab === l.k} className={`is-${l.k} ${tab === l.k ? "is-on" : ""}`} onClick={() => setTab(l.k)}><i />{l.t}<em>{checks ? count(l.k) : "–"}</em></button>
              ))}
            </div>
            {revErr && <span className="rts-aierr"><Ico d={WARN} s={13} />{revErr}</span>}
          </div>

          {(rev || revBusy) && (
            <div className={`rts-aisum ${revBusy ? "is-busy" : ""}`}>
              <span className="rts-aisum-ico"><Ico d={SPARK} s={15} /></span>
              <span className="notranslate">{revBusy ? "" : rev?.summary}</span>
              {revBusy ? <span className="rts-aisum-skel"><i /><i /></span> : <small>{rev?.model?.includes("haiku") ? "AI · Haiku" : "AI"}</small>}
            </div>
          )}

          {common.length > 0 && (
            <div className="rts-common">
              <b>On every invoice</b>
              {common.map((x, k) => <span key={k} className={`rts-li ${x.lv === "block" ? "is-block" : "is-warn"}`}><Ico d={x.lv === "block" ? LOCK : WARN} s={13} />{x.t}</span>)}
            </div>
          )}

          <div className="rts-list">
            <div className="rts-head">
              <button className={`rts-ck ${allOn ? "is-on" : ""}`} onClick={toggleAll} aria-label="Tick all" disabled={!!busy || !can.length}><Ico d={IC.check} s={12} /></button>
              <span>Invoice</span><span>Checks</span><span>Goes to</span><span className="is-r">Total</span><span />
            </div>
            {!checks && [0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="rts-skel" style={{ animationDelay: `${i * 0.08}s` }} />)}
            {checks && shown.length === 0 && <p className="rts-none">{drafts.length ? "Nothing here." : "No drafts waiting."}</p>}
            {shown.map((c) => {
              const r = res?.get(c.inv.id);
              const a = aiOf.get(c.inv.id);
              const mine = own(c);
              const isOpen = open.has(c.inv.id);
              const on = !!sel?.has(c.inv.id) && c.level !== "blocked";
              const to = mailsOf(c.inv.bill_to?.email || (c.inv.client_id ? clientOf.get(c.inv.client_id)?.email : "")).join(", ");
              const ls = lines?.get(c.inv.id) ?? [];
              return (
                <div key={c.inv.id} className={`rts-item is-${c.level} ${on ? "is-on" : ""} ${isOpen ? "is-open" : ""} ${r ? (r.ok ? "is-sent" : "is-fail") : ""}`}>
                  <div className="rts-row" onClick={() => toggle(c)}>
                    <button className={`rts-ck ${on || r?.ok ? "is-on" : ""}`} disabled={c.level === "blocked" || !!busy || !!r?.ok} aria-label={on ? "Untick" : "Tick"} onClick={(e) => { e.stopPropagation(); toggle(c); }}>
                      <Ico d={c.level === "blocked" ? LOCK : IC.check} s={12} />
                    </button>
                    <span className="rts-inv">
                      <ClientLogo name={nameOf(c.inv)} website={siteOf(c.inv.client_id, c.inv.bill_to?.email)} size={30} />
                      <span><b>{nameOf(c.inv)}</b><small><span className="rts-num">{c.inv.number || "No number"}</span> · {fmtDate(c.inv.issue_date)}</small></span>
                    </span>
                    <span className="rts-why">
                      {r ? (r.ok ? <span className="rts-li is-ok"><Ico d={IC.check} s={13} />E-mailed</span> : <span className="rts-li is-block"><Ico d={IC.x} s={13} /><span>{r.error}</span></span>)
                        : mine.length ? <span className={`rts-li ${mine[0].lv === "block" ? "is-block" : "is-warn"}`}><Ico d={mine[0].lv === "block" ? LOCK : WARN} s={13} /><span>{mine[0].t}</span>{mine.length > 1 && <em>{`+${mine.length - 1}`}</em>}</span>
                          : c.level === "ready" ? <span className="rts-li is-ok"><Ico d={IC.check} s={13} />Ready to send</span>
                            : <span className="rts-li is-mute">Only the notice above</span>}
                      {a && !r?.ok && <i className={`rts-aipill is-${a.verdict}`} title={a.points.join(" · ")}><Ico d={SPARK} s={11} />{a.verdict === "ok" ? "OK" : a.verdict === "stop" ? "Stop" : "Look"}</i>}
                    </span>
                    <span className="rts-to"><b>{to || "—"}</b><small>{c.route.box ? (c.route.flow ? `${c.route.box.email} · ${c.route.flow.name}` : c.route.box.email) : "no mailbox"}</small></span>
                    <span className="rts-amt"><b>{money(c.inv.amount)}</b><small>{`${c.inv.tax_rate}% VAT`}</small></span>
                    <button className="rts-more" onClick={(e) => { e.stopPropagation(); flip(c.inv.id); }} aria-label={isOpen ? "Hide the details" : "Show the details"} aria-expanded={isOpen}><Ico d="M6 9l6 6 6-6" s={15} /></button>
                  </div>
                  {isOpen && (
                    <div className="rts-det">
                      <div className="rts-det-lines">
                        <b>Lines</b>
                        {ls.length ? ls.map((l, k) => (
                          <span key={k}><em>{l.description || "—"}</em><i>{`${l.quantity} ${l.unit || ""} × ${money(l.unit_price)}`}</i><u>{money(round2(l.quantity * l.unit_price))}</u></span>
                        )) : <span className="is-mute">No lines</span>}
                        <span className="is-tot"><em>{`Net ${money(c.inv.net)} · VAT ${c.inv.tax_rate}%`}</em><u>{money(c.inv.amount)}</u></span>
                      </div>
                      <div className="rts-det-why">
                        <b>Checks</b>
                        {c.issues.length ? c.issues.map((x, k) => <span key={k} className={`rts-li ${x.lv === "block" ? "is-block" : "is-warn"}`}><Ico d={x.lv === "block" ? LOCK : WARN} s={13} /><span>{x.t}</span></span>)
                          : <span className="rts-li is-ok"><Ico d={IC.check} s={13} />Nothing to look at</span>}
                        {a && (
                          <span className={`rts-aibox is-${a.verdict}`}>
                            <b><Ico d={SPARK} s={12} />{a.verdict === "ok" ? "AI: makes sense" : a.verdict === "stop" ? "AI: don't send it like this" : "AI: worth a look"}</b>
                            {a.points.map((p, k) => <span key={k} className="notranslate">{p}</span>)}
                          </span>
                        )}
                        <button className="rts-btn is-sm" onClick={() => onOpen(c.inv)} disabled={!!busy}><Ico d={IC.pen} s={13} />Open the invoice</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {err && <p className="bzi-err">{err}</p>}
        </div>

        <footer className="rts-foot">
          {uncovered && boxes.length > 0 && !res ? (
            <label className="rts-fb">
              <Ico d={IC.mail} s={14} /><span>No workflow covers some — send those from</span>
              <select value={fb ?? ""} onChange={(e) => setFb(e.target.value || null)} disabled={!!busy}>
                {boxes.map((b) => <option key={b.id} value={b.id}>{b.email}</option>)}
              </select>
            </label>
          ) : res && !busy ? (
            <span className="rts-sum"><b><Ico d={IC.check} s={14} />{`${sentN} sent`}</b>{failN ? <em>{`${failN} not sent`}</em> : null}</span>
          ) : <span className="rts-fbtxt">{fbBox && uncovered ? `From ${fbBox.email}` : ""}</span>}
          <span className="bzi-sp" />
          {busy && <span className="rts-prog"><i style={{ width: `${(busy.done / busy.of) * 100}%` }} /></span>}
          <button className="rts-btn" onClick={close} disabled={!!busy}>{res ? "Done" : "Cancel"}</button>
          {!(res && !busy && !picked.length) && (
            <button className="rts-btn is-primary" disabled={!!busy || !picked.length} onClick={() => void send()}>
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
