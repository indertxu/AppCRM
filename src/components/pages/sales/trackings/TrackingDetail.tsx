/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type DragEvent as RDragEvent } from "react";
import { useNavigate } from "react-router-dom";
import { createPortal } from "react-dom";
import DatePicker from "../../../framework/DatePicker";
import TimePicker from "../../../framework/TimePicker";
import Select from "../../../framework/Select";
import { loadProposalTemplateFor, renderProposal, downloadBlob, listProposalDecks, loadProposalDeckFile, deckSlidesFor, replaceProposalDeckFile, type ProposalDeckRow } from "./proposalApi";
import { parseDeck, fillDeck, loadDeckPreview, resolveTokens, deckNumbering, slideRef, isKnownToken, DECK_TOKENS, TOKEN_RE, tokensIn, openDeckEditor, editDeck, type ProposalData, type DeckInfo, type PvDeck, type DeckContext, type DeckEditOp, type DeckEditSession, type EditShape } from "./proposalGen";
import { SlidePreview, SlideCanvas, ShapePanel, InlineText, FieldPicker, LayerList, textLookOf, pendingOf, type CanvasView, type Box } from "../../settings/ProposalTemplateEditor";
import { useAuth } from "../../../api/authContext";
import MentionInput, { type MentionPerson, MentionText, mentionsToPlain, registerMentionNames } from "../../../framework/MentionInput";
import "../../../framework/MentionInput.css";
import "./DealModern.css";
import { outlookStatus } from "../../../api/outlookSync";
import { canGoogleMeet } from "../../../api/calendarPush";

// Convert serialized mentions "@[Name](id)" into plain "@Name".
/** Teams (an Outlook link) and Google Meet (a Google Calendar link) are the online kinds; `short` fits the four-way switch. */
const MEETING_KINDS: { value: MeetingKind; label: string; short: string; icon: JSX.Element }[] = [
  { value: "teams", label: "Teams", short: "Teams", icon: (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="6" width="13" height="12" rx="2"/><path d="M15 10l7-4v12l-7-4"/></svg>) },
  { value: "meet", label: "Google Meet", short: "Meet", icon: (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M15 10.5L21 7v10l-6-3.5"/><circle cx="9" cy="12" r="2.2"/></svg>) },
  { value: "phone", label: "Call", short: "Call", icon: (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.2a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>) },
  { value: "in_person", label: "In person", short: "In person", icon: (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9"/></svg>) },
];
/**
 * Which calendars you have connected: Outlook (Teams links) and Google with Calendar on (Meet links).
 * Asked once a minute at most and shared by every meeting on the page; null while it's being asked.
 */
type CalConn = { outlook: boolean; google: boolean };
let calConnAsk: { at: number; p: Promise<CalConn> } | null = null;
function useCalConn(): CalConn | null {
  const [c, setC] = useState<CalConn | null>(null);
  useEffect(() => {
    let on = true;
    if (!calConnAsk || Date.now() - calConnAsk.at > 60_000) {
      calConnAsk = {
        at: Date.now(),
        p: Promise.all([outlookStatus().catch(() => false), canGoogleMeet().catch(() => false)]).then(([outlook, google]) => ({ outlook, google })),
      };
    }
    calConnAsk.p.then((v) => { if (on) setC(v); });
    return () => { on = false; };
  }, []);
  return c;
}
/** Why a kind can't be picked (its calendar isn't connected), or null. */
const kindBlocked = (k: MeetingKind, c: CalConn | null) =>
  !c ? null
  : k === "teams" && !c.outlook ? "Teams links come from Outlook — connect it in Settings › Interface"
  : k === "meet" && !c.google ? "Meet links come from Google Calendar — connect a Google account with Calendar on in Settings › Integrations"
  : null;

const cleanMentionsFn = (t: string) => mentionsToPlain(t);
import { supabase } from "../../../api/supabase";
import { clientContractOptions, groupContracts } from "../../clients/contractGroups";
import HandoffClientForm, { ContractPanel, type ContractPanelLine, type ContractDefaults, type SignedFile } from "./HandoffClientForm";
import HandoffConfirmServices, { HxPrompt, destFolder, type ConfirmService, type ConfirmProduct, type ConfirmClient, type HandoffExtras, type HandoffDoc, type HandoffPackage } from "./HandoffConfirmServices";
import TrackingFiles, { LineDocs, loadAllTrackingFiles, uploadTrackingFile, openTrackingFile, readTrackingFileBytes, FileIcon, kindOf } from "./TrackingFiles";
import { DocStudio } from "./TrackingFiles";
import TrackingFieldsPanel, { FoldPanel, FoldOpen, FOLD_ICON } from "../extras/TrackingFieldsPanel";
import { HomeBoard, compactAll, pushDown, flowShown, firstFit, newId, COLS, GAP, type BoardItem, type BoardKit } from "../../homepage/HomePage";
import ActionsMenu, { type ActionItem } from "../../../framework/ActionsMenu";
import HandoverConfirm from "./HandoverConfirm";
import { CompanyLogo } from "../../companies/CompaniesPage";
import { billToRow, type BillTo } from "./BillToPicker";
import { planHandover, performHandover, rolesFor, resolveDealRole, saveDealRoles, orderPhases, type SalesRole, type HandoverPlan } from "../extras/salesRolesApi";
import DealRolePicker from "../extras/DealRolePicker";
import type { TrackingField } from "../extras/trackingFieldsApi";
import LineCalcModal from "../../../framework/LineCalcModal";
import ContractModal from "../extras/ContractModal";
import { ContractTrack, graceLabel } from "../extras/ContractPlan";
import { loadDealContracts, loadContractTemplates, contractFromTemplate, contractFigures, itemFigure, termLabel, PAY_LABEL, type DealContract, type ContractTemplate } from "../extras/contractsApi";
import { loadRoles } from "../../settings/blueprintsApi";
import { roleNameOf, type ClientRole } from "../../clients/clientsTypes";
import { useBackToClose } from "../../../framework/useBackToClose";
import { loadPipeline, listPipelines, type Phase, type Pipeline } from "../../settings/pipelineApi";
import { myProfile, isSalesLead, loadPrefs, savePref } from "../../companies/companiesApi";
import { loadServices, calcBreakdown, discountOf, BASE_KEY, type Service, type Calculator, type CalcDiscount } from "../../settings/catalogApi";
import type { Company, Contact } from "../../companies/companiesApi";
import type { Product } from "../../settings/catalogApi";
import type { Employee } from "../sales/SalesPage";
import { useInactiveIds } from "../../../framework/peopleStatus";
import { TaskPanel, TaskWorkspace, TemplatePicker, FlagIcon, PRIORITY_LABEL, STATUS_LABEL } from "../../homepage/shared/HomeTodo";
import {
  setTrackingPhase, setTrackingStatus, deleteTracking, setDealCloseProb, setDealCloseDate, setDealClosedOn,
  setLossReason, listLossReasons, addLossReason, updateLossReason, deleteLossReason, type LossReason,
  loadNotes, addNote, updateNote, deleteNote,
  loadTasks, addTask, toggleTask, updateTask, deleteTask, canDeleteTask,
  loadMeetings, addMeeting, updateMeeting, deleteMeeting, syncMeetingToOutlook, MEETING_OUTLOOK_EVENT, setDealName,
  syncDeletedMeetingsFromOutlook,
  loadPhaseEvents, stampPhaseEntry, clearPhaseEventsAfter, setPhaseEntryDate, fillPhaseEntries,
  loadPotentialServices, addPotentialService, updatePotentialServiceTerm, deletePotentialService,
  loadBlueprintsForServices, billableQty, type PhaseBlueprint,
  loadTrackingEmployees, setTrackingEmployees, loadTrackingOwner, setTrackingOwner,
  loadTrackingProducts, addTrackingProduct, updateTrackingProduct, removeTrackingProduct,
  setLineVersionActive, addProductVersion, addServiceVersion,
  lineTotal, lineBreakdown, unitBreakdown,
  createHandoffs, loadTrackingHandoffs, clientExistsForCompany, loadOurPeople, buildClientPrefill, buildAttachPrefill, hasClientProductsForTracking, listCatalogProducts, saveClientProducts, syncNewContactsToCompany, loadClientIndex, matchClient, adoptClient, loadTrackingContactIds, setTrackingContacts, type Handoff,
  loadAssignees, addAssignee, removeAssignee,
  trackingPct,
  TASK_PRIORITIES, loadTaskTemplates, fromTemplate, type TaskPriority, type TaskKind, type MyTask, type TaskTemplate, type TaskStep,
  type Tracking, type TrackNote, type TrackTask, type TrackMeeting, type MeetingKind, type PhaseEvent, type PotentialService, type Assignee,
  type TrackingProduct, type TermPatch, type RevenueLineFields,
  useRevenueMode, useRevenueGross, lineRevenue, REVENUE_MODES, catalogYears, catalogIncrements, loadDealContract, saveDealContract, applyContractToClientProducts, incrementsToSchedule, type ContractTerms, type RevenueMode,
  listDealProposals, saveDealProposal, deleteDealProposal, setMainProposal, saveProposalDoc, type DealProposal, type ProposalLine, type ProposalDoc,
} from "../sales/salesApi";

import { NumInput } from "../../../framework/NumInput";

import { PicOr } from "../../../framework/avatars";
import { appLocale } from "../../../framework/i18n/i18n";
/**
 * Discount for one row of a line. Defined at module level: nesting it inside
 * the modal made React remount the input on every keystroke, which is why the
 * field lost focus after a single character.
 */

/**
 * One revenue line: the numbers, a receipt you can expand, and a calculator
 * button that opens everything that decides those numbers.
 */
/** One short line under each option of the Calculator figure's menu. */
const REV_HINT: Record<RevenueMode, string> = {
  product_year1: "First contract year · no services",
  product_term: "Every contract year · no services",
  all_year1: "First year + one-off services",
  all_term: "Whole contract + services",
};

/** A number that rolls to its new value (eased), formatted on every frame. */
function RollNum({ value, fmt }: { value: number; fmt: (n: number) => string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  const raf = useRef(0);
  useEffect(() => {
    const a = from.current, b = value;
    if (a === b) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { from.current = b; setShown(b); return; }
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 560);
      const v = k < 1 ? a + (b - a) * (1 - Math.pow(1 - k, 3)) : b;
      from.current = v; setShown(v);
      if (k < 1) raf.current = requestAnimationFrame(step);
    };
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [value]);
  return <>{fmt(shown === value ? value : Math.round(shown))}</>;
}

/** A figure you click to choose what it shows: a small menu of the options, each with its own amount. */
function FigurePick({ value, caption, options, onPick, money, className = "", title, size = "lg", trigger, footer }: {
  value: number;
  /** Line under / beside the figure; leave it out for a bare figure (a caret shows on hover). */
  caption?: ReactNode;
  options: { key: string; label: string; hint?: string; amount: number; on: boolean; badge?: ReactNode }[];
  onPick: (key: string) => void;
  money: (n: number) => string;
  className?: string;
  title?: string;
  size?: "lg" | "sm";
  /** Its own button instead of the figure (gets the toggle). */
  trigger?: (toggle: () => void, open: boolean) => ReactNode;
  /** Extra lines under the choices (figures to read, not to pick). */
  footer?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key, true); };
  }, [open]);
  const max = Math.max(1, ...options.map((o) => Math.abs(o.amount)));
  return (
    <div ref={wrap} className={`sl-fig is-${size} ${open ? "is-open" : ""} ${className}`}>
      {trigger ? trigger(() => setOpen((v) => !v), open) : <button type="button" className="sl-fig-btn" aria-haspopup="listbox" aria-expanded={open} title={title}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}>
        <b className="sl-fig-v"><RollNum value={value} fmt={money} /></b>
        {caption != null ? (
          <span className="sl-fig-cap">{caption}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </span>
        ) : (
          <span className="sl-fig-caret" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
          </span>
        )}
      </button>}
      {open && (
        <div className="sl-fig-pop" role="listbox">
          {options.map((o, i) => (
            <button type="button" key={o.key} role="option" aria-selected={o.on} className={`sl-fig-opt ${o.on ? "is-on" : ""}`}
              style={{ animationDelay: `${i * 35}ms` }}
              onClick={(e) => { e.stopPropagation(); setOpen(false); if (!o.on) onPick(o.key); }}>
              <span className="sl-fig-check" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5L20 7" /></svg>
              </span>
              <span className="sl-fig-opt-t">
                <b>{o.label}{o.badge}</b>
                {o.hint && <i>{o.hint}</i>}
                <span className="sl-fig-bar"><em style={{ width: `${Math.max(3, (Math.abs(o.amount) / max) * 100)}%` }} /></span>
              </span>
              <span className="sl-fig-amt">{money(o.amount)}</span>
            </button>
          ))}
          {footer && <div className="sl-fig-foot" onClick={(e) => { if ((e.target as HTMLElement).closest("button")) setOpen(false); }}>{footer}</div>}
        </div>
      )}
    </div>
  );
}

function RevLine({ name, tag, line, unit, minUnit, calculator, catalogBase, onRemove, onOpenCalc, money, versionIdx, versionCount, onPrev, onNext, onPickVersion, onNewVersion, footer, readOnly }: {
  name: string;
  /** A won deal: the line can be looked at, not changed. */
  readOnly?: boolean;
  tag: string;
  tagClass?: string;
  line: RevenueLineFields;
  unit?: "hour" | "day" | null;
  minUnit?: number | null;
  calculator?: Calculator | null;
  catalogBase?: number;
  onRemove: () => void;
  onOpenCalc: () => void;
  money: (n: number) => string;
  versionIdx?: number;
  versionCount?: number;
  onPrev?: () => void;
  onNext?: () => void;
  /** Jump straight to version i (0-based) from the version menu. */
  onPickVersion?: (i: number) => void;
  onNewVersion?: (copy: boolean) => void;
  /** Shown under the card: the proposal documents of the version on screen. */
  footer?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [verMenu, setVerMenu] = useState(false);
  const verBtn = useRef<HTMLButtonElement | null>(null);
  const [verAt, setVerAt] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const [verOut, setVerOut] = useState(false);
  const openVer = () => {
    const r = verBtn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom > 40 + 36 * ((versionCount ?? 1) + 2);
    setVerAt(below ? { top: r.bottom + 6, right: window.innerWidth - r.right } : { bottom: window.innerHeight - r.top + 6, right: window.innerWidth - r.right });
    setVerOut(false);
    setVerMenu(true);
  };
  /** Close with a short fade instead of vanishing. */
  const closeVer = () => {
    setVerOut(true);
    window.setTimeout(() => { setVerMenu(false); setVerOut(false); }, 150);
  };
  const pickVer = (i: number) => {
    closeVer();
    const cur = versionIdx ?? 0;
    if (i === cur) return;
    if (onPickVersion) onPickVersion(i);
    else if (i === cur - 1) onPrev?.();
    else if (i === cur + 1) onNext?.();
  };
  const bd = lineBreakdown(line, calculator, catalogBase, minUnit);
  const unitWord = unit === "hour" ? "hours" : "days";
  const qty = line.quantity == null ? 1 : Number(line.quantity);
  const years = line.term_years == null ? 1 : Number(line.term_years);

  const isQtyCalc = calculator?.output_kind === "quantity";
  const summary = line.recurring
    ? `${money(bd.unitPrice)} ${line.period === "monthly" ? "per month" : "per year"} ${bd.multiplierLabel}`
    // With a duration calculator each row already carries its own days and
    // rate, so there is no single rate to quote for the line.
    : isQtyCalc
      ? `${qty} ${unitWord} across ${bd.rows.length} ${bd.rows.length === 1 ? "line" : "lines"}`
      : unit
        ? `${money(bd.unitPrice)} per ${unit} x ${qty} ${unitWord}`
        : qty === 1 ? `${money(bd.unitPrice)} one-time` : `${money(bd.unitPrice)} x ${qty}`;

  return (
    <div className={`sl-rv ${tag === "Product" ? "is-product" : "is-service"} ${open ? "is-open" : ""} ${verMenu ? "has-menu" : ""}`}>
      <div className="sl-rv-main" role="button" tabIndex={0} onClick={() => setOpen((o) => !o)} onKeyDown={(e) => { if (e.key === "Enter") setOpen((o) => !o); }}
        aria-expanded={open} title={open ? "Hide details" : "Show breakdown and documents"}>
        <span className="sl-rv-ico" aria-hidden="true">
          {tag === "Product" ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><path d="M3.3 7L12 12l8.7-5M12 22V12" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" /></svg>
          )}
        </span>
        <span className="sl-rv-txt">
          <span className="sl-rv-name" title={name}>{name}{(versionCount ?? 1) > 1 && <em className="sl-rv-vtag" title={`Version ${(versionIdx ?? 0) + 1} of ${versionCount}`}>v{(versionIdx ?? 0) + 1}/{versionCount}</em>}</span>
          <span className="sl-rv-sub">{summary}</span>
        </span>
        <span className="sl-rv-amt">
          <b>{money(bd.total)}</b>
          {bd.discount > 0 && <i>−{money(bd.discount)} off</i>}
          {bd.partner > 0 && <i className="is-partner" title="The partner's cut: the deal counts what is left">−{money(bd.partner)} partner</i>}
          {bd.qty !== bd.rawQty && <i className="is-round" title={`Calculated ${bd.rawQty}, billed in steps of ${minUnit}`}>{bd.rawQty} → {bd.qty}</i>}
        </span>
        <span className={`sl-rv-chev ${open ? "is-on" : ""}`} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
        </span>
        {!readOnly && (
          <span className="sl-rv-hov" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <span className="sl-rv-hbar">
              <button ref={verBtn} type="button" className={`sl-rv-vdd ${verMenu ? "is-on" : ""}`} onClick={() => (verMenu ? closeVer() : openVer())}
                aria-haspopup="menu" aria-expanded={verMenu} title="Versions of this line">
                <b>{`v${(versionIdx ?? 0) + 1}`}</b>{(versionCount ?? 1) > 1 && <i>{`/${versionCount}`}</i>}
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </button>
              <i className="sl-prop-hov-sep" aria-hidden="true" />
              <button type="button" className="sl-prop-hb is-calc" onClick={onOpenCalc} title="Open the calculator" aria-label="Open the calculator">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="2" width="16" height="20" rx="2" /><path d="M8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 19h.01M12 19h.01M16 19h.01" /></svg>
              </button>
              <button type="button" className="sl-prop-hb is-del" onClick={onRemove} title="Remove this line" aria-label="Remove line">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6" /></svg>
              </button>
            </span>
            <b className="sl-rv-hamt">{money(bd.total)}</b>
          </span>
        )}
      </div>
      {verMenu && verAt && createPortal(
        <>
          <div className="sl-ver-layer" onMouseDown={closeVer} />
          <div className={`sl-rv-vmenu ${verAt.bottom != null ? "is-up" : ""} ${verOut ? "is-out" : ""}`} role="menu" style={{ top: verAt.top, bottom: verAt.bottom, right: verAt.right }}>
            {Array.from({ length: versionCount ?? 1 }, (_, i) => (
              <button key={i} type="button" role="menuitemradio" aria-checked={i === (versionIdx ?? 0)} className={i === (versionIdx ?? 0) ? "is-on" : ""} onClick={() => pickVer(i)}
                style={{ ["--i" as string]: i } as CSSProperties}>
                <b>{`v${i + 1}`}</b>{i === (versionIdx ?? 0) && <em>In the deal</em>}
                {i === (versionIdx ?? 0) && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>}
              </button>
            ))}
            <span className="sl-rv-vmenu-sep" />
            <button type="button" role="menuitem" onClick={() => { closeVer(); onNewVersion?.(true); }} style={{ ["--i" as string]: (versionCount ?? 1) } as CSSProperties}><span className="sl-rv-vplus">+</span>New version · copy current</button>
            <button type="button" role="menuitem" onClick={() => { closeVer(); onNewVersion?.(false); }} style={{ ["--i" as string]: (versionCount ?? 1) + 1 } as CSSProperties}><span className="sl-rv-vplus">+</span>New version · from scratch</button>
          </div>
        </>,
        document.body,
      )}


      {open && (
        <div className="sl-rev-receipt sl-rv-receipt">
          {bd.rows.map((r) => (
            <div key={r.key} className="sl-rc-row">
              <span>{r.label}{r.detail ? ` (${r.detail})` : ""}</span>
              <em>{money(r.amount)}{r.discount > 0 ? <i className="sl-rc-off"> -{money(r.discount)}</i> : null}</em>
            </div>
          ))}
          {!isQtyCalc && (
            <div className="sl-rc-row sl-rc-sub">
              <span>{unit && !line.recurring ? `Rate per ${unit}` : "Unit price"}</span><em>{money(bd.unitPrice)}</em>
            </div>
          )}
          {line.recurring ? (
            <>
              {line.period === "monthly" && (
                <div className="sl-rc-row"><span>x 12 months</span><em>{money(bd.unitPrice * 12)}</em></div>
              )}
              <div className="sl-rc-row"><span>x {years} {years === 1 ? "year" : "years"}</span><em>{money(bd.total)}</em></div>
            </>
          ) : bd.multiplierLabel ? (
            <>
              {bd.qty !== bd.rawQty && (
                <div className="sl-rc-row sl-rc-round">
                  <span>Calculated {bd.rawQty} {unit ? unitWord : "units"}, billed in steps of {minUnit}</span>
                  <em>{bd.qty}</em>
                </div>
              )}
              <div className="sl-rc-row"><span>x {bd.qty} {unit ? unitWord : "units"}</span><em>{money(bd.total)}</em></div>
            </>
          ) : null}
          <div className="sl-rc-row sl-rc-total"><span>Total</span><em>{money(bd.total)}</em></div>
          {bd.partner > 0 && (
            <>
              <div className="sl-rc-row sl-rc-partner"><span>Partner{line.partner_mode === "percent" ? ` (${Number(line.partner_value) || 0}%)` : ""}</span><em>−{money(bd.partner)}</em></div>
              <div className="sl-rc-row sl-rc-total"><span>Deal value</span><em>{money(bd.net)}</em></div>
            </>
          )}
        </div>
      )}
      {open && footer && <div className="sl-rv-docs">{footer}</div>}
    </div>
  );
}

/* ============================ Proposals ============================ */
/** One line group of the deal, with every version it has (for building proposals). */
export interface PropGroup {
  kind: "product" | "service" | "contract"; group: string; name: string;
  /** A contract: the catalogue products it holds (a proposal with it leaves those product lines out by itself). */
  covers?: string[];
  /** "product:<catalogue id>" / "service:<catalogue id>": whose own template applies. */
  ownerKey: string | null;
  activeId: string | null;
  versions: { id: string; label: string; total: number; partner: number; net: number }[];
}
const PROP_ICON = {
  star: "M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z",
  edit: "M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z",
  del: "M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14",
  file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6",
  plus: "M12 5v14M5 12h14",
  sync: "M21 12a9 9 0 1 1-2.64-6.36M21 4v5h-5",
  deck: "M3 4h18v12H3zM8 20h8M12 16v4",
  trophy: "M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3",
  sign: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 17c1.5-2 2.5-2 3 0s1.5 2 3 0 2-1 2.5 0",
  clip: "M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5",
  unlink: "M18.8 13.5l1.7-1.7a4.5 4.5 0 0 0-6.4-6.4l-1.7 1.7M5.2 10.5l-1.7 1.7a4.5 4.5 0 0 0 6.4 6.4l1.7-1.7M3 3l18 18",
};
/** What can be dropped on a proposal as its signed contract. */
const CONTRACT_EXT = /\.(pdf|docx?)$/i;
const CONTRACT_MAX = 25 * 1024 * 1024;
const PIco = ({ d }: { d: keyof typeof PROP_ICON }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PROP_ICON[d]} /></svg>
);

/** Live numbers of a proposal from the deal's lines as they are now. */
export function proposalFigures(lines: ProposalLine[], groups: PropGroup[]) {
  let gross = 0, partner = 0, net = 0; const picked: { g: PropGroup; v: PropGroup["versions"][number] }[] = [];
  lines.forEach((l) => {
    if (!l.line) return;
    const g = groups.find((x) => x.kind === l.kind && x.group === l.group);
    const v = g?.versions.find((x) => x.id === l.line);
    if (!g || !v) return;
    gross += v.total; partner += v.partner; net += v.net; picked.push({ g, v });
  });
  return { gross, partner, total: net, picked };
}

function DealProposals({ trackingId, groups, decks, money, busy, reloadKey, onStudio, onMain, onWon, dealWon, phaseId, onContractFile, onSummary }: {
  trackingId: string;
  /** How many there are and which is the main one (for the card's headline look). */
  onSummary?: (s: { count: number; main: string | null; total: number | null }) => void;
  /** The line groups a proposal can use (products / services available in proposals). */
  groups: PropGroup[];
  /** The company's proposal decks (Settings › Proposal template); empty / null = none yet. */
  decks: ProposalDeckRow[] | null;
  money: (n: number) => string;
  /** The proposal being generated, if any. */
  busy: string | null;
  reloadKey: number;
  /** The built-in generator (order form PDF; PPT when there is no deck). */
  onGenerate?: (p: DealProposal, kind: "pptx" | "pdf") => void;
  /** Opens the proposal (web page / PDF) or its contract in the document studio. */
  onStudio: (p: DealProposal, kind?: "proposal" | "contract") => void;
  /** After a proposal became the main one: its versions are now the active ones. */
  onMain: (p: DealProposal) => void;
  /** The deal was won with this proposal: it is now the main one; the deal moves to Won and the won flow starts. */
  onWon?: (p: DealProposal) => void | Promise<void>;
  /** The deal is Won right now: only then is a proposal shown as won (locked). */
  dealWon?: boolean;
  /** The deal's current phase (files dropped here are filed under it, like the Documents box). */
  phaseId?: string | null;
  /** A signed contract was attached to / taken off a proposal (keeps the deal's contract in step). */
  onContractFile?: (p: DealProposal, fileId: string | null, prevFileId: string | null) => void | Promise<void>;
}) {
  const [list, setList] = useState<DealProposal[] | null>([]);
  const [missing, setMissing] = useState(false);
  const [files, setFiles] = useState<Record<string, { name: string; storage_path: string; created_at: string }>>({});
  const [edit, setEdit] = useState<null | { id?: string; name: string; picks: Record<string, string | null>; deck_id: string | null; is_main?: boolean }>(null);
  const hasDeck = !!decks?.length;
  const defaultDeck = decks?.find((d) => d.is_default)?.id ?? decks?.[0]?.id ?? null;
  const [err, setErr] = useState<string | null>(null);
  const [delAsk, setDelAsk] = useState<string | null>(null);
  const [wonAsk, setWonAsk] = useState<string | null>(null);
  const [wonBusy, setWonBusy] = useState(false);
  const keyOf = (g: { kind: string; group: string }) => `${g.kind}:${g.group}`;
  /** Won (locked) only while the deal itself is Won; a deal moved back leaves it as a normal (main) proposal. */
  const isWon = (p: DealProposal) => !!p.doc?.wonAt && dealWon !== false;
  /** Signed contracts dropped on a proposal. */
  const [dropOn, setDropOn] = useState<string | null>(null);
  const dragDepth = useRef<Record<string, number>>({});
  const [attachBusy, setAttachBusy] = useState<string | null>(null);
  const [replaceAsk, setReplaceAsk] = useState<{ id: string; file: File } | null>(null);
  const [unlinkAsk, setUnlinkAsk] = useState<string | null>(null);
  const [note, setNote] = useState<{ id: string; text: string; tone: "ok" | "err" } | null>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const pickFor = useRef<string | null>(null);
  useEffect(() => { if (!note) return; const t = window.setTimeout(() => setNote(null), 4200); return () => window.clearTimeout(t); }, [note]);

  useEffect(() => {
    let alive = true;
    listDealProposals(trackingId).then((xs) => {
      if (!alive) return;
      setMissing(xs == null); setList(xs ?? []);
      const ids = (xs ?? []).flatMap((p) => [p.file_id, p.doc?.contractFileId]).filter(Boolean) as string[];
      if (ids.length) supabase.from("tracking_files").select("id, name, storage_path, created_at").in("id", ids)
        .then(({ data }) => { if (alive) setFiles(Object.fromEntries(((data ?? []) as any[]).map((f) => [f.id, f]))); });
    });
    return () => { alive = false; };
  }, [trackingId, reloadKey]);

  /** Opens the folded card whenever a proposal is started or edited from its header. */
  const [openSig, setOpenSig] = useState(0);
  const editRef = useRef<HTMLDivElement | null>(null);
  const editKey = edit ? edit.id ?? "new" : null;
  useEffect(() => {
    if (!editKey) return;
    // Wait for the card to unfold, then bring the editor into view and put the cursor in its name.
    const t = window.setTimeout(() => {
      const el = editRef.current;
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      const inp = el.querySelector<HTMLInputElement>("input[type=text], input:not([type])");
      inp?.focus({ preventScroll: true }); inp?.select?.();
    }, 380);
    return () => window.clearTimeout(t);
  }, [editKey]);
  const startNew = () => { setOpenSig((n) => n + 1); setEdit({
    name: `Proposal ${(list?.length ?? 0) + 1}`, deck_id: defaultDeck,
    picks: Object.fromEntries(groups.map((g) => [keyOf(g), g.activeId])),
  }); };
  const startEdit = (p: DealProposal) => {
    const picks: Record<string, string | null> = Object.fromEntries(groups.map((g) => [keyOf(g), p.lines.find((l) => keyOf(l) === keyOf(g))?.line ?? null]));
    // products left out only because a contract held them: back in (their newest version) if that contract is taken out
    const cov = coveredBy(picks);
    groups.forEach((g) => { const pid = productIdOf(g); if (pid && cov.has(pid) && !picks[keyOf(g)]) picks[keyOf(g)] = g.activeId ?? g.versions[g.versions.length - 1]?.id ?? null; });
    setEdit({ id: p.id, name: p.name, deck_id: p.deck_id ?? defaultDeck, is_main: p.is_main, picks });
  };
  /** Products held by a contract picked in the proposal: product id → the contract's name. */
  const coveredBy = (picks: Record<string, string | null>) => {
    const m = new Map<string, string>();
    groups.forEach((g) => { if (g.kind === "contract" && picks[keyOf(g)]) (g.covers ?? []).forEach((id) => { if (!m.has(id)) m.set(id, g.name); }); });
    return m;
  };
  const productIdOf = (g: PropGroup) => (g.kind === "product" && g.ownerKey?.startsWith("product:") ? g.ownerKey.slice(8) : null);
  /** The proposal's lines: a product a picked contract already holds is left out (it is in the contract's price). */
  const linesOf = (picks: Record<string, string | null>): ProposalLine[] => {
    const cov = coveredBy(picks);
    return groups.map((g) => {
      const pid = productIdOf(g);
      return { kind: g.kind, group: g.group, line: pid && cov.has(pid) ? null : picks[keyOf(g)] ?? null };
    });
  };

  const save = async () => {
    if (!edit) return;
    const lines = linesOf(edit.picks);
    const f = proposalFigures(lines, groups);
    const old = list?.find((x) => x.id === edit.id);
    const { proposal, error } = await saveDealProposal({
      id: edit.id, tracking_id: trackingId, name: edit.name, lines, template_id: old?.template_id ?? null,
      deck_id: hasDeck ? edit.deck_id : undefined,
      gross: f.gross, partner: f.partner, total: f.total, file_id: old?.file_id ?? null,
      is_main: edit.id ? undefined : !(list ?? []).length,
    });
    if (error || !proposal) { setErr(error ?? "Could not save the proposal."); return; }
    setErr(null); setEdit(null);
    setList((xs) => (xs ?? []).some((x) => x.id === proposal.id) ? (xs ?? []).map((x) => x.id === proposal.id ? proposal : x) : [...(xs ?? []), proposal]);
    // The first proposal is the main one; a main one that changed moves the deal with it.
    if (proposal.is_main) await makeMain(proposal);
  };
  const makeMain = async (p: DealProposal) => {
    const e = await setMainProposal(trackingId, p);
    if (e) { setErr(e); return; }
    setErr(null);
    setList((xs) => (xs ?? []).map((x) => ({ ...x, is_main: x.id === p.id })));
    onMain(p);
  };
  /** Won with this proposal: it becomes the main one and is kept as signed (no edits, no delete). */
  const markWon = async (p: DealProposal) => {
    setWonAsk(null); setWonBusy(true);
    try {
      await makeMain(p);
      const wonAt = new Date().toISOString();
      for (const x of list ?? []) {
        if (x.id === p.id || !x.doc?.wonAt) continue;
        await saveProposalDoc(x.id, x.deck_id ?? null, { ...(x.doc ?? {}), wonAt: null });
      }
      const e = await saveProposalDoc(p.id, p.deck_id ?? null, { ...(p.doc ?? {}), wonAt });
      if (e) setErr(e);
      setList((xs) => (xs ?? []).map((x) => ({ ...x, is_main: x.id === p.id, doc: x.id === p.id ? { ...(x.doc ?? {}), wonAt } : x.doc?.wonAt ? { ...(x.doc ?? {}), wonAt: null } : x.doc })));
      await onWon?.(p);
    } finally { setWonBusy(false); }
  };
  const remove = async (id: string) => {
    setDelAsk(null);
    const e = await deleteDealProposal(id);
    if (e) { setErr(e); return; }
    setList((xs) => (xs ?? []).filter((x) => x.id !== id));
  };

  /** Checks a file before it becomes a proposal's signed contract. */
  const contractFileProblem = (f: File): string | null => {
    if (!CONTRACT_EXT.test(f.name) && !/pdf|word/i.test(f.type)) return `${f.name}: drop a PDF (or a Word file) as the contract.`;
    if (f.size > CONTRACT_MAX) return `${f.name} is ${(f.size / 1048576).toFixed(1)} MB — the limit is 25 MB.`;
    if (f.size === 0) return `${f.name} is empty.`;
    return null;
  };
  /** Files the dropped PDF in the deal's Documents and links it to the proposal as its contract. */
  const attachContract = async (p: DealProposal, f: File, force = false) => {
    const bad = contractFileProblem(f);
    if (bad) { setNote({ id: p.id, text: bad, tone: "err" }); return; }
    const prev = p.doc?.contractFileId ?? null;
    if (prev && !force) { setReplaceAsk({ id: p.id, file: f }); return; }
    setReplaceAsk(null); setAttachBusy(p.id);
    try {
      const { file, error } = await uploadTrackingFile(trackingId, phaseId ?? null, f, f.name, `Signed contract · ${p.name}`);
      if (error || !file) { setNote({ id: p.id, text: error ?? "Could not upload the file.", tone: "err" }); return; }
      const doc = { ...(p.doc ?? {}), contractFileId: file.id };
      const e = await saveProposalDoc(p.id, p.deck_id ?? null, doc);
      if (e) { setNote({ id: p.id, text: `${f.name} is in Documents, but it couldn't be linked: ${e}`, tone: "err" }); return; }
      setFiles((m) => ({ ...m, [file.id]: { name: file.name, storage_path: file.storage_path, created_at: file.created_at } }));
      setList((xs) => (xs ?? []).map((x) => x.id === p.id ? { ...x, doc } : x));
      setNote({ id: p.id, text: `${f.name} saved in Documents and linked as this proposal's contract.`, tone: "ok" });
      await onContractFile?.({ ...p, doc }, file.id, prev);
    } finally { setAttachBusy(null); }
  };
  /** Takes the contract off the proposal; the file stays in Documents. */
  const unlinkContract = async (p: DealProposal) => {
    setUnlinkAsk(null);
    const prev = p.doc?.contractFileId ?? null;
    if (!prev) return;
    const doc = { ...(p.doc ?? {}), contractFileId: null };
    const e = await saveProposalDoc(p.id, p.deck_id ?? null, doc);
    if (e) { setNote({ id: p.id, text: e, tone: "err" }); return; }
    setList((xs) => (xs ?? []).map((x) => x.id === p.id ? { ...x, doc } : x));
    setNote({ id: p.id, text: "Contract unlinked — the file is still in Documents.", tone: "ok" });
    await onContractFile?.({ ...p, doc }, null, prev);
  };
  const hasFiles = (e: RDragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const dropProps = (p: DealProposal) => (edit?.id === p.id || missing ? {} : {
    onDragEnter: (e: RDragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current[p.id] = (dragDepth.current[p.id] ?? 0) + 1;
      setDropOn(p.id);
    },
    onDragOver: (e: RDragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (dropOn !== p.id) setDropOn(p.id); },
    onDragLeave: (e: RDragEvent) => {
      if (!hasFiles(e)) return;
      const n = (dragDepth.current[p.id] ?? 1) - 1;
      dragDepth.current[p.id] = n;
      if (n <= 0) { dragDepth.current[p.id] = 0; setDropOn((id) => id === p.id ? null : id); }
    },
    onDrop: (e: RDragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); e.stopPropagation();
      dragDepth.current[p.id] = 0; setDropOn(null);
      const fs = Array.from(e.dataTransfer.files ?? []);
      if (!fs.length) return;
      const f = fs.find((x) => /\.pdf$/i.test(x.name)) ?? fs[0];
      if (fs.length > 1) setNote({ id: p.id, text: `One contract per proposal — using ${f.name}.`, tone: "ok" });
      void attachContract(p, f);
    },
  });

  const main = (list ?? []).find((p) => p.is_main);
  const mainFig = main ? proposalFigures(main.lines, groups) : null;
  const sumRef = useRef(onSummary);
  sumRef.current = onSummary;
  useEffect(() => { sumRef.current?.({ count: list?.length ?? 0, main: main?.name ?? null, total: mainFig?.total ?? null }); }, [list?.length, main?.name, mainFig?.total]);

  return (
    <FoldPanel className="sl-props-panel" title="Proposals" count={list?.length ?? 0} icon={FOLD_ICON.proposals} tone="#b07514" openSignal={openSig}
      summary={main ? undefined : (list?.length ? `${list.length} scenario${list.length === 1 ? "" : "s"} · none main` : "Scenarios to send the client")}
      aside={!missing && groups.length > 0 && !edit ? (
        <>
          {main && (list ?? []).length > 0 && (
            <FigurePick size="sm" className="sl-props-fig" value={mainFig?.total ?? 0} money={money}
              title={dealWon ? "The proposal the deal was won with" : "The main proposal is what the deal is worth. Click to pick another."}
              caption={<><PIco d="star" />Main</>}
              options={(list ?? []).map((p) => {
                const pf = proposalFigures(p.lines, groups);
                return { key: p.id, label: p.name, hint: `${pf.picked.length} line${pf.picked.length === 1 ? "" : "s"}${pf.partner > 0 ? ` · −${money(pf.partner)} partner` : ""}`, amount: pf.total, on: p.is_main };
              })}
              onPick={(id) => { if (dealWon) return; const p = (list ?? []).find((x) => x.id === id); if (p) void makeMain(p); }} />
          )}
          {!dealWon && <button type="button" className="sl-rv-tool sl-props-new" onClick={startNew} title="New proposal"><PIco d="plus" /><span>New</span></button>}
        </>
      ) : undefined}>
      <div className="sl-props">
        {missing && <p className="sl-rvg-empty">Run 12_proposals_partners.sql in Supabase to save proposals.</p>}
        {!missing && groups.length === 0 && <p className="sl-rvg-empty">{dealWon ? "No proposals on this deal." : "Add products, services or a contract below, then build proposals from them."}</p>}
        {!missing && groups.length > 0 && (list ?? []).length === 0 && !edit && !dealWon && (
          <button type="button" className="sl-props-empty" onClick={startNew}>
            <PIco d="plus" /><span><b>Build the first proposal</b><i>Pick a version of each line; its total becomes the deal value.</i></span>
          </button>
        )}

        {(list ?? []).map((p) => {
          if (edit?.id === p.id) return null;
          const f = proposalFigures(p.lines, groups);
          // Main: every group it covers must show its version, and the ones it leaves out must be off.
          const inSync = !p.is_main || p.lines.every((l) => {
            const g = groups.find((x) => x.kind === l.kind && x.group === l.group);
            if (!g) return true;
            const want = l.line && g.versions.some((v) => v.id === l.line) ? l.line : null;
            return g.activeId === want;
          });
          const file = p.file_id ? files[p.file_id] : undefined;
          const cfId = p.doc?.contractFileId ?? null;
          const cfile = cfId ? files[cfId] : undefined;
          // products a contract in it holds aren't "left out": they're in the contract
          const held = new Set(p.lines.filter((l) => l.kind === "contract" && l.line).flatMap((l) => groups.find((g) => g.kind === "contract" && g.group === l.group)?.covers ?? []));
          const left = groups.length - f.picked.length - groups.filter((g) => { const pid = productIdOf(g); return !!pid && held.has(pid) && !p.lines.some((l) => l.kind === "product" && l.group === g.group && l.line); }).length;
          const asking = delAsk === p.id || wonAsk === p.id || replaceAsk?.id === p.id || unlinkAsk === p.id || attachBusy === p.id || busy?.startsWith(`${p.id}:`);
          return (
            <div key={p.id} {...dropProps(p)}
              className={`sl-prop ${p.is_main ? "is-main" : ""} ${isWon(p) ? "is-won" : ""} ${dropOn === p.id ? "is-drop" : ""} ${asking ? "has-menu" : ""}`}>
              {(dropOn === p.id || attachBusy === p.id) && (
                <div className="sl-prop-drop" aria-hidden="true">
                  <span className="sl-prop-drop-ico">{attachBusy === p.id ? <span className="sl-prop-spin" /> : <PIco d="sign" />}</span>
                  <span className="sl-prop-drop-txt">
                    <b>{attachBusy === p.id ? "Saving the contract…" : cfId ? "Drop to replace this proposal's contract" : "Drop to attach as this proposal's contract"}</b>
                    <i>{attachBusy === p.id ? "Filing it in Documents and linking it here" : "PDF or Word · saved in Documents and linked to this proposal"}</i>
                  </span>
                </div>
              )}
              <div className="sl-prop-body">
                <div className="sl-prop-top">
                  <span className="sl-prop-name">
                    {isWon(p) ? <span className="sl-prop-badge is-won"><PIco d="trophy" />Won</span> : p.is_main && <span className="sl-prop-badge"><PIco d="star" />Main</span>}
                    <b title={p.name}>{p.name}</b>
                  </span>
                  <span className="sl-prop-amt">
                    <b>{money(f.total)}</b>
                    {f.partner > 0 && <i>{money(f.gross)} − {money(f.partner)} partner</i>}
                  </span>
                </div>
                <div className="sl-prop-lines">
                  {f.picked.map(({ g, v }) => (
                    <span key={keyOf(g)} className={`sl-prop-chip is-${g.kind}`} title={`${g.name} ${v.label}: ${money(v.total)}`}>
                      {g.name}{g.versions.length > 1 && <em>{v.label}</em>}
                    </span>
                  ))}
                  {left > 0 && <span className="sl-prop-chip is-out">{left} left out</span>}
                </div>
                <div className="sl-prop-hov">
                  {wonAsk === p.id ? (
                    <span className="sl-prop-hov-ask is-won">
                      <span className="sl-prop-ask">Won with this one?</span>
                      <button type="button" className="sl-prop-hov-yes is-won" disabled={wonBusy} onClick={() => void markWon(p)}>{wonBusy ? <span className="sl-prop-spin" /> : <PIco d="trophy" />}Yes, won</button>
                      <button type="button" className="sl-prop-hov-no" onClick={() => setWonAsk(null)}>No</button>
                    </span>
                  ) : delAsk === p.id ? (
                    <span className="sl-prop-hov-ask is-del">
                      <span className="sl-prop-ask">Delete this proposal?</span>
                      <button type="button" className="sl-prop-hov-yes is-del" onClick={() => remove(p.id)}>Delete</button>
                      <button type="button" className="sl-prop-hov-no" onClick={() => setDelAsk(null)}>Keep</button>
                    </span>
                  ) : (
                    <>
                      <span className="sl-prop-hov-id">
                        <b title={p.name}>{p.name}</b>
                        <small>{money(f.total)}</small>
                      </span>
                      <span className="sl-prop-hov-bar">
                        {onWon && !isWon(p) && !dealWon && (
                          <button type="button" className="sl-prop-hb is-won" onClick={() => setWonAsk(p.id)} aria-label="Won with this proposal"
                            title="Won: the deal is won with this proposal — it becomes the main one, the deal moves to Won, and you set up the client, the contract and the handoff"><PIco d="trophy" /></button>
                        )}
                        {!p.is_main && !isWon(p) && !dealWon && (
                          <button type="button" className="sl-prop-hb" onClick={() => makeMain(p)} aria-label="Make main"
                            title="Make main: its total becomes the deal value and it is what goes to the handoff"><PIco d="star" /></button>
                        )}
                        {!isWon(p) && !dealWon && (
                          <button type="button" className="sl-prop-hb" onClick={() => startEdit(p)} aria-label="Edit" title="Edit the proposal"><PIco d="edit" /></button>
                        )}
                        {!isWon(p) && !dealWon && <i className="sl-prop-hov-sep" aria-hidden="true" />}
                        <button type="button" className="sl-prop-hb" disabled={!!busy || !f.picked.length} onClick={() => onStudio(p, "contract")} aria-label="Contract"
                          title="Contract: build it from your contract template and the deal's contract terms">
                          {busy === `${p.id}:contract` ? <span className="sl-prop-spin" /> : <PIco d="file" />}
                        </button>
                        <button type="button" className="sl-prop-hb" disabled={attachBusy === p.id}
                          onClick={() => { pickFor.current = p.id; pickRef.current?.click(); }} aria-label={cfId ? "Replace contract" : "Attach signed contract"}
                          title={cfId ? "Replace the signed contract (PDF or Word). You can also drop the file on the proposal." : "Attach the signed contract (PDF or Word): saved in Documents and linked to this proposal. You can also drop the file on the proposal."}>
                          <PIco d="clip" />
                        </button>
                        {!isWon(p) && !dealWon && (
                          <>
                            <i className="sl-prop-hov-sep" aria-hidden="true" />
                            <button type="button" className="sl-prop-hb is-del" onClick={() => setDelAsk(p.id)} aria-label="Delete proposal" title="Delete the proposal"><PIco d="del" /></button>
                          </>
                        )}
                      </span>
                      <button type="button" className="sl-prop-hov-cta" disabled={!!busy || !f.picked.length} onClick={() => onStudio(p, "proposal")} aria-label="Proposal"
                        title="Proposal: build it from your template — an interactive web page and a PDF">
                        {busy === `${p.id}:studio` ? <span className="sl-prop-spin" /> : <PIco d="deck" />}<span>Proposal</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
              {!inSync && (
                <p className="sl-prop-warn">
                  The deal shows other versions than this proposal.
                  {!dealWon && <button type="button" onClick={() => makeMain(p)}><PIco d="sync" />Apply again</button>}
                </p>
              )}
              {file && (
                <button type="button" className="sl-prop-file" onClick={() => openTrackingFile(file.storage_path)} title={`Open ${file.name}`}>
                  <FileIcon kind={kindOf(file.name, null)} />
                  <span className="sl-prop-file-txt">
                    <b>{file.name}</b>
                    <i>Generated {new Date(file.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</i>
                  </span>
                  <span className="sl-prop-file-open" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
                  </span>
                </button>
              )}
              {cfId && (
                <div className={`sl-prop-contract ${cfile ? "" : "is-missing"}`}>
                  <button type="button" className="sl-prop-contract-open" disabled={!cfile} onClick={() => cfile && openTrackingFile(cfile.storage_path)}
                    title={cfile ? `Open ${cfile.name}` : "The file was removed from Documents"}>
                    <span className="sl-prop-contract-ico"><PIco d="sign" /></span>
                    <span className="sl-prop-contract-txt">
                      <em>Contract</em>
                      <b>{cfile?.name ?? "File no longer in Documents"}</b>
                    </span>
                  </button>
                  {unlinkAsk === p.id ? (
                    <span className="sl-prop-contract-ask">
                      <span>Unlink? It stays in Documents.</span>
                      <button type="button" className="sl-rv-tool is-del" onClick={() => void unlinkContract(p)}>Unlink</button>
                      <button type="button" className="sl-rv-tool" onClick={() => setUnlinkAsk(null)}>Keep</button>
                    </span>
                  ) : (
                    <button type="button" className="sl-prop-contract-x" onClick={() => setUnlinkAsk(p.id)} title="Unlink the contract (the file stays in Documents)" aria-label="Unlink contract">
                      <PIco d="unlink" />
                    </button>
                  )}
                </div>
              )}
              {replaceAsk?.id === p.id && (
                <div className="sl-prop-replace">
                  <span><b>Replace the contract</b> with {replaceAsk.file.name}? The old file stays in Documents.</span>
                  <button type="button" className="sl-rv-tool is-sign" onClick={() => void attachContract(p, replaceAsk.file, true)}>Replace</button>
                  <button type="button" className="sl-rv-tool" onClick={() => setReplaceAsk(null)}>Cancel</button>
                </div>
              )}
              {note?.id === p.id && <p className={`sl-prop-note is-${note.tone}`} role="status">{note.text}</p>}
            </div>
          );
        })}
        <input ref={pickRef} type="file" hidden accept=".pdf,.doc,.docx,application/pdf"
          onChange={(e) => {
            const f = e.target.files?.[0]; const id = pickFor.current;
            e.target.value = "";
            const p = (list ?? []).find((x) => x.id === id);
            if (f && p) void attachContract(p, f);
          }} />

        {edit && (() => {
          const lines = linesOf(edit.picks);
          const f = proposalFigures(lines, groups);
          const cov = coveredBy(edit.picks);
          return (
            <div className="sl-prop is-edit" ref={editRef}>
              <div className="sl-pz-head">
                <span className="sl-pz-eyebrow">{edit.id ? "Edit proposal" : "New proposal"}</span>
                <button type="button" className="sl-pz-x" onClick={() => setEdit(null)} aria-label="Cancel">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
              </div>
              <input className="sl-pz-name" value={edit.name} autoFocus placeholder="Name it, e.g. Full platform · 3 years"
                onChange={(e) => setEdit({ ...edit, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setEdit(null); }} />
              <div className="sl-pz-groups">
                {groups.map((g) => {
                  const pid = productIdOf(g);
                  const inCt = pid ? cov.get(pid) : undefined;
                  const cur = inCt ? null : edit.picks[keyOf(g)] ?? null;
                  const pick = (id: string | null) => setEdit({ ...edit, picks: { ...edit.picks, [keyOf(g)]: id } });
                  const holds = g.kind === "contract" ? (g.covers ?? []).map((id) => groups.find((x) => productIdOf(x) === id)?.name).filter(Boolean) as string[] : [];
                  return (
                    <div key={keyOf(g)} className={`sl-pz-g is-${g.kind} ${cur ? "" : "is-off"} ${inCt ? "is-covered" : ""}`}>
                      <div className="sl-pz-g-head">
                        <i className="sl-pz-dot" />
                        <b title={g.name}>{g.name}</b>
                        <span className="sl-pz-kind">{g.kind === "product" ? "Product" : g.kind === "service" ? "Service" : "Contract"}</span>
                      </div>
                      {inCt ? (
                        <p className="sl-pz-covered">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M9 13h6M9 17h4" /></svg>
                          <span>Already in <b>{inCt}</b> — left out of this proposal so it isn't counted twice.</span>
                        </p>
                      ) : (
                      <>
                      {g.kind === "contract" && holds.length > 0 && (
                        <p className="sl-pz-holds">Holds {holds.join(", ")} · {holds.length === 1 ? "that product line is" : "those product lines are"} left out while it's in</p>
                      )}
                      <div className="sl-pz-opts">
                        {g.versions.map((v) => (
                          <button type="button" key={v.id} className={`sl-pz-opt ${cur === v.id ? "is-on" : ""}`} onClick={() => pick(v.id)}
                            title={v.partner > 0 ? `${money(v.total)} − ${money(v.partner)} partner` : money(v.total)}>
                            <span className="sl-pz-check" />
                            <span className="sl-pz-opt-txt">
                              <span className="sl-pz-opt-lbl">{v.label}</span>
                              <span className="sl-pz-opt-amt">{money(v.net)}</span>
                            </span>
                          </button>
                        ))}
                        <button type="button" className={`sl-pz-opt is-out ${!cur ? "is-on" : ""}`} onClick={() => pick(null)}>
                          <span className="sl-pz-check" />
                          <span className="sl-pz-opt-txt"><span className="sl-pz-opt-lbl">Leave out</span><span className="sl-pz-opt-amt">Not included</span></span>
                        </button>
                      </div>
                      </>
                      )}
                    </div>
                  );
                })}
              </div>
              {(decks?.length ?? 0) > 1 && (
                <div className="sl-pz-tpl">
                  <span>Deck</span>
                  <Select value={edit.deck_id ?? ""} onChange={(v) => setEdit({ ...edit, deck_id: v || null })} aria-label="Deck"
                    options={decks!.map((d) => ({ value: d.id, label: d.name, hint: d.is_default ? "default" : undefined }))} />
                </div>
              )}
              <div className="sl-pz-foot">
                <div className="sl-pz-sum">
                  <div><span>Client pays</span><b>{money(f.gross)}</b></div>
                  {f.partner > 0 && <div className="is-partner"><span>Partners</span><b>−{money(f.partner)}</b></div>}
                  <div className="is-total"><span>Deal value</span><b>{money(f.total)}</b></div>
                </div>
                <div className="sl-pz-actions">
                  <button type="button" className="sl-pz-cancel" onClick={() => setEdit(null)}>Cancel</button>
                  <button type="button" className="sl-prop-save" disabled={!edit.name.trim() || !f.picked.length} onClick={save}>{edit.id ? "Save changes" : "Create proposal"}</button>
                </div>
              </div>
            </div>
          );
        })()}
        {err && <p className="sl-rev-err">{err}</p>}
      </div>
    </FoldPanel>
  );
}

/* ============================ Proposal studio ============================ */
/** One slide of the proposal: a slide of the deck, for one product / service when its rule says so. */
interface StudioEntry { n: number; ref: string; scope: { product?: number; service?: number }; title: string; who: string; kind: "always" | "product" | "service" }

/** Where an override of a field applies: product / service fields are per line, the rest everywhere. */
const fieldKey = (token: string, scope: { product?: number; service?: number }) =>
  token.startsWith("product") ? `${token}@p${scope.product ?? 0}` : token.startsWith("service") ? `${token}@s${scope.service ?? 0}` : token;
const tokenOfField = (key: string) => key.replace(/@[ps]\d+$/, "");
const EMPTY_OPS: DeckEditOp[] = [];
const fileSafe = (s: string) => s.replace(/[^\w\-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, 60);

const STUDIO_ICON = {
  close: "M6 6l12 12M18 6L6 18",
  down: "M12 4v11M7 10l5 5 5-5M5 20h14",
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M3 3l18 18M10.6 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.9 8.3 2 12 2 12s3.6 7 10 7a9.8 9.8 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2",
  left: "M15 18l-6-6 6-6",
  right: "M9 18l6-6-6-6",
  reset: "M3 12a9 9 0 1 0 2.6-6.4M3 4v5h5",
  text: "M4 7V5h16v2M9 19h6M12 5v14",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  alert: "M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  check: "M20 6L9 17l-5-5",
  cursor: "M4 4l7 17 2.5-7.5L21 11z",
  undo: "M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3",
  redo: "M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3",
  move: "M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20",
  up: "M12 19V5M5 12l7-7 7 7",
};
const SIco = ({ d, className }: { d: keyof typeof STUDIO_ICON; className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={STUDIO_ICON[d]} /></svg>
);

/** A slide's name for the list: its biggest text (the title), else what the deck file says. */
function slideTitleOf(pv: PvDeck | null, n: number, fallback: string): string {
  const sl = pv?.slides.find((x) => x.n === n);
  let best = "", size = 0, top = Infinity;
  sl?.shapes.forEach((sh) => {
    if (sh.layer !== "slide" || !sh.text) return;
    sh.text.paras.forEach((p) => {
      const txt = p.runs.map((r) => r.text).join("").replace(TOKEN_RE, "").replace(/\s+/g, " ").trim();
      if (txt.replace(/[^A-Za-zÀ-ÿ]/g, "").length < 4) return;
      const sz = Math.max(0, ...p.runs.map((r) => r.size)) * (sh.text!.scale ?? 1);
      if (sz > size + 0.5 || (Math.abs(sz - size) <= 0.5 && sh.y < top)) { best = txt; size = sz; top = sh.y; }
    });
  });
  const t = (best || fallback).replace(/^[\s\-–—·|:]+/, "");
  // titles in capitals read better as "Propuesta económica"
  return t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t;
}
const FIELD_LABELS: Record<string, string> = { agenda: "Agenda (one line per product / service)", "agenda.upper": "Agenda, in capitals" };
const niceLabel = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A slide thumbnail drawn only once it scrolls into view (a deck can be heavy). */
function StudioThumb({ deck, entry, values, edits, width }: { deck: PvDeck; entry: StudioEntry; values: Record<string, string>; edits: Record<string, string>; width: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver((xs) => { if (xs.some((x) => x.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  const h = (width * deck.cy) / deck.cx;
  return (
    <div ref={ref} className="pst-thumb-img" style={{ width, height: h }}>
      {seen && <SlidePreview deck={deck} n={entry.n} refId={entry.ref} values={values} edits={edits} width={width} />}
    </div>
  );
}

function ProposalStudio({ proposal, decks, data, productIds, serviceIds, seller, onClose, onSaveDoc, onGenerated, onDecksChanged }: {
  proposal: DealProposal;
  decks: ProposalDeckRow[];
  data: ProposalData;
  /** Catalogue ids of data.products / data.services, same order (which slides go in). */
  productIds: string[]; serviceIds: string[];
  seller: { name?: string; email?: string; phone?: string };
  onClose: () => void;
  onSaveDoc: (deckId: string | null, doc: ProposalDoc) => Promise<string | null>;
  /** The generated file: keep it on the deal. Returns an error, if any. */
  onGenerated: (blob: Blob, fileName: string) => Promise<string | null>;
  /** The company's decks after "Save layout to template" replaced one. */
  onDecksChanged?: (decks: ProposalDeckRow[]) => void;
}) {
  const { role } = (useAuth() as any) ?? {};
  // who may change the company template (as in Settings › Proposal template)
  const canManage = ["boss", "consultancy_manager", "sales_manager", "customer_success", "it_manager", "marketing_manager", "hr_manager"].includes(String(role ?? "").toLowerCase());
  const [deckId, setDeckId] = useState<string | null>(() =>
    proposal.deck_id && decks.some((d) => d.id === proposal.deck_id) ? proposal.deck_id : (decks.find((d) => d.is_default)?.id ?? decks[0]?.id ?? null));
  const deck = decks.find((d) => d.id === deckId) ?? null;
  const [stage, setStage] = useState<"download" | "read" | "ready" | "error">("download");
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [buf, setBuf] = useState<ArrayBuffer | null>(null);
  const [info, setInfo] = useState<DeckInfo | null>(null);
  const [pv, setPv] = useState<PvDeck | null>(null);
  const [doc, setDoc] = useState<ProposalDoc>(() => ({
    values: { ...(proposal.doc?.values ?? {}) }, edits: { ...(proposal.doc?.edits ?? {}) }, slides: { ...(proposal.doc?.slides ?? {}) },
    ops: Array.isArray(proposal.doc?.ops) ? [...proposal.doc!.ops!] : [],
  }));
  // ---- undo / redo over everything the seller changes (typing in one field merges into one step) ----
  const docRef = useRef(doc); docRef.current = doc;
  const [past, setPast] = useState<ProposalDoc[]>([]);
  const [future, setFuture] = useState<ProposalDoc[]>([]);
  const lastStep = useRef<{ key: string; at: number } | null>(null);
  const setDocH = (fn: (d: ProposalDoc) => ProposalDoc, mergeKey?: string) => {
    const prev = docRef.current;
    const next = fn(prev);
    if (next === prev) return;
    const ls = lastStep.current, now = Date.now();
    const merge = !!mergeKey && !!ls && ls.key === mergeKey && now - ls.at < 1200;
    lastStep.current = mergeKey ? { key: mergeKey, at: now } : null;
    if (!merge) { setPast((p) => [...p.slice(-100), prev]); setFuture([]); }
    docRef.current = next;
    setDoc(next);
  };
  const undo = () => {
    if (!past.length) return;
    const prev = past[past.length - 1], now = docRef.current;
    setFuture((f) => [now, ...f]); setPast((p) => p.slice(0, -1));
    lastStep.current = null; docRef.current = prev; setDoc(prev);
  };
  const redo = () => {
    if (!future.length) return;
    const next = future[0], now = docRef.current;
    setPast((p) => [...p, now]); setFuture((f) => f.slice(1));
    lastStep.current = null; docRef.current = next; setDoc(next);
  };
  const [sel, setSel] = useState<string | null>(null);         // selected slide ref
  const [selKey, setSelKey] = useState<string | null>(null);   // selected text
  const [tab, setTab] = useState<"text" | "layout" | "fields">("text");
  const [boxSel, setBoxSel] = useState<string | null>(null);   // selected box (layout)
  const [inline, setInline] = useState<null | { sid: string; text: string; closing?: boolean }>(null);
  const [fieldsFor, setFieldsFor] = useState<null | { anchor: DOMRect }>(null);
  const focusField = useRef<{ el: HTMLTextAreaElement | HTMLInputElement; apply: (v: string) => void } | null>(null);
  const [layerHover, setLayerHover] = useState<string | null>(null);
  const [tplAsk, setTplAsk] = useState(false);
  const [tplState, setTplState] = useState<"idle" | "saving" | "error">("idle");
  const [tplErr, setTplErr] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [gen, setGen] = useState<"idle" | "building" | "saving" | "done">("idle");
  const [genMsg, setGenMsg] = useState<string | null>(null);
  const [askMissing, setAskMissing] = useState(false);

  // ---- the deck file: downloaded and read once per deck ----
  useEffect(() => {
    if (!deck) return;
    let alive = true;
    setStage("download"); setLoadErr(null); setInfo(null); setPv(null); setBuf(null);
    (async () => {
      try {
        const b = await loadProposalDeckFile(deck);
        if (!alive) return;
        setStage("read");
        // the preview and the layout editor share the images (they never reload while you work)
        const [i, p] = await Promise.all([parseDeck(b), loadDeckPreview(b, { shareImages: true })]);
        if (!alive) return;
        setBuf(b); setInfo(i); setPv(p); setStage("ready");
      } catch (e: any) {
        if (alive) { setStage("error"); setLoadErr(e?.message ?? "Could not open the deck."); }
      }
    })();
    return () => { alive = false; };
  }, [deck?.id, deck?.storage_path]);

  // ---- which slides go in ----
  const plan: StudioEntry[] = useMemo(() => {
    if (!deck || !info) return [];
    // a slide without a rule (added to the file later) goes in always
    const rules = info.slides.map((s) => deck.slides.find((r) => r.n === s.n) ?? { n: s.n, when: "always" as const, ids: [] });
    const occ = new Map<number, number>();
    return deckSlidesFor(rules, productIds, serviceIds).map((e) => {
      const i = occ.get(e.n) ?? 0; occ.set(e.n, i + 1);
      const sl = info.slides.find((s) => s.n === e.n);
      const who = e.scope.product != null ? data.products[e.scope.product]?.name ?? "" : e.scope.service != null ? data.services[e.scope.service]?.name ?? "" : "";
      return { n: e.n, ref: slideRef(e.n, i), scope: e.scope, title: slideTitleOf(pv, e.n, sl?.title || `Slide ${e.n}`), who, kind: e.scope.product != null ? "product" : e.scope.service != null ? "service" : "always" };
    });
  }, [deck, info, pv, productIds, serviceIds, data]);
  const included = plan.filter((e) => doc.slides?.[e.ref] !== false);
  const nums = useMemo(() => (info ? deckNumbering(info, included.map((e) => e.n)) : []), [info, included.map((e) => e.ref).join()]);
  const numOf = (ref: string) => { const i = included.findIndex((e) => e.ref === ref); return i >= 0 ? nums[i] ?? "" : ""; };
  useEffect(() => { if (plan.length && (!sel || !plan.some((e) => e.ref === sel))) setSel(plan[0].ref); }, [plan, sel]);

  // ---- values: from the deal, then the seller's overrides ----
  const ctx: DeckContext = useMemo(() => ({
    data, proposalName: proposal.name, validityDays: 30, lang: "es",
    sellerName: seller.name, sellerEmail: seller.email, sellerPhone: seller.phone,
  }), [data, proposal.name, seller.name, seller.email, seller.phone]);
  const autoCache = useMemo(() => new Map<string, Record<string, string>>(), [ctx]);
  const autoFor = (scope: StudioEntry["scope"]) => {
    const k = `${scope.product ?? "-"}:${scope.service ?? "-"}`;
    let v = autoCache.get(k);
    if (!v) { v = resolveTokens(ctx, scope); autoCache.set(k, v); }
    return v;
  };
  const valuesFor = (e: StudioEntry): Record<string, string> => {
    const v: Record<string, string> = { ...autoFor(e.scope), num: numOf(e.ref) };
    Object.entries(doc.values ?? {}).forEach(([k, val]) => {
      const tok = tokenOfField(k);
      if (fieldKey(tok, e.scope) === k) v[tok] = val;
    });
    return v;
  };

  // ---- the fields the kept slides use ----
  const fields = useMemo(() => {
    if (!info) return [] as { key: string; token: string; group: string; label: string; auto: string; free: boolean; multi: boolean; slides: number; where: { ref: string; key: string }[] }[];
    const out = new Map<string, { key: string; token: string; group: string; label: string; auto: string; free: boolean; multi: boolean; slides: number; where: { ref: string; key: string }[] }>();
    included.forEach((e) => {
      const sl = info.slides.find((s) => s.n === e.n);
      (sl?.tokens ?? []).forEach((t) => {
        if (t === "num" || t.includes("#")) return;
        const key = fieldKey(t, e.scope);
        // where it shows: the texts of this slide that use it (edit keys of this copy of the slide)
        const here = (sl?.texts ?? []).filter((x) => tokensIn(x.text).includes(t))
          .map((x) => ({ ref: e.ref, key: `${e.ref}${x.key.slice(String(e.n).length)}` }));
        const prev = out.get(key);
        if (prev) { prev.slides++; prev.where.push(...here); return; }
        const def = DECK_TOKENS.find((d) => d.key === t || (d.key.includes("N") && new RegExp(`^${d.key.replace(/\./g, "\\.").replace(/N/g, "\\d+")}$`).test(t)));
        const free = !isKnownToken(t);
        const pi = e.scope.product ?? 0, si = e.scope.service ?? 0;
        const group = free ? "To fill in" : t.startsWith("product") ? `Product · ${data.products[pi]?.name ?? "—"}` : t.startsWith("service") ? `Service · ${data.services[si]?.name ?? "—"}` : "General";
        out.set(key, {
          key, token: t, group, free, slides: 1, multi: !!def?.multi, where: here,
          label: FIELD_LABELS[t] ?? (def?.label ? (def.key === t ? def.label : `${def.label} ${t.match(/\d+/)?.[0] ?? ""}`.trim()) : niceLabel(t.replace(/[._]/g, " "))),
          auto: free ? "" : autoFor(e.scope)[t] ?? "",
        });
      });
    });
    const order = (g: string) => (g === "To fill in" ? 0 : g === "General" ? 1 : g.startsWith("Product") ? 2 : 3);
    return Array.from(out.values()).sort((a, b) => order(a.group) - order(b.group) || a.group.localeCompare(b.group));
  }, [info, included.map((e) => e.ref).join(), ctx]);
  const missing = fields.filter((f) => f.free && !(doc.values?.[f.key] ?? "").trim());

  // ---- autosave ----
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setSaveState("saving");
    const t = setTimeout(async () => {
      const e = await onSaveDoc(deckId, doc);
      setSaveErr(e); setSaveState(e ? "error" : "saved");
    }, 700);
    return () => clearTimeout(t);
  }, [doc, deckId]);

  const setValue = (key: string, v: string | null) => setDocH((d) => {
    const values = { ...(d.values ?? {}) };
    if (v == null) delete values[key]; else values[key] = v;
    return { ...d, values };
  }, v == null ? undefined : `v:${key}`);
  const setEdit = (key: string, v: string | null) => setDocH((d) => {
    const edits = { ...(d.edits ?? {}) };
    if (v == null) delete edits[key]; else edits[key] = v;
    return { ...d, edits };
  }, v == null ? undefined : `e:${key}`);
  const toggleSlide = (ref: string) => setDocH((d) => {
    const slides = { ...(d.slides ?? {}) };
    if (slides[ref] === false) delete slides[ref]; else slides[ref] = false;
    return { ...d, slides };
  });
  const switchDeck = (id: string) => {
    // texts, slides and layout belong to the deck they were changed in; the field values carry over
    setDocH((d) => ({ values: d.values, edits: {}, slides: {}, ops: [] }));
    setSelKey(null); setSel(null); setBoxSel(null); setInline(null); setDeckId(id);
  };

  // ---- layout: this proposal's own boxes (moved, resized, added, removed) — per slide of the deck ----
  const ops = doc.ops ?? [];
  const opsByN = useMemo(() => {
    const m = new Map<number, DeckEditOp[]>();
    ops.forEach((o) => m.set(o.n, [...(m.get(o.n) ?? []), o]));
    return m;
  }, [ops]);
  const opsOfN = (n: number) => opsByN.get(n) ?? EMPTY_OPS;
  const [ses, setSes] = useState<DeckEditSession | null>(null);
  useEffect(() => {
    if (!buf) { setSes(null); return; }
    let alive = true, opened: DeckEditSession | null = null;
    openDeckEditor(buf, { shareImages: true }).then((x) => { if (alive) { opened = x; setSes(x); } else x.dispose(); }).catch(() => undefined);
    return () => { alive = false; opened?.dispose(); setSes(null); };
  }, [buf]);
  /** Slides drawn with this proposal's layout (and the one on stage, for its boxes). */
  const [views, setViews] = useState<Record<number, CanvasView>>({});
  const drawing = useRef(new Map<number, DeckEditOp[]>());
  useEffect(() => { setViews({}); drawing.current.clear(); }, [ses]);
  const sameOps = (a: DeckEditOp[], b: DeckEditOp[]) => a.length === b.length && a.every((o, i) => o === b[i]);
  useEffect(() => {
    if (!ses) return;
    const want = new Set<number>(opsByN.keys());
    const stageN = plan.find((e) => e.ref === sel)?.n;
    if (stageN != null) want.add(stageN);
    want.forEach((n) => {
      const these = opsOfN(n);
      const had = views[n], busy = drawing.current.get(n);
      if ((had && sameOps(had.ops, these)) || (busy && sameOps(busy, these))) return;
      drawing.current.set(n, these);
      ses.render(n, these).then((r) => {
        if (drawing.current.get(n) !== these) return;
        drawing.current.delete(n);
        setViews((m) => ({ ...m, [n]: { n, ...r, ops: these } }));
      }).catch(() => drawing.current.delete(n));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ses, opsByN, sel, plan]);
  /** The deck as this proposal shows it: slides with layout changes drawn with them. */
  const pvShown: PvDeck | null = useMemo(() => {
    if (!pv) return null;
    if (!opsByN.size) return pv;
    return { ...pv, slides: pv.slides.map((sl) => (opsByN.has(sl.n) && views[sl.n] ? views[sl.n].slide : sl)) };
  }, [pv, views, opsByN]);
  /** Boxes this proposal added (their words are part of the layout, not of the template). */
  const addedOn = (n: number) => new Set(opsOfN(n).flatMap((o) => (o.op === "add" ? [o.sid] : o.op === "duplicate" ? [o.newSid] : [])));
  const commitOps = (n: number, add: DeckEditOp[], mergeKey?: string) => {
    if (!add.length) return;
    setDocH((d) => {
      const cur0 = d.ops ?? [];
      const ls = lastStep.current;
      const merging = !!mergeKey && !!ls && ls.key === mergeKey && Date.now() - ls.at < 1200 && cur0.length > 0;
      let edits = d.edits;
      // a deleted box takes its words (edits) with it
      add.forEach((o) => {
        if (o.op !== "delete") return;
        const re = new RegExp(`^${n}(\\.\\d+)?:${o.sid.replace(/\W/g, "\\$&")}:`);
        if (Object.keys(edits ?? {}).some((k) => re.test(k))) edits = Object.fromEntries(Object.entries(edits ?? {}).filter(([k]) => !re.test(k)));
      });
      return { ...d, edits, ops: merging ? [...cur0.slice(0, -1), ...add] : [...cur0, ...add] };
    }, mergeKey);
  };
  const resetLayout = (n?: number) => {
    setDocH((d) => ({ ...d, ops: n == null ? [] : (d.ops ?? []).filter((o) => o.n !== n) }));
    setBoxSel(null); setInline(null);
  };

  // ---- the selected slide and text ----
  const cur = plan.find((e) => e.ref === sel) ?? null;
  const curVals = cur ? valuesFor(cur) : {};
  const curIdx = cur ? plan.indexOf(cur) : -1;
  const go = (d: number) => { const e = plan[curIdx + d]; if (e) { setSel(e.ref); setSelKey(null); } };
  /** Fields → the slide and text where a field shows (each click on the same field goes to its next place). */
  const [jump, setJump] = useState<{ field: string; i: number } | null>(null);
  const jumpTo = (f: { key: string; where: { ref: string; key: string }[] }, next = false) => {
    if (!f.where.length) return;
    const i = jump?.field === f.key ? (next ? (jump.i + 1) % f.where.length : jump.i) : 0;
    const w = f.where[i];
    setJump({ field: f.key, i });
    setSel(w.ref); setSelKey(w.key);
    setTimeout(() => document.getElementById(`pst-thumb-${w.ref}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 30);
  };
  const textInfo = useMemo(() => {
    if (!selKey || !cur || !info) return null;
    const rest = selKey.slice(cur.ref.length + 1);
    const rep = /r(\d+)\.(\d+)c/.exec(rest);
    const baseKey = `${cur.n}:${rest.replace(/r(\d+)\.(\d+)c/, "r$1c")}`;
    const t = info.slides.find((s) => s.n === cur.n)?.texts.find((x) => x.key === baseKey);
    if (!t) return null;
    const tpl = rep ? t.text.replace(/#/g, rep[2]) : t.text;
    const auto = tpl.replace(TOKEN_RE, (_m, k: string) => curVals[k.trim()] ?? (isKnownToken(k.trim()) ? "" : `{{${k.trim()}}}`));
    return { template: tpl, auto, tokens: Array.from(tpl.matchAll(TOKEN_RE), (m) => m[1].trim()) };
  }, [selKey, cur?.ref, info, JSON.stringify(curVals)]);

  // ---- the selected box (layout) ----
  // until the editor has drawn this slide, the preview's own drawing stands in (same images: nothing reloads)
  const stageView: CanvasView | null = cur ? views[cur.n] ?? (pvShown && !opsByN.has(cur.n) && pvShown.slides.some((x) => x.n === cur.n)
    ? { n: cur.n, slide: pvShown.slides.find((x) => x.n === cur.n)!, shapes: [], nextId: 0, ops: EMPTY_OPS } : null) : null;
  const stageShapes: EditShape[] = useMemo(() => {
    if (!cur || !stageView) return [];
    const pend = pendingOf(stageView, opsOfN(cur.n));
    const bx = new Map<string, Box>(), gone = new Set<string>();
    pend.forEach((o) => { if (o.op === "xfrm") bx.set(o.sid, { x: o.x, y: o.y, w: o.w, h: o.h }); if (o.op === "delete") gone.add(o.sid); });
    return stageView.shapes.filter((x) => !gone.has(x.sid)).map((x) => (bx.has(x.sid) ? { ...x, ...bx.get(x.sid)! } : x));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageView, cur?.n, opsByN]);
  const box = stageShapes.find((x) => x.sid === boxSel) ?? null;
  const added = cur ? addedOn(cur.n) : new Set<string>();
  const repeated = cur ? plan.filter((e) => e.n === cur.n).length > 1 : false;
  const delBox = (x: EditShape) => { if (!cur) return; commitOps(cur.n, [{ op: "delete", n: cur.n, sid: x.sid }]); setBoxSel(null); if (selKey?.split(":")[1] === x.sid) setSelKey(null); };
  const dupBox = (x: EditShape) => {
    if (!cur || !views[cur.n]) return;
    const newSid = String(Math.max(views[cur.n].nextId, ...Array.from(addedOn(cur.n)).map((v) => Number(v) + 1 || 0)));
    commitOps(cur.n, [{ op: "duplicate", n: cur.n, sid: x.sid, newSid, dx: 228600, dy: 228600 }]);
    setBoxSel(newSid);
  };
  const addBox = () => {
    if (!cur || !views[cur.n] || !pv) return;
    const sid = String(Math.max(views[cur.n].nextId, ...Array.from(addedOn(cur.n)).map((v) => Number(v) + 1 || 0)));
    const w = pv.cx * 0.34, h = pv.cy * 0.09;
    commitOps(cur.n, [{ op: "add", n: cur.n, sid, x: (pv.cx - w) / 2, y: (pv.cy - h) / 2, w, h, text: "New text", size: 18, color: "#0B0E63", align: "l" }]);
    setBoxSel(sid); setTab("layout");
  };
  const openInline = (x: EditShape) => { if (added.has(x.sid) && x.kind === "text" && x.paras) setInline({ sid: x.sid, text: x.paras.join("\n") }); };
  const stageCaught = !!cur && !!stageView && pendingOf(stageView, opsOfN(cur.n)).length === 0;
  useEffect(() => { if (inline?.closing && stageCaught) setInline(null); }, [inline?.closing, stageCaught]);
  const insertField = (key: string) => {
    const f = focusField.current;
    const tok = `{{${key}}}`;
    setFieldsFor(null);
    if (f && document.body.contains(f.el)) {
      const el = f.el;
      const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? a;
      f.apply(el.value.slice(0, a) + tok + el.value.slice(b));
      requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + tok.length, a + tok.length); });
    }
  };
  const track = (el: HTMLTextAreaElement | HTMLInputElement, apply: (v: string) => void) => { focusField.current = { el, apply }; };

  // ---- keys: Esc steps back, ↑ ↓ move between slides, a selected box moves with the arrows ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = /input|textarea|select/i.test(t?.tagName ?? "") || !!t?.isContentEditable;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === "y" && !typing) { e.preventDefault(); redo(); return; }
      if (e.key === "Escape") {
        if (fieldsFor) { setFieldsFor(null); return; }
        if (tplAsk) { setTplAsk(false); return; }
        if (inline && !inline.closing) { setInline(null); return; }
        if (typing) { t.blur(); return; }
        if (boxSel) { setBoxSel(null); return; }
        if (selKey) { setSelKey(null); return; }
        onClose(); return;
      }
      if (typing) return;
      if (box && cur) {
        if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); delBox(box); return; }
        if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); dupBox(box); return; }
        if (e.key === "Enter" && added.has(box.sid)) { e.preventDefault(); openInline(box); return; }
        const step = (e.shiftKey ? 10 : 1) * 12700;
        const d = e.key === "ArrowLeft" ? [-step, 0] : e.key === "ArrowRight" ? [step, 0] : e.key === "ArrowUp" ? [0, -step] : e.key === "ArrowDown" ? [0, step] : null;
        if (d) { e.preventDefault(); commitOps(cur.n, [{ op: "xfrm", n: cur.n, sid: box.sid, x: box.x + d[0], y: box.y + d[1], w: box.w, h: box.h }], `nudge:${cur.n}:${box.sid}`); return; }
      }
      if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); go(1); }
      if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
      if (e.key === "Delete" && cur) { e.preventDefault(); toggleSlide(cur.ref); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ---- save this proposal's layout into the company template ----
  const layoutSummary = useMemo(() => {
    const moved = new Set<string>(), removed = new Set<string>(), addedB = new Set<string>(), styled = new Set<string>(), ns = new Set<number>();
    ops.forEach((o) => {
      ns.add(o.n);
      const id = `${o.n}:${o.sid}`;
      if (o.op === "xfrm") moved.add(id);
      else if (o.op === "delete") removed.add(id);
      else if (o.op === "add") addedB.add(id);
      else if (o.op === "duplicate") addedB.add(`${o.n}:${o.newSid}`);
      else if (o.op === "style" || o.op === "order") styled.add(id);
    });
    // a box added then removed isn't a change to the template
    removed.forEach((id) => { if (addedB.has(id)) { addedB.delete(id); removed.delete(id); moved.delete(id); styled.delete(id); } });
    addedB.forEach((id) => { moved.delete(id); styled.delete(id); });
    return { moved: moved.size, removed: removed.size, added: addedB.size, styled: styled.size, slides: Array.from(ns).sort((a, b) => a - b) };
  }, [ops]);
  const saveLayoutToTemplate = async () => {
    if (!deck || !buf || !ops.length) return;
    setTplState("saving"); setTplErr(null);
    try {
      const blob = await editDeck(buf, ops);
      const file = new File([blob], deck.file_name || `${deck.name}.pptx`, { type: blob.type || "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
      const err = await replaceProposalDeckFile(deck, file, deck.slides);
      if (err) { setTplState("error"); setTplErr(err); return; }
      // the template now has this layout: the proposal no longer needs its own copy of it
      setDocH((d) => ({ ...d, ops: [] }));
      setTplAsk(false); setTplState("idle"); setBoxSel(null); setInline(null);
      setGenMsg("Layout saved to the template — every new proposal starts from it");
      const fresh = await listProposalDecks();
      if (fresh) onDecksChanged?.(fresh);
    } catch (e: any) { setTplState("error"); setTplErr(e?.message ?? String(e)); }
  };

  // ---- generate ----
  const generate = async (force = false) => {
    if (!buf || !info) return;
    if (missing.length && !force) { setTab("fields"); setAskMissing(true); return; }
    setAskMissing(false); setGen("building"); setGenMsg(null);
    try {
      // edits are keyed by the slide's place in the plan; in the file, copies count among the kept slides only
      const occ = new Map<number, number>();
      const genRef = new Map<string, string>();
      included.forEach((e) => { const g = occ.get(e.n) ?? 0; occ.set(e.n, g + 1); genRef.set(e.ref, slideRef(e.n, g)); });
      const edits: Record<string, string> = {};
      Object.entries(doc.edits ?? {}).forEach(([k, v]) => {
        const i = k.indexOf(":");
        const to = genRef.get(k.slice(0, i));
        if (to) edits[`${to}${k.slice(i)}`] = v;
      });
      const byN = new Map<number, StudioEntry[]>();
      included.forEach((e) => byN.set(e.n, [...(byN.get(e.n) ?? []), e]));
      // this proposal's layout first (boxes moved / added / removed), then the values and words
      const src = ops.length ? await (await editDeck(buf, ops)).arrayBuffer() : buf;
      const blob = await fillDeck(src, {
        include: included.map((e) => e.n),
        values: (n, i) => { const e = byN.get(n)?.[i]; return e ? valuesFor(e) : {}; },
        edits,
      });
      const fileName = `${fileSafe(data.client.name || "Client")}-${fileSafe(proposal.name || "Proposal")}.pptx`;
      downloadBlob(blob, fileName);
      setGen("saving");
      const e = await onGenerated(blob, fileName);
      setGen("done"); setGenMsg(e ? `Downloaded, but not saved on the deal: ${e}` : "Downloaded and saved in the deal documents");
      setTimeout(() => setGen((g) => (g === "done" ? "idle" : g)), 4000);
    } catch (e: any) {
      setGen("idle"); setGenMsg(e?.message ?? "Could not build the deck.");
    }
  };

  const thumbW = typeof window !== "undefined" && window.innerWidth <= 1180 ? 160 : 200;
  const kindLabel = (e: StudioEntry) => (e.kind === "product" ? "Product" : e.kind === "service" ? "Service" : "");
  const groups = Array.from(new Set(fields.map((f) => f.group)));

  return createPortal(
    <div className="pst-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pst" role="dialog" aria-modal="true" aria-label="Proposal deck">
        {/* ---- header ---- */}
        <header className="pst-head">
          <div className="pst-head-l">
            <span className="pst-logo"><SIco d="list" /></span>
            <div className="pst-titles">
              <span className="pst-eyebrow">Proposal deck</span>
              <h2 className="pst-title" title={proposal.name}>{proposal.name}</h2>
            </div>
            <span className="pst-chip">{data.client.name}</span>
            {stage === "ready" && <span className="pst-chip is-soft">{included.length} of {plan.length} slides</span>}
          </div>
          <div className="pst-head-r">
            {stage === "ready" && (
              <div className="pst-undo">
                <button type="button" onClick={undo} disabled={!past.length} title="Undo (⌘Z)" aria-label="Undo"><SIco d="undo" /></button>
                <button type="button" onClick={redo} disabled={!future.length} title="Redo (⇧⌘Z)" aria-label="Redo"><SIco d="redo" /></button>
              </div>
            )}
            {decks.length > 1 && (
              <div className="pst-decksel">
                <span>Deck</span>
                <Select size="sm" value={deckId ?? ""} onChange={(v) => switchDeck(v)} aria-label="Deck"
                  options={decks.map((d) => ({ value: d.id, label: d.name, hint: d.is_default ? "default" : undefined }))} />
              </div>
            )}
            <span className={`pst-save is-${saveState}`} title={saveErr ?? undefined}>
              {saveState === "saving" ? <><span className="pst-spin" />Saving…</> : saveState === "saved" ? <><SIco d="check" />Saved</> : saveState === "error" ? <><SIco d="alert" />Not saved</> : <>Changes save automatically</>}
            </span>
            <button type="button" className="pst-primary" disabled={stage !== "ready" || gen === "building" || gen === "saving" || !included.length} onClick={() => generate()}>
              {gen === "building" ? <><span className="pst-spin is-light" />Building…</> : gen === "saving" ? <><span className="pst-spin is-light" />Saving…</> : gen === "done" ? <><SIco d="check" />Done</> : <><SIco d="down" />Download PPTX</>}
            </button>
            <button type="button" className="pst-x" onClick={onClose} aria-label="Close"><SIco d="close" /></button>
          </div>
        </header>
        {genMsg && <div className={`pst-toast ${/not|could/i.test(genMsg) ? "is-warn" : ""}`}>{genMsg}<button type="button" onClick={() => setGenMsg(null)} aria-label="Dismiss"><SIco d="close" /></button></div>}

        {stage !== "ready" ? (
          <div className="pst-loading">
            {stage === "error" ? (
              <div className="pst-load-card is-err">
                <SIco d="alert" />
                <b>Could not open the deck</b>
                <span>{loadErr}</span>
                <button type="button" className="pst-ghost" onClick={onClose}>Close</button>
              </div>
            ) : (
              <div className="pst-load-card">
                <span className="pst-load-ring" />
                <b>{stage === "download" ? "Downloading the deck…" : "Reading the slides…"}</b>
                <span>{deck?.file_name ?? deck?.name}{deck?.size_bytes ? ` · ${(deck.size_bytes / 1048576).toFixed(1)} MB` : ""}</span>
                <div className="pst-load-steps">
                  <i className="is-on" /><i className={stage === "read" ? "is-on" : ""} /><i />
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="pst-body">
            {/* ---- slides ---- */}
            <aside className="pst-slides">
              <div className="pst-side-head">
                <span>Slides</span>
                <em>{included.length}/{plan.length}</em>
              </div>
              <div className="pst-slide-list">
                {plan.map((e, i) => {
                  const on = doc.slides?.[e.ref] !== false;
                  const num = numOf(e.ref);
                  const prevKind = i > 0 ? `${plan[i - 1].kind}:${plan[i - 1].who}` : "";
                  const showSection = e.kind !== "always" && `${e.kind}:${e.who}` !== prevKind;
                  return (
                    <div key={e.ref}>
                      {showSection && <div className={`pst-sec is-${e.kind}`} title={e.who}><i /><span>{kindLabel(e)} · {e.who}</span></div>}
                      <div id={`pst-thumb-${e.ref}`} className={`pst-thumb ${sel === e.ref ? "is-sel" : ""} ${on ? "" : "is-off"}`}
                        onClick={() => { setSel(e.ref); setSelKey(null); }}>
                        <div className="pst-thumb-top">
                          <span className="pst-thumb-n">{i + 1}</span>
                          <span className="pst-thumb-t" title={e.title}>{num ? <b>{num}</b> : null}{e.title}</span>
                          <button type="button" className={`pst-eye ${on ? "" : "is-off"}`} title={on ? "Leave this slide out" : "Put this slide back"}
                            onClick={(ev) => { ev.stopPropagation(); toggleSlide(e.ref); }}>
                            <SIco d={on ? "eye" : "eyeOff"} />
                          </button>
                        </div>
                        <div className="pst-thumb-frame">
                          <StudioThumb deck={pvShown!} entry={e} values={valuesFor(e)} edits={doc.edits ?? {}} width={thumbW} />
                          {opsByN.has(e.n) && <span className="pst-thumb-lay" title="This proposal's own layout on this slide"><SIco d="move" /></span>}
                          {!on && <span className="pst-thumb-out">Left out</span>}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {!plan.length && <p className="pst-empty">No slide of this deck goes with these products and services. Check the slide rules in Settings › Proposal template.</p>}
              </div>
            </aside>

            {/* ---- stage ---- */}
            <main className="pst-stage">
              {cur && pvShown && (
                <SlideCanvas cx={pvShown.cx} cy={pvShown.cy} n={cur.n} view={stageView} ops={opsOfN(cur.n)} refId={cur.ref}
                  values={curVals} edits={doc.edits ?? {}} highlightKey={selKey} outline={layerHover}
                  sel={boxSel}
                  onSel={(sid) => { setBoxSel(sid); if (sid) setTab("layout"); if (inline && !inline.closing && inline.sid !== sid) setInline(null); }}
                  onPickText={(k) => {
                    const sid = k.split(":")[1];
                    // a box this proposal added: its words are part of the layout
                    if (added.has(sid)) { setBoxSel(sid); setTab("layout"); return; }
                    setSelKey(k); setTab("text");
                  }}
                  onDblShape={(x, k) => { if (added.has(x.sid)) openInline(x); else if (k) { setSelKey(k); setTab("text"); } }}
                  onCommit={(o) => commitOps(cur.n, o)}
                  onBackground={() => { setBoxSel(null); setSelKey(null); if (inline && !inline.closing) setInline(null); }}
                  hideText={inline ? [inline.sid] : undefined}
                  loading={<><span className="pst-spin" />Drawing the slide…</>}
                  overlay={(k) => {
                    if (!inline || !stageView) return null;
                    const x = stageShapes.find((y) => y.sid === inline.sid);
                    if (!x) return null;
                    return (
                      <InlineText key={x.sid} box={{ left: x.x * k, top: x.y * k, width: Math.max(40, x.w * k), minHeight: Math.max(18, x.h * k) }} look={textLookOf(stageView.slide, x.sid, k)}
                        value={inline.text} readOnly={!!inline.closing} onFocusField={track}
                        onChange={(v) => setInline({ ...inline, text: v })}
                        onDone={(keep) => {
                          if (keep && inline.text !== (x.paras ?? []).join("\n")) { commitOps(cur.n, [{ op: "text", n: cur.n, sid: x.sid, paras: inline.text.split("\n") }]); setInline({ ...inline, closing: true }); }
                          else setInline(null);
                        }}
                        onFields={(r) => setFieldsFor({ anchor: r })} />
                    );
                  }}
                  footer={(
                    <div className="pst-stage-bar">
                      <button type="button" className="pst-nav" disabled={curIdx <= 0} onClick={() => go(-1)} aria-label="Previous slide"><SIco d="left" /></button>
                      <span className="pst-stage-cap">
                        <b>Slide {curIdx + 1}</b> of {plan.length}
                        {cur.who && <em className={`is-${cur.kind}`}>{cur.who}</em>}
                      </span>
                      <button type="button" className="pst-nav" disabled={curIdx >= plan.length - 1} onClick={() => go(1)} aria-label="Next slide"><SIco d="right" /></button>
                      <button type="button" className="pst-addbox" onClick={addBox} disabled={!cur || !views[cur.n]} title="Add a text box to this slide (this proposal only)"><SIco d="text" />Text box</button>
                      {doc.slides?.[cur.ref] === false ? (
                        <button type="button" className="pst-rm is-back" onClick={() => toggleSlide(cur.ref)} title="Put this slide back in the proposal"><SIco d="eye" />Put back</button>
                      ) : (
                        <button type="button" className="pst-rm" onClick={() => toggleSlide(cur.ref)} title="Remove this slide from the proposal (Delete key)"><SIco d="eyeOff" />Remove slide</button>
                      )}
                      <span className="pst-hint"><SIco d="cursor" />Click a text to edit · drag a box to move it</span>
                    </div>
                  )}>
                  {doc.slides?.[cur.ref] === false && (
                    <div className="pst-canvas-off"><span>Left out of this proposal</span>
                      <button type="button" onClick={() => toggleSlide(cur.ref)}><SIco d="eye" />Put it back</button></div>
                  )}
                </SlideCanvas>
              )}
            </main>

            {/* ---- editor ---- */}
            <aside className="pst-edit">
              <div className="pst-tabs">
                <button type="button" className={tab === "text" ? "is-on" : ""} onClick={() => setTab("text")}><SIco d="text" />Text</button>
                <button type="button" className={tab === "layout" ? "is-on" : ""} onClick={() => setTab("layout")}>
                  <SIco d="move" />Layout{ops.length > 0 && <span className="pst-badge">{layoutSummary.slides.length}</span>}
                </button>
                <button type="button" className={tab === "fields" ? "is-on" : ""} onClick={() => setTab("fields")}>
                  <SIco d="list" />Fields{missing.length > 0 ? <span className="pst-badge is-warn">{missing.length}</span> : <span className="pst-badge">{fields.length}</span>}
                </button>
              </div>
              <div className="pst-edit-body">
                {tab === "layout" ? (
                  <div className="pst-layout dse-vars">
                    {repeated && <p className="pst-lay-note"><SIco d="alert" />This slide shows more than once in the proposal: its layout changes apply to every copy.</p>}
                    {box && cur ? (
                      <ShapePanel key={`${cur.n}:${box.sid}`} s={box} slideW={pv?.cx ?? 1} slideH={pv?.cy ?? 1} mode="proposal" ownText={added.has(box.sid)}
                        onBox={(b) => commitOps(cur.n, [{ op: "xfrm", n: cur.n, sid: box.sid, x: b.x, y: b.y, w: b.w, h: b.h }])}
                        onText={(sid, paras) => commitOps(cur.n, [{ op: "text", n: cur.n, sid, paras }])}
                        onStyle={(st) => commitOps(cur.n, [{ op: "style", n: cur.n, sid: box.sid, ...st }])}
                        onRename={() => undefined}
                        onOrder={(dir) => commitOps(cur.n, [{ op: "order", n: cur.n, sid: box.sid, dir }])}
                        onDup={() => dupBox(box)} onDel={() => delBox(box)}
                        onFocusField={track} onFields={(r) => setFieldsFor({ anchor: r })} onEditInline={() => openInline(box)}
                        onPickText={() => { setSelKey(`${cur.ref}:${box.sid}:0`); setTab("text"); }} />
                    ) : (
                      <div className="pst-blank">
                        <span className="pst-blank-ico"><SIco d="move" /></span>
                        <b>Arrange this slide</b>
                        <p>Click a box on the slide to move, resize, restyle or remove it, or add a text box. It changes this proposal only — the template stays as it is.</p>
                        <button type="button" className="pst-ghost" onClick={addBox} disabled={!cur || !views[cur.n]}><SIco d="text" />Add a text box</button>
                      </div>
                    )}
                    {cur && stageShapes.length > 0 && (
                      <LayerList shapes={stageShapes} sel={boxSel} onPick={(sid) => { setBoxSel(sid); setInline(null); }} onHover={setLayerHover} />
                    )}
                    <div className="pst-lay-foot">
                      <span>{ops.length ? `Own layout on ${layoutSummary.slides.length} slide${layoutSummary.slides.length === 1 ? "" : "s"}` : "Same layout as the template"}</span>
                      {cur && opsByN.has(cur.n) && <button type="button" className="pst-mini" onClick={() => resetLayout(cur.n)}><SIco d="reset" />Reset this slide</button>}
                      {ops.length > 0 && <button type="button" className="pst-mini" onClick={() => resetLayout()}><SIco d="reset" />Reset all</button>}
                      {canManage && ops.length > 0 && (
                        <button type="button" className="pst-totpl" onClick={() => { setTplAsk(true); setTplErr(null); setTplState("idle"); }}>
                          <SIco d="up" />Save layout to template
                        </button>
                      )}
                    </div>
                  </div>
                ) : tab === "text" ? (
                  !selKey || !textInfo ? (
                    <div className="pst-blank">
                      <span className="pst-blank-ico"><SIco d="cursor" /></span>
                      <b>Pick a text on the slide</b>
                      <p>Every text is editable. Values from the deal (client, prices, phases…) are filled in for you; change them here or in <button type="button" onClick={() => setTab("fields")}>Fields</button> to change them everywhere.</p>
                      {missing.length > 0 && (
                        <button type="button" className="pst-miss" onClick={() => setTab("fields")}>
                          <SIco d="alert" />{missing.length} field{missing.length === 1 ? "" : "s"} still to fill in
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="pst-text">
                      <div className="pst-lbl-row">
                        <span className="pst-lbl">Text on this slide</span>
                        {doc.edits?.[selKey] !== undefined && <span className="pst-tag">Edited</span>}
                      </div>
                      <textarea className="pst-area" autoFocus rows={6}
                        value={doc.edits?.[selKey] ?? textInfo.auto}
                        onChange={(e) => setEdit(selKey, e.target.value)} />
                      {doc.edits?.[selKey] !== undefined && (
                        <button type="button" className="pst-reset" onClick={() => setEdit(selKey, null)}><SIco d="reset" />Back to automatic</button>
                      )}
                      {textInfo.tokens.length > 0 && (
                        <div className="pst-src">
                          <span className="pst-lbl">From the template</span>
                          <p>{textInfo.template.split(TOKEN_RE).map((part, i) => i % 2 ? <code key={i}>{part.trim()}</code> : <span key={i}>{part}</span>)}</p>
                          <span className="pst-note">
                            {doc.edits?.[selKey] !== undefined
                              ? "This text is now fixed: changes to the deal no longer update it."
                              : "Filled from the deal. Typing here fixes this text only; use Fields to change a value everywhere."}
                          </span>
                          <div className="pst-src-fields">
                            {Array.from(new Set(textInfo.tokens)).filter((t) => t !== "num" && !t.includes("#")).map((t) => (
                              <button type="button" key={t} onClick={() => { setTab("fields"); setTimeout(() => document.getElementById(`pst-f-${fieldKey(t, cur!.scope)}`)?.focus(), 60); }}>
                                {t}<SIco d="right" />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                ) : (
                  <div className="pst-fields">
                    {askMissing && missing.length > 0 && (
                      <div className="pst-ask">
                        <SIco d="alert" />
                        <div>
                          <b>{missing.length} field{missing.length === 1 ? "" : "s"} without a value</b>
                          <span>They would come out empty in the deck.</span>
                          <button type="button" onClick={() => generate(true)}>Download anyway</button>
                        </div>
                      </div>
                    )}
                    {!fields.length && <p className="pst-empty">The kept slides use no fields.</p>}
                    {groups.map((g) => (
                      <section key={g} className={`pst-fgroup ${g === "To fill in" ? "is-free" : ""}`}>
                        <h4>{g}</h4>
                        {fields.filter((f) => f.group === g).map((f) => {
                          const v = doc.values?.[f.key];
                          const changed = v !== undefined;
                          const need = f.free && !(v ?? "").trim();
                          const common = {
                            id: `pst-f-${f.key}`, className: `pst-input ${need ? "is-need" : ""}`, value: v ?? f.auto,
                            placeholder: f.free ? "Type the value for this proposal" : "Empty",
                            onChange: (e: any) => setValue(f.key, e.target.value),
                            onFocus: () => { if (jump?.field !== f.key) jumpTo(f); },
                          };
                          const active = jump?.field === f.key;
                          const spot = active && f.where.length ? f.where[jump!.i] : null;
                          const spotIdx = spot ? plan.findIndex((x) => x.ref === spot.ref) : -1;
                          return (
                            <div key={f.key} className={`pst-field ${changed && !f.free ? "is-changed" : ""} ${active ? "is-active" : ""}`}
                              onClick={(e) => { if ((e.target as HTMLElement).closest("input, textarea, button")) return; jumpTo(f, active); }}>
                              <span className="pst-field-top">
                                <span className="pst-field-l">{f.label}</span>
                                {changed && !f.free && <button type="button" className="pst-mini" onClick={(e) => { e.preventDefault(); setValue(f.key, null); }} title={`Automatic: ${f.auto || "empty"}`}><SIco d="reset" />Auto</button>}
                                {f.where.length > 0 && (
                                  <button type="button" className="pst-goto" onClick={(e) => { e.preventDefault(); jumpTo(f, active); }}
                                    title={f.where.length > 1 ? "Show where it is · click again for the next place" : "Show where it is on the slides"}>
                                    <SIco d="cursor" />
                                    {spotIdx >= 0 ? `Slide ${spotIdx + 1}${f.where.length > 1 ? ` · ${jump!.i + 1}/${f.where.length}` : ""}` : f.where.length > 1 ? `${f.where.length} places` : "Show"}
                                  </button>
                                )}
                              </span>
                              {f.multi || (v ?? f.auto).includes("\n") ? <textarea rows={3} {...common} /> : <input {...common} />}
                            </div>
                          );
                        })}
                      </section>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          </div>
        )}
      </div>
      {fieldsFor && <FieldPicker anchor={fieldsFor.anchor} onPick={insertField} onClose={() => setFieldsFor(null)} />}
      {tplAsk && (
        <div className="pst-tpl-back" onMouseDown={(e) => { if (e.target === e.currentTarget && tplState !== "saving") setTplAsk(false); }}>
          <div className="pst-tpl" role="dialog" aria-modal="true" aria-label="Save layout to template">
            <span className="pst-tpl-ico"><SIco d="up" /></span>
            <h3>Save this layout to the template?</h3>
            <p>Every new proposal made from <b>{deck?.name}</b> will start with it.</p>
            <ul className="pst-tpl-list">
              {layoutSummary.moved > 0 && <li><b>{layoutSummary.moved}</b> box{layoutSummary.moved === 1 ? "" : "es"} moved or resized</li>}
              {layoutSummary.removed > 0 && <li><b>{layoutSummary.removed}</b> box{layoutSummary.removed === 1 ? "" : "es"} removed</li>}
              {layoutSummary.added > 0 && <li><b>{layoutSummary.added}</b> box{layoutSummary.added === 1 ? "" : "es"} added</li>}
              {layoutSummary.styled > 0 && <li><b>{layoutSummary.styled}</b> box{layoutSummary.styled === 1 ? "" : "es"} restyled or reordered</li>}
              <li className="is-dim">on slide{layoutSummary.slides.length === 1 ? "" : "s"} {layoutSummary.slides.join(", ")} of the deck</li>
            </ul>
            <p className="pst-tpl-note">The template keeps its own words and {"{{fields}}"}; the values and texts you typed for this client stay in this proposal only.</p>
            {tplErr && <p className="pst-tpl-err">{tplErr}</p>}
            <div className="pst-tpl-btns">
              <button type="button" className="pst-ghost" onClick={() => setTplAsk(false)} disabled={tplState === "saving"}>Cancel</button>
              <button type="button" className="pst-primary" onClick={saveLayoutToTemplate} disabled={tplState === "saving"}>
                {tplState === "saving" ? <><span className="pst-spin is-light" />Saving…</> : <>Save to template</>}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}

/** Status shown to people: "paused" is called "hold" (the stored value stays "paused"). */
const statusText = (s: string | null | undefined) => (s === "paused" ? "hold" : s ?? "");

/**
 * The deal's people: its contacts first, then the rest of the company's
 * contacts (one click adds them to the deal).
 */
/** Small "links" menu: a chevron that opens every place you can jump to. */
type QuickLink = { label: string; sub?: string; icon: string; href?: string; ext?: boolean; onClick?: () => void; danger?: boolean };
const QL_ICON: Record<string, string> = {
  open: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3",
  phone: "M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6",
  globe: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z",
  linkedin: "M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6zM2 9h4v12H2zM4 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  building: "M3 21h18M5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M16 9h3a2 2 0 0 1 2 2v10M9 7h3M9 11h3M9 15h3",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  remove: "M18 6 6 18M6 6l12 12",
  pin: "M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0zM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
};
const QlIco = ({ n, s = 14 }: { n: string; s?: number }) => (
  <svg viewBox="0 0 24 24" width={s} height={s} fill={n === "linkedin" ? "currentColor" : "none"} stroke={n === "linkedin" ? "none" : "currentColor"} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={QL_ICON[n] ?? QL_ICON.open} /></svg>
);
function LinksMenu({ links, label }: { links: QuickLink[]; label: string }) {
  /* the menu floats over the page (fixed, in a portal), so no card or scroll box can cut it; it opens
     upwards when there's no room below, and closes on scroll / resize */
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ style: CSSProperties; up: boolean }>({ style: {}, up: false });
  const btn = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [open]);
  if (!links.length) return null;
  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!open && btn.current) {
      const r = btn.current.getBoundingClientRect();
      const w = 256, h = links.length * 46 + 14;
      const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
      const up = r.bottom + 6 + h > window.innerHeight - 8 && r.top > h + 14;
      setPos({ up, style: up ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top: r.bottom + 6 } });
    }
    setOpen((v) => !v);
  };
  return (
    <span className="sl-ql">
      <button ref={btn} type="button" className={`sl-ql-btn ${open ? "is-on" : ""}`} onClick={toggle} aria-label={label} title={label} aria-expanded={open}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && createPortal(
        <>
          <span className="sl-ql-scrim" onMouseDown={() => setOpen(false)} />
          <span className={`sl-ql-menu is-float ${pos.up ? "is-up" : ""}`} role="menu" style={pos.style}>
            {links.map((l) => {
              const body = <><span className="sl-ql-ico"><QlIco n={l.icon} /></span><span className="sl-ql-t"><b>{l.label}</b>{l.sub && <small>{l.sub}</small>}</span></>;
              return l.href
                ? <a key={l.label} role="menuitem" className={l.danger ? "is-danger" : undefined} href={l.href} {...(l.ext ? { target: "_blank", rel: "noreferrer" } : {})} onClick={() => setOpen(false)}>{body}</a>
                : <button key={l.label} role="menuitem" type="button" className={l.danger ? "is-danger" : undefined} onClick={() => { setOpen(false); l.onClick?.(); }}>{body}</button>;
            })}
          </span>
        </>,
        document.body,
      )}
    </span>
  );
}
const webHref = (w?: string | null) => { const s = String(w ?? "").trim(); return !s ? "" : /^https?:\/\//i.test(s) ? s : `https://${s}`; };
const telOf = (p?: string | null) => `tel:${String(p ?? "").replace(/[^\d+]/g, "")}`;
/** Everywhere a company can be reached from: Companies, web, LinkedIn, phones, email, map. */
function companyQuickLinks(company: Company, openCompany: () => void): QuickLink[] {
  const coAddr = [company.street, company.addr_number, company.postal_code, company.city, company.country].filter(Boolean).join(" ");
  const li = String((company as any).linkedin ?? "");
  return [
    { label: "Open in Companies", icon: "building", onClick: openCompany },
    ...(company.website ? [{ label: "Website", sub: company.website.replace(/^https?:\/\//i, ""), icon: "globe", href: webHref(company.website), ext: true }] : []),
    ...(li ? [{ label: "LinkedIn", sub: li.replace(/^https?:\/\/(www\.)?linkedin\.com\//i, ""), icon: "linkedin", href: li, ext: true }] : []),
    ...(company.phone ? [{ label: "Call", sub: company.phone, icon: "phone", href: telOf(company.phone) }] : []),
    ...(company.landline ? [{ label: "Call landline", sub: company.landline, icon: "phone", href: telOf(company.landline) }] : []),
    ...(company.email ? [{ label: "Email", sub: company.email, icon: "mail", href: `mailto:${company.email}` }] : []),
    ...(coAddr ? [{ label: "Map", sub: coAddr, icon: "pin", href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coAddr)}`, ext: true }] : []),
  ];
}

function DealPeople({ company, contacts, companyContactIds, dealIds, onChange, readOnly }: {
  company: Company | undefined; contacts: Contact[]; companyContactIds: string[]; dealIds: string[];
  /** A won deal: who is on it can't change any more. */
  readOnly?: boolean;
  onChange: (ids: string[]) => void;
}) {
  const navigate = useNavigate();
  const [showAll, setShowAll] = useState(false);
  const [askOff, setAskOff] = useState<string | null>(null);
  /** Hovering (or focusing) a contact's call / mail button shows that number or address on its second line, with Copy. */
  const [reveal, setReveal] = useState<{ id: string; k: "phone" | "mail" } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => { setCopied(key); window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1400); }).catch(() => {});
  };
  // 25,000 contacts: the lookup is built once per list, not on every render of the deal page.
  const byId = useMemo(() => new Map(contacts.map((c) => [c.id!, c])), [contacts]);
  const onDeal = dealIds.map((id) => byId.get(id)).filter((c): c is Contact => !!c);
  const others = companyContactIds.filter((id) => !dealIds.includes(id)).map((id) => byId.get(id)).filter((c): c is Contact => !!c)
    .sort((a, b) => `${a.first_name} ${a.last_name ?? ""}`.localeCompare(`${b.first_name} ${b.last_name ?? ""}`));
  const othersShown = showAll ? others : others.slice(0, 3);
  const name = (c: Contact) => [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || "Contact";
  const ini = (c: Contact) => name(c).split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const openContact = (c: Contact) => c.id && navigate("/contacts", { state: { focusContactId: c.id } });
  const openCompany = () => company?.id && navigate("/companies", { state: { focusCompanyId: company.id } });
  const contactLinks = (c: Contact): QuickLink[] => [
    { label: "Open in Contacts", icon: "user", onClick: () => openContact(c) },
    ...(c.phone ? [{ label: "Call", sub: c.phone, icon: "phone", href: telOf(c.phone) }] : []),
    ...(c.landline ? [{ label: "Call landline", sub: c.landline, icon: "phone", href: telOf(c.landline) }] : []),
    ...(c.email ? [{ label: "Email", sub: c.email, icon: "mail", href: `mailto:${c.email}` }] : []),
    ...(c.linkedin ? [{ label: "LinkedIn", sub: c.linkedin.replace(/^https?:\/\/(www\.)?linkedin\.com\//i, ""), icon: "linkedin", href: c.linkedin, ext: true }] : []),
    ...(company ? [{ label: `Open ${company.name}`, sub: "in Companies", icon: "building", onClick: openCompany }] : []),
  ];
  const companyLinks: QuickLink[] = company ? companyQuickLinks(company, openCompany) : [];
  /* a person: a round avatar in its own colour (a € badge for the billing contact) · name over role · on the right
     call and mail in one pill (hover one: its number / address takes the second line, with Copy) and ⌄ for the rest —
     taking someone off the deal lives in ⌄ too */
  const AV_TONES = [["#dff4e9", "#0a6a4a"], ["#ecf7cf", "#4d6b12"], ["#e1edfb", "#2a5c94"], ["#ede6fb", "#5b3fa0"], ["#fdebdc", "#9a520c"], ["#fbe3ea", "#a03a5c"]];
  const toneOf = (id: string) => AV_TONES[[...id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7) % AV_TONES.length];
  const row = (c: Contact, inDeal: boolean, i: number) => {
    const [avBg, avInk] = toneOf(c.id ?? name(c));
    const r = reveal?.id === c.id ? reveal?.k ?? null : null;
    const val = r === "phone" ? c.phone : r === "mail" ? c.email : null;
    const key = `${c.id}:${r}`;
    const otherCo = !!(company?.id && c.companyIds?.length && !c.companyIds.includes(company.id));
    const sub = c.position || (otherCo ? "Another company" : c.is_billing ? "Billing contact" : "");
    const links = [
      ...contactLinks(c),
      ...(inDeal && !readOnly ? [{ label: "Take off this deal", icon: "remove", danger: true, onClick: () => setAskOff(c.id!) }] : []),
    ];
    return (
      <div key={c.id} className={`sl-ppl ppc ${inDeal ? "is-deal" : ""} ${r ? "is-reveal" : ""} ${askOff === c.id ? "is-asking" : ""}`}
        style={{ ["--i" as string]: Math.min(i, 10), ["--av-bg" as string]: avBg, ["--av-ink" as string]: avInk } as CSSProperties}
        onMouseLeave={() => setReveal((x) => (x?.id === c.id ? null : x))}>
        <button type="button" className="sl-ppl-av ppc-av" onClick={() => openContact(c)} title="Open in Contacts">
          {ini(c)}
          {c.is_billing && <span className="ppc-bill" title="Billing contact">€</span>}
        </button>
        <button type="button" className="sl-ppl-name" onClick={() => openContact(c)} title="Open in Contacts">
          <span className="ppc-nm">{name(c)}</span>{c.is_billing && <span className="ppc-bill-in" title="Billing contact">€</span>}
        </button>
        {r && val ? (
          <small className={`ppc-l2 ppc-reach is-${r}`} key={key}>
            <a className="ppc-val" href={r === "phone" ? telOf(val) : `mailto:${val}`} title={val}>{val}</a>
            <button type="button" className={`ppc-copy ${copied === key ? "is-done" : ""}`} onClick={() => copy(key, val)} title={copied === key ? "Copied" : "Copy"} aria-label={copied === key ? "Copied" : "Copy"}>
              {copied === key
                ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M5 15V6a2 2 0 0 1 2-2h8" /></svg>}
            </button>
          </small>
        ) : sub ? <small className={`ppc-l2 ${otherCo ? "is-other" : ""}`} key="sub">{sub}</small> : null}
        <span className="sl-ppl-side">
          {askOff === c.id ? (
            <span className="sl-ppl-ask">
              Take off?
              <button type="button" className="is-yes" onClick={() => { setAskOff(null); onChange(dealIds.filter((x) => x !== c.id)); }}>Yes</button>
              <button type="button" onClick={() => setAskOff(null)}>No</button>
            </span>
          ) : (
            <>
              {!inDeal && !readOnly && <button className="sl-ppl-add" onClick={() => onChange([...dealIds, c.id!])}>+ Add</button>}
              {/* one pill: call · mail · ⌄ */}
              <span className="ppc-pill">
                {c.phone && (
                  <a className={`ppc-q ${r === "phone" ? "is-on" : ""}`} href={telOf(c.phone)} aria-label={`Call ${c.phone}`}
                    onMouseEnter={() => setReveal({ id: c.id!, k: "phone" })} onFocus={() => setReveal({ id: c.id!, k: "phone" })}><QlIco n="phone" s={14} /></a>
                )}
                {c.email && (
                  <a className={`ppc-q ${r === "mail" ? "is-on" : ""}`} href={`mailto:${c.email}`} aria-label={`Email ${c.email}`}
                    onMouseEnter={() => setReveal({ id: c.id!, k: "mail" })} onFocus={() => setReveal({ id: c.id!, k: "mail" })}><QlIco n="mail" s={14} /></a>
                )}
                <LinksMenu links={links} label={`More for ${name(c)}`} />
              </span>
            </>
          )}
        </span>
      </div>
    );
  };
  return (
    <FoldPanel className="sl-panel-people" title="Contacts" count={onDeal.length} icon={FOLD_ICON.contacts} tone="#2b6ea3"
      summary={onDeal.length
        ? onDeal.slice(0, 2).map(name).join(", ") + (onDeal.length > 2 ? ` +${onDeal.length - 2}` : "")
        : others.length ? `None yet · ${others.length} at the company` : "None yet"}
      aside={company && (
        <span className="sl-ppl-cohead">
          <button type="button" className="sl-ppl-co" onClick={openCompany} title="Open in Companies"><QlIco n="building" s={12} />{company.name}</button>
          <LinksMenu links={companyLinks} label={`Links for ${company.name}`} />
        </span>
      )}>
      {onDeal.length === 0 && <p className="sl-hint">No contacts on this deal yet{others.length ? " — add one from the company below." : "."}</p>}
      <div className="sl-ppl-list">{onDeal.map((c, i) => row(c, true, i))}</div>
      {others.length > 0 && (
        <>
          <span className="sl-ppl-sep">Also at {company?.name ?? "the company"}</span>
          <div className="sl-ppl-list">{othersShown.map((c, i) => row(c, false, i))}</div>
          {others.length > 3 && <button className="sl-ppl-more" onClick={() => setShowAll((v) => !v)}>{showAll ? "Show fewer" : `Show all ${others.length}`}</button>}
        </>
      )}
    </FoldPanel>
  );
}

/* =====================================================================
   The deal page as a board: every card can be moved and resized, on the
   same grid as the home page, and each card has its own look at each
   size. Saved with the person (prefs.dealBoard): one layout for every deal.
   ===================================================================== */
type DkKey = "activity" | "contacts" | "probability" | "fields" | "calculator" | "proposals" | "files";
type HeroSize = "slim" | "std" | "tall";
interface DealBoard { v: 1; hero: HeroSize; items: BoardItem[] }
const DK_PREF = "dealBoard";
const HERO_SIZES: { k: HeroSize; label: string }[] = [{ k: "slim", label: "Slim" }, { k: "std", label: "Standard" }, { k: "tall", label: "Tall" }];
const DK: Record<DkKey, { title: string; hint: string; icon: string; color: string; def: [number, number]; full: [number, number] }> = {
  activity: { title: "Activity", hint: "Notes, tasks and meetings", icon: "M22 12h-4l-3 9L9 3l-3 9H2", color: "#0a8a5c", def: [14, 17], full: [7, 8] },
  contacts: { title: "Contacts", hint: "The people at the client", icon: FOLD_ICON.contacts, color: "#2b6ea3", def: [10, 6], full: [6, 4] },
  probability: { title: "Close probability", hint: "Sales and management estimates, close date", icon: FOLD_ICON.probability, color: "#0a6f4d", def: [10, 9], full: [6, 6] },
  calculator: { title: "Price Calculator", hint: "Products, services and what the deal is worth", icon: FOLD_ICON.calculator, color: "#0a6f4d", def: [10, 12], full: [6, 6] },
  proposals: { title: "Proposals", hint: "Scenarios to send the client", icon: FOLD_ICON.proposals, color: "#b07514", def: [14, 7], full: [6, 4] },
  files: { title: "Documents", hint: "The files on this deal", icon: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M9 13h6M9 17h4", color: "#5b6cc4", def: [14, 6], full: [6, 4] },
  fields: { title: "Details", hint: "This deal's own fields", icon: FOLD_ICON.details, color: "#4a6b5e", def: [10, 6], full: [6, 4] },
};
const DK_MIN: [number, number] = [4, 3];
/** The rows that fill the screen under the top bar (the row height follows from it). */
const DK_SCREEN_ROWS = 20;
/** Room kept under the last thing in a card (px). */
const DK_FOOT = 18;
const dkKey = (k: string) => (k.endsWith(".mini") ? k.slice(0, -5) : k) as DkKey;
/** Smaller than its "full" size: the card shows its headline figure. */
const dkMini = (it: BoardItem) => { const d = DK[it.key as DkKey]; return !!d && (it.w < d.full[0] || (!it.folded && !it.fitted && it.h < d.full[1])); };
/** The rows a card may grow to: the size it was given (older layouts: its height). */
const dkCap = (it: BoardItem) => it.cap ?? it.h;
/** A collapsed card: just its header (px). */
const DK_FOLD_PX = 60;
/** The card opens collapsed / expanded (chosen while adjusting). */
const withFold = (i: BoardItem, closed: boolean): BoardItem => { const { fold: _f, ...rest } = i; void _f; return closed ? { ...rest, fold: "closed" } : rest; };
const FOLD_PIC = {
  open: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="3.5" width="16" height="17" rx="3" /><path d="M4 8.5h16M8 12.5h8M8 16h5" /></svg>,
  closed: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="8" width="16" height="8" rx="3" /><path d="M9 12h6" /></svg>,
};
function dkDefault(hasFields: boolean): DealBoard {
  const it = (key: DkKey, x: number, y: number, w: number, h: number): BoardItem => ({ id: newId(), key, x, y, w, h });
  const items = [it("activity", 0, 0, 14, 17), it("contacts", 14, 0, 10, 6), it("probability", 14, 6, 10, 9), it("calculator", 14, 15, 10, 12),
    it("proposals", 0, 17, 14, 7), it("files", 0, 24, 14, 6)];
  if (hasFields) items.push(it("fields", 14, 26, 10, 6));
  return { v: 1, hero: "std", items: compactAll(items) };
}
/** A saved layout, checked: unknown cards dropped, sizes kept inside the grid. */
function readDealBoard(v: any, hasFields: boolean): DealBoard | null {
  if (!v || v.v !== 1 || !Array.isArray(v.items)) return null;
  const items: BoardItem[] = v.items
    .filter((i: any, n: number, all: any[]) => i && DK[i.key as DkKey] && (hasFields || i.key !== "fields") && all.findIndex((x: any) => x?.key === i.key) === n)
    .map((i: any) => {
      const d = DK[i.key as DkKey];
      const w = Math.max(DK_MIN[0], Math.min(COLS, Math.round(Number(i.w) || d.def[0])));
      // where a card sits and how tall it is drawn keep their fractions (the board is saved as it looks); its cap is whole rows
      const h = Math.max(1, Math.min(60, Math.round((Number(i.h) || d.def[1]) * 100) / 100));
      const cap = i.cap != null && Number(i.cap) > 0 ? Math.max(DK_MIN[1], Math.min(60, Math.round(Number(i.cap)))) : null;
      return { id: typeof i.id === "string" ? i.id : newId(), key: i.key, x: Math.max(0, Math.min(COLS - w, Math.round(Number(i.x) || 0))), y: Math.max(0, Math.round((Number(i.y) || 0) * 100) / 100), w, h,
        ...(cap != null ? { cap } : {}), ...(i.fold === "closed" ? { fold: "closed" as const } : {}) };
    });
  return { v: 1, hero: v.hero === "slim" || v.hero === "tall" ? v.hero : "std", items: pushDown(items) };
}
const dkIcon = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const DEAL_KIT: BoardKit = {
  // cards stay exactly where they're put (gaps allowed); nothing falls up
  free: true,
  min: () => DK_MIN,
  title: (k) => DK[dkKey(k)]?.title ?? k,
  icon: (k) => dkIcon(DK[dkKey(k)]?.icon ?? ""),
  color: (k) => DK[dkKey(k)]?.color,
  shown: (it) => (dkMini(it) ? `${it.key}.mini` : it.key),
  fig: () => false,
  link: () => false,
  look: (it, pxW) => (dkMini(it) ? "Headline" : pxW < 430 ? "Slim" : pxW >= 1100 ? "Extra wide" : pxW >= 760 ? "Wide" : "Standard"),
  lookTip: (it) => (dkMini(it) ? "Small: it shows the key figures. Make it bigger to work in it." : "How the card looks at this size"),
  cls: (it, pxW, pxH) => ["dk-card", dkMini(it) ? "is-mini" : "", it.folded ? "is-folded" : "", pxW >= 760 ? "dk-wide" : "", pxW >= 1100 ? "dk-xwide" : "", pxW < 430 ? "dk-slim" : "", pxW >= 430 && pxW < 600 ? "dk-narrow" : "", pxH >= 600 ? "dk-tall" : "", pxH < 300 ? "dk-short" : ""].filter(Boolean).join(" "),
  snug: () => false,
  bar: (it, _pxW, ctx) => (dkMini(it) || ctx.stack ? null : (
    <button type="button" className={`hb-bar-btn dk-bar-fold ${it.fold === "closed" ? "is-on" : ""}`} onPointerDown={(e) => e.stopPropagation()}
      title={it.fold === "closed" ? "Opens collapsed: only its header shows until you open it. Click to open it expanded." : "Opens expanded. Click to make it open collapsed."}
      aria-label={it.fold === "closed" ? "Opens collapsed" : "Opens expanded"} aria-pressed={it.fold === "closed"}
      onClick={() => ctx.onChange(ctx.items.map((i) => (i.id === it.id ? withFold(i, it.fold !== "closed") : i)))}>
      {it.fold === "closed" ? FOLD_PIC.closed : FOLD_PIC.open}<span>{it.fold === "closed" ? "Collapsed" : "Expanded"}</span>
    </button>
  )),
  menu: (it, ctx) => (dkMini(it) ? null : (
    <>
      <b className="hb-sizes-h">When a deal opens</b>
      <div className="hb-sizes-lay" role="radiogroup" aria-label="When a deal opens">
        {(["open", "closed"] as const).map((f) => {
          const on = (it.fold === "closed") === (f === "closed");
          return (
            <button key={f} type="button" role="radio" aria-checked={on} className={on ? "is-on" : ""}
              onClick={() => { ctx.onChange(ctx.items.map((i) => (i.id === it.id ? withFold(i, f === "closed") : i))); ctx.close(); }}>
              {FOLD_PIC[f]}<span>{f === "closed" ? "Collapsed" : "Expanded"}</span>
            </button>
          );
        })}
      </div>
    </>
  )),
  presets: (k) => {
    const d = DK[dkKey(k)];
    return [
      { label: "Headline", w: 6, h: 3 }, { label: "Small", w: d.full[0], h: d.full[1] }, { label: "Medium", w: d.def[0], h: d.def[1] },
      { label: "Large", w: Math.min(COLS, d.def[0] + 6), h: d.def[1] + 6 }, { label: "Full width", w: COLS, h: d.def[1] },
    ].filter((p, i, all) => all.findIndex((q) => q.w === p.w && q.h === p.h) === i);
  },
  stackH: (it) => (dkMini(it) ? 124 : Math.max(320, Math.min(720, dkCap(it) * 34))),
  screenRows: DK_SCREEN_ROWS,
  // the size it was given, not the height it happens to be drawn at (folded)
  size: (it) => `${it.w}×${Math.round(it.fitted || it.folded ? dkCap(it) : it.h)}`,
};

export default function TrackingDetail({ tracking, companies, contacts, products, employees, trackingFields = [], salesRoles = [], startWithClient = false, onReady, onBack, onPatch }: {
  tracking: Tracking; companies: Company[]; contacts: Contact[]; products: Product[]; employees: Employee[];
  /** Custom deal fields, shown in the Details card. */
  trackingFields?: TrackingField[];
  /** Sales roles: moving the deal past a role's last phase hands it over. */
  salesRoles?: SalesRole[];
  /** Just dropped on Won from the board and the user chose to create the client: open its form. */
  startWithClient?: boolean;
  /** Called once the page has read what it shows (its notes, tasks, phases, products, people…): the deals page brings it in then, filled. */
  onReady?: () => void;
  onBack: () => void;
  /** The deal's phase or status changed here: the deals page updates its own copy at once (list, board, reopening). */
  onPatch?: (patch: Partial<Tracking>) => void;
}) {
  const navigate = useNavigate();
  const [pendingHandover, setPendingHandover] = useState<{ plan: HandoverPlan; phaseId: string } | null>(null);
  const inactive = useInactiveIds(); // laid-off people aren't offered for the team or @mentions
  // Browser Back returns to the Sales overview instead of leaving the page.
  useBackToClose(`sales-deal-${tracking.id}`, onBack);
  const [phases, setPhases] = useState<Phase[]>([]);
  const [allPhases, setAllPhases] = useState<Phase[]>([]);
  const [curPhase, setCurPhase] = useState<string | null>(tracking.current_phase_id);
  const [status, setStatus] = useState(tracking.status);
  /** moved by hand since it opened: the fresh read below must not undo it */
  const movedRef = useRef(false);
  const patchRef = useRef(onPatch);
  patchRef.current = onPatch;
  // A won deal is kept as it was signed: everything on it can be read, nothing changed
  // (set it back to Active from Actions to edit it again). A boss, an admin or a manager can open it
  // up for changes ("Edit anyway") without reopening it: it stays won.
  const [wonUnlocked, setWonUnlocked] = useState(false);
  useEffect(() => { setWonUnlocked(false); }, [tracking.id, status]);
  const wonLock = status === "won" && !wonUnlocked;
  // The client made from this deal (its signed products point back here, else the same company).
  const [dealClientId, setDealClientId] = useState<string | null>(null);
  useEffect(() => {
    if (status !== "won") { setDealClientId(null); return; }
    let alive = true;
    (async () => {
      const viaLines = (await supabase.from("client_products").select("client_id").eq("tracking_id", tracking.id).not("client_id", "is", null).limit(1)).data?.[0] as any;
      let id: string | null = viaLines?.client_id ?? null;
      if (!id && tracking.company_id) id = ((await supabase.from("clients").select("id").eq("company_id", tracking.company_id).limit(1)).data?.[0] as any)?.id ?? null;
      if (alive) setDealClientId(id);
    })().catch(() => {});
    return () => { alive = false; };
  }, [status, tracking.id, tracking.company_id]);
  const [notes, setNotes] = useState<TrackNote[]>([]);
  const [tasks, setTasks] = useState<TrackTask[]>([]);
  const [meetings, setMeetings] = useState<TrackMeeting[]>([]);
  const [itemsModal, setItemsModal] = useState<null | "notes" | "tasks" | "meetings">(null);
  const [confirmDlg, setConfirmDlg] = useState<null | { title: string; message: string; confirmLabel?: string; onConfirm: () => void }>(null);
  const ask = (opts: { title: string; message: string; confirmLabel?: string; onConfirm: () => void }) => setConfirmDlg(opts);
  const [events, setEvents] = useState<PhaseEvent[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  /** The catalogue roles (Main Consultant, Project Manager, Connector…), to name a service's rates. */
  const [clientRoles, setClientRoles] = useState<ClientRole[]>([]);
  useEffect(() => { loadRoles().then(setClientRoles).catch(() => {}); }, []);
  const [potentials, setPotentials] = useState<PotentialService[]>([]);
  const [tprods, setTProds] = useState<TrackingProduct[]>([]);
  const [calcFor, setCalcFor] = useState<{ kind: "product" | "service"; id: string } | null>(null);
  const [revErr, setRevErr] = useState<string | null>(null);
  const [allPipelines, setAllPipelines] = useState<Pipeline[]>([]);
  const [team, setTeam] = useState<string[]>([]);
  const [owner, setOwner] = useState<string | null>(null);
  /** The sales role each person plays on this deal (when they have several). */
  const [dealRoles, setDealRoles] = useState<Record<string, string>>(tracking.deal_roles ?? {});
  const [me, setMe] = useState<{ id: string; role: string; is_superadmin: boolean } | null>(null);
  const [handoffMenu, setHandoffMenu] = useState(false);
  const [teamMenu, setTeamMenu] = useState(false);
  // the header's status icon menu
  const [stMenu, setStMenu] = useState(false);
  const stRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!stMenu) return;
    const down = (e: MouseEvent) => { if (!stRef.current?.contains(e.target as Node)) setStMenu(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setStMenu(false); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [stMenu]);
  /* ---- the board: saved with the person; while adjusting, a draft ---- */
  const hasFields = trackingFields.length > 0;
  const [dkBoard, setDkBoard] = useState<DealBoard | null>(null);
  const [dkDraft, setDkDraft] = useState<DealBoard | null>(null);
  const [dkAdd, setDkAdd] = useState(false);
  const [dkFlash, setDkFlash] = useState<string | null>(null);
  const [dkPreview, setDkPreview] = useState<BoardItem[] | null>(null);
  const [dkFiles, setDkFiles] = useState<{ name: string; created_at: string }[]>([]);
  const [dkProps, setDkProps] = useState<{ count: number; main: string | null; total: number | null }>({ count: 0, main: null, total: null });
  const [dkCustom, setDkCustom] = useState<Record<string, any> | null | undefined>(tracking.custom);
  useEffect(() => {
    let alive = true;
    loadPrefs().catch(() => ({} as Record<string, any>)).then((p) => {
      if (alive) setDkBoard(readDealBoard(p?.[DK_PREF], hasFields) ?? dkDefault(hasFields));
    });
    return () => { alive = false; };
  }, [hasFields]);
  /** Collapsed right now (each card can be opened / folded; it starts as chosen while adjusting). */
  const [dkFolded, setDkFolded] = useState<Record<string, boolean>>({});
  useEffect(() => { if (dkBoard) setDkFolded(Object.fromEntries(dkBoard.items.filter((i) => i.fold === "closed").map((i) => [i.key, true]))); }, [dkBoard]);
  const dkToggle = (k: string) => setDkFolded((m) => ({ ...m, [k]: !m[k] }));
  const dkEditing = dkDraft !== null;
  const dkLive = dkDraft ?? dkBoard;
  const dkItems = useMemo(() => (dkLive ? pushDown(dkLive.items.filter((i) => hasFields || i.key !== "fields")) : []), [dkLive, hasFields]);
  const heroSize: HeroSize = dkLive?.hero ?? "std";
  /** Folded right now: as the person left it; while adjusting, as the card is set to open. */
  const dkFoldNow = (k: string) => (dkEditing ? dkItems.some((i) => i.key === k && i.fold === "closed") : !!dkFolded[k]);
  /* Adjusting shows the page exactly as it looks: every card the size it was given, folded if it opens
     folded (the ones under it moved up). A card's size (what you pull its edge to, or pick) is kept as its
     cap, and that is the size it has on the page. */
  const dkStart = () => {
    if (!dkBoard) return;
    const all = pushDown(dkBoard.items);
    const shownIds = new Set(dkItems.map((i) => i.id));
    const seen = dkFitWith(all.filter((i) => shownIds.has(i.id)), (i) => i.fold === "closed");
    const byId = new Map(seen.map((i) => [i.id, i]));
    setDkDraft({ ...dkBoard, items: all.map((i) => { const v = byId.get(i.id); return v ? dkStore(v, dkCap(i)) : i; }) });
    setTeamMenu(false);
  };
  /** A card as drawn, kept as the board: where it sits, how tall it is drawn, its cap. */
  const dkStore = (i: BoardItem, cap: number): BoardItem => { const { folded: _a, fitted: _b, ...rest } = i; void _a; void _b; return { ...rest, cap }; };
  /** The board handed back by the grid while adjusting (as drawn): a card whose height changed was resized,
      so that height is its new cap; the others keep theirs. */
  const dkFromShown = (next: BoardItem[]): BoardItem[] => {
    const before = new Map(dkShown.map((i) => [i.id, i]));
    const stored = new Map(dkItems.map((i) => [i.id, i]));
    const out = next.map((i) => {
      const b = before.get(i.id), st = stored.get(i.id);
      const resized = !!b && Math.abs(b.h - i.h) > 1e-6;
      const cap = resized ? Math.max(DK_MIN[1], Math.min(60, Math.round(i.h))) : st ? dkCap(st) : dkCap(i);
      return dkStore(resized ? { ...i, h: cap } : i, cap);
    });
    const ids = new Set(out.map((i) => i.id));
    return [...out, ...(dkDraft?.items ?? []).filter((i) => !ids.has(i.id))];
  };
  const dkFinish = (save: boolean) => {
    if (save && dkDraft) { setDkBoard(dkDraft); savePref(DK_PREF, dkDraft).catch(() => {}); }
    setDkDraft(null); setDkAdd(false); setDkPreview(null);
  };
  const dkChangeItems = (items: BoardItem[]) => setDkDraft((d) => (d ? { ...d, items } : d));
  const dkSetHero = (hero: HeroSize) => setDkDraft((d) => (d ? { ...d, hero } : d));
  const dkRemove = (id: string) => setDkDraft((d) => (d ? { ...d, items: d.items.filter((i) => i.id !== id) } : d));
  /** Every card as high as it can go (the gaps closed). */
  const dkTidy = () => setDkDraft((d) => (d ? { ...d, items: compactAll(d.items) } : d));
  const dkAddCard = (key: DkKey) => {
    if (!dkDraft) return;
    const [w, h] = DK[key].def;
    const at = firstFit(dkItems, w, h);
    const it: BoardItem = { id: newId(), key, x: at.x, y: at.y, w, h };
    setDkDraft({ ...dkDraft, items: pushDown([...dkItems, it]) });
    setDkFlash(it.id); setDkAdd(false);
    window.setTimeout(() => setDkFlash((f) => (f === it.id ? null : f)), 1600);
    window.setTimeout(() => document.querySelector(`.dk-board .hb-card[data-id="${it.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 60);
  };
  const dkHidden = (Object.keys(DK) as DkKey[]).filter((k) => (hasFields || k !== "fields") && !dkItems.some((i) => i.key === k));
  useEffect(() => {
    if (!dkEditing) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".hb-sizes")) { if (dkAdd) setDkAdd(false); else dkFinish(false); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [dkEditing, dkAdd]); // eslint-disable-line react-hooks/exhaustive-deps
  /* row height: from the screen only (never from the layout, so a card is the same size every time you
     come back): DK_SCREEN_ROWS rows fill the height left under the top bar exactly, so a layout that keeps
     within them never scrolls; a longer one does (adjusting marks where the screen ends). Fixed while
     adjusting, so nothing moves under the pointer. */
  const [dkStep, setDkStep] = useState(() => Math.max(32, Math.min(46, Math.round(window.innerHeight / 24))));
  const dkWorkRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (dkEditing) return;
    const fit = () => {
      const work = dkWorkRef.current, board = work?.querySelector<HTMLElement>(".dk-board"), sc = work?.closest<HTMLElement>(".sl-scroll");
      if (!work || !board || !sc) return;
      const top = board.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
      const below = parseFloat(getComputedStyle(work).paddingBottom) || 0;
      const avail = sc.clientHeight - top - below;
      if (avail < 200) return;
      const next = Math.max(28, Math.min(60, Math.floor(((avail + GAP) / DK_SCREEN_ROWS) * 4) / 4));
      setDkStep((cur) => (Math.abs(cur - next) > 0.2 ? next : cur));
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    const sc = dkWorkRef.current?.closest<HTMLElement>(".sl-scroll");
    if (sc) ro?.observe(sc);
    window.addEventListener("resize", fit);
    return () => { ro?.disconnect(); window.removeEventListener("resize", fit); };
  }, [dkEditing, heroSize, !!dkLive]); // eslint-disable-line react-hooks/exhaustive-deps
  // the slots the cards are drawn into
  /* A card is as tall as what it holds, up to the size it was given (its contents scroll past that);
     a collapsed one is just its header. The cards under it move up. While adjusting: the full sizes. */
  const [dkNat, setDkNat] = useState<Record<string, number>>({});
  /** The cards as drawn: each exactly the size it was given (its contents scroll past that); a folded one
      just its header, the cards under it moving up (keeping the gaps). The same while adjusting. */
  const dkFitWith = (list: BoardItem[], foldOf: (i: BoardItem) => boolean): BoardItem[] => flowShown(list, list.map((i) => {
    const d = DK[i.key as DkKey];
    const cap = dkCap(i);
    if (!d || i.w < d.full[0] || cap < d.full[1]) return { ...i, h: cap }; // headline cards keep their size
    if (foldOf(i)) return { ...i, h: Math.min(cap, (DK_FOLD_PX + GAP) / dkStep), folded: true };
    return { ...i, h: cap };
  }));
  const dkShown = useMemo(() => dkFitWith(dkItems, dkEditing ? (i) => i.fold === "closed" : (i) => !!dkFolded[i.key]),
    [dkEditing, dkItems, dkFolded, dkStep]); // eslint-disable-line react-hooks/exhaustive-deps
  /* On a narrow screen the cards stack: each as tall as what it holds (up to 720px), a collapsed one just its header. */
  const dkKit = useMemo<BoardKit>(() => ({
    ...DEAL_KIT,
    stackH: (it) => {
      if (dkMini(it)) return 124;
      if (dkFolded[it.key]) return DK_FOLD_PX;
      const nat = dkNat[it.key];
      return nat ? Math.max(DK_FOLD_PX, Math.min(720, nat)) : DEAL_KIT.stackH(it);
    },
  }), [dkFolded, dkNat]);
  const [dkEls, setDkEls] = useState<Record<string, HTMLElement>>({});
  const dkRefs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  /** How tall each card's contents are (px), so the card can be no taller than that. */
  const dkMeasure = useRef<() => void>(() => {});
  dkMeasure.current = () => {
    const next: Record<string, number> = {};
    for (const it of dkItems) {
      const panel = dkEls[it.id]?.firstElementChild as HTMLElement | null;
      if (!panel || !panel.classList.contains("sl-panel")) continue;
      const region = panel.querySelector<HTMLElement>(":scope > .sl-fold-body, :scope > .ah-body, :scope > .sl-calc-fold, :scope > .tf");
      if (!region || getComputedStyle(region).display === "none") continue;
      const top = region.getBoundingClientRect().top;
      let inner = 0;
      for (const ch of Array.from(region.children) as HTMLElement[]) {
        const cs = getComputedStyle(ch);
        if (cs.display === "none" || cs.position === "fixed" || cs.position === "absolute" || ch.getAttribute("type") === "file") continue;
        const r = ch.getBoundingClientRect();
        const deep = ch.scrollHeight > ch.clientHeight + 1 && /auto|scroll/.test(cs.overflowY) ? ch.scrollHeight - ch.clientHeight : 0;
        const mb = Math.min(24, Math.max(0, parseFloat(cs.marginBottom) || 0));
        inner = Math.max(inner, r.bottom + mb + deep - top + region.scrollTop);
      }
      const pad = parseFloat(getComputedStyle(region).paddingBottom) || 0;
      const panelPad = parseFloat(getComputedStyle(panel).paddingBottom) || 0;
      // never flush with the card's edge: keep a little room under the last thing
      next[it.key] = Math.ceil(panel.offsetHeight - region.clientHeight + inner + pad + Math.max(0, DK_FOOT - pad - panelPad));
    }
    setDkNat((m) => {
      const keys = new Set([...Object.keys(m), ...Object.keys(next)]);
      for (const k of keys) if (Math.abs((m[k] ?? 0) - (next[k] ?? 0)) > 2) return next;
      return m;
    });
  };
  // after every render, and whenever something inside a card changes (lists loading, a line added…)
  useLayoutEffect(() => { dkMeasure.current(); });
  useEffect(() => {
    let raf = 0;
    const run = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; dkMeasure.current(); }); };
    const mo = new MutationObserver(run);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(run) : null;
    Object.values(dkEls).forEach((el) => { mo.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "style"] }); ro?.observe(el); });
    window.addEventListener("resize", run);
    return () => { mo.disconnect(); ro?.disconnect(); window.removeEventListener("resize", run); if (raf) cancelAnimationFrame(raf); };
  }, [dkEls]);
  const dkSlotRef = useCallback((id: string) => {
    let f = dkRefs.current.get(id);
    if (!f) {
      f = (el: HTMLElement | null) => setDkEls((m) => {
        if (el) return m[id] === el ? m : { ...m, [id]: el };
        if (!(id in m)) return m;
        const next = { ...m }; delete next[id]; return next;
      });
      dkRefs.current.set(id, f);
    }
    return f;
  }, []);
  // the top bar's height: pull its bottom edge while adjusting
  const heroDrag = (e: React.PointerEvent) => {
    if (!dkEditing || e.button !== 0) return;
    e.preventDefault();
    const y0 = e.clientY, i0 = HERO_SIZES.findIndex((h) => h.k === heroSize);
    const move = (ev: PointerEvent) => {
      const i = Math.max(0, Math.min(HERO_SIZES.length - 1, i0 + Math.round((ev.clientY - y0) / 46)));
      dkSetHero(HERO_SIZES[i].k);
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const [lossModal, setLossModal] = useState(false);
  const [lossReasons, setLossReasons] = useState<LossReason[]>([]);
  const [lossReason, setLossReasonState] = useState<string>(tracking.loss_reason ?? "");
  const [lossDetails, setLossDetails] = useState<string>(tracking.loss_details ?? "");
  useEffect(() => { listLossReasons().then(setLossReasons).catch(() => {}); }, []);
  const [handoffPicked, setHandoffPicked] = useState<Set<string>>(new Set());
  const [handoffSent, setHandoffSent] = useState(false);
  // Deferred handoff: when the client has to be created first, we stash the
  // destinations here and fire the handoff once the client form is saved.
  const [pendingHandoff, setPendingHandoff] = useState<{ id: string; name: string; services: any[]; potential_value: number }[] | null>(null);
  const [clientFormOpen, setClientFormOpen] = useState(false);
  const [clientPrefill, setClientPrefill] = useState<any>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmServices, setConfirmServices] = useState<ConfirmService[]>([]);
  const [confirmClient, setConfirmClient] = useState<ConfirmClient | null>(null);
  const [confirmSkipPrompt, setConfirmSkipPrompt] = useState(false);
  /** Deal details, revenue, documents, notes and tasks shown in the handoff panel. */
  const [confirmExtras, setConfirmExtras] = useState<HandoffExtras | null>(null);
  const [trackingContactIds, setTrackingContactIds] = useState<string[]>([]);
  // What the page needs before it comes in (see onReady): its own reads, who you are, the deal's people.
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const readyParts = useRef(new Set<string>());
  const partDone = (k: string) => {
    const s = readyParts.current;
    if (s.has("sent")) return;
    s.add(k);
    if (s.has("main") && s.has("me") && s.has("people")) { s.add("sent"); window.setTimeout(() => readyRef.current?.(), 0); }
  };
  useEffect(() => { loadTrackingContactIds(tracking.id).then(setTrackingContactIds).catch(() => {}).finally(() => partDone("people")); }, [tracking.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The deal's contracts (131_contracts.sql): products inside priced by their calculators, the contract's own terms. */
  const [dealContracts, setDealContracts] = useState<DealContract[]>([]);
  const [ctTemplates, setCtTemplates] = useState<ContractTemplate[]>([]);
  const [ctEdit, setCtEdit] = useState<DealContract | null>(null);
  useEffect(() => {
    loadDealContracts(tracking.id).then(setDealContracts).catch(() => {});
    loadContractTemplates().then(setCtTemplates).catch(() => {});
  }, [tracking.id]);
  const [clientCatalog, setClientCatalog] = useState<Product[]>([]);
  const [clientFormMode, setClientFormMode] = useState<"create" | "attach">("create"); // "attach" = scenario C
  /** The deal was just won and its client isn't set up: offer to create it now. */
  const [wonPrompt, setWonPrompt] = useState(false);
  /** The client was created from the won prompt: say so and point at the handoff. */
  const [clientDone, setClientDone] = useState(false);
  const [clientBusy, setClientBusy] = useState(false);
  const [attachClientId, setAttachClientId] = useState<string | null>(null);
  /** Closing for an existing client: the contracts this one can join (136_contract_groups.sql), and the one picked. */
  const [groupOpts, setGroupOpts] = useState<{ value: string; label: string; hint: string }[]>([]);
  const [groupInto, setGroupInto] = useState("");
  useEffect(() => {
    if (!attachClientId) { setGroupOpts([]); setGroupInto(""); return; }
    let alive = true;
    clientContractOptions(attachClientId, tracking.id).then((xs) => { if (alive) setGroupOpts(xs); }).catch(() => {});
    return () => { alive = false; };
  }, [attachClientId, tracking.id]);
  /** The deal's contract (trackings.contract_terms): loaded when a contract step opens. */
  const [contractInit, setContractInit] = useState<ContractTerms | null>(null);
  const [contractMissing, setContractMissing] = useState(false);
  /** A signed contract dropped on the won proposal before the deal's contract existed: it becomes its document. */
  const [signedFileId, setSignedFileId] = useState<string | null>(null);
  /** The contract panel opened on its own: from the deal ("deal"), or as the handoff's step 2 ("handoff"). */
  const [contractOpen, setContractOpen] = useState<null | "deal" | "handoff">(null);
  const [contractBusy, setContractBusy] = useState(false);
  const [contractErr, setContractErr] = useState<string | null>(null);
  /**
   * The guided "deal won" flow: client → contract (+ document) → handoff target → handoff.
   * "won" = started when the deal was won (or a proposal was marked won); "handoff" = from the Handoff button.
   */
  const [flowMode, setFlowMode] = useState<null | "won" | "handoff">(null);
  /** The client already exists: ask whether to set up the contract now. */
  const [contractAsk, setContractAsk] = useState(false);
  /** The flow's last step: where the handoff goes. */
  const [targetOpen, setTargetOpen] = useState(false);
  /** Handed off from the flow: say so. */
  const [flowDone, setFlowDone] = useState<string[] | null>(null);
  /** Order-form details the contract starts from (customer, people, signatories). */
  const [contractDefaults, setContractDefaults] = useState<ContractDefaults | null>(null);
  const [contractDocBusy, setContractDocBusy] = useState(false);
  const [contractDocFile, setContractDocFile] = useState<{ id: string; name: string; storage_path: string } | null>(null);
  const loadContractInit = async () => {
    const r = await loadDealContract(tracking.id).catch(() => ({ terms: null, missing: false }));
    setContractInit(r.terms); setContractMissing(r.missing);
    return r.terms;
  };
  // A won deal shows whether its contract is set up.
  useEffect(() => { if (status === "won") void loadContractInit(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Keep the contract set in the client form on the deal (not fatal when the column isn't there yet). */
  const keepContract = async (terms0: ContractTerms | undefined) => {
    if (!terms0) return;
    const terms = { ...terms0, wonProposalId: wonProposalId ?? terms0.wonProposalId ?? contractInit?.wonProposalId ?? null, documentFileId: terms0.documentFileId ?? contractInit?.documentFileId ?? signedFileId ?? null };
    const err = await saveDealContract(tracking.id, terms).catch((e) => String(e));
    if (err) console.warn("contract not saved on the deal:", err);
    else setContractInit(terms);
  };
  /** A signed product's payment terms from its yearly increases. */
  const scheduleOfProduct = (p: any) => {
    if (p.schedule !== undefined) return p.schedule ?? null;
    if (!p.recurring || !(Number(p.termYears) > 1)) return null;
    const bd = lineBreakdown({ price: p.price, quantity: p.quantity, recurring: p.recurring, period: p.period, term_years: p.termYears, calc_values: p.calcValues, calc_discounts: p.calcDiscounts, calc_rates: p.calcRates, tier_id: p.tierId, increments: p.increments }, productOf(p.productId)?.calculator as Calculator | null, productOf(p.productId)?.tiers?.find((x) => x.id === p.tierId)?.price);
    return incrementsToSchedule(bd.years[0] ?? 0, Number(p.termYears), p.increments);
  };

  // Save the client + project from the form, then fire the deferred handoff.
  const saveClientAndHandoff = async (data: {
    client: { name: string; legalName: string; vatNumber: string; address: any; contacts: any[] };
    products: any[];
    contract?: ContractTerms;
  }) => {
   try {
    await keepContract(data.contract);
    // One client per company: reuse the one already on file (same company, or same name / VAT)
    // instead of creating a duplicate — it keeps its name; only blanks are filled in.
    const known = matchClient(await loadClientIndex(), { companyId: tracking.company_id, name: data.client.name || data.client.legalName, vat: data.client.vatNumber });
    let newClientId = known?.id ?? (globalThis.crypto?.randomUUID?.() ?? String(Math.random()));
    if (known) {
      await adoptClient(known, { companyId: tracking.company_id, legal_name: data.client.legalName || null, vat_number: data.client.vatNumber || null, address: data.client.address });
    } else {
      // Create the client with its legal info. Management builds the SERVICES
      // project from the handoff; the signed PRODUCTS go to client_products.
      const clientRow: any = {
        id: newClientId, name: data.client.name,
        legal_name: data.client.legalName || null,
        vat_number: data.client.vatNumber || null,
        address: data.client.address,
        contacts: data.client.contacts,
      };
      if (tracking.company_id) clientRow.company_id = tracking.company_id;
      const { error: cErr } = await supabase.from("clients").insert(clientRow);
      if (cErr) { alert(`Could not save client: ${cErr.message}`); return; }
    }
    newClientId = String(newClientId);

    // One product-contract row per signed product, with its signing date.
    const pErr = await saveClientProducts(newClientId, tracking.id, data.products.map((p) => ({
      productId: p.productId, price: p.price, quantity: p.quantity, recurring: p.recurring,
      period: p.period, termYears: p.termYears, discountMode: p.discountMode,
      discountValue: p.discountValue, signingDate: p.signingDate,
      startDate: p.startDate, oneTimeFee: p.oneTimeFee, nonTerminableYears: p.nonTerminableYears,
      autoRenew: p.autoRenew, renewYears: p.renewYears, annualIncreasePct: p.annualIncreasePct,
      paymentTermsDays: p.paymentTermsDays, contractRef: p.contractRef, externalRef: p.externalRef,
      // invoiced to another company: its contact; else the client's billing contact for this line
      billingContactName: p.billTo?.companyId ? (p.billTo.contactName || null) : data.client.contacts.find((c: any) => c.id === p.billingContactId)?.name ?? null,
      billingContactEmail: p.billTo?.companyId ? (p.billTo.contactEmail || null) : data.client.contacts.find((c: any) => c.id === p.billingContactId)?.email ?? null,
      billTo: billToRow(p.billTo),
      schedule: scheduleOfProduct(p), breakdown: p.breakdown ?? null,
    })));
    if (pErr) { alert(`Client created, but products failed: ${pErr}`); }
    setDealClientId(newClientId);

    setClientFormOpen(false);
    setClientPrefill(null);
    // Opened from the guided flow: the contract was set in the form's second step → where it goes.
    if (!pendingHandoff && flowMode) { toTargetStep(); return; }
    // Opened from "deal won": the client is ready; the handoff is sent later.
    if (!pendingHandoff) { setClientDone(true); return; }
    // Client now exists → show the SERVICE confirmation before sending, same as
    // the existing-client path. Build the service cards + client details.
    const svcCards: ConfirmService[] = confirmServiceCards();
    setConfirmClient({
      legalName: data.client.legalName, vatNumber: data.client.vatNumber,
      address: data.client.address, contacts: data.client.contacts,
    });
    setConfirmServices(svcCards);
    setConfirmSkipPrompt(true);
    setConfirmOpen(true);
    // pendingHandoff is already stashed; the confirm's onConfirm will send it.
   } catch (err: any) {
     console.error("saveClientAndHandoff failed:", err);
     alert("Could not open the service handoff: " + (err?.message ?? String(err)));
   }
  };

  // Scenario C: the client already exists and is buying NEW products. We don't
  // create a client — we (optionally) revise the one on file and APPEND the new
  // product contracts to it, so the client accumulates products over time.
  const attachClientAndHandoff = async (data: {
    client: { name: string; legalName: string; vatNumber: string; address: any; contacts: any[] };
    products: any[];
    reviseDetails: boolean;
    contract?: ContractTerms;
  }) => {
   try {
    await keepContract(data.contract);
    const clientId = attachClientId;
    if (!clientId) { alert("No existing client to attach to."); return; }

    // Revise the client's stored details only if the user chose "Revise details".
    if (data.reviseDetails) {
      const { error: uErr } = await supabase.from("clients").update({
        legal_name: data.client.legalName || null,
        vat_number: data.client.vatNumber || null,
        address: data.client.address,
        contacts: data.client.contacts,
      }).eq("id", clientId);
      if (uErr) { alert(`Could not update client: ${uErr.message}`); return; }
      // New project contacts (no sourceId) also propagate to the company.
      if (tracking.company_id) await syncNewContactsToCompany(tracking.company_id, data.client.contacts).catch(() => {});
    }

    // Append one product-contract row per NEW product, with its signing date.
    const pErr = await saveClientProducts(clientId, tracking.id, data.products.map((p) => ({
      productId: p.productId, price: p.price, quantity: p.quantity, recurring: p.recurring,
      period: p.period, termYears: p.termYears, discountMode: p.discountMode,
      discountValue: p.discountValue, signingDate: p.signingDate,
      startDate: p.startDate, oneTimeFee: p.oneTimeFee, nonTerminableYears: p.nonTerminableYears,
      autoRenew: p.autoRenew, renewYears: p.renewYears, annualIncreasePct: p.annualIncreasePct,
      paymentTermsDays: p.paymentTermsDays, contractRef: p.contractRef, externalRef: p.externalRef,
      // invoiced to another company: its contact; else the client's billing contact for this line
      billingContactName: p.billTo?.companyId ? (p.billTo.contactName || null) : data.client.contacts.find((c: any) => c.id === p.billingContactId)?.name ?? null,
      billingContactEmail: p.billTo?.companyId ? (p.billTo.contactEmail || null) : data.client.contacts.find((c: any) => c.id === p.billingContactId)?.email ?? null,
      billTo: billToRow(p.billTo),
      schedule: scheduleOfProduct(p), breakdown: p.breakdown ?? null,
    })));
    if (pErr) { alert(`Products failed to save: ${pErr}`); }
    // put inside one of the client's contracts (a group): this deal's contract joins it
    if (!pErr && groupInto) {
      const gErr = await groupContracts(clientId, groupInto, [`t:${tracking.id}`]);
      if (gErr) alert(`Products saved, but the contract couldn't be grouped: ${gErr}`);
    }

    setClientFormOpen(false);
    setClientPrefill(null);
    setAttachClientId(null);
    setClientFormMode("create");
    if (!pendingHandoff && flowMode) { toTargetStep(); return; }
    if (!pendingHandoff) { setClientDone(true); return; }

    // Now confirm the SERVICES tied to the new product, then send the handoff.
    const svcCards: ConfirmService[] = confirmServiceCards();
    setConfirmClient({
      legalName: data.client.legalName, vatNumber: data.client.vatNumber,
      address: data.client.address, contacts: data.client.contacts,
    });
    setConfirmServices(svcCards);
    setConfirmSkipPrompt(true); // client already handled here; confirm just sends services
    setConfirmOpen(true);
   } catch (err: any) {
     console.error("attachClientAndHandoff failed:", err);
     alert("Could not attach products: " + (err?.message ?? String(err)));
   }
  };

  const [handoffs, setHandoffs] = useState<Handoff[]>([]);
  const [assignees, setAssignees] = useState<Record<string, Assignee[]>>({});
  const [companyContactIds, setCompanyContactIds] = useState<string[]>([]);

  const reloadAssignees = async () => {
    const ids = [...notes, ...tasks, ...meetings].map((x: any) => x.id);
    setAssignees(await loadAssignees(tracking.id, ids).catch(() => ({})));
  };

  useEffect(() => {
    const ps: Promise<unknown>[] = [];
    if (tracking.pipeline_id) ps.push(loadPipeline(tracking.pipeline_id).then(({ phases }) => {
      // Display order: normal phases first (as configured), then Won, then Lost.
      const rank = (p: any) => p.sales_outcome === "loss" ? 2 : p.sales_outcome === "win" ? 1 : 0;
      const ordered = [...phases].sort((a, b) => rank(a) - rank(b));
      setAllPhases(ordered);
      setPhases(ordered.filter((p) => p.sales_visible !== false));
    }).catch(() => {}));
    ps.push(Promise.all([loadNotes(tracking.id), loadTasks(tracking.id), loadMeetings(tracking.id)]).then(([n, t, m]) => {
      setNotes(n); setTasks(t); setMeetings(m);
      const ids = [...n, ...t, ...m].map((x: any) => x.id);
      loadAssignees(tracking.id, ids).then(setAssignees).catch(() => {});
      // Meetings deleted or cancelled in Outlook disappear here too.
      syncDeletedMeetingsFromOutlook(tracking.id, m).then(dropGoneMeetings).catch(() => {});
    }).catch(() => {}));
    ps.push(loadPhaseEvents(tracking.id).then(setEvents).catch(() => {}));
    // The deals list can be a step behind (its refresh after a change runs in the background):
    // the phase and status are read fresh here, like the phase dates above.
    ps.push(Promise.resolve(supabase.from("trackings").select("current_phase_id, status").eq("id", tracking.id).maybeSingle()).then(({ data }: any) => {
      if (!data || movedRef.current) return;
      if (data.current_phase_id !== tracking.current_phase_id || data.status !== tracking.status) {
        setCurPhase(data.current_phase_id ?? null); setStatus(data.status);
        patchRef.current?.({ current_phase_id: data.current_phase_id ?? null, status: data.status });
      }
    }).catch(() => {}));
    ps.push(loadServices().then(setServices).catch(() => {}));
    ps.push(listPipelines().then(setAllPipelines).catch(() => {}));
    ps.push(loadPotentialServices(tracking.id).then(setPotentials).catch(() => {}));
    ps.push(loadTrackingProducts(tracking.id).then(setTProds).catch(() => {}));
    ps.push(loadTrackingEmployees(tracking.id).then(setTeam).catch(() => {}));
    ps.push(loadTrackingOwner(tracking.id).then(setOwner).catch(() => {}));
    ps.push(loadTrackingHandoffs(tracking.id).then(setHandoffs).catch(() => {}));
    // contacts already linked to this tracking's company
    if (tracking.company_id) {
      ps.push(Promise.resolve(supabase.from("company_contacts").select("contact_id").eq("company_id", tracking.company_id))
        .then(({ data }: any) => setCompanyContactIds((data ?? []).map((r: any) => r.contact_id)), () => {}));
    }
    void Promise.all(ps).then(() => partDone("main"));
  }, [tracking.id, tracking.pipeline_id, tracking.company_id]);

  useEffect(() => {
    if (curPhase && events.length === 0) {
      stampPhaseEntry(tracking.id, curPhase).then((e) => { if (e) setEvents((xs) => [...xs, e]); }).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curPhase, events.length]);

  const company = companies.find((c) => c.id === tracking.company_id);
  const product = products.find((p) => p.id === tracking.product_id);
  const contactName = (id: string) => {
    const c = contacts.find((x) => x.id === id);
    return c ? [c.first_name, c.last_name].filter(Boolean).join(" ") : "Contact";
  };
  const empName = (id: string) => employees.find((e) => e.id === id)?.name ?? "Employee";

  useEffect(() => { myProfile().then(setMe).catch(() => {}).finally(() => partDone("me")); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const canAssign = isSalesLead(me);
  /** May change a closed deal's details: boss, admin, any manager (or a superadmin). */
  const canEditClosed = !!me && (!!me.is_superadmin || ["boss", "admin"].includes(String(me.role)) || String(me.role ?? "").endsWith("_manager"));
  // Two deal-level close estimates: the rep's own, and the manager/boss override.
  const [repProb, setRepProb] = useState<number | null>(tracking.rep_close_prob ?? null);
  const [mgrProb, setMgrProb] = useState<number | null>(tracking.mgr_close_prob ?? null);
  const [repDate, setRepDate] = useState<string>(tracking.rep_close_date ?? "");
  const [mgrDate, setMgrDate] = useState<string>(tracking.mgr_close_date ?? "");
  /** The day it was actually closed (won / lost). The database stamps it when the status changes; we mirror that here. */
  const [closedOn, setClosedOn] = useState<string>(tracking.close_date ?? "");
  /** Which figure "potential revenue" shows (team setting; anyone can switch their own view). */
  const [revMode, setRevMode] = useRevenueMode();
  /** The calculator's figure before the partners' cut (remembered in this browser). */
  const [revGross, setRevGross] = useRevenueGross();
  const prevStatus = useRef(tracking.status);
  useEffect(() => {
    const was = prevStatus.current; prevStatus.current = status;
    if (was === status) return;
    const closed = (x: string) => x === "won" || x === "lost";
    if (closed(status) && !closed(was) && !closedOn) { const d = new Date().toISOString().slice(0, 10); setClosedOn(d); tracking.close_date = d; }
    if (!closed(status) && closed(was)) { setClosedOn(""); tracking.close_date = null; }
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  const repTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mgrTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveProb = (which: "rep" | "mgr", v: number | null) => {
    const timer = which === "rep" ? repTimer : mgrTimer;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { setDealCloseProb(tracking.id, which, v); }, 350);
  };
  const toggleMember = async (id: string) => {
    const removing = team.includes(id);
    const next = removing ? team.filter((x) => x !== id) : [...team, id];
    setTeam(next);
    if (removing && owner === id) setOwner(null); // owner left the team
    await setTrackingEmployees(tracking.id, next).catch(() => {});
  };
  const pickDealRole = async (id: string, roleId: string) => {
    const next = { ...dealRoles, [id]: roleId };
    setDealRoles(next);
    const err = await saveDealRoles(tracking.id, next);
    if (err) window.alert(`Couldn't save the role: ${err}`);
  };
  const describeDealRole = (r: SalesRole): string | null => {
    const sc = r.scopes.find((x) => x.pipeline_id === tracking.pipeline_id);
    if (!sc) return null;
    const ph = orderPhases(phases).find((x) => x.id === sc.max_phase_id);
    const reach = sc.max_phase_id ? `Sees it up to ${ph?.name ?? "a set phase"}` : "Sees it in every phase";
    const to = sc.handover_to ? employees.find((e) => e.id === sc.handover_to)?.name : null;
    return to && sc.max_phase_id ? `${reach}, then it goes to ${to}` : reach;
  };
  // Clicking the star sets/clears the owner. Adds them to the team first if needed.
  const toggleOwner = async (id: string) => {
    if (owner === id) {
      setOwner(null);
      await setTrackingOwner(tracking.id, null).catch(() => {});
      return;
    }
    if (!team.includes(id)) {
      const next = [...team, id];
      setTeam(next);
      await setTrackingEmployees(tracking.id, next).catch(() => {});
    }
    setOwner(id);
    await setTrackingOwner(tracking.id, id).catch(() => {});
  };
  // The deal's own name (optional) — otherwise it's shown with the client's name.
  const [dealName, setDealNameState] = useState<string>(tracking.deal_name ?? "");
  const [nameEdit, setNameEdit] = useState<string | null>(null);
  const [nameErr, setNameErr] = useState<string | null>(null);
  const clientTitle = company?.name || (tracking.contactIds[0] ? contactName(tracking.contactIds[0]) : "Untitled");
  const title = dealName.trim() || clientTitle;
  const saveDealName = async () => {
    if (nameEdit === null) return;
    const v = nameEdit.replace(/\s+/g, " ").trim();
    const next = v === clientTitle ? "" : v;
    setNameEdit(null);
    if (next === dealName.trim()) return;
    const prev = dealName;
    setDealNameState(next); setNameErr(null);
    const err = await setDealName(tracking.id, next);
    if (err) { setDealNameState(prev); setNameErr(/deal_name/.test(err) ? "Run empower_deal_name.sql in Supabase to name deals." : err); }
  };

  // win/loss phases in this pipeline
  const winPhase = phases.find((p) => p.sales_outcome === "win");
  const lossPhase = phases.find((p) => p.sales_outcome === "loss");

  // Every deal service needs a stable routing id — even a custom one with no
  // catalog service_id — or it can't be matched to a destination or handed off.
  const svcKey = (p: any) => (p.service_id ?? ("psvc:" + p.id)) as string;

  // Only the services that belong to the destinations actually being sent.
  // When re-sending after a dismissal, the picked set is just the dismissed
  // destination(s), so the confirm modal must show only THOSE services — not
  // every service on the deal (which would include the ones already pending in
  // management).
  const confirmServiceCards = (): ConfirmService[] => {
    const picked = handoffTargets.filter((t) => handoffPicked.has(t.id));
    const ids = new Set<string>();
    picked.forEach((tg) => (tg.items ?? []).forEach((it: any) => { if (it.type === "service") ids.add(it.id); }));
    // The version on screen of each line comes first; the others (proposals)
    // can be picked in the handoff panel. The signing date is set there.
    const source = ids.size ? activePotentials.filter((p) => ids.has(svcKey(p))) : activePotentials;
    const card = (p: PotentialService, label: string, group: string): ConfirmService => ({
      key: p.id,
      serviceId: p.service_id ?? "",
      name: p.label || serviceName(p.service_id),
      line: { ...(p as any) },
      calculator: (serviceOf(p.service_id)?.calculator as Calculator | null) ?? null,
      unit: (serviceUnit(p.service_id) === "hour" ? "hour" : "day"),
      minUnit: serviceMin(p.service_id),
      signingDate: contractInit?.signDate || wonDay(),
      contactIds: (((p as any).contact_ids ?? []) as string[]),
      group, versionLabel: label,
    });
    return source.map((p) => {
      const group = p.version_group ?? p.id;
      const grp = groupOf(potentials, group) as PotentialService[];
      const alts = grp.map((v, i) => card(v, `v${i + 1}`, group));
      return { ...card(p, `v${Math.max(0, grp.findIndex((x) => x.id === p.id)) + 1}`, group), alts };
    });
  };
  /** The deal's products with every version, for the handoff panel. */
  const confirmProductCards = (): ConfirmProduct[] => activeTprods.filter((tp) => tp.product_id).map((tp) => {
    const group = tp.version_group ?? tp.id;
    const grp = groupOf(tprods, group) as TrackingProduct[];
    const one = (v: TrackingProduct, i: number) => {
      const prod = productOf(v.product_id);
      return {
        key: v.id, group, productId: v.product_id as string, name: productName(v.product_id), line: { ...(v as any) },
        calculator: (prod?.calculator as Calculator | null) ?? null,
        catalogBase: prod?.tiers?.find((x) => x.id === v.tier_id)?.price,
        versionLabel: `v${i + 1}`,
      };
    };
    const alts = grp.map(one);
    return { ...one(tp, Math.max(0, grp.findIndex((x) => x.id === tp.id))), alts };
  });

  /**
   * Handoff destinations = pipelines referenced by any phase's handover_to.
   *
   * A destination is "recommended" when the handoff phase that points at it
   * lists a product or service this deal actually sold, so the obvious next
   * step is visible without reading every pipeline name.
   */
  const handoffTargets = useMemo(() => {
    const byPipeline = new Map<string, { id: string; name: string; items: { type: string; id: string }[] }>();
    allPhases.filter((ph) => ph.handover_to).forEach((ph) => {
      const id = ph.handover_to as string;
      const entry = byPipeline.get(id) ?? { id, name: allPipelines.find((pl) => pl.id === id)?.name ?? "Pipeline", items: [] };
      entry.items.push(...(ph.items ?? []));
      byPipeline.set(id, entry);
    });

    // Which deal items each destination's phase config claims, and the names
    // actually present on this deal (for the "recommended" badge).
    const matchedOf = (items: { type: string; id: string }[]) => {
      const names: string[] = [];
      items.forEach((it) => {
        if (it.type === "product" && tprods.some((tp) => tp.product_id === it.id)) {
          names.push(products.find((p) => p.id === it.id)?.name ?? "Product");
        }
        if (it.type === "service") {
          const ps = potentials.find((p) => svcKey(p) === it.id);
          if (ps) names.push(ps.label || services.find((s) => s.id === ps.service_id)?.name || "Service");
        }
      });
      return Array.from(new Set(names));
    };

    const arr = Array.from(byPipeline.values())
      .map((e) => ({ id: e.id, name: e.name, items: e.items, matched: matchedOf(e.items) }))
      .sort((a, b) => b.matched.length - a.matched.length || a.name.localeCompare(b.name));

    // Any product/service ON THIS DEAL that no destination's phase config routes
    // is an "orphan" (including custom services with no catalog id). Without this
    // it is silently dropped from the handoff — it still shows in the big confirm,
    // but never reaches management. Attach orphans to the most-recommended
    // destination so the whole deal travels together.
    if (arr.length) {
      const claimed = new Set<string>();
      arr.forEach((e) => e.items.forEach((it) => claimed.add(it.type + ":" + it.id)));
      const orphans: { type: string; id: string }[] = [];
      tprods.forEach((tp) => { if (tp.product_id && !claimed.has("product:" + tp.product_id)) orphans.push({ type: "product", id: tp.product_id }); });
      potentials.forEach((ps) => { const k = svcKey(ps); if (!claimed.has("service:" + k)) orphans.push({ type: "service", id: k }); });
      if (orphans.length) {
        arr[0].items = [...arr[0].items, ...orphans];
        arr[0].matched = matchedOf(arr[0].items);
      }
    }
    return arr;
  }, [allPhases, allPipelines, tprods, potentials, products, services]);
  const canHandoff = status === "won" && handoffTargets.length > 0;

  const curIdx = phases.findIndex((p) => p.id === curPhase);
  // A lost deal stops where it was: the phases it really entered keep their check, the ones after it (and Won) don't.
  const lostAt = (() => {
    if (phases[curIdx]?.sales_outcome !== "loss") return -1;
    const have = new Set(events.map((e) => e.phase_id));
    let m = -1;
    phases.forEach((p, i) => { if (!p.sales_outcome && have.has(p.id)) m = i; });
    return m;
  })();
  // Shared with the overview list (salesApi.trackingPct) so both always agree.
  const pct = trackingPct(phases, curPhase);
  // Close probability from the CURRENT phase (independent of the progress bar).
  const curPhaseObj = curIdx >= 0 ? phases[curIdx] : undefined;
  const closeProb: number | null =
    status === "won" ? 100 :
    status === "lost" ? 0 :
    curPhaseObj?.sales_outcome === "win" ? 100 :
    curPhaseObj?.sales_outcome === "loss" ? 0 :
    curPhaseObj?.close_probability != null ? curPhaseObj.close_probability : null;
  const probTone = closeProb == null ? "none" : closeProb >= 70 ? "hi" : closeProb >= 40 ? "mid" : "lo";
  const phaseEnteredAt = (phaseId: string) => events.find((e) => e.phase_id === phaseId)?.entered_at ?? null;
  // Correct the day a phase was reached by hand (clicking a phase still stamps today).
  const [dateEdit, setDateEdit] = useState<string | null>(null);
  const dateAnchor = useRef<HTMLElement | null>(null);
  const changePhaseDate = async (phaseId: string, day: string) => {
    if (!day) return;
    const iso = new Date(`${day}T12:00:00`).toISOString();
    const ev = await setPhaseEntryDate(tracking.id, phaseId, iso);
    setEvents((xs) => {
      const rest = xs.filter((x) => x.phase_id !== phaseId);
      return [...rest, ev ?? { id: `tmp-${phaseId}`, phase_id: phaseId, entered_at: iso }];
    });
    // The day the deal reached Won (or Lost) IS its close date: one date, shown everywhere.
    const closing = (status === "won" && phaseId === winPhase?.id) || (status === "lost" && phaseId === lossPhase?.id);
    if (closing && day !== closedOn) {
      setClosedOn(day); tracking.close_date = day;
      setDealClosedOn(tracking.id, day).catch(() => {});
    }
  };
  /** Change the close date by hand: the Won / Lost step of the timeline follows. */
  const changeClosedOn = (v: string) => {
    setClosedOn(v); tracking.close_date = v || null;
    setDealClosedOn(tracking.id, v || null).catch(() => {});
    const ph = status === "won" ? winPhase : status === "lost" ? lossPhase : null;
    if (v && ph && events.some((x) => x.phase_id === ph.id)) {
      const iso = new Date(`${v}T12:00:00`).toISOString();
      setEvents((xs) => xs.map((x) => (x.phase_id === ph.id ? { ...x, entered_at: iso } : x)));
      setPhaseEntryDate(tracking.id, ph.id, iso).catch(() => {});
    }
  };

  // Move to a phase. Past the last phase a sales role sees, the deal is handed
  // over first (double confirmation); otherwise it just moves.
  const applyPhase = async (id: string) => {
    if (id === curPhase) return;
    const plan = planHandover({ roles: salesRoles, pipelineId: tracking.pipeline_id, phases, fromPhaseId: curPhase, toPhaseId: id, owner, team, dealRoles });
    if (plan) { setPendingHandover({ plan, phaseId: id }); return; }
    await movePhase(id);
  };
  const confirmHandover = async () => {
    const p = pendingHandover;
    if (!p) return;
    const err = await performHandover(tracking.id, p.plan, {
      phase_id: curPhase, status, total: totalPotential,
      rep_close_prob: repProb, mgr_close_prob: mgrProb, rep_close_date: repDate || null, mgr_close_date: mgrDate || null,
      custom: tracking.custom ?? {},
    });
    if (err) { window.alert(`Couldn't hand the deal over: ${err}`); return; }
    setOwner(p.plan.toProfile);
    setTeam((t) => (t.includes(p.plan.toProfile) ? t : [...t, p.plan.toProfile]));
    await movePhase(p.phaseId);
    setPendingHandover(null);
    // Whoever handed it over no longer sees it live: back to the overview.
    if (me && !canAssign && p.plan.fromIds.includes(me.id)) onBack();
  };

  // Move to a phase, syncing status from the phase's outcome.
  const movePhase = async (id: string) => {
    const newIdx = phases.findIndex((p) => p.id === id);
    movedRef.current = true;
    setCurPhase(id);
    const ph0 = phases.find((p) => p.id === id);
    patchRef.current?.({ current_phase_id: id, status: ph0?.sales_outcome === "win" ? "won" : ph0?.sales_outcome === "loss" ? "lost" : "active" });
    await setTrackingPhase(tracking.id, id);
    // Keep entry dates only up to and including the new current phase; clear later ones.
    // Lost isn't a step after the others: the deal stops where it was, so Won's date goes and nothing is filled in.
    const toLoss = ph0?.sales_outcome === "loss";
    const keepIds = phases.slice(0, newIdx + 1).filter((p) => !(toLoss && p.sales_outcome === "win")).map((p) => p.id);
    const e = await stampPhaseEntry(tracking.id, id);
    await clearPhaseEventsAfter(tracking.id, keepIds);
    // Phases jumped over (first → last, say) take the same date as the one the deal landed on.
    const landedAt = e?.entered_at ?? events.find((x) => x.phase_id === id)?.entered_at ?? new Date().toISOString();
    const have = new Set(events.map((x) => x.phase_id));
    const fromNormal = phases.find((p) => p.id === curPhase && !p.sales_outcome);
    const gaps = toLoss
      ? (fromNormal && !have.has(fromNormal.id) ? [fromNormal.id] : []) // only the phase it was lost in
      : phases.slice(0, newIdx).filter((p) => !p.sales_outcome && !have.has(p.id)).map((p) => p.id);
    const filled = await fillPhaseEntries(tracking.id, gaps, landedAt).catch(() => [] as PhaseEvent[]);
    setEvents((xs) => {
      let next = xs.filter((ev) => ev.phase_id && keepIds.includes(ev.phase_id));
      if (e && !next.find((x) => x.phase_id === id)) next = [...next, e];
      filled.forEach((f) => { if (!next.find((x) => x.phase_id === f.phase_id)) next = [...next, f]; });
      return next;
    });
    const ph = phases.find((p) => p.id === id);
    const next = ph?.sales_outcome === "win" ? "won" : ph?.sales_outcome === "loss" ? "lost" : "active";
    const wasWon = status === "won";
    setStatus(next); await setTrackingStatus(tracking.id, next);
    if (wasWon && next !== "won") { setWonProposalId(null); setPropsReload((n) => n + 1); }
    if (next === "lost") setLossModal(true);
    // Just won: the guided flow — the client (if it isn't set up), its contract, then the handoff.
    if (next === "won" && !wasWon) { await autoWonProposal(); void startWonFlow(); }
  };
  /**
   * Won without picking a proposal: the deal is won with the main one (the one at the top of the list,
   * or the only one), kept as signed like "Won" on a proposal does — the client, contract and handoff read from it.
   */
  const autoWonProposal = async () => {
    try {
      const props = (await listDealProposals(tracking.id).catch(() => null)) ?? [];
      if (!props.length || props.some((p) => !!p.doc?.wonAt)) return;
      const pick = props.find((p) => p.is_main) ?? props[0];
      if (!pick.is_main) { await setMainProposal(tracking.id, pick); applyMainLocally(pick); }
      const doc = { ...(pick.doc ?? {}), wonAt: new Date().toISOString() };
      await saveProposalDoc(pick.id, pick.deck_id ?? null, doc);
      setWonProposalId(pick.id);
      if (pick.doc?.contractFileId) { setSignedFileId(pick.doc.contractFileId); void proposalContractFile({ ...pick, doc }, pick.doc.contractFileId, null); }
      setPropsReload((n) => n + 1);
    } catch { /* the flow still asks */ }
  };

  /** "Won" on a proposal: it is already the main one; the deal moves to Won and the guided flow starts. */
  const [wonProposalId, setWonProposalId] = useState<string | null>(null);
  /** A signed contract was dropped on / taken off a proposal: the won one's file is the deal contract's document too. */
  const proposalContractFile = async (p: DealProposal, fileId: string | null, prevFileId: string | null) => {
    const r = await loadDealContract(tracking.id).catch(() => ({ terms: null as ContractTerms | null, missing: false }));
    const cur = r.terms ?? contractInit;
    const isTheWon = !!p.doc?.wonAt || p.id === wonProposalId || (!!cur?.wonProposalId && cur.wonProposalId === p.id)
      || (status === "won" && p.is_main && !cur?.wonProposalId);
    if (!isTheWon) return;
    if (!cur) { setSignedFileId(fileId); return; }
    // unlinking only clears the deal's document when it was this very file
    if (!fileId && cur.documentFileId && cur.documentFileId !== prevFileId) return;
    const next = { ...cur, documentFileId: fileId, wonProposalId: cur.wonProposalId ?? p.id };
    const e = await saveDealContract(tracking.id, next);
    if (!e) { setContractInit(next); setSignedFileId(null); }
  };
  const wonWithProposal = async (p: DealProposal) => {
    setWonProposalId(p.id);
    // a contract already dropped on this proposal is the deal contract's document
    if (p.doc?.contractFileId) {
      setSignedFileId(p.doc.contractFileId);
      void proposalContractFile({ ...p, doc: { ...(p.doc ?? {}), wonAt: p.doc?.wonAt ?? new Date().toISOString() } }, p.doc.contractFileId, null);
    }
    if (status !== "won" && winPhase) { await applyStatus("won"); return; } // movePhase starts the flow
    void startWonFlow();
  };

  /* ---- the signed contract for the contract step: dropped on the won / main proposal, the deal's contract file, or a signed PDF in Documents ---- */
  const [signedDoc, setSignedDoc] = useState<{ id: string; name: string; storage_path: string } | null>(null);
  const loadSignedDoc = async () => {
    try {
      const ids: string[] = [];
      if (signedFileId) ids.push(signedFileId);
      const props = (await listDealProposals(tracking.id).catch(() => null)) ?? [];
      const wonId = wonProposalId ?? contractInit?.wonProposalId ?? null;
      const won = props.find((p) => p.id === wonId) ?? props.find((p) => !!p.doc?.wonAt) ?? props.find((p) => p.is_main);
      for (const p of [won, ...props.filter((x) => x !== won)]) if (p?.doc?.contractFileId) ids.push(p.doc.contractFileId);
      if (contractInit?.documentFileId) ids.push(contractInit.documentFileId);
      let f: { id: string; name: string; storage_path: string } | null = null;
      if (ids.length) {
        const { data } = await supabase.from("tracking_files").select("id, name, storage_path").in("id", ids);
        const by = new Map(((data ?? []) as any[]).map((x) => [x.id, x]));
        const got = ids.map((i) => by.get(i)).filter(Boolean) as any[];
        f = got.find((x) => /\.pdf$/i.test(x.name)) ?? got[0] ?? null;
      }
      if (!f) {
        const { data } = await supabase.from("tracking_files").select("id, name, storage_path, note").eq("tracking_id", tracking.id).order("created_at", { ascending: false });
        f = ((data ?? []) as any[]).find((x) => /\.pdf$/i.test(x.name) && (/signed contract|contrato firmado/i.test(x.note ?? "") || /signed|firmad|order.?form|contrato|contract/i.test(x.name))) ?? null;
      }
      setSignedDoc(f ? { id: f.id, name: f.name, storage_path: f.storage_path } : null);
    } catch { /* no file: the step offers to attach one */ }
  };
  useEffect(() => { if (contractOpen || clientFormOpen) void loadSignedDoc(); }, [contractOpen, clientFormOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const signedProp: SignedFile | null = useMemo(() => signedDoc
    ? { name: signedDoc.name, open: () => void openTrackingFile(signedDoc.storage_path), load: () => readTrackingFileBytes(signedDoc.storage_path) }
    : null, [signedDoc?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A signed PDF dropped / picked in the contract step: into Documents, linked to the won (or main) proposal. */
  const attachSignedFromStep = async (f: File): Promise<SignedFile | string> => {
    const { file, error } = await uploadTrackingFile(tracking.id, curPhase ?? null, f, f.name, "Signed contract");
    if (error || !file) return error ?? "Could not upload the file.";
    try {
      const props = (await listDealProposals(tracking.id).catch(() => null)) ?? [];
      const wonId = wonProposalId ?? contractInit?.wonProposalId ?? null;
      const p = props.find((x) => x.id === wonId) ?? props.find((x) => !!x.doc?.wonAt) ?? props.find((x) => x.is_main);
      if (p) await saveProposalDoc(p.id, p.deck_id ?? null, { ...(p.doc ?? {}), contractFileId: file.id });
      setPropsReload((n) => n + 1);
    } catch { /* stays in Documents */ }
    setSignedFileId(file.id);
    setSignedDoc({ id: file.id, name: file.name, storage_path: file.storage_path });
    return { name: file.name, open: () => void openTrackingFile(file.storage_path), load: () => readTrackingFileBytes(file.storage_path) };
  };

  // Clicking a status button: sync the phase too.
  const applyStatus = async (s: string) => {
    if (s === "won") {
      if (!winPhase) return;
      await applyPhase(winPhase.id);
    } else if (s === "lost") {
      if (!lossPhase) return;
      await applyPhase(lossPhase.id);
    } else {
      // active/paused: if currently on a win/loss phase, step back to the last normal phase
      const cur = phases.find((p) => p.id === curPhase);
      if (cur?.sales_outcome) {
        const normals = phases.filter((p) => !p.sales_outcome);
        const back = normals[normals.length - 1];
        if (back) { movedRef.current = true; setCurPhase(back.id); patchRef.current?.({ current_phase_id: back.id }); await setTrackingPhase(tracking.id, back.id); }
      }
      movedRef.current = true;
      setStatus(s); patchRef.current?.({ status: s }); await setTrackingStatus(tracking.id, s);
      if (status === "won") { setWonProposalId(null); setPropsReload((n) => n + 1); }
    }
  };

  const remove = () => ask({ title: "Delete deal", message: `The deal “${title}” and its notes, tasks, meetings and files will be permanently removed.`, confirmLabel: "Delete deal", onConfirm: async () => { await deleteTracking(tracking.id); onBack(); } });



  // People available to @-mention: employees (internal) + contacts linked to the client's company.
  const mentionPeople = useMemo<MentionPerson[]>(() => {
    const niceName = (raw: string) => {
      const n = (raw ?? "").trim();
      if (!n || n === "-") return "";
      // If it's an email, use the part before "@" as a friendlier fallback.
      return n.includes("@") ? n.split("@")[0] : n;
    };
    const emps: MentionPerson[] = employees
      .filter((e) => !inactive.has(e.id))
      .map((e) => ({ id: `employee:${e.id}`, name: niceName(e.name), kind: "employee" as const }))
      .filter((e) => e.name);
    const onCompany = new Set(companyContactIds);
    const linked: MentionPerson[] = contacts
      .filter((c) => onCompany.has(c.id!))
      .map((c) => ({ id: `contact:${c.id}`, name: [c.first_name, c.last_name].filter(Boolean).join(" "), kind: "contact" }));
    return [...emps, ...linked];
  }, [employees, contacts, companyContactIds, inactive]);
  // share real names with every read-only mention pill on the page
  useEffect(() => { registerMentionNames(mentionPeople.map((p) => ({ id: p.id, name: p.name }))); }, [mentionPeople]);

  const unassign = async (itemId: string, assigneeId: string) => {
    await removeAssignee(assigneeId);
    setAssignees((prev) => ({ ...prev, [itemId]: (prev[itemId] ?? []).filter((a) => a.id !== assigneeId) }));
  };

  // Extract mention ids still present in the serialized text "@[Name](id)".
  const extractMentions = (t: string): { id: string; name: string }[] => {
    const out: { id: string; name: string }[] = [];
    const re = /@\[([^\]]+)\]\(([^)]+)\)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(t))) out.push({ name: m[1], id: m[2] });
    return out;
  };
  // Convert serialized mentions "@[Name](id)" into plain "@Name" for storage.
  const cleanMentions = (t: string) => cleanMentionsFn(t);

  // Persist the mentions found in the final text against a freshly-created item.
  const persistFromText = async (itemType: string, itemId: string, rawText: string) => {
    const mentions = extractMentions(rawText);
    const seen = new Set<string>();
    const created: any[] = [];
    // Someone already tagged on this item must not be added twice when the
    // text is edited and mentions are typed again.
    const already = new Set(
      (assignees[itemId] ?? []).map((a) => `${a.kind}:${a.kind === "employee" ? a.employee_id : a.contact_id}`),
    );
    for (const mn of mentions) {
      if (seen.has(mn.id)) continue; seen.add(mn.id);
      if (already.has(mn.id)) continue;
      const [kind, refId] = mn.id.split(":") as ["employee" | "contact", string];
      if (!refId) continue;
      const a = await addAssignee(itemType, itemId, kind, refId);
      if (a) created.push(a);
    }
    if (created.length) setAssignees((prev) => ({ ...prev, [itemId]: [...(prev[itemId] ?? []), ...created] }));
  };

  // ---- add handlers ----
  const [newNote, setNewNote] = useState("");
  const submitNote = async () => {
    if (!cleanMentions(newNote).trim()) return;
    const n = await addNote(tracking.id, curPhase, newNote.trim());
    if (n) { setNotes((xs) => [...xs, n]); await persistFromText("note", n.id, newNote); }
    setNewNote("");
  };
  const removeNote = (id: string) => ask({ title: "Delete note", message: "This note will be permanently removed.", confirmLabel: "Delete note", onConfirm: async () => { await deleteNote(id); setNotes((xs) => xs.filter((n) => n.id !== id)); } });
  const editNote = async (id: string, raw: string) => {
    await updateNote(id, raw.trim());
    setNotes((xs) => xs.map((n) => n.id === id ? { ...n, body: raw.trim() } : n));
    await persistFromText("note", id, raw);
  };

  // New task: a name, an optional description, priority, quick/process and when it's due.
  const [newTask, setNewTask] = useState("");
  const [newTaskDesc, setNewTaskDesc] = useState("");
  const [taskPrio, setTaskPrio] = useState<TaskPriority>("normal");
  const [taskKind, setTaskKind] = useState<TaskKind>("quick");
  const [taskDue, setTaskDue] = useState("");        // date "YYYY-MM-DD"
  const [taskDueTime, setTaskDueTime] = useState("18:00");
  /** Steps and template of a task started from a predefined one (Settings → Tasks). */
  const [taskFrom, setTaskFrom] = useState<{ template_id: string; checklist: TaskStep[] } | null>(null);
  const [taskTemplates, setTaskTemplates] = useState<TaskTemplate[]>([]);
  useEffect(() => { void loadTaskTemplates().then(setTaskTemplates); }, []);
  const resetTaskDraft = () => { setNewTask(""); setNewTaskDesc(""); setTaskPrio("normal"); setTaskKind("quick"); setTaskDue(""); setTaskDueTime("18:00"); setTaskFrom(null); };
  const pickTaskTemplate = (t: TaskTemplate) => {
    const f = fromTemplate(t);
    setNewTask(f.title); setNewTaskDesc(f.description); setTaskPrio(f.priority); setTaskKind(f.kind);
    if (f.due_at) { setTaskDue(f.due_at.slice(0, 10)); setTaskDueTime(f.due_at.slice(11, 16)); }
    setTaskFrom({ template_id: t.id, checklist: f.checklist });
  };
  const submitTask = async () => {
    if (!cleanMentions(newTask).trim() || !taskDue) return;
    const dueIso = `${taskDue}T${taskDueTime || "00:00"}:00`;
    const t = await addTask(tracking.id, curPhase, newTask.trim(), dueIso, {
      description: newTaskDesc, priority: taskPrio, kind: taskKind,
      checklist: taskFrom?.checklist ?? [], template_id: taskFrom?.template_id ?? null,
    });
    // @mentions in the name or the description tag those people.
    if (t) { setTasks((xs) => [...xs, t]); await persistFromText("task", t.id, `${newTask}\n${newTaskDesc}`); }
    resetTaskDraft();
  };
  const flipTask = async (t: TrackTask) => {
    const done = !t.done;
    const progress = t.progress ?? 0;
    setTasks((xs) => xs.map((x) => x.id === t.id ? {
      ...x, done, status: done ? "done" : progress > 0 && progress < 100 ? "in_progress" : "todo",
      progress: done ? 100 : progress === 100 ? 0 : progress,
    } : x));
    await toggleTask(t.id, done);
  };
  const removeTask = (id: string) => ask({ title: "Delete task", message: "This task will be permanently removed.", confirmLabel: "Delete task", onConfirm: async () => {
    const e = await deleteTask(id);
    if (e) { window.alert(e); return; }
    setTasks((xs) => xs.filter((t) => t.id !== id));
  } });
  /** Only whoever created a task can delete it. */
  const canDelete = (t: TrackTask) => canDeleteTask(t, me?.id);
  const editTask = async (id: string, raw: string, rawDesc?: string) => {
    const patch: { title: string; description?: string | null } = { title: raw.trim() };
    if (rawDesc !== undefined) patch.description = rawDesc.trim() || null;
    await updateTask(id, patch);
    setTasks((xs) => xs.map((t) => t.id === id ? { ...t, ...patch } : t));
    await persistFromText("task", id, `${raw}\n${rawDesc ?? ""}`);
  };
  // The task panel (same one as on Home): status, %, priority, progress notes.
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  /** The full-window task view, opened from the panel's ⤢ on this task. */
  const [taskWindow, setTaskWindow] = useState<MyTask | null>(null);
  const openTask = tasks.find((t) => t.id === openTaskId) ?? null;
  const asMyTask = (t: TrackTask): MyTask => ({
    ...t, tracking_id: tracking.id, deal: title, company: null, assigned: false,
    priority: t.priority ?? "normal", kind: t.kind ?? "quick",
    status: t.status ?? (t.done ? "done" : "todo"), progress: t.progress ?? (t.done ? 100 : 0), lastNote: null,
  });
  const editTaskDue = async (id: string, dueIso: string | null) => {
    await updateTask(id, { due_at: dueIso });
    setTasks((xs) => xs.map((t) => t.id === id ? { ...t, due_at: dueIso } : t));
  };
  // Overdue = has a deadline in the past and not done.
  const isOverdue = (t: TrackTask) => !t.done && !!t.due_at && new Date(t.due_at).getTime() < Date.now();
  const overdueCount = tasks.filter(isOverdue).length;
  const urgentCount = tasks.filter((t) => !t.done && t.priority === "urgent").length;

  // ---- Proposal generation (PPT / PDF) ----
  const [, setPropBusy] = useState<null | "pptx" | "pdf">(null);
  const [propErr, setPropErr] = useState<string | null>(null);
  const buildProposalData = (sel?: Record<string, { include: boolean; versionId: string }>, phaseOverride?: Record<string, { name: string; days: number; tasks: string[] }[]>,
    /** Filled with the catalogue ids of the products / services, in the order they come out. */
    ids?: { products: string[]; services: string[] }): ProposalData => {
    const co: any = company ?? {};
    const primaryContact = tracking.contactIds[0] ? contacts.find((x) => x.id === tracking.contactIds[0]) : undefined;
    // Resolve which product/service line to use per group: the selected version,
    // or the active one when no selection is given.
    const pickProd = (vg: string) => {
      const chosen = sel?.[`p:${vg}`];
      if (chosen && !chosen.include) return null;
      const grp = groupOf(tprods, vg);
      return (chosen && grp.find((x) => x.id === chosen.versionId)) || activeOfGroup(tprods, vg);
    };
    const pickSvc = (vg: string) => {
      const chosen = sel?.[`s:${vg}`];
      if (chosen && !chosen.include) return null;
      const grp = groupOf(potentials, vg);
      return (chosen && grp.find((x) => x.id === chosen.versionId)) || activeOfGroup(potentials, vg);
    };
    const prodGroups = Array.from(new Set(tprods.map((p) => p.version_group ?? p.id)));
    const svcGroups = Array.from(new Set(potentials.map((p) => p.version_group ?? p.id)));

    const productsOut = prodGroups.map((vg) => pickProd(vg as string)).filter(Boolean).map((tp: any) => {
      const prod = productOf(tp.product_id);
      const tier = prod?.tiers?.find((x) => x.id === tp.tier_id);
      const base = tier?.price;
      const bd = lineBreakdown(tp, prod?.calculator as Calculator | null, base);
      ids?.products.push(tp.product_id ?? "");
      // The contract lengths the plan offers: price per year, before / after each length's discount.
      const annualGross = bd.unitPrice * (tp.recurring && tp.period === "monthly" ? 12 : 1);
      const durs = (tier?.durations ?? []).filter((d) => Number(d.months) > 0);
      const terms = (durs.length ? durs : [{ months: 12, discount_pct: 0 }]).map((d) => {
        const pct = Number(d.discount_pct) || 0;
        return { years: Math.round((Number(d.months) / 12) * 100) / 100, discountPct: pct, annualGross, annual: annualGross * (1 - pct / 100) };
      });
      return {
        terms,
        name: productName(tp.product_id), tier: prod?.tiers?.find((x) => x.id === tp.tier_id)?.name,
        recurring: !!tp.recurring, period: (tp.period as any) ?? "yearly", termYears: Number(tp.term_years ?? 1) || 1,
        unitPrice: bd.unitPrice, qty: Number(tp.quantity ?? 1) || 1,
        rows: bd.rows.map((r) => ({ label: r.label, detail: r.detail, amount: r.amount })),
        discount: bd.discount, total: bd.total, year1: bd.years[0] ?? bd.total,
      };
    });
    // the deal's contracts in it (a saved proposal: the ones it has; otherwise the ones counted on the deal), each as one product
    // line with what it holds as its rows — the product lines a contract holds are already out of the proposal
    const catalog = products as any[];
    const byId = new Map(catalog.map((x: any) => [x.id, x]));
    dealContracts.filter((c) => c.id && (sel?.[`c:${c.id}`] ? sel[`c:${c.id}`].include : !sel && c.active)).forEach((c) => {
      const cf = contractFigures(c.data, catalog);
      const rows = c.data.items.map((it) => { const fi = itemFigure(it, byId.get(it.product_id)); ids?.products.push(it.product_id); return { label: productName(it.product_id), detail: fi.detail, amount: fi.amount }; });
      if (Number(c.data.fee)) rows.push({ label: "Contract fee", detail: "a year", amount: Number(c.data.fee) });
      productsOut.push({
        name: c.name || "Contract", tier: [termLabel(c.data.term), PAY_LABEL[c.data.payment]].filter(Boolean).join(" · "),
        recurring: true, period: "yearly", termYears: cf.termYears || 1, unitPrice: cf.annualList, qty: 1, rows,
        discount: cf.discount, total: cf.total, year1: cf.firstYear,
        terms: [{ years: Math.round((cf.termYears || 1) * 100) / 100, discountPct: cf.durationPct, annualGross: cf.annualList, annual: cf.annualList * (1 - cf.durationPct / 100) }],
      } as any);
    });
    const servicesOut = svcGroups.map((vg) => ({ vg, p: pickSvc(vg as string) })).filter((x) => x.p).map(({ vg, p }: any) => {
      const svc = serviceOf(p.service_id);
      const bd = lineBreakdown(p, svc?.calculator as Calculator | null, undefined, serviceMin(p.service_id));
      ids?.services.push(p.service_id ?? "");
      const unit = (serviceUnit(p.service_id) === "hour" ? "hour" : "day") as "hour" | "day";
      const ov = phaseOverride?.[`s:${vg}`];
      const rateRows = bd.rows.filter((r: any) => r.days && r.days > 0);
      const phases = ov
        ? ov.map((f) => ({ name: f.name, bullets: f.tasks ?? [], days: f.days }))
        : (rateRows.length ? rateRows.map((r: any) => ({ name: r.label, bullets: r.detail ? [r.detail] : [], days: r.days })) : [{ name: p.label || serviceName(p.service_id), bullets: [], days: bd.qty }]);
      // Who does the work: each calculator row's role (Settings), the rest goes to the service's main role.
      const svcRoles = svc?.roles ?? [];
      const mainRole = (svcRoles.find((r) => r.is_main) ?? svcRoles[0])?.role_id || "consultor";
      const varOf = (key: string) => (svc?.calculator as Calculator | null)?.variables.find((v) => (v.id ?? String(v.sort)) === key);
      const byRole = new Map<string, { name: string; days: number; amount: number }>();
      rateRows.forEach((r: any) => {
        const id = varOf(r.key)?.role_id || mainRole;
        const cur = byRole.get(id) ?? { name: roleNameOf(id, clientRoles), days: 0, amount: 0 };
        cur.days += Number(r.days) || 0; cur.amount += Number(r.amount) || 0;
        byRole.set(id, cur);
      });
      const roles = byRole.size
        ? Array.from(byRole.values()).map((r) => ({ name: r.name, days: r.days, rate: r.days ? r.amount / r.days : r.amount }))
        : [{ name: roleNameOf(mainRole, clientRoles), days: bd.qty, rate: bd.qty ? (bd.total + bd.discount) / bd.qty : bd.unitPrice }];
      return {
        roles,
        name: p.label || serviceName(p.service_id), unit, days: bd.qty, rate: bd.unitPrice,
        rows: bd.rows.map((r: any) => ({ label: r.label, detail: r.detail, amount: r.amount, days: r.days })),
        phases, discount: bd.discount, total: bd.total,
      };
    });
    // The totals follow the figure chosen in the calculator (first year / all years, with or without services).
    const termView = revMode === "product_term" || revMode === "all_term", withSvc = revMode === "all_year1" || revMode === "all_term";
    const ptTerm = productsOut.reduce((s, x) => s + x.total, 0), st = servicesOut.reduce((s, x) => s + x.total, 0);
    const pt = termView ? ptTerm : productsOut.reduce((s, x) => s + (x.recurring ? x.year1 : x.total), 0);
    return {
      client: { name: co.name ?? title, legalName: co.legal_name ?? undefined, vat: co.vat_number ?? undefined,
        address: [co.street, co.addr_number, co.postal_code, co.city, co.country].filter(Boolean).join(", ") || undefined,
        contactName: primaryContact ? [primaryContact.first_name, primaryContact.last_name].filter(Boolean).join(" ") : undefined,
        contactRole: primaryContact?.position ?? undefined, contactEmail: primaryContact?.email ?? undefined },
      deal: { title, date: new Date().toISOString().slice(0, 10), ref: tracking.id.slice(0, 8).toUpperCase() },
      products: productsOut, services: servicesOut,
      totals: { products: pt, services: st, discount: productsOut.reduce((s, x) => s + x.discount, 0) + servicesOut.reduce((s, x) => s + x.discount, 0), total: pt + (withSvc ? st : 0),
        basis: revMode, contract: ptTerm + st },
    };
  };
  const [propPick, setPropPick] = useState<null | "pptx" | "pdf">(null);
  const [phaseEditor, setPhaseEditor] = useState<null | { sel: Record<string, { include: boolean; versionId: string }>; services: { key: string; name: string; totalDays: number; minUnit: number; phases: { name: string; percent: number; days: number; tasks: string[] }[] }[] }>(null);

  /** The saved proposal being generated (its document is kept on the deal), or null for a one-off. */
  const propTarget = useRef<DealProposal | null>(null);
  const [propBusyId, setPropBusyId] = useState<string | null>(null);
  const [propsReload, setPropsReload] = useState(0);
  /** The built-in generator's template (Settings › Proposal template). */
  const templateFor = async (_sel: Record<string, { include: boolean; versionId: string }>, _pickedId?: string | null) => loadProposalTemplateFor(null, null);
  const generateWithSel = async (kind: "pptx" | "pdf", sel: Record<string, { include: boolean; versionId: string }>, phaseOverride?: Record<string, { name: string; days: number; tasks: string[] }[]>) => {
    const target = propTarget.current;
    propTarget.current = null;
    setPropBusy(kind); setPropErr(null);
    if (target) setPropBusyId(`${target.id}:${kind}`);
    try {
      const tpl = await templateFor(sel, target?.template_id);
      if (!tpl) { setPropErr("No proposal template configured for your company yet."); return; }
      const { blob, fileName } = await renderProposal(kind, buildProposalData(sel, phaseOverride), tpl.template, target?.name);
      downloadBlob(blob, fileName);
      if (target) {
        // Kept on the deal: it goes with the handoff into the client's folders.
        const { file, error } = await uploadTrackingFile(tracking.id, curPhase, blob, fileName, `Proposal · ${target.name}`);
        if (error || !file) { setPropErr(`Downloaded, but not saved on the deal: ${error ?? "unknown error"}`); return; }
        const f = proposalFigures(target.lines, proposalGroups);
        const { error: e2 } = await saveDealProposal({ ...target, file_id: file.id, gross: f.gross, partner: f.partner, total: f.total, is_main: undefined });
        if (e2) setPropErr(e2);
        setPropsReload((n) => n + 1);
      }
    } catch (e: any) { setPropErr(e?.message ?? "Could not generate the proposal."); }
    finally { setPropBusy(null); setPropBusyId(null); }
  };
  /** Generate a saved proposal: its versions, the lines it leaves out excluded. */
  /** A saved proposal as a selection: its versions; lines it leaves out, and lines kept out of proposals, excluded. */
  const selOfProposal = (p: DealProposal) => {
    const sel: Record<string, { include: boolean; versionId: string }> = {};
    allProposalGroups.forEach((g) => {
      const visible = proposalGroups.includes(g);
      const l = p.lines.find((x) => x.kind === g.kind && x.group === g.group);
      const ok = visible && !!l?.line && g.versions.some((v) => v.id === l.line);
      sel[`${g.kind === "product" ? "p" : g.kind === "contract" ? "c" : "s"}:${g.group}`] = { include: ok, versionId: ok ? l!.line! : g.activeId ?? "" };
    });
    return sel;
  };
  const generateProposalFor = (p: DealProposal, kind: "pptx" | "pdf") => {
    propTarget.current = p;
    doGenerate(kind, selOfProposal(p));
  };

  /** Each included service's phases, from its blueprint (days spread by the blueprint's %). */
  const blueprintPhases = async (sel: Record<string, { include: boolean; versionId: string }>) => {
    const picked = Array.from(new Set(potentials.map((p) => p.version_group ?? p.id)))
      .filter((vg) => sel[`s:${vg}`]?.include !== false)
      .map((vg) => (groupOf(potentials, vg as string).find((x) => x.id === sel[`s:${vg}`]?.versionId)) || activeOfGroup(potentials, vg as string))
      .filter(Boolean) as any[];
    const ids = Array.from(new Set(picked.map((p) => p.service_id).filter(Boolean)));
    const out: Record<string, { name: string; days: number; tasks: string[] }[]> = {};
    if (!ids.length) return out;
    const bps = await loadBlueprintsForServices(ids).catch(() => ({} as Record<string, PhaseBlueprint>));
    picked.forEach((p) => {
      const bp = p.service_id ? bps[p.service_id] : null;
      if (!bp?.phases?.length) return;
      const totalDays = lineBreakdown(p, serviceOf(p.service_id)?.calculator as Calculator | null, undefined, serviceMin(p.service_id)).qty;
      const minUnit = serviceMin(p.service_id) || 0.5;
      out[`s:${p.version_group ?? p.id}`] = bp.phases.map((ph) => ({
        name: ph.name, days: billableQty((totalDays * (ph.percent || 0)) / 100, minUnit), tasks: (ph.tasks ?? []).map((tk) => tk.name),
      }));
    });
    return out;
  };

  // ---- Proposal decks (the company's own PowerPoint) ----
  const [decks, setDecks] = useState<ProposalDeckRow[] | null>(null);
  useEffect(() => { listProposalDecks().then(setDecks).catch(() => setDecks([])); }, []);
  const [studio, setStudio] = useState<null | { proposal: DealProposal; data: ProposalData; productIds: string[]; serviceIds: string[] }>(null);
  /** The proposal / contract as a web document (DocStudio): which proposal, its data and the deal's contract. */
  const [docStudio, setDocStudio] = useState<null | { proposal: DealProposal; data: ProposalData; productIds: string[]; serviceIds: string[]; kind: "proposal" | "contract"; contract: any }>(null);
  const openStudio = async (p: DealProposal, kind: "proposal" | "contract" | "deck" = "proposal") => {
    setPropBusyId(`${p.id}:${kind === "contract" ? "contract" : "studio"}`); setPropErr(null);
    try {
      const sel = selOfProposal(p);
      const phases = await blueprintPhases(sel);
      const ids = { products: [] as string[], services: [] as string[] };
      const data = buildProposalData(sel, phases, ids);
      if (kind === "deck") setStudio({ proposal: p, data, productIds: ids.products, serviceIds: ids.services });
      else {
        const contract = await loadDealContract(tracking.id).then((r) => r.terms).catch(() => null);
        setDocStudio({ proposal: p, data, productIds: ids.products, serviceIds: ids.services, kind, contract });
      }
    } catch (e: any) { setPropErr(e?.message ?? "Could not open the proposal."); }
    finally { setPropBusyId(null); }
  };
  const seller = (() => { const e: any = employees.find((x) => x.id === me?.id); return { name: e?.name, email: e?.email, phone: e?.phone }; })();

  const doGenerate = async (kind: "pptx" | "pdf", sel: Record<string, { include: boolean; versionId: string }>) => {
    setPropPick(null);
    // Only the deck shows phase tables; the PDF stays as-is.
    if (kind === "pptx") {
      // Which service groups are included?
      const svcGroups = Array.from(new Set(potentials.map((p) => p.version_group ?? p.id)))
        .filter((vg) => sel[`s:${vg}`]?.include !== false);
      const picked = svcGroups.map((vg) => {
        const chosen = sel[`s:${vg}`];
        const grp = groupOf(potentials, vg as string);
        return (chosen && grp.find((x) => x.id === chosen.versionId)) || activeOfGroup(potentials, vg as string);
      }).filter(Boolean) as any[];
      const serviceIds = Array.from(new Set(picked.map((p) => p.service_id).filter(Boolean)));
      if (serviceIds.length) {
        setPropBusy("pptx");
        const bps = await loadBlueprintsForServices(serviceIds).catch(() => ({} as Record<string, PhaseBlueprint>));
        setPropBusy(null);
        const editorServices = picked.filter((p) => p.service_id && bps[p.service_id]).map((p) => {
          const bd = lineBreakdown(p, serviceOf(p.service_id)?.calculator as Calculator | null, undefined, serviceMin(p.service_id));
          const totalDays = bd.qty; const minUnit = serviceMin(p.service_id) || 0.5;
          const bp = bps[p.service_id!];
          const phases = bp.phases.map((ph) => ({
            name: ph.name, percent: ph.percent,
            days: billableQty((totalDays * (ph.percent || 0)) / 100, minUnit),
            tasks: (ph.tasks ?? []).map((tk) => tk.name),
          }));
          return { key: `s:${p.version_group ?? p.id}`, name: p.label || serviceName(p.service_id), totalDays, minUnit, phases };
        });
        if (editorServices.length) { setPhaseEditor({ sel, services: editorServices }); return; }
      }
    }
    await generateWithSel(kind, sel);
  };

  const [meetTitle, setMeetTitle] = useState("");
  /** The meeting's own name — what it's called in the calendar, on the deal and in Outlook. */
  const [meetName, setMeetName] = useState("");
  const [meetDate, setMeetDate] = useState("");
  const [meetTime, setMeetTime] = useState("10:00");
  const [meetEnd, setMeetEnd] = useState("11:00");

  /**
   * Writing a note, task or meeting: that box gets the whole column and the
   * other two fold away until it's saved or cancelled. The last box typed in wins.
   */
  type Composer = "notes" | "tasks" | "meetings";
  const [composing, setComposing] = useState<Composer | null>(null);
  const drafts: Record<Composer, boolean> = {
    notes: !!cleanMentions(newNote).trim(),
    tasks: !!cleanMentions(newTask).trim(),
    meetings: !!cleanMentions(meetTitle).trim() || !!cleanMentions(meetName).trim(),
  };
  const lastDrafts = useRef(drafts);
  useEffect(() => {
    const prev = lastDrafts.current;
    lastDrafts.current = drafts;
    const started = (Object.keys(drafts) as Composer[]).find((k) => drafts[k] && !prev[k]);
    if (started) { setComposing(started); return; }
    setComposing((cur) => (cur && drafts[cur] ? cur : (Object.keys(drafts) as Composer[]).find((k) => drafts[k]) ?? null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.notes, drafts.tasks, drafts.meetings]);
  const cancelComposer = (k: Composer) => {
    if (k === "notes") setNewNote("");
    if (k === "tasks") resetTaskDraft();
    if (k === "meetings") { setMeetName(""); setMeetTitle(""); setMeetDate(""); setMeetTime("10:00"); setMeetEnd("11:00"); }
  };
  const composeCancel = (k: Composer) => composing === k && (
    <button type="button" className="sl-compose-x" onClick={() => cancelComposer(k)} title="Discard and show everything again">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      Cancel
    </button>
  );
  /** The activity card: which composer shows (Note / Task / Meeting) and how the history is filtered. */
  const [composeTab, setComposeTab] = useState<Composer>("notes");
  useEffect(() => { if (composing) setComposeTab(composing); }, [composing]);
  const [histFilter, setHistFilter] = useState<"all" | "notes" | "tasks" | "meetings">("all");
  /** Up next / History folded to their headers (kept per browser): the card keeps its size, the composer gets the room. */
  const [actFold, setActFold] = useState<{ next: boolean; hist: boolean }>(() => {
    try { const v = JSON.parse(localStorage.getItem("next.deal.actFold") || "{}"); return { next: !!v.next, hist: !!v.hist }; } catch { return { next: false, hist: false }; }
  });
  /*
   * Folding is animated by hand so nothing jumps: the list's height runs from what it was to what it will be,
   * the composer's height likewise (a note pad grows into the room / gives it back), and anything that
   * changes place without growing (a bar docking to the bottom or leaving it) slides there (FLIP).
   */
  const actBodyRef = useRef<HTMLDivElement | null>(null);
  const actFlip = useRef<{ k: "next" | "hist"; secs: Map<Element, number>; fold: number; compose: number } | null>(null);
  const toggleActFold = (k: "next" | "hist") => {
    const body = actBodyRef.current;
    const still = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (body && !still) {
      const secs = new Map<Element, number>();
      body.querySelectorAll(":scope > .ah-sec").forEach((el) => secs.set(el, el.getBoundingClientRect().top));
      const fb = body.querySelector(`:scope > .ah-${k} .ah-fold-b`);
      const cp = body.querySelector(":scope > .ah-compose");
      actFlip.current = { k, secs, fold: fb ? fb.getBoundingClientRect().height : 0, compose: cp ? cp.getBoundingClientRect().height : 0 };
    }
    setActFold((f) => {
      const v = { ...f, [k]: !f[k] };
      try { localStorage.setItem("next.deal.actFold", JSON.stringify(v)); } catch { /* private mode */ }
      return v;
    });
  };
  useLayoutEffect(() => {
    const was = actFlip.current; actFlip.current = null;
    const body = actBodyRef.current;
    if (!was || !body) return;
    const dur = 520, easing = "cubic-bezier(0.45, 0, 0.2, 1)";
    const clip = (el: HTMLElement, a: Animation) => { el.style.overflow = "hidden"; a.onfinish = a.oncancel = () => { el.style.overflow = ""; }; };
    // the composer: from its old height to its new one
    const cp = body.querySelector<HTMLElement>(":scope > .ah-compose");
    if (cp) {
      const to = cp.getBoundingClientRect().height;
      if (Math.abs(to - was.compose) > 1) {
        // its height alone decides while it runs (not the free space it may grow into)
        cp.style.flex = "none";
        const a = cp.animate([{ height: `${was.compose}px` }, { height: `${to}px` }], { duration: dur, easing });
        clip(cp, a);
        const done = a.onfinish;
        a.onfinish = a.oncancel = (e) => { cp.style.flex = ""; done?.call(a, e as AnimationPlaybackEvent); };
      }
    }
    // the list that folds or opens: its height and its fade
    const fb = body.querySelector<HTMLElement>(`:scope > .ah-${was.k} .ah-fold-b`);
    if (fb) {
      const opening = !body.querySelector(`:scope > .ah-${was.k}.is-folded`);
      const to = opening ? fb.getBoundingClientRect().height : 0;
      clip(fb, fb.animate(
        [{ height: `${was.fold}px`, opacity: opening ? 0 : 1 }, { height: `${to}px`, opacity: opening ? 1 : 0 }],
        { duration: dur, easing },
      ));
    }
    // whatever still jumped (a bar docking or leaving the bottom) slides from where it was
    body.querySelectorAll(":scope > .ah-sec").forEach((el) => {
      const from = was.secs.get(el);
      if (from == null) return;
      const dy = from - el.getBoundingClientRect().top;
      if (Math.abs(dy) > 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }], { duration: dur, easing });
    });
  }, [actFold]);
  const [histShown, setHistShown] = useState(HIST_STEP);
  type ActItem = { k: "note" | "task" | "meeting"; at: string; item: TrackNote | TrackTask | TrackMeeting };
  const meetEnds = (m: TrackMeeting) => new Date(m.end_at || m.meet_at || 0).getTime();
  /** Coming up: open tasks (late first, then by deadline) and meetings still ahead, in date order. */
  const upAll = useMemo<ActItem[]>(() => {
    const now = Date.now();
    const open = tasks.filter((t) => !t.done).map((t) => ({ k: "task" as const, at: t.due_at || "9999", item: t }));
    const ahead = meetings.filter((m) => m.meet_at && meetEnds(m) >= now).map((m) => ({ k: "meeting" as const, at: m.meet_at!, item: m }));
    return [...open, ...ahead].sort((a, b) => a.at.localeCompare(b.at));
  }, [tasks, meetings]); // eslint-disable-line react-hooks/exhaustive-deps
  const upNext = upAll.slice(0, 4);
  const upNextMore = upAll.length - upNext.length;
  /** What already happened, newest first: notes, finished tasks, meetings that took place. */
  const histAll = useMemo<ActItem[]>(() => {
    const now = Date.now();
    return [
      ...notes.map((n) => ({ k: "note" as const, at: n.created_at || "", item: n })),
      ...tasks.filter((t) => t.done).map((t) => ({ k: "task" as const, at: t.due_at || t.created_at || "", item: t })),
      ...meetings.filter((m) => !m.meet_at || meetEnds(m) < now).map((m) => ({ k: "meeting" as const, at: m.meet_at || "", item: m })),
    ].sort((a, b) => b.at.localeCompare(a.at));
  }, [notes, tasks, meetings]); // eslint-disable-line react-hooks/exhaustive-deps
  const histCount = {
    all: histAll.length,
    notes: histAll.filter((x) => x.k === "note").length,
    tasks: histAll.filter((x) => x.k === "task").length,
    meetings: histAll.filter((x) => x.k === "meeting").length,
  };
  const hist = histFilter === "all" ? histAll : histAll.filter((x) => x.k === (histFilter === "notes" ? "note" : histFilter === "tasks" ? "task" : "meeting"));
  /** "Today", "Yesterday", "Tomorrow", or "Mon 26 Oct" (with the year when it isn't this one). */
  const dayLabel = (iso: string) => {
    if (!iso) return "No date";
    const d = new Date(iso); d.setHours(0, 0, 0, 0);
    const t = new Date(); t.setHours(0, 0, 0, 0);
    const diff = Math.round((t.getTime() - d.getTime()) / 864e5);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    if (diff === -1) return "Tomorrow";
    return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== t.getFullYear() ? { year: "numeric" } : {}) });
  };
  const nextMeet = upAll.find((x) => x.k === "meeting")?.item as TrackMeeting | undefined;
  const openTaskCount = tasks.filter((t) => !t.done).length;
  const actSummary = [
    notes.length ? `${notes.length} ${notes.length === 1 ? "note" : "notes"}` : "",
    openTaskCount ? `${openTaskCount} open ${openTaskCount === 1 ? "task" : "tasks"}` : "",
    nextMeet?.meet_at ? `next meeting ${dayLabel(nextMeet.meet_at).replace(/^(Today|Tomorrow)$/, (x) => x.toLowerCase())}` : "",
  ].filter(Boolean).join(" · ") || "Nothing logged yet";
  const [meetKind, setMeetKindRaw] = useState<MeetingKind>("in_person");
  // Online by default: Teams when Outlook is connected, else Google Meet — until a kind is picked by hand.
  const calConn = useCalConn();
  const kindPicked = useRef(false);
  const setMeetKind = (k: MeetingKind) => { kindPicked.current = true; setMeetKindRaw(k); };
  useEffect(() => {
    if (!calConn || kindPicked.current) return;
    setMeetKindRaw(calConn.outlook ? "teams" : calConn.google ? "meet" : "in_person");
  }, [calConn]);
  // Outlook: what happened to the meeting just booked (shown under Schedule).
  const [meetSync, setMeetSync] = useState<{
    id: string; state: "syncing" | "ok" | "err" | "gone"; msg?: string; invited?: number; count?: number;
    /** where it went · the link made (or asked for and not made) */
    outlook?: boolean; google?: boolean; link?: "teams" | "meet" | null; linkSkipped?: "teams" | "meet" | null;
  } | null>(null);
  /** Meetings deleted / cancelled in Outlook: off the list, with a short note saying why. */
  const dropGoneMeetings = (ids: string[]) => {
    if (!ids.length) return;
    const gone = new Set(ids);
    setMeetings((xs) => xs.filter((m) => !gone.has(m.id)));
    setMeetSync({ id: ids[0], state: "gone", count: ids.length });
  };
  // Back from Outlook (tab focused again): check whether any meeting was deleted there.
  const meetingsRef = useRef(meetings);
  meetingsRef.current = meetings;
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== "visible") return;
      syncDeletedMeetingsFromOutlook(tracking.id, meetingsRef.current).then(dropGoneMeetings).catch(() => {});
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => { window.removeEventListener("focus", check); document.removeEventListener("visibilitychange", check); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracking.id]);
  useEffect(() => {
    const on = (e: Event) => {
      const { id, result } = (e as CustomEvent).detail ?? {};
      if (result?.gone) { dropGoneMeetings([id]); return; }
      setMeetings((xs) => xs.map((m) => m.id === id
        ? {
            ...m, outlook_event_id: result?.eventId ?? m.outlook_event_id ?? null, outlook_error: result?.ok ? null : result?.notMine ? null : result?.error ?? null, outlook_syncing: false,
            ...(result?.google != null ? { google: result.google || !!m.google } : {}),
            ...(result?.link !== undefined ? { join_url: result.link } : {}),
          }
        : m));
      setMeetSync((cur) => {
        if (!cur || cur.id !== id) return cur;
        if (result?.notMine) return null;
        if (!result?.ok) return { id, state: "err", msg: result?.error };
        const kind = meetingsRef.current.find((m) => m.id === id)?.kind;
        const online = kind === "teams" || kind === "meet" ? kind : null;
        return {
          id, state: "ok", invited: result.invited ?? 0, outlook: !!result.outlook, google: !!result.google,
          link: online && result.link ? online : null,
          linkSkipped: online === "teams" && result.teamsSkipped ? "teams" : online === "meet" && result.meetSkipped ? "meet" : null,
        };
      });
    };
    window.addEventListener(MEETING_OUTLOOK_EVENT, on);
    return () => window.removeEventListener(MEETING_OUTLOOK_EVENT, on);
  }, []);
  useEffect(() => {
    if (meetSync?.state !== "ok" && meetSync?.state !== "gone") return;
    const t = setTimeout(() => setMeetSync((cur) => (cur?.state === "ok" || cur?.state === "gone" ? null : cur)), 8000);
    return () => clearTimeout(t);
  }, [meetSync]);
  const retryOutlook = (id: string) => {
    setMeetSync({ id, state: "syncing" });
    setMeetings((xs) => xs.map((m) => (m.id === id ? { ...m, outlook_syncing: true, outlook_error: null } : m)));
    void syncMeetingToOutlook(id);
  };
  const submitMeeting = async () => {
    // the name can @-mention too: it is kept (and sent to Outlook) as plain "@Name", and whoever is named is invited
    const name = cleanMentions(meetName).trim();
    if (!name || !meetDate) return;
    if (!spanOk(meetTime, meetEnd)) return;
    const iso = `${meetDate}T${meetTime || "00:00"}:00`;
    const m = await addMeeting(tracking.id, curPhase, meetTitle.trim(), iso, meetKind, `${meetDate}T${meetEnd}:00`, name, meetName);
    if (m) {
      setMeetSync({ id: m.id, state: "syncing" }); setMeetings((xs) => [...xs, m]);
      const raw = `${meetName} ${meetTitle}`;
      if (extractMentions(raw).length) await persistFromText("meeting", m.id, raw);
    }
    setMeetName(""); setMeetTitle(""); setMeetDate(""); setMeetTime("10:00"); setMeetEnd("11:00");
  };
  const removeMeeting = (id: string) => {
    const m = meetings.find((x) => x.id === id);
    ask({
      title: "Delete meeting",
      message: m?.outlook_event_id || m?.google ? "This meeting will be removed here and from your calendar; the people invited are told." : "This meeting will be permanently removed.",
      confirmLabel: "Delete meeting",
      onConfirm: async () => {
        setMeetings((xs) => xs.filter((x) => x.id !== id));
        setMeetSync((cur) => (cur?.id === id ? null : cur));
        await deleteMeeting(id);
      },
    });
  };
  /** Save an edited meeting: text and/or new day, start and end — one update, one Outlook sync. */
  const editMeeting = async (id: string, raw: string, meetAt?: string | null, endAt?: string | null, rawName?: string) => {
    const old = meetings.find((m) => m.id === id);
    const title = raw.trim();
    const titleChanged = title !== (old?.title ?? "").trim();
    const name = rawName === undefined ? undefined : rawName.trim() || null;
    const nameChanged = name !== undefined && name !== (old?.name ?? null);
    const moved = (!!meetAt && meetAt !== old?.meet_at) || (!!endAt && endAt !== old?.end_at);
    if (!titleChanged && !moved && !nameChanged) return;
    await updateMeeting(id, { ...(titleChanged ? { title } : {}), ...(nameChanged ? { name } : {}), ...(moved ? { meet_at: meetAt ?? old?.meet_at ?? null, end_at: endAt ?? null } : {}) });
    setMeetings((xs) => xs.map((m) => (m.id === id ? { ...m, ...(titleChanged ? { title } : {}), ...(nameChanged ? { name } : {}), ...(moved ? { meet_at: meetAt ?? m.meet_at, end_at: endAt ?? m.end_at } : {}), outlook_syncing: !!m.mine } : m))
      .sort((a, b) => (a.meet_at ?? "").localeCompare(b.meet_at ?? "")));
    if (titleChanged) await persistFromText("meeting", id, raw);
  };
  const setMeetingKind = async (id: string, kind: MeetingKind) => {
    const m = meetings.find((x) => x.id === id);
    if (!m || m.kind === kind) return;
    // a new kind can make (or drop) its Teams / Meet link: show how the calendars took it
    if (m.mine) setMeetSync({ id, state: "syncing" });
    setMeetings((xs) => xs.map((x) => x.id === id ? { ...x, kind, outlook_syncing: !!x.mine } : x));
    await updateMeeting(id, { kind });
  };

  // ---- revenue ----
  const serviceName = (id: string | null) => services.find((s) => s.id === id)?.name ?? "Service";
  const serviceUnit = (id: string | null) => services.find((s) => s.id === id)?.rate_unit ?? "day";
  const serviceMin = (id: string | null) => {
    const s = services.find((x) => x.id === id);
    return s?.min_unit ?? (s?.rate_unit === "hour" ? 0.5 : 0.25);
  };
  const productName = (id: string | null) => products.find((p) => p.id === id)?.name ?? "Product";
  const availableProducts = products.filter((p) => !tprods.some((tp) => tp.product_id === p.id));

  const addProduct = async (productId: string) => {
    const prod = products.find((p) => p.id === productId);
    const price = prod?.tiers?.[0]?.price ?? 0;
    // Inherit the recurrence straight from the catalogue so the line is right
    // the moment it appears.
    const row = await addTrackingProduct(tracking.id, productId, price, {
      recurring: prod?.billing === "recurring",
      period: (prod?.billing_period as "monthly" | "yearly") ?? "yearly",
      // A multi-year product starts with its catalogue term and yearly increase (changeable per deal).
      term_years: prod?.billing === "recurring" ? catalogYears(prod) : 1,
    });
    if (row) setTProds((xs) => [...xs, row]);
    const inc = prod?.billing === "recurring" ? catalogIncrements(prod) : null;
    if (row && inc) void patchProduct(row.id, { increments: inc });
  };
  const patchProduct = async (id: string, patch: TermPatch) => {
    setTProds((xs) => xs.map((p) => p.id === id ? { ...p, ...patch } : p));
    const err = await updateTrackingProduct(id, tracking.id, patch);
    setRevErr(err);
    // The optimistic edit above is a lie if the write failed, so put the row back.
    if (err) loadTrackingProducts(tracking.id).then(setTProds).catch(() => {});
  };
  const removeProduct = async (id: string) => {
    await removeTrackingProduct(id, tracking.id);
    setTProds((xs) => xs.filter((p) => p.id !== id));
  };

  const addPotential = async (serviceId: string) => {
    const svc = services.find((s) => s.id === serviceId);
    // A duration calculator bills each role's time at that role's rate, so the
    // line's own rate is the main role's. Flat services keep the sum of their roles.
    const main = svc?.roles?.find((r) => r.is_main) ?? svc?.roles?.[0];
    const price = svc?.calculator?.output_kind === "quantity" && main
      ? Number(main.price) || 0
      : svc?.roles?.reduce((sum: number, r: any) => sum + (r.price || 0), 0) ?? 0;
    const p = await addPotentialService(tracking.id, serviceId, svc?.name ?? null, price);
    if (p) setPotentials((xs) => [...xs, p]);
  };
  const patchPotential = async (id: string, patch: TermPatch) => {
    setPotentials((xs) => xs.map((p) => p.id === id ? { ...p, ...patch } : p));
    const err = await updatePotentialServiceTerm(id, patch);
    setRevErr(err);
    if (err) loadPotentialServices(tracking.id).then(setPotentials).catch(() => {});
  };
  const removePotential = async (id: string) => { await deletePotentialService(id); setPotentials((xs) => xs.filter((p) => p.id !== id)); };

  const productOf = (id: string | null) => products.find((p) => p.id === id);
  const serviceOf = (id: string | null) => services.find((s) => s.id === id);

  // Per-line versioning: lines carry a version_group; only the active one of
  // each group shows and counts. Helpers to navigate versions per card.
  const groupOf = (list: any[], vg: string | null | undefined) =>
    list.filter((x) => (x.version_group ?? x.id) === (vg ?? "__none__"))
      .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  /** The version that counts; none when every version is off (left out by the main proposal). */
  const activeOfGroup = (list: any[], vg: string | null | undefined) => {
    const g = groupOf(list, vg);
    if (g.length && g.every((x) => x.version_active === false)) return undefined;
    return g.find((x) => x.version_active) ?? g[g.length - 1];
  };
  /** Line groups left out of the deal (every version off), to show and bring back. */
  const leftOutGroups = (list: any[]) => Array.from(new Set(list.map((x) => x.version_group ?? x.id)))
    .filter((vg) => !activeOfGroup(list, vg)).map((vg) => ({ vg, rows: groupOf(list, vg) }));
  // The distinct groups, each represented by its active line.
  const activeTprods = (() => {
    const seen = new Set<string>(); const out: TrackingProduct[] = [];
    tprods.forEach((p) => { const vg = p.version_group ?? p.id; if (seen.has(vg)) return; seen.add(vg); const a = activeOfGroup(tprods, vg); if (a) out.push(a); });
    return out;
  })();
  const activePotentials = (() => {
    const seen = new Set<string>(); const out: PotentialService[] = [];
    potentials.forEach((p) => { const vg = p.version_group ?? p.id; if (seen.has(vg)) return; seen.add(vg); const a = activeOfGroup(potentials, vg); if (a) out.push(a); });
    return out;
  })();

  /**
   * Everything else on the deal for the handoff panel: details, the revenue
   * lines as sold, every document (version proposals included), notes, tasks,
   * and the client's own folders to file documents into.
   */
  const buildHandoffExtras = async (): Promise<HandoffExtras> => {
    const phaseName = (id: string | null | undefined) => (id ? allPhases.find((p) => p.id === id)?.name ?? null : null);
    const [files, fresh, cl] = await Promise.all([
      loadAllTrackingFiles(tracking.id).catch(() => []),
      supabase.from("trackings").select("custom").eq("id", tracking.id).maybeSingle().then((r) => (r.data as any)?.custom ?? tracking.custom ?? {}, () => tracking.custom ?? {}),
      tracking.company_id ? supabase.from("clients").select("id").eq("company_id", tracking.company_id).limit(1).then((r) => (r.data ?? [])[0] as any) : Promise.resolve(null),
    ]);
    let folders: string[] = [];
    if (cl?.id) {
      const { data } = await supabase.from("client_folders").select("name").eq("client_id", cl.id).is("parent_id", null).order("sort");
      folders = ((data ?? []) as any[]).map((f) => String(f.name));
    }
    const pct = (n: number | null) => (n == null ? "" : `${n}%`);
    const day = (d: string | null | undefined) => (d ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
    const customVal = (f: TrackingField) => {
      const v = (fresh as any)?.[f.id];
      if (v == null || v === "") return "";
      if (f.type === "boolean") return v ? "Yes" : "No";
      if (f.type === "date") return day(String(v));
      return String(v);
    };
    const fields = [
      { label: "Deal", value: dealName || company?.name || "" },
      { label: "Pipeline", value: allPipelines.find((p) => p.id === tracking.pipeline_id)?.name ?? "" },
      { label: "Phase", value: phaseName(curPhase) ?? "" },
      { label: "Status", value: statusText(status) },
      { label: "Owner", value: owner ? empName(owner) : "" },
      { label: "Team", value: team.map(empName).join(", ") },
      { label: "Deal contacts", value: trackingContactIds.map(contactName).filter(Boolean).join(", ") },
      { label: "Close probability (rep)", value: pct(repProb) },
      { label: "Close probability (manager)", value: pct(mgrProb) },
      { label: "Expected close (rep)", value: day(repDate) },
      { label: "Expected close (manager)", value: day(mgrDate) },
      { label: "Closed on", value: day(closedOn) },
      { label: "Created", value: day(tracking.created_at) },
      ...trackingFields.map((f) => ({ label: f.label, value: customVal(f) })),
    ].filter((f) => f.value);

    const revOf = (l: any, kind: "product" | "service") => {
      const calc = (kind === "product" ? productOf(l.product_id)?.calculator : serviceOf(l.service_id)?.calculator) as Calculator | null;
      const base = kind === "product" ? productOf(l.product_id)?.tiers?.find((x) => x.id === l.tier_id)?.price : undefined;
      const bd = lineBreakdown(l, calc, base, kind === "service" ? serviceMin(l.service_id) : undefined);
      const grp = groupOf(kind === "product" ? tprods : potentials, l.version_group ?? l.id);
      const unit = kind === "service" ? (serviceUnit(l.service_id) === "hour" ? "hours" : "days") : "";
      const summary = l.recurring
        ? `${money(bd.unitPrice)} per ${l.period === "monthly" ? "month" : "year"} ${bd.multiplierLabel ?? ""}`.trim()
        : kind === "service" ? `${bd.qty} ${unit}` : `${money(bd.unitPrice)} x ${Number(l.quantity ?? 1)}`;
      return {
        key: l.id, kind, label: kind === "product" ? productName(l.product_id) : (l.label || serviceName(l.service_id)),
        total: bd.total, gross: bd.gross, discount: bd.discount, summary,
        version: grp.length > 1 ? `v${grp.findIndex((x) => x.id === l.id) + 1} of ${grp.length}` : "",
        rows: bd.rows.map((r) => ({ label: r.label, detail: r.detail, amount: r.amount, discount: r.discount })),
      };
    };
    const revenue = [...activeTprods.map((l) => revOf(l, "product")), ...activePotentials.map((l) => revOf(l, "service"))];

    const docs: HandoffDoc[] = files.map((f): HandoffDoc => {
      const base = { id: f.id, name: f.name, mime: f.mime, size: f.size_bytes, note: f.note, created_at: f.created_at, bucket: "tracking-files", path: f.storage_path };
      if (!f.line_id) return { ...base, group: "deal" as const };
      const prod = tprods.find((x) => x.id === f.line_id);
      const svc = prod ? null : potentials.find((x) => x.id === f.line_id);
      const line: any = prod ?? svc;
      if (!line) return { ...base, group: "revenue" as const, lineLabel: "Removed line", active: false };
      const kind = prod ? "product" as const : "service" as const;
      const list: any[] = prod ? tprods : potentials;
      const grp = groupOf(list, line.version_group ?? line.id);
      const live = activeOfGroup(list, line.version_group ?? line.id);
      return {
        ...base, group: "revenue" as const, kind,
        lineLabel: prod ? productName(line.product_id) : (line.label || serviceName(line.service_id)),
        version: `v${grp.findIndex((x) => x.id === line.id) + 1}`, active: live?.id === line.id,
      };
    }).sort((a, b) => (a.lineLabel ?? "").localeCompare(b.lineLabel ?? "") || (a.version ?? "").localeCompare(b.version ?? ""));

    return {
      deal: { title: dealName || company?.name || "Deal", fields },
      revenue, docs, folders,
      notes: notes.map((n) => ({ id: n.id, body: n.body, created_at: n.created_at, author: n.created_by ? empName(n.created_by) : null, phase: phaseName(n.phase_id) })),
      tasks: tasks.map((t) => ({ id: t.id, title: t.title, description: t.description ?? null, done: t.done, due_at: t.due_at ?? null, status: t.status ?? null, priority: t.priority ?? null, phase: phaseName(t.phase_id) })),
    };
  };
  // Load the extras whenever the handoff panel opens (whichever path opened it).
  useEffect(() => {
    if (!confirmOpen) { setConfirmExtras(null); return; }
    let alive = true;
    buildHandoffExtras().then((x) => { if (alive) setConfirmExtras(x); }).catch((e) => {
      console.error("handoff extras failed:", e);
      if (alive) setConfirmExtras({ deal: { title: "", fields: [] }, revenue: [], docs: [], notes: [], tasks: [], folders: [] });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmOpen]);

  const switchProdVersion = async (vg: string, id: string) => {
    setTProds((xs) => xs.map((x) => (x.version_group ?? x.id) === vg ? { ...x, version_active: x.id === id } : x));
    await setLineVersionActive("tracking_products", vg, id).catch(() => {});
  };
  const switchSvcVersion = async (vg: string, id: string) => {
    setPotentials((xs) => xs.map((x) => (x.version_group ?? x.id) === vg ? { ...x, version_active: x.id === id } : x));
    await setLineVersionActive("tracking_potential_services", vg, id).catch(() => {});
  };
  const newProdVersion = async (sourceId: string, copy: boolean) => {
    const row = await addProductVersion(sourceId, copy).catch(() => null);
    if (row) setTProds((xs) => [...xs.map((x) => x.version_group === row.version_group ? { ...x, version_active: false } : x), row]);
  };
  const newSvcVersion = async (sourceId: string, copy: boolean) => {
    const row = await addServiceVersion(sourceId, copy).catch(() => null);
    if (row) setPotentials((xs) => [...xs.map((x) => x.version_group === row.version_group ? { ...x, version_active: false } : x), row]);
  };

  const productsTotal = activeTprods.reduce((s, p) => {
    const prod = productOf(p.product_id);
    const base = prod?.tiers?.find((x) => x.id === p.tier_id)?.price;
    return s + lineTotal(p, prod?.calculator as Calculator | null, base);
  }, 0);
  const servicesTotal = activePotentials.reduce(
    (s, p) => s + lineTotal(p, serviceOf(p.service_id)?.calculator as Calculator | null, undefined, serviceMin(p.service_id)), 0);
  // contracts: their whole term, or their first year (like a product)
  const activeContracts = dealContracts.filter((c) => c.active);
  const contractsTotal = activeContracts.reduce((s, c) => s + (Number(c.total) || 0), 0);
  const contractsYear1 = activeContracts.reduce((s, c) => s + (Number(c.first_year) || 0), 0);
  const contractsIn = (m: RevenueMode) => (m === "product_term" || m === "all_term" ? contractsTotal : contractsYear1);
  const totalPotential = productsTotal + servicesTotal + contractsTotal;
  /** What the services come to before the partners' cut. */
  const servicesGross = activePotentials.reduce(
    (s, p) => s + lineBreakdown(p, serviceOf(p.service_id)?.calculator as Calculator | null, undefined, serviceMin(p.service_id)).total, 0);
  /** Potential revenue in the chosen view: products' first year or every year, services counted or not, after the partners or before. */
  const productsShown = activeTprods.reduce((s, p) => {
    const prod = productOf(p.product_id);
    return s + lineRevenue("product", lineBreakdown(p, prod?.calculator as Calculator | null, prod?.tiers?.find((x) => x.id === p.tier_id)?.price), revMode, revGross);
  }, 0);
  const servicesCounted = revMode === "all_year1" || revMode === "all_term";
  const servicesShown = servicesCounted ? (revGross ? servicesGross : servicesTotal) : 0;
  const contractsShown = contractsIn(revMode);
  const potentialShown = productsShown + servicesShown + contractsShown;
  /** The same figure in each view (for the figure's menu), after the partners' cut or before it. */
  const modeAmount = (m: RevenueMode, gross = false) => activeTprods.reduce((s, p) => {
    const prod = productOf(p.product_id);
    return s + lineRevenue("product", lineBreakdown(p, prod?.calculator as Calculator | null, prod?.tiers?.find((x) => x.id === p.tier_id)?.price), m, gross);
  }, 0) + contractsIn(m) + (m === "all_year1" || m === "all_term" ? (gross ? servicesGross : servicesTotal) : 0);
  /** The contract panel's lines: the deal's active products and services. */
  const dealContractLines = (): ContractPanelLine[] => [
    ...activeTprods.map((tp): ContractPanelLine => {
      const prod = productOf(tp.product_id);
      return {
        key: tp.id, kind: "product", name: productName(tp.product_id), line: tp,
        calculator: prod?.calculator as Calculator | null, catalogBase: prod?.tiers?.find((x) => x.id === tp.tier_id)?.price,
        tiers: prod?.tiers, partnerItem: { type: "product", id: tp.product_id, broughtBy: company?.partner_id ?? null }, defaultIncrements: catalogIncrements(prod),
      };
    }),
    ...activePotentials.map((p): ContractPanelLine => {
      const svc = serviceOf(p.service_id);
      return {
        key: p.id, kind: "service", name: p.label || serviceName(p.service_id), line: p,
        calculator: svc?.calculator as Calculator | null, minUnit: serviceMin(p.service_id),
        roles: svc?.roles, roleName: (id: string) => roleNameOf(id, clientRoles), unit: (svc?.rate_unit ?? "day") as "hour" | "day",
        partnerItem: { type: "service", id: p.service_id, broughtBy: company?.partner_id ?? null },
      };
    }),
  ];
  /** A change made on the contract goes straight to the deal's line. */
  const contractLineChange = (key: string, patch: TermPatch) => {
    if (tprods.some((x) => x.id === key)) void patchProduct(key, patch);
    else if (potentials.some((x) => x.id === key)) void patchPotential(key, patch);
  };
  /** Save the contract on the deal and carry it to the client's signed products. */
  const saveContract = async (terms0: ContractTerms) => {
    const terms = { ...terms0, wonProposalId: wonProposalId ?? terms0.wonProposalId ?? contractInit?.wonProposalId ?? null, documentFileId: terms0.documentFileId ?? contractInit?.documentFileId ?? signedFileId ?? null };
    setContractBusy(true); setContractErr(null);
    try {
      const err = await saveDealContract(tracking.id, terms);
      if (err) { setContractErr(err); return false; }
      setContractInit(terms);
      if (await hasClientProductsForTracking(tracking.id).catch(() => false)) {
        const items = activeTprods.map((tp) => {
          const prod = productOf(tp.product_id);
          const bd = lineBreakdown(tp, prod?.calculator as Calculator | null, prod?.tiers?.find((x) => x.id === tp.tier_id)?.price);
          const years = Number(tp.term_years) || 1;
          return {
            productId: tp.product_id, termYears: tp.recurring ? years : null, recurring: !!tp.recurring,
            schedule: tp.recurring ? incrementsToSchedule(bd.years[0] ?? 0, years, tp.increments) : null,
            annualIncreasePct: tp.increments?.mode === "pct" ? Number(tp.increments.value) || 0 : null,
            price: Math.round(bd.unitPrice * 100) / 100, quantity: tp.recurring ? 1 : bd.qty,
            breakdown: { version: null, multiplier: bd.multiplierLabel, gross: bd.gross, discount: bd.discount, total: bd.total, years: bd.years, partnerYears: bd.partnerYears,
              rows: bd.rows.map((r) => ({ label: r.label, detail: r.detail, amount: r.amount, discount: r.discount })) },
          };
        });
        const cErr = await applyContractToClientProducts(tracking.id, terms, items);
        if (cErr) console.warn("contract not copied to the client:", cErr);
      }
      return true;
    } finally { setContractBusy(false); }
  };
  /** What partners take from the active lines (already out of the totals above). */
  const partnersTotal = [
    ...activeTprods.map((p) => lineBreakdown(p, productOf(p.product_id)?.calculator as Calculator | null, productOf(p.product_id)?.tiers?.find((x) => x.id === p.tier_id)?.price).partner),
    ...activePotentials.map((p) => lineBreakdown(p, serviceOf(p.service_id)?.calculator as Calculator | null, undefined, serviceMin(p.service_id)).partner),
  ].reduce((a, b) => a + b, 0);
  /** The views of the deal's value (the viewer's own choice, shared by the header and the calculator). */
  const revOptions = [
    ...REVENUE_MODES.map((m) => ({ key: m.value, label: m.label, hint: partnersTotal > 0 ? `${REV_HINT[m.value]} · for us` : REV_HINT[m.value], amount: modeAmount(m.value), on: revMode === m.value && (!revGross || partnersTotal <= 0) })),
    ...(partnersTotal > 0 ? REVENUE_MODES.map((m) => ({ key: `${m.value}|gross`, label: `${m.label} · before partners`, hint: `${REV_HINT[m.value]} · partners' cut not taken off`, amount: modeAmount(m.value, true), on: revMode === m.value && revGross })) : []),
  ];
  const pickRev = (k: string) => { const [m, g] = k.split("|"); setRevMode(m as RevenueMode); setRevGross(g === "gross"); };
  /** The view in a few words: "Year 1", "All years + services"… */
  const revWord = `${revMode === "product_term" || revMode === "all_term" ? "All years" : "Year 1"}${servicesCounted ? " + services" : ""}`;
  /** Every line group with its versions, for building proposals: the deal's contracts first (one "version" each: the contract as it is). */
  const allProposalGroups: PropGroup[] = [
    ...dealContracts.filter((c) => !!c.id).map((c): PropGroup => ({
      kind: "contract", group: c.id!, name: c.name || "Contract", activeId: c.active ? c.id! : null,
      ownerKey: c.template_id ? `contract:${c.template_id}` : null,
      covers: Array.from(new Set((c.data?.items ?? []).map((it) => it.product_id).filter(Boolean))),
      versions: [{ id: c.id!, label: [termLabel(c.data?.term), PAY_LABEL[c.data?.payment] ?? ""].filter(Boolean).join(" · ") || "As it is", total: Number(c.total) || 0, partner: 0, net: Number(c.total) || 0 }],
    })),
    ...Array.from(new Set(tprods.map((p) => p.version_group ?? p.id))).map((vg): PropGroup => {
      const grp = groupOf(tprods, vg); const act = activeOfGroup(tprods, vg);
      return {
        kind: "product", group: vg, name: productName(grp[0]?.product_id ?? null), activeId: act?.id ?? null,
        ownerKey: grp[0]?.product_id ? `product:${grp[0].product_id}` : null,
        versions: grp.map((v, i) => {
          const prod = productOf(v.product_id);
          const bd = lineBreakdown(v, prod?.calculator as Calculator | null, prod?.tiers?.find((x) => x.id === v.tier_id)?.price);
          return { id: v.id, label: `v${i + 1}`, total: bd.total, partner: bd.partner, net: bd.net };
        }),
      };
    }),
    ...Array.from(new Set(potentials.map((p) => p.version_group ?? p.id))).map((vg): PropGroup => {
      const grp = groupOf(potentials, vg); const act = activeOfGroup(potentials, vg);
      return {
        kind: "service", group: vg, name: grp[0]?.label || serviceName(grp[0]?.service_id ?? null), activeId: act?.id ?? null,
        ownerKey: grp[0]?.service_id ? `service:${grp[0].service_id}` : null,
        versions: grp.map((v, i) => {
          const bd = lineBreakdown(v, serviceOf(v.service_id)?.calculator as Calculator | null, undefined, serviceMin(v.service_id));
          return { id: v.id, label: `v${i + 1}`, total: bd.total, partner: bd.partner, net: bd.net };
        }),
      };
    }),
  ];
  /** The groups proposals can use: products / services switched off for proposals (catalogue) stay out of them. */
  const proposalGroups = allProposalGroups.filter((g) => {
    if (g.kind === "contract") { const tid = g.ownerKey?.split(":")[1]; return !tid || ctTemplates.find((t) => t.id === tid)?.in_proposals !== false; }
    const id = g.ownerKey?.split(":")[1];
    const item: any = id ? (g.kind === "product" ? productOf(id) : serviceOf(id)) : null;
    return item?.in_proposals !== false;
  });
  /** A proposal became the main one: show its versions as the active ones. */
  const applyMainLocally = (p: DealProposal) => {
    // undefined = not in the proposal (left as is); null = left out (every version off).
    const pick = (kind: "product" | "service", vg: string) => { const l = p.lines.find((x) => x.kind === kind && x.group === vg); return l ? (l.line ?? null) : undefined; };
    setTProds((xs) => xs.map((x) => { const id = pick("product", x.version_group ?? x.id); return id === undefined ? x : { ...x, version_active: x.id === id }; }));
    setPotentials((xs) => xs.map((x) => { const id = pick("service", x.version_group ?? x.id); return id === undefined ? x : { ...x, version_active: x.id === id }; }));
    // contracts: in the main proposal = counted on the deal
    setDealContracts((xs) => xs.map((c) => { const l = p.lines.find((x) => x.kind === "contract" && x.group === c.id); return l ? { ...c, active: !!l.line } : c; }));
  };
  /** A line left out by the main proposal, back in (its newest version). */
  const includeGroup = (kind: "product" | "service", vg: string, rows: any[]) => {
    const last = rows[rows.length - 1]; if (!last) return;
    if (kind === "product") switchProdVersion(vg, last.id); else switchSvcVersion(vg, last.id);
  };
  const leftOutRows = (kind: "product" | "service", list: any[]) => {
    const out = leftOutGroups(list);
    if (!out.length) return null;
    return (
      <div className="sl-rv-out">
        {out.map(({ vg, rows }) => (
          <div key={vg} className="sl-rv-outrow">
            <span className="sl-rv-outname">{kind === "product" ? productName(rows[0]?.product_id ?? null) : (rows[0]?.label || serviceName(rows[0]?.service_id ?? null))}</span>
            <em>Left out by the main proposal</em>
            {!wonLock && <button type="button" className="sl-rv-tool" onClick={() => includeGroup(kind, vg, rows)}>Include</button>}
          </div>
        ))}
      </div>
    );
  };
  const money = (n: number) =>
    `\u20ac${(Number(n) || 0).toLocaleString("de-DE", { maximumFractionDigits: 0 })}`;

  /**
   * Latest state per destination pipeline. A dismissed handoff is not the same
   * as never having sent one - management looked at it and rejected it - so it
   * is surfaced as a warning rather than silently allowing a resend.
   */
  const handoffState = useMemo(() => {
    const m: Record<string, string> = {};
    handoffs.forEach((h) => {
      if (!h.dest_pipeline_id) return;
      // The database nulls these when the client or project is deleted, so a
      // converted handoff with nothing left behind it is stale, not done.
      const gone = h.status === "converted" && !h.created_project_id && !h.created_client_id;
      m[h.dest_pipeline_id] = gone ? "removed" : h.status;
    });
    return m;
  }, [handoffs]);
  const dismissedTargets = handoffTargets.filter((tg) => handoffState[tg.id] === "dismissed");
  const removedTargets = handoffTargets.filter((tg) => handoffState[tg.id] === "removed");
  const liveHandoffs = handoffs.filter(
    (h) => h.status === "pending" || (h.status === "converted" && (h.created_project_id || h.created_client_id)),
  );

  // Opening the menu pre-ticks whatever this deal actually sold.
  useEffect(() => {
    if (!handoffMenu) return;
    // Never pre-tick something that is already sitting in management.
    setHandoffPicked(new Set(
      handoffTargets
        .filter((t) => t.matched.length && handoffState[t.id] !== "pending" && handoffState[t.id] !== "converted")
        .map((t) => t.id),
    ));
  }, [handoffMenu]);
  // The flow's handoff step pre-ticks the same destinations.
  useEffect(() => {
    if (!targetOpen) return;
    setHandoffPicked(new Set(
      handoffTargets
        .filter((t) => t.matched.length && handoffState[t.id] !== "pending" && handoffState[t.id] !== "converted")
        .map((t) => t.id),
    ));
  }, [targetOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * What each destination receives: the products and services listed on the
   * handoff phase that points at that pipeline, priced from the calculator.
   */
  const destinationsFor = (picked: { id: string; name: string; items?: any[] }[], pots: PotentialService[], prods: TrackingProduct[] = activeTprods) => picked.map((tg) => {
      const ids = new Set((tg.items ?? []).map((it: any) => it.id));
      const lines: any[] = [];

      prods.filter((tp) => tp.product_id && ids.has(tp.product_id)).forEach((tp) => {
        const prod = productOf(tp.product_id);
        const base = prod?.tiers?.find((x) => x.id === tp.tier_id)?.price;
        const bd = lineBreakdown(tp, prod?.calculator as Calculator | null, base);
        lines.push({
          label: productName(tp.product_id), kind: "product",
          price: Math.round(bd.total),
          gross: Math.round(bd.gross), discount: Math.round(bd.discount),
          rows: bd.rows.map((r) => ({ label: r.label, detail: r.detail, amount: r.amount, discount: r.discount })),
        });
      });

      pots.filter((p) => ids.has(svcKey(p))).forEach((p) => {
        const svcCalc = serviceOf(p.service_id)?.calculator as Calculator | null;
        const minU = serviceMin(p.service_id);
        const bd = lineBreakdown(p, svcCalc, undefined, minU);
        // Days behind each row, so management can see how the total was built.
        const timeRows = svcCalc && svcCalc.output_kind === "quantity"
          ? calcBreakdown(svcCalc, p.calc_values ?? {}, Number(svcCalc.base_amount) || 0).rows
          : [];
        // Management receives the billable quantity, never the raw one, so the
        // project it creates lines up with what was sold.
        const days = bd.qty;
        // The real per-day rate is the line's base rate (what the Line
        // Calculator shows as "Rate per day"), not total/days. For quantity
        // calculators the base rate lives in p.price; fall back to the net unit
        // price for flat lines, and only then to an average.
        const baseRate = Number(p.price) || 0;
        const lineRate = svcCalc?.output_kind === "quantity"
          ? baseRate
          : (days > 0 ? Math.round(bd.total / days) : Math.round(bd.total));
        // Each calculator variable is billed as a role (Settings); the rest of
        // the time, and the base row, go to the service's main role. Management
        // builds the project's role lines from this.
        const svcRoles = serviceOf(p.service_id)?.roles ?? [];
        const mainRole = (svcRoles.find((r) => r.is_main) ?? svcRoles[0])?.role_id || "consultor";
        const varOf = (key: string) => svcCalc?.variables.find((v) => (v.id ?? String(v.sort)) === key);
        const isSup = (key: string) => !varOf(key)?.role_id && !!varOf(key)?.is_supervision;
        // Legacy supervision rows (not migrated yet) travel as "supervision"; management maps it to its role.
        const roleOfRow = (key: string) => varOf(key)?.role_id || (isSup(key) ? "supervision" : mainRole);
        const rows = bd.rows.map((r) => {
          const tr = timeRows.find((x) => x.key === r.key);
          const d = tr ? tr.amount : undefined;
          const roleId = roleOfRow(r.key);
          return {
            label: r.label, detail: r.detail, amount: r.amount, discount: r.discount,
            days: d, rate: d && d > 0 ? Math.round(r.amount / d) : undefined,
            roleId, roleName: roleNameOf(roleId, clientRoles),
            supervision: isSup(r.key) || undefined,
          };
        });
        // Days and net money per role; the rate is what the role's rows earn per day.
        const acc = new Map<string, { days: number; net: number }>();
        const bump = (k: string, d: number, net: number) => {
          const a = acc.get(k) ?? { days: 0, net: 0 };
          a.days += d; a.net += net; acc.set(k, a);
        };
        if (svcCalc?.output_kind === "quantity") rows.forEach((r) => bump(r.roleId, r.days ?? 0, r.amount - r.discount));
        const rowDays = [...acc.values()].reduce((a, x) => a + x.days, 0);
        const mainAcc = acc.get(mainRole);
        const mainRate = mainAcc && mainAcc.days > 0 ? mainAcc.net / mainAcc.days : lineRate;
        if (!acc.size) bump(mainRole, days, bd.total);
        // Rounding up to the billable minimum adds days to the main role.
        const extra = acc.size && rowDays < days ? days - rowDays : 0;
        const roles = [...acc.entries()]
          .map(([roleId, a]) => {
            const isMain = roleId === mainRole;
            const d = a.days + (isMain ? extra : 0);
            const rate = isMain ? (a.days > 0 ? a.net / a.days : mainRate) : (a.days > 0 ? a.net / a.days : 0);
            return { roleId, days: Math.round(d * 100) / 100, rate: Math.round(rate) };
          })
          .filter((x) => x.days > 0);
        if (extra > 0 && !roles.some((x) => x.roleId === mainRole)) roles.unshift({ roleId: mainRole, days: Math.round(extra * 100) / 100, rate: Math.round(mainRate) });
        const supRows = rows.filter((r) => r.supervision && (r.days ?? 0) > 0);
        const supDays = supRows.reduce((a, r) => a + (r.days ?? 0), 0);
        lines.push({
          label: p.label || serviceName(p.service_id), kind: "service",
          price: Math.round(bd.total), days,
          gross: Math.round(bd.gross), discount: Math.round(bd.discount),
          rate: Math.round(lineRate),
          rows,
          roles,
          supervision_days: supDays || undefined,
          supervision_rate: supDays ? Math.round(supRows.reduce((a, r) => a + r.amount, 0) / supDays) : undefined,
        });
      });

      return {
        id: tg.id, name: tg.name, services: lines,
        // Management delivers the service, not the licence, so the value they
        // see is the service work only. Products travel as context.
        potential_value: lines.filter((l) => l.kind !== "product")
          .reduce((s, l) => s + (l.price || 0), 0),
      };
    });

  /** The day the deal was won: the default signing date of everything signed with it. */
  const wonDay = () => {
    const ev = winPhase ? events.find((x) => x.phase_id === winPhase.id)?.entered_at : null;
    return (closedOn || tracking.close_date || ev || new Date().toISOString()).slice(0, 10);
  };
  /** No client for this company yet, or it is buying products not on file yet. */
  const clientNeeded = async () => {
    if (!tracking.company_id) return false;
    if (!(await clientExistsForCompany(tracking.company_id))) return true;
    const tp = tprods.length ? tprods : await loadTrackingProducts(tracking.id).catch(() => [] as TrackingProduct[]);
    return tp.length > 0 && !(await hasClientProductsForTracking(tracking.id));
  };
  /**
   * Opens the client form when the client still has to be created (or the
   * deal's new products added to it). `destinations` set = the handoff waits
   * for it; null = opened on its own (deal won), nothing is sent.
   * Returns false when there was nothing to set up.
   */
  const openClientForm = async (destinations: { id: string; name: string; services: any[]; potential_value: number }[] | null) => {
    if (!tracking.company_id) return false;
    const signDay = (await loadContractInit())?.signDate || wonDay();
    const exists = await clientExistsForCompany(tracking.company_id);
    if (!exists) {
      const [prefill, catalog] = await Promise.all([buildClientPrefill(tracking.company_id, tracking.id), listCatalogProducts()]);
      if (!prefill) return false;
      setClientCatalog(catalog);
      setPendingHandoff(destinations);
      setClientPrefill({ ...prefill, products: prefill.products.map((p: any) => ({ ...p, signingDate: signDay })) });
      setClientFormMode("create");
      setClientFormOpen(true);
      return true;
    }
    const tp = tprods.length ? tprods : await loadTrackingProducts(tracking.id).catch(() => [] as TrackingProduct[]);
    if (tp.length > 0 && !(await hasClientProductsForTracking(tracking.id))) {
      const [attach, catalog] = await Promise.all([buildAttachPrefill(tracking.company_id, tracking.id), listCatalogProducts()]);
      if (attach) {
        setClientCatalog(catalog as any);
        setPendingHandoff(destinations);
        setClientPrefill({ ...attach.prefill, products: attach.prefill.products.map((p: any) => ({ ...p, signingDate: signDay })) });
        setAttachClientId(attach.clientId);
        setClientFormMode("attach");
        setClientFormOpen(true);
        return true;
      }
    }
    return false;
  };
  const createClientNow = async () => {
    setClientBusy(true);
    try {
      const opened = await openClientForm(null);
      setWonPrompt(false);
      if (!opened) setClientDone(true);
    } catch (err: any) {
      alert("Could not open the client form: " + (err?.message ?? String(err)));
    } finally { setClientBusy(false); }
  };
  /* ---------------- The guided won flow ---------------- */
  /** What the order form starts from: the company's legal details, its people and the seller. */
  const loadContractDefaults = async (): Promise<ContractDefaults> => {
    const [pre, ours] = await Promise.all([
      tracking.company_id ? buildClientPrefill(tracking.company_id, tracking.id).catch(() => null) : Promise.resolve(null),
      loadOurPeople(),
    ]);
    const a = pre?.address;
    const address = a ? [[a.street, a.number].filter(Boolean).join(" "), a.details, [a.postalCode, a.city].filter(Boolean).join(" ")].filter((x) => (x || "").trim()).join(", ") : "";
    const people = (pre?.contacts ?? []).filter((c) => (c.name || "").trim()).map((c) => ({ name: c.name, email: c.email || null, phone: c.phone || null, role: c.position || null }));
    const main = (pre?.contacts ?? []).find((c) => c.billing) ?? (pre?.contacts ?? [])[0];
    const cp = main ? { name: main.name, email: main.email || null, phone: main.phone || null, role: main.position || null } : null;
    const d: ContractDefaults = {
      customer: { legalName: pre?.legalName || company?.name || null, name: company?.name ?? null, vat: pre?.vatNumber || null, address: address || null, country: a?.country || null },
      contactPerson: cp, adminUser: cp ? { name: cp.name, email: cp.email } : null,
      signatories: [
        ...(cp ? [{ side: "customer" as const, name: cp.name, role: cp.role, email: cp.email, phone: cp.phone }] : []),
        ...(seller.name ? [{ side: "supplier" as const, name: seller.name, role: null, email: seller.email ?? null, phone: seller.phone ?? null }] : []),
      ],
      people: [...people, ...(seller.name ? [{ name: seller.name, email: seller.email ?? null, phone: seller.phone ?? null, role: null }] : [])],
      currency: "EUR", billingFrequency: "annually", termsUrl: "https://konsolidator.com/legal/",
      // the address as the company keeps it, field by field (not one line in "Street")
      addressParts: a && (a.street || a.city || a.postalCode)
        ? { street: a.street || null, addr_number: a.number || null, addr_details: a.details || null, postal_code: a.postalCode || null, city: a.city || null, country: a.country || null }
        : null,
      ours,
    };
    setContractDefaults(d);
    return d;
  };
  /** Right after the deal is won: the client first (if it isn't set up), else the contract. */
  const startWonFlow = async () => {
    setFlowMode("won");
    void loadContractDefaults();
    if (await clientNeeded().catch(() => false)) { setWonPrompt(true); return; }
    await Promise.all([loadContractInit(), loadContractDefaults().catch(() => null)]);
    setContractAsk(true);
  };
  /** The Handoff button: the same steps, from the first one still to do. */
  const startHandoffFlow = async () => {
    setFlowMode("handoff");
    if (await clientNeeded().catch(() => false)) { void loadContractDefaults(); await createClientNow(); return; }
    const [t] = await Promise.all([loadContractInit(), loadContractDefaults().catch(() => null)]);
    if (!t) { setContractErr(null); setContractOpen("deal"); return; }
    // Client and contract are set: the destinations menu as always.
    setFlowMode(null); setHandoffMenu(true);
  };
  /** After the client and its contract are saved: where does it go? */
  const toTargetStep = () => {
    if (handoffTargets.length > 0) { setTargetOpen(true); return; }
    setFlowMode(null); setClientDone(true);
  };
  const endFlow = () => { setFlowMode(null); setContractAsk(false); setTargetOpen(false); };
  /** Saves the contract as it is, then opens the contract document (template) for the main / won proposal. */
  const generateContractDoc = async (terms0: ContractTerms) => {
    const terms = { ...terms0, wonProposalId: wonProposalId ?? terms0.wonProposalId ?? contractInit?.wonProposalId ?? null, documentFileId: terms0.documentFileId ?? contractInit?.documentFileId ?? signedFileId ?? null };
    setContractDocBusy(true); setContractErr(null);
    try {
      const err = await saveDealContract(tracking.id, terms);
      if (err && !contractMissing) { setContractErr(err); return; }
      if (!err) setContractInit(terms);
      const list = (await listDealProposals(tracking.id).catch(() => null)) ?? [];
      const p = list.find((x) => x.id === terms.wonProposalId) ?? list.find((x) => x.is_main) ?? list[0];
      if (!p) { setContractErr("Build a proposal first: the contract document is generated from it."); return; }
      await openStudio(p, "contract");
    } finally { setContractDocBusy(false); }
  };
  // The contract document kept on the deal.
  useEffect(() => {
    const id = contractInit?.documentFileId;
    if (!id) { setContractDocFile(null); return; }
    supabase.from("tracking_files").select("id, name, storage_path").eq("id", id).maybeSingle()
      .then(({ data }) => setContractDocFile((data as any) ?? null));
  }, [contractInit?.documentFileId]);

  // Opened from the board right after dropping the deal on Won: go straight to the client form.
  const autoClientDone = useRef(false);
  useEffect(() => {
    if (!startWithClient || autoClientDone.current) return;
    autoClientDone.current = true;
    clientNeeded().then((need) => { if (need) void createClientNow(); }).catch(() => {});
  }, [startWithClient]); // eslint-disable-line react-hooks/exhaustive-deps

  const doHandoff = async () => {
   try {
    const picked = handoffTargets.filter((t) => handoffPicked.has(t.id));
    if (!picked.length) return;

    /**
     * Each destination only receives what belongs to it: the products and
     * services listed on the handoff phase that points at that pipeline.
     * Sending the whole deal to every destination made every card in
     * management look identical.
     */
    const destinations = destinationsFor(picked, activePotentials);

    // Management keys clients by company. If no client exists yet for this
    // company, sales must create it (with legal info) BEFORE the handoff builds
    // a project. Open the prefilled form; the handoff fires once it's saved.
    // Management keys clients by company. If the client isn't set up yet (it
    // is normally created when the deal is won), the form opens first and the
    // handoff continues once it is saved.
    if (await openClientForm(destinations)) { setHandoffMenu(false); return; }

    // Client exists → confirm the SERVICES (with editable calculators) before
    // sending. Build the service cards from this deal's potentials.
    const svcCards: ConfirmService[] = confirmServiceCards();
    // Prefill client legal/address/contacts from the company for the edit popup.
    const pre = tracking.company_id ? await buildClientPrefill(tracking.company_id, tracking.id) : null;
    setConfirmClient(pre ? { legalName: pre.legalName, vatNumber: pre.vatNumber, address: pre.address, contacts: pre.contacts } : { legalName: "", vatNumber: "", address: { street: "", number: "", details: "", postalCode: "", city: "", country: "" }, contacts: [] });
    setConfirmServices(svcCards);
    // From the guided flow the client was just set up: no "keep or update its details?" question.
    setConfirmSkipPrompt(flowMode != null);
    setPendingHandoff(destinations);
    setHandoffMenu(false); setTargetOpen(false);
    // The contract is set before the handoff (won flow / Handoff button): straight to the summary.
    if (await loadContractInit()) { setConfirmOpen(true); return; }
    // No contract yet: it opens on its own panel; the handoff summary follows once it's saved.
    setContractErr(null);
    setContractOpen("handoff");
    return;
   } catch (err: any) {
     console.error("doHandoff failed:", err);
     alert("Handoff failed: " + (err?.message ?? String(err)));
   }
  };

  // The actual write, shared by the direct path and the after-client-created path.
  const sendHandoff = async (destinations: { id: string; name: string; services: any[]; potential_value: number }[], pkg?: HandoffPackage) => {
    await createHandoffs({
      tracking_id: tracking.id,
      company_id: tracking.company_id,
      company_name: company?.name ?? null,
      product_id: tracking.product_id,
      destinations,
      package: pkg,
    });
    setHandoffSent(true);
    if (flowMode) { setFlowDone(destinations.map((d) => d.name)); setFlowMode(null); }
    loadTrackingHandoffs(tracking.id).then(setHandoffs).catch(() => {});
  };

  const fmtMeet = (iso: string | null) => iso ? new Date(iso).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-";
  const fmtDate = (iso: string | null) => iso ? new Date(iso).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "2-digit" }) : null;

  // Assignee row (chips + dropdown) reused across items
  // Small "people tagged" indicator: avatars if they fit, else an icon; hover shows who in a portal popup.
  const MiniAssignees = ({ itemId, compact }: { itemId: string; compact?: boolean }) => {
    const list = assignees[itemId] ?? [];
    const [hover, setHover] = useState(false);
    const wrapRef = useRef<HTMLSpanElement>(null);
    const [pop, setPop] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
    // the list stays open while the mouse goes from the chip to it, so a tag can be taken off (×) there
    const closeT = useRef<number | undefined>(undefined);
    const keep = () => { if (closeT.current) { window.clearTimeout(closeT.current); closeT.current = undefined; } };
    const close = () => { keep(); closeT.current = window.setTimeout(() => setHover(false), 160); };
    if (list.length === 0) return null;
    const rows = list.map((a) => {
      const isEmp = a.kind === "employee";
      return { key: a.id, isEmp, pid: isEmp ? a.employee_id ?? undefined : undefined, name: isEmp ? empName(a.employee_id!) : contactName(a.contact_id!) };
    });
    const open = () => {
      keep();
      const r = wrapRef.current?.getBoundingClientRect();
      if (r) setPop({ left: r.right, top: r.top });
      setHover(true);
    };
    const popup = hover && createPortal(
      <span className="sl-tag-pop" style={{ position: "fixed", left: pop.left, top: pop.top, transform: "translate(-100%, calc(-100% - 6px))" }} onMouseEnter={keep} onMouseLeave={close}>
        {rows.map((r) => (
          <span key={r.key} className="sl-tag-pop-row">
            <span className={`sl-mini-av ${r.isEmp ? "sl-asg-int" : "sl-asg-ext"}`}><PicOr id={r.pid} name={r.name}>{r.name.slice(0, 1).toUpperCase()}</PicOr></span>
            <span className="sl-tag-pop-name">{r.name}</span>
            <span className="sl-tag-pop-kind">{r.isEmp ? "Team" : "Contact"}</span>
            <button type="button" className="sl-tag-pop-x" onClick={() => void unassign(itemId, r.key)} aria-label={`Untag ${r.name}`} title="Untag">×</button>
          </span>
        ))}
      </span>,
      document.body
    );
    if (compact) {
      return (
        <span className="sl-tagged-wrap" ref={wrapRef} onMouseEnter={open} onMouseLeave={close}>
          <span className="sl-tagged">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>
            {list.length}
          </span>
          {popup}
        </span>
      );
    }
    const shown = rows.slice(0, 2);
    const extra = rows.length - shown.length;
    return (
      <span className="sl-tagged-wrap" ref={wrapRef} onMouseEnter={open} onMouseLeave={close}>
        <span className="sl-mini-asg">
          {shown.map((r) => <span key={r.key} className={`sl-mini-av ${r.isEmp ? "sl-asg-int" : "sl-asg-ext"}`}><PicOr id={r.pid} name={r.name}>{r.name.slice(0, 1).toUpperCase()}</PicOr></span>)}
          {extra > 0 && <span className="sl-mini-more">+{extra}</span>}
        </span>
        {popup}
      </span>
    );
  };

  /* ---- each card's headline look (when it is made small) ---- */
  const dkMiniView = (k: DkKey): ReactNode => {
    const d = DK[k];
    const shell = (big: ReactNode, sub: ReactNode, art?: ReactNode, extra = "") => (
      <div className={`dk-mini is-${k} ${extra}`} style={{ ["--c" as string]: d.color } as CSSProperties}>
        <span className="dk-mini-ico">{dkIcon(d.icon)}</span>
        <span className="dk-mini-txt"><small>{d.title}</small><b>{big}</b>{sub ? <em>{sub}</em> : null}</span>
        {art ? <span className="dk-mini-art" aria-hidden="true">{art}</span> : null}
      </div>
    );
    const plain = (t: string) => mentionsToPlain(t || "").trim();
    switch (k) {
      case "activity": {
        const nxt = upNext[0];
        const what = nxt ? (nxt.k === "task" ? plain((nxt.item as TrackTask).title) : ((nxt.item as TrackMeeting).name || plain((nxt.item as TrackMeeting).title) || "Meeting")) : "";
        const when = nxt ? (nxt.k === "task" ? ((nxt.item as TrackTask).due_at ? dayLabel((nxt.item as TrackTask).due_at!) : "No date") : dayLabel((nxt.item as TrackMeeting).meet_at || "")) : "";
        return shell(
          <>{openTaskCount}<i>open {openTaskCount === 1 ? "task" : "tasks"}</i></>,
          nxt ? <>Next: <strong>{what}</strong> · {when}</> : notes.length ? `${notes.length} ${notes.length === 1 ? "note" : "notes"} · nothing planned` : "Nothing logged yet",
          (overdueCount > 0 || urgentCount > 0 || nextMeet) ? (
            <span className="dk-chips">
              {overdueCount > 0 && <i className="is-late">{overdueCount} late</i>}
              {urgentCount > 0 && <i className="is-urgent">{urgentCount} urgent</i>}
              {nextMeet?.meet_at && <i className="is-meet">{dayLabel(nextMeet.meet_at)}</i>}
            </span>
          ) : undefined,
          overdueCount > 0 ? "is-warn" : "",
        );
      }
      case "contacts": {
        const ids = Array.from(new Set([...trackingContactIds, ...tracking.contactIds]));
        const names = ids.map(contactName);
        return shell(
          <>{ids.length}<i>{ids.length === 1 ? "person" : "people"}</i></>,
          names.length ? names.slice(0, 2).join(", ") + (names.length > 2 ? ` +${names.length - 2}` : "") : company ? `None yet · at ${company.name}` : "None on this deal yet",
          ids.length ? (
            <span className="dk-faces">
              {names.slice(0, 4).map((n, i) => <i key={i} style={{ ["--i" as string]: i } as CSSProperties}><PicOr name={n}>{n.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}</PicOr></i>)}
              {names.length > 4 && <i className="is-more">+{names.length - 4}</i>}
            </span>
          ) : undefined,
        );
      }
      case "probability": {
        const v = repProb ?? closeProb;
        const r = 17, c = 2 * Math.PI * r;
        return shell(
          v == null ? "—" : <>{v}<i>%</i></>,
          [repProb != null ? "Sales estimate" : closeProb != null ? "From the phase" : "No estimate yet", mgrProb != null ? `Mgmt ${mgrProb}%` : "", repDate ? `expected ${new Date(`${repDate.slice(0, 10)}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""].filter(Boolean).join(" · "),
          <svg className="dk-ring" viewBox="0 0 44 44"><circle cx="22" cy="22" r={r} /><circle cx="22" cy="22" r={r} className="is-fill" strokeDasharray={`${(c * (v ?? 0)) / 100} ${c}`} /></svg>,
        );
      }
      case "calculator": {
        const tot = productsShown + servicesShown;
        return shell(
          money(potentialShown),
          `${revWord}${activeContracts.length ? ` · ${activeContracts.length} contract${activeContracts.length === 1 ? "" : "s"}` : ""} · ${activeTprods.length} product${activeTprods.length === 1 ? "" : "s"} · ${activePotentials.length} service${activePotentials.length === 1 ? "" : "s"}${activePotentials.length && !servicesCounted ? ` (${money(servicesTotal)})` : ""}`,
          <span className="dk-split"><i className="is-product" style={{ flexGrow: tot ? productsShown : 1 }} /><i className="is-service" style={{ flexGrow: tot ? servicesShown : 1 }} /></span>,
        );
      }
      case "proposals":
        return shell(
          dkProps.main && dkProps.total != null ? money(dkProps.total) : <>{dkProps.count}<i>{dkProps.count === 1 ? "scenario" : "scenarios"}</i></>,
          dkProps.main ? <>Main: <strong>{dkProps.main}</strong>{dkProps.count > 1 ? ` · ${dkProps.count} in all` : ""}</> : dkProps.count ? "None is the main one yet" : "Scenarios to send the client",
        );
      case "files": {
        const last = dkFiles[0];
        return shell(
          <>{dkFiles.length}<i>{dkFiles.length === 1 ? "file" : "files"}</i></>,
          last ? <>Latest: <strong>{last.name}</strong></> : "Drop files on the bigger card",
          dkFiles.length ? <span className="dk-docs"><i /><i /><i /></span> : undefined,
        );
      }
      case "fields": {
        const filled = trackingFields.filter((f) => { const v = (dkCustom ?? {})[f.id]; return v != null && v !== "" && !(Array.isArray(v) && !v.length); }).length;
        return shell(
          <>{filled}<i>of {trackingFields.length} filled</i></>,
          trackingFields.slice(0, 3).map((f) => f.label).filter(Boolean).join(" · "),
          <span className="dk-meter"><i style={{ width: `${trackingFields.length ? (filled / trackingFields.length) * 100 : 0}%` }} /></span>,
        );
      }
    }
    return null;
  };

  /* ---- the Actions button: the deal's status, who is on it, and the page's layout ---- */
  const ST_ICON: Record<string, string> = {
    active: "M5 12h3l3-8 4 16 3-8h1",
    won: "M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7",
    lost: "M6 6l12 12M18 6L6 18",
    paused: "M9 5v14M15 5v14",
  };
  const ST_LABEL: Record<string, string> = { active: "Active", won: "Won", lost: "Lost", paused: "On hold" };
  const ST_HINT: Record<string, string> = { active: "Still being worked on", won: "Signed: the client said yes", lost: "It didn't happen (you'll be asked why)", paused: "Parked for now" };
  const teamNames = team.map(empName);
  const dealActions: ActionItem[] = [
    ...(["active", "won", "lost", "paused"] as const).map((st): ActionItem => {
      const off = (st === "won" && !winPhase) || (st === "lost" && !lossPhase);
      return {
        key: `st-${st}`, group: "Status", label: ST_LABEL[st], icon: dkIcon(ST_ICON[st]),
        hint: off ? "Set a win / loss phase in the pipeline first" : status === st ? "This is where the deal is" : ST_HINT[st],
        tone: st === "won" ? "amber" : st === "lost" ? "slate" : st === "paused" ? "slate" : "green",
        on: status === st, disabled: off, seg: true, onSelect: () => { if (status !== st) void applyStatus(st); },
      };
    }),
    {
      key: "people", group: "People", label: "Who is on this deal", tone: "blue", shortcut: "T", icon: dkIcon(FOLD_ICON.contacts),
      hint: teamNames.length ? `${teamNames.slice(0, 3).join(", ")}${teamNames.length > 3 ? ` +${teamNames.length - 3}` : ""}${owner ? ` · owner ${empName(owner)}` : ""}` : "Nobody yet: pick the team and the owner",
      onSelect: () => setTeamMenu(true),
    },
    {
      key: "adjust", group: "This page", label: "Adjust this page", tone: "green", shortcut: "A",
      hint: "Move and resize the cards, make the top bar taller or slimmer",
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="9" rx="2" /><rect x="13.5" y="3.5" width="7" height="5" rx="2" /><rect x="13.5" y="11.5" width="7" height="9" rx="2" /><rect x="3.5" y="15.5" width="7" height="5" rx="2" /></svg>,
      onSelect: () => { if (!dkEditing) dkStart(); },
    },
    {
      key: "delete", group: "Deal", label: "Delete this deal", tone: "red",
      hint: "With its notes, tasks, meetings and files — asks first",
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>,
      onSelect: remove,
    },
  ];

  /* ---- the cards of the deal page (drawn into the board's slots) ---- */
  const dkFull: Record<DkKey, ReactNode> = {
    activity: (
      <section className={`sl-panel ah ${composing ? "is-writing" : ""}`} data-tab={composeTab}>
        <header className="ah-head">
          <span className="ah-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2" /></svg>
          </span>
          <div className="ah-title">
            <h3>Activity</h3>
            <small>{actSummary}</small>
          </div>
          <div className="ah-tabs" role="tablist" aria-label="Add to this deal" style={{ "--i": COMPOSERS.indexOf(composeTab) } as CSSProperties}>
            <span className="ah-tabs-pill" aria-hidden="true" />
            {COMPOSERS.map((k) => (
              <button key={k} type="button" role="tab" aria-selected={composeTab === k} className={composeTab === k ? "is-on" : ""} onClick={() => setComposeTab(k)}
                title={k === "notes" ? "Write down what happened" : k === "tasks" ? "Plan the next step" : "Book a meeting (goes to Outlook)"}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={AH_ICON[k]} /></svg>
                {k === "notes" ? "Note" : k === "tasks" ? "Task" : "Meeting"}
                {drafts[k] && composeTab !== k && <i className="ah-dot" title="Unsaved draft" />}
              </button>
            ))}
          </div>
          <button type="button" className="dk-fold" aria-expanded={!dkFoldNow("activity")} onClick={() => dkToggle("activity")}
            title={dkFoldNow("activity") ? "Expand" : "Collapse"} aria-label={dkFoldNow("activity") ? "Expand the activity" : "Collapse the activity"}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
          </button>
        </header>

        <div ref={actBodyRef} className={`ah-body ${actFold.next || !upNext.length ? "is-fold-next" : ""} ${actFold.hist ? "is-fold-hist" : ""}`}>
        <div className="ah-compose" key={composeTab}>
          {composeTab === "notes" && (
            <div className={`sl-note-add sl-note-add-fluid ${cleanMentions(newNote).trim() ? "is-writing" : ""}`}>
              <MentionInput multiline value={newNote} onChange={setNewNote} people={mentionPeople}
                onMention={() => {}} placeholder="Write a note... use @ to mention" />
              <button className="sl-add-btn sl-add-btn-inline" onClick={submitNote} disabled={!cleanMentions(newNote).trim()}>Add</button>
            </div>
          )}
          {composeTab === "tasks" && (() => {
            /* The task composer — same family as the meeting one: a live preview of the task as it will sit in
               the list (its priority ring, name, when it's due, quick or process, who is tagged), over the fields
               that fill it, and one wide button that lights up once it has a name and a due day. */
            const name = cleanMentions(newTask).trim();
            const seen = new Set<string>();
            const tagged = extractMentions(`${newTask} ${newTaskDesc}`).filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)));
            const label = (m: { name: string }) => m.name.replace(/^@/, "");
            const loc = appLocale();
            const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
            const today = new Date(); today.setHours(12, 0, 0, 0);
            const plus = (n: number) => { const d = new Date(today); d.setDate(d.getDate() + n); return isoOf(d); };
            const monday = plus(((8 - today.getDay()) % 7) || 7);
            const quick = [{ v: plus(0), l: "Today" }, { v: plus(1), l: "Tomorrow" }, { v: monday, l: "Next week" }];
            const due = taskDue ? new Date(`${taskDue}T12:00:00`) : null;
            const diff = due ? Math.round((due.getTime() - today.getTime()) / 864e5) : null;
            const dueText = !due ? null
              : diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday"
              : diff != null && diff > 1 && diff < 7 ? due.toLocaleDateString(loc, { weekday: "long" })
              : due.toLocaleDateString(loc, { day: "numeric", month: "short" }).replace(".", "");
            const late = diff != null && diff < 0;
            const ready = !!name && !!taskDue;
            const dirty = !!name || !!cleanMentions(newTaskDesc).trim() || !!taskDue || !!taskFrom;
            const steps = taskFrom?.checklist.length ?? 0;
            return (
              <div className={`tkd is-${taskPrio} ${ready ? "is-ready" : ""}`}>
                <div className="tkd-prev" aria-live="polite">
                  <span className="tkd-check" aria-hidden="true" key={taskPrio}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M6 12.5l4 4 8-9" /></svg>
                  </span>
                  <div className="tkd-sum">
                    <b className={`tkd-title ${name ? "" : "is-ph"}`}>{name ? <span translate="no" className="notranslate">{name}</span> : "Untitled task"}</b>
                    <span className="tkd-meta">
                      <span className={`tkd-prio is-${taskPrio}`} key={`p-${taskPrio}`}><FlagIcon />{PRIORITY_LABEL[taskPrio]}</span>
                      <span className={`tkd-due ${due ? "" : "is-none"} ${late ? "is-late" : ""}`} key={`d-${taskDue}`}>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
                        {dueText ? <>{dueText}<em>{taskDueTime}</em></> : "No due day yet"}
                      </span>
                      <span className="tkd-kind" key={`k-${taskKind}`}>{taskKind === "quick" ? "Quick" : "Process"}{steps ? ` · ${steps} steps` : ""}</span>
                    </span>
                    <span className="mtd-who tkd-who">
                      {tagged.length ? (
                        <>
                          <span className="mtd-avs">
                            {tagged.slice(0, 5).map((m, i) => {
                              const [k, id] = m.id.split(":");
                              return (
                                <i key={m.id} className={k === "contact" ? "is-contact" : ""} style={{ ["--i" as string]: i } as CSSProperties} title={label(m)}>
                                  {k === "employee" ? <PicOr id={id} name={label(m)}>{label(m)[0]?.toUpperCase()}</PicOr> : label(m)[0]?.toUpperCase()}
                                </i>
                              );
                            })}
                          </span>
                          <span translate="no" className="notranslate mtd-names">{tagged.map(label).join(", ")}</span>
                        </>
                      ) : <span className="mtd-nobody">Nobody tagged · type @ to give it to someone</span>}
                    </span>
                  </div>
                  <span className="mtd-badge tkd-badge">Preview</span>
                </div>
                <div className="tkd-fields">
                  <div className="tkd-namerow">
                    <MentionInput value={newTask} onChange={setNewTask} people={mentionPeople} className="tkd-name"
                      onMention={() => {}} onEnter={() => { if (ready) void submitTask(); }} placeholder="What needs doing? e.g. Send the proposal… @ to tag" />
                    {!name && <TemplatePicker templates={taskTemplates} kind={taskKind} onPick={pickTaskTemplate} compact />}
                  </div>
                  <MentionInput multiline value={newTaskDesc} onChange={setNewTaskDesc} people={mentionPeople} className="tkd-desc"
                    onMention={() => {}} placeholder="Details (optional) — what done looks like…" />
                  {taskFrom && (
                    <div className="tkd-from">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4z" /></svg>
                      <span>From a template{steps ? ` · ${steps} steps` : ""}</span>
                      <button type="button" onClick={() => setTaskFrom(null)} aria-label="Don't use the template" title="Don't use the template">×</button>
                    </div>
                  )}
                  <div className="tkd-opts">
                    <div className="tkd-seg tkd-prios" role="radiogroup" aria-label="Priority" style={{ ["--n" as string]: TASK_PRIORITIES.length, ["--at" as string]: TASK_PRIORITIES.indexOf(taskPrio) } as CSSProperties}>
                      <i className="tkd-seg-pill" aria-hidden="true" />
                      {TASK_PRIORITIES.map((p) => (
                        <button key={p} type="button" role="radio" aria-checked={taskPrio === p} className={`is-${p} ${taskPrio === p ? "is-on" : ""}`} onClick={() => setTaskPrio(p)}>
                          <FlagIcon /><span>{PRIORITY_LABEL[p]}</span>
                        </button>
                      ))}
                    </div>
                    <div className="tkd-seg tkd-kinds" role="radiogroup" aria-label="Kind of task" style={{ ["--n" as string]: 2, ["--at" as string]: taskKind === "quick" ? 0 : 1 } as CSSProperties}>
                      <i className="tkd-seg-pill" aria-hidden="true" />
                      {(["quick", "process"] as TaskKind[]).map((k) => (
                        <button key={k} type="button" role="radio" aria-checked={taskKind === k} className={taskKind === k ? "is-on" : ""}
                          onClick={() => setTaskKind(k)} title={k === "quick" ? "Tick it off and forget it" : "Longer work: status, % and progress notes"}>
                          {k === "quick"
                            ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 2L4 14h7l-1 8 9-12h-7z" /></svg>
                            : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 6h10M4 12h16M4 18h7" /></svg>}
                          <span>{k === "quick" ? "Quick" : "Process"}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="tkd-when">
                    <div className="tkd-quick" role="group" aria-label="Due">
                      {quick.map((q) => (
                        <button key={q.l} type="button" className={taskDue === q.v ? "is-on" : ""} onClick={() => setTaskDue(taskDue === q.v ? "" : q.v)}>{q.l}</button>
                      ))}
                    </div>
                    <DatePicker value={taskDue} onChange={setTaskDue} placeholder="Pick a day" />
                    <TimePicker value={taskDueTime} onChange={setTaskDueTime} ariaLabel="Due time" />
                  </div>
                </div>
                <div className="tkd-foot">
                  <button type="button" className="mtd-discard" onClick={() => cancelComposer("tasks")} disabled={!dirty}>Discard</button>
                  <button type="button" className="sl-add-btn tkd-go" onClick={submitTask} disabled={!ready}
                    title={name ? (taskDue ? undefined : "Pick when it's due") : "Give the task a name"}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                    <span>Add task</span>
                  </button>
                </div>
              </div>
            );
          })()}
          {composeTab === "meetings" && (
            <>
              {(() => {
                /* The meeting composer (option D): a live preview of the meeting as it will be — its day, name, time,
                   kind and who is invited (everyone @-mentioned in the name or the description) — over the fields
                   that fill it, and one wide button that lights up once it has a name, a day and a valid time. */
                const name = cleanMentions(meetName).trim();
                const seen = new Set<string>();
                const invited = extractMentions(`${meetName} ${meetTitle}`).filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)));
                const day = meetDate ? new Date(`${meetDate}T12:00:00`) : null;
                const loc = appLocale();
                const kind = MEETING_KINDS.find((k) => k.value === meetKind) ?? MEETING_KINDS[0];
                const okSpan = spanOk(meetTime, meetEnd);
                const ready = !!name && !!meetDate && okSpan;
                const dirty = !!name || !!cleanMentions(meetTitle).trim() || !!meetDate;
                const label = (m: { name: string }) => m.name.replace(/^@/, "");
                return (
                  <div className={`mtd ${ready ? "is-ready" : ""}`}>
                    <div className="mtd-prev" aria-live="polite">
                      <div className={`mtd-day ${day ? "" : "is-empty"}`} key={meetDate || "none"}>
                        {day ? (
                          <><span>{day.toLocaleDateString(loc, { month: "short" }).replace(".", "")}</span><b>{day.getDate()}</b><em>{day.toLocaleDateString(loc, { weekday: "long" })}</em></>
                        ) : (
                          <><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="3" y="4" width="18" height="17" rx="3" /><path d="M8 2v4M16 2v4M3 10h18" /></svg><em>Pick a day</em></>
                        )}
                      </div>
                      <div className="mtd-sum">
                        <b className={`mtd-title ${name ? "" : "is-ph"}`}>{name ? <span translate="no" className="notranslate">{name}</span> : "Untitled meeting"}</b>
                        <span className={`mtd-meta ${okSpan ? "" : "is-bad"}`}>
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
                          {meetTime || "–"} – {meetEnd || "–"}{okSpan && <em>{durLabel(toMin(meetEnd) - toMin(meetTime))}</em>}
                          <i aria-hidden="true">·</i><span className="mtd-kind" key={kind.value}>{kind.icon}<span className="mtd-kind-l">{kind.label}</span><span className="mtd-kind-s">{kind.short}</span></span>
                        </span>
                        <span className="mtd-who">
                          {invited.length ? (
                            <>
                              <span className="mtd-avs">
                                {invited.slice(0, 5).map((m, i) => {
                                  const [k, id] = m.id.split(":");
                                  return (
                                    <i key={m.id} className={k === "contact" ? "is-contact" : ""} style={{ ["--i" as string]: i } as CSSProperties} title={label(m)}>
                                      {k === "employee" ? <PicOr id={id} name={label(m)}>{label(m)[0]?.toUpperCase()}</PicOr> : label(m)[0]?.toUpperCase()}
                                    </i>
                                  );
                                })}
                              </span>
                              <span translate="no" className="notranslate mtd-names">{invited.map(label).join(", ")}</span>
                            </>
                          ) : <span className="mtd-nobody">No one invited yet · type @</span>}
                        </span>
                      </div>
                      <span className="mtd-badge">Preview</span>
                    </div>
                    <div className="mtd-fields">
                      <MentionInput value={meetName} onChange={setMeetName} people={mentionPeople} className="sl-meet-name mtd-name"
                        onMention={() => {}} onEnter={() => { if (ready) void submitMeeting(); }} placeholder="Meeting name, e.g. Proposal walkthrough… @ to invite" />
                      <MentionInput multiline value={meetTitle} onChange={setMeetTitle} people={mentionPeople} className="mtd-desc"
                        onMention={() => {}} placeholder="What it's about (optional)… use @ to invite someone" />
                      <div className="mtd-row">
                        <MeetingWhen date={meetDate} start={meetTime} end={meetEnd} onDate={setMeetDate} onStart={setMeetTime} onEnd={setMeetEnd} />
                        <div className="mf-kinds mtd-kinds" role="radiogroup" aria-label="Type of meeting">
                          {MEETING_KINDS.map((k) => {
                            const why = kindBlocked(k.value, calConn);
                            return (
                              <button key={k.value} type="button" role="radio" aria-checked={meetKind === k.value} aria-disabled={!!why || undefined}
                                className={`${meetKind === k.value ? "is-on" : ""} ${why ? "is-off" : ""} is-${k.value}`} title={why ?? k.label}
                                onClick={() => { if (!why) setMeetKind(k.value); }}>
                                {k.icon}<span>{k.short}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                    <div className="mtd-foot">
                      <button type="button" className="mtd-discard" onClick={() => cancelComposer("meetings")} disabled={!dirty}>Discard</button>
                      <button type="button" className="sl-add-btn sl-meet-schedule mtd-go" onClick={submitMeeting} disabled={!ready}
                        title={name ? (meetDate ? (okSpan ? undefined : "The end has to be after the start") : "Pick a day") : "Give the meeting a name"}>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5" /></svg>
                        <span className="mtd-go-l">{meetKind === "teams" ? "Schedule with Teams" : meetKind === "meet" ? "Schedule with Google Meet"
                          : calConn && !calConn.outlook && !calConn.google ? "Schedule meeting" : "Schedule and add to calendar"}</span>
                        <span className="mtd-go-s">Schedule</span>
                      </button>
                    </div>
                  </div>
                );
              })()}
              {meetSync && (
                <div className={`sl-ol-status is-${meetSync.state}`} role="status">
                  <span className="sl-ol-ico">{OUTLOOK_ICON}</span>
                  <span className="sl-ol-txt">
                    {meetSync.state === "syncing" ? "Adding to your calendar…"
                      : meetSync.state === "ok" ? <>{meetSync.outlook && meetSync.google ? "Added to Outlook and Google Calendar" : meetSync.google ? "Added to your Google Calendar" : "Added to your Outlook calendar"}
                          {meetSync.invited ? ` · ${meetSync.invited} ${meetSync.invited === 1 ? "person" : "people"} invited` : ""}
                          {meetSync.link === "teams" ? " · Teams link created" : meetSync.link === "meet" ? " · Google Meet link created" : ""}
                          {meetSync.linkSkipped === "teams" ? " · no Teams link (Teams needs Outlook on a work account)" : meetSync.linkSkipped === "meet" ? " · no Google Meet link (not available on this account)" : ""}.</>
                      : meetSync.state === "gone" ? <><b>{meetSync.count && meetSync.count > 1 ? `${meetSync.count} meetings were` : "A meeting was"} deleted in Outlook</b> — removed here too.</>
                      : <><b>Not added to your calendar.</b> {meetSync.msg}</>}
                  </span>
                  {meetSync.state === "err" && <button className="sl-ol-retry" onClick={() => retryOutlook(meetSync.id)}>Try again</button>}
                  {meetSync.state !== "syncing" && <button className="sl-ol-x" onClick={() => setMeetSync(null)} aria-label="Dismiss">×</button>}
                </div>
              )}
            </>
          )}
          {composing === composeTab && <div className="ah-compose-x">{composeCancel(composeTab)}</div>}
        </div>

        {upNext.length > 0 && (
          <div className={`ah-sec ah-next ${actFold.next ? "is-folded" : ""}`}>
            <div className="ah-sec-h">
              <button type="button" className="ah-sec-t" aria-expanded={!actFold.next} onClick={() => toggleActFold("next")} title={actFold.next ? "Show" : "Hide"}>
                <span className="ah-sec-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7.5V12l3 2" /></svg></span>
                <b>Up next</b>
                <i className="ah-sec-n">{upNext.length + upNextMore}</i>
                <svg className="ah-sec-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </button>
              {overdueCount > 0 && <em className="is-late">{overdueCount} overdue</em>}
              {urgentCount > 0 && <em className="is-urgent">{urgentCount} urgent</em>}
              {upNextMore > 0 && <button type="button" className="ah-link" onClick={() => setItemsModal("tasks")}>+{upNextMore} more</button>}
            </div>
            <div className="ah-fold-b" aria-hidden={actFold.next || undefined}><div className="ah-fold-in">
            <div className="ah-list">
              {upNext.map((it, i) => (
                <div key={it.item.id} className={`ah-it is-${it.k}`} style={{ "--i": i } as CSSProperties}>
                  {it.k === "task" ? (
                    <TaskItem task={it.item as TrackTask} people={mentionPeople} overdue={isOverdue(it.item as TrackTask)} onToggle={flipTask} onEdit={editTask} onDelete={removeTask} onOpen={setOpenTaskId}
                      canDelete={canDelete(it.item as TrackTask)} tagged={<MiniAssignees itemId={it.item.id} />} />
                  ) : (
                    <MeetingItem meeting={it.item as TrackMeeting} people={mentionPeople} fmtMeet={fmtMeet} onEdit={editMeeting} onKind={setMeetingKind} onDelete={removeMeeting} onOutlook={retryOutlook}
                      tagged={<MiniAssignees itemId={it.item.id} />} />
                  )}
                </div>
              ))}
            </div>
            </div></div>
          </div>
        )}

        <div className={`ah-sec ah-hist ${actFold.hist ? "is-folded" : ""}`}>
          <div className="ah-sec-h">
            <button type="button" className="ah-sec-t" aria-expanded={!actFold.hist} onClick={() => toggleActFold("hist")} title={actFold.hist ? "Show" : "Hide"}>
              <span className="ah-sec-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7.5V12l3 2" /></svg></span>
              <b>History</b>
              <i className="ah-sec-n">{hist.length}</i>
              <svg className="ah-sec-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </button>
            <div className="ah-chips" role="tablist" aria-label="Show">
              {(["all", "notes", "tasks", "meetings"] as const).map((f) => (
                <button key={f} type="button" role="tab" aria-selected={histFilter === f} className={histFilter === f ? "is-on" : ""}
                  onClick={() => { setHistFilter(f); setHistShown(HIST_STEP); }} disabled={f !== "all" && !histCount[f]}>
                  {f === "all" ? "All" : f === "notes" ? "Notes" : f === "tasks" ? "Done tasks" : "Past meetings"}
                  {histCount[f] > 0 && <em>{histCount[f]}</em>}
                </button>
              ))}
            </div>
            {(notes.length + tasks.length + meetings.length) > 0 && (
              <button type="button" className="ah-open" onClick={() => setItemsModal(histFilter === "all" ? (notes.length ? "notes" : tasks.length ? "tasks" : "meetings") : histFilter)}
                title="Search, sort and filter everything" aria-label="Open the full list">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>
              </button>
            )}
          </div>
          <div className="ah-fold-b" aria-hidden={actFold.hist || undefined}><div className="ah-fold-in">
          {hist.length === 0 ? (
            <div className="ah-empty">
              <span className="ah-empty-art" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 8v4l3 2M3.05 11a9 9 0 1 1 .5 4M3 4v7h7" /></svg>
              </span>
              <b>{notes.length + tasks.length + meetings.length ? "Nothing here yet" : "The story of this deal starts here"}</b>
              <span>Notes, finished tasks and past meetings line up here, newest first.</span>
            </div>
          ) : (
            <div className="ah-feed">
              {hist.slice(0, histShown).map((it, i, arr) => {
                const day = it.at.slice(0, 10);
                const showDay = i === 0 || arr[i - 1].at.slice(0, 10) !== day;
                return (
                  <div key={`${it.k}-${it.item.id}`} className="ah-feed-row">
                    {showDay && <div className="ah-day"><span>{dayLabel(it.at)}</span></div>}
                    <div className={`ah-it is-${it.k}`} style={{ "--i": Math.min(i, 8) } as CSSProperties}>
                      <span className="ah-it-dot" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d={AH_ICON[it.k === "note" ? "notes" : it.k === "task" ? "done" : "meetings"]} /></svg></span>
                      {it.k === "note" ? (
                        <NoteItem note={it.item as TrackNote} people={mentionPeople} onEdit={editNote} onDelete={removeNote}
                          author={(it.item as TrackNote).created_by ? empName((it.item as TrackNote).created_by!) : null}
                          phase={(it.item as TrackNote).phase_id ? phases.find((p) => p.id === (it.item as TrackNote).phase_id)?.name ?? null : null}
                          tagged={<MiniAssignees itemId={it.item.id} compact />} />
                      ) : it.k === "task" ? (
                        <TaskItem task={it.item as TrackTask} people={mentionPeople} onToggle={flipTask} onEdit={editTask} onDelete={removeTask} onOpen={setOpenTaskId}
                          canDelete={canDelete(it.item as TrackTask)} tagged={<MiniAssignees itemId={it.item.id} />} />
                      ) : (
                        <MeetingItem meeting={it.item as TrackMeeting} people={mentionPeople} fmtMeet={fmtMeet} onEdit={editMeeting} onKind={setMeetingKind} onDelete={removeMeeting} onOutlook={retryOutlook}
                          tagged={<MiniAssignees itemId={it.item.id} />} />
                      )}
                    </div>
                  </div>
                );
              })}
              {hist.length > histShown && (
                <button type="button" className="ah-more" onClick={() => setHistShown((n) => n + HIST_STEP)}>
                  Show {Math.min(HIST_STEP, hist.length - histShown)} more <span>· {hist.length - histShown} left</span>
                </button>
              )}
            </div>
          )}
          </div></div>
        </div>
        </div>
      </section>
    ),
    contacts: (
      <DealPeople company={company} contacts={contacts} companyContactIds={companyContactIds}
        dealIds={Array.from(new Set([...trackingContactIds, ...tracking.contactIds]))}
        onChange={async (ids) => {
          setTrackingContactIds(ids); tracking.contactIds = ids;
          await setTrackingContacts(tracking.id, ids).catch(() => {});
        }} readOnly={wonLock} />
    ),
    probability: (
      <FoldPanel className="sl-prob-panel" title="Close probability" icon={FOLD_ICON.probability} tone="#0a6f4d"
        summary={[
          repProb == null && mgrProb == null ? "No estimates yet" : "",
          repProb != null ? `Sales ${repProb}%` : "",
          mgrProb != null ? `Mgmt ${mgrProb}%` : "",
          closedOn && (status === "won" || status === "lost") ? `${status === "won" ? "Won" : "Lost"} ${new Date(`${closedOn}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : "",
        ].filter(Boolean).join(" · ")}>

        <div className="sl-probfield">
          <span className="sl-probfield-k">Sales estimate</span>
          <div className="sl-probfield-row">
            {wonLock ? (
              <div className="sl-probfield-track" title="The deal is won: estimates are locked">
                <span className="sl-probfield-fill" style={{ width: `${repProb ?? 0}%` }} />
              </div>
            ) : (
              <input
                className="sl-probfield-range"
                type="range" min={0} max={100} step={5}
                value={repProb ?? 0}
                onChange={(e) => { const v = Number(e.target.value); setRepProb(v); saveProb("rep", v); }}
              />
            )}
            <span className="sl-probfield-v">{repProb == null ? "—" : `${repProb}%`}</span>
            <span className="sl-probfield-datewrap">
              {wonLock ? <span className="sl-probfield-date-ro">{repDate ? new Date(`${repDate.slice(0, 10)}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—"}</span> : (
                <DatePicker value={repDate} placeholder="+ expected"
                  onChange={(v) => { setRepDate(v); setDealCloseDate(tracking.id, "rep", v || null).catch(() => {}); }} />
              )}
            </span>
          </div>
        </div>

        <div className={`sl-probfield sl-probfield-mgr ${canAssign && !wonLock ? "" : "is-locked"}`}>
          <span className="sl-probfield-k">
            Management estimate
            {(!canAssign || wonLock) && (
              <svg className="sl-probfield-lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
            )}
          </span>
          <div className="sl-probfield-row">
            {canAssign && !wonLock ? (
              <input
                className="sl-probfield-range"
                type="range" min={0} max={100} step={5}
                value={mgrProb ?? 0}
                onChange={(e) => { const v = Number(e.target.value); setMgrProb(v); saveProb("mgr", v); }}
              />
            ) : (
              <div className="sl-probfield-track">
                <span className="sl-probfield-fill" style={{ width: `${mgrProb ?? 0}%` }} />
              </div>
            )}
            <span className="sl-probfield-v">{mgrProb == null ? "—" : `${mgrProb}%`}</span>
            <span className="sl-probfield-datewrap">
              {canAssign && !wonLock ? (
                <DatePicker value={mgrDate} placeholder="+ expected"
                  onChange={(v) => { setMgrDate(v); setDealCloseDate(tracking.id, "mgr", v || null).catch(() => {}); }} />
              ) : (
                <span className="sl-probfield-date-ro">{mgrDate ? new Date(`${mgrDate.slice(0, 10)}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—"}</span>
              )}
            </span>
          </div>
        </div>
        <p className="sl-probfield-note">The dates above are the <b>expected</b> close dates.</p>

        <div className={`sl-probfield sl-closedon ${status === "won" ? "is-won" : status === "lost" ? "is-lost" : ""}`}>
          <span className="sl-probfield-k">
            Close date
            <em>{status === "won" ? "Won" : status === "lost" ? "Lost" : "Not closed yet"}</em>
          </span>
          <div className="sl-probfield-row">
            <span className="sl-closedon-txt">
              {closedOn
                ? `${status === "lost" ? "Lost" : status === "won" ? "Won" : "Closed"} on ${new Date(`${closedOn}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`
                : status === "won" || status === "lost" ? "No date recorded" : "Filled in when the deal is won or lost"}
            </span>
            <span className="sl-probfield-datewrap">
              {wonLock ? <span className="sl-probfield-date-ro">{closedOn ? new Date(`${closedOn}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—"}</span> : <DatePicker value={closedOn} placeholder="+ date" onChange={changeClosedOn} />}
            </span>
          </div>
        </div>
      </FoldPanel>
    ),
    fields: trackingFields.length > 0 ? (
      <TrackingFieldsPanel trackingId={tracking.id} fields={trackingFields} initial={tracking.custom} readOnly={wonLock}
        onSaved={(c) => { tracking.custom = c; setDkCustom(c); }} />
    ) : null,
    calculator: (
      <section className={`sl-panel sl-panel-calc sl-fold has-ico ${dkFoldNow("calculator") ? "is-folded" : "is-open is-settled"}`}
        style={{ "--fold-tone": "#0a6f4d" } as CSSProperties}>
        <div className="sl-rvh">
          <div className="sl-rvh-top sl-fold-head">
            <h3 className="sl-fold-h">
              <button type="button" className="sl-fold-btn sl-calc-fbtn" aria-expanded={!dkFoldNow("calculator")} onClick={() => dkToggle("calculator")}
                title={dkFoldNow("calculator") ? "Show the products and services" : "Fold the calculator to its header"}>
                <span className="sl-fold-ico" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={FOLD_ICON.calculator} /></svg>
                </span>
                <span className="sl-panel-title">Price Calculator</span>
                <span className="sl-fold-sum" aria-hidden={!dkFoldNow("calculator")}>
                  {activeContracts.length > 0 && `${activeContracts.length} contract${activeContracts.length === 1 ? "" : "s"} · `}{activeTprods.length} product{activeTprods.length === 1 ? "" : "s"} · {activePotentials.length} service{activePotentials.length === 1 ? "" : "s"}
                </span>
                <span className="sl-fold-chevw" aria-hidden="true"><svg className="sl-fold-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg></span>
              </button>
            </h3>
            <div className="sl-fold-aside sl-calc-aside">
              <FigurePick className="sl-rvh-fig" value={potentialShown} money={money}
                title={`Potential revenue · ${REVENUE_MODES.find((m) => m.value === revMode)?.label ?? ""}${partnersTotal > 0 ? (revGross ? " · before partners" : " · for us") : ""}. Click to choose what it counts.`}
                options={revOptions} onPick={pickRev} />
            </div>
            <button type="button" className="dk-fold" aria-expanded={!dkFoldNow("calculator")} onClick={() => dkToggle("calculator")}
              title={dkFoldNow("calculator") ? "Expand" : "Collapse"} aria-label={dkFoldNow("calculator") ? "Expand the calculator" : "Collapse the calculator"}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
            </button>
          </div>
        </div>

        <div className="sl-calc-fold"><div className="sl-calc-fold-in">
        <div className="sl-rvg is-contract">
          <div className="sl-rvg-head">
            <span className="sl-rvg-t"><i />Contracts<em>{activeContracts.length}</em></span>
            <b>{money(contractsTotal)}</b>
          </div>
          {activeContracts.length === 0 && (wonLock
            ? <p className="sl-rvg-empty">No contract on this deal.</p>
            : (
              <div className="sl-ct-pick">
                <div className="sl-ct-tpls">
                  {ctTemplates.filter((t) => t.active !== false).slice(0, 4).map((t) => (
                    <button key={t.id} type="button" className="sl-ct-tpl" onClick={() => setCtEdit(contractFromTemplate(t, tracking.id))}>
                      <span className="sl-ct-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4" /></svg></span>
                      <span className="sl-ct-t"><b>{t.name}</b><em>{t.config.durations.map((d) => `${termLabel(d)}${d.discountPct ? ` −${d.discountPct}%` : ""}`).join(" · ") || "Any length"}</em></span>
                      <span className="sl-ct-tpl-go" aria-hidden="true">+</span>
                    </button>
                  ))}
                  <button type="button" className="sl-ct-tpl is-blank" onClick={() => setCtEdit(contractFromTemplate(null, tracking.id))}>
                    <span className="sl-ct-t"><b>From scratch</b><em>No template</em></span>
                    <span className="sl-ct-tpl-go" aria-hidden="true">+</span>
                  </button>
                </div>
              </div>
            ))}
          {activeContracts.length > 0 && (
            <div className="sl-ct-cards">
              {activeContracts.map((c) => {
                const cf = contractFigures(c.data, products as any);
                const today = new Date().toISOString().slice(0, 10);
                const next = cf.invoices.find((iv) => iv.date >= today) ?? null;
                const on = c.data.discounts.filter((x) => x.on).length;
                const dd = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" });
                const savedPct = cf.list > 0 ? Math.round((cf.discount / cf.list) * 100) : 0;
                return (
                  <button type="button" key={c.id} className="sl-ct-card" onClick={() => setCtEdit(c)}>
                    <span className="sl-ct-row">
                      <span className="sl-ct-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4" /></svg></span>
                      <span className="sl-ct-t">
                        <b>{c.name}</b>
                        <em>{termLabel(c.data.term)} · {PAY_LABEL[c.data.payment].toLowerCase()}{c.data.items.length ? ` · ${c.data.items.length} product${c.data.items.length === 1 ? "" : "s"}` : " · fee of its own"}{on ? ` · ${on} discount${on === 1 ? "" : "s"}` : ""}</em>
                      </span>
                      <span className="sl-ct-fig"><b>{money(c.total)}</b>{savedPct > 0 ? <em className="is-save">−{savedPct}% · saves {money(cf.discount)}</em> : <em>at list price</em>}</span>
                    </span>
                    <span className="sl-ct-dates">
                      <span><em>Signed</em><b>{c.data.signed ? dd(cf.signed) : "Not yet"}</b></span>
                      {cf.graceDays > 0 && <span className="is-grace"><em>Grace</em><b>{graceLabel(cf.graceDays)}</b></span>}
                      <span><em>Starts</em><b>{dd(cf.start)}</b></span>
                      <span><em>{cf.renewal ? "Renews" : "Ends"}</em><b>{dd(cf.end)}</b></span>
                    </span>
                    <ContractTrack f={cf} compact />
                    <span className="sl-ct-foot">
                      <span><em>Year 1</em><b>{money(c.first_year)}</b></span>
                      <span><em>Invoices</em><b>{cf.invoices.length}</b></span>
                      {next ? <span className="is-next"><em>Next invoice</em><b>{dd(next.date)} · {money(next.amount)}</b></span> : cf.renewal ? <span><em>Renewal invoice</em><b>{dd(cf.renewal.invoiceDate)}</b></span> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {!wonLock && activeContracts.length > 0 && (
            <div className="sl-rvg-add">
              <Select value="" onChange={(v) => {
                if (!v) return;
                const t = v === "__blank" ? null : ctTemplates.find((x) => x.id === v) ?? null;
                setCtEdit(contractFromTemplate(t, tracking.id));
              }} placeholder="+ Add contract"
                options={[...ctTemplates.filter((t) => t.active !== false).map((t) => ({ value: t.id!, label: t.name, hint: t.config.durations.map((d) => termLabel(d)).join(" · ") })), { value: "__blank", label: "A contract from scratch", hint: "No template" }]} />
            </div>
          )}
        </div>

        <div className="sl-rvg is-product">
          <div className="sl-rvg-head">
            <span className="sl-rvg-t"><i />Products<em>{activeTprods.length}</em></span>
            <b>{money(productsTotal)}</b>
          </div>
          {activeTprods.length === 0 && !leftOutGroups(tprods).length && <p className="sl-rvg-empty">No products yet.</p>}
          <div className="sl-calc-cards">
          {activeTprods.map((tp) => {
            const vg = tp.version_group ?? tp.id;
            const grp = groupOf(tprods, vg);
            const idx = grp.findIndex((x) => x.id === tp.id);
            return (
              <RevLine key={vg} name={productName(tp.product_id)} tag="Product" line={tp} money={money}
                onRemove={() => removeProduct(tp.id)}
                calculator={productOf(tp.product_id)?.calculator as Calculator | null}
                catalogBase={productOf(tp.product_id)?.tiers?.find((x) => x.id === tp.tier_id)?.price}
                onOpenCalc={() => setCalcFor({ kind: "product", id: tp.id })}
                versionIdx={idx} versionCount={grp.length}
                onPrev={idx > 0 ? () => switchProdVersion(vg, grp[idx - 1].id) : undefined}
                onNext={idx < grp.length - 1 ? () => switchProdVersion(vg, grp[idx + 1].id) : undefined}
                onPickVersion={(i) => grp[i] && switchProdVersion(vg, grp[i].id)}
                onNewVersion={(copy) => newProdVersion(tp.id, copy)} readOnly={wonLock}
                footer={<LineDocs key={tp.id} trackingId={tracking.id} lineId={tp.id} lineKind="product" phaseId={curPhase} versionLabel={`v${idx + 1}`} />} />
            );
          })}
          </div>
          {leftOutRows("product", tprods)}
          {availableProducts.length > 0 && !wonLock && (
            <div className="sl-rvg-add">
              <Select value="" onChange={(v) => v && addProduct(v)} placeholder="+ Add product" options={availableProducts.map((p) => ({ value: p.id!, label: p.name }))} />
            </div>
          )}
        </div>

        <div className="sl-rvg is-service">
          <div className="sl-rvg-head">
            <span className="sl-rvg-t"><i />Services<em>{activePotentials.length}</em></span>
            <b>{money(servicesTotal)}</b>
          </div>
          <div className="sl-calc-cards">
          {activePotentials.map((p) => {
            const vg = p.version_group ?? p.id;
            const grp = groupOf(potentials, vg);
            const idx = grp.findIndex((x) => x.id === p.id);
            return (
              <RevLine key={vg} name={p.label || serviceName(p.service_id)} tag="Service" tagClass="sl-rev-tag-svc"
                line={p} money={money} unit={serviceUnit(p.service_id)} minUnit={serviceMin(p.service_id)}
                onRemove={() => removePotential(p.id)}
                calculator={serviceOf(p.service_id)?.calculator as Calculator | null}
                onOpenCalc={() => setCalcFor({ kind: "service", id: p.id })}
                versionIdx={idx} versionCount={grp.length}
                onPrev={idx > 0 ? () => switchSvcVersion(vg, grp[idx - 1].id) : undefined}
                onNext={idx < grp.length - 1 ? () => switchSvcVersion(vg, grp[idx + 1].id) : undefined}
                onPickVersion={(i) => grp[i] && switchSvcVersion(vg, grp[i].id)}
                onNewVersion={(copy) => newSvcVersion(p.id, copy)} readOnly={wonLock}
                footer={<LineDocs key={p.id} trackingId={tracking.id} lineId={p.id} lineKind="service" phaseId={curPhase} versionLabel={`v${idx + 1}`} />} />
            );
          })}
          </div>
          {leftOutRows("service", potentials)}
          {services.length > 0 && !wonLock && (
            <div className="sl-rvg-add">
              <Select value="" onChange={(v) => v && addPotential(v)} placeholder="+ Add service" options={services.map((s) => ({ value: s.id!, label: s.name }))} />
            </div>
          )}
        </div>

        {revErr && <p className="sl-rev-err">Could not save: {revErr}</p>}
        </div></div>
        {propErr && <p className="sl-rev-err">{propErr}</p>}
      </section>
    ),
    proposals: (
      <DealProposals trackingId={tracking.id} groups={proposalGroups} decks={decks} money={money}
        busy={propBusyId} reloadKey={propsReload} onGenerate={generateProposalFor} onStudio={openStudio} onMain={applyMainLocally} onWon={wonWithProposal} dealWon={status === "won"}
        phaseId={curPhase} onContractFile={proposalContractFile} onSummary={setDkProps} />
    ),
    files: (
      <section className="sl-panel sl-panel-docs">
        <TrackingFiles trackingId={tracking.id} phaseId={curPhase} phases={phases} onFiles={setDkFiles} />
      </section>
    ),
  };

  return (
    <div className="sl sl-detail sl-dmod">
      {pendingHandover && (
        <HandoverConfirm
          deal={title}
          roleName={pendingHandover.plan.role.name} roleColor={pendingHandover.plan.role.color}
          fromNames={pendingHandover.plan.fromIds.map(empName)}
          toName={empName(pendingHandover.plan.toProfile)}
          lastPhase={pendingHandover.plan.lastPhase?.name ?? "—"} toPhase={pendingHandover.plan.toPhase.name}
          onConfirm={confirmHandover} onCancel={() => setPendingHandover(null)} />
      )}
      <header className="sl-head sl-d-head">
        <button className="sl-back" onClick={onBack} aria-label="Back">‹</button>
        {/* the client's logo (from its website), else its initial; its name on hover, a click opens it in Companies */}
        {company ? (
          <button type="button" className="sl-d-logo" onClick={() => navigate("/companies", { state: { focusCompanyId: company.id } })} title={`${company.name} · open in Companies`} aria-label={`${company.name}: open in Companies`}>
            <CompanyLogo name={company.name} website={company.website ?? null} className="sl-d-avatar" />
          </button>
        ) : <CompanyLogo name={title} website={null} className="sl-d-avatar" />}
        <div className="sl-d-id">
          <div className="sl-d-tline">
            {nameEdit !== null ? (
              <input className="sl-dn-input" autoFocus value={nameEdit} maxLength={120} aria-label="Deal name"
                placeholder={clientTitle}
                onChange={(e) => setNameEdit(e.target.value)}
                onBlur={() => void saveDealName()}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { e.stopPropagation(); setNameEdit(null); } }} />
            ) : (
              <h1 className={`sl-title sl-dn-title ${wonLock ? "is-ro" : ""}`} onClick={wonLock ? undefined : () => { setNameErr(null); setNameEdit(dealName.trim() || clientTitle); }} title={wonLock ? undefined : "Rename this deal"}>
                {title}
                {!wonLock && <span className="sl-dn-pen" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
                </span>}
              </h1>
            )}
            {/* the status as an icon: its name on hover, a click opens the four states */}
            <span className="sl-d-stwrap" ref={stRef}>
              <button type="button" className={`sl-d-st is-${status}`} onClick={() => setStMenu((v) => !v)} aria-haspopup="menu" aria-expanded={stMenu}
                title={`${ST_LABEL[status ?? "active"] ?? statusText(status)} · change the status`} aria-label={`Status: ${ST_LABEL[status ?? "active"] ?? statusText(status)}. Change it`}>
                {dkIcon(ST_ICON[status ?? "active"] ?? ST_ICON.active)}
              </button>
              {stMenu && (
                <span className="sl-d-stmenu" role="menu">
                  {(["active", "won", "lost", "paused"] as const).map((st) => {
                    const off = (st === "won" && !winPhase) || (st === "lost" && !lossPhase);
                    return (
                      <button key={st} type="button" role="menuitemradio" aria-checked={status === st} disabled={off}
                        className={`sl-d-stopt is-${st} ${status === st ? "is-on" : ""}`}
                        title={off ? "Set a win / loss phase in the pipeline first" : ST_HINT[st]}
                        onClick={() => { setStMenu(false); if (status !== st) void applyStatus(st); }}>
                        <i>{dkIcon(ST_ICON[st])}</i><span><b>{ST_LABEL[st]}</b><small>{off ? "Needs a win / loss phase" : ST_HINT[st]}</small></span>
                      </button>
                    );
                  })}
                </span>
              )}
            </span>
            {status === "won" && canEditClosed && (
              <button type="button" className={`sl-d-unlock ${wonUnlocked ? "is-on" : ""}`} onClick={() => setWonUnlocked((v) => !v)}
                title={wonUnlocked ? "Lock it again: back to read-only" : "Change its details while it stays won (boss, admins and managers)"}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  {wonUnlocked ? <path d="M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4" /> : <path d="M6 11h12v10H6zM8 11V7a4 4 0 0 1 7.5-2" />}
                </svg>
                {wonUnlocked ? "Editing a won deal · lock" : "Edit anyway"}
              </button>
            )}
            {product && <span className="sl-d-prod">{product.name}</span>}
          </div>
          {nameErr && <span className="sl-dn-err">{nameErr}</span>}
        </div>
        <div className="sl-d-actions">
          {status === "won" && dealClientId && (
            <button type="button" className="sl-openclient-btn" onClick={() => navigate(`/clients?client=${dealClientId}`)} title="Open this client's page">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21V8l9-5 9 5v13" /><path d="M9 21v-7h6v7" /></svg>
              Open client
            </button>
          )}
          {canHandoff && (
            <div className="sl-handoff-wrap">
              <button className={`sl-handoff-btn ${liveHandoffs.length ? "is-sent" : ""}`} onClick={() => { if (handoffMenu) setHandoffMenu(false); else void startHandoffFlow(); }}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                Handoff
              </button>
              {handoffMenu && (
                <>
                  <div className="sl-handoff-layer" onMouseDown={() => { setHandoffMenu(false); setHandoffSent(false); }} />
                  <div className="sl-handoff-pop">
                    {handoffSent ? (
                      <div className="sl-handoff-done">
                        <span className="sl-handoff-done-ico">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5"/></svg>
                        </span>
                        <p className="sl-handoff-done-txt">Handed off</p>
                        <ul className="sl-handoff-done-list">
                          {handoffTargets.filter((tg) => handoffPicked.has(tg.id)).map((tg) => (
                            <li key={tg.id}>{tg.name}</li>
                          ))}
                        </ul>
                        <p className="sl-handoff-done-sub">Waiting in Management, under Incoming.</p>
                        <button className="sl-handoff-done-btn" onClick={() => { setHandoffMenu(false); setHandoffSent(false); }}>Done</button>
                      </div>
                    ) : (
                      <>
                        {removedTargets.length > 0 && (
                          <div className="sl-handoff-warn">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>
                            <span>{removedTargets.map((d) => d.name).join(", ")}: the project created in management was deleted. You can send again.</span>
                          </div>
                        )}
                        {dismissedTargets.length > 0 && (
                          <div className="sl-handoff-warn">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>
                            <span>{dismissedTargets.map((d) => d.name).join(", ")} {dismissedTargets.length === 1 ? "was" : "were"} dismissed in management. You can send again.</span>
                          </div>
                        )}
                        <div className="sl-handoff-head">Hand off to</div>
                        <div className="sl-handoff-list">
                          {handoffTargets.map((tg) => {
                            const on = handoffPicked.has(tg.id);
                            const rec = tg.matched.length > 0;
                            const st = handoffState[tg.id];
                            const locked = st === "pending" || st === "converted";
                            const why = st === "dismissed" ? "Dismissed in management"
                              : st === "removed" ? "Deleted in management"
                              : rec ? tg.matched.join(" · ") : "";
                            return (
                              <button key={tg.id} disabled={locked}
                                className={`sl-handoff-dest ${on ? "is-picked" : ""} ${rec && !locked ? "is-rec" : ""} ${locked ? "is-locked" : ""} ${st === "dismissed" || st === "removed" ? "is-dismissed" : ""}`}
                                title={locked ? "Already handed off - dismiss it in management to send again" : ""}
                                onClick={() => setHandoffPicked((prev) => {
                                  const n = new Set(prev);
                                  if (n.has(tg.id)) n.delete(tg.id); else n.add(tg.id);
                                  return n;
                                })}>
                                <span className={`sl-handoff-check ${on ? "is-on" : ""} ${locked ? "is-locked" : ""}`}>
                                  {locked ? "✓" : on ? "✓" : ""}
                                </span>
                                <span className="sl-handoff-dest-txt">
                                  <span className="sl-handoff-dest-name">{tg.name}</span>
                                  {why && <span className={`sl-handoff-dest-why ${st === "dismissed" ? "is-warn" : ""}`}>{why}</span>}
                                </span>
                                {st === "converted" ? <span className="sl-handoff-badge is-done">client created</span>
                                  : st === "pending" ? <span className="sl-handoff-badge is-wait">in management</span>
                                  : st === "dismissed" ? <span className="sl-handoff-badge is-warn">dismissed</span>
                                  : st === "removed" ? <span className="sl-handoff-badge is-warn">deleted</span>
                                  : rec ? <span className="sl-handoff-badge">sold</span> : null}
                              </button>
                            );
                          })}
                        </div>
                        <button className="sl-handoff-send" disabled={handoffPicked.size === 0} onClick={doHandoff}>
                          Send{handoffPicked.size > 0 ? ` to ${handoffPicked.size}` : ""}
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          <ActionsMenu items={dealActions} />
          <div className="sl-team-wrap is-anchor">
            {teamMenu && (
              <>
                <div className="sl-handoff-layer" onMouseDown={() => setTeamMenu(false)} />
                <div className="sl-team-pop">
                  <div className="sl-team-pop-head">Who is on this deal</div>
                  {employees.length === 0 ? (
                    <p className="sl-team-pop-empty">No people available.</p>
                  ) : (
                    <div className="sl-team-pop-list">
                      {employees.filter((e) => !inactive.has(e.id) || team.includes(e.id) || owner === e.id).map((e) => {
                        const on = team.includes(e.id);
                        const isOwner = owner === e.id;
                        const fit = on ? rolesFor(salesRoles, e.id, tracking.pipeline_id).fit : [];
                        return (
                          <div key={e.id} className={`sl-team-pop-item ${on ? "is-on" : ""}`}>
                          <div className={`sl-team-pop-row ${on ? "is-on" : ""} ${isOwner ? "is-owner" : ""}`}>
                            <button type="button" className="sl-team-pop-main" onClick={() => canAssign && toggleMember(e.id)} disabled={!canAssign}>
                              <span className="sl-team-pop-check">{on && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>}</span>
                              <span className="sl-team-pop-av"><PicOr name={e.name}>{(e.name || "?").slice(0, 1).toUpperCase()}</PicOr></span>
                              <span className="sl-team-pop-name">{e.name}</span>
                              {isOwner && <span className="sl-team-pop-owner-tag">Owner</span>}
                            </button>
                            <button type="button" className={`sl-team-pop-star ${isOwner ? "is-owner" : ""}`}
                              onClick={() => canAssign && toggleOwner(e.id)} disabled={!canAssign}
                              title={isOwner ? "Remove as owner" : "Make owner"} aria-label={isOwner ? "Remove as owner" : "Make owner"}>
                              <svg viewBox="0 0 24 24" fill={isOwner ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2l3 6.5 7 .6-5.3 4.6 1.6 6.9L12 17.8 5.7 20.6l1.6-6.9L2 9.1l7-.6z" /></svg>
                            </button>
                          </div>
                          {fit.length > 0 && (
                            <div className="sl-team-pop-role">
                              <DealRolePicker roles={fit} personName={e.name} describe={describeDealRole}
                                value={resolveDealRole(salesRoles, e.id, tracking.pipeline_id, dealRoles[e.id])?.id ?? null}
                                disabled={!canAssign && e.id !== me?.id}
                                onChange={(rid) => pickDealRole(e.id, rid)} />
                            </div>
                          )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <p className="sl-team-pop-hint">Tap the star to set who owns the deal.</p>
                  {!canAssign && <p className="sl-team-pop-note">Only boss and sales managers can change this.</p>}
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      <div className="sl-scroll">
        {/* Pipeline flow — hero */}
        <div className={`sl-pipe sl-pipe-${status} is-h-${heroSize} ${dkEditing ? "is-adjusting" : ""}`}>
          <div className="sl-pipe-body">
            {/* one figure: the close chance the pipeline gives this phase (Settings › Pipelines); only when the
                phase has none, how far along the phases the deal is (100% shared between them) */}
            <div className={`sl-pipe-stat is-${closeProb != null ? "prob" : "steps"} tone-${probTone}`}
              title={closeProb != null ? "Chance this deal closes in this phase, as set for the pipeline" : "No close chance set for this phase in the pipeline: how far along its phases the deal is"}>
              <span className="sl-pipe-pct">{closeProb ?? pct}<i>%</i></span>
              <span className="sl-pipe-pct-k">{closeProb != null ? "close" : "of the way"}</span>
            </div>
            <div className="sl-flow">
              {phases.length === 0 ? <span className="sl-pipe-empty">This pipeline has no phases.</span> : phases.map((p, i) => {
                const entered = phaseEnteredAt(p.id);
              const isLost = phases[curIdx]?.sales_outcome === "loss";
              const state = i === curIdx ? "cur" : isLost ? (i <= lostAt ? "done" : "future") : i < curIdx ? "done" : "future";
              return (
                <div key={p.id} className="sl-flow-item">
                  {i > 0 && <div className={`sl-flow-bar ${(isLost ? i <= lostAt : i <= curIdx) ? "is-on" : ""}`} />}
                  <button className={`sl-flow-node is-${state} ${p.sales_outcome ? `oc-${p.sales_outcome}` : ""} ${wonLock ? "is-ro" : ""}`} onClick={() => { if (!wonLock) applyPhase(p.id); }}
                    title={wonLock ? "The deal is won: set it back to Active (Actions) to change it" : undefined}>
                    <span className="sl-flow-num">{p.sales_outcome === "win" ? "★" : p.sales_outcome === "loss" ? "✕" : state === "done" ? "✓" : i + 1}</span>
                    <span className="sl-flow-text">
                      <span className="sl-flow-name">{p.name}</span>
                      <span className={`sl-flow-date ${state !== "future" && !wonLock ? "is-edit" : ""} ${dateEdit === p.id ? "is-on" : ""}`}
                        title={state !== "future" && !wonLock ? "Change the date" : undefined}
                        onClick={(ev) => { if (state === "future" || wonLock) return; ev.stopPropagation(); dateAnchor.current = ev.currentTarget; setDateEdit(p.id); }}>
                        {entered ? fmtDate(entered) : state !== "future" && !wonLock ? "+ date" : "—"}
                        {state !== "future" && !wonLock && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>}
                      </span>
                    </span>
                  </button>
                </div>
              );
            })}
            </div>
            {dateEdit && (
              <DatePicker hideTrigger open anchorRef={dateAnchor} value={(phaseEnteredAt(dateEdit) ?? "").slice(0, 10)}
                maxDate={new Date().toISOString().slice(0, 10)}
                onOpenChange={(o) => { if (!o) setDateEdit(null); }}
                onChange={(d) => { const id = dateEdit; setDateEdit(null); void changePhaseDate(id, d); }} />
            )}
          </div>
          {heroSize === "tall" && phases.length > 0 && (() => {
            const since = curPhase ? phaseEnteredAt(curPhase) : null;
            const days = since ? Math.max(0, Math.floor((Date.now() - new Date(since).getTime()) / 864e5)) : null;
            return (
              <div className="sl-pipe-more">
                <span className="sl-pipe-meter"><i style={{ width: `${Math.max(2, pct)}%` }} /></span>
                <span className="sl-pipe-more-t">
                  {curIdx >= 0 ? <>Phase <b>{curIdx + 1}</b> of {phases.length} · <b>{phases[curIdx].name}</b></> : `${phases.length} phases`}
                  {days != null && <> · {days === 0 ? "reached today" : `${days} ${days === 1 ? "day" : "days"} in it`}</>}
                </span>
              </div>
            );
          })()}
        </div>
        {dkEditing && (
          <div className="sl-pipe-adj">
            <span className="sl-pipe-rz" onPointerDown={heroDrag} title="Pull up or down to make the top bar slimmer or taller" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 9l4-4 4 4M8 15l4 4 4-4" /></svg>
            </span>
            <span className="sl-pipe-adj-k">Top bar</span>
            <span className="sl-pipe-adj-seg" role="radiogroup" aria-label="Top bar height">
              {HERO_SIZES.map((h) => (
                <button key={h.k} type="button" role="radio" aria-checked={heroSize === h.k} className={heroSize === h.k ? "is-on" : ""} onClick={() => dkSetHero(h.k)}>{h.label}</button>
              ))}
            </span>
          </div>
        )}

        {/* The deal's work: cards on a board you can arrange (same grid as the home page) */}
        <div className={`sl-work dk ${dkEditing ? "is-adjusting" : ""}`} ref={dkWorkRef}>
          {dkLive && (
            <HomeBoard kit={dkKit} duo className="dk-board" items={dkShown} editing={dkEditing} step={dkStep} slotRef={dkSlotRef} flash={dkFlash}
              onOpen={() => {}} onPreview={setDkPreview} onChange={(next) => dkChangeItems(dkFromShown(next))} onRemove={dkRemove} />
          )}
          {(dkPreview ?? dkShown).map((it) => {
            const el = dkEls[it.id];
            if (!el) return null;
            const sk = DEAL_KIT.shown(it);
            const k = dkKey(sk);
            const body = sk.endsWith(".mini") ? dkMiniView(k) : dkFull[k];
            const ctl = dkEditing ? { open: !it.folded } : { open: !it.folded, toggle: () => dkToggle(it.key) };
            return body ? createPortal(<FoldOpen.Provider value={ctl}>{body}</FoldOpen.Provider>, el, it.id) : null;
          })}
        </div>
      </div>

      {dkEditing && (
        <div className="hb-dock dk-dock" role="toolbar" aria-label="Adjust the deal page">
          <span className="hb-dock-t">
            <b>Adjusting the deal page</b>
            <small>Drag a card anywhere: it stays where you drop it · pull an edge to resize</small>
          </span>
          {dkHidden.length > 0 && (
            <span className="dk-add-wrap">
              <button type="button" className="hb-dock-add" onClick={() => setDkAdd((v) => !v)} aria-expanded={dkAdd}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                Add cards<em>{dkHidden.length}</em>
              </button>
              {dkAdd && (
                <span className="dk-add" role="menu">
                  <b className="dk-add-h">Cards you took off</b>
                  {dkHidden.map((k) => (
                    <button key={k} type="button" role="menuitem" onClick={() => dkAddCard(k)} style={{ ["--c" as string]: DK[k].color } as CSSProperties}>
                      <span className="dk-add-ico">{dkIcon(DK[k].icon)}</span>
                      <span className="dk-add-t"><b>{DK[k].title}</b><small>{DK[k].hint}</small></span>
                      <em>+ Add</em>
                    </button>
                  ))}
                </span>
              )}
            </span>
          )}
          <span className="hb-dock-seg" role="radiogroup" aria-label="Top bar">
            <span className="hb-dock-k">Top bar</span>
            {HERO_SIZES.map((h) => (
              <button key={h.k} type="button" role="radio" aria-checked={heroSize === h.k} className={heroSize === h.k ? "is-on" : ""} onClick={() => dkSetHero(h.k)}>{h.label}</button>
            ))}
          </span>
          <span className="hb-dock-sep" />
          <button type="button" className="hb-dock-btn" onClick={dkTidy} title="Move every card up as far as it goes, closing the gaps">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>Close gaps
          </button>
          <button type="button" className="hb-dock-btn" onClick={() => setDkDraft(dkDefault(hasFields))} title="Back to the layout everyone starts with">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" /></svg>Reset
          </button>
          <button type="button" className="hb-dock-btn" onClick={() => dkFinish(false)}>Cancel</button>
          <button type="button" className="hb-dock-done" onClick={() => dkFinish(true)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5L20 7" /></svg>Done
          </button>
        </div>
      )}

      {ctEdit && (
        <ContractModal contract={ctEdit} products={products as any} money={money} readOnly={wonLock}
          onClose={() => setCtEdit(null)}
          onSaved={(c) => { setDealContracts((xs) => (xs.some((x) => x.id === c.id) ? xs.map((x) => (x.id === c.id ? c : x)) : [...xs, c])); setCtEdit(null); }}
          onDeleted={(id) => { setDealContracts((xs) => xs.filter((x) => x.id !== id)); setCtEdit(null); }} />
      )}
      {calcFor && (() => {
        if (calcFor.kind === "product") {
          const tp = tprods.find((x) => x.id === calcFor.id);
          if (!tp) return null;
          const prod = productOf(tp.product_id);
          return (
            <LineCalcModal
              title={prod?.name ?? "Product"}
              line={tp}
              tiers={prod?.tiers}
              calculator={prod?.calculator as Calculator | null}
              money={money}
              partnerItem={{ type: "product", id: tp.product_id, broughtBy: company?.partner_id ?? null }}
              defaultIncrements={catalogIncrements(prod)}
              onApply={(patch) => patchProduct(tp.id, patch)}
              onClose={() => setCalcFor(null)}
            />
          );
        }
        const ps = potentials.find((x) => x.id === calcFor.id);
        if (!ps) return null;
        const svc = serviceOf(ps.service_id);
        return (
          <LineCalcModal
            title={ps.label || svc?.name || "Service"}
            line={ps}
            roles={svc?.roles}
            roleName={(id) => roleNameOf(id, clientRoles)}
            calculator={svc?.calculator as Calculator | null}
            unit={svc?.rate_unit ?? "day"}
            minUnit={serviceMin(ps.service_id)}
            money={money}
            partnerItem={{ type: "service", id: ps.service_id, broughtBy: company?.partner_id ?? null }}
            onApply={(patch) => patchPotential(ps.id, patch)}
            onClose={() => setCalcFor(null)}
          />
        );
      })()}

      {clientFormOpen && clientPrefill && (
        <HandoffClientForm
          prefill={clientPrefill}
          catalog={clientCatalog}
          mode={clientFormMode}
          signingDefault={contractInit?.signDate || wonDay()}
          standalone={!pendingHandoff}
          services={dealContractLines().filter((l) => l.kind === "service")}
          onServiceChange={contractLineChange}
          contractInitial={contractInit}
          contractMissing={contractMissing}
          dealName={dealName || company?.name || "Deal"}
          contractDefaults={contractDefaults}
          onGenerateDoc={generateContractDoc}
          docBusy={contractDocBusy}
          docFile={contractDocFile ? { name: contractDocFile.name, open: () => openTrackingFile(contractDocFile.storage_path) } : null}
          extraSteps={flowMode ? ["Handoff"] : []}
          signed={signedProp}
          onAttachSigned={attachSignedFromStep}
          groupWith={clientFormMode === "attach" ? { options: groupOpts, value: groupInto, onChange: setGroupInto } : null}
          onClose={() => { setClientFormOpen(false); setPendingHandoff(null); setClientPrefill(null); setAttachClientId(null); setClientFormMode("create"); endFlow(); }}
          onConfirm={clientFormMode === "attach" ? attachClientAndHandoff : saveClientAndHandoff}
        />
      )}

      {contractOpen && (
        <ContractPanel
          dealName={dealName || company?.name || "Deal"}
          eyebrow={contractOpen === "handoff" ? "Handoff · contract" : "Deal won · contract"}
          money={money}
          lines={dealContractLines()}
          initial={contractInit}
          signDefault={wonDay()}
          missing={contractMissing}
          steps={contractOpen === "handoff" || flowMode ? [{ label: "Client", done: true }, { label: "Contract", on: true }, { label: "Handoff" }] : undefined}
          onLineChange={contractLineChange}
          primaryLabel={contractOpen === "handoff" || flowMode ? "Save & continue" : "Save contract"}
          busy={contractBusy}
          error={contractErr}
          defaults={contractDefaults}
          onGenerateDoc={generateContractDoc}
          docBusy={contractDocBusy}
          docFile={contractDocFile ? { name: contractDocFile.name, open: () => openTrackingFile(contractDocFile.storage_path) } : null}
          onSkip={flowMode ? () => { setContractOpen(null); endFlow(); } : undefined}
          signed={signedProp}
          onAttachSigned={attachSignedFromStep}
          onSave={async (terms) => {
            const ok = await saveContract(terms);
            // The handoff goes on even when the contract column isn't there yet.
            if (!ok && !((contractOpen === "handoff" || flowMode) && contractMissing)) return;
            const next = contractOpen;
            setContractOpen(null);
            if (next === "handoff") setConfirmOpen(true);
            else if (flowMode) toTargetStep();
          }}
          onClose={() => { if (contractOpen === "handoff") setPendingHandoff(null); setContractOpen(null); endFlow(); }}
        />
      )}

      {confirmOpen && confirmClient && (
        <HandoffConfirmServices
          clientName={company?.name ?? "this client"}
          skipPrompt={confirmSkipPrompt}
          client={confirmClient}
          services={confirmServices}
          products={confirmProductCards()}
          extras={confirmExtras}
          money={money}
          onClose={() => { setConfirmOpen(false); setPendingHandoff(null); }}
          onConfirm={async ({ services, client, share, pkg, products: chosenProducts }) => {
            // The versions picked in the panel become the active ones on the deal.
            for (const sv of services) {
              const g = sv.group ?? sv.key;
              if (activeOfGroup(potentials, g)?.id !== sv.key) await switchSvcVersion(g, sv.key);
            }
            for (const pr of chosenProducts) {
              if (activeOfGroup(tprods, pr.group)?.id !== pr.key) await switchProdVersion(pr.group, pr.key);
            }
            // The client's contract gets the product version picked here, priced
            // from its calculator, with the breakdown to show on the client page.
            const signed = services.map((x) => x.signingDate).filter(Boolean).sort()[0] || null;
            // a contract with a grace period starts after it is signed
            const startDay = (contractInit ?? (await loadContractInit()))?.contractStart || signed;
            const cidRow = tracking.company_id ? (await supabase.from("clients").select("id").eq("company_id", tracking.company_id).limit(1)).data?.[0] as any : null;
            if (cidRow?.id) {
              for (const pr of chosenProducts) {
                const l: any = pr.line;
                const bd = lineBreakdown(pr.line, pr.calculator, pr.catalogBase);
                const patch: Record<string, any> = {
                  price: Math.round(bd.unitPrice * 100) / 100, quantity: l.recurring ? 1 : bd.qty,
                  recurring: !!l.recurring, period: l.period ?? null, term_years: l.term_years ?? null,
                  discount_mode: "none", discount_value: 0,
                  breakdown: {
                    version: pr.versionLabel, multiplier: bd.multiplierLabel, gross: bd.gross, discount: bd.discount, total: bd.total,
                    rows: bd.rows.map((r) => ({ label: r.label, detail: r.detail, amount: r.amount, discount: r.discount })),
                    years: bd.years, partnerYears: bd.partnerYears,
                  },
                };
                // Yearly increases travel as the contract's payment terms (one term per year).
                const sched = l.recurring ? incrementsToSchedule(bd.years[0] ?? 0, Number(l.term_years) || 1, l.increments) : null;
                if (sched) { patch.schedule = sched; if (l.increments?.mode === "pct") patch.annual_increase_pct = Number(l.increments.value) || 0; }
                const write = async (body: Record<string, any>) => {
                  const up = await supabase.from("client_products").update(body)
                    .eq("client_id", cidRow.id).eq("tracking_id", tracking.id).eq("product_id", pr.productId).select("id");
                  if (up.error) return up.error;
                  if ((up.data ?? []).length) return null;
                  const ins = await supabase.from("client_products").insert({
                    ...body, client_id: cidRow.id, tracking_id: tracking.id, product_id: pr.productId,
                    signing_date: signed, start_date: startDay, status: "active",
                  });
                  return ins.error;
                };
                let e = await write(patch);
                // Before handoff_v3.sql there is no breakdown column.
                if (e && /breakdown/i.test(e.message)) { const { breakdown: _b, ...rest } = patch; e = await write(rest); }
                if (e && /schedule/i.test(e.message)) { const { breakdown: _b, schedule: _s, ...rest } = patch; e = await write(rest); }
                if (e) console.warn("client product not updated:", e.message);
              }
            }
            // Client details, payment terms and documents are NOT written here: they
            // travel in the package and management applies them on "Build project"
            // (keep / fill blanks / update; documents are added, never replaced).
            // Create any brand-new contacts on the company; capture their real ids.
            let created: { localId: string; id: string }[] = [];
            if (tracking.company_id) {
              created = await syncNewContactsToCompany(tracking.company_id, client.contacts).catch(() => []) as any;
            }
            // A service's contactIds are "keys": a real id for existing contacts,
            // a local id for new ones. Map keys -> real contact ids.
            const toRealId = (k: string) => created.find((n) => n.localId === k)?.id ?? k;
            const byKey = (k: string) => client.contacts.find((c) => (c.sourceId ?? c.id) === k);

            const dealContactIds = new Set<string>();
            for (const s of services) {
              const realIds = ((s as any).contactIds ?? []).map(toRealId).filter(Boolean) as string[];
              realIds.forEach((id) => dealContactIds.add(id));
              const bc = byKey((s as any).billingContactId);
              const bt = (s as any).billTo as BillTo | null | undefined;
              await updatePotentialServiceTerm(s.key, {
                price: (s.line as any).price, quantity: (s.line as any).quantity,
                recurring: (s.line as any).recurring, period: (s.line as any).period,
                term_years: (s.line as any).term_years, tier_id: (s.line as any).tier_id ?? null,
                calc_values: (s.line as any).calc_values, calc_discounts: (s.line as any).calc_discounts,
                calc_rates: (s.line as any).calc_rates, discount_mode: (s.line as any).discount_mode,
                discount_value: (s.line as any).discount_value,
                contact_ids: realIds,
                billing_contact_name: bt?.companyId ? (bt.contactName || null) : bc?.name ?? null,
                billing_contact_email: bt?.companyId ? (bt.contactEmail || null) : bc?.email ?? null,
                // invoiced to another company (161_line_bill_to.sql)
                bill_to: billToRow(bt),
              } as any).catch(() => {});
            }
            // The deal's contacts = the union of every service's contacts.
            const unionIds = Array.from(dealContactIds);
            await setTrackingContacts(tracking.id, unionIds).catch(() => {});
            setTrackingContactIds(unionIds);

            const extras = confirmExtras;
            // What the client page shows from sales: excluded notes/tasks are hidden,
            // and the deal's documents now live in the client folders (or stay in sales).
            if (extras) {
              const offSet = new Set(share.off);
              const split = (items: { id: string }[], prefix: string, blockOn: boolean) => ({
                yes: items.filter((x) => blockOn && !offSet.has(`${prefix}:${x.id}`)).map((x) => x.id),
                no: items.filter((x) => !blockOn || offSet.has(`${prefix}:${x.id}`)).map((x) => x.id),
              });
              const n = split(extras.notes, "note", share.blocks.notes);
              const t = split(extras.tasks, "task", share.blocks.tasks);
              await Promise.all([
                n.yes.length && supabase.from("tracking_notes").update({ share_client: true }).in("id", n.yes),
                n.no.length && supabase.from("tracking_notes").update({ share_client: false }).in("id", n.no),
                t.yes.length && supabase.from("tracking_tasks").update({ share_client: true }).in("id", t.yes),
                t.no.length && supabase.from("tracking_tasks").update({ share_client: false }).in("id", t.no),
                // "Don't send" documents stay in sales; the rest are copied on Build project.
                (() => {
                  const hide = extras.docs.filter((d) => !destFolder(share.docDest[d.id] ?? "skip")).map((d) => d.id);
                  return hide.length && supabase.from("tracking_files").update({ share_client: false }).in("id", hide);
                })(),
              ].map((p) => Promise.resolve(p).catch(() => null)));
            }

            // Rebuild what goes to management from the calculator as edited in this
            // panel (the destinations were first priced before those edits).
            let toSend = pendingHandoff;
            if (pendingHandoff) {
              // Per line: the version picked in the panel, with the edits made there.
              const chosen = new Map(services.map((x) => [x.group ?? x.key, x]));
              const pots = activePotentials.map((p) => {
                const c = chosen.get(p.version_group ?? p.id);
                if (!c) return p;
                const row = potentials.find((q) => q.id === c.key) ?? p;
                return { ...row, ...(c.line as any), version_active: true } as PotentialService;
              });
              const picked = handoffTargets.filter((t) => pendingHandoff.some((d) => d.id === t.id));
              const chosenP = new Map(chosenProducts.map((x) => [x.group, x]));
              const prods = activeTprods.map((tp) => {
                const c = chosenP.get(tp.version_group ?? tp.id);
                return c ? ({ ...(tprods.find((q) => q.id === c.key) ?? tp), version_active: true } as TrackingProduct) : tp;
              });
              if (picked.length) toSend = destinationsFor(picked, pots, prods);
            }
            if (toSend) { await sendHandoff(toSend, pkg); setPendingHandoff(null); }
            setConfirmOpen(false);
          }}
        />
      )}

      {docStudio && (
        <DocStudio
          trackingId={tracking.id} phaseId={curPhase} kind={docStudio.kind}
          proposal={{ id: docStudio.proposal.id, name: docStudio.proposal.name, doc: docStudio.proposal.doc }}
          data={docStudio.data} productIds={docStudio.productIds} serviceIds={docStudio.serviceIds} seller={seller}
          sector={(company as any)?.sector ?? null} contract={docStudio.contract} dealValue={potentialShown}
          onClose={() => { setDocStudio(null); setPropsReload((n) => n + 1); }}
          onSaveDoc={(html) => saveProposalDoc(docStudio.proposal.id, docStudio.proposal.deck_id ?? null, { ...(docStudio.proposal.doc ?? {}), html } as any)}
          onSavedFile={async (fileId, kind) => {
            // The contract document: kept on the deal's contract (shown in the contract step and on the client).
            if (kind === "contract") {
              const cur = (await loadDealContract(tracking.id).catch(() => ({ terms: null }))).terms ?? contractInit;
              if (cur) { const next = { ...cur, documentFileId: fileId }; const e = await saveDealContract(tracking.id, next); if (!e) setContractInit(next); }
              return null;
            }
            // the proposal's document is the one that goes with it (and to the handoff)
            if (kind !== "proposal") return null;
            const p = docStudio.proposal;
            const f = proposalFigures(p.lines, proposalGroups);
            const { error } = await saveDealProposal({ ...p, deck_id: undefined, file_id: fileId, gross: f.gross, partner: f.partner, total: f.total, is_main: undefined });
            return error;
          }}
          onLegacyDeck={decks && decks.length > 0 ? () => { const d = docStudio; setDocStudio(null); setStudio({ proposal: d.proposal, data: d.data, productIds: d.productIds, serviceIds: d.serviceIds }); } : undefined}
        />
      )}

      {studio && decks && decks.length > 0 && (
        <ProposalStudio
          proposal={studio.proposal} decks={decks} data={studio.data}
          productIds={studio.productIds} serviceIds={studio.serviceIds} seller={seller}
          onClose={() => { setStudio(null); setPropsReload((n) => n + 1); }}
          onSaveDoc={(deckId, doc) => saveProposalDoc(studio.proposal.id, deckId, doc)}
          onDecksChanged={(ds) => setDecks(ds)}
          onGenerated={async (blob, fileName) => {
            const p = studio.proposal;
            // Kept on the deal: it goes with the handoff into the client's folders.
            const { file, error } = await uploadTrackingFile(tracking.id, curPhase, blob, fileName, `Proposal · ${p.name}`);
            if (error || !file) return error ?? "unknown error";
            const f = proposalFigures(p.lines, proposalGroups);
            const { error: e2 } = await saveDealProposal({ ...p, deck_id: undefined, file_id: file.id, gross: f.gross, partner: f.partner, total: f.total, is_main: undefined });
            return e2;
          }}
        />
      )}

      {phaseEditor && (
        <PhaseEditor
          services={phaseEditor.services}
          onClose={() => setPhaseEditor(null)}
          onConfirm={(override) => { const sel = phaseEditor.sel; setPhaseEditor(null); generateWithSel("pptx", sel, override); }}
          onSkip={() => { const sel = phaseEditor.sel; setPhaseEditor(null); generateWithSel("pptx", sel); }}
        />
      )}

      {propPick && (
        <ProposalPicker
          kind={propPick}
          groups={[
            ...Array.from(new Set(tprods.map((p) => p.version_group ?? p.id))).map((vg) => {
              const grp = groupOf(tprods, vg as string);
              const active = activeOfGroup(tprods, vg as string);
              return { key: `p:${vg}`, tag: "Product", name: productName((active ?? grp[0])?.product_id ?? null),
                versions: grp.map((v, i) => ({ id: v.id, label: `v${i + 1}`, amount: lineBreakdown(v, productOf(v.product_id)?.calculator as Calculator | null, productOf(v.product_id)?.tiers?.find((x: any) => x.id === v.tier_id)?.price).total })),
                activeId: active?.id ?? grp[grp.length - 1]?.id, leftOut: !active };
            }),
            ...Array.from(new Set(potentials.map((p) => p.version_group ?? p.id))).map((vg) => {
              const grp = groupOf(potentials, vg as string);
              const active = activeOfGroup(potentials, vg as string);
              return { key: `s:${vg}`, tag: "Service", name: ((active ?? grp[0])?.label || serviceName((active ?? grp[0])?.service_id ?? null)),
                versions: grp.map((v, i) => ({ id: v.id, label: `v${i + 1}`, amount: lineBreakdown(v, serviceOf(v.service_id)?.calculator as Calculator | null, undefined, serviceMin(v.service_id)).total })),
                activeId: active?.id ?? grp[grp.length - 1]?.id, leftOut: !active };
            }),
          ]}
          money={money}
          onClose={() => setPropPick(null)}
          onConfirm={(sel) => doGenerate(propPick, sel)}
        />
      )}

      {wonPrompt && (
        <HxPrompt icon="trophy" title="Deal won — create the client?"
          sub={flowMode ? <>Three quick steps: <b>{company?.name ?? "the client"}</b>'s legal details and contacts, then the contract (dates, prices, signatories — and its PDF), then where it's handed off.</> : <>Set up <b>{company?.name ?? "the client"}</b> now with its legal details, contacts and the products signed. Signing dates start on the day it was won. The handoff to management stays for later.</>}
          ghost="Later" primary="Create client" busy={clientBusy}
          onGhost={() => { setWonPrompt(false); endFlow(); }} onClose={() => { setWonPrompt(false); endFlow(); }} onPrimary={() => void createClientNow()} />
      )}
      {contractAsk && (
        <HxPrompt icon="trophy" title="Deal won — set up the contract?"
          sub={<><b>{company?.name ?? "The client"}</b> is already a client. Review the contract now — dates, prices, people and signatories — and generate it as a PDF. The handoff comes right after.</>}
          ghost="Later" primary={contractInit ? "Review contract" : "Create contract"}
          onGhost={endFlow} onClose={endFlow}
          onPrimary={() => { setContractAsk(false); setContractErr(null); setContractOpen("deal"); }} />
      )}
      {targetOpen && (
        <HandoffTargetStep
          clientName={company?.name ?? "the client"}
          targets={handoffTargets}
          picked={handoffPicked}
          state={handoffState}
          onToggle={(id) => setHandoffPicked((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; })}
          onLater={endFlow}
          onSend={() => void doHandoff()}
        />
      )}
      <FlowMorph active={!!flowMode || clientFormOpen || !!contractOpen || targetOpen || confirmOpen || wonPrompt || contractAsk || !!flowDone || clientDone}
        onIdle={() => {
          // every card of the flow is gone: nothing may stay open (or blurred) behind them
          setFlowMode(null); setContractAsk(false); setTargetOpen(false); setClientFormOpen(false); setConfirmOpen(false);
          setContractOpen(null); setWonPrompt(false); setFlowDone(null); setClientDone(false);
        }} />
      {flowDone && (
        <HxPrompt icon="check" title="Handed off"
          sub={<><b>{company?.name ?? "The client"}</b> went to {flowDone.join(", ")}. It waits in Management, under Incoming.</>}
          ghost="" primary="Done" onGhost={() => setFlowDone(null)} onClose={() => setFlowDone(null)} onPrimary={() => setFlowDone(null)} />
      )}
      {clientDone && (
        <HxPrompt icon="check" title="Client ready"
          sub={<><b>{company?.name ?? "The client"}</b> is set up. When the services are ready, send them to management with <b>Handoff</b>.</>}
          ghost={canHandoff ? "Close" : ""} primary={canHandoff ? "Open handoff" : "Done"}
          onGhost={() => setClientDone(false)} onClose={() => setClientDone(false)}
          onPrimary={() => { setClientDone(false); if (canHandoff) setHandoffMenu(true); }} />
      )}

      {lossModal && (
        <LossReasonModal
          reasons={lossReasons}
          reason={lossReason} details={lossDetails}
          onReasons={async () => setLossReasons(await listLossReasons().catch(() => []))}
          onSave={async (r, d) => {
            setLossReasonState(r); setLossDetails(d);
            await setLossReason(tracking.id, r || null, d || null).catch(() => {});
            setLossModal(false);
          }}
          onClose={() => setLossModal(false)}
        />
      )}

      {confirmDlg && (
        <div className="sl-cf-backdrop" onMouseDown={() => setConfirmDlg(null)}>
          <div className="sl-cf" onMouseDown={(e) => e.stopPropagation()} role="alertdialog" aria-modal="true">
            <div className="sl-cf-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /></svg>
            </div>
            <h3 className="sl-cf-title">{confirmDlg.title}</h3>
            <p className="sl-cf-msg">{confirmDlg.message}</p>
            <div className="sl-cf-actions">
              <button className="sl-cf-cancel" onClick={() => setConfirmDlg(null)}>Cancel</button>
              <button className="sl-cf-confirm" onClick={() => { const fn = confirmDlg.onConfirm; setConfirmDlg(null); fn(); }}>{confirmDlg.confirmLabel ?? "Delete"}</button>
            </div>
          </div>
        </div>
      )}

      {itemsModal && (
        <ItemsModal
          kind={itemsModal}
          phases={phases}
          onClose={() => setItemsModal(null)}
          notes={notes} tasks={tasks} meetings={meetings}
          people={mentionPeople} fmtMeet={fmtMeet}
          onEditNote={editNote} onDeleteNote={removeNote}
          onFlipTask={flipTask} onEditTask={editTask} onDeleteTask={removeTask} onOpenTask={setOpenTaskId} canDeleteTask={canDelete}
          nameOf={empName}
          onEditMeeting={editMeeting} onKindMeeting={setMeetingKind} onDeleteMeeting={removeMeeting} onOutlookMeeting={retryOutlook}
          MiniAssignees={MiniAssignees}
        />
      )}

      {openTask && createPortal(
        <TaskPanel task={asMyTask(openTask)} onClose={() => setOpenTaskId(null)}
          onChange={(patch) => setTasks((xs) => xs.map((x) => (x.id === openTask.id ? { ...x, ...patch } : x)))}
          onDelete={canDelete(openTask) ? async () => {
            const id = openTask.id;
            const e = await deleteTask(id);
            if (e) { window.alert(e); return; }
            setOpenTaskId(null); setTasks((xs) => xs.filter((t) => t.id !== id));
          } : undefined}
          onExpand={() => { setTaskWindow(asMyTask(openTask)); setOpenTaskId(null); }} />,
        document.body,
      )}
      {taskWindow && (
        <TaskWorkspace initialId={taskWindow.id} extra={taskWindow}
          onClose={() => { setTaskWindow(null); void loadTasks(tracking.id).then(setTasks); }} />
      )}
    </div>
  );
}
/* ---- The activity card ---- */
const COMPOSERS = ["notes", "tasks", "meetings"] as const;
const HIST_STEP = 8;
const AH_ICON: Record<string, string> = {
  notes: "M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z",
  tasks: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  meetings: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  done: "M20 6 9 17l-5-5",
};

// ============================ Note item (expand/collapse + inline edit) ============================
/**
 * While a note / task is being edited: put the cursor in its first field, and
 * let Escape cancel the edit (only — not close the list it's in).
 */
function useEditFocus(editing: boolean, cancel: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useEffect(() => {
    if (!editing) return;
    const el = ref.current?.querySelector<HTMLElement>("[contenteditable]");
    if (el) {
      el.focus();
      const sel = window.getSelection();
      if (sel) { const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); sel.removeAllRanges(); sel.addRange(r); }
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); cancelRef.current(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editing]);
  return ref;
}

function NoteItem({ note, people, onEdit, onDelete, tagged, children, author, phase }: {
  people: MentionPerson[];
  note: TrackNote;
  onEdit: (id: string, body: string) => void | Promise<void>;
  onDelete: (id: string) => void;
  tagged?: React.ReactNode;
  children?: React.ReactNode;
  /** Who wrote it (notes from before the author was recorded have none). */
  author?: string | null;
  /** The deal phase it was written in. */
  phase?: string | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.body);
  const [overflowing, setOverflowing] = useState(false);
  const pRef = useRef<HTMLParagraphElement>(null);

  // Detect whether the collapsed text is clipped (so we only show the toggle when needed).
  useEffect(() => {
    const el = pRef.current;
    if (el && !editing) setOverflowing(el.scrollHeight > el.clientHeight + 2);
  }, [note.body, editing, expanded]);

  const save = async () => {
    const body = draft.trim();
    if (body && body !== note.body) await onEdit(note.id, body);
    setEditing(false);
  };
  const cancel = () => { setDraft(note.body); setEditing(false); };
  const editRef = useEditFocus(editing, cancel);
  const when = note.created_at ? new Date(note.created_at) : null;
  const whenText = when ? when.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "";
  const who = author || "Note";

  if (editing) {
    return (
      <div className="sl-edit-card" ref={editRef} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }}>
        <div className="sl-edit-card-head">
          <span className="sl-edit-card-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
          </span>
          <b>Editing note</b>
          <small>Type @ to tag someone · Ctrl/⌘ + Enter to save</small>
        </div>
        <MentionInput multiline value={draft} onChange={setDraft} people={people} className="sl-edit-field" placeholder="Write the note…" />
        <div className="sl-edit-card-foot">
          <button className="sl-edit-cancel" onClick={cancel}>Cancel</button>
          <button className="sl-edit-save" onClick={save} disabled={!draft.trim()}>Save note</button>
        </div>
      </div>
    );
  }

  return (
    <article className="sl-note sl-note-card">
      <header className="sl-note-top">
        <span className={`sl-note-av ${author ? "" : "is-anon"}`} aria-hidden="true">{author ? author.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") : "✎"}</span>
        <div className="sl-note-by">
          <b>{who}</b>
          <small>{whenText}{phase ? <> · <span className="sl-note-phase">{phase}</span></> : null}</small>
        </div>
        <div className="sl-note-tools">
          {tagged}
          <button className="sl-note-edit-btn" onClick={() => { setDraft(note.body); setEditing(true); }} aria-label="Edit" title="Edit">✎</button>
          <button className="sl-note-x" onClick={() => onDelete(note.id)} aria-label="Delete" title="Delete">×</button>
        </div>
      </header>
      <p
        ref={pRef}
        className={`sl-note-body ${expanded ? "is-expanded" : "is-clamped"}`}
        onClick={() => (overflowing || expanded) && setExpanded((v) => !v)}
        style={{ cursor: (overflowing || expanded) ? "pointer" : "default" }}
      >
        <MentionText text={note.body} />
      </p>
      {(overflowing || expanded) && (
        <button className="sl-note-more" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
      {children}
    </article>
  );
}

// ============================ Task item (name, description, priority, stage) ============================
/**
 * One task: the tick, its name and description, and chips for priority,
 * stage (status + %) and when it's due. The row is tinted by priority and the
 * stage pill is solid, so both read at a glance. Click it to open the task
 * panel (status, %, progress notes); ✎ edits the name and description in place.
 */
function TaskItem({ task, people, overdue, onToggle, onEdit, onDelete, onOpen, tagged, canDelete = true }: {
  people: MentionPerson[];
  task: TrackTask;
  overdue?: boolean;
  onToggle: (t: TrackTask) => void;
  onEdit: (id: string, title: string, description?: string) => void | Promise<void>;
  onDelete: (id: string) => void;
  onOpen?: (id: string) => void;
  tagged?: React.ReactNode;
  /** Only whoever created the task can delete it. */
  canDelete?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.title);
  const [draftDesc, setDraftDesc] = useState(task.description ?? "");
  // the moment it's ticked off: the ring bursts and the name is struck through
  const [pop, setPop] = useState(false);
  const prio = task.priority ?? "normal";
  const status = task.status ?? (task.done ? "done" : "todo");
  const progress = task.progress ?? (task.done ? 100 : 0);
  const isProcess = task.kind === "process";

  const save = async () => {
    const v = draft.trim();
    if (!v) return;
    if (v !== task.title || draftDesc.trim() !== (task.description ?? "").trim()) await onEdit(task.id, v, draftDesc);
    setEditing(false);
  };
  const cancel = () => { setDraft(task.title); setDraftDesc(task.description ?? ""); setEditing(false); };
  const editRef = useEditFocus(editing, cancel);

  if (editing) {
    return (
      <div className={`sl-edit-card is-p-${prio}`} ref={editRef} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }}>
        <div className="sl-edit-card-head">
          <span className="sl-edit-card-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
          </span>
          <b>Editing task</b>
          <small>Type @ to tag someone · Ctrl/⌘ + Enter to save</small>
        </div>
        <label className="sl-edit-lbl">Name</label>
        <MentionInput value={draft} onChange={setDraft} people={people} className="sl-edit-field is-title" placeholder="What needs doing" onEnter={save} />
        <label className="sl-edit-lbl">Description</label>
        <MentionInput multiline value={draftDesc} onChange={setDraftDesc} people={people} className="sl-edit-field" placeholder="The details, links, what done looks like… (optional)" />
        <div className="sl-edit-card-foot">
          {onOpen && <button className="sl-edit-more" onClick={() => { cancel(); onOpen(task.id); }}>Status, % and deadline →</button>}
          <button className="sl-edit-cancel" onClick={cancel}>Cancel</button>
          <button className="sl-edit-save" onClick={save} disabled={!draft.trim()}>Save task</button>
        </div>
      </div>
    );
  }

  /* A task once added: the same card language as a scheduled meeting — a white card that rises on hover in the
     priority's colour, a check ring in that colour that ticks on hover (and bursts when ticked off), when it's due
     in words ("Tomorrow", "2 days late") with its time, priority / stage / steps chips, a progress bar for a
     process, and edit / delete that slide in. */
  const todayIso = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
  const dueDay = task.due_at ? task.due_at.slice(0, 10) : null;
  const dueTm = task.due_at && task.due_at.length > 10 ? task.due_at.slice(11, 16) : null;
  const dueTime = dueTm && dueTm !== "00:00" ? dueTm : null;
  const diff = dueDay ? Math.round((new Date(`${dueDay}T00:00:00`).getTime() - new Date(`${todayIso}T00:00:00`).getTime()) / 864e5) : null;
  const tone = diff == null ? null : diff < 0 ? "late" : diff === 0 ? "today" : diff <= 7 ? "soon" : "later";
  const loc = appLocale();
  const dueLabel = diff == null || !dueDay ? null
    : task.done ? new Date(`${dueDay}T12:00:00`).toLocaleDateString(loc, { day: "numeric", month: "short" }).replace(".", "")
    : diff < 0 ? (diff === -1 ? "1 day late" : `${-diff} days late`)
    : diff === 0 ? "Today" : diff === 1 ? "Tomorrow"
    : diff < 7 ? new Date(`${dueDay}T12:00:00`).toLocaleDateString(loc, { weekday: "long" }).replace(/^./, (c) => c.toUpperCase())
    : new Date(`${dueDay}T12:00:00`).toLocaleDateString(loc, { day: "numeric", month: "short" }).replace(".", "");
  const late = !task.done && (tone === "late" || !!overdue);
  const steps = task.checklist ?? [];
  const stepsDone = steps.filter((x) => x.done).length;
  const tick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!task.done) { setPop(true); window.setTimeout(() => setPop(false), 700); }
    onToggle(task);
  };
  const when = task.done ? "Done" : dueLabel;
  const showStage = !task.done && (isProcess || status !== "todo");
  const hasFoot = !!dueTime || prio !== "normal" || showStage || steps.length > 0 || !!tagged;
  return (
    <div className={`sl-tkc ac is-p-${prio} is-s-${status} ${task.done ? "is-done" : ""} ${late ? "is-late" : ""} ${!task.done && (tone === "today" || diff === 1) ? "is-soon" : ""} ${pop ? "is-pop" : ""} ${onOpen ? "is-openable" : ""}`}
      style={{ ["--pct" as string]: `${progress}%` } as React.CSSProperties}
      onClick={() => onOpen?.(task.id)}>
      {/* the tile: the day it's due (an outlined tile — a meeting's is filled), its checkbox on the corner;
          hovering it turns it into "Done", a click ticks the task off (and back) */}
      <button className={`sl-tkc-tile ac-lead is-${task.done ? "done" : !dueDay ? "none" : late ? "late" : diff != null && diff <= 1 ? "soon" : diff != null && diff <= 7 ? "week" : "later"}`}
        onClick={tick} aria-label={task.done ? "Mark as not done" : "Mark as done"} title={task.done ? "Mark as not done" : "Mark as done"}>
        <span className="sl-tkc-date" aria-hidden="true">
          {dueDay ? (
            <>
              <small>{new Date(`${dueDay}T12:00:00`).toLocaleDateString(loc, { weekday: "short" }).replace(".", "")}</small>
              <b>{Number(dueDay.slice(8, 10))}</b>
              <small>{new Date(`${dueDay}T12:00:00`).toLocaleDateString(loc, { month: "short" }).replace(".", "")}</small>
            </>
          ) : (
            <>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
              <small>No date</small>
            </>
          )}
        </span>
        <span className="sl-tkc-done" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5.5 12.5l4.2 4.2 8.8-9.4" /></svg>
          <small>{task.done ? (dueDay ? new Date(`${dueDay}T12:00:00`).toLocaleDateString(loc, { day: "numeric", month: "short" }).replace(".", "") : "Done") : "Done"}</small>
        </span>
        <span className="sl-tkc-box" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6 12.5l4 4 8-9" /></svg>
        </span>
      </button>
      <div className="ac-main">
        <div className="ac-head">
          <span className="ac-title sl-tkc-title"><span className="sl-tkc-strike"><MentionText text={task.title} /></span></span>
          {when && (
            <span className={`ac-when is-${task.done ? "done" : tone}`} title={dueDay ?? undefined}>
              {late && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5M12 16h.01" /></svg>}
              {when}
            </span>
          )}
          <span className="ac-acts" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => { setDraft(task.title); setDraftDesc(task.description ?? ""); setEditing(true); }} aria-label="Edit" title="Edit">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
            </button>
            {canDelete && (
              <button className="is-danger" onClick={() => onDelete(task.id)} aria-label="Delete" title="Delete task">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>
              </button>
            )}
          </span>
        </div>
        {task.description?.trim() && <span className="ac-desc sl-tkc-desc"><MentionText text={task.description} /></span>}
        {hasFoot && (
          <div className="ac-foot">
            <span className="ac-facts">
              {dueTime && (
                <span className="ac-fact is-time">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7.5V12l3 2" /></svg>
                  {dueTime}
                </span>
              )}
              {prio !== "normal" && <span className={`ac-fact is-prio is-${prio}`}><FlagIcon />{PRIORITY_LABEL[prio]}</span>}
              {showStage && <span className={`ac-fact is-st is-${status}`}><i aria-hidden="true" />{STATUS_LABEL[status]}{isProcess || progress > 0 ? <em>{progress}%</em> : null}</span>}
              {steps.length > 0 && (
                <span className="ac-fact is-steps" style={{ ["--sp" as string]: `${Math.round((stepsDone / steps.length) * 100)}%` } as React.CSSProperties}>
                  <i aria-hidden="true" />{`${stepsDone}/${steps.length} steps`}
                </span>
              )}
            </span>
            <span className="ac-right" onClick={(e) => e.stopPropagation()}>{tagged}</span>
          </div>
        )}
        {isProcess && !task.done && <span className="sl-tkc-bar" aria-label={`${progress}% done`}><i /></span>}
      </div>
    </div>
  );
}

// ============================ Meeting item (date/time left, title clamp+expand, edit) ============================
const OUTLOOK_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4.5" width="18" height="16" rx="3" /><path d="M3 9h18M8 2.5v4M16 2.5v4" /><path d="M8.5 14.5l2.2 2.2 4.8-4.8" />
  </svg>
);
/** Small calendar chip on a meeting: in Outlook / Google / both · not yet (click to add) · failed (click to retry). */
function OutlookChip({ meeting, onOutlook }: { meeting: TrackMeeting; onOutlook?: (id: string) => void }) {
  if (!meeting.mine) return null;
  if (meeting.outlook_syncing) return <span className="sl-ol-chip is-syncing" title="Adding to your calendar…">{OUTLOOK_ICON}<i>…</i></span>;
  const ol = !!meeting.outlook_event_id, g = !!meeting.google;
  if ((ol || g) && !meeting.outlook_error) {
    const where = ol && g ? "Outlook + Google" : ol ? "Outlook" : "Google";
    return <span className="sl-ol-chip is-ok" title={ol && g ? "In your Outlook and Google calendars" : ol ? "In your Outlook calendar" : "In your Google Calendar"}>{OUTLOOK_ICON}<i>{where}</i></span>;
  }
  return (
    <button className={`sl-ol-chip ${meeting.outlook_error ? "is-err" : "is-off"}`} onClick={() => onOutlook?.(meeting.id)}
      title={meeting.outlook_error ? `Not in your calendar: ${meeting.outlook_error} — click to try again` : "Not in your calendar yet — click to add it"}>
      {OUTLOOK_ICON}<i>{meeting.outlook_error ? "Retry" : "Add"}</i>
    </button>
  );
}
/** "Join" on a Teams / Google Meet meeting that has its link, until it's over. */
function JoinChip({ meeting, past }: { meeting: TrackMeeting; past: boolean }) {
  const k = meeting.kind;
  if (past || !meeting.join_url || (k !== "teams" && k !== "meet")) return null;
  return (
    <a className={`sl-mt-chip is-join is-${k}`} href={meeting.join_url} target="_blank" rel="noopener noreferrer"
      title={k === "teams" ? "Join the Teams meeting" : "Join the Google Meet"} onClick={(e) => e.stopPropagation()}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8" /></svg>
      {k === "teams" ? "Join Teams" : "Join Meet"}
    </a>
  );
}
/* ---- Meeting day, start and end ---- */
const toMin = (t: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t ?? ""); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };
const fromMin = (n: number) => { const v = Math.max(0, Math.min(1439, n)); return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`; };
/** "HH:MM" moved by some minutes, kept inside the day. */
const shiftTime = (t: string, by: number) => (Number.isFinite(toMin(t)) ? fromMin(toMin(t) + by) : t);
/** A meeting must end after it starts (same day). */
const spanOk = (start: string, end: string) => Number.isFinite(toMin(start)) && Number.isFinite(toMin(end)) && toMin(end) > toMin(start);
const durLabel = (min: number) => (min < 60 ? `${min} min` : min % 60 ? `${Math.floor(min / 60)} h ${min % 60}` : `${min / 60} h`);

/**
 * Day, then "from → to" with the length worked out. Moving the start keeps the
 * length (a 1 h meeting stays 1 h); the end offers quick lengths from the start.
 */
function MeetingWhen({ date, start, end, onDate, onStart, onEnd }: {
  date: string; start: string; end: string;
  onDate: (v: string) => void; onStart: (v: string) => void; onEnd: (v: string) => void;
}) {
  const s = toMin(start), e = toMin(end);
  const ok = spanOk(start, end);
  const moveStart = (v: string) => {
    const len = ok ? e - s : 60;
    onStart(v);
    if (Number.isFinite(toMin(v))) onEnd(fromMin(toMin(v) + len));
  };
  const quick = Number.isFinite(s) ? [30, 45, 60, 90].map((m) => fromMin(s + m)).filter((t, i, a) => toMin(t) > s && a.indexOf(t) === i) : undefined;
  return (
    <div className="mf-when">
      <DatePicker value={date} onChange={onDate} placeholder="Date" />
      <div className={`mf-span ${ok ? "" : "is-bad"}`}>
        <TimePicker value={start} onChange={moveStart} ariaLabel="Starts" placeholder="Start" />
        <span className="mf-span-arrow" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </span>
        <TimePicker value={end} onChange={onEnd} ariaLabel="Ends" placeholder="End" quick={quick} />
        <span className="mf-dur" role="status" title={ok ? "Length of the meeting" : "The end has to be after the start"}>
          {ok ? durLabel(e - s) : "Ends before it starts"}
        </span>
      </div>
    </div>
  );
}

function MeetingItem({ meeting, people, fmtMeet, onEdit, onDelete, onKind, onOutlook, tagged }: {
  onOutlook?: (id: string) => void;
  people: MentionPerson[];
  onKind: (id: string, kind: MeetingKind) => void;
  meeting: TrackMeeting;
  fmtMeet: (iso: string | null) => string;
  onEdit: (id: string, title: string, meetAt?: string | null, endAt?: string | null, name?: string) => void | Promise<void>;
  onDelete: (id: string) => void;
  tagged?: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(meeting.title);
  const [draftName, setDraftName] = useState(meeting.name ?? "");
  // day & time while editing
  const splitAt = (iso: string | null) => (iso ? [iso.slice(0, 10), iso.slice(11, 16)] : ["", "10:00"]);
  const [draftDate, setDraftDate] = useState(splitAt(meeting.meet_at)[0]);
  const [draftTime, setDraftTime] = useState(splitAt(meeting.meet_at)[1]);
  const endOf = (m: TrackMeeting) => (m.end_at ? m.end_at.slice(11, 16) : shiftTime(splitAt(m.meet_at)[1], 60));
  const [draftEnd, setDraftEnd] = useState(endOf(meeting));
  const startEdit = () => { setDraft(meeting.title); setDraftName(meeting.name ?? ""); const [d, t] = splitAt(meeting.meet_at); setDraftDate(d); setDraftTime(t); setDraftEnd(endOf(meeting)); setEditing(true); };
  const [overflowing, setOverflowing] = useState(false);
  const pRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const el = pRef.current;
    if (el && !editing) setOverflowing(el.scrollHeight > el.clientHeight + 2);
  }, [meeting.title, editing, expanded]);

  const save = async () => {
    const v = draft.trim();
    if (!spanOk(draftTime, draftEnd)) return;
    const at = draftDate && draftTime ? `${draftDate}T${draftTime}:00` : null;
    const endAt = draftDate && draftEnd ? `${draftDate}T${draftEnd}:00` : null;
    await onEdit(meeting.id, v, at, endAt, draftName);
    setEditing(false);
  };
  const cancel = () => { setDraft(meeting.title); setDraftName(meeting.name ?? ""); setEditing(false); };

  const when = meeting.meet_at ? new Date(meeting.meet_at) : null;
  const loc = appLocale();
  const wd = when ? when.toLocaleDateString(loc, { weekday: "short" }).replace(".", "") : "";
  const dayNum = when ? when.getDate() : "–";
  const mon = when ? when.toLocaleDateString(loc, { month: "short" }).replace(".", "") : "";
  const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const ends = meeting.end_at ? new Date(meeting.end_at) : when ? new Date(when.getTime() + 60 * 60000) : null;
  const timeRange = when && ends ? `${hhmm(when)} – ${hhmm(ends)}` : "No time";
  void fmtMeet;

  const past = !!ends && ends.getTime() < Date.now();
  // how far off it is: in progress, today, tomorrow, in N days
  const live = !!when && !!ends && when.getTime() <= Date.now() && Date.now() < ends.getTime();
  const dayDiff = when ? Math.round((new Date(when.getFullYear(), when.getMonth(), when.getDate()).getTime() - new Date(new Date().setHours(0, 0, 0, 0)).getTime()) / 864e5) : null;
  const rel = past ? null : live ? "In progress" : dayDiff === 0 ? "Today" : dayDiff === 1 ? "Tomorrow" : dayDiff != null && dayDiff > 1 ? `In ${dayDiff} days` : null;
  const soon = !past && (live || dayDiff === 0 || dayDiff === 1);
  const kind = (meeting.kind ?? "in_person") as MeetingKind;
  const kindDef = MEETING_KINDS.find((k) => k.value === kind) ?? MEETING_KINDS.find((k) => k.value === "in_person")!;
  const calConn = useCalConn();

  return (
    <div className={`sl-mt ac ${past ? "is-past" : ""} ${soon ? "is-soon" : ""} ${live ? "is-live" : ""} ${editing ? "is-editing" : ""}`}>
      <button type="button" className="sl-mt-date ac-lead" onClick={() => { if (!editing) startEdit(); }} title={editing ? undefined : "Change day or time"} disabled={editing}>
        <small>{wd}</small><b>{dayNum}</b><small>{mon}</small>
      </button>
      <div className="sl-mt-body ac-main">
        {editing ? (
          <div className="sl-mt-edit">
            <input className="sl-meet-name" value={draftName} onChange={(e) => setDraftName(e.target.value)} maxLength={140} placeholder="Meeting name" aria-label="Meeting name" />
            <MentionInput multiline value={draft} onChange={setDraft} people={people} placeholder="What's the meeting about? Type @ to invite someone" />
            <MeetingWhen date={draftDate} start={draftTime} end={draftEnd}
              onDate={setDraftDate} onStart={setDraftTime} onEnd={setDraftEnd} />
            <div className="mf-kinds" role="radiogroup" aria-label="Type of meeting">
              {MEETING_KINDS.map((k) => {
                // only the organiser's calendars make the link: someone else's meeting keeps every kind open
                const why = meeting.mine ? kindBlocked(k.value, calConn) : null;
                return (
                  <button key={k.value} type="button" role="radio" aria-checked={kind === k.value} aria-disabled={!!why || undefined}
                    className={`${kind === k.value ? "is-on" : ""} ${why ? "is-off" : ""}`} title={why ?? k.label}
                    onClick={() => { if (!why) onKind(meeting.id, k.value); }}>
                    {k.icon}<span>{k.short}</span>
                  </button>
                );
              })}
            </div>
            <div className="sl-mt-edit-acts">
              <button className="sl-mt-btn" onClick={cancel}>Cancel</button>
              <button className="sl-mt-btn is-primary" onClick={save} disabled={(!draftName.trim() && !draft.trim()) || !spanOk(draftTime, draftEnd)}>Save</button>
            </div>
          </div>
        ) : (
          <>
            {(() => {
              /* the meeting's text: its name as the heading and what it's about under it — or, unnamed, what it's about as the heading */
              const text = meeting.title.trim() ? (
                <p ref={pRef}
                  className={`${meeting.name ? "ac-desc sl-mt-title is-sub" : "ac-title sl-mt-title"} ${expanded ? "is-expanded" : "is-clamped"}`}
                  onClick={() => (overflowing || expanded) && setExpanded((v) => !v)}
                  style={{ cursor: (overflowing || expanded) ? "pointer" : "default" }}>
                  <MentionText text={meeting.title} />
                </p>
              ) : null;
              return (
                <>
                  <div className="ac-head">
                    {meeting.name ? <h5 className="ac-title sl-mt-name" onClick={startEdit} title="Rename">{meeting.name}</h5> : text ?? <h5 className="ac-title sl-mt-name">Meeting</h5>}
                    {(rel || past) && (
                      <span className={`ac-when ${past ? "is-done" : live ? "is-live" : soon ? "is-soon" : "is-later"}`}>
                        {live && <i className="sl-mt-pulse" aria-hidden="true" />}{past ? "Done" : rel}
                      </span>
                    )}
                    <span className="ac-acts">
                      <button onClick={startEdit} aria-label="Edit" title="Edit text, day, time and type">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
                      </button>
                      <button className="is-danger" onClick={() => onDelete(meeting.id)} aria-label="Delete" title="Delete meeting">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>
                      </button>
                    </span>
                  </div>
                  {meeting.name && text}
                  {(overflowing || expanded) && (
                    <button className="sl-mt-more" onClick={() => setExpanded((v) => !v)}>{expanded ? "Show less" : "Show more"}</button>
                  )}
                  <div className="ac-foot">
                    <span className="ac-facts">
                      <span className="ac-fact is-time">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7.5V12l3 2" /></svg>
                        {timeRange}
                      </span>
                      <span className={`ac-fact is-kind is-${kind}`}>{kindDef.icon}{kindDef.label}</span>
                      <OutlookChip meeting={meeting} onOutlook={onOutlook} />
                    </span>
                    <span className="ac-right">
                      <JoinChip meeting={meeting} past={past} />
                      {tagged}
                    </span>
                  </div>
                </>
              );
            })()}
          </>
        )}
      </div>
    </div>
  );
}
// ============================ Items modal (all notes / tasks / meetings) ============================
function ItemsModal({ kind, phases, onClose, notes, tasks, meetings, people, fmtMeet,
  onEditNote, onDeleteNote, onFlipTask, onEditTask, onDeleteTask, onOpenTask, canDeleteTask, nameOf,
  onEditMeeting, onKindMeeting, onDeleteMeeting, onOutlookMeeting, MiniAssignees }: any) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const title = kind === "notes" ? "All notes" : kind === "tasks" ? "All tasks" : "All meetings";

  const [q, setQ] = useState("");
  const [sort, setSort] = useState("recent");
  const [fPhase, setFPhase] = useState("");
  const [fStatus, setFStatus] = useState("all"); // tasks: all | todo | in_progress | blocked | done | overdue | urgent
  const taskOverdue = (t: any) => !t.done && !!t.due_at && new Date(t.due_at).getTime() < Date.now();
  const phaseName = (id: string | null) => (phases ?? []).find((p: any) => p.id === id)?.name ?? "No phase";
  /** "Today", "Yesterday", or "Monday 12 October 2026". */
  const noteDay = (iso: string) => {
    const d = new Date(iso + "T00:00:00");
    const t = new Date(); t.setHours(0, 0, 0, 0);
    const diff = Math.round((t.getTime() - d.getTime()) / 86400000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    return d.toLocaleDateString(appLocale(), { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() !== t.getFullYear() ? { year: "numeric" } : {}) }).replace(/^./, (c) => c.toUpperCase());
  };
  const norm = (s: string) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const clean = (s: string) => (s ?? "").replace(/@\[([^\]]+)\]\([^)]+\)/g, "@$1");
  const textOf = (it: any) => kind === "notes" ? it.body : kind === "tasks" ? `${it.title ?? ""} ${it.description ?? ""}` : it.title;
  const dateOf = (it: any) => kind === "meetings" ? (it.meet_at || it.created_at || "") : (it.created_at || "");

  const source: any[] = kind === "notes" ? notes : kind === "tasks" ? tasks : meetings;
  const phaseIds = Array.from(new Set(source.map((it) => it.phase_id).filter(Boolean))) as string[];
  const shown = source
    .filter((it) => { const n = norm(q.trim()); return !n || norm(clean(textOf(it))).includes(n); })
    .filter((it) => !fPhase || it.phase_id === fPhase)
    .filter((it) => {
      if (kind !== "tasks" || fStatus === "all") return true;
      if (fStatus === "todo") return !it.done;
      if (fStatus === "done") return it.done;
      if (fStatus === "overdue") return taskOverdue(it);
      if (fStatus === "urgent") return !it.done && (it.priority === "urgent" || it.priority === "high");
      if (fStatus === "in_progress" || fStatus === "blocked") return !it.done && it.status === fStatus;
      return true;
    })
    .sort((a, b) => {
      if (sort === "prio" && kind === "tasks") {
        const rank: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
        return (a.done === b.done ? 0 : a.done ? 1 : -1) || (rank[a.priority ?? "normal"] - rank[b.priority ?? "normal"])
          || String(a.due_at || "9999").localeCompare(String(b.due_at || "9999"));
      }
      if (sort === "due" && kind === "tasks") {
        const av = a.due_at || "9999", bv = b.due_at || "9999";
        return String(av).localeCompare(String(bv));
      }
      if (sort === "name") return norm(clean(textOf(a))).localeCompare(norm(clean(textOf(b))));
      const cmp = String(dateOf(a)).localeCompare(String(dateOf(b)));
      return sort === "old" ? cmp : -cmp;
    });
  const count = shown.length;

  return (
    <div className="sl-im-backdrop" onMouseDown={onClose}>
      <div className="sl-im" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="sl-im-head">
          <span className={`sl-im-ico is-${kind}`} aria-hidden="true">
            {kind === "notes"
              ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /><path d="M8 8.5h8M8 12h5" /></svg>
              : kind === "tasks"
                ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="4" /><path d="M8 12.3l2.8 2.8L16.2 9.5" /></svg>
                : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>}
          </span>
          <div className="sl-im-t">
            <h3 className="sl-im-title">{title}</h3>
            <small>
              {count !== source.length ? <>{count} <span>of</span> {source.length}</> : <>{count} <span>{kind === "notes" ? (count === 1 ? "note" : "notes") : kind === "tasks" ? (count === 1 ? "task" : "tasks") : (count === 1 ? "meeting" : "meetings")}</span></>}
            </small>
          </div>
          <button className="sl-im-x" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <div className="sl-im-toolbar">
          <div className="sl-im-search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${kind}…`} />
            {q && <button className="sl-im-search-x" onClick={() => setQ("")} aria-label="Clear"><svg className="x-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg></button>}
          </div>
          <div className="sl-im-sort">
            <Select value={sort} onChange={setSort}
              options={[
                { value: "recent", label: "Newest" }, { value: "old", label: "Oldest" }, { value: "name", label: "Name A–Z" },
                ...(kind === "tasks" ? [{ value: "prio", label: "Priority" }, { value: "due", label: "Due date" }] : []),
              ]} />
          </div>
          {phaseIds.length > 1 && (
            <div className="sl-im-sort">
              <Select value={fPhase} onChange={setFPhase}
                options={[{ value: "", label: "All phases" }, ...phaseIds.map((id) => ({ value: id, label: phaseName(id) }))]} />
            </div>
          )}
        </div>
        {kind === "tasks" && (
          <div className="sl-im-statusrow">
            {[
              { v: "all", l: "All" }, { v: "todo", l: "Open" }, { v: "in_progress", l: "In progress" }, { v: "blocked", l: "Blocked" },
              { v: "urgent", l: "Urgent & high" }, { v: "done", l: "Done" }, { v: "overdue", l: "Overdue" },
            ].filter((s) => {
              // Only offer a stage / priority filter when some task is in it.
              if (s.v === "in_progress" || s.v === "blocked") return tasks.some((t: any) => !t.done && t.status === s.v);
              if (s.v === "urgent") return tasks.some((t: any) => !t.done && (t.priority === "urgent" || t.priority === "high"));
              return true;
            }).map((s) => (
              <button key={s.v} className={`sl-im-statusbtn is-${s.v} ${fStatus === s.v ? "is-on" : ""} ${s.v === "overdue" ? "is-late" : ""}`} onClick={() => setFStatus(s.v)}>
                {s.l}{s.v === "overdue" && tasks.filter(taskOverdue).length > 0 ? ` (${tasks.filter(taskOverdue).length})` : ""}
              </button>
            ))}
          </div>
        )}
        <div className="sl-im-body">
          {shown.length === 0 ? (
            <p className="sl-hint">{q ? `No ${kind} match your search.` : `No ${kind} yet.`}</p>
          ) : kind === "notes" ? (
            <div className="sl-notes sl-notes-timeline">
              {shown.map((n: any, i: number) => {
                // A date line whenever the day changes (in date order); none when sorted by name.
                const day = (n.created_at ?? "").slice(0, 10);
                const prevDay = i > 0 ? (shown[i - 1].created_at ?? "").slice(0, 10) : null;
                const showDay = sort !== "name" && day && day !== prevDay;
                return (
                  <div key={n.id} className="sl-nt-item">
                    {showDay && <div className="sl-nt-day"><span>{noteDay(day)}</span></div>}
                    <NoteItem note={n} people={people} onEdit={onEditNote} onDelete={onDeleteNote}
                      author={n.created_by && nameOf ? nameOf(n.created_by) : null}
                      phase={n.phase_id ? phaseName(n.phase_id) : null}
                      tagged={<MiniAssignees itemId={n.id} compact />} />
                  </div>
                );
              })}
            </div>
          ) : kind === "tasks" ? (
            <div className="sl-tasks">
              {shown.map((t: any) => (
                <TaskItem key={t.id} task={t} people={people} overdue={!t.done && !!t.due_at && new Date(t.due_at).getTime() < Date.now()} onToggle={onFlipTask} onEdit={onEditTask} onDelete={onDeleteTask} onOpen={onOpenTask}
                  canDelete={canDeleteTask ? canDeleteTask(t) : true} tagged={<MiniAssignees itemId={t.id} />} />
              ))}
            </div>
          ) : (
            <div className="sl-meetings">
              {shown.map((m: any) => (
                <MeetingItem key={m.id} meeting={m} people={people} fmtMeet={fmtMeet} onEdit={onEditMeeting} onKind={onKindMeeting} onDelete={onDeleteMeeting} onOutlook={onOutlookMeeting} tagged={<MiniAssignees itemId={m.id} />} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================ Loss reason modal ============================
export function LossReasonModal({ reasons, reason, details, onReasons, onSave, onClose }: {
  reasons: LossReason[];
  reason: string; details: string;
  onReasons: () => void | Promise<void>;
  onSave: (reason: string, details: string) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState(reason);
  const [text, setText] = useState(details);
  const [manage, setManage] = useState(false);
  const [items, setItems] = useState<LossReason[]>(reasons);
  // the list can arrive after the window opens (e.g. from the deals board)
  useEffect(() => { setItems(reasons); }, [reasons]);
  const [newLabel, setNewLabel] = useState("");
  const [q, setQ] = useState("");
  const norm = (s: string) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const filtered = items.filter((r) => { const n = norm(q.trim()); return !n || norm(r.label).includes(n); });
  useEffect(() => { setItems(reasons); }, [reasons]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const refresh = async () => { await onReasons(); setItems(await listLossReasons().catch(() => [])); };
  const add = async () => { if (!newLabel.trim()) return; await addLossReason(newLabel.trim(), items.length); setNewLabel(""); await refresh(); };
  const rename = async (id: string, label: string) => { if (label.trim()) await updateLossReason(id, label.trim()); await refresh(); };
  const remove = async (id: string) => { await deleteLossReason(id); await refresh(); };

  return (
    <div className="sl-loss-backdrop" onMouseDown={onClose}>
      <div className="sl-loss" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="sl-loss-head">
          <div>
            <span className="sl-loss-eyebrow">Deal lost</span>
            <h3 className="sl-loss-title">Why was it lost?</h3>
          </div>
          <button className="sl-loss-x" onClick={onClose} aria-label="Close">×</button>
        </div>

        {manage ? (
          <div className="sl-loss-body">
            <p className="sl-loss-manage-hint">Edit the reasons everyone can pick from.</p>
            <div className="sl-loss-manage-list">
              {items.map((r) => (
                <div className="sl-loss-manage-row" key={r.id}>
                  <input defaultValue={r.label} onBlur={(e) => e.target.value.trim() !== r.label && rename(r.id, e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
                  <button className="sl-loss-manage-del" onClick={() => remove(r.id)} aria-label="Delete">×</button>
                </div>
              ))}
            </div>
            <div className="sl-loss-manage-add">
              <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="New reason…"
                onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
              <button className="sl-loss-manage-addbtn" onClick={add} disabled={!newLabel.trim()}>+ Add</button>
            </div>
            <div className="sl-loss-foot">
              <button className="sl-loss-back" onClick={() => setManage(false)}>← Back</button>
            </div>
          </div>
        ) : (
          <div className="sl-loss-body">
            {items.length > 0 && (
              <div className="sl-loss-search">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search reasons…" />
                {q && <button className="sl-loss-search-x" onClick={() => setQ("")} aria-label="Clear"><svg className="x-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg></button>}
              </div>
            )}
            <div className="sl-loss-reasons">
              {items.length === 0 ? (
                <p className="sl-loss-empty">No reasons yet — add some with “Manage”.</p>
              ) : filtered.length === 0 ? (
                <p className="sl-loss-empty">No reasons match “{q}”.</p>
              ) : filtered.map((r) => (
                <button key={r.id} className={`sl-loss-chip ${picked === r.label ? "is-on" : ""}`} onClick={() => setPicked(picked === r.label ? "" : r.label)}>
                  {r.label}
                </button>
              ))}
            </div>
            <button className="sl-loss-managebtn" onClick={() => setManage(true)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></svg>
              Manage reasons
            </button>
            <label className="sl-loss-detlbl">More details (optional)</label>
            <textarea className="sl-loss-details" value={text} onChange={(e) => setText(e.target.value)} placeholder="Anything worth noting about why this deal was lost…" />
            <div className="sl-loss-foot">
              <button className="sl-loss-skip" onClick={() => onSave("", "")}>Skip</button>
              <button className="sl-loss-save" onClick={() => onSave(picked, text)}>Save</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================ Proposal picker (lines + versions) ============================
function ProposalPicker({ kind, groups, money, onClose, onConfirm }: {
  kind: "pptx" | "pdf";
  groups: { key: string; tag: string; name: string; versions: { id: string; label: string; amount: number }[]; activeId: string; leftOut?: boolean }[];
  money: (n: number) => string;
  onClose: () => void;
  onConfirm: (sel: Record<string, { include: boolean; versionId: string }>) => void;
}) {
  const [sel, setSel] = useState<Record<string, { include: boolean; versionId: string }>>(() => {
    const o: Record<string, { include: boolean; versionId: string }> = {};
    groups.forEach((g) => { o[g.key] = { include: !g.leftOut, versionId: g.activeId }; });
    return o;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const total = groups.reduce((s, g) => {
    const st = sel[g.key];
    if (!st?.include) return s;
    const v = g.versions.find((x) => x.id === st.versionId) ?? g.versions[0];
    return s + (v?.amount ?? 0);
  }, 0);
  const anyIncluded = groups.some((g) => sel[g.key]?.include);
  const label = kind === "pptx" ? "PowerPoint deck" : "PDF order form";

  return (
    <div className="sl-pp-backdrop" onMouseDown={onClose}>
      <div className="sl-pp" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="sl-pp-head">
          <div>
            <span className="sl-pp-eyebrow">{label}</span>
            <h3 className="sl-pp-title">What goes in the proposal?</h3>
          </div>
          <button className="sl-pp-x" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="sl-pp-body">
          {groups.length === 0 ? (
            <p className="sl-hint">This deal has no products or services yet.</p>
          ) : groups.map((g) => {
            const st = sel[g.key];
            return (
              <div key={g.key} className={`sl-pp-row ${st?.include ? "is-on" : "is-off"}`}>
                <button className="sl-pp-rowtop" onClick={() => setSel((x) => ({ ...x, [g.key]: { ...x[g.key], include: !x[g.key].include } }))}>
                  <span className={`sl-pp-check ${st?.include ? "is-on" : ""}`} aria-label="Include">
                    {st?.include && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>}
                  </span>
                  <span className={`sl-pp-ico ${g.tag === "Service" ? "is-svc" : ""}`} aria-hidden="true">
                    {g.tag === "Service" ? (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" /></svg>
                    ) : (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><path d="M3.3 7L12 12l8.7-5M12 22V12" /></svg>
                    )}
                  </span>
                  <span className="sl-pp-info">
                    <span className="sl-pp-name">{g.name}</span>
                    <span className={`sl-pp-tag ${g.tag === "Service" ? "is-svc" : ""}`}>{g.tag}</span>
                  </span>
                  <span className="sl-pp-amt">{money((g.versions.find((x) => x.id === st?.versionId) ?? g.versions[0])?.amount ?? 0)}</span>
                </button>
                {g.versions.length > 1 && (
                  <div className="sl-pp-verbar">
                    <span className="sl-pp-verlbl">Version</span>
                    <div className="sl-pp-versions">
                      {g.versions.map((v) => (
                        <button key={v.id} className={`sl-pp-ver ${st?.versionId === v.id ? "is-on" : ""}`}
                          disabled={!st?.include}
                          onClick={() => setSel((x) => ({ ...x, [g.key]: { ...x[g.key], versionId: v.id } }))}>
                          {v.label}<i>{money(v.amount)}</i>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="sl-pp-foot">
          <div className="sl-pp-total"><span>Proposal total</span><b>{money(total)}</b></div>
          <div className="sl-pp-actions">
            <button className="sl-pp-cancel" onClick={onClose}>Cancel</button>
            <button className="sl-pp-gen" onClick={() => onConfirm(sel)} disabled={!anyIncluded}>Generate {kind === "pptx" ? "PPT" : "PDF"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================ Phase editor (blueprint → PPT) ============================
function PhaseEditor({ services, onClose, onConfirm, onSkip }: {
  services: { key: string; name: string; totalDays: number; minUnit: number; phases: { name: string; percent: number; days: number; tasks: string[] }[] }[];
  onClose: () => void;
  onConfirm: (override: Record<string, { name: string; days: number; tasks: string[] }[]>) => void;
  onSkip: () => void;
}) {
  const [state, setState] = useState(() => services.map((s) => ({ ...s, phases: s.phases.map((p) => ({ ...p })) })));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const num = (n: number) => Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "").replace(".", ",");
  const setDay = (si: number, pi: number, v: number) =>
    setState((xs) => xs.map((s, i) => i !== si ? s : { ...s, phases: s.phases.map((p, j) => j !== pi ? p : { ...p, days: v }) }));
  const resetService = (si: number) =>
    setState((xs) => xs.map((s, i) => i !== si ? s : { ...s, phases: s.phases.map((p) => ({ ...p, days: ceilTo((s.totalDays * (p.percent || 0)) / 100, s.minUnit) })) }));
  const confirm = () => {
    const o: Record<string, { name: string; days: number; tasks: string[] }[]> = {};
    state.forEach((s) => { o[s.key] = s.phases.map((p) => ({ name: p.name, days: p.days, tasks: p.tasks })); });
    onConfirm(o);
  };

  return (
    <div className="sl-pe-backdrop" onMouseDown={onClose}>
      <div className="sl-pe" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="sl-pe-head">
          <div>
            <span className="sl-pe-eyebrow">PowerPoint deck · Services breakdown</span>
            <h3 className="sl-pe-title">Review the project phases</h3>
          </div>
          <button className="sl-pe-x" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="sl-pe-body">
          {state.map((s, si) => {
            const sum = s.phases.reduce((a, p) => a + (Number(p.days) || 0), 0);
            const diff = +(sum - s.totalDays).toFixed(2);
            return (
              <div className="sl-pe-svc" key={s.key}>
                <div className="sl-pe-svc-head">
                  <h4>{s.name}</h4>
                  <span className="sl-pe-svc-total">{num(s.totalDays)} {s.totalDays === 1 ? "day" : "days"} total</span>
                  <button className="sl-pe-reset" onClick={() => resetService(si)} title="Reset to blueprint %">↺ Auto</button>
                </div>
                <div className="sl-pe-table">
                  <div className="sl-pe-trow sl-pe-thead">
                    <span>Phase</span><span className="sl-pe-c">%</span><span className="sl-pe-c">Calculation</span><span className="sl-pe-c">Days</span>
                  </div>
                  {s.phases.map((p, pi) => {
                    const raw = (s.totalDays * (p.percent || 0)) / 100;
                    const auto = ceilTo(raw, s.minUnit);
                    const edited = +(Number(p.days).toFixed(2)) !== +auto.toFixed(2);
                    return (
                      <div className="sl-pe-trow" key={pi}>
                        <span className="sl-pe-pname" title={p.tasks.join(" · ")}>{p.name}</span>
                        <span className="sl-pe-c sl-pe-pct">{num(p.percent)}%</span>
                        <span className="sl-pe-c sl-pe-calc">{num(s.totalDays)}×{num(p.percent)}% = <b>{raw.toFixed(2).replace(".", ",")}</b> → {num(auto)}</span>
                        <span className="sl-pe-c">
                          <NumInput type="number" min={0} step={s.minUnit} value={p.days}
                            className={edited ? "is-edited" : ""}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => setDay(si, pi, parseFloat(e.target.value) || 0)} />
                        </span>
                      </div>
                    );
                  })}
                  <div className={`sl-pe-trow sl-pe-tfoot ${Math.abs(diff) > 0.001 ? "is-off" : ""}`}>
                    <span>Sum of phases</span><span className="sl-pe-c" /><span className="sl-pe-c">{Math.abs(diff) > 0.001 ? (diff > 0 ? `+${num(diff)} over total` : `${num(diff)} under total`) : "matches total"}</span>
                    <span className="sl-pe-c"><b>{num(sum)}</b></span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="sl-pe-foot">
          <button className="sl-pe-skip" onClick={onSkip}>Skip phases</button>
          <div className="sl-pe-actions">
            <button className="sl-pe-cancel" onClick={onClose}>Cancel</button>
            <button className="sl-pe-gen" onClick={confirm}>Generate PPT</button>
          </div>
        </div>
      </div>
    </div>
  );
}
// round up to the nearest billable unit (mirrors billableQty, kept local for the editor)
/** The won flow's last step: which pipelines the client goes to. */
/* =====================================================================
   The won / handoff steps as ONE panel: when a step's card gives way to the
   next one, the panel morphs — size, header and stepper — instead of one modal
   closing and another popping up. Works on the existing cards (no change to
   their logic): a shared backdrop, a frame that animates between the two card
   rectangles, the old card fading out on top and the new one revealed inside.
   ===================================================================== */
const FLOW_CARD = ".hx-prompt, .hc, .dct, .hts, .hx2";
const flowOrder = (el: Element) => (el.matches(".hx-prompt") ? (/handed off|client ready/i.test(el.textContent ?? "") ? 9 : 0)
  : el.matches(".hc") ? 1 : el.matches(".dct") ? 2 : el.matches(".hts") ? 3 : 4);
function FlowMorph({ active, onIdle }: { active: boolean;
  /** No step card left on screen (closed half-way, e.g. with ×): the page clears the flow so nothing stays blurred. */
  onIdle?: () => void }) {
  const idleRef = useRef(onIdle);
  idleRef.current = onIdle;
  const [live, setLive] = useState(active);
  // stays on a moment after the last step, so a short gap between two steps doesn't drop the stage
  useEffect(() => {
    if (active) { setLive(true); return; }
    const t = window.setTimeout(() => setLive(false), 900);
    return () => window.clearTimeout(t);
  }, [active]);
  const layerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!live) return;
    const body = document.body;
    body.classList.add("wfx-on");
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let cur: { el: HTMLElement; rect: DOMRect; order: number; radius: string; band: number } | null = null;
    const measure = () => {
      if (!cur?.el.isConnected) return;
      cur.rect = cur.el.getBoundingClientRect();
      const head = cur.el.querySelector<HTMLElement>(":scope > header, :scope > .hts-head, :scope > .hc-head, :scope > .dct-head, :scope > .hx-head");
      cur.band = head ? head.getBoundingClientRect().height : 0;
    };
    // a flow left without any card (a step closed half-way): give it a moment (steps swap), then let go
    let emptyFor = 0;
    const tick = window.setInterval(() => {
      measure();
      // anything of the flow still up (a card, its backdrop, a "saving…" screen) keeps it alive
      if (pick() || document.querySelector(".dss-load, .hc-backdrop, .dct-backdrop, .hts-backdrop, .hx-backdrop")) { emptyFor = 0; return; }
      emptyFor += 250;
      if (emptyFor >= 1500) { emptyFor = -1e9; idleRef.current?.(); }
    }, 250);
    const pick = (): HTMLElement | null => {
      const all = Array.from(document.querySelectorAll<HTMLElement>(FLOW_CARD)).filter((e) => !e.closest(".wfx-layer") && !e.parentElement?.closest(FLOW_CARD));
      return all[all.length - 1] ?? null;
    };
    const track = (el: HTMLElement) => {
      cur = { el, rect: el.getBoundingClientRect(), order: flowOrder(el), radius: getComputedStyle(el).borderRadius || "26px", band: 0 };
      measure();
    };
    const enter = (el: HTMLElement) => {
      if (reduced) return;
      el.animate([{ opacity: 0, transform: "translateY(26px) scale(0.965)" }, { opacity: 1, transform: "none" }], { duration: 520, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
    };
    const morph = (prev: NonNullable<typeof cur>, next: HTMLElement) => {
      const layer = layerRef.current, stage = stageRef.current;
      const r0 = prev.rect, r1 = next.getBoundingClientRect();
      if (!layer || !stage || !r0.width || !r1.width) { enter(next); return; }
      const dir = flowOrder(next) >= prev.order ? 1 : -1;
      const ease = "cubic-bezier(0.65, 0, 0.2, 1)";
      const D = 560;
      const rad = getComputedStyle(next).borderRadius || "26px";
      const head1 = next.querySelector<HTMLElement>(":scope > header, :scope > .hts-head, :scope > .hc-head, :scope > .dct-head, :scope > .hx-head");
      const band1 = head1 ? head1.getBoundingClientRect().height : 0;
      // 1. the frame: one panel stretching from the old card to the new one
      const frame = document.createElement("div");
      frame.className = "wfx-frame";
      frame.style.borderRadius = rad;
      const band = document.createElement("div");
      band.className = "wfx-band";
      frame.appendChild(band);
      stage.appendChild(frame);
      const box = (r: DOMRect) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      frame.animate([box(r0), box(r1)], { duration: D, easing: ease, fill: "forwards" });
      band.animate([{ height: `${prev.band}px`, opacity: prev.band ? 1 : 0 }, { height: `${band1}px`, opacity: band1 ? 1 : 0 }], { duration: D, easing: ease, fill: "forwards" });
      // 2. the old card, back on screen for a moment, sliding out on top
      const g = prev.el;
      g.classList.add("wfx-ghost");
      Object.assign(g.style, { position: "fixed", left: `${r0.left}px`, top: `${r0.top}px`, width: `${r0.width}px`, height: `${r0.height}px`, maxHeight: "none", margin: "0", pointerEvents: "none" });
      layer.appendChild(g);
      const clip = (a: DOMRect, b: DOMRect, r: string) => `inset(${Math.max(0, b.top - a.top)}px ${Math.max(0, a.right - b.right)}px ${Math.max(0, a.bottom - b.bottom)}px ${Math.max(0, b.left - a.left)}px round ${r})`;
      g.animate([
        { opacity: 1, transform: "none", clipPath: `inset(0 round ${prev.radius})` },
        { opacity: 0, transform: `translateX(${-dir * 46}px) scale(0.985)`, clipPath: clip(r0, r1, rad) },
      ], { duration: 340, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" });
      // shared parts (same title, the stepper) glide from where they were
      const shared = [".dct-steps", ".hc-title, .dct-title, .hts-title, .hx-title"];
      for (const sel of shared) {
        const a = g.querySelector<HTMLElement>(sel), b = next.querySelector<HTMLElement>(sel);
        if (!a || !b) continue;
        if (sel !== ".dct-steps" && (a.textContent ?? "").trim() !== (b.textContent ?? "").trim()) continue;
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        a.style.visibility = "hidden";
        b.animate([{ transform: `translate(${ra.left - rb.left}px, ${ra.top - rb.top}px)` }, { transform: "none" }], { duration: D, easing: ease });
      }
      // the step just reached: its connector fills, its dot pops
      if (dir > 0) next.querySelectorAll(".dct-steps li.is-on").forEach((li) => { li.classList.remove("wfx-adv"); void (li as HTMLElement).offsetWidth; li.classList.add("wfx-adv"); });
      // 3. the new card, revealed inside the frame as it grows
      next.animate([
        { clipPath: clip(r1, r0, prev.radius) },
        { clipPath: `inset(0 round ${rad})` },
      ], { duration: D, easing: ease });
      next.animate([
        { opacity: 0, transform: `translateX(${dir * 46}px)` },
        { opacity: 1, transform: "none" },
      ], { duration: 420, delay: 170, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "backwards" });
      window.setTimeout(() => {
        g.remove();
        frame.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: "forwards" }).onfinish = () => frame.remove();
      }, D + 40);
    };
    const seen = new WeakSet<HTMLElement>();
    const first = pick();
    if (first) { seen.add(first); track(first); enter(first); }
    const mo = new MutationObserver(() => {
      const next = pick();
      if (!next || next === cur?.el) return;
      const prev = cur;
      const fresh = !seen.has(next);
      seen.add(next);
      track(next);
      // a card coming back from under a small question, or a question on top of a card: no morph
      if (!fresh) return;
      if (!prev || prev.el.isConnected || reduced) { if (!prev) enter(next); return; }
      morph(prev, next);
    });
    mo.observe(body, { childList: true, subtree: true });
    return () => {
      mo.disconnect(); window.clearInterval(tick);
      body.classList.remove("wfx-on");
      layerRef.current?.replaceChildren();
      stageRef.current?.replaceChildren();
    };
  }, [live]);
  if (!live) return null;
  return createPortal(
    <>
      <div className={`wfx-stage ${active ? "" : "is-out"}`} ref={stageRef} aria-hidden="true" />
      <div className="wfx-layer" ref={layerRef} aria-hidden="true" />
    </>,
    document.body);
}

function HandoffTargetStep({ clientName, targets, picked, state, onToggle, onLater, onSend }: {
  clientName: string;
  targets: { id: string; name: string; matched: string[] }[];
  picked: Set<string>;
  state: Record<string, string>;
  onToggle: (id: string) => void;
  onLater: () => void;
  onSend: () => void;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onLater(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onLater]);
  return createPortal(
    <div className="hts-backdrop" onMouseDown={onLater}>
      <div className="hts" role="dialog" aria-modal="true" aria-label="Handoff" onMouseDown={(e) => e.stopPropagation()}>
        <header className="hts-head">
          <span className="dct-eyebrow">Deal won · handoff</span>
          <h2>Where does <em>{clientName}</em> go?</h2>
          <ol className="dct-steps">
            <li className="is-done"><i>✓</i>Client</li>
            <li className="is-done"><i>✓</i>Contract</li>
            <li className="is-on"><i>3</i>Handoff</li>
          </ol>
        </header>
        <div className="hts-body">
          <p className="hts-sub">Pick the teams that take it from here. The ones that run what was sold are ticked.</p>
          <div className="hts-list">
            {targets.map((tg, i) => {
              const on = picked.has(tg.id);
              const st = state[tg.id];
              const locked = st === "pending" || st === "converted";
              const rec = tg.matched.length > 0;
              return (
                <button key={tg.id} type="button" disabled={locked} style={{ ["--i" as any]: i }}
                  className={`hts-dest ${on ? "is-on" : ""} ${locked ? "is-locked" : ""} ${rec ? "is-rec" : ""}`}
                  onClick={() => onToggle(tg.id)}>
                  <span className="hts-check">{on || locked ? "✓" : ""}</span>
                  <span className="hts-dest-txt">
                    <b>{tg.name}</b>
                    <i>{st === "converted" ? "Client already created there" : st === "pending" ? "Already waiting in management" : rec ? `Runs ${tg.matched.join(" · ")}` : "Nothing on this deal is routed here"}</i>
                  </span>
                  {rec && !locked && <span className="hts-badge">sold</span>}
                </button>
              );
            })}
          </div>
        </div>
        <footer className="hts-foot">
          <button type="button" className="hc-btn-ghost" onClick={onLater}>Later</button>
          <button type="button" className="hc-btn-primary" disabled={picked.size === 0} onClick={onSend}>
            Hand off{picked.size > 0 ? ` to ${picked.size}` : ""} →
          </button>
        </footer>
      </div>
    </div>,
    document.body);
}

function ceilTo(raw: number, minUnit: number): number {
  const m = Number(minUnit) || 0; const q = Number(raw) || 0;
  if (m <= 0) return +q.toFixed(2);
  return +(Math.ceil(q / m) * m).toFixed(2);
}