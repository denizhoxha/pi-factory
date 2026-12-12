// #134: the test check plants bugs in Python, and a change gets bugs only in the lines its reference wrote.
import { test } from "node:test";
import assert from "node:assert/strict";
import { project } from "../../helpers.ts";
import { changedCodeLines, isTestPath, listMutants, maskPyStrings, mutationLanguage, pyStringLines, scanPy, testcheckNote } from "../../../src/planning/planning.ts";

const PY = `import os
from x import y
def f(a, b=1):
    """Return a and b.

    True or False == here.
    """
    if a == b and not a:  # a < b comment
        return True
    s = "a == b or c"
    return a + 2 <= b - 1
x = '''one line''' if a != 3 else 4
@dec
def g(): return x >= 0
y = a is not None and b not in (1, 2)
`;

test("Python: its own small bugs, never in a docstring, a string, a comment, an import or a decorator", () => {
  const dir = project({ "m.py": PY });
  const all = listMutants(dir, ["m.py"], 1000).map((m) => `${m.line} ${m.name}: ${m.after.trim()}`).sort();
  assert.deepEqual(all, [
    "11 + → -: return a - 2 <= b - 1", "11 - → +: return a + 2 <= b + 1", "11 <= → >: return a + 2 > b - 1", "11 n → n+1: return a + 3 <= b - 1",
    "12 != → ==: x = '''one line''' if a == 3 else 4", "12 n → n+1: x = '''one line''' if a != 4 else 4",
    "14 >= → <: def g(): return x < 0", "14 n → n+1: def g(): return x >= 1",
    "15 and → or: y = a is not None or b not in (1, 2)", "15 n → n+1: y = a is not None and b not in (2, 2)", "15 not → (removed): y = a is None and b not in (1, 2)",
    "3 n → n+1: def f(a, b=2):",
    "8 == → !=: if a != b and not a:  # a < b comment", "8 and → or: if a == b or not a:  # a < b comment", "8 not → (removed): if a == b and a:  # a < b comment",
    "9 True → False: return False",
  ]);
  assert.deepEqual([...pyStringLines(PY)], [4, 5, 6, 7], "the docstring's lines, from the one that opens it to the one that closes it");
  assert.deepEqual(listMutants(dir, ["m.py"], 1000, 1, [], { lines: { "m.py": [8] } }).map((m) => m.line), [8, 8, 8], "reach limits it to the lines named");
});

test("scanPy: strings blanked at the same length, escapes, an empty string, and a triple quote left open", () => {
  assert.equal(maskPyStrings('x = "a\\"b" + \'\''), "x =        +   ");
  assert.equal(maskPyStrings('a = "" if b else c'), "a =    if b else c", "an empty string is not a triple quote");
  assert.deepEqual(scanPy('x = """doc'), { masked: "x =       ", open: '"""' });
  assert.deepEqual(scanPy('end""" + 1', '"""'), { masked: "       + 1", open: "" });
  assert.deepEqual(scanPy("still inside", "'''"), { masked: "            ", open: "'''" });
  assert.deepEqual(scanPy('a = 1  # "not a string'), { masked: 'a = 1  # "not a string', open: "" }, "a comment ends the scan");
  assert.equal(maskPyStrings('s = "open'), "s =      ", "a quote that never closes blanks to the end of the line");
});

test("mutationLanguage and isTestPath", () => {
  assert.deepEqual(["a.js", "a.mjs", "a.cjs", "a.py", "a.rb", "a.css"].map(mutationLanguage), ["js", "js", "js", "py", "", ""]);
  for (const t of ["tests/test_x.py", "pkg/tests/a.py", "testing/a.py", "a/test_b.py", "a/b_test.py", "conftest.py", "x/__tests__/a.js", "a.test.mjs", "a.spec.ts"]) assert.ok(isTestPath(t), t);
  for (const t of ["src/a.py", "pkg/testsuite.py", "contest.py", "latest/a.js"]) assert.ok(!isTestPath(t), t);
});

test("changedCodeLines: the new side of each hunk, only for code the engine reads and that is not a test, the factory's or skipped", () => {
  const diff = [
    "diff --git a/src/a.py b/src/a.py", "--- a/src/a.py", "+++ b/src/a.py", "@@ -3,0 +4,2 @@ def f():", "+    x = 1", "+    y = 2", "@@ -10 +12 @@", "-old", "+new",
    "@@ -20,3 +23,0 @@", "-gone", "diff --git a/src/b.mjs b/src/b.mjs", "new file mode 100644", "--- /dev/null", "+++ b/src/b.mjs", "@@ -0,0 +1,3 @@", "+a", "+b", "+c",
    "--- a/tests/test_a.py", "+++ b/tests/test_a.py", "@@ -1 +1 @@", "--- a/README.md", "+++ b/README.md", "@@ -1 +1 @@", "--- a/factory/x.js", "+++ b/factory/x.js", "@@ -1 +1 @@",
    "--- a/data/dl.js", "+++ b/data/dl.js", "@@ -1 +1 @@", "--- a/src/gone.py", "+++ /dev/null", "@@ -1,2 +0,0 @@",
  ].join("\n");
  assert.deepEqual(changedCodeLines(diff, ["data/dl.js"]), { "src/a.py": [4, 5, 12], "src/b.mjs": [1, 2, 3] });
});

test("testcheckNote for a change: the full result, with the line that says where the bugs were planted", () => {
  const n = testcheckNote("change", null, { ok: true, rate: 100, mutants: 3, killed: 3, failing: [], survivors: [], reach: "changed", required: 80 });
  assert.equal(n.text, "factory: the test check passed: the reference passes every test, and the tests caught 100% of 3 mutants. Continue with /factory next.\nBugs were planted only in the lines the reference change wrote.");
});
