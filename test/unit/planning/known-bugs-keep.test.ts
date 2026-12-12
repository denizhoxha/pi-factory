// Characterisation for the fixes of #11, #12 and #13: what must stay as it is. These pass on the unchanged code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bareWait } from "../../../src/core/regulator.ts";
import { flowPreview } from "../../../src/planning/planning.ts";
import { gatePassCount } from "../../../src/view/build.ts";

test("[K1] while true is endless", () => assert.equal(bareWait("while true; do sleep 3; done"), Infinity));
test("[K2] a loop with a real condition is not judged", () => assert.equal(bareWait("while [ -f x ]; do sleep 5; done"), 0));
test("[K3] a counted loop waits count × sleep", () => assert.equal(bareWait("for i in $(seq 1 10); do sleep 2; done"), 20));
test("[K4] a valid plan previews without faults", () => {
  const f = flowPreview({ milestones: [{ id: "M1", goal: "g", gate: "node t.mjs", steps: [{ id: "a", goal: "write a", files: ["a.js"] }, { id: "b", goal: "write b", files: ["b.js"], needs: ["a"] }] }] } as any);
  assert.deepEqual(f.faults, []);
  assert.ok(f.lines.includes("    • a: write a  [writes a.js]"), f.lines.join("\n"));
});
test("[K5] PASS and ok lines count", () => assert.equal(gatePassCount("PASS a\nok 2 - b\nFAIL c"), 2));
test("[K6] ✓ in the middle of a line does not count", () => assert.equal(gatePassCount("note: ✓ done"), 0));
