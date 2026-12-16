import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { loadHarness, useFakeWorker } from "./fake-pi.ts";
import { byModel, trend } from "../../src/store/db.ts";

const lines = (dir: string, p: string) => readFileSync(join(dir, p), "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("every session is recorded with its model: the main session, the workers by their role's setting (#105)", async () => {
  const p = plan({ checker: true, milestones: [
    { id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "a", goal: "write a.js", files: ["a.js"] }, { id: "b", goal: "write b.js", files: ["b.js"] }] },
    { id: "M2", goal: "write c", gate: "node factory/acceptance/m2.test.mjs" }] });
  const dir = makeProject(p, { "factory/settings.json": JSON.stringify({ models: { worker: "acme/coder" } }) });
  const w = useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE", tokens: 70 },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE", tokens: 30 },
  ], dir);
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.emit("session_start", {}, c);
  assert.equal(lines(dir, "factory/sessions.jsonl")[0].model, "fake/main-model", "the pi session of the human is listed with its model");
  await approveAndRun(f, dir);
  // M1 is built by workers; M2 has no steps, so the main session builds it: one turn of it is recorded with pi's model.
  await f.emit("turn_end", { message: { usage: { input: 5, output: 9 } } }, c);
  await f.factory("stop", c);

  const recs = [...new Map(lines(dir, "factory/agents.jsonl").map((r) => [r.id, r] as const)).values()];
  assert.deepEqual(recs.filter((r) => r.role === "worker").map((r) => r.model), ["acme/coder", "acme/coder"], "the model chosen for workers in factory/settings.json");
  assert.deepEqual(w.log().filter((x) => x.step).map((x) => x.model), ["acme/coder", "acme/coder"], "and that is the model the worker was started with");
  const main = recs.find((r) => r.id === "main-1-M2");
  assert.deepEqual([main.role, main.model, main.tokensOut], ["main", "fake/main-model", 9]);

  const m = byModel(dir);
  assert.deepEqual(m.models.map((x: any) => [x.model, x.sessions, x.tokens_out]), [["acme/coder", 2, 110], ["fake/main-model", 1, 9]]);
  assert.deepEqual(m.models[0].roles.map((r: any) => r.role), ["worker"]);
  assert.deepEqual(m.models[1].roles.map((r: any) => r.role), ["build (main session)"]);
  assert.ok(trend(dir).models.some((x: any) => x.root === dir && x.model === "acme/coder"), "the split by model is in the trend of every project");

  await f.factory("db", c);
  assert.match(f.notes.at(-1)!.text, /\nmodels here: acme\/coder \(2 sessions\), fake\/main-model \(1 session\)\n/);
  await f.factory("where main", c);
  assert.match(f.notes.at(-1)!.text, /main-1-M2 .*\n {2}model: {2}fake\/main-model\n/);
});

test("a session whose model nobody named is recorded with the model its first answer reports (#105)", async () => {
  const dir = makeProject();
  useFakeWorker([{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" }], dir);
  const f = await loadHarness();
  // pi gives no model for the main session, and the project sets none: the worker runs on pi's default.
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  await f.factory("run", f.ctx(dir, { model: undefined }));
  const recs = lines(dir, "factory/agents.jsonl").filter((r) => r.role === "worker");
  assert.deepEqual([...new Set(recs.map((r) => r.model))], ["fake/fake-model"]);
  await f.factory("db", f.ctx(dir, { model: undefined }));
  assert.match(f.notes.at(-1)!.text, /\nmodels here: fake\/fake-model \(2 sessions\)\n/);
});

test("#280 every kind of agent runs at its level of thinking: set by command, passed to pi, recorded with the session and counted beside the model", { timeout: 120_000 }, async () => {
  const p = plan({ milestones: [{ id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "a", goal: "write a.js", files: ["a.js"] }, { id: "b", goal: "write b.js", files: ["b.js"] }] }] });
  const dir = makeProject(p, { "factory/settings.json": JSON.stringify({ models: { worker: "acme/coder" }, thinking: { stopAt: 200000 } }) });
  const w = useFakeWorker([{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE", tokens: 70 }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE", tokens: 30 }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.emit("session_start", {}, c);
  const said = async (cmd: string) => { await f.factory(cmd, c); return f.notes.at(-1)!.text; };
  assert.match(await said("thinking"), /^factory: level of thinking, all agents: pi's default\nSet one with \/factory thinking \[worker \| fixer \| reviewer \| checker \| reference \| decider \| planner \| triage\] <off \| minimal \| low \| medium \| high \| xhigh \| default>\.$/);
  assert.match(await said("thinking loud"), /"loud" is not a level of thinking\. The levels are off, minimal, low, medium, high, xhigh/);
  assert.match(await said("thinking boss high"), /no kind of agent is called "boss"/);
  assert.match(await said("thinking low"), /every agent without a level of its own now thinks at level low, from its next session on\.$/);
  assert.match(await said("thinking worker high"), /the worker now thinks at level high/);
  assert.match(await said("thinking reviewer off"), /the reviewer now thinks at level off/);
  assert.match(await said("thinking reviewer default"), /the reviewer now takes the level set for all agents/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "factory/settings.json"), "utf8")).thinking, { stopAt: 200000, level: "low", levels: { worker: "high" } }, "next to the loop limits, which stay");
  assert.match(await said("thinking"), /all agents: low\n- worker: high\nSet one/);
  await approveAndRun(f, dir);
  await f.factory("stop", c);
  assert.deepEqual(w.log().filter((x) => x.step).map((x) => [x.model, x.thinking]), [["acme/coder", "high"], ["acme/coder", "high"]], "pi was started with --thinking high");
  const recs = [...new Map(lines(dir, "factory/agents.jsonl").map((r) => [r.id, r] as const)).values()];
  assert.deepEqual(recs.filter((r) => r.role === "worker").map((r) => r.thinking), ["high", "high"]);
  assert.deepEqual(recs.filter((r) => r.role === "reviewer").map((r) => r.thinking), recs.filter((r) => r.role === "reviewer").map(() => "low"), "an agent without a level of its own takes the one for all");
  assert.deepEqual(byModel(dir).models.filter((x: any) => /coder/.test(x.model)).map((x: any) => [x.model, x.sessions]), [["acme/coder · high", 2]], "Metrics counts the level beside the model");
  // The variable is one level for the whole run, and wins.
  process.env.PI_FACTORY_THINKING = "minimal";
  try { assert.match(await said("thinking worker xhigh"), /PI_FACTORY_THINKING=minimal is set and wins while it is\.$/); assert.match(await said("thinking"), /PI_FACTORY_THINKING=minimal is set and wins over these/); }
  finally { delete process.env.PI_FACTORY_THINKING; }
  assert.match(await said("thinking default"), /every agent without a level of its own now thinks at pi's default level/);
  assert.match(await said("thinking worker default"), /the worker now takes the level set for all agents/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "factory/settings.json"), "utf8")).thinking, { stopAt: 200000 });
});
