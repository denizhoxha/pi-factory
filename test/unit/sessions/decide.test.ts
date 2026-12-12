import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDecision } from "../../../src/sessions/decide.ts";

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
