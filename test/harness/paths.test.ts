// #241 and #242: the three paths. A bug report takes the fix path (one failing test, a short note, the fix, one review),
// a small change the light path, everything else the full path; triage reads the request and the code and chooses, the
// person can name the path, and a task that turns out to be more than its path goes up to the full one.
// The main pi session is played by the test; every agent the harness starts is the fake worker.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { makeProject, plan } from "./setup.ts";
import { project, write } from "../helpers.ts";
import { events, loadHarness, useFakeWorker, type FakePi } from "./fake-pi.ts";

process.env.PI_FACTORY_AUTOPILOT_RETRY_MS = "10";
process.env.PI_FACTORY_NO_WINDOW = "1";   // no window in these tests, so none is left open to keep the process alive

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" }).trim();
function repo(files: Record<string, string>): string {
  const dir = project(files);
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "start");
  return dir;
}
const NODE_PROJECT = {
  "package.json": JSON.stringify({ name: "greet", type: "module", scripts: { test: "for f in test/*.test.mjs; do node $f || exit 1; done" } }, null, 2) + "\n",
  "src/greet.mjs": "export const greet = (name) => `Hello, ${name}!`;\n",
  // Plain scripts, not node:test: inside this test process a nested node:test run would report to this runner instead of exiting non-zero.
  "test/greet.test.mjs": 'import assert from "node:assert/strict";\nimport { greet } from "../src/greet.mjs";\nassert.equal(greet("Bob"), "Hello, Bob!"); console.log("ok greets");\n',
  "README.md": "# greet\n",
};
const BUG = 'greet("") returns "Hello, !" but it should return "Hello, stranger!"';
const REPRO = 'import assert from "node:assert/strict";\nimport { greet } from "../src/greet.mjs";\nassert.equal(greet(""), "Hello, stranger!"); console.log("ok empty name");\n';
const TESTS = JSON.stringify({ run: "node {file}", acceptance: ["test/empty.test.mjs"], characterisation: [], support: [] });
const NOTE = (over: Record<string, string> = {}) => { const s: Record<string, string> = { Bug: `greet("") gives "Hello, !".\nFrom the request: "${BUG.replace(/"/g, "'")}"`, Cause: "`greet` in src/greet.mjs puts the name in without looking at it.", Files: "- `src/greet.mjs`",
  "Must not change": '- greet("Bob") still returns "Hello, Bob!"', "Nearby tests": "`node test/greet.test.mjs`", "New dependencies": "none", "Open decisions": "none", ...over };
  return "# Fix: empty name\n\n" + Object.entries(s).map(([h, t]) => `## ${h}\n${t}\n`).join("\n"); };
const FIXED = 'export const greet = (name) => (name === "" ? "Hello, stranger!" : `Hello, ${name}!`);\n';
const TRIAGE = "^You decide how much planning a request needs";
const answer = (o: Record<string, unknown>) => `I looked.\n${JSON.stringify({ confidence: 80, reasons: [{ label: "Why", text: "as asked" }], files: [], ...o })}`;
const lastNote = (f: FakePi) => f.notes.at(-1)!.text;
const planning = (dir: string) => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8"));
/** The kind of path the project is on, from the flow planning resolved (#269): true on a shorter path, and on the fix path. */
const pathNow = (dir: string): string | undefined => { try { return JSON.parse(readFileSync(join(dir, "factory/flow.resolved.json"), "utf8")).profile; } catch { return undefined; } };
const short = (dir: string) => (pathNow(dir) ? true : undefined);
const onFix = (dir: string) => (pathNow(dir) === "fix" ? true : undefined);
const planOf = (dir: string) => JSON.parse(readFileSync(join(dir, "factory/plan.json"), "utf8"));

/** The main pi session, played by the test, until autopilot ends or `until` says so. */
async function drive(f: FakePi, dir: string, rules: [RegExp, Record<string, string>][], until?: () => boolean, limitMs = 120_000): Promise<string[]> {
  const seen: string[] = []; let done = 0; const t0 = Date.now(); const c = f.ctx(dir, { hasUI: true });
  while (Date.now() - t0 < limitMs) {
    if (events(dir).some((e) => e.event === "autopilot-done" || e.event === "autopilot-gave-up") || until?.()) break;
    if (f.sent.length > done) {
      const text = f.sent[done++].text; seen.push(text);
      const hit = rules.find(([re]) => re.test(text)); if (hit) write(dir, hit[1]);
      await f.emit("message_end", { message: { role: "assistant", content: [{ type: "text", text: "Done." }], stopReason: "stop" } }, c);
      await f.emit("agent_settled", {}, c);
      continue;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  return seen;
}

test("a bug report on autopilot: triage reads it as a defect, the fix path writes one failing test and a note, code writes the plan, and the fix is delivered after one review", { timeout: 200_000 }, async () => {
  // As the benchmark gives it (#243): the report is in a file, and the request names the file.
  const dir = repo({ ...NODE_PROJECT, "ISSUE.md": `# The issue\n\n${BUG}\n` });
  const w = useFakeWorker([
    { match: TRIAGE, text: answer({ kind: "defect", path: "fix" }) },
    { match: "^You decide in place of the person", text: "ACCEPT" },
    { match: "^Step M1/fix:", write: { "src/greet.mjs": FIXED }, text: "DONE" },
    { match: "^You are the reviewer", text: "NOTE: fine" },
  ], join(dir, "..", "scratch"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory("new --autopilot Resolve the issue described in ISSUE.md", c);
  const seen = await drive(f, dir, [[/^# Fix a bug/, { "test/empty.test.mjs": REPRO, "factory/tests.json": TESTS, "factory/CONTRACT.md": NOTE() }]]);
  const ended = events(dir).filter((e) => /^autopilot-(done|gave-up|off)$/.test(e.event));
  assert.deepEqual(ended.map((e) => e.event), ["autopilot-done"], JSON.stringify([ended, events(dir, "autopilot").map((e) => `${e.point}:${e.choice}`), planning(dir).problems]));
  // Triage chose, and said what it read.
  assert.deepEqual(events(dir, "triage").map((e) => [e.kind, e.path, e.forced]), [["defect", "fix", undefined]]);
  assert.deepEqual(events(dir, "path").map((e) => [e.path, e.kind, e.by]), [["fix", "defect", "triage"]]);
  assert.match(f.notes.find((n) => /^factory: this reads as a defect/.test(n.text))!.text, /^factory: this reads as a defect\. Path: fix\.\n- Why: as asked\nTo take another path: \/factory new --fix \| --light \| --light-change \| --change <idea>$/);
  assert.equal(w.log().find((l: any) => new RegExp(TRIAGE).test(l.first))!.readonly, true);
  // One planning stage, and no Discovery, interview, contract or plan stage.
  assert.deepEqual(events(dir, "planning").map((e) => [e.stage, e.path, e.mode]), [["fix", "fix", "change"], ["approve", undefined, undefined]]);
  assert.match(seen[0], /^# Fix a bug\n\nThe report: \*\*Resolve the issue described in ISSUE\.md\*\*/);
  assert.match(seen[0], /at most 60 lines[\s\S]*At most 4\.[\s\S]*## Nobody is at the keyboard/);
  assert.equal(seen.some((t) => /^# Planning stage/.test(t)), false);
  assert.equal(existsSync(join(dir, "factory/DISCOVERY.md")), false);
  // The plan is the one code wrote from the note: one step, the reproducing test as the gate, the nearby tests as the baseline, one review.
  const p = planOf(dir);
  assert.deepEqual([p.mode, pathNow(dir), p.checker, p.maxAttempts, p.budget, p.cap], ["change", "fix", false, 2, { minutes: 20, turns: 30, tokens: 30000, maxOverruns: 1 }, { runTokens: 150000 }]);
  assert.deepEqual(p.milestones, [{ id: "M1", goal: 'greet("") gives "Hello, !".', gate: "node 'test/empty.test.mjs'", steps: [{ id: "fix", goal: "Fix the cause the note names, so that the reproducing test passes and the nearby tests stay green. Change nothing else", files: ["src/greet.mjs"] }] }]);
  // The one review is the flow's build stage, not the plan's.
  const resolved = JSON.parse(readFileSync(join(dir, "factory/flow.resolved.json"), "utf8"));
  assert.deepEqual([p.baseline, p.pipeline, resolved.pipeline.add.map((s: any) => [s.id, s.fixCycles, s.rounds])], [{ run: "node test/greet.test.mjs" }, [], [["review", 1, 1]]]);
  // Delivered on the factory's branch, with the nearby tests green and the review run once.
  assert.equal(readFileSync(join(dir, "src/greet.mjs"), "utf8"), FIXED);
  assert.match(git(dir, "branch", "--show-current"), /^factory\//);
  assert.equal(events(dir, "baseline").at(-1).pass, true);
  assert.equal(w.log().filter((l: any) => /^You are the reviewer/.test(l.first)).length, 1);
  assert.ok(existsSync(join(dir, "factory/CHANGE.md")));
});

test("the fix path with a person: /factory fix, the note checked by code, one approval, and a note that says it is more than a fix leads to the full path", { timeout: 120_000 }, async () => {
  const dir = repo(NODE_PROJECT);
  const w = useFakeWorker([], join(dir, "..", "scratch"));
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory("full", c);
  assert.equal(lastNote(f), "factory: no fix or light plan is open here whose task could take a bigger path");
  await f.factory("fix", c);
  assert.match(lastNote(f), /^factory: say what to do, e\.g\. \/factory fix <the request>$/);
  await f.factory(`fix ${BUG}`, c);
  assert.deepEqual([planning(dir).stage, onFix(dir), planning(dir).mode], ["fix", true, "change"]);
  assert.deepEqual(events(dir, "path").map((e) => [e.path, e.by]), [["fix", "person"]]);
  assert.equal(w.log().length, 0, "a path the person names needs no triage");
  assert.match(f.sent.at(-1)!.text, /How the project runs its tests: /);
  assert.doesNotMatch(f.sent.at(-1)!.text, /Nobody is at the keyboard/);
  // The fix path writes a test and a note, never the project's code.
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  assert.match((await call("edit", { path: "src/greet.mjs" })).reason, /^src\/greet\.mjs is a file of the project, and planning never changes the project's code/);
  assert.equal(await call("write", { path: "test/empty.test.mjs" }), undefined);
  // Nothing written yet; then a test that passes already (it reproduces nothing).
  await f.factory("next", c);
  assert.match(lastNote(f), /CONTRACT\.md/);
  write(dir, { "test/empty.test.mjs": REPRO.replace("Hello, stranger!", "Hello, !"), "factory/tests.json": TESTS, "factory/CONTRACT.md": NOTE({ Bug: 'greet("") gives "Hello, !".' }) });
  await f.factory("next", c);
  assert.match(planning(dir).problems.join("\n"), /test\/empty\.test\.mjs passes although nothing is changed yet, so it does not reproduce the bug/);
  // Failing test first: a note whose test does not fail yet is not approved, by a person or by anyone.
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  assert.match(lastNote(f), /^factory: cannot approve, the fix note did not pass its check:\n- test\/empty\.test\.mjs passes although nothing is changed yet/);
  assert.equal(existsSync(join(dir, "factory/approvals.json")), false);
  // More than a fix: five files. The person is told, and nothing is repaired by pi.
  write(dir, { "test/empty.test.mjs": REPRO, "factory/CONTRACT.md": NOTE({ Bug: 'greet("") gives "Hello, !".', Files: ["a", "b", "c", "d", "e"].map((x) => `- \`src/${x}.mjs\``).join("\n") }) });
  await f.factory("next", c);
  assert.equal(planning(dir).leaves, "the note names 5 files to change (src/a.mjs, src/b.mjs, src/c.mjs, src/d.mjs, src/e.mjs), and a fix changes at most 4");
  assert.deepEqual(events(dir, "path-exit").map((e) => [e.from, e.why]), [["fix", "the note names 5 files to change (src/a.mjs, src/b.mjs, src/c.mjs, src/d.mjs, src/e.mjs), and a fix changes at most 4"]]);
  // #278: the reason is a fact, and code names where the task can go: the light path takes five files, the full path anything.
  assert.deepEqual([planning(dir).leave.kind, planning(dir).leave.count, events(dir, "path-exit")[0].kind, events(dir, "path-exit")[0].to], ["files", 5, "files", ["light-change", "full"]]);
  // More than a fix is decided by code, and it is not approved around either.
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  assert.match(lastNote(f), /^factory: cannot approve, the fix note did not pass its check:\n- This is more than a fix: the note names 5 files to change \(src\/a\.mjs, src\/b\.mjs, src\/c\.mjs, src\/d\.mjs, src\/e\.mjs\), and a fix changes at most 4\. It needs a bigger path/);
  write(dir, { "factory/CONTRACT.md": NOTE({ Bug: 'greet("") gives "Hello, !".', Files: "- `src/greet.mjs`\n- `package.json`" }) });
  await f.factory("next", c);
  assert.equal(planning(dir).leaves, "it changes package.json, a file that declares the project's dependencies");
  assert.deepEqual([events(dir, "path-exit").at(-1).kind, events(dir, "path-exit").at(-1).to], ["dependency", ["full"]], "a dependency is the full path's alone");
  assert.ok(f.notes.some((n) => /a file that declares the project's dependencies\. Take the full path with \/factory full, or change the note\.$/.test(n.text)));
  assert.equal(events(dir, "auto-fix").length, 0, "pi is not asked to squeeze the task into the path");
  assert.ok(f.notes.some((n) => /^factory: this is more than a fix: the note names 5 files to change \(src\/a\.mjs, src\/b\.mjs, src\/c\.mjs, src\/d\.mjs, src\/e\.mjs\), and a fix changes at most 4\. Take the light-change path with \/factory bigger, or the full path with \/factory full, or change the note\.$/.test(n.text)), f.notes.map((n) => n.text).join("\n"));
  // #253: one file, explained with code in backticks (the note of the first watched task): still one file, and still a fix.
  write(dir, { "factory/CONTRACT.md": NOTE({ Bug: 'greet("") gives "Hello, !".', Files: '`src/greet.mjs`\n\nIn `greet`, compute `const who = name === "" ? "stranger" : name` once; return\n`Hello, ${who}!` (the template itself, not `"Hello, " + who`), so `greet("")`\n`greets.a.stranger` too.' }) });
  await f.factory("next", c);
  assert.deepEqual([planning(dir).problems, planning(dir).leaves, planOf(dir).milestones[0].steps[0].files], [[], undefined, ["src/greet.mjs"]]);
  // The note as it should be: the check passes and the plan is code's.
  write(dir, { "factory/CONTRACT.md": NOTE({ Bug: 'greet("") gives "Hello, !".' }) });
  await f.factory("next", c);
  assert.equal(lastNote(f), "factory: now in Approve. Read the contract, the tests and the plan, then run /factory approve.");
  assert.deepEqual([planning(dir).problems, planning(dir).leaves], [[], undefined]);
  assert.equal(planOf(dir).milestones[0].gate, "node 'test/empty.test.mjs'");
  // The person still prefers the full path: the attempt is put away, its untracked test deleted, and Discovery starts with the same request.
  await f.factory("full", c);
  assert.deepEqual(events(dir, "path-left").map((e) => [e.from, e.to, e.why]), [["fix", "full", "you chose the full path"]]);
  assert.equal(existsSync(join(dir, "test/empty.test.mjs")), false);
  assert.equal(existsSync(join(dir, "factory/tests.json")), false);
  assert.ok(existsSync(join(dir, events(dir, "path-left")[0].archived, "CONTRACT.md")));
  assert.deepEqual([planning(dir).stage, planning(dir).mode, onFix(dir), planning(dir).idea], ["discovery", "change", undefined, BUG]);
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 1 of 7: Discovery/);
});

test("the fix path is for an existing project on a clean tree", async () => {
  const plain = project({ "src/app.js": "x" });
  useFakeWorker([], join(plain, "..", "scratch"));
  const f = await loadHarness();
  await f.factory("fix the total is wrong", f.ctx(plain));
  assert.match(lastNote(f), /^factory: the fix path is for an existing project, and this folder is not one the factory can change \(.+\)\. Use \/factory new instead$/);
  const dir = repo(NODE_PROJECT); write(dir, { "src/greet.mjs": "export const greet = () => 1;\n" });
  const g = await loadHarness();
  await g.factory("fix the total is wrong", g.ctx(dir));
  assert.match(lastNote(g), /^factory: cannot start a fix on a dirty working tree\. Commit or stash these first, the factory never commits them: src\/greet\.mjs$/);
  assert.deepEqual(events(dir, "dirty").map((e) => e.files), [["src/greet.mjs"]]);
});

test("on autopilot a fix that needs a decision nobody made leaves the fix path: the full path starts with the same request, once", { timeout: 120_000 }, async () => {
  const dir = repo(NODE_PROJECT);
  useFakeWorker([{ match: TRIAGE, text: answer({ kind: "defect", path: "fix" }) }, { match: "^You decide in place of the person", text: "ACCEPT" }], join(dir, "..", "scratch"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory(`new --autopilot ${BUG}`, c);
  const seen = await drive(f, dir, [[/^# Fix a bug/, { "test/empty.test.mjs": REPRO, "factory/tests.json": TESTS, "factory/CONTRACT.md": NOTE({ "Open decisions": "- Should an empty name be an error instead of a greeting?" }) }]],
    () => f.sent.some((m) => /^# Planning stage 1 of 7: Discovery/.test(m.text)));
  assert.ok(seen.length >= 1);
  assert.deepEqual(events(dir, "path-exit").map((e) => e.why), ["a design decision is not settled (Should an empty name be an error instead of a greeting?)"]);
  assert.deepEqual(events(dir, "path-left").map((e) => [e.from, e.to, e.why]), [["fix", "full", "a design decision is not settled (Should an empty name be an error instead of a greeting?)"]]);
  assert.deepEqual(events(dir, "autopilot").filter((e) => e.point === "path").map((e) => e.choice), ["leave the fix path for the full path"]);
  assert.equal(events(dir, "autopilot-on").length, 1, "autopilot stays on across the change of path");
  assert.equal(events(dir, "auto-fix").length, 0, "a task that is more than its path is not pi's to repair");
  assert.deepEqual([planning(dir).stage, planning(dir).mode, planning(dir).idea], ["discovery", "change", BUG]);
  assert.equal(existsSync(join(dir, "test/empty.test.mjs")), false, "the change starts on a clean tree");
  await f.factory("autopilot off", c);
});

test("triage chooses the path of /factory new: a small change goes light, a large one full, a vague one asks, and a flag names the path without triage", { timeout: 120_000 }, async () => {
  // A product the factory built: its tests are in factory/acceptance/.
  const dir = makeProject(plan(), { "src/app.js": "x" });
  const says = (o: Record<string, unknown>) => { const w = useFakeWorker([{ match: TRIAGE, text: answer(o) }], dir); return () => w.log().filter((l: any) => new RegExp(TRIAGE).test(l.first)).length; };
  const f = await loadHarness(); const c = f.ctx(dir);
  const last = () => { const e = events(dir, "path").at(-1); return [e.path, e.kind, e.by]; };
  let triaged = says({ kind: "change", path: "light" });
  await f.factory("new add a button", c);
  assert.deepEqual([planning(dir).stage, short(dir), onFix(dir)], ["light", true, undefined]);
  assert.deepEqual([last(), triaged()], [["light", "change", "triage"], 1]);
  // A defect in a product the factory built has no fix path (that one is for a project with tests of its own): light fixes it.
  triaged = says({ kind: "defect", path: "fix" });
  await f.factory("new the button is red", c);
  assert.deepEqual([short(dir), onFix(dir), last()], [true, undefined, ["light", "defect", "triage"]]);
  assert.equal(events(dir, "triage").at(-1).forced, "it suggested fix, but this is not a project with tests of its own; here the light path takes a defect");
  // A large change is planned in full.
  triaged = says({ kind: "change", path: "full" });
  await f.factory("new add accounts and a login", c);
  assert.deepEqual([planning(dir).stage, short(dir), last(), triaged()], ["interview", undefined, ["full", "change", "triage"], 1]);
  // A request too vague to plan starts nothing: the person is asked to say more.
  triaged = says({ kind: "change", path: "talk" });
  const before = readFileSync(join(dir, "factory/planning.json"), "utf8");
  await f.factory("new make it better", c);
  assert.equal(lastNote(f), "factory: the request is not clear enough to plan yet. Say more about it, or name a path yourself.");
  assert.deepEqual([readFileSync(join(dir, "factory/planning.json"), "utf8"), last()], [before, ["talk", "change", "triage"]]);
  // No usable answer says nothing about the size of the task (#286): the smallest path this folder allows, which a larger task leaves by itself.
  useFakeWorker([{ match: TRIAGE, text: "I cannot say." }], dir);
  await f.factory("new something", c);
  assert.deepEqual([planning(dir).stage, last()[0], last()[2], events(dir, "triage").at(-1).forced], ["light", "light", "triage", "no answer: its answer was not in the asked form"]);
  // A flag names the path: no triage runs.
  triaged = says({ kind: "change", path: "full" });
  await f.factory("new --full a second product", c);
  assert.deepEqual([planning(dir).stage, short(dir)], ["interview", undefined]);
  await f.factory("new --light add a button", c);
  assert.deepEqual([planning(dir).stage, short(dir), last()], ["light", true, ["light", undefined, "person"]]);
  await f.factory("new --fix the button is red", c);
  assert.match(lastNote(f), /^factory: the fix path is for an existing project/);
  assert.deepEqual(last(), ["light", undefined, "person"], "a path that may not start here was not taken, and the log does not say it was");
  await f.factory("new --change add a page", c);
  assert.equal(triaged(), 0);
});

test("triage in a project with tests of its own: a small change takes the light path for existing projects (#278), and with nobody to talk to a vague request is planned in full", { timeout: 120_000 }, async () => {
  const dir = repo(NODE_PROJECT);
  useFakeWorker([{ match: TRIAGE, times: 1, text: answer({ kind: "change", path: "light" }) }, { match: TRIAGE, times: 1, text: answer({ kind: "defect", path: "light" }) }, { match: TRIAGE, text: answer({ kind: "change", path: "talk" }) }], join(dir, "..", "scratch"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory("new rename the greeting", c);
  assert.equal(events(dir, "triage").at(-1).forced, "it suggested light, but this project has tests of its own, and the factory did not build it; here the light-change path takes a change");
  assert.deepEqual([planning(dir).stage, planning(dir).mode, pathNow(dir), JSON.parse(readFileSync(join(dir, "factory/flow.resolved.json"), "utf8")).id], ["light", "change", "light", "light-change"]);
  assert.match(f.sent.at(-1)!.text, /^# A small change to an existing project\n\nThe request: \*\*rename the greeting\*\*[^]*At most 8, in the order they are best built/);
  await f.factory(`new ${BUG}`, c);
  assert.equal(events(dir, "triage").at(-1).forced, "it suggested light, but this project has tests of its own, and the factory did not build it; here the fix path takes a defect");
  assert.deepEqual([planning(dir).stage, onFix(dir)], ["fix", true]);
  await f.factory("new --autopilot make it better", c);
  assert.equal(events(dir, "triage").at(-1).forced, "it found the request too vague to plan, and nobody is here to talk to");
  assert.deepEqual([planning(dir).stage, onFix(dir), events(dir, "path").at(-1).path], ["discovery", undefined, "full"]);
  await f.factory("autopilot off", c);
});

test("a folder with no product in it is planned in full, without triage", async () => {
  const dir = project({});
  const w = useFakeWorker([], dir);
  const f = await loadHarness();
  await f.factory("new a clock", f.ctx(dir));
  assert.deepEqual([planning(dir).stage, w.log().length, events(dir, "path").length], ["interview", 0, 0]);
});

const SMALL = "A script greet.mjs that prints Hello, <name>!";
const LIGHT = { "factory/CONTRACT.md": `## Task\nGreet by name.\n## Not doing\nNo colours.\n## Requirements\n- R1. \`node greet.mjs Ann\` prints \`Hello, Ann!\`. From the request: "${SMALL}"\n`,
  "factory/acceptance/greet.test.mjs": '// [R1]\nimport { execFileSync } from "node:child_process";\nimport { existsSync } from "node:fs";\nif (!existsSync("greet.mjs")) { console.log("FAIL R1: greet.mjs is missing"); process.exit(1); }\nconst out = execFileSync("node", ["greet.mjs", "Ann"], { encoding: "utf8" }).trim();\nconsole.log(out === "Hello, Ann!" ? "PASS R1" : "FAIL R1: " + out); process.exit(out === "Hello, Ann!" ? 0 : 1);\n' };
const lightPlan = (dir: string) => { const pj = planOf(dir); write(dir, { "factory/plan.json": JSON.stringify({ ...pj, name: "greet", milestones: [{ id: "M1", goal: "greet by name", gate: "node factory/acceptance/greet.test.mjs", steps: [{ id: "greet", goal: "write greet.mjs", files: ["greet.mjs"] }] }] }, null, 2) }); };

test("a small change on autopilot takes the light path that triage chose: one stage, one approval, delivered", { timeout: 200_000 }, async () => {
  const dir = project({ "README.md": "# greet\n" });
  useFakeWorker([
    { match: TRIAGE, text: answer({ kind: "change", path: "light" }) },
    { match: "^You decide in place of the person", text: "ACCEPT" },
    { match: "^Step M1/greet:", write: { "greet.mjs": 'console.log(`Hello, ${process.argv[2]}!`);\n' }, text: "DONE" },
    { match: "^You are the reviewer", text: "NOTE: fine" },
  ], join(dir, "..", "scratch"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory(`new --autopilot ${SMALL}`, c);
  const seen: string[] = [];
  seen.push(...await drive(f, dir, [[/^# Light plan|light plan/i, LIGHT]], () => { if (existsSync(join(dir, "factory/CONTRACT.md")) && !planOf(dir).milestones.length) lightPlan(dir); return false; }));
  const ended = events(dir).filter((e) => /^autopilot-(done|gave-up|off)$/.test(e.event));
  assert.deepEqual(ended.map((e) => e.event), ["autopilot-done"], JSON.stringify([ended, events(dir, "autopilot").map((e) => `${e.point}:${e.choice}`), planning(dir).problems, seen.map((t) => t.slice(0, 80))]));
  assert.deepEqual(events(dir, "path").map((e) => [e.path, e.kind, e.by]), [["light", "change", "triage"]]);
  assert.deepEqual(events(dir, "planning").map((e) => e.stage), ["light", "approve"]);
  assert.match(seen[0], /Nobody is at the keyboard/);
  assert.equal(readFileSync(join(dir, "greet.mjs"), "utf8"), 'console.log(`Hello, ${process.argv[2]}!`);\n');
});

test("a light task that outgrows its path while it is built goes up to the full path on autopilot, with the same request", { timeout: 200_000 }, async () => {
  const dir = project({ "README.md": "# greet\n" });
  useFakeWorker([
    { match: TRIAGE, text: answer({ kind: "change", path: "light" }) },
    { match: "^You decide in place of the person", text: "ACCEPT" },
    { match: "^Step M1/greet:", write: { "greet.mjs": 'console.log("Hi");\n' }, text: "DONE", tokens: 200000 },
  ], join(dir, "..", "scratch"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory(`new --autopilot ${SMALL}`, c);
  await drive(f, dir, [[/^# Light plan|light plan/i, LIGHT]], () => { if (existsSync(join(dir, "factory/CONTRACT.md")) && existsSync(join(dir, "factory/plan.json")) && !planOf(dir).milestones.length && short(dir)) lightPlan(dir); return f.sent.some((m) => /^# Planning stage 1 of/.test(m.text)); });
  assert.deepEqual(events(dir).filter((e) => /^autopilot-(done|gave-up|off)$/.test(e.event)), []);
  assert.deepEqual(events(dir, "path-left").map((e) => [e.from, e.to, e.why]), [["light", "full", "it used up the token cap of its path"]]);
  assert.deepEqual(events(dir, "autopilot").filter((e) => e.point === "path").map((e) => e.choice), ["leave the light path for the full path"]);
  // The attempt left a repository behind (the run commits on its own branch), so the same request is planned in full as a change to it.
  assert.deepEqual([planning(dir).stage, planning(dir).mode, short(dir), planning(dir).idea], ["discovery", "change", undefined, SMALL]);
  assert.equal(events(dir, "autopilot-on").length, 1);
  await f.factory("autopilot off", c);
});

test("triage suggests and the person chooses: with somebody at the keyboard nothing starts until a path is picked, and the log says who chose", { timeout: 120_000 }, async () => {
  const dir = repo(NODE_PROJECT);
  useFakeWorker([{ match: TRIAGE, text: answer({ kind: "defect", path: "fix" }) }], join(dir, "..", "scratch"));
  const f = await loadHarness(); const asked: [string, string[]][] = [];
  const ctx = (pick: (o: string[]) => string | undefined) => { const c = f.ctx(dir, { hasUI: true }); c.ui.select = async (q: string, o: string[]) => { asked.push([q, o]); return pick(o); }; return c; };
  await f.emit("session_start", { reason: "startup" }, ctx(() => undefined));
  // No choice: nothing starts.
  await f.factory(`new ${BUG}`, ctx(() => undefined));
  assert.deepEqual(asked.at(-1), ["Triage suggests the fix path. Which path do you take?", ["fix: one failing test, a short note, the fix, one review", "light-change: a one-page note, up to three tests, the change, one review", "full: the interview, the contract, the tests and the plan"]]);
  assert.equal(lastNote(f), "factory: no path chosen, nothing started");
  assert.deepEqual([existsSync(join(dir, "factory/planning.json")), events(dir, "path")], [false, []]);
  // The person overrules the suggestion.
  await f.factory(`new ${BUG}`, ctx((o) => o.at(-1)));
  assert.deepEqual(events(dir, "path").map((e) => [e.path, e.by, e.suggested]), [["full", "person", "fix"]]);
  assert.deepEqual([planning(dir).stage, onFix(dir)], ["discovery", undefined]);
  // The person takes it.
  await f.factory(`new ${BUG}`, ctx((o) => o[0]));
  assert.deepEqual(events(dir, "path").at(-1).by, "triage");
  assert.deepEqual([planning(dir).stage, onFix(dir)], ["fix", true]);
  // In a product the factory built the choice is light or full.
  const built = makeProject(plan(), { "src/app.js": "x" });
  useFakeWorker([{ match: TRIAGE, text: answer({ kind: "change", path: "full" }) }], built);
  const g = await loadHarness(); const c = g.ctx(built, { hasUI: true }); let offered: string[] = [];
  c.ui.select = async (_q: string, o: string[]) => { offered = o; return o[1]; };
  await g.factory("new add a button", c);
  assert.deepEqual(offered.map((x) => x.split(":")[0]), ["full", "light"]);
  assert.deepEqual([short(built), events(built, "path").at(-1).by, events(built, "path").at(-1).suggested], [true, "person", "full"]);
});

test("#254 a fix whose build breaks an existing test leaves the path, and the project goes back to how it was: the attempt is kept on a branch, and the next path up (#278: the light one) is told what was tried", { timeout: 200_000 }, async () => {
  const dir = repo(NODE_PROJECT);
  useFakeWorker([
    { match: TRIAGE, text: answer({ kind: "defect", path: "fix" }) },
    { match: "^You decide in place of the person", text: "ACCEPT" },
    // The fix makes the new test pass and breaks the test nearby (Bob is greeted as a stranger too).
    { match: "^Step M1/fix:", write: { "src/greet.mjs": 'export const greet = () => "Hello, stranger!";\n', "src/extra.mjs": "export const x = 1;\n" }, text: "DONE" },
    { match: "^You are the reviewer", text: "NOTE: fine" },
  ], join(dir, "..", "scratch"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory(`new --autopilot ${BUG}`, c);
  const seen = await drive(f, dir, [[/^# Fix a bug/, { "test/empty.test.mjs": REPRO, "factory/tests.json": TESTS, "factory/CONTRACT.md": NOTE() }]],
    () => f.sent.some((m) => /^# A small change to an existing project/.test(m.text)));
  // The exit says what was red: the milestone's own test passed, an existing one did not.
  const esc = events(dir, "escalate")[0];
  assert.match(esc.reasons.at(-1).detail, /Red: the milestone's tests pass, but the existing tests `node test\/greet\.test\.mjs` are red/);
  const left = events(dir, "path-left")[0];
  assert.match(left.why, /^M1: this is bigger than a light task \(The gate is still red: the milestone's tests pass, but the existing tests `node test\/greet\.test\.mjs` are red/);
  assert.match(left.kept, /^factory\/.+-attempt-\d{14}$/);
  assert.deepEqual([left.from, left.to, left.kind], ["fix", "light-change", "red"], "a build that did not hold goes one path up");
  assert.deepEqual(events(dir, "autopilot").filter((e) => e.point === "path").map((e) => e.choice), ["leave the fix path for the light-change path"]);
  // The project is as it was before the attempt: the code, no new test, no file the build left, nothing of the fix in the branch's history.
  assert.equal(readFileSync(join(dir, "src/greet.mjs"), "utf8"), NODE_PROJECT["src/greet.mjs"]);
  assert.deepEqual([existsSync(join(dir, "test/empty.test.mjs")), existsSync(join(dir, "src/extra.mjs")), existsSync(join(dir, "factory/tests.json"))], [false, false, false]);
  const log = git(dir, "log", "--format=%s");
  assert.doesNotMatch(log, /M1\/fix|Merge branch/);
  assert.match(log, /^factory: the fix attempt is put away\nfactory: start of run\nstart$/);
  assert.equal(git(dir, "status", "--porcelain", "--", ".", ":!factory"), "", "the next path starts on a clean tree");
  // The attempt is kept, with its commits, on a branch of its own.
  assert.match(git(dir, "log", "--format=%s", left.kept), /M1\/fix/);
  assert.equal(git(dir, "show", `${left.kept}:src/greet.mjs`), 'export const greet = () => "Hello, stranger!";');
  // The light path starts from there, once, and is told what was tried and why it was not enough.
  assert.deepEqual([planning(dir).stage, planning(dir).mode, planning(dir).idea, pathNow(dir)], ["light", "change", BUG, "light"]);
  const discovery = seen.concat(f.sent.map((m) => m.text)).find((t) => /^# A small change to an existing project/.test(t))!;
  assert.match(discovery, /\n\n## An earlier attempt\nA fix attempt at this request was stopped: M1: this is bigger than a light task \(The gate is still red: [^\n]+\. What it changed is kept on the branch factory\/[\w-]+-attempt-\d{14} for reference; the project is back as it was before it\. Plan from the project as it is now\./);
  await f.factory("autopilot off", c);
});

test("#254 a fix that must change an existing test: the note names the test that asserts the bug, the worker may change it, and the fix is delivered with the nearby tests green", { timeout: 200_000 }, async () => {
  // The existing test asserts today's wrong behaviour.
  const OLD = 'import assert from "node:assert/strict";\nimport { greet } from "../src/greet.mjs";\nassert.equal(greet("Bob"), "Hello, Bob!"); assert.equal(greet(""), "Hello, !"); console.log("ok greets");\n';
  const dir = repo({ ...NODE_PROJECT, "test/greet.test.mjs": OLD });
  const w = useFakeWorker([
    { match: TRIAGE, text: answer({ kind: "defect", path: "fix" }) },
    { match: "^You decide in place of the person", text: "ACCEPT" },
    { match: "^Step M1/fix:", write: { "src/greet.mjs": FIXED, "test/greet.test.mjs": OLD.replace('"Hello, !"', '"Hello, stranger!"') }, text: "DONE" },
    { match: "^You are the reviewer", text: "NOTE: fine" },
  ], join(dir, "..", "scratch"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory(`new --autopilot ${BUG}`, c);
  const asserting = (quote: string) => NOTE({ "Tests that assert the bug": `- \`test/greet.test.mjs\`: \`assert.equal(greet(""), "Hello, !")\` asserts the bug; it must expect \`"Hello, stranger!"\`.${quote}` });
  let round = 0;
  await drive(f, dir, [
    // First without a quote from the request for the existing test: refused by code. Then with it.
    [/^# Fix a bug/, { "test/empty.test.mjs": REPRO, "factory/tests.json": TESTS, "factory/CONTRACT.md": asserting("") }],
    [/lists test\/greet\.test\.mjs without a quote from the request/, { "factory/CONTRACT.md": asserting(` From the request: "${BUG.replace(/"/g, "'")}"`) }],
  ], () => { round++; return false; });
  assert.ok(round > 0);
  const ended = events(dir).filter((e) => /^autopilot-(done|gave-up|off)$/.test(e.event));
  assert.deepEqual(ended.map((e) => e.event), ["autopilot-done"], JSON.stringify([ended, events(dir, "autopilot").map((e) => `${e.point}:${e.choice}`), planning(dir).problems]));
  assert.ok(events(dir, "auto-fix").some((e) => JSON.stringify(e).includes("without a quote from the request")), "the first note was refused");
  const step = planOf(dir).milestones[0].steps[0];
  assert.deepEqual(step.files, ["src/greet.mjs", "test/greet.test.mjs"]);
  assert.match(step.goal, /test\/greet\.test\.mjs asserts the bug: the note \(factory\/CONTRACT\.md, "## Tests that assert the bug"\) says which assertions are wrong/);
  assert.equal(w.log().filter((l: any) => l.step === "M1/fix").length, 1, "one worker session, no rework");
  assert.equal(events(dir, "path-left").length, 0);
  assert.equal(events(dir, "baseline").at(-1).pass, true);
  assert.match(readFileSync(join(dir, "test/greet.test.mjs"), "utf8"), /"Hello, stranger!"/);
});

// ---------- #278: a fix that grew goes to the light path, and from there to the full one ----------
const REPRO2 = 'import assert from "node:assert/strict";\nimport { greet } from "../src/greet.mjs";\n// [R2] a name of spaces\nassert.equal(greet(" "), "Hello, stranger!"); console.log("ok blank name");\n';
const FIXED2 = 'export const greet = (name) => (name.trim() === "" ? "Hello, stranger!" : `Hello, ${name}!`);\n';
const FIVE = ["greet", "a", "b", "c", "e"].map((x) => `- \`src/${x}.mjs\`: part ${x}`).join("\n");
const QUOTE = `From the request: "${BUG.replace(/"/g, "'")}"`;
const CHANGE_NOTE = (over: Record<string, string> = {}) => { const s: Record<string, string> = { Change: 'greet("") gives "Hello, !". An empty name, or one of spaces, is greeted as a stranger.',
  Requirements: `- R1. \`greet("")\` returns \`"Hello, stranger!"\`. ${QUOTE}\n- R2. \`greet(" ")\` returns \`"Hello, stranger!"\`. ${QUOTE}`, Files: FIVE,
  "Must not change": '- greet("Bob") still returns "Hello, Bob!"', "Nearby tests": "`node test/greet.test.mjs`", "New dependencies": "none", "Open decisions": "none", ...over };
  return "# Change: empty names\n\n" + Object.entries(s).map(([h, t]) => `## ${h}\n${t}\n`).join("\n"); };
const LIGHT_FILES = (note = CHANGE_NOTE()) => ({ "test/empty.test.mjs": `// [R1] the empty name\n${REPRO}`, "test/blank.test.mjs": REPRO2,
  "factory/tests.json": JSON.stringify({ run: "node {file}", acceptance: ["test/empty.test.mjs", "test/blank.test.mjs"], characterisation: [], support: [] }), "factory/CONTRACT.md": note });

test("#278 a fix that names five files goes to the light path on autopilot: a note with two requirements, two tests, a plan in two steps written by code, delivered after one review", { timeout: 200_000 }, async () => {
  const dir = repo(NODE_PROJECT);
  const w = useFakeWorker([
    { match: TRIAGE, text: answer({ kind: "defect", path: "fix" }) },
    { match: "^You decide in place of the person", text: "ACCEPT" },
    { match: "^Step M1/change-1:", write: { "src/greet.mjs": FIXED2 }, text: "DONE" },
    { match: "^Step M1/change-2:", write: { "src/e.mjs": "export const e = 1;\n" }, text: "DONE" },
    { match: "^You are the reviewer", text: "NOTE: fine" },
  ], join(dir, "..", "scratch"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory(`new --autopilot ${BUG}`, c);
  const seen = await drive(f, dir, [[/^# Fix a bug/, { "test/empty.test.mjs": REPRO, "factory/tests.json": TESTS, "factory/CONTRACT.md": NOTE({ Files: FIVE }) }], [/^# A small change to an existing project/, LIGHT_FILES()]]);
  const ended = events(dir).filter((e) => /^autopilot-(done|gave-up|off)$/.test(e.event));
  assert.deepEqual(ended.map((e) => e.event), ["autopilot-done"], JSON.stringify([ended, events(dir, "autopilot").map((e) => `${e.point}:${e.choice}`), planning(dir).problems]));
  // Code decided where it goes: five files are more than a fix and within the light path. No model was asked.
  assert.deepEqual(events(dir, "path-exit").map((e) => [e.from, e.kind, e.to]), [["fix", "files", ["light-change", "full"]]]);
  assert.deepEqual(events(dir, "path-left").map((e) => [e.from, e.to, e.kind]), [["fix", "light-change", "files"]]);
  assert.deepEqual(events(dir, "autopilot").filter((e) => e.point === "path").map((e) => e.choice), ["leave the fix path for the light-change path"]);
  assert.equal(w.log().filter((l: any) => new RegExp(TRIAGE).test(l.first)).length, 1, "triage ran once, at the start");
  // The light path's one stage, told what the fix attempt found, with its own numbers.
  assert.deepEqual(events(dir, "planning").map((e) => [e.stage, e.path, e.mode]), [["fix", "fix", "change"], ["light", "light-change", "change"], ["approve", undefined, undefined]]);
  const brief = seen.find((t) => /^# A small change to an existing project/.test(t))!;
  assert.match(brief, /One to 3 requirements[^]*at most 80 lines[^]*At most 8, in the order they are best built[^]*## An earlier attempt\nA fix attempt at this request was stopped: the note names 5 files to change/);
  assert.match(brief, /## Nobody is at the keyboard\nEvery requirement must come from the request\./);
  assert.equal(seen.some((t) => /^# Planning stage/.test(t)), false, "no Discovery, no interview");
  // The plan is code's: the files in steps of four, in the note's order, both new tests as the gate, the nearby tests as the baseline.
  const p = planOf(dir);
  assert.deepEqual([p.mode, pathNow(dir), p.checker, p.maxAttempts, p.budget, p.cap], ["change", "light", false, 2, { minutes: 30, turns: 40, tokens: 50000, maxOverruns: 1 }, { runTokens: 250000 }]);
  assert.deepEqual(p.milestones.map((m: any) => [m.gate, m.steps.map((x: any) => [x.id, x.files, x.needs])]), [["node 'test/empty.test.mjs' && node 'test/blank.test.mjs'",
    [["change-1", ["src/greet.mjs", "src/a.mjs", "src/b.mjs", "src/c.mjs"], undefined], ["change-2", ["src/e.mjs"], ["change-1"]]]]]);
  assert.deepEqual([p.baseline, p.approved.includes("test/blank.test.mjs"), p.locked.includes("test/empty.test.mjs")], [{ run: "node test/greet.test.mjs" }, true, true]);
  // Delivered: both steps built, one review, the nearby tests green.
  assert.equal(readFileSync(join(dir, "src/greet.mjs"), "utf8"), FIXED2);
  assert.ok(existsSync(join(dir, "src/e.mjs")));
  assert.equal(events(dir, "baseline").at(-1).pass, true);
  assert.equal(w.log().filter((l: any) => /^You are the reviewer/.test(l.first)).length, 1);
});

test("#278 two moves up are allowed: fix to light for five files, light to full for a decision nobody made; and a person takes either way up by name", { timeout: 200_000 }, async () => {
  const dir = repo(NODE_PROJECT);
  useFakeWorker([{ match: TRIAGE, text: answer({ kind: "defect", path: "fix" }) }, { match: "^You decide in place of the person", text: "ACCEPT" }], join(dir, "..", "scratch"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory(`new --autopilot ${BUG}`, c);
  await drive(f, dir, [[/^# Fix a bug/, { "test/empty.test.mjs": REPRO, "factory/tests.json": TESTS, "factory/CONTRACT.md": NOTE({ Files: FIVE }) }],
    [/^# A small change to an existing project/, LIGHT_FILES(CHANGE_NOTE({ "Open decisions": "An error or a default name?" }))]], () => f.sent.some((m) => /^# Planning stage 1 of 8: Discovery|^# Planning stage 1 of 7: Discovery/.test(m.text)));
  assert.deepEqual(events(dir).filter((e) => /^autopilot-(done|gave-up|off)$/.test(e.event)), [], "leaving two different paths is not giving up");
  assert.deepEqual(events(dir, "path-left").map((e) => [e.from, e.to, e.kind]), [["fix", "light-change", "files"], ["light", "full", "decision"]]);
  assert.deepEqual(events(dir, "path-exit").at(-1).to, ["full"]);
  assert.deepEqual([planning(dir).stage, planning(dir).mode, pathNow(dir), planning(dir).idea], ["discovery", "change", undefined, BUG]);
  assert.match(f.sent.at(-1)!.text, /## An earlier attempt\nA light attempt at this request was stopped: a design decision is not settled \(An error or a default name\?\)/);
  await f.factory("autopilot off", c);

  // A person: the note names five files, and /factory bigger takes the smallest path that takes them.
  const mine = repo(NODE_PROJECT); useFakeWorker([], join(mine, "..", "scratch"));
  const g = await loadHarness(); const d = g.ctx(mine);
  await g.emit("session_start", { reason: "startup" }, d);
  await g.factory(`fix ${BUG}`, d);
  write(mine, { "test/empty.test.mjs": REPRO, "factory/tests.json": TESTS, "factory/CONTRACT.md": NOTE({ Files: FIVE }) });
  await g.factory("next", d);
  await g.factory("bigger", d);
  assert.deepEqual(events(mine, "path-left").map((e) => [e.from, e.to, e.kind]), [["fix", "light-change", "files"]]);
  assert.deepEqual([planning(mine).stage, pathNow(mine), existsSync(join(mine, "test/empty.test.mjs"))], ["light", "light", false]);
  // The light path's own start, by name: --light in a project with tests of its own is this path, and it needs a clean tree like the fix path.
  write(mine, LIGHT_FILES());
  await g.factory("next", d);
  assert.deepEqual([planning(mine).problems, planning(mine).stage, planOf(mine).milestones[0].steps.length], [[], "approve", 2]);
  // From the light path the only way up is the full one, by either word.
  await g.factory("bigger", d);
  assert.deepEqual(events(mine, "path-left").at(-1).to, "full");
  assert.equal(planning(mine).stage, "discovery");
});

test("#286 a triage that gets no answer is not a large task: after a model error it is asked again, and with no answer the smallest path starts", { timeout: 120_000 }, async () => {
  process.env.PI_FACTORY_AUTOPILOT_RETRY_MS = "10";
  try {
    // The model's server fails once and answers the second time: the answer stands.
    const dir = repo({ ...NODE_PROJECT });
    const w = useFakeWorker([{ match: TRIAGE, times: 1, error: "server is shutting down" }, { match: TRIAGE, text: answer({ kind: "defect", path: "fix" }) }], join(dir, "..", "scratch"));
    const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
    await f.emit("session_start", { reason: "startup" }, c);
    await f.factory(`triage ${BUG}`, c);
    assert.deepEqual(events(dir, "triage-retry").map((e) => [e.try, e.why]), [[1, "the model did not answer: server is shutting down (fake/main-model)"]]);
    assert.deepEqual(events(dir, "triage").map((e) => [e.path, e.forced]), [["fix", undefined]]);
    assert.equal(w.log().length, 2);
    // It fails every time: asked as often as autopilot asks any session, then the smallest path this folder allows, and the line says why.
    useFakeWorker([{ match: TRIAGE, error: "server is shutting down" }], join(dir, "..", "scratch"));
    await f.factory(`triage ${BUG}`, c);
    assert.deepEqual(events(dir, "triage").slice(1).map((e) => [e.path, e.kind, e.forced]), [["fix", undefined, "no answer: the model did not answer: server is shutting down (fake/main-model)"]]);
    assert.equal(events(dir, "triage-retry").length, 1 + 2, "three tries in all");
    // Cut off before it answered, and an answer that is not in the asked form: the same, each with its reason.
    useFakeWorker([{ match: TRIAGE, text: "It is hard to say.", exit: 1 }], join(dir, "..", "scratch"));
    await f.factory(`triage ${BUG}`, c);
    assert.deepEqual([events(dir, "triage").at(-1).path, events(dir, "triage").at(-1).forced], ["fix", "no answer: its session ended with exit 1"]);
    useFakeWorker([{ match: TRIAGE, text: "It is hard to say." }], join(dir, "..", "scratch"));
    await f.factory(`triage ${BUG}`, c);
    assert.deepEqual([events(dir, "triage").at(-1).path, events(dir, "triage").at(-1).forced], ["fix", "no answer: its answer was not in the asked form"]);
    assert.equal(events(dir, "triage-retry").length, 3, "only a model error is asked again");
  } finally { delete process.env.PI_FACTORY_AUTOPILOT_RETRY_MS; }
});
