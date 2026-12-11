// A worker the harness started cannot reach the test check's kept reference (#117), and the reference worker itself can
// work in its folder. PI_FACTORY_WORKER_FILES and PI_FACTORY_LOG are read when index.ts loads, so this file sets them first.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { makeProject, plan } from "./setup.ts";
import { events, loadHarness } from "./fake-pi.ts";

const dir = makeProject(plan());
process.env.PI_FACTORY_WORKER_FILES = JSON.stringify(["a.js"]);
process.env.PI_FACTORY_LOG = join(dir, "factory/progress.jsonl");
const refs = join(process.env.PI_FACTORY_HOME!, "refs"); const kept = join(refs, "0123456789abcdef", "ref");
mkdirSync(join(kept, "lib"), { recursive: true });
const why = "The reference of the test check is not for you: write a sharper test of the behaviour. It is kept outside the project for the harness alone, and no session reads, lists or copies it.";

test("#117: a worker is refused the kept reference and the saved sessions, by tool and by shell", async () => {
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.emit("session_start", {}, c);
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  for (const [tool, input] of [["read", { path: join(kept, "lib/solver.js") }], ["grep", { pattern: "solve", path: refs }], ["bash", { command: `cp ${kept}/lib/solver.js a.js` }], ["bash", { command: "cat ~/.pi-factory/refs/*/ref/lib/*.js" }], ["bash", { command: "ls $PI_FACTORY_HOME" }]] as [string, any][])
    assert.equal((await call(tool, input)).reason, why, `${tool} ${JSON.stringify(input)}`);
  assert.match((await call("read", { path: join(dir, "factory/.sessions/x.jsonl") })).reason, /^factory\/\.sessions\/ holds the saved sessions of the factory's agents\./);
  assert.match((await call("bash", { command: `python3 -c "print(open('${dir}/factory/.sessions/x.jsonl').read())"` })).reason, /^factory\/\.sessions\/ holds the saved sessions/);
  assert.deepEqual(events(dir, "blocked").map((e) => e.path), [...Array(5).fill("the test check's reference"), "factory/.sessions", "factory/.sessions"]);
  assert.equal(await call("write", { path: "a.js" }), undefined, "its own file is still its own");
});

test("#117: the reference worker, which the harness starts inside that folder, may work there", async () => {
  process.env.PI_FACTORY_REFERENCE = "1";
  try {
    const f = await loadHarness(); const c = f.ctx(kept);
    await f.emit("session_start", {}, c);
    const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
    assert.equal(await call("read", { path: "lib/solver.js" }), undefined);
    assert.equal(await call("read", { path: join(kept, "lib/solver.js") }), undefined);
    // The saved sessions stay closed to it too.
    assert.match((await call("read", { path: join(dir, "factory/.sessions/x.jsonl") })).reason, /^factory\/\.sessions\/ holds/);
  } finally { delete process.env.PI_FACTORY_REFERENCE; }
});
