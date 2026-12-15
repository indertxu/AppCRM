const $ = (id) => document.getElementById(id);
const send = (m) => new Promise((r) => chrome.runtime.sendMessage(m, r));
async function paint() {
  const s = await send({ type: "state" });
  const paired = !!s?.conn;
  $("pair").hidden = paired; $("live").hidden = !paired;
  if (!paired) return;
  const srv = s.server || {};
  const on = srv.on && !srv.paused && !s.pausedHere;
  $("dot").className = `dot ${on ? "on" : srv.paused ? "warn" : ""}`;
  $("state").textContent = s.pausedHere ? "En pausa en este Chrome" : srv.paused ? `En pausa: ${srv.paused}` : srv.on ? `Activa${s.liName ? ` · ${s.liName}` : ""}` : "Conectada · apagada en Maya › Mensajes";
  $("last").textContent = s.status ? `${s.status.text} · ${new Date(s.status.at).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}` : "";
  $("pause").textContent = s.pausedHere ? "Reanudar aquí" : "Pausar aquí";
  $("pause").dataset.on = s.pausedHere ? "1" : "";
}
$("doPair").onclick = async () => { const r = await send({ type: "pair", code: $("code").value }); if (!r?.ok) alert(r?.error || "No se pudo conectar"); paint(); };
$("unpair").onclick = async () => { await send({ type: "unpair" }); paint(); };
$("pause").onclick = async () => { await send({ type: "pause", on: !$("pause").dataset.on }); paint(); };
$("now").onclick = async () => { await send({ type: "now" }); setTimeout(paint, 1500); };
$("test").onclick = async () => { $("out").textContent = "Mirando la pestaña…"; const r = await send({ type: "test" }); $("out").textContent = JSON.stringify(r?.data ?? r, null, 1); };
paint(); setInterval(paint, 4000);
