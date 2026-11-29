/* =====================================================================
   BASE · Clients › a client › Tracking — the products sent to this client
   and where they are. Two phases for now: Sent → Delivered (+ Returned).
   The calendar drives it: "Shipment" logs one as Sent, "Delivered" marks it
   received (api/shipmentsApi, SQL 164/165). Click a row for its timeline.
   ===================================================================== */
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { loadClientShipments, whatOf, sentOn, PHASE_LABEL, type Phase, type Shipment } from "../../api/shipmentsApi";
import "./ClientShipments.css";

const P = {
  box: "M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8",
  truck: "M3 6h11v9H3zM14 9h4l3 3v3h-7M7 18.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17 18.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
  done: "M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 4-2.2M21 8v4.5M12 13v8M15.5 18l2 2 4-4.5",
  back: "M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  warn: "M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  cal: "M8 2v3M16 2v3M3.5 9h17M5 4.5h14A1.5 1.5 0 0 1 20.5 6v13A1.5 1.5 0 0 1 19 20.5H5A1.5 1.5 0 0 1 3.5 19V6A1.5 1.5 0 0 1 5 4.5z",
  down: "M6 9l6 6 6-6",
};
const Ico = ({ d, s = 16 }: { d: string; s?: number }) => (
  <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const day = (iso: string | null) => (iso ? new Date(iso.length <= 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: new Date(iso).getFullYear() === new Date().getFullYear() ? undefined : "numeric" }) : "—");
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const STEP_LABEL: Record<string, string> = {
  draft: "Created", ready: "Packed", picked: "Collected", in_transit: "Sent", out_for_delivery: "Out for delivery",
  delivered: "Delivered", exception: "Problem", returned: "Returned", cancelled: "Cancelled",
};
type Filter = "all" | Phase;

export default function ClientShipments({ clientId, clientName }: { clientId: string; clientName: string }) {
  const [list, setList] = useState<Shipment[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState<Filter>("all");
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let alive = true; setList(null); setErr(null);
    loadClientShipments(clientId).then((l) => { if (alive) setList(l); }).catch((x) => { if (alive) { setErr(String(x?.message ?? x)); setList([]); } });
    return () => { alive = false; };
  }, [clientId]);

  const n = useMemo(() => {
    const c = { all: 0, sent: 0, delivered: 0, returned: 0, units: 0 };
    (list ?? []).forEach((s) => { c.all++; c[s.phase]++; c.units += s.lines.reduce((t, l) => t + l.quantity, 0); });
    return c;
  }, [list]);
  const lastDelivered = useMemo(() => (list ?? []).filter((s) => s.delivered_at).map((s) => s.delivered_at!).sort().pop() ?? null, [list]);
  const shown = useMemo(() => {
    const l = (list ?? []).filter((s) => f === "all" || s.phase === f);
    // on the way first (oldest first: the one waiting longest on top), then the rest newest first
    return l.sort((a, b) => (a.phase === "sent" ? 0 : 1) - (b.phase === "sent" ? 0 : 1)
      || (a.phase === "sent" ? sentOn(a).localeCompare(sentOn(b)) : sentOn(b).localeCompare(sentOn(a))));
  }, [list, f]);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="cst">
      {/* the figures */}
      <div className="cst-kpis">
        <div className="cst-kpi is-sent"><i><Ico d={P.truck} s={18} /></i><span><b>{list ? n.sent : "–"}</b><small>On the way</small></span></div>
        <div className="cst-kpi is-delivered"><i><Ico d={P.done} s={18} /></i><span><b>{list ? n.delivered : "–"}</b><small>Delivered{lastDelivered ? ` · last ${day(lastDelivered)}` : ""}</small></span></div>
        <div className="cst-kpi"><i><Ico d={P.box} s={18} /></i><span><b>{list ? +n.units.toFixed(2) : "–"}</b><small>Units sent{n.returned ? ` · ${n.returned} returned` : ""}</small></span></div>
      </div>

      <div className="cst-bar">
        <div className="cst-seg" role="tablist" aria-label="Phase">
          {([["all", "All"], ["sent", "Sent"], ["delivered", "Delivered"], ...(n.returned ? [["returned", "Returned"]] : [])] as [Filter, string][]).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={f === k} className={f === k ? "is-on" : ""} onClick={() => setF(k)}>
              {l}<em>{list ? n[k] : ""}</em>
            </button>
          ))}
        </div>
        <span className="cst-how"><Ico d={P.cal} s={13} />Log them in the Calendar: <b>Shipment</b> when it leaves, <b>Delivered</b> when it arrives.</span>
      </div>

      {err && <p className="cst-err">{err}</p>}
      <div className="cst-list">
        {!list ? [0, 1, 2].map((i) => <span key={i} className="cst-skel" />)
          : shown.length === 0 ? (
            <div className="cst-empty">
              <span><Ico d={P.box} s={26} /></span>
              <b>{f === "all" ? `Nothing sent to ${clientName} yet` : f === "sent" ? "Nothing on its way" : f === "delivered" ? "Nothing delivered yet" : "Nothing returned"}</b>
              <small>When a product leaves, log a <b>Shipment</b> in the Calendar; when it arrives, log <b>Delivered</b>.</small>
            </div>
          ) : shown.map((s, i) => {
            const isOpen = open === s.id;
            const late = s.phase === "sent" && !!s.eta && s.eta < today;
            return (
              <div key={s.id} className={`cst-row is-${s.phase} ${s.status === "exception" ? "is-issue" : ""} ${isOpen ? "is-open" : ""}`} style={{ "--d": `${Math.min(i, 12) * 30}ms` } as CSSProperties}>
                <button type="button" className="cst-main" onClick={() => setOpen(isOpen ? null : s.id)} aria-expanded={isOpen}>
                  <i className="cst-ico"><Ico d={s.phase === "delivered" ? P.done : s.phase === "returned" ? P.back : s.status === "exception" ? P.warn : P.truck} s={18} /></i>
                  <span className="cst-what">
                    <b>{whatOf(s)}</b>
                    <small>{[s.number, s.carrier && `${s.carrier}${s.service ? ` ${s.service}` : ""}`, s.tracking_number].filter(Boolean).join(" · ") || "Logged in the calendar"}</small>
                  </span>
                  {/* Sent ●━━● Delivered */}
                  <span className="cst-track" aria-label={PHASE_LABEL[s.phase]}>
                    <span className="cst-dot is-done"><i /><small>Sent</small><em>{day(s.shipped_at ?? s.created_at)}</em></span>
                    <span className="cst-line"><i /></span>
                    <span className={`cst-dot ${s.phase === "delivered" ? "is-done" : s.phase === "returned" ? "is-back" : late ? "is-late" : ""}`}>
                      <i /><small>{s.phase === "returned" ? "Returned" : "Delivered"}</small>
                      <em>{s.phase === "delivered" ? day(s.delivered_at) : s.phase === "returned" ? "—" : s.eta ? `${late ? "Due" : "ETA"} ${day(s.eta)}` : "On the way"}</em>
                    </span>
                  </span>
                  <span className={`cst-pill is-${s.phase} ${s.status === "exception" ? "is-issue" : ""}`}>{s.status === "exception" ? "Problem" : PHASE_LABEL[s.phase]}</span>
                  <span className="cst-chev"><Ico d={P.down} s={15} /></span>
                </button>
                {s.issue && <p className="cst-issue"><Ico d={P.warn} s={13} />{s.issue}</p>}
                {isOpen && (
                  <div className="cst-more">
                    <ol className="cst-tl">
                      {(s.events ?? []).length === 0 ? <li className="is-none">No steps recorded.</li>
                        : (s.events ?? []).map((e, j) => (
                          <li key={j} className={`is-${e.status}`}>
                            <i />
                            <span><b>{STEP_LABEL[e.status] ?? e.status}</b>{e.location && <> · {e.location}</>}{e.note && <small>{e.note}</small>}</span>
                            <time>{when(e.at)}</time>
                          </li>
                        ))}
                    </ol>
                    <dl className="cst-facts">
                      {s.signed_by && <><dt>Received by</dt><dd>{s.signed_by}</dd></>}
                      {(s.ship_to?.city || s.ship_to?.street) && <><dt>To</dt><dd>{[[s.ship_to.street, s.ship_to.number].filter(Boolean).join(" "), [s.ship_to.postalCode, s.ship_to.city].filter(Boolean).join(" "), s.ship_to.country].filter(Boolean).join(", ")}</dd></>}
                      {s.lines.some((l) => l.serial_numbers.length) && <><dt>Serial numbers</dt><dd>{s.lines.flatMap((l) => l.serial_numbers).join(", ")}</dd></>}
                      {s.notes && <><dt>Notes</dt><dd>{s.notes}</dd></>}
                    </dl>
                  </div>
                )}
              </div>
            );
          })}
      </div>
    </div>
  );
}
