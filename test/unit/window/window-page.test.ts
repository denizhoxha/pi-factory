// Parts of the window outside the adapt card: the page's own script (web/index.html) runs in Node (test/page.ts).
// What a part says in each state, and what a click sends. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO } from "../../helpers.ts";
import { loadPage } from "../../page.ts";

const BASE = { adapt: null, adapting: false, adaptSince: 0, adaptSessions: [], running: false, hasPlan: false, question: null, working: false, milestones: [], build: null, signoffs: { due: [], given: [] }, approvals: { ok: true, problems: [] } };
const interview = (answers: number | undefined, over: Record<string, unknown> = {}) => ({ ...BASE, planning: { active: true, idea: "a clock", stage: "interview", problems: [], ...(answers === undefined ? {} : { answers }) }, ...over });
const QUESTION = { id: "q2", question: "Which time zone?", options: [{ label: "Local" }, { label: "UTC" }], recommended: "Local" };
const buttons = (p: ReturnType<typeof loadPage>) => Object.fromEntries(["bRedo", "bWrap"].map((id) => [id, p.find(`#${id}`)[0]]));

test("#118 the interview's buttons work while a question card is on screen", () => {
  // A question waits and the person answered one before: both buttons are on, and each sends its own message.
  const p = loadPage(interview(1, { question: QUESTION, working: true })); p.show("interviewAct()", "wireInterview()");
  assert.deepEqual([buttons(p).bRedo.disabled, buttons(p).bWrap.disabled], [false, false]);
  assert.match(p.html(), /title="Takes back your last answer: pi asks that question again, then the one on screen"/);
  assert.match(p.html(), /title="Answers the question on screen with pi’s recommendation and stops the interview/);
  p.click("#bWrap"); p.click("#bRedo");
  assert.deepEqual(p.sent, [{ type: "interview-wrap" }, { type: "interview-redo" }]);
  assert.equal(p.run("tab"), "chat", "the person is taken to Chat, where pi goes on");
});

test("#118 the interview's buttons while pi is thinking; Redo is off only while there is no answer to take back", () => {
  const p = loadPage(interview(2, { working: true })); p.show("interviewAct()", "wireInterview()");
  assert.deepEqual([buttons(p).bRedo.disabled, buttons(p).bWrap.disabled], [false, false]);
  assert.match(p.html(), /title="Tells pi your last answer was a mistake and to ask that question again"/);
  assert.match(p.html(), /title="Stop the interview: pi uses its recommendations for everything not asked yet"/);
  p.click("#bRedo");
  assert.deepEqual(p.sent, [{ type: "interview-redo" }]);

  // The first question is on screen and nothing was answered yet: there is nothing to redo, but the interview can be ended.
  for (const answers of [undefined, 0]) {
    const first = loadPage(interview(answers, { question: { ...QUESTION, id: "q1" }, working: true })); first.show("interviewAct()", "wireInterview()");
    assert.deepEqual([buttons(first).bRedo.disabled, buttons(first).bWrap.disabled], [true, false]);
    assert.match(first.html(), /title="You have not answered a question yet"/);
    assert.throws(() => first.click("#bRedo"), /is disabled/);
    first.click("#bWrap");
    assert.deepEqual(first.sent, [{ type: "interview-wrap" }]);
  }
});

const ms = (id: string, status: string, tokensOut = 0, minutes = 0) => ({ id, goal: id, status, tokensOut, minutes });
const DUE = { key: "security@M2", id: "security", title: "Security review", role: "security engineer", when: "milestone", fields: [], milestone: "M2", evidence: {}, last: null };

test("#115 the line under the milestones counts deliveries and green gates apart, so it agrees with Metrics while a sign-off waits", () => {
  // M2's gate is green, and it waits for its sign-off: not delivered.
  const p = loadPage({ ...BASE, hasPlan: true, milestones: [ms("M1", "green", 1200, 2), ms("M2", "green", 800, 1)], build: { milestones: [{ id: "M1", delivered: true }, { id: "M2", delivered: false }] } });
  assert.match(p.run("totalsText()"), /^1 of 2 delivered · 2 of 2 gates green · 2\.0k output tokens · /);
  p.set({ build: { milestones: [{ id: "M1", delivered: true }, { id: "M2", delivered: true }] } });
  assert.match(p.run("totalsText()"), /^2 of 2 delivered · 2 of 2 gates green · /);
  p.set({ milestones: [ms("M1", "red")], build: { milestones: [{ id: "M1", delivered: false }] } });
  assert.match(p.run("totalsText()"), /^0 of 1 delivered · 0 of 1 gate green · 0 output tokens · /);
  // Without a build view (no plan yet) only the gates are counted.
  p.set({ milestones: [], build: null });
  assert.match(p.run("totalsText()"), /^0 of 0 gates green · /);
});

test("#115 the top bar's Run is off while a sign-off of the build waits on a card, and says why", () => {
  const p = loadPage({ ...BASE, hasPlan: true });
  assert.deepEqual([p.run("!!signoffWaits()"), p.run("runTitle()")], [false, ""]);
  p.set({ signoffs: { due: [DUE], given: [] } });
  assert.equal(p.run("!!signoffWaits()"), true);
  assert.equal(p.run("runTitle()"), "The sign-off “Security review” for M2 waits for your answer on the Build tab. Approve continues the run by itself; Reject sends the work back. Run is not needed.");
  p.set({ signoffs: { due: [{ ...DUE, key: "release@", id: "release", title: "Release approval", when: "run", milestone: "" }], given: [] } });
  assert.match(p.run("runTitle()"), /^The sign-off “Release approval” waits for your answer on the Build tab\./);
  // A planning sign-off is asked before the approval: Run is off for that reason already, and this one does not apply.
  p.set({ signoffs: { due: [{ ...DUE, when: "planning", milestone: "" }], given: [] } });
  assert.deepEqual([p.run("!!signoffWaits()"), p.run("runTitle()")], [false, ""]);
  // The page's own line that sets the button uses both.
  assert.match(p.run("renderNow.toString()"), /\$\('bRun'\)\.disabled = [^;]*\|\| !!signoffWaits\(\); \$\('bRun'\)\.title = runTitle\(\);/);
});

test("#115 the light-plan panel asks for the flow's planning sign-offs itself; Approve and lock waits for them", () => {
  const due = { key: "architect@", id: "architect", title: "Architecture sign-off", role: "architect", when: "planning", milestone: "", fields: [{ id: "ticket", label: "Ticket", required: true }], evidence: { documents: ["factory/CONTRACT.md", "factory/plan.json", "factory/acceptance/m1.test.mjs"] }, last: null };
  const light = { ready: true, files: [], steps: [], tests: [] };
  const p = loadPage({ ...BASE, hasPlan: true, light, stages: [{ id: "contract", title: "Contract" }], signoffs: { due: [due], given: [] }, approvals: { ok: false, problems: [] } });
  const show = () => p.show("lightSignoffs(S.light) + `<button id=\"lApprove\" ${lightApproveOff(S.light) ? 'disabled' : ''}>Approve and lock</button>`", "wireSignoffs()");
  show();
  assert.match(p.html(), /Sign-off needed: Architecture sign-off/); assert.match(p.html(), /You sign the light plan on this screen \(3 documents: the contract, the test and the plan\), as it is now\./);
  assert.doesNotMatch(p.html(), /If you reject|Reopen Contract/, "a light plan has no stage to reopen");
  assert.match(p.html(), /Approve lets you approve and lock the light plan\. Reject keeps it open: tell pi in Chat what to change\./);
  assert.equal(p.find("#lApprove")[0].disabled, true);
  // A required field is asked for before anything is sent; then the answer goes out as from the approval screen.
  p.click('[data-soapprove="architect@"]');
  assert.deepEqual([p.sent, p.run("cache.signoffFault")], [[], "“Ticket” is required."]);
  p.type("#so-architect@-ticket", "ARCH-7"); p.click('[data-soapprove="architect@"]');
  assert.deepEqual(p.sent, [{ type: "signoff", id: "architect", milestone: "", decision: "approve", fields: { ticket: "ARCH-7" }, note: "", stage: "" }]);
  // Given: the card is gone and the plan can be approved. Not ready yet, or pi still writing: no card, and no approval.
  p.set({ signoffs: { due: [], given: [] } }); show();
  assert.deepEqual([p.html().includes("Sign-off needed"), p.find("#lApprove")[0].disabled], [false, false]);
  p.set({ signoffs: { due: [due], given: [] }, light: { ...light, ready: false } }); show();
  assert.deepEqual([p.html().includes("Sign-off needed"), p.find("#lApprove")[0].disabled], [false, true]);
  p.set({ signoffs: { due: [], given: [] }, light, working: true }); show();
  assert.equal(p.find("#lApprove")[0].disabled, true);
  // On the approval screen the same card still offers the stage to reopen.
  p.set({ signoffs: { due: [due], given: [] }, working: false }); p.show("signoffCard(SO()[0])", "wireSignoffs()");
  assert.match(p.html(), /You sign the 3 documents this screen lists, as they are now\./); assert.match(p.html(), /Reopen Contract/);
  // The panel itself draws the cards above its Approve button and wires them.
  assert.match(p.run("renderLight.toString()"), /\$\{lightSignoffs\(L\)\}[^]*id="lApprove" \$\{lightApproveOff\(L\) \? 'disabled' : ''\}[^]*wireSignoffs\(\);/);
});

test("#122 the pill of a stage that gave no verdict says Not run or Interrupted, not Failed", () => {
  const p = loadPage(BASE);
  const pill = (info: unknown) => JSON.parse(p.run(`JSON.stringify(stagePill(${JSON.stringify(info)}))`));
  assert.deepEqual(pill({ status: "fail", note: "did not run: the reviewer ended without a verdict", ran: "not-run" }), ["red", "Not run"]);
  assert.deepEqual(pill({ status: "advisory", note: "did not run: its session ended with exit 3", ran: "not-run" }), ["amber", "Not run"]);
  assert.deepEqual(pill({ status: "none", note: "interrupted · runs again at the next Run", ran: "interrupted" }), ["grey", "Interrupted"]);
  // A stage with a verdict keeps the word of its status, and one that is running again says so.
  assert.deepEqual([pill({ status: "fail", note: "1 must-fix" }), pill({ status: "pass", note: "" }), pill({ status: "run", note: "" }), pill(undefined)], [["red", "Failed"], ["green", "Done"], ["blue", "Running"], ["grey", "Not reached"]]);
});

test("#127 the budget card says how often the budget was used: the plan's maxOverruns, not always twice", () => {
  // The state the harness sent the window when a sample run had used its budget up (scripts/sample-flow/stops).
  const sent = JSON.parse(readFileSync(join(REPO, "scripts/sample-flow/stops/window/budget.json"), "utf8"))[0].state;
  const card = (maxOverruns: unknown) => {
    const p = loadPage({ ...sent, budget: { ...sent.budget, maxOverruns } });
    const h: string = p.run("(() => { const v = { innerHTML: '', querySelectorAll: () => [] }; renderBuild(v); return v.innerHTML; })()");
    return (h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").match(/M1 is still red after [^.]*?budget (once|twice|\d+ times)/) || [])[0];
  };
  assert.equal(sent.build.stopped.kind, "budget used up");
  assert.equal(card(2), "M1 is still red after using its time and token budget twice");
  assert.equal(card(1), "M1 is still red after using its time and token budget once");
  assert.equal(card(3), "M1 is still red after using its time and token budget 3 times");
  assert.equal(card(undefined), "M1 is still red after using its time and token budget twice", "a plan that names none has the harness's own two");
});
