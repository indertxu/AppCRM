/* Maya para LinkedIn — what it does on a LinkedIn page (Base, SQL 213, 2026-12-15).
   run({ kind: "invite" | "message" | "check" | "probe", text }) on a profile page:
     invite  → Connect (directly or under "More"), "Add a note" with the text, Send. Already connected / pending: says so.
     message → Message → types the text in the chat box at a person's speed → Send → checks it appears → closes the chat.
     check   → connected? pending? and, if connected, the conversation as it is (whose each message is), without typing.
     cold (2.1.0, "Start with: Direct message"): message/check also work without a connection — the Message button (or
             under "More") opens a free Open Profile message, or an InMail only when inmail is allowed (subject filled
             in); an InMail when it isn't allowed, or a Premium offer: code needs_inmail. Never pays for anything.
     probe   → only looks: which buttons it finds (the popup's "Probar"), clicks nothing.
   Before and after each step it looks for LinkedIn's warnings (invitation limit, security check, restriction, signed
   out): it stops and reports, never tries to get past one. Buttons are found by their text or label in Spanish and
   English. Returns { ok, code?, error?, alert?, data?, me? }. */
(() => {
  if (window.__maya) return;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pause = (a = 700, b = 1600) => sleep(rnd(a, b));
  const txt = (el) => (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
  const label = (el) => `${el?.getAttribute?.("aria-label") || ""} ${txt(el)}`.trim();
  const visible = (el) => !!el && el.offsetParent !== null && el.getBoundingClientRect().width > 0;

  const RX = {
    connect: /^(\+?\s*)?(connect|conectar)$|invit(e|ar) .* (to connect|a conectar)/i,
    more: /^(more|más)$|more actions|más acciones/i,
    pending: /^(pending|pendiente)$|withdraw invitation|retirar invitaci|invitation sent|invitación enviada/i,
    message: /^(message|mensaje|enviar mensaje)$|^message |^enviar mensaje a /i,
    addNote: /add a note|añadir una nota|agregar una nota|personaliz/i,
    sendNoNote: /send without a note|enviar sin nota/i,
    send: /^(send|enviar)$|send invitation|enviar invitación|send now|enviar ahora/i,
    closeChat: /close your conversation|cerrar (tu )?conversación|close conversation|cerrar conversación/i,
    dismiss: /^(dismiss|descartar|cerrar|close)$/i,
  };
  const WARN = [
    [/weekly invitation limit|límite semanal de invitaciones|reached the (weekly )?limit|has alcanzado el límite/i, "limit"],
    [/security verification|verificación de seguridad|quick security check|comprobación de seguridad|prove you'?re not a robot|captcha/i, "checkpoint"],
    [/account (has been )?restricted|cuenta (ha sido )?restringida|temporarily restricted|restringido temporalmente|unusual activity|actividad inusual/i, "restricted"],
  ];
  function warning() {
    const p = location.pathname;
    if (/^\/(checkpoint|challenge)/.test(p)) return "checkpoint";
    if (/^\/(login|uas\/login|authwall|signup)/.test(p)) return "signed_out";
    const zones = [...document.querySelectorAll('[role="dialog"], [role="alert"], .artdeco-toast-item, .artdeco-modal, main')].slice(0, 12);
    for (const z of zones) { const t = txt(z).slice(0, 4000); for (const [rx, k] of WARN) if (rx.test(t)) return k; }
    return null;
  }
  const stop = (alert, error) => ({ ok: false, code: "stopped", alert, error });
  const me = () => document.querySelector("img.global-nav__me-photo")?.getAttribute("alt")?.trim() || null;

  async function waitFor(fn, ms = 8000, step = 250) {
    const end = Date.now() + ms;
    while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(step); }
    return null;
  }
  async function click(el) {
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    await pause(400, 900);
    el.click();
    await pause(900, 1800);
  }
  /** types like a person: a few characters at a time, small irregular pauses, longer after punctuation */
  async function type(el, text) {
    el.focus();
    await pause(300, 700);
    const parts = String(text).split(/\n/);
    for (let li = 0; li < parts.length; li++) {
      const line = parts[li];
      let i = 0;
      while (i < line.length) {
        const n = Math.max(1, Math.round(rnd(1, 4)));
        const chunk = line.slice(i, i + n); i += n;
        document.execCommand("insertText", false, chunk);
        await sleep(/[.,;:!?]$/.test(chunk) ? rnd(180, 420) : rnd(35, 120));
      }
      if (li < parts.length - 1) {
        if (el.tagName === "TEXTAREA") document.execCommand("insertText", false, "\n");
        else document.execCommand("insertParagraph");
        await sleep(rnd(150, 350));
      }
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    await pause(500, 1200);
  }
  const buttons = (root = document) => [...root.querySelectorAll('button, [role="button"], a[role="button"], a.artdeco-button')].filter(visible);
  const findBtn = (rx, root) => buttons(root).find((b) => rx.test(txt(b)) || rx.test(b.getAttribute("aria-label") || ""));

  /** the profile's top card: the first section in main with the name */
  function topCard() {
    const main = document.querySelector("main");
    if (!main) return null;
    return [...main.querySelectorAll("section")].find((s) => s.querySelector("h1")) || main;
  }
  function state(card) {
    const t = txt(card);
    const degree = /(^|\s|·)\s*(1st|1er|1\.º|1º)(\s|$)/i.test(t);
    const pending = !!findBtn(RX.pending, card);
    const msg = findBtn(RX.message, card);
    const conn = findBtn(RX.connect, card);
    return { connected: degree, pending, msg, conn };
  }

  async function connectBtn(card) {
    let b = findBtn(RX.connect, card);
    if (b) return b;
    const more = findBtn(RX.more, card);
    if (!more) return null;
    await click(more);
    const menu = await waitFor(() => [...document.querySelectorAll('[role="menu"], .artdeco-dropdown__content--is-open, .artdeco-dropdown__content')].find(visible), 3000);
    if (!menu) return null;
    b = [...menu.querySelectorAll('[role="button"], [role="menuitem"], li, div.artdeco-dropdown__item')].filter(visible).find((x) => RX.connect.test(txt(x)) || RX.connect.test(x.getAttribute("aria-label") || ""));
    return b || null;
  }
  const dialog = () => [...document.querySelectorAll('[role="dialog"], .artdeco-modal')].find(visible) || null;

  async function invite(a) {
    const card = await waitFor(topCard, 10000);
    if (!card) return { ok: false, code: "not_found", error: "No se encontró el perfil." };
    const s = state(card);
    if (s.connected) return { ok: true, data: { already: "connected" } };
    if (s.pending) return { ok: true, data: { already: "pending" } };
    const b = await connectBtn(card);
    if (!b) return { ok: false, code: "cannot_invite", error: "No hay botón de Conectar (solo Seguir, o perfil fuera de tu red)." };
    await click(b);
    let w = warning(); if (w) return stop(w, "LinkedIn mostró un aviso al conectar.");
    const d = await waitFor(dialog, 6000);
    if (!d) {
      // some accounts send the invitation straight away (no dialog)
      await pause(1200, 2000);
      if (state(topCard() || card).pending) return { ok: true, data: { note: false } };
      return { ok: false, code: "no_dialog", error: "No apareció la ventana de invitación." };
    }
    if (d.querySelector('input[type="email"], input[name="email"]')) {
      const x = findBtn(RX.dismiss, d) || d.querySelector('button[aria-label*="ismiss"], button[aria-label*="errar"]'); if (x) await click(x);
      return { ok: false, code: "cannot_invite", error: "LinkedIn pide su correo para invitarle." };
    }
    let noted = false;
    const text = String(a.text || "").trim();
    if (text) {
      const add = findBtn(RX.addNote, d);
      if (add) {
        await click(add);
        const box = await waitFor(() => (dialog() || d).querySelector("textarea"), 4000);
        if (box) { await type(box, text); noted = true; }
        else {
          // free accounts have a few notes a month: LinkedIn offers Premium instead — close that and send without a note
          const back = findBtn(/^(back|atrás|volver)$/i, dialog() || d) || findBtn(RX.dismiss, dialog() || d);
          if (back) await click(back);
        }
      }
    }
    const dd = dialog() || d;
    const send = noted ? findBtn(RX.send, dd) : (findBtn(RX.sendNoNote, dd) || findBtn(RX.send, dd));
    if (!send) return { ok: false, code: "no_send", error: "No se encontró el botón Enviar." };
    await click(send);
    await pause(1500, 2800);
    w = warning(); if (w) return stop(w, "LinkedIn mostró un aviso tras enviar la invitación.");
    const ok = await waitFor(() => state(topCard() || card).pending || !dialog(), 6000);
    return ok ? { ok: true, data: { note: noted } } : { ok: false, code: "unconfirmed", error: "No se confirmó la invitación." };
  }

  /* the chat box LinkedIn opens on a profile */
  const bubble = () => [...document.querySelectorAll(".msg-overlay-conversation-bubble, .msg-convo-wrapper")].filter(visible).pop() || null;
  function readChat(b) {
    const out = [];
    const items = [...b.querySelectorAll(".msg-s-event-listitem, li.msg-s-message-list__event")];
    const seen = new Set();
    for (const it of items) {
      const li = it.classList.contains("msg-s-event-listitem") ? it : it.querySelector(".msg-s-event-listitem");
      if (!li || seen.has(li)) continue; seen.add(li);
      const body = li.querySelector(".msg-s-event-listitem__body, .msg-s-event__content, p");
      const t = txt(body);
      if (!t) continue;
      out.push({ me: !li.classList.contains("msg-s-event-listitem--other"), text: t });
    }
    return out;
  }
  /** the Message button: on the card, or (not connected) under "More" */
  async function messageBtn(card, cold) {
    const m = findBtn(RX.message, card);
    if (m || !cold) return m;
    const more = findBtn(RX.more, card);
    if (!more) return null;
    await click(more);
    const menu = await waitFor(() => [...document.querySelectorAll('[role="menu"], .artdeco-dropdown__content--is-open, .artdeco-dropdown__content')].find(visible), 3000);
    const b = menu && [...menu.querySelectorAll('[role="button"], [role="menuitem"], li, div.artdeco-dropdown__item')].filter(visible).find((x) => RX.message.test(txt(x)) || RX.message.test(x.getAttribute("aria-label") || ""));
    if (!b) { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await pause(300, 600); }
    return b || null;
  }
  const INMAIL = /inmail|cr[eé]ditos?|credits?|premium/i;
  /** closes a Premium offer or a composer we won't use, without sending anything */
  async function closeAny(b) {
    const x = (b && (findBtn(RX.closeChat, b) || findBtn(RX.dismiss, b))) || (dialog() && findBtn(RX.dismiss, dialog()));
    if (x) await click(x);
  }
  async function openChat(card, a) {
    const cold = !!a?.cold;
    const m = await messageBtn(card, cold);
    if (!m) return null;
    await click(m);
    const b = await waitFor(() => bubble() || (cold && dialog()), 8000);
    if (!b) return null;
    // InMail / Premium upsell instead of a chat: not connected
    if (!b.querySelector('[contenteditable="true"], textarea')) { if (cold) { await closeAny(b); return { needsInmail: true }; } return null; }
    // a cold message that would spend an InMail credit, when that isn't allowed
    if (cold && !a.inmail && INMAIL.test(txt(b.querySelector(".msg-form, form, footer") || b)) && !/free message|mensaje gratuito|open profile|perfil abierto/i.test(txt(b))) { await closeAny(b); return { needsInmail: true }; }
    await waitFor(() => b.querySelector(".msg-s-message-list, .msg-s-message-list-content"), 5000);
    await pause(900, 1600);
    return b;
  }
  async function closeChat(b) {
    const x = findBtn(RX.closeChat, b) || b.querySelector('button[data-control-name="overlay.close_conversation_window"]');
    if (x) await click(x);
  }

  async function message(a) {
    const card = await waitFor(topCard, 10000);
    if (!card) return { ok: false, code: "not_found", error: "No se encontró el perfil." };
    const s = state(card);
    if (!s.connected && !a.cold) return { ok: false, code: "cannot_message", error: "Aún no estáis conectados (no se envían InMails)." };
    const b = await openChat(card, a);
    if (b?.needsInmail) return { ok: false, code: "needs_inmail", error: "Solo se le puede escribir con InMail (créditos de Premium), y no está permitido." };
    if (!b) return { ok: false, code: "cannot_message", error: s.connected ? "No se pudo abrir la conversación." : "No acepta mensajes sin conectar (no tiene Perfil abierto)." };
    const before = readChat(b);
    // an InMail / Open Profile message has a subject
    const subj = b.querySelector('input[name="subject"], input.msg-form__subject, input[placeholder*="ubject" i], input[placeholder*="sunto" i]');
    if (subj && visible(subj) && !subj.value) { await click(subj); await type(subj, String(a.subject || (a.text || "").split(/[.?!]/)[0]).slice(0, 60)); }
    const box = b.querySelector('.msg-form__contenteditable[contenteditable="true"], [contenteditable="true"], textarea');
    await click(box);
    await type(box, a.text);
    let w = warning(); if (w) return stop(w, "LinkedIn mostró un aviso al escribir.");
    const send = b.querySelector("button.msg-form__send-button") || findBtn(/^(send|enviar)$/i, b);
    if (!send || send.disabled) return { ok: false, code: "no_send", error: "El botón Enviar no está disponible." };
    await click(send);
    const head = String(a.text).replace(/\s+/g, " ").trim().slice(0, 40).toLowerCase();
    const ok = await waitFor(() => readChat(b).slice(-3).some((m) => m.me && m.text.toLowerCase().includes(head)) || (!!a.cold && (!b.isConnected || !txt(box))), 8000);
    w = warning(); if (w) return stop(w, "LinkedIn mostró un aviso tras enviar.");
    const after = readChat(b);
    await pause(800, 1600);
    await closeChat(b);
    return ok ? { ok: true, data: { messages: after.length ? after : before } } : { ok: false, code: "unconfirmed", error: "No se vio el mensaje enviado." };
  }

  async function check(a) {
    const card = await waitFor(topCard, 10000);
    if (!card) return { ok: false, code: "not_found", error: "No se encontró el perfil." };
    const s = state(card);
    const data = { connected: s.connected, pending: s.pending, messages: [] };
    if (s.connected || (a?.cold && !s.pending)) {
      const b = await openChat(card, a);
      if (b?.needsInmail) return { ok: true, data };
      if (b) { if (s.connected) data.connected = true; data.messages = readChat(b); await pause(1200, 2600); await closeChat(b); }
    }
    return { ok: true, data };
  }

  async function probe() {
    const card = topCard();
    if (!card) return { ok: false, error: "No es una página de perfil." };
    const s = state(card);
    const more = findBtn(RX.more, card);
    return { ok: true, data: { name: txt(card.querySelector("h1")), connected: s.connected, pending: s.pending, connect: !!s.conn, more: !!more, message: !!s.msg, warning: warning(), me: me() } };
  }

  window.__maya = {
    async run(a) {
      try {
        const w0 = warning();
        if (w0) return { ...stop(w0, "LinkedIn pide atención antes de empezar."), me: me() };
        await pause(1200, 3000);   // a moment to look at the page
        const r = a.kind === "invite" ? await invite(a) : a.kind === "message" ? await message(a) : a.kind === "check" ? await check(a) : await probe();
        return { ...r, me: me() };
      } catch (e) {
        return { ok: false, code: "script", error: String(e?.message || e), me: me() };
      }
    },
  };
})();
