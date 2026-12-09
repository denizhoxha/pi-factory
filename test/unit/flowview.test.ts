// What the Factory window shows of a flow (#48): its chain, what it changes, and where each stage, check and hook comes from.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { flowChanges, flowName, flowView, layersFor, refusalView, type Where } from "../../flowview.ts";
import { flowFor, resolveFlow, type Flow } from "../../flow.ts";
import { project } from "../helpers.ts";

const where: Where = { projectPrompt: (f) => f === "acme-interview.md", about: (c) => (c === "decisions" ? "DECISIONS.md is complete" : "") };
const standard = flowFor("new");
const raw = (id: string, ext: string, stages: any[], extra: any = {}) => ({ id, version: "1.0.0", title: id, extends: ext, stages, ...extra });
const load = (flows: any[]) => (ref: string) => (ref === "standard@1.0.0" ? { ...JSON.parse(JSON.stringify(standard)), extends: undefined, chain: undefined } : flows.find((f) => `${f.id}@${f.version}` === ref));
const acme = raw("acme", "standard@1.0.0", [
  { id: "research", title: "Research", kind: "agent", before: "interview", prompt: "r.md", produces: "factory/draft/R.md", skills: ["tools/flow/acme/skills/market"] },
  { id: "contract", checks: [{ run: "grep -q Owner factory/CONTRACT.md", about: "names an owner" }] },
], { hooks: { on: { delivered: ["notify"] } } });
const own = raw("project", "acme@1.0.0", [
  { id: "interview", prompt: "acme-interview.md", skills: ["tools/skills/legal"] },
  { id: "contract", checks: ["contract-exists", { run: "check-gdpr" }], beforeAccept: ["legal-ok"] },
  { id: "import", kind: "command", before: "interview", run: "convert" },
], { hooks: { beforeCommit: ["licences"], on: { delivered: ["notify"], done: [{ run: "party" }] } }, pipeline: { add: [{ id: "sec", title: "Security", kind: "command", run: "x" }, { id: "e2e", kind: "command", run: "y" }] } });
const layers = () => { const l = load([acme, own]); return [resolveFlow(l("standard@1.0.0") as any, l), resolveFlow(acme as any, l), resolveFlow(own as any, l)]; };

test("the chain reads from the project's flow down to the flow it extends", () => {
  assert.deepEqual(flowView(layers(), where).chain, ["factory/flow.json", "acme@1.0.0", "standard@1.0.0"]);
  assert.equal(flowName("acme@1.0.0"), "acme@1.0.0");
  assert.deepEqual(flowView([{ ...standard, chain: undefined }], where).chain, ["standard@1.0.0"]);
});

test("each stage says what it is, where its prompt and skills come from, and which checks are the engine's", () => {
  const v = flowView(layers(), where);
  const st = (id: string) => v.stages.find((s) => s.id === id)!;
  assert.deepEqual(v.stages.map((s) => [s.id, s.from]), [["research", "acme@1.0.0"], ["import", "factory/flow.json"], ["interview", ""], ["contract", ""], ["tests", ""], ["testcheck", ""], ["plan", ""], ["approve", ""]]);
  assert.deepEqual([st("interview").promptFrom, st("research").promptFrom, st("approve").promptFrom], ["project", "built-in", ""]);
  assert.deepEqual(st("interview").skills, [{ path: "tools/skills/legal", from: "factory/flow.json" }]);
  assert.deepEqual(st("research").skills, [{ path: "tools/flow/acme/skills/market", from: "acme@1.0.0" }]);
  assert.equal(st("import").run, "convert"); assert.equal(st("interview").run, "");
  assert.deepEqual(st("interview").checks, [{ label: "DECISIONS.md is complete", engine: true, from: "" }]);
  const c = st("contract").checks;
  assert.deepEqual(c.filter((x) => x.engine).length, 5, "the standard flow's five contract checks are the engine's");
  assert.equal(c[0].label, "contract-exists", "a named check without a description shows its name");
  assert.deepEqual(c.slice(5), [{ label: "names an owner", engine: false, from: "acme@1.0.0" }, { label: "check-gdpr", engine: false, from: "factory/flow.json" }]);
  assert.deepEqual(st("contract").beforeAccept, [{ run: "legal-ok", from: "factory/flow.json" }]);
});

test("hooks and build stages say which flow added them", () => {
  const v = flowView(layers(), where);
  assert.deepEqual(v.beforeCommit, [{ run: "licences", from: "factory/flow.json" }]);
  assert.deepEqual(v.on, [{ event: "delivered", run: "notify", from: "acme@1.0.0" }, { event: "done", run: "party", from: "factory/flow.json" }]);
  assert.deepEqual(v.pipeline, [{ id: "sec", title: "Security", from: "factory/flow.json" }, { id: "e2e", title: "e2e", from: "factory/flow.json" }]);
  const bare = flowView([standard], where);
  assert.deepEqual([bare.beforeCommit, bare.on, bare.pipeline, bare.changes], [[], [], [], []]);
});

test("the changes from the flow it all extends, one line each", () => {
  assert.deepEqual(flowView(layers(), where).changes, [
    'adds the agent stage "Research", which writes factory/draft/R.md',
    'adds the command stage "import"',
    "Interview: prompt 1-interview.md → acme-interview.md",
    "Interview: adds the skill tools/skills/legal",
    'Contract: adds the check "names an owner"',
    'Contract: adds the check "check-gdpr"',
    "Contract: before accepting, runs legal-ok",
    "before each delivery commit, runs licences",
    "on delivered, runs notify",
    "on done, runs party",
    'adds the build stage "Security" to every milestone',
    'adds the build stage "e2e" to every milestone',
  ]);
});

test("changed fields: from a value, from nothing, and to nothing; hooks the base already has are not changes", () => {
  const st = (s: any) => ({ id: "a", title: "A", kind: "ask", prompt: "", produces: "", checks: [], ...s });
  const base: Flow = { id: "b", version: "1.0.0", title: "b", stages: [st({ prompt: "p.md", skills: ["k"], beforeAccept: ["h"] })], hooks: { beforeCommit: ["c"], on: { done: ["d"] } }, pipeline: { add: [{ id: "s" }] } };
  const top: Flow = { ...base, stages: [st({ title: "A2", kind: "command", prompt: "", run: "r", skills: ["k"], beforeAccept: [{ run: "h" }] })], hooks: { beforeCommit: [{ run: "c" }], on: { done: ["d"], approved: undefined } as any } };
  assert.deepEqual(flowChanges(base, top, where), ["A: title A → A2", "A: kind ask → command", "A: prompt p.md → none", "A: run r"]);
  assert.deepEqual(flowChanges(base, base, where), []);
  assert.deepEqual(flowChanges({ ...base, stages: [st({})], hooks: undefined, pipeline: undefined }, base, where), ["A: prompt p.md", "A: adds the skill k", "A: before accepting, runs h", "before each delivery commit, runs c", "on done, runs d", 'adds the build stage "s" to every milestone']);
});

test("no layers, no view", () => {
  assert.deepEqual(flowView([], where), { chain: [], changes: [], stages: [], beforeCommit: [], on: [], pipeline: [] });
});

test("layersFor resolves each flow of the chain on its own, and leaves out one that cannot be read", () => {
  const dir = project();
  const f = { ...standard, id: "project", chain: ["project@1.0.0", "gone@1.0.0", "standard@1.0.0"] };
  const l = layersFor(dir, f);
  assert.deepEqual(l.map((x) => x.id), ["standard", "project"]);
  assert.deepEqual(layersFor(dir, { ...standard, chain: undefined }).map((x) => x.id), ["standard"]);
});

test("a refused flow's faults name their rule's title; shape faults and anything else stay as they are", () => {
  assert.deepEqual(refusalView(['R3: this flow has no "testcheck" stage', "shape: stage x appears twice", "R9: no such rule", "odd"]), [
    { rule: "R3", title: "Tests fail first and are tested", text: 'this flow has no "testcheck" stage' },
    { rule: "", title: "", text: "stage x appears twice" },
    { rule: "", title: "", text: "no such rule" },
    { rule: "", title: "", text: "odd" },
  ]);
});

test("hook lists that are empty or missing show nothing", () => {
  const top: Flow = { ...standard, chain: undefined, hooks: { on: { done: undefined } } as any };
  assert.deepEqual(flowView([standard, top], where).on, []);
  assert.deepEqual(flowChanges(standard, top, where), []);
  assert.deepEqual(flowChanges(standard, { ...top, hooks: { beforeCommit: [] } }, where), []);
});

test("a prompt a pack ships under the same file name is shown as the pack's, and counted as a change (#51)", () => {
  const w: Where = { ...where, packPrompt: (f) => (f === "2-contract.md" || f === "acme-interview.md" ? `tools/flow/acme/stages/${f}` : "") };
  const v = flowView(layers(), w);
  assert.deepEqual(["interview", "contract", "tests"].map((id) => v.stages.find((s) => s.id === id)!.promptFrom), ["project", "pack", "built-in"]);
  assert.ok(v.changes.includes("Contract: prompt from tools/flow/acme/stages/2-contract.md"));
  assert.ok(!v.changes.some((c) => c.includes("acme-interview.md") && c.includes("prompt from")), "the project's own copy wins over a pack's");
});
