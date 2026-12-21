/* =====================================================================
   ENTERPRISE (2026-12-18): Base's src/base/pages/growth/campaigns/agent/MkProspect.tsx brought back here (imports adjusted, mg → mkg classes) — keep them the same.
   ENTERPRISE · Maya › Find people (2026-12-05, SQL 185).
   Maya finds people to write to, spending as few Lusha credits as possible:
     · Who to find — roles, countries, company sizes, sector words, competitors (the plan's ideal customer);
     · Target companies — found on the public web by the AI (companies only: websites, directories, trade fairs,
       competitors' public customer stories) or added by hand;
     · People — Lusha's prospecting PREVIEW (free): at the target companies, then by roles / countries / sizes / words;
       each scored 0–100 → A / B / C (role, seniority, work e-mail available and verified, country, target company);
     · Reveal (credits) — the best tiers first, within the plan's monthly budget, on its own every day / week, or
       chosen by hand; revealed people are imported into the CRM and the plan's list, ready for a series.
   The server side is the lusha function (prospect_run / prospect_reveal / prospect_due) and ai-gateway mk_prospect_web.
   ===================================================================== */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as RMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../api/supabase";
import Select from "../../../framework/Select";
import { NumInput } from "../../../framework/NumInput";
import { countryList } from "../contactProfile";
import { ColumnHead } from "../../../framework/ColumnHead";
import { applyView, emptyView, type FField, type FView } from "../../companies/CompaniesPage";
import { AGENT } from "./MkAgent";
import { MayaHead, MayaBack } from "./MayaHead";
import { peopleStatus, PHASE, type PersonStatus, aboutFilled, blankIcp, fmtAgo, loadAbout, loadSuggest, prospectSuggest, saveSuggest, type About, type IcpSuggest, fmtN, icpOf, lushaCredits, monthStartIso, prospectCompanies, prospectReveal, prospectStart, prospectWeb, isLive, nextRunAt, whenOf, hourText, DAYS, myTz, ROLE_IDEAS, SIZE_KEYS, srcStatus, type Account, type GrowWorld, type Icp, type Plan, type Prospect, type Run, type SrcState, useMayaNew } from "./grow";
import "./MkPeopleStatus.css";
import "./MkGrow.css";

const P = (d: ReactNode, s = 16) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  down: P(<path d="m6 9 6 6 6-6" />),
  trash: P(<><path d="M4 7h16M9 7V4.8h6V7M6.5 7l1 13h9l1-13" /><path d="M10 11v5.5M14 11v5.5" /></>),
  grid: P(<><rect x="4" y="4" width="7" height="7" rx="2" /><rect x="13" y="4" width="7" height="7" rx="2" /><rect x="4" y="13" width="7" height="7" rx="2" /><rect x="13" y="13" width="7" height="7" rx="2" /></>),
  rows: P(<><path d="M4 6h16M4 12h16M4 18h16" /></>),
  search: P(<><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>),
  people: P(<><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /><path d="M16 4.8a3 3 0 0 1 0 6M18 14.8c1.9.7 3 2.4 3 5.2" /></>),
  building: P(<><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M10 21v-3h4v3" /></>),
  globe: P(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" /></>),
  coin: P(<><ellipse cx="12" cy="7" rx="7" ry="3" /><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5" /></>),
  mail: P(<><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></>),
  check: P(<path d="M5 12.5l4.5 4.5L19 7.5" />), x: P(<path d="M18 6 6 18M6 6l12 12" />), plus: P(<path d="M12 5v14M5 12h14" />),
  spark: P(<><path d="M12 3l1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z" /></>),
  play: P(<path d="M8 5.5v13l10.5-6.5z" />), warn: P(<><path d="M12 4 2.5 20h19z" /><path d="M12 10v4.5M12 17.5h.01" /></>),
  link: P(<><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></>),
  loop: P(<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4" />),
  arrow: P(<path d="M5 12h14M13 6l6 6-6 6" />), back: P(<path d="M19 12H5M11 6l-6 6 6 6" />), up: P(<path d="M7 17 17 7M9 7h8v8" />),
  list: P(<><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></>),
  shield: P(<><path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z" /><path d="m8.5 12 2.5 2.5 4.5-4.5" /></>),
};
const stag = (i: number) => ({ ["--i" as string]: i }) as CSSProperties;
/** where a search can look (SQL 187) — people sources need a key in Settings › Integrations; company sources are free (the web one uses the AI) */
const SOURCES: { k: string; name: string; kind: "people" | "companies"; what: string; cost: string; tag: string; key?: "lusha" | "apollo" | "hunter" }[] = [
  { k: "lusha", name: "Lusha", kind: "people", what: "People by role, country and size", cost: "Free to look · 1 credit per e-mail", tag: "L", key: "lusha" },
  { k: "apollo", name: "Apollo", kind: "people", what: "People by role, country and size", cost: "Free to look · Apollo credits per e-mail", tag: "A", key: "apollo" },
  { k: "hunter", name: "Hunter", kind: "people", what: "E-mails of the people at your target companies", cost: "1 Hunter credit per company", tag: "H", key: "hunter" },
  { k: "web", name: "Maya on the web", kind: "companies", what: "Companies that fit, from websites, directories and fairs", cost: "Uses the AI", tag: "W" },
  { k: "wikidata", name: "Wikidata", kind: "companies", what: "Companies with website, sector and size", cost: "Free · public data", tag: "Wd" },
  { k: "gleif", name: "GLEIF register", kind: "companies", what: "Official register of companies (LEI)", cost: "Free · public data", tag: "G" },
];
/** a source's own icon (its site's favicon, as Lusha's in Integrations); its letters if the icon doesn't load */
const SRC_SITE: Record<string, string> = { lusha: "lusha.com", apollo: "apollo.io", hunter: "hunter.io", wikidata: "wikidata.org", gleif: "gleif.org" };
function SrcLogo({ k, size = "" }: { k: string; size?: "" | "sm" | "xs" }) {
  const [bad, setBad] = useState(0);
  const d = SRC_SITE[k];
  const imgs = d ? [`https://www.google.com/s2/favicons?domain=${d}&sz=128`, `https://icons.duckduckgo.com/ip3/${d}.ico`] : [];
  const x = SRC_BY[k];
  return (
    <i className={`gp-src-logo ${size ? `is-${size}` : ""} is-${k} ${bad < imgs.length ? "has-img" : ""}`} title={x?.name}>
      {bad < imgs.length ? <img src={imgs[bad]} alt="" loading="lazy" onError={() => setBad((n) => n + 1)} /> : x?.tag}
    </i>
  );
}
const SRC_BY = Object.fromEntries(SOURCES.map((x) => [x.k, x]));
const srcsOf = (p: Plan) => (Array.isArray(p.sources) && p.sources.length ? p.sources : ["lusha", "web"]);
const TIER_L = { A: "Best", B: "Good", C: "Others" } as const;
type Tab = "A" | "B" | "C" | "imported" | "all";
type Step = "who" | "where" | "companies" | "spend" | "people";
const SHOW = 150;

/* ---------- a box of chips ---------- */
function Chips({ values, onChange, placeholder, ideas }: { values: string[]; onChange: (v: string[]) => void; placeholder: string; ideas?: string[] }) {
  const [q, setQ] = useState("");
  const [focus, setFocus] = useState(false);
  const add = (v: string) => { const x = v.trim(); if (x && !values.some((y) => y.toLowerCase() === x.toLowerCase())) onChange([...values, x]); setQ(""); };
  const sug = (ideas ?? []).filter((x) => !values.some((y) => y.toLowerCase() === x.toLowerCase()) && (!q || x.toLowerCase().includes(q.toLowerCase()))).slice(0, 6);
  return (
    <div className="mkg-chips">
      <div className="mkg-chips-in">
        {values.map((v) => <span key={v}>{v}<button type="button" onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`Remove ${v}`}>{I.x}</button></span>)}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={values.length ? "" : placeholder}
          onKeyDown={(e) => { if ((e.key === "Enter" || e.key === ",") && q.trim()) { e.preventDefault(); add(q); } if (e.key === "Backspace" && !q && values.length) onChange(values.slice(0, -1)); }}
          onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); if (q.trim()) add(q); }} />
      </div>
      {focus && sug.length > 0 && <div className="mkg-sug">{sug.map((x) => <button key={x} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => add(x)}>{I.plus}{x}</button>)}</div>}
    </div>
  );
}

/* ================================================================== the page */
export default function MkProspect({ w }: { w: GrowWorld }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [pid, setPid] = useState<string | null>(null);
  const load = async () => {
    const { data, error } = await supabase.from("mk_prospect_plans").select("*").order("created_at");
    if (error) { setMissing(true); setPlans([]); return; }
    const xs = ((data ?? []) as any[]).map((p) => ({ ...p, icp: icpOf(p.icp) })) as Plan[];
    setPlans(xs); setPid((cur) => (cur && xs.some((p) => p.id === cur) ? cur : null));
  };
  useEffect(() => { void load(); }, []);
  const make = async () => {
    const { data, error } = await supabase.from("mk_prospect_plans").insert({ name: "New customers", icp: blankIcp(), cadence: "weekly", monthly_credits: 0, reveal_tiers: ["A"], per_run: 200, sources: ["lusha", "web"], find_companies: true }).select("*").single();
    if (error) { w.toast(error.message); return; }
    await load(); setPid((data as any).id);
  };
  useMayaNew("search", () => void make()); // "New search" in Maya's Actions menu
  const plan = plans?.find((p) => p.id === pid) ?? null;
  if (plans == null) return <div className="mkx-page mkg"><div className="mkg-wait"><span className="mkg-spin" />Opening Find people…</div></div>;
  if (missing) return <div className="mkx-page mkg"><p className="mkg-note">{I.warn}Find people needs <code>sql/185_mk_prospecting.sql</code> in Supabase.</p></div>;
  /** a search goes; its companies and runs go with it, the people it found stay (so nobody is paid for twice) */
  const drop = async (id: string) => {
    const { error } = await supabase.from("mk_prospect_plans").delete().eq("id", id);
    if (error) { w.toast(error.message); return; }
    w.toast("Search deleted — the people it found stay, so they're never paid for twice");
    await load();
  };
  /** on / off from the overview: on works out when it next looks (hour, days); off forgets it */
  const toggle = async (p: Plan) => {
    const on = p.status !== "active";
    if (on && !p.icp.titles.length && !p.icp.keywords.length) { w.toast("Say who to find first — open the search and add roles or sector words"); return; }
    const { error } = await supabase.from("mk_prospect_plans").update({ status: on ? "active" : "paused", next_run_at: on ? nextRunAt(p) : null, run_tz: p.run_tz || myTz(), updated_at: new Date().toISOString() }).eq("id", p.id);
    if (error) { w.toast(error.message); return; }
    w.toast(on ? (p.cadence === "manual" ? "On — it looks when you press Find" : `On — ${AGENT.name} looks by herself`) : "Paused");
    await load();
  };
  if (!plan && plans.length) return <Overview w={w} plans={plans} onOpen={setPid} onNew={() => void make()} onDelete={drop} onToggle={toggle} />;
  if (!plan) return (
    <div className="mkx-page mkg gp">
      <section className="gp-band is-intro" style={stag(0)}>
        <i className="gp-glow" aria-hidden="true" />
        <div className="gp-intro">
          <span className="gp-eyebrow">{I.search}{`${AGENT.name} · Find people`}</span>
          <h3>New people to write to, every week</h3>
          <p>Credits only for the best.</p>
          <button type="button" className="gp-go is-lime" onClick={() => void make()}><span>Set up who to find</span><i>{I.plus}</i></button>
        </div>
        <ol className="gp-how">
          {([[I.building, "Companies that fit", "web · free"], [I.people, "The right people there", "Lusha preview · free"], [I.shield, "Only the best cost credits", "A / B / C"], [I.loop, "Into the CRM and a series", "a list, ready"]] as const).map(([ico, t, d], k) => (
            <li key={k} style={stag(k + 1)}><i>{ico}</i><b>{t}</b><em>{d}</em><u>{k + 1}</u></li>
          ))}
        </ol>
      </section>
    </div>
  );
  return <PlanView key={plan.id} w={w} plan={plan} plans={plans} onPick={setPid} onNew={() => void make()} onChanged={load} onBack={() => { setPid(null); void load(); }} />;
}

/** the card under the pointer leans towards it a little, and a soft light follows (CSS reads --rx --ry --mx --my) */
function tilt(e: RMouseEvent<HTMLDivElement>) {
  const el = (e.target as HTMLElement).closest<HTMLElement>(".gp-card, .gp-kpi, .gp-plan");
  if (!el) return;
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  const k = el.classList.contains("gp-card") ? 1.2 : el.classList.contains("gp-plan") ? 4 : 6;
  el.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`); el.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
  el.style.setProperty("--rx", `${((0.5 - y) * k).toFixed(2)}deg`); el.style.setProperty("--ry", `${((x - 0.5) * k).toFixed(2)}deg`);
}

/* ================================================================== all the searches */
type PlanNums = { all: number; A: number; B: number; imported: number; used: number; last: Run | null };
function Overview({ w, plans, onOpen, onNew, onDelete, onToggle }: { w: GrowWorld; plans: Plan[]; onOpen: (id: string) => void; onNew: () => void; onDelete: (id: string) => Promise<void>; onToggle: (p: Plan) => Promise<void> }) {
  const [nums, setNums] = useState<Record<string, PlanNums>>({});
  /** a search that's running is read again every few seconds, so "Searching…" ends by itself */
  const [tick, setTick] = useState(0);
  const anyLive = Object.values(nums).some((n) => isLive(n.last));
  useEffect(() => { if (!anyLive) return; const id = window.setTimeout(() => setTick((t) => t + 1), 5000); return () => window.clearTimeout(id); }, [anyLive, nums]);
  const [flipping, setFlipping] = useState<string | null>(null);
  const tog = async (p: Plan) => { setFlipping(p.id); await onToggle(p); setFlipping(null); };
  /** delete asks once more: the first press arms it for a few seconds */
  const [arm, setArm] = useState<string | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const del = async (e: { stopPropagation: () => void }, id: string) => {
    e.stopPropagation();
    if (arm !== id) { setArm(id); window.setTimeout(() => setArm((x) => (x === id ? null : x)), 3500); return; }
    setGone(id); await onDelete(id); setGone(null); setArm(null);
  };
  const open = (id: string) => (e: { key?: string; preventDefault?: () => void }) => { if (!e.key || e.key === "Enter" || e.key === " ") { e.preventDefault?.(); onOpen(id); } };
  const delBtn = (p: Plan) => (
    <button type="button" className={`gp-del ${arm === p.id ? "is-armed" : ""}`} onClick={(e) => void del(e, p.id)} disabled={gone === p.id} title="Delete this search" aria-label="Delete this search">
      {gone === p.id ? <span className="mkg-spin is-sm" /> : I.trash}{arm === p.id && <span>Delete?</span>}
    </button>
  );
  useEffect(() => {
    let live = true;
    const c = async (id: string, f: (b: any) => any) => { const { count } = await f(supabase.from("mk_prospects").select("id", { count: "exact", head: true }).eq("plan_id", id)); return count ?? 0; };
    void Promise.all(plans.map(async (p) => {
      const [all, A, B, imported, spent, runs] = await Promise.all([
        c(p.id, (b) => b), c(p.id, (b) => b.eq("tier", "A").in("status", ["found", "revealed"])), c(p.id, (b) => b.eq("tier", "B").in("status", ["found", "revealed"])), c(p.id, (b) => b.eq("status", "imported")),
        supabase.from("mk_prospects").select("credits").eq("plan_id", p.id).gte("revealed_at", monthStartIso()).gt("credits", 0).limit(10000),
        supabase.from("mk_prospect_runs").select("*").eq("plan_id", p.id).order("started_at", { ascending: false }).limit(1),
      ]);
      return [p.id, { all, A, B, imported, used: (((spent as any).data ?? []) as any[]).reduce((s, x) => s + Number(x.credits || 0), 0), last: (((runs as any).data ?? []) as Run[])[0] ?? null }] as const;
    })).then((xs) => { if (live) setNums(Object.fromEntries(xs)); });
    return () => { live = false; };
  }, [plans, tick]);
  const tot = Object.values(nums).reduce((t, n) => ({ all: t.all + n.all, A: t.A + n.A, B: t.B + n.B, imported: t.imported + n.imported, used: t.used + n.used }), { all: 0, A: 0, B: 0, imported: 0, used: 0 });
  const on = plans.filter((p) => p.status === "active").length;
  const tools = (
    <div className="em-tools mkg-tools gp-tools">
      <button type="button" className="gp-newb" onClick={onNew} title="New search" aria-label="New search">{I.plus}</button>
    </div>
  );
  return (
    <div className="mkx-page mkg gp" onMouseMove={tilt}>
      {w.bar && createPortal(tools, w.bar)}
      <section className="gp-band is-ov" style={stag(0)}>
        <i className="gp-glow" aria-hidden="true" />
        <div className="gp-id">
          <span className="gp-eyebrow">{I.search}{`${AGENT.name} · Find people`}</span>
          <h3 className="gp-ov-t">Your searches</h3>
          <span className="gp-chip is-on"><i />{`${plans.length} searches · ${on} on`}</span>
        </div>
        <div className="gp-kpis">
          <Kpi i={1} label="Seen" v={tot.all} sub="all searches" />
          <Kpi i={2} label="Best (A)" v={tot.A} sub="to reveal first" lime />
          <Kpi i={3} label="Good (B)" v={tot.B} sub="next in line" />
          <Kpi i={4} label="Credits this month" v={tot.used} sub="revealed e-mails" />
          <Kpi i={5} label="Imported" v={tot.imported} sub="into the CRM" />
        </div>
      </section>
      <section className="gp-card gp-ovl" style={stag(1)}>
          <div className="gp-ovl-h">
            <span>Name</span><span>State</span><span>Sources</span><span>People found</span><span>Credits</span><span>Last search</span><span />
          </div>
          {plans.map((p) => {
            const n = nums[p.id];
            const who = [...p.icp.titles.slice(0, 2), ...p.icp.countries.slice(0, 1)].join(" · ") + (p.icp.titles.length > 2 ? ` +${p.icp.titles.length - 2}` : "");
            return (
              <div key={p.id} role="button" tabIndex={0} className={`gp-ovl-r is-${p.status}`} onClick={open(p.id)} onKeyDown={open(p.id)}>
                <span className="gp-ovl-name"><i className="gp-plan-ico">{I.people}</i><span><b>{p.name}</b><em>{who || "Say who to find"}</em></span></span>
                {(() => {
                  const wh = whenOf(p), live = isLive(n?.last), on = p.status === "active";
                  return (
                    <span className={`gp-ovl-run ${on ? "is-on" : ""}`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                      <button type="button" role="switch" aria-checked={on} className={`gp-swb ${on ? "is-on" : ""}`} onClick={() => void tog(p)} disabled={flipping === p.id}
                        title={on ? "On — click to pause" : "Off — click to switch on"} aria-label={on ? "Pause this search" : "Switch this search on"}><u /></button>
                      <span>
                        {live ? <b className="gp-live"><i className="mkg-spin is-sm" />Searching…</b> : <b>{on ? wh.what : p.status === "paused" ? "Paused" : "Off"}</b>}
                        <em>{wh.hour ? <>{(!on || live) && <i>{wh.what}</i>}{wh.days.map((x) => <i key={x}>{x}</i>)}<i>{wh.hour}</i></> : wh.what}</em>
                      </span>
                    </span>
                  );
                })()}
                <span className="gp-plan-src">{srcsOf(p).filter((k) => SRC_BY[k]).map((k) => <SrcLogo key={k} k={k} size="sm" />)}</span>
                <span className="gp-ovl-nums">
                  <span><b>{n ? fmtN(n.all) : "—"}</b><small>Seen</small></span>
                  <span className="is-a"><b>{n ? fmtN(n.A) : "—"}</b><small>Best</small></span>
                  <span><b>{n ? fmtN(n.B) : "—"}</b><small>Good</small></span>
                  <span><b>{n ? fmtN(n.imported) : "—"}</b><small>Imported</small></span>
                </span>
                <span className="gp-ovl-m"><b>{p.monthly_credits ? `${fmtN(n?.used ?? 0)} / ${fmtN(p.monthly_credits)}` : "0"}</b><small>{p.monthly_credits ? "this month" : "never spends"}</small></span>
                <span className="gp-ovl-m"><b>{n?.last ? fmtAgo(n.last.started_at) : "—"}</b><small>{n?.last ? `${fmtN(n.last.looked)} looked at` : "not run yet"}</small></span>
                <span className="gp-ovl-act">{delBtn(p)}<s>{I.up}</s></span>
              </div>
            );
          })}
      </section>
    </div>
  );
}

/* ================================================================== one plan */
/* ---------------------------------------------------------------------
   Maya suggests who to look for, from About your company (Settings › Your account, SQL 189).
   It always asks before using the AI; then the person ticks what goes into the search.
   --------------------------------------------------------------------- */
type SugKey = "titles" | "countries" | "sizes" | "keywords" | "competitors";
type CritKey = "titles" | "countries" | "keywords" | "competitors";
const CRITS: { k: CritKey; label: string; icon: "people" | "globe" | "spark" | "link"; show: number; empty: string; ph: string; help: string }[] = [
  { k: "titles", label: "Roles", icon: "people", show: 5, empty: "Add the job titles of the people you sell to", ph: "e.g. CFO, Finance Director", help: "Write a title and press Enter. In English and in the language of each country." },
  { k: "countries", label: "Countries", icon: "globe", show: 6, empty: "Add the countries to look in", ph: "e.g. Spain", help: "Where the companies are." },
  { k: "keywords", label: "Sector words", icon: "spark", show: 5, empty: "Optional — words for the sectors of your target companies", ph: "e.g. holding, retail group", help: "Optional. Words that describe your target companies (not your product)." },
  { k: "competitors", label: "Competitors", icon: "link", show: 4, empty: "Optional — their customers are good targets", ph: "e.g. competitor.com", help: "Optional. Their websites — Maya looks at their public customer stories." },
];
const SUG_GROUPS: { k: SugKey; label: string }[] = [
  { k: "titles", label: "Roles" }, { k: "countries", label: "Countries" }, { k: "sizes", label: "Company size" },
  { k: "keywords", label: "Sector words" }, { k: "competitors", label: "Competitors" },
];
function Suggest({ w, icp, fresh, onAdd }: { w: GrowWorld; icp: Icp; fresh: boolean; onAdd: (p: Partial<Icp>) => void }) {
  const [about, setAbout] = useState<About | null | undefined>(undefined);
  const [saved, setSaved] = useState<{ data: IcpSuggest; at: string } | null | undefined>(undefined);
  const [st, setSt] = useState<"idle" | "ask" | "busy" | "pick" | "err">("idle");
  const [sug, setSug] = useState<IcpSuggest | null>(null);
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState<string | null>(null);
  const has = (k: SugKey, v: string) => (icp[k] as string[]).some((x) => x.toLowerCase() === v.toLowerCase());
  const show = (r: IcpSuggest) => {
    setSug(r);
    const p: Record<string, boolean> = {};
    for (const g of SUG_GROUPS) for (const v of r[g.k] ?? []) if (!has(g.k, v)) p[`${g.k}|${v}`] = true;
    setPick(p); setSt("pick");
  };
  useEffect(() => {
    void Promise.all([loadAbout(), loadSuggest()]).then(([a, s0]) => {
      setAbout(a); setSaved(s0);
      // a search that has never run: the kept proposal straight away (no AI); none kept yet → ask
      if (fresh && aboutFilled(a)) { if (s0) show(s0.data); else setSt("ask"); }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const go = async () => {
    if (!about) return;
    setSt("busy"); setErr(null);
    const r = await prospectSuggest(about, icp, w.me.company);
    if (r.error) { setErr(r.error); setSt("err"); return; }
    void saveSuggest(r); setSaved({ data: r, at: new Date().toISOString() });
    show(r);
  };
  const chosen = Object.entries(pick).filter(([, on]) => on).map(([k]) => k);
  const add = () => {
    const p: Partial<Icp> = {};
    for (const g of SUG_GROUPS) {
      const xs = chosen.filter((k) => k.startsWith(`${g.k}|`)).map((k) => k.slice(g.k.length + 1));
      if (xs.length) (p as Record<string, string[]>)[g.k] = [...(icp[g.k] as string[]), ...xs.filter((v) => !has(g.k, v))];
    }
    onAdd(p);
    w.toast(`${chosen.length} added to who to find — check them and go on`);
    setSt("idle"); setSug(null);
  };
  // closes when clicking outside the panel (not while Maya works)
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (st === "idle" || st === "busy") return;
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setSt("idle"); };
    document.addEventListener("pointerdown", off);
    return () => document.removeEventListener("pointerdown", off);
  }, [st]);
  if (about === undefined || saved === undefined) return null;
  const when = saved ? new Date(saved.at).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "";
  const stale = !!saved && !!about?.updated_at && about.updated_at > saved.at;
  const filled = aboutFilled(about);
  const [noAbout, setNoAbout] = [st === "err" && err === "no_about", () => { setErr("no_about"); setSt("err"); }];
  return (
    <div className="gp-sugpop" ref={box}>
      <button type="button" className={`gp-sugbtn ${st !== "idle" ? "is-on" : ""}`} onClick={() => { if (st !== "idle") { setSt("idle"); return; } if (!filled) { setNoAbout(); return; } if (saved) show(saved.data); else setSt("ask"); }}
        title={saved ? (stale ? `${AGENT.name}'s proposal from ${when} — About your company changed since` : `${AGENT.name}'s proposal from ${when}`) : `${AGENT.name} proposes roles, countries, sizes, sector words and competitors from About your company`}>
        <i className="gp-sug-av">M</i><span>{saved ? "Maya's proposal" : "Suggest"}</span>{st === "busy" && <span className="mkg-spin is-sm" />}
      </button>
      {st !== "idle" && (
        <div className={`gp-sug is-pop is-${st}`}>
          <div className="gp-sug-h">
            <span className="gp-sug-t">
              {noAbout && <><b>{`${AGENT.name} needs to know your company first`}</b><em>Settings › Your account › About your company.</em></>}
              {st === "ask" && <><b>{`Shall ${AGENT.name} fill in who to look for?`}</b><em>She reads About your company and proposes roles, countries, sizes, sector words and competitors. It uses a little of this month's AI — you choose what goes in.</em></>}
              {st === "busy" && <><b>{`${AGENT.name} is reading about your company…`}</b><em>And checking your competitors on the web — about half a minute.</em></>}
              {st === "pick" && <><b>{saved && sug === saved.data ? `${AGENT.name}'s proposal · ${when}` : `${AGENT.name}'s proposal`}</b><em>{stale && saved && sug === saved.data ? "About your company changed since — ask again for a fresh one." : sug?.why || "Untick what doesn't fit, then add the rest."}</em></>}
              {st === "err" && !noAbout && <><b>{`${AGENT.name} couldn't do it this time`}</b><em>{err}</em></>}
            </span>
            {noAbout && <a className="gp-sug-b is-ghost" href="/settings">Open settings</a>}
            {st === "ask" && <><button type="button" className="gp-sug-b is-ghost" onClick={() => setSt("idle")}>Not now</button><button type="button" className="gp-sug-b" onClick={() => void go()}>{I.spark}Yes, suggest</button></>}
            {st === "busy" && <span className="mkg-spin" />}
            {st === "err" && !noAbout && <button type="button" className="gp-sug-b" onClick={() => void go()}>Try again</button>}
            {st === "pick" && <button type="button" className="gp-sug-b is-ghost" onClick={() => setSt("ask")}>Ask again</button>}
          </div>
          {st === "pick" && sug && (
            <>
              <div className="gp-sug-g">
                {SUG_GROUPS.filter((g) => (sug[g.k] ?? []).length).map((g) => (
                  <div key={g.k} className={`gp-sug-row is-${g.k}`}>
                    <small>{g.label}</small>
                    <div className="gp-sug-chips">
                      {(sug[g.k] ?? []).map((v) => {
                        const id = `${g.k}|${v}`, inn = has(g.k, v), on = !!pick[id];
                        return (
                          <button key={id} type="button" disabled={inn} aria-pressed={on || inn} className={`gp-sug-c ${on ? "is-on" : ""} ${inn ? "is-in" : ""}`}
                            onClick={() => setPick((p) => ({ ...p, [id]: !p[id] }))} title={inn ? "Already in the search" : undefined}>
                            {(on || inn) && I.check}{v}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              <footer className="gp-sug-f">
                <button type="button" className="gp-sug-b is-ghost" onClick={() => setSt("idle")}>Close</button>
                <span className="mkg-grow" />
                <button type="button" className="gp-sug-b is-ghost" onClick={() => setPick(Object.fromEntries(Object.keys(pick).map((k) => [k, !chosen.length])))}>{chosen.length ? "Untick all" : "Tick all"}</button>
                <button type="button" className="gp-sug-b" disabled={!chosen.length} onClick={add}>{I.check}{chosen.length ? `Add ${chosen.length}` : "All already in"}</button>
              </footer>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function PlanView({ w, plan, onNew, onChanged, onBack }: { w: GrowWorld; plan: Plan; plans: Plan[]; onPick: (id: string) => void; onNew: () => void; onChanged: () => Promise<void>; onBack: () => void }) {
  const [d, setD] = useState<Plan>(plan);
  const [busy, setBusy] = useState<null | "save" | "find" | "reveal" | "web" | "on" | "auto">(null);
  const [err, setErr] = useState<string | null>(null);
  const [accs, setAccs] = useState<Account[]>([]);
  // which source found each company (Maya web, Wikidata, GLEIF…): shown next to the person's own source
  const coSrc = useMemo(() => new Map(accs.filter((a) => a.domain).map((a) => [a.domain!.toLowerCase(), a.source as string])), [accs]);
  const [runs, setRuns] = useState<Run[]>([]);
  /** every person of the plan (paged in from the server); tabs, search and the column headers filter them here */
  const [all, setAll] = useState<Prospect[] | null>(null);
  /** where each imported person is in Maya's campaigns (SQL 214): e-mails sent, no reply to 2, talking, demo… */
  const [pst, setPst] = useState<Map<string, PersonStatus>>(new Map());
  useEffect(() => {
    const ids = (all ?? []).map((r) => r.contact_id).filter((x): x is string => !!x);
    if (!ids.length) { setPst(new Map()); return; }
    let live = true;
    void peopleStatus(ids).then((m) => { if (live) setPst(m); });
    return () => { live = false; };
  }, [all]);
  const [fv, setFv] = useState<FView>(() => emptyView([]));
  const [lim, setLim] = useState(SHOW);
  const [tab, setTab] = useState<Tab>("A");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [used, setUsed] = useState(0);
  const [credits, setCredits] = useState<{ remaining: number } | null | undefined>(undefined);
  const [addDom, setAddDom] = useState("");
  const [conn, setConn] = useState<Partial<SrcState> | null>(null);
  useEffect(() => { void srcStatus().then((r) => setConn(r.error ? null : r)); }, []);
  const [step, setStep] = useState<Step>(() => (plan.last_run_at ? "people" : "who"));
  const dirty = JSON.stringify({ ...d, last_run_at: 0, next_run_at: 0, last_error: 0 }) !== JSON.stringify({ ...plan, last_run_at: 0, next_run_at: 0, last_error: 0 });
  const set = (p: Partial<Plan>) => setD((x) => ({ ...x, ...p }));
  const setI = (p: Partial<Icp>) => setD((x) => ({ ...x, icp: { ...x.icp, ...p } }));
  const [coAsk, setCoAsk] = useState(false);

  const loadSide = async () => {
    const [a, r, sp] = await Promise.all([
      supabase.from("mk_prospect_accounts").select("*").eq("plan_id", plan.id).order("created_at", { ascending: false }).limit(500),
      supabase.from("mk_prospect_runs").select("*").eq("plan_id", plan.id).order("started_at", { ascending: false }).limit(6),
      supabase.from("mk_prospects").select("credits").eq("plan_id", plan.id).gte("revealed_at", monthStartIso()).gt("credits", 0).limit(10000),
    ]);
    setAccs((a.data ?? []) as Account[]); setRuns((r.data ?? []) as Run[]);
    setUsed(((sp.data ?? []) as any[]).reduce((s, x) => s + Number(x.credits || 0), 0));
    const c = async (f: (b: any) => any) => { const { count } = await f(supabase.from("mk_prospects").select("id", { count: "exact", head: true }).eq("plan_id", plan.id)); return count ?? 0; };
    const [A, B, C, imp, all, inCrm] = await Promise.all([
      c((b) => b.eq("tier", "A").in("status", ["found", "revealed"])), c((b) => b.eq("tier", "B").in("status", ["found", "revealed"])), c((b) => b.eq("tier", "C").in("status", ["found", "revealed"])),
      c((b) => b.eq("status", "imported")), c((b) => b), c((b) => b.eq("status", "in_crm")),
    ]);
    setCounts({ A, B, C, imported: imp, all, in_crm: inCrm });
  };
  const loadRows = async () => {
    const got: Prospect[] = [];
    for (let from = 0; from < 50000; from += 1000) {
      const { data, error } = await supabase.from("mk_prospects").select("*").eq("plan_id", plan.id).order("score", { ascending: false }).order("found_at", { ascending: false }).range(from, from + 999);
      if (error) break;
      const xs = (data ?? []) as Prospect[];
      got.push(...xs);
      if (xs.length < 1000) break;
    }
    setAll(got); setSel(new Set());
  };
  useEffect(() => { void loadSide(); void lushaCredits().then((r) => setCredits(r.connected === false ? null : r.credits ?? null)); }, [plan.id]);
  useEffect(() => { void loadRows(); }, [plan.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // the plan's run fields (last run, next run, last error) follow the server; what's being edited stays
  useEffect(() => { setD((x) => ({ ...x, last_error: plan.last_error, last_run_at: plan.last_run_at, next_run_at: plan.next_run_at, status: plan.status })); }, [plan.last_error, plan.last_run_at, plan.next_run_at, plan.status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setLim(SHOW); }, [tab, q, fv]);

  const save = async (extra?: Partial<Plan>): Promise<boolean> => {
    setErr(null);
    const x = { ...d, ...(extra ?? {}) };
    const status = x.status;
    const tz = x.run_tz || myTz();
    const next = status === "active" ? nextRunAt({ ...x, run_tz: tz }) : null;
    const { error } = await supabase.from("mk_prospect_plans").update({
      name: x.name.trim() || "Prospecting", status, icp: x.icp, sources: srcsOf(x), find_companies: x.find_companies !== false, monthly_credits: Math.max(0, Math.round(x.monthly_credits || 0)), reveal_tiers: x.reveal_tiers.length ? x.reveal_tiers : ["A"],
      per_run: Math.max(1, Math.min(2000, Math.round(x.per_run || 200))), cadence: x.cadence, list_id: x.list_id, next_run_at: next, updated_at: new Date().toISOString(),
      run_hour: Math.max(0, Math.min(23, Math.round(x.run_hour ?? 8))), run_days: x.run_days?.length ? x.run_days : [1], run_tz: tz,
    }).eq("id", plan.id);
    if (error) { setErr(error.message); return false; }
    await onChanged();
    return true;
  };
  /** the name saves itself when you leave the field (or press Enter); empty goes back to the old one */
  const esc = useRef(false);
  const saveName = async () => {
    if (esc.current) { esc.current = false; return; }
    const nm = d.name.trim();
    if (!nm) { set({ name: plan.name }); return; }
    if (nm === plan.name) { if (nm !== d.name) set({ name: nm }); return; }
    const { error } = await supabase.from("mk_prospect_plans").update({ name: nm, updated_at: new Date().toISOString() }).eq("id", plan.id);
    if (error) { setErr(error.message); return; }
    set({ name: nm }); await onChanged(); w.toast("Renamed");
  };
  /** back to all searches keeps what was changed here */
  const goBack = async () => {
    if (dirty && !(await save())) return;
    onBack();
  };
  const doSave = async () => { setBusy("save"); const ok = await save(); setBusy(null); if (ok) w.toast("Saved"); };
  const flip = async () => {
    const on = d.status !== "active";
    if (on && !d.icp.titles.length && !d.icp.keywords.length && !accs.length) { setErr("Say who to find first — roles, sector words or target companies."); return; }
    const was = d.status;
    set({ status: on ? "active" : "paused" });   // the switch moves at once; back if the save fails
    setBusy("on"); const ok = await save({ status: on ? "active" : "paused" }); setBusy(null);
    if (!ok) set({ status: was });
    if (ok) w.toast(on ? `On — ${AGENT.name} looks ${d.cadence === "daily" ? "every day" : d.cadence === "weekly" ? "every week" : "when you ask"}${d.monthly_credits ? `, up to ${fmtN(d.monthly_credits)} credits a month` : ", without spending credits"}` : "Paused");
  };
  /* Find: the whole search (companies that fit — Maya on the web, Wikidata, GLEIF, Hunter — then their people) runs on the
     server and goes on if you leave; this page and the overview read its run until it ends */
  const [watch, setWatch] = useState<number | null>(null);
  const live = isLive(runs[0]);
  const searching = live || watch != null;
  const wasLive = useRef(false);
  const ended = (r: Run | null | undefined, mine: boolean) => {
    if (r?.status === "failed" && r.error) setErr(r.error);
    else if (r) w.toast(`Looked at ${fmtN(r.looked)} people · ${fmtN(r.fresh)} new · ${fmtN(r.tier_a)} best · no credits used`);
    void Promise.all([loadSide(), loadRows(), onChanged()]);
    if (mine) { setTab("A"); setStep("people"); }
  };
  useEffect(() => {
    const r = runs[0];
    if (live) wasLive.current = true;
    const mine = watch != null && !!r && new Date(r.started_at).getTime() >= watch - 15_000;
    if (r && !live && (wasLive.current || mine)) {
      wasLive.current = false; setWatch(null); setBusy((b) => (b === "find" ? null : b));
      ended(r, mine); return;
    }
    if (!searching) return;
    if (watch != null && !live && Date.now() - watch > 45_000) { setWatch(null); setBusy((b) => (b === "find" ? null : b)); return; }
    const id = window.setTimeout(() => void loadSide(), 4000);
    return () => window.clearTimeout(id);
  }, [runs, watch]); // eslint-disable-line react-hooks/exhaustive-deps
  const find = async () => {
    if (dirty && !(await save())) return;
    setErr(null); setBusy("find");
    const r = await prospectStart(plan.id);
    if (r.error) { setBusy(null); setErr(r.error); return; }
    if (!r.started && !r.running) { setBusy(null); ended(r.run, true); return; }   // a server without background work: it already finished
    setWatch(Date.now());
    w.toast(r.running ? "Already searching — it goes on even if you leave" : `${AGENT.name} is searching — you can leave, it goes on`);
    await loadSide();
  };
  const revealSel = async () => {
    const ids = [...sel]; const n = (all ?? []).filter((x) => sel.has(x.id) && x.status === "found").length;
    if (!ids.length) return;
    if (n && !window.confirm(`Reveal and import ${fmtN(ids.length)} people? Revealing ${fmtN(n)} e-mail${n === 1 ? "" : "s"} uses about ${fmtN(n)} Lusha credit${n === 1 ? "" : "s"}.`)) return;
    setBusy("reveal"); setErr(null);
    const r = await prospectReveal(plan.id, ids);
    setBusy(null);
    if (r.error) { setErr(r.error); return; }
    w.toast(`Revealed ${fmtN(r.revealed ?? 0)} · imported ${fmtN(r.imported ?? 0)}`);
    await loadSide(); await loadRows(); w.reload();
  };
  const skipSel = async () => {
    const ids = [...sel]; if (!ids.length) return;
    await supabase.from("mk_prospects").update({ status: "skipped" }).in("id", ids);
    await loadSide(); await loadRows();
  };
  const webFind = async (auto = false) => {
    if (!auto && dirty && !(await save())) return;
    const ss = auto ? ["web"] : srcsOf(d);
    const others = ss.some((x) => x === "wikidata" || x === "gleif" || x === "hunter");
    if (!ss.includes("web") && !others) { setErr("Pick a company source in Who to find (Maya on the web, Wikidata, GLEIF or Hunter)."); return; }
    if (!auto) { setBusy("web"); setErr(null); }
    const oP = others && !auto ? prospectCompanies(plan.id) : Promise.resolve(null);
    if (!ss.includes("web")) {
      const o = await oP; setBusy(null);
      if (o?.error) { setErr(o.error); return; }
      const by = Object.entries(o?.by ?? {}).filter(([, n]) => n > 0).map(([k, n]) => `${SRC_BY[k]?.name ?? k} ${n}`).join(" · ");
      w.toast(o?.added ? `${fmtN(o.added)} companies added · ${by}` : "Nothing new this time — try other sector words or competitors");
      if (o?.errors?.length) setErr(o.errors.join(" · "));
      await loadSide(); return;
    }
    const [r, o] = await Promise.all([prospectWeb(d.icp, accs.map((a) => a.domain ?? "").filter(Boolean), w.me.company), oP]);
    if (o?.errors?.length) setErr(o.errors.join(" · "));
    if (o?.added) w.toast(`${fmtN(o.added)} companies added from ${Object.entries(o.by ?? {}).filter(([, n]) => n > 0).map(([k]) => SRC_BY[k]?.name ?? k).join(", ")}`);
    if (r.error && auto) { await loadSide(); return; } // the people search goes on anyway
    if (r.error) { setBusy(null); await loadSide(); setErr(r.code === "ai_off" ? "The AI is switched off for your company — a platform administrator switches it on in Superadmin › AI. You can still add companies by hand." : r.error); return; }
    const have = new Set(accs.map((a) => (a.domain ?? "").toLowerCase()));
    const add = (r.accounts ?? []).filter((a) => a.domain && !have.has(a.domain.toLowerCase())).map((a) => ({ ...a, plan_id: plan.id, source: "web", status: "target" }));
    if (add.length) { const { error } = await supabase.from("mk_prospect_accounts").insert(add); if (error && !auto) setErr(error.message); }
    if (auto) { if (add.length) w.toast(`${AGENT.name} found ${add.length} compan${add.length === 1 ? "y" : "ies"} that fit — now their people`); await loadSide(); return; }
    setBusy(null);
    w.toast(add.length ? `${AGENT.name} found ${add.length} compan${add.length === 1 ? "y" : "ies"} that fit${r.web === false ? " (from her own knowledge — web search is off for this AI key)" : ""}` : "Nothing new this time — try other sector words or competitors");
    await loadSide();
  };
  const addAccount = async () => {
    const dom = addDom.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#\s]/)[0];
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dom)) { setErr("Type the company's website, e.g. acme.es"); return; }
    const { error } = await supabase.from("mk_prospect_accounts").insert({ plan_id: plan.id, name: dom.split(".")[0].replace(/^\w/, (c) => c.toUpperCase()), domain: dom, source: "manual", status: "target", verified: true });
    if (error) { setErr(/duplicate|unique/i.test(error.message) ? "That company is already a target." : error.message); return; }
    setAddDom(""); await loadSide();
  };
  const dropAccount = async (a: Account) => { await supabase.from("mk_prospect_accounts").update({ status: a.status === "target" ? "excluded" : "target" }).eq("id", a.id); await loadSide(); };

  const left = Math.max(0, d.monthly_credits - used);
  const targets = accs.filter((a) => a.status === "target");
  const lastRun = runs[0];
  const countryNames = useMemo(() => countryList().map((c) => c.en), []);
  const listOpts = w.lists.filter((l) => l.kind === "static" && l.entity === "contacts");
  /* the list: tab → search → the column headers' filters and sort */
  const mailOf = (r: Prospect) => (r.status === "imported" ? "Imported" : r.email ? "Revealed" : r.status === "no_data" ? "No e-mail" : r.status === "in_crm" ? "Already in the CRM" : r.has_email ? (r.email_verified ? "Verified · hidden" : "Available · hidden") : "None");
  const uq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }));
  const base = all ?? [];
  const PF: Record<string, FField<Prospect>> = useMemo(() => ({
    name: { key: "name", label: "Name", group: "", type: "text", get: (r) => [r.first_name, r.last_name].filter(Boolean).join(" "), sort: (r) => `${r.first_name ?? ""} ${r.last_name ?? ""}`.toLowerCase() },
    title: { key: "title", label: "Role", group: "", type: "text", get: (r) => r.title ?? "" },
    seniority: { key: "seniority", label: "Seniority", group: "", type: "select", get: (r) => r.seniority ?? null, options: () => uq(base.map((r) => r.seniority)) },
    company: { key: "company", label: "Company", group: "", type: "text", get: (r) => `${r.company_name ?? ""} ${r.company_domain ?? ""}`.trim(), sort: (r) => (r.company_name || r.company_domain || "").toLowerCase() },
    country: { key: "country", label: "Country", group: "", type: "select", get: (r) => r.country ?? null, options: () => uq(base.map((r) => r.country)) },
    industry: { key: "industry", label: "Sector", group: "", type: "select", get: (r) => r.company_industry ?? null, options: () => uq(base.map((r) => r.company_industry)) },
    score: { key: "score", label: "Score", group: "", type: "number", get: (r) => r.score },
    source: { key: "source", label: "Source", group: "", type: "select", get: (r) => SRC_BY[(r as any).source]?.name ?? (r as any).source ?? null, options: () => uq(base.map((r) => SRC_BY[(r as any).source]?.name ?? (r as any).source)) },
    tier: { key: "tier", label: "Tier", group: "", type: "select", get: (r) => r.tier, options: () => [{ value: "A", label: "A" }, { value: "B", label: "B" }, { value: "C", label: "C" }] },
    reasons: { key: "reasons", label: "Why", group: "", type: "multi", get: (r) => r.reasons ?? [], options: () => uq(base.flatMap((r) => r.reasons ?? [])) },
    email: { key: "email", label: "E-mail", group: "", type: "select", get: mailOf, options: () => uq(base.map(mailOf)) },
    found: { key: "found", label: "Found", group: "", type: "date", get: (r) => r.found_at ?? null },
    outreach: { key: "outreach", label: "Outreach", group: "", type: "select", get: (r) => (r.contact_id && pst.get(r.contact_id) ? PHASE[pst.get(r.contact_id)!.state].label : r.status === "imported" ? PHASE.new.label : null), options: () => Object.values(PHASE).map((x) => ({ value: x.label, label: x.label })) },
  }), [all, pst]); // eslint-disable-line react-hooks/exhaustive-deps
  const inTab = (r: Prospect, t: Tab) => (t === "all" ? true : t === "imported" ? r.status === "imported" : r.tier === t && (r.status === "found" || r.status === "revealed"));
  const tabN = (t: Tab) => base.filter((r) => inTab(r, t)).length;
  const nq = q.trim().toLowerCase();
  const shownAll = applyView(base.filter((r) => inTab(r, tab) && (!nq || [r.first_name, r.last_name, r.title, r.company_name, r.company_domain].some((v) => (v ?? "").toLowerCase().includes(nq)))), Object.values(PF), fv);
  const rows = shownAll.slice(0, lim);
  const allSel = rows.length > 0 && rows.every((r) => sel.has(r.id));
  const head = (label: string, keys: string[], cls = "") => <span className={cls}><ColumnHead label={label} view={fv} onView={setFv} rows={base} fields={keys.map((k) => PF[k])} /></span>;

  const isOn = d.status === "active";
  const wh = whenOf(d);
  /** how many in each tab: from the people loaded here when they are, else the server's counts */
  const cn = (t: Tab) => (all ? tabN(t) : counts[t] ?? 0);
  const srcN0 = srcsOf(d).filter((k) => SRC_BY[k]).length;
  /* the header (2026-12-16, MayaHead): the search's tile, its name (saves when you leave it), how it is and on / off, then Save and New */
  const tools = (
    <MayaHead ico={I.search} name={d.name} onName={(v) => set({ name: v })} onNameBlur={() => void saveName()} placeholder="Search name"
      onNameKey={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { esc.current = true; set({ name: plan.name }); (e.target as HTMLInputElement).blur(); } }}
      tone={searching ? "busy" : isOn ? "on" : d.status === "paused" ? "paused" : dirty ? "draft" : "off"}
      status={searching ? "Searching…" : isOn ? wh.what : d.status === "paused" ? "Paused" : dirty ? "Draft · not saved yet" : "Off"}
      sub={[d.icp.titles.slice(0, 2).join(", "), srcN0 ? (srcN0 === 1 ? "1 source" : `${srcN0} sources`) : ""].filter(Boolean).join(" · ") || undefined}
      toggle={{ on: isOn, label: isOn ? "On" : d.status === "paused" ? "Paused" : "Switch it on", onClick: () => void flip(), disabled: busy === "on" || busy === "save" }}
      actions={<>
        {(dirty || busy === "save") && <button type="button" className="mkg-btn" onClick={() => void doSave()} disabled={!!busy}>{busy === "save" ? "Saving…" : "Save"}</button>}
        <button type="button" className="gp-newb" onClick={onNew} title="New search" aria-label="New search">{I.plus}</button>
      </>} />
  );
  const sw = (on: boolean) => <span className={`gp-swb ${on ? "is-on" : ""}`}><u /></span>;
  const srcN = srcsOf(d).filter((k) => SRC_BY[k]).length;
  const offSrc = srcsOf(d).some((k) => SRC_BY[k]?.key && conn && !(SRC_BY[k].key === "lusha" ? conn.lusha : (conn as any)[SRC_BY[k].key!]?.connected));
  /* the four steps you set (the people are what comes out of them) */
  const STEPS: { k: Step; n: number; label: string; sub: string; done: boolean; q: string; ico: ReactNode }[] = [
    { k: "who", n: 1, label: "Who to find", sub: d.icp.titles.length || d.icp.keywords.length ? `${d.icp.titles.length} roles · ${d.icp.countries.length} countries` : "Roles, countries, size", done: d.icp.titles.length > 0 || d.icp.keywords.length > 0, q: `Who should ${AGENT.name} find?`, ico: I.people },
    { k: "where", n: 2, label: "Where she looks", sub: srcN ? (srcN === 1 ? "1 source" : `${srcN} sources`) : "Pick the sources", done: srcN > 0, q: "Where does she look?", ico: I.globe },
    { k: "companies", n: 3, label: "Companies", sub: d.find_companies !== false ? (targets.length ? `Automatic · ${fmtN(targets.length)} targets` : "Automatic") : targets.length ? `${fmtN(targets.length)} targets` : "optional", done: targets.length > 0 || d.find_companies !== false, q: "Which companies?", ico: I.building },
    { k: "spend", n: 4, label: "Credits and rhythm", sub: `${d.monthly_credits ? `${fmtN(d.monthly_credits)} a month` : "budget 0 · free"}`, done: true, q: "How much and how often?", ico: I.coin },
  ];
  const cur = STEPS.findIndex((x) => x.k === step);
  const alerts = (
    <>
      {err && <p className="gp-src-note is-slim gc-note">{I.warn}<span>{err}</span><button type="button" className="mcv-x" onClick={() => setErr(null)} aria-label="Close">{I.x}</button></p>}
      {d.last_error && !err && !(credits && /lusha isn.t connected/i.test(d.last_error)) && <p className="gp-src-note is-slim gc-note">{I.warn}<span>{`Last run: ${d.last_error}`}</span><button type="button" className="mcv-x" onClick={() => set({ last_error: null })} aria-label="Close">{I.x}</button></p>}
    </>
  );
  const tierBars: [string, number][] = [["Best", cn("A")], ["Good", cn("B")], ["Others", cn("C")], ["Imported", cn("imported")]];
  const barMax = Math.max(1, ...tierBars.map((x) => x[1]));

  return (
    <div className={`mkx-page mkg gp is-steps mcv mcv-fp is-a ${step === "people" ? "is-people" : `is-p-${step}`}`}>
      {w.bar && createPortal(tools, w.bar)}
      {/* the rail: the search, its four steps with what you chose, then the people it found, find now and on / off */}
      <aside className="mcv-rail2" style={stag(0)}>
        <MayaBack label="All searches" onClick={() => void goBack()} ico={I.back} />
        <nav className="mcv-rsteps" aria-label="Steps">
          {STEPS.map((x) => (
            <button key={x.k} type="button" className={`mcv-rs ${x.k === step ? "is-on" : ""} ${x.done ? "is-done" : ""}`} onClick={() => setStep(x.k)} aria-current={x.k === step ? "step" : undefined}>
              <i>{x.done && x.k !== step ? I.check : x.n}</i><span><b>{x.label}</b><em>{x.sub}</em></span>
            </button>
          ))}
          <span className="mcv-rsep" aria-hidden="true" />
          <button type="button" className={`mcv-rs is-mails ${step === "people" ? "is-on" : ""}`} onClick={() => setStep("people")} aria-current={step === "people" ? "page" : undefined}>
            <i>{I.rows}</i><span><b>People</b><em>{cn("all") ? `${fmtN(cn("all"))} seen · ${fmtN(cn("A"))} best` : "Not looked yet"}</em></span>
          </button>
        </nav>
        <div className="mcv-rfoot">
          <button type="button" className="mcv-rfind" onClick={() => void find()} disabled={!!busy || searching} title={searching ? "Searching… it goes on even if you leave" : "Find people now · free"}>
            <i>{searching ? <span className="mkg-spin is-sm" /> : I.search}</i><b>{searching ? "Searching…" : "Find people now"}</b>
          </button>
        </div>
      </aside>

      {cur >= 0 && (
        <>
          {/* the step: one question and its answer */}
          <main className="mcv-main" key={step} style={stag(1)}>
            <header className="mcv-mh">
              <i className="mcv-mico">{STEPS[cur].ico}</i>
              <h1 className="mcv-q">{STEPS[cur].q}</h1>
              {step === "who" && <Suggest w={w} icp={d.icp} fresh={!plan.last_run_at} onAdd={(p) => setI(p)} />}
              <span className="mcv-prog" aria-hidden="true">{STEPS.map((x, k) => <s key={x.k} className={k === cur ? "is-on" : x.done ? "is-done" : ""} />)}</span>
            </header>
            {alerts}
            <div className={`mcv-stepb is-p-${step}`}>
              {step === "who" && (
                <div className="mcv-sendx is-one mcv-wide"><div className="mcv-sets">
                  {CRITS.map((c) => (
                    <Row key={c.k} ico={I[c.icon]} label={c.label} hint={c.help}>
                      <Chips values={d.icp[c.k] as string[]} onChange={(v) => setI({ [c.k]: v } as Partial<Icp>)} placeholder={c.ph} ideas={c.k === "titles" ? ROLE_IDEAS : c.k === "countries" ? countryNames : undefined} />
                    </Row>
                  ))}
                  <Row ico={I.building} label="Company size" hint={d.icp.sizes.length ? "Employees" : "Employees · none chosen = any size"}>
                    <div className="mcv-pills" role="group" aria-label="Company size">
                      {SIZE_KEYS.map((k) => { const on = d.icp.sizes.includes(k); return <button key={k} type="button" aria-pressed={on} className={on ? "is-on" : ""} onClick={() => setI({ sizes: on ? d.icp.sizes.filter((x) => x !== k) : [...d.icp.sizes, k] })}>{k}</button>; })}
                    </div>
                  </Row>
                </div></div>
              )}

              {step === "where" && (
                <>
                  {(["people", "companies"] as const).map((kind) => (
                    <div key={kind} className="mcv-sec">
                      <span className="mcv-sh">{kind === "people" ? "People · their work e-mail" : "Companies that fit"}</span>
                      <div className="mcv-goals mcv-srcg">
                        {SOURCES.filter((x) => x.kind === kind).map((x) => {
                          const on = srcsOf(d).includes(x.k);
                          const ok = !x.key ? true : x.key === "lusha" ? conn?.lusha : (conn as any)?.[x.key]?.connected;
                          const state = !x.key ? (x.k === "web" ? "AI" : "Free") : conn == null ? "…" : ok ? "Connected" : "Not connected";
                          return (
                            <button key={x.k} type="button" aria-pressed={on} className={`mcv-gt mcv-src ${on ? "is-on" : ""}`} title={`${x.name} — ${x.what} · ${x.cost} · ${state}`}
                              onClick={() => set({ sources: on ? srcsOf(d).filter((y) => y !== x.k) : [...srcsOf(d), x.k] })}>
                              <i><SrcLogo k={x.k} size="sm" /></i>
                              <span><b>{x.name}</b><em>{x.what}</em><small>{x.cost}</small></span>
                              <u className={x.key && conn && !ok ? "is-warn" : "is-2"}>{state}</u>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  {offSrc && <p className="gp-src-note is-slim">{I.warn}<span>Some chosen sources aren't connected yet — connect them in Settings › Integrations (an API key each). Until then Maya skips them.</span></p>}
                </>
              )}

              {step === "companies" && (
                <>
                  <div className="mcv-sendx mcv-wide"><div className="mcv-sets">
                    <Row ico={I.spark} label={`${AGENT.name} adds companies before each search`} hint={d.find_companies !== false ? "From the web and the company sources you picked — then their people" : "Off — only the companies you add, or by roles and countries"}>
                      <button type="button" role="switch" aria-checked={d.find_companies !== false} className="mcv-sw" onClick={() => set({ find_companies: d.find_companies === false })} aria-label="Adds companies before each search">{sw(d.find_companies !== false)}</button>
                    </Row>
                    <Row ico={I.plus} label="Add one by its website" hint="It becomes a target of this search">
                      <label className="mcv-lk">
                        <i>{I.globe}</i>
                        <input value={addDom} onChange={(e) => setAddDom(e.target.value)} placeholder="e.g. acme.es" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addAccount(); } }} aria-label="Company website" />
                        <button type="button" className="mcv-own" onClick={() => void addAccount()} disabled={!addDom.trim()}>{I.plus}<span>Add</span></button>
                      </label>
                    </Row>
                  </div></div>
                  <div className="mcv-who2 is-full mcv-cos">
                    <div className="mcv-whh">
                      <b>{`${fmtN(targets.length)} targets`}</b>
                      {accs.length > targets.length && <em className="mcv-whn">{`${fmtN(accs.length - targets.length)} left out`}</em>}
                      <span className="mkg-grow" />
                      <div className="gp-sugpop">
                        <button type="button" className={`gp-sugbtn ${coAsk || busy === "web" ? "is-on" : ""}`} onClick={() => setCoAsk((x) => !x)} disabled={busy === "web" || busy === "auto"}
                          title={`${AGENT.name} looks for companies that fit — on the web and in public registers. Companies only, no personal data.`}>
                          <i className="gp-sug-av">M</i><span>{busy === "web" || busy === "auto" ? "Searching…" : "Suggest companies"}</span>{(busy === "web" || busy === "auto") && <span className="mkg-spin is-sm" />}
                        </button>
                        {coAsk && (
                          <div className="gp-sug is-pop is-ask is-sm">
                            <div className="gp-sug-h">
                              <span className="gp-sug-t"><b>{`Shall ${AGENT.name} look for companies that fit?`}</b><em>On the web and in public registers, from who to find. It uses a little of this month's AI.</em></span>
                              <button type="button" className="gp-sug-b is-ghost" onClick={() => setCoAsk(false)}>Not now</button>
                              <button type="button" className="gp-sug-b" onClick={() => { setCoAsk(false); void webFind(); }}>{I.spark}Yes, look</button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                    {accs.length ? (
                      <>
                        <div className="gp-cos-h"><span>Company</span><span>Country</span><span>Sector</span><span>Found in</span><span>Why it fits</span><span /></div>
                        <div className="gp-cos-b">
                          {accs.map((a) => (
                            <div key={a.id} className={`gp-cos-r ${a.status === "excluded" ? "is-out" : ""}`}>
                              <span className="gp-cos-n"><CoLogo name={a.name} domain={a.domain} />
                                <span><b title={a.name}>{niceName(a.name)}</b>{a.domain ? <a href={`https://${a.domain}`} target="_blank" rel="noreferrer">{a.domain}</a> : <em>no website yet</em>}</span>
                              </span>
                              <span className="gp-cos-c">{a.country ?? "—"}</span>
                              <span className="gp-cos-s" title={a.sector ?? undefined}>{a.sector ?? "—"}</span>
                              <span>{SRC_BY[a.source] ? <span className="gp-cos-src"><SrcLogo k={a.source} size="xs" />{SRC_BY[a.source].name}</span> : "—"}</span>
                              <span className="gp-cos-w" title={a.why ?? undefined}>{a.why ?? "—"}</span>
                              <span className="gp-cos-a">
                                {a.source_url && <a href={a.source_url} target="_blank" rel="noreferrer" className="gp-ico" aria-label="Where it was found" title="Where it was found">{I.link}</a>}
                                <button type="button" className="gp-ico" onClick={() => void dropAccount(a)} aria-label={a.status === "target" ? "Leave out" : "Bring back"} title={a.status === "target" ? "Leave out" : "Bring back"}>{a.status === "target" ? I.x : I.plus}</button>
                              </span>
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div className="mcv-none is-in"><i>{I.building}</i><b>No companies yet</b><em>{d.find_companies !== false ? "Maya adds them on the first search. You can also look now or add one by its website." : "Optional: without them Maya searches by roles and countries."}</em></div>
                    )}
                  </div>
                </>
              )}

              {step === "spend" && (
                <div className="mcv-sendx is-one"><div className="mcv-sets">
                  <Row ico={I.coin} label="Credits a month" hint={d.monthly_credits ? `${fmtN(left)} left this month · 1 credit per e-mail` : "0 = never spends — it only looks"}>
                    <span className="mcv-ctl-n"><NumInput type="number" min={0} max={100000} value={d.monthly_credits} onChange={(e) => set({ monthly_credits: Math.max(0, Number(e.target.value) || 0) })} aria-label="Credits a month" /></span>
                    <em className="mcv-ctl-t">a month</em>
                  </Row>
                  <Row ico={I.shield} label="Reveal" hint="Whose e-mail the credits go to, best first">
                    <div className="gp-seg">{[["A", "Best"], ["A,B", "+ good"], ["A,B,C", "All"]].map(([k, l]) => <button key={k} type="button" className={d.reveal_tiers.join(",") === k ? "is-on" : ""} onClick={() => set({ reveal_tiers: k.split(",") })}>{l}</button>)}</div>
                  </Row>
                  <Row ico={I.people} label="People per run" hint="New people each search, 1 – 2,000 · free to look at">
                    <span className="mcv-ctl-n"><NumInput type="number" min={1} max={2000} value={d.per_run || ""} onChange={(e) => set({ per_run: Math.max(0, Math.min(2000, Math.round(Number(e.target.value) || 0))) })} onBlur={() => set({ per_run: Math.max(1, Math.min(2000, d.per_run || 200)) })} aria-label="People per run" /></span>
                    <em className="mcv-ctl-t">people</em>
                  </Row>
                  <Row ico={I.loop} label={`${AGENT.name} looks`} hint={d.cadence === "manual" ? "Only when you press Find" : isOn ? "By herself — on" : "By herself, once you switch it on"}>
                    <div className="gp-seg">{([["daily", "Daily"], ["weekly", "Weekly"], ["manual", "When I ask"]] as const).map(([k, l]) => <button key={k} type="button" className={d.cadence === k ? "is-on" : ""} onClick={() => set({ cadence: k })}>{l}</button>)}</div>
                  </Row>
                  {d.cadence === "weekly" && (
                    <Row sub label="Days">
                      <div className="gp-seg mcv-days" role="group" aria-label="Days">{DAYS.map((x) => {
                        const cur = d.run_days?.length ? d.run_days : [1], on = cur.includes(x.n);
                        return <button key={x.n} type="button" className={on ? "is-on" : ""} aria-pressed={on} title={x.l} onClick={() => { const nx = on ? cur.filter((n) => n !== x.n) : [...cur, x.n].sort((a, b) => a - b); if (nx.length) set({ run_days: nx }); }}>{x.s}</button>;
                      })}</div>
                    </Row>
                  )}
                  {d.cadence !== "manual" && (
                    <Row sub label="Hour" hint="Your time">
                      <span className="mcv-ctl-s"><Select value={String(d.run_hour ?? 8)} onChange={(v) => set({ run_hour: Number(v) })} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourText(h) }))} aria-label="Hour" /></span>
                    </Row>
                  )}
                  <Row ico={I.list} label="They go into the list" hint="Ready for a campaign">
                    <span className="mcv-ctl-s"><Select value={d.list_id ?? ""} onChange={(v) => set({ list_id: v || null })} aria-label="List"
                      options={[{ value: "", label: `A new list “Maya · ${d.name || "Prospects"}”` }, ...listOpts.map((l) => ({ value: l.id, label: l.name, hint: l.member_count != null ? fmtN(l.member_count) : undefined }))]} /></span>
                  </Row>
                </div></div>
              )}
            </div>
          </main>

          {/* what it found, what it spent, how its searches went */}
          <aside className="mcv-sum" style={stag(2)}>
            <section className="mcv-sc">
              <span className="mcv-sk"><i>{I.people}</i>Found</span>
              <div className="mcv-sn"><b>{fmtN(cn("all"))}</b><em>people seen</em></div>
              <span className="mcv-sx">{lastRun ? `Last search ${fmtAgo(lastRun.started_at)} · ${fmtN(lastRun.looked)} looked at` : "Not searched yet"}</span>
              <div className="mcv-bars is-wide">
                {tierBars.map(([l, n]) => <div key={l}><b>{l}</b><span><s style={{ width: `${n ? Math.max(3, Math.round((n / barMax) * 100)) : 0}%` }} /></span><em>{fmtN(n)}</em></div>)}
              </div>
            </section>
            <section className="mcv-sc">
              <span className="mcv-sk"><i>{I.coin}</i>Credits this month</span>
              <div className="mcv-sn"><b>{fmtN(used)}{d.monthly_credits > 0 && <small>{` / ${fmtN(d.monthly_credits)}`}</small>}</b><em>credits</em></div>
              {d.monthly_credits > 0 && <div className="mcv-meter"><s style={{ width: `${Math.min(100, (used / d.monthly_credits) * 100)}%` }} /></div>}
              <span className="mcv-sx">{credits === null ? "Lusha not connected" : credits ? `${fmtN(credits.remaining)} left in Lusha` : d.monthly_credits ? "" : "0 = never spends"}</span>
            </section>
            <section className="mcv-sc is-ppl">
              <span className="mcv-sk"><i>{I.loop}</i>Last searches</span>
              {runs.length ? (
                <div className="mcv-ppl mcv-runs">
                  {runs.map((r) => (
                    <div key={r.id} className={`is-${r.status}`}>
                      <i>{r.status === "running" ? <span className="mkg-spin is-sm" /> : r.status === "failed" ? I.warn : I.check}</i>
                      <span><b>{fmtAgo(r.started_at)}</b><em>{r.status === "failed" ? r.error ?? "It failed" : `${fmtN(r.looked)} looked at · ${fmtN(r.fresh)} new`}</em></span>
                      {r.tier_a > 0 && <u title="Best (A)">{`${fmtN(r.tier_a)} A`}</u>}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mcv-none"><b>No searches yet</b><em>“Find people now” looks without spending credits.</em></div>
              )}
            </section>
          </aside>
        </>
      )}

      {/* ---------------- the people: tabs by tier, search, the column filters; choose and reveal ---------------- */}
      {step === "people" && (
        <main className="mcv-main mcv-em" key="people" style={stag(1)}>
          <header className="mcv-mh">
            <i className="mcv-mico">{I.rows}</i>
            <h1 className="mcv-q">People</h1>
            {d.list_id && <button type="button" className="mcv-own mcv-hb" onClick={() => w.newSeries({ name: `Welcome · ${d.name}`, ai: true, list_id: d.list_id, brief: `A short, useful first e-mail to ${d.icp.titles.slice(0, 3).join(", ") || "new contacts"} at companies like theirs: one concrete idea for their job, no hard selling, ending with a soft question.`, max_per_send: 200, avoid_days: 14, schedule: { kind: "every", n: 1, unit: "week", days: [2], time: "09:30", start: new Date().toISOString().slice(0, 10), end: { kind: "never" } }, form: { on: true, mode: "each", brief: "Whether this topic matters to them now, and if they'd like a short call." } })}>{I.loop}<span>Start a series for this list</span></button>}
          </header>
          {alerts}
          <div className="mcv-who2 is-full mcv-pp">
            <div className="mcv-whh">
              <label className="mcv-lq">{I.search}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, role, company" aria-label="Search people" /></label>
              <span className="mcv-whn">{`${fmtN(shownAll.length)} people`}</span>
              {fv.conds.length > 0 && <button type="button" className="mcv-own" onClick={() => setFv(emptyView([]))}>{I.x}<span>{`Clear filters · ${fv.conds.length}`}</span></button>}
              <div className="gp-seg mcv-pf mcv-tiers" role="tablist">
                {(["A", "B", "C", "imported", "all"] as Tab[]).map((t) => (
                  <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""} onClick={() => setTab(t)}>
                    {t === "A" || t === "B" || t === "C" ? <><i className={`mkg-tier is-${t}`}>{t}</i>{TIER_L[t]}</> : t === "imported" ? "Imported" : "All"}
                    <em>{fmtN(cn(t))}</em>
                  </button>
                ))}
              </div>
            </div>
            {sel.size > 0 && (
              <div className="mcv-selbar">
                <b>{`${fmtN(sel.size)} chosen`}</b>
                <span className="mkg-grow" />
                <button type="button" className="mcv-own" onClick={() => void skipSel()} disabled={!!busy}>{I.x}<span>Skip</span></button>
                <button type="button" className="mcv-own is-on" onClick={() => void revealSel()} disabled={!!busy}>{busy === "reveal" ? <span className="mkg-spin is-sm" /> : I.mail}<span>{busy === "reveal" ? "Revealing…" : "Reveal & import"}</span></button>
              </div>
            )}
            {rows.length ? (
              <div className="mkg-table mcv-ptab" role="table" onScroll={(e) => { const el = e.currentTarget; if (el.scrollTop + el.clientHeight > el.scrollHeight - 300 && lim < shownAll.length) setLim((n) => n + SHOW); }}>
                <div className="mkg-tr is-head" role="row">
                  <span><input type="checkbox" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(rows.filter((r) => r.status === "found" || r.status === "revealed").map((r) => r.id)))} aria-label="Choose all" /></span>
                  {head("Person", ["name", "title", "seniority"])}{head("Company", ["company", "country", "industry"])}{head("Score", ["score", "tier", "source"])}{head("Why", ["reasons"], "mkg-why")}{head("E-mail", ["email", "found", "outreach"], "mkg-mail")}
                </div>
                {rows.map((r) => (
                  <div key={r.id} className={`mkg-tr ${sel.has(r.id) ? "is-sel" : ""}`} role="row">
                    <span>{(r.status === "found" || r.status === "revealed") && <input type="checkbox" checked={sel.has(r.id)} onChange={() => setSel((x) => { const n = new Set(x); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} aria-label="Choose" />}</span>
                    <span className="mkg-who"><i>{(r.first_name ?? "?").slice(0, 1).toUpperCase()}</i><span><b>{[r.first_name, r.last_name].filter(Boolean).join(" ") || "—"}</b><em>{r.title || "—"}</em></span></span>
                    <span className="mkg-co is-logo"><CoLogo name={r.company_name || r.company_domain || "?"} domain={r.company_domain ?? null} /><span><b>{niceName(r.company_name || r.company_domain || "—")}</b><em>{[r.company_domain, r.country].filter(Boolean).join(" · ")}</em></span></span>
                    <span className="mkg-score"><i className={`mkg-tier is-${r.tier}`}>{r.tier}</i><b>{r.score}</b>{(() => { const co = coSrc.get((r.company_domain ?? "").toLowerCase()); const ps = (r as any).source as string; return <span className="gp-psrc" title={co && co !== ps ? `Company found by ${SRC_BY[co]?.name ?? co}, person by ${SRC_BY[ps]?.name ?? ps}` : SRC_BY[ps]?.name}>{co && co !== ps && SRC_BY[co] && <SrcLogo k={co} size="xs" />}{SRC_BY[ps] && <SrcLogo k={ps} size="xs" />}</span>; })()}</span>
                    <span className="mkg-why">{r.reasons.slice(0, 3).map((x) => <em key={x}>{x}</em>)}</span>
                    <span className="mkg-mail">{r.status === "imported" ? (() => {
                      const st = r.contact_id ? pst.get(r.contact_id) : undefined, ph = PHASE[st?.state ?? "new"];
                      return <em className={`mps-ph is-${ph.tone}`} title={st?.series ?? undefined}><s />{ph.label}{st && st.sent > 0 && <small>{`${Math.min(st.sent, 2)}/2`}</small>}</em>;
                    })() : r.email ? <em className="is-ok">{r.email}</em> : r.status === "no_data" ? <em className="is-no">No e-mail</em> : r.has_email ? <em className={r.email_verified ? "is-ver" : ""}>{r.email_verified ? "Verified · hidden" : "Available · hidden"}</em> : <em className="is-no">None</em>}</span>
                  </div>
                ))}
                {lim < shownAll.length && <button type="button" className="mkg-more" onClick={() => setLim((n) => n + SHOW)}>{`Show more · ${fmtN(shownAll.length - lim)} left`}</button>}
              </div>
            ) : (
              <div className="mcv-none is-in">
                <i>{I.people}</i>
                <b>{cn("all") ? "Nobody here" : "No people yet"}</b>
                <em>{cn("all") ? "Try another tab." : "“Find people now” looks in Lusha's database without spending credits."}</em>
                {!cn("all") && <button type="button" className="gp-go is-lime" onClick={() => void find()} disabled={!!busy || searching}><span>Find people now · free</span><i>{I.search}</i></button>}
              </div>
            )}
          </div>
        </main>
      )}
    </div>
  );
}

/** one setting: an icon, what it is (and a line), and its control on the right; sub = part of the one above (as in Campaigns) */
function Row({ ico, label, hint, sub = false, children }: { ico?: ReactNode; label: string; hint?: string; sub?: boolean; children: ReactNode }) {
  return (
    <div className={`mcv-set ${sub ? "is-sub" : ""}`}>
      {ico ? <i>{ico}</i> : <i aria-hidden="true" />}
      <span><b>{label}</b>{hint && <em>{hint}</em>}</span>
      <div className="mcv-set-c">{children}</div>
    </div>
  );
}

/** a number on the band: counts up, with an optional "of" and a thin meter */
/** "GRUPO EMPRESARIAL SANTOS, S.L." → "Grupo Empresarial Santos, S.L." (registers write names in capitals) */
const KEEP_UP = new Set(["SA", "S.A.", "SL", "S.L.", "SLU", "S.L.U.", "SAU", "S.A.U.", "AG", "AB", "AS", "A/S", "LTD", "SPA", "S.P.A.", "LDA", "GMBH", "BV", "NV", "SE", "SAS", "CB", "SC", "S.C.", "UK", "USA", "II", "III", "IV"]);
const KEEP_LOW = new Set(["de", "del", "la", "las", "los", "y", "e", "da", "do", "dos", "das", "of", "and", "the", "en", "el"]);
function niceName(n: string) {
  const letters = n.replace(/[^A-Za-zÀ-ÿ]/g, "");
  if (!letters || letters !== letters.toUpperCase()) return n;
  return n.split(/(\s+)/).map((w, i) => {
    const bare = w.replace(/[,;]$/, "");
    if (KEEP_UP.has(bare.toUpperCase())) return w.toUpperCase();
    const lw = w.toLowerCase();
    if (i > 0 && KEEP_LOW.has(lw)) return lw;
    return lw.replace(/(^|[-'’(/])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());
  }).join("");
}
const GENERIC = new Set(["grupo", "group", "the", "empresarial", "empresas", "empresa", "holding", "corporacion", "corporación", "corporation", "inversiones", "inversor", "de", "del", "la", "las", "los", "y", "e", "da", "do", "of", "and", "sl", "sa", "slu", "sau", "s", "l", "a", "u", "ltd", "lda", "ag", "gmbh", "bv", "nv", "spa", "sas", "inc", "llc", "co", "cia", "compañia", "compañía"]);
/** the company's own icon when its website has one; otherwise its initials on a colour of its own */
function CoLogo({ name, domain }: { name: string; domain: string | null }) {
  const [bad, setBad] = useState(!domain);
  const words = niceName(name).replace(/[.,]/g, " ").split(/\s+/).filter((x) => /\p{L}/u.test(x) && !GENERIC.has(x.toLowerCase()));
  const ini = (words.length >= 2 ? words[0][0] + words[1][0] : words[0]?.slice(0, 2) ?? name.slice(0, 2)).toUpperCase();
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = [152, 168, 186, 200, 128, 96, 40, 20][h % 8];
  if (bad) return <i className="gp-colo is-ini" style={{ background: `linear-gradient(145deg, hsl(${hue} 45% 42%), hsl(${hue} 55% 26%))` }}>{ini}</i>;
  return (
    <i className="gp-colo">
      <img src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain ?? "")}&sz=64`} alt="" loading="lazy"
        onLoad={(e) => { if ((e.target as HTMLImageElement).naturalWidth <= 16) setBad(true); }} onError={() => setBad(true)} />
    </i>
  );
}

function Kpi({ i, label, v, of, sub, lime }: { i: number; label: string; v: number; of?: number; sub: string; lime?: boolean }) {
  const [x, setX] = useState(0);
  useEffect(() => {
    let raf = 0; const t0 = performance.now();
    const go = (t: number) => { const k = Math.min(1, (t - t0) / 800); setX(v * (1 - Math.pow(1 - k, 3))); if (k < 1) raf = requestAnimationFrame(go); };
    raf = requestAnimationFrame(go); return () => cancelAnimationFrame(raf);
  }, [v]);
  return (
    <div className={`gp-kpi ${lime ? "is-lime" : ""}`} style={stag(i)}>
      <span>{label}</span><b>{fmtN(x)}{of ? <small>{` / ${fmtN(of)}`}</small> : null}</b><em>{sub}</em>
      {of ? <i className="gp-kpi-m"><u style={{ width: `${Math.min(100, (v / of) * 100)}%` }} /></i> : null}
    </div>
  );
}
