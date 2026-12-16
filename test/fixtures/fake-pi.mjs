#!/usr/bin/env node
// Fake `pi --mode json -p` for tests: speaks pi's JSON event stream and makes scripted file edits. No model is called.
// The harness starts it the way it starts pi: [--mode json -p --session-dir D --session-id ID -e EXT [--thinking L] [--model M] PROMPT].
// What it does comes from the script in FAKE_PI_SCRIPT, a JSON list of rules; the first rule whose `match` (a regex)
// is found in the prompt and that still has uses left decides:
//   { "match": "Step M1/a", "times": 1, "write": { "a.js": "…" }, "text": "DONE", "tokens": 100, "exit": 0, "sleepMs": 0,
//     "think": 0, "tool": "write", "stopReason": "stop", "cost": 0.01, "waitFor": "/a/file/the/test/writes", "onTerm": 0, "log": [] }
// "saveCalls": true saves each write in the session file as pi does: the tool call with the whole file content, and its result.
// "error": the provider's error text: the model call fails, as pi reports it (an assistant message with stopReason "error"), and the fake exits with 1.
// "onTerm": the exit code when the harness terminates it while it sleeps. pi itself exits with 0 then; without it the fake dies of the signal.
// Uses are counted in FAKE_PI_SCRIPT + ".uses", so a rule with "times" applies to that many processes in a row.
// Each run is appended to FAKE_PI_SCRIPT + ".log" (label, cwd, env flags), so a test can see who ran, where, and with what.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : ""; };
const prompt = args[args.length - 1];
const scriptFile = process.env.FAKE_PI_SCRIPT;
const rules = scriptFile ? JSON.parse(readFileSync(scriptFile, "utf8")) : [];
const usesFile = `${scriptFile}.uses`;
// Workers run in parallel, so reading and counting a use is done under a lock, and the count is replaced by a rename:
// without both, one fake worker could read the file while another is writing it, or two could take the same last use.
const lock = `${usesFile}.lock`;
// The harness ends a session with SIGTERM (Stop, a token cap, a model error in another worker). The default would end this
// process at once, also between taking the lock and giving it back: the lock then stayed, and every fake worker after it
// waited 10 s and failed (#213). So the signal is taken here and acted on at the next turn of the event loop, and the lock
// is held only in code that does not yield. "onTerm" still decides the exit code; without it the process dies of the signal.
let rule = {};
process.on("SIGTERM", () => { if (rule.onTerm !== undefined) process.exit(rule.onTerm); process.removeAllListeners("SIGTERM"); process.kill(process.pid, "SIGTERM"); });
const until = Date.now() + 10_000;
while (scriptFile) { try { mkdirSync(lock); break; } catch (e) { if (e.code !== "EEXIST" || Date.now() > until) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); } }
const uses = existsSync(usesFile) ? JSON.parse(readFileSync(usesFile, "utf8")) : {};
const i = rules.findIndex((r, n) => new RegExp(r.match, "m").test(prompt) && (r.times === undefined || (uses[n] || 0) < r.times));
rule = i >= 0 ? rules[i] : { text: "DONE" };
// FAKE_PI_HOLD_LOCK_MS: only for the test of the lock itself, which ends this process while it holds the lock.
if (process.env.FAKE_PI_HOLD_LOCK_MS) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.FAKE_PI_HOLD_LOCK_MS));
if (i >= 0) { uses[i] = (uses[i] || 0) + 1; writeFileSync(`${usesFile}.${process.pid}`, JSON.stringify(uses)); renameSync(`${usesFile}.${process.pid}`, usesFile); }
if (scriptFile) rmdirSync(lock);
if (scriptFile) appendFileSync(`${scriptFile}.log`, JSON.stringify({ rule: i, step: (/^Step (\S+):/m.exec(prompt) || [])[1] || "", first: prompt.split("\n")[0].slice(0, 120), cwd: process.cwd(),
  files: process.env.PI_FACTORY_WORKER_FILES || "", readonly: process.env.PI_FACTORY_READONLY === "1", model: opt("--model"), thinking: opt("--thinking"),
  // What pi would load: the discovery switches and every -e, --skill and --prompt-template, and what the harness says it gave.
  off: args.filter((a) => /^--no-/.test(a)), load: args.flatMap((a, n) => (["-e", "--skill", "--prompt-template"].includes(a) ? [`${a} ${args[n + 1]}`] : [])),
  hidden: args.includes("--exclude-tools") ? args[args.indexOf("--exclude-tools") + 1] : "",
  allowed: JSON.parse(process.env.PI_FACTORY_ALLOWED || "{}") }) + "\n");

const out = (e) => process.stdout.write(JSON.stringify(e) + "\n");
const sid = opt("--session-id"); const dir = opt("--session-dir");
// The session file, as pi saves one: the prompt, then (below) the turn that answers it, with its usage and the model that
// wrote it: the one named with --model, as pi records it, else the fake one the stream names.
const sessionFile = dir && sid ? join(dir, `2026-01-01_${sid}.jsonl`) : "";
const started = Date.now();
if (sessionFile) { mkdirSync(dir, { recursive: true }); writeFileSync(sessionFile, JSON.stringify({ type: "message", timestamp: new Date(started).toISOString(), message: { role: "user", content: prompt.slice(0, 200) } }) + "\n"); }

// "log": events this session writes to the run's log as the harness inside a real session does (a refused command, a write
// outside the step), with the session and role the harness named when it started this process.
for (const e of rule.log || []) appendFileSync(process.env.PI_FACTORY_LOG, JSON.stringify({ at: new Date().toISOString(), event: e.event, session: process.env.PI_FACTORY_SESSION, role: process.env.PI_FACTORY_ROLE, ...e }) + "\n");
out({ type: "agent_start" });
out({ type: "message_update", assistantMessageEvent: { type: "thinking_start" } });
if (rule.think) out({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: "x".repeat(rule.think) } });
out({ type: "message_update", assistantMessageEvent: { type: "unknown_kind" } });
for (const [p, text] of Object.entries(rule.write || {})) {
  out({ type: "message_update", assistantMessageEvent: { type: "toolcall_start", toolName: rule.tool || "write" } });
  out({ type: "message_update", assistantMessageEvent: { type: "toolcall_delta", delta: JSON.stringify({ path: p }) } });
  out({ type: "tool_execution_start", toolName: rule.tool || "write", args: { path: p } });
  mkdirSync(dirname(join(process.cwd(), p)), { recursive: true }); writeFileSync(join(process.cwd(), p), text);
  out({ type: "message_end", message: { role: "assistant", content: [{ type: "toolCall", name: "write" }], usage: { input: 10, output: 5 } } });
  if (sessionFile && rule.saveCalls) appendFileSync(sessionFile, [
    { type: "message", timestamp: new Date(started).toISOString(), message: { role: "assistant", content: [{ type: "toolCall", id: `call-${p}`, name: "write", arguments: { path: p, content: text } }], usage: { input: 10, output: 5 }, provider: "fake", model: "fake-model" } },
    { type: "message", timestamp: new Date(started).toISOString(), message: { role: "toolResult", toolCallId: `call-${p}`, toolName: "write", content: [{ type: "text", text: `wrote ${p}:\n${text}` }], durationMs: 3 } },
  ].map((e) => JSON.stringify(e)).join("\n") + "\n");
}
if (rule.error) {
  const failed = { role: "assistant", content: [], stopReason: "error", errorMessage: rule.error, usage: { input: 0, output: 0 } };
  out({ type: "message_end", message: failed });
  if (sessionFile) appendFileSync(sessionFile, JSON.stringify({ type: "message", timestamp: new Date(started).toISOString(), message: failed }) + "\n");
  process.exit(rule.exit ?? 1);
}
out({ type: "message_update", assistantMessageEvent: { type: "text_start" } });
out({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: String(rule.text ?? "DONE") } });
out({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: String(rule.text ?? "DONE") }], stopReason: rule.stopReason || "stop",
  usage: { input: 100, output: rule.tokens ?? 50, cost: { total: rule.cost ?? 0.01 } }, model: "fake-model", provider: "fake" } });
if (sessionFile) {
  const named = opt("--model"); const cut = named.indexOf("/");
  appendFileSync(sessionFile, JSON.stringify({ type: "message", timestamp: new Date(started + (rule.sleepMs || 0)).toISOString(), message: { role: "assistant", content: [{ type: "text", text: String(rule.text ?? "DONE") }],
    usage: { input: 100, output: rule.tokens ?? 50, cost: { total: rule.cost ?? 0.01 } }, ...(named ? { provider: cut > 0 ? named.slice(0, cut) : "", model: named.slice(cut + 1) } : { provider: "fake", model: "fake-model" }) } }) + "\n");
}
out({ type: "message_end", message: { role: "user", content: "ignored" } });
process.stdout.write("not json\n");
const finish = () => { if (rule.stderr) process.stderr.write(rule.stderr); process.exit(rule.exit ?? 0); };
// "waitFor": a file. The session has said everything but does not end before that file exists (30 s at most), so a test
// decides when it ends instead of guessing how long the harness needs to notice that it runs.
const held = () => rule.waitFor && !existsSync(rule.waitFor) && Date.now() < started + 30_000;
const end = () => (held() ? setTimeout(end, 20) : rule.sleepMs ? setTimeout(finish, rule.sleepMs) : finish());
end();
