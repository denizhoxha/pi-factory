/**
 * Brownfield mode: a change to a project that already exists (issue #4). Pure code, no model calls.
 *
 * - inspectRepo: is this folder an existing project (git root with commits and files of its own), and what is uncommitted.
 * - Discovery: the planning stage before the interview. Its check reads factory/DISCOVERY.md and runs the commands it names.
 * - A change contract (## Change, ## Must not change with K1., K2. …) and tests in the project's own folder and runner (factory/tests.json).
 * - The plan of a change: a baseline (the existing suite), allow rules for installing from the lock file, and no new dependency unless the contract says so.
 * - factory/CHANGE.md: a summary fit for a pull request, written from facts at the end of a run.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { headsOf, partsOf } from "../core/regulator.ts";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import type { Limits } from "../flow/flow.ts";

export type Exec = (cmd: string, cwd: string, timeoutMs: number) => Promise<{ code: number; out: string }>;
export type Mode = "new" | "change";
export const DISCOVERY = "factory/DISCOVERY.md";
export const DISCOVERY_RESULT = "factory/discovery.json";
export const TESTS = "factory/tests.json";
export const CHANGE = "factory/CHANGE.md";

const read = (root: string, p: string) => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : "");
const json = (root: string, p: string): any => { try { return JSON.parse(read(root, p)); } catch { return null; } };
export const section = (md: string, heading: string): string | null => {
  const lines = md.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^##\\s+${heading}\\s*$`, "i").test(l));
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
};
const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
const tailOf = (s: string, n: number) => s.trim().split("\n").slice(-n).join("\n");
/**
 * The line of a test run's output that says the test file itself cannot be read by the language: Python's or JavaScript's own
 * syntax error at the start of a line (pytest puts "E" before it), or "". An error of the project whose name only ends that way
 * (TemplateSyntaxError), or the word inside a message, is not one (#271).
 */
export const brokenTest = (out: string): string => (/^(?:E\s+|\s*)((?:SyntaxError|IndentationError|TabError):.*)$/m.exec(out)?.[1] || "").trim().slice(0, 200);

/** The planning mode of a project: the plan's when there is one, otherwise what planning started with. */
export function projectMode(root: string): Mode {
  const m = json(root, "factory/plan.json")?.mode ?? json(root, "factory/planning.json")?.mode;
  return m === "change" ? "change" : "new";
}

/**
 * The factory never changes the code it is running from (issue #7): true when `self` (the running extension's file)
 * is inside the project folder `root`. Building pi-factory with pi-factory needs two copies: an installed tool and a separate clone.
 */
export function holdsSelf(root: string, self: string): boolean {
  const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
  const r = real(root).replace(/\/+$/, ""); const f = real(self);
  return f === r || f.startsWith(r + "/");
}
export const SELF_REFUSAL = "factory: this folder holds the pi-factory that is running. The factory never changes the code it runs from: install a released copy as the tool and plan the change in a separate clone (see CONTRIBUTING.md, Building pi-factory with pi-factory)";

// ---------- the repository ----------
/** Paths from `git status --porcelain`: a rename counts as its new name, quoted names are unquoted. */
export function porcelainPaths(out: string): string[] {
  return out.split("\n").filter((l) => l.length > 3).map((l) => {
    const p = l.slice(3).split(" -> ").pop()!;
    return p.startsWith('"') ? JSON.parse(p) : p;
  });
}
export type Repo = { git: boolean; top: boolean; commits: boolean; existing: boolean; branch: string; tracked: string[]; dirty: string[]; reason: string };
/**
 * What the folder is. An existing project is the root of a git repository with commits that tracks files outside factory/.
 * `dirty` lists what is uncommitted outside factory/ (the harness's own folder). Untracked files in the factory's working
 * folders (scratch/, .venv ...) and what a test run leaves behind are nobody's uncommitted work (#274).
 */
export async function inspectRepo(root: string, exec: Exec): Promise<Repo> {
  const none: Repo = { git: false, top: false, commits: false, existing: false, branch: "", tracked: [], dirty: [], reason: "not a git repository" };
  const top = await exec("git rev-parse --show-toplevel", root, 30_000);
  if (top.code !== 0) return none;
  const isTop = realpathSync(top.out.trim()) === realpathSync(root);
  if (!isTop) return { ...none, git: true, reason: `a subfolder of the git repository at ${top.out.trim()}: open the factory at the repository root to change it` };
  const branch = (await exec("git branch --show-current", root, 30_000)).out.trim();
  const commits = (await exec("git rev-parse --verify -q HEAD", root, 30_000)).code === 0;
  const tracked = commits ? (await exec("git ls-files", root, 60_000)).out.split("\n").filter((f) => f && !f.startsWith("factory/")) : [];
  const dirty = porcelainPaths((await exec("git status --porcelain=v1 -uall", root, 60_000)).out).filter((f) => !f.startsWith("factory/") && !(leftover(f) && !tracked.includes(f)));
  const existing = commits && tracked.length > 0;
  const reason = existing ? `a git repository on ${branch || "a detached HEAD"} with ${tracked.length} tracked file${tracked.length === 1 ? "" : "s"}` : commits ? "a git repository with no files of its own yet" : "a git repository without commits";
  return { git: true, top: true, commits, existing, branch, tracked, dirty, reason };
}
/** Uncommitted files that are not the factory's own: these would be swept into the factory's first commit. */
export function strangers(dirty: string[], approved: string[]): string[] {
  const covered = (f: string) => f === ".gitignore" || isCache(f) || f.startsWith("factory/") || approved.some((p) => matchesPattern(f, p));
  return dirty.filter((f) => !covered(f));
}
/** What a test run leaves behind (Python's byte code, the caches of pytest, mypy and ruff): nobody's work, and git ignores it in a project the factory builds. */
export const CACHES = ["__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache"];
export const isCache = (f: string) => f.split("/").slice(0, -1).some((d) => CACHES.includes(d)) || /\.py[co]$/.test(f);
/** Folders the factory and its tools make in a project, outside factory/: git ignores them (run/git.ts), and they are nobody's uncommitted work. */
export const FACTORY_FOLDERS = [".worktrees", "node_modules", ".venv", ".tools", "scratch"];
const leftover = (f: string) => isCache(f) || FACTORY_FOLDERS.includes(f.split("/")[0]);
/**
 * Folders where the factory keeps its own papers in a project (#263): its records, the approach notes, the checks a bundle
 * brings. What is in them is not the product: no bug is planted there, and a delivery that is only the product (the
 * benchmark's patch, scripts/swebench/lib.mjs, which holds the same list) leaves out what the factory put there.
 */
export const FACTORY_PAPERS = ["factory", "approach", "tools"];
/** Whether a path lies in one of the factory's paper folders. */
export const isFactoryPaper = (f: string) => FACTORY_PAPERS.some((d) => f.startsWith(`${d}/`));
/**
 * What planning left in the project that is neither a test nor the factory's (#239). A change starts on a clean tree, so every
 * uncommitted file outside factory/ was written while planning. Planning writes the tests (factory/tests.json: the test files
 * and their support files) and what the plan approves (tools/); it never changes the project's code. A file it changed is
 * restored, a file it made is listed or deleted: otherwise the run would refuse to start, after all the planning.
 * Nothing is found outside a git repository.
 * `own`: paths and `dir/**` patterns that are planning's to write.
 */
export async function planningStrays(root: string, exec: Exec, own: string[]): Promise<string[]> {
  // Once a run has started the project is on the factory's own branch, where uncommitted work is the factory's (a rework).
  if ((await exec("git branch --show-current", root, 30_000)).out.trim().startsWith("factory/")) return [];
  const r = await exec("git status --porcelain=v1 -uall", root, 60_000);
  if (r.code !== 0) return [];
  const mine = [...own, ...FACTORY_FOLDERS.flatMap((d) => [d, `${d}/**`])];
  const p: string[] = [];
  for (const line of r.out.split("\n").filter((l) => l.length > 3)) {
    const f = porcelainPaths(line)[0];
    if (f === ".gitignore" || f.startsWith("factory/") || isCache(f) || mine.some((o) => matchesPattern(f, o))) continue;
    p.push(line.startsWith("??")
      ? `${f} was made during planning and is listed nowhere, so the run could not start. If the tests cannot run without it (a package's __init__.py, a conftest.py, a fixture), list it under "support" in ${TESTS}; otherwise delete it`
      : `${f} is a file of the project and was changed during planning. Planning never changes the project's code: restore it (\`git checkout -- ${q(f)}\`). What has to change in it is a step of the plan; when a test cannot run without the change, ask the human`);
  }
  return p.length > 12 ? [...p.slice(0, 12), `and ${p.length - 12} more files that planning left in the project`] : p;
}
export const matchesPattern = (p: string, pattern: string) => (pattern.endsWith("/**") ? p === pattern.slice(0, -3) || p.startsWith(pattern.slice(0, -2)) : p === pattern);

const MANIFESTS = ["package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "tsconfig.json", "pyproject.toml", "requirements.txt", "requirements-dev.txt", "setup.py", "setup.cfg", "Pipfile", "poetry.lock", "uv.lock", "tox.ini", "pytest.ini",
  "go.mod", "Cargo.toml", "pom.xml", "build.gradle", "build.gradle.kts", "Gemfile", "composer.json", "mix.exs", "Makefile", "Justfile", "Taskfile.yml", "Dockerfile", "docker-compose.yml", ".gitlab-ci.yml", ".eslintrc.json", "eslint.config.js", ".prettierrc", "ruff.toml", ".flake8"];
/** A short, bounded picture of the repository for the Discovery prompt, made by code from the tracked files. */
export function repoSummary(files: string[]): string {
  const count = (key: (f: string) => string) => { const m = new Map<string, number>(); for (const f of files) m.set(key(f), (m.get(key(f)) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)); };
  const dirs = count((f) => (f.includes("/") ? f.split("/")[0] + "/" : "(top level)")).slice(0, 15);
  const exts = count((f) => { const n = f.split("/").pop()!; return n.includes(".") ? "." + n.split(".").pop() : "(none)"; }).slice(0, 10);
  const found = files.filter((f) => MANIFESTS.includes(f) || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f) || /^\.circleci\//.test(f));
  return [`${files.length} tracked files.`,
    `Folders: ${dirs.map(([d, n]) => `${d} ${n}`).join(", ")}`,
    `Extensions: ${exts.map(([e, n]) => `${e} ${n}`).join(", ")}`,
    `Manifests and CI files: ${found.length ? found.slice(0, 30).join(", ") : "none found"}`].join("\n");
}

// ---------- Discovery ----------
export const COMMAND_KEYS = ["install", "build", "test", "lint"] as const;
export type Commands = Record<(typeof COMMAND_KEYS)[number], string>;
/** "No command", as a model writes it: the bare word, or the word as the whole content of the backticks (#234). */
const NO_COMMAND = /^(?:none|nothing|n\/?a|[-–—]+)$/i;
/**
 * `- install: \`npm ci\`` lines under ## Commands. "none" is a valid answer and comes back as "": the bare word (also with
 * a reason after it), and `none`, `n/a` or `-` in backticks (#234), which is never a command to run. Missing keys are absent.
 */
export function discoveryCommands(md: string): Partial<Commands> {
  const out: Partial<Commands> = {};
  for (const line of (section(md, "Commands") || "").split("\n")) {
    const m = /^\s*[-*]?\s*\**(install|build|test|lint)\**\s*:\s*(.*)$/i.exec(line); if (!m) continue;
    const v = m[2].trim(); const code = /`([^`]+)`/.exec(v);
    const none = /^(?:none|nothing)\b|^n\/a\b|^[-–—]+$/i.test(v) || (!!code && NO_COMMAND.test(code[1].trim()));
    out[m[1].toLowerCase() as keyof Commands] = none ? "" : code ? code[1].trim() : v;
  }
  return out;
}
/**
 * A command whose exit code is masked can never fail (#129): `node "$f" || true` in a loop, `npm test; echo done`. As a test
 * command it makes the baseline green whatever the suite does. Returns the part that hides the exit code, or "".
 * Two shapes: `|| <something that always succeeds>` anywhere, and such a command as the last one (of the line, or of the
 * loop or group the line ends with), after `;` or a line break. `|| exit 1` and `&& echo ok` hide nothing.
 */
export function maskedExit(cmd: string): string {
  const ALWAYS = String.raw`(?:true|:|exit\s+0|(?:echo|printf)\b[^;&|\n]*)`; const END = String.raw`\s*;?\s*(?:(?:done|fi|[})])\s*;?\s*)*$`;
  const or = new RegExp(String.raw`\|\|\s*${ALWAYS}(?=\s*(?:$|[;)}\n]))`).exec(cmd);
  if (or) return or[0].trim();
  const last = new RegExp(String.raw`[;\n]\s*(${ALWAYS})(?=${END})`).exec(cmd);
  return last ? `; ${last[1].trim()}` : "";
}
/** What to tell pi about a command that cannot fail. */
export const maskedFault = (what: string, cmd: string, mask: string) =>
  `${what} \`${cmd}\` can never fail: \`${mask}\` hides its exit code, so a red result would look green. Write it so that it exits with the result of what it runs (in a loop over files: \`… || exit 1\`), or ask the human how the project runs it`;
const LIMITS: Record<string, number> = { install: 15 * 60_000, build: 15 * 60_000, test: 30 * 60_000 };
type Ran = { cmd: string; code: number; ms: number; tail: string; failures?: string[] };
/**
 * The lines of a test run that name what failed (#236), as the common runners print them: `FAIL: test_x (mod.Class)` and
 * `ERROR: …` (unittest, Django), `FAILED tests/x.py::test_y` (pytest), `not ok 3 - name` (TAP, node), `--- FAIL: TestX` (Go),
 * `✕ name` (Jest, Vitest). The last lines of a run are often only teardown, so these say why it is red.
 */
const FAILING = /^\s*(?:(?:FAIL|FAILED|ERROR|ERRORED)(?::|\s+\S)|not ok\b|--- FAIL\b|[✗✕×]\s)/;
export const failureLines = (out: string, n = 15): string[] => [...new Set(out.split("\n").filter((l) => FAILING.test(l)).map((l) => l.trim().slice(0, 200)))].slice(0, n);
const NOT_A_NAME = new Set(["fail", "failed", "error", "errored", "not", "test", "tests", "with", "from", "that", "this", "exit", "code"]);
/** The names in failure lines a person would use for a test: words of four characters or more, with the dots, slashes and colons of a test id. */
export const failureNames = (lines: string[]): string[] => [...new Set(lines.flatMap((l) => l.match(/[A-Za-z_][\w.:/-]*\w/g) || []).filter((w) => w.length >= 4 && !NOT_A_NAME.has(w.toLowerCase())))];
/**
 * Why "## Known failures" does not account for a red suite (#236), or "". It must name at least one test that failed in the run,
 * as the output wrote it; a sentence such as "None reported" names none. When the output held no line the harness can read as
 * a failure, any text that does not start with "none" counts.
 */
export function knownFailuresFault(known: string | null, failures: string[] | undefined): string {
  if (!known || /^\W*(?:none|nothing|n\/a|no\s+known)\b/i.test(known)) return "it names no failure";
  const names = failureNames(failures || []);
  return !names.length || names.some((n) => known.includes(n)) ? "" : "it names none of the tests that failed in this run";
}
/**
 * Problems that block leaving Discovery. The commands Discovery names are run by code (install, build, then test),
 * and their result is recorded in factory/discovery.json. A result is reused while the commands stay the same.
 */
/** The sections of factory/DISCOVERY.md: what its check asks for, and what its example shows (#246). */
export const DISCOVERY_HEADS = ["Stack", "Commands", "Test suite", "Layout", "Conventions", "Change areas"] as const;
export async function checkDiscovery(root: string, exec: Exec, now = Date.now): Promise<string[]> {
  const md = read(root, DISCOVERY);
  if (!md) return [`${DISCOVERY} does not exist yet`];
  const p: string[] = [];
  for (const h of DISCOVERY_HEADS) if (section(md, h) === null) p.push(`DISCOVERY.md has no "## ${h}" section`);
  const cmds = discoveryCommands(md);
  for (const k of COMMAND_KEYS) if (cmds[k] === undefined) p.push(`DISCOVERY.md "## Commands" has no "${k}:" line (write \`the command\`, or none)`);
  if (cmds.test === "") p.push("DISCOVERY.md names no test command. A change needs the existing suite as its baseline: find how the tests run, or ask the human");
  for (const k of ["install", "build", "test"] as const) { const mask = maskedExit(cmds[k] || ""); if (mask) p.push(maskedFault(`The ${k} command`, cmds[k]!, mask)); }
  if (p.length) return p;
  const key = COMMAND_KEYS.map((k) => cmds[k]).join("\n");
  const prev = json(root, DISCOVERY_RESULT);
  const results: Record<string, Ran> = prev?.key === key ? prev.results : {};
  for (const k of ["install", "build", "test"] as const) {
    const cmd = cmds[k]!; if (!cmd || results[k]) continue;
    const t = now(); const r = await exec(cmd, root, LIMITS[k]);
    results[k] = { cmd, code: r.code, ms: now() - t, tail: tailOf(r.out, 20), ...(r.code !== 0 ? { failures: failureLines(r.out) } : {}) };
    writeFileSync(join(root, DISCOVERY_RESULT), JSON.stringify({ key, at: new Date(now()).toISOString(), results }, null, 1) + "\n");
    if (r.code !== 0 && k !== "test") break;   // nothing after a failed install or build can tell anything
  }
  for (const k of ["install", "build"] as const) if (results[k] && results[k].code !== 0) p.push(`The ${k} command \`${results[k].cmd}\` failed (exit ${results[k].code}): ${results[k].tail.split("\n").slice(-2).join(" ").slice(0, 200)}`);
  if (p.length) return p;
  const known = section(md, "Known failures");
  const unnamed = results.test.code !== 0 ? knownFailuresFault(known, results.test.failures) : "";
  if (unnamed) {
    const seen = results.test.failures || [];
    p.push(`The existing suite is red now (\`${results.test.cmd}\`, exit ${results.test.code})${known ? `, and "## Known failures" does not account for it: ${unnamed}` : ""}. Ask the human which failures are known and list each under "## Known failures" by the name of its test, as the run printed it; the baseline must leave them out.${seen.length ? ` Failing now: ${seen.slice(0, 8).join(" | ").slice(0, 600)}` : ""}`);
  }
  return p;
}

/**
 * The project's own commands, for pi's session on autopilot (#245): what Discovery found (also as written, so `npm ci` is
 * allowed where Discovery names it), the runner of factory/tests.json, and the runner of the tests in factory/acceptance/.
 * python and python3 count as one command.
 */
export function ownCommands(root: string): { heads: string[]; parts: string[] } {
  // #253: on the fix path there is no Discovery; the command under the note's "## Nearby tests" is the project's own too.
  const nearby = inTicks((section(read(root, "factory/CONTRACT.md"), "Nearby tests") || ""))[0];
  const found = [...Object.values(discoveryCommands(read(root, DISCOVERY))).filter((c): c is string => !!c), ...(nearby ? [nearby] : [])];
  const t = readTests(root); const runner = t?.run ? [t.run.split("{file}").join("x").split("{module}").join("x")] : [];
  let own: string[] = []; try { own = readdirSync(join(root, "factory/acceptance")); } catch { /* a change has no such folder */ }
  const heads = new Set([...headsOf([...found, ...runner]), ...(own.some((f) => /\.[cm]?js$/.test(f)) ? ["node"] : []), ...(own.some((f) => f.endsWith(".py")) ? ["python3"] : [])]);
  if (heads.has("python") || heads.has("python3")) { heads.add("python"); heads.add("python3"); }
  return { heads: [...heads].sort(), parts: found.flatMap(partsOf) };
}

// ---------- the contract and the tests of a change ----------
export const keepIds = (contract: string) => [...new Set([...(section(contract, "Must not change") || "").matchAll(/^\s*(?:[-*]\s*)?\**(K\d+)\b/gm)].map((m) => m[1]))];
/** What a change contract has beyond the requirements: ## Change and ## Must not change, numbered K1., K2. … */
export function changeContractFaults(contract: string): string[] {
  const p: string[] = [];
  if (!(section(contract, "Change") || "")) p.push('CONTRACT.md has no "## Change" section: what is added or different');
  if (section(contract, "Must not change") === null) p.push('CONTRACT.md has no "## Must not change" section: behaviour that has to stay as it is, numbered K1., K2. …');
  const ids = keepIds(contract);
  if (section(contract, "Must not change") !== null && !ids.length && !/^\W*none\W*$/i.test(section(contract, "Must not change")!)) p.push('"## Must not change" has no numbered items (K1., K2. …); write "none" if nothing has to be kept');
  ids.forEach((id, i) => { if (id !== `K${i + 1}`) p.push(`Must-not-change numbering jumps at ${id} (expected K${i + 1})`); });
  return p;
}
/**
 * factory/tests.json. `support` (#239): files the tests cannot run without and that are not tests themselves (a package's
 * `__init__.py`, a `conftest.py`, a fixture, the models of a Django test app). They are approved, locked and committed with
 * the tests, and never run. `moduleRoot`: the folder dotted module names start under, for a runner that takes `{module}`.
 */
export type TestsSpec = { run: string; acceptance: string[]; characterisation: string[]; support: string[]; moduleRoot: string };
/** factory/tests.json, or null when it is missing or not an object. */
export function readTests(root: string): TestsSpec | null {
  const t = json(root, TESTS);
  if (!t || typeof t !== "object") return null;
  const list = (x: any) => (Array.isArray(x) ? x.filter((f) => typeof f === "string") : []);
  return { run: typeof t.run === "string" ? t.run : "", acceptance: list(t.acceptance), characterisation: list(t.characterisation), support: list(t.support), moduleRoot: typeof t.moduleRoot === "string" ? t.moduleRoot.replace(/^\.\/|\/+$/g, "") : "" };
}
export const changeTestFiles = (root: string): string[] => { const t = readTests(root); return t ? [...t.acceptance, ...t.characterisation] : []; };
/** The support files of the tests (#239): part of the tests for approval, locks and commits, never run as tests. */
export const changeSupportFiles = (root: string): string[] => readTests(root)?.support || [];
/**
 * A test file as the dotted module some runners want instead of a path (#239: Django's `runtests.py`, `python -m unittest`):
 * `tests/app/test_x.py` is `tests.app.test_x`, and `app.test_x` under the module root `tests`.
 */
export function moduleOf(file: string, moduleRoot = ""): string {
  const rel = moduleRoot && file.startsWith(`${moduleRoot}/`) ? file.slice(moduleRoot.length + 1) : file;
  return rel.replace(/\.[^./]+$/, "").split("/").filter(Boolean).join(".");
}
/** Whether a runner says where the test goes: `{file}` (its path) or `{module}` (its dotted module). */
export const takesTest = (run: string) => run.includes("{file}") || run.includes("{module}");
/** The runner with one test put in, as `{file}` and `{module}`; `as` gives the text for each (quoted by default). */
export const fillRun = (spec: Pick<TestsSpec, "run" | "moduleRoot">, file: string, quote: (s: string) => string = q) =>
  spec.run.split("{file}").join(quote(file)).split("{module}").join(quote(moduleOf(file, spec.moduleRoot)));
export const runTest = (spec: TestsSpec, file: string) => fillRun(spec, file);
/**
 * Tests of a change: listed in factory/tests.json, run by the project's own runner. Every requirement has an acceptance test that
 * fails now; every K has a characterisation test that passes now, on the unchanged code.
 */
export async function checkChangeTests(root: string, requirements: string[], exec: Exec): Promise<string[]> {
  const t = readTests(root);
  if (!t) return [`${TESTS} does not exist yet (or is not valid JSON): { "run": "<command with {file}>", "acceptance": [...], "characterisation": [...] }`];
  const p: string[] = [];
  if (!takesTest(t.run)) p.push(`${TESTS} "run" must contain {file}, where the harness puts one test file ({module} where the runner wants its dotted module, e.g. tests.test_x, instead of its path)`);
  if (!t.acceptance.length) p.push(`${TESTS} lists no acceptance test files`);
  for (const f of [...t.acceptance, ...t.characterisation, ...t.support]) if (!existsSync(join(root, f))) p.push(`${f} is listed in ${TESTS} but does not exist`);
  for (const f of t.support) if (t.acceptance.includes(f) || t.characterisation.includes(f)) p.push(`${f} is listed in ${TESTS} as a test and under "support": a support file is not run as a test`);
  const keeps = keepIds(read(root, "factory/CONTRACT.md"));
  if (keeps.length && !t.characterisation.length) p.push(`The contract has ${keeps.length} must-not-change item${keeps.length === 1 ? "" : "s"}, but ${TESTS} lists no characterisation tests`);
  if (p.length) return p;
  const text = (files: string[]) => files.map((f) => read(root, f)).join("\n");
  for (const id of requirements) if (!text(t.acceptance).includes(`[${id}]`)) p.push(`${id} has no acceptance test (put [${id}] in a test name)`);
  for (const id of keeps) if (!text(t.characterisation).includes(`[${id}]`)) p.push(`${id} has no characterisation test (put [${id}] in a test name)`);
  for (const f of t.characterisation) {
    const r = await exec(runTest(t, f), root, 600_000);
    if (r.code !== 0) p.push(`${f} fails on the unchanged code, so it does not describe today's behaviour: ${tailOf(r.out, 2).slice(0, 200)}`);
  }
  for (const f of t.acceptance) {
    const r = await exec(runTest(t, f), root, 600_000);
    if (r.code === 0) p.push(`${f} passes although nothing is changed yet, so it tests nothing new`);
  }
  return p;
}

// ---------- the plan of a change ----------
/** Commands that add a dependency. An allow rule that matches any of them lets a new dependency in. */
const ADDS = ["npm install left-pad", "npm i left-pad", "npm add left-pad", "yarn add left-pad", "pnpm add left-pad", "bun add left-pad", "pip install requests", "pip3 install requests",
  "poetry add requests", "uv add requests", "uv pip install requests", "cargo add serde", "go get example.com/x", "gem install rake", "bundle add rake", "composer require x/y"];
export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * The whole suite before delivery may only be the test command of Discovery (#256): the one command code has run to its end
 * and timed. Where the whole suite does not fit in a task, Discovery's test command is a part of it (#233), and a planner
 * must not bring the whole suite back as `baseline.full`: nobody measured that command, and it runs with every CPU for up
 * to 30 minutes after the change is already delivered. Returns the fault, or "".
 */
export function wholeSuiteFault(full: unknown, discoveryTest: string | undefined): string {
  const same = (a: string, b: string) => a.trim().replace(/\s+/g, " ") === b.trim().replace(/\s+/g, " ");
  if (typeof full !== "string" || !full.trim() || !discoveryTest || same(full, discoveryTest)) return "";
  return `"baseline.full" \`${full}\` is not the test command of DISCOVERY.md (\`${discoveryTest}\`), the only suite command the harness has run and timed. When the whole suite does not fit in this task, Discovery's test command is the part that counts, and the whole suite must not come back here: leave "full" out, or make it Discovery's test command`;
}
/** Faults of a change plan, on top of validatePlan's. */
export function changePlanFaults(plan: any, root: string, fix = false): string[] {
  const p: string[] = [];
  // A fix has no Discovery (#241): its note names the one command it needs, and the check ran it.
  for (const a of fix ? [TESTS] : [TESTS, DISCOVERY]) if (!(plan.approved || []).includes(a)) p.push(`"approved" must include ${a}`);
  for (const f of changeTestFiles(root)) {
    if (!(plan.approved || []).some((x: string) => matchesPattern(f, x))) p.push(`"approved" must cover the test file ${f}`);
    if (!(plan.locked || []).some((x: string) => matchesPattern(f, x))) p.push(`"locked" must cover the test file ${f}, so the build cannot change it`);
  }
  for (const f of changeSupportFiles(root)) {
    if (!(plan.approved || []).some((x: string) => matchesPattern(f, x))) p.push(`"approved" must cover ${f}, a support file of the tests (${TESTS})`);
    if (!(plan.locked || []).some((x: string) => matchesPattern(f, x))) p.push(`"locked" must cover ${f}, a support file of the tests, so the build cannot change it`);
  }
  if (!plan.baseline || typeof plan.baseline.run !== "string" || !plan.baseline.run.trim()) p.push('plan.json needs "baseline": { "run": "<the existing suite, or the part of it that runs after every milestone>" }');
  else if (plan.baseline.full !== undefined && typeof plan.baseline.full !== "string") p.push('"baseline.full" must be a command (the whole suite, run once before delivery)');
  else for (const k of ["run", "full"] as const) { const mask = maskedExit(plan.baseline[k] || ""); if (mask) p.push(maskedFault(`"baseline.${k}"`, plan.baseline[k], mask)); }
  const whole = wholeSuiteFault(plan.baseline?.full, discoveryCommands(read(root, DISCOVERY)).test); if (whole) p.push(whole);
  const deps = section(read(root, "factory/CONTRACT.md"), "New dependencies");
  const newDeps = deps !== null && !(fix && isNone(deps));   // the note of a fix always has the section, and says "none"
  for (const r of plan.rules || []) {
    if (r.decision !== "allow" || newDeps) continue;
    let re: RegExp; try { re = new RegExp(r.match, "s"); } catch { continue; }
    const hit = ADDS.find((c) => re.test(c));
    if (hit) p.push(`rule "${r.id}" would allow adding a dependency (it matches \`${hit}\`). Allow only installing from the lock file, or name the dependency under "## New dependencies" in the contract`);
  }
  return p;
}
/** The baseline must be green before the build starts. The new acceptance tests are red until the change is built, so it must leave them out. */
export async function baselineFaults(root: string, exec: Exec): Promise<string[]> {
  const cmd = String(json(root, "factory/plan.json")?.baseline?.run || ""); if (!cmd) return [];
  const r = await exec(cmd, root, 1_800_000);
  return r.code === 0 ? [] : [`The baseline \`${cmd}\` is red now (exit ${r.code}), before any change. It must be green: leave out the new acceptance tests and the known failures. ${tailOf(r.out, 3).replace(/\n/g, " ").slice(0, 300)}`.trim()];
}
/**
 * Top-level folders git ignores (#40): a worktree does not have them, so a suite that needs them (.cache, .venv) is red there.
 * The starter proposes them as plan.worktreeLinks; the human approves the plan. node_modules is always linked.
 */
export function ignoredFolders(root: string): string[] {
  const r = spawnSync("git", ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory"], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) return [];
  return r.stdout.split("\n").filter((l) => /^[^/]+\/$/.test(l)).map((l) => l.slice(0, -1)).filter((l) => !["node_modules", "factory", ".worktrees", ".git"].includes(l)).sort();
}
/** Test files git tracks or would track, by the names the common runners use (x.test.js, x.spec.ts, test_x.py, x_test.py, x_test.go), outside factory/. */
const TEST_FILE = /(^|\/)(test_[^/]*\.py|[^/]*_test\.(py|go)|[^/]*\.(test|spec)\.[cm]?[jt]sx?)$/;
export function suiteFiles(root: string): string[] {
  const r = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.split("\n").filter((f) => TEST_FILE.test(f) && !f.startsWith("factory/")).sort() : [];
}
/**
 * The commands `gates` and `failing` for a project whose tests factory/tests.json lists, with its runner: a change (#34),
 * and a new product in a language the harness does not run by itself (#134). {} when the file names no runner or no test.
 */
export function testsCommands(root: string): Record<string, { run: string; description: string }> {
  const t = readTests(root); const files = changeTestFiles(root);
  if (!t?.run || !files.length) return {};
  const one = (f: string) => t.run.split("{file}").join(f).split("{module}").join(f);
  // A runner that wants the dotted module (#239) gets one command per file, written out: a shell loop only has the path.
  const byModule = t.run.includes("{module}");
  const gates = byModule ? files.map((f) => `printf '%s: ' ${q(f)}; ${runTest(t, f)} >/dev/null 2>&1 && echo pass || echo FAIL`).join("; ")
    : `for f in ${files.map(q).join(" ")}; do printf '%s: ' "$f"; ${one('"$f"')} >/dev/null 2>&1 && echo pass || echo FAIL; done`;
  return {
    gates: { run: gates, description: "One line per test file of factory/tests.json: pass or FAIL" },
    failing: { run: `${one("{args}")} 2>&1 | grep -iE 'fail|error|not ok|✗' | head -15`, description: `Only the failing lines of one test file of factory/tests.json, e.g. args "${byModule ? moduleOf(files[0], t.moduleRoot) : files[0]}"` },
  };
}
/** The command `test-file`: one test with the project's runner, named the way the runner wants it. */
const testFileCommand = (run: string) => (run.includes("{module}")
  ? { run: run.split("{file}").join("{args}").split("{module}").join("{args}"), description: "Run one test module with the project's runner, by its dotted name, e.g. args \"app.tests.test_x\"" }
  : { run: run.split("{file}").join("{args}"), description: "Run one test file with the project's runner, e.g. args \"tests/test_x.py\"" });
/** The starter part of a change plan, from what Discovery found and the tests the human accepted. */
export function changeStarter(root: string): Record<string, any> {
  const cmds = discoveryCommands(read(root, DISCOVERY)); const t = readTests(root);
  const commands: Record<string, { run: string; description: string }> = {};
  if (cmds.install) commands.install = { run: cmds.install, description: "Install the dependencies the lock file names" };
  if (cmds.build) commands.build = { run: cmds.build, description: "Build the project" };
  if (cmds.test) commands.test = { run: cmds.test, description: "The project's existing test suite" };
  if (cmds.lint) commands["project-lint"] = { run: cmds.lint, description: "The project's own linters" };
  if (t?.run) commands["test-file"] = testFileCommand(t.run);
  const files = changeTestFiles(root); const support = changeSupportFiles(root);
  // #34: a change has no factory/acceptance/. Its gates and failing commands run the files tests.json lists, with its runner.
  Object.assign(commands, testsCommands(root));
  const links = ignoredFolders(root);
  // #36: the suite minus the new acceptance tests (red until the change is built), made by code when the runner takes one file.
  const rest = t?.run.includes("{file}") && !t.run.includes("{module}") ? suiteFiles(root).filter((f) => !t.acceptance.includes(f)) : [];
  const baseline = rest.length && cmds.test
    ? { run: `for f in ${rest.map(q).join(" ")}; do ${t!.run.split("{file}").join('"$f"')} || exit 1; done`, full: cmds.test }
    : { run: cmds.test || "" };
  return {
    mode: "change", commands, ...(links.length ? { worktreeLinks: links } : {}),
    approved: [TESTS, DISCOVERY, ...files, ...support], locked: [...files, ...support],
    baseline,
    rules: cmds.install ? [{ id: "install-locked", match: `^${escapeRe(cmds.install)}\\s*$`, decision: "allow", reason: "Installs what the lock file already names." }] : [],
  };
}

// ---------- Discovery is read-only ----------
const WRITES = /(\btee\b|\btouch\b|\bsed\s+-[a-z]*i|\bperl\s+-[a-z]*i|\brm\b|\bmv\b|\bcp\b|\btruncate\b|\bchmod\b|\bln\b|\bmkdir\b|\bgit\s+(add|commit|checkout|switch|stash|reset|clean|rm|mv|merge|rebase|apply|restore)\b)/;
const REDIRECT = /(?:^|[^0-9&>])>{1,2}\s*([^\s;|&>]+)/g;
const scratch = (t: string) => t.startsWith("factory/") || t.startsWith("/tmp/") || t === "/dev/null";
/** Why a tool call is refused during Discovery, or "". Discovery reads the project; it writes only under factory/. */
export function discoveryBlock(tool: string, input: any, rel: (p: string) => string): string {
  const why = "Discovery is read-only: read the project and write only factory/DISCOVERY.md. The harness runs the commands you name.";
  if ((tool === "write" || tool === "edit") && input?.path) return rel(input.path).startsWith("factory/") ? "" : why;
  if (tool !== "bash" || typeof input?.command !== "string") return "";
  const cmd: string = input.command;
  if ([...cmd.matchAll(REDIRECT)].some((m) => !scratch(rel(m[1]).startsWith("..") ? m[1] : rel(m[1])))) return why;
  if (WRITES.test(cmd) && !/\bfactory\//.test(cmd)) return why;
  return "";
}

// ---------- the fix path (#241): a failing test that reproduces the bug, a short technical note, one step ----------
/**
 * The sections of the technical note of a fix (factory/CONTRACT.md on the fix path). It stands in for the contract and the
 * plan: code reads the files, the command for the tests nearby and the two ways out of the path from it, and writes the plan.
 */
export const FIX_HEADS = ["Bug", "Cause", "Files", "Must not change", "Nearby tests", "New dependencies", "Open decisions"] as const;
/**
 * The same note for a light change to an existing project (#278): what changes and its numbered requirements in place of
 * the bug and its cause, and the same sections after them. Which one a path writes follows from its kind (`NoteKind`).
 */
export const CHANGE_HEADS = ["Change", "Requirements", ...FIX_HEADS.slice(2)] as const;
export type NoteKind = "fix" | "light";
const NOTE: Record<NoteKind, { heads: readonly string[]; a: string; first: readonly string[] }> = {
  fix: { heads: FIX_HEADS, a: "a fix", first: ["Bug", "Cause"] },
  light: { heads: CHANGE_HEADS, a: "a light change", first: ["Change", "Requirements"] },
};
/** At most this many files in one step of a plan code writes from a note: what one worker holds in view. */
const STEP_FILES = 4;
/** A limit a flow does not set is no limit. The fix path's own are in flows/fix/flow.json (#269). */
const most = (n: number | undefined) => n ?? Infinity;
export type FixNote = { bug: string; cause: string; /** A light change: what changes, and the numbers of its requirements (R1, R2 …). */ change: string; requirements: string[]; files: string[]; keep: string; nearby: string; deps: string; open: string; /** Existing tests that assert the bug (#254): the fix changes them too. */ asserts: string[] };
/** The optional section of the note for existing tests that assert today's wrong behaviour (#254), and how many a fix may name. */
export const FIX_ASSERTS = "Tests that assert the bug";
const isNone = (text: string) => /^\W*(?:none|no|nothing|n\/a)\b[^\n]*$/i.test(text.trim());
const inTicks = (text: string) => [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim()).filter(Boolean);
const LIST_MARK = /^\s*(?:[-*+]|\d+[.)])\s+/;
/**
 * The files a section of the note names (#253): one per line, at the start of the line (after a list mark), in backticks
 * or, on a list line, bare before a colon. Code in backticks inside the prose is not a file. A name counts when it has
 * the shape of a path: no spaces or code characters, and a folder or a file extension (or, with `root`, it exists there).
 */
export function pathsIn(text: string, root = ""): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const listed = LIST_MARK.test(line); const rest = line.replace(LIST_MARK, "").trimStart();
    const m = /^`([^`\n]+)`/.exec(rest); const bare = listed ? (/^(\S+)/.exec(rest)?.[1] || "").replace(/[:,;.]+$/, "") : "";
    const name = (m ? m[1].trim() : bare).replace(/^\.\//, "");
    if (!/^\/?[\w.@+-]+(?:\/[\w.@+-]+)*$/.test(name)) continue;
    // A bare word needs more to be a file than a name in backticks does ("e.g." on a list line is not one).
    if (name.includes("/") || (m ? /\.[a-z][a-z0-9]{0,5}$/ : /\.[a-z][a-z0-9]{1,5}$/).test(name) || (!!root && existsSync(join(root, name)))) out.push(name);
  }
  return [...new Set(out)];
}
export function readFixNote(md: string, root = ""): FixNote {
  const s = (h: string) => (section(md, h) || "").trim();
  return { bug: s("Bug"), cause: s("Cause"), change: s("Change"), requirements: [...new Set([...s("Requirements").matchAll(/^\s*(?:[-*]\s+)?\**(R\d+)\b/gm)].map((m) => m[1]))], files: pathsIn(s("Files"), root), keep: s("Must not change"), nearby: inTicks(s("Nearby tests"))[0] || "", deps: s("New dependencies"), open: s("Open decisions"),
    asserts: isNone(s(FIX_ASSERTS)) ? [] : pathsIn(s(FIX_ASSERTS), root) };
}
/**
 * Why a task is more than its path (#241, #278), as a fact code can route on: `kind` says what was too much and `count`
 * how much, so the next path up can be asked whether it takes that (`takes`, decide.ts). `text` is for the person and the log.
 */
export type Leave = { kind: "files" | "assert-tests" | "dependency" | "decision" | "red" | "design"; count?: number; text: string };
const DEP_FILES = /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|requirements[^/]*\.txt|pyproject\.toml|setup\.(py|cfg)|Pipfile(\.lock)?|poetry\.lock|go\.(mod|sum)|pom\.xml|build\.gradle(\.kts)?|Cargo\.(toml|lock)|Gemfile(\.lock)?)$/;
/**
 * Why the task of a note leaves its path, or null: the note names more files than the path takes, a new dependency, or a
 * design decision that is not settled. Read from the note by code; a model's opinion of the size is not asked.
 */
export function noteLeaves(note: FixNote, limits: Limits = {}, kind: NoteKind = "fix"): Leave | null {
  const a = NOTE[kind].a;
  // The reason names what was counted (#253), so a wrong count shows in the log.
  if (note.files.length > most(limits.files)) return { kind: "files", count: note.files.length, text: `the note names ${note.files.length} files to change (${note.files.join(", ")}), and ${a} changes at most ${limits.files}` };
  if (note.asserts.length > most(limits.assertTests)) return { kind: "assert-tests", count: note.asserts.length, text: `the note names ${note.asserts.length} existing test files that assert the bug (${note.asserts.join(", ")}), and ${a} changes at most ${limits.assertTests}` };
  // A file that declares dependencies is a new or changed dependency, whatever the note says under "New dependencies".
  const manifest = note.files.find((f) => DEP_FILES.test(f));
  if (manifest) return { kind: "dependency", text: `it changes ${manifest}, a file that declares the project's dependencies` };
  if (note.deps && !isNone(note.deps)) return { kind: "dependency", text: `it needs a new dependency (${note.deps.split("\n")[0].slice(0, 120)})` };
  if (note.open && !isNone(note.open)) return { kind: "decision", text: `a design decision is not settled (${note.open.split("\n")[0].replace(/^[-*\s]+/, "").slice(0, 120)})` };
  return null;
}
/**
 * What the fix path tells the model about running the project's tests. Discovery is skipped (#241): an earlier
 * factory/DISCOVERY.md is used when there is one, else the project's own notes for agents and contributors are named.
 */
export function fixHowTo(root: string): string {
  const cmds = discoveryCommands(read(root, DISCOVERY));
  if (cmds.test) return `an earlier Discovery found it (${DISCOVERY}): the suite runs with \`${cmds.test}\`. Read its "## Test suite" for how to run one file.`;
  const notes = ["AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "CONTRIBUTING.rst", "README.md", "README.rst"].filter((f) => existsSync(join(root, f)));
  return notes.length ? `read ${notes.slice(0, 3).join(", ")} for it; where they do not say, look at one existing test file near the bug and at the manifest (package.json, pyproject.toml, tox.ini, Makefile).`
    : "nothing here says it, so look at one existing test file near the bug and at the manifest (package.json, pyproject.toml, tox.ini, Makefile). Read at most ten files for this.";
}
/** How a problem of a path's check says that the task is more than the path: read by the harness, which then offers or takes a bigger one. */
export const LEAVES: Record<NoteKind, string> = { fix: "This is more than a fix: ", light: "This is more than a light change: " };
const LEAVES_END = ". It needs a bigger path";
/** The problem a check gives for a task that leaves its path, and whether a list of problems holds one. */
export const leaveFault = (kind: NoteKind, l: Leave): string => `${LEAVES[kind]}${l.text}${LEAVES_END}`;
export const leavesIn = (problems: string[]): boolean => problems.some((x) => Object.values(LEAVES).some((pre) => x.startsWith(pre)));
/** What is red in a gate's output (#254), in one line: an existing suite the change broke, and the first failing tests by name. */
export function redLines(output: string): string {
  const base = /existing suite \(baseline `([^`]+)`\) is red now/.exec(output);
  const fails = [...new Set(output.split("\n").map((l) => l.trim()).filter((l) => /^(FAIL|FAILED|ERROR|not ok)\b/.test(l)))].slice(0, 3);
  return [base ? `the milestone's tests pass, but the existing tests \`${base[1]}\` are red` : "", fails.join("; ")].filter(Boolean).join(": ").slice(0, 300);
}
/** A test listed by its dotted module where the list holds paths (#253): the file that name means, when it exists. */
function moduleHint(root: string, name: string, moduleRoot = ""): string {
  if (name.includes("/") || !name.includes(".")) return "";
  const file = `${name.replace(/\.py$/, "").split(".").join("/")}.py`;
  const hit = [file, ...(moduleRoot ? [join(moduleRoot, file)] : [])].find((f) => existsSync(join(root, f)));
  return hit ? `. The lists hold file paths: write "${hit}" (the runner gets the dotted name through {module})` : "";
}
/**
 * The checks of the fix path (#241), each named in flows/fix/flow.json (#269). The note has its sections and is one page;
 * factory/tests.json lists exactly one new test, in the project's own runner; the task is no more than a fix; the test
 * fails now (it reproduces the bug); the tests nearby pass now (they are the baseline).
 */
export function noteFaults(root: string, limits: Limits = {}, kind: NoteKind = "fix"): string[] {
  const md = read(root, "factory/CONTRACT.md"); const k = NOTE[kind];
  if (!md) return [`factory/CONTRACT.md does not exist yet: the technical note of ${kind === "fix" ? "the fix" : "the change"}`];
  const p: string[] = k.heads.filter((h) => section(md, h) === null).map((h) => `CONTRACT.md has no "## ${h}" section`);
  // One page (#253): the lines that hold text are counted, so blank lines between sections cost nothing.
  const note = readFixNote(md, root); const lines = md.split("\n").filter((l) => l.trim()).length;
  if (lines > most(limits.noteLines)) p.push(`CONTRACT.md has ${lines} lines of text. The note of ${k.a} is one page: at most ${limits.noteLines} lines of text (blank lines do not count)`);
  for (const h of k.first) if (section(md, h) !== null && !(section(md, h) || "").trim()) p.push(`CONTRACT.md "## ${h}" is empty`);
  if (kind === "light" && (section(md, "Requirements") || "").trim() && !note.requirements.length) p.push('CONTRACT.md "## Requirements" has no numbered requirement: one per line, as "R1. <what must hold>, for example <input and result>"');
  if (section(md, "Files") !== null && !note.files.length) p.push('CONTRACT.md "## Files" names no file: one per line, as a list, the path in backticks first: - `src/x.py`: what changes there');
  // #254: existing tests that assert the bug are named, exist, and are not the new test.
  const asserts = (section(md, FIX_ASSERTS) || "").trim();
  if (asserts && !isNone(asserts) && !note.asserts.length) p.push(`CONTRACT.md "## ${FIX_ASSERTS}" names no file: one existing test file per line, the path in backticks first, then the assertion that is wrong (or leave the section out)`);
  for (const f of note.asserts) if (!existsSync(join(root, f)) || f.startsWith("factory/")) p.push(`CONTRACT.md "## ${FIX_ASSERTS}": ${f} is not an existing test file of the project`);
  for (const f of note.files) if (f.startsWith("/") || f.split("/").includes("..") || f.startsWith("factory/")) p.push(`CONTRACT.md "## Files": ${f} is not a file of the project (a path inside it, outside factory/)`);
  if (section(md, "Nearby tests") !== null && !note.nearby) p.push('CONTRACT.md "## Nearby tests" names no command: one command in backticks that runs the existing tests around the files that change');
  const mask = maskedExit(note.nearby); if (mask) p.push(maskedFault("The command for the nearby tests", note.nearby, mask));
  return p;
}
/**
 * factory/tests.json of a note: the new tests and nothing else, as many as the path takes (`limits.tests`; a fix has exactly
 * one, which reproduces the bug), and for a light change every requirement named in one. Says nothing before the note exists.
 */
export function newTestsFaults(root: string, limits: Limits = {}, kind: NoteKind = "fix"): string[] {
  const md = read(root, "factory/CONTRACT.md"); if (!md) return [];
  const note = readFixNote(md, root); const t = readTests(root); const max = limits.tests ?? 1; const one = max === 1;
  if (!t) return [`${TESTS} does not exist yet (or is not valid JSON): { "run": "<command with {file}>", "acceptance": ["<${one ? "the one new test that reproduces the bug" : "the new test files"}>"], "characterisation": [] }`];
  const p: string[] = [];
  if (!takesTest(t.run)) p.push(`${TESTS} "run" must contain {file}, where the harness puts one test file ({module} where the runner wants its dotted module, e.g. tests.test_x, instead of its path)`);
  if (t.acceptance.length < 1 || t.acceptance.length > max) p.push(`${TESTS} lists ${t.acceptance.length} files under "acceptance". ${one ? "A fix has exactly one: the new test that reproduces the bug" : `A light change has 1 to ${max}: the new tests of its requirements`}`);
  for (const f of [...t.acceptance, ...t.support]) if (!existsSync(join(root, f))) p.push(`${f} is listed in ${TESTS} but does not exist${moduleHint(root, f, t.moduleRoot)}`);
  for (const f of t.acceptance) if (note.asserts.includes(f)) p.push(`${f} is ${one ? "the new reproducing test" : "a new test"}, and CONTRACT.md "## ${FIX_ASSERTS}" lists it too: that section is for tests that existed before`);
  if (t.characterisation.length) p.push(`${TESTS} lists characterisation tests. ${one ? "A fix" : "A light change"} has none: the nearby tests of the note are its baseline`);
  for (const f of t.acceptance) if (note.files.includes(f)) p.push(`${f} is ${one ? "the reproducing test" : "a new test"}, and CONTRACT.md "## Files" lists it too: the files of the note are the code that changes, never the test`);
  // Every requirement of a light change is named in a new test (R2), as the tests of a full plan name theirs.
  const text = kind === "light" ? t.acceptance.map((f) => read(root, f)).join("\n") : "";
  if (kind === "light" && !p.length) for (const r of note.requirements) if (!new RegExp(`\\b${r}\\b`).test(text)) p.push(`${r} has no test: name it in a new test (in the test's name or a comment, like [${r}]), so that the requirement is proven`);
  return p;
}
const shaped = (root: string, limits: Limits, kind: NoteKind) => !noteFaults(root, limits, kind).length && !newTestsFaults(root, limits, kind).length;
/** Why the task is more than its path (noteLeaves), once the note and the test list can be read. It is not repaired: the task leaves the path. */
export const sizeLeave = (root: string, limits: Limits = {}, kind: NoteKind = "fix"): Leave | null => (shaped(root, limits, kind) ? noteLeaves(readFixNote(read(root, "factory/CONTRACT.md"), root), limits, kind) : null);
export function sizeFaults(root: string, limits: Limits = {}, kind: NoteKind = "fix"): string[] {
  const l = sizeLeave(root, limits, kind);
  return l ? [leaveFault(kind, l)] : [];
}
/** A note whose sections and tests are in shape and within the path's size: only then are its commands run. */
const runs = (root: string, limits: Limits, kind: NoteKind) => shaped(root, limits, kind) && !sizeLeave(root, limits, kind);
export async function testsRed(root: string, exec: Exec, limits: Limits = {}, kind: NoteKind = "fix"): Promise<string[]> {
  if (!runs(root, limits, kind)) return [];
  const t = readTests(root)!; const p: string[] = [];
  for (const f of t.acceptance) {
    const r = await exec(runTest(t, f), root, 600_000);
    if (r.code === 0) p.push(`${f} passes although nothing is changed yet, so it does not ${kind === "fix" ? "reproduce the bug. It must fail now and pass once the bug is fixed" : "test the change. It must fail now and pass once the change is built"}`);
    else if (brokenTest(r.out)) p.push(`${f} fails because the test file itself cannot be read, not because of ${kind === "fix" ? "the bug" : "the missing behaviour"}. Its run printed: ${brokenTest(r.out)}`);
  }
  return p;
}
export async function nearbyGreen(root: string, exec: Exec, limits: Limits = {}, kind: NoteKind = "fix"): Promise<string[]> {
  if (!runs(root, limits, kind)) return [];
  const nearby = readFixNote(read(root, "factory/CONTRACT.md"), root).nearby; const n = await exec(nearby, root, 600_000);
  return n.code === 0 ? [] : [`The nearby tests \`${nearby}\` fail now (exit ${n.code}): ${tailOf(n.out, 2).slice(0, 200)}. They are the baseline of ${kind === "fix" ? "the fix" : "the change"}, so they must pass today: name tests that are green now, and leave the new ${kind === "fix" ? "reproducing test" : "tests"} out of the command`];
}
/**
 * The plan of a note, written by code from it and factory/tests.json (the model writes no plan): one milestone whose gate
 * is the new tests, the note's files in steps of at most four, in the note's order, and the nearby tests as the baseline
 * after it. Its one review is the flow's build stage. `base` is the plan the start of the path wrote, with the path's
 * numbers; its keys stay.
 */
export function notePlan(root: string, base: Record<string, any>, kind: NoteKind = "fix"): Record<string, any> {
  const note = readFixNote(read(root, "factory/CONTRACT.md"), root); const t = readTests(root);
  const tests = t ? [...t.acceptance, ...t.characterisation, ...t.support] : [];
  const own = (list: unknown, add: string[]) => [...new Set([...(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string" && (x !== DISCOVERY || existsSync(join(root, DISCOVERY)))) : []), ...add])];
  const first = (text: string, or: string) => (text.split("\n").find((l) => l.trim()) || or).replace(/^[-*\s]+/, "").slice(0, 160);
  // #254: an existing test that asserts the bug is the worker's to change too, and only where the note says.
  const asserts = note.asserts.length ? `. ${note.asserts.join(", ")} assert${note.asserts.length === 1 ? "s" : ""} the bug: the note (factory/CONTRACT.md, "## ${FIX_ASSERTS}") says which assertions are wrong. Change exactly those to what the note says is right, and no other test` : "";
  const groups = Array.from({ length: Math.ceil(note.files.length / STEP_FILES) }, (_, i) => note.files.slice(i * STEP_FILES, (i + 1) * STEP_FILES));
  const id = (i: number) => (kind === "fix" ? "fix" : "change") + (groups.length > 1 ? `-${i + 1}` : "");
  const goal = kind === "fix" ? "Fix the cause the note names, so that the reproducing test passes and the nearby tests stay green" : "Make the change the note describes (factory/CONTRACT.md) in your files, so that the new tests pass and the nearby tests stay green";
  return { ...base, mode: "change",
    // gates and failing run the new tests with the project's runner, as in any change (#34).
    // The worker can also run one test with the project's runner, and the tests nearby, as the note names them.
    commands: { ...base.commands, ...testsCommands(root), ...(t?.run ? { "test-file": testFileCommand(t.run) } : {}), ...(note.nearby ? { nearby: { run: note.nearby, description: `The existing tests around ${kind === "fix" ? "the fix" : "the change"}, which must stay green` } } : {}) },
    approved: own(base.approved, ["factory/CONTRACT.md", "factory/plan.json", TESTS, ...tests]), locked: own(base.locked, ["factory/**", ...tests]),
    milestones: t && t.acceptance[0] && note.files.length ? [{ id: "M1", goal: kind === "fix" ? first(note.bug, "Fix the bug") : first(note.change, "Make the change"), gate: t.acceptance.map((f) => runTest(t, f)).join(" && "),
      steps: groups.map((files, i) => ({ id: id(i), goal: `${goal}. Change nothing else${i === 0 ? asserts : ""}`, files: [...new Set([...files, ...(i === 0 ? note.asserts : [])])], ...(i ? { needs: [id(i - 1)] } : {}) })) }] : [],
    baseline: { run: note.nearby }, tryout: { kind: "none" }, pipeline: [] };
}

// ---------- the end of a run ----------
/** factory/CHANGE.md, from facts: what the contract asked, which tests guard it, which files changed. Fit for a pull request description. */
export function changeSummary(o: { contract: string; tests: TestsSpec | null; files: string[]; commits: string[]; base: string; branch: string }): string {
  const lines = (h: string) => (section(o.contract, h) || "").split("\n").filter((l) => l.trim());
  const title = (o.contract.split("\n").find((l) => /^#\s/.test(l)) || "# Change").replace(/^#\s*(Contract:?\s*)?/i, "");
  const list = (xs: string[], empty: string) => (xs.length ? xs.map((x) => `- \`${x}\``).join("\n") : `- ${empty}`);
  return [`# ${title || "Change"}`, "",
    `Built by pi-factory on \`${o.branch || "(no branch)"}\`${o.base ? `, from \`${o.base}\`` : ""}.`, "",
    "## What changed", ...(lines("Change").length ? lines("Change") : ["(the contract has no ## Change section)"]), "",
    "## Requirements", ...(lines("Requirements").length ? lines("Requirements") : ["- none"]), "",
    "## Kept as it was", ...(lines("Must not change").length ? lines("Must not change") : ["- none"]), "",
    "## Tests", list([...(o.tests?.acceptance || []), ...(o.tests?.characterisation || [])], "acceptance tests in factory/acceptance/"), "",
    "## Files", list(o.files, "none"), "",
    "## Commits", ...(o.commits.length ? o.commits.map((c) => `- ${c}`) : ["- none"]), ""].join("\n");
}
