// =====================================================================
// BASE 2026-12-01 · Billing › Agent — the billing agent's engine (SQL 177).
// Plain rules, no AI: every draft is checked against the company's rules (base_billing_agent.rules), each finding
// gets a code (the app and the e-mail word it in their language), a level (block / warn) and, when the app can make
// the change by itself, a fix descriptor. The agent never changes or sends anything: it stores a report
// (base_billing_agent_runs) and, when asked or on schedule, e-mails it from the company's mailbox.
// Used by index.ts: actions agent_run (the user) and agent_due (pg_cron "base-billing-agent").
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
  | { kind: "describe"; line: number; value: string };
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
export type ALine = { invoice_id: string; description: string; quantity: number; unit: string; unit_price: number };
export type AInv = { id: string; number: string; client_id: string | null; status: string; issue_date: string; due_date: string | null; net: number; amount: number; tax_rate: number; notes: string | null; bill_to: any; entity_id: string | null; created_at: string };
export type AClient = { id: string; name: string; legal_name: string; vat: string; address: string; email: string; payment_days: number; tax_rate: number };
export type AWork = { id: string; client_id: string; date: string; kind: string; hours: number };
export type AFlow = { id: string; name: string; trigger: string; status: string; audience: any; entity_id: string | null; sender_account: string | null };
export type AData = {
  drafts: AInv[]; lines: Map<string, ALine[]>; past: AInv[]; clients: Map<string, AClient>; work: AWork[];
  flows: AFlow[]; entities: any[]; seller: any; agent: { entity_id: string | null; sender_account: string | null }; boxes: Set<string>;
  lang: "es" | "en";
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
        const pct = Math.max(1, Number(rules.deviation.pct) || 25) / 100;
        const dev = inv.amount / med - 1;
        if (Math.abs(dev) > pct) add({ rule: "deviation", code: dev > 0 ? "over_usual" : "under_usual", lv: "warn",
          p: { dev: Math.round(dev * 100), median: med, pct: Math.round(pct * 100) }, fix: { kind: "scale", target: r2(med * (1 + Math.sign(dev) * pct)) } });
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
    duplicate: "Posibles duplicados", unbilled: "Trabajo sin facturar", vat: "IVA distinto al del cliente", vague: "Líneas poco claras", zero: "Líneas a 0", routing: "Sin workflow", iban: "Sin IBAN" },
  en: { data: "Missing data", dates: "Dates", client: "Client data on the invoice", deviation: "Far from the client's usual", max_total: "Large amounts",
    duplicate: "Possible duplicates", unbilled: "Work not invoiced", vat: "VAT unlike the client's", vague: "Unclear lines", zero: "Lines at 0", routing: "No workflow", iban: "No IBAN" },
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
  }
  return f.code;
}

/** The styled report: figures, what needs you (by rule), the drafts with something to look at, a button to the agent. */
export function reportHtml(o: { company: string; lang: "es" | "en"; summary: Summary; items: Item[]; url: string | null; when: string }): string {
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
export function nextRun(s: any, from: Date): string | null {
  const mode = String(s?.mode ?? "manual");
  if (mode === "manual" || !s?.at) return null;
  const at = new Date(String(s.at_utc ?? s.at));
  if (isNaN(+at)) return null;
  if (mode === "once") return at > from ? at.toISOString() : null;
  const t = new Date(at);
  while (t <= from) {
    if (mode === "weekly") t.setUTCDate(t.getUTCDate() + 7);
    else { const d = at.getUTCDate(); t.setUTCDate(1); t.setUTCMonth(t.getUTCMonth() + 1); t.setUTCDate(Math.min(d, new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate())); }
  }
  return t.toISOString();
}
