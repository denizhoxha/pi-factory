// The harness loaded inside an adapt session (#50): it may read with curl from the hosts the person named, and nothing else
// on the network; what it fetches goes to standard output, never to a file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { project } from "../helpers.ts";
import { events, loadHarness } from "./fake-pi.ts";

const dir = project({ "factory/progress.jsonl": "" });
process.env.PI_FACTORY_READONLY = "1";
process.env.PI_FACTORY_FETCH_HOSTS = JSON.stringify(["docs.example"]);
process.env.PI_FACTORY_LOG = join(dir, "factory/progress.jsonl");

test("J4: an adapt session reaches only the hosts the person named, and saves nothing it fetches", async () => {
  const f = await loadHarness(); const c = f.ctx(dir);
  const call = async (command: string) => (await f.emit("tool_call", { toolName: "bash", input: { command } }, c))[0];
  assert.equal(await call("curl -sL https://docs.example/guide | head -80"), undefined);
  assert.match((await call("curl -sL https://evil.example/x")).reason, /is not on the hosts you were given \(docs\.example\)/);
  assert.match((await call("wget https://docs.example/guide")).reason, /reaches the network/);
  assert.match((await call("curl -o x.html https://docs.example/guide")).reason, /may only read a page to standard output/);
  assert.equal((await f.emit("tool_call", { toolName: "write", input: { path: "x.md" } }, c))[0].reason, "You read and report; you write nothing.");
  assert.deepEqual(events(dir, "regulated").map((e) => e.rule), ["fetch-hosts", "fetch-hosts", "fetch-hosts"]);
});
