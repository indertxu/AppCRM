/* =====================================================================
   ENTERPRISE (2026-12-18) · Maya › Usage — built on Privacy's layout (the same rail + panel, cards, rows and motion,
   MkPrivacy.css), so it reads like her other pages. Four parts:
     · AI this month — the company's monthly allowance as a share (never euros: the superadmin sets the budget),
       Maya / the rest of the app / left, and her last 30 days;
     · What she used it on — each of her AI tasks as a share of her AI;
     · Data credits — Lusha, Apollo, Hunter: left of total, or how to connect one;
     · Connected apps — the marketing accounts and your mailbox, working or to check.
   Reads: mk_ai_spend (SQL 202), the "lusha" function (status / src_status with credits), connected accounts, Outlook.
   ===================================================================== */
import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent as RME, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../../../api/supabase";
import { lushaCredits, srcStatus, type GrowWorld } from "./grow";
import { listAccounts, myOutlookConnection, type ConnectedAccount, type OutlookFacts } from "../../../api/connectedAccounts";
import { BRANDS } from "../../settings/integrations/brandIcons";
import { EXTRA_BRANDS } from "./usageLogos";
import { AGENT } from "./MkAgent";
import "./MkGrow.css";
import "./MkPrivacy.css";
import "./MayaLight.css";
import "./MkUsage.css";

type AiSpend = {
  enabled: boolean; limit_eur: number; month_eur: number; maya_eur: number; maya_calls: number; maya_tokens: number;
  by: { feature: string; eur: number; calls: number; tokens: number }[]; days: { d: string; eur: number }[] | null;
};
type Credits = { total: number; used: number; remaining: number } | null | undefined;
type Src = { key: "lusha" | "apollo" | "hunter"; name: string; domain: string; what: string; connected: boolean; credits: Credits; error?: string | null };
type Tone = "ok" | "off" | "warn" | "n";

const MEM: { ai?: AiSpend | null; src?: Src[]; acc?: ConnectedAccount[]; ol?: OutlookFacts | null; at?: number; tab?: string } = {};

const fmtN = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(n);
const fmtK = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : fmtN(n));
const pct = (part: number, whole: number) => (whole > 0 ? Math.max(0, (part / whole) * 100) : 0);
const fmtPct = (p: number) => (p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`);

/** what each of her AI tasks is, in words */
const TASK: Record<string, string> = {
  campaign_write: "Writing campaign e-mails", campaign_reply: "Answering replies", campaign_translate: "Translating e-mails",
  prospect_suggest: "Proposing who to find", prospect_web: "Finding companies on the web", prospect_roles: "Widening the roles",
  social_write: "Writing posts", social_image: "Drawing pictures", social_research: "Studying the market", social_improve: "Improving posts",
  dm_write: "Writing messages", brain: "Studying your campaigns", insights: "Studying your campaigns",
};
const taskName = (f: string) => {
  const k = f.replace(/^marketing[_-]?/, "");
  if (TASK[k]) return TASK[k];
  const t = k.replace(/[_-]+/g, " ").trim();
  return t ? t[0].toUpperCase() + t.slice(1) : "Other";
};

const svg = (d: ReactNode, w = 1.9) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  gauge: svg(<><path d="M4 18a8 8 0 1 1 16 0" /><path d="M12 18l4-5" /><path d="M8 18h.01M16 18h.01" /></>),
  spark: svg(<path d="M12 3l1.8 4.9L19 9.7l-4.2 3 1.4 5.3L12 15.2 7.8 18l1.4-5.3L5 9.7l5.2-1.8z" />),
  task: svg(<><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" /></>),
  coin: svg(<><ellipse cx="12" cy="7" rx="7" ry="3" /><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5" /></>),
  plug: svg(<><path d="M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0z" /><path d="M12 16v5" /></>),
  refresh: svg(<><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" /><path d="M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16" /><path d="M20 20v-4h-4" /></>),
  plus: svg(<path d="M12 5v14M5 12h14" />, 2.2),
  arrow: svg(<path d="M5 12h14M13 6l6 6-6 6" />),
  ok: svg(<path d="M5 12.5l4.5 4.5L19 7.5" />, 2.2),
  lock: svg(<><rect x="5" y="11" width="14" height="10" rx="3" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>),
  pen: svg(<><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M14 6l4 4" /></>),
  img: svg(<><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-8 8" /></>),
  search: svg(<><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></>),
  mail: svg(<><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M3.5 7l8.5 6 8.5-6" /></>),
};
const taskIco = (f: string) => /image|picture|draw/.test(f) ? I.img : /prospect|web|find|role/.test(f) ? I.search : /campaign|mail|reply|translate/.test(f) ? I.mail : /social|post|dm|message/.test(f) ? I.pen : I.spark;

/** a site's own icon, full-bleed like an app icon (Lusha, Apollo, Hunter, Mailrelay have no free SVG mark); its letter if it doesn't load */
function SiteIcon({ domain, name }: { domain: string; name: string }) {
  const imgs = domain ? [`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=256`, `https://icons.duckduckgo.com/ip3/${encodeURIComponent(domain)}.ico`] : [];
  const [bad, setBad] = useState(0);
  return (
    <i className={`mus-app ${bad < imgs.length ? "is-img" : "is-letter"}`}>
      {bad < imgs.length ? <img src={imgs[bad]} alt="" loading="lazy" onError={() => setBad((b) => b + 1)} /> : <b>{name.slice(0, 1)}</b>}
    </i>
  );
}
/** a brand mark (the app's set, or Simple Icons for IONOS): white on the brand's colour, or the colour on white for many-coloured marks */
const ON_WHITE = new Set(["gmail", "google", "gads", "ga"]);
function BrandIcon({ brand }: { brand: string }) {
  const b = BRANDS[brand] ?? EXTRA_BRANDS[brand];
  if (!b) return null;
  const white = ON_WHITE.has(brand);
  return (
    <i className={`mus-app is-brand ${white ? "is-white" : ""} is-${brand}`} style={{ ["--c" as string]: b.hex } as CSSProperties}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={b.path} fill="currentColor" /></svg>
    </i>
  );
}

/** the apps that matter to marketing, one row per account (and your own Outlook, for sending) */
type AppRow = { key: string; brand?: string; domain?: string; name: string; who: string; ok: boolean; note: string };
const SERVICE_L: Record<string, string> = {
  linkedin: "LinkedIn profile", linkedin_pages: "LinkedIn pages", facebook: "Facebook pages", instagram: "Instagram", ads: "Meta ads",
  gads: "Google Ads", analytics: "Google Analytics", mailrelay: "E-mail campaigns", whatsapp: "WhatsApp", mail: "Sends e-mail",
};
const MARKETING = new Set(["linkedin", "linkedin_pages", "facebook", "instagram", "ads", "gads", "analytics", "mailrelay", "whatsapp", "mail"]);
const hostDomain = (host?: string) => { const p = String(host ?? "").toLowerCase().split(".").filter(Boolean); return p.length >= 2 ? p.slice(-2).join(".") : ""; };
function appRows(acc: ConnectedAccount[], ol: OutlookFacts | null): AppRow[] {
  const rows: AppRow[] = [];
  if (ol?.email) rows.push({ key: "outlook", brand: "outlook", name: "Outlook", who: ol.email, ok: true, note: "Your mailbox · sends and reads replies" });
  for (const a of acc) {
    const svc = (a.services ?? []).filter((s) => MARKETING.has(s));
    if (!svc.length && a.provider !== "smtp" && a.provider !== "mailrelay") continue;
    const smtpDomain = a.provider === "smtp" ? hostDomain(a.settings?.host) || String(a.email ?? "").split("@")[1] || "" : "";
    const isIonos = /ionos/.test(smtpDomain) || /ionos/i.test(a.settings?.label ?? "");
    const brand = a.provider === "linkedin" ? "linkedin" : a.provider === "meta" ? (svc.includes("instagram") && !svc.includes("facebook") ? "instagram" : "meta")
      : a.provider === "google" ? (svc.includes("gads") ? "gads" : svc.includes("analytics") ? "ga" : "gmail") : a.provider === "microsoft" ? "outlook" : isIonos ? "ionos" : undefined;
    const name = a.provider === "linkedin" ? "LinkedIn" : a.provider === "meta" ? "Meta" : a.provider === "google" ? (svc.includes("gads") ? "Google Ads" : svc.includes("analytics") ? "Google Analytics" : "Gmail")
      : a.provider === "microsoft" ? "Microsoft 365" : a.provider === "mailrelay" ? "Mailrelay"
      : a.provider === "smtp" ? (isIonos ? "IONOS" : a.settings?.label || (smtpDomain ? smtpDomain.split(".")[0].toUpperCase() : "Mailbox")) : a.provider;
    rows.push({
      key: a.id, brand, domain: a.provider === "mailrelay" ? "mailrelay.com" : smtpDomain || undefined, name,
      who: [a.email, a.display_name].find((x) => x && x.toLowerCase() !== name.toLowerCase()) ?? "",
      ok: a.status === "active", note: a.status === "active" ? (svc.map((s) => SERVICE_L[s] ?? s).join(" · ") || "Sends e-mail") : (a.last_error || "Needs signing in again"),
    });
  }
  return rows;
}

/** her last 30 days as a soft curve */
function Curve({ days, lim }: { days: { d: string; eur: number }[]; lim: number }) {
  const W = 600, H = 140, P = 8;
  const vals = days.map((x) => Number(x.eur) || 0);
  const max = Math.max(...vals, 0);
  const fmtD = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  if (!days.length || max <= 0) return (
    <div className="mus-curve is-flat"><span>{I.spark}No AI used in the last 30 days</span></div>
  );
  const pts = vals.map((v, i) => [(i / Math.max(1, vals.length - 1)) * W, H - P - (v / max) * (H - P * 3)] as const);
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], mx = (x0 + x1) / 2; d += ` C${mx} ${y0} ${mx} ${y1} ${x1} ${y1}`; }
  const peak = vals.indexOf(max);
  return (
    <div className="mus-curve">
      <div className="mus-curve-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="mus-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#12a374" stopOpacity="0.22" /><stop offset="1" stopColor="#12a374" stopOpacity="0" /></linearGradient></defs>
          {[0.25, 0.5, 0.75].map((g) => <path key={g} d={`M0 ${H * g} H${W}`} className="mus-curve-grid" />)}
          <path d={`${d} L${W} ${H} L0 ${H} Z`} fill="url(#mus-fill)" />
          <path d={d} className="mus-curve-line" />
        </svg>
        <span className="mus-curve-peak" style={{ left: `${(pts[peak][0] / W) * 100}%`, top: `${(pts[peak][1] / H) * 100}%` }}>
          <em>{lim > 0 ? `${fmtPct(pct(max, lim))} · ${fmtD(days[peak].d)}` : fmtD(days[peak].d)}</em>
        </span>
      </div>
      <span className="mus-curve-ax"><em>{fmtD(days[0].d)}</em><em>{fmtD(days[Math.floor(days.length / 2)].d)}</em><em>Today</em></span>
    </div>
  );
}

export default function MkUsage(_: { w: GrowWorld }) {
  const navigate = useNavigate();
  const [ai, setAi] = useState<AiSpend | null | undefined>(MEM.ai);
  const [src, setSrc] = useState<Src[] | undefined>(MEM.src);
  const [acc, setAcc] = useState<ConnectedAccount[] | undefined>(MEM.acc);
  const [ol, setOl] = useState<OutlookFacts | null | undefined>(MEM.ol);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<string>(MEM.tab ?? "ai");
  const [dir, setDir] = useState(1);

  const load = async () => {
    setBusy(true);
    const [a, lu, other, accs, me] = await Promise.all([
      Promise.resolve(supabase.rpc("mk_ai_spend", { p_days: 30 })).then((r: any) => (r?.error ? null : ((r?.data ?? null) as AiSpend | null)), () => null),
      lushaCredits().catch(() => ({ error: "unreachable" } as any)),
      srcStatus(true).catch(() => ({ error: "unreachable" } as any)),
      listAccounts().then((r) => r.accounts).catch(() => [] as ConnectedAccount[]),
      myOutlookConnection().catch(() => null),
    ]);
    const s: Src[] = [
      { key: "lusha", name: "Lusha", domain: "lusha.com", what: "E-mails and phones of the people she picks", connected: !!(lu as any)?.connected, credits: (lu as any)?.credits, error: (lu as any)?.error ?? null },
      { key: "apollo", name: "Apollo", domain: "apollo.io", what: "People by role, country and size", connected: !!(other as any)?.apollo?.connected, credits: (other as any)?.apollo?.credits, error: (other as any)?.apollo?.error ?? null },
      { key: "hunter", name: "Hunter", domain: "hunter.io", what: "Work e-mails by company domain", connected: !!(other as any)?.hunter?.connected, credits: (other as any)?.hunter?.credits, error: (other as any)?.hunter?.error ?? null },
    ];
    MEM.ai = a; MEM.src = s; MEM.acc = accs; MEM.ol = me; MEM.at = Date.now();
    setAi(a); setSrc(s); setAcc(accs); setOl(me); setBusy(false);
  };
  useEffect(() => { if (!MEM.at || Date.now() - MEM.at > 60_000) void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const lim = Number(ai?.limit_eur ?? 0), month = Number(ai?.month_eur ?? 0), mine = Number(ai?.maya_eur ?? 0);
  const live = !!ai && ai.enabled && lim > 0;
  const usedP = Math.min(100, pct(month, lim)), mayaP = Math.min(usedP, pct(mine, lim)), restP = Math.max(0, usedP - mayaP), leftP = Math.max(0, 100 - usedP);
  const resetOn = useMemo(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + 1, 1).toLocaleDateString(undefined, { day: "numeric", month: "long" }); }, []);
  const tasks = (ai?.by ?? []).filter((x) => Number(x.eur) > 0 || x.calls > 0);
  const taskSum = tasks.reduce((s, x) => s + (Number(x.eur) || 0), 0);
  const apps = acc ? appRows(acc, ol ?? null) : null;
  const badApps = (apps ?? []).filter((a) => !a.ok).length;
  const srcOn = (src ?? []).filter((s) => s.connected);
  const lowSrc = srcOn.find((s) => s.credits && s.credits.total > 0 && pct(s.credits.remaining, s.credits.total) < 15);
  const loading = ai === undefined;

  const TABS: { k: string; n: string; ico: ReactNode; t: string; sub: string; st: [Tone, string] }[] = [
    { k: "ai", n: "AI this month", ico: I.gauge, t: "AI this month", sub: "Your company's monthly AI allowance, as a share — never an amount", st: loading ? ["n", "…"] : !live ? ["off", ai && !ai.enabled ? "Off" : "—"] : [usedP >= 90 ? "warn" : "ok", `${fmtPct(usedP)} used`] },
    { k: "tasks", n: "What she used it on", ico: I.task, t: "What she used it on", sub: `Each of ${AGENT.name}'s tasks as a share of her AI this month`, st: loading ? ["n", "…"] : ["n", fmtN(tasks.length)] },
    { k: "credits", n: "Data credits", ico: I.coin, t: "Data credits", sub: "What's left to reveal people's e-mails and phones", st: !src ? ["n", "…"] : lowSrc ? ["warn", `${lowSrc.name} low`] : srcOn.length ? ["ok", `${srcOn.length} of ${src.length}`] : ["off", "None"] },
    { k: "apps", n: "Connected apps", ico: I.plug, t: "Connected apps", sub: `Where ${AGENT.name} publishes, sends and reads`, st: !apps ? ["n", "…"] : badApps ? ["warn", `${badApps} to check`] : apps.length ? ["ok", `${apps.length} working`] : ["off", "None"] },
  ];
  const curI = Math.max(0, TABS.findIndex((x) => x.k === tab));
  const cur = TABS[curI];
  const pick = (k: string) => { const j = TABS.findIndex((x) => x.k === k); if (j === curI) return; setDir(j > curI ? 1 : -1); setTab(k); MEM.tab = k; };
  const light = (e: RME) => {
    const t = e.target as HTMLElement;
    for (const el of [t.closest<HTMLElement>(".mpv-lit"), t.closest<HTMLElement>(".mpv-card")]) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${Math.round(e.clientX - r.left)}px`); el.style.setProperty("--my", `${Math.round(e.clientY - r.top)}px`);
    }
  };
  const box = (title: string, body: ReactNode, cls = "") => <div className={`mpv-box ${cls}`}><b className="mpv-box-t">{title}</b>{body}</div>;
  const R = 54, C = 2 * Math.PI * R;
  const seg = (p: number) => `${(Math.min(100, p) / 100) * C} ${C}`;

  let main: ReactNode = null, aside: ReactNode = null;
  if (cur.k === "ai") {
    main = <>
      {box("This month", (
        <div className="mus-now">
          <div className={`mus-ring-w ${usedP >= 90 ? "is-hot" : usedP >= 70 ? "is-warm" : ""}`}>
            <svg className="mus-ring" viewBox="0 0 128 128" aria-hidden="true">
              <circle cx="64" cy="64" r={R} className="mus-ring-t" />
              {live && usedP > 0.4 && <circle cx="64" cy="64" r={R} className="mus-ring-rest" strokeDasharray={seg(usedP)} />}
              {live && mayaP > 0.4 && <circle cx="64" cy="64" r={R} className="mus-ring-maya" strokeDasharray={seg(mayaP)} />}
            </svg>
            <span className="mus-ring-v">{loading ? <i className="mkg-spin" /> : live ? <><b>{fmtPct(usedP)}</b><em>used</em></> : <b className="is-off">{ai && !ai.enabled ? "Off" : "—"}</b>}</span>
          </div>
          <div className="mus-now-x">
            <b>{loading ? "Reading your AI allowance…" : !ai ? "Your AI allowance couldn't be read" : !ai.enabled ? "AI isn't switched on for your company"
              : lim <= 0 ? "No monthly AI allowance set" : usedP >= 100 ? "This month's AI allowance is used up" : `${fmtPct(leftP)} of this month's AI left`}</b>
            <em>{live ? `It starts again on ${resetOn}.` : "Your platform administrator switches AI on and sets your company's monthly allowance."}</em>
            {live && (
              <div className="mus-keys">
                <span className="is-maya"><i />{AGENT.name}<b>{fmtPct(mayaP)}</b></span>
                <span className="is-rest"><i />Rest of the app<b>{fmtPct(restP)}</b></span>
                <span className="is-left"><i />Left<b>{fmtPct(leftP)}</b></span>
              </div>
            )}
          </div>
          <button type="button" className="mpv-b mus-re" onClick={() => void load()} disabled={busy} title="Read again" aria-label="Read again"><span className={busy ? "is-spin" : ""}>{I.refresh}</span></button>
        </div>
      ))}
      {box(`${AGENT.name}, last 30 days`, <Curve days={ai?.days ?? []} lim={lim} />, "mus-days mus-fill")}
    </>;
    aside = box("This month", <>
      <div className="mus-facts is-col">
        <span><b>{fmtN(ai?.maya_calls ?? 0)}</b><em>tasks done by her</em></span>
        <span><b>{fmtK(ai?.maya_tokens ?? 0)}</b><em>tokens read and written</em></span>
        <span><b>{live ? fmtPct(mayaP) : "—"}</b><em>of the allowance is hers</em></span>
      </div>
      <p className="mpv-hint mus-foot">{I.lock}Shown as a share only: your platform administrator sets the allowance, and when it runs out AI pauses until the 1st.</p>
    </>, "mus-fill");
  } else if (cur.k === "tasks") {
    main = box("Her tasks this month", loading ? <div className="mpv-list"><div className="mus-sk" /><div className="mus-sk" /></div>
      : !tasks.length ? <p className="mpv-empty"><i>{I.task}</i>{`${AGENT.name} hasn't used AI yet this month. Her e-mails, searches and pictures show up here as she works.`}</p>
      : <div className="mpv-list">{tasks.map((t) => {
        const p = taskSum > 0 ? pct(Number(t.eur) || 0, taskSum) : 0;
        return (
          <div key={t.feature} className="mpv-ci mpv-lit mus-row">
            <i className="mpv-av" aria-hidden="true">{taskIco(t.feature)}</i>
            <span><b>{taskName(t.feature)}</b><em>{`${fmtN(t.calls)} ${t.calls === 1 ? "time" : "times"} · ${fmtK(t.tokens)} tokens`}</em></span>
            <div className="mus-share"><span className="mus-meter"><u style={{ width: `${Math.max(2, p)}%` }} /></span><b>{fmtPct(p)}</b></div>
          </div>
        );
      })}</div>, "mus-fill mus-well");
    aside = box("How it's shared", (
      <div className="mus-stack">
        <div className="mus-stack-bar">{tasks.map((t, i) => <u key={t.feature} style={{ flex: Math.max(0.5, Number(t.eur) || 0), ["--k" as string]: i } as CSSProperties} title={taskName(t.feature)} />)}{!tasks.length && <u className="is-none" />}</div>
        <p className="mpv-hint">{tasks.length ? `Her biggest task this month: ${taskName(tasks[0].feature).toLowerCase()}.` : "Nothing yet this month."}</p>
        <div className="mus-legend">{tasks.map((t, i) => (
          <span key={t.feature}><u style={{ ["--k" as string]: i } as CSSProperties} />{taskName(t.feature)}<b>{fmtPct(taskSum > 0 ? pct(Number(t.eur) || 0, taskSum) : 0)}</b></span>
        ))}</div>
      </div>
    ), "mus-fill");
  } else if (cur.k === "credits") {
    main = box("Where she finds people", !src ? <div className="mpv-list"><div className="mus-sk" /><div className="mus-sk" /><div className="mus-sk" /></div> : (
      <div className="mpv-list">{src.map((s) => {
        const c = s.credits, left = c && c.total > 0 ? pct(c.remaining, c.total) : 0, low = !!c && c.total > 0 && left < 15;
        return (
          <div key={s.key} className={`mpv-ci mpv-lit mus-row mus-src ${s.connected ? "" : "is-off"} ${low ? "is-low" : ""}`}>
            <SiteIcon domain={s.domain} name={s.name} />
            <span><b>{s.name}</b><em>{s.connected ? s.what : "Not connected"}</em></span>
            {s.connected ? (c ? (
              <div className="mus-cred">
                <div className="mus-cred-n"><b>{fmtN(c.remaining)}</b><em>{`of ${fmtN(c.total)}`}</em></div>
                <div className="mus-meter"><u style={{ width: `${Math.max(1.5, left)}%` }} /></div>
                <u className={`mus-tag ${low ? "is-low" : ""}`}>{`${fmtPct(left)} left`}</u>
              </div>
            ) : <em className="mus-quiet">{s.error || "Credits not shown by this plan"}</em>) : (
              <button type="button" className="mpv-b" onClick={() => navigate(s.key === "lusha" ? "/settings" : "/maya/people", s.key === "lusha" ? { state: { settingsView: "integrations" } } : undefined)}>
                {I.plus}{s.key === "lusha" ? "Connect" : "Add in Find people"}
              </button>
            )}
          </div>
        );
      })}</div>
    ), "mus-fill mus-well");
    aside = box("How she spends them", (
      <ul className="mus-checks">
        <li>{I.ok}<span><b>Free sources first</b><em>The web, Wikidata and GLEIF cost nothing</em></span></li>
        <li>{I.ok}<span><b>Only the best people</b><em>She reveals e-mails just for the top matches</em></span></li>
        <li>{I.ok}<span><b>Never twice</b><em>No one already in your CRM, no one who said no</em></span></li>
      </ul>
    ), "mus-fill");
  } else {
    main = box("Your accounts", !apps ? <div className="mpv-list"><div className="mus-sk" /><div className="mus-sk" /></div>
      : !apps.length ? <p className="mpv-empty"><i>{I.plug}</i>No marketing apps connected yet — connect LinkedIn, Meta, Google or a mailbox in Settings › Integrations.</p>
      : <div className="mpv-list">{apps.map((a) => (
        <div key={a.key} className={`mpv-ci mpv-lit mus-row ${a.ok ? "" : "is-bad"}`}>
          {a.brand && (BRANDS[a.brand] || EXTRA_BRANDS[a.brand]) ? <BrandIcon brand={a.brand} /> : <SiteIcon domain={a.domain ?? ""} name={a.name} />}
          <span><b>{a.name}</b><em title={a.who ? `${a.who} · ${a.note}` : a.note}>{a.who ? <><s>{a.who}</s>{a.note}</> : a.note}</em></span>
          <u className={`mus-tag ${a.ok ? "is-ok" : "is-low"}`}><i />{a.ok ? "Working" : "Check it"}</u>
        </div>
      ))}</div>, "mus-fill mus-well");
    aside = box("Your apps", <>
      <div className="mus-facts is-two">
        <span><b>{fmtN((apps ?? []).length - badApps)}</b><em>working</em></span>
        <span className={badApps ? "is-warn" : ""}><b>{fmtN(badApps)}</b><em>to check</em></span>
      </div>
      <p className="mpv-hint">{badApps ? "Sign in again to the ones marked “Check it” so she can keep publishing and sending." : `Everything ${AGENT.name} needs is signed in.`}</p>
      <button type="button" className="mpv-b is-main mus-manage mus-foot" onClick={() => navigate("/settings", { state: { settingsView: "integrations" } })}>Manage in Settings › Integrations{I.arrow}</button>
    </>, "mus-fill");
  }

  return (
    <div className="mkx-page mkg gp mpv mus">
      <div className="mpv-shell" onMouseMove={light}>
        <nav className="mpv-card mpv-rail" aria-label="Usage">
          <div className={`mpv-sc ${live && usedP < 70 ? "is-all" : ""}`}>
            <div className="mpv-sc-h"><i>{I.gauge}</i>
              <span><b>{loading ? "Reading…" : live ? `${fmtPct(usedP)} of AI used` : ai && !ai.enabled ? "AI is off" : "No AI allowance"}</b><em>{live ? `This month · again on ${resetOn}` : `${AGENT.name}'s usage`}</em></span></div>
            <div className="mpv-sc-bar">{TABS.map((x, j) => (
              <button key={x.k} type="button" className={`is-${x.st[0] === "n" ? "ok" : x.st[0]}`} style={{ animationDelay: `${0.15 + j * 0.07}s` }} onClick={() => pick(x.k)} title={`${x.n} · ${x.st[1]}`} aria-label={`${x.n} · ${x.st[1]}`} />
            ))}</div>
          </div>
          <div className="mpv-nav">
            <s className="mpv-ind" aria-hidden="true" style={{ transform: `translateY(${curI * 54}px)` }} />
            {TABS.map((x) => (
              <button key={x.k} type="button" className={x.k === cur.k ? "is-on" : ""} onClick={() => pick(x.k)} aria-current={x.k === cur.k ? "page" : undefined}>
                <i>{x.ico}</i><span>{x.n}</span><u className={`is-${x.st[0]}`}>{x.st[1]}</u>
              </button>
            ))}
          </div>
          <p className="mpv-legal"><i>{I.lock}</i><span>Percentages only — your platform administrator sets the AI allowance.</span></p>
        </nav>
        <section className="mpv-card mpv-panel">
          <header>
            <i key={`i-${cur.k}`}>{cur.ico}</i>
            <span key={`t-${cur.k}`} className={dir > 0 ? "is-dn" : "is-up"}><b>{cur.t}</b><em>{cur.sub}</em></span>
          </header>
          <div className={`mpv-pb ${dir > 0 ? "is-dn" : "is-up"}`} key={`b-${cur.k}`}>
            <div className="mpv-split">
              <div className="mpv-main">{main}</div>
              <aside className="mpv-aside">{aside}</aside>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
