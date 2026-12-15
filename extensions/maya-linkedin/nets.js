/* Maya — mensajes directos: what it does on an Instagram, Facebook, X or TikTok profile (Base, SQL 217, 2026-12-15).
   run({ kind: "invite" | "message" | "check" | "probe", network, text }) on the person's profile page:
     invite  → Follow (Seguir). Already following / requested: says so.
     message → Message (Mensaje) on the profile → types the text in the chat at a person's speed → Send → checks it
               appears. No Message button (messages closed, not mutual): code cannot_message.
     check   → do they follow you back (X, TikTok)? and the conversation as it is (whose each message is), without typing.
     probe   → only looks: which buttons and messages it finds (the popup's "Probar"), clicks nothing.
   Before and after each step it looks for the network's warnings (action blocked, too many, security check, signed
   out): it stops and reports, never tries to get past one. Buttons are found by text or label in Spanish and English;
   whose message is whose is read from which side of the chat it sits on. Returns { ok, code?, error?, alert?, data?, me? }. */
(() => {
  if (window.__mayaNets) return;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pause = (a = 700, b = 1600) => sleep(rnd(a, b));
  const txt = (el) => (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
  const visible = (el) => !!el && el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0;
  const host = location.hostname;
  const NET = /instagram\.com$/.test(host) ? "instagram" : /(facebook|messenger)\.com$/.test(host) ? "facebook" : /(^|\.)x\.com$|twitter\.com$/.test(host) ? "x" : /tiktok\.com$/.test(host) ? "tiktok" : null;

  const RX = {
    follow: /^(follow|seguir|follow back|seguir también|añadir a amigos|add friend)$/i,
    following: /^(following|siguiendo|requested|solicitado|pendiente|friends|amigos|unfollow|dejar de seguir|cancel request|cancelar solicitud)$/i,
    message: /^(message|mensaje|enviar mensaje|send message|messages|mensajes)$/i,
    send: /^(send|enviar)$|press enter to send|pulsa intro para enviar/i,
    followsYou: /follows you|te sigue|friends|amigos/i,
  };
  const WARN = [
    [/try again later|inténtalo de nuevo más tarde|vuelve a intentarlo más tarde|action blocked|acción bloqueada|we restrict certain activity|restringimos determinadas|too many (requests|messages|attempts)|demasiad[oa]s|rate limit|you('| a)re temporarily blocked|bloqueado temporalmente|you can'?t (send|use) .* right now|no puedes .* ahora/i, "limit"],
    [/security check|comprobación de seguridad|confirm (it'?s|that it'?s) you|confirma que eres tú|verify (your|it'?s) (account|you)|verifica tu cuenta|captcha|suspicious (login|activity)|actividad sospechosa|unusual activity|actividad inusual/i, "checkpoint"],
    [/account (has been )?(restricted|suspended|locked)|cuenta (ha sido )?(restringida|suspendida|bloqueada)|your account is locked|tu cuenta está bloqueada/i, "restricted"],
  ];
  function warning() {
    const p = location.pathname, h = location.href;
    if (/\/(challenge|checkpoint)\b|\/account\/access|\/i\/flow\/(login|consent)|\/suspended/.test(p)) return "checkpoint";
    if (/\/accounts\/login|\/login\b|\/i\/flow\/login|\/signup/.test(p) || /login\.php/.test(h)) return "signed_out";
    const zones = [...document.querySelectorAll('[role="dialog"], [role="alert"], [role="alertdialog"], [data-testid="toast"]')].filter(visible).slice(0, 10);
    for (const z of zones) { const t = txt(z).slice(0, 3000); for (const [rx, k] of WARN) if (rx.test(t)) return k; }
    return null;
  }
  const stop = (alert, error) => ({ ok: false, code: "stopped", alert, error });
  async function waitFor(fn, ms = 8000, step = 250) { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(step); } return null; }
  async function click(el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); await pause(400, 900); el.click(); await pause(900, 1800); }
  async function type(el, text) {
    el.focus(); await pause(300, 700);
    const parts = String(text).split(/\n/);
    for (let li = 0; li < parts.length; li++) {
      const line = parts[li]; let i = 0;
      while (i < line.length) {
        const n = Math.max(1, Math.round(rnd(1, 4))); const chunk = line.slice(i, i + n); i += n;
        document.execCommand("insertText", false, chunk);
        await sleep(/[.,;:!?]$/.test(chunk) ? rnd(180, 420) : rnd(35, 120));
      }
      if (li < parts.length - 1) {
        // a line break without sending: Shift+Enter
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, shiftKey: true, bubbles: true }));
        if (el.tagName === "TEXTAREA") document.execCommand("insertText", false, "\n");
        await sleep(rnd(150, 350));
      }
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    await pause(500, 1200);
  }
  const btns = (root = document) => [...root.querySelectorAll('button, [role="button"], a[role="link"][href*="/messages"], a[href*="/direct/"], div[role="button"]')].filter(visible);
  const lbl = (b) => `${b.getAttribute("aria-label") || ""}`.trim();
  const findBtn = (rx, root) => btns(root).find((b) => rx.test(txt(b)) || rx.test(lbl(b)));
  /** the profile's header: buttons near the top of the page */
  const headBtns = () => btns(document.querySelector("main, [role='main']") || document).filter((b) => b.getBoundingClientRect().top < 700);
  const headBtn = (rx) => headBtns().find((b) => rx.test(txt(b)) || rx.test(lbl(b)) || rx.test(b.getAttribute("data-testid") || ""));
  const me = () => {
    if (NET === "x") return document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"] [dir="ltr"] span')?.textContent?.trim() || null;
    if (NET === "instagram") return document.querySelector('a[href^="/"][role="link"] img[alt*="profile picture"], img[alt*="foto del perfil"]')?.getAttribute("alt")?.replace(/'s profile picture|foto del perfil de /gi, "").trim() || null;
    return null;
  };

  /* ---------- the buttons on a profile ---------- */
  function profileState() {
    const fol = NET === "x" ? document.querySelector('[data-testid$="-follow"]') : headBtn(RX.follow);
    const ing = NET === "x" ? document.querySelector('[data-testid$="-unfollow"]') : headBtn(RX.following);
    const msg = NET === "x" ? document.querySelector('[data-testid="sendDMFromProfile"]') : headBtn(RX.message);
    const head = txt(document.querySelector("main, [role='main']") || document.body).slice(0, 1500);
    const followsYou = NET === "x" ? !!document.querySelector('[data-testid="userFollowIndicator"]') : NET === "tiktok" ? /^(friends|amigos)$/i.test(txt(ing || {})) : RX.followsYou.test(head.slice(0, 600));
    return { follow: visible(fol) ? fol : null, following: visible(ing) ? ing : null, message: visible(msg) ? msg : null, followsYou };
  }

  async function invite() {
    await waitFor(() => headBtns().length > 1, 10000);
    if (/isn'?t available|no está disponible|page isn'?t available|esta página no está disponible|couldn'?t find this account|no se ha encontrado esta cuenta|this account doesn'?t exist|esta cuenta no existe/i.test(txt(document.body).slice(0, 3000))) return { ok: false, code: "not_found", error: "El perfil no existe o no está disponible." };
    const s = profileState();
    if (s.following) return { ok: true, data: { already: s.followsYou ? "connected" : "pending" } };
    if (!s.follow) return { ok: false, code: "cannot_invite", error: "No hay botón de Seguir." };
    await click(s.follow);
    const w = warning(); if (w) return stop(w, "La red mostró un aviso al seguir.");
    const ok = await waitFor(() => profileState().following, 6000);
    return ok ? { ok: true, data: {} } : { ok: false, code: "unconfirmed", error: "No se confirmó el seguimiento." };
  }

  /* ---------- the chat ---------- */
  function composer() {
    const cands = [...document.querySelectorAll('[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea[placeholder], [data-testid="dmComposerTextInput"]')].filter(visible);
    // the lowest one on screen is the chat's (a profile may have a search box on top)
    return cands.sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)[0] || null;
  }
  function threadRoot(box) {
    const sel = '[role="grid"], [role="log"], [data-testid="DmActivityViewport"], [data-e2e="chat-item"]';
    let el = box;
    for (let i = 0; i < 14 && el; i++) {
      el = el.parentElement;
      if (!el) break;
      const g = el.querySelector(sel);
      if (g && g.getBoundingClientRect().height > 120) return g.closest('[data-testid="DmActivityViewport"]') || g.parentElement || g;
    }
    // fallback: the tallest scrolling block above the composer
    const r = box.getBoundingClientRect();
    return [...document.querySelectorAll("div")].filter((d) => visible(d) && d.scrollHeight > d.clientHeight + 40 && d.getBoundingClientRect().bottom <= r.top + 30 && d.getBoundingClientRect().height > 150)
      .sort((a, b) => b.getBoundingClientRect().height - a.getBoundingClientRect().height)[0] || null;
  }
  /** the messages, oldest first: leaf text blocks inside the thread, whose by which side they sit on */
  function readThread(root, box) {
    if (!root) return [];
    const rr = root.getBoundingClientRect(), mid = rr.left + rr.width / 2;
    const leaves = [...root.querySelectorAll('[dir="auto"], [data-testid="tweetText"], [data-e2e="chat-item"] p, span[class*="Text"]')]
      .filter((el) => visible(el) && !el.querySelector('[dir="auto"]') && !(box && box.contains(el)) && !el.closest("a[href^='http'], time, h1, h2, header, [role='heading']"));
    const out = [];
    for (const el of leaves) {
      const t = txt(el);
      if (!t || t.length < 2 || /^\d{1,2}[:.]\d{2}( ?[ap]\.? ?m\.?)?$/i.test(t) || /^(seen|visto|sent|enviado|delivered|entregado|you sent|has enviado|today|hoy|yesterday|ayer)\b/i.test(t)) continue;
      const r = el.getBoundingClientRect();
      const meSide = r.left + r.width / 2 > mid + 4 && r.right > rr.right - rr.width * 0.35;
      const last = out[out.length - 1];
      if (last && last.text === t) continue;
      out.push({ me: meSide, text: t });
    }
    return out.slice(-40);
  }
  async function openChat() {
    const s = profileState();
    if (!s.message) return null;
    await click(s.message);
    const box = await waitFor(composer, 12000);
    if (!box) return null;
    await pause(1200, 2200);
    return box;
  }
  async function sendIn(box) {
    const near = (box.closest('[role="dialog"], form, footer, [data-testid="DmActivityContainer"], section') || box.parentElement?.parentElement?.parentElement || document);
    const b = (NET === "x" && document.querySelector('[data-testid="dmComposerSendButton"]')) || (NET === "tiktok" && document.querySelector('[data-e2e="message-send"]')) || findBtn(RX.send, near) || findBtn(RX.send, document);
    if (b && !b.disabled && b.getAttribute("aria-disabled") !== "true") { await click(b); return true; }
    box.focus();
    for (const t of ["keydown", "keypress", "keyup"]) box.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
    await pause(900, 1600);
    return true;
  }

  async function message(a) {
    await waitFor(() => headBtns().length > 1, 10000);
    const box = await openChat();
    if (!box) return { ok: false, code: "cannot_message", error: "No hay botón de Mensaje (mensajes cerrados o hace falta que te siga)." };
    let w = warning(); if (w) return stop(w, "La red mostró un aviso al abrir el chat.");
    await click(box);
    await type(box, a.text);
    w = warning(); if (w) return stop(w, "La red mostró un aviso al escribir.");
    await sendIn(box);
    const head = String(a.text).replace(/\s+/g, " ").trim().slice(0, 30).toLowerCase();
    const root = threadRoot(composer() || box);
    const ok = await waitFor(() => (txt(root || document.body).toLowerCase().includes(head) && !txt(composer() || {}).toLowerCase().includes(head)), 9000);
    w = warning(); if (w) return stop(w, "La red mostró un aviso tras enviar.");
    const msgs = readThread(threadRoot(composer() || box), composer());
    return ok ? { ok: true, data: { messages: msgs } } : { ok: false, code: "unconfirmed", error: "No se vio el mensaje enviado." };
  }

  async function check() {
    await waitFor(() => headBtns().length > 1, 10000);
    const s = profileState();
    const data = { connected: s.followsYou, pending: !!s.following && !s.followsYou, messages: [] };
    if (s.message) {
      const box = await openChat();
      if (box) { data.messages = readThread(threadRoot(box), box); await pause(1200, 2600); }
    }
    return { ok: true, data };
  }

  async function probe() {
    const s = profileState();
    const box = composer();
    return { ok: true, data: { network: NET, follow: !!s.follow, following: !!s.following, follows_you: s.followsYou, message: !!s.message, composer: !!box, messages: box ? readThread(threadRoot(box), box).slice(-6) : [], warning: warning(), me: me() } };
  }

  window.__mayaNets = {
    async run(a) {
      try {
        if (!NET) return { ok: false, code: "not_found", error: "Esta pestaña no es de Instagram, Facebook, X ni TikTok." };
        const w0 = warning();
        if (w0) return { ...stop(w0, "La red pide atención antes de empezar."), me: me() };
        await pause(1500, 3500);
        const r = a.kind === "invite" ? await invite() : a.kind === "message" ? await message(a) : a.kind === "check" ? await check() : await probe();
        return { ...r, me: me() };
      } catch (e) {
        return { ok: false, code: "script", error: String(e?.message || e), me: me() };
      }
    },
  };
})();
