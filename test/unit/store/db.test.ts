import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The store lives in one file per machine; tests point it at a temp folder before the module reads the setting.
process.env.PI_FACTORY_DB = join(mkdtempSync(join(tmpdir(), "pf-db-")), "sub", "metrics.db");
const db = await import("../../../src/store/db.ts");

const T = Date.parse("2026-01-01T00:00:00Z");
const at = (s: number) => new Date(T + s * 1000).toISOString();

describe("stopKind", () => {
  test("names why a run stopped", () => {
    const cases: [string, string][] = [
      ["M1: what you asked for conflicts with the contract", "contract conflict"], ["M1: the approach note is ready. Approve it", "approach approval"],
      ["M1: the approach note took too long", "approach too long"], ["M1: the plan may be wrong (x)", "plan health"],
      ["M1: Review still has open findings after 3 fix cycles", "review findings left"], ["M1: Review did not pass", "review findings left"],
      ["M1: Review did not run to a verdict (the reviewer ended without a verdict: no findings, and no line that says there are none). Run starts it again", "review gave no verdict"],
      ["M1: this is bigger than a light task", "light task escalated"], ["M1 used its budget 2 times", "budget used up"],
      ["the run reached its cap of 5 output tokens", "token cap"], ["the run worked for 120 min, its time cap, so it needs the human", "time cap"], ["M1 is still red after 4 attempts", "gate still red"],
      ["approved files changed, stopping", "locked file changed"], ["M1: the approved approach note changed", "locked file changed"],
      ["stopped by the human", "you stopped it"], ["pi was closed", "pi was closed"], ["pi ended without stopping the run", "pi was closed"],
      ["all 3 gates are green", "finished"], ["Every milestone is delivered", "finished"], ["something else", "other"]];
    for (const [r, k] of cases) assert.equal(db.stopKind(r), k, r);
  });
  test("#127: approved files changed is tested first, whatever the file is called", () => {
    for (const r of ["approved files changed, stopping for the human: src/budget.js: changed after approval", "M1: approved files changed, stopping for the human: docs/cap notes.md: missing",
      "approved files changed, stopping for the human: tools/open findings.mjs: added after approval"]) assert.equal(db.stopKind(r), "locked file changed", r);
  });
  test("#127: a stop that carries its kind is not read from its text", () => {
    assert.equal(db.stopKindOf({ kind: "you stopped it", reason: "the provider said: budget cap reached" }), "you stopped it");
    assert.equal(db.stopKindOf({ kind: "other", reason: "the model did not answer (x): monthly budget used up" }), "other");
    assert.equal(db.stopKindOf({ reason: "M1 used its budget 2 times" }), "budget used up", "an older log has no kind: the text decides");
    assert.equal(db.stopKindOf({ kind: "not a kind", reason: "stopped by the human" }), "you stopped it", "a kind the harness does not know is not believed");
    assert.equal(db.stopKindOf({}), "other");
    assert.ok(db.STOP_KINDS.includes(db.stopKind("anything")));
  });
});

describe("the store", () => {
  const root = "/projects/demo";
  const events = [
    { at: at(0), event: "approved" }, { at: at(1), event: "run" },
    { at: at(2), event: "gate", milestone: "M1", pass: false, out: "big", text: "t", extra: 1 },
    { at: at(3), event: "rework", milestone: "M2" },
    { at: at(4), event: "stage", milestone: "M1", stage: "review", mustFix: 2, found: 3 }, { at: at(5), event: "fix", milestone: "M1", merged: true },
    { at: at(6), event: "fix", milestone: "M1", merged: false }, { at: at(7), event: "stage", milestone: "M1", stage: "review", mustFix: 0 },
    { at: at(7), event: "stage", milestone: "M2", stage: "review", by: "human" }, { at: at(7), event: "stage", milestone: "M2", stage: "sec", mustFix: 1 },
    { at: at(8), event: "delivered", milestone: "M1" }, { at: at(9), event: "stop", reason: "M2 used its budget 2 times" },
    { at: at(12), event: "run" }, { at: at(13), event: "delivered", milestone: "M2" }, { at: at(14), event: "stop", reason: "all 2 gates are green" },
    { at: at(15), event: "stop", reason: "the run reached its cap" },
    { at: at(16), event: "quickcheck", findings: 2 }, { at: at(16), event: "quickcheck" }, { at: at(16), event: "blocked" }, { at: at(16), event: "regulated" }, { at: at(16), event: "answer" },
    // red gates the harness saw: of a milestone one model built (M1, M2), and of one nobody on record built (M9)
    { at: at(17), event: "gate", milestone: "M1", pass: false, by: "harness" }, { at: at(17), event: "gate", milestone: "M2", pass: false, by: "harness" },
    { at: at(17), event: "gate", milestone: "M9", pass: false, by: "harness" }, { at: at(17), event: "gate", milestone: "M1", pass: true, by: "harness" },
  ];
  const recs = [
    { id: "w1", run: 1, role: "worker", milestone: "M1", stage: "build", started: T + 1500, ended: T + 3000, turns: 3, tokensIn: 10, tokensOut: 100, cost: 0.5, verdict: "done", parent: "main-pi", model: "acme/big",
      changed: ["a.js", "b.js"], offPlan: ["b.js", "c.js"], logFile: "factory/.sessions/x_w1.jsonl", worktree: ".worktrees/m1-a", branch: "factory/wt", commit: "abc", summary: "s".repeat(700) },
    { id: "w2", role: "worker", milestone: "M2", started: T + 2000, ended: T + 2500, tokensOut: 50, cost: 0.2, verdict: "blocked", parent: "main-pi", model: "acme/small", rework: 1 },
    { id: "main-1-M1", role: "main", milestone: "M1", started: T + 1000, tokensOut: 30, piSession: "main-pi", model: "acme/big" },
    { id: "r1", role: "reviewer", milestone: "M1", started: T + 4000, ended: T + 4100, tokensOut: 5, verdict: "2 must-fix" },
    { id: "plan-x", role: "main", milestone: "", stage: "planning", started: T - 1000, piSession: "plan-pi" },
  ];

  test("is available, and a sync fills it from the logs", () => {
    assert.equal(db.dbAvailable(), true);
    db.syncDb(root, "demo", recs, events, { "main-pi": "/s/main.jsonl", r1: "factory/.sessions/r1.jsonl" });
    const st = db.stats(root);
    assert.deepEqual(st.here, { sessions: 5, files: 3, events: events.length, stops: 0 });
    assert.deepEqual([st.projects, st.version, st.file], [1, 2, process.env.PI_FACTORY_DB]);
  });

  test("whereSession finds a session by the start of its id, with its files and where it lives", () => {
    assert.deepEqual(db.whereSession("w1"), [], "fewer than 4 characters");
    const [w] = db.whereSession("main");
    assert.equal(w.id, "main-1-M1"); assert.equal(w.log_file, "/s/main.jsonl");
    const [r] = db.whereSession("r1-x".slice(0, 2) + "xx");
    assert.equal(r, undefined);
    db.syncDb(root, "demo", [{ ...recs[0], id: "w1-long-id" }], events);
    const [x] = db.whereSession("w1-l");
    assert.deepEqual(x.files.map((f: any) => ({ ...f })), [{ path: "a.js", off_plan: 0 }, { path: "b.js", off_plan: 1 }, { path: "c.js", off_plan: 1 }]);
    assert.deepEqual([x.revision, x.cwd, x.branch, x.commit_sha, x.parent, x.project, x.log_file], [1, ".worktrees/m1-a", "factory/wt", "abc", "main-pi", "demo", "factory/.sessions/x_w1.jsonl"]);
  });

  test("fileHistory lists the sessions that changed a file", () => {
    assert.deepEqual(db.fileHistory(root, "b.js").map((r: any) => [r.id, r.off_plan]), [["w1", 1], ["w1-long-id", 1]]);
    assert.deepEqual(db.fileHistory(root, "zzz"), []);
  });

  test("value: delivered, first time right, review, the human, what was caught", () => {
    const v = db.value(root);
    assert.equal(v.delivered, 2); assert.equal(v.sessions, 5);
    assert.equal(v.firstTime, 1, "M2 had a rework round");
    assert.deepEqual(v.review, { stages: 2, withFindings: 2, found: 4, fixedByBuild: 3, left: 1, fixes: 2, fixesMerged: 1, askedYou: 0 });
    assert.deepEqual(v.human.stops, [{ kind: "budget used up", count: 1 }, { kind: "finished", count: 1 }, { kind: "token cap", count: 1 }]);
    assert.deepEqual([v.human.asked, v.human.waits, v.human.waitMs], [2, 1, 3000]);
    assert.equal(v.human.decisions, 2);
    assert.deepEqual(v.notClean, { sessions: 1, tokensOut: 50, cost: 0.2 });
    assert.deepEqual(v.caught, { planHealth: 0, quickRefused: 1, reworks: 1, fixesRejected: 1, blockedCommands: 2, lint: 0, offList: 0, lockViolations: 0, budget: 0, caps: 0, escalations: 0 });
    assert.equal(v.perDelivered.tokens, Math.round((100 + 50 + 30 + 5 + 100) / 2));
    assert.equal(db.value("/nothing").perDelivered, null);
  });

  test("snapshots and trend: stops over time, per milestone, every project, repeated signals", () => {
    const a = { totals: { turns: 1, input: 2, output: 3, reasoning: 0, cacheRead: 0, cost: 0.1, toolCalls: 4, toolErrors: 0, wallMs: 5, humanMs: 0 }, harness: { redGates: 1, reworks: 0 },
      signals: [{ level: "high", title: "Repeated command: ls ×4", evidence: "e" }, { level: "medium", title: "Large tool output: 1.5k tokens" }] };
    const extra = { revision: 1, sessions: 2, delivered: 1, milestones: 2 };
    db.snapshotDb(root, "first", a, extra);
    const until = Date.now() + 5; while (Date.now() < until) { /* a new millisecond for the next key */ }
    db.snapshotDb(root, "second", a, extra);
    const t = db.trend(root);
    assert.equal(t.stops.length, 2); assert.equal(t.stops[0].reason, "first"); assert.equal(t.stops[0].signals_high, 1);
    assert.deepEqual(t.repeated.map((r: any) => [r.title, r.times]).sort(), [["Large tool output: tokens", 2], ["Repeated command: ls", 2]]);
    assert.deepEqual(t.byMilestone.map((m: any) => [m.milestone, m.sessions, m.not_clean]), [["M1", 4, 0], ["M2", 1, 1]]);
    assert.equal(t.projects[0].delivered, 2); assert.equal(t.value.delivered, 2); assert.equal(t.file, process.env.PI_FACTORY_DB);
    db.syncDb("/projects/empty", "empty", [], []);
    const p = db.trend(root).projects.find((x: any) => x.name === "empty");
    assert.deepEqual([p.delivered, p.first_time, p.per_delivered, p.asked], [0, 0, null, 0]);
  });

  test("families: what each human session cost with the sessions it started", () => {
    const f = db.families(root);
    const main = f.find((x: any) => x.mother === "main-pi");
    assert.deepEqual([main.main_rows, main.children, main.own_tokens_out], [1, 3, 30]);
    assert.ok(f.find((x: any) => x.mother === "plan-pi"));
    assert.deepEqual(main.models.split(",").sort(), ["acme/big", "acme/small"], "the models of a pi session and of what it started (#105)");
    assert.equal(f.find((x: any) => x.mother === "plan-pi").models, "unknown");
  });

  test("#280 a session is counted under its model and the level of thinking it was started with", () => {
    assert.deepEqual([db.modelLabel({ model: "a/b", thinking: "high" }), db.modelLabel({ model: "a/b" }), db.modelLabel({ thinking: "high" }), db.modelLabel({})], ["a/b · high", "a/b", "", ""]);
  });
  test("byModel: sessions, tokens, cost and time per model and per role, with rework and red gates (#105)", () => {
    const m = db.byModel(root);
    assert.deepEqual(m.models.map((x: any) => [x.model, x.sessions, x.tokens_out, x.reworks, x.not_clean, x.red_gates]),
      [["acme/big", 3, 230, 0, 0, 1], ["acme/small", 1, 50, 1, 1, 1], ["unknown", 2, 5, 0, 0, 0]]);
    const big = m.models[0];
    assert.deepEqual(big.roles.map((r: any) => [r.role, r.sessions, r.tokens_out]), [["worker", 2, 200], ["build (main session)", 1, 30]]);
    assert.deepEqual([big.ms, big.cost, big.turns, big.tokens_in], [3000, 1, 6, 20]);
    assert.deepEqual(m.models[2].roles.map((r: any) => r.role), ["reviewer", "planning (main session)"], "a session recorded without a model is listed as unknown");
    assert.equal(m.redGatesShared, 1, "a red gate of a milestone no one model built is not counted for a model");
    assert.deepEqual(db.byModel("/nothing"), { models: [], redGatesShared: 0 });
    const t = db.trend(root);
    assert.deepEqual(t.byModel, m);
    assert.deepEqual(t.models.filter((x: any) => x.root === root).map((x: any) => [x.name, x.model, x.sessions, x.tokens_out, x.reworks]),
      [["demo", "acme/big", 3, 230, 0], ["demo", "acme/small", 1, 50, 1], ["demo", "unknown", 2, 5, 0]], "every project, split by model");
    assert.deepEqual(db.stats(root).models.map((x: any) => [x.model, x.sessions]), [["acme/big", 3], ["unknown", 2], ["acme/small", 1]]);
    assert.equal(db.whereSession("main")[0].model, "acme/big");
  });

  test("a data point names the models that worked up to it; an older one reads as unknown (#105)", () => {
    const a = { totals: { turns: 1, input: 2, output: 3, reasoning: 0, cacheRead: 0, cost: 0, toolCalls: 0, toolErrors: 0, wallMs: 5, humanMs: 0 }, harness: { redGates: 0, reworks: 0 }, signals: [],
      models: [{ model: "acme/big" }, { model: "acme/small" }] };
    const until = Date.now() + 5; while (Date.now() < until) { /* a new millisecond for the next key */ }
    db.snapshotDb(root, "third", a, { revision: 1, sessions: 2, delivered: 1, milestones: 2 });
    assert.deepEqual(db.trend(root).stops.map((x: any) => [x.reason, x.models]), [["first", "unknown"], ["second", "unknown"], ["third", "acme/big, acme/small"]]);
  });

  test("a sync is idempotent, and a log that started over is read again", () => {
    db.syncDb(root, "demo", recs, events);
    assert.equal(db.stats(root).here.events, events.length);
    db.syncDb(root, "demo", recs, events.slice(0, 3));
    assert.equal(db.stats(root).here.events, 3);
    db.syncDb(root, "demo", recs, [{ at: at(100), event: "approved" }, { event: "x" }]);
    assert.equal(db.stats(root).here.events, 2);
    db.syncDb(root, "demo", [{ id: "bad", started: {} }], [], {});
    assert.equal(db.stats(root).here.sessions, 6, "a failing sync is rolled back");
    db.forgetProject(root);
    assert.deepEqual(db.stats(root).here, { sessions: 0, files: 0, events: 0, stops: 3 });
  });
});
