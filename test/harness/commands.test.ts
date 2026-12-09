// Acceptance for #15 through the check tool: an argument with a quote reaches a bare {args} template intact.
import { test } from "node:test";
import assert from "node:assert/strict";
import "./setup.ts";
import { makeProject, plan } from "./setup.ts";
import { loadHarness, useFakeWorker } from "./fake-pi.ts";

test("[R9] the check tool runs `echo said {args}` with it's", async () => {
  const dir = makeProject(plan({ commands: { ...plan().commands, say: { run: "echo said {args}", description: "bare args" } } }));
  useFakeWorker([], dir);
  const f = await loadHarness();
  const r = await f.tools.get("check").execute("1", { name: "say", args: "it's" }, null, null, f.ctx(dir));
  assert.equal(r.content[0].text, "exit 0\nsaid it's");
});
