#!/usr/bin/env node
// A stand-in for `pi --mode json -p` that hands the worker's task to an outside coding agent (issue #7).
// The factory starts it exactly as it starts pi: [--mode json -p --session-dir D --session-id ID -e EXT [--model M] PROMPT],
// in the worker's folder, with the worker's environment. It does no work itself:
//   1. it writes the task to $PI_FACTORY_RELAY/tasks/<id>.md: the folder, the files the worker may change, read-only or not, then the prompt;
//   2. it waits until the outside agent has done the work in that folder and written its final answer to <id>.reply.md;
//   3. it prints that answer as pi's last assistant message and exits 0, so the factory sees a worker that finished.
// While it waits it prints one small event a minute, so the factory's hang guard does not stop it; the factory's time limit still applies.
// Usage cost is reported as 0: the outside agent's own cost is not known here. $PI_FACTORY_RELAY_MODEL names the model in the factory's records.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : ""; };
const prompt = args[args.length - 1];
const queue = process.env.PI_FACTORY_RELAY;
if (!queue) { process.stderr.write("relay-pi: set PI_FACTORY_RELAY to the queue folder\n"); process.exit(2); }
const id = opt("--session-id") || String(process.pid);
const tasks = join(queue, "tasks"); mkdirSync(tasks, { recursive: true }); mkdirSync(join(queue, "done"), { recursive: true });
const files = process.env.PI_FACTORY_WORKER_FILES ? JSON.parse(process.env.PI_FACTORY_WORKER_FILES) : null;
const head = [
  `<!-- relay task ${id} -->`,
  `folder: ${process.cwd()}`,
  `may change: ${files ? files.join(", ") : "anything the prompt allows"}`,
  `read-only: ${process.env.PI_FACTORY_READONLY === "1" ? "yes" : "no"}`,
  `model asked for: ${opt("--model") || "(default)"}`,
  `answer: write the final message to ${join(tasks, `${id}.reply.md`)}`,
  "---", "",
].join("\n");
writeFileSync(join(tasks, `${id}.md`), head + prompt + "\n");

const out = (e) => process.stdout.write(JSON.stringify(e) + "\n");
const sid = opt("--session-id"); const dir = opt("--session-dir");
if (dir && sid) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}_${sid}.jsonl`), JSON.stringify({ type: "message", message: { role: "user", content: prompt } }) + "\n"); }
out({ type: "agent_start" });
const started = Date.now();
const reply = join(tasks, `${id}.reply.md`);
const beat = setInterval(() => out({ type: "relay_wait", minutes: Math.round((Date.now() - started) / 60000) }), 60_000);
// Stopped by the factory (time limit, hang guard, /factory stop): the task is withdrawn, so no agent works on it for nobody (#39).
const cancel = (sig) => { try { renameSync(join(tasks, `${id}.md`), join(queue, "done", `${id}.cancelled.md`)); } catch { /* already answered */ } process.exit(sig === "SIGINT" ? 130 : 143); };
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => cancel(sig));
const poll = setInterval(() => {
  if (!existsSync(reply)) return;
  clearInterval(poll); clearInterval(beat);
  const text = readFileSync(reply, "utf8").trim() || "DONE";
  const model = process.env.PI_FACTORY_RELAY_MODEL || "outside-agent";
  out({ type: "message_update", assistantMessageEvent: { type: "text_start" } });
  out({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: text } });
  out({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop", usage: { input: 0, output: 0, cost: { total: 0 } }, model, provider: "relay" } });
  if (dir && sid) writeFileSync(join(dir, `${id}.relay.json`), JSON.stringify({ id, cwd: process.cwd(), files, ms: Date.now() - started, model, reply: text }) + "\n");
  for (const f of [`${id}.md`, `${id}.reply.md`]) renameSync(join(tasks, f), join(queue, "done", f));
  process.exit(0);
}, 1000);
