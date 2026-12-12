import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";

// Milestones without steps are built by the main pi session; the test plays that session by writing files and emitting pi's events.
const mainPlan = (over: any = {}) => plan({ milestones: [
  { id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs" },
  { id: "M2", goal: "write c", gate: "node factory/acceptance/m2.test.mjs" }], ...over });
const settle = async (f: any, dir: string) => (await f.emit("agent_before_settle", { entries: [] }, f.ctx(dir)))[0];
const turn = (f: any, dir: string, output: number, c = f.ctx(dir)) => f.emit("turn_end", { message: { usage: { input: 1, output } } }, c);

test("the main session builds milestone by milestone; a red gate goes back to it; green moves on", async () => {
  const dir = makeProject(mainPlan());
  useFakeWorker([], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.match(f.sent[0].text, /^Milestone M1 of 2: write a and b\nThe spec is factory\/CONTRACT\.md\. The gate is `node factory\/acceptance\/m1\.test\.mjs` and it is red now:/);
  assert.match(f.sent[0].text, /Commands \(call them with the `check` tool instead of writing scripts\): gate, lint, gates, failing/);
  await f.emit("agent_start", {}, f.ctx(dir));
  await turn(f, dir, 10);
  writeFileSync(join(dir, "a.js"), "A\n");
  const red = await settle(f, dir);
  assert.equal(red.continue, true);
  assert.match(red.entries[0].content, /^❌ The M1 gate is still red \(attempt 1\/2\)\. Output:\n```\nPASS\nFAIL b\.js/);
  writeFileSync(join(dir, "b.js"), "B\n");
  const green = await settle(f, dir);
  assert.match(green.entries[0].content, /^✅ M1 is green\.\n\nMilestone M2 of 2: write c/);
  writeFileSync(join(dir, "c.js"), "C\n");
  const done = await settle(f, dir);
  assert.match(done.entries[0].content, /All gates are green/);
  assert.deepEqual(events(dir, "delivered").map((e) => e.milestone), ["M1", "M2"]);
  assert.match(f.notes.at(-1)!.text, /all 2 gates are green/);
  const recs = (await import("../../src/view/build.ts")).readRecs(dir).filter((r) => r.role === "main");
  assert.equal(recs.find((r) => r.milestone === "M1")!.tokensOut, 10);
});

test("a gate that stays red after maxAttempts stops the run", async () => {
  const dir = makeProject(mainPlan({ maxAttempts: 1 }));
  useFakeWorker([], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(await settle(f, dir), undefined);
  assert.match(f.notes.at(-1)!.text, /M1 is still red after 1 attempts, so it needs the human/);
  assert.equal(await settle(f, dir), undefined, "no run, nothing to do");
});

test("the budget: a red gate when it runs out steers the model, then stops the run", async () => {
  const dir = makeProject(mainPlan({ budget: { minutes: 60, tokens: 100000, turns: 2, maxOverruns: 2 } }));
  useFakeWorker([], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  await turn(f, dir, 5); await turn(f, dir, 5);
  assert.equal(events(dir, "budget").length, 1);
  assert.match(f.messages[0].msg.content, /^⏱ Budget check for M1: 0 min and the gate is still red\./);
  writeFileSync(join(dir, "a.js"), "A\n"); writeFileSync(join(dir, "b.js"), "B\n");
  await turn(f, dir, 5); await turn(f, dir, 5);
  assert.equal(events(dir, "budget").at(-1).pass, true, "green at the budget check: the settle handler moves on");
  writeFileSync(join(dir, "b.js"), "x\n");
  await turn(f, dir, 5); await turn(f, dir, 5);
  assert.match(f.notes.at(-1)!.text, /M1 used its budget 3 times and is still red/);
  assert.equal(f.aborted(), 1);
});

test("the token cap stops the main session", async () => {
  const dir = makeProject(mainPlan({ cap: { runTokens: 100 } }));
  useFakeWorker([], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  await turn(f, dir, 60); await turn(f, dir, 60);
  assert.equal(events(dir, "cap").length, 1);
  assert.match(f.notes.at(-1)!.text, /reached its cap of 100 output tokens/);
  assert.equal(f.aborted(), 1);
});

test("an approved file that changes during the run stops it", async () => {
  const dir = makeProject(mainPlan());
  useFakeWorker([], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  writeFileSync(join(dir, "factory/acceptance/m1.test.mjs"), "process.exit(0)");
  await settle(f, dir);
  assert.equal(events(dir, "lock-violation").length, 1);
  assert.match(f.notes.at(-1)!.text, /approved files changed, stopping for the human: factory\/acceptance\/m1\.test\.mjs: changed after approval/);
  await f.factory("run", f.ctx(dir));
  assert.match(f.notes.at(-1)!.text, /cannot run\. approvals: factory\/acceptance\/m1\.test\.mjs: changed after approval/);
});

test("an approach note: written, checked for shape, then the human approves it before any code", async () => {
  const dir = makeProject(mainPlan({ milestones: [{ id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs", approach: true }] }));
  useFakeWorker([], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.match(f.sent[0].text, /approach\/M1\.md/);
  writeFileSync(join(dir, "approach.md"), "");
  const { mkdirSync } = await import("node:fs"); mkdirSync(join(dir, "approach"));
  writeFileSync(join(dir, "approach/M1.md"), "## Method\nprose only\n");
  const back = await settle(f, dir);
  assert.match(back.entries[0].content, /^approach\/M1\.md is not in the required form yet/);
  const note = ["Method", "Contract", "Data", "Cost", "Risks", "Fallback"].map((h) => `## ${h}\n- ${h === "Cost" ? "Estimated: small" : "short"}`).join("\n");
  writeFileSync(join(dir, "approach/M1.md"), note);
  await settle(f, dir);
  assert.match(f.notes.at(-1)!.text, /M1: the approach note is ready\. Approve it in the window/);
  writeFileSync(join(dir, "a.js"), "A\n"); writeFileSync(join(dir, "b.js"), "B\n");
  await f.factory("approve-approach M1", f.ctx(dir));
  assert.equal(events(dir, "approach-approved").length, 1);
  assert.equal(events(dir, "delivered").length, 1, "the gate was already green: delivered without a model call");
});

test("status, stop and the commands a human types", async () => {
  const dir = makeProject(mainPlan());
  useFakeWorker([], dir);
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.factory("status", c);
  assert.match(f.notes.at(-1)!.text, /^approvals: not approved yet: run \/factory approve\n❌ M1 write a and b\n❌ M2 write c$/);
  await f.factory("approve", c);
  assert.match(f.notes.at(-1)!.text, /approval needs a human at the keyboard/);
  await f.factory("approve", f.ctx(dir, { hasUI: true, ui: { ...c.ui, confirm: async () => false } }));
  assert.match(f.notes.at(-1)!.text, /factory: not approved/);
  await approveAndRun(f, dir);
  await f.factory("run", c);
  assert.match(f.notes.at(-1)!.text, /a run is already active/);
  await f.factory("approve-approach M1", c);
  assert.match(f.notes.at(-1)!.text, /stop the run first/);
  await f.factory("stop", c);
  assert.match(f.notes.at(-1)!.text, /factory: stopped by the human/);
  assert.equal(events(dir, "stop").at(-1).kind, "you stopped it", "#127: the stop carries its kind");
  assert.equal(f.aborted(), 1, "#127: Stop interrupts the main session's turn, as the cap and the budget do");
  await f.factory("validate", c);
  assert.match(f.notes.at(-1)!.text, /plan\.json: no fault/);
  await f.factory("flow", c);
  assert.match(f.notes.at(-1)!.text, /^RUN  cap: 100000 output tokens/);
  await f.factory("nonsense", c);
  assert.match(f.notes.at(-1)!.text, /^factory: unknown command "nonsense"\. Use new \[--flow <id@version>\] .*\| restart \| .*\| where <session id>$/);
  await f.factory("db", c);
  assert.match(f.notes.at(-1)!.text, /store .*metrics\.db/);
  await f.factory("db rebuild", c);
  assert.match(f.notes.at(-1)!.text, /rebuilt from this project's logs/);
  await f.factory("where nope", c);
  assert.match(f.notes.at(-1)!.text, /no session starts with "nope"/);
  await f.factory("where main", c);
  assert.match(f.notes.at(-1)!.text, /main-1-M1 /);
  const empty = makeProject(); writeFileSync(join(empty, "factory/plan.json"), "{ broken");
  await f.factory("status", f.ctx(empty));
  assert.match(f.notes.at(-1)!.text, /no factory\/plan\.json here yet/);
  await f.factory("flow", f.ctx(empty));
  assert.match(f.notes.at(-1)!.text, /no plan yet/);
});

test("the check tool runs a named project command; ask_human answers without a window", async () => {
  const dir = makeProject(mainPlan({ commands: { ...plan().commands, hello: { run: "echo hi '{args}'", description: "say hi" } } }));
  useFakeWorker([], dir);
  const f = await loadHarness();
  const c = f.ctx(dir);
  const check = f.tools.get("check");
  const r = await check.execute("1", { name: "hello", args: "it's me" }, null, null, c);
  assert.equal(r.content[0].text, "exit 0\nhi it's me"); assert.equal(r.details.code, 0);
  assert.match((await check.execute("2", { name: "list" }, null, null, c)).content[0].text, /^lint: Lint every source file\n/);
  assert.match((await check.execute("3", { name: "zzz" }, null, null, c)).content[0].text, /^Unknown command "zzz"\. Available:/);
  const ask = f.tools.get("ask_human");
  assert.ok(ask.parameters.required.includes("recommended"), "#166: a question always names its recommended answer");
  const noUi = await ask.execute("q", { question: "Which?", options: [{ label: "A" }], recommended: "A" }, null, null, c);
  assert.equal(noUi.details.answer, "No human is available. Go with your recommendation: A, and record it as an assumption.");
  const ui = await ask.execute("q", { question: "Which?", options: [{ label: "B" }] }, null, null, f.ctx(dir, { hasUI: true }));
  assert.equal(ui.details.answer, "B");
  assert.equal(events(dir, "answer").length, 2);
});
