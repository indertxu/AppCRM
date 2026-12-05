/* =====================================================================
   BASE: a copy of Enterprise's src/components/pages/contacts/agent/MkInbound.tsx (2026-12-05, imports adjusted) — keep them the same.
   ENTERPRISE · Maya › Inbound leads (2026-12-05, SQL 185 mk_inbound).
   The people who come to you — every form answer (series e-mails, the website, links, campaigns) — and what
   Maya does with them by herself:
     · every answer also joins one inbound list (trigger on mk_form_responses, whatever list the form fills);
     · every new lead gets a welcome series (an automatic series on that list);
     · each lead is scored like the people she finds (role, work e-mail, country → A / B / C) and the best are flagged;
     · where leads come from (source / form), and what to fix or add (forms with no answers, series with no form,
       no form on the website, a lead magnet).
   ===================================================================== */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../../../components/api/supabase";
import { countryName } from "../../../contacts/contactProfile";
import { AGENT } from "./MkAgent";
import { blankIcp, fmtAgo, fmtN, icpOf, leadScore, type GrowWorld, type Icp } from "./grow";
import "./MkGrow.css";

const P = (d: ReactNode, s = 16) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  inbox: P(<><path d="M3 13l2.5-7.5A2 2 0 0 1 7.4 4h9.2a2 2 0 0 1 1.9 1.5L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M3 13h5l1.5 2.5h5L16 13h5" /></>),
  route: P(<><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="M8.5 6H15a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h6.5" /></>),
  loop: P(<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4" />),
  star: P(<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" />),
  form: P(<><rect x="5" y="3.5" width="14" height="17" rx="2.5" /><path d="M9 8h6M9 12h6M9 16h3" /></>),
  globe: P(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" /></>),
  gift: P(<><rect x="3.5" y="8" width="17" height="4" rx="1" /><path d="M5 12v8h14v-8M12 8v12M12 8c-1.5-3-5-3.5-5-1.2C7 8 9 8 12 8zM12 8c1.5-3 5-3.5 5-1.2C17 8 15 8 12 8z" /></>),
  check: P(<path d="M5 12.5l4.5 4.5L19 7.5" />), arrow: P(<path d="M5 12h14M13 6l6 6-6 6" />), warn: P(<><path d="M12 4 2.5 20h19z" /><path d="M12 10v4.5M12 17.5h.01" /></>),
  mail: P(<><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></>),
};
const stag = (i: number) => ({ ["--i" as string]: i }) as CSSProperties;
const INBOUND_NAME = "Maya · Inbound leads";
const HOT_NAME = "Maya · Hot leads";
const SRC_L: Record<string, string> = { email: "E-mail", web: "Website", website: "Website", linkedin: "LinkedIn", link: "A shared link", direct: "Direct link", qr: "QR code", ads: "Ads", facebook: "Facebook", instagram: "Instagram" };
const srcOf = (r: Resp) => String(r.meta?.utm_source || r.source || "direct").toLowerCase().trim() || "direct";

interface Form { id: string; name: string; status: string; settings: any; response_count: number; last_response_at: string | null; created_at: string }
interface Resp { id: string; form_id: string; contact_id: string | null; email: string | null; source: string | null; meta: any; created_at: string }
interface Person { id: string; first_name: string | null; last_name: string | null; position: string | null; email: string | null; country: string | null }
interface Ser { id: string; name: string; status: string; list_id: string | null; next_at: string | null; form: { on?: boolean } | null; ai: boolean }

export default function MkInbound({ w }: { w: GrowWorld }) {
  const [forms, setForms] = useState<Form[]>([]);
  const [resp, setResp] = useState<Resp[]>([]);
  const [people, setPeople] = useState<Map<string, Person>>(new Map());
  const [series, setSeries] = useState<Ser[]>([]);
  const [icp, setIcp] = useState<Icp>(blankIcp());
  const [inbound, setInbound] = useState<{ list_id: string | null; active: boolean } | null>(null);
  const [noTable, setNoTable] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const since = useMemo(() => new Date(Date.now() - 90 * 864e5).toISOString(), []);

  const load = async () => {
    const [f, r, s, p, ib] = await Promise.all([
      supabase.from("mk_forms").select("id, name, status, settings, response_count, last_response_at, created_at").order("created_at", { ascending: false }),
      supabase.from("mk_form_responses").select("id, form_id, contact_id, email, source, meta, created_at").gte("created_at", since).order("created_at", { ascending: false }).limit(3000),
      supabase.from("mk_recurring").select("id, name, status, list_id, next_at, form, ai"),
      supabase.from("mk_prospect_plans").select("icp").order("created_at").limit(1),
      supabase.from("mk_inbound").select("list_id, active").maybeSingle(),
    ]);
    setForms((f.data ?? []) as Form[]);
    const rs = (r.data ?? []) as Resp[];
    setResp(rs);
    setSeries((s.data ?? []) as Ser[]);
    setIcp(((p.data ?? []) as any[])[0]?.icp ? icpOf(((p.data ?? []) as any[])[0].icp) : blankIcp());
    if (ib.error) setNoTable(true); else setInbound((ib.data as any) ?? null);
    const ids = [...new Set(rs.map((x) => x.contact_id).filter(Boolean))] as string[];
    const m = new Map<string, Person>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await supabase.from("contacts").select("id, first_name, last_name, position, email, country").in("id", ids.slice(i, i + 200));
      ((data ?? []) as Person[]).forEach((c) => m.set(c.id, c));
    }
    setPeople(m); setLoaded(true);
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- the numbers ---------- */
  const d30 = Date.now() - 30 * 864e5;
  const last30 = resp.filter((r) => Date.parse(r.created_at) >= d30);
  const prev30 = resp.filter((r) => { const t = Date.parse(r.created_at); return t < d30 && t >= d30 - 30 * 864e5; });
  const scored = useMemo(() => {
    const seen = new Set<string>();
    return resp.filter((r) => { const k = r.contact_id ?? r.email ?? r.id; if (seen.has(k)) return false; seen.add(k); return true; }).map((r) => {
      const c = r.contact_id ? people.get(r.contact_id) : undefined;
      const sc = leadScore({ position: c?.position, email: c?.email ?? r.email, country: c?.country }, icp, countryName);
      return { r, c, ...sc };
    });
  }, [resp, people, icp]);
  const new30 = scored.filter((x) => Date.parse(x.r.created_at) >= d30);
  const hot = new30.filter((x) => x.tier === "A");
  const good = new30.filter((x) => x.tier === "B");
  const bySrc = useMemo(() => {
    const m = new Map<string, { k: string; people: Set<string>; a: number; last: string }>();
    for (const x of scored) {
      const k = srcOf(x.r);
      const g = m.get(k) ?? { k, people: new Set<string>(), a: 0, last: x.r.created_at };
      g.people.add(x.r.contact_id ?? x.r.email ?? x.r.id);
      if (x.tier !== "C") g.a++;
      if (x.r.created_at > g.last) g.last = x.r.created_at;
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.people.size - a.people.size);
  }, [scored, resp]);
  const byForm = useMemo(() => {
    const m = new Map<string, number>();
    last30.forEach((r) => m.set(r.form_id, (m.get(r.form_id) ?? 0) + 1));
    return m;
  }, [last30]);

  /* ---------- what Maya runs ---------- */
  const inboundList = inbound?.list_id ? w.lists.find((l) => l.id === inbound.list_id) : null;
  const routed = !!(inbound?.active && inbound.list_id);
  const welcome = inbound?.list_id ? series.find((s) => s.list_id === inbound.list_id && s.status !== "ended") : null;
  const live = forms.filter((f) => f.status === "live");
  const activeSeries = series.filter((s) => s.status === "active");
  const seriesNoForm = activeSeries.filter((s) => !s.form?.on);

  const ensureList = async (name: string, desc: string): Promise<string | null> => {
    const have = w.lists.find((l) => l.name === name && l.kind === "static" && l.entity === "contacts");
    if (have) return have.id;
    const { data, error } = await supabase.from("marketing_lists").insert({ name, description: desc, entity: "contacts", kind: "static", folder: "Maya", definition: { groups: [{ id: "g1", match: "all", conds: [] }], groupsMatch: "any", dealScope: "direct", who: "all" }, member_count: 0 }).select("id").single();
    if (error || !data) { setErr(error?.message ?? "Couldn't make the list"); return null; }
    return (data as any).id;
  };
  const addMembers = async (listId: string, ids: string[]) => {
    const { data: cur } = await supabase.from("marketing_list_members").select("contact_id").eq("list_id", listId).limit(20000);
    const have = new Set(((cur ?? []) as any[]).map((m) => m.contact_id));
    const add = [...new Set(ids)].filter((id) => !have.has(id));
    for (let i = 0; i < add.length; i += 500) await supabase.from("marketing_list_members").insert(add.slice(i, i + 500).map((contact_id) => ({ list_id: listId, contact_id })));
    await supabase.from("marketing_lists").update({ member_count: have.size + add.length, updated_at: new Date().toISOString() }).eq("id", listId);
    return add.length;
  };
  const route = async (on: boolean) => {
    if (noTable) { setErr("Run the last part of sql/185_mk_prospecting.sql (mk_inbound) in Supabase first."); return; }
    setBusy("route"); setErr(null);
    const listId = on ? inbound?.list_id ?? (await ensureList(INBOUND_NAME, "Everyone who answered a form — Maya adds them by herself")) : inbound?.list_id ?? null;
    if (on && !listId) { setBusy(null); return; }
    const { error } = await supabase.from("mk_inbound").upsert({ list_id: listId, active: on, updated_at: new Date().toISOString() });
    if (error) { setBusy(null); setErr(error.message); return; }
    let added = 0;
    if (on && listId) added = await addMembers(listId, resp.map((r) => r.contact_id).filter(Boolean) as string[]);
    setBusy(null);
    w.toast(on ? `On — every form answer joins “${INBOUND_NAME}”${added ? ` (${fmtN(added)} from the last 90 days added now)` : ""}` : "Off — answers only go where each form says");
    w.reload(); await load();
  };
  const welcomeSeries = () => {
    if (!inbound?.list_id) { setErr("Switch on “Every answer joins one list” first — the welcome series writes to that list."); return; }
    w.newSeries({
      name: "Welcome new leads", ai: true, list_id: inbound.list_id, max_per_send: 300, avoid_days: 7,
      brief: `A warm, useful e-mail to people who just answered one of our forms: thank them, give one concrete idea related to what they told us, and offer a short call. Each send a new angle — never the same e-mail twice to the same person.`,
      schedule: { kind: "every", n: 1, unit: "week", days: [2, 4], time: "09:30", start: new Date().toISOString().slice(0, 10), end: { kind: "never" } },
      form: { on: false, mode: "each" },
    });
  };
  const hotList = async () => {
    setBusy("hot"); setErr(null);
    const id = await ensureList(HOT_NAME, "Inbound leads Maya scored best (role, work e-mail, country)");
    if (!id) { setBusy(null); return; }
    const n = await addMembers(id, scored.filter((x) => x.tier === "A" && x.r.contact_id).map((x) => x.r.contact_id!) );
    setBusy(null); w.toast(n ? `${fmtN(n)} hot leads added to “${HOT_NAME}”` : `“${HOT_NAME}” is up to date`); w.reload();
  };

  /* ---------- what to fix or add ---------- */
  const ideas: { key: string; ico: ReactNode; title: string; why: string; cta: string; go: () => void; tone?: "warn" }[] = [];
  if (!live.length) ideas.push({ key: "first", ico: I.form, title: "Publish your first lead form", why: "Without a live form nobody can raise their hand. One short form — name, work e-mail, one question — is enough to start.", cta: "Make a form", go: () => w.go("forms") });
  const dead = live.filter((f) => !f.response_count && Date.now() - Date.parse(f.created_at) > 14 * 864e5);
  if (dead.length) ideas.push({ key: "dead", ico: I.warn, tone: "warn", title: `Rework “${dead[0].name}”${dead.length > 1 ? ` and ${dead.length - 1} more` : ""}`, why: "Live for more than two weeks and nobody answered. Fewer questions, a clearer promise, or put it where people see it.", cta: "Open forms", go: () => w.go("forms") });
  if (seriesNoForm.length) ideas.push({ key: "series", ico: I.loop, title: `Add a form to ${seriesNoForm.length === 1 ? `“${seriesNoForm[0].name}”` : `${seriesNoForm.length} series`}`, why: "A one-click question in every e-mail turns readers into leads you can see — the answers land on the contact.", cta: "Open the series", go: () => w.go("series") });
  if (!resp.some((r) => /web/.test(srcOf(r)))) ideas.push({ key: "web", ico: I.globe, title: "Put a form on your website", why: "Visitors who are interested now have nowhere to say so. A form in the hero or at the end of a page catches them.", cta: "Open the website", go: () => w.go("website") });
  ideas.push({ key: "magnet", ico: I.gift, title: "Offer something in exchange for an e-mail", why: "A checklist, a template or a short guide on the topic your best e-mails are about. People who download it tell you who they are — and what they care about.", cta: "Make the form", go: () => w.go("forms") });

  const delta = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : null);
  const dl = delta(last30.length, prev30.length);

  if (!loaded) return <div className="mkx-page mg"><div className="mg-wait"><span className="mg-spin" />Reading who came to you…</div></div>;
  return (
    <div className="mkx-page mg">
      {w.bar && createPortal(<div className="em-tools mg-tools"><span className="mg-state"><i />{routed ? `${AGENT.name} handles every new lead` : "Not handled yet"}</span></div>, w.bar)}
      {err && <p className="mg-alert">{I.warn}<span>{err}</span></p>}
      {noTable && <p className="mg-alert is-soft">{I.warn}<span>Run the last part of <code>sql/185_mk_prospecting.sql</code> (mk_inbound) in Supabase to let {AGENT.name} route every answer.</span></p>}

      <section className="mg-funnel" style={stag(0)}>
        <div className="mg-fn-h"><b className="mg-title">Inbound leads</b><em>The people who come to you · last 30 days</em></div>
        <div className="mg-fn">
          <Stat i={0} label="Answers" v={fmtN(last30.length)} sub={dl == null ? "first month" : `${dl >= 0 ? "+" : ""}${dl}% vs the 30 days before`} />
          <Stat i={1} label="New people" v={fmtN(new30.length)} sub={`${fmtN(scored.length)} in 90 days`} />
          <Stat i={2} label="Hot (A)" v={fmtN(hot.length)} sub="right role, work e-mail" lime />
          <Stat i={3} label="Good (B)" v={fmtN(good.length)} sub="worth a follow-up" />
          <Stat i={4} label="Best source" v={bySrc[0] ? (SRC_L[bySrc[0].k] ?? bySrc[0].k) : "—"} sub={bySrc[0] ? `${fmtN(bySrc[0].people.size)} people` : "no answers yet"} small />
        </div>
      </section>

      <section className="mg-sec" style={stag(1)}>
        <header className="mg-h"><b>What {AGENT.name} does with every lead</b><em>By herself, as soon as someone answers</em></header>
        <div className="mg-autos">
          <Auto i={0} on={routed} ico={I.route} title="Every answer joins one list" text={routed ? `“${inboundList?.name ?? INBOUND_NAME}” · ${fmtN(inboundList?.member_count ?? 0)} people — whatever list each form also fills` : `All forms — series, website, links — feed “${INBOUND_NAME}”, so nobody is missed`}
            cta={routed ? "Switch off" : "Switch on"} onClick={() => void route(!routed)} busy={busy === "route"} />
          <Auto i={1} on={!!welcome && welcome.status === "active"} ico={I.loop} title="New leads get a welcome series" text={welcome ? `“${welcome.name}” · ${welcome.status === "active" ? "on" : welcome.status}` : "A useful e-mail twice a week, written by the AI, to the inbound list — never the same twice"}
            cta={welcome ? "Open it" : "Set it up"} onClick={() => (welcome ? w.go("series") : welcomeSeries())} />
          <Auto i={2} on={hot.length > 0} ico={I.star} title="The best leads are flagged" text={`${fmtN(scored.filter((x) => x.tier === "A").length)} hot in 90 days — scored on role, work e-mail and country, like the people ${AGENT.name} finds`}
            cta="Put them in a list" onClick={() => void hotList()} busy={busy === "hot"} />
          <Auto i={3} on={activeSeries.length > 0 && !seriesNoForm.length} ico={I.form} title="Every series e-mail asks something" text={activeSeries.length ? `${activeSeries.length - seriesNoForm.length} of ${activeSeries.length} series on have a form` : "No series on yet"}
            cta="Open the series" onClick={() => w.go("series")} />
        </div>
      </section>

      <div className="mg-cols is-even">
        <section className="mg-card" style={stag(2)}>
          <header className="mg-ch"><i>{I.route}</i><span><b>Where leads come from</b><em>90 days · people, and how many are A or B</em></span></header>
          {bySrc.length ? (
            <div className="mg-srcs">
              {bySrc.slice(0, 8).map((g, i) => {
                const max = bySrc[0].people.size || 1;
                return (
                  <div key={g.k} className="mg-src" style={stag(i)}>
                    <span><b>{SRC_L[g.k] ?? g.k}</b><em>last {fmtAgo(g.last)}</em></span>
                    <i><u style={{ width: `${(g.people.size / max) * 100}%` }} /><s style={{ width: `${(g.a / max) * 100}%` }} /></i>
                    <b>{fmtN(g.people.size)}</b><em className="is-q">{g.people.size ? Math.round((g.a / g.people.size) * 100) : 0}% A/B</em>
                  </div>
                );
              })}
            </div>
          ) : <p className="mg-emptyline">No form answers in the last 90 days yet.</p>}
          {live.length > 0 && (
            <div className="mg-forms">
              {live.slice(0, 6).map((f) => <span key={f.id}>{I.form}<b>{f.name}</b><em>{fmtN(byForm.get(f.id) ?? 0)} in 30 d · {fmtN(f.response_count)} total</em></span>)}
            </div>
          )}
        </section>

        <section className="mg-card" style={stag(3)}>
          <header className="mg-ch"><i>{I.inbox}</i><span><b>Newest leads</b><em>Scored as they arrive</em></span></header>
          {scored.length ? (
            <ul className="mg-leads">
              {scored.slice(0, 12).map((x, i) => (
                <li key={x.r.id} style={stag(i)}>
                  <i className={`mg-tier is-${x.tier}`}>{x.tier}</i>
                  <span><b>{x.c ? [x.c.first_name, x.c.last_name].filter(Boolean).join(" ") || x.c.email : x.r.email ?? "Someone"}</b><em>{[x.c?.position, forms.find((f) => f.id === x.r.form_id)?.name].filter(Boolean).join(" · ") || "—"}</em></span>
                  <em className="mg-leads-src">{SRC_L[srcOf(x.r)] ?? srcOf(x.r)}</em>
                  <em>{fmtAgo(x.r.created_at)}</em>
                </li>
              ))}
            </ul>
          ) : <p className="mg-emptyline">Nobody yet — switch on the routing and add forms where people are (below).</p>}
        </section>
      </div>

      <section className="mg-sec" style={stag(4)}>
        <header className="mg-h"><b>More leads: what I'd fix or add</b><em>From your forms, series and website</em></header>
        <div className="mg-ideas">
          {ideas.slice(0, 4).map((x, i) => (
            <article key={x.key} className={`mg-idea ${x.tone === "warn" ? "is-warn" : ""}`} style={stag(i)}>
              <i>{x.ico}</i><b>{x.title}</b><span>{x.why}</span>
              <button type="button" className="mg-btn is-go" onClick={x.go}>{x.cta}{I.arrow}</button>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function Stat({ i, label, v, sub, lime, small }: { i: number; label: string; v: string; sub: string; lime?: boolean; small?: boolean }) {
  return <div className={`mg-step ${lime ? "is-lime" : ""} ${small ? "is-small" : ""}`} style={stag(i)}><span>{label}</span><b>{v}</b><em>{sub}</em></div>;
}
function Auto({ i, on, ico, title, text, cta, onClick, busy }: { i: number; on: boolean; ico: ReactNode; title: string; text: string; cta: string; onClick: () => void; busy?: boolean }) {
  return (
    <article className={`mg-auto ${on ? "is-on" : ""}`} style={stag(i)}>
      <header><i>{ico}</i><span className={`mg-onoff ${on ? "is-on" : ""}`}>{on ? <>{I.check}On</> : "Off"}</span></header>
      <b>{title}</b><p>{text}</p>
      <button type="button" className={`mg-btn ${on ? "" : "is-go"}`} onClick={onClick} disabled={busy}>{busy ? "…" : cta}</button>
    </article>
  );
}
