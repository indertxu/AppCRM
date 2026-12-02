/* =====================================================================
   Marketing › Workflows › one workflow's Journey (2026-11-27): the road (framework/JourneyRoad)
   from what starts it, through its steps, to the end — or forking at its "wait and check" into the
   three lanes (replied / opened / didn't open) with their own steps. The road narrows with the people
   who go on; at each step stand the people who are there now (or who finished there). A click on a
   stop or its people lists them under the road; "Find someone" lights up how far they got.
   ===================================================================== */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import JourneyRoad, { type JrLane, type JrStop } from "../../../../framework/JourneyRoad";
import type { WfLane, WfNode } from "./MkWorkflows";

export interface WfjRun { id?: string; status: string; node: string; name?: string | null; email?: string | null; updated_at?: string | null }
export interface WfjSend { wf_node: string | null; status: string; opened_at: string | null; clicked_at: string | null; replied_at: string | null }

const I = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const IC: Record<string, ReactNode> = {
  start: I("M13 2L3 14h9l-1 8 10-12h-9z"), mail: I("M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6"),
  wait: I("M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2"), task: I("M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"),
  end: I("M5 22V4M5 4h11l-2 4 2 4H5"), reply: I("M9 17l-5-5 5-5M4 12h11a5 5 0 0 1 5 5v2"),
  eye: I("M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"),
  none: I("M3 3l18 18M10.6 10.6a3 3 0 0 0 4.2 4.2M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7a10.6 10.6 0 0 0 5.4-1.6M9.9 5.1A10.9 10.9 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1"),
  search: I("M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3"), x: I("M6 6l12 12M18 6L6 18"),
};
const LANES: { k: WfLane; label: string; tone: JrLane["tone"] }[] = [
  { k: "replied", label: "Replied", tone: "lane-replied" }, { k: "opened", label: "Opened, no reply", tone: "lane-opened" }, { k: "none", label: "Didn't open", tone: "lane-none" },
];
/** a task's title without its fields ({{full_name}}…), as words */
const clean = (t: string) => {
  const x = t.replace(/\{\{[^}]+\}\}/g, " ").replace(/\s{2,}/g, " ").replace(/^[\s—–\-:,]+/, "").replace(/\s+(at|with|for|to|of)\s*$/i, "").trim();
  return x ? x[0].toUpperCase() + x.slice(1) : "A task";
};
const pc = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const ago = (iso?: string | null) => {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 60 ? `${Math.max(1, m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

export default function WfJourney({ flow, runs, sends, startText, tplName }: {
  flow: WfNode[]; runs: WfjRun[]; sends: WfjSend[]; startText: string; tplName: (id?: string) => string;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const qn = q.trim().toLowerCase();
  const who = (r: WfjRun) => r.name || r.email || "Someone";
  const hit = (r: WfjRun) => !!qn && `${r.name ?? ""} ${r.email ?? ""}`.toLowerCase().includes(qn);

  const m = useMemo(() => {
    const N = runs.length;
    // where a run is: its place on the main road (k), or in a lane after the check (branch + 1 + j)
    const branchAt = flow.findIndex((n) => n.type === "branch");
    const main = branchAt >= 0 ? flow.slice(0, branchAt + 1) : flow.filter((n) => n.type !== "stop");
    // after the check, a lane's steps come first, then the steps after it (where the lanes join)
    const laneMax = branchAt >= 0 ? Math.max(0, ...LANES.map((ln) => (flow[branchAt].paths?.[ln.k] ?? []).filter((n) => n.type !== "stop").length)) : 0;
    const posOf = (ptr: string) => {
      const p = ptr.split("/");
      if (p.length >= 3) return Number(p[0]) + 1 + Number(p[2] ?? 0);
      const k = Number(p[0]) || 0;
      return branchAt >= 0 && k > branchAt ? branchAt + 1 + laneMax + (k - branchAt - 1) : k;
    };
    const sentAt = (ptr: string) => sends.filter((s) => s.status === "sent" && s.wf_node === ptr);
    const atNow = (ptr: string) => runs.filter((r) => r.status === "active" && r.node === ptr);
    const passed = (pos: number) => runs.filter((r) => posOf(r.node || "0") >= pos).length;
    const label = (n: WfNode) => n.type === "email" ? tplName(n.template_id) : n.type === "task" ? clean(n.title || "A task") : n.type === "branch" ? `Wait ${n.days ?? 0} d & check` : "End";
    const stopOf = (n: WfNode, ptr: string, pos: number): JrStop & { ptr: string; people: WfjRun[] } => {
      const s = sentAt(ptr); const here = atNow(ptr);
      const reached = n.type === "email" ? Math.max(s.length, passed(pos + 1)) : passed(pos);
      const opened = s.filter((x) => x.opened_at).length, replied = s.filter((x) => x.replied_at).length;
      return {
        key: ptr, ptr, people: here, label: label(n), icon: n.type === "email" ? IC.mail : n.type === "task" ? IC.task : n.type === "branch" ? IC.wait : IC.end,
        tone: n.type === "email" ? "mail" : n.type === "task" ? "task" : n.type === "branch" ? "wait" : "end", reached,
        sub: n.type === "email" ? (s.length ? `${pc(opened, s.length)}% opened · ${replied} repl${replied === 1 ? "y" : "ies"}` : "nothing sent yet") : n.type === "task" ? "a task for the team" : n.type === "branch" ? "then three ways" : "",
        park: here.length ? { label: `${here.length} here now`, people: [] } : undefined,
      };
    };
    const finished = runs.filter((r) => r.status !== "active");
    const startStop = { key: "start", ptr: "start", people: [] as WfjRun[], label: "Started", icon: IC.start, tone: "start" as const, reached: N, sub: startText, park: undefined };
    const stops = [startStop, ...main.map((n, i) => stopOf(n, String(i), i))];
    let lanes: (JrLane & { stopsX: (JrStop & { ptr: string; people: WfjRun[] })[] })[] = [];
    const after: (JrStop & { ptr: string; people: WfjRun[] })[] = [];
    if (branchAt >= 0) {
      const b = flow[branchAt];
      lanes = LANES.map((ln) => {
        const pre = `${branchAt}/${ln.k}/`;
        const inLane = runs.filter((r) => (r.node || "").startsWith(pre));
        const ls = (b.paths?.[ln.k] ?? []).filter((n) => n.type !== "stop").map((n, j) => {
          const ptr = `${pre}${j}`; const st = stopOf(n, ptr, branchAt + 1 + j);
          // in a lane, "reached" counts the lane's own people only
          const after = inLane.filter((r) => Number((r.node || "").split("/")[2] ?? 0) >= j).length;
          return { ...st, reached: n.type === "email" ? Math.max(sentAt(ptr).length, after) : after };
        });
        const doneHere = inLane.filter((r) => r.status !== "active");
        const ends = (b.paths?.[ln.k] ?? []).some((n) => n.type === "stop") || branchAt === flow.length - 1;
        if (doneHere.length || (!ls.length && ends)) ls.push({ key: `${pre}end`, ptr: `${pre}end`, people: doneHere, label: "Finished", icon: ln.k === "replied" ? IC.reply : ln.k === "opened" ? IC.eye : IC.none, tone: ln.tone, reached: doneHere.length, sub: "", park: doneHere.length ? { label: `${doneHere.length} finished`, people: [] } : undefined, goal: ln.k === "replied" });
        if (ls[0]) ls[0] = { ...ls[0], tag: `${ln.label} · ${inLane.length}` };
        return { key: ln.k, label: ln.label, tone: ln.tone, reached: inLane.length, stops: ls, stopsX: ls };
      });
      // the steps after the check (every lane goes on to them unless it ends), then the end
      flow.slice(branchAt + 1).filter((n) => n.type !== "stop").forEach((n, j) => { const k = branchAt + 1 + j; after.push(stopOf(n, String(k), posOf(String(k)))); });
      if (after.length) {
        const fin = runs.filter((r) => r.status !== "active" && !(r.node || "").includes("/"));
        after.push({ key: "end", ptr: "end", people: fin, label: "Finished", icon: IC.end, tone: "end" as any, reached: fin.length, sub: "", park: fin.length ? { label: `${fin.length} finished`, people: [] } : undefined, goal: true } as any);
      }
    } else {
      stops.push({ key: "end", ptr: "end", people: finished, label: "Finished", icon: IC.end, tone: "end" as any, reached: finished.length, sub: N ? `${pc(finished.length, N)}% done` : "", park: finished.length ? { label: `${finished.length} finished`, people: [] } : undefined, goal: true } as any);
    }
    return { N, stops, lanes, after, posOf };
  }, [flow, runs, sends, startText, tplName]);

  const all = [...m.stops, ...m.lanes.flatMap((l) => l.stopsX), ...m.after];
  const found = qn ? runs.filter(hit) : [];
  const focusTo = found.length ? Math.max(...found.map((r) => Math.min(m.stops.length - 1, m.posOf(r.node || "0") + 1))) : null;
  const toJr = (s: (typeof all)[number]): JrStop => ({
    ...s, hit: !!found.length && s.people.some(hit),
    park: s.park ? { ...s.park, selected: sel === s.key, tone: s.tone, people: s.people.map((r, i) => ({ id: r.id ?? `${s.key}-${i}`, name: who(r), hit: hit(r), title: `${who(r)}${r.email && r.name ? ` · ${r.email}` : ""}` })) } : undefined,
  });
  const cur = sel ? all.find((s) => s.key === sel) ?? null : null;
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (sel) listRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [sel]);
  const list = found.length ? found : cur?.people ?? [];

  return (
    <div className="wfj">
      <div className="wfj-bar">
        <label className="wfj-search">{IC.search}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find someone" aria-label="Find someone" />{q && <button type="button" onClick={() => setQ("")} aria-label="Clear">{IC.x}</button>}</label>
        <span className="wfj-figs">
          <span><b>{m.N}</b>started</span>
          <span><b>{runs.filter((r) => r.status === "active").length}</b>on the way</span>
          <span><b>{runs.filter((r) => r.status !== "active").length}</b>finished</span>
        </span>
      </div>
      <div className="wfj-map">
        {m.N ? (
          <JourneyRoad total={m.N} stops={m.stops.map(toJr)} lanes={m.lanes.map((l) => ({ key: l.key, label: l.label, tone: l.tone, reached: l.reached, stops: l.stopsX.map(toJr) }))}
            after={m.after.map(toJr)} focusTo={focusTo} onStop={(s) => setSel(s.key)} onPark={(s) => setSel(s.key)} onPerson={() => {}} />
        ) : <div className="wfj-empty"><b>Nobody has started it yet</b><span>Once someone does, you'll see here where everyone is on the way.</span></div>}
      </div>
      {(cur || found.length > 0) && (
        <div className="wfj-list" ref={listRef}>
          <header><b>{found.length ? `${found.length} found` : cur?.label}</b><span>{found.length ? "" : `${list.length} ${cur?.key.endsWith("end") || cur?.key === "end" ? "finished here" : "here now"}`}</span>
            <button type="button" onClick={() => { setSel(null); setQ(""); }} aria-label="Close">{IC.x}</button></header>
          <div className="wfj-rows">
            {list.map((r, i) => (
              <span key={r.id ?? i} className={`wfj-row ${hit(r) ? "is-hit" : ""}`}>
                <i>{who(r).split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}</i>
                <span><b>{who(r)}</b><em>{r.email && r.name ? r.email : r.status === "active" ? "on the way" : r.status}{r.updated_at ? ` · ${ago(r.updated_at)}` : ""}</em></span>
              </span>
            ))}
            {!list.length && <p>Nobody here.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
