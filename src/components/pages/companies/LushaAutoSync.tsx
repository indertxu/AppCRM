/* =====================================================================
   Lusha AutoSync (SQL 181, edge function lusha: sync_run / sync_apply / cron).
   Our own version of Lusha's "CRM AutoSync" (which only works with Salesforce and HubSpot):
   workflows check your contacts against Lusha now and then and keep what changed — a new job
   title, a new company, LinkedIn, city, country, and e-mails / phones if the workflow reveals
   them. Nothing is written to a contact until you apply it here.
     Review     every change waiting, by person: tick, Apply or Dismiss
     Workflows  who to check, what to compare, how often, how many per run · Run now
     History    every run: checked, found, changes, credits
   ===================================================================== */
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../api/supabase";
import { lushaStatus, lushaSyncApply, lushaSyncRun, type LushaCredits, type LushaSyncChange, type LushaSyncRule, type LushaSyncRun, type LushaSyncScope } from "../../api/lusha";
import { pagedAll } from "./companiesApi";
import { countryLabel } from "../contacts/contactProfile";
import Select from "../../framework/Select";
import { LushaMark } from "./LushaEnrich";
import "./LushaAutoSync.css";

const FIELD_L: Record<string, string> = { position: "Job title", company: "Company", linkedin: "LinkedIn", city: "City", country: "Country", email: "E-mail", phone: "Mobile", landline: "Telephone" };
const COMPARE = ["position", "company", "linkedin", "city", "country"] as const;
const SCOPE_L: Record<LushaSyncScope, string> = { open_deals: "People on open deals", clients: "Your clients' people", list: "A marketing list", all: "Every contact" };
const CAD_L = { weekly: "Every week", monthly: "Every month", manual: "Only when I run it" } as const;
const fmtN = (n: number) => n.toLocaleString("en-GB");
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const show = (field: string, v: string | null) => (!v ? "" : field === "country" ? countryLabel(v) : v);
const emptyRule = (): Partial<LushaSyncRule> => ({ name: "Keep deal contacts up to date", active: true, scope: "open_deals", list_id: null, fields: [...COMPARE], reveal: [], stale_days: 90, max_per_run: 100, cadence: "weekly" });

const Ic = ({ d, s = 16 }: { d: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const D = {
  check: "M20 6L9 17l-5-5", x: "M18 6L6 18M6 6l12 12", play: "M7 5v14l11-7z", plus: "M12 5v14M5 12h14", sync: "M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M3 21v-5h5",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13", arrow: "M5 12h14M13 6l6 6-6 6",
};

export default function LushaAutoSync({ onClose, onApplied }: { onClose: () => void; onApplied?: () => void }) {
  const [tab, setTab] = useState<"review" | "workflows" | "history">("review");
  const [rules, setRules] = useState<LushaSyncRule[]>([]);
  const [runs, setRuns] = useState<LushaSyncRun[]>([]);
  const [changes, setChanges] = useState<LushaSyncChange[]>([]);
  const [people, setPeople] = useState<Map<string, { name: string; email: string }>>(new Map());
  const [lists, setLists] = useState<{ id: string; name: string; entity: string }[]>([]);
  const [credits, setCredits] = useState<LushaCredits | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), 3600); return () => window.clearTimeout(t); }, [toast]);

  const load = useCallback(async () => {
    const [r, u, c, l] = await Promise.all([
      supabase.from("lusha_sync_rules").select("*").order("created_at"),
      supabase.from("lusha_sync_runs").select("*").order("started_at", { ascending: false }).limit(40),
      pagedAll<LushaSyncChange>((count) => supabase.from("lusha_sync_changes").select("id, contact_id, rule_id, field, old_value, new_value, detail, status, created_at", count ? { count: "exact" } : undefined).eq("status", "pending").order("created_at", { ascending: false }).order("id"), "every").catch((e) => { if (/lusha_sync|does not exist|schema cache/i.test(String(e?.message ?? e))) setMissing(true); return [] as LushaSyncChange[]; }),
      supabase.from("marketing_lists").select("id, name, entity").order("name"),
    ]);
    if (r.error && /lusha_sync|does not exist|schema cache/i.test(r.error.message)) setMissing(true);
    setRules((r.data ?? []) as LushaSyncRule[]);
    setRuns((u.data ?? []) as LushaSyncRun[]);
    setChanges(c);
    setLists((l.data ?? []) as any[]);
    // the people the changes are about
    const ids = [...new Set(c.map((x) => x.contact_id))];
    const m = new Map<string, { name: string; email: string }>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await supabase.from("contacts").select("id, first_name, last_name, email").in("id", ids.slice(i, i + 200));
      ((data ?? []) as any[]).forEach((k) => m.set(k.id, { name: [k.first_name, k.last_name].filter(Boolean).join(" ") || k.email || "Contact", email: k.email ?? "" }));
    }
    setPeople(m);
    setLoading(false);
  }, []);
  useEffect(() => {
    void load();
    void lushaStatus(true, true).then((s) => { setConnected(!!s.connected); setCredits(s.credits ?? null); });
  }, [load]);
  useEffect(() => { if (!loading && !changes.length && tab === "review" && !rules.length) setTab("workflows"); }, [loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc closes this window only
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true);
  }, [onClose]);

  const ruleName = (id: string | null) => rules.find((r) => r.id === id)?.name ?? "";

  return createPortal(
    <div className="las-back" onMouseDown={onClose}>
      <div className="las" role="dialog" aria-modal="true" aria-label="Lusha AutoSync" onMouseDown={(e) => e.stopPropagation()}>
        <header className="las-h">
          <div className="las-brand"><LushaMark className="las-logo" /><span><b>AutoSync</b><small>Keeps your contacts up to date from Lusha — you approve every change</small></span></div>
          <div className="las-tabs" role="tablist">
            {([["review", "To review", changes.length], ["workflows", "Workflows", rules.length], ["history", "History", 0]] as const).map(([k, l, n]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "is-on" : ""} onClick={() => setTab(k)}>{l}{n > 0 && <em>{fmtN(n)}</em>}</button>
            ))}
          </div>
          <div className="las-h-r">
            {credits && <span className="las-cred" title={`${fmtN(credits.used)} of ${fmtN(credits.total)} used`}>{fmtN(credits.remaining)} credits</span>}
            <button type="button" className="las-x" onClick={onClose} aria-label="Close"><Ic d={D.x} /></button>
          </div>
        </header>
        <div className="las-b">
          {loading ? <div className="las-wait"><span className="las-spin" />Reading your workflows…</div>
            : missing ? <p className="las-note">AutoSync needs <code>sql/181_lusha_autosync.sql</code> in Supabase.</p>
            : connected === false ? <p className="las-note">Connect Lusha first: Settings › Integrations › Lusha.</p>
            : tab === "review" ? <Review changes={changes} people={people} ruleName={ruleName} onDone={async (msg, applied) => { setToast(msg); await load(); if (applied) onApplied?.(); }} goWorkflows={() => setTab("workflows")} />
            : tab === "workflows" ? <Workflows rules={rules} runs={runs} lists={lists} onChanged={async (msg, review) => { if (msg) setToast(msg); await load(); void lushaStatus(true, true).then((s) => setCredits(s.credits ?? null)); if (review) setTab("review"); }} />
            : <History runs={runs} ruleName={ruleName} />}
        </div>
        {toast && <div className="las-toast">{toast}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ---------------------------------------------------------------- review */
function Review({ changes, people, ruleName, onDone, goWorkflows }: {
  changes: LushaSyncChange[]; people: Map<string, { name: string; email: string }>; ruleName: (id: string | null) => string;
  onDone: (msg: string, applied: boolean) => Promise<void>; goWorkflows: () => void;
}) {
  const [field, setField] = useState<string>("all");
  const [on, setOn] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<"apply" | "dismiss" | null>(null);
  const [more, setMore] = useState(60);
  const counts = useMemo(() => { const m = new Map<string, number>(); changes.forEach((c) => m.set(c.field, (m.get(c.field) ?? 0) + 1)); return m; }, [changes]);
  const shown = useMemo(() => changes.filter((c) => field === "all" || c.field === field), [changes, field]);
  const groups = useMemo(() => {
    const m = new Map<string, LushaSyncChange[]>();
    shown.forEach((c) => m.set(c.contact_id, [...(m.get(c.contact_id) ?? []), c]));
    return [...m.entries()].sort((a, b) => (people.get(a[0])?.name ?? "").localeCompare(people.get(b[0])?.name ?? ""));
  }, [shown, people]);
  useEffect(() => { setOn(new Set()); }, [field, changes]);
  const allOn = shown.length > 0 && shown.every((c) => on.has(c.id));
  const toggle = (ids: string[], v?: boolean) => setOn((s) => { const n = new Set(s); const add = v ?? !ids.every((id) => n.has(id)); ids.forEach((id) => (add ? n.add(id) : n.delete(id))); return n; });
  const act = async (dismiss: boolean) => {
    const ids = [...on]; if (!ids.length) return;
    setBusy(dismiss ? "dismiss" : "apply");
    const r = await lushaSyncApply(ids, dismiss);
    setBusy(null);
    if (r.error) { await onDone(r.error, false); return; }
    await onDone(dismiss ? `${fmtN(ids.length)} dismissed` : `${fmtN(r.applied ?? 0)} change${r.applied === 1 ? "" : "s"} saved to the contacts`, !dismiss);
  };
  if (!changes.length) return (
    <div className="las-empty">
      <span className="las-empty-ico"><Ic d={D.check} s={22} /></span>
      <b>Nothing to review</b>
      <p>When a workflow finds that someone changed job, company, LinkedIn or location, it shows up here for you to apply.</p>
      <button type="button" className="las-go" onClick={goWorkflows}>Workflows<Ic d={D.arrow} /></button>
    </div>
  );
  return (
    <div className="las-rev">
      <div className="las-rev-bar">
        <button type="button" className={`las-ck ${allOn ? "is-on" : ""}`} role="checkbox" aria-checked={allOn} onClick={() => toggle(shown.map((c) => c.id), !allOn)} aria-label="Tick all"><Ic d={D.check} s={13} /></button>
        <div className="las-chips">
          <button type="button" className={field === "all" ? "is-on" : ""} onClick={() => setField("all")}>All <em>{fmtN(changes.length)}</em></button>
          {Object.keys(FIELD_L).filter((k) => counts.get(k)).map((k) => <button key={k} type="button" className={field === k ? "is-on" : ""} onClick={() => setField(k)}>{FIELD_L[k]} <em>{fmtN(counts.get(k)!)}</em></button>)}
        </div>
        <span className="las-grow" />
        <button type="button" className="las-ghost" disabled={!on.size || !!busy} onClick={() => void act(true)}>{busy === "dismiss" ? "Dismissing…" : "Dismiss"}</button>
        <button type="button" className="las-go" disabled={!on.size || !!busy} onClick={() => void act(false)}><Ic d={D.check} />{busy === "apply" ? "Saving…" : `Apply ${on.size ? fmtN(on.size) : ""}`}</button>
      </div>
      <div className="las-rev-list">
        {groups.slice(0, more).map(([cid, xs], gi) => {
          const p = people.get(cid);
          const ids = xs.map((x) => x.id);
          const gOn = ids.every((id) => on.has(id));
          return (
            <section key={cid} className={`las-card ${ids.some((id) => on.has(id)) ? "is-on" : ""}`} style={{ ["--i" as string]: Math.min(gi, 12) } as React.CSSProperties}>
              <header>
                <button type="button" className={`las-ck ${gOn ? "is-on" : ""}`} role="checkbox" aria-checked={gOn} onClick={() => toggle(ids)} aria-label={`Tick everything for ${p?.name ?? "this contact"}`}><Ic d={D.check} s={13} /></button>
                <span className="las-who"><b>{p?.name ?? "Contact"}</b>{p?.email && <em>{p.email}</em>}</span>
                <small>{ruleName(xs[0].rule_id)} · {when(xs[0].created_at)}</small>
              </header>
              {xs.map((x) => (
                <div key={x.id} className={`las-row ${on.has(x.id) ? "is-on" : ""}`} role="button" tabIndex={0} onClick={() => toggle([x.id])} onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle([x.id]); } }}>
                  <span className={`las-ck is-sm ${on.has(x.id) ? "is-on" : ""}`} aria-hidden="true"><Ic d={D.check} s={11} /></span>
                  <span className="las-l">{FIELD_L[x.field] ?? x.field}</span>
                  <span className="las-v">
                    <b>{show(x.field, x.new_value)}{x.detail && <small>{x.detail}</small>}</b>
                    <i>{x.old_value ? <>Now <s>{show(x.field, x.old_value)}</s></> : "Empty now"}{x.field === "company" && " · applying adds a line to the notes"}</i>
                  </span>
                </div>
              ))}
            </section>
          );
        })}
        {groups.length > more && <button type="button" className="las-more" onClick={() => setMore((m) => m + 120)}>Show more · {fmtN(groups.length - more)} people left</button>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- workflows */
function Workflows({ rules, runs, lists, onChanged }: {
  rules: LushaSyncRule[]; runs: LushaSyncRun[]; lists: { id: string; name: string; entity: string }[];
  onChanged: (msg?: string, review?: boolean) => Promise<void>;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="las-wf">
      <p className="las-intro">A workflow picks people, checks the ones not checked for a while against Lusha, and keeps what changed for you to review. Every person looked up uses Lusha credits; e-mails and phones cost more.</p>
      {rules.map((r) => <RuleCard key={r.id} rule={r} last={runs.find((x) => x.rule_id === r.id) ?? null} lists={lists} onChanged={onChanged} />)}
      {adding ? <RuleCard rule={emptyRule()} lists={lists} last={null} onChanged={async (m, rv) => { setAdding(false); await onChanged(m, rv); }} onCancel={() => setAdding(false)} />
        : <button type="button" className="las-add" onClick={() => setAdding(true)}><Ic d={D.plus} />{rules.length ? "Another workflow" : "Create your first workflow"}</button>}
    </div>
  );
}

function RuleCard({ rule, last, lists, onChanged, onCancel }: {
  rule: Partial<LushaSyncRule>; last: LushaSyncRun | null; lists: { id: string; name: string; entity: string }[];
  onChanged: (msg?: string, review?: boolean) => Promise<void>; onCancel?: () => void;
}) {
  const isNew = !rule.id;
  const [r, setR] = useState<Partial<LushaSyncRule>>(rule);
  const [open, setOpen] = useState(isNew);
  const [busy, setBusy] = useState<"save" | "run" | "del" | null>(null);
  const [ask, setAsk] = useState(false);
  const [due, setDue] = useState<number | null>(null);
  const set = (p: Partial<LushaSyncRule>) => setR((x) => ({ ...x, ...p }));
  const dirty = JSON.stringify(r) !== JSON.stringify(rule);
  useEffect(() => { setR(rule); }, [rule]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!rule.id) return;
    void Promise.resolve(supabase.rpc("lusha_sync_count", { p_rule: rule.id })).then(({ data }: any) => setDue(typeof data === "number" ? data : null), () => {});
  }, [rule.id, rule.updated_at, last?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (): Promise<string | null> => {
    if (r.scope === "list" && !r.list_id) { await onChanged("Pick the list first"); return null; }
    setBusy("save");
    const row = { name: (r.name ?? "").trim() || "Lusha workflow", active: !!r.active, scope: r.scope, list_id: r.scope === "list" ? r.list_id : null, fields: r.fields, reveal: r.reveal,
      stale_days: r.stale_days, max_per_run: r.max_per_run, cadence: r.cadence, updated_at: new Date().toISOString(),
      // a new or switched-on workflow runs at the next hourly round; "only when I run it" never does by itself
      ...(r.cadence === "manual" || !r.active ? { next_run_at: null } : (isNew || !rule.active || rule.cadence !== r.cadence || !rule.next_run_at) ? { next_run_at: new Date().toISOString() } : {}) };
    const q = isNew ? supabase.from("lusha_sync_rules").insert(row).select("id").single() : supabase.from("lusha_sync_rules").update(row).eq("id", rule.id!).select("id").single();
    const { data, error } = await q;
    setBusy(null);
    if (error) { await onChanged(error.message); return null; }
    await onChanged(isNew ? "Workflow created" : "Saved");
    return (data as any)?.id ?? null;
  };
  const run = async () => {
    let id = rule.id ?? null;
    if (!id || dirty) id = await save();
    if (!id) return;
    setBusy("run");
    const x = await lushaSyncRun(id);
    setBusy(null);
    if (x.error) { await onChanged(x.error); return; }
    const k = x.run;
    await onChanged(k ? `Checked ${fmtN(k.checked)} · found ${fmtN(k.found)} · ${fmtN(k.changes)} change${k.changes === 1 ? "" : "s"} to review${k.credits ? ` · ${fmtN(Number(k.credits))} credits` : ""}` : "Done", !!k?.changes);
  };
  const del = async () => {
    setBusy("del");
    const { error } = await supabase.from("lusha_sync_rules").delete().eq("id", rule.id!);
    setBusy(null);
    await onChanged(error ? error.message : "Workflow deleted");
  };
  const flip = (key: "fields" | "reveal", v: string) => set({ [key]: (r[key] ?? []).includes(v) ? (r[key] ?? []).filter((x) => x !== v) : [...(r[key] ?? []), v] } as Partial<LushaSyncRule>);
  const listName = lists.find((l) => l.id === r.list_id)?.name;
  const sum = [r.scope === "list" ? `List: ${listName ?? "—"}` : SCOPE_L[r.scope as LushaSyncScope], CAD_L[(r.cadence ?? "weekly") as keyof typeof CAD_L], `${r.max_per_run} per run`, `recheck after ${r.stale_days} days`].join(" · ");

  return (
    <section className={`las-rule ${open ? "is-open" : ""} ${r.active ? "" : "is-off"}`}>
      <header className="las-rule-h">
        <button type="button" className={`las-sw ${r.active ? "is-on" : ""}`} role="switch" aria-checked={!!r.active} title={r.active ? "On" : "Off"}
          onClick={() => { const nx = { ...r, active: !r.active }; setR(nx); if (!isNew) { void Promise.resolve(supabase.from("lusha_sync_rules").update({ active: nx.active, next_run_at: nx.active && nx.cadence !== "manual" ? new Date().toISOString() : null }).eq("id", rule.id!)).then(() => onChanged(nx.active ? "Switched on" : "Switched off")); } }}><i /></button>
        <button type="button" className="las-rule-t" onClick={() => setOpen((o) => !o)}>
          <b>{r.name || "New workflow"}</b>
          <em>{sum}</em>
        </button>
        <span className="las-rule-stat">
          {due != null && <span title="Contacts this workflow would check now"><b>{fmtN(due)}</b> to check</span>}
          {last && <span title={last.error ?? undefined} className={last.status === "failed" ? "is-bad" : ""}>Last run {when(last.started_at)}{last.status === "done" && ` · ${fmtN(last.changes)} change${last.changes === 1 ? "" : "s"}`}{last.status === "failed" && " · failed"}</span>}
        </span>
        <button type="button" className="las-run" disabled={!!busy} onClick={() => void run()}>{busy === "run" ? <><span className="las-spin is-sm" />Checking…</> : <><Ic d={D.play} s={14} />Run now</>}</button>
      </header>
      {open && (
        <div className="las-rule-b">
          <label className="las-f is-wide"><span>Name</span><input value={r.name ?? ""} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Keep deal contacts up to date" /></label>
          <div className="las-f"><span>Who</span>
            <Select value={r.scope ?? "open_deals"} onChange={(v) => set({ scope: (v || "open_deals") as LushaSyncScope })} aria-label="Who"
              options={(Object.keys(SCOPE_L) as LushaSyncScope[]).map((k) => ({ value: k, label: SCOPE_L[k] }))} />
          </div>
          {r.scope === "list" && <div className="las-f"><span>List</span>
            <Select value={r.list_id ?? ""} onChange={(v) => set({ list_id: v || null })} aria-label="List" placeholder="Pick a list"
              options={lists.map((l) => ({ value: l.id, label: `${l.name}${l.entity === "companies" ? " · companies" : ""}` }))} />
          </div>}
          <div className="las-f"><span>How often</span>
            <Select value={r.cadence ?? "weekly"} onChange={(v) => set({ cadence: (v || "weekly") as LushaSyncRule["cadence"] })} aria-label="How often"
              options={(Object.keys(CAD_L) as (keyof typeof CAD_L)[]).map((k) => ({ value: k, label: CAD_L[k] }))} />
          </div>
          <div className="las-f"><span>People per run</span>
            <Select value={String(r.max_per_run ?? 100)} onChange={(v) => set({ max_per_run: Number(v) || 100 })} aria-label="People per run"
              options={[25, 50, 100, 250, 500, 1000].map((n) => ({ value: String(n), label: `${n} people` }))} />
          </div>
          <div className="las-f"><span>Check a person again after</span>
            <Select value={String(r.stale_days ?? 90)} onChange={(v) => set({ stale_days: Number(v) || 90 })} aria-label="Recheck after"
              options={[30, 60, 90, 180, 365].map((n) => ({ value: String(n), label: n === 365 ? "1 year" : `${n} days` }))} />
          </div>
          <div className="las-f is-wide"><span>Compare</span>
            <div className="las-tg">{COMPARE.map((k) => <button key={k} type="button" className={(r.fields ?? []).includes(k) ? "is-on" : ""} onClick={() => flip("fields", k)}>{(r.fields ?? []).includes(k) && <Ic d={D.check} s={12} />}{FIELD_L[k]}</button>)}</div>
          </div>
          <div className="las-f is-wide"><span>Also reveal <em>uses more credits</em></span>
            <div className="las-tg">{([["emails", "E-mails"], ["phones", "Phones"]] as const).map(([k, l]) => <button key={k} type="button" className={(r.reveal ?? []).includes(k) ? "is-on is-pay" : ""} onClick={() => flip("reveal", k)}>{(r.reveal ?? []).includes(k) && <Ic d={D.check} s={12} />}{l}</button>)}</div>
          </div>
          <footer className="las-rule-f">
            {!isNew && (ask
              ? <span className="las-ask">Delete it?<button type="button" className="is-danger" onClick={() => void del()}>{busy === "del" ? "Deleting…" : "Delete"}</button><button type="button" onClick={() => setAsk(false)}>Keep</button></span>
              : <button type="button" className="las-ghost is-icon" onClick={() => setAsk(true)} title="Delete this workflow"><Ic d={D.trash} /></button>)}
            <span className="las-grow" />
            {isNew && onCancel && <button type="button" className="las-ghost" onClick={onCancel}>Cancel</button>}
            <button type="button" className="las-go" disabled={!!busy || (!isNew && !dirty)} onClick={() => void save()}>{busy === "save" ? "Saving…" : isNew ? "Create workflow" : "Save"}</button>
          </footer>
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- history */
function History({ runs, ruleName }: { runs: LushaSyncRun[]; ruleName: (id: string | null) => string }) {
  if (!runs.length) return <div className="las-empty"><span className="las-empty-ico"><Ic d={D.sync} s={22} /></span><b>No runs yet</b><p>Run a workflow, or wait for its next round.</p></div>;
  return (
    <div className="las-hist">
      <div className="las-hrow is-head"><span>When</span><span>Workflow</span><span className="is-n">Checked</span><span className="is-n">Found</span><span className="is-n">Changes</span><span className="is-n">Credits</span><span>Result</span></div>
      {runs.map((x) => (
        <div key={x.id} className="las-hrow">
          <span>{when(x.started_at)}</span>
          <span className="las-hname">{ruleName(x.rule_id) || "—"}</span>
          <span className="is-n">{fmtN(x.checked)}</span>
          <span className="is-n">{fmtN(x.found)}</span>
          <span className="is-n">{fmtN(x.changes)}</span>
          <span className="is-n">{fmtN(Number(x.credits) || 0)}</span>
          <span className={`las-st is-${x.status}`} title={x.error ?? undefined}><i />{x.status === "running" ? "Running" : x.status === "failed" ? (x.error ?? "Failed") : x.error ? x.error : "Done"}</span>
        </div>
      ))}
    </div>
  );
}
