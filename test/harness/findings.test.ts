// What the first real-model runs found in the engine (#86, #88, #92, #95, #96, #98), each held by a test through the fake pi.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { project, write } from "../helpers.ts";
import { events, loadHarness } from "./fake-pi.ts";
import { PROJECT_FLOW } from "../../flow.ts";

const lastNote = (f: any) => f.notes.at(-1)!.text;
const json = (dir: string, p: string) => JSON.parse(readFileSync(join(dir, p), "utf8"));
const planning = (dir: string) => json(dir, "factory/planning.json");
const DECISIONS = "## Decisions\n1. a\n2. b\n3. c\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nNone\n";
/** A converter as a pack's import is: it writes plan.json with only `contract` and `milestones`. */
const CONVERTER = `import { mkdirSync, writeFileSync } from "node:fs";
mkdirSync("factory", { recursive: true });
writeFileSync("factory/CONTRACT.md", "# Contract\\n");
writeFileSync("factory/plan.json", JSON.stringify({ contract: "factory/CONTRACT.md", milestones: [{ id: "M1", goal: "one", gate: "node factory/acceptance/m1.test.mjs" }] }));
`;

test("#86: after a converter stage wrote plan.json, shell commands and edits of the planning session still work", async () => {
  const dir = project({
    [PROJECT_FLOW]: JSON.stringify({ extends: "standard@1.0.0", stages: [{ id: "import", before: "contract", title: "Import", kind: "command", run: "node tools/convert.mjs", produces: "factory/CONTRACT.md" }] }),
    "tools/convert.mjs": CONVERTER, "factory/draft/DECISIONS.md": DECISIONS,
  });
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --product a calculator", c);
  await f.factory("next", c);
  assert.deepEqual([planning(dir).stage, planning(dir).ran.state], ["import", "done"]);
  // The starter keys are there as soon as the converter has written the plan, around what it wrote.
  const plan = json(dir, "factory/plan.json");
  assert.deepEqual(plan.milestones.map((m: any) => m.id), ["M1"]);
  assert.ok(plan.lint.length && plan.locked.includes("factory/**") && plan.rules.length && plan.commands.gates, "the starter keys are in the plan");
  assert.equal(events(dir, "starter-installed").length, 1);
  await f.factory("next", c);
  assert.equal(planning(dir).stage, "contract");
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  assert.equal(await call("bash", { command: "echo ok" }), undefined, "a shell command is not refused, and does not throw");
  assert.equal(await call("write", { path: "factory/CONTRACT.md" }), undefined);

  // A plan that still has only the converter's keys (the starter could not be added) is read as having no locks, lint or rules.
  write(dir, { "factory/plan.json": JSON.stringify({ contract: "factory/CONTRACT.md", milestones: plan.milestones, lint: "none" }) });
  await f.factory("validate", c);   // any command reads the plan again
  assert.equal(await call("bash", { command: "pwd" }), undefined);
  assert.equal(await call("bash", { command: "rm -rf factory/acceptance" }), undefined, "nothing is locked while planning");
  assert.deepEqual(await f.emit("tool_result", { toolName: "write", input: { path: "src/a.js" }, content: [] }, c), [undefined]);
  assert.equal(existsSync(join(dir, "tools/lint.mjs")), true);
});
