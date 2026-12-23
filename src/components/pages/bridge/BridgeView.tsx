/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Bridge — what a client sees (Enterprise, 2026-12-21). Used by the portal (/bridge) and by the
 * team's preview in the client's Bridge section, so both always match.
 * Overview (how each project goes: progress, phases, next sessions), Documents (the folders the
 * team shared), Billing (worked / planned per month and the invoices; amounts only when the team
 * switched them on), and Book a meeting (the chosen booking page, the person's name and e-mail filled in).
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import FileLogo, { fileLogoKey } from "../../framework/FileLogo";
import type { BridgeData, BridgeFile, BridgeProject } from "./bridgeApi";
import "./BridgeView.css";

const P = (d: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
export const BI = {
  bridge: P(<><path d="M2 17h20M4.5 17V9M19.5 17V9" /><path d="M4.5 9c3.2 4.2 11.8 4.2 15 0" /><path d="M9 17v-4.6M12 17v-4M15 17v-4.6" /></>),
  home: P(<><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V20h14V9.5" /></>),
  folder: P(<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />),
  euro: P(<path d="M18 6.5A7 7 0 0 0 7 12a7 7 0 0 0 11 5.5M4 10h9M4 14h8" />),
  cal: P(<><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>),
  clock: P(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
  down: P(<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />),
  open: P(<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />),
  search: P(<><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>),
  check: P(<path d="M5 12.5l4.5 4.5L19 7.5" />),
  out: P(<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10" />),
  chev: P(<path d="m9 6 6 6-6 6" />),
  x: P(<path d="M6 6l12 12M18 6 6 18" />),
  mail: P(<><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></>),
  key: P(<><circle cx="8" cy="15" r="4" /><path d="m10.8 12.2 8.7-8.7M16 7l2.5 2.5M13.5 9.5 16 12" /></>),
  link: P(<><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></>),
  users: P(<><circle cx="9" cy="8.5" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 7.4M18 14.3a6.5 6.5 0 0 1 3.5 5.7" /></>),
  spark: P(<path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z" />),
};

const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
export const fmtDay = (iso: string | null | undefined, long = false) => {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return cap(new Intl.DateTimeFormat(undefined, long ? { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" } : { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d));
};
const fmtMonth = (per: string) => cap(new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${per}-15T12:00:00Z`)));
const hm = (m: number | null) => (m == null ? "" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
const num = (n: number) => (Math.round(n * 100) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 });
const eur = (n: number) => `${Math.round(n).toLocaleString()} €`;
const size = (b: number | null) => (b == null ? "" : b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const initials = (s: string) => s.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
const pctOf = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : a > 0 ? 100 : 0);

type Tab = "overview" | "documents" | "billing";

export default function BridgeView({ data, preview, onFile, onSignOut }: {
  data: BridgeData;
  /** the team's preview: a ribbon says so, and booking opens without filling anyone in */
  preview?: boolean;
  onFile: (f: BridgeFile, download: boolean) => Promise<void> | void;
  onSignOut?: () => void;
}) {
  const [tab, setTab] = useState<Tab>("overview");
  const [booking, setBooking] = useState(false);
  const company = data.company?.name ?? "";
  const client = data.client?.name ?? "";
  const first = (data.me?.name || "").trim().split(/\s+/)[0] || "";
  const open = data.projects.filter((p) => p.status !== "closed");
  const shown = open.length ? open : data.projects;
  const sold = shown.reduce((s, p) => s + Number(p.sold || 0), 0);
  const done = shown.reduce((s, p) => s + Number(p.done || 0), 0);
  const next = shown.flatMap((p) => p.next.map((n) => ({ ...n, service: p.service }))).sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? 0) - (b.start ?? 0))[0];
  const invoices = data.projects.flatMap((p) => p.months.map((m) => m.invoice).filter(Boolean)) as NonNullable<BridgeProject["months"][number]["invoice"]>[];
  const billed = invoices.reduce((s, i) => s + Number(i.net || 0), 0);
  const paid = invoices.filter((i) => i.status === "paid").reduce((s, i) => s + Number(i.net || 0), 0);
  const bookUrl = data.booking ? `/b/${data.booking.slug}${!preview && data.me ? `?e=${encodeURIComponent(data.me.email)}&n=${encodeURIComponent(data.me.name ?? "")}` : ""}` : null;

  const TABS: { k: Tab; label: string; ico: ReactNode; n?: number }[] = [
    { k: "overview", label: "Overview", ico: BI.home },
    { k: "documents", label: "Documents", ico: BI.folder, n: data.files.length || undefined },
    { k: "billing", label: "Billing", ico: BI.euro },
  ];

  return (
    <div className={`brv ${preview ? "is-preview" : ""}`}>
      <header className="brv-top">
        <div className="brv-brand">
          <span className="brv-mono">{initials(company || "B")}</span>
          <span className="brv-brand-t"><b>{company}</b><em>{BI.bridge}Bridge · {client}</em></span>
        </div>
        <nav className="brv-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.k} type="button" role="tab" aria-selected={tab === t.k} className={tab === t.k ? "is-on" : ""} onClick={() => setTab(t.k)}>
              {t.ico}<span>{t.label}</span>{t.n != null && <i>{t.n}</i>}
            </button>
          ))}
        </nav>
        <div className="brv-top-r">
          {bookUrl && <button type="button" className="brv-book" onClick={() => setBooking(true)}>{BI.cal}<span>Book a meeting</span></button>}
          {data.me && (
            <span className="brv-me" title={data.me.email}>
              <span className="brv-av">{initials(data.me.name || data.me.email)}</span>
              {onSignOut && <button type="button" className="brv-out" onClick={onSignOut} title="Sign out" aria-label="Sign out">{BI.out}</button>}
            </span>
          )}
        </div>
      </header>

      <main className="brv-main" key={tab}>
        {tab === "overview" && (
          <>
            <section className="brv-hero">
              <div className="brv-hero-t">
                <span className="brv-kicker">{BI.spark}{client}</span>
                <h1>{first ? `Hello, ${first}` : "Your project, at a glance"}</h1>
                <p>{data.welcome || `Everything about your work with ${company} in one place: how the project is going, the documents we share with you, billing, and a quick way to meet us.`}</p>
              </div>
              <div className="brv-kpis">
                <div className="brv-kpi is-main" style={{ ["--p" as any]: pctOf(done, sold) } as CSSProperties}>
                  <span className="brv-ring">
                    <svg viewBox="0 0 64 64" aria-hidden="true"><circle className="is-track" cx="32" cy="32" r="27" pathLength={100} /><circle className="is-val" cx="32" cy="32" r="27" pathLength={100} /></svg>
                    <b>{`${pctOf(done, sold)}%`}</b>
                  </span>
                  <span className="brv-kpi-t"><em>Delivered</em><b>{`${num(done)} / ${num(sold)} days`}</b></span>
                </div>
                <div className="brv-kpi">
                  <span className="brv-kpi-i">{BI.cal}</span>
                  <span className="brv-kpi-t"><em>Next session</em><b>{next ? fmtDay(next.date) : "Not planned yet"}</b>{next?.start != null && <small>{`${hm(next.start)}–${hm(next.end)}${next.phase ? ` · ${next.phase}` : ""}`}</small>}</span>
                </div>
                <div className="brv-kpi">
                  <span className="brv-kpi-i">{BI.folder}</span>
                  <span className="brv-kpi-t"><em>Documents</em><b>{`${data.files.length} file${data.files.length === 1 ? "" : "s"}`}</b></span>
                </div>
                {data.show_amounts && (
                  <div className="brv-kpi">
                    <span className="brv-kpi-i">{BI.euro}</span>
                    <span className="brv-kpi-t"><em>Invoiced</em><b>{eur(billed)}</b><small>{`${eur(paid)} paid`}</small></span>
                  </div>
                )}
              </div>
            </section>
            {data.projects.length === 0 && <p className="brv-empty">No project to show yet.</p>}
            {data.projects.map((p, i) => <ProjectCard key={p.id} p={p} i={i} />)}
          </>
        )}
        {tab === "documents" && <Documents data={data} onFile={onFile} />}
        {tab === "billing" && <Billing data={data} />}
      </main>

      {booking && bookUrl && (
        <div className="brv-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) setBooking(false); }}>
          <div className="brv-modal-in" role="dialog" aria-label="Book a meeting">
            <div className="brv-modal-h"><b>{BI.cal}{data.booking?.title || "Book a meeting"}</b>
              <a href={bookUrl} target="_blank" rel="noreferrer" title="Open in a new tab">{BI.open}</a>
              <button type="button" onClick={() => setBooking(false)} aria-label="Close">{BI.x}</button>
            </div>
            <iframe src={bookUrl} title="Book a meeting" />
          </div>
        </div>
      )}
    </div>
  );
}

function ProjectCard({ p, i }: { p: BridgeProject; i: number }) {
  const pct = pctOf(Number(p.done), Number(p.sold));
  const cur = p.phases.findIndex((ph) => ph.done < ph.planned);
  return (
    <section className="brv-card brv-proj" style={{ ["--i" as any]: i, ["--p" as any]: `${pct}%` } as CSSProperties}>
      <header className="brv-proj-h">
        <div>
          <h2>{p.service || "Project"}</h2>
          <span className="brv-sub">{`${p.kickoff ? `Started ${fmtDay(p.kickoff)}` : "Not started yet"}${p.last ? ` · last worked ${fmtDay(p.last)}` : ""}`}</span>
        </div>
        <span className={`brv-state is-${p.status}`}>{p.status === "closed" ? "Finished" : p.status === "on_hold" ? "On hold" : "In progress"}</span>
      </header>
      <div className="brv-prog">
        <div className="brv-prog-n"><b>{num(Number(p.done))}</b><em>{`/ ${num(Number(p.sold))} days`}</em><i>{`${pct}%`}</i></div>
        <span className="brv-bar"><i /></span>
        {Number(p.booked) > 0 && <small>{`${num(Number(p.booked))} days planned ahead`}</small>}
      </div>
      <div className="brv-proj-g">
        {p.phases.length > 0 && (
          <ol className="brv-phases">
            {p.phases.map((ph, k) => {
              const w = pctOf(ph.done, ph.planned);
              const st = ph.planned > 0 && ph.done >= ph.planned ? "is-done" : k === cur ? "is-now" : k < cur ? "is-past" : "is-next";
              return (
                <li key={k} className={st} style={{ ["--w" as any]: `${w}%`, ["--k" as any]: k } as CSSProperties} title={ph.tasks.join(" · ")}>
                  <span className="brv-ph-dot">{st === "is-done" ? BI.check : k + 1}</span>
                  <span className="brv-ph-n"><b>{ph.name}</b>{st === "is-now" && <u>Now</u>}</span>
                  <span className="brv-ph-bar"><i /></span>
                  <em>{`${num(ph.done)}/${num(ph.planned)}d`}</em>
                </li>
              );
            })}
          </ol>
        )}
        <div className="brv-next">
          <h3>{BI.cal}Next sessions</h3>
          {p.next.length === 0 ? <p className="brv-muted">Nothing planned yet — book a meeting if you'd like to talk.</p> : (
            <ul>
              {p.next.map((n, k) => {
                const d = new Date(`${n.date}T12:00:00Z`);
                return (
                  <li key={k}>
                    <span className="brv-date"><b>{d.getUTCDate()}</b><em>{new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" }).format(d)}</em></span>
                    <span className="brv-next-t"><b>{fmtDay(n.date, true)}</b><em>{`${n.start != null ? `${hm(n.start)}–${hm(n.end)}` : "All day"}${n.phase ? ` · ${n.phase}` : ""}`}</em></span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function Documents({ data, onFile }: { data: BridgeData; onFile: (f: BridgeFile, download: boolean) => Promise<void> | void }) {
  const roots = data.folders.filter((f) => !f.parent);
  const [at, setAt] = useState<string | null>(roots[0]?.id ?? null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { if (!at && roots[0]) setAt(roots[0].id); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const kids = (id: string | null) => data.folders.filter((f) => f.parent === id);
  const trail = useMemo(() => {
    const out: { id: string; name: string }[] = [];
    let cur = data.folders.find((f) => f.id === at);
    while (cur) { out.unshift({ id: cur.id, name: cur.name }); const pid = cur.parent; cur = pid ? data.folders.find((f) => f.id === pid) : undefined; }
    return out;
  }, [at, data.folders]);
  const files = q.trim()
    ? data.files.filter((f) => f.name.toLowerCase().includes(q.trim().toLowerCase()))
    : data.files.filter((f) => f.folder === at);
  const sub = q.trim() ? [] : kids(at);
  const countIn = (id: string): number => data.files.filter((f) => f.folder === id).length + kids(id).reduce((s, k) => s + countIn(k.id), 0);
  const go = async (f: BridgeFile, download: boolean) => { setBusy(f.id + (download ? ":d" : "")); try { await onFile(f, download); } finally { setBusy(null); } };

  if (!roots.length) return <section className="brv-card brv-empty-card">{BI.folder}<b>No documents shared yet</b><p>When your team shares documents with you, they will be here.</p></section>;
  const Tree = ({ parent, depth }: { parent: string | null; depth: number }) => (
    <>
      {(parent ? kids(parent) : roots).map((f) => (
        <div key={f.id}>
          <button type="button" className={`brv-tree-i ${at === f.id && !q ? "is-on" : ""}`} style={{ paddingLeft: 10 + depth * 14 }} onClick={() => { setAt(f.id); setQ(""); }}>
            {BI.folder}<span>{f.name}</span><i>{countIn(f.id)}</i>
          </button>
          <Tree parent={f.id} depth={depth + 1} />
        </div>
      ))}
    </>
  );
  return (
    <section className="brv-docs">
      <aside className="brv-card brv-tree">
        <label className="brv-search">{BI.search}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search documents" aria-label="Search documents" /></label>
        <Tree parent={null} depth={0} />
      </aside>
      <div className="brv-card brv-files">
        <div className="brv-crumbs">
          {q.trim() ? <b>{`Results for “${q.trim()}”`}</b> : trail.map((t, k) => (
            <span key={t.id}>{k > 0 && BI.chev}<button type="button" onClick={() => setAt(t.id)} className={k === trail.length - 1 ? "is-cur" : ""}>{t.name}</button></span>
          ))}
        </div>
        {sub.length === 0 && files.length === 0 && <p className="brv-muted brv-files-empty">{q.trim() ? "Nothing matches that." : "This folder is empty."}</p>}
        <ul className="brv-flist">
          {sub.map((f, k) => (
            <li key={f.id} className="is-folder" style={{ ["--k" as any]: k } as CSSProperties} onClick={() => setAt(f.id)}>
              <span className="brv-ficon is-folder">{BI.folder}</span>
              <span className="brv-fname"><b>{f.name}</b><em>{`${countIn(f.id)} file${countIn(f.id) === 1 ? "" : "s"}`}</em></span>
              <span className="brv-fgo">{BI.chev}</span>
            </li>
          ))}
          {files.map((f, k) => (
            <li key={f.id} style={{ ["--k" as any]: sub.length + k } as CSSProperties}>
              <span className="brv-ficon">{fileLogoKey(f.name, f.mime) ? <FileLogo name={f.name} mime={f.mime} size={30} /> : BI.folder}</span>
              <button type="button" className="brv-fname" onClick={() => void go(f, false)} title="Open">
                <b>{f.name}</b><em>{[fmtDay(f.at), size(f.size), f.note].filter(Boolean).join(" · ")}</em>
              </button>
              <span className="brv-facts">
                <button type="button" onClick={() => void go(f, false)} title="Open" aria-label="Open">{busy === f.id ? <span className="brv-spin" /> : BI.open}</button>
                <button type="button" onClick={() => void go(f, true)} title="Download" aria-label="Download">{busy === `${f.id}:d` ? <span className="brv-spin" /> : BI.down}</button>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Billing({ data }: { data: BridgeData }) {
  const amounts = data.show_amounts;
  const list = data.projects.filter((p) => p.months.length);
  if (!list.length) return <section className="brv-card brv-empty-card">{BI.euro}<b>Nothing to show yet</b><p>Time worked and invoices will appear here month by month.</p></section>;
  const today = new Date().toISOString().slice(0, 7);
  return (
    <>
      {list.map((p, i) => {
        const worked = p.months.reduce((s, m) => s + Number(m.done || 0), 0);
        const planned = p.months.reduce((s, m) => s + Number(m.planned || 0), 0);
        const inv = p.months.map((m) => m.invoice).filter(Boolean) as NonNullable<BridgeProject["months"][number]["invoice"]>[];
        const billed = inv.reduce((s, x) => s + Number(x.net || 0), 0);
        const due = inv.filter((x) => x.status !== "paid").reduce((s, x) => s + Number(x.net || 0), 0);
        return (
          <section key={p.id} className="brv-card brv-bill" style={{ ["--i" as any]: i } as CSSProperties}>
            <header className="brv-proj-h"><div><h2>{p.service || "Project"}</h2><span className="brv-sub">Time worked and invoices, month by month</span></div></header>
            <div className="brv-bill-k">
              <div><em>Worked</em><b>{`${num(worked)} days`}</b></div>
              <div><em>Planned ahead</em><b>{`${num(planned)} days`}</b></div>
              <div><em>Invoices</em><b>{inv.length}</b></div>
              {amounts && <div className="is-money"><em>Invoiced</em><b>{eur(billed)}</b></div>}
              {amounts && <div className={`is-money ${due > 0 ? "is-due" : ""}`}><em>Pending payment</em><b>{eur(due)}</b></div>}
            </div>
            <div className={`brv-tbl ${amounts ? "has-amounts" : ""}`}>
              <div className="brv-tr is-h"><span>Month</span><span>Worked</span><span>Planned</span><span>Invoice</span>{amounts && <span className="is-r">Amount</span>}</div>
              {p.months.map((m, k) => {
                const st = m.invoice?.status;
                const future = m.period > today;
                return (
                  <div key={m.period} className={`brv-tr ${st === "overdue" ? "is-overdue" : ""}`} style={{ ["--k" as any]: k } as CSSProperties}>
                    <span><b>{fmtMonth(m.period)}</b></span>
                    <span>{Number(m.done) ? `${num(Number(m.done))}d` : "—"}</span>
                    <span>{Number(m.planned) ? `${num(Number(m.planned))}d` : "—"}</span>
                    <span>
                      {m.invoice ? (
                        <span className={`brv-pill is-${st}`}><i />{st === "paid" ? `Paid ${fmtDay(m.invoice.paid)}` : st === "overdue" ? `Due ${fmtDay(m.invoice.due)}` : `Sent ${fmtDay(m.invoice.sent)}`}</span>
                      ) : <span className="brv-pill is-none"><i />{future ? "Planned" : "To be invoiced"}</span>}
                      {m.invoice?.number && <small className="brv-invno">{m.invoice.number}</small>}
                    </span>
                    {amounts && <span className="is-r">{m.invoice?.net != null ? <b>{eur(Number(m.invoice.net))}</b> : m.estimate ? <em title="Estimate from the days worked and planned">{`≈ ${eur(Number(m.estimate))}`}</em> : "—"}</span>}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </>
  );
}
