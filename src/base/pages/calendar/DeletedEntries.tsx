// Recently deleted calendar entries (SQL 219: calendar_entries_deleted, calendar_deleted_list, calendar_restore_entry).
// Every deleted entry is kept; here its owner (a boss: anyone in the company) puts it back with one click.
// BASE copy (2026-12-18) of the Enterprise dialog: same RPCs (the trigger is on the shared table); billable is in hours here.
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../components/api/supabase";
import "./DeletedEntries.css";

type Row = {
  log_id: string; entry_id: string; user_id: string | null; user_name: string | null;
  entry_date: string | null; start_min: number | null; end_min: number | null;
  client_id: string | null; client_name: string | null; billable: number | null; label: string | null;
  deleted_at: string; deleted_by_name: string | null; deleted_via: string | null;
};

const hm = (m: number | null) => (m == null ? "" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
const dayOf = (iso: string | null) => { if (!iso) return null; const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
const fmtHours = (n: number) => `${String(Math.round(n * 100) / 100).replace(/\.0+$/, "")}h`;
// the app's language comes through Intl (i18n patches it)
const when = (ts: string) => new Date(ts).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function DeletedEntries({ myId, onClose, onRestored }: { myId: string; onClose: () => void; onRestored: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, true>>({});
  const [q, setQ] = useState("");
  const [mine, setMine] = useState(false);

  useEffect(() => {
    let off = false;
    supabase.rpc("calendar_deleted_list", { p_days: 60 }).then(({ data, error }) => {
      if (off) return;
      if (error) { setErr(/calendar_deleted_list/.test(error.message) ? "Run sql/219_calendar_entries_deleted.sql in Supabase first." : error.message); setRows([]); return; }
      setRows((data ?? []) as Row[]);
    });
    return () => { off = true; };
  }, []);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const others = (rows ?? []).some((r) => r.user_id !== myId);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => (!mine || r.user_id === myId)
      && (!t || [r.client_name, r.label, r.user_name].some((s) => (s ?? "").toLowerCase().includes(t))));
  }, [rows, q, mine, myId]);

  const restore = async (r: Row) => {
    setBusy(r.log_id); setErr(null);
    const { error } = await supabase.rpc("calendar_restore_entry", { p_log_id: r.log_id });
    setBusy(null);
    if (error) { setErr(error.message); return; }
    setDone((d) => ({ ...d, [r.log_id]: true }));
    onRestored();
  };

  const left = shown.filter((r) => !done[r.log_id]).length;

  return createPortal(
    <div className="cde-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cde" role="dialog" aria-modal="true" aria-label="Recently deleted">
        <header className="cde-head">
          <span className="cde-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>
          </span>
          <span className="cde-t">
            <b>Recently deleted</b>
            <small>{rows == null ? "Loading…" : left === 1 ? "1 entry from the last 60 days · restore puts it back as it was" : `${left} entries from the last 60 days · restore puts it back as it was`}</small>
          </span>
          <button type="button" className="cde-x" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </header>

        {(rows?.length ?? 0) > 6 || others ? (
          <div className="cde-tools">
            <label className="cde-search">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /></svg>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a client, a person…" />
            </label>
            {others && (
              <span className="cde-seg" role="group">
                <button type="button" className={!mine ? "is-on" : ""} onClick={() => setMine(false)}>Everyone</button>
                <button type="button" className={mine ? "is-on" : ""} onClick={() => setMine(true)}>Only mine</button>
              </span>
            )}
          </div>
        ) : null}

        {err && <p className="cde-err">{err}</p>}

        <div className="cde-list">
          {rows == null && <div className="cde-skel" aria-hidden="true"><i /><i /><i /></div>}
          {rows != null && shown.length === 0 && !err && (
            <div className="cde-empty">
              <b>Nothing deleted</b>
              <small>{q || mine ? "No deleted entry matches." : "Entries deleted from now on show up here for 60 days."}</small>
            </div>
          )}
          {shown.map((r) => {
            const d = dayOf(r.entry_date);
            const isDone = !!done[r.log_id];
            const billed = Number(r.billable) || 0;
            const at = when(r.deleted_at);
            const gone = r.deleted_via === "server" ? `Deleted ${at} by the calendar sync`
              : r.deleted_via === "db" ? `Deleted ${at} automatically`
              : r.deleted_by_name ? `Deleted ${at} by ${r.deleted_by_name}` : `Deleted ${at}`;
            return (
              <div key={r.log_id} className={`cde-row ${isDone ? "is-done" : ""}`}>
                <span className="cde-day" aria-hidden="true">
                  <small>{d ? d.toLocaleDateString(undefined, { month: "short" }).replace(".", "") : "—"}</small>
                  <b>{d ? d.getDate() : "?"}</b>
                  <small>{d ? d.toLocaleDateString(undefined, { weekday: "short" }).replace(".", "") : ""}</small>
                </span>
                <span className="cde-main">
                  <b>{r.client_name || r.label || "Entry"}</b>
                  <span className="cde-facts">
                    {others && r.user_name && <span>{r.user_id === myId ? "You" : r.user_name}</span>}
                    {r.start_min != null && <span>{hm(r.start_min)}–{hm(r.end_min)}</span>}
                    {billed > 0 ? <span className="cde-bill">{fmtHours(billed)}</span> : <span>Not billable</span>}
                    {r.client_name && r.label && <span className="cde-note" title={r.label}>{r.label}</span>}
                  </span>
                  <small className="cde-when">{gone}</small>
                </span>
                {isDone ? (
                  <span className="cde-ok">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                    Restored
                  </span>
                ) : (
                  <button type="button" className="cde-btn" disabled={busy === r.log_id} onClick={() => restore(r)}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14l-5-5 5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
                    {busy === r.log_id ? "Restoring…" : "Restore"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
