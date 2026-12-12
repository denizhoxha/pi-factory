// Acceptance for #11, #12 and #13.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bareWait } from "../../../src/core/regulator.ts";
import { flowPreview } from "../../../src/planning/planning.ts";
import * as build from "../../../src/view/build.ts";

test("[R1] while :; is endless (#11)", () => assert.equal(bareWait("while :; do sleep 3; done"), Infinity));
test("[R2] while : then a newline is endless (#11)", () => assert.equal(bareWait("while :\ndo sleep 3; done"), Infinity));
test("[R3] until false is endless (#11)", () => assert.equal(bareWait("until false; do sleep 3; done"), Infinity));

const noFiles = { milestones: [{ id: "M", goal: "g", gate: "x", steps: [{ id: "s", goal: "g" }] }] } as any;
test("[R4] a step without files does not throw (#12)", () => assert.doesNotThrow(() => flowPreview(noFiles)));
test("[R5] a step without files is a fault (#12)", () => {
  let faults: string[] = []; try { faults = flowPreview(noFiles).faults; } catch { /* R4 reports the throw */ }
  assert.ok(faults.includes("M/s: no files"), JSON.stringify(faults));
});

const fails = (out: string) => { const f = (build as any).gateFailCount; assert.equal(typeof f, "function", "build.ts exports gateFailCount"); return f(out); };
test("[R6] ✓ lines pass (#13)", () => assert.equal(build.gatePassCount("  ✓ adds\n  ✓ subtracts"), 2));
test("[R7] ✗, FAIL and not ok lines fail (#13)", () => assert.equal(fails("  ✗ subtracts\nFAIL x\nnot ok 3 - y"), 3));
test("[R8] passing lines are not failures (#13)", () => assert.equal(fails("PASS a\n  ✓ b"), 0));
