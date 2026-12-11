// A model call that fails (the provider answers with an error) is said as that (#119): in the window where the answer
// would be, in the log, and by the session it happened in. It is never counted as a try of the model.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeProject, plan } from "./setup.ts";
import { CONTRACT, project, read, write } from "../helpers.ts";
import { GATE_M1 } from "./setup.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";

const DECISIONS = "## Decisions\n1. a\n2. b\n3. c\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nNone\n";
const ERR = "LiteLLM: model group 'qwen4-35B' failed: 400 memory guard\n  at proxy.py:118";
const failed = { message: { role: "assistant", content: [], stopReason: "error", errorMessage: ERR, provider: "litellm", model: "qwen4-35B" } };
const lastNote = (f: { notes: { text: string }[] }) => f.notes.at(-1)!.text;
const review = { id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: true };

test("#119: a failed model call in planning is shown in the window, is not an automatic fix round, and stops the rounds", async () => {
  const dir = project();
  const f = await loadHarness(); const win = await openWindow(f, dir); const c = win.ctx;
  try {
    await f.factory("new a calculator", c);
    write(dir, { "factory/draft/DECISIONS.md": DECISIONS });
    await f.factory("next", c);
    assert.match(f.sent.at(-1)!.text, /^# Planning stage 2 of \d: /);
    const planning = () => JSON.parse(read(dir, "factory/planning.json"));

    // The provider rejects every request: the stage prompt, then each time the harness sends the open problems.
    for (let i = 0; i < 4; i++) {
      await f.emit("agent_start", {}, c); await f.emit("message_end", failed, c); await f.emit("agent_settled", {}, c);
      assert.equal(win.state().modelError.text, "LiteLLM: model group 'qwen4-35B' failed: 400 memory guard", "the first line of the provider's error");
      assert.deepEqual([win.state().modelError.model, win.state().modelError.who, win.state().modelError.retry], ["litellm/qwen4-35B", "main session", "main"]);
      if (i < 3) await win.msg({ type: "model-retry" });
    }
    assert.equal(planning().autoFix.n, 0, "four failed calls, and none is counted as a try of pi");
    assert.deepEqual(events(dir, "model-error").map((e) => [e.model, e.role, e.error]), Array(4).fill(["litellm/qwen4-35B", "main", "LiteLLM: model group 'qwen4-35B' failed: 400 memory guard"]));
    assert.deepEqual(events(dir, "auto-fix").map((e) => e.stopped || e.try), [1, "model-error", 1, "model-error", 1, "model-error"], "each Try again is one round, taken back when the model did not answer");
    assert.equal(f.sent.filter((m) => /Continue where you stopped and finish it/.test(m.text)).length, 3, "only the person's Try again sent anything");
    assert.equal(lastNote(f), "factory: the model did not answer (litellm/qwen4-35B, main session): LiteLLM: model group 'qwen4-35B' failed: 400 memory guard. The automatic checks stopped here, and this one was not counted as a try");
    const last = win.state().chat.at(-1);
    assert.deepEqual([last.role, last.text.split("\n")[0]], ["error", "The model did not answer: LiteLLM: model group 'qwen4-35B' failed: 400 memory guard"]);

    // When the model answers again, the failure is gone from the window and the three automatic rounds are still there.
    await win.msg({ type: "model-retry" });
    await f.emit("agent_start", {}, c);
    assert.equal(win.state().modelError, null);
    await f.emit("message_end", { message: { role: "assistant", content: [{ type: "text", text: "Working on it." }], stopReason: "stop" } }, c);
    await f.emit("agent_settled", {}, c);
    assert.equal(planning().autoFix.n, 2);
    assert.match(f.sent.at(-1)!.text, /automatic check 2 of 3/);
    // A call the person aborted is not a provider error, and Try again with nothing to retry does nothing.
    await f.emit("message_end", { message: { role: "assistant", content: [], stopReason: "aborted" } }, c);
    await f.emit("agent_settled", { aborted: true }, c);
    const sent = f.sent.length; await win.msg({ type: "model-retry" });
    assert.deepEqual([win.state().modelError, f.sent.length], [null, sent]);
  } finally { win.close(); }
});

test("#119: a worker whose model does not answer is reported as that; the run stops at once and no rework round is spent", async () => {
  const dir = makeProject(plan({ parallel: 1 }));   // one worker at a time: the other is not cut off in the middle of its start
  const w = useFakeWorker([{ match: "^Step M1/a:", times: 1, error: "HTTP 400: memory guard\ntrace" }, { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" }], dir);
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    await win.msg({ type: "approve" }); await win.msg({ type: "run" });
    assert.equal(lastNote(f), "factory: the model did not answer (fake/main-model, M1/a): HTTP 400: memory guard. Nothing was judged and no attempt was counted. Check the model server or choose another model, then Run");
    assert.deepEqual(events(dir, "model-error").map((e) => [e.model, e.role, e.milestone, e.error]), [["fake/main-model", "worker", "M1", "HTTP 400: memory guard"]]);
    assert.equal(events(dir, "worker").find((e) => e.step === "a").verdict, "model error");
    assert.deepEqual([events(dir, "rework").length, events(dir, "delivered").length, events(dir, "stop").length], [0, 0, 1]);
    assert.deepEqual([win.state().modelError.who, win.state().modelError.retry, win.state().running], ["M1/a", "run", false]);
    assert.equal(win.state().chat.at(-1).text, "The model did not answer: HTTP 400: memory guard\nfake/main-model, M1/a");

    // Try again starts the run again; the model answers now.
    await win.msg({ type: "model-retry" });
    assert.equal(lastNote(f), "factory: all 1 gates are green");
    assert.deepEqual([win.state().modelError, events(dir, "delivered").length], [null, 1]);
    assert.ok(w.log().filter((x) => x.step === "M1/a").length === 2);
    // Metrics counts the failed call for its model.
    await win.msg({ type: "metrics", scope: "project" });
    assert.deepEqual(win.pushed().at(-1).metrics.models.map((m: any) => [m.model, m.failed]), [["fake/main-model", 1]]);
    assert.equal(win.pushed().at(-1).metrics.harness.modelErrors, 1);
  } finally { win.close(); }
});

test("#119: a reviewer whose model does not answer has not reviewed: no fix cycle starts, and the next Run reviews", async () => {
  const dir = makeProject(plan({ pipeline: [review] }), { "a.js": "A\n", "b.js": "B\n" });
  useFakeWorker([{ match: "^You are the reviewer", times: 1, error: "503 overloaded" }, { match: "^You are the reviewer", text: "VERDICT: no findings" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  await f.factory("run", c);
  assert.match(lastNote(f), /^factory: the model did not answer \(fake\/main-model, M1\/review\): 503 overloaded\. Nothing was judged/);
  assert.deepEqual(events(dir, "stage").map((e) => [e.pass, e.status, e.why]), [[false, "interrupted", "the model did not answer: 503 overloaded (fake/main-model)"]]);
  assert.deepEqual([events(dir, "fix").length, events(dir, "delivered").length], [0, 0]);
  assert.match(read(dir, "factory/evidence/M1/review.txt"), /--- Interrupted: the model did not answer: 503 overloaded/);
  await f.factory("run", c);
  assert.deepEqual([events(dir, "stage").at(-1).pass, events(dir, "delivered").length], [true, 1]);
});

test("#119: a failed call of the main session during a run stops the run without counting a gate attempt", async () => {
  const dir = makeProject(plan({ milestones: [{ id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs" }] }));
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  await f.factory("run", c);
  assert.match(f.sent.at(-1)!.text, /^Milestone M1 of 1/);
  const gates = events(dir, "gate").length;
  await f.emit("message_end", failed, c);
  const r = await f.emit("agent_before_settle", { entries: [] }, c);
  await f.emit("agent_settled", {}, c);
  assert.equal(r[0], undefined, "the model is not sent the gate's output: it is not there to read it");
  assert.equal(lastNote(f), "factory: the model did not answer (litellm/qwen4-35B, main session): LiteLLM: model group 'qwen4-35B' failed: 400 memory guard. Nothing was judged and no attempt was counted. Check the model server or choose another model, then Run");
  assert.deepEqual([events(dir, "gate").length, events(dir, "stop").length, events(dir, "model-error").length], [gates, 1, 1]);
});

test("#119: a reference or a quick check whose model does not answer judges no test", async () => {
  const dir = project({ "factory/CONTRACT.md": CONTRACT, "factory/acceptance/m1.test.mjs": "// [R1] [R2] [R3]\n" + GATE_M1,
    "factory/planning.json": JSON.stringify({ active: true, idea: "a calculator", mode: "new", stage: "testcheck", problems: [] }) });
  useFakeWorker([{ match: "reference implementation", error: "400 memory guard" }, { match: ".", error: "400 memory guard" }], dir);
  const f = await loadHarness(); const win = await openWindow(f, dir); const c = win.ctx;
  try {
    await f.factory("testcheck", c);
    assert.equal(lastNote(f), "factory: the test check did not run: the model did not answer: 400 memory guard (fake/main-model). No test was judged. Run it again when the model answers");
    const p = JSON.parse(read(dir, "factory/planning.json"));
    assert.deepEqual([p.testcheck, p.problems], [undefined, ["The tests have not been checked yet"]], "no test is blamed for failing on a reference that was never built");
    assert.deepEqual(events(dir, "testcheck").map((e) => e.phase), ["reference", "model-error"]);
    assert.deepEqual([win.state().modelError.who, win.state().modelError.retry], ["reference", "testcheck"]);
    await win.msg({ type: "model-retry" });
    assert.equal(events(dir, "testcheck").filter((e) => e.phase === "reference").length, 2, "Try again runs the test check again");

    await f.factory("next skip", c);
    assert.match(lastNote(f), /^factory: the skip is refused, the quick check found tests that cannot pass:\n- The quick check did not run: the model did not answer: 400 memory guard \(fake\/main-model\)\. Repeat it when the model answers\.$/);
    assert.equal(win.state().modelError.retry, "", "a check the person started is started again by the person");
  } finally { win.close(); }
});
