// Characterisation for the {args} change (#15): what project commands do today through the check tool. These pass on the unchanged code.
import { test } from "node:test";
import assert from "node:assert/strict";
import "./setup.ts";
import { makeProject, plan } from "./setup.ts";
import { loadHarness, useFakeWorker } from "./fake-pi.ts";

const commands = {
  plain: { run: "echo plain", description: "no args" },
  hello: { run: "echo hi '{args}'", description: "quoted args" },
  got: { run: "echo got {args}", description: "bare args" },
};

test("project commands keep today's behaviour through the check tool", async () => {
  const dir = makeProject(plan({ commands: { ...plan().commands, ...commands } }));
  useFakeWorker([], dir);
  const f = await loadHarness();
  const check = f.tools.get("check");
  const run = async (name: string, args: string) => (await check.execute("1", { name, args }, null, null, f.ctx(dir))).content[0].text;
  assert.equal(await run("plain", "x y"), "exit 0\nplain", "[K1] a command without {args} ignores arguments");
  assert.equal(await run("hello", "it's me"), "exit 0\nhi it's me", "[K2] '{args}' takes the whole text, quote included");
  assert.equal(await run("got", "m1.test.mjs"), "exit 0\ngot m1.test.mjs", "[K3] bare {args} with one plain word");
});
