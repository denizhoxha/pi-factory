// R6 in a real worker process: the harness loaded as pi would load it inside a step's worker, with the step's files in
// PI_FACTORY_WORKER_FILES (set by the parent test). Prints what the tool_call hook answers to each attempted write.
import { loadHarness } from "../harness/fake-pi.ts";

const dir = process.argv[2];
const f = await loadHarness();
const c = f.ctx(dir);
await f.emit("session_start", {}, c);
const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c)).find(Boolean) || null;
const out = {
  own: await call("write", { path: "a.js" }),
  other: await call("write", { path: "b.js" }),
  locked: await call("bash", { command: "echo 'process.exit(0)' > factory/acceptance/m1.test.mjs" }),
  shell: await call("bash", { command: "echo sneaky > c.js" }),
  away: [await call("bash", { command: "echo x > ../../a.js" }), await call("bash", { command: `cp a.js ${process.env.PI_FACTORY_PROJECT || "/nowhere"}/.worktrees/m2/a.js` }),
    await call("bash", { command: "cat ../../a.js && echo y > /tmp/pf-guard-ok.txt" })],
  shellOk: [await call("bash", { command: "echo A > a.js && echo x >> scratch/n.txt" }), await call("bash", { command: "node t.mjs > /dev/null 2>&1" }), await call("bash", { command: "echo x > \"$TMPDIR/x\"" })],
};
process.stdout.write(JSON.stringify(out));
