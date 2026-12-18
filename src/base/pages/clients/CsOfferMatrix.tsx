/* eslint-disable @typescript-eslint/no-explicit-any */
/* =====================================================================
   Customer success › Accounts › Products (2026-12-02, 175_cs_offerings.sql)
   One row per account, one column per thing we offer. A click on a cell: has it → doesn't → not marked.
   A column's menu: a campaign to the clients with / without it, tick everyone shown, edit, move, remove.
   A product tied to catalog products is ticked by itself for clients with an active line of one of them.
   ===================================================================== */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { CompanyLogo } from "./ClientWorkspace";
import { supabase } from "../../../components/api/supabase";
import {
  useCsOfferings, offerState, setOfferMark, saveOffering, deleteOffering, moveOffering,
  NEEDS_OFFERINGS, OFFER_COLORS, type CsOffering, type CsOfferState,
} from "./csOfferings";
import "./CsOfferMatrix.css";

type Row = { id: string; name: string; website: string; lines: any[] };
const P = { fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
const Ico = {
  check: <svg viewBox="0 0 24 24" {...P}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>,
  x: <svg viewBox="0 0 24 24" {...P}><path d="M7 7l10 10M17 7L7 17" /></svg>,
  plus: <svg viewBox="0 0 24 24" {...P}><path d="M12 6v12M6 12h12" /></svg>,
  chev: <svg viewBox="0 0 24 24" {...P}><path d="M7 10l5 5 5-5" /></svg>,
  send: <svg viewBox="0 0 24 24" {...P} strokeWidth={2}><path d="M21 3L10 14M21 3l-7 18-4-7-7-4z" /></svg>,
  edit: <svg viewBox="0 0 24 24" {...P} strokeWidth={2}><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg>,
  left: <svg viewBox="0 0 24 24" {...P} strokeWidth={2}><path d="M15 6l-6 6 6 6" /></svg>,
  right: <svg viewBox="0 0 24 24" {...P} strokeWidth={2}><path d="M9 6l6 6-6 6" /></svg>,
  trash: <svg viewBox="0 0 24 24" {...P} strokeWidth={2}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>,
  link: <svg viewBox="0 0 24 24" {...P} strokeWidth={2}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>,
  grid: <svg viewBox="0 0 24 24" {...P} strokeWidth={2}><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M4 10h16M10 4v16" /></svg>,
};
const TIP: Record<CsOfferState, string> = {
  has: "Has it — click: doesn't have it",
  auto: "Has it (an active product line says so) — click: doesn't have it",
  no: "Doesn't have it — click: clear",
  none: "Not marked — click: has it",
};

export function CsOfferMatrix({ rows, onOpen, onCampaign, say }: {
  rows: Row[];
  onOpen: (id: string) => void; onCampaign: (o: CsOffering, has: boolean) => void; say: (m: string) => void;
}) {
  const { loaded, ready, offerings, marks } = useCsOfferings();
  const [dlg, setDlg] = useState<Partial<CsOffering> | null>(null);
  const [menu, setMenu] = useState<{ o: CsOffering; x: number; y: number } | null>(null);
  const [sure, setSure] = useState(false);
  /** the product catalog, to tie a column to (the ones clients have first) */
  const [catalog, setCatalog] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let alive = true;
    void Promise.resolve(supabase.from("products").select("id, name, active").order("name")).then((r: any) => { if (alive) setCatalog(((r.data ?? []) as any[]).filter((p) => p.active !== false).map((p) => ({ id: p.id, name: p.name }))); });
    return () => { alive = false; };
  }, []);
  const products = useMemo(() => {
    const used = new Map<string, number>();
    rows.forEach((r) => r.lines.forEach((l) => { if (l.product_id) used.set(l.product_id, (used.get(l.product_id) ?? 0) + 1); }));
    return [...catalog].sort((a, b) => (used.get(b.id) ?? 0) - (used.get(a.id) ?? 0) || a.name.localeCompare(b.name));
  }, [catalog, rows]);
  const state = (o: CsOffering, r: Row) => offerState(o, r.id, r.lines, marks);
  const counts = useMemo(() => Object.fromEntries(offerings.map((o) => [o.id, rows.filter((r) => { const s = state(o, r); return s === "has" || s === "auto"; }).length])),
    [offerings, rows, marks]); // eslint-disable-line react-hooks/exhaustive-deps

  const mark = async (ids: string[], o: CsOffering, has: boolean | null) => { const e = await setOfferMark(ids, o.id, has); if (e) say(e); };
  const cycle = (o: CsOffering, r: Row) => { const s = state(o, r); void mark([r.id], o, s === "has" || s === "auto" ? false : s === "no" ? null : true); };
  const openMenu = (o: CsOffering, el: HTMLElement) => { const b = el.getBoundingClientRect(); setSure(false); setMenu({ o, x: Math.min(b.left, window.innerWidth - 276), y: b.bottom + 6 }); };
  useEffect(() => {
    if (!menu) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null); };
    const close = () => setMenu(null);
    window.addEventListener("keydown", k); window.addEventListener("resize", close);
    return () => { window.removeEventListener("keydown", k); window.removeEventListener("resize", close); };
  }, [menu]);

  if (!loaded) return <div className="cso"><div className="cso-load" aria-busy="true"><span /><span /><span /></div></div>;
  if (!ready) return <div className="cso"><div className="cso-empty"><span className="cso-empty-i">{Ico.grid}</span><h3>Almost there</h3><p>{NEEDS_OFFERINGS}</p></div></div>;

  const tmpl = `minmax(240px, 300px) repeat(${offerings.length}, minmax(128px, 200px)) minmax(128px, 1fr)`;
  return (
    <div className="cso">
      {!offerings.length ? (
        <div className="cso-empty">
          <span className="cso-empty-i">{Ico.grid}</span>
          <h3>What does each client have?</h3>
          <p>Add what you offer — from your catalog or your own — then tick it per client. Campaigns can then go to everyone who has it, or doesn't.</p>
          {products.length > 0 && <div className="cso-sugg">{products.slice(0, 6).map((p) => (
            <button key={p.id} type="button" onClick={async () => { const r = await saveOffering({ name: p.name, product_ids: [p.id], color: OFFER_COLORS[offerings.length % OFFER_COLORS.length] }); if (r.error) say(r.error); }}>{Ico.plus}{p.name}</button>
          ))}</div>}
          <button type="button" className="cso-go" onClick={() => setDlg({ color: OFFER_COLORS[0], product_ids: [] })}>{Ico.plus}Add a product</button>
        </div>
      ) : (
        <div className="cso-scroll">
          <div className="cso-grid" style={{ ["--cso-cols" as string]: tmpl } as CSSProperties}>
            <div className="cso-row is-head">
              <div className="cso-acc is-h"><b>Account</b><small>{rows.length} shown</small></div>
              {offerings.map((o) => {
                const n = counts[o.id] ?? 0;
                return (
                  <div key={o.id} className="cso-h" style={{ ["--c" as string]: o.color || OFFER_COLORS[0] } as CSSProperties}>
                    <button type="button" className="cso-h-b" onClick={(e) => openMenu(o, e.currentTarget)} aria-haspopup="menu" aria-expanded={menu?.o.id === o.id} title={`${o.name} — campaigns, tick everyone, edit`}>
                      <span className="cso-h-t"><i />{o.product_ids.length > 0 && <em className="cso-h-ln" title="Ticked by itself from active product lines">{Ico.link}</em>}<b>{o.name}</b>{Ico.chev}</span>
                      <span className="cso-h-m"><span style={{ width: `${rows.length ? (n / rows.length) * 100 : 0}%` }} /></span>
                      <small><b>{n}</b> of {rows.length}</small>
                    </button>
                  </div>
                );
              })}
              <div className="cso-add"><button type="button" onClick={() => setDlg({ color: OFFER_COLORS[offerings.length % OFFER_COLORS.length], product_ids: [] })}>{Ico.plus}Add</button></div>
            </div>
            {rows.map((r, i) => {
              const have = offerings.filter((o) => { const s = state(o, r); return s === "has" || s === "auto"; }).length;
              return (
                <div key={r.id} className="cso-row" style={{ ["--i" as string]: Math.min(i, 16) } as CSSProperties}>
                  <button type="button" className="cso-acc" onClick={() => onOpen(r.id)} title={`Open ${r.name}`}>
                    <CompanyLogo name={r.name} website={r.website} className="cx-av is-sm" />
                    <span className="cso-acc-t"><b>{r.name}</b><small>{have} of {offerings.length}</small></span>
                  </button>
                  {offerings.map((o) => {
                    const s = state(o, r);
                    return (
                      <span key={o.id} className="cso-td">
                        <button type="button" className={`cso-c is-${s}`} style={{ ["--c" as string]: o.color || OFFER_COLORS[0] } as CSSProperties}
                          onClick={() => cycle(o, r)} title={TIP[s]} aria-label={`${r.name} · ${o.name}: ${TIP[s]}`}>
                          {s === "has" || s === "auto" ? Ico.check : s === "no" ? Ico.x : Ico.plus}
                        </button>
                      </span>
                    );
                  })}
                  <span />
                </div>
              );
            })}
            {!rows.length && <div className="cso-none">No accounts match the filters.</div>}
          </div>
        </div>
      )}
      {offerings.length > 0 && <footer className="cso-key" aria-label="Key">
        <span><i className="cso-c is-has">{Ico.check}</i>Has it</span>
        <span><i className="cso-c is-auto">{Ico.check}</i>From an active product line</span>
        <span><i className="cso-c is-no">{Ico.x}</i>Doesn't have it</span>
        <span><i className="cso-c is-none" />Not marked</span>
      </footer>}

      {menu && createPortal(
        <>
          <div className="cso-layer" onPointerDown={() => setMenu(null)} />
          <div className="cso-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
            <header><i style={{ background: menu.o.color || OFFER_COLORS[0] }} /><b>{menu.o.name}</b><small>{counts[menu.o.id] ?? 0} of {rows.length} have it</small></header>
            <button type="button" role="menuitem" className="is-main" onClick={() => { setMenu(null); onCampaign(menu.o, false); }}>{Ico.send}<span><b>Campaign to those without it</b><small>{rows.length - (counts[menu.o.id] ?? 0)} clients right now</small></span></button>
            <button type="button" role="menuitem" onClick={() => { setMenu(null); onCampaign(menu.o, true); }}>{Ico.send}<span><b>Campaign to those with it</b><small>{counts[menu.o.id] ?? 0} clients right now</small></span></button>
            <hr />
            <button type="button" role="menuitem" onClick={() => { const o = menu.o; setMenu(null); void mark(rows.map((r) => r.id), o, true); say(`${rows.length} account${rows.length === 1 ? "" : "s"} ticked: ${o.name}`); }}>{Ico.check}<span><b>Tick all {rows.length} shown</b></span></button>
            <button type="button" role="menuitem" onClick={() => { const o = menu.o; setMenu(null); void mark(rows.map((r) => r.id), o, null); say(`Marks cleared for ${o.name}`); }}>{Ico.x}<span><b>Clear the marks of those shown</b></span></button>
            <hr />
            <div className="cso-menu-row">
              <button type="button" onClick={() => { const o = menu.o; setMenu(null); setDlg(o); }}>{Ico.edit}Edit</button>
              <button type="button" aria-label="Move left" title="Move left" disabled={offerings[0]?.id === menu.o.id} onClick={() => { void moveOffering(menu.o.id, -1); setMenu(null); }}>{Ico.left}</button>
              <button type="button" aria-label="Move right" title="Move right" disabled={offerings[offerings.length - 1]?.id === menu.o.id} onClick={() => { void moveOffering(menu.o.id, 1); setMenu(null); }}>{Ico.right}</button>
              <button type="button" className={`is-del ${sure ? "is-sure" : ""}`} onClick={async () => { if (!sure) { setSure(true); return; } const o = menu.o; setMenu(null); const e = await deleteOffering(o.id); say(e ?? `${o.name} removed`); }}>{Ico.trash}{sure ? "Sure?" : ""}</button>
            </div>
          </div>
        </>, document.body)}

      {dlg && <OfferDialog init={dlg} products={products} taken={offerings.length} onClose={() => setDlg(null)} onSaved={(o, isNew) => { setDlg(null); say(isNew ? `${o.name} added — tick who has it` : `${o.name} saved`); }} say={say} />}
    </div>
  );
}

function OfferDialog({ init, products, taken, onClose, onSaved, say }: {
  init: Partial<CsOffering>; products: { id: string; name: string }[]; taken: number;
  onClose: () => void; onSaved: (o: CsOffering, isNew: boolean) => void; say: (m: string) => void;
}) {
  const [name, setName] = useState(init.name ?? "");
  const [color, setColor] = useState(init.color ?? OFFER_COLORS[taken % OFFER_COLORS.length]);
  const [ids, setIds] = useState<string[]>(init.product_ids ?? []);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { ref.current?.focus(); }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const tog = (p: { id: string; name: string }) => { setIds((xs) => (xs.includes(p.id) ? xs.filter((x) => x !== p.id) : [...xs, p.id])); if (!name.trim()) setName(p.name); };
  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    const r = await saveOffering({ id: init.id, name: name.trim(), color, product_ids: ids, sort: init.sort });
    setBusy(false);
    if (r.error || !r.row) { say(r.error ?? "Couldn't save"); return; }
    onSaved(r.row, !init.id);
  };
  return createPortal(
    <div className="cso-back" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="cso-dlg" role="dialog" aria-modal="true" aria-label={init.id ? "Edit product" : "Add a product"} onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <header><span className="cso-dlg-i" style={{ background: color }}>{Ico.grid}</span><span><b>{init.id ? "Edit product" : "Add a product"}</b><small>A column in the matrix, and a filter for campaigns</small></span></header>
        <label className="cso-f"><span>Name</span><input ref={ref} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Data warehouse" maxLength={60} /></label>
        <div className="cso-f"><span>Colour</span>
          <div className="cso-sw">{OFFER_COLORS.map((c) => <button key={c} type="button" className={c === color ? "is-on" : ""} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Colour ${c}`} />)}</div>
        </div>
        {products.length > 0 && <div className="cso-f"><span>Ticked by itself when the client has <i>optional</i></span>
          <div className="cso-pp">{products.map((p) => <button key={p.id} type="button" className={ids.includes(p.id) ? "is-on" : ""} onClick={() => tog(p)}>{ids.includes(p.id) ? Ico.check : Ico.plus}{p.name}</button>)}</div>
          <p className="cso-hint">Clients with an active product line of one of these count as having it — you can still untick them.</p>
        </div>}
        <footer><button type="button" className="cso-ghost" onClick={onClose}>Cancel</button><button type="submit" className="cso-go" disabled={!name.trim() || busy}>{busy ? "Saving…" : init.id ? "Save" : "Add product"}</button></footer>
      </form>
    </div>, document.body);
}

/** "Has it / doesn't have it" for audiences: one chip per product, a click goes any → has it → doesn't → any. */
export function OfferRuleChips({ value, onChange, chip }: { value?: { id: string; has: boolean }[]; onChange: (v: { id: string; has: boolean }[]) => void; chip: string }) {
  const { offerings } = useCsOfferings();
  if (!offerings.length) return null;
  const xs = value ?? [];
  const next = (id: string) => {
    const cur = xs.find((r) => r.id === id);
    const rest = xs.filter((r) => r.id !== id);
    onChange(!cur ? [...rest, { id, has: true }] : cur.has ? [...rest, { id, has: false }] : rest);
  };
  return (
    <>
      {offerings.map((o) => {
        const cur = xs.find((r) => r.id === o.id);
        return (
          <button key={o.id} type="button" className={`${chip} cso-rule ${cur ? (cur.has ? "is-on is-has" : "is-on is-no") : ""}`} style={{ ["--c" as string]: o.color || OFFER_COLORS[0] } as CSSProperties}
            onClick={() => next(o.id)} title="Click: has it → doesn't have it → any">
            {cur ? (cur.has ? Ico.check : Ico.x) : <i className="cso-rule-dot" />}{cur && !cur.has ? `No ${o.name}` : o.name}
          </button>
        );
      })}
    </>
  );
}
