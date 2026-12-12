// Milestones and stages as a dependency graph (issue #2): the order code derives, the faults it reports, and the scheduler's
// two rules (who may start, who merges next). Run: npm test
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { blockedBy, gateFiles, graphFaults, limiter, milestoneGraph, needMet, nextInLine, readyToStart, stageGraph, stagesReady } from "../../../src/plan/graph.ts";

const m = (id: string, needs?: any, files: string[] = [], gate = `node factory/acceptance/${id.toLowerCase()}.test.mjs`) =>
  ({ id, goal: `do ${id}`, gate, ...(needs !== undefined ? { needs } : {}), ...(files.length ? { steps: [{ id: "s", goal: "g", files }] } : {}) });
const st = (id: string, needs?: any, blocking = true) => ({ id, title: id, kind: "command", run: "true", blocking, ...(needs !== undefined ? { needs } : {}) });

describe("milestoneGraph", () => {
  test("a plan without needs is the old chain: one milestone after another, nothing to draw", () => {
    const g = milestoneGraph({ milestones: [m("M1", undefined, ["a.js"]), m("M2", undefined, ["a.js"]), m("M3")] });
    assert.equal(g.graph, false);
    assert.deepEqual(g.needs, { M1: [], M2: ["M1"], M3: ["M2"] });
    assert.deepEqual(g.waves, [["M1"], ["M2"], ["M3"]]);
    assert.deepEqual(g.edges, []); assert.deepEqual(g.faults, []);
  });
  test("two independent milestones share a wave", () => {
    const g = milestoneGraph({ milestones: [m("M1", [], ["a.js"]), m("M2", [], ["b.js"])] });
    assert.equal(g.graph, true); assert.deepEqual(g.waves, [["M1", "M2"]]); assert.deepEqual(g.edges, []);
  });
  test("a diamond: A, then B and C at once, then D", () => {
    const g = milestoneGraph({ milestones: [m("A", []), m("B", ["A"]), m("C", ["A"]), m("D", ["B", "C", "B"])] });
    assert.deepEqual(g.waves, [["A"], ["B", "C"], ["D"]]);
    assert.deepEqual(g.needs.D, ["B", "C"], "a repeated need counts once");
    assert.deepEqual(g.edges.map((e) => `${e.from}>${e.to}:${e.kind}`), ["A>B:needs", "A>C:needs", "B>D:needs", "C>D:needs"]);
  });
  test("milestones whose steps write the same file, or whose gates run the same test, are never built together", () => {
    const g = milestoneGraph({ milestones: [m("M1", [], ["src/a.js", "src/b.js"]), m("M2", [], ["src/a.js"]), m("M3", [], ["c.js"], "node factory/acceptance/m1.test.mjs && node factory/acceptance/m3.test.mjs"), m("M4", ["M2"], ["src/a.js"])] });
    assert.deepEqual(g.edges, [
      { from: "M2", to: "M4", kind: "needs" },
      { from: "M1", to: "M2", kind: "file", file: "src/a.js" },
      { from: "M1", to: "M3", kind: "gate", file: "factory/acceptance/m1.test.mjs" },
    ], "M4 already needs M2, the last writer of src/a.js, so no second edge");
    assert.deepEqual(g.waves, [["M1"], ["M2", "M3"], ["M4"]]);
  });
  test("faults: unknown need, itself, listed after it, a circle, not a list", () => {
    const g = milestoneGraph({ milestones: [m("A", ["C"]), m("B", ["B", "nope"]), m("C", ["A"]), m("D", ["E"]), m("E", []), m("F", "A"), { goal: "no id" }] });
    assert.deepEqual(g.faults, [
      "milestone A: waits in a circle: A → C",
      "milestone B: needs itself",
      'milestone B: needs "nope", which is not a milestone of this plan',
      "milestone C: waits in a circle: A → C",
      "milestone D: needs E, which is listed after it: list E first",
      'milestone F: "needs" must be a list of milestone ids',
    ]);
    assert.deepEqual(g.nodeFaults.map((f) => `${f.id}:${f.kind}`), ["A:circle", "B:self", "B:unknown-need", "C:circle", "D:later", "F:not-a-list"]);
    assert.deepEqual(g.needs.C, [], "a need caught in a circle is not followed");
  });
  test("a plan with no milestones list is empty", () => {
    assert.deepEqual(milestoneGraph(null).order, []); assert.deepEqual(milestoneGraph({ milestones: [{ id: "M1", gate: "x", steps: [{ id: "s" }, null] }] }).waves, [["M1"]]);
    assert.deepEqual(milestoneGraph({ milestones: [{ id: "M1", needs: [], gate: "x", steps: [{ id: "s" }, null] }, { id: "M2", needs: [] }] }).waves, [["M1", "M2"]]);
    assert.deepEqual(gateFiles(undefined as any), []);
  });
});

describe("stageGraph", () => {
  test("a pipeline without needs is the old chain", () => {
    const g = stageGraph([st("review"), st("e2e")]);
    assert.equal(g.graph, false); assert.deepEqual(g.needs, { review: [], e2e: ["review"] }); assert.deepEqual(g.waves, [["review"], ["e2e"]]);
  });
  test("a stage diamond", () => {
    const g = stageGraph([st("lint", []), st("review", ["lint"]), st("unit", ["lint"]), st("e2e", ["review", "unit"]), st("sec", [], false)]);
    assert.deepEqual(g.waves, [["lint", "sec"], ["review", "unit"], ["e2e"]]); assert.deepEqual(g.faults, []);
  });
  test("faults: an advisory need, a reserved need, two stages with one id", () => {
    const g = stageGraph([st("sec", [], false), st("e2e", ["sec", "gate"]), st("e2e", []), null as any, "x" as any]);
    assert.deepEqual(g.faults, [
      "stage e2e: another stage has the same id",
      'stage e2e: needs "gate", which runs before every stage anyway',
      "stage e2e: needs sec, which is advisory: an advisory stage only reports, so nothing can wait for its pass",
    ]);
    assert.deepEqual(stageGraph(undefined as any).order, []);
  });
  test("graphFaults gives both", () => {
    assert.deepEqual(graphFaults({ milestones: [m("A", ["Z"])], pipeline: [st("x", ["y"])] }), ['milestone A: needs "Z", which is not a milestone of this plan', 'stage x: needs "y", which is not a stage of this plan']);
    assert.deepEqual(graphFaults({ milestones: [m("A")] }), []);
  });
});

describe("the scheduler's rules", () => {
  const g = milestoneGraph({ milestones: [m("A", []), m("B", ["A"]), m("C", []), m("D", ["B", "C"])] });
  test("whatever has its needs merged may start", () => {
    assert.deepEqual(readyToStart(g, new Set(), new Set()), ["A", "C"]);
    assert.deepEqual(readyToStart(g, new Set(["A"]), new Set(["A", "C"])), ["B"]);
  });
  test("merges go in line: the earliest-listed milestone whose needs are merged, whoever finished first", () => {
    assert.equal(nextInLine(g, new Set(), new Set()), "A", "C may be built first; it still waits for A");
    assert.equal(nextInLine(g, new Set(["A"]), new Set(["A"])), "B", "B became ready by A's merge and is listed before C");
    assert.equal(nextInLine(g, new Set(["A"]), new Set(["A", "B"])), "C", "B paused: it does not hold up C");
    assert.equal(nextInLine(g, new Set(["A", "C"]), new Set(["A", "B", "C"])), null, "D needs the paused B: nothing is left");
  });
  test("what waits on a paused milestone, directly or not", () => {
    assert.deepEqual([...blockedBy(g, new Set(["A"]))], [["B", "A"], ["D", "A"]]);
  });
  test("stages: ready when their needs passed; stuck when a blocking need failed", () => {
    const s = stageGraph([st("lint", []), st("review", ["lint"]), st("unit", ["lint"]), st("e2e", ["review", "unit"]), st("doc", ["e2e"])]);
    assert.deepEqual(stagesReady(s, {}, new Set()), { ready: ["lint"], stuck: [] });
    assert.deepEqual(stagesReady(s, { lint: "pass" }, new Set(["review"])), { ready: ["unit"], stuck: [] });
    assert.deepEqual(stagesReady(s, { lint: "pass", review: "fail", unit: "pass" }, new Set()), { ready: [], stuck: ["e2e", "doc"] });
    assert.deepEqual(stagesReady(stageGraph([st("a"), st("b")]), { a: "advisory" }, new Set()).ready, ["b"], "in a chain, a finished advisory stage lets the next one go");
    assert.deepEqual(["pass", "waived", "skip", "advisory", "fail", undefined].map((x) => needMet(x as any)), [true, true, true, true, false, false]);
  });
});

test("limiter: at most n at once, the rest in the order they asked", async () => {
  const l = limiter(2); const order: string[] = []; let peak = 0;
  const job = (id: string, ms: number) => l.run(async () => { peak = Math.max(peak, l.active); order.push(`+${id}`); await new Promise((r) => setTimeout(r, ms)); order.push(`-${id}`); return id; });
  const all = Promise.all([job("a", 30), job("b", 10), job("c", 5), job("d", 5)]);
  assert.equal(l.waiting, 2);
  assert.deepEqual(await all, ["a", "b", "c", "d"]);
  assert.equal(peak, 2); assert.deepEqual(order.slice(0, 3), ["+a", "+b", "-b"]); assert.equal(order[3], "+c");
  await assert.rejects(limiter(0).run(async () => { throw new Error("boom"); }), /boom/);
});

test("validatePlan (and so /factory validate and the plan check) reports circles, unknown needs and invalid stage dependencies", async () => {
  const { validatePlan } = await import("../../../src/planning/planning.ts");
  const { validPlan, validProject } = await import("../../helpers.ts");
  const one = validPlan().milestones[0];
  const dir = validProject(validPlan({
    milestones: [{ ...one, id: "M1", needs: ["M2"] }, { ...one, id: "M2", needs: ["M1"], steps: [{ id: "b", goal: "g", files: ["src/b.js"] }] }, { ...one, id: "M3", needs: ["M9"], steps: [{ id: "c", goal: "g", files: ["src/c.js"] }] }],
    pipeline: [{ id: "sec", title: "S", kind: "agent", prompt: "security.md", blocking: false }, { id: "e2e", title: "E", kind: "command", run: "true", needs: ["sec"] }] }));
  const faults = validatePlan(dir).filter((f) => /^(milestone|stage) /.test(f));
  assert.deepEqual(faults, ["milestone M1: waits in a circle: M1 → M2", "milestone M2: waits in a circle: M1 → M2", 'milestone M3: needs "M9", which is not a milestone of this plan',
    "stage e2e: needs sec, which is advisory: an advisory stage only reports, so nothing can wait for its pass"]);
});
