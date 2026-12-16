// #216: nothing runs for hours unnoticed. The harness's clock reads the time limits every few moments, whatever a model does.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";

// The clock ticks fast here, and a gate may run for 1.5 s. Both are read when the harness loads.
process.env.PI_FACTORY_BEAT_MS = "40";
process.env.PI_FACTORY_GATE_MS = "1500";
process.env.PI_FACTORY_SESSION_BEAT_MS = "60";

const lastNote = (f: any) => f.notes.at(-1)!.text;
const until = async (ok: () => boolean, ms = 8000) => { const t = Date.now(); while (!ok() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 25)); return ok(); };
const hold = (dir: string) => join(dir, "..", `hold-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const OK = [{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" }];

test("a run stops at its time cap while a worker is still working, says where the time went, and Run goes on", async () => {
  const dir = makeProject(plan({ cap: { runTokens: 100000, runMinutes: 0.03 } }));
  const h = hold(dir);
  useFakeWorker([OK[0], { ...OK[1], waitFor: h, onTerm: 0 }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  const run = approveAndRun(f, dir);
  assert.ok(await until(() => events(dir, "stop").length > 0), "the clock stopped the run");
  await run;
  const stop = events(dir, "stop").at(-1);
  assert.equal(stop.kind, "time cap");
  assert.match(stop.reason, /^the run worked for 2 s, its time cap, so it needs the human\. Where the time went: .*worker M1\/b \d+ s \(still working\)/);
  assert.match(stop.reason, /Run goes on for another 2 s; \/factory limits runMinutes=<n> changes the cap$/);
  assert.deepEqual(events(dir, "time-cap").map((e) => e.minutes), [0.03]);
  assert.equal(events(dir, "delivered").length, 0);
  // the limit is shown and set like the others; the plan then needs a new approval
  await f.factory("limits", c);
  assert.match(lastNote(f), /^factory: limits: cap 100000 output tokens for this revision; a run stops after 0\.03 minutes; per milestone/);
  await f.factory("limits runMinutes=30", c);
  assert.match(lastNote(f), /the limits are saved in factory\/plan\.json/);
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/plan.json"), "utf8")).cap.runMinutes, 30);
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/plan.json"), "utf8")).cap.runTokens, 100000, "the token cap stays");
  writeFileSync(h, "");
  await f.factory("approve", f.ctx(dir, { hasUI: true })); await f.factory("run", c);
  assert.equal(events(dir, "delivered").length, 1, "under the larger cap the run finished");
});

test("the plan check refuses a time cap that is not a number, and the window shows the cap", async () => {
  const dir = makeProject(plan({ cap: { runTokens: 100000, runMinutes: "long" } }));
  useFakeWorker(OK, dir);
  const f = await loadHarness();
  const w = await openWindow(f, dir);
  assert.equal(w.state().spent.runMinutes, 120, "a bad value falls back to the default until the plan is fixed");
  w.close();
  const { validatePlan } = await import("../../src/planning/planning.ts");
  assert.ok(validatePlan(dir).some((x: string) => /"cap\.runMinutes" must be a number of minutes/.test(x)));
});

test("a gate that outlives its limit is not a red test: the output says it was stopped at the limit", { timeout: 60_000 }, async () => {
  const p = plan({ maxAttempts: 1 }); (p.milestones[0] as any).gate = "node -e \"console.log('FAIL slow'); setTimeout(() => {}, 20000)\"";
  const dir = makeProject(p);
  useFakeWorker(OK, dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.ok(events(dir, "late").some((e) => e.what === "gate" && e.milestone === "M1" && e.limitMs === 1500));
  const gates = events(dir).filter((e) => /gate/.test(e.event) && typeof e.out === "string");
  assert.ok(gates.some((e) => /did not finish within 2 s and was stopped at that limit/.test(e.out)), JSON.stringify(gates.slice(-2)));
});

test("the main session that goes silent in its turn is interrupted, with what it did last; a question that waits is not silence", async () => {
  const dir = makeProject();
  useFakeWorker(OK, dir);
  writeFileSync(join(dir, "factory/settings.json"), JSON.stringify({ stall: { mainMinutes: 0.005 } }));
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("status", c);   // the harness knows the project
  await f.emit("tool_execution_start", { toolName: "bash", args: { command: "npm test" } }, c);
  await f.emit("agent_start", {}, c);
  assert.ok(await until(() => events(dir, "main-stalled").length > 0), "the silence was noticed");
  assert.equal(f.aborted(), 1, "the turn was interrupted");
  assert.match(lastNote(f), /^factory: pi's own session gave no sign of life for \d+ s, so its turn was interrupted\. The last thing it did: bash npm test\./);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(events(dir, "main-stalled").length, 1, "said once for one silence");
  // a sign of life starts the watch again
  await f.emit("tool_execution_start", { toolName: "read", args: { path: "a.js" } }, c);
  assert.ok(await until(() => events(dir, "main-stalled").length === 2));
  // turned off in the settings
  await f.emit("agent_settled", {}, c);
  writeFileSync(join(dir, "factory/settings.json"), JSON.stringify({ stall: false }));
  await f.emit("agent_start", {}, c);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(events(dir, "main-stalled").length, 2);
});

test("autopilot's hours are read while a run goes on: the run is stopped and autopilot gives up with where the time went", { timeout: 60_000 }, async () => {
  const dir = makeProject();
  const h = hold(dir);
  useFakeWorker([{ ...OK[0], waitFor: h, onTerm: 0 }, OK[1]], dir);
  writeFileSync(join(dir, "factory/settings.json"), JSON.stringify({ autopilot: { hours: 0.0002 } }));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.factory("autopilot on", c);
  assert.ok(await until(() => events(dir, "autopilot-gave-up").length > 0, 15_000), JSON.stringify(events(dir).slice(-5)));
  assert.match(events(dir, "autopilot-gave-up").at(-1).why, /^it ran for more than 0\.0002 hours, its limit \(autopilot\.hours\)\. Where the time went: /);
  assert.ok(await until(() => events(dir, "stop").some((e) => e.kind === "time cap")));
  assert.match(events(dir, "stop").at(-1).reason, /^autopilot it ran for more than 0\.0002 hours/);
  writeFileSync(h, "");
});

test("on autopilot in planning, a silent main session is told to go on twice, then autopilot gives up and says why", { timeout: 60_000 }, async () => {
  const { project } = await import("../helpers.ts");
  const dir = project({ "factory/settings.json": JSON.stringify({ stall: { mainMinutes: 0.004 } }) });
  useFakeWorker([], dir);
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  process.env.PI_FACTORY_NO_WINDOW = "1";   // a headless run: no Factory window is opened
  try { await f.factory("new --autopilot a greeting module", c); } finally { delete process.env.PI_FACTORY_NO_WINDOW; }
  for (let i = 1; i <= 3; i++) {
    await f.emit("agent_start", {}, c);   // pi's turn begins, and then nothing comes
    assert.ok(await until(() => events(dir, "main-stalled").length === i), `silence ${i} was noticed`);
    await f.emit("agent_settled", { aborted: true }, c);
    if (i < 3) assert.ok(await until(() => f.sent.filter((x: any) => /^Your last turn was interrupted because nothing came from you for a long time\. Go on where you stopped\.$/.test(x.text)).length === i, 5000), `told to go on, time ${i}`);
  }
  assert.ok(await until(() => events(dir, "autopilot-gave-up").length === 1));
  assert.match(events(dir, "autopilot-gave-up")[0].why, /^pi's own session went silent 3 times in one stage: pi's own session gave no sign of life for \d+ s \(planning, stage \w+\)/);
  assert.deepEqual(events(dir, "autopilot").filter((e) => e.point === "main session silent").map((e) => e.choice), ["tell pi to go on", "tell pi to go on"]);
});

test("#264 a session the factory started says in the log that it is at work, and stops saying so when it has ended", async () => {
  const dir = makeProject(plan());
  const h = hold(dir);
  useFakeWorker([{ ...OK[0], waitFor: h }, OK[1]], dir);
  const f = await loadHarness();
  const run = approveAndRun(f, dir);
  // The held worker is M1/a. M1/b runs beside it and, on a loaded machine, can write a line of its own before it ends.
  const ofA = () => events(dir, "session-running").find((e) => e.label === "M1/a");
  assert.ok(await until(() => !!ofA()), "the log has a sign of life while the worker works");
  const first = ofA()!;
  assert.deepEqual([first.role, first.label, first.milestone, typeof first.session, typeof first.seconds, typeof first.tokensOut], ["worker", "M1/a", "M1", "string", "number", "number"]);
  writeFileSync(h, ""); await run;
  assert.equal(events(dir, "delivered").length, 1);
  const n = events(dir, "session-running").length;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(events(dir, "session-running").length, n, "no line after the sessions ended");
});
