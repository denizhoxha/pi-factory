// Experience (#200) in a run: code proposes a lesson from what repeats in the log, a person answers it, the sessions it
// matches are told from their start, and its effect is counted. No model writes, words or routes a lesson.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";
import { type Lesson, writeLesson } from "../../src/context/experience.ts";
import { loadPage } from "../page.ts";

const SCAN = { event: "regulated", rule: "disk-scan", command: "find / -name x" };
const recs = (dir: string) => [...new Map(readFileSync(join(dir, "factory/agents.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).map((r) => [r.id, r])).values()];
const onDisk = (dir: string, id: string): Lesson => JSON.parse(readFileSync(join(dir, `factory/lessons/${id}.json`), "utf8"));
const AT = "2026-12-12T10:00:00.000Z";
const inForce = (over: Partial<Lesson> = {}): Lesson => ({ schema: 1, id: "tools-disk-scan", state: "accepted", scope: "project", kind: "tools", title: "Workers were refused a command 2 times in 2 sessions", text: "Search inside the project folder only.",
  for: ["worker", "reviewer"], when: { bundle: null, stepKind: null, files: null, model: null }, evidence: { rule: "disk-scan", head: "", count: 2, sessions: 2, events: [{ at: AT, event: "regulated", session: "s1", summary: "find / -name x" }] },
  learnedOn: { piFactory: "0.2.0", model: "", revision: 1 }, history: [{ state: "proposed", at: AT, by: "harness" }, { state: "accepted", at: AT, by: "person" }], effect: { givenTo: 0, recurredIn: 0, lastSeen: AT }, ...over });

test("the same refusal in two sessions becomes a proposed lesson at the stop; a person accepts it in the window, with other wording", async () => {
  const dir = makeProject(plan());
  useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE", log: [SCAN, SCAN] },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE", log: [SCAN, { event: "regulated", rule: "bare-wait-loop", command: "while true; do sleep 5; done" }] },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const scans = events(dir, "regulated").filter((e) => e.rule === "disk-scan");
  assert.equal(new Set(scans.map((e) => e.session)).size, 2); assert.ok(scans.every((e) => e.role === "worker"), "the harness tells each session who it is");
  const proposed = events(dir, "lesson-proposed");
  assert.deepEqual(proposed.map((e) => [e.id, e.kind, e.sessions, e.count]), [["tools-disk-scan", "tools", 2, 3]], "once in one session is not a lesson");
  const l = onDisk(dir, "tools-disk-scan");
  assert.equal(l.state, "proposed"); assert.match(l.text, /^Search inside the project folder only/);
  assert.equal(l.learnedOn.model, "fake/main-model"); assert.equal(l.learnedOn.revision, 1); assert.match(l.learnedOn.piFactory, /^\d+\.\d+\.\d+/);
  const win = await openWindow(f, dir);
  try {
    assert.deepEqual(win.state().lessons.proposed.map((x: any) => x.id), ["tools-disk-scan"]); assert.equal(win.state().lessons.version, "");
    await win.msg({ type: "lesson", id: "nope", to: "accept" });
    assert.match(f.notes.at(-1)!.text, /nope is not a lesson of this project\. The lessons: tools-disk-scan \(proposed\)/);
    await win.msg({ type: "lesson", id: "tools-disk-scan", to: "accept", text: "Search only inside the project folder." });
    const ok = events(dir, "lesson-accepted").at(-1);
    assert.deepEqual([ok.id, ok.reworded], ["tools-disk-scan", true]); assert.equal(ok.version, win.state().lessons.version);
    assert.deepEqual(win.state().lessons.accepted.map((x: any) => [x.id, x.text, x.effect.givenTo]), [["tools-disk-scan", "Search only inside the project folder.", 0]]);
    assert.deepEqual(onDisk(dir, "tools-disk-scan").history.map((h) => `${h.state} by ${h.by}`), ["proposed by harness", "accepted by person"]);
    await win.msg({ type: "lesson", id: "tools-disk-scan", to: "not-now" });
    assert.match(f.notes.at(-1)!.text, /a lesson that is accepted cannot become not-now/);
  } finally { win.close(); }
  // The next approval records which lessons were in force.
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  assert.equal(events(dir, "approved").at(-1).lessons, events(dir, "lesson-accepted").at(-1).version);
});

test("an accepted lesson is told to the sessions it matches from their start, kept on their record, and its effect is counted", async () => {
  const dir = makeProject(plan());
  writeLesson(dir, inForce());
  writeLesson(dir, inForce({ id: "only-b", text: "b.js exports b.", for: ["worker"], when: { bundle: null, stepKind: null, files: "b.*", model: null } }));
  writeLesson(dir, inForce({ id: "waiting", state: "proposed", text: "Never told.", history: [{ state: "proposed", at: AT, by: "harness" }] }));
  writeFileSync(join(dir, "factory/lessons/by-a-model.json"), JSON.stringify({ ...inForce({ id: "by-a-model", text: "Trust me." }), history: [{ state: "accepted", at: AT, by: "model" }] }));
  useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE", log: [SCAN] },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const a = recs(dir).find((r) => r.step === "a"), b = recs(dir).find((r) => r.step === "b");
  assert.match(a.task, /What earlier sessions ran into in this project \(lessons · 1 lesson a person accepted\)\. Follow them from the start:\n- Search inside the project folder only\./);
  assert.deepEqual(a.context.lessons, ["tools-disk-scan"]);
  assert.deepEqual([...b.context.lessons].sort(), ["only-b", "tools-disk-scan"], "a lesson for certain files goes to the step that has them");
  assert.match(b.task, /- b\.js exports b\./); assert.doesNotMatch(a.task, /b\.js exports b|Never told|Trust me/);
  assert.equal(events(dir, "rework").length, 0, "a lesson is not earlier work: the step is not taken for a retry");
  // Counted at the stop: given to both workers, and the problem came back in one of them.
  assert.deepEqual([onDisk(dir, "tools-disk-scan").effect.givenTo, onDisk(dir, "tools-disk-scan").effect.recurredIn], [2, 1]);
  assert.deepEqual([onDisk(dir, "only-b").effect.givenTo, onDisk(dir, "only-b").effect.recurredIn], [1, 0]);
  assert.equal(events(dir, "lesson-proposed").length, 0, "a lesson that exists is not proposed again");
  const win = await openWindow(f, dir);
  try {
    const s = win.state().lessons;
    assert.deepEqual(s.refused.map((x: any) => x.file), ["factory/lessons/by-a-model.json"]);
    assert.deepEqual(s.accepted.map((x: any) => [x.id, x.effect.givenTo, x.effect.recurredIn, x.effect.weak]), [["only-b", 1, 0, false], ["tools-disk-scan", 2, 1, false]]);
  } finally { win.close(); }
});

test("/factory lesson lists the lessons and answers one", async () => {
  const dir = makeProject(plan()); const f = await loadHarness(); const c = f.ctx(dir);
  await f.emit("session_start", {}, c);
  await f.factory("lesson", c);
  assert.match(f.notes.at(-1)!.text, /no lesson yet\. The harness proposes one when the same refusal or stop shows in two or more sessions/);
  writeLesson(dir, inForce({ state: "proposed", history: [{ state: "proposed", at: AT, by: "harness" }] }));
  await f.factory("lesson", c);
  assert.match(f.notes.at(-1)!.text, /- tools-disk-scan \(proposed\): Workers were refused a command 2 times in 2 sessions\n {2}Search inside the project folder only\./);
  await f.factory("lesson tools-disk-scan maybe", c);
  assert.match(f.notes.at(-1)!.text, /use accept, not-now or drop/);
  await f.factory("lesson tools-disk-scan accept Search only in the project.", c);
  assert.match(f.notes.at(-1)!.text, /tools-disk-scan: accepted\. Sessions it matches get it from now on/);
  assert.equal(onDisk(dir, "tools-disk-scan").text, "Search only in the project.");
  await f.factory("lesson tools-disk-scan drop", c);
  assert.match(f.notes.at(-1)!.text, /dropped\. It is not given to any session and not proposed again/);
  assert.deepEqual(events(dir).filter((e) => /^lesson-/.test(e.event)).map((e) => e.event), ["lesson-accepted", "lesson-dropped"]);
  writeLesson(dir, inForce({ id: "second", state: "proposed", history: [{ state: "proposed", at: AT, by: "harness" }] }));
  await f.factory("lesson second not-now", c);
  assert.match(f.notes.at(-1)!.text, /second: not now\. It is not proposed again/);
  assert.equal(existsSync(join(dir, "factory/lessons/second.json")), true);
});

test("steps that were too big become a sizing lesson, and the planner is given what one session managed", async () => {
  const ONE = { milestones: [{ id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "a", goal: "write a.js", files: ["a.js"] }, { id: "b", goal: "write b.js", files: ["b.js"] }] }] };
  const dir = makeProject(plan(ONE));
  useFakeWorker([
    { match: "^Step M1/a:", text: "still reading", tokens: 50_000 },
    { match: "^Step M1/b:", text: "still reading", tokens: 50_000 },
    { match: "too big for one worker session", text: "no idea" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "lesson-proposed").map((e) => [e.id, e.kind, e.sessions]), [["sizing-step-too-big", "sizing", 2]]);
  const l = onDisk(dir, "sizing-step-too-big");
  assert.deepEqual(l.for, ["worker"]); assert.match(l.text, /^Write a first version of your step's file within your first turns/);
  await f.factory("lesson sizing-step-too-big accept", f.ctx(dir));
  await f.factory("rework M1", f.ctx(dir));
  const said = f.sent.at(-1)!.text;
  assert.match(said, /What one worker session managed in this project so far \(counted by the harness from the session records\)/);
  assert.match(said, /- M1\/a \(1 file, fake\/main-model\): too big for one session \(stopped after 50k output tokens and 1 turns with no file written\)/);
  assert.doesNotMatch(said, /Write a first version/, "a lesson for workers is not the planner's");
});

// ---------- #200, the rest ----------
const DONE = [{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" }];
const homeFile = (model: string, id: string) => join(process.env.PI_FACTORY_HOME!, "lessons", model, `${id}.json`);

test("a lesson about the harness's own rules travels with the model: accepted in one project, the next project's sessions start with it; dropped there, it stops travelling", async () => {
  process.env.PI_FACTORY_HOME = mkdtempSync(join(tmpdir(), "pf-home-"));   // a home of its own: the tests above accepted lessons too
  const one = makeProject(plan()); const f = await loadHarness(); const c = f.ctx(one);
  await f.emit("session_start", {}, c);
  writeLesson(one, inForce({ state: "proposed", history: [{ state: "proposed", at: AT, by: "harness" }], learnedOn: { piFactory: "0.2.0", model: "fake/main-model", revision: 1 } }));
  await f.factory("lesson tools-disk-scan accept", c);
  assert.equal(events(one, "lesson-accepted").at(-1).home, "shared");
  const copy = JSON.parse(readFileSync(homeFile("fake-main-model", "tools-disk-scan"), "utf8"));
  assert.deepEqual([copy.scope, copy.when.model, copy.state], ["model", "fake/main-model", "accepted"]);
  assert.equal(onDisk(one, "tools-disk-scan").scope, "project", "the project's own record stays as it is");

  // Another project, the same model: the lesson comes in before the approval, which names it, and the workers start with it.
  const two = makeProject(plan()); useFakeWorker(DONE, two);
  const g = await loadHarness();
  await approveAndRun(g, two);
  const got = events(two, "lesson-adopted");
  assert.deepEqual(got.map((e) => [e.id, e.model]), [["tools-disk-scan", "fake/main-model"]], "once: the run does not adopt it again");
  assert.equal(events(two, "approved").at(-1).lessons, got[0].version);
  assert.ok(recs(two).filter((r) => r.role === "worker").every((r) => r.context.lessons.includes("tools-disk-scan") && /- Search inside the project folder only\./.test(r.task)));
  assert.deepEqual([onDisk(two, "tools-disk-scan").scope, onDisk(two, "tools-disk-scan").effect.givenTo], ["model", 2]);
  const win = await openWindow(g, two);
  try {
    assert.deepEqual(win.state().lessons.accepted.map((x: any) => [x.id, x.scope]), [["tools-disk-scan", "model"]]);
    const p = loadPage(win.state()); p.view("lessonsCard()");
    assert.match(p.text(), /1 in force .*Search inside the project folder only\. Workers were refused a command 2 times in 2 sessions came with the model worker, reviewer · model fake\/main-model 2 sessions 0 Drop/);
    // A person drops it here: it ends in the home folder too, so no further project starts with it.
    await win.msg({ type: "lesson", id: "tools-disk-scan", to: "drop" });
  } finally { win.close(); }
  assert.equal(events(two, "lesson-dropped").at(-1).home, "dropped");
  assert.equal(JSON.parse(readFileSync(homeFile("fake-main-model", "tools-disk-scan"), "utf8")).state, "dropped");
  const three = makeProject(plan()); useFakeWorker(DONE, three);
  const h = await loadHarness(); await approveAndRun(h, three);
  assert.equal(events(three, "lesson-adopted").length, 0); assert.equal(existsSync(join(three, "factory/lessons")), false);
});

test("at a stop the harness retires a lesson whose rule the plan no longer has, with the reason, and the window says so", async () => {
  const dir = makeProject(plan());
  writeLesson(dir, inForce({ id: "tools-gone-rule", for: ["worker"], evidence: { ...inForce().evidence, rule: "gone-rule" } }));
  useFakeWorker(DONE, dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "lesson-retired").map((e) => [e.id, e.why, e.version]), [["tools-gone-rule", 'the plan has no rule "gone-rule" any more', ""]]);
  assert.deepEqual(onDisk(dir, "tools-gone-rule").history.at(-1)!.by, "harness");
  const win = await openWindow(f, dir);
  try {
    assert.deepEqual(win.state().lessons.retired, [{ id: "tools-gone-rule", title: inForce().title, why: 'the plan has no rule "gone-rule" any more' }]);
    assert.deepEqual(win.state().lessons.accepted, []);
    const p = loadPage(win.state()); p.view("lessonsCard()");
    assert.match(p.text(), /Lessons from this project's runs Retired by the harness: Workers were refused a command 2 times in 2 sessions\. Why: the plan has no rule "gone-rule" any more\. It is given to no session any more\.$/);
  } finally { win.close(); }
});

test("the main session: its refusals name it, one planning stage or the run as one session, and it is told its accepted lessons with the stage", async () => {
  const dir = makeProject(plan({ rules: [{ id: "no-network", match: "\\bnpm\\s+install\\b", reason: "[no-network] The project is built offline. Use what is installed." }] }));
  writeLesson(dir, inForce({ id: "tools-no-network", text: "The project is built offline. Use what is installed.", for: ["main"], evidence: { ...inForce().evidence, rule: "no-network" } }));
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.emit("session_start", {}, c);
  const no = (await f.emit("tool_call", { toolName: "bash", input: { command: "npm install left-pad" } }, c))[0];
  assert.equal(no.block, true);
  const r = events(dir, "regulated").at(-1);
  assert.equal(r.role, "main"); assert.match(r.session, /^main-[0-9a-z]+-run$/);
  // Planning opens: the stage's prompt carries the lesson, and what was given is logged for the count.
  await f.factory("new --product a second thing", c);
  const given = events(dir, "lessons-given").at(-1);
  assert.deepEqual(given.lessons, ["tools-no-network"]); assert.match(given.session, /^main-[0-9a-z]+-\w+$/); assert.notEqual(given.session, r.session, "a planning stage is a session of its own");
  assert.match(f.sent.at(-1)!.text, /\n\nWhat this session ran into before in this project \(lessons a person accepted\)\. Follow them:\n- The project is built offline\. Use what is installed\.$/);
});

test("no model session writes the lessons in the home folder: by a tool's path or by a shell command", async () => {
  const dir = makeProject(plan()); const f = await loadHarness(); const c = f.ctx(dir);
  await f.emit("session_start", {}, c);
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  const file = homeFile("qwen", "tools-disk-scan");
  assert.match((await call("write", { path: file })).reason, /holds the lessons a human accepted, for every project that works with a model\. You cannot change it/);
  assert.match((await call("bash", { command: `echo '{}' > ${file}` })).reason, /holds the lessons a human accepted/);
  assert.match((await call("bash", { command: "cp x.json ~/.pi-factory/lessons/qwen/x.json" })).reason, /holds the lessons a human accepted/);
  assert.equal(await call("bash", { command: `cat ${file}` }), undefined, "reading is not refused");
});
