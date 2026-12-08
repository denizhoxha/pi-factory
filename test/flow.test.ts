// The Flow graph is drawn from flowPreview(): every edge with its reason, and every plan fault at the step it concerns.
// Run: node --experimental-strip-types --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { flowPreview } from "../planning.ts";

const plan = (steps: any[], extra: any = {}) => ({ maxAttempts: 3, milestones: [{ id: "M1", goal: "g", gate: "node factory/acceptance/m1.test.mjs", steps }], ...extra });
const ms = (p: any) => flowPreview(p).data.milestones[0];
const step = (id: string, files: string[], needs?: string[]) => ({ id, goal: `do ${id}`, files, ...(needs ? { needs } : {}) });

test("independent steps share one wave and have no edges", () => {
  const m = ms(plan([step("a", ["a.js"]), step("b", ["b.js"])]));
  assert.deepEqual(m.waves.map((w: any[]) => w.map((s) => s.id)), [["a", "b"]]);
  assert.deepEqual(m.edges, []); assert.deepEqual(m.stepFaults, []);
});

test("a needs chain gives one wave per step and one needs edge per link", () => {
  const m = ms(plan([step("a", ["a.js"]), step("b", ["b.js"], ["a"]), step("c", ["c.js"], ["b"])]));
  assert.deepEqual(m.waves.map((w: any[]) => w.map((s) => s.id)), [["a"], ["b"], ["c"]]);
  assert.deepEqual(m.edges, [{ from: "a", to: "b", kind: "needs" }, { from: "b", to: "c", kind: "needs" }]);
});

test("two steps writing the same file get a derived edge that names the file", () => {
  const m = ms(plan([step("a", ["js/logic.js"]), step("b", ["js/logic.js", "b.js"])]));
  assert.deepEqual(m.edges, [{ from: "a", to: "b", kind: "file", file: "js/logic.js" }]);
  assert.deepEqual(m.derived, ["b runs after a: both write js/logic.js"]);
  assert.equal(m.waves.length, 2);
});

test("a declared need is not repeated as a derived edge", () => {
  const m = ms(plan([step("a", ["x.js"]), step("b", ["x.js"], ["a"])]));
  assert.deepEqual(m.edges, [{ from: "a", to: "b", kind: "needs" }]);
});

test("a circle is reported at every step in it, and those steps are still returned", () => {
  const f = flowPreview(plan([step("a", ["a.js"]), step("b", ["b.js"], ["c"]), step("c", ["c.js"], ["b"])]));
  const m = f.data.milestones[0];
  assert.deepEqual(m.waves.map((w: any[]) => w.map((s) => s.id)), [["a"]]);
  assert.deepEqual(m.stuck.map((s: any) => s.id), ["b", "c"]);
  assert.deepEqual(m.stepFaults.map((x: any) => [x.step, x.kind]), [["b", "circle"], ["c", "circle"]]);
  assert.ok(f.faults.some((x) => /circle/.test(x)));
});

test("an unknown need is a fault at the step that has it", () => {
  const m = ms(plan([step("a", ["a.js"], ["nope"])]));
  assert.deepEqual(m.stepFaults, [{ step: "a", kind: "unknown-need", need: "nope", text: 'needs "nope", which is not another step' }]);
  assert.deepEqual(m.edges, []);
});

test("the pipeline comes with its limits, and a stage limited by only is listed only where it runs", () => {
  const f = flowPreview({ ...plan([]), milestones: [{ id: "M1", goal: "g", gate: "x" }, { id: "M2", goal: "h", gate: "y" }],
    pipeline: [{ id: "review", title: "Review", kind: "agent", fixCycles: 2 }, { id: "sec", title: "Security", kind: "agent", blocking: false, only: ["M2"] }, { id: "e2e", title: "E2E", kind: "command", run: "x" }] });
  assert.deepEqual(f.data.pipeline.map((s: any) => [s.id, s.blocking, s.rounds, s.fixCycles]), [["review", true, 3, 2], ["sec", false, 3, 3], ["e2e", true, 0, 3]]);
  assert.deepEqual(f.data.milestones.map((m: any) => m.stages), [["review", "e2e"], ["review", "sec", "e2e"]]);
  assert.deepEqual(flowPreview(plan([])).data.pipeline.map((s: any) => s.id), ["review"]);
});
