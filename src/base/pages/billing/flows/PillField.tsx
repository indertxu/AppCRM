/* BASE 2026-11-30 · A text field that shows the variables as pills.
   The value stays plain text with {{key}} in it (what the blueprint stores and the PDF / e-mail fill in); on screen each
   {{key}} is a green pill with its name ("Client", "Invoice no."). Typing "{{client}}" or pasting text with variables
   turns them into pills too. The handle mimics an <input> (focus, selectionStart / selectionEnd, setSelectionRange) so
   the editor's "insert a variable / ready-made text at the cursor" works the same as with a textarea. */
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from "react";

export interface PillHandle {
  focus: () => void;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  setSelectionRange: (a: number, b: number) => void;
}

const VAR_RE = /\{\{\s*([a-z_]+)\s*\}\}/gi;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The value → HTML: text as it is (pre-wrap keeps the line breaks), each variable a pill. */
function toHtml(v: string, label: (k: string) => string) {
  let out = "", last = 0;
  for (const m of v.matchAll(VAR_RE)) {
    out += esc(v.slice(last, m.index));
    const k = m[1].toLowerCase(), l = label(k);
    // a variable the app doesn't know prints as nothing: shown in red so it gets fixed
    out += l === k
      ? `<span class="bpf-v is-unknown" contenteditable="false" data-k="${k}" title="Unknown variable — it would print as nothing">${esc(k)}</span>`
      : `<span class="bpf-v" contenteditable="false" data-k="${k}">${esc(l)}</span>`;
    last = (m.index ?? 0) + m[0].length;
  }
  out += esc(v.slice(last));
  return out + '<br data-tail="1">'; // lets a last empty line show
}
/** The DOM → the value. */
function serialize(root: Node): string {
  let s = "";
  root.childNodes.forEach((n) => {
    if (n.nodeType === 3) s += n.textContent ?? "";
    else if (n instanceof HTMLElement) {
      if (n.dataset.k) s += `{{${n.dataset.k}}}`;
      else if (n.tagName === "BR") { if (!n.dataset.tail) s += "\n"; }
      else { if (n.tagName === "DIV" || n.tagName === "P") { if (s && !s.endsWith("\n")) s += "\n"; } s += serialize(n); }
    }
  });
  return s;
}
/** Length of a node in value characters. */
const lenOf = (n: Node): number => {
  if (n.nodeType === 3) return (n.textContent ?? "").length;
  if (n instanceof HTMLElement) {
    if (n.dataset.k) return n.dataset.k.length + 4;
    if (n.tagName === "BR") return n.dataset.tail ? 0 : 1;
    let t = 0; n.childNodes.forEach((c) => { t += lenOf(c); }); return t;
  }
  return 0;
};
/** A DOM point (node, offset) → a value offset. */
function offsetOf(root: Node, node: Node, off: number): number {
  let total = 0, done = false;
  const walk = (n: Node) => {
    if (done) return;
    if (n === node) {
      if (n.nodeType === 3) total += off;
      else for (let i = 0; i < off && i < n.childNodes.length; i++) total += lenOf(n.childNodes[i]);
      done = true; return;
    }
    if (n instanceof HTMLElement && n.dataset.k) {
      if (n.contains(node)) { total += lenOf(n); done = true; return; }
      total += lenOf(n); return;
    }
    if (n.nodeType === 3 || (n instanceof HTMLElement && n.tagName === "BR")) { total += lenOf(n); return; }
    n.childNodes.forEach(walk);
  };
  root.childNodes.forEach(walk);
  return total;
}
/** A value offset → a caret there. */
function placeAt(root: HTMLElement, at: number) {
  const sel = window.getSelection(); if (!sel) return;
  const r = document.createRange();
  let left = at;
  for (const n of Array.from(root.childNodes)) {
    const l = lenOf(n);
    if (n.nodeType === 3 && left <= l) { r.setStart(n, left); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); return; }
    if (left < l || (left === 0 && n instanceof HTMLElement)) { r.setStartBefore(n); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); return; }
    left -= l;
  }
  const tail = root.querySelector("br[data-tail]");
  if (tail) r.setStartBefore(tail); else { r.selectNodeContents(root); r.collapse(false); }
  r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
}

export const PillField = forwardRef<PillHandle, {
  value: string; onChange: (v: string) => void; label: (k: string) => string;
  placeholder?: string; multiline?: boolean; rows?: number; onFocus?: () => void; className?: string;
}>(function PillField({ value, onChange, label, placeholder, multiline, rows = 3, onFocus, className }, ref) {
  const el = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null);       // the value the DOM holds
  const sel = useRef<[number, number]>([value.length, value.length]); // the last caret, kept while focus is elsewhere

  const read = () => {
    const root = el.current, s = window.getSelection();
    if (!root || !s || !s.rangeCount || !root.contains(s.anchorNode)) return;
    const r = s.getRangeAt(0);
    sel.current = [offsetOf(root, r.startContainer, r.startOffset), offsetOf(root, r.endContainer, r.endOffset)];
  };
  // draw the value when it changed from outside (or to turn typed / pasted {{…}} into pills)
  useLayoutEffect(() => {
    const root = el.current; if (!root) return;
    if (shown.current === value && !/\{\{\s*[a-z_]+\s*\}\}/i.test(Array.from(root.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(""))) return;
    const focused = document.activeElement === root;
    root.innerHTML = toHtml(value, label);
    shown.current = value;
    if (focused) placeAt(root, Math.min(sel.current[0], value.length));
  });
  useImperativeHandle(ref, () => ({
    focus: () => { const root = el.current; if (!root) return; root.focus(); placeAt(root, Math.min(sel.current[0], value.length)); },
    get selectionStart() { return Math.min(sel.current[0], value.length); },
    get selectionEnd() { return Math.min(sel.current[1], value.length); },
    setSelectionRange: (a: number) => { sel.current = [a, a]; const root = el.current; if (root && document.activeElement === root) placeAt(root, a); },
  }), [value]);

  const emit = () => {
    const root = el.current; if (!root) return;
    read();
    const v = serialize(root);
    // typed "{{client}}": redraw so it becomes a pill, the caret right after it
    if (VAR_RE.test(Array.from(root.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(""))) shown.current = null; else shown.current = v;
    VAR_RE.lastIndex = 0;
    onChange(v);
  };
  const insertText = (t: string) => {
    const root = el.current; if (!root) return;
    read();
    const [a, b] = sel.current, cur = serialize(root);
    const next = cur.slice(0, a) + t + cur.slice(b);
    sel.current = [a + t.length, a + t.length];
    shown.current = null;
    onChange(next);
  };
  return (
    <div
      ref={el}
      className={`bpf ${multiline ? "is-multi" : "is-single"} ${className ?? ""}`}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline={!!multiline}
      data-ph={placeholder ?? ""}
      data-empty={value ? undefined : "1"}
      style={multiline ? { minHeight: `${rows * 1.55 + 1.3}em` } : undefined}
      spellCheck
      onFocus={() => { onFocus?.(); }}
      onInput={emit}
      onKeyUp={read}
      onMouseUp={read}
      onBlur={read}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); if (multiline) insertText("\n"); }
      }}
      onCopy={(e) => { read(); const [a, b] = sel.current; if (a === b) return; e.preventDefault(); e.clipboardData.setData("text/plain", serialize(el.current!).slice(a, b)); }}
      onCut={(e) => { read(); const [a, b] = sel.current; if (a === b) return; e.preventDefault(); e.clipboardData.setData("text/plain", serialize(el.current!).slice(a, b)); insertText(""); }}
      onPaste={(e) => { e.preventDefault(); const t = e.clipboardData.getData("text/plain"); insertText(multiline ? t : t.replace(/\s*\n\s*/g, " ")); }}
      onDrop={(e) => { if (e.dataTransfer.types.includes("Files")) return; e.preventDefault(); const t = e.dataTransfer.getData("text/plain"); if (t) insertText(t); }}
    />
  );
});
