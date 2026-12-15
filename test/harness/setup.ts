/** A project ready to run: contract, acceptance tests, a plan, and the human's approval. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTRACT, DESIGN_JSON, project, starter } from "../helpers.ts";
import type { FakePi } from "./fake-pi.ts";

// The metrics store of the machine is never touched by tests.
process.env.PI_FACTORY_DB ||= join(mkdtempSync(join(tmpdir(), "pf-db-")), "metrics.db");

/** Gate for M1: a.js must say "A" and b.js must say "B". One line per check; only a failing line names its file. */
export const GATE_M1 = `import { readFileSync, existsSync } from "node:fs";
const want = { "a.js": "A", "b.js": "B" }; let bad = 0;
for (const [f, w] of Object.entries(want)) { const ok = existsSync(f) && readFileSync(f, "utf8").trim() === w; console.log(ok ? "PASS" : "FAIL " + f); if (!ok) bad++; }
process.exit(bad ? 1 : 0);
`;
export const GATE_M2 = `import { readFileSync, existsSync } from "node:fs";
const ok = existsSync("c.js") && readFileSync("c.js", "utf8").trim() === "C"; console.log(ok ? "PASS" : "FAIL c.js"); process.exit(ok ? 0 : 1);
`;
export function plan(over: Record<string, unknown> = {}) {
  return {
    name: "Demo App", contract: "factory/CONTRACT.md",
    approved: ["factory/CONTRACT.md", "factory/plan.json", "factory/acceptance/**", "tools/**", "factory/design.json", "factory/DESIGN.md"], locked: ["factory/**", "tools/**"],
    maxAttempts: 2, parallel: 2, budget: { minutes: 10, tokens: 100000, turns: 50, maxOverruns: 2 }, cap: { runTokens: 100000 },
    ...starter(), tryout: { kind: "none" },
    pipeline: [],
    milestones: [
      { id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "a", goal: "write a.js", files: ["a.js"] }, { id: "b", goal: "write b.js", files: ["b.js"] }] },
    ],
    ...over,
  };
}
export function makeProject(p: any = plan(), extra: Record<string, string> = {}) {
  return project({
    "factory/plan.json": JSON.stringify(p, null, 2) + "\n",
    "factory/CONTRACT.md": CONTRACT,
    "factory/design.json": DESIGN_JSON,
    "factory/acceptance/m1.test.mjs": GATE_M1,
    "factory/acceptance/m2.test.mjs": GATE_M2,
    "tools/lint.mjs": "process.exit(0);\n",
    ...extra,
  });
}
/** The human approves (an interactive confirm) and the run starts. */
export async function approveAndRun(f: FakePi, dir: string) {
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  await f.factory("run", f.ctx(dir));
}
