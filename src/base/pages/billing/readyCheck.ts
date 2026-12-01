/* =====================================================================
   BASE · Billing › To invoice — which drafts are ready to go out.
   No AI: plain rules, the same every time. Each draft gets a level:
     ready    nothing to look at — ticked in the "Send invoices" panel
     check    something unusual (a warning) — shown unticked, with why
     blocked  it can't go out as it is (an error) — can't be ticked
   The panel then e-mails the ticked ones in one go (billing-flows "send").
   ===================================================================== */
import { daysBetween, fmtShort, hrs, lineAmount, money0, round2, todayIso, type BClient, type InvLine, type Invoice, type WorkEntry } from "./billingApi";
import type { BillFlow, Entity } from "./flows/flowsApi";
import type { MailAcct } from "../../../components/api/marketingHub";

export type ReadyLevel = "ready" | "check" | "blocked";
export interface ReadyIssue { lv: "block" | "warn"; t: string }
/** How the invoice would go out: the first active workflow for the invoice that covers the client, else the panel's mailbox. */
export interface ReadyRoute { flow: BillFlow | null; box: MailAcct | null; ent: Partial<Entity> | null; fallback: boolean }
export interface ReadyCheck { inv: Invoice; level: ReadyLevel; issues: ReadyIssue[]; route: ReadyRoute; lines: number }

const okMail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim());
export const mailsOf = (s: string | undefined | null) => String(s ?? "").split(/[;,\s]+/).filter(Boolean);
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

const fits = (f: BillFlow, cid: string | null) => {
  const a = f.audience ?? { mode: "all", client_ids: [] };
  if (a.mode === "only") return !!cid && a.client_ids.includes(cid);
  if (a.mode === "except") return !cid || !a.client_ids.includes(cid);
  return true;
};

export function routeOf(inv: Invoice, flows: BillFlow[], ents: Entity[], boxes: MailAcct[], fallbackBox: string | null, seller: Partial<Entity> | null): ReadyRoute {
  const live = flows.filter((f) => f.status === "active" && (f.trigger === "billing_day" || f.trigger === "issued"));
  const flow = live.find((f) => fits(f, inv.client_id)) ?? null;
  const defEnt = ents.find((e) => e.is_default) ?? ents[0] ?? null;
  const ent = (flow?.entity_id && ents.find((e) => e.id === flow.entity_id)) || defEnt || seller;
  const boxId = flow ? flow.sender_account : fallbackBox;
  return { flow, box: boxes.find((b) => b.id === boxId) ?? null, ent, fallback: !flow };
}

export function checkDrafts(o: {
  drafts: Invoice[]; all: Invoice[]; lines: Map<string, InvLine[]>; clientOf: Map<string, BClient>; unbilled: WorkEntry[];
  flows: BillFlow[]; ents: Entity[]; boxes: MailAcct[]; fallbackBox: string | null; seller: Partial<Entity> | null; today?: string;
}): ReadyCheck[] {
  const t = o.today ?? todayIso();
  const numbers = new Map<string, number>();
  o.all.forEach((i) => { if (i.number) numbers.set(i.number, (numbers.get(i.number) ?? 0) + 1); });
  return o.drafts.map((inv) => {
    const issues: ReadyIssue[] = [];
    const block = (s: string) => issues.push({ lv: "block", t: s });
    const warn = (s: string) => issues.push({ lv: "warn", t: s });
    const ls = o.lines.get(inv.id) ?? [];
    const c = inv.client_id ? o.clientOf.get(inv.client_id) : undefined;
    const bt = inv.bill_to ?? { name: "" };

    // the invoice itself
    if (!inv.number?.trim()) block("No invoice number");
    else if ((numbers.get(inv.number) ?? 0) > 1) block(`Number ${inv.number} is used twice`);
    if (!ls.length) block("No lines");
    const net = round2(ls.reduce((a, l) => a + lineAmount(l), 0));
    if (ls.length && net <= 0) block("The total is 0");
    const zero = ls.filter((l) => !(Number(l.quantity) > 0) || !(Number(l.unit_price) > 0)).length;
    if (zero && net > 0) warn(`${zero} line${zero === 1 ? "" : "s"} at 0`);
    if (inv.due_date && inv.due_date < inv.issue_date) block("Due before it's issued");
    if (inv.issue_date > t) warn(`Dated in the future (${fmtShort(inv.issue_date)})`);

    // the client
    const mails = mailsOf(bt.email || c?.email);
    if (!mails.length) block("No billing e-mail");
    else if (!mails.some(okMail)) block(`Billing e-mail looks wrong (${mails[0]})`);
    if (!(bt.legal_name || bt.name || c?.legal_name || c?.name)) block("No client name");
    const cMiss = [!(bt.vat || c?.vat) && "tax ID", !(bt.address || c?.address) && "address"].filter(Boolean) as string[];
    if (cMiss.length) warn(cMiss.length === 2 ? "Client has no tax ID or address" : cMiss[0] === "tax ID" ? "Client has no tax ID" : "Client has no address");

    // who sends it
    const route = routeOf(inv, o.flows, o.ents, o.boxes, o.fallbackBox, o.seller);
    if (!route.box) block(route.flow ? `“${route.flow.name}” has no mailbox` : "No mailbox to send from");
    const e = route.ent;
    const eMiss = [!e?.tax_id && "tax ID", !(e?.street && e?.city) && "address"].filter(Boolean) as string[];
    if (eMiss.length) block(eMiss.length === 2 ? "Your company has no tax ID or address" : eMiss[0] === "tax ID" ? "Your company has no tax ID" : "Your company has no address");
    else if (!e?.iban) warn("Your company has no IBAN on it");

    // compared with the rest
    if (inv.client_id) {
      const past = o.all.filter((x) => x.id !== inv.id && x.client_id === inv.client_id && (x.status === "sent" || x.status === "paid"))
        .sort((a, b) => b.issue_date.localeCompare(a.issue_date)).slice(0, 6).map((x) => x.amount).filter((x) => x > 0);
      if (past.length >= 3 && inv.amount > 0) {
        const m = median(past), r = inv.amount / m;
        if (r >= 2) warn(`${r.toFixed(1)}× this client's usual (${money0(m)})`);
        else if (r <= 0.5) warn(`Well under this client's usual (${money0(m)})`);
      }
      const twin = o.all.find((x) => x.id !== inv.id && x.client_id === inv.client_id && x.status !== "void" && inv.amount > 0
        && Math.abs(x.amount - inv.amount) < 0.01 && Math.abs(daysBetween(x.issue_date, inv.issue_date)) <= 45);
      if (twin) warn(`Same total as ${twin.number || "another invoice"} (${fmtShort(twin.issue_date)})`);
      const left = o.unbilled.filter((w) => w.client_id === inv.client_id && w.date <= inv.issue_date);
      const h = round2(left.filter((w) => w.kind === "client_work").reduce((a, w) => a + (Number(w.hours) || 0), 0));
      const sh = left.filter((w) => w.kind === "shipment").length;
      const shs = `${sh} shipment${sh === 1 ? "" : "s"}`;
      if (h > 0 && sh > 0) warn(`${hrs(h)} and ${shs} logged by then aren't on it`);
      else if (h > 0) warn(`${hrs(h)} logged by then aren't on it`);
      else if (sh > 0) warn(`${shs} logged by then aren't on it`);
    }

    const level: ReadyLevel = issues.some((x) => x.lv === "block") ? "blocked" : issues.length ? "check" : "ready";
    return { inv, level, issues, route, lines: ls.length };
  });
}
