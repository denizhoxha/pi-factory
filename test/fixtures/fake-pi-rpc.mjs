#!/usr/bin/env node
// A stand-in for `pi --mode rpc` for the SWE-bench script's tests (#191): it answers `/factory new …` the way pi with the
// factory on autopilot would look from outside. It asks one dialog, applies FAKE_PI_PATCH (the "fix"), writes a test file
// and factory files that must stay out of the prediction, logs worker tokens, and ends with autopilot-done.
// FAKE_PI_PROBE=1 also runs `python3` and keeps what it printed (the Docker check: it must be the task's Python).
// FAKE_PI_HANG=1 never ends, for the time limit.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
if (argv.includes("--version")) { console.log("fake-pi 0.0.0"); process.exit(0); }
if (argv.includes("-p")) { console.log("OK"); process.exit(0); }

const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const log = (event, data = {}) => { mkdirSync("factory", { recursive: true }); appendFileSync("factory/progress.jsonl", JSON.stringify({ at: new Date().toISOString(), event, ...data }) + "\n"); };
const waiting = new Map();
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buf += d; let i;
  while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) handle(JSON.parse(line)); }
});
process.stdin.on("end", () => process.exit(0));

function handle(m) {
  if (m.type === "extension_ui_response") { waiting.get(m.id)?.(m); return; }
  if (m.type !== "prompt") return;
  out({ id: m.id, type: "response", command: "prompt", success: true, data: { disposition: "handled" } });
  if (m.message.startsWith("/factory stop")) { log("stop", { reason: "stopped by the human" }); return; }
  if (m.message.startsWith("/factory new")) work(m.message).catch((e) => { process.stderr.write(String(e.stack || e)); process.exit(1); });
}
const ask = (req) => new Promise((done) => { waiting.set(req.id, done); out({ type: "extension_ui_request", ...req }); });

async function work(message) {
  log("autopilot-on", { model: "fake/model" });
  // #243: without a path in the command the factory's triage chooses one (here: the fix path); a flag names it.
  const forced = /--(fix|light|change)\b/.exec(message)?.[1];
  if (!forced) { log("triage", { kind: "defect", path: "fix" }); log("path", { path: "fix", kind: "defect", by: "triage" }); }
  else if (forced !== "change") log("path", { path: forced, by: "person" });
  log("planning", { idea: message, stage: forced === "change" ? "discovery" : "light", ...(forced === "fix" || !forced ? { path: "fix" } : {}) });
  out({ type: "extension_ui_request", id: "n1", method: "notify", message: "factory: planning" });
  const a = await ask({ id: "q1", method: "confirm", title: "Go on?", message: "a dialog autopilot left" });
  const b = await ask({ id: "q2", method: "select", title: "Which?", options: ["first", "second"] });
  writeFileSync("factory/answers.json", JSON.stringify({ confirm: a.confirmed, select: b.value }));
  writeFileSync("factory/plan.json", "{}\n"); mkdirSync("tools", { recursive: true }); writeFileSync("tools/lint-rules.mjs", "export default [];\n");
  // What the factory adds to .gitignore when a run starts (src/run/git.ts): not the model's fix (#238).
  appendFileSync(".gitignore", ".worktrees\nnode_modules\n.venv\n.tools\nscratch\n__pycache__\nfactory/.snapshots\nfactory/planning.json\n");
  mkdirSync("tests", { recursive: true }); writeFileSync("tests/test_fake_fix.py", "def test_fix():\n    assert True\n");
  log("run");
  if (process.env.FAKE_PI_PATCH) execFileSync("git", ["apply", process.env.FAKE_PI_PATCH]);
  if (process.env.FAKE_PI_PROBE) writeFileSync("factory/probe.txt", execFileSync("python3", ["-c", "import sys, os; print(sys.prefix); print(os.getcwd())"], { encoding: "utf8" }));
  appendFileSync("factory/agents.jsonl", JSON.stringify({ id: "w1", tokensIn: 50, tokensOut: 5 }) + "\n" + JSON.stringify({ id: "w1", stage: "build", tokensIn: 1000, tokensOut: 100 }) + "\n" + JSON.stringify({ id: "d1", role: "decider", stage: "autopilot", tokensIn: 7, tokensOut: 3 }) + "\n");
  out({ type: "message_end", message: { role: "assistant", usage: { input: 200, output: 20 } } });
  if (process.env.FAKE_PI_HANG) return;
  log("autopilot-done", { why: "the run delivered every milestone", decisions: 3 });
}
