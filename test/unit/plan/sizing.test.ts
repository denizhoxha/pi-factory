// Steps too big for the model (#199): the early stop, and what code checks about a split before a person sees it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHECK_MAX, GOAL_MAX, MAX_STAGES, MIN_STAGES, CUT_ENDS, referenceTooBig, tooBigLine, tooBigNote } from "../../../src/plan/sizing.ts";
import { STAGE_TEST_MAX, dropStageTests, stageTestDir, stageTestFaults, stageTestPath, writeStageTests } from "../../../src/plan/sizing.ts";
import { existsSync, readFileSync } from "node:fs";
import { PROGRESS_DEFAULTS, type Split, type Stage, applySplits, cleanStages, fileMarks, inForce, noProgress, noteStageFaults, noteStages, parseStages, progressLimits, readSplits, refusedBy, splitFile, splitHash, splitKey,
  stageFaults, stageSteps, watched, wroteAny } from "../../../src/plan/sizing.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "pf-sizing-"));
const STEP = { id: "solver", goal: "write the solver", files: ["src/solve.ts", "src/tables/"] };
const stage = (over: Partial<Stage> = {}): Stage => ({ id: "one", goal: "the skeleton", files: ["src/solve.ts"], check: "node scratch/one.mjs", ...over });
const TWO = [stage(), stage({ id: "two", goal: "the tables", files: ["src/tables/corner.ts", "src/solve.ts"], check: "node scratch/two.mjs" })];
const RULES = [{ id: "no-network", match: "\\bnpm\\s+install\\b", decision: "deny" }, { id: "ok", match: "^node ", decision: "allow" }, { id: "tool", tool: "x", decision: "deny" }, { id: "bad", match: "(", decision: "deny" }];

test("the limits come from the settings; false turns the check off, bad values keep the defaults", () => {
  assert.deepEqual(progressLimits(undefined), PROGRESS_DEFAULTS);
  assert.deepEqual(progressLimits({ turns: 5, tokens: 1000 }), { turns: 5, tokens: 1000 });
  assert.deepEqual(progressLimits({ turns: -1, tokens: "x" }), PROGRESS_DEFAULTS);
  assert.deepEqual(progressLimits("yes"), PROGRESS_DEFAULTS);
  assert.equal(progressLimits(false), null);
  // a stage of a split is not watched unless the person sets a limit for stages: a reasoning model probes long before it writes
  assert.equal(progressLimits(undefined, true), null);
  assert.equal(progressLimits({ turns: 5, tokens: 1000 }, true), null);
  assert.equal(progressLimits({ stages: "yes" }, true), null);
  assert.deepEqual(progressLimits({ stages: { turns: 60, tokens: 200000 } }, true), { turns: 60, tokens: 200000 });
  assert.deepEqual(progressLimits({ stages: { turns: 0 } }, true), PROGRESS_DEFAULTS);
  assert.equal(progressLimits(false, true), null);
  assert.deepEqual(progressLimits({ turns: 5, tokens: 1000, stages: { turns: 60, tokens: 200000 } }), { turns: 5, tokens: 1000 }, "a step keeps its own limit");
});

test("progress is a change on disk in one of the step's files: written, changed, removed, or a file in its folder", () => {
  const dir = tmp(); mkdirSync(join(dir, "src/tables/deep"), { recursive: true }); writeFileSync(join(dir, "src/old.ts"), "1"); writeFileSync(join(dir, "src/tables/deep/t.ts"), "t");
  const files = ["src/solve.ts", "src/old.ts", "src/tables/"]; const marks = fileMarks(dir, files);
  assert.equal(marks["src/solve.ts"], ""); assert.ok(marks["src/old.ts"]); assert.ok(marks["src/tables/"]);
  assert.equal(wroteAny(dir, marks), false);
  writeFileSync(join(dir, "scratch.txt"), "probe"); assert.equal(wroteAny(dir, marks), false, "a file outside the step is no progress");
  writeFileSync(join(dir, "src/tables/deep/t.ts"), "t2"); assert.equal(wroteAny(dir, marks), true, "a file in the step's folder changed");
  const again = fileMarks(dir, files); assert.equal(wroteAny(dir, again), false);
  writeFileSync(join(dir, "src/solve.ts"), "x"); assert.equal(wroteAny(dir, again), true, "a new file");
  rmSync(join(dir, "src/old.ts")); assert.equal(wroteAny(dir, fileMarks(dir, ["src/solve.ts"])), false); assert.equal(wroteAny(dir, { "src/old.ts": "was" }), true, "a removed file");
});

test("a first attempt is always watched, a rework only while a file of the step is missing", () => {
  assert.equal(watched(0, { a: "h" }), true);
  assert.equal(watched(1, { a: "h", b: "" }), true);
  assert.equal(watched(1, { a: "h" }), false);
});

test("the stop names what was reached and the limit", () => {
  const l = { turns: 12, tokens: 40_000 };
  assert.equal(noProgress(l, 11, 39_999, ["a"]), "");
  assert.equal(noProgress(l, 12, 100, ["a.js", "b.js"]), "after 12 turns it had written none of its step's files (a.js, b.js); the limit is 12 turns or 40k tokens");
  assert.equal(noProgress({ turns: 12, tokens: 1500 }, 3, 1600, ["a"]), "after 1600 output tokens it had written none of its step's files (a); the limit is 12 turns or 1500 tokens");
  assert.match(noProgress(l, 3, 233_000, ["a"]), /^after 233k output tokens/);
});

test("the stages are read from the last JSON block of the answer", () => {
  assert.deepEqual(parseStages('First idea:\n```json\n{"stages": [1]}\n```\nBetter:\n```json\n{"stages": [2]}\n```'), { stages: [2], fault: "" });
  assert.deepEqual(parseStages('```\n{"stages": []}\n```'), { stages: [], fault: "" });
  assert.deepEqual(parseStages('I think\n{ "stages": [{"id": "a"}] }'), { stages: [{ id: "a" }], fault: "" });
  assert.deepEqual(parseStages('```json\n{"steps": []}\n```\n```json\nnot json\n```').stages, null);
  assert.match(parseStages("").fault, /no JSON block/);
  assert.match(parseStages(undefined as any).fault, /no JSON block/);
});

test("a split is refused unless it only changes the order and size of the work", () => {
  assert.deepEqual(stageFaults(TWO, STEP, RULES), []);
  assert.deepEqual(stageFaults({}, STEP), ['"stages" must be a list']);
  const one = stageFaults([stage({ files: ["src/solve.ts", "src/tables/x.ts"] })], STEP);
  assert.deepEqual(one, ["a split has 2 to 6 stages, this one has 1"]);
  assert.match(stageFaults(Array.from({ length: 7 }, (_, i) => stage({ id: `s${i}` })), STEP)[0], /this one has 7/);
  const bad = stageFaults([null, { id: "Bad Id", goal: "", files: [], check: "" }, stage(), stage({ files: ["src/solve.ts", "other.ts"], check: "npm install x" }), stage({ id: "nl", check: "a\nb" }), stage({ id: "nofiles", files: [1] as any }), stage({ id: "nogoal", goal: "x".repeat(1201) })], { id: "solver", files: ["src/solve.ts", "src/b.ts"] }, RULES);
  assert.deepEqual(bad, [
    "a split has 2 to 6 stages, this one has 7",
    'stage 1: "id" must be a short name of lower-case letters, digits and "-"', 'stage 1: "goal" must say what this stage builds', 'stage 1: "files" must list the files this stage writes',
    'stage 1: "check" must be one command line (at most 400 characters) that fails now and passes when the stage is done',
    'Bad Id: "id" must be a short name of lower-case letters, digits and "-"', 'Bad Id: "goal" must say what this stage builds', 'Bad Id: "files" must list the files this stage writes',
    'Bad Id: "check" must be one command line (at most 400 characters) that fails now and passes when the stage is done',
    "one: another stage has the same id",
    "one: other.ts is not a file of step solver (src/solve.ts, src/b.ts); a split may not widen what is written",
    'one: its check is refused by the plan\'s rule "no-network"; use a command a worker may run',
    'nl: "check" must be one command line (at most 400 characters) that fails now and passes when the stage is done',
    'nofiles: "files" must list the files this stage writes',
    'nogoal: "goal" has 1201 characters; say in at most 1200 what this stage builds',
    "no stage writes src/b.ts, a file of step solver",
  ]);
});

test("#265 a goal of a few sentences is no reason to throw a split away, and the split prompt names every length the harness holds", () => {
  // sphinx-doc__sphinx-11510 in the run mini-triage1: a goal of 415 characters was refused twice, and the split with it.
  assert.deepEqual(stageFaults([stage({ goal: "x".repeat(415) }), stage({ id: "two", goal: ` ${"y".repeat(GOAL_MAX)}\n`, check: ` ${"c".repeat(CHECK_MAX)} ` })], STEP, RULES), []);
  assert.deepEqual(stageFaults([stage(), stage({ id: "two", check: "c".repeat(CHECK_MAX + 1) })], STEP, RULES),
    ['two: "check" has 401 characters; it must be one command line of at most 400. Put what does not fit into the stage\'s "test" file and run that']);
  const raw = readFileSync(join(import.meta.dirname, "../../../stages/split.md"), "utf8");
  assert.match(raw, /`goal`: [^\n]*at most \{goalMax\} characters/); assert.match(raw, /`check`: one command line of at most \{checkMax\} characters/);
  assert.match(raw, new RegExp(`${MIN_STAGES} to ${MAX_STAGES} stages`), "and the number of stages");
});

test("a check is judged like a worker's command: the first rule that matches a form of it decides", () => {
  assert.equal(refusedBy("timeout 5 npm install left-pad", RULES), "no-network");
  assert.equal(refusedBy("node x.mjs && npm install y", RULES), "no-network");
  assert.equal(refusedBy("node x.mjs", RULES), "");
  assert.equal(refusedBy("curl x", [{ match: "curl", decision: "deny" }]), "curl");
  assert.equal(refusedBy("anything", []), "");
});

test("the stages become a chain named after the step; what waited for the step waits for its last stage", () => {
  assert.deepEqual(stageSteps({ id: "solver", needs: ["moves"] }, TWO).map((s) => [s.id, s.needs, s.of, s.check]),
    [["solver.one", ["moves"], "solver", "node scratch/one.mjs"], ["solver.two", ["solver.one"], "solver", "node scratch/two.mjs"]]);
  assert.equal(stageSteps({ id: "solver" }, TWO)[0].needs, undefined);
  const plan = { rules: RULES, milestones: [{ id: "M1", steps: [{ id: "moves", goal: "m", files: ["src/moves.ts"] }] }, { id: "M4", steps: [{ ...STEP, needs: ["x"] }, { id: "page", goal: "p", files: ["ui.ts"], needs: ["solver", "other"] }, { id: "free", goal: "f", files: ["f.ts"] }] }] };
  const split: Split = { schema: 1, milestone: "M4", step: STEP, source: "too-big", why: "w", stages: TWO, at: "t" };
  const approved = { [splitKey("M4", "solver")]: splitHash(split) };
  assert.equal(inForce(split, plan, approved), true);
  const out = applySplits(plan, [split], approved);
  assert.deepEqual(out.milestones[1].steps!.map((s: any) => [s.id, s.needs]), [["solver.one", ["x"]], ["solver.two", ["solver.one"]], ["page", ["solver.two", "other"]], ["free", undefined]]);
  assert.equal(out.milestones[0], plan.milestones[0], "other milestones are untouched"); assert.equal(plan.milestones[1].steps!.length, 3, "the plan given is not changed");
  // Not approved, approved for other stages, the step's files changed, the step gone, or stages the checks refuse now: the plan stays as it is.
  assert.equal(applySplits(plan, [split], undefined), plan);
  assert.equal(applySplits(plan, [split], { "M4.solver": "other" }), plan);
  assert.equal(applySplits(plan, [{ ...split, stages: [TWO[0], { ...TWO[1], goal: "changed" }] }], approved), plan);
  const moved = { ...plan, milestones: [plan.milestones[0], { id: "M4", steps: [{ ...STEP, files: ["src/solve.ts"] }] }] };
  assert.equal(inForce(split, moved, approved), false);
  assert.equal(inForce(split, { milestones: [{ id: "M4", steps: [] }] }, approved), false);
  assert.equal(inForce(split, {}, approved), false);
  const strict = { ...plan, rules: [{ id: "no-node", match: "^node ", decision: "deny" }] };
  assert.equal(inForce(split, strict, approved), false);
  assert.equal(inForce(split, { milestones: plan.milestones }, approved), true, "a plan without rules");
});

test("a split step that needs another split step waits for that one's last stage (#270)", () => {
  const page = { id: "page", goal: "p", files: ["ui.ts", "ui2.ts"], needs: ["solver"] };
  const plan = { milestones: [{ id: "M4", steps: [STEP, page] }] };
  const stages = [stage({ id: "a", files: ["ui.ts"] }), stage({ id: "b", files: ["ui2.ts"] })];
  const splits: Split[] = [{ schema: 1, milestone: "M4", step: STEP, source: "too-big", why: "w", stages: TWO, at: "t" }, { schema: 1, milestone: "M4", step: page, source: "too-big", why: "w", stages, at: "t" }];
  const approved = Object.fromEntries(splits.map((s) => [splitKey("M4", s.step.id), splitHash(s)]));
  assert.deepEqual(applySplits(plan, splits, approved).milestones[0].steps!.map((s: any) => [s.id, s.needs]),
    [["solver.one", undefined], ["solver.two", ["solver.one"]], ["page.a", ["solver.two"]], ["page.b", ["page.a"]]]);
});

test("only the four keys of a stage are kept, and the files of a project's splits are read", () => {
  assert.deepEqual(cleanStages([{ id: "a", goal: " g ", files: ["f"], check: " c ", extra: 1 }]), [{ id: "a", goal: "g", files: ["f"], check: "c" }]);
  const dir = tmp(); assert.deepEqual(readSplits(dir), []);
  assert.equal(splitFile("M4", "solver/x"), "factory/splits/M4.solver-x.json");
  mkdirSync(join(dir, "factory/splits"), { recursive: true });
  const split: Split = { schema: 1, milestone: "M4", step: STEP, source: "approach", why: "w", stages: TWO, at: "t" };
  writeFileSync(join(dir, splitFile("M4", "solver")), JSON.stringify(split)); writeFileSync(join(dir, "factory/splits/broken.json"), "{"); writeFileSync(join(dir, "factory/splits/other.json"), '{"schema": 2}'); writeFileSync(join(dir, "factory/splits/readme.txt"), "x");
  assert.deepEqual(readSplits(dir), [split]);
});

test("an approach note may name stages; they are checked like a split and left out of the note's other checks", () => {
  const note = "## Method\n- two phases\n## Stages\n- skeleton | the solve function with an empty plan | files: src/solve.ts | check: node scratch/one.mjs\n\n- `tables` | corner tables | files: `src/tables/corner.ts`, src/solve.ts | check: `node scratch/two.mjs | grep ok`\n## Risks\n- none";
  const n = noteStages(note);
  assert.equal(n.rest, "## Method\n- two phases\n## Risks\n- none"); assert.deepEqual(n.faults, []);
  assert.deepEqual(n.stages, [{ id: "skeleton", goal: "the solve function with an empty plan", files: ["src/solve.ts"], check: "node scratch/one.mjs" }, { id: "tables", goal: "corner tables", files: ["src/tables/corner.ts", "src/solve.ts"], check: "node scratch/two.mjs | grep ok" }]);
  assert.deepEqual(noteStages("## Method\n- x"), { rest: "## Method\n- x", stages: null, faults: [] });
  const m = { id: "M4", steps: [STEP] };
  assert.deepEqual(noteStageFaults(note, m, RULES), []);
  assert.deepEqual(noteStageFaults("## Method\n- x", m), []);
  assert.deepEqual(noteStageFaults(note, { id: "M4", steps: [STEP, { id: "b", files: ["b"] }] }), ['"## Stages" can only replace a milestone\'s single step; M4 has 2 steps. Remove the section']);
  assert.match(noteStageFaults(note, { id: "M4" })[0], /M4 has 0 steps/);
  assert.deepEqual(noteStageFaults(note, { id: "M4", steps: [{ id: "solver.skeleton", files: ["src/solve.ts"], of: "solver" }, { id: "solver.tables", files: ["src/solve.ts"], of: "solver" }] }), [], "after the approval the stages are the steps");
  assert.deepEqual(noteStageFaults("## Stages\n- just words\n- a | b | files: src/solve.ts | check: x", m), ['a line under "## Stages" is not in the form `- <id> | <what this stage builds> | files: <a, b> | check: <one command>`: - just words']);
  assert.deepEqual(noteStageFaults("## Stages\n- a | b | files: src/solve.ts | check: x\n", m), ['"## Stages": a split has 2 to 6 stages, this one has 1']);
});

test("#199 point 5: a stage's test file is checked by code: a bare name, some code, and a check that runs it", () => {
  const P = "factory/splits/M4.solver/two.test.mjs";
  assert.equal(stageTestDir("M4", "solver"), "factory/splits/M4.solver"); assert.equal(stageTestPath("M4", "solver", "two.test.mjs"), P);
  assert.equal(stageTestDir("M 4", "a/b"), "factory/splits/M-4.a-b", "the folder is named like the split's record");
  const ok = { file: "two.test.mjs", code: "process.exit(1)" };
  assert.deepEqual(stageTestFaults(ok, "two", `node ${P}`, "M4", "solver"), []);
  assert.deepEqual(stageTestFaults(ok, "two", "node scratch/two.mjs", "M4", "solver"), [`two: its check does not run its test file; the check must name ${P}`]);
  assert.deepEqual(stageTestFaults(ok, "two", `node ${P}`, "", "solver"), ["two: a stage of an approach note cannot carry a test file"]);
  for (const file of ["../x.mjs", "a/b.mjs", "", ".hidden", "x.json", 7, "x".repeat(70)]) assert.match(stageTestFaults({ file, code: "x" }, "two", "c", "M4", "solver")[0], /"test\.file" must be a bare file name/, String(file));
  for (const code of ["", "  ", 5, "x".repeat(STAGE_TEST_MAX + 1)]) assert.match(stageTestFaults({ file: "t.mjs", code }, "two", "c", "M4", "solver")[0], /"test\.code" must be the test's code, at most 12000 characters/);
  assert.equal(stageTestFaults("no", "two", "c", "M4", "solver").length, 2);
  assert.equal(stageTestFaults(null, "two", "c", "M4", "solver").length, 2);
  // inside a split: the faults of the test join the stage's, and two stages may not share a file
  const withTest = (id: string, file: string) => stage({ id, check: `node factory/splits/M4.solver/${file}`, test: { file, code: "process.exit(1)" } });
  assert.deepEqual(stageFaults([withTest("one", "one.test.mjs"), stage({ id: "two", files: ["src/tables/corner.ts"] })], STEP, [], "M4"), []);
  assert.deepEqual(stageFaults([withTest("one", "t.mjs"), { ...withTest("two", "t.mjs"), files: ["src/tables/corner.ts"] }], STEP, [], "M4"), ["two stages name the same test file; each stage's test has its own file"]);
  assert.deepEqual(stageFaults([{ ...withTest("one", "t.mjs"), check: 7 }, stage({ id: "two", files: ["src/tables/corner.ts"] })], STEP, [], "M4").filter((x) => /test file/.test(x)),
    ["one: its check does not run its test file; the check must name factory/splits/M4.solver/t.mjs"]);
  assert.deepEqual(stageFaults([null, withTest("one", "t.mjs")], STEP, [], "M4").filter((x) => /same test file/.test(x)), [], "a stage that is no object names no file");
  assert.deepEqual(cleanStages([{ ...withTest("one", "t.mjs"), extra: 1 }])[0].test, { file: "t.mjs", code: "process.exit(1)" });
  assert.equal(cleanStages([stage()])[0].test, undefined);
});

test("#199 point 5: the harness writes the tests of a split, takes a refused proposal's away, and the approval covers the test", () => {
  const dir = tmp();
  const stages: Stage[] = [stage(), stage({ id: "two", test: { file: "two.test.mjs", code: "process.exit(1)" } }), stage({ id: "three", test: { file: "three.test.mjs", code: "ok\n" } })];
  assert.deepEqual(writeStageTests(dir, "M4", "solver", stages), ["factory/splits/M4.solver/two.test.mjs", "factory/splits/M4.solver/three.test.mjs"]);
  assert.equal(readFileSync(join(dir, "factory/splits/M4.solver/two.test.mjs"), "utf8"), "process.exit(1)\n");
  assert.equal(readFileSync(join(dir, "factory/splits/M4.solver/three.test.mjs"), "utf8"), "ok\n");
  dropStageTests(dir, "M4", "solver"); assert.equal(existsSync(join(dir, "factory/splits/M4.solver")), false);
  dropStageTests(dir, "M4", "solver");
  const base = { milestone: "M4", step: STEP, stages: TWO };
  const tested = { ...base, stages: [TWO[0], { ...TWO[1], test: { file: "t.mjs", code: "a" } }] };
  assert.notEqual(splitHash(base), splitHash(tested), "adding a test changes what is approved");
  assert.notEqual(splitHash(tested), splitHash({ ...base, stages: [TWO[0], { ...TWO[1], test: { file: "t.mjs", code: "b" } }] }), "so does changing its code");
  rmSync(dir, { recursive: true, force: true });
});

test("#199 point 7: a reference session that was stopped at a limit is the early warning; one that ended otherwise is not", () => {
  const r = { end: "timeout", why: "it reached its time limit of 20 min", turns: 55, tokensOut: 233_000, ms: 20 * 60_000 };
  assert.deepEqual(CUT_ENDS, ["timeout", "guard", "budget"]);
  assert.equal(referenceTooBig(r), "it reached its time limit of 20 min, after 55 turns, 233k output tokens and 20 min");
  assert.equal(referenceTooBig({ ...r, end: "guard", why: "", turns: 1, tokensOut: 900, ms: 10 }), "it was stopped at a limit, after 1 turn, 900 output tokens and 1 min");
  assert.match(referenceTooBig({ ...r, end: "budget" }), /^it reached/);
  for (const end of ["self", "stopped", "model-error", "exit"]) assert.equal(referenceTooBig({ ...r, end }), "", end);
  assert.equal(tooBigNote("x"), "Early warning about size: the reference worker did not finish in one session (x). The build will meet the same work, so plan it in small milestones and steps; the plan stage is told this.");
  assert.equal(tooBigLine("x", "new"), "- the whole product in one session (the test check's reference): too big (x)");
  assert.equal(tooBigLine("x", "change"), "- the whole change in one session (the test check's reference): too big (x)");
});
