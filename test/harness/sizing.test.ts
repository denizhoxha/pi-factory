import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";

const ONE = { milestones: [{ id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "ab", goal: "write a.js and b.js", files: ["a.js", "b.js"] }] }] };
const SPLIT = '```json\n{"stages": [{"id": "first", "goal": "write a.js", "files": ["a.js"], "check": "test -f a.js"}, {"id": "second", "goal": "write b.js", "files": ["b.js"], "check": "test -f b.js"}]}\n```';
/** The session records, each as it was saved last. */
const recs = (dir: string) => [...new Map(readFileSync(join(dir, "factory/agents.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).map((r) => [r.id, r])).values()];

test("a worker that wrote none of its files at the limit is stopped as too big, a checked split is proposed, and approving it builds the stages", async () => {
  const dir = makeProject(plan(ONE));
  const w = useFakeWorker([
    { match: "^Step M1/ab:", write: { "scratch/notes/M1-ab.md": "a.js must say A\n" }, text: "still reading", tokens: 50_000 },
    { match: "^Step M1/ab of the plan was too big", text: `Two stages.\n${SPLIT}` },
    { match: "^Step M1/ab.first:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/ab.second:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const first = recs(dir).find((r) => r.step === "ab" && r.role === "worker");
  assert.equal(first.verdict, "step too big");
  assert.match(first.guard, /after 50k output tokens it had written none of its step's files \(a\.js, b\.js\)/);
  assert.equal(first.notes, "a.js must say A", "what the worker wrote down is kept on its record");
  const proposed = events(dir, "split-proposed");
  assert.equal(proposed.length, 1); assert.deepEqual(proposed[0].stages, ["first", "second"]);
  const split = JSON.parse(readFileSync(join(dir, "factory/splits/M1.ab.json"), "utf8"));
  assert.equal(split.source, "too-big"); assert.deepEqual(split.step.files, ["a.js", "b.js"]);
  const health = events(dir, "plan-health").at(-1);
  assert.deepEqual(health.signals.map((s: any) => s.title), ["Step ab is too big for one worker session"]);
  assert.match(f.notes.at(-1)!.text, /M1: step ab is too big for one worker session; a split into stages is ready to approve/);
  assert.equal(events(dir, "rework").length, 0, "no rework round is paid for a step that is too big");
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/plan.json"), "utf8")).milestones[0].steps.length, 1, "plan.json is not changed");
  // The run cannot go on before the person decides.
  await f.factory("run", f.ctx(dir));
  assert.match(f.notes.at(-1)!.text, /cannot run/);
  await f.factory("approve-split", f.ctx(dir));
  const ok = events(dir, "split-approved").at(-1);
  assert.deepEqual([ok.milestone, ok.steps, ok.stages, ok.by], ["M1", ["ab"], 2, "human"]);
  const workers = events(dir, "worker").map((e) => `${e.step}:${e.verdict}`);
  assert.deepEqual(workers, ["ab:step too big", "ab.first:done", "ab.second:done"], "the stages run in order, one worker each");
  assert.ok(events(dir, "delivered").length, "M1 is delivered");
  const second = w.log().find((x) => x.step === "M1/ab.second");
  assert.deepEqual(JSON.parse(second.files), ["b.js"], "a stage's worker may write only the stage's files");
  const told = recs(dir).find((r) => r.step === "ab.first").task;
  assert.match(told, /Notes the workers before you left[\s\S]*a\.js must say A/, "the first stage starts with what the stopped worker found");
  assert.match(told, /Your step is done when this passes: test -f a\.js/);
});

test("a split that the checks refuse is sent back once, and without a valid split the run stops with the old ways out", async () => {
  const dir = makeProject(plan(ONE));
  useFakeWorker([
    { match: "^Step M1/ab:", text: "thinking", tokens: 50_000 },
    { match: "too big for one worker session of this model", times: 1, text: '```json\n{"stages": [{"id": "only", "goal": "all", "files": ["a.js", "c.js"], "check": "true"}]}\n```' },
    { match: "Your last answer was refused", text: '```json\n{"stages": [{"id": "one", "goal": "a", "files": ["a.js"], "check": "true"}, {"id": "two", "goal": "b", "files": ["b.js"], "check": "test -f b.js"}]}\n```' },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const refused = events(dir, "split-refused");
  assert.equal(refused.length, 2);
  assert.ok(refused[0].faults.some((x: string) => /a split has 2 to 6 stages, this one has 1/.test(x)));
  assert.ok(refused[0].faults.some((x: string) => /c\.js is not a file of step ab/.test(x)));
  assert.deepEqual(refused[1].faults, ["one: its check passes already, before any work (`true`); it must fail until the stage is built"]);
  assert.equal(events(dir, "split-proposed").at(-1).ready, false);
  assert.equal(existsSync(join(dir, "factory/splits/M1.ab.json")), false);
  assert.match(f.notes.at(-1)!.text, /no split could be written that passes the harness's checks/);
  await f.factory("approve-split", f.ctx(dir));
  assert.match(f.notes.at(-1)!.text, /no split waits for approval for M1/);
});

test("a stage of a split is not stopped by the step's early limit: it may probe long before it writes (#173)", async () => {
  const dir = makeProject(plan(ONE));
  mkdirSync(join(dir, "factory"), { recursive: true }); writeFileSync(join(dir, "factory/settings.json"), JSON.stringify({ models: { escalation: "big/model" }, progress: { turns: 99, tokens: 1000 } }));
  const w = useFakeWorker([
    { match: "^Step M1/ab:", text: "thinking", tokens: 2000 },
    { match: "too big for one worker session of this model", text: SPLIT },
    // the stage's first session spends twice the step's limit and writes nothing, as the cube's stages did while they probed
    { match: "^Step M1/ab.first:", times: 1, text: "thinking", tokens: 2000 },
    { match: "^Step M1/ab.first:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/ab.second:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  await f.factory("approve-split", f.ctx(dir));
  const first = events(dir, "worker").filter((e) => e.step === "ab.first").map((e) => e.verdict);
  assert.ok(!first.includes("step too big"), `the stage is not judged by the step's limit: ${first.join(", ")}`);
  assert.equal(first.at(-1), "done");
  assert.equal(events(dir, "escalated").length, 0, "a session that ended without a report is no reason for the stronger model");
  assert.deepEqual(w.log().filter((x) => x.step === "M1/ab.first").map((x) => x.model), ["fake/main-model", "fake/main-model"]);
});

test("a stage that is too big again is not split again: it is tried on the stronger model the person named", async () => {
  const dir = makeProject(plan(ONE));
  mkdirSync(join(dir, "factory"), { recursive: true }); writeFileSync(join(dir, "factory/settings.json"), JSON.stringify({ models: { escalation: "big/model" }, progress: { turns: 99, tokens: 1000, stages: { turns: 99, tokens: 1000 } } }));
  const w = useFakeWorker([
    { match: "^Step M1/ab:", text: "thinking", tokens: 2000 },
    { match: "too big for one worker session of this model", text: SPLIT },
    { match: "^Step M1/ab.first:", times: 1, text: "thinking", tokens: 2000 },
    { match: "^Step M1/ab.first:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/ab.second:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  await f.factory("approve-split", f.ctx(dir));
  assert.equal(events(dir, "split-proposed").length, 1, "one split per step");
  assert.deepEqual(events(dir, "escalated").map((e) => [e.step, e.model]), [["ab.first", "big/model"]]);
  const runs = w.log().filter((x) => x.step === "M1/ab.first").map((x) => x.model);
  assert.deepEqual(runs, ["fake/main-model", "big/model"]);
  assert.ok(events(dir, "delivered").length);
});

test("the window shows the proposed stages next to the stop, and its button approves them; without a split the button is refused", async () => {
  const dir = makeProject(plan(ONE));
  useFakeWorker([
    { match: "^Step M1/ab:", times: 1, text: "thinking", tokens: 50_000 },
    { match: "too big for one worker session of this model", text: SPLIT },
    { match: "^Step M1/ab.first:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/ab.second:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const win = await openWindow(f, dir);
  try {
    const s = win.state();
    assert.deepEqual(s.splits.map((x: any) => [x.milestone, x.step, x.stages.map((y: any) => `${y.id}: ${y.check}`)]), [["M1", "ab", ["first: test -f a.js", "second: test -f b.js"]]]);
    assert.equal(s.build.now.title, "Paused for you · M1: a step is too big for one worker session");
    assert.equal(s.build.now.sub, "A split into stages is ready for your approval");
    assert.deepEqual(s.build.health.splits.map((x: any) => [x.step, x.ready, x.stages]), [["ab", true, 2]]);
    await win.msg({ type: "approve-split", milestone: "M2" });
    assert.equal(f.notes.at(-1)!.text, "factory: no split waits for approval for M2");
    await win.msg({ type: "approve-split", milestone: "M1" });
    assert.ok(events(dir, "delivered").length, "approved in the window, built by the stages' workers");
    assert.deepEqual(win.state().splits, [], "nothing waits any more");
    assert.deepEqual(win.state().build.milestones[0].steps, ["ab.first", "ab.second"], "the Build tab shows the stages as the steps");
  } finally { win.close(); }
});

test("without a ready split the pause says so, and the stop is the plan-health pause with its old ways out", async () => {
  const dir = makeProject(plan(ONE));
  useFakeWorker([{ match: "^Step M1/ab:", text: "thinking", tokens: 50_000 }, { match: "too big for one worker session of this model", text: "I cannot split this." }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const win = await openWindow(f, dir);
  try {
    assert.equal(win.state().build.now.sub, "No worker starts until you decide");
    assert.deepEqual(win.state().splits, []);
    assert.equal(events(dir, "stop").at(-1).kind, "plan health");
    await f.factory("proceed", f.ctx(dir));
    assert.deepEqual(events(dir, "plan-health-waived").map((e) => e.milestone), ["M1"], "Proceed anyway still works: the main session takes the milestone");
  } finally { win.close(); }
});

const NOTE = (stages: string) => ["Method", "Contract", "Data", "Cost", "Risks", "Fallback"].map((h) => `## ${h}\n- ${h === "Cost" ? "Estimated: small" : "short"}`).join("\n") + `\n## Stages\n${stages}\n`;
const settle = async (f: any, dir: string) => (await f.emit("agent_before_settle", { entries: [] }, f.ctx(dir)))[0];

test("the stages of an approach note are checked by code and become the steps when the note is approved", async () => {
  const dir = makeProject(plan({ milestones: [{ ...ONE.milestones[0], approach: true }] }));
  const w = useFakeWorker([
    { match: "^Step M1/ab.first:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/ab.second:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.match(f.sent[0].text, /built by one worker in one step \(ab; its files: a\.js, b\.js\)[\s\S]*## Stages/);
  mkdirSync(join(dir, "approach"));
  writeFileSync(join(dir, "approach/M1.md"), NOTE("- first | write a.js | files: a.js | check: test -f a.js\n- second | write c.js | files: c.js | check: test -f c.js"));
  let back = await settle(f, dir);
  assert.match(back.entries[0].content, /"## Stages": second: c\.js is not a file of step ab/);
  assert.match(back.entries[0].content, /"## Stages": no stage writes b\.js/);
  writeFileSync(join(dir, "approach/M1.md"), NOTE("- first | write a.js | files: a.js | check: true\n- second | write b.js | files: b.js | check: test -f b.js"));
  back = await settle(f, dir);
  assert.match(back.entries[0].content, /"## Stages": the check of first passes already, before any work \(`true`\)/);
  writeFileSync(join(dir, "approach/M1.md"), NOTE("- first | write a.js | files: a.js | check: test -f a.js\n- second | write b.js | files: b.js | check: test -f b.js"));
  await settle(f, dir);
  assert.match(f.notes.at(-1)!.text, /M1: the approach note is ready/);
  assert.equal(w.log().length, 0, "no worker before the approval");
  await f.factory("approve-approach M1", f.ctx(dir));
  assert.deepEqual(events(dir, "approach-approved").at(-1).stages, ["first", "second"]);
  const ok = events(dir, "split-approved").at(-1);
  assert.deepEqual([ok.source, ok.steps, ok.stages], ["approach", ["ab"], 2]);
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/splits/M1.ab.json"), "utf8")).source, "approach");
  assert.deepEqual(events(dir, "worker").map((e) => `${e.step}:${e.verdict}`), ["ab.first:done", "ab.second:done"]);
  assert.ok(events(dir, "delivered").length);
});

test("#199 point 5: a stage may carry a test the planner wrote; the harness writes it, proves it red, and the stage is done when it passes", async () => {
  const dir = makeProject(plan(ONE));
  const T = "factory/splits/M1.ab/second.test.mjs";
  const code = 'import { readFileSync, existsSync } from "node:fs";\nprocess.exit(existsSync("b.js") && readFileSync("b.js", "utf8").trim() === "B" ? 0 : 1);';
  const stages = (check: string) => "```json\n" + JSON.stringify({ stages: [{ id: "first", goal: "write a.js", files: ["a.js"], check: "test -f a.js" },
    { id: "second", goal: "write b.js", files: ["b.js"], check, test: { file: "second.test.mjs", code } }] }) + "\n```";
  useFakeWorker([
    { match: "^Step M1/ab:", text: "still reading", tokens: 50_000 },
    // the first answer's check does not run the test file: refused, and the file is not left behind
    { match: "^Step M1/ab of the plan was too big", times: 1, text: stages("test -f b.js") },
    { match: "^Step M1/ab of the plan was too big", text: stages(`node ${T}`) },
    { match: "^Step M1/ab.first:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/ab.second:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.ok(events(dir, "split-refused")[0].faults.some((x: string) => x === `second: its check does not run its test file; the check must name ${T}`), JSON.stringify(events(dir, "split-refused")));
  const proposed = events(dir, "split-proposed").at(-1);
  assert.deepEqual([proposed.ready, proposed.tests], [true, [T]]);
  assert.equal(readFileSync(join(dir, T), "utf8"), code + "\n", "the harness wrote the planner's test, under factory/");
  const split = JSON.parse(readFileSync(join(dir, "factory/splits/M1.ab.json"), "utf8"));
  assert.deepEqual(split.stages[1].test, { file: "second.test.mjs", code }, "the test is part of the record a person approves");
  const told = recs(dir).find((r) => r.role === "planner").task;
  assert.match(told, /The harness writes it to `factory\/splits\/M1\.ab\/<file>`/);
  await f.factory("approve-split", f.ctx(dir));
  assert.deepEqual(events(dir, "worker").map((e) => `${e.step}:${e.verdict}`), ["ab:step too big", "ab.first:done", "ab.second:done"]);
  assert.match(recs(dir).find((r) => r.step === "ab.second").task, new RegExp(`Your step is done when this passes: node ${T.replace(/[.\/]/g, "\\$&")}`));
  assert.ok(events(dir, "delivered").length, "M1 is delivered");
});

test("#270: two too-big steps where one needs the other are split and built in order; a split that would make the plan faulty is not approved", async () => {
  const two = { milestones: [{ id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "ab", goal: "write a.js and b.js", files: ["a.js", "b.js"] }, { id: "cd", goal: "write c.js and d.js", files: ["c.js", "d.js"], needs: ["ab"] }] }] };
  const stages = (x: string, y: string) => '```json\n' + JSON.stringify({ stages: [{ id: "first", goal: `write ${x}`, files: [x], check: `test -f ${x}` }, { id: "second", goal: `write ${y}`, files: [y], check: `test -f ${y}` }] }) + '\n```';
  const dir = makeProject(plan({ ...two, cap: { runTokens: 1_000_000 } }));
  useFakeWorker([
    { match: "^Step M1/ab:", text: "still reading", tokens: 50_000 }, { match: "^Step M1/cd:", text: "still reading", tokens: 50_000 },
    { match: "^Step M1/ab of the plan was too big", text: stages("a.js", "b.js") }, { match: "^Step M1/cd of the plan was too big", text: stages("c.js", "d.js") },
    ...[["ab.first", "a.js"], ["ab.second", "b.js"], ["cd.first", "c.js"], ["cd.second", "d.js"]].map(([id, file]) => ({ match: `^Step M1/${id}:`, write: { [file]: `${file[0].toUpperCase()}\n` }, text: "DONE" })),
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "split-proposed").map((e) => e.step).sort(), ["ab", "cd"]);
  await f.factory("approve-split", f.ctx(dir));
  assert.deepEqual(events(dir, "plan-fault"), [], "the first stage of cd waits for the last stage of ab");
  assert.deepEqual(events(dir, "worker").filter((e) => e.verdict === "done").map((e) => e.step), ["ab.first", "ab.second", "cd.first", "cd.second"]);
  assert.ok(events(dir, "delivered").length, "M1 is delivered");

  // A stage whose id is another step's id already: the plan with the split applied has two steps of one name.
  const clash = { milestones: [{ ...ONE.milestones[0], steps: [...ONE.milestones[0].steps, { id: "ab.first", goal: "write c.js", files: ["c.js"] }] }] };
  const other = makeProject(plan(clash));
  useFakeWorker([{ match: "^Step M1/ab:", text: "still reading", tokens: 50_000 }, { match: "^Step M1/ab.first:", write: { "c.js": "C\n" }, text: "DONE" }, { match: "^Step M1/ab of the plan was too big", text: SPLIT }], other);
  const g = await loadHarness();
  await approveAndRun(g, other);
  await g.factory("approve-split", g.ctx(other));
  assert.deepEqual(events(other, "split-refused").map((e) => e.problems), [["M1: two steps have the same id"]]);
  assert.deepEqual(events(other, "split-approved"), []);
  assert.match(g.notes.at(-1)!.text, /the split of M1 would make the plan faulty: M1: two steps have the same id/);
});
