// Experience (#200): the lesson record and everything code decides about it: its schema, who proposes, who accepts,
// who gets it, and whether it earns its place. No model takes part in any of it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JUDGE_AFTER, LESSON_DIR, LESSONS_CAP, MAX_SHOWN, type Facts, type Lesson, drafts, effects, lessonFaults, lessonsFor, lessonsVersion, lessonsView, matches, move, problemOf, propose, readLessons, recordEffects,
  sizingTable, writeLesson } from "../../../src/context/experience.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "pf-lessons-"));
const AT = "2026-12-12T10:00:00.000Z";
const lesson = (over: Partial<Lesson> = {}): Lesson => ({
  schema: 1, id: "tools-disk-scan", state: "proposed", scope: "project", kind: "tools", title: "Workers were refused a command 3 times in 2 sessions", text: "Search inside the project folder only.", for: ["worker"],
  when: { bundle: null, stepKind: null, files: null, model: null },
  evidence: { rule: "disk-scan", head: "", count: 3, sessions: 2, events: [{ at: AT, event: "regulated", session: "s1", summary: "find / -name x" }] },
  learnedOn: { piFactory: "0.2.0", model: "qwen", revision: 1 }, history: [{ state: "proposed", at: AT, by: "harness" }], effect: { givenTo: 0, recurredIn: 0, lastSeen: AT }, ...over });
const accepted = (over: Partial<Lesson> = {}): Lesson => lesson({ state: "accepted", history: [{ state: "proposed", at: AT, by: "harness" }, { state: "accepted", at: AT, by: "person" }], ...over });
const faults = (over: Record<string, unknown>) => lessonFaults({ ...lesson(), ...over }).join(" | ");
const FACTS: Facts = { plan: { rules: [{ id: "no-network", match: "\\bnpm\\s+install\\b", reason: "[no-network] The project is built offline. Use what is installed. Do not try another way of running the same thing. Stop and say so." }, { id: "silent", match: "x" }] },
  root: "/p", piFactory: "0.2.0", revision: 2, now: AT, models: { s1: "qwen", s2: "qwen", s3: "other" } };
const ev = (session: string, over: Record<string, unknown> = {}) => ({ at: AT, event: "regulated", rule: "disk-scan", command: "find / -name x", session, role: "worker", ...over });

test("a valid lesson has no fault; every part of the record is checked by code", () => {
  assert.deepEqual(lessonFaults(lesson()), []);
  assert.deepEqual(lessonFaults(accepted({ effect: { givenTo: 1, recurredIn: 0, lastSeen: null }, history: [{ state: "proposed", at: AT, by: "harness" }, { state: "accepted", at: AT, by: "person", note: "ok" }] })), []);
  assert.deepEqual(lessonFaults(null), ["a lesson must be an object"]);
  assert.deepEqual(lessonFaults([]), ["a lesson must be an object"]);
  const all = lessonFaults({});
  for (const k of ["schema", "id", "state", "scope", "kind", "title", "text", "for", "when", "evidence", "learnedOn", "effect", "history"]) assert.ok(all.some((x) => x.startsWith(`"${k}"`)), `${k} is checked`);
  assert.match(faults({ id: "Bad Id" }), /"id" must be a short name/);
  assert.match(faults({ title: "  " }), /"title" must be a line/);
  assert.match(faults({ text: "x".repeat(601) }), /"text" must say in at most 600 characters/);
  assert.match(faults({ for: [] }), /"for" must list/); assert.match(faults({ for: ["explorer"] }), /"for" must list/);
  assert.match(faults({ when: { bundle: 3, stepKind: null, files: null, model: null } }), /"when" must have exactly/);
  assert.match(faults({ when: { bundle: null, stepKind: null, files: null, model: null, extra: null } }), /"when" must have exactly/);
  assert.match(faults({ when: { bundle: null, stepKind: "solver", files: null, model: null } }), /"when.stepKind" must be null: a plan does not name kinds of steps yet/);
  assert.match(faults({ learnedOn: { piFactory: "x", model: "m", revision: -1 } }), /"learnedOn"/);
  assert.match(faults({ effect: { givenTo: 1, recurredIn: 0, lastSeen: 5 } }), /"effect"/);
});

test("what may reach whom is in the schema: project code stays in the project, and judges get lessons about their tools only", () => {
  assert.equal(faults({ scope: "model", kind: "tools" }), ""); assert.equal(faults({ scope: "model", kind: "sizing" }), "");
  assert.match(faults({ scope: "model", kind: "code" }), /only "tools" and "sizing" lessons may have the scope "model"/);
  assert.equal(faults({ for: ["reviewer", "checker"], kind: "tools" }), "");
  assert.match(faults({ for: ["worker", "reviewer", "checker"], kind: "sizing" }), /a reviewer or checker may only get lessons of the kind "tools": it judges the work with fresh eyes/);
});

test("a lesson needs evidence from two or more sessions", () => {
  const e = lesson().evidence;
  assert.match(faults({ evidence: { ...e, events: [] } }), /a lesson without evidence cannot be proposed/);
  assert.match(faults({ evidence: { ...e, events: [{ at: AT, event: "regulated", session: 1, summary: "x" }] } }), /"evidence" must have a rule/);
  assert.match(faults({ evidence: { ...e, events: ["x"] } }), /"evidence" must have a rule/);
  assert.match(faults({ evidence: { ...e, sessions: 1 } }), /"evidence" must show the problem in 2 or more sessions/);
  assert.match(faults({ evidence: { ...e, count: 1 } }), /"evidence" must show the problem in 2 or more sessions/);
});

test("the history says who decided what: the harness proposes and retires, a person accepts, and no model appears", () => {
  const h0 = { state: "proposed", at: AT, by: "harness" };
  assert.match(faults({ history: [] }), /"history" must list every change/);
  assert.match(faults({ history: [{ ...h0, by: "model" }] }), /a model never appears here/);
  assert.match(faults({ history: [{ ...h0, note: 3 }] }), /"history" must list/);
  assert.match(faults({ history: [{ state: "proposed", at: AT, by: "person" }] }), /the history must start with the harness proposing the lesson/);
  assert.match(faults({ state: "accepted", history: [h0, { state: "accepted", at: AT, by: "harness" }] }), /accepted is a person's to decide, not the harness's/);
  assert.match(faults({ state: "retired", history: [h0, { state: "accepted", at: AT, by: "person" }, { state: "retired", at: AT, by: "person" }] }), /retired is the harness's to decide, not a person's/);
  assert.equal(faults({ state: "retired", history: [h0, { state: "accepted", at: AT, by: "person" }, { state: "retired", at: AT, by: "harness" }] }), "");
  assert.match(faults({ state: "accepted", history: [h0, { state: "dropped", at: AT, by: "person" }, { state: "accepted", at: AT, by: "person" }] }), /the history goes from dropped to accepted, which no lesson may do/);
  assert.match(faults({ state: "accepted" }), /"state" is accepted, but the history ends with proposed/);
});

test("a person moves a lesson: accept (with other wording), not now, drop; everything else is refused", () => {
  const a = move(lesson(), "accepted", "person", AT).lesson!;
  assert.equal(a.state, "accepted"); assert.deepEqual(a.history.at(-1), { state: "accepted", at: AT, by: "person" });
  const worded = move(lesson(), "accepted", "person", AT, { text: "  Search only in ./src.  " }).lesson!;
  assert.equal(worded.text, "Search only in ./src."); assert.equal(worded.history.at(-1)!.note, "the wording was changed");
  assert.equal(move(lesson(), "accepted", "person", AT, { text: lesson().text }).lesson!.history.at(-1)!.note, undefined, "the same wording is no change");
  assert.equal(move(lesson(), "not-now", "person", AT, { note: "later" }).lesson!.history.at(-1)!.note, "later");
  assert.equal(move(a, "dropped", "person", AT).lesson!.state, "dropped");
  assert.equal(move(a, "accepted", "person", AT, { text: "New wording." }).lesson!.text, "New wording.");
  assert.equal(move(a, "accepted", "person", AT).fault, "the lesson is accepted already");
  assert.equal(move(a, "accepted", "person", AT, { text: a.text }).fault, "the lesson is accepted already");
  assert.equal(move(a, "proposed", "person", AT).fault, "a lesson that is accepted cannot become proposed");
  assert.equal(move(lesson(), "dropped", "person", AT, { text: "x" }).fault, "the wording can only be changed when a lesson is accepted");
  assert.equal(move(lesson(), "accepted", "harness", AT).fault, "accepted is a person's to decide, not the harness's");
  assert.match(move(lesson(), "accepted", "person", AT, { text: "x".repeat(700) }).fault!, /at most 600 characters/);
});

test("lessons are files: the valid ones are read, the others are named with their faults and given to nobody", () => {
  const dir = tmp();
  assert.deepEqual(readLessons(dir), { lessons: [], refused: [] });
  writeLesson(dir, lesson()); writeLesson(dir, accepted({ id: "b-accepted" }));
  writeFileSync(join(dir, LESSON_DIR, "broken.json"), "{");
  writeFileSync(join(dir, LESSON_DIR, "by-hand.json"), JSON.stringify({ ...accepted({ id: "by-hand" }), for: ["reviewer"], kind: "code" }));
  writeFileSync(join(dir, LESSON_DIR, "renamed.json"), JSON.stringify(lesson({ id: "other" })));
  writeFileSync(join(dir, LESSON_DIR, "README.md"), "not a lesson");
  const r = readLessons(dir);
  assert.deepEqual(r.lessons.map((l) => l.id), ["b-accepted", "tools-disk-scan"]);
  assert.deepEqual(r.refused.map((x) => [x.file, x.faults[0]]), [
    ["factory/lessons/broken.json", "it is not valid JSON"],
    ["factory/lessons/by-hand.json", 'a reviewer may only get lessons of the kind "tools": it judges the work with fresh eyes, so nothing about the code or its history reaches it'],
    ["factory/lessons/renamed.json", `its "id" is not the file's name`]]);
  assert.equal(lessonsVersion([lesson()]), "", "a proposal is not in force");
  const v = lessonsVersion(r.lessons); assert.match(v, /^[0-9a-f]{12}$/);
  assert.notEqual(lessonsVersion([accepted({ id: "b-accepted", text: "Other words." })]), v, "other wording, another version");
});

test("the problem an event shows is read by code from its fields", () => {
  assert.deepEqual(problemOf(ev("s1")), { rule: "disk-scan", head: "", summary: "find / -name x" });
  assert.deepEqual(problemOf({ event: "regulated", rule: "not-allowed", head: "python3", command: "python3 x.py" }), { rule: "not-allowed", head: "python3", summary: "python3 x.py" });
  assert.deepEqual(problemOf({ event: "regulated", rule: "not-allowed" }), { rule: "not-allowed", head: "", summary: "" });
  assert.equal(problemOf({ event: "regulated", rule: "fetch-hosts" }), null, "what a session may fetch is the stage's, not a habit");
  assert.equal(problemOf({ event: "regulated", tool: "x" }), null);
  assert.deepEqual(problemOf({ event: "off-list", path: "b.js" }), { rule: "off-list", head: "", summary: "b.js" });
  assert.deepEqual(problemOf({ event: "off-list" }), { rule: "off-list", head: "", summary: "" });
  assert.deepEqual(problemOf({ event: "worker", verdict: "step too big", milestone: "M1", step: "ab", tokensOut: 50000, turns: 3 }), { rule: "step too big", head: "", summary: "M1/ab: 50000 output tokens, 3 turns, no file of the step written" });
  assert.equal(problemOf({ event: "worker", verdict: "done" }), null); assert.equal(problemOf(null), null);
});

test("code drafts a lesson when the same problem shows in two or more sessions, worded by the harness's own reason", () => {
  assert.deepEqual(drafts([ev("s1"), ev("s1"), ev("s1")], FACTS), [], "three times in one session is one session");
  assert.deepEqual(drafts([ev(""), { ...ev("s2"), role: "explorer" }, { ...ev("s3"), role: undefined }], FACTS), [], "only sessions that name themselves and get lessons count");
  const [l] = drafts([ev("s1"), ev("s1"), ev("s2", { role: "fixer" }), ev("s3", { rule: "bare-wait-loop" })], FACTS);
  assert.deepEqual(lessonFaults(l), []);
  assert.deepEqual([l.id, l.state, l.kind, l.scope, l.for], ["tools-disk-scan", "proposed", "tools", "project", ["worker", "fixer"]]);
  assert.equal(l.title, 'Workers and Fixers were refused a command by the rule "disk-scan" 3 times in 2 sessions');
  assert.equal(l.text, "Search inside the project folder only (for example: find . -name ...). A search of the whole disk or the home folder is refused.");
  assert.deepEqual([l.evidence.count, l.evidence.sessions, l.evidence.events.length], [3, 2, 3]);
  assert.deepEqual(l.learnedOn, { piFactory: "0.2.0", model: "qwen", revision: 2 });
  assert.deepEqual(l.history, [{ state: "proposed", at: AT, by: "harness" }]);
  // A plan rule: the plan's own reason, without the rule's tag and without the line that only forbids trying again.
  const [net] = drafts([ev("s1", { rule: "no-network", command: "npm install x" }), ev("s3", { rule: "no-network", command: "npm install y" })], FACTS);
  assert.equal(net.text, "The project is built offline. Use what is installed.");
  assert.ok(["qwen", "other"].includes(net.learnedOn.model));
  // A command off the allow-list: the allow-list's reason for that command now.
  const [py] = drafts([ev("s1", { rule: "not-allowed", head: "python3", command: "python3 a.py" }), ev("s2", { rule: "not-allowed", head: "python3", command: undefined })], FACTS);
  assert.equal(py.id, "tools-not-allowed-python3"); assert.match(py.title, /were refused `python3` 2 times in 2 sessions/); assert.match(py.text, /`python3` is not a command an agent may run in this project/);
  // Files outside the step, and a step too big: fixed sentences.
  const [off] = drafts([{ at: AT, event: "off-list", path: "b.js", session: "s1", role: "worker" }, { at: AT, event: "off-list", path: "c.js", session: "s2", role: "worker" }], FACTS);
  assert.match(off.title, /tried to write a file outside their step/); assert.match(off.text, /^Write only the files your step lists/);
  const big = (session: string) => ({ at: AT, event: "worker", verdict: "step too big", milestone: "M1", step: "ab", tokensOut: 50000, turns: 3, session });
  const [size] = drafts([big("s1"), big("x9")], { ...FACTS, plan: null, models: {} });
  assert.deepEqual([size.id, size.kind, size.for, size.learnedOn.model], ["sizing-step-too-big", "sizing", ["worker"], ""]);
  assert.match(size.title, /^Workers ran out of their limit before they wrote a file of their step 2 times in 2 sessions$/);
  // No reason the harness itself gave: no lesson. A rule without a reason, an unknown rule, a command that is allowed now.
  assert.deepEqual(drafts([ev("s1", { rule: "silent" }), ev("s2", { rule: "silent" }), ev("s1", { rule: "gone" }), ev("s2", { rule: "gone" }),
    ev("s1", { rule: "not-allowed", head: "ls", command: "ls" }), ev("s2", { rule: "not-allowed", head: "ls", command: "ls" })], FACTS), []);
  // The most sessions first.
  assert.deepEqual(drafts([ev("s1"), ev("s2"), big("s1"), big("s2"), big("s3"), ev("s1", { rule: "bare-wait-loop" }), ev("s2", { rule: "bare-wait-loop" })], FACTS).map((x) => x.id), ["sizing-step-too-big", "tools-bare-wait-loop", "tools-disk-scan"]);
});

test("a draft is written once: a lesson that exists in any state, or a file that was refused, is not proposed again", () => {
  const dir = tmp(); const events = [ev("s1"), ev("s2")];
  assert.deepEqual(propose(dir, events, FACTS).map((l) => l.id), ["tools-disk-scan"]);
  assert.ok(existsSync(join(dir, LESSON_DIR, "tools-disk-scan.json")));
  assert.deepEqual(propose(dir, events, FACTS), []);
  writeLesson(dir, move(readLessons(dir).lessons[0], "not-now", "person", AT).lesson!);
  assert.deepEqual(propose(dir, [...events, ev("s3")], FACTS), [], "not now is a person's answer to this evidence");
  const big = (session: string) => ({ at: AT, event: "worker", verdict: "step too big", milestone: "M1", step: "ab", tokensOut: 1, turns: 1, session });
  mkdirSync(join(dir, LESSON_DIR), { recursive: true }); writeFileSync(join(dir, LESSON_DIR, "sizing-step-too-big.json"), "{");
  assert.deepEqual(propose(dir, [big("s1"), big("s2")], FACTS), [], "a broken file with that name stays for the person to look at");
  const long = "p".repeat(200);
  assert.deepEqual(propose(dir, [ev("s1", { rule: "not-allowed", head: long, command: `${long} x` }), ev("s2", { rule: "not-allowed", head: long, command: `${long} x` })], FACTS), [], "a draft the schema refuses is not written");
});

test("who gets a lesson is a filter on facts: the role, the plan's bundles, the step's files, the model", () => {
  const l = accepted();
  assert.equal(matches(l, { role: "worker" }), true);
  assert.equal(matches(lesson(), { role: "worker" }), false, "a proposal is given to nobody");
  assert.equal(matches(l, { role: "reviewer" }), false);
  const b = accepted({ when: { bundle: "ts-three-tier", stepKind: null, files: null, model: null } });
  assert.equal(matches(b, { role: "worker", bundles: ["ts-three-tier@1.2.0"] }), true); assert.equal(matches(b, { role: "worker", bundles: ["js-plain"] }), false); assert.equal(matches(b, { role: "worker" }), false);
  const f = accepted({ when: { bundle: null, stepKind: null, files: "src/tables/*.ts", model: null } });
  assert.equal(matches(f, { role: "worker", files: ["a.js", "src/tables/corner.ts"] }), true); assert.equal(matches(f, { role: "worker", files: ["src/tablesXcorner.tsx"] }), false); assert.equal(matches(f, { role: "worker" }), false);
  const m = accepted({ when: { bundle: null, stepKind: null, files: null, model: "qwen" } });
  assert.equal(matches(m, { role: "worker", model: "qwen" }), true); assert.equal(matches(m, { role: "worker", model: "other" }), false);
});

test("a session gets the matching lessons up to the cap: the problem seen last first, then the one seen most", () => {
  const text = "x".repeat(500);
  const all = [accepted({ id: "old", text, effect: { givenTo: 0, recurredIn: 0, lastSeen: null } }), accepted({ id: "new", text, effect: { givenTo: 0, recurredIn: 0, lastSeen: "2026-12-13T00:00:00Z" } }),
    accepted({ id: "often", text, evidence: { ...lesson().evidence, count: 9 } }), accepted({ id: "a-tie", text }), accepted({ id: "b-tie", text: "short" }), lesson({ id: "waiting" }), accepted({ id: "older", text, effect: { givenTo: 0, recurredIn: 0, lastSeen: null } })];
  const r = lessonsFor(all, { role: "worker" });
  assert.deepEqual(r.given.map((l) => l.id), ["new", "often", "b-tie"]); assert.deepEqual(r.over.map((l) => l.id), ["a-tie", "old", "older"]);
  assert.ok(r.given.reduce((n, l) => n + l.text.length + 3, 0) <= LESSONS_CAP);
  assert.deepEqual(lessonsFor(all, { role: "checker" }), { given: [], over: [] });
});

test("a lesson's effect is counted: the sessions that were given it, and in how many its problem came back", () => {
  const l = accepted(); const rec = (id: string, got = true) => ({ id, ...(got ? { context: { lessons: [l.id] } } : {}) });
  const recs = [rec("s1"), rec("s2"), rec("s3"), rec("s4"), rec("s5"), rec("s6", false), { id: "s7", context: {} }];
  const none = effects([l, lesson({ id: "waiting" })], recs, []);
  assert.deepEqual(none, { "tools-disk-scan": { givenTo: 5, recurredIn: 0, lastSeen: AT, weak: false } });
  const later = "2026-12-13T09:00:00.000Z";
  const some = effects([l], recs, [ev("s1"), ev("s1"), ev("s2"), ev("s6"), ev("s3", { rule: "bare-wait-loop" }), ev("s3", { at: later })]);
  assert.deepEqual(some[l.id], { givenTo: JUDGE_AFTER, recurredIn: 3, lastSeen: later, weak: true }, "given to five, came back in three: it does not help");
  assert.equal(effects([l], recs.slice(0, 4), [ev("s1"), ev("s2"), ev("s3")])[l.id].weak, false, "too few sessions to judge");
  const dir = tmp(); writeLesson(dir, l); writeLesson(dir, lesson({ id: "waiting" }));
  assert.deepEqual(recordEffects(dir, recs, [ev("s1")]), ["tools-disk-scan"]);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, LESSON_DIR, "tools-disk-scan.json"), "utf8")).effect, { givenTo: 5, recurredIn: 1, lastSeen: AT });
  assert.deepEqual(recordEffects(dir, recs, [ev("s1")]), [], "nothing changed, nothing written");
});

test("the planner's table says what one worker session managed, from the session records", () => {
  const r = (over: Record<string, unknown>) => ({ role: "worker", milestone: "M1", step: "a", files: ["a.js"], verdict: "done", turns: 4, tokensOut: 1500, started: 1, model: "qwen", ...over });
  assert.equal(sizingTable([]), "");
  assert.equal(sizingTable([r({ role: "reviewer" }), r({ step: undefined }), r({ verdict: undefined }), r({ verdict: "interrupted" }), r({ verdict: "model error" })] as any), "");
  const t = sizingTable([
    r({ step: "b", started: 5, files: ["b.js", "c.js"], verdict: "gate red", tokensOut: 3000 }), r({ step: "b", started: 6, files: ["b.js", "c.js"], tokensOut: 2600 }),
    r({}), r({ step: "big", started: 3, files: undefined, model: "", verdict: "step too big", tokensOut: 41000, turns: 2 }), r({ step: "empty", started: 4, files: [] }),
  ] as any);
  assert.deepEqual(t.split("\n"), [
    "- M1/a (1 file, qwen): done in one session (4 turns, 1500 output tokens)",
    "- M1/big (files not recorded): too big for one session (stopped after 41k output tokens and 2 turns with no file written)",
    "- M1/empty (files not recorded, qwen): done in one session (4 turns, 1500 output tokens)",
    "- M1/b (2 files, qwen): 2 sessions (gate red, done; 6k output tokens in all)"]);
  assert.equal(sizingTable([r({}), r({ step: "z", started: 2 })] as any, 1), "- M1/z (1 file, qwen): done in one session (4 turns, 1500 output tokens)", "the newest steps are kept");
});

test("the window gets the proposals that wait (a few at a time), the lessons in force with their effect, and the refused files", () => {
  const dir = tmp();
  for (const [i, id] of ["p1", "p2", "p3", "p4"].entries()) writeLesson(dir, lesson({ id, evidence: { ...lesson().evidence, sessions: 2 + (i === 3 ? 3 : 0), count: 9 } }));
  writeLesson(dir, accepted({ id: "on" })); writeFileSync(join(dir, LESSON_DIR, "bad.json"), "{}");
  const v = lessonsView(dir, [{ id: "s1", context: { lessons: ["on"] } }], []);
  assert.deepEqual(v.proposed.map((l) => l.id), ["p4", "p1", "p2"]); assert.equal(v.proposed.length, MAX_SHOWN); assert.equal(v.more, 1);
  assert.deepEqual(v.accepted.map((l) => [l.id, l.effect.givenTo]), [["on", 1]]);
  assert.equal(v.version, lessonsVersion([accepted({ id: "on" })])); assert.equal(v.refused[0].file, "factory/lessons/bad.json");
  assert.equal(lessonsView(tmp(), [], []).more, 0);
});
