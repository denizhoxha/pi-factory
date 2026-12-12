// The time limit of the mutation run (scripts/run-limited.mjs): a planted bug can make a test loop for ever, and the
// limit must end every process the tests started, not only `node --test`. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { project, read } from "../../helpers.ts";
// @ts-ignore: a plain script, without types
import { runLimited } from "../../../scripts/run-limited.mjs";

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("runLimited gives the exit code of a command that ends in time", async () => {
  assert.equal(await runLimited(process.execPath, ["-e", "process.exit(0)"], {}, 10_000), 0);
  assert.equal(await runLimited(process.execPath, ["-e", "process.exit(3)"], {}, 10_000), 3);
  assert.equal(await runLimited(join(project(), "no-such-program"), [], {}, 10_000), 127);
});

test("runLimited kills a command at its limit, with the endless child it started", async () => {
  const dir = project({
    "loop.mjs": "import { writeFileSync } from 'node:fs'; writeFileSync('child.pid', String(process.pid)); for (;;) {}\n",
    "parent.mjs": "import { spawn } from 'node:child_process'; spawn(process.execPath, ['loop.mjs'], { stdio: 'ignore' }); setInterval(() => {}, 1000);\n",
  });
  const t0 = Date.now();
  assert.equal(await runLimited(process.execPath, ["parent.mjs"], { cwd: dir }, 1500), 124);
  assert.ok(Date.now() - t0 < 8000, "it does not wait for the loop");
  const pid = Number(read(dir, "child.pid"));
  for (let i = 0; i < 40 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(alive(pid), false, "the child that looped for ever is gone too");
});
