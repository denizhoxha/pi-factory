import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { RESOLVED, readFlow, resolveFlow } from "../../src/flow/flow.ts";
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
  const p = plan({ cap: { runTokens: 10_000_000 }, milestones: [{ id: "M1", goal: "write a", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "a", goal: "write a.js", files: ["a.js"] }] }] });
  const dir = makeProject(p, { [RESOLVED]: JSON.stringify(resolveFlow(readFlow("light@1.0.0"))) });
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

test("a milestone the workers turned green is gated once, not twice: the workers' last gate is reused (#35)", async () => {
  const dir = makeProject();
  const counter = join(dir, "..", `${dir.split("/").pop()}-baseline.log`);
  const p = JSON.parse(readFileSync(join(dir, "factory/plan.json"), "utf8")); p.baseline = { run: `pwd >> '${counter}'` };
  writeFileSync(join(dir, "factory/plan.json"), JSON.stringify(p, null, 2));
  useFakeWorker([{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.ok(events(dir, "delivered").length, "M1 delivered");
  const scans = events(dir, "gate").filter((e) => e.milestone === "M1" && e.by === "harness-scan");
  assert.deepEqual(scans.map((e) => e.pass), [false, true], "red before the workers, green once after them");
  assert.equal(readFileSync(counter, "utf8").trim().split("\n").length, events(dir, "baseline").length);
  assert.equal(events(dir, "baseline").length, 2, "the baseline ran before the build and once after the workers' green gate");
});

// #127: R1 held only where the main session settles. A run that workers alone build never settles, so an approved file
// could be edited under it, and the edit was delivered and committed with the milestone.
for (const graph of [false, true]) {
  test(`#127 an approved file edited while only workers build stops the run before the gate${graph ? " (milestones in their own worktrees)" : ""}`, async () => {
    const dir = makeProject(graph ? plan({ milestones: [{ ...plan().milestones[0], needs: [] }] }) : plan());
    const hold = join(dir, "..", `hold-${process.pid}-${Date.now()}`);
    useFakeWorker([{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE", waitFor: hold }], dir);
    const f = await loadHarness();
    await f.factory("approve", f.ctx(dir, { hasUI: true }));
    const going = f.factory("run", f.ctx(dir));
    while (!events(dir, "worker").length) await new Promise((r) => setTimeout(r, 20));
    writeFileSync(join(dir, "factory/CONTRACT.md"), readFileSync(join(dir, "factory/CONTRACT.md"), "utf8") + "\n- [R9] added by hand during the run\n");
    writeFileSync(hold, "");
    await going;
    assert.deepEqual(events(dir, "lock-violation").map((e) => e.problems), [["factory/CONTRACT.md: changed after approval"]]);
    assert.deepEqual(events(dir, "stop").map((e) => [e.kind, e.reason]), [["locked file changed", "approved files changed, stopping for the human: factory/CONTRACT.md: changed after approval"]]);
    assert.match(f.notes.at(-1)!.text, /approved files changed, stopping for the human: factory\/CONTRACT\.md: changed after approval/);
    assert.equal(events(dir, "delivered").length, 0, "nothing is delivered over a changed contract");
    assert.equal(events(dir, "gate").filter((e) => Date.parse(e.at) >= Date.parse(events(dir, "worker").at(-1).at)).length, 0, "the gate after the workers did not run");
    assert.match((await run("git", ["status", "--porcelain", "factory/CONTRACT.md"], { cwd: dir })).stdout, /^ M factory\/CONTRACT\.md/, "the edit is not committed");
    assert.equal(existsSync(join(dir, "factory/.run.lock")), false);
  });
}

test("#127 a worker that Stop ended leaves nothing behind: its worktree is dropped, finished steps stay, the next Run builds the step again", async () => {
  const dir = makeProject();
  const w = useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", times: 1, write: { "b.js": "half\n" }, text: "", sleepMs: 20_000, onTerm: 0 },   // pi exits with 0 when it is terminated
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  const first = f.factory("run", c);
  const half = join(dir, ".worktrees/m1-b/b.js");
  while (!(events(dir, "worker").length === 1 && existsSync(half))) await new Promise((r) => setTimeout(r, 20));
  await f.factory("stop", c); await first;
  assert.deepEqual(events(dir, "worker").map((e) => [e.step, e.verdict]), [["a", "done"], ["b", "interrupted"]]);
  assert.equal(existsSync(join(dir, "b.js")), false, "the half-written file did not reach the run's branch");
  assert.equal(existsSync(join(dir, ".worktrees/m1-b")), false, "its worktree is gone");
  const log = async () => (await run("git", ["log", "--format=%s", "factory/demo-app"], { cwd: dir })).stdout;
  assert.doesNotMatch(await log(), /M1\/b/, "nothing of the stopped worker was committed");
  assert.match(await log(), /^M1\/a: write a\.js$/m, "the step that finished before the stop stays");
  assert.equal(readFileSync(join(dir, "a.js"), "utf8"), "A\n");
  assert.equal((await run("git", ["branch", "--list", "factory/wt-*"], { cwd: dir })).stdout.trim(), "", "and so is its branch");

  await f.factory("run", c);
  assert.equal(readFileSync(join(dir, "b.js"), "utf8"), "B\n", "the next Run built the step again");
  assert.equal(events(dir, "delivered").length, 1);
  assert.ok(w.log().length >= 3);
});
