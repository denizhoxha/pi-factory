import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { project, read, write } from "../../helpers.ts";
import { DEFAULT_PIPELINE, NO_FINDINGS, RECS, STAGE_TEMPLATES, buildResult, buildView, checkerVerdict, reviewVerdict, gatePassCount, gateFailCount, healthSignals, pipelineOf, readRecs, saveRec, type Rec } from "../../../src/view/build.ts";

const T0 = Date.parse("2026-01-01T00:00:00Z");
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const rec = (over: Partial<Rec>): Rec => ({ id: "r", run: 1, label: "l", role: "worker", milestone: "M1", stage: "build", model: "m", started: T0, turns: 1, tokensIn: 1, tokensOut: 10, cost: 0.1, lines: ["a", "b", "c", "d"], now: "x", ...over });
const events = (dir: string, evs: any[]) => write(dir, { "factory/progress.jsonl": evs.map((e) => JSON.stringify(e)).join("\n") + "\n" });
const live = (over: any = {}) => ({ running: false, current: -1, working: false, agents: [], branch: "", gateWatch: null, mainId: "main-1", ...over });
const plan = (over: any = {}) => ({ name: "p", budget: { tokens: 500 }, cap: { runTokens: 9000 }, milestones: [
  { id: "M1", goal: "one", gate: "g1", steps: [{ id: "a" }, { id: "b" }] }, { id: "M2", goal: "two", gate: "g2", approach: true }, { id: "M3", goal: "three", gate: "g3", steps: [{ id: "c" }] }], ...over });

test("pipelineOf: the plan's pipeline, or the default review", () => {
  assert.deepEqual(pipelineOf({ pipeline: [STAGE_TEMPLATES.e2e] }), [STAGE_TEMPLATES.e2e]);
  assert.equal(pipelineOf({}), DEFAULT_PIPELINE); assert.equal(pipelineOf(null), DEFAULT_PIPELINE);
  // #134 E: a plan with an end-to-end stage from a bundle gets it last, unless its own pipeline has a stage with that id.
  assert.deepEqual(pipelineOf({ e2e: { run: "node {spec}" } }), [STAGE_TEMPLATES.review, STAGE_TEMPLATES.e2e]);
  assert.deepEqual(pipelineOf({ e2e: { run: "node {spec}" }, pipeline: [STAGE_TEMPLATES.security] }), [STAGE_TEMPLATES.security, STAGE_TEMPLATES.e2e]);
  const own = { id: "e2e", title: "Mine", kind: "command" as const, run: "true" };
  assert.deepEqual(pipelineOf({ e2e: { run: "node {spec}" }, pipeline: [own, null] }), [own, null]);
  assert.deepEqual(DEFAULT_PIPELINE.map((s) => s.id), ["review"]);
});

test("saveRec appends the last twelve lines; readRecs keeps the last write of each id", () => {
  const dir = project();
  saveRec(dir, rec({ id: "a", lines: Array.from({ length: 20 }, (_, i) => String(i)), tokensOut: 1 }));
  saveRec(dir, rec({ id: "b" })); saveRec(dir, rec({ id: "a", tokensOut: 2 }));
  write(dir, { [RECS]: read(dir, RECS) + "{}\nnot json\n" });
  const got = readRecs(dir);
  assert.deepEqual(got.map((r) => [r.id, r.tokensOut]), [["a", 2], ["b", 10]]);
  const first = JSON.parse(read(dir, RECS).split("\n")[0]);
  assert.deepEqual(first.lines, Array.from({ length: 12 }, (_, i) => String(i + 8)));
  const other = join(project(), "own.jsonl"); saveRec(dir, rec({ id: "z" }), other);
  assert.equal(readRecs(dir).length, 2);
});

test("gatePassCount counts passing lines of the usual test reporters", () => {
  assert.equal(gatePassCount("PASS a\nok 1 - b\nFAIL d\nnot ok 2\nokay"), 2);
  assert.equal(gatePassCount(""), 0);
});

describe("healthSignals", () => {
  test("two stuck workers that said why are a blocker report", () => {
    const s = healthSignals([rec({ verdict: "blocked", summary: "x\nBLOCKED: no api" }), rec({ verdict: "deviation", summary: "DEVIATION: other lib" })], [1], 0);
    assert.deepEqual(s, [{ title: "2 workers reported a blocker", detail: "DEVIATION: other lib" }]);
  });
  test("workers that never acted are named by what happened", () => {
    const s = healthSignals([rec({ verdict: "timed out" }), rec({ verdict: "hung" }), rec({ verdict: "hung", guard: "nothing came from it" }), rec({ verdict: "done" })], [], 0);
    assert.deepEqual(s, [{ title: "3 workers did not finish (1 timed out, 2 hung)", detail: "nothing came from it" }]);
    assert.equal(healthSignals([rec({ verdict: "no report", summary: "just text" }), rec({ verdict: "over budget" })], [], 0)[0].detail, "");
    assert.equal(healthSignals([rec({ verdict: "thinking loop", summary: "s".repeat(300) }), rec({ verdict: "no report" })].reverse(), [], 0)[0].detail, "s".repeat(220));
    assert.deepEqual(healthSignals([rec({ verdict: "blocked" })], [], 0), []);
  });
  test("no gate progress after rework, and changes outside the plan", () => {
    assert.deepEqual(healthSignals([], [3, 2], 1), [{ title: "No gate progress", detail: "1 rework round, still 2 tests passing" }]);
    assert.deepEqual(healthSignals([], [1, 1, 1], 2), [{ title: "No gate progress", detail: "2 rework rounds, still 1 test passing" }]);
    assert.deepEqual(healthSignals([], [1, 2], 1), []);
    assert.deepEqual(healthSignals([], [1, 1], 0), []);
    assert.deepEqual(healthSignals([], [1], 1), []);
    const off = healthSignals([rec({ offPlan: ["x.js", "y.js"] }), rec({ offPlan: ["x.js"] }), rec({})], [], 0);
    assert.deepEqual(off, [{ title: "Changes outside the plan", detail: "2 files no step lists: x.js, y.js" }]);
    assert.equal(healthSignals([rec({ offPlan: ["z"] })], [], 0)[0].detail, "1 file no step lists: z");
  });
});

describe("buildView", () => {
  test("#94: a new task's M1 shows only the sessions, tokens and cost of its own revision; the M1 before it is earlier work", () => {
    const dir = project();
    events(dir, [
      { at: iso(0), event: "approved" }, { at: iso(1), event: "run" }, { at: iso(5), event: "gate", milestone: "M1", pass: true, out: "ok 1" },
      { at: iso(6), event: "stage", milestone: "M1", stage: "review", pass: true, notes: 2 }, { at: iso(7), event: "delivered", milestone: "M1", commit: "aaa1111" },
      { at: iso(100), event: "approved" },
    ]);
    // Revision 1: the first task's M1, with three workers and a reviewer. Revision 2: nothing has run yet, then one worker.
    for (const [id, step, tokensOut] of [["old-a", "money-module", 5000], ["old-b", "cli-print", 900], ["old-c", "money-tests", 1800]] as const) saveRec(dir, rec({ id, step, started: T0 + 1000, ended: T0 + 4000, tokensOut, cost: 0.01 }));
    saveRec(dir, rec({ id: "old-r", role: "reviewer", stage: "review", started: T0 + 5500, ended: T0 + 6000, tokensOut: 3000, cost: 0.02 }));
    const p = plan({ budget: { tokens: 12000 }, milestones: [{ id: "M1", goal: "the --json flag", gate: "g", steps: [{ id: "json-output" }] }] });
    const before = buildView(dir, p, live());
    const m = before.milestones[0];
    assert.equal(before.revision, 2);
    assert.deepEqual([m.tokensOut, m.tokensIn, m.cost, m.ms, m.delivered, m.commit], [0, 0, 0, 0, false, ""], "the new M1 has spent nothing and is not delivered");
    assert.deepEqual([m.stages.build.status, m.stages.gate.status, m.stages.review.status, m.stages.commit.status], ["none", "none", "none", "none"], "revision 1's gate, review and commit are not this M1's");
    assert.deepEqual(m.earlier, { sessions: 4, tokensOut: 10700, cost: 0.05 });
    assert.deepEqual(before.sessions.map((s: any) => [s.id, s.rev]), [["old-a", 1], ["old-b", 1], ["old-c", 1], ["old-r", 1]], "the earlier sessions stay in the list, marked with their revision");
    assert.deepEqual([before.totals.tokensOut, before.totals.cost, before.totals.capUsed, before.totals.sessions, before.totals.ms], [0, 0, 0, 0, 0]);
    assert.deepEqual(before.totals.earlier, { sessions: 4, tokensOut: 10700, cost: 0.05 });
    // The new task's own worker is counted, and only it.
    saveRec(dir, rec({ id: "new-a", step: "json-output", started: T0 + 101_000, ended: T0 + 103_000, tokensOut: 995, tokensIn: 40, cost: 0.004 }));
    const after = buildView(dir, p, live());
    assert.deepEqual([after.milestones[0].tokensOut, after.milestones[0].tokensIn, after.milestones[0].cost, after.milestones[0].ms], [995, 40, 0.004, 2000]);
    assert.equal(after.milestones[0].stages.build.status, "fail", "a build session of this revision without a green gate");
    assert.deepEqual(after.milestones[0].earlier, { sessions: 4, tokensOut: 10700, cost: 0.05 });
    assert.deepEqual([after.totals.tokensOut, after.totals.capUsed, after.totals.sessions, after.totals.ms], [995, 995, 1, 2000]);
  });

  test("an empty project: the stages, idle, nothing built", () => {
    const v = buildView(project(), plan(), live());
    assert.deepEqual(v.stages.map((s: any) => s.id), ["build", "gate", "review", "commit"]);
    assert.deepEqual(v.now, { state: "idle", title: "The plan is locked. Nothing is running", sub: "Run starts the build. Delivered milestones are skipped" });
    assert.equal(v.revision, 0); assert.equal(v.runs, 0); assert.equal(v.stopped, null); assert.equal(v.light, false);
    assert.deepEqual(v.milestones[0].stages.gate, { status: "none", note: "", at: undefined });
    assert.deepEqual(v.milestones[0].stages.build, { status: "none", note: "2 steps" });
    assert.deepEqual(v.milestones[1].stages.build, { status: "none", note: "main session" });
    assert.deepEqual(v.milestones[2].stages.build, { status: "none", note: "1 step" });
    assert.deepEqual(v.totals, { tokensOut: 0, cost: 0, cap: 9000, planCap: 9000, capUsed: 0, ms: 0, sessions: 0, earlier: null });
    assert.equal(v.milestones[0].earlier, null);
    assert.deepEqual(v.git, { branch: "", base: "", commits: [] }); assert.equal(v.mainId, "main-1");
    const bare = buildView(project(), { milestones: [] }, live({ cap: 5 }));
    assert.deepEqual([bare.totals.cap, bare.totals.planCap], [5, 0]);
    assert.deepEqual(buildView(project(), {}, live()).milestones, []);
  });

  test("a flow's build stages and its beforeCommit hooks get their rows (#48)", () => {
    const dir = project();
    const flow: any = { id: "f", version: "1.0.0", title: "f", stages: [], hooks: { beforeCommit: ["licences", { run: "sbom" }] }, pipeline: { add: [{ id: "sec", title: "Security", kind: "command", run: "x" }] } };
    events(dir, [{ event: "approved", at: iso(0) }, { event: "hook-refused", hook: "beforeCommit", milestone: "M1", why: "licences exited 1", at: iso(5) },
      { event: "hook-refused", hook: "beforeCommit", milestone: "M3", at: iso(6) }, { event: "delivered", milestone: "M2", commit: "abc", at: iso(7) }]);
    const v = buildView(dir, plan(), live({ flow }));
    assert.deepEqual(v.stages.map((s: any) => s.id), ["build", "gate", "review", "sec", "beforeCommit", "commit"]);
    assert.deepEqual(v.stages.find((s: any) => s.id === "beforeCommit"), { id: "beforeCommit", title: "Before commit", kind: "hook", runs: ["licences", "sbom"] });
    assert.deepEqual(v.milestones.map((m: any) => m.stages.beforeCommit), [{ status: "fail", note: "licences exited 1" }, { status: "pass", note: "2 hooks passed" }, { status: "fail", note: "refused" }]);
    const one = buildView(dir, plan(), live({ flow: { ...flow, hooks: { beforeCommit: ["x"] } } }));
    assert.deepEqual(one.milestones[1].stages.beforeCommit, { status: "pass", note: "1 hook passed" });
    const none = buildView(project(), plan(), live({ flow: { ...flow, hooks: undefined } }));
    assert.deepEqual(none.stages.map((s: any) => s.id), ["build", "gate", "review", "sec", "commit"]);
    assert.equal(none.milestones[0].stages.beforeCommit, undefined);
    assert.deepEqual(buildView(project(), plan(), live({ flow: null })).milestones[0].stages.beforeCommit, undefined);
    const paused = project();
    events(paused, [{ event: "approved", at: iso(0) }, { event: "stage-blocked", milestone: "M1", stage: "beforeCommit", title: "beforeCommit hook", text: "x exited 1", at: iso(1) }]);
    assert.equal(buildView(paused, plan(), live({ flow })).now.sub, "Your flow's hook can only be passed: do what its message names, then Run");
    const fresh = buildView(project(), plan(), live({ flow }));
    assert.deepEqual(fresh.milestones[0].stages.beforeCommit, { status: "none", note: "" });
  });

  test("a run in progress: sessions, stages, revisions and the live line", () => {
    const dir = project();
    events(dir, [
      { at: iso(0), event: "approved" }, { at: iso(1), event: "run" },
      { at: iso(2), event: "gate", milestone: "M1", pass: false, out: "ok 1\nnot ok 2" },
      { at: iso(3), event: "approved" }, { at: iso(4), event: "run" }, { at: iso(5), event: "git", branch: "factory/p", base: "main" },
      { at: iso(6), event: "gate", milestone: "M1", pass: false, out: "PASS a\nFAIL b\nFAIL c" },
      { at: iso(7), event: "stage", milestone: "M1", stage: "review", pass: false, mustFix: 2, notes: 1 },
      { at: iso(8), event: "stage", milestone: "M3", stage: "review", status: "waived", notes: 3 },
      { at: iso(9), event: "fanout", milestone: "M1" }, { at: iso(10), event: "rework", milestone: "M1", round: 1 },
    ]);
    saveRec(dir, rec({ id: "old", started: T0 - 5000 }));
    saveRec(dir, rec({ id: "w1", started: T0 + 1000, ended: T0 + 2000, tokensOut: 100, cost: 1 }));
    saveRec(dir, rec({ id: "tri", role: "triage", stage: "triage", started: T0 + 1000 }));
    saveRec(dir, rec({ id: "plan", role: "main", stage: "planning", started: T0 + 1000 }));
    saveRec(dir, rec({ id: "m1", role: "main", milestone: "M1", started: T0 + 4000, ended: T0 + 5000, tokensOut: 50 }));
    const w2 = rec({ id: "w2", started: T0 + 9000, step: "b", now: "writing b.js" });
    const w3 = rec({ id: "w3", started: T0 + 9500, step: "a", now: "a".repeat(200), lines: ["1", "2", "3", "4", "5"] });
    const v = buildView(dir, plan(), live({ running: true, current: 0, working: true, agents: [w2, w3], gateWatch: { id: "M1", pass: false, at: Date.now() - 3000 }, branch: "" }));
    assert.equal(v.revision, 2); assert.equal(v.runs, 1);
    assert.deepEqual(v.sessions.map((s: any) => [s.id, s.rev]), [["w1", 1], ["m1", undefined], ["w2", undefined], ["w3", undefined]]);
    assert.equal(v.sessions[0].task, undefined); assert.deepEqual(v.sessions[0].lines, ["b", "c", "d"]); assert.equal(v.sessions[3].lines.length, 5);
    const m1 = v.milestones[0];
    assert.deepEqual(m1.stages.gate, { status: "none", note: "not built yet · 1 of 3 pass", at: iso(6) });
    assert.deepEqual(m1.stages.build, { status: "run", note: "2 steps" });
    assert.deepEqual(m1.stages.review, { status: "fail", note: "2 must-fix, 1 note" });
    assert.deepEqual(v.milestones[2].stages.review, { status: "waived", note: "3 notes, accepted by you" });
    assert.equal(m1.tokensOut, 50 + 10 + 10, "the worker of revision 1 is not counted"); assert.equal(m1.gateOut, "PASS a\nFAIL b\nFAIL c");
    assert.deepEqual(m1.earlier, { sessions: 1, tokensOut: 100, cost: 1 });
    assert.match(v.now.title, /^M1 · Build · a: a+$/); assert.equal(v.now.title.length, 150);
    assert.match(v.now.sub, /^2 sessions working · rework round 1 of 2 · gate red \d s ago$/);
    assert.equal(v.git.branch, "factory/p"); assert.equal(v.git.base, "main");
    assert.deepEqual(v.totals.capUsed, 50 + 10 + 10);
    assert.equal(v.health, null); assert.equal(v.blocked, null); assert.equal(v.escalate, null);
  });

  test("the live line while the main session builds, writes an approach, or the harness checks", () => {
    const dir = project();
    events(dir, [{ at: iso(0), event: "approved" }, { at: iso(1), event: "run" }, { at: iso(2), event: "gate", milestone: "M2", pass: false, out: "" }]);
    saveRec(dir, rec({ id: "main-M2", role: "main", milestone: "M2", started: T0 + 3000, ended: T0 + 4000 }));
    const writing = buildView(dir, plan(), live({ running: true, current: 1, working: true, awaiting: "M2" }));
    assert.deepEqual(writing.now, { state: "run", title: "M2 · pi is writing how it wants to build this, for your approval", sub: "No code is written yet. When the note is ready, this screen pauses and asks you. Chat shows it thinking." });
    const main: any = writing.sessions.find((s: any) => s.id === "main-M2");
    assert.deepEqual([main.ended, main.approach, main.now], [undefined, true, "writing its approach for your approval"]);
    assert.equal(writing.milestones[1].waitsApproach, true);
    assert.deepEqual(writing.milestones[1].stages.build, { status: "run", note: "approach note first, then main session" });
    assert.deepEqual(writing.milestones[1].stages.gate, { status: "none", note: "not built yet · 0 of 0 pass", at: iso(2) });
    const building = buildView(dir, plan(), live({ running: true, current: 1, working: true }));
    assert.deepEqual(building.now, { state: "run", title: "M2 · the main session is building", sub: "See Chat for what it writes" });
    assert.equal(building.sessions.find((s: any) => s.id === "main-M2")!.now, "building");
    const checking = buildView(dir, plan(), live({ running: true, current: 1 }));
    assert.deepEqual(checking.now, { state: "run", title: "M2 · the harness is checking", sub: "No model call" });
    assert.equal(checking.milestones[1].stages.gate.status, "fail", "built by the main session since the gate ran");
    const scan = buildView(dir, plan(), live({ running: true, current: -1 }));
    assert.deepEqual(scan.now.title, "The harness is checking the gates");
    const worker = rec({ id: "x", milestone: "M3", stage: "review", step: undefined, role: "reviewer" });
    const one = buildView(dir, plan(), live({ running: true, current: 2, agents: [worker], gateWatch: { id: "M1", pass: true, at: Date.now() + 5000 } }));
    assert.deepEqual(one.now, { state: "run", title: "M3 · Review · reviewer: x", sub: "" });
    assert.deepEqual(one.milestones[2].stages.review.status, "run");
    const green = buildView(dir, plan(), live({ running: true, current: 2, agents: [rec({ id: "y", milestone: "M3" })], gateWatch: { id: "M3", pass: true, at: Date.now() + 5000 } }));
    assert.equal(green.now.sub, "gate green 0 s ago");
    const noWatch = buildView(dir, plan(), live({ running: true, current: 2, agents: [rec({ id: "y", milestone: "M3", stage: "custom" })] }));
    assert.equal(noWatch.now.title, "M3 · custom · worker: x");
  });

  test("paused: escalation, plan health, review findings, stops; and done", () => {
    const pausedFor = (evs: any[], p = plan()) => { const dir = project(); events(dir, [{ at: iso(0), event: "approved" }, { at: iso(1), event: "run" }, ...evs]); return buildView(dir, p, live()); };
    const esc = pausedFor([{ at: iso(2), event: "escalate", milestone: "M1", reasons: [{ title: "t" }] }]);
    assert.deepEqual(esc.escalate, { milestone: "M1", reasons: [{ title: "t" }] }); assert.equal(esc.now.title, "Paused for you · this is bigger than a light task");
    assert.deepEqual(pausedFor([{ at: iso(2), event: "escalate", milestone: "M1" }]).escalate!.reasons, []);
    const h = pausedFor([{ at: iso(2), event: "plan-health", milestone: "M1", signals: [{ title: "s" }] }]);
    assert.deepEqual(h.health, { milestone: "M1", signals: [{ title: "s" }] }); assert.equal(h.now.title, "Paused for you · M1: the plan may be wrong");
    assert.deepEqual(pausedFor([{ at: iso(2), event: "plan-health", milestone: "M1" }]).health!.signals, []);
    assert.equal(pausedFor([{ at: iso(2), event: "plan-health", milestone: "M1" }, { at: iso(3), event: "plan-health-waived" }]).health, null);
    const b = pausedFor([{ at: iso(2), event: "stage-blocked", milestone: "M1", stage: "review", title: "Review", text: "MUST-FIX: x" }]);
    assert.deepEqual(b.blocked, { milestone: "M1", stage: "review", title: "Review", text: "MUST-FIX: x" }); assert.equal(b.now.title, "Paused for you · M1: Review did not pass");
    assert.equal(pausedFor([{ at: iso(2), event: "stage-blocked", milestone: "M1" }]).blocked!.text, "");
    const n = pausedFor([{ at: iso(2), event: "stage-blocked", milestone: "M1", stage: "review", title: "Review", text: "", notRun: "the reviewer ended without a verdict" }]);
    assert.deepEqual([n.blocked!.notRun, n.now.sub], ["the reviewer ended without a verdict", "It gave no verdict, so there is nothing to accept: click Run to start it again"], "#122: a stage that did not run cannot be accepted");
    const s = pausedFor([{ at: iso(2), event: "stop", reason: "M3 used its budget 2 times and is still red, so it needs the human\nmore" }]);
    assert.deepEqual(s.stopped, { kind: "budget used up", reason: "M3 used its budget 2 times and is still red, so it needs the human", milestone: "M3" });
    assert.equal(s.now.title, "Stopped · M3 used its budget 2 times and is still red, so it needs the human");
    const kind = pausedFor([{ at: iso(2), event: "stop", kind: "other", reason: "the model did not answer (fake/m): the monthly budget cap is reached" }]);
    assert.equal(kind.stopped!.kind, "other", "#127: the kind the stop carries decides, not words in its text");
    assert.equal(pausedFor([{ at: iso(2), event: "stop", reason: "approved files changed, stopping for the human: src/budget.js: changed after approval" }]).stopped!.kind, "locked file changed");
    const noReason = pausedFor([{ at: iso(2), event: "delivered", milestone: "M1" }, { at: iso(3), event: "stop" }]);
    assert.deepEqual(noReason.stopped, { kind: "other", reason: "", milestone: "M2" });
    const allDel = [{ at: iso(2), event: "delivered", milestone: "M1", commit: "abc" }, { at: iso(3), event: "delivered", milestone: "M2", commit: "" }, { at: iso(4), event: "delivered", milestone: "M3", commit: "def" }];
    const done = pausedFor(allDel);
    assert.deepEqual(done.now, { state: "done", title: "Every milestone is delivered", sub: "Next: try the product yourself. Nothing is merged yet" });
    assert.deepEqual(done.git.commits, [{ id: "M1", hash: "abc" }, { id: "M3", hash: "def" }]);
    assert.deepEqual(done.milestones[0].stages.commit, { status: "pass", note: "abc" });
    const stopAll = pausedFor([...allDel, { at: iso(5), event: "stop", reason: "all 3 gates are green" }]);
    assert.equal(stopAll.stopped!.milestone, "");
    const ran = pausedFor([{ at: iso(2), event: "stop", reason: "x" }, { at: iso(3), event: "run" }]);
    assert.equal(ran.stopped, null); assert.equal(ran.now.state, "idle");
  });

  test("custom pipelines: advisory, only some milestones, passed, light", () => {
    const pipeline = [{ id: "sec", title: "Security", kind: "agent", blocking: false }, { id: "e2e", title: "E2E", kind: "command", only: ["M2"] }];
    const dir = project();
    events(dir, [{ at: iso(1), event: "stage", milestone: "M1", stage: "sec", pass: false }, { at: iso(2), event: "stage", milestone: "M2", stage: "e2e", pass: true, mustFix: 0, notes: 1 },
      { at: iso(3), event: "gate", milestone: "M1", pass: true, out: "" }]);
    const v = buildView(dir, plan({ pipeline }), live({ flow: { profile: "light" } }));
    assert.deepEqual(v.stages.slice(2, 4), [{ id: "sec", title: "Security", kind: "agent", advisory: true, only: undefined }, { id: "e2e", title: "E2E", kind: "command", advisory: false, only: ["M2"] }]);
    assert.deepEqual(v.milestones[0].stages.sec, { status: "advisory", note: "" });
    assert.deepEqual(v.milestones[0].stages.e2e, { status: "skip", note: "" });
    assert.deepEqual(v.milestones[1].stages.e2e, { status: "pass", note: "1 note" });
    assert.deepEqual(v.milestones[0].stages.gate, { status: "pass", note: "", at: iso(3) });
    assert.deepEqual(v.milestones[0].stages.build, { status: "pass", note: "2 steps" });
    assert.equal(v.light, true); assert.equal(v.revision, 0);
  });

  test("a red gate after work on another milestone is a failure, and old sessions count as built", () => {
    const dir = project();
    events(dir, [{ at: iso(0), event: "approved" }, { at: iso(5), event: "gate", milestone: "M1", pass: false, out: "" }]);
    saveRec(dir, rec({ id: "w", started: T0 + 1000, ended: T0 + 4500 }));
    saveRec(dir, rec({ id: "open", started: T0 + 1000 }));
    const v = buildView(dir, plan(), live({ running: true, current: 2 }));
    assert.deepEqual(v.milestones[0].stages.gate.status, "fail");
    assert.deepEqual(v.milestones[0].stages.build.status, "fail");
    assert.equal(v.milestones[0].ms >= 3500, true);
    const sparse = project();
    events(sparse, [{ at: iso(5), event: "gate", milestone: "M1", pass: false }]);
    saveRec(sparse, { ...rec({ id: "main", role: "main", started: T0 + 1000, ended: T0 + 9000 }), tokensOut: undefined, cost: undefined, tokensIn: undefined } as any);
    const sv = buildView(sparse, plan({ budget: undefined }), live({ running: true, current: 0 }));
    assert.deepEqual([sv.milestones[0].budget, sv.milestones[0].gateOut, sv.milestones[0].tokensOut, sv.totals.tokensOut, sv.totals.capUsed], [0, "", 0, 0, 0]);
    assert.equal(sv.milestones[0].stages.gate.status, "none", "the main session does not build a milestone that has steps");
    const cur = buildView(dir, plan(), live({ running: true, current: 0 }));
    assert.deepEqual(cur.milestones[0].stages.gate.status, "fail", "the worker ended after the gate ran (within a second)");
  });
});

test("gatePassCount and gateFailCount count ✓ and ✗ lines (#13)", () => {
  assert.equal(gatePassCount("  ✓ adds\n  ✓ subtracts\nPASSED x"), 2);
  assert.equal(gateFailCount("  ✗ subtracts\nFAILED y\nFAIL z"), 2);
});

describe("buildView with several milestones in flight (graph runs, issue #2)", () => {
  test("each milestone in flight runs; a built one waits for its turn to merge; the headline names them", () => {
    const dir = project();
    events(dir, [{ at: iso(0), event: "approved" }, { at: iso(1), event: "run" },
      { at: iso(2), event: "gate", milestone: "M1", pass: false, out: "FAIL a" }, { at: iso(2), event: "gate", milestone: "M3", pass: false, out: "FAIL c" },
      { at: iso(5), event: "gate", milestone: "M3", pass: true, out: "PASS c" }, { at: iso(6), event: "built", milestone: "M3", commit: "abc", branch: "factory/ms-m3" }]);
    const p = plan({ milestones: [...plan().milestones.map((m: any) => ({ ...m, needs: [] }))] });
    const v = buildView(dir, p, live({ running: true, inFlight: ["M1", "M3"] }));
    const M1 = v.milestones[0], M3 = v.milestones[2];
    assert.equal(M1.stages.build.status, "run"); assert.equal(M1.stages.gate.status, "none"); assert.equal(M1.stages.gate.note, "not built yet · 0 of 1 pass");
    assert.equal(M1.inFlight, true); assert.deepEqual(M1.needs, []); assert.deepEqual(v.milestones[1].needs, []);
    assert.equal(M3.waitsToMerge, true); assert.equal(M3.stages.commit.note, "built · waits for its turn to merge");
    assert.deepEqual(v.now, { state: "run", title: "M1, M3 · the harness is checking", sub: "Built milestones merge in plan order" });
    const w = buildView(dir, p, live({ running: true, inFlight: ["M1", "M3"], agents: [rec({ id: "w", milestone: "M1", step: "a", ended: undefined, now: "writing" })] }));
    assert.match(w.now.sub, /^2 milestones in flight: M1, M3/);
    assert.equal(buildView(dir, plan(), live({ running: false, inFlight: ["M1"] })).milestones[0].stages.gate.status, "fail", "nothing is in flight once the run stopped");
  });
  test("a stage that blocked one milestone stays shown while another milestone goes on", () => {
    const dir = project();
    events(dir, [{ at: iso(0), event: "approved" }, { at: iso(1), event: "run" },
      { at: iso(2), event: "stage-blocked", milestone: "M1", stage: "review", title: "Review", text: "MUST-FIX: x" },
      { at: iso(3), event: "stage", milestone: "M3", stage: "review", pass: true }, { at: iso(4), event: "delivered", milestone: "M3", commit: "c3" }]);
    assert.deepEqual(buildView(dir, plan(), live()).blocked, { milestone: "M1", stage: "review", title: "Review", text: "MUST-FIX: x" });
    events(dir, [{ at: iso(0), event: "approved" }, { at: iso(2), event: "stage-blocked", milestone: "M1", stage: "review", title: "Review" }, { at: iso(3), event: "stage", milestone: "M1", stage: "review", status: "waived" }]);
    assert.equal(buildView(dir, plan(), live()).blocked, null);
    events(dir, [{ at: iso(0), event: "approved" }, { at: iso(2), event: "stage-blocked", milestone: "M1", stage: "review", title: "Review" }]);
    assert.equal(buildView(dir, plan(), live()).blocked!.text, "");
  });
});

test("the stage templates: review and end to end block the commit, security only reports (#54)", () => {
  assert.deepEqual(Object.values(STAGE_TEMPLATES).map((s) => [s.id, s.blocking]), [["review", true], ["e2e", true], ["security", false]]);
});

test("#94 buildResult: the Result pane of a milestone's Build stage shows the sessions of the approval in force, not an earlier M1's", () => {
  const since = T0 + 100_000;
  const recs = [
    rec({ id: "old", step: "money-module", started: T0, ended: T0 + 5, verdict: "done", summary: "the old task's worker text" }),
    rec({ id: "a", step: "json-output", started: since, ended: since + 5, verdict: "done", summary: "  wrote the flag\n" }),
    rec({ id: "a", step: "json-output", started: since, ended: since + 9, verdict: "done", summary: "wrote the flag, and its test" }),   // the same session, saved again
    rec({ id: "b", step: "json-output", rework: 2, started: since + 10, ended: since + 20 }),
    rec({ id: "c", label: "main session", started: since + 30 }),
    rec({ id: "other", milestone: "M2", started: since }), rec({ id: "rev", stage: "review", started: since }),
  ];
  assert.equal(buildResult(recs, "M1", since), "json-output: done\nwrote the flag, and its test\n\njson-output · attempt 2: ended\n\n\nmain session: running\n");
  assert.doesNotMatch(buildResult(recs, "M1", since), /old task/);
  assert.match(buildResult(recs, "M1", 0), /^money-module: done\nthe old task's worker text\n\njson-output: done/, "without an approval on record every session counts");
  assert.equal(buildResult(recs, "M3", since), "No session has worked on this milestone yet.");
  assert.equal(buildResult([recs[0]], "M1", since), "No session has worked on this milestone yet.", "only an earlier approval worked on an M1");
});

test("#122 reviewVerdict: findings or the no-findings line are a verdict; anything else is not", () => {
  assert.equal(NO_FINDINGS, "VERDICT: no findings");
  assert.deepEqual(reviewVerdict("I read the change.\n  MUST-FIX: a.js:1 — wrong\nNOTE: b.js:2 — fine\nnot a NOTE: line"), { must: ["MUST-FIX: a.js:1 — wrong"], notes: ["NOTE: b.js:2 — fine"], verdict: true });
  for (const said of ["VERDICT: no findings", "Looked at it.\n**VERDICT: no findings**", "verdict:  no findings.", "OK", "`OK`", "NONE", "None."]) assert.deepEqual(reviewVerdict(said), { must: [], notes: [], verdict: true }, said);
  for (const said of ["MUST-FIX: none found. The change is fine.", "MUST-FIX: None", "**MUST-FIX:** n/a\nNOTE: nothing to add", "MUST-FIX: no issues"]) assert.deepEqual(reviewVerdict(said), { must: [], notes: [], verdict: true }, `#150 ${said}`);
  assert.deepEqual(reviewVerdict("MUST-FIX: none of the inputs is checked, a.js:3").must, ["MUST-FIX: none of the inputs is checked, a.js:3"], "#150 only a line that says there is nothing is empty");
  for (const said of ["", "   \n", "DONE", "Nothing to fix.", "It looks OK to me", "VERDICT: no findings, except one", "Error: 400 the model server refused"]) assert.equal(reviewVerdict(said).verdict, false, said);
});

test("#122 checkerVerdict: a PROBLEM: line or an OK line is a verdict; silence is not", () => {
  assert.deepEqual(checkerVerdict("OK\nPROBLEM: R2 — no test, a.js:1\nPROBLEM: R3 — hard-coded"), { problems: 2, verdict: true });
  assert.deepEqual(checkerVerdict("- OK R1 has a test"), { problems: 0, verdict: true });
  assert.deepEqual(checkerVerdict("VERDICT: no problems"), { problems: 0, verdict: true });
  for (const said of ["", "Looks fine to me.", "OKAY then"]) assert.deepEqual(checkerVerdict(said), { problems: 0, verdict: false }, said);
});

test("#122 buildView: a stage that was interrupted is not started yet, and one without a verdict has not passed", () => {
  const stage = (over: any) => ({ at: iso(2), event: "stage", milestone: "M1", stage: "review", pass: false, ...over });
  const p = plan({ pipeline: [STAGE_TEMPLATES.review, STAGE_TEMPLATES.security] });
  const now = (evs: any[]) => { const dir = project(); events(dir, evs); return buildView(dir, p, live()).milestones[0].stages; };
  assert.deepEqual(now([{ at: iso(0), event: "approved" }, stage({ status: "interrupted", why: "it was stopped before it finished" })]).review, { status: "none", note: "interrupted · runs again at the next Run", ran: "interrupted" });
  const st = now([{ at: iso(0), event: "approved" }, stage({ status: "not-run", why: "the reviewer ended without a verdict", mustFix: 1 }), stage({ stage: "security", status: "not-run", why: "its session ended with exit 3" })]);
  assert.deepEqual(st.review, { status: "fail", note: "1 must-fix, did not run: the reviewer ended without a verdict", ran: "not-run" });
  assert.deepEqual(st.security, { status: "advisory", note: "did not run: its session ended with exit 3", ran: "not-run" });
});

test("buildView numbers a worker's attempts at its step over every Run of the approval (#141)", () => {
  const dir = project();
  events(dir, [{ event: "approved", at: iso(0) }, { event: "run", at: iso(1) }, { event: "run", at: iso(50) }]);
  const w = (id: string, s: number, step = "a", over: Partial<Rec> = {}) => rec({ id, step, started: T0 + s * 1000, ended: T0 + s * 1000 + 500, report: "long answer", ...over });
  for (const r of [w("w1", 2), w("w2", 10, "b"), w("w3", 20, "a", { run: 1, rework: 1 }), w("w4", 60, "a", { run: 2 }), rec({ id: "m", role: "main", started: T0 + 70_000 }), w("w5", 80, "")]) saveRec(dir, r);
  const v = buildView(dir, plan(), live());
  const by = Object.fromEntries(v.sessions.map((r: any) => [r.id, r.attempt]));
  assert.deepEqual(by, { w1: undefined, w2: undefined, w3: 2, w4: 3, m: undefined, w5: undefined });
  assert.ok(v.sessions.every((r: any) => r.report === undefined), "the report stays out of what the window is sent");
});
