// What belongs to one approval stays with it (#94, #107): the evidence of a milestone, the names of its commits, and the
// budget of the last milestone, which the final checker spends from too (#92).
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { write } from "../helpers.ts";
import { events, loadHarness, run, useFakeWorker } from "./fake-pi.ts";

const workersOk = [
  { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
  { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
];
const review = { id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: true };

test("#94: a second approval puts the first one's evidence away, and names its commits with the revision", async () => {
  const dir = makeProject(plan({ pipeline: [review] }));
  useFakeWorker([...workersOk, { match: "^You are the reviewer", text: "NOTE: seen under the first approval" }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "delivered").length, 1);
  assert.match(readFileSync(join(dir, "factory/evidence/M1/review.txt"), "utf8"), /seen under the first approval/);
  assert.equal(events(dir, "evidence-archived").length, 0, "a first approval has nothing to put away");

  // The same plan is approved again (a new revision; a new task with a milestone M1 is the same case). What planning left stays.
  write(dir, { "factory/evidence/planning/import.txt": "kept" });
  useFakeWorker([{ match: "^You are the reviewer", text: "NOTE: seen under the second approval" }], dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  const put = events(dir, "evidence-archived");
  assert.deepEqual(put.map((e) => e.of), [["M1"]]);
  assert.match(put[0].to, /^factory\/\.archive\/[^/]+\/evidence$/);
  assert.equal(existsSync(join(dir, "factory/evidence/M1")), false, "the new revision's M1 starts without the old M1's reports");
  assert.match(readFileSync(join(dir, put[0].to, "M1/review.txt"), "utf8"), /seen under the first approval/, "nothing is deleted");
  assert.deepEqual(readdirSync(join(dir, "factory/evidence")), ["planning"]);

  await f.factory("run", f.ctx(dir));
  assert.equal(events(dir, "delivered").length, 2, "the gate is green already: delivered again, under the new approval");
  const again = readFileSync(join(dir, "factory/evidence/M1/review.txt"), "utf8");
  assert.match(again, /seen under the second approval/); assert.doesNotMatch(again, /first approval/);
  const log = (await run("git", ["log", "--format=%s", "factory/demo-app"], { cwd: dir })).stdout.split("\n");
  assert.ok(log.includes("M1: write a and b"), "the first approval's commits keep their plain names");
  assert.ok(log.includes("r2 M1: write a and b"), "the second approval's are told apart");
  assert.equal(log.filter((l) => /^(r\d+ )?M1: write a and b$/.test(l)).length, 2);
});

test("#92: the final checker spends from the last milestone's budget, and an overrun is on record", async () => {
  const dir = makeProject(plan({ checker: true, budget: { minutes: 10, tokens: 1000, turns: 50, maxOverruns: 2 } }));
  useFakeWorker([...workersOk, { match: "^You are the checker", text: "OK: R1", tokens: 2000 }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const b = events(dir, "budget");
  assert.deepEqual(b.map((e) => [e.milestone, e.by, e.overrun, e.budget]), [["M1", "sessions", 1, 1000]]);
  assert.ok(b[0].tokens >= 2000 + 2 * 50, "the two workers and the checker together");
  assert.equal(events(dir, "checker").length, 1);
  assert.match(f.notes.at(-1)!.text, /all 1 gates are green/, "a finished run is not held up by it");
});
