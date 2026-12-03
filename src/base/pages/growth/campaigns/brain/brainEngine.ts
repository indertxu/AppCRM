/* =====================================================================
   BASE · Marketing › E-mail › Clickstein — the measuring part (no AI, no tokens).
   From the campaigns, their sends (mk_send_agg), the lists, the templates and mk_insights() (SQL 179):
   rates per campaign / template / audience / segment / workflow, what each campaign had (day, time, subject
   style, follow-up, size…), the drivers (with a feature vs without it), reasons per campaign, A/B results,
   the send-time grid — and the compact summary the AI reads (explain / plan).
   Plus the builders that turn a plan into drafts: template HTML, list definition, workflow flow.
   ===================================================================== */

export interface BCampaign {
  id: string; name: string; status: string; subject: string; preheader?: string | null; list_id: string | null; from_mailbox?: string | null;
  started_at: string | null; template_id?: string | null; template_name?: string | null; tags?: string[]; closed_at?: string | null; archived_at?: string | null;
}
export interface BAgg { total: number; sent: number; failed: number; opened: number; clicked: number; replied: number; bounced: number; unsub: number }
export interface BList { id: string; name: string; kind: string; entity: string; member_count?: number | null; folder?: string | null; description?: string | null }
export interface BTpl { id: string; name: string; subject: string; preheader?: string | null; used_count?: number | null }
export interface SegRow { k: string; n: number; o: number; c: number; r: number; b: number; u: number }
export interface Insights {
  segments: Record<string, SegRow[]>;
  times: { dow: number; h: number; n: number; o: number; c: number; r: number }[];
  devices: { k: string; n: number }[];
  engagement: { contacts: number; champions: number; engaged: number; passive: number; never: number; bouncing: number; repliers: number } | null;
  speed: { opens: number; within_1h: number; within_24h: number; median_min: number } | null;
  workflows: { id: string; name: string; status: string; runs: number; done: number; sent: number; o: number; c: number; r: number; tasks: number }[];
}

export type Tone = "good" | "bad" | "info";
export interface Flag { tone: Tone; label: string }
export interface Rates { deliv: number; sent: number; open: number; click: number; reply: number; bounce: number; unsub: number; fail: number }
export interface CM extends Rates { c: BCampaign; idx: number; dow: number; hour: number; feats: string[]; flags: Flag[]; date: string }
export interface Group extends Rates { id: string; name: string; n: number; idx: number; flags: Flag[]; sub?: string }
export interface Driver { key: string; label: string; group: string; n: number; people: number; dOpen: number; dClick: number; dReply: number; weight: number }
export interface AbTest { key: string; a: CM; b: CM; metric: "open" | "click"; winner: "A" | "B" | null; lift: number; clear: boolean; what: string }
export interface Analysis {
  ok: boolean; cms: CM[]; avg: Rates; drivers: Driver[]; templates: Group[]; audiences: Group[]; senders: Group[];
  ab: AbTest[]; grid: { dow: number; band: number; n: number; open: number; click: number; reply: number }[]; best: { dow: number; band: number; open: number } | null;
  segments: Record<string, (SegRow & { open: number; click: number; reply: number; bounce: number })[]>;
  workflows: (Insights["workflows"][number] & { open: number; click: number; reply: number })[];
}

export const DOW = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DOW_LONG = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** hour bands of the send-time grid (Madrid time) */
export const BANDS: { from: number; to: number; label: string }[] = [
  { from: 0, to: 8, label: "Before 8" }, { from: 8, to: 10, label: "8–10" }, { from: 10, to: 12, label: "10–12" }, { from: 12, to: 14, label: "12–14" },
  { from: 14, to: 17, label: "14–17" }, { from: 17, to: 20, label: "17–20" }, { from: 20, to: 24, label: "After 20" },
];
const bandOf = (h: number) => Math.max(0, BANDS.findIndex((b) => h >= b.from && h < b.to));
const MAD = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", weekday: "short", hour: "2-digit", hour12: false, year: "numeric", month: "2-digit", day: "2-digit" });
function madrid(iso: string): { dow: number; hour: number; month: number; day: number; date: string } {
  const p = Object.fromEntries(MAD.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  const dow = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(String(p.weekday).slice(0, 3));
  return { dow, hour: Number(p.hour) % 24, month: Number(p.month), day: Number(p.day), date: `${p.year}-${p.month}-${p.day}` };
}
export const pct = (v: number, d = 1) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? Math.max(d, 1) : d).replace(/\.0$/, "")}%`;
export const pp = (v: number) => (Math.abs(v * 100) < 0.05 ? "±0 pp" : `${v > 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1).replace(/\.0$/, "")} pp`);
const plain = (s: string) => s.replace(/\{\{[^}]*\}\}/g, "Xxxxx");

function rates(a: { sent: number; failed?: number; opened: number; clicked: number; replied: number; bounced: number; unsub: number; total?: number }): Rates {
  const deliv = Math.max(0, a.sent - a.bounced);
  const d = deliv || 1;
  return { deliv, sent: a.sent, open: a.opened / d, click: a.clicked / d, reply: a.replied / d, bounce: a.sent ? a.bounced / a.sent : 0, unsub: a.unsub / d, fail: (a.total ?? a.sent) ? (a.failed ?? 0) / (a.total ?? a.sent) : 0 };
}
const sumAgg = (xs: BAgg[]): BAgg => xs.reduce((s, a) => ({ total: s.total + a.total, sent: s.sent + a.sent, failed: s.failed + a.failed, opened: s.opened + a.opened, clicked: s.clicked + a.clicked, replied: s.replied + a.replied, bounced: s.bounced + a.bounced, unsub: s.unsub + a.unsub }),
  { total: 0, sent: 0, failed: 0, opened: 0, clicked: 0, replied: 0, bounced: 0, unsub: 0 });
const idxOf = (r: Rates, avg: Rates) => Math.round((100 * (r.open + 3 * r.click + 6 * r.reply)) / Math.max(0.0001, avg.open + 3 * avg.click + 6 * avg.reply));

export const FEATS: Record<string, { label: string; group: string }> = {
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [`day:${d}`, { label: `Sent on ${DOW_LONG[d]}`, group: "Day" }])),
  ...Object.fromEntries(BANDS.map((b, i) => [`band:${i}`, { label: `Sent ${b.label.toLowerCase().startsWith("before") || b.label.toLowerCase().startsWith("after") ? b.label.toLowerCase() : `at ${b.label}h`}`, group: "Time" }])),
  "subj:personal": { label: "First name in the subject", group: "Subject" },
  "subj:question": { label: "A question in the subject", group: "Subject" },
  "subj:shouty": { label: "Shouty subject (caps or !!)", group: "Subject" },
  "subj:short": { label: "Short subject (≤ 40 characters)", group: "Subject" },
  "subj:long": { label: "Long subject (60+ characters)", group: "Subject" },
  "seq:follow": { label: "Follow-up or reminder", group: "Sequence" },
  "month:aug": { label: "Sent in August", group: "Season" },
  "month:xmas": { label: "Sent in late December", group: "Season" },
  "size:xs": { label: "Small audience (under 50)", group: "Audience" },
  "size:xl": { label: "Big blast (500+)", group: "Audience" },
  "list:dynamic": { label: "Dynamic list", group: "Audience" },
  "list:static": { label: "Fixed list", group: "Audience" },
};

/** Everything the Insights page shows, from what Marketing has loaded plus mk_insights(). */
export function analyze(campaigns: BCampaign[], agg: Map<string, BAgg>, lists: BList[], tpls: BTpl[], ins: Insights | null): Analysis {
  const listBy = new Map(lists.map((l) => [l.id, l]));
  const done = campaigns.filter((c) => (c.status === "sent" || c.status === "cancelled") && c.started_at && agg.get(c.id) && rates(agg.get(c.id)!).deliv >= 15);
  const avg = rates(sumAgg(done.map((c) => agg.get(c.id)!)));
  const cms: CM[] = done.map((c) => {
    const a = agg.get(c.id)!;
    const r = rates(a);
    const m = madrid(c.started_at!);
    const subj = String(c.subject ?? "");
    const letters = plain(subj).replace(/[^A-Za-zÁÉÍÓÚÑÜáéíóúñü]/g, "");
    const caps = letters.length ? letters.replace(/[^A-ZÁÉÍÓÚÑÜ]/g, "").length / letters.length : 0;
    const l = c.list_id ? listBy.get(c.list_id) : null;
    const feats = [`day:${m.dow}`, `band:${bandOf(m.hour)}`];
    if (/\{\{\s*first_name/i.test(subj)) feats.push("subj:personal");
    if (/\?/.test(subj)) feats.push("subj:question");
    if (/!!|¡¡/.test(subj) || caps > 0.45) feats.push("subj:shouty");
    const len = plain(subj).length;
    if (len <= 40) feats.push("subj:short"); else if (len >= 60) feats.push("subj:long");
    if (/^\s*(re|rv|fw|fwd)\s*:/i.test(subj) || /follow-?up|bump|reminder|last call|· E[2-9]\b|recordatorio|seguimiento|no reply/i.test(c.name)) feats.push("seq:follow");
    if (m.month === 8) feats.push("month:aug");
    if (m.month === 12 && m.day >= 15) feats.push("month:xmas");
    if (r.deliv < 50) feats.push("size:xs"); else if (r.deliv >= 500) feats.push("size:xl");
    if (l) feats.push(l.kind === "dynamic" ? "list:dynamic" : "list:static");
    const idx = idxOf(r, avg);
    const flags: Flag[] = [];
    if (c.status === "cancelled") flags.push({ tone: "bad", label: "Cancelled half-way" });
    if (r.fail >= 0.05) flags.push({ tone: "bad", label: `${pct(r.fail, 0)} failed to send — sender problem` });
    if (r.bounce >= 0.05) flags.push({ tone: "bad", label: `${pct(r.bounce, 0)} bounced — list quality` });
    if (r.unsub >= 0.01) flags.push({ tone: "bad", label: `${pct(r.unsub)} unsubscribed` });
    if (feats.includes("subj:shouty")) flags.push({ tone: "bad", label: "Spammy subject" });
    if (r.open < avg.open * 0.8 && (m.dow >= 5 || m.hour >= 17)) flags.push({ tone: "bad", label: `Weak send time (${DOW[m.dow]} ${String(m.hour).padStart(2, "0")}h)` });
    if (r.open < avg.open * 0.85 && m.month === 8) flags.push({ tone: "bad", label: "Holiday month" });
    if (feats.includes("seq:follow")) flags.push({ tone: "info", label: "Follow-up" });
    if (r.reply >= Math.max(0.02, avg.reply * 2)) flags.push({ tone: "good", label: `Starts conversations (${pct(r.reply)} replied)` });
    if (r.click >= avg.click * 1.6 && r.click >= 0.04) flags.push({ tone: "good", label: "Strong call to action" });
    if (r.open >= avg.open * 1.3) flags.push({ tone: "good", label: "Subject and timing landed" });
    if (feats.includes("subj:personal") && r.open >= avg.open) flags.push({ tone: "good", label: "Personal subject" });
    if (r.deliv < 60 && idx >= 130) flags.push({ tone: "good", label: "Small, well-picked audience" });
    return { ...r, c, idx, dow: m.dow, hour: m.hour, feats, flags, date: m.date };
  });

  // drivers: campaigns with a feature vs the rest — each campaign measured against what was expected of it
  // (the other campaigns of its template, else campaigns of its kind: first touch / follow-up × audience size),
  // so a trait isn't credited for the audience it happened to go to (client e-mails always open more).
  const kindOf = (m: CM) => `${m.feats.includes("seq:follow") ? "f" : "t"}|${m.deliv < 50 ? "xs" : m.deliv < 200 ? "s" : m.deliv < 500 ? "m" : "l"}`;
  const pool = (ms: CM[]) => { const d = ms.reduce((s, m) => s + m.deliv, 0) || 1; return { d, o: ms.reduce((s, m) => s + m.open * m.deliv, 0) / d, c: ms.reduce((s, m) => s + m.click * m.deliv, 0) / d, r: ms.reduce((s, m) => s + m.reply * m.deliv, 0) / d }; };
  const byTpl = new Map<string, CM[]>(), byKind = new Map<string, CM[]>();
  cms.forEach((m) => { const t = m.c.template_id ?? ""; if (t) byTpl.set(t, [...(byTpl.get(t) ?? []), m]); const k = kindOf(m); byKind.set(k, [...(byKind.get(k) ?? []), m]); });
  const base = new Map<string, { o: number; c: number; r: number }>();
  cms.forEach((m) => {
    const sameTpl = (byTpl.get(m.c.template_id ?? "") ?? []).filter((o) => o !== m);
    const sameKind = (byKind.get(kindOf(m)) ?? []).filter((o) => o !== m);
    const b = sameTpl.length >= 2 ? pool(sameTpl) : sameKind.length >= 2 ? pool(sameKind) : { o: avg.open, c: avg.click, r: avg.reply };
    base.set(m.c.id, b);
  });
  const resid = (ms: CM[]) => { const d = ms.reduce((s, m) => s + m.deliv, 0) || 1; const f = (k: "open" | "click" | "reply", b: "o" | "c" | "r") => ms.reduce((s, m) => s + (m[k] - base.get(m.c.id)![b]) * m.deliv, 0) / d; return { d, o: f("open", "o"), c: f("click", "c"), r: f("reply", "r") }; };
  const drivers: Driver[] = [];
  for (const key of Object.keys(FEATS)) {
    const yes = cms.filter((m) => m.feats.includes(key)), no = cms.filter((m) => !m.feats.includes(key));
    if (yes.length < 3 || no.length < 3) continue;
    const ry = resid(yes), rn = resid(no);
    if (ry.d < 250) continue;
    const dOpen = ry.o - rn.o, dClick = ry.c - rn.c, dReply = ry.r - rn.r;
    const weight = (Math.abs(dOpen) + 2 * Math.abs(dClick) + 4 * Math.abs(dReply)) * Math.sqrt(Math.min(yes.length, 30));
    if (Math.abs(dOpen) < 0.015 && Math.abs(dClick) < 0.006 && Math.abs(dReply) < 0.004) continue;
    drivers.push({ key, label: FEATS[key].label, group: FEATS[key].group, n: yes.length, people: ry.d, dOpen, dClick, dReply, weight });
  }
  drivers.sort((a, b) => b.weight - a.weight);

  const group = (keyOf: (m: CM) => string | null | undefined, nameOf: (k: string, ms: CM[]) => string, minN = 1): Group[] => {
    const by = new Map<string, CM[]>();
    cms.forEach((m) => { const k = keyOf(m); if (k) { const a = by.get(k) ?? []; a.push(m); by.set(k, a); } });
    return [...by.entries()].filter(([, ms]) => ms.length >= minN).map(([k, ms]) => {
      const r = rates(sumAgg(ms.map((m) => agg.get(m.c.id)!)));
      const idx = idxOf(r, avg);
      const flags: Flag[] = [];
      if (r.bounce >= 0.05) flags.push({ tone: "bad", label: `${pct(r.bounce, 0)} bounced` });
      if (r.unsub >= 0.008) flags.push({ tone: "bad", label: `${pct(r.unsub)} unsubscribed` });
      if (r.reply >= Math.max(0.02, avg.reply * 2)) flags.push({ tone: "good", label: `${pct(r.reply)} replied` });
      if (r.click >= avg.click * 1.6 && r.click >= 0.04) flags.push({ tone: "good", label: "Clicks well" });
      const sorted = [...ms].sort((a, b) => String(a.c.started_at).localeCompare(String(b.c.started_at)));
      if (sorted.length >= 5) {
        const h = Math.floor(sorted.length / 2);
        const early = rates(sumAgg(sorted.slice(0, h).map((m) => agg.get(m.c.id)!))), late = rates(sumAgg(sorted.slice(-h).map((m) => agg.get(m.c.id)!)));
        if (late.open < early.open - 0.04) flags.push({ tone: "bad", label: `Wearing out: opens ${pct(early.open, 0)} → ${pct(late.open, 0)}` });
        else if (late.open > early.open + 0.04) flags.push({ tone: "good", label: `Improving: opens ${pct(early.open, 0)} → ${pct(late.open, 0)}` });
      }
      return { ...r, id: k, name: nameOf(k, ms), n: ms.length, idx, flags };
    });
  };
  const tplBy = new Map(tpls.map((t) => [t.id, t]));
  const templates = group((m) => m.c.template_id ?? null, (k, ms) => tplBy.get(k)?.name ?? ms[0].c.template_name ?? "Template");
  const audiences = group((m) => m.c.list_id, (k) => listBy.get(k)?.name ?? "A deleted list").map((g) => ({ ...g, sub: listBy.get(g.id)?.kind === "dynamic" ? "Dynamic list" : "Fixed list" }));
  const senders = group((m) => (m.c.from_mailbox ?? "").toLowerCase() || null, (k) => k, 3);

  // A/B: campaigns tagged ab-N, two of them
  const ab: AbTest[] = [];
  const byTag = new Map<string, CM[]>();
  cms.forEach((m) => (m.c.tags ?? []).filter((t) => /^ab-\d+$/i.test(t)).forEach((t) => { const a = byTag.get(t) ?? []; a.push(m); byTag.set(t, a); }));
  byTag.forEach((ms, key) => {
    if (ms.length !== 2) return;
    const [a, b] = [...ms].sort((x, y) => x.c.name.localeCompare(y.c.name));
    const sameSubj = a.c.subject === b.c.subject;
    const metric: "open" | "click" = "open";
    const pa = a[metric], pb = b[metric];
    const p = (a.open * a.deliv + b.open * b.deliv) / Math.max(1, a.deliv + b.deliv);
    const z = Math.abs(pa - pb) / Math.sqrt(Math.max(1e-9, p * (1 - p) * (1 / Math.max(1, a.deliv) + 1 / Math.max(1, b.deliv))));
    const what = sameSubj ? `Same e-mail — ${DOW[a.dow]} ${a.hour}h vs ${DOW[b.dow]} ${b.hour}h` : `“${a.c.subject}” vs “${b.c.subject}”`;
    ab.push({ key, a, b, metric, winner: Math.abs(pa - pb) < 0.005 ? null : pb > pa ? "B" : "A", lift: pb - pa, clear: z >= 1.96, what });
  });
  ab.sort((x, y) => String(y.a.c.started_at).localeCompare(String(x.a.c.started_at)));

  // send-time grid from every e-mail (mk_insights), falling back to the campaigns
  const cells = new Map<string, { n: number; o: number; c: number; r: number }>();
  const add = (dow: number, band: number, n: number, o: number, c: number, r: number) => { const k = `${dow}:${band}`; const v = cells.get(k) ?? { n: 0, o: 0, c: 0, r: 0 }; v.n += n; v.o += o; v.c += c; v.r += r; cells.set(k, v); };
  if (ins?.times?.length) ins.times.forEach((t) => add(t.dow, bandOf(t.h), t.n, t.o, t.c, t.r));
  else cms.forEach((m) => add(m.dow, bandOf(m.hour), m.deliv, m.open * m.deliv, m.click * m.deliv, m.reply * m.deliv));
  const grid = [...cells.entries()].map(([k, v]) => { const [dow, band] = k.split(":").map(Number); return { dow, band, n: v.n, open: v.o / Math.max(1, v.n), click: v.c / Math.max(1, v.n), reply: v.r / Math.max(1, v.n) }; });
  const best = [...grid].filter((g) => g.n >= 200).sort((a, b) => b.open + 3 * b.click - (a.open + 3 * a.click))[0] ?? null;

  const segments: Analysis["segments"] = {};
  Object.entries(ins?.segments ?? {}).forEach(([d, rows]) => {
    segments[d] = rows.filter((x) => x.k !== "—" && x.n >= 120).map((x) => {
      const dv = Math.max(1, x.n - x.b);
      return { ...x, open: x.o / dv, click: x.c / dv, reply: x.r / dv, bounce: x.b / Math.max(1, x.n) };
    });
  });
  const workflows = (ins?.workflows ?? []).map((w) => ({ ...w, open: w.sent ? w.o / w.sent : 0, click: w.sent ? w.c / w.sent : 0, reply: w.sent ? w.r / w.sent : 0 }));
  return { ok: cms.length >= 3, cms, avg, drivers, templates, audiences, senders, ab, grid, best: best ? { dow: best.dow, band: best.band, open: best.open } : null, segments, workflows };
}

/** How badly it flopped: low engagement, real damage (bounces, unsubscribes, failures) weighs more; follow-ups are
 *  expected to open less, so they sink less. */
export const flopScore = (m: CM | Group) => ("feats" in m && m.feats.includes("seq:follow") ? m.idx * 1.5 : m.idx) - 25 * m.flags.filter((f) => f.tone === "bad" && !/Follow-up/.test(f.label)).length;

/* ---------- what the AI reads (kept small: about 3–6k tokens) ---------- */
const r3 = (v: number) => Math.round(v * 1000) / 10; // a rate as a % with one decimal
const cmLine = (m: CM, listName: (id: string | null) => string) => ({
  name: m.c.name, date: m.date, when: `${DOW[m.dow]} ${String(m.hour).padStart(2, "0")}h`, subject: m.c.subject, list: listName(m.c.list_id), template: m.c.template_name ?? null,
  delivered: m.deliv, open: r3(m.open), click: r3(m.click), reply: r3(m.reply), bounce: r3(m.bounce), unsub: r3(m.unsub), index: m.idx, flags: m.flags.map((f) => f.label),
});
const gLine = (g: Group) => ({ name: g.name, campaigns: g.n, delivered: g.deliv, open: r3(g.open), click: r3(g.click), reply: r3(g.reply), bounce: r3(g.bounce), index: g.idx, flags: g.flags.map((f) => f.label) });
export function historyForAi(an: Analysis, lists: BList[], ins: Insights | null) {
  const listBy = new Map(lists.map((l) => [l.id, l.name]));
  const ln = (id: string | null) => (id ? listBy.get(id) ?? "?" : "—");
  const ranked = [...an.cms].sort((a, b) => b.idx - a.idx);
  const grp = (xs: Group[], min = 2) => { const s = xs.filter((g) => g.n >= min && g.deliv >= 40).sort((a, b) => b.idx - a.idx); return { best: s.slice(0, 6).map(gLine), worst: [...s].sort((a, b) => flopScore(a) - flopScore(b)).slice(0, 5).map(gLine) }; };
  const seg = (d: string) => {
    const xs = (an.segments[d] ?? []).filter((x) => x.n >= 200);
    const by = (f: (x: any) => number) => [...xs].sort((a, b) => f(b) - f(a));
    const line = (x: any) => ({ k: x.k, emails: x.n, open: r3(x.open), click: r3(x.click), reply: r3(x.reply), bounce: r3(x.bounce) });
    return { best_open: by((x) => x.open).slice(0, 4).map(line), worst_open: by((x) => -x.open).slice(0, 3).map(line), best_reply: by((x) => x.reply).slice(0, 3).map(line) };
  };
  const cells = an.grid.filter((g) => g.n >= 150).sort((a, b) => b.open - a.open);
  return {
    totals: { campaigns: an.cms.length, delivered: an.cms.reduce((s, m) => s + m.deliv, 0), open: r3(an.avg.open), click: r3(an.avg.click), reply: r3(an.avg.reply), bounce: r3(an.avg.bounce), unsub: r3(an.avg.unsub) },
    drivers: an.drivers.slice(0, 14).map((d) => ({ feature: d.label, campaigns: d.n, emails: d.people, open_pp: r3(d.dOpen), click_pp: r3(d.dClick), reply_pp: r3(d.dReply) })),
    best_campaigns: ranked.slice(0, 8).map((m) => cmLine(m, ln)),
    worst_campaigns: [...an.cms].sort((a, b) => flopScore(a) - flopScore(b)).slice(0, 8).map((m) => cmLine(m, ln)),
    templates: grp(an.templates), audiences: grp(an.audiences, 1),
    segments: { position: seg("position"), sector: seg("sector"), country: seg("country"), language: seg("language"), relationship: seg("relationship") },
    ab_tests: an.ab.map((t) => ({ test: t.what, a: { name: t.a.c.name, open: r3(t.a.open), click: r3(t.a.click) }, b: { name: t.b.c.name, open: r3(t.b.open), click: r3(t.b.click) }, winner: t.winner, clear: t.clear })),
    send_times: { best: cells.slice(0, 5).map((g) => ({ when: `${DOW[g.dow]} ${BANDS[g.band].label}`, emails: g.n, open: r3(g.open), click: r3(g.click) })), worst: cells.slice(-4).map((g) => ({ when: `${DOW[g.dow]} ${BANDS[g.band].label}`, emails: g.n, open: r3(g.open) })) },
    workflows: an.workflows.filter((w) => w.runs > 0).map((w) => ({ name: w.name, status: w.status, runs: w.runs, emails: w.sent, open: r3(w.open), click: r3(w.click), reply: r3(w.reply), tasks: w.tasks })),
    people: ins?.engagement ?? null, open_speed: ins?.speed ?? null, devices: (ins?.devices ?? []).slice(0, 5),
  };
}

/* ---------- plan → drafts ---------- */
export interface PlanTpl { mode: "reuse" | "new"; template_id?: string; name: string; lang: string; subject: string; preheader: string; kicker: string; heading: string; paragraphs: string[]; cta_label: string; cta_url: string; plain: boolean }
export interface PlanCond { field: "position" | "sector" | "country" | "city" | "language" | "relationship" | "source"; values: string[] }
export interface PlanAud { mode: "reuse" | "new"; list_id?: string; name: string; description: string; entity: "contacts" | "companies"; who: "all" | "one"; conditions: PlanCond[] }
export interface PlanStep { type: "email" | "task" | "branch"; wait_days?: number; subject?: string; body?: string; thread?: boolean; title?: string; due_days?: number; days?: number; replied?: PlanStep[]; opened?: PlanStep[]; none?: PlanStep[] }
export interface Plan {
  title: string; summary: string; used_history: boolean; reasoning: { point: string; evidence: string }[];
  campaign: { name: string; subject: string; preheader: string; send_day: string; send_time: string; sender: string | null; tags: string[] } | null;
  template: PlanTpl | null; audience: PlanAud | null;
  workflow: { use: boolean; name?: string; trigger?: "opened" | "clicked" | "replied" | "not_opened" | "sent"; days?: number; steps?: PlanStep[] };
  expected: { open?: number; click?: number; reply?: number } | null; risks: string[];
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const GREET: Record<string, string> = { es: "Hola {{first_name}},", en: "Hi {{first_name}},", pt: "Olá {{first_name}},", it: "Ciao {{first_name}},", de: "Hallo {{first_name}},", fr: "Bonjour {{first_name}}," };
const BYE: Record<string, string> = { es: "Un saludo,", en: "Best,", pt: "Cumprimentos,", it: "Un saluto,", de: "Viele Grüße,", fr: "Bien à vous," };
/** The e-mail HTML of a planned template: the same light layout as the other Marketing templates, or a plain note. */
export function tplHtml(t: Pick<PlanTpl, "lang" | "kicker" | "heading" | "paragraphs" | "cta_label" | "cta_url" | "plain">, company = ""): string {
  const ps = t.paragraphs.map((p) => esc(p).replace(/\n/g, "<br>"));
  const greet = GREET[t.lang] ?? GREET.en, bye = BYE[t.lang] ?? BYE.en;
  const startsWithGreeting = /^(hola|hi|hello|olá|ciao|hallo|bonjour)\b/i.test(t.paragraphs[0] ?? "");
  if (t.plain) return `${startsWithGreeting ? "" : `<p>${greet}</p>`}${ps.map((p) => `<p>${p}</p>`).join("")}<p>${bye}</p>`;
  const p = (x: string, mb = 14) => `<p style="margin:0 0 ${mb}px;font-size:15px;line-height:1.6">${x}</p>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f4;padding:24px 0"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border-radius:14px;font-family:Arial,Helvetica,sans-serif;color:#1b1f1b">`
    + (company ? `<tr><td style="padding:22px 32px;border-bottom:1px solid #e6ece8"><b style="font-size:18px;color:#0f3d2e">${esc(company)}</b></td></tr>` : "")
    + `<tr><td style="padding:28px 32px 8px">`
    + (t.kicker ? `<p style="margin:0 0 8px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#2f8f5b;font-weight:bold">${esc(t.kicker)}</p>` : "")
    + (t.heading ? `<h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;color:#0f3d2e">${esc(t.heading)}</h1>` : "")
    + (startsWithGreeting ? "" : p(greet)) + ps.map((x) => p(x)).join("")
    + (t.cta_label ? `<p style="margin:8px 0 26px"><a href="${esc(t.cta_url || "#")}" style="display:inline-block;background:#0f3d2e;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:13px 24px;border-radius:10px">${esc(t.cta_label)}</a></p>` : "")
    + p(bye, 8) + `</td></tr></table></td></tr></table>`;
}
/** A short e-mail of a workflow step (a note, no layout). */
export const noteHtml = (body: string, lang: string) => {
  const ps = body.split(/\n{2,}|\n/).map((x) => x.trim()).filter(Boolean);
  return tplHtml({ lang, kicker: "", heading: "", paragraphs: ps, cta_label: "", cta_url: "", plain: true });
};
const FIELD_KEY: Record<PlanCond["field"], string> = { position: "contact:position", country: "contact:country", city: "contact:city", language: "contact:language", sector: "company:sector", relationship: "company:relationship", source: "company:source" };
const rid = () => Math.random().toString(36).slice(2, 9);
/** The list definition of a planned audience (the same shape the Audiences editor saves). */
export function defOf(a: PlanAud) {
  const groups: any[] = [];
  const conds = a.conditions.filter((c) => c.values.length && !(a.entity === "companies" && ["position", "country", "city", "language"].includes(c.field)));
  const pos = conds.find((c) => c.field === "position");
  if (pos) groups.push({ id: rid(), match: "any", conds: pos.values.map((v) => ({ id: rid(), field: FIELD_KEY.position, op: "is", a: v, b: "", vals: [] })) });
  const rest = conds.filter((c) => c.field !== "position");
  if (rest.length) groups.push({ id: rid(), match: "all", conds: rest.map((c) => ({ id: rid(), field: FIELD_KEY[c.field], op: "any", a: "", b: "", vals: c.values })) });
  if (!groups.length) groups.push({ id: rid(), match: "all", conds: [] });
  return { groups, groupsMatch: "all", dealScope: "direct", who: a.who ?? "all" };
}
/** The values a new audience may use, from the CRM (exact, as stored). */
export function catalogOf(contacts: any[], companies: any[]) {
  const top = (xs: any[], n: number) => { const m = new Map<string, number>(); xs.forEach((v) => { const s = String(v ?? "").trim(); if (s) m.set(s, (m.get(s) ?? 0) + 1); }); return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k); };
  return {
    position: top(contacts.map((c) => c.position), 60), country: top(contacts.map((c) => c.country), 30), city: top(contacts.map((c) => c.city), 40),
    language: top(contacts.map((c) => c.language), 12), sector: top(companies.map((c) => c.sector), 40),
    relationship: top(companies.flatMap((c) => (Array.isArray(c.relationship) ? c.relationship : [c.relationship])), 20), source: top(companies.map((c) => c.source), 20),
  };
}
/** The workflow steps of a plan as the flow the workflow engine runs; e-mail steps point at the templates made for them. */
export function flowOf(steps: PlanStep[], tplIds: string[]): any[] {
  let i = 0;
  const conv = (s: PlanStep): any => {
    if (s.type === "email") return { id: rid(), type: "email", template_id: tplIds[i++] ?? null, wait_days: s.wait_days ?? 2, ...(s.thread ? { thread: true } : {}), weekdays: true };
    if (s.type === "task") return { id: rid(), type: "task", title: s.title || "Follow up with {{full_name}}", assign: "owner", due_days: s.due_days ?? 2, wait_days: s.wait_days ?? 0 };
    return { id: rid(), type: "branch", days: s.days ?? 3, paths: { replied: (s.replied ?? []).map(conv), opened: (s.opened ?? []).map(conv), none: (s.none ?? []).map(conv) } };
  };
  return steps.map(conv);
}
/** The e-mail steps of a plan's workflow, in the order flowOf numbers them. */
export function emailSteps(steps: PlanStep[]): PlanStep[] {
  const out: PlanStep[] = [];
  const walk = (s: PlanStep) => { if (s.type === "email") out.push(s); if (s.type === "branch") [...(s.replied ?? []), ...(s.opened ?? []), ...(s.none ?? [])].forEach(walk); };
  steps.forEach(walk);
  return out;
}
