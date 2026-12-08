import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, run, useFakeWorker } from "./fake-pi.ts";

test("a red gate sends only the blamed steps to rework, then the milestone is delivered with a commit", async () => {
  const dir = makeProject();
  const w = useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", times: 1, write: { "b.js": "wrong\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const ev = events(dir);
  const reworks = ev.filter((e) => e.event === "rework");
  assert.deepEqual(reworks.map((e) => e.steps), [["b"]], "only b is blamed: the gate output names b.js");
  const workers = ev.filter((e) => e.event === "worker").map((e) => `${e.step}${e.rework ? "*" : ""}`);
  assert.deepEqual(workers.sort(), ["a", "b", "b*"]);
  const delivered = ev.find((e) => e.event === "delivered");
  assert.ok(delivered, "M1 delivered"); assert.equal(delivered.branch, "factory/demo-app");
  const log = await run("git", ["log", "--format=%s", "factory/demo-app"], { cwd: dir });
  assert.match(log.stdout, /^M1: write a and b$/m);
  assert.equal(readFileSync(join(dir, "b.js"), "utf8"), "B\n");
  assert.match(f.notes.at(-1)!.text, /all 1 gates are green/);
  assert.ok(w.log().every((x) => x.files), "every worker was limited to its files");
  assert.equal(existsSync(join(dir, "factory/.run.lock")), false);
});

test("a worker that writes a file outside its step is caught, and two stuck workers pause the run for the human", async () => {
  const dir = makeProject();
  useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "nope\n", "c.js": "sneaky\n" }, text: "BLOCKED: the contract is unclear" },
    { match: "^Step M1/b:", write: { "b.js": "nope\n" }, text: "DEVIATION: used another approach" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const recs = readFileSync(join(dir, "factory/agents.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.step === "a" && r.offPlan);
  assert.deepEqual(recs[0].offPlan, ["c.js"], "the commit of step a changed a file the step does not list");
  assert.deepEqual(recs[0].changed, ["a.js", "c.js"]);
  assert.equal(recs[0].verdict, "blocked");
  const health = events(dir, "plan-health");
  assert.equal(health.length, 1);
  assert.deepEqual(health[0].signals.map((s: any) => s.title), ["4 workers reported a blocker", "No gate progress", "Changes outside the plan"]);
  assert.equal(events(dir, "rework").length, 1, "the second rework round is not paid for once the signs point at the plan");
  assert.match(f.notes.at(-1)!.text, /M1: the plan may be wrong/);
  assert.equal(events(dir, "delivered").length, 0);
});

test("a light plan that stays red stops and offers the full plan", async () => {
  const p = plan({ light: true, cap: { runTokens: 10_000_000 }, milestones: [{ id: "M1", goal: "write a", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "a", goal: "write a.js", files: ["a.js"] }] }] });
  const dir = makeProject(p);
  useFakeWorker([{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE", tokens: 200000 }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const esc = events(dir, "escalate");
  assert.equal(esc.length, 1);
  assert.deepEqual(esc[0].reasons.map((r: any) => r.title), ["It ran over its budget", "The gate is still red"]);
  assert.match(f.notes.at(-1)!.text, /bigger than a light task/);
});

test("the parallel limit, the step order and a step check decide who runs and who is blamed", async () => {
  const p = plan({ parallel: 1, milestones: [{ id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs",
    steps: [{ id: "b", goal: "write b.js", files: ["b.js"], needs: ["a"], check: "test -f b.js" }, { id: "a", goal: "write a.js", files: ["a.js"], check: "grep -q A a.js" }] }] });
  const dir = makeProject(p);
  const w = useFakeWorker([
    { match: "^Step M1/a:", times: 1, write: { "a.js": "x\n" }, text: "DONE" },
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(w.log().map((x) => x.step), ["M1/a", "M1/b", "M1/a"]);
  assert.deepEqual(events(dir, "fanout")[0].waves, [["a"], ["b"]]);
  assert.deepEqual(events(dir, "rework").map((e) => e.steps), [["a"]]);
  assert.equal(events(dir, "delivered").length, 1);
});
