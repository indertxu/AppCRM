/* =====================================================================
   Maya's pages, one header (Base, 2026-12-16): inside a campaign, a search or a message campaign, the page's header
   carries what you're in — its tile, its name (editable where it can be), how it is (a coloured dot: on, paused, off,
   a draft, working) and on / off — and the page's own buttons (Save, New…) after it. The way back stays at the top of
   the left rail (MayaBack). Used by Maya › Campaigns, Find people and Messages; CSS .mx-* in MkGrow.css.
   ===================================================================== */
import type { KeyboardEvent, ReactNode } from "react";
import "./MayaLight.css";

export type HeadTone = "on" | "off" | "paused" | "draft" | "busy" | "warn";
export interface HeadToggle { on: boolean; label: string; onClick: () => void; disabled?: boolean; busy?: boolean; title?: string }

export function MayaHead({ ico, name, onName, onNameBlur, onNameKey, placeholder = "Name", tone, status, sub, extra, toggle, actions }: {
  ico: ReactNode;
  name: string;
  /** given: the name can be changed here */
  onName?: (v: string) => void;
  onNameBlur?: () => void;
  onNameKey?: (e: KeyboardEvent<HTMLInputElement>) => void;
  placeholder?: string;
  tone: HeadTone;
  status: string;
  sub?: ReactNode;
  extra?: ReactNode;
  toggle?: HeadToggle | null;
  actions?: ReactNode;
}) {
  return (
    <div className="em-tools mkg-tools gp-tools mx-head">
      <div className={`mx-ent is-${tone}`}>
        <i className="mx-ent-ico">{ico}</i>
        <span className="mx-ent-t">
          {onName
            ? <input className="mx-ent-name" value={name} onChange={(e) => onName(e.target.value)} onBlur={onNameBlur} onKeyDown={onNameKey} maxLength={80} placeholder={placeholder} aria-label={placeholder} size={Math.max(8, Math.min(34, name.length + 1))} />
            : <b className="mx-ent-name">{name}</b>}
          <em>{tone === "busy" ? <i className="mkg-spin is-sm" /> : <s className="mx-dot" />}<span>{status}</span>{sub ? <><u>·</u><span className="mx-ent-sub">{sub}</span></> : null}</em>
        </span>
        {extra ? <span className="mx-ent-x">{extra}</span> : null}
      </div>
      {toggle && (
        <button type="button" role="switch" aria-checked={toggle.on} className={`mx-sw ${toggle.on ? "is-on" : ""}`} onClick={toggle.onClick} disabled={toggle.disabled} title={toggle.title}>
          <span className="mx-sw-t">{toggle.busy ? <i className="mkg-spin is-sm" /> : <u />}</span>
          <b>{toggle.label}</b>
        </button>
      )}
      {actions ? <span className="mx-acts">{actions}</span> : null}
    </div>
  );
}

/** the way back, at the top of the left rail */
export function MayaBack({ label, onClick, ico }: { label: string; onClick: () => void; ico: ReactNode }) {
  return <button type="button" className="mx-rback" onClick={onClick}><i>{ico}</i><span>{label}</span></button>;
}
