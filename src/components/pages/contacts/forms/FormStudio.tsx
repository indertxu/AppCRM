/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Marketing › Forms › Build (2026-12-02) — the form studio.
 * Left: the steps, one open at a time (Start with AI or a ready-made form · Texts · Questions · Design · Your HTML).
 * Right: the page exactly as people will see it (computer / phone), with its background, pictures and HTML.
 * A click on a question in the page opens it in the Questions step.
 *
 * Pictures go to the public bucket `form-assets` (177_mk_form_assets.sql), at <tenant>/<form>/<file>.
 * AI: edge function proposal-ai, action "form_write" (mode "form": the whole form; mode "html": a block of HTML).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "../../../api/supabase";
import Select from "../../../framework/Select";
import SalesMultiFilter from "../../sales/sales/SalesMultiFilter";
import {
  FIELD_KINDS, FORM_TEMPLATES, KIND, ACCENTS, BG_PRESETS, FIELD_FILLS, FormView, FormPage, pageBackground, makeField, mapOptions, mapLabel, isLayout, hasOptions, newId,
  type FormField, type FieldType, type MkForm, type FormSettings, type Answer, type CustomDef,
} from "./formsKit";
import "./FormStudio.css";

const S = (d: ReactNode, w = 1.9) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const Ico = {
  spark: S(<><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /><path d="m6.5 6.5 2.5 2.5M15 15l2.5 2.5M17.5 6.5 15 9M9 15l-2.5 2.5" /></>),
  text: S(<><path d="M5 6h14M12 6v13M9 19h6" /></>),
  list: S(<><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" /></>),
  brush: S(<><path d="M18.4 2.6a2 2 0 0 1 2.9 2.9L12 14.8 9.2 12z" /><path d="M9 14.5c-2 0-3.5 1.5-3.5 3.5 0 1.2-.8 2-2 2 1 1 2.3 1.5 3.8 1.5 2.6 0 4.2-1.8 4.2-4.2" /></>),
  code: S(<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14" />),
  plus: S(<path d="M12 5v14M5 12h14" />, 2.2),
  x: S(<path d="M6 6l12 12M18 6L6 18" />, 2.2),
  chev: S(<path d="m6 9 6 6 6-6" />, 2.2),
  check: S(<path d="M5 12.5l4.5 4.5L19 7.5" />, 2.6),
  grip: <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="7" r="1.4" /><circle cx="15" cy="7" r="1.4" /><circle cx="9" cy="12" r="1.4" /><circle cx="15" cy="12" r="1.4" /><circle cx="9" cy="17" r="1.4" /><circle cx="15" cy="17" r="1.4" /></svg>,
  dup: S(<><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M4 16V6a2 2 0 0 1 2-2h10" /></>),
  trash: S(<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />),
  img: S(<><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" /></>),
  upload: S(<path d="M12 16V4M7 9l5-5 5 5M5 20h14" />),
  desk: S(<><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>),
  phone: S(<><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 18h2" /></>),
  crm: S(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /></>),
  link: S(<><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></>),
};

/* ───────────── pictures ───────────── */
async function uploadFormAsset(formId: string, file: File): Promise<{ url: string | null; error: string | null }> {
  if (!/^image\//.test(file.type)) return { url: null, error: "That isn't a picture." };
  if (file.size > 10 * 1024 * 1024) return { url: null, error: "Pictures up to 10 MB." };
  const { data: t } = await supabase.rpc("current_tenant");
  const tenant = (t as any) ?? "";
  if (!tenant) return { url: null, error: "Couldn't tell your company." };
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";
  const path = `${tenant}/${formId}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext}`;
  const { error } = await supabase.storage.from("form-assets").upload(path, file, { cacheControl: "31536000", upsert: false, contentType: file.type || undefined });
  if (error) return { url: null, error: /bucket|not found/i.test(error.message) ? "Pictures need 177_mk_form_assets.sql in Supabase." : error.message };
  return { url: supabase.storage.from("form-assets").getPublicUrl(path).data.publicUrl, error: null };
}

/** A picture: drop it, click to pick it, or paste a link. */
function ImageDrop({ formId, value, onChange, label, hint, tall = false, compact = false, toast }: { formId: string; value?: string; onChange: (url: string | undefined) => void; label: string; hint?: string; tall?: boolean; compact?: boolean; toast: (s: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [byLink, setByLink] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const take = async (file: File | undefined | null) => {
    if (!file) return;
    setBusy(true);
    const r = await uploadFormAsset(formId, file);
    setBusy(false);
    if (r.error || !r.url) { toast(r.error ?? "Couldn't upload it."); return; }
    onChange(r.url);
  };
  return (
    <div className={`fs-f ${compact ? "is-compact" : ""}`}>
      <span className="fs-f-l">{label}{hint && <em>{hint}</em>}
        {!value && <button type="button" className="fs-lnk" onClick={() => setByLink((v) => !v)} title={byLink ? "Upload a picture instead" : "Use a link to a picture"}>{byLink ? "Upload" : compact ? Ico.link : "Use a link"}</button>}
      </span>
      {value ? (
        <div className={`fs-img ${tall ? "is-tall" : ""}`} style={{ backgroundImage: `url("${value.replace(/"/g, "")}")` }}>
          <span className="fs-img-acts">
            <button type="button" onClick={() => pick.current?.click()} title="Change">{Ico.upload}</button>
            <button type="button" onClick={() => onChange(undefined)} title="Remove">{Ico.trash}</button>
          </span>
        </div>
      ) : byLink ? (
        <input className="fs-in" placeholder="https://…" onKeyDown={(e) => { if (e.key === "Enter") { const v = (e.target as HTMLInputElement).value.trim(); if (/^https?:\/\//i.test(v)) onChange(v); } }}
          onBlur={(e) => { const v = e.target.value.trim(); if (/^https?:\/\//i.test(v)) onChange(v); }} />
      ) : (
        <button type="button" className={`fs-drop ${over ? "is-over" : ""} ${tall ? "is-tall" : ""}`} onClick={() => pick.current?.click()} disabled={busy}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files?.[0]); }}>
          {busy ? <span className="fs-spin" /> : Ico.img}<b>{busy ? "Uploading…" : compact ? "Drop or click" : "Drop a picture here"}</b>{!compact && <em>or click to choose · JPG, PNG, WebP, SVG</em>}
        </button>
      )}
      <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }} />
    </div>
  );
}

/* ───────────── AI ───────────── */
type AiForm = { name?: string; title?: string; intro?: string; button?: string; thanks?: string; accent?: string; bg?: string; card?: string; font?: string; html_top?: string; fields?: any[] };
async function aiForm(body: Record<string, unknown>): Promise<{ data: any; error: string | null }> {
  try {
    const { data, error } = await supabase.functions.invoke("proposal-ai", { body: { action: "form_write", ...body } });
    if (error) {
      let msg = error.message;
      try { const j = await (error as any).context?.json?.(); if (j?.error === "no_key") return { data: null, error: "AI isn't set up yet: add the ANTHROPIC_API_KEY secret in Supabase." }; msg = j?.error ?? j?.message ?? msg; } catch { /* keep it */ }
      return { data: null, error: /not found|404|failed to send|fetch|unknown action|no texts/i.test(msg) ? "Form AI needs the latest proposal-ai function deployed." : msg };
    }
    if ((data as any)?.error) return { data: null, error: String((data as any).error) };
    return { data, error: null };
  } catch (e: any) { return { data: null, error: e?.message ?? "AI unavailable." }; }
}
/** What the AI wrote, made safe: known types, known destinations, one e-mail → contact. */
function cleanAiFields(raw: any[], allowed: Set<string>): FormField[] {
  const out: FormField[] = [];
  const used = new Set<string>();
  (Array.isArray(raw) ? raw : []).slice(0, 40).forEach((r) => {
    const type = String(r?.type ?? "") as FieldType;
    if (!KIND[type]) return;
    const f: FormField = { ...makeField(type), id: newId(), label: String(r.label ?? "").slice(0, 300) };
    if (r.help) f.help = String(r.help).slice(0, 300); else delete f.help;
    if (r.placeholder) f.placeholder = String(r.placeholder).slice(0, 120);
    f.required = !!r.required;
    if (hasOptions(type)) f.options = (Array.isArray(r.options) ? r.options : []).map((o: any) => String(o).slice(0, 120)).filter(Boolean).slice(0, 30);
    if (hasOptions(type) && !f.options?.length) f.options = ["Option 1", "Option 2"];
    const map = typeof r.map === "string" ? r.map : f.map ?? null;
    f.map = map && allowed.has(map) && (!used.has(map) || map === "contact.opt_in") ? map : null;
    if (f.map) used.add(f.map);
    if (r.half && !["consent", "single", "multi", "nps", "scale", "rating", "long_text", "heading", "text_block"].includes(type)) f.half = true; else delete f.half;
    if (type === "scale") { f.max = [5, 7, 10].includes(Number(r.max)) ? Number(r.max) : 5; }
    if ((type === "scale" || type === "nps") && r.minLabel) f.minLabel = String(r.minLabel).slice(0, 40);
    if ((type === "scale" || type === "nps") && r.maxLabel) f.maxLabel = String(r.maxLabel).slice(0, 40);
    if (type === "hidden") f.param = String(r.param ?? "utm_source").replace(/[^\w-]/g, "") || "utm_source";
    out.push(f);
  });
  return out;
}
const LANGS = [{ value: "es", label: "Spanish" }, { value: "en", label: "English" }, { value: "ca", label: "Catalan" }, { value: "pt", label: "Portuguese" }, { value: "fr", label: "French" }];

/** Scroll the steps column (only it — never the page around it) so `el` shows. */
function reveal(el: Element | null | undefined, block: "start" | "nearest" = "nearest") {
  const box = el?.closest(".fs-steps") as HTMLElement | null;
  if (!el || !box) return;
  const r = (el as HTMLElement).getBoundingClientRect(), b = box.getBoundingClientRect();
  let top: number | null = null;
  if (block === "start") top = box.scrollTop + r.top - b.top - 6;
  else if (r.top < b.top) top = box.scrollTop + r.top - b.top - 6;
  else if (r.bottom > b.bottom) top = box.scrollTop + Math.min(r.bottom - b.bottom + 12, r.top - b.top - 6);
  if (top != null) box.scrollTo({ top, behavior: "smooth" });
}

/* ───────────── the studio ───────────── */
type StepK = "start" | "texts" | "questions" | "design" | "html";
export default function FormStudio({ f, setF, setSettings, ct, co, toast }: {
  f: MkForm; setF: (u: (x: MkForm) => MkForm) => void; setSettings: (p: Partial<FormSettings>) => void; ct: CustomDef[]; co: CustomDef[]; toast: (s: string) => void;
}) {
  const [step, setStep] = useState<StepK | null>(() => (f.fields.length ? "questions" : "start"));
  const [sel, setSel] = useState<string | null>(null);
  const [vals, setVals] = useState<Record<string, Answer>>({});
  const [dev, setDev] = useState<"desktop" | "mobile">("desktop");
  const s = f.settings;
  const nq = f.fields.filter((x) => !isLayout(x.type)).length;
  const order: StepK[] = ["start", "texts", "questions", "design", "html"];
  const next = (k: StepK) => setStep(order[order.indexOf(k) + 1] ?? null);
  const pickQ = (id: string) => { setStep("questions"); setSel(id); window.setTimeout(() => reveal(document.querySelector(`[data-qrow="${id}"]`)), 80); };
  const bgName = s.bg_image ? "Your picture" : s.bg === "color" ? "Your colour" : BG_PRESETS.find((p) => p.key === (s.bg || "soft"))?.label ?? "Soft";
  const htmlN = [s.html_top, s.html_bottom].filter((x) => x?.trim()).length;

  return (
    <div className="fs">
      <aside className="fs-side">
        <div className="fs-steps">
          <Step n={1} k="start" open={step} setOpen={setStep} ico={Ico.spark} title="Start" sum={nq ? `${nq} question${nq === 1 ? "" : "s"} ready` : "Describe it and let AI build it, or pick a ready-made form"}>
            <StartStep f={f} setF={setF} ct={ct} co={co} toast={toast} onDone={() => setStep("questions")} />
          </Step>
          <Step n={2} k="texts" open={step} setOpen={setStep} ico={Ico.text} title="Texts" sum={s.title || f.name || "Title, introduction, button, thank-you"} onNext={() => next("texts")}>
            <label className="fs-f"><span className="fs-f-l">Title</span><input className="fs-in" value={s.title ?? ""} onChange={(e) => setSettings({ title: e.target.value })} placeholder={f.name} /></label>
            <label className="fs-f"><span className="fs-f-l">Introduction <em>optional</em></span><textarea className="fs-in" rows={3} value={s.intro ?? ""} onChange={(e) => setSettings({ intro: e.target.value })} placeholder="What it's for, how long it takes…" /></label>
            <div className="fs-two">
              <label className="fs-f"><span className="fs-f-l">Button</span><input className="fs-in" value={s.button ?? ""} onChange={(e) => setSettings({ button: e.target.value })} placeholder="Send" /></label>
              <label className="fs-f"><span className="fs-f-l">After sending, go to <em>optional</em></span><input className="fs-in" value={s.redirect ?? ""} onChange={(e) => setSettings({ redirect: e.target.value })} placeholder="https://…" /></label>
            </div>
            <label className="fs-f"><span className="fs-f-l">Thank-you message</span><textarea className="fs-in" rows={2} value={s.thanks ?? ""} onChange={(e) => setSettings({ thanks: e.target.value })} placeholder="Thank you — we got your answers." /></label>
          </Step>
          <Step n={3} k="questions" open={step} setOpen={setStep} ico={Ico.list} title="Questions" sum={nq ? `${nq} question${nq === 1 ? "" : "s"}${f.fields.some((x) => x.required) ? ` · ${f.fields.filter((x) => x.required).length} required` : ""}` : "None yet"} onNext={() => next("questions")}>
            <QuestionsStep f={f} setF={setF} ct={ct} co={co} sel={sel} setSel={setSel} />
          </Step>
          <Step n={4} k="design" open={step} setOpen={setStep} ico={Ico.brush} title="Design" sum={`${bgName} · ${s.card === "glass" ? "glass card" : s.card === "plain" ? "no card" : "card"}${s.cover ? " · header picture" : ""}${s.footer_img ? " · footer picture" : ""}`} onNext={() => next("design")}>
            <DesignStep f={f} setSettings={setSettings} toast={toast} />
          </Step>
          <Step n={5} k="html" open={step} setOpen={setStep} ico={Ico.code} title="Your HTML" sum={htmlN ? `${htmlN} block${htmlN === 1 ? "" : "s"} of your own` : "Optional: your own HTML above or below the form"} onNext={() => setStep(null)} nextLabel="Done">
            <HtmlStep f={f} setSettings={setSettings} toast={toast} />
          </Step>
        </div>
      </aside>

      <section className="fs-prev">
        <div className="fs-prev-bar">
          <span className="fs-prev-t"><i />Live preview</span>
          <span className="fs-grow" />
          <div className="fs-seg" role="group" aria-label="Device">
            <button type="button" className={dev === "desktop" ? "is-on" : ""} onClick={() => setDev("desktop")} title="Computer">{Ico.desk}</button>
            <button type="button" className={dev === "mobile" ? "is-on" : ""} onClick={() => setDev("mobile")} title="Phone">{Ico.phone}</button>
          </div>
        </div>
        <div className={`fs-stage is-${dev}`}>
          <div className="fs-screen">
            <FormPage settings={s} frame mobile={dev === "mobile"}>
              <FormView form={f} values={vals} onChange={(id, v) => setVals((x) => ({ ...x, [id]: v }))} preview selected={sel} onSelect={pickQ} width={dev} />
            </FormPage>
          </div>
        </div>
      </section>
    </div>
  );
}

function Step({ n, k, open, setOpen, ico, title, sum, children, onNext, nextLabel = "Next" }: {
  n: number; k: StepK; open: StepK | null; setOpen: (k: StepK | null) => void; ico: ReactNode; title: string; sum: string; children: ReactNode; onNext?: () => void; nextLabel?: string;
}) {
  const on = open === k;
  const box = useRef<HTMLElement>(null);
  useEffect(() => { if (on) window.setTimeout(() => reveal(box.current, "start"), 40); }, [on]);
  return (
    <section ref={box} className={`fs-step ${on ? "is-open" : ""}`}>
      <button type="button" className="fs-step-h" onClick={() => setOpen(on ? null : k)} aria-expanded={on}>
        <span className="fs-step-n">{on ? ico : n}</span>
        <span className="fs-step-t"><b>{title}</b>{!on && <em>{sum}</em>}</span>
        <i className="fs-step-c">{Ico.chev}</i>
      </button>
      {on && (
        <div className="fs-step-b">
          {children}
          {onNext && <div className="fs-step-f"><button type="button" className="fs-next" onClick={onNext}>{nextLabel}{nextLabel === "Done" ? Ico.check : Ico.chev}</button></div>}
        </div>
      )}
    </section>
  );
}

/* ---------- 1 · Start ---------- */
function StartStep({ f, setF, ct, co, toast, onDone }: { f: MkForm; setF: (u: (x: MkForm) => MkForm) => void; ct: CustomDef[]; co: CustomDef[]; toast: (s: string) => void; onDone: () => void }) {
  const [brief, setBrief] = useState("");
  const [lang, setLang] = useState(() => { try { return localStorage.getItem("mk-form-ai-lang") || "es"; } catch { return "es"; } });
  const [design, setDesign] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const nq = f.fields.length;
  const allowed = useMemo(() => new Set(mapOptions(ct, co).map((o) => o.value).filter(Boolean)), [ct, co]);
  const run = async () => {
    if (!brief.trim()) { setErr("Say in a line or two what the form is for."); return; }
    setBusy(true); setErr(null);
    try { localStorage.setItem("mk-form-ai-lang", lang); } catch { /* */ }
    const { data: org } = await supabase.from("tenants").select("name").limit(1).maybeSingle();
    const r = await aiForm({
      mode: "form", brief, lang, design, company: (org as any)?.name ?? "",
      maps: mapOptions(ct, co).filter((o) => o.value).map((o) => `${o.value} = ${o.group} · ${o.label}`),
      types: FIELD_KINDS.map((k) => `${k.type} = ${k.label}: ${k.hint}`),
      presets: BG_PRESETS.map((p) => p.key),
      current: nq ? f.fields.map((x) => `${x.type}: ${x.label}`).join("\n") : "",
    });
    setBusy(false);
    if (r.error) { setErr(r.error); return; }
    const a: AiForm = r.data?.form ?? {};
    const fields = cleanAiFields(a.fields ?? [], allowed);
    if (!fields.length) { setErr("The AI didn't give any questions — try a clearer description."); return; }
    setF((x) => ({
      ...x,
      name: x.name === "Untitled form" && a.name ? a.name.slice(0, 120) : x.name,
      fields,
      settings: {
        ...x.settings,
        ...(a.title ? { title: a.title.slice(0, 200) } : {}), ...(a.intro ? { intro: a.intro.slice(0, 1200) } : {}),
        ...(a.button ? { button: a.button.slice(0, 40) } : {}), ...(a.thanks ? { thanks: a.thanks.slice(0, 600) } : {}),
        ...(design && a.accent && /^#[0-9a-f]{6}$/i.test(a.accent) ? { accent: a.accent } : {}),
        ...(design && a.bg && BG_PRESETS.some((p) => p.key === a.bg) ? { bg: a.bg, bg_image: undefined } : {}),
        ...(design && (a.card === "card" || a.card === "glass" || a.card === "plain") ? { card: a.card } : {}),
        ...(design && (a.font === "modern" || a.font === "classic" || a.font === "rounded") ? { font: a.font } : {}),
      },
    }));
    toast(`AI built ${fields.length} questions — change anything you like`);
    onDone();
  };
  const useTpl = (key: string) => {
    const t = FORM_TEMPLATES.find((x) => x.key === key); if (!t) return;
    setF((x) => ({ ...x, fields: t.fields(), settings: { ...x.settings, ...t.settings } }));
    onDone();
  };
  return (
    <>
      <div className="fs-ai">
        <div className="fs-ai-h">{Ico.spark}<b>Describe it — AI builds it</b></div>
        <textarea className="fs-in" rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} disabled={busy}
          placeholder="e.g. Sign-ups for our 30-minute webinar on month-end close for CFOs: name, company, role, size, how they close today, and consent." />
        <div className="fs-ai-row">
          <Select size="sm" value={lang} onChange={setLang} options={LANGS} aria-label="Language" />
          <button type="button" role="switch" aria-checked={design} className={`fs-chk ${design ? "is-on" : ""}`} onClick={() => setDesign((v) => !v)}><i>{design && Ico.check}</i>Also pick colours & background</button>
          <span className="fs-grow" />
          <button type="button" className="fs-go" onClick={() => void run()} disabled={busy}>{busy ? <><span className="fs-spin" />Building…</> : <>{Ico.spark}{nq ? "Rebuild" : "Build it"}</>}</button>
        </div>
        {nq > 0 && !busy && <p className="fs-note">Rebuilding replaces the {nq} question{nq === 1 ? "" : "s"} you have now.</p>}
        {err && <p className="fs-err">{err}</p>}
      </div>
      <div className="fs-or"><span>or start from a ready-made form</span></div>
      <div className="fs-tpls">
        {FORM_TEMPLATES.filter((t) => t.key !== "blank").map((t) => (
          <button key={t.key} type="button" className={`fs-tpl is-${t.tone}`} onClick={() => useTpl(t.key)}><b>{t.name}</b><em>{t.hint}</em></button>
        ))}
      </div>
    </>
  );
}

/* ---------- 3 · Questions ---------- */
function QuestionsStep({ f, setF, ct, co, sel, setSel }: { f: MkForm; setF: (u: (x: MkForm) => MkForm) => void; ct: CustomDef[]; co: CustomDef[]; sel: string | null; setSel: (id: string | null) => void }) {
  const [adding, setAdding] = useState(false);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const fields = f.fields;
  const setFields = (fs: FormField[]) => setF((x) => ({ ...x, fields: fs }));
  const upd = (id: string, p: Partial<FormField>) => setFields(fields.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const add = (type: FieldType) => {
    const nf = makeField(type);
    if (nf.map && fields.some((x) => x.map === nf.map) && nf.map !== "contact.opt_in") nf.map = null;
    const i = sel ? fields.findIndex((x) => x.id === sel) + 1 : fields.length;
    const nx = [...fields]; nx.splice(Math.max(0, Math.min(i, fields.length)), 0, nf);
    setFields(nx); setSel(nf.id); setAdding(false);
    window.setTimeout(() => reveal(document.querySelector(`[data-qrow="${nf.id}"]`)), 80);
  };
  const move = (from: number, to: number) => {
    if (from === to || from + 1 === to) return;
    const nx = [...fields]; const [it] = nx.splice(from, 1); nx.splice(to > from ? to - 1 : to, 0, it); setFields(nx);
  };
  const remove = (id: string) => { const i = fields.findIndex((x) => x.id === id); setFields(fields.filter((x) => x.id !== id)); if (sel === id) setSel(fields[i + 1]?.id ?? fields[i - 1]?.id ?? null); };
  const dup = (id: string) => { const i = fields.findIndex((x) => x.id === id); const c = { ...fields[i], id: newId(), map: fields[i].map === "contact.email" ? null : fields[i].map }; const nx = [...fields]; nx.splice(i + 1, 0, c); setFields(nx); setSel(c.id); };
  const groups = useMemo(() => [...new Set(FIELD_KINDS.map((k) => k.group))], []);
  return (
    <div className="fs-qs">
      {!fields.length && <p className="fs-empty">No questions yet — add the first one, or go back to Start and let AI build them.</p>}
      <div className="fs-ql" onDragOver={(e) => { if (drag) e.preventDefault(); }}>
        {fields.map((q, i) => {
          const k = KIND[q.type];
          const open = sel === q.id;
          return (
            <div key={q.id} data-qrow={q.id} className={`fs-q ${open ? "is-open" : ""} ${drag === q.id ? "is-drag" : ""} ${over === i ? "is-over" : ""}`}
              onDragOver={(e) => { if (!drag) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); setOver(e.clientY < r.top + r.height / 2 ? i : i + 1); }}
              onDrop={(e) => { e.preventDefault(); const from = fields.findIndex((x) => x.id === drag); if (from >= 0 && over != null) move(from, over); setDrag(null); setOver(null); }}>
              <div className="fs-q-row" onClick={() => setSel(open ? null : q.id)}>
                <span className="fs-q-grip" draggable title="Drag to move" onClick={(e) => e.stopPropagation()}
                  onDragStart={(e) => { setDrag(q.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", q.id); }}
                  onDragEnd={() => { setDrag(null); setOver(null); }}>{Ico.grip}</span>
                <i className="fs-q-ico">{k?.icon}</i>
                <span className="fs-q-t">
                  <b>{q.label || <em>Untitled {k?.label.toLowerCase()}</em>}{q.required && <sup>*</sup>}</b>
                  <small>{k?.label}{q.map ? <> · <span className="fs-q-map">{Ico.crm}{mapLabel(q.map, ct, co)}</span></> : null}</small>
                </span>
                <span className="fs-q-acts" onClick={(e) => e.stopPropagation()}>
                  <button type="button" onClick={() => dup(q.id)} title="Duplicate">{Ico.dup}</button>
                  <button type="button" onClick={() => remove(q.id)} title="Delete" className="is-del">{Ico.trash}</button>
                </span>
                <i className="fs-q-c">{Ico.chev}</i>
              </div>
              {open && (
                <div className="fs-q-ed">
                  <FieldInspector key={q.id} q={q} all={fields} ct={ct} co={co} onPatch={(p) => upd(q.id, p)}
                    onType={(t) => upd(q.id, { type: t, ...(hasOptions(t) && !q.options?.length ? { options: ["Option 1", "Option 2"] } : {}) })} />
                </div>
              )}
            </div>
          );
        })}
        {over === fields.length && drag && <i className="fs-q-endline" />}
      </div>
      {adding ? (
        <div className="fs-pal">
          <div className="fs-pal-h"><b>Add a question</b><button type="button" onClick={() => setAdding(false)} aria-label="Close">{Ico.x}</button></div>
          {groups.map((g) => (
            <div key={g} className="fs-pal-g">
              <h5>{g}</h5>
              <div className="fs-pal-l">
                {FIELD_KINDS.filter((k) => k.group === g).map((k) => (
                  <button key={k.type} type="button" onClick={() => add(k.type)} title={k.hint}><i>{k.icon}</i><span>{k.label}</span></button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <button type="button" className="fs-add" onClick={() => setAdding(true)}>{Ico.plus}Add a question</button>
      )}
    </div>
  );
}

/* ---------- 4 · Design ---------- */
function DesignStep({ f, setSettings, toast }: { f: MkForm; setSettings: (p: Partial<FormSettings>) => void; toast: (s: string) => void }) {
  const s = f.settings;
  const acc = s.accent || ACCENTS[0];
  const cur = s.bg_image ? "image" : s.bg === "color" ? "color" : s.bg || "soft";
  return (
    <>
      <h6 className="fs-sub">Page</h6>
      <div className="fs-f">
        <div className="fs-bgs" style={{ ["--fv-accent" as string]: acc } as React.CSSProperties}>
          {BG_PRESETS.map((p) => (
            <button key={p.key} type="button" className={`fs-bg ${cur === p.key ? "is-on" : ""}`} onClick={() => setSettings({ bg: p.key, bg_image: undefined })} title={p.label}>
              <span style={{ background: p.css }} /><em>{p.label}</em>
            </button>
          ))}
          <label className={`fs-bg ${cur === "color" ? "is-on" : ""}`} title="Any colour">
            <span style={{ background: s.bg_color || "#e9f5ee" }}><input type="color" value={s.bg_color || "#e9f5ee"} onChange={(e) => setSettings({ bg: "color", bg_color: e.target.value, bg_image: undefined })} /></span><em>Colour</em>
          </label>
        </div>
      </div>
      <ImageDrop formId={f.id} value={s.bg_image} onChange={(u) => setSettings({ bg_image: u })} label="Background picture" hint="optional · covers the page" toast={toast} />
      {s.bg_image && (
        <label className="fs-f"><span className="fs-f-l">Veil over the picture <em>{s.bg_dim ?? 0}%</em></span>
          <input type="range" min={0} max={70} step={5} value={s.bg_dim ?? 0} onChange={(e) => setSettings({ bg_dim: Number(e.target.value) })} className="fs-range" />
        </label>
      )}
      <h6 className="fs-sub">Form</h6>
      <div className="fs-rows">
        <div className="fs-row"><span>Colour</span>
          <div className="fs-sw">
            {ACCENTS.map((c) => <button key={c} type="button" className={acc === c ? "is-on" : ""} style={{ background: c }} onClick={() => setSettings({ accent: c })} aria-label={c} />)}
            <label className="fs-sw-c" title="Any colour"><input type="color" value={/^#[0-9a-f]{6}$/i.test(acc) ? acc : "#0f8a5f"} onChange={(e) => setSettings({ accent: e.target.value })} /><span style={{ background: acc }} /></label>
          </div>
        </div>
        <Seg label="Card" value={s.card || "card"} onChange={(v) => setSettings({ card: v as FormSettings["card"] })} opts={[["card", "White"], ["glass", "Glass"], ["plain", "None"]]} />
        <Seg label="Font" value={s.font || "modern"} onChange={(v) => setSettings({ font: v as FormSettings["font"] })} opts={[["modern", "Modern"], ["classic", "Classic"], ["rounded", "Round"]]} />
        <Seg label="Width" value={s.width || "narrow"} onChange={(v) => setSettings({ width: v as FormSettings["width"] })} opts={[["narrow", "Narrow"], ["wide", "Wide"]]} />
      </div>
      <h6 className="fs-sub">Answer boxes</h6>
      <div className="fs-rows">
        <div className="fs-row"><span>Fill</span>
          <div className="fs-fills" style={{ ["--fv-accent" as string]: acc } as React.CSSProperties}>
            {FIELD_FILLS.map((x) => (
              <button key={x.key} type="button" className={(s.field_bg || "white") === x.key ? "is-on" : ""} onClick={() => setSettings({ field_bg: x.key })} title={x.label}>
                <span style={{ background: x.css }} /><em>{x.label}</em>
              </button>
            ))}
            <label className={/^#/.test(s.field_bg ?? "") ? "is-on" : ""} title="Any colour">
              <span style={{ background: /^#/.test(s.field_bg ?? "") ? s.field_bg : "conic-gradient(#f43f5e, #f59e0b, #84cc16, #06b6d4, #6366f1, #d946ef, #f43f5e)" }}>
                <input type="color" value={/^#[0-9a-f]{6}$/i.test(s.field_bg ?? "") ? s.field_bg : "#ffffff"} onChange={(e) => setSettings({ field_bg: e.target.value })} />
              </span><em>Colour</em>
            </label>
          </div>
        </div>
        <Seg label="Border" value={s.field_border || "line"} onChange={(v) => setSettings({ field_border: v as FormSettings["field_border"] })} opts={[["line", "Line"], ["none", "None"]]} />
        <Seg label="Corners" value={s.field_radius || (s.font === "rounded" ? "pill" : "soft")} onChange={(v) => setSettings({ field_radius: v as FormSettings["field_radius"] })} opts={[["square", "Square"], ["soft", "Soft"], ["pill", "Round"]]} />
      </div>
      <h6 className="fs-sub">Pictures</h6>
      <div className="fs-pics">
        <ImageDrop compact formId={f.id} value={s.cover} onChange={(u) => setSettings({ cover: u })} label="Header" toast={toast} />
        <ImageDrop compact formId={f.id} value={s.footer_img} onChange={(u) => setSettings({ footer_img: u })} label="Footer" toast={toast} />
        <ImageDrop compact formId={f.id} value={s.logo} onChange={(u) => setSettings({ logo: u })} label="Logo" toast={toast} />
      </div>
    </>
  );
}
function Seg({ label, value, onChange, opts }: { label: string; value: string; onChange: (v: string) => void; opts: [string, string][] }) {
  return (
    <div className="fs-row"><span>{label}</span>
      <div className="fs-seg is-fill">{opts.map(([k, l]) => <button key={k} type="button" className={value === k ? "is-on" : ""} onClick={() => onChange(k)}>{l}</button>)}</div>
    </div>
  );
}

/* ---------- 5 · Your HTML ---------- */
function HtmlStep({ f, setSettings, toast }: { f: MkForm; setSettings: (p: Partial<FormSettings>) => void; toast: (s: string) => void }) {
  return (
    <>
      <p className="fs-note is-top">Paste your own HTML (with its &lt;style&gt;) to make the page yours: a hero, a video, an agenda, speakers, logos… It runs in a sealed frame, so it can't break the form or reach your data.</p>
      <HtmlBox f={f} k="html_top" label="Above the form" setSettings={setSettings} toast={toast} />
      <HtmlBox f={f} k="html_bottom" label="Below the form" setSettings={setSettings} toast={toast} />
    </>
  );
}
function HtmlBox({ f, k, label, setSettings, toast }: { f: MkForm; k: "html_top" | "html_bottom"; label: string; setSettings: (p: Partial<FormSettings>) => void; toast: (s: string) => void }) {
  const v = f.settings[k] ?? "";
  const [ask, setAsk] = useState(false);
  const [brief, setBrief] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!brief.trim()) return;
    setBusy(true);
    const r = await aiForm({ mode: "html", where: k === "html_top" ? "top" : "bottom", brief, current: v, accent: f.settings.accent || ACCENTS[0], title: f.settings.title || f.name, intro: f.settings.intro ?? "", dark: pageBackground(f.settings).dark });
    setBusy(false);
    if (r.error) { toast(r.error); return; }
    const html = String(r.data?.html ?? "").trim();
    if (!html) { toast("The AI gave no HTML — try again."); return; }
    setSettings({ [k]: html } as Partial<FormSettings>); setAsk(false); setBrief("");
  };
  return (
    <div className="fs-f">
      <span className="fs-f-l">{label}
        <button type="button" className="fs-lnk" onClick={() => setAsk((x) => !x)}>{Ico.spark}{v ? "Change it with AI" : "Write it with AI"}</button>
        {v && <button type="button" className="fs-lnk is-del" onClick={() => setSettings({ [k]: undefined } as Partial<FormSettings>)}>Remove</button>}
      </span>
      {ask && (
        <div className="fs-ai is-mini">
          <textarea className="fs-in" rows={2} value={brief} onChange={(e) => setBrief(e.target.value)} disabled={busy}
            placeholder={k === "html_top" ? "e.g. A hero with the event date (12 March, 10:00), three things they'll learn and the speaker" : "e.g. Our three client logos as text, a short FAQ and the address"} />
          <button type="button" className="fs-go" onClick={() => void run()} disabled={busy || !brief.trim()}>{busy ? <><span className="fs-spin" />Writing…</> : <>{Ico.spark}Write</>}</button>
        </div>
      )}
      <textarea className="fs-in fs-code" rows={v ? 8 : 4} spellCheck={false} value={v} onChange={(e) => setSettings({ [k]: e.target.value || undefined } as Partial<FormSettings>)}
        placeholder={'<section style="text-align:center">\n  <h2>Join us on 12 March</h2>\n  <p>…</p>\n</section>'} />
    </div>
  );
}

/* ---------- one question (moved from the old builder's right panel) ---------- */
function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} className={`mf-tog ${on ? "is-on" : ""}`} onClick={() => onChange(!on)}>
      <span><b>{label}</b>{hint && <em>{hint}</em>}</span><i><i /></i>
    </button>
  );
}
export function FieldInspector({ q, all, ct, co, onPatch, onType }: { q: FormField; all: FormField[]; ct: CustomDef[]; co: CustomDef[]; onPatch: (p: Partial<FormField>) => void; onType: (t: FieldType) => void }) {
  const k = KIND[q.type];
  const layout = isLayout(q.type);
  const textish = ["short_text", "long_text", "email", "phone", "number", "url", "dropdown", "country"].includes(q.type);
  const mapOpts = mapOptions(ct, co).filter((o) => !o.value || o.value === q.map || !all.some((x) => x.id !== q.id && x.map === o.value && o.value !== "contact.opt_in"));
  const swaps = FIELD_KINDS.filter((x) => x.group === k.group || (hasOptions(q.type) && hasOptions(x.type)));
  const [bulk, setBulk] = useState(false);
  return (
    <div className="mf-in">
      {swaps.length > 1 && (
        <div className="mf-f"><span>Type</span>
          <SalesMultiFilter single values={[q.type]} onChange={(v) => v[0] && onType(v[0] as FieldType)} placeholder="Type" searchFrom={99} options={swaps.map((x) => ({ value: x.type, label: x.label }))} />
        </div>
      )}
      <label className="mf-f"><span>{layout ? (q.type === "heading" ? "Title" : "Text") : q.type === "consent" ? "What they agree to" : "Question"}</span>
        <textarea rows={q.type === "text_block" || q.type === "consent" ? 3 : 2} value={q.label} onChange={(e) => onPatch({ label: e.target.value })} placeholder={layout ? "" : "Ask something…"} autoFocus={!q.label} />
      </label>
      {!layout && q.type !== "hidden" && <label className="mf-f"><span>Help text <em>optional</em></span><input value={q.help ?? ""} onChange={(e) => onPatch({ help: e.target.value })} placeholder="A short hint under the question" /></label>}
      {textish && q.type !== "country" && q.type !== "dropdown" && <label className="mf-f"><span>Placeholder <em>optional</em></span><input value={q.placeholder ?? ""} onChange={(e) => onPatch({ placeholder: e.target.value })} placeholder="Shown inside the empty box" /></label>}
      {q.type === "hidden" && <label className="mf-f"><span>Read from the link</span><input value={q.param ?? ""} onChange={(e) => onPatch({ param: e.target.value.replace(/[^\w-]/g, "") })} placeholder="utm_source" /><small>…/f/link<b>?{q.param || "utm_source"}=linkedin</b> saves “linkedin”.</small></label>}

      {hasOptions(q.type) && (
        <div className="mf-f"><span>Options <button type="button" className="mf-lnk" onClick={() => setBulk((b) => !b)}>{bulk ? "One by one" : "Paste a list"}</button></span>
          {bulk ? (
            <textarea rows={6} value={(q.options ?? []).join("\n")} onChange={(e) => onPatch({ options: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })} placeholder="One option per line" />
          ) : (
            <div className="mf-opts">
              {(q.options ?? []).map((o, i) => (
                <div key={i} className="mf-opt">
                  <i className={q.type === "multi" ? "is-box" : "is-dot"} />
                  <input value={o} onChange={(e) => { const n = [...(q.options ?? [])]; n[i] = e.target.value; onPatch({ options: n }); }}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const n = [...(q.options ?? [])]; n.splice(i + 1, 0, ""); onPatch({ options: n }); window.setTimeout(() => (e.currentTarget.closest(".mf-opts")?.querySelectorAll("input")[i + 1] as HTMLInputElement | undefined)?.focus(), 20); } }} />
                  <button type="button" onClick={() => onPatch({ options: (q.options ?? []).filter((_, j) => j !== i) })} aria-label="Remove option">{Ico.x}</button>
                </div>
              ))}
              <button type="button" className="mf-opt-add" onClick={() => onPatch({ options: [...(q.options ?? []), `Option ${(q.options?.length ?? 0) + 1}`] })}>{Ico.plus}Add option</button>
            </div>
          )}
        </div>
      )}
      {q.type === "scale" && (
        <div className="mf-f"><span>From 1 to</span>
          <div className="fs-seg is-fill">{[5, 7, 10].map((n) => <button type="button" key={n} className={(q.max || 5) === n ? "is-on" : ""} onClick={() => onPatch({ max: n })}>{n}</button>)}</div>
        </div>
      )}
      {(q.type === "scale" || q.type === "nps") && (
        <div className="mf-two">
          <label className="mf-f"><span>Low end</span><input value={q.minLabel ?? ""} onChange={(e) => onPatch({ minLabel: e.target.value })} placeholder="Not at all" /></label>
          <label className="mf-f"><span>High end</span><input value={q.maxLabel ?? ""} onChange={(e) => onPatch({ maxLabel: e.target.value })} placeholder="Very" /></label>
        </div>
      )}
      {!layout && (
        <div className="mf-in-sec">
          <h5>{Ico.crm}Save the answer to</h5>
          <SalesMultiFilter single values={[q.map ?? ""]} onChange={(v) => onPatch({ map: v[0] || null })} placeholder="Keep in the response only" searchFrom={8} options={mapOpts} />
          <small>{q.map === "contact.email" ? "This is how the person is found in your contacts — new e-mails create a contact."
            : q.map === "company.name" ? "Found by name (or website); a new name creates the company and links the person to it."
            : q.map === "contact.opt_in" ? "Ticked: the contact can receive your marketing e-mails. Not ticked on a new contact: kept out of them."
            : q.map ? "Filled in on the contact or company the answer belongs to." : "Every answer is always kept with the response, wherever else it goes."}</small>
        </div>
      )}
      {!layout && q.type !== "hidden" && (
        <div className="mf-in-sec">
          <Toggle on={!!q.required} onChange={(v) => onPatch({ required: v })} label="Must be answered" />
          {!["consent", "single", "multi", "nps", "scale", "rating", "long_text"].includes(q.type) && <Toggle on={!!q.half} onChange={(v) => onPatch({ half: v })} label="Half width" hint="Two of these sit side by side" />}
        </div>
      )}
    </div>
  );
}

/** A small swatch of a form's page (the list uses it). */
export function FormThumb({ s }: { s: FormSettings }) {
  const preset = BG_PRESETS.find((p) => p.key === (s.bg || "soft")) ?? BG_PRESETS[0];
  const bg = s.bg_image ? `url("${s.bg_image.replace(/"/g, "")}") center / cover` : s.bg === "color" && s.bg_color ? s.bg_color : preset.css;
  return (
    <span className="fs-thumb" style={{ ["--fv-accent" as string]: s.accent || ACCENTS[0], background: bg } as React.CSSProperties} aria-hidden="true">
      <i><b /><b /><b /><em /></i>
    </span>
  );
}
