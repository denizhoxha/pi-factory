// Brownfield mode (#4): a change to a project that already exists, from Discovery to a delivered change on the factory's branch.
// The human's part is played by the test; the main session's work is played by writing files and emitting pi's events.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { project, write } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" }).trim();
function repo(files: Record<string, string>): string {
  const dir = project(files);
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "start");
  return dir;
}
/** Fake worker scripts live outside the project, so they are not uncommitted files of it. */
const scratch = () => mkdtempSync(join(tmpdir(), "pf-fake-"));
const lastNote = (f: any) => f.notes.at(-1)!.text;
const stage = (dir: string) => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage;
const settle = async (f: any, dir: string) => (await f.emit("agent_before_settle", { entries: [] }, f.ctx(dir)))[0];

const NODE_PROJECT = {
  "package.json": JSON.stringify({ name: "greet", type: "module", scripts: { test: "for f in test/*.test.mjs; do node $f || exit 1; done" } }, null, 2) + "\n",
  "src/greet.mjs": "export const greet = (name) => `Hello, ${name}!`;\n",
  // Plain scripts, not node:test: inside this test process a nested node:test run would report to this runner instead of exiting non-zero.
  "test/greet.test.mjs": 'import assert from "node:assert/strict";\nimport { greet } from "../src/greet.mjs";\nassert.equal(greet("Bob"), "Hello, Bob!"); console.log("ok greets");\n',
  "README.md": "# greet\n",
};
const DISCOVERY = (test: string, extra = "") => `# Discovery
## Stack
Node ESM, no dependencies.
## Commands
- install: none
- build: none
- test: \`${test}\`
- lint: none
## Test suite
node:test files in test/.
## Layout
src/ holds the module, test/ the tests.
## Conventions
One function per module.
## Change areas
- src/shout.mjs (new)
${extra}`;
const DECISIONS = "## Decisions\n1. a shout module\n2. upper case\n3. no dependencies\n## Must not change\n- greet\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nnone\n";
const CONTRACT = `# Contract: shout

## Problem
People want to shout.

## Change
- adds src/shout.mjs

## Must not change
- K1. greet("Ada") still returns "Hello, Ada!"

## Requirements
- R1. shout("hi") returns "HI"
- R2. shout("") returns ""
- R3. shout("a b") returns "A B"

## Seams
src/shout.mjs exports shout.

## Decisions
1. Plain ES module.

## Out of scope
Other languages.
`;
const ACCEPT = 'import assert from "node:assert/strict";\nconst { shout } = await import("../src/shout.mjs");\n' +
  '// [R1] [R2] [R3]\nassert.equal(shout("hi"), "HI"); assert.equal(shout(""), ""); assert.equal(shout("a b"), "A B"); console.log("ok shouts");\n';
const KEEP = 'import assert from "node:assert/strict";\nimport { greet } from "../src/greet.mjs";\n// [K1] greet stays\nassert.equal(greet("Ada"), "Hello, Ada!"); console.log("ok greet stays");\n';

test("a change to an existing Node project: dirty tree refused, Discovery, change contract, tests in the project's folder, baseline, CHANGE.md", async () => {
  const dir = repo(NODE_PROJECT);
  // #31: the quick check answers only when its prompt lists the change's own test files (a change has no factory/acceptance/).
  // #134: the test check of a change has a reference: a worker makes the change in a copy of the project, and bugs are planted in what it wrote.
  useFakeWorker([{ match: "^You are making a reference change", write: { "src/shout.mjs": 'export const shout = (s) => (s === "" ? "" : s.toUpperCase());\n' }, text: "DONE" },
    { match: "^- test/shout\\.test\\.mjs$", text: "NONE" }], scratch());
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.emit("session_start", { reason: "startup" }, c);

  // The human's uncommitted work: planning a change refuses to start, and says which files.
  write(dir, { "src/greet.mjs": "export const greet = (name) => `Hi, ${name}!`;\n" });
  await f.factory("new --full add a shout function", c);
  assert.match(lastNote(f), /^factory: cannot start a change on a dirty working tree\. Commit or stash these first, the factory never commits them: src\/greet\.mjs$/);
  assert.equal(existsSync(join(dir, "factory/planning.json")), false);
  git(dir, "checkout", "--", "src/greet.mjs");

  // Clean: detected as an existing project, planning starts with Discovery and a summary made by code.
  await f.factory("new --full add a shout function", c);
  assert.equal(stage(dir), "discovery");
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 1 of 7: Discovery\n\nThe human wants to change this existing project: \*\*add a shout function\*\*/);
  assert.match(f.sent.at(-1)!.text, /4 tracked files\.\nFolders: \(top level\) 2, src\/ 1, test\/ 1/);

  // Discovery is read-only outside factory/.
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  assert.match((await call("write", { path: "src/greet.mjs" })).reason, /^Discovery is read-only/);
  assert.match((await call("bash", { command: "echo x > src/greet.mjs" })).reason, /^Discovery is read-only/);
  assert.equal(await call("write", { path: "factory/DISCOVERY.md" }), undefined);
  assert.equal(await call("bash", { command: "cat package.json" }), undefined);

  // The harness runs the commands Discovery names.
  write(dir, { "factory/DISCOVERY.md": DISCOVERY("npm test") });
  await f.factory("next", c);
  assert.equal(stage(dir), "interview");
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/discovery.json"), "utf8")).results.test.code, 0);
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 2 of 7: Interview about the change/);
  assert.equal(await call("write", { path: "test/new.test.mjs" }), undefined, "after Discovery nothing is locked while planning: a new file may be written");
  // #239: planning never changes the project's code; a file git tracks is refused when the write is asked for.
  assert.match((await call("write", { path: "src/greet.mjs" })).reason, /^src\/greet\.mjs is a file of the project, and planning never changes the project's code/);

  write(dir, { "factory/draft/DECISIONS.md": DECISIONS });
  await f.factory("next", c);
  write(dir, { "factory/CONTRACT.md": CONTRACT.replace("## Must not change\n- K1. greet(\"Ada\") still returns \"Hello, Ada!\"\n", "") });
  await f.factory("next", c);
  assert.match(lastNote(f), /CONTRACT\.md has no "## Must not change" section/);
  write(dir, { "factory/CONTRACT.md": CONTRACT });
  await f.factory("next", c);
  // #277: the design of a change: the modules that are there, the ones it adds, and an owner for every change area.
  assert.equal(stage(dir), "design");
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 4 of 7: Design of the change/);
  const design = (mods: unknown[]) => write(dir, { "factory/design.json": JSON.stringify({ modules: mods, external: [], decisions: [] }) });
  const mod = (id: string, files: string[], more: Record<string, unknown> = {}) => ({ id, files, does: `the ${id} function`, uses: [], requirements: [], ...more });
  design([mod("greet", ["src/greeting.mjs"]), mod("shout", ["src/greet.mjs"], { new: true, requirements: ["R1", "R2", "R3"] })]);
  await f.factory("next", c);
  assert.match(lastNote(f), /module "greet" is said to exist, and nothing in the project matches src\/greeting\.mjs[^]*module "shout" is marked new, and the project already has files under src\/greet\.mjs/);
  design([mod("greet", ["src/greet.mjs"]), mod("shout", ["src/shout.mjs"], { new: true, requirements: ["R1", "R2", "R3"] })]);
  await f.factory("next", c);
  assert.equal(stage(dir), "tests");
  assert.match(readFileSync(join(dir, "factory/DESIGN.md"), "utf8"), /\| shout \(new\) \| `src\/shout\.mjs` \|/);
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 5 of 7: Tests for the change/);

  // Tests in the project's own folder: the characterisation test passes now, the acceptance test fails now.
  write(dir, { "test/shout.test.mjs": ACCEPT, "test/keep.test.mjs": KEEP.replace("Hello, Ada!", "Hi, Ada!"),
    "factory/tests.json": JSON.stringify({ run: "node {file}", acceptance: ["test/shout.test.mjs"], characterisation: ["test/keep.test.mjs"] }) });
  await f.factory("next", c);
  assert.match(lastNote(f), /test\/keep\.test\.mjs fails on the unchanged code/);
  write(dir, { "test/keep.test.mjs": KEEP });
  await f.factory("next", c);
  assert.equal(stage(dir), "testcheck");
  assert.match(lastNote(f), /^factory: now in Test the tests\. Run \/factory testcheck \(a reference change and bugs planted in the lines it wrote\), or \/factory next skip for a quick read-only look only\.$/, "#30: entering a stage without a prompt says what to run");
  await f.factory("next", c);
  assert.match(lastNote(f), /The tests have not been checked yet/);
  await f.factory("testcheck", c);
  assert.match(lastNote(f), /^factory: the test check passed: the reference passes every test, and the tests caught 100% of 1 mutants\. Continue with \/factory next\.\nBugs were planted only in the lines the reference change wrote\.$/, "#32: the result is said");
  const tc = JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).testcheck;
  assert.equal(tc.reach, "changed"); assert.equal(tc.mutants, 1);
  assert.equal(existsSync(join(dir, "src/shout.mjs")), false, "the reference change stays out of the project");
  await f.factory("next", c);
  assert.equal(stage(dir), "plan");

  // The starter of a change: the commands Discovery found, the baseline, and the tests approved and locked.
  const sk = JSON.parse(readFileSync(join(dir, "factory/plan.json"), "utf8"));
  assert.equal(sk.mode, "change");
  // #36: the runner takes one file, so code makes the baseline: every test file but the new acceptance test, the whole suite as full.
  assert.deepEqual(sk.baseline, { run: `for f in 'test/greet.test.mjs' 'test/keep.test.mjs'; do node "$f" || exit 1; done`, full: "npm test" });
  assert.deepEqual(sk.commands.test, { run: "npm test", description: "The project's existing test suite" });
  for (const x of ["factory/tests.json", "factory/DISCOVERY.md", "test/shout.test.mjs", "test/keep.test.mjs", "factory/design.json", "factory/DESIGN.md"]) assert.ok(sk.approved.includes(x), x);
  assert.ok(sk.locked.includes("test/shout.test.mjs"));
  // #34: no command of a change points at factory/acceptance/; gates and failing run the files of tests.json.
  for (const [k, cmd] of Object.entries(sk.commands as Record<string, any>)) assert.doesNotMatch(cmd.run, /factory\/acceptance/, k);
  assert.match(sk.commands.gates.run, /^for f in 'test\/shout\.test\.mjs' 'test\/keep\.test\.mjs'; do .*node "\$f"/);
  assert.match(sk.commands.failing.run, /^node \{args\} 2>&1/);
  // A hand-written baseline that runs the new acceptance test too is refused.
  const full = { ...sk, name: "shout", tryout: { kind: "none" }, pipeline: [], checker: false, baseline: { run: "npm test" },
    milestones: [{ id: "M1", goal: "add shout", gate: "node test/shout.test.mjs && node test/keep.test.mjs" }] };
  writeFileSync(join(dir, "factory/plan.json"), JSON.stringify(full, null, 2));
  await f.factory("next", c);
  assert.match(lastNote(f), /The baseline `npm test` is red now \(exit 1\), before any change\. It must be green: leave out the new acceptance tests/);
  writeFileSync(join(dir, "factory/plan.json"), JSON.stringify({ ...full, baseline: { run: "node test/greet.test.mjs && node test/keep.test.mjs", full: "npm test" } }, null, 2));
  await f.factory("next", c);
  assert.equal(stage(dir), "approve");
  assert.match(lastNote(f), /^factory: now in Approve\. Read the contract, the tests and the plan, then run \/factory approve\.$/);

  await approveAndRun(f, dir);
  assert.match(f.sent.at(-1)!.text, /^Milestone M1 of 1: add shout/);
  assert.equal(events(dir, "baseline")[0].pass, true, "the baseline is checked before the build");
  const g = events(dir, "git")[0];
  assert.equal(g.branch, "factory/shout"); assert.equal(g.base, "main");

  // The builder breaks existing behaviour that only the existing suite checks: the milestone's tests pass, the baseline is red, so the milestone is red.
  write(dir, { "src/shout.mjs": "export const shout = (s) => s.toUpperCase();\n", "src/greet.mjs": "export const greet = (name) => (name === \"Ada\" ? \"Hello, Ada!\" : `Hey, ${name}!`);\n" });
  const red = await settle(f, dir);
  assert.match(red.entries[0].content, /^❌ The M1 gate is still red \(attempt 1\/4\)\. Output:\n```\nok shouts\nok greet stays\n\nThe milestone's tests pass, but the existing suite \(baseline `node test\/greet\.test\.mjs && node test\/keep\.test\.mjs`\) is red now\./);
  assert.equal(events(dir, "baseline").at(-1).pass, false);
  // Fixed: green, the whole suite is green, CHANGE.md is written and committed on the factory's branch.
  write(dir, { "src/greet.mjs": NODE_PROJECT["src/greet.mjs"] });
  const green = await settle(f, dir);
  assert.match(green.entries[0].content, /All gates are green/);
  const change = readFileSync(join(dir, "factory/CHANGE.md"), "utf8");
  assert.match(change, /^# shout\n\nBuilt by pi-factory on `factory\/shout`, from `main`\./);
  assert.match(change, /## Files\n- `src\/shout\.mjs`\n/);
  assert.match(change, /## Tests\n- `test\/shout\.test\.mjs`\n- `test\/keep\.test\.mjs`/);
  assert.equal(git(dir, "log", "-1", "--format=%s", "factory/shout"), "factory: CHANGE.md");
  assert.equal(git(dir, "rev-list", "--count", "main"), "1", "the human's branch is untouched");
  assert.equal(git(dir, "status", "--porcelain"), "");
});

test("a Python project: Discovery runs its suite; a red suite needs the known failures", async () => {
  const dir = repo({
    "calc.py": "def add(a, b):\n    return a + b\n\ndef sub(a, b):\n    return a + b\n",
    "tests/__init__.py": "",
    "tests/test_calc.py": "import unittest\nfrom calc import add, sub\n\nclass T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(1, 2), 3)\n    def test_sub(self):\n        self.assertEqual(sub(3, 1), 2)\n",
    "pyproject.toml": "[project]\nname = \"calc\"\n",
  });
  useFakeWorker([], scratch());
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.factory("new --full add multiply", c);
  assert.equal(stage(dir), "discovery");
  assert.match(f.sent.at(-1)!.text, /Manifests and CI files: pyproject\.toml/);
  write(dir, { "factory/DISCOVERY.md": DISCOVERY("python3 -m unittest discover -s tests -t .") });
  await f.factory("next", c);
  assert.match(lastNote(f), /The existing suite is red now \(`python3 -m unittest discover -s tests -t \.`, exit 1\)\. Ask the human which failures are known/);
  assert.equal(stage(dir), "discovery");
  write(dir, { "factory/DISCOVERY.md": DISCOVERY("python3 -m unittest discover -s tests -t .", "## Known failures\n- tests.test_calc.T.test_sub: sub adds (a known bug)\n") });
  await f.factory("next", c);
  assert.equal(stage(dir), "interview", "the known failure is recorded; the run of the suite is reused");
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/discovery.json"), "utf8")).results.test.code, 1);
});

test("choosing the mode: --product plans a new product in an existing repo; --change needs an existing project", async () => {
  const dir = repo(NODE_PROJECT);
  useFakeWorker([], scratch());
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.factory("new --product a separate tool", c);
  assert.equal(stage(dir), "interview");
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).mode, "new");
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 1 of 6: Interview\n\nThe human wants to build: \*\*a separate tool\*\*/);
  const empty = project({});
  const g = await loadHarness();
  await g.factory("new --change something", g.ctx(empty));
  assert.match(lastNote(g), /^factory: this folder is not an existing project the factory can change \(not a git repository\)\. Use New product instead$/);
  await g.factory("new a thing", g.ctx(empty));
  assert.equal(stage(empty), "interview", "an empty folder is a new product");
});

test("a run never sweeps the human's uncommitted files into its first commit", async () => {
  const dir = makeProject(plan());
  git(dir, "init", "-q", "-b", "main"); write(dir, { "own.txt": "mine\n" }); git(dir, "add", "own.txt"); git(dir, "commit", "-q", "-m", "mine");
  write(dir, { "own.txt": "changed\n", "loose.txt": "x\n" });
  useFakeWorker([], scratch());
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.match(lastNote(f), /^factory: cannot run\. 2 files have uncommitted changes that are not part of the plan\. Commit or stash them first, the factory never commits them: own\.txt, loose\.txt$/);
  assert.deepEqual(events(dir, "dirty")[0].files, ["own.txt", "loose.txt"]);
  assert.equal(events(dir, "run").length, 0);
  git(dir, "commit", "-q", "-am", "the human commits their work"); rmSync(join(dir, "loose.txt"));
  await f.factory("run", f.ctx(dir));
  assert.equal(events(dir, "run").length, 1, "clean: the run starts");
});

test("#182: what the factory's own bundle-tools wrote (node_modules, package files) does not stop the run", async () => {
  const dir = makeProject(plan({ bundles: ["js-plain@1.0.0"] }));
  git(dir, "init", "-q", "-b", "main"); write(dir, { "own.txt": "mine\n" }); git(dir, "add", "own.txt"); git(dir, "commit", "-q", "-m", "mine");
  write(dir, { "node_modules/x/package.json": "{}\n", "package.json": "{\"type\":\"module\"}\n", "package-lock.json": "{}\n" });
  useFakeWorker([], scratch());
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "dirty").length, 0, lastNote(f));
  assert.equal(events(dir, "run").length, 1);
  assert.match(git(dir, "show", "--stat", "--format=", "HEAD~0").toString() + git(dir, "log", "--all", "--stat", "--format=%s").toString(), /package\.json/, "the start-of-run commit takes the package files");
});

test("a change whose baseline is red before the run does not start; a red full suite at the end stops for the human", async () => {
  const mainPlan = (over: any) => plan({ git: false, mode: "change", milestones: [{ id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs" }], ...over });
  const dir = makeProject(mainPlan({ baseline: { run: "echo old test broken; exit 1" } }));
  useFakeWorker([], scratch());
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.match(lastNote(f), /^factory: cannot run\. The existing suite \(baseline `echo old test broken; exit 1`\) is red before any change\./);
  assert.equal(events(dir, "baseline")[0].pass, false);

  const done = makeProject(mainPlan({ baseline: { run: "true", full: "echo slow suite red; exit 1" } }), { "a.js": "A\n", "b.js": "B\n" });
  const g = await loadHarness();
  await approveAndRun(g, done);
  assert.match(lastNote(g), /every gate is green, but the whole existing suite \(`echo slow suite red; exit 1`\) is red, so it needs the human/);
  assert.equal(existsSync(join(done, "factory/CHANGE.md")), false);

  // #256: a whole suite that was ended from outside (a signal, as when its container goes away: the shell reports 128 + the signal) is not called red.
  const cut = makeProject(mainPlan({ baseline: { run: "true", full: "sh -c 'kill -HUP $$'; exit $?" } }), { "a.js": "A\n", "b.js": "B\n" });
  const k = await loadHarness();
  await approveAndRun(k, cut);
  assert.match(lastNote(k), /every gate is green, but the whole existing suite \(`sh -c 'kill -HUP \$\$'; exit \$\?`\) was ended from outside before it finished \(exit 129\): it is not known whether it is green, so it needs the human/);

  const ok = makeProject(mainPlan({ baseline: { run: "true" } }), { "a.js": "A\n", "b.js": "B\n" });
  const h = await loadHarness();
  await approveAndRun(h, ok);
  assert.match(lastNote(h), /all 1 gates are green/);
  assert.match(readFileSync(join(ok, "factory/CHANGE.md"), "utf8"), /## Files\n- none\n/, "git is off: no files to list");
});

test("a step that edits an existing file outside its list is caught", async () => {
  const dir = makeProject(plan());
  write(dir, { "lib/old.js": "old\n" });
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "lib/old.js"); git(dir, "commit", "-q", "-m", "existing code");
  useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n", "lib/old.js": "changed by a\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], scratch());
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const rec = readFileSync(join(dir, "factory/agents.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((r) => r.step === "a" && r.offPlan);
  assert.deepEqual(rec.offPlan, ["lib/old.js"]);
  assert.equal(git(dir, "rev-list", "--count", "main"), "1");
});

test("a passing gate line that names a step's file does not send the step to rework (#14)", async () => {
  const gate = `import { readFileSync, existsSync } from "node:fs";
const ok = (f, w) => existsSync(f) && readFileSync(f, "utf8").trim() === w;
console.log(ok("a.js", "A") ? "PASS a.js" : "FAIL a.js"); console.log(ok("b.js", "B") ? "ok 2 - b.js" : "not ok 2 - b.js");
process.exit(ok("a.js", "A") && ok("b.js", "B") ? 0 : 1);
`;
  const dir = makeProject(plan(), { "factory/acceptance/m1.test.mjs": gate });
  useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", times: 1, write: { "b.js": "wrong\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], scratch());
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "rework").map((e) => e.steps), [["b"]]);
});
