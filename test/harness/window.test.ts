// The window and the harness (#109 added the stand-in window, `openWindow` in fake-pi.ts): what the page asks for with a
// message, and what the harness pushes back. Here the messages that need no model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { makeProject } from "./setup.ts";
import { project, read } from "../helpers.ts";
import { events, loadHarness, openWindow } from "./fake-pi.ts";

test("the window: the first state is in the page; documents, prompts, the model of an agent and a session's detail are answered", async () => {
  const dir = project({ "notes.md": "# Notes\nhello\n" });
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    assert.match(win.html(), /<title>/); assert.ok(win.html().includes('"hasPlan":false'), "the page is built with the state inlined");
    assert.deepEqual([win.state().hasPlan, win.state().adapt, win.state().adapting, win.state().adaptSessions], [false, null, false, []]);
    assert.equal(f.notes.at(-1)!.text, "factory: the window is already open");

    await win.msg({ type: "doc", path: "notes.md" });
    assert.deepEqual(win.pushed().at(-1).doc, { path: "notes.md", text: "# Notes\nhello\n" });
    await win.msg({ type: "file-history", path: "notes.md" });
    assert.deepEqual(win.pushed().at(-1).fileHistory, { path: "notes.md", rows: [] });

    await win.msg({ type: "prompts" });
    const prompts = win.pushed().at(-1).prompts;
    assert.ok(prompts.list.some((p: any) => p.file === "adapt-read.md"), "the adapt prompts are listed with the others");
    assert.deepEqual([prompts.main, prompts.agentModels], ["fake/main-model", {}]);
    await win.msg({ type: "agent-model", role: "worker", model: "local/small" });
    assert.deepEqual(win.pushed().at(-1).prompts.agentModels, { worker: "local/small" });
    assert.deepEqual(JSON.parse(read(dir, "factory/settings.json")).models, { worker: "local/small" });
    await win.msg({ type: "agent-model", role: "worker", model: "" });
    await win.msg({ type: "agent-model", role: "nobody", model: "x" });
    assert.deepEqual(win.pushed().at(-1).prompts.agentModels, {});
    assert.deepEqual(events(dir, "agent-model").map((e) => [e.role, e.model]), [["worker", "local/small"], ["worker", "(same as main session)"]]);
    // #280: the level of thinking, for all agents and for one kind; the page gets the levels and the kinds to offer.
    assert.deepEqual([prompts.thinking.level, prompts.thinking.levels, prompts.thinking.forced, prompts.thinking.all.length, prompts.thinking.roles.includes("worker")], ["", {}, "", 6, true]);
    await win.msg({ type: "agent-thinking", role: "", level: "low" }); await win.msg({ type: "agent-thinking", role: "worker", level: "high" });
    assert.deepEqual([win.pushed().at(-1).prompts.thinking.level, win.pushed().at(-1).prompts.thinking.levels], ["low", { worker: "high" }]);
    await win.msg({ type: "agent-thinking", role: "worker", level: "loud" });
    assert.match(f.notes.at(-1)!.text, /"loud" is not a level of thinking/);
    await win.msg({ type: "agent-thinking", role: "worker", level: "" }); await win.msg({ type: "agent-thinking", role: "", level: "" });
    assert.deepEqual([win.pushed().at(-1).prompts.thinking.level, win.pushed().at(-1).prompts.thinking.levels, JSON.parse(read(dir, "factory/settings.json")).thinking], ["", {}, undefined]);
    assert.deepEqual(events(dir, "agent-thinking").map((e) => [e.role, e.level]), [["all", "low"], ["worker", "high"], ["worker", "default"], ["all", "default"]]);

    await win.msg({ type: "session", id: "no-such-session" });
    assert.deepEqual(win.pushed().at(-1).sessionDetail, { id: "no-such-session", task: "", lines: [], summary: "", context: null });
    await win.msg({ type: "session-open", id: "not-an-id" });
    assert.equal(f.notes.at(-1)!.text, "factory: this session has no saved file");
    await win.msg({ type: "triage-clear" });
    assert.equal(win.state().triage, null);

    // Without a plan the build's messages are answered at once, with nothing to show.
    await win.msg({ type: "approve" });
    assert.deepEqual([win.pushed().at(-1).done, win.pushed().at(-1).approval], [true, { files: [], text: "" }]);
  } finally { win.close(); }
});

test("the window, with a plan: the diff, the approval view, a stage's evidence, the limits and the pipeline are answered without a model", async () => {
  const dir = makeProject();
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    assert.equal(win.state().hasPlan, true);
    await win.msg({ type: "diff", id: "M1" });
    assert.deepEqual(win.pushed().at(-1).diff, { id: "M1", title: "Nothing recorded yet. The harness records the files when a run starts and each time a gate turns green.", text: "" });
    await win.msg({ type: "approval" });
    assert.deepEqual(win.pushed().at(-1).approval.files.slice(0, 2), ["factory/CONTRACT.md", "factory/plan.json"]);
    await win.msg({ type: "evidence", milestone: "M1", stage: "gate" });
    assert.deepEqual(win.pushed().at(-1).evidence, { key: "M1/gate", text: "The gate has not run yet." });
    await win.msg({ type: "changes", id: "no-such-session" });
    assert.deepEqual(win.pushed().at(-1).changes, { id: "no-such-session", text: "" });
    await win.msg({ type: "command", name: "list" });
    assert.equal(win.pushed().at(-1).command.name, "list");

    // The limits are the person's to set: only these numbers change in the plan.
    await win.msg({ type: "limits-set", cap: 250000, tokens: 50000, minutes: "" });
    const p = JSON.parse(read(dir, "factory/plan.json"));
    assert.deepEqual([p.cap.runTokens, p.budget.tokens, p.budget.minutes, win.pushed().at(-1).done], [250000, 50000, 10, true]);
    assert.deepEqual(events(dir, "limits").map((e) => [e.by, e.after]), [["human", { cap: 250000, tokens: 50000, minutes: 10, turns: 50, runMinutes: 120 }]]);
    await win.msg({ type: "pipeline-set", pipeline: [{ title: "no id" }] });
    assert.equal(win.pushed().at(-1).planFault, "That is not a valid pipeline.");
    await win.msg({ type: "pipeline-set", pipeline: [{ id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: false, rounds: 9 }] });
    assert.deepEqual([win.pushed().at(-1).planFault, JSON.parse(read(dir, "factory/plan.json")).pipeline], ["", [{ id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: false, rounds: 6 }]]);
    // A person's verdict on a human check that the plan does not have is not recorded.
    await win.msg({ type: "try-check", index: 3, ok: true });
    assert.deepEqual(events(dir, "human-check"), []);
  } finally { win.close(); }
});

test("#118 the interview's buttons answer the question that waits: Enough questions ends the interview, Redo takes the last answer back", async () => {
  const dir = project();
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    const c = win.ctx; const ask = f.tools.get("ask_human");
    const planning = () => JSON.parse(read(dir, "factory/planning.json"));
    const asks = (id: string, signal: any = null) => ask.execute(id, { question: `Question ${id}?`, options: [{ label: "A" }, { label: "B" }], recommended: "A" }, signal, null, c);
    // Outside the interview the two messages do nothing.
    await win.msg({ type: "interview-wrap" });
    assert.equal(f.sent.length, 0);
    await f.factory("new a clock", c);
    assert.deepEqual([planning().stage, planning().answers], ["interview", undefined]);
    // Nothing was answered yet: Redo does nothing. Enough questions works at once, and is a message to pi while no question waits.
    const before = f.sent.length;
    await win.msg({ type: "interview-redo" });
    assert.equal(f.sent.length, before);
    await win.msg({ type: "interview-wrap" });
    assert.equal(f.sent.at(-1)!.text, "That is enough questions. Use your recommendations for everything you have not asked yet, and write factory/draft/DECISIONS.md now.");

    // The person answers the first question on its card: that is an answer of their own.
    const q1 = asks("q1"); assert.equal(win.state().question.id, "q1");
    await win.msg({ type: "answer", id: "q1", text: "B" });
    assert.equal((await q1).details.answer, "B");
    assert.deepEqual([planning().answers, win.state().planning.answers, win.state().question], [1, 1, null]);

    // The second question waits. Redo answers it: the earlier answer is taken back and both questions are asked again.
    const q2 = asks("q2"); const sentBefore = f.sent.length;
    await win.msg({ type: "interview-redo" });
    assert.equal((await q2).content[0].text, "The human answered: I am not answering this question now. My answer to the question before it was a mistake. Discard that answer, ask me that earlier question again with ask_human, and wait for my answer. After that, ask this question again.");
    assert.deepEqual([planning().answers, win.state().question, f.sent.length], [0, null, sentBefore], "the open question got the answer; no separate message was needed");
    await win.msg({ type: "interview-redo" });
    assert.equal(f.sent.length, sentBefore, "there is no answer left to take back");

    // Answered again, in the person's own words; then, while pi thinks, Redo is a message to pi.
    const q1b = asks("q1b"); await win.msg({ type: "chat", text: "my own words" });
    assert.equal((await q1b).details.answer, "my own words"); assert.equal(planning().answers, 1);
    await win.msg({ type: "interview-redo" });
    assert.equal(f.sent.at(-1)!.text, "My last answer was a mistake. Discard it, ask me that same question again with ask_human, and wait for my answer before you go on.");
    assert.equal(planning().answers, 0);

    // A question waits, and Enough questions: one click answers it with the recommendation and ends the interview.
    const q3 = asks("q3"); const n = f.sent.length;
    await win.msg({ type: "interview-wrap" });
    assert.equal((await q3).details.answer, "Use your recommendation for this question. That is enough questions: use your recommendations for everything you have not asked yet, and write factory/draft/DECISIONS.md now.");
    assert.deepEqual([planning().answers, f.sent.length, win.state().question], [0, n, null], "ending the interview is not an answer to redo");
    assert.deepEqual(win.state().chat.slice(-2).map((m: any) => m.role), ["question", "user"]);

    // A question pi's turn was stopped on is not an answer either.
    const stop = new AbortController(); const q4 = asks("q4", stop.signal); stop.abort();
    assert.equal((await q4).details.answer, "(the human stopped the question)"); assert.equal(planning().answers, 0);
    assert.deepEqual(events(dir, "answer").map((e) => e.answer.slice(0, 12)), ["B", "I am not ans", "my own words", "Use your rec", "(the human s"]);
  } finally { win.close(); }
});

test("#125 what the harness refuses or warns about is shown in the window: a notice on every tab, a line in Chat and in the Log, until it is closed", async () => {
  const dir = makeProject();
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    // "The window is already open" was an info: it is no notice.
    assert.deepEqual([f.notes.at(-1)!.level, win.state().notice], ["info", null]);
    // Run is clicked before anything is approved: the terminal is told, and now the window too, in the same words.
    await win.msg({ type: "run" });
    const NO = "factory: cannot run. approvals: not approved yet: run /factory approve";
    assert.deepEqual([f.notes.at(-1)!.text, f.notes.at(-1)!.level], [NO, "error"]);
    const n = win.state().notice;
    assert.deepEqual([n.text, n.level, n.n, typeof n.at], [NO, "error", 1, "string"]);
    assert.deepEqual([win.state().chat.at(-1).role, win.state().chat.at(-1).text], ["tool", NO], "a harness line in Chat");
    assert.deepEqual(events(dir, "notice").map((e) => [e.level, e.summary]), [["error", NO]]);
    assert.deepEqual(win.state().events.at(-1).text, NO, "the Log tab's line");
    // An info does not take its place, and does not become one.
    await f.factory("ui", win.ctx);
    assert.equal(win.state().notice.n, 1);
    // A command typed in the terminal while the window is open is shown the same way: the newer notice replaces the older.
    await f.factory("where zzzz", f.ctx(dir));
    const WARN = 'factory: no session starts with "zzzz" (give at least 4 characters of its id)';
    assert.deepEqual([win.state().notice.text, win.state().notice.level, win.state().notice.n], [WARN, "warning", 2]);
    // Closing an older notice than the one that is shown closes nothing; closing the one that is shown does.
    await win.msg({ type: "notice-close", n: 1 });
    assert.equal(win.state().notice.n, 2);
    await win.msg({ type: "notice-close", n: 2 });
    assert.equal(win.state().notice, null);
    assert.deepEqual(win.state().chat.slice(-2).map((m: any) => m.text), [NO, WARN], "closed, it stays in Chat");
    await win.msg({ type: "notice-close" });
    assert.equal(win.state().notice, null);
  } finally { win.close(); }
  // With the window closed nothing is kept for it.
  await f.factory("where zzzz", f.ctx(dir));
  assert.equal(events(dir, "notice").length, 2);
  const again = await openWindow(f, dir);
  try { assert.equal(again.state().notice, null); } finally { again.close(); }
});

test("#125 a notice in a folder that is not a factory project yet does not make it one", async () => {
  const dir = project();
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    await win.msg({ type: "session-open", id: "not-an-id" });
    assert.deepEqual([win.state().notice.text, win.state().notice.level], ["factory: this session has no saved file", "warning"]);
    assert.equal(existsSync(join(dir, "factory")), false);
  } finally { win.close(); }
});

test("a click after the session was replaced is answered with the new context, and a failing click is said, not a crash (#178)", async () => {
  const dir = project({ "notes.md": "# Notes\n" });
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    // pi's old context throws on every use once the session is replaced ("Start over from scratch").
    const stale = () => { throw new Error("This extension ctx is stale after session replacement or reload"); };
    for (const k of ["ui", "cwd", "hasUI", "sessionManager"]) Object.defineProperty(win.ctx, k, { get: stale });
    await win.msg({ type: "session-open", id: "not-an-id" });
    assert.deepEqual(events(dir, "window-error").map((e) => [e.type, e.why]), [["session-open", "This extension ctx is stale after session replacement or reload"]]);
    assert.match(win.state().notice.text, /the window's "session-open" could not be done: This extension ctx is stale/);

    // The new session's context reaches the harness with its first event; the next click uses it.
    await f.emit("session_start", { reason: "new" }, f.ctx(dir, { hasUI: true }));
    await win.msg({ type: "session-open", id: "not-an-id" });
    assert.equal(f.notes.at(-1)!.text, "factory: this session has no saved file");
    assert.equal(events(dir, "window-error").length, 1);
  } finally { win.close(); }
});
