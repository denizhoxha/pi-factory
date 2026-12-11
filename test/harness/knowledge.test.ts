// Knowledge (#141 step 4): what the project decided reaches the agents that build and judge it; lessons enter only through a person.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { makeProject, plan } from "./setup.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";
import { readRecs } from "../../build.ts";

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
