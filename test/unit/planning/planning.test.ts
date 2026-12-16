import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { CHANGE_HEADS, FIX_HEADS, noteLeaves, readFixNote } from "../../../src/project/brownfield.ts";
import { RESOLVED, readFlow, resolveFlow } from "../../../src/flow/flow.ts";
import { CONTRACT, DESIGN_JSON, REPO, designedProject, fakeExec, project, read, validPlan, validProject, write } from "../../helpers.ts";
import { CONTRACT_HEADS, LIGHT_HEADS, SHAPE_FILE, contractExample, discoveryExample, planExample, shapeOf, shapeText, testsExample, inRequest, requirementBlocks, requirementSourceFaults, fixSourceFaults, noteExample, noteTestsExample, fullRequest, withNotDoing, decidedBundle, designDerive, leaveOf, ACTIONS, CHECKS, PROMPTS, planningOwn, STAGES, promptFor, stagesFor, checkStage, deriveWaves, flowPreview, isSlow, listMutants, maskStrings, clearStaleChecks, MAX_MUTANT_LINE, MAX_MUTANT_FILE, promptList, promptPath, nextRequirement, requirementDefs, requirementIds, reviewRounds, sourceFiles, stageHint, stagePrompt, testcheckNote, testFiles, testList, validatePlan, worktreeLinkFaults, worktreeLinks } from "../../../src/planning/planning.ts";

const step = (id: string, files: string[], needs?: string[]) => ({ id, goal: `do ${id}`, files, ...(needs ? { needs } : {}) });
const ids = (w: ReturnType<typeof deriveWaves>) => w.waves.map((wave) => wave.map((s) => s.id));

describe("deriveWaves (the cases listed in #2)", () => {
  test("sequential: each step needs the one before", () => {
    const w = deriveWaves({ id: "M1", steps: [step("a", ["a.js"]), step("b", ["b.js"], ["a"]), step("c", ["c.js"], ["b"])] });
    assert.deepEqual(ids(w), [["a"], ["b"], ["c"]]); assert.deepEqual(w.faults, []); assert.deepEqual(w.derived, []);
  });
  test("two independent steps run in one wave", () => {
    const w = deriveWaves({ id: "M1", steps: [step("a", ["a.js"]), step("b", ["b.js"])] });
    assert.deepEqual(ids(w), [["a", "b"]]); assert.deepEqual(w.faults, []);
  });
  test("a diamond: one, then two in parallel, then the join", () => {
    const w = deriveWaves({ id: "M1", steps: [step("top", ["t.js"]), step("l", ["l.js"], ["top"]), step("r", ["r.js"], ["top"]), step("end", ["e.js"], ["l", "r"])] });
    assert.deepEqual(ids(w), [["top"], ["l", "r"], ["end"]]); assert.deepEqual(w.faults, []);
  });
  test("a derived edge: two steps that write the same file run in listed order", () => {
    const w = deriveWaves({ id: "M1", steps: [step("a", ["x.js", "a.js"]), step("b", ["x.js"]), step("c", ["c.js"])] });
    assert.deepEqual(ids(w), [["a", "c"], ["b"]]);
    assert.deepEqual(w.derived, ["b runs after a: both write x.js"]);
    assert.deepEqual(w.edges, [{ from: "a", to: "b", kind: "file", file: "x.js" }]);
  });
  test("a shared file with an explicit need is not derived twice, and a step's own file twice is no edge", () => {
    const w = deriveWaves({ id: "M1", steps: [step("a", ["x.js", "x.js"]), step("b", ["x.js"], ["a"])] });
    assert.deepEqual(w.derived, []); assert.deepEqual(ids(w), [["a"], ["b"]]);
  });
  test("a circle is a fault, and the steps before it still form waves", () => {
    const w = deriveWaves({ id: "M1", steps: [step("s", ["s.js"]), step("a", ["a.js"], ["b"]), step("b", ["b.js"], ["a"])] });
    assert.deepEqual(ids(w), [["s"]]);
    assert.deepEqual(w.faults, ["M1: steps need each other in a circle: a, b"]);
    assert.deepEqual(w.stuck.map((x) => x.id), ["a", "b"]);
    assert.deepEqual(w.stepFaults, [{ step: "a", kind: "circle", text: "in a circle: a → b" }, { step: "b", kind: "circle", text: "in a circle: a → b" }]);
    assert.deepEqual(w.edges, [{ from: "b", to: "a", kind: "needs" }, { from: "a", to: "b", kind: "needs" }]);
  });
  test("an unknown need and a need on itself are faults and are ignored", () => {
    const w = deriveWaves({ id: "M1", steps: [step("a", ["a.js"], ["zz", "a"]), step("b", ["b.js"], ["a", "a"])] });
    assert.deepEqual(w.edges, [{ from: "a", to: "b", kind: "needs" }], "a need listed twice is one edge");
    assert.deepEqual(w.stepFaults.map((x) => [x.step, x.kind]), [["a", "unknown-need"], ["a", "unknown-need"]]);
    assert.deepEqual(w.faults, ['M1/a: needs "zz", which is not another step of M1', 'M1/a: needs "a", which is not another step of M1']);
    assert.deepEqual(ids(w), [["a"], ["b"]]);
  });
  test("duplicate ids are a fault; no steps give no waves", () => {
    assert.deepEqual(deriveWaves({ id: "M1", steps: [step("a", ["a.js"]), step("a", ["b.js"])] }).faults[0], "M1: two steps have the same id");
    assert.deepEqual(deriveWaves({ id: "M1", steps: [step("a", ["a.js"]), step("a", ["b.js"])] }).stepFaults, [{ step: "a", kind: "duplicate", text: "another step has the same id" }]);
    assert.deepEqual(deriveWaves({ id: "M2" }), { waves: [], derived: [], faults: [], edges: [], stepFaults: [], stuck: [] });
    assert.deepEqual(ids(deriveWaves({ id: "M3", steps: [{ id: "x", goal: "g" } as any] })), [["x"]]);
  });
});

describe("prompts", () => {
  test("a project's own copy of a prompt wins over the built-in one", () => {
    const dir = project({ "factory/stages/worker.md": "own {id} and {id} {missing}" });
    assert.equal(promptPath("worker.md", dir), join(dir, "factory/stages/worker.md"));
    assert.equal(promptPath("review.md", dir), join(REPO, "stages/review.md"));
    assert.equal(promptPath("review.md"), join(REPO, "stages/review.md"));
    assert.equal(stagePrompt("worker.md", { id: "M1/a" }, dir), "own M1/a and M1/a {missing}");
    const list = promptList(dir);
    assert.equal(list.length, PROMPTS.length);
    assert.deepEqual(list.filter((p) => p.source === "project").map((p) => p.file), ["worker.md"]);
    assert.ok(list.find((p) => p.file === "review.md")!.text.length > 100);
    assert.ok(promptList("").every((p) => p.source === "built-in"));
  });
  test("a bundle's prompt comes after the project's own copy and before the built-in one", () => {
    const dir = project({ "factory/plan.json": JSON.stringify({ bundles: ["b@1.0.0"] }), "tools/bundle/b/bundle.json": JSON.stringify({ id: "b", version: "1.0.0", title: "B", stages: { "review.md": "r.md", "worker.md": "w.md" } }),
      "tools/bundle/b/r.md": "bundle review", "tools/bundle/b/w.md": "bundle worker", "factory/stages/worker.md": "own worker" });
    assert.equal(stagePrompt("review.md", {}, dir), "bundle review");
    assert.equal(stagePrompt("worker.md", {}, dir), "own worker");
    const list = promptList(dir);
    assert.deepEqual(["review.md", "worker.md", "fix.md"].map((f) => list.find((p) => p.file === f)!.source), ["bundle", "project", "built-in"]);
  });
  test("every prompt and stage file the harness names exists", () => {
    for (const p of PROMPTS) assert.ok(read(REPO, `stages/${p.file}`), p.file);
    for (const s of STAGES) if (s.prompt) assert.ok(read(REPO, `stages/${s.prompt}`), s.prompt);
  });
});

test("testFiles, isSlow and requirementIds", () => {
  const dir = project({ "factory/acceptance/m2.test.mjs": "// @slow\n", "factory/acceptance/m1.test.js": "x", "factory/acceptance/notes.md": "" });
  assert.deepEqual(testFiles(dir), ["factory/acceptance/m1.test.js", "factory/acceptance/m2.test.mjs"]);
  assert.deepEqual(testFiles(project()), []);
  assert.equal(isSlow(dir, "factory/acceptance/m2.test.mjs"), true);
  assert.equal(isSlow(dir, "factory/acceptance/m1.test.js"), false);
  assert.equal(isSlow(dir, "nope.js"), false);
  assert.deepEqual(requirementIds(CONTRACT), ["R1", "R2", "R3"]);
  assert.deepEqual(requirementIds("## Requirements\n* **R1** x\nR2 y\n- R1 again\n- not R3\n## Next\n- R4"), ["R1", "R2"]);
  assert.deepEqual(requirementIds("no section"), []);
});

describe("checkStage", () => {
  const ex = fakeExec({});
  test("interview: needs the file, its sections, no open questions and three decisions", async () => {
    assert.deepEqual(await checkStage(project(), "interview", ex), ["factory/draft/DECISIONS.md does not exist yet"]);
    const good = "## Decisions\n1. a\n2. b\n3) c\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nNone.\n";
    assert.deepEqual(await checkStage(project({ "factory/draft/DECISIONS.md": good }), "interview", ex), []);
    const bad = "## Decisions\n1. a\n## Open questions\n- what colour?\n";
    assert.deepEqual(await checkStage(project({ "factory/draft/DECISIONS.md": bad }), "interview", ex), [
      'DECISIONS.md has no "## Out of scope" section', 'DECISIONS.md has no "## Anti-goals" section',
      "Open questions are left: answer them or move them out of scope", "Fewer than 3 numbered decisions"]);
    const emptyOpen = "## Out of scope\n## Anti-goals\n## Open questions\n## Decisions\n";
    assert.deepEqual(await checkStage(project({ "factory/draft/DECISIONS.md": emptyOpen }), "interview", ex), ["Fewer than 3 numbered decisions"]);
  });
  test("contract: sections, numbered requirements with examples, no vague words", async () => {
    assert.deepEqual(await checkStage(project(), "contract", ex), ["factory/CONTRACT.md does not exist yet"]);
    assert.deepEqual(await checkStage(project({ "factory/CONTRACT.md": CONTRACT }), "contract", ex), []);
    const bad = "## Requirements\n- R1. it works TBD\n- R3. shows e.g. a cube\n- R4: something\n## Problem\nas needed\n";
    assert.deepEqual(await checkStage(project({ "factory/CONTRACT.md": bad }), "contract", ex), [
      'CONTRACT.md has no "## Solution" section', 'CONTRACT.md has no "## Seams" section', 'CONTRACT.md has no "## Decisions" section', 'CONTRACT.md has no "## Out of scope" section',
      "Requirement numbering jumps at R3 (expected R2)", "Requirement numbering jumps at R4 (expected R3)",
      'CONTRACT.md:2 is vague: "- R1. it works TBD"', 'CONTRACT.md:6 is vague: "as needed"', "R1 has no concrete example (input → output)"]);
    // #95: a number names one requirement in the whole contract, also in the `### Requirements` a light change appends.
    const twice = `${CONTRACT}\n## Change: json flag\n### Task\nx\n### Requirements\n- R1. \`--json\` → \`{}\`\n- **R4** \`--x\` → 1\n- R4. again → 2\n### Not doing\n- R2. this line is not a requirement\n`;
    assert.deepEqual(await checkStage(project({ "factory/CONTRACT.md": twice }), "contract", ex), [
      "Requirement R1 is numbered twice in CONTRACT.md: every requirement has its own number, so number the new ones from R5",
      "Requirement R4 is numbered twice in CONTRACT.md: every requirement has its own number, so number the new ones from R5"]);
    assert.deepEqual(await checkStage(project({ "factory/CONTRACT.md": `${CONTRACT}\n## Change: json flag\n### Requirements\n- R4. \`--json\` → \`{}\`\n` }), "contract", ex), []);
    const few = "## Requirements\n- R1. a → b\n";
    assert.ok((await checkStage(project({ "factory/CONTRACT.md": few }), "contract", ex)).includes("Only 1 numbered requirements (R1., R2., …)"));
    const vague = "x\n".repeat(0) + ["TBD", "TODO", "etc.", "and so on", "if possible", "as needed"].map((w) => `line ${w}`).join("\n");
    assert.equal((await checkStage(project({ "factory/CONTRACT.md": vague }), "contract", ex)).filter((p) => p.includes("is vague")).length, 5);
    // #38: "todo" is a word, a code span is not prose; #74: "etc." at the end of a line or before a space is vague too.
    const words = (body: string) => checkStage(project({ "factory/CONTRACT.md": body }), "contract", ex).then((p) => p.filter((x) => x.includes("is vague")));
    assert.deepEqual(await words("# Contract: three todo bugs\nThe seam is `test/unit/todo-bugs.test.ts` and `TODO` markers.\nnode:test's `{ todo: true }` tests"), []);
    assert.deepEqual(await words("red, green etc.\nred etc. and more\nTBD later"), ['CONTRACT.md:1 is vague: "red, green etc."', 'CONTRACT.md:2 is vague: "red etc. and more"', 'CONTRACT.md:3 is vague: "TBD later"']);
    const noReq = "## Problem\n## Solution\n## Seams\n## Decisions\n## Out of scope\n";
    assert.deepEqual(await checkStage(project({ "factory/CONTRACT.md": noReq }), "contract", ex), ['CONTRACT.md has no "## Requirements" section', "Only 0 numbered requirements (R1., R2., …)"]);
  });
  test("tests: every requirement tested, syntax valid, and red before the build", async () => {
    assert.deepEqual(await checkStage(project(), "tests", ex), ["No test files in factory/acceptance/ (name them m1-<topic>.test.mjs, or m1-<topic>.test.py for a Python product; for Go, Java or TypeScript list them in factory/tests.json with the command that runs one)"]);
    const dir = project({ "factory/CONTRACT.md": CONTRACT, "factory/acceptance/a.test.mjs": "// [R1]", "factory/acceptance/b.test.mjs": "// @slow [R2]",
      "factory/acceptance/c.test.mjs": "x", "factory/acceptance/d.test.mjs": "y" });
    const calls: string[] = [];
    const exec = fakeExec({ "--check 'factory/acceptance/c": { code: 1, out: "file:1\nSyntaxError: bad\n" }, "--check 'factory/acceptance/d": { code: 1, out: "nothing useful" },
      "--check": { code: 0, out: "" }, "node 'factory/acceptance/a": { code: 0, out: "" } }, calls);
    assert.deepEqual(await checkStage(dir, "tests", exec), [
      "R3 has no test (put [R3] in a test name)",
      "factory/acceptance/a.test.mjs passes although nothing is implemented, so it tests nothing",
      "factory/acceptance/c.test.mjs: syntax error: SyntaxError: bad",
      "factory/acceptance/d.test.mjs: syntax error: "]);
    assert.ok(!calls.includes("node 'factory/acceptance/b.test.mjs'"), "slow files are not run");
  });
  test("plan: the validator, plus a tryout for new plans", async () => {
    assert.deepEqual(await checkStage(designedProject(), "plan", ex), []);
    const { tryout, ...old } = validPlan();
    assert.deepEqual(await checkStage(validProject(old, { "factory/design.json": DESIGN_JSON }), "plan", ex), ['plan.json has no "tryout": say how a person starts and tries the finished product (kind web, api, cli or none)']);
    assert.deepEqual(await checkStage(project({ "factory/plan.json": "{" }), "plan", ex), [`plan.json is not valid JSON: ${(() => { try { JSON.parse("{"); } catch (e: any) { return e.message; } })()}`, "factory/design.json does not exist yet"]);
  });
  test("plan: the chosen bundles are installed, checked, and an external one runs its examples", async () => {
    const dir = designedProject({ bundles: ["js-plain@1.0.0"] });
    assert.deepEqual(await checkStage(dir, "plan", ex), []);
    assert.ok(existsSync(join(dir, "tools/bundle/js-plain/bundle.json")), "copied at the plan check");
    assert.deepEqual(await checkStage(designedProject({ bundles: ["nope@1.0.0"] }), "plan", ex), ['bundle "nope" does not exist. Bundles: go-service, java-service, js-plain, lit-components, py-service, react-spa, ts-three-tier', "bundle nope is not installed in tools/bundle/nope (the plan check installs it)"]);
    const ext = project({ "mine/bundle.json": JSON.stringify({ id: "mine", version: "1.0.0", title: "Mine", rules: [{ id: "r", match: "^rm", decision: "deny", reason: "no" }], examples: [{ check: "command", rule: "r", bad: "ls", good: "ls" }] }) });
    const was = process.env.PI_FACTORY_BUNDLES; process.env.PI_FACTORY_BUNDLES = ext;
    try { assert.deepEqual(await checkStage(designedProject({ bundles: ["mine@1.0.0"] }), "plan", ex), ['mine example "r": the rule does not match its bad example `ls`']); }
    finally { if (was === undefined) delete process.env.PI_FACTORY_BUNDLES; else process.env.PI_FACTORY_BUNDLES = was; }
  });
  test("stages without checks have no problems", async () => {
    assert.deepEqual(await checkStage(project(), "testcheck", ex), []);
    assert.deepEqual(await checkStage(project(), "approve", ex), []);
  });
});

describe("validatePlan", () => {
  test("a valid plan has no faults; a missing or broken file is reported", () => {
    assert.deepEqual(validatePlan(validProject()), []);
    assert.deepEqual(validatePlan(project()), ["factory/plan.json does not exist yet"]);
    assert.match(validatePlan(project({ "factory/plan.json": "nope" }))[0], /^plan\.json is not valid JSON: /);
  });
  test("an empty plan lists every missing part", () => {
    assert.deepEqual(validatePlan(project({ "factory/plan.json": "{}" })), [
      'plan.json has no "name"', 'plan.json has no "contract"', 'plan.json has no "approved"', 'plan.json has no "locked"', 'plan.json has no "maxAttempts"', 'plan.json has no "milestones"',
      'plan.json needs "budget" with "minutes" and "tokens" (per milestone)', 'plan.json needs "cap": { "runTokens": … } (hard limit for a whole run)', "plan.json has no milestones"]);
    assert.ok(validatePlan(project({ "factory/plan.json": JSON.stringify({ budget: { minutes: 1 }, milestones: [] }) })).includes("plan.json has no milestones"));
  });
  test("approvals, locks, lint, rules, commands and tools", () => {
    const plan = validPlan({ approved: [], locked: [], lint: [{ run: "node tools/missing.mjs" }, { run: 3 }, {}], rules: [{ id: "bad", match: "(", decision: "deny" }], commands: {} });
    assert.deepEqual(validatePlan(validProject(plan, { "tools/lint-rules.mjs": "export const x = 1;" })), [
      '"approved" must include factory/CONTRACT.md', '"approved" must include factory/plan.json', '"approved" must include factory/acceptance/**', '"locked" must include factory/**',
      "lint command uses tools/missing.mjs, which does not exist",
      'plan.json "rules" lost the starter rule "no-network"', 'plan.json "rules" lost the starter rule "inline-script"', 'rule "bad" has an invalid regex', 'rule "bad" needs a reason that says what to do instead',
      'plan.json "commands" lost the starter command "lint"', 'plan.json "commands" lost the starter command "gates"',
      '"approved" must include tools/** (the linter and command scripts are part of what you approve)', '"locked" must include tools/** (the linter and command scripts are part of what you approve)',
      "tools/lint-rules.mjs must `export default` an array of rules"]);
    const noLint = validPlan({ lint: undefined, rules: undefined });
    const f = validatePlan(validProject(noLint, { "tools/lint-rules.mjs": "export default [];" }));
    assert.ok(f.includes('plan.json has no "lint" (the starter linter must stay)'));
    assert.ok(validatePlan(validProject(validPlan({ approved: undefined }))).includes('"approved" must include tools/** (the linter and command scripts are part of what you approve)'));
    const noTools = project({ "factory/plan.json": JSON.stringify(validPlan({ approved: undefined, locked: undefined })), "factory/acceptance/m1.test.mjs": "" });
    assert.ok(validatePlan(noTools).includes('"approved" must include factory/CONTRACT.md'));
  });
  test("#134: a new product's listed test outside factory/, and a bundle's dependency manifest, must be approved and locked by name", () => {
    const tests = { "factory/tests.json": JSON.stringify({ run: "mvn -o -q test -Dtest=$(basename {file} .java)", acceptance: ["src/test/java/acceptance/M1WordsTest.java", "factory/acceptance/m1/words_test.go"] }),
      "src/test/java/acceptance/M1WordsTest.java": "// [R1]\n", "factory/acceptance/m1/words_test.go": "// [R1]\n" };
    const ms = [{ id: "M1", goal: "g", gate: "mvn -o -q test -Dtest=M1WordsTest && go test ./factory/acceptance/m1", steps: [{ id: "a", goal: "g", files: ["a.js"] }] }];
    const faults = validatePlan(validProject(validPlan({ milestones: ms }), tests)).filter((f) => !/is not used by any gate/.test(f));
    assert.deepEqual(faults, ['"approved" must include src/test/java/acceptance/M1WordsTest.java: factory/tests.json lists it as a test, and a test is not the worker\'s to change', '"locked" must include src/test/java/acceptance/M1WordsTest.java: factory/tests.json lists it as a test, and a test is not the worker\'s to change']);
    const named = validPlan({ milestones: ms, approved: [...validPlan().approved, "src/test/java/acceptance/M1WordsTest.java"], locked: [...validPlan().locked, "src/test/java/acceptance/M1WordsTest.java"] });
    assert.deepEqual(validatePlan(validProject(named, tests)).filter((f) => !/is not used by any gate/.test(f)), [], "the gate names the class and the folder");
    assert.deepEqual(validatePlan(validProject({ ...named, mode: "change" }, tests)).filter((f) => /must include src\/test/.test(f)), [], "a change has its own rule");
    // A bundle that fetches dependencies: its manifest, when it exists, is approved and locked.
    const bundle = { "tools/bundle/gosvc/bundle.json": JSON.stringify({ id: "gosvc", version: "1.0.0", title: "Go", offline: { fetch: "go mod download", manifests: ["go.mod", "go.sum"] } }), "go.mod": "module x\n" };
    const withBundle = validPlan({ bundles: ["gosvc@1.0.0"] });
    assert.deepEqual(validatePlan(validProject(withBundle, bundle)).filter((f) => /go\.(mod|sum)/.test(f)), ['"approved" must include go.mod: it names the product\'s dependencies, which the harness fetches when the run starts. A new dependency is a change to the plan',
      '"locked" must include go.mod: it names the product\'s dependencies, which the harness fetches when the run starts. A new dependency is a change to the plan'], "go.sum does not exist yet, so it is not asked for");
    assert.equal(validatePlan(validProject({ ...withBundle, approved: undefined, locked: undefined }, { ...bundle, ...tests })).filter((f) => /must include (go\.mod|src\/test)/.test(f)).length, 4, "a plan without the lists is told the same");
    assert.deepEqual(validatePlan(validProject({ ...withBundle, approved: [...withBundle.approved, "go.mod"], locked: [...withBundle.locked, "go.mod"] }, bundle)).filter((f) => /go\.(mod|sum)/.test(f)), []);
  });
  test("#134 A: the plan check names a toolchain a bundle needs and this machine lacks; a bundle that cannot be installed is said first", async () => {
    const dir = validProject(validPlan({ bundles: ["jsvc@1.0.0"] }), { "tools/bundle/jsvc/bundle.json": JSON.stringify({ id: "jsvc", version: "1.0.0", title: "Java", requires: { toolchain: { java: "21" } }, tested: {} }) });
    const run = (exec: any) => CHECKS["plan-bundles"].run({ root: dir, exec } as any);
    assert.deepEqual(await run(fakeExec({ "java -version": { code: 0, out: 'openjdk version "21.0.4"' } })), []);
    assert.deepEqual(await run(fakeExec({})), ["the bundle jsvc needs java 21 or newer, and this machine has none (`java -version` does not answer). The harness does not install it: get it from a JDK, for example from https://adoptium.net"]);
    const gone = validProject(validPlan({ bundles: ["nope@1.0.0"] }));
    assert.match((await CHECKS["plan-bundles"].run({ root: gone, exec: fakeExec({}) } as any))[0], /^bundle "nope" does not exist/);
  });
  test("a rule judges shell commands (match) or tool calls (tool), not both or neither; capability faults are part of the check", () => {
    const rules = [...validPlan().rules, { id: "both", match: "x", tool: "y", decision: "deny", reason: "r" }, { id: "none", decision: "deny", reason: "r" }, { id: "tool", tool: "mcp__t__*", decision: "deny", reason: "r" }];
    assert.deepEqual(validatePlan(validProject(validPlan({ rules, capabilities: { builder: {} } }))), [
      'rule "both" needs either "match" (a shell command regex) or "tool" (a tool name glob)', 'rule "none" needs either "match" (a shell command regex) or "tool" (a tool name glob)',
      'capabilities "builder" is not "default", a role (worker, fixer, reviewer, checker, explorer, triage, testsanity, reference) or a pipeline stage (review)']);
  });
  test("tryout faults are part of the plan check", () => {
    assert.deepEqual(validatePlan(validProject(validPlan({ tryout: { kind: "web" } }))), ['"tryout.start" is missing: the command that starts the page ("static" serves the project folder as files)']);
  });
  test("pipeline stages must be able to run", () => {
    const pipeline = [
      "x", { id: "build", title: "B", kind: "command", run: "true" }, { id: "rev", title: "R", kind: "agent" }, { id: "own", title: "O", kind: "agent", prompt: "own.md" },
      { id: "sec", title: "S", kind: "agent", prompt: "security.md" }, { id: "e2e", title: "E", kind: "command" }, { id: "t", title: "T", kind: "command", run: "node tools/e2e.mjs" },
      { id: "ok", title: "K", kind: "command", run: "node tools/lint.mjs" }, { id: "free", title: "F", kind: "command", run: "make check" }, { id: "q", title: "Q", kind: "other" },
    ];
    assert.deepEqual(validatePlan(validProject(validPlan({ pipeline }), { "factory/stages/own.md": "x" })), [
      'A pipeline stage lacks id, title or kind (agent | command): "x"',
      'Pipeline stage id "build" is reserved',
      'Pipeline stage "rev" needs a prompt file that exists (factory/stages/… or a built-in one)',
      'Pipeline stage "e2e" needs a "run" command',
      'Pipeline stage "t" runs tools/e2e.mjs, which does not exist. Write it, or remove the stage',
      'A pipeline stage lacks id, title or kind (agent | command): {"id":"q","title":"Q","kind":"other"}']);
    assert.deepEqual(validatePlan(validProject(validPlan({ pipeline: { review: true } }))), ['"pipeline" must be a list of stages']);
    assert.deepEqual(validatePlan(validProject(validPlan({ pipeline: [{ id: "a", title: "A", kind: "agent", prompt: "nope.md" }] }))), ['Pipeline stage "a" needs a prompt file that exists (factory/stages/nope.md or a built-in one)']);
  });
  test("milestones: ids, gates, gate files, steps and the order of steps", () => {
    const milestones = [
      { id: "M1", goal: "g", gate: "node factory/acceptance/m1.test.mjs" },
      { id: "M1", goal: "g", gate: "node factory/acceptance/m1.test.mjs && node factory/acceptance/gone.test.mjs" },
      { id: "M3", goal: "g", gate: "npm test" },
      { goal: "no id" },
      { id: "M5", goal: "g", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "a" }, { id: "b", goal: "g", files: ["factory/x.js"] }, { id: "c", goal: "g", files: ["c.js"], needs: ["c"] }] },
    ];
    assert.deepEqual(validatePlan(validProject(validPlan({ milestones }), { "factory/acceptance/unused.test.mjs": "" })), [
      "Milestone id M1 is used twice",
      "M1: gate file factory/acceptance/gone.test.mjs does not exist",
      "M3: the gate runs no file from factory/acceptance/",
      'A milestone lacks id, goal or gate: {"goal":"no id"}',
      "M5: a step lacks id, goal or files",
      "M5/b: factory/x.js is under factory/, which is locked",
      'M5/c: needs "c", which is not another step of M5',
      "factory/acceptance/unused.test.mjs is not used by any gate"]);
  });
});

/** The checks of the light path's own stage, run as the engine runs them: from the shipped flow, locked in the project (#269). */
const checkLight = (root: string, exec: Parameters<typeof checkStage>[2]) => { write(root, { [RESOLVED]: JSON.stringify(resolveFlow(readFlow("light@1.0.0"))) }); return checkStage(root, "light", exec); };
describe("the light path's checks", () => {
  const light = (over: Record<string, unknown> = {}) => validPlan(over);
  const LIGHT_CONTRACT = "## Task\nx\n### Not doing\ny\n## Requirements\n- R1. a → b\n";
  test("a valid light plan whose gate is red for the right reason passes", async () => {
    const calls: string[] = [];
    assert.deepEqual(await checkLight(validProject(light(), { "factory/CONTRACT.md": LIGHT_CONTRACT }), fakeExec({ m1: { code: 1, out: "AssertionError: 1 !== 2" } }, calls)), []);
    assert.deepEqual(calls, ["node factory/acceptance/m1.test.mjs"]);
  });
  test("#95: a change whose requirements reuse a number is refused, and the first free number is named", async () => {
    const reused = `${CONTRACT}\n## Change: flag\n### Task\nx\n### Not doing\ny\n### Requirements\n- R1. \`--json\` → \`{}\`\n`;
    assert.deepEqual(await checkLight(validProject(light(), { "factory/CONTRACT.md": reused }), fakeExec({ m1: { code: 1, out: "" } })),
      ["Requirement R1 is numbered twice in CONTRACT.md: every requirement has its own number, so number the new ones from R4"]);
    assert.deepEqual(await checkLight(validProject(light(), { "factory/CONTRACT.md": reused.replace("- R1. `--json`", "- R4. `--json`") }), fakeExec({ m1: { code: 1, out: "" } })), []);
    assert.deepEqual([nextRequirement(""), nextRequirement(CONTRACT), nextRequirement(reused), nextRequirement("## Requirements\n- R2. a\n# Other\n- R9. not one\n### requirements\n* **R12** b\n  R7 c\nR x\n")], [1, 4, 4, 13]);
    assert.deepEqual(requirementDefs("- R1. outside\n## Requirements\n- R1. a\n- R1x no\n# Top\n- R8. no\n## Requirements of others\n- R5. no\n### Requirements\nR2: b\n#### deeper\n- R3. c\n"), ["R1", "R2", "R3"]);
  });
  test("a gate that already passes, or fails because the test is broken, is refused", async () => {
    const dir = validProject(light(), { "factory/CONTRACT.md": LIGHT_CONTRACT });
    assert.deepEqual(await checkLight(dir, fakeExec({ m1: { code: 0, out: "" } })), ["The gate already passes. The new test must fail until the behaviour is built"]);
    const broken = await checkLight(dir, fakeExec({ m1: { code: 1, out: "a\nb\nSyntaxError: Unexpected token\n" } }));
    assert.deepEqual(broken, ["The gate fails because the test itself is broken, not because the behaviour is missing. Its run printed: SyntaxError: Unexpected token"]);
    assert.deepEqual(await checkLight(dir, fakeExec({ m1: { code: 1, out: "app.TemplateSyntaxError: unexpected keyword\nAssertionError: 'a SyntaxError' != ''\n" } })), [], "#271: an error of the project is the missing behaviour");
    const missing = await checkLight(dir, fakeExec({ m1: { code: 1, out: "Error: Cannot find module '/x/factory/acceptance/m1.test.mjs'" } }));
    assert.match(missing[0], /^The gate fails because the test itself is broken/);
  });
  test("the light limits: one milestone, steps, at most four files, light kept, contract sections", async () => {
    const steps = [{ id: "a", goal: "g", files: ["1.js", "2.js", "3.js"] }, { id: "b", goal: "g", files: ["3.js", "4.js", "5.js"], needs: ["a"] }];
    const two = [{ id: "M1", goal: "g", gate: "node factory/acceptance/m1.test.mjs", steps }, { id: "M2", goal: "g", gate: "node factory/acceptance/m1.test.mjs" }];
    const calls: string[] = [];
    assert.deepEqual(await checkLight(validProject(validPlan({ milestones: two }), { "factory/CONTRACT.md": "## Task\n" }), fakeExec({}, calls)), [
      'CONTRACT.md has no "Not doing" section', 'CONTRACT.md has no "Requirements" section',
      "A light plan has exactly one milestone (found 2)",
      "A light plan may write at most 4 files (this one lists 5). If it needs more, it is not a light task: say so"]);
    assert.deepEqual(calls, [], "the gate is not run while the plan has faults");
    const noSteps = [{ id: "M1", goal: "g", gate: "node factory/acceptance/m1.test.mjs" }];
    const dir = validProject(light({ milestones: noSteps }));
    write(dir, { "factory/CONTRACT.md": "" });
    assert.deepEqual(await checkLight(dir, fakeExec({})), ["factory/CONTRACT.md does not exist yet", "The milestone needs 1 or 2 steps with their files: the file list is what the build may write"]);
  });
  test("no milestone, no gate, or no plan", async () => {
    assert.deepEqual(await checkLight(validProject(light({ milestones: [] }), { "factory/CONTRACT.md": LIGHT_CONTRACT }), fakeExec({})), ["plan.json has no milestones", "A light plan has exactly one milestone (found 0)"]);
    const noGate = validProject(light({ milestones: [{ id: "M1", goal: "g", steps: [{ id: "a", goal: "g", files: ["a.js"] }] }] }), { "factory/CONTRACT.md": LIGHT_CONTRACT });
    assert.deepEqual(await checkLight(noGate, fakeExec({})), ['A milestone lacks id, goal or gate: {"id":"M1","goal":"g","steps":[{"id":"a","goal":"g","files":', "factory/acceptance/m1.test.mjs is not used by any gate"]);
    const noMs = validProject(light({ milestones: undefined }), { "factory/CONTRACT.md": LIGHT_CONTRACT });
    assert.deepEqual(await checkLight(noMs, fakeExec({})), ['plan.json has no "milestones"', "plan.json has no milestones", "A light plan has exactly one milestone (found 0)"]);
    assert.deepEqual(await checkLight(project(), fakeExec({})), ["factory/plan.json does not exist yet"]);
    const stepNoFiles = validProject(light({ milestones: [{ id: "M1", goal: "g", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "a", goal: "g" }] }] }), { "factory/CONTRACT.md": LIGHT_CONTRACT });
    assert.deepEqual(await checkLight(stepNoFiles, fakeExec({})), ["M1: a step lacks id, goal or files"]);
  });
});

describe("listMutants", () => {
  const src = [
    'import x from "y";',
    "export { a };",
    "// a comment with === inside",
    "/* block",
    " * star line",
    "",
    "if (a === b && c > 1) return true;",
    'const s = "a === b" + 2;',
    "x = y !== z || false; // trailing === comment",
    "let n = 10 - 1;",
    "arr[3]; obj = { k: 1 };",
    "while (i < n) {}",
  ].join("\n");
  test("lists every mechanical change, never inside strings or comments", () => {
    const dir = project({ "src/a.js": src });
    const all = listMutants(dir, ["src/a.js", "missing.js"], 1000);
    const got = all.map((m) => `${m.line} ${m.name}: ${m.after.trim()}`).sort();
    assert.deepEqual(got, [
      "10 - → +: let n = 10 + 1;",
      "10 n → n+1: let n = 11 - 1;",
      "11 n → n+1: arr[3]; obj = { k: 2 };",
      "12 < → >=: while (i >= n) {}",
      "7 && → ||: if (a === b || c > 1) return true;",
      "7 === → !==: if (a !== b && c > 1) return true;",
      "7 > → <=: if (a === b && c <= 1) return true;",
      "7 n → n+1: if (a === b && c > 2) return true;",
      "7 true → false: if (a === b && c > 1) return false;",
      "8 + → -: const s = \"a === b\" - 2;",
      "8 n → n+1: const s = \"a === b\" + 3;",
      "9 !== → ===: x = y === z || false; // trailing === comment",
      "9 false → true: x = y !== z || true; // trailing === comment",
      "9 || → &&: x = y !== z && false; // trailing === comment",
    ]);
    assert.equal(all[0].file, "src/a.js"); assert.ok(all.every((m) => m.before === src.split("\n")[m.line - 1].trim()));
  });
  test("the order is shuffled by the seed, the same seed gives the same list, and max cuts it", () => {
    const dir = project({ "src/a.js": src });
    const a = listMutants(dir, ["src/a.js"], 1000, 1), b = listMutants(dir, ["src/a.js"], 1000, 1), c = listMutants(dir, ["src/a.js"], 1000, 7);
    assert.deepEqual(a, b); assert.notDeepEqual(a.map((m) => m.after), c.map((m) => m.after));
    assert.deepEqual(listMutants(dir, ["src/a.js"], 3, 1), a.slice(0, 3));
    assert.deepEqual(listMutants(dir, [], 5), []);
  });
});

describe("the mutant list cannot hang or wander into other people's code (#112)", () => {
  test("a quote without its partner and many backslashes is masked in no time", () => {
    const line = "x = /['" + "\\\\".repeat(5000) + "]/;";
    const t = performance.now(); assert.equal(maskStrings(line), line); assert.ok(performance.now() - t < 500);
    assert.equal(maskStrings('a = "x\\"y" + \'z\' + `q`;'), "a =        +     +    ;");
  });
  test("a line or a file that is too long is skipped, and the list says so", () => {
    const long = "a = b === c; " + "x".repeat(MAX_MUTANT_LINE);
    const dir = project({ "a.js": `if (a === b) {}\n${long}\n${long}`, "one.js": long, "big.js": "a === b;\n".repeat(MAX_MUTANT_FILE / 9 + 1) });
    const skipped: string[] = [];
    const all = listMutants(dir, ["a.js", "one.js", "big.js"], 1000, 1, skipped);
    assert.deepEqual(all.map((m) => `${m.file}:${m.line}`), ["a.js:1"]);
    assert.deepEqual(skipped, [`a.js: 2 lines longer than ${MAX_MUTANT_LINE} characters`, `one.js: 1 line longer than ${MAX_MUTANT_LINE} characters`, `big.js: larger than ${MAX_MUTANT_FILE / 1000} kB`]);
  });
  test("a check left running by a pi that ended is marked interrupted", () => {
    const p: any = { testcheck: { state: "running mutants", startedAt: 1 }, quick: { state: "running" } };
    assert.equal(clearStaleChecks(p), true);
    assert.equal(p.testcheck.ok, false); assert.equal(p.testcheck.interrupted, true); assert.match(p.testcheck.failing[0], /interrupted/); assert.equal(p.quick, undefined);
    const done: any = { testcheck: { ok: true, rate: 100 }, quick: { state: "done", findings: [] } };
    assert.equal(clearStaleChecks(done), false); assert.equal(done.testcheck.ok, true);
    assert.equal(clearStaleChecks(null), false); assert.equal(clearStaleChecks({}), false);
  });
});

test("sourceFiles lists the product's script files only", () => {
  const dir = project({ "a.js": "", "b.mjs": "", "c.rb": "", "a.test.js": "", "x.spec.mjs": "", "src/d.js": "", "src/deep/e.mjs": "",
    ".hidden/f.js": "", "node_modules/g.js": "", "factory/h.js": "", "scratch/i.js": "", "tools/j.js": "", "test/k.js": "", "tests/l.js": "", "__tests__/m.js": "", "approach/n.js": "",
    "vendor/three.module.js": "", "src/vendor/o.js": "", "third_party/p.js": "", "third-party/q.js": "", "bower_components/r.js": "", "dist/s.js": "", "build/t.js": "", "lib.min.js": "" });
  assert.deepEqual(sourceFiles(dir), ["a.js", "b.mjs", "src/d.js", "src/deep/e.mjs"]);
});

describe("flowPreview", () => {
  test("describes the run before anything runs", () => {
    const plan = { cap: { runTokens: 5000 }, budget: { minutes: 10, turns: 20, tokens: 3000 }, maxAttempts: 3, parallel: 2, checker: true, humanGates: ["it looks right"],
      milestones: [
        { id: "M1", goal: "core", gate: "node a", approach: true, steps: [step("a", ["x.js"]), { ...step("b", ["x.js", "y.js"], ["a"]), check: "node b" }, step("c", ["c.js"])] },
        { id: "M2", goal: "polish", gate: "node b" },
      ] };
    const f = flowPreview(plan);
    assert.deepEqual(f.lines, [
      "RUN  cap: 5000 output tokens · a run stops after 120 min · per milestone: 10 min / 20 turns / 3000 tokens · 3 attempts · up to 2 workers at once",
      "     every gate is run first: a green milestone is skipped with no model call",
      "     after a green gate every milestone passes these, then it is committed:",
      "       1. Review: agent, 3 looks at most; blocking: up to 3 fix cycles, then it stops for you",
      "", "M1  core",
      "  1. main session writes approach/M1.md  →  ⏸ waits for your approval",
      "  wave 1: 2 workers in parallel",
      "    • a: do a  [writes x.js]",
      "    • c: do c  [writes c.js]",
      "  wave 2: 1 worker",
      "    • b: do b  [writes x.js, y.js]  (needs a)  check: node b",
      "  gate: node a",
      "    red → only the failed steps are reworked (up to 2 rounds), then the main session takes over",
      "", "M2  polish",
      "  main session builds it  (no steps: nothing runs in parallel)",
      "  gate: node b",
      "    red → gate output goes back to the main session, up to 3 attempts",
      "", "END  read-only checker tries to refute the result against the contract",
      "     human gate: it looks right"]);
    assert.deepEqual(f.faults, []);
    assert.deepEqual(f.data.run, { cap: 5000, runMinutes: 120, budget: plan.budget, maxAttempts: 3, parallel: 2, checker: true, humanGates: ["it looks right"], tryout: "", reworkRounds: 2 });
    assert.deepEqual(f.data.pipeline, [{ id: "review", title: "Review", kind: "agent", blocking: true, only: null, rounds: 3, fixCycles: 3 }]);
    assert.deepEqual(f.data.milestones[0].waves.map((w: any[]) => w.map((s) => s.id)), [["a", "c"], ["b"]]);
    assert.deepEqual(f.data.milestones[0].waves[1][0], { id: "b", goal: "do b", files: ["x.js", "y.js"], needs: ["a"], check: "node b" });
    assert.deepEqual(f.data.milestones[0].waves[0][0], { id: "a", goal: "do a", files: ["x.js"], needs: [], check: "" });
    assert.deepEqual(f.data.milestones[1], { id: "M2", goal: "polish", gate: "node b", approach: false, derived: [], edges: [], stepFaults: [], stuck: [], stages: ["review"], waves: [] });
  });
  test("a bare plan, a derived order and faults", () => {
    const f = flowPreview({ maxAttempts: 1, parallel: 0, milestones: [{ id: "M1", goal: "g", gate: "x", steps: [step("a", ["f.js"]), step("b", ["f.js"], ["zz"])] }] });
    assert.equal(f.lines[0], "RUN  cap: none · a run stops after 120 min · per milestone: no budget · 1 attempts · up to 1 workers at once");
    assert.match(flowPreview({ maxAttempts: 1, cap: { runMinutes: 0 }, milestones: [{ id: "M1", goal: "g", gate: "x" }] }).lines[0], /^RUN  cap: none · no time cap · /, "#216: a plan may turn the time cap off, and the overview says so");
    assert.ok(f.lines.includes("    order derived by code: b runs after a: both write f.js"));
    assert.ok(f.lines.includes("END  no checker"));
    assert.deepEqual(f.faults, ['M1/b: needs "zz", which is not another step of M1']);
    assert.deepEqual(f.data.run, { cap: 0, runMinutes: 120, budget: {}, maxAttempts: 1, parallel: 1, checker: false, humanGates: [], tryout: "", reworkRounds: 2 });
    const custom = flowPreview({ tryout: {}, pipeline: [{ id: "e2e", title: "E", kind: "command", only: ["M1"], fixCycles: 1 }, { id: "sec", title: "S", kind: "agent", blocking: false, rounds: 0 }],
      milestones: [{ id: "M1", goal: "g", gate: "x", steps: [{ id: "c", goal: "g", needs: ["d"] }, { id: "d", goal: "g", needs: ["c"] }] }, { id: "M2", goal: "g", gate: "y" }] });
    assert.equal(custom.data.run.tryout, "none");
    assert.deepEqual(custom.data.pipeline, [{ id: "e2e", title: "E", kind: "command", blocking: true, only: ["M1"], rounds: 0, fixCycles: 1 }, { id: "sec", title: "S", kind: "agent", blocking: false, only: null, rounds: 1, fixCycles: 3 }]);
    assert.deepEqual(custom.data.milestones.map((m: any) => m.stages), [["e2e", "sec"], ["sec"]]);
    assert.deepEqual(custom.data.milestones[0].stuck, [{ id: "c", goal: "g", files: [], needs: ["d"], check: "" }, { id: "d", goal: "g", files: [], needs: ["c"], check: "" }], "steps in a circle are still drawn");
    const empty = flowPreview({});
    assert.equal(empty.lines[0], "RUN  cap: none · a run stops after 120 min · per milestone: no budget · undefined attempts · up to 3 workers at once");
    assert.deepEqual(empty.data.milestones, []);
    const noFiles = flowPreview({ milestones: [{ id: "M", goal: "g", gate: "x", steps: [{ id: "s", goal: "g", files: ["a"] }] }] });
    assert.deepEqual(noFiles.data.milestones[0].waves[0][0].files, ["a"]);
  });
  test("#98: the text lists what runs between the gate and the commit: the plan's stages, the flow's, and its hooks", () => {
    const after = (plan: any, flow?: any) => { const l = flowPreview(plan, flow).lines; return l.slice(2, l.indexOf("")); };
    const flow = { pipeline: { add: [{ id: "agile-review", title: "Agile code review (advisory)", kind: "agent", prompt: "agile-review.md", blocking: false }] },
      hooks: { beforeCommit: ["node tools/licences.mjs", { run: "node tools/secrets.mjs", about: "no secret is committed" }] } };
    const pipeline = [{ id: "review", title: "Review", kind: "agent", prompt: "review.md", rounds: 1, fixCycles: 1 }, { id: "e2e", title: "End to end", kind: "command", run: "node tools/e2e.mjs {milestone}", only: ["M1", "M2"] },
      { id: "sec", title: "Security", kind: "agent", blocking: false, rounds: 2 }];
    assert.deepEqual(after({ pipeline, milestones: [] }, flow), [
      "     after a green gate every milestone passes these, then it is committed:",
      "       1. Review: agent, 1 look at most; blocking: up to 1 fix cycles, then it stops for you",
      "       2. End to end: command `node tools/e2e.mjs {milestone}`; blocking: up to 3 fix cycles, then it stops for you; only M1, M2",
      "       3. Security: agent, 2 looks at most; advisory: it only reports",
      "       4. Agile code review (advisory): agent, 1 look at most; advisory: it only reports  (added by the flow)",
      "       before the commit: `node tools/licences.mjs`  (the flow's hook: it can only refuse)",
      "       before the commit: `node tools/secrets.mjs` (no secret is committed)  (the flow's hook: it can only refuse)"]);
    assert.deepEqual(after({ pipeline: [] }, null), ["     after a green gate a milestone is committed: the plan has no build stage"]);
    assert.deepEqual(after({ pipeline: [] }, { hooks: { beforeCommit: ["true"] } }), ["     after a green gate every milestone passes these, then it is committed:", "       before the commit: `true`  (the flow's hook: it can only refuse)"]);
    assert.deepEqual(after({ pipeline: [] }, { pipeline: { add: [{ id: "x", title: "X", kind: "command", run: "true", blocking: false }] }, hooks: {} }).length, 2);
    assert.deepEqual([reviewRounds({}), reviewRounds({ blocking: true }), reviewRounds({ blocking: false }), reviewRounds({ blocking: false, rounds: 4 }), reviewRounds({ rounds: 0 })], [3, 3, 1, 4, 1]);
    assert.deepEqual(flowPreview({ pipeline: [{ id: "sec", title: "S", kind: "agent", blocking: false }] }).data.pipeline[0].rounds, 1, "an advisory stage looks once");
  });
});

// /factory flow runs flowPreview on an unvalidated plan: a step without "files" is a fault, not a crash (#12).
test("flowPreview reports a step without files instead of throwing", () => {
  const f = flowPreview({ milestones: [{ id: "M", goal: "g", gate: "x", steps: [{ id: "s", goal: "g" }, { id: "t", goal: "g", files: [] }] }] });
  assert.deepEqual(f.faults.filter((x: string) => /no files/.test(x)), ["M/s: no files", "M/t: no files"]);
  assert.ok(f.lines.includes("    • s: g  [writes nothing]"), f.lines.join("\n"));
});

describe("a change to an existing project (#4)", () => {
  const ex = fakeExec({});
  const CHANGE_CONTRACT = CONTRACT.replace("## Solution\nSomething else.\n", "## Change\n- adds mul\n\n## Must not change\n- K1. add(1, 2) still returns 3\n");
  test("stagesFor and promptFor: Discovery first, and the change versions of the prompts", () => {
    assert.deepEqual(stagesFor("new").map((s) => s.id), ["interview", "contract", "design", "tests", "testcheck", "plan", "approve"]);
    assert.deepEqual(stagesFor("change").map((s) => s.id), ["discovery", "interview", "contract", "design", "tests", "testcheck", "plan", "approve"]);
    assert.deepEqual(stagesFor("change").map((s) => promptFor(s.id, "change")), ["0-discovery.md", "1-interview-change.md", "2-contract-change.md", "design-change.md", "3-tests-change.md", "", "5-plan-change.md", ""]);
    assert.deepEqual(stagesFor("new").map((s) => promptFor(s.id, "new")), ["1-interview.md", "2-contract.md", "design.md", "3-tests.md", "", "5-plan.md", ""]);
    assert.equal(promptFor("nope", "change"), "");
    for (const s of stagesFor("change")) if (promptFor(s.id, "change")) assert.ok(read(REPO, `stages/${promptFor(s.id, "change")}`));
    assert.match(stagePrompt("0-discovery.md", { idea: "add totals", summary: "3 tracked files." }), /add totals[\s\S]*3 tracked files\./);
  });
  test("checkStage in change mode: discovery, the change contract and the tests in the project's folder", async () => {
    const dir = project({ "factory/planning.json": '{"mode":"change"}' });
    assert.deepEqual(await checkStage(dir, "discovery", ex), ["factory/DISCOVERY.md does not exist yet"]);
    write(dir, { "factory/CONTRACT.md": CHANGE_CONTRACT });
    assert.deepEqual(await checkStage(dir, "contract", ex), []);
    write(dir, { "factory/CONTRACT.md": CONTRACT });
    assert.deepEqual((await checkStage(dir, "contract", ex)).slice(0, 2), ['CONTRACT.md has no "## Change" section: what is added or different', 'CONTRACT.md has no "## Must not change" section: behaviour that has to stay as it is, numbered K1., K2. …']);
    assert.deepEqual(await checkStage(project({ "factory/CONTRACT.md": CHANGE_CONTRACT }), "contract", ex), ['CONTRACT.md has no "## Solution" section'], "a new product still needs ## Solution");
    write(dir, { "factory/CONTRACT.md": CHANGE_CONTRACT, "factory/tests.json": '{"run":"node {file}","acceptance":["t/a.mjs"],"characterisation":["t/k.mjs"]}', "t/a.mjs": "// [R1] [R2] [R3]\n", "t/k.mjs": "// [K1]\n" });
    assert.deepEqual(await checkStage(dir, "tests", fakeExec({ "t/k.mjs": { code: 0, out: "" } })), []);
    assert.deepEqual(testFiles(dir), ["t/a.mjs", "t/k.mjs"]);
  });
  test("validatePlan in change mode: gates may run the project's test files; the change faults are added", () => {
    const files = { "factory/tests.json": '{"run":"node {file}","acceptance":["t/a.mjs"],"characterisation":["t/k.mjs"]}', "t/a.mjs": "x", "t/k.mjs": "x" };
    const ok = validPlan({ mode: "change", baseline: { run: "npm test" }, approved: [...validPlan().approved, "factory/tests.json", "factory/DISCOVERY.md", "t/**"], locked: [...validPlan().locked, "t/**"],
      milestones: [{ id: "M1", goal: "g", gate: "node t/a.mjs && node t/k.mjs" }] });
    const dir = validProject(ok, files);
    assert.deepEqual(validatePlan(dir).filter((f) => !f.includes("m1.test.mjs")), []);
    write(dir, { "factory/plan.json": JSON.stringify({ ...ok, baseline: undefined, milestones: [{ id: "M1", goal: "g", gate: "npm test" }] }) });
    const faults = validatePlan(dir);
    assert.ok(faults.includes('plan.json needs "baseline": { "run": "<the existing suite, or the part of it that runs after every milestone>" }'), faults.join("\n"));
    assert.ok(faults.includes("M1: the gate runs no file from factory/acceptance/ and none from factory/tests.json"));
    assert.ok(faults.includes("t/a.mjs is not used by any gate"));
  });
  test("the plan stage of a change runs the baseline once the plan is valid", async () => {
    const dir = designedProject({ mode: "change", baseline: { run: "npm test" }, approved: [...validPlan().approved, "factory/tests.json", "factory/DISCOVERY.md"] }, { "src/a.js": "", "factory/design.json": JSON.stringify({ ...JSON.parse(DESIGN_JSON), modules: [{ ...JSON.parse(DESIGN_JSON).modules[0], files: ["src/**"] }] }) });
    const calls: string[] = [];
    assert.match((await checkStage(dir, "plan", fakeExec({ "npm test": { code: 1, out: "1 failing" } }, calls))).join(), /^The baseline `npm test` is red now \(exit 1\)/);
    assert.deepEqual(calls, ["git branch --show-current", "git status --porcelain=v1 -uall", "npm test"], "what planning left in the project is looked at first (#239), then the baseline runs");
    assert.deepEqual(await checkStage(dir, "plan", fakeExec({ "npm test": { code: 0, out: "" } })), []);
  });
  test("#239 every stage of a change names what planning left in the project; tests, support files and what the plan approves are planning's own", async () => {
    const plan = validPlan({ mode: "change", baseline: { run: "true" }, bundles: ["x@1.0.0"], approved: [...validPlan().approved, "factory/tests.json", "factory/DISCOVERY.md", 7] });
    const dir = validProject(plan, { "factory/tests.json": '{"run": "node {file}", "acceptance": ["t/new.test.mjs"], "characterisation": ["t/keep.test.mjs"], "support": ["t/helper.mjs"]}' });
    assert.deepEqual(planningOwn(dir), ["t/new.test.mjs", "t/keep.test.mjs", "t/helper.mjs", ...validPlan().approved, "factory/tests.json", "factory/DISCOVERY.md", "package.json", "package-lock.json"]);
    assert.deepEqual(planningOwn(project({})), [], "no plan and no tests yet");
    assert.deepEqual(planningOwn(project({ "factory/plan.json": '{"approved": "all", "bundles": []}' })), []);
    const status = " M src/runner.js\n?? t/new.test.mjs\n?? t/helper.mjs\n?? t/stray.mjs\n?? tools/lint-rules.mjs\n M package.json\n?? factory/plan.json\n";
    const p = await checkStage(dir, "contract", fakeExec({ "git branch": { code: 0, out: "main\n" }, "git status": { code: 0, out: status } }));
    assert.deepEqual(p.filter((x) => /planning/.test(x)).map((x) => x.split(" ")[0]), ["src/runner.js", "t/stray.mjs"]);
    // A new project is not a change: what is uncommitted there may be the person's own work.
    const fresh = validProject(validPlan(), {}); const calls: string[] = [];
    await checkStage(fresh, "plan", fakeExec({ "git status": { code: 0, out: status } }, calls));
    assert.ok(!calls.some((c) => c.startsWith("git ")), calls.join());
    // A plan that works without git has no clean tree to compare with.
    const noGit = validProject({ ...plan, git: false }); const seen: string[] = [];
    await checkStage(noGit, "contract", fakeExec({ "git status": { code: 0, out: status } }, seen));
    assert.ok(!seen.some((c) => c.startsWith("git ")), seen.join());
  });
});

describe("validatePlan: each required field on its own (mutation survivors on main)", () => {
  const faults = (p: any) => validatePlan(validProject(p));
  test("a budget without tokens, or without minutes, is refused", () => {
    const need = 'plan.json needs "budget" with "minutes" and "tokens" (per milestone)';
    assert.ok(faults(validPlan({ budget: { minutes: 5 } })).includes(need));
    assert.ok(faults(validPlan({ budget: { tokens: 5 } })).includes(need));
  });
  test("a milestone missing only its goal, or only its gate, is refused", () => {
    const base = validPlan();
    const m = base.milestones[0];
    assert.ok(faults({ ...base, milestones: [{ ...m, goal: "" }] }).some((x: string) => x.startsWith("A milestone lacks id, goal or gate")));
    assert.ok(faults({ ...base, milestones: [{ ...m, gate: "" }] }).some((x: string) => x.startsWith("A milestone lacks id, goal or gate")));
  });
  test("a step missing only its goal, and a pipeline stage missing only its title, are refused", () => {
    const base = validPlan(); const m = base.milestones[0];
    assert.ok(faults({ ...base, milestones: [{ ...m, steps: [{ id: "s", goal: "", files: ["a.js"] }] }] }).includes(`${m.id}: a step lacks id, goal or files`));
    assert.ok(faults({ ...base, pipeline: [{ id: "x", kind: "command", run: "true" }] }).some((x: string) => x.startsWith("A pipeline stage lacks id, title or kind")));
  });
});

test("stageHint: a stage without a prompt names the command that continues it (#30)", () => {
  const tc = { id: "testcheck", title: "Test the tests", kind: "agent", prompt: "" };
  assert.match(stageHint(tc), /now in Test the tests\. Run \/factory testcheck \(a reference build and mutants\), or \/factory next skip/);
  assert.match(stageHint(tc, "change"), /a reference change and bugs planted in the lines it wrote\), or \/factory next skip for a quick read-only look only\./);
  assert.match(stageHint({ id: "approve", title: "Approve", kind: "human", prompt: "" }), /now in Approve\. .*\/factory approve\./);
  assert.match(stageHint({ id: "x", title: "Wait", kind: "human-other", prompt: "" }), /now in Wait\. Run \/factory next when it is done\./);
  assert.equal(stageHint({ id: "contract", title: "Contract", kind: "ask", prompt: "2-contract.md" }), "", "a prompt speaks for itself");
  assert.equal(stageHint({ id: "lint", title: "Lint", kind: "command", prompt: "", run: "npm run lint" }), "", "a command stage runs and reports");
});

test("testcheckNote: the result of a test check, said to the human (#32)", () => {
  assert.deepEqual(testcheckNote("change", { state: "done", findings: [] }), { text: "factory: the quick test check found no test that cannot pass. Continue with /factory next.", level: "info" });
  const bad = testcheckNote("change", { state: "done", findings: ["t.js:3 - 2 and 3"] });
  assert.equal(bad.level, "warning"); assert.match(bad.text, /cannot pass:\n- t\.js:3 - 2 and 3\nFix the tests/);
  assert.match(testcheckNote("change", { state: "failed", findings: ["x"] }).text, /no clear answer\. Run \/factory testcheck again/);
  // #199 point 7: a reference that was stopped at a limit adds the early warning to whatever the check found, and makes it a warning
  const big = testcheckNote("new", null, { ok: true, rate: 100, mutants: 4, tooBig: "it reached its time limit of 20 min" } as any);
  assert.equal(big.level, "warning"); assert.match(big.text, /^factory: the test check passed[\s\S]*\nEarly warning about size: the reference worker did not finish in one session \(it reached its time limit of 20 min\)/);
  assert.match(testcheckNote("new", null, { notBuilt: "it timed out", tooBig: "t" } as any).text, /the reference worker wrote nothing \(it timed out\)[\s\S]*Early warning about size/);
  assert.doesNotMatch(testcheckNote("new", null, { interrupted: true, tooBig: "t" } as any).text, /Early warning/);
  assert.match(testcheckNote("change", null).text, /no clear answer/);
  assert.deepEqual(testcheckNote("new", null, { ok: true, rate: 90, mutants: 10 }), { text: "factory: the test check passed: the reference passes every test, and the tests caught 90% of 10 mutants. Continue with /factory next.", level: "info" });
  const red = testcheckNote("new", null, { ok: false, rate: 50, mutants: 4, failing: ["a.test.mjs: boom"], survivors: ["src/a.js:3 x", "b", "c", "d", "e", "f"] });
  assert.equal(red.level, "warning");
  assert.match(red.text, /did not pass \(50% of 4 mutants caught; 80% needed\):\n- the reference fails a\.test\.mjs: boom\n- a mutant survived: src\/a\.js:3 x/);
  assert.equal(red.text.match(/a mutant survived/g)!.length, 5, "at most five survivors");
  assert.match(testcheckNote("new", null, { ok: false }).text, /\(0% of 0 mutants caught; 80% needed\)\nStrengthen/);
  // #112: an interrupted check says so, and files left out of the bug planting are named, passed or not.
  assert.deepEqual(testcheckNote("new", null, { ok: false, interrupted: true }), { text: "factory: the test check was interrupted: pi ended while it ran. Run /factory testcheck again.", level: "warning" });
  assert.match(testcheckNote("new", null, { ok: true, rate: 90, mutants: 10, skipped: ["a.js: 1 line longer than 2000 characters"] }).text, /next\.\nNot read for bugs to plant:\n- a\.js: 1 line/);
  assert.match(testcheckNote("new", null, { ok: false, skipped: ["big.js: larger than 1000 kB"] }).text, /needed\)\nNot read for bugs to plant:\n- big\.js: larger than 1000 kB\nStrengthen/);
});

test("testList: the quick check names the test files, for a change too (#31)", () => {
  assert.equal(testList(project()), "- (no test files yet)");
  const ch = project({ "factory/tests.json": '{"run": "node {file}", "acceptance": ["test/a.test.mjs"], "characterisation": ["test/k.test.mjs"]}' });
  assert.equal(testList(ch), "- test/a.test.mjs\n- test/k.test.mjs");
  assert.match(stagePrompt("testsanity.md", { tests: testList(ch) }), /every one of these test files:\n- test\/a\.test\.mjs\n- test\/k\.test\.mjs\n/);
  assert.doesNotMatch(stagePrompt("testsanity.md", { tests: "" }), /factory\/acceptance/);
});

test("worktreeLinks: node_modules always, plus what the plan names, inside the project only (#40)", () => {
  assert.deepEqual(worktreeLinks(undefined), ["node_modules", ".venv", ".tools"]);   // #220: the bundles' tool folders too
  assert.deepEqual(worktreeLinks({ worktreeLinks: [".cache/", "./.venv", "node_modules", "../up", "/abs", "factory/x", ".git", 3] }), ["node_modules", ".venv", ".tools", ".cache"]);
  assert.deepEqual(worktreeLinkFaults({}), []);
  assert.deepEqual(worktreeLinkFaults({ worktreeLinks: ".cache" }), ['"worktreeLinks" must be a list of folders to link into each worktree, e.g. [".cache", ".venv"]']);
  assert.deepEqual(worktreeLinkFaults({ worktreeLinks: [".cache", "../x", ".worktrees/a"] }), [
    '"worktreeLinks": "../x" must be a path inside the project, outside factory/, .git and .worktrees', '"worktreeLinks": ".worktrees/a" must be a path inside the project, outside factory/, .git and .worktrees']);
  assert.ok(validatePlan(validProject({ ...validPlan(), worktreeLinks: ["/etc"] })).includes('"worktreeLinks": "/etc" must be a path inside the project, outside factory/, .git and .worktrees'));
});

describe("on autopilot a requirement quotes the request (#244)", () => {
  const request = "Add a `shout` function that returns its text in **capitals**.\nIt must keep  digits as they are.";
  test("inRequest: word for word, with case, Markdown marks, line breaks and quote marks aside; three words at least", () => {
    assert.equal(inRequest(request, '"returns its text in capitals."'), true);
    assert.equal(inRequest(request, "“It must keep digits as they are”"), true);
    assert.equal(inRequest(request, "… that returns its text ..."), true);
    assert.equal(inRequest(request, "in capitals. It must keep"), true, "a line break is a space");
    assert.equal(inRequest(request, "returns the text in capitals"), false, "another word");
    assert.equal(inRequest('Add a "shout" function now', "add a 'shout' function"), true, "a quote inside the quote is often written with the other mark");
    assert.equal(inRequest(request, "capitals"), false, "one word proves nothing");
    assert.equal(inRequest(request, ""), false); assert.equal(inRequest("", "x y z"), false);
    assert.equal(inRequest("Fix it", "fix it"), true, "a request shorter than three words is quoted whole");
    assert.equal(inRequest("Fix it", "it"), false);
  });
  const contract = ["# Contract", "## Requirements", "- R1. shout(\"a\") returns \"A\". From the request: \"returns its text in capitals\"", "- **R2.** shout(\"a1\") returns \"A1\".", "  From the request: \"It must keep digits as they are.\"",
    "- R3. shout(\"\") returns \"\". From the request: \"an empty text stays empty\"", "R4. shout is fast: 1 ms", "## Out of scope", "- R9. not a requirement"].join("\n");
  test("requirementBlocks: each requirement with the lines under it, inside Requirements only", () => {
    assert.deepEqual(requirementBlocks(contract).map((b) => b.id), ["R1", "R2", "R3", "R4"]);
    assert.match(requirementBlocks(contract)[1].text, /A1"\.\n  From the request/);
    assert.deepEqual(requirementBlocks("## Requirements\nsome words first\n- R1. x"), [{ id: "R1", text: "- R1. x" }]);
  });
  test("#278 the light change's examples pass the checks they explain: the note with numbered requirements, and its test list", async () => {
    const note = noteExample(request, "light");
    for (const h of CHANGE_HEADS) assert.match(note, new RegExp(`^## ${h}$`, "m"));
    assert.deepEqual(requirementSourceFaults(note, request), [], "each requirement quotes the request");
    assert.doesNotMatch(noteExample("", "light"), /From the request/);
    const dir = project({ [RESOLVED]: read(REPO, "flows/light-change/flow.json"), "factory/CONTRACT.md": note, "factory/tests.json": noteTestsExample("light"), "test/shout-marks.test.mjs": "// [R1] two marks\n" });
    const exec = fakeExec({ "shout-marks": { code: 1, out: "AssertionError" }, "test/text.test.mjs": { code: 0, out: "ok" } });
    const limits = { files: 8, noteLines: 80, tests: 3 };
    const stage = async () => { const p: string[] = []; for (const c of ["note", "new-tests", "size", "in-design", "tests-red", "nearby-green"]) p.push(...await CHECKS[c].run({ root: dir, exec, limits } as any)); return p; };
    assert.deepEqual(await stage(), []);
    assert.equal(ACTIONS["note-plan"](dir), true);
    assert.deepEqual(JSON.parse(read(dir, "factory/plan.json")).milestones[0].steps.map((x: any) => [x.id, x.files]), [["change", ["src/text.mjs"]]], "and the plan is written by code from it");
    assert.equal(leaveOf(dir, { files: 8 }), null);
    assert.match(shapeText(['CONTRACT.md "## Change" is empty', "factory/tests.json does not exist yet"], "change", { note: "light" }), /# Change: shout adds exclamation marks[^]*"acceptance": \[\n\s+"test\/shout-marks\.test\.mjs"/);
    // Why the task leaves, as a fact: the note's size first, then the design.
    write(dir, { "factory/design.json": DESIGN_JSON.replace("src/**", "lib/**") });
    assert.deepEqual(leaveOf(dir, { files: 8 }), { kind: "design", count: 1, text: "it changes src/text.mjs, which no module of the design (factory/design.json) owns, and a new module is a design decision" });
    assert.deepEqual(await stage(), ["This is more than a light change: it changes src/text.mjs, which no module of the design (factory/design.json) owns, and a new module is a design decision. It needs a bigger path"]);
    assert.equal(leaveOf(dir, { files: 0 })?.kind, "files");
  });
  test("the fix path's examples pass the checks they explain, and a fix is shown no plan or Discovery shape (#241, #246)", () => {
    const note = noteExample(request);
    assert.deepEqual(fixSourceFaults(note, request), []);
    const n = readFixNote(note);
    assert.deepEqual([n.files, n.nearby, noteLeaves(n)], [["src/text.mjs"], "node test/text.test.mjs", null]);
    for (const h of FIX_HEADS) assert.match(note, new RegExp(`^## ${h}$`, "m"));
    assert.doesNotMatch(noteExample(), /From the request/);
    assert.deepEqual(JSON.parse(noteTestsExample()), { run: "node {file}", acceptance: ["test/shout-digits.test.mjs"], characterisation: [], support: [] });
    const text = shapeText(['CONTRACT.md "## Cause" is empty', 'factory/tests.json lists 2 files under "acceptance". A fix has exactly one', 'plan.json "commands" lost the starter command "gates"', "factory/DISCOVERY.md is missing"], "change", { light: true, note: "fix", request });
    assert.equal(text, [`This is the shape the check expects of ${SHAPE_FILE.contract}, filled with an example of another task. Keep the shape; the content is this task's:\n\`\`\`\n${note.trimEnd()}\n\`\`\``,
      `This is the shape the check expects of ${SHAPE_FILE.tests}, filled with an example of another task. Keep the shape; the content is this task's:\n\`\`\`\n${noteTestsExample().trimEnd()}\n\`\`\``].join("\n\n"));
  });
  test("#254 on autopilot an existing test that asserts the bug quotes the request too", () => {
    const bug = '## Bug\nDigits are lost.\nFrom the request: "It must keep digits as they are."\n';
    const entry = (f: string, q: string) => `- \`${f}\`: \`assert shout("a1") == "A"\` is wrong.${q ? ` From the request: "${q}"` : ""}`;
    const note = (...lines: string[]) => `${bug}## Tests that assert the bug\n${lines.join("\n")}\n## Cause\nx\n`;
    assert.deepEqual(fixSourceFaults(note(entry("tests/test_a.py", "It must keep digits as they are."), entry("tests/test_b.py", "returns its text in capitals")), request), []);
    assert.deepEqual(fixSourceFaults(note("none"), request), []);
    assert.deepEqual(fixSourceFaults(note(entry("tests/test_a.py", ""), entry("tests/test_b.py", "returns its text in capitals")), request),
      ['The note\'s "## Tests that assert the bug" lists tests/test_a.py without a quote from the request. An existing test changes only where the request says today\'s behaviour is wrong: end its entry with From the request: "<that sentence, word for word>", or take the test out of the section.']);
    assert.match(fixSourceFaults(note(entry("tests/test_a.py", "It must keep digits as they are."), `${entry("tests/test_b.py", "")}\n  From the request: "digits should be dropped here"`), request)[0],
      /lists tests\/test_b\.py without a quote from the request \("digits should be dropped here" is not in it, word for word\)/);
  });
  test("fullRequest: the idea and the text of the project's files it names, so an issue kept in a file can be quoted", () => {
    const dir = project({ "SWE_ISSUE.md": "# The issue\n\nThe validator accepts a trailing newline.\n", "docs/more.txt": "second file", "factory/CONTRACT.md": "what planning wrote", "big.md": "x".repeat(200_001) });
    assert.equal(fullRequest("Resolve the issue described in SWE_ISSUE.md: fix it. See docs/more.txt, SWE_ISSUE.md again, gone.md, factory/CONTRACT.md, big.md and ../outside.md.", dir),
      "Resolve the issue described in SWE_ISSUE.md: fix it. See docs/more.txt, SWE_ISSUE.md again, gone.md, factory/CONTRACT.md, big.md and ../outside.md.\n\n# The issue\n\nThe validator accepts a trailing newline.\n\n\nsecond file");
    assert.equal(fullRequest("add a shout function", dir), "add a shout function");
    assert.equal(fullRequest("see SWE_ISSUE.md", ""), "see SWE_ISSUE.md");
    assert.deepEqual(requirementSourceFaults('## Requirements\n- R1. No newline. From the request: "The validator accepts a trailing newline."', fullRequest("Resolve the issue described in SWE_ISSUE.md", dir)), []);
  });
  test("fixSourceFaults (#241): the note of a fix quotes the report under Bug", () => {
    assert.deepEqual(fixSourceFaults('## Bug\nshout("a1") gives "A".\nFrom the request: "It must keep digits as they are."\n## Cause\nx', request), []);
    assert.deepEqual(fixSourceFaults('## Bug\nIt is slow. From the request: "it must be fast enough"\n## Cause\nx', request),
      ['The note\'s "## Bug" quotes nothing from the request ("it must be fast enough" is not in it, word for word). End it with a line From the request: "<the sentence of the report that describes the bug, word for word>".']);
    assert.deepEqual(fixSourceFaults('## Cause\nFrom the request: "It must keep digits as they are."', request),
      ['The note\'s "## Bug" quotes nothing from the request. End it with a line From the request: "<the sentence of the report that describes the bug, word for word>".']);
  });
  test("requirementSourceFaults: a quote that is in the request passes, a missing or invented one is refused with what to do", () => {
    assert.deepEqual(requirementSourceFaults(contract, request), [
      'R3 quotes nothing from the request ("an empty text stays empty" is not in it, word for word). Quote the sentence it comes from, or move it to Not doing.',
      "R4 quotes nothing from the request. Quote the sentence it comes from, or move it to Not doing."]);
    assert.deepEqual(requirementSourceFaults("## Change: x\n### Requirements\n- R7. y. From the request: \"keep digits as they are\"", request), []);
  });
  test("withNotDoing: the lines go under Not doing, else Out of scope, else a new section; once", () => {
    const full = withNotDoing("# C\n## Out of scope\nSpanish.\n\n## Seams\nx\n", ["Should it  also\nwhisper?"]);
    assert.equal(full, "# C\n## Out of scope\nSpanish.\n- Not in the request, left out: Should it also whisper?\n\n## Seams\nx\n");
    assert.equal(withNotDoing(full, ["Should it also whisper?"]), full, "not twice");
    assert.equal(withNotDoing("## Task\nt\n### Not doing\n- a\n", ["b?"]), "## Task\nt\n### Not doing\n- a\n- Not in the request, left out: b?\n");
    assert.equal(withNotDoing("## Task\nt", ["b?"]), "## Task\nt\n\n## Not doing\n- Not in the request, left out: b?\n");
    assert.equal(withNotDoing("## Not doing\n\n## Requirements\n- R1. x\n", ["b?"]), "## Not doing\n- Not in the request, left out: b?\n\n## Requirements\n- R1. x\n");
  });
});

describe("the expected shape as a filled example (#246)", () => {
  const ex = fakeExec({ npm: { code: 0, out: "" }, "greet-keeps": { code: 0, out: "" } });   // every other command fails: the new test is red
  const tests = { "test/shout.test.mjs": "// [R1] [R2] [R3]\n", "test/greet-keeps.test.mjs": "// [K1]\n" };
  const base = () => { const p = validPlan(); delete p.milestones; delete p.tryout; return p; };
  test("every example passes the check of its file, so the example and the check cannot drift apart", async () => {
    // A new product: the contract, and the part of the plan that planning writes on top of the starter.
    const n = project({ "factory/CONTRACT.md": contractExample("new"), "tools/lint.mjs": "", "factory/acceptance/m1-shout.test.mjs": "// [R1] [R2] [R3]\n",
      "factory/plan.json": JSON.stringify({ ...base(), ...planExample("new") }) });
    assert.deepEqual(await checkStage(n, "contract", ex), []);
    assert.deepEqual(validatePlan(n), []);
    // A change: Discovery, the contract, tests.json and the plan.
    const change = { ...base(), mode: "change", approved: [...validPlan().approved, "factory/tests.json", "factory/DISCOVERY.md", "test/**"], locked: [...validPlan().locked, "test/**"], ...planExample("change") };
    const c = project({ "factory/planning.json": '{"mode":"change"}', "factory/DISCOVERY.md": discoveryExample(), "factory/CONTRACT.md": contractExample("change"), "factory/tests.json": testsExample(), "tools/lint.mjs": "", ...tests });
    assert.deepEqual(await checkStage(c, "discovery", ex), []);
    assert.deepEqual(await checkStage(c, "contract", ex), []);
    assert.deepEqual(await checkStage(c, "tests", ex), []);
    write(c, { "factory/plan.json": JSON.stringify(change) });
    assert.deepEqual(validatePlan(c), []);
    // The light path's short contract, and a contract on autopilot, where each requirement quotes the request (#244).
    const l = project({ "factory/CONTRACT.md": contractExample("new", { light: true }), "tools/lint.mjs": "", "factory/acceptance/m1-shout.test.mjs": "x", "factory/plan.json": JSON.stringify({ ...base(), ...planExample("new") }) });
    assert.deepEqual(await checkLight(l, ex), []);
    const request = 'Add a "shout" function to the text helpers.\nIt returns its text in capitals and leaves digits alone, whatever the length of the text is.';
    assert.deepEqual(requirementSourceFaults(contractExample("change", { request }), request), []);
    assert.match(contractExample("new", { request }), /- R1\. .* From the request: "Add a 'shout' function to the text helpers\. It returns its text"\n/, "the first twelve words");
    assert.doesNotMatch(contractExample("new", { request: "  " }), /From the request/);
  });
  test("the examples are built from the lists the checks read", () => {
    for (const h of CONTRACT_HEADS.change) assert.ok(contractExample("change").includes(`\n## ${h}\n`), h);
    for (const h of CONTRACT_HEADS.new) assert.ok(contractExample("new").includes(`\n## ${h}\n`), h);
    assert.deepEqual([...contractExample("new", { light: true }).matchAll(/^## (.+)$/gm)].map((m) => m[1]), LIGHT_HEADS);
    assert.deepEqual([...discoveryExample().matchAll(/^- (\w+): /gm)].map((m) => m[1]).slice(0, 4), ["install", "build", "test", "lint"]);
  });
  test("shapeOf: the file a problem is about, by its wording", () => {
    const cases: [string, string | null][] = [
      ["plan.json has no milestones", "plan"], ['"approved" must include factory/tests.json', "plan"], ["M1: the gate runs no file from factory/acceptance/", "plan"], ["A milestone lacks id, goal or gate: {}", "plan"], ["M1: a step lacks id, goal or files", "plan"],
      ['factory/tests.json "run" must contain {file}', "tests"], ["The contract has 2 must-not-change items, but factory/tests.json lists no characterisation tests", "tests"],
      ['CONTRACT.md has no "## Seams" section', "contract"], ["Only 2 numbered requirements (R1., R2., …)", "contract"], ["Requirement numbering jumps at R4 (expected R3)", "contract"], ["R2 has no concrete example (input → output)", "contract"],
      ["R6 quotes nothing from the request. Quote the sentence it comes from, or move it to Not doing.", "contract"], ["Must-not-change numbering jumps at K3 (expected K2)", "contract"],
      ['DISCOVERY.md "## Commands" has no "lint:" line (write `the command`, or none)', "discovery"],
      ["t/a.mjs passes although nothing is changed yet, so it tests nothing new", null], ["pi has not finished this stage yet", null],
    ];
    for (const [text, shape] of cases) assert.equal(shapeOf(text), shape, text);
  });
  test("shapeText: one example per file the problems name, none for a problem that is not about a file's form", () => {
    assert.equal(shapeText(["t/a.mjs passes although nothing is changed yet, so it tests nothing new"], "change"), "");
    const one = shapeText(['CONTRACT.md has no "## Seams" section', "R2 has no concrete example (input → output)"], "change");
    assert.equal(one, `This is the shape the check expects of factory/CONTRACT.md, filled with an example of another task. Keep the shape; the content is this task's:\n\`\`\`\n${contractExample("change").trimEnd()}\n\`\`\``);
    const two = shapeText(["plan.json has no milestones", 'factory/tests.json lists no acceptance test files', 'DISCOVERY.md has no "## Stack" section'], "change");
    assert.deepEqual([...two.matchAll(/expects of (\S+),/g)].map((m) => m[1]), [SHAPE_FILE.plan, SHAPE_FILE.tests, SHAPE_FILE.discovery]);
    assert.match(two, /"baseline": \{\n\s+"run": "node --test test\/greet-keeps\.test\.mjs"[\s\S]*Keep every other key that is in factory\/plan\.json now/);
    assert.match(shapeText(["plan.json has no milestones"], "new"), /"gate": "node factory\/acceptance\/m1-shout\.test\.mjs"/);
    assert.match(shapeText(['CONTRACT.md has no "Task" section'], "new", { light: true, request: "add a shout function" }), /## Not doing\n[\s\S]*From the request: "add a shout function"/);
  });
});

describe("the solution design's checks (#277)", () => {
  const mod = (id: string, files: string[], uses: string[] = [], requirements: string[] = [], more: Record<string, unknown> = {}) => ({ id, files, does: `does ${id}`, uses, requirements, ...more });
  const design = (modules: unknown[], more: Record<string, unknown> = {}) => JSON.stringify({ modules, external: [], decisions: [], ...more });
  const run = (name: string, root: string) => CHECKS[name].run({ root, exec: fakeExec({}) } as any) as string[];
  const TIERS = [mod("ui", ["src/ui/**"], ["api"], ["R1"]), mod("api", ["src/api/**"], ["data"], ["R2"]), mod("data", ["src/data/**"], [], ["R3"])];
  const TABLE = { from: "ts-three-tier@1.1.0", layers: { ui: "src/ui/**", api: "src/api/**", data: "src/data/**" }, allow: [["ui", "api"], ["api", "data"]] };
  const DECIDED = { "factory/draft/DECISIONS.md": "## Decisions\n1. Bundle: `ts-three-tier@1.1.0`, because it is a web app\n" };

  test("every design check passes without a design: only design-valid says that the file is missing", () => {
    const dir = validProject();
    assert.deepEqual(run("design-valid", dir), ["factory/design.json does not exist yet"]);
    for (const c of ["design-covers-contract", "design-fits-bundle", "design-fits-project", "plan-follows-design", "in-design"]) assert.deepEqual(run(c, dir), [], c);
    assert.deepEqual(run("plan-follows-design", project({ "factory/design.json": DESIGN_JSON })), [], "and without a plan there is nothing to follow yet");
  });

  test("design-covers-contract: a requirement and a seam's file without a module are named", () => {
    const contract = CONTRACT.replace(/## Seams\n/, "## Seams\n\n- `bin/calc.mjs` prints the sum\n");
    assert.notEqual(contract, CONTRACT);
    const dir = project({ "factory/CONTRACT.md": contract, "factory/design.json": design([mod("code", ["src/**"], [], ["R1", "R2"])]) });
    const p = run("design-covers-contract", dir);
    assert.equal(p.length, 2, JSON.stringify(p));
    assert.match(p.join("\n"), /R3/); assert.match(p.join("\n"), /bin\/calc\.mjs/);
    write(dir, { "factory/design.json": design([mod("code", ["src/**", "bin/**"], [], ["R1", "R2", "R3"])]) });
    assert.deepEqual(run("design-covers-contract", dir), []);
    write(dir, { "factory/CONTRACT.md": CONTRACT.replace(/## Seams\n[\s\S]*?(?=\n## |$)/, "") });
    assert.deepEqual(run("design-covers-contract", dir), [], "a contract without seams asks for no seam file");
  });

  test("design-fits-bundle: the layers are those of the bundle the interview chose, or of the plan's bundles", () => {
    assert.equal(decidedBundle(project(DECIDED)), "ts-three-tier@1.1.0");
    assert.equal(decidedBundle(project()), "");
    const dir = project({ ...DECIDED, "factory/design.json": design(TIERS) });
    assert.deepEqual(run("design-fits-bundle", dir), []);
    write(dir, { "factory/design.json": design([mod("ui", ["src/ui/**"], ["data"]), mod("data", ["src/data/**"]), mod("wide", ["src/ui/x/**", "src/api/**"])]) });
    assert.deepEqual(run("design-fits-bundle", dir), [
      'module "ui" (layer ui) uses "data" (layer data), and the bundle ts-three-tier allows only: ui → api, api → data',
      'module "wide" lies in the layers ui and api of the bundle ts-three-tier: a module belongs to one layer, so split it']);
    // A bundle without layers asks nothing, and so does a project that names no bundle.
    assert.deepEqual(run("design-fits-bundle", designedProject({ bundles: ["js-plain@1.0.0"] })), []);
    assert.deepEqual(run("design-fits-bundle", project({ "factory/design.json": design(TIERS) })), []);
  });

  test("design-fits-project: modules that exist are there, new ones are not, and Discovery's change areas have a module", () => {
    const dir = project({ "src/greet.mjs": "", "lib/helpers/h.mjs": "", "factory/DISCOVERY.md": "## Change areas\n- `src/greet.mjs`: the greeting\n- `lib/helpers`: helpers\n",
      "factory/design.json": design([mod("greet", ["src/greet.mjs"], [], [], { new: true }), mod("shout", ["src/shout.mjs"])]) });
    assert.deepEqual(run("design-fits-project", dir), [
      'module "greet" is marked new, and the project already has files under src/greet.mjs: describe it as a module that exists',
      'module "shout" is said to exist, and nothing in the project matches src/shout.mjs: give the files it has today, or mark it "new": true',
      "Discovery names lib/helpers as a change area, and no module of the design owns it"]);
    write(dir, { "factory/design.json": design([mod("greet", ["src/greet.mjs", "lib/**"]), mod("shout", ["src/shout.mjs"], [], [], { new: true })]) });
    assert.deepEqual(run("design-fits-project", dir), []);
    assert.deepEqual(run("design-fits-project", project({ "factory/design.json": design([mod("a", ["src/**"], [], [], { new: true })]) })), [], "no Discovery, nothing to cover");
  });

  test("plan-follows-design: step files have a module, the design files are approved, and the layer table is the design's", () => {
    const steps = (files: string[]) => ({ milestones: [{ ...validPlan().milestones[0], steps: [{ id: "a", goal: "g", files }] }] });
    const dir = designedProject({ ...steps(["src/a.js", "docs/x.md"]), approved: validPlan().approved.filter((f: string) => !/design|DESIGN/.test(f)) });
    assert.deepEqual(run("plan-follows-design", dir), [
      `step "a" of M1 writes docs/x.md, which no module of the design owns. Put the file where its module is, or add it to the design (factory/design.json)`,
      '"approved" must include factory/design.json: the design is part of what the human approves',
      '"approved" must include factory/DESIGN.md: the design is part of what the human approves']);
    // Modules that are folders, on a bundle that can carry a table of its own: the plan's derive is the design's, written by code.
    const tiers = designedProject(steps(["src/ui/a.ts"]), { ...DECIDED, "factory/design.json": design(TIERS) });
    assert.deepEqual(designDerive(tiers), TABLE);
    assert.deepEqual(run("plan-follows-design", tiers), [`"derive" must be the design's modules, so that every gate checks the imports between them. Write exactly: "derive": ${JSON.stringify(TABLE)}`]);
    write(tiers, { "factory/plan.json": JSON.stringify(validPlan({ ...steps(["src/ui/a.ts"]), bundles: ["project@1.0.0"], derive: TABLE })) });
    assert.deepEqual(run("plan-follows-design", tiers), []);
    assert.deepEqual(designDerive(tiers), TABLE, "the base bundle is read from the plan's derive once it is there");
    // No table: one module, or a bundle that cannot carry one.
    assert.equal(designDerive(designedProject({}, DECIDED)), null);
    assert.equal(designDerive(designedProject({ bundles: ["js-plain@1.0.0"] }, { "factory/design.json": design(TIERS) })), null);
    assert.equal(designDerive(project()), null);
  });

  test("in-design: a fix or a light change that leaves the design's modules goes to the full path", () => {
    const flow = (id: string) => read(REPO, `flows/${id}/flow.json`);
    const note = "## Bug\nx\n## Cause\ny\n## Files\n- `src/a.js`: the sum\n- `scripts/new.js`: a helper\n";
    const fix = project({ [RESOLVED]: flow("fix"), "factory/CONTRACT.md": note, "factory/design.json": DESIGN_JSON, "src/a.js": "", "scripts/new.js": "" });
    assert.deepEqual(run("in-design", fix), ["This is more than a fix: it changes scripts/new.js, which no module of the design (factory/design.json) owns, and a new module is a design decision. It needs a bigger path"]);
    const light = designedProject({ milestones: [{ ...validPlan().milestones[0], steps: [{ id: "a", goal: "g", files: ["src/a.js", "tools2/x.js"] }] }] }, { [RESOLVED]: flow("light") });
    assert.deepEqual(run("in-design", light), ["This is more than a light change: it changes tools2/x.js, which no module of the design (factory/design.json) owns, and a new module is a design decision. It needs a bigger path"]);
    assert.deepEqual(run("in-design", designedProject({}, { [RESOLVED]: flow("light") })), []);
    // A plan that is not whole yet names no files: nothing to hold, and nothing thrown.
    for (const milestones of [undefined, [{ id: "M1" }], [{ id: "M1", steps: [{ id: "a" }] }]]) assert.deepEqual(run("in-design", designedProject({ milestones }, { [RESOLVED]: flow("light") })), []);
    assert.equal(run("plan-follows-design", designedProject({ approved: undefined })).length, 2, "a plan without an approved list is told both design files");
  });

  test("the design page is written again at every stage check, and the design's shape is shown as a filled example", async () => {
    const dir = designedProject();
    await checkStage(dir, "design", fakeExec({}));
    assert.match(read(dir, "factory/DESIGN.md"), /^# Design\n[\s\S]*\| code \| `src\/\*\*`/);
    assert.equal(shapeOf("factory/design.json does not exist yet"), "design");
    assert.match(shapeText(["factory/design.json does not exist yet"], "new"), /"modules": \[/);
  });
});
