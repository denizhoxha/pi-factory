import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { renameSync, utimesSync } from "node:fs";
import { project, read, write } from "../helpers.ts";
import { APPROVED_COPY, SNAPSHOTS, buildHtml, buildState, readEvents, readJsonl, runAlive, snapshot, snapshotNames } from "../../ui.ts";

test("buildHtml inlines the state into the window page, safe against closing tags", () => {
  const html = buildHtml({ a: "</script><b>&" });
  assert.ok(html.includes('{"a":"\\u003c/script\\u003e\\u003cb\\u003e\\u0026"}'));
  assert.ok(!html.includes("__INLINE_DATA__"));
  assert.equal(SNAPSHOTS, "factory/.snapshots"); assert.equal(APPROVED_COPY, "factory/.approved");
});

test("snapshot copies the working files, not factory/, dot folders or big files", () => {
  const dir = project({ "a.js": "1", "src/b.js": "2", "factory/plan.json": "{}", ".git/x": "", "node_modules/m.js": "", ".env": "s", "big.bin": "x".repeat(1_000_001) });
  snapshot(dir, "base"); snapshot(dir, "M1");
  write(dir, { "c.js": "3" }); snapshot(dir, "M1");
  const snap = join(dir, SNAPSHOTS, "M1");
  assert.equal(read(snap, "a.js"), "1"); assert.equal(read(snap, "src/b.js"), "2"); assert.equal(read(snap, "c.js"), "3");
  for (const f of ["factory", ".git", "node_modules", ".env", "big.bin"]) assert.equal(existsSync(join(snap, f)), false, f);
  mkdirSync(join(dir, SNAPSHOTS, ".tmp"));
  assert.deepEqual(snapshotNames(dir).sort(), ["M1", "base"]);
  assert.deepEqual(snapshotNames(project()), []);
});

test("runAlive: true only for another live process named in the lock", async () => {
  const dir = project();
  assert.equal(runAlive(dir), false, "no lock");
  write(dir, { "factory/.run.lock": "not json" }); assert.equal(runAlive(dir), false);
  write(dir, { "factory/.run.lock": JSON.stringify({}) }); assert.equal(runAlive(dir), false);
  write(dir, { "factory/.run.lock": JSON.stringify({ pid: process.pid }) }); assert.equal(runAlive(dir), false, "this process");
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"]);
  write(dir, { "factory/.run.lock": JSON.stringify({ pid: child.pid }) }); assert.equal(runAlive(dir), true);
  child.kill(); await new Promise((r) => child.on("exit", r));
  assert.equal(runAlive(dir), false, "the process is gone");
});

test("readJsonl reads only what was appended, keeps a torn last line for later, and starts over on a new file", () => {
  const dir = project(); const f = join(dir, "log.jsonl");
  assert.deepEqual(readJsonl(f), []);
  writeFileSync(f, '{"n":1}\n{"n":2}\nnot json\n\n{"n":');
  assert.deepEqual(readJsonl(f), [{ n: 1 }, { n: 2 }]);
  appendFileSync(f, '3}\n');
  assert.deepEqual(readJsonl(f), [{ n: 1 }, { n: 2 }, { n: 3 }]);
  assert.deepEqual(readJsonl(f), [{ n: 1 }, { n: 2 }, { n: 3 }], "nothing new");
  writeFileSync(f, '{"n":9}\n');
  assert.deepEqual(readJsonl(f), [{ n: 9 }], "a file that shrank is read again");
  writeFileSync(f, '{"n":8}\n'); const now = new Date(Date.now() + 5000);
  utimesSync(f, now, now);
  assert.deepEqual(readJsonl(f), [{ n: 8 }], "same size, newer: read again");
  writeFileSync(f + ".new", "{\"no\":\"end\"}"); renameSync(f + ".new", f);
  assert.deepEqual(readJsonl(f), [], "a replaced file is read from the start; a line without its newline waits");
});

test("buildState: milestones, attempts, the active milestone and the refused commands", () => {
  const dir = project();
  const T = Date.parse("2026-01-01T00:00:00Z"); const at = (m: number) => new Date(T + m * 60000).toISOString();
  const ev = [
    { at: at(0), event: "run", milestone: "M1" },
    { at: at(1), event: "worker", milestone: "M1", tokensOut: 100, ms: 60000 },
    { at: at(1), event: "worker", milestone: "M1" },
    { at: at(1), event: "worker", milestone: "ZZ" },
    { at: at(2), event: "regulated", rule: "not-allowed", head: "curl", command: "curl x" },
    { at: at(2), event: "regulated", rule: "not-allowed", head: "curl" },
    { at: at(2), event: "regulated", rule: "not-allowed", head: "wget" },
    { at: at(2), event: "blocked", path: "factory/plan.json" },
    { at: at(2), event: "lint", file: "a.js" },
    { at: at(3), event: "gate", milestone: "M1", pass: false, by: "harness", tokensOut: 500, turns: 4, out: "red", attempt: 1 },
    { at: at(4), event: "budget", milestone: "M1" }, { at: at(4), event: "budget", milestone: "ZZ" },
    { at: at(5), event: "gate", milestone: "M1", pass: true, by: "harness", tokensOut: 400, turns: 6 },
    { at: at(6), event: "gate", milestone: "M2", pass: false, by: "harness-scan", out: "m2 red" },
    { at: at(6), event: "gate", milestone: "ZZ", pass: false },
    { at: at(7), event: "check", command: "x".repeat(200) },
    { at: at(7), event: "plan", problems: ["p1"] },
    { at: at(7), event: "note", summary: "s", reason: "r" },
    { at: at(7), event: "note2", reason: "r" },
    { at: at(7), event: "note3", rule: "rr" },
    { at: at(7), event: "note4", file: "f" },
    { at: at(7), event: "note5" },
    { at: at(7), event: "hook-failed", on: "approved", why: "exit 3" }, { at: at(7), event: "hook-refused", why: "licences exited 1" },
  ];
  write(dir, { "factory/progress.jsonl": ev.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  const plan = { name: "demo", maxAttempts: 4, milestones: [{ id: "M1", goal: "g1", gate: "x" }, { id: "M2", goal: "g2", gate: "y" }],
    lint: [{}], rules: [{}, {}], commands: { gates: {} }, humanGates: ["h"], budget: { tokens: 1 } };
  const s = buildState(dir, plan, { running: true, scanning: false, current: 1, approvals: { ok: true, problems: [] } });
  assert.equal(s.name, "demo"); assert.equal(s.currentId, "M2"); assert.equal(s.elsewhere, false);
  const [m1, m2] = s.milestones;
  assert.deepEqual([m1.status, m1.attempts, m1.workers, m1.tokensOut, m1.turns, m1.blocked, m1.lint, m1.budget, m1.out], ["green", 2, 2, 100 + 500 + 0, 6, 4, 1, 1, "red"]);
  assert.equal(Math.round(m1.minutes), 1 + 3 + 2);
  assert.deepEqual([m2.status, m2.attempts, m2.out], ["red", 0, "m2 red"]);
  assert.ok(m2.sinceMin > 0);
  assert.deepEqual(s.features, { lint: 1, rules: 2, commands: ["gates"], allowed: s.features.allowed, refused: ["curl ×2", "wget"] });
  assert.equal(s.events.length, ev.length);
  const text = Object.fromEntries(s.events.map((e: any) => [e.event, e.text]));
  assert.equal(text.regulated, "not-allowed"); assert.equal(text.blocked, "factory/plan.json"); assert.equal(text.lint, "a.js");
  assert.equal(text.check.length, 140); assert.equal(text.plan, "p1"); assert.equal(text.note, "s"); assert.equal(text.note2, "r"); assert.equal(text.note3, "rr"); assert.equal(text.note4, "f"); assert.equal(text.note5, "");
  assert.equal(text["hook-failed"], "approved: exit 3"); assert.equal(text["hook-refused"], "licences exited 1");
  assert.equal(s.events[4].text, "not-allowed: curl x");
  assert.deepEqual([s.humanGates, s.maxAttempts, s.budget], [["h"], 4, { tokens: 1 }]);
});

test("buildState: a run held by another live process is shown as elsewhere", () => {
  const dir = project();
  const T = new Date().toISOString();
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"]);
  write(dir, { "factory/progress.jsonl": [{ at: T, event: "gate", milestone: "M1", pass: false, by: "harness" }, { at: T, event: "stop" }, { at: T, event: "run" }, { at: T, event: "gate", milestone: "M1", pass: false, by: "human" }].map((e) => JSON.stringify(e)).join("\n") + "\n",
    "factory/.run.lock": JSON.stringify({ pid: child.pid }) });
  const plan = { name: "x", milestones: [{ id: "M1", goal: "g", gate: "x" }] };
  const s = buildState(dir, plan, { running: false, scanning: true, current: -1, approvals: { ok: false, problems: ["p"] } });
  child.kill();
  assert.equal(s.elsewhere, true); assert.equal(s.currentId, "M1"); assert.equal(typeof s.milestones[0].sinceMin, "number");
  assert.deepEqual([s.milestones[0].attempts, s.milestones[0].tokensOut, s.milestones[0].turns, s.milestones[0].minutes], [1, 0, 0, 0]);
  assert.deepEqual([s.budget, s.humanGates, s.features.commands, s.features.lint, s.features.rules], [null, [], [], 0, 0]);
  const empty = buildState(project(), plan, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] } });
  assert.deepEqual([empty.elsewhere, empty.currentId], [false, ""]);
  assert.equal(buildState(dir, plan, { running: true, scanning: true, current: -1, approvals: { ok: true, problems: [] } }).currentId, "");
  assert.deepEqual(readEvents(project()), []);
});
