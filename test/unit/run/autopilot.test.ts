// #190: the parts of autopilot that decide without a model, and how the decision model's answer is read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STOP_KINDS } from "../../../src/store/db.ts";
import { AUTOPILOT_DEFAULTS, NO_VERDICT_RUNS, FORMATS, autopilotNote, autopilotSettings, fallback, freshState, parseDecision, pickOption, readState, situation, stopAction, writeState } from "../../../src/run/autopilot.ts";

test("autopilot settings: true, an object with limits, the environment; bad values are named and the default is kept", () => {
  assert.deepEqual(autopilotSettings(undefined), { on: false, limits: AUTOPILOT_DEFAULTS, faults: [] });
  assert.equal(autopilotSettings(true).on, true);
  assert.equal(autopilotSettings(false).on, false);
  assert.equal(autopilotSettings(undefined, { PI_FACTORY_AUTOPILOT: "1" }).on, true);
  assert.equal(autopilotSettings(undefined, { PI_FACTORY_AUTOPILOT: "true" }).on, true);
  assert.equal(autopilotSettings(undefined, { PI_FACTORY_AUTOPILOT: "0" }).on, false);
  const s = autopilotSettings({ on: true, decisions: 10, hours: -1, colour: 3, addTokens: "lots" }, { PI_FACTORY_AUTOPILOT_RETRY_MS: "5" });
  assert.equal(s.on, true); assert.equal(s.limits.decisions, 10); assert.equal(s.limits.hours, AUTOPILOT_DEFAULTS.hours); assert.equal(s.limits.retryMs, 5);
  assert.deepEqual(s.faults, ["autopilot.hours must be a number of 0 or more", "autopilot.colour is not a setting (use decisions, hours, addTokens, stageChanges, retries, reworks, retryMs, questions)", "autopilot.addTokens must be a number of 0 or more"]);
  assert.equal(autopilotSettings({ decisions: 3 }).on, false, "limits alone do not turn it on");
  assert.deepEqual(autopilotSettings("yes").faults, ["autopilot must be true, false or an object"]);
  assert.equal(autopilotSettings(undefined, { PI_FACTORY_AUTOPILOT_RETRY_MS: "x" }).limits.retryMs, AUTOPILOT_DEFAULTS.retryMs);
});

test("the decision is the last line in the point's form; markdown around it is ignored; no such line is null", () => {
  assert.deepEqual(parseDecision("question", "I think B.\n**ANSWER: Plain ES modules**"), { choice: "answer", text: "Plain ES modules" });
  assert.deepEqual(parseDecision("text-question", "> ANSWER: yes, go on"), { choice: "answer", text: "yes, go on" });
  assert.deepEqual(parseDecision("rework", "ANSWER: go ahead"), { choice: "answer", text: "go ahead" });
  assert.deepEqual(parseDecision("stage", "Looks fine.\n`ACCEPT`"), { choice: "accept", text: "" });
  assert.deepEqual(parseDecision("stage", "ACCEPT\nCHANGE: R3 cannot be met"), { choice: "change", text: "R3 cannot be met" }, "the last line wins");
  assert.deepEqual(parseDecision("approach", "- APPROVE."), { choice: "approve", text: "" });
  assert.deepEqual(parseDecision("approach", "REDO: it ignores R2"), { choice: "redo", text: "it ignores R2" });
  assert.deepEqual(parseDecision("plan-health", "CHOICE: Proceed"), { choice: "proceed", text: "" });
  assert.deepEqual(parseDecision("plan-health", "CHOICE: rework, because"), { choice: "rework", text: "" });
  assert.deepEqual(parseDecision("findings", "CHOICE: send back"), { choice: "send back", text: "" });
  assert.deepEqual(parseDecision("findings", "CHOICE: accept"), { choice: "accept", text: "" });
  // #244: a question has two more answers: the request answers it, or the request does not ask for it.
  assert.deepEqual(parseDecision("question", "It says so.\nIN REQUEST: \"greets a person by name\""), { choice: "request", text: '"greets a person by name"' });
  assert.deepEqual(parseDecision("question", "Nobody asked for that.\n**LEAVE OUT**"), { choice: "leave-out", text: "" });
  assert.equal(parseDecision("text-question", "LEAVE OUT"), null, "only a question can be left out");
  for (const p of Object.keys(FORMATS) as any[]) assert.equal(parseDecision(p, "I am not sure.\n"), null, p);
  assert.equal(parseDecision("question", ""), null);
});

test("an answer is matched to an option by its label, else kept as written", () => {
  const o = [{ label: "Plain ES modules" }, { label: "TypeScript" }, { label: "No" }];
  assert.equal(pickOption("plain es modules.", o), "Plain ES modules");
  assert.equal(pickOption("TypeScript, because the repo has it", o), "TypeScript");
  assert.equal(pickOption("Nothing of these", o), "Nothing of these", "a short label does not match by its start");
});

test("the fallback is the safe way on", () => {
  assert.deepEqual(fallback("question", { recommended: "B" }), { choice: "answer", text: "B" });
  assert.deepEqual(fallback("question"), { choice: "answer", text: "Use your recommendation" });
  assert.equal(fallback("text-question").choice, "answer");
  assert.equal(fallback("rework").text, "Go ahead with the change you proposed.");
  assert.equal(fallback("stage").choice, "accept");
  assert.equal(fallback("approach").choice, "approve");
  assert.equal(fallback("plan-health").choice, "rework");
  assert.equal(fallback("plan-health", { reworked: true }).choice, "proceed");
  assert.equal(fallback("findings").choice, "accept");
});

test("each point's situation names what is decided and the files to read", () => {
  const q = situation("question", { question: "Which modules?", options: [{ label: "ES", description: "plain" }, { label: "CJS" }], recommended: "ES", files: ["factory/CONTRACT.md"] });
  assert.match(q, /> Which modules\?\nOptions:\n- ES: plain\n- CJS\npi recommends: ES\nNobody can be asked[\s\S]*IN REQUEST[\s\S]*LEAVE OUT[\s\S]*- Otherwise: ANSWER\.\n\nFiles to read: factory\/CONTRACT.md/);
  assert.doesNotMatch(situation("question", { question: "x", options: [] }), /recommends|Files/);
  assert.match(situation("text-question", { stage: "interview", text: "Shall I?" }), /stage: interview[\s\S]*> Shall I\?/);
  assert.match(situation("rework", { milestone: "M1", text: "change R2" }), /build of M1 went wrong[\s\S]*> change R2/);
  assert.match(situation("rework", { text: "x" }), /build of a milestone/);
  assert.match(situation("stage", { stage: "contract", title: "Contract", round: 1 }), /"Contract"[\s\S]*no product could meet[\s\S]*changes 1 time already/);
  assert.match(situation("stage", { stage: "flowthing", title: "Thing", round: 2 }), /changes 2 times already/);
  assert.match(situation("approach", { milestone: "M2", file: "approach/M2.md" }), /building M2[\s\S]*approach\/M2.md/);
  assert.match(situation("plan-health", { milestone: "M1", signals: [{ title: "No gate progress", detail: "same" }] }), /- No gate progress: same/);
  assert.match(situation("plan-health", { milestone: "M1" }), /rework: planning opens again/);
  assert.match(situation("findings", { milestone: "M1", title: "Review", findings: ["R2 is wrong"] }), /The Review of M1[\s\S]*- R2 is wrong/);
  assert.match(situation("findings", { milestone: "M1", stage: "review" }), /The review of M1/);
});

test("the state is kept in factory/autopilot.json", () => {
  const dir = mkdtempSync(join(tmpdir(), "pf-ap-"));
  assert.equal(readState(dir), null);
  const s = freshState(true); s.decisions = 3; writeState(dir, s);
  assert.deepEqual(readState(dir), s);
});

test("what autopilot does after a stop, by kind", () => {
  const L = AUTOPILOT_DEFAULTS; const x = { reason: "r", milestone: "M1", tries: 0, reworks: 0, added: 0, modelError: false, signoffDue: false, notRun: false };
  assert.deepEqual(stopAction("finished", x, L), { act: "done" });
  assert.equal(stopAction("you stopped it", x, L).act, "off");
  assert.equal(stopAction("pi was closed", x, L).act, "off");
  assert.match((stopAction("locked file changed", x, L) as any).why, /never overrides a lock/);
  assert.deepEqual(stopAction("light task escalated", { ...x, reason: "it grew" }, L), { act: "full", why: "it grew" }, "a task that outgrew its path goes up to the full path (#242)");
  assert.deepEqual(stopAction("gate still red", x, L), { act: "run" });
  assert.deepEqual(stopAction("budget used up", { ...x, tries: 1 }, L), { act: "rework", milestone: "M1" });
  assert.match((stopAction("gate still red", { ...x, tries: 1, reworks: 2 }, L) as any).why, /still red after one more try, and the plan was reworked 2 times already/);
  assert.match((stopAction("gate still red", { ...x, tries: 1, reworks: 1, milestone: "" }, { ...L, reworks: 1 }) as any).why, /a milestone is still red[\s\S]*1 time already/);
  assert.deepEqual(stopAction("token cap", x, L), { act: "add-tokens", tokens: 100_000 });
  assert.deepEqual(stopAction("token cap", { ...x, short: true }, L), { act: "full", why: "it used up the token cap of its path" }, "a fix or a light plan gets no more tokens: it goes up (#242)");
  // #216: the time cap is never extended by autopilot; a main session that went silent is taken up again, a few times
  assert.deepEqual(stopAction("time cap", { ...x, reason: "the run worked for 120 min, its time cap" }, L), { act: "give-up", why: "the run worked for 120 min, its time cap" });
  assert.deepEqual(stopAction("other", { ...x, stalled: true }, L), { act: "run" });
  assert.match((stopAction("other", { ...x, stalled: true, tries: 3, reason: "gave no sign of life" }, L) as any).why, /^pi's own session went silent 3 times: gave no sign of life$/);
  assert.equal(AUTOPILOT_DEFAULTS.hours, 2, "autopilot does not go on for more than two hours unless the person says so");
  assert.match((stopAction("token cap", { ...x, added: 300_000 }, L) as any).why, /300000 tokens were added already/);
  assert.deepEqual(stopAction("plan health", x, L), { act: "ask", point: "plan-health" });
  assert.deepEqual(stopAction("plan health", { ...x, split: true, tries: 5 }, L), { act: "approve-split" }, "a split checked by code is approved by code (#199)");
  assert.equal(stopAction("plan health", { ...x, tries: 2 }, L).act, "rework");
  assert.deepEqual(stopAction("review findings left", x, L), { act: "ask", point: "findings" });
  assert.equal(stopAction("review findings left", { ...x, tries: 2 }, L).act, "give-up");
  assert.deepEqual(stopAction("review findings left", { ...x, notRun: true }, L), { act: "run" });
  assert.equal(stopAction("review findings left", { ...x, notRun: true, tries: 3 }, L).act, "give-up");
  // #259: the stop says "Run starts it again", and autopilot does that, twice.
  assert.deepEqual([stopAction("review gave no verdict", x, L), stopAction("review gave no verdict", { ...x, tries: 1 }, L)], [{ act: "run" }, { act: "run" }]);
  assert.deepEqual(stopAction("review gave no verdict", { ...x, tries: NO_VERDICT_RUNS, reason: "M1: Review did not run to a verdict" }, L), { act: "give-up", why: "the run was started again 2 times and the review still gave no verdict: M1: Review did not run to a verdict" });
  assert.deepEqual(stopAction("approach approval", x, L), { act: "ask", point: "approach" });
  assert.equal(stopAction("approach approval", { ...x, tries: 2 }, L).act, "give-up");
  assert.equal(stopAction("approach too long", x, L).act, "rework");
  assert.match((stopAction("contract conflict", { ...x, reworks: 2 }, L) as any).why, /conflicts with the contract/);
  assert.match((stopAction("approach too long", { ...x, reworks: 2 }, L) as any).why, /took too long/);
  assert.deepEqual(stopAction("other", { ...x, modelError: true }, L), { act: "retry-model" });
  assert.match((stopAction("other", { ...x, modelError: true, tries: 3 }, L) as any).why, /did not answer 3 times/);
  assert.deepEqual(stopAction("other", { ...x, signoffDue: true }, L), { act: "signoff" });
  assert.match((stopAction("other", x, L) as any).why, /no way on: r/);
});

test("what a stage is told on autopilot: the question limit in the interview, the quote of the request in a contract (#244)", () => {
  assert.match(autopilotNote("interview", { questions: 3 }), /^## Nobody is at the keyboard\n[\s\S]*at most 3 questions are answered[\s\S]*with its reason in DECISIONS\.md/);
  assert.match(autopilotNote("interview", { questions: 1 }), /at most 1 question is answered/);
  assert.match(autopilotNote("contract", { questions: 3 }), /From the request: "<the sentence[\s\S]*move such a requirement to Out of scope\./);
  assert.match(autopilotNote("light", { questions: 3 }), /move such a requirement to Not doing\./);
  assert.match(autopilotNote("fix", { questions: 3 }), /^## Nobody is at the keyboard\nThe bug that is fixed must be the one that was reported\. End the note's `## Bug` with a line `From the request: "<the sentence of the report that describes the bug, word for word>"`/);
  assert.equal(autopilotNote("plan", { questions: 3 }), "");
});

// #259: a stop whose text tells the person what to do had no step on autopilot, and the task was given up with the fix built.
// Every kind of stop is listed here with what autopilot does first, so a new kind cannot be added without deciding it.
test("every kind of stop has a step on autopilot, and the kinds that end the task are these", () => {
  const L = AUTOPILOT_DEFAULTS; const x = { reason: "r", milestone: "M1", tries: 0, reworks: 0, added: 0, modelError: false, signoffDue: false, notRun: false };
  const first: Record<string, string> = {
    "contract conflict": "rework", "approach approval": "ask", "approach too long": "rework", "plan health": "ask", "review findings left": "ask", "review gave no verdict": "run",
    "light task escalated": "full", "budget used up": "run", "token cap": "add-tokens", "gate still red": "run", "finished": "done",
    // These end the task or hand it over, on purpose: a limit nobody may extend unattended, a lock, a person, and a stop no rule knows.
    "time cap": "give-up", "locked file changed": "give-up", "you stopped it": "off", "pi was closed": "off", "other": "give-up",
  };
  assert.deepEqual(Object.keys(first).sort(), [...STOP_KINDS].sort(), "a new kind of stop needs its line here and its step in stopAction");
  for (const kind of STOP_KINDS) assert.equal(stopAction(kind, x, L).act, first[kind], kind);
});

test("#258: the decider is told what code measured about the tests of a change, and only there", () => {
  const fact = /Code has run every test on the project as it is today: each characterisation test passes, and each acceptance test fails because the change is not built yet\. So do not say that a characterisation test cannot pass: it does\./;
  assert.match(situation("stage", { stage: "tests", mode: "change", title: "Acceptance tests", round: 0 }), fact);
  assert.doesNotMatch(situation("stage", { stage: "tests", mode: "new", title: "Acceptance tests", round: 0 }), fact);
  assert.doesNotMatch(situation("stage", { stage: "contract", mode: "change", title: "Contract", round: 0 }), fact);
});
