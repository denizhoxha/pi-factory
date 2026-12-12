// The fake worker itself (test/fixtures/fake-pi.mjs): the lock around its count of uses survives a worker that the harness
// ends while it holds it (#213). Before, the lock stayed, and every fake worker after it waited 10 s and failed, so a run
// on autopilot never ended in the test's time: a failure that came and went with the machine's speed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO } from "../helpers.ts";

const FAKE = join(REPO, "test/fixtures/fake-pi.mjs");
/** Start one fake worker on `script`; `done` resolves with how it ended and how long it took. */
function worker(script: string, prompt: string, env: Record<string, string> = {}) {
  const t0 = Date.now(); const cwd = mkdtempSync(join(tmpdir(), "pf-fake-cwd-"));
  const p = spawn(process.execPath, [FAKE, "--mode", "json", "-p", prompt], { cwd, env: { ...process.env, FAKE_PI_SCRIPT: script, ...env }, stdio: "ignore" });
  const done = new Promise<{ code: number | null; signal: string | null; ms: number }>((r) => p.on("exit", (code, signal) => r({ code, signal, ms: Date.now() - t0 })));
  return { p, done };
}
const script = (rules: any[]) => { const f = join(mkdtempSync(join(tmpdir(), "pf-fake-")), ".fake-pi.json"); writeFileSync(f, JSON.stringify(rules)); writeFileSync(f + ".uses", "{}"); writeFileSync(f + ".log", ""); return f; };
const until = async (what: () => boolean, ms = 10_000) => { const t0 = Date.now(); while (!what()) { assert.ok(Date.now() - t0 < ms, "waited too long"); await new Promise((r) => setTimeout(r, 5)); } };

test("a fake worker ended while it holds the lock gives the lock back, and the next one runs at once", async () => {
  const f = script([{ match: "^Step M1/a:", times: 1, sleepMs: 30_000, text: "DONE" }, { match: "^Step M1/a:", text: "DONE" }]);
  // The first worker holds the lock for 400 ms; it is ended in that time, as the harness ends a session.
  const a = worker(f, "Step M1/a: go", { FAKE_PI_HOLD_LOCK_MS: "400" });
  await until(() => existsSync(f + ".uses.lock"));
  a.p.kill("SIGTERM");
  const ra = await a.done;
  assert.deepEqual([ra.code, ra.signal], [null, "SIGTERM"], "it dies of the signal, as before");
  assert.ok(ra.ms < 5_000, `it ends when the lock is given back, not after its 30 s sleep (${ra.ms} ms)`);
  assert.equal(existsSync(f + ".uses.lock"), false, "the lock is given back");
  assert.deepEqual(JSON.parse(readFileSync(f + ".uses", "utf8")), { 0: 1 }, "and its use is counted");
  // The next worker gets the lock at once and the next rule.
  const rb = await worker(f, "Step M1/a: go").done;
  assert.deepEqual([rb.code, rb.signal], [0, null]);
  assert.ok(rb.ms < 5_000, `no 10 s wait for a lock nobody holds (${rb.ms} ms)`);
  assert.deepEqual(JSON.parse(readFileSync(f + ".uses", "utf8")), { 0: 1, 1: 1 });
});

test("ended while it sleeps: \"onTerm\" is its exit code, and without it the fake worker dies of the signal", async () => {
  for (const [rule, want] of [[{ onTerm: 0 }, [0, null]], [{ onTerm: 3 }, [3, null]], [{}, [null, "SIGTERM"]]] as const) {
    const f = script([{ match: ".", sleepMs: 30_000, ...rule }]);
    const w = worker(f, "anything");
    await until(() => readFileSync(f + ".log", "utf8").length > 0);   // it is past the lock and on its way to the sleep
    await new Promise((r) => setTimeout(r, 100));
    w.p.kill("SIGTERM");
    const r = await w.done;
    assert.deepEqual([r.code, r.signal], want, JSON.stringify(rule));
    assert.ok(r.ms < 10_000, `ended by the signal, not by the sleep (${r.ms} ms)`);
  }
});
