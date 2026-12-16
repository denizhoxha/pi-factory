// The parts of the SWE-bench script (#191) that need no Docker, no model and no network: options, what goes into a
// prediction, the files a task folder gets, reading pi's RPC stream, and the summary. run.mjs does the rest.
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { KEEP_OUT_ENV, KEEP_OUT_MARK, keptOut } from "../../src/core/keepout.ts";

/** The grading harness, pinned: a newer one may grade differently, and runs are compared with each other. */
export const SWEBENCH = "swebench==5.0.2";
/** The dataset of the 50 tasks, on Hugging Face; only its instance ids are read. The tasks themselves come from the task repo. */
export const MINI = "MariusHobbhahn/swe-bench-verified-mini";
export const TASK_REPO = "https://github.com/SWE-bench/swe-bench-tasks";
/** What the summary compares with. Published by others, with other harnesses: a reference point, not the same experiment. */
export const PUBLISHED = [
  "Qwen3.6-35B-A3B: 73.4% on the full SWE-bench Verified (500 tasks), as published by Qwen with their own agent harness.",
  "SWE-bench Verified Mini is a 50-task subset chosen to keep the score distribution of the full set; see the HAL leaderboard for scores on it.",
];

const HELP = `Usage: node scripts/swebench/run.mjs [options]

Runs SWE-bench Verified Mini (or the tasks you name) through the factory on autopilot, grades the patches with the
official harness and prints a summary. Results: ~/.pi-factory/swebench/<run-id>/. A rerun skips finished tasks.

  --model <provider/id>    the model of pi and of the workers (default: pi's own default)
  --path <fix|light|full>  force one path for every task (default: the factory's triage chooses per task)
  --compare <a,b,c>        print one table that compares finished runs (their run ids) task by task, and run nothing
  --decider <provider/id>  the model that answers the factory's questions (default: the workers' model)
  --thinking <level>       how hard the model thinks, in pi's session and in every agent: off, minimal, low, medium, high
                           or xhigh (default: pi's own default)
  --limit <n>              only the first n tasks
  --instances <a,b>        only these instance ids (no Hugging Face needed)
  --redo <a,b>             run these finished tasks of the run again: instance ids, or how a task ended (gave-up, stalled,
                           time-limit, pi-exited, setup-failed). Only a result made by another pi-factory commit is redone,
                           so the same command can be started again; the old task folder is kept under redone/
  --hours-per-task <h>     time limit per task (default 1)
  --stall-minutes <m>      a task whose pi and factory log wrote nothing for this long is ended as stalled (default 15)
  --hours <h>              time limit for the whole run; tasks that did not start are reported, the rest is graded (default 12)
  --run-id <name>          the run's folder name (default: the date and time)
  --grade-only             grade and summarize what is there, run nothing
  --gold                   use the reference patches instead of the factory (checks Docker and grading)
  --no-grade               run the tasks, do not grade
  --build-images           build the task images from the task repo instead of pulling them
  --workers <n>            containers the grading runs at once (default 2)
  --pi <command>           the pi to start (default: pi)
  --home <dir>             where runs, the venv and the task repo live (default: ~/.pi-factory/swebench)
`;

/** pi's levels of thinking (#280). The same list as LEVELS in src/sessions/thinking.ts; a test holds the two together. */
export const THINKING = ["off", "minimal", "low", "medium", "high", "xhigh"];
/** The options, with defaults. Throws with a message for a wrong one; `help` is set for -h. */
export function parseArgs(argv, now = new Date()) {
  const o = { model: "", decider: "", thinking: "", limit: 0, instances: [], hours: 1, stallMinutes: 15, runHours: 12, runId: now.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-"),
    path: "", compare: [], redo: [], gradeOnly: false, gold: false, grade: true, buildImages: false, workers: 2, pi: "pi", home: join(homedir(), ".pi-factory", "swebench"), dataset: "", noDocker: false, help: false };
  const val = (i, name) => { const v = argv[i + 1]; if (v === undefined || v.startsWith("--")) throw new Error(`${name} needs a value`); return v; };
  const num = (v, name) => { const n = Number(v); if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a number above 0, not ${v}`); return n; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") o.help = true;
    else if (a === "--model") o.model = val(i++, a);
    else if (a === "--decider") o.decider = val(i++, a);
    else if (a === "--thinking") { o.thinking = val(i++, a); if (!THINKING.includes(o.thinking)) throw new Error(`--thinking must be one of ${THINKING.join(", ")}, not ${o.thinking}`); }
    else if (a === "--path") { o.path = val(i++, a); if (!PATHS.includes(o.path)) throw new Error(`--path must be one of ${PATHS.join(", ")}, not ${o.path}`); }
    else if (a === "--compare") o.compare = val(i++, a).split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--limit") o.limit = Math.floor(num(val(i++, a), a));
    else if (a === "--instances") o.instances = val(i++, a).split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--redo") o.redo = val(i++, a).split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--hours-per-task") o.hours = num(val(i++, a), a);
    else if (a === "--stall-minutes") o.stallMinutes = num(val(i++, a), a);
    else if (a === "--hours") o.runHours = num(val(i++, a), a);
    else if (a === "--run-id") { o.runId = val(i++, a); if (!/^[\w.-]+$/.test(o.runId)) throw new Error("--run-id may hold only letters, digits, dot, dash and underscore"); }
    else if (a === "--grade-only") o.gradeOnly = true;
    else if (a === "--gold") o.gold = true;
    else if (a === "--no-grade") o.grade = false;
    else if (a === "--build-images") o.buildImages = true;
    else if (a === "--workers") o.workers = Math.floor(num(val(i++, a), a));
    else if (a === "--pi") o.pi = val(i++, a);
    else if (a === "--home") o.home = val(i++, a);
    // For the script's own tests: tasks from a JSONL file, each with a `repo_dir` that stands in for the task's image.
    else if (a === "--dataset") o.dataset = val(i++, a);
    else if (a === "--no-docker") o.noDocker = true;
    else throw new Error(`unknown option ${a}`);
  }
  return o;
}
export const helpText = () => HELP;
/**
 * Whether a finished task is run again (--redo): it is named by its id or by how it ended, and its result was made by
 * another pi-factory commit than the one that runs now (a result that names no commit is an older one). So starting the
 * same command again after a redo does not redo it once more.
 */
export const redoTask = (redo, result, factory) => !!result && (redo.includes(result.instance_id) || redo.includes(result.ended)) && (!result.factory || result.factory !== factory);
/** The factory's paths (#241, #242): a bug fix, a small change, the full plan. */
export const PATHS = ["fix", "light", "full"];

// ---------- time limits (#216): nothing here waits for hours on something that went silent ----------
/** Why a task is ended as stalled, or "": neither pi nor the factory log wrote anything for the limit. */
export function stallWhy(lastSign, now, minutes, lastEvent = "") {
  if (!(minutes > 0) || now - lastSign < minutes * 60_000) return "";
  return `nothing came from pi or the factory log for ${Math.round((now - lastSign) / 60_000)} min (--stall-minutes ${minutes})${lastEvent ? `; the last event was ${lastEvent}` : ""}`;
}
/** Whether the whole run is at its limit, so no further task starts. */
export const runOver = (started, now, hours) => hours > 0 && now - started >= hours * 3_600_000;
/** How long the grader may take, in ms: 15 minutes per task and half an hour on top. */
export const gradeLimitMs = (tasks) => (tasks * 15 + 30) * 60_000;

/** A test file: the grader applies its own tests over them, so a change to one would only get in its way. */
export function isTestFile(path) {
  const parts = path.split("/"); const base = parts.at(-1);
  return parts.slice(0, -1).some((p) => p === "tests" || p === "test" || p === "testing") || /^test_.*\.py$/.test(base) || /_tests?\.py$/.test(base) || base === "conftest.py";
}
/**
 * The folders of the factory's own papers (#263), the same list as FACTORY_PAPERS in src/project/brownfield.ts (a test
 * holds the two equal): its records, the approach notes, the checks of a bundle.
 */
export const FACTORY_PAPERS = ["factory", "approach", "tools"];
/**
 * Whether a changed file belongs in the prediction. Left out: what the factory and this script add (factory/, worktrees,
 * scratch, the issue file, files in approach/ and tools/ that were not in the project), caches, and test files.
 */
export function keepInPatch(path, baseFiles) {
  if (/^(factory|\.worktrees|scratch|node_modules|\.venv|\.cache)\//.test(path) || path === "SWE_ISSUE.md") return false;
  // A file the project had itself in approach/ or tools/ is the project's, and a change to it is part of the fix.
  if (!baseFiles.has(path) && (FACTORY_PAPERS.some((d) => path.startsWith(`${d}/`)) || path === "AGENTS.md")) return false;
  if (/(^|\/)__pycache__\//.test(path) || /\.py[co]$/.test(path)) return false;
  return !isTestFile(path);
}

/** The files a patch changes, from its `diff --git a/… b/…` lines (the new name of each). */
export const patchFiles = (patch) => [...new Set([...String(patch || "").matchAll(/^diff --git a\/.+? b\/(.+)$/gm)].map((m) => m[1]))];
/**
 * A line the factory adds to a project's .gitignore (#238): its folders (src/run/git.ts, IGNORE) and its own files under
 * factory/. Not the model's fix, so not part of a prediction.
 */
export const isFactoryIgnore = (line) => /^(?:\.worktrees|node_modules|\.venv|\.tools|scratch|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|factory\/\S+)$/.test(line.trim());
/**
 * .gitignore as the prediction has it (#238): the lines the factory added since `base` are dropped, everything else stays
 * as it is now. Equal to `base` when the factory's lines were the only change.
 */
export function withoutFactoryIgnore(base, now) {
  // One of the factory's lines stays as often as the project had it itself.
  const had = new Map(); for (const l of String(base).split("\n")) had.set(l, (had.get(l) || 0) + 1);
  const kept = String(now).split("\n").filter((l) => { if (!isFactoryIgnore(l)) return true; const n = had.get(l) || 0; had.set(l, n - 1); return n > 0; }).join("\n");
  // The factory ends the file with a line break before its own lines; a base without one gets its ending back.
  return kept.replace(/\n+$/, "") === String(base).replace(/\n+$/, "") ? String(base) : kept;
}

/**
 * What the task's own eval script sets up before it runs the tests (#235): the commands that make the locale, and the
 * environment it exports (LANG, LC_ALL, …). The shims give the model's test runs the same, so the suite is not red here
 * for a reason the grader does not have. Only plain values are taken; PATH and what the script computes are left alone.
 */
export function evalEnvironment(evalScript) {
  const setup = []; const env = {};
  for (const raw of String(evalScript || "").split("\n")) {
    const line = raw.trim();
    if (/^sed -i\b.*\/etc\/locale\.gen\b/.test(line) || /^locale-gen\b/.test(line)) setup.push(line);
    const m = /^export ([A-Za-z_]\w*)=(["']?)([\w.:@/+-]*)\2$/.exec(line);
    if (m && m[1] !== "PATH") env[m[1]] = m[3];
  }
  return { setup, env };
}

/** The file with the issue, the only text from the task the model sees. */
export const issueText = (row) => `# The issue to resolve (${row.repo})\n\n${String(row.problem_statement).trim()}\n`;
/** The idea the factory plans from. The issue is in a file: a command line keeps no line breaks, and code in an issue needs them. */
export const IDEA = "Resolve the issue described in SWE_ISSUE.md: change the project's code so the problem it reports is fixed, and keep everything else working as it does today.";
/**
 * The command that starts a task (#243). Without --path the factory's triage reads the issue and chooses the path, as it
 * does for a person; with it every task takes that path, so the same tasks can be run on each path and compared.
 */
export const startCommand = (o) => `/factory new ${o.path === "full" ? "--change " : o.path ? `--${o.path} ` : ""}--autopilot ${IDEA}`;

/** How tests are run in this project, for AGENTS.md. */
export function testHint(row) {
  if (row.repo === "django/django") return "Run Django's tests with `python tests/runtests.py <module>`, for example `python tests/runtests.py auth_tests.test_validators` (no settings needed).";
  if (row.repo === "sphinx-doc/sphinx") return "Run tests with `python -m pytest -q tests/<file>.py`, for example `python -m pytest -q tests/test_build.py`.";
  return "Run tests with `python -m pytest -q <file>`.";
}
/**
 * What the factory's planning documents say about this project's commands (#233, #234, #239): the whole suite of a large
 * project takes longer than a task has, the environment is fixed, and Django's runner takes dotted modules, not paths.
 */
export function planningHint(row) {
  const django = row.repo === "django/django";
  return [
    `In factory/DISCOVERY.md, the \`test\` command is the test modules near the issue (${django ? "`python tests/runtests.py <module> <module>`" : "`python -m pytest -q tests/<file>.py tests/<file>.py`"}), never the whole suite: the whole suite takes longer than this task has. Say under \`## Test suite\` that it is a part.`,
    "In factory/plan.json, `baseline` has `run` only, never `full`: the test modules of DISCOVERY.md are the whole check here, and the plan check refuses a `full` that is another command (#256).",
    `On the fix path, the note's \`## Nearby tests\` command is those test modules too (${django ? "`python tests/runtests.py <module>`" : "`python -m pytest -q tests/<file>.py`"}), and the new test is listed in factory/tests.json as below.`,
    "The `install`, `build` and `lint` lines are `none` (the word, without backticks): the environment is fixed and nothing is to install or build.",
    django
      ? 'In factory/tests.json, Django\'s runner takes dotted modules: `"run": "python tests/runtests.py {module}"` with `"moduleRoot": "tests"`. Put new tests in a new folder under tests/ and list its `__init__.py` (and a `models.py`, if the tests need one) under `"support"`. Gates name tests the same way: `python tests/runtests.py <folder>.<file>`. Never change tests/runtests.py.'
      : 'In factory/tests.json: `"run": "python -m pytest -q {file}"`. List a `conftest.py` or `__init__.py` the tests need under `"support"`.',
  ];
}
/** AGENTS.md beside the project (pi reads it from the parent folders too): the project's Python and how to test. */
export function agentsText(row, docker) {
  return `# Working in this project

This is ${row.repo}, a Python project. Everything here is about the project folder: the folder you start in, with the project's \`.git\`. This file lies one folder above it; that folder and everything else outside the project is closed to you, and nothing you need is there. ${docker
    ? "`python`, `python3`, `pip` and `pytest` run inside the project's prepared environment (a Docker container with every dependency installed), in the same folder you call them from. Use them as usual."
    : "`python` runs with this machine's Python."}

- ${testHint(row)}
- Do not install, upgrade or remove packages: the environment is fixed.
- The issue is in SWE_ISSUE.md in the project folder (\`./SWE_ISSUE.md\` from where you start), and \`factory/\` is in the project folder too. Fix the issue in the library's code; tests you add are for your own checking.
${planningHint(row).map((l) => `- ${l}`).join("\n")}
`;
}
/** Django's test runner in a task: this many processes, not one per CPU (#256). */
export const TEST_PROCESSES = 2;
/** How many test processes the python shims of a task set, 0 for none: only Django's runner starts one per CPU by itself. */
export const testProcesses = (row) => (row.repo === "django/django" ? TEST_PROCESSES : 0);
const GIB = 1024 ** 3;
/** Docker Desktop set to 4 GB reports a little less (the VM's kernel takes its share), so the bar is 3.5 GiB. */
export const MIN_DOCKER_BYTES = 3.5 * GIB;
/** What Docker's other containers keep when a task runs (a model gateway, the grader's bookkeeping). */
export const RESERVED_BYTES = 1 * GIB;
/**
 * Why Docker has too little memory for a task, or "" (#256). `total` is `docker info --format '{{.MemTotal}}'` in bytes;
 * a value that is not a number (an old Docker) is not judged.
 */
export function dockerMemoryFault(total) {
  const n = Number(total);
  if (!Number.isFinite(n) || n <= 0 || n >= MIN_DOCKER_BYTES) return "";
  return `Docker has ${(n / GIB).toFixed(2)} GiB of memory; a task needs it set to 4 GB or more (Docker Desktop: Settings > Resources > Memory, then Apply & restart). With less, one test run can take all of it and stop every other container.`;
}
/**
 * The memory limit of a task's container, as `docker run` arguments (#256): what Docker has minus the reserve, so a test run
 * that grows without end is ended inside its own container and cannot take the VM with it. [] when the total is unknown.
 */
export function taskMemoryArgs(total) {
  const n = Number(total);
  if (!Number.isFinite(n) || n <= 0) return [];
  const mb = Math.floor(Math.max(n - RESERVED_BYTES, n / 2) / 1024 / 1024);
  return ["--memory", `${mb}m`, "--memory-swap", `${mb}m`];
}
/** A command shim that runs a Python tool inside the task's container, in the same folder, with the worktree's code first. */
export function shimText(container, tool, env = {}, processes = 0) {
  // The environment of the task's own eval script (#235: the UTF-8 locale), so a test run here sees what the grader's does.
  const extra = Object.entries(env).map(([k, v]) => ` -e ${k}='${String(v).replace(/'/g, "")}'`).join("");
  return `#!/bin/sh
# Written by scripts/swebench/run.mjs: ${tool} runs in the task's environment (container ${container}), in this folder.
top=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
${processes > 0 ? `# #256: Django's runner starts one process per CPU; ${processes} keep a test run from taking the whole Docker VM.
case " $* " in *runtests.py*) case " $* " in *" --parallel"*) ;; *) set -- "$@" --parallel=${processes} ;; esac ;; esac
` : ""}exec docker exec -i -w "$PWD" -e PYTHONPATH="$top" -e PYTHONDONTWRITEBYTECODE=1${extra} ${container} bash -c 'source /opt/miniconda3/bin/activate testbed && exec "$@"' ${tool} ${tool} "$@"
`;
}

/** Splits pi's RPC output into records on LF only (a JSON string may hold U+2028, which readline would split on). */
export function lineSplitter(onRecord) {
  let buf = "";
  return (chunk) => {
    buf += chunk; let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, ""); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      try { onRecord(JSON.parse(line)); } catch { onRecord({ type: "unparsed", line: line.slice(0, 500) }); }
    }
  };
}
/** The answer to a dialog pi shows (autopilot should leave none): yes to a confirmation, the first option, nothing typed. */
export function uiAnswer(req) {
  if (req.method === "confirm") return { type: "extension_ui_response", id: req.id, confirmed: true };
  if (req.method === "select") return Array.isArray(req.options) && req.options.length ? { type: "extension_ui_response", id: req.id, value: req.options[0] } : { type: "extension_ui_response", id: req.id, cancelled: true };
  if (req.method === "input" || req.method === "editor") return { type: "extension_ui_response", id: req.id, cancelled: true };
  return null;   // notify, setStatus and the like expect no answer
}

/** How the factory's run ended, from its log: done, gave up, or turned off; null while it goes on. */
export function endOf(events) {
  for (const e of events) {
    if (e.event === "autopilot-done") return { ended: "done", why: e.why || "" };
    if (e.event === "autopilot-gave-up") return { ended: "gave-up", why: e.why || "" };
    if (e.event === "autopilot-off") return { ended: "off", why: e.why || "" };
  }
  return null;
}
/**
 * The session records of a task (factory/agents.jsonl, last record per session), in two groups (#266): the sessions the
 * factory started (workers, reviewers, the decider), and the factory's own records of pi's main session (`role: "main"`:
 * its planning, its share of each milestone). The main session is one session, and the RPC stream counts all of it.
 */
function sessionsOf(recs, main) {
  const last = new Map(); for (const r of recs) if (r && r.id) last.set(r.id, r);
  const num = (r) => ({ in: Number(r.tokensIn) || 0, out: Number(r.tokensOut) || 0 });
  const started = [...last.values()].filter((r) => r.role !== "main"); const parts = [...last.values()].filter((r) => r.role === "main");
  const known = parts.reduce((s, r) => ({ in: s.in + num(r).in, out: s.out + num(r).out }), { in: 0, out: 0 });
  // The stream is the whole main session; where it counted less than the records (a run without a stream), the records count.
  const whole = { in: Math.max(Number(main?.in) || 0, known.in), out: Math.max(Number(main?.out) || 0, known.out) };
  return { started, parts, known, whole, num, any: parts.length > 0 || whole.in > 0 || whole.out > 0 };
}
/**
 * Tokens of the workers, reviewers and the decider (factory/agents.jsonl, last record per session) and of the main
 * session. The main session is counted once (#266): `main` is what the RPC stream counted for it, and the factory's own
 * records of it (`role: "main"`) are parts of the same tokens, not added on top. It is one session.
 */
export function tokensOf(recs, main = { in: 0, out: 0 }) {
  const s = sessionsOf(recs, main);
  let tin = s.whole.in, tout = s.whole.out; for (const r of s.started) { tin += s.num(r).in; tout += s.num(r).out; }
  return { in: tin, out: tout, sessions: s.started.length + (s.any ? 1 : 0) };
}
/** What the RPC stream of a task (rpc.jsonl) counted for the main session: the usage of every answer of the model. */
export function mainTokens(records) {
  const main = { in: 0, out: 0 };
  for (const r of records) if (r?.type === "message_end" && r.message?.role === "assistant" && r.message.usage) { main.in += Number(r.message.usage.input) || 0; main.out += Number(r.message.usage.output) || 0; }
  return main;
}
/**
 * Code search in a task, from the factory's log and the main session's stream: whether Semble was on for the session that
 * planned and for the run's workers, why not, and how often the main session called it. A setup that fails must be seen here:
 * the factory goes on without search, so a run can lose it in every task and nothing else would say so.
 */
export function searchOf(events, rpc = []) {
  const all = events.filter((e) => e?.event === "code-search"); const of = (planning) => all.filter((e) => (e.for === "planning") === planning).at(-1);
  const plan = of(true); const run = of(false); const off = [plan, run].find((e) => e && e.on === false);
  const calls = rpc.filter((r) => r?.type === "tool_execution_start" && String(r.toolName || "").startsWith("mcp__factory_semble__")).length;
  return { planning: plan ? plan.on === true : null, run: run ? run.on === true : null, ...(off?.why ? { why: String(off.why).slice(0, 200) } : {}), calls };
}
/**
 * The folders a task's sessions must not read (#272): the script's home (the task repo with the reference patches and the
 * grading tests, every run's dataset, predictions and other tasks) and pi's transcripts of earlier runs. The task's own
 * project lies inside the home and stays open (src/core/keepout.ts).
 */
/** The environment that closes them for pi and every session it starts. */
export const closedEnv = (o) => ({ [KEEP_OUT_ENV]: closedFolders(o).join(delimiter) });
export const closedFolders = (o, env = process.env, home = homedir()) => [resolve(o.home), join(env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent"), "sessions")];
/** The tool calls of a saved pi session (a worker's, a reviewer's), in the form of the main session's stream. */
export const sessionCalls = (entries) => { const cwd = entries.find((e) => e?.type === "session" && typeof e.cwd === "string")?.cwd;   // the folder the session ran in, from the file's first line
  return entries.flatMap((e) => { const m = e?.message || {};
    if (m.role === "toolResult") return [{ type: "tool_execution_end", toolCallId: m.toolCallId, result: m.content }];
    return (Array.isArray(m.content) ? m.content : []).filter((c) => c?.type === "toolCall").map((c) => ({ type: "tool_execution_start", toolCallId: c.id, toolName: c.name, args: c.arguments, ...(cwd ? { cwd } : {}) })); }); };
/**
 * The calls the factory refused at a closed folder (#289), from its log: how many named the task's own folder (a session
 * that looked beside its project) and how many another folder (another task, the references, pi's transcripts).
 */
export function refusals(events, taskDir) {
  const at = events.filter((e) => e?.event === "regulated" && e.rule === "keep-out").map((e) => String(e.path || ""));
  const own = at.filter((p) => p === taskDir || p.startsWith(`${taskDir}/`)).length;
  return { own, other: at.length - own };
}
/**
 * The tool calls of a task that named a closed path and were not refused: what the task may have seen that it should not.
 * With the folders closed the factory refuses such a call, so this stays empty; a result from before, or a call the check
 * of the text missed and a later one shows, is found here. `records`: the stream's records, of every session.
 */
export function outsideCalls(records, keepOut, root, home = homedir()) {
  const refused = new Set(records.filter((r) => r?.type === "tool_execution_end" && r.toolCallId && JSON.stringify(r.result ?? "").includes(KEEP_OUT_MARK)).map((r) => r.toolCallId));
  return records.filter((r) => r?.type === "tool_execution_start" && !refused.has(r.toolCallId)).flatMap((r) => {
    // As the guard reads it (#288): from the folder the session ran in (a worker's worktree), with the project open.
    const path = keptOut({ toolName: String(r.toolName), input: r.args }, keepOut, [r.cwd || root, root], home);
    return path ? [{ path, call: String(r.args?.command || r.toolName).slice(0, 200) }] : [];
  });
}
/**
 * A result with its tokens counted again from the task's files (#266), for results made while the main session was
 * counted twice. Unchanged when the result has no tokens by stage (gold, a failed setup) or the files hold nothing.
 */
export function recount(result, recs, rpc) {
  if (!result?.tokensByStage || (!recs.length && !rpc.length)) return result;
  const main = mainTokens(rpc);
  return { ...result, tokens: tokensOf(recs, main), tokensByStage: stageTokens(recs, main) };
}
/**
 * The path a task took (#243), from the factory's log: the kind of request triage read, the path that started and who
 * chose it (triage, or `--path`), and the path it ended on (a task that outgrew the fix or the light path goes up to full).
 */
export function pathOf(events) {
  const triage = events.find((e) => e.event === "triage"); const first = events.find((e) => e.event === "path"); const planning = events.find((e) => e.event === "planning");
  const started = first?.path || (planning ? (planning.path === "fix" ? "fix" : planning.stage === "light" ? "light" : "full") : "");
  const left = events.filter((e) => e.event === "path-left");
  return { kind: triage?.kind || first?.kind || "", started, by: first?.by === "triage" ? "triage" : started ? "forced" : "", taken: left.length ? String(left.at(-1).to || "full") : started,
    ...(left.length ? { left: left.map((e) => `${e.from}: ${String(e.why || "").slice(0, 200)}`) } : {}) };
}
/**
 * Minutes per stage (#243), by the clock of the factory's log: each planning stage from its start to the next stage or
 * the run, the build from a run's start to its stop. Stages come in the order they were first entered; a stage entered
 * twice (a plan reopened, a second run) adds up.
 */
export function stageMinutes(events) {
  const ms = new Map(); let open = null;
  const close = (at) => { if (open && at >= open.at) ms.set(open.name, (ms.get(open.name) || 0) + at - open.at); open = null; };
  for (const e of events) {
    const at = Date.parse(e.at || e.t || ""); if (!Number.isFinite(at)) continue;
    const name = e.event === "planning" ? (e.path === "fix" ? "fix note" : e.stage === "light" ? "light plan" : String(e.stage || "planning")) : e.event === "run" ? "build" : "";
    if (name) { close(at); open = { name, at }; if (!ms.has(name)) ms.set(name, 0); }
    else if (e.event === "stop" || /^autopilot-(done|gave-up|off)$/.test(e.event)) close(at);
  }
  return [...ms].map(([stage, v]) => ({ stage, minutes: Math.round(v / 6000) / 10 }));
}
/** The key of the main session's tokens that no record of the factory places in a stage. */
export const MAIN_REST = "main session";
/**
 * Tokens per stage (#243): the session records by the stage each names (last record per session). The main session's
 * tokens go to the stages its own records name (planning, build), and what the RPC stream counted beyond them (#266)
 * to "main session", which also carries the one session the main session is. So the stages add up to `tokensOf`, in
 * tokens and in sessions.
 */
export function stageTokens(recs, main = { in: 0, out: 0 }) {
  const s = sessionsOf(recs, main);
  const by = {}; const add = (k, i, o, n) => { by[k] ||= { in: 0, out: 0, sessions: 0 }; by[k].in += i; by[k].out += o; by[k].sessions += n; };
  for (const r of s.started) add(String(r.stage || r.role || "other"), s.num(r).in, s.num(r).out, 1);
  for (const r of s.parts) add(String(r.stage || "other"), s.num(r).in, s.num(r).out, 0);
  if (s.any) add(MAIN_REST, s.whole.in - s.known.in, s.whole.out - s.known.out, 1);
  return by;
}
export const readJsonlText = (text) => String(text || "").split("\n").filter((l) => l.trim()).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });

/** One line of the predictions file, as the grader reads it. */
export const predLine = (id, model, patch) => JSON.stringify({ instance_id: id, model_name_or_path: model, model_patch: patch }) + "\n";
export const modelName = (o) => (o.gold ? "gold" : `pi-factory_${(o.model || "default").replace(/[^\w.-]+/g, "_")}`);

/** The instance ids in a datasets-server answer (`/rows?dataset=…`). */
export const idsFromRows = (json) => (Array.isArray(json?.rows) ? json.rows.map((r) => r?.row?.instance_id).filter((x) => typeof x === "string") : []);

const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
/** A task's path in a table cell: "fix (triage)", "full (forced)", "fix, then full". */
export const pathText = (p) => (!p?.started ? "" : p.taken !== p.started ? `${p.started}, then ${p.taken}` : `${p.taken} (${p.by})`);
/**
 * One table that compares runs of the same tasks (#243), one run per column: for each task whether it was resolved, its
 * minutes and its tokens out; then the totals. `runs`: [{ id, label, results, report }], report null when not graded.
 */
export function compareText(runs) {
  const ids = [...new Set(runs.flatMap((r) => r.results.map((x) => x.instance_id)))];
  const cell = (run, id) => { const x = run.results.find((r) => r.instance_id === id); if (!x) return "not run";
    const ok = run.report ? ((run.report.resolved_ids || []).includes(id) ? "yes" : "no") : "?";
    return `${ok}, ${pathText(x.path) || x.ended}, ${((x.seconds || 0) / 60).toFixed(0)} min, ${(x.tokens?.out || 0).toLocaleString("en")} out`; };
  const lines = ["# SWE-bench runs compared", "", "Each cell: resolved, the path, minutes, tokens out.", "", `| Task | ${runs.map((r) => r.label).join(" | ")} |`, `|---|${runs.map(() => "---").join("|")}|`];
  for (const id of ids) lines.push(`| ${id} | ${runs.map((r) => cell(r, id)).join(" | ")} |`);
  const sum = (run, f) => run.results.reduce((s, x) => s + f(x), 0);
  lines.push(`| **Resolved** | ${runs.map((r) => (r.report ? `${(r.report.resolved_ids || []).filter((id) => r.results.some((x) => x.instance_id === id)).length} of ${r.results.length}` : "not graded")).join(" | ")} |`,
    `| **Minutes** | ${runs.map((r) => (sum(r, (x) => x.seconds || 0) / 60).toFixed(0)).join(" | ")} |`,
    `| **Tokens in / out** | ${runs.map((r) => `${sum(r, (x) => x.tokens?.in || 0).toLocaleString("en")} / ${sum(r, (x) => x.tokens?.out || 0).toLocaleString("en")}`).join(" | ")} |`, "");
  return lines.join("\n");
}
/** The summary: score, how each task went, and what it is compared with. `report` is the grader's JSON, or null. */
export function summary(o, results, report) {
  const resolved = new Set(report?.resolved_ids || []);
  const total = results.length;
  const mins = (s) => (s / 60).toFixed(0);
  const lines = [`# SWE-bench run ${o.runId}`, "",
    `Model: ${o.gold ? "the reference patches (gold)" : o.model || "pi's default"}${o.decider ? `, decisions by ${o.decider}` : ""}${o.thinking ? `, thinking ${o.thinking}` : ""}. Tasks: ${total}.`, ""];
  if (report) lines.push(`**Resolved: ${resolved.size} of ${total} (${total ? ((100 * resolved.size) / total).toFixed(1) : "0.0"}%).** Graded by ${SWEBENCH}; every task counts, an empty patch as unresolved.`, "");
  else lines.push("Not graded yet: run again with --grade-only.", "");
  // Code search per task: a run where it failed to start in every task must not look like a run that had it.
  const searched = results.filter((r) => r.search); const withSearch = searched.filter((r) => r.search.planning || r.search.run);
  if (searched.length) {
    const whys = [...new Set(searched.filter((r) => !(r.search.planning || r.search.run) && r.search.why).map((r) => r.search.why))];
    lines.push(`Code search (Semble): on in ${withSearch.length} of ${searched.length} tasks, ${searched.reduce((n, r) => n + (r.search.calls || 0), 0)} calls by the planning sessions.${whys.length ? ` Off because: ${whys.slice(0, 3).join("; ")}.` : ""}`, "");
  }
  // #272: a task that read outside its folder may have seen the answer; its result is shown, and the score is given without it too.
  const sum = (k) => results.reduce((n, r) => n + (r.refused?.[k] || 0), 0); const reached = results.filter((r) => r.refused?.other);
  if (sum("own") || sum("other")) lines.push(`Calls refused at a closed folder: ${sum("other")} that named another folder than the task's own${reached.length ? ` (${reached.map((r) => r.instance_id).join(", ")})` : ""}, ${sum("own")} that named the task's own folder.`, "");
  const out = results.filter((r) => r.outside?.length);
  if (out.length) lines.push(`Read outside the task folder: ${out.length} task(s) (${out.map((r) => r.instance_id).join(", ")}); the calls are in their result.json.${report ? ` Resolved without them: ${[...resolved].filter((id) => !out.some((r) => r.instance_id === id)).length} of ${total}.` : ""}`, "");
  lines.push("| Task | Path | Run ended | Minutes | Tokens in / out | Files in patch | Resolved |", "|---|---|---|---|---|---|---|");
  for (const r of results) lines.push(`| ${r.instance_id} | ${pathText(r.path)} | ${r.ended}${r.why ? `: ${String(r.why).replace(/\|/g, "/").slice(0, 80)}` : ""} | ${mins(r.seconds || 0)} | ${(r.tokens?.in || 0).toLocaleString("en")} / ${(r.tokens?.out || 0).toLocaleString("en")} | ${r.files?.length || 0} | ${report ? (resolved.has(r.instance_id) ? "yes" : "no") : "-"}${r.outside?.length ? " (read outside)" : ""} |`);
  // By the path each task ended on (#243): what each path delivered, and at what cost.
  const paths = [...new Set(results.map((r) => r.path?.taken).filter(Boolean))].sort((a, b) => PATHS.indexOf(a) - PATHS.indexOf(b));
  if (paths.length) {
    lines.push("", "| Path | Tasks | Resolved | Minutes per task | Tokens in / out per task |", "|---|---|---|---|---|");
    for (const p of paths) { const rs = results.filter((r) => r.path?.taken === p); lines.push(`| ${p} | ${rs.length} | ${report ? rs.filter((r) => resolved.has(r.instance_id)).length : "?"} | ${avg(rs.map((r) => (r.seconds || 0) / 60)).toFixed(0)} | ${Math.round(avg(rs.map((r) => r.tokens?.in || 0))).toLocaleString("en")} / ${Math.round(avg(rs.map((r) => r.tokens?.out || 0))).toLocaleString("en")} |`); }
  }
  const ends = {}; for (const r of results) ends[r.ended] = (ends[r.ended] || 0) + 1;
  lines.push("", `Runs: ${Object.entries(ends).map(([k, n]) => `${n} ${k}`).join(", ") || "none"}. Time: ${mins(results.reduce((s, r) => s + (r.seconds || 0), 0))} minutes.`, "", "Compare with:", ...PUBLISHED.map((p) => `- ${p}`), "");
  return lines.join("\n");
}
