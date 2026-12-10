// The Limits form of the Pipeline tab (#123): the page's own script (web/index.html) runs in Node (test/page.ts).
// What the form shows, what Save sends, and what it says when the plan then needs an approval. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPage } from "../page.ts";

const state = (over: Record<string, unknown> = {}) => ({ hasPlan: true, running: false, planning: null, question: null, adapt: null, adaptSessions: [], approvals: { ok: true, problems: [] },
  budget: { tokens: 80000, minutes: 20, turns: 40 }, spent: { cap: 300000 }, build: null, ...over });
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("#123 the Limits form shows the plan's four numbers, and Save sends what was typed to the harness", () => {
  const p = loadPage(state()); const h = p.show("limitsHtml()");
  assert.deepEqual(["lTok", "lCap", "lMin", "lTurns"].map((id) => p.find(`#${id}`)[0].value), ["80000", "300000", "20", "40"]);
  assert.match(text(h), /^Limits What a build may spend before it stops and asks you\. Part of the plan\. You set them here; the model cannot\./);
  assert.match(text(h), /Save limits Saving writes the numbers into the plan\. A plan you approved then needs your approval again, as a new revision\.$/);

  // The person raises two limits and clears a third field: an empty field is sent empty, and the harness leaves it as it is.
  p.type("#lTok", "450000"); p.type("#lCap", "1000000"); p.type("#lTurns", " ");
  p.run("saveLimits()");
  assert.deepEqual(p.sent, [{ type: "limits-set", cap: 1000000, tokens: 450000, minutes: 20, turns: "" }]);
});

test("#123 the Limits form says when the saved plan waits for an approval, and is locked during a run", () => {
  const open = loadPage(state({ approvals: { ok: false, problems: ["factory/plan.json: changed after approval"] }, budget: { tokens: 450000, minutes: 20 } }));
  const h = open.show("limitsHtml()");
  assert.match(text(h), /The plan differs from what you approved\. Approve the new revision →$/);
  assert.equal(open.find('[data-planctl="approval"]').length, 1);
  assert.equal(open.find("#lTurns")[0].value, "0", "a plan without a turn limit shows none");

  // While planning nothing is approved yet, so nothing waits for an approval.
  const planning = loadPage(state({ approvals: { ok: false, problems: ["not approved yet"] }, planning: { active: true, stage: "plan", problems: [] } }));
  assert.doesNotMatch(text(planning.show("limitsHtml()")), /differs from what you approved/);

  const run = loadPage(state({ running: true, build: { totals: { planCap: 300000, capUsed: 74600 } } }));
  const r = run.show("limitsHtml()");
  assert.ok(run.find("#lSave")[0].disabled && run.find("#lCap")[0].disabled);
  assert.match(text(r), /Used so far: 74\.6k\./);
});
