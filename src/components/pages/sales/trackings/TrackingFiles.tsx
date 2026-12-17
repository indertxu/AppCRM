/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../../api/supabase";
import { FoldOpen } from "../extras/TrackingFieldsPanel";
import Select from "../../../framework/Select";
import { listDocTemplates, saveDocTemplate, pickDocTemplate, docThemeSeed, uploadDocImage, printDocHtml, docToPdfBlob, downloadBlob, loadDocVariables, type DocTemplateRow } from "./proposalApi";
import { defaultDocTemplate, DEFAULT_DOC_THEME, setDocCustomVars, type DocKind, type DocTemplate, type DocInstance, type ProposalData, type ContractTerms, type DocTheme, type DocBlock } from "./proposalGen";
import { DocBuilder, docHtmlFor, StartFrom, AiReview, type DocCtxIn, type StartPicked } from "../../settings/ProposalTemplateEditor";
import { appLocale } from "../../../framework/i18n/i18n";
import FileLogo, { fileLogoKey } from "../../../framework/FileLogo";
import "./TrackingFiles.css";

interface TFile {
  id: string;
  tracking_id: string;
  phase_id: string | null;
  storage_path: string;
  name: string;
  note: string | null;
  mime: string | null;
  size_bytes: number | null;
  created_at: string;
  /** Set when the file belongs to one version of a revenue line (handoff_v2.sql). */
  line_id?: string | null;
  line_kind?: "product" | "service" | null;
  /** False once handed off (copied to the client) or excluded from the handoff. */
  share_client?: boolean | null;
}
export type { TFile };

interface Props {
  trackingId: string;
  phaseId: string | null;
  phases?: { id: string; name: string }[];
}

const BUCKET = "tracking-files";

export const prettySize = (b: number | null) => {
  if (!b) return "";
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
};

/** A little glyph per file kind. */
export const kindOf = (name: string, mime: string | null): string => {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf" || mime === "application/pdf") return "PDF";
  if (["doc", "docx"].includes(ext)) return "DOC";
  if (["xls", "xlsx", "csv"].includes(ext)) return "XLS";
  if (["ppt", "pptx"].includes(ext)) return "PPT";
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(ext)) return "IMG";
  if (["zip", "rar", "7z"].includes(ext)) return "ZIP";
  return ext ? ext.slice(0, 3).toUpperCase() : "•";
};

/*
 * File-type icons (2026-12-16): drawn here, no CDN — a white page with a folded corner on a tile tinted in the
 * type's colour, a small glyph of what's inside (text lines, a sheet's grid, a slide, a picture, code…) and the
 * type on a coloured tag. Same look for every kind, so a mixed list reads as one set.
 */
const FI_KIND: Record<string, { c: string; l: string; g: string }> = {
  PDF: { c: "#e5484d", l: "PDF", g: "lines" }, DOC: { c: "#2f6fed", l: "DOC", g: "lines" }, XLS: { c: "#13a05b", l: "XLS", g: "grid" },
  PPT: { c: "#f07124", l: "PPT", g: "slide" }, IMG: { c: "#8e4ec6", l: "IMG", g: "image" }, ZIP: { c: "#b0852b", l: "ZIP", g: "zip" },
  HTM: { c: "#0d9488", l: "HTML", g: "code" }, HTML: { c: "#0d9488", l: "HTML", g: "code" }, TXT: { c: "#64766e", l: "TXT", g: "lines" },
  MD: { c: "#64766e", l: "MD", g: "lines" }, RTF: { c: "#2f6fed", l: "RTF", g: "lines" }, XML: { c: "#0d9488", l: "XML", g: "code" },
  JSO: { c: "#0d9488", l: "JSON", g: "code" }, JS: { c: "#c99a06", l: "JS", g: "code" }, TS: { c: "#2f6fed", l: "TS", g: "code" },
  SQL: { c: "#5b6fd6", l: "SQL", g: "code" }, PY: { c: "#2f6fed", l: "PY", g: "code" }, CSS: { c: "#7c5cd6", l: "CSS", g: "code" },
  EML: { c: "#2f6fed", l: "EML", g: "mail" }, MSG: { c: "#2f6fed", l: "MSG", g: "mail" },
  MP4: { c: "#e93d82", l: "MP4", g: "play" }, MOV: { c: "#e93d82", l: "MOV", g: "play" }, AVI: { c: "#e93d82", l: "AVI", g: "play" }, WEB: { c: "#e93d82", l: "WEBM", g: "play" },
  MP3: { c: "#6e56cf", l: "MP3", g: "audio" }, WAV: { c: "#6e56cf", l: "WAV", g: "audio" }, M4A: { c: "#6e56cf", l: "M4A", g: "audio" }, OGG: { c: "#6e56cf", l: "OGG", g: "audio" },
};
export const fileKindStyle = (kind: string) => FI_KIND[kind] ?? { c: "#64766e", l: (kind || "FILE").slice(0, 4), g: "lines" };
const FI_GLYPH: Record<string, ReactNode> = {
  lines: <path d="M9.5 10.5h9M9.5 14h13M9.5 17.5h10.5" />,
  grid: <><rect x="9" y="9" width="15" height="12" rx="1.6" /><path d="M9 13h15M9 17h15M14 9v12" /></>,
  slide: <><rect x="9" y="9.5" width="15" height="11" rx="1.6" /><path d="M12 17.5l3-3 2.2 2.2 3.3-3.3" /></>,
  image: <><rect x="9" y="9" width="15" height="12" rx="1.6" /><circle cx="13" cy="12.6" r="1.4" /><path d="M9.5 20l4.5-4.4 3.3 3.2 2.2-2.1 4 3.3" /></>,
  zip: <path d="M16.5 6v2M16.5 10v2M16.5 14v2M16.5 18v2" strokeWidth="2.4" />,
  code: <path d="M13.5 11l-3.5 4 3.5 4M19.5 11l3.5 4-3.5 4" />,
  mail: <><rect x="9" y="10" width="15" height="10" rx="1.6" /><path d="M9.5 10.8l7 5 7-5" /></>,
  play: <path d="M14 10.5v9l7.5-4.5z" fill="currentColor" />,
  audio: <><path d="M14 19.5V11l8-1.8v8.6" /><circle cx="12.2" cy="19.5" r="1.9" /><circle cx="20.2" cy="17.8" r="1.9" /></>,
};
/** A file name standing for each kind, so callers that only know the kind still get the right app logo. */
const KIND_SAMPLE: Record<string, string> = {
  PDF: "x.pdf", DOC: "x.docx", XLS: "x.xlsx", PPT: "x.pptx", IMG: "x.png", ZIP: "x.zip", HTM: "x.html", HTML: "x.html",
  TXT: "x.txt", MD: "x.md", RTF: "x.rtf", JSO: "x.json", EML: "x.eml", MSG: "x.msg", MP4: "x.mp4", MOV: "x.mov", AVI: "x.avi",
  WEB: "x.webm", MP3: "x.mp3", WAV: "x.wav", M4A: "x.m4a", OGG: "x.ogg", ONE: "x.one",
};
/**
 * The file's icon: the app logo people know (Excel, Word, PowerPoint, PDF, HTML, Outlook… — the same set as
 * Management › Departments, framework/FileLogo) on a light tile; a kind without a logo gets the drawn page below.
 */
export function FileIcon({ kind, name, mime }: { kind: string; name?: string; mime?: string | null }) {
  const sample = name ?? KIND_SAMPLE[kind] ?? "";
  if (sample && fileLogoKey(sample, mime)) {
    return (
      <span className="tf-fi is-v2 is-logo" style={{ ["--fi" as any]: fileKindStyle(kind).c }} aria-hidden="true">
        <FileLogo name={sample} mime={mime} size={26} className="tf-fi-logo" />
      </span>
    );
  }
  const k = fileKindStyle(kind);
  const tagW = 7 + k.l.length * 5.1;
  return (
    <span className="tf-fi is-v2" style={{ ["--fi" as any]: k.c }} aria-hidden="true">
      <svg viewBox="0 0 34 40" className="tf-fi-svg">
        <path className="tf-fi-page" d="M7.5 1.5h13L29.5 10.5v25a3 3 0 0 1-3 3h-19a3 3 0 0 1-3-3v-31a3 3 0 0 1 3-3z" />
        <path className="tf-fi-fold" d="M20.5 1.5v6a3 3 0 0 0 3 3h6" />
        <g className="tf-fi-glyph" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{FI_GLYPH[k.g] ?? FI_GLYPH.lines}</g>
        <rect className="tf-fi-tag" x="1" y="24.5" width={tagW} height="11" rx="3.4" />
        <text className="tf-fi-l" x={1 + tagW / 2} y="32.4" textAnchor="middle">{k.l}</text>
      </svg>
    </span>
  );
}

export default function TrackingFiles({ trackingId, phaseId, phases = [], onFiles }: Props & { onFiles?: (list: { name: string; created_at: string }[]) => void }) {
  const [files, setFiles] = useState<TFile[]>([]);
  const fold = useContext(FoldOpen);
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;
  useEffect(() => { onFilesRef.current?.(files.map((f) => ({ name: f.name, created_at: f.created_at }))); }, [files]);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);   // id being renamed
  const [noteFor, setNoteFor] = useState<string | null>(null);   // id whose note is open
  const [tenantId, setTenantId] = useState<string | null>(null);
  const [allOpen, setAllOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"recent" | "old" | "name">("recent");
  const [fPhase, setFPhase] = useState("");
  const [fKind, setFKind] = useState("");
  const [askDel, setAskDel] = useState<string | null>(null);
  const phaseName = (id: string | null) => phases.find((p) => p.id === id)?.name ?? "No phase";
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    // Resolve this tracking's tenant so uploads are namespaced correctly.
    supabase.from("trackings").select("tenant_id").eq("id", trackingId).maybeSingle()
      .then(({ data }) => { if (alive) setTenantId((data as any)?.tenant_id ?? null); });
    supabase.from("tracking_files").select("*")
      .eq("tracking_id", trackingId)
      .order("created_at", { ascending: false })
      // Version documents live on their revenue line, not in this list.
      .then(({ data }) => { if (alive) setFiles(((data ?? []) as TFile[]).filter((f) => !f.line_id)); });
    // A proposal generated on the deal lands here too.
    const reload = (e: Event) => {
      if ((e as CustomEvent).detail?.trackingId !== trackingId) return;
      supabase.from("tracking_files").select("*").eq("tracking_id", trackingId).order("created_at", { ascending: false })
        .then(({ data }) => { if (alive) setFiles(((data ?? []) as TFile[]).filter((f) => !f.line_id)); });
    };
    window.addEventListener(TRACKING_FILES_EVENT, reload);
    return () => { alive = false; window.removeEventListener(TRACKING_FILES_EVENT, reload); };
  }, [trackingId]);

  const upload = async (fileList: FileList | File[]) => {
    const list = Array.from(fileList);
    if (list.length === 0) return;
    if (!tenantId) { setErr("Still loading — try again in a moment."); return; }
    setBusy(true); setErr(null);
    try {
      for (const f of list) {
        const safe = f.name.replace(/[^\w.\-]+/g, "_");
        const path = `${tenantId}/${trackingId}/${crypto.randomUUID()}_${safe}`;
        const up = await supabase.storage.from(BUCKET).upload(path, f, {
          contentType: f.type || undefined,
          upsert: false,
        });
        if (up.error) { setErr(up.error.message); continue; }
        const { data, error } = await supabase.from("tracking_files").insert({
          tracking_id: trackingId,
          phase_id: phaseId,
          storage_path: path,
          name: f.name,
          mime: f.type || null,
          size_bytes: f.size,
        }).select().single();
        if (error) { setErr(error.message); continue; }
        setFiles((xs) => [data as TFile, ...xs]);
      }
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const rename = async (id: string, name: string) => {
    const clean = name.trim();
    setEditing(null);
    if (!clean) return;
    setFiles((xs) => xs.map((f) => f.id === id ? { ...f, name: clean } : f));
    await supabase.from("tracking_files").update({ name: clean }).eq("id", id);
  };

  const saveNote = async (id: string, note: string) => {
    const v = note.trim() || null;
    setFiles((xs) => xs.map((f) => f.id === id ? { ...f, note: v } : f));
    await supabase.from("tracking_files").update({ note: v }).eq("id", id);
  };

  const remove = async (f: TFile) => {
    setFiles((xs) => xs.filter((x) => x.id !== f.id));
    await supabase.storage.from(BUCKET).remove([f.storage_path]);
    await supabase.from("tracking_files").delete().eq("id", f.id);
  };

  // Newest first; the card shows the most recent ones, the rest are one click away in the full list.
  const SHOWN = 6;
  const sorted = [...files].sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
  const norm = (s: string) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const modalFiles = [...files]
    .filter((f) => { const n = norm(q.trim()); return !n || norm(f.name).includes(n) || norm(f.note ?? "").includes(n); })
    .filter((f) => !fPhase || f.phase_id === fPhase)
    .filter((f) => !fKind || kindOf(f.name, f.mime) === fKind)
    .sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      const cmp = (a.created_at || "").localeCompare(b.created_at || "");
      return sort === "old" ? cmp : -cmp;
    });
  // Phases and kinds actually present among the files, for the filters.
  const filePhaseIds = Array.from(new Set(files.map((f) => f.phase_id).filter(Boolean))) as string[];
  const fileKinds = Array.from(new Set(files.map((f) => kindOf(f.name, f.mime))));
  const recent = sorted.slice(0, SHOWN);
  const more = Math.max(0, files.length - SHOWN);
  const loc = appLocale();
  const day = (iso: string, year = false) => (iso ? new Date(iso).toLocaleDateString(loc, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) }).replace(".", "") : "");
  const base = (n: string) => { const i = n.lastIndexOf("."); return i > 0 ? n.slice(0, i) : n; };
  const extOf = (n: string) => { const i = n.lastIndexOf("."); return i > 0 ? n.slice(i + 1).toUpperCase() : ""; };
  const open = (f: TFile) => { void openTrackingFile(f.storage_path); };
  const saveAs = async (f: TFile) => {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(f.storage_path, 60, { download: f.name });
    if (error || !data) { setErr(error?.message ?? "Could not download the file."); return; }
    const a = document.createElement("a"); a.href = data.signedUrl; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
  };
  const dropProps = {
    onDragOver: (e: DragEvent) => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); setDragOver(true); } },
    onDragLeave: (e: DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDragOver(false); },
    onDrop: (e: DragEvent) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files.length) void upload(e.dataTransfer.files); },
  };
  useEffect(() => {
    if (!allOpen) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !editing && !noteFor) setAllOpen(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [allOpen, editing, noteFor]);

  const ICO = {
    down: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14" /></svg>,
    del: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>,
    open: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>,
    edit: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>,
    note: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>,
    plus: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M5 12h14" /></svg>,
    list: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="2" /><rect x="13.5" y="3.5" width="7" height="7" rx="2" /><rect x="3.5" y="13.5" width="7" height="7" rx="2" /><rect x="13.5" y="13.5" width="7" height="7" rx="2" /></svg>,
    up: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4M7.5 8.5 12 4l4.5 4.5" /><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></svg>,
  };

  /* a file in the card: its icon, its name (no extension), the type in its colour · size · day; open on click,
     download / delete on hover (delete asks first) */
  const cell = (f: TFile, i: number) => {
    const k = fileKindStyle(kindOf(f.name, f.mime));
    return (
      <div className={`tfc ${askDel === f.id ? "is-asking" : ""}`} key={f.id} style={{ ["--i" as any]: Math.min(i, 8), ["--fi" as any]: k.c }}>
        <button type="button" className="tfc-open" onClick={() => open(f)} title={f.note ? `${f.name}\n${f.note}` : f.name}>
          <FileIcon kind={kindOf(f.name, f.mime)} name={f.name} mime={f.mime} />
          <span className="tfc-info">
            <span className="tfc-name">{base(f.name)}</span>
            <span className="tfc-meta">
              <b>{extOf(f.name) || k.l}</b>
              {f.created_at && <span>{day(f.created_at)}</span>}
              {f.note && <i className="tfc-hasnote" title={f.note}>{ICO.note}</i>}
            </span>
          </span>
        </button>
        {askDel === f.id ? (
          <span className="tfc-ask">
            <span>Delete?</span>
            <button type="button" className="is-yes" onClick={() => { setAskDel(null); void remove(f); }}>Yes</button>
            <button type="button" onClick={() => setAskDel(null)}>No</button>
          </span>
        ) : (
          <span className="tfc-acts">
            <button type="button" onClick={() => void saveAs(f)} title="Download" aria-label="Download">{ICO.down}</button>
            <button type="button" className="is-del" onClick={() => setAskDel(f.id)} title="Delete" aria-label="Delete">{ICO.del}</button>
          </span>
        )}
      </div>
    );
  };

  /* a file in the full list */
  const fileRow = (f: TFile) => {
    const kind = kindOf(f.name, f.mime);
    const k = fileKindStyle(kind);
    return (
      <div className={`tfm-row ${askDel === f.id ? "is-asking" : ""} ${noteFor === f.id ? "is-noting" : ""}`} key={f.id} style={{ ["--fi" as any]: k.c }}>
        <FileIcon kind={kind} name={f.name} mime={f.mime} />
        <div className="tfm-main">
          {editing === f.id ? (
            <input className="tfm-rename" defaultValue={f.name} autoFocus
              onBlur={(e) => rename(f.id, e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") rename(f.id, (e.target as HTMLInputElement).value); if (e.key === "Escape") setEditing(null); }} />
          ) : (
            <button type="button" className="tfm-name" onClick={() => open(f)} title={`Open ${f.name}`}>{f.name}</button>
          )}
          <span className="tfm-meta">
            <b>{extOf(f.name) || k.l}</b>
            {f.created_at && <span>{day(f.created_at, true)}</span>}
            {phases.length > 0 && <span>{phaseName(f.phase_id)}</span>}
          </span>
          {f.note && noteFor !== f.id && <span className="tfm-note">{ICO.note}{f.note}</span>}
          {noteFor === f.id && (
            <div className="tfm-noteedit">
              <textarea defaultValue={f.note ?? ""} placeholder="What's in this file?" autoFocus
                onBlur={(e) => { saveNote(f.id, e.target.value); setNoteFor(null); }}
                onKeyDown={(e) => { if (e.key === "Escape") setNoteFor(null); if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { saveNote(f.id, (e.target as HTMLTextAreaElement).value); setNoteFor(null); } }} />
              <span>⌘ Enter to save · Esc to cancel</span>
            </div>
          )}
        </div>
        {askDel === f.id ? (
          <span className="tfm-ask">
            <span>Delete this file?</span>
            <button type="button" className="is-yes" onClick={() => { setAskDel(null); void remove(f); }}>Delete</button>
            <button type="button" onClick={() => setAskDel(null)}>Keep</button>
          </span>
        ) : (
          <span className="tfm-acts">
            <button type="button" onClick={() => open(f)} title="Open" aria-label="Open">{ICO.open}</button>
            <button type="button" onClick={() => void saveAs(f)} title="Download" aria-label="Download">{ICO.down}</button>
            <button type="button" onClick={() => setEditing(f.id)} title="Rename" aria-label="Rename">{ICO.edit}</button>
            <button type="button" className={f.note ? "is-on" : ""} onClick={() => setNoteFor(noteFor === f.id ? null : f.id)} title={f.note ? "Edit note" : "Add note"} aria-label={f.note ? "Edit note" : "Add note"}>{ICO.note}</button>
            <button type="button" className="is-del" onClick={() => setAskDel(f.id)} title="Delete" aria-label="Delete">{ICO.del}</button>
          </span>
        )}
      </div>
    );
  };

  const KIND_WORD: Record<string, string> = { PDF: "PDF", DOC: "Word", XLS: "Excel", PPT: "PowerPoint", IMG: "Images", ZIP: "Archives", HTM: "Web pages", TXT: "Text", MD: "Text", MP4: "Video", MOV: "Video", AVI: "Video", MP3: "Audio", WAV: "Audio", EML: "Emails", MSG: "Emails" };

  return (
    <div className={`tf ${dragOver && !allOpen ? "is-over" : ""}`} {...(allOpen ? {} : dropProps)}>
      <div className="tf-header">
        <h3 className="sl-panel-title">Documents{files.length > 0 && <span>{files.length}</span>}</h3>
        <span className="tf-hacts">
          {files.length > 0 && (
            <span className="tf-hpill">
              <button type="button" className="tf-hbtn is-add" onClick={() => inputRef.current?.click()} disabled={busy} title="Add files" aria-label="Add files">{ICO.plus}<span>Add</span></button>
              <button type="button" className="tf-hbtn" onClick={() => setAllOpen(true)} title="All documents" aria-label="All documents">{ICO.list}</button>
            </span>
          )}
          {fold?.toggle && (
            <button type="button" className="dk-fold" aria-expanded={fold.open} onClick={fold.toggle} title={fold.open ? "Collapse" : "Expand"} aria-label={fold.open ? "Collapse" : "Expand"}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
            </button>
          )}
        </span>
      </div>

      {files.length === 0 && (
        <div
          className={`tf-drop tf-drop-compact ${dragOver ? "is-over" : ""} ${busy ? "is-busy" : ""}`}
          onClick={() => inputRef.current?.click()}
          role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === "Enter") inputRef.current?.click(); }}
        >
          {ICO.up}
          <span className="tf-drop-main">{busy ? "Uploading…" : "Drop files or click to attach"}</span>
        </div>
      )}
      <input ref={inputRef} type="file" multiple hidden onChange={(e) => e.target.files && upload(e.target.files)} />

      {err && <p className="tf-err">{err}</p>}

      {files.length > 0 && (
        <div className={`tf-grid tfc-grid ${dragOver ? "is-over" : ""}`}>
          {recent.map(cell)}
          {busy && <div className="tfc tfc-busy"><span className="tfc-spin" />Uploading…</div>}
          {more > 0 ? (
            <button type="button" className="tfc tfc-more" onClick={() => setAllOpen(true)}>
              <span className="tfc-stack">{sorted.slice(SHOWN, SHOWN + 3).map((f) => <FileIcon key={f.id} kind={kindOf(f.name, f.mime)} name={f.name} mime={f.mime} />)}</span>
              <span className="tfc-info"><span className="tfc-name">+{more} more</span><span className="tfc-meta"><span>See all documents</span></span></span>
            </button>
          ) : (
            <button type="button" className="tfc tfc-add" onClick={() => inputRef.current?.click()} disabled={busy}>
              <span className="tfc-add-i">{ICO.plus}</span>
              <span className="tfc-info"><span className="tfc-name">Add files</span><span className="tfc-meta"><span>or drop them here</span></span></span>
            </button>
          )}
          {dragOver && <div className="tfc-veil">{ICO.up}<b>Drop to add to this deal</b></div>}
        </div>
      )}

      {allOpen && createPortal(
        <div className="tfm-back" onMouseDown={() => setAllOpen(false)}>
          <div className={`tfm ${dragOver ? "is-over" : ""}`} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Documents" {...dropProps}>
            <header className="tfm-head">
              <span className="tfm-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6M8 13h8M8 17h5" /></svg></span>
              <div className="tfm-t">
                <h3>Documents</h3>
                <small>{files.length} {files.length === 1 ? "file" : "files"}</small>
              </div>
              <button type="button" className="tfm-add" onClick={() => inputRef.current?.click()} disabled={busy}>{ICO.plus}<span>{busy ? "Uploading…" : "Add files"}</span></button>
              <button type="button" className="tfm-x" onClick={() => setAllOpen(false)} aria-label="Close">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
              </button>
            </header>
            <div className="tfm-tools">
              <label className="tfm-search">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or note…" />
                {q && <button type="button" onClick={() => setQ("")} aria-label="Clear"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M7 7l10 10M17 7 7 17" /></svg></button>}
              </label>
              <div className="tfm-sel">
                <Select value={sort} onChange={(v) => setSort(v as any)}
                  options={[{ value: "recent", label: "Newest" }, { value: "old", label: "Oldest" }, { value: "name", label: "Name A–Z" }]} />
              </div>
              {filePhaseIds.length > 1 && (
                <div className="tfm-sel">
                  <Select value={fPhase} onChange={setFPhase}
                    options={[{ value: "", label: "All phases" }, ...filePhaseIds.map((id) => ({ value: id, label: phaseName(id) }))]} />
                </div>
              )}
            </div>
            {fileKinds.length > 1 && (
              <div className="tfm-kinds" role="group" aria-label="Type">
                <button type="button" className={!fKind ? "is-on" : ""} onClick={() => setFKind("")}>All<em>{files.length}</em></button>
                {fileKinds.map((k) => (
                  <button type="button" key={k} className={fKind === k ? "is-on" : ""} onClick={() => setFKind(fKind === k ? "" : k)} style={{ ["--fi" as any]: fileKindStyle(k).c }}>
                    <i />{KIND_WORD[k] ?? fileKindStyle(k).l}<em>{files.filter((f) => kindOf(f.name, f.mime) === k).length}</em>
                  </button>
                ))}
              </div>
            )}
            <div className="tfm-body">
              {modalFiles.length === 0
                ? <p className="tfm-empty">{q || fKind || fPhase ? "No files match." : "No files yet."}</p>
                : <div className="tfm-list">{modalFiles.map(fileRow)}</div>}
            </div>
            {err && <p className="tf-err tfm-err">{err}</p>}
            {dragOver && <div className="tfm-veil">{ICO.up}<b>Drop to add to this deal</b></div>}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
/** Opens a sales document in a new tab. */
export async function openTrackingFile(path: string, bucket = BUCKET) {
  // web pages (HTML proposals) open as pages, not as their source text
  if (/\.html?$/i.test(path)) {
    const win = window.open("", "_blank");
    const { data, error } = await supabase.storage.from(bucket).download(path);
    if (error || !data) { win?.close(); alert(error?.message ?? "Could not open file."); return; }
    const url = URL.createObjectURL(new Blob([await data.text()], { type: "text/html" }));
    if (win) win.location.href = url; else window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 120000);
    return;
  }
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 120);
  if (error || !data) { alert(error?.message ?? "Could not open file."); return; }
  window.open(data.signedUrl, "_blank");
}

/** A deal document's bytes (to read a signed contract). */
export async function readTrackingFileBytes(path: string, bucket = BUCKET): Promise<ArrayBuffer> {
  const { data, error } = await supabase.storage.from(bucket).download(path);
  if (error || !data) throw new Error(error?.message ?? "Could not read the file.");
  return await data.arrayBuffer();
}

/** Fired when a file is added to a deal from elsewhere (a generated proposal), so its list reloads. */
export const TRACKING_FILES_EVENT = "next:tracking-files";

/** Store a file made in the app (a generated proposal) as a deal document. */
export async function uploadTrackingFile(trackingId: string, phaseId: string | null, blob: Blob, name: string, note?: string | null): Promise<{ file: TFile | null; error: string | null }> {
  const { data: tr } = await supabase.from("trackings").select("tenant_id").eq("id", trackingId).maybeSingle();
  const tenantId = (tr as any)?.tenant_id;
  if (!tenantId) return { file: null, error: "Could not read the deal." };
  const safe = name.replace(/[^\w.\-]+/g, "_");
  const path = `${tenantId}/${trackingId}/${crypto.randomUUID()}_${safe}`;
  const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || undefined, upsert: false });
  if (up.error) return { file: null, error: up.error.message };
  const { data, error } = await supabase.from("tracking_files").insert({
    tracking_id: trackingId, phase_id: phaseId, storage_path: path, name,
    mime: blob.type || null, size_bytes: blob.size, note: note ?? null,
  }).select().single();
  if (error) { await supabase.storage.from(BUCKET).remove([path]); return { file: null, error: error.message }; }
  window.dispatchEvent(new CustomEvent(TRACKING_FILES_EVENT, { detail: { trackingId } }));
  return { file: data as TFile, error: null };
}

/** Every document on a deal, version documents included (for the handoff). */
export async function loadAllTrackingFiles(trackingId: string): Promise<TFile[]> {
  const { data } = await supabase.from("tracking_files").select("*").eq("tracking_id", trackingId).order("created_at", { ascending: false });
  return (data ?? []) as TFile[];
}

/**
 * Contract proposals for ONE version of a revenue line (product or service).
 * Each version keeps its own PDF / Word / Excel files; they travel with the
 * handoff to the client's contract slots.
 */
export function LineDocs({ trackingId, lineId, lineKind, phaseId, versionLabel }: {
  trackingId: string; lineId: string; lineKind: "product" | "service"; phaseId: string | null; versionLabel: string;
}) {
  const [files, setFiles] = useState<TFile[]>([]);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    setFiles([]); setErr(null);
    supabase.from("tracking_files").select("*").eq("line_id", lineId).order("created_at", { ascending: true })
      .then(({ data }) => { if (alive) setFiles((data ?? []) as TFile[]); });
    return () => { alive = false; };
  }, [lineId]);

  const upload = async (list: FileList | File[]) => {
    const arr = Array.from(list);
    if (!arr.length) return;
    setErr(null); setBusy((n) => n + arr.length);
    const { data: tr } = await supabase.from("trackings").select("tenant_id").eq("id", trackingId).maybeSingle();
    const tenantId = (tr as any)?.tenant_id;
    if (!tenantId) { setErr("Could not resolve the workspace — try again."); setBusy((n) => n - arr.length); return; }
    await Promise.all(arr.map(async (f) => {
      try {
        const safe = f.name.replace(/[^\w.\-]+/g, "_");
        const path = `${tenantId}/${trackingId}/${crypto.randomUUID()}_${safe}`;
        const up = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined, upsert: false });
        if (up.error) { setErr(up.error.message); return; }
        const { data, error } = await supabase.from("tracking_files").insert({
          tracking_id: trackingId, phase_id: phaseId, storage_path: path, name: f.name,
          mime: f.type || null, size_bytes: f.size, line_id: lineId, line_kind: lineKind,
        }).select().single();
        if (error) {
          await supabase.storage.from(BUCKET).remove([path]);
          setErr(/line_id|line_kind|column/i.test(error.message) ? "Run handoff_v2.sql in Supabase to enable version documents." : error.message);
          return;
        }
        setFiles((xs) => [...xs, data as TFile]);
      } finally { setBusy((n) => n - 1); }
    }));
    if (inputRef.current) inputRef.current.value = "";
  };

  const remove = async (f: TFile) => {
    setConfirmDel(null);
    setFiles((xs) => xs.filter((x) => x.id !== f.id));
    await supabase.storage.from(BUCKET).remove([f.storage_path]);
    await supabase.from("tracking_files").delete().eq("id", f.id);
  };

  const drop = {
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); },
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files); },
  };

  return (
    <div className={`tf-line ${over ? "is-over" : ""} ${files.length ? "has-files" : ""}`} {...drop}>
      <div className="tf-line-head">
        <span className="tf-line-t">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6" /></svg>
          Proposal documents <em>{versionLabel}</em>
        </span>
        <button type="button" className="tf-line-add" onClick={() => inputRef.current?.click()}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          Add
        </button>
      </div>
      {files.length === 0 && busy === 0 ? (
        <button type="button" className="tf-line-drop" onClick={() => inputRef.current?.click()}>
          Drop the PDF, Word or Excel proposal for this version
        </button>
      ) : (
        <div className="tf-line-list">
          {files.map((f) => (
            <div className="tf-line-file" key={f.id} title={f.name}>
              <FileIcon kind={kindOf(f.name, f.mime)} name={f.name} mime={f.mime} />
              <button type="button" className="tf-line-name" onClick={() => openTrackingFile(f.storage_path)}>{f.name}</button>
              <span className="tf-line-size">{prettySize(f.size_bytes)}</span>
              {confirmDel === f.id ? (
                <span className="tf-line-confirm">
                  <button type="button" className="is-del" onClick={() => remove(f)}>Delete</button>
                  <button type="button" onClick={() => setConfirmDel(null)}>Keep</button>
                </span>
              ) : (
                <button type="button" className="tf-line-x" onClick={() => setConfirmDel(f.id)} aria-label={`Remove ${f.name}`}>×</button>
              )}
            </div>
          ))}
          {busy > 0 && <div className="tf-line-file is-busy"><span className="tf-line-spin" />Uploading {busy}…</div>}
        </div>
      )}
      {err && <p className="tf-line-err">{err}</p>}
      <input ref={inputRef} type="file" multiple hidden accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,.odt,.ods,image/*"
        onChange={(e) => e.target.files && upload(e.target.files)} />
    </div>
  );
}

/* =====================================================================
 *  Proposal / contract studio of a deal: the web document built from a
 *  template, edited for this proposal only, exported as page or PDF.
 * ===================================================================== */
type HtmlDocs = Partial<Record<DocKind, DocInstance>>;
const DS_ICON = {
  pdf: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h2a1.5 1.5 0 0 1 0 3H8v-5M13 16v-5h1.5a2.5 2.5 0 0 1 0 5zM18 11h-2v5M16 13.5h1.5",
  globe: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20",
  save: "M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8",
  print: "M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z",
  down: "M12 3v12M7 10l5 5 5-5M4 19h16", tpl: "M4 4h16v16H4zM4 9h16M9 9v11", undo: "M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 7", chev: "M6 9l6 6 6-6",
  deck: "M3 4h18v13H3zM8 21h8M12 17v4", spark: "M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z",
};
const DsIco = ({ d }: { d: keyof typeof DS_ICON }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={DS_ICON[d]} /></svg>;
const fileSafe = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w\-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, 60);

export function DocStudio({ trackingId, phaseId, kind: kind0, proposal, data, productIds, serviceIds, seller, sector, contract, dealValue, onClose, onSaveDoc, onSavedFile, onLegacyDeck }: {
  trackingId: string; phaseId: string | null;
  /** What opens first: the proposal document or the contract. */
  kind: DocKind;
  proposal: { id: string; name: string; doc: any };
  data: ProposalData; productIds: string[]; serviceIds: string[];
  seller: { name?: string; email?: string; phone?: string };
  /** The deal's company sector: picks the template. */
  sector?: string | null;
  /** The deal's contract terms (contract panel), if any. */
  contract?: ContractTerms | null;
  /** The deal's potential revenue. */
  dealValue?: number | null;
  onClose: () => void;
  /** Saves this proposal's documents (both kinds). Returns an error or null. */
  onSaveDoc: (html: HtmlDocs) => Promise<string | null>;
  /** A file was kept on the deal from this proposal. */
  onSavedFile?: (fileId: string, kind: DocKind) => Promise<string | null | void> | void;
  /** Opens the old PowerPoint deck of this proposal (when the company still has decks). */
  onLegacyDeck?: () => void;
}) {
  const [kind, setKind] = useState<DocKind>(kind0);
  const [templates, setTemplates] = useState<DocTemplateRow[] | null | undefined>(undefined);
  const [seed, setSeed] = useState<Partial<DocTheme>>({});
  const [docs, setDocs] = useState<HtmlDocs>(() => (proposal.doc?.html && typeof proposal.doc.html === "object" ? proposal.doc.html : {}));
  const [save, setSave] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [ask, setAsk] = useState<null | "reset" | "totemplate">(null);
  /** "Start from…" picker, the AI review after it, and a template to keep once reviewed */
  const [from, setFrom] = useState(false);
  const [ai, setAi] = useState(false);
  const [tplAfter, setTplAfter] = useState<StartPicked | null>(null);
  /** the deal's other values: stage, company and contacts' data, team, custom fields (multi-choice joined) */
  const [extra, setExtra] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    listDocTemplates().then(setTemplates).catch(() => setTemplates([]));
    docThemeSeed().then(setSeed).catch(() => undefined);
  }, []);
  useEffect(() => {
    let live = true;
    loadDocVariables(trackingId).then((r) => { if (!live) return; setDocCustomVars(r.defs); setExtra(r.values); }).catch(() => { if (live) setExtra({}); });
    return () => { live = false; };
  }, [trackingId]);

  const ofKind = useMemo(() => (templates ?? []).filter((t) => t.kind === kind), [templates, kind]);
  const builtIn = useMemo<DocTemplate>(() => ({ ...defaultDocTemplate(kind, "es", { ...DEFAULT_DOC_THEME, ...seed }), id: null }), [kind, seed]);
  const inst = docs[kind];
  const tpl: DocTemplate = useMemo(() => {
    const own = inst?.templateId ? ofKind.find((t) => t.id === inst.templateId) : null;
    return own ?? pickDocTemplate(ofKind, kind, sector) ?? builtIn;
  }, [inst?.templateId, ofKind, kind, sector, builtIn]);
  // first time on this kind: copy the template
  useEffect(() => {
    if (templates === undefined || inst) return;
    setDocs((d) => ({ ...d, [kind]: { templateId: tpl.id ?? null, blocks: JSON.parse(JSON.stringify(tpl.blocks)), values: {}, theme: tpl.theme, assets: tpl.assets ?? [] } }));
  }, [templates, inst, kind, tpl]);

  // autosave (debounced)
  const first = useRef(true);
  const docsRef = useRef(docs); docsRef.current = docs;
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setSave("saving");
    const t = setTimeout(async () => {
      const e = await onSaveDoc(docsRef.current);
      setSave(e ? "error" : "saved"); setSaveErr(e);
    }, 1100);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs]);

  const upd = useCallback((patch: Partial<DocInstance>) => setDocs((d) => ({ ...d, [kind]: { ...(d[kind] as DocInstance), ...patch, updatedAt: new Date().toISOString() } })), [kind]);
  const theme = inst?.theme ?? tpl.theme;
  const ctx: DocCtxIn = useMemo(() => ({
    data, lang: tpl.lang, sellerName: seller.name, sellerEmail: seller.email, sellerPhone: seller.phone, proposalName: proposal.name, contract: contract ?? null, dealValue: dealValue ?? null,
    extra,
  }), [data, tpl.lang, seller.name, seller.email, seller.phone, proposal.name, contract, dealValue, extra]);
  const title = `${kind === "contract" ? "Contrato" : "Propuesta"} · ${data.client.name || proposal.name}`;
  const htmlOf = (mode: "view" | "print") => docHtmlFor(mode, { theme, blocks: inst?.blocks ?? [], kind, lang: tpl.lang, ctx, terms: tpl.terms, values: inst?.values, productIds, serviceIds, title });
  const baseName = `${fileSafe(theme.company || "Doc")}-${kind === "contract" ? "Contrato" : "Propuesta"}-${fileSafe(data.client.name || proposal.name)}`;

  const switchTemplate = (id: string) => {
    const t = id === "builtin" ? builtIn : ofKind.find((x) => x.id === id);
    if (!t) return;
    setDocs((d) => ({ ...d, [kind]: { templateId: t.id ?? null, blocks: JSON.parse(JSON.stringify(t.blocks)), values: d[kind]?.values ?? {}, theme: t.theme, assets: Array.from(new Set([...(d[kind]?.assets ?? []), ...(t.assets ?? [])])) } }));
    setMsg({ kind: "ok", text: `Now using “${t.name}”. Your field values were kept.` });
  };
  const keepFile = async (fmt: "pdf" | "html") => {
    setMenu(false); setBusy(fmt); setMsg(null);
    try {
      const blob = fmt === "pdf" ? await docToPdfBlob(htmlOf("print")) : new Blob([htmlOf("view")], { type: "text/html" });
      const name = `${baseName}.${fmt}`;
      const { file, error } = await uploadTrackingFile(trackingId, phaseId, blob, name, `${kind === "contract" ? "Contract" : "Proposal"} · ${proposal.name}`);
      if (error || !file) throw new Error(error ?? "Could not save the file.");
      const e2 = await onSavedFile?.(file.id, kind);
      if (e2) throw new Error(e2);
      setMsg({ kind: "ok", text: `${name} is now in the deal's documents.` });
    } catch (e: any) { setMsg({ kind: "err", text: e?.message ?? "Could not save the file." }); }
    finally { setBusy(null); }
  };
  const download = async (fmt: "pdf" | "html") => {
    setMenu(false);
    if (fmt === "html") { downloadBlob(new Blob([htmlOf("view")], { type: "text/html" }), `${baseName}.html`); return; }
    setBusy("dl");
    try { downloadBlob(await docToPdfBlob(htmlOf("print")), `${baseName}.pdf`); }
    catch (e: any) { setMsg({ kind: "err", text: e?.message ?? "Could not make the PDF." }); }
    finally { setBusy(null); }
  };
  const fresh = !!inst?.source;
  const toTemplate = async () => {
    setAsk(null); setBusy("tpl");
    const next: DocTemplate = { ...tpl, blocks: inst?.blocks ?? tpl.blocks, theme, assets: Array.from(new Set([...(tpl.assets ?? []), ...(inst?.assets ?? [])])) };
    if (inst?.source) { next.id = null; next.isDefault = false; next.name = inst.source.name; next.reference = { fileName: inst.source.name, kind: "deal", at: inst.source.at }; }
    else if (!tpl.id) next.name = `${tpl.name} (${data.client.name || "deal"})`;
    const r = await saveDocTemplate(next);
    setBusy(null);
    if (r.error) { setMsg({ kind: "err", text: r.error }); return; }
    setMsg({ kind: "ok", text: tpl.id && !fresh ? `“${tpl.name}” now starts with this layout. Values stay variables.` : "Saved as a new template." });
    if ((fresh || !tpl.id) && r.id) upd({ templateId: r.id, source: undefined });
    listDocTemplates().then(setTemplates).catch(() => undefined);
  };
  /** The document now starts from another deal's document or a file: the AI then looks for the other client's values. */
  const startFrom = (r: StartPicked) => {
    setFrom(false);
    setDocs((d) => ({ ...d, [kind]: { templateId: null, blocks: r.blocks, values: d[kind]?.values ?? {}, theme: r.theme, assets: Array.from(new Set([...(d[kind]?.assets ?? []), ...r.assets])), source: { name: r.name, at: new Date().toISOString() }, updatedAt: new Date().toISOString() } }));
    setTplAfter(r.alsoTemplate ? r : null);
    setMsg({ kind: "ok", text: `Now built from ${r.reference.fileName}. Your field values were kept.` });
    setAi(true);
  };
  /** Keeps what was picked (after the AI review) as a new template. */
  const keepAsTemplate = async (r: StartPicked, blocks: DocBlock[]) => {
    setTplAfter(null); setBusy("tpl");
    const b = defaultDocTemplate(kind, tpl.lang, r.theme);
    const res = await saveDocTemplate({ ...b, id: null, name: r.name || b.name, blocks, theme: r.theme, assets: r.assets, terms: { ...b.terms, ...(r.terms ?? {}) }, reference: r.reference });
    setBusy(null);
    if (res.error || !res.id) { setMsg({ kind: "err", text: res.error ?? "Could not save the template." }); return; }
    setMsg({ kind: "ok", text: `Saved as the template “${r.name || b.name}”.` });
    await listDocTemplates().then(setTemplates).catch(() => undefined);
    upd({ templateId: res.id, source: undefined });
  };
  const reset = () => { setAsk(null); upd({ blocks: JSON.parse(JSON.stringify(tpl.blocks)), theme: tpl.theme }); setMsg({ kind: "ok", text: "Back to the template. Your field values were kept." }); };

  if (templates === undefined || !inst) {
    return createPortal(<div className="dss-load"><span className="dss-spin" /><b>Opening the {kind}…</b></div>, document.body);
  }
  const saveLabel = save === "saving" ? "Saving…" : save === "saved" ? "All changes saved" : save === "error" ? (saveErr ?? "Not saved") : "Changes save by themselves";
  return (
    <>
      <DocBuilder
        mode="deal" kind={kind} lang={tpl.lang} title={title}
        theme={theme} onTheme={(t) => upd({ theme: t })}
        blocks={inst.blocks} onBlocks={(b: DocBlock[]) => upd({ blocks: b })}
        terms={tpl.terms}
        values={inst.values} onValues={(v) => upd({ values: v })}
        ctx={ctx} productIds={productIds} serviceIds={serviceIds}
        catalog={{ products: productIds.map((id, i) => ({ id, name: data.products[i]?.name ?? "Product" })), services: serviceIds.map((id, i) => ({ id, name: data.services[i]?.name ?? "Service" })) }}
        uploadImage={(f) => uploadDocImage(f, "deal")}
        assets={inst.assets ?? tpl.assets ?? []} onAssets={(a) => upd({ assets: a })}
        previewHtml={() => htmlOf("view")}
        head={(
          <div className="dss-head">
            <div className="dxb-seg dss-kind" role="tablist" aria-label="Document">
              <button type="button" className={kind === "proposal" ? "is-on" : ""} onClick={() => setKind("proposal")}>Proposal</button>
              <button type="button" className={kind === "contract" ? "is-on" : ""} onClick={() => setKind("contract")}>Contract</button>
            </div>
            <div className="dxb-title">
              <span className="dxb-eyebrow">{proposal.name}</span>
              <b>{data.client.name || "Client"}</b>
            </div>
            <div className="dss-tpl">
              <span><DsIco d="tpl" />Template</span>
              <Select size="sm" value={inst.source ? "source" : inst.templateId ?? "builtin"} onChange={(v) => { if (v !== "source") switchTemplate(v); }} aria-label="Template"
                options={[...(inst.source ? [{ value: "source", label: inst.source.name, hint: "picked" }] : []), ...ofKind.map((t) => ({ value: t.id, label: t.name, hint: t.sectors.length ? t.sectors.join(", ") : t.isDefault ? "default" : undefined })), ...(!ofKind.length || (!inst.templateId && !inst.source) ? [{ value: "builtin", label: "Our design", hint: "built-in" }] : [])]} />
              <button type="button" className="dxb-btn is-sm dss-from" onClick={() => setFrom(true)} title="Start from another template, a document made on a deal, or a file"><DsIco d="spark" />Start from…</button>
            </div>
          </div>
        )}
        actions={(
          <>
            {onLegacyDeck && kind === "proposal" && <button type="button" className="dxb-btn" onClick={onLegacyDeck} title="The old PowerPoint deck of this proposal"><DsIco d="deck" />PowerPoint</button>}
            <button type="button" className="dxb-btn" onClick={() => printDocHtml(htmlOf("print"))} title="Print, or Save as PDF from the print dialog"><DsIco d="print" />Print</button>
            <div className="dss-menu">
              <button type="button" className="dxb-btn is-primary" onClick={() => setMenu((m) => !m)} disabled={!!busy} aria-expanded={menu}>
                {busy && busy !== "tpl" ? <span className="dxb-spin" /> : <DsIco d="save" />}Export<DsIco d="chev" />
              </button>
              {menu && (
                <div className="dss-pop" role="menu" onMouseLeave={() => setMenu(false)}>
                  <button type="button" role="menuitem" onClick={() => keepFile("pdf")}><DsIco d="pdf" /><span><b>Save PDF to the deal</b><i>Goes with the handoff to the client's folders</i></span></button>
                  <button type="button" role="menuitem" onClick={() => keepFile("html")}><DsIco d="globe" /><span><b>Save web page to the deal</b><i>Interactive, opens in any browser</i></span></button>
                  <hr />
                  <button type="button" role="menuitem" onClick={() => download("pdf")}><DsIco d="down" /><span><b>Download PDF</b><i>A4, ready to send</i></span></button>
                  <button type="button" role="menuitem" onClick={() => download("html")}><DsIco d="down" /><span><b>Download web page</b><i>A single .html file</i></span></button>
                  <hr />
                  <button type="button" role="menuitem" onClick={() => { setMenu(false); setAsk("totemplate"); }}><DsIco d="tpl" /><span><b>{tpl.id && !fresh ? "Save layout to template" : "Save as a new template"}</b><i>Next {kind === "contract" ? "contracts" : "proposals"} start like this one</i></span></button>
                  <button type="button" role="menuitem" onClick={() => { setMenu(false); setAi(true); }}><DsIco d="spark" /><span><b>AI suggestions</b><i>Values of another client left in the text</i></span></button>
                  <button type="button" role="menuitem" onClick={() => { setMenu(false); setAsk("reset"); }}><DsIco d="undo" /><span><b>Back to the template</b><i>Drops this proposal's layout changes</i></span></button>
                </div>
              )}
            </div>
          </>
        )}
        status={(
          <>
            <span className={`dss-save is-${save}`}><i />{saveLabel}</span>
            {msg && <span className={`dxb-msg is-${msg.kind}`}>{msg.text}</span>}
            {busy === "pdf" || busy === "dl" ? <span className="dxb-msg">Making the PDF…</span> : null}
            {templates === null && <span className="dxb-msg">Run 28_proposal_html.sql to keep templates — this {kind} uses our built-in design.</span>}
          </>
        )}
        onClose={onClose}
      />
      {ask && createPortal(
        <div className="dxk-back" style={{ zIndex: 2147483000 }} onMouseDown={(e) => { if (e.target === e.currentTarget) setAsk(null); }}>
          <div className="dxc" role="alertdialog" aria-modal="true">
            <b>{ask === "reset" ? "Go back to the template?" : tpl.id && !fresh ? `Update “${tpl.name}”?` : "Save as a new template?"}</b>
            <p>{ask === "reset"
              ? "The sections and texts of this document go back to how the template has them. The values you typed for this deal stay."
              : tpl.id && !fresh ? "Every new document made from this template will start with this layout and these texts. Deal values stay as variables, so they keep filling in for each deal." : "A new template with this layout; deal values stay as variables."}</p>
            <div>
              <button type="button" className="dxb-btn" onClick={() => setAsk(null)}>Cancel</button>
              <button type="button" className="dxb-btn is-primary" onClick={ask === "reset" ? reset : toTemplate}>{ask === "reset" ? "Back to the template" : tpl.id && !fresh ? "Update template" : "Save template"}</button>
            </div>
          </div>
        </div>, document.body)}
      {from && (
        <StartFrom kind={kind} lang={tpl.lang} base={theme} trackingId={trackingId} excludeProposalId={proposal.id} offerTemplate
          templates={ofKind} onTemplate={(t) => { setFrom(false); switchTemplate(t.id); }}
          onPicked={startFrom} onClose={() => setFrom(false)} />
      )}
      {ai && (
        <AiReview blocks={inst.blocks} kind={kind} lang={tpl.lang} provider={theme.company}
          clientNames={[]}
          title={`Find values of another client left in this ${kind} and turn them into ${data.client.name || "this deal"}'s variables.`}
          onClose={() => { setAi(false); if (tplAfter) keepAsTemplate(tplAfter, inst.blocks); }}
          onApply={(blocks, summary) => { setAi(false); upd({ blocks }); setMsg({ kind: "ok", text: summary }); if (tplAfter) keepAsTemplate(tplAfter, blocks); }} />
      )}
    </>
  );
}
