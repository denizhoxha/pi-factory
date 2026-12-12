// Inside a worker the harness started (#168): it registers the factory_semble server the harness defined for it, so pi starts it
// with the session and stops it at the end. Both variables are read when index.ts loads, so they are set first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { makeProject, plan } from "./setup.ts";
import { events, loadHarness } from "./fake-pi.ts";

const dir = makeProject(plan());
const semble = { command: "semble", args: [], cwd: ".", exposure: "direct", env: { HF_HUB_OFFLINE: "1" } };
process.env.PI_FACTORY_LOG = join(dir, "factory/progress.jsonl");
process.env.PI_FACTORY_ALLOWED = JSON.stringify({ mcp: ["factory_semble"], paths: [], mcpFile: join(dir, "factory/mcp.json"), servers: { factory_semble: semble } });

test("a worker registers the harness's factory_semble server without a factory/mcp.json, and may call it", async () => {
  const g = await loadHarness();
  assert.deepEqual(g.mcp, [["factory_semble", semble]]);
  const c = g.ctx(dir); await g.emit("session_start", {}, c);
  assert.equal((await g.emit("tool_call", { toolName: "mcp__factory_semble__search", input: { query: "parse", repo: "." } }, c)).find(Boolean), undefined);
  assert.deepEqual(events(dir, "tool-call").map((e) => e.tool), ["mcp__factory_semble__search"]);
});
