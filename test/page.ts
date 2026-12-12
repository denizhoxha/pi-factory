/**
 * The window page (web/index.html) in Node, for tests of what it draws and sends (#109). The page's own script runs in a
 * `node:vm` context with a small stand-in for the document: it knows the buttons, links and text fields of the HTML the
 * page drew last, by id and by `data-…` attribute, which is all the adapt card uses. `draw()` draws the adapt card and
 * wires it, as the page's `render()` does for the whole window; the page's own `render()` is replaced by it.
 * `show(html, wire)` does the same for another part of the page: `html` and `wire` are expressions of the page's script.
 */
import vm from "node:vm";
import { buildHtml } from "../src/view/ui.ts";

type El = { tag: string; tagName: string; id: string; value: string; disabled: boolean; dataset: Record<string, string>; onclick: any; oninput: any; onkeydown: any; focus: () => void; blur: () => void; scrollIntoView: () => void };
const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

export function loadPage(state: Record<string, unknown>) {
  const html = buildHtml(state);
  const src = html.slice(html.lastIndexOf("<script>") + "<script>".length, html.lastIndexOf("</script>"));
  if (!/\ntoQuestion\(null\);\nrender\(\);\s*$/.test(src)) throw new Error("the page's script no longer ends with render()");
  const sent: any[] = []; let els: El[] = []; let drawn = ""; let loaded = false;
  // While the script loads, every element it asks for exists and takes whatever is set on it (the header's buttons).
  const any: any = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => "" : any), apply: () => any, set: () => true });
  const doc: any = { activeElement: null, getElementById: (id: string) => els.find((e) => e.id === id) || (loaded ? null : any), querySelector: () => (loaded ? null : any),
    querySelectorAll: (q: string) => { const m = /^\[data-([\w-]+)\]$/.exec(q); return m ? els.filter((e) => m[1] in e.dataset) : []; }, addEventListener: () => {} };
  const ctx = vm.createContext({ document: doc, window: { glimpse: { send: (m: any) => sent.push(JSON.parse(JSON.stringify(m))) } }, console, setInterval: () => 0, setTimeout: () => 0 });
  vm.runInContext(src.replace(/\ntoQuestion\(null\);\nrender\(\);\s*$/, "\n"), ctx, { filename: "web/index.html" });
  loaded = true;
  const parse = (h: string) => {
    // A text area's value is its content; every other field's is its `value`.
    els = [...h.matchAll(/<([a-z]+\d?)\b([^>]*)>(?:([^<]*)<\/textarea>)?/g)].map(([, tag, attrs, inner]) => {
      const a = Object.fromEntries([...attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([, k, v]) => [k, unesc(v || "")]));
      const el: El = { tag, tagName: tag.toUpperCase(), id: a.id || "", value: tag === "textarea" ? unesc(inner || "") : a.value || "", disabled: "disabled" in a, dataset: Object.fromEntries(Object.entries(a).filter(([k]) => k.startsWith("data-")).map(([k, v]) => [k.slice(5), v])),
        onclick: null, oninput: null, onkeydown: null, focus: () => { doc.activeElement = el; }, blur: () => { doc.activeElement = null; }, scrollIntoView: () => {} };
      return el;
    });
  };
  const run = (code: string) => vm.runInContext(code, ctx);
  /** Draws the adapt card (and the left panel's pointer to it) and wires what was drawn. */
  let part = { html: "adaptBox() + '<!-- left panel -->' + adaptMini()", wire: "wireAdapt()" };
  const draw = () => { drawn = run(part.html); parse(drawn); run(part.wire); return drawn; };
  (ctx as any).render = draw;
  /** Draws another part of the page and wires it; a later `render()` of the page draws that part again. */
  const show = (html: string, wire: string) => { part = { html, wire }; return draw(); };
  /** Elements by `#id`, `[data-key]` or `[data-key="value"]`. */
  const find = (sel: string): El[] => {
    if (sel[0] === "#") return els.filter((e) => e.id === sel.slice(1));
    const m = /^\[data-([\w-]+)(?:="([^"]*)")?\]$/.exec(sel); if (!m) throw new Error(`loadPage: no selector ${sel}`);
    return els.filter((e) => m[1] in e.dataset && (m[2] === undefined || e.dataset[m[1]] === m[2]));
  };
  const one = (sel: string, n = 0) => { const e = find(sel)[n]; if (!e) throw new Error(`loadPage: nothing drawn matches ${sel}`); return e; };
  return {
    sent, run, draw, show, find,
    /** Draws another part of the page: `expr` is an expression of the page's script that gives HTML, `wire` wires it. Until the next draw, `text()` and the clicks are about it. */
    view: (expr: string, wire = "") => { drawn = run(expr); parse(drawn); if (wire) run(wire); return drawn; },
    /** The card as it was drawn last, without the left panel's pointer; `mini()` is that pointer. */
    html: () => drawn.split("<!-- left panel -->")[0], mini: () => drawn.split("<!-- left panel -->")[1],
    /** The same without tags, for reading what the person reads. */
    text: () => unesc(drawn.split("<!-- left panel -->")[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).trim(),
    /** A click on a button or link that is drawn and not disabled. */
    click: (sel: string, n = 0) => { const e = one(sel, n); if (e.disabled) throw new Error(`loadPage: ${sel} is disabled`); if (!e.onclick) throw new Error(`loadPage: ${sel} does nothing when clicked`); e.onclick(); },
    /** Typing into a text field: its value, then the page's input handler. */
    type: (sel: string, text: string, n = 0) => { const e = one(sel, n); e.value = text; doc.activeElement = e; if (e.oninput) e.oninput(); },
    key: (sel: string, key: string, n = 0) => one(sel, n).onkeydown({ key, preventDefault: () => {} }),
    /** A message from the factory, as `win.send` delivers it: the page takes it and draws again. */
    push: (msg: Record<string, unknown>) => run(`window.__factory(${JSON.stringify(msg)})`),
    /** The page's state, changed in place (`S`), before a draw. */
    set: (patch: Record<string, unknown>) => run(`Object.assign(S, ${JSON.stringify(patch)})`),
  };
}
