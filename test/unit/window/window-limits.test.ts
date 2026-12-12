// The Limits form of the Pipeline tab (#123): the page's own script (web/index.html) runs in Node (test/page.ts).
// What the form shows, what Save sends, and what it says when the plan then needs an approval. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPage } from "../../page.ts";

const state = (over: Record<string, unknown> = {}) => ({ hasPlan: true, running: false, planning: null, question: null, adapt: null, adaptSessions: [], approvals: { ok: true, problems: [] },
  budget: { tokens: 80000, minutes: 20, turns: 40 }, spent: { cap: 300000, runMinutes: 120 }, build: null, ...over });
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("#123 the Limits form shows the plan's four numbers, and Save sends what was typed to the harness", () => {
  const p = loadPage(state()); const h = p.show("limitsHtml()", "0");
  assert.deepEqual(["lTok", "lCap", "lRun", "lMin", "lTurns"].map((id) => p.find(`#${id}`)[0].value), ["80000", "300000", "120", "20", "40"]);
  assert.match(text(h), /^Limits What a build may spend before it stops and asks you\. Part of the plan\. You set them here; the model cannot\./);
  assert.match(text(h), /Save limits Saving writes the numbers into the plan\. A plan you approved then needs your approval again, as a new revision\.$/);

  // The person raises two limits and clears a third field: an empty field is sent empty, and the harness leaves it as it is.
  p.type("#lTok", "450000"); p.type("#lCap", "1000000"); p.type("#lTurns", " ");
  p.run("saveLimits()");
  assert.deepEqual(p.sent, [{ type: "limits-set", cap: 1000000, tokens: 450000, minutes: 20, turns: "", runMinutes: 120 }]);
});

test("#123 the Limits form says when the saved plan waits for an approval, and is locked during a run", () => {
  const open = loadPage(state({ approvals: { ok: false, problems: ["factory/plan.json: changed after approval"] }, budget: { tokens: 450000, minutes: 20 } }));
  const h = open.show("limitsHtml()", "0");
  assert.match(text(h), /The plan differs from what you approved\. Approve the new revision →$/);
  assert.equal(open.find('[data-planctl="approval"]').length, 1);
  assert.equal(open.find("#lTurns")[0].value, "0", "a plan without a turn limit shows none");

  // While planning nothing is approved yet, so nothing waits for an approval.
  const planning = loadPage(state({ approvals: { ok: false, problems: ["not approved yet"] }, planning: { active: true, stage: "plan", problems: [] } }));
  assert.doesNotMatch(text(planning.show("limitsHtml()", "0")), /differs from what you approved/);

  const run = loadPage(state({ running: true, build: { totals: { planCap: 300000, capUsed: 74600 } } }));
  const r = run.show("limitsHtml()", "0");
  assert.ok(run.find("#lSave")[0].disabled && run.find("#lCap")[0].disabled);
  assert.match(text(r), /Used so far: 74\.6k\./);
});

test("#119 a failed model call is shown with the provider's error, the model, and what Try again does", () => {
  const err = (over: Record<string, unknown>) => ({ text: "LiteLLM: model group 'qwen4-35B' failed: 400 <memory guard>", model: "litellm/qwen4-35B", who: "main session", note: "", retry: "main", at: "2026-12-10T20:00:00.000Z", ...over });
  const p = loadPage(state({ modelError: err({}) })); const h = p.show("modelErrorHtml()", "0");
  assert.equal(text(h), "The model did not answer: LiteLLM: model group 'qwen4-35B' failed: 400 &lt;memory guard&gt; litellm/qwen4-35B · main session. pi did not run, so nothing was tried and nothing was counted. Check the model server, or choose another model. Try again Try again asks pi to go on where the call failed.");
  assert.equal(p.find("[data-modelretry]")[0].disabled, false);
  p.run("retryModel()");
  assert.deepEqual(p.sent, [{ type: "model-retry" }]);

  const run = loadPage(state({ modelError: err({ who: "M1/review", retry: "run", note: "The automatic checks stopped here" }) }));
  assert.match(text(run.show("modelErrorHtml()", "0")), /litellm\/qwen4-35B · M1\/review\. pi did not run, so nothing was tried and nothing was counted\. The automatic checks stopped here\. Check the model server, or choose another model\. Try again Try again starts the run again where it stopped\.$/);
  assert.match(text(loadPage(state({ modelError: err({ retry: "testcheck" }) })).show("modelErrorHtml()", "0")), /Try again runs the test check again\.$/);
  // A check the person started has no button: they start it again. While pi works the button is off.
  const none = loadPage(state({ modelError: err({ who: "quick test check", retry: "", model: "" }) }));
  assert.match(text(none.show("modelErrorHtml()", "0")), /quick test check\. pi did not run.* Start it again when the model answers\.$/);
  assert.equal(none.find("[data-modelretry]").length, 0);
  assert.equal(loadPage(state({ modelError: err({}), working: true })).show("modelErrorHtml()", "0").includes("disabled"), true);
  assert.equal(loadPage(state()).show("modelErrorHtml()", "0"), "");
});

test("#117 'Ask pi to close the gaps' says the reference is not there to be read and asks for sharper tests of behaviour, not for a look at code", () => {
  const p = loadPage(state());
  const said: string = p.run(`gapsText(${JSON.stringify({ survivors: ["js/main.js:118 === → !== — if (frame === last) stop();", "a line the page cannot read"] })})`);
  assert.match(said, /^The test check built a throwaway reference implementation from the contract, planted small bugs in it one at a time, and for the bugs below no acceptance test failed\.\n\n/);
  assert.match(said, /That reference is not there for you to read\. The harness keeps it outside the project for its own checks and deletes it when this stage is left; its session is not kept, and reading it is refused\. Do not look for it, and do not build an implementation to try these bugs on/);
  assert.match(said, /The fix is a sharper test of behaviour, not a look at code\..* Do not weaken any test\.\n- the tests did not notice this change: === → !==, in the line `if \(frame === last\) stop\(\);` \(the reference had it in js\/main\.js\)\n- a line the page cannot read$/s);
  assert.doesNotMatch(said, /main\.js:118/, "no file and line of a file that is gone");
  assert.equal(p.run("gapsText({})").endsWith("Do not weaken any test.\n- "), true);
});
