// What the Factory window shows of a flow (#48): its chain, what it changes, and where each stage, check and hook comes from.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { docNames, type DocsIn, type DocsView, docsView, flowChanges, flowName, flowView, layersFor, refusalView, stageAt, stageDocs, type StageView, type Where } from "../../../src/view/flowview.ts";
import { flowFor, resolveFlow, type Flow } from "../../../src/flow/flow.ts";
import { project } from "../../helpers.ts";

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
  assert.deepEqual(v.stages.map((s) => [s.id, s.from]), [["research", "acme@1.0.0"], ["import", "factory/flow.json"], ["interview", ""], ["contract", ""], ["design", ""], ["tests", ""], ["testcheck", ""], ["plan", ""], ["approve", ""]]);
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
  assert.deepEqual(flowView([], where), { chain: [], changes: [], stages: [], beforeCommit: [], on: [], pipeline: [], signoffs: [] });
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

// ---------- The Documents tab (#89) ----------
const sv = (id: string, kind: string, produces: string, checks: any[] = [], more: any = {}): StageView =>
  ({ id, title: id[0].toUpperCase() + id.slice(1), kind, produces, prompt: "", promptFrom: "", run: "", skills: [], checks, beforeAccept: [], from: "", ...more });
const eng = (label: string) => ({ label, engine: true, from: "" });
const added = (label: string) => ({ label, engine: false, from: "agile@7.2.1" });
/** A flow shaped like agile@7.2.1: two stages write into one folder, a command stage imports, then the standard stages. */
const agile = [sv("interview", "ask", "factory/draft/DECISIONS.md", [eng("decisions")]), sv("architecture", "ask", "_agile-output/", [added("an architecture document")], { from: "agile@7.2.1" }),
  sv("stories", "ask", "_agile-output/", [added("stories can be imported")], { from: "agile@7.2.1", beforeAccept: [{ run: "legal-ok", from: "agile@7.2.1" }] }), sv("import", "command", "factory/CONTRACT.md", [], { from: "agile@7.2.1" }),
  sv("contract", "ask", "factory/CONTRACT.md", [eng("contract exists"), eng("requirements numbered"), added("imported requirements")]), sv("tests", "ask", "factory/acceptance/", [eng("tests exist")]),
  sv("testcheck", "agent", ""), sv("plan", "ask", "factory/plan.json", [eng("plan valid")]), sv("approve", "human", "")];
const OUT = ["_agile-output/epic/arch.md", "_agile-output/epic/brief.md", "_agile-output/epic/prd/prd.md", "_agile-output/epic/tickets/story-a.md", "_agile-output/epic/tickets/tickets.toml"];
const TESTS = ["factory/acceptance/m1-a.test.mjs", "factory/acceptance/m2-b.test.mjs"];
const folder = (d: string) => (d === "_agile-output/" ? OUT : d === "factory/acceptance/" ? TESTS : []);
const MADE: Record<string, string> = { "_agile-output/epic/brief.md": "interview", "_agile-output/epic/prd/prd.md": "interview", "_agile-output/epic/arch.md": "architecture", "_agile-output/epic/tickets/story-a.md": "stories",
  "_agile-output/epic/tickets/tickets.toml": "stories", "factory/CONTRACT.md": "import", "factory/plan.json": "import", "factory/draft/DECISIONS.md": "interview", "factory/acceptance/m2-b.test.mjs": "plan" };
const files = (extra?: Record<string, string[]>) => stageDocs(agile, { files: folder, madeIn: (p) => MADE[p] || "", extra });
const input = (over: Partial<DocsIn> = {}): DocsIn => ({ stages: agile, at: 4, problems: [], files: files(), exists: () => true, changed: [], locked: () => false, since: {}, evidence: () => [], ...over });
const group = (v: DocsView, id: string) => v.stages.find((g) => g.id === id)!;

test("stageAt: the stage planning was in at a time, from the log; an approval ends planning", () => {
  const at = (s: number) => new Date(Date.parse("2026-01-01T00:00:00Z") + s * 1000).toISOString(); const t = (s: number) => Date.parse(at(s));
  const when = stageAt([{ at: at(10), event: "planning", stage: "interview" }, { at: at(15), event: "answer" }, { at: at(20), event: "planning", stage: "architecture" }, { at: at(30), event: "approved" }, { at: at(40), event: "planning", stage: "light" }]);
  assert.deepEqual([5, 10, 19, 20, 29, 30, 35, 40, 99].map((s) => when(t(s))), ["", "interview", "interview", "architecture", "architecture", "", "", "light", "light"]);
  assert.equal(stageAt([])(t(1)), "");
});

test("stageDocs: a stage lists what it produces; a shared folder is split by the stage that made each file; a command stage lists what it made", () => {
  const d = files({ plan: ["tools/lint.mjs", "factory/plan.json"], tests: ["factory/tests.json"], nowhere: ["x"] });
  assert.deepEqual(d.interview, ["factory/draft/DECISIONS.md"]);
  assert.deepEqual(d.architecture, ["_agile-output/epic/arch.md", "_agile-output/epic/brief.md", "_agile-output/epic/prd/prd.md"], "files made before a stage that writes the folder go to the first one that does");
  assert.deepEqual(d.stories, ["_agile-output/epic/tickets/story-a.md", "_agile-output/epic/tickets/tickets.toml"], "the folder is listed once, never the same files under both stages");
  assert.deepEqual(d.import, ["factory/CONTRACT.md", "factory/plan.json"], "the import wrote the contract it produces and the plan the Plan stage produces");
  assert.deepEqual(d.contract, ["factory/CONTRACT.md"]);
  assert.deepEqual(d.tests, [...TESTS, "factory/tests.json"], "a test written during a later stage is still a test");
  assert.deepEqual(d.plan, ["factory/plan.json", "tools/lint.mjs"], "an extra document a stage already lists is not listed twice");
  assert.deepEqual([d.testcheck, d.approve], [[], []]); assert.equal(d.nowhere, undefined);
  // The standard flow: nothing is made by a command stage, a file made in an ask stage is listed only where it is produced.
  const std = stageDocs(flowView([standard], where).stages, { files: folder, madeIn: () => "interview" });
  assert.deepEqual(std, { interview: ["factory/draft/DECISIONS.md"], contract: ["factory/CONTRACT.md"], design: ["factory/design.json"], tests: TESTS, testcheck: [], plan: ["factory/plan.json"], approve: [] });
  // A command stage that comes after the stage that produces a file does not claim it.
  const late = stageDocs([sv("plan", "ask", "factory/plan.json"), sv("export", "command", "out.txt")], { files: folder, madeIn: () => "export" });
  assert.deepEqual(late, { plan: ["factory/plan.json"], export: ["out.txt"] });
});

test("docNames: the well-known documents by name, the others by file name, with the folder where two share one", () => {
  assert.deepEqual(docNames(["factory/DISCOVERY.md", "factory/draft/DECISIONS.md", "factory/CONTRACT.md", "factory/design.json", "factory/DESIGN.md", "factory/tests.json", "factory/plan.json"]), ["Discovery", "Decisions", "Contract", "Design (data)", "Design", "Tests list", "Plan"]);
  assert.deepEqual(docNames(["_agile-output/epic-tip/tickets/story-a.md", "_agile-output/epic-tip/prd/README.md", "_agile-output/epic-tip/README.md", "top.md"]), ["story-a.md", "prd/README.md", "epic-tip/README.md", "top.md"]);
});

test("docsView: one group per stage in flow order, with number, title, who works in it, and its documents by file name", () => {
  const v = docsView(input({ evidence: (id) => (id === "import" ? ["factory/evidence/planning/import.txt"] : []) }));
  assert.deepEqual(v.stages.map((g) => [g.n, g.id, g.title, g.kind, g.status]), [[1, "interview", "Interview", "ask", "done"], [2, "architecture", "Architecture", "ask", "done"], [3, "stories", "Stories", "ask", "done"],
    [4, "import", "Import", "command", "done"], [5, "contract", "Contract", "ask", "now"], [6, "tests", "Tests", "ask", "todo"], [7, "testcheck", "Testcheck", "agent", "todo"], [8, "plan", "Plan", "ask", "todo"], [9, "approve", "Approve", "human", "todo"]]);
  assert.deepEqual(group(v, "architecture").docs.map((d) => [d.name, d.path]), [["arch.md", "_agile-output/epic/arch.md"], ["brief.md", "_agile-output/epic/brief.md"], ["prd.md", "_agile-output/epic/prd/prd.md"]]);
  assert.equal(new Set(v.stages.flatMap((g) => g.docs.map((d) => `${g.id}/${d.name}`))).size, v.stages.flatMap((g) => g.docs).length, "no two entries of a stage read the same");
  assert.equal(group(v, "architecture").from, "agile@7.2.1"); assert.equal(group(v, "interview").from, "");
  assert.deepEqual(group(v, "stories").beforeAccept, [{ run: "legal-ok", from: "agile@7.2.1" }]);
  // A command stage shows what it wrote and its evidence file.
  assert.deepEqual(group(v, "import").docs.map((d) => d.name), ["Contract", "Plan"]); assert.deepEqual(group(v, "import").evidence, ["factory/evidence/planning/import.txt"]);
  assert.deepEqual(group(v, "contract").evidence, []);
});

test("docsView: a document is not written yet, written, accepted, or changed since it was accepted; locked and changed since a revision are told too", () => {
  const exists = (p: string) => !p.includes("m2-b") && p !== "factory/plan.json";
  const v = docsView(input({ exists, changed: ["_agile-output/epic/brief.md", "factory/CONTRACT.md"], locked: (p) => p === "factory/CONTRACT.md", since: { "factory/CONTRACT.md": "changed", "factory/acceptance/m1-a.test.mjs": "new" } }));
  const state = (id: string) => group(v, id).docs.map((d) => [d.name, d.state]);
  assert.deepEqual(state("interview"), [["Decisions", "accepted"]]);
  assert.deepEqual(state("architecture"), [["arch.md", "accepted"], ["brief.md", "changed"], ["prd.md", "accepted"]]);
  assert.deepEqual(state("import"), [["Contract", "accepted"], ["Plan", "missing"]], "the contract is the current stage's work now: not a change to report under the import");
  assert.deepEqual(state("contract"), [["Contract", "written"]]);
  assert.deepEqual(state("tests"), [["m1-a.test.mjs", "written"], ["m2-b.test.mjs", "missing"]]);
  assert.deepEqual(state("plan"), [["Plan", "missing"]]);
  assert.deepEqual(v.changed, ["_agile-output/epic/brief.md"]);
  assert.deepEqual(group(v, "contract").docs[0], { path: "factory/CONTRACT.md", name: "Contract", state: "written", locked: true, since: "changed" });
  assert.deepEqual([group(v, "tests").docs[0].since, group(v, "tests").docs[0].locked, group(v, "interview").docs[0].since], ["new", false, ""]);
  // After planning every stage is done, and a change is a change wherever the document is listed.
  const over = docsView(input({ at: agile.length, changed: ["factory/CONTRACT.md"] }));
  assert.ok(over.stages.every((g) => g.status === "done"));
  assert.deepEqual([group(over, "import").docs[0].state, group(over, "contract").docs[0].state], ["changed", "changed"]); assert.deepEqual(over.changed, ["factory/CONTRACT.md"]);
});

test("docsView: a stage's checks are green once it was left; in the current stage they follow the last check; later ones are not known", () => {
  const pass = (v: DocsView, id: string) => group(v, id).checks.map((c) => c.pass);
  const clean = docsView(input());
  assert.deepEqual(pass(clean, "interview"), [true]); assert.deepEqual(pass(clean, "contract"), [true, true, true], "the last check found nothing");
  assert.deepEqual(pass(clean, "tests"), [null]); assert.deepEqual(pass(clean, "plan"), [null]);
  assert.deepEqual(group(clean, "contract").checks[2], { label: "imported requirements", engine: false, from: "agile@7.2.1", pass: true });
  // A check that is a command names itself in its problem: it is red, and the others passed.
  assert.deepEqual(pass(docsView(input({ problems: ["imported requirements failed (exit 1): R3 differs"] })), "contract"), [true, true, false]);
  // A problem of an engine check does not say which check found it: only what is known is said.
  assert.deepEqual(pass(docsView(input({ problems: ["Only 2 numbered requirements (R1., R2., …)"] })), "contract"), [null, null, null]);
  assert.deepEqual(pass(docsView(input({ problems: ["Only 2 numbered requirements", "imported requirements failed (exit 1): x"] })), "contract"), [null, null, false]);
  // While the model is working the last check is out of date.
  assert.deepEqual(pass(docsView(input({ problems: null })), "contract"), [null, null, null]);
});

test("docsView: the document to open first is the current stage's, else the contract, else the last one written", () => {
  assert.equal(docsView(input()).open, "factory/CONTRACT.md");
  assert.equal(docsView(input({ at: 1 })).open, "_agile-output/epic/arch.md");
  assert.equal(docsView(input({ at: 6 })).open, "factory/plan.json", "a stage without documents: the last one written");
  assert.equal(docsView(input({ at: 5, exists: (p) => p.startsWith("_agile-output/") })).open, "_agile-output/epic/tickets/tickets.toml", "the current stage has written nothing yet");
  assert.equal(docsView(input({ at: agile.length })).open, "factory/CONTRACT.md"); assert.equal(docsView(input({ at: -1 })).open, "factory/CONTRACT.md");
  assert.equal(docsView(input({ at: -1, exists: (p) => p.endsWith("DECISIONS.md") })).open, "factory/draft/DECISIONS.md");
  const none = docsView(input({ at: -1, exists: () => false }));
  assert.equal(none.open, "", "nothing is written yet"); assert.ok(none.stages.every((g) => g.status === "todo" && g.docs.every((d) => d.state === "missing")));
  assert.deepEqual(docsView({ ...input(), stages: [], files: {}, at: 0 }), { stages: [], open: "", changed: [] });
});
