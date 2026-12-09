// Flows as data (issue #45): the planning stages come from flows/<id>/flow.json, resolved by flow.ts.
// Run: npm test
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FLOWS, KINDS, MODE_FLOWS, flowFaults, flowFor, readFlow, resolveFlow } from "../../flow.ts";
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
