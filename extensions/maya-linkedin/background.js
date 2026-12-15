/* Maya — mensajes directos — background (Base, SQL 213 → 217, 2026-12-15).
   Every minute: if it's this Chrome's turn, asks the "maya-linkedin" function for one action, runs it in its own tab
   (in the background, never the tab you're using) on LinkedIn, Instagram, Facebook, X or TikTok, and reports what
   happened. The server decides the pace (hours, days, a few minutes between actions, each network's daily limits);
   this only obeys. Any warning, security check or sign-out stops that network and tells Maya — it never tries to get
   past one. LinkedIn runs content.js; the other networks nets.js. */
const VERSION = chrome.runtime.getManifest().version;
const get = (k) => chrome.storage.local.get(k);
const set = (o) => chrome.storage.local.set(o);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);

function decode(code) {
  const s = String(code || "").trim().replace(/-/g, "+").replace(/_/g, "/");
  const o = JSON.parse(decodeURIComponent(escape(atob(s + "===".slice((s.length + 3) % 4)))));
  if (!o.u || !o.a || !o.t) throw new Error("Código no válido");
  return o;
}
async function api(body) {
  const { conn } = await get("conn");
  if (!conn) throw Object.assign(new Error("Sin conectar"), { code: "unpaired" });
  const r = await fetch(`${conn.u}/functions/v1/maya-linkedin`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: conn.a, Authorization: `Bearer ${conn.a}`, "x-maya-device": conn.t },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.code === "unpaired") { await set({ conn: null, status: { text: "Desconectada: pega un código nuevo.", at: Date.now() } }); throw Object.assign(new Error(j.error), { code: "unpaired" }); }
  if (j.error) throw new Error(j.error);
  return j;
}
async function status(text, extra = {}) { await set({ status: { text, at: Date.now(), ...extra } }); }

/* the work tab: one tab of its own, opened in the background */
async function workTab(url) {
  const { tabId } = await get("tabId");
  let tab = null;
  if (tabId) { try { tab = await chrome.tabs.get(tabId); } catch { tab = null; } }
  if (tab) await chrome.tabs.update(tab.id, { url, autoDiscardable: false });
  else { tab = await chrome.tabs.create({ url, active: false, pinned: false }); await set({ tabId: tab.id }); try { await chrome.tabs.update(tab.id, { autoDiscardable: false }); } catch { /* old Chrome */ } }
  await new Promise((resolve) => {
    const t = setTimeout(done, 45000);
    function done() { clearTimeout(t); chrome.tabs.onUpdated.removeListener(on); resolve(); }
    function on(id, info) { if (id === tab.id && info.status === "complete") done(); }
    chrome.tabs.onUpdated.addListener(on);
  });
  await sleep(rnd(3500, 7000));          // let the page settle, as a person would
  return chrome.tabs.get(tab.id);
}
const netOfUrl = (u) => /linkedin\.com/i.test(u) ? "linkedin" : /instagram\.com/i.test(u) ? "instagram" : /(facebook|messenger)\.com/i.test(u) ? "facebook" : /(\/\/|\.)(x|twitter)\.com/i.test(u) ? "x" : /tiktok\.com/i.test(u) ? "tiktok" : null;
const NET_NAME = { linkedin: "LinkedIn", instagram: "Instagram", facebook: "Facebook", x: "X", tiktok: "TikTok" };
async function inTab(tabId, act) {
  const li = (act.network || "linkedin") === "linkedin";
  await chrome.scripting.executeScript({ target: { tabId }, files: [li ? "content.js" : "nets.js"] });
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: (a, l) => (l ? window.__maya : window.__mayaNets).run(a), args: [act, li] });
  return res?.result ?? { ok: false, code: "no_result", error: "El script no devolvió nada." };
}
function guardUrl(url) {
  const u = String(url || "");
  if (/linkedin\.com\/(checkpoint|challenge)|instagram\.com\/challenge|facebook\.com\/checkpoint|x\.com\/account\/access/i.test(u)) return { kind: "checkpoint", detail: u };
  if (/linkedin\.com\/(login|uas\/login|authwall|signup)|instagram\.com\/accounts\/login|facebook\.com\/login|x\.com\/i\/flow\/login|tiktok\.com\/login/i.test(u)) return { kind: "signed_out", detail: u };
  return null;
}

let running = false;
async function tick() {
  if (running) return;
  const { conn, pausedHere, nextAt, sentHello } = await get(["conn", "pausedHere", "nextAt", "sentHello"]);
  if (!conn || pausedHere) return;
  if (nextAt && Date.now() < nextAt) return;
  running = true;
  try {
    if (!sentHello) { const h = await api({ action: "hello", version: VERSION }); await set({ sentHello: true, server: h }); }
    const r = await api({ action: "next" });
    if (r.wait) {
      await set({ nextAt: Date.now() + Math.max(30, r.wait) * 1000 });
      const why = { off: "Maya › Mensajes está apagado.", paused: "En pausa (míralo en Maya › Mensajes).", outside_hours: "Fuera del horario.", pace: "Esperando, a ritmo de persona.", daily_limit: "Límite de hoy alcanzado.", nothing_due: "Nada pendiente ahora." }[r.why] || "Esperando.";
      await status(why);
      return;
    }
    const act = r.act;
    const net = act.network || "linkedin";
    await status(`${NET_NAME[net] || net}: ${act.kind === "invite" ? (net === "linkedin" ? "invitando" : "siguiendo") : act.kind === "message" ? "escribiendo" : "mirando"} a ${act.name || "alguien"}…`);
    const tab = await workTab(act.url);
    const bad = guardUrl(tab.url);
    if (bad) { await api({ action: "alert", network: net, ...bad }); await api({ action: "done", id: act.id, ok: false, code: "stopped", error: bad.kind }); await status(`Parada: ${NET_NAME[net] || net} pide atención. Revisa Maya › Mensajes.`); return; }
    let res;
    try { res = await inTab(tab.id, act); } catch (e) { res = { ok: false, code: "script", error: String(e?.message || e) }; }
    if (net === "linkedin" && res.me && !(await get("liName")).liName) { await set({ liName: res.me }); try { await api({ action: "hello", li_name: res.me, version: VERSION }); } catch { /* next time */ } }
    if (res.alert) await api({ action: "alert", network: net, kind: res.alert, detail: res.error || "" });
    await api({ action: "done", id: act.id, ok: !!res.ok, code: res.code || null, error: res.error || null, data: res.data || null });
    await status(res.ok ? `${NET_NAME[net] || net} · hecho: ${act.kind === "invite" ? (net === "linkedin" ? "invitación a" : "siguiendo a") : act.kind === "message" ? "mensaje a" : "revisado"} ${act.name || ""}` : `${NET_NAME[net] || net} · no se pudo (${res.code || "error"}): ${res.error || ""}`, { last: { kind: act.kind, name: act.name, ok: !!res.ok, network: net } });
  } catch (e) {
    await set({ nextAt: Date.now() + 5 * 60 * 1000 });
    await status(`Error: ${String(e?.message || e)}`);
  } finally { running = false; }
}

chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("tick", { periodInMinutes: 1 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create("tick", { periodInMinutes: 1 }));
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "tick") tick(); });

chrome.runtime.onMessage.addListener((m, _s, reply) => {
  (async () => {
    if (m.type === "pair") {
      const conn = decode(m.code);
      await set({ conn, sentHello: false, nextAt: 0, pausedHere: false });
      const h = await api({ action: "hello", version: VERSION });
      await set({ sentHello: true, server: h });
      chrome.alarms.create("tick", { periodInMinutes: 1 });
      await status("Conectada.");
      return { ok: true, server: h };
    }
    if (m.type === "unpair") { await set({ conn: null, sentHello: false, server: null }); await status("Desconectada."); return { ok: true }; }
    if (m.type === "pause") { await set({ pausedHere: !!m.on }); await status(m.on ? "En pausa en este Chrome." : "Reanudada."); if (!m.on) await set({ nextAt: 0 }); return { ok: true }; }
    if (m.type === "now") { await set({ nextAt: 0 }); tick(); return { ok: true }; }
    if (m.type === "test") {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const net = netOfUrl(tab?.url || "");
      if (!tab || !net || (net === "linkedin" && !/linkedin\.com\/in\//.test(tab.url || ""))) return { ok: false, error: "Abre el perfil de alguien en LinkedIn, Instagram, Facebook, X o TikTok y vuelve a probar." };
      return await inTab(tab.id, { kind: "probe", network: net });
    }
    if (m.type === "state") return await get(["conn", "status", "server", "pausedHere", "liName", "nextAt"]);
    return { ok: false };
  })().then(reply, (e) => reply({ ok: false, error: String(e?.message || e) }));
  return true;
});
