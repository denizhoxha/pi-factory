// Every path is a flow (#269): the fix and the light path are flows that say who may enter them, what they may use and where
// a task that is more than the path goes. These are attack tests on the rules a path flow must keep, whoever writes it.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PROFILES, RESOLVED, byNote, flowBrief, flowFor, looser, onProject, pathFlows, pathHere, pathOf, pathsAbove, profileOf, readFlow, resolveFlow, validateFlow, type Flow } from "../../../src/flow/flow.ts";
import * as brownfield from "../../../src/project/brownfield.ts";
import * as planning from "../../../src/planning/planning.ts";
import { ACTIONS, CHECKS, checkStage, stageAfter } from "../../../src/planning/planning.ts";
import { REPO, fakeExec, project, read } from "../../helpers.ts";

const v = (f: Flow) => validateFlow(f, Object.keys(CHECKS), () => true);
const fix = () => resolveFlow(readFlow("fix@1.0.0")); const light = () => resolveFlow(readFlow("light@1.0.0"));
const edit = (f: Flow, id: string, change: any): Flow => ({ ...f, stages: f.stages.map((s) => (s.id === id ? { ...s, ...change } : s)) });
const without = (f: Flow, id: string): Flow => ({ ...f, stages: f.stages.filter((s) => s.id !== id) });

describe("the shipped paths", () => {
  test("the shorter paths are flows that say who may enter them, smallest first; the full path has no entry of its own", () => {
    assert.deepEqual(pathFlows().map((f) => [f.id, f.profile, f.mode, f.entry!.kinds, f.entry!.requires, f.exits]), [
      ["fix", "fix", "change", ["defect"], ["product-files", "own-tests"], { bigger: "light" }],
      ["light", "light", undefined, ["change", "defect"], ["product-files", "factory-built"], { bigger: "full" }],
      ["light-change", "light", "change", ["change", "defect"], ["product-files", "own-tests"], { bigger: "full" }]]);
    assert.deepEqual([...PROFILES], ["fix", "light", "full"]);
    assert.deepEqual([profileOf(flowFor("new")), profileOf(flowFor("change")), profileOf(null), profileOf({ profile: "odd" as any })], ["full", "full", "full", "full"]);
  });
  test("the path a project is on is what its locked flow says; before any planning it is the full one", () => {
    assert.equal(pathOf(project()), "full");
    assert.equal(pathOf(project({ [RESOLVED]: JSON.stringify(fix()) })), "fix");
    assert.equal(pathOf(project({ [RESOLVED]: JSON.stringify(flowFor("new")) })), "full");
    assert.equal(pathOf(project({ [RESOLVED]: "{ not json" })), "full");
  });
  test("what a path's prompt is told is the prompt as shipped: a path flow adds no brief of its own", () => {
    const text = readFileSync(join(REPO, "stages/bugfix.md"), "utf8");
    assert.equal(flowBrief(text, fix(), "fix"), text);
  });
  test("the old ways in are gone: no check, starter or mark of a path outside its flow", () => {
    for (const name of ["checkFix", "FIX_MAX_FILES", "FIX_MAX_LINES", "FIX_MAX_ASSERTS"]) assert.equal(name in brownfield, false, name);
    assert.equal("checkLight" in planning, false);
    const index = readFileSync(join(REPO, "src/index.ts"), "utf8");
    for (const name of ["startFix", "startLight", "writeFixPlan", "toFullPath"]) assert.equal(new RegExp(`\\b${name}\\b`).test(index), false, name);
  });
});

describe("the rules a path flow keeps", () => {
  test("a fix path without its stages, its checks or a person to approve is refused, each with its rule", () => {
    assert.deepEqual(v(without(fix(), "fix")), ['R2: this flow has no "fix" stage, so nothing says what the bug is, and no test reproduces it']);
    assert.deepEqual(v(without(fix(), "plan")), ['R1: this flow has no "plan" stage, so nothing says which files are approved and locked']);
    assert.deepEqual(v(without(fix(), "approve")), ['R8: this flow has no "approve" stage, so nobody would approve before the build']);
    assert.deepEqual(v(edit(fix(), "approve", { kind: "agent" })), ['R8: "approve" must be a human stage, not agent: only a person approves']);
    assert.deepEqual(v(edit(fix(), "fix", { checks: ["note", "size", "tests-red", "nearby-green"] })), ['R2: the "fix" stage needs the check note + new-tests; without it the bug could go without the one test that reproduces it']);
    for (const gone of ["tests-red", "nearby-green", "size"])
      assert.deepEqual(v(edit(fix(), "fix", { checks: fix().stages[0].checks.filter((c) => c !== gone) })), ['R3: the "fix" stage needs the check tests-red + nearby-green + size; without it the test could pass before the fix, the tests nearby could be red already, or the task could be more than a fix with no test check to make up for it'], gone);
    assert.deepEqual(v(edit(fix(), "plan", { checks: [] })), ['R1: the "plan" stage needs the check plan-valid; without it a plan could leave files out of what is approved and locked']);
    const [note, plan, approve] = fix().stages;
    assert.deepEqual(v({ ...fix(), stages: [plan, note, approve] }), ["R8: the stages fix, plan, approve must come in that order"]);
  });
  test("a light path without its stage, its checks or its approval is refused", () => {
    assert.deepEqual(v(without(light(), "light")), ['R1: this flow has no "light" stage, so nothing says which files are approved and locked', "R1: a stage of this flow needs the check plan-valid; without it a plan could leave files out of what is approved and locked"]);
    assert.deepEqual(v(edit(light(), "light", { checks: ["plan-valid", "light-plan"] })), ['R3: the "light" stage needs the check light-gate-red or tests-red + nearby-green + size; without it the gate could pass before anything is built']);
    assert.deepEqual(v(edit(light(), "light", { checks: ["plan-valid", "light-gate-red"] })), ['R2: the "light" stage needs the check light-plan or note + new-tests; without it the change could be more than one milestone and a few files, with no test check to make up for it']);
    assert.deepEqual(v(edit(light(), "light", { checks: ["light-plan", "light-gate-red"] })), ["R1: a stage of this flow needs the check plan-valid; without it a plan could leave files out of what is approved and locked"]);
    // #278: a light change to an existing project is a light path whose plan code writes from a note, held by the note's checks.
    const lc = pathFlows().find((f) => f.id === "light-change")!;
    assert.deepEqual(v(lc), []);
    assert.deepEqual(v(edit(lc, "light", { checks: ["note", "size", "tests-red", "nearby-green"] })), ['R2: the "light" stage needs the check light-plan or note + new-tests; without it the change could be more than one milestone and a few files, with no test check to make up for it']);
    assert.deepEqual(v(edit(lc, "plan", { checks: [] })), ["R1: a stage of this flow needs the check plan-valid; without it a plan could leave files out of what is approved and locked"]);
  });
  test("a shorter path names a bigger path to go to, and a task only goes up", () => {
    const { exits: _, ...none } = fix();
    assert.deepEqual(v(none), ['R3: a fix path needs "exits": { "bigger": "<path>" }, so a task that is more than the path goes up to a bigger one']);
    assert.deepEqual(v({ ...fix(), exits: { bigger: "light" } }), [], "a fix may go up to light: the flow file is all it takes");
    assert.deepEqual(v({ ...fix(), exits: { bigger: "fix" } }), ["R3: exits.bigger names the fix path; from a fix path a task only goes up, to light or full"]);
    assert.deepEqual(v({ ...light(), exits: { bigger: "fix" } }), ["R3: exits.bigger names the fix path; from a light path a task only goes up, to full"]);
    assert.deepEqual(v({ ...flowFor("new"), exits: { bigger: "full" } }), ["R3: exits.bigger names the full path; from a full path a task only goes up, and there is no bigger path than the full one"]);
    assert.deepEqual(v({ ...fix(), exits: { bigger: "huge" as any } }), ['shape: exits.bigger names the path "huge" is not known; it is one of fix, light, full']);
  });
  test("words the engine does not know, and limits that are not whole numbers, are named", () => {
    const odd: any = { ...fix(), profile: "tiny", mode: "both", entry: { kinds: ["defect", "wish"], requires: ["own-tests", "a-pony"], about: 7 },
      limits: { files: 0, noteLines: 1.5, assertTests: -1, attempts: "2", runTokens: 0, checker: "no", budget: { minutes: 0, turns: 1, tokens: "x", maxOverruns: 0 } } };
    assert.deepEqual(v(odd).filter((f) => f.startsWith("shape: ")).map((f) => f.slice(7)), [
      'the profile "tiny" is not known; it is one of fix, light, full', 'the mode "both" is not known; it is one of new, change',
      'entry.kinds names the kind "wish" is not known; it is one of defect, change, product', 'entry.requires names "a-pony" is not known; it is one of product-files, own-tests, factory-built',
      "entry.about must be a line of text: what triage is told about this path",
      "limits.files must be a whole number of at least 1", "limits.noteLines must be a whole number of at least 1", "limits.assertTests must be a whole number of at least 0",
      "limits.attempts must be a whole number of at least 1", "limits.runTokens must be a whole number of at least 1",
      "limits.budget.minutes must be a whole number of at least 1", "limits.budget.tokens must be a whole number of at least 1", "limits.checker must be true or false"]);
  });
  test("an engine stage names an action the engine has, and no other stage names one", () => {
    assert.deepEqual(Object.keys(ACTIONS), ["note-plan"]);
    assert.match(v(edit(fix(), "plan", { action: "magic" })).join("\n"), /shape: stage "plan"[^\n]*"magic"/);
    assert.match(v(edit(fix(), "plan", { action: undefined })).join("\n"), /shape: stage "plan"[^\n]*action/);
    assert.match(v(edit(fix(), "fix", { action: "note-plan" })).join("\n"), /shape: stage "fix"[^\n]*action/);
  });
});

describe("a flow that extends a path", () => {
  const load = (ref: string) => readFlow(ref);
  const child = (over: any) => resolveFlow({ id: "acme-fix", version: "1.0.0", title: "Acme fix", extends: "fix@1.0.0", stages: [], ...over }, load);
  test("it is the same path: profile, mode, entry and exits are the parent's, and its limits are the parent's unless it sets a stricter one", () => {
    const f = child({ limits: { files: 2, budget: { minutes: 10 } }, stages: [{ id: "fix", checks: [{ run: "true", about: "ours" }] }] });
    assert.deepEqual([f.profile, f.mode, f.entry, f.exits], [fix().profile, fix().mode, fix().entry, fix().exits]);
    assert.deepEqual(f.limits, { ...fix().limits, files: 2, budget: { ...fix().limits!.budget, minutes: 10 } });
    assert.deepEqual(v(f), [], "a check added to the fix stage is welcome");
    assert.equal(f.stages[0].checks.length, fix().stages[0].checks.length + 1);
  });
  test("a looser limit, or a path that is no longer the parent's, is refused where it is written", () => {
    const f = child({ profile: "full", mode: "new", entry: { kinds: ["change"] }, exits: { bigger: "full" }, limits: { files: 9, noteLines: 61, checker: false, budget: { tokens: 30001, turns: 30 } } });
    assert.deepEqual(v(f).filter((x) => x.startsWith("shape: ")).map((x) => x.slice(7)), [
      ...["profile", "mode", "entry", "exits"].map((k) => `"${k}" belongs to the flow this one extends (fix); a flow that extends another cannot change it`),
      "limits.files is 9, above the 4 of the flow this one extends; a flow that extends another may make a limit stricter, never looser",
      "limits.noteLines is 61, above the 60 of the flow this one extends; a flow that extends another may make a limit stricter, never looser",
      "limits.budget.tokens is 30001, above the 30000 of the flow this one extends; a flow that extends another may make a limit stricter, never looser"]);
    assert.equal(f.profile, "fix", "and the path stays the parent's");
    // A flow that extends a full flow cannot make itself a shorter path either.
    assert.match(v(resolveFlow({ id: "sly", version: "1.0.0", title: "Sly", extends: "standard@1.0.0", profile: "light", stages: [] }, load)).join("\n"), /"profile" belongs to the flow this one extends \(standard\)/);
  });
  test("looser: numbers above the parent's and a checker switched off; what the parent leaves open is the child's", () => {
    assert.deepEqual(looser({ files: 4, checker: true }, { files: 4, attempts: 9, checker: true }), []);
    assert.deepEqual(looser(undefined, { files: 99 }), []); assert.deepEqual(looser({ files: 4 }, undefined), []);
    assert.deepEqual(looser({ checker: true }, { checker: false }), ["limits.checker is switched off, and the flow this one extends has it on; a flow that extends another may make a limit stricter, never looser"]);
    assert.deepEqual(looser({ checker: false }, { checker: true }), []);
  });
});

describe("a shorter path in a project planned with a flow (#95)", () => {
  const acme: Flow = { ...flowFor("new"), id: "acme", hooks: { beforeCommit: [{ run: "lint" }] }, pipeline: { add: [{ id: "licence", title: "Licence", kind: "command", run: "true" }, { id: "review", title: "Ours", kind: "command", run: "true" }] as any }, signoffs: [{ id: "qa", title: "QA", when: "run" }] as any };
  test("the project's build stages, hooks and sign-offs still run, and the project's form of a stage wins", () => {
    const on = onProject(fix(), acme);
    assert.deepEqual([on.id, on.profile, on.under!.id, on.hooks!.beforeCommit, on.signoffs!.map((s) => s.id)], ["fix", "fix", "acme", [{ run: "lint" }], ["qa"]]);
    assert.deepEqual(on.pipeline!.add!.map((s: any) => [s.id, s.title]), [["licence", "Licence"], ["review", "Ours"]]);
    assert.deepEqual(on.stages, fix().stages, "planning is the path's own");
  });
  test("the next path taken finds the project's flow again; a project never planned in full has none to keep", () => {
    const again = onProject(light(), onProject(fix(), acme));
    assert.deepEqual([again.id, again.under!.id, again.pipeline!.add!.map((s: any) => s.id)], ["light", "acme", ["licence", "review"]]);
    assert.deepEqual(onProject(fix(), null), fix());
    assert.deepEqual(onProject(light(), fix()), light(), "a path taken after a path alone keeps nothing of it");
  });
});

describe("the one stage runner", () => {
  const NOTE = "# Fix\n## Bug\ngreet(\"\") returns \"Hello, !\".\n## Cause\nNo default.\n## Files\n- `src/greet.mjs`: default name\n## Must not change\nOther greetings.\n## Nearby tests\n`node --test test/greet.test.mjs`\n## New dependencies\nNone.\n## Open decisions\nNone.\n";
  const files = { [RESOLVED]: JSON.stringify(fix()), "factory/planning.json": '{"mode":"change"}', "factory/plan.json": JSON.stringify({ git: false }), "factory/CONTRACT.md": NOTE,
    "factory/tests.json": '{"run":"node --test {file}","acceptance":["test/greet-empty.test.mjs"]}', "test/greet-empty.test.mjs": "x", "test/greet.test.mjs": "x", "src/greet.mjs": "x" };
  const ok = fakeExec({ "greet-empty": { code: 1, out: "AssertionError" }, "test/greet.test.mjs": { code: 0, out: "ok" } });
  test("the stage after a stage is the next one somebody works on or accepts: the engine's own stages are passed over", () => {
    assert.deepEqual([stageAfter(fix(), "fix").id, stageAfter(light(), "light").id, stageAfter(fix(), "approve").id, stageAfter(flowFor("new"), "contract").id], ["approve", "approve", "approve", "design"]);
    assert.equal(stageAfter({ stages: [...fix().stages.slice(0, 2)] }, "fix").id, "plan", "with nothing else after it, the engine's stage is where it ends");
  });
  test("the engine's stage runs with the stage before it: code writes the plan of a fix, and the plan's check counts as that stage's", async () => {
    const dir = project(files);
    const found = await checkStage(dir, "fix", ok);
    const plan = JSON.parse(read(dir, "factory/plan.json"));
    assert.deepEqual([plan.milestones.length, plan.milestones[0].steps[0].files, plan.baseline], [1, ["src/greet.mjs"], { run: "node --test test/greet.test.mjs" }]);
    assert.ok(found.every((f) => !/CONTRACT\.md|tests\.json|fails|passes/.test(f)), `only what the plan check says of the written plan may be left: ${found.join(" | ")}`);
    assert.deepEqual(found, await checkStage(dir, "plan", ok), "and it is the plan check's own list");
  });
  test("while the note has problems the plan's check stays silent; without a note the engine writes nothing", async () => {
    const dir = project({ ...files, "factory/CONTRACT.md": NOTE.replace("## Cause\nNo default.\n", "") });
    assert.deepEqual(await checkStage(dir, "fix", ok), ['CONTRACT.md has no "## Cause" section']);
    const bare = project({ [RESOLVED]: JSON.stringify(fix()), "factory/planning.json": '{"mode":"change"}' });
    assert.equal(ACTIONS["note-plan"](bare), false);
    assert.equal(existsSync(join(bare, "factory/plan.json")), false);
    // With a note and a test list but no plan yet, the plan is written from nothing; a gate check without a plan has no gate to run.
    const { "factory/plan.json": _, ...noPlan } = files; const fresh = project(noPlan);
    assert.equal(ACTIONS["note-plan"](fresh), true);
    assert.equal(JSON.parse(read(fresh, "factory/plan.json")).milestones.length, 1);
    assert.deepEqual(await CHECKS["light-gate-red"].run({ root: bare, exec: ok }), []);
  });
});

describe("#278: a task that is more than its path goes to the smallest path that takes it", () => {
  const flows = pathFlows(); const fix = flows.find((f) => f.id === "fix")!; const lc = flows.find((f) => f.id === "light-change")!; const light = flows.find((f) => f.id === "light")!;
  const own = { files: 10, existing: true }, built = { files: 10, existing: false };
  test("code walks up from exits.bigger: what can run here and takes the reason, and always the full path", () => {
    assert.deepEqual(pathsAbove(flows, fix, own, { kind: "files", count: 5 }), ["light-change", "full"]);
    assert.deepEqual(pathsAbove(flows, fix, own, { kind: "files", count: lc.limits!.files! }), ["light-change", "full"]);
    assert.deepEqual(pathsAbove(flows, fix, own, { kind: "files", count: lc.limits!.files! + 1 }), ["full"], "more than the light path takes too");
    assert.deepEqual(pathsAbove(flows, fix, own, { kind: "assert-tests", count: 3 }), ["full"]);
    for (const kind of ["dependency", "decision", "design"]) assert.deepEqual(pathsAbove(flows, fix, own, { kind }), ["full"], kind);
    assert.deepEqual(pathsAbove(flows, fix, own, { kind: "red" }), ["light-change", "full"]);
    // From a light path only the full path is above, whatever the reason; a flow without an exit is treated the same.
    for (const from of [lc, light, { exits: undefined }]) assert.deepEqual(pathsAbove(flows, from, own, { kind: "red" }), ["full"]);
    // Where the light path for existing projects cannot run, the walk passes it by.
    assert.deepEqual(pathsAbove(flows, fix, { files: 0, existing: true }, { kind: "red" }), ["full"]);
    assert.deepEqual(pathsAbove(flows, fix, built, { kind: "files", count: 4 }), ["light", "full"]);
    assert.deepEqual(pathsAbove(flows, fix, built, { kind: "files", count: 5 }), ["full"]);
  });
  test("a path's name starts the flow of that kind of path that can run in the folder", () => {
    assert.equal(pathHere(flows, "light", own)!.id, "light-change");
    assert.equal(pathHere(flows, "light", built)!.id, "light");
    assert.equal(pathHere(flows, "light-change", built)!.id, "light");
    assert.equal(pathHere(flows, "fix", own)!.id, "fix");
    assert.equal(pathHere(flows, "fix", built)!.id, "fix", "no other fix path: the named one says why it cannot start");
    assert.equal(pathHere(flows, "full", own), undefined);
  });
  test("which paths plan by a note is read from their stages", () => {
    assert.deepEqual(flows.map((f) => [f.id, byNote(f)]), [["fix", true], ["light", false], ["light-change", true]]);
    assert.deepEqual([byNote(flowFor("change")), byNote(null)], [false, false]);
  });
});
