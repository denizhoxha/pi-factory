// #134 (for #189): the full test check of a change, in a Python project. A reference worker makes the change in a copy of
// the project at HEAD; the tests of factory/tests.json run on it with the project's own runner (here python3); bugs are
// planted only in the lines the reference wrote, never in a docstring, a test or the factory's folder; the rate, the kept
// reference and the person's acceptance work as for a new product.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { project, write } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";

const git = (dir: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" }).toString();
const CALC = 'def double(x):\n    """Twice x."""\n    return x * 2\n';
// The reference: a new function with a docstring of several lines (no bug goes there), and three lines with bugs to plant.
const CLAMP = CALC + '\n\ndef clamp(x, low=0, high=10):\n    """Keep x between low and high.\n\n    True or False: low <= x <= high.\n    """\n    if x < low:\n        return low\n    if x > high:\n        return high\n    return x\n';
const TEST = 'import sys\nsys.path.insert(0, ".")\nfrom src.calc import clamp\nassert clamp(5) == 5\nprint("ok")\n';
const SHARPER = TEST.replace('print("ok")', 'assert clamp(-1) == 0\nassert clamp(11) == 10\nprint("ok")');
const KEEP = 'import sys\nsys.path.insert(0, ".")\nfrom src.calc import double\nassert double(2) == 4\nprint("ok")\n';
const CONTRACT = "# Contract: clamp\n\n## Problem\nx\n\n## Change\n- adds clamp to src/calc.py\n\n## Must not change\n- K1. double(2) is 4\n\n## Requirements\n- R1. clamp keeps x between low and high\n";

test("a Python change: the reference change is tested with python3, bugs go only into its new lines, the rate is accepted by a person", async (t) => {
  try { execFileSync("python3", ["--version"], { stdio: "pipe" }); } catch { return t.skip("python3 is not installed"); }
  const dir = project({ "src/__init__.py": "", "src/calc.py": CALC, "tests/test_double.py": KEEP, ".gitignore": "factory/\n" });
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "start");
  write(dir, { "factory/CONTRACT.md": CONTRACT, "tests/test_clamp.py": TEST,
    "factory/tests.json": JSON.stringify({ run: "python3 {file}", acceptance: ["tests/test_clamp.py"], characterisation: ["tests/test_double.py"] }),
    "factory/planning.json": JSON.stringify({ active: true, idea: "add clamp", mode: "change", stage: "testcheck", problems: [] }) });
  // The first reference never comes: the model does not answer. No test is judged on a copy nobody changed (#119).
  useFakeWorker([{ match: "^You are making a reference change", times: 1, error: "HTTP 503: no model" },
    { match: "^You are making a reference change", times: 1, text: "BLOCKED: I could not decide" },
    { match: "^You are making a reference change", write: { "src/calc.py": CLAMP }, text: "DONE" }], join(dir, "..", "scratch-py"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  const tc = () => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).testcheck;
  await f.factory("testcheck", c);
  assert.match(f.notes.at(-1)!.text, /^factory: the test check did not run: .*HTTP 503: no model.*No test was judged/);
  assert.equal(tc(), undefined);
  // #180: the next reference changes nothing: no test is judged on the unchanged copy.
  await f.factory("testcheck", c);
  assert.equal(tc().notBuilt, "BLOCKED: I could not decide"); assert.deepEqual(tc().failing, []);

  await f.factory("testcheck", c);
  const r = tc();
  assert.deepEqual(r.failing, [], "both tests pass on the reference, run by python3");
  assert.equal(r.reach, "changed");
  // The new lines of clamp: the default 0 → 1 (line 6), < → >= (line 11), > → <= (line 13). Not the docstring, not double.
  assert.equal(r.mutants, 3, JSON.stringify(r));
  assert.deepEqual(r.survivors, ["src/calc.py:6 n → n+1 — def clamp(x, low=0, high=10):"], "a low bound nobody tests");
  assert.equal(r.rate, 67);
  assert.match(f.notes.at(-1)!.text, /^factory: the test check did not pass \(\d+% of \d+ mutants caught; 80% needed\)/);
  assert.equal(existsSync(join(dir, "src/calc.py")) && readFileSync(join(dir, "src/calc.py"), "utf8"), CALC, "the project's code is untouched");

  // Sharper tests, the same reference: the bugs are the same, and now all are caught.
  write(dir, { "tests/test_clamp.py": SHARPER });
  await f.factory("testcheck", c);
  assert.equal(tc().reference.kept, true);
  assert.equal(tc().rate, 100, JSON.stringify(tc().survivors));
  assert.equal(tc().ok, true);
  assert.deepEqual(events(dir, "testcheck").filter((e) => e.ok !== undefined && !e.notBuilt).map((e) => [e.reach, e.reference]), [["changed", "new"], ["changed", "same"]]);

  // A test the reference cannot pass is named, and that reference is not kept.
  write(dir, { "tests/test_clamp.py": SHARPER.replace("clamp(5) == 5", "clamp(5) == 6") });
  await f.factory("testcheck new", c);
  assert.match(tc().failing[0], /^tests\/test_clamp\.py: /);
  // A person may accept a rate in a change too (it was refused before #134), once a round is complete: not after this one.
  write(dir, { "tests/test_clamp.py": TEST });
  await f.factory("testcheck", c);
  assert.equal(tc().rate, 67);
  await f.factory("testcheck accept the boundaries are checked by hand", c);
  assert.equal(events(dir, "testcheck-accepted").length, 1, f.notes.at(-1)!.text);
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage, "plan");
});

// #134: a new Python product. Its acceptance tests are plain python3 scripts in factory/acceptance/, the tests stage checks
// that they fail first, the gates command runs them, and the test check plants bugs in the reference's .py files.
test("a new Python product: m1-*.test.py fails first, the gates run it with python3, the test check plants bugs in .py", async (t) => {
  try { execFileSync("python3", ["--version"], { stdio: "pipe" }); } catch { return t.skip("python3 is not installed"); }
  const PYTEST = '# [R1]\nimport sys\nsys.path.insert(0, ".")\nbad = 0\ntry:\n    from app.calc import clamp\n    for name, ok in [("app/calc.py: [R1] keeps 5", clamp(5) == 5), ("app/calc.py: [R1] raises -1 to 0", clamp(-1) == 0)]:\n        print(("PASS " if ok else "FAIL ") + name)\n        bad += not ok\nexcept Exception as e:\n    print("FAIL app/calc.py loads: " + str(e)); bad = 1\nsys.exit(1 if bad else 0)\n';
  const dir = project({ "factory/CONTRACT.md": "# Contract: clamp\n\n## Requirements\n- R1. clamp(-1) returns 0\n", "factory/acceptance/m1-clamp.test.py": PYTEST,
    "factory/planning.json": JSON.stringify({ active: true, idea: "clamp in Python", mode: "new", stage: "testcheck", problems: [] }) });
  const { checkStage, testFiles } = await import("../../src/planning/planning.ts");
  const exec = async (cmd: string, cwd: string) => { try { return { code: 0, out: execFileSync("bash", ["-c", cmd], { cwd, stdio: "pipe" }).toString() }; } catch (e: any) { return { code: e.status ?? 1, out: String(e.stdout || "") + String(e.stderr || "") }; } };
  assert.deepEqual(testFiles(dir), ["factory/acceptance/m1-clamp.test.py"]);
  assert.deepEqual(await checkStage(dir, "tests", exec), [], "it exists, names R1, parses and fails while nothing is built");
  useFakeWorker([{ match: "^You are writing a reference implementation", write: { "app/__init__.py": "", "app/calc.py": 'def clamp(x, low=0):\n    """Raise x to low."""\n    if x < low:\n        return low\n    return x\n' }, text: "DONE" }], join(dir, "..", "scratch-py2"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.factory("testcheck", c);
  const r = JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).testcheck;
  assert.deepEqual(r.failing, []);
  assert.equal(r.reach, "all", "Node's coverage cannot see Python: every line of the reference's .py code is a candidate");
  assert.deepEqual([r.mutants, r.killed], [2, 2], JSON.stringify(r));
  write(dir, { "app/__init__.py": "", "app/calc.py": "def clamp(x, low=0):\n    return max(x, low)\n" });
  const { starterKeys } = await import("../../src/project/bundles.ts");
  const gates = await exec(starterKeys().commands.gates.run, dir);
  assert.equal(gates.out.trim(), "factory/acceptance/m1-clamp.test.py: pass");
});

// #180: a reference worker that wrote nothing (stopped by a guard, an error) built no product. The tests are not judged on
// an empty folder, the skip stays open, and a new round builds a new reference.
test("#180: a reference that wrote nothing judges no test, keeps the skip open, and the next round builds a new one", async () => {
  const { GATE_M1 } = await import("./setup.ts"); const { CONTRACT } = await import("../helpers.ts");
  const dir = project({ "factory/CONTRACT.md": CONTRACT, "factory/acceptance/m1.test.mjs": "// [R1] [R2] [R3]\n" + GATE_M1,
    "factory/planning.json": JSON.stringify({ active: true, idea: "a calculator", mode: "new", stage: "testcheck", problems: [] }) });
  useFakeWorker([{ match: "reference implementation", times: 2, text: "I keep thinking about the edge cases and" }, { match: "^You check|CANNOT-PASS|quick", text: "NONE" }], join(dir, "..", "scratch-180"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  const tc = () => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).testcheck;
  await f.factory("testcheck", c);
  assert.equal(f.notes.at(-1)!.text, "factory: the test check could not test the tests: the reference worker wrote nothing (I keep thinking about the edge cases and). No test was judged. Run it again (/factory testcheck builds a new reference), or /factory next skip.");
  assert.deepEqual([tc().failing, tc().mutants, tc().ok], [[], 0, false]);
  assert.deepEqual(events(dir, "testcheck").filter((e) => e.ok !== undefined).map((e) => e.notBuilt), ["I keep thinking about the edge cases and"]);
  await f.factory("testcheck accept", c);
  assert.match(f.notes.at(-1)!.text, /the reference was not built in the last round, so no rate was measured/);
  await f.factory("testcheck", c);
  assert.equal(events(dir, "testcheck").filter((e) => e.phase === "reference").length, 2, "a new reference is built, not the empty one used again");
  await f.factory("next skip", c);
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage, "plan", "the skip is not refused: no test was seen failing");
});

// #179: Start over while the test check runs. The round of the earlier attempt ends after planning was replaced: it is not
// written into the new planning, and the new attempt's rounds start again at 1 in the Test check tab.
test("#179: a test check that ends after Start over leaves the new planning alone, and its rounds are not the new attempt's", async () => {
  const { GATE_M1 } = await import("./setup.ts"); const { CONTRACT } = await import("../helpers.ts");
  const dir = project({ "factory/CONTRACT.md": CONTRACT, "factory/acceptance/m1.test.mjs": "// [R1] [R2] [R3]\n" + GATE_M1,
    "factory/planning.json": JSON.stringify({ active: true, idea: "a calculator", mode: "new", stage: "testcheck", problems: [] }) });
  useFakeWorker([{ match: "reference implementation", sleepMs: 1500, write: { "a.js": "A\n" }, text: "DONE" }], join(dir, "..", "scratch-179"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true }); c.newSession = async () => ({ cancelled: false });
  const tc = () => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).testcheck;
  await f.factory("testcheck", c);   // round 1 of the first attempt
  assert.ok(tc().mutants !== undefined);
  const running = f.factory("testcheck new", c);   // round 2, still building when the person starts over
  await new Promise((r) => setTimeout(r, 400));
  await f.factory("restart", c);
  await running;
  assert.equal(tc(), undefined, "the new planning has no test check yet");
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage, "interview");
  const { sinceRestart } = await import("../../src/planning/planning.ts");
  assert.deepEqual(sinceRestart(events(dir)).filter((e) => e.event === "testcheck" && e.ok !== undefined), [], "the Test check tab lists no round of the earlier attempt");
  assert.deepEqual(events(dir, "testcheck").filter((e) => e.ok !== undefined || e.phase === "dropped").map((e) => e.phase || "done"), ["done", "dropped"], "the late round is logged as dropped");
});

// #258: found on SWE-bench task django__django-11885. The reference wrote 37 lines of real code with no ==, no and, no number
// in them: the check planted nothing, said "changed no line of code", and the task was lost at the quick check that followed.
const NAMES = CALC + '\n\ndef names(xs):\n    # the names, in capitals\n    out = []\n    for x in xs:\n        out.append(x.upper())\n    return out\n';
const NAMES_TEST = 'import sys\nsys.path.insert(0, ".")\nfrom src.calc import names\nassert names(["a", "b"]) == ["A", "B"]\nprint("ok")\n';
const NAMES_CONTRACT = CONTRACT.replace("clamp to src/calc.py", "names to src/calc.py").replace("clamp keeps x between low and high", "names(xs) returns the names in capitals");
const changeProject = (reference: string) => {
  const dir = project({ "src/__init__.py": "", "src/calc.py": CALC, "tests/test_double.py": KEEP, ".gitignore": "factory/\n" });
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "start");
  write(dir, { "factory/CONTRACT.md": NAMES_CONTRACT, "tests/test_names.py": NAMES_TEST,
    "factory/tests.json": JSON.stringify({ run: "python3 {file}", acceptance: ["tests/test_names.py"], characterisation: ["tests/test_double.py"] }),
    "factory/planning.json": JSON.stringify({ active: true, idea: "add names", mode: "change", stage: "testcheck", problems: [] }) });
  const w = useFakeWorker([{ match: "^You are making a reference change", write: { "src/calc.py": reference }, text: "DONE" },
    { match: "^You check acceptance tests", times: 1, text: "CANNOT-PASS: tests/test_double.py:4 - double(2) is asserted as 4 and the function returns 5\nCANNOT-PASS: tests/test_names.py:4 - the list has two names and one is expected" }], join(dir, "..", `scratch-${reference.length}`));
  return { dir, w };
};

test("#258: a reference change without ==, and, or a number still gets bugs planted: statements left out and a loop that makes no round", async (t) => {
  try { execFileSync("python3", ["--version"], { stdio: "pipe" }); } catch { return t.skip("python3 is not installed"); }
  const { dir } = changeProject(NAMES);
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.factory("testcheck", c);
  const r = JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).testcheck;
  assert.deepEqual([r.failing, r.reach, r.planted, r.noPlant], [[], "changed", "structure", undefined], JSON.stringify(r));
  // out = [] (a NameError follows), the loop without rounds, the append left out, the return left out. Not the comment, not the def.
  assert.deepEqual([r.mutants, r.killed, r.rate, r.ok], [4, 4, 100, true], JSON.stringify(r));
  assert.equal(events(dir, "testcheck").at(-1).planted, "structure");
  assert.match(f.notes.at(-1)!.text, /^factory: the test check passed: the reference passes every test, and the tests caught 100% of 4 mutants\.[^]*Those lines hold no comparison, no and\/or and no number, so the bugs are of the code's shape/);
  assert.equal(readFileSync(join(dir, "src/calc.py"), "utf8"), CALC, "the project's code is untouched");
});

test("#258: nothing to plant says what the reference changed, and the skip needs no model: tests that passed on the reference can be passed", async (t) => {
  try { execFileSync("python3", ["--version"], { stdio: "pipe" }); } catch { return t.skip("python3 is not installed"); }
  // A reference that only words a docstring anew, and a test that passes on it.
  const { dir, w } = changeProject(CALC.replace('"""Twice x."""', '"""Two times x."""'));
  write(dir, { "tests/test_names.py": KEEP });
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  const planning = () => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8"));
  const sanity = () => w.log().filter((x) => /^You check acceptance tests/.test(x.first)).length;
  await f.factory("testcheck", c);
  const r = planning().testcheck;
  assert.deepEqual([r.failing, r.mutants, r.ok], [[], 0, false]);
  assert.equal(r.noPlant, "The reference changed 1 line of code in src/calc.py, and none of them holds a pattern the check can plant a bug in: no comparison, no and/or, no number, no statement, loop or condition of one line.");
  assert.deepEqual(Object.keys(r.green.files), ["tests/test_names.py", "tests/test_double.py"]);

  // A test changed after it passed: it is not proven any more, so a model reads the tests. Its finding about the test that
  // is proven is dropped with the reason; the one about the changed test stands and the skip is refused.
  write(dir, { "tests/test_names.py": KEEP + "# changed\n" });
  await f.factory("next skip", c);
  assert.equal(f.notes.at(-1)!.text, "factory: the skip is refused, the quick check found tests that cannot pass:\n- tests/test_names.py:4 - the list has two names and one is expected");
  assert.deepEqual(events(dir, "quickcheck-overruled").map((e) => [e.finding, e.why]), [["tests/test_double.py:4 - double(2) is asserted as 4 and the function returns 5", "tests/test_double.py passed on the reference of the test check, unchanged since"]]);
  assert.deepEqual([sanity(), planning().stage, planning().quick.dropped.length], [1, "testcheck", 1]);

  // The test as it passed on the reference: code has the proof, and no model is asked.
  write(dir, { "tests/test_names.py": KEEP });
  await f.factory("next skip", c);
  assert.deepEqual([sanity(), planning().stage], [1, "plan"], f.notes.at(-1)!.text);
  assert.deepEqual(events(dir, "quickcheck").at(-1), { ...events(dir, "quickcheck").at(-1), ok: true, findings: 0, by: "reference", tests: 2 });
  assert.equal(events(dir, "testcheck-skipped").length, 1);
});
