import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_POLICY, NOTES_CAP, POLICY_LIMITS, contextFor, policyChanges, policyFaults, policyOf, renderContext, reviewerPast, saidLine, type RunRecord } from "../../../src/context/context.ts";
import type { Rec } from "../../../src/view/build.ts";
import type { Lesson } from "../../../src/context/experience.ts";

const T0 = Date.parse("2026-01-01T00:00:00Z");
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const rec = (over: Partial<Rec>): Rec => ({ id: Math.random().toString(36).slice(2), run: 1, label: "l", role: "worker", milestone: "M1", stage: "build", step: "a", model: "m",
  started: T0, ended: T0 + 10_000, turns: 1, tokensIn: 1, tokensOut: 1, cost: 0, lines: [], now: "", ...over });
const rr = (recs: Rec[], events: any[] = [], since = T0): RunRecord => ({ recs, events, since });

test("saidLine: a DEVIATION or BLOCKED line wins, else the last line, capped", () => {
  assert.equal(saidLine("did things\nDEVIATION: no lib\nbye"), "DEVIATION: no lib");
  assert.equal(saidLine("one\n\n  two  \n"), "two");
  assert.equal(saidLine(), "");
  assert.equal(saidLine("x".repeat(400)).length, 300);
  // #161: a bare DONE carries the lines before it, which say what the worker found.
  assert.equal(saidLine("wrote test/cli.test.mjs\nConfirmed: on Node 25 `node --test <dir>` is broken\nDONE"), "wrote test/cli.test.mjs / Confirmed: on Node 25 `node --test <dir>` is broken · DONE");
  assert.equal(saidLine("a\nb\nc\nd\n**DONE.**"), "b / c / d · DONE");
  assert.equal(saidLine("DONE"), "DONE");
  assert.equal(saidLine("y".repeat(400) + "\nDONE").length, 287);
});

test("worker: a red attempt with blame is told; interrupted, model error, clean and older attempts are left out with reasons", () => {
  const recs = [
    rec({ started: T0 - 5000, ended: T0 - 4000, verdict: "done" }),                 // earlier approval
    rec({ started: T0 + 1000, ended: T0 + 2000, verdict: "interrupted" }),
    rec({ started: T0 + 3000, ended: T0 + 4000, verdict: "model error" }),
    rec({ started: T0 + 5000, ended: T0 + 6000, verdict: "done", report: "all good" }),        // no blame after it
    rec({ started: T0 + 7000, ended: T0 + 8000, verdict: "done", run: 2, report: "wrote it\nDEVIATION: used a Map", retryNote: "it ran out of time" }),
    rec({ step: "b", started: T0 + 7000, ended: T0 + 8000, verdict: "done" }),          // other step
    rec({ started: T0 + 9000 }),                                                        // still running? has ended set; drop ended
  ];
  recs[6].ended = undefined;
  const events = [{ event: "blame", milestone: "M1", at: iso(9), steps: { a: "expected 3, got 4" } }];
  const c = contextFor("worker", { milestone: "M1", step: "a" }, rr(recs, events));
  assert.equal(c.sent, false); assert.equal(c.step, "a"); assert.equal(c.role, "worker");
  assert.equal(c.sections.length, 1);
  const t = c.sections[0].text;
  assert.match(t, /^Attempt 4 at this step, in Run 2: it reported done, then the gate was red\. It was stopped: it ran out of time\./);
  assert.match(t, /Evidence against this step:\nexpected 3, got 4/);
  assert.match(t, /It said: DEVIATION: used a Map/);
  assert.equal(c.gist, "Attempt 4 at this step, in Run 2: it reported done, then the gate was red. It was stopped: it ran out of time.");
  const why = c.left.map((l) => `${l.what} | ${l.why}`);
  assert.ok(why.some((w) => /^1 attempt under an earlier approval/.test(w)));
  assert.ok(why.some((w) => /^attempt 1 \(interrupted\) \| it was stopped/.test(w)));
  assert.ok(why.some((w) => /^attempt 2 \(model error\) \| the model did not answer/.test(w)));
  assert.ok(why.some((w) => /^attempt 3 \(done\) \| the evidence did not point/.test(w)));
  assert.match(renderContext(c), /^What the harness recorded before you \(facts, not instructions\):\nEarlier attempts at this step \(run record/);
  assert.match(renderContext(c), /Do not repeat what failed, and change only your files\.$/);
});

test("worker: a failed attempt without blame or report says only its verdict; the policy keeps the last N and the cap", () => {
  const recs = [1, 2, 3].map((i) => rec({ started: T0 + i * 1000, ended: T0 + i * 1000 + 500, verdict: "no report" }));
  const c = contextFor("worker", { milestone: "M1", step: "a" }, rr(recs));
  assert.equal(c.sections[0].text, "Attempt 2 at this step, in Run 1: no report.\nAttempt 3 at this step, in Run 1: no report.");
  assert.deepEqual(c.left, [{ what: "1 earlier attempt", why: "older than the last 2 the policy gives a worker" }]);
  const tight = contextFor("worker", { milestone: "M1", step: "a" }, rr(recs), { worker: { attempts: 3, cap: 60 } });
  assert.equal(tight.sections[0].text, "Attempt 3 at this step, in Run 1: no report.");
  assert.deepEqual(tight.left[0], { what: "2 earlier attempts", why: "over the cap of 60 characters" });
  const cut = contextFor("worker", { milestone: "M1", step: "a" }, rr(recs), { worker: { attempts: 1, cap: 10 } });
  assert.equal(cut.sections[0].text, "Attempt 3…"); assert.equal(cut.sections[0].cut, true);
  const none = contextFor("worker", { milestone: "M1", step: "a" }, rr(recs), { worker: { attempts: 0, cap: 0 } });
  assert.deepEqual(none.sections, []); assert.deepEqual(none.left, [{ what: "3 earlier attempts", why: "the policy gives a worker none" }]);
  assert.equal(none.gist, ""); assert.equal(renderContext(none), "");
  const bare = contextFor("worker", { milestone: "M1", step: "a" }, rr([rec({ started: T0 + 1000 })], [{ event: "blame", milestone: "M1", at: iso(30), steps: { a: "red" } }]));
  assert.equal(bare.sections[0].text, "Attempt 1 at this step, in Run 1: ended.\nEvidence against this step:\nred");
  const unknown = contextFor("worker", { milestone: "M1", step: "a" }, rr([]), {});
  assert.deepEqual(unknown.sections, []); assert.deepEqual(unknown.left, []);
});

test("fixer: fixes of its stage thrown away under this approval", () => {
  const events = [
    { event: "fix", milestone: "M1", stage: "review", cycle: 1, merged: false, why: " 2 failing \n", at: iso(5) },
    { event: "fix", milestone: "M1", stage: "review", cycle: 2, merged: true, at: iso(6) },
    { event: "fix", milestone: "M1", stage: "other", cycle: 1, merged: false, why: "x", at: iso(6) },
    { event: "fix", milestone: "M1", stage: "review", cycle: 0, merged: false, at: iso(-5) },
    { event: "fix", milestone: "M1", stage: "review", cycle: 3, merged: false },
    { event: "fix", milestone: "M1", stage: "late", cycle: 4, merged: false, at: iso(9) },
  ];
  const c = contextFor("fixer", { milestone: "M1", stage: "review" }, rr([], events));
  assert.equal(c.stage, "review");
  assert.equal(c.sections[0].text, "Fix 1 was thrown away: the gate turned red.\n2 failing");
  assert.match(renderContext(c), /Do not repeat a fix that was thrown away\.$/);
  assert.equal(contextFor("fixer", { milestone: "M1", stage: "late" }, rr([], events)).sections[0].text, "Fix 4 was thrown away: the gate turned red.");
  assert.equal(contextFor("fixer", { milestone: "M1", stage: "other" }, rr([], events), DEFAULT_POLICY, true).sent, true);
});

test("main: each step's last attempt with the latest evidence", () => {
  const recs = [
    rec({ step: "a", started: T0 + 1000, verdict: "no report" }),
    rec({ step: "a", started: T0 + 2000, verdict: "done", report: "ok" }),
    rec({ step: "b", started: T0 + 3000, verdict: "model error" }),
    rec({ step: "c", started: T0 + 4000 }),
    rec({ step: "d", started: T0 + 4500, verdict: "done", summary: "short one" }),
    rec({ step: "a", started: T0 - 9000 }),
    rec({ role: "reviewer", step: "a", started: T0 + 5000 }),
  ];
  const events = [{ event: "blame", milestone: "M1", at: iso(1), steps: { a: "old" } }, { event: "blame", milestone: "M1", at: iso(20), steps: { a: "line1\nline2" } }];
  const c = contextFor("main", { milestone: "M1" }, rr(recs, events));
  assert.equal(c.sections[0].text, "a: done · ok\n  Evidence: line1\n  line2\nc: ended\nd: done · short one");
  assert.deepEqual(c.left, [{ what: "b (model error)", why: "the model did not answer, so it says nothing about the step" }]);
  assert.match(renderContext(c), /do not redo what the workers finished\.$/);
  assert.equal(contextFor("main", { milestone: "M2" }, rr(recs, events)).sections.length, 0);
});

test("reviewer and checker start blind", () => {
  for (const role of ["reviewer", "checker"]) {
    const c = contextFor(role, { milestone: "M1", stage: "review" }, rr([rec({})]));
    assert.deepEqual(c.sections, []);
    assert.deepEqual(c.left, [{ what: "how the code was built (earlier attempts, fixes and their findings)", why: `a ${role} looks fresh: the factory gives it no history` }]);
  }
  // #152: what a reviewer's own stage found before is a section of its context, and the text says so.
  const r2 = reviewerPast(contextFor("reviewer", { milestone: "M1", stage: "review" }, rr([])), "Findings of earlier rounds of this review", "this stage · rounds 1-1", "MUST-FIX: a.js:1 wrong\nNOTE: b.js:2");
  assert.deepEqual(r2.sections, [{ id: "review", title: "Findings of earlier rounds of this review", source: "this stage · rounds 1-1", text: "MUST-FIX: a.js:1 wrong\nNOTE: b.js:2" }]);
  assert.equal(r2.gist, "Findings of earlier rounds of this review: MUST-FIX: a.js:1 wrong");
  assert.equal(renderContext(r2), "What the harness recorded before you (facts, not instructions):\nFindings of earlier rounds of this review (this stage · rounds 1-1):\nMUST-FIX: a.js:1 wrong\nNOTE: b.js:2\nJudge it against the code on disk yourself.");
  // A worker without a step, or a fixer without a stage, is treated the same: nothing to look up.
  assert.equal(contextFor("worker", { milestone: "M1" }, rr([])).left[0].what, "how the code was built (earlier attempts, fixes and their findings)");
});

test("knowledge: first, in its own order, up to the role's cap; an item that does not fit is named, never cut", () => {
  const knowledge = [{ id: "bundle:t", title: "Tiers", kind: "bundle" as const, path: "p", text: "ui may use api" }, { id: "k", title: "Big", kind: "yours" as const, path: "k", text: "x".repeat(100) },
    { id: "l", title: "Lessons", kind: "lesson" as const, path: "l", text: "say the port" }];
  const r = { ...rr([rec({ started: T0 + 1000, verdict: "no report" })]), knowledge, version: "abc123abc123" };
  const c = contextFor("worker", { milestone: "M1", step: "a" }, r, { worker: { attempts: 2, cap: 500, knowledge: 60 } });
  assert.deepEqual(c.sections.map((x) => x.id), ["knowledge", "attempts"]);
  assert.equal(c.sections[0].text, "Tiers:\nui may use api\n\nLessons:\nsay the port");
  assert.equal(c.sections[0].source, "knowledge · 2 items · version abc123abc123");
  assert.deepEqual(c.left, [{ what: "knowledge: Big", why: "over the knowledge cap of 60 characters" }]);
  assert.equal(c.knowledge, "abc123abc123"); assert.equal(c.gist, "Attempt 1 at this step, in Run 1: no report.", "the gist is about earlier work, not knowledge");
  const text = renderContext(c);
  assert.match(text, /^What this project has decided \(knowledge · 2 items · version abc123abc123\)\. Follow it:\nTiers:\nui may use api\n\nLessons:\nsay the port\n\nWhat the harness recorded before you/);
  // A reviewer gets the knowledge and no history; a checker gets neither.
  const rv = contextFor("reviewer", { milestone: "M1", stage: "review" }, r);
  assert.deepEqual(rv.sections.map((x) => x.id), ["knowledge"]); assert.match(renderContext(rv), /^What this project has decided \(knowledge · 3 items · version abc123abc123\)\. Follow it:/);
  const ck = contextFor("checker", { milestone: "M1" }, { ...r, version: "" });
  assert.deepEqual(ck.sections, []); assert.equal(ck.left[0].what, "3 knowledge items"); assert.equal(ck.left[0].why, "the policy gives a checker no knowledge"); assert.equal(ck.knowledge, "");
  // Nothing fits: no section, every item named.
  assert.deepEqual(contextFor("main", { milestone: "M1" }, r, { main: { attempts: 1, cap: 100, knowledge: 5 } }).left.map((x) => x.what), ["knowledge: Tiers", "knowledge: Big", "knowledge: Lessons"]);
  assert.equal(contextFor("main", { milestone: "M1" }, { ...rr([]), knowledge: [knowledge[0]], version: "" }, { main: { attempts: 1, cap: 100, knowledge: 100 } }).sections[0].source, "knowledge · 1 item");
});

test("policy in the plan: numbers within the limits, narrowing allowed, no history for a reviewer or the checker", () => {
  assert.deepEqual(policyFaults(undefined), []);
  assert.deepEqual(policyFaults({ worker: { attempts: 1, cap: 800 }, fixer: { attempts: 0 }, reviewer: { knowledge: 0, attempts: 0 }, checker: { knowledge: 1000 } }), []);
  assert.deepEqual(policyFaults([]), ['"context" must be an object: { "<role>": { "attempts": n, "cap": n, "knowledge": n } }']);
  assert.deepEqual(policyFaults(null), policyFaults("x"));
  assert.deepEqual(policyFaults({ tester: {}, worker: 3, main: [], fixer: { depth: 1, attempts: 1.5, cap: -1, knowledge: POLICY_LIMITS.knowledge + 1 } }), [
    '"context" names an unknown role "tester"; the roles are worker, fixer, main, reviewer, checker',
    'context.worker must be an object with "attempts", "cap" or "knowledge"',
    'context.main must be an object with "attempts", "cap" or "knowledge"',
    'context.fixer has an unknown key "depth"; the keys are attempts, cap, knowledge',
    "context.fixer.attempts must be a whole number from 0 to 5",
    "context.fixer.cap must be a whole number from 0 to 6000",
    "context.fixer.knowledge must be a whole number from 0 to 8000"]);
  assert.deepEqual(policyFaults({ reviewer: { attempts: 2 }, checker: { cap: 500 } }), [
    "context.reviewer.attempts is refused: a reviewer looks with fresh eyes, so the factory gives it no history of the run (earlier attempts, findings, fixes). A plan may narrow what a role gets, not widen this",
    "context.checker.cap is refused: a checker looks with fresh eyes, so the factory gives it no history of the run (earlier attempts, findings, fixes). A plan may narrow what a role gets, not widen this"]);
  const plan = { context: { worker: { attempts: 1 }, checker: { knowledge: 1000 }, main: "x" } };
  assert.deepEqual(policyOf(plan).worker, { attempts: 1, cap: 1500, knowledge: 3000 });
  assert.deepEqual(policyOf(plan).main, DEFAULT_POLICY.main);
  assert.deepEqual(policyOf(null), Object.fromEntries(Object.entries(DEFAULT_POLICY)));
  assert.deepEqual(policyChanges(plan), [{ role: "worker", key: "attempts", from: 2, to: 1 }, { role: "checker", key: "knowledge", from: 0, to: 1000 }]);
  assert.deepEqual(policyChanges({}), []);
});

test("worker: the notes workers before it left are handed on, newest per step, as their own words (#199)", () => {
  const recs = [
    rec({ step: "solver", started: T0 + 1000, ended: T0 + 2000, verdict: "step too big", notes: "old notes" }),
    rec({ step: "solver", started: T0 + 3000, ended: T0 + 4000, verdict: "step too big", run: 2, notes: " the table has 24 entries \n" }),
    rec({ step: "solver", started: T0 + 5000, ended: T0 + 6000, verdict: "interrupted" }),                      // kept none
    rec({ step: "solver.one", started: T0 + 7000, ended: T0 + 8000, verdict: "done", notes: "skeleton runs" }),
    rec({ step: "solver.one", started: T0 - 9000, ended: T0 - 8000, verdict: "done", notes: "earlier approval" }),
    rec({ step: "other", started: T0 + 7000, ended: T0 + 8000, verdict: "done", notes: "not for you" }),
    rec({ step: "solver.two", started: T0 + 9000, ended: T0 + 9500, notes: "my own last try" }),
  ];
  const c = contextFor("worker", { milestone: "M1", step: "solver.two", notesFrom: ["solver", "solver.one", "solver"] }, rr(recs));
  const n = c.sections.find((s) => s.id === "notes")!;
  assert.equal(n.source, "the workers' own words · copied by the harness, not checked");
  assert.equal(n.text, "Notes of the worker of solver, Run 2 (it ended as: step too big):\nthe table has 24 entries\nNotes of the worker of solver.one, Run 1 (it ended as: done):\nskeleton runs\nNotes of the worker of solver.two, Run 1 (it ended as: ended):\nmy own last try");
  assert.match(renderContext(c), /Notes the workers before you left \(the workers' own words/);
  // No notes: no section. A role without history gets none, and that is named. Over the cap: the newest are kept.
  assert.equal(contextFor("worker", { milestone: "M1", step: "zzz" }, rr(recs)).sections.length, 0);
  const none = contextFor("worker", { milestone: "M1", step: "solver.two", notesFrom: ["solver"] }, rr(recs), { ...DEFAULT_POLICY, worker: { attempts: 0, cap: 0 } });
  assert.equal(none.sections.some((x) => x.id === "notes"), false); assert.ok(none.left.some((l) => l.what === "2 workers' notes" && /gives a worker none/.test(l.why)));
  const one = contextFor("worker", { milestone: "M1", step: "solver.one" }, rr(recs), { ...DEFAULT_POLICY, worker: { attempts: 0, cap: 0 } });
  assert.ok(one.left.some((l) => l.what === "1 worker's notes"));
  const big = [rec({ step: "a", started: T0 + 1, ended: T0 + 2, notes: "x".repeat(2000) }), rec({ step: "b", started: T0 + 1, ended: T0 + 2, notes: "y".repeat(2000) })];
  const cut = contextFor("worker", { milestone: "M1", step: "b", notesFrom: ["a"] }, rr(big));
  const kept = cut.sections.find((x) => x.id === "notes")!;
  assert.ok(kept.text.length <= NOTES_CAP); assert.match(kept.text, /^Notes of the worker of b/);
  assert.ok(cut.left.some((l) => l.what === "1 worker's notes" && /over the cap of 2500 characters for notes/.test(l.why)));
  const huge = contextFor("worker", { milestone: "M1", step: "a" }, rr([rec({ step: "a", started: T0 + 1, ended: T0 + 2, notes: "z".repeat(4000) })]));
  assert.equal(huge.sections.find((x) => x.id === "notes")!.cut, true);
});

test("#200: accepted lessons that match the session are a section of their own, named on the context, and never history", () => {
  const AT = "2026-12-12T10:00:00.000Z";
  const l = (over: Partial<Lesson> = {}): Lesson => ({ schema: 1, id: "tools-disk-scan", state: "accepted", scope: "project", kind: "tools", title: "Refused scans", text: "Search inside the project folder only.", for: ["worker", "reviewer"],
    when: { bundle: null, stepKind: null, files: null, model: null }, evidence: { rule: "disk-scan", head: "", count: 2, sessions: 2, events: [{ at: AT, event: "regulated", session: "s1", summary: "find /" }] },
    learnedOn: { piFactory: "0.2.0", model: "m", revision: 1 }, history: [{ state: "proposed", at: AT, by: "harness" }, { state: "accepted", at: AT, by: "person" }], effect: { givenTo: 0, recurredIn: 0, lastSeen: AT }, ...over });
  const lessons = [l(), l({ id: "ts-only", text: "Tables go in src/tables.", for: ["worker"], when: { bundle: "ts-three-tier", stepKind: null, files: "src/*.ts", model: "m" } }), l({ id: "huge", text: "h".repeat(600), for: ["worker"], effect: { givenTo: 0, recurredIn: 0, lastSeen: null } }),
    l({ id: "big-2", text: "g".repeat(590), for: ["worker"] })];
  const r: RunRecord = { ...rr([]), lessons, bundles: ["ts-three-tier@1.0.0"] };
  const w = contextFor("worker", { milestone: "M1", step: "a", files: ["src/a.ts"], model: "m" }, r, DEFAULT_POLICY, true);
  assert.deepEqual(w.lessons, ["big-2", "tools-disk-scan", "ts-only"]);
  assert.deepEqual(w.left, [{ what: "lesson: Refused scans", why: "over the cap for lessons" }]);
  assert.equal(w.sections[0].id, "lessons"); assert.equal(w.sections[0].source, "lessons · 3 lessons a person accepted");
  assert.match(renderContext(w), /^What earlier sessions ran into in this project \(lessons · 3 lessons a person accepted\)\. Follow them from the start:\n- g+\n- Search inside the project folder only\.\n- Tables go in src\/tables\.$/);
  // Another step, no bundle: only what matches. A reviewer gets its tools lesson and still no history; a role no lesson is for gets none.
  const other = contextFor("worker", { milestone: "M1", step: "b", files: ["b.js"] }, { ...rr([]), lessons: lessons.slice(0, 2) });
  assert.deepEqual(other.lessons, ["tools-disk-scan"]);
  const rv = contextFor("reviewer", { milestone: "M1", stage: "review" }, r);
  assert.deepEqual(rv.lessons, ["tools-disk-scan"]); assert.ok(rv.left.some((x) => /looks fresh/.test(x.why)));
  assert.equal(contextFor("checker", { milestone: "M1" }, { ...rr([]), lessons: [l({ for: ["worker"] })] }).lessons, undefined);
  // With knowledge and history: knowledge, then lessons, then what happened.
  const full = contextFor("worker", { milestone: "M1", step: "a" }, { ...rr([rec({ step: "a", verdict: "gate red", summary: "tried x", started: T0 + 1, ended: T0 + 2 })]), lessons: [l()], knowledge: [{ id: "k", title: "K", kind: "yours", path: "k.md", text: "decided" }], version: "v1" });
  assert.match(renderContext(full), /^What this project has decided[\s\S]*\n\nWhat earlier sessions ran into in this project[\s\S]*\n\nWhat the harness recorded before you/);
});
