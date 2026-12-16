// The person's part of adapt (#109): the start form, the questions of the read session and their answers, and the
// mapping the person edits. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADAPT_STATE, ANSWERS, type AdaptDeps, MAPPING, MAX_QUESTIONS, QUESTION_ROUNDS, STEPS, adaptForm, adaptView, answerAdapt, continueAdapt, draftDir, editMapping, idFault, mappingChanged, mappingFaults, mappingText, pinAdapted,
  parseAdapt, questionsText, readAdapt, runAdapt, section, skipQuestions, splitQuestions } from "../../../src/adapt/adapt.ts";
import { project, read, write } from "../../helpers.ts";
import { MAPPING_OK, packFiles, under } from "../../fixtures/adapt/sample.ts";

const exec = async (cmd: string, cwd: string) => { try { return { code: 0, out: execFileSync("bash", ["-c", cmd], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; } catch (e: any) { return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` }; } };
/** Deps whose model answers from a script: each call takes the next answer for its label (the last one stays). */
function deps(root: string, script: Record<string, { code?: number; text?: string; write?: Record<string, string> }[]>) {
  const calls: { label: string; prompt: string }[] = []; const events: [string, any][] = [];
  const d: AdaptDeps = {
    agent: async (prompt, o) => { calls.push({ label: o.label, prompt }); const list = script[o.label]; const a = list.length > 1 ? list.shift()! : list[0]; if (a.write) write(root, a.write); return { code: a.code ?? 0, text: a.text ?? "DONE" }; },
    prompt: (file, vars) => `${file}\n${Object.entries(vars).map(([k, v]) => `${k}=${v}`).join("\n")}`,
    fetchText: async () => { throw new Error("no page is fetched here"); }, exec, log: (e, data) => events.push([e, data]),
  };
  return { d, calls, events, reads: () => calls.filter((c) => c.label === "adapt-read").length, writes: () => calls.filter((c) => c.label === "adapt-generate").length };
}
const good = { write: under(draftDir("acme"), packFiles("acme")) };
const state = (root: string) => readAdapt(root)!;
const setState = (root: string, over: Record<string, unknown>) => writeFileSync(join(root, ADAPT_STATE), JSON.stringify({ ...state(root), ...over }));
const Q1 = `\n## Questions\n### What does "QA sign-off" mean in your team?\n- A person tests by hand and says yes (recommended)\n- The automated suite is green\n`;
const Q2 = `\n## Questions\n1. Where do the **release notes** go?\n- CHANGELOG.md\n- The wiki (recommended)\n2) Who cuts the release?\n`;

test("adaptForm and idFault: the window's form is checked as the terminal command is", () => {
  assert.deepEqual(adaptForm(" acme-agile ", [" docs/how.md", "", "https://docs.example/ ", "docs/how.md"]), { id: "acme-agile", links: ["docs/how.md", "https://docs.example/"], faults: {} });
  assert.deepEqual(adaptForm("", []).faults, { id: "Give the pack an id: lower-case letters, digits and dashes, for example acme-way.",
    links: "Name at least one source: a link to a git repository (GitHub, GitLab, Bitbucket or any link that ends with .git; also a branch, folder or file in it), a link to a web page, or a file or folder of this project." });
  assert.deepEqual(adaptForm("Acme", ["x"]).faults, { id: '"Acme" is not a pack id: lower-case letters, digits and dashes.' });
  assert.deepEqual(adaptForm("standard", ["  "]).faults.id, '"standard" is a flow pi-factory ships. Give the adapted pack an id of its own, for example acme-standard');
  assert.deepEqual([idFault("acme"), idFault("a.b"), idFault("a/b")], ["", '"a.b" is not a pack id: lower-case letters, digits and dashes.', '"a/b" is not a pack id: lower-case letters, digits and dashes.']);
  // The terminal's errors are the ones it had: the same check, with how to use the command after it.
  assert.match((parseAdapt("Acme x") as any).error, /^"Acme" is not a pack id: lower-case letters, digits and dashes\. use \/factory adapt <pack id>/);
  assert.equal((parseAdapt("standard x") as any).error, '"standard" is a flow pi-factory ships. Give the adapted pack an id of its own, for example acme-standard');
  assert.deepEqual(STEPS, ["sources", "read", "questions", "mapping", "generate", "validate", "approve", "pinned"]);
});

test("splitQuestions: the read session's questions are taken out of the mapping, each with its answers and its recommendation", () => {
  assert.deepEqual(splitQuestions(MAPPING_OK), { mapping: MAPPING_OK, questions: [] });
  const r = splitQuestions(`${MAPPING_OK}${Q1}`);
  assert.equal(r.mapping, `${MAPPING_OK}\n`);
  assert.deepEqual(r.questions, [{ question: 'What does "QA sign-off" mean in your team?', options: ["A person tests by hand and says yes", "The automated suite is green"], recommended: "A person tests by hand and says yes" }]);
  // Numbered questions, bold marks, a recommendation that is not the first answer, and a question without answers.
  assert.deepEqual(splitQuestions(Q2).questions, [{ question: "Where do the release notes go?", options: ["CHANGELOG.md", "The wiki"], recommended: "The wiki" }, { question: "Who cuts the release?", options: [], recommended: "" }]);
  // The section may stand before another one: what follows it stays in the mapping. Without a mark the first answer is the recommendation.
  const mid = splitQuestions("# M\n## Covered\n- a\n## questions\nI have two.\n- an answer before any question\n### One?\n- yes\n- no (Recommended)\n- maybe (recommended)\n* four\n- five\n\nsome words\n## Refused\n- x\n");
  assert.equal(mid.mapping, "# M\n## Covered\n- a\n## Refused\n- x\n");
  assert.deepEqual(mid.questions, [{ question: "One?", options: ["yes", "no", "maybe", "four"], recommended: "no" }]);
  assert.deepEqual(splitQuestions("## Questions\n### A?\n- x\n- y\n").questions[0].recommended, "x");
  // Five questions at most.
  const many = splitQuestions(`## Questions\n${[1, 2, 3, 4, 5, 6, 7].map((n) => `### Q${n}?\n- a\n- b\n`).join("")}`);
  assert.deepEqual([many.questions.length, many.questions.at(-1)!.question, MAX_QUESTIONS, QUESTION_ROUNDS], [5, "Q5?", 5, 2]);
});

test("questionsText: the questions for the terminal, with numbers to answer by", () => {
  assert.equal(questionsText([{ question: "A?", options: ["x", "y"], recommended: "y" }, { question: "B?", options: [], recommended: "", answer: "by hand", by: "person" }]),
    "1. A?\n   1) x\n   2) y (recommended)\n2. B?\n   answered: by hand\n");
});

test("mappingText: the person's three lists as MAPPING.md, one line each", () => {
  const text = mappingText("acme", { covered: [" Lint —\n beforeCommit hook ", "- Owner — a check", "", "  "], notCovered: ["* The meeting — people"], refused: "not a list" });
  assert.equal(text, "# Mapping for acme\n\n## Covered\n- Lint — beforeCommit hook\n- Owner — a check\n\n## Not covered\n- The meeting — people\n\n## Refused\n");
  assert.deepEqual(mappingFaults(text), []);
  assert.deepEqual([section(text, "Covered"), section(text, "Not covered"), section(text, "Refused")], [["Lint — beforeCommit hook", "Owner — a check"], ["The meeting — people"], []]);
  assert.deepEqual(mappingFaults(mappingText("acme", {})), ['"## Covered" lists no step: the pack would change nothing']);
});

test("adapt asks the person: two rounds of questions at most, the answers are kept by the harness and given to the read session", async () => {
  const root = project({ "how.md": "x" });
  const { d, calls, events, reads, writes } = deps(root, { "adapt-read": [{ text: `Here it is.\n${MAPPING_OK}${Q1}` }, { text: `${MAPPING_OK}${Q2}` }, { text: `${MAPPING_OK}${Q1}` }], "adapt-generate": [good] });
  assert.equal((answerAdapt(root, 1, "x") as any).error, "adapt has no question waiting for an answer");
  assert.equal((skipQuestions(root) as any).error, "adapt has no question waiting for an answer");

  const s = await runAdapt(root, "acme", ["how.md"], d);
  assert.deepEqual([s.step, s.asked, s.faults, s.questions!.length, reads(), writes()], ["questions", 1, [], 1, 1, 0]);
  assert.ok(Date.parse(s.started!) > 0);
  assert.equal(read(root, MAPPING), MAPPING_OK, "the mapping is kept without the questions");
  assert.doesNotMatch(calls[0].prompt, /these are the answers|may not ask/);
  assert.deepEqual(events.find(([e]) => e === "adapt-questions")![1], { round: 1, questions: ['What does "QA sign-off" mean in your team?'] });
  assert.deepEqual([adaptView(root)!.stop, adaptView(root)!.questions!.length], ["questions", 1]);

  assert.equal((await continueAdapt(root, d) as any).error, "1 question has no answer yet: /factory adapt answer <question> <the number of an answer, or your own words>, or /factory adapt skip to use the recommendations");
  assert.equal((answerAdapt(root, 2, "x") as any).error, "use /factory adapt answer <question 1 to 1> <the number of an answer, or your own words>");
  assert.equal((answerAdapt(root, 1, "  ") as any).error, "use /factory adapt answer <question 1 to 1> <the number of an answer, or your own words>");
  assert.equal((answerAdapt(root, 1, "4") as any).questions[0].answer, "4", "a number that is no answer of the question is the person's own words");
  assert.deepEqual((answerAdapt(root, 1, " 2 ") as any).questions[0], { question: 'What does "QA sign-off" mean in your team?', options: ["A person tests by hand and says yes", "The automated suite is green"], recommended: "A person tests by hand and says yes", answer: "The automated suite is green", by: "person" });
  assert.deepEqual(JSON.parse(read(root, ANSWERS)).map((a: any) => [a.round, a.question, a.answer, a.by]), [[1, 'What does "QA sign-off" mean in your team?', "The automated suite is green", "person"]]);

  // The read session runs again with the answer, and asks a second time.
  const s2 = await continueAdapt(root, d) as any;
  assert.match(calls[1].prompt, /faults=\n\nYou asked the person, and these are the answers\. They decide: write the mapping by them, and do not ask the same thing again\.\n- What does "QA sign-off" mean in your team\? — The automated suite is green\n$/);
  assert.deepEqual([s2.step, s2.asked, s2.questions.length, reads()], ["questions", 2, 2, 2]);
  assert.equal((await continueAdapt(root, d) as any).error.slice(0, 31), "2 questions have no answer yet:");
  assert.equal((answerAdapt(root, 1, "In Confluence") as any).questions[0].answer, "In Confluence");
  const skipped = skipQuestions(root) as any;
  assert.deepEqual(skipped.questions.map((q: any) => [q.answer, q.by]), [["In Confluence", "person"], ["decide yourself, and say what you assumed", "recommendation"]]);
  assert.deepEqual(JSON.parse(read(root, ANSWERS)).map((a: any) => [a.round, a.answer]), [[1, "The automated suite is green"], [2, "In Confluence"], [2, "decide yourself, and say what you assumed"]]);

  // The rounds of questions are used up: the session is told, and what it still asks is left out.
  const s3 = await continueAdapt(root, d) as any;
  assert.match(calls[2].prompt, /- Where do the release notes go\? — In Confluence\n- Who cuts the release\? — decide yourself, and say what you assumed \(your recommendation: the person left it to you\)\n\n\nYou may not ask more questions now: leave out the Questions section\. Where something is still unclear, decide, and say in that line what you assumed\.\n$/);
  assert.deepEqual([s3.step, s3.questions, s3.asked, reads(), writes()], ["approve", undefined, 2, 3, 1]);
  assert.equal(read(root, MAPPING), MAPPING_OK);
});

test("adapt asks the person: with only recommendations a mapping that passes stands; one that does not is written again; a session that failed asks nothing", async () => {
  const root = project({ "how.md": "x" });
  const { d, reads, writes } = deps(root, { "adapt-read": [{ text: `${MAPPING_OK}${Q1}` }], "adapt-generate": [good] });
  await runAdapt(root, "acme", ["how.md"], d);
  skipQuestions(root);
  assert.deepEqual(JSON.parse(read(root, ANSWERS)).map((a: any) => [a.answer, a.by]), [["A person tests by hand and says yes", "recommendation"]]);
  const s = await continueAdapt(root, d) as any;
  assert.deepEqual([s.step, s.questions, reads(), writes()], ["approve", undefined, 1, 1]);

  // The mapping that came with the questions has a fault: the read session writes it again, with the recommendations as answers.
  const two = deps(root, { "adapt-read": [{ text: `# M\n## Covered\n- a\n${Q1}` }, { text: MAPPING_OK }], "adapt-generate": [good] });
  assert.equal((await runAdapt(root, "acme", ["how.md"], two.d)).step, "questions");
  skipQuestions(root);
  assert.deepEqual([(await continueAdapt(root, two.d) as any).step, two.reads()], ["approve", 2]);
  assert.match(two.calls[1].prompt, /A person tests by hand and says yes \(your recommendation: the person left it to you\)/);

  // After the answers the mapping is still refused three times: adapt waits at the mapping, as without questions.
  const three = deps(root, { "adapt-read": [{ text: `# M\n## Covered\n- a\n${Q1}` }, { text: "# M\n## Covered\n- a\n" }], "adapt-generate": [good] });
  await runAdapt(root, "acme", ["how.md"], three.d); answerAdapt(root, 1, "1");
  assert.deepEqual([(await continueAdapt(root, three.d) as any).step, three.reads()], ["mapping", 4]);

  // A session that ended with an error: its text is not trusted, also not its questions.
  const bad = deps(root, { "adapt-read": [{ code: 1, text: `${MAPPING_OK}${Q1}` }], "adapt-generate": [good] });
  const b = await runAdapt(root, "acme", ["how.md"], bad.d);
  assert.deepEqual([b.step, b.faults, b.questions], ["mapping", ["the read session ended with exit 1"], undefined]);
});

test("editMapping: the person's lines are written by the harness, checked, and the pack follows them", async () => {
  const root = project({ "how.md": "x" });
  const { d, events, reads, writes } = deps(root, { "adapt-read": [{ text: "# M\n## Covered\n- Lint — beforeCommit hook\n" }], "adapt-generate": [good] });
  assert.equal((await editMapping(root, {}, d) as any).error, "the mapping can be changed once adapt stopped at the mapping, at the pack's check or at approval");
  await runAdapt(root, "acme", ["how.md"], d);
  assert.deepEqual([state(root).step, reads()], ["mapping", 3]);

  // Still a fault: it waits at the mapping, and no model is called.
  const lines = { covered: ["Lint — beforeCommit hook"], notCovered: [] as string[], refused: ["Skip review"] };
  const s1 = await editMapping(root, lines, d) as any;
  assert.deepEqual([s1.step, s1.faults.length, read(root, MAPPING), reads(), writes()], ["mapping", 2, mappingText("acme", lines), 3, 0]);
  // It passes: the pack is written from it.
  lines.refused = ["Skip review — R7: committed while red — instead: the same review"];
  const s2 = await editMapping(root, lines, d) as any;
  assert.deepEqual([s2.step, s2.faults, writes()], ["approve", [], 1]);
  // The file is gone and the run is back at the mapping: the lines are written again.
  rmSync(join(root, MAPPING)); setState(root, { step: "mapping" });
  assert.deepEqual([(await editMapping(root, lines, d) as any).step, read(root, MAPPING), writes()], ["approve", mappingText("acme", lines), 2]);

  // At approval: nothing changed, the pack stands; a change, and it is written again from the new mapping.
  const sha = state(root).sha256;
  assert.deepEqual([(await editMapping(root, lines, d) as any).sha256, writes()], [sha, 2]);
  lines.notCovered = ["The release meeting — people"];
  const s3 = await editMapping(root, lines, d) as any;
  assert.deepEqual([s3.step, writes(), adaptView(root)!.notCovered], ["approve", 3, ["The release meeting — people"]]);
  // A mapping with a fault at approval: back to the mapping, and what passed before is no longer offered for approval.
  const s4 = await editMapping(root, { ...lines, covered: [] }, d) as any;
  assert.deepEqual([s4.step, s4.faults, s4.sha256, s4.changes, s4.chain], ["mapping", ['"## Covered" lists no step: the pack would change nothing'], undefined, undefined, undefined]);
  await editMapping(root, lines, d);
  assert.deepEqual(events.filter(([e]) => e === "adapt-mapping-edited").map(([, x]) => [x.by, x.covered, x.notCovered, x.refused]), [["human", 1, 0, 1], ["human", 1, 0, 1], ["human", 1, 0, 1], ["human", 1, 1, 1], ["human", 0, 1, 1], ["human", 1, 1, 1]]);

  // The pack was refused and the mapping is as it was: the model gets three more rounds, with the faults. Changed: the pack is written anew.
  setState(root, { step: "validate", faults: ["the self-test failed"] }); write(root, { [`${draftDir("acme")}/self-test.mjs`]: "process.exit(3);\n" });
  const n = writes();
  assert.deepEqual([(await editMapping(root, lines, d) as any).step, writes()], ["approve", n + 1]);
  setState(root, { step: "validate", faults: ["the self-test failed"] });
  assert.deepEqual([(await editMapping(root, { ...lines, notCovered: [] }, d) as any).step, writes(), section(read(root, MAPPING), "Not covered")], ["approve", n + 2, []]);
  // Not once it is pinned.
  setState(root, { step: "pinned" });
  assert.match((await editMapping(root, lines, d) as any).error, /^the mapping can be changed once/);
});

test("#115 MAPPING.md changed by hand at the approval stop: /factory adapt next checks it and writes the pack again, as Check again does", async () => {
  const root = project({ "how.md": "x" });
  const { d, events, writes } = deps(root, { "adapt-read": [{ text: MAPPING_OK }], "adapt-generate": [good] });
  await runAdapt(root, "acme", ["how.md"], d);
  assert.deepEqual([state(root).step, writes(), typeof state(root).mapping, mappingChanged(root, state(root))], ["approve", 1, "string", false]);
  // Nothing changed: there is nothing to continue. A new title or blank lines are not a change of the mapping.
  const ready = { error: "the pack is ready: approve it with /factory adapt approve" };
  assert.deepEqual(await continueAdapt(root, d), ready);
  writeFileSync(join(root, MAPPING), read(root, MAPPING).replace(/^# .*$/m, "# Our mapping").replace(/\n## /g, "\n\n\n## "));
  assert.deepEqual([await continueAdapt(root, d), writes()], [ready, 1]);

  // A line added by hand: the pack on offer was written from the old mapping, so it cannot be pinned as it is.
  const edited = read(root, MAPPING).replace(/(## Not covered\s*\n)/, "$1- The release meeting — people\n");
  writeFileSync(join(root, MAPPING), edited);
  assert.equal(mappingChanged(root, state(root)), true);
  assert.equal(pinAdapted(root), "factory/adapt/MAPPING.md changed after the pack was written from it: run /factory adapt next, which checks the mapping and writes the pack again");
  assert.equal(state(root).step, "approve");
  const s1 = await continueAdapt(root, d) as any;
  assert.deepEqual([s1.step, s1.faults, writes(), read(root, MAPPING), mappingChanged(root, s1)], ["approve", [], 2, edited, false]);
  assert.deepEqual(events.filter(([e]) => e === "adapt-mapping-edited").map(([, x]) => [x.by, x.in, x.notCovered]), [["human", "file", section(edited, "Not covered").length]]);
  assert.equal(pinAdapted(root), ""); setState(root, { step: "approve" });

  // A change that the engine refuses: the run is back at the mapping with the fault, and nothing is offered for approval.
  writeFileSync(join(root, MAPPING), edited.replace(/(## Refused\s*\n)/, "$1- Skip review\n"));
  const s2 = await continueAdapt(root, d) as any;
  assert.deepEqual([s2.step, s2.faults.length > 0, s2.sha256, s2.mapping, writes()], ["mapping", true, undefined, undefined, 2]);
  // Fixed by hand, then next: the pack is written from it.
  writeFileSync(join(root, MAPPING), edited);
  assert.deepEqual([(await continueAdapt(root, d) as any).step, writes()], ["approve", 3]);

  // The window's Check again after a change by hand, with the lists as the file has them: the pack is written again too.
  const again = edited.replace("- The release meeting — people\n", "- The release meeting — people\n- The retrospective — people\n");
  writeFileSync(join(root, MAPPING), again);
  const lists = { covered: section(again, "Covered"), notCovered: section(again, "Not covered"), refused: section(again, "Refused") };
  assert.deepEqual([(await editMapping(root, lists, d) as any).step, writes(), mappingChanged(root, state(root))], ["approve", 4, false]);

  // The file deleted at approval is a change as well; and a run older than this check keeps no hash, so it reads as unchanged.
  rmSync(join(root, MAPPING));
  const s3 = await continueAdapt(root, d) as any;
  assert.deepEqual([s3.step, s3.faults], ["mapping", ["factory/adapt/MAPPING.md is missing"]]);
  writeFileSync(join(root, MAPPING), again); setState(root, { step: "approve", mapping: undefined });
  writeFileSync(join(root, MAPPING), edited);
  assert.deepEqual([mappingChanged(root, state(root)), await continueAdapt(root, d)], [false, ready]);
});

test("adaptView: where the run waits for the person, and the Refused lines as they are written", () => {
  const root = project({ [MAPPING]: MAPPING_OK });
  const at = (over: Record<string, unknown>) => { writeFileSync(join(root, ADAPT_STATE), JSON.stringify({ id: "acme", links: [], hosts: [], round: 1, faults: [], sources: [], ...over })); const v = adaptView(root)!; return [v.step, v.stop]; };
  assert.deepEqual(at({ step: "read" }), ["read", ""]);
  assert.deepEqual(at({ step: "generate" }), ["generate", ""]);
  assert.deepEqual(at({ step: "sources", round: 0, faults: ["x cannot be read"] }), ["sources", "sources"]);
  assert.deepEqual(at({ step: "read", round: 0, faults: ["x cannot be read"] }), ["sources", "sources"], "a run older than #109 kept a source's fault under read");
  assert.deepEqual(at({ step: "read", round: 0 }), ["read", ""]);
  assert.deepEqual(at({ step: "questions", questions: [] }), ["questions", "questions"]);
  assert.deepEqual(at({ step: "mapping", faults: ["no section"] }), ["mapping", "mapping"]);
  assert.deepEqual(at({ step: "validate", faults: ["self-test"] }), ["validate", "validate"]);
  assert.deepEqual(at({ step: "approve" }), ["approve", "approve"]);
  assert.deepEqual(at({ step: "pinned" }), ["pinned", "pinned"]);
  assert.deepEqual(adaptView(root)!.refusedLines, ["Skip review for hotfixes — R7: a hotfix would be committed before its blocking review is green — instead: a hotfix runs the same review, and a person can waive a stage on the record"]);
});
