// A blocking agent stage passes only when its agent ended by itself with a verdict the harness can read (#122, rule R7).
// A stop, a kill or an answer without a verdict is "not run", never "passed", and the next Run starts the stage again.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { makeProject, plan } from "./setup.ts";
import { read } from "../helpers.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";
import { NO_VERDICT_AGAIN } from "../../src/run/stages.ts";

const review = { id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: true };
const workersOk = [
  { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
  { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
];
const lastNote = (f: { notes: { text: string }[] }) => f.notes.at(-1)!.text;
const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 25)); assert.ok(ok(), "waited 5 s"); };
const stages = (dir: string) => events(dir, "stage").map((e) => [e.stage, e.pass, e.status, e.attempt]);

test("R7 #122: Stop during a review logs it as interrupted, and the next Run reviews the milestone before it is committed", async () => {
  const dir = makeProject(plan({ pipeline: [review] }));
  // The first reviewer has started and said nothing yet when the person presses Stop. Like pi, it exits with 0 when terminated.
  const w = useFakeWorker([...workersOk, { match: "^You are the reviewer", times: 1, text: "", sleepMs: 20_000, onTerm: 0 }, { match: "^You are the reviewer", text: "VERDICT: no findings" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  const first = f.factory("run", c);
  await until(() => w.log().some((x) => x.readonly));
  await f.factory("stop", c); await first;

  assert.deepEqual(stages(dir), [["review", false, "interrupted", 1]]);
  assert.equal(events(dir, "stage")[0].why, "it was stopped before it finished");
  assert.deepEqual(events(dir, "delivered"), [], "nothing is committed as delivered");
  assert.match(read(dir, "factory/evidence/M1/review.txt"), /^--- Review round 1\n\(no answer\)\n\n--- Interrupted: it was stopped before it finished\. This stage did not pass\. It runs again at the next Run\.\n$/);
  assert.equal(JSON.parse(read(dir, "factory/agents.jsonl").trim().split("\n").at(-1)!).verdict, "interrupted");

  await f.factory("run", c);
  assert.equal(w.log().filter((x) => x.readonly).length, 3, "the review ran again: the look that was cut off, then two full looks");
  assert.deepEqual(stages(dir), [["review", false, "interrupted", 1], ["review", true, undefined, 1]]);
  assert.equal(events(dir, "delivered").length, 1);
  assert.match(read(dir, "factory/evidence/M1/review.txt"), /^--- Review round 1\nVERDICT: no findings\n\n--- Review round 2\nVERDICT: no findings\n$/);
});

test("R7 #122: a reviewer that prints nothing has not reviewed: the stage is not passed and the milestone waits", async () => {
  const dir = makeProject(plan({ pipeline: [review] }));
  const w = useFakeWorker([...workersOk, { match: "^You are the reviewer", times: 2, text: "" }, { match: "^You are the reviewer", times: 2, text: "I looked at the files." },
    { match: "^You are the reviewer", times: 1, text: "DONE", exit: 3 }, { match: "^You are the reviewer", text: "NOTE: a.js:1 — short, and that is fine\nVERDICT: no findings" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  await f.factory("run", c);
  const why = "the reviewer ended without a verdict: no findings, and no line that says there are none";
  assert.equal(lastNote(f), `factory: M1: Review did not run to a verdict (${why}). Run starts it again`);
  assert.deepEqual(stages(dir), [["review", false, "not-run", 1]]);
  assert.deepEqual([events(dir, "stage")[0].why, events(dir, "stage-blocked").length, events(dir, "delivered").length], [why, 1, 0]);
  assert.match(read(dir, "factory/evidence/M1/review.txt"), /^--- Review round 1\n\(no answer\)\n\n--- Not run: the reviewer ended without a verdict: [^\n]+\. This stage did not pass\. It runs again at the next Run\.\n$/);
  assert.match(w.log().find((x) => x.readonly)!.first, /^You are the reviewer for milestone M1/);

  // Words without a verdict are no review either, and neither is a reviewer whose session failed.
  await f.factory("run", c);
  assert.deepEqual(stages(dir).at(-1), ["review", false, "not-run", 1]);
  await f.factory("run", c);
  assert.deepEqual([stages(dir).at(-1), events(dir, "stage").at(-1).why], [["review", false, "not-run", 1], "its session ended with exit 3"]);
  assert.equal(events(dir, "delivered").length, 0);

  // A reviewer that ends with its findings or the verdict line has reviewed.
  await f.factory("run", c);
  assert.deepEqual([stages(dir).at(-1), events(dir, "stage").at(-1).notes, events(dir, "delivered").length], [["review", true, undefined, 1], 1, 1]);
});

test("R7 #122: the check after a fix needs a verdict too, and an advisory stage without one is recorded as not run", async () => {
  const dir = makeProject(plan({ pipeline: [review, { id: "sec", title: "Security", kind: "agent", prompt: "security.md", blocking: false }] }));
  useFakeWorker([...workersOk, { match: "^You are the security reviewer", text: "" },
    { match: "This is a check after a fix", times: 2, text: "" }, { match: "This is a check after a fix", text: "VERDICT: no findings" },
    { match: "^You are the reviewer", text: "MUST-FIX: a.js:1 — no newline handling" }, { match: "^You fix findings", text: "DONE" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  await f.factory("run", c);
  // The fix was merged, but nobody said the finding is gone: it stays open and the stage did not pass.
  assert.deepEqual(stages(dir).filter((s) => s[0] === "review"), [["review", false, undefined, 1], ["review", false, "not-run", 2]]);
  assert.equal(events(dir, "stage").find((e) => e.status === "not-run" && e.stage === "review").mustFix, 1);
  assert.match(lastNote(f), /^factory: M1: Review did not run to a verdict \(the reviewer ended without a verdict/);
  assert.match(read(dir, "factory/evidence/M1/review.txt"), /--- Check after fix 1\n\(no answer\)\n\n--- Not run: /);
  assert.equal(events(dir, "delivered").length, 0);

  await f.factory("run", c);
  assert.deepEqual(stages(dir).filter((s) => s[0] === "review").at(-1), ["review", true, undefined, 2]);
  // The advisory stage comes after Review and never blocks, but its log does not say it looked: it is recorded as not run.
  assert.deepEqual(stages(dir).filter((s) => s[0] === "sec"), [["sec", false, "not-run", 1]]);
  assert.equal(events(dir, "delivered").length, 1);
});

test("#122: a checker that was stopped or gave no verdict did not check, and a stop during it does not end the run as done", async () => {
  const dir = makeProject(plan({ checker: true }), { "a.js": "A\n", "b.js": "B\n" });
  const w = useFakeWorker([{ match: "^You are the checker", times: 1, text: "", sleepMs: 20_000, onTerm: 0 }, { match: "^You are the checker", times: 1, text: "Looks fine to me." },
    { match: "^You are the checker", text: "OK\nPROBLEM: R2 — sub is never tested, a.js:1" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  const first = f.factory("run", c);
  await until(() => w.log().length === 1);
  await f.factory("stop", c); await first;
  assert.deepEqual(events(dir, "checker").map((e) => [e.ran, e.why]), [[false, "it was stopped before it finished"]]);
  assert.deepEqual(events(dir, "done"), [], "a run that was stopped is not done");
  assert.match(read(dir, "factory/evidence/M1/checker.txt"), /^--- Interrupted: it was stopped before it finished\. The checker gave no verdict\./);

  await f.factory("run", c);
  assert.deepEqual(events(dir, "checker").at(-1).why, "the checker ended without a verdict: no OK and no PROBLEM: line");
  assert.match(read(dir, "factory/evidence/M1/checker.txt"), /^--- Not run: the checker ended without a verdict/);
  await f.factory("run", c);
  assert.deepEqual([events(dir, "checker").at(-1).problems, events(dir, "checker").at(-1).ran, existsSync(join(dir, "factory/evidence/M1/checker.txt"))], [1, undefined, true]);
  assert.equal(read(dir, "factory/evidence/M1/checker.txt"), "OK\nPROBLEM: R2 — sub is never tested, a.js:1\n");
});

test("R7 #122: a review that gave no verdict cannot be accepted from the window; findings can", async () => {
  const dir = makeProject(plan({ pipeline: [review] }));
  useFakeWorker([...workersOk, { match: "^You are the reviewer", times: 2, text: "" }, { match: "^You are the reviewer", text: "MUST-FIX: a.js:1 — wrong" }, { match: "", text: "DONE" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  await f.factory("run", c);
  const win = await openWindow(f, dir);
  try {
    assert.match(win.state().build.blocked.notRun, /^the reviewer ended without a verdict/);
    await win.msg({ type: "stage-waive", milestone: "M1", stage: "review" });
    assert.deepEqual([stages(dir).some((x) => x[2] === "waived"), events(dir, "delivered").length], [false, 0], "nothing is waived and nothing delivered");
    // The reviewer now answers with a finding that no fix settles: that is a verdict, and a person may accept it.
    await f.factory("run", c);
    assert.equal(win.state().build.blocked.notRun, undefined);
    await win.msg({ type: "stage-waive", milestone: "M1", stage: "review" });
    assert.deepEqual([stages(dir).at(-1)![2], events(dir, "delivered").length], ["waived", 1]);
  } finally { win.close?.(); }
});

test("#259: a reviewer that ends without a verdict is asked once more in the same run, with what was missing and the shape of an answer", async () => {
  const dir = makeProject(plan({ pipeline: [review] }));
  // A local model's slip: words, and no line the harness reads. The second answer has the line, and the stage passes.
  const w = useFakeWorker([...workersOk, { match: "You answered this once already", text: "VERDICT: no findings" },
    { match: "^You are the reviewer", times: 1, text: "The change looks fine to me." }, { match: "^You are the reviewer", text: "VERDICT: no findings" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  await f.factory("run", c);
  assert.deepEqual(stages(dir), [["review", true, undefined, 1]]);
  assert.equal(events(dir, "delivered").length, 1, "nobody had to press Run again");
  assert.deepEqual(events(dir, "review-again").map((e) => [e.milestone, e.stage, e.step]), [["M1", "review", "round 1"]]);
  // The look without a verdict (rule 3), the same look again with what was missing (rule 2), and round 2 (rule 4).
  assert.deepEqual(w.log().filter((x) => x.readonly).map((x) => x.rule), [3, 2, 4]);
  assert.equal(NO_VERDICT_AGAIN, "You answered this once already, and your answer was not a review: it had no MUST-FIX line, no NOTE line, and it did not end with the line `VERDICT: no findings`. Answer again. The harness reads only these shapes:\nMUST-FIX: <file>:<line> — <what is wrong and why>\nNOTE: <file>:<line> — <what you saw>\nor, when you have neither, the single last line:\nVERDICT: no findings");
  // The session without a verdict is on the record as that, and it is not the stage's result.
  const last = new Map<string, string>();
  for (const r of read(dir, "factory/agents.jsonl").trim().split("\n").map((l) => JSON.parse(l))) if (r.role === "reviewer") last.set(r.id, r.verdict);
  assert.deepEqual([...last.values()], ["no verdict", "ok", "ok"]);
});
