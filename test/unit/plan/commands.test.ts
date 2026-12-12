// Acceptance for #15: fillCommand in commands.ts fills {args} into a command template for bash.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// The module is new: loaded by a path the type checker does not follow, so a missing module fails the tests with an assertion.
const path = "../../../src/plan/commands.ts";
const mod: any = await import(path).catch(() => ({}));
const fill = (run: string, args: string): string => { assert.equal(typeof mod.fillCommand, "function", "commands.ts exports fillCommand"); return mod.fillCommand(run, args); };
const bash = (line: string) => { const r = spawnSync("bash", ["-c", line], { encoding: "utf8", env: { ...process.env, HOME: "/home/someone" } }); return { code: r.status, out: r.stdout }; };

test("[R1] an argument with a quote reaches a bare {args}", () => {
  assert.deepEqual(bash(fill("echo hi {args}", "it's")), { code: 0, out: "hi it's\n" });
});
test("[R2] words of the arguments are separate arguments", () => {
  assert.deepEqual(bash(fill("echo {args}", "a b")), { code: 0, out: "a b\n" });
  assert.deepEqual(bash(fill("printf '[%s]' {args}", "a b")), { code: 0, out: "[a][b]" });
});
test("[R3] shell characters in an argument are literal and run nothing", () => {
  assert.deepEqual(bash(fill("echo {args}", "$HOME;ls|wc *")), { code: 0, out: "$HOME;ls|wc *\n" });
  assert.deepEqual(bash(fill("echo {args}", "`echo bad` $(echo bad)")), { code: 0, out: "`echo bad` $(echo bad)\n" });
});
test("[R4] no arguments: a bare {args} becomes nothing", () => {
  assert.equal(fill("node factory/acceptance/{args}", ""), "node factory/acceptance/");
  assert.equal(fill("echo {args}", "   "), "echo ");
});
test("[R5] every {args} is filled", () => {
  assert.equal(fill("echo {args} {args}", "a"), "echo 'a' 'a'");
});
test("[R6] a bare word is quoted as one shell word", () => {
  assert.equal(fill("ls {args}", "a"), "ls 'a'");
});
test("[R7] a template without {args} is unchanged", () => {
  assert.equal(fill("npm test", "x y"), "npm test");
});
test("[R8] '{args}' keeps today's escaping", () => {
  assert.equal(fill("echo hi '{args}'", "it's"), "echo hi 'it'\\''s'");
  assert.deepEqual(bash(fill("echo hi '{args}'", "it's")), { code: 0, out: "hi it's\n" });
});
