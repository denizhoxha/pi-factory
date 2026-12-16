// Choosing the flow (#111): the flows a project can plan with, what happens when nobody named one, a stage a flow
// leaves out, and what a stage's brief says about its flow.
// Run: npm test
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { CORE_STAGES, INSTALLED_FLOWS, PROJECT_FLOW, STAGE_KEYS, askFlowText, faultsWithFiles, flowBrief, flowFileOf, flowFor, flowPick, listFlows, readFlow, resolveFlow, resolveFor, validateFlow, writtenFaults } from "../../../src/flow/flow.ts";
import { flowChanges } from "../../../src/view/flowview.ts";
import { keysText } from "../../../src/adapt/adapt.ts";
import { CHECKS } from "../../../src/planning/planning.ts";
import { project, shippedWithPack } from "../../helpers.ts";

const names = Object.keys(CHECKS);
const flowJson = (id: string, body: any = {}) => JSON.stringify({ id, version: "1.0.0", title: id.toUpperCase(), stages: [], ...body });
const pack = (id: string, body: any = {}) => ({ [`${INSTALLED_FLOWS}/${id}/flow.json`]: flowJson(id, body) });
const refs = (xs: { ref: string }[]) => xs.map((x) => x.ref);

describe("listFlows", () => {
  test("with nothing installed: the mode's shipped flow, then the packs pi-factory ships on top of it", () => {
    const dir = project();
    assert.deepEqual(listFlows(dir, "new"), [{ ref: "standard@1.0.0", id: "standard", version: "1.0.0", title: "New product", where: "shipped", head: false }], "#279: pi-factory ships no pack of its own");
    assert.deepEqual(listFlows(dir, "new", shippedWithPack()), [
      { ref: "standard@1.0.0", id: "standard", version: "1.0.0", title: "New product", where: "shipped", head: false },
      { ref: "agile@7.2.1", id: "agile", version: "7.2.1", title: "Agile stories", where: "shipped", extends: "standard@1.0.0", head: false },
    ]);
    assert.deepEqual(refs(listFlows(dir, "change", shippedWithPack())), ["standard-change@1.0.0"], "agile extends the new-product flow, so a change is not offered it");
  });
  test("installed flows by folder: id@version, title, what each extends, and whether it is a head", () => {
    const dir = project({ ...pack("acme-agile", { extends: "agile@7.2.1" }), ...pack("agile", { version: "7.2.1", extends: "standard@1.0.0" }), ...pack("lean", { title: "" }),
      [`${INSTALLED_FLOWS}/.git/flow.json`]: "{}", [`${INSTALLED_FLOWS}/README.md`]: "not a folder" });
    const l = listFlows(dir, "new");
    assert.deepEqual(refs(l), ["standard@1.0.0", "acme-agile@1.0.0", "agile@7.2.1", "lean@1.0.0"], "the project's copy of agile stands for the shipped one");
    assert.deepEqual(l.slice(1), [
      { ref: "acme-agile@1.0.0", id: "acme-agile", version: "1.0.0", title: "ACME-AGILE", where: "installed", extends: "agile@7.2.1", head: true },
      { ref: "agile@7.2.1", id: "agile", version: "7.2.1", title: "AGILE", where: "installed", extends: "standard@1.0.0", head: false },
      { ref: "lean@1.0.0", id: "lean", version: "1.0.0", title: "lean", where: "installed", head: true },
    ]);
    assert.deepEqual(refs(listFlows(dir, "change")), ["standard-change@1.0.0", "acme-agile@1.0.0", "agile@7.2.1", "lean@1.0.0"]);
  });
  test("a flow that cannot be read, or whose id is not its folder's name, is listed with its fault", () => {
    const dir = project({ [`${INSTALLED_FLOWS}/broken/flow.json`]: "{ not json", [`${INSTALLED_FLOWS}/empty/pack.json`]: "{}", [`${INSTALLED_FLOWS}/three/flow.json`]: "3",
      [`${INSTALLED_FLOWS}/renamed/flow.json`]: flowJson("other") });
    const l = listFlows(dir, "new").filter((f) => f.where === "installed");
    assert.deepEqual(l.map((f) => [f.ref, f.version, f.title, f.head, f.fault]), [
      ["broken", "", "broken", true, "tools/flow/broken/flow.json is missing, is not valid JSON, or has no id and version"],
      ["empty", "", "empty", true, "tools/flow/empty/flow.json is missing, is not valid JSON, or has no id and version"],
      ["other@1.0.0", "1.0.0", "OTHER", true, 'tools/flow/renamed/flow.json has the id "other", not its folder\'s name "renamed"'],
      ["three", "", "three", true, "tools/flow/three/flow.json is missing, is not valid JSON, or has no id and version"],
    ]);
  });
  test("shipped packs: only those that end at the mode's flow; a chain that loops ends nowhere", () => {
    const shipped = project({ "standard/flow.json": flowJson("standard"), "standard-change/flow.json": flowJson("standard-change"),
      "a/flow.json": flowJson("a", { extends: "b@1.0.0" }), "a/pack.json": "{}", "b/flow.json": flowJson("b", { extends: "standard@1.0.0" }), "b/pack.json": "{}",
      "c/flow.json": flowJson("c", { extends: "standard-change@1.0.0" }), "c/pack.json": "{}", "plain/flow.json": flowJson("plain", { extends: "standard@1.0.0" }),
      "x/flow.json": flowJson("x", { extends: "y@1.0.0" }), "x/pack.json": "{}", "y/flow.json": flowJson("y", { extends: "x@1.0.0" }), "y/pack.json": "{}" });
    assert.deepEqual(refs(listFlows(project(), "new", shipped)), ["standard@1.0.0", "a@1.0.0", "b@1.0.0"]);
    assert.deepEqual(refs(listFlows(project(), "change", shipped)), ["standard-change@1.0.0", "c@1.0.0"]);
  });
});

describe("flowPick: what the start does when no flow is named", () => {
  test("nothing installed: no question, the standard flow is preselected", () => {
    const p = flowPick(project(), "new");
    assert.deepEqual([p.standard, p.own, p.ask, p.preselect], ["standard@1.0.0", false, false, "standard@1.0.0"]);
    assert.equal(flowPick(project(), "change").preselect, "standard-change@1.0.0");
  });
  test("one head and no project flow: the person is asked, and the head is preselected", () => {
    const dir = project({ ...pack("acme-agile", { extends: "agile@7.2.1" }), ...pack("agile", { version: "7.2.1", extends: "standard@1.0.0" }) });
    assert.deepEqual([flowPick(dir, "new").ask, flowPick(dir, "new").preselect], [true, "acme-agile@1.0.0"]);
    assert.deepEqual([flowPick(dir, "new", true).ask, flowPick(dir, "new", true).preselect], [false, "standard@1.0.0"], "the standard flow was chosen for this project");
  });
  test("several heads, or one that cannot be read: asked, and nothing is preselected", () => {
    assert.deepEqual([flowPick(project({ ...pack("a"), ...pack("b") }), "new").ask, flowPick(project({ ...pack("a"), ...pack("b") }), "new").preselect], [true, ""]);
    const broken = flowPick(project({ [`${INSTALLED_FLOWS}/broken/flow.json`]: "{" }), "new");
    assert.deepEqual([broken.ask, broken.preselect], [true, ""]);
  });
  test("a project flow file decides: no question", () => {
    const p = flowPick(project({ ...pack("a"), [PROJECT_FLOW]: '{ "extends": "a@1.0.0" }' }), "new");
    assert.deepEqual([p.own, p.ask, p.preselect], [true, false, ""]);
  });
  test("the terminal's answer names the installed flows and the exact command for each choice", () => {
    const one = flowPick(project({ ...pack("acme-agile", { extends: "agile@7.2.1" }), ...pack("agile", { version: "7.2.1" }) }), "new");
    assert.equal(askFlowText(one, "a tip calculator"), [
      "factory: planning did not start. This project holds the flow acme-agile@1.0.0 (tools/flow/acme-agile/), and no flow was named. Say which flow to plan with:",
      "  /factory new --flow acme-agile@1.0.0 a tip calculator",
      "  /factory new --flow standard@1.0.0 a tip calculator   (the standard flow)",
      'The choice is remembered for this project, so you are asked once. In the window, pick the flow next to "Start planning".',
    ].join("\n"));
    const more = askFlowText(flowPick(project({ ...pack("a"), ...pack("b"), [`${INSTALLED_FLOWS}/broken/flow.json`]: "{" }), "change"));
    assert.match(more, /This project holds flows a@1\.0\.0 \(tools\/flow\/a\/\), b@1\.0\.0 \(tools\/flow\/b\/\), and no flow was named/);
    assert.match(more, /\n  \/factory new --flow a@1\.0\.0 <idea>\n  \/factory new --flow b@1\.0\.0 <idea>\n  \/factory new --flow standard-change@1\.0\.0 <idea>   \(the standard flow\)\nNot usable: tools\/flow\/broken\/flow\.json is missing, is not valid JSON, or has no id and version\.\n/);
    assert.match(askFlowText(flowPick(project({ [`${INSTALLED_FLOWS}/broken/flow.json`]: "{" }), "new")), /This project holds flows in tools\/flow\/ that cannot be read, and no flow was named/);
  });
});

describe("a stage a flow leaves out", () => {
  const std = () => readFlow("standard@1.0.0");
  const child = (stages: any[], id = "kid", ext = "standard@1.0.0") => ({ id, version: "1.0.0", title: id, extends: ext, stages });
  const load = (flows: any[]) => (ref: string) => (ref === "standard@1.0.0" ? std() : flows.find((f) => `${f.id}@${f.version}` === ref));
  const ids = (f: { stages: { id: string }[] }) => f.stages.map((s) => s.id);
  test("remove is a stage key the engine and the adapt generator know", () => {
    assert.ok((STAGE_KEYS as readonly string[]).includes("remove"));
    assert.match(keysText(), /- a stage \(an entry of "stages"\): id, before, remove, title, /);
    assert.match(keysText(), /A stage with "remove": true leaves out that stage of the flow it extends; only a stage that holds no rule can be left out, such as interview\./);
    assert.deepEqual(writtenFaults(child([{ id: "interview", remove: true }, { id: "contract", remove: false }])), []);
  });
  test("the interview can be left out: the flow is valid and nothing asks for DECISIONS.md", () => {
    const f = resolveFlow(child([{ id: "interview", remove: true }]), load([]));
    assert.deepEqual(ids(f), ["contract", "design", "tests", "testcheck", "plan", "approve"]);
    assert.deepEqual(f.removed, ["interview"]);
    assert.deepEqual(validateFlow(f, names, () => true), []);
    assert.ok(!f.stages.some((s) => s.produces.includes("DECISIONS.md") || s.checks.includes("decisions")));
    assert.equal("removed" in resolveFlow(std()), false, "a flow that removes nothing carries no list");
  });
  test("it can be replaced: removed, then written again without the parent's check", () => {
    const f = resolveFlow(child([{ id: "interview", remove: true }, { id: "interview", before: "contract", title: "Brief", prompt: "brief.md", produces: "docs/BRIEF.md" }]), load([]));
    assert.deepEqual(ids(f), ["interview", "contract", "design", "tests", "testcheck", "plan", "approve"]);
    assert.deepEqual([f.stages[0].title, f.stages[0].prompt, f.stages[0].produces, f.stages[0].checks], ["Brief", "brief.md", "docs/BRIEF.md", []]);
    assert.equal("remove" in f.stages[0], false);
    assert.deepEqual(validateFlow(f, names, () => true), []);
  });
  test("a stage that holds a rule cannot be left out: refused with the rule it would break", () => {
    const why: Record<string, string> = {
      contract: 'R2: this flow has no "contract" stage, so there are no numbered requirements to test', tests: 'R2: this flow has no "tests" stage, so no requirement gets a test',
      testcheck: 'R3: this flow has no "testcheck" stage, so no test would be tested', plan: 'R1: this flow has no "plan" stage, so nothing says which files are approved and locked',
      approve: 'R8: this flow has no "approve" stage, so nobody would approve before the build',
      design: 'R1: this flow has no "design" stage, so nobody approves the modules the plan\'s files belong to',
    };
    for (const c of CORE_STAGES) assert.deepEqual(validateFlow(resolveFlow(child([{ id: c, remove: true }]), load([])), names, () => true), [why[c]], c);
  });
  test("nor can it be removed and put back, which would drop the parent's checks; a flow further up keeps that fault", () => {
    const mid = child([{ id: "contract", remove: true }, { id: "contract", before: "design", checks: ["requirements-numbered"] }], "mid");
    const top = child([{ id: "interview", remove: true }, { id: "contract", remove: false, title: "C" }], "top", "mid@1.0.0");
    const want = 'R2: this flow removes the "contract" stage and puts its own in its place; only a stage that holds no rule can be removed (not contract, design, tests, testcheck, plan, approve)';
    assert.deepEqual(validateFlow(resolveFlow(mid, load([])), names, () => true), [want]);
    const f = resolveFlow(top, load([mid]));
    assert.deepEqual(f.removed, ["contract", "interview"]);
    assert.deepEqual(validateFlow(f, names, () => true), [want]);
    const back = child([{ id: "interview", remove: true }, { id: "interview", before: "contract" }], "back");
    assert.deepEqual(resolveFlow(child([{ id: "interview", remove: true }], "again", "back@1.0.0"), load([back])).removed, ["interview"], "nothing is listed twice");
  });
  test("removing a stage the parent does not have, or with a value that is not true or false, is a fault", () => {
    assert.throws(() => resolveFlow(child([{ id: "ghost", remove: true }]), load([])), /stage "ghost" is removed, but standard does not have it/);
    const f = resolveFlow(child([{ id: "interview", remove: "yes" }]) as any, load([]));
    assert.deepEqual(f.shape, ['stage "interview": remove must be true or false']);
    assert.ok(ids(f).includes("interview"), "the stage stays");
    assert.deepEqual(validateFlow(f, names, () => true), ['shape: stage "interview": remove must be true or false']);
  });
  test("a flow that extends nothing: a stage it marks removed is not there", () => {
    assert.deepEqual(ids(resolveFlow({ id: "base", version: "1.0.0", title: "b", stages: [{ id: "a", remove: true }, { id: "b" }] })), ["b"]);
  });
  test("the window's list of changes says which stage is left out", () => {
    const where = { projectPrompt: () => false, about: () => "" };
    const f = resolveFlow(child([{ id: "interview", remove: true }, { id: "brief", before: "contract", title: "Brief" }]), load([]));
    assert.deepEqual(flowChanges(flowFor("new"), f, where), ['leaves out the stage "Interview"', 'adds the ask stage "Brief"']);
  });
});

describe("faults name their file", () => {
  test("an installed flow that cannot be read, or is another version, names tools/flow/<id>/flow.json", () => {
    const dir = project({ [`${INSTALLED_FLOWS}/sdlc/flow.json`]: "{ not json", ...pack("old", { extends: "standard@1.0.0" }) });
    assert.throws(() => resolveFor(dir, "sdlc@1.0.0"), /^Error: tools\/flow\/sdlc\/flow\.json: .*JSON/);
    assert.throws(() => resolveFor(dir, "old@2.0.0"), /^Error: tools\/flow\/old\/flow\.json: flow "old" is version 1\.0\.0, not 2\.0\.0$/);
    assert.throws(() => resolveFor(dir, "nowhere@1.0.0"), /^Error: flow "nowhere" does not exist$/);
    assert.throws(() => resolveFor(dir, "not a ref"), /is not a flow reference/);
  });
  test("flowFileOf: the project's flow file, the copy in tools/flow/, or nothing for a shipped flow", () => {
    const dir = project(pack("sdlc"));
    assert.deepEqual([flowFileOf(dir, { id: "project" }), flowFileOf(dir, { id: "sdlc" }), flowFileOf(dir, { id: "standard" })], [PROJECT_FLOW, "tools/flow/sdlc/flow.json", ""]);
  });
  test("a missing prompt names the file it was expected in", () => {
    const dir = project(pack("sdlc"));
    const faults = ['shape: stage "design" sends the prompt design.md, which does not exist', 'shape: stage "deep" sends the prompt a/b.md, which does not exist: write the prompt as the bare file name b.md', "R3: other"];
    assert.deepEqual(faultsWithFiles(dir, { chain: ["project@1.0.0", "sdlc@1.0.0", "standard@1.0.0"] }, faults),
      ['shape: stage "design" sends the prompt design.md, which does not exist: tools/flow/sdlc/stages/design.md is not there', faults[1], faults[2]]);
    assert.deepEqual(faultsWithFiles(dir, {}, faults.slice(0, 1)), ['shape: stage "design" sends the prompt design.md, which does not exist: factory/stages/design.md is not there']);
  });
});

describe("flowBrief: the stage brief says which flow runs", () => {
  const text = "# Planning stage 2 of 5: Contract\n\nTurn `factory/draft/DECISIONS.md` into `factory/CONTRACT.md`.\n";
  test("a shipped flow run as it is keeps its brief", () => {
    assert.equal(flowBrief(text, flowFor("new"), "contract"), text);
    assert.equal(flowBrief(text, flowFor("change"), "contract"), text);
    assert.equal(flowBrief(text, { ...flowFor("new"), chain: undefined }, "contract"), text, "a resolved flow from before chains were written");
  });
  test("a flow of the project: its reference, its stages, where this stage stands, and that tools/flow/ is machinery", () => {
    const f = resolveFlow({ id: "sdlc", version: "1.0.0", title: "SDLC", extends: "standard@1.0.0", stages: [{ id: "prd", before: "interview", title: "PRD", prompt: "prd.md", produces: "docs/PRD.md" }] });
    const out = flowBrief(text, f, "contract");
    assert.match(out, /^# Planning stage 3 of 7: Contract\n\nTurn `factory\/draft\/DECISIONS\.md` into `factory\/CONTRACT\.md`\.\n\n## The flow this stage belongs to\n\n/);
    assert.match(out, /Planning runs the flow sdlc@1\.0\.0 → standard@1\.0\.0\. Its stages, in order: 1\. PRD, 2\. Interview, 3\. Contract, 4\. Design, 5\. Acceptance tests, 6\. Test the tests, 7\. Plan; then the human approves\. This is stage 3 of 7: Contract\.\n\n/);
    assert.match(out, /The files under tools\/flow\/ are the flow's own machinery\. The factory reads them, and this brief already holds what they say for this stage\. Do not look there for more instructions, do not follow them on your own, and do not change them\.\n$/);
    assert.doesNotMatch(out, /no Interview stage/);
    assert.match(flowBrief("# PRD for {idea}\n", f, "prd"), /^# PRD for \{idea\}\n\n## The flow this stage belongs to\n\n.*This is stage 1 of 7: PRD\./s, "a brief with its own heading keeps it");
  });
  test("a flow without the interview: the brief says there is no DECISIONS.md and what to use instead", () => {
    const f = resolveFlow({ id: "sdlc", version: "1.0.0", title: "SDLC", extends: "standard@1.0.0", stages: [{ id: "interview", remove: true }, { id: "prd", before: "contract", title: "PRD", prompt: "prd.md", produces: "docs/PRD.md" }] });
    assert.match(flowBrief(text, f, "contract"), /\n\nThis flow has no Interview stage, so there is no factory\/draft\/DECISIONS\.md\. Do not write it and do not interview the human for it\. Where this brief names that file, use the human's request and what the earlier stages of this flow wrote \(docs\/PRD\.md\) instead\.\n$/);
    assert.match(flowBrief("# PRD\n", f, "prd"), /Where this brief names that file, use the human's request instead\.\n$/);
    assert.match(flowBrief("# PRD\n", f, "prd"), /^# PRD\n\n## The flow/);
  });
  test("the project's own flow file is named by its path; a stage the flow does not have, or the approval, gets no note", () => {
    const f = resolveFlow({ id: "project", version: "1.0.0", title: "p", extends: "standard@1.0.0", stages: [] });
    assert.match(flowBrief(text, f, "contract"), /Planning runs the flow factory\/flow\.json → standard@1\.0\.0\./);
    assert.equal(flowBrief(text, f, "ghost"), text);
    assert.equal(flowBrief(text, f, "approve"), text);
    const lone = resolveFlow({ id: "lean", version: "1.0.0", title: "l", stages: readFlow("standard@1.0.0").stages });
    assert.match(flowBrief(text, { ...lone, chain: undefined }, "contract"), /Planning runs the flow lean@1\.0\.0\. /);
  });
});
