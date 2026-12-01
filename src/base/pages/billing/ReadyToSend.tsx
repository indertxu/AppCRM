/* =====================================================================
   BASE · Billing › To invoice — "Send invoices": every draft checked by
   plain rules (readyCheck.ts), the ready ones ticked, the ones with a
   warning unticked with the reason, the blocked ones locked. You look
   them over and send them all in one go: each one is e-mailed with its
   PDF the way its workflow would (billing-flows "send") and becomes sent.
   ===================================================================== */
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../components/api/supabase";
import { myConnections, type MailAcct } from "../../../components/api/marketingHub";
import ClientLogo from "./ClientLogo";
import { IC } from "./InvoiceModal";
import { fmtDate, loadSeller, money, round2, type BClient, type InvLine, type Invoice, type WorkEntry } from "./billingApi";
import { loadFlowsAll, sendDrafts, type BillFlow, type Entity, type SendResult } from "./flows/flowsApi";
import { checkDrafts, mailsOf, type ReadyCheck, type ReadyLevel } from "./readyCheck";
import "./ReadyToSend.css";

const Ico = ({ d, s = 16 }: { d: string; s?: number }) => (
  <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const WARN = "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z";
const LOCK = "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4";
const LEVELS: { k: ReadyLevel; t: string; sub: string }[] = [
  { k: "ready", t: "Ready", sub: "Nothing to look at" },
  { k: "check", t: "To check", sub: "Something unusual" },
  { k: "blocked", t: "Blocked", sub: "Can't go out yet" },
];
const ORDER: Record<ReadyLevel, number> = { ready: 0, check: 1, blocked: 2 };

interface Props {
  drafts: Invoice[]; all: Invoice[]; clientOf: Map<string, BClient>; unbilled: WorkEntry[];
  nameOf: (i: Invoice) => string; siteOf: (id: string | null, email?: string | null) => string;
  onOpen: (inv: Invoice) => void; onSent: () => void; onClose: () => void;
}

export default function ReadyToSend({ drafts: draftsIn, all, clientOf, unbilled, nameOf, siteOf, onOpen, onSent, onClose }: Props) {
  // the drafts as they were when the panel opened: the sent ones stay on the list (with "Sent") after the page reloads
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

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) close(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  // everything the rules need: the drafts' lines, the workflows and companies, the mailboxes, Billing's seller
  useEffect(() => {
    const ids = drafts.map((d) => d.id);
    (async () => {
      try {
        const ls: any[] = [];
        for (let i = 0; i < ids.length; i += 200) {
          const { data, error } = await supabase.from("invoice_lines").select("invoice_id, description, quantity, unit, unit_price").in("invoice_id", ids.slice(i, i + 200));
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

  const count = (l: ReadyLevel) => checks?.filter((c) => c.level === l).length ?? 0;
  const shown = (checks ?? []).filter((c) => tab === "all" || c.level === tab);
  const picked = (checks ?? []).filter((c) => sel?.has(c.inv.id) && c.level !== "blocked" && !res?.get(c.inv.id)?.ok);
  const total = round2(picked.reduce((a, c) => a + c.inv.amount, 0));
  const uncovered = (checks ?? []).some((c) => c.route.fallback);
  const toggle = (c: ReadyCheck) => { if (c.level === "blocked" || busy || res?.get(c.inv.id)?.ok) return; setSel((s) => { const n = new Set(s ?? []); if (n.has(c.inv.id)) n.delete(c.inv.id); else n.add(c.inv.id); return n; }); };
  const allOn = shown.filter((c) => c.level !== "blocked").length > 0 && shown.filter((c) => c.level !== "blocked").every((c) => sel?.has(c.inv.id));
  const toggleAll = () => setSel((s) => { const n = new Set(s ?? []); shown.filter((c) => c.level !== "blocked").forEach((c) => (allOn ? n.delete(c.inv.id) : n.add(c.inv.id))); return n; });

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

  return createPortal(
    <div className={`bzi-backdrop ${closing ? "is-closing" : ""}`} onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) close(); }}>
      <div className="bzi-modal rts" role="dialog" aria-modal="true" aria-label="Send invoices">
        <header className="bzi-head">
          <span className="bzi-head-ico"><Ico d={IC.send} s={18} /></span>
          <div className="bzi-head-t">
            <span className="bzi-kicker">To invoice · checked by simple rules — nothing goes out until you press Send</span>
            <div className="bzi-head-row"><h2>Send invoices</h2></div>
          </div>
          <button className="bzi-x" onClick={close} disabled={!!busy} aria-label="Close"><Ico d={IC.x} s={18} /></button>
        </header>

        <div className="rts-body">
          <div className="rts-tiles" role="tablist">
            {LEVELS.map((l) => (
              <button key={l.k} role="tab" aria-selected={tab === l.k} className={`rts-tile is-${l.k} ${tab === l.k ? "is-on" : ""}`} onClick={() => setTab(tab === l.k ? "all" : l.k)}>
                <i><Ico d={l.k === "ready" ? IC.check : l.k === "check" ? WARN : LOCK} s={15} /></i>
                <span><b>{checks ? count(l.k) : "–"}</b><em>{l.t}</em><small>{l.sub}</small></span>
              </button>
            ))}
          </div>

          <div className="rts-list">
            <div className="rts-head">
              <button className={`rts-ck ${allOn ? "is-on" : ""}`} onClick={toggleAll} aria-label="Tick all" disabled={!!busy}><Ico d={IC.check} s={12} /></button>
              <span>Invoice</span><span>What the rules say</span><span>Goes to</span><span className="is-r">Total</span><span />
            </div>
            {!checks && [0, 1, 2, 3].map((i) => <div key={i} className="rts-skel" style={{ animationDelay: `${i * 0.1}s` }} />)}
            {checks && shown.length === 0 && <p className="rts-none">{drafts.length ? "Nothing here." : "No drafts waiting."}</p>}
            {shown.map((c) => {
              const r = res?.get(c.inv.id);
              const on = !!sel?.has(c.inv.id) && c.level !== "blocked";
              const to = mailsOf(c.inv.bill_to?.email || (c.inv.client_id ? clientOf.get(c.inv.client_id)?.email : "")).join(", ");
              return (
                <div key={c.inv.id} className={`rts-row is-${c.level} ${on ? "is-on" : ""} ${r ? (r.ok ? "is-sent" : "is-fail") : ""}`} onClick={() => toggle(c)}>
                  <button className={`rts-ck ${on ? "is-on" : ""}`} disabled={c.level === "blocked" || !!busy || !!r?.ok} aria-label={on ? "Untick" : "Tick"} onClick={(e) => { e.stopPropagation(); toggle(c); }}>
                    <Ico d={c.level === "blocked" ? LOCK : IC.check} s={12} />
                  </button>
                  <span className="rts-inv">
                    <ClientLogo name={nameOf(c.inv)} website={siteOf(c.inv.client_id, c.inv.bill_to?.email)} size={30} />
                    <span><b>{nameOf(c.inv)}</b><small>{c.inv.number || "No number"} · {fmtDate(c.inv.issue_date)} · {c.inv.source === "auto" ? "automatic" : "by hand"}</small></span>
                  </span>
                  <span className="rts-why">
                    {r ? (r.ok ? <i className="rts-tag is-sent"><Ico d={IC.check} s={11} />E-mailed</i> : <i className="rts-tag is-block"><Ico d={IC.x} s={11} />{r.error}</i>)
                      : c.issues.length === 0 ? <i className="rts-tag is-ok"><Ico d={IC.check} s={11} />All good</i>
                        : c.issues.map((x, k) => <i key={k} className={`rts-tag ${x.lv === "block" ? "is-block" : "is-warn"}`}>{x.t}</i>)}
                  </span>
                  <span className="rts-to"><b>{to || "—"}</b><small>{c.route.box ? `from ${c.route.box.email}${c.route.flow ? ` · ${c.route.flow.name}` : ""}` : "no mailbox"}</small></span>
                  <span className="rts-amt">{money(c.inv.amount)}</span>
                  <button className="rts-open" onClick={(e) => { e.stopPropagation(); onOpen(c.inv); }} disabled={!!busy} title="Open the invoice">Open</button>
                </div>
              );
            })}
          </div>
          {err && <p className="bzi-err">{err}</p>}
        </div>

        <footer className="bzi-actions rts-foot">
          {uncovered && boxes.length > 0 && !res && (
            <label className="rts-fb">
              <span>No workflow covers some — send those from</span>
              <select value={fb ?? ""} onChange={(e) => setFb(e.target.value || null)} disabled={!!busy}>
                {boxes.map((b) => <option key={b.id} value={b.id}>{b.email}</option>)}
              </select>
            </label>
          )}
          {res && !busy && <span className="rts-sum"><b>{sentN} sent</b>{failN ? <em>{`${failN} not sent`}</em> : null}</span>}
          <span className="bzi-sp" />
          {busy && <span className="rts-prog"><i style={{ width: `${(busy.done / busy.of) * 100}%` }} /></span>}
          <button className="bzi-btn" onClick={close} disabled={!!busy}>{res ? "Done" : "Cancel"}</button>
          {!(res && !busy && !picked.length) && <button className="bzi-btn is-primary is-big" disabled={!!busy || !picked.length} onClick={() => void send()}>
            <Ico d={IC.send} s={15} />{busy ? `Sending ${busy.done} of ${busy.of}…` : picked.length ? `Send ${picked.length} invoice${picked.length === 1 ? "" : "s"} · ${money(total)}` : "Tick the ones to send"}
          </button>}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
