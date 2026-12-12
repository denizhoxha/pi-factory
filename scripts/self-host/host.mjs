#!/usr/bin/env node
// A headless pi for building pi-factory with pi-factory where pi's window and models are not available (issue #7).
// It loads this copy's index.ts into a stand-in for pi's extension API (the same shape as test/harness/fake-pi.ts),
// starts workers through relay-pi.mjs, and reads the human's commands from a file:
//
//   node scripts/self-host/host.mjs <project folder> <queue folder> >> <queue>/host.log 2>&1 &
//   echo '/factory new --change fix the quoting of {args}' >> <queue>/host.in
//
// Lines of host.in, one at a time, in order:
//   /factory <args>   the /factory command, without a window (approve is answered yes: whoever writes host.in is the human);
//                     run and approve-approach are not waited for
//   settle            the main session finished a turn: pi's agent_before_settle (a gate check while building milestones without steps)
//   start             pi's session_start
//   quit              stop the host
// host.log gets every notification, every message the harness sends to the main session (the prompts of planning
// stages and of milestones the main session builds), and what each settle returned. The outside agent plays the main
// session by reading those prompts and writing the files they ask for.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [project, queue] = process.argv.slice(2).map((p) => p && resolve(p));
if (!project || !queue) { console.error("usage: host.mjs <project folder> <queue folder>"); process.exit(2); }
mkdirSync(queue, { recursive: true });
process.env.PI_FACTORY_RELAY = queue;
process.argv[1] = join(here, "relay-pi.mjs");     // the harness starts workers as `node <argv[1]> --mode json -p …`

const say = (kind, text) => console.log(`\n===== ${new Date().toISOString()} ${kind}\n${text}`);
const run = (cmd, args, opts = {}) => new Promise((done) => {
  const p = spawn(cmd, args, { cwd: opts.cwd, stdio: ["ignore", "pipe", "pipe"] }); let stdout = "", stderr = "";
  const t = setTimeout(() => p.kill("SIGKILL"), opts.timeout || 60_000);
  p.stdout.on("data", (d) => (stdout += d)); p.stderr.on("data", (d) => (stderr += d));
  p.on("error", (e) => { clearTimeout(t); done({ code: 127, stdout, stderr: String(e.message) }); });
  p.on("close", (code) => { clearTimeout(t); done({ code: code ?? 1, stdout, stderr }); });
});
const handlers = new Map(); const commands = new Map(); let sessionName = "";
const pi = {
  on(name, fn) { handlers.set(name, [...(handlers.get(name) || []), fn]); },
  registerTool() {},
  registerCommand(name, c) { commands.set(name, c); },
  exec: (cmd, args, opts) => run(cmd, args, opts),
  sendUserMessage(text) { say("to the main session", text); },
  sendMessage(msg) { say("message", typeof msg?.content === "string" ? msg.content : JSON.stringify(msg)); },
  getSessionName: () => sessionName, setSessionName: (n) => { sessionName = n; },
};
const ctx = (over = {}) => ({
  cwd: project, hasUI: false, model: { provider: "relay", id: process.env.PI_FACTORY_RELAY_MODEL || "outside-agent" },
  ui: { notify: (text, level = "info") => say(`notify ${level}`, text), confirm: async (q) => { say("confirm (yes)", q); return true; }, select: async (q, o) => { say("select (first)", `${q}: ${o[0]}`); return o[0]; } },
  sessionManager: { getSessionId: () => "headless-main", getSessionFile: () => join(queue, "main-session.jsonl"), getEntries: () => [] },
  abort: () => say("abort", ""), isIdle: () => true, newSession: async () => {}, getContextUsage: () => ({ percent: 10 }),
  ...over,
});
const emit = async (name, event, c) => { const out = []; for (const fn of handlers.get(name) || []) out.push(await fn(event, c)); return out; };

const mod = await import(join(here, "../../src/index.ts"));
await mod.default(pi);
say("host", `pi-factory from ${join(here, "../..")} on ${project}; worker tasks in ${join(queue, "tasks")}`);

const inbox = join(queue, "host.in"); if (!existsSync(inbox)) writeFileSync(inbox, "");
let done = 0; let busy = false;
setInterval(async () => {
  if (busy) return;
  const lines = readFileSync(inbox, "utf8").split("\n"); const todo = lines.slice(done, lines.length - 1);
  if (!todo.length) return;
  busy = true;
  for (const line of todo) {
    done++; const l = line.trim(); if (!l) continue;
    say("human", l);
    try {
      if (l === "quit") process.exit(0);
      else if (l === "start") await emit("session_start", { reason: "startup" }, ctx());
      else if (l === "settle") { const r = await emit("agent_before_settle", { entries: [] }, ctx()); say("settle", (r[0]?.entries || []).map((e) => e.content).join("\n\n") || JSON.stringify(r[0] ?? null)); }
      else if (l.startsWith("/factory")) {
        const a = l.slice(8).trim(); const p = commands.get("factory").handler(a, ctx({ hasUI: /^approve\b/.test(a) }));
        // A run can take hours: the host keeps reading host.in meanwhile (for settle and /factory stop).
        if (/^(run|approve-approach)\b/.test(a)) p.then(() => say("host", `/factory ${a} returned`), (e) => say("error", String(e?.stack || e))); else await p;
      }
      else say("host", `unknown line: ${l}`);
    } catch (e) { say("error", String(e?.stack || e)); }
  }
  appendFileSync(join(queue, "host.done"), `${done}\n`);
  busy = false;
}, 500);
