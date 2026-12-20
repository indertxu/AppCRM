/* =====================================================================
   BASE 2026-12-20 · Billing › Agent › Collections — what's overdue and what to do about it.
   Figures (overdue, how late on average, due in the next 14 days), the overdue by age, and every
   overdue invoice ranked by days late × amount: the client's usual delay, the reminders sent so far
   (the workflows' and the agent's), a promised date. Pick some → payment reminders (billing-flows
   agent_remind: each one from its overdue workflow's mailbox, else the agent's) or mark them paid.
   Nothing goes out without the confirm bar.
   ===================================================================== */
import { useCallback, useEffect, useMemo, useState } from "react";
import ClientLogo from "../ClientLogo";
import { fmtDate, markPaid, money, money0, todayIso, type Invoice } from "../billingApi";
import { I, Ico } from "../flows/flowsUi";
import { loadCollections, remindInvoices, type Collections, type Overdue } from "./agentApi";

const BUCKET_TONE = ["is-1", "is-2", "is-3", "is-4"];
const toneOf = (late: number) => (late > 90 ? "is-4" : late > 60 ? "is-3" : late > 30 ? "is-2" : "is-1");
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);

export default function AgentCollections({ invoices, siteOf, onOpen, reload, mailbox }: {
  invoices: Invoice[] | null;
  siteOf: (id: string | null, email?: string | null) => string;
  onOpen: (inv: Invoice) => void;
  reload: () => Promise<void>;
  /** the agent's mailbox (reminders a workflow doesn't cover go from it) */
  mailbox: string | null;
}) {
  const today = todayIso();
  const [data, setData] = useState<Collections | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<null | { kind: "remind" | "paid"; ids: string[] }>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [bucket, setBucket] = useState<number | null>(null);

  const load = useCallback(() => {
    if (!invoices) return;
    loadCollections(invoices, today).then(setData).catch((e) => setErr(e?.message ?? String(e)));
  }, [invoices, today]);
  useEffect(load, [load]);

  const BK: [number, number][] = [[1, 30], [31, 60], [61, 90], [91, 1e9]];
  const rows = useMemo(() => (data?.items ?? []).filter((x) => bucket === null || (x.late >= BK[bucket][0] && x.late <= BK[bucket][1])), [data, bucket]); // eslint-disable-line react-hooks/exhaustive-deps
  const promised = (x: Overdue) => !!x.inv.expected_date && x.inv.expected_date >= today;
  /** worth a reminder now: no promise ahead and nothing sent in the last 7 days */
  const due = (x: Overdue) => !promised(x) && (!x.lastReminder || dayDiff(x.lastReminder, today) >= 7);
  const selAmount = (data?.items ?? []).filter((x) => sel.has(x.inv.id)).reduce((a, x) => a + x.amount, 0);
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const go = async () => {
    if (!ask) return;
    setBusy(true); setErr(null); setNote(null);
    try {
      if (ask.kind === "remind") {
        const r = await remindInvoices(ask.ids);
        if ("error" in r) setErr(r.error);
        else {
          const ok = r.filter((x) => x.ok).length, bad = r.filter((x) => !x.ok);
          setNote(bad.length ? `${ok} reminder${ok === 1 ? "" : "s"} sent · ${bad.length} not sent: ${bad[0].error}` : `${ok} reminder${ok === 1 ? "" : "s"} sent`);
        }
      } else {
        const n = await markPaid(ask.ids, today);
        setNote(`${n} marked as paid today`);
        await reload();
      }
      setSel(new Set()); setAsk(null);
      load();
    } catch (e: any) { setErr(e?.message ?? String(e)); }
    setBusy(false);
  };

  if (!data) return <div className="bcol"><div className="bcol-skel" aria-hidden="true"><span /><span /><span /></div>{err && <p className="bag-err"><Ico d={I.alert} s={14} />{err}</p>}</div>;
  if (!data.items.length) return (
    <div className="bcol">
      <div className="bag2-clear"><Ico d={I.check} s={18} /><b>Nothing overdue</b><small>{!data.dueSoon.n ? "Every sent invoice is within its terms." : data.dueSoon.n === 1 ? `1 invoice (${money0(data.dueSoon.amount)}) falls due in the next 14 days.` : `${data.dueSoon.n} invoices (${money0(data.dueSoon.amount)}) fall due in the next 14 days.`}</small></div>
    </div>
  );
  const maxB = Math.max(1, ...data.buckets.map((b) => b.amount));
  const nDue = data.items.filter(due).length;

  return (
    <div className="bcol">
      <div className="bag3-sum">
        <div className="bag3-figs">
          <span className="bag3-fig is-main"><b className="is-red">{money0(data.total)}</b><em>{`overdue · ${data.items.length} invoice${data.items.length === 1 ? "" : "s"}`}</em></span>
          <span className="bag3-fig"><b>{`${data.avgLate} d`}</b><em>late on average</em></span>
          <span className="bag3-fig"><b className="is-amber">{money0(data.dueSoon.amount)}</b><em>{`due in 14 days · ${data.dueSoon.n}`}</em></span>
          <span className="bag3-cta">
            <button className="bag3-fix" disabled={busy || !nDue} onClick={() => setSel(new Set(data.items.filter(due).map((x) => x.inv.id)))} title="No promise ahead and no reminder in the last 7 days">
              <Ico d={I.mail} s={15} />Pick the ones to chase<em>{nDue}</em>
            </button>
          </span>
        </div>
      </div>

      {/* the overdue by age: click one to see only those */}
      <div className="bcol-ages" role="group" aria-label="Overdue by age">
        {data.buckets.map((b, k) => (
          <button key={b.k} className={`bcol-age ${BUCKET_TONE[k]} ${bucket === k ? "is-on" : ""}`} disabled={!b.n} onClick={() => setBucket(bucket === k ? null : k)} aria-pressed={bucket === k}>
            <span className="bcol-age-t"><b>{b.k}</b><small>{`${b.n} · ${money0(b.amount)}`}</small></span>
            <i><s style={{ width: `${(b.amount / maxB) * 100}%` }} /></i>
          </button>
        ))}
      </div>

      {(sel.size > 0 || ask) && (
        <div className={`bcol-bar ${ask ? "is-ask" : ""}`}>
          {ask ? (
            <>
              <span className="bcol-bar-t">
                <b>{ask.kind === "remind" ? `Send ${ask.ids.length} payment reminder${ask.ids.length === 1 ? "" : "s"}?` : `Mark ${ask.ids.length} invoice${ask.ids.length === 1 ? "" : "s"} as paid today?`}</b>
                <small>{ask.kind === "remind" ? (mailbox ? `Each client gets its invoice again with a reminder — from its overdue workflow's mailbox, else from ${mailbox}.` : "Each client gets its invoice again with a reminder, from its overdue workflow's mailbox.") : "They leave Collections; you can undo it from the invoice."}</small>
              </span>
              <button className="bag3-do" disabled={busy} onClick={() => void go()}><Ico d={ask.kind === "remind" ? I.send : I.check} s={13} />{busy ? "Working…" : ask.kind === "remind" ? "Send" : "Mark paid"}</button>
              <button className="bag3-no" disabled={busy} onClick={() => setAsk(null)}>Cancel</button>
            </>
          ) : (
            <>
              <span className="bcol-bar-t"><b>{`${sel.size} selected · ${money0(selAmount)}`}</b></span>
              <button className="bag3-do" onClick={() => setAsk({ kind: "remind", ids: [...sel] })}><Ico d={I.mail} s={13} />Send reminders</button>
              <button className="bag3-no" onClick={() => setAsk({ kind: "paid", ids: [...sel] })}><Ico d={I.check} s={13} />Mark paid</button>
              <button className="bag3-no" onClick={() => setSel(new Set())}>Clear</button>
            </>
          )}
        </div>
      )}
      {note && <p className="bcol-note"><Ico d={I.check} s={13} />{note}</p>}

      <div className="bag3-sec"><span>Overdue</span><em>{rows.length}</em><small>Most days late × amount first</small></div>
      <div className="bcol-list">
        {rows.map((x) => {
          const inv = x.inv;
          const who = String(inv.bill_to?.legal_name || inv.bill_to?.name || "—");
          return (
            <div key={inv.id} className={`bcol-row ${sel.has(inv.id) ? "is-sel" : ""}`}>
              <label className="bcol-ck"><input type="checkbox" checked={sel.has(inv.id)} onChange={() => toggle(inv.id)} aria-label="Select" /><i /></label>
              <ClientLogo name={who} website={siteOf(inv.client_id, inv.bill_to?.email)} size={28} />
              <span className="bcol-row-c">
                <b>{who}</b>
                <small><span className="notranslate">{inv.number || "—"}</span>{` · due ${fmtDate(inv.due_date)}`}{x.habit !== null && <em className="bcol-habit">{x.habit > 0 ? `usually pays ${x.habit} d late` : "usually pays on time"}</em>}</small>
              </span>
              <span className="bcol-row-m">
                {promised(x) ? <em className="bcol-chip is-prom"><Ico d={I.cal} s={11} />{`promised ${fmtDate(inv.expected_date)}`}</em>
                  : x.reminders ? <em className="bcol-chip"><Ico d={I.mail} s={11} />{x.reminders === 1 ? `1 reminder · ${fmtDate(x.lastReminder)}` : `${x.reminders} reminders · last ${fmtDate(x.lastReminder)}`}</em>
                  : <em className="bcol-chip is-none">No reminder yet</em>}
              </span>
              <span className={`bcol-late ${toneOf(x.late)}`}><b>{`${x.late} d`}</b><small>late</small></span>
              <span className="bag3-row-t">{money(x.amount)}</span>
              <span className="bag3-row-a">
                <button className="bag-ib is-fix" disabled={busy} title="Send a payment reminder" onClick={() => setAsk({ kind: "remind", ids: [inv.id] })}><Ico d={I.mail} s={13} /></button>
                <button className="bag-ib" disabled={busy} title="Mark as paid today" onClick={() => setAsk({ kind: "paid", ids: [inv.id] })}><Ico d={I.check} s={13} /></button>
                <button className="bag-ib" title="Open the invoice" onClick={() => onOpen(inv)}><Ico d={I.edit} s={13} /></button>
              </span>
            </div>
          );
        })}
      </div>
      {err && <p className="bag-err"><Ico d={I.alert} s={14} />{err}</p>}
    </div>
  );
}
