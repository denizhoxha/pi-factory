// The window and the harness (#109 added the stand-in window, `openWindow` in fake-pi.ts): what the page asks for with a
// message, and what the harness pushes back. Here the messages that need no model.
import { test } from "node:test";
import assert from "node:assert/strict";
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

    await win.msg({ type: "session", id: "no-such-session" });
    assert.deepEqual(win.pushed().at(-1).sessionDetail, { id: "no-such-session", task: "", lines: [], summary: "" });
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
    assert.deepEqual(events(dir, "limits").map((e) => [e.by, e.after]), [["human", { cap: 250000, tokens: 50000, minutes: 10, turns: 50 }]]);
    await win.msg({ type: "pipeline-set", pipeline: [{ title: "no id" }] });
    assert.equal(win.pushed().at(-1).planFault, "That is not a valid pipeline.");
    await win.msg({ type: "pipeline-set", pipeline: [{ id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: false, rounds: 9 }] });
    assert.deepEqual([win.pushed().at(-1).planFault, JSON.parse(read(dir, "factory/plan.json")).pipeline], ["", [{ id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: false, rounds: 6 }]]);
    // A person's verdict on a human check that the plan does not have is not recorded.
    await win.msg({ type: "try-check", index: 3, ok: true });
    assert.deepEqual(events(dir, "human-check"), []);
  } finally { win.close(); }
});
