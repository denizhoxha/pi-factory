// What a flow file says must be what runs (#96): a key the engine does not know, or a list that is not a list, is refused
// with a fault that says where it is and what is allowed there.
// Run: npm test
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BUDGET_KEYS, BUILD_STAGE_KEYS, COMMAND_KEYS, ENTRY_KEYS, LIMIT_KEYS, FLOWS, FLOW_KEYS, HOOK_KEYS, INSTALLED_FLOWS, PROJECT_FLOW, STAGE_KEYS, barePrompts, flowFaults, loaderFor, readFlow, resolveFlow, resolveFor, startFlow, unknownKeys, validateFlow, writtenFaults } from "../../../src/flow/flow.ts";
import { packFaults } from "../../../src/flow/packs.ts";
import { CHECKS } from "../../../src/planning/planning.ts";
import { project } from "../../helpers.ts";

const raw = (id: string, stages: any[], extra: any = {}) => ({ id, version: "1.0.0", title: id, stages, ...extra });
const loader = (flows: any[]) => (ref: string) => { const f = flows.find((x) => `${x.id}@${x.version}` === ref); if (!f) throw new Error(`no ${ref}`); return f; };
const STAGE = "a stage's keys are id, before, remove, title, kind, prompt, run, action, produces, checks, skills, beforeAccept";
const COMMAND = "written as an object it has run, about, timeoutSec";
const COMMANDS = "commands, each a string or { run, about, timeoutSec }";
// The keys a model invented in the first real adapt run: none of them did anything.
const INVENTED = { extends: "standard@1.0.0", title: "Acme", skills: ["{pack}/skills/brief"], beforeAccept: { title: "QA sign-off", prompt: "qa.md" },
  stages: [{ id: "contract", extraAsk: [{ title: "Intake brief" }], checks: [{ run: "true", title: "t" }, "decisions"], beforeAccept: [{ run: "true", why: "w" }] }],
  hooks: { afterCommit: ["true"], beforeCommit: [{ run: "true", name: "n" }], on: { done: [{ run: "true", label: "l" }] } },
  pipeline: { add: [{ id: "licence-header", kind: "command", run: "true", checks: [] }], remove: ["review"] } };

describe("unknown keys", () => {
  test("every shipped flow, and every key the engine reads, is known", () => {
    for (const id of ["standard", "standard-change", "fix", "light", "light-change", "../test/fixtures/packs/agile"]) assert.deepEqual(writtenFaults(JSON.parse(readFileSync(join(FLOWS, id, "flow.json"), "utf8"))), [], id);   // the example pack too (#279)
    const all = { id: "a", version: "1.0.0", title: "t", description: "d", extends: "standard@1.0.0", flowSources: { x: "git:x#v1" },
      profile: "fix", mode: "change", entry: { kinds: ["defect"], requires: ["own-tests"], about: "a" }, exits: { bigger: "full" },
      limits: { files: 4, noteLines: 60, tests: 1, assertTests: 2, attempts: 2, checker: false, runTokens: 1, budget: { minutes: 1, turns: 1, tokens: 1, maxOverruns: 1 } },
      stages: [{ id: "s", before: "contract", title: "S", kind: "command", prompt: "", run: "true", action: "note-plan", produces: "out/", checks: ["decisions", { run: "true", about: "a", timeoutSec: 5 }], skills: ["k"], beforeAccept: ["true", { run: "true" }] }],
      hooks: { beforeCommit: [{ run: "true", about: "b" }], on: { done: ["true", { run: "true", timeoutSec: 1 }] } },
      pipeline: { add: [{ id: "p", title: "P", kind: "agent", prompt: "review.md", run: "", skills: ["k"], blocking: false, only: ["M1"], needs: [], rounds: 1, fixCycles: 0 }] } };
    assert.deepEqual(writtenFaults(all), []);
    assert.deepEqual([FLOW_KEYS, STAGE_KEYS, COMMAND_KEYS, HOOK_KEYS, BUILD_STAGE_KEYS, ENTRY_KEYS, LIMIT_KEYS, BUDGET_KEYS].map((k) => k.length), [15, 12, 3, 2, 11, 3, 8, 4]);
    for (const odd of [null, undefined, "x", 3, []]) assert.deepEqual([writtenFaults(odd), unknownKeys(odd)], [[], []]);
  });
  test("each is refused, with where it is and what is allowed there", () => {
    assert.deepEqual(unknownKeys(INVENTED), [
      'the flow has the key "skills", which the engine does not know; a flow\'s keys are id, version, title, description, extends, profile, mode, entry, limits, exits, stages, flowSources, hooks, pipeline, signoffs',
      'the flow has the key "beforeAccept", which the engine does not know; a flow\'s keys are id, version, title, description, extends, profile, mode, entry, limits, exits, stages, flowSources, hooks, pipeline, signoffs',
      `stage "contract" has the key "extraAsk", which the engine does not know; ${STAGE}`,
      `a check of stage "contract" has the key "title", which the engine does not know; ${COMMAND}`,
      `a beforeAccept hook of stage "contract" has the key "why", which the engine does not know; ${COMMAND}`,
      'hooks has the key "afterCommit", which the engine does not know; its keys are beforeCommit, on',
      `a beforeCommit hook has the key "name", which the engine does not know; ${COMMAND}`,
      `a hook on "done" has the key "label", which the engine does not know; ${COMMAND}`,
      'pipeline has the key "remove", which the engine does not know; its only key is add',
      'pipeline.add stage "licence-header" has the key "checks", which the engine does not know; a build stage\'s keys are id, title, kind, prompt, run, skills, blocking, only, needs, rounds, fixCycles',
    ]);
    assert.deepEqual(unknownKeys({ hooks: { on: "x" }, pipeline: { add: "y" }, stages: "z" }), []);
  });
  test("a project's own flow: the fault stays with the resolved flow, although the patch that had the key is gone", () => {
    const flow = startFlow(project({ [PROJECT_FLOW]: JSON.stringify(INVENTED) }), "new").flow;
    assert.equal(flow.shape!.length, 10);
    const refused = validateFlow(flow, Object.keys(CHECKS), () => true);
    assert.equal(refused.length, 10); assert.ok(refused.every((f) => f.startsWith("shape: ")));
    assert.equal(refused[2], `shape: stage "contract" has the key "extraAsk", which the engine does not know; ${STAGE}`);
    assert.equal("shape" in resolveFlow(readFlow("standard@1.0.0")), false, "a flow without such a key carries no list");
  });
  test("a fault of a flow further down the chain names that flow", () => {
    const base = raw("base", [{ id: "a", colour: "red" }]); const mid = raw("mid", [{ id: "b" }], { extends: "base@1.0.0" });
    const top = raw("top", [{ id: "a", extraAsk: 1 }], { extends: "mid@1.0.0" });
    assert.deepEqual(resolveFlow(top, loader([base, mid])).shape, [
      `stage "a" has the key "extraAsk", which the engine does not know; ${STAGE}`,
      `in base@1.0.0: stage "a" has the key "colour", which the engine does not know; ${STAGE}`]);
    assert.deepEqual(resolveFlow(raw("top", [], { extends: "mid@1.0.0" }), loader([base, mid])).shape!.length, 1);
    assert.equal("shape" in resolveFlow(mid, loader([raw("base", [{ id: "a" }])])), false);
  });
  test("a pack's flow.json: packFaults names them before the pack is copied anywhere", () => {
    const dir = project({ "pack.json": JSON.stringify({ id: "acme", version: "1.0.0", title: "Acme", extends: "standard@1.0.0" }),
      "flow.json": JSON.stringify({ id: "acme", version: "1.0.0", title: "Acme", extends: "standard@1.0.0", stages: [{ id: "plan", extraAsk: [] }], hooks: { beforeCommit: { run: "true" } } }) });
    assert.deepEqual(packFaults(dir), [`acme: flow.json: hooks.beforeCommit must be a list of ${COMMANDS}`, `acme: flow.json: stage "plan" has the key "extraAsk", which the engine does not know; ${STAGE}`]);
  });
});

describe("lists that are not lists", () => {
  const parent = raw("p", [{ id: "contract", checks: ["c"], skills: ["k"], beforeAccept: ["b"] }], { hooks: { beforeCommit: ["keep"], on: { done: ["d"] } }, pipeline: { add: [{ id: "x", kind: "command", run: "true" }] } });
  const child = (over: any) => resolveFlow({ id: "c", version: "1.0.0", title: "c", extends: "p@1.0.0", stages: [], ...over } as any, loader([parent]));
  test("each is a plain fault, and the flow still resolves with what its parent has", () => {
    const f = child({ stages: [{ id: "contract", checks: "decisions", skills: { a: 1 }, beforeAccept: { run: "true" } }, "nope", null],
      hooks: { beforeCommit: { run: "node check.mjs", about: "x" }, on: { delivered: "echo", done: null } }, pipeline: { add: { id: "y" } } });
    assert.deepEqual(f.shape, [
      "stages[1] must be a stage: an object with an id", "stages[2] must be a stage: an object with an id",
      `stage "contract": checks must be a list of check names or ${COMMANDS}`,
      `stage "contract": beforeAccept must be a list of ${COMMANDS}`,
      'stage "contract": skills must be a list of paths',
      `hooks.beforeCommit must be a list of ${COMMANDS}`,
      `hooks.on.delivered must be a list of ${COMMANDS}`,
      "pipeline.add must be a list of build stages"]);
    assert.deepEqual([f.stages[0].checks, f.stages[0].skills, f.stages[0].beforeAccept, f.hooks, f.pipeline],
      [["c"], ["k"], ["b"], { beforeCommit: [{ run: "keep" }], on: { done: [{ run: "d" }] } }, { add: [{ id: "x", kind: "command", run: "true" }] }]);
    assert.deepEqual(validateFlow(child({ hooks: { beforeCommit: { run: "x" } } }), ["c"], () => true).filter((x) => x.startsWith("shape")), [`shape: hooks.beforeCommit must be a list of ${COMMANDS}`]);
  });
  test("so are the flow's own stages, hooks and pipeline", () => {
    assert.deepEqual(child({ stages: { contract: {} }, hooks: ["true"], pipeline: "review" }).shape, ["stages must be a list of stages", "hooks must be an object with beforeCommit and on", "pipeline must be an object with add"]);
    assert.deepEqual(child({ hooks: { on: ["true"] } }).shape, ["hooks.on must be an object with a list of commands for each event"]);
    assert.deepEqual(resolveFlow({ id: "solo", version: "1.0.0", title: "s" } as any).stages, [], "a flow without stages has none");
    assert.equal("shape" in child({ hooks: { on: {} }, pipeline: {} }), false);
  });
});

test("a prompt is a bare file name: {pack}/stages/x.md of a pack means x.md, any other path says how to write it", () => {
  const flow = { id: "acme", version: "1.0.0", title: "Acme", extends: "standard@1.0.0",
    stages: [{ id: "signoff", before: "plan", title: "Sign-off", kind: "ask", prompt: "{pack}/stages/signoff.md" }, { id: "deep", before: "plan", kind: "ask", prompt: "{pack}/stages/sub/deep.md" }, { id: "interview", prompt: "acme.md" }],
    pipeline: { add: [{ id: "r", title: "R", kind: "agent", prompt: "{pack}/stages/r.md" }, { id: "elsewhere", title: "E", kind: "agent", prompt: "{pack}/prompts/e.md" }, null] } };
  const f = resolveFor(project({ [`${INSTALLED_FLOWS}/acme/flow.json`]: JSON.stringify(flow) }), "acme@1.0.0");
  const prompt = (id: string) => f.stages.find((s) => s.id === id)!.prompt;
  assert.deepEqual([prompt("signoff"), prompt("deep"), prompt("interview")], ["signoff.md", "tools/flow/acme/stages/sub/deep.md", "acme.md"]);
  assert.deepEqual(f.pipeline!.add.map((s) => s?.prompt), ["r.md", "tools/flow/acme/prompts/e.md", undefined]);
  assert.deepEqual(barePrompts({ title: "no stages" } as any, "acme"), { title: "no stages" });
  assert.deepEqual(barePrompts({ stages: [{ id: "a", prompt: 3 }], pipeline: {} } as any, "acme"), { stages: [{ id: "a", prompt: 3 }], pipeline: {} });
  const how = (name: string) => `: write the prompt as the bare file name ${name}; it is looked up in factory/stages/, then in the stages/ folder of the flow's packs, then in pi-factory's own`;
  assert.deepEqual(flowFaults(f, Object.keys(CHECKS), (p) => !p.includes("/")), [
    `stage "deep" sends the prompt tools/flow/acme/stages/sub/deep.md, which does not exist${how("deep.md")}`,
    `pipeline.add stage "elsewhere" needs kind "command" with run, or kind "agent" with a prompt that exists${how("e.md")}`,
    'pipeline.add has a stage without an id, or the id "undefined" twice',
    'pipeline.add stage "undefined" needs kind "command" with run, or kind "agent" with a prompt that exists']);
  assert.deepEqual(flowFaults({ ...f, stages: [{ ...f.stages[0], prompt: "gone.md" }], pipeline: { add: [{ id: "g", kind: "agent", prompt: "gone.md" }, { id: "h", kind: "agent" }] } }, Object.keys(CHECKS), () => false), [
    'stage "interview" sends the prompt gone.md, which does not exist',
    'pipeline.add stage "g" needs kind "command" with run, or kind "agent" with a prompt that exists',
    'pipeline.add stage "h" needs kind "command" with run, or kind "agent" with a prompt that exists']);
});

test("a project's copy of a flow is read at the pinned version, unless an extends asks for a compatible one", () => {
  const root = project({ [`${INSTALLED_FLOWS}/acme/flow.json`]: JSON.stringify({ id: "acme", version: "1.1.0", title: "A", stages: [] }) });
  assert.throws(() => loaderFor(root)("acme@1.0.0"), /flow "acme" is version 1\.1\.0, not 1\.0\.0/);
  assert.equal(loaderFor(root)("acme@1.0.0", true).version, "1.1.0");
});
