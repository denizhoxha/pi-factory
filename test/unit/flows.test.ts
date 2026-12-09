// Flows as data (issue #45): the planning stages come from flows/<id>/flow.json, resolved by flow.ts.
// Run: npm test
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_STAGES, FLOWS, INSTALLED_FLOWS, KINDS, MODE_FLOWS, RESOLVED, flowFaults, flowFor, loaderFor, projectFlow, readFlow, resolveFlow, resolveFor, validateFlow, type Flow } from "../../flow.ts";
import { CHECKS, checkStage, promptFor, stagesFor } from "../../planning.ts";
import { REPO, fakeExec, project } from "../helpers.ts";

const raw = (id: string, stages: any[], extra: any = {}) => ({ id, version: "1.0.0", title: id, stages, ...extra });
const loader = (flows: any[]) => (ref: string) => { const f = flows.find((x) => `${x.id}@${x.version}` === ref); if (!f) throw new Error(`no ${ref}`); return f; };

describe("the shipped flows", () => {
  test("each mode's flow is today's stage list, with today's prompts", () => {
    assert.deepEqual(flowFor("new").stages.map((s) => [s.id, s.prompt]), [
      ["interview", "1-interview.md"], ["contract", "2-contract.md"], ["tests", "3-tests.md"], ["testcheck", ""], ["plan", "5-plan.md"], ["approve", ""]]);
    assert.deepEqual(flowFor("change").stages.map((s) => [s.id, s.prompt]), [["discovery", "0-discovery.md"],
      ["interview", "1-interview-change.md"], ["contract", "2-contract-change.md"], ["tests", "3-tests-change.md"], ["testcheck", ""], ["plan", "5-plan-change.md"], ["approve", ""]]);
    assert.deepEqual(stagesFor("change"), flowFor("change").stages);
    assert.equal(promptFor("plan", "change"), "5-plan-change.md");
  });
  test("they have no faults: every check exists, every prompt file exists, every kind is known", () => {
    for (const ref of Object.values(MODE_FLOWS)) {
      const f = resolveFlow(readFlow(ref));
      assert.deepEqual(flowFaults(f, Object.keys(CHECKS), (p) => existsSync(join(REPO, "stages", p))), [], ref);
    }
  });
  test("every check the engine knows is used by a shipped flow and says what it checks", () => {
    const used = new Set(Object.values(MODE_FLOWS).flatMap((r) => resolveFlow(readFlow(r)).stages.flatMap((s) => s.checks)));
    for (const [name, c] of Object.entries(CHECKS)) { assert.ok(used.has(name), name); assert.ok(c.about.length > 10, name); }
  });
  test("the stages are of the four kinds", () => {
    assert.deepEqual(flowFor("change").stages.map((s) => s.kind), ["ask", "ask", "ask", "ask", "agent", "ask", "human"]);
    assert.deepEqual([...KINDS], ["ask", "agent", "command", "human"]);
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
      'stage "a" has kind "dance"; a stage is ask, agent, command, human',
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
    const all = { "plan-bundles": [], "plan-valid": [], "bundle-self-test": [], "plan-tryout": [], "plan-baseline": [] };
    const change = () => project({ "factory/planning.json": JSON.stringify({ mode: "change" }) });
    await stub({ ...all, "plan-valid": ["bad"] }, async (ran) => {
      assert.deepEqual(await checkStage(change(), "plan", ex), ["bad"]);
      assert.deepEqual(ran, ["plan-bundles", "plan-valid", "plan-tryout"]);
    });
    await stub(all, async (ran) => {
      assert.deepEqual(await checkStage(change(), "plan", ex), []);
      assert.deepEqual(ran, ["plan-bundles", "plan-valid", "bundle-self-test", "plan-tryout", "plan-baseline"]);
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
    for (const ref of Object.values(MODE_FLOWS)) assert.deepEqual(v(resolveFlow(readFlow(ref))), [], ref);
    assert.deepEqual([...CORE_STAGES], ["contract", "tests", "testcheck", "plan", "approve"]);
  });
  test("each core stage left out names its rule", () => {
    assert.deepEqual(v(without("contract")), ['R2: this flow has no "contract" stage, so there are no numbered requirements to test']);
    assert.deepEqual(v(without("tests")), ['R2: this flow has no "tests" stage, so no requirement gets a test']);
    assert.deepEqual(v(without("testcheck")), ['R3: this flow has no "testcheck" stage, so no test would be tested']);
    assert.deepEqual(v(without("plan")), ['R1: this flow has no "plan" stage, so nothing says which files are approved and locked']);
    assert.deepEqual(v(without("approve")), ['R8: this flow has no "approve" stage, so nobody would approve before the build']);
  });
  test("core stages out of order, a stage after approve, or a machine that approves are refused (R8)", () => {
    const f = flowFor("new"); const [i, c, t, tc, p, a] = f.stages;
    assert.deepEqual(v({ ...f, stages: [i, t, c, tc, p, a] }), ["R8: the stages contract, tests, testcheck, plan, approve must come in that order"]);
    assert.deepEqual(v({ ...f, stages: [t, c, tc, p, a] }), ["R8: the stages contract, tests, testcheck, plan, approve must come in that order"], "a core stage first in the flow counts too");
    assert.deepEqual(v({ ...f, stages: [i, c, t, tc, p, a, { ...i, id: "after" }] }), ['R8: "approve" must be the last stage, so nothing runs after the human approved']);
    assert.deepEqual(v(edit("approve", { kind: "agent" })), ['R8: "approve" must be a human stage, not agent: only a person approves']);
  });
  test("a core stage without the checks that hold its rule is refused", () => {
    assert.deepEqual(v(edit("contract", { checks: ["contract-exists"] })), ['R2: the "contract" stage needs the check requirements-numbered; without it the requirements would not have to be numbered']);
    assert.deepEqual(v(edit("tests", { checks: ["tests-exist", "tests-fail-first"] })), ['R2: the "tests" stage needs the check tests-cover-requirements or tests-change; without it a requirement could go without a test']);
    assert.deepEqual(v(edit("tests", { checks: ["tests-cover-requirements"] })), ['R3: the "tests" stage needs the check tests-fail-first or tests-change; without it a test could pass before anything is built']);
    assert.deepEqual(v(edit("plan", { checks: [] })), ['R1: the "plan" stage needs the check plan-valid; without it a plan could leave files out of what is approved and locked']);
  });
  test("shape faults come first, marked shape", () => {
    assert.deepEqual(validateFlow(edit("interview", { checks: ["ghost"] }), names, exists), ['shape: stage "interview" names the check "ghost", which does not exist']);
  });
});
