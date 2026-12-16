// The SWE-bench script (#191): its pure parts, and one whole run with a stand-in pi in RPC mode and a made-up task, without
// Docker, a model or the network. The run with Docker and the real grader is in docs/benchmark.html (how it was checked).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error plain JavaScript without types
import * as L from "../../../scripts/swebench/lib.mjs";
import { IGNORE } from "../../../src/run/git.ts";
import { LEVELS } from "../../../src/sessions/thinking.ts";
import { FACTORY_PAPERS, isFactoryPaper } from "../../../src/project/brownfield.ts";
import { changedCodeLines } from "../../../src/planning/planning.ts";

const REPO = join(import.meta.dirname, "../../..");
const FAKE = join(REPO, "test/fixtures/fake-pi-rpc.mjs");

test("options: defaults, values, numbers and refusals", () => {
  const o = L.parseArgs([], new Date("2026-12-12T18:05:00Z"));
  assert.deepEqual([o.runId, o.hours, o.stallMinutes, o.runHours, o.workers, o.grade, o.pi, o.instances], ["20261212-1805", 1, 15, 12, 2, true, "pi", []]);
  assert.deepEqual([L.parseArgs(["--stall-minutes", "5", "--hours", "3"]).stallMinutes, L.parseArgs(["--stall-minutes", "5", "--hours", "3"]).runHours], [5, 3]);
  assert.throws(() => L.parseArgs(["--hours", "0"]), /--hours must be a number above 0/);
  const p = L.parseArgs(["--model", "litellm/qwen", "--decider", "x/y", "--limit", "3", "--instances", "a, b", "--hours-per-task", "0.5", "--run-id", "r1", "--grade-only", "--gold", "--no-grade", "--build-images", "--workers", "4", "--pi", "node fake.mjs", "--home", "/h", "--dataset", "d.jsonl", "--no-docker", "-h"]);
  assert.deepEqual([p.model, p.decider, p.limit, p.instances, p.hours, p.runId, p.gradeOnly, p.gold, p.grade, p.buildImages, p.workers, p.pi, p.home, p.dataset, p.noDocker, p.help],
    ["litellm/qwen", "x/y", 3, ["a", "b"], 0.5, "r1", true, true, false, true, 4, "node fake.mjs", "/h", "d.jsonl", true, true]);
  assert.throws(() => L.parseArgs(["--limit", "0"]), /--limit must be a number above 0/);
  assert.throws(() => L.parseArgs(["--model"]), /--model needs a value/);
  // #280: one level of thinking for the run, in pi's session and in every agent.
  assert.deepEqual([L.parseArgs(["--thinking", "low"]).thinking, L.parseArgs([]).thinking], ["low", ""]);
  assert.deepEqual(L.THINKING, [...LEVELS], "the script offers the levels the factory takes");
  assert.throws(() => L.parseArgs(["--thinking", "max"]), /--thinking must be one of off, minimal, low, medium, high, xhigh, not max/);
  assert.throws(() => L.parseArgs(["--model", "--gold"]), /--model needs a value/);
  assert.throws(() => L.parseArgs(["--run-id", "a/b"]), /--run-id may hold only/);
  assert.throws(() => L.parseArgs(["--fast"]), /unknown option --fast/);
  // #243: the factory chooses the path unless one is named.
  assert.deepEqual([o.path, o.compare, L.parseArgs(["--path", "fix"]).path, L.parseArgs(["--compare", "a, b"]).compare], ["", [], "fix", ["a", "b"]]);
  assert.throws(() => L.parseArgs(["--path", "quick"]), /--path must be one of fix, light, full, not quick/);
  assert.deepEqual([o.redo, L.parseArgs(["--redo", "a__b-1, gave-up"]).redo], [[], ["a__b-1", "gave-up"]]);
  const res = { instance_id: "a__b-1", ended: "gave-up", factory: "485d06e" };
  assert.deepEqual([L.redoTask(["a__b-1"], res, "1111111"), L.redoTask(["gave-up"], res, "1111111"), L.redoTask(["gave-up"], res, "485d06e"), L.redoTask(["gave-up"], { ...res, factory: undefined }, "1111111"),
    L.redoTask(["stalled", "x__y-2"], res, "1111111"), L.redoTask([], res, "1111111"), L.redoTask(["gave-up"], null, "1111111")], [true, true, false, true, false, false, false]);
  assert.equal(L.startCommand({ path: "" }), `/factory new --autopilot ${L.IDEA}`);
  assert.deepEqual(["fix", "light", "full"].map((path) => L.startCommand({ path }).slice(0, 34)), ["/factory new --fix --autopilot Res", "/factory new --light --autopilot R", "/factory new --change --autopilot "]);
  assert.match(L.helpText(), /--path <fix\|light\|full>[^]*--compare <a,b,c>/);
  assert.match(L.helpText(), /--hours-per-task/);
});

test("time limits: a stalled task, the run's limit, the grader's limit", () => {
  const t = 1_000_000_000;
  assert.equal(L.stallWhy(t, t + 14 * 60_000, 15), "");
  assert.equal(L.stallWhy(t, t + 16 * 60_000, 15, "pi: message_update"), "nothing came from pi or the factory log for 16 min (--stall-minutes 15); the last event was pi: message_update");
  assert.equal(L.stallWhy(t, t + 16 * 60_000, 15), "nothing came from pi or the factory log for 16 min (--stall-minutes 15)");
  assert.equal(L.stallWhy(t, t + 9e9, 0), "");
  assert.deepEqual([L.runOver(t, t + 3_600_000, 1), L.runOver(t, t + 3_599_999, 1), L.runOver(t, t + 9e9, 0)], [true, false, false]);
  assert.equal(L.gradeLimitMs(50), (50 * 15 + 30) * 60_000);
});

test("the prediction keeps the project's code and leaves out factory files, caches and tests", () => {
  const base = new Set(["django/forms.py", "tools/release.py", "AGENTS.md"]);
  const kept = ["django/forms.py", "django/new.py", "tools/release.py", "AGENTS.md", "docs/ref.txt"];
  const dropped = ["factory/plan.json", ".worktrees/m1/x.py", "scratch/a", "SWE_ISSUE.md", "tools/lint-rules.mjs", "node_modules/a/b.js", ".venv/x", "django/__pycache__/f.pyc", "a.pyc",
    "tests/auth/test_x.py", "pkg/test/helper.py", "pkg/testing/util.py", "test_top.py", "pkg/forms_test.py", "pkg/forms_tests.py", "conftest.py"];
  for (const p of kept) assert.equal(L.keepInPatch(p, base), true, p);
  for (const p of dropped) assert.equal(L.keepInPatch(p, base), false, p);
  assert.equal(L.keepInPatch("AGENTS.md", new Set()), false, "an AGENTS.md the project did not have is not part of the fix");
});

test("#263 the factory's own papers are no part of the prediction: one list of folders, the same in the script and the harness", () => {
  assert.deepEqual(L.FACTORY_PAPERS, FACTORY_PAPERS, "scripts/swebench/lib.mjs and src/project/brownfield.ts name the same folders");
  const base = new Set(["django/db/models/deletion.py", "approach/README.md", "tools/release.py"]);
  // The patch of django__django-11885 in the run mini-triage1: the approach note of M1 was half of it.
  for (const d of FACTORY_PAPERS) assert.equal(L.keepInPatch(`${d}/M1.md`, base), false, `${d}/ as the factory made it`);
  assert.deepEqual(["approach/M1.md", "django/db/models/deletion.py"].filter((f) => L.keepInPatch(f, base)), ["django/db/models/deletion.py"]);
  assert.equal(L.keepInPatch("approach/README.md", base), true, "a file the project had in approach/ is the project's");
  assert.equal(L.keepInPatch("approaches/x.py", new Set()), true, "only the folder itself");
  assert.deepEqual([isFactoryPaper("approach/M1.md"), isFactoryPaper("factory/plan.json"), isFactoryPaper("tools/lint.mjs"), isFactoryPaper("src/approach/x.ts"), isFactoryPaper("toolsmith.py")], [true, true, true, false, false]);
  // The test check plants no bug in them either: the same list decides.
  const diff = FACTORY_PAPERS.map((d) => `+++ b/${d}/x.py\n@@ -0,0 +1,2 @@\n+a = 1\n+b = 2`).join("\n") + "\n+++ b/pkg/x.py\n@@ -1 +1 @@\n+a = 1\n";
  assert.deepEqual(changedCodeLines(diff), { "pkg/x.py": [1] });
});

test("#238 the factory's lines in .gitignore are not part of a prediction", () => {
  const added = ".worktrees\nnode_modules\n.venv\n.tools\nscratch\n__pycache__\n.pytest_cache\n.mypy_cache\n.ruff_cache\nfactory/.snapshots\nfactory/progress.jsonl\nfactory/planning.json\n";
  for (const l of added.trim().split("\n")) assert.equal(L.isFactoryIgnore(l), true, l);
  for (const l of ["*.pyc", "factory", "factory/", "node_modules/x", "build/", "", "scratchpad", " # scratch"]) assert.equal(L.isFactoryIgnore(l), false, l);
  // Every line the factory itself writes is known here: a new one in src/run/git.ts must be added to isFactoryIgnore.
  for (const l of IGNORE) assert.equal(L.isFactoryIgnore(l), true, l);
  const base = "*.egg-info\nnode_modules\n/docs/_build\n";
  assert.equal(L.withoutFactoryIgnore(base, base + added), base, "only the factory's lines were added: the file as the project had it");
  assert.equal(L.withoutFactoryIgnore("*.pyc", "*.pyc\n" + added), "*.pyc", "a file without a last line break gets its own ending back");
  assert.equal(L.withoutFactoryIgnore("", added), "", "a .gitignore the factory made is no file at all");
  assert.equal(L.withoutFactoryIgnore(base, base + added + "dist/\n"), base + "dist/\n", "a line of the model's own stays");
  assert.equal(L.withoutFactoryIgnore(base, "*.egg-info\n" + added), "*.egg-info\nnode_modules\n", "a line the model removed stays removed; node_modules was the project's own and stays once");
  assert.deepEqual(L.patchFiles("diff --git a/django/a.py b/django/a.py\n--- a/django/a.py\n+++ b/django/a.py\n@@\n-x\n+y\ndiff --git a/old name.py b/new name.py\nsimilarity index 90%\ndiff --git a/django/a.py b/django/a.py\n"), ["django/a.py", "new name.py"]);
  assert.deepEqual([L.patchFiles(""), L.patchFiles(undefined)], [[], []]);
});

test("#235 the shims run tests with the locale and environment of the task's own eval script", () => {
  const evalScript = "#!/bin/bash\nset -uxo pipefail\nsource /opt/miniconda3/bin/activate\nconda activate testbed\ncd /testbed\nsed -i '/en_US.UTF-8/s/^# //g' /etc/locale.gen && locale-gen\nexport LANG=en_US.UTF-8\nexport LANGUAGE=en_US:en\n  export LC_ALL=\"en_US.UTF-8\"\nexport PATH=/x:$PATH\nexport PYTHONIOENCODING='utf8'\nexport NOW=$(date)\nexport SPACED=a b\ngit status\npython tests/runtests.py auth_tests\n";
  const like = L.evalEnvironment(evalScript);
  assert.deepEqual(like, { setup: ["sed -i '/en_US.UTF-8/s/^# //g' /etc/locale.gen && locale-gen"], env: { LANG: "en_US.UTF-8", LANGUAGE: "en_US:en", LC_ALL: "en_US.UTF-8", PYTHONIOENCODING: "utf8" } }, "plain values only; PATH and computed values are the container's own");
  assert.deepEqual(L.evalEnvironment("locale-gen en_US.UTF-8\nexport PATH=/only/path\n"), { setup: ["locale-gen en_US.UTF-8"], env: {} });
  assert.deepEqual([L.evalEnvironment(undefined), L.evalEnvironment("pytest -q")], [{ setup: [], env: {} }, { setup: [], env: {} }]);
  const shim = L.shimText("pf-swe-c1", "python", like.env);
  assert.match(shim, /-e PYTHONDONTWRITEBYTECODE=1 -e LANG='en_US\.UTF-8' -e LANGUAGE='en_US:en' -e LC_ALL='en_US\.UTF-8' -e PYTHONIOENCODING='utf8' pf-swe-c1 bash -c/);
  assert.match(L.shimText("c", "python", { X: "a'b" }), /-e X='ab' c bash/);
  assert.match(L.shimText("pf-swe-c1", "python"), /-e PYTHONDONTWRITEBYTECODE=1 pf-swe-c1 bash -c/, "a task whose eval script sets nothing gets the shim as before");
});

test("#233 #234 #239 AGENTS.md says what the planning documents name: a part of the suite, none, and how tests.json names a test", () => {
  const django = L.agentsText({ repo: "django/django" }, true);
  assert.match(django, /In factory\/DISCOVERY\.md, the `test` command is the test modules near the issue \(`python tests\/runtests\.py <module> <module>`\), never the whole suite/);
  assert.match(django, /The `install`, `build` and `lint` lines are `none` \(the word, without backticks\)/);
  assert.match(django, /"run": "python tests\/runtests\.py \{module\}"` with `"moduleRoot": "tests"`[^]*`__init__\.py`[^]*under `"support"`[^]*Never change tests\/runtests\.py\./);
  const sphinx = L.planningHint({ repo: "sphinx-doc/sphinx" });
  assert.equal(sphinx.length, 5);
  // #256: the planner must not bring the whole suite back as baseline.full.
  assert.equal(sphinx[1], "In factory/plan.json, `baseline` has `run` only, never `full`: the test modules of DISCOVERY.md are the whole check here, and the plan check refuses a `full` that is another command (#256).");
  assert.match(django, /`baseline` has `run` only, never `full`/);
  // #241: on the fix path there is no Discovery; the note's nearby tests are a part of the suite too.
  assert.equal(sphinx[2], "On the fix path, the note's `## Nearby tests` command is those test modules too (`python -m pytest -q tests/<file>.py`), and the new test is listed in factory/tests.json as below.");
  assert.match(django, /On the fix path, the note's `## Nearby tests` command is those test modules too \(`python tests\/runtests\.py <module>`\)/);
  assert.match(sphinx[0], /`python -m pytest -q tests\/<file>\.py tests\/<file>\.py`/); assert.match(sphinx[4], /"run": "python -m pytest -q \{file\}"`\. List a `conftest\.py`/);
});

test("#256 Docker's memory: 4 GB or more before a run starts, and a task's container gets less than all of it", () => {
  const GIB = 1024 ** 3;
  // What the Mac reported with Docker Desktop at 3 GB, where one test run took the VM down.
  assert.equal(L.dockerMemoryFault(String(Math.round(2.84 * GIB))), "Docker has 2.84 GiB of memory; a task needs it set to 4 GB or more (Docker Desktop: Settings > Resources > Memory, then Apply & restart). With less, one test run can take all of it and stop every other container.");
  assert.equal(L.dockerMemoryFault(Math.round(3.83 * GIB)), "", "Docker Desktop at 4 GB reports a little less than 4 GiB");
  assert.equal(L.dockerMemoryFault(16 * GIB), "");
  assert.notEqual(L.dockerMemoryFault(3.49 * GIB), "");
  assert.deepEqual([L.dockerMemoryFault(""), L.dockerMemoryFault("<no value>"), L.dockerMemoryFault(0)], ["", "", ""], "a Docker that does not say is not judged");
  assert.deepEqual(L.taskMemoryArgs(String(4 * GIB)), ["--memory", "3072m", "--memory-swap", "3072m"], "1 GiB stays for the other containers, and no swap on top");
  assert.deepEqual(L.taskMemoryArgs(16 * GIB), ["--memory", "15360m", "--memory-swap", "15360m"]);
  assert.deepEqual(L.taskMemoryArgs(1.5 * GIB), ["--memory", "768m", "--memory-swap", "768m"], "never less than half");
  assert.deepEqual([L.taskMemoryArgs(""), L.taskMemoryArgs("x")], [[], []]);
});

test("#256 Django's runner gets two processes from the python shims, unless the command names a number", () => {
  assert.deepEqual([L.testProcesses({ repo: "django/django" }), L.testProcesses({ repo: "sphinx-doc/sphinx" })], [2, 0]);
  assert.doesNotMatch(L.shimText("c", "python"), /parallel/);
  const dir = mkdtempSync(join(tmpdir(), "pf-shim-"));
  try {
    // The shim with `docker` replaced by a script that prints the arguments it would pass on.
    writeFileSync(join(dir, "docker"), '#!/bin/sh\nwhile [ "$1" != python ]; do shift; done\nshift; shift\necho "$@"\n'); chmodSync(join(dir, "docker"), 0o755);
    writeFileSync(join(dir, "python"), L.shimText("c", "python", {}, 2)); chmodSync(join(dir, "python"), 0o755);
    const run = (...args: string[]) => spawnSync(join(dir, "python"), args, { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } }).stdout.trim();
    assert.equal(run("tests/runtests.py", "delete", "delete_regress"), "tests/runtests.py delete delete_regress --parallel=2");
    assert.equal(run("tests/runtests.py"), "tests/runtests.py --parallel=2", "the whole suite too");
    assert.equal(run("tests/runtests.py", "--parallel", "1", "delete"), "tests/runtests.py --parallel 1 delete");
    assert.equal(run("tests/runtests.py", "delete", "--parallel=4"), "tests/runtests.py delete --parallel=4");
    assert.equal(run("-m", "pytest", "-q", "tests/test_x.py"), "-m pytest -q tests/test_x.py", "nothing else is touched");
    assert.equal(run("-c", "print(1)"), "-c print(1)");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the files a task folder gets: the issue, AGENTS.md per project, the shims", () => {
  const row = { repo: "django/django", problem_statement: "  Broken\nvalidator  \n" };
  assert.equal(L.issueText(row), "# The issue to resolve (django/django)\n\nBroken\nvalidator\n");
  assert.match(L.agentsText(row, true), /Docker container[^]*python tests\/runtests\.py/);
  // #289: the file lies beside the project, so it says where the issue and factory/ are, and that the folder above is closed.
  assert.match(L.agentsText(row, true), /the folder you start in[^]*one folder above it; that folder and everything else outside the project is closed to you[^]*The issue is in SWE_ISSUE\.md in the project folder \(`\.\/SWE_ISSUE\.md` from where you start\), and `factory\/` is in the project folder too\./);
  assert.match(L.agentsText({ repo: "sphinx-doc/sphinx" }, false), /this machine.s Python[^]*python -m pytest -q tests\/<file>\.py/);
  assert.match(L.testHint({ repo: "x/y" }), /python -m pytest -q <file>/);
  const shim = L.shimText("pf-swe-c1", "python3");
  assert.match(shim, /docker exec -i -w "\$PWD" -e PYTHONPATH="\$top"/);
  assert.match(shim, /activate testbed && exec "\$@"' python3 python3 "\$@"/);
  assert.match(L.IDEA, /SWE_ISSUE\.md/);
});

test("pi's RPC stream: records split on LF only, dialogs answered, the end read from the factory's log, tokens counted", () => {
  const got: any[] = []; const feed = L.lineSplitter((r: any) => got.push(r));
  feed('{"a":"x y"}\r\n{"b"'); feed(":1}\n\nnot json\n");
  assert.deepEqual(got, [{ a: "x y" }, { b: 1 }, { type: "unparsed", line: "not json" }]);
  assert.deepEqual(L.uiAnswer({ id: "1", method: "confirm" }), { type: "extension_ui_response", id: "1", confirmed: true });
  assert.deepEqual(L.uiAnswer({ id: "2", method: "select", options: ["a", "b"] }), { type: "extension_ui_response", id: "2", value: "a" });
  assert.deepEqual(L.uiAnswer({ id: "3", method: "select", options: [] }), { type: "extension_ui_response", id: "3", cancelled: true });
  assert.deepEqual(L.uiAnswer({ id: "4", method: "input" }), { type: "extension_ui_response", id: "4", cancelled: true });
  assert.equal(L.uiAnswer({ id: "5", method: "notify" }), null);
  assert.equal(L.endOf([{ event: "planning" }]), null);
  assert.deepEqual(L.endOf([{ event: "autopilot-done", why: "all" }]), { ended: "done", why: "all" });
  assert.deepEqual(L.endOf([{ event: "autopilot-gave-up" }]), { ended: "gave-up", why: "" });
  assert.deepEqual(L.endOf([{ event: "autopilot-off", why: "stopped" }]), { ended: "off", why: "stopped" });
  assert.deepEqual(L.tokensOf([{ id: "a", tokensIn: 1, tokensOut: 1 }, { id: "a", tokensIn: 10, tokensOut: 2 }, { id: "b", tokensIn: "x" }, null], { in: 5, out: 1 }), { in: 15, out: 3, sessions: 3 }, "two sessions the factory started, and the main session");
  assert.deepEqual(L.tokensOf([{ id: "a", tokensIn: 10, tokensOut: 2 }]), { in: 10, out: 2, sessions: 1 }, "no main session, no session counted for it");
  assert.deepEqual(L.mainTokens([{ type: "message_end", message: { role: "assistant", usage: { input: 5, output: 2 } } }, { type: "message_end", message: { role: "assistant", usage: { input: "x" } } }, { type: "message_end", message: { role: "user", usage: { input: 9, output: 9 } } }, { type: "message_end", message: { role: "assistant" } }, { type: "message_update" }, null]), { in: 5, out: 2 });
  assert.deepEqual(L.tokensOf([]), { in: 0, out: 0, sessions: 0 });
  assert.deepEqual(L.readJsonlText('{"a":1}\nbad\n\n'), [{ a: 1 }]);
  assert.deepEqual(L.readJsonlText(undefined), []);
});

test("predictions, the task list from Hugging Face and the summary", () => {
  assert.equal(L.predLine("i1", "m", "diff"), '{"instance_id":"i1","model_name_or_path":"m","model_patch":"diff"}\n');
  assert.equal(L.modelName({ gold: true }), "gold");
  assert.equal(L.modelName({ model: "litellm/qwen 3" }), "pi-factory_litellm_qwen_3");
  assert.equal(L.modelName({}), "pi-factory_default");
  assert.deepEqual(L.idsFromRows({ rows: [{ row: { instance_id: "a" } }, { row: {} }, {}] }), ["a"]);
  assert.deepEqual(L.idsFromRows({ error: "x" }), []);
  const results = [
    { instance_id: "a", ended: "done", why: "", seconds: 600, tokens: { in: 1200, out: 30 }, files: ["x.py"], path: { kind: "defect", started: "fix", by: "triage", taken: "fix" } },
    { instance_id: "b", ended: "gave-up", why: "the | plan", seconds: 120, files: [] },
  ];
  const graded = L.summary({ runId: "r", model: "q", decider: "d" }, results, { resolved_ids: ["a"] });
  assert.match(graded, /Model: q, decisions by d\. Tasks: 2\./);
  assert.match(graded, /\*\*Resolved: 1 of 2 \(50\.0%\)\.\*\*/);
  assert.match(graded, /\| a \| fix \(triage\) \| done \| 10 \| 1,200 \/ 30 \| 1 \| yes \|/);
  assert.match(graded, /\| b \|  \| gave-up: the \/ plan \| 2 \| 0 \/ 0 \| 0 \| no \|/);
  assert.match(graded, /\| Path \| Tasks \| Resolved \| Minutes per task \| Tokens in \/ out per task \|\n\|---\|---\|---\|---\|---\|\n\| fix \| 1 \| 1 \| 10 \| 1,200 \/ 30 \|\n/);
  assert.match(graded, /Runs: 1 done, 1 gave-up\. Time: 12 minutes\./);
  assert.match(graded, /73\.4%/);
  assert.doesNotMatch(graded, /Code search/, "results made before code search was recorded say nothing about it");
  // Code search per task: from the factory's log and the main session's stream; a run that lost it in every task says so.
  const call = (toolName: string) => ({ type: "tool_execution_start", toolName });
  assert.deepEqual(L.searchOf([], []), { planning: null, run: null, calls: 0 });
  assert.deepEqual(L.searchOf([{ event: "code-search", on: true, for: "planning" }, { event: "code-search", on: false, why: "w" }], [call("mcp__factory_semble__search"), call("bash"), call("mcp__factory_semble__find_related"), { type: "tool_execution_end", toolName: "mcp__factory_semble__search" }]),
    { planning: true, run: false, why: "w", calls: 2 });
  assert.deepEqual(L.searchOf([{ event: "code-search", on: false, why: "old" }, { event: "code-search", on: true }]), { planning: null, run: true, calls: 0 }, "the last line of each kind counts");
  const off = { planning: false, run: false, why: "Semble ran, but its models are not in factory/.semble/hf", calls: 0 };
  assert.match(L.summary({ runId: "r" }, [{ ...results[0], search: off }, { ...results[1], search: off }], null), /\nCode search \(Semble\): on in 0 of 2 tasks, 0 calls by the planning sessions\. Off because: Semble ran, but its models are not in factory\/\.semble\/hf\.\n/);
  assert.match(L.summary({ runId: "r" }, [{ ...results[0], search: { planning: true, run: true, calls: 3 } }, { ...results[1], search: off }, results[1]], null), /Code search \(Semble\): on in 1 of 2 tasks, 3 calls by the planning sessions\. Off because: /);
  assert.match(L.summary({ runId: "r" }, [{ ...results[0], search: { planning: true, run: null, calls: 1 } }], null), /on in 1 of 1 tasks, 1 calls by the planning sessions\.\n/);
  const open = L.summary({ runId: "r", gold: true }, [], null);
  assert.match(open, /the reference patches \(gold\)[^]*Not graded yet[^]*Runs: none/);
  assert.match(L.summary({ runId: "r" }, [], { resolved_ids: [] }), /Resolved: 0 of 0 \(0\.0%\)/);
  // Not graded: the path table says so; paths in the factory's order.
  const two = L.summary({ runId: "r" }, [{ ...results[0], instance_id: "c", path: { started: "fix", by: "forced", taken: "full" } }, results[0]], null);
  assert.match(two, /\| c \| fix, then full \| done[^]*\| fix \| 1 \| \? \| 10 \| 1,200 \/ 30 \|\n\| full \| 1 \| \? \| 10 \| 1,200 \/ 30 \|/);
});

test("#243 the path a task took and what each stage cost, read from the factory's log and its session records", () => {
  const at = (s: number) => new Date(Date.UTC(2026, 11, 13, 10, 0, s)).toISOString();
  const byTriage = [{ at: at(0), event: "autopilot-on" }, { at: at(5), event: "triage", kind: "defect", path: "fix" }, { at: at(5), event: "path", path: "fix", kind: "defect", by: "triage" },
    { at: at(6), event: "planning", stage: "light", path: "fix" }, { at: at(126), event: "run" }, { at: at(306), event: "stop", reason: "finished" }, { at: at(307), event: "autopilot-done" }];
  assert.deepEqual(L.pathOf(byTriage), { kind: "defect", started: "fix", by: "triage", taken: "fix" });
  assert.deepEqual(L.stageMinutes(byTriage), [{ stage: "fix note", minutes: 2 }, { stage: "build", minutes: 3 }]);
  // A fix that outgrew its path: the full path's stages follow, a second run adds to the build, and a stage left open ends with autopilot.
  const left = [...byTriage.slice(0, 4), { at: at(66), event: "path-left", from: "fix", to: "full", why: "a design decision is not settled" }, { at: at(66), event: "planning", stage: "discovery" }, { at: at(96), event: "planning", stage: "interview" },
    { at: "no time", event: "planning", stage: "skipped" }, { at: at(156), event: "run" }, { at: at(216), event: "stop" }, { at: at(216), event: "planning", stage: "plan" }, { at: at(246), event: "run" }, { at: at(336), event: "autopilot-gave-up" }];
  assert.deepEqual(L.pathOf(left), { kind: "defect", started: "fix", by: "triage", taken: "full", left: ["fix: a design decision is not settled"] });
  assert.deepEqual(L.stageMinutes(left), [{ stage: "fix note", minutes: 1 }, { stage: "discovery", minutes: 0.5 }, { stage: "interview", minutes: 1 }, { stage: "build", minutes: 2.5 }, { stage: "plan", minutes: 0.5 }]);
  // A forced path: --fix and --light log who chose, --change starts the full path with no path line.
  assert.deepEqual(L.pathOf([{ event: "path", path: "light", by: "person" }, { event: "planning", stage: "light" }]), { kind: "", started: "light", by: "forced", taken: "light" });
  assert.deepEqual(L.stageMinutes([{ at: at(0), event: "planning", stage: "light" }, { at: at(60), event: "run" }]), [{ stage: "light plan", minutes: 1 }, { stage: "build", minutes: 0 }]);
  assert.deepEqual(L.pathOf([{ event: "planning", stage: "discovery" }]), { kind: "", started: "full", by: "forced", taken: "full" });
  assert.deepEqual(L.pathOf([{ event: "planning", stage: "light", path: "fix" }]).started, "fix");
  assert.deepEqual(L.pathOf([{ event: "planning", stage: "light" }]).started, "light");
  assert.deepEqual(L.pathOf([]), { kind: "", started: "", by: "", taken: "" });
  assert.deepEqual(L.stageMinutes([{ event: "planning" , at: at(0) }, { t: at(30), event: "stop" }, { at: at(40), event: "stop" }]), [{ stage: "planning", minutes: 0.5 }]);
  assert.equal(L.pathText(undefined), ""); assert.equal(L.pathText({ started: "full", by: "forced", taken: "full" }), "full (forced)");
  // Tokens by the stage each session record names, last record per session, and the main session's own.
  const recs = [{ id: "t", stage: "triage", tokensIn: 10, tokensOut: 1 }, { id: "w", stage: "build", tokensIn: 5, tokensOut: 5 }, { id: "w", stage: "build", tokensIn: 100, tokensOut: 20 }, { id: "w2", stage: "build", tokensIn: 1 }, { id: "d", role: "decider" }, { id: "x" }, null, {}];
  assert.deepEqual(L.stageTokens(recs, { in: 7, out: 3 }), { triage: { in: 10, out: 1, sessions: 1 }, build: { in: 101, out: 20, sessions: 2 }, decider: { in: 0, out: 0, sessions: 1 }, other: { in: 0, out: 0, sessions: 1 }, "main session": { in: 7, out: 3, sessions: 1 } });
  assert.deepEqual(L.stageTokens([]), {});
});

test("#266 the main session is counted once: its own records are parts of what the RPC stream counted", () => {
  // sphinx-doc__sphinx-8056 in the run mini-triage1: triage, the decider, and a main session that only planned.
  const recs = [{ id: "a3520a9c", role: "triage", stage: "triage", tokensIn: 4383, tokensOut: 460 }, { id: "2b8f3b57", role: "decider", stage: "autopilot", tokensIn: 23494, tokensOut: 11021 },
    { id: "main-plan-01a27243", role: "main", stage: "planning", label: "main session", tokensIn: 473837, tokensOut: 440961 }];
  const main = { in: 473837, out: 440961 };
  assert.deepEqual(L.tokensOf(recs, main), { in: 501714, out: 452442, sessions: 3 }, "not 975,551 / 893,403");
  assert.deepEqual(L.stageTokens(recs, main), { triage: { in: 4383, out: 460, sessions: 1 }, autopilot: { in: 23494, out: 11021, sessions: 1 }, planning: { in: 473837, out: 440961, sessions: 0 }, "main session": { in: 0, out: 0, sessions: 1 } });
  // django__django-11885: the main session went on after planning, and built a part of M1 itself.
  const more = [{ id: "w", role: "worker", stage: "build", tokensIn: 100, tokensOut: 10 }, { id: "main-plan-s", role: "main", stage: "planning", tokensIn: 79871, tokensOut: 87600 }, { id: "main-1-M1", role: "main", stage: "build", tokensIn: 30000, tokensOut: 20000 }];
  const stream = { in: 124508, out: 122147 };
  const total = L.tokensOf(more, stream); const by = L.stageTokens(more, stream);
  assert.deepEqual(total, { in: 124608, out: 122157, sessions: 2 });
  assert.deepEqual(by, { build: { in: 30100, out: 20010, sessions: 1 }, planning: { in: 79871, out: 87600, sessions: 0 }, "main session": { in: 14637, out: 14547, sessions: 1 } });
  // The stages add up to the total, in tokens and in sessions.
  const sum = (k: "in" | "out" | "sessions") => Object.values(by).reduce((s: number, x: any) => s + x[k], 0);
  assert.deepEqual({ in: sum("in"), out: sum("out"), sessions: sum("sessions") }, total);
  // Without a stream (or one that counted less than the factory's records), the records are the main session.
  assert.deepEqual(L.tokensOf(more), { in: 109971, out: 107610, sessions: 2 });
  assert.deepEqual(L.stageTokens(more)[L.MAIN_REST], { in: 0, out: 0, sessions: 1 });
  // A result made with the fault is counted again from the task's files; one without tokens by stage stays as it is.
  const rpc = [{ type: "message_end", message: { role: "assistant", usage: { input: 473837, output: 440961 } } }];
  const old = { instance_id: "sphinx-doc__sphinx-8056", ended: "time-limit", tokens: { in: 975551, out: 893403, sessions: 3 }, tokensByStage: { planning: {}, "main session": {} }, files: [] };
  const again = L.recount(old, recs, rpc);
  assert.deepEqual([again.tokens, again.tokensByStage.planning, again.instance_id, again.ended], [{ in: 501714, out: 452442, sessions: 3 }, { in: 473837, out: 440961, sessions: 0 }, "sphinx-doc__sphinx-8056", "time-limit"]);
  assert.deepEqual(L.recount(again, recs, rpc), again, "counting again changes nothing more");
  const gold = { instance_id: "g", ended: "gold", tokens: { in: 0, out: 0, sessions: 0 } };
  assert.equal(L.recount(gold, recs, rpc), gold); assert.equal(L.recount(old, [], []), old, "the task's files are gone: the result stays"); assert.equal(L.recount(null, recs, rpc), null);
});

test("#243 one table compares runs of the same tasks: resolved, the path, minutes and tokens", () => {
  const r = (id: string, over: Record<string, unknown> = {}) => ({ instance_id: id, ended: "done", seconds: 600, tokens: { in: 1000, out: 200 }, path: { started: "fix", by: "forced", taken: "fix" }, ...over });
  const text = L.compareText([
    { id: "f1", label: "f1 (fix)", results: [r("a"), r("b", { seconds: 60, path: { started: "fix", by: "forced", taken: "full" } })], report: { resolved_ids: ["a", "zzz"] } },
    { id: "u1", label: "u1 (full)", results: [r("a", { seconds: 3000, tokens: { in: 9000, out: 4000 }, path: { started: "full", by: "forced", taken: "full" } }), r("c", { ended: "gave-up", path: undefined, tokens: undefined, seconds: undefined })], report: null },
    { id: "e", label: "e (triage)", results: [], report: {} },
  ]);
  assert.equal(text, ["# SWE-bench runs compared", "", "Each cell: resolved, the path, minutes, tokens out.", "",
    "| Task | f1 (fix) | u1 (full) | e (triage) |", "|---|---|---|---|",
    "| a | yes, fix (forced), 10 min, 200 out | ?, full (forced), 50 min, 4,000 out | not run |",
    "| b | no, fix, then full, 1 min, 200 out | not run | not run |",
    "| c | not run | ?, gave-up, 0 min, 0 out | not run |",
    "| **Resolved** | 1 of 2 | not graded | 0 of 0 |", "| **Minutes** | 11 | 50 | 0 |", "| **Tokens in / out** | 2,000 / 400 | 9,000 / 4,000 | 0 / 0 |", ""].join("\n"));
});

/** A made-up task: a tiny git-free project and its row, as the task repo would give it (repo_dir stands in for the image). */
function fakeTask(root: string) {
  const src = join(root, "src-a"); mkdirSync(join(src, "pkg"), { recursive: true });
  writeFileSync(join(src, "pkg/calc.py"), "def add(a, b):\n    return a - b\n");
  const patch = "diff --git a/pkg/calc.py b/pkg/calc.py\n--- a/pkg/calc.py\n+++ b/pkg/calc.py\n@@ -1,2 +1,2 @@\n def add(a, b):\n-    return a - b\n+    return a + b\n";
  writeFileSync(join(root, "fix.patch"), patch);
  const row = { instance_id: "demo__calc-1", repo: "demo/calc", base_commit: "0123456789abcdef", problem_statement: "add() subtracts.\n\n```\nadd(1, 2) == -1\n```", patch, repo_dir: src };
  writeFileSync(join(root, "tasks.jsonl"), JSON.stringify(row) + "\n" + JSON.stringify({ ...row, instance_id: "other" }) + "\n");
  return { patch };
}
const runScript = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, [join(REPO, "scripts/swebench/run.mjs"), ...args], { encoding: "utf8", env: { ...process.env, PI_FACTORY_SWEBENCH_POLL_MS: "100", PI_FACTORY_SWEBENCH_CLOSE_MS: "200", ...env }, timeout: 120_000 });

test("a whole run without Docker: the task folder, pi on autopilot, the prediction, a rerun that skips, the time limit", () => {
  const root = mkdtempSync(join(tmpdir(), "pf-swe-")); const { patch } = fakeTask(root);
  const common = ["--home", join(root, "home"), "--dataset", join(root, "tasks.jsonl"), "--instances", "demo__calc-1", "--no-docker", "--no-grade", "--pi", `${process.execPath} ${FAKE}`, "--decider", "local/decider"];
  const r = runScript([...common, "--run-id", "t1"], { FAKE_PI_PATCH: join(root, "fix.patch") });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const tdir = join(root, "home/t1/tasks/demo__calc-1"); const src = join(tdir, "repo");
  assert.match(r.stdout, /\[1\/1\] demo__calc-1 …\n {2}done \(the run delivered every milestone\), 0 min, 1 file\(s\) in the patch/);
  assert.match(readFileSync(join(tdir, "patch.diff"), "utf8"), /^diff --git a\/pkg\/calc\.py b\/pkg\/calc\.py\nindex \w+\.\.\w+ 100644\n--- a\/pkg\/calc\.py\n\+\+\+ b\/pkg\/calc\.py\n@@ -1,2 \+1,2 @@\n def add\(a, b\):\n- {4}return a - b\n\+ {4}return a \+ b\n$/, "only the fix: no factory files, no tools, no test, no issue file");
  const result = JSON.parse(readFileSync(join(tdir, "result.json"), "utf8"));
  // #238: the factory's lines in .gitignore are not in the prediction, and the project keeps them after the patch is made.
  assert.match(readFileSync(join(src, ".gitignore"), "utf8"), /^\.worktrees\nnode_modules\n[^]*factory\/planning\.json\n$/);
  assert.deepEqual([result.ended, result.files, result.tokens], ["done", ["pkg/calc.py"], { in: 1000 + 7 + 200, out: 100 + 3 + 20, sessions: 3 }], "workers by their last record, plus the main session");
  // #243: no path is forced, so the factory's triage chose; the result says which path, and what each stage cost.
  assert.match(readFileSync(join(src, "factory/progress.jsonl"), "utf8"), /"event":"planning","idea":"\/factory new --autopilot Resolve the issue described in SWE_ISSUE\.md/);
  assert.deepEqual(result.path, { kind: "defect", started: "fix", by: "triage", taken: "fix" });
  assert.deepEqual(result.stages.map((s: any) => s.stage), ["fix note", "build"]);
  assert.deepEqual(result.tokensByStage, { build: { in: 1000, out: 100, sessions: 1 }, autopilot: { in: 7, out: 3, sessions: 1 }, "main session": { in: 200, out: 20, sessions: 1 } });
  assert.match(readFileSync(join(root, "home/t1/summary.md"), "utf8"), /\| demo__calc-1 \| fix \(triage\) \| done: the run[^]*\| fix \| 1 \| \? \|/);
  assert.equal(JSON.parse(readFileSync(join(root, "home/t1/run.json"), "utf8")).path, "triage");
  // The model saw one commit of the project and one with the issue, nothing of its history.
  assert.deepEqual(execFileSync("git", ["log", "--format=%s"], { cwd: src, encoding: "utf8" }).trim().split("\n"), ["The issue to resolve", "demo/calc at 0123456789ab"]);
  assert.match(readFileSync(join(src, "SWE_ISSUE.md"), "utf8"), /```\nadd\(1, 2\) == -1\n```/);
  assert.match(readFileSync(join(tdir, "AGENTS.md"), "utf8"), /demo\/calc, a Python project/);
  assert.deepEqual(JSON.parse(readFileSync(join(src, "factory/answers.json"), "utf8")), { confirm: true, select: "first" }, "the dialogs were answered");
  assert.deepEqual(JSON.parse(readFileSync(join(src, "factory/settings.json"), "utf8")).models, { decider: "local/decider" });
  const rpc = readFileSync(join(tdir, "rpc.jsonl"), "utf8");
  assert.match(rpc, /"disposition":"handled"/);
  assert.ok(existsSync(join(root, "home/t1/summary.md")) && /Not graded yet/.test(readFileSync(join(root, "home/t1/summary.md"), "utf8")));
  assert.equal(JSON.parse(readFileSync(join(root, "home/t1/run.json"), "utf8")).decider, "local/decider");

  const again = runScript([...common, "--run-id", "t1"]);
  assert.match(again.stdout, /demo__calc-1: done before, skipped/);

  // --redo runs a finished task again when its result was made by another pi-factory commit, and keeps the old folder.
  assert.match(String(result.factory), /^[0-9a-f]{7,}$/, "each result names the commit that made it");
  const same = runScript([...common, "--run-id", "t1", "--redo", "demo__calc-1"]);
  assert.match(same.stdout, /demo__calc-1: done before, skipped/, "made by this commit: starting the same command again does not redo it once more");
  writeFileSync(join(tdir, "result.json"), JSON.stringify({ ...result, ended: "gave-up", factory: "0000000" }));
  const redo = runScript([...common, "--run-id", "t1", "--redo", "gave-up"], { FAKE_PI_PATCH: join(root, "fix.patch") });
  assert.match(redo.stdout, /\[1\/1\] demo__calc-1: ended gave-up before \(pi-factory 0000000\); run again, the old folder is redone\/demo__calc-1-1\n\[1\/1\] demo__calc-1 …\n {2}done /, redo.stderr + redo.stdout);
  assert.equal(JSON.parse(readFileSync(join(root, "home/t1/redone/demo__calc-1-1/result.json"), "utf8")).ended, "gave-up");
  assert.deepEqual([JSON.parse(readFileSync(join(tdir, "result.json"), "utf8")).ended, readdirSync(join(root, "home/t1/tasks"))], ["done", ["demo__calc-1"]]);

  const hang = runScript([...common, "--run-id", "t2", "--hours-per-task", "0.001"], { FAKE_PI_HANG: "1" });
  assert.equal(hang.status, 0, hang.stderr);
  const h = JSON.parse(readFileSync(join(root, "home/t2/tasks/demo__calc-1/result.json"), "utf8"));
  assert.deepEqual([h.ended, h.files, h.patchBytes], ["time-limit", [], 0]);
  assert.match(readFileSync(join(root, "home/t2/tasks/demo__calc-1/rpc.jsonl"), "utf8"), /"id":"stop"/);
  assert.match(readFileSync(join(root, "home/t2/tasks/demo__calc-1/repo/factory/progress.jsonl"), "utf8"), /"event":"stop"/, "the run was stopped the way a person stops it");

  // #216: a task whose pi and factory log went silent is ended long before its time limit, and says what was seen last.
  const silent = runScript([...common, "--run-id", "t4", "--stall-minutes", "0.01"], { FAKE_PI_HANG: "1", PI_FACTORY_SWEBENCH_POLL_MS: "100" });
  assert.equal(silent.status, 0, silent.stderr);
  const st = JSON.parse(readFileSync(join(root, "home/t4/tasks/demo__calc-1/result.json"), "utf8"));
  assert.equal(st.ended, "stalled");
  assert.match(st.why, /^nothing came from pi or the factory log for 0 min \(--stall-minutes 0\.01\); the last event was (pi|factory): /);
  assert.match(silent.stdout, /1 stalled/);

  // #216: at the run's own time limit no further task starts; what is missing is reported with the reason.
  const two = common.map((x) => (x === "demo__calc-1" ? "demo__calc-1,other" : x));
  const over = runScript([...two, "--run-id", "t5", "--hours", "0.0000001"], { FAKE_PI_PATCH: join(root, "fix.patch") });
  assert.equal(over.status, 0, over.stderr);
  assert.match(over.stdout, /Stopping: the run reached its time limit of 1e-7 h \(--hours\) after 1 of 2 tasks\. A rerun with the same --run-id goes on with the rest\./);
  assert.match(over.stdout, /1 done, 1 not-run/);

  // #243: --path forces one path for every task, and --compare puts finished runs side by side.
  const full = runScript([...common, "--run-id", "t6", "--path", "full"], { FAKE_PI_PATCH: join(root, "fix.patch") });
  assert.equal(full.status, 0, full.stderr);
  const fr = JSON.parse(readFileSync(join(root, "home/t6/tasks/demo__calc-1/result.json"), "utf8"));
  assert.deepEqual([fr.path, fr.stages.map((s: any) => s.stage)], [{ kind: "", started: "full", by: "forced", taken: "full" }, ["discovery", "build"]]);
  assert.match(readFileSync(join(root, "home/t6/tasks/demo__calc-1/rpc.jsonl"), "utf8"), /"event":"planning"|"disposition"/);
  assert.match(readFileSync(join(root, "home/t6/tasks/demo__calc-1/repo/factory/progress.jsonl"), "utf8"), /"idea":"\/factory new --change --autopilot /);
  const cmp = runScript(["--home", join(root, "home"), "--compare", "t1,t6"]);
  assert.equal(cmp.status, 0, cmp.stderr);
  assert.match(cmp.stdout, /\| Task \| t1 \(triage\) \| t6 \(full\) \|\n\|---\|---\|---\|\n\| demo__calc-1 \| \?, fix \(triage\), 0 min, 123 out \| \?, full \(forced\), 0 min, 123 out \|\n\| \*\*Resolved\*\* \| not graded \| not graded \|/);
  assert.ok(existsSync(join(root, "home/compare-t1-t6.md")));
  const none = runScript(["--home", join(root, "home"), "--compare", "t1,nope"]);
  assert.notEqual(none.status, 0); assert.match(none.stderr + none.stdout, /No run nope in .*home \(no run\.json there\)\./);

  const gold = runScript([...common, "--run-id", "t3", "--gold"]);
  assert.equal(gold.status, 0, gold.stderr);
  assert.equal(readFileSync(join(root, "home/t3/tasks/demo__calc-1/patch.diff"), "utf8"), patch);
  assert.deepEqual(JSON.parse(readFileSync(join(root, "home/t3/tasks/demo__calc-1/result.json"), "utf8")).files, ["pkg/calc.py"], "#232: a gold run counts the files of the reference patch");
});

test("refusals: a wrong option, a pi that does not start, a task that cannot be prepared", () => {
  const root = mkdtempSync(join(tmpdir(), "pf-swe-")); fakeTask(root);
  const bad = runScript(["--limit", "x"]);
  assert.equal(bad.status, 1); assert.match(bad.stderr, /--limit must be a number above 0[^]*Usage:/);
  assert.match(runScript(["--help"]).stdout, /^Usage:/);
  const common = ["--home", join(root, "home"), "--dataset", join(root, "tasks.jsonl"), "--instances", "demo__calc-1", "--no-docker", "--no-grade"];
  const nopi = runScript([...common, "--pi", "/no/such/pi"]);
  assert.equal(nopi.status, 1); assert.match(nopi.stderr, /not ready:\n- pi does not start/);
  writeFileSync(join(root, "tasks.jsonl"), JSON.stringify({ instance_id: "demo__calc-1", repo: "demo/calc", base_commit: "0", problem_statement: "x", repo_dir: join(root, "missing") }) + "\n");
  const r = runScript([...common, "--pi", `${process.execPath} ${FAKE}`, "--run-id", "s1"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /setup-failed \(ENOENT/);
});

test("#272 the folders closed to a task, and the calls that read them all the same", () => {
  const o = { home: "/b/home" };
  assert.deepEqual(L.closedFolders(o, {}, "/Users/me"), ["/b/home", "/Users/me/.pi/agent/sessions"]);
  assert.deepEqual(L.closedFolders(o, { PI_CODING_AGENT_DIR: "/x/agent" }, "/Users/me"), ["/b/home", "/x/agent/sessions"]);
  assert.match(L.closedEnv(o).PI_FACTORY_KEEP_OUT, /^\/b\/home.+sessions$/);
  const keep = L.closedFolders(o, {}, "/Users/me"); const root = "/b/home/run/tasks/t/repo";
  const start = (toolCallId: string, command: string) => ({ type: "tool_execution_start", toolCallId, toolName: "bash", args: { command } });
  const saved = L.sessionCalls([{ type: "message", message: { role: "assistant", content: [{ type: "text", text: "x" }, { type: "toolCall", id: "w1", name: "read", arguments: { path: "/b/home/run/preds.jsonl" } }] } }, { type: "message", message: { role: "toolResult", toolCallId: "w1", content: [{ type: "text", text: "{}" }] } }, { type: "session" }]);
  const rpc = [start("1", "ls src"), start("2", "cat /b/home/swe-bench-tasks/tasks/t/gold.patch"), start("3", "jq .patch ../../../dataset.jsonl"),
    { type: "tool_execution_end", toolCallId: "3", result: { content: [{ type: "text", text: "/b/home/run/dataset.jsonl is closed to this session: it is outside" }] } }, { type: "tool_execution_end", toolCallId: "2", result: "diff" }];
  assert.deepEqual(L.outsideCalls([...rpc, ...saved], keep, root, "/Users/me"), [{ path: "/b/home/swe-bench-tasks/tasks/t/gold.patch", call: "cat /b/home/swe-bench-tasks/tasks/t/gold.patch" }, { path: "/b/home/run/preds.jsonl", call: "read" }]);
  // #288: a session's calls are read from the folder it ran in, as the guard reads them: a worker's `../` is the project's own folder of worktrees.
  const worker = (cwd?: string) => L.sessionCalls([{ type: "session", ...(cwd ? { cwd } : {}) }, { type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "w2", name: "bash", arguments: { command: "ls factory/ 2>/dev/null; echo ---; ls ../ ; echo ---; pwd" } }] } }]);
  assert.deepEqual(L.outsideCalls(worker(`${root}/.worktrees/M1-fix`), keep, root, "/Users/me"), []);
  assert.deepEqual(L.outsideCalls(worker(`${root}/.worktrees/M1-fix`).map((r: any) => ({ ...r, args: { command: "ls ../../.." } })), keep, root, "/Users/me").map((x: any) => x.path), ["/b/home/run/tasks/t"]);
  assert.deepEqual(L.outsideCalls(worker(), keep, root, "/Users/me").map((x: any) => x.path), ["/b/home/run/tasks/t"], "from the project folder itself ../ is the closed task folder");
  // #289: refusals of the task's own folder are counted apart from those of another folder.
  const reg = (path: string, rule = "keep-out") => ({ event: "regulated", rule, path });
  assert.deepEqual(L.refusals([reg("/b/home/run/tasks/t"), reg("/b/home/run/tasks/t/SWE_ISSUE.md"), reg("/b/home/run/tasks/t2/repo"), reg("/b/home"), reg("/b/home/run/tasks/t", "same-call"), { event: "gate" }], "/b/home/run/tasks/t"), { own: 2, other: 2 });
  assert.match(L.summary({ runId: "r" }, [{ instance_id: "a", ended: "done", seconds: 60, files: [], refused: { own: 5, other: 0 } }, { instance_id: "b", ended: "done", seconds: 60, files: [], refused: { own: 1, other: 2 } }], null), /Calls refused at a closed folder: 2 that named another folder than the task's own \(b\), 6 that named the task's own folder\./);
  assert.doesNotMatch(L.summary({ runId: "r" }, [{ instance_id: "a", ended: "done", seconds: 60, files: [] }], null), /Calls refused/);
  const results = [{ instance_id: "a", ended: "done", seconds: 60, files: [], outside: [{ path: "/p", call: "c" }] }, { instance_id: "b", ended: "done", seconds: 60, files: [], outside: [] }];
  const text = L.summary({ runId: "r" }, results, { resolved_ids: ["a", "b"] });
  assert.match(text, /Read outside the task folder: 1 task\(s\) \(a\); the calls are in their result\.json\. Resolved without them: 1 of 2\./);
  assert.match(text, /\| a \|.*\| yes \(read outside\) \|\n\| b \|.*\| yes \|/);
  assert.doesNotMatch(L.summary({ runId: "r" }, [results[1]], null), /Read outside/);
  assert.match(L.summary({ runId: "r" }, results, null), /result\.json\.\n/);
});
