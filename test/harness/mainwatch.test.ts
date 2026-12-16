// #273: pi's own session has guards while a planning stage is open. The same call with the same result is refused, a
// turn's thinking is held to a worker's limits, and a stage has a budget of turns; autopilot gives up the third time.
// Run: npm test
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import "./setup.ts";
import { project } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";

const until = async (ok: () => boolean, ms = 8000) => { const t = Date.now(); while (!ok() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 25)); return ok(); };
const SED = { toolName: "bash", input: { command: "sed -n '195,215p' docs/releases/3.1.txt 2>/dev/null" } };
const blocked = (out: any[]) => out.find((x) => x?.block)?.reason || "";

async function planning(settings: Record<string, unknown>, autopilot = false) {
  const dir = project({ "factory/settings.json": JSON.stringify(settings) });
  useFakeWorker([], dir);
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  process.env.PI_FACTORY_NO_WINDOW = "1";
  try { await f.factory(`new ${autopilot ? "--autopilot " : ""}a greeting module`, c); } finally { delete process.env.PI_FACTORY_NO_WINDOW; }
  return { dir, f, c };
}

test("in a planning stage the same call with the same result is refused the fourth time, and free again after a write", async () => {
  const { dir, f, c } = await planning({});
  for (let i = 0; i < 3; i++) { assert.equal(blocked(await f.emit("tool_call", SED, c)), ""); await f.emit("tool_result", { ...SED, content: [{ type: "text", text: "Validators" }] }, c); }
  assert.match(blocked(await f.emit("tool_call", SED, c)), /^You made this same call 3 times in this stage and got the same result every time/);
  assert.deepEqual(events(dir, "regulated").filter((e) => e.rule === "same-call").map((e) => [e.stage, e.command]), [["interview", SED.input.command]]);
  await f.emit("tool_result", { toolName: "write", input: { path: "factory/draft/NOTES.md" }, content: [{ type: "text", text: "ok" }] }, c);
  assert.equal(blocked(await f.emit("tool_call", SED, c)), "");
});

test("a planning stage that uses up its turns is interrupted and says so; turned off in the settings nothing happens", async () => {
  const { dir, f, c } = await planning({ planning: { turns: 3 } });
  for (let i = 0; i < 3; i++) await f.emit("turn_end", { message: { usage: { output: 10 } } }, c);
  assert.deepEqual(events(dir, "main-held").map((e) => [e.kind, e.stage, e.why]), [["budget", "interview", "3 turns (the limit of a planning stage is 3)"]]);
  assert.equal(f.aborted(), 1);
  assert.match(f.notes.at(-1)!.text, /^factory: pi's own session was interrupted in planning stage interview: the stage used 3 turns \(the limit of a planning stage is 3\)\. Nothing was lost: say "go on" in Chat$/);
  const off = await planning({ planning: false });
  for (let i = 0; i < 200; i++) await off.f.emit("turn_end", { message: { usage: { output: 10 } } }, off.c);
  for (let i = 0; i < 5; i++) { assert.equal(blocked(await off.f.emit("tool_call", SED, off.c)), ""); await off.f.emit("tool_result", { ...SED, content: "x" }, off.c); }
  assert.deepEqual(events(off.dir, "main-held"), []);
});

test("thinking in a loop in a planning stage is interrupted; on autopilot pi is told to finish the stage twice, then autopilot gives up and says why", { timeout: 60_000 }, async () => {
  const { dir, f, c } = await planning({ thinking: { stopAt: 100 } }, true);
  const think = () => f.emit("message_update", { assistantMessageEvent: { type: "thinking_delta", delta: "Let me reconsider. ".repeat(6) }, message: null }, c);
  for (let i = 1; i <= 3; i++) {
    await think();
    assert.equal(events(dir, "main-held").length, i, `interruption ${i}`);
    await f.emit("agent_settled", { aborted: true }, c);
    if (i < 3) assert.ok(await until(() => f.sent.filter((x: any) => /^Your last turn was interrupted by the harness\. Do not start over/.test(x.text)).length === i, 5000), `told to finish, time ${i}`);
  }
  assert.equal(f.aborted(), 3);
  assert.ok(await until(() => events(dir, "autopilot-gave-up").length === 1));
  assert.match(events(dir, "autopilot-gave-up")[0].why, /^pi's own session was interrupted 3 times in one stage: pi's own session was interrupted in planning stage \w+: it thought for 114 characters in one turn without doing anything \(the limit is 100\)/);
  assert.deepEqual(events(dir, "autopilot").filter((e) => e.point === "main session held").map((e) => e.choice), ["tell pi to finish the stage", "tell pi to finish the stage"]);
});

test("interruptions are counted for one stage: two in a stage that then ends and one in the next do not end autopilot (#287)", { timeout: 60_000 }, async () => {
  const { dir, f, c } = await planning({ thinking: { stopAt: 100 } }, true);
  const think = () => f.emit("message_update", { assistantMessageEvent: { type: "thinking_delta", delta: "Let me reconsider. ".repeat(6) }, message: null }, c);
  const told = () => f.sent.filter((x: any) => /^Your last turn was interrupted by the harness/.test(x.text)).length;
  for (let i = 1; i <= 2; i++) { await think(); await f.emit("agent_settled", { aborted: true }, c); assert.ok(await until(() => told() === i, 5000), `told to finish, time ${i}`); }
  writeFileSync(join(dir, "factory/draft/DECISIONS.md"), "## Decisions\n1. a\n2. b\n3. c\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nNone\n");
  await f.factory("next", c);
  await think(); await f.emit("agent_settled", { aborted: true }, c);
  assert.deepEqual(events(dir, "main-held").map((e) => e.stage), ["interview", "interview", "contract"]);
  assert.ok(await until(() => told() === 3, 5000), "told to finish the next stage too");
  assert.deepEqual(events(dir, "autopilot-gave-up"), []);
});
