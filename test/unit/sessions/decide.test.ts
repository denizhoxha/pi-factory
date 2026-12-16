import { test } from "node:test";
import assert from "node:assert/strict";
import { routed, takes, unanswered, unmet, REQUIRES, KINDS, parseDecision } from "../../../src/sessions/decide.ts";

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
  // What the shipped path flows say of themselves (flows/fix, flows/light); the full path requires nothing.
  const paths = [{ id: "fix", kinds: ["defect"], requires: ["product-files", "own-tests"] }, { id: "light", kinds: ["change", "defect"], requires: ["product-files", "factory-built"] }];
  // The answer stands where the folder has what the path needs.
  assert.deepEqual(routed(d("fix", "defect"), own, paths), d("fix", "defect"));
  assert.deepEqual(routed(d("light", "change"), built, paths), d("light", "change"));
  assert.deepEqual(routed(d("full", "change"), own, paths), d("full", "change"));
  assert.deepEqual(routed(d("talk", "change"), own, paths), d("talk", "change"));
  // A kind the model did not name, or made up, follows from the path.
  assert.equal(routed(d("fix"), own, paths).kind, "defect");
  assert.equal(routed(d("full", "odd"), empty, paths).kind, "product");
  assert.equal(routed(d("full"), own, paths).kind, "change");
  assert.equal(routed(d("light"), built, paths).kind, "change");
  // No product here: nothing to fix and nothing small to change.
  assert.deepEqual(routed(d("fix", "defect"), empty, paths), { ...d("fix", "defect"), path: "full", forced: "it suggested fix, but there is no product here yet" });
  assert.equal(routed(d("light", "change"), empty, paths).forced, "it suggested light, but there is no product here yet");
  // Nobody to talk to.
  assert.deepEqual(routed(d("talk", "change"), { ...own, unattended: true }, paths), { ...d("talk", "change"), path: "full", forced: "it found the request too vague to plan, and nobody is here to talk to" });
  // A project with tests of its own has no light path; one the factory built has no fix path.
  assert.deepEqual([routed(d("light", "defect"), own, paths).path, routed(d("light", "defect"), own, paths).forced], ["fix", "it suggested light, but this project has tests of its own, and the factory did not build it; here the fix path takes a defect"]);
  assert.deepEqual([routed(d("light", "change"), own, paths).path, routed(d("light", "change"), own, paths).forced], ["full", "it suggested light, but this project has tests of its own, and the factory did not build it"]);
  assert.deepEqual([routed(d("fix", "defect"), built, paths).path, routed(d("fix", "defect"), built, paths).forced], ["light", "it suggested fix, but this is not a project with tests of its own; here the light path takes a defect"]);
  // A path the flows do not know is left as named, and a requirement nobody defined holds nothing back.
  assert.deepEqual(routed(d("fix", "defect"), empty, []), d("fix", "defect"));
  assert.equal(unmet(["made-up"], empty), "");
  assert.deepEqual([unmet(["product-files", "own-tests"], empty), unmet(["product-files", "own-tests"], built), unmet(undefined, empty)], ["there is no product here yet", "this is not a project with tests of its own", ""]);
  assert.deepEqual(REQUIRES, ["product-files", "own-tests", "factory-built"]);
});

test("#278 takes: a bigger path takes more files or tests when its own limit allows; a dependency, a decision and the design only the full path", () => {
  const light = { files: 8, assertTests: 2 };
  assert.deepEqual([5, 8, 9].map((count) => takes(light, { kind: "files", count })), [true, true, false]);
  assert.deepEqual([2, 3].map((count) => takes(light, { kind: "assert-tests", count })), [true, false]);
  for (const kind of ["dependency", "decision", "design", "something else"]) assert.equal(takes(light, { kind }), false, kind);
  assert.equal(takes(light, { kind: "red" }), true, "a build that stayed red goes one path up");
  // A path that sets no limit takes any number, and a reason without a count asks for nothing.
  assert.deepEqual([takes({}, { kind: "files", count: 99 }), takes(undefined, { kind: "assert-tests", count: 9 }), takes(light, { kind: "files" }), takes(undefined, { kind: "decision" })], [true, true, true, false]);
});

test("#286 a triage without an answer takes the smallest path the folder allows, and says why there was none", () => {
  const paths = [{ id: "fix", kinds: ["defect"], requires: ["product-files", "own-tests"] }, { id: "light", kinds: ["change", "defect"], requires: ["product-files", "factory-built"] }];
  const pick = (here: { files: number; existing: boolean }) => { const d = unanswered("stopped at its time limit of 5 min", here, paths); return [d.path, d.kind, d.forced, d.confidence]; };
  assert.deepEqual(pick({ files: 12, existing: true }), ["fix", "defect", "no answer: stopped at its time limit of 5 min", 0]);
  assert.deepEqual(pick({ files: 12, existing: false }), ["light", "change", "no answer: stopped at its time limit of 5 min", 0]);
  assert.deepEqual(pick({ files: 0, existing: false }), ["full", "change", "no answer: stopped at its time limit of 5 min", 0]);
  assert.match(unanswered("x", { files: 12, existing: true }, paths).reasons[0].text, /^Triage gave no answer \(x\), so the smallest path that can run here is taken\./);
  assert.match(unanswered("x", { files: 0, existing: false }, paths).reasons[0].text, /only the full path can run here\.$/);
});
