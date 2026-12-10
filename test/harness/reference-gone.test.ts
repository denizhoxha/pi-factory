// The test check's reference is thrown away for good (#117): after the check no file of the project holds its source,
// the saved sessions of the factory's agents cannot be read by a model, and Metrics still counts the reference worker.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { GATE_M1, makeProject } from "./setup.ts";
import { CONTRACT, project, read } from "../helpers.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";

const MARK = "REFERENCE_ONLY_7781";
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

test("#117: after a test check no file of the project holds the reference, and Metrics still counts the worker that built it", async () => {
  const dir = project({ "factory/CONTRACT.md": CONTRACT, "factory/acceptance/m1.test.mjs": "// [R1] [R2] [R3]\n" + GATE_M1,
    "factory/planning.json": JSON.stringify({ active: true, idea: "a calculator", mode: "new", stage: "testcheck", problems: [] }) });
  // The reference worker writes a product that passes the tests. pi saves every write, with the file's content, in its session.
  useFakeWorker([{ match: "reference implementation", saveCalls: true, tokens: 900, cost: 0.05, text: "DONE: wrote the solver",
    write: { "a.js": "A\n", "b.js": "B\n", "lib/solver.js": `// ${MARK}: the solver\nexport function solve(cube) {\n  const ${MARK} = cube.length;\n  return cube.map((x) => x + 1);\n}\n` } }], dir);
  const f = await loadHarness(); const win = await openWindow(f, dir); const c = win.ctx;
  try {
    await f.factory("testcheck", c);
    assert.deepEqual(events(dir, "testcheck").filter((e) => e.ok !== undefined).map((e) => e.failing), [0], "the reference was built and passed the tests");

    assert.deepEqual(walk(dir).filter((p) => readFileSync(p, "utf8").includes(MARK)), [], "no file under the project holds the reference's source");
    // What stays of it is the check's result: one line for each planted bug the tests missed, so a person sees what to test.
    const tc = JSON.parse(read(dir, "factory/planning.json")).testcheck;
    assert.ok(tc.survivors.length && tc.survivors.every((x: string) => /^lib\/solver\.js:4 .+ — return cube\.map\(\(x\) => x \+ 1\);$/.test(x)), tc.survivors.join("\n"));
    // Its session is still there, as figures: who spoke when, with which model, for how many tokens. Nothing that was written.
    const log = walk(join(dir, "factory/.sessions")).filter((p) => p.endsWith(".jsonl")); assert.equal(log.length, 1);
    const entries = readFileSync(log[0], "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(entries[0].type, "factory-note");
    assert.deepEqual(entries.slice(1).map((e) => [e.message.role, e.message.content, e.message.usage?.output, e.message.toolName]),
      [["user", "", undefined, undefined], ...["a.js", "b.js", "lib/solver.js"].flatMap(() => [["assistant", [], 5, undefined], ["toolResult", "", undefined, "write"]]), ["assistant", [], 900, undefined]]);
    assert.deepEqual(events(dir, "session-forgotten").map((e) => e.role), ["reference"]);

    await win.msg({ type: "metrics", scope: "project" });
    const m = win.pushed().at(-1).metrics;
    assert.deepEqual([m.sessions, m.totals.turns, m.totals.output, m.totals.toolCalls, Math.round(m.totals.cost * 100)], [1, 4, 915, 3, 5]);
    assert.deepEqual(m.models.map((x: any) => [x.model, x.turns, x.output]), [["fake/main-model", 1, 900], ["fake/fake-model", 3, 15]]);
  } finally { win.close(); }
});

test("#117: no model session reads factory/.sessions/, by the read tool or by a shell command, in any phase", async () => {
  const dir = makeProject();
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.emit("session_start", { reason: "startup" }, c);
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  const why = /^factory\/\.sessions\/ holds the saved sessions of the factory's agents\. No session reads them: what another agent wrote there is not yours to build on\. Work from the contract, the tests and the code of the project\.$/;
  for (const input of [{ path: "factory/.sessions/2026-12-10_abc.jsonl" }, { path: join(dir, "factory/.sessions/x.jsonl") }, { path: "./factory/../factory/.sessions" }, { file_path: "factory/.sessions/x.jsonl" }])
    assert.match((await call("read", input)).reason, why, JSON.stringify(input));
  assert.match((await call("grep", { pattern: "cube", path: "factory/.sessions" })).reason, why);
  // The report's own way in: a script over the saved session of the reference worker.
  for (const command of ["python3 - <<'EOF'\nimport json\nfor l in open('factory/.sessions/2026-12-10T20-40_9f.jsonl'): print(json.loads(l))\nEOF", "cat factory/.sessions/*.jsonl | head", `ls ${dir}/factory/.sessions`, "cat factory/.s*/*.jsonl", "cd factory && grep -r write .sessions"])
    assert.match((await call("bash", { command })).reason, why, command);
  assert.deepEqual(events(dir, "blocked").map((e) => e.path), Array(10).fill("factory/.sessions"));
  // Everything else of the project stays readable.
  assert.equal(await call("read", { path: "factory/CONTRACT.md" }), undefined);
  assert.equal(await call("read", { path: "factory/sessions.md" }), undefined);
  assert.equal(await call("bash", { command: "ls factory && cat factory/plan.json" }), undefined);
});
