// Flows as data (issue #45): the planning stages come from flows/<id>/flow.json, resolved by flow.ts.
// Run: npm test
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_STAGES, FLOWS, INSTALLED_FLOWS, KINDS, MODE_FLOWS, pathFlows, PROJECT_FLOW, RESOLVED, cmd, flowFaults, flowPipeline, projectRaw, startFlow, flowFor, loaderFor, projectFlow, readFlow, resolveFlow, resolveFor, validateFlow, type Flow } from "../../../src/flow/flow.ts";
import { CHECKS, checkStage, promptFor, stagesFor } from "../../../src/planning/planning.ts";
import { REPO, fakeExec, project } from "../../helpers.ts";
/** Every flow the factory ships that planning can start on: one per mode, and the shorter paths (#269). */
const SHIPPED = [...Object.values(MODE_FLOWS), ...pathFlows().map((f) => `${f.id}@${f.version}`)];

const raw = (id: string, stages: any[], extra: any = {}) => ({ id, version: "1.0.0", title: id, stages, ...extra });
const loader = (flows: any[]) => (ref: string) => { const f = flows.find((x) => `${x.id}@${x.version}` === ref); if (!f) throw new Error(`no ${ref}`); return f; };

describe("the shipped flows", () => {
  test("each mode's flow is today's stage list, with today's prompts", () => {
    assert.deepEqual(flowFor("new").stages.map((s) => [s.id, s.prompt]), [
      ["interview", "1-interview.md"], ["contract", "2-contract.md"], ["design", "design.md"], ["tests", "3-tests.md"], ["testcheck", ""], ["plan", "5-plan.md"], ["approve", ""]]);
    assert.deepEqual(flowFor("change").stages.map((s) => [s.id, s.prompt]), [["discovery", "0-discovery.md"],
      ["interview", "1-interview-change.md"], ["contract", "2-contract-change.md"], ["design", "design-change.md"], ["tests", "3-tests-change.md"], ["testcheck", ""], ["plan", "5-plan-change.md"], ["approve", ""]]);
    assert.deepEqual(stagesFor("change"), flowFor("change").stages);
    assert.equal(promptFor("plan", "change"), "5-plan-change.md");
  });
  test("they have no faults: every check exists, every prompt file exists, every kind is known", () => {
    for (const ref of SHIPPED) {
      const f = resolveFlow(readFlow(ref));
      assert.deepEqual(flowFaults(f, Object.keys(CHECKS), (p) => existsSync(join(REPO, "stages", p))), [], ref);
    }
  });
  test("every check the engine knows is used by a shipped flow and says what it checks", () => {
    const used = new Set(SHIPPED.flatMap((r) => resolveFlow(readFlow(r)).stages.flatMap((s) => s.checks)));
    for (const [name, c] of Object.entries(CHECKS)) { assert.ok(used.has(name), name); assert.ok(c.about.length > 10, name); }
  });
  test("the stages are of the five kinds: four that somebody works on or accepts, and the engine's own (#269)", () => {
    assert.deepEqual(flowFor("change").stages.map((s) => s.kind), ["ask", "ask", "ask", "ask", "ask", "agent", "ask", "human"]);
    assert.deepEqual([...KINDS], ["ask", "agent", "command", "engine", "human"]);
    assert.deepEqual(resolveFlow(readFlow("fix@1.0.0")).stages.map((s) => [s.id, s.kind, s.action]), [["fix", "ask", undefined], ["plan", "engine", "note-plan"], ["approve", "human", undefined]]);
  });
});

describe("readFlow", () => {
  test("refuses a bad reference, a missing flow and a different version", () => {
    assert.throws(() => readFlow("standard"), /is not a flow reference/);
    assert.throws(() => readFlow("nope@1.0.0"), /flow "nope" does not exist/);
    assert.throws(() => readFlow("standard@2.0.0"), /flow "standard" is version 1.0.0, not 2.0.0/);
  });
  test("reads from another folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "flows-")); mkdirSync(join(dir, "mine"));
    writeFileSync(join(dir, "mine", "flow.json"), JSON.stringify(raw("mine", [{ id: "a" }])));
    assert.equal(readFlow("mine@1.0.0", dir).id, "mine");
    assert.equal(FLOWS.endsWith("flows"), true);
  });
});

describe("resolveFlow", () => {
  const parent = raw("base", [{ id: "a", title: "A", kind: "ask", prompt: "a.md", produces: "A.md", checks: ["x"] }, { id: "b", title: "B", kind: "human", checks: [] }]);
  test("a flow without extends gets every field filled in", () => {
    assert.deepEqual(resolveFlow(raw("solo", [{ id: "s" }])).stages, [{ id: "s", title: "s", kind: "ask", prompt: "", produces: "", checks: [] }]);
  });
  test("a child changes a stage, adds checks without repeating them, and adds stages before one or at the end", () => {
    const child = raw("child", [
      { id: "a", title: "A2", prompt: "a2.md", checks: ["x", "y"] },
      { id: "b", kind: "agent", produces: "B.md" },
      { id: "first", before: "a", kind: "command", checks: ["z"] },
      { id: "last", title: "Last" },
    ], { extends: "base@1.0.0" });
    const f = resolveFlow(child, loader([parent]));
    assert.equal(f.extends, "base@1.0.0");
    assert.deepEqual(f.stages.map((s) => s.id), ["first", "a", "b", "last"]);
    assert.deepEqual(f.stages[1], { id: "a", title: "A2", kind: "ask", prompt: "a2.md", produces: "A.md", checks: ["x", "y"] });
    assert.deepEqual(f.stages[2], { id: "b", title: "B", kind: "agent", prompt: "", produces: "B.md", checks: [] });
    assert.deepEqual(f.stages[0].checks, ["z"]);
    assert.deepEqual(parent.stages[0].checks, ["x"], "the parent is not changed");
  });
  test("a child cannot drop a parent's check: it is still there", () => {
    const f = resolveFlow(raw("child", [{ id: "a", checks: [] }], { extends: "base@1.0.0" }), loader([parent]));
    assert.deepEqual(f.stages[0].checks, ["x"]);
  });
  test("a chain resolves through every parent; a cycle and a bad `before` are refused", () => {
    const mid = raw("mid", [{ id: "m" }], { extends: "base@1.0.0" });
    const leaf = raw("leaf", [{ id: "l", before: "m" }], { extends: "mid@1.0.0" });
    assert.deepEqual(resolveFlow(leaf, loader([parent, mid])).stages.map((s) => s.id), ["a", "b", "l", "m"]);
    const loopA = raw("la", [], { extends: "lb@1.0.0" }); const loopB = raw("lb", [], { extends: "la@1.0.0" });
    assert.throws(() => resolveFlow(loopA, loader([loopA, loopB])), /flow la@1.0.0 → lb@1.0.0 → la@1.0.0 extends itself/);
    assert.throws(() => resolveFlow(raw("c", [{ id: "n", before: "zz" }], { extends: "base@1.0.0" }), loader([parent])), /stage "n" goes before "zz", which base does not have/);
  });
  test("the default loader reads the shipped flows", () => {
    assert.deepEqual(resolveFlow(raw("mine", [{ id: "extra", before: "approve" }], { extends: "standard@1.0.0" })).stages.map((s) => s.id).slice(-3), ["plan", "extra", "approve"]);
  });
});

describe("flowFaults", () => {
  test("names duplicate stages, unknown kinds, unknown checks and missing prompts", () => {
    const f = resolveFlow(raw("bad", [{ id: "a", checks: ["known", "ghost"], prompt: "here.md" }, { id: "a", kind: "dance", prompt: "gone.md" }]));
    assert.deepEqual(flowFaults(f, ["known"], (p) => p === "here.md"), [
      'stage "a" names the check "ghost", which does not exist',
      'stage "a" appears twice',
      'stage "a" has kind "dance"; a stage is ask, agent, command, engine, human',
      'stage "a" sends the prompt gone.md, which does not exist',
    ]);
  });
});

describe("checkStage runs the stage's named checks", () => {
  const ex = fakeExec({});
  test("a stage the flow does not have checks nothing", async () => {
    assert.deepEqual(await checkStage(project(), "discovery", ex), []);
    assert.deepEqual(await checkStage(project(), "nope", ex), []);
  });
  test("a check name the engine does not know is reported, and the other checks still run", async () => {
    const saved = CHECKS["contract-not-vague"]; delete CHECKS["contract-not-vague"];
    try {
      const p = await checkStage(project({ "factory/CONTRACT.md": "# C\n" }), "contract", ex);
      assert.ok(p.includes('the flow names the check "contract-not-vague", which does not exist'));
      assert.ok(p.includes('CONTRACT.md has no "## Problem" section'));
    } finally { CHECKS["contract-not-vague"] = saved; }
  });
});

describe("halts and ifClean", () => {
  const ex = fakeExec({});
  // Each check is swapped for a stand-in that records that it ran; the flags under test are the real ones.
  const stub = async (names: Record<string, string[]>, body: (ran: string[]) => Promise<void>) => {
    const saved = Object.fromEntries(Object.keys(names).map((n) => [n, CHECKS[n].run])); const ran: string[] = [];
    for (const [n, out] of Object.entries(names)) CHECKS[n].run = () => { ran.push(n); return out; };
    try { await body(ran); } finally { for (const [n, run] of Object.entries(saved)) CHECKS[n].run = run; }
  };
  test("a halting check that finds something stops the stage's later checks", async () => {
    await stub({ "tests-exist": ["none"], "tests-cover-requirements": [], "tests-fail-first": [] }, async (ran) => {
      assert.deepEqual(await checkStage(project(), "tests", ex), ["none"]);
      assert.deepEqual(ran, ["tests-exist"]);
    });
    await stub({ "contract-exists": ["missing"], "contract-sections": [], "requirements-numbered": [], "contract-not-vague": [], "requirements-examples": [] }, async (ran) => {
      assert.deepEqual(await checkStage(project(), "contract", ex), ["missing"]);
      assert.deepEqual(ran, ["contract-exists"]);
    });
  });
  test("an ifClean check runs only when nothing was found before it", async () => {
    const design = { "design-valid": [], "design-covers-contract": [], "design-fits-bundle": [], "design-fits-project": [], "plan-follows-design": [] };
    const all = { "plan-bundles": [], "plan-valid": [], "bundle-self-test": [], "plan-tryout": [], "plan-baseline": [], ...design };
    const change = () => project({ "factory/planning.json": JSON.stringify({ mode: "change" }) });
    await stub({ ...all, "plan-valid": ["bad"] }, async (ran) => {
      assert.deepEqual(await checkStage(change(), "plan", ex), ["bad"]);
      assert.deepEqual(ran, ["plan-bundles", "plan-valid", "plan-tryout", ...Object.keys(design)]);
    });
    await stub(all, async (ran) => {
      assert.deepEqual(await checkStage(change(), "plan", ex), []);
      assert.deepEqual(ran, ["plan-bundles", "plan-valid", "bundle-self-test", "plan-tryout", "plan-baseline", ...Object.keys(design)]);
    });
  });
});

describe("a project's flow (#46)", () => {
  const std = () => flowFor("new");
  test("loaderFor reads the project's copy in tools/flow/ first, then the shipped flows", () => {
    const mine = { id: "standard", version: "1.0.0", title: "Mine", stages: [{ id: "x" }] };
    const dir = project({ [`${INSTALLED_FLOWS}/standard/flow.json`]: JSON.stringify(mine) });
    assert.equal(loaderFor(dir)("standard@1.0.0").title, "Mine");
    assert.equal(loaderFor(project())("standard@1.0.0").title, "New product");
    assert.throws(() => loaderFor(project())("bad"), /is not a flow reference/);
    const child = { id: "child", version: "1.0.0", title: "c", extends: "standard@1.0.0", stages: [{ id: "y", before: "x" }] };
    assert.deepEqual(resolveFor(project({ [`${INSTALLED_FLOWS}/standard/flow.json`]: JSON.stringify(mine), [`${INSTALLED_FLOWS}/child/flow.json`]: JSON.stringify(child) }), "child@1.0.0").stages.map((s) => s.id), ["y", "x"]);
  });
  test("projectFlow: the resolved copy when planning has started, else the mode's flow; an unreadable copy falls back", () => {
    assert.deepEqual(projectFlow(project(), "change"), flowFor("change"));
    const own = { ...std(), title: "own" };
    assert.equal(projectFlow(project({ [RESOLVED]: JSON.stringify(own) }), "new").title, "own");
    assert.deepEqual(projectFlow(project({ [RESOLVED]: "{" }), "new"), std());
  });
});

describe("validateFlow (#46)", () => {
  const names = Object.keys(CHECKS); const exists = () => true;
  const v = (f: Flow) => validateFlow(f, names, exists);
  const without = (id: string) => ({ ...flowFor("new"), stages: flowFor("new").stages.filter((s) => s.id !== id) });
  const edit = (id: string, change: any) => ({ ...flowFor("new"), stages: flowFor("new").stages.map((s) => (s.id === id ? { ...s, ...change } : s)) });
  test("the shipped flows keep every rule", () => {
    for (const ref of SHIPPED) assert.deepEqual(v(resolveFlow(readFlow(ref))), [], ref);
    assert.deepEqual([...CORE_STAGES], ["contract", "design", "tests", "testcheck", "plan", "approve"]);
  });
  test("each core stage left out names its rule", () => {
    assert.deepEqual(v(without("contract")), ['R2: this flow has no "contract" stage, so there are no numbered requirements to test']);
    assert.deepEqual(v(without("design")), ['R1: this flow has no "design" stage, so nobody approves the modules the plan\'s files belong to']);
    assert.deepEqual(v(without("tests")), ['R2: this flow has no "tests" stage, so no requirement gets a test']);
    assert.deepEqual(v(without("testcheck")), ['R3: this flow has no "testcheck" stage, so no test would be tested']);
    assert.deepEqual(v(without("plan")), ['R1: this flow has no "plan" stage, so nothing says which files are approved and locked']);
    assert.deepEqual(v(without("approve")), ['R8: this flow has no "approve" stage, so nobody would approve before the build']);
  });
  test("core stages out of order, a stage after approve, or a machine that approves are refused (R8)", () => {
    const f = flowFor("new"); const [i, c, d, t, tc, p, a] = f.stages;
    assert.deepEqual(v({ ...f, stages: [i, t, c, d, tc, p, a] }), ["R8: the stages contract, design, tests, testcheck, plan, approve must come in that order"]);
    assert.deepEqual(v({ ...f, stages: [t, c, d, tc, p, a] }), ["R8: the stages contract, design, tests, testcheck, plan, approve must come in that order"], "a core stage first in the flow counts too");
    assert.deepEqual(v({ ...f, stages: [i, c, d, t, tc, p, a, { ...i, id: "after" }] }), ['R8: "approve" must be the last stage, so nothing runs after the human approved']);
    assert.deepEqual(v(edit("approve", { kind: "agent" })), ['R8: "approve" must be a human stage, not agent: only a person approves']);
  });
  test("a core stage without the checks that hold its rule is refused", () => {
    assert.deepEqual(v(edit("contract", { checks: ["contract-exists"] })), ['R2: the "contract" stage needs the check requirements-numbered; without it the requirements would not have to be numbered']);
    assert.deepEqual(v(edit("tests", { checks: ["tests-exist", "tests-fail-first"] })), ['R2: the "tests" stage needs the check tests-cover-requirements or tests-change; without it a requirement could go without a test']);
    assert.deepEqual(v(edit("tests", { checks: ["tests-cover-requirements"] })), ['R3: the "tests" stage needs the check tests-fail-first or tests-change; without it a test could pass before anything is built']);
    assert.deepEqual(v(edit("design", { checks: ["design-covers-contract"] })), ['R1: the "design" stage needs the check design-valid; without it the design could be one that code cannot hold the plan to']);
    assert.deepEqual(v(edit("plan", { checks: [] })), ['R1: the "plan" stage needs the check plan-valid; without it a plan could leave files out of what is approved and locked',
      'R1: the "plan" stage needs the check plan-follows-design; without it the plan could write files that no module of the approved design owns']);
  });
  test("shape faults come first, marked shape", () => {
    assert.deepEqual(validateFlow(edit("interview", { checks: ["ghost"] }), names, exists), ['shape: stage "interview" names the check "ghost", which does not exist']);
  });
});

describe("a project's own flow (#47)", () => {
  const base = raw("base", [
    { id: "contract", title: "Contract", kind: "ask", prompt: "c.md", checks: ["a"], beforeAccept: ["echo base"], skills: ["s1"] },
    { id: "import", kind: "command", run: "old" },
  ], { hooks: { beforeCommit: ["lint"], on: { done: ["n1"], weird: ["w"] } }, pipeline: { add: [{ id: "sec", kind: "command", run: "x" }] } });
  test("a child adds checks, skills, hooks and build stages after its parent's, and may change a command", () => {
    const child = raw("child", [
      { id: "contract", checks: ["a", { run: "grep -q Owner CONTRACT.md" }, { run: "grep -q Owner CONTRACT.md" }], skills: ["s1", "s2"], beforeAccept: [{ run: "echo base" }, "echo mine"] },
      { id: "import", run: "new" },
    ], { extends: "base@1.0.0", hooks: { beforeCommit: [{ run: "lint" }, "licence"], on: { done: ["n2"], delivered: ["d"] } }, pipeline: { add: [{ id: "e2e", kind: "command", run: "y" }] } });
    const f = resolveFlow(child, loader([base]));
    const c = f.stages.find((s) => s.id === "contract")!;
    assert.deepEqual(c.checks, ["a", { run: "grep -q Owner CONTRACT.md" }]);
    assert.deepEqual(c.skills, ["s1", "s2"]);
    assert.deepEqual(c.beforeAccept, [{ run: "echo base" }, { run: "echo mine" }]);
    assert.equal(f.stages.find((s) => s.id === "import")!.run, "new");
    assert.deepEqual(f.hooks, { beforeCommit: [{ run: "lint" }, { run: "licence" }], on: { done: [{ run: "n1" }, { run: "n2" }], weird: [{ run: "w" }], delivered: [{ run: "d" }] } });
    assert.deepEqual(f.pipeline!.add.map((p) => p.id), ["sec", "e2e"]);
  });
  test("a child without hooks or build stages, of a parent without them, has none; untouched fields stay", () => {
    const parent = raw("p", [{ id: "contract", kind: "ask", prompt: "c.md", checks: [] }]);
    const f = resolveFlow(raw("c", [{ id: "contract", title: "Contract!" }, { id: "brief", before: "contract", skills: ["k"] }], { extends: "p@1.0.0" }), loader([parent]));
    assert.equal("hooks" in f, false); assert.equal("pipeline" in f, false);
    assert.deepEqual(f.stages[0], { id: "brief", title: "brief", kind: "ask", prompt: "", produces: "", checks: [], skills: ["k"] });
    assert.deepEqual(Object.keys(f.stages[1]).sort(), ["checks", "id", "kind", "produces", "prompt", "title"]);
    const g = resolveFlow(raw("c", [], { extends: "p@1.0.0", hooks: { on: {} } }), loader([parent]));
    assert.equal("hooks" in g, false);
  });
  test("the project flow file: none, a flow with defaults, and which flow planning starts with", () => {
    const dir = project();
    assert.equal(projectRaw(dir), null);
    assert.equal(startFlow(dir, "new").ref, "standard@1.0.0");
    assert.equal(startFlow(dir, "change").flow.stages[0].id, "discovery");
    mkdirSync(join(dir, "factory"), { recursive: true }); writeFileSync(join(dir, PROJECT_FLOW), JSON.stringify({ extends: "standard@1.0.0", stages: [{ id: "brief", before: "interview" }] }));
    assert.deepEqual(projectRaw(dir), { id: "project", version: "1.0.0", title: "This project's flow", stages: [{ id: "brief", before: "interview" }], extends: "standard@1.0.0" });
    const own = startFlow(dir, "new");
    assert.equal(own.ref, PROJECT_FLOW); assert.equal(own.flow.stages[0].id, "brief");
    assert.equal(startFlow(dir, "new", "standard@1.0.0").flow.stages[0].id, "interview", "a flow named on the command wins");
  });
  test("build stages: the flow's come after the plan's, and replace a plan stage with the same id", () => {
    const plan = [{ id: "review", n: 1 }, { id: "sec", n: 2 }];
    assert.deepEqual(flowPipeline(plan, null), plan);
    assert.deepEqual(flowPipeline(plan, {}), plan);
    assert.deepEqual(flowPipeline(plan, { pipeline: { add: [{ id: "sec", n: 3 }, { id: "e2e", n: 4 }] } }).map((s: any) => s.n), [1, 3, 4]);
  });
  test("cmd: a bare string is a command", () => {
    assert.deepEqual(cmd("x"), { run: "x" }); const c = { run: "y", timeoutSec: 3 }; assert.equal(cmd(c), c);
  });
  test("shape faults of what a project flow adds", () => {
    const st = (s: any) => ({ id: "x", title: "X", kind: "ask", prompt: "", produces: "", checks: [], ...s });
    const flow: Flow = { id: "f", version: "1.0.0", title: "f", stages: [
      st({ id: "own", checks: [{ run: "true" }, { run: " " }, { about: "no run" }] }),
      st({ id: "conv", kind: "command" }), st({ id: "conv2", kind: "command", run: "ok" }),
      st({ id: "agent", kind: "agent" }), st({ id: "testcheck", kind: "agent" }),
      st({ id: "sk", skills: ["here", "gone"], beforeAccept: ["", { run: "fine" }] }),
      st({ id: "approve", kind: "human", beforeAccept: ["x"] }),
    ], hooks: { beforeCommit: [{ run: "" }], on: { done: ["ok"], delivered: [""], nope: ["x"] } as any },
    pipeline: { add: [{ id: "a", kind: "command", run: "r" }, { id: "a", kind: "agent", prompt: "p.md" }, { kind: "agent", prompt: "gone.md" }, { id: "c", kind: "command" }, { id: "d", kind: "other" }] } };
    assert.deepEqual(flowFaults(flow, [], (f) => f === "p.md", (p) => p === "here"), [
      'stage "own" has a check without a command to run', 'stage "own" has a check without a command to run',
      'stage "conv" is a command stage without a command to run',
      'stage "agent" is an agent stage without a prompt',
      'stage "sk" uses the skill gone, which does not exist', 'stage "sk" has a beforeAccept hook without a command to run',
      'stage "approve" cannot have beforeAccept hooks: put them on "plan", or use hooks.on.approved',
      "a beforeCommit hook has no command to run",
      'a hook on "delivered" has no command to run',
      'hooks.on names the event "nope"; the events are approved, delivered, stage-blocked, done',
      'pipeline.add has a stage without an id, or the id "a" twice',
      'pipeline.add has a stage without an id, or the id "undefined" twice',
      'pipeline.add stage "undefined" needs kind "command" with run, or kind "agent" with a prompt that exists',
      'pipeline.add stage "c" needs kind "command" with run, or kind "agent" with a prompt that exists',
      'pipeline.add stage "d" needs kind "command" with run, or kind "agent" with a prompt that exists',
    ]);
    assert.deepEqual(flowFaults({ ...flow, stages: [], hooks: { on: { done: undefined } } as any, pipeline: { add: [null] } }, [], () => true),
      ['pipeline.add has a stage without an id, or the id "undefined" twice', 'pipeline.add stage "undefined" needs kind "command" with run, or kind "agent" with a prompt that exists']);
    const good = flowFor("new");
    assert.deepEqual(validateFlow({ ...good, stages: good.stages.map((s) => (s.id === "interview" ? { ...s, skills: ["gone"] } : s)) }, Object.keys(CHECKS), () => true, () => false),
      ['shape: stage "interview" uses the skill gone, which does not exist']);
  });
  test("checkStage runs a project's own check: exit 0 passes, anything else is a finding with the end of its output", async () => {
    const dir = project({ [RESOLVED]: JSON.stringify({ ...flowFor("new"), stages: [{ id: "contract", title: "C", kind: "ask", prompt: "", produces: "", checks: [
      { run: "check-owner", about: "an owner is named" }, { run: "check-slow", timeoutSec: 2 }] }] }) });
    const seen: [string, number][] = [];
    const exec = async (c: string, _cwd: string, ms: number) => { seen.push([c, ms]); return c === "check-owner" ? { code: 0, out: "" } : { code: 1, out: "l1\nl2\nl3\nl4\nl5\nl6\n" }; };
    assert.deepEqual(await checkStage(dir, "contract", exec), ["check-slow failed (exit 1): l2 | l3 | l4 | l5 | l6"]);
    assert.deepEqual(seen, [["check-owner", 120_000], ["check-slow", 2000]]);
    const failing = async () => ({ code: 2, out: "" });
    assert.deepEqual(await checkStage(dir, "contract", failing), ["an owner is named failed (exit 2): ", "check-slow failed (exit 2): "]);
  });
});

test("a child gives a parent's stage its first skills and hooks; without a check for skills, every skill counts as there (#47)", () => {
  const parent = raw("p", [{ id: "contract", kind: "ask", prompt: "c.md", checks: [] }]);
  const f = resolveFlow(raw("c", [{ id: "contract", skills: ["k"], beforeAccept: ["b"] }], { extends: "p@1.0.0" }), loader([parent]));
  assert.deepEqual([f.stages[0].skills, f.stages[0].beforeAccept], [["k"], [{ run: "b" }]]);
  assert.deepEqual(flowFaults(f, [], () => true), []);
});

test("every rule the flow validator names is one of the factory's rules", async () => {
  const { RULES } = await import("../../../src/core/rules.ts");
  const empty: Flow = { id: "e", version: "1.0.0", title: "e", stages: [{ id: "approve", title: "A", kind: "ask", prompt: "", produces: "", checks: [] }, { id: "contract", title: "C", kind: "ask", prompt: "", produces: "", checks: [] }, { id: "tests", title: "T", kind: "ask", prompt: "", produces: "", checks: [] }, { id: "plan", title: "P", kind: "ask", prompt: "", produces: "", checks: [] }] };
  const named = new Set(validateFlow(empty, [], () => true).map((f) => f.split(":")[0]));
  for (const id of ["R1", "R2", "R3", "R8"]) assert.ok(named.has(id), id);
  for (const id of named) assert.ok(RULES.some((r: any) => r.id === id), `${id} is not in RULES`);
});
