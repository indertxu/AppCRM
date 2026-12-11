/* =====================================================================
   Maya › Social (Base, 2026-12-11, SQL 208) — Maya writes, designs and publishes the company's posts by herself.
   Left, the set-up (mk_social_pilot): the networks (LinkedIn, Facebook, Instagram — published by the server — and
   X / TikTok, prepared for you to post until they can be connected), each with the account to use and its mode:
   "Show me first" (her posts wait for you) or "Publishes by itself"; the rhythm (posts a week, days, hour); what to
   talk about, tone, language, link and call to action; the look of her graphics. Launching it is the standing yes
   to use the AI for it (asked once, here). Right, her posts (marketing_posts, series "maya-pilot"): to review
   (approve, edit, set aside), coming up (publish now, back to review) and published (with their links).
   The planning runs on the server every day (ai-gateway pilot_due); "Plan now" asks for it at once.
   ===================================================================== */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { supabase } from "../../../../../components/api/supabase";
import Select from "../../../../framework/Select";
import { AGENT } from "./MkAgent";
import { fmtN, hourText, type GrowWorld } from "./grow";
import "./MkGrow.css";
import "./MkSocial.css";

type Net = "linkedin" | "facebook" | "instagram" | "x" | "tiktok";
type Mode = "review" | "auto";
interface NetSet { on?: boolean; mode?: Mode; account?: string; as?: string; asset?: string }
interface Look { theme?: "dark" | "light"; accent?: string; brand?: string; site?: string; photos?: boolean }
interface Pilot {
  tenant_id?: string; is_on: boolean; networks: Partial<Record<Net, NetSet>>; per_week: number; days: number[]; hour: number;
  topics: string | null; tone: string; lang: string; link_url: string | null; cta: string | null; look: Look;
  launched_at: string | null; launched_by: string | null; last_plan_at: string | null; last_error: string | null;
}
interface Post {
  id: string; title: string | null; body: string; variants: Record<string, { text?: string }> | null; networks: Net[]; media: { url: string; kind?: string }[] | null;
  link_url: string | null; status: string; scheduled_at: string | null; published_at: string | null; results: Record<string, any> | null; pilot_state: string | null;
  ai_brief: string | null; auto_accounts: Record<string, string> | null;
}
interface Acc { id: string; provider: string; email: string; display_name: string | null; services: string[] | null }
interface Asset { id: string; account_id: string; kind: string; external_id: string; name: string | null; username: string | null }

const P = (d: ReactNode, s = 16) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  spark: P(<path d="M12 3l1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z" />),
  check: P(<path d="M5 12.5l4.5 4.5L19 7.5" />), x: P(<path d="M6 6l12 12M18 6 6 18" />), pen: P(<path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />),
  send: P(<path d="M4 12 20 4l-6 16-3-7z" />), back: P(<path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />), copy: P(<><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" /></>),
  down: P(<path d="M12 4v11M7 10l5 5 5-5M5 20h14" />), link: P(<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />),
  cal: P(<><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>), clock: P(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
  eye: P(<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>),
  chev: P(<path d="m6 9 6 6 6-6" />), globe: P(<><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.8 2.5 14.2 0 17M12 3.5c-2.5 2.8-2.5 14.2 0 17" /></>),
  brush: P(<path d="M14 4l6 6-8.5 8.5a3 3 0 0 1-4.2 0l-1.8-1.8a3 3 0 0 1 0-4.2zM4 20c1.5 0 3-.5 3-2" />), chat: P(<path d="M5 18.5V6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H9z" />),
  wand: P(<path d="m4 20 11-11M14 4l1 2 2 1-2 1-1 2-1-2-2-1 2-1zM19 11l.6 1.4L21 13l-1.4.6L19 15l-.6-1.4L17 13l1.4-.6z" />),
  plus: P(<path d="M12 5v14M5 12h14" />), minus: P(<path d="M5 12h14" />), warn: P(<><path d="M12 4 2.5 20h19z" /><path d="M12 10v4.5M12 17.5v.01" /></>),
};
/** the networks, with their own colours and marks */
const NETS: { k: Net; label: string; color: string; can: boolean; ico: ReactNode }[] = [
  { k: "linkedin", label: "LinkedIn", color: "#0a66c2", can: true, ico: <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M6.9 8.6H3.6V20h3.3zM5.3 3.5a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8zM20.4 13.4c0-3.1-1.7-4.6-4-4.6-1.8 0-2.6 1-3.1 1.7V8.6H10V20h3.3v-5.7c0-1.5.3-3 2.2-3s1.9 1.8 1.9 3.1V20h3.3z" /></svg> },
  { k: "facebook", label: "Facebook", color: "#1877f2", can: true, ico: <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M13.5 21v-7.4h2.5l.4-3h-2.9V8.8c0-.8.3-1.4 1.5-1.4h1.5V4.7c-.3 0-1.2-.1-2.2-.1-2.2 0-3.7 1.3-3.7 3.8v2.2H8v3h2.6V21z" /></svg> },
  { k: "instagram", label: "Instagram", color: "#d6249f", can: true, ico: <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5" /><circle cx="12" cy="12" r="3.8" /><circle cx="17.2" cy="6.8" r="0.6" fill="currentColor" /></svg> },
  { k: "x", label: "X", color: "#111111", can: false, ico: <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M17.8 3.5h3l-6.6 7.5 7.8 9.5h-6.1l-4.8-5.9-5.5 5.9H2.6l7-7.9L2.2 3.5h6.2l4.3 5.4zm-1 15.2h1.7L7.3 5.2H5.5z" /></svg> },
  { k: "tiktok", label: "TikTok", color: "#111111", can: false, ico: <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M16.6 3c.3 2.2 1.6 3.7 3.9 3.9v3.1a7 7 0 0 1-3.8-1.2v6.3a5.9 5.9 0 1 1-5.9-5.9h.6v3.2a2.8 2.8 0 1 0 2 2.7V3z" /></svg> },
];
const NET = Object.fromEntries(NETS.map((n) => [n.k, n])) as Record<Net, (typeof NETS)[number]>;
const TONES = [
  { value: "professional and warm", label: "Professional & warm" }, { value: "direct and concise", label: "Direct & concise" },
  { value: "friendly and close", label: "Friendly" }, { value: "expert and insightful", label: "Expert" }, { value: "enthusiastic", label: "Enthusiastic" },
];
const LANGS = [{ value: "es", label: "Spanish" }, { value: "en", label: "English" }, { value: "pt", label: "Portuguese" }, { value: "fr", label: "French" }, { value: "de", label: "German" }, { value: "it", label: "Italian" }];
const ACCENTS = ["#d8f34e", "#12a374", "#2f6fd6", "#f59e0b", "#e4407b"];
const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const BLANK: Pilot = {
  is_on: false, networks: { linkedin: { on: true, mode: "review" } }, per_week: 3, days: [1, 3, 5], hour: 10, topics: "", tone: TONES[0].value, lang: "es",
  link_url: "", cta: "", look: { theme: "dark", accent: ACCENTS[0] }, launched_at: null, launched_by: null, last_plan_at: null, last_error: null,
};
const stag = (i: number) => ({ ["--i" as string]: i }) as CSSProperties;
const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }).format(new Date(iso)) : "");
const netOf = (p: Post): Net => (p.networks?.[0] ?? "linkedin") as Net;
const textOf = (p: Post) => String(p.variants?.[netOf(p)]?.text ?? p.body ?? "");

export default function MkSocial({ w }: { w: GrowWorld }) {
  const [cfg, setCfg] = useState<Pilot | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [missing, setMissing] = useState(false);
  const [posts, setPosts] = useState<Post[]>([]);
  const [accs, setAccs] = useState<Acc[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [tab, setTab] = useState<"review" | "next" | "done">("review");
  const [busy, setBusy] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null);
  const [open, setOpen] = useState<Net | null>(null);
  /** the set-up's sections: one open at a time, each with a one-line summary when folded */
  const [sec, setSec] = useState<"where" | "when" | "what" | "look" | null>("where");

  const loadPosts = async () => {
    const { data } = await supabase.from("marketing_posts").select("id, title, body, variants, networks, media, link_url, status, scheduled_at, published_at, results, pilot_state, ai_brief, auto_accounts")
      .eq("series", "maya-pilot").order("scheduled_at", { ascending: true }).limit(300);
    setPosts((data ?? []) as Post[]);
  };
  useEffect(() => {
    void (async () => {
      const { data, error } = await supabase.from("mk_social_pilot").select("*").maybeSingle();
      if (error) { setMissing(true); setCfg(BLANK); return; }
      const c = data ? ({ ...BLANK, ...(data as any), look: { ...BLANK.look, ...((data as any).look ?? {}) } } as Pilot) : BLANK;
      setCfg(c); setSaved(JSON.stringify(c)); setOpen((NETS.find((n) => c.networks[n.k]?.on) ?? NETS[0]).k);
      const [{ data: a }, { data: s }] = await Promise.all([
        supabase.from("connected_accounts").select("id, provider, email, display_name, services").in("provider", ["linkedin", "meta"]),
        supabase.from("connected_assets").select("id, account_id, kind, external_id, name, username").in("kind", ["linkedin_org", "facebook_page", "instagram"]),
      ]);
      setAccs((a ?? []) as Acc[]); setAssets((s ?? []) as Asset[]);
      await loadPosts();
    })();
  }, []);

  const set = (x: Partial<Pilot>) => setCfg((c) => (c ? { ...c, ...x } : c));
  const setNet = (n: Net, x: Partial<NetSet>) => setCfg((c) => (c ? { ...c, networks: { ...c.networks, [n]: { ...(c.networks[n] ?? {}), ...x } } } : c));
  const setLook = (x: Partial<Look>) => setCfg((c) => (c ? { ...c, look: { ...c.look, ...x } } : c));
  const dirty = !!cfg && JSON.stringify(cfg) !== saved;
  const save = async (extra: Partial<Pilot> = {}): Promise<boolean> => {
    if (!cfg) return false;
    const row = { ...cfg, ...extra, updated_at: new Date().toISOString() } as any;
    delete row.created_at;
    const { tenant_id: _t, ...rest } = row;
    const { data: t } = await supabase.rpc("current_tenant");
    const { error } = await supabase.from("mk_social_pilot").upsert({ ...rest, tenant_id: t }, { onConflict: "tenant_id" });
    if (error) { w.toast(error.message); return false; }
    const next = { ...cfg, ...extra }; setCfg(next); setSaved(JSON.stringify(next)); return true;
  };
  const netsOn = cfg ? NETS.filter((n) => cfg.networks[n.k]?.on) : [];
  const plan = async (ask = true) => {
    if (ask && !window.confirm(`${AGENT.name} uses the AI to write the next posts and draw their pictures (within your company's AI allowance). Go ahead?`)) return;
    setBusy("plan");
    const { data, error } = await supabase.functions.invoke("ai-gateway", { body: { action: "pilot_plan" } });
    setBusy(null);
    const r = data as any;
    if (error || r?.error) { w.toast(r?.error || "Maya couldn't plan the posts now — try again in a moment."); return; }
    await loadPosts();
    w.toast(!r?.posts ? `${AGENT.name}'s week is already planned` : r.posts === 1 ? `${AGENT.name} wrote 1 post — have a look` : `${AGENT.name} wrote ${r.posts} posts — have a look`);
    setTab("review");
  };
  const launch = async () => {
    if (!cfg) return;
    if (!netsOn.length) { w.toast("Switch on at least one network first."); return; }
    if (!window.confirm(`Launch ${AGENT.name} on social?\n\nShe writes ${cfg.per_week} ${cfg.per_week === 1 ? "post" : "posts"} a week for ${netsOn.map((n) => n.label).join(", ")}, draws their pictures and — where you chose "Publishes by itself" — publishes them. She uses the AI for it, within your company's AI allowance.`)) return;
    const { data: u } = await supabase.auth.getUser();
    if (await save({ is_on: true, launched_at: cfg.launched_at ?? new Date().toISOString(), launched_by: u?.user?.id ?? null })) await plan(false);
  };
  const toggle = async () => { if (!cfg) return; if (!cfg.launched_at) { await launch(); return; } await save({ is_on: !cfg.is_on }); };

  /* her posts */
  const review = posts.filter((p) => p.pilot_state === "review" && p.status === "draft");
  const next = posts.filter((p) => p.status === "scheduled" && p.pilot_state !== "rejected");
  const done = posts.filter((p) => p.status === "published" || p.status === "failed").sort((a, b) => String(b.published_at ?? b.scheduled_at).localeCompare(String(a.published_at ?? a.scheduled_at)));
  const shown = tab === "review" ? review : tab === "next" ? next : done;
  const month = done.filter((p) => p.status === "published" && Date.now() - Date.parse(p.published_at ?? p.scheduled_at ?? "") < 30 * 864e5).length;
  const update = async (p: Post, x: Record<string, unknown>) => {
    setBusy(p.id);
    const { error } = await supabase.from("marketing_posts").update({ ...x, updated_at: new Date().toISOString() }).eq("id", p.id);
    setBusy(null);
    if (error) { w.toast(error.message); return false; }
    await loadPosts(); return true;
  };
  const autoOf = (n: Net): Record<string, string> | null => {
    const s = cfg?.networks[n];
    if (n === "linkedin" && s?.account) return { linkedin: s.account, ...(s.as ? { linkedin_as: s.as } : {}) };
    if ((n === "facebook" || n === "instagram") && s?.asset) return { [n]: s.asset };
    return null;
  };
  const approve = async (p: Post) => {
    const n = netOf(p);
    const auto = p.auto_accounts ?? autoOf(n);
    if (NET[n].can && !auto) { w.toast(`Pick the ${NET[n].label} account to publish with, on the left.`); setOpen(n); return; }
    const at = p.scheduled_at && Date.parse(p.scheduled_at) > Date.now() + 60e3 ? p.scheduled_at : new Date(Date.now() + 5 * 60e3).toISOString();
    if (await update(p, NET[n].can ? { status: "scheduled", pilot_state: "approved", auto_accounts: auto, scheduled_at: at } : { status: "scheduled", pilot_state: "approved", scheduled_at: at }))
      w.toast(NET[n].can ? `Approved — it goes out ${when(at)}` : "Approved — it's in Coming up for you to post");
  };
  const publishNow = async (p: Post) => {
    const n = netOf(p);
    setBusy(p.id);
    const { data, error } = await supabase.functions.invoke("marketing-hub", { body: { action: "social_publish", postId: p.id, ...(n !== "linkedin" ? { network: n } : {}) } });
    setBusy(null);
    const r = data as any;
    if (error || r?.error || r?.ok === false) { w.toast(r?.error || "It couldn't be published now."); await loadPosts(); return; }
    w.toast(`Published on ${NET[n].label}`); await loadPosts();
  };
  const copy = async (p: Post) => { try { await navigator.clipboard.writeText(textOf(p)); w.toast("Text copied"); } catch { w.toast("Couldn't copy — select the text instead."); } };

  const liAccs = accs.filter((a) => a.provider === "linkedin" && (a.services ?? []).includes("linkedin"));
  const liPages = assets.filter((s) => s.kind === "linkedin_org");
  const fbPages = assets.filter((s) => s.kind === "facebook_page");
  const igAccs = assets.filter((s) => s.kind === "instagram");
  const counts = useMemo(() => ({ review: review.length, next: next.length, done: done.length }), [review.length, next.length, done.length]);

  if (!cfg) return <div className="mkx-page mg"><div className="mg-wait"><span className="mg-spin" />Opening Social…</div></div>;
  /* a folding section of the set-up (a plain function, not a component, so the fields keep their focus) */
  const fold = (k: "where" | "when" | "what" | "look", ico: ReactNode, title: string, sum: ReactNode, body: ReactNode) => (
    <section className={`msp-acc ${sec === k ? "is-open" : ""}`}>
      <button type="button" className="msp-acc-h" aria-expanded={sec === k} onClick={() => setSec(sec === k ? null : k)}>
        <i>{ico}</i><span><b>{title}</b><em>{sum}</em></span><s>{I.chev}</s>
      </button>
      <div className="msp-acc-b"><div className="msp-acc-in">{body}</div></div>
    </section>
  );
  const autoN = netsOn.filter((n) => n.can && cfg.networks[n.k]?.mode === "auto").length;
  const sumWhere = netsOn.length ? <>{netsOn.map((n) => <i key={n.k} className="msp-dot" style={{ background: n.color }} title={n.label} />)}<span>{netsOn.map((n) => n.label).join(", ")}{autoN ? (autoN === 1 ? " · 1 publishes by itself" : ` · ${autoN} publish by themselves`) : " · shown to you first"}</span></> : "No network on";
  const sumWhen = `${cfg.per_week} a week · ${cfg.days.length ? cfg.days.map((d) => DAYS[d - 1]).join(" ") : "no days"} · ${hourText(cfg.hour)}`;
  const sumWhat = cfg.topics?.trim() ? `${cfg.topics.trim().split(/[\n.;]/)[0].slice(0, 46)} · ${TONES.find((t) => t.value === cfg.tone)?.label ?? cfg.tone}` : "Tell Maya what to talk about";
  const sumLook = <><i className="msp-dot" style={{ background: cfg.look.accent ?? ACCENTS[0] }} /><span>{`${cfg.look.theme === "light" ? "Light" : "Dark"} · ${cfg.look.brand || w.me.company}`}</span></>;
  const state = !cfg.launched_at ? "Not launched" : cfg.is_on ? "On" : "Paused";
  return (
    <div className="mkx-page mg gp msp">
      {missing && <p className="mg-note">{I.warn}Social needs <code>sql/208_base_mk_social_pilot.sql</code> in Supabase.</p>}
      <section className="gp-band is-ov msp-band" style={stag(0)}>
        <i className="gp-glow" aria-hidden="true" />
        <div className="gp-id">
          <span className="gp-eyebrow">{I.spark}{`${AGENT.name} · Social`}</span>
          <h3 className="gp-ov-t">Posts that publish themselves</h3>
          <span className={`gp-chip ${cfg.is_on && cfg.launched_at ? "is-on" : ""}`}><i />{cfg.launched_at ? `${state} · ${netsOn.map((n) => n.label).join(", ") || "no network"}` : state}</span>
        </div>
        <div className="gp-kpis">
          <div className="gp-kpi is-lime" style={stag(1)}><span>To review</span><b>{fmtN(counts.review)}</b><em>waiting for you</em></div>
          <div className="gp-kpi" style={stag(2)}><span>Coming up</span><b>{fmtN(counts.next)}</b><em>scheduled</em></div>
          <div className="gp-kpi" style={stag(3)}><span>Published</span><b>{fmtN(month)}</b><em>last 30 days</em></div>
          <div className="msp-run" style={stag(4)}>
            {cfg.launched_at
              ? <button type="button" role="switch" aria-checked={cfg.is_on} className={`msp-sw ${cfg.is_on ? "is-on" : ""}`} onClick={() => void toggle()}><u /><span>{cfg.is_on ? "On" : "Paused"}</span></button>
              : <button type="button" className="gp-go is-lime" onClick={() => void launch()}><span>{`Launch ${AGENT.name}`}</span><i>{I.spark}</i></button>}
            {cfg.last_error && <small className="msp-err">{cfg.last_error}</small>}
          </div>
        </div>
      </section>

      <div className="msp-grid">
        {/* the set-up */}
        <aside className="gp-card msp-set" style={stag(1)}>
          {fold("where", I.globe, "Where", sumWhere, <>
            {NETS.map((n) => {
              const s = cfg.networks[n.k] ?? {};
              const isOpen = open === n.k;
              const acct = n.k === "linkedin" ? liAccs.find((a) => a.id === s.account)?.display_name ?? liAccs.find((a) => a.id === s.account)?.email
                : [...fbPages, ...igAccs].find((a) => a.id === s.asset)?.name ?? [...fbPages, ...igAccs].find((a) => a.id === s.asset)?.username;
              return (
                <div key={n.k} className={`msp-net ${s.on ? "is-on" : ""} ${isOpen && s.on ? "is-open" : ""}`} style={{ ["--n" as string]: n.color } as CSSProperties}>
                  <div className="msp-net-h" role="button" tabIndex={0} onClick={() => setOpen(isOpen ? null : n.k)} onKeyDown={(e) => { if (e.key === "Enter") setOpen(isOpen ? null : n.k); }}>
                    <i className="msp-nb">{n.ico}</i>
                    <span><b>{n.label}</b><em>{!s.on ? "Off" : !n.can ? "Prepared for you to post" : s.mode === "auto" ? `Publishes by itself${acct ? ` · ${acct}` : ""}` : `Shows you first${acct ? ` · ${acct}` : ""}`}</em></span>
                    <button type="button" role="switch" aria-checked={!!s.on} className={`gp-swb ${s.on ? "is-on" : ""}`} onClick={(e) => { e.stopPropagation(); setNet(n.k, { on: !s.on, mode: s.mode ?? "review" }); setOpen(n.k); }} aria-label={`${n.label} on or off`}><u /></button>
                  </div>
                  {s.on && isOpen && (
                    <div className="msp-net-b">
                      {n.k === "linkedin" && (
                        <>
                          <label className="msp-f"><span>Account</span>
                            <Select value={s.account ?? ""} onChange={(v) => setNet("linkedin", { account: v || undefined })} aria-label="LinkedIn account"
                              options={[{ value: "", label: liAccs.length ? "Pick one" : "None connected" }, ...liAccs.map((a) => ({ value: a.id, label: a.display_name || a.email }))]} /></label>
                          <label className="msp-f"><span>Post as</span>
                            <Select value={s.as ?? ""} onChange={(v) => setNet("linkedin", { as: v || undefined })} aria-label="Post as"
                              options={[{ value: "", label: "Myself" }, ...liPages.map((pg) => ({ value: pg.external_id, label: pg.name || pg.external_id }))]} /></label>
                        </>
                      )}
                      {(n.k === "facebook" || n.k === "instagram") && (
                        <label className="msp-f"><span>{n.k === "facebook" ? "Page" : "Account"}</span>
                          <Select value={s.asset ?? ""} onChange={(v) => setNet(n.k, { asset: v || undefined })} aria-label={n.label}
                            options={[{ value: "", label: (n.k === "facebook" ? fbPages : igAccs).length ? "Pick one" : "None connected" }, ...(n.k === "facebook" ? fbPages : igAccs).map((a) => ({ value: a.id, label: a.name || (a.username ? `@${a.username}` : a.external_id) }))]} /></label>
                      )}
                      {n.can ? (
                        <div className="msp-seg" role="group" aria-label="Mode">
                          <button type="button" className={s.mode !== "auto" ? "is-on" : ""} onClick={() => setNet(n.k, { mode: "review" })}>{I.eye}Show me first</button>
                          <button type="button" className={s.mode === "auto" ? "is-on" : ""} onClick={() => setNet(n.k, { mode: "auto" })}>{I.send}Publishes by itself</button>
                        </div>
                      ) : <p className="msp-hint">{`${n.label} can't be connected yet: ${AGENT.name} writes the post and draws its picture, you copy them and post it.`}</p>}
                      {n.can && ((n.k === "linkedin" && !liAccs.length) || (n.k === "facebook" && !fbPages.length) || (n.k === "instagram" && !igAccs.length)) && (
                        <p className="msp-hint is-warn">{n.k === "linkedin" ? "Connect LinkedIn in Settings › Integrations." : n.k === "facebook" ? "Connect Meta (Facebook) in Settings › Integrations." : "Connect Meta with Instagram in Settings › Integrations — the Instagram account must be a business one linked to a Facebook page."}</p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </>)}
          {fold("when", I.cal, "When", sumWhen, <>
            <div className="msp-row">
              <span className="msp-lbl">Posts a week</span>
              <span className="msp-step">
                <button type="button" onClick={() => set({ per_week: Math.max(1, cfg.per_week - 1) })} aria-label="Fewer">{I.minus}</button>
                <b>{cfg.per_week}</b>
                <button type="button" onClick={() => set({ per_week: Math.min(14, cfg.per_week + 1) })} aria-label="More">{I.plus}</button>
              </span>
            </div>
            <div className="msp-days">{DAYS.map((d, i) => {
              const on = cfg.days.includes(i + 1);
              return <button key={d} type="button" className={on ? "is-on" : ""} aria-pressed={on} onClick={() => set({ days: on ? cfg.days.filter((x) => x !== i + 1) : [...cfg.days, i + 1].sort() })}>{d}</button>;
            })}</div>
            <label className="msp-f is-row"><span>At</span><Select value={String(cfg.hour)} onChange={(v) => set({ hour: Number(v) })} aria-label="Hour" options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourText(h) }))} /></label>
          </>)}
          {fold("what", I.chat, "What", sumWhat, <>
            <label className="msp-f"><span>What to talk about</span>
              <textarea rows={4} value={cfg.topics ?? ""} onChange={(e) => set({ topics: e.target.value })} placeholder="e.g. Group closing in days, intercompany, reporting for CFOs; our clients' stories; tips for finance teams" /></label>
            <div className="msp-two">
              <label className="msp-f"><span>Tone</span><Select value={cfg.tone} onChange={(v) => set({ tone: v })} options={TONES} aria-label="Tone" /></label>
              <label className="msp-f"><span>Language</span><Select value={cfg.lang} onChange={(v) => set({ lang: v })} options={LANGS} aria-label="Language" /></label>
            </div>
            <label className="msp-f"><span>Link to share</span><input value={cfg.link_url ?? ""} onChange={(e) => set({ link_url: e.target.value })} placeholder="https://…" /></label>
            <label className="msp-f"><span>What people should do</span><input value={cfg.cta ?? ""} onChange={(e) => set({ cta: e.target.value })} placeholder="e.g. Book a demo" /></label>
          </>)}
          {fold("look", I.brush, "Look", sumLook, <>
            <div className="msp-look">
              <div className="msp-seg" role="group" aria-label="Background">
                <button type="button" className={cfg.look.theme !== "light" ? "is-on" : ""} onClick={() => setLook({ theme: "dark" })}>Dark</button>
                <button type="button" className={cfg.look.theme === "light" ? "is-on" : ""} onClick={() => setLook({ theme: "light" })}>Light</button>
              </div>
              <span className="msp-sw8">{ACCENTS.map((c) => <button key={c} type="button" className={cfg.look.accent === c ? "is-on" : ""} style={{ background: c }} onClick={() => setLook({ accent: c })} aria-label={c} />)}</span>
            </div>
            <div className={`msp-prev is-${cfg.look.theme === "light" ? "light" : "dark"}`} style={{ ["--a" as string]: cfg.look.accent ?? ACCENTS[0] } as CSSProperties} aria-hidden="true">
              <small>{(cfg.topics || "Your topic").split(/[,.;\n]/)[0].slice(0, 22)}</small><b>{`${AGENT.name} draws a picture like this for each post`}</b><em>{cfg.look.brand || w.me.company}</em>
            </div>
            <div className="msp-two">
              <label className="msp-f"><span>Name on the pictures</span><input value={cfg.look.brand ?? ""} onChange={(e) => setLook({ brand: e.target.value })} placeholder={w.me.company} /></label>
              <label className="msp-f"><span>Website on them</span><input value={cfg.look.site ?? ""} onChange={(e) => setLook({ site: e.target.value })} placeholder="yourcompany.com" /></label>
            </div>
            <label className="msp-chk"><input type="checkbox" checked={!!cfg.look.photos} onChange={(e) => setLook({ photos: e.target.checked })} /><span>AI photos instead of designs, when the platform has an image AI</span></label>
          </>)}
          <div className={`msp-save ${dirty ? "is-on" : ""}`} aria-hidden={!dirty}>
            <span>Unsaved changes</span>
            <button type="button" className="msp-undo" tabIndex={dirty ? 0 : -1} onClick={() => { try { setCfg(JSON.parse(saved)); } catch { /* as it is */ } }}>Undo</button>
            <button type="button" className="msp-ok" tabIndex={dirty ? 0 : -1} onClick={async () => { if (await save()) w.toast("Saved"); }}>{I.check}Save</button>
          </div>
        </aside>

        {/* her posts */}
        <main className="gp-card msp-q" style={stag(2)}>
          <header className="msp-qh">
            <div className="msp-tabs" role="tablist">
              {([["review", "To review", counts.review], ["next", "Coming up", counts.next], ["done", "Published", counts.done]] as const).map(([k, l, n]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "is-on" : ""} onClick={() => setTab(k)}>{l}<u>{n}</u></button>
              ))}
            </div>
            <button type="button" className="msp-plan" disabled={busy === "plan" || !cfg.launched_at} onClick={() => void plan()} title={cfg.launched_at ? `${AGENT.name} writes the free moments of the week now` : `Launch ${AGENT.name} first`}>
              {busy === "plan" ? <span className="mg-spin" /> : I.wand}<span>{busy === "plan" ? `${AGENT.name} is writing…` : "Plan now"}</span>
            </button>
          </header>
          {!shown.length ? (
            <div className="msp-empty">
              <i>{tab === "review" ? I.check : tab === "next" ? I.cal : I.send}</i>
              <b>{tab === "review" ? "Nothing waiting for you" : tab === "next" ? "Nothing scheduled" : "Nothing published yet"}</b>
              <em>{!cfg.launched_at ? `Set it up on the left and launch ${AGENT.name}: she writes the posts and draws their pictures.` : tab === "review" ? "New posts show up here when she plans the week." : tab === "next" ? "Approved posts wait here for their moment." : "Her posts show up here once they're out."}</em>
            </div>
          ) : (
            <div className="msp-cards">
              {shown.map((p, k) => {
                const n = netOf(p), N = NET[n], img = p.media?.find((m) => m.url)?.url;
                const res = p.results?.[n];
                const editing = edit?.id === p.id;
                return (
                  <article key={p.id} className={`msp-card is-${p.status}`} style={{ ...stag(k % 12), ["--n" as string]: N.color } as CSSProperties}>
                    <div className="msp-pic">
                      {img ? <img src={img} alt="" loading="lazy" /> : <span className="msp-noimg">{N.ico}</span>}
                    </div>
                    <div className="msp-cb">
                      <span className="msp-when"><span className="msp-tag"><i>{N.ico}</i>{N.label}</span>{I.clock}{p.status === "published" ? `Published ${when(p.published_at)}` : p.status === "failed" ? "Didn't go out" : when(p.scheduled_at)}</span>
                      {editing ? (
                        <textarea className="msp-edit" rows={8} value={edit.text} onChange={(e) => setEdit({ id: p.id, text: e.target.value })} autoFocus />
                      ) : <p className="msp-txt">{textOf(p)}</p>}
                      {p.status === "failed" && res?.auto_error && <small className="msp-err">{String(res.auto_error)}</small>}
                      <div className="msp-acts">
                        {editing ? (
                          <>
                            <button type="button" className="is-main" disabled={busy === p.id} onClick={async () => { if (await update(p, { body: edit.text, variants: { ...(p.variants ?? {}), [n]: { text: edit.text } } })) setEdit(null); }}>{I.check}Save</button>
                            <button type="button" onClick={() => setEdit(null)}>Cancel</button>
                          </>
                        ) : tab === "review" ? (
                          <>
                            <button type="button" className="is-main" disabled={busy === p.id} onClick={() => void approve(p)}>{I.check}Approve</button>
                            <button type="button" onClick={() => setEdit({ id: p.id, text: textOf(p) })} title="Edit the text">{I.pen}</button>
                            {!N.can && <button type="button" onClick={() => void copy(p)} title="Copy the text">{I.copy}</button>}
                            {img && <a href={img} download target="_blank" rel="noreferrer" title="Download the picture">{I.down}</a>}
                            <button type="button" className="is-x" disabled={busy === p.id} onClick={() => void update(p, { pilot_state: "rejected", status: "cancelled" })} title="Set it aside">{I.x}</button>
                          </>
                        ) : tab === "next" ? (
                          <>
                            {N.can
                              ? <button type="button" className="is-main" disabled={busy === p.id} onClick={() => void publishNow(p)}>{I.send}Publish now</button>
                              : <button type="button" className="is-main" disabled={busy === p.id} onClick={() => void update(p, { status: "published", published_at: new Date().toISOString() })}>{I.check}I posted it</button>}
                            {!N.can && <button type="button" onClick={() => void copy(p)} title="Copy the text">{I.copy}</button>}
                            {img && <a href={img} download target="_blank" rel="noreferrer" title="Download the picture">{I.down}</a>}
                            <button type="button" onClick={() => setEdit({ id: p.id, text: textOf(p) })} title="Edit the text">{I.pen}</button>
                            <button type="button" disabled={busy === p.id} onClick={() => void update(p, { status: "draft", pilot_state: "review" })} title="Back to review">{I.back}</button>
                          </>
                        ) : (
                          <>
                            {res?.url ? <a className="is-main" href={res.url} target="_blank" rel="noreferrer">{I.link}See it</a> : <span className="msp-muted">{p.status === "failed" ? "Not published" : "Posted by hand"}</span>}
                            {p.status === "failed" && N.can && <button type="button" disabled={busy === p.id} onClick={() => void publishNow(p)}>{I.send}Try again</button>}
                          </>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
