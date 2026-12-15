/* =====================================================================
   Maya › Campaigns (Base, 2026-12-08, SQL 193 + 194) — automatic e-mail campaigns.
   Four steps, like Find people: the GOALS (several; the first is the main one), WHO (lists and Maya's own searches,
   several), WHEN (every day / weekdays / some days at an hour, everyone again every N months, at most N a day, from
   which mailbox) and the E-MAIL (Maya writes it — she asks before using the AI — shown with three real people).
   Each campaign is a series (mk_recurring, kind "maya") with one e-mail that repeats; the server sends each date to
   the people of its lists this campaign hasn't e-mailed yet (or not in N months) — the app needn't be open.
   ===================================================================== */
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../../../components/api/supabase";
import Select from "../../../../framework/Select";
import { NumInput } from "../../../../framework/NumInput";
import { AGENT } from "./MkAgent";
import { recNext, madridToday, fmtSend, type SeriesSchedule } from "../series/series";
import {
  aboutFilled, loadAbout, capFirst, campFill, campHtml, campSchedule, campUrl, campWrite, CAMP_COLS, fmtAgo, fmtN, GOALS, hourText, listsReach, listsSample, mainLink, mayaOf, blankMaya,
  seqStats, addPeriod, MAIL_LANGS, campTranslate, langOf, listsCountries, srcKey, type CampTr, addSender, type SenderBox, againUnit, sigOf, listsCounts, listsPeople, type ListCounts, type ListPerson, campPeople, type CampPerson, againText, roundDate, campAi, campLists, campDemos, type CampAi, type CampList, roundFrom, roundNow, takeCampWant, useMayaNew,
  mailConv, PHASE, type MailConv, type MailMsg, sendModel, stNext, stTop, type StModel,
  type Camp, type CampGoal, type CampMail, type CampMaya, type CampSeq, type GrowWorld, type Sample, type SeqRound, type SeqStat, type SeqStep, type SeqVar,
} from "./grow";
import { SignatureManager, cleanSignature, useSignatures } from "../../../homepage/shared/MailSignatures";
import { LiaModal, type PrivacyRow } from "./MkPrivacy";
import "./MkGrow.css";
import "./MkPeopleStatus.css";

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
  down: P(<path d="m6 9 6 6 6-6" />),
  clock: P(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
  gauge: P(<><path d="M4.5 16a8 8 0 1 1 15 0" /><path d="m12 13 3.5-4" /><circle cx="12" cy="13.5" r="1.2" /></>),
  globe: P(<><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.6 2.5 2.6 14.5 0 17M12 3.5c-2.6 2.5-2.6 14.5 0 17" /></>),
  pen: P(<><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></>),
  hand: P(<><path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12M11 11.5V5a1.5 1.5 0 0 1 3 0v6.5M14 11.5V7a1.5 1.5 0 0 1 3 0v6.5c0 4-2.5 6.5-6 6.5-2.6 0-4.2-1.4-5.4-3.6L4 13.5a1.5 1.5 0 0 1 2.6-1.5L8 14" /></>),
  eye: P(<><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>),
  link: P(<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />),
  wide: P(<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" />), narrow: P(<path d="M20 4l-6 6M14 5v5h5M4 20l6-6M10 19v-5H5" />),
  chart: P(<path d="M4 20V11M10 20V5M16 20v-6M21 20H3" />),
  wand: P(<><path d="m4 20 11-11M13 7l2 2" /><path d="M18 3v3M16.5 4.5h3M20 10v2M19 11h2M8 3v2M7 4h2" /></>),
  ab: P(<><rect x="3" y="5" width="8" height="14" rx="2" /><rect x="13" y="5" width="8" height="14" rx="2" /><path d="M5.5 15l1.5-5 1.5 5M5.9 13.5h2.2M15.5 10h1.8a1.2 1.2 0 0 1 0 2.4h-1.8V10zm0 2.4h2.1a1.3 1.3 0 0 1 0 2.6h-2.1z" /></>),
};
const GOAL_ICO: Record<CampGoal, ReactNode> = { demo: I.cal, buy: I.cart, reply: I.reply, form: I.form, content: I.doc, event: I.event };
const stag = (i: number) => ({ ["--i" as string]: i }) as CSSProperties;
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
function notReady(c: Camp, w: GrowWorld, needMail = true): string | null {
  const m = c.maya;
  if (!(m.list_ids ?? []).length && !c.list_id) return "Choose who gets it — a list or one of Maya's searches.";
  const first = (m.seq?.steps?.[0]?.variants ?? []).find((v) => !v.retired && v.mail?.subject?.trim() && v.mail.paragraphs.some((x) => x.trim()));
  if (!first && needMail) return "Open the campaign to launch it — Maya writes e-mail 1 then.";
  if (m.goals.some((g) => g !== "reply") && !mainLink(m) && !(first && campUrl(first.mail.cta_url))) return "Add the link of the main goal (where the button takes them).";
  if (!(m.senders ? m.senders.length : c.sender_account || w.outlookMail)) return "Choose the mailbox it's sent from — or add a new one in Sending.";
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
    const want = takeCampWant();
    setCamps(xs); setPlans(ps); setPid((cur) => { const x = want ?? cur; return x && xs.some((c) => c.id === x) ? x : null; });
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // a notification while Campaigns is already open: go to that campaign
  useEffect(() => { const on = () => { const id = takeCampWant(); if (id) setPid(id); }; window.addEventListener("next:mk-camp", on); return () => window.removeEventListener("next:mk-camp", on); }, []);
  const make = async () => {
    const m = blankMaya(w.me.company);
    const { data, error } = await supabase.from("mk_recurring").insert({
      kind: "maya", name: "New campaign", status: "draft", ai: false, emails: [], after_last: "repeat", folder: AGENT.name, lang: "es",
      maya: m, avoid_days: 2, max_per_send: 2000, series_avoid_days: 90, schedule: campSchedule(m, madridToday()),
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
    const next = on ? await campNextAt(c.maya, sched) : null;
    // round 1 starts the first time it's switched on: "everyone again" counts from that day
    let maya: Record<string, unknown> | null = null;
    if (on && !c.maya.again_from) { const { data: cur } = await supabase.from("mk_recurring").select("maya").eq("id", c.id).single(); if (cur) maya = { ...((cur as { maya: Record<string, unknown> }).maya ?? {}), again_from: madridToday() }; }
    const { error } = await supabase.from("mk_recurring").update({
      ...(maya ? { maya } : {}), status: on ? "active" : "paused", schedule: sched, next_at: on && next ? new Date(next).toISOString() : c.next_at,
      ...(on ? { only_since: c.maya.start === "new" ? (c.only_since ?? new Date().toISOString()) : null } : {}), updated_at: new Date().toISOString(),
    }).eq("id", c.id);
    if (error) { w.toast(error.message); return false; }
    w.toast(on ? `On — first send ${next ? fmtSend(next) : "soon"}` : "Paused — nothing more goes out until you switch it on");
    await load(); return true;
  };
  const camp = camps?.find((c) => c.id === pid) ?? null;
  useMayaNew("campaign", () => void make()); // "New campaign" in Maya's Actions menu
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
                <span><b>{isOn ? rhythmText(c.maya) : c.status === "paused" ? "Paused" : "Off"}</b><em><i>{hourText(c.maya.hour)}</i><i>·</i><i>{againText(c.maya)}</i></em></span>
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

/* ================================================================== a number that counts up */
/** a number that counts up to its new value */
function CountUp({ value }: { value: number | null }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (value == null) return;
    const a = from.current, b = value, t0 = performance.now();
    let raf = 0;
    const step = (t: number) => { const k = Math.min(1, (t - t0) / 700), e = 1 - Math.pow(1 - k, 3); setShown(Math.round(a + (b - a) * e)); if (k < 1) raf = requestAnimationFrame(step); else from.current = b; };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{value == null ? "…" : fmtN(shown)}</>;
}

/* ================================================================== a dropdown that picks several (goals, who gets it) */
interface PickOpt { value: string; label: string; hint?: string; ico?: ReactNode; group?: string }
/** a new sending mailbox, right here: any SMTP address of yours — the password goes straight to the server and never comes back */
const BOX_HOSTS: [string, string, string, number][] = [["ionos", "IONOS", "", 465], ["google", "Google Workspace", "smtp.gmail.com", 465], ["ms", "Microsoft 365", "smtp.office365.com", 587], ["zoho", "Zoho", "smtp.zoho.eu", 465], ["other", "Other", "", 465]];
function NewBox({ onAdded, onCancel }: { onAdded: (a: SenderBox) => void; onCancel: () => void }) {
  const [email, setEmail] = useState(""); const [pass, setPass] = useState(""); const [name, setName] = useState("");
  const [srv, setSrv] = useState("ionos"); const [host, setHost] = useState(""); const [port, setPort] = useState("465");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim()) && !!pass && (srv !== "other" || !!host.trim());
  const go = async () => {
    if (!ok || busy) return;
    const h = BOX_HOSTS.find((x) => x[0] === srv)!;
    setBusy(true); setErr(null);
    const r = await addSender({ email: email.trim(), password: pass, name: name.trim() || undefined, host: srv === "other" ? host.trim() : h[2] || undefined, port: srv === "other" ? Number(port) || 465 : h[3] });
    setBusy(false); setPass("");
    if (r.error || !r.account) { setErr(r.error ?? "The server didn't accept the address and password."); return; }
    onAdded(r.account);
  };
  return (
    <form className="mcv-newbox" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <div className="mcv-newbox-h">{I.mail}<span><b>A sending mailbox of your own</b><em>A second domain or address just for campaigns — so your main account never gets burned</em></span>
        <button type="button" className="mcv-x" onClick={onCancel} aria-label="Cancel" title="Cancel">{I.x}</button></div>
      <div className="gp-seg mcv-seg is-hosts">{BOX_HOSTS.map(([k, l]) => <button key={k} type="button" className={srv === k ? "is-on" : ""} onClick={() => { setSrv(k); setPort(String(BOX_HOSTS.find((x) => x[0] === k)![3])); }}>{l}</button>)}</div>
      <div className="mcv-newbox-g">
        <label><span>E-mail address</span><input type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="hola@tu-otro-dominio.com" /></label>
        <label><span>{srv === "google" || srv === "ms" ? "App password" : "Password"}</span><input type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="••••••••" /></label>
        <label><span>Name they see <em>optional</em></span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Inder · Konsolidator" /></label>
        {srv === "other" && <label><span>SMTP server</span><input value={host} onChange={(e) => setHost(e.target.value)} placeholder="smtp.yourdomain.com" /></label>}
        {srv === "other" && <label className="is-port"><span>Port</span><input inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} /></label>}
      </div>
      {(srv === "google" || srv === "ms") && <p className="mcv-newbox-n">{srv === "google" ? "Google Workspace: turn on 2-step verification and make an app password (Google Account › Security › App passwords)." : "Microsoft 365: SMTP AUTH must be on for the mailbox (admin centre › the user › Mail › Manage e-mail apps)."}</p>}
      <div className="mcv-newbox-f">
        <em>{I.check}The server signs in once to check it and keeps the password; Next never shows it again.</em>
        <button type="submit" className="gp-go is-lime mcv-wb" disabled={!ok || busy}><span>{busy ? "Checking…" : "Connect it"}</span><i>{busy ? <span className="mg-spin is-sm" /> : I.arrow}</i></button>
      </div>
      {err && <p className="mcv-newbox-e">{I.warn}<span>{err}</span></p>}
    </form>
  );
}

/** one setting: an icon, what it is (and a line), and its control on the right — or under it (col); sub = part of the one above */
function SetRow({ ico, label, hint, sub = false, col = false, aside, children }: { ico?: ReactNode; label: string; hint?: string; sub?: boolean; col?: boolean; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className={`mcv-set ${sub ? "is-sub" : ""} ${col ? "is-col" : ""}`}>
      {ico ? <i>{ico}</i> : <i aria-hidden="true" />}
      <span><b>{label}</b>{hint && <em>{hint}</em>}</span>
      {aside && <div className="mcv-set-a">{aside}</div>}
      <div className="mcv-set-c">{children}</div>
    </div>
  );
}

/** a signature's pasted pictures (data:) to the public bucket form-assets (<company>/signatures/…), so Gmail & co. show them */
async function sigUpload(html: string): Promise<string> {
  const { data: t } = await supabase.rpc("current_tenant");
  if (!t) return html;
  let out = html;
  const found = [...new Set([...html.matchAll(/src=["'](data:image\/(png|jpe?g|gif|webp);base64,[^"']+)["']/gi)].map((m) => m[1]))];
  for (const uri of found) {
    try {
      const blob = await (await fetch(uri)).blob();
      const ext = (blob.type.split("/")[1] || "png").replace("jpeg", "jpg");
      const path = `${t as string}/signatures/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error } = await supabase.storage.from("form-assets").upload(path, blob, { cacheControl: "31536000", upsert: false, contentType: blob.type });
      if (!error) out = out.split(uri).join(supabase.storage.from("form-assets").getPublicUrl(path).data.publicUrl);
    } catch { /* it stays inline */ }
  }
  return out;
}
/** the HTML signature: start from one of yours (or paste / write one in Signatures), edit its HTML, add a picture; see it as it goes */
function SigHtml({ value, onChange, toast }: { value: string; onChange: (v: string) => void; toast: (m: string) => void }) {
  const mine = useSignatures();
  const [manage, setManage] = useState(false);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const addPic = async (f: File) => {
    setBusy(true);
    const r = new FileReader();
    const uri: string = await new Promise((ok) => { r.onload = () => ok(String(r.result)); r.readAsDataURL(f); });
    const html = await sigUpload(`<img src="${uri}" alt="" style="max-width:220px;height:auto;display:block">`);
    setBusy(false);
    if (/src="data:/.test(html)) toast("The picture couldn't be uploaded — it stays inside the e-mail");
    onChange(`${value.trim()}${value.trim() ? "\n" : ""}${html}`);
  };
  return (
    <div className="mcv-sigh">
      <div className="mcv-sigh-bar">
        <span className="mcv-ctl-w"><Select size="sm" value="" placeholder={mine == null ? "Loading…" : mine.length ? "Use one of my signatures…" : "No saved signatures yet"} disabled={!mine?.length}
          onChange={(id) => { const s = mine?.find((x) => x.id === id); if (s) onChange(cleanSignature(s.html)); }} options={(mine ?? []).map((s) => ({ value: s.id, label: s.name, hint: s.isDefault ? "default" : undefined }))} aria-label="Use one of my signatures" /></span>
        <button type="button" className="mcv-sigb" onClick={() => file.current?.click()} disabled={busy} title="Add a picture (logo, photo)">{busy ? <span className="mg-spin is-sm" /> : I.plus}<span>Picture</span></button>
        <button type="button" className="mcv-sigb" onClick={() => setManage(true)} title="Paste one from Outlook or Gmail, write one, or bring it from Outlook">{I.pen}<span>My signatures</span></button>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void addPic(f); }} />
      </div>
      <div className="mcv-sigh-2">
        <textarea className="mcv-sig is-code" value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} placeholder={'<p><b>Inder Andrés</b><br>Konsolidator</p>'} aria-label="Signature HTML" />
        <div className="mcv-sigh-pv" dangerouslySetInnerHTML={{ __html: cleanSignature(value) || '<span style="color:#8a9a92">How it looks</span>' }} />
      </div>
      {manage && <SignatureManager onClose={() => setManage(false)} />}
    </div>
  );
}

/* ================================================================== one campaign, in three steps */
type Step = "goal" | "who" | "when" | "how" | "mails" | "people";
/** what each goal leads to, under its name on the goal's tile */
const GOAL_HINT: Record<CampGoal, string> = { demo: "A button to your booking page", buy: "To the product or pricing page", reply: "No button — a question at the end", form: "A button to a form", content: "A guide, a case or a video", event: "A button to the sign-up page" };
/** the days a new follow-up waits after the one before */
const SEQ_WAIT_OF = (n: number) => [0, 3, 4, 7, 10, 14][n] ?? 7;
const varOk = (v: SeqVar | undefined) => !!v && !v.retired && !!v.mail?.subject?.trim() && v.mail.paragraphs.some((x) => x.trim());
const mailOk = (x: CampMail | undefined | null) => !!x && !!x.subject?.trim() && x.paragraphs.some((p) => p.trim());
const blankMail = (url: string): CampMail => ({ subject: "", preheader: "", paragraphs: [""], cta_label: "", cta_url: url, ps: "" });
const nextLetter = (vs: SeqVar[]) => { const used = new Set(vs.map((v) => v.id)); for (let c = 65; c < 91; c++) { const L = String.fromCharCode(c); if (!used.has(L)) return L; } return `V${vs.length + 1}`; };
const fmtDay = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${day}T12:00:00Z`));
/** when Maya has to draft a round's e-mail: now (its round is open or its draft day came) or on its draft day */
function roundDue(m: CampMaya, from: string, today: string): string | null {
  if (!m.seq.auto || !m.again) return null;
  const cur = roundNow(m, from, today);
  for (const n of [cur, cur + 1]) {
    if (n < 2 || (m.seq.rounds ?? []).some((r) => r.n === n && mailOk(r.mail))) continue;
    const at = addPeriod(roundDate(m, from, n), -(m.draft_days ?? 3), "days");
    return at <= today ? new Date().toISOString() : `${at}T07:00:00Z`;
  }
  return null;
}

function CampView({ w, camp, plans, onBack, onChanged, onNew, onToggle }: { w: GrowWorld; camp: Camp; plans: PlanAud[]; onBack: () => void; onChanged: () => Promise<void>; onNew: () => void; onToggle: (c: Camp) => Promise<boolean> }) {
  const [d, setD] = useState<Camp>(camp);
  const m = d.maya, seq = m.seq;
  const setM = (p: Partial<CampMaya>) => setD((x) => ({ ...x, maya: { ...x.maya, ...p } }));
  const setSeq = (f: (s: CampSeq) => CampSeq) => setD((x) => ({ ...x, maya: { ...x.maya, seq: f(x.maya.seq) } }));
  /** the mailboxes it goes out from: picked ones, else the campaign's one mailbox (or your Outlook) */
  const senders: string[] = m.senders ?? (d.sender_account ? [d.sender_account] : w.outlookMail ? [""] : []);
  const [extra, setExtra] = useState<SenderBox[]>([]);
  const [newBox, setNewBox] = useState(false);
  /* the page never moves when you click or type: a click, a focus or a dropdown (which scrolls its option into view)
     could scroll the hub, the app or the window around this page; whatever moved outside the page goes back at once */
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const hold = () => {
      const el = pageRef.current; if (!el) return;
      const outs: [HTMLElement, number, number][] = [];
      for (let p = el as HTMLElement | null; p; p = p.parentElement) outs.push([p, p.scrollTop, p.scrollLeft]);
      const wy = window.scrollY, wx = window.scrollX;
      const put = () => {
        for (const [n, t, l] of outs) { if (n.scrollTop !== t) n.scrollTop = t; if (n.scrollLeft !== l) n.scrollLeft = l; }
        if (window.scrollY !== wy || window.scrollX !== wx) window.scrollTo(wx, wy);
      };
      requestAnimationFrame(put); window.setTimeout(put, 60); window.setTimeout(put, 260);
    };
    const evs = ["mousedown", "focusin", "keydown", "click"] as const;
    evs.forEach((e) => document.addEventListener(e, hold, true));
    return () => evs.forEach((e) => document.removeEventListener(e, hold, true));
  }, []);
  const boxOf = (id: string) => {
    if (!id) return { email: w.outlookMail ?? "Your Outlook", kind: "Your Outlook", bad: false };
    const a = w.accounts.find((x) => x.id === id);
    if (a) return { email: a.email, kind: a.status === "error" ? "Sign in again in Settings › Integrations" : a.kind === "gmail" ? "Gmail" : a.kind === "ionos" ? "IONOS · SMTP" : "Outlook", bad: a.status === "error" };
    const e = extra.find((x) => x.id === id);
    return e ? { email: e.email, kind: `SMTP · ${e.settings?.host ?? ""}`, bad: false } : { email: "A mailbox you no longer have", kind: "Remove it", bad: true };
  };
  const boxOpts = [
    ...(w.outlookMail && !senders.includes("") ? [{ value: "", label: w.outlookMail, hint: "Your Outlook" }] : []),
    ...w.accounts.filter((a) => !senders.includes(a.id)).map((a) => ({ value: a.id, label: a.email, hint: a.status === "error" ? "Sign in again in Integrations" : a.kind === "gmail" ? "Gmail" : a.kind === "ionos" ? "IONOS" : "Outlook", disabled: a.status === "error" })),
  ];
  /* launched: you land on the e-mails Maya writes; before that, on the goal */
  const [step, setStep] = useState<Step>(camp.status === "active" || (camp.sent_count ?? 0) > 0 ? "mails" : "goal");
  const [wq, setWq] = useState("");
  const [edit, setEdit] = useState(false);
  /* who got the e-mails (SQL 201): the rows, which group is open, the filter, the person picked */
  const [ppl, setPpl] = useState<CampPerson[]>([]);
  const [pplOk, setPplOk] = useState(false);
  const [openG, setOpenG] = useState<string | null>(null);
  const [pf, setPf] = useState<"all" | "replied" | "demo">("all");
  const [pSel, setPSel] = useState<CampPerson | null>(null);
  const [pq2, setPq2] = useState("");
  const [fE, setFE] = useState(0);
  const [fI, setFI] = useState("");
  /* the journey panel on the right of "Who got it": open or folded (kept per browser), what the AI cost, the lists */
  const [jrOpen, setJrOpen] = useState(() => { try { return localStorage.getItem("mk.camp.journey") !== "0"; } catch { return true; } });
  const [zk, setZk] = useState(0);
  const [aiRows, setAiRows] = useState<CampAi[] | null>(null);
  const [cLists, setCLists] = useState<CampList[] | null>(null);
  const [dHow, setDHow] = useState<Map<string, "link" | "last">>(new Map());
  useEffect(() => { if (step !== "people") return; let on = true; void Promise.all([campAi(camp.id), campLists(camp.id), campDemos(camp.id)]).then(([a, l, h]) => { if (on) { setAiRows(a); setCLists(l); setDHow(h); } }); return () => { on = false; }; }, [step, camp.id]);
  /** the board: the journey opened over "Who got it" (it grows out of the panel; "out" = closing) */
  const [jb, setJb] = useState<"off" | "on" | "out">("off");
  /* it grows out of the panel: the panel's width is where it starts from and where it folds back to */
  const jrRef = useRef<HTMLElement>(null);
  const [jbFrom, setJbFrom] = useState(372);
  const openBoard = () => { setJbFrom(jrRef.current?.offsetWidth || 372); setJb("on"); };
  const closeBoard = (then?: () => void) => {
    if (jb !== "on") return;
    const quiet = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    setJb("out"); window.setTimeout(() => { setJb("off"); then?.(); }, quiet ? 0 : 600);
  };
  useEffect(() => { if (jb !== "on") return; const k = (e: KeyboardEvent) => { if (e.key === "Escape") closeBoard(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [jb]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (step !== "people" && jb !== "off") setJb("off"); }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
  const foldJr = () => setJrOpen((o) => { try { localStorage.setItem("mk.camp.journey", o ? "0" : "1"); } catch { /* only this browser */ } return !o; });
  /** a step of the journey: filter the list on the left to it (again: everyone) — the list zooms in on it */
  const zoomTo = (e: number, v: string) => {
    const same = fE === e && fI === v;
    setFE(same ? 0 : e); setFI(same ? "" : v); setPf("all"); setPq2(""); setPSel(null); setZk((k) => k + 1);
  };
  useEffect(() => { if (step !== "mails" && step !== "people") return; let on = true; void campPeople(camp.id).then((r) => { if (on) { setPpl(r); setPplOk(true); setOpenG((g) => g ?? (r[0] ? `${r[0].step}|${r[0].variant}` : null)); } }); return () => { on = false; }; }, [step, camp.id]);
  /** the e-mail and version on screen — or a new round's e-mail (r) */
  const [sel, setSel] = useState<{ s: number; v: number }>({ s: 0, v: 0 });
  const [selR, setSelR] = useState<number | null>(null);
  const [busy, setBusy] = useState<null | "save" | "write" | "improve" | "on">(null);
  const [err, setErr] = useState<string | null>(null);
  /* privacy (SQL 212): a campaign launches only with its legitimate-interest assessment approved */
  const [lia, setLia] = useState<{ open: boolean; pv: PrivacyRow | null; then: boolean }>({ open: false, pv: null, then: false });
  const [ask, setAsk] = useState<null | "write" | "new" | "variant">(null);
  const [imp, setImp] = useState<string | null>(null);
  const [sq, setSq] = useState<SeqStat[]>([]);
  const [reach, setReach] = useState<number | null>(null);
  const [people, setPeople] = useState<Sample[]>([]);
  const [who, setWho] = useState(0);
  /** everyone in the lists (SQL 198), a page at a time, searchable; and the counts behind the number */
  const [pq, setPq] = useState("");
  const [all, setAll] = useState<ListPerson[]>([]);
  const [allMore, setAllMore] = useState(false);
  const [allBusy, setAllBusy] = useState(false);
  const [allReset, setAllReset] = useState(false);
  /** the lists the numbers on screen are for: a late answer for other lists is dropped */
  const whoKey = useRef("");
  const [cnt, setCnt] = useState<ListCounts | null>(null);
  /** the people's countries → the languages the campaign needs (SQL 200) */
  const [ctry, setCtry] = useState<{ country: string; n: number }[]>([]);
  const [trBusy, setTrBusy] = useState(false);
  const [pvL, setPvL] = useState<string | null>(null);
  const [about, setAbout] = useState<boolean | null>(null);
  /** your own booking page (SQL 195), for the demo goal: its link, or null when you have none yet */
  const [myBk, setMyBk] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    void supabase.auth.getUser().then(async ({ data }) => {
      const uid = data.user?.id; if (!uid) { setMyBk(null); return; }
      const { data: pg, error } = await supabase.from("mk_booking_pages").select("slug, is_on").eq("user_id", uid).maybeSingle();
      setMyBk(!error && pg ? `${window.location.origin}/b/${(pg as { slug: string }).slug}` : null);
    });
  }, []);
  useEffect(() => { void seqStats(camp.id).then(setSq); void loadAbout().then((a) => setAbout(aboutFilled(a))); }, [camp.id]);
  /** when e-mail works best for this company (SQL 215): weekday × hour from its own e-mails */
  const [stm, setStm] = useState<StModel | null>(null);
  useEffect(() => { void sendModel().then(setStm); }, []);
  // who it reaches: the chosen lists + the lists of the chosen searches (those that have one yet)
  const ids = useMemo(() => [...new Set([...m.lists, ...plans.filter((p) => m.plans.includes(p.id) && p.list_id).map((p) => p.list_id!)])], [m.lists, m.plans, plans]);
  useEffect(() => {
    const key = ids.join(",");
    whoKey.current = key; setWho(0);
    if (!ids.length) { setReach(0); setPeople([]); return; }
    void listsReach(ids).then((r) => { if (whoKey.current === key) setReach(r); });
    void listsSample(ids, 10).then((r) => { if (whoKey.current === key) setPeople(r); });
  }, [ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const allReq = useRef(0);
  const loadAll = async (reset: boolean) => {
    const n = ++allReq.current;
    setAllBusy(true); setAllReset(reset);
    const r = await listsPeople(ids, pq, reset ? 0 : all.length);
    if (n !== allReq.current) return;
    setAllBusy(false);
    if (r == null) { setAll(reset ? people.map((p) => ({ ...p, in_lists: 1 })) : all); setAllMore(false); return; }   // before SQL 198: the sample
    setAll((cur) => (reset ? r : [...cur, ...r])); setAllMore(r.length >= 60);
  };
  useEffect(() => { const t = window.setTimeout(() => { if (!ids.length) setAll([]); void loadAll(true); }, pq ? 250 : 0); return () => window.clearTimeout(t); }, [ids.join(","), pq]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const key = ids.join(","); if (!ids.length) { setCnt(null); return; } void listsCounts(ids).then((r) => { if (whoKey.current === key) setCnt(r); }); }, [ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const key = ids.join(","); if (!ids.length) { setCtry([]); return; } void listsCountries(ids).then((r) => { if (whoKey.current === key) setCtry(r); }); }, [ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const autoL = d.maya.auto_lang !== false;
  /** people per language (unknown country → the campaign's language), most first */
  const langN = useMemo(() => { const mp = new Map<string, number>(); for (const c of ctry) { const L = langOf(c.country) || d.lang; mp.set(L, (mp.get(L) ?? 0) + c.n); } return [...mp].sort((a, b) => b[1] - a[1]); }, [ctry, d.lang]);
  const needL = autoL ? langN.map(([L]) => L).filter((L) => L !== d.lang) : [];
  useEffect(() => { setD((x) => ({ ...x, status: camp.status, next_at: camp.next_at, last_at: camp.last_at, last_error: camp.last_error, sent_count: camp.sent_count, only_since: camp.only_since, ai_due: camp.ai_due, best: camp.best })); }, [camp.status, camp.next_at, camp.last_at, camp.last_error, camp.sent_count, camp.only_since, camp.ai_due]);
  const strip = (c: Camp) => JSON.stringify({ ...c, status: 0, next_at: 0, last_at: 0, last_error: 0, sent_count: 0, only_since: 0, updated_at: 0, emails: 0, schedule: 0, list_id: 0, ai_due: 0, best: 0, maya: { ...c.maya, list_ids: 0 } });
  const dirty = strip(d) !== strip(camp);
  const lists = w.lists.filter((l) => l.entity === "contacts" && !plans.some((p) => p.list_id === l.id));

  /* the rounds ("everyone again"): from the day it was first switched on (today while it never was) */
  const today = madridToday();
  const from = m.again_from || (d.status === "active" ? roundFrom(m, d.created_at) : today);
  const curR = roundNow(m, from, today);
  const rounds = useMemo(() => {
    if (!m.again) return [] as SeqRound[];
    const have = [...(seq.rounds ?? [])].sort((a, b) => a.n - b.n);
    const want = [Math.max(2, curR), curR + 1].filter((n, i, a) => a.indexOf(n) === i);
    const out = [...have];
    for (const n of want) if (!out.some((r) => r.n === n)) out.push({ n, at: roundDate(m, from, n) });
    return out.sort((a, b) => a.n - b.n).slice(-4);
  }, [m.again, m.again_unit, from, curR, seq.rounds]); // eslint-disable-line react-hooks/exhaustive-deps
  const setRound = (n: number, p: Partial<SeqRound>) => setSeq((x) => {
    const rs = x.rounds ?? [];
    return { ...x, rounds: rs.some((r) => r.n === n) ? rs.map((r) => (r.n === n ? { ...r, ...p } : r)) : [...rs, { n, at: roundDate(m, from, n), ...p }].sort((a, b) => a.n - b.n) };
  });

  /* the e-mail on screen */
  const isNext = selR == null && sel.s >= seq.steps.length;
  const cs: SeqStep | undefined = isNext ? undefined : seq.steps[sel.s];
  const cv = cs?.variants[Math.min(sel.v, Math.max(0, cs.variants.length - 1))];
  const rd = selR != null ? rounds.find((r) => r.n === selR) ?? null : null;
  const mail = selR != null ? rd?.mail ?? null : cv?.mail ?? null;
  const setVar = (sIdx: number, vIdx: number, p: Partial<SeqVar>) => setSeq((x) => ({ ...x, steps: x.steps.map((s, i) => (i !== sIdx ? s : { ...s, variants: s.variants.map((v, j) => (j !== vIdx ? v : { ...v, ...p })) })) }));
  const setMail = (p: Partial<CampMail>) => {
    if (selR != null) { if (rd?.mail) setRound(selR, { mail: { ...rd.mail, ...p }, by: "you" }); return; }
    if (!cv) return; setVar(sel.s, sel.v, { mail: { ...cv.mail, ...p }, by: "you" });
  };
  const statOf = (k: number, v: string) => sq.find((x) => x.step === k && x.variant === v);
  const pctOf = (a: number, n: number) => (n ? `${Math.round((100 * a) / n)}%` : "—");
  const pickStep = (i: number) => {
    const k = Math.max(0, (seq.steps[i]?.variants ?? []).findIndex((v) => !v.retired));
    setSelR(null); setImp(null); setAsk(null); setEdit(false); setSel({ s: i, v: k });
    const v = seq.steps[i]?.variants[k]; setOpenG(v ? `${i + 1}|${v.id}` : null);
  };

  /** everything the server needs: the lists, the schedule, each version's and round's HTML, e-mail 1 as the series' e-mail */
  const save = async (x: Camp = d): Promise<boolean> => {
    setErr(null);
    let mm = { ...x.maya, rhythm: "daily" as const };
    // the signature's pictures (pasted ones come as data:) go to the public bucket, so every mail app shows them
    if (mm.sig_mode === "html") mm = { ...mm, sig_html: cleanSignature(/src=["']data:image/i.test(mm.sig_html ?? "") ? await sigUpload(mm.sig_html ?? "") : mm.sig_html ?? "") };
    const fromPlans: string[] = [];
    for (const p of plans.filter((p) => mm.plans.includes(p.id))) { const id = await planList(p); if (id) fromPlans.push(id); }
    const listIds = [...new Set([...mm.lists, ...fromPlans])];
    const sched = campSchedule(mm, madridToday()) as SeriesSchedule;
    const link = mainLink(mm);
    const clean = (ml: CampMail): CampMail => ({ ...ml, subject: capFirst(ml.subject.trim()), preheader: capFirst((ml.preheader ?? "").trim()), cta_url: campUrl(ml.cta_url) || link });
    const steps = mm.seq.steps.map((s) => ({ ...s, variants: s.variants.map((v) => { const ml = clean(v.mail); return { ...v, mail: ml, html: varOk(v) ? campHtml(ml, x.lang, sigOf(mm)) : undefined }; }) }));
    const rs = (mm.seq.rounds ?? []).map((r) => { if (!r.mail) return r; const ml = clean(r.mail); return { ...r, mail: ml, html: mailOk(ml) ? campHtml(ml, x.lang, sigOf(mm)) : undefined }; });
    // each person in their own language: every e-mail translated into the languages the lists need (only what changed
    // since its last translation goes to Maya); the HTML of every translation is made again (signature, links)
    let trErr: string | null = null, trDone = 0;
    const trOf = async (ml: CampMail, old: Record<string, CampTr> | undefined): Promise<Record<string, CampTr> | undefined> => {
      if (!needL.length) return undefined;
      const key = srcKey(ml), out: Record<string, CampTr> = {};
      await Promise.all(needL.map(async (L) => {
        const o = old?.[L];
        let t: CampMail | null = o && o.src === key ? o.mail : null;
        if (!t) {
          const r = await campTranslate(ml, x.lang, L, camp.id);
          if (r.error || !r.paragraphs?.length) { trErr = r.error ?? "A translation didn't come back — it goes in the original language for now."; if (o) out[L] = { ...o, html: campHtml(o.mail, L, sigOf(mm)) }; return; }
          t = { ...ml, subject: capFirst(String(r.subject ?? ml.subject)), subjects: r.subjects ?? [], preheader: String(r.preheader ?? ""), paragraphs: r.paragraphs, cta_label: String(r.cta_label ?? ml.cta_label), ps: String(r.ps ?? ""), why: undefined };
          trDone++;
        }
        out[L] = { mail: t, src: key, html: campHtml(t, L, sigOf(mm)) };
      }));
      return out;
    };
    if (needL.length) {
      setTrBusy(true);
      for (const s of steps) for (const v of s.variants) if (v.html) v.tr = await trOf(v.mail, v.tr);
      for (const r of rs) if (r.html && r.mail) r.tr = await trOf(r.mail, r.tr);
      setTrBusy(false);
    }
    mm = { ...mm, langs: needL };
    const first = steps[0]?.variants.find((v) => v.html);
    const { mail: _old, ...rest } = mm;
    const due = roundDue({ ...mm, seq: { ...mm.seq, rounds: rs } }, mm.again_from || (x.status === "active" ? roundFrom(mm, x.created_at) : madridToday()), madridToday());
    const aiDue = due && (!x.ai_due || due < x.ai_due) ? due : undefined;
    const { error } = await supabase.from("mk_recurring").update({
      name: x.name.trim() || "Campaign", list_id: listIds[0] ?? null, maya: { ...rest, seq: { ...mm.seq, steps, rounds: rs }, list_ids: listIds }, lang: x.lang,
      sender_account: (mm.senders ? mm.senders.find(Boolean) ?? null : x.sender_account) || null, from_address: x.from_address?.trim() || null, reply_to: x.reply_to?.trim() || null,
      max_per_send: 2000, avoid_days: Math.max(0, Math.round(x.avoid_days ?? 2)),
      // e-mail 1 goes once per person: "everyone again" is a new e-mail per round now (seq.rounds), not e-mail 1 again
      series_avoid_days: 36500, schedule: sched, ...(aiDue ? { ai_due: aiDue } : {}),
      emails: first ? [{ subject: first.mail.subject, preheader: first.mail.preheader || null, body_html: first.html }] : [],
      ...(x.status === "active" ? { next_at: await (async () => { const n = await campNextAt(mm, sched); return n ? new Date(n).toISOString() : null; })(), only_since: mm.start === "new" ? (x.only_since ?? new Date().toISOString()) : null } : {}),
      updated_at: new Date().toISOString(),
    }).eq("id", camp.id);
    if (error) { setErr(error.message); return false; }
    if (trErr) setErr(trErr); else if (trDone) w.toast(`${AGENT.name} translated ${trDone} ${trDone === 1 ? "e-mail" : "e-mails"} (${needL.map((L) => L.toUpperCase()).join(", ")})`);
    setD((y) => ({ ...y, list_id: listIds[0] ?? null, ...(aiDue ? { ai_due: aiDue } : {}), maya: { ...y.maya, list_ids: listIds, seq: { ...y.maya.seq, steps, rounds: rs } } }));
    await onChanged(); return true;
  };
  const doSave = async () => { setBusy("save"); const ok = await save(); setBusy(null); if (ok) w.toast("Saved"); };
  const goBack = async () => { if (dirty && !(await save())) return; onBack(); };
  const flip = async () => {
    const on = d.status !== "active";
    let x = d;
    setErr(null);
    if (on) {
      const probe = { ...d, maya: { ...m, list_ids: ids.length ? ids : m.list_ids } } as Camp;
      const why = notReady(probe, w, false);
      if (why) { setErr(why); return; }
      // the legitimate-interest assessment first (no SQL 212 yet: no check)
      const { data: la, error: le } = await supabase.from("mk_lia").select("status").eq("series_id", d.id).maybeSingle();
      if (!le && (la as { status?: string } | null)?.status !== "approved") {
        const { data: pvr } = await supabase.from("mk_privacy").select("*").maybeSingle();
        setLia({ open: true, pv: (pvr as PrivacyRow | null) ?? null, then: true });
        return;
      }
      const has1 = !!seq.steps[0]?.variants.some(varOk);
      const first = await campNextAt(m, campSchedule(m, madridToday()) as SeriesSchedule);
      if (!window.confirm(`Launch “${d.name}”?\n\n${has1 ? `${AGENT.name} writes` : `${AGENT.name} writes e-mail 1 now and`} each “everyone again” e-mail when its time comes, with the AI — you see them all in The e-mails, to read, change or ask for changes.\n\nFirst send ${first ? fmtSend(first) : "soon"}: e-mail 1 to everyone the mailboxes can take (${fmtN(Math.max(1, senders.length) * (m.sender_cap ?? 40))} a day), then every day ${m.timing === "best" ? "at the moment Maya expects most replies" : `at ${hourText(m.hour)}`} the new people${m.again ? `; a new e-mail for everyone ${againText(m)}` : ""}.`)) return;
      x = { ...x, maya: { ...x.maya, seq: { ...x.maya.seq, auto: true } } };
      if (!has1) {
        setBusy("write");
        const ml = await draft(1);
        if (!ml) { setBusy(null); return; }
        const v1: SeqVar = { id: "A", mail: ml, by: "maya", written_at: new Date().toISOString() };
        const st = x.maya.seq.steps.length ? x.maya.seq.steps.map((s, i) => (i ? s : { ...s, variants: [v1] })) : [{ id: "s1", wait_days: 0, variants: [v1] }];
        x = { ...x, maya: { ...x.maya, seq: { ...x.maya.seq, steps: st } } };
      }
      setBusy("on"); setD(x);
      if (!(await save(x))) { setBusy(null); return; }
    } else {
      setBusy("on");
      if (dirty && !(await save())) { setBusy(null); return; }
    }
    const ok = await onToggle({ ...x, maya: { ...x.maya, list_ids: ids } } as Camp);
    if (ok) {
      setD((y) => ({ ...y, status: on ? "active" : "paused", maya: { ...y.maya, again_from: y.maya.again_from || madridToday() } }));
      if (on) { setStep("mails"); setSelR(null); setEdit(false); setSel({ s: 0, v: 0 }); }
    }
    setBusy(null);
  };

  /** what the earlier e-mails said and how they did — Maya learns from it */
  const history = (upTo: number) => [
    ...seq.steps.slice(0, upTo).map((s, i) => ({ email: i + 1, versions: s.variants.filter((v) => !v.retired).map((v) => { const x = statOf(i + 1, v.id); return { subject: v.mail.subject, opening: v.mail.paragraphs[0], sent: x?.sent ?? 0, open_pct: x?.sent ? Math.round((1000 * x.opened) / x.sent) / 10 : null, reply_pct: x?.sent ? Math.round((1000 * x.replied) / x.sent) / 10 : null }; }) })),
    ...(selR != null ? (seq.rounds ?? []).filter((r) => r.n < selR && r.mail).map((r) => { const x = statOf(0, `R${r.n}`); return { round: r.n, subject: r.mail!.subject, opening: r.mail!.paragraphs[0], sent: x?.sent ?? 0, reply_pct: x?.sent ? Math.round((1000 * x.replied) / x.sent) / 10 : null }; }) : []),
  ];
  /** Maya writes an e-mail: e-mail N of the series (or a round's) from the goal, the people and how the earlier ones did */
  const askWrite = (args: Record<string, unknown>) => {
    const names = [...plans.filter((p) => m.plans.includes(p.id)).map((p) => p.name), ...w.lists.filter((l) => m.lists.includes(l.id)).map((l) => l.name)];
    return campWrite({
      goals: m.goals, links: Object.fromEntries(Object.entries(m.links).map(([kk, v]) => [kk, campUrl(v ?? "")])), notes: m.notes, lang: d.lang, company: w.me.company,
      audience: { name: names.join(", "), sample: people.map((p) => ({ job: p.job, company: p.company, country: p.country })) },
      ...args, ref: camp.id,
    } as Parameters<typeof campWrite>[0]);
  };
  const mailOf = (r: Awaited<ReturnType<typeof campWrite>>): CampMail => ({ subject: r.subject, subjects: r.subjects ?? [], preheader: r.preheader ?? "", paragraphs: r.paragraphs ?? [], cta_label: r.cta_label ?? "", cta_url: r.cta_url || mainLink(m), why: r.why, ps: r.ps ?? "" });
  const aiErr = (r: { error?: string; code?: string }) => setErr(r.code === "ai_off" ? "The AI is switched off for your company — a platform administrator switches it on in Superadmin › AI. You can write the e-mail yourself." : r.error ?? "Maya couldn't write it — try again.");
  /** e-mail N, written at launch (e-mail 1) — null when the AI didn't answer */
  const draft = async (n: number): Promise<CampMail | null> => {
    const r = await askWrite({ previous: null, sequence: { step: n, previous: history(n - 1) } });
    if (r.error || !r.paragraphs?.length) { aiErr(r); return null; }
    return mailOf(r);
  };
  /** Maya writes: the e-mail on screen (new / another angle / improved), a new version of it, the next follow-up or a round's e-mail */
  const write = async (kind: "write" | "new" | "variant" | "improve", improve?: string) => {
    setAsk(null); setBusy(kind === "improve" ? "improve" : "write"); setErr(null);
    const isR = selR != null;
    const r = await askWrite({
      previous: (kind === "new" || kind === "variant") && mail?.paragraphs.some((x) => x.trim()) ? { subject: mail.subject, paragraphs: mail.paragraphs } : null,
      ...(kind === "improve" && mail ? { improve, current: mail } : {}),
      sequence: { step: isR ? 1 : sel.s + 1, previous: history(isR ? seq.steps.length : sel.s) },
      ...(isR ? { round: selR } : {}),
    });
    setBusy(null);
    if (r.error) { aiErr(r); return; }
    const ml = mailOf(r);
    const now = new Date().toISOString();
    if (isR) setRound(selR, { mail: ml, by: "maya", written_at: now, ok_at: null });
    else if (isNext) setSeq((x) => ({ ...x, steps: [...x.steps, { id: `s${Date.now().toString(36)}`, wait_days: SEQ_WAIT_OF(x.steps.length), variants: [{ id: "A", mail: ml, by: "maya", written_at: now }] }] }));
    else if (kind === "variant" && cs) {
      const id = nextLetter(cs.variants);
      setSeq((x) => ({ ...x, ab: true, steps: x.steps.map((s, i) => (i !== sel.s ? s : { ...s, variants: [...s.variants, { id, mail: ml, by: "maya", written_at: now }] })) }));
      setSel({ s: sel.s, v: cs.variants.length });
    } else if (cv) setVar(sel.s, sel.v, { mail: ml, by: "maya", written_at: now });
    else setSeq((x) => ({ ...x, steps: x.steps.map((s, i) => (i !== sel.s ? s : { ...s, variants: [{ id: "A", mail: ml, by: "maya", written_at: now }] })) }));
    if (kind === "improve") setImp(null);
    w.toast(kind === "improve" ? `${AGENT.name} improved it` : kind === "variant" ? `${AGENT.name} wrote another version — both go out, the best one stays` : `${AGENT.name} wrote it — read it with real names on the right`);
  };
  const dropVar = (i: number, j: number) => { setSeq((x) => ({ ...x, steps: x.steps.map((s, k) => (k !== i ? s : { ...s, variants: s.variants.filter((_, l) => l !== j) })) })); setSel({ s: i, v: 0 }); };
  const writeMine = () => {
    setEdit(true);
    if (selR != null) { setRound(selR, { mail: blankMail(mainLink(m)), by: "you", ok_at: null }); return; }
    if (isNext) { setSeq((x) => ({ ...x, steps: [...x.steps, { id: `s${Date.now().toString(36)}`, wait_days: SEQ_WAIT_OF(x.steps.length), variants: [{ id: "A", mail: blankMail(mainLink(m)), by: "you" }] }] })); return; }
    setSeq((x) => ({ ...x, steps: x.steps.length ? x.steps.map((s, i) => (i !== sel.s ? s : { ...s, variants: [{ id: "A", mail: blankMail(mainLink(m)), by: "you" }] })) : [{ id: "s1", wait_days: 0, variants: [{ id: "A", mail: blankMail(mainLink(m)), by: "you" }] }] }));
  };

  const p0 = people[who] ?? { first_name: "Ana", last_name: "García", company: "Acme", job: "CFO", email: "ana@acme.com", country: "" };
  /** the preview in the person's own language (or the one chosen above it): the translation when there is one */
  const pvLang = pvL && (pvL === d.lang || needL.includes(pvL)) ? pvL : autoL ? (langOf(p0.country) && needL.includes(langOf(p0.country)) ? langOf(p0.country) : d.lang) : d.lang;
  const trs = selR != null ? rd?.tr : cv?.tr;
  const pvTr = pvLang !== d.lang && mail ? trs?.[pvLang] : undefined;
  const pvMail = pvTr && pvTr.src === srcKey(mail!) ? pvTr.mail : null;
  const shown = pvLang !== d.lang ? pvMail : mail;
  const html = shown ? campFill(campHtml({ ...shown, cta_url: campUrl(mail!.cta_url) || mainLink(m) }, pvLang, sigOf(m)), p0) : "";
  const fromName = (m.signature ?? "").replace(/<[^>]+>/g, "\n").split("\n").map((s) => s.trim()).find(Boolean) || w.me.company || "";
  const fromText = senders.length > 1 ? `${senders.length} mailboxes` : senders.length ? boxOf(senders[0]).email : "Choose a mailbox";
  const isOn = d.status === "active";
  const nWho = m.lists.length + m.plans.length;
  /* the four steps you set (the e-mails are Maya's, after them) */
  const STEPS: { k: Step; n: number; label: string; sub: string; done: boolean; q: string; qs: string }[] = [
    { k: "goal", n: 1, label: "Goal", sub: m.goals.length ? `${goalName(m.goals[0])}${m.goals.length > 1 ? ` +${m.goals.length - 1}` : ""}` : "What they should do", done: m.goals.length > 0,
      q: "What do you want them to do?", qs: `${AGENT.name} writes every e-mail for it. Pick one or more — the first is the main one.` },
    { k: "who", n: 2, label: "Who", sub: nWho ? `${reach == null ? "…" : fmtN(reach)} people` : "Lists and searches", done: nWho > 0,
      q: "Who do we write to?", qs: "Pick one or more lists, or one of Maya's searches. Whoever is in two gets it once." },
    { k: "when", n: 3, label: "When it goes", sub: m.timing === "best" ? "Every day · best time" : `Every day · ${hourText(m.hour)}`, done: nWho > 0 || isOn,
      q: "When does it go?", qs: "Every day at this hour: the e-mail to whoever is new." },
    { k: "how", n: 4, label: "How it goes out", sub: senders.length ? (senders.length > 1 ? `${senders.length} mailboxes` : boxOf(senders[0]).email) : "Mailbox, language, signature", done: senders.length > 0,
      q: "How does it go out?", qs: "The mailboxes it goes from, the language and how you sign." },
  ];
  const cur = STEPS.findIndex((x) => x.k === step);
  /** e-mail 1 and the rounds written so far */
  const nMails = seq.steps.filter((s) => s.variants.some(varOk)).length;
  const nIts = seq.steps.reduce((t, s) => t + s.variants.filter((v) => mailOk(v.mail)).length, 0);
  const toggleGoal = (g: CampGoal) => {
    const has = m.goals.includes(g);
    if (has && m.goals.length === 1) return;
    setM({ goals: has ? m.goals.filter((x) => x !== g) : [...m.goals, g] });
  };

  const tools = (
    <div className="em-tools mg-tools gp-tools">
      <button type="button" className="mg-btn" onClick={() => void doSave()} disabled={!dirty || !!busy}>{trBusy ? "Translating…" : busy === "save" ? "Saving…" : dirty ? "Save" : "Saved"}</button>
      <button type="button" className="gp-newb" onClick={onNew} title="New campaign" aria-label="New campaign">{I.plus}</button>
    </div>
  );
  const sw = (on: boolean) => <span className={`gp-swb ${on ? "is-on" : ""}`}><u /></span>;

  const whoOpts: PickOpt[] = [
    ...plans.map((p) => ({ value: `p:${p.id}`, label: p.name, hint: `${fmtN(p.imported)} with e-mail`, ico: I.search, group: `${AGENT.name}'s searches` })),
    ...lists.map((l) => ({ value: `l:${l.id}`, label: l.name, hint: l.member_count != null ? fmtN(l.member_count) : l.kind === "dynamic" ? "dynamic" : "", ico: I.list, group: "Your lists" })),
  ];
  const whoVal = [...m.plans.map((x) => `p:${x}`), ...m.lists.map((x) => `l:${x}`)];

  /* the e-mail on screen: its title, what it says about itself, and what you can do with it */
  const canAB = selR == null && !!mail;
  /** a stored date or timestamp as a day ("" when it isn't one) */
  const dayOf = (s: unknown) => (typeof s === "string" && /^\d{4}-\d\d-\d\d/.test(s) ? fmtDay(s.slice(0, 10)) : "");
  /** the iteration number of a version: its place among the e-mail's versions */
  const itOf = (step: number, v: string) => { const k = (seq.steps[step - 1]?.variants ?? []).findIndex((x) => x.id === v); return k >= 0 ? k + 1 : 1; };
  /** the people by e-mail × iteration (as filtered), in the e-mails' order */
  const groups = useMemo(() => {
    const mp = new Map<string, { key: string; step: number; variant: string; it: number; subject: string; rows: CampPerson[]; rep: number; demo: number }>();
    for (const p of ppl) {
      if (pf === "replied" && !p.replied_at) continue;
      if (pf === "demo" && !p.booked_at) continue;
      if (fE && p.step !== fE) continue;
      if (fI && p.variant !== fI) continue;
      if (pq2.trim() && !`${p.name} ${p.email} ${p.company} ${p.job}`.toLowerCase().includes(pq2.trim().toLowerCase())) continue;
      const key = `${p.step}|${p.variant}`;
      let g = mp.get(key);
      if (!g) { const v = seq.steps[p.step - 1]?.variants.find((x) => x.id === p.variant); g = { key, step: p.step, variant: p.variant, it: itOf(p.step, p.variant), subject: v ? capFirst(v.mail.subject) : "", rows: [], rep: 0, demo: 0 }; mp.set(key, g); }
      g.rows.push(p); if (p.replied_at) g.rep++; if (p.booked_at) g.demo++;
    }
    return [...mp.values()].sort((a, b) => a.step - b.step || b.it - a.it);
  }, [ppl, pf, pq2, fE, fI, seq.steps]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the journey: each e-mail and its iterations — got it, replied, demos, what the AI cost — and the lists behind it.
     An AI call goes to the iteration written closest to it (15 minutes either side); the rest is only in the total. */
  const jy = useMemo(() => {
    const at: { k: string; t: number }[] = [];
    seq.steps.forEach((st, i) => st.variants.forEach((v) => { const t = v.written_at ? Date.parse(v.written_at) : NaN; if (Number.isFinite(t)) at.push({ k: `${i + 1}|${v.id}`, t }); }));
    const cost = new Map<string, number>();
    let total = 0;
    for (const r of aiRows ?? []) {
      total += r.eur;
      const t = Date.parse(r.at);
      let best: { k: string; t: number } | null = null;
      for (const x of at) if (Math.abs(t - x.t) <= 15 * 60e3 && (!best || Math.abs(t - x.t) < Math.abs(t - best.t))) best = x;
      if (best) cost.set(best.k, (cost.get(best.k) ?? 0) + r.eur);
    }
    const uniq = (rows: CampPerson[], f: (p: CampPerson) => unknown) => new Set(rows.filter(f).map((p) => (p.email || p.send_id).toLowerCase())).size;
    const steps = seq.steps.map((st, i) => {
      const e = i + 1, rows = ppl.filter((p) => p.step === e);
      const its = st.variants.map((v, j) => {
        const rr = rows.filter((p) => p.variant === v.id);
        return { id: v.id, n: j + 1, live: !v.retired, subject: capFirst(v.mail?.subject ?? ""), sent: rr.length, rep: rr.filter((p) => p.replied_at).length, demo: rr.filter((p) => p.booked_at).length, eur: cost.get(`${e}|${v.id}`) ?? 0 };
      });
      return { e, wait: st.wait_days, sent: rows.length, rep: rows.filter((p) => p.replied_at).length, demo: rows.filter((p) => p.booked_at).length, eur: its.reduce((a, x) => a + x.eur, 0), its };
    });
    const atE = steps.reduce((a, x) => (x.sent ? x.e : a), 0);
    return {
      steps, atE, max: Math.max(seq.max || 0, seq.steps.length, 1), total, sent: ppl.length,
      reached: uniq(ppl, () => true), rep: uniq(ppl, (p) => p.replied_at), demo: uniq(ppl, (p) => p.booked_at),
      inLists: (cLists ?? []).reduce((a, l) => a + l.people, 0),
    };
  }, [seq.steps, seq.max, ppl, aiRows, cLists]);
  const eurTxt = (n: number) => `€${n > 0 && n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
  const wOf = (a: number, b: number) => `${b ? Math.max(a ? 3 : 0, Math.min(100, Math.round((100 * a) / b))) : 0}%`;
  const dShort = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(iso)) : "");
  /* the board: each e-mail and iteration with its dates, opens, replies and demos (who, and how traced) */
  const board = useMemo(() => {
    if (jb === "off") return null;
    const its = new Map<string, { first: number; last: number; opened: number; people: CampPerson[] }>();
    const stepT = new Map<number, { first: number; last: number }>();
    for (const p of ppl) {
      const t = Date.parse(p.sent_at); if (!Number.isFinite(t)) continue;
      const k = `${p.step}|${p.variant}`, x = its.get(k) ?? { first: t, last: t, opened: 0, people: [] };
      x.first = Math.min(x.first, t); x.last = Math.max(x.last, t); if (p.opened_at) x.opened++; if (p.booked_at) x.people.push(p); its.set(k, x);
      const y = stepT.get(p.step) ?? { first: t, last: t }; y.first = Math.min(y.first, t); y.last = Math.max(y.last, t); stepT.set(p.step, y);
    }
    const linked = ppl.filter((p) => p.booked_at && dHow.get(p.send_id) === "link").length;
    return { its, stepT, linked };
  }, [jb, ppl, seq.steps, dHow]); // eslint-disable-line react-hooks/exhaustive-deps

  /* step 3 and step 4: the same standard rows as before, one step each */
  const WHEN_ROWS = (
    <div className="mcv-sendx is-one"><div className="mcv-sets">
                <SetRow ico={I.clock} label="Hour" hint={m.timing === "best" ? `${AGENT.name} picks the moment — e-mail 1 and the follow-up` : "Every day at this hour · Madrid time"}>
                  <div className="gp-seg mcv-seg">{([["best", "Best time"], ["fixed", "Fixed"]] as const).map(([k, l]) => <button key={k} type="button" className={(m.timing === "best" ? "best" : "fixed") === k ? "is-on" : ""} onClick={() => setM({ timing: k })}>{l}</button>)}</div>
                  {m.timing !== "best" && <span className="mcv-ctl-s"><Select value={String(m.hour)} onChange={(v) => setM({ hour: Number(v) })} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourText(h) }))} aria-label="Hour" /></span>}
                </SetRow>
                {m.timing === "best" && <BestTime model={stm} best={d.best ?? null} next={isOn ? d.next_at : null} />}
                <SetRow ico={I.ab} label="Try two versions" hint={seq.ab ? "The one with more replies stays, a new one tries to beat it" : "Off — one version of each e-mail"}>
                  <button type="button" role="switch" aria-checked={seq.ab} className="mcv-sw" onClick={() => setSeq((y) => ({ ...y, ab: !y.ab }))} aria-label="Try two versions">{sw(seq.ab)}</button>
                </SetRow>
                <SetRow ico={I.loop} label="One follow-up to whoever didn't reply" hint={m.again ? `Only once — with no reply to both, they're marked "No reply (2 e-mails)" and ${AGENT.name} stops` : "Off — only e-mail 1"}>
                  <button type="button" role="switch" aria-checked={m.again > 0} className="mcv-sw" onClick={() => setM({ again: m.again ? 0 : 4, again_unit: m.again ? m.again_unit ?? "days" : "days" })} aria-label="One follow-up to whoever didn't reply">{sw(m.again > 0)}</button>
                </SetRow>
                {m.again > 0 && (
                  <>
                    <SetRow sub label="After">
                      <span className="mcv-ctl-n is-sm"><NumInput type="number" min={1} max={52} value={m.again || ""} onChange={(e) => setM({ again: Math.max(0, Math.min(52, Math.round(Number(e.target.value) || 0))) })} onBlur={() => setM({ again: Math.max(1, m.again || 1) })} aria-label="After" /></span>
                      <div className="gp-seg mcv-seg is-unit">{([["days", "days"], ["weeks", "weeks"], ["months", "months"]] as const).map(([k, l]) => <button key={k} type="button" className={againUnit(m) === k ? "is-on" : ""} onClick={() => setM({ again_unit: k })}>{l}</button>)}</div>
                    </SetRow>
                    <div className="mcv-flow" aria-label="How it goes for each person">
                      {[1, 2].map((n) => <span key={n}><b>{`E-mail ${n}`}</b>{n > 1 && <em>{`+${m.again} ${againUnit(m) === "days" ? "days" : againUnit(m) === "weeks" ? "weeks" : "months"}`}</em>}</span>)}
                      <span className="is-more"><b>No reply (2 e-mails)</b><em>{`a reply: ${AGENT.name} answers until the demo`}</em></span>
                    </div>
                  </>
                )}
</div></div>
  );
  const HOW_ROWS = (
    <div className="mcv-sendx is-one"><div className="mcv-sets">
                {/* the mailboxes: one row to add, one row each (they take turns), their daily limit */}
                <SetRow ico={I.mail} label="Mailboxes" hint={senders.length > 1 ? `${senders.length} take turns` : senders.length ? "Replies come back to it" : "Where it goes out from"}>
                  <span className="mcv-ctl-s"><Select value="" placeholder={senders.length ? "Add a mailbox…" : "Choose a mailbox…"} aria-label="Add a mailbox"
                    onChange={(v) => { if (v === "__new") { setNewBox(true); return; } if (!senders.includes(v)) setM({ senders: [...senders, v] }); }}
                    options={[{ value: "__new", label: "New sending mailbox…", hint: "SMTP" }, ...boxOpts]} /></span>
                </SetRow>
                {newBox && (
                  <div className="mcv-block">
                    <NewBox onAdded={(a) => { setExtra((xs) => [...xs, a]); setM({ senders: [...senders, a.id] }); setNewBox(false); w.toast(`${a.email} is ready to send`); }} onCancel={() => setNewBox(false)} />
                  </div>
                )}
                {senders.map((id) => {
                  const b = boxOf(id);
                  return (
                    <SetRow key={id || "me"} sub label={b.email} hint={b.kind}>
                      <button type="button" className="mcv-x" aria-label={`Remove ${b.email}`} title="Remove" onClick={() => setM({ senders: senders.filter((v) => v !== id) })}>{I.x}</button>
                    </SetRow>
                  );
                })}
                {senders.length > 0 && (
                  <SetRow sub label="Each mailbox, at most a day" hint={senders.length > 1 ? `${fmtN(senders.length * (m.sender_cap ?? 40))} a day in all — to everyone it can` : "It sends to everyone it can, up to this"}>
                    <span className="mcv-ctl-n"><NumInput type="number" min={1} max={2000} value={m.sender_cap ?? 40} onChange={(e) => setM({ sender_cap: Math.max(1, Math.min(2000, Math.round(Number(e.target.value) || 1))) })} aria-label="Each mailbox, at most a day" /></span>
                    <em className="mcv-ctl-t">a day</em>
                  </SetRow>
                )}
                {/* the language */}
                <SetRow ico={I.globe} label="Each in their language" hint={autoL ? "From their country — Maya translates every e-mail" : "Off — everyone gets the same language"}>
                  <button type="button" role="switch" aria-checked={autoL} className="mcv-sw" onClick={() => setM({ auto_lang: !autoL })} aria-label="Each in their language">{sw(autoL)}</button>
                </SetRow>
                <SetRow sub label={autoL ? `${AGENT.name} writes in` : "Everyone in"}
                  hint={autoL && langN.length ? langN.map(([L, n]) => `${L.toUpperCase()} ${fmtN(n)}`).join(" · ") : autoL ? "And translates into the others" : undefined}>
                  <span className="mcv-ctl-s"><Select value={d.lang} onChange={(v) => setD((x) => ({ ...x, lang: v }))} options={MAIL_LANGS.map(([k, l]) => ({ value: k, label: l }))} aria-label="Language" /></span>
                </SetRow>
                {/* the signature */}
                <SetRow ico={I.pen} label="Signature" hint={m.sig_mode === "html" ? "Yours, with its pictures and links" : "Under every e-mail"}>
                  <div className="gp-seg">{([["text", "Text"], ["html", "HTML"]] as const).map(([k, l]) => <button key={k} type="button" className={(m.sig_mode ?? "text") === k ? "is-on" : ""} onClick={() => setM({ sig_mode: k })}>{l}</button>)}</div>
                </SetRow>
                <div className="mcv-block is-grow">
                  {m.sig_mode === "html" ? <SigHtml value={m.sig_html ?? ""} onChange={(v) => setM({ sig_html: v })} toast={w.toast} />
                    : <textarea className="mcv-sig" value={m.signature} onChange={(e) => setM({ signature: e.target.value })} placeholder={"Inder\nKonsolidator"} aria-label="Signature" />}
                </div>
</div></div>
  );

  return (
    <div className={`mkx-page mg gp is-steps gc mcv is-a is-${step} ${jb === "on" ? "is-jb" : ""}`} ref={pageRef}>
      {lia.open && <LiaModal series={{ id: d.id, name: d.name, lang: d.lang, maya: d.maya }} company={w.me.company} pv={lia.pv}
        onClose={() => setLia({ open: false, pv: null, then: false })}
        onSaved={(l) => { const go = lia.then && l.status === "approved"; setLia({ open: false, pv: null, then: false }); w.toast(l.status === "approved" ? "Approved" : "Saved"); if (go) void flip(); }} />}
      {w.bar && createPortal(tools, w.bar)}
      {/* the rail: the campaign, its four steps with what you chose, then Maya's e-mails and on / off */}
      <aside className="mcv-rail2" style={stag(0)}>
        <div className="mcv-rh">
          <button type="button" className="mcv-rback" onClick={() => void goBack()} aria-label="All campaigns" title="All campaigns">{I.back}</button>
          <span>
            <input className="mcv-rname" value={d.name} onChange={(e) => setD((x) => ({ ...x, name: e.target.value }))} maxLength={80} aria-label="Campaign name" />
            <em>{isOn ? "On" : d.status === "paused" ? "Paused" : dirty ? "Draft · not saved yet" : "Draft · saved"}</em>
          </span>
        </div>
        <nav className="mcv-rsteps" aria-label="Steps">
          {STEPS.map((x) => (
            <button key={x.k} type="button" className={`mcv-rs ${x.k === step ? "is-on" : ""} ${x.done ? "is-done" : ""}`} onClick={() => setStep(x.k)} aria-current={x.k === step ? "step" : undefined}>
              <i>{x.done && x.k !== step ? I.check : x.n}</i><span><b>{x.label}</b><em>{x.sub}</em></span>
            </button>
          ))}
          <span className="mcv-rsep" aria-hidden="true" />
          <button type="button" className={`mcv-rs is-mails ${step === "mails" ? "is-on" : ""}`} onClick={() => setStep("mails")} aria-current={step === "mails" ? "page" : undefined}>
            <i>{I.spark}</i><span><b>The e-mails</b><em>{nMails ? `${nMails} ${nMails === 1 ? "e-mail" : "e-mails"} · ${nIts} ${nIts === 1 ? "iteration" : "iterations"}` : `${AGENT.name} writes them when you launch`}</em></span>
          </button>
          <button type="button" className={`mcv-rs is-mails ${step === "people" ? "is-on" : ""}`} onClick={() => setStep("people")} aria-current={step === "people" ? "page" : undefined}>
            <i>{I.people}</i><span><b>Who got it</b><em>{(d.sent_count ?? 0) > 0 ? `${fmtN(d.sent_count)} sent` : "Nobody yet"}</em></span>
          </button>
        </nav>
        <div className="mcv-rfoot">
          <button type="button" role="switch" aria-checked={isOn} className={`mcv-onoff ${isOn ? "is-on" : ""}`} onClick={() => void flip()} disabled={!!busy}>
            {sw(isOn)}
            <span><b>{busy === "write" ? `${AGENT.name} is writing e-mail 1…` : isOn ? "On" : d.status === "paused" ? "Paused" : "Launch it"}</b></span>
          </button>
        </div>
      </aside>

      {cur >= 0 && (
        <>
          {/* the step: one question, its answer, back / next */}
          <main className="mcv-main" key={step} style={stag(1)}>
            <header className="mcv-mh">
              <i className="mcv-mico">{[GOAL_ICO[m.goals[0]] ?? I.cal, I.people, I.clock, I.mail][cur]}</i>
              <h1 className="mcv-q">{STEPS[cur].q}</h1>
              <span className="mcv-prog" aria-hidden="true">{STEPS.map((x, k) => <s key={x.k} className={k === cur ? "is-on" : x.done ? "is-done" : ""} />)}</span>
            </header>
            {(err || d.last_error) && <p className="gp-src-note is-slim gc-note">{I.warn}<span>{err ?? d.last_error}</span></p>}
            <div className={`mcv-stepb is-${step}`}>
              {step === "goal" && (
                <>
                  <div className="mcv-goals" role="group" aria-label="Goals">
                    {GOALS.map((g) => {
                      const k = m.goals.indexOf(g.k);
                      return (
                        <button key={g.k} type="button" aria-pressed={k >= 0} className={`mcv-gt ${k >= 0 ? "is-on" : ""}`} onClick={() => toggleGoal(g.k)}>
                          <i>{GOAL_ICO[g.k]}</i><span><b>{g.label}</b><em>{GOAL_HINT[g.k]}</em></span>
                          {k === 0 && m.goals.length > 1 && <u>Main</u>}
                          {k > 0 && <u className="is-2">{`+${k}`}</u>}
                        </button>
                      );
                    })}
                  </div>
                  {m.goals.some((g) => g !== "reply") && (
                    <div className="mcv-sec">
                      <span className="mcv-sh">Where the button takes them</span>
                      <div className="mcv-links">
                        {m.goals.filter((g) => g !== "reply").map((g) => (
                          <label key={g} className="mcv-lk" title={goalName(g)}>
                            <i>{GOAL_ICO[g]}</i>
                            <input value={m.links[g] ?? ""} onChange={(e) => setM({ links: { ...m.links, [g]: e.target.value } })} placeholder={GOALS.find((y) => y.k === g)?.url} aria-label={`Link · ${goalName(g)}`} />
                            {g === "demo" && myBk && <button type="button" className={`mcv-own ${m.links.demo === myBk ? "is-on" : ""}`} onClick={() => setM({ links: { ...m.links, demo: myBk } })} title={myBk}>{I.cal}<span>My booking page</span></button>}
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="mcv-sec is-grow">
                    <span className="mcv-sh">{`What should ${AGENT.name} tell them?`}</span>
                    <textarea className="mcv-notes" value={m.notes} onChange={(e) => setM({ notes: e.target.value })} placeholder="A client case, a result with numbers, the tone, what not to mention…" maxLength={600} aria-label="Notes for Maya" />
                    <div className="mcv-tips">
                      {["Mention a client case", "Keep it short", "Formal tone", "Speak to their role", "Don't talk about prices"].map((t) => (
                        <button key={t} type="button" onClick={(e) => { const s = (e.currentTarget.textContent || t).trim(); setM({ notes: m.notes.trim() ? `${m.notes.trim().replace(/[.;,]$/, "")}. ${s}.` : `${s}.` }); }}>{I.plus}<span>{t}</span></button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {step === "who" && (
                <>
                  <label className="mcv-wq">{I.search}<input value={wq} onChange={(e) => setWq(e.target.value)} placeholder="Search a list…" aria-label="Search a list" /></label>
                  <div className="mcv-wt">
                    {whoOpts.filter((o) => !wq.trim() || o.label.toLowerCase().includes(wq.trim().toLowerCase())).map((o) => {
                      const on = whoVal.includes(o.value), maya = o.value.startsWith("p:");
                      return (
                        <button key={o.value} type="button" aria-pressed={on} className={`mcv-wl ${on ? "is-on" : ""} ${maya ? "is-maya" : ""}`}
                          onClick={() => { const v = on ? whoVal.filter((y) => y !== o.value) : [...whoVal, o.value]; setM({ plans: v.filter((y) => y.startsWith("p:")).map((y) => y.slice(2)), lists: v.filter((y) => y.startsWith("l:")).map((y) => y.slice(2)) }); }}>
                          <i>{on ? I.check : null}</i>
                          <span><b>{o.label}</b><em>{maya ? `${AGENT.name}'s search` : "Your list"}</em></span>
                          {o.hint && <small>{o.hint}</small>}
                        </button>
                      );
                    })}
                    {!whoOpts.length && <p className="mcv-wnone">No lists yet — make one in Contacts, or ask Maya for a search in Find people.</p>}
                  </div>
                  <div className="mcv-start" role="radiogroup" aria-label="Who first">
                    {([["all", I.people, "Everyone, then the new ones", "The lists as they are today, and whoever joins"], ["new", I.plus, "Only new ones from now", "Only people who join the lists from the launch"]] as const).map(([k, ico, l, h]) => (
                      <button key={k} type="button" role="radio" aria-checked={m.start === k} className={m.start === k ? "is-on" : ""} onClick={() => setM({ start: k })}>
                        <i>{ico}</i><span><b>{l}</b><em>{h}</em></span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {step === "when" && WHEN_ROWS}
              {step === "how" && HOW_ROWS}
            </div>
          </main>

          {/* what you're building, live: how many, from where, who */}
          <aside className="mcv-sum" style={stag(2)}>
            <section className="mcv-sc">
              <span className="mcv-sk"><i>{I.people}</i>Gets it</span>
              <div className="mcv-sn"><b><CountUp value={reach} /></b><em>people</em></div>
              <span className="mcv-sx">{cnt && cnt.entries > cnt.people ? `${fmtN(cnt.entries - cnt.people)} were in more than one list · once each` : nWho ? "Each e-mail gets it once" : "Choose who gets it at step 2"}</span>
              {ctry.length > 0 && (
                <div className="mcv-bars">
                  {ctry.slice(0, 5).map((c) => (
                    <div key={c.country || "-"}><b>{c.country || "—"}</b><span><s style={{ width: `${Math.max(3, Math.round((c.n / Math.max(1, ctry[0].n)) * 100))}%` }} /></span><em>{fmtN(c.n)}</em></div>
                  ))}
                </div>
              )}
            </section>
            <section className="mcv-sc is-ppl">
              <div className="mcv-sph">
                <span className="mcv-sk"><i>{I.list}</i>Some of them</span>
                {ids.length > 0 && <label className="mcv-lq">{I.search}<input value={pq} onChange={(e) => setPq(e.target.value)} placeholder="Search" aria-label="Search people" /></label>}
              </div>
              {all.length ? (
                <div className={`mcv-ppl ${allBusy && allReset ? "is-busy" : ""}`} onScroll={(e) => { const el = e.currentTarget; if (allMore && !allBusy && el.scrollTop + el.clientHeight > el.scrollHeight - 240) void loadAll(false); }}>
                  {all.map((p, k) => (
                    <div key={p.contact_id ?? k}>
                      <i>{(p.first_name || p.email || "?").slice(0, 1).toUpperCase()}</i>
                      <span><b>{[p.first_name, p.last_name].filter(Boolean).join(" ") || p.email}</b><em>{[p.job, p.company].filter(Boolean).join(" · ") || p.email}</em></span>
                      {p.in_lists > 1 && <u title="In more than one of these lists — it goes once">{`${p.in_lists} lists`}</u>}
                    </div>
                  ))}
                  {allBusy && !allReset && <p className="mcv-more"><span className="mg-spin is-sm" /></p>}
                </div>
              ) : allBusy ? (
                <div className="mcv-none"><span className="mg-spin" /></div>
              ) : (
                <div className="mcv-none">
                  <b>{pq.trim() ? "Nobody with that" : ids.length || m.plans.length ? "Nobody with an e-mail here yet" : "Nobody yet"}</b>
                  <em>{pq.trim() ? "Try another name, e-mail or company." : ids.length || m.plans.length ? "When people with an e-mail join these lists, they get it." : "The people show here when you choose who gets it."}</em>
                </div>
              )}
            </section>
          </aside>
        </>
      )}

      {/* ---------------- the e-mails Maya writes: the list, and the one you picked (read it with real people, change it, ask for changes) ---------------- */}
      {step === "mails" && (
        <>
          {/* the e-mails: pick one, its iterations (each version Maya wrote as she learned), the e-mail, and who got it */}
          <main className="mcv-main mcv-em" key="mails" style={stag(1)}>
            <header className="mcv-mh">
              <i className="mcv-mico">{I.spark}</i>
              <span className="mcv-esel">
                <Select value={String(isNext ? seq.steps.length : sel.s)} onChange={(v) => pickStep(Number(v))} aria-label="E-mail"
                  options={[
                    ...seq.steps.slice(0, 2).map((s, i) => {
                      const vs = s.variants.filter((v) => mailOk(v.mail)), sent = vs.reduce((t, v) => t + (statOf(i + 1, v.id)?.sent ?? 0), 0);
                      return { value: String(i), label: `E-mail ${i + 1}`, hint: vs.length ? `${vs.length} ${vs.length === 1 ? "iteration" : "iterations"} · ${fmtN(sent)} sent` : "not written yet" };
                    }),
                    ...(m.again > 0 && seq.steps.length < 2 && seq.steps[seq.steps.length - 1]?.variants.some(varOk) ? [{ value: String(seq.steps.length), label: `E-mail ${seq.steps.length + 1}`, hint: `${AGENT.name} writes it` }] : []),
                  ]} />
              </span>
              {cs && cs.variants.length > 0 && (
                <span className="mcv-esel is-it">
                  <Select value={String(sel.v)} aria-label="Iteration" onChange={(v) => { const j = Number(v); setSel({ s: sel.s, v: j }); setEdit(false); const y = cs.variants[j]; if (y) setOpenG(`${sel.s + 1}|${y.id}`); }}
                    options={cs.variants.map((v, j) => {
                      const z = statOf(sel.s + 1, v.id);
                      return { value: String(j), label: `Iteration ${j + 1}${v.retired ? "" : " · now"}`, hint: z?.sent ? `${fmtN(z.sent)} sent · ${pctOf(z.replied, z.sent)} replied` : v.retired ? "" : "Going out now" };
                    }).reverse()} />
                </span>
              )}
              {mail && (
                <span className="mcv-mode" role="group" aria-label="View">
                  <button type="button" className={edit ? "" : "is-on"} onClick={() => setEdit(false)}>{I.mail}<span>Read</span></button>
                  <button type="button" className={edit ? "is-on" : ""} onClick={() => setEdit(true)} disabled={!!cv?.retired} title={cv?.retired ? "An earlier iteration — read only" : undefined}>{I.pen}<span>Edit</span></button>
                </span>
              )}
            </header>
            {(err || d.last_error) && <p className="gp-src-note is-slim gc-note">{I.warn}<span>{err ?? d.last_error}</span></p>}
            <div className="mcv-emb">
              {!mail ? (
                <div className="mcv-empty">
                  <i>{I.spark}</i>
                  <b>{`${AGENT.name} writes e-mail ${sel.s + 1}`}</b>
                  <em>{sel.s === 0 ? (isOn ? "She's writing it — it shows here in a moment." : "She writes it when you launch, from your goal and who gets it.") : `She writes it when the first people get e-mail ${sel.s}, from how it did — it goes to whoever didn't reply.`}</em>
                </div>
              ) : edit && !cv?.retired ? (
                <div className="mcv-comp mcv-read is-edit">
                  <label className="mcv-cr"><span>Subject</span><input value={mail.subject} onChange={(e) => setMail({ subject: e.target.value })} maxLength={120} /></label>
                  {(mail.subjects ?? []).some((z) => z !== mail.subject) && <div className="mcv-alts">{(mail.subjects ?? []).filter((z) => z !== mail.subject).map((z) => <button key={z} type="button" onClick={() => setMail({ subject: z, subjects: [mail.subject, ...(mail.subjects ?? []).filter((y) => y !== z)] })} title="Use this subject">{z}</button>)}</div>}
                  <label className="mcv-cr"><span>Preview</span><input value={mail.preheader} onChange={(e) => setMail({ preheader: e.target.value })} maxLength={140} placeholder="The grey line after the subject" /></label>
                  <textarea className="mcv-body" value={mail.paragraphs.join("\n\n")} onChange={(e) => setMail({ paragraphs: e.target.value.split(/\n\s*\n/) })} aria-label="Text"
                    placeholder={'The text — a blank line between paragraphs, "- " at the start of a line for a list'} />
                  {m.goals.some((g) => g !== "reply") && (
                    <div className="mcv-cr is-btn"><span>Button</span>
                      <input value={mail.cta_label} onChange={(e) => setMail({ cta_label: e.target.value })} maxLength={60} placeholder="Book 20 minutes" aria-label="Button" />
                      <i>{I.arrow}</i>
                      <input value={mail.cta_url} onChange={(e) => setMail({ cta_url: e.target.value })} placeholder={mainLink(m) || "https://…"} aria-label="Goes to" />
                    </div>
                  )}
                  <label className="mcv-cr"><span>P.S.</span><input value={mail.ps ?? ""} onChange={(e) => setMail({ ps: e.target.value })} maxLength={300} placeholder="Optional — after the signature" /></label>
                </div>
              ) : (
                <div className="mcv-read">
                  <div className="mcv-env2">
                    <i className="mcv-av">{(fromName || "?").slice(0, 1).toUpperCase()}</i>
                    <span className="mcv-from"><strong>{fromName}</strong><small>{senders.length ? boxOf(senders[0]).email : fromText}</small></span>
                    <span className="mcv-to" role="tablist" aria-label="See it as">
                      <small>Sent to</small>
                      {(people.length ? people.slice(0, 3) : [p0 as Sample]).map((pp, k) => (
                        <button key={pp.contact_id ?? k} type="button" role="tab" aria-selected={who === k} className={who === k ? "is-on" : ""} onClick={() => setWho(k)} title={[pp.job, pp.company, pp.email].filter(Boolean).join(" · ")}>
                          {[pp.first_name, pp.last_name].filter(Boolean).join(" ") || pp.email}
                        </button>
                      ))}
                    </span>
                    {needL.length > 0 && (
                      <span className="mcv-pv-langs" role="group" aria-label="Language">
                        {[d.lang, ...needL].map((L) => <button key={L} type="button" className={pvLang === L ? "is-on" : ""} onClick={() => setPvL(L)} title={L === d.lang ? "The original" : trs?.[L] && trs[L].src === srcKey(mail) ? "Translated by Maya" : "Made when you save"}>{L.toUpperCase()}</button>)}
                      </span>
                    )}
                  </div>
                  <h3 className="mcv-subj">{shown ? campFill(capFirst(shown.subject), p0).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"') || "(no subject)" : "—"}</h3>
                  {shown?.preheader && <p className="mcv-pre">{shown.preheader}</p>}
                  {shown ? <div className="mcv-html" dangerouslySetInnerHTML={{ __html: html }} /> : <div className="mcv-html is-none">{I.globe}<span>{`The ${pvLang.toUpperCase()} version is made when you save`}</span></div>}
                </div>
              )}
            </div>

          </main>

          {/* beside it: this iteration's numbers, or the person you picked; and Maya */}
          <aside className="mcv-sum" style={stag(2)}>
            {(
              <section className="mcv-sc">
                {(() => {
                  const z = cv ? statOf(sel.s + 1, cv.id) : undefined, sent = z?.sent ?? 0;
                  return (
                    <>
                      <span className="mcv-sk"><i>{I.chart}</i>{cv ? `E-mail ${sel.s + 1} · Iteration ${sel.v + 1}` : `E-mail ${sel.s + 1}`}</span>
                      {sent ? (
                        <>
                          <div className="mcv-sn"><b><CountUp value={sent} /></b><em>sent</em></div>
                          <div className="mcv-bars is-wide">
                            {([["Opened", z!.opened], ["Clicked", z!.clicked], ["Replied", z!.replied]] as const).map(([l, n]) => (
                              <div key={l}><b>{l}</b><span><s style={{ width: `${Math.max(2, Math.round((100 * n) / sent))}%` }} /></span><em>{pctOf(n, sent)}</em></div>
                            ))}
                          </div>
                        </>
                      ) : (
                        <p className="mcv-sx is-big">{!cv ? (sel.s === 0 ? "Not written yet — it goes when you launch" : "Not written yet") : cv.retired ? "An earlier iteration" : isOn ? (sel.s === 0 ? `Every day at ${hourText(m.hour)}, to whoever is new` : "To whoever didn't reply, when their time comes") : "Not sent yet — it goes when you launch"}</p>
                      )}
                      {cv && dayOf(cv.written_at ?? d.created_at) && <p className="mcv-sx">{cv.retired ? `Used ${dayOf(cv.written_at ?? d.created_at)} – ${dayOf(cv.retired)}` : `Going out since ${dayOf(cv.written_at ?? d.created_at)}`}</p>}
                      {mail?.why && <p className="mcv-why2"><i>{I.spark}</i><span>{mail.why}</span></p>}
                    </>
                  );
                })()}
              </section>
            )}
            <section className="mcv-sc is-ask">
              <span className="mcv-sk"><i>{I.wand}</i>{`Ask ${AGENT.name}`}</span>
              {ask ? (
                <div className="mcv-askq">
                  <p>{about === false ? `${AGENT.name} uses the AI — fill in About your company first for a better e-mail.` : `${AGENT.name} uses the AI to write it.`}</p>
                  <span><button type="button" className="mg-btn is-ghost" onClick={() => setAsk(null)}>Cancel</button><button type="button" className="mcv-askgo" onClick={() => void write(ask)}>{I.spark}<span>Write it</span></button></span>
                </div>
              ) : mail && !cv?.retired ? (
                <>
                  <textarea className="mcv-askt" value={imp ?? ""} onChange={(e) => setImp(e.target.value)} maxLength={600} aria-label="What should Maya change?"
                    placeholder="What should she change? e.g. more direct, mention the 3-day close, a shorter subject"
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && imp?.trim() && busy !== "improve") { e.preventDefault(); void write("improve", imp.trim()); } }} />
                  <div className="mcv-askc">
                    {["More direct", "Shorter", "More personal", "A stronger subject", "Less salesy", "Add a concrete result"].map((t0) => <button key={t0} type="button" onClick={(e) => { const t = (e.currentTarget.textContent || t0).trim(); setImp((v) => (v?.trim() ? `${v.trim()}, ${t.charAt(0).toLowerCase()}${t.slice(1)}` : t)); }}>{t0}</button>)}
                  </div>
                  <button type="button" className="mcv-askgo" onClick={() => void write("improve", (imp ?? "").trim())} disabled={!imp?.trim() || busy === "improve"}>{busy === "improve" ? <span className="mg-spin is-sm" /> : I.spark}<span>{busy === "improve" ? "Changing…" : "Change it"}</span></button>
                  <div className="mcv-acts2">
                    <button type="button" onClick={() => setAsk("new")} disabled={!!busy}>{busy === "write" ? <span className="mg-spin is-sm" /> : I.loop}<span>Another angle</span></button>
                    {canAB && seq.ab && <button type="button" onClick={() => setAsk("variant")} disabled={!!busy}>{I.ab}<span>Another version (A/B)</span></button>}
                    {cv && cs && cs.variants.filter((v) => !v.retired).length > 1 && <button type="button" className="is-del" onClick={() => dropVar(sel.s, sel.v)}>{I.x}<span>Remove this version</span></button>}
                  </div>
                </>
              ) : mail ? (
                <p className="mcv-sx is-big">{`An earlier iteration: ${AGENT.name} learned from it to write the next one. Pick the one going out now to change it.`}</p>
              ) : (
                <div className="mcv-acts2">
                  <button type="button" className="is-go" onClick={() => setAsk("write")} disabled={!!busy}>{busy === "write" ? <span className="mg-spin is-sm" /> : I.spark}<span>{busy === "write" ? "Writing…" : `${AGENT.name}, write it now`}</span></button>
                  <button type="button" onClick={writeMine}>{I.pen}<span>Write it myself</span></button>
                </div>
              )}
            </section>
          </aside>
        </>
      )}
      {step === "people" && (
        <>
          {/* who got each e-mail × iteration: the replies and the demos booked, apart from the e-mails */}
          <main className="mcv-main mcv-em" key="people" style={stag(1)}>
            <header className="mcv-mh">
              <i className="mcv-mico">{I.people}</i>
              <h1 className="mcv-q">Who got it</h1>
            </header>
            {/* who got it: by e-mail and iteration, with the replies and the demos booked */}
            <section className="mcv-who2 is-full">
              <div className="mcv-whh">
                <label className="mcv-lq">{I.search}<input value={pq2} onChange={(e) => setPq2(e.target.value)} placeholder="Search" aria-label="Search people" /></label>
                <span className="mcv-fsel"><Select value={String(fE)} aria-label="E-mail" onChange={(v) => { setFE(Number(v)); setFI(""); }}
                  options={[{ value: "0", label: "All the e-mails" }, ...seq.steps.map((_s, i) => ({ value: String(i + 1), label: `E-mail ${i + 1}`, hint: `${fmtN(ppl.filter((p) => p.step === i + 1).length)} sent` })).filter((o) => o.hint !== "0 sent")]} /></span>
                <span className="mcv-fsel"><Select value={fI} aria-label="Iteration" onChange={(v) => setFI(v)} disabled={!fE}
                  options={[{ value: "", label: fE ? "All its iterations" : "Pick an e-mail first" }, ...(fE ? (seq.steps[fE - 1]?.variants ?? []).map((v, j) => ({ value: v.id, label: `Iteration ${j + 1}${v.retired ? "" : " · now"}`, hint: `${fmtN(ppl.filter((p) => p.step === fE && p.variant === v.id).length)} sent` })) : [])]} /></span>
                <span className="mcv-mode mcv-pf" role="group" aria-label="Show">
                  {([["all", "Everyone", ppl.length], ["replied", "Replied", ppl.filter((p) => p.replied_at).length], ["demo", "Demos", ppl.filter((p) => p.booked_at).length]] as const).map(([k, l, n]) => (
                    <button key={k} type="button" className={pf === k ? "is-on" : ""} onClick={() => setPf(k)}><span>{l}</span><em>{fmtN(n)}</em></button>
                  ))}
                </span>
              </div>
              <div className={`mcv-whl ${zk ? "is-zoom" : ""}`} key={`z${zk}`}>
                {!pplOk ? <div className="mcv-none"><span className="mg-spin" /></div> : !groups.length ? (
                  <div className="mcv-none"><b>Nobody yet</b><em>{isOn ? "The people show here as the e-mails go out." : "The people show here once you launch."}</em></div>
                ) : groups.map((g) => {
                  const open = openG === g.key || pf !== "all" || !!pq2.trim() || !!fE;
                  return (
                    <div key={g.key} className={`mcv-wg ${open ? "is-open" : ""} ${g.step === sel.s + 1 && g.variant === cv?.id ? "is-cur" : ""}`}>
                      <button type="button" className="mcv-wgh" onClick={() => setOpenG(open && pf === "all" ? null : g.key)} aria-expanded={open}>
                        <i>{g.step}</i>
                        <span><b>{`E-mail ${g.step} · Iteration ${g.it}`}</b><em>{g.subject}</em></span>
                        <small><span>{`${fmtN(g.rows.length)} sent`}</span>{g.rep > 0 && <span className="is-rep">{`${fmtN(g.rep)} replied`}</span>}{g.demo > 0 && <span className="is-demo">{g.demo === 1 ? "1 demo" : `${fmtN(g.demo)} demos`}</span>}</small>
                        <s>{I.down}</s>
                      </button>
                      {open && g.rows.map((p) => (
                        <Fragment key={p.send_id}>
                        <button type="button" className={`mcv-wp ${pSel?.send_id === p.send_id ? "is-on" : ""}`} onClick={() => setPSel(pSel?.send_id === p.send_id ? null : p)}>
                          <i>{(p.name || p.email || "?").slice(0, 1).toUpperCase()}</i>
                          <span><b>{p.name || p.email}</b><em>{[p.job, p.company].filter(Boolean).join(" · ") || p.email}</em></span>
                          <small>{dayOf(p.sent_at)}</small>
                          <span className="mcv-flags">
                            {p.opened_at && <u title="Opened">{I.eye}</u>}
                            {p.clicked_at && <u title="Clicked">{I.link}</u>}
                            {p.replied_at && <u className="is-rep">{I.reply}<span>Replied</span></u>}
                            {p.booked_at && <u className="is-demo">{I.cal}<span>Demo</span></u>}
                          </span>
                        </button>
                        {pSel?.send_id === p.send_id && (
                          <div className="mcv-wpd">
                            <ol className="mcv-ptl is-row">
                              <li><b>{`Sent ${dayOf(p.sent_at)}`}</b><em>{p.email}</em></li>
                              {p.opened_at && <li><b>Opened</b><em>{dayOf(p.opened_at)}</em></li>}
                              {p.clicked_at && <li><b>Clicked the button</b><em>{dayOf(p.clicked_at)}</em></li>}
                              {p.replied_at && <li className="is-rep"><b>Replied</b><em>{dayOf(p.replied_at)}</em></li>}
                              {p.booked_at && <li className="is-demo"><b>Booked a demo</b><em>{p.booked_for ? `Meeting on ${fmtSend(Date.parse(p.booked_for))}` : dayOf(p.booked_at)}</em></li>}
                            </ol>
                            {p.reply ? <blockquote className="mcv-reply"><small>Their reply</small>{p.reply}</blockquote> : p.replied_at ? <p className="mcv-sx">The reply is in your inbox.</p> : !p.opened_at ? <p className="mcv-sx">Not opened yet.</p> : null}
                            {p.replied_at && <MayaThread w={w} series={camp.id} email={p.email} />}
                          </div>
                        )}
                        </Fragment>
                      ))}
                    </div>
                  );
                })}
              </div>
            </section>
          </main>
          {/* the journey, on the right: folds away to a thin rail; a step filters the list on the left */}
          <aside ref={jrRef} className={`mcv-jr ${jrOpen ? "is-open" : ""}`} style={stag(2)} aria-label="Campaign journey">
            <button type="button" className="mcv-jr-tg" onClick={foldJr} aria-expanded={jrOpen} title={jrOpen ? "Fold the journey" : "Open the journey"}>{I.down}</button>
            {jrOpen && <button type="button" className="mcv-jr-wide" onClick={openBoard} title="See the whole journey, over time">{I.wide}<span>Board</span></button>}
            <div className="mcv-jr-mini" aria-hidden={jrOpen}>
              <span>Journey</span>
              {jy.steps.map((st) => (
                <button key={st.e} type="button" tabIndex={jrOpen ? -1 : 0} className={`${st.sent ? "is-done" : ""} ${fE === st.e ? "is-on" : ""}`} disabled={!st.sent} onClick={() => zoomTo(st.e, "")} title={`E-mail ${st.e} · ${fmtN(st.sent)} sent`}>{st.e}</button>
              ))}
            </div>
            <div className="mcv-jr-in" aria-hidden={!jrOpen}>
              <header className="mcv-jr-hd">
                <small>Campaign journey</small>
                <b>{jy.atE ? `E-mail ${jy.atE} of ${jy.max}` : "Not sent yet"}</b>
                <em>{jy.inLists ? `${fmtN(jy.reached)} of ${fmtN(jy.inLists)} people reached` : `${fmtN(jy.reached)} people reached`}</em>
                <span className="mcv-jr-bar"><s style={{ width: wOf(jy.reached, jy.inLists || jy.reached) }} /></span>
              </header>
              <div className="mcv-jr-kp">
                <div><b>{fmtN(jy.sent)}</b><em>E-mails sent</em></div>
                <div className="is-rep"><b>{fmtN(jy.rep)}</b><em>{`Replied · ${pct(jy.rep, jy.reached)}`}</em></div>
                <div className="is-demo"><b>{fmtN(jy.demo)}</b><em>Demos booked</em></div>
                <div className="is-ai"><b>{aiRows === null ? "…" : aiRows.length ? eurTxt(jy.total) : "—"}</b><em>{aiRows?.length ? "AI so far" : "AI · counted from now on"}</em></div>
              </div>
              <div className="mcv-jr-body">
                <section className="mcv-jr-sec">
                  <h3>The e-mails</h3>
                  <ol className="mcv-jr-tl">
                    {jy.steps.map((st) => (
                      <li key={st.e} className={`${st.sent ? "is-done" : ""} ${st.e === jy.atE ? "is-cur" : ""}`}>
                        <button type="button" className={`mcv-jr-st ${fE === st.e && !fI ? "is-on" : ""}`} disabled={!st.sent} onClick={() => zoomTo(st.e, "")}>
                          <i>{st.e}</i>
                          <span><b>{`E-mail ${st.e}`}</b><em>{st.e === 1 ? "The first e-mail" : st.wait === 1 ? `1 day after e-mail ${st.e - 1}` : `${st.wait} days after e-mail ${st.e - 1}`}</em></span>
                          <u><b>{fmtN(st.sent)}</b><em>got it</em></u>
                        </button>
                        {st.sent > 0 && <div className="mcv-jr-mx">
                          <span className="is-rep">{I.reply}{`${fmtN(st.rep)} · ${pct(st.rep, st.sent)}`}</span>
                          <span className="is-demo">{I.cal}{st.demo === 1 ? "1 demo" : `${fmtN(st.demo)} demos`}</span>
                          {st.eur > 0 && <span className="is-ai">{I.spark}{eurTxt(st.eur)}</span>}
                        </div>}
                        <ul>
                          {st.its.map((it) => (
                            <li key={it.id}>
                              <button type="button" className={`mcv-jr-it ${fE === st.e && fI === it.id ? "is-on" : ""} ${it.live ? "is-live" : ""}`} disabled={!it.sent} onClick={() => zoomTo(st.e, it.id)}>
                                <span><b>{`Iteration ${it.n}`}{it.live && <small>now</small>}</b><em>{it.subject}</em></span>
                                <span className="mcv-jr-nums">
                                  <u title="Got it">{fmtN(it.sent)}</u>
                                  {it.rep > 0 && <u className="is-rep" title="Replied">{I.reply}{fmtN(it.rep)}</u>}
                                  {it.demo > 0 && <u className="is-demo" title="Demos">{I.cal}{fmtN(it.demo)}</u>}
                                </span>
                                <span className="mcv-jr-rate"><s style={{ width: wOf(it.rep, it.sent) }} /></span>
                                <small className="mcv-jr-foot"><span>{it.sent ? `${pct(it.rep, it.sent)} replied` : "Not sent yet"}</span>{it.eur > 0 && <span className="is-ai">{`AI cost ${eurTxt(it.eur)}`}</span>}</small>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ol>
                </section>
                <section className="mcv-jr-sec">
                  <h3>Where they came from</h3>
                  {cLists === null ? <div className="mcv-none"><span className="mg-spin" /></div> : !cLists.length ? <p className="mcv-sx">No lists on this campaign.</p> : cLists.map((l) => (
                    <div key={l.list_id} className="mcv-jr-ls">
                      <i>{l.from_search ? I.search : I.list}</i>
                      <span><b>{l.name}</b><em>{l.from_search ? `Maya search · ${fmtN(l.people)} people` : `List · ${fmtN(l.people)} people`}</em></span>
                      <span className="mcv-jr-bar"><s style={{ width: wOf(l.reached, l.people) }} /></span>
                      <small><b>{`${fmtN(l.reached)} people reached`}</b><span className="is-rep">{`${fmtN(l.replied)} replied`}</span><span className="is-demo">{l.demos === 1 ? "1 demo" : `${fmtN(l.demos)} demos`}</span></small>
                    </div>
                  ))}
                </section>
              </div>
            </div>
          </aside>
          {/* the board: the journey grows out of the panel over "Who got it" — e-mails left to right, then over time */}
          {jb !== "off" && board && (
            <section className={`mcv-jb ${jb === "out" ? "is-out" : ""}`} style={{ ["--from" as string]: `${jbFrom}px` } as CSSProperties} aria-label="Campaign journey board">
              <header className="mcv-jb-hd">
                <div className="mcv-jb-kp">
                  <div><i>{I.mail}</i><span><b>{fmtN(jy.sent)}</b><em>E-mails sent</em></span></div>
                  <div><i>{I.people}</i><span><b>{fmtN(jy.reached)}</b><em>{jy.inLists ? `of ${fmtN(jy.inLists)} people` : "People reached"}</em></span><s style={{ width: wOf(jy.reached, jy.inLists || jy.reached) }} /></div>
                  <div className="is-rep"><i>{I.reply}</i><span><b>{pct(jy.rep, jy.reached)}</b><em>{jy.rep === 1 ? "1 replied" : `${fmtN(jy.rep)} replied`}</em></span><s style={{ width: wOf(jy.rep, jy.reached) }} /></div>
                  <div className="is-demo"><i>{I.cal}</i><span><b>{fmtN(jy.demo)}</b><em>{board.linked ? `Demos · ${fmtN(board.linked)} from the link` : "Demos booked"}</em></span></div>
                  <div className="is-ai"><i>{I.spark}</i><span><b>{aiRows?.length ? eurTxt(jy.total) : "—"}</b><em>AI so far</em></span></div>
                </div>
                <button type="button" className="mcv-jb-x" onClick={() => closeBoard()} title="Back to the list (Esc)" aria-label="Back to the list">{I.narrow}</button>
              </header>
              <div className="mcv-jb-road">
                {jy.steps.map((st) => {
                  const T = board.stepT.get(st.e);
                  return (
                    <Fragment key={st.e}>
                      {st.e > 1 && <div className={`mcv-jb-gap ${st.sent ? "is-done" : ""}`} style={{ ["--c" as string]: st.e - 1 } as CSSProperties}><span>{st.wait === 1 ? "1 day" : `${st.wait} days`}</span></div>}
                      <article className={`mcv-jb-col ${st.sent ? "is-done" : ""} ${st.e === jy.atE ? "is-cur" : ""}`} style={{ ["--c" as string]: st.e - 1 } as CSSProperties}>
                        <header className="mcv-jb-ch">
                          <i>{st.e}</i>
                          <span><b>{`E-mail ${st.e}`}</b><em>{T ? (T.first === T.last || dShort(new Date(T.first).toISOString()) === dShort(new Date(T.last).toISOString()) ? dShort(new Date(T.first).toISOString()) : `${dShort(new Date(T.first).toISOString())} – ${dShort(new Date(T.last).toISOString())}`) : "Not sent yet"}</em></span>
                          <u><b>{fmtN(st.sent)}</b><em>got it</em></u>
                        </header>
                        <div className="mcv-jb-fn">
                          <span className="is-rep"><b>{pct(st.rep, st.sent)}</b><em>{st.rep === 1 ? "1 replied" : `${fmtN(st.rep)} replied`}</em><s style={{ width: wOf(st.rep, st.sent) }} /></span>
                          <span className="is-demo"><b>{fmtN(st.demo)}</b><em>{st.demo === 1 ? "demo" : "demos"}</em><s style={{ width: wOf(st.demo, st.sent) }} /></span>
                          {st.eur > 0 && <span className="is-ai"><b>{eurTxt(st.eur)}</b><em>AI</em></span>}
                        </div>
                        <div className="mcv-jb-its">
                          {st.its.map((it) => {
                            const X = board.its.get(`${st.e}|${it.id}`);
                            const booked = X?.people ?? [];
                            return (
                              <button key={it.id} type="button" className={`mcv-jb-it ${it.live ? "is-live" : "is-old"}`} disabled={!it.sent} onClick={() => closeBoard(() => zoomTo(st.e, it.id))} title="See who got it">
                                <span className="mcv-jb-ih"><i>{it.n}</i><b>{`Iteration ${it.n}`}</b>{it.live ? <small>now</small> : <small className="is-off">retired</small>}{X && <em>{dShort(new Date(X.first).toISOString())}</em>}</span>
                                <span className="mcv-jb-sj">{it.subject || "—"}</span>
                                <span className="mcv-jb-nums">
                                  <span title="Got it"><i>{I.people}</i><b>{fmtN(it.sent)}</b></span>
                                  <span title="Opened"><i>{I.eye}</i><b>{pct(X?.opened ?? 0, it.sent)}</b></span>
                                  <span className="is-rep" title="Replied"><i>{I.reply}</i><b>{pct(it.rep, it.sent)}</b></span>
                                  <span className={`is-demo ${it.demo ? "has" : ""}`} title="Demos booked"><i>{I.cal}</i><b>{fmtN(it.demo)}</b></span>
                                </span>
                                <span className="mcv-jb-bar" title={`${pct(X?.opened ?? 0, it.sent)} opened · ${pct(it.rep, it.sent)} replied`}><s className="is-op" style={{ width: wOf(X?.opened ?? 0, it.sent) }} /><s className="is-rp" style={{ width: wOf(it.rep, it.sent) }} /></span>
                                {booked.length > 0 && (
                                  <span className="mcv-jb-dm">
                                    {booked.slice(0, 3).map((p) => (
                                      <span key={p.send_id} title={dHow.get(p.send_id) === "link" ? "Booked from this e-mail's link" : "Booked after this e-mail (the last one they got)"}>
                                        <i>{dHow.get(p.send_id) === "link" ? I.link : I.cal}</i><b>{p.name.split(" ")[0]}</b>{p.company ? <em>{p.company}</em> : null}
                                      </span>
                                    ))}
                                    {booked.length > 3 && <span className="is-more">{`+${booked.length - 3}`}</span>}
                                  </span>
                                )}
                                {it.eur > 0 && <small className="mcv-jb-eur">{`AI cost ${eurTxt(it.eur)}`}</small>}
                              </button>
                            );
                          })}
                        </div>
                      </article>
                    </Fragment>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}

    </div>
  );
}

/* ================================================================== Maya's e-mail conversation with one person (SQL 214) */
function MayaThread({ w, series, email }: { w: GrowWorld; series: string; email: string }) {
  const [x, setX] = useState<{ conv: MailConv | null; msgs: MailMsg[] } | null>(null);
  const [say, setSay] = useState("");
  const load = () => void mailConv(series, email).then(setX);
  useEffect(load, [series, email]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!x?.conv) return null;
  const c = x.conv;
  const act = async (body: Record<string, unknown>) => {
    const { data, error } = await supabase.functions.invoke("marketing-hub", { body: { action: "mail_conv", id: c.id, ...body } });
    if (error || (data as { error?: string })?.error) { w.toast((data as { error?: string })?.error ?? error?.message ?? "Error"); return; }
    setSay(""); load();
  };
  const ST: Record<string, [keyof typeof PHASE, string]> = { talking: ["talking", `${AGENT.name} is answering`], handoff: ["handoff", "Needs you"], demo: ["demo", "Demo booked"], declined: ["declined", "Said no — stopped"], closed: ["no_reply", "Stopped by you"] };
  const [ph, label] = ST[c.state] ?? ["talking", c.state];
  return (
    <div className="mps-conv">
      <div className="mps-conv-h">
        <em className={`mps-ph is-${PHASE[ph].tone}`}><s />{label}{c.turns > 0 && <small>{`${c.turns} ${c.turns === 1 ? "answer" : "answers"}`}</small>}</em>
        <span />
        {(c.state === "handoff" || c.state === "closed") && <button type="button" onClick={() => void act({ do: "resume" })}>{`Back to ${AGENT.name}`}</button>}
        {(c.state === "talking" || c.state === "handoff") && <button type="button" className="is-stop" onClick={() => void act({ do: "stop" })}>Stop</button>}
      </div>
      {c.note && <p className={`mps-why ${c.state === "handoff" ? "is-warn" : ""}`}>{c.note}</p>}
      {c.error && <p className="mps-why is-warn">{c.error}</p>}
      {x.msgs.map((m) => <p key={m.id} className={`mps-msg ${m.dir === "out" ? "is-me" : ""}`}>{m.body}<small>{fmtSend(Date.parse(m.at))}</small></p>)}
      {c.draft && <p className="mps-msg is-me is-next"><em>{`Next answer · ${c.draft_at ? fmtSend(Date.parse(c.draft_at)) : "soon"}`}</em>{c.draft}</p>}
      {c.state !== "demo" && c.state !== "declined" && (
        <form className="mps-say" onSubmit={(e) => { e.preventDefault(); if (say.trim()) void act({ do: "say", text: say }); }}>
          <textarea value={say} onChange={(e) => setSay(e.target.value)} rows={2} placeholder={`Write the next answer yourself — it goes in the same thread instead of ${AGENT.name}'s`} />
          <button type="submit">Send</button>
        </form>
      )}
    </div>
  );
}

/* ================================================================== "Best time": what Maya knows (SQL 215) */
const DOW3 = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
function BestTime({ model, best, next }: { model: StModel | null; best: Camp["best"]; next: string | null }) {
  const top = model ? stTop(model) : best?.top ?? [];
  const n = model?.n ?? best?.n ?? 0, replies = model?.replies ?? best?.replies ?? 0, conf = model?.conf ?? best?.conf ?? "low";
  const means = model?.slots.map((x) => x.mean) ?? [];
  const lo = means.length ? Math.min(...means) : 0, hi = means.length ? Math.max(...means) : 1;
  const nx = next ? (() => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(next)).map((x) => [x.type, x.value])); return { dow: DOW3.indexOf(String(p.weekday)), hour: Number(p.hour) }; })() : null;
  const HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
  return (
    <div className="mps-best">
      <div className="mps-best-h">
        <b>{`When your e-mails get answered`}</b>
        <u className={`is-${conf}`}>{conf === "high" ? "Confident" : conf === "medium" ? "Learning" : "Starting out"}</u>
      </div>
      {model ? (
        <div className="mps-heat" role="img" aria-label="Weekday by hour">
          <span />{HOURS.map((h) => <em key={h}>{h}</em>)}
          {[1, 2, 3, 4, 5, 6, 7].map((dw, r) => (
            <Fragment key={dw}>
              <b>{DOW3[dw]}</b>
              {HOURS.map((h, c) => {
                const sl = model.slots.find((x) => x.dow === dw && x.hour === h);
                const v = sl ? (sl.mean - lo) / Math.max(1e-9, hi - lo) : 0;
                const isTop = top.some((t) => t.dow === dw && t.hour === h), isNext = nx?.dow === dw && nx?.hour === h;
                return <i key={h} className={`${isTop ? "is-top" : ""} ${isNext ? "is-next" : ""} ${sl?.n ? "has-n" : ""}`} style={{ ["--v" as string]: v.toFixed(3), animationDelay: `${(r * 13 + c) * 0.006}s` }} title={`${DOW3[dw]} ${hourText(h)} · ${sl?.n ? `${fmtN(sl.n)} e-mails sent` : "no e-mails yet"}`} />;
              })}
            </Fragment>
          ))}
        </div>
      ) : null}
      <div className="mps-best-k">
        {top.map((t) => <span key={`${t.dow}-${t.hour}`}><s />{`${DOW3[t.dow]} ${hourText(t.hour)}`}</span>)}
        {nx && <span className="is-next"><s />{`Next batch: ${fmtSend(Date.parse(next!))}`}</span>}
      </div>
      <p>{n ? `From ${fmtN(n)} e-mails and ${fmtN(replies)} replies of yours — replies count most, clicks half, opens a little. ` : "No e-mails of yours yet: it starts from what works in B2B (Tuesday to Thursday mornings) and learns from every reply. "}Each day's batch goes at the best moment of the next days, and Maya keeps testing other moments a little.</p>
    </div>
  );
}
/** the next send: "Best time" → the model's best guess now (the server draws each next one); else the fixed hour */
async function campNextAt(mm: CampMaya, sched: SeriesSchedule): Promise<number | null> {
  if (mm.timing === "best") {
    const model = await sendModel();
    const nx = model ? stNext(model, Date.now(), false) : null;
    if (nx) return nx.at;
  }
  return recNext(sched, Date.now());
}
