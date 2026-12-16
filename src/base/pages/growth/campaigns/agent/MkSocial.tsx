/* =====================================================================
   Maya › Social (Base, 2026-12-11, SQL 208 + 209) — Maya writes, designs and publishes the company's posts by herself.
   Like Campaigns, two levels:
   · the OVERVIEW — every post SERIES (name, networks, on/off, rhythm, its posts to review / coming up / published, the
     next one) or every POST (to review · coming up · published, of all the series or one), and "New series";
   · a SERIES — its set-up in folding sections (Where: LinkedIn, Facebook, Instagram — published by the server — and
     X / TikTok, prepared for you to post; each with its account and mode "Show me first" / "Publishes by itself" ·
     When · What · Look) and its posts, with "Plan now". Launching a series is the standing yes to use the AI for it.
   Series: mk_social_series (one row each); posts: marketing_posts (series "maya-pilot", pilot_series = the series).
   The planning runs on the server every day (ai-gateway pilot_due); "Plan now" asks for it at once.
   ===================================================================== */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../../../components/api/supabase";
import Select from "../../../../framework/Select";
import { AGENT } from "./MkAgent";
import { fmtN, hourText, useMayaNew, type GrowWorld } from "./grow";
import "./MkGrow.css";
import "./MkSocial.css";
import "./MayaLight.css";

type Net = "linkedin" | "facebook" | "instagram" | "x" | "tiktok";
type Mode = "review" | "auto";
interface NetSet { on?: boolean; mode?: Mode; account?: string; as?: string; asset?: string }
interface Look { theme?: "dark" | "light" | "custom"; accent?: string; brand?: string; site?: string; photos?: boolean;
  /** 2026-12-16 AI pictures: off (the designs) · brand (AI picture + the brand panel) · full (only the AI picture); the style
   *  (auto: Maya chooses per post) and the engine (auto: the best one for each picture) */
  ai?: "off" | "brand" | "full"; style?: "auto" | "photo" | "illustration" | "3d"; engine?: "auto" | "google" | "openai" | "flux" | "ideogram";
  /** your own colours (theme custom; the pictures read them as they are: background, its second tone, text, text on the accent) */
  bg?: string; bg2?: string; ink?: string; accentInk?: string }
interface Series {
  id: string; name: string; created_at?: string; is_on: boolean; networks: Partial<Record<Net, NetSet>>; per_week: number; days: number[]; hour: number;
  topics: string | null; tone: string; lang: string; link_url: string | null; cta: string | null; look: Look;
  launched_at: string | null; launched_by: string | null; last_plan_at: string | null; last_error: string | null;
  /** SQL 210: by hand (days + hour) or the best time Maya works out; best = what she chose last */
  timing?: "manual" | "best"; best?: Best | null;
  /** SQL 216: before each post Maya researches the market, what works for others and her own results; research = what she found last */
  auto_improve?: boolean; research?: Research | null;
}
/** SQL 216, ai-gateway pilotResearch: what Maya read before the last posts */
interface Research {
  at: string; web: boolean; searches: number; own?: { n: number };
  news: { title: string; why: string; url: string | null; date: string | null }[];
  working: { what: string; who: string | null; url: string | null }[];
  lessons: string[];
  angles: { topic: string; angle: string; url: string | null }[];
}
/** SQL 210/211, ai-gateway pilotModel: the best guess (days, each network's hour in the audience's zone), how sure (% of draws it wins),
 *  how many measured posts, whether they're rates (engagement / impressions), and where the audience is */
interface Best {
  v?: number; days: number[]; hours: Partial<Record<Net, number>>; basis: "yours" | "learning" | "mixed" | "benchmarks"; samples?: Partial<Record<Net, number>>; at?: string;
  conf?: { days: Record<string, number>; hours: Partial<Record<Net, number>> }; rated?: Partial<Record<Net, boolean>>;
  tz?: string; country?: string | null; tz_source?: "instagram" | "crm" | "default";
}
interface Post {
  id: string; title: string | null; body: string; variants: Record<string, { text?: string }> | null; networks: Net[]; media: { url: string; kind?: string; by?: string; ai?: { engine?: string } }[] | null;
  link_url: string | null; status: string; scheduled_at: string | null; published_at: string | null; results: Record<string, any> | null; pilot_state: string | null;
  ai_brief: string | null; auto_accounts: Record<string, string> | null; pilot_series: string | null;
}
interface Acc { id: string; provider: string; email: string; display_name: string | null; services: string[] | null }
interface Asset { id: string; account_id: string; kind: string; external_id: string; name: string | null; username: string | null }

const P = (d: ReactNode, s = 16) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  spark: P(<path d="M12 3l1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z" />),
  check: P(<path d="M5 12.5l4.5 4.5L19 7.5" />), x: P(<path d="M6 6l12 12M18 6 6 18" />), pen: P(<path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />),
  send: P(<path d="M4 12 20 4l-6 16-3-7z" />), back: P(<path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />), left: P(<path d="M19 12H5M11 6l-6 6 6 6" />), copy: P(<><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" /></>),
  down: P(<path d="M12 4v11M7 10l5 5 5-5M5 20h14" />), link: P(<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />),
  cal: P(<><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>), clock: P(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
  eye: P(<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>),
  chev: P(<path d="m6 9 6 6 6-6" />), globe: P(<><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.8 2.5 14.2 0 17M12 3.5c-2.5 2.8-2.5 14.2 0 17" /></>),
  brush: P(<path d="M14 4l6 6-8.5 8.5a3 3 0 0 1-4.2 0l-1.8-1.8a3 3 0 0 1 0-4.2zM4 20c1.5 0 3-.5 3-2" />), chat: P(<path d="M5 18.5V6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H9z" />),
  plan: P(<><path d="M12.5 20.5H6.5a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3v3.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /><path d="M18 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z" /></>),
  split: P(<><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M10 4.5v15" /></>),
  full: P(<><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M7.5 9h9M7.5 12.5h9M7.5 16h5" /></>),
  doc: P(<><path d="M7 3.5h7l4 4v13H7z" /><path d="M14 3.5v4h4M10 12h5M10 15.5h5" /></>),
  ticket: P(<><path d="M4 8.5V6.5h16v2a2.5 2.5 0 0 0 0 5v2H4v-2a2.5 2.5 0 0 0 0-5z" /><path d="M10 6.5v11" strokeDasharray="2 2" /></>),
  heart: P(<path d="M12 19.5s-7-4.3-7-9.3A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.2c0 5-7 9.3-7 9.3z" />),
  cart: P(<><path d="M4 5h2l2 10h9.5l2-7H7" /><circle cx="9.5" cy="19" r="1.2" /><circle cx="16.5" cy="19" r="1.2" /></>),
  dots: P(<><circle cx="6.5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="17.5" cy="12" r="1" /></>),
  loop: P(<><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" /><path d="M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" /><path d="M20 20v-4h-4" /></>),
  road: P(<><path d="M4 7h10M4 12h16M4 17h7" /><circle cx="17" cy="7" r="2" /><circle cx="14" cy="17" r="2" /></>),
  chevl: P(<path d="M15 6l-6 6 6 6" />), chevr: P(<path d="M9 6l6 6-6 6" />),
  power: P(<><path d="M12 3.5v8" /><path d="M7 6.5a7.5 7.5 0 1 0 10 0" /></>),
  wand: P(<path d="m4 20 11-11M14 4l1 2 2 1-2 1-1 2-1-2-2-1 2-1zM19 11l.6 1.4L21 13l-1.4.6L19 15l-.6-1.4L17 13l1.4-.6z" />),
  plus: P(<path d="M12 5v14M5 12h14" />), arrow: P(<path d="M5 12h14M13 6l6 6-6 6" />), trash: P(<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" />), grid: P(<><rect x="4" y="4" width="7" height="7" rx="2" /><rect x="13" y="4" width="7" height="7" rx="2" /><rect x="4" y="13" width="7" height="7" rx="2" /><rect x="13" y="13" width="7" height="7" rx="2" /></>), rows: P(<path d="M4 6h16M4 12h16M4 18h16" />), minus: P(<path d="M5 12h14" />), warn: P(<><path d="M12 4 2.5 20h19z" /><path d="M12 10v4.5M12 17.5v.01" /></>),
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
/** the tone: one or several, in order of priority — the first sets the voice, the others colour it (2026-12-15; stored
 *  like the CTAs: "1. Professional & warm · 2. Expert"; an old single value, "professional and warm", still reads) */
const TONES: { k: string; value: string; label: string; ico: ReactNode; hint: string }[] = [
  { k: "pro", value: "professional and warm", label: "Professional & warm", ico: I.check, hint: "Serious, close, never cold" },
  { k: "direct", value: "direct and concise", label: "Direct & concise", ico: I.arrow, hint: "Short sentences, to the point" },
  { k: "friendly", value: "friendly and close", label: "Friendly", ico: I.heart, hint: "Like talking to a colleague" },
  { k: "expert", value: "expert and insightful", label: "Expert", ico: I.spark, hint: "Data, insight, what others miss" },
  { k: "teach", value: "educational", label: "Educational", ico: I.doc, hint: "Explains, gives tips and steps" },
  { k: "story", value: "storytelling", label: "Storytelling", ico: I.chat, hint: "A case, a moment, a lesson" },
  { k: "bold", value: "bold and provocative", label: "Bold & opinionated", ico: I.warn, hint: "A clear opinion that sparks debate" },
  { k: "inspire", value: "inspiring", label: "Inspiring", ico: I.wand, hint: "Where the team or the sector can go" },
  { k: "fun", value: "light and witty", label: "Light & witty", ico: I.dots, hint: "A touch of humour, still professional" },
  { k: "enth", value: "enthusiastic", label: "Enthusiastic", ico: I.send, hint: "Energy for launches and news" },
];
const toneParse = (t: string | null): string[] => {
  const raw = String(t ?? "").trim();
  if (!raw) return [];
  const one = TONES.find((x) => x.value === raw.toLowerCase());
  return one ? [one.label] : raw.split(/\s*·\s*|\n/).map((x) => x.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean).map((x) => TONES.find((t) => t.value === x.toLowerCase())?.label ?? x).slice(0, 4);
};
const LANGS = [{ value: "es", label: "Spanish" }, { value: "en", label: "English" }, { value: "pt", label: "Portuguese" }, { value: "fr", label: "French" }, { value: "de", label: "German" }, { value: "it", label: "Italian" }];
const ACCENTS = ["#d8f34e", "#12a374", "#2f6fd6", "#f59e0b", "#e4407b"];
const HEX6 = /^#[0-9a-f]{6}$/i;
/** dark text on a light colour, white on a dark one */
const inkOn = (c: string) => { const n = parseInt(c.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? "#1c2400" : "#ffffff"; };
/** the colours a picture is drawn with — the same defaults as the pictures themselves (ai-gateway pilotSvg) */
function palette(l: Look) {
  const light = l.theme === "light", custom = l.theme === "custom";
  const pick = (v: string | undefined, d: string) => (custom && v && HEX6.test(v) ? v : d);
  const acc = l.accent && HEX6.test(l.accent) ? l.accent : light ? "#12a374" : "#d8f34e";
  return { bg: pick(l.bg, light ? "#f3f7f4" : "#0b3a2b"), bg2: pick(l.bg2, light ? "#e6efe9" : "#05190f"), ink: pick(l.ink, light ? "#0b241a" : "#ffffff"), acc, accInk: inkOn(acc) };
}
/** what people should do: up to three, in order of priority (stored readable in cta: "1. Book a demo · 2. Visit the website") */
const CTAS: { k: string; label: string; ico: ReactNode; hint: string }[] = [
  { k: "demo", label: "Book a demo", ico: I.cal, hint: "To your booking page" },
  { k: "web", label: "Visit the website", ico: I.link, hint: "The link you share" },
  { k: "read", label: "Read or download", ico: I.doc, hint: "A guide, a case, a video" },
  { k: "event", label: "Sign up to an event", ico: I.ticket, hint: "A webinar or a meeting" },
  { k: "talk", label: "Comment or write to us", ico: I.chat, hint: "Start a conversation" },
  { k: "follow", label: "Follow us", ico: I.heart, hint: "Grow the audience" },
  { k: "buy", label: "Buy or ask for a price", ico: I.cart, hint: "Product or pricing page" },
];
const ctaParse = (t: string | null): string[] => (t ?? "").split(/\s*·\s*|\n/).map((x) => x.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean).slice(0, 3);
const ctaJoin = (l: string[]) => l.map((x, i) => `${i + 1}. ${x}`).join(" · ");
const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const BLANK: Omit<Series, "id"> = {
  name: "New series", is_on: false, networks: { linkedin: { on: true, mode: "review" } }, per_week: 3, days: [1, 3, 5], hour: 10, topics: "", tone: "1. Professional & warm", lang: "es",
  link_url: "", cta: "", look: { theme: "dark", accent: ACCENTS[0] }, launched_at: null, launched_by: null, last_plan_at: null, last_error: null,
};
const stag = (i: number) => ({ ["--i" as string]: i }) as CSSProperties;
const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }).format(new Date(iso)) : "");
const netOf = (p: Post): Net => (p.networks?.[0] ?? "linkedin") as Net;
const textOf = (p: Post) => String(p.variants?.[netOf(p)]?.text ?? p.body ?? "");

const POST_COLS = "id, title, body, variants, networks, media, link_url, status, scheduled_at, published_at, results, pilot_state, ai_brief, auto_accounts, pilot_series";
type Tab = "review" | "next" | "done";
const isReview = (p: Post) => p.pilot_state === "review" && p.status === "draft";
const isNext = (p: Post) => p.status === "scheduled" && p.pilot_state !== "rejected";
const isDone = (p: Post) => p.status === "published" || p.status === "failed";
const inTab = (t: Tab) => (t === "review" ? isReview : t === "next" ? isNext : isDone);
const recent = (p: Post) => p.status === "published" && Date.now() - Date.parse(p.published_at ?? p.scheduled_at ?? "") < 30 * 864e5;
/** the accounts a series publishes a network with */
const autoOf = (s: Series | undefined, n: Net): Record<string, string> | null => {
  const x = s?.networks[n];
  if (n === "linkedin" && x?.account) return { linkedin: x.account, ...(x.as ? { linkedin_as: x.as } : {}) };
  if ((n === "facebook" || n === "instagram") && x?.asset) return { [n]: x.asset };
  return null;
};
const rhythm = (s: Series) => (s.timing === "best"
  ? `${s.per_week} a week · best time`
  : `${s.per_week} a week · ${s.days.length ? s.days.map((d) => DAYS[d - 1]).join(" ") : "no days"} · ${hourText(s.hour)}`);
/** B2B benchmarks for the best time (Madrid time; the same table as ai-gateway's PILOT_BEST): weights per weekday, the hour */
const BENCH: Record<Net, { days: Record<number, number>; hour: number }> = {
  linkedin: { days: { 2: 1, 3: 1, 4: 0.95, 1: 0.6, 5: 0.5, 6: 0.1, 7: 0.1 }, hour: 9 },
  facebook: { days: { 3: 1, 4: 0.95, 5: 0.85, 2: 0.8, 1: 0.65, 6: 0.3, 7: 0.25 }, hour: 11 },
  instagram: { days: { 2: 1, 3: 1, 4: 0.9, 1: 0.75, 5: 0.7, 6: 0.35, 7: 0.3 }, hour: 12 },
  x: { days: { 2: 1, 3: 1, 4: 0.95, 1: 0.7, 5: 0.6, 6: 0.2, 7: 0.2 }, hour: 10 },
  tiktok: { days: { 2: 1, 4: 1, 5: 0.9, 3: 0.85, 1: 0.6, 6: 0.55, 7: 0.5 }, hour: 18 },
};
/** what the best time looks like before Maya has worked it out on the server: the benchmarks for the networks that are on */
function benchBest(nets: Net[], per: number): Best {
  const score: Record<number, number> = {};
  for (const d of [1, 2, 3, 4, 5, 6, 7]) score[d] = nets.reduce((a, n) => a + (BENCH[n].days[d] ?? 0), 0);
  const days = Object.entries(score).sort((a, b) => b[1] - a[1]).slice(0, Math.min(7, Math.max(1, per))).map(([d]) => Number(d)).sort((a, b) => a - b);
  return { days, hours: Object.fromEntries(nets.map((n) => [n, BENCH[n].hour])), basis: "benchmarks" };
}
const netsOf = (s: Series) => NETS.filter((n) => s.networks[n.k]?.on);

export default function MkSocial({ w }: { w: GrowWorld }) {
  const [list, setList] = useState<Series[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [posts, setPosts] = useState<Post[]>([]);
  const [accs, setAccs] = useState<Acc[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [sid, setSid] = useState<string | null>(null);
  const loadSeries = async () => {
    const { data, error } = await supabase.from("mk_social_series").select("*").order("created_at", { ascending: true });
    if (error) { setMissing(true); setList([]); return; }
    setList(((data ?? []) as any[]).map((x) => ({ ...BLANK, ...x, look: { ...BLANK.look, ...(x.look ?? {}) } }) as Series));
  };
  const loadPosts = async () => {
    const { data } = await supabase.from("marketing_posts").select(POST_COLS).eq("series", "maya-pilot").order("scheduled_at", { ascending: true }).limit(500);
    setPosts((data ?? []) as Post[]);
  };
  useEffect(() => {
    void loadSeries(); void loadPosts();
    void Promise.all([
      supabase.from("connected_accounts").select("id, provider, email, display_name, services").in("provider", ["linkedin", "meta"]),
      supabase.from("connected_assets").select("id, account_id, kind, external_id, name, username").in("kind", ["linkedin_org", "facebook_page", "instagram"]),
    ]).then(([a, s]) => { setAccs((a.data ?? []) as Acc[]); setAssets((s.data ?? []) as Asset[]); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const saveSeries = async (s: Series, extra: Partial<Series> = {}): Promise<Series | null> => {
    const row: any = { ...s, ...extra, updated_at: new Date().toISOString() };
    delete row.id; delete row.created_at; delete row.tenant_id; delete row.created_by;
    delete row.research; // written by the server only (SQL 216)
    const { error } = await supabase.from("mk_social_series").update(row).eq("id", s.id);
    if (error) { w.toast(error.message); return null; }
    const next = { ...s, ...extra };
    setList((l) => (l ?? []).map((x) => (x.id === s.id ? next : x)));
    return next;
  };
  const make = async () => {
    const { data, error } = await supabase.from("mk_social_series").insert({ ...BLANK, name: `Series ${(list?.length ?? 0) + 1}` }).select("*").single();
    if (error || !data) { w.toast(error?.message ?? "Couldn't create the series."); return; }
    await loadSeries(); setSid((data as any).id);
  };
  const drop = async (s: Series) => {
    await supabase.from("marketing_posts").update({ status: "cancelled", pilot_state: "rejected" }).eq("pilot_series", s.id).in("status", ["draft", "scheduled"]);
    const { error } = await supabase.from("mk_social_series").delete().eq("id", s.id);
    if (error) { w.toast(error.message); return; }
    await Promise.all([loadSeries(), loadPosts()]); w.toast(`“${s.name}” deleted`);
  };
  const plan = async (s: Series, ask = true) => {
    if (ask && !window.confirm(`${AGENT.name} uses the AI to write the next posts of “${s.name}” and draw their pictures (within your company's AI allowance). Go ahead?`)) return;
    const { data, error } = await supabase.functions.invoke("ai-gateway", { body: { action: "pilot_plan", series: s.id } });
    const r = data as any;
    if (error || r?.error) { w.toast(r?.error || "Maya couldn't plan the posts now — try again in a moment."); return; }
    await Promise.all([loadPosts(), loadSeries()]);
    w.toast(!r?.posts ? `${AGENT.name}'s week is already planned` : r.posts === 1 ? `${AGENT.name} wrote 1 post — have a look` : `${AGENT.name} wrote ${r.posts} posts — have a look`);
  };
  /** on / off — the first time it's the launch: the standing yes to use the AI for this series */
  const toggle = async (s: Series): Promise<boolean> => {
    if (s.launched_at) return !!(await saveSeries(s, { is_on: !s.is_on }));
    const nets = netsOf(s);
    if (!nets.length) { w.toast("Switch on at least one network first."); setSid(s.id); return false; }
    if (!window.confirm(`Launch “${s.name}”?\n\n${AGENT.name} writes ${s.per_week} ${s.per_week === 1 ? "post" : "posts"} a week for ${nets.map((n) => n.label).join(", ")}, draws their pictures and — where you chose "Publishes by itself" — publishes them. She uses the AI for it, within your company's AI allowance.`)) return false;
    const { data: u } = await supabase.auth.getUser();
    const done = await saveSeries(s, { is_on: true, launched_at: new Date().toISOString(), launched_by: u?.user?.id ?? null });
    if (done) await plan(done, false);
    return !!done;
  };
  const acts = usePostActs(w, loadPosts, (p) => list?.find((x) => x.id === p.pilot_series));

  useMayaNew("series", () => void make()); // "New series" in Maya's Actions menu
  if (list == null) return <div className="mkx-page mg"><div className="mg-wait"><span className="mg-spin" />Opening Social…</div></div>;
  const cur = list.find((x) => x.id === sid);
  if (cur) return <SeriesPage key={cur.id} w={w} s={cur} posts={posts.filter((p) => p.pilot_series === cur.id)} accs={accs} assets={assets} acts={acts}
    onBack={() => setSid(null)} onSave={saveSeries} onToggle={toggle} onPlan={plan} />;
  const plus = w.bar && createPortal(<div className="em-tools mg-tools gp-tools"><button type="button" className="gp-newb" onClick={() => void make()} title="New series" aria-label="New series">{I.plus}</button></div>, w.bar);
  if (missing) return <div className="mkx-page mg"><p className="mg-note">{I.warn}Social needs <code>sql/208_base_mk_social_pilot.sql</code> and <code>sql/209_base_mk_social_series.sql</code> in Supabase.</p></div>;
  if (!list.length) return (
    <div className="mkx-page mg gp msp">
      {plus}
      <section className="gp-band is-intro" style={stag(0)}>
        <i className="gp-glow" aria-hidden="true" />
        <div className="gp-intro">
          <span className="gp-eyebrow">{I.spark}{`${AGENT.name} · Social`}</span>
          <h3>Posts that publish themselves</h3>
          <p>A series is a kind of post: what about, where and how often. Maya writes them, draws their pictures and publishes them.</p>
          <button type="button" className="gp-go is-lime" onClick={() => void make()}><span>New series</span><i>{I.plus}</i></button>
        </div>
        <ol className="gp-how">
          {([[I.globe, "Where", "LinkedIn, Instagram, Facebook…"], [I.chat, "What about", "your topics, your tone"], [I.brush, "Maya writes and draws", "a picture for each post"], [I.send, "It goes out", "after your OK, or by itself"]] as const).map(([ico, t, d], k) => (
            <li key={t} style={stag(k + 1)}><i>{ico}</i><b>{t}</b><em>{d}</em><u>{k + 1}</u></li>
          ))}
        </ol>
      </section>
    </div>
  );
  return <Overview bar={w.bar} list={list} posts={posts} acts={acts} onOpen={setSid} onNew={make} onDelete={drop} onToggle={toggle} />;
}

/* ================================================================== what can be done to a post */
type Acts = ReturnType<typeof usePostActs>;
function usePostActs(w: GrowWorld, reload: () => Promise<void>, seriesOf: (p: Post) => Series | undefined) {
  const [busy, setBusy] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null);
  const update = async (p: Post, x: Record<string, unknown>) => {
    setBusy(p.id);
    const { error } = await supabase.from("marketing_posts").update({ ...x, updated_at: new Date().toISOString() }).eq("id", p.id);
    setBusy(null);
    if (error) { w.toast(error.message); return false; }
    await reload(); return true;
  };
  const approve = async (p: Post) => {
    const n = netOf(p);
    const auto = p.auto_accounts ?? autoOf(seriesOf(p), n);
    if (NET[n].can && !auto) { w.toast(`Pick the ${NET[n].label} account to publish with, in the series.`); return; }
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
    if (error || r?.error || r?.ok === false) { w.toast(r?.error || "It couldn't be published now."); await reload(); return; }
    w.toast(`Published on ${NET[n].label}`); await reload();
  };
  const copy = async (p: Post) => { try { await navigator.clipboard.writeText(textOf(p)); w.toast("Text copied"); } catch { w.toast("Couldn't copy — select the text instead."); } };
  /** 2026-12-16: a new AI picture for the post, or the same one changed with words (every network's copy gets it) */
  const picture = async (p: Post, say: string) => {
    setBusy(p.id);
    const { data, error } = await supabase.functions.invoke("ai-gateway", { body: { action: "pilot_image", post: p.id, ...(say.trim() ? { say: say.trim() } : {}) } });
    setBusy(null);
    const r = data as any;
    if (error || r?.error) { w.toast(r?.error || "The picture couldn't be made now."); return false; }
    w.toast(say.trim() ? "Picture changed" : "New picture"); await reload(); return true;
  };
  return { busy, edit, setEdit, update, approve, publishNow, copy, picture };
}

/** Look › AI pictures (2026-12-16): the designs, an AI picture with the brand on it, or only the AI picture; the style;
 *  the engine — Auto lets Maya pick the best one for each picture among the ones set up (keys in Supabase) */
const ENGINES: { k: NonNullable<Look["engine"]>; label: string; hint: string }[] = [
  { k: "auto", label: "Auto", hint: "The best one for each picture" },
  { k: "google", label: "Google", hint: "Nano Banana · concepts, consistency" },
  { k: "openai", label: "OpenAI", hint: "GPT Image · editing with words" },
  { k: "flux", label: "FLUX", hint: "Black Forest Labs · photos" },
  { k: "ideogram", label: "Ideogram", hint: "Words inside the picture" },
];
function AiLook({ look, setLook }: { look: Look; setLook: (x: Partial<Look>) => void }) {
  const mode = look.ai ?? (look.photos ? "full" : "off");
  const [have, setHave] = useState<Record<string, boolean> | null>(null);
  useEffect(() => {
    if (mode === "off" || have) return;
    let live = true;
    void supabase.functions.invoke("ai-gateway", { body: { action: "img_engines" } }).then(({ data }) => { if (live) setHave(((data as any)?.engines ?? {}) as Record<string, boolean>); });
    return () => { live = false; };
  }, [mode, have]);
  const none = have && !Object.values(have).some(Boolean);
  return (
    <div className="msp-pix">
      <div className="msp-pix-h"><i>{I.wand}</i><span><b>Pictures</b><em>{mode === "off" ? `${AGENT.name} draws a design for each post` : mode === "brand" ? `An AI picture for each post, with your brand on it` : "Only the AI picture, without the design"}</em></span></div>
      <div className="msp-seg" role="group" aria-label="Pictures">
        <button type="button" className={mode === "off" ? "is-on" : ""} onClick={() => setLook({ ai: "off", photos: false })}>Design</button>
        <button type="button" className={mode === "brand" ? "is-on" : ""} onClick={() => setLook({ ai: "brand", photos: false })}>AI + brand</button>
        <button type="button" className={mode === "full" ? "is-on" : ""} onClick={() => setLook({ ai: "full", photos: false })}>AI only</button>
      </div>
      {mode !== "off" && <>
        <span className="msp-cl">Style</span>
        <div className="msp-seg is-sm" role="group" aria-label="Style">
          {([["auto", `${AGENT.name} chooses`], ["photo", "Photo"], ["illustration", "Illustration"], ["3d", "3D"]] as const).map(([k, l]) =>
            <button key={k} type="button" className={(look.style ?? "auto") === k ? "is-on" : ""} onClick={() => setLook({ style: k })}>{l}</button>)}
        </div>
        <span className="msp-cl">Engine</span>
        <div className="msp-eng">
          {ENGINES.map((e) => {
            const on = (look.engine ?? "auto") === e.k, ready = e.k === "auto" ? !none : have ? !!have[e.k] : null;
            return (
              <button key={e.k} type="button" className={`${on ? "is-on" : ""} ${ready === false ? "is-off" : ""}`} onClick={() => setLook({ engine: e.k })} title={ready === false ? `${e.label} isn't set up yet — its key goes in Supabase` : e.hint}>
                <b>{e.label}</b><em>{ready === false ? "Not set up" : e.hint}</em>
              </button>
            );
          })}
        </div>
        {none && <p className="msp-pix-n">{I.wand}<span>{`No picture engine is set up yet: until one is, ${AGENT.name} keeps drawing the designs.`}</span></p>}
      </>}
    </div>
  );
}

/** the posts as cards with their picture, network, time and what can be done in that tab */
function Cards({ shown, tab, acts, seriesName }: { shown: Post[]; tab: Tab; acts: Acts; seriesName?: (p: Post) => string | null }) {
  const { edit, setEdit } = acts;
  return (
    <div className="msp-cards">
              {shown.map((p, k) => {
                const n = netOf(p), N = NET[n], img = p.media?.find((m) => m.url)?.url;
                const res = p.results?.[n];
                const editing = edit?.id === p.id;
                return (
                  <article key={p.id} className={`msp-pc is-${p.status}`} style={{ ...stag(k % 12), ["--n" as string]: N.color } as CSSProperties}>
                    <div className="msp-pic">
                      {img ? <img src={img} alt="" loading="lazy" /> : <span className="msp-noimg">{N.ico}</span>}
                    </div>
                    <div className="msp-cb">
                      <span className="msp-when"><span className="msp-tag"><i>{N.ico}</i>{N.label}</span>{I.clock}{p.status === "published" ? `Published ${when(p.published_at)}` : p.status === "failed" ? "Didn't go out" : when(p.scheduled_at)}</span>
                      {seriesName?.(p) && <span className="msp-sname">{seriesName(p)}</span>}
                      {editing ? (
                        <textarea className="msp-edit" rows={8} value={edit.text} onChange={(e) => setEdit({ id: p.id, text: e.target.value })} autoFocus />
                      ) : <p className="msp-txt">{textOf(p)}</p>}
                      {p.status === "failed" && res?.auto_error && <small className="msp-err">{String(res.auto_error)}</small>}
                      <div className="msp-acts"><PostActs p={p} tab={tab} acts={acts} /></div>
                    </div>
                  </article>
                );
              })}
            </div>
  );
}

/** what you can do with a post, by its tab (the cards and the list share it). Setting a post aside asks twice. */
function PostActs({ p, tab, acts, all = false }: { p: Post; tab: Tab; acts: Acts; all?: boolean }) {
  const { busy, edit, setEdit, update, approve, publishNow, copy, picture } = acts;
  const [pic, setPic] = useState<string | null>(null);
  const n = netOf(p), N = NET[n], img = p.media?.find((m) => m.url)?.url, res = p.results?.[n];
  const editing = edit?.id === p.id;
  const [sure, setSure] = useState(false);
  const ico = all ? "is-ico" : "";
  useEffect(() => { if (!sure) return; const t = window.setTimeout(() => setSure(false), 4000); return () => window.clearTimeout(t); }, [sure]);
  const pen = !all && <button type="button" onClick={() => setEdit({ id: p.id, text: textOf(p) })} title="Edit the text">{I.pen}</button>;
  const cp = (all || !N.can) && <button type="button" onClick={() => void copy(p)} title="Copy the text">{I.copy}</button>;
  const dl = img ? <a href={img} download target="_blank" rel="noreferrer" title="Download the picture">{I.down}</a> : all && <button type="button" disabled title="No picture">{I.down}</button>;
  const pb = !all && tab !== "done" && <button type="button" disabled={busy === p.id} onClick={() => setPic("")} title={`New picture, or change this one — ${AGENT.name} uses the AI picture engines`}>{I.wand}</button>;
  if (pic !== null) return (
    <span className="msp-picq" role="dialog" aria-label="The picture">
      <input value={pic} onChange={(e) => setPic(e.target.value)} placeholder="What to change — or empty for a new one" autoFocus
        onKeyDown={(e) => { if (e.key === "Escape") setPic(null); if (e.key === "Enter") void picture(p, pic).then((ok) => ok && setPic(null)); }} />
      <button type="button" className="is-txt" onClick={() => setPic(null)}>Cancel</button>
      <button type="button" className="is-go" disabled={busy === p.id} onClick={() => void picture(p, pic).then((ok) => ok && setPic(null))}>
        {busy === p.id ? <i className="mg-spin is-sm" /> : I.wand}{pic.trim() ? "Change it" : "New picture"}</button>
    </span>
  );
  if (sure) return (
    <span className="msp-sure" role="alertdialog" aria-label="Discard this post?">
      <em>{all ? "Discard?" : "Discard this post?"}</em>
      <button type="button" className="is-txt is-no" onClick={() => setSure(false)}>Keep</button>
      <button type="button" className="is-txt is-yes" disabled={busy === p.id} onClick={() => { setSure(false); void update(p, { pilot_state: "rejected", status: "cancelled" }); }}>{I.x}Discard</button>
    </span>
  );
  return (
    <>
    {editing ? (
      <>
        <button type="button" className="is-main" disabled={busy === p.id} onClick={async () => { if (await update(p, { body: edit.text, variants: { ...(p.variants ?? {}), [n]: { text: edit.text } } })) setEdit(null); }}>{I.check}Save</button>
        <button type="button" className="is-txt" onClick={() => setEdit(null)}>Cancel</button>
      </>
    ) : tab === "review" ? (
      <>
        <button type="button" className={`is-main ${ico}`} disabled={busy === p.id} onClick={() => void approve(p)} title="Approve" aria-label="Approve">{I.check}<span>Approve</span></button>
        {pen}{pb}{cp}{dl}
        <button type="button" className="is-x" disabled={busy === p.id} onClick={() => setSure(true)} title="Discard">{I.x}</button>
      </>
    ) : tab === "next" ? (
      <>
        {N.can
          ? <button type="button" className={`is-main ${ico}`} disabled={busy === p.id} onClick={() => void publishNow(p)} title="Publish now" aria-label="Publish now">{I.send}<span>Publish now</span></button>
          : <button type="button" className={`is-main ${ico}`} disabled={busy === p.id} onClick={() => void update(p, { status: "published", published_at: new Date().toISOString() })} title="I posted it" aria-label="I posted it">{I.check}<span>I posted it</span></button>}
        {cp}{dl}{pen}{pb}
        <button type="button" disabled={busy === p.id} onClick={() => void update(p, { status: "draft", pilot_state: "review" })} title="Back to review">{I.back}</button>
      </>
    ) : (
      <>
        {res?.url ? <a className={`is-main ${ico}`} href={res.url} target="_blank" rel="noreferrer" title="See it" aria-label="See it">{I.link}<span>See it</span></a> : <span className="msp-muted">{p.status === "failed" ? "Not published" : "Posted by hand"}</span>}
        {p.status === "failed" && N.can && <button type="button" className="is-txt" disabled={busy === p.id} onClick={() => void publishNow(p)}>{I.send}Try again</button>}
      </>
    )}
    </>
  );
}

/** one post of the list: a low row; a click anywhere on it (but its buttons) opens the text right under it */
function PostRow({ p, k, tab, acts, series }: { p: Post; k: number; tab: Tab; acts: Acts; series: string | null }) {
  const { edit, setEdit } = acts;
  const n = netOf(p), N = NET[n], img = p.media?.find((m) => m.url)?.url, res = p.results?.[n];
  const editing = edit?.id === p.id;
  const canEdit = tab !== "done";
  const ta = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => { if (editing) window.setTimeout(() => { const t = ta.current; if (t) { t.focus({ preventScroll: true }); t.setSelectionRange(t.value.length, t.value.length); } }, 60); }, [editing]);
  const t = textOf(p).trim(), cut = t.indexOf("\n");
  const head = cut > 0 ? t.slice(0, cut) : t, rest = cut > 0 ? t.slice(cut).replace(/\s+/g, " ").trim() : "";
  const at = p.status === "published" ? p.published_at : p.scheduled_at;
  const open = () => { if (canEdit && !editing) setEdit({ id: p.id, text: textOf(p) }); };
  const val = editing ? edit.text : textOf(p);
  return (
    <div className={`msp-pl-r is-${p.status} ${editing ? "is-edit" : ""} ${canEdit ? "is-click" : ""}`} style={{ ...stag(k % 14), ["--n" as string]: N.color } as CSSProperties}
      onClick={(e) => { if (!(e.target as HTMLElement).closest("button, a, textarea, .msp-pl-ed")) open(); }}
      onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) open(); if (e.key === "Escape" && editing) setEdit(null); }}
      tabIndex={canEdit ? 0 : undefined} title={canEdit && !editing ? "Click to edit" : undefined}>
      <span className="msp-pl-pic">{img ? <a href={img} target="_blank" rel="noreferrer" title="See the picture"><img src={img} alt="" loading="lazy" /></a> : <i>{N.ico}</i>}</span>
      <span className="msp-pl-t">
        <b>{head || "—"}</b>
        {p.status === "failed" && res?.auto_error ? <small className="msp-err">{String(res.auto_error)}</small> : rest && <em>{rest}</em>}
      </span>
      <span className="msp-pl-n"><span className="msp-tag"><i>{N.ico}</i>{N.label}</span></span>
      <span className="msp-pl-s">{series ? <span className="msp-sname">{series}</span> : <em>—</em>}</span>
      <span className="msp-pl-w"><b>{p.status === "failed" ? "Didn't go out" : when(at)}</b><em>{p.status === "published" ? "published" : p.status === "failed" ? when(p.scheduled_at) : p.status === "scheduled" ? "scheduled" : "planned"}</em></span>
      <span className="msp-acts msp-pl-a"><PostActs p={p} tab={tab} acts={acts} all /></span>
      {canEdit && (
        <div className="msp-pl-ed" aria-hidden={!editing}>
          <div>
            <textarea ref={ta} className="msp-edit" rows={6} value={val} readOnly={!editing} tabIndex={editing ? 0 : -1}
              onChange={(e) => setEdit({ id: p.id, text: e.target.value })} aria-label="Post text" />
            <span className="msp-pl-cnt">{`${val.length.toLocaleString("en-GB")} characters`}<em>Esc to close</em></span>
          </div>
        </div>
      )}
    </div>
  );
}

/** the posts as a list: one low row each (picture, text, network, series, when, what to do) */
function PostList({ shown, tab, acts, seriesName }: { shown: Post[]; tab: Tab; acts: Acts; seriesName: (p: Post) => string | null }) {
  return (
    <div className="msp-pl" key={tab}>
      <div className="msp-pl-h"><span /><span>Post</span><span>Where</span><span>Series</span><span>{tab === "done" ? "Published" : "When"}</span><span /></div>
      {shown.map((p, k) => <PostRow key={p.id} p={p} k={k} tab={tab} acts={acts} series={seriesName(p)} />)}
    </div>
  );
}

/* ================================================================== the timeline: the series week by week, with how each post did */
interface M48 { impressions?: number | null; reach?: number | null; likes?: number; comments?: number; shares?: number; saves?: number; clicks?: number; age_h?: number }
const m48Of = (p: Post): { n: Net; m: M48 } | null => { const n = netOf(p), m = p.results?.[n]?.m48 as M48 | undefined; return m ? { n, m } : null; };
const engOf = (m: M48) => (m.likes ?? 0) + (m.comments ?? 0) + (m.shares ?? 0) + (m.saves ?? 0) + (m.clicks ?? 0);
const erOf = (m: M48) => { const d = Number(m.impressions ?? 0) || Number(m.reach ?? 0); return d > 0 ? engOf(m) / d : null; };
const pct = (x: number) => `${(x * 100).toLocaleString("en-GB", { maximumFractionDigits: x < 0.1 ? 1 : 0 })}%`;
const kfmt = (x: number) => (x >= 10000 ? `${Math.round(x / 1000)}k` : x >= 1000 ? `${(x / 1000).toLocaleString("en-GB", { maximumFractionDigits: 1 })}k` : fmtN(x));
const monday = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };

function Roadmap({ posts }: { posts: Post[] }) {
  const board = useRef<HTMLDivElement | null>(null);
  const live = posts.filter((p) => p.status !== "cancelled" && (p.published_at || p.scheduled_at));
  const at = (p: Post) => new Date(p.published_at ?? p.scheduled_at!).getTime();
  const now = Date.now(), thisWeek = monday(now), W = 7 * 864e5;
  const byWeek = (t: number) => live.filter((p) => monday(at(p)) === t).sort((a, b) => at(a) - at(b));
  // every week, without holes: 8 back and 3 ahead at least, further if the posts go further (up to a year)
  const has = live.map((p) => monday(at(p)));
  const lo = Math.max(thisWeek - 52 * W, Math.min(thisWeek - 8 * W, ...has)), hi = Math.min(thisWeek + 12 * W, Math.max(thisWeek + 3 * W, ...has));
  type Col = { kind: "week"; t: number };
  const cols: Col[] = [];
  for (let t = lo, guard = 0; t <= hi && guard < 70; t = monday(t + 8 * 864e5), guard++) cols.push({ kind: "week", t });
  const pub = live.filter((p) => p.status === "published");
  const meas = pub.map((p) => m48Of(p)).filter((x): x is { n: Net; m: M48 } => !!x);
  const rates = meas.map((x) => erOf(x.m)).filter((x): x is number => x != null);
  const impr = meas.reduce((s, x) => s + (Number(x.m.impressions ?? 0) || Number(x.m.reach ?? 0)), 0);
  const inter = meas.reduce((s, x) => s + engOf(x.m), 0);
  const top = pub.map((p) => ({ p, x: m48Of(p) })).filter((r) => r.x).sort((a, b) => ((erOf(b.x!.m) ?? 0) - (erOf(a.x!.m) ?? 0)) || (engOf(b.x!.m) - engOf(a.x!.m)))[0];
  const weekRate = (t: number) => { const r = byWeek(t).map((p) => m48Of(p)).map((x) => (x ? erOf(x.m) : null)).filter((x): x is number => x != null); return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null; };
  const maxRate = Math.max(0.0001, ...cols.map((c) => (c.kind === "week" ? weekRate(c.t) ?? 0 : 0)));
  /* whole columns only: the board shows an exact number of weeks and snaps to them; this week sits second from the right */
  const toNow = (smooth: boolean) => {
    const b = board.current, el = b?.querySelector<HTMLElement>(".msp-rw.is-now");
    if (!b || !el) return;
    const step = el.offsetWidth + 12, fit = Math.max(1, Math.round((b.clientWidth + 12) / step));
    b.scrollTo({ left: Math.max(0, el.offsetLeft - b.offsetLeft - (fit - 2) * step), behavior: smooth ? "smooth" : "auto" });
  };
  useEffect(() => { toNow(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const nudge = (dir: number) => { const b = board.current; if (b) b.scrollBy({ left: dir * (b.clientWidth + 12), behavior: "smooth" }); };
  const fmtWeek = (t: number) => { const a = new Date(t), b = new Date(t + 6 * 864e5); const m = (d: Date) => d.toLocaleDateString("en-GB", { month: "short" }); return a.getMonth() === b.getMonth() ? `${a.getDate()}–${b.getDate()} ${m(b)}` : `${a.getDate()} ${m(a)} – ${b.getDate()} ${m(b)}`; };
  const stat = (k: number, ico: ReactNode, label: string, v: string, sub: string, cls = "") => (
    <div className={`msp-rk ${cls}`} style={stag(k)}><i>{ico}</i><span><em>{label}</em><b>{v}</b><small>{sub}</small></span></div>
  );
  return (
    <section className="gp-card msp-road" style={stag(1)}>
      <div className={`msp-rks ${meas.length ? "" : "is-wait"}`}>
        {meas.length ? <>
          {stat(3, I.eye, "Impressions", kfmt(impr), `${fmtN(meas.length)} posts at 48 h`)}
          {stat(4, I.spark, "Engagement rate", rates.length ? pct(rates.reduce((a, b) => a + b, 0) / rates.length) : "—", rates.length ? "average per post" : "needs impressions", "is-lime")}
          {stat(5, I.heart, "Interactions", kfmt(inter), "at 48 h")}
          {top && (
            <div className="msp-rk is-top" style={stag(6)}>
              <span className="msp-rk-pic">{top.p.media?.[0]?.url ? <img src={top.p.media[0].url} alt="" /> : NET[netOf(top.p)].ico}</span>
              <span><em>Best post</em><b>{(textOf(top.p).split("\n")[0] || "—").slice(0, 60)}</b><small>{`${NET[netOf(top.p)].label} · ${erOf(top.x!.m) != null ? pct(erOf(top.x!.m)!) : `${fmtN(engOf(top.x!.m))} interactions`}`}</small></span>
            </div>
          )}
        </> : (
          <div className="msp-rk is-wait" style={stag(3)}>
            <i>{I.clock}</i>
            <span><b>Impressions, engagement rate and the best post appear 48 h after each post goes out</b></span>
          </div>
        )}
        <div className="msp-rnav">
          <span className="msp-rbtn">
            <button type="button" onClick={() => nudge(-1)} aria-label="Earlier">{I.chevl}</button>
            <button type="button" onClick={() => toNow(true)}>This week</button>
            <button type="button" onClick={() => nudge(1)} aria-label="Later">{I.chevr}</button>
          </span>
        </div>
      </div>
      <div className="msp-rboard" ref={board}>
        {cols.map((c, wi) => {
          const t = c.t, items = byWeek(t), r = weekRate(t), isNow = t === thisWeek, future = t > thisWeek;
          return (
            <div key={t} className={`msp-rw ${isNow ? "is-now" : ""} ${future ? "is-future" : ""} ${items.length ? "" : "is-empty"}`} style={{ animationDelay: `${Math.min(wi, 12) * 30}ms` }}>
              <header>
                <span><b>{fmtWeek(t)}{isNow && <small>This week</small>}</b>
                  {items.length > 0 && <em>{`${items.length} post${items.length === 1 ? "" : "s"}${r != null ? ` · ${pct(r)}` : ""}`}</em>}</span>
                {r != null && <i className="msp-rbar" title={`Average engagement rate ${pct(r)}`}><u style={{ height: `${Math.max(10, (r / maxRate) * 100)}%` }} /></i>}
              </header>
              {!items.length && <p className="msp-rnone">{future ? "Nothing planned" : "No posts"}</p>}
              {items.length > 0 && (
                <div className="msp-rl">
                  {items.map((p) => {
                    const n = netOf(p), N = NET[n], x = m48Of(p), img = p.media?.find((m) => m.url)?.url;
                    const st = p.status === "published" ? "pub" : p.status === "failed" ? "fail" : p.status === "scheduled" ? "sch" : "rev";
                    const rate = x ? erOf(x.m) : null, seen = x ? (Number(x.m.impressions ?? 0) || Number(x.m.reach ?? 0)) : 0;
                    return (
                      <article key={p.id} className={`msp-rp is-${st}`} style={{ ["--n" as string]: N.color } as CSSProperties} title={textOf(p).slice(0, 280)}>
                        <span className="msp-rp-pic">{img ? <img src={img} alt="" loading="lazy" /> : <i>{N.ico}</i>}<s>{N.ico}</s></span>
                        <span className="msp-rp-t">
                          <b>{(textOf(p).split("\n")[0] || "—").slice(0, 90)}</b>
                          <em><i title={st === "pub" ? "Published" : st === "sch" ? "Scheduled" : st === "fail" ? "Didn't go out" : "To review"} />{new Date(at(p)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric" })} · {new Date(at(p)).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</em>
                        </span>
                        {x && (
                          <span className="msp-rp-m">
                            {seen > 0 && <u title="Impressions at 48 h">{I.eye}{kfmt(seen)}</u>}
                            <u title="Interactions at 48 h">{I.heart}{kfmt(engOf(x.m))}</u>
                            {rate != null && <u className="is-rate" title="Engagement rate at 48 h">{pct(rate)}</u>}
                          </span>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** the three tabs of posts, with their counts; the dark pill slides to the chosen one */
function PostTabs({ tab, setTab, posts }: { tab: Tab; setTab: (t: Tab) => void; posts: Post[] }) {
  const wrap = useRef<HTMLDivElement | null>(null);
  const [ink, setInk] = useState<{ x: number; w: number } | null>(null);
  const counts = (["review", "next", "done"] as const).map((k) => posts.filter(inTab(k)).length);
  const measure = () => { const el = wrap.current?.querySelector<HTMLElement>(`[data-t="${tab}"]`); if (el) setInk({ x: el.offsetLeft, w: el.offsetWidth }); };
  useLayoutEffect(measure, [tab, counts.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!wrap.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    wrap.current.querySelectorAll("button").forEach((b) => ro.observe(b));
    return () => ro.disconnect();
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`msp-tabs ${ink ? "has-ink" : ""}`} role="tablist" ref={wrap}>
      {ink && <i className="msp-tabs-ink" style={{ transform: `translateX(${ink.x}px)`, width: ink.w }} />}
      {([["review", "To review"], ["next", "Coming up"], ["done", "Published"]] as const).map(([k, l], j) => (
        <button key={k} type="button" role="tab" data-t={k} aria-selected={tab === k} className={tab === k ? "is-on" : ""} onClick={() => setTab(k)}>{l}<u>{counts[j]}</u></button>
      ))}
    </div>
  );
}
function Empty({ tab, text }: { tab: Tab; text: string }) {
  return (
    <div className="msp-empty">
      <i>{tab === "review" ? I.check : tab === "next" ? I.cal : I.send}</i>
      <b>{tab === "review" ? "Nothing waiting for you" : tab === "next" ? "Nothing scheduled" : "Nothing published yet"}</b>
      <em>{text}</em>
    </div>
  );
}

/** what people should do: a drop-down that picks up to three, numbered in the order picked; your own one at the foot */
function CtaPick({ value, onChange }: { value: string[]; onChange: (l: string[]) => void }) {
  return <PrioPick value={value} onChange={onChange} options={CTAS} max={3} empty="Choose what they should do" />;
}
function TonePick({ value, onChange }: { value: string[]; onChange: (l: string[]) => void }) {
  return <PrioPick value={value} onChange={onChange} options={TONES} max={4} empty="Choose the tone" />;
}
/** a multi-select where the order you pick in is the priority (1, 2, 3…), plus your own */
function PrioPick({ value, onChange, options, max, empty }: { value: string[]; onChange: (l: string[]) => void; options: { k: string; label: string; ico: ReactNode; hint: string }[]; max: number; empty: string }) {
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState("");
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null);
  const btn = useRef<HTMLButtonElement | null>(null), pop = useRef<HTMLDivElement | null>(null);
  const known = new Set(options.map((c) => c.label));
  const place = () => {
    const r = btn.current?.getBoundingClientRect(); if (!r) return;
    const below = window.innerHeight - r.bottom, h = 430;
    setPos(below < h && r.top > below ? { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 6 } : { left: r.left, width: r.width, top: r.bottom + 6 });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { const t = e.target as Node; if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const move = (e: Event) => { if (!pop.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    window.addEventListener("resize", place); document.addEventListener("scroll", move, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); window.removeEventListener("resize", place); document.removeEventListener("scroll", move, true); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (l: string) => { const k = value.indexOf(l); if (k < 0 && value.length >= max) return; onChange(k >= 0 ? value.filter((x) => x !== l) : [...value, l]); };
  const addOwn = () => { const v = own.replace(/·/g, "").replace(/^\s*\d+[.)]\s*/, "").trim(); if (!v || value.length >= max || value.includes(v)) return; onChange([...value, v]); setOwn(""); };
  const rows = [...options, ...value.filter((x) => !known.has(x)).map((x) => ({ k: `own:${x}`, label: x, ico: I.pen, hint: "Your own" }))];
  return (
    <>
      <button ref={btn} type="button" className={`msp-mp ${open ? "is-open" : ""} ${value.length ? "" : "is-empty"}`} onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open}>
        <span className="msp-mp-v">
          {value.length
            ? value.map((x, i) => <span key={x} className="msp-mp-c"><u className={`is-p${i + 1}`}>{i + 1}</u>{x}</span>)
            : <em>{empty}</em>}
        </span>
        <s>{I.chev}</s>
      </button>
      {open && pos && createPortal(
        <div ref={pop} className={`msp-mp-pop ${pos.bottom != null ? "is-up" : ""}`} style={{ left: pos.left, width: Math.max(pos.width, 320), top: pos.top, bottom: pos.bottom }} role="listbox" aria-multiselectable="true">
          <p className="msp-mp-h">{value.length >= max ? `${max} chosen — take one out to change` : "The order you pick them in is the priority"}</p>
          <div className="msp-mp-l">
            {rows.map((c) => {
              const k = value.indexOf(c.label), off = k < 0 && value.length >= max;
              return (
                <button key={c.k} type="button" role="option" aria-selected={k >= 0} disabled={off} className={`msp-mp-o ${k >= 0 ? "is-on" : ""}`} onClick={() => toggle(c.label)}>
                  <i>{c.ico}</i><span><b>{c.label}</b><em>{c.hint}</em></span>
                  <u className={k >= 0 ? `is-p${k + 1}` : ""}>{k >= 0 ? k + 1 : ""}</u>
                </button>
              );
            })}
          </div>
          <form className="msp-mp-own" onSubmit={(e) => { e.preventDefault(); addOwn(); }}>
            <input value={own} onChange={(e) => setOwn(e.target.value)} maxLength={60} placeholder="Something else…" disabled={value.length >= max} aria-label="Something else" />
            <button type="submit" disabled={!own.trim() || value.length >= max}>{I.plus}Add</button>
          </form>
        </div>, document.body)}
    </>
  );
}

/** a text box that grows with what you write (no handle to drag), with a quiet count */
function AutoText({ value, onChange, placeholder, max }: { value: string; onChange: (v: string) => void; placeholder?: string; max: number }) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => { const t = ref.current; if (!t) return; t.style.height = "auto"; t.style.height = `${Math.min(t.scrollHeight + 2, 280)}px`; }, [value]);
  return (
    <span className="msp-grow">
      <textarea ref={ref} rows={3} value={value} maxLength={max} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      <small>{`${value.length.toLocaleString("en-GB")} / ${max.toLocaleString("en-GB")}`}</small>
    </span>
  );
}

/** a round swatch that opens the colour picker */
function ColorPick({ value, onChange, on, label }: { value: string; onChange: (c: string) => void; on: boolean; label: string }) {
  return (
    <label className={`msp-cpick ${on ? "is-on" : ""}`} title={label} style={on ? { background: value } : undefined}>
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} />{!on && I.plus}
    </label>
  );
}

/** a colour with its name: the swatch opens the picker, the hex can be typed */
function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  const [txt, setTxt] = useState(value);
  useEffect(() => setTxt(value), [value]);
  return (
    <label className="msp-cf">
      <span className="msp-cf-sw" style={{ background: value }}><input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} /></span>
      <span className="msp-cf-t"><em>{label}</em>
        <input value={txt} maxLength={7} spellCheck={false} onChange={(e) => { const v = e.target.value.trim(); setTxt(v); const h = v.startsWith("#") ? v : `#${v}`; if (HEX6.test(h)) onChange(h.toLowerCase()); }} onBlur={() => setTxt(value)} aria-label={`${label} · hex`} />
      </span>
    </label>
  );
}

/** The bar's segmented control, like the other pages' (its dark "ink" slides to the chosen one). */
function BarSeg<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  const wrap = useRef<HTMLDivElement | null>(null);
  const [ink, setInk] = useState<{ x: number; w: number } | null>(null);
  const measure = () => { const el = wrap.current?.querySelector<HTMLElement>(`[data-v="${value}"]`); if (el) setInk({ x: el.offsetLeft, w: el.offsetWidth }); };
  useLayoutEffect(measure, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the labels change size after the first paint (the translation, the fonts): measure again whenever a button does */
  useEffect(() => {
    if (!wrap.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    wrap.current.querySelectorAll("button").forEach((b) => ro.observe(b));
    void document.fonts?.ready.then(() => measure());
    return () => ro.disconnect();
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={wrap} className="mk-seg msp-bseg" role="tablist">
      {ink && <i className="mk-seg-ink" style={{ transform: `translateX(${ink.x}px)`, width: ink.w }} />}
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" data-v={o.value} aria-selected={value === o.value} className={value === o.value ? "is-on" : ""} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

/* ================================================================== the overview: series or posts */
function Overview({ bar, list, posts, acts, onOpen, onNew, onDelete, onToggle }: {
  bar?: HTMLElement | null; list: Series[]; posts: Post[]; acts: Acts; onOpen: (id: string) => void; onNew: () => void; onDelete: (s: Series) => Promise<void>; onToggle: (s: Series) => Promise<boolean>;
}) {
  const [view, setView] = useState<"series" | "posts">("series");
  const [tab, setTab] = useState<Tab>("review");
  const [only, setOnly] = useState("");
  const [arm, setArm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const pool = only ? posts.filter((p) => p.pilot_series === only) : posts;
  const shown = pool.filter(inTab(tab)).sort((a, b) => (tab === "done" ? String(b.published_at ?? b.scheduled_at).localeCompare(String(a.published_at ?? a.scheduled_at)) : String(a.scheduled_at).localeCompare(String(b.scheduled_at))));
  const nameOf = (p: Post) => list.find((s) => s.id === p.pilot_series)?.name ?? null;
  return (
    <div className={`mkx-page mg gp msp is-fit is-${view}`}>
      {bar && createPortal(
        <div className="em-tools mg-tools gp-tools msp-tools">
          <BarSeg value={view} onChange={setView} options={[{ value: "series", label: <>{I.rows}By series</> }, { value: "posts", label: <>{I.chat}By post</> }]} />
          <button type="button" className="gp-newb" onClick={onNew} title="New series" aria-label="New series">{I.plus}</button>
        </div>, bar)}
      <section className="gp-card msp-ov" style={stag(0)}>
        {view === "posts" && (
          <div className="msp-sub">
            <PostTabs tab={tab} setTab={setTab} posts={pool} />
            <span className="msp-only" data-sel-modern=""><Select value={only} onChange={setOnly} aria-label="Series" options={[{ value: "", label: "All series" }, ...list.map((s) => ({ value: s.id, label: s.name }))]} /></span>
          </div>
        )}
        <div className="msp-scroll">
        {view === "series" ? (
          <div className="msp-ovl">
            <div className="msp-ovl-h"><span>Series</span><span>State</span><span>Where</span><span>Posts</span><span>Next post</span><span /></div>
            {list.map((s) => {
              const mine = posts.filter((p) => p.pilot_series === s.id);
              const next = mine.filter(isNext)[0] ?? mine.filter(isReview)[0];
              const isOn = s.is_on && !!s.launched_at;
              const open = () => onOpen(s.id);
              return (
                <div key={s.id} role="button" tabIndex={0} className={`msp-ovl-r ${isOn ? "is-on" : ""}`} onClick={open} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } }}>
                  <span className="msp-ovl-name"><i>{I.spark}</i><span><b>{s.name}</b><em>{s.topics?.trim() ? s.topics.trim().split(/[\n.;]/)[0] : "No topic yet"}</em></span></span>
                  <span className="msp-ovl-run" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    <button type="button" role="switch" aria-checked={isOn} className={`gp-swb ${isOn ? "is-on" : ""}`} disabled={busy === s.id}
                      onClick={async () => { setBusy(s.id); await onToggle(s); setBusy(null); }} title={!s.launched_at ? "Launch it" : isOn ? "On — click to pause" : "Paused — click to switch on"}><u /></button>
                    <span><b>{!s.launched_at ? "Not launched" : isOn ? "On" : "Paused"}</b><em>{rhythm(s)}</em></span>
                  </span>
                  <span className="msp-ovl-nets">{netsOf(s).length ? netsOf(s).map((n) => <i key={n.k} title={`${n.label} · ${!n.can ? "you post it" : s.networks[n.k]?.mode === "auto" ? "publishes by itself" : "shown to you first"}`} style={{ ["--n" as string]: n.color } as CSSProperties} className={s.networks[n.k]?.mode === "auto" && n.can ? "is-auto" : ""}>{n.ico}</i>) : <em>None yet</em>}</span>
                  <span className="gp-ovl-nums msp-ovl-nums">
                    <span className={mine.some(isReview) ? "is-a" : ""}><b>{fmtN(mine.filter(isReview).length)}</b><small>To review</small></span>
                    <span><b>{fmtN(mine.filter(isNext).length)}</b><small>Coming up</small></span>
                    <span><b>{fmtN(mine.filter(recent).length)}</b><small>Published</small></span>
                  </span>
                  <span className="gp-ovl-m"><b>{next ? when(next.scheduled_at) : "—"}</b><small>{s.last_error ? <span className="msp-err">{s.last_error}</span> : s.last_plan_at ? `planned ${when(s.last_plan_at)}` : "not planned yet"}</small></span>
                  <span className="gp-ovl-act">
                    <button type="button" className={`gp-del ${arm === s.id ? "is-armed" : ""}`} title="Delete this series" aria-label="Delete this series"
                      onClick={(e) => { e.stopPropagation(); if (arm !== s.id) { setArm(s.id); window.setTimeout(() => setArm((x) => (x === s.id ? null : x)), 3500); return; } void onDelete(s); }}>
                      {I.trash}{arm === s.id && <span>Delete?</span>}
                    </button><s>{I.arrow}</s>
                  </span>
                </div>
              );
            })}
          </div>
        ) : !shown.length ? <Empty tab={tab} text={tab === "review" ? "New posts show up here when Maya plans the week." : tab === "next" ? "Approved posts wait here for their moment." : "Her posts show up here once they're out."} />
          : <PostList shown={shown} tab={tab} acts={acts} seriesName={nameOf} />}
        </div>
      </section>
    </div>
  );
}

/* ================================================================== one series: its set-up and its posts */
function SeriesPage({ w, s, posts, accs, assets, acts, onBack, onSave, onToggle, onPlan }: {
  w: GrowWorld; s: Series; posts: Post[]; accs: Acc[]; assets: Asset[]; acts: Acts; onBack: () => void;
  onSave: (s: Series, x?: Partial<Series>) => Promise<Series | null>; onToggle: (s: Series) => Promise<boolean>; onPlan: (s: Series, ask?: boolean) => Promise<void>;
}) {
  const [cfg, setCfg] = useState<Series>(s);
  const [saved, setSaved] = useState(JSON.stringify(s));
  useEffect(() => { setCfg((c) => ({ ...c, is_on: s.is_on, launched_at: s.launched_at, launched_by: s.launched_by, last_plan_at: s.last_plan_at, last_error: s.last_error })); }, [s.is_on, s.launched_at, s.last_plan_at, s.last_error]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useState<Tab>("review");
  const [open, setOpen] = useState<Net | null>((NETS.find((n) => s.networks[n.k]?.on) ?? NETS[0]).k);
  const [sec, setSec] = useState<"where" | "when" | "what" | "look" | null>(s.launched_at ? null : "where");
  const [planning, setPlanning] = useState(false);
  /* the set-up beside the posts, or the set-up on the whole page (remembered in this browser) */
  type Mode = "split" | "full" | "road";
  const [mode, setModeS] = useState<Mode>(() => { try { const v = localStorage.getItem("msp-series-mode"); return v === "full" || v === "road" ? v : "split"; } catch { return "split"; } });
  const setMode = (m: Mode) => { setModeS(m); try { localStorage.setItem("msp-series-mode", m); } catch { /* private mode */ } };
  const full = mode === "full";
  const [figuring, setFiguring] = useState(false);
  /** work the best time out on the server now (no AI): reactions to your posts, else the benchmarks */
  const figure = async () => {
    if (dirty && !(await save())) return;
    setFiguring(true);
    const { data, error } = await supabase.functions.invoke("ai-gateway", { body: { action: "pilot_best", series: s.id } });
    setFiguring(false);
    const b = (data as { best?: Best; error?: string } | null);
    if (error || !b?.best) { w.toast(b?.error ?? "Couldn't work it out now — Maya does it when she plans."); return; }
    setCfg((c) => ({ ...c, best: b.best }));
    setSaved((x) => { try { return JSON.stringify({ ...JSON.parse(x), best: b.best }); } catch { return x; } });
  };
  /** Auto improve (SQL 216): what Maya would read now, without writing posts (the AI, web search) */
  const [looking, setLooking] = useState(false);
  const look = async () => {
    if (dirty && !(await save())) return;
    if (!window.confirm(`${AGENT.name} uses the AI and web searches to read what's happening in your market now (within your company's AI allowance). Go ahead?`)) return;
    setLooking(true);
    const { data, error } = await supabase.functions.invoke("ai-gateway", { body: { action: "pilot_research", series: s.id } });
    setLooking(false);
    const r = (data as { research?: Research; error?: string } | null);
    if (error || !r?.research) { w.toast(r?.error ?? "Couldn't read it now — Maya does it before the next posts."); return; }
    setCfg((c) => ({ ...c, research: r.research }));
  };
  const set = (x: Partial<Series>) => setCfg((c) => ({ ...c, ...x }));
  const setNet = (n: Net, x: Partial<NetSet>) => setCfg((c) => ({ ...c, networks: { ...c.networks, [n]: { ...(c.networks[n] ?? {}), ...x } } }));
  const setLook = (x: Partial<Look>) => setCfg((c) => ({ ...c, look: { ...c.look, ...x } }));
  const strip = (x: Series) => JSON.stringify({ ...x, is_on: 0, launched_at: 0, launched_by: 0, last_plan_at: 0, last_error: 0, best: 0, research: 0 });
  const dirty = strip(cfg) !== strip(JSON.parse(saved));
  const save = async () => { const r = await onSave(cfg); if (r) { setSaved(JSON.stringify(r)); w.toast("Saved"); } return r; };
  const netsOn = netsOf(cfg);
  const shown = posts.filter(inTab(tab)).sort((a, b) => (tab === "done" ? String(b.published_at ?? b.scheduled_at).localeCompare(String(a.published_at ?? a.scheduled_at)) : String(a.scheduled_at).localeCompare(String(b.scheduled_at))));
  const liAccs = accs.filter((a) => a.provider === "linkedin" && (a.services ?? []).includes("linkedin"));
  const liPages = assets.filter((x) => x.kind === "linkedin_org");
  const fbPages = assets.filter((x) => x.kind === "facebook_page");
  const igAccs = assets.filter((x) => x.kind === "instagram");
  const isOn = s.is_on && !!s.launched_at;
  const run = async () => { if (dirty) { const r = await save(); if (!r) return; await onToggle(r); } else await onToggle(s); };
  /* a folding section of the set-up (a plain function, not a component, so the fields keep their focus) */
  const fold = (k: "where" | "when" | "what" | "look", ico: ReactNode, title: string, sum: ReactNode, body: ReactNode) => (
    <section className={`msp-acc is-${k} ${full || sec === k ? "is-open" : ""}`}>
      <button type="button" className="msp-acc-h" aria-expanded={full || sec === k} tabIndex={full ? -1 : 0} onClick={() => { if (!full) setSec(sec === k ? null : k); }}>
        <i>{ico}</i><span><b>{title}</b><em>{sum}</em></span><s>{I.chev}</s>
      </button>
      <div className="msp-acc-b"><div className="msp-acc-in">{body}</div></div>
    </section>
  );
  const autoN = netsOn.filter((n) => n.can && cfg.networks[n.k]?.mode === "auto").length;
  const sumWhere = netsOn.length ? <>{netsOn.map((n) => <i key={n.k} className="msp-dot" style={{ background: n.color }} title={n.label} />)}<span>{netsOn.map((n) => n.label).join(", ")}{autoN ? (autoN === 1 ? " · 1 publishes by itself" : ` · ${autoN} publish by themselves`) : " · shown to you first"}</span></> : "No network on";
  const sumWhen = rhythm(cfg);
  const sumWhat = cfg.topics?.trim() ? `${cfg.topics.trim().split(/[\n.;]/)[0].slice(0, 46)} · ${toneParse(cfg.tone).join(" + ") || "—"}` : "Tell Maya what to talk about";
  const sumLook = <><i className="msp-dot" style={{ background: cfg.look.accent ?? ACCENTS[0] }} /><span>{`${cfg.look.theme === "light" ? "Light" : cfg.look.theme === "custom" ? "Your colours" : "Dark"} · ${cfg.look.brand || w.me.company}${(cfg.look.ai ?? (cfg.look.photos ? "full" : "off")) === "brand" ? " · AI + brand" : (cfg.look.ai ?? (cfg.look.photos ? "full" : "off")) === "full" ? " · AI pictures" : ""}`}</span></>;
  const pal = palette(cfg.look);
  const ctas = ctaParse(cfg.cta);

  return (
    <div className={`mkx-page mg gp msp is-fit is-series is-${mode}`}>
      {w.bar && createPortal(
        <div className="em-tools mg-tools gp-tools msp-tools">
          <BarSeg value={mode} onChange={setMode} options={[{ value: "split", label: <>{I.split}Set-up + posts</> }, { value: "full", label: <>{I.full}Set-up only</> }, { value: "road", label: <>{I.road}Timeline</> }]} />
        </div>, w.bar)}
      <section className="gp-band is-ov msp-band msp-sband" style={stag(0)}>
        <div className="msp-sid">
          <button type="button" className="mcv-rback msp-sback" onClick={onBack} title="All the series" aria-label="All the series">{I.left}</button>
          <input className="msp-name" value={cfg.name} onChange={(e) => set({ name: e.target.value })} aria-label="Name of the series" maxLength={80} />
        </div>
        <div className="gp-kpis" role="tablist" aria-label="Posts">
          {([["review", "To review", "waiting for you"], ["next", "Coming up", "scheduled"], ["done", "Published", "so far"]] as const).map(([k, l, sub], j) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={`gp-kpi msp-kf ${tab === k && mode === "split" ? "is-lime is-on" : ""}`} style={stag(j + 1)} onClick={() => { setTab(k); if (mode !== "split") setMode("split"); }}>
              <span>{l}</span><b>{fmtN(posts.filter(inTab(k)).length)}</b><em>{sub}</em>
            </button>
          ))}
          <button type="button" className="msp-hico msp-hplan" style={stag(4)} disabled={planning || !s.launched_at} onClick={async () => { if (dirty && !(await save())) return; setPlanning(true); await onPlan(s); setPlanning(false); }}
            title={planning ? `${AGENT.name} is writing…` : s.launched_at ? `Plan now: ${AGENT.name} writes this week's free moments` : "Launch the series first"} aria-label="Plan now">
            {planning ? <span className="mg-spin" /> : I.plan}
          </button>
          {s.launched_at
            ? <button type="button" role="switch" aria-checked={isOn} className={`msp-hico msp-hrun ${isOn ? "is-on" : ""} ${s.last_error ? "is-err" : ""}`} style={stag(5)} onClick={() => void run()}
                title={s.last_error ? `Last plan failed: ${s.last_error}` : isOn ? `On: ${AGENT.name} plans each week. Click to pause` : "Paused: nothing is written. Click to turn on"} aria-label={isOn ? "On" : "Paused"}>
                {I.power}<i className="msp-hdot" />
              </button>
            : <button type="button" className="gp-go is-lime" style={stag(5)} onClick={() => void run()}><span>Launch</span><i>{I.spark}</i></button>}
        </div>
      </section>

      {mode === "road" ? <Roadmap posts={posts} /> : (
      <div className="msp-lay">
        <aside className={`gp-card msp-set ${full ? "is-full" : ""}`} style={stag(1)}>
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
            <div className="msp-wrow">
              <span className="msp-lbl">Posts a week</span>
              <span className="msp-step">
                <button type="button" onClick={() => set({ per_week: Math.max(1, cfg.per_week - 1) })} aria-label="Fewer">{I.minus}</button>
                <b>{cfg.per_week}</b>
                <button type="button" onClick={() => set({ per_week: Math.min(14, cfg.per_week + 1) })} aria-label="More">{I.plus}</button>
              </span>
            </div>
            {"timing" in cfg && (
              <div className="msp-seg msp-tseg" role="group" aria-label="When to publish">
                <button type="button" className={cfg.timing !== "best" ? "is-on" : ""} onClick={() => set({ timing: "manual" })}>{I.clock}I choose</button>
                <button type="button" className={cfg.timing === "best" ? "is-on" : ""} onClick={() => set({ timing: "best" })}>{I.spark}Best time</button>
              </div>
            )}
            {cfg.timing === "best" ? (() => {
              const on = netsOf(cfg).map((n) => n.k);
              const b = cfg.best && cfg.best.days?.length ? cfg.best : benchBest(on.length ? on : ["linkedin"], cfg.per_week);
              const fresh = !!cfg.best?.at;
              const place = b.country ? (new Intl.DisplayNames(["en"], { type: "region" }).of(b.country) ?? b.country) : null;
              return (
                <div className="msp-best">
                  <div className="msp-best-days">{DAYS.map((d, i) => {
                    const pick = b.days.includes(i + 1), p = b.conf?.days?.[String(i + 1)];
                    return <span key={d} className={pick ? "is-on" : ""} title={pick && p != null ? `${p} % sure it's among the best days` : undefined}>{d}{pick && p != null && <small>{`${p}%`}</small>}</span>;
                  })}</div>
                  <div className="msp-best-l">
                    {(on.length ? on : (["linkedin"] as Net[])).map((k) => {
                      const N = NET[k], h = b.hours[k] ?? BENCH[k].hour, n = b.samples?.[k] ?? 0, p = b.conf?.hours?.[k];
                      return (
                        <div key={k} className="msp-best-r" style={{ ["--n" as string]: N.color } as CSSProperties}>
                          <i>{N.ico}</i><b>{N.label}</b>
                          <em>{n ? `${fmtN(n)} post${n === 1 ? "" : "s"} measured${b.rated?.[k] ? " · per impression" : " · reactions"}` : (k === "x" || k === "tiktok") ? "benchmark · posted by hand" : "benchmark · nothing measured yet"}</em>
                          {p != null && k !== "x" && k !== "tiktok" && <s className={p >= 60 ? "is-hi" : p >= 35 ? "is-mid" : ""} title="How sure Maya is that this is the best hour">{`${p}% sure`}</s>}
                          <u>{hourText(h)}</u>
                        </div>
                      );
                    })}
                  </div>
                  <p className="msp-best-why">
                    {I.spark}
                    <span>
                      {b.basis === "yours" ? `${AGENT.name} plans from your own posts: each one measured at 48 h, against the others of its series.`
                        : b.basis === "learning" || b.basis === "mixed" ? `Learning: B2B benchmarks adjusted by each post measured at 48 h. ${AGENT.name} mostly posts at the best moment and sometimes tries another, to keep learning.`
                        : `B2B benchmarks to start with. From the first post measured at 48 h, ${AGENT.name} adjusts them and sometimes tries another moment, to learn what works for you.`}
                      <em>{`Times for ${place ?? "Spain"} (${b.tz ?? "Europe/Madrid"})${b.tz_source === "instagram" ? " · where your Instagram followers are" : b.tz_source === "crm" ? " · where most of your CRM companies are" : ""}${fresh ? ` · ${new Date(cfg.best!.at!).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}`}</em>
                    </span>
                    <button type="button" onClick={() => void figure()} disabled={figuring} title="Work it out again now">{figuring ? <span className="mg-spin" /> : I.loop}</button>
                  </p>
                </div>
              );
            })() : (
              <>
                <div className="msp-days">{DAYS.map((d, i) => {
                  const on = cfg.days.includes(i + 1);
                  return <button key={d} type="button" className={on ? "is-on" : ""} aria-pressed={on} onClick={() => set({ days: on ? cfg.days.filter((x) => x !== i + 1) : [...cfg.days, i + 1].sort() })}>{d}</button>;
                })}</div>
                <label className="msp-f is-row"><span>At</span><Select value={String(cfg.hour)} onChange={(v) => set({ hour: Number(v) })} aria-label="Hour" options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourText(h) }))} /></label>
              </>
            )}
          </>)}
          {fold("what", I.chat, "What", sumWhat, <>
            <label className="msp-f"><span>What to talk about</span>
              <AutoText value={cfg.topics ?? ""} onChange={(v) => set({ topics: v })} max={1500} placeholder="e.g. Group closing in days, intercompany, reporting for CFOs; our clients' stories; tips for finance teams" /></label>
            {"auto_improve" in cfg && (
              <div className={`msp-ai ${cfg.auto_improve ? "is-on" : ""}`}>
                <div className="msp-ai-h">
                  <i>{I.spark}</i>
                  <span><b>Auto improve</b>
                    <em>{cfg.auto_improve
                      ? `Before each post ${AGENT.name} reads what's happening in your market, what works for others and how your posts did. Your topics stay the direction.`
                      : `Only your topics. On: before each post ${AGENT.name} researches your market's news, what works for others and her own results, and improves by herself.`}</em></span>
                  <button type="button" role="switch" aria-checked={!!cfg.auto_improve} aria-label="Auto improve" className={`gp-swb ${cfg.auto_improve ? "is-on" : ""}`} onClick={() => set({ auto_improve: !cfg.auto_improve })}><u /></button>
                </div>
                {cfg.auto_improve && <ResearchView r={cfg.research ?? null} busy={looking} onLook={() => void look()} />}
              </div>
            )}
            <div className="msp-f">
              <span>Tone <small className="msp-fh">one or several, in order of priority</small></span>
              <TonePick value={toneParse(cfg.tone)} onChange={(l) => set({ tone: ctaJoin(l) })} />
            </div>
            <div className="msp-two">
              <label className="msp-f"><span>Language</span><Select value={cfg.lang} onChange={(v) => set({ lang: v })} options={LANGS} aria-label="Language" /></label>
              <label className="msp-f"><span>Link to share</span><input value={cfg.link_url ?? ""} onChange={(e) => set({ link_url: e.target.value })} placeholder="https://…" /></label>
            </div>
            <div className="msp-f">
              <span>What people should do <small className="msp-fh">up to 3, in order of priority</small></span>
              <CtaPick value={ctas} onChange={(l) => set({ cta: ctaJoin(l) })} />
            </div>
          </>)}
          {fold("look", I.brush, "Look", sumLook, <>
            <div className="msp-look">
              <div className="msp-seg" role="group" aria-label="Background">
                <button type="button" className={!cfg.look.theme || cfg.look.theme === "dark" ? "is-on" : ""} onClick={() => setLook({ theme: "dark" })}>Dark</button>
                <button type="button" className={cfg.look.theme === "light" ? "is-on" : ""} onClick={() => setLook({ theme: "light" })}>Light</button>
                <button type="button" className={cfg.look.theme === "custom" ? "is-on" : ""} onClick={() => setLook({ theme: "custom", bg: cfg.look.bg ?? pal.bg, bg2: cfg.look.bg2 ?? pal.bg2, ink: cfg.look.ink ?? pal.ink })}>Your colours</button>
              </div>
            </div>
            <div className="msp-cols">
              <span className="msp-cl">Accent</span>
              <span className="msp-sw8">
                {ACCENTS.map((c) => <button key={c} type="button" className={cfg.look.accent === c ? "is-on" : ""} style={{ background: c }} onClick={() => setLook({ accent: c, accentInk: inkOn(c) })} aria-label={c} title={c} />)}
                <ColorPick value={pal.acc} on={!ACCENTS.includes(cfg.look.accent ?? ACCENTS[0])} onChange={(c) => setLook({ accent: c, accentInk: inkOn(c) })} label="Your own accent" />
              </span>
            </div>
            {cfg.look.theme === "custom" && (
              <div className="msp-cust">
                <ColorField label="Background" value={pal.bg} onChange={(c) => setLook({ bg: c })} />
                <ColorField label="Second tone" value={pal.bg2} onChange={(c) => setLook({ bg2: c })} />
                <ColorField label="Text" value={pal.ink} onChange={(c) => setLook({ ink: c })} />
              </div>
            )}
            <div className={`msp-prev is-${cfg.look.theme === "light" ? "light" : "dark"}`} style={{ ["--a" as string]: pal.acc, ["--ai" as string]: pal.accInk, ["--bg" as string]: pal.bg, ["--bg2" as string]: pal.bg2, ["--ink" as string]: pal.ink } as CSSProperties} aria-hidden="true">
              <small>{(cfg.topics || "Your topic").split(/[,.;\n]/)[0].slice(0, 22)}</small><b>{`${AGENT.name} draws a picture like this for each post`}</b><em>{cfg.look.brand || w.me.company}</em>
            </div>
            <div className="msp-two">
              <label className="msp-f"><span>Name on the pictures</span><input value={cfg.look.brand ?? ""} onChange={(e) => setLook({ brand: e.target.value })} placeholder={w.me.company} /></label>
              <label className="msp-f"><span>Website on them</span><input value={cfg.look.site ?? ""} onChange={(e) => setLook({ site: e.target.value })} placeholder="yourcompany.com" /></label>
            </div>
            <AiLook look={cfg.look} setLook={setLook} />
          </>)}
          <div className={`msp-save ${dirty ? "is-on" : ""}`} aria-hidden={!dirty}>
            <span>Unsaved changes</span>
            <button type="button" className="msp-undo" tabIndex={dirty ? 0 : -1} onClick={() => { try { setCfg({ ...JSON.parse(saved), is_on: s.is_on, launched_at: s.launched_at }); } catch { /* as it is */ } }}>Undo</button>
            <button type="button" className="msp-ok" tabIndex={dirty ? 0 : -1} onClick={() => void save()}>{I.check}Save</button>
          </div>
        </aside>

        {!full && (
          <main className="gp-card msp-q" style={stag(2)}>
          {!shown.length ? <Empty tab={tab} text={!s.launched_at ? `Set the series up on the left and launch it: ${AGENT.name} writes its posts and draws their pictures.` : tab === "review" ? "New posts show up here when she plans the week." : tab === "next" ? "Approved posts wait here for their moment." : "Her posts show up here once they're out."} />
            : <Cards shown={shown} tab={tab} acts={acts} />}
          </main>
        )}
      </div>
      )}
    </div>
  );
}

/** Auto improve (SQL 216): what Maya read before the last posts — your market's news, what works for others, what your posts teach, what's next */
function ResearchView({ r, busy, onLook }: { r: Research | null; busy: boolean; onLook: () => void }) {
  const when = r ? new Date(r.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  const host = (u: string | null) => { try { return u ? new URL(u).hostname.replace(/^www\./, "") : ""; } catch { return ""; } };
  return (
    <div className="msp-ai-b">
      <p className="msp-ai-meta">
        <span>{r ? `Last read ${when}${r.web ? ` · ${r.searches} searches` : " · without web search (your posts only)"}` : `Nothing read yet — ${AGENT.name} does it before the next posts.`}
          <small>Planned two days ahead at most, so what she read is fresh for every post.</small></span>
        <button type="button" onClick={onLook} disabled={busy}>{busy ? <span className="mg-spin" /> : I.loop}{busy ? "Reading…" : "Look now"}</button>
      </p>
      {r && (
        <div className="msp-ai-g">
          <section><h5>In your market</h5>
            {r.news.length ? r.news.slice(0, 5).map((n, i) => (
              <a key={i} className="msp-ai-n" href={n.url ?? undefined} target="_blank" rel="noreferrer" style={{ animationDelay: `${i * 0.05}s` }}>
                <b>{n.title}</b><em>{n.why}</em><small>{[host(n.url), n.date].filter(Boolean).join(" · ")}</small></a>
            )) : <p className="msp-ai-none">Nothing new found.</p>}
          </section>
          <section><h5>Working for others</h5>
            {r.working.length ? r.working.slice(0, 4).map((x, i) => (
              <p key={i} className="msp-ai-w"><b>{x.what}</b>{x.who && <em>{x.who}</em>}</p>
            )) : <p className="msp-ai-none">Nothing clear yet.</p>}
            <h5>From your posts</h5>
            {r.lessons.length ? r.lessons.map((x, i) => <p key={i} className="msp-ai-w"><b>{x}</b></p>)
              : <p className="msp-ai-none">{`Too few measured yet (${r.own?.n ?? 0}) — she learns from each one at 48 h.`}</p>}
          </section>
          {r.angles.length > 0 && (
            <section className="is-wide"><h5>Next posts</h5>
              <ol>{r.angles.slice(0, 6).map((a, i) => <li key={i}><b>{a.topic}</b><em>{a.angle}</em></li>)}</ol>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
