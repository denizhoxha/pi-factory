// The adapt card of the window (#109): the page's own script (web/index.html) runs in Node (test/page.ts) with the state
// the harness builds (adaptView). What the card says, which action each stop offers, and what a click sends. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { ADAPT_STATE, MAPPING, adaptView } from "../../../src/adapt/adapt.ts";
import { project } from "../../helpers.ts";
import { loadPage } from "../../page.ts";
import { MAPPING_OK } from "../../fixtures/adapt/sample.ts";

const SOURCES = [{ link: "https://github.com/acme/ways", file: "factory/adapt/sources/01-ways/", kind: "repository", files: 214, bytes: 1_200_000 }, { link: "docs/how-we-ship.md", file: "factory/adapt/sources/02-how-we-ship.md", kind: "file", bytes: 2100 }];
/** The window's state with an adapt run at this point, as the harness would push it. */
function at(over: Record<string, unknown>, extra: Record<string, unknown> = {}, mapping = MAPPING_OK) {
  const root = project({ [MAPPING]: mapping, [ADAPT_STATE]: JSON.stringify({ id: "acme", links: SOURCES.map((s) => s.link), hosts: [], round: 1, faults: [], sources: SOURCES, at: "2026-12-10T10:00:00.000Z", ...over }) });
  return { adapt: adaptView(root), adapting: false, adaptSince: 0, adaptSessions: [], running: false, planning: null, hasPlan: false, question: null, ...extra };
}
const none = { adapt: null, adapting: false, adaptSince: 0, adaptSessions: [], running: false, planning: null, hasPlan: false, question: null };
const labels = (p: ReturnType<typeof loadPage>) => [...p.html().matchAll(/<button\b([^>]*)>([^<]*)</g)].map(([, a, t]) => `${/\bdisabled\b/.test(a) ? "(off) " : ""}${/class="primary"/.test(a) ? "*" : ""}${t.trim()}`);

test("#109 the window offers adapt, and its form says what is wrong before anything is sent", () => {
  const p = loadPage(none); p.draw();
  assert.match(p.text(), /^Adapt the factory to how your team works Adapt… Does your team follow a framework/);
  assert.match(p.mini(), /Adapt the factory to how your team works/);
  p.click('[data-adaptgo="new"]');
  assert.deepEqual(labels(p), ["(off) Remove", "Add a source", "*Start", "Cancel"]);
  assert.match(p.text(), /A source is a link to a git repository \(GitHub, GitLab, Bitbucket, or any link that ends with \.git ; also a branch, folder or file in it\), a link to a web page, or a file or folder of this project\./);

  p.click("#adaptStart");
  assert.match(p.text(), /Give the pack an id: lower-case letters, digits and dashes, for example acme-way\./); assert.match(p.text(), /Name at least one source\./);
  p.type("#adaptId", "Acme Agile"); p.type("#adaptSrc0", "  "); p.click("#adaptStart");
  assert.match(p.text(), /"Acme Agile" is not a pack id: lower-case letters, digits and dashes\./);
  assert.deepEqual(p.sent, [], "a form with a fault sends nothing");

  // Rows: add two, remove the first; the values typed stay.
  p.type("#adaptSrc0", "https://github.com/acme/ways"); p.click("#adaptSrcAdd"); p.type("#adaptSrc1", " docs/how-we-ship.md "); p.click("#adaptSrcAdd");
  assert.deepEqual(p.find("[data-src]").map((e) => e.value), ["https://github.com/acme/ways", " docs/how-we-ship.md ", ""]);
  p.click('[data-srcdel="0"]');
  assert.deepEqual(p.find("[data-src]").map((e) => e.value), [" docs/how-we-ship.md ", ""]);
  p.type("#adaptId", "agile"); p.key("#adaptSrc0", "Enter");
  assert.deepEqual(p.sent, [{ type: "adapt-start", id: "agile", links: ["docs/how-we-ship.md"] }]);

  // The factory answers: a fault is shown at its field and the form stays; no fault, and the form gives way to the run.
  p.push({ state: none, adaptForm: { faults: { id: '"agile" is a flow pi-factory ships. Give the adapted pack an id of its own, for example acme-agile' } } });
  assert.match(p.text(), /"agile" is a flow pi-factory ships/); assert.equal(p.find("#adaptId")[0].value, "agile");
  p.push({ state: none, adaptForm: { faults: { form: "adapt is already running" } } });
  assert.match(p.text(), /adapt is already running Start Cancel$/);
  p.type("#adaptId", "acme"); p.click("#adaptStart");
  p.push({ state: at({ step: "sources", round: 0, sources: [] }, { adapting: true, adaptSince: Date.now() - 5000 }), adaptForm: { faults: {} } });
  assert.equal(p.run("cache.adaptForm"), null);
  assert.match(p.text(), /^Adapt: acme@1\.0\.0 Collecting the sources … · 5 s Sources › Read › Mapping › Write the pack › Check the pack › Approve › Pinned The factory fetches each source itself\. No model is called for this\./);

  // Planning in progress: the form says why it cannot start. Cancel closes it.
  const q = loadPage({ ...none, planning: { active: true } }); q.draw(); q.click('[data-adaptgo="new"]');
  assert.deepEqual(labels(q).slice(-2), ["(off) *Start", "Cancel"]); assert.match(q.text(), /Planning is in progress\. Finish or stop it first\./);
  q.type("#adaptId", "acme"); q.type("#adaptSrc0", "x"); q.key("#adaptId", "Enter"); assert.deepEqual(q.sent, []);
  q.click("#adaptCancel"); assert.match(q.text(), /^Adapt the factory to how your team works Adapt…/);
  assert.match(loadPage({ ...none, running: true }).run("adaptBlocked()"), /A build is running/);
});

test("#109 while adapt runs the card shows the step, the sources as they were read, and what the session is doing", () => {
  const live = { id: "s2", label: "adapt-read", model: "local/qwen3", started: Date.now() - 65_000, turns: 3, tokensOut: 1234, now: "read factory/adapt/sources/01-ways/README.md", saved: false,
    lines: ["10:00:01  read factory/adapt/sources/01-ways/README.md", "10:00:09  says: I found six steps"], stream: { kind: "text", detail: "", chars: 40, tail: "## Covered\n- Analyst and PM clarify", since: Date.now(), at: Date.now() } };
  const done = { id: "s1", label: "adapt-read", model: "local/qwen3", started: 1000, ended: 61_000, turns: 4, tokensOut: 900, now: "finished", saved: true };
  const p = loadPage(at({ step: "read", round: 2, asked: 1 }, { adapting: true, adaptSince: Date.now() - 125_000, adaptSessions: [done, live] })); p.draw();
  const t = p.text();
  assert.match(t, /^Adapt: acme@1\.0\.0 Reading the sources and writing the mapping \(round 2 of 3\) … · 2:05 ✓ Sources › Read › Questions › Mapping › Write the pack › Check the pack › Approve › Pinned adapt-read qwen3 · 1:05 · 3 turns · 1\.2k tokens out · writing its answer/);
  assert.match(t, /10:00:09 says: I found six steps …## Covered - Analyst and PM clarify Read https:\/\/github\.com\/acme\/ways: repository, 214 files, 1\.2 MB docs\/how-we-ship\.md: file, 2 kB Sessions of this run \(1\) adapt-read 1:00 900 tokens out finished open the session →$/);
  assert.deepEqual(labels(p), [], "nothing to decide while it works");
  assert.match(p.mini(), /Reading the sources and writing the mapping \(round 2 of 3\) ….*>Open</);
  p.click("[data-asess]"); assert.deepEqual(p.sent, [{ type: "session-open", id: "s1" }]);
  // What the session does when it is not writing text: thinking, a tool, or its last action.
  const says = (stream: unknown) => { const q = loadPage(at({ step: "generate" }, { adapting: true, adaptSessions: [{ ...live, turns: 1, stream }] })); q.draw(); return /tokens out · (.*?) 10:00:01/.exec(q.text())![1]; };
  assert.deepEqual([says({ kind: "thinking" }), says({ kind: "tool", detail: "write factory/adapt/pack/acme/flow.json" }), says({ kind: "tool", detail: "" }), says(undefined)],
    ["thinking", "calling a tool · write factory/adapt/pack/acme/flow.json", "calling a tool", "read factory/adapt/sources/01-ways/README.md"]);
  // The engine's own steps call no model.
  const v = loadPage(at({ step: "validate", round: 3 }, { adapting: true })); v.draw();
  assert.match(v.text(), /Checking the pack \(round 3 of 3\) … ✓ Sources › ✓ Read › ✓ Mapping › ✓ Write the pack › Check the pack › Approve › Pinned The engine is at work\. No model is called for this\./);
});

test("#109 a source that could not be read: the card names it and offers to edit the sources, not a draft to fix", () => {
  const p = loadPage(at({ step: "sources", round: 0, faults: ["https://docs.example/ gave almost no text (12 characters)"], sources: SOURCES.slice(1) })); p.draw();
  assert.match(p.text(), /^Adapt: acme@1\.0\.0 A source could not be read Sources › Read › .* Could not be read https:\/\/docs\.example\/ gave almost no text \(12 characters\) No model was called, and there is no draft yet\./);
  assert.match(p.text(), /Could be read docs\/how-we-ship\.md: file, 2 kB$/);
  assert.doesNotMatch(p.html(), /factory\/adapt\/pack/);
  assert.deepEqual(labels(p), ["*Edit the sources and start again", "Try the same sources again"]);
  assert.match(p.mini(), /A source could not be read.*class="primary" data-adaptgo="card">Open: it waits for you</);
  p.click('[data-adapt="next"]'); assert.deepEqual(p.sent, [{ type: "adapt-next" }]);
  p.click('[data-adaptgo="edit"]');
  assert.deepEqual([p.find("#adaptId")[0].value, p.find("[data-src]").map((e) => e.value)], ["acme", ["https://github.com/acme/ways", "docs/how-we-ship.md"]], "the form opens with the id and the sources of the run");
  assert.match(p.text(), /Starting again replaces the adapt run of acme@1\.0\.0 in factory\/adapt\/ , with its mapping and its draft\./);
  // A run of an older version kept such a fault under "read": the card treats it the same.
  const old = loadPage(at({ step: "read", round: 0, faults: ["nothing.md is neither a URL nor a file or folder here"] })); old.draw();
  assert.match(old.text(), /A source could not be read/);
});

test("#109 the questions of the read session are cards: an answer is a click or the person's own words", () => {
  const questions = [{ question: 'What does "QA sign-off" mean in your team?', options: ["A person tests by hand <and> says yes", "The automated suite is green"], recommended: "A person tests by hand <and> says yes" },
    { question: "Where do the release notes go?", options: [], recommended: "" }];
  const p = loadPage(at({ step: "questions", asked: 1, questions })); p.draw();
  assert.match(p.text(), /^Adapt: acme@1\.0\.0 Questions for you ✓ Sources › ✓ Read › Questions › Mapping .* Question 1 of 2 What does "QA sign-off" mean in your team\? A person tests by hand <and> says yes recommended 1 The automated suite is green 2 Answer Question 2 of 2 Where do the release notes go\? Answer Continue with your answers Skip the questions: use your recommendations 2 of 2 without an answer Read /);
  assert.deepEqual(labels(p).filter((l) => /Continue|Skip/.test(l)), ["(off) *Continue with your answers", "Skip the questions: use your recommendations"]);
  p.click('[data-qa="0"]', 1);
  p.click('[data-qsend="1"]'); assert.equal(p.sent.length, 1, "an empty answer is not sent");
  p.type("#adaptQ1", " In Confluence "); p.key("#adaptQ1", "Enter");
  assert.deepEqual(p.sent, [{ type: "adapt-answer", n: 1, text: "2" }, { type: "adapt-answer", n: 2, text: "In Confluence" }]);
  p.click('[data-adapt="skip"]'); assert.deepEqual(p.sent.at(-1), { type: "adapt-skip" });

  // Answered: each card shows the answer and can be opened again; Continue is the action.
  questions[0] = { ...questions[0], answer: "The automated suite is green", by: "person" } as any; questions[1] = { ...questions[1], answer: "decide yourself, and say what you assumed", by: "recommendation" } as any;
  p.push({ state: at({ step: "questions", asked: 1, questions, at: "2026-12-10T10:01:00.000Z" }) });
  assert.match(p.text(), /✓ Your answer: The automated suite is green Change .* ✓ The recommendation is used: decide yourself, and say what you assumed Change Continue with your answers Read /);
  assert.deepEqual(labels(p).filter((l) => /Continue|Skip/.test(l)), ["*Continue with your answers"]);
  p.click('[data-qchange="0"]');
  assert.match(p.html(), /class="opt on" data-qa="0" data-qo="1"/, "the answer given is marked");
  p.click('[data-qa="0"]', 0); assert.deepEqual(p.sent.at(-1), { type: "adapt-answer", n: 1, text: "1" });
  p.click('[data-adapt="next"]'); assert.deepEqual(p.sent.at(-1), { type: "adapt-next" });
});

test("#115 the adapt questions take keys like the planning cards: a number answers the first open question, Return continues", () => {
  const questions: any[] = [{ question: "Who signs off?", options: ["QA", "The product owner", "Nobody"], recommended: "QA" }, { question: "Where do the release notes go?", options: ["CHANGELOG.md", "The wiki"], recommended: "The wiki" }];
  const state = (at2: string) => at({ step: "questions", asked: 1, questions, at: at2 });
  const p = loadPage(state("2026-12-10T10:00:00.000Z")); p.draw();
  const key = (k: string, mod: Record<string, boolean> = {}) => { let stopped = false; p.run(`document.onkeydown`)({ key: k, ...mod, preventDefault: () => { stopped = true; } }); return stopped; };
  assert.equal(typeof p.run("document.onkeydown"), "function");
  assert.match(p.text(), /Keys: 1 – 3 answer question 1\. Question 1 of 2 Who signs off\? QA recommended 1 The product owner 2 Nobody 3 Answer Question 2 of 2 Where do the release notes go\? CHANGELOG\.md The wiki recommended Answer /, "the numbers are shown on the question they answer");
  // A number of an answer that exists answers; any other key, a key with a modifier, and Return while a question is open do nothing.
  assert.deepEqual([key("4"), key("0"), key("x"), key("Enter"), key("2", { metaKey: true }), key("2", { ctrlKey: true }), key("2", { altKey: true })], [false, false, false, false, false, false, false]);
  assert.deepEqual(p.sent, []);
  assert.equal(key("2"), true);
  assert.deepEqual(p.sent, [{ type: "adapt-answer", n: 1, text: "2" }]);

  // The factory wrote the answer down: the keys move to the next open question.
  questions[0] = { ...questions[0], answer: "The product owner", by: "person" };
  p.push({ state: state("2026-12-10T10:01:00.000Z") });
  assert.match(p.text(), /Keys: 1 – 2 answer question 2\./);
  // While the person types their own words, a number is a character of the answer, not a choice.
  p.type("#adaptQ1", "2 places");
  assert.deepEqual([key("1"), p.sent.length], [false, 1]);
  p.find("#adaptQ1")[0].blur();
  assert.equal(key("1"), true);
  assert.deepEqual(p.sent.at(-1), { type: "adapt-answer", n: 2, text: "1" });

  // Every question has its answer: Return is "Continue with your answers", unless a button has the focus (Return presses that button).
  questions[1] = { ...questions[1], answer: "CHANGELOG.md", by: "person" };
  p.push({ state: state("2026-12-10T10:02:00.000Z") });
  assert.match(p.text(), /Keys: Return continues\./);
  assert.deepEqual([key("1"), p.sent.length], [false, 2]);
  p.find('[data-qchange="0"]')[0].focus();
  assert.deepEqual([key("Enter"), p.sent.length], [false, 2]);
  p.find('[data-qchange="0"]')[0].blur();
  // A question opened again with Change is open: the keys answer it before Return continues.
  p.click('[data-qchange="0"]');
  assert.match(p.text(), /Keys: 1 – 3 answer question 1\./);
  assert.deepEqual([key("Enter"), key("3")], [false, true]);
  assert.deepEqual(p.sent.at(-1), { type: "adapt-answer", n: 1, text: "3" });
  p.push({ state: state("2026-12-10T10:03:00.000Z") });
  assert.equal(key("Enter"), true);
  assert.deepEqual(p.sent.at(-1), { type: "adapt-next" });

  // On another tab, while adapt works, and once the questions are gone, the keys do nothing; then the handler is taken away.
  p.run("tab = 'docs'"); assert.equal(key("Enter"), false); p.run("tab = 'start'");
  p.set({ adapting: true }); assert.equal(key("Enter"), false);
  const handler = p.run("document.onkeydown");
  p.push({ state: at({ step: "approve", changes: [], chain: ["acme@1.0.0", "standard@1.0.0"] }) });
  assert.equal(p.run("document.onkeydown"), null);
  assert.equal(handler({ key: "Enter", preventDefault: () => { throw new Error("no key is taken once the questions are gone"); } }), undefined);
  assert.equal(p.sent.length, 4);
  // A key handler that is not adapt's (the question card in Chat) is left alone.
  p.run("document.onkeydown = () => 'chat'"); p.draw();
  assert.equal(p.run("document.onkeydown")(), "chat");
});

test("#109 a refused mapping is a list the person edits: change a line, move it, delete it, add one, then Check again", () => {
  const mapping = "# M\n## Covered\n- Lint — beforeCommit hook\n- The \"release\" meeting — a build stage\n- Owner — a check\n## Refused\n- Skip review\n";
  const p = loadPage(at({ step: "mapping", round: 3, faults: ['MAPPING.md has no "## Not covered" section'] }, {}, mapping)); p.draw();
  assert.match(p.text(), /^Adapt: acme@1\.0\.0 The mapping was refused \(round 3 of 3\) ✓ Sources › ✓ Read › Mapping › .* The engine refused MAPPING\.md has no "## Not covered" section The model's mapping did not pass after three rounds\. Change the lines here, then check again\. Check again The factory writes your lines to factory\/adapt\/MAPPING\.md and checks them\. A mapping that passes goes on to the pack\. Covered /);
  assert.deepEqual(p.find("[data-ml]").map((e) => [e.dataset.ml, e.value]), [["covered", "Lint — beforeCommit hook"], ["covered", 'The "release" meeting — a build stage'], ["covered", "Owner — a check"], ["refused", "Skip review"]]);
  assert.deepEqual(labels(p), ["*Check again", "To Not covered", "Delete", "To Not covered", "Delete", "To Not covered", "Delete", "Add a line", "Add a line", "Delete", "Add a line", "Edit the sources and start again"], "the action is first (#91)");
  p.click('[data-mlmove="covered"]', 1);
  p.type("#adaptMl-notCovered-0", "The release meeting — people decide it");
  p.click('[data-mlmove="notCovered"]', 0); p.click('[data-mlmove="covered"]', 2);
  p.click('[data-mldel="covered"]', 1);
  p.click('[data-mladd="covered"]'); p.type("#adaptMl-covered-1", "Every story has an owner — Contract stage, a check");
  p.type("#adaptMl-refused-0", "Skip review — R7: committed while red — instead: the same review");
  p.click('[data-mladd="refused"]'); p.click('[data-mldel="refused"]', 1);
  // A push of the same state while the person types does not draw the card again under them.
  const field = p.find("#adaptMl-refused-0")[0];
  p.push({ state: at({ step: "mapping", round: 3, faults: ['MAPPING.md has no "## Not covered" section'] }, {}, mapping) });
  assert.equal(p.find("#adaptMl-refused-0")[0], field);
  p.click("#adaptCheck");
  assert.deepEqual(p.sent, [{ type: "adapt-mapping", covered: ["Lint — beforeCommit hook", "Every story has an owner — Contract stage, a check"], notCovered: ["The release meeting — people decide it"], refused: ["Skip review — R7: committed while red — instead: the same review"] }]);
  // The run moved on: the card is drawn again, and what was being edited is not kept for a mapping that is no longer this one.
  p.push({ state: at({ step: "mapping", round: 3, faults: ["Refused: …"], at: "2026-12-10T10:05:00.000Z" }, {}, MAPPING_OK) });
  assert.notEqual(p.find("#adaptMl-refused-0")[0], field);
  assert.equal(p.find("[data-ml]").length, 5);
});

test("#109 a refused pack, approval and a pinned pack each have their own action, first in the card", () => {
  const v = loadPage(at({ step: "validate", round: 3, faults: ["acme: its self-test failed with exit 3"] })); v.draw();
  assert.match(v.text(), /The pack was refused \(round 3 of 3\) .* The engine refused acme: its self-test failed with exit 3 The pack did not pass after three rounds\./);
  assert.deepEqual(labels(v), ["*Let the model try three more rounds", "Edit the mapping", "Edit the sources and start again"]);
  v.click('[data-adapt="next"]'); assert.deepEqual(v.sent, [{ type: "adapt-next" }]);
  v.click("#adaptEditOpen");
  assert.deepEqual(labels(v).slice(0, 2), ["*Check again", "Cancel"]); assert.match(v.text(), /When they changed, the model writes the pack again from them/);
  v.click("#adaptEditCancel"); assert.equal(labels(v)[0], "*Let the model try three more rounds");

  const a = loadPage(at({ step: "approve", changes: ["Interview: prompt 1-interview.md → acme-interview.md"], chain: ["acme@1.0.0", "standard@1.0.0"], sha256: "x" })); a.draw();
  assert.deepEqual(labels(a), ["*Approve and pin acme@1.0.0", "Edit the mapping"]);
  assert.ok(a.html().indexOf("bAdaptApprove") < a.html().indexOf("<b>Covered</b>"), "the decision comes before the reasons (#91)");
  assert.match(a.text(), /Ready for your approval ✓ Sources › ✓ Read › ✓ Mapping › ✓ Write the pack › ✓ Check the pack › Approve › Pinned Approve and pin acme@1\.0\.0 Edit the mapping ✓ The flow keeps every rule/);
  assert.match(a.text(), /Refused, with what the pack does instead R7 Nothing is committed while red: Skip review for hotfixes\. Instead: a hotfix runs the same review, and a person can waive a stage on the record Changes from standard \(acme@1\.0\.0 → standard@1\.0\.0\) Interview: prompt 1-interview\.md → acme-interview\.md$/);
  a.click("#bAdaptApprove"); assert.deepEqual(a.sent, [{ type: "adapt-approve" }]);
  a.click("#adaptEditOpen"); a.click('[data-mlmove="covered"]', 2); a.click("#adaptCheck");
  const edited: any = a.sent.at(-1);
  assert.deepEqual([edited.type, edited.covered.length, edited.notCovered.at(-1)], ["adapt-mapping", 2, "Lint before every commit — beforeCommit hook"]);
  // While the factory works on it the editor is closed, and stays closed.
  a.push({ state: at({ step: "generate" }, { adapting: true }) });
  assert.deepEqual([labels(a), a.run("cache.adaptEdit")], [[], null]);

  const PIN = at({ step: "pinned", changes: [], chain: ["acme@1.0.0", "standard@1.0.0"] }); const n = loadPage(PIN); n.draw();
  assert.deepEqual(labels(n), ["*Plan with acme@1.0.0", "Adapt again…", "Publish…"]);
  assert.match(n.text(), /^Adapt: acme@1\.0\.0 Pinned ✓ Sources › ✓ Read › ✓ Mapping › ✓ Write the pack › ✓ Check the pack › ✓ Approve › ✓ Pinned Plan with acme@1\.0\.0 Adapt again… The pack is in tools\/flow\/acme\/ \./);
  assert.match(n.mini(), /class="now-box ok".*Pinned.*<button class="" data-adaptgo="card">Open</);
  // Publishing (#110) is on the pinned card: the first click asks what would happen.
  n.type("#pubRepo", " github.com/acme/factory-packs "); n.click('[data-publish="ask"]');
  assert.deepEqual(n.sent, [{ type: "adapt-publish", target: "github.com/acme/factory-packs", go: false, push: false }]);
  // #115 The factory answers with the list the terminal shows, and nothing is done yet. A repository address can be rehearsed
  // first; the Push button says what it pushes and where.
  const LIST = "Publish acme 1.0.0 to github.com/acme/factory-packs:\n  1. clone …\n  4. push nothing and delete the scratch folder: this is a rehearsal. Run it again with --push to publish";
  const asked = { target: "github.com/acme/factory-packs", ok: true, kind: "remote", tag: "acme-v1.0.0", pack: "acme 1.0.0", text: LIST };
  n.push({ state: PIN, adaptPublish: asked });
  assert.deepEqual(labels(n).slice(2), ["Publish…", "Rehearse", "*Push acme 1.0.0 and the tag acme-v1.0.0 to github.com/acme/factory-packs"]);
  assert.match(n.text(), /this is a rehearsal\. Run it again with --push to publish Rehearse Push acme 1\.0\.0 and the tag acme-v1\.0\.0 to github\.com\/acme\/factory-packs Nothing is done yet\. Rehearse tries steps 1 to 3 and pushes nothing\. Push does them and then pushes the commit and the tag; a pushed version is never changed\./);
  n.click('[data-publish="go"]');
  assert.deepEqual(n.sent.at(-1), { type: "adapt-publish", target: "github.com/acme/factory-packs", go: true, push: false });
  n.push({ state: PIN, adaptPublish: { ...asked, rehearsed: true, text: "rehearsed, nothing was pushed. acme 1.0.0 can be committed and tagged acme-v1.0.0 in github.com/acme/factory-packs. Publish it with the Push button below." } });
  assert.deepEqual(labels(n).slice(2), ["Publish…", "*Push acme 1.0.0 and the tag acme-v1.0.0 to github.com/acme/factory-packs"]);
  assert.match(n.text(), /Publish it with the Push button below\. Push acme 1\.0\.0 and the tag acme-v1\.0\.0 to github\.com\/acme\/factory-packs The rehearsal passed and nothing has left this machine\./);
  n.click('[data-publish="push"]');
  assert.deepEqual(n.sent.at(-1), { type: "adapt-publish", target: "github.com/acme/factory-packs", go: true, push: true });
  n.push({ state: PIN, adaptPublish: { target: "github.com/acme/factory-packs", ok: true, done: true, text: "acme 1.0.0 is committed … Both were pushed." } });
  assert.deepEqual(labels(n).slice(2), ["Publish…"], "published: nothing more to press");
  // A folder is used where it is: commit and tag, or that and a push. A refusal offers nothing.
  n.push({ state: PIN, adaptPublish: { target: "../packs", ok: true, kind: "folder", tag: "acme-v1.0.0", pack: "acme 1.0.0", text: "…" } });
  assert.deepEqual(labels(n).slice(2), ["Publish…", "Commit and tag", "*Commit, tag and push"]);
  n.push({ state: PIN, adaptPublish: { target: "x", ok: false, text: "tools/flow/acme/ cannot be published" } });
  assert.deepEqual(labels(n).slice(2), ["Publish…"]);
  n.click("#adaptPlan"); assert.deepEqual([n.run("cache.flow"), n.run("tab")], ["acme@1.0.0", "start"]);
  n.click('[data-adaptgo="edit"]'); assert.match(n.text(), /The pinned pack in tools\/flow\/ stays until a new one is approved\./);

  // A run that was cut off (pi was closed): Continue.
  const c = loadPage(at({ step: "generate" })); c.draw();
  assert.match(c.text(), /^Adapt: acme@1\.0\.0 The run was cut off .* The run ended before this step was done/);
  assert.deepEqual(labels(c), ["*Continue", "Edit the sources and start again"]);
  c.run("tab = 'chat'"); c.click('[data-adaptgo="card"]'); assert.equal(c.run("tab"), "start");
});
