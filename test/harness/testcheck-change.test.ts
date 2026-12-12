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
    { match: "^You are making a reference change", write: { "src/calc.py": CLAMP }, text: "DONE" }], join(dir, "..", "scratch-py"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  const tc = () => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).testcheck;
  await f.factory("testcheck", c);
  assert.match(f.notes.at(-1)!.text, /^factory: the test check did not run: .*HTTP 503: no model.*No test was judged/);
  assert.equal(tc(), undefined);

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
  assert.deepEqual(events(dir, "testcheck").filter((e) => e.ok !== undefined).map((e) => [e.reach, e.reference]), [["changed", "new"], ["changed", "same"]]);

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
