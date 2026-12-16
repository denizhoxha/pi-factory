// Sign-offs (#113): the flow key and its checks, the record the harness writes, what the window shows of it, and the
// adapt checks that keep a person's decision out of stages, sessions and file-checking commands (#107, #113).
// Run: npm test
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { FLOW_KEYS, type Flow, SIGNOFF_AT, SIGNOFF_FIELD_KEYS, SIGNOFF_KEYS, SIGNOFF_WHEN, type Signoff, flowFaults, resolveFlow, unknownKeys, validateFlow, writtenFaults } from "../../../src/flow/flow.ts";
import { flowChanges, flowView, type Where } from "../../../src/view/flowview.ts";
import { buildView } from "../../../src/view/build.ts";
import { MAPPING, carrierOf, coveredFaults, draftDir, flowNames, keysText, mappingFaults, personDecides, validateDraft } from "../../../src/adapt/adapt.ts";
import { SIGNOFFS, type SignoffRecord, answerFaults, answerLine, cleanFields, diffStat, isSignoffFile, lastAnswer, osUser, parseAnswer, readSignoffs, recordSignoff, sha256, signoffsAt, splitWords, stands, writeJson } from "../../../src/flow/signoff.ts";
import { CHECKS } from "../../../src/planning/planning.ts";
import { project, read, write } from "../../helpers.ts";
import { packFiles, under } from "../../fixtures/adapt/sample.ts";

const raw = (id: string, extra: any = {}) => ({ id, version: "1.0.0", title: id, stages: [], ...extra });
const loader = (flows: any[]) => (ref: string) => { const f = flows.find((x) => `${x.id}@${x.version}` === ref); if (!f) throw new Error(`no ${ref}`); return f; };
const SEC: Signoff = { id: "security", title: "Security review", when: "milestone", role: "security engineer", fields: [{ id: "reviewer", label: "Reviewer", required: true }, { id: "ticket" }], only: ["M1"] };
const PO: Signoff = { id: "po", title: "Product owner validation", when: "run" };
const flowOf = (signoffs: any, extra: any = {}): Flow => ({ id: "f", version: "1.0.0", title: "f", stages: [], signoffs, ...extra });
const faults = (signoffs: any) => flowFaults(flowOf(signoffs), [], () => true);

describe("the flow key `signoffs`", () => {
  test("its keys are known, and any other key is refused with where it is", () => {
    assert.ok(FLOW_KEYS.includes("signoffs"));
    assert.deepEqual([SIGNOFF_KEYS, SIGNOFF_FIELD_KEYS, SIGNOFF_WHEN], [["id", "title", "when", "role", "fields", "only"], ["id", "label", "required"], ["planning", "milestone", "run"]]);
    assert.deepEqual(Object.keys(SIGNOFF_AT), [...SIGNOFF_WHEN]);
    assert.deepEqual(writtenFaults(raw("a", { signoffs: [SEC, PO] })), []);
    assert.deepEqual(unknownKeys(raw("a", { signoffs: [{ id: "qa", title: "QA", when: "run", prompt: "qa.md", fields: [{ id: "who", type: "text" }, "x"] }, "y"] })), [
      'sign-off "qa" has the key "prompt", which the engine does not know; a sign-off\'s keys are id, title, when, role, fields, only',
      'a field of sign-off "qa" has the key "type", which the engine does not know; a field\'s keys are id, label, required']);
  });
  test("a list that is not a list, and an entry that is not an object, are plain faults", () => {
    assert.deepEqual(resolveFlow(raw("a", { signoffs: { id: "x" } }) as any).shape, ["signoffs must be a list of sign-offs"]);
    const f = resolveFlow(raw("a", { signoffs: ["nope", { id: "x", title: "X", when: "run", fields: "name", only: "M1" }, { id: "y", title: "Y", when: "run", fields: [{ id: "who" }, 3] }] }) as any);
    assert.deepEqual(f.shape, ["signoffs[0] must be a sign-off: an object with an id", 'sign-off "x": fields must be a list of fields, each { id, label, required }', 'sign-off "x": only must be a list of milestone ids',
      'sign-off "y": fields[1] must be a field: an object with an id']);
    assert.deepEqual(f.signoffs, [{ id: "x", title: "X", when: "run" }, { id: "y", title: "Y", when: "run", fields: [{ id: "who" }] }]);
    assert.equal("signoffs" in resolveFlow(raw("a") as any), false, "a flow without sign-offs has no key");
  });
  test("a child adds sign-offs after its parent's; it cannot drop or rewrite one", () => {
    const base = raw("base", { signoffs: [SEC] }); const mid = raw("mid", { extends: "base@1.0.0", signoffs: [PO, { ...SEC, title: "Weaker", when: "run" }] });
    const top = raw("top", { extends: "mid@1.0.0" });
    const m = resolveFlow(mid as any, loader([base]));
    assert.deepEqual(m.signoffs, [SEC, PO], "the parent's sign-off stays as the parent wrote it");
    assert.deepEqual(m.shape, ['sign-off "security" is declared by a flow this one extends; a flow can add sign-offs, it cannot change one']);
    const t = resolveFlow(top as any, loader([base, mid]));
    assert.deepEqual(t.signoffs, [SEC, PO], "a child that says nothing keeps them all");
    assert.deepEqual(t.shape, ['in mid@1.0.0: sign-off "security" is declared by a flow this one extends; a flow can add sign-offs, it cannot change one']);
    assert.deepEqual(validateFlow(t, [], () => true).filter((x) => /sign-off/.test(x)), [`shape: ${t.shape![0]}`]);
    assert.equal("signoffs" in resolveFlow(raw("c", { extends: "p@1.0.0" }) as any, loader([raw("p")])), false);
    assert.deepEqual(resolveFlow(raw("c", { extends: "p@1.0.0", signoffs: [PO] }) as any, loader([raw("p")])).signoffs, [PO]);
  });
  test("a flow that removes a stage of its parent (#111) and adds a sign-off does both", () => {
    const base = raw("base", { stages: [{ id: "interview" }, { id: "contract" }], signoffs: [SEC] });
    const f = resolveFlow(raw("top", { extends: "base@1.0.0", stages: [{ id: "interview", remove: true }], signoffs: [PO] }) as any, loader([base]));
    assert.deepEqual([f.stages.map((s) => s.id), f.removed, f.signoffs, f.shape], [["contract"], ["interview"], [SEC, PO], undefined]);
    assert.deepEqual(flowNames(f).signoffs, [" security ", " security review ", " product owner validation "], "an id of two letters (po) is too short to be named by; its title is");
    assert.equal(flowNames(f).all.includes(" interview "), false, "a Covered line cannot be carried by a stage the flow removed");
    assert.match(keysText(), /- a stage \(an entry of "stages"\): id, before, remove, title/);
    assert.match(keysText(), /"signoffs" and a sign-off's "fields" and "only" are lists\. A stage with "remove": true leaves out that stage/);
  });
  test("flowFaults: an id, a title, a moment the engine has, field ids, and `only` for milestones alone", () => {
    assert.deepEqual(faults([SEC, PO, { id: "plan-ok", title: "Plan", when: "planning", fields: [] }]), []);
    assert.deepEqual(faults(undefined), []);
    assert.deepEqual(faults([{ title: "T", when: "run" }, { id: "has space", title: "T", when: "run" }, PO, PO]), [
      'signoffs has a sign-off without an id (letters, digits, dashes), or the id "undefined" twice',
      'signoffs has a sign-off without an id (letters, digits, dashes), or the id "has space" twice',
      'signoffs has a sign-off without an id (letters, digits, dashes), or the id "po" twice']);
    assert.deepEqual(faults([{ id: "a", when: "run" }, { id: "b", title: " ", when: "commit" }, { id: "c", title: "C" }]), [
      'sign-off "a" needs a title: what the person is asked to sign', 'sign-off "b" needs a title: what the person is asked to sign',
      'sign-off "b" has when "commit"; a sign-off is asked at planning, milestone, run', 'sign-off "c" has when "undefined"; a sign-off is asked at planning, milestone, run']);
    assert.deepEqual(faults([{ id: "a", title: "A", when: "milestone", fields: [{ id: "x" }, { id: "x" }] }, { id: "b", title: "B", when: "run", fields: [{ label: "no id" }] }, { id: "c", title: "C", when: "planning", only: ["M1"] }]), [
      'sign-off "a" has a field without an id (letters, digits, dashes), or a field id twice', 'sign-off "b" has a field without an id (letters, digits, dashes), or a field id twice',
      'sign-off "c" has "only", which names milestones: it fits when "milestone" alone']);
  });
});

describe("what the window shows of a flow's sign-offs", () => {
  const where: Where = { projectPrompt: () => false, about: () => "" };
  test("the flow view lists them with who is asked, when, and the flow that added them", () => {
    const base = flowOf(undefined, { id: "base" }); const top = flowOf([SEC, PO], { id: "top", chain: ["top@1.0.0", "base@1.0.0"] });
    assert.deepEqual(flowView([base, top], where).signoffs, [
      { id: "security", title: "Security review", role: "security engineer", when: "milestone", at: "before each milestone's delivery commit", fields: ["Reviewer", "ticket"], only: ["M1"], from: "top@1.0.0" },
      { id: "po", title: "Product owner validation", role: "", when: "run", at: "once, before the run is done", fields: [], only: [], from: "top@1.0.0" }]);
    assert.deepEqual(flowView([base], where).signoffs, []);
    assert.equal(flowView([flowOf([PO], { id: "base" }), flowOf([PO, SEC], { id: "top" })], where).signoffs[0].from, "", "the base flow's own sign-off comes from nowhere in particular");
  });
  test("a sign-off a flow adds is one of its changes", () => {
    const base = flowOf([PO]); const top = flowOf([PO, SEC, { id: "plan", title: "Plan check", when: "planning" }]);
    assert.deepEqual(flowChanges(base, top, where), ['asks a person (security engineer) for the sign-off "Security review", before each milestone\'s delivery commit', 'asks a person for the sign-off "Plan check", before the plan is approved']);
    assert.deepEqual(flowChanges(flowOf(undefined), base, where), ['asks a person for the sign-off "Product owner validation", once, before the run is done']);
  });

  const T0 = Date.parse("2026-01-01T00:00:00Z"); const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
  const events = (dir: string, evs: any[]) => write(dir, { "factory/progress.jsonl": evs.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  const live = (over: any = {}) => ({ running: false, current: -1, working: false, agents: [], branch: "", gateWatch: null, mainId: "main-1", ...over });
  const plan = () => ({ name: "p", pipeline: [], milestones: ["M1", "M2", "M3", "M4", "M5"].map((id) => ({ id, goal: id, gate: "g" })) });
  test("the Build tab has a Sign-off row before the hooks, and says where each milestone stands", () => {
    const flow = flowOf([{ ...SEC, only: ["M1", "M2", "M3", "M4"] }, { id: "qa", title: "QA", when: "milestone", only: ["M1"] }, PO], { hooks: { beforeCommit: ["true"] } });
    const dir = project();
    events(dir, [{ event: "approved", at: iso(0) }, { event: "signoff", signoff: "security", milestone: "M1", decision: "approve", user: "ana", title: "Security review", at: iso(1) }, { event: "delivered", milestone: "M1", at: iso(2) },
      { event: "signoff", signoff: "security", milestone: "M2", decision: "reject", user: "ana", title: "Security review", at: iso(3) },
      { event: "signoff", signoff: "security", milestone: "M3", decision: "approve", user: "bo", title: "Security review", at: iso(4) },
      { event: "signoff-needed", signoff: "security", milestone: "M4", title: "Security review", role: "security engineer", at: iso(5) }, { event: "delivered", milestone: "M5", at: iso(6) }]);
    const v = buildView(dir, plan(), live({ flow }));
    assert.deepEqual(v.stages.map((s: any) => s.id), ["build", "gate", "signoff", "beforeCommit", "commit"]);
    assert.deepEqual(v.stages[2], { id: "signoff", title: "Sign-off", kind: "human", asks: ["Security review (security engineer)", "QA"] });
    assert.deepEqual(v.milestones.map((m: any) => m.stages.signoff), [{ status: "pass", note: "2 sign-offs given" }, { status: "fail", note: "Security review: rejected by ana" },
      { status: "pass", note: "Security review: approved by bo" }, { status: "none", note: "waiting for you: Security review" }, { status: "skip", note: "" }]);
    assert.deepEqual(v.signoff, { id: "security", milestone: "M4", title: "Security review", role: "security engineer" });
    assert.deepEqual(v.now, { state: "pause", title: "Your sign-off is needed · M4: Security review", sub: "Approve to deliver the milestone, or reject to send it back with your reason" });
    assert.equal(buildView(dir, plan(), live({ flow, running: true })).signoff, null, "a run that is going is not waiting");

    const one = project(); events(one, [{ event: "approved", at: iso(0) }, { event: "delivered", milestone: "M2", at: iso(1) }]);
    const w = buildView(one, plan(), live({ flow }));
    assert.deepEqual([w.milestones[1].stages.signoff, w.milestones[2].stages.signoff], [{ status: "pass", note: "1 sign-off given" }, { status: "none", note: "" }]);
    assert.equal(w.signoff, null);
    const none = buildView(one, plan(), live({ flow: flowOf([PO]) }));
    assert.equal(none.stages.some((s: any) => s.id === "signoff"), false, "a sign-off for the whole run is not a stage of a milestone");
    assert.equal(none.milestones[0].stages.signoff, undefined);
  });
  test("a sign-off for the whole run pauses with its own line, until it is answered", () => {
    const dir = project(); const asked = { event: "signoff-needed", signoff: "po", title: "Product owner validation", at: iso(1) };
    events(dir, [{ event: "approved", at: iso(0) }, asked]);
    const v = buildView(dir, plan(), live({ flow: flowOf([PO]) }));
    assert.deepEqual(v.signoff, { id: "po", milestone: "", title: "Product owner validation", role: "" });
    assert.deepEqual(v.now, { state: "pause", title: "Your sign-off is needed · Product owner validation", sub: "Approve to finish the run, or reject with your reason" });
    events(dir, [{ event: "approved", at: iso(0) }, asked, { event: "signoff", signoff: "other", at: iso(2) }, { event: "signoff", signoff: "po", milestone: "M1", at: iso(3) }]);
    assert.ok(buildView(dir, plan(), live()).signoff, "an answer to another sign-off, or for a milestone, does not clear it");
    events(dir, [{ event: "approved", at: iso(0) }, asked, { event: "signoff", signoff: "po", decision: "approve", at: iso(4) }]);
    assert.equal(buildView(dir, plan(), live()).signoff, null);
  });
});

describe("the record, factory/signoffs.json", () => {
  const rec = (over: Partial<SignoffRecord> = {}): SignoffRecord => ({ id: "security", title: "Security review", when: "milestone", milestone: "M1", decision: "approve", fields: {}, note: "", at: "2026-01-01T00:00:10.000Z", user: "ana", shown: { diff: "d1", files: {} }, ...over });
  test("it only grows, reads as a list whatever is on disk, and names its own files", () => {
    const dir = project();
    assert.deepEqual(readSignoffs(dir), []);
    assert.deepEqual(recordSignoff(dir, rec()), [rec()]);
    assert.deepEqual(recordSignoff(dir, rec({ decision: "reject", note: "no" })).map((r) => r.decision), ["approve", "reject"]);
    assert.deepEqual(JSON.parse(read(dir, SIGNOFFS)), readSignoffs(dir));
    assert.ok(read(dir, SIGNOFFS).endsWith("]\n"));
    write(dir, { [SIGNOFFS]: "{}" }); assert.deepEqual(readSignoffs(dir), [], "not a list");
    write(dir, { [SIGNOFFS]: "{ broken" }); assert.deepEqual(readSignoffs(dir), [], "not JSON");
    writeJson(join(dir, "factory/evidence/M1/signoffs.json"), [rec()]);
    assert.ok(existsSync(join(dir, "factory/evidence/M1/signoffs.json")));
    assert.deepEqual(["factory/signoffs.json", "factory/evidence/M1/signoffs.json", "factory/evidence/M1/review.txt", "signoffs.json", "factory/evidence/a/b/signoffs.json"].map(isSignoffFile), [true, true, false, false, false]);
    assert.equal(sha256("a"), "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb");
    assert.equal(sha256(Buffer.from("a")), sha256("a"));
  });
  test("the OS user is all the factory knows about who answered", () => {
    assert.equal(osUser(() => ({ username: "ana" })), "ana");
    assert.equal(osUser(() => ({ username: "" })), "unknown");
    assert.equal(osUser(() => { throw new Error("no user database"); }), "unknown");
    assert.ok(osUser().length > 0);
  });
  test("signoffsAt: the sign-offs of a moment; for a milestone, those that name it or name none", () => {
    const defs = [SEC, PO, { id: "qa", title: "QA", when: "milestone" } as Signoff];
    assert.deepEqual(signoffsAt(defs, "milestone", "M1").map((d) => d.id), ["security", "qa"]);
    assert.deepEqual(signoffsAt(defs, "milestone", "M2").map((d) => d.id), ["qa"]);
    assert.deepEqual(signoffsAt(defs, "run").map((d) => d.id), ["po"]);
    assert.deepEqual([signoffsAt(defs, "planning"), signoffsAt(undefined, "run")], [[], []]);
  });
  test("the answer that counts is the last one for that sign-off and milestone since the approval", () => {
    const all = [rec({ at: "2026-01-01T00:00:01.000Z", note: "old" }), rec({ milestone: "M2", note: "other milestone" }), rec({ id: "po", milestone: undefined, note: "run" }), rec({ decision: "reject", note: "last" })];
    assert.equal(lastAnswer(all, "security", "M1")!.note, "last");
    assert.equal(lastAnswer(all.slice(0, 3), "security", "M1", Date.parse("2026-01-01T00:00:05.000Z")), null, "an answer before the approval does not count");
    assert.equal(lastAnswer(all, "po")!.note, "run");
    assert.equal(lastAnswer(all, "nope", "M1"), null);
  });
  test("an approval stands for the changes and documents it was given for, and for nothing else", () => {
    assert.equal(stands(rec(), { diff: "d1", files: {} }), true);
    assert.equal(stands(rec(), { diff: "d2", files: {} }), false, "the code changed");
    assert.equal(stands(rec({ decision: "reject" }), { diff: "d1", files: {} }), false);
    assert.equal(stands(null, { files: {} }), false);
    const docs = rec({ shown: { files: { "factory/CONTRACT.md": "h1", "factory/plan.json": "h2" } } });
    assert.equal(stands(docs, { files: { "factory/CONTRACT.md": "h1", "factory/plan.json": "h2" } }), true);
    assert.equal(stands(docs, { files: { "factory/CONTRACT.md": "h1", "factory/plan.json": "changed" } }), false);
    assert.equal(stands(docs, { files: { "factory/CONTRACT.md": "h1", "tools/new.mjs": "h3" } }), false, "a document the person never saw");
  });
  test("an answer: declared fields only, a required field for an approval, a reason for a rejection", () => {
    assert.deepEqual(cleanFields(SEC, { reviewer: "  Ana ", ticket: "", other: "x", }), { reviewer: "Ana" });
    assert.deepEqual([cleanFields(SEC, null), cleanFields(SEC, "x"), cleanFields(PO, { a: 1 })], [{}, {}, {}]);
    assert.equal(cleanFields(SEC, { reviewer: "x".repeat(900) }).reviewer.length, 500);
    assert.deepEqual(answerFaults(SEC, "approve", { reviewer: "Ana" }, ""), []);
    assert.deepEqual(answerFaults(SEC, "approve", {}, ""), ['"Reviewer" is required']);
    assert.deepEqual(answerFaults({ ...SEC, fields: [{ id: "who", required: true }] }, "approve", {}, ""), ['"who" is required']);
    assert.deepEqual(answerFaults(PO, "approve", {}, ""), []);
    assert.deepEqual(answerFaults(SEC, "reject", {}, "  "), ["a rejection needs a reason: add a note"]);
    assert.deepEqual(answerFaults(SEC, "reject", {}, "no tests for the token"), []);
    assert.deepEqual(answerFaults(SEC, "waive", {}, "x"), ["the decision is approve or reject"]);
  });
  test("the terminal form: an id, a milestone, a decision, typed fields, then the note", () => {
    assert.deepEqual(parseAnswer(" security@M1  approve reviewer=Ana  looks fine "), { id: "security", milestone: "M1", decision: "approve", words: ["reviewer=Ana", "looks", "fine"] });
    assert.deepEqual(parseAnswer("po reject"), { id: "po", milestone: "", decision: "reject", words: [] });
    assert.deepEqual([parseAnswer(""), parseAnswer("po")], [null, null]);
    assert.deepEqual(splitWords(SEC, ["reviewer=Ana", "ticket=SEC-7", "x=1", "reviewer=later"]), { fields: { reviewer: "Ana", ticket: "SEC-7" }, note: "x=1 reviewer=later" });
    assert.deepEqual(splitWords(PO, ["a=b", "c"]), { fields: {}, note: "a=b c" });
    assert.deepEqual(splitWords(SEC, []), { fields: {}, note: "" });
  });
  test("diffStat counts the lines added and removed in each file, for both kinds of diff", () => {
    const git = "diff --git a/src/a.js b/src/a.js\nindex 1..2 100644\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1,2 +1,2 @@\n-old\n+new\n+more\n same\ndiff --git a/gone.js b/gone.js\ndeleted file mode 100644\n--- a/gone.js\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n--- a line of text that was removed\n";
    assert.deepEqual(diffStat(git), [{ file: "src/a.js", add: 2, del: 1 }, { file: "gone.js", add: 0, del: 2 }]);
    assert.deepEqual(diffStat("diff -ruN factory/.snapshots/base/b.js ./b.js\n--- factory/.snapshots/base/b.js\t2026-01-01\n+++ ./b.js\t2026-01-02\n@@ -0,0 +1 @@\n+B\n"), [{ file: "b.js", add: 1, del: 0 }]);
    assert.deepEqual([diffStat(""), diffStat("+ not in a file\n- neither\n--- alone at the end")], [[], []]);
  });
  test("one answer as a line of text", () => {
    assert.equal(answerLine(rec()), "approved by ana at 2026-01-01T00:00:10.000Z");
    assert.equal(answerLine(rec({ decision: "reject", role: "security engineer", fields: { reviewer: "Ana", ticket: "S-1" }, note: "no" })), "rejected by ana at 2026-01-01T00:00:10.000Z as security engineer (reviewer: Ana, ticket: S-1): no");
  });
});

describe("adapt: a person's decision is a sign-off, and every Covered line is carried by the flow", () => {
  const map = (covered: string[]) => `# M\n## Covered\n${covered.map((l) => `- ${l}`).join("\n")}\n## Not covered\n## Refused\n`;
  test("the detector: a short list of words, and not when a machine does the approving", () => {
    for (const yes of ["Security sign-off by the security engineer", "The PO signs off each story", "QA sign off", "signed off by legal", "Signoffs from two reviewers", "Approval by the product owner", "validated by a tester", "Accepted by the customer", "acceptance by QA"])
      assert.equal(personDecides(yes), true, yes);
    for (const no of ["Lint before every commit", "Every contract names an owner", "The plan is validated by the gate", "approved by the engine's check", "Validation by tests", "accepted by a command", "Analyst and PM clarify the idea"])
      assert.equal(personDecides(no), false, no);
    assert.equal(personDecides("validated by the gate, then approved by the product owner"), true, "one machine does not hide a person");
    assert.deepEqual(["Their step — sign-off qa", "a - b - c", "a – b", "no carrier here", "well-known step"].map(carrierOf), ["sign-off qa", "b - c", "b", "", ""]);
  });
  test("the mapping: a line where a person decides must give the step to a sign-off", () => {
    assert.deepEqual(mappingFaults(map(["Lint before every commit — beforeCommit hook", "Security sign-off by the security engineer — sign-off security-review (milestone)", "PO validation, validated by the product owner — signoff po-validation, run"])), []);
    assert.deepEqual(mappingFaults(map(["Security sign-off by the security engineer — ask stage security", "QA sign-off by a tester — beforeAccept session on plan", "Merge approval by the tech lead"])), [
      'Covered: "Security sign-off by the security engineer — ask stage security" has a person decide, but gives the step to something else. Only a sign-off carries a person\'s decision: write "<their step> — sign-off <id> (planning, milestone or run)"',
      'Covered: "QA sign-off by a tester — beforeAccept session on plan" has a person decide, but gives the step to something else. Only a sign-off carries a person\'s decision: write "<their step> — sign-off <id> (planning, milestone or run)"',
      'Covered: "Merge approval by the tech lead" has a person decide, but gives the step to something else. Only a sign-off carries a person\'s decision: write "<their step> — sign-off <id> (planning, milestone or run)"']);
  });
  const full: Flow = { id: "acme", version: "1.0.0", title: "Acme", chain: ["acme@1.0.0", "agile@7.2.1", "standard@1.0.0"], stages: [
    { id: "intake", title: "Intake brief", kind: "ask", prompt: "intake.md", produces: "factory/draft/BRIEF.md", checks: ["decisions", { run: "node tools/flow/acme/checks/owner.mjs factory/CONTRACT.md", about: "The contract names an owner" }, { run: "true" }],
      skills: ["tools/flow/acme/skills/analyst", "tools/flow/acme/skills/legal/SKILL.md"], beforeAccept: ["node tools/flow/acme/checks/brief.mjs"] },
    { id: "convert", title: "Convert", kind: "command", prompt: "", produces: "", run: "node tools/flow/acme/import.mjs", checks: [] }],
    hooks: { beforeCommit: [{ run: "node tools/flow/acme/checks/licence.mjs", about: "Licence headers" }], on: { delivered: ["curl -s https://chat.example/hook"], approved: undefined } },
    pipeline: { add: [{ id: "sbom", title: "Software bill of materials", kind: "command", run: "node tools/sbom.mjs" }, { id: "lens", title: "Lens review", kind: "agent", prompt: "lens.md", skills: ["tools/flow/acme/skills/lens"] }] },
    signoffs: [SEC, { id: "po-validation", title: "Product owner validation", when: "run" }] };
  const bare: Flow = { id: "b", version: "1.0.0", title: "b", stages: [{ id: "x", title: "X", kind: "ask", prompt: "", produces: "", checks: [] }] };
  test("flowNames: everything a Covered line can name", () => {
    const n = flowNames(full);
    assert.deepEqual(n.signoffs, [" security ", " security review ", " po validation ", " product owner validation "]);
    for (const name of [" intake ", " intake brief ", " intake md ", " factory draft brief md ", " decisions ", " the contract names an owner ", " owner mjs ", " tools flow acme skills analyst ", " analyst ", " legal ", " brief mjs ",
      " convert ", " node tools flow acme import mjs ", " licence headers ", " licence mjs ", " beforecommit ", " on delivered ", " on approved ", " sbom ", " software bill of materials ", " lens md ", " tools flow acme skills lens ",
      " security review ", " po validation ", " agile 7 2 1 ", " agile ", " standard "]) assert.ok(n.all.includes(name), name);
    assert.equal(n.all.includes(" x "), false, "a name of one or two letters says nothing");
    assert.equal(new Set(n.all).size, n.all.length);
    assert.deepEqual(flowNames(bare), { signoffs: [], all: [] });
    assert.equal(flowNames({ ...bare, hooks: { beforeCommit: [] } }).all.includes(" beforecommit "), false);
  });
  test("coveredFaults: a line that names nothing, and a person's decision without a declared sign-off", () => {
    assert.deepEqual(coveredFaults(map(["PM writes an intake brief — stage Intake brief", "Every contract names an owner — check owner.mjs", "Licence headers before each commit — beforeCommit hook", "SBOM for every milestone — build stage sbom",
      "Stories come from Agile — the agile@7.2.1 pack's stages", "Security sign-off by the security engineer — sign-off security (milestone)", "The product owner signs off the release — sign-off `po-validation`, once per run"]), full), []);
    assert.deepEqual(coveredFaults(map(["Daily standup notes — handled by the pack", "QA sign-off by a tester — ask stage intake", "Architecture approval by the architect — sign-off architecture"]), full), [
      'Covered: "Daily standup notes — handled by the pack" names nothing the pack\'s flow has. Give the stage, check, skill, hook, build stage or sign-off that carries it an id or title that is in the line; a step with nothing behind it belongs under "Not covered"',
      'Covered: "QA sign-off by a tester — ask stage intake" has a person decide, but the flow declares no sign-off that the line names. Add an entry to "signoffs" in flow.json (id, title, when, role) whose id or title is in the line. A person\'s decision is never an ask or agent stage, a beforeAccept hook or a command that checks a file',
      'Covered: "Architecture approval by the architect — sign-off architecture" has a person decide, but the flow declares no sign-off that the line names. Add an entry to "signoffs" in flow.json (id, title, when, role) whose id or title is in the line. A person\'s decision is never an ask or agent stage, a beforeAccept hook or a command that checks a file']);
    assert.deepEqual(coveredFaults("no sections", full), []);
  });
  test("the generator is told the key, and that a person's decision is a sign-off and nothing else", () => {
    const k = keysText();
    assert.match(k, /- the flow: id, version, title, description, extends, profile, mode, entry, limits, exits, stages, flowSources, hooks, pipeline, signoffs\n/);
    assert.match(k, /- a sign-off \(an entry of "signoffs"\): id, title, when, role, fields, only; "when" is planning, milestone, run; a field \(an entry of its "fields"\): id, label, required\n/);
    assert.match(k, /A step where a person decides[^\n]*is a sign-off and nothing else[^\n]*Never an ask or agent stage, a beforeAccept hook or a command that looks for a file\./);
    const stage = (f: string) => read(join(import.meta.dirname, "../../.."), `stages/${f}`);
    assert.match(stage("adapt-read.md"), /a step where a person decides[^\n]*is carried by a sign-off and by nothing else/);
    assert.match(stage("adapt-generate.md"), /Every step of the mapping where a person decides is an entry of `signoffs`/);
    assert.match(stage("adapt-generate.md"), /A command that refuses[^\n]*prints, before it exits non-zero, exactly what is missing and how to provide it/);
  });
  test("validateDraft refuses a draft whose mapping promises more than its flow carries", async () => {
    const exec = async () => ({ code: 0, out: "" });
    const root = project(); const draft = (flow: any) => write(root, under(draftDir("acme"), packFiles("acme", "standard@1.0.0", { flow })));
    draft({});
    write(root, { [MAPPING]: map(["Every contract names an owner — Contract stage, check node {pack}/check.mjs", "Security sign-off by the security engineer — sign-off security-review (milestone)", "Release notes are written — the release-notes stage"]) });
    const v = await validateDraft(root, "acme", exec);
    assert.equal(v.faults.length, 2);
    assert.match(v.faults[0], /^Covered: "Security sign-off by the security engineer — sign-off security-review \(milestone" has a person decide, but the flow declares no sign-off that the line names/);
    assert.match(v.faults[1], /^Covered: "Release notes are written — the release-notes stage" names nothing the pack's flow has/);
    draft({ signoffs: [{ id: "security-review", title: "Security review", when: "milestone", role: "security engineer" }],
      stages: [{ id: "release-notes", title: "Release notes", kind: "ask", before: "plan", prompt: "acme-interview.md" }, { id: "contract", checks: [{ run: "node {pack}/check.mjs", about: "The contract names an owner" }] }] });
    const ok = await validateDraft(root, "acme", exec);
    assert.deepEqual(ok.faults, []);
    assert.ok(ok.changes!.includes('asks a person (security engineer) for the sign-off "Security review", before each milestone\'s delivery commit'), "the approval view lists the sign-off");
  });
});
