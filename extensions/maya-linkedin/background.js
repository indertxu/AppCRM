/* Maya para LinkedIn — background (Base, SQL 213, 2026-12-15).
   Every minute: if it's this Chrome's turn, asks the "maya-linkedin" function for one action, runs it in its own
   LinkedIn tab (in the background, never the tab you're using), and reports what happened. The server decides the
   pace (hours, days, a few minutes between actions, daily limits); this only obeys. Any LinkedIn warning, security
   check or sign-out stops everything and tells Maya — it never tries to get past one. */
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
async function inTab(tabId, act) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: (a) => window.__maya.run(a), args: [act] });
  return res?.result ?? { ok: false, code: "no_result", error: "El script no devolvió nada." };
}
function guardUrl(url) {
  const u = String(url || "");
  if (/linkedin\.com\/(checkpoint|challenge)/i.test(u)) return { kind: "checkpoint", detail: u };
  if (/linkedin\.com\/(login|uas\/login|authwall|signup)/i.test(u)) return { kind: "signed_out", detail: u };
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
      const why = { off: "Maya › LinkedIn está apagado.", paused: "En pausa (míralo en Maya › LinkedIn).", outside_hours: "Fuera del horario.", pace: "Esperando, a ritmo de persona.", daily_limit: "Límite de hoy alcanzado.", nothing_due: "Nada pendiente ahora." }[r.why] || "Esperando.";
      await status(why);
      return;
    }
    const act = r.act;
    await status(`${act.kind === "invite" ? "Invitando" : act.kind === "message" ? "Escribiendo" : "Mirando"} a ${act.name || "alguien"}…`);
    const tab = await workTab(act.url);
    const bad = guardUrl(tab.url);
    if (bad) { await api({ action: "alert", ...bad }); await api({ action: "done", id: act.id, ok: false, code: "stopped", error: bad.kind }); await status("Parada: LinkedIn pide atención. Revisa Maya › LinkedIn."); return; }
    let res;
    try { res = await inTab(tab.id, act); } catch (e) { res = { ok: false, code: "script", error: String(e?.message || e) }; }
    if (res.me && !(await get("liName")).liName) { await set({ liName: res.me }); try { await api({ action: "hello", li_name: res.me, version: VERSION }); } catch { /* next time */ } }
    if (res.alert) await api({ action: "alert", kind: res.alert, detail: res.error || "" });
    await api({ action: "done", id: act.id, ok: !!res.ok, code: res.code || null, error: res.error || null, data: res.data || null });
    await status(res.ok ? `Hecho: ${act.kind === "invite" ? "invitación a" : act.kind === "message" ? "mensaje a" : "revisado"} ${act.name || ""}` : `No se pudo (${res.code || "error"}): ${res.error || ""}`, { last: { kind: act.kind, name: act.name, ok: !!res.ok } });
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
      if (!tab || !/linkedin\.com\/in\//.test(tab.url || "")) return { ok: false, error: "Abre el perfil de alguien en LinkedIn y vuelve a probar." };
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.__maya.run({ kind: "probe" }) });
      return res?.result ?? { ok: false, error: "Sin respuesta" };
    }
    if (m.type === "state") return await get(["conn", "status", "server", "pausedHere", "liName", "nextAt"]);
    return { ok: false };
  })().then(reply, (e) => reply({ ok: false, error: String(e?.message || e) }));
  return true;
});
