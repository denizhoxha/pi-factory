import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { CONTRACT, fakeExec, project, read, write } from "../../helpers.ts";
import {
  CHANGE, DISCOVERY, TESTS, ignoredFolders, suiteFiles, baselineFaults, changeContractFaults, changePlanFaults, changeStarter, changeSummary, changeTestFiles, checkChangeTests, checkDiscovery,
  discoveryBlock, discoveryCommands, escapeRe, maskedExit, inspectRepo, keepIds, matchesPattern, porcelainPaths, projectMode, readTests, repoSummary, runTest, section, strangers,
} from "../../../src/project/brownfield.ts";

/** A real shell, as the harness gives one. */
const sh = async (cmd: string, cwd: string) => { const r = spawnSync("bash", ["-c", cmd], { cwd, encoding: "utf8" }); return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}` }; };
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" });
/** A git repository with one commit of the given files. */
export function repo(files: Record<string, string>): string {
  const dir = project(files);
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "start");
  return dir;
}

const DISC = (cmds: string, extra = "") => `# Discovery\n## Stack\nNode\n## Commands\n${cmds}\n## Test suite\nnode --test\n## Layout\nsrc/\n## Conventions\nESM\n## Change areas\nsrc/a.js\n${extra}`;
const CHANGE_CONTRACT = CONTRACT.replace("## Solution\nSomething else.\n", "## Change\n- adds mul\n\n## Must not change\n- K1. add(1, 2) still returns 3\n- K2. sub stays\n");

describe("the repository", () => {
  test("porcelainPaths: plain, renamed and quoted names; short lines are skipped", () => {
    assert.deepEqual(porcelainPaths(' M src/a.js\n?? new.txt\nR  old.js -> moved.js\n?? "with space.txt"\nxx\n'), ["src/a.js", "new.txt", "moved.js", "with space.txt"]);
  });
  test("inspectRepo: not a repository", async () => {
    const r = await inspectRepo(project({ "a.js": "1" }), sh);
    assert.deepEqual(r, { git: false, top: false, commits: false, existing: false, branch: "", tracked: [], dirty: [], reason: "not a git repository" });
  });
  test("inspectRepo: a subfolder of a repository is not a project of its own", async () => {
    const dir = repo({ "app/a.js": "1" });
    const r = await inspectRepo(join(dir, "app"), sh);
    assert.equal(r.git, true); assert.equal(r.existing, false); assert.match(r.reason, /^a subfolder of the git repository at .+: open the factory at the repository root/);
  });
  test("inspectRepo: a repository without commits, and one that tracks only factory/ files", async () => {
    const empty = project({ "a.js": "1" }); git(empty, "init", "-q", "-b", "main");
    const r = await inspectRepo(empty, sh);
    assert.equal(r.commits, false); assert.equal(r.existing, false); assert.equal(r.reason, "a git repository without commits"); assert.deepEqual(r.dirty, ["a.js"]);
    const own = repo({ "factory/plan.json": "{}" });
    const o = await inspectRepo(own, sh);
    assert.equal(o.existing, false); assert.equal(o.reason, "a git repository with no files of its own yet");
  });
  test("inspectRepo: an existing project, clean, then dirty; factory/ files never count as dirty", async () => {
    const dir = repo({ "src/a.js": "1" });
    const r = await inspectRepo(dir, sh);
    assert.deepEqual(r, { git: true, top: true, commits: true, existing: true, branch: "main", tracked: ["src/a.js"], dirty: [], reason: "a git repository on main with 1 tracked file" });
    write(dir, { "src/a.js": "2", "notes.txt": "x", "factory/progress.jsonl": "{}" });
    assert.deepEqual((await inspectRepo(dir, sh)).dirty, ["src/a.js", "notes.txt"]);
    write(dir, { "src/b.js": "1" }); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "more"); git(dir, "checkout", "-q", "--detach");
    assert.equal((await inspectRepo(dir, sh)).reason, "a git repository on a detached HEAD with 3 tracked files");
  });
  test("strangers: what is not the factory's own", () => {
    assert.deepEqual(strangers([".gitignore", "factory/x", "tools/lint.mjs", "tests/t.py", "src/a.js"], ["tools/**", "tests/t.py"]), ["src/a.js"]);
    assert.equal(matchesPattern("tools", "tools/**"), true); assert.equal(matchesPattern("toolsx/a", "tools/**"), false); assert.equal(matchesPattern("a", "a"), true);
  });
  test("repoSummary: counts per folder and extension, the manifests that exist", () => {
    const s = repoSummary(["package.json", "README", "src/a.js", "src/b.js", "lib/c.js", "lib/d.ts", ".github/workflows/ci.yml", "Makefile"]);
    assert.equal(s, ["8 tracked files.", "Folders: (top level) 3, lib/ 2, src/ 2, .github/ 1", "Extensions: .js 3, (none) 2, .json 1, .ts 1, .yml 1",
      "Manifests and CI files: package.json, .github/workflows/ci.yml, Makefile"].join("\n"));
    assert.match(repoSummary(["a/x.py", ".circleci/config.yml"]), /Manifests and CI files: \.circleci\/config\.yml$/);
    assert.match(repoSummary(["a/x.py"]), /Manifests and CI files: none found$/);
  });
  test("projectMode: the plan's, else planning's, else new", () => {
    const dir = project({});
    assert.equal(projectMode(dir), "new");
    write(dir, { "factory/planning.json": '{"mode":"change"}' }); assert.equal(projectMode(dir), "change");
    write(dir, { "factory/plan.json": '{"mode":"new"}' }); assert.equal(projectMode(dir), "new");
    write(dir, { "factory/plan.json": "not json" }); assert.equal(projectMode(dir), "change");
  });
});

describe("Discovery", () => {
  test("discoveryCommands reads the four lines; none is empty; other lines are ignored", () => {
    assert.deepEqual(discoveryCommands(DISC("- install: `npm ci`\n- **build**: none\n- test: npm test\nsomething else\n- Lint: `npx eslint .` (slow)")), { install: "npm ci", build: "", test: "npm test", lint: "npx eslint ." });
    assert.deepEqual(discoveryCommands("# no commands"), {});
  });
  test("shape: missing file, sections, command lines, and a test command", async () => {
    const dir = project({});
    assert.deepEqual(await checkDiscovery(dir, sh), ["factory/DISCOVERY.md does not exist yet"]);
    write(dir, { [DISCOVERY]: "## Commands\n- test: none\n" });
    assert.deepEqual(await checkDiscovery(dir, sh), [
      'DISCOVERY.md has no "## Stack" section', 'DISCOVERY.md has no "## Test suite" section', 'DISCOVERY.md has no "## Layout" section',
      'DISCOVERY.md has no "## Conventions" section', 'DISCOVERY.md has no "## Change areas" section',
      'DISCOVERY.md "## Commands" has no "install:" line (write `the command`, or none)', 'DISCOVERY.md "## Commands" has no "build:" line (write `the command`, or none)',
      'DISCOVERY.md "## Commands" has no "lint:" line (write `the command`, or none)',
      "DISCOVERY.md names no test command. A change needs the existing suite as its baseline: find how the tests run, or ask the human"]);
  });
  test("#129 maskedExit: a command whose exit code is hidden can never fail", () => {
    const masked: [string, string][] = [
      ['for f in factory/acceptance/*.test.mjs; do node "$f" || true; done', "|| true"], ["npm test || true", "|| true"], ["npm test || :", "|| :"], ["npm test ||true", "||true"],
      ["npm test || exit 0", "|| exit 0"], ["(npm test || true) && npm run lint", "|| true"], ["npm test || echo failed", "|| echo failed"], ["npm test || printf 'no\\n'", "|| printf 'no\\n'"],
      ["npm test; true", "; true"], ["npm test; :", "; :"], ["npm test ; exit 0", "; exit 0"], ["npm test; echo done", "; echo done"], ["npm test\necho done\n", "; echo done"],
      ['for f in t/*.mjs; do node "$f"; echo ran "$f"; done', '; echo ran "$f"'], ["{ npm test; echo ok; }", "; echo ok"], ["if [ -d t ]; then npm test; true; fi;", "; true"]];
    for (const [cmd, mask] of masked) assert.equal(maskedExit(cmd), mask, cmd);
    for (const cmd of ["npm test", "echo ok", "echo boom; exit 3", 'for f in t/*.mjs; do node "$f" || exit 1; done', "npm run build && echo built", "npm test || { echo failed; exit 1; }", "echo start; npm test",
      'for f in a b; do echo "$f"; done; npm test', "npm test || exit 1", "node --test --test-name-pattern 'a|b'", "make true", "npm run build; npm test", ""]) assert.equal(maskedExit(cmd), "", cmd);
  });
  test("#129 a command that can never fail is refused before anything runs, with what to write instead", async () => {
    const loop = 'for f in t/*.test.mjs; do node "$f" || true; done';
    const dir = project({ [DISCOVERY]: DISC(`- install: \`npm ci; echo installed\`\n- build: none\n- test: \`${loop}\`\n- lint: \`npx eslint . || true\``) });
    const calls: string[] = [];
    assert.deepEqual(await checkDiscovery(dir, fakeExec({}, calls)), [
      "The install command `npm ci; echo installed` can never fail: `; echo installed` hides its exit code, so a red result would look green. Write it so that it exits with the result of what it runs (in a loop over files: `… || exit 1`), or ask the human how the project runs it",
      `The test command \`${loop}\` can never fail: \`|| true\` hides its exit code, so a red result would look green. Write it so that it exits with the result of what it runs (in a loop over files: \`… || exit 1\`), or ask the human how the project runs it`]);
    assert.deepEqual(calls, [], "nothing was run, and no result was recorded");
    assert.equal(existsSync(join(dir, "factory/discovery.json")), false);
  });
  test("the harness runs install, build and test, records them, and reuses the result while the commands stay", async () => {
    const dir = project({ [DISCOVERY]: DISC("- install: `echo installed`\n- build: none\n- test: `echo ok`\n- lint: none") });
    const calls: string[] = []; let t = 1000; const clock = () => (t += 5);
    const exec = async (cmd: string, cwd: string, ms: number) => { calls.push(`${cmd} ${ms}`); return sh(cmd, cwd); };
    assert.deepEqual(await checkDiscovery(dir, exec, clock), []);
    assert.deepEqual(calls, ["echo installed 900000", "echo ok 1800000"]);
    const rec = JSON.parse(read(dir, "factory/discovery.json"));
    assert.deepEqual(rec.results.install, { cmd: "echo installed", code: 0, ms: 5, tail: "installed" });
    assert.equal(rec.key, "echo installed\n\necho ok\n");
    assert.deepEqual(await checkDiscovery(dir, exec), []); assert.equal(calls.length, 2, "same commands: nothing runs again");
    assert.deepEqual(await checkDiscovery(dir, exec, Date.now), [], "the default clock works too");
  });
  test("a failed install stops there; a failed build is reported", async () => {
    const dir = project({ [DISCOVERY]: DISC("- install: `echo boom; exit 3`\n- build: `echo b`\n- test: `echo t`\n- lint: none") });
    const calls: string[] = [];
    assert.deepEqual(await checkDiscovery(dir, fakeExec({ boom: { code: 3, out: "line1\nboom\n" } }, calls)), ["The install command `echo boom; exit 3` failed (exit 3): line1 boom"]);
    assert.deepEqual(calls, ["echo boom; exit 3"]);
    write(dir, { [DISCOVERY]: DISC("- install: none\n- build: `make`\n- test: `echo t`\n- lint: none") });
    assert.deepEqual(await checkDiscovery(dir, fakeExec({ make: { code: 2, out: "no rule" } })), ["The build command `make` failed (exit 2): no rule"]);
  });
  test("a red suite needs known failures, confirmed by the human", async () => {
    const dir = project({ [DISCOVERY]: DISC("- install: none\n- build: none\n- test: `pytest`\n- lint: none", "## Known failures\nnone\n") });
    const red = fakeExec({ pytest: { code: 1, out: "1 failed" } });
    assert.match((await checkDiscovery(dir, red))[0], /^The existing suite is red now \(`pytest`, exit 1\)\. Ask the human which failures are known/);
    write(dir, { [DISCOVERY]: DISC("- install: none\n- build: none\n- test: `pytest`\n- lint: none") });
    assert.equal((await checkDiscovery(dir, red)).length, 1, "no section at all");
    write(dir, { [DISCOVERY]: DISC("- install: none\n- build: none\n- test: `pytest`\n- lint: none", "## Known failures\n- test_old_api: needs a server\n") });
    assert.deepEqual(await checkDiscovery(dir, red), []);
  });
});

describe("the contract and the tests of a change", () => {
  test("changeContractFaults: Change, Must not change and its numbering", () => {
    assert.deepEqual(changeContractFaults(CHANGE_CONTRACT), []);
    assert.deepEqual(keepIds(CHANGE_CONTRACT), ["K1", "K2"]);
    assert.deepEqual(changeContractFaults(CONTRACT), ['CONTRACT.md has no "## Change" section: what is added or different', 'CONTRACT.md has no "## Must not change" section: behaviour that has to stay as it is, numbered K1., K2. …']);
    assert.deepEqual(changeContractFaults("## Change\n\n## Must not change\nnothing much\n"), ['CONTRACT.md has no "## Change" section: what is added or different', '"## Must not change" has no numbered items (K1., K2. …); write "none" if nothing has to be kept']);
    assert.deepEqual(changeContractFaults("## Change\n- x\n## Must not change\nNone.\n"), []);
    assert.deepEqual(changeContractFaults("## Change\n- x\n## Must not change\n- K1. a\n- K3. b\n"), ["Must-not-change numbering jumps at K3 (expected K2)"]);
  });
  test("readTests, changeTestFiles and runTest", () => {
    const dir = project({});
    assert.equal(readTests(dir), null); assert.deepEqual(changeTestFiles(dir), []);
    write(dir, { [TESTS]: "5" }); assert.equal(readTests(dir), null);
    write(dir, { [TESTS]: '{"run": 3, "acceptance": "x", "characterisation": ["k.py", 4]}' });
    assert.deepEqual(readTests(dir), { run: "", acceptance: [], characterisation: ["k.py"] });
    write(dir, { [TESTS]: '{"run": "pytest {file}", "acceptance": ["a.py"]}' });
    assert.deepEqual(changeTestFiles(dir), ["a.py"]);
    assert.equal(runTest(readTests(dir)!, "it's.py"), "pytest 'it'\\''s.py'");
  });
  test("checkChangeTests: the list, the ids, characterisation green now, acceptance red now", async () => {
    const dir = project({ "factory/CONTRACT.md": CHANGE_CONTRACT });
    assert.match((await checkChangeTests(dir, ["R1"], sh))[0], /^factory\/tests\.json does not exist yet/);
    write(dir, { [TESTS]: '{"run": "node", "acceptance": ["gone.mjs"]}' });
    assert.deepEqual(await checkChangeTests(dir, ["R1"], sh), ['factory/tests.json "run" must contain {file}, where the harness puts one test file', "gone.mjs is listed in factory/tests.json but does not exist", "The contract has 2 must-not-change items, but factory/tests.json lists no characterisation tests"]);
    write(dir, { [TESTS]: '{"run": "node {file}", "acceptance": []}', "factory/CONTRACT.md": CHANGE_CONTRACT.replace("- K2. sub stays\n", "") });
    assert.deepEqual(await checkChangeTests(dir, [], sh), ["factory/tests.json lists no acceptance test files", "The contract has 1 must-not-change item, but factory/tests.json lists no characterisation tests"]);
    write(dir, { "factory/CONTRACT.md": CHANGE_CONTRACT, [TESTS]: '{"run": "node {file}", "acceptance": ["t/new.mjs"], "characterisation": ["t/keep.mjs"]}',
      "t/new.mjs": "// [R1]\nprocess.exit(0);\n", "t/keep.mjs": "// [K1]\nprocess.exit(1);\n" });
    assert.deepEqual(await checkChangeTests(dir, ["R1", "R2"], sh), ["R2 has no acceptance test (put [R2] in a test name)", "K2 has no characterisation test (put [K2] in a test name)",
      "t/keep.mjs fails on the unchanged code, so it does not describe today's behaviour: ", "t/new.mjs passes although nothing is changed yet, so it tests nothing new"]);
    write(dir, { "t/new.mjs": "// [R1] [R2]\nconsole.log('not ok'); process.exit(1);\n", "t/keep.mjs": "// [K1] [K2]\nconsole.log('ok');\n" });
    assert.deepEqual(await checkChangeTests(dir, ["R1", "R2"], sh), []);
  });
});

describe("the plan of a change", () => {
  const good = (over: any = {}) => ({ mode: "change", approved: [TESTS, DISCOVERY, "t/**"], locked: ["t/**"], baseline: { run: "npm test" }, rules: [], ...over });
  test("approved and locked cover the tests; a baseline is required", () => {
    const dir = project({ [TESTS]: '{"run": "node {file}", "acceptance": ["t/a.mjs"], "characterisation": ["k.mjs"]}' });
    assert.deepEqual(changePlanFaults(good({ approved: [TESTS, DISCOVERY, "t/**", "k.mjs"], locked: ["t/**", "k.mjs"] }), dir), []);
    assert.deepEqual(changePlanFaults({}, dir), ['"approved" must include factory/tests.json', '"approved" must include factory/DISCOVERY.md',
      '"approved" must cover the test file t/a.mjs', '"locked" must cover the test file t/a.mjs, so the build cannot change it',
      '"approved" must cover the test file k.mjs', '"locked" must cover the test file k.mjs, so the build cannot change it',
      'plan.json needs "baseline": { "run": "<the existing suite, or the part of it that runs after every milestone>" }']);
    assert.match(changePlanFaults(good({ baseline: { run: " " } }), project({})).join(), /needs "baseline"/);
    // #129: a baseline that cannot fail guards nothing.
    assert.deepEqual(changePlanFaults(good({ baseline: { run: "npm test || true", full: "npm run all; echo done" } }), project({})).filter((x) => /baseline/.test(x)), [
      '"baseline.run" `npm test || true` can never fail: `|| true` hides its exit code, so a red result would look green. Write it so that it exits with the result of what it runs (in a loop over files: `… || exit 1`), or ask the human how the project runs it',
      '"baseline.full" `npm run all; echo done` can never fail: `; echo done` hides its exit code, so a red result would look green. Write it so that it exits with the result of what it runs (in a loop over files: `… || exit 1`), or ask the human how the project runs it']);
    assert.deepEqual(changePlanFaults(good({ baseline: { run: 'for f in a b; do node "$f" || exit 1; done' } }), project({})).filter((x) => /baseline/.test(x)), []);
    assert.match(changePlanFaults(good({ baseline: 3 }), project({})).join(), /needs "baseline"/);
    assert.deepEqual(changePlanFaults(good({ baseline: { run: "x", full: 1 } }), project({})), ['"baseline.full" must be a command (the whole suite, run once before delivery)']);
    assert.deepEqual(changePlanFaults(good({ baseline: { run: "x", full: "y" } }), project({})), []);
  });
  test("an allow rule may install from the lock file, never add a dependency unless the contract names it", () => {
    const rules = [{ id: "ci", match: "^npm ci\\s*$", decision: "allow" }, { id: "deny", match: "^npm", decision: "deny" }, { id: "bad", match: "(", decision: "allow" },
      { id: "pip", match: "^pip3? install\\b", decision: "allow" }];
    const dir = project({ "factory/CONTRACT.md": CONTRACT });
    assert.deepEqual(changePlanFaults(good({ rules }), dir), ['rule "pip" would allow adding a dependency (it matches `pip install requests`). Allow only installing from the lock file, or name the dependency under "## New dependencies" in the contract']);
    write(dir, { "factory/CONTRACT.md": CONTRACT + "\n## New dependencies\n- requests: HTTP\n" });
    assert.deepEqual(changePlanFaults(good({ rules }), dir), []);
    assert.equal(escapeRe("npm ci && x"), "npm ci && x"); assert.equal(escapeRe("a.b(c)"), "a\\.b\\(c\\)");
  });
  test("baselineFaults: the baseline must be green now", async () => {
    const dir = project({});
    assert.deepEqual(await baselineFaults(dir, sh), [], "no plan: nothing to run");
    write(dir, { "factory/plan.json": '{"baseline":{"run":"echo one; echo two; exit 4"}}' });
    assert.deepEqual(await baselineFaults(dir, sh), ["The baseline `echo one; echo two; exit 4` is red now (exit 4), before any change. It must be green: leave out the new acceptance tests and the known failures. one two"]);
    write(dir, { "factory/plan.json": '{"baseline":{"run":"true"}}' });
    assert.deepEqual(await baselineFaults(dir, sh), []);
  });
  test("changeStarter: from Discovery and the tests list, or nothing", () => {
    const dir = project({ [DISCOVERY]: DISC("- install: `npm ci`\n- build: `npm run build`\n- test: `npm test`\n- lint: `npx eslint .`"),
      [TESTS]: '{"run": "node --test {file}", "acceptance": ["t/a.test.mjs"], "characterisation": ["t/k.test.mjs"]}' });
    const s = changeStarter(dir);
    assert.deepEqual(s.baseline, { run: "npm test" }); assert.equal(s.mode, "change");
    assert.deepEqual(Object.keys(s.commands), ["install", "build", "test", "project-lint", "test-file", "gates", "failing"]);
    assert.equal(s.commands["test-file"].run, "node --test {args}");
    // #34: gates and failing run the files of tests.json, never factory/acceptance/.
    assert.equal(s.commands.gates.run, `for f in 't/a.test.mjs' 't/k.test.mjs'; do printf '%s: ' "$f"; node --test "$f" >/dev/null 2>&1 && echo pass || echo FAIL; done`);
    assert.equal(s.commands.failing.run, "node --test {args} 2>&1 | grep -iE 'fail|error|not ok|✗' | head -15");
    assert.match(s.commands.failing.description, /args "t\/a\.test\.mjs"/);
    assert.equal(s.worktreeLinks, undefined, "not a git repository: nothing ignored to propose");
    assert.deepEqual(s.approved, [TESTS, DISCOVERY, "t/a.test.mjs", "t/k.test.mjs"]); assert.deepEqual(s.locked, ["t/a.test.mjs", "t/k.test.mjs"]);
    assert.deepEqual(s.rules, [{ id: "install-locked", match: "^npm ci\\s*$", decision: "allow", reason: "Installs what the lock file already names." }]);
    assert.ok(new RegExp(s.rules[0].match).test("npm ci") && !new RegExp(s.rules[0].match).test("npm ci left-pad"));
    const none = changeStarter(project({}));
    assert.deepEqual(none, { mode: "change", commands: {}, approved: [TESTS, DISCOVERY], locked: [], baseline: { run: "" }, rules: [] });
  });
});

describe("Discovery is read-only", () => {
  const root = "/p";
  const rel = (p: string) => relative(root, resolve(root, p));
  const block = (tool: string, input: any) => discoveryBlock(tool, input, rel);
  test("writes outside factory/ are refused, by tool and by shell", () => {
    assert.equal(block("write", { path: "factory/DISCOVERY.md" }), "");
    assert.equal(block("edit", { path: "/p/factory/DISCOVERY.md" }), "");
    assert.match(block("write", { path: "src/a.js" }), /^Discovery is read-only/);
    assert.equal(block("edit", {}), "");
    assert.equal(block("read", { path: "src/a.js" }), "");
    assert.equal(block("bash", { command: 3 }), "");
    assert.equal(block("bash", { command: "cat package.json | head" }), "");
    assert.equal(block("bash", { command: "ls > factory/files.txt 2>/dev/null" }), "");
    assert.equal(block("bash", { command: "ls > /tmp/x" }), "");
    assert.match(block("bash", { command: "echo x > src/a.js" }), /read-only/);
    assert.match(block("bash", { command: "git checkout -b x" }), /read-only/);
    assert.match(block("bash", { command: "rm -rf build" }), /read-only/);
    assert.equal(block("bash", { command: "mkdir -p factory/draft" }), "");
  });
});

describe("CHANGE.md", () => {
  test("a summary from facts", () => {
    const md = changeSummary({ contract: `# Contract: export totals\n${CHANGE_CONTRACT.replace("# Contract\n", "")}`, tests: { run: "x", acceptance: ["t/a.py"], characterisation: ["t/k.py"] },
      files: ["src/export.py"], commits: ["abc M1: totals"], base: "main", branch: "factory/demo" });
    assert.equal(md, ["# export totals", "", "Built by pi-factory on `factory/demo`, from `main`.", "", "## What changed", "- adds mul", "",
      "## Requirements", "- R1. add(1, 2) returns 3", "- R2. `sub(3, 1)` → 2", "- R3. mul(2, 2) equals 4", "",
      "## Kept as it was", "- K1. add(1, 2) still returns 3", "- K2. sub stays", "", "## Tests", "- `t/a.py`", "- `t/k.py`", "", "## Files", "- `src/export.py`", "", "## Commits", "- abc M1: totals", ""].join("\n"));
    const bare = changeSummary({ contract: "# Contract\n", tests: null, files: [], commits: [], base: "", branch: "" });
    assert.match(bare, /^# Change\n\nBuilt by pi-factory on `\(no branch\)`\.\n/);
    assert.match(bare, /## What changed\n\(the contract has no ## Change section\)\n\n## Requirements\n- none\n\n## Kept as it was\n- none\n\n## Tests\n- acceptance tests in factory\/acceptance\/\n\n## Files\n- none\n\n## Commits\n- none\n$/);
    assert.match(changeSummary({ contract: "no heading", tests: null, files: [], commits: [], base: "", branch: "b" }), /^# Change\n/);
    assert.equal(section("## A\nx\n## B\ny", "B"), "y"); assert.equal(CHANGE, "factory/CHANGE.md");
    assert.equal(existsSync(join(project({}), CHANGE)), false); mkdirSync(join(project({}), "x"));
  });
});

describe("holdsSelf (#7)", () => {
  test("true for the folder of the running extension and any folder above it, false for a separate clone", async () => {
    const { holdsSelf } = await import("../../../src/project/brownfield.ts");
    const { mkdtempSync, writeFileSync, symlinkSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const tool = mkdtempSync(join(tmpdir(), "pf-tool-")); const clone = mkdtempSync(join(tmpdir(), "pf-clone-"));
    writeFileSync(join(tool, "index.ts"), "");
    assert.equal(holdsSelf(tool, join(tool, "index.ts")), true);
    assert.equal(holdsSelf(tool + "/", join(tool, "index.ts")), true);
    assert.equal(holdsSelf(join(tool, ".."), join(tool, "index.ts")), true);
    assert.equal(holdsSelf(clone, join(tool, "index.ts")), false);
    assert.equal(holdsSelf(tool + "-x", join(tool, "index.ts")), false, "a sibling whose name starts the same is not inside");
    // A symlink to the tool's folder is the same folder.
    const link = join(clone, "link"); symlinkSync(tool, link);
    assert.equal(holdsSelf(link, join(tool, "index.ts")), true);
    // A file that does not exist is compared by its path.
    assert.equal(holdsSelf("/nowhere/x", "/nowhere/x/index.ts"), true);
  });
});

test("ignoredFolders: the top-level folders git ignores, which a worktree lacks (#40)", () => {
  const dir = project({ ".gitignore": "node_modules/\n.cache/\ncoverage/\n*.log\nfactory/.sessions/\n", ".cache/t/x": "1", "coverage/l": "", "node_modules/a/i.js": "", "a.log": "", "src/x.js": "", "factory/.sessions/s": "" });
  assert.deepEqual(ignoredFolders(dir), [], "not a git repository yet");
  spawnSync("git", ["init", "-q"], { cwd: dir });
  assert.deepEqual(ignoredFolders(dir), [".cache", "coverage"]);
  const s = changeStarter(dir);
  assert.deepEqual(s.worktreeLinks, [".cache", "coverage"]);
});

test("suiteFiles and the baseline made by code: the suite minus the new acceptance tests (#36)", () => {
  const dir = project({ "src/a.test.js": "", "src/b.spec.tsx": "", "tests/test_x.py": "", "pkg/y_test.go": "", "z_test.py": "", "factory/acceptance/m1.test.mjs": "", "README.md": "", "test/new.test.mjs": "",
    [DISCOVERY]: DISC("- test: `npm test`"), [TESTS]: '{"run": "node {file}", "acceptance": ["test/new.test.mjs"], "characterisation": []}' });
  assert.deepEqual(suiteFiles(dir), [], "not a git repository");
  assert.deepEqual(changeStarter(dir).baseline, { run: "npm test" });
  spawnSync("git", ["init", "-q"], { cwd: dir });
  assert.deepEqual(suiteFiles(dir), ["pkg/y_test.go", "src/a.test.js", "src/b.spec.tsx", "test/new.test.mjs", "tests/test_x.py", "z_test.py"]);
  assert.deepEqual(changeStarter(dir).baseline, { run: `for f in 'pkg/y_test.go' 'src/a.test.js' 'src/b.spec.tsx' 'tests/test_x.py' 'z_test.py'; do node "$f" || exit 1; done`, full: "npm test" });
  write(dir, { [TESTS]: '{"run": "npm test", "acceptance": ["test/new.test.mjs"], "characterisation": []}' });
  assert.deepEqual(changeStarter(dir).baseline, { run: "npm test" }, "a runner that takes no file: Discovery's command, for the planner to narrow");
});
