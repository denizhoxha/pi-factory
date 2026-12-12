// Knowledge (#141 step 4): what the project decided reaches the agents that build and judge it; lessons enter only through a person.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { makeProject, plan } from "./setup.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";
import { readRecs } from "../../src/view/build.ts";

test("workers and reviewers get the project's knowledge, the checker does not; a proposal is added from the window, and the change shows", async () => {
  const review = { id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: true, fixCycles: 1 };
  const dir = makeProject(plan({ pipeline: [review], checker: true }), {
    "factory/knowledge/style.md": "# Style\nEvery file ends with a newline.\n",
    "factory/IMPROVEMENTS.md": "# Improvements\n\n1. **AGENTS.md line**: the gate is node factory/acceptance/m1.test.mjs\n   - saving: 2 turns\n",
  });
  useFakeWorker([{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
    { match: "^You are the reviewer", text: "VERDICT: no findings" }, { match: "^You are the checker", text: "OK: R1" }], dir);
  const f = await loadHarness();
  const win = await openWindow(f, dir);
  await win.msg({ type: "approve" });
  const approved = events(dir, "approved").at(-1);
  assert.match(approved.knowledge, /^[0-9a-f]{12}$/, "the approval records the knowledge version");
  assert.equal(win.state().knowledge.changed, false);
  assert.deepEqual(win.state().knowledge.items.map((i: any) => [i.title, i.kind]), [["Style", "yours"]]);

  await win.msg({ type: "run" });
  const recs = readRecs(dir);
  const worker = recs.find((r) => r.role === "worker")!;
  assert.match(worker.task!, /What this project has decided \(knowledge · 1 item · version [0-9a-f]{12}\)\. Follow it:\nStyle:\n# Style\nEvery file ends with a newline\./);
  assert.equal(worker.context!.knowledge, approved.knowledge, "the session records the version it saw");
  // The plan's commands are named in a worker's task, so a code search command (Semble, #141 step 6) can be used through `check`.
  assert.match(worker.task!, /\nProject commands \(run them with the `check` tool instead of writing scripts\): [^\n]*\blint\b/);
  const reviewer = recs.find((r) => r.role === "reviewer")!;
  assert.match(reviewer.task!, /What this project has decided[\s\S]*Every file ends with a newline\./, "a reviewer judges against it too");
  assert.equal(reviewer.task!.includes("What the harness recorded before you"), false, "but gets no history");
  const checker = recs.find((r) => r.role === "checker")!;
  assert.equal(checker.task!.includes("Every file ends with a newline"), false);
  assert.equal(checker.context!.left.some((l) => l.why === "the policy gives a checker no knowledge"), true);

  // The bundle-less project has one proposal; the person adds it from the window.
  assert.deepEqual(win.state().knowledge.proposals, [{ n: 1, title: "AGENTS.md line: the gate is node factory/acceptance/m1.test.mjs", added: false }]);
  await win.msg({ type: "knowledge-add", n: 1 });
  assert.match(f.notes.at(-1)!.text, /proposal 1 is in factory\/knowledge\/lessons\.md now/);
  assert.match(readFileSync(join(dir, "factory/knowledge/lessons.md"), "utf8"), /## AGENTS.md line: the gate is node factory\/acceptance\/m1\.test\.mjs \(\d{4}-\d\d-\d\d\)\n- saving: 2 turns/);
  assert.equal(events(dir, "knowledge-added").length, 1);
  const K = win.state().knowledge;
  assert.equal(K.changed, true, "the knowledge changed since the approval, and no new approval is asked");
  assert.deepEqual(K.items.map((i: any) => i.kind), ["yours", "lesson"]);
  assert.equal(K.proposals[0].added, true);
  await win.msg({ type: "knowledge-add", n: 1 });
  assert.equal(f.notes.at(-1)!.text, "factory: proposal 1 is in the lessons already");
  await win.msg({ type: "doc", path: "knowledge:factory/knowledge/style.md" });
  assert.equal(win.pushed().at(-1).doc.text, "# Style\nEvery file ends with a newline.");
  await win.msg({ type: "doc", path: "knowledge:nothing" });
  assert.equal(win.pushed().at(-1).doc.text, "(no such knowledge)");
  win.close();
});

test("the plan's context policy: a narrower worker is told less; a reviewer with history is refused at approval", async () => {
  const dir = makeProject(plan({ context: { worker: { attempts: 1 }, reviewer: { attempts: 2 } } }));
  useFakeWorker([], dir);
  const f = await loadHarness();
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  assert.match(f.notes.at(-1)!.text, /^factory: cannot approve, the plan's context policy is refused:\n- context\.reviewer\.attempts is refused: a reviewer looks with fresh eyes/);
  assert.equal(events(dir, "approved").length, 0); assert.equal(events(dir, "context-refused").length, 1);

  // Without the reviewer line the plan is approved, and the Approval tab lists what differs from the default.
  const ok = makeProject(plan({ context: { worker: { attempts: 1 } } }));
  useFakeWorker([{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", times: 2, write: { "b.js": "wrong\n" }, text: "DONE: first" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" }], ok);
  const g = await loadHarness(); const win = await openWindow(g, ok);
  await win.msg({ type: "approve" });
  assert.deepEqual(win.state().contextPolicy, [{ role: "worker", key: "attempts", from: 2, to: 1 }]);
  await win.msg({ type: "run" });
  const b = readRecs(ok).filter((r) => r.step === "b").sort((x, y) => x.started - y.started);
  assert.equal(b.length, 3);
  assert.deepEqual(b[2].context!.left.map((l) => l.why), ["older than the last 1 the policy gives a worker"], "the plan's narrower policy is the one in force");
  assert.match(b[2].context!.sections[0].text, /^Attempt 2 at this step, in Run 1/);
  win.close();
});
