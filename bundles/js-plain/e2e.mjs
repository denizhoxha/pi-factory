#!/usr/bin/env node
// The end-to-end stage (#134 part E): `node tools/e2e.mjs <milestone>`.
//
// It starts the product the way Try it does (the plan's `tryout.start`, on a free port), waits until it answers, runs the
// end-to-end specs of every milestone up to this one against it, prints one line per spec, and stops the product again.
// Exit 0 when every spec passed. No model takes part.
//
// What it reads from factory/plan.json, or from the bundles in tools/bundle/ where the plan has none:
//   "e2e":    { "run": "<command with {spec}>", "specs": "factory/acceptance/e2e", "serve": true }
//   "tryout": { "start": "<command with $PORT or {port}>" | "static", "url": "/path or full address with {port}" }
// A spec belongs to a milestone by its name: m1-login.e2e.mjs, m1_test.go, M1LoginE2E.java. A spec gets the product's
// address as E2E_URL (and {url} in the command).
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as netServer } from "node:net";
import { extname, join, normalize, sep } from "node:path";

const root = process.cwd();
const json = (f) => { try { return JSON.parse(readFileSync(join(root, f), "utf8")); } catch { return null; } };
const plan = json("factory/plan.json") || {};
const bundles = (Array.isArray(plan.bundles) ? plan.bundles : []).map((ref) => json(`tools/bundle/${String(ref).split("@")[0]}/bundle.json`)).filter(Boolean);
const e2e = plan.e2e || bundles.map((b) => b.e2e).find(Boolean);
const tryout = plan.tryout || bundles.map((b) => b.tryout).find(Boolean) || {};
const milestone = process.argv[2] || "";
const WAIT_MS = Number(process.env.E2E_WAIT_MS) || 45_000, SPEC_MS = Number(process.env.E2E_SPEC_MS) || 180_000;

const fail = (text) => { console.log(`✗ end to end: ${text}`); process.exit(1); };
if (!e2e || typeof e2e.run !== "string" || !e2e.run.includes("{spec}")) fail('the plan and its bundles have no "e2e" with a "run" command that holds {spec}');
const ids = (plan.milestones || []).map((m) => String(m.id));
// "m0" is the scaffold's smoke spec (#135): the product starts and answers, before any milestone is built.
const upTo = milestone === "m0" ? ["m0"] : ids.includes(milestone) ? ids.slice(0, ids.indexOf(milestone) + 1) : ids;
if (milestone && milestone !== "m0" && !ids.includes(milestone)) fail(`the plan has no milestone ${milestone}`);

/** Every file under the specs folder, sorted. */
const walk = (dir, sub = "") => (existsSync(join(root, dir, sub)) ? readdirSync(join(root, dir, sub), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(dir, join(sub, e.name)) : [join(dir, sub, e.name).split(sep).join("/")])).sort() : []);
const specsDir = typeof e2e.specs === "string" && e2e.specs ? e2e.specs.replace(/\/\*\*$|\/$/g, "") : "factory/acceptance/e2e";
/** A spec is a milestone's when its file name, or a folder on its way, starts with the milestone's id as a word (m1-…, M1Login…, m1/…), in any case. */
const owns = (id, file) => file.slice(specsDir.length + 1).split("/").some((part) => new RegExp(`^${id.replace(/[^\w]/g, "")}(?![0-9])`, "i").test(part));
const all = walk(specsDir);
const specs = all.filter((f) => upTo.some((id) => owns(id, f)));
const without = upTo.filter((id) => !all.some((f) => owns(id, f)));

const freePort = () => new Promise((ok, no) => { const s = netServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };
/** The project folder, read-only, on this machine only: what `"start": "static"` means, as in Try it. */
const serveFiles = () => createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^([/\\])+/, "");
  const file = join(root, path || "index.html");
  if (path.split(/[/\\]/).some((p) => p.startsWith(".")) || !file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end("not found"); }
  res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" }); res.end(readFileSync(file));
});
const answers = async (url) => { try { await fetch(url, { signal: AbortSignal.timeout(2000) }); return true; } catch { return false; } };
const sh = (cmd, env, ms) => new Promise((done) => {
  const p = spawn("bash", ["-c", cmd], { cwd: root, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  const t = setTimeout(() => { out += `\n(stopped after ${Math.round(ms / 1000)} s)`; try { process.kill(-p.pid, "SIGKILL"); } catch { /* gone */ } }, ms);
  p.on("close", (code) => { clearTimeout(t); done({ code: code ?? 1, out }); });
});

let server = null, proc = null, log = "";
const stop = () => { if (server) server.close(); if (proc) { try { process.kill(-proc.pid, "SIGTERM"); } catch { /* gone */ } } };
process.on("exit", stop);

let url = "";
if (e2e.serve) {
  if (!tryout.start) fail('"e2e.serve" is true, but the plan has no "tryout.start" that says how the product is started');
  const port = await freePort();
  const at = String(tryout.url || "/"); url = /^https?:/.test(at) ? at.split("{port}").join(String(port)) : `http://127.0.0.1:${port}${at.startsWith("/") ? at : `/${at}`}`;
  if (tryout.start === "static") { server = serveFiles(); await new Promise((ok) => server.listen(port, "127.0.0.1", ok)); }
  else {
    proc = spawn("bash", ["-c", String(tryout.start).split("{port}").join(String(port))], { cwd: root, env: { ...process.env, PORT: String(port) }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    proc.stdout.on("data", (d) => { log += d; }); proc.stderr.on("data", (d) => { log += d; });
    let ended = null; proc.on("close", (code) => { ended = code ?? 1; });
    const t0 = Date.now(); let up = false;
    while (Date.now() - t0 < WAIT_MS && ended === null && !(up = await answers(url))) await new Promise((r) => setTimeout(r, 200));
    if (!up) { const tail = log.trim().split("\n").slice(-12).join("\n"); stop(); fail(`the product did not start (${ended !== null ? `the start command ended with code ${ended}` : `no answer at ${url} within ${Math.round(WAIT_MS / 1000)} s`}).\n${tail}`); }
  }
}

let bad = 0;
for (const id of without) console.log(`– ${id}: no spec in ${specsDir}/ (its name starts with ${id.toLowerCase()})`);
for (const spec of specs) {
  const r = await sh(e2e.run.split("{spec}").join(`'${spec}'`).split("{url}").join(url), { E2E_URL: url, E2E_SPEC: spec }, SPEC_MS);
  if (r.code === 0) console.log(`✓ ${spec}`);
  else { bad++; console.log(`✗ ${spec}`); console.log(r.out.trim().split("\n").slice(-30).map((l) => `  ${l}`).join("\n")); }
}
if (!specs.length) console.log(`end to end: no spec to run for ${upTo.join(", ") || "this plan"}`);
stop();
process.exit(bad ? 1 : 0);
