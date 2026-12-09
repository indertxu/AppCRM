/* =====================================================================
   Products & services › Phase blueprints — the designer (2026-12-09).
   Three parts:
     · left: the blueprints (name, phases, tasks, days, whether the weights add up to 100 %);
     · middle: the chosen blueprint — a timeline of its phases (width = weight, ◆ = milestone), then one card
       per phase (name, weight, milestone, what it hands over, optional) with its tasks as rows (code, name, days,
       who does it, what it waits for);
     · right: the task you clicked — RACI, deliverable, done when, depends on (picked from the other tasks),
       days, move to another phase — or, with no task chosen, the blueprint's milestones and totals.
   "Balance by days" sets the phase weights from the days of their tasks. Edits stay in the page until
   "Save changes" (CatalogPage › BlueprintsTab saves everything, as before). Data: phase_blueprints.phases (jsonb).
   ===================================================================== */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { supabase } from "../../api/supabase";
import Select from "../../framework/Select";
import { NumInput } from "../../framework/NumInput";
import type { Blueprint, BlueprintPhase, BlueprintTask } from "./blueprintsApi";
import "./BlueprintDesigner.css";

const P = (d: ReactNode, s = 16) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const I = {
  plus: P(<path d="M12 5v14M5 12h14" />), x: P(<path d="M18 6 6 18M6 6l12 12" />), chev: P(<path d="m9 6 6 6-6 6" />), down: P(<path d="m6 9 6 6 6-6" />),
  up: P(<path d="m18 15-6-6-6 6" />), copy: P(<><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>),
  trash: P(<><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></>),
  flag: P(<path d="M5 21V4M5 4h11l-2 4 2 4H5" />), box: P(<><path d="M21 8 12 3 3 8l9 5 9-5z" /><path d="M3 8v8l9 5 9-5V8M12 13v8" /></>),
  link: P(<><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></>),
  clock: P(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>), check: P(<path d="M5 12.5l4.5 4.5L19 7.5" />),
  scale: P(<path d="M12 4v16M5 8h14M7 8l-3 6a3 3 0 0 0 6 0zM17 8l-3 6a3 3 0 0 0 6 0zM8 20h8" />), blue: P(<><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M3 9h18M8 4v16" /></>),
  people: P(<><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /><path d="M16 4.8a3 3 0 0 1 0 6M18 14.8c1.9.7 3 2.4 3 5.2" /></>),
};
const COLORS = ["#12b57f", "#2f8fe0", "#7a5cf0", "#e0952f", "#d65b8f", "#1fa6b0", "#8a9a1e", "#e06a4f", "#5a6ee0"];
const RACI_L = { r: ["Responsible", "Does the work"], a: ["Accountable", "Signs it off"], c: ["Consulted", "Asked before"], i: ["Informed", "Told after"] } as const;
const uid = () => crypto.randomUUID();
const fmtD = (n: number) => (Math.round(n * 10) / 10).toLocaleString("en-GB");
const phaseDays = (ph: BlueprintPhase) => ph.tasks.reduce((s, t) => s + (Number(t.days) || 0), 0);
const depList = (s?: string) => String(s ?? "").split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
/** the code of a task: the "F0.1" its name starts with, else phase.task numbers */
const codeOf = (t: BlueprintTask, pi: number, ti: number) => String(t.name ?? "").match(/^\s*([A-Z]{0,3}\d+\.\d+)\b/)?.[1] ?? `${pi + 1}.${ti + 1}`;
const bareName = (t: BlueprintTask) => String(t.name ?? "").replace(/^\s*[A-Z]{0,3}\d+\.\d+\s*[·:\-–]?\s*/, "");

export default function BlueprintDesigner({ blueprints, setBlueprints, roles }: {
  blueprints: Blueprint[]; setBlueprints: Dispatch<SetStateAction<Blueprint[]>>; roles: { name: string }[];
}) {
  const [selId, setSelId] = useState<string | null>(null);
  const [task, setTask] = useState<string | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [services, setServices] = useState<{ id: string; name: string; blueprint_id: string | null }[]>([]);
  const [q, setQ] = useState("");
  const focusRef = useRef<string | null>(null);
  useEffect(() => { void Promise.resolve(supabase.from("services").select("id, name, blueprint_id")).then((r: any) => setServices((r?.data ?? []) as any[]), () => {}); }, []);
  useEffect(() => { if ((!selId || !blueprints.some((b) => b.id === selId)) && blueprints.length) setSelId(blueprints[0].id); }, [blueprints, selId]);
  useEffect(() => { if (focusRef.current) { const el = document.querySelector<HTMLInputElement>(`[data-focus="${focusRef.current}"]`); focusRef.current = null; el?.focus(); el?.select(); } });

  const bp = blueprints.find((b) => b.id === selId) ?? null;
  const upd = (fn: (b: Blueprint) => Blueprint) => bp && setBlueprints((xs) => xs.map((x) => (x.id === bp.id ? fn(x) : x)));
  const updPhase = (phId: string, fn: (p: BlueprintPhase) => BlueprintPhase) => upd((b) => ({ ...b, phases: b.phases.map((p) => (p.id === phId ? fn(p) : p)) }));
  const patchPhase = (phId: string, patch: Partial<BlueprintPhase>) => updPhase(phId, (p) => ({ ...p, ...patch }));
  const patchTask = (phId: string, tId: string, patch: Partial<BlueprintTask>) => updPhase(phId, (p) => ({ ...p, tasks: p.tasks.map((t) => (t.id === tId ? { ...t, ...patch } : t)) }));

  /* ---------- blueprints ---------- */
  const newBp = () => {
    const id = uid(), ph = uid();
    setBlueprints((xs) => [...xs, { id, name: "New blueprint", projectTypeId: "", phases: [{ id: ph, name: "Phase 1", percent: 100, tasks: [] }] }]);
    setSelId(id); setTask(null); focusRef.current = `bp-${id}`;
  };
  const dupBp = () => {
    if (!bp) return;
    const id = uid();
    const copy: Blueprint = { ...bp, id, name: `${bp.name || "Blueprint"} (copy)`, phases: bp.phases.map((p) => ({ ...p, id: uid(), tasks: p.tasks.map((t) => ({ ...t, id: uid() })) })) };
    setBlueprints((xs) => [...xs, copy]); setSelId(id); setTask(null);
  };
  const delBp = () => {
    if (!bp || !window.confirm(`Delete “${bp.name || "this blueprint"}”? Projects already made from it keep their phases. It goes when you save.`)) return;
    setBlueprints((xs) => xs.filter((x) => x.id !== bp.id)); setSelId(null); setTask(null);
  };

  /* ---------- phases ---------- */
  const addPhase = () => {
    const id = uid();
    upd((b) => ({ ...b, phases: [...b.phases, { id, name: `Phase ${b.phases.length + 1}`, percent: 0, tasks: [] }] }));
    focusRef.current = `ph-${id}`;
  };
  const movePhase = (i: number, d: -1 | 1) => upd((b) => { const xs = [...b.phases]; const j = i + d; if (j < 0 || j >= xs.length) return b; [xs[i], xs[j]] = [xs[j], xs[i]]; return { ...b, phases: xs }; });
  const dupPhase = (i: number) => upd((b) => { const p = b.phases[i]; const xs = [...b.phases]; xs.splice(i + 1, 0, { ...p, id: uid(), name: `${p.name} (copy)`, tasks: p.tasks.map((t) => ({ ...t, id: uid() })) }); return { ...b, phases: xs }; });
  const delPhase = (ph: BlueprintPhase) => {
    if (ph.tasks.length && !window.confirm(`Delete the phase “${ph.name || "untitled"}” and its ${ph.tasks.length} task${ph.tasks.length === 1 ? "" : "s"}?`)) return;
    upd((b) => ({ ...b, phases: b.phases.filter((p) => p.id !== ph.id) }));
    if (ph.tasks.some((t) => t.id === task)) setTask(null);
  };
  const balance = () => upd((b) => {
    const days = b.phases.map(phaseDays); const tot = days.reduce((s, x) => s + x, 0);
    const raw = b.phases.map((_, i) => (tot ? (days[i] / tot) * 100 : 100 / Math.max(1, b.phases.length)));
    const out = raw.map(Math.floor); let left = 100 - out.reduce((s, x) => s + x, 0);
    raw.map((x, i) => [x - Math.floor(x), i] as const).sort((a, z) => z[0] - a[0]).forEach(([, i]) => { if (left > 0) { out[i]++; left--; } });
    return { ...b, phases: b.phases.map((p, i) => ({ ...p, percent: out[i] })) };
  });
  const toggle = (id: string) => setClosed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  /* ---------- tasks ---------- */
  const addTask = (phId: string, name = "") => {
    const id = uid();
    updPhase(phId, (p) => ({ ...p, tasks: [...p.tasks, { id, name, percent: 0 }] }));
    setTask(id); focusRef.current = `tk-${id}`;
  };
  const moveTask = (phId: string, i: number, d: -1 | 1) => updPhase(phId, (p) => { const xs = [...p.tasks]; const j = i + d; if (j < 0 || j >= xs.length) return p; [xs[i], xs[j]] = [xs[j], xs[i]]; return { ...p, tasks: xs }; });
  const delTask = (phId: string, tId: string) => { updPhase(phId, (p) => ({ ...p, tasks: p.tasks.filter((t) => t.id !== tId) })); if (task === tId) setTask(null); };
  const toPhase = (from: string, to: string, tId: string) => upd((b) => {
    const t = b.phases.find((p) => p.id === from)?.tasks.find((x) => x.id === tId); if (!t || from === to) return b;
    return { ...b, phases: b.phases.map((p) => (p.id === from ? { ...p, tasks: p.tasks.filter((x) => x.id !== tId) } : p.id === to ? { ...p, tasks: [...p.tasks, t] } : p)) };
  });

  /* ---------- what the page shows ---------- */
  const codes = useMemo(() => {
    const m = new Map<string, { code: string; ph: BlueprintPhase; pi: number; t: BlueprintTask; ti: number }>();
    bp?.phases.forEach((ph, pi) => ph.tasks.forEach((t, ti) => m.set(t.id, { code: codeOf(t, pi, ti), ph, pi, t, ti })));
    return m;
  }, [bp]);
  const sel = task ? codes.get(task) ?? null : null;
  const flat = [...codes.values()];
  const totalDays = bp ? bp.phases.reduce((s, p) => s + phaseDays(p), 0) : 0;
  const totalPct = bp ? bp.phases.reduce((s, p) => s + (Number(p.percent) || 0), 0) : 0;
  const nTasks = flat.length;
  const linked = bp ? services.filter((s) => s.blueprint_id === bp.id || (bp as any).serviceId === s.id) : [];
  const roleIdeas = useMemo(() => {
    const set = new Set<string>(roles.map((r) => r.name).filter(Boolean));
    blueprints.forEach((b) => b.phases.forEach((p) => p.tasks.forEach((t) => (["r", "a", "c", "i"] as const).forEach((k) => String(t.raci?.[k] ?? "").split(",").map((x) => x.trim()).filter(Boolean).forEach((x) => set.add(x))))));
    return [...set].sort((a, b) => a.localeCompare(b)).slice(0, 80);
  }, [blueprints, roles]);
  const filtered = blueprints.filter((b) => !q.trim() || (b.name || "").toLowerCase().includes(q.trim().toLowerCase()));
  const scrollTo = (phId: string) => { setClosed((s) => { const n = new Set(s); n.delete(phId); return n; }); setTimeout(() => document.getElementById(`bpd-ph-${phId}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 30); };

  return (
    <div className="bpd">
      <datalist id="bpd-roles">{roleIdeas.map((r) => <option key={r} value={r} />)}</datalist>

      {/* ---------- the blueprints ---------- */}
      <aside className="bpd-rail">
        <button type="button" className="bpd-new" onClick={newBp}>{I.plus}New blueprint</button>
        {blueprints.length > 6 && <input className="bpd-find" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a blueprint" />}
        <div className="bpd-list">
          {filtered.map((b) => {
            const d = b.phases.reduce((s, p) => s + phaseDays(p), 0), pct = b.phases.reduce((s, p) => s + (Number(p.percent) || 0), 0);
            const tk = b.phases.reduce((s, p) => s + p.tasks.length, 0);
            return (
              <button key={b.id} type="button" className={`bpd-item ${b.id === selId ? "is-on" : ""}`} onClick={() => { setSelId(b.id); setTask(null); }}>
                <span className="bpd-item-ico">{I.blue}</span>
                <span className="bpd-item-x">
                  <b>{b.name || "Untitled blueprint"}</b>
                  <em>{b.phases.length} phase{b.phases.length === 1 ? "" : "s"} · {tk} task{tk === 1 ? "" : "s"}{d ? ` · ${fmtD(d)} d` : ""}</em>
                </span>
                <span className={`bpd-pct ${pct === 100 ? "is-ok" : "is-bad"}`} title={pct === 100 ? "Weights add up to 100 %" : `Weights add up to ${pct} %`}>{pct}%</span>
              </button>
            );
          })}
          {!blueprints.length && <p className="bpd-none">No blueprints yet. A blueprint is the phases and tasks every project of a service starts with.</p>}
        </div>
      </aside>

      {!bp ? <div className="bpd-empty"><span>{I.blue}</span><b>Pick or make a blueprint</b><em>The phases and tasks a project of a service starts with — who does each one, what it delivers and when it's done.</em><button type="button" className="bpd-btn is-go" onClick={newBp}>{I.plus}New blueprint</button></div> : (
        <>
          {/* ---------- the blueprint ---------- */}
          <main className="bpd-main">
            <header className="bpd-head">
              <input className="bpd-title" data-focus={`bp-${bp.id}`} value={bp.name} placeholder="Untitled blueprint" onChange={(e) => upd((b) => ({ ...b, name: e.target.value }))} aria-label="Blueprint name" />
              <div className="bpd-head-r">
                <button type="button" className="bpd-ico" onClick={dupBp} title="Duplicate">{I.copy}</button>
                <button type="button" className="bpd-ico is-danger" onClick={delBp} title="Delete">{I.trash}</button>
              </div>
              <div className="bpd-stats">
                <span>{I.blue}<b>{bp.phases.length}</b> phases</span>
                <span>{I.check}<b>{nTasks}</b> tasks</span>
                <span>{I.clock}<b>{fmtD(totalDays)}</b> days</span>
                <span className={totalPct === 100 ? "is-ok" : "is-bad"}>{I.scale}Weights <b>{totalPct}%</b>{totalPct !== 100 && " (should be 100)"}</span>
                {linked.length > 0 && <span className="is-link">{I.link}{linked.map((s) => s.name).join(", ")}</span>}
              </div>
            </header>

            {/* timeline */}
            {bp.phases.length > 0 && (
              <section className="bpd-time">
                <div className="bpd-time-bar">
                  {bp.phases.map((ph, i) => {
                    const w = totalPct ? (Number(ph.percent) || 0) : totalDays ? (phaseDays(ph) / totalDays) * 100 : 100 / bp.phases.length;
                    return (
                      <button key={ph.id} type="button" className={`bpd-seg ${ph.optional ? "is-opt" : ""}`} style={{ flexGrow: Math.max(0.0001, w), ["--c" as string]: COLORS[i % COLORS.length] } as CSSProperties} onClick={() => scrollTo(ph.id)} title={`${ph.name} · ${ph.percent || 0}% · ${fmtD(phaseDays(ph))} d`}>
                        <b>{String(ph.name).match(/^\s*([A-Z]?\d+)\b/)?.[1] ?? i + 1}</b><em>{ph.percent || 0}%</em>
                        {ph.milestone && <i className="bpd-ms" title={ph.milestone}>◆</i>}
                      </button>
                    );
                  })}
                </div>
                <div className="bpd-time-f">
                  <span>{bp.phases.filter((p) => p.milestone).length} milestone{bp.phases.filter((p) => p.milestone).length === 1 ? "" : "s"} ◆</span>
                  <span className="bpd-grow" />
                  <button type="button" className="bpd-link" onClick={balance} title="Each phase's weight = its share of the task days">{I.scale}Balance weights by days</button>
                </div>
              </section>
            )}

            {/* phases */}
            {bp.phases.map((ph, pi) => {
              const isClosed = closed.has(ph.id), d = phaseDays(ph), c = COLORS[pi % COLORS.length];
              return (
                <section key={ph.id} id={`bpd-ph-${ph.id}`} className={`bpd-phase ${isClosed ? "is-closed" : ""} ${ph.optional ? "is-opt" : ""}`} style={{ ["--c" as string]: c } as CSSProperties}>
                  <header className="bpd-ph-h">
                    <button type="button" className="bpd-ph-tog" onClick={() => toggle(ph.id)} aria-label={isClosed ? "Open" : "Close"}>{isClosed ? I.chev : I.down}</button>
                    <span className="bpd-ph-n">{pi + 1}</span>
                    <input className="bpd-ph-name" data-focus={`ph-${ph.id}`} value={ph.name} placeholder="Phase name" onChange={(e) => patchPhase(ph.id, { name: e.target.value })} />
                    {ph.optional && <span className="bpd-tag">Optional</span>}
                    <span className="bpd-ph-meta">{ph.tasks.length} task{ph.tasks.length === 1 ? "" : "s"}{d ? ` · ${fmtD(d)} d` : ""}</span>
                    <label className="bpd-w" title="Weight of the phase in the project (all phases add up to 100 %)">
                      <NumInput type="number" min="0" max="100" value={ph.percent} onFocus={(e) => e.target.select()} onChange={(e) => patchPhase(ph.id, { percent: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} /><span>%</span>
                    </label>
                    <span className="bpd-ph-acts">
                      <button type="button" className="bpd-ico" disabled={pi === 0} onClick={() => movePhase(pi, -1)} title="Move up">{I.up}</button>
                      <button type="button" className="bpd-ico" disabled={pi === bp.phases.length - 1} onClick={() => movePhase(pi, 1)} title="Move down">{I.down}</button>
                      <button type="button" className="bpd-ico" onClick={() => dupPhase(pi)} title="Duplicate phase">{I.copy}</button>
                      <button type="button" className="bpd-ico is-danger" onClick={() => delPhase(ph)} title="Delete phase">{I.trash}</button>
                    </span>
                  </header>
                  {!isClosed && (
                    <>
                      <div className="bpd-ph-x">
                        <label className="bpd-fld is-ms"><i>{I.flag}</i><input value={ph.milestone ?? ""} placeholder="Milestone at the end — e.g. H1 · Design approved" onChange={(e) => patchPhase(ph.id, { milestone: e.target.value })} /></label>
                        <label className="bpd-fld"><i>{I.box}</i><input value={ph.deliverable ?? ""} placeholder="What the phase hands over" onChange={(e) => patchPhase(ph.id, { deliverable: e.target.value })} /></label>
                        <button type="button" role="switch" aria-checked={!!ph.optional} className={`bpd-opt ${ph.optional ? "is-on" : ""}`} onClick={() => patchPhase(ph.id, { optional: !ph.optional })}><i /><span>Optional</span></button>
                      </div>
                      <div className="bpd-tasks">
                        {ph.tasks.map((t, ti) => {
                          const code = codeOf(t, pi, ti), deps = depList(t.depends_on), on = task === t.id;
                          const hasCode = /^\s*[A-Z]{0,3}\d+\.\d+\b/.test(String(t.name ?? ""));
                          return (
                            <div key={t.id} className={`bpd-task ${on ? "is-on" : ""}`} onClick={() => setTask(t.id)}>
                              <span className="bpd-code">{code}</span>
                              <input className="bpd-tname" data-focus={`tk-${t.id}`} value={hasCode ? bareName(t) : t.name} placeholder="Task name"
                                onChange={(e) => patchTask(ph.id, t.id, { name: hasCode ? `${code} ${e.target.value}` : e.target.value })}
                                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTask(ph.id); } }} />
                              <span className="bpd-tmeta">
                                {t.raci?.r && <span className="bpd-r" title={`Responsible: ${t.raci.r}`}>R · {t.raci.r}</span>}
                                {deps.length > 0 && <span className="bpd-dep" title={`Waits for ${deps.join(", ")}`}>← {deps.join(", ")}</span>}
                                <span className={`bpd-days ${t.days ? "" : "is-none"}`}>{t.days ? `${fmtD(Number(t.days))} d` : "— d"}</span>
                              </span>
                              <span className="bpd-tacts" onClick={(e) => e.stopPropagation()}>
                                <button type="button" className="bpd-ico" disabled={ti === 0} onClick={() => moveTask(ph.id, ti, -1)} title="Up">{I.up}</button>
                                <button type="button" className="bpd-ico" disabled={ti === ph.tasks.length - 1} onClick={() => moveTask(ph.id, ti, 1)} title="Down">{I.down}</button>
                                <button type="button" className="bpd-ico is-danger" onClick={() => delTask(ph.id, t.id)} title="Delete task">{I.x}</button>
                              </span>
                            </div>
                          );
                        })}
                        <button type="button" className="bpd-addtask" onClick={() => addTask(ph.id)}>{I.plus}Add a task</button>
                      </div>
                    </>
                  )}
                </section>
              );
            })}
            <button type="button" className="bpd-addphase" onClick={addPhase}>{I.plus}Add a phase</button>
          </main>

          {/* ---------- the task (or the blueprint at a glance) ---------- */}
          <aside className="bpd-insp">
            {sel ? (
              <div className="bpd-card" key={sel.t.id}>
                <header className="bpd-insp-h">
                  <span className="bpd-code is-big" style={{ ["--c" as string]: COLORS[sel.pi % COLORS.length] } as CSSProperties}>{sel.code}</span>
                  <span><em>{sel.ph.name}</em></span>
                  <span className="bpd-grow" />
                  <button type="button" className="bpd-ico" disabled={flat.indexOf(sel) <= 0} onClick={() => setTask(flat[flat.indexOf(sel) - 1]?.t.id ?? null)} title="Previous task">{I.up}</button>
                  <button type="button" className="bpd-ico" disabled={flat.indexOf(sel) >= flat.length - 1} onClick={() => setTask(flat[flat.indexOf(sel) + 1]?.t.id ?? null)} title="Next task">{I.down}</button>
                  <button type="button" className="bpd-ico" onClick={() => setTask(null)} title="Close">{I.x}</button>
                </header>
                <textarea className="bpd-iname" rows={3} value={sel.t.name} placeholder="Task name" onChange={(e) => patchTask(sel.ph.id, sel.t.id, { name: e.target.value })} />

                <div className="bpd-sec"><b>{I.people}Who</b></div>
                <div className="bpd-raci">
                  {(["r", "a", "c", "i"] as const).map((k) => (
                    <label key={k} className={`is-${k}`}>
                      <span title={`${RACI_L[k][0]} — ${RACI_L[k][1]}`}><b>{k.toUpperCase()}</b><em>{RACI_L[k][0]}</em></span>
                      <input list="bpd-roles" value={sel.t.raci?.[k] ?? ""} placeholder={RACI_L[k][1]} onChange={(e) => patchTask(sel.ph.id, sel.t.id, { raci: { ...(sel.t.raci ?? {}), [k]: e.target.value } })} />
                    </label>
                  ))}
                </div>

                <div className="bpd-sec"><b>{I.box}Delivers</b></div>
                <textarea className="bpd-ta" rows={2} value={sel.t.deliverable ?? ""} placeholder="What this task hands over" onChange={(e) => patchTask(sel.ph.id, sel.t.id, { deliverable: e.target.value })} />
                <div className="bpd-sec"><b>{I.check}Done when</b></div>
                <textarea className="bpd-ta" rows={2} value={sel.t.done_when ?? ""} placeholder="The check that closes it" onChange={(e) => patchTask(sel.ph.id, sel.t.id, { done_when: e.target.value })} />

                <div className="bpd-row2">
                  <div><div className="bpd-sec"><b>{I.clock}Days</b></div>
                    <NumInput className="bpd-num" type="number" min="0" step="0.5" value={sel.t.days ?? ""} onChange={(e) => patchTask(sel.ph.id, sel.t.id, { days: e.target.value === "" ? null : Math.max(0, Number(e.target.value) || 0) })} /></div>
                  <div><div className="bpd-sec"><b>{I.blue}Phase</b></div>
                    <Select size="sm" value={sel.ph.id} onChange={(v) => v && toPhase(sel.ph.id, v, sel.t.id)} options={bp.phases.map((p, i) => ({ value: p.id, label: `${i + 1}. ${p.name || "Untitled"}` }))} /></div>
                </div>

                <div className="bpd-sec"><b>{I.link}Waits for</b><em>tasks that must be done first</em></div>
                <div className="bpd-deps">
                  {depList(sel.t.depends_on).map((d) => (
                    <span key={d}>{d}<button type="button" onClick={() => patchTask(sel.ph.id, sel.t.id, { depends_on: depList(sel.t.depends_on).filter((x) => x !== d).join(", ") })} aria-label={`Remove ${d}`}>{I.x}</button></span>
                  ))}
                  <Select size="sm" value="" placeholder="+ Add" searchable
                    onChange={(v) => v && patchTask(sel.ph.id, sel.t.id, { depends_on: [...depList(sel.t.depends_on), v].join(", ") })}
                    options={flat.filter((x) => x.t.id !== sel.t.id && !depList(sel.t.depends_on).includes(x.code)).map((x) => ({ value: x.code, label: `${x.code} · ${bareName(x.t).slice(0, 60) || "Untitled"}` }))} />
                </div>

                <button type="button" className="bpd-del" onClick={() => delTask(sel.ph.id, sel.t.id)}>{I.trash}Delete this task</button>
              </div>
            ) : (
              <div className="bpd-card is-over">
                <div className="bpd-sec"><b>{I.flag}Milestones</b></div>
                {bp.phases.some((p) => p.milestone) ? (
                  <ol className="bpd-mss">
                    {bp.phases.map((p, i) => p.milestone ? <li key={p.id} style={{ ["--c" as string]: COLORS[i % COLORS.length] } as CSSProperties}><i>◆</i><span><b>{p.milestone}</b><em>end of {p.name || `phase ${i + 1}`}</em></span></li> : null)}
                  </ol>
                ) : <p className="bpd-hint">Give a phase a milestone (◆) to mark what must be signed before the next one starts.</p>}
                <div className="bpd-sec"><b>{I.clock}Days per phase</b></div>
                <div className="bpd-bars">
                  {bp.phases.map((p, i) => { const d = phaseDays(p); return (
                    <div key={p.id} style={{ ["--c" as string]: COLORS[i % COLORS.length] } as CSSProperties}>
                      <span>{p.name || `Phase ${i + 1}`}</span><i><u style={{ width: `${totalDays ? (d / totalDays) * 100 : 0}%` }} /></i><b>{fmtD(d)}</b>
                    </div>); })}
                </div>
                <p className="bpd-hint">Click a task to set who does it (RACI), what it delivers, when it's done, what it waits for and its days.</p>
              </div>
            )}
          </aside>
        </>
      )}
    </div>
  );
}
