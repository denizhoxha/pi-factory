// #258: a change whose lines hold none of the small patterns still gets bugs planted (statements, loops, conditions), a
// change with nothing to plant is described as it is, and what passed on the reference overrules a model's "cannot pass".
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { project } from "../../helpers.ts";
import { allProven, listMutants, listStructureMutants, noPlantInChange, quickFindings, testcheckNote } from "../../../src/planning/planning.ts";

// The shape of the reference change of django__django-11885: comments, a dict, a loop header, calls. No ==, no and, no number.
const PY = `class Collector:
    def __init__(self):
        # fast deletes, grouped per batch
        self.fast_delete_conditions = {}

    def collect(self, batches, related, field):
        fast_delete_groups = {}
        for index, batch in enumerate(batches):
            groups = fast_delete_groups.setdefault(
                related.related_model, {})
            groups.setdefault(index, []).append((field, batch))
        if related.fast:
            return fast_delete_groups
        """A docstring line that is not code."""
        while self.pending():
            self.step()
`;
const show = (ms: { line: number; name: string; after: string }[]) => ms.map((m) => `${m.line} ${m.name}: ${m.after.trim()}`.trim()).sort((a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b));

test("Python lines without a small pattern: a statement is left out, a loop makes no round, a condition is turned around", () => {
  const dir = project({ "m.py": PY });
  assert.deepEqual(listMutants(dir, ["m.py"], 1000), [], "none of the fourteen small patterns is in this code");
  assert.deepEqual(show(listStructureMutants(dir, ["m.py"], 1000)), [
    "4 statement → left out: pass",
    "7 statement → left out: pass",
    "8 loop → no rounds: for index, batch in ():",
    "11 statement → left out: pass",
    "12 condition → turned around: if not (related.fast):",
    "13 statement → left out: pass",
    "15 condition → turned around: while not (self.pending()):",
    "16 statement → left out: pass",
  ], "not the comment, not the two lines of the call that goes over two lines, not the def lines, not the docstring");
  const m = listStructureMutants(dir, ["m.py"], 1000).find((x) => x.line === 11)!;
  assert.equal(m.after, "            pass", "the line keeps its indentation");
  assert.deepEqual(listStructureMutants(dir, ["m.py"], 1000, 1, [], { lines: { "m.py": [3, 4, 8] } }).map((x) => x.line).sort(), [4, 8], "reach limits it to the lines the change wrote");
  assert.equal(listStructureMutants(dir, ["m.py"], 2).length, 2);
  assert.deepEqual(listStructureMutants(dir, ["m.py"], 1000, 7).map((x) => x.line), listStructureMutants(dir, ["m.py"], 1000, 7).map((x) => x.line), "the same seed gives the same order");
});

test("the same in JavaScript, TypeScript, Java and Go: calls and assignments, never a declaration", () => {
  const dir = project({
    "a.js": 'const xs = [];\nfunction add(x) {\n  xs.push(x);\n  if (xs.length) {\n    total = sum(xs);\n  }\n  for (const y of xs) {\n    await send(y);\n  }\n  return xs;\n}\nconst f = (x) => g(x);\n',
    "B.java": "class B {\n  void run(List<String> xs) {\n    int n = xs.size();\n    this.count = n;\n    while (queue.isEmpty()) {\n      queue.poll();\n    }\n  }\n}\n",
    "c.go": "package c\n\nfunc run(xs []string) {\n\tn := len(xs)\n\tif ok(xs) {\n\t\tstore.Put(xs)\n\t}\n\ttotal = n\n\tif v := get(); v {\n\t\treturn\n\t}\n}\n",
  });
  assert.deepEqual(show(listStructureMutants(dir, ["a.js"], 1000)), [
    "3 statement → left out:",
    "4 condition → turned around: if (!(xs.length)) {",
    "5 statement → left out:",
    "7 loop → no rounds: for (const y of []) {",
    "8 statement → left out:",
  ]);
  assert.deepEqual(show(listStructureMutants(dir, ["B.java"], 1000)), ["4 statement → left out:", "5 condition → turned around: while (!(queue.isEmpty())) {", "6 statement → left out:"]);
  assert.deepEqual(show(listStructureMutants(dir, ["c.go"], 1000)), ["5 condition → turned around: if !(ok(xs)) {", "6 statement → left out:", "8 statement → left out:"], "not the := line, not the if with its own statement");
});

test("nothing to plant in a change: the sentence says what the reference changed", () => {
  assert.equal(noPlantInChange({}), "The reference changed no line of code outside the tests that the check can read (JavaScript, TypeScript, Python, Go or Java).");
  assert.equal(noPlantInChange({ "django/db/models/deletion.py": [73, 74], "django/db/models/sql/subqueries.py": [5] }),
    "The reference changed 3 lines of code in django/db/models/deletion.py, django/db/models/sql/subqueries.py, and none of them holds a pattern the check can plant a bug in: no comparison, no and/or, no number, no statement, loop or condition of one line.");
  assert.match(noPlantInChange({ a: [1], b: [1], c: [1], d: [1], e: [1], f: [1] }), /^The reference changed 6 lines of code in a, b, c, d and 2 more, /);
  assert.match(noPlantInChange({ "a.py": [1] }), /^The reference changed 1 line of code in a\.py, /);
  const note = testcheckNote("change", null, { ok: true, rate: 100, mutants: 4, killed: 4, failing: [], survivors: [], reach: "changed", planted: "structure" });
  assert.match(note.text, /Bugs were planted only in the lines the reference change wrote\.\nThose lines hold no comparison, no and\/or and no number, so the bugs are of the code's shape: a statement left out, a loop that makes no round, a condition turned around\./);
});

test("what passed on the reference overrules a finding that the test cannot pass", () => {
  const green = { files: { "tests/a/test_acceptance.py": "h1", "tests/a/test_characterisation.py": "h2" }, support: "s" };
  const said = ["tests/a/test_characterisation.py:37 - the test creates two Entry rows, so no correct product can satisfy it", "tests/a/test_acceptance.py:5 - contradicts R1", "the contract and the tests disagree"];
  // Both files are as they were when they passed: every finding is wrong, the one without a file too.
  const all = quickFindings(said, green, green);
  assert.deepEqual([all.stand, all.dropped.map((d) => d.why)], [[], ["tests/a/test_characterisation.py passed on the reference of the test check, unchanged since", "tests/a/test_acceptance.py passed on the reference of the test check, unchanged since", "every test file passed on the reference of the test check, unchanged since"]]);
  assert.equal(allProven(green, green), true);
  // One file changed since: the finding about it stands, and so does the one that names no file.
  const now = { files: { ...green.files, "tests/a/test_acceptance.py": "h9" }, support: "s" };
  const part = quickFindings(said, green, now);
  assert.deepEqual([part.stand, part.dropped.map((d) => d.finding)], [[said[1], said[2]], [said[0]]]);
  assert.equal(allProven(green, now), false);
  // A file named only by its last part is recognised.
  assert.deepEqual(quickFindings(["test_characterisation.py:37 - x"], green, now).stand, []);
  // A support file changed, no reference, or no test at all: nothing is proven.
  assert.deepEqual(quickFindings(said, green, { ...green, support: "t" }).stand, said);
  assert.deepEqual(quickFindings(said, undefined, green).stand, said);
  assert.deepEqual([allProven(undefined, green), allProven(green, { ...green, support: "t" }), allProven({ files: {}, support: "s" }, { files: {}, support: "s" })], [false, false, false]);
});
