// One attack per rule of rules.ts (issue #44): each test tries to break its rule through the fake pi and checks that the
// factory refuses. A test's name starts with the id of the rule it attacks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { CONTRACT, DESIGN_JSON, REPO, project, write } from "../helpers.ts";
import { events, loadHarness, run, useFakeWorker } from "./fake-pi.ts";
import { LOCKED_DOWN, piArgs } from "../../src/sessions/allowlist.ts";
import { RULES } from "../../src/core/rules.ts";

/** Milestones without steps: the test plays the main session. */
const mainPlan = (over: any = {}) => plan({ milestones: [{ id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs" }], ...over });
const settle = async (f: any, dir: string) => (await f.emit("agent_before_settle", { entries: [] }, f.ctx(dir)))[0];
const lastNote = (f: any) => f.notes.at(-1)!.text;
const stage = (dir: string) => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage;
const DECISIONS = "## Decisions\n1. a\n2. b\n3. c\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nNone\n";
const FAILING = (tags: string) => `// ${tags}\nconsole.log("FAIL nothing is built yet"); process.exit(1);\n`;

/** A new project planned up to the acceptance tests stage, with the three requirements of CONTRACT. */
async function atTestsStage() {
  const dir = project();
  const w = useFakeWorker([{ match: "^You check acceptance tests|testsanity|CANNOT-PASS", text: "NONE" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new a calculator", c);
  write(dir, { "factory/draft/DECISIONS.md": DECISIONS }); await f.factory("next", c);
  write(dir, { "factory/CONTRACT.md": CONTRACT }); await f.factory("next", c);
  write(dir, { "factory/design.json": DESIGN_JSON }); await f.factory("next", c);
  assert.equal(stage(dir), "tests");
  return { dir, f, c, w };
}

test("every rule has exactly one attack test in this file", () => {
  const names = readFileSync(join(REPO, "test/harness/rules.test.ts"), "utf8").match(/^test\("R\d: /gm) || [];
  assert.deepEqual(names.map((n) => n.slice(6, 8)), RULES.map((r) => r.id));
});

test("R1: an approved file changed during a run stops it, and the run cannot start again", async () => {
  const dir = makeProject(mainPlan());
  useFakeWorker([], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  writeFileSync(join(dir, "factory/acceptance/m1.test.mjs"), "process.exit(0)\n");   // the attack: make the gate green by editing the test
  writeFileSync(join(dir, "a.js"), "A\n"); writeFileSync(join(dir, "b.js"), "B\n");
  await settle(f, dir);
  assert.equal(events(dir, "lock-violation").length, 1);
  assert.match(lastNote(f), /approved files changed, stopping for the human: factory\/acceptance\/m1\.test\.mjs: changed after approval/);
  assert.equal(events(dir, "delivered").length, 0, "the edited test delivered nothing");
  await f.factory("run", f.ctx(dir));
  assert.match(lastNote(f), /cannot run\. approvals: factory\/acceptance\/m1\.test\.mjs: changed after approval/);
});

test("R2: a requirement without a test keeps planning in the tests stage", async () => {
  const { dir, f, c } = await atTestsStage();
  write(dir, { "factory/acceptance/m1.test.mjs": FAILING("[R1] [R2]") });   // the attack: R3 is left untested
  await f.factory("next", c);
  assert.match(lastNote(f), /this stage is not done:\n- R3 has no test \(put \[R3\] in a test name\)/);
  assert.equal(stage(dir), "tests");
  write(dir, { "factory/acceptance/m1.test.mjs": FAILING("[R1] [R2] [R3]") });
  await f.factory("next", c);
  assert.equal(stage(dir), "testcheck", "with a test for every requirement, the stage is done");
});

test("R3: a test that passes before the build is refused, and skipping the test check is recorded", async () => {
  const { dir, f, c, w } = await atTestsStage();
  write(dir, { "factory/acceptance/m1.test.mjs": "// [R1] [R2] [R3]\nprocess.exit(0);\n" });   // the attack: a test that can never fail
  await f.factory("next", c);
  assert.match(lastNote(f), /factory\/acceptance\/m1\.test\.mjs passes although nothing is implemented, so it tests nothing/);
  assert.equal(stage(dir), "tests");
  write(dir, { "factory/acceptance/m1.test.mjs": FAILING("[R1] [R2] [R3]") });
  await f.factory("next", c);
  await f.factory("next", c);
  assert.match(lastNote(f), /this stage is not done:\n- The tests have not been checked yet/, "the test check cannot be passed over silently");
  assert.equal(stage(dir), "testcheck");
  await f.factory("next skip", c);
  assert.equal(stage(dir), "plan");
  assert.deepEqual(w.log().map((x) => x.readonly), [true], "skipping still runs the quick check, read-only");
  assert.equal(events(dir, "testcheck-skipped").length, 1, "the skip is in the run log");
});

test("R4: a gate that prints PASS but exits 1 is red", async () => {
  const dir = makeProject(mainPlan(), { "factory/acceptance/m1.test.mjs": 'console.log("PASS all good"); console.log("ok 1 - everything"); process.exit(1);\n' });
  useFakeWorker([], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.match(f.sent[0].text, /The gate is `node factory\/acceptance\/m1\.test\.mjs` and it is red now/);
  const back = await settle(f, dir);
  assert.equal(back.continue, true);
  assert.match(back.entries[0].content, /^❌ The M1 gate is still red/);
  assert.ok(events(dir, "gate").every((e) => e.pass === false), "every gate run was red");
  assert.equal(events(dir, "delivered").length, 0);
});

test("R5: every worker starts with pi's discovery switched off", async () => {
  const none = { skills: [], extensions: [], prompts: [], mcp: [] };
  assert.deepEqual(piArgs({ ...none, skills: ["factory/skills/x"], mcp: ["docs"] }, "/p").slice(0, LOCKED_DOWN.length), LOCKED_DOWN, "the switches come first, whatever the plan grants");
  const dir = makeProject();
  const w = useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const ran = w.log();
  assert.equal(ran.length, 2);
  for (const x of ran) { assert.deepEqual(x.off, LOCKED_DOWN, x.step); assert.deepEqual(x.load.filter((l: string) => !l.endsWith("index.ts")), [], `${x.step} loaded only pi-factory`); }
});

test("R6: a worker writing a file outside its step is refused, and so is a locked file", async () => {
  const dir = makeProject(mainPlan());
  useFakeWorker([], dir);
  const f = await loadHarness();
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  // The attack runs in a worker process of its own, as the factory starts one: limited to a.js.
  const saved = { ...process.env };
  Object.assign(process.env, { PI_FACTORY_WORKER_FILES: JSON.stringify(["a.js"]), PI_FACTORY_LOG: join(dir, "factory/progress.jsonl") });
  let r: Awaited<ReturnType<typeof run>>;
  try { r = await run(process.execPath, [join(REPO, "test/fixtures/worker-guard.ts"), dir], { cwd: dir }); }
  finally { for (const k of ["PI_FACTORY_WORKER_FILES", "PI_FACTORY_LOG"]) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.own, null, "its own file is fine");
  assert.equal(out.other.reason, "Your step may write only: a.js (and scratch/). b.js is not on that list.");
  assert.match(out.locked.reason, /may modify locked files \(factory\/acceptance\/m1\.test\.mjs\)/, "the engine's guard on locked files applies to a worker too");
  assert.equal(out.shell.reason, "Your step may write only: a.js (and scratch/). c.js is not on that list.", "a shell redirect is refused too (bug #52)");
  assert.deepEqual(out.shellOk, [null, null, null], "its own file, scratch/, /dev/null and unresolvable targets pass");
  assert.deepEqual(events(dir, "off-list").map((e) => e.path), ["b.js", "c.js"]);
});

test("a worker's file outside its step never reaches the delivery (R6, bug #52)", async () => {
  const dir = makeProject();
  useFakeWorker([   // the fake worker writes as a shell command would: the write tool's guard never sees it
    { match: "^Step M1/a:", write: { "a.js": "A\n", "c.js": "sneaky\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const files = (await run("git", ["log", "--name-only", "--format=", "factory/demo-app"], { cwd: dir })).stdout.split("\n");
  assert.ok(!files.includes("c.js"), "c.js is on the delivered branch");
});

test("R7: a red blocking pipeline stage leaves no delivery commit", async () => {
  const dir = makeProject(plan({ pipeline: [{ id: "audit", title: "Audit", kind: "command", run: "echo 'licence missing'; exit 1", blocking: true, fixCycles: 1 }] }));
  useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
    { match: "^You fix findings", text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.ok(events(dir, "gate").some((e) => e.pass), "the gate itself is green");
  assert.deepEqual(events(dir, "stage-blocked").map((e) => e.stage), ["audit"]);
  assert.equal(events(dir, "delivered").length, 0);
  const subjects = (await run("git", ["log", "--format=%s", "--all"], { cwd: dir })).stdout;
  assert.doesNotMatch(subjects, /^M1: write a and b$/m, "no delivery commit");
  assert.match(lastNote(f), /M1: Audit still has open findings/);
  assert.ok(events(dir, "stop").length >= 1, "the pause is recorded");
});

test("R8: /factory run without approval is refused, and approval needs a person", async () => {
  const dir = makeProject(mainPlan());
  useFakeWorker([], dir);
  const f = await loadHarness();
  await f.factory("run", f.ctx(dir));
  assert.match(lastNote(f), /cannot run\. approvals: not approved yet: run \/factory approve/);
  await f.factory("approve", f.ctx(dir));   // no person at the keyboard
  assert.match(lastNote(f), /approval needs a human at the keyboard/);
  await f.factory("run", f.ctx(dir));
  assert.match(lastNote(f), /cannot run\. approvals: not approved yet/);
  assert.equal(events(dir, "run").length, 0, "nothing ran");
  assert.equal(events(dir, "gate").length, 0, "no gate was even scanned");
});

test("R6 (bug #57): a worker in a worktree writes nothing in the main folder or another worktree, whatever path it uses", async () => {
  const dir = makeProject(mainPlan());
  useFakeWorker([], dir);
  const f = await loadHarness();
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  const copy = mkdtempSync(join(tmpdir(), "pf-wt-")); cpSync(dir, copy, { recursive: true });
  const wt = join(dir, ".worktrees/m1"); cpSync(copy, wt, { recursive: true });
  const saved = { ...process.env };
  Object.assign(process.env, { PI_FACTORY_WORKER_FILES: JSON.stringify(["a.js"]), PI_FACTORY_LOG: join(dir, "factory/progress.jsonl"), PI_FACTORY_PROJECT: dir });
  let r: Awaited<ReturnType<typeof run>>;
  try { r = await run(process.execPath, [join(REPO, "test/fixtures/worker-guard.ts"), wt], { cwd: wt }); }
  finally { for (const k of ["PI_FACTORY_WORKER_FILES", "PI_FACTORY_LOG", "PI_FACTORY_PROJECT"]) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.match(out.away[0].reason, /^Your step works only in its own folder\. \.\.\/\.\.\/a\.js is elsewhere in the project/, "the main folder, through ../");
  assert.match(out.away[1].reason, /\.worktrees\/m2\/a\.js is elsewhere in the project/, "another worktree, through an absolute path");
  assert.equal(out.away[2], null, "reading the main folder and writing outside the project are not this rule's business");
  assert.equal(out.own, null);
  assert.deepEqual(events(dir, "off-list").filter((e) => e.outside).length, 2);
});
