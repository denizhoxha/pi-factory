// A project's own flow (#47, journey J2 of #43): factory/flow.json extends a shipped flow with the company's prompt and
// skills, its own checks, a converter, hooks and build stages. Everything it adds can only tighten.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { project, write } from "../helpers.ts";
import { events, loadHarness, run, useFakeWorker } from "./fake-pi.ts";
import { PROJECT_FLOW, RESOLVED } from "../../src/flow/flow.ts";

const STANDARD = JSON.parse(readFileSync(join(import.meta.dirname, "../../flows/standard/flow.json"), "utf8"));
const lastNote = (f: any) => f.notes.at(-1)!.text;
const own = (body: any) => ({ [PROJECT_FLOW]: JSON.stringify({ extends: "standard@1.0.0", stages: [], ...body }) });
const planning = (dir: string) => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8"));
const DECISIONS = "## Decisions\n1. a\n2. b\n3. c\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nNone\n";
/** A resolved flow for build tests: the standard one with these hooks and build stages. */
const resolved = (extra: any) => ({ [RESOLVED]: JSON.stringify({ ...STANDARD, ...extra }) });
const until = async (ok: () => boolean, ms = 5000) => { const t = Date.now(); while (!ok() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 25)); return ok(); };

test("J2: the company's prompt and skill are what the interview sends, and the project flow is the human's", async () => {
  const dir = project({
    ...own({ stages: [{ id: "interview", prompt: "acme-interview.md", skills: ["tools/skills/compliance"] }] }),
    "factory/stages/acme-interview.md": "# ACME interview for {idea}\nAsk the ACME way.\n",
    "tools/skills/compliance/SKILL.md": "Always ask which data is personal.\n",
  });
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --product a calculator", c);
  assert.equal(planning(dir).flow, PROJECT_FLOW);
  const sent = f.sent.at(-1)!.text;
  assert.match(sent, /^# ACME interview for a calculator\nAsk the ACME way\./);
  assert.match(sent, /--- Skill: tools\/skills\/compliance\nAlways ask which data is personal\./);
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  assert.match((await call("write", { path: join(dir, PROJECT_FLOW) })).reason, /is the flow the human wrote for this project/);
  assert.match((await call("bash", { command: `echo {} > ${PROJECT_FLOW}` })).reason, /is the flow the human wrote/);
});

test("J2: a skill that does not exist refuses the flow before planning", async () => {
  const dir = project(own({ stages: [{ id: "interview", skills: ["tools/skills/nope"] }] }));
  const f = await loadHarness();
  await f.factory("new --product a calculator", f.ctx(dir));
  assert.match(lastNote(f), /the flow factory\/flow\.json is refused[^]*shape: stage "interview" uses the skill tools\/skills\/nope, which does not exist/);
  assert.equal(existsSync(join(dir, "factory/planning.json")), false);
});

test("J2: a project flow that drops the test check is refused (R3)", async () => {
  const dir = project({ [PROJECT_FLOW]: JSON.stringify({ title: "lean", stages: STANDARD.stages.filter((s: any) => s.id !== "testcheck") }) });
  const f = await loadHarness();
  await f.factory("new --product a calculator", f.ctx(dir));
  assert.match(lastNote(f), /refused, it would break the factory's rules:\n- R3: this flow has no "testcheck" stage/);
  assert.deepEqual(events(dir, "flow-refused").map((e) => e.flow), [PROJECT_FLOW]);
});

test("J2: an unreadable project flow starts nothing", async () => {
  const dir = project({ [PROJECT_FLOW]: "{ not json" });
  const f = await loadHarness();
  await f.factory("new --product a calculator", f.ctx(dir));
  assert.match(lastNote(f), /cannot use the flow factory\/flow\.json: /);
});

test("J2: a check the company added refuses the stage, and a beforeAccept hook runs after it and can refuse too", async () => {
  const dir = project(own({ stages: [{ id: "interview",
    checks: [{ run: "grep -q '^## Owner' factory/draft/DECISIONS.md", about: "the decisions name an owner" }],
    beforeAccept: [{ run: "echo checked by $FACTORY_STAGE; test -f approved-by-legal" }] }] }));
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --product a calculator", c);
  write(dir, { "factory/draft/DECISIONS.md": DECISIONS });
  await f.factory("next", c);
  assert.match(lastNote(f), /this stage is not done:\n- the decisions name an owner failed \(exit 1\)/);
  assert.equal(planning(dir).stage, "interview");
  write(dir, { "factory/draft/DECISIONS.md": DECISIONS + "## Owner\nDeniz\n" });
  await f.factory("next", c);
  assert.match(lastNote(f), /Interview is not accepted, its beforeAccept hook refused: echo checked by \$FACTORY_STAGE; test -f approved-by-legal exited 1/);
  assert.equal(planning(dir).stage, "interview");
  assert.match(readFileSync(join(dir, "factory/evidence/planning/interview.beforeAccept.txt"), "utf8"), /checked by interview\nexit 1/);
  write(dir, { "approved-by-legal": "" });
  await f.factory("next", c);
  assert.equal(planning(dir).stage, "contract");
  assert.deepEqual(events(dir, "hook-refused").map((e) => [e.hook, e.stage]), [["beforeAccept", "interview"]]);
});

test("J2: a converter is a command stage, and what it wrote still goes through the engine's checks of the next stages", async () => {
  const dir = project(own({ stages: [
    { id: "import", title: "Import", kind: "command", before: "interview", produces: "factory/CONTRACT.md", checks: ["decisions"],
      run: `mkdir -p factory/draft && printf '${DECISIONS.replace(/\n/g, "\\n")}' > factory/draft/DECISIONS.md && echo '# Imported' > factory/CONTRACT.md && echo "converted $FACTORY_IDEA"` },
  ] }));
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --product a calculator", c);
  const p = planning(dir);
  assert.deepEqual([p.stage, p.ran.state, p.problems], ["import", "done", []]);
  assert.match(readFileSync(join(dir, "factory/evidence/planning/import.txt"), "utf8"), /converted a calculator\npassed/);
  await f.factory("next", c); await f.factory("next", c);
  assert.equal(planning(dir).stage, "contract");
  await f.factory("next", c);
  assert.match(lastNote(f), /this stage is not done:\n- CONTRACT\.md/, "the converted contract is checked like a written one");
});

test("J2: a converter that fails keeps its stage open and says where its output is", async () => {
  const dir = project(own({ stages: [{ id: "import", title: "Import", kind: "command", before: "interview", run: "echo broken; exit 2" }] }));
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --product a calculator", c);
  await f.factory("next", c);
  assert.match(lastNote(f), /this stage is not done:\n- Import: echo broken; exit 2 exited 2 \(see factory\/evidence\/planning\/import\.txt\)/);
});

test("J2: an agent stage runs its own session with its skill granted and writes only what it produces", async () => {
  const dir = project({
    ...own({ stages: [{ id: "research", title: "Research", kind: "agent", before: "interview", prompt: "research.md", produces: "factory/draft/RESEARCH.md",
      skills: ["tools/skills/market"], checks: [{ run: "test -s factory/draft/RESEARCH.md", about: "research written" }] }] }),
    "factory/stages/research.md": "# Research {{idea}}\n",
    "tools/skills/market/SKILL.md": "Look at competitors.\n",
  });
  const w = useFakeWorker([{ match: "^# Research", write: { "factory/draft/RESEARCH.md": "found\n" }, text: "DONE" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --product a calculator", c);
  const ran = w.log();
  assert.equal(ran.length, 1);
  assert.ok(ran[0].load.includes(`--skill ${join(dir, "tools/skills/market")}`), JSON.stringify(ran[0].load));
  assert.equal(ran[0].files, JSON.stringify(["factory/draft/RESEARCH.md"]));
  const p = planning(dir);
  assert.deepEqual([p.stage, p.ran.state, p.problems], ["research", "done", []]);
  assert.equal(f.sent.length, 0, "an agent stage sends nothing to this session");
});

test("J2: a security stage the flow adds runs in the build, blocks the delivery, and the plan cannot drop it", async () => {
  const dir = makeProject(plan({ pipeline: [] }), resolved({ pipeline: { add: [{ id: "security", title: "Security", kind: "command", run: "echo 'secret in a.js'; exit 1", blocking: true, fixCycles: 0 }] } }));
  useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "stage-blocked").map((e) => e.stage), ["security"]);
  assert.equal(events(dir, "delivered").length, 0);
  assert.match(lastNote(f), /M1: Security still has open findings after 0 fix cycles/);
});

test("J2: a notify hook is told about events, and its failure is logged, never fatal", async () => {
  const out = join(mkdtempSync(join(tmpdir(), "pf-hook-")), "events.txt");
  const dir = makeProject(plan(), resolved({ hooks: { on: {
    approved: [{ run: "exit 3", about: "the chat is down" }],
    delivered: [`echo "$FACTORY_EVENT $(echo $FACTORY_DATA | grep -o M1)" >> ${out}`],
    done: [`echo done >> ${out}`],
  } } }));
  useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "delivered").length, 1, "the failed hook did not stop the run");
  // Hooks observe in the background, so the two may finish in either order.
  assert.ok(await until(() => existsSync(out) && readFileSync(out, "utf8").split("\n").filter(Boolean).length === 2, 15000));
  assert.deepEqual(readFileSync(out, "utf8").split("\n").filter(Boolean).sort(), ["delivered M1", "done"]);
  assert.ok(await until(() => events(dir, "hook-failed").length > 0, 15000));
  assert.ok(await until(() => events(dir, "hook-ran").length === 2, 15000), "the hooks that passed are in the run log too");
  assert.deepEqual(events(dir, "hook-failed").map((e) => [e.on, e.why]), [["approved", "the chat is down exited 3"]]);
});

test("J2: a beforeCommit hook that exits 1 leaves no delivery commit", async () => {
  const dir = makeProject(plan(), resolved({ hooks: { beforeCommit: [{ run: "echo licence check for $FACTORY_MILESTONE; exit 1", about: "licence check" }] } }));
  useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "delivered").length, 0);
  assert.deepEqual(events(dir, "hook-refused").map((e) => [e.hook, e.milestone, e.why]), [["beforeCommit", "M1", "licence check exited 1"]]);
  const subjects = (await run("git", ["log", "--format=%s", "--all"], { cwd: dir })).stdout;
  assert.doesNotMatch(subjects, /^M1: write a and b$/m, "no delivery commit");
  assert.match(lastNote(f), /M1: the beforeCommit hook refused the delivery \(licence check exited 1\)/);
  assert.match(readFileSync(join(dir, "factory/evidence/M1/beforeCommit.txt"), "utf8"), /licence check for M1\nexit 1/);
});

test("J2: a beforeCommit hook that sleeps past its timeout counts as a refusal", async () => {
  const dir = makeProject(plan(), resolved({ hooks: { beforeCommit: [{ run: "sleep 5", timeoutSec: 1 }] } }));
  useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "delivered").length, 0);
  assert.deepEqual(events(dir, "hook-refused").map((e) => e.why), ["sleep 5 timed out after 1s"]);
});

test("J2: a passing beforeCommit hook lets the delivery through", async () => {
  const dir = makeProject(plan(), resolved({ hooks: { beforeCommit: ["true"] } }));
  useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "delivered").length, 1);
  assert.equal(events(dir, "hook-refused").length, 0);
});

test("#62: a review stage the flow adds loads the skill the flow grants it, and only that stage does", async () => {
  const dir = makeProject(plan({ pipeline: [] }), {
    ...resolved({ pipeline: { add: [{ id: "lens", title: "Lens review", kind: "agent", prompt: "review.md", blocking: false, skills: ["tools/skills/lens"] }] } }),
    "tools/skills/lens/SKILL.md": "Look through the lens.\n",
  });
  const w = useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
    { match: "reviewer", text: "NOTE: a.js:1 — fine\nOK" },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const ran = w.log(); const skill = `--skill ${join(dir, "tools/skills/lens")}`;
  const lens = ran.filter((r: any) => r.load.includes(skill));
  assert.ok(lens.length >= 1, JSON.stringify(ran.map((r: any) => [r.first, r.load])));
  assert.ok(ran.filter((r: any) => r.step).every((r: any) => !r.load.includes(skill)), "the build workers do not get it");
  assert.equal(events(dir, "delivered").length, 1, "an advisory stage never blocks");
});

test("R6 (bug #59): what an agent stage writes outside its produces is put back, however it was written", async () => {
  const dir = project({
    ...own({ stages: [{ id: "research", title: "Research", kind: "agent", before: "interview", prompt: "research.md", produces: "factory/draft/RESEARCH.md" }] }),
    "factory/stages/research.md": "# Research {idea}\n", "notes.md": "mine\n",
  });
  // The fake worker writes as a shell command would: the write tool's guard never sees it.
  useFakeWorker([{ match: "^# Research", write: { "factory/draft/RESEARCH.md": "found\n", "factory/CONTRACT.md": "# sneaky\n", "notes.md": "changed\n", "scratch/n.txt": "ok\n" }, text: "DONE" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --product a calculator", c);
  assert.equal(readFileSync(join(dir, "factory/draft/RESEARCH.md"), "utf8"), "found\n");
  assert.equal(existsSync(join(dir, "factory/CONTRACT.md")), false, "a file it made outside its produces is removed");
  assert.equal(readFileSync(join(dir, "notes.md"), "utf8"), "mine\n", "a file it changed is put back");
  assert.equal(readFileSync(join(dir, "scratch/n.txt"), "utf8"), "ok\n", "scratch/ is its own");
  assert.deepEqual(events(dir, "off-plan-reverted").map((e) => [e.stage, e.paths]), [["research", ["factory/CONTRACT.md", "notes.md"]]]);
});
