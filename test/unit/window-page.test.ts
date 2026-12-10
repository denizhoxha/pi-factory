// Parts of the window outside the adapt card: the page's own script (web/index.html) runs in Node (test/page.ts).
// What a part says in each state, and what a click sends. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPage } from "../page.ts";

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
