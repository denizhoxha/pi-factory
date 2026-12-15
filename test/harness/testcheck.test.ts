// The test check (#120, #121): bugs are planted where the fast tests run, the slow tests get their own and are told
// apart, the reference of a round is kept for the next one while the contract is the same, and a person may accept
// the rate a round reached. The reference is built by the scripted fake worker; the tests and the bugs are real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, utimesSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { CONTRACT, DESIGN_JSON, project, validPlan, write } from "../helpers.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";
import { loadPage } from "../page.ts";

const DECISIONS = "## Decisions\n1. a\n2. b\n3. c\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nNone\n";
// The reference: logic the fast test runs, one function it never calls, and window code only the slow test loads.
const CALC = "export function add(a, b) { return a + b; }\nexport function sub(a, b) { return a - b; }\nexport function clamp(n) { if (n > 100) return 100; return n; }\nexport function never(n) {\n  return n > 7;\n}\n";
const MAIN = "export function spin(a) { return a + 1; }\nexport function zoom(z) { return z > 3; }\n";
const FAST = `// [R1] [R2] [R3]
let bad = 0; const ok = (name, c) => { console.log((c ? "PASS " : "FAIL ") + name); if (!c) bad++; };
try {
  const { add, sub, clamp } = await import("../../src/calc.mjs");
  ok("R1 add", add(1, 2) === 3); ok("R2 sub", sub(3, 1) === 2); ok("R3 clamp keeps", clamp(5) === 5);
} catch (e) { ok("the product loads: " + e.message, false); }
process.exit(bad ? 1 : 0);
`;
// The sharper version also meets the edge of clamp, so the bug "100 → 101" is caught.
const SHARP = FAST.replace('ok("R3 clamp keeps", clamp(5) === 5);', 'ok("R3 clamp keeps", clamp(5) === 5); ok("R3 clamp cuts", clamp(101) === 100);');
const SLOW = `// @slow [R3] the window
const { spin } = await import("../../js/main.mjs").catch(() => ({ spin: () => 0 }));
if (spin(1) !== 2) { console.log("FAIL spin"); process.exit(1); }
console.log("PASS spin");
`;
const REFERENCE = { match: "^You are writing a reference implementation", write: { "src/calc.mjs": CALC, "js/main.mjs": MAIN }, text: "DONE" };
const lastNote = (f: any) => f.notes.at(-1)!.text;
const planning = (dir: string) => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8"));
const refHome = (dir: string) => join(process.env.PI_FACTORY_HOME!, "refs", createHash("sha256").update(dir).digest("hex").slice(0, 16));

/** A project at the test check stage, with one fast and one slow test. */
async function atTestcheck(extra: Record<string, string> = {}) {
  const dir = project(extra);
  const w = useFakeWorker([REFERENCE, { match: "CANNOT-PASS", text: "NONE" }], dir);
  // Planning starts without a person at the keyboard, so no window opens; `c` is the person in interactive pi.
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --product a calculator with a window", c);
  write(dir, { "factory/draft/DECISIONS.md": DECISIONS }); await f.factory("next", c);
  write(dir, { "factory/CONTRACT.md": CONTRACT }); await f.factory("next", c);
  write(dir, { "factory/design.json": DESIGN_JSON }); await f.factory("next", c);
  write(dir, { "factory/acceptance/m1-calc.test.mjs": FAST, "factory/acceptance/m2-window.test.mjs": SLOW }); await f.factory("next", c);
  assert.equal(planning(dir).stage, "testcheck", lastNote(f));
  return { dir, f, c: f.ctx(dir, { hasUI: true }), w };
}
const references = (w: { log: () => any[] }) => w.log().filter((x) => /reference implementation/.test(x.first)).length;

test("#120: bugs are planted where the fast tests run; the slow tests get their own, told apart; the next round uses the same reference", async () => {
  const { dir, f, c, w } = await atTestcheck();
  await f.factory("testcheck", c);
  const tc = planning(dir).testcheck;
  assert.deepEqual(tc.failing, []);
  // Four bugs in the three lines the fast test runs; the one it misses is the edge of clamp. Nothing was planted in never() or in the window code.
  assert.deepEqual([tc.mutants, tc.killed, tc.rate, tc.ok, tc.reach], [4, 3, 75, false, "coverage"]);
  assert.deepEqual(tc.survivors, ["src/calc.mjs:3 n → n+1 — export function clamp(n) { if (n > 100) return 100; return n; }"]);
  assert.deepEqual(tc.unreached, [{ file: "js/main.mjs", lines: 2, missed: 2 }, { file: "src/calc.mjs", lines: 6, missed: 3 }]);
  // The slow pass: bugs in the lines no fast test runs, and the slow test with the fast ones to catch them. It does not change the rate.
  assert.deepEqual([tc.slow.tests, tc.slow.mutants, tc.slow.killed], [1, 6, 2]);
  assert.ok(tc.slow.survivors.every((x: string) => /^(js\/main\.mjs:2|src\/calc\.mjs:5) /.test(x)), tc.slow.survivors.join("\n"));
  assert.deepEqual(tc.reference, { kept: false, round: 1 });
  assert.match(lastNote(f), /^factory: the test check did not pass \(75% of 4 mutants caught; 80% needed\):\n- a mutant survived: src\/calc\.mjs:3 n → n\+1/);
  assert.match(lastNote(f), /\nNot counted in the rate: slow tests: caught 2 of 6 bugs planted in code the fast tests do not run\.\nNot checked by planted bugs: reached only by slow tests or by no test:\n- js\/main\.mjs: none of its 2 code lines\n- src\/calc\.mjs: 3 of 6 code lines\nStrengthen the tests, accept 75% with \/factory testcheck accept \[note\], or \/factory next skip\.$/);
  // The reference is kept outside the project, whole again after the last planted bug, and nothing of it is in the project.
  assert.equal(readFileSync(join(refHome(dir), "ref/src/calc.mjs"), "utf8"), CALC);
  assert.equal(readFileSync(join(refHome(dir), "ref/js/main.mjs"), "utf8"), MAIN);
  assert.ok(!existsSync(join(refHome(dir), "planting")) && !existsSync(join(dir, "src")) && !existsSync(join(dir, "js")));

  // Round 2: only a test changed. No worker runs; the same bugs are planted in the same reference, and the sharper test catches the fourth.
  write(dir, { "factory/acceptance/m1-calc.test.mjs": SHARP });
  await f.factory("testcheck fast", c);
  const two = planning(dir).testcheck;
  assert.equal(references(w), 1, "the reference was built once");
  assert.deepEqual([two.mutants, two.killed, two.rate, two.ok, two.tokensOut], [4, 4, 100, true, 0]);
  assert.deepEqual(two.reference, { kept: true, round: 1 });
  assert.equal(two.slow, undefined, "`testcheck fast` leaves the slow pass out");
  assert.match(lastNote(f), /the tests caught 100% of 4 mutants\. Continue with \/factory next\.\nSame reference as round 1: the same bugs were planted, so the rate compares with that round\./);
  assert.deepEqual(events(dir, "testcheck").filter((e) => e.ok !== undefined).map((e) => [e.round, e.reference, e.refRound, e.rate]), [[1, "new", 1, 75], [2, "same", 1, 100]]);

  // The contract changes: the kept reference no longer answers it, so round 3 builds a new one.
  write(dir, { "factory/CONTRACT.md": CONTRACT + "\nA note.\n" });
  await f.factory("testcheck", c);
  assert.equal(references(w), 2);
  assert.deepEqual(planning(dir).testcheck.reference, { kept: false, round: 3 });
  // "New reference" does the same without a change.
  await f.factory("testcheck new", c);
  assert.equal(references(w), 3);
  assert.deepEqual(events(dir, "testcheck").filter((e) => e.ok !== undefined).map((e) => e.reference), ["new", "same", "new", "new"]);
  // Leaving the stage deletes the kept reference.
  await f.factory("next", c);
  assert.equal(planning(dir).stage, "plan");
  assert.ok(!existsSync(refHome(dir)));
});

test("#120: the Test check tab tells the two kinds of surviving bug apart, and says which reference each round used", async () => {
  const { dir, f, c } = await atTestcheck();
  const win = await openWindow(f, dir);
  await win.msg({ type: "testcheck" });
  const s = win.state();
  assert.deepEqual(s.tcRuns.map((r: any) => [r.round, r.reference, r.rate, r.slow.killed, r.slow.mutants]), [[1, "new", 75, 2, 6]]);
  const p = loadPage(s);
  const html = p.view("testcheckHtml()", "bindTc()");
  assert.match(html, /<td>src\/calc\.mjs:3<\/td><td><code>n → n\+1<\/code><\/td><td><code>[^<]*<\/code><\/td><td>the fast tests run this line: counts<\/td>/);
  assert.match(html, /<td>js\/main\.mjs:2<\/td><td><code>[^<]*<\/code><\/td><td><code>[^<]*<\/code><\/td><td>only slow tests reach this line: not counted<\/td>/);
  assert.match(p.text(), /Not checked by planted bugs Reached only by slow tests or by no test: .* js\/main\.mjs all 2 src\/calc\.mjs 3 of 6/);
  assert.match(p.text(), /Slow tests caught 2 of 6 bugs planted in lines the fast tests do not run · not counted in the rate/);
  assert.match(p.text(), /Round Ended Reference Result 1 \S+( [AP]M)? new 75% of 4 planted bugs caught, 80% needed · slow tests: 2 of 6/);
  // "Ask pi to close the gaps" names only the bugs in code the fast tests run.
  p.click('[data-tc="surv"]');
  // One line per must-fix survivor, said as a change the tests did not notice (#117): the slow ones are not sent.
  assert.deepEqual(p.sent.at(-1).text.split("\n- ").slice(1), s.planning.testcheck.survivors.map((x: string) => { const m = /^(\S+?):\d+ (.+?) — (.*)$/.exec(x)!; return `the tests did not notice this change: ${m[2]}, in the line \`${m[3]}\` (the reference had it in ${m[1]})`; }));
  // "New reference" asks for a new one; a second round after it says so in the table.
  p.view("testcheckHtml()", "bindTc()"); p.click('[data-tc="fresh"]');
  assert.deepEqual(p.sent.at(-1), { type: "testcheck", fresh: true });
  await win.msg({ type: "testcheck" });
  assert.deepEqual(win.state().tcRuns.map((r: any) => [r.round, r.reference, r.refRound]), [[1, "new", 1], [2, "same", 1]]);
  p.set(win.state());
  assert.match((p.view("testcheckHtml()"), p.text()), /2 \S+( [AP]M)? same as round 1 75% of 4 planted bugs caught/);
  win.close(); void c;
});

test("#121: after a round the person accepts the rate: the stage is done, it is logged, and the approval shows it", async () => {
  const { dir, f, c } = await atTestcheck();
  const win = await openWindow(f, dir);
  // Before any complete round there is no button, and the command is refused.
  let p = loadPage(win.state());
  assert.doesNotMatch(p.view("testcheckHtml()", "bindTc()"), /data-tc="accept"/);
  await f.factory("testcheck accept", c);
  assert.equal(lastNote(f), "factory: the test check result is not accepted: no round of the test check has finished yet. Run /factory testcheck first");
  await win.msg({ type: "testcheck", slow: false });
  // Not without a person: pi -p has no one at the keyboard.
  await f.factory("testcheck accept because", f.ctx(dir));
  assert.match(lastNote(f), /is not accepted: a person accepts it at the keyboard \(interactive pi, or the window\)\. It cannot be done with pi -p, or by a session the factory started$/);
  await f.factory("next accept", f.ctx(dir));
  assert.match(lastNote(f), /is not accepted: a person accepts it at the keyboard/);
  assert.equal(planning(dir).stage, "testcheck");
  // In the terminal the person confirms what they accept; saying no leaves everything as it was.
  let asked: string[] = [];
  await f.factory("testcheck accept", f.ctx(dir, { hasUI: true, ui: { notify: c.ui.notify, confirm: async (t: string, d: string) => { asked = [t, d]; return false; } } }));
  assert.equal(asked[0], "Accept 75% and go on?");
  assert.match(asked[1], /^The tests caught 3 of 4 planted bugs \(75%; 80% needed\)\.\nNo test noticed these:\n- src\/calc\.mjs:3 n → n\+1/);
  assert.match(lastNote(f), /is not accepted: you did not confirm$/);
  assert.equal(events(dir, "testcheck-accepted").length, 0);

  // The window: the button, a confirmation with the rate, the planted bugs and the survivors, and a note.
  p = loadPage(win.state());
  p.view("testcheckHtml()", "bindTc()"); p.click('[data-tc="accept"]');
  p.view("testcheckHtml()", "bindTc()");
  assert.match(p.text(), /Accept 75% and go on\? The tests caught 3 of 4 planted bugs: 75%, and 80% is needed\. No test noticed this bug: src\/calc\.mjs:3 n → n\+1/);
  p.type("#tcNote", "the edge of clamp is checked by hand");
  p.click('[data-tc="acceptYes"]');
  assert.deepEqual(p.sent.at(-1), { type: "testcheck-accept", note: "the edge of clamp is checked by hand" });
  const before = f.sent.length;
  await win.msg(p.sent.at(-1));
  assert.equal(planning(dir).stage, "plan", "the Plan stage starts");
  assert.equal(f.sent.length, before + 1, "pi gets the Plan stage's prompt and nothing about the tests");
  assert.match(f.sent.at(-1)!.text, /^# Planning stage \d of \d: /);
  const acc = planning(dir).testcheck.accepted;
  assert.deepEqual([acc.rate, acc.mutants, acc.killed, acc.round, acc.note, acc.survivors.length], [75, 4, 3, 1, "the edge of clamp is checked by hand", 1]);
  const [ev] = events(dir, "testcheck-accepted");
  assert.deepEqual([ev.rate, ev.mutants, ev.round, ev.note, ev.user, ev.by, ev.survivors], [75, 4, 1, acc.note, acc.user, "human", acc.survivors]);
  assert.ok(!existsSync(refHome(dir)), "the kept reference is deleted");
  // The stage list and the tab say "accepted", which is neither passed nor skipped.
  p = loadPage(win.state());
  assert.match(p.run("tcTag(S.planning.testcheck)"), /accepted at 75%/);
  assert.match((p.view("testcheckHtml()"), p.text()), /^Accepted at 75%: 3 of 4 planted bugs caught/);
  assert.equal(planning(dir).testcheck.skipped, undefined);

  // The approval carries it: the Approval tab and approvals.json name the rate, who accepted it and the bugs no test noticed.
  write(dir, { "factory/plan.json": JSON.stringify({ ...JSON.parse(readFileSync(join(dir, "factory/plan.json"), "utf8")), ...validPlan({ tryout: { kind: "none" },
    milestones: [{ id: "M1", goal: "calc", gate: "node factory/acceptance/m1-calc.test.mjs && node factory/acceptance/m2-window.test.mjs", steps: [{ id: "a", goal: "write it", files: ["src/calc.mjs", "js/main.mjs"] }] }] }) }, null, 2) });
  await f.factory("next", c);
  assert.equal(planning(dir).stage, "approve", lastNote(f));
  const line = `test check: 75% of 4 planted bugs caught, accepted by ${acc.user} on ${acc.at.slice(0, 10)}`;
  p = loadPage(win.state());
  assert.match((p.view("tcAcceptedCard()"), p.text()), new RegExp(`^Test check: 75% of 4 planted bugs caught, accepted by ${acc.user} on ${acc.at.slice(0, 10)} .* with the note: “the edge of clamp is checked by hand”\\. No test noticed these planted bugs: src/calc\\.mjs:3 n → n\\+1`));
  await f.factory("approve", c);
  assert.match(lastNote(f), /^factory: approved \d+ files/);
  const ap = JSON.parse(readFileSync(join(dir, "factory/approvals.json"), "utf8"));
  assert.equal(ap.testcheck.text, line);
  assert.deepEqual([ap.testcheck.rate, ap.testcheck.user, ap.testcheck.survivors], [75, acc.user, acc.survivors]);
  win.close();
});

test("#121: an acceptance is refused under the floor, when the reference failed a test, and when the result is out of date; the settings are checked", async () => {
  const { dir, f, c } = await atTestcheck({ "factory/settings.json": JSON.stringify({ testcheck: { required: 90, acceptFloor: 80, slowBugs: 0, extra: 1 } }) });
  await f.factory("testcheck", c);
  assert.match(f.notes.map((n) => n.text).join("\n"), /factory: factory\/settings\.json:\n- "testcheck" has an unknown key "extra" \(known: required, acceptFloor, slowBugs\)/);
  const tc = planning(dir).testcheck;
  assert.deepEqual([tc.rate, tc.required, tc.acceptFloor, tc.slow], [75, 90, 80, undefined]);
  assert.match(lastNote(f), /\(75% of 4 mutants caught; 90% needed\)[^]*\nStrengthen the tests, or \/factory next skip\.$/);
  await f.factory("testcheck accept", c);
  assert.equal(lastNote(f), 'factory: the test check result is not accepted: the tests caught 75% of the planted bugs, and under 80% the result cannot be accepted ("testcheck.acceptFloor" in factory/settings.json). Sharpen the tests, or /factory next skip');
  const win = await openWindow(f, dir);
  assert.doesNotMatch(loadPage(win.state()).view("testcheckHtml()"), /data-tc="accept"/);
  await win.msg({ type: "testcheck-accept", note: "" });
  assert.match(win.pushed().at(-1).acceptFault, /under 80% the result cannot be accepted/);
  // With the default floor the same rate can be accepted, but not once a test has changed since the round.
  write(dir, { "factory/settings.json": "{}" });
  const later = new Date(Date.now() + 60_000);
  utimesSync(join(dir, "factory/acceptance/m1-calc.test.mjs"), later, later);
  await f.factory("testcheck accept", c);
  assert.match(lastNote(f), /is not accepted: factory\/acceptance\/m1-calc\.test\.mjs changed after the last round, so its rate is out of date\. Run \/factory testcheck again$/);
  // A test that fails on the reference: no rate was measured, so there is nothing to accept.
  write(dir, { "factory/acceptance/m1-calc.test.mjs": FAST.replace("add(1, 2) === 3", "add(1, 2) === 4") });
  await f.factory("testcheck", c);
  assert.deepEqual([planning(dir).testcheck.failing.length, planning(dir).testcheck.reference.kept], [1, true]);
  await f.factory("testcheck accept", c);
  assert.match(lastNote(f), /is not accepted: the reference failed a test in the last round, so no rate was measured/);
  assert.equal(planning(dir).stage, "testcheck");
  assert.equal(events(dir, "testcheck-accepted").length, 0);
  // Nor can it be skipped past (#131): the test is known to fail on a correct product. Once the test changed, the skip is open again.
  await f.factory("next skip", c);
  assert.match(lastNote(f), /^factory: the skip is refused\. The last test check showed tests that fail on a product built from the contract: factory\/acceptance\/m1-calc\.test\.mjs\./);
  assert.deepEqual([planning(dir).stage, events(dir, "testcheck-skipped").length], ["testcheck", 0]);
  win.close();
});

test("#126: when no bug can be planted, the note and the window say why and name the real choices, not \"run it again\"", async () => {
  // A product that is one page with an inline script: every test passes on the reference, and there is no .js file to change.
  const PAGE_TEST = `// [R1] [R2] [R3]
import { readFileSync } from "node:fs";
const ok = /<script>/.test(readFileSync("index.html", "utf8")); console.log(ok ? "PASS the page has its script" : "FAIL the page has its script"); process.exit(ok ? 0 : 1);
`;
  const dir = project();
  const w = useFakeWorker([{ match: "^You are writing a reference implementation", write: { "index.html": "<!doctype html><script>const add = (a, b) => a + b; document.title = add(1, 2);</script>\n" }, text: "DONE" }, { match: "CANNOT-PASS", text: "NONE" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --product a one-page calculator", c);
  write(dir, { "factory/draft/DECISIONS.md": DECISIONS }); await f.factory("next", c);
  write(dir, { "factory/CONTRACT.md": CONTRACT }); await f.factory("next", c);
  write(dir, { "factory/design.json": DESIGN_JSON }); await f.factory("next", c);
  write(dir, { "factory/acceptance/m1-page.test.mjs": PAGE_TEST }); await f.factory("next", c);
  assert.equal(planning(dir).stage, "testcheck", lastNote(f));
  await f.factory("testcheck", f.ctx(dir, { hasUI: true }));
  const tc = planning(dir).testcheck; const why = "The reference has no .js file of its own: its code is in HTML (index.html), which the check does not change.";
  assert.deepEqual([tc.failing, tc.mutants, tc.ok, tc.noPlant], [[], 0, false, why]);
  assert.equal(lastNote(f), `factory: the test check could plant no bug, so it says nothing about the tests. Every fast test passes on the reference. ${why} Running the same check again gives the same result. Your choices:\n`
    + "- ask pi to move the behaviour into a .js file that the fast tests run (the contract and the tests say so), so that the check has something to test; then /factory testcheck\n"
    + "- build a new reference, which another worker may write with such a file: /factory testcheck new\n- skip this check, which is recorded and shown with the approval: /factory next skip");
  assert.equal(events(dir, "testcheck").at(-1).noPlant, why);
  assert.equal(references(w), 1);

  // The window: the same sentence, the three choices as buttons, and no button or advice to run the same check again.
  const win = await openWindow(f, dir);
  try {
    const p = loadPage(win.state()); const html = p.view("testcheckHtml()", "bindTc()"); const text = p.text().replace(/ ([,;])/g, "$1");   // a tag's end reads as a space
    assert.match(text, new RegExp(`^No bugs could be planted All tests passed on the reference, but no bug could be planted in it, so the check says nothing about the tests\\. ${why.replace(/[.()]/g, "\\$&")} Running the same check again gives the same result\\. Your choices: ask pi to move the behaviour into a \\.js file that the fast tests run, so that the check has something to test; build a new reference, which another worker may write with such a file; or skip this check, which is recorded and shown with the approval\\.`));
    assert.doesNotMatch(text, /Your next step: run the check again|Run again|Run the check again/);
    assert.deepEqual([...html.matchAll(/data-tc="(\w+)"/g)].map((m) => m[1]), ["movejs", "fresh", "skip"]);
    assert.match(text, /Planted bugs caught none could be planted/);
    p.click('[data-tc="movejs"]');
    assert.equal(p.sent.at(-1).type, "chat"); assert.match(p.sent.at(-1).text, new RegExp(`^The test check could plant no bug: .* ${why.replace(/[.()]/g, "\\$&")}\\n\\nThe check plants bugs only in \\.js and \\.mjs files`));
    const side = loadPage(win.state()); side.view("(() => { const V = tcVerdict(); return V.title + ' | ' + V.short + ' | ' + V.label; })()");
    assert.equal(side.text(), "No bugs could be planted | The check says nothing about the tests yet. Next: choose one of three ways on. | Ask pi to move the behaviour into a .js file");
  } finally { win.close(); }
});

test("#199 point 7: a reference that was stopped at a limit is the early warning about size: said with the result, and given to the plan stage", async () => {
  const { dir, f, c, w } = await atTestcheck();
  // The reference wrote the product, but its last reply was cut at the model's output limit: the harness stopped it.
  useFakeWorker([{ ...REFERENCE, stopReason: "length", tokens: 41_000 }, { match: "CANNOT-PASS", text: "NONE" }], dir); void w;
  await f.factory("testcheck", c);
  const tc = planning(dir).testcheck;
  assert.match(tc.tooBig, /^it was stopped: its reply reached the model's output limit before it did anything, after \d turns?, 41k output tokens and 1 min$/);
  assert.deepEqual(events(dir, "testcheck").filter((e) => e.phase === "too-big").map((e) => e.why), [tc.tooBig]);
  assert.match(lastNote(f), /\nEarly warning about size: the reference worker did not finish in one session \(it was stopped: its reply reached the model's output limit[^)]*\)\. The build will meet the same work, so plan it in small milestones and steps; the plan stage is told this\.$/);
  // the plan stage starts with it, before anything was built
  await f.factory("next skip", c);
  const prompt = f.sent.at(-1)!.text;
  assert.match(prompt, /Planning stage \d of \d: Plan/);
  assert.match(prompt, /- the whole product in one session \(the test check's reference\): too big \(it was stopped: its reply reached the model's output limit/);
});

test("#199 point 7: on autopilot a reference that was too big and left nothing to check is not built again: the check is skipped past, and the plan stage knows", { timeout: 120_000 }, async () => {
  const { dir, f, c, w } = await atTestcheck();
  // The reference was cut at the output limit before it wrote a file: nothing to test, and another one meets the same size.
  useFakeWorker([{ match: REFERENCE.match, text: "", stopReason: "length", tokens: 41_000 }, { match: "CANNOT-PASS", text: "NONE" }], dir); void w;
  process.env.PI_FACTORY_NO_WINDOW = "1";
  try {
    await f.emit("message_end", { message: { role: "assistant", content: [{ type: "text", text: "Done." }], stopReason: "stop" } }, c);
    await f.emit("agent_settled", {}, c);   // pi's turn is over: autopilot acts only then
    await f.factory("autopilot on", c);
    const t0 = Date.now();
    while (Date.now() - t0 < 60_000 && planning(dir).stage === "testcheck") await new Promise((r) => setTimeout(r, 50));
    await f.factory("autopilot off", c);
  } finally { delete process.env.PI_FACTORY_NO_WINDOW; }
  const choices = events(dir, "autopilot").filter((e) => e.point === "test check").map((e) => e.choice);
  assert.deepEqual(choices, ["run it", "skip: the reference was too big for one session"]);
  assert.equal(references(w) <= 1, true);
  assert.notEqual(planning(dir).stage, "testcheck");
});
