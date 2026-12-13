import { test } from "node:test";
import assert from "node:assert/strict";
import { routed, KINDS, parseDecision } from "../../../src/sessions/decide.ts";

const opts = ["light", "full", "talk"];
const careful = { path: "full", confidence: 0, reasons: [{ label: "No clear answer", text: "The model did not give a usable answer, so the careful path is suggested." }], files: [], forced: "no answer" };

test("takes the last JSON object with a path", () => {
  const text = 'first {"path":"talk","confidence":90} then ```json\n{"path":"light","confidence":85,"reasons":[{"label":"Small","text":"one file"}],"files":["a.js"]}\n```';
  assert.deepEqual(parseDecision(text, opts, "full"), { path: "light", confidence: 85, reasons: [{ label: "Small", text: "one file" }], files: ["a.js"] });
});

test("skips objects without a path and broken spans", () => {
  const text = '{"path":"talk","confidence":70} {"other":1} {broken';
  assert.equal(parseDecision(text, opts, "full").path, "talk");
  assert.equal(parseDecision('{"path":"talk","confidence":90} {"path":"light","confidence":90}.', opts, "full").path, "light", "a closing brace right before other text");
  const nested = 'x {"path":"light","confidence":99,"meta":{"a":1}} y';
  assert.equal(parseDecision(nested, opts, "full").path, "light");
});

test("no usable answer gives the careful default", () => {
  assert.deepEqual(parseDecision("no json here", opts, "full"), careful);
  assert.deepEqual(parseDecision("}", opts, "full"), careful);
  assert.deepEqual(parseDecision('{"path": 3}', opts, "full"), careful);
  assert.deepEqual(parseDecision('{"path":"rewrite","confidence":99}', opts, "full"), careful);
  assert.deepEqual(parseDecision("null}", opts, "full"), careful);
});

test("confidence is a whole number between 0 and 100", () => {
  assert.equal(parseDecision('{"path":"full","confidence":150}', opts, "full").confidence, 100);
  assert.equal(parseDecision('{"path":"full","confidence":-5}', opts, "full").confidence, 0);
  assert.equal(parseDecision('{"path":"full","confidence":"abc"}', opts, "full").confidence, 0);
  assert.equal(parseDecision('{"path":"full","confidence":66.6}', opts, "full").confidence, 67);
});

test("reasons and files are trimmed to size", () => {
  const reasons = Array.from({ length: 6 }, (_, i) => ({ label: "L".repeat(50) + i, text: "T".repeat(250) }));
  const d = parseDecision(JSON.stringify({ path: "full", confidence: 80, reasons: [...reasons.slice(0, 2), "plain", null], files: Array.from({ length: 10 }, (_, i) => i) }), opts, "full");
  assert.equal(d.reasons.length, 4);
  assert.deepEqual(d.reasons[0], { label: "L".repeat(40), text: "T".repeat(200) });
  assert.deepEqual(d.reasons[2], { label: "", text: "plain" });
  assert.deepEqual(d.reasons[3], { label: "", text: "" });
  assert.deepEqual(d.files, ["0", "1", "2", "3", "4", "5", "6", "7"]);
  const none = parseDecision('{"path":"full","confidence":80,"reasons":"x","files":"y"}', opts, "full");
  assert.deepEqual([none.reasons, none.files], [[], []]);
});

test("a choice below the minimum confidence falls back to the careful path, and says so", () => {
  const d = parseDecision('{"path":"light","confidence":59}', opts, "full");
  assert.equal(d.path, "full"); assert.equal(d.forced, "it suggested light, but was only 59% sure");
  assert.equal(parseDecision('{"path":"light","confidence":60}', opts, "full").path, "light");
  assert.equal(parseDecision('{"path":"light","confidence":30}', opts, "full", 20).path, "light");
  const talk = parseDecision('{"path":"talk","confidence":10}', opts, "full");
  assert.equal(talk.path, "talk"); assert.equal(talk.forced, undefined);
  assert.equal(parseDecision('{"path":"full","confidence":1}', opts, "full").forced, undefined);
});

test("#242 the kind of request is kept when the answer names it", () => {
  assert.equal(parseDecision('{"path":"full","confidence":80,"kind":"defect"}', opts, "full").kind, "defect");
  assert.equal(parseDecision('{"path":"full","confidence":80,"kind":"' + "k".repeat(30) + '"}', opts, "full").kind, "k".repeat(20));
  assert.equal("kind" in parseDecision('{"path":"full","confidence":80,"kind":7}', opts, "full"), false);
  assert.deepEqual([...KINDS], ["defect", "change", "product"]);
});

test("#242 what a path needs is checked by code: the folder decides where a triage answer leads", () => {
  const d = (path: string, kind?: string) => ({ path, confidence: 80, reasons: [], files: [], ...(kind ? { kind } : {}) });
  const own = { files: 12, existing: true }; const built = { files: 12, existing: false }; const empty = { files: 0, existing: false };
  // The answer stands where the folder has what the path needs.
  assert.deepEqual(routed(d("fix", "defect"), own), d("fix", "defect"));
  assert.deepEqual(routed(d("light", "change"), built), d("light", "change"));
  assert.deepEqual(routed(d("full", "change"), own), d("full", "change"));
  assert.deepEqual(routed(d("talk", "change"), own), d("talk", "change"));
  // A kind the model did not name, or made up, follows from the path.
  assert.equal(routed(d("fix"), own).kind, "defect");
  assert.equal(routed(d("full", "odd"), empty).kind, "product");
  assert.equal(routed(d("full"), own).kind, "change");
  assert.equal(routed(d("light"), built).kind, "change");
  // No product here: nothing to fix and nothing small to change.
  assert.deepEqual(routed(d("fix", "defect"), empty), { ...d("fix", "defect"), path: "full", forced: "it suggested fix, but there is no product here yet" });
  assert.equal(routed(d("light", "change"), empty).forced, "it suggested light, but there is no product here yet");
  // Nobody to talk to.
  assert.deepEqual(routed(d("talk", "change"), { ...own, unattended: true }), { ...d("talk", "change"), path: "full", forced: "it found the request too vague to plan, and nobody is here to talk to" });
  // A project with tests of its own has no light path; one the factory built has no fix path.
  assert.deepEqual([routed(d("light", "defect"), own).path, routed(d("light", "defect"), own).forced], ["fix", "a defect in a project with tests of its own takes the fix path"]);
  assert.deepEqual([routed(d("light", "change"), own).path, routed(d("light", "change"), own).forced], ["full", "the light path writes its test as a plain Node file in factory/acceptance/, and this project has tests of its own"]);
  assert.deepEqual([routed(d("fix", "defect"), built).path, routed(d("fix", "defect"), built).forced], ["light", "the fix path is for a project with tests of its own; in a product the factory built, the light path fixes a defect"]);
});
