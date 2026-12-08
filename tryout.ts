/**
 * Try it: after the last milestone the harness itself starts the product, so a human or an agent can use it before
 * anything is merged. The plan says how (`tryout`); a plan without it gets what the files show, and the window says so.
 * Starting, waiting until it answers, and the smoke check are code: no model is involved.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as netServer } from "node:net";
import { extname, join, normalize, sep } from "node:path";

/** `run`: a shell command ({url}, {port} are filled in). `method` + `path`: a request to the running product. `expect`: text the output must contain. */
export type Example = { title: string; run?: string; method?: string; path?: string; body?: string; expect?: string };
/**
 * kind web: a page for a browser. api: a service answering requests. cli: commands with output. none: nothing to start (a library).
 * start: the command that starts it ({port} and $PORT are a free port the harness picks), or "static" for the harness's own file server.
 * url: the address to open, a path ("/index.html") or a full address with {port}.
 */
export type Tryout = { kind: "web" | "api" | "cli" | "none"; start?: string; url?: string; examples?: Example[]; note?: string; source?: "plan" | "files" };

export function tryoutFaults(t: any): string[] {
  const p: string[] = [];
  if (!t || typeof t !== "object") return ['"tryout" must be an object'];
  if (!["web", "api", "cli", "none"].includes(t.kind)) p.push('"tryout.kind" must be web, api, cli or none');
  if ((t.kind === "web" || t.kind === "api") && !t.start) p.push(`"tryout.start" is missing: the command that starts the ${t.kind === "web" ? "page" : "service"} ("static" serves the project folder as files)`);
  if (t.kind === "api" && t.start === "static") p.push('"tryout.start": "static" only serves files, so it fits kind web, not api');
  if ((t.kind === "api" || t.kind === "cli") && !(Array.isArray(t.examples) && t.examples.length)) p.push(`"tryout.examples" is empty: a ${t.kind === "api" ? "service" : "command-line tool"} needs at least one example a person can run with one click`);
  for (const e of Array.isArray(t.examples) ? t.examples : []) {
    if (!e?.title) p.push('every "tryout.examples" entry needs a "title"');
    if (!e?.run && !e?.path) p.push(`tryout example "${e?.title || "?"}" needs "run" (a command) or "path" (a request)`);
    if (e?.path && t.kind === "cli") p.push(`tryout example "${e.title}" has a "path", but kind cli starts no service`);
  }
  return p;
}

/** What the plan says, or else what the files show. */
export function tryoutOf(plan: any, root: string): Tryout {
  if (plan?.tryout && !tryoutFaults(plan.tryout).length) return { ...plan.tryout, source: "plan" };
  for (const f of ["index.html", "public/index.html", "dist/index.html"]) if (existsSync(join(root, f))) return { kind: "web", start: "static", url: `/${f}`, source: "files", note: `The plan does not say how to start this product. The harness found ${f} and will serve the project folder itself.` };
  return { kind: "none", source: "files", note: "The plan does not say how to start this product, and no page was found in the files." };
}

type Item = { what: string; ok: boolean; detail: string };
type Run = { state: "off" | "starting" | "on" | "failed" | "ended"; url: string; port: number; since: number; how: string; why: string; log: string[] };
const fresh = (): Run => ({ state: "off", url: "", port: 0, since: 0, how: "", why: "", log: [] });
let run: Run = fresh();
let proc: ChildProcess | null = null;
let server: Server | null = null;
let smoke: { at: number; ok: boolean; items: Item[]; external: string[] } | null = null;
let results: Record<number, { at: number; ok: boolean; status: string; out: string; busy?: boolean }> = {};

export const tryState = () => ({ run: { ...run, log: run.log.slice(-40) }, smoke, results });
export const tryOrigin = () => (run.state === "on" && run.url ? new URL(run.url).origin : "");
const note = (s: string) => { for (const l of s.split("\n")) if (l.trim()) run.log.push(`${new Date().toLocaleTimeString([], { hour12: false })}  ${l.slice(0, 300)}`); if (run.log.length > 400) run.log = run.log.slice(-300); };

const freePort = () => new Promise<number>((ok, no) => { const s = netServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => ok(p)); }); });
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".map": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2" };
/** The harness's own file server: the project folder, read-only, on this machine only. Hidden files are not served. */
function serveFiles(root: string): Server {
  return createServer((req, res) => {
/* node:coverage ignore next */ // why: req.url is always set by node:http; the "/" fallback is a guard
    let p = "/"; try { p = decodeURIComponent((req.url || "/").split(/[?#]/)[0]); } catch { /* keep / */ }
    if (p.endsWith("/")) p += "index.html";
    const f = join(root, normalize(p)); let st; try { st = statSync(f); } catch { st = null; }
    const ok = !!st && st.isFile() && (f === root || f.startsWith(root + sep)) && !p.split("/").some((x) => x.startsWith("."));
    note(`${req.method} ${p} ${ok ? 200 : 404}`);
    if (!ok) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }); res.end("Not found"); return; }
    res.writeHead(200, { "content-type": MIME[extname(f).toLowerCase()] || "application/octet-stream", "cache-control": "no-store" }); res.end(readFileSync(f));
  });
}

export function tryStop(why = "") {
/* node:coverage ignore next */ // why: the fallbacks run only when the process group is already gone between two lines
  if (proc?.pid) { try { process.kill(-proc.pid, "SIGTERM"); } catch { try { proc.kill("SIGTERM"); } catch { /* gone */ } } }
/* node:coverage ignore next */ // why: close() on a server does not throw; the catch is a guard
  try { server?.close(); (server as any)?.closeAllConnections?.(); } catch { /* closed */ }
  proc = null; server = null;
  if (run.state === "on" || run.state === "starting") { note(why || "stopped"); run = { ...run, state: "off", why: "" }; }
}

/** Start the product and wait until it answers. `changed` is called whenever the window should redraw. */
export async function tryStart(root: string, t: Tryout, changed: () => void): Promise<void> {
  tryStop(); smoke = null; results = {};
  if (t.kind === "cli" || t.kind === "none") { run = { ...fresh(), state: "on", since: Date.now(), how: "nothing to start: the examples run one at a time" }; changed(); await tryAll(root, t, changed); return; }
  const port = await freePort();
  const url = /^https?:/.test(t.url || "") ? String(t.url).split("{port}").join(String(port)) : `http://127.0.0.1:${port}${t.url || "/"}`;
  run = { ...fresh(), state: "starting", url, port, since: Date.now(), how: t.start === "static" ? "the harness's own file server, serving the project folder" : String(t.start).split("{port}").join(String(port)) };
  changed();
  if (t.start === "static") {
    server = serveFiles(root);
    await new Promise<void>((ok) => { server!.once("error", (e) => { run = { ...run, state: "failed", why: String(e.message) }; ok(); }); server!.listen(port, "127.0.0.1", ok); });
  } else {
    const p = spawn("bash", ["-c", run.how], { cwd: root, env: { ...process.env, PORT: String(port) }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    proc = p; p.stdout.on("data", (d) => note(String(d))); p.stderr.on("data", (d) => note(String(d)));
    p.on("exit", (code) => { if (proc !== p) return; proc = null; note(`the start command ended with exit code ${code}`);
      run = { ...run, state: run.state === "starting" ? "failed" : "ended", why: run.state === "starting" ? `The start command ended (exit code ${code}) before the product answered.` : `The product stopped by itself (exit code ${code}).` }; changed(); });
    const until = Date.now() + 45_000;
    while (run.state === "starting" && Date.now() < until) {
      try { await fetch(url, { signal: AbortSignal.timeout(1500) }); break; } catch { await new Promise((r) => setTimeout(r, 500)); }
    }
/* node:coverage ignore next */ // why: the 45 s wait for a product that never answers is too slow for the suite
    if (run.state === "starting" && Date.now() >= until) { tryStop(); run = { ...run, state: "failed", why: `Nothing answered at ${url} within 45 seconds.` }; }
  }
  if (run.state !== "starting") { changed(); return; }
  run = { ...run, state: "on" }; note(`answering at ${url}`); changed();
  if (t.kind === "web") { smoke = await smokeWeb(url); changed(); }
  await tryAll(root, t, changed);
}

/** Does the page load, and does every file it refers to load too? Followed three levels deep, on this machine only. */
async function smokeWeb(url: string): Promise<{ at: number; ok: boolean; items: Item[]; external: string[] }> {
  const origin = new URL(url).origin; const seen = new Set<string>(); const items: Item[] = []; const external = new Set<string>();
  const get = async (u: string, depth: number, from: string) => {
    const key = u.split("#")[0]; if (seen.has(key) || items.length >= 60) return; seen.add(key);
/* node:coverage ignore next */ // why: a parsed URL always has a path, so the slice is never empty
    const what = key.slice(origin.length) || "/";
    let status = 0, type = "", text = "";
    try { const r = await fetch(key, { signal: AbortSignal.timeout(8000) }); status = r.status; type = r.headers.get("content-type") || ""; if (/html|javascript|css/.test(type)) text = await r.text(); else await r.arrayBuffer(); }
    /* node:coverage ignore next */ // why: the page itself answered the readiness check a moment before, and fetch rejects with an Error, so only the "needed by" form is reachable
    catch (e: any) { items.push({ what, ok: false, detail: `no answer (${String(e?.message || e).slice(0, 80)})${from ? `, needed by ${from}` : ""}` }); return; }
    items.push({ what, ok: status < 400, detail: status < 400 ? `loads (${status})` : `does not load (${status})${from ? `, needed by ${from}` : ""}` });
    if (status >= 400 || depth >= 3 || !text) return;
    const refs: string[] = [];
    if (/html/.test(type)) {
      for (const m of text.matchAll(/<(?:script|link|img|source|iframe)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) refs.push(m[1]);
      for (const m of text.matchAll(/<script\b[^>]*type\s*=\s*["']importmap["'][^>]*>([\s\S]*?)<\/script>/gi)) for (const x of m[1].matchAll(/"(https?:\/\/[^"]+)"/g)) refs.push(x[1]);
    }
    if (/html|javascript/.test(type)) for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']((?:\.{0,2}\/|https?:\/\/)[^"']+)["']/g)) refs.push(m[1]);
    if (/css/.test(type)) for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) refs.push(m[1]);
    for (const ref of refs) {
      if (/^(data:|mailto:|javascript:|#|blob:)/.test(ref)) continue;
      let abs: URL; try { abs = new URL(ref, key); } catch { continue; }
      if (abs.origin !== origin) { external.add(abs.host); continue; }
      await get(abs.href, depth + 1, what);
    }
  };
  await get(url, 0, "");
  return { at: Date.now(), ok: items.every((i) => i.ok), items, external: [...external] };
}

const sh = (cmd: string, cwd: string, ms: number) => new Promise<{ code: number; out: string }>((done) => {
  const p = spawn("bash", ["-c", cmd], { cwd, stdio: ["ignore", "pipe", "pipe"] }); let out = "";
/* node:coverage ignore next */ // why: an example that runs for 60 s is too slow for the suite
  const t = setTimeout(() => { out += `\n(stopped after ${Math.round(ms / 1000)} s)`; try { p.kill("SIGKILL"); } catch { /* gone */ } }, ms);
  p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
/* node:coverage ignore next */ // why: bash always exists where the harness runs, so spawning it does not fail
  p.on("error", (e) => { clearTimeout(t); done({ code: 1, out: String(e.message) }); });
  p.on("exit", (code) => { clearTimeout(t); done({ code: code ?? 1, out }); });
});

/** Run one example of the plan: a command, or a request to the running product. */
export async function tryExample(root: string, t: Tryout, i: number, changed: () => void): Promise<void> {
  const e = (t.examples || [])[i]; if (!e) return;
  results[i] = { at: Date.now(), ok: false, status: "running", out: "", busy: true }; changed();
  const origin = run.url ? new URL(run.url).origin : ""; let ok = false, status = "", out = "";
  if (e.run) {
    const r = await sh(e.run.split("{url}").join(origin).split("{port}").join(String(run.port)), root, 60_000);
    ok = r.code === 0; status = `exit code ${r.code}`; out = r.out;
  } else if (!origin || run.state !== "on") { status = "not sent: the product is not running"; }
  else {
    try {
      const r = await fetch(origin + (e.path || "/"), { method: e.method || "GET", ...(e.body ? { body: e.body, headers: { "content-type": "application/json" } } : {}), signal: AbortSignal.timeout(20_000) });
      out = await r.text(); ok = r.status < 400; status = `answered ${r.status}`;
/* node:coverage ignore next */ // why: fetch rejects with an Error, so the String(err) fallback is a guard
    } catch (err: any) { status = `no answer: ${String(err?.message || err).slice(0, 100)}`; }
  }
  if (ok && e.expect && !out.includes(e.expect)) { ok = false; status += `, but the output does not contain "${e.expect.slice(0, 60)}"`; }
  results[i] = { at: Date.now(), ok, status, out: out.trim().split("\n").slice(-40).join("\n").slice(-4000) }; changed();
}
async function tryAll(root: string, t: Tryout, changed: () => void) { for (let i = 0; i < (t.examples || []).length; i++) await tryExample(root, t, i, changed); }

/** What an exploring agent is told: where the product is, what it may do, and how to answer. */
export function agentBrief(t: Tryout, checks: string[]): string {
  const origin = tryOrigin();
  const ex = (t.examples || []).map((e) => `- ${e.title}: ${e.run ? `\`${e.run.split("{url}").join(origin).split("{port}").join(String(run.port))}\`` : `${e.method || "GET"} ${origin}${e.path}${e.body ? ` with body ${e.body}` : ""}`}`).join("\n");
  return [origin ? `The product is running at ${run.url}. You may send requests to ${origin} with curl; no other address.` : "Nothing is running: this product is used through commands.",
    ex ? `Examples from the plan:\n${ex}` : "", `The checks:\n${checks.map((c, i) => `${i + 1}. ${c}`).join("\n")}`].filter(Boolean).join("\n\n");
}
