// #127: every way out of a pause that the window offers as a button has a terminal command, by the same code.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";
import { FACTORY_HELP } from "../../src/plan/commands.ts";
import { RESOLVED } from "../../src/flow/flow.ts";

const STANDARD = JSON.parse(readFileSync(join(import.meta.dirname, "../../flows/standard/flow.json"), "utf8"));

const lastNote = (f: any) => f.notes.at(-1)!.text;
const json = (dir: string, p: string) => JSON.parse(readFileSync(join(dir, p), "utf8"));
const STUCK = [
  { match: "^Step M1/a:", write: { "a.js": "nope\n", "c.js": "sneaky\n" }, text: "BLOCKED: the contract is unclear" },
  { match: "^Step M1/b:", write: { "b.js": "nope\n" }, text: "DEVIATION: used another approach" },
];
const OK = [{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" }];
const review = { id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: true, fixCycles: 1, rounds: 1 };

test("the help names the commands for the ways out", () => {
  for (const x of ["accept <milestone> <stage>", "proceed [milestone]", "rework [milestone]", "limits [cap=<n>] [runMinutes=<n>] [tokens=<n>] [minutes=<n>] [turns=<n>]", "limits add <tokens>", "reopen [stage]"]) assert.ok(FACTORY_HELP.includes(x), x);
});

test("after \"the plan may be wrong\", /factory run refuses and names the two choices; /factory proceed goes on", async () => {
  const dir = makeProject();
  useFakeWorker(STUCK, dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await approveAndRun(f, dir);
  assert.match(lastNote(f), /M1: the plan may be wrong/);
  assert.equal(events(dir, "stop").at(-1).kind, "plan health");
  const workers = events(dir, "worker").length;
  await f.factory("run", c);
  assert.equal(lastNote(f), "factory: cannot run. M1 is paused because the plan may be wrong, and that is yours to decide first: /factory rework M1 reopens planning and gives pi the evidence, "
    + "/factory proceed M1 goes on with the plan as it is (the main session takes M1 over). In the window: Rework the plan, Proceed anyway");
  assert.deepEqual([events(dir, "run").length, events(dir, "worker").length], [1, workers], "no run started and no worker was paid for");
  await f.factory("proceed M7", c);
  assert.equal(lastNote(f), "factory: M7 does not wait for a decision about its plan (M1 does)");
  assert.equal(events(dir, "plan-health-waived").length, 0);
  await f.factory("proceed", c);   // without a name: the milestone that waits
  assert.deepEqual(events(dir, "plan-health-waived").map((e) => e.milestone), ["M1"]);
  assert.deepEqual([events(dir, "run").length, events(dir, "worker").length], [2, workers], "the run goes on, and no worker starts again");
  assert.match(f.sent.at(-1)!.text, /^Milestone M1 of 1/, "the main session takes the milestone over");
  assert.match(f.sent.at(-1)!.text, /What the workers did \(run record · this approval · this milestone\):\n/, "and is told what the workers did (#141)");
  await f.factory("proceed M1", c);
  assert.equal(lastNote(f), "factory: stop the run first");
  await f.factory("rework M1", c);
  assert.equal(lastNote(f), "factory: stop the run first");
  await f.factory("stop", c);
  await f.factory("proceed M1", c);
  assert.equal(lastNote(f), "factory: M1 does not wait for a decision about its plan");
});

test("/factory rework reopens planning with the evidence, as the window's Rework the plan does", async () => {
  const dir = makeProject(plan({ mode: "change", flow: "standard-change@1.0.0" }));
  useFakeWorker(STUCK, dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await approveAndRun(f, dir);
  await f.factory("rework M9", c);
  assert.equal(lastNote(f), "factory: M9 is not a milestone of the plan: /factory rework <M1>");
  await f.factory("rework", c);   // without a name: the milestone whose plan is in doubt
  assert.equal(lastNote(f), "factory: planning is open again for M1. pi has the evidence and proposes the smallest change; you approve the result as a new revision");
  assert.deepEqual(events(dir, "replan").map((e) => [e.stage, e.milestone, e.why]), [["contract", "M1", "plan-health"]]);
  assert.match(f.sent.at(-1)!.text, /^The build of M1 stopped because the plan looks wrong, not the work\. Planning is open again\./);
  const p = json(dir, "factory/planning.json");
  assert.deepEqual([p.active, p.stage, p.mode, p.flow, p.rework], [true, "contract", "change", "standard-change@1.0.0", { milestone: "M1" }], "it stays a change under its flow");
  await f.factory("proceed M1", c);
  assert.equal(lastNote(f), "factory: M1 does not wait for a decision about its plan", "the pause is decided");
});

test("/factory rework without a milestone that waits, and for a delivered one", async () => {
  const dir = makeProject();
  useFakeWorker(OK, dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await approveAndRun(f, dir);
  await f.factory("rework", c);
  assert.equal(lastNote(f), "factory: say which milestone's plan to rework: /factory rework <M1>");
  await f.factory("rework M1", c);
  assert.equal(lastNote(f), "factory: M1 is delivered. To change what is built, use /factory reopen");
  assert.equal(events(dir, "replan").length, 0);
});

test("/factory accept: refused for a stage that gave no verdict, as in the window; findings are accepted and the run goes on", async () => {
  const dir = makeProject(plan({ pipeline: [review] }));
  useFakeWorker([...OK, { match: "^You are the reviewer", times: 1, text: "" }, { match: "^You are the reviewer", text: "MUST-FIX: a.js:1 — wrong" }, { match: "", text: "DONE" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await approveAndRun(f, dir);
  const waived = () => events(dir, "stage").filter((e) => e.status === "waived").length;
  await f.factory("accept M1 review", c);
  assert.match(lastNote(f), /^factory: Review of M1 gave no verdict \(the reviewer ended without a verdict.*\), so there is nothing to accept\. Run starts it again$/);
  assert.deepEqual([waived(), events(dir, "delivered").length], [0, 0]);
  await f.factory("accept", c);
  assert.equal(lastNote(f), "factory: use /factory accept <milestone> <stage>. It records that you accept the open findings of that stage, and the run goes on");
  await f.factory("run", c);   // the reviewer now answers with a finding that no fix settles
  assert.match(lastNote(f), /M1: Review still has open findings after 1 fix cycles/);
  assert.equal(events(dir, "stop").at(-1).kind, "review findings left");
  await f.factory("accept M1", c);
  assert.match(lastNote(f), /^factory: use \/factory accept <milestone> <stage>\. .* Stages that stopped with findings: M1 review$/);
  await f.factory("accept M1 security", c);
  assert.equal(lastNote(f), "factory: no stage \"security\" of M1 waits with open findings");
  await f.factory("accept M1 review", c);
  assert.deepEqual([waived(), events(dir, "delivered").length], [1, 1], "recorded as the person's decision, then delivered");
  assert.deepEqual(events(dir, "stage").at(-1).by, "human");
  await f.factory("accept M1 review", c);
  assert.equal(lastNote(f), "factory: no stage \"review\" of M1 waits with open findings", "an accepted stage does not wait any more");
});

test("/factory accept does not accept a hook's refusal away", async () => {
  const dir = makeProject(plan(), { [RESOLVED]: JSON.stringify({ ...STANDARD, hooks: { beforeCommit: [{ run: "exit 1", about: "licence check" }] } }) });
  useFakeWorker(OK, dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await approveAndRun(f, dir);
  assert.match(lastNote(f), /M1: the beforeCommit hook refused the delivery/);
  await f.factory("accept M1 beforeCommit", c);
  assert.equal(lastNote(f), "factory: a hook can only be passed, not accepted away. Do what its message names, then Run");
  assert.deepEqual([events(dir, "run").length, events(dir, "delivered").length], [1, 0]);
  await f.factory("accept", c);
  assert.doesNotMatch(lastNote(f), /Stages that stopped/, "a hook is not offered");
});

test("/factory limits shows and sets the limits; /factory limits add grants tokens and goes on", async () => {
  const dir = makeProject(plan({ cap: { runTokens: 60 } }));
  useFakeWorker(OK.map((r) => ({ ...r, tokens: 100 })), dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await approveAndRun(f, dir);
  assert.equal(events(dir, "stop").at(-1).kind, "token cap");
  await f.factory("limits", c);
  assert.equal(lastNote(f), "factory: limits: cap 60 output tokens for this revision; a run stops after 120 minutes; per milestone 100000 output tokens, 10 minutes, 50 turns. "
    + "Change them with /factory limits [cap=<n>] [runMinutes=<n>] [tokens=<n>] [minutes=<n>] [turns=<n>], or /factory limits add <tokens>");
  await f.factory("limits add", c);
  assert.equal(lastNote(f), "factory: say how many output tokens to add, as a number above 0: /factory limits add 100000");
  await f.factory("limits add 100000", c);
  assert.deepEqual(events(dir, "allowance").map((e) => [e.tokens, e.cap, e.by]), [[100000, 100060, "human"]]);
  assert.equal(events(dir, "delivered").length, 1, "the run went on under the larger cap");
  await f.factory("limits", c);
  assert.match(lastNote(f), /^factory: limits: cap 60 output tokens for this revision plus 100000 you added; /);
  await f.factory("limits speed=9", c);
  assert.match(lastNote(f), /^factory: "speed=9" is not a limit\. Use \/factory limits \[cap=<n>\]/);
  await f.factory("limits tokens=many", c);
  assert.match(lastNote(f), /^factory: "tokens=many" is not a limit/);
  await f.factory("limits cap=250000 tokens=50000 minutes=15 turns=30", c);
  assert.match(lastNote(f), /^factory: the limits are saved in factory\/plan\.json\. The plan now differs from what you approved: approve it as a new revision/);
  const pj = json(dir, "factory/plan.json");
  assert.deepEqual([pj.cap.runTokens, pj.budget.tokens, pj.budget.minutes, pj.budget.turns, pj.budget.maxOverruns], [250000, 50000, 15, 30, 2], "only these numbers changed");
  assert.deepEqual(events(dir, "limits").map((e) => [e.by, e.after.cap]), [["human", 250000]]);
  await f.factory("limits cap=250000", c);
  assert.match(lastNote(f), /^factory: limits: cap 250000 output tokens for this revision/, "nothing to change: the limits as they are");
});

test("/factory limits add needs a cap, and no limit changes during a run", async () => {
  const p = plan(); delete (p as any).cap;
  const dir = makeProject(p);
  const hold = join(dir, "..", `hold-${process.pid}-${Date.now()}`);
  useFakeWorker([OK[0], { ...OK[1], waitFor: hold }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  await f.factory("limits", c);
  assert.match(lastNote(f), /^factory: limits: cap none; a run stops after 120 minutes; per milestone 100000 output tokens/);
  await f.factory("limits add 5000", c);
  assert.equal(lastNote(f), "factory: the plan has no token cap, so there is nothing to add to");
  const going = f.factory("run", c);
  while (!events(dir, "worker").length) await new Promise((r) => setTimeout(r, 20));
  for (const [cmd, want] of [["limits add 5000", "factory: stop the run first"], ["limits tokens=5000", "factory: stop the run before changing its limits"], ["accept M1 review", "factory: stop the run first"],
    ["reopen", "factory: stop the run before you reopen planning"]]) { await f.factory(cmd, c); assert.equal(lastNote(f), want, cmd); }
  writeFileSync(hold, ""); await going;
  assert.equal(events(dir, "delivered").length, 1);
  assert.deepEqual([events(dir, "replan").length, events(dir, "allowance").length], [0, 0]);
});

test("Reopen planning keeps the mode and the flow, from the terminal and from the window", async () => {
  const dir = makeProject(plan({ mode: "change", flow: "standard-change@1.0.0" }));
  useFakeWorker(OK, dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  await f.factory("reopen nonsense", c);
  assert.match(lastNote(f), /^factory: "nonsense" is not a stage of this project's flow\. Use \/factory reopen \[.*contract.*\]$/);
  await f.factory("reopen", c);
  assert.equal(lastNote(f), "factory: planning is open again at the stage contract, as a change to this project, with the flow standard-change@1.0.0. Tell pi what to change; /factory next moves on, and you approve the result as a new revision");
  let p = json(dir, "factory/planning.json");
  assert.deepEqual([p.active, p.stage, p.mode, p.flow, p.idea], [true, "contract", "change", "standard-change@1.0.0", "Demo App"]);
  assert.deepEqual(events(dir, "replan").map((e) => e.stage), ["contract"]);
  await f.factory("reopen tests", c);
  p = json(dir, "factory/planning.json");
  assert.deepEqual([p.stage, p.mode, p.flow], ["tests", "change", "standard-change@1.0.0"], "an open planning that is moved keeps them too");
  const win = await openWindow(f, dir);
  try {
    await win.msg({ type: "replan", stage: "contract" });
    p = json(dir, "factory/planning.json");
    assert.deepEqual([p.stage, p.mode, p.flow], ["contract", "change", "standard-change@1.0.0"]);
    assert.equal(win.state().planning.mode, "change");
  } finally { win.close(); }
});

test("the window's buttons take the same paths: a refusal changes nothing", async () => {
  const dir = makeProject();
  useFakeWorker(STUCK, dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const win = await openWindow(f, dir);
  try {
    await win.msg({ type: "health-proceed", milestone: "M2" });
    assert.equal(events(dir, "plan-health-waived").length, 0);
    await win.msg({ type: "stage-waive", milestone: "M1", stage: "review" });
    assert.equal(events(dir, "stage").filter((e) => e.status === "waived").length, 0);
    await win.msg({ type: "cap-add", tokens: 0 });
    assert.equal(events(dir, "allowance").length, 0);
    await win.msg({ type: "run" });
    assert.match(lastNote(f), /^factory: cannot run\. M1 is paused because the plan may be wrong/);
    await win.msg({ type: "health-proceed", milestone: "M1" });
    assert.deepEqual([events(dir, "plan-health-waived").length, events(dir, "run").length], [1, 2]);
    await win.msg({ type: "replan", stage: "contract" });
    assert.equal(lastNote(f), "factory: stop the run before you reopen planning");
    await win.msg({ type: "stop" });
  } finally { win.close(); }
});
