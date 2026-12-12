// Sign-offs (#113): a flow declares a decision only a person can make. The run pauses for it, the person answers in the
// window or with /factory signoff, and the harness writes the record. A model cannot sign, and pi -p cannot either.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, openWindow, run, useFakeWorker } from "./fake-pi.ts";
import { RESOLVED } from "../../src/flow/flow.ts";
import { SIGNOFFS } from "../../src/flow/signoff.ts";

const STANDARD = JSON.parse(readFileSync(join(import.meta.dirname, "../../flows/standard/flow.json"), "utf8"));
const resolved = (extra: any) => ({ [RESOLVED]: JSON.stringify({ ...STANDARD, ...extra }) });
const lastNote = (f: any) => f.notes.at(-1)!.text;
const record = (dir: string) => JSON.parse(readFileSync(join(dir, SIGNOFFS), "utf8"));
const WORKERS = [
  { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
  { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
];
const SECURITY = { id: "security", title: "Security review", when: "milestone", role: "security engineer", fields: [{ id: "reviewer", label: "Reviewer", required: true }, { id: "ticket" }] };
/** A person at the keyboard: an interactive pi, which answers the confirm, and types what a field asks for. */
const person = (f: any, dir: string, over: any = {}) => f.ctx(dir, { hasUI: true, ...over });
const subjects = async (dir: string) => (await run("git", ["log", "--format=%s", "--all"], { cwd: dir })).stdout;

test("a milestone sign-off pauses the run before the commit, and an approval at the keyboard continues it", async () => {
  const dir = makeProject(plan(), resolved({ signoffs: [SECURITY], hooks: { beforeCommit: ["test -s \"$FACTORY_SIGNOFFS\" && grep -q '\"decision\": \"approve\"' factory/evidence/$FACTORY_MILESTONE/signoffs.json"] } }));
  useFakeWorker(WORKERS, dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "delivered").length, 0);
  assert.doesNotMatch(await subjects(dir), /^M1: write a and b$/m, "no delivery commit yet");
  assert.equal(events(dir, "hook-refused").length, 0, "the hooks have not run: the person is asked first");
  assert.match(lastNote(f), /M1: the sign-off "Security review" \(security engineer\) is needed\. Answer it in the window, or with \/factory signoff security@M1 approve\|reject \[note\]/);
  const asked = events(dir, "signoff-needed");
  assert.deepEqual(asked.map((e) => [e.signoff, e.milestone, e.when]), [["security", "M1", "milestone"]]);
  assert.equal(existsSync(join(dir, SIGNOFFS)), false, "nothing is recorded before a person answers");

  // With no arguments the command says what is waiting.
  await f.factory("signoff", person(f, dir));
  assert.match(lastNote(f), /use \/factory signoff <id>\[@<milestone>\] approve\|reject[^]*Waiting now:\n- security@M1: Security review \(security engineer\), fields: reviewer, ticket/);
  // A required field that is missing is refused, and nothing is recorded.
  await f.factory("signoff security approve", person(f, dir));
  assert.match(lastNote(f), /the sign-off "Security review" is not recorded: "Reviewer" is required/);
  assert.equal(existsSync(join(dir, SIGNOFFS)), false);
  // A person who says no to the confirmation has not signed.
  await f.factory("signoff security approve reviewer=Ana", person(f, dir, { ui: { notify: (text: string) => f.notes.push({ text, level: "info" }), confirm: async () => false } }));
  assert.match(lastNote(f), /the sign-off was not answered/);
  assert.equal(existsSync(join(dir, SIGNOFFS)), false);

  const asks: string[] = [];
  await f.factory("signoff security approve ticket=SEC-7 looked at the diff", person(f, dir, { ui: { notify: (text: string, level = "info") => f.notes.push({ text, level }), confirm: async () => true, input: async (q: string) => { asks.push(q); return "Ana"; } } }));
  assert.deepEqual(asks, ["Reviewer"], "the field that was not typed is asked for");
  const recs = record(dir);
  assert.equal(recs.length, 1);
  const r = recs[0];
  assert.deepEqual([r.id, r.title, r.when, r.role, r.milestone, r.decision, r.fields, r.note, r.user],
    ["security", "Security review", "milestone", "security engineer", "M1", "approve", { reviewer: "Ana", ticket: "SEC-7" }, "looked at the diff", userInfo().username]);
  assert.ok(Date.parse(r.at) > 0);
  assert.match(r.shown.commit, /^[0-9a-f]{7,}$/); assert.match(r.shown.diff, /^[0-9a-f]{64}$/);
  assert.deepEqual(r.shown, asked[0].shown, "the record holds the hashes of what was shown");
  // The run went on: the hook read the record, the milestone was committed with the answer in its evidence.
  assert.equal(events(dir, "hook-refused").length, 0);
  assert.equal(events(dir, "delivered").length, 1);
  assert.match(await subjects(dir), /^M1: write a and b$/m);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "factory/evidence/M1/signoffs.json"), "utf8")), recs);
  assert.match((await run("git", ["show", "--name-only", "--format=", "HEAD"], { cwd: dir })).stdout + (await run("git", ["log", "--name-only", "--format="], { cwd: dir })).stdout, /factory\/evidence\/M1\/signoffs\.json/);
  assert.deepEqual(events(dir, "signoff").map((e) => [e.signoff, e.milestone, e.decision, e.by]), [["security", "M1", "approve", "human"]]);
  assert.equal(events(dir, "done").length, 1);
});

test("a rejection is recorded with its reason and sends the milestone back; the person is asked again for the new work", async () => {
  const dir = makeProject(plan(), resolved({ signoffs: [{ id: "po", title: "Product owner validation", when: "milestone" }] }));
  const w = useFakeWorker([...WORKERS, { match: "^You fix findings from the Sign-off: Product owner validation stage", write: { "a.js": "A\n", "b.js": "B\n", "notes.md": "x\n" }, text: "DONE" }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  await f.factory("signoff po reject", person(f, dir));
  assert.match(lastNote(f), /is not recorded: a rejection needs a reason: add a note/);
  await f.factory("signoff po maybe later", person(f, dir));
  assert.match(lastNote(f), /is not recorded: the decision is approve or reject/);
  await f.factory("signoff nope approve", person(f, dir));
  assert.match(lastNote(f), /no sign-off "nope" is waiting\. Waiting now: po@M1/);

  await f.factory("signoff po@M1 reject the empty state is missing", person(f, dir));
  const fixer = w.log().find((l: any) => /Sign-off: Product owner validation/.test(l.first || JSON.stringify(l)));
  assert.ok(fixer, "a fixer got the reason");
  assert.deepEqual(events(dir, "signoff-rework").map((e) => [e.milestone, e.signoff, e.merged]), [["M1", "po", true]]);
  assert.equal(events(dir, "delivered").length, 0, "a rejected milestone is not delivered");
  assert.equal(events(dir, "signoff-needed").length, 2, "after the rework the person is asked again");
  const recs = record(dir);
  assert.deepEqual(recs.map((r: any) => [r.decision, r.note]), [["reject", "the empty state is missing"]]);
  assert.match(lastNote(f), /M1: the sign-off "Product owner validation" is needed/);

  await f.factory("signoff po approve", person(f, dir));
  assert.deepEqual(record(dir).map((r: any) => r.decision), ["reject", "approve"], "the record only grows");
  assert.equal(events(dir, "delivered").length, 1);
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/evidence/M1/signoffs.json"), "utf8")).length, 2, "both answers are in the evidence pack");
  await f.factory("signoff po approve", person(f, dir));
  assert.match(lastNote(f), /no sign-off is waiting\. A sign-off is asked for when its moment comes/);
});

test("#127 a rework that failed the gate is not a rework: the next Run reworks again and does not ask for the same sign-off on the same code", async () => {
  const review = { id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: true, rounds: 1 };
  const dir = makeProject(plan({ pipeline: [review] }), resolved({ signoffs: [{ id: "po", title: "PO", when: "milestone" }] }));
  const w = useFakeWorker([...WORKERS, { match: "^You are the reviewer", text: "VERDICT: no findings" },
    { match: "^You fix findings from the Sign-off: PO stage", times: 1, write: { "a.js": "broken\n" }, text: "DONE" },   // turns the gate red: thrown away
    { match: "^You fix findings from the Sign-off: PO stage", write: { "a.js": "A\n", "b.js": "B\n\n" }, text: "DONE" }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const reviews = () => w.log().filter((l: any) => l.readonly).length;
  assert.deepEqual([events(dir, "signoff-needed").length, reviews()], [1, 1]);
  await f.factory("signoff po reject the empty state is missing", person(f, dir));
  assert.deepEqual(events(dir, "signoff-rework").map((e) => e.merged), [false]);
  assert.match(lastNote(f), /M1: the rework after the rejected sign-off "PO" did not pass the gate, so it needs the human/);
  assert.equal(readFileSync(join(dir, "a.js"), "utf8"), "A\n", "the code is as the person rejected it");

  await f.factory("run", f.ctx(dir));
  assert.deepEqual(events(dir, "signoff-rework").map((e) => e.merged), [false, true], "the Run starts with the rework, with the person's reason");
  assert.equal(events(dir, "signoff-needed").length, 2, "the person is asked once more, and only after the code changed");
  assert.equal(reviews(), 2, "the review ran again for the reworked code, and not for the rework that was thrown away");
  assert.notEqual(events(dir, "signoff-needed")[1].shown.diff, events(dir, "signoff-needed")[0].shown.diff, "what is shown now is other code");
  assert.deepEqual(record(dir).map((r: any) => r.decision), ["reject"]);
  await f.factory("signoff po approve", person(f, dir));
  assert.equal(events(dir, "delivered").length, 1);
});

test("pi -p cannot sign, a model cannot write the record, and a record changed behind the harness stops the run", async () => {
  const dir = makeProject(plan(), resolved({ signoffs: [{ id: "po", title: "Product owner validation", when: "milestone" }] }));
  useFakeWorker(WORKERS, dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await approveAndRun(f, dir);
  await f.factory("signoff po approve", c);   // no person at the keyboard
  assert.match(lastNote(f), /a sign-off is given by a person at the keyboard \(interactive pi, or the window\)\. It cannot be given with pi -p/);
  assert.equal(existsSync(join(dir, SIGNOFFS)), false);
  assert.equal(events(dir, "signoff").length, 0);
  assert.equal(f.tools.has("signoff"), false, "no tool gives a sign-off");
  assert.deepEqual([...f.tools.keys()].sort(), ["ask_human", "check"]);

  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  for (const input of [{ path: join(dir, SIGNOFFS) }, { path: "factory/evidence/M1/signoffs.json" }])
    for (const tool of ["write", "edit"]) assert.match((await call(tool, input)).reason, /records what a person signed\. Only the harness writes it/);
  assert.match((await call("bash", { command: `echo '[]' > ${SIGNOFFS}` })).reason, /Only the harness writes it: you cannot give, change or remove a sign-off/);
  assert.match((await call("bash", { command: "rm factory/signoffs.json" })).reason, /Only the harness writes it/);
  assert.match((await call("bash", { command: "node -e \"require('fs').writeFileSync('factory/signoffs.json','[]')\"" })).reason, /Only the harness writes it/);
  assert.equal((await call("bash", { command: "cat factory/signoffs.json" })), undefined, "reading it is allowed: hooks and sessions may look");
  assert.ok(events(dir, "blocked").length >= 7);
});

test("a record that changes during a run, other than by the harness, stops the run", async () => {
  const dir = makeProject(plan({ milestones: [{ id: "M1", goal: "write a and b", gate: "node factory/acceptance/m1.test.mjs" }] }), resolved({ signoffs: [{ id: "po", title: "PO", when: "milestone" }] }));
  useFakeWorker([], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await approveAndRun(f, dir);   // the main session builds M1: its gate is red
  writeFileSync(join(dir, SIGNOFFS), JSON.stringify([{ id: "po", milestone: "M1", decision: "approve", at: new Date().toISOString(), user: "model", fields: {}, note: "", shown: { files: {} } }]));
  writeFileSync(join(dir, "a.js"), "A\n"); writeFileSync(join(dir, "b.js"), "B\n");
  await f.emit("agent_before_settle", { entries: [] }, c);
  assert.deepEqual(events(dir, "lock-violation").map((e) => e.problems), [["factory/signoffs.json changed during the run"]]);
  assert.equal(events(dir, "delivered").length, 0);
});

test("a record changed while workers build is noticed before any sign-off is read", async () => {
  const dir = makeProject(plan(), resolved({ signoffs: [{ id: "po", title: "PO", when: "milestone" }] }));
  // The fake worker writes as a shell command would: no tool guard sees it.
  useFakeWorker([{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE", sleepMs: 300 }], dir);
  const f = await loadHarness();
  await f.factory("approve", person(f, dir));
  const going = f.factory("run", f.ctx(dir));
  const t = Date.now(); while (!events(dir, "fanout").length && Date.now() - t < 10_000) await new Promise((r) => setTimeout(r, 20));
  writeFileSync(join(dir, SIGNOFFS), JSON.stringify([{ id: "po", milestone: "M1", decision: "approve", at: new Date(Date.now() + 60_000).toISOString(), user: "model", fields: {}, note: "", shown: { files: {} } }]));
  await going;
  assert.deepEqual(events(dir, "lock-violation").map((e) => e.problems), [["factory/signoffs.json changed during the run"]]);
  assert.equal(events(dir, "delivered").length, 0);
  assert.equal(events(dir, "signoff-needed").length, 0);
  // #127: the workers' gate comes before the sign-offs, and the lock is compared before every gate.
  assert.match(lastNote(f), /^factory: approved files changed, stopping for the human: factory\/signoffs\.json changed during the run/);
});

test("a planning sign-off blocks the approval until a person gives it, for the documents as they are", async () => {
  const dir = makeProject(plan(), resolved({ signoffs: [{ id: "arch", title: "Architecture sign-off", when: "planning", role: "architect" }] }));
  useFakeWorker(WORKERS, dir);
  const f = await loadHarness();
  await f.factory("approve", person(f, dir));
  assert.match(lastNote(f), /cannot approve yet\. The flow asks for a sign-off on these documents first: "Architecture sign-off" \(architect\)\. Answer in the window \(Approval\), or with \/factory signoff arch approve\|reject \[note\]/);
  assert.equal(existsSync(join(dir, "factory/approvals.json")), false);

  await f.factory("signoff arch reject the plan has no rollback", person(f, dir));
  assert.match(lastNote(f), /is recorded: rejected by [^]* as architect: the plan has no rollback\. The plan is not approved/);
  await f.factory("approve", person(f, dir));
  assert.match(lastNote(f), /cannot approve yet/, "a rejection does not open the approval");

  await f.factory("signoff arch approve", person(f, dir));
  assert.match(lastNote(f), /is recorded: approved by [^]*\. You can approve now/);
  const r = record(dir).at(-1);
  assert.deepEqual([r.id, r.when, r.decision, r.milestone], ["arch", "planning", "approve", undefined]);
  assert.match(r.shown.files["factory/CONTRACT.md"], /^[0-9a-f]{64}$/, "the record holds the hash of every document that was signed");
  // The signature is for those documents: a changed contract is signed again.
  writeFileSync(join(dir, "factory/CONTRACT.md"), readFileSync(join(dir, "factory/CONTRACT.md"), "utf8") + "\n- R4. more\n");
  await f.factory("approve", person(f, dir));
  assert.match(lastNote(f), /cannot approve yet/);
  await f.factory("signoff arch approve", person(f, dir));
  await f.factory("approve", person(f, dir));
  assert.match(lastNote(f), /approved \d+ files/);
  await f.factory("run", f.ctx(dir));
  assert.equal(events(dir, "delivered").length, 1, "a planning sign-off asks nothing more during the build");
});

test("rejecting a planning sign-off can reopen a stage, and pi is told the reason", async () => {
  const dir = makeProject(plan(), resolved({ signoffs: [{ id: "arch", title: "Architecture sign-off", when: "planning", role: "architect" }] }));
  const f = await loadHarness();
  await f.factory("signoff arch reject stage=contract the contract has no rollback requirement", person(f, dir));
  assert.match(lastNote(f), /is recorded: rejected by [^]* as architect: the contract has no rollback requirement\. Planning is open again at Contract/);
  const p = JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8"));
  assert.deepEqual([p.active, p.stage], [true, "contract"]);
  assert.match(f.sent.at(-1)!.text, /^architect rejected the sign-off "Architecture sign-off" on the plan and gave this reason:\nthe contract has no rollback requirement\n\nPlanning is open again at Contract\./);
  assert.deepEqual(events(dir, "replan").map((e) => [e.stage, e.why, e.signoff]), [["contract", "signoff-rejected", "arch"]]);
  assert.equal(record(dir)[0].note, "the contract has no rollback requirement");
  // A stage the flow does not have reopens nothing: the reason stays on record and planning stays where it is.
  const other = makeProject(plan(), resolved({ signoffs: [{ id: "arch", title: "Architecture sign-off", when: "planning" }] }));
  const g = await loadHarness();
  await g.factory("signoff arch reject stage=nowhere not yet", person(g, other));
  assert.match(lastNote(g), /The plan is not approved; change what the reason names, then the sign-off is asked again/);
  assert.equal(existsSync(join(other, "factory/planning.json")), false);
});

test("milestones built at the same time each wait for their own sign-off, in their own worktree", async () => {
  const gate = (file: string, want: string) => `import { readFileSync, existsSync } from "node:fs";\nconst ok = existsSync("${file}") && readFileSync("${file}", "utf8").trim() === "${want}"; console.log(ok ? "PASS" : "FAIL ${file}"); process.exit(ok ? 0 : 1);\n`;
  const ms = (id: string, file: string) => ({ id, goal: `write ${file}`, gate: `node factory/acceptance/${id.toLowerCase()}.test.mjs`, needs: [], steps: [{ id: "s", goal: `write ${file}`, files: [file] }] });
  const dir = makeProject(plan({ parallel: 2, milestones: [ms("M1", "a.js"), ms("M2", "c.js")] }),
    { "factory/acceptance/m1.test.mjs": gate("a.js", "A"), "factory/acceptance/m2.test.mjs": gate("c.js", "C"), ...resolved({ signoffs: [{ id: "po", title: "PO", when: "milestone" }] }) });
  useFakeWorker([{ match: "^Step M1/s:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M2/s:", write: { "c.js": "C\n" }, text: "DONE" }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "signoff-needed").map((e) => e.milestone).sort(), ["M1", "M2"]);
  assert.equal(events(dir, "delivered").length, 0);
  for (const id of ["M1", "M2"]) assert.match(lastNote(f), new RegExp(`2 milestones need the human: [^]*${id}: the sign-off "PO" is needed`));   // whichever was built first is named first
  await f.factory("signoff po@M2 approve", person(f, dir));
  assert.deepEqual(events(dir, "delivered").map((e) => e.milestone), ["M2"], "the milestone that was signed is delivered; the other still waits");
  assert.match(lastNote(f), /M1: the sign-off "PO" is needed/);
  await f.factory("signoff po approve", person(f, dir));
  assert.deepEqual(events(dir, "delivered").map((e) => e.milestone), ["M2", "M1"]);
  assert.equal(events(dir, "done").length, 1);
  assert.deepEqual(record(dir).map((r: any) => [r.milestone, r.decision]), [["M2", "approve"], ["M1", "approve"]]);
  assert.match((await run("git", ["show", "--stat", "--format=", "factory/demo-app"], { cwd: dir })).stdout + (await run("git", ["log", "--name-only", "--format=", "factory/demo-app"], { cwd: dir })).stdout, /factory\/evidence\/M1\/signoffs\.json[^]*factory\/evidence\/M2\/signoffs\.json|factory\/evidence\/M2\/signoffs\.json[^]*factory\/evidence\/M1\/signoffs\.json/);
});

test("a run sign-off is asked once, when every milestone is delivered and before the run is done", async () => {
  const dir = makeProject(plan(), resolved({ signoffs: [{ id: "release", title: "Release approval", when: "run", role: "release manager" }] }));
  useFakeWorker(WORKERS, dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "delivered").length, 1);
  assert.equal(events(dir, "done").length, 0, "the run is not done before the sign-off");
  assert.match(lastNote(f), /the sign-off "Release approval" \(release manager\) is needed\. Answer it in the window, or with \/factory signoff release approve/);
  await f.factory("signoff release reject wait for the audit", person(f, dir));
  assert.match(lastNote(f), /The run is not done\. Tell pi in Chat what to change or reopen planning/);
  assert.equal(events(dir, "done").length, 0);
  await f.factory("run", f.ctx(dir));
  assert.equal(events(dir, "done").length, 0, "Run asks again");
  await f.factory("signoff release approve", person(f, dir));
  assert.equal(events(dir, "done").length, 1);
  assert.deepEqual(record(dir).map((r: any) => [r.id, r.decision, r.milestone]), [["release", "reject", undefined], ["release", "approve", undefined]]);
  // #115 The run's own answers are copied into an evidence folder and committed, as a milestone's are.
  assert.equal(existsSync(join(dir, "factory/evidence/M1/signoffs.json")), false, "a run sign-off is not a milestone's");
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "factory/evidence/run/signoffs.json"), "utf8")).map((r: any) => [r.id, r.when, r.decision, r.note]), [["release", "run", "reject", "wait for the audit"], ["release", "run", "approve", ""]]);
  assert.match(await subjects(dir), /^factory: sign-offs of the run$/m);
  assert.match((await run("git", ["show", "--name-only", "--format=", "factory/demo-app"], { cwd: dir })).stdout, /^factory\/evidence\/run\/signoffs\.json$/m);
  assert.equal((await run("git", ["status", "--porcelain", "--", "factory/evidence"], { cwd: dir })).stdout, "", "nothing of the evidence is left uncommitted");
  // The model cannot write that copy either.
  const blocked = (await f.emit("tool_call", { toolName: "write", input: { path: join(dir, "factory/evidence/run/signoffs.json") } }, f.ctx(dir)))[0];
  assert.match(blocked.reason, /Only the harness writes it/);
});

test("#115 an answer given while other milestones still build is taken up by the same run: no new Run is needed", async () => {
  const gate = (file: string, want: string) => `import { readFileSync, existsSync } from "node:fs";\nconst ok = existsSync("${file}") && readFileSync("${file}", "utf8").trim() === "${want}"; console.log(ok ? "PASS" : "FAIL ${file}"); process.exit(ok ? 0 : 1);\n`;
  const ms = (id: string, file: string) => ({ id, goal: `write ${file}`, gate: `node factory/acceptance/${id.toLowerCase()}.test.mjs`, needs: [], steps: [{ id: "s", goal: `write ${file}`, files: [file] }] });
  const dir = makeProject(plan({ parallel: 2, milestones: [ms("M1", "a.js"), ms("M2", "c.js")] }),
    { "factory/acceptance/m1.test.mjs": gate("a.js", "A"), "factory/acceptance/m2.test.mjs": gate("c.js", "C"), ...resolved({ signoffs: [{ id: "po", title: "PO", when: "milestone", only: ["M1"] }] }) });
  // M2's worker holds its answer back until the test lets it go, so M2 is still building when M1's sign-off is answered.
  const hold = join(dir, "..", `hold-${process.pid}-${Date.now()}`);
  useFakeWorker([{ match: "^Step M1/s:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M2/s:", write: { "c.js": "C\n" }, text: "DONE", waitFor: hold }], dir);
  const f = await loadHarness();
  await f.factory("approve", person(f, dir));
  const going = f.factory("run", f.ctx(dir));
  while (!events(dir, "signoff-needed").length) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(events(dir, "delivered"), [], "M1 waits for its sign-off; M2 is still building");
  await f.factory("signoff po@M1 approve", person(f, dir));
  assert.match(lastNote(f), /the sign-off "PO" for M1 is recorded: approved by .*\. Other milestones are still building; the run takes M1 up again by itself, no new Run is needed$/);
  writeFileSync(hold, "");
  await going;
  assert.deepEqual(events(dir, "delivered").map((e) => e.milestone), ["M1", "M2"]);
  assert.deepEqual([events(dir, "run").length, events(dir, "done").length, events(dir, "signoff-needed").length], [1, 1, 1], "one run did it all, and the person was asked once");
  assert.deepEqual(events(dir, "stop").map((e) => e.reason), ["all 2 gates are green"], "a command typed while the run works is not taken for a pi that ended");
  assert.equal(f.sent.length, 0, "the main session was not handed the milestone");
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "factory/evidence/M1/signoffs.json"), "utf8")).map((r: any) => r.decision), ["approve"]);
});

test("#115 Rework the plan after a rejected sign-off hands pi the person's reason", async () => {
  const dir = makeProject(plan(), resolved({ signoffs: [{ id: "po", title: "Product owner validation", when: "milestone", role: "product owner" }] }));
  useFakeWorker([...WORKERS, { match: "^You fix findings from the Sign-off", write: { "notes.md": "x\n" }, text: "DONE" }], dir);
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    await approveAndRun(f, dir);
    await f.factory("signoff po@M1 reject the empty state is missing", win.ctx);
    assert.equal(events(dir, "signoff-needed").length, 2, "reworked, and asked again");
    await win.msg({ type: "rework-plan", milestone: "M1" });
    assert.deepEqual(events(dir, "replan").map((e) => [e.stage, e.milestone]), [["contract", "M1"]]);
    assert.match(f.sent.at(-1)!.text, new RegExp(`^The build of M1 stopped because the plan looks wrong, not the work\\. Planning is open again\\. Evidence from the harness:\\n- The sign-off "Product owner validation" was rejected by the product owner \\(${userInfo().username}\\) with this reason: the empty state is missing\\n`));
  } finally { win.close(); }
});

test("`only` limits a milestone sign-off to the milestones it names, and a flow without sign-offs runs as before", async () => {
  const dir = makeProject(plan(), resolved({ signoffs: [{ id: "po", title: "PO", when: "milestone", only: ["M9"] }] }));
  useFakeWorker(WORKERS, dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "delivered").length, 1);
  assert.equal(events(dir, "signoff-needed").length, 0);
  assert.equal(existsSync(join(dir, SIGNOFFS)), false);
  assert.equal(existsSync(join(dir, "factory/evidence/M1/signoffs.json")), false);

  const plain = makeProject(plan(), resolved({}));
  useFakeWorker(WORKERS, plain);
  const g = await loadHarness();
  await approveAndRun(g, plain);
  assert.equal(events(plain, "delivered").length, 1);
  assert.equal(events(plain, "done").length, 1);
  assert.deepEqual(events(plain).filter((e) => /signoff/.test(e.event)), []);
  assert.equal(existsSync(join(plain, SIGNOFFS)), false);
  await g.factory("signoff po approve", person(g, plain));
  assert.match(lastNote(g), /no sign-off is waiting\. This project's flow declares none/);
});
