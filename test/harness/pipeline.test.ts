import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";

const workersOk = [
  { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
  { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
];
const review = (over: any = {}) => ({ id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: true, ...over });

test("a review finding goes to a fixer at most fixCycles times, then the run asks the human", async () => {
  const dir = makeProject(plan({ pipeline: [review({ fixCycles: 2, rounds: 2 })] }));
  const w = useFakeWorker([...workersOk,
    { match: "^You are the reviewer", text: "MUST-FIX: a.js has no error handling\nNOTE: naming" },
    { match: "^You fix findings", write: { "a.js": "A\n", "notes.txt": "tried" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const fixes = events(dir, "fix");
  assert.equal(fixes.length, 2, "two fix cycles, no more");
  assert.ok(fixes.every((x) => x.merged), "each fix kept the gate green, so it was merged");
  const blocked = events(dir, "stage-blocked");
  assert.equal(blocked.length, 1); assert.equal(blocked[0].stage, "review");
  assert.match(f.notes.at(-1)!.text, /M1: Review still has open findings after 2 fix cycles/);
  assert.equal(events(dir, "delivered").length, 0);
  const evidence = readFileSync(join(dir, "factory/evidence/M1/review.txt"), "utf8");
  assert.match(evidence, /--- Review round 1\nMUST-FIX/); assert.match(evidence, /--- Fix 2: merged, the gate is green/);
  const roles = w.log().map((x) => (x.readonly ? "read-only" : x.files ? "writer" : "other"));
  assert.deepEqual(roles.filter((r) => r === "read-only").length, 4, "two review rounds and one check after each fix");
});

test("a fix that turns the gate red is thrown away; a fix that settles the finding delivers the milestone", async () => {
  const dir = makeProject(plan({ checker: true, humanGates: ["looks right"], pipeline: [review(), { id: "sec", title: "Security", kind: "agent", prompt: "security.md", blocking: false },
    { id: "cmd", title: "Command", kind: "command", run: "test -f fixed-{milestone}.txt", only: ["M1"] }],
    milestones: [{ id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "a", goal: "write a.js", files: ["a.js"] }, { id: "b", goal: "write b.js", files: ["b.js", "fixed-M1.txt"] }] }] }));
  useFakeWorker([...workersOk,
    { match: "^You are the reviewer", times: 1, text: "MUST-FIX: b.js must say B loudly" },
    { match: "^You are the reviewer", text: "OK" },
    { match: "security", text: "NOTE: fine" },
    { match: "^You fix findings from the Review", times: 1, write: { "b.js": "broken\n" }, text: "DONE" },
    { match: "^You fix findings from the Review", write: { "b.js": "B\n", "fixed-M1.txt": "" }, text: "DONE" },
    { match: "^You fix findings from the Command", write: { "fixed-M1.txt": "y" }, text: "DONE" },
    { match: "^You are the checker", text: "OK: R1\nPROBLEM: R2 — no test" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const fixes = events(dir, "fix").map((x) => [x.stage, x.cycle, x.merged]);
  assert.deepEqual(fixes[0], ["review", 1, false]); assert.deepEqual(fixes[1], ["review", 2, true]);
  // The second fixer is told about the first one the gate threw away (#141), from the run record.
  const { readRecs } = await import("../../src/view/build.ts");
  const fixers = readRecs(dir).filter((r) => r.role === "fixer" && r.stage === "review").sort((a, b) => a.started - b.started);
  assert.deepEqual(fixers[0].context!.sections, []);
  assert.match(fixers[1].task!, /Earlier fixes of these findings \(run record · this approval · this stage\):\nFix 1 was thrown away: the gate turned red\.\n[\s\S]*Do not repeat a fix that was thrown away\./);
  assert.equal(fixers[1].context!.sent, true);
  // The reviewers get no history of how the code was built: their record says so. What their own stage found before is in
  // their context, so the record shows what they were told (#152): earlier rounds' findings, or the findings a fix was for.
  const reviewers = readRecs(dir).filter((r) => r.role === "reviewer");
  assert.ok(reviewers.every((r) => /looks fresh/.test(r.context!.left[0].why)));
  for (const r of reviewers) assert.deepEqual(r.context!.sections.map((x) => x.id), r.step === "round 1" ? [] : ["review"], r.step);
  const later = reviewers.find((r) => r.step === "round 2")!, check = reviewers.find((r) => /^check/.test(r.step || ""))!;
  assert.match(later.task!, /Findings of earlier rounds of this review \(this stage · rounds 1-1\):\n[\s\S]*This is review round 2\. Look for what the earlier rounds missed/);
  assert.equal(later.context!.sections[0].title, "Findings of earlier rounds of this review");
  assert.match(check.task!, /The findings this fix was for, and the fixer's answer \(this stage · fix \d\):\nMUST-FIX:[\s\S]*\nThe fixer answered:\n[\s\S]*This is a check after a fix\./);
  const d = events(dir, "delivered"); assert.equal(d.length, 1);
  const stages = events(dir, "stage").map((x) => `${x.stage}:${x.pass}`);
  assert.ok(stages.includes("sec:true")); assert.ok(stages.includes("cmd:true"));
  const checker = events(dir, "checker"); assert.equal(checker[0].problems, 1);
  assert.ok(existsSync(join(dir, "factory/evidence/M1/checker.txt")));
  assert.match(f.notes.at(-1)!.text, /all 1 gates are green\. Human gates left:\n- looks right$/);
});

test("the token cap stops a run between pipeline stages", async () => {
  const dir = makeProject(plan({ cap: { runTokens: 300 }, pipeline: [review()] }));
  useFakeWorker([...workersOk, { match: "^You are the reviewer", text: "OK", tokens: 500 }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "cap").length, 1);
  assert.match(f.notes.at(-1)!.text, /reached its cap of 300 output tokens/);
  assert.equal(events(dir, "delivered").length, 0);
});

test("the token cap stops the workers before the gate", async () => {
  const dir = makeProject(plan({ cap: { runTokens: 60 } }));
  useFakeWorker(workersOk.map((r) => ({ ...r, tokens: 100 })), dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "cap").length, 1);
  assert.match(events(dir, "stop").at(-1).reason, /reached its cap of 60 output tokens/);
  assert.equal(events(dir, "stop").at(-1).kind, "token cap", "#127: the stop says its kind where it is raised");
});

test("#127 a fixer that Stop ended is not gated and merged: its half-made fix is dropped with its worktree", async () => {
  const dir = makeProject(plan({ pipeline: [review({ fixCycles: 2, rounds: 1 })] }));
  useFakeWorker([...workersOk,
    { match: "^You are the reviewer", text: "MUST-FIX: a.js has no error handling" },
    { match: "^You fix findings", write: { "a.js": "A\n\n" }, text: "", sleepMs: 20_000, onTerm: 0 },   // the gate would still be green with it
  ], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  const going = f.factory("run", c);
  const half = join(dir, ".worktrees/m1-fix-review-1/a.js");
  while (!(existsSync(half) && readFileSync(half, "utf8") === "A\n\n")) await new Promise((r) => setTimeout(r, 20));
  await f.factory("stop", c); await going;
  assert.deepEqual(events(dir, "fix").map((e) => [e.merged, e.why]), [[false, "the run was stopped"]]);
  assert.equal(readFileSync(join(dir, "a.js"), "utf8"), "A\n", "the fix did not reach the run's branch");
  assert.equal(existsSync(join(dir, ".worktrees/m1-fix-review-1")), false);
  assert.equal(events(dir, "delivered").length, 0);
});
