// The harness loaded inside a worker it started: PI_FACTORY_WORKER_FILES limits what this process may write,
// and PI_FACTORY_LOG marks it as spawned (no human to interrupt it). Both are read when index.ts loads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { makeProject, plan } from "./setup.ts";
import { events, loadHarness } from "./fake-pi.ts";

const dir = makeProject(plan());
process.env.PI_FACTORY_WORKER_FILES = JSON.stringify(["a.js"]);
process.env.PI_FACTORY_LOG = join(dir, "factory/progress.jsonl");
Object.assign(process.env, { PI_FACTORY_SESSION: "sess-1", PI_FACTORY_ROLE: "worker" });

test("a worker may write only its own files and scratch/", async () => {
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.emit("session_start", {}, c);
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  assert.equal(await call("write", { path: "a.js" }), undefined);
  assert.equal(await call("write", { path: "scratch/try.mjs" }), undefined);
  const no = await call("edit", { path: join(dir, "b.js") });
  assert.equal(no.reason, "Your step may write only: a.js (and scratch/). b.js is not on that list.");
  assert.deepEqual(events(dir, "off-list").map((e) => e.path), ["b.js"]);
  assert.deepEqual(events(dir, "off-list").map((e) => [e.session, e.role]), [["sess-1", "worker"]], "#200: a spawned session's own events name the session and its role");
  // #151: a `>` inside quotes is code, not a redirect; a real one to another file is still refused.
  const bash = async (command: string) => call("bash", { command });
  assert.equal(await bash(`node -e "import('./a.js').then(m=>{console.log(m.words(\\"one two\\"))})"`), undefined);
  assert.equal(await bash(`node -e 'const a = 1; console.log(a > 0, typeof a)'`), undefined);
  assert.match((await bash(`node -e 'x => x' > b.js`)).reason, /b\.js is not on that list/);
  assert.deepEqual(events(dir, "off-list").map((e) => e.path), ["b.js", "b.js"]);
  assert.equal(f.tools.get("ask_human"), undefined, "#156: nobody answers an agent the harness started");
  assert.ok(f.tools.get("check"));
});

test("a spawned agent's shell commands are regulated", async () => {
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.emit("session_start", {}, c);
  const bash = async (command: string, timeout?: number) => { const input: any = { command, timeout }; const r = (await f.emit("tool_call", { toolName: "bash", input }, c))[0]; return { r, input }; };
  assert.match((await bash("while true; do sleep 5; done")).r.reason, /This loop only sleeps \(for ever\)/);
  assert.match((await bash("for i in $(seq 1 20); do sleep 2; done")).r.reason, /This loop only sleeps \(40 s\)/);
  assert.match((await bash("find / -name x")).r.reason, /searches the whole disk/);
  assert.match((await bash("rm -rf /etc/x")).r.reason, /^\/etc\/x is outside the project/);
  assert.match((await bash("python3 x.py")).r.reason, /`python3` is not a command an agent may run in this project/);
  assert.match((await bash("git commit -m x")).r.reason, /^Agents only read from git/);
  const ok = await bash("node tools/lint.mjs a.js", 999);
  assert.equal(ok.r, undefined); assert.equal(ok.input.timeout, 120, "no command of a spawned agent runs without an end");
  const short = await bash("ls", 5); assert.equal(short.input.timeout, 5);
  assert.deepEqual(events(dir, "regulated").map((e) => e.rule), ["bare-wait-loop", "bare-wait-loop", "disk-scan", "delete-outside", "not-allowed", "not-allowed"]);
  assert.equal(events(dir, "gate").length, 0, "a worker process never runs the build loop");
  assert.equal(await f.emit("agent_before_settle", { entries: [] }, c).then((x) => x[0]), undefined);
});

test("#121: a session the factory started cannot accept a test check result, even with a person's context", async () => {
  const f = await loadHarness();
  for (const cmd of ["testcheck accept", "next accept good enough"]) {
    await f.factory(cmd, f.ctx(dir, { hasUI: true }));
    assert.equal(f.notes.at(-1)!.text, "factory: the test check result is not accepted: a person accepts it at the keyboard (interactive pi, or the window). It cannot be done with pi -p, or by a session the factory started");
  }
  assert.equal(events(dir, "testcheck-accepted").length, 0);
});
