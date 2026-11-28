/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Billing › Licenses — what the recurring products (licences, subscriptions: client_products with `recurring`)
 * bill, period by period: what is due now, the next 12 months, the renewals coming, and what has been billed.
 * Each period's invoice is tracked in license_bills (sql/162_license_bills.sql): marked sent (with its number),
 * then paid — or skipped. A period with no row is "to bill". The amounts follow the client's contract: the year's
 * price (with its increases and the partner's cut) split over the line's billing periods.
 */
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../api/supabase";
import { CompanyLogo, isActive, lineAnnual, lineStartOf, noteLines, periodLabel, periodsAYear, renewalOf, termWith, type Line } from "../clients/ClientWorkspace";
import "./LicenseBilling.css";

export type LicView = "due" | "schedule" | "renewals" | "history";
export const LIC_VIEWS: { key: LicView; label: string; icon: string }[] = [
  { key: "due", label: "To bill", icon: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4" },
  { key: "schedule", label: "Next 12 months", icon: "M3 5h18v16H3zM3 10h18M8 3v4M16 3v4" },
  { key: "renewals", label: "Renewals", icon: "M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" },
  { key: "history", label: "Billed", icon: "M20 6 9 17l-5-5" },
];

type Bill = { id: string; client_product_id: string; client_id: string | null; period_start: string; period_end: string | null; amount: number; status: "to_bill" | "sent" | "paid" | "skipped"; number: string | null; issued_on: string | null; sent_at: string | null; paid_at: string | null };
type Period = { key: string; line: Line; client: { id: string; name: string; website: string }; start: Date; end: Date; amount: number; per: number; bill: Bill | null };

const DAY = 864e5;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const toD = (s: string) => { const [y, m, d] = s.slice(0, 10).split("-").map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const addMonths = (d: Date, n: number) => { const x = new Date(d); x.setMonth(x.getMonth() + n); return x; };
const eur = (n: number) => `${Math.round(n).toLocaleString("de-DE")} €`;
const fmtD = (d: Date, y = false) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(y ? { year: "numeric" } : {}) });
const Ico = ({ d, s = 16 }: { d: string; s?: number }) => <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const I = {
  euro: "M18 6.5A7 7 0 1 0 18 17.5M4 10h10M4 14h10", due: "M12 8v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", send: "M22 2 11 13M22 2l-7 20-4-9-9-4z",
  check: "M20 6 9 17l-5-5", repeat: "M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3", skip: "M5 5l9 7-9 7zM18 5v14",
  undo: "M3 7v6h6M3.5 13a9 9 0 1 0 2.1-9.4L3 7", search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.3-4.3", x: "M6 6l12 12M18 6L6 18", cal: "M3 5h18v16H3zM3 10h18M8 3v4M16 3v4",
};

export default function LicenseBilling({ view, slot }: { view: LicView; slot?: HTMLElement | null }) {
  const [data, setData] = useState<{ clients: any[]; lines: Line[]; terms: Record<string, any>; sites: Record<string, string>; bills: Bill[]; missing: boolean } | null>(null);
  const [q, setQ] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [sending, setSending] = useState<Period | null>(null);
  const say = (m: string) => { setToast(m); window.setTimeout(() => setToast((x) => (x === m ? null : x)), 3200); };

  const load = async () => {
    const [cl, cp, pr, lb] = await Promise.all([
      supabase.from("clients").select("id, name, company_id, status").order("name"),
      supabase.from("client_products").select("*"),
      supabase.from("products").select("id, name"),
      supabase.from("license_bills").select("*"),
    ]);
    const pn: Record<string, string> = {};
    ((pr.data ?? []) as any[]).forEach((x) => { pn[x.id] = x.name; });
    const lines = ((cp.data ?? []) as any[]).map((r) => ({ ...r, name: pn[r.product_id] ?? r.name ?? "Product" })) as Line[];
    noteLines(lines);
    const tids = [...new Set(lines.flatMap((l) => [l.tracking_id, l.contract_tracking_id]).filter(Boolean))] as string[];
    const terms: Record<string, any> = {};
    for (let i = 0; i < tids.length; i += 150) {
      const { data: t } = await supabase.from("trackings").select("id, contract_terms").in("id", tids.slice(i, i + 150));
      ((t ?? []) as any[]).forEach((x) => { if (x.contract_terms) terms[x.id] = x.contract_terms; });
    }
    const coIds = [...new Set(((cl.data ?? []) as any[]).map((c) => c.company_id).filter(Boolean))] as string[];
    const sites: Record<string, string> = {};
    for (let i = 0; i < coIds.length; i += 150) {
      const { data: co } = await supabase.from("companies").select("id, website").in("id", coIds.slice(i, i + 150));
      ((co ?? []) as any[]).forEach((x) => { if (x.website) sites[x.id] = x.website; });
    }
    const missing = !!lb.error && /license_bills|does not exist|schema cache/i.test(String(lb.error.message ?? ""));
    setData({ clients: ((cl.data ?? []) as any[]).filter((c) => c.status !== "churned"), lines, terms, sites, bills: ((lb.data ?? []) as any[]).map((b) => ({ ...b, amount: Number(b.amount) || 0 })), missing });
  };
  useEffect(() => { void load(); }, []);

  /* ---- every billing period of every recurring line, from 3 months back to 12 ahead ---- */
  const { periods, lic } = useMemo(() => {
    if (!data) return { periods: [] as Period[], lic: [] as { line: Line; client: Period["client"]; annual: number; per: number; ren: ReturnType<typeof renewalOf>; next: Period | null }[] };
    const today = new Date(); today.setHours(0, 0, 0, 0);
    // invoices before this page existed were made elsewhere: a period counts from a month back (or when it has a row)
    const from = new Date(today.getTime() - 31 * DAY), to = addMonths(today, 12);
    const byClient = new Map(data.clients.map((c) => [c.id, c]));
    const billOf = new Map(data.bills.map((b) => [`${b.client_product_id}|${b.period_start}`, b]));
    const out: Period[] = [];
    const lic: { line: Line; client: Period["client"]; annual: number; per: number; ren: ReturnType<typeof renewalOf>; next: Period | null }[] = [];
    data.lines.forEach((l) => {
      const c = byClient.get(String(l.client_id));
      if (!c || !l.recurring || !isActive(l)) return;
      const ct = (l.contract_tracking_id || l.tracking_id) ? data.terms[l.contract_tracking_id || l.tracking_id] : null;
      const s0 = lineStartOf(l, ct);
      const annual = lineAnnual(l);
      const per = periodsAYear(l.period) || 1;
      const client = { id: c.id, name: c.name, website: c.company_id ? data.sites[c.company_id] ?? "" : "" };
      const ren = renewalOf(l, ct);
      const term = termWith(l, ct);
      let next: Period | null = null;
      if (s0 && annual > 0 && per !== 52) {
        const step = 12 / per;
        let k = 0, d = toD(s0);
        while (d < from && k < 600) { d = addMonths(d, step); k++; }
        for (let n = 0; n < 40 && d <= to; n++) {
          const e = new Date(addMonths(d, step).getTime() - DAY);
          if (term && !l.auto_renew && d >= term.end) break;
          const key = `${l.id}|${iso(d)}`;
          const p: Period = { key, line: l, client, start: new Date(d), end: e, amount: annual / per, per, bill: billOf.get(key) ?? null };
          out.push(p);
          if (!next && d >= today && !p.bill) next = p;
          d = addMonths(d, step);
        }
      }
      lic.push({ line: l, client, annual, per, ren, next });
    });
    out.sort((a, b) => a.start.getTime() - b.start.getTime() || a.client.name.localeCompare(b.client.name));
    return { periods: out, lic };
  }, [data]);

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const soon = new Date(today.getTime() + 30 * DAY);
  const fq = q.trim().toLowerCase();
  const match = (p: { client: { name: string }; line: Line }) => !fq || p.client.name.toLowerCase().includes(fq) || String(p.line.name).toLowerCase().includes(fq);
  const open = (p: Period) => !p.bill || p.bill.status === "to_bill";
  const due = periods.filter((p) => open(p) && p.start <= soon && match(p));
  const overdue = due.filter((p) => p.start < today);
  const arr = lic.reduce((s, x) => s + x.annual, 0);
  const year = today.getFullYear();
  const billedYear = (data?.bills ?? []).filter((b) => (b.status === "sent" || b.status === "paid") && (b.issued_on ?? b.period_start).startsWith(String(year))).reduce((s, b) => s + b.amount, 0);
  const unpaid = (data?.bills ?? []).filter((b) => b.status === "sent");
  const ren90 = lic.filter((x) => x.ren && x.ren.left <= 90);

  /* ---- writing ---- */
  const put = async (p: Period, patch: Partial<Bill>) => {
    if (data?.missing) { say("Run sql/162_license_bills.sql in Supabase to track license invoices."); return false; }
    const row = { client_product_id: p.line.id, client_id: p.client.id, period_start: iso(p.start), period_end: iso(p.end), amount: Math.round(p.amount * 100) / 100, updated_at: new Date().toISOString(), ...patch };
    const { error } = await supabase.from("license_bills").upsert(row, { onConflict: "client_product_id,period_start" });
    if (error) { say(error.message); return false; }
    await load();
    return true;
  };
  const markSent = async (p: Period, number: string, issued: string) => { if (await put(p, { status: "sent", number: number || null, issued_on: issued || iso(new Date()), sent_at: new Date().toISOString() })) say(`${p.client.name}: ${p.line.name} marked as billed`); setSending(null); };
  const markPaid = async (p: Period) => { if (await put(p, { status: "paid", paid_at: new Date().toISOString() })) say(`${p.client.name}: paid`); };
  const skip = async (p: Period) => { if (await put(p, { status: "skipped" })) say(`${p.client.name}: ${fmtD(p.start)} skipped`); };
  const undo = async (p: Period) => { if (await put(p, { status: "to_bill", number: null, sent_at: null, paid_at: null })) say("Back to bill"); };

  const search = (
    <label className="lb-search"><Ico d={I.search} s={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a client or product…" />{q && <button type="button" onClick={() => setQ("")} aria-label="Clear"><Ico d={I.x} s={13} /></button>}</label>
  );

  if (!data) return <div className="lb"><div className="lb-loading"><i /><i /><i /></div></div>;

  const row = (p: Period, i: number, actions = true) => {
    const st = p.bill?.status ?? "to_bill";
    const late = st === "to_bill" && p.start < today;
    return (
      <div key={p.key} className={`lb-row is-${st} ${late ? "is-late" : ""}`} style={{ ["--i" as string]: Math.min(i, 14) } as CSSProperties}>
        <span className="lb-who"><CompanyLogo name={p.client.name} website={p.client.website} className="lb-av" /><span><b>{p.client.name}</b><small>{p.line.name}</small></span></span>
        <span className="lb-per"><b>{fmtD(p.start)} – {fmtD(p.end, true)}</b><small>Billed every {periodLabel(p.line.period)}</small></span>
        <span className="lb-when"><b className={late ? "is-late" : ""}>{late ? `${Math.round((today.getTime() - p.start.getTime()) / DAY)} days late` : p.start.getTime() === today.getTime() ? "Today" : `in ${Math.round((p.start.getTime() - today.getTime()) / DAY)} days`}</b><small>{st === "sent" ? `Sent${p.bill?.number ? ` · ${p.bill.number}` : ""}` : st === "paid" ? "Paid" : st === "skipped" ? "Skipped" : "To bill"}</small></span>
        <b className="lb-amt">{eur(p.amount)}</b>
        <span className="lb-act">
          {actions && st === "to_bill" && <><button type="button" className="lb-btn is-main" onClick={() => setSending(p)}><Ico d={I.send} s={14} />Billed</button><button type="button" className="lb-ibtn" title="Skip this period" aria-label="Skip" onClick={() => void skip(p)}><Ico d={I.skip} s={14} /></button></>}
          {actions && st === "sent" && <><button type="button" className="lb-btn" onClick={() => void markPaid(p)}><Ico d={I.check} s={14} />Paid</button><button type="button" className="lb-ibtn" title="Back to bill" aria-label="Undo" onClick={() => void undo(p)}><Ico d={I.undo} s={14} /></button></>}
          {actions && (st === "paid" || st === "skipped") && <button type="button" className="lb-ibtn" title="Back to bill" aria-label="Undo" onClick={() => void undo(p)}><Ico d={I.undo} s={14} /></button>}
        </span>
      </div>
    );
  };

  /* ---- the 12 months ahead, as columns ---- */
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(today.getFullYear(), today.getMonth() + i, 1); return d; });
  const mKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}`;
  const inMonth = new Map<string, Period[]>();
  periods.filter((p) => p.start >= months[0] && match(p)).forEach((p) => { const k = mKey(p.start); inMonth.set(k, [...(inMonth.get(k) ?? []), p]); });
  const monthTot = months.map((m) => (inMonth.get(mKey(m)) ?? []).reduce((s, p) => s + p.amount, 0));
  const top = Math.max(1, ...monthTot);

  return (
    <div className="lb">
      {slot ? createPortal(search, slot) : null}
      {data.missing && (
        <div className="lb-setup"><Ico d={I.due} s={18} /><span><b>Tracking needs one SQL file</b> — run <code>sql/162_license_bills.sql</code> in Supabase to mark license invoices as sent and paid. Everything below is already worked out from the signed products.</span></div>
      )}
      <div className="lb-kpis">
        <div className="lb-kpi is-pine"><span className="lb-kpi-k"><i><Ico d={I.repeat} s={15} /></i>Recurring a year</span><b>{eur(arr)}</b><small>{lic.length} licence{lic.length === 1 ? "" : "s"} and subscriptions</small></div>
        <div className="lb-kpi is-lime"><span className="lb-kpi-k"><i><Ico d={I.send} s={15} /></i>To bill · 30 days</span><b>{eur(due.reduce((s, p) => s + p.amount, 0))}</b><small>{due.length} invoice{due.length === 1 ? "" : "s"}{overdue.length ? ` · ${overdue.length} late` : ""}</small></div>
        <div className="lb-kpi"><span className="lb-kpi-k"><i><Ico d={I.check} s={15} /></i>Billed in {year}</span><b>{eur(billedYear)}</b><small>{unpaid.length ? `${eur(unpaid.reduce((s, b) => s + b.amount, 0))} waiting to be paid` : "nothing waiting"}</small></div>
        <div className="lb-kpi"><span className="lb-kpi-k"><i><Ico d={I.repeat} s={15} /></i>Renewals · 90 days</span><b>{eur(ren90.reduce((s, x) => s + x.annual, 0))}</b><small>{ren90.length ? `${ren90.length} · next ${fmtD(ren90.slice().sort((a, b) => a.ren!.left - b.ren!.left)[0].ren!.end)}` : "none soon"}</small></div>
      </div>

      <section className="lb-sheet" key={view}>
        {view === "due" && (due.length ? <>
          <div className="lb-head"><span>Client and licence</span><span>Period</span><span>When</span><span className="is-r">Amount</span><span /></div>
          <div className="lb-list">{due.map((p, i) => row(p, i))}</div>
        </> : <div className="lb-empty"><Ico d={I.check} s={22} /><b>Nothing to bill in the next 30 days</b><span>Licence periods show here a month before they start.</span></div>)}

        {view === "schedule" && <>
          <div className="lb-months">
            {months.map((m, i) => (
              <div key={mKey(m)} className={`lb-month ${i === 0 ? "is-now" : ""}`} style={{ ["--h" as string]: `${(monthTot[i] / top) * 100}%`, ["--i" as string]: i } as CSSProperties}>
                <span className="lb-bar"><i /></span>
                <b>{monthTot[i] ? eur(monthTot[i]) : "—"}</b>
                <small>{m.toLocaleDateString("en-GB", { month: "short", year: m.getMonth() === 0 || i === 0 ? "2-digit" : undefined })}</small>
              </div>
            ))}
          </div>
          <div className="lb-cal">
            {months.filter((m) => (inMonth.get(mKey(m)) ?? []).length).map((m) => (
              <div key={mKey(m)} className="lb-cal-m">
                <header><b>{m.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</b><span>{eur((inMonth.get(mKey(m)) ?? []).reduce((s, p) => s + p.amount, 0))}</span></header>
                <div className="lb-list">{(inMonth.get(mKey(m)) ?? []).map((p, i) => row(p, i, p.start <= soon))}</div>
              </div>
            ))}
            {!periods.length && <div className="lb-empty"><Ico d={I.cal} s={22} /><b>No recurring products yet</b><span>Licences and subscriptions signed in a deal show here with their billing periods.</span></div>}
          </div>
        </>}

        {view === "renewals" && (() => {
          const xs = lic.filter((x) => x.ren && x.ren.left <= 365 && match(x)).sort((a, b) => a.ren!.left - b.ren!.left);
          return xs.length ? <>
            <div className="lb-head is-ren"><span>Client and licence</span><span>Renews</span><span>How</span><span className="is-r">A year</span><span>Next invoice</span></div>
            <div className="lb-list">{xs.map((x, i) => (
              <div key={x.line.id} className={`lb-row is-ren ${x.ren!.left <= 90 ? "is-soon" : ""}`} style={{ ["--i" as string]: Math.min(i, 14) } as CSSProperties}>
                <span className="lb-who"><CompanyLogo name={x.client.name} website={x.client.website} className="lb-av" /><span><b>{x.client.name}</b><small>{x.line.name}</small></span></span>
                <span className="lb-per"><b>{fmtD(x.ren!.end, true)}</b><small>in {x.ren!.left} days</small></span>
                <span className="lb-when"><b>{x.line.auto_renew || x.ren!.kind === "anniversary" ? "Renews by itself" : "Needs signing"}</b><small>billed every {periodLabel(x.line.period)}</small></span>
                <b className="lb-amt">{eur(x.annual)}</b>
                <span className="lb-per"><b>{x.next ? `${fmtD(x.next.start)} · ${eur(x.next.amount)}` : "—"}</b><small>{x.next ? "next period" : "nothing open"}</small></span>
              </div>
            ))}</div>
          </> : <div className="lb-empty"><Ico d={I.repeat} s={22} /><b>No renewals in the next 12 months</b><span>Licences with a term or an anniversary show here.</span></div>;
        })()}

        {view === "history" && (() => {
          const byLine = new Map(lic.map((x) => [String(x.line.id), x]));
          const xs = (data.bills ?? []).filter((b) => b.status !== "to_bill").flatMap((b): Period[] => {
            const x = byLine.get(String(b.client_product_id)); if (!x) return [];
            const st = toD(b.period_start), en = b.period_end ? toD(b.period_end) : new Date(addMonths(st, 12 / x.per).getTime() - DAY);
            return [{ key: `${b.client_product_id}|${b.period_start}`, line: x.line, client: x.client, start: st, end: en, amount: b.amount, per: x.per, bill: b }];
          }).filter(match).sort((a, b) => b.start.getTime() - a.start.getTime());
          return xs.length ? <>
            <div className="lb-head"><span>Client and licence</span><span>Period</span><span>Status</span><span className="is-r">Amount</span><span /></div>
            <div className="lb-list">{xs.map((p, i) => row(p, i))}</div>
          </> : <div className="lb-empty"><Ico d={I.send} s={22} /><b>Nothing billed yet</b><span>Mark a licence period as billed in “To bill” and it shows here until it's paid.</span></div>;
        })()}
      </section>

      {sending && <SendDialog p={sending} onClose={() => setSending(null)} onSave={(n, d) => void markSent(sending, n, d)} />}
      {toast && <div className="lb-toast" role="status"><Ico d={I.check} s={14} />{toast}</div>}
    </div>
  );
}

function SendDialog({ p, onClose, onSave }: { p: Period; onClose: () => void; onSave: (number: string, issued: string) => void }) {
  const [n, setN] = useState("");
  const [d, setD] = useState(iso(new Date()));
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return createPortal(
    <div className="lb-dlg-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="lb-dlg" role="dialog" aria-modal="true" aria-label="Mark as billed">
        <header><b>Mark as billed</b><small>{p.client.name} · {p.line.name} · {fmtD(p.start)} – {fmtD(p.end, true)}</small></header>
        <div className="lb-dlg-amt">{eur(p.amount)}<small>excl. VAT</small></div>
        <label><span>Invoice number</span><input autoFocus value={n} onChange={(e) => setN(e.target.value)} placeholder="e.g. 2026-0142" onKeyDown={(e) => { if (e.key === "Enter") onSave(n.trim(), d); }} /></label>
        <label><span>Issued on</span><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></label>
        <footer><button type="button" className="lb-btn" onClick={onClose}>Cancel</button><button type="button" className="lb-btn is-main" onClick={() => onSave(n.trim(), d)}>Mark as billed</button></footer>
      </div>
    </div>,
    document.body,
  );
}
