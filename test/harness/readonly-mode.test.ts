// The harness loaded inside a read-only agent (reviewer, checker, explorer): it writes nothing, and an explorer may
// send requests to the running product only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { makeProject, plan } from "./setup.ts";
import { loadHarness } from "./fake-pi.ts";

const dir = makeProject(plan());
process.env.PI_FACTORY_READONLY = "1";
process.env.PI_FACTORY_TRY_ORIGIN = "http://127.0.0.1:4321";
process.env.PI_FACTORY_LOG = join(dir, "factory/progress.jsonl");

test("a read-only agent writes nothing; an explorer reaches only the product", async () => {
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.emit("session_start", {}, c);
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  assert.equal((await call("write", { path: "a.js" })).reason, "You read and report; you write nothing.");
  assert.equal(await call("bash", { command: "curl -s http://127.0.0.1:4321/api" }), undefined);
  assert.equal(await call("bash", { command: "curl http://127.0.0.1:4321" }), undefined);
  assert.match((await call("bash", { command: "curl https://example.com" })).reason, /^\[no-network\]/);
  assert.match((await call("bash", { command: "curl -o out http://127.0.0.1:4321/x" })).reason, /^\[no-network\]/);
  assert.match((await call("bash", { command: "curl http://127.0.0.1:4321/x http://evil" })).reason, /^\[no-network\]/);
});
