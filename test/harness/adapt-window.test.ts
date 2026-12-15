// Adapt from the window (#109): the start form, the questions of the read session, the mapping the person edits, and a
// source that cannot be read. The window is a stand-in that records what the harness pushes; the model is the fake worker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { project, read } from "../helpers.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";
import { ADAPT_STATE, ANSWERS, MAPPING, draftDir, mappingText } from "../../src/adapt/adapt.ts";
import { MAPPING_OK, packFiles, under } from "../fixtures/adapt/sample.ts";

const lastNote = (f: any) => f.notes.at(-1)!.text;
const state = (dir: string) => JSON.parse(read(dir, ADAPT_STATE));
const writer = { match: "^You are writing the flow pack", write: under(draftDir("acme"), packFiles("acme")), text: "DONE" };
const QUESTIONS = `
## Questions
### What does "QA sign-off" mean in your team?
- A person tests by hand and says yes (recommended)
- The automated suite is green

### Where do the release notes go?
- CHANGELOG.md in the repository
- The wiki (recommended)
`;

test("#109: the window's form starts adapt; what is wrong is said in the form; every stop can be passed in the window", async () => {
  const dir = project({ "how.md": "We ship on Fridays.\n" });
  // The first read session does not end before the test has seen it in the window (#115: this depended on a 1.2 s session
  // against the 0.7 s at which agents are pushed, and failed under load). The fake session waits for the file `seen`.
  const seen = join(dir, "..", `seen-${process.pid}-${Date.now()}`);
  const w = useFakeWorker([{ match: "^You are mapping a way of working", times: 1, waitFor: seen, text: MAPPING_OK }, { match: "^You are mapping a way of working", text: MAPPING_OK }, writer], dir);
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    assert.equal(win.state().adapt, null);
    await win.msg({ type: "adapt-start", id: "Acme Flow", links: [" "] });
    assert.deepEqual(win.pushed().at(-1).adaptForm.faults, { id: '"Acme Flow" is not a pack id: lower-case letters, digits and dashes.',
      links: "Name at least one source: a link to a git repository (GitHub, GitLab, Bitbucket or any link that ends with .git; also a branch, folder or file in it), a link to a web page, or a file or folder of this project." });
    await win.msg({ type: "adapt-start", id: "standard" });
    assert.match(win.pushed().at(-1).adaptForm.faults.id, /"standard" is a flow pi-factory ships/);
    assert.ok(!existsSync(join(dir, ADAPT_STATE)), "a form with a fault starts nothing");

    const run1 = win.msg({ type: "adapt-start", id: " acme ", links: ["how.md", "", "how.md "] });
    const shown = () => win.pushed().some((p) => p.state?.adapting && p.state.adaptSince > 0 && p.state.adaptSessions.some((r: any) => r.label === "adapt-read" && !r.ended && Array.isArray(r.lines)));
    for (const until = Date.now() + 20_000; !shown() && Date.now() < until;) await new Promise((r) => setTimeout(r, 20));
    assert.ok(shown(), "the running session is shown with its last lines");
    writeFileSync(seen, ""); await run1;
    assert.deepEqual(win.pushed().find((p) => p.adaptForm && !Object.keys(p.adaptForm.faults).length)?.adaptForm, { faults: {} }, "the form is told the run started");
    const steps = win.pushed().filter((p) => p.state?.adapt && p.state.adapting).map((p) => p.state.adapt.step);
    assert.deepEqual([...new Set(steps)], ["sources", "read", "generate", "validate", "approve"], "the window follows every step while the run works");
    const st = win.state();
    assert.deepEqual([st.adapting, st.adapt.step, st.adapt.stop, st.adapt.links], [false, "approve", "approve", ["how.md"]]);
    assert.deepEqual(st.adaptSessions.map((r: any) => [r.label, !!r.ended, r.saved]), [["adapt-read", true, true], ["adapt-generate", true, true]], "the sessions of the run, each saved");
    assert.deepEqual(st.adapt.sources.map((x: any) => [x.link, x.read]), [["how.md", "file, 20 bytes"]]);
    assert.equal(w.log().length, 2);

    // A second start while the first works is refused in the form.
    const first = win.msg({ type: "adapt-start", id: "acme", links: ["how.md"] });
    await win.msg({ type: "adapt-start", id: "other", links: ["how.md"] });
    assert.deepEqual(win.pushed().findLast((p) => p.adaptForm)!.adaptForm.faults, { form: "adapt is already running" });
    await first;
    assert.equal(state(dir).id, "acme");

    await win.msg({ type: "adapt-approve" });
    assert.match(lastNote(f), /^factory: acme@1\.0\.0 is pinned in tools\/flow\/acme\/[^]*\nRead:\n- how\.md: file, 20 bytes$/);
    assert.equal(win.state().adapt.stop, "pinned");
    await f.factory("adapt status", win.ctx);
    assert.match(lastNote(f), /Read:\n- how\.md: file, 20 bytes$/, "status lists the sources with what they were read as");
    // "Adapt again" from the window: the id exists, so the run writes the next version (#110), as from the terminal.
    await win.msg({ type: "adapt-start", id: "acme", links: ["how.md"] });
    assert.ok(f.notes.some((n) => /^factory: acme 1\.0\.0 exists already .*so this run writes version 1\.1\.0\./.test(n.text)));
    assert.deepEqual([win.state().adapt.ref, win.state().adapt.replaces, state(dir).step], ["acme@1.1.0", "1.0.0", "validate"]);
  } finally { win.close(); }
});

test("#109: the read session asks instead of guessing: adapt stops at the questions, the harness keeps the answers, and the read session gets them", async () => {
  const dir = project({ "how.md": "QA signs off. Then we write release notes.\n" });
  const w = useFakeWorker([
    { match: "^You are mapping[^]*these are the answers[^]*QA sign-off[^]*— The automated suite is green\\n- Where do the release notes go\\? — In Confluence, by the QA lead\\n", text: MAPPING_OK },
    { match: "^You are mapping", times: 1, text: `Here it is.\n\n${MAPPING_OK}${QUESTIONS}` },
    writer,
  ], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("adapt acme how.md", c);
  assert.equal(lastNote(f), [
    "factory: adapt has 2 questions for you before the mapping is final:",
    '1. What does "QA sign-off" mean in your team?', "   1) A person tests by hand and says yes (recommended)", "   2) The automated suite is green",
    "2. Where do the release notes go?", "   1) CHANGELOG.md in the repository", "   2) The wiki (recommended)",
    "Read:", "- how.md: file, 43 bytes",
    "Answer each one: /factory adapt answer <question> <the number of an answer, or your own words>. Then /factory adapt next. Or /factory adapt skip, and the recommendations are used. In the window the questions are on the Start tab.",
  ].join("\n"));
  assert.deepEqual([state(dir).step, state(dir).asked, state(dir).questions.length], ["questions", 1, 2]);
  assert.ok(!/Questions/.test(read(dir, MAPPING)), "the questions are not part of the mapping");
  assert.deepEqual(events(dir, "adapt-questions").map((e) => e.questions.length), [2]);

  await f.factory("adapt next", c);
  assert.match(lastNote(f), /^factory: 2 questions have no answer yet: \/factory adapt answer/);
  await f.factory("adapt answer 3 x", c);
  assert.match(lastNote(f), /^factory: use \/factory adapt answer <question 1 to 2>/);
  await f.factory("adapt answer 1 2", c);
  assert.equal(lastNote(f), "factory: question 1 is answered: The automated suite is green. 1 more to answer");
  await f.factory("adapt status", c);
  assert.match(lastNote(f), /2\) The automated suite is green\n   answered: The automated suite is green\n2\. Where/);
  // The second answer comes from the window, in the person's own words.
  const win = await openWindow(f, dir);
  try {
    assert.equal(win.state().adapt.stop, "questions");
    await win.msg({ type: "adapt-answer", n: 2, text: "In Confluence,\nby the QA lead" });
    assert.equal(lastNote(f), "factory: question 2 is answered: In Confluence, by the QA lead. Every question has an answer: go on with /factory adapt next");
    assert.deepEqual(JSON.parse(read(dir, ANSWERS)).map((a: any) => [a.round, a.answer, a.by]), [[1, "The automated suite is green", "person"], [1, "In Confluence, by the QA lead", "person"]]);
    assert.deepEqual(win.state().adapt.questions.map((q: any) => q.answer), ["The automated suite is green", "In Confluence, by the QA lead"]);
    await win.msg({ type: "adapt-next" });
    assert.match(lastNote(f), /^factory: the pack acme@1\.0\.0 passed/);
    assert.deepEqual(w.log().map((l) => l.rule), [1, 0, 2], "the read session ran again, with the answers in its prompt");
    assert.equal(state(dir).questions, undefined);
    await f.factory("adapt answer 1 1", c);
    assert.equal(lastNote(f), "factory: adapt has no question waiting for an answer");
    await f.factory("adapt skip", c);
    assert.equal(lastNote(f), "factory: adapt has no question waiting for an answer");
  } finally { win.close(); }
});

test("#109: Skip the questions: the recommendations are used, and the mapping written with them stands", async () => {
  const dir = project({ "how.md": "x" });
  const w = useFakeWorker([{ match: "^You are mapping", text: `${MAPPING_OK}${QUESTIONS}` }, writer], dir);
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    await win.msg({ type: "adapt-start", id: "acme", links: ["how.md"] });
    assert.equal(win.state().adapt.stop, "questions");
    await win.msg({ type: "adapt-skip" });
    assert.deepEqual(JSON.parse(read(dir, ANSWERS)).map((a: any) => [a.answer, a.by]), [["A person tests by hand and says yes", "recommendation"], ["The wiki", "recommendation"]]);
    assert.equal(win.state().adapt.step, "approve");
    assert.deepEqual(w.log().map((l) => l.rule), [0, 1], "no second read session: the mapping was written as if the recommendations were chosen");
  } finally { win.close(); }
});

test("#109: the mapping the person edits in the window is written by the harness and checked again", async () => {
  const dir = project({ "how.md": "x" });
  const w = useFakeWorker([{ match: "^You are mapping", text: "# M\n## Covered\n- Lint before every commit — beforeCommit hook\n- The weekly release meeting — a build stage\n" }, writer], dir);
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    await win.msg({ type: "adapt-start", id: "acme", links: ["how.md"] });
    const a = win.state().adapt;
    assert.deepEqual([a.stop, a.faults, a.covered.length], ["mapping", ['MAPPING.md has no "## Not covered" section', 'MAPPING.md has no "## Refused" section'], 2]);

    // The person moves a line to Not covered and adds a refused step without a rule: the engine says what is missing.
    const lines = { covered: ["Lint before every commit — beforeCommit hook"], notCovered: ["The weekly release meeting — people decide it"], refused: ["Skip review for hotfixes"] };
    await win.msg({ type: "adapt-mapping", ...lines });
    assert.equal(read(dir, MAPPING), mappingText("acme", lines));
    assert.deepEqual([win.state().adapt.stop, win.state().adapt.faults], ["mapping", ['Refused: "Skip review for hotfixes" names no rule of the factory (R1, R2, R3, R4, R5, R6, R7, R8)', 'Refused: "Skip review for hotfixes" gives no nearest allowed alternative ("instead: …")']]);
    assert.equal(w.log().length, 3, "checking the person's lines calls no model");

    lines.refused = ["Skip review for hotfixes — R7: it would be committed while red — instead: the same review, and a waiver on the record"];
    await win.msg({ type: "adapt-mapping", ...lines });
    assert.deepEqual([win.state().adapt.stop, win.state().adapt.refused.map((r: any) => r.rule), w.log().length], ["approve", ["R7"], 4]);

    // At approval nothing changed: the pack stands. A changed line: the pack is written again from the new mapping.
    const sha = state(dir).sha256;
    await win.msg({ type: "adapt-mapping", ...lines });
    assert.deepEqual([state(dir).step, state(dir).sha256, w.log().length], ["approve", sha, 4]);
    lines.notCovered.push("Release notes — the wiki, by hand");
    await win.msg({ type: "adapt-mapping", ...lines });
    assert.deepEqual([state(dir).step, w.log().length, win.state().adapt.notCovered.length], ["approve", 5, 2]);
    assert.deepEqual(events(dir, "adapt-mapping-edited").map((e) => [e.by, e.covered, e.notCovered, e.refused]), [["human", 1, 1, 1], ["human", 1, 1, 1], ["human", 1, 2, 1]]);

    // Not while planning is active: the factory says so, and the mapping stays.
    writeFileSync(join(dir, "factory/planning.json"), JSON.stringify({ active: true, idea: "x", stage: "interview", problems: [] }));
    const g = await loadHarness(); const win2 = await openWindow(g, dir);
    try {
      await win2.msg({ type: "adapt-mapping", covered: [] });
      assert.equal(lastNote(g), "factory: finish or stop the current run or planning first");
      await win2.msg({ type: "adapt-start", id: "acme", links: ["how.md"] });
      assert.deepEqual(win2.pushed().at(-1).adaptForm.faults, { form: "finish or stop the current run or planning first" });
      assert.equal(read(dir, MAPPING), mappingText("acme", lines));
    } finally { win2.close(); }
  } finally { win.close(); }
});

test("#109: a source that cannot be read stops adapt before any model is called, and the summary names the source, not a draft", async () => {
  const dir = project({ "how.md": "x" });
  const w = useFakeWorker([], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("adapt acme how.md docs/missing.md", c);
  assert.equal(lastNote(f), [
    "factory: adapt could not read every source, so no model was called:", "- docs/missing.md is neither a URL nor a file or folder here",
    "Read:", "- how.md: file, 1 bytes",
    'Name sources that can be read and start again: /factory adapt acme <link or file> [more…]. In the window: "Edit the sources".',
  ].join("\n"));
  assert.equal(state(dir).step, "sources");
  const win = await openWindow(f, dir);
  try {
    assert.deepEqual([win.state().adapt.stop, win.state().adapt.faults], ["sources", ["docs/missing.md is neither a URL nor a file or folder here"]]);
    // "Try the same sources again", once the file is there: the run goes on to the read session.
    writeFileSync(join(dir, "how2.md"), "y"); writeFileSync(join(dir, ADAPT_STATE), JSON.stringify({ ...state(dir), links: ["how.md", "how2.md"] }));
    await win.msg({ type: "adapt-next" });
    assert.deepEqual([state(dir).step, state(dir).sources.length, w.log().length], ["mapping", 2, 3]);
  } finally { win.close(); }
  // A run that was cut off (pi was closed in the middle of a session) says so, and how to go on.
  writeFileSync(join(dir, ADAPT_STATE), JSON.stringify({ ...state(dir), step: "generate", faults: [] }));
  await f.factory("adapt status", c);
  assert.equal(lastNote(f), "factory: adapt was cut off at generate. Read:\n- how.md: file, 1 bytes\n- how2.md: file, 1 bytes\nGo on with /factory adapt next");
});
