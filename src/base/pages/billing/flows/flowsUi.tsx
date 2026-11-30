/* =====================================================================
   BASE · Billing › Workflows — small shared pieces (icons, marks, chips,
   the blueprint thumbnail) used by the page and its guided editors.
   ===================================================================== */
import { useState, type ReactElement } from "react";
import type { MailAcct } from "../../../../components/api/marketingHub";
import ClientLogo from "../ClientLogo";
import { fmtDate } from "../billingApi";
import { MAIL_VARS, type Entity, type FlowTrigger, type PdfDesign } from "./flowsApi";
import { picSrc } from "./gallery";

export const Ico = ({ d, s = 16 }: { d: string; s?: number }) => (
  <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
export const I = {
  flow: "M5 3v6M5 15v6M5 9a3 3 0 0 0 3 3h8a3 3 0 0 1 3 3v6M19 3v6",
  doc: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5",
  building: "M3 21h18M5 21V7l7-4 7 4v14M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1",
  plus: "M12 5v14M5 12h14",
  cal: "M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  send: "M22 2 11 13M22 2l-7 20-4-9-9-4z",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
  alert: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6",
  up: "M18 15l-6-6-6 6", down: "M6 9l6 6 6-6", right: "M9 18l6-6-6-6",
  eye: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  play: "M5 3l14 9-14 9z", trash: "M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6",
  star: "M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z",
  check: "M20 6 9 17l-5-5", x: "M18 6 6 18M6 6l12 12", download: "M12 3v12M7 10l5 5 5-5M5 21h14",
  left: "M15 18l-6-6 6-6", edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z", pin: "M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  card: "M2 6h20v12H2zM2 10h20M6 15h4", brush: "M9.1 14.9a3 3 0 0 0-4.2 0C3.7 16 4 18.5 2 20c3 .9 6.3.6 7.6-.9a3 3 0 0 0-.5-4.2zM9 15l11.6-11.6a1.4 1.4 0 0 0-2-2L7 13",
  spark: "M12 3l1.8 4.6L18.5 9l-4.7 1.6L12 15l-1.8-4.4L5.5 9l4.7-1.4z", info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z",
  text: "M4 6h16M4 12h10M4 18h7", layout: "M3 3h18v18H3zM3 9h18M9 21V9",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16", image: "M3 3h18v18H3zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21",
};
export const TRIG_ICON: Record<FlowTrigger, string> = { billing_day: I.cal, issued: I.send, before_due: I.bell, overdue: I.alert };
export const TRIG_HINT: Record<FlowTrigger, string> = {
  billing_day: "The invoices the monthly cutoff makes go out to each client",
  issued: "Any invoice, by hand or automatic, once it's marked sent",
  before_due: "A friendly reminder while it's still unpaid",
  overdue: "A reminder when the due date has passed and it isn't paid",
};
export const ACCENTS = ["#0a6f4d", "#12a374", "#1f6feb", "#2f4bd8", "#6d3bd8", "#b42363", "#d9480f", "#0f172a"];
export const ago = (s: string | null) => {
  if (!s) return "never";
  const m = Math.round((Date.now() - new Date(s).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : fmtDate(s.slice(0, 10));
};
export const acctLabel = (a: MailAcct) => `${a.email}${a.kind === "ionos" ? " · SMTP" : a.kind === "gmail" ? " · Gmail" : " · Outlook"}`;

export function EntMark({ e, big }: { e: Pick<Entity, "name" | "legal_name" | "logo_url" | "website" | "color">; big?: boolean }) {
  const [bad, setBad] = useState(false);
  const n = e.name || e.legal_name || "?";
  if (e.logo_url && !bad) return <span className={`bf-em ${big ? "is-big" : ""} has-img`}><img src={e.logo_url} alt="" onError={() => setBad(true)} /></span>;
  if (e.website) return <span className={`bf-em ${big ? "is-big" : ""} is-site`}><ClientLogo name={n} website={e.website} size={big ? 40 : 20} /></span>;
  return <span className={`bf-em ${big ? "is-big" : ""}`} style={{ background: e.color || "#0a6f4d" }}>{n.trim()[0]?.toUpperCase() ?? "?"}</span>;
}

/** {{fields}} as chips. */
export function Vars({ t }: { t: string }) {
  const parts = String(t ?? "").split(/(\{\{\s*[a-z_]+\s*\}\})/gi);
  return <>{parts.map((p, i) => { const k = /^\{\{\s*([a-z_]+)\s*\}\}$/i.exec(p)?.[1]?.toLowerCase(); const v = k && MAIL_VARS.find((m) => m.key === k); return v ? <span key={i} className="bf-var">{v.label}</span> : p.split("\n").map((x, j) => <span key={`${i}.${j}`}>{j > 0 && <br />}{x}</span>); })}</>;
}

/** A colour darker (k < 0) or lighter (k > 0): the deep tone when a blueprint sets none. */
export const shadeHex = (hex: string, k: number) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return hex;
  const n = parseInt(m[1], 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
};
/** Light enough for dark text on it. */
export const lightHex = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return false;
  const n = parseInt(m[1], 16); return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 >= 0.58;
};
/** BASE 2026-11-30 · a blueprint in miniature, drawn from its settings (layout, banner, band, key figures, table head, total). */
export function BpThumb({ d, ent }: { d: PdfDesign; ent: Entity | null }) {
  const ac = d.accent || "#0a6f4d", deep = d.dark || shadeHex(ac, -0.62), hi = d.accent2 || "", ink = "#14201b";
  const lay = d.layout, hero = picSrc(d.header_image), logo = d.show_logo !== false ? d.logo_image || ent?.logo_url || "" : "";
  const band = lay === "band", fill = d.band_fill === "dark" ? deep : ac;
  const sum = d.summary && d.summary !== "auto" ? d.summary : band ? "strip" : "dates";
  const th = d.table_head && d.table_head !== "auto" ? d.table_head : band ? "tint" : "line";
  const hh = hero ? (band ? 30 : 18) : band ? 28 : 0;
  const top = band ? hh + 7 : hero ? hh + 7 : 9;
  const logoBox = (x: number, y: number, w: number, h: number, card: boolean) => (
    <g>{card && <rect x={x - 2} y={y - 1.5} width={w + 4} height={h + 3} rx="2" fill="#fff" />}{logo ? <image href={logo} x={x} y={y} width={w} height={h} preserveAspectRatio="xMaxYMid meet" /> : <rect x={x + w - 14} y={y + h / 2 - 2} width="14" height="4" rx="1" fill={card ? "#d9dfdc" : "#e3e8e5"} />}</g>
  );
  let y = top + (band ? 0 : 15);
  const rows: ReactElement[] = [];
  // the parties
  rows.push(<g key="p"><rect x="8" y={y} width="24" height="2" rx="1" fill="#c9d1cd" /><rect x="8" y={y + 4} width="30" height="1.6" rx=".8" fill="#e6ebe8" /><rect x="8" y={y + 7} width="22" height="1.6" rx=".8" fill="#e6ebe8" />
    <rect x={band ? 54 : 70} y={y} width="20" height="2" rx="1" fill="#c9d1cd" /><rect x={band ? 54 : 70} y={y + 4} width="22" height="1.6" rx=".8" fill="#e6ebe8" /></g>);
  y += 13;
  if (sum === "strip") { rows.push(<rect key="s" x="8" y={y} width="84" height="7" rx="1" fill="#f1f4f2" />); y += 11; }
  if (sum === "cards") {
    const n = 4, g = 2, w = (84 - g * (n - 1)) / n;
    rows.push(<g key="c">{Array.from({ length: n }, (_, i) => <rect key={i} x={8 + i * (w + g)} y={y} width={w} height="9" rx="2" fill={i === n - 1 ? hi || ac : shadeHex(ac, 0.93)} />)}</g>);
    y += 13;
  }
  // the table
  if (th === "solid") rows.push(<rect key="h" x="8" y={y} width="84" height="5" rx="1.6" fill={deep} />);
  else if (th === "tint") rows.push(<rect key="h" x="8" y={y} width="84" height="5" fill={ac} opacity=".13" />);
  else rows.push(<rect key="h" x="8" y={y + 4} width="84" height={lay === "minimal" ? 0.5 : 0.9} fill={lay === "minimal" ? ink : ac} />);
  y += 8;
  for (let i = 0; i < 3; i++) { rows.push(<g key={`r${i}`}><rect x="8" y={y} width={[40, 28, 34][i]} height="1.8" rx=".9" fill="#dfe4e1" /><rect x="80" y={y} width="12" height="1.8" rx=".9" fill="#cdd4d0" /></g>); y += 5; }
  y += 3;
  rows.push(<g key="t"><rect x="62" y={y} width="16" height="1.5" rx=".75" fill="#e3e8e5" /><rect x="62" y={y + 3.5} width="12" height="1.5" rx=".75" fill="#e3e8e5" /></g>);
  if (d.pay_style !== "text") rows.push(<g key="pay"><rect x="8" y={y - 1} width="40" height="15" rx="2.5" fill={shadeHex(ac, 0.92)} /><rect x="8" y={y + 1} width="1" height="11" fill={ac} /><rect x="12" y={y + 2.5} width="12" height="1.4" rx=".7" fill={ac} /><rect x="12" y={y + 6} width="28" height="1.8" rx=".9" fill="#9aa6a0" /><rect x="12" y={y + 9.5} width="20" height="1.6" rx=".8" fill="#cdd4d0" /></g>);
  y += 8;
  rows.push(d.total_style === "pill"
    ? <g key="T"><rect x="58" y={y} width="34" height="7" rx="2.2" fill={deep} /><rect x="76" y={y + 2.4} width="13" height="2.2" rx="1.1" fill={hi || "#fff"} /></g>
    : <rect key="T" x="70" y={y} width="22" height="3.2" rx="1" fill={lay === "minimal" ? ink : ac} />);
  return (
    <span className={`bf-thumb is-${lay}`} style={{ ["--ac" as string]: ac }}>
      <span className="bf-thumb-pg is-svg">
        <svg viewBox="0 0 100 141" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
          <rect width="100" height="141" fill="#fff" />
          {hero && <image href={hero} x="0" y="0" width="100" height={hh} preserveAspectRatio="xMidYMid slice" />}
          {!hero && band && <rect x="0" y="0" width="100" height={hh} fill={fill} />}
          {!hero && band && d.decor === "circle" && <><circle cx="90" cy="2" r="27" fill="#fff" opacity=".08" />{hi && <circle cx="93" cy={hh - 4} r="1.6" fill={hi} />}</>}
          {band ? <>
            <rect x="8" y={hh / 2 - 4} width="30" height="5" rx="1" fill={(hero ? d.header_tone === "light" : lightHex(fill)) ? ink : "#fff"} opacity=".95" />
            <rect x="8" y={hh / 2 + 3} width="18" height="2" rx="1" fill={hi && !hero ? hi : "#fff"} opacity=".8" />
            {logoBox(66, hh / 2 - 4.5, 26, 9, true)}
          </> : <>
            {hero && logoBox(66, hh - 4.5, 26, 9, true)}
            {lay === "minimal"
              ? <><rect x="8" y={top} width="18" height="3" rx=".8" fill={ink} /><rect x="8" y={top + 5} width="6" height=".8" fill={ac} /></>
              : <rect x="8" y={top} width="30" height="5.5" rx="1" fill={ac} />}
            <rect x="8" y={top + (lay === "minimal" ? 8 : 8)} width="14" height="1.8" rx=".9" fill="#cdd4d0" />
            {!hero && logoBox(66, top - 1, 26, 9, false)}
            {sum === "dates" && <><rect x="70" y={top + 15} width="12" height="1.6" rx=".8" fill="#cdd4d0" /><rect x="70" y={top + 19} width="16" height="2" rx="1" fill="#9aa6a0" /></>}
          </>}
          {rows}
          {lay === "classic" && <rect x="0" y="139" width="100" height="2" fill={hi || ac} />}
          {band && hi && <rect x="0" y="139.5" width="100" height="1.5" fill={hi} />}
        </svg>
      </span>
    </span>
  );
}
