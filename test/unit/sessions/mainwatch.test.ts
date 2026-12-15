import assert from "node:assert/strict";
import { test } from "node:test";
import { PLANNING_DEFAULTS, mainWatch, planningLimits } from "../../../src/sessions/mainwatch.ts";
import { THINK_DEFAULTS } from "../../../src/sessions/thinking.ts";

const sed = (from: number) => ({ command: `sed -n '${from},215p' docs/releases/3.1.txt` });

test("the limits come from the settings; false turns the guards off", () => {
  assert.deepEqual(planningLimits(undefined), PLANNING_DEFAULTS);
  assert.deepEqual(planningLimits({ turns: 20, tokens: -1, repeats: "x", other: 1 }), { ...PLANNING_DEFAULTS, turns: 20 });
  assert.equal(planningLimits(false), null);
});

test("#273: the same call with the same result is refused the fourth time, also when two calls take turns", () => {
  const w = mainWatch(PLANNING_DEFAULTS, THINK_DEFAULTS); w.stage("discovery");
  for (let i = 0; i < 3; i++) for (const from of [195, 190]) { assert.equal(w.call("bash", sed(from)), "", `round ${i}`); w.result("bash", sed(from), { content: "Validators\n~~~~" }, false); }
  assert.match(w.call("bash", sed(195)), /^You made this same call 3 times in this stage and got the same result every time/);
  assert.match(w.call("bash", sed(190)), /3 times/);
  assert.equal(w.call("bash", sed(100)), "", "another call is free");
  assert.equal(w.call("read", sed(195)), "", "another tool is another call");
  for (let i = 0; i < 3; i++) w.result("ls", undefined, "a.py", false);
  assert.match(w.call("ls", undefined), /3 times/, "a call without input is a call");
});

test("a result that changes, something written in between, or a new stage make the call new again", () => {
  const w = mainWatch({ ...PLANNING_DEFAULTS, repeats: 2 }, THINK_DEFAULTS); w.stage("light");
  const test = { command: "python runtests.py t" };
  w.result("bash", test, "FAILED 1", false); w.result("bash", test, "FAILED 2", false); w.result("bash", test, "FAILED 2", false);
  assert.match(w.call("bash", test), /2 times/);
  w.result("edit", { path: "tests/t.py" }, "ok", true);
  assert.equal(w.call("bash", test), "", "the test was edited: running it again is work");
  w.result("bash", test, "FAILED 2", false); w.result("bash", test, "FAILED 2", false);
  assert.notEqual(w.call("bash", test), ""); w.stage("light"); assert.notEqual(w.call("bash", test), "", "the same stage keeps its count");
  w.stage("plan"); assert.equal(w.call("bash", test), "");
});

test("a stage's budget of turns and output tokens: said once, then it starts again", () => {
  const w = mainWatch({ turns: 3, tokens: 5000, repeats: 3 }, THINK_DEFAULTS); w.stage("discovery");
  assert.deepEqual([w.turn(10), w.turn(10), w.turn(10), w.turn(10)], ["", "", "3 turns (the limit of a planning stage is 3)", ""]);
  assert.equal(w.turn(6000), "6k output tokens (the limit of a planning stage is 5k)");
  assert.equal(mainWatch({ turns: 9, tokens: 50, repeats: 3 }, THINK_DEFAULTS).turn(60), "60 output tokens (the limit of a planning stage is 50)");
  w.turn(4000); w.stage("contract"); assert.equal(w.turn(4000), "", "a new stage has its own budget");
});

test("a turn's thinking is held to the limits of a worker's; the next message thinks anew", () => {
  const w = mainWatch(PLANNING_DEFAULTS, { loopAfter: 50, stopAt: 100 }); w.stage("light");
  assert.equal(w.thinking("x".repeat(90)), ""); w.message();
  assert.equal(w.thinking("x".repeat(90)), "");
  assert.match(w.thinking("x".repeat(20)), /^it thought for 110 characters in one turn without doing anything/);
});
