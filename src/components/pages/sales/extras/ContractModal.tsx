/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Select from "../../../framework/Select";
import DatePicker from "../../../framework/DatePicker";
import { NumInput } from "../../../framework/NumInput";
import type { Product } from "../../settings/catalogApi";
import ContractTermsForm, { Pct, Sec, Ico, TermInput, StepsProvider, type StepsCtx } from "./ContractTermsForm";
import ContractConfirm, { useEscape } from "./ContractConfirm";
import { graceLabel } from "./ContractPlan";
import { PriceMatrix } from "./ContractSummary";
import {
  contractFigures, contractDates, itemFigure, pricingMatrix, saveDealContract, deleteDealContract, uid, termLabel, PAY_LABEL,
  type DealContract, type ContractItem,
} from "./contractsApi";
import "./ContractTerms.css";
import "./ContractModern.css";
import { ContractTrack, ContractMilestones, PaymentPlan } from "./ContractPlan";

import { PicOr } from "../../../framework/avatars";
/* =====================================================================
   A contract on a deal: what it includes (products, each priced by its
   calculator — the product's own discounts, term and increments don't
   count, the contract's do — or just a fee of its own), its terms, and
   what it comes to, year by year and invoice by invoice.
   ===================================================================== */

const num = (v: string) => { const n = Number(String(v).replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const DOC = "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4";
const BOX = "M12 3l9 4.5-9 4.5-9-4.5zM3 12l9 4.5 9-4.5M3 16.5L12 21l9-4.5";
/** The six steps, asked one at a time, in plain words. */
const STEPS: { id: string; label: string; q: string; help: string; ico: string }[] = [
  { id: "includes", label: "Products", q: "What does the contract include?", help: "Add the products and fill in how much of each. Prices come from each product's calculator.", ico: "M12 3l9 4.5-9 4.5-9-4.5zM3 12l9 4.5 9-4.5M3 16.5L12 21l9-4.5" },
  { id: "length", label: "Length", q: "How long do they commit?", help: "The longer they commit, the bigger the discount from the template.", ico: "M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" },
  { id: "dates", label: "Dates", q: "When is it signed, and when does it start?", help: "Not signed yet? Leave it — dates count from today until you set it.", ico: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" },
  { id: "pay", label: "Payment", q: "How will they pay?", help: "Paying earlier can earn a discount.", ico: "M2 7h20v12H2zM2 11h20M6 15h4" },
  { id: "discounts", label: "Discounts", q: "Any discounts for this deal?", help: "Optional. Tick one from the template or add your own.", ico: "M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01" },
  { id: "terms", label: "Terms", q: "Invoicing, increments and renewal", help: "Already set from the template — change it only if something else was agreed.", ico: "M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4" },
];
const billLabel = (p: Product) => (p.billing === "recurring" ? (p.billing_period === "yearly" ? "Yearly" : "Monthly") : "One-time");

export default function ContractModal({ contract, products, money, readOnly, onClose, onSaved, onDeleted }: {
  contract: DealContract;
  products: Product[];
  money: (n: number) => string;
  readOnly?: boolean;
  onClose: () => void;
  onSaved: (c: DealContract) => void;
  onDeleted: (id: string) => void;
}) {
  const [c, setC] = useState<DealContract>(() => structuredClone(contract));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const d = c.data;
  const setD = (p: Partial<DealContract["data"]>) => setC((x) => ({ ...x, data: { ...x.data, ...p } }));
  const f = useMemo(() => contractFigures(d, products), [d, products]);
  const m = useMemo(() => pricingMatrix(d, products), [d, products]);
  const byId = useMemo(() => new Map(products.map((p) => [p.id!, p])), [products]);
  const allowed = products.filter((p) => p.active !== false && (!d.productIds.length || d.productIds.includes(p.id!)));
  const inIds = new Set(d.items.map((it) => it.product_id));
  const quick = allowed.filter((p) => !inIds.has(p.id!)).slice(0, 5);
  const setItem = (id: string, p: Partial<ContractItem>) => setD({ items: d.items.map((it) => (it.id === id ? { ...it, ...p } : it)) });
  const addItem = (pid: string) => {
    const p = byId.get(pid);
    if (!p) return;
    const values: Record<string, number> = {};
    (p.calculator?.variables ?? []).forEach((v) => { values[v.id ?? String(v.sort)] = Number(v.default_value) || 0; });
    setD({ items: [...d.items, { id: uid(), product_id: pid, tier_id: p.tiers[0]?.id ?? null, values, quantity: 1 }] });
  };
  const dirty = JSON.stringify(c) !== JSON.stringify(contract);
  // one step at a time: the stepper on top, Back / Next at the bottom, the summary on the right jumps to any step
  const [step, setStep] = useState<string>("includes");
  const [seen, setSeen] = useState<Set<string>>(() => new Set(c.id ? STEPS.map((s) => s.id) : ["includes"]));
  const go = (id: string) => { setStep(id); setSeen((x) => new Set(x).add(id)); requestAnimationFrame(() => document.querySelector(".ctm3-body")?.scrollTo({ top: 0, behavior: "smooth" })); };
  const si = Math.max(0, STEPS.findIndex((s) => s.id === step));
  const cur = STEPS[si];
  const stepsCtx: StepsCtx = { open: step, setOpen: (id) => { if (id) go(id); }, order: STEPS.map((s) => s.id), done: seen, finish: () => {} };
  const [ask, setAsk] = useState<null | "close" | "remove">(null);
  const close = () => { if (dirty && !readOnly) { setAsk("close"); return; } onClose(); };
  useEscape(() => { if (ask) setAsk(null); else close(); });
  const dt = contractDates(d);
  const pd = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const itemsYear = d.items.reduce((s, it) => s + itemFigure(it, byId.get(it.product_id)).perYear, 0);
  const yMax = Math.max(1, ...f.years.map((y) => Math.max(y.list, y.net)));
  const onDisc = d.discounts.filter((x) => x.on);
  /** What each step is set to, in a few words (stepper + summary). */
  const stepValue = (id: string): string => {
    if (id === "includes") { const names = [...d.items.map((it) => byId.get(it.product_id)?.name ?? "Product"), ...(Number(d.fee) ? ["Fee"] : [])]; return names.length ? names.join(", ") : "Nothing yet"; }
    if (id === "length") return termLabel(d.term);
    if (id === "dates") return pd(dt.start);
    if (id === "pay") return PAY_LABEL[d.payment];
    if (id === "discounts") return onDisc.length ? onDisc.map((x) => x.name || "Discount").join(", ") : "None";
    return d.autoRenew ? `Renews · ${d.noticeDays ?? 0} days' notice` : "Ends, no renewal";
  };
  /** …and in two or three words, under each step on top. */
  const stepShort = (id: string): string => {
    if (id === "includes") { const n = d.items.length + (Number(d.fee) ? 1 : 0); return n ? `${n} item${n === 1 ? "" : "s"} · ${money(itemsYear + (Number(d.fee) || 0))}` : "Nothing yet"; }
    if (id === "dates") return pd(dt.start);
    if (id === "discounts") return onDisc.length ? `${onDisc.length} applied` : "None";
    if (id === "terms") return d.autoRenew ? "Renews" : "Ends";
    return stepValue(id);
  };
  const stepFig = (id: string): string | null => {
    if (id === "includes") return itemsYear + (Number(d.fee) || 0) > 0 ? `${money(itemsYear + (Number(d.fee) || 0))}/yr` : null;
    if (id === "length") return f.durationPct ? `−${f.durationPct}%` : null;
    if (id === "pay") return f.paymentPct ? `−${f.paymentPct}%` : null;
    if (id === "discounts") return onDisc.length ? `−${onDisc.map((x) => (x.mode === "pct" ? `${x.value}%` : money(x.value))).join(" ")}` : null;
    if (id === "dates") return `→ ${pd(f.end)}`;
    return null;
  };

  const save = async () => {
    setBusy(true); setErr(null);
    const r = await saveDealContract(c, products);
    setBusy(false);
    if (r.error || !r.row) { setErr(r.error ?? "Not saved"); setAsk(null); return; }
    onSaved(r.row);
  };
  const remove = async () => {
    if (!c.id) { onClose(); return; }
    setBusy(true);
    const e = await deleteDealContract(c.id);
    setBusy(false);
    if (e) { setErr(e); return; }
    onDeleted(c.id);
  };

  return createPortal(
    <div className="ctm-back" onMouseDown={close}>
      <div className="ctm ctm2 ctm3" role="dialog" aria-modal="true" aria-label="Contract" onMouseDown={(e) => e.stopPropagation()}>
        {/* ============================================ panel 1 · the contract, step by step */}
        <section className="ctm2-calc">
          <header className="ctm-h ctm2-head">
            <span className="ctm-ico" aria-hidden="true"><Ico d={DOC} /></span>
            <div className="ctm-h-t">
              <em>Contract on the deal{readOnly ? " · read only" : ""}</em>
              <input className="ctm-name" value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} placeholder="Name the contract" disabled={readOnly} aria-label="Contract name" />
            </div>
            {!readOnly && c.id && <button type="button" className="ctm-del" onClick={() => setAsk("remove")} disabled={busy}>Remove from the deal</button>}
            <button type="button" className="ctm-x" onClick={close} aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
          </header>

          {/* the steps: where you are, what's done, jump to any */}
          <nav className="ctm3-steps" aria-label="Contract steps">
            {STEPS.map((s, i) => {
              const val = stepShort(s.id);
              return (
                <button key={s.id} type="button" className={`ctm3-step ${s.id === step ? "is-on" : ""} ${seen.has(s.id) && s.id !== step ? "is-done" : ""}`} onClick={() => go(s.id)} aria-current={s.id === step ? "step" : undefined}>
                  <span className="ctm3-step-n">{seen.has(s.id) && s.id !== step ? <Ico d="M5 12l5 5 9-10" w={2.6} /> : i + 1}</span>
                  <span className="ctm3-step-t"><b>{s.label}</b><em title={val}>{val}</em></span>
                </button>
              );
            })}
          </nav>

          <div className="ctm3-q" key={step}>
            <span className="ctm3-q-ico" aria-hidden="true"><Ico d={cur.ico} w={2} /></span>
            <div>
              <em>Step {si + 1} of {STEPS.length}</em>
              <h3>{cur.q}</h3>
              <p>{cur.help}</p>
            </div>
          </div>

          <fieldset className="ctm-main ctm2-main ctm3-body" disabled={readOnly}>
            <StepsProvider value={stepsCtx}>
            <Sec id="includes" summary={d.items.length || Number(d.fee) ? `${[...d.items.map((it) => byId.get(it.product_id)?.name ?? "Product"), ...(Number(d.fee) ? ["Fee of its own"] : [])].join(" · ")} — ${money(itemsYear + (Number(d.fee) || 0))} a year` : "Nothing yet — add products or a fee"} icon={BOX} n={1} title="What it includes" sub="Each product at what its calculator gives — its own discounts, term and increments are left out: the contract's apply"
              aside={d.items.length > 0 ? <span className="ctm-sec-fig">{money(itemsYear + (Number(d.fee) || 0))}<em>a year</em></span> : undefined}>
              <div className="ctm-items">
                {d.items.map((it) => {
                  const p = byId.get(it.product_id);
                  const fig = itemFigure(it, p);
                  const vars = p?.calculator?.variables ?? [];
                  return (
                    <div className="ctm-item" key={it.id}>
                      <div className="ctm-item-h">
                        <span className="ctm-item-ini" aria-hidden="true"><PicOr name={p?.name}>{(p?.name ?? "?").trim().slice(0, 1).toUpperCase()}</PicOr></span>
                        <span className="ctm-item-t">
                          <b>{p?.name ?? "Product removed"}</b>
                          {p && <em>{billLabel(p)}{vars.length ? " · priced by its calculator" : ""}</em>}
                        </span>
                        {p && p.tiers.length > 1 && (
                          <span className="ctm-tier"><Select size="sm" value={it.tier_id ?? ""} onChange={(v) => setItem(it.id, { tier_id: v })} options={p.tiers.map((t) => ({ value: t.id!, label: t.name, hint: money(Number(t.price) || 0) }))} aria-label="Tier" /></span>
                        )}
                        <span className="ctm-item-fig"><b>{money(fig.amount)}</b><em>{fig.detail}{fig.perYear && fig.detail !== "a year" ? ` · ${money(fig.perYear)}/yr` : ""}</em></span>
                        <button type="button" className="ctf-x" onClick={() => setD({ items: d.items.filter((x) => x.id !== it.id) })} aria-label="Take it out" title="Take it out">×</button>
                      </div>
                      <div className="ctm-item-b">
                        <div className="ctm-vars">
                          {vars.length > 0 ? vars.map((v) => {
                            const k = v.id ?? String(v.sort);
                            return (
                              <label key={k} className="ctm-var">
                                <span title={v.name}>{v.name || "Input"}</span>
                                <span className="ctf-num"><NumInput inputMode="decimal" value={String(it.values?.[k] ?? v.default_value ?? 0)} onChange={(e) => setItem(it.id, { values: { ...it.values, [k]: num(e.target.value) } })} />{v.unit_label ? <span>{v.unit_label}</span> : null}</span>
                              </label>
                            );
                          }) : (
                            <label className="ctm-var"><span>Quantity</span><span className="ctf-num"><NumInput inputMode="decimal" value={String(it.quantity)} onChange={(e) => setItem(it.id, { quantity: Math.max(0, num(e.target.value)) })} /></span></label>
                          )}
                        </div>
                        {fig.rows.length > 0 && (
                          <div className="ctm-calc">
                            {fig.rows.map((r, i) => (
                              <div key={i} className={`ctm-calc-r ${r.amount < 0 ? "is-off" : ""}`}>
                                <span title={r.label}>{r.label}</span>
                                {r.detail && <em title={r.detail}>{r.detail}</em>}
                                <b>{r.amount < 0 ? `−${money(-r.amount)}` : money(r.amount)}</b>
                              </div>
                            ))}
                            {fig.rows.length > 1 && <div className="ctm-calc-r is-total"><span>Comes to</span><b>{money(fig.amount)}</b></div>}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div className={`ctm-item is-fee ${Number(d.fee) ? "is-on" : ""}`}>
                  <div className="ctm-item-h">
                    <span className="ctm-item-ini is-fee" aria-hidden="true">€</span>
                    <span className="ctm-item-t"><b>Fee of its own</b><em>{d.items.length ? "On top of its products" : "No products: the contract is this fee"}</em></span>
                    <Pct value={d.fee} onChange={(v) => setD({ fee: Math.max(0, v) })} suffix="€ a year" width={160} label="Fee per year" />
                  </div>
                </div>
              </div>
              {!readOnly && allowed.length > 0 && (
                <div className="ctm-addrow">
                  {quick.map((p) => (
                    <button key={p.id} type="button" className="ctm-quick" onClick={() => addItem(p.id!)} title={`Add ${p.name}`}>
                      <span>+</span>{p.name}<em>{billLabel(p)}</em>
                    </button>
                  ))}
                  {allowed.length > quick.length && (
                    <span className="ctm-add"><Select size="sm" value="" onChange={(v) => v && addItem(v)} searchable placeholder="More products…" options={allowed.map((p) => ({ value: p.id!, label: p.name, hint: billLabel(p) }))} aria-label="Add a product" /></span>
                  )}
                </div>
              )}
            </Sec>

            <ContractTermsForm value={d} onChange={(cfg) => setD(cfg)}
              pick={{
                term: d.term, payment: d.payment,
                setTerm: (t) => setD({ term: t }), setPayment: (p) => setD({ payment: p }),
                startSummary: `${d.signed ? `Signed ${pd(dt.signed)}` : "Not signed yet"}${dt.graceDays ? ` · ${graceLabel(dt.graceDays)} grace` : ""} · starts ${pd(dt.start)}`,
                start: (
                  <div className="ctd">
                    <div className="ctd-box">
                      <span className="ctd-k">Signed</span>
                      <DatePicker value={d.signed ?? ""} onChange={(v) => setD({ signed: v || null })} placeholder="Not yet" />
                      <em>{d.signed ? "The day it's signed" : "Not signed yet — counts from today"}</em>
                    </div>
                    <span className="ctd-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6" /></svg></span>
                    <div className={`ctd-box is-grace ${dt.graceDays ? "is-on" : ""}`}>
                      <span className="ctd-k">Grace period</span>
                      {d.start ? (
                        <span className="ctd-fixed">{dt.graceDays ? graceLabel(dt.graceDays) : "None"}<button type="button" onClick={() => setD({ start: null, grace: dt.graceDays ? { value: dt.graceDays, unit: "days" } : null })}>Set it</button></span>
                      ) : (
                        <span className="ctd-grace">
                          <TermInput value={d.grace ?? { value: 0, unit: "months" }} onChange={(t) => setD({ grace: t.value > 0 ? t : null })} />
                        </span>
                      )}
                      <em>{dt.graceDays ? "Signed now, it starts later" : "It starts the day it's signed"}</em>
                    </div>
                    <span className="ctd-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6" /></svg></span>
                    <div className={`ctd-box is-start ${d.start ? "is-set" : ""}`}>
                      <span className="ctd-k">Starts</span>
                      <DatePicker value={dt.start} onChange={(v) => setD({ start: v || null })} placeholder="Start" />
                      <em>{d.start ? <>Set by hand · <button type="button" onClick={() => setD({ start: null })}>use signed + grace</button></> : "Signed + grace period"}</em>
                    </div>
                  </div>
                ),
              }} />
            </StepsProvider>
          </fieldset>

          <footer className="ctm3-nav">
            <button type="button" className="ctm3-back" onClick={() => si > 0 && go(STEPS[si - 1].id)} disabled={si === 0}>
              <Ico d="M19 12H5M11 18l-6-6 6-6" w={2.2} />Back
            </button>
            <span className="ctm3-prog" aria-hidden="true"><i style={{ width: `${((si + 1) / STEPS.length) * 100}%` }} /></span>
            {si < STEPS.length - 1 ? (
              <button type="button" className="ctm3-next" onClick={() => go(STEPS[si + 1].id)}>
                Next: {STEPS[si + 1].label}<span><Ico d="M5 12h14M13 6l6 6-6 6" w={2.4} /></span>
              </button>
            ) : !readOnly ? (
              <button type="button" className="ctm3-next is-save" onClick={save} disabled={busy || (!dirty && !!c.id)}>
                {busy ? "Saving…" : c.id ? "Save contract" : "Add to the deal"}<span><Ico d="M5 12l5 5 9-10" w={2.6} /></span>
              </button>
            ) : <span />}
          </footer>
        </section>

        {/* ============================================ panel 2 · what it comes to, live */}
        <aside className="ctm2-viz">
          <div className="ctm2-viz-head">
            <span className="ctm2-live"><i />Live result</span>
            <span className="ctm2-term">{termLabel(d.term)} · {PAY_LABEL[d.payment]}</span>
          </div>
          <div className="ctm2-hero">
            <span className="ctm2-hero-k">Contract total</span>
            <b className="ctm2-hero-v">{money(f.total)}</b>
            <div className="ctm2-chips">
              <span className="ctm2-chip">Year 1 <b>{money(f.firstYear)}</b></span>
              {f.discount > 0.5 && <span className="ctm2-chip is-save">−{money(f.discount)} · {Math.round((f.discount / Math.max(1, f.list)) * 100)}%</span>}
              <span className="ctm2-chip">{f.invoices.length} invoice{f.invoices.length === 1 ? "" : "s"}</span>
            </div>
          </div>

          <div className="ctm2-viz-scroll">
            {/* the contract in plain words: each line jumps to its step */}
            <div className="ctm2-card ctm3-sum">
              <div className="ctm2-card-h"><b>Summary</b><small>click a line to change it</small></div>
              {STEPS.map((s) => {
                const v = stepValue(s.id), fig = stepFig(s.id);
                return (
                  <button key={s.id} type="button" className={`ctm3-sum-r ${s.id === step ? "is-on" : ""}`} onClick={() => go(s.id)}>
                    <span className="ctm3-sum-i" aria-hidden="true"><Ico d={s.ico} w={2} /></span>
                    <span className="ctm3-sum-k">{s.label}</span>
                    <span className="ctm3-sum-v" title={v}>{v}</span>
                    {fig && <b className={fig.startsWith("−") ? "is-off" : ""}>{fig}</b>}
                  </button>
                );
              })}
              <div className="ctm2-sum">
                {f.breakdown.map((b, i) => (
                  <div key={i} className={`ctm2-sum-r ${b.amount < 0 ? "is-off" : ""}`}><span title={b.label}>{b.label}</span><b>{b.amount < 0 ? `−${money(-b.amount)}` : money(b.amount)}</b></div>
                ))}
                {f.incrementsWaived && <div className="ctm2-sum-r is-info"><span>Yearly increments waived: paid upfront</span><b>—</b></div>}
                <div className="ctm2-sum-r is-total"><span>Total</span><b>{money(f.total)}</b></div>
              </div>
            </div>

            {/* every contract year: list behind, what's paid in front */}
            {f.years.length > 0 && (
              <div className="ctm2-card">
                <div className="ctm2-card-h"><b>Contract years</b><small>{f.discount > 0.5 ? "list → net" : "net"}</small></div>
                <div className="ctm2-years" style={{ ["--n" as any]: f.years.length }}>
                  {f.years.map((y, i) => {
                    const prev = i > 0 ? f.years[i - 1].net : 0;
                    const up = prev > 0 && y.share >= 1 && f.years[i - 1].share >= 1 ? (y.net / prev - 1) * 100 : 0;
                    return (
                      <div key={y.year} className="ctm2-yr" style={{ ["--h" as any]: `${Math.max(8, (y.net / yMax) * 100)}%`, ["--l" as any]: `${Math.max(8, (y.list / yMax) * 100)}%`, ["--i" as any]: i }} title={`List ${money(y.list)} → ${money(y.net)}`}>
                        <span className="ctm2-yr-v">{money(y.net)}</span>
                        <span className="ctm2-yr-col"><s /><i /></span>
                        <span className="ctm2-yr-k">Y{y.year}{y.share < 1 ? <small>{Math.round(y.share * 12)}m</small> : null}{Math.abs(up) > 0.05 && <em>+{up.toFixed(1)}%</em>}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* more detail, folded: the timeline, every option, the payment plan */}
            <details className="ctm2-card ctm3-more is-time">
              <summary><b>Timeline</b><small>{pd(f.start)} → {pd(f.end)}</small><Ico d="m6 9 6 6 6-6" w={2.2} /></summary>
              <ContractMilestones f={f} />
              <ContractTrack f={f} />
              {!d.signed && !d.start && <p className="ctm2-note">Not signed yet — dates count from today until you set the signing day.</p>}
            </details>
            <details className="ctm2-card ctm3-more is-plan">
              <summary><b>Payment plan</b><small>{f.invoices.length} invoice{f.invoices.length === 1 ? "" : "s"}</small><Ico d="m6 9 6 6 6-6" w={2.2} /></summary>
              <PaymentPlan f={f} money={money} />
            </details>
            <details className="ctm2-card ctm3-more is-matrix">
              <summary><b>Compare every option</b><small>length × payment</small><Ico d="m6 9 6 6 6-6" w={2.2} /></summary>
              <PriceMatrix m={m} term={d.term} payment={d.payment} money={money} onPick={readOnly ? undefined : (t, p) => setD({ term: t, payment: p })} />
            </details>
          </div>

          <div className="ctm2-actions">
            {err && <p className="ctm-err">{err}</p>}
            <div className="ctm2-actions-total">
              <span>Contract value · {termLabel(d.term)}</span>
              <b>{money(f.total)}</b>
            </div>
            <div className="ctm2-actions-btns">
              <button type="button" className="ctm2-cancel" onClick={close}>{readOnly ? "Close" : "Cancel"}</button>
              {!readOnly && (
                <button type="button" className="ctm2-save" onClick={save} disabled={busy || (!dirty && !!c.id)}>
                  {busy ? "Saving…" : c.id ? "Save contract" : "Add to the deal"}
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5" /></svg>
                </button>
              )}
            </div>
          </div>
        </aside>
        {ask === "close" && (
          <ContractConfirm title="Save the contract before closing?" body={c.id ? "You changed this contract; the changes aren't saved yet." : "This contract isn't on the deal yet."}
            onCancel={() => setAsk(null)}
            actions={[{ label: "Discard", tone: "danger", onClick: onClose }, { label: busy ? "Saving…" : c.id ? "Save and close" : "Add to the deal", tone: "main", onClick: () => void save(), disabled: busy }]} />
        )}
        {ask === "remove" && (
          <ContractConfirm icon="trash" title={`Remove “${c.name}” from the deal?`} body="Its terms, products and payment plan go with it. The template stays in the catalog."
            onCancel={() => setAsk(null)} actions={[{ label: busy ? "Removing…" : "Remove", tone: "danger", onClick: () => void remove(), disabled: busy }]} />
        )}
      </div>
    </div>,
    document.body,
  );
}
