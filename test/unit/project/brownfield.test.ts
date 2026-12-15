import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { CONTRACT, fakeExec, project, read, write } from "../../helpers.ts";
import { readFlow, type Limits } from "../../../src/flow/flow.ts";
import { brokenTest,
  type Exec, ownCommands, FIX_HEADS, CHANGE_HEADS, LEAVES, leaveFault, leavesIn, sizeLeave, noteLeaves, noteFaults, newTestsFaults, sizeFaults, testsRed, nearbyGreen, fixHowTo, notePlan, readFixNote, CHANGE, DISCOVERY, TESTS, ignoredFolders, suiteFiles, baselineFaults, changeContractFaults, changePlanFaults, changeStarter, wholeSuiteFault, changeSummary, changeTestFiles, checkChangeTests, checkDiscovery,
  discoveryBlock, discoveryCommands, escapeRe, failureLines, failureNames, fillRun, isCache, knownFailuresFault, maskedExit, moduleOf, planningStrays, changeSupportFiles, takesTest, FACTORY_FOLDERS, inspectRepo, keepIds, matchesPattern, porcelainPaths, projectMode, readTests, repoSummary, runTest, section, strangers,
  pathsIn, redLines, FIX_ASSERTS,
} from "../../../src/project/brownfield.ts";
/** Why a note leaves its path, in words ("" when it stays). */
const fixLeaves = (n: Parameters<typeof noteLeaves>[0], l?: Parameters<typeof noteLeaves>[1]) => noteLeaves(n, l)?.text || "";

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
  test("#274: untracked files in scratch/ and a test run's caches do not make the tree dirty; a tracked file there does", async () => {
    const dir = repo({ "src/a.js": "1", "scratch/kept.txt": "1" });
    write(dir, { "scratch/am_out/.buildinfo": "x", "scratch/issue_file.py": "x", "tests/__pycache__/t.pyc": "x", ".venv/bin/python": "x", "scratch/kept.txt": "2", "scratchpad/a": "x" });
    assert.deepEqual((await inspectRepo(dir, sh)).dirty.sort(), ["scratch/kept.txt", "scratchpad/a"]);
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
  test("#234 a command written as `none` in backticks is no command, and is never run", async () => {
    assert.deepEqual(discoveryCommands(DISC("- install: `none`\n- build: `None`\n- test: `pytest`\n- lint: `n/a`")), { install: "", build: "", test: "pytest", lint: "" });
    assert.deepEqual(discoveryCommands(DISC("- install: `-`\n- build: N/A\n- test: -\n- lint: none: `flake8` is not installed here")), { install: "", build: "", test: "", lint: "" });
    assert.deepEqual(discoveryCommands(DISC("- install: nothing to install\n- build: `—`\n- test: `nonesuch --run`\n- lint: `none-linter .`")), { install: "", build: "", test: "nonesuch --run", lint: "none-linter ." }, "only the whole word counts");
    const dir = project({ [DISCOVERY]: DISC("- install: `none`\n- build: `none`\n- test: `pytest`\n- lint: `none`") }); const calls: string[] = [];
    assert.deepEqual(await checkDiscovery(dir, fakeExec({ pytest: { code: 0, out: "ok" } }, calls)), []);
    assert.deepEqual(calls, ["pytest"], "bash never sees `none`");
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
    assert.match((await checkDiscovery(dir, red))[0], /^The existing suite is red now \(`pytest`, exit 1\), and "## Known failures" does not account for it: it names no failure\. Ask the human which failures are known/);
    write(dir, { [DISCOVERY]: DISC("- install: none\n- build: none\n- test: `pytest`\n- lint: none") });
    assert.match((await checkDiscovery(dir, red))[0], /^The existing suite is red now \(`pytest`, exit 1\)\. Ask the human which failures are known and list each under "## Known failures" by the name of its test, as the run printed it; the baseline must leave them out\.$/, "no section at all");
    write(dir, { [DISCOVERY]: DISC("- install: none\n- build: none\n- test: `pytest`\n- lint: none", "## Known failures\n- test_old_api: needs a server\n") });
    assert.deepEqual(await checkDiscovery(dir, red), []);
  });
});

describe("#236 a red suite and its known failures", () => {
  const DJANGO = "Creating test database for alias 'default'...\n======\nERROR: test_unicode_filename (forms_tests.tests.tests.FormsModelTestCase)\n------\nTraceback\nUnicodeEncodeError: x\n======\nFAIL: test_other (auth_tests.test_forms.T)\n\nRan 2 tests\nFAILED (failures=1, errors=1)\nDestroying test database for alias 'default'...\n";
  test("failureLines: the lines the common runners print for a failed test, once each, at most n", () => {
    assert.deepEqual(failureLines(DJANGO), ["ERROR: test_unicode_filename (forms_tests.tests.tests.FormsModelTestCase)", "FAIL: test_other (auth_tests.test_forms.T)", "FAILED (failures=1, errors=1)"]);
    assert.deepEqual(failureLines("ok 1 - a\nnot ok 2 - adds numbers\n  not ok 3 - nested\n--- FAIL: TestSum (0.00s)\nFAIL\tpkg/sum\t0.1s\nFAILED tests/t.py::test_a - assert 1 == 2\n  ✕ renders (3 ms)\n✗ x\nnot ok 2 - adds numbers\nERRORS\nFAILURES\nerror: lowercase\nFAIL"),
      ["not ok 2 - adds numbers", "not ok 3 - nested", "--- FAIL: TestSum (0.00s)", "FAIL\tpkg/sum\t0.1s", "FAILED tests/t.py::test_a - assert 1 == 2", "✕ renders (3 ms)", "✗ x"]);
    assert.deepEqual(failureLines("FAIL: a\nFAIL: b\nFAIL: c", 2), ["FAIL: a", "FAIL: b"]);
    assert.equal(failureLines(`FAIL: ${"x".repeat(300)}`)[0].length, 200);
    assert.deepEqual(failureLines("all green"), []);
  });
  test("failureNames: the words of a test id, without the runner's own", () => {
    assert.deepEqual(failureNames(["ERROR: test_unicode_filename (forms_tests.tests.tests.FormsModelTestCase)", "FAILED tests/t.py::test_a - with exit code 1", "not ok 2 - adds up"]),
      ["test_unicode_filename", "forms_tests.tests.tests.FormsModelTestCase", "tests/t.py::test_a", "adds"]);
    assert.deepEqual(failureNames(["✗ !!!", "FAIL: a b c"]), [], "a line without a name gives none");
  });
  test("knownFailuresFault: the section must name a test that failed in this run", () => {
    const lines = failureLines(DJANGO);
    assert.equal(knownFailuresFault(null, lines), "it names no failure"); assert.equal(knownFailuresFault("", lines), "it names no failure");
    for (const none of ["none", "None.", "- none", "None reported by the human for the scoped suite; none recorded here.", "Nothing known", "n/a", "No known failures"]) assert.equal(knownFailuresFault(none, lines), "it names no failure", none);
    assert.equal(knownFailuresFault("- some tests fail on this machine", lines), "it names none of the tests that failed in this run");
    assert.equal(knownFailuresFault("- test_unicode_filename: needs a UTF-8 locale", lines), "");
    assert.equal(knownFailuresFault("- forms_tests.tests.tests.FormsModelTestCase", lines), "");
    assert.equal(knownFailuresFault("- test_old_api: needs a server", []), "", "an output the harness cannot read: any text that is not none counts");
    assert.equal(knownFailuresFault("- test_old_api: needs a server", undefined), "", "a result recorded before failures were kept");
  });
  test("Discovery stays open on a sentence that starts with None, names what failed, and closes when a failing test is named", async () => {
    const cmds = "- install: none\n- build: none\n- test: `python tests/runtests.py forms_tests`\n- lint: none";
    const dir = project({ [DISCOVERY]: DISC(cmds, "## Known failures\n\nNone reported by the human for the scoped suite; none recorded here.\n") });
    const red = fakeExec({ "runtests.py": { code: 1, out: DJANGO } });
    const p = await checkDiscovery(dir, red);
    assert.equal(p.length, 1);
    assert.match(p[0], /^The existing suite is red now \(`python tests\/runtests\.py forms_tests`, exit 1\), and "## Known failures" does not account for it: it names no failure\. Ask the human/);
    assert.match(p[0], /Failing now: ERROR: test_unicode_filename \(forms_tests\.tests\.tests\.FormsModelTestCase\) \| FAIL: test_other/);
    // The record says why the suite is red, not only that its databases were destroyed.
    assert.deepEqual(JSON.parse(read(dir, "factory/discovery.json")).results.test.failures, failureLines(DJANGO));
    write(dir, { [DISCOVERY]: DISC(cmds, "## Known failures\n- the locale tests\n") });
    assert.match((await checkDiscovery(dir, red))[0], /does not account for it: it names none of the tests that failed in this run/);
    write(dir, { [DISCOVERY]: DISC(cmds, "## Known failures\n- test_unicode_filename (forms_tests.tests.tests.FormsModelTestCase): no UTF-8 locale here\n") });
    assert.deepEqual(await checkDiscovery(dir, red), []);
    // A result recorded before failures were kept is reused as it is: "none" still does not account for it.
    const old = JSON.parse(read(dir, "factory/discovery.json")); delete old.results.test.failures;
    write(dir, { "factory/discovery.json": JSON.stringify(old), [DISCOVERY]: DISC(cmds, "## Known failures\nnone\n") });
    assert.match((await checkDiscovery(dir, red))[0], /it names no failure\. Ask the human which failures are known and list each under "## Known failures" by the name of its test, as the run printed it; the baseline must leave them out\.$/);
    const green = project({ [DISCOVERY]: DISC(cmds) });
    assert.deepEqual(await checkDiscovery(green, fakeExec({ "runtests.py": { code: 0, out: "OK" } })), []);
    assert.equal(JSON.parse(read(green, "factory/discovery.json")).results.test.failures, undefined);
  });
});

describe("#239 what planning leaves in the project", () => {
  test("planningStrays: a changed project file is restored, a new file is listed or deleted; tests, factory files and caches do not count", async () => {
    const dir = repo({ "src/a.js": "1\n", "tests/runtests.py": "run\n", ".gitignore": "" });
    assert.deepEqual(await planningStrays(dir, sh, []), []);
    write(dir, { "tests/runtests.py": "run\npatched\n", "tests/app/__init__.py": "", "tests/app/test_new.py": "x", "tests/app/models.py": "m", "factory/CONTRACT.md": "c", ".gitignore": "x\n",
      "scratch/try.py": "s", "node_modules/x/i.js": "n", "tests/app/__pycache__/m.cpython-311.pyc": "b", "old.pyc": "b", ".pytest_cache/v/x": "c", "it's.txt": "q" });
    assert.deepEqual(await planningStrays(dir, sh, ["tests/app/test_new.py", "tests/app/__init__.py"]), [
      "tests/runtests.py is a file of the project and was changed during planning. Planning never changes the project's code: restore it (`git checkout -- 'tests/runtests.py'`). What has to change in it is a step of the plan; when a test cannot run without the change, ask the human",
      `it's.txt was made during planning and is listed nowhere, so the run could not start. If the tests cannot run without it (a package's __init__.py, a conftest.py, a fixture), list it under "support" in factory/tests.json; otherwise delete it`,
      `tests/app/models.py was made during planning and is listed nowhere, so the run could not start. If the tests cannot run without it (a package's __init__.py, a conftest.py, a fixture), list it under "support" in factory/tests.json; otherwise delete it`]);
    assert.deepEqual(await planningStrays(dir, sh, ["tests/**", "it's.txt"]), [], "a folder pattern covers what is in it");
    // On the factory's own branch (a rework after a run started) uncommitted work is the factory's.
    git(dir, "checkout", "-q", "-b", "factory/change");
    assert.deepEqual(await planningStrays(dir, sh, []), []);
    assert.deepEqual(await planningStrays(project({ "a.js": "1" }), sh, []), [], "not a git repository: nothing to compare with");
    assert.deepEqual(FACTORY_FOLDERS, [".worktrees", "node_modules", ".venv", ".tools", "scratch"]);
  });
  test("planningStrays: more than twelve files are counted, not listed", async () => {
    const dir = repo({ "a.js": "1\n" });
    write(dir, Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`new${String(i).padStart(2, "0")}.txt`, "x"])));
    const p = await planningStrays(dir, sh, []);
    assert.equal(p.length, 13); assert.equal(p[12], "and 3 more files that planning left in the project");
  });
  test("isCache: byte code and the caches of test tools, at any depth", () => {
    for (const f of ["__pycache__/a.pyc", "tests/app/__pycache__/x.cpython-311.pyc", "a.pyc", "pkg/b.pyo", ".pytest_cache/v/cache/lastfailed", "src/.mypy_cache/x.json", ".ruff_cache/0.1/x"]) assert.equal(isCache(f), true, f);
    for (const f of ["src/a.py", "__pycache__", "tests/pycache/x.py", "a.pyc.txt"]) assert.equal(isCache(f), false, f);
    assert.deepEqual(strangers(["tests/__pycache__/t.pyc", "src/a.js"], []), ["src/a.js"], "a run is not refused for byte code a test run left");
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
    assert.deepEqual(readTests(dir), { run: "", acceptance: [], characterisation: ["k.py"], support: [], moduleRoot: "" });
    write(dir, { [TESTS]: '{"run": "pytest {file}", "acceptance": ["a.py"]}' });
    assert.deepEqual(changeTestFiles(dir), ["a.py"]);
    assert.equal(runTest(readTests(dir)!, "it's.py"), "pytest 'it'\\''s.py'");
    assert.deepEqual(changeSupportFiles(dir), []); assert.deepEqual(changeSupportFiles(project({})), []);
  });
  test("#239 tests.json: support files, and {module} for a runner that takes dotted modules", () => {
    const dir = project({ [TESTS]: '{"run": "python tests/runtests.py {module}", "moduleRoot": "./tests/", "acceptance": ["tests/fd/test_acceptance.py"], "characterisation": [], "support": ["tests/fd/__init__.py", 7, "tests/fd/models.py"]}' });
    const t = readTests(dir)!;
    assert.deepEqual([t.support, t.moduleRoot], [["tests/fd/__init__.py", "tests/fd/models.py"], "tests"]);
    assert.deepEqual(changeSupportFiles(dir), ["tests/fd/__init__.py", "tests/fd/models.py"]);
    assert.deepEqual(changeTestFiles(dir), ["tests/fd/test_acceptance.py"], "a support file is never run as a test");
    assert.equal(runTest(t, "tests/fd/test_acceptance.py"), "python tests/runtests.py 'fd.test_acceptance'");
    assert.equal(moduleOf("tests/fd/test_acceptance.py"), "tests.fd.test_acceptance"); assert.equal(moduleOf("tests/fd/test_a.py", "tests"), "fd.test_a");
    assert.equal(moduleOf("other/test_a.py", "tests"), "other.test_a", "outside the module root: the whole path"); assert.equal(moduleOf("test_a.py"), "test_a"); assert.equal(moduleOf("a/b.test.mjs"), "a.b.test");
    assert.equal(fillRun({ run: "run {file} as {module}", moduleRoot: "" }, "t/a.py", (x) => `<${x}>`), "run <t/a.py> as <t.a>");
    assert.deepEqual([takesTest("x {file}"), takesTest("x {module}"), takesTest("x")], [true, true, false]);
    // The starter: the support files are approved and locked with the tests; gates are written out per file, by module.
    write(dir, { [DISCOVERY]: DISC("- install: none\n- build: none\n- test: `python tests/runtests.py fd`\n- lint: none") });
    const s = changeStarter(dir);
    assert.deepEqual(s.approved, [TESTS, DISCOVERY, "tests/fd/test_acceptance.py", "tests/fd/__init__.py", "tests/fd/models.py"]);
    assert.deepEqual(s.locked, ["tests/fd/test_acceptance.py", "tests/fd/__init__.py", "tests/fd/models.py"]);
    assert.equal(s.commands.gates.run, "printf '%s: ' 'tests/fd/test_acceptance.py'; python tests/runtests.py 'fd.test_acceptance' >/dev/null 2>&1 && echo pass || echo FAIL");
    assert.equal(s.commands.failing.run, "python tests/runtests.py {args} 2>&1 | grep -iE 'fail|error|not ok|✗' | head -15"); assert.match(s.commands.failing.description, /args "fd\.test_acceptance"/);
    assert.deepEqual(s.commands["test-file"], { run: "python tests/runtests.py {args}", description: 'Run one test module with the project\'s runner, by its dotted name, e.g. args "app.tests.test_x"' });
    assert.deepEqual(s.baseline, { run: "python tests/runtests.py fd" }, "no loop over paths for a runner that takes modules");
    // The plan must cover them.
    const plan = { approved: [TESTS, DISCOVERY, "tests/fd/test_acceptance.py"], locked: ["tests/fd/test_acceptance.py", "tests/fd/__init__.py"], baseline: { run: "x" } };
    assert.deepEqual(changePlanFaults(plan, dir), ['"approved" must cover tests/fd/__init__.py, a support file of the tests (factory/tests.json)', '"approved" must cover tests/fd/models.py, a support file of the tests (factory/tests.json)',
      '"locked" must cover tests/fd/models.py, a support file of the tests, so the build cannot change it']);
    assert.deepEqual(changePlanFaults({ ...plan, approved: [...plan.approved, "tests/fd/**"], locked: ["tests/fd/**"] }, dir), []);
  });
  test("#239 checkChangeTests: a support file must exist and is not also a test", async () => {
    const dir = project({ "factory/CONTRACT.md": CHANGE_CONTRACT.replace(/- K\d.*\n/g, "none\n"), [TESTS]: '{"run": "node {module}.mjs", "acceptance": ["t/new.mjs"], "support": ["t/helper.mjs", "t/new.mjs"]}', "t/new.mjs": "// [R1]\nprocess.exit(1);\n" });
    assert.deepEqual(await checkChangeTests(dir, ["R1"], sh), ["t/helper.mjs is listed in factory/tests.json but does not exist", 't/new.mjs is listed in factory/tests.json as a test and under "support": a support file is not run as a test']);
    write(dir, { [TESTS]: '{"run": "node {file}", "acceptance": ["t/new.mjs"], "characterisation": ["t/keep.mjs"], "support": ["t/keep.mjs"]}', "t/keep.mjs": "" });
    assert.deepEqual(await checkChangeTests(dir, ["R1"], sh), ['t/keep.mjs is listed in factory/tests.json as a test and under "support": a support file is not run as a test']);
  });
  test("checkChangeTests: the list, the ids, characterisation green now, acceptance red now", async () => {
    const dir = project({ "factory/CONTRACT.md": CHANGE_CONTRACT });
    assert.match((await checkChangeTests(dir, ["R1"], sh))[0], /^factory\/tests\.json does not exist yet/);
    write(dir, { [TESTS]: '{"run": "node", "acceptance": ["gone.mjs"]}' });
    assert.deepEqual(await checkChangeTests(dir, ["R1"], sh), ['factory/tests.json "run" must contain {file}, where the harness puts one test file ({module} where the runner wants its dotted module, e.g. tests.test_x, instead of its path)', "gone.mjs is listed in factory/tests.json but does not exist", "The contract has 2 must-not-change items, but factory/tests.json lists no characterisation tests"]);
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
  test("#256 the whole suite before delivery is Discovery's test command or nothing", () => {
    const discovery = (t: string) => `# Discovery\n\n## Commands\n- install: none\n- build: none\n- test: ${t}\n- lint: none\n\n## Test suite\nThe whole suite takes longer than the task has; the test command is a part.\n`;
    const dir = project({ [DISCOVERY]: discovery("`python tests/runtests.py delete delete_regress`") });
    // The plan of the benchmark task that found it: the part after every gate, and the whole suite brought back as "full".
    assert.deepEqual(changePlanFaults(good({ baseline: { run: "python tests/runtests.py delete delete_regress", full: "python tests/runtests.py" } }), dir), [
      '"baseline.full" `python tests/runtests.py` is not the test command of DISCOVERY.md (`python tests/runtests.py delete delete_regress`), the only suite command the harness has run and timed. When the whole suite does not fit in this task, Discovery\'s test command is the part that counts, and the whole suite must not come back here: leave "full" out, or make it Discovery\'s test command']);
    assert.deepEqual(changePlanFaults(good({ baseline: { run: "python tests/runtests.py delete" } }), dir), [], "no full: fine");
    assert.deepEqual(changePlanFaults(good({ baseline: { run: "python tests/runtests.py delete", full: " python  tests/runtests.py delete delete_regress " } }), dir), [], "Discovery's own command, spaces aside");
    assert.equal(wholeSuiteFault("npm test", "npm test"), "");
    assert.equal(wholeSuiteFault(undefined, "npm test"), "");
    assert.equal(wholeSuiteFault("npm run all", undefined), "", "no Discovery to compare with (its own check says so)");
    assert.equal(wholeSuiteFault("npm run all", ""), "", "Discovery names no test command: its own check refuses that");
    assert.match(wholeSuiteFault("npm run all", "npm test"), /^"baseline\.full" `npm run all` is not the test command of DISCOVERY\.md \(`npm test`\)/);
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
    const md = changeSummary({ contract: `# Contract: export totals\n${CHANGE_CONTRACT.replace("# Contract\n", "")}`, tests: { run: "x", acceptance: ["t/a.py"], characterisation: ["t/k.py"], support: [], moduleRoot: "" },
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

test("#245 ownCommands: what Discovery found, the tests' runner and the runner of factory/acceptance, as pi's session may run them on autopilot", () => {
  assert.deepEqual(ownCommands(project()), { heads: [], parts: [] });
  const django = project({ "factory/DISCOVERY.md": "## Commands\n- install: `pip install -e . && npm ci`\n- build: none\n- test: `cd tests && ./runtests.py forms_tests`\n- lint: `flake8 django`\n",
    "factory/tests.json": '{"run": "python tests/runtests.py {module}", "acceptance": [], "characterisation": []}' });
  assert.deepEqual(ownCommands(django), { heads: ["flake8", "pip", "python", "python3"], parts: ["pip install -e .", "npm ci", "cd tests", "./runtests.py forms_tests", "flake8 django"] });
  assert.deepEqual(ownCommands(project({ "factory/acceptance/m1-a.test.mjs": "x" })).heads, ["node"]);
  // #253: on the fix path there is no Discovery; the command under the note's "## Nearby tests" is the project's own.
  assert.deepEqual(ownCommands(project({ "factory/CONTRACT.md": "## Nearby tests\n`python tests/runtests.py auth_tests.test_forms`\n## Files\n- `x.py`\n" })), { heads: ["python", "python3"], parts: ["python tests/runtests.py auth_tests.test_forms"] });
  assert.deepEqual(ownCommands(project({ "factory/CONTRACT.md": "## Nearby tests\nthe auth tests\n" })), { heads: [], parts: [] });
  assert.deepEqual(ownCommands(project({ "factory/acceptance/m1_a.test.py": "x", "factory/tests.json": '{"acceptance": []}' })).heads, ["python", "python3"]);
});

describe("the fix path (#241): a reproducing test, a technical note, a plan written by code", () => {
  const NOTE = ["# Fix: empty names", "", "## Bug", "greet(\"\") returns \"Hello, !\"; it should return \"Hello, stranger!\".", "", "## Cause", "`greet` in `src/greet.mjs` never looks at an empty name.", "",
    "## Files", "- `src/greet.mjs`", "- `./src/names.mjs`", "", "## Must not change", "greet(\"Ada\") still returns \"Hello, Ada!\".", "", "## Nearby tests", "`node --test test/greet.test.mjs`", "",
    "## New dependencies", "none", "", "## Open decisions", "None.", ""].join("\n");
  const TESTS_JSON = '{"run": "node --test {file}", "acceptance": ["test/greet-empty.test.mjs"], "characterisation": [], "support": ["test/helper.mjs"]}';
  // The limits are the fix flow's own (flows/fix/flow.json), and the checks run in the order its stage names them (#269).
  const L = readFlow("fix@1.0.0").limits as Limits; const FIX_MAX_FILES = L.files!, FIX_MAX_LINES = L.noteLines!, FIX_MAX_ASSERTS = L.assertTests!;
  const checkFix = async (root: string, exec: Exec) => [...noteFaults(root, L), ...newTestsFaults(root), ...sizeFaults(root, L), ...await testsRed(root, exec, L), ...await nearbyGreen(root, exec, L)];
  const files = (over: Record<string, string> = {}) => ({ "factory/CONTRACT.md": NOTE, "factory/tests.json": TESTS_JSON, "test/greet-empty.test.mjs": "x", "test/helper.mjs": "x", ...over });
  const ok = fakeExec({ "greet-empty": { code: 1, out: "AssertionError: 'Hello, !' !== 'Hello, stranger!'" }, "test/greet.test.mjs": { code: 0, out: "ok" } });

  test("readFixNote: the sections, the files and the command in backticks", () => {
    assert.deepEqual(readFixNote(NOTE), { bug: 'greet("") returns "Hello, !"; it should return "Hello, stranger!".', cause: "`greet` in `src/greet.mjs` never looks at an empty name.", files: ["src/greet.mjs", "src/names.mjs"],
      keep: 'greet("Ada") still returns "Hello, Ada!".', nearby: "node --test test/greet.test.mjs", deps: "none", open: "None.", asserts: [], change: "", requirements: [] });
    assert.deepEqual(readFixNote("# nothing"), { bug: "", cause: "", change: "", requirements: [], files: [], keep: "", nearby: "", deps: "", open: "", asserts: [] });
    // #278: the note of a light change says what changes and numbers its requirements.
    const change = readFixNote("## Change\nshout gets a count.\n## Requirements\n- R1. two marks, for example `shout(\"a\", 2)`\nR2. none for 0\n- R1. again\n");
    assert.deepEqual([change.change, change.requirements], ["shout gets a count.", ["R1", "R2"]]);
  });
  test("#253 pathsIn: only a path at the start of a line is a file; code in backticks inside the prose is not", () => {
    // The Files section of the first watched task (django__django-11790): one file, four pieces of code.
    const seen = ["`django/contrib/auth/forms.py`", "", "In `AuthenticationForm.__init__`, compute", "`username_max_length = self.username_field.max_length or 254` once; assign it",
      "to `self.fields['username'].max_length` and also set", "`self.fields['username'].widget.attrs['maxlength'] = username_max_length` (the", "number itself, not a string), so every rendering path emits the attribute."].join("\n");
    assert.deepEqual(pathsIn(seen), ["django/contrib/auth/forms.py"]);
    assert.deepEqual(readFixNote(`## Files\n${seen}\n## Cause\nx`).files, ["django/contrib/auth/forms.py"]);
    // List lines: the path first, in backticks or bare before a colon; numbered lists; the same file once.
    assert.deepEqual(pathsIn("- `src/a.py`: the `clean()` method\n* src/b.py: also `x = 1`\n1. `./lib/c.ts`\n2) setup.cfg, the version\n+ `src/a.py` again\n   - `deep/d.go`"), ["src/a.py", "src/b.py", "lib/c.ts", "setup.cfg", "deep/d.go"]);
    // Not files: a method, a statement, a word, a bare word outside a list, a name without a folder or an extension.
    assert.deepEqual(pathsIn("`AuthenticationForm.__init__` is where it goes wrong\n`x = 1`\n- The form.\nsrc/a.py is changed\n- `Makefile`\n- e.g. this\n`a b/c.py`\n\n- "), []);
    // With the project at hand, a file that exists counts whatever its name; a path the check must refuse is still read.
    const dir = project({ Makefile: "x" });
    assert.deepEqual(pathsIn("- `Makefile`\n- `Rakefile`\n- `/etc/hosts`\n- `../up.js`", dir), ["Makefile", "/etc/hosts", "../up.js"]);
  });
  test("#254 the note may name existing tests that assert the bug: read like files, at most two, each an existing file", async () => {
    const withAsserts = NOTE + ["", `## ${FIX_ASSERTS}`, "- `test/greet.test.mjs`: `assert.equal(greet(\"\"), \"Hello, !\")` asserts the bug; it must expect `\"Hello, stranger!\"`.", ""].join("\n");
    assert.deepEqual(readFixNote(withAsserts).asserts, ["test/greet.test.mjs"]);
    for (const none of ["none", "None.", "- none"]) assert.deepEqual(readFixNote(NOTE + `\n## ${FIX_ASSERTS}\n${none}\n`).asserts, [], none);
    const n = readFixNote(withAsserts);
    assert.equal(fixLeaves(n, L), "");
    assert.equal(fixLeaves({ ...n, asserts: ["t/a.py", "t/b.py", "t/c.py"] }, L), `the note names 3 existing test files that assert the bug (t/a.py, t/b.py, t/c.py), and a fix changes at most ${FIX_MAX_ASSERTS}`);
    const there = { "test/greet.test.mjs": "x" };
    assert.deepEqual(await checkFix(project(files({ "factory/CONTRACT.md": withAsserts, ...there })), ok), []);
    assert.deepEqual(await checkFix(project(files({ "factory/CONTRACT.md": withAsserts })), ok), [`CONTRACT.md "## ${FIX_ASSERTS}": test/greet.test.mjs is not an existing test file of the project`]);
    assert.deepEqual(await checkFix(project(files({ "factory/CONTRACT.md": NOTE + `\n## ${FIX_ASSERTS}\nThe greet tests assert it.\n` })), ok),
      [`CONTRACT.md "## ${FIX_ASSERTS}" names no file: one existing test file per line, the path in backticks first, then the assertion that is wrong (or leave the section out)`]);
    assert.deepEqual(await checkFix(project(files({ "factory/CONTRACT.md": NOTE + `\n## ${FIX_ASSERTS}\n- \`factory/tests.json\`: x\n- \`test/greet-empty.test.mjs\`: y\n` })), ok), [
      `CONTRACT.md "## ${FIX_ASSERTS}": factory/tests.json is not an existing test file of the project`,
      `test/greet-empty.test.mjs is the new reproducing test, and CONTRACT.md "## ${FIX_ASSERTS}" lists it too: that section is for tests that existed before`]);
    assert.deepEqual(await checkFix(project(files({ "factory/CONTRACT.md": NOTE + `\n## ${FIX_ASSERTS}\nnone\n` })), ok), []);
    // The worker may change exactly those tests, and is told where the note says what is wrong in them.
    const step = notePlan(project(files({ "factory/CONTRACT.md": withAsserts, ...there })), {}).milestones[0].steps[0];
    assert.deepEqual(step.files, ["src/greet.mjs", "src/names.mjs", "test/greet.test.mjs"]);
    assert.equal(step.goal, `Fix the cause the note names, so that the reproducing test passes and the nearby tests stay green. Change nothing else. test/greet.test.mjs asserts the bug: the note (factory/CONTRACT.md, "## ${FIX_ASSERTS}") says which assertions are wrong. Change exactly those to what the note says is right, and no other test`);
    const two = notePlan(project(files({ "factory/CONTRACT.md": withAsserts.replace("- `test/greet.test.mjs`", "- `src/greet.mjs`: also listed as a file\n- `test/b.test.mjs`: z\n- `test/greet.test.mjs`") })), {}).milestones[0].steps[0];
    assert.deepEqual(two.files, ["src/greet.mjs", "src/names.mjs", "test/b.test.mjs", "test/greet.test.mjs"]);
    assert.match(two.goal, /src\/greet\.mjs, test\/b\.test\.mjs, test\/greet\.test\.mjs assert the bug:/);
  });
  test("#254 redLines: what is red in a gate's output, in one line", () => {
    assert.equal(redLines("ok 1\nok 2"), "");
    assert.equal(redLines("PASS a\n  FAIL test_x (m.T)\nERROR: test_y\nnot ok 3 - z\nFAILED (failures=2)\nFAIL test_x (m.T)"), "FAIL test_x (m.T); ERROR: test_y; not ok 3 - z");
    assert.equal(redLines("ok shouts\n\nThe milestone's tests pass, but the existing suite (baseline `python tests/runtests.py migrations.test_writer`) is red now. Whatever broke it is part of this milestone:\nFAIL: test_serialize_enums (migrations.test_writer.WriterTests)\nFAILED (failures=1)"),
      "the milestone's tests pass, but the existing tests `python tests/runtests.py migrations.test_writer` are red: FAIL: test_serialize_enums (migrations.test_writer.WriterTests); FAILED (failures=1)");
    assert.equal(redLines(`FAIL ${"x".repeat(400)}`).length, 300);
  });
  test("fixLeaves: more than four files, a new dependency, or a design decision that is not made", () => {
    const n = readFixNote(NOTE);
    assert.equal(fixLeaves(n, L), "");
    assert.equal(fixLeaves({ ...n, deps: "", open: "" }, L), "", "empty sections say nothing");
    for (const none of ["none", "None.", "- none", "no", "n/a", "Nothing: the standard library does it"]) assert.equal(fixLeaves({ ...n, deps: none, open: none }, L), "", none);
    assert.equal(fixLeaves({ ...n, files: ["a", "b", "c", "d", "e"] }, L), `the note names 5 files to change (a, b, c, d, e), and a fix changes at most ${FIX_MAX_FILES}`);
    assert.equal(fixLeaves({ ...n, deps: "`left-pad`, to pad the name\nmore" }, L), "it needs a new dependency (`left-pad`, to pad the name)");
    // What the note says under "New dependencies" is the model's word; a file that declares dependencies among the files is a fact.
    for (const f of ["package.json", "sub/package-lock.json", "requirements-dev.txt", "pyproject.toml", "setup.py", "setup.cfg", "go.mod", "go.sum", "pom.xml", "build.gradle.kts", "Cargo.toml", "Gemfile.lock", "Pipfile", "poetry.lock", "yarn.lock", "pnpm-lock.yaml"])
      assert.equal(fixLeaves({ ...n, files: ["src/a.mjs", f], deps: "none" }, L), `it changes ${f}, a file that declares the project's dependencies`, f);
    for (const f of ["src/package.json.mjs", "docs/requirements.md", "src/setup.pyx", "my-go.mod.txt"]) assert.equal(fixLeaves({ ...n, files: [f] }, L), "", f);
    assert.equal(fixLeaves({ ...n, open: "Should an empty name be an error instead?" }, L), "a design decision is not settled (Should an empty name be an error instead?)");
  });
  test("the checks of the fix stage: a note with its sections, one new test that fails now, and nearby tests that pass now", async () => {
    assert.deepEqual(await checkFix(project(), ok), ["factory/CONTRACT.md does not exist yet: the technical note of the fix"]);
    const calls: string[] = [];
    assert.deepEqual(await checkFix(project(files()), fakeExec({ "greet-empty": { code: 1, out: "AssertionError" }, "test/greet.test.mjs": { code: 0, out: "" } }, calls)), []);
    assert.deepEqual(calls, ["node --test 'test/greet-empty.test.mjs'", "node --test test/greet.test.mjs"]);
    // The form: every section, one page, files inside the project, a command, and tests.json with exactly one new test.
    const bare = await checkFix(project({ "factory/CONTRACT.md": "# Fix\n" }), ok);
    assert.deepEqual(bare, [...FIX_HEADS.map((h) => `CONTRACT.md has no "## ${h}" section`), 'factory/tests.json does not exist yet (or is not valid JSON): { "run": "<command with {file}>", "acceptance": ["<the one new test that reproduces the bug>"], "characterisation": [] }']);
    const empty = NOTE.replace(/## Bug\n[^\n]+/, "## Bug\n").replace(/## Cause\n[^\n]+/, "## Cause\n").replace("- `src/greet.mjs`\n- `./src/names.mjs`", "src/greet.mjs").replace("`node --test test/greet.test.mjs`", "the greet tests");
    assert.deepEqual(await checkFix(project(files({ "factory/CONTRACT.md": empty })), ok), ['CONTRACT.md "## Bug" is empty', 'CONTRACT.md "## Cause" is empty', 'CONTRACT.md "## Files" names no file: one per line, as a list, the path in backticks first: - `src/x.py`: what changes there',
      'CONTRACT.md "## Nearby tests" names no command: one command in backticks that runs the existing tests around the files that change']);
    // One page: 60 lines of text. Blank lines are free (#253: a note of 61 lines with its blank lines was refused).
    const text = NOTE.split("\n").filter((l) => l.trim()).length;
    const full = NOTE.replace("## Files", `${Array.from({ length: FIX_MAX_LINES - text }, (_, i) => `line ${i}`).join("\n\n")}${"\n".repeat(30)}## Files`);
    assert.deepEqual(await checkFix(project(files({ "factory/CONTRACT.md": full })), ok), []);
    assert.deepEqual((await checkFix(project(files({ "factory/CONTRACT.md": full.replace("## Files", "one more\n## Files") })), ok)), ["CONTRACT.md has 61 lines of text. The note of a fix is one page: at most 60 lines of text (blank lines do not count)"]);
    const wrong = NOTE.replace("- `./src/names.mjs`", "- `/etc/hosts`\n- `../up.js`\n- `factory/plan.json`\n- `test/greet-empty.test.mjs`").replace("`node --test test/greet.test.mjs`", "`node --test test/greet.test.mjs || true`");
    const t2 = '{"run": "node --test", "acceptance": ["test/greet-empty.test.mjs", "test/gone.test.mjs"], "characterisation": ["test/keep.test.mjs"]}';
    const faults = await checkFix(project(files({ "factory/CONTRACT.md": wrong, "factory/tests.json": t2 })), ok);
    assert.deepEqual(faults.map((f) => f.slice(0, 60)), ['CONTRACT.md "## Files": /etc/hosts is not a file of the project', 'CONTRACT.md "## Files": ../up.js is not a file of the project ', 'CONTRACT.md "## Files": factory/plan.json is not a file of the p',
      "The command for the nearby tests `node --test test/greet.test.m", 'factory/tests.json "run" must contain {file}, where the harne', 'factory/tests.json lists 2 files under "acceptance". A fix h', "test/gone.test.mjs is listed in factory/tests.json but does ",
      "factory/tests.json lists characterisation tests. A fix has n", 'test/greet-empty.test.mjs is the reproducing test, and CONTR'].map((x) => x.slice(0, 60)));
    // #253: a test listed by its dotted module gets the path that name means, when the file is there.
    const dotted = (extra: string) => `{"run": "python tests/runtests.py {module}", ${extra}"acceptance": ["auth_x.test_len"], "characterisation": [], "support": ["auth_x.missing", "plain"]}`;
    const py = { "test/greet-empty.test.mjs": "", "tests/auth_x/test_len.py": "x" };
    assert.deepEqual(await checkFix(project(files({ ...py, "factory/tests.json": dotted('"moduleRoot": "tests", ') })), ok), [
      'auth_x.test_len is listed in factory/tests.json but does not exist. The lists hold file paths: write "tests/auth_x/test_len.py" (the runner gets the dotted name through {module})',
      "auth_x.missing is listed in factory/tests.json but does not exist", "plain is listed in factory/tests.json but does not exist"]);
    assert.equal((await checkFix(project(files({ "auth_x/test_len.py": "x", "factory/tests.json": dotted("") })), ok))[0], 'auth_x.test_len is listed in factory/tests.json but does not exist. The lists hold file paths: write "auth_x/test_len.py" (the runner gets the dotted name through {module})');
    assert.equal((await checkFix(project(files({ ...py, "factory/tests.json": dotted("") })), ok))[0], "auth_x.test_len is listed in factory/tests.json but does not exist");
    // More than a fix: said once, in the form the harness reads, before anything is run.
    const run: string[] = [];
    assert.deepEqual(await checkFix(project(files({ "factory/CONTRACT.md": NOTE.replace("## Open decisions\nNone.", "## Open decisions\nError or default?") })), fakeExec({}, run)), [`${LEAVES.fix}a design decision is not settled (Error or default?). It needs a bigger path`]);
    assert.deepEqual(run, []);
    // The test must reproduce the bug, and the nearby tests are the baseline.
    assert.deepEqual(await checkFix(project(files()), fakeExec({ "greet": { code: 0, out: "" } })), ["test/greet-empty.test.mjs passes although nothing is changed yet, so it does not reproduce the bug. It must fail now and pass once the bug is fixed"]);
    assert.deepEqual(await checkFix(project(files()), fakeExec({ "greet-empty": { code: 1, out: "x\nSyntaxError: Unexpected token" }, "test/greet.test.mjs": { code: 2, out: "a\n1 failing" } })), [
      "test/greet-empty.test.mjs fails because the test file itself cannot be read, not because of the bug. Its run printed: SyntaxError: Unexpected token",
      "The nearby tests `node --test test/greet.test.mjs` fail now (exit 2): a\n1 failing. They are the baseline of the fix, so they must pass today: name tests that are green now, and leave the new reproducing test out of the command"]);
  });
  test("#271: only the language's own syntax error says a test is broken", async () => {
    assert.deepEqual([brokenTest("x\nSyntaxError: invalid syntax\ny"), brokenTest("E   IndentationError: unexpected indent"), brokenTest("    TabError: mixed"), brokenTest("")], ["SyntaxError: invalid syntax", "IndentationError: unexpected indent", "TabError: mixed", ""]);
    const django = "django.template.exceptions.TemplateSyntaxError: 'tag' received unexpected keyword argument 'kwarg'\nAssertionError: 'SyntaxError: x' != 'y'\nFAILED (failures=2)";
    assert.equal(brokenTest(django), "");
    assert.deepEqual(await checkFix(project(files()), fakeExec({ "greet-empty": { code: 1, out: django }, "test/greet.test.mjs": { code: 0, out: "" } })), []);
  });
  test("notePlan: one milestone, the reproducing test as the gate, the note's files, the nearby tests as the baseline, one review", () => {
    const base = { name: "demo", approved: ["factory/CONTRACT.md", "factory/plan.json", "factory/acceptance/**", "tools/**", "factory/DISCOVERY.md", 7], locked: ["factory/**", "tools/**"], lint: [{ files: "**", run: "x" }], budget: { tokens: 1 } };
    const dir = project(files());
    const p = notePlan(dir, base);
    assert.deepEqual({ mode: p.mode, baseline: p.baseline, tryout: p.tryout, name: p.name, lint: p.lint, budget: p.budget },
      { mode: "change", baseline: { run: "node --test test/greet.test.mjs" }, tryout: { kind: "none" }, name: "demo", lint: base.lint, budget: base.budget });
    assert.deepEqual(p.milestones, [{ id: "M1", goal: 'greet("") returns "Hello, !"; it should return "Hello, stranger!".', gate: "node --test 'test/greet-empty.test.mjs'",
      steps: [{ id: "fix", goal: "Fix the cause the note names, so that the reproducing test passes and the nearby tests stay green. Change nothing else", files: ["src/greet.mjs", "src/names.mjs"] }] }]);
    assert.deepEqual(p.approved, ["factory/CONTRACT.md", "factory/plan.json", "factory/acceptance/**", "tools/**", "factory/tests.json", "test/greet-empty.test.mjs", "test/helper.mjs"], "no Discovery: there is none");
    assert.deepEqual(p.locked, ["factory/**", "tools/**", "test/greet-empty.test.mjs", "test/helper.mjs"]);
    // What the path is, and what it may use, is the flow's to say (#269): the plan carries no mark of its own, and the one review is the flow's build stage.
    assert.deepEqual([p.pipeline, "light" in p, "fix" in p, "maxAttempts" in p, "checker" in p], [[], false, false, false, false]);
    assert.deepEqual(readFlow("fix@1.0.0").pipeline!.add!.map((x: any) => [x.id, x.kind, x.rounds, x.blocking]), [["review", "agent", 1, true]]);
    // An earlier Discovery stays approved; without a note or a test there is no milestone yet.
    assert.ok(notePlan(project(files({ "factory/DISCOVERY.md": "x" })), base).approved.includes("factory/DISCOVERY.md"));
    assert.deepEqual(notePlan(project(), {}).milestones, []);
    // The worker's commands: the reproducing test's gates, one test with the project's runner, and the tests nearby.
    assert.deepEqual([Object.keys(p.commands).filter((k) => ["gates", "failing", "test-file", "nearby"].includes(k)).sort(), p.commands["test-file"].run, p.commands.nearby.run], [["failing", "gates", "nearby", "test-file"], "node --test {args}", p.baseline.run]);
    assert.deepEqual(notePlan(project(), {}).commands, {});
    assert.deepEqual(notePlan(project({ "factory/tests.json": TESTS_JSON }), {}).approved, ["factory/CONTRACT.md", "factory/plan.json", "factory/tests.json", "test/greet-empty.test.mjs", "test/helper.mjs"]);
    assert.equal(notePlan(project(files({ "factory/CONTRACT.md": NOTE.replace(/## Bug\n[^\n]+/, "## Bug\n") })), {}).milestones[0].goal, "Fix the bug");
    // The plan of a fix passes the rules of a change without Discovery, and its "none" under New dependencies names no dependency.
    const plan = { ...p, rules: [{ id: "pip", match: "^pip install", decision: "allow", reason: "x" }] };
    assert.deepEqual(changePlanFaults(plan, dir, true), ['rule "pip" would allow adding a dependency (it matches `pip install requests`). Allow only installing from the lock file, or name the dependency under "## New dependencies" in the contract']);
    assert.deepEqual(changePlanFaults(plan, dir), ['"approved" must include factory/DISCOVERY.md'], "a change that is not a fix still needs Discovery, and its section names a dependency");
  });
  test("fixHowTo: an earlier Discovery, else the project's own notes, else where to look", () => {
    assert.equal(fixHowTo(project({ "factory/DISCOVERY.md": "## Commands\n- test: `npm test`\n" })), 'an earlier Discovery found it (factory/DISCOVERY.md): the suite runs with `npm test`. Read its "## Test suite" for how to run one file.');
    assert.match(fixHowTo(project({ "AGENTS.md": "x", "README.md": "x", "CONTRIBUTING.md": "x", "CLAUDE.md": "x" })), /^read AGENTS\.md, CLAUDE\.md, CONTRIBUTING\.md for it; where they do not say/);
    assert.match(fixHowTo(project({ "factory/DISCOVERY.md": "## Commands\n- test: none\n" })), /^nothing here says it, so look at one existing test file near the bug/);
  });
});

describe("#278 the light path of an existing project: the fix's note with wider limits, its own headings and up to three tests", () => {
  const L = readFlow("light-change@1.0.0").limits as Limits;
  const NOTE = ["# Change: shout with marks", "", "## Change", "`shout` upper-cases a text. It gets a count of exclamation marks.", "", "## Requirements", "- R1. `shout(\"a\", 2)` returns `\"A!!\"`.", "- R2. `shout(\"a\")` still returns `\"A\"`.", "",
    "## Files", ...["a", "b", "c", "d", "e"].map((x) => `- \`src/${x}.mjs\`: part ${x}`), "", "## Must not change", "Lower case input is still accepted.", "", "## Nearby tests", "`node --test test/shout.test.mjs`", "",
    "## New dependencies", "none", "", "## Open decisions", "none", ""].join("\n");
  const files = (over: Record<string, string> = {}) => ({ "factory/CONTRACT.md": NOTE, "factory/tests.json": '{"run": "node --test {file}", "acceptance": ["test/marks.test.mjs", "test/none.test.mjs"], "characterisation": [], "support": []}',
    "test/marks.test.mjs": "// [R1] two marks", "test/none.test.mjs": "// [R2] none", ...over });
  const red = { "marks.test": { code: 1, out: "AssertionError" }, "none.test": { code: 1, out: "AssertionError" }, "shout.test": { code: 0, out: "ok" } };
  const check = async (root: string, exec: Exec) => [...noteFaults(root, L, "light"), ...newTestsFaults(root, L, "light"), ...sizeFaults(root, L, "light"), ...await testsRed(root, exec, L, "light"), ...await nearbyGreen(root, exec, L, "light")];

  test("the note has the headings of a change, its requirements are numbered, and each is named in a new test", async () => {
    assert.deepEqual([...CHANGE_HEADS], ["Change", "Requirements", ...FIX_HEADS.slice(2)]);
    assert.deepEqual([L.files, L.tests], [8, 3]);
    const calls: string[] = [];
    assert.deepEqual(await check(project(files()), fakeExec(red, calls)), []);
    assert.deepEqual(calls, ["node --test 'test/marks.test.mjs'", "node --test 'test/none.test.mjs'", "node --test test/shout.test.mjs"], "every new test is run, then the tests nearby");
    assert.deepEqual(noteFaults(project(), L, "light"), ["factory/CONTRACT.md does not exist yet: the technical note of the change"]);
    assert.deepEqual(noteFaults(project({ "factory/CONTRACT.md": "## Bug\nx\n## Cause\ny\n" }), L, "light").slice(0, 2), ['CONTRACT.md has no "## Change" section', 'CONTRACT.md has no "## Requirements" section']);
    assert.deepEqual(noteFaults(project(files({ "factory/CONTRACT.md": NOTE.replace(/## Change\n[^\n]+/, "## Change\n").replace(/- R\d\. [^\n]+\n/g, "") })), L, "light"), ['CONTRACT.md "## Change" is empty', 'CONTRACT.md "## Requirements" is empty']);
    assert.deepEqual(noteFaults(project(files({ "factory/CONTRACT.md": NOTE.replace(/- R\d\. /g, "- ") })), L, "light"), ['CONTRACT.md "## Requirements" has no numbered requirement: one per line, as "R1. <what must hold>, for example <input and result>"']);
    assert.match(noteFaults(project(files({ "factory/CONTRACT.md": NOTE + "x\n".repeat(90) })), L, "light")[0], /The note of a light change is one page: at most 80 lines/);
    // One to three new tests, and a requirement no test names is a requirement without proof (R2).
    assert.deepEqual(newTestsFaults(project(files({ "test/none.test.mjs": "// nothing named" })), L, "light"), ["R2 has no test: name it in a new test (in the test's name or a comment, like [R2]), so that the requirement is proven"]);
    const four = '{"run": "node {file}", "acceptance": ["t/1.mjs", "t/2.mjs", "t/3.mjs", "t/4.mjs"], "characterisation": ["t/k.mjs"], "support": []}';
    assert.deepEqual(newTestsFaults(project(files({ "factory/tests.json": four, "t/1.mjs": "", "t/2.mjs": "", "t/3.mjs": "", "t/4.mjs": "" })), L, "light"), [
      'factory/tests.json lists 4 files under "acceptance". A light change has 1 to 3: the new tests of its requirements',
      "factory/tests.json lists characterisation tests. A light change has none: the nearby tests of the note are its baseline"]);
    assert.match(newTestsFaults(project({ "factory/CONTRACT.md": NOTE }), L, "light")[0], /"acceptance": \["<the new test files>"\]/);
    const listed = files({ "factory/CONTRACT.md": NOTE.replace("- `src/a.mjs`: part a", "- `test/marks.test.mjs`: the test").replace("## New dependencies", "## Tests that assert the bug\n- `test/none.test.mjs`: old\n\n## New dependencies") });
    assert.deepEqual(newTestsFaults(project(listed), L, "light").map((x) => x.split(",")[0]), ["test/none.test.mjs is a new test", "test/marks.test.mjs is a new test"]);
    // A test that passes already proves nothing, a broken one neither, and the tests nearby are the baseline.
    assert.deepEqual(await check(project(files()), fakeExec({ ...red, "none.test": { code: 0, out: "" } })), ["test/none.test.mjs passes although nothing is changed yet, so it does not test the change. It must fail now and pass once the change is built"]);
    assert.match((await check(project(files()), fakeExec({ ...red, "marks.test": { code: 1, out: "SyntaxError: Unexpected token" } })))[0], /^test\/marks\.test\.mjs fails because the test file itself cannot be read, not because of the missing behaviour\./);
    assert.match((await check(project(files()), fakeExec({ ...red, "shout.test": { code: 1, out: "boom" } })))[0], /They are the baseline of the change, so they must pass today: name tests that are green now, and leave the new tests out of the command$/);
  });

  test("the reason a task leaves is a fact: what was too much, and how much", () => {
    const n = readFixNote(NOTE);
    assert.equal(noteLeaves(n, L, "light"), null);
    assert.deepEqual(noteLeaves(n, { files: 4 }), { kind: "files", count: 5, text: "the note names 5 files to change (src/a.mjs, src/b.mjs, src/c.mjs, src/d.mjs, src/e.mjs), and a fix changes at most 4" });
    assert.deepEqual(noteLeaves({ ...n, files: Array.from({ length: 9 }, (_, i) => `f${i}.py`) }, L, "light")?.text.replace(/\(.*\)/, "(…)"), "the note names 9 files to change (…), and a light change changes at most 8");
    assert.deepEqual([noteLeaves({ ...n, asserts: ["a", "b", "c"] }, L, "light")?.kind, noteLeaves({ ...n, asserts: ["a", "b", "c"] }, L, "light")?.count], ["assert-tests", 3]);
    assert.deepEqual([noteLeaves({ ...n, files: ["package.json"] }, L)?.kind, noteLeaves({ ...n, deps: "left-pad" }, L)?.kind, noteLeaves({ ...n, open: "which default?" }, L)?.kind], ["dependency", "dependency", "decision"]);
    // The check says it as a problem the harness can tell from one pi could repair.
    const big = project(files({ "factory/CONTRACT.md": NOTE.replace("## Open decisions\nnone", "## Open decisions\nError or default?") }));
    assert.deepEqual(sizeLeave(big, L, "light"), { kind: "decision", text: "a design decision is not settled (Error or default?)" });
    assert.deepEqual(sizeFaults(big, L, "light"), ["This is more than a light change: a design decision is not settled (Error or default?). It needs a bigger path"]);
    assert.equal(leaveFault("fix", { kind: "red", text: "x" }), `${LEAVES.fix}x. It needs a bigger path`);
    assert.deepEqual([leavesIn(sizeFaults(big, L, "light")), leavesIn([`${LEAVES.fix}x`]), leavesIn(["CONTRACT.md has no section"]), leavesIn([])], [true, true, false, false]);
    assert.equal(sizeLeave(project(), L, "light"), null, "a note that cannot be read yet is repaired first");
  });

  test("notePlan writes the files in steps of four, in the note's order, one after the other, with every new test as the gate", () => {
    const p = notePlan(project(files()), { commands: {} }, "light");
    assert.deepEqual(p.milestones.map((m: any) => [m.id, m.goal, m.gate]), [["M1", "`shout` upper-cases a text. It gets a count of exclamation marks.", "node --test 'test/marks.test.mjs' && node --test 'test/none.test.mjs'"]]);
    assert.deepEqual(p.milestones[0].steps.map((x: any) => [x.id, x.files, x.needs]), [["change-1", ["src/a.mjs", "src/b.mjs", "src/c.mjs", "src/d.mjs"], undefined], ["change-2", ["src/e.mjs"], ["change-1"]]]);
    assert.match(p.milestones[0].steps[0].goal, /^Make the change the note describes \(factory\/CONTRACT\.md\) in your files, so that the new tests pass and the nearby tests stay green\. Change nothing else$/);
    assert.deepEqual([p.baseline, p.commands.nearby.description], [{ run: "node --test test/shout.test.mjs" }, "The existing tests around the change, which must stay green"]);
    // Four files or fewer are one step, named without a number; a note without a first line still has a goal.
    const small = notePlan(project(files({ "factory/CONTRACT.md": NOTE.replace(/- `src\/[b-e]\.mjs`[^\n]*\n/g, "").replace(/## Change\n[^\n]+/, "## Change\n") })), {}, "light");
    assert.deepEqual([small.milestones[0].steps.map((x: any) => x.id), small.milestones[0].goal], [["change"], "Make the change"]);
  });
});
