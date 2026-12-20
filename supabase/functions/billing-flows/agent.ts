// =====================================================================
// BASE 2026-12-01 · Billing › Agent — the billing agent's engine (SQL 177).
// Plain rules, no AI: every draft is checked against the company's rules (base_billing_agent.rules), each finding
// gets a code (the app and the e-mail word it in their language), a level (block / warn) and, when the app can make
// the change by itself, a fix descriptor. The agent never changes or sends anything: it stores a report
// (base_billing_agent_runs) and, when asked or on schedule, e-mails it from the company's mailbox.
// Used by index.ts: actions agent_run (the user) and agent_due (pg_cron "base-billing-agent").
// BASE 2026-12-20: + "contract" (fees against the client's signed recurring products: price, ended, billed twice,
// missing) and "stale" (drafts left too long); "deviation" learns: a client whose deviation was ignored twice gets twice
// the tolerance, and an automatic invoice made from logged work isn't flagged unless it's far off (3× the limit).
// =====================================================================

/* ---------- the rules and their defaults ---------- */
export const RULES = {
  data: { on: true },                                 // number, lines, total, e-mail, client, mailbox, company data
  dates: { on: true, terms: true },                   // future date, due before issue, due ≠ the client's terms
  client: { on: true },                               // the client's tax ID / address on the invoice
  deviation: { on: true, pct: 25, history: 6, min: 3 },// total far from the client's usual (median of the last N)
  max_total: { on: false, amount: 10000 },            // big invoices get a look
  duplicate: { on: true, days: 45 },                  // the same total for the same client lately
  unbilled: { on: true },                             // work / shipments logged by then and not on any invoice
  vat: { on: true },                                  // VAT different from the client's rate
  vague: { on: true, min: 12 },                       // lines that don't say what's charged
  zero: { on: true },                                 // lines at 0
  routing: { on: true },                              // no active workflow covers the client
  iban: { on: true },                                 // the issuing company has no IBAN
  contract: { on: true, tol: 2 },                     // fees vs the client's recurring contracts (price ±tol %, ended, twice, missing)
  stale: { on: true, days: 21 },                      // drafts older than N days
};
export type RuleKey = keyof typeof RULES;
export type Rules = { [K in RuleKey]: typeof RULES[K] };
export function rulesOf(raw: any): Rules {
  const out: any = {};
  (Object.keys(RULES) as RuleKey[]).forEach((k) => { out[k] = { ...RULES[k], ...(raw && typeof raw[k] === "object" ? raw[k] : {}) }; });
  return out as Rules;
}

export type Fix =
  | { kind: "bill_to"; patch: Record<string, string> }
  | { kind: "issue_date"; value: string }
  | { kind: "due_days"; days: number }
  | { kind: "vat"; rate: number }
  | { kind: "scale"; target: number }
  | { kind: "add_work"; entry_ids: string[] }
  | { kind: "describe"; line: number; value: string }
  | { kind: "line_price"; line: number; value: number };
export type Finding = { rule: RuleKey; code: string; lv: "block" | "warn"; p?: Record<string, unknown>; fix?: Fix };
export type Item = {
  id: string; number: string; client: string; client_id: string | null; issue_date: string; due_date: string | null;
  net: number; total: number; vat: number; median: number | null; level: "ready" | "check" | "blocked"; findings: Finding[];
  to: string; flow: string | null;
};
export type Summary = {
  drafts: number; ready: number; check: number; blocked: number; total: number; ready_total: number; fixable: number;
  by_rule: Record<string, number>; ignored: number;
};

/* ---------- what the engine reads ---------- */
export type ALine = { invoice_id: string; description: string; quantity: number; unit: string; unit_price: number; product_id?: string | null };
/** A client's signed product (client_products) — what the contract rule compares fees with. */
export type AContract = {
  id: string; client_id: string; product_id: string | null; recurring: boolean; status: string | null; period: string | null; billing_cycle: string | null;
  start_date: string | null; signing_date: string | null; term_years: number | null; auto_renew: boolean | null; renew_years: number | null; ends_on: string | null;
  price: number | null; quantity: number | null; discount_mode: string | null; discount_value: number | null; annual_increase_pct: number | null;
  breakdown: any; schedule: any; source_invoice_id: string | null;
};
/** A line with a product on any invoice of the last ~13 months (drafts too): when each product was billed to whom. */
export type AProdLine = { invoice_id: string; client_id: string | null; product_id: string; issue_date: string; status: string; number: string };
export type AInv = { id: string; number: string; client_id: string | null; status: string; issue_date: string; due_date: string | null; net: number; amount: number; tax_rate: number; notes: string | null; bill_to: any; entity_id: string | null; created_at: string; source?: string | null };
export type AClient = { id: string; name: string; legal_name: string; vat: string; address: string; email: string; payment_days: number; tax_rate: number };
export type AWork = { id: string; client_id: string; date: string; kind: string; hours: number };
export type AFlow = { id: string; name: string; trigger: string; status: string; audience: any; entity_id: string | null; sender_account: string | null };
export type AData = {
  drafts: AInv[]; lines: Map<string, ALine[]>; past: AInv[]; clients: Map<string, AClient>; work: AWork[];
  flows: AFlow[]; entities: any[]; seller: any; agent: { entity_id: string | null; sender_account: string | null }; boxes: Set<string>;
  lang: "es" | "en";
  /** BASE 2026-12-20 (optional: older callers leave them out) */
  contracts?: AContract[]; prodLines?: AProdLine[]; products?: Map<string, string>; billContracts?: boolean;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const okMail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s).trim());
const mails = (s: unknown) => String(s ?? "").split(/[;,\s]+/).filter(Boolean);
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
const lineAmt = (l: ALine) => r2((Number(l.quantity) || 0) * (Number(l.unit_price) || 0));
const VAGUE = /^(servicios?|varios|otros|trabajos?|services?|misc(ellaneous)?|work|consultor[ií]a|consulting|honorarios|fees?|concepto|item|l[ií]nea|-+)$/i;
const MONTH = /(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic|jan|apr|aug|dec)[a-z]*\.?\s|\b20\d\d\b|\d{1,2}\/\d{1,2}|\bq[1-4]\b|trimestre|quarter|semana|week/i;
const MON_LONG = { es: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"], en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] };
/** The month a draft bills: early in the month, the month before; later, the month itself. */
function periodOf(issue: string, lang: "es" | "en") {
  let [y, m, d] = issue.split("-").map(Number);
  if (d <= 10) { m -= 1; if (m < 1) { m = 12; y -= 1; } }
  return `${MON_LONG[lang][m - 1]} ${y}`;
}
/* ---------- contracts (as ClientWorkspace / SQL 221 work them out) ---------- */
const perYearOf = (p: unknown) => { const k = String(p ?? "").toLowerCase(); return /month|mes|mensual/.test(k) ? 12 : /quarter|trim/.test(k) ? 4 : /semi|half|semest/.test(k) ? 2 : /week|seman/.test(k) ? 52 : 1; };
const addMonths = (iso: string, n: number) => { const [y, m, d] = iso.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(d, last)); return t.toISOString().slice(0, 10); };
const anchorOf = (k: AContract) => k.start_date || k.signing_date || null;
function kTotal(k: AContract) {
  const q = Number(k.quantity) || 1, p = Number(k.price) || 0, v = Number(k.discount_value) || 0;
  if (k.discount_mode === "percent") return p * q * (1 - v / 100);
  if (k.discount_mode === "rate") return Math.max(0, p - v) * q;
  if (k.discount_mode === "total" || k.discount_mode === "amount") return Math.max(0, p * q - v);
  return p * q;
}
/** What the client pays a year for a contract on a day (its contract year's price, increases included). */
export function annualAt(k: AContract, on: string): number {
  const a = anchorOf(k); if (!a) return 0;
  const term = Number(k.term_years) || 1;
  const y0 = Number(Array.isArray(k.breakdown?.years) ? k.breakdown.years[0] : NaN);
  const base = Number.isFinite(y0) && y0 > 0 && term >= 1 ? y0 : kTotal(k) * perYearOf(k.period);
  const y = Math.max(0, Math.floor(days(a, on) / 365.25 + 1e-9));
  const cnt = Math.round(Number(k.schedule?.count) || 0);
  let m = 1;
  if (cnt > 1) {
    const inc: unknown[] = Array.isArray(k.schedule?.increases) ? k.schedule.increases : [];
    const kk = Math.min(cnt - 1, Math.floor(y / (term / cnt) + 1e-9));
    for (let i = 0; i <= kk; i++) m *= 1 + (Number(inc[i]) || 0) / 100;
  } else if (cnt < 1 && Number(k.annual_increase_pct) && term > 1) m = Math.pow(1 + Number(k.annual_increase_pct) / 100, Math.min(y, Math.ceil(term - 1e-9) - 1));
  return base * m;
}
/** The day a contract stops (null: it runs on). */
function endOf(k: AContract): string | null {
  const a = anchorOf(k);
  const term = a && Number(k.term_years) > 0 && !k.auto_renew ? addMonths(a, Math.round(Number(k.term_years) * 12)) : null;
  return [k.ends_on, term].filter(Boolean).sort()[0] ?? null;
}
const runsOn = (k: AContract, on: string) => {
  const a = anchorOf(k); const e = endOf(k);
  return !!a && a <= on && (!k.status || /active|signed|live/i.test(k.status)) && !(e && e <= on);
};
/** How many days a contract's billing period lasts. */
const periodDays = (k: AContract) => Math.round(365 / perYearOf(k.billing_cycle || k.period));

const fits = (f: AFlow, cid: string | null) => {
  const a = f.audience ?? {}; const ids: string[] = a.client_ids ?? [];
  if (a.mode === "only") return !!cid && ids.includes(cid);
  if (a.mode === "except") return !cid || !ids.includes(cid);
  return true;
};

/** The report: one item per draft, what the rules found, and the totals. `ignored` = [{invoice_id, rule}] left alone. */
export function checkAll(d: AData, rules: Rules, ignored: { invoice_id: string; rule: string }[], today: string): { items: Item[]; summary: Summary } {
  const numbers = new Map<string, number>();
  [...d.drafts, ...d.past].forEach((i) => { if (i.number) numbers.set(i.number, (numbers.get(i.number) ?? 0) + 1); });
  const live = d.flows.filter((f) => f.status === "active" && (f.trigger === "billing_day" || f.trigger === "issued"));
  const defEnt = (d.agent.entity_id && d.entities.find((e) => e.id === d.agent.entity_id)) || d.entities.find((e) => e.is_default) || d.entities[0] || d.seller;
  const skip = new Set(ignored.map((x) => `${x.invoice_id}|${x.rule}`));
  let nIgnored = 0;
  // deviation learns: how often the user ignored it for each client
  const clientOf = new Map([...d.drafts, ...d.past].map((i) => [i.id, i.client_id]));
  const devIgnored = new Map<string, number>();
  ignored.filter((x) => x.rule === "deviation").forEach((x) => { const c = clientOf.get(x.invoice_id); if (c) devIgnored.set(c, (devIgnored.get(c) ?? 0) + 1); });
  const contracts = d.contracts ?? [], prodLines = d.prodLines ?? [], products = d.products ?? new Map<string, string>();

  const items: Item[] = d.drafts.map((inv) => {
    const out: Finding[] = [];
    const add = (f: Finding) => { if (!rules[f.rule]?.on) return; if (skip.has(`${inv.id}|${f.rule}`)) { nIgnored++; return; } out.push(f); };
    const ls = d.lines.get(inv.id) ?? [];
    const c = inv.client_id ? d.clients.get(inv.client_id) : undefined;
    const bt = inv.bill_to ?? {};
    const net = r2(ls.reduce((a, l) => a + lineAmt(l), 0));

    // the invoice itself
    if (!String(inv.number ?? "").trim()) add({ rule: "data", code: "no_number", lv: "block" });
    else if ((numbers.get(inv.number) ?? 0) > 1) add({ rule: "data", code: "dup_number", lv: "block", p: { number: inv.number } });
    if (!ls.length) add({ rule: "data", code: "no_lines", lv: "block" });
    else if (net <= 0) add({ rule: "data", code: "zero_total", lv: "block" });
    const zero = ls.filter((l) => !(Number(l.quantity) > 0) || !(Number(l.unit_price) > 0)).length;
    if (zero && net > 0) add({ rule: "zero", code: "zero_lines", lv: "warn", p: { n: zero } });

    // dates
    const terms = Math.max(0, Number(c?.payment_days) || 30);
    if (inv.issue_date > today) add({ rule: "dates", code: "future", lv: "warn", p: { date: inv.issue_date }, fix: { kind: "issue_date", value: today } });
    if (inv.due_date && inv.due_date < inv.issue_date) add({ rule: "dates", code: "due_before", lv: "block", p: { days: terms }, fix: { kind: "due_days", days: terms } });
    else if (rules.dates.terms && inv.due_date && c && days(inv.issue_date, inv.due_date) !== terms)
      add({ rule: "dates", code: "due_terms", lv: "warn", p: { days: days(inv.issue_date, inv.due_date), terms }, fix: { kind: "due_days", days: terms } });

    // who it goes to
    const to = mails(bt.email || c?.email);
    const card = mails(c?.email).filter(okMail).join(", ");
    if (!to.length) add({ rule: "data", code: "no_email", lv: "block", p: { card }, fix: card ? { kind: "bill_to", patch: { email: card } } : undefined });
    else if (!to.some(okMail)) add({ rule: "data", code: "bad_email", lv: "block", p: { email: to[0], card }, fix: card && card !== to.join(", ") ? { kind: "bill_to", patch: { email: card } } : undefined });
    if (!(bt.legal_name || bt.name || c?.legal_name || c?.name)) add({ rule: "data", code: "no_client", lv: "block" });
    const cMiss = [!(bt.vat || c?.vat) && "tax", !(bt.address || c?.address) && "address"].filter(Boolean) as string[];
    if (cMiss.length) add({ rule: "client", code: "client_missing", lv: "warn", p: { what: cMiss.length === 2 ? "both" : cMiss[0] } });
    else {
      const patch: Record<string, string> = {};
      if (!bt.vat && c?.vat) patch.vat = c.vat;
      if (!bt.address && c?.address) patch.address = c.address;
      if (Object.keys(patch).length) add({ rule: "client", code: "copy_client", lv: "warn", p: { what: patch.vat && patch.address ? "both" : patch.vat ? "tax" : "address" }, fix: { kind: "bill_to", patch } });
    }

    // how it goes out
    const flow = live.find((f) => fits(f, inv.client_id)) ?? null;
    if (!flow) add({ rule: "routing", code: "no_flow", lv: "warn" });
    const box = flow ? flow.sender_account : d.agent.sender_account;
    if (!box || !d.boxes.has(box)) add({ rule: "data", code: "no_box", lv: "block", p: { flow: flow?.name ?? "" } });
    const e = (inv.entity_id && d.entities.find((x) => x.id === inv.entity_id)) || (flow?.entity_id && d.entities.find((x) => x.id === flow.entity_id)) || defEnt;
    const eMiss = [!e?.tax_id && "tax", !(e?.street && e?.city) && "address"].filter(Boolean) as string[];
    if (eMiss.length) add({ rule: "data", code: "ent_missing", lv: "block", p: { what: eMiss.length === 2 ? "both" : eMiss[0], name: e?.name || e?.legal_name || "" } });
    else if (!e?.iban) add({ rule: "iban", code: "no_iban", lv: "warn", p: { name: e?.name || e?.legal_name || "" } });

    // VAT
    if (c && Number(inv.tax_rate) !== Number(c.tax_rate)) add({ rule: "vat", code: "vat", lv: "warn", p: { rate: Number(inv.tax_rate), client: Number(c.tax_rate) }, fix: { kind: "vat", rate: Number(c.tax_rate) } });

    // lines that don't say what's charged
    ls.forEach((l, i) => {
      const t = String(l.description ?? "").trim();
      if (!t) return;
      if (VAGUE.test(t) || t.length < rules.vague.min) {
        const fix: Fix | undefined = MONTH.test(t) ? undefined : { kind: "describe", line: i, value: `${t} · ${periodOf(inv.issue_date, d.lang)}` };
        add({ rule: "vague", code: "vague", lv: "warn", p: { line: i + 1, text: t }, fix });
      }
    });

    // compared with the client's own history
    let med: number | null = null;
    if (inv.client_id) {
      const past = d.past.filter((x) => x.client_id === inv.client_id && (x.status === "sent" || x.status === "paid"))
        .sort((a, b) => b.issue_date.localeCompare(a.issue_date)).slice(0, Math.max(1, Number(rules.deviation.history) || 6)).map((x) => Number(x.amount)).filter((x) => x > 0);
      if (past.length >= Math.max(1, Number(rules.deviation.min) || 3) && inv.amount > 0) {
        med = r2(median(past));
        const learned = (devIgnored.get(inv.client_id) ?? 0) >= 2;               // ignored twice for this client: twice the room
        const pct = Math.max(1, Number(rules.deviation.pct) || 25) / 100 * (learned ? 2 : 1);
        const dev = inv.amount / med - 1;
        const fromLog = inv.source === "auto";                                       // made from the hours / shipments logged
        if (Math.abs(dev) > pct * (fromLog ? 3 : 1)) add({ rule: "deviation", code: dev > 0 ? "over_usual" : "under_usual", lv: "warn",
          p: { dev: Math.round(dev * 100), median: med, pct: Math.round(pct * 100), learned, logged: fromLog }, fix: { kind: "scale", target: r2(med * (1 + Math.sign(dev) * pct)) } });
      }
      const twin = d.past.concat(d.drafts).find((x) => x.id !== inv.id && x.client_id === inv.client_id && x.status !== "void" && inv.amount > 0
        && Math.abs(Number(x.amount) - Number(inv.amount)) < 0.01 && Math.abs(days(x.issue_date, inv.issue_date)) <= (Number(rules.duplicate.days) || 45));
      if (twin) add({ rule: "duplicate", code: "duplicate", lv: "warn", p: { number: twin.number, date: twin.issue_date } });
      const left = d.work.filter((w) => w.client_id === inv.client_id && w.date <= inv.issue_date);
      const h = r2(left.filter((w) => w.kind === "client_work").reduce((a, w) => a + (Number(w.hours) || 0), 0));
      const sh = left.filter((w) => w.kind === "shipment").length;
      if (h > 0 || sh > 0) add({ rule: "unbilled", code: "unbilled", lv: "warn", p: { h, sh }, fix: { kind: "add_work", entry_ids: left.map((w) => w.id) } });
    }
    if (rules.max_total.on && inv.amount > (Number(rules.max_total.amount) || 0)) add({ rule: "max_total", code: "over_max", lv: "warn", p: { amount: Number(rules.max_total.amount) } });

    // left too long as a draft
    const age = days(inv.issue_date, today);
    if (age > (Number(rules.stale.days) || 21)) add({ rule: "stale", code: "stale", lv: "warn", p: { days: age }, fix: { kind: "issue_date", value: today } });

    // fees against the client's recurring contracts (BASE 2026-12-20)
    if (inv.client_id && contracts.length) {
      const cs = contracts.filter((k) => k.client_id === inv.client_id && k.recurring && k.product_id);
      const tol = Math.max(0, Number(rules.contract.tol) || 0) / 100;
      ls.forEach((l, i) => {
        if (!l.product_id) return;
        const mine = cs.filter((k) => k.product_id === l.product_id);
        if (!mine.length) return;
        const product = products.get(l.product_id) || l.description;
        const live = mine.find((k) => runsOn(k, inv.issue_date));
        if (!live) { add({ rule: "contract", code: "contract_ended", lv: "warn", p: { line: i + 1, product, ended: mine.map(endOf).filter(Boolean).sort().pop() ?? null } }); return; }
        const per = l.unit === "month" ? 12 : l.unit === "year" ? 1 : 0;
        if (per) {
          const exp = r2(annualAt(live, inv.issue_date) / per), got = Number(l.unit_price) || 0;
          if (exp > 0 && Math.abs(got - exp) > Math.max(1, exp * tol))
            add({ rule: "contract", code: "contract_price", lv: "warn", p: { line: i + 1, product, got, exp, unit: l.unit }, fix: { kind: "line_price", line: i, value: exp } });
        }
        const win = periodDays(live) * Math.max(1, l.unit === "month" ? Number(l.quantity) || 1 : 1) * 0.8;
        const twin = prodLines.find((x) => x.invoice_id !== inv.id && x.client_id === inv.client_id && x.product_id === l.product_id && x.status !== "void" && Math.abs(days(x.issue_date, inv.issue_date)) < win);
        if (twin) add({ rule: "contract", code: "contract_twice", lv: "warn", p: { line: i + 1, product, number: twin.number, date: twin.issue_date } });
      });
      // a fee that was billed before and is missing this period (not when Billing bills the contracts by itself)
      if (!d.billContracts) for (const k of cs) {
        if (!runsOn(k, inv.issue_date) || ls.some((l) => l.product_id === k.product_id)) continue;
        const billed = prodLines.filter((x) => x.client_id === inv.client_id && x.product_id === k.product_id && x.status !== "void" && x.invoice_id !== inv.id);
        if (!billed.length && !k.source_invoice_id) continue;                       // never billed here: it's billed elsewhere
        const last = billed.map((x) => x.issue_date).filter((x) => x <= inv.issue_date).sort().pop() ?? null;
        if (last && days(last, inv.issue_date) < periodDays(k) * 0.9) continue;      // this period is billed already
        const n = perYearOf(k.billing_cycle || k.period);
        add({ rule: "contract", code: "contract_missing", lv: "warn", p: { product: products.get(k.product_id!) || "", fee: r2(annualAt(k, inv.issue_date) / n), n, last } });
      }
    }

    const level = out.some((x) => x.lv === "block") ? "blocked" : out.length ? "check" : "ready";
    return {
      id: inv.id, number: inv.number, client: String(bt.legal_name || bt.name || c?.name || "—"), client_id: inv.client_id, issue_date: inv.issue_date, due_date: inv.due_date,
      net: Number(inv.net) || 0, total: Number(inv.amount) || 0, vat: Number(inv.tax_rate) || 0, median: med, level, findings: out, to: to.join(", "), flow: flow?.name ?? null,
    } as Item;
  });

  const by: Record<string, number> = {};
  items.forEach((it) => new Set(it.findings.map((f) => f.rule)).forEach((r) => { by[r] = (by[r] ?? 0) + 1; }));
  const summary: Summary = {
    drafts: items.length, ready: items.filter((i) => i.level === "ready").length, check: items.filter((i) => i.level === "check").length,
    blocked: items.filter((i) => i.level === "blocked").length, total: r2(items.reduce((a, i) => a + i.total, 0)),
    ready_total: r2(items.filter((i) => i.level === "ready").reduce((a, i) => a + i.total, 0)),
    fixable: items.reduce((a, i) => a + i.findings.filter((f) => f.fix).length, 0), by_rule: by, ignored: nIgnored,
  };
  return { items, summary };
}

/* ---------- the report e-mail ---------- */
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
// written 1.234 € (a dot between thousands, four digits too) — the report is for the company itself (BASE 2026-12-01)
const eur = (n: number, _lang: "es" | "en") => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: n >= 1000 ? 0 : 2 }).format(n);
const dmy = (s: string | null, lang: "es" | "en") => {
  if (!s) return "";
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return `${d} ${(lang === "es" ? ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"] : ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"])[m - 1]} ${y}`;
};

export const RULE_NAME: Record<"es" | "en", Record<RuleKey, string>> = {
  es: { data: "Datos que faltan", dates: "Fechas", client: "Datos del cliente en la factura", deviation: "Lejos de lo habitual del cliente", max_total: "Importes grandes",
    duplicate: "Posibles duplicados", unbilled: "Trabajo sin facturar", vat: "IVA distinto al del cliente", vague: "Líneas poco claras", zero: "Líneas a 0", routing: "Sin workflow", iban: "Sin IBAN",
    contract: "Cuotas de contrato", stale: "Borradores olvidados" },
  en: { data: "Missing data", dates: "Dates", client: "Client data on the invoice", deviation: "Far from the client's usual", max_total: "Large amounts",
    duplicate: "Possible duplicates", unbilled: "Work not invoiced", vat: "VAT unlike the client's", vague: "Unclear lines", zero: "Lines at 0", routing: "No workflow", iban: "No IBAN",
    contract: "Contract fees", stale: "Forgotten drafts" },
};

/** One finding in words (the e-mail; the app has its own, in its own language). */
export function findingText(f: Finding, lang: "es" | "en"): string {
  const p: any = f.p ?? {}; const es = lang === "es";
  const what = (w: string) => (es ? (w === "both" ? "NIF ni dirección" : w === "tax" ? "NIF" : "dirección") : (w === "both" ? "tax ID or address" : w === "tax" ? "tax ID" : "address"));
  switch (f.code) {
    case "no_number": return es ? "Sin número de factura" : "No invoice number";
    case "dup_number": return es ? `El número ${p.number} está repetido` : `Number ${p.number} is used twice`;
    case "no_lines": return es ? "Sin líneas" : "No lines";
    case "zero_total": return es ? "El total es 0" : "The total is 0";
    case "zero_lines": return es ? `${p.n} línea(s) a 0` : `${p.n} line(s) at 0`;
    case "future": return es ? `Fechada en el futuro (${dmy(p.date, lang)})` : `Dated in the future (${dmy(p.date, lang)})`;
    case "due_before": return es ? "Vence antes de emitirse" : "Due before it's issued";
    case "due_terms": return es ? `Vence a ${p.days} días; el cliente tiene ${p.terms}` : `Due in ${p.days} days; the client's terms are ${p.terms}`;
    case "no_email": return es ? "Sin e-mail de facturación" : "No billing e-mail";
    case "bad_email": return es ? `E-mail incorrecto (${p.email})` : `Billing e-mail looks wrong (${p.email})`;
    case "no_client": return es ? "Sin nombre de cliente" : "No client name";
    case "client_missing": return es ? `El cliente no tiene ${what(p.what)}` : `The client has no ${what(p.what)}`;
    case "copy_client": return es ? (p.what === "both" ? "Faltan el NIF y la dirección del cliente en la factura" : `Falta ${p.what === "tax" ? "el NIF" : "la dirección"} del cliente en la factura`)
      : `The client's ${p.what === "both" ? "tax ID and address aren't" : p.what === "tax" ? "tax ID isn't" : "address isn't"} on the invoice`;
    case "no_flow": return es ? "Ningún workflow activo cubre a este cliente" : "No active workflow covers this client";
    case "no_box": return es ? "No hay buzón desde el que enviarla" : "No mailbox to send it from";
    case "ent_missing": return es ? `${p.name || "Tu empresa"} no tiene ${what(p.what)}` : `${p.name || "Your company"} has no ${what(p.what)}`;
    case "no_iban": return es ? `${p.name || "Tu empresa"} no tiene IBAN` : `${p.name || "Your company"} has no IBAN`;
    case "vat": return es ? `IVA al ${p.rate} %; el del cliente es ${p.client} %` : `VAT at ${p.rate}%; the client's is ${p.client}%`;
    case "vague": return es ? `La línea ${p.line} («${p.text}») no dice qué se cobra` : `Line ${p.line} (“${p.text}”) doesn't say what's charged`;
    case "over_usual": return es ? `${p.dev} % por encima de lo habitual (${eur(p.median, lang)})` : `${p.dev}% above the client's usual (${eur(p.median, lang)})`;
    case "under_usual": return es ? `${Math.abs(p.dev)} % por debajo de lo habitual (${eur(p.median, lang)})` : `${Math.abs(p.dev)}% below the client's usual (${eur(p.median, lang)})`;
    case "duplicate": return es ? `Mismo total que ${p.number ? `la ${p.number}` : "otro borrador"} (${dmy(p.date, lang)})` : `Same total as ${p.number || "another draft"} (${dmy(p.date, lang)})`;
    case "unbilled": return es ? `${p.h ? `${p.h} h` : ""}${p.h && p.sh ? " y " : ""}${p.sh ? `${p.sh} envío(s)` : ""} sin facturar hasta esa fecha` : `${p.h ? `${p.h} h` : ""}${p.h && p.sh ? " and " : ""}${p.sh ? `${p.sh} shipment(s)` : ""} logged by then and not invoiced`;
    case "over_max": return es ? `Supera ${eur(p.amount, lang)}` : `Over ${eur(p.amount, lang)}`;
    case "stale": return es ? `Borrador desde hace ${p.days} días` : `A draft for ${p.days} days`;
    case "contract_ended": return es ? `Línea ${p.line}: el contrato de ${p.product} terminó${p.ended ? ` el ${dmy(p.ended, lang)}` : ""}` : `Line ${p.line}: the ${p.product} contract ended${p.ended ? ` on ${dmy(p.ended, lang)}` : ""}`;
    case "contract_price": return es ? `Línea ${p.line}: ${p.product} a ${eur(p.got, lang)}; el contrato dice ${eur(p.exp, lang)} al ${p.unit === "month" ? "mes" : "año"}` : `Line ${p.line}: ${p.product} at ${eur(p.got, lang)}; the contract says ${eur(p.exp, lang)} a ${p.unit}`;
    case "contract_twice": return es ? `Línea ${p.line}: ${p.product} ya va en la ${p.number} (${dmy(p.date, lang)})` : `Line ${p.line}: ${p.product} is on ${p.number} already (${dmy(p.date, lang)})`;
    case "contract_missing": return es ? `Falta la cuota de ${p.product} (${eur(p.fee, lang)})` : `The ${p.product} fee (${eur(p.fee, lang)}) is missing`;
  }
  return f.code;
}

/** The styled report: figures, what needs you (by rule), the drafts with something to look at, a button to the agent. */
/** BASE 2026-12-02 · buttons in the e-mail: each one a signed link to the app (/a/<token>), where one tap confirms it. */
export type Acts = { date?: string | null; now?: boolean; approveReady?: string | null; approveAll?: string | null; sendReady?: string | null; sendAll?: string | null };
function actsRow(lang: "es" | "en", s: Summary, a: Acts | null | undefined): string {
  if (!a || !(a.approveReady || a.sendReady) || !s.drafts) return "";
  const T = (x: string, y: string) => (lang === "es" ? x : y);
  const b1 = (u: string, t: string) => `<a href="${esc(u)}" style="display:inline-block;margin:0 6px 8px 0;background:#0f1714;color:#fff;text-decoration:none;font-weight:700;font-size:13px;padding:11px 16px;border-radius:999px">${t}</a>`;
  const b2 = (u: string, t: string) => `<a href="${esc(u)}" style="display:inline-block;margin:0 6px 8px 0;background:#fff;color:#0f1714;text-decoration:none;font-weight:700;font-size:13px;padding:10px 15px;border-radius:999px;border:1px solid #cfd8d3">${t}</a>`;
  const other = s.drafts - s.ready;
  // with nothing ready, only "all" makes sense; with everything ready, only "the ready ones"
  const b1r = (u: string, t: string) => (s.ready ? b1(u, t) : ""), b2r = (u: string, t: string) => (s.ready ? b2(u, t) : "");
  const bAll = (u: string, t: string) => (s.ready ? b2(u, t) : b1(u, t));
  const lbl = (t: string) => `<div style="font-size:12px;letter-spacing:.07em;text-transform:uppercase;color:#6f7a75;font-weight:700;margin:0 0 8px">${t}</div>`;
  const appr = a.approveReady && a.date ? `${lbl(a.now ? T(`Día de facturación ${dmy(a.date, lang)} · aprobar y enviar ya`, `Billing day ${dmy(a.date, lang)} · approve and send now`) : T(`Aprobar para el día de facturación · ${dmy(a.date, lang)}`, `Approve for billing day · ${dmy(a.date, lang)}`))}
    ${b1r(a.approveReady, T(`Aprobar las ${s.ready} listas`, `Approve the ${s.ready} ready`))}${other > 0 && a.approveAll ? bAll(a.approveAll, T(`Aprobar todas (${s.drafts}), también las por revisar`, `Approve all ${s.drafts}, the ones to review too`)) : ""}` : "";
  const send = a.sendReady ? `<div style="margin-top:${appr ? 10 : 0}px">${lbl(T("O enviar ya", "Or send now"))}
    ${(appr ? b2r : b1r)(a.sendReady, T(`Enviar ya las ${s.ready} listas`, `Send the ${s.ready} ready now`))}${other > 0 && a.sendAll ? (appr ? b2 : bAll)(a.sendAll, T(`Enviar ya todas (${s.drafts})`, `Send all ${s.drafts} now`)) : ""}</div>` : "";
  return `<tr><td style="background:#fff;padding:18px 28px 12px;border-left:1px solid #e6ebe8;border-right:1px solid #e6ebe8;border-bottom:1px solid #eef1ef">
  ${appr}${send}
  <div style="font-size:11.5px;color:#8b9590;margin:4px 0 6px">${T("Cada botón abre la app y lo confirmas con un toque; no hace falta iniciar sesión. Las de «por revisar» salen tal cual están.", "Each button opens the app and you confirm with one tap; no sign-in needed. The ones \"to review\" go out as they are.")}</div>
</td></tr>`;
}

export function reportHtml(o: { company: string; lang: "es" | "en"; summary: Summary; items: Item[]; url: string | null; when: string; billing?: { date: string; send: string; approved: boolean } | null; acts?: Acts | null }): string {
  const { lang, summary: s } = o; const es = lang === "es";
  const T = (a: string, b: string) => (es ? a : b);
  const kpi = (label: string, v: string, tone: string) => `<td style="padding:0 5px"><div style="background:#fff;border:1px solid #e6ebe8;border-radius:14px;padding:14px 16px"><div style="font-size:11px;color:#6f7a75;text-transform:uppercase;letter-spacing:.06em">${label}</div><div style="font-size:22px;font-weight:700;color:${tone};margin-top:4px">${v}</div></div></td>`;
  const rules = Object.entries(s.by_rule).sort((a, b) => b[1] - a[1]);
  const fixN = (r: string) => o.items.filter((i) => i.findings.some((f) => f.rule === r && f.fix)).length;
  const ruleRows = rules.map(([r, n]) => `<tr><td style="padding:10px 0;border-top:1px solid #eef1ef;font-size:14px;color:#0f1714">${esc(RULE_NAME[lang][r as RuleKey] ?? r)}</td>
    <td style="padding:10px 0;border-top:1px solid #eef1ef;font-size:14px;font-weight:700;text-align:right;color:#0f1714">${n}</td>
    <td style="padding:10px 0 10px 14px;border-top:1px solid #eef1ef;font-size:12px;text-align:right;color:${fixN(r) ? "#3d5a0a" : "#9aa39f"}">${fixN(r) ? T(`el agente arregla ${fixN(r)}`, `the agent can fix ${fixN(r)}`) : T("decides tú", "your call")}</td></tr>`).join("");
  const look = o.items.filter((i) => i.level !== "ready").sort((a, b) => (a.level === "blocked" ? 0 : 1) - (b.level === "blocked" ? 0 : 1) || b.total - a.total).slice(0, 15);
  const invRows = look.map((i) => `<tr>
    <td style="padding:10px 0;border-top:1px solid #eef1ef;vertical-align:top"><div style="font-size:14px;font-weight:600;color:#0f1714">${esc(i.client)}</div><div style="font-size:12px;color:#6f7a75">${esc(i.number)} · ${dmy(i.issue_date, lang)}</div></td>
    <td style="padding:10px 12px;border-top:1px solid #eef1ef;vertical-align:top;font-size:13px;color:#3c4742">${i.findings.slice(0, 2).map((f) => `<div><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${f.lv === "block" ? "#cf4a2e" : "#e8b23a"};margin-right:6px"></span>${esc(findingText(f, lang))}</div>`).join("")}${i.findings.length > 2 ? `<div style="color:#9aa39f;font-size:12px">+${i.findings.length - 2}</div>` : ""}</td>
    <td style="padding:10px 0;border-top:1px solid #eef1ef;vertical-align:top;text-align:right;font-size:14px;font-weight:700;color:#0f1714;white-space:nowrap">${eur(i.total, lang)}</td></tr>`).join("");
  const more = o.items.filter((i) => i.level !== "ready").length - look.length;
  return `<!doctype html><html><body style="margin:0;background:#f3f5f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f4;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%">
<tr><td style="background:#0f1714;border-radius:20px 20px 0 0;padding:26px 28px">
  <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#d6f46c;font-weight:700">${T("Agente de facturación", "Billing agent")}</div>
  <div style="font-size:24px;font-weight:700;color:#fff;margin-top:6px">${T("Informe de borradores", "Drafts report")} · ${esc(o.company)}</div>
  <div style="font-size:13px;color:#a9b5af;margin-top:4px">${esc(o.when)} · ${T(`${s.drafts} borradores, ${eur(s.total, lang)} con IVA`, `${s.drafts} drafts, ${eur(s.total, lang)} with VAT`)}</div>
</td></tr>
<tr><td style="background:#f7f8f7;padding:18px 23px;border-left:1px solid #e6ebe8;border-right:1px solid #e6ebe8">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    ${kpi(T("Listas", "Ready"), String(s.ready), "#0b7a52")}${kpi(T("Por revisar", "To review"), String(s.check), "#a66d00")}${kpi(T("Bloqueadas", "Blocked"), String(s.blocked), "#b23a20")}${kpi(T("Listas para enviar", "Ready to send"), eur(s.ready_total, lang), "#0f1714")}
  </tr></table>
</td></tr>
${o.billing && o.billing.send !== "off" ? `<tr><td style="background:${o.billing.send === "approve" && !o.billing.approved ? "#fdf3dc" : "#eef8d2"};padding:13px 28px;border-left:1px solid #e6ebe8;border-right:1px solid #e6ebe8;font-size:14px;color:${o.billing.send === "approve" && !o.billing.approved ? "#6b4a05" : "#2e450a"}">
  <b>${T("Día de facturación", "Billing day")}: ${dmy(o.billing.date, lang)}.</b> ${o.billing.send === "auto" ? T(`Las ${s.ready} listas salen solas ese día; el resto se queda en borrador.`, `The ${s.ready} ready ones go out by themselves that day; the rest stay as drafts.`)
    : o.billing.approved ? T(`Aprobado: las listas salen ese día.`, `Approved: the ready ones go out that day.`) : T(`Las ${s.ready} listas salen ese día cuando las apruebes en el agente.`, `The ${s.ready} ready ones go out that day once you approve them in the agent.`)}
</td></tr>` : ""}
${actsRow(lang, s, o.acts)}
<tr><td style="background:#fff;padding:22px 28px;border:1px solid #e6ebe8;border-top:0">
  ${rules.length ? `<div style="font-size:12px;letter-spacing:.07em;text-transform:uppercase;color:#8b9590;font-weight:700;margin-bottom:6px">${T("Lo que necesita tu mirada", "What needs you")}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${ruleRows}</table>` : `<div style="font-size:15px;color:#0b7a52;font-weight:600">${T("Todo en orden: ningún borrador tiene nada que revisar.", "All clear: no draft has anything to review.")}</div>`}
  ${look.length ? `<div style="font-size:12px;letter-spacing:.07em;text-transform:uppercase;color:#8b9590;font-weight:700;margin:24px 0 6px">${T("Borradores por revisar", "Drafts to review")}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${invRows}</table>${more > 0 ? `<div style="font-size:12px;color:#8b9590;margin-top:8px">${T(`y ${more} más en la app`, `and ${more} more in the app`)}</div>` : ""}` : ""}
  ${o.url ? `<div style="margin-top:26px"><a href="${esc(o.url)}" style="display:inline-block;background:#0f1714;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:13px 22px;border-radius:999px">${T("Abrir el agente", "Open the agent")} &nbsp;→</a>
  <span style="font-size:12px;color:#8b9590;margin-left:10px">${T(`puede arreglar ${s.fixable} cosas por ti`, `it can fix ${s.fixable} things for you`)}</span></div>` : ""}
</td></tr>
<tr><td style="padding:14px 6px;font-size:11px;color:#9aa39f;text-align:center">${T("Nada se ha cambiado ni enviado: el agente solo informa. Tú decides qué arreglar, qué ignorar y qué enviar.", "Nothing was changed or sent: the agent only reports. You decide what to fix, ignore and send.")}</td></tr>
</table></td></tr></table></body></html>`;
}

/** The next time a schedule runs after `from` (null: on request only / a one-off that has passed). Times are local to tz. */
/** The day of month `day` means in a month: 1-28 that day, 0 the last day, -N N days before the last one
 *  (BASE 2026-12-02: "3 days before the month ends" moves with the month's length). */
export function dayIn(y: number, m0: number, day: number): number {
  const last = new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
  return day > 0 ? Math.min(day, last) : Math.max(1, last + day);
}
export function nextRun(s: any, from: Date): string | null {
  const mode = String(s?.mode ?? "manual");
  if (mode === "manual" || !s?.at) return null;
  const at = new Date(String(s.at_utc ?? s.at));
  if (isNaN(+at)) return null;
  if (mode === "once") return at > from ? at.toISOString() : null;
  const t = new Date(at);
  while (t <= from) {
    if (mode === "weekly") t.setUTCDate(t.getUTCDate() + 7);
    else { const d = typeof s.dom === "number" ? s.dom : at.getUTCDate(); t.setUTCDate(1); t.setUTCMonth(t.getUTCMonth() + 1); t.setUTCDate(dayIn(t.getUTCFullYear(), t.getUTCMonth(), d)); }
  }
  return t.toISOString();
}

/* =====================================================================
   BASE 2026-12-02 · billing day and summary reports (SQL 178). Plain figures, no AI.
   ===================================================================== */
export type Every = "daily" | "weekly" | "biweekly" | "monthly";
const isoD = (d: Date) => d.toISOString().slice(0, 10);
const addD = (s: string, n: number) => isoD(new Date(Date.parse(`${s}T12:00:00Z`) + n * 864e5));

/** The next time after `iso` for a report / billing day repeating `every` (monthly: on `day` — see dayIn). */
export function stepNext(iso: string, every: Every, day = 1): string {
  const t = new Date(iso);
  if (every === "daily") t.setUTCDate(t.getUTCDate() + 1);
  else if (every === "weekly") t.setUTCDate(t.getUTCDate() + 7);
  else if (every === "biweekly") t.setUTCDate(t.getUTCDate() + 14);
  else {
    const y = t.getUTCFullYear(), m = t.getUTCMonth() + 1;
    t.setUTCFullYear(y, m, 1);
    t.setUTCDate(dayIn(t.getUTCFullYear(), t.getUTCMonth(), day));
  }
  return t.toISOString();
}
/** `iso`, moved on until it's after `now`. */
export function advance(iso: string, every: Every, day: number, now: Date): string {
  let t = iso; let n = 0;
  while (Date.parse(t) <= +now && n++ < 500) t = stepNext(t, every, day);
  return t;
}
/** The days a summary covers, up to yesterday: one day, 7, 14 or 30. */
export function windowOf(every: Every, today: string): { from: string; to: string } {
  const n = every === "daily" ? 1 : every === "weekly" ? 7 : every === "biweekly" ? 14 : 30;
  return { from: addD(today, -n), to: addD(today, -1) };
}

export type DigestData = {
  every: Every; from: string; to: string;
  sent: { number: string; client: string; amount: number; date: string }[];
  month: { count: number; total: number };
  drafts: Summary; items: Item[];
  billing: { date: string | null; days: number | null; send: string };
  overdue: { count: number; total: number; top: { number: string; client: string; amount: number; days: number; paid?: string | null }[] };
};

const shell = (o: { eyebrow: string; title: string; sub: string; body: string; foot: string }) => `<!doctype html><html><body style="margin:0;background:#f3f5f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f4;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%">
<tr><td style="background:#0f1714;border-radius:20px 20px 0 0;padding:26px 28px">
  <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#d6f46c;font-weight:700">${o.eyebrow}</div>
  <div style="font-size:24px;font-weight:700;color:#fff;margin-top:6px">${o.title}</div>
  <div style="font-size:13px;color:#a9b5af;margin-top:4px">${o.sub}</div>
</td></tr>
${o.body}
<tr><td style="padding:14px 6px;font-size:11px;color:#9aa39f;text-align:center">${o.foot}</td></tr>
</table></td></tr></table></body></html>`;
const kpiCell = (label: string, v: string, sub: string, tone: string) => `<td style="padding:0 5px;width:25%;vertical-align:top"><div style="background:#fff;border:1px solid #e6ebe8;border-radius:14px;padding:14px 14px">
  <div style="font-size:11px;color:#6f7a75;text-transform:uppercase;letter-spacing:.06em">${label}</div>
  <div style="font-size:21px;font-weight:700;color:${tone};margin-top:4px;white-space:nowrap">${v}</div>${sub ? `<div style="font-size:12px;color:#8b9590;margin-top:2px">${sub}</div>` : ""}</div></td>`;
const secT = (t: string, first = false) => `<div style="font-size:12px;letter-spacing:.07em;text-transform:uppercase;color:#8b9590;font-weight:700;margin:${first ? 0 : 24}px 0 6px">${t}</div>`;
const rowTd = "padding:10px 0;border-top:1px solid #eef1ef;";
const btn = (url: string, t: string) => `<a href="${esc(url)}" style="display:inline-block;background:#0f1714;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:13px 22px;border-radius:999px">${t} &nbsp;→</a>`;

/** A summary e-mail: what was invoiced in the period, the month so far, the drafts and what already breaks a rule,
 *  billing day, what's overdue. */
export function digestHtml(o: { company: string; lang: "es" | "en"; url: string | null; d: DigestData }): { subject: string; html: string } {
  const { lang, d } = o; const es = lang === "es";
  const T = (a: string, b: string) => (es ? a : b);
  const name = { daily: T("Resumen diario", "Daily summary"), weekly: T("Resumen semanal", "Weekly summary"), biweekly: T("Resumen quincenal", "Fortnightly summary"), monthly: T("Resumen mensual", "Monthly summary") }[d.every];
  const period = d.from === d.to ? dmy(d.from, lang) : `${dmy(d.from, lang)} – ${dmy(d.to, lang)}`;
  const sentTot = r2(d.sent.reduce((a, s) => a + s.amount, 0));
  const s = d.drafts;
  const bill = d.billing.date
    ? kpiCell(T("Día de facturación", "Billing day"), d.billing.days === 0 ? T("Hoy", "Today") : d.billing.days === 1 ? T("Mañana", "Tomorrow") : T(`En ${d.billing.days} días`, `In ${d.billing.days} days`), dmy(d.billing.date, lang), "#0f1714")
    : kpiCell(T("Día de facturación", "Billing day"), "—", T("Sin fijar", "Not set"), "#9aa39f");
  const kpis = `<tr><td style="background:#f7f8f7;padding:18px 23px;border-left:1px solid #e6ebe8;border-right:1px solid #e6ebe8">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    ${kpiCell(d.every === "daily" ? T("Facturado ayer", "Invoiced yesterday") : T("Facturado", "Invoiced"), eur(sentTot, lang), T(`${d.sent.length} facturas`, `${d.sent.length} invoices`), "#0b7a52")}
    ${kpiCell(T("Este mes", "This month"), eur(d.month.total, lang), T(`${d.month.count} facturas`, `${d.month.count} invoices`), "#0f1714")}
    ${kpiCell(T("Borradores", "Drafts"), eur(s.total, lang), T(`${s.drafts} · ${s.ready} listos`, `${s.drafts} · ${s.ready} ready`), "#0f1714")}
    ${bill}
  </tr></table></td></tr>`;
  const sentRows = d.sent.slice(0, 8).map((x) => `<tr><td style="${rowTd}"><div style="font-size:14px;font-weight:600;color:#0f1714">${esc(x.client)}</div><div style="font-size:12px;color:#6f7a75">${esc(x.number)} · ${dmy(x.date, lang)}</div></td>
    <td style="${rowTd}text-align:right;font-size:14px;font-weight:700;color:#0f1714;white-space:nowrap">${eur(x.amount, lang)}</td></tr>`).join("");
  const rules = Object.entries(s.by_rule).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const ruleRows = rules.map(([r, n]) => `<tr><td style="${rowTd}font-size:14px;color:#0f1714">${esc(RULE_NAME[lang][r as RuleKey] ?? r)}</td>
    <td style="${rowTd}font-size:14px;font-weight:700;text-align:right;color:#0f1714">${T(`${n} borrador${n === 1 ? "" : "es"}`, `${n} draft${n === 1 ? "" : "s"}`)}</td></tr>`).join("");
  const odRows = d.overdue.top.slice(0, 5).map((x) => `<tr><td style="${rowTd}"><div style="font-size:14px;font-weight:600;color:#0f1714">${esc(x.client)}</div><div style="font-size:12px;color:#b23a20">${esc(x.number)} · ${T(`vencida hace ${x.days} días`, `${x.days} days overdue`)}</div></td>
    <td style="${rowTd}text-align:right;font-size:14px;font-weight:700;color:#0f1714;white-space:nowrap">${eur(x.amount, lang)}${x.paid ? `<div style="margin-top:6px"><a href="${esc(x.paid)}" style="display:inline-block;background:#eaf6ef;color:#0b7a52;text-decoration:none;font-weight:700;font-size:12px;padding:6px 11px;border-radius:999px;border:1px solid #cfe7d9">${T("✓ Marcar pagada", "✓ Mark paid")}</a></div>` : ""}</td></tr>`).join("");
  const body = `${kpis}
<tr><td style="background:#fff;padding:22px 28px;border:1px solid #e6ebe8;border-top:0;border-radius:0 0 20px 20px">
  ${secT(d.every === "daily" ? T("Facturas enviadas ayer", "Invoices sent yesterday") : T("Facturas enviadas", "Invoices sent"), true)}
  ${d.sent.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${sentRows}</table>${d.sent.length > 8 ? `<div style="font-size:12px;color:#8b9590;margin-top:8px">${T(`y ${d.sent.length - 8} más`, `and ${d.sent.length - 8} more`)}</div>` : ""}`
    : `<div style="font-size:14px;color:#6f7a75">${T("Ninguna en este periodo.", "None in this period.")}</div>`}
  ${secT(T("Lo que ya chirría en los borradores", "What already looks off in the drafts"))}
  ${rules.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${ruleRows}</table>
  <div style="font-size:12px;color:#8b9590;margin-top:8px">${T(`Con tus reglas, sin IA. ${s.fixable ? `El agente puede arreglar ${s.fixable} cosas.` : ""}`, `With your rules, no AI. ${s.fixable ? `The agent can fix ${s.fixable} things.` : ""}`)}</div>`
    : `<div style="font-size:14px;color:#0b7a52;font-weight:600">${s.drafts ? T("Todo en orden: ningún borrador rompe tus reglas.", "All clear: no draft breaks your rules.") : T("No hay borradores todavía.", "No drafts yet.")}</div>`}
  ${d.overdue.count ? `${secT(T(`Pendiente de cobro · ${d.overdue.count} vencidas · ${eur(d.overdue.total, lang)}`, `Waiting to be paid · ${d.overdue.count} overdue · ${eur(d.overdue.total, lang)}`))}<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${odRows}</table>` : ""}
  ${o.url ? `<div style="margin-top:26px">${btn(o.url, T("Abrir el agente", "Open the agent"))}</div>` : ""}
</td></tr>`;
  const html = shell({ eyebrow: `${T("Agente de facturación", "Billing agent")} · ${name}`, title: esc(o.company) || name, sub: `${period} · ${T(`${eur(sentTot, lang)} facturados`, `${eur(sentTot, lang)} invoiced`)}`, body,
    foot: T("Informe automático con cifras de la app y tus reglas — sin IA. Nada se ha cambiado ni enviado.", "An automatic report with the app's figures and your rules — no AI. Nothing was changed or sent.") });
  const subject = T(`${name} · ${eur(sentTot, lang)} facturados · ${s.drafts} borradores${rules.length ? ` · ${s.check + s.blocked} por revisar` : ""}`,
    `${name} · ${eur(sentTot, lang)} invoiced · ${s.drafts} drafts${rules.length ? ` · ${s.check + s.blocked} to review` : ""}`);
  return { subject, html };
}

export type BillingOut = { number: string; client: string; amount: number; ok: boolean; error: string | null };
/** Billing day: what went out (by itself / approved), or that it's waiting for the approval; what stays to review. */
export function billingHtml(o: { company: string; lang: "es" | "en"; url: string | null; date: string; send: "auto" | "approve" | "off"; approved: boolean; out: BillingOut[]; left: Summary; acts?: Acts | null }): { subject: string; html: string } {
  const { lang } = o; const es = lang === "es";
  const T = (a: string, b: string) => (es ? a : b);
  const ok = o.out.filter((x) => x.ok), bad = o.out.filter((x) => !x.ok);
  const tot = r2(ok.reduce((a, x) => a + x.amount, 0));
  const waiting = o.send === "approve" && !o.approved;
  const head = waiting
    ? `<div style="background:#fdf3dc;border:1px solid #f1dfb0;border-radius:14px;padding:14px 16px;font-size:14px;color:#6b4a05"><b>${T("No se ha enviado nada.", "Nothing was sent.")}</b> ${T(`Hay ${o.left.ready} listas (${eur(o.left.ready_total, lang)}) esperando tu aprobación: apruébalas en el agente y salen en la próxima pasada.`, `${o.left.ready} are ready (${eur(o.left.ready_total, lang)}) and wait for your approval: approve them in the agent and they go out on the next pass.`)}</div>`
    : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${kpiCell(T("Enviadas", "Sent"), String(ok.length), eur(tot, lang), "#0b7a52")}${kpiCell(T("Fallaron", "Failed"), String(bad.length), bad.length ? T("se reintentan", "tried again") : "", bad.length ? "#b23a20" : "#9aa39f")}${kpiCell(T("Por revisar", "To review"), String(o.left.check + o.left.blocked), T("se quedan en borrador", "stay as drafts"), "#a66d00")}</tr></table>`;
  const rows = [...bad, ...ok].slice(0, 20).map((x) => `<tr><td style="${rowTd}"><div style="font-size:14px;font-weight:600;color:#0f1714">${esc(x.client)}</div><div style="font-size:12px;color:${x.ok ? "#6f7a75" : "#b23a20"}">${esc(x.number)}${x.ok ? "" : ` · ${esc(x.error ?? "")}`}</div></td>
    <td style="${rowTd}text-align:right;font-size:14px;font-weight:700;color:#0f1714;white-space:nowrap">${eur(x.amount, lang)}</td></tr>`).join("");
  const body = `${waiting ? actsRow(lang, o.left, o.acts) : ""}<tr><td style="background:#fff;padding:22px 28px;border:1px solid #e6ebe8;border-top:0;border-radius:0 0 20px 20px">
  ${head}
  ${o.out.length ? `${secT(T("Lo que ha salido", "What went out"))}<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>` : ""}
  ${o.url ? `<div style="margin-top:26px">${btn(o.url, waiting ? T("Aprobar en el agente", "Approve in the agent") : T("Abrir el agente", "Open the agent"))}</div>` : ""}
</td></tr>`;
  const html = shell({ eyebrow: `${T("Agente de facturación", "Billing agent")} · ${T("Día de facturación", "Billing day")}`, title: esc(o.company) || T("Día de facturación", "Billing day"),
    sub: `${dmy(o.date, lang)} · ${o.send === "auto" ? T("envío automático", "sent by itself") : T("con tu aprobación", "with your approval")}`, body,
    foot: T("Solo salen los borradores sin nada que revisar; el resto se queda para ti.", "Only the drafts with nothing to review go out; the rest stay for you.") });
  const subject = waiting ? T(`Día de facturación · ${o.left.ready} esperan tu aprobación`, `Billing day · ${o.left.ready} wait for your approval`)
    : T(`Día de facturación · ${ok.length} enviadas (${eur(tot, lang)})${bad.length ? ` · ${bad.length} fallaron` : ""}`, `Billing day · ${ok.length} sent (${eur(tot, lang)})${bad.length ? ` · ${bad.length} failed` : ""}`);
  return { subject, html };
}
