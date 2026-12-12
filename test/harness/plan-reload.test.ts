// The plan that is approved is the plan that runs (#123): the window's messages read factory/plan.json again before they
// act, and the Limits form writes the plan through the harness and ends in the normal approval of a new revision.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeProject, plan } from "./setup.ts";
import { read, write } from "../helpers.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";

const lastNote = (f: { notes: { text: string }[] }) => f.notes.at(-1)!.text;
const edit = (dir: string, change: (p: any) => void) => { const p = JSON.parse(read(dir, "factory/plan.json")); change(p); write(dir, { "factory/plan.json": JSON.stringify(p, null, 2) + "\n" }); };

test("#123: a limit changed in plan.json on disk and approved in the window is the limit the run uses", async () => {
  const dir = makeProject(plan({ budget: { minutes: 10, tokens: 80000, turns: 50, maxOverruns: 2 }, cap: { runTokens: 300000 } }));
  useFakeWorker([{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" }], dir);
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    await win.msg({ type: "approve" });
    assert.deepEqual([win.state().revision, win.state().approvals.ok, win.state().spent.cap, win.state().spent.msCap], [1, true, 300000, 80000]);

    // The person edits the file by hand, as in the report: the window sees it, and nothing runs before it is approved.
    edit(dir, (p) => { p.budget.tokens = 450000; p.cap.runTokens = 60; });
    await win.msg({ type: "run" });
    assert.equal(lastNote(f), "factory: cannot run. approvals: factory/plan.json: changed after approval");
    assert.deepEqual(events(dir, "run"), [], "no run starts on a plan that is not the approved one");
    assert.deepEqual([win.state().approvals.ok, win.state().spent.cap, win.state().spent.msCap], [false, 60, 450000], "the window shows the file as it is now");

    await win.msg({ type: "approve" });
    assert.deepEqual([win.state().revision, win.state().approvals.ok], [2, true]);
    await win.msg({ type: "run" });
    // The two workers write 110 output tokens: over the new cap of 60, far under the old one of 300000.
    assert.equal(lastNote(f), "factory: the run reached its cap of 60 output tokens, so it needs the human");
    assert.deepEqual(events(dir, "cap").map((e) => e.cap), [60]);
    assert.deepEqual([win.state().spent.cap, win.state().spent.msCap, win.state().build.totals.planCap], [60, 450000, 60]);
  } finally { win.close(); }
});

test("#123: the gates, the try-out and a replan act on the plan as it is on disk; a plan that cannot be read is no plan", async () => {
  const dir = makeProject(plan({ pipeline: [] }), { "a.js": "A\n", "b.js": "B\n", "c.js": "C\n" });
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    // A milestone added on disk after the window loaded the plan: the gate scan runs it.
    edit(dir, (p) => { p.milestones.push({ id: "M2", goal: "write c", gate: "node factory/acceptance/m2.test.mjs" }); p.humanGates = ["It prints C"]; });
    await win.msg({ type: "scan" });
    assert.deepEqual(events(dir, "gate").map((e) => [e.milestone, e.pass]), [["M1", true], ["M2", true]]);
    await win.msg({ type: "gate", id: "M2" });
    assert.equal(win.pushed().at(-1).gate.id, "M2");
    await win.msg({ type: "try-check", index: 0, ok: true });
    assert.deepEqual(events(dir, "human-check").map((e) => e.text), ["It prints C"]);

    write(dir, { "factory/plan.json": "{ not json" });
    await win.msg({ type: "approve" });
    assert.deepEqual([win.pushed().at(-1).done, win.state().hasPlan], [true, false]);
    assert.deepEqual(events(dir, "approved"), [], "nothing is approved when the plan cannot be read");
  } finally { win.close(); }
});

test("#123: the Limits form writes the plan through the harness, and the change is approved as a new revision", async () => {
  const dir = makeProject(plan({ budget: { minutes: 10, tokens: 80000, turns: 50, maxOverruns: 2 }, cap: { runTokens: 300000 } }), { "a.js": "A\n", "b.js": "B\n" });
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    await win.msg({ type: "approve" });
    const before = read(dir, "factory/approvals.json");
    await win.msg({ type: "limits-set", cap: 1000000, tokens: 450000, minutes: "", turns: 60 });
    const p = JSON.parse(read(dir, "factory/plan.json"));
    assert.deepEqual([p.cap.runTokens, p.budget], [1000000, { minutes: 10, tokens: 450000, turns: 60, maxOverruns: 2 }], "only the numbers that were sent change");
    assert.deepEqual(events(dir, "limits").map((e) => [e.by, e.before, e.after, e.needsApproval]),
      [["human", { cap: 300000, tokens: 80000, minutes: 10, turns: 50, runMinutes: 120 }, { cap: 1000000, tokens: 450000, minutes: 10, turns: 60, runMinutes: 120 }, true]]);
    assert.equal(read(dir, "factory/approvals.json"), before, "saving the limits does not approve them");
    assert.equal(lastNote(f), "factory: the limits are saved in factory/plan.json. The plan now differs from what you approved: approve it as a new revision (Approval tab, or /factory approve), then Run");
    assert.deepEqual([win.state().approvals.ok, win.state().approvals.problems], [false, ["factory/plan.json: changed after approval"]]);

    // The approval view shows the change as a diff, and a run waits for the approval.
    await win.msg({ type: "approval" });
    assert.match(win.pushed().at(-1).approval.text, /-\s+"tokens": 80000,\n-\s+"turns": 50,\n\+\s+"tokens": 450000,\n\+\s+"turns": 60,/);
    await win.msg({ type: "run" });
    assert.equal(lastNote(f), "factory: cannot run. approvals: factory/plan.json: changed after approval");
    await win.msg({ type: "approve" });
    assert.deepEqual([win.state().revision, win.state().approvals.ok], [2, true]);
    await win.msg({ type: "run" });
    assert.equal(lastNote(f), "factory: all 1 gates are green");
    assert.deepEqual([win.state().spent.cap, win.state().spent.msCap], [1000000, 450000]);

    // The same numbers again change nothing; numbers that make no sense are left out; no cap is a choice.
    await win.msg({ type: "limits-set", cap: 1000000, tokens: 450000, minutes: 10, turns: 60 });
    await win.msg({ type: "limits-set", cap: "many", tokens: null, minutes: undefined, turns: "" });
    assert.equal(events(dir, "limits").length, 1);
    assert.equal(win.state().approvals.ok, true);
    await win.msg({ type: "limits-set", cap: 99_000_000, tokens: 5, minutes: 9999, turns: 0 });
    const q = JSON.parse(read(dir, "factory/plan.json"));
    assert.deepEqual([q.cap, q.budget], [{ runTokens: 20_000_000 }, { minutes: 600, tokens: 1000, turns: 1, maxOverruns: 2 }], "each number is kept inside its range");

    // The model has no way to it: the harness registers two tools, and neither changes the plan.
    assert.deepEqual([...f.tools.keys()].sort(), ["ask_human", "check"]);
    await win.msg({ type: "approve" });
    const blocked = await f.emit("tool_call", { toolName: "write", input: { path: "factory/plan.json", content: "{}" } }, f.ctx(dir));
    assert.match(blocked[0].reason, /^factory\/plan\.json is locked \(approved by the human\)/);
  } finally { win.close(); }
});

test("#123: the limits cannot be changed during a run, and a plan in planning takes them without an approval to renew", async () => {
  const dir = makeProject(plan());
  useFakeWorker([{ match: "^Step M1/", sleepMs: 1500, text: "DONE" }], dir);
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    // Not approved yet: the numbers are written, and there is nothing to approve again.
    await win.msg({ type: "limits-set", tokens: 20000 });
    assert.equal(JSON.parse(read(dir, "factory/plan.json")).budget.tokens, 20000);
    assert.deepEqual(events(dir, "limits").map((e) => e.needsApproval), [undefined]);
    // A plan needs a cap: taking it away would make the plan invalid, so it is refused and the file stays as it was.
    const raw = read(dir, "factory/plan.json");
    await win.msg({ type: "limits-set", cap: 0, tokens: 30000 });
    assert.equal(lastNote(f), 'factory: these limits were not saved:\n- plan.json needs "cap": { "runTokens": … } (hard limit for a whole run)');
    assert.equal(read(dir, "factory/plan.json"), raw);

    await win.msg({ type: "approve" });
    const running = win.msg({ type: "run" });
    await new Promise((r) => setTimeout(r, 400));
    await win.msg({ type: "limits-set", tokens: 99000 });
    assert.equal(lastNote(f), "factory: stop the run before changing its limits");
    assert.equal(JSON.parse(read(dir, "factory/plan.json")).budget.tokens, 20000);
    const before = f.aborted();
    await win.msg({ type: "stop" }); await running;
    assert.equal(f.aborted(), before + 1, "#127: the window's Stop interrupts the main session's turn too");
  } finally { win.close(); }
});
