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
