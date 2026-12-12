// The pure parts of the test check (#120, #121): which lines ran, bugs planted only there, the settings, the notes.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { project } from "../../helpers.ts";
import { NO_PLANT_CHOICES, htmlFiles, noPlantWhy, TESTCHECK_DEFAULTS, acceptRefusal, acceptedLine, executedLines, listMutants, reachedLines, slowLine, testcheckNote, testcheckSettings, unreachedCode, unreachedLines } from "../../../src/planning/planning.ts";

const range = (startOffset: number, endOffset: number, count: number) => ({ startOffset, endOffset, count });
const fn = (...ranges: ReturnType<typeof range>[]) => ({ ranges });
const SRC = "export function add(a, b) {\n  return a + b;\n}\nexport function never(x) {\n  if (x > 2) return 1;\n  return 0;\n}\n";

describe("executedLines: V8's ranges to the lines that ran (#120)", () => {
  test("a function that was called counts, one that was not does not, and neither does its first line", () => {
    // As Node reports it: the module, add() called once, never() not called.
    const add = SRC.indexOf("function add"), addEnd = SRC.indexOf("}") + 1, never = SRC.indexOf("function never"), end = SRC.lastIndexOf("}") + 1;
    assert.deepEqual(executedLines(SRC, [fn(range(0, SRC.length, 1)), fn(range(add, addEnd, 1)), fn(range(never, end, 0))]), [1, 2, 3]);
    // The order of the functions does not matter: the range inside decides for its characters.
    assert.deepEqual(executedLines(SRC, [fn(range(never, end, 0)), fn(range(add, addEnd, 1)), fn(range(0, SRC.length, 1))]), [1, 2, 3]);
    assert.deepEqual(executedLines(SRC, [fn(range(0, SRC.length, 1))]), [1, 2, 3, 4, 5, 6, 7], "without inner ranges the whole module ran");
    assert.deepEqual(executedLines(SRC, [fn(range(0, SRC.length, 0))]), []);
    assert.deepEqual(executedLines(SRC, []), []);
    assert.deepEqual(executedLines("", [fn(range(0, 0, 1))]), []);
  });
  test("a branch that did not run inside a function that did: the line counts while at least half of it ran", () => {
    const src = "function f(a) {\n  if (a) return 1;\n  else {\n    return 22222;\n  }\n}\nf(1);";
    const elseAt = src.indexOf("else"), elseEnd = src.indexOf("}", elseAt) + 1, ret = src.indexOf("return 1;");
    // The else block never ran: lines 3 to 5 are out. Line 2 ran.
    assert.deepEqual(executedLines(src, [fn(range(0, src.length, 1)), fn(range(0, src.indexOf("f(1)") - 1, 1), range(elseAt, elseEnd, 0))]), [1, 2, 6, 7]);
    // `return 1;` not taken on line 2: "if(a)" ran (5 characters), "return1;" did not (8): the line is out.
    assert.deepEqual(executedLines(src, [fn(range(0, src.length, 1), range(ret, ret + 9, 0))]), [1, 3, 4, 5, 6, 7]);
    // Half and half counts as run: "ab" ran, "cd" did not.
    assert.deepEqual(executedLines("ab cd", [fn(range(0, 5, 1), range(3, 5, 0))]), [1]);
    assert.deepEqual(executedLines("ab cde", [fn(range(0, 6, 1), range(3, 6, 0))]), []);
    // A range that starts where another does: the longer one is the outer one, whatever the order.
    assert.deepEqual(executedLines("ab\ncd", [fn(range(0, 2, 0)), fn(range(0, 5, 1))]), [2]);
    assert.deepEqual(executedLines("ab\ncd", [fn(range(0, 5, 1)), fn(range(0, 2, 0))]), [2]);
    // White space that ran does not make a line count; the last line needs no line break.
    assert.deepEqual(executedLines("  \nx", [fn(range(0, 4, 1))]), [2]);
    assert.deepEqual(executedLines("x\n\ny\n", [fn(range(0, 5, 3))]), [1, 3]);
  });
});

test("reachedLines: the reports of every process are put together, by file (#120)", () => {
  const dir = project({ "src/a.mjs": SRC, "src/b.mjs": "export const b = 1;\n", "c.mjs": "export const c = 1;\n" });
  const url = (f: string) => pathToFileURL(join(dir, f)).href;
  const never = SRC.indexOf("function never"), end = SRC.lastIndexOf("}") + 1;
  const reports = [
    { result: [{ url: url("src/a.mjs"), functions: [fn(range(0, SRC.length, 1)), fn(range(never, end, 0))] }, { url: "node:internal/x", functions: [fn(range(0, 9, 1))] }] },
    // A later report of the same process, after the counters were reset: only never() ran, by then.
    { result: [{ url: url("src/a.mjs") + "?v=2", functions: [fn(range(never, end, 1))] }] },
    { result: [{ url: url("src/b.mjs"), functions: [fn(range(0, 19, 0))] }, { url: url("other.mjs"), functions: [fn(range(0, 5, 1))] }] },
    {},
  ];
  assert.deepEqual(reachedLines(dir, ["src/a.mjs", "src/b.mjs", "c.mjs", "missing.mjs"], reports), { "src/a.mjs": [1, 2, 3, 4, 5, 6, 7] });
  assert.deepEqual(reachedLines(dir, ["src/a.mjs"], reports.slice(0, 1)), { "src/a.mjs": [1, 2, 3] });
  assert.deepEqual(reachedLines(dir, ["src/a.mjs"], []), {});
  assert.deepEqual(reachedLines(dir, [], reports), {});
});

test("unreachedCode: per file, the code lines no fast test runs (#120)", () => {
  const dir = project({ "a.js": "import x from 'x';\n// a comment\nconst a = 1;\n\nconst b = 2; // two\n/* block */\n * star\nexport { a };\nconst c = 3;\n", "b.js": "const z = 1;\n", "c.js": "const y = 1;\nconst w = 2;\n" });
  // a.js has three code lines (3, 5 and 9): imports, comments, re-exports and blank lines are not code.
  assert.deepEqual(unreachedCode(dir, ["a.js", "b.js", "c.js"], { "a.js": [1, 2, 3, 9], "b.js": [1] }), [{ file: "a.js", lines: 3, missed: 1 }, { file: "c.js", lines: 2, missed: 2 }]);
  assert.deepEqual(unreachedCode(dir, ["a.js"], { "a.js": [3, 5, 9] }), []);
  assert.deepEqual(unreachedCode(dir, ["b.js", "missing.js"], {}), [{ file: "b.js", lines: 1, missed: 1 }]);
  assert.deepEqual(unreachedLines([{ file: "a.js", lines: 3, missed: 1 }, { file: "c.js", lines: 2, missed: 2 }]), ["a.js: 1 of 3 code lines", "c.js: none of its 2 code lines"]);
});

test("listMutants with `reach`: bugs only in the named lines, or with `outside` only in the others (#120)", () => {
  const dir = project({ "a.js": "const a = 1 + 2;\nconst b = a === 3;\nconst c = b && true;\n", "b.js": "const z = 5 > 4;\n" });
  const all = listMutants(dir, ["a.js", "b.js"], 1000);
  const at = (ms: typeof all) => [...new Set(ms.map((m) => `${m.file}:${m.line}`))].sort();
  assert.deepEqual(at(all), ["a.js:1", "a.js:2", "a.js:3", "b.js:1"]);
  const inside = listMutants(dir, ["a.js", "b.js"], 1000, 1, [], { lines: { "a.js": [1, 3] } });
  assert.deepEqual(at(inside), ["a.js:1", "a.js:3"], "a file `reach` does not name has no line inside");
  const outside = listMutants(dir, ["a.js", "b.js"], 1000, 1, [], { lines: { "a.js": [1, 3] }, outside: true });
  assert.deepEqual(at(outside), ["a.js:2", "b.js:1"]);
  // The two lists share nothing and together are every bug.
  assert.equal(inside.length + outside.length, all.length);
  assert.deepEqual([...inside, ...outside].map((m) => `${m.file}:${m.line} ${m.name}`).sort(), all.map((m) => `${m.file}:${m.line} ${m.name}`).sort());
  assert.deepEqual(listMutants(dir, ["a.js"], 1000, 1, [], { lines: {} }), []);
  assert.deepEqual(at(listMutants(dir, ["a.js"], 1000, 1, [], { lines: {}, outside: true })), ["a.js:1", "a.js:2", "a.js:3"]);
  assert.deepEqual(at(listMutants(dir, ["a.js"], 1000, 1, [], { lines: { "a.js": [2] }, outside: false })), ["a.js:2"]);
  // The same seed and the same lines give the same list: a round on a kept reference plants the same bugs.
  assert.deepEqual(listMutants(dir, ["a.js", "b.js"], 3, 1, [], { lines: { "a.js": [1, 3] } }), inside.slice(0, 3));
});

describe("testcheckSettings: \"testcheck\" in factory/settings.json (#121)", () => {
  test("nothing written: 80% needed, 30% the floor, six slow bugs", () => {
    assert.deepEqual(TESTCHECK_DEFAULTS, { required: 80, acceptFloor: 30, slowBugs: 6 });
    assert.deepEqual(testcheckSettings(undefined), { required: 80, acceptFloor: 30, slowBugs: 6, faults: [] });
    assert.deepEqual(testcheckSettings({}), { required: 80, acceptFloor: 30, slowBugs: 6, faults: [] });
    assert.notEqual(testcheckSettings(undefined), TESTCHECK_DEFAULTS);
  });
  test("valid values are taken, at their limits too", () => {
    assert.deepEqual(testcheckSettings({ required: 70, acceptFloor: 50, slowBugs: 0 }), { required: 70, acceptFloor: 50, slowBugs: 0, faults: [] });
    assert.deepEqual(testcheckSettings({ required: 100, acceptFloor: 100, slowBugs: 24 }), { required: 100, acceptFloor: 100, slowBugs: 24, faults: [] });
    assert.deepEqual(testcheckSettings({ required: 1, acceptFloor: 0 }), { required: 1, acceptFloor: 0, slowBugs: 6, faults: [] });
    assert.deepEqual(testcheckSettings({ required: 90 }), { required: 90, acceptFloor: 30, slowBugs: 6, faults: [] });
    // A required rate under the default floor takes the floor down with it, without a fault.
    assert.deepEqual(testcheckSettings({ required: 20 }), { required: 20, acceptFloor: 20, slowBugs: 6, faults: [] });
  });
  test("a value that is not valid is named and its default is used", () => {
    for (const bad of [null, 5, "80", [80], true]) assert.deepEqual(testcheckSettings(bad), { required: 80, acceptFloor: 30, slowBugs: 6, faults: ['"testcheck" must be an object like { "required": 80, "acceptFloor": 30 }'] });
    for (const bad of [0, 101, 79.5, "80", null, -1]) assert.deepEqual(testcheckSettings({ required: bad, acceptFloor: 10 }), { required: 80, acceptFloor: 10, slowBugs: 6, faults: ['"testcheck.required" must be a whole number from 1 to 100; 80 is used'] }, String(bad));
    for (const bad of [-1, 101, 0.5, "30"]) assert.deepEqual(testcheckSettings({ acceptFloor: bad }).faults, ['"testcheck.acceptFloor" must be a whole number from 0 to 100; 30 is used'], String(bad));
    for (const bad of [-1, 25, 1.5]) assert.deepEqual(testcheckSettings({ slowBugs: bad }), { required: 80, acceptFloor: 30, slowBugs: 6, faults: ['"testcheck.slowBugs" must be a whole number from 0 to 24; 6 is used'] }, String(bad));
    assert.deepEqual(testcheckSettings({ required: 85, floor: 20, slow: 1 }), { required: 85, acceptFloor: 30, slowBugs: 6, faults: ['"testcheck" has an unknown key "floor" (known: required, acceptFloor, slowBugs)', '"testcheck" has an unknown key "slow" (known: required, acceptFloor, slowBugs)'] });
    // A floor above the required rate makes no sense: it is named, and the required rate is the floor.
    assert.deepEqual(testcheckSettings({ required: 60, acceptFloor: 70 }), { required: 60, acceptFloor: 60, slowBugs: 6, faults: ['"testcheck.acceptFloor" (70) must not be above "required" (60); 60 is used'] });
    assert.deepEqual(testcheckSettings({ acceptFloor: 81 }).faults, ['"testcheck.acceptFloor" (81) must not be above "required" (80); 80 is used']);
    assert.deepEqual(testcheckSettings({ acceptFloor: 80 }), { required: 80, acceptFloor: 80, slowBugs: 6, faults: [] });
    // A floor that is not valid, with a required rate under the default floor: one fault, not two.
    assert.deepEqual(testcheckSettings({ required: 20, acceptFloor: "x" }), { required: 20, acceptFloor: 20, slowBugs: 6, faults: ['"testcheck.acceptFloor" must be a whole number from 0 to 100; 30 is used'] });
  });
});

test("acceptRefusal: when a person may accept the rate of the last round (#121)", () => {
  const none = "no round of the test check has finished yet. Run /factory testcheck first";
  for (const tc of [null, undefined, {}, { state: "running mutants", mutants: 3, rate: 50 }, { interrupted: true, mutants: 0, rate: 0 }, { rate: 50 }]) assert.equal(acceptRefusal(tc as any, 30), none);
  assert.equal(acceptRefusal({ mutants: 0, killed: 0, rate: 0, failing: ["a.test.mjs: boom"] }, 30), "the reference failed a test in the last round, so no rate was measured. Fix the tests and run the check again");
  assert.equal(acceptRefusal({ mutants: 0, killed: 0, rate: 0, failing: [] }, 0), "no bug could be planted in the last round, so there is no rate to accept");
  assert.equal(acceptRefusal({ mutants: 10, rate: 90, ok: true }, 30), "the test check passed. Continue with /factory next");
  assert.equal(acceptRefusal({ mutants: 24, rate: 29, ok: false, failing: [] }, 30), 'the tests caught 29% of the planted bugs, and under 30% the result cannot be accepted ("testcheck.acceptFloor" in factory/settings.json). Sharpen the tests, or /factory next skip');
  assert.match(acceptRefusal({ mutants: 24, ok: false }, 1), /^the tests caught 0% of the planted bugs, and under 1% /);
  assert.equal(acceptRefusal({ mutants: 24, rate: 30, ok: false, failing: [] }, 30), "", "at the floor it can be accepted");
  assert.equal(acceptRefusal({ mutants: 24, rate: 42 }, 30), "");
  assert.equal(acceptRefusal({ mutants: 24, rate: 0 }, 0), "");
  assert.equal(acceptedLine({ rate: 42, mutants: 24, killed: 10, survivors: [], round: 2, note: "", user: "deniz", at: "2026-12-10T09:30:00.000Z" }), "test check: 42% of 24 planted bugs caught, accepted by deniz on 2026-12-10");
});

test("testcheckNote and slowLine: the two kinds are said apart, and what the person can do next (#120, #121)", () => {
  assert.equal(slowLine({ tests: 1, mutants: 6, killed: 4, survivors: [] }), "slow tests: caught 4 of 6 bugs planted in code the fast tests do not run");
  assert.equal(slowLine({ tests: 1, mutants: 0, killed: 0, survivors: [], note: "not run, because t.mjs did not pass on the reference" }), "slow tests: not run, because t.mjs did not pass on the reference");
  assert.equal(slowLine({ tests: 1, mutants: 2, killed: 1, survivors: [], note: "stopped after 2 of 6 bugs, at the limit of 10 minutes" }), "slow tests: caught 1 of 2 bugs planted in code the fast tests do not run (stopped after 2 of 6 bugs, at the limit of 10 minutes)");
  assert.equal(slowLine({ tests: 1, mutants: 0, killed: 0, survivors: [] }), "slow tests: caught 0 of 0 bugs planted in code the fast tests do not run");
  const red = { ok: false, rate: 42, mutants: 24, killed: 10, failing: [], survivors: ["js/cube.js:3 + → -"], reach: "coverage" as const, reference: { kept: false, round: 1 },
    slow: { tests: 1, mutants: 6, killed: 4, survivors: ["js/main.js:9 n → n+1"] }, unreached: [{ file: "js/main.js", lines: 240, missed: 212 }, { file: "js/hud.js", lines: 9, missed: 9 }] };
  assert.deepEqual(testcheckNote("new", null, red), { level: "warning", text: "factory: the test check did not pass (42% of 24 mutants caught; 80% needed):\n- a mutant survived: js/cube.js:3 + → -\n" +
    "Not counted in the rate: slow tests: caught 4 of 6 bugs planted in code the fast tests do not run.\n" +
    "Not checked by planted bugs: reached only by slow tests or by no test:\n- js/main.js: 212 of 240 code lines\n- js/hud.js: none of its 9 code lines\n" +
    "Strengthen the tests, accept 42% with /factory testcheck accept [note], or /factory next skip." });
  // Under the floor, or with another required rate, the note says so; the default floor is 30.
  assert.match(testcheckNote("new", null, { ...red, rate: 29 }).text, /\nStrengthen the tests, or \/factory next skip\.$/);
  assert.match(testcheckNote("new", null, { ...red, rate: 30 }).text, /accept 30% with/);
  assert.match(testcheckNote("new", null, { ...red, acceptFloor: 50 }).text, /\nStrengthen the tests, or \/factory next skip\.$/);
  assert.match(testcheckNote("new", null, { ...red, required: 90, acceptFloor: 42 }).text, /\(42% of 24 mutants caught; 90% needed\)[^]*accept 42% with/);
  // A round on the kept reference, and one where coverage saw nothing.
  const same = testcheckNote("new", null, { ok: true, rate: 100, mutants: 4, reference: { kept: true, round: 1 }, reach: "all", unreached: [] });
  assert.deepEqual(same, { level: "info", text: "factory: the test check passed: the reference passes every test, and the tests caught 100% of 4 mutants. Continue with /factory next.\n" +
    "Same reference as round 1: the same bugs were planted, so the rate compares with that round.\nNode's coverage saw no product file run by the fast tests, so bugs were planted in every file." });
  assert.doesNotMatch(testcheckNote("new", null, { ok: true, rate: 100, mutants: 4, reference: { kept: false, round: 2 }, reach: "coverage" }).text, /Same reference|coverage saw|Not counted|Not checked/);
});

test("#126 noPlantWhy: why no bug could be planted, from what the reference is made of", () => {
  assert.equal(noPlantWhy({ own: 0, html: ["index.html"], fetched: ["vendor/three.module.js"] }),
    "The reference has no .js file of its own: its code is in HTML (index.html), which the check does not change, and in fetched files (vendor/three.module.js), which are other people's code and are left out.");
  assert.equal(noPlantWhy({ own: 0, html: ["a.html", "b.html", "c.html", "d.html", "e.html", "f.html"], fetched: [] }), "The reference has no .js file of its own: its code is in HTML (a.html, b.html, c.html, d.html and 2 more), which the check does not change.");
  assert.equal(noPlantWhy({ own: 0, html: [], fetched: ["vendor/x.js"] }), "The reference has no .js file of its own: its code is in fetched files (vendor/x.js), which are other people's code and are left out.");
  assert.equal(noPlantWhy({ own: 0, html: [], fetched: [] }), "The reference has no .js file of its own, and bugs are planted only in JavaScript, TypeScript, Python, Go and Java files.");
  assert.equal(noPlantWhy({ own: 1, html: ["index.html"], fetched: [] }), "The fast tests run no line that the check could change in the reference's 1 script file.");
  assert.equal(noPlantWhy({ own: 3, html: [], fetched: [] }), "The fast tests run no line that the check could change in the reference's 3 script files.");
});

test("#126 testcheckNote: nothing planted is said with the reason and the three choices, never \"run it again\"", () => {
  const why = noPlantWhy({ own: 0, html: ["index.html"], fetched: [] });
  const n = testcheckNote("new", null, { ok: false, rate: 0, mutants: 0, failing: [], noPlant: why, reach: "all", skipped: ["big.js: larger than 1000 kB"] });
  assert.equal(n.level, "warning");
  assert.equal(n.text, `factory: the test check could plant no bug, so it says nothing about the tests. Every fast test passes on the reference. ${why} Running the same check again gives the same result. Your choices:\n`
    + `- ${NO_PLANT_CHOICES[0]}; then /factory testcheck\n- ${NO_PLANT_CHOICES[1]}: /factory testcheck new\n- ${NO_PLANT_CHOICES[2]}: /factory next skip\nNot read for bugs to plant:\n- big.js: larger than 1000 kB`);
  assert.doesNotMatch(n.text, /Strengthen the tests|planted in every file/);
  // A reference that fails a test is that case, whatever else the result carries.
  assert.match(testcheckNote("new", null, { ok: false, rate: 0, mutants: 0, failing: ["a.test.mjs: boom"], noPlant: why }).text, /^factory: the test check did not pass/);
  assert.match(testcheckNote("new", null, { ok: false, rate: 0, mutants: 0, noPlant: why }).text, /^factory: the test check could plant no bug/);
});

test("#126 htmlFiles lists the product's pages, as sourceFiles lists its scripts", () => {
  const dir = project({ "index.html": "", "pages/about.htm": "", "pages/deep/x.html": "", "a.js": "", "vendor/doc.html": "", "node_modules/p/readme.html": "", "notes.htmlx": "" });
  assert.deepEqual(htmlFiles(dir), ["index.html", "pages/about.htm", "pages/deep/x.html"]);
});
