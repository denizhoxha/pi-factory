// Time limits that hold whatever a model does (#216): the pure part, read by the harness's clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ANNOUNCE_MS, BEAT_MS, MAIN_STALL_MINUTES, RUN_MINUTES, sessionBeat, withBeat, lateNote, mainStallText, runMinutes, runMinutesFaults, stallLimits, timeCapText, timeUp, wasLate, whereTimeWent } from "../../../src/plan/clock.ts";

test("a run's time cap is the plan's number, else the default; 0 turns it off", () => {
  assert.equal(runMinutes(null), RUN_MINUTES);
  assert.equal(runMinutes({}), RUN_MINUTES);
  assert.equal(runMinutes({ cap: {} }), RUN_MINUTES);
  assert.equal(runMinutes({ cap: { runMinutes: 45 } }), 45);
  assert.equal(runMinutes({ cap: { runMinutes: 0 } }), 0);
  for (const bad of ["45", -1, NaN, Infinity, null]) assert.equal(runMinutes({ cap: { runMinutes: bad } }), RUN_MINUTES, String(bad));
});

test("the plan check refuses a time cap that is not a number of minutes", () => {
  assert.deepEqual(runMinutesFaults(null), []);
  assert.deepEqual(runMinutesFaults({ cap: {} }), []);
  for (const ok of [0, 0.5, 120, 1440]) assert.deepEqual(runMinutesFaults({ cap: { runMinutes: ok } }), [], String(ok));
  for (const bad of ["45", -1, NaN, Infinity, 1441, null]) assert.equal(runMinutesFaults({ cap: { runMinutes: bad } }).length, 1, String(bad));
  assert.match(runMinutesFaults({ cap: { runMinutes: -1 } })[0], /"cap\.runMinutes" must be a number of minutes from 0 \(no time cap\) to 1440/);
});

test("a limit is reached by the clock; no limit and no start are never reached", () => {
  const t = 1_000_000;
  assert.equal(timeUp(t, t + 60_000, 1), true);
  assert.equal(timeUp(t, t + 59_999, 1), false);
  assert.equal(timeUp(t, t + 9_999_999, 0), false);
  assert.equal(timeUp(0, t, 1), false);
});

test("the stall setting: false turns the watch off, bad values keep the default and are named", () => {
  assert.deepEqual(stallLimits(undefined), { mainMinutes: MAIN_STALL_MINUTES, faults: [] });
  assert.deepEqual(stallLimits(true), { mainMinutes: MAIN_STALL_MINUTES, faults: [] });
  assert.deepEqual(stallLimits(false), { mainMinutes: 0, faults: [] });
  assert.deepEqual(stallLimits({ mainMinutes: 30 }), { mainMinutes: 30, faults: [] });
  assert.deepEqual(stallLimits({ mainMinutes: 0 }), { mainMinutes: 0, faults: [] });
  for (const bad of ["x", 5, null, []]) assert.deepEqual(stallLimits(bad), { mainMinutes: MAIN_STALL_MINUTES, faults: ['"stall" must be false or an object with "mainMinutes"'] });
  assert.deepEqual(stallLimits({ mainMinutes: -2 }), { mainMinutes: MAIN_STALL_MINUTES, faults: ["stall.mainMinutes must be a number of 0 or more"] });
  assert.deepEqual(stallLimits({ mainMinutes: "9" }).faults, ["stall.mainMinutes must be a number of 0 or more"]);
  assert.deepEqual(stallLimits({ workers: 3, mainMinutes: 7 }), { mainMinutes: 7, faults: ["stall.workers is not a setting (use mainMinutes)"] });
});

test("where the time went: the longest sessions since the start, how each ended, and how many more", () => {
  const t = 10_000_000; const min = 60_000;
  assert.equal(whereTimeWent([], t, t + min), "no session was started in that time, so it went into gates and checks");
  assert.equal(whereTimeWent([{ started: t - 1, ended: t + min }], t, t + min), "no session was started in that time, so it went into gates and checks", "a session from before does not count");
  const recs = [
    { label: "M1/a", role: "worker", started: t, ended: t + 21 * min, verdict: "timed out" },
    { label: "review M1", role: "review", started: t + 21 * min, ended: t + 24.5 * min, verdict: "ok" },
    { label: "M2/solver", role: "worker", started: t + 25 * min },
    { started: t + 26 * min, ended: t + 27 * min },
    { role: "fixer", started: t + 27 * min, ended: t + 27.2 * min, verdict: "done" },
    { label: "checker", started: t + 28 * min, ended: t + 28 * min - 5, verdict: "ok" },
  ];
  assert.equal(whereTimeWent(recs, t, t + 60 * min),
    "worker M2/solver 35 min (still working); worker M1/a 21 min (timed out); review M1 3.5 min (ok); session 1 min (ended); 2 more sessions");
  assert.equal(whereTimeWent(recs.slice(4), t, t + 60 * min), "fixer 12 s (done); checker 0 s (ok)");
  assert.equal(whereTimeWent(recs.slice(0, 2), t, t + 60 * min, 1), "worker M1/a 21 min (timed out); 1 more session");
});

test("what the stops say", () => {
  assert.equal(timeCapText(120, "worker M1/a 21 min (timed out)"),
    "the run worked for 120 min, its time cap, so it needs the human. Where the time went: worker M1/a 21 min (timed out). Run goes on for another 120 min; /factory limits runMinutes=<n> changes the cap");
  assert.equal(mainStallText(15 * 60_000, "bash npm test", "planning, stage tests"),
    "pi's own session gave no sign of life for 15 min (planning, stage tests), so its turn was interrupted. The last thing it did: bash npm test. Nothing was lost: say \"go on\" in Chat, or check the model server first");
  assert.match(mainStallText(90_000, "", ""), /^pi's own session gave no sign of life for 1\.5 min, so its turn was interrupted\. The last thing it did: nothing yet\./);
  assert.equal(lateNote("The gate of M1 (`node t.mjs`)", 600_000),
    "The gate of M1 (`node t.mjs`) did not finish within 10 min and was stopped at that limit. A command that waits for input, a server that never exits, or a test that hangs does this");
});

test("a command was late when its runner says it was killed, or the clock does", () => {
  assert.equal(lateNote("x", 1500), "x did not finish within 2 s and was stopped at that limit. A command that waits for input, a server that never exits, or a test that hangs does this");
  assert.equal(wasLate({ killed: true }, 0, 10, 1000), true);
  assert.equal(wasLate({}, 0, 1000, 1000), true);
  assert.equal(wasLate({}, 0, 999, 1000), false);
});

// ---------- #233: a command the harness runs gives signs of life ----------
const beatRig = () => {
  const logged: any[] = []; let t = 1000; let tick = () => {}; let stopped = 0; let everyMs = 0;
  const b = { log: (event: string, data: Record<string, unknown>) => { logged.push({ event, ...data }); }, now: () => t, every: (fn: () => void, ms: number) => { tick = fn; everyMs = ms; return () => { stopped++; }; } };
  return { b, logged, pass: (ms: number) => { t += ms; }, beat: () => tick(), stopped: () => stopped, everyMs: () => everyMs };
};
test("#233 withBeat: a long command says when it starts, once a minute that it runs, and when it ends", async () => {
  const r = beatRig();
  const out = await withBeat({ what: "a check of the planning stage discovery", cmd: "python tests/runtests.py", limitMs: 30 * 60_000 }, r.b, async () => { r.pass(60_000); r.beat(); r.pass(60_000); r.beat(); r.pass(4000); return { code: 1, stdout: "x" }; });
  assert.deepEqual(out, { code: 1, stdout: "x" });
  assert.deepEqual(r.logged, [
    { event: "command", what: "a check of the planning stage discovery", cmd: "python tests/runtests.py", limitMs: 1_800_000 },
    { event: "command-running", what: "a check of the planning stage discovery", cmd: "python tests/runtests.py", seconds: 60 },
    { event: "command-running", what: "a check of the planning stage discovery", cmd: "python tests/runtests.py", seconds: 120 },
    { event: "command-done", what: "a check of the planning stage discovery", cmd: "python tests/runtests.py", code: 1, ms: 124_000 }]);
  assert.equal(r.stopped(), 1, "the timer is stopped"); assert.equal(r.everyMs(), BEAT_MS);
});
test("#233 withBeat: a quick command writes nothing; a short-limit command that runs long is logged from its first beat", async () => {
  const quick = beatRig();
  assert.equal(await withBeat({ what: "a check", cmd: "git status", limitMs: 60_000 }, quick.b, async () => "plain"), "plain");
  assert.deepEqual(quick.logged, []); assert.equal(quick.stopped(), 1);
  const slow = beatRig();
  await withBeat({ what: "a check", cmd: "x".repeat(300), limitMs: ANNOUNCE_MS - 1 }, { ...slow.b, beatMs: 500 }, async () => { slow.pass(500); slow.beat(); return null; });
  assert.deepEqual(slow.logged.map((l) => [l.event, l.cmd.length, l.seconds ?? l.code]), [["command-running", 200, 1], ["command-done", 200, undefined]]);
  assert.equal(slow.everyMs(), 500);
  const edge = beatRig();
  await withBeat({ what: "the gate of M1", cmd: "g", limitMs: ANNOUNCE_MS }, edge.b, async () => ({ code: 0 }));
  assert.deepEqual(edge.logged.map((l) => l.event), ["command", "command-done"], "five minutes is long");
});
test("#233 withBeat: a command that throws is logged as ended and the error goes on; one the log never knew of stays quiet", async () => {
  const r = beatRig();
  await assert.rejects(withBeat({ what: "the gate of M1", cmd: "g", limitMs: 600_000 }, r.b, async () => { r.pass(10); throw new Error("spawn failed"); }), /spawn failed/);
  assert.deepEqual(r.logged.at(-1), { event: "command-done", what: "the gate of M1", cmd: "g", error: "spawn failed", ms: 10 });
  assert.equal(r.stopped(), 1);
  const q = beatRig();
  await assert.rejects(withBeat({ what: "a check", cmd: "c", limitMs: 1000 }, q.b, async () => { throw "plain text"; }), /plain text/);
  assert.deepEqual(q.logged, []);
  const s = beatRig();
  await assert.rejects(withBeat({ what: "a check", cmd: "c", limitMs: 600_000 }, s.b, async () => { throw "plain text"; }));
  assert.equal(s.logged.at(-1).error, "plain text");
});
test("#233 withBeat: with the real clock and timer a quick command leaves no timer behind", async () => {
  const logged: string[] = [];
  assert.deepEqual(await withBeat({ what: "a check", cmd: "true", limitMs: 1000 }, { log: (e) => { logged.push(e); } }, async () => ({ code: 0 })), { code: 0 });
  assert.deepEqual(logged, []);
});

// ---------- #264: a session the factory started gives signs of life ----------
test("#264 sessionBeat: a session at work says so once a minute with its turns and tokens; a silent one writes nothing", () => {
  const r = beatRig(); const s = { lastEvent: 1000, turns: 0, tokensIn: 0, tokensOut: 0 };
  // The reference of sphinx-doc__sphinx-7985 worked for 15 min 3 s, and the log held nothing of it.
  const stop = sessionBeat({ session: "0eb2fcb9", role: "reference", label: "reference", stage: "tests" }, r.b, () => s);
  assert.equal(r.everyMs(), BEAT_MS);
  r.pass(60_000); r.beat();
  assert.deepEqual(r.logged, [], "nothing came from it yet");
  Object.assign(s, { lastEvent: 1000 + 61_000, turns: 3, tokensIn: 900, tokensOut: 70 }); r.pass(60_000); r.beat();
  r.pass(60_000); r.beat(); r.pass(60_000); r.beat();
  assert.deepEqual(r.logged, [{ event: "session-running", session: "0eb2fcb9", role: "reference", label: "reference", stage: "tests", seconds: 120, turns: 3, tokensIn: 900, tokensOut: 70 }], "one line for the work, none for the silence after it");
  Object.assign(s, { lastEvent: 1000 + 250_000, turns: 9 }); r.pass(60_000); r.beat();
  assert.deepEqual(r.logged.at(-1), { event: "session-running", session: "0eb2fcb9", role: "reference", label: "reference", stage: "tests", seconds: 300, turns: 9, tokensIn: 900, tokensOut: 70 });
  stop(); assert.equal(r.stopped(), 1);
  const m = beatRig(); const w = { lastEvent: 5000, turns: 1, tokensIn: 1, tokensOut: 1 };
  sessionBeat({ session: "s", role: "worker", label: "M1/a", milestone: "M1" }, { ...m.b, beatMs: 500 }, () => w); m.pass(500); m.beat();
  assert.deepEqual([m.everyMs(), m.logged[0].milestone, "stage" in m.logged[0]], [500, "M1", false]);
});
