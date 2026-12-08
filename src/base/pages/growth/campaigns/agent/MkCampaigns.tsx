/* =====================================================================
   Maya › Campaigns (Base, 2026-12-08, SQL 193 + 194) — automatic e-mail campaigns.
   Four steps, like Find people: the GOALS (several; the first is the main one), WHO (lists and Maya's own searches,
   several), WHEN (every day / weekdays / some days at an hour, everyone again every N months, at most N a day, from
   which mailbox) and the E-MAIL (Maya writes it — she asks before using the AI — shown with three real people).
   Each campaign is a series (mk_recurring, kind "maya") with one e-mail that repeats; the server sends each date to
   the people of its lists this campaign hasn't e-mailed yet (or not in N months) — the app needn't be open.
   ===================================================================== */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../../../components/api/supabase";
import Select from "../../../../framework/Select";
import { NumInput } from "../../../../framework/NumInput";
import { AGENT } from "./MkAgent";
import { recNext, madridToday, fmtSend, type SeriesSchedule } from "../series/series";
import {
  aboutFilled, loadAbout, capFirst, campFill, campHtml, campSchedule, campUrl, campWrite, CAMP_COLS, DAYS, fmtAgo, fmtN, GOALS, hourText, listsReach, listsSample, mainLink, mayaOf, blankMaya,
  seqStats, SEQ_WAITS, type Camp, type CampGoal, type CampMail, type CampMaya, type CampSeq, type GrowWorld, type Sample, type SeqStat, type SeqStep, type SeqVar,
} from "./grow";
import "./MkGrow.css";

const P = (d: ReactNode, s = 16) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  mail: P(<><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></>),
  plus: P(<path d="M12 5v14M5 12h14" />), back: P(<path d="M19 12H5M11 6l-6 6 6 6" />), up: P(<path d="M7 17 17 7M9 7h8v8" />),
  arrow: P(<path d="M5 12h14M13 6l6 6-6 6" />), check: P(<path d="M5 12.5l4.5 4.5L19 7.5" />),
  trash: P(<><path d="M4 7h16M9 7V4.8h6V7M6.5 7l1 13h9l1-13" /><path d="M10 11v5.5M14 11v5.5" /></>),
  spark: P(<path d="M12 3l1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z" />),
  warn: P(<><path d="M12 4 2.5 20h19z" /><path d="M12 10v4.5M12 17.5h.01" /></>),
  cal: P(<><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>),
  cart: P(<><path d="M3 4h2.2l2.3 11h10.8l2-8H6.4" /><circle cx="9" cy="19.5" r="1.4" /><circle cx="17" cy="19.5" r="1.4" /></>),
  reply: P(<><path d="M10 8 5 12.5l5 4.5" /><path d="M5.5 12.5H14a5 5 0 0 1 5 5V19" /></>),
  form: P(<><rect x="5" y="3.5" width="14" height="17" rx="2.5" /><path d="M8.5 8.5h7M8.5 12.5h7M8.5 16.5h4" /></>),
  doc: P(<><path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5A.5.5 0 0 1 6.5 20V4a.5.5 0 0 1 .5-.5z" /><path d="M14 3.5V8h4" /></>),
  event: P(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
  people: P(<><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /><path d="M16 4.8a3 3 0 0 1 0 6M18 14.8c1.9.7 3 2.4 3 5.2" /></>),
  search: P(<><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>),
  loop: P(<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4" />),
  list: P(<><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></>),
  x: P(<path d="M18 6 6 18M6 6l12 12" />),
};
const GOAL_ICO: Record<CampGoal, ReactNode> = { demo: I.cal, buy: I.cart, reply: I.reply, form: I.form, content: I.doc, event: I.event };
const stag = (i: number) => ({ ["--i" as string]: i }) as CSSProperties;
const LANGS = [["es", "ES"], ["en", "EN"], ["pt", "PT"]] as const;
const AGAIN = [[0, "Never"], [3, "3 months"], [6, "6 months"], [12, "12 months"]] as const;
const RHYTHM = [["daily", "Every day"], ["weekdays", "Weekdays"], ["weekly", "Some days"]] as const;
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "—");
const rhythmText = (m: CampMaya) => (m.rhythm === "daily" ? "Every day" : m.rhythm === "weekdays" ? "Weekdays" : "Some days");
const goalName = (g: CampGoal) => GOALS.find((x) => x.k === g)?.label ?? g;

/** a Find people search, as an audience: its own list fills as Maya reveals and imports people */
interface PlanAud { id: string; name: string; list_id: string | null; found: number; imported: number }
async function loadPlans(): Promise<PlanAud[]> {
  const { data, error } = await supabase.from("mk_prospect_plans").select("id, name, list_id").order("created_at");
  if (error) return [];
  return Promise.all(((data ?? []) as { id: string; name: string; list_id: string | null }[]).map(async (p) => {
    const c = (f: (b: any) => any) => f(supabase.from("mk_prospects").select("id", { count: "exact", head: true }).eq("plan_id", p.id)).then((r: any) => r.count ?? 0);
    const [found, imported] = await Promise.all([c((b) => b), c((b) => b.eq("status", "imported"))]);
    return { ...p, found, imported };
  }));
}
/** the search's list, made now if it has none yet (the same list the search imports into) */
async function planList(p: PlanAud): Promise<string | null> {
  if (p.list_id) return p.list_id;
  const { data, error } = await supabase.from("marketing_lists").insert({
    name: `${AGENT.name} · ${p.name || "Prospects"}`, description: "People Maya found and imported (Prospecting)", entity: "contacts", kind: "static",
    definition: { groups: [{ id: "g1", match: "all", conds: [] }], groupsMatch: "any", dealScope: "direct", who: "all" }, member_count: 0, folder: AGENT.name,
  }).select("id").single();
  if (error || !data) return null;
  const id = (data as { id: string }).id;
  await supabase.from("mk_prospect_plans").update({ list_id: id }).eq("id", p.id);
  return id;
}

type CStats = { sent: number; opened: number; clicked: number; replied: number };
async function statsOf(ids: string[]): Promise<Record<string, CStats>> {
  const out: Record<string, CStats> = {};
  if (!ids.length) return out;
  const { data: cs } = await supabase.from("marketing_campaigns").select("id, recurring_id").in("recurring_id", ids).limit(2000);
  const by = new Map<string, string[]>();
  for (const c of (cs ?? []) as { id: string; recurring_id: string }[]) by.set(c.recurring_id, [...(by.get(c.recurring_id) ?? []), c.id]);
  await Promise.all(ids.map(async (id) => {
    const cids = by.get(id) ?? [];
    if (!cids.length) { out[id] = { sent: 0, opened: 0, clicked: 0, replied: 0 }; return; }
    const q = (f: (b: any) => any) => f(supabase.from("marketing_sends").select("id", { count: "exact", head: true }).in("campaign_id", cids.slice(-400)).eq("status", "sent")).then((r: any) => r.count ?? 0);
    const [sent, opened, clicked, replied] = await Promise.all([q((b) => b), q((b) => b.not("opened_at", "is", null)), q((b) => b.not("clicked_at", "is", null)), q((b) => b.not("replied_at", "is", null))]);
    out[id] = { sent, opened, clicked, replied };
  }));
  return out;
}

/** what's missing before a campaign can go on (null = ready) */
function notReady(c: Camp, w: GrowWorld): string | null {
  const m = c.maya;
  if (!(m.list_ids ?? []).length && !c.list_id) return "Choose who gets it — a list or one of Maya's searches.";
  const first = (m.seq?.steps?.[0]?.variants ?? []).find((v) => !v.retired && v.mail?.subject?.trim() && v.mail.paragraphs.some((x) => x.trim()));
  if (!first) return "E-mail 1 isn't written yet — let Maya write it, or write it yourself.";
  if (m.goals.some((g) => g !== "reply") && !mainLink(m) && !campUrl(first.mail.cta_url)) return "Add the link of the main goal (where the button takes them).";
  if (!c.sender_account && !w.outlookMail) return "Choose the mailbox it's sent from (connect one in Settings › Integrations).";
  return null;
}

/* ================================================================== the page */
export default function MkCampaigns({ w }: { w: GrowWorld }) {
  const [camps, setCamps] = useState<Camp[] | null>(null);
  const [plans, setPlans] = useState<PlanAud[]>([]);
  const [missing, setMissing] = useState(false);
  const [pid, setPid] = useState<string | null>(null);
  const load = async () => {
    const [{ data, error }, ps] = await Promise.all([supabase.from("mk_recurring").select(CAMP_COLS).eq("kind", "maya").order("created_at"), loadPlans()]);
    if (error) { setMissing(true); setCamps([]); return; }
    const xs = ((data ?? []) as any[]).map((c) => ({ ...c, maya: mayaOf(c.maya, w.me.company, c.list_id) })) as Camp[];
    setCamps(xs); setPlans(ps); setPid((cur) => (cur && xs.some((c) => c.id === cur) ? cur : null));
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const make = async () => {
    const m = blankMaya(w.me.company);
    const { data, error } = await supabase.from("mk_recurring").insert({
      kind: "maya", name: "New campaign", status: "draft", ai: false, emails: [], after_last: "repeat", folder: AGENT.name, lang: "es",
      maya: m, avoid_days: 2, max_per_send: 50, series_avoid_days: 90, schedule: campSchedule(m, madridToday()),
    }).select("id").single();
    if (error) { w.toast(error.message); return; }
    await load(); setPid((data as any).id);
  };
  const drop = async (id: string) => {
    const { error } = await supabase.from("mk_recurring").delete().eq("id", id);
    if (error) { w.toast(error.message); return; }
    w.toast("Campaign deleted — what it already sent stays in E-mail › Campaigns");
    await load();
  };
  /** on / off: on works out the next send; the checks are the same as inside */
  const toggle = async (c: Camp): Promise<boolean> => {
    const on = c.status !== "active";
    if (on) { const why = notReady(c, w); if (why) { w.toast(why); return false; } }
    const sched = campSchedule(c.maya, madridToday()) as SeriesSchedule;
    const next = on ? recNext(sched, Date.now()) : null;
    const { error } = await supabase.from("mk_recurring").update({
      status: on ? "active" : "paused", schedule: sched, next_at: on && next ? new Date(next).toISOString() : c.next_at,
      ...(on ? { only_since: c.maya.start === "new" ? (c.only_since ?? new Date().toISOString()) : null } : {}), updated_at: new Date().toISOString(),
    }).eq("id", c.id);
    if (error) { w.toast(error.message); return false; }
    w.toast(on ? `On — first send ${next ? fmtSend(next) : "soon"}` : "Paused — nothing more goes out until you switch it on");
    await load(); return true;
  };
  const camp = camps?.find((c) => c.id === pid) ?? null;
  if (camps == null) return <div className="mkx-page mg"><div className="mg-wait"><span className="mg-spin" />Opening Campaigns…</div></div>;
  if (missing) return <div className="mkx-page mg"><p className="mg-note">{I.warn}Campaigns need <code>sql/193_base_mk_maya_campaigns.sql</code> and <code>sql/194_base_mk_campaign_lists.sql</code> in Supabase.</p></div>;
  if (camp) return <CampView key={camp.id} w={w} camp={camp} plans={plans} onBack={() => { setPid(null); void load(); }} onChanged={load} onNew={() => void make()} onToggle={toggle} />;
  const plus = w.bar && createPortal(<div className="em-tools mg-tools gp-tools"><button type="button" className="gp-newb" onClick={() => void make()} title="New campaign" aria-label="New campaign">{I.plus}</button></div>, w.bar);
  if (!camps.length) return (
    <div className="mkx-page mg gp">
      {plus}
      <section className="gp-band is-intro" style={stag(0)}>
        <i className="gp-glow" aria-hidden="true" />
        <div className="gp-intro">
          <span className="gp-eyebrow">{I.mail}{`${AGENT.name} · Campaigns`}</span>
          <h3>E-mails that send themselves</h3>
          <p>You say the goal and who. Maya writes it and sends it.</p>
          <button type="button" className="gp-go is-lime" onClick={() => void make()}><span>New campaign</span><i>{I.plus}</i></button>
        </div>
        <ol className="gp-how">
          {([[I.cal, "The goal", "a demo, a sale, a reply"], [I.people, "Who gets it", "lists and Maya's searches"], [I.spark, "Maya writes it", "you see it with real names"], [I.loop, "It goes by itself", "every day · again every 3 months"]] as const).map(([ico, t, d], k) => (
            <li key={k} style={stag(k + 1)}><i>{ico}</i><b>{t}</b><em>{d}</em><u>{k + 1}</u></li>
          ))}
        </ol>
      </section>
    </div>
  );
  return <Overview w={w} camps={camps} plans={plans} plus={plus} onOpen={setPid} onDelete={drop} onToggle={toggle} />;
}

/* ================================================================== all the campaigns */
function Overview({ w, camps, plans, plus, onOpen, onDelete, onToggle }: { w: GrowWorld; camps: Camp[]; plans: PlanAud[]; plus: ReactNode; onOpen: (id: string) => void; onDelete: (id: string) => Promise<void>; onToggle: (c: Camp) => Promise<boolean> }) {
  const [st, setSt] = useState<Record<string, CStats>>({});
  useEffect(() => { void statsOf(camps.map((c) => c.id)).then(setSt); }, [camps]);
  const [arm, setArm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const tot = Object.values(st).reduce((t, s) => ({ sent: t.sent + s.sent, opened: t.opened + s.opened, clicked: t.clicked + s.clicked, replied: t.replied + s.replied }), { sent: 0, opened: 0, clicked: 0, replied: 0 });
  const on = camps.filter((c) => c.status === "active").length;
  const whoText = (m: CampMaya) => {
    const names = [...plans.filter((p) => m.plans.includes(p.id)).map((p) => p.name), ...w.lists.filter((l) => m.lists.includes(l.id)).map((l) => l.name)];
    return names.length ? names : ["No one yet"];
  };
  return (
    <div className="mkx-page mg gp">
      {plus}
      <section className="gp-band is-ov gc-ovband" style={stag(0)}>
        <i className="gp-glow" aria-hidden="true" />
        <div className="gp-id">
          <span className="gp-eyebrow">{I.mail}{`${AGENT.name} · Campaigns`}</span>
          <h3 className="gp-ov-t">Your campaigns</h3>
          <span className="gp-chip is-on"><i />{`${camps.length} campaigns · ${on} on`}</span>
        </div>
        <div className="gp-kpis">
          <div className="gp-kpi" style={stag(1)}><span>Sent</span><b>{fmtN(tot.sent)}</b><em>all campaigns</em></div>
          <div className="gp-kpi is-lime" style={stag(2)}><span>Opened</span><b>{pct(tot.opened, tot.sent)}</b><em>{`${fmtN(tot.opened)} people`}</em></div>
          <div className="gp-kpi" style={stag(3)}><span>Clicked</span><b>{pct(tot.clicked, tot.sent)}</b><em>{`${fmtN(tot.clicked)} people`}</em></div>
          <div className="gp-kpi" style={stag(4)}><span>Replied</span><b>{fmtN(tot.replied)}</b><em>{pct(tot.replied, tot.sent)}</em></div>
        </div>
      </section>
      <section className="gp-card gp-ovl gc-ovl" style={stag(1)}>
        <div className="gp-ovl-h"><span>Campaign</span><span>State</span><span>Who</span><span>Results</span><span>Next send</span><span /></div>
        {camps.map((c) => {
          const s = st[c.id], isOn = c.status === "active", who = whoText(c.maya);
          const open = () => onOpen(c.id);
          return (
            <div key={c.id} role="button" tabIndex={0} className={`gp-ovl-r is-${c.status}`} onClick={open} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } }}>
              <span className="gp-ovl-name"><i className="gp-plan-ico">{GOAL_ICO[c.maya.goals[0]] ?? I.mail}</i><span><b>{c.name}</b><em>{c.maya.goals.map(goalName).join(" · ")}</em></span></span>
              <span className={`gp-ovl-run ${isOn ? "is-on" : ""}`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <button type="button" role="switch" aria-checked={isOn} className={`gp-swb ${isOn ? "is-on" : ""}`} disabled={busy === c.id} onClick={async () => { setBusy(c.id); await onToggle(c); setBusy(null); }}
                  title={isOn ? "On — click to pause" : "Off — click to switch on"} aria-label={isOn ? "Pause this campaign" : "Switch this campaign on"}><u /></button>
                <span><b>{isOn ? rhythmText(c.maya) : c.status === "paused" ? "Paused" : "Off"}</b><em><i>{hourText(c.maya.hour)}</i><i>·</i><i>{c.maya.again ? `again every ${c.maya.again} months` : "once each"}</i></em></span>
              </span>
              <span className="gp-ovl-m gc-who-c"><b>{who[0]}</b><small>{who.length > 1 ? `+${who.length - 1}` : c.maya.start === "new" ? "only new people" : "everyone, then new people"}</small></span>
              <span className="gp-ovl-nums">
                <span><b>{s ? fmtN(s.sent) : "—"}</b><small>Sent</small></span>
                <span className="is-a"><b>{s ? pct(s.opened, s.sent) : "—"}</b><small>Opened</small></span>
                <span><b>{s ? pct(s.clicked, s.sent) : "—"}</b><small>Clicked</small></span>
                <span><b>{s ? fmtN(s.replied) : "—"}</b><small>Replied</small></span>
              </span>
              <span className="gp-ovl-m"><b>{isOn && c.next_at ? fmtSend(Date.parse(c.next_at)) : "—"}</b><small>{c.last_error ? <span className="gc-err">{c.last_error}</span> : c.last_at ? fmtAgo(c.last_at) : "not sent yet"}</small></span>
              <span className="gp-ovl-act">
                <button type="button" className={`gp-del ${arm === c.id ? "is-armed" : ""}`} title="Delete this campaign" aria-label="Delete this campaign"
                  onClick={(e) => { e.stopPropagation(); if (arm !== c.id) { setArm(c.id); window.setTimeout(() => setArm((x) => (x === c.id ? null : x)), 3500); return; } void onDelete(c.id); }}>
                  {I.trash}{arm === c.id && <span>Delete?</span>}
                </button><s>{I.up}</s>
              </span>
            </div>
          );
        })}
      </section>
    </div>
  );
}

/* ================================================================== one campaign, in three steps */
type Step = "who" | "mails" | "send";
const varOk = (v: SeqVar | undefined) => !!v && !v.retired && !!v.mail?.subject?.trim() && v.mail.paragraphs.some((x) => x.trim());
const blankMail = (url: string): CampMail => ({ subject: "", preheader: "", paragraphs: [""], cta_label: "", cta_url: url, ps: "" });
const nextLetter = (vs: SeqVar[]) => { const used = new Set(vs.map((v) => v.id)); for (let c = 65; c < 91; c++) { const L = String.fromCharCode(c); if (!used.has(L)) return L; } return `V${vs.length + 1}`; };

function CampView({ w, camp, plans, onBack, onChanged, onNew, onToggle }: { w: GrowWorld; camp: Camp; plans: PlanAud[]; onBack: () => void; onChanged: () => Promise<void>; onNew: () => void; onToggle: (c: Camp) => Promise<boolean> }) {
  const [d, setD] = useState<Camp>(camp);
  const m = d.maya, seq = m.seq;
  const setM = (p: Partial<CampMaya>) => setD((x) => ({ ...x, maya: { ...x.maya, ...p } }));
  const setSeq = (f: (s: CampSeq) => CampSeq) => setD((x) => ({ ...x, maya: { ...x.maya, seq: f(x.maya.seq) } }));
  const [step, setStep] = useState<Step>(camp.maya.seq.steps.some((s) => s.variants.some(varOk)) ? "mails" : "who");
  /** the e-mail and the version on screen */
  const [sel, setSel] = useState<{ s: number; v: number }>({ s: 0, v: 0 });
  const [busy, setBusy] = useState<null | "save" | "write" | "improve" | "on">(null);
  const [err, setErr] = useState<string | null>(null);
  const [ask, setAsk] = useState<null | "write" | "new" | "variant">(null);
  const [imp, setImp] = useState<string | null>(null);
  const [st, setSt] = useState<CStats | null>(null);
  const [sq, setSq] = useState<SeqStat[]>([]);
  const [reach, setReach] = useState<number | null>(null);
  const [people, setPeople] = useState<Sample[]>([]);
  const [who, setWho] = useState(0);
  const [about, setAbout] = useState<boolean | null>(null);
  const [q, setQ] = useState("");
  /** your own booking page (SQL 195), for the demo goal: its link, or null when you have none yet */
  const [myBk, setMyBk] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    void supabase.auth.getUser().then(async ({ data }) => {
      const uid = data.user?.id; if (!uid) { setMyBk(null); return; }
      const { data: pg, error } = await supabase.from("mk_booking_pages").select("slug, is_on").eq("user_id", uid).maybeSingle();
      setMyBk(!error && pg ? `${window.location.origin}/b/${(pg as { slug: string }).slug}` : null);
    });
  }, []);
  useEffect(() => { void statsOf([camp.id]).then((x) => setSt(x[camp.id] ?? null)); void seqStats(camp.id).then(setSq); void loadAbout().then((a) => setAbout(aboutFilled(a))); }, [camp.id]);
  // who it reaches: the chosen lists + the lists of the chosen searches (those that have one yet)
  const ids = useMemo(() => [...new Set([...m.lists, ...plans.filter((p) => m.plans.includes(p.id) && p.list_id).map((p) => p.list_id!)])], [m.lists, m.plans, plans]);
  useEffect(() => {
    setReach(null); setPeople([]); setWho(0);
    if (!ids.length) { setReach(0); return; }
    void listsReach(ids).then(setReach); void listsSample(ids).then(setPeople);
  }, [ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setD((x) => ({ ...x, status: camp.status, next_at: camp.next_at, last_at: camp.last_at, last_error: camp.last_error, sent_count: camp.sent_count, only_since: camp.only_since })); }, [camp.status, camp.next_at, camp.last_at, camp.last_error, camp.sent_count, camp.only_since]);
  const strip = (c: Camp) => JSON.stringify({ ...c, status: 0, next_at: 0, last_at: 0, last_error: 0, sent_count: 0, only_since: 0, updated_at: 0, emails: 0, schedule: 0, list_id: 0, maya: { ...c.maya, list_ids: 0 } });
  const dirty = strip(d) !== strip(camp);
  const lists = w.lists.filter((l) => l.entity === "contacts" && !plans.some((p) => p.list_id === l.id));
  const shown = q.trim() ? lists.filter((l) => l.name.toLowerCase().includes(q.trim().toLowerCase())) : lists;

  /* the e-mail on screen */
  const cs = seq.steps[Math.min(sel.s, seq.steps.length - 1)] ?? seq.steps[0];
  const cv = cs?.variants[Math.min(sel.v, Math.max(0, cs.variants.length - 1))];
  const mail = cv?.mail ?? null;
  const setVar = (sIdx: number, vIdx: number, p: Partial<SeqVar>) => setSeq((x) => ({ ...x, steps: x.steps.map((s, i) => (i !== sIdx ? s : { ...s, variants: s.variants.map((v, j) => (j !== vIdx ? v : { ...v, ...p })) })) }));
  const setMail = (p: Partial<CampMail>) => { if (!cv) return; setVar(sel.s, sel.v, { mail: { ...cv.mail, ...p }, by: "you" }); };
  const statOf = (k: number, v: string) => sq.find((x) => x.step === k && x.variant === v);
  const pctOf = (a: number, n: number) => (n ? `${Math.round((100 * a) / n)}%` : "—");

  /** everything the server needs: the lists, the schedule, each version's HTML, e-mail 1 as the series' e-mail */
  const save = async (): Promise<boolean> => {
    setErr(null);
    const x = d, mm = x.maya;
    const fromPlans: string[] = [];
    for (const p of plans.filter((p) => mm.plans.includes(p.id))) { const id = await planList(p); if (id) fromPlans.push(id); }
    const listIds = [...new Set([...mm.lists, ...fromPlans])];
    const sched = campSchedule(mm, madridToday()) as SeriesSchedule;
    const link = mainLink(mm);
    const steps = mm.seq.steps.map((s) => ({ ...s, variants: s.variants.map((v) => {
      const ml = { ...v.mail, subject: capFirst(v.mail.subject.trim()), preheader: capFirst((v.mail.preheader ?? "").trim()), cta_url: campUrl(v.mail.cta_url) || link };
      return { ...v, mail: ml, html: varOk(v) ? campHtml(ml, x.lang, mm.signature) : undefined };
    }) }));
    const first = steps[0]?.variants.find((v) => v.html);
    const { mail: _old, ...rest } = mm;
    const { error } = await supabase.from("mk_recurring").update({
      name: x.name.trim() || "Campaign", list_id: listIds[0] ?? null, maya: { ...rest, seq: { ...mm.seq, steps }, list_ids: listIds }, lang: x.lang,
      sender_account: x.sender_account, from_address: x.from_address?.trim() || null, reply_to: x.reply_to?.trim() || null,
      max_per_send: Math.max(1, Math.min(2000, Math.round(x.max_per_send || 50))), avoid_days: Math.max(0, Math.round(x.avoid_days ?? 2)),
      series_avoid_days: mm.again ? mm.again * 30 : 36500, schedule: sched,
      emails: first ? [{ subject: first.mail.subject, preheader: first.mail.preheader || null, body_html: first.html }] : [],
      ...(x.status === "active" ? { next_at: (() => { const n = recNext(sched, Date.now()); return n ? new Date(n).toISOString() : null; })(), only_since: mm.start === "new" ? (x.only_since ?? new Date().toISOString()) : null } : {}),
      updated_at: new Date().toISOString(),
    }).eq("id", camp.id);
    if (error) { setErr(error.message); return false; }
    setD((y) => ({ ...y, list_id: listIds[0] ?? null, maya: { ...y.maya, list_ids: listIds, seq: { ...y.maya.seq, steps } } }));
    await onChanged(); return true;
  };
  const doSave = async () => { setBusy("save"); const ok = await save(); setBusy(null); if (ok) w.toast("Saved"); };
  const goBack = async () => { if (dirty && !(await save())) return; onBack(); };
  const flip = async () => {
    const on = d.status !== "active";
    setBusy("on");
    if ((dirty || on) && !(await save())) { setBusy(null); return; }
    if (on) {
      const probe = { ...d, maya: { ...m, list_ids: ids.length ? ids : m.list_ids } } as Camp;
      const why = notReady(probe, w);
      if (why) { setErr(why); setBusy(null); return; }
      const first = recNext(campSchedule(m, madridToday()) as SeriesSchedule, Date.now());
      if (!window.confirm(`Launch “${d.name}”?\n\nFirst send ${first ? fmtSend(first) : "soon"}: e-mail 1 to up to ${fmtN(d.max_per_send)} people, then ${rhythmText(m).toLowerCase()} at ${hourText(m.hour)} the follow-ups and the new people${m.again ? `; everyone starts again every ${m.again} months` : ""}.`)) { setBusy(null); return; }
    }
    const ok = await onToggle({ ...d, maya: { ...m, list_ids: ids } } as Camp);
    if (ok) setD((x) => ({ ...x, status: on ? "active" : "paused" }));
    setBusy(null);
  };

  /** Maya writes: the e-mail on screen (new / another angle / improved), a new version of it, or the next follow-up */
  const write = async (kind: "write" | "new" | "variant" | "improve", improve?: string) => {
    setAsk(null); setBusy(kind === "improve" ? "improve" : "write"); setErr(null);
    const names = [...plans.filter((p) => m.plans.includes(p.id)).map((p) => p.name), ...w.lists.filter((l) => m.lists.includes(l.id)).map((l) => l.name)];
    const k = sel.s + 1;
    const previous = seq.steps.slice(0, sel.s).map((s, i) => ({ email: i + 1, versions: s.variants.filter((v) => !v.retired).map((v) => { const x = statOf(i + 1, v.id); return { subject: v.mail.subject, opening: v.mail.paragraphs[0], sent: x?.sent ?? 0, reply_pct: x?.sent ? Math.round((1000 * x.replied) / x.sent) / 10 : null }; }) }));
    const r = await campWrite({
      goals: m.goals, links: Object.fromEntries(Object.entries(m.links).map(([kk, v]) => [kk, campUrl(v ?? "")])), notes: m.notes, lang: d.lang, company: w.me.company,
      audience: { name: names.join(", "), sample: people.map((p) => ({ job: p.job, company: p.company, country: p.country })) },
      previous: (kind === "new" || kind === "variant") && mail?.paragraphs.some((x) => x.trim()) ? { subject: mail.subject, paragraphs: mail.paragraphs } : null,
      ...(kind === "improve" && mail ? { improve, current: mail } : {}),
      sequence: { step: k, previous },
    });
    setBusy(null);
    if (r.error) { setErr(r.code === "ai_off" ? "The AI is switched off for your company — a platform administrator switches it on in Superadmin › AI. You can write the e-mail yourself." : r.error); return; }
    const ml: CampMail = { subject: r.subject, subjects: r.subjects ?? [], preheader: r.preheader ?? "", paragraphs: r.paragraphs ?? [], cta_label: r.cta_label ?? "", cta_url: r.cta_url || mainLink(m), why: r.why, ps: r.ps ?? "" };
    if (kind === "variant") {
      const id = nextLetter(cs.variants);
      setSeq((x) => ({ ...x, ab: true, steps: x.steps.map((s, i) => (i !== sel.s ? s : { ...s, variants: [...s.variants, { id, mail: ml, by: "maya", written_at: new Date().toISOString() }] })) }));
      setSel({ s: sel.s, v: cs.variants.length });
    } else if (cv) setVar(sel.s, sel.v, { mail: ml, by: "maya", written_at: new Date().toISOString() });
    else setSeq((x) => ({ ...x, steps: x.steps.map((s, i) => (i !== sel.s ? s : { ...s, variants: [{ id: "A", mail: ml, by: "maya", written_at: new Date().toISOString() }] })) }));
    if (kind === "improve") setImp(null);
    w.toast(kind === "improve" ? `${AGENT.name} improved it — read it with real names on the right` : kind === "variant" ? `${AGENT.name} wrote another version — both go out, the best one stays` : `${AGENT.name} wrote it — read it with real names on the right, change what you like`);
  };
  const addStep = () => {
    if (seq.steps.length >= 6) return;
    setSeq((x) => ({ ...x, max: Math.max(x.max, x.steps.length + 1), steps: [...x.steps, { id: `s${Date.now().toString(36)}`, wait_days: [0, 3, 4, 7, 10, 14][x.steps.length] ?? 7, variants: [] }] }));
    setSel({ s: seq.steps.length, v: 0 });
  };
  const dropStep = (i: number) => { if (i === 0) return; setSeq((x) => ({ ...x, steps: x.steps.filter((_, j) => j !== i) })); setSel({ s: Math.max(0, i - 1), v: 0 }); };
  const dropVar = (i: number, j: number) => { setSeq((x) => ({ ...x, steps: x.steps.map((s, k) => (k !== i ? s : { ...s, variants: s.variants.filter((_, l) => l !== j) })) })); setSel({ s: i, v: 0 }); };
  const toggleGoal = (g: CampGoal) => { const has = m.goals.includes(g); const nx = has ? m.goals.filter((x) => x !== g) : [...m.goals, g]; if (nx.length) setM({ goals: nx }); };
  const toggleIn = (k: "lists" | "plans", id: string) => setM({ [k]: m[k].includes(id) ? m[k].filter((x) => x !== id) : [...m[k], id] } as Partial<CampMaya>);

  const p0 = people[who] ?? { first_name: "Ana", last_name: "García", company: "Acme", job: "CFO", email: "ana@acme.com" };
  const html = mail ? campFill(campHtml({ ...mail, cta_url: campUrl(mail.cta_url) || mainLink(m) }, d.lang, m.signature), p0) : "";
  const acc = w.accounts.find((a) => a.id === d.sender_account);
  const fromText = acc?.email ?? (d.sender_account ? "—" : w.outlookMail ?? "Choose a mailbox");
  const isOn = d.status === "active";
  const nWho = m.lists.length + m.plans.length;
  const written = seq.steps.filter((s) => s.variants.some(varOk)).length;
  const STEPS: { k: Step; n: number; label: string; sub: string; done: boolean }[] = [
    { k: "who", n: 1, label: "Goal & who", sub: nWho ? `${m.goals.map(goalName)[0]} · ${reach == null ? "…" : fmtN(reach)} people` : "what and to whom", done: nWho > 0 },
    { k: "mails", n: 2, label: "The e-mails", sub: written ? `${written} written${seq.auto ? ` · ${AGENT.name} writes up to ${seq.max}` : ""}` : "not written yet", done: written > 0 },
    { k: "send", n: 3, label: "Sending", sub: `${rhythmText(m)} · ${hourText(m.hour)}`, done: !!(d.sender_account || w.outlookMail) },
  ];
  const at = STEPS.findIndex((x) => x.k === step);
  const next = () => setStep(STEPS[Math.min(STEPS.length - 1, at + 1)].k);
  const prev = () => setStep(STEPS[Math.max(0, at - 1)].k);
  const waitText = (i: number, s: SeqStep) => (i === 0 ? "When they come in" : `${s.wait_days} days later, if no reply`);

  const tools = (
    <div className="em-tools mg-tools gp-tools">
      <button type="button" className="mg-btn" onClick={() => void doSave()} disabled={!dirty || !!busy}>{busy === "save" ? "Saving…" : dirty ? "Save" : "Saved"}</button>
      <button type="button" className="gp-newb" onClick={onNew} title="New campaign" aria-label="New campaign">{I.plus}</button>
    </div>
  );
  const foot = (last = false) => (
    <footer className="gp-foot gc-foot">
      {at > 0 ? <button type="button" className="gp-back" onClick={prev}>Back</button> : <span />}<span className="mg-grow" />
      {last ? (
        !isOn && <button type="button" className="gp-go is-lime" onClick={() => void flip()} disabled={!!busy}><span>{busy === "on" ? "Launching…" : "Launch"}</span><i>{I.arrow}</i></button>
      ) : <button type="button" className="gp-go" onClick={next}><span>Next</span><i>{I.arrow}</i></button>}
    </footer>
  );
  const aiAsk = (kind: "write" | "new" | "variant") => (
    <span className="gc-ask">{I.spark}<span>{about === false ? `${AGENT.name} uses the AI — fill in About your company first for a better e-mail.` : `${AGENT.name} uses the AI to write it.`}</span>
      <button type="button" className="mg-btn is-ghost" onClick={() => setAsk(null)}>Cancel</button>
      <button type="button" className="gp-go is-lime gc-wb" onClick={() => void write(kind)}><span>Write it</span><i>{I.spark}</i></button>
    </span>
  );

  return (
    <div className="mkx-page mg gp is-steps gc">
      {w.bar && createPortal(tools, w.bar)}
      <section className="gp-band" style={stag(0)}>
        <i className="gp-glow" aria-hidden="true" />
        <div className="gp-id is-plan">
          <div className="gp-id-top">
            <button type="button" className="gp-back-b" onClick={() => void goBack()} aria-label="All campaigns" title="All campaigns">{I.back}</button>
            <input className="gp-name" value={d.name} onChange={(e) => setD((x) => ({ ...x, name: e.target.value }))} maxLength={80} aria-label="Campaign name" />
          </div>
        </div>
        <div className="gp-kpis">
          <div className="gp-kpi" style={stag(1)}><span>Sent</span><b>{fmtN(st?.sent ?? 0)}</b><em>{d.last_at ? fmtAgo(d.last_at) : "not yet"}</em></div>
          <div className="gp-kpi is-lime" style={stag(2)}><span>Opened</span><b>{pct(st?.opened ?? 0, st?.sent ?? 0)}</b><em>{`${fmtN(st?.opened ?? 0)} people`}</em></div>
          <div className="gp-kpi" style={stag(3)}><span>Clicked</span><b>{pct(st?.clicked ?? 0, st?.sent ?? 0)}</b><em>{`${fmtN(st?.clicked ?? 0)} people`}</em></div>
          <div className="gp-kpi" style={stag(4)}><span>Replied</span><b>{fmtN(st?.replied ?? 0)}</b><em>{pct(st?.replied ?? 0, st?.sent ?? 0)}</em></div>
        </div>
        <div className="gp-id-act is-side gc-launch">
          <button type="button" role="switch" aria-checked={isOn} className={`gc-go ${isOn ? "is-on" : ""}`} onClick={() => void flip()} disabled={!!busy}>
            <span className={`gp-swb ${isOn ? "is-on" : ""}`}><u /></span>
            <span><b>{isOn ? "On" : "Off"}</b><em>{isOn && d.next_at ? fmtSend(Date.parse(d.next_at)) : d.status === "paused" ? "paused" : "not launched"}</em></span>
          </button>
        </div>
      </section>

      <nav className="gp-steps gc-steps" style={stag(1)} aria-label="Steps">
        {STEPS.map((x, k) => (
          <button key={x.k} type="button" className={`${x.k === step ? "is-on" : ""} ${x.done ? "is-done" : ""}`} onClick={() => setStep(x.k)} aria-current={x.k === step ? "step" : undefined}>
            <i>{x.done && x.k !== step ? I.check : x.n}</i><span><b>{x.label}</b><em>{x.sub}</em></span>
            {k < STEPS.length - 1 && <u className={k < at ? "is-done" : ""} />}
          </button>
        ))}
      </nav>
      {(err || d.last_error) && <p className="gp-src-note is-slim gc-note">{I.warn}<span>{err ?? d.last_error}</span></p>}

      {/* ---------------- 1 · the goal and who gets it ---------------- */}
      {step === "who" && (
        <section className="gp-card gc-card" key="who" style={stag(2)}>
          <div className="gc-block">
            <div className="gc-bh"><span className="gc-num">1</span><b>What should they do?</b><em>One or more — the first is the main one</em></div>
            <div className="gc-goals">
              {GOALS.map((g) => {
                const k = m.goals.indexOf(g.k);
                return (
                  <button key={g.k} type="button" className={k >= 0 ? "is-on" : ""} aria-pressed={k >= 0} onClick={() => toggleGoal(g.k)}>
                    <i>{GOAL_ICO[g.k]}</i><b>{g.label}</b>{k >= 0 && <u>{k === 0 ? "Main" : k + 1}</u>}
                  </button>
                );
              })}
            </div>
            {m.goals.some((g) => g !== "reply") && (
              <div className="gc-links">
                {m.goals.filter((g) => g !== "reply").map((g) => (
                  <label key={g} className="gc-link"><span>{GOAL_ICO[g]}{goalName(g)}</span>
                    <span className="gc-lrow">
                      <input className="gc-in" value={m.links[g] ?? ""} onChange={(e) => setM({ links: { ...m.links, [g]: e.target.value } })} placeholder={GOALS.find((x) => x.k === g)?.url} aria-label={`Link · ${goalName(g)}`} />
                      {g === "demo" && myBk && <button type="button" className={`gc-own ${m.links.demo === myBk ? "is-on" : ""}`} onClick={() => setM({ links: { ...m.links, demo: myBk } })} title={myBk}>{I.cal}<span>My booking page</span></button>}
                    </span>
                  </label>
                ))}
              </div>
            )}
            <input className="gc-in" value={m.notes} onChange={(e) => setM({ notes: e.target.value })} placeholder="Anything Maya should say or avoid (optional)" maxLength={600} aria-label="Notes for Maya" />
          </div>
          <div className="gc-block">
            <div className="gc-bh"><span className="gc-num">2</span><b>Who gets it</b><em>{reach == null ? "…" : `${fmtN(reach)} people with an e-mail · each one counted once`}</em></div>
            {plans.length > 0 && (
              <div className="gc-plans">
                {plans.map((p) => {
                  const on = m.plans.includes(p.id);
                  return (
                    <button key={p.id} type="button" className={on ? "is-on" : ""} aria-pressed={on} onClick={() => toggleIn("plans", p.id)}>
                      <i className="gc-ck">{on && I.check}</i><span><b>{p.name}</b><em>{`${AGENT.name}'s search · ${fmtN(p.imported)} with e-mail`}</em></span>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="gc-lhead"><span>Your lists</span><label className="gc-q">{I.search}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search lists" /></label></div>
            <div className="gc-lists">
              {shown.map((l) => {
                const on = m.lists.includes(l.id);
                return (
                  <button key={l.id} type="button" className={on ? "is-on" : ""} aria-pressed={on} onClick={() => toggleIn("lists", l.id)}>
                    <i className="gc-ck">{on && I.check}</i><b>{l.name}</b><em>{l.member_count != null ? fmtN(l.member_count) : l.kind === "dynamic" ? "dynamic" : ""}</em>
                  </button>
                );
              })}
              {!shown.length && <p className="gc-hint">No lists with that name.</p>}
            </div>
            <div className="gc-row"><span>Start with</span><div className="gp-seg">{([["all", "Everyone, then the new ones"], ["new", "Only new ones from now"]] as const).map(([k, l]) => <button key={k} type="button" className={m.start === k ? "is-on" : ""} onClick={() => setM({ start: k })}>{l}</button>)}</div></div>
          </div>
          {foot()}
        </section>
      )}

      {/* ---------------- 2 · the e-mails: the sequence ---------------- */}
      {step === "mails" && (
        <section className="gp-card gc-card gc-mailsx" key="mails" style={stag(2)}>
          <div className="gc-auto">
            <button type="button" role="switch" aria-checked={seq.auto} className={`gc-opt ${seq.auto ? "is-on" : ""}`} onClick={() => setSeq((x) => ({ ...x, auto: !x.auto }))}>
              <span className={`gp-swb ${seq.auto ? "is-on" : ""}`}><u /></span>
              <span><b>{`${AGENT.name} writes the follow-ups and learns`}</b><em>From opens, clicks and replies · uses the AI</em></span>
            </button>
            <button type="button" role="switch" aria-checked={seq.ab} className={`gc-opt ${seq.ab ? "is-on" : ""}`} onClick={() => setSeq((x) => ({ ...x, ab: !x.ab }))}>
              <span className={`gp-swb ${seq.ab ? "is-on" : ""}`}><u /></span>
              <span><b>Test versions (A/B)</b><em>The best one stays, a new one tries to beat it</em></span>
            </button>
            <label className="gc-max"><span>Up to</span><Select size="sm" value={String(seq.max)} onChange={(v) => setSeq((x) => ({ ...x, max: Number(v) }))} options={[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: n === 1 ? "1 e-mail" : `${n} e-mails` }))} /></label>
          </div>
          <div className="gc-seq">
            {/* the sequence, top to bottom */}
            <ol className="gc-tl">
              {seq.steps.map((s, i) => {
                const live = s.variants.filter((v) => !v.retired);
                return (
                  <li key={s.id} className={`${sel.s === i ? "is-on" : ""} ${s.variants.some(varOk) ? "is-done" : ""}`}>
                    <button type="button" className="gc-tl-h" onClick={() => setSel({ s: i, v: Math.max(0, s.variants.findIndex((v) => !v.retired)) })}>
                      <i>{i + 1}</i>
                      <span><b>{s.variants.find((v) => !v.retired)?.mail.subject || `E-mail ${i + 1}`}</b><em>{waitText(i, s)}</em></span>
                    </button>
                    {i > 0 && sel.s === i && (
                      <span className="gc-wait"><Select size="sm" value={String(s.wait_days)} onChange={(v) => setSeq((x) => ({ ...x, steps: x.steps.map((y, j) => (j === i ? { ...y, wait_days: Number(v) } : y)) }))} options={SEQ_WAITS.map((n) => ({ value: String(n), label: `${n} days later` }))} /></span>
                    )}
                    {s.variants.length > 0 && (
                      <span className="gc-vars">
                        {s.variants.map((v, j) => {
                          const x = statOf(i + 1, v.id);
                          return (
                            <button key={v.id} type="button" className={`${sel.s === i && sel.v === j ? "is-on" : ""} ${v.retired ? "is-out" : ""} ${v.winner_at ? "is-win" : ""}`} onClick={() => setSel({ s: i, v: j })}
                              title={v.retired ? "Retired — another version did better" : v.winner_at ? "The best so far" : undefined}>
                              <b>{v.id}</b>{x?.sent ? <em>{`${pctOf(x.replied, x.sent)} replied · ${fmtN(x.sent)}`}</em> : <em>{v.by === "you" ? "by you" : `by ${AGENT.name}`}</em>}
                            </button>
                          );
                        })}
                      </span>
                    )}
                    {!live.length && s.variants.length === 0 && <span className="gc-tl-empty">{i > 0 && seq.auto ? `${AGENT.name} writes it when the first people reach it` : "Not written yet"}</span>}
                  </li>
                );
              })}
              {seq.steps.length < 6 && <li className="gc-tl-add"><button type="button" onClick={addStep}>{I.plus}<span>Add a follow-up</span></button></li>}
            </ol>

            {/* the e-mail on screen: write, improve, versions; and three real people */}
            <div className="gc-ed">
              <div className="gc-mh">
                <span><b>{`E-mail ${sel.s + 1}${cv ? ` · version ${cv.id}` : ""}`}</b><em>{mail?.why || waitText(sel.s, cs)}</em></span>
                {ask ? aiAsk(ask) : (
                  <span className="gc-mh-a">
                    {sel.s > 0 && <button type="button" className="gc-ib" onClick={() => dropStep(sel.s)} title="Remove this e-mail" aria-label="Remove this e-mail">{I.trash}</button>}
                    {cv && cs.variants.length > 1 && <button type="button" className="gc-ib" onClick={() => dropVar(sel.s, sel.v)} title="Remove this version" aria-label="Remove this version">{I.x}</button>}
                    {!mail && <button type="button" className="mg-btn is-ghost" onClick={() => setSeq((x) => ({ ...x, steps: x.steps.map((s, i) => (i !== sel.s ? s : { ...s, variants: [{ id: "A", mail: blankMail(mainLink(m)), by: "you" }] })) }))}>Write it myself</button>}
                    {mail && imp == null && <button type="button" className="mg-btn is-ghost gc-impb" onClick={() => setImp("")} disabled={!!busy}>{I.spark}<span>Improve</span></button>}
                    {mail && <button type="button" className="mg-btn is-ghost gc-impb" onClick={() => setAsk("variant")} disabled={!!busy} title="Another version that goes out too — the best one stays">{I.plus}<span>Version</span></button>}
                    <button type="button" className="gp-go is-lime gc-wb" onClick={() => setAsk(mail ? "new" : "write")} disabled={!!busy}>
                      <span>{busy === "write" ? "Writing…" : mail ? "Another angle" : `${AGENT.name} writes it`}</span><i>{busy === "write" ? <span className="mg-spin is-sm" /> : I.spark}</i>
                    </button>
                  </span>
                )}
              </div>
              {mail && imp != null && (
                <div className="gc-imp">
                  <div className="gc-imp-r">
                    <i>{I.spark}</i>
                    <input autoFocus value={imp} onChange={(e) => setImp(e.target.value)} maxLength={600} aria-label="What should Maya change?"
                      placeholder="What should Maya change? e.g. more direct, mention the 3-day close, a shorter subject"
                      onKeyDown={(e) => { if (e.key === "Enter" && imp.trim() && busy !== "improve") void write("improve", imp.trim()); if (e.key === "Escape") setImp(null); }} />
                    <button type="button" className="mg-btn is-ghost" onClick={() => setImp(null)} disabled={busy === "improve"}>Cancel</button>
                    <button type="button" className="gp-go is-lime gc-wb" onClick={() => void write("improve", imp.trim())} disabled={!imp.trim() || busy === "improve"}>
                      <span>{busy === "improve" ? "Improving…" : "Improve"}</span><i>{busy === "improve" ? <span className="mg-spin is-sm" /> : I.spark}</i>
                    </button>
                  </div>
                  <div className="gc-imp-s">
                    {["More direct", "Shorter", "More personal", "A stronger subject", "Less salesy", "Add a concrete result"].map((x) => <button key={x} type="button" onClick={(e) => { const t = (e.currentTarget.textContent || x).trim(); setImp((v) => (v?.trim() ? `${v.trim()}, ${t.charAt(0).toLowerCase()}${t.slice(1)}` : t)); }}>{x}</button>)}
                    <em>Uses the AI · keeps what you don't ask to change</em>
                  </div>
                </div>
              )}
              {!mail ? (
                <div className="gc-empty">
                  <i>{I.spark}</i>
                  <b>{sel.s === 0 ? `${AGENT.name} writes the first e-mail from your goals and who gets it` : `E-mail ${sel.s + 1} goes to those who didn't reply`}</b>
                  <em>{sel.s === 0 ? "Everyone who comes in gets it first. You read it with real names before anything goes out." : seq.auto ? `${AGENT.name} writes it by herself when the first people reach it, learning from how the earlier ones did — or write it now.` : "Write it now, or let Maya write it."}</em>
                </div>
              ) : (
                <div className="gc-mb">
                  <div className="gc-edit">
                    <label className="gc-f"><span>Subject</span><input className="gc-in" value={mail.subject} onChange={(e) => setMail({ subject: e.target.value })} maxLength={120} /></label>
                    {(mail.subjects ?? []).some((x) => x !== mail.subject) && <div className="gc-alts">{(mail.subjects ?? []).filter((x) => x !== mail.subject).map((x) => <button key={x} type="button" onClick={() => setMail({ subject: x, subjects: [mail.subject, ...(mail.subjects ?? []).filter((y) => y !== x)] })} title="Use this subject">{x}</button>)}</div>}
                    <label className="gc-f"><span>Preview line</span><input className="gc-in" value={mail.preheader} onChange={(e) => setMail({ preheader: e.target.value })} maxLength={140} /></label>
                    <label className="gc-f"><span>Text <em>a blank line between paragraphs · "- " at the start of a line for a list</em></span>
                      <textarea className="gc-in gc-ta" value={mail.paragraphs.join("\n\n")} onChange={(e) => setMail({ paragraphs: e.target.value.split(/\n\s*\n/) })} />
                    </label>
                    {m.goals.some((g) => g !== "reply") && (
                      <div className="gc-two">
                        <label className="gc-f"><span>Button</span><input className="gc-in" value={mail.cta_label} onChange={(e) => setMail({ cta_label: e.target.value })} maxLength={60} /></label>
                        <label className="gc-f"><span>Goes to</span><input className="gc-in" value={mail.cta_url} onChange={(e) => setMail({ cta_url: e.target.value })} placeholder={mainLink(m) || "https://…"} /></label>
                      </div>
                    )}
                    <label className="gc-f"><span>P.S.</span><input className="gc-in" value={mail.ps ?? ""} onChange={(e) => setMail({ ps: e.target.value })} maxLength={300} placeholder="Optional — after the signature" /></label>
                  </div>
                  <div className="gc-prev">
                    <div className="gc-who" role="tablist">
                      {(people.length ? people : [p0 as Sample]).map((p, k) => (
                        <button key={p.contact_id ?? k} type="button" role="tab" aria-selected={who === k} className={who === k ? "is-on" : ""} onClick={() => setWho(k)}>
                          <i>{(p.first_name || "?").slice(0, 1).toUpperCase()}</i><span><b>{[p.first_name, p.last_name].filter(Boolean).join(" ")}</b><em>{[p.job, p.company].filter(Boolean).join(" · ") || p.email}</em></span>
                        </button>
                      ))}
                    </div>
                    <div className="gc-env">
                      <span><small>From</small>{fromText}</span>
                      <span><small>To</small>{p0.email}</span>
                      <b>{campFill(capFirst(mail.subject), p0).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"') || "(no subject)"}</b>
                      {mail.preheader && <em>{mail.preheader}</em>}
                    </div>
                    <div className="gc-html" dangerouslySetInnerHTML={{ __html: html }} />
                    {!people.length && <p className="gc-hint">{ids.length ? "Nobody with a name and e-mail in these lists yet — shown with an example." : "Choose who gets it to see it with real people."}</p>}
                  </div>
                </div>
              )}
            </div>
          </div>
          {foot()}
        </section>
      )}

      {/* ---------------- 3 · sending ---------------- */}
      {step === "send" && (
        <section className="gp-card gc-card" key="send" style={stag(2)}>
          <div className="gc-when">
            <div className="gp-tile"><span>It goes</span>
              <div className="gp-seg">{RHYTHM.map(([k, l]) => <button key={k} type="button" className={m.rhythm === k ? "is-on" : ""} onClick={() => setM({ rhythm: k })}>{l}</button>)}</div>
              <div className="gp-at">
                {m.rhythm === "weekly" && <span className="gp-days" role="group" aria-label="Days">{DAYS.map((x) => {
                  const on = m.days.includes(x.n);
                  return <button key={x.n} type="button" className={on ? "is-on" : ""} aria-pressed={on} title={x.l} onClick={() => { const nx = on ? m.days.filter((n) => n !== x.n) : [...m.days, x.n].sort((a, b) => a - b); if (nx.length) setM({ days: nx }); }}>{x.s}</button>;
                })}</span>}
                <span className="gp-hour"><Select value={String(m.hour)} onChange={(v) => setM({ hour: Number(v) })} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourText(h) }))} /></span>
              </div>
              <em>new people and the follow-ups that are due</em>
            </div>
            <div className="gp-tile"><span>Everyone again</span>
              <div className="gp-seg">{AGAIN.map(([k, l]) => <button key={k} type="button" className={m.again === k ? "is-on" : ""} onClick={() => setM({ again: k })}>{l}</button>)}</div>
              <em>{m.again ? `a new round from e-mail 1 every ${m.again} months` : "each person goes through it once"}</em>
            </div>
            <div className="gp-tile"><span>At most a day</span>
              <NumInput type="number" min={1} max={2000} value={d.max_per_send || ""} onChange={(e) => setD((x) => ({ ...x, max_per_send: Math.max(0, Math.min(2000, Math.round(Number(e.target.value) || 0))) }))} onBlur={() => setD((x) => ({ ...x, max_per_send: Math.max(1, x.max_per_send || 50) }))} />
              <em>start low · a new mailbox ~50</em>
            </div>
            <div className="gp-tile"><span>From</span>
              <Select value={d.sender_account ?? ""} onChange={(v) => setD((x) => ({ ...x, sender_account: v || null }))} placeholder="Choose a mailbox…"
                options={[...(w.outlookMail ? [{ value: "", label: w.outlookMail, hint: "Your Outlook" }] : []),
                  ...w.accounts.map((a) => ({ value: a.id, label: a.email, hint: a.status === "error" ? "Sign in again in Integrations" : a.kind === "gmail" ? "Gmail" : a.kind === "ionos" ? "IONOS" : "Outlook", disabled: a.status === "error" }))]} />
              <em>{w.accounts.length || w.outlookMail ? "replies come back to it" : "connect one in Settings › Integrations"}</em>
            </div>
            <div className="gp-tile"><span>Language</span>
              <div className="gp-seg">{LANGS.map(([k, l]) => <button key={k} type="button" className={d.lang === k ? "is-on" : ""} onClick={() => setD((x) => ({ ...x, lang: k }))}>{l}</button>)}</div>
              <em>of the e-mails</em>
            </div>
            <div className="gp-tile"><span>Signature</span>
              <textarea className="gc-in gc-sig" rows={2} value={m.signature} onChange={(e) => setM({ signature: e.target.value })} placeholder={"Inder\nKonsolidator"} aria-label="Signature" />
            </div>
          </div>
          {foot(true)}
        </section>
      )}
    </div>
  );
}
