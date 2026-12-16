import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { spawn } from "node:child_process";
import { renameSync, utimesSync } from "node:fs";
import { AGILE, project, read, REPO, write } from "../../helpers.ts";
import { APPROVED_COPY, SNAPSHOTS, approvalView, buildHtml, buildState, docsFor, filesUnder, folderName, pins, projectStageDocs, readDoc, readEvents, readJsonl, runAlive, snapshot, snapshotNames } from "../../../src/view/ui.ts";
import { flowFor, resolveFor } from "../../../src/flow/flow.ts";
import { flowView, layersFor } from "../../../src/view/flowview.ts";
import { packHash } from "../../../src/flow/packs.ts";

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

const idle = { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] as string[] } };

test("#87: a plan without a name (a converter wrote it) is called after its folder", () => {
  const dir = join(project(), "tip-calc.nosync"); mkdirSync(dir);
  assert.equal(buildState(dir, { contract: "factory/CONTRACT.md", milestones: [] }, idle).name, "tip-calc");
  assert.equal(buildState(dir, { name: "", milestones: [] }, idle).name, "tip-calc");
  assert.equal(buildState(dir, { name: "Tip calculator", milestones: [] }, idle).name, "Tip calculator", "the plan's own name wins");
  assert.equal(folderName("/a/b/shop/"), "shop"); assert.equal(folderName("/"), "project");
});

test("#94: an approval starts the milestones afresh: the new M1 is not green from the task before it", () => {
  const dir = project(); const at = (m: number) => new Date(Date.parse("2026-01-01T00:00:00Z") + m * 60000).toISOString();
  const plan = { name: "p", milestones: [{ id: "M1", goal: "the --json flag", gate: "g" }] };
  const ev: any[] = [{ at: at(0), event: "approved" }, { at: at(1), event: "run", milestone: "M1" }, { at: at(2), event: "worker", milestone: "M1", tokensOut: 5000, ms: 60000 }, { at: at(2), event: "lint", file: "a.js" },
    { at: at(3), event: "gate", milestone: "M1", pass: true, by: "harness", tokensOut: 800, turns: 3, out: "old green" }, { at: at(4), event: "budget", milestone: "M1" }, { at: at(5), event: "stop" }];
  const log = () => write(dir, { "factory/progress.jsonl": ev.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  log();
  const one = buildState(dir, plan, idle).milestones[0];
  assert.deepEqual([one.status, one.workers, one.tokensOut, one.attempts, one.lint, one.budget, one.out], ["green", 1, 5800, 1, 1, 1, "old green"]);
  ev.push({ at: at(10), event: "approved" }); log();
  const two = buildState(dir, plan, idle).milestones[0];
  assert.deepEqual([two.status, two.workers, two.tokensOut, two.attempts, two.minutes, two.turns, two.lint, two.budget, two.out], ["unknown", undefined, 0, 0, 0, 0, 0, 0, ""]);
  ev.push({ at: at(11), event: "worker", milestone: "M1", tokensOut: 995, ms: 22000 }); log();
  assert.deepEqual([buildState(dir, plan, idle).milestones[0].tokensOut, buildState(dir, plan, idle).milestones[0].workers], [995, 1], "only what this revision spent");
  assert.equal(buildState(dir, plan, idle).events.length, ev.length, "the log still shows everything");
});

test("buildHtml keeps `$'` and `$&` in the state as they are", () => {
  const html = buildHtml({ line: "grep -c '^ok$' out; echo $& $` $'" });
  assert.ok(html.includes(`let S = {"line":"grep -c '^ok$' out; echo $\\u0026 $\` $'"};`));
});

test("readDoc reads a file of the project, and nothing outside it: no absolute path, no .., no hidden name, no link that leads out", () => {
  const dir = project({ "factory/CONTRACT.md": "# Contract", "_agile-output/epic/tickets/tickets.toml": "[t]", "factory/evidence/planning/import.txt": "ok", "big.txt": "x".repeat(50), ".env": "SECRET=1", ".git/config": "[core]", "factory/.accepted/a": "a" });
  const outside = project({ "secret.txt": "top secret" });
  symlinkSync(join(outside, "secret.txt"), join(dir, "link.txt")); symlinkSync(outside, join(dir, "linked"));
  assert.equal(readDoc(dir, "factory/CONTRACT.md"), "# Contract");
  assert.equal(readDoc(dir, "_agile-output/epic/tickets/tickets.toml"), "[t]"); assert.equal(readDoc(dir, "factory/evidence/planning/import.txt"), "ok");
  assert.equal(readDoc(dir, "big.txt", 10), "x".repeat(10));
  const NO = "(not a file of this project)", NOT_YET = "(does not exist yet)";
  for (const p of [join(outside, "secret.txt"), "../" + outside.split("/").pop() + "/secret.txt", "factory/../../x", "factory/../factory/CONTRACT.md", "./factory/CONTRACT.md", ".env", ".git/config", "factory/.accepted/a",
    "factory//CONTRACT.md", "factory/", "factory\\CONTRACT.md", "a\0b", "", undefined, null, "link.txt", "linked/secret.txt"]) assert.equal(readDoc(dir, p), NO, String(p));
  for (const p of ["factory", "factory/nothing.md", "nothing/at/all.md", 7, {}]) assert.equal(readDoc(dir, p), NOT_YET, String(p));
});

test("filesUnder lists a folder's files, sorted, without hidden names; a file is itself; nothing is nothing", () => {
  const dir = project({ "out/b.md": "", "out/a/z.md": "", "out/a/.hidden": "", "out/.git/x": "", "out/c.toml": "", "one.md": "" });
  assert.deepEqual(filesUnder(dir, "out/"), ["out/a/z.md", "out/b.md", "out/c.toml"]); assert.deepEqual(filesUnder(dir, "out"), filesUnder(dir, "out/"));
  assert.deepEqual(filesUnder(dir, "out/", 2), ["out/a/z.md", "out/b.md"]);
  assert.deepEqual(filesUnder(dir, "one.md"), ["one.md"]); assert.deepEqual(filesUnder(dir, "none/"), []);
});

/** A project planned with the shipped agile pack: the pack copied in, its self-test on record, Agile's documents, and a plan whose steps write two files. */
function agileProject(over: Record<string, string> = {}) {
  const dir = project(); const T = Date.now(); const at = (s: number) => new Date(T + s * 1000).toISOString();
  cpSync(AGILE, join(dir, "tools/flow/agile"), { recursive: true });
  const plan = { name: "tip", contract: "factory/CONTRACT.md", approved: ["factory/CONTRACT.md", "factory/plan.json", "factory/acceptance/**", "tools/**"], locked: ["factory/**", "tools/**"],
    milestones: [{ id: "M1", goal: "g", gate: "x", steps: [{ id: "a", files: ["src/calc.js", "src/cli.js"] }, { id: "b", files: ["src/calc.js", "src/later.js"] }] }, { id: "M2", goal: "h", gate: "y" }] };
  // Planning went through the stages a minute apart, an hour ago; every file below is made now, so it was "made" in the last stage logged.
  const log = (stages: string[]) => stages.map((stage, i) => JSON.stringify({ at: at(-3600 + i * 60), event: "planning", stage })).join("\n") + "\n";
  write(dir, { "tools/flow/agile/.origin.json": "{}", "tools/lint.mjs": "", "tools/lint-rules.mjs": "", "factory/progress.jsonl": log(["interview", "architecture", "stories"]),
    "factory/draft/DECISIONS.md": "d", "_agile-output/epic/arch.md": "a", "_agile-output/epic/brief.md": "b", "_agile-output/epic/tickets/story-a.md": "s", "_agile-output/epic/tickets/tickets.toml": "t",
    "factory/CONTRACT.md": "c", "factory/plan.json": JSON.stringify(plan), "factory/acceptance/m1-a.test.mjs": "t", "factory/evidence/planning/import.txt": "ok", "factory/evidence/planning/contract.beforeAccept.txt": "ok",
    "src/calc.js": "", "src/cli.js": "", "README.md": "", "factory/pack-tests.json": JSON.stringify({ "agile@7.2.1": { piFactory: "0.2.0", sha256: packHash(join(dir, "tools/flow/agile")) } }), ...over });
  const flow = resolveFor(dir, "agile@7.2.1"); write(dir, { "factory/flow.resolved.json": JSON.stringify(flow) });
  const view = flowView(layersFor(dir, flow), { projectPrompt: () => false, about: (c) => c });
  const product = ["README.md", "_agile-output/epic/arch.md", "src/calc.js", "src/cli.js", "tools/lint-rules.mjs", "tools/lint.mjs"];
  const o = (more: any = {}) => ({ view, planning: { active: true, stage: "contract", problems: [] }, plan, mode: "new", approvals: { ok: false, problems: ["not approved yet: run /factory approve"] }, changed: [], product, working: false, ...more });
  return { dir, plan, view, o, flow };
}
/** Every file an approval hashes, as index.ts lists them: the plan's approved patterns, and the flow files. */
const approved = (dir: string) => [...["factory/CONTRACT.md", "factory/plan.json"], ...filesUnderAll(dir, "factory/acceptance"), ...filesUnderAll(dir, "tools"), "factory/flow.resolved.json"];
const filesUnderAll = (dir: string, d: string): string[] => readdirSync(join(dir, d), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name))).sort();

test("#89 projectStageDocs: a folder two stages write is split by the stage that was running when each file was made", () => {
  const { dir, flow } = agileProject();
  const d = projectStageDocs(dir, flow.stages, { plan: ["tools/lint.mjs"] });
  assert.deepEqual(d.interview, [], "nothing was made in _agile-output/ while Clarify ran");
  assert.deepEqual(d.architecture, [], "nothing was made while Architecture ran");
  assert.deepEqual(d.stories, ["_agile-output/epic/arch.md", "_agile-output/epic/brief.md", "_agile-output/epic/tickets/story-a.md", "_agile-output/epic/tickets/tickets.toml"], "the log's last stage is Stories, and the files are made now");
  assert.deepEqual([d.import, d.contract, d.tests, d.plan], [["factory/CONTRACT.md"], ["factory/CONTRACT.md"], ["factory/acceptance/m1-a.test.mjs"], ["factory/plan.json", "tools/lint.mjs"]]);
  // Without a log nothing says when a file was made: the first stage that writes the folder lists it. A file that is not there is asked about, and is nobody's.
  const bare = agileProject({ "factory/progress.jsonl": "" });
  assert.equal(projectStageDocs(bare.dir, bare.flow.stages).interview.length, 4); assert.deepEqual(projectStageDocs(bare.dir, bare.flow.stages).stories, []);
  // #107: the pack names _agile-output/ for Clarify too, so the brief and the PRD it writes are listed with Clarify, not with Architecture.
  const early = agileProject({ "factory/progress.jsonl": JSON.stringify({ at: new Date(Date.now() - 3_600_000).toISOString(), event: "planning", stage: "interview" }) + "\n" });
  const e = projectStageDocs(early.dir, early.flow.stages);
  assert.ok(e.interview.includes("_agile-output/epic/brief.md")); assert.deepEqual(e.architecture, []);
  const shown = docsFor(early.dir, early.o({ planning: { active: true, stage: "interview", problems: [] } })).stages[0];
  assert.deepEqual(shown.docs.map((x) => x.name), ["arch.md", "brief.md", "story-a.md", "tickets.toml", "Decisions"], "with the decisions the engine asks of every interview");
  rmSync(join(early.dir, "factory/draft/DECISIONS.md"));
  assert.ok(!docsFor(early.dir, early.o()).stages[0].docs.some((x) => x.name === "Decisions"), "which are listed once they are written");
  rmSync(join(bare.dir, "factory/plan.json")); assert.deepEqual(projectStageDocs(bare.dir, bare.flow.stages).plan, ["factory/plan.json"]);
});

test("#89 docsFor: the Documents tab of a project planned with agile, during planning", () => {
  const { dir, o } = agileProject();
  const v = docsFor(dir, o({ changed: ["_agile-output/epic/brief.md"] }));
  assert.deepEqual(v.stages.map((g) => `${g.n} ${g.title} [${g.status}] ${g.docs.map((d) => `${d.name}:${d.state}`).join(" ")}`), [
    "1 Clarify (analyst, PM) [done] Decisions:accepted", "2 Architecture (architect) [done] ",
    "3 Stories (product owner) [done] arch.md:accepted brief.md:changed story-a.md:accepted tickets.toml:accepted", "4 Import the stories [done] Contract:accepted",
    "5 Contract [now] Contract:written", "6 Design [todo] Design (data):missing", "7 Acceptance tests [todo] m1-a.test.mjs:written", "8 Test the tests [todo] ", "9 Plan [todo] Plan:written lint-rules.mjs:written lint.mjs:written", "10 Approve [todo] "]);
  const g = (id: string) => v.stages.find((x) => x.id === id)!;
  assert.deepEqual(g("import").evidence, ["factory/evidence/planning/import.txt"]); assert.deepEqual(g("contract").evidence, ["factory/evidence/planning/contract.beforeAccept.txt"]); assert.deepEqual(g("plan").evidence, []);
  assert.ok(g("contract").checks.length >= 6 && g("contract").checks.every((c) => c.pass === true), "the last check of the current stage found nothing");
  assert.deepEqual(g("contract").checks.map((c) => c.engine), [true, true, true, true, true, false], "the engine's checks, then the one the pack added");
  assert.equal(g("contract").checks.at(-1)!.from, "agile@7.2.1"); assert.ok(g("tests").checks.every((c) => c.pass === null)); assert.ok(g("interview").checks.every((c) => c.pass === true));
  assert.equal(v.open, "factory/CONTRACT.md"); assert.deepEqual(v.changed, ["_agile-output/epic/brief.md"]);
  assert.ok(v.stages.every((x) => x.docs.every((d) => !d.locked && !d.since)), "nothing is locked while planning");
  // Product code is what the plan's steps write, and exists; Agile's documents and the tools are not product code.
  assert.deepEqual(v.code, ["src/calc.js", "src/cli.js"]);
  assert.deepEqual(v.pinned, [{ kind: "flow", ref: "agile@7.2.1", dir: "tools/flow/agile", files: filesUnder(dir, "tools/flow/agile", 9999).length }]);
  // While the model works, or with a problem no check names, the current stage's checks are not known.
  assert.ok(docsFor(dir, o({ working: true })).stages[4].checks.every((c) => c.pass === null));
  assert.ok(docsFor(dir, o({ planning: { active: true, stage: "contract", problems: ["Only 2 numbered requirements"] } })).stages[4].checks.every((c) => c.pass === null));
  assert.ok(docsFor(dir, o({ planning: { active: true, stage: "contract" } })).stages[4].checks.every((c) => c.pass === true), "a planning record without a problem list");
});

test("#89 docsFor: after approval the approved documents are locked, and what changed since is told; before planning nothing is done", () => {
  const { dir, o, plan } = agileProject();
  const done = docsFor(dir, o({ planning: { active: false, stage: "approve" }, approvals: { ok: true, problems: [] } }));
  assert.ok(done.stages.every((g) => g.status === "done" && g.checks.every((c) => c.pass === true)));
  const locked = done.stages.flatMap((g) => g.docs).filter((d) => d.locked).map((d) => d.path);
  assert.deepEqual([...new Set(locked)].sort(), ["factory/CONTRACT.md", "factory/acceptance/m1-a.test.mjs", "factory/plan.json", "tools/lint-rules.mjs", "tools/lint.mjs"], "an approval given before the flow's documents were covered: Agile's documents and the decisions are not in the plan's approved list");
  // #107: an approval covers the documents the flow's stages write outside factory/, so they are locked like the contract.
  const covered = docsFor(dir, o({ planning: { active: false, stage: "approve" }, approvals: { ok: true, problems: [] }, docs: ["_agile-output/**"] }));
  assert.deepEqual(covered.stages.flatMap((g) => g.docs).filter((d) => d.path.startsWith("_agile-output/")).map((d) => d.locked), [true, true, true, true]);
  const again = docsFor(dir, o({ planning: null, approvals: { ok: false, problems: ["factory/CONTRACT.md: changed after approval", "factory/acceptance/m1-a.test.mjs: added after approval", "factory/plan.json: missing", "odd"] } }));
  assert.deepEqual(again.stages.flatMap((g) => g.docs).filter((d) => d.since).map((d) => `${d.name} ${d.since}`), ["Contract changed", "Contract changed", "m1-a.test.mjs new", "Plan deleted"]);
  assert.ok(again.stages.every((g) => g.status === "done" && g.docs.every((d) => !d.locked)), "a plan without a planning record: planning is over; not approved, so nothing is locked");
  // No plan and no planning: nothing has started. A plan without steps lists the project's other files as its code.
  const fresh = docsFor(dir, o({ planning: null, plan: null }));
  assert.ok(fresh.stages.every((g) => g.status === "todo")); assert.deepEqual(fresh.code, ["README.md", "src/calc.js", "src/cli.js"]);
  assert.deepEqual(docsFor(dir, o({ plan: { ...plan, milestones: [{ id: "M1" }] } })).code, ["README.md", "src/calc.js", "src/cli.js"]);
  // A plan a converter wrote has no approved list and steps without files: nothing is locked by it, and it names no code.
  const conv = docsFor(dir, o({ planning: { active: false, stage: "approve" }, approvals: { ok: true, problems: [] }, plan: { milestones: [{ id: "M1", steps: [{ id: "a" }] }] } }));
  assert.ok(conv.stages.every((g) => g.docs.every((d) => !d.locked))); assert.deepEqual(conv.code, ["README.md", "src/calc.js", "src/cli.js"]);
  // A light plan is not a stage of the flow: the stages are done only when the full planning reached its last stage before.
  assert.ok(docsFor(dir, o({ planning: { active: true, light: true, stage: "light", problems: ["x"] } })).stages.every((g) => g.status === "todo" && g.checks.every((c) => c.pass === null)));
  write(dir, { "factory/progress.jsonl": JSON.stringify({ at: new Date().toISOString(), event: "planning", stage: "approve" }) + "\n" });
  assert.ok(docsFor(dir, o({ planning: { active: false, light: true, stage: "approve" } })).stages.every((g) => g.status === "done"));
  // No flow to show: no groups. A change lists its tests list with the tests.
  assert.deepEqual(docsFor(dir, o({ view: null })).stages, []);
  const change = flowView([flowFor("change")], { projectPrompt: () => false, about: (c) => c });
  assert.deepEqual(docsFor(dir, o({ view: change, mode: "change", planning: { active: true, stage: "tests", problems: [] } })).stages.find((g) => g.id === "tests")!.docs.map((d) => [d.name, d.state]), [["m1-a.test.mjs", "written"], ["Tests list", "missing"]]);
  assert.deepEqual(docsFor(dir, o({ view: change, mode: "change" })).stages[0].docs.map((d) => [d.name, d.state]), [["Discovery", "missing"]]);
});

test("#90 #97 approvalView: the person approves documents, by stage; a pack is one pinned line; nothing is left out", () => {
  const { dir, o } = agileProject();
  const files = approved(dir); const docs = docsFor(dir, o({ planning: { active: true, stage: "approve", problems: [] } }));
  assert.ok(files.includes("tools/flow/agile/examples/shop/out/factory/CONTRACT.md") && files.includes("tools/flow/agile/examples/shop/out/factory/plan.json"), "the pack's sample outputs are among the hashed files");
  const v = approvalView(dir, files, docs.stages);
  assert.deepEqual(v.groups, [
    { title: "1 · Clarify (analyst, PM)", files: [], open: ["factory/draft/DECISIONS.md"] },
    { title: "3 · Stories (product owner)", files: [], open: ["_agile-output/epic/arch.md", "_agile-output/epic/brief.md", "_agile-output/epic/tickets/story-a.md", "_agile-output/epic/tickets/tickets.toml"] },
    { title: "5 · Contract", files: ["factory/CONTRACT.md"], open: [] },
    { title: "7 · Acceptance tests", files: ["factory/acceptance/m1-a.test.mjs"], open: [] },
    { title: "9 · Plan", files: ["factory/plan.json", "tools/lint-rules.mjs", "tools/lint.mjs"], open: [] },
    { title: "Flow", files: ["factory/flow.resolved.json"], open: [] },
  ], "the contract and plan rows hold the project's own files only, each once");
  assert.equal(v.documents, 6);
  // #107: index.ts hashes the documents the flow's stages write outside factory/ as well; they are then among the documents to approve, not "to read".
  const agileDocs = ["_agile-output/epic/arch.md", "_agile-output/epic/brief.md", "_agile-output/epic/tickets/story-a.md", "_agile-output/epic/tickets/tickets.toml"];
  const all = approvalView(dir, [...files, ...agileDocs], docs.stages);
  assert.deepEqual(all.groups[1], { title: "3 · Stories (product owner)", files: agileDocs, open: [] }); assert.equal(all.documents, 10);
  assert.equal(v.pinned.length, 1);
  const p = v.pinned[0];
  assert.deepEqual([p.kind, p.id, p.ref, p.dir, p.tested], ["flow", "agile", "agile@7.2.1", "tools/flow/agile", "self-test passed"]);
  assert.equal(p.hash, packHash(join(dir, "tools/flow/agile"))); assert.ok(p.files.length > 20 && p.files.includes("tools/flow/agile/.origin.json"), "every hashed file of the pack is in its line");
  // R1: the split leaves nothing out and adds nothing.
  assert.deepEqual([...v.groups.flatMap((g) => g.files), ...p.files].sort(), [...files].sort());
  assert.deepEqual(v.counts, { documents: 6, pinned: { "agile@7.2.1": p.files.length } }); assert.equal(v.counts.documents + p.files.length, files.length);
  // Without the stages (the approval event) the counts are the same.
  assert.deepEqual(approvalView(dir, files).counts, v.counts);
  assert.deepEqual(approvalView(dir, files).groups, [{ title: "Flow", files: ["factory/flow.resolved.json"], open: [] }, { title: "Other", files: ["factory/CONTRACT.md", "factory/plan.json", "factory/acceptance/m1-a.test.mjs", "tools/lint-rules.mjs", "tools/lint.mjs"], open: [] }]);
  // The self-test's record is for one hash of the folder: a changed pack says so; no record says so.
  write(dir, { "tools/flow/agile/import.mjs": "// changed\n" });
  assert.equal(approvalView(dir, files).pinned[0].tested, "changed since its self-test");
  write(dir, { "factory/pack-tests.json": "{}" }); assert.equal(approvalView(dir, files).pinned[0].tested, "no self-test on record");
  rmSync(join(dir, "factory/pack-tests.json")); assert.equal(approvalView(dir, files).pinned[0].tested, "no self-test on record");
});

test("#97 pins: bundles and packs copied into the project, each with its version and files; a pin the approval does not cover is not listed", () => {
  const dir = project({ "tools/bundle/ts-three-tier/bundle.json": JSON.stringify({ id: "ts-three-tier", version: "1.1.0" }), "tools/bundle/ts-three-tier/lint.mjs": "", "tools/bundle/ts-three-tier/.origin.json": JSON.stringify({ source: "external" }),
    "tools/bundle/js-plain/bundle.json": JSON.stringify({ id: "js-plain", version: "2.1.0" }), "tools/bundle/.keep": "", "tools/bundle/loose.txt": "",
    "tools/flow/acme/flow.json": JSON.stringify({ id: "acme", version: "3.0.0" }), "tools/flow/hand/stages/x.md": "", "tools/lint.mjs": "", "factory/flow.json": "{}", "factory/CONTRACT.md": "" });
  assert.deepEqual(pins(dir).map((p) => [p.kind, p.ref, p.dir, p.files.length]), [["flow", "acme@3.0.0", "tools/flow/acme", 1], ["flow", "hand", "tools/flow/hand", 1], ["bundle", "js-plain@2.1.0", "tools/bundle/js-plain", 1], ["bundle", "ts-three-tier@1.1.0", "tools/bundle/ts-three-tier", 2]]);
  assert.deepEqual(pins(project()), []);
  const files = ["factory/CONTRACT.md", "factory/flow.json", "tools/bundle/js-plain/bundle.json", "tools/bundle/loose.txt", "tools/bundle/ts-three-tier/.origin.json", "tools/bundle/ts-three-tier/bundle.json", "tools/bundle/ts-three-tier/lint.mjs", "tools/flow/acme/flow.json", "tools/lint.mjs"];
  const v = approvalView(dir, files);
  assert.deepEqual(v.pinned.map((p) => [p.ref, p.files.length, p.tested]), [["acme@3.0.0", 1, "no self-test on record"], ["js-plain@2.1.0", 1, "built-in, tested with pi-factory"], ["ts-three-tier@1.1.0", 3, "its examples ran at the Plan stage"]]);
  assert.deepEqual(v.groups, [{ title: "Flow", files: ["factory/flow.json"], open: [] }, { title: "Other", files: ["factory/CONTRACT.md", "tools/bundle/loose.txt", "tools/lint.mjs"], open: [] }]);
  assert.deepEqual(v.counts, { documents: 4, pinned: { "acme@3.0.0": 1, "js-plain@2.1.0": 1, "ts-three-tier@1.1.0": 3 } });
});
