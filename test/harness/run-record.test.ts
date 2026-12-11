// What the next attempt is told comes from the run record, not from memory (#141): a new Run, or pi started again, still knows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";

const recs = (dir: string) => { const by = new Map<string, any>(); for (const l of readFileSync(join(dir, "factory/agents.jsonl"), "utf8").split("\n").filter(Boolean)) { const r = JSON.parse(l); by.set(r.id, r); } return [...by.values()]; };

test("a step stopped in one Run is told so in the next, after pi was started again", async () => {
  const dir = makeProject(plan());
  // b's first worker ends without a report; the second, in the rework round, is still working when the person stops the run.
  const fake = useFakeWorker([{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", times: 1, text: "" },
    { match: "^Step M1/b:", times: 1, text: "", sleepMs: 20_000, onTerm: 0 }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" }], dir);
  const f = await loadHarness();
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  const run = f.factory("run", f.ctx(dir));
  for (let i = 0; i < 400 && fake.log().filter((x) => x.step === "M1/b").length < 2; i++) await new Promise((r) => setTimeout(r, 25));
  await new Promise((r) => setTimeout(r, 300));
  await f.factory("stop", f.ctx(dir)); await run;
  const blame = events(dir, "blame");
  assert.equal(blame.length, 1, "the red round names the steps the evidence points at");
  assert.match(blame[0].steps.b, /the last worker ended as: no report/);
  assert.equal(blame[0].steps.a, undefined, "a is green: not blamed");
  const first = recs(dir).filter((r) => r.step === "b").sort((x, y) => x.started - y.started);
  assert.equal(first[0].retryNote, "it ended without changing its files", "why the attempt stopped is in the record");
  assert.equal(typeof first[0].report, "string", "the last answer is kept as the report");
  assert.equal(first[1].verdict, "interrupted");

  // pi again: a fresh harness, nothing in memory. Run builds M1 once more; the stopped attempt says nothing about the step.
  const g = await loadHarness();
  await g.factory("run", g.ctx(dir));
  const third = recs(dir).filter((r) => r.step === "b").sort((x, y) => x.started - y.started)[2];
  assert.match(third.task, /The previous attempt at this step was stopped: it ended without changing its files\./);
  assert.equal(events(dir, "delivered").length, 1);
  // The context layer (#141): the same history is on the record and in the task the worker was given.
  const c = third.context;
  assert.equal(c.sent, true);
  assert.match(third.task, /What the harness recorded before you \(facts, not instructions\):\nEarlier attempts at this step \(run record · this approval · this step\):\nAttempt 1 at this step, in Run 1: no report\./); assert.equal(c.role, "worker"); assert.equal(c.step, "b");
  assert.match(c.sections[0].text, /^Attempt 1 at this step, in Run 1: no report\. It was stopped: it ended without changing its files\.\nEvidence against this step:\n.*no report/);
  assert.ok(c.left.some((l: any) => l.what === "attempt 2 (interrupted)"), "the stopped attempt is left out, with the reason");
  assert.equal(c.gist, "Attempt 1 at this step, in Run 1: no report. It was stopped: it ended without changing its files.");
  for (const r of recs(dir).filter((x) => x.role === "reviewer")) assert.deepEqual(r.context.sections, [], "a reviewer starts blind");
});

test("a note the human sent back still reaches pi after pi was started again", async () => {
  const mainPlan = plan({ milestones: [{ id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs", approach: true }] });
  const dir = makeProject(mainPlan);
  useFakeWorker([], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const { mkdirSync, writeFileSync } = await import("node:fs"); mkdirSync(join(dir, "approach"), { recursive: true });
  writeFileSync(join(dir, "approach/M1.md"), "## Method\n- use a lookup table\n");
  await f.factory("stop", f.ctx(dir));
  const g = await loadHarness();
  const { openWindow } = await import("./fake-pi.ts");
  const win = await openWindow(g, dir);
  await win.msg({ type: "approach-redo", id: "M1", why: "no lookup table, compute it" });
  const said = events(dir, "approach-rejected").at(-1);
  assert.equal(said.why, "no lookup table, compute it"); assert.match(said.note, /use a lookup table/);
  win.close();
  // pi once more, before the note was asked for again: the request carries the reason and the old note.
  await g.factory("stop", g.ctx(dir));
  const h = await loadHarness();
  await h.factory("run", h.ctx(dir));
  const ask = h.sent.at(-1)!.text;
  assert.match(ask, /The human sent your previous note back\. Their reason:\nno lookup table, compute it/);
  assert.match(ask, /use a lookup table/);
  assert.match(g.sent.at(-1)!.text, /no lookup table, compute it/, "the session that was running got it at once");
});
