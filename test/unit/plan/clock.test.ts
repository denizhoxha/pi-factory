// Time limits that hold whatever a model does (#216): the pure part, read by the harness's clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAIN_STALL_MINUTES, RUN_MINUTES, lateNote, mainStallText, runMinutes, runMinutesFaults, stallLimits, timeCapText, timeUp, wasLate, whereTimeWent } from "../../../src/plan/clock.ts";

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
