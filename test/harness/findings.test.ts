// What the first real-model runs found in the engine (#86, #88, #92, #95, #96, #98), each held by a test through the fake pi.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { makeProject, plan } from "./setup.ts";
import { CONTRACT, project, write } from "../helpers.ts";
import { events, loadHarness } from "./fake-pi.ts";
import { PROJECT_FLOW, RESOLVED } from "../../flow.ts";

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

const LIGHT_STEP = { id: "M1", goal: "greet by name", gate: "node factory/acceptance/greet.test.mjs", steps: [{ id: "a", goal: "write greet.mjs", files: ["greet.mjs"] }] };

test("#88: a light plan starts in a folder that was never planned in, and can be approved", async () => {
  const dir = project();
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("light A script greet.mjs that prints Hello, <name>!", c);
  const pj = json(dir, "factory/plan.json");
  assert.deepEqual([pj.light, pj.cap.runTokens, pj.flow, pj.milestones], [true, 40000, undefined, []]);
  assert.ok(pj.lint.length && existsSync(join(dir, "tools/lint.mjs")));
  assert.deepEqual([planning(dir).stage, planning(dir).light], ["light", true]);
  assert.match(f.sent.at(-1)!.text, /Write it with the sections `## Task`, `## Not doing` and `## Requirements`/);
  assert.match(f.sent.at(-1)!.text, /- Requirements: R1, R2, … each with one concrete example/);
  write(dir, { "factory/CONTRACT.md": "## Task\nGreet by name.\n## Not doing\nNo colours.\n## Requirements\n- R1. `node greet.mjs Ann` → `Hello, Ann!`\n",
    "factory/acceptance/greet.test.mjs": "console.log('FAIL R1: greet.mjs is missing'); process.exit(1);\n",
    "factory/plan.json": JSON.stringify({ ...pj, name: "greet", milestones: [LIGHT_STEP] }, null, 2) });
  await f.emit("agent_settled", {}, c);
  assert.deepEqual(planning(dir).problems, []);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  assert.match(lastNote(f), /^factory: approved \d+ files/);
});

test("#95: a light plan in a project planned with a flow keeps the flow, and numbers its requirements after the contract's", async () => {
  const STANDARD = json(join(import.meta.dirname, "../.."), "flows/standard/flow.json");
  const flow = { ...STANDARD, id: "acme", chain: ["acme@1.0.0", "standard@1.0.0"], pipeline: { add: [{ id: "licence", title: "Licence header", kind: "command", run: "true" }] } };
  const dir = makeProject(plan({ flow: "acme@1.0.0" }), { [RESOLVED]: JSON.stringify(flow) });
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("light add a --json flag", c);
  const pj = json(dir, "factory/plan.json");
  assert.deepEqual([pj.light, pj.flow, planning(dir).flow], [true, "acme@1.0.0", "acme@1.0.0"]);
  // The helpers' contract has R1 to R3: the prompt names the first free number.
  assert.match(f.sent.at(-1)!.text, /- Requirements: R4, R5, … \(the contract already uses R1 to R3: the first free number is R4, and no number is used twice\) each with/);
  const change = (id: string) => `${CONTRACT}\n## Change: json flag\n### Task\nA --json flag.\n### Not doing\nNo YAML.\n### Requirements\n- ${id}. \`add --json 1 2\` → \`{"sum":3}\`\n`;
  write(dir, { "factory/CONTRACT.md": change("R1"), "factory/plan.json": JSON.stringify({ ...pj, milestones: [{ ...LIGHT_STEP, gate: "node factory/acceptance/m1.test.mjs && node factory/acceptance/m2.test.mjs" }] }, null, 2) });
  await f.emit("agent_settled", {}, c);
  assert.deepEqual(planning(dir).problems, ["Requirement R1 is numbered twice in CONTRACT.md: every requirement has its own number, so number the new ones from R4"]);
  assert.match(f.sent.at(-1)!.text, /Fix these, then stop:\n- Requirement R1 is numbered twice/);
  write(dir, { "factory/CONTRACT.md": change("R4") });
  await f.emit("agent_settled", {}, c);
  assert.deepEqual(planning(dir).problems, []);
  // Without a resolved flow there is none to name: the light plan of a project planned before flows says nothing.
  const plain = makeProject(plan({ flow: "acme@1.0.0" }));
  const g = await loadHarness();
  await g.factory("light add a --json flag", g.ctx(plain));
  assert.equal(json(plain, "factory/plan.json").flow, undefined);
});
