// @slow End to end: one small real project, from an idea to a delivered milestone with a commit on factory/<name>.
// The human's part is played by the test (typing /factory commands, approving); every model is the fake worker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "../harness/setup.ts";
import { project, write } from "../helpers.ts";
import { events, loadHarness, run, useFakeWorker } from "../harness/fake-pi.ts";

const CONTRACT = `# Contract: greet

## Problem
People want a greeting.

## Solution
A module with two functions.

## Requirements
- R1. greet("Ada") returns "Hello, Ada!"
- R2. shout("hi") returns "HI"
- R3. greet("") returns "Hello, stranger!"

## Seams
src/greet.mjs exports greet; src/shout.mjs exports shout.

## Decisions
1. Plain ES modules.

## Out of scope
Languages other than English.
`;
const TEST = `// [R1] [R2] [R3]
import assert from "node:assert/strict";
const { greet } = await import("../../src/greet.mjs");
const { shout } = await import("../../src/shout.mjs");
assert.equal(greet("Ada"), "Hello, Ada!"); console.log("PASS R1");
assert.equal(greet(""), "Hello, stranger!"); console.log("PASS R3");
assert.equal(shout("hi"), "HI"); console.log("PASS R2");
`;
const GREET = 'export const greet = (n) => (n === "" ? "Hello, stranger!" : `Hello, ${n}!`);\n';
const SHOUT = "export const shout = (s) => s.toUpperCase();\n";

test("from an idea to a delivered milestone, committed on factory/greet", { timeout: 180_000 }, async () => {
  const dir = project();
  const w = useFakeWorker([
    { match: "^You check|quick test check|CANNOT-PASS", text: "NONE" },
    { match: "^You are writing a reference implementation", write: { "src/greet.mjs": GREET, "src/shout.mjs": SHOUT }, text: "DONE" },
    { match: "^Step M1/greet:", write: { "src/greet.mjs": GREET }, text: "DONE" },
    { match: "^Step M1/shout:", write: { "src/shout.mjs": SHOUT }, text: "DONE" },
    { match: "^You are the reviewer", text: "NOTE: fine" },
    { match: "^You are the checker", text: "OK: R1\nOK: R2\nOK: R3" },
  ], dir);
  const f = await loadHarness();
  const c = f.ctx(dir);
  const stage = () => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage;

  await f.factory("new a greeting module", c);
  write(dir, { "factory/draft/DECISIONS.md": "## Decisions\n1. ES modules\n2. two files\n3. English\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nnone\n" });
  await f.factory("next", c); assert.equal(stage(), "contract");
  write(dir, { "factory/CONTRACT.md": CONTRACT });
  await f.factory("next", c); assert.equal(stage(), "design");
  // The design (#277): two modules, and the plan below writes only files they own.
  write(dir, { "factory/design.json": JSON.stringify({ modules: [
    { id: "greet", files: ["src/greet.mjs"], does: "greets a person by name", uses: [], requirements: ["R1", "R2", "R3"] },
    { id: "shout", files: ["src/shout.mjs"], does: "says the greeting in capitals", uses: ["greet"], requirements: [] }], external: [], decisions: [] }, null, 2) });
  await f.factory("next", c); assert.equal(stage(), "tests", JSON.stringify(JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).problems));
  assert.match(readFileSync(join(dir, "factory/DESIGN.md"), "utf8"), /shout --> greet/);
  write(dir, { "factory/acceptance/m1-greet.test.mjs": TEST });
  await f.factory("next", c); assert.equal(stage(), "testcheck");

  // Test the tests: a fresh worker builds a reference in a temp folder, then mechanical mutants must fail the tests.
  await f.factory("testcheck", c);
  const tc = JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).testcheck;
  assert.equal(tc.failing.length, 0, tc.failing.join("\n"));
  assert.ok(tc.mutants > 0); assert.ok(tc.ok, `mutation score ${tc.rate}%`);
  await f.factory("next", c); assert.equal(stage(), "plan");

  const pj = JSON.parse(readFileSync(join(dir, "factory/plan.json"), "utf8"));
  Object.assign(pj, { name: "greet", checker: true, tryout: { kind: "cli", examples: [{ title: "greet", run: "node -e \"import('./src/greet.mjs').then(m => console.log(m.greet('Ada')))\"", expect: "Hello, Ada!" }] },
    milestones: [{ id: "M1", goal: "greet and shout", gate: "node factory/acceptance/m1-greet.test.mjs",
      steps: [{ id: "greet", goal: "write greet", files: ["src/greet.mjs"] }, { id: "shout", goal: "write shout", files: ["src/shout.mjs"] }] }] });
  writeFileSync(join(dir, "factory/plan.json"), JSON.stringify(pj, null, 2));
  await f.factory("next", c); assert.equal(stage(), "approve");
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  await f.factory("run", c);

  const delivered = events(dir, "delivered");
  assert.equal(delivered.length, 1); assert.equal(delivered[0].branch, "factory/greet");
  const log = await run("git", ["log", "--format=%s", "factory/greet"], { cwd: dir });
  assert.match(log.stdout, /^M1: greet and shout$/m);
  const show = await run("git", ["show", "--name-only", "--format=", delivered[0].commit], { cwd: dir });
  assert.equal(show.code, 0);
  assert.equal(readFileSync(join(dir, "src/greet.mjs"), "utf8"), GREET);
  assert.equal(events(dir, "checker")[0].problems, 0);
  assert.match(f.notes.at(-1)!.text, /all 1 gates are green/);
  const roles = w.log().map((x) => x.step || (x.readonly ? "read-only" : "reference"));
  assert.deepEqual(roles.filter((r) => r.startsWith("M1/")).sort(), ["M1/greet", "M1/shout"]);
});
