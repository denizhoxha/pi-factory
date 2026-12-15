// When a worker's thinking is a loop and not work (#181): long thinking that keeps saying new things goes on; thinking that
// repeats itself is stopped after loopAfter characters; anything is stopped at stopAt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LEVELS, LEVEL_ROLES, REPEAT_SHARE, THINK_DEFAULTS, isLevel, levelFor, repeatShare, thinkLimits, thinkWatch, withLevel } from "../../../src/sessions/thinking.ts";

const fresh = (n: number) => Array.from({ length: n }, (_, i) => `Step ${i}: the corner piece number ${i * 7919} goes to slot ${i % 8} next.`).join(" ");
const loop = (n: number) => Array.from({ length: n }, (_, i) => `Wait, let me reconsider whether the corner goes first. ${i % 2 ? "Actually the edge must come before it." : "No, the corner must come first here."}`).join(" ");

test("the limits come from the settings and the environment; bad values keep the defaults", () => {
  assert.deepEqual(thinkLimits(undefined, {}), THINK_DEFAULTS);
  assert.deepEqual(thinkLimits({ loopAfter: 100_000, stopAt: 500_000 }, {}), { loopAfter: 100_000, stopAt: 500_000 });
  assert.deepEqual(thinkLimits({ stopAt: 400_000 }, { PI_FACTORY_THINK_LIMIT: "90000" }), { loopAfter: 60_000, stopAt: 90_000 }, "the variable wins");
  assert.deepEqual(thinkLimits({ loopAfter: "x", stopAt: -1 }, { PI_FACTORY_THINK_LIMIT: "nope" }), THINK_DEFAULTS);
  assert.deepEqual(thinkLimits({ loopAfter: 80_000 }, { PI_FACTORY_THINK_LIMIT: "50000" }), { loopAfter: 50_000, stopAt: 50_000 }, "never judged after the hard stop");
  assert.equal(typeof thinkLimits(null).stopAt, "number");
});

test("repetition is the share of recent sentences seen before", () => {
  assert.equal(repeatShare("too short."), 0);
  assert.ok(repeatShare(fresh(2000)) < 0.1);
  assert.ok(repeatShare(loop(2000)) >= REPEAT_SHARE);
});

test("long thinking that says new things goes on until the hard limit", () => {
  const w = thinkWatch({ loopAfter: 60_000, stopAt: 300_000 }); const text = fresh(6000);
  let why = ""; for (let i = 0; i < text.length && !why; i += 1000) why = w.add(text.slice(i, i + 1000));
  assert.match(why, /^it thought for 30\dk characters in one turn without doing anything \(the limit is 300k\)$/);
  assert.ok(w.chars > 300_000);
});

test("thinking that repeats itself is stopped after loopAfter; a new turn starts again", () => {
  const w = thinkWatch({ loopAfter: 60_000, stopAt: 300_000 }); const text = loop(3000);
  let why = ""; for (let i = 0; i < text.length && !why; i += 1000) why = w.add(text.slice(i, i + 1000));
  assert.match(why, /^it thought for 6\dk characters in one turn without doing anything, repeating itself \(\d+% of its recent sentences came before\)$/);
  w.reset(); assert.equal(w.chars, 0); assert.equal(w.add("short"), "");
  const small = thinkWatch({ loopAfter: 10, stopAt: 1500 }); assert.equal(small.add("x".repeat(1000)), ""); assert.match(small.add("x".repeat(1000)), /thought for 2000 characters .*limit is 1500/);
});

// ---------- #280: how hard each kind of agent thinks ----------
test("#280 the level of a session: its kind's own, else the worker's for a fixer, else the one for all agents; the variable wins; what is not a level counts as not set", () => {
  assert.deepEqual([...LEVELS], ["off", "minimal", "low", "medium", "high", "xhigh"], "the levels pi takes with --thinking");
  assert.deepEqual([isLevel("high"), isLevel("max"), isLevel(undefined)], [true, false, false]);
  const s = { loopAfter: 1, level: "low", levels: { worker: "high", reviewer: "off", checker: "max" } };
  assert.deepEqual(["worker", "fixer", "reviewer", "checker", "triage"].map((r) => levelFor(s, r, {})), ["high", "high", "off", "low", "low"]);
  assert.equal(levelFor({ levels: { fixer: "minimal", worker: "high" } }, "fixer", {}), "minimal", "a fixer's own level wins over the worker's");
  assert.deepEqual([levelFor(undefined, "worker", {}), levelFor({ level: "loud" }, "worker", {}), levelFor("high", "worker", {}), levelFor({ levels: "x" }, "worker", {})], ["", "", "", ""], "nothing set: pi's default");
  assert.equal(levelFor(s, "worker", { PI_FACTORY_THINKING: "xhigh" }), "xhigh", "one level for the whole run");
  assert.equal(levelFor(s, "worker", { PI_FACTORY_THINKING: "loud" }), "high", "a variable that is not a level is not used");
  assert.equal(typeof levelFor(s, "worker"), "string");
  assert.ok(["worker", "fixer", "reviewer", "checker", "reference", "decider", "planner", "triage"].every((r) => LEVEL_ROLES.includes(r)));
});

test("#280 setting and taking away a level keeps the loop limits and leaves no empty parts", () => {
  assert.deepEqual(withLevel({ stopAt: 5 }, "", "low"), { stopAt: 5, level: "low" });
  assert.deepEqual(withLevel({ stopAt: 5, level: "low" }, "", ""), { stopAt: 5 });
  assert.deepEqual(withLevel({ level: "low" }, "worker", "high"), { level: "low", levels: { worker: "high" } });
  assert.deepEqual(withLevel({ levels: { worker: "high", checker: "off" } }, "worker", ""), { levels: { checker: "off" } });
  assert.deepEqual(withLevel({ levels: { worker: "high" } }, "worker", ""), {});
  assert.deepEqual(withLevel(undefined, "worker", ""), {});
  assert.deepEqual(withLevel({ levels: "x" }, "worker", "low"), { levels: { worker: "low" } });
});
