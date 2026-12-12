// Graph runs (issue #2): milestones whose needs are delivered are built at the same time, each in its own worktree, and merged
// into the integration branch in plan order; stages whose needs passed run at the same time. Workers are the fake pi.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, run, useFakeWorker } from "./fake-pi.ts";

/** A gate that passes when `file` says `want`; only a failing line names the file. */
const gate = (file: string, want: string) => `import { readFileSync, existsSync } from "node:fs";
const ok = existsSync("${file}") && readFileSync("${file}", "utf8").trim() === "${want}"; console.log(ok ? "PASS" : "FAIL ${file}"); process.exit(ok ? 0 : 1);
`;
/** Milestone `id` writes `file` in one step and its gate checks it. */
const ms = (id: string, file: string, needs?: string[], over: any = {}) => ({ id, goal: `write ${file}`, gate: `node factory/acceptance/${id.toLowerCase()}.test.mjs`,
  ...(needs ? { needs } : {}), steps: [{ id: "s", goal: `write ${file}`, files: [file] }], ...over });
const gates = (list: [string, string, string][]) => Object.fromEntries(list.map(([id, file, want]) => [`factory/acceptance/${id.toLowerCase()}.test.mjs`, gate(file, want)]));
const worker = (id: string, write: Record<string, string>, over: any = {}) => ({ match: `^Step ${id}/s:`, write, text: "DONE", ...over });
const git = async (dir: string, ...args: string[]) => (await run("git", args, { cwd: dir })).stdout.trim();
const order = (dir: string, kind: string) => events(dir, kind).map((e) => e.milestone);
const at = (dir: string, pred: (e: any) => boolean) => events(dir).findIndex(pred);

async function twoAtOnce(slow: "M1" | "M2") {
  const dir = makeProject(plan({ parallel: 2, milestones: [ms("M1", "a.js", []), ms("M2", "c.js", [])] }), gates([["M1", "a.js", "A"], ["M2", "c.js", "C"]]));
  const w = useFakeWorker([worker("M1", { "a.js": "A\n" }, { sleepMs: slow === "M1" ? 2500 : 0 }), worker("M2", { "c.js": "C\n" }, { sleepMs: slow === "M2" ? 2500 : 0 })], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  return { dir, f, w };
}

test("two independent milestones are built at the same time, each in its own worktree, and merge in listed order", async () => {
  const { dir, f, w } = await twoAtOnce("M1");
  assert.deepEqual(events(dir, "graph")[0].waves, [["M1", "M2"]]);
  assert.ok(at(dir, (e) => e.event === "fanout" && e.milestone === "M2") < at(dir, (e) => e.event === "worker" && e.milestone === "M1"), "M2's workers started before M1's finished");
  assert.deepEqual(order(dir, "built"), ["M2", "M1"], "M2 finished first");
  assert.deepEqual(order(dir, "delivered"), ["M1", "M2"], "and still merged second");
  assert.deepEqual(events(dir, "built").map((e) => e.branch), ["factory/ms-m2", "factory/ms-m1"]);
  assert.ok(w.log().every((x) => x.cwd.includes("/.worktrees/")), "every worker ran in a worktree");
  assert.deepEqual((await git(dir, "log", "--first-parent", "--format=%s", "factory/demo-app")).split("\n").slice(0, 2), ["M2: write c.js", "M1: write a.js"]);
  assert.equal(await git(dir, "branch", "--list", "factory/ms-*"), "", "milestone branches are gone after their merge");
  assert.equal(existsSync(join(dir, ".worktrees/ms-m1")), false);
  assert.equal(f.notes.at(-1)!.text, "factory: all 2 gates are green", "#162: no empty list of human gates");
  assert.ok(events(dir, "gate").some((e) => e.by === "harness-regression" && e.milestone === "M1"), "after M2's merge, M1's gate ran again on the branch");
});

test("the integration branch is the same whichever milestone finishes first", async () => {
  const a = await twoAtOnce("M1"), b = await twoAtOnce("M2");
  assert.deepEqual(order(a.dir, "built"), ["M2", "M1"]); assert.deepEqual(order(b.dir, "built"), ["M1", "M2"]);
  const hist = (dir: string) => git(dir, "log", "--first-parent", "--format=%s", "factory/demo-app");
  assert.equal(await hist(a.dir), await hist(b.dir));
  // Every file on the branch, with its content hash. factory/approvals.json holds the time of approval and .fake-pi.json the test script, so those differ.
  const tree = async (dir: string) => (await git(dir, "ls-tree", "-r", "factory/demo-app")).split("\n").filter((l) => !/\t(factory\/approvals\.json|\.fake-pi)/.test(l)).join("\n");
  assert.equal(await tree(a.dir), await tree(b.dir)); assert.match(await tree(a.dir), /\ta\.js\n.*\tc\.js/s);
});

test("a diamond: B and C wait for A, are built together, and D waits for both", async () => {
  const p = plan({ parallel: 3, milestones: [ms("A", "a.js", []), ms("B", "b.js", ["A"]), ms("C", "c.js", ["A"]), ms("D", "d.js", ["B", "C"])] });
  const dir = makeProject(p, gates([["A", "a.js", "A"], ["B", "b.js", "B"], ["C", "c.js", "C"], ["D", "d.js", "D"]]));
  useFakeWorker([worker("A", { "a.js": "A\n" }), worker("B", { "b.js": "B\n" }, { sleepMs: 800 }), worker("C", { "c.js": "C\n" }), worker("D", { "d.js": "D\n" })], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "graph")[0].waves, [["A"], ["B", "C"], ["D"]]);
  const start = (id: string) => at(dir, (e) => e.event === "fanout" && e.milestone === id), done = (id: string) => at(dir, (e) => e.event === "delivered" && e.milestone === id);
  assert.ok(start("B") > done("A") && start("C") > done("A"), "B and C start after A is merged");
  assert.ok(start("C") < done("B"), "C is built while B is");
  assert.ok(start("D") > done("B") && start("D") > done("C"), "D waits for both");
  assert.deepEqual(order(dir, "delivered"), ["A", "B", "C", "D"]);
  assert.match(f.notes.at(-1)!.text, /all 4 gates are green/);
});

test("two milestones that write the same file are never built together: code derives the edge", async () => {
  const dir = makeProject(plan({ milestones: [ms("M1", "x.js", []), { ...ms("M2", "x.js", []), gate: "node factory/acceptance/m2.test.mjs" }] }), gates([["M1", "x.js", "1"], ["M2", "x.js", "2"]]));
  useFakeWorker([worker("M1", { "x.js": "1\n" }), worker("M2", { "x.js": "2\n" })], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "graph")[0].edges, [{ from: "M1", to: "M2", kind: "file", file: "x.js" }]);
  assert.ok(at(dir, (e) => e.event === "fanout" && e.milestone === "M2") > at(dir, (e) => e.event === "delivered" && e.milestone === "M1"));
  // M1's gate wants x.js = 1, M2 rewrote it: the regression check after M2's merge stops the run for the human.
  assert.deepEqual(events(dir, "regression").map((e) => [e.milestone, e.red]), [["M2", ["M1"]]]);
  assert.match(f.notes.at(-1)!.text, /M2: after it was merged, the gate of M1 is red on factory\/demo-app, so it needs the human/);
});

test("a pause stops only its milestone and what needs it; the rest is delivered, then the run stops", async () => {
  const p = plan({ pipeline: [{ id: "chk", title: "Check", kind: "command", run: "test ! -f a.js", fixCycles: 0 }],
    milestones: [ms("M1", "a.js", []), ms("M2", "c.js", []), ms("M3", "d.js", ["M1"])] });
  const dir = makeProject(p, gates([["M1", "a.js", "A"], ["M2", "c.js", "C"], ["M3", "d.js", "D"]]));
  useFakeWorker([worker("M1", { "a.js": "A\n" }), worker("M2", { "c.js": "C\n" }, { sleepMs: 600 })], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(order(dir, "stage-blocked"), ["M1"]);
  assert.deepEqual(order(dir, "delivered"), ["M2"]);
  assert.equal(order(dir, "fanout").includes("M3"), false, "M3 needs the paused M1 and never starts");
  assert.match(f.notes.at(-1)!.text, /^factory: M1: Check still has open findings after 0 fix cycles, so it needs the human\. Waiting on them: M3$/);
  assert.match(await git(dir, "branch", "--list", "factory/ms-m1"), /factory\/ms-m1$/, "the paused milestone keeps its branch for the next run");
});

test("a milestone's write to another milestone's file is dropped, so plans kept apart merge cleanly (R6, bug #52)", async () => {
  const dir = makeProject(plan({ milestones: [ms("M1", "a.js", []), ms("M2", "c.js", [])] }), gates([["M1", "a.js", "A"], ["M2", "c.js", "C"]]));
  useFakeWorker([worker("M1", { "a.js": "A\n" }), worker("M2", { "c.js": "C\n", "a.js": "mine\n" })], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "git-fault").filter((e) => e.what === "merge"), []);
  assert.deepEqual(order(dir, "delivered").sort(), ["M1", "M2"]);
  assert.equal(await git(dir, "show", "factory/demo-app:a.js"), "A", "a.js is M1's");
  assert.ok(events(dir, "off-plan-reverted").some((e) => e.paths.includes("a.js")));
  assert.ok(f.notes.length > 0);
});

test("a milestone without steps goes to the main session when it is next in line; the graph goes on after it", async () => {
  const p = plan({ milestones: [ms("M1", "a.js", []), { id: "M2", goal: "write c", gate: "node factory/acceptance/m2.test.mjs", needs: ["M1"] }, ms("M3", "d.js", [])] });
  const dir = makeProject(p, gates([["M1", "a.js", "A"], ["M2", "c.js", "C"], ["M3", "d.js", "D"]]));
  useFakeWorker([worker("M1", { "a.js": "A\n" }), worker("M3", { "d.js": "D\n" })], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.match(f.sent[0].text, /^Milestone M2 of 3: write c/);
  assert.deepEqual(order(dir, "delivered"), ["M1"], "M3 is built but merges after M2, in line");
  assert.deepEqual(order(dir, "built").sort(), ["M1", "M3"], "both were built, in whatever order they finished");
  writeFileSync(join(dir, "c.js"), "C\n");
  const done = (await f.emit("agent_before_settle", { entries: [] }, f.ctx(dir)))[0];
  assert.match(done.entries[0].content, /All gates are green/);
  assert.deepEqual(order(dir, "delivered"), ["M1", "M2", "M3"]);
});

test("a red milestone after its rework rounds is merged as it is and handed to the main session", async () => {
  const dir = makeProject(plan({ milestones: [ms("M1", "a.js", [])] }), gates([["M1", "a.js", "A"]]));
  useFakeWorker([worker("M1", { "a.js": "nope\n" })], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "rework").map((e) => e.round), [1, 2]);
  assert.match(f.sent[0].text, /^Milestone M1 of 1: write a\.js/);
  assert.match(await git(dir, "log", "--first-parent", "--format=%s", "-1"), /^M1: workers' work \(gate still red\)$/);
  writeFileSync(join(dir, "a.js"), "A\n");
  await f.emit("agent_before_settle", { entries: [] }, f.ctx(dir));
  assert.deepEqual(order(dir, "delivered"), ["M1"]);
});

test("stages with needs: independent ones run, a failed blocking stage stops only what needs it", async () => {
  const st = (id: string, run: string, needs: string[], over: any = {}) => ({ id, title: id, kind: "command", run, needs, fixCycles: 0, ...over });
  const dir = makeProject(plan({ pipeline: [st("lint", "true", []), st("unit", "false", ["lint"]), st("review", "true", ["lint"]), st("e2e", "true", ["unit", "review"]), st("sec", "true", [], { blocking: false })] }));
  useFakeWorker([{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "graph").length, 0, "no milestone has needs: the milestones run as before");
  // Stages of one wave finish in any order: compare each wave as a set. e2e needs the failed unit, so it never runs.
  const ran = events(dir, "stage").map((e) => `${e.stage}:${e.pass}`);
  assert.deepEqual(ran.slice(0, 2).sort(), ["lint:true", "sec:true"]); assert.deepEqual(ran.slice(2).sort(), ["review:true", "unit:false"]);
  assert.deepEqual(events(dir, "stage-blocked").map((e) => e.stage), ["unit"]);
  assert.match(f.notes.at(-1)!.text, /M1: unit still has open findings after 0 fix cycles/);
  assert.match(await git(dir, "log", "--format=%s"), /^M1: before unit, review$/m, "the stages of one wave start from one commit");
});

test("without git a graph plan runs one milestone at a time, in listed order", async () => {
  const dir = makeProject(plan({ git: false, milestones: [ms("M1", "a.js", []), ms("M2", "c.js", [])] }), gates([["M1", "a.js", "A"], ["M2", "c.js", "C"]]));
  useFakeWorker([worker("M1", { "a.js": "A\n" }), worker("M2", { "c.js": "C\n" })], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(events(dir, "graph").length, 0);
  assert.ok(at(dir, (e) => e.event === "fanout" && e.milestone === "M2") > at(dir, (e) => e.event === "delivered" && e.milestone === "M1"));
  assert.match(f.notes.at(-1)!.text, /all 2 gates are green/);
});

test("in a graph run the baseline of a change runs in the milestone's worktree, where its work is (bug #26)", async () => {
  // The existing suite breaks as soon as a.js says A. Run in the main folder, where a.js does not exist yet, it would stay green.
  const dir = makeProject(plan({ parallel: 2, maxAttempts: 1, baseline: { run: "grep -qx A a.js && { echo 'baseline broken by a.js'; exit 1; } || exit 0" }, milestones: [ms("M1", "a.js", [])] }), gates([["M1", "a.js", "A"]]));
  useFakeWorker([worker("M1", { "a.js": "A\n" })], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const red = events(dir, "baseline").filter((e) => !e.pass);
  assert.ok(red.length >= 1, "the worktree's baseline is red");
  assert.equal(events(dir, "delivered").length, 0, "so the milestone is not delivered");
});

test("what git ignores but the gate needs is linked into each milestone's worktree, and the links are never committed (#40)", async () => {
  const needsCache = (file: string, want: string) => gate(file, want).replace("const ok = ", 'const ok = existsSync(".cache/tool.txt") && existsSync("node_modules/dep/i.js") && ');
  const p = plan({ parallel: 2, worktreeLinks: [".cache"], milestones: [ms("M1", "a.js", []), ms("M2", "c.js", [])] });
  const dir = makeProject(p, { ".gitignore": "node_modules/\n.cache/\n", ".cache/tool.txt": "made by the install step\n", "node_modules/dep/i.js": "export {};\n",
    "factory/acceptance/m1.test.mjs": needsCache("a.js", "A"), "factory/acceptance/m2.test.mjs": needsCache("c.js", "C") });
  useFakeWorker([worker("M1", { "a.js": "A\n" }), worker("M2", { "c.js": "C\n" })], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "rework"), [], "green in the worktree after the workers: nothing to blame");
  assert.deepEqual(order(dir, "delivered"), ["M1", "M2"]);
  assert.match(f.notes.at(-1)!.text, /all 2 gates are green/);
  // ".cache/" matches only a folder, and a link is a file to git: without the exclude entry the worktree's commit would take the link.
  const files = (await git(dir, "ls-tree", "-r", "--name-only", "factory/demo-app")).split("\n");
  assert.deepEqual(files.filter((x) => /^(node_modules|\.cache)/.test(x)), [], "neither link reached the branch");
  assert.equal(await git(dir, "status", "--porcelain"), "");
});

test("#183: a kept milestone branch takes the files approved since, so its workers build against the new tests", async () => {
  // M2's gate first wants the wrong text: its workers say so, the run pauses because the plan may be wrong, and M2's branch is kept.
  const dir = makeProject(plan({ parallel: 2, milestones: [ms("M1", "a.js", []), ms("M2", "c.js", ["M1"])] }), gates([["M1", "a.js", "A"], ["M2", "c.js", "WRONG"]]));
  useFakeWorker([worker("M1", { "a.js": "A\n" }), worker("M2", { "c.js": "C\n" }, { times: 3, text: "BLOCKED: the gate wants WRONG, the contract says C" }), worker("M2", { "c.js": "C\n" })], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(order(dir, "delivered"), ["M1"]);
  assert.match(await git(dir, "branch", "--list", "factory/ms-m2"), /factory\/ms-m2/, "M2's branch is kept for the next run");
  // The person fixes the test and approves again; the next run picks the kept branch up.
  writeFileSync(join(dir, "factory/acceptance/m2.test.mjs"), gate("c.js", "C"));
  const f2 = await loadHarness(); await approveAndRun(f2, dir);
  assert.deepEqual(order(dir, "delivered").slice(-1), ["M2"], "M2's gate ran against the fixed test in its kept worktree");
  assert.match(await git(dir, "log", "--format=%s", "factory/demo-app"), /M2 takes the approved files/);
  assert.equal(events(dir, "git-fault").length, 0);
});
