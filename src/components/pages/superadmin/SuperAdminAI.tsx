import { useEffect, useMemo, useState } from "react";
import { Sparkles, CheckCircle2, AlertTriangle, RefreshCw, Zap, KeyRound } from "lucide-react";
import { supabase } from "../../api/supabase";
import { NumInput } from "../../framework/NumInput";
import Select from "../../framework/Select";
import { fmtAgo, fmtNum } from "../../api/superadminApi";
import { Head, Card, Kpi, Note, Empty, colorOf } from "./SuperAdminHome";
import "./SuperAdminAI.css";

/* =====================================================================
   The console's AI page (BASE 2026-11-30, sql 169 · edge function ai-gateway).
   Which companies may use Claude, how much each may spend a month (in €), what they spent,
   what a call costs (the price list) and whether the key works. Every company starts OFF:
   a company without a row in ai_tenant_settings can't use AI. When a company reaches its
   limit, its AI stops until the next month (or until the limit is raised here).
   ===================================================================== */

interface Row { tenant_id: string; name: string; enabled: boolean; monthly_limit_eur: number; used_eur: number; calls: number; tokens: number; last_at: string | null }
interface Price { prefix: string; input: number; output: number }
interface Plat { usd_to_eur: number; prices: Price[]; platform_budget_eur: number; default_model: string }
interface Call { id: number; tenant_id: string | null; feature: string; model: string; input_tokens: number; output_tokens: number; cost_eur: number | null; at: string }

const eur = (v: number, d = 2) => `${(Number(v) || 0).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d })} €`;
const MODELS = ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5", "claude-fable-5-1"];
const FEATURE: Record<string, string> = {
  website: "Website builder", proposal_template: "Proposal templates", contract_extract: "Contract reading", marketing_write: "Marketing writer",
  connection_test: "Connection test", invoice_blueprint: "Invoice blueprints",
};
const DEFAULT_LIMIT = 10;

export default function SuperAdminAI() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [plat, setPlat] = useState<Plat | null>(null);
  const [calls, setCalls] = useState<Call[]>([]);
  const [status, setStatus] = useState<{ has_key: boolean; model: string } | null>(null);
  const [err, setErr] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [test, setTest] = useState<{ busy: boolean; ok?: boolean; text?: string }>({ busy: false });
  const [platDraft, setPlatDraft] = useState<Plat | null>(null);
  const [platMsg, setPlatMsg] = useState<string | null>(null);

  const load = async () => {
    setErr("");
    const [a, b, c, d] = await Promise.all([
      supabase.rpc("ai_month_spend"),
      supabase.from("ai_platform").select("usd_to_eur, prices, platform_budget_eur, default_model").eq("id", 1).maybeSingle(),
      supabase.from("platform_ai_usage").select("id, tenant_id, feature, model, input_tokens, output_tokens, cost_eur, at").order("at", { ascending: false }).limit(40),
      supabase.functions.invoke("ai-gateway", { body: { action: "status" } }),
    ]);
    if (a.error) { setErr(/ai_month_spend|does not exist/i.test(a.error.message) ? "The AI tables aren't in the database yet (sql 169)." : a.error.message); setRows([]); return; }
    const rs = ((a.data ?? []) as any[]).map((r) => ({ ...r, monthly_limit_eur: Number(r.monthly_limit_eur) || 0, used_eur: Number(r.used_eur) || 0, calls: Number(r.calls) || 0, tokens: Number(r.tokens) || 0 })) as Row[];
    setRows(rs);
    setLimits(Object.fromEntries(rs.map((r) => [r.tenant_id, r.monthly_limit_eur])));
    if (b.data) { const p = { ...(b.data as any), usd_to_eur: Number((b.data as any).usd_to_eur) || 0.92, platform_budget_eur: Number((b.data as any).platform_budget_eur) || 0 } as Plat; setPlat(p); setPlatDraft(p); }
    setCalls(((c.data ?? []) as Call[]));
    setStatus(d.data && !d.error ? { has_key: !!(d.data as any).has_key, model: String((d.data as any).model ?? "") } : null);
  };
  useEffect(() => { void load(); }, []);

  const save = async (id: string, patch: { enabled?: boolean; monthly_limit_eur?: number }) => {
    const cur = rows?.find((r) => r.tenant_id === id);
    if (!cur) return;
    const next = { enabled: patch.enabled ?? cur.enabled, monthly_limit_eur: patch.monthly_limit_eur ?? limits[id] ?? cur.monthly_limit_eur };
    // switching on with no limit: start at 10 € so it can't run away
    if (patch.enabled && !next.monthly_limit_eur) next.monthly_limit_eur = DEFAULT_LIMIT;
    setBusyId(id);
    const { error } = await supabase.from("ai_tenant_settings").upsert({ tenant_id: id, ...next, updated_at: new Date().toISOString() });
    setBusyId(null);
    if (error) { setErr(error.message); return; }
    setRows((rs) => rs && rs.map((r) => (r.tenant_id === id ? { ...r, ...next } : r)));
    setLimits((l) => ({ ...l, [id]: next.monthly_limit_eur }));
  };

  const runTest = async () => {
    setTest({ busy: true });
    const { data, error } = await supabase.functions.invoke("ai-gateway", { body: { action: "test" } });
    const r = (data ?? {}) as any;
    if (error || !r.ok) setTest({ busy: false, ok: false, text: String(r.error ?? (error as any)?.message ?? "No answer.") });
    else setTest({ busy: false, ok: true, text: `${r.model} answered in ${(r.ms / 1000).toFixed(1)} s` });
    void load();
  };

  const savePlat = async () => {
    if (!platDraft) return;
    setPlatMsg(null);
    const { error } = await supabase.from("ai_platform").update({ ...platDraft, updated_at: new Date().toISOString() }).eq("id", 1);
    if (error) { setPlatMsg(error.message); return; }
    setPlat(platDraft); setPlatMsg("Saved. New calls are priced with it."); void load();
  };

  const tot = useMemo(() => {
    const rs = rows ?? [];
    return { used: rs.reduce((a, r) => a + r.used_eur, 0), calls: rs.reduce((a, r) => a + r.calls, 0), on: rs.filter((r) => r.enabled).length, all: rs.length,
      allowed: rs.filter((r) => r.enabled).reduce((a, r) => a + r.monthly_limit_eur, 0) };
  }, [rows]);
  const nameOf = (id: string | null) => rows?.find((r) => r.tenant_id === id)?.name ?? "—";
  const budget = plat?.platform_budget_eur ?? 0;
  const month = new Date().toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const platDirty = JSON.stringify(plat) !== JSON.stringify(platDraft);

  return (
    <>
      <Head kicker="Platform console" title="AI" sub={`Who may use Claude, and how much each company may spend · ${month}`}
        right={<button className="sa-btn" onClick={() => void runTest()} disabled={test.busy}><Zap size={15} strokeWidth={2} className={test.busy ? "sa-spin" : ""} /> <span>{test.busy ? "Testing…" : "Test the connection"}</span></button>}>
        <div className="sa-kpis is-4">
          <Kpi label="Spent this month" value={eur(tot.used)} meter={budget ? tot.used / budget : undefined} sub={budget ? `of your ${eur(budget, 0)} budget` : "No platform budget set"} />
          <Kpi label="Companies with AI" value={<>{tot.on}<small>/{tot.all}</small></>} sub={tot.on ? `Up to ${eur(tot.allowed, 0)} a month between them` : "All switched off"} />
          <Kpi label="Calls this month" value={fmtNum(tot.calls)} sub="Every request to Claude" />
          <Kpi label="Claude" value={status ? (status.has_key ? "Connected" : "No key") : "…"} tone={status && !status.has_key ? "warn" : undefined}
            sub={status?.has_key ? `Default model ${status.model}` : "Add the ANTHROPIC_API_KEY secret"} />
        </div>
      </Head>
      {err && <div className="sa-alert">{err}</div>}
      {test.text && <div className={`sa-alert ${test.ok ? "is-ok" : ""}`}>{test.ok ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />} {test.ok ? "Claude answers: " : "The test failed: "}{test.text}</div>}
      {status && !status.has_key && (
        <Card title="Connect Claude" sub="Once, for the whole platform" className="sa-ai-connect">
          <ol className="sa-ai-steps">
            <li><b>Create an API key</b> in console.anthropic.com › Settings › API keys (a workspace just for Next is a good idea).</li>
            <li><b>Add it to Supabase</b>: your project › Edge Functions › Secrets › name <code>ANTHROPIC_API_KEY</code>, value: the key. Never paste it anywhere else.</li>
            <li><b>Come back here</b> and press <i>Test the connection</i>. Optional: an Admin key (<code>ANTHROPIC_ADMIN_KEY</code>, Cost sources) brings Anthropic's real bill into Costs.</li>
          </ol>
        </Card>
      )}

      <Card title="Companies" sub="AI is off for every company until you switch it on. A company that reaches its limit stops until next month (or until you raise it)."
        right={<button className="sa-btn" onClick={() => void load()}><RefreshCw size={15} strokeWidth={2} /> <span>Refresh</span></button>}>
        {!rows ? <Empty>Loading…</Empty> : !rows.length ? <Empty>No companies.</Empty> : (
          <div className="sa-tablewrap">
            <table className="sa-table sa-ai-table">
              <thead><tr><th>Company</th><th>AI</th><th>Monthly limit</th><th className="sa-ai-usecol">Used in {month.split(" ")[0]}</th><th className="is-num">Calls</th><th className="is-num">Last used</th></tr></thead>
              <tbody>
                {rows.map((r, i) => {
                  const pct = r.monthly_limit_eur ? r.used_eur / r.monthly_limit_eur : 0;
                  const lim = limits[r.tenant_id] ?? r.monthly_limit_eur;
                  const dirty = lim !== r.monthly_limit_eur;
                  return (
                    <tr key={r.tenant_id} className={r.enabled ? "" : "is-off"}>
                      <td><span className="sa-ai-co"><i style={{ background: colorOf(i) }}>{r.name.trim()[0]?.toUpperCase()}</i><b>{r.name}</b></span></td>
                      <td>
                        <button type="button" role="switch" aria-checked={r.enabled} className={`sa-ai-sw ${r.enabled ? "is-on" : ""}`} disabled={busyId === r.tenant_id}
                          onClick={() => void save(r.tenant_id, { enabled: !r.enabled })} title={r.enabled ? "Switch AI off" : "Switch AI on"}><i /><span>{r.enabled ? "On" : "Off"}</span></button>
                      </td>
                      <td>
                        <span className="sa-ai-lim">
                          <span className="sa-nf-in"><NumInput type="number" min={0} step={5} value={lim} onChange={(e) => setLimits((l) => ({ ...l, [r.tenant_id]: Math.max(0, Number(e.target.value) || 0) }))}
                            onKeyDown={(e) => { if (e.key === "Enter") void save(r.tenant_id, { monthly_limit_eur: lim }); }} /><i>€ / month</i></span>
                          {dirty && <button className="sa-btn is-primary is-sm" onClick={() => void save(r.tenant_id, { monthly_limit_eur: lim })} disabled={busyId === r.tenant_id}>Save</button>}
                        </span>
                      </td>
                      <td className="sa-ai-usecol">
                        <span className={`sa-ai-use ${pct >= 1 ? "is-out" : pct >= 0.8 ? "is-near" : ""}`}>
                          <b>{eur(r.used_eur)}</b><small>{r.monthly_limit_eur ? `${Math.round(pct * 100)}% of ${eur(r.monthly_limit_eur, 0)}` : "no limit set"}</small>
                          <span className="sa-meter"><i style={{ width: `${Math.max(1.5, Math.min(100, pct * 100))}%` }} /></span>
                        </span>
                      </td>
                      <td className="is-num">{fmtNum(r.calls)}</td>
                      <td className="is-num is-dim">{r.last_at ? fmtAgo(r.last_at) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="sa-row">
        <Card title="Latest calls" sub="Every request to Claude, by any company">
          {calls.length ? (
            <table className="sa-table is-plain">
              <thead><tr><th>When</th><th>Company</th><th>What</th><th className="is-num">Tokens</th><th className="is-num">Cost</th></tr></thead>
              <tbody>{calls.map((c) => (
                <tr key={c.id}>
                  <td className="is-dim">{fmtAgo(c.at)}</td>
                  <td>{nameOf(c.tenant_id)}</td>
                  <td>{FEATURE[c.feature] ?? c.feature.replace(/_/g, " ")}<small className="sa-ai-model">{c.model}</small></td>
                  <td className="is-num">{fmtNum(c.input_tokens + c.output_tokens)}</td>
                  <td className="is-num">{eur(Number(c.cost_eur) || 0, 3)}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : <Empty>No AI calls yet.</Empty>}
        </Card>

        <Card title="What a call costs" sub="Claude's list prices in $ per million tokens, turned into €. Used to count each company's spend."
          right={<button className="sa-btn is-primary" onClick={() => void savePlat()} disabled={!platDirty}>Save</button>}>
          {platDraft ? (
            <div className="sa-ai-plat">
              {platMsg && <div className="sa-alert is-ok">{platMsg}</div>}
              <div className="sa-form is-3">
                <label className="sa-nf"><span>Your budget for all companies</span>
                  <span className="sa-nf-in"><NumInput type="number" min={0} step={10} value={platDraft.platform_budget_eur} onChange={(e) => setPlatDraft({ ...platDraft, platform_budget_eur: Number(e.target.value) || 0 })} /><i>€ / month</i></span>
                  <small>Your Anthropic credits per month (0 = none)</small></label>
                <label className="sa-nf"><span>1 $ is</span>
                  <span className="sa-nf-in"><NumInput type="number" min={0} step={0.01} value={platDraft.usd_to_eur} onChange={(e) => setPlatDraft({ ...platDraft, usd_to_eur: Number(e.target.value) || 0 })} /><i>€</i></span>
                  <small>Exchange rate for the prices</small></label>
                <label className="sa-nf"><span>Default model</span>
                  <Select value={platDraft.default_model} onChange={(v) => setPlatDraft({ ...platDraft, default_model: v })} options={MODELS.map((m) => ({ value: m, label: m }))} />
                  <small>For new AI features</small></label>
              </div>
              <table className="sa-table is-plain sa-ai-prices">
                <thead><tr><th>Model (starts with)</th><th className="is-num">Input $ / M</th><th className="is-num">Output $ / M</th><th className="is-num">1,000 words ≈</th></tr></thead>
                <tbody>{platDraft.prices.map((p, i) => (
                  <tr key={i}>
                    <td><code>{p.prefix}</code></td>
                    <td className="is-num"><NumInput type="number" min={0} step={0.1} value={p.input} onChange={(e) => setPlatDraft({ ...platDraft, prices: platDraft.prices.map((x, j) => (j === i ? { ...x, input: Number(e.target.value) || 0 } : x)) })} /></td>
                    <td className="is-num"><NumInput type="number" min={0} step={0.1} value={p.output} onChange={(e) => setPlatDraft({ ...platDraft, prices: platDraft.prices.map((x, j) => (j === i ? { ...x, output: Number(e.target.value) || 0 } : x)) })} /></td>
                    <td className="is-num is-dim">{eur(((1300 * p.input + 1300 * p.output) / 1e6) * platDraft.usd_to_eur, 3)}</td>
                  </tr>
                ))}</tbody>
              </table>
              <Note>Prices from Anthropic's pricing page (Nov 2026). The last column is a rough cost for reading and writing about 1,000 words.</Note>
            </div>
          ) : <Empty>Loading…</Empty>}
        </Card>
      </div>
      <p className="sa-ai-foot"><KeyRound size={13} /> The key lives only in Supabase's secrets; the app never sees it. <Sparkles size={13} /> AI features check the company's switch and limit before every call.</p>
    </>
  );
}
