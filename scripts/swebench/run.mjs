#!/usr/bin/env node
// SWE-bench Verified Mini through the factory on autopilot (#191). Per task: the project as the task's image has it, with a
// history of one commit; the issue in SWE_ISSUE.md; pi in RPC mode with autopilot on and no window; Python in the task's own
// container. The prediction is the diff of the project's code (no factory files, no tests). Then the official grader.
// `node scripts/swebench/run.mjs --help` lists the options. The parts without side effects are in lib.mjs.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import * as L from "./lib.mjs";

/** A command run to its end; stdout and stderr are "" when it could not start, so callers need not check for that. */
const sh = (cmd, args, opts = {}) => { const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, ...opts }); return { ...r, stdout: r.stdout || "", stderr: r.stderr || (r.error ? String(r.error.message) : "") }; };
const say = (s) => console.log(s);
const fail = (s) => { console.error(`swebench: ${s}`); process.exit(1); };
const readJson = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const IDENT = ["-c", "user.name=swebench", "-c", "user.email=swebench@localhost", "-c", "commit.gpgsign=false"];
const git = (cwd, ...args) => sh("git", [...IDENT, ...args], { cwd });

/** The memory Docker has, in bytes (on a Mac: of Docker Desktop's VM); "" when Docker does not say. */
const dockerMemory = () => sh("docker", ["info", "--format", "{{.MemTotal}}"], { timeout: 30_000 }).stdout.trim();
/** Everything that must be there before an hour of work starts, each with what to do about it. */
function prerequisites(o) {
  const bad = [];
  const needDocker = !o.noDocker; const needPi = !o.gold && !o.gradeOnly;
  if (needDocker && sh("docker", ["info"], { timeout: 30_000 }).status !== 0) bad.push("Docker is not running. Start Docker Desktop (or the docker daemon) and try again.");
  else if (needDocker) { const low = L.dockerMemoryFault(dockerMemory()); if (low) bad.push(low); }
  const py = sh("python3", ["-c", "import sys; print(int(sys.version_info[:2] >= (3, 10)))"]);
  if (py.status !== 0 || py.stdout.trim() !== "1") bad.push("Python 3.10 or newer is needed as python3 (the grader runs in a venv made from it). Install it, e.g. `brew install python@3.12`.");
  mkdirSync(o.home, { recursive: true });
  const df = sh("df", ["-Pk", o.home]); const freeGb = Number(df.stdout.trim().split("\n").at(-1)?.split(/\s+/)[3] || 0) / 1024 / 1024;
  if (needDocker && freeGb < 20) bad.push(`Only ${freeGb.toFixed(0)} GB free under ${o.home}; a task image is about 4 GB (the images of one project share most of it). Free some space.`);
  else if (needDocker && freeGb < 120 && !o.instances.length && !o.limit) say(`Note: ${freeGb.toFixed(0)} GB free; a task image is about 4 GB and all 50 can take 100 GB or more, depending on how much they share. Docker's own disk limit counts too.`);
  if (needPi) {
    const [cmd, ...pre] = o.pi.split(" ");
    if (sh(cmd, [...pre, "--version"], { timeout: 30_000 }).status !== 0) bad.push(`pi does not start (\`${o.pi} --version\` failed). Install it, or name it with --pi.`);
    else {
      const r = sh(cmd, [...pre, "-p", "--no-extensions", "--no-skills", "--no-prompt-templates", ...(o.model ? ["--model", o.model] : []), "Reply with the single word OK."], { timeout: 300_000 });
      if (r.status !== 0 || !/ok/i.test(r.stdout)) bad.push(`The model does not answer (${o.model || "pi's default"}): ${(r.stderr || r.stdout || "no output").trim().slice(0, 300)}. Start the model server, or name another with --model.`);
    }
  }
  if (bad.length) fail(`not ready:\n- ${bad.join("\n- ")}`);
}

/** The grader in its own venv, pinned. */
function venv(o) {
  const dir = join(o.home, "venv"); const bin = join(dir, "bin");
  const have = sh(join(bin, "python"), ["-m", "pip", "show", "swebench"]).stdout.match(/^Version: (.+)$/m)?.[1];
  if (have !== L.SWEBENCH.split("==")[1]) {
    say(`Installing ${L.SWEBENCH} into ${dir} …`);
    if (!existsSync(bin) && sh("python3", ["-m", "venv", dir], { stdio: "inherit" }).status !== 0) fail("could not make the venv");
    if (sh(join(bin, "python"), ["-m", "pip", "install", "-q", "--disable-pip-version-check", L.SWEBENCH], { stdio: "inherit" }).status !== 0) fail(`could not install ${L.SWEBENCH}`);
  }
  return { python: join(bin, "python"), swebench: join(bin, "swebench") };
}

/** The official task repo, with only the named tasks checked out. Its commit is kept in the run, so a rerun uses the same tasks. */
function taskRepo(o, ids, meta) {
  const dir = join(o.home, "swe-bench-tasks");
  if (!existsSync(join(dir, ".git"))) {
    say(`Fetching the task repo (${L.TASK_REPO}) …`);
    if (sh("git", ["clone", "-q", "--filter=blob:none", "--sparse", L.TASK_REPO, dir], { stdio: "inherit" }).status !== 0) fail("could not clone the task repo");
  }
  if (meta.tasksCommit && sh("git", ["rev-parse", "HEAD"], { cwd: dir }).stdout.trim() !== meta.tasksCommit) {
    if (git(dir, "checkout", "-q", meta.tasksCommit).status !== 0) { git(dir, "fetch", "-q", "origin"); if (git(dir, "checkout", "-q", meta.tasksCommit).status !== 0) fail(`the task repo has no commit ${meta.tasksCommit}`); }
  }
  meta.tasksCommit = sh("git", ["rev-parse", "HEAD"], { cwd: dir }).stdout.trim();
  if (git(dir, "sparse-checkout", "add", ...ids.map((id) => `tasks/${id}`)).status !== 0) fail("could not check out the tasks");
  const missing = ids.filter((id) => !existsSync(join(dir, "tasks", id, "task.yaml")));
  if (missing.length) fail(`not in the task repo: ${missing.join(", ")}`);
  return dir;
}

/** The instance ids: the ones named, else the 50 of Verified Mini (asked of Hugging Face once, then kept in the run). */
async function instanceIds(o, run) {
  if (o.instances.length) return o.instances;
  const kept = join(run, "ids.txt");
  if (existsSync(kept)) return readFileSync(kept, "utf8").split("\n").filter(Boolean);
  const url = `https://datasets-server.huggingface.co/rows?dataset=${encodeURIComponent(L.MINI)}&config=default&split=test&offset=0&length=100`;
  let ids = [];
  try { const r = await fetch(url); ids = L.idsFromRows(await r.json()); } catch (e) { fail(`could not read the task list from Hugging Face (${e.message}). Name the tasks with --instances.`); }
  if (!ids.length) fail("Hugging Face returned no tasks for Verified Mini. Name the tasks with --instances.");
  writeFileSync(kept, ids.join("\n") + "\n");
  return ids;
}

/** The task rows, in the form the grader reads (image, eval script, tests), written to the run as its dataset. */
function dataset(o, run, ids, repo, py) {
  const out = join(run, "dataset.jsonl");
  if (o.dataset) { const rows = L.readJsonlText(readFileSync(o.dataset, "utf8")).filter((r) => ids.includes(r.instance_id)); writeFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n"); return rows; }
  const code = "import json,sys\nfrom swebench.task.repo import load_task_repo\nrows=load_task_repo(sys.argv[1], sys.argv[2].split(','))\nopen(sys.argv[3],'w').write(''.join(json.dumps(r)+'\\n' for r in rows))";
  if (sh(py.python, ["-I", "-c", code, repo, ids.join(","), out], { stdio: "inherit" }).status !== 0) fail("could not read the tasks");
  const rows = L.readJsonlText(readFileSync(out, "utf8"));
  return ids.map((id) => rows.find((r) => r.instance_id === id)).filter(Boolean);
}

/** The task's image, pulled (or built from the task repo when asked, or when the pull fails). */
function ensureImage(o, row, repo, py) {
  if (sh("docker", ["image", "inspect", row.image]).status === 0) return;
  if (!o.buildImages) { say(`  pulling ${row.image} …`); if (sh("docker", ["pull", "--platform", "linux/amd64", row.image], { stdio: "inherit" }).status === 0) return; say("  the pull failed; building it from the task repo instead"); }
  if (sh(py.swebench, ["images", "build", repo, "-i", row.instance_id, "-j", "1"], { stdio: "inherit" }).status !== 0 || sh("docker", ["image", "inspect", row.image]).status !== 0) throw new Error(`no image ${row.image}`);
}

/** The task folder: the project as the image has it, with a history of one commit, the issue file, AGENTS.md and the shims. */
function prepare(o, row, tdir, repo, py) {
  rmSync(tdir, { recursive: true, force: true }); mkdirSync(tdir, { recursive: true });
  const src = join(tdir, "repo"); const container = `pf-swe-${o.runId}-${row.instance_id}`.replace(/[^\w.-]/g, "_").toLowerCase();
  if (o.noDocker) cpSync(resolve(row.repo_dir), src, { recursive: true });
  else {
    ensureImage(o, row, repo, py);
    const c = sh("docker", ["create", "--platform", "linux/amd64", row.image]); if (c.status !== 0) throw new Error(`docker create: ${c.stderr.trim()}`);
    const cid = c.stdout.trim(); const cp = sh("docker", ["cp", `${cid}:/testbed`, src]); sh("docker", ["rm", cid]);
    if (cp.status !== 0) throw new Error(`docker cp: ${cp.stderr.trim()}`);
  }
  rmSync(join(src, ".git"), { recursive: true, force: true });
  // One commit: the model sees the project at the task's base commit, never its later history.
  for (const step of [["init", "-q"], ["add", "-A"], ["commit", "-q", "--no-verify", "-m", `${row.repo} at ${String(row.base_commit).slice(0, 12)}`]]) { const r = git(src, ...step); if (r.status !== 0) throw new Error(`git ${step[0]}: ${r.stderr.trim()}`); }
  const baseFiles = git(src, "ls-files", "-z").stdout.split("\0").filter(Boolean);
  writeFileSync(join(src, "SWE_ISSUE.md"), L.issueText(row)); git(src, "add", "SWE_ISSUE.md"); git(src, "commit", "-q", "--no-verify", "-m", "The issue to resolve");
  const setup = git(src, "rev-parse", "HEAD").stdout.trim();
  writeFileSync(join(tdir, "AGENTS.md"), L.agentsText(row, !o.noDocker));
  if (!o.noDocker) {
    mkdirSync(join(tdir, "bin"), { recursive: true });
    // What the task's own eval script sets up before the tests (#235): the locale it generates and the environment it exports.
    const like = L.evalEnvironment(row.eval_script);
    for (const tool of ["python", "python3", "pip", "pytest"]) { const f = join(tdir, "bin", tool); writeFileSync(f, L.shimText(container, tool, like.env, tool.startsWith("python") ? L.testProcesses(row) : 0)); chmodSync(f, 0o755); }
    sh("docker", ["rm", "-f", container]);
    // The task folder is mounted at the same path, so a path means the same inside and out (worktrees and the test check's copy too).
    const r = sh("docker", ["run", "-d", "--platform", "linux/amd64", ...L.taskMemoryArgs(dockerMemory()), "--name", container, "-v", `${tdir}:${tdir}`, "-w", src, row.image, "sleep", "infinity"]);
    if (r.status !== 0) throw new Error(`docker run: ${r.stderr.trim()}`);
    if (like.setup.length) { const s = sh("docker", ["exec", container, "bash", "-c", like.setup.join(" && ")], { timeout: 300_000 }); if (s.status !== 0) say(`  note: the locale of the eval script could not be set up in the container (${(s.stderr || s.stdout).trim().split("\n").at(-1)?.slice(0, 200) || `exit ${s.status}`}); tests that need it may fail here and pass in the grader`); }
  }
  return { src, setup, baseFiles: new Set(baseFiles), container };
}

/** pi in RPC mode, told to plan and build the fix with autopilot on; ends when autopilot ends, pi ends, or time runs out. */
function runPi(o, tdir, src) {
  return new Promise((done) => {
    const [cmd, ...pre] = o.pi.split(" ");
    const env = { ...process.env, PI_FACTORY_AUTOPILOT: "1", PI_FACTORY_NO_WINDOW: "1", PI_FACTORY_HOME: join(tdir, "home"), ...L.closedEnv(o), ...(o.thinking ? { PI_FACTORY_THINKING: o.thinking } : {}), ...(o.noDocker ? {} : { PATH: `${join(tdir, "bin")}:${process.env.PATH}` }) };
    const p = spawn(cmd, [...pre, "--mode", "rpc", ...(o.model ? ["--model", o.model] : []), ...(o.thinking ? ["--thinking", o.thinking] : [])], { cwd: src, env, stdio: ["pipe", "pipe", "pipe"] });
    const transcript = join(tdir, "rpc.jsonl"); const errLog = join(tdir, "pi-stderr.log"); writeFileSync(transcript, ""); writeFileSync(errLog, "");
    const main = { in: 0, out: 0 }; let finished = false; let decided = false;
    // Signs of life (#216): a line from pi, or a new line in the factory's log. Silence for --stall-minutes ends the task.
    let lastSign = Date.now(); let lastEvent = "pi started"; let logSize = 0;
    const send = (obj) => { try { p.stdin.write(JSON.stringify(obj) + "\n"); } catch { /* pi is gone */ } };
    const record = L.lineSplitter((r) => {
      writeFileSync(transcript, JSON.stringify(r) + "\n", { flag: "a" }); lastSign = Date.now(); lastEvent = `pi: ${r.type || "a line"}`;
      if (r.type === "extension_ui_request") { const a = L.uiAnswer(r); if (a) send(a); }
      const used = L.mainTokens([r]); main.in += used.in; main.out += used.out;
      if (r.type === "response" && r.id === "start") {
        if (!r.success) finish("error", `pi refused the start: ${r.error || "no reason"}`);
        else if (o.decider && !decided) { decided = true; const f = join(src, "factory/settings.json"); const s = readJson(f) || {}; s.models = { ...(s.models || {}), decider: o.decider }; mkdirSync(join(src, "factory"), { recursive: true }); writeFileSync(f, JSON.stringify(s, null, 2) + "\n"); }
      }
    });
    p.stdout.setEncoding("utf8"); p.stdout.on("data", record);
    p.stderr.on("data", (d) => writeFileSync(errLog, d, { flag: "a" }));
    const poll = setInterval(() => {
      const text = existsSync(join(src, "factory/progress.jsonl")) ? readFileSync(join(src, "factory/progress.jsonl"), "utf8") : "";
      const events = L.readJsonlText(text);
      if (text.length !== logSize) { logSize = text.length; lastSign = Date.now(); lastEvent = `factory: ${events.at(-1)?.event || "a line"}`; }
      const end = L.endOf(events); if (end) return finish(end.ended, end.why);
      const stall = L.stallWhy(lastSign, Date.now(), o.stallMinutes, lastEvent); if (stall) finish("stalled", stall);
    }, Number(process.env.PI_FACTORY_SWEBENCH_POLL_MS) || 3000);
    const limit = setTimeout(() => finish("time-limit", `still working after ${o.hours} h`), o.hours * 3600_000);
    p.on("exit", (code) => finish("pi-exited", `pi ended (exit ${code}) before autopilot did`));
    function finish(ended, why) {
      if (finished) return; finished = true; clearInterval(poll); clearTimeout(limit);
      // A run that is still going is stopped the way a person would stop it; closing pi then ends its workers.
      if (ended !== "done") send({ id: "stop", type: "prompt", message: "/factory stop" });
      // The steps that end a pi that does not leave on its own. Once pi is gone they are dropped: left pending, they kept
      // this script alive for 22 s after every task (#250).
      const steps = []; const later = (fn, ms) => steps.push(setTimeout(fn, ms));
      const gone = () => { steps.forEach(clearTimeout); done({ ended, why, main }); };
      later(() => { try { p.stdin.end(); } catch { /* gone */ } later(() => { try { p.kill("SIGTERM"); } catch { /* gone */ } later(() => { try { p.kill("SIGKILL"); } catch { /* gone */ } }, 10_000); }, 10_000); }, Number(process.env.PI_FACTORY_SWEBENCH_CLOSE_MS) || 2000);
      p.once("close", gone);
      if (p.exitCode !== null) gone();
    }
    send({ id: "start", type: "prompt", message: L.startCommand(o) });
  });
}

/** The prediction: what changed in the project's code since the setup commit, without factory files and tests. */
function collectPatch(src, setup, baseFiles) {
  // The factory's own lines in .gitignore are not the model's fix (#238): the prediction is made without them, then the file is put back.
  const ignore = join(src, ".gitignore"); const now = existsSync(ignore) ? readFileSync(ignore, "utf8") : null;
  const base = baseFiles.has(".gitignore") ? git(src, "show", `${setup}:.gitignore`).stdout : "";
  const clean = now === null ? null : L.withoutFactoryIgnore(base, now);
  if (clean !== null && clean !== now) { if (clean.trim() || baseFiles.has(".gitignore")) writeFileSync(ignore, clean); else rmSync(ignore); }
  try { return diffOf(src, setup, baseFiles); } finally { if (now !== null && clean !== now) { writeFileSync(ignore, now); git(src, "add", "-A"); } }
}
function diffOf(src, setup, baseFiles) {
  git(src, "add", "-A");
  const names = git(src, "diff", "--cached", "--name-only", "-z", setup).stdout.split("\0").filter(Boolean);
  const keep = names.filter((n) => L.keepInPatch(n, baseFiles));
  if (!keep.length) return { patch: "", files: [] };
  const d = git(src, "diff", "--cached", setup, "--", ...keep);
  return { patch: d.stdout.endsWith("\n") || !d.stdout ? d.stdout : d.stdout + "\n", files: keep };
}

/** #272: the calls of a task's sessions (pi's own and the ones the factory started) that read a closed folder and were not refused. */
function outside(o, tdir) {
  const text = (f) => (existsSync(f) ? readFileSync(f, "utf8") : ""); const dir = join(tdir, "repo/factory/.sessions");
  const saved = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".jsonl")).flatMap((n) => L.sessionCalls(L.readJsonlText(text(join(dir, n))))) : [];
  return L.outsideCalls([...L.readJsonlText(text(join(tdir, "rpc.jsonl"))), ...saved], L.closedFolders(o), join(tdir, "repo")).slice(0, 20);
}

async function runTask(o, row, run, repo, py) {
  const tdir = join(run, "tasks", row.instance_id); const t0 = Date.now();
  // Each result names the pi-factory commit that made it: a run that goes on after an update holds results of several.
  const save = (r) => { writeFileSync(join(tdir, "patch.diff"), r.patch); const { patch, ...rest } = r; writeFileSync(join(tdir, "result.json"), JSON.stringify({ ...rest, patchBytes: patch.length, factory: o.factory }, null, 2) + "\n"); return { ...rest, patch }; };
  if (o.gold) { mkdirSync(tdir, { recursive: true }); return save({ instance_id: row.instance_id, ended: "gold", why: "", seconds: 0, tokens: { in: 0, out: 0, sessions: 0 }, files: L.patchFiles(row.patch), patch: row.patch }); }
  let prep = null;
  try {
    prep = prepare(o, row, tdir, repo, py);
    const end = await runPi(o, tdir, prep.src);
    const { patch, files } = collectPatch(prep.src, prep.setup, prep.baseFiles);
    const recs = L.readJsonlText(existsSync(join(prep.src, "factory/agents.jsonl")) ? readFileSync(join(prep.src, "factory/agents.jsonl"), "utf8") : "");
    // #243: the path the task took, and minutes and tokens per stage, from the factory's own log and session records.
    const events = L.readJsonlText(existsSync(join(prep.src, "factory/progress.jsonl")) ? readFileSync(join(prep.src, "factory/progress.jsonl"), "utf8") : "");
    return save({ instance_id: row.instance_id, ended: end.ended, why: end.why, seconds: Math.round((Date.now() - t0) / 1000), path: L.pathOf(events), stages: L.stageMinutes(events), tokens: L.tokensOf(recs, end.main), tokensByStage: L.stageTokens(recs, end.main), search: L.searchOf(events, L.readJsonlText(existsSync(join(tdir, "rpc.jsonl")) ? readFileSync(join(tdir, "rpc.jsonl"), "utf8") : "")), files, patch });
  } catch (e) {
    mkdirSync(tdir, { recursive: true });
    return save({ instance_id: row.instance_id, ended: "setup-failed", why: String(e.message || e).slice(0, 300), seconds: Math.round((Date.now() - t0) / 1000), tokens: { in: 0, out: 0, sessions: 0 }, files: [], patch: "" });
  } finally { if (prep && !o.noDocker) sh("docker", ["rm", "-f", prep.container]); }
}

/**
 * A task's result, with its tokens counted again from the files of the task folder (#266): results made before the fix
 * hold the main session twice. A result that changes is written back, so --compare reads the same figures.
 */
function recounted(o, tdir) {
  const f = join(tdir, "result.json"); const before = readJson(f); if (!before) return null;
  const text = (p) => (existsSync(join(tdir, p)) ? readFileSync(join(tdir, p), "utf8") : "");
  const counted = L.recount(before, L.readJsonlText(text("repo/factory/agents.jsonl")), L.readJsonlText(text("rpc.jsonl")));
  const after = before.ended === "gold" ? counted : { ...counted, outside: outside(o, tdir), refused: L.refusals(L.readJsonlText(text("repo/factory/progress.jsonl")), tdir) };
  if (JSON.stringify(after) !== JSON.stringify(before)) writeFileSync(f, JSON.stringify(after, null, 2) + "\n");
  return after;
}

/** The official grader on every prediction; returns its report, or null when it did not run. */
function grade(o, run, rows, repo, py) {
  const preds = join(run, "preds.jsonl"); const model = L.modelName(o);
  writeFileSync(preds, rows.map((r) => L.predLine(r.instance_id, model, existsSync(join(run, "tasks", r.instance_id, "patch.diff")) ? readFileSync(join(run, "tasks", r.instance_id, "patch.diff"), "utf8") : "")).join(""));
  // The grader pulls a missing image for the host's platform, and the task images exist for amd64 only (#232: 0 of 2 on an
  // Apple Silicon Mac with --gold or --grade-only, where no task was prepared here). So every image is made local first, the script's way.
  if (!o.noDocker) for (const r of rows) { try { ensureImage(o, r, repo, py); } catch (e) { say(`  ${r.instance_id}: ${String(e.message || e).slice(0, 200)}; the grader will count it as an error`); } }
  const args = ["eval", join(run, "dataset.jsonl"), "-p", preds, "--run-id", o.runId, "-j", String(o.workers), "--report-dir", run, ...rows.flatMap((r) => ["-i", r.instance_id]), ...(o.buildImages ? ["--task-repo", repo] : [])];
  say(`Grading ${rows.length} task(s) with ${L.SWEBENCH} …`);
  const limit = L.gradeLimitMs(rows.length); const g = sh(py.swebench, args, { cwd: run, stdio: "inherit", timeout: limit });
  if (g.error?.code === "ETIMEDOUT") { say(`The grader did not finish within ${Math.round(limit / 60_000)} min and was stopped. Its logs are in logs/ of the run folder. Run again with --grade-only.`); return null; }
  if (g.status !== 0) { say("The grader failed; its logs are in logs/ of the run folder. Run again with --grade-only."); return null; }
  const f = readdirSync(run).find((n) => n.endsWith(`.${o.runId}.json`) && n.startsWith(model));
  return f ? readJson(join(run, f)) : null;
}

/** #243: one table from finished runs of the same tasks, written to the home folder and printed. Runs nothing. */
function compare(o) {
  const runs = o.compare.map((id) => {
    const run = join(o.home, id); const meta = readJson(join(run, "run.json")); if (!meta) fail(`No run ${id} in ${o.home} (no run.json there).`);
    const tasks = existsSync(join(run, "tasks")) ? readdirSync(join(run, "tasks")).sort() : [];
    const report = readdirSync(run).filter((n) => n.endsWith(`.${id}.json`)).map((n) => readJson(join(run, n))).find(Boolean) || null;
    return { id, label: `${id} (${meta.gold ? "gold" : meta.path || "full"})`, results: tasks.map((t) => readJson(join(run, "tasks", t, "result.json"))).filter(Boolean), report };
  });
  const text = L.compareText(runs); const file = join(o.home, `compare-${o.compare.join("-")}.md`); writeFileSync(file, text);
  say(`${text}\nWritten to ${file}`);
}

async function main() {
  let o; try { o = L.parseArgs(process.argv.slice(2)); } catch (e) { fail(`${e.message}\n\n${L.helpText()}`); }
  if (o.help) return say(L.helpText());
  if (o.compare.length) return compare(o);
  prerequisites(o);
  const run = join(o.home, o.runId); mkdirSync(join(run, "tasks"), { recursive: true });
  const meta = readJson(join(run, "run.json")) || { runId: o.runId, started: new Date().toISOString() };
  let ids = await instanceIds(o, run); if (o.limit) ids = ids.slice(0, o.limit);
  const py = o.noDocker && !o.grade ? null : venv(o);
  const repo = o.dataset ? "" : taskRepo(o, ids, meta);
  o.factory = sh("git", ["rev-parse", "--short", "HEAD"], { cwd: new URL("../..", import.meta.url).pathname }).stdout.trim();
  Object.assign(meta, { model: o.model, decider: o.decider, thinking: o.thinking, path: o.path || "triage", hours: o.hours, stallMinutes: o.stallMinutes, runHours: o.runHours, gold: o.gold, ids: ids.length, factory: o.factory });
  writeFileSync(join(run, "run.json"), JSON.stringify(meta, null, 2) + "\n");
  const rows = dataset(o, run, ids, repo, py);
  const t0 = Date.now(); let cut = "";
  if (!o.gradeOnly) {
    for (const [i, row] of rows.entries()) {
      if (L.runOver(t0, Date.now(), o.runHours)) { cut = `the run reached its time limit of ${o.runHours} h (--hours) after ${i} of ${rows.length} tasks`; say(`Stopping: ${cut}. A rerun with the same --run-id goes on with the rest.`); break; }
      const tdir = join(run, "tasks", row.instance_id); const before = readJson(join(tdir, "result.json"));
      if (L.redoTask(o.redo, before, o.factory)) {
        // The earlier attempt is evidence: it moves out of tasks/ (the summary and --compare read only tasks/), and the task starts again.
        let n = 1; while (existsSync(join(run, "redone", `${row.instance_id}-${n}`))) n++;
        mkdirSync(join(run, "redone"), { recursive: true }); renameSync(tdir, join(run, "redone", `${row.instance_id}-${n}`));
        say(`[${i + 1}/${rows.length}] ${row.instance_id}: ended ${before.ended} before${before.factory ? ` (pi-factory ${before.factory})` : ""}; run again, the old folder is redone/${row.instance_id}-${n}`);
      } else if (before) { say(`[${i + 1}/${rows.length}] ${row.instance_id}: done before, skipped`); continue; }
      say(`[${i + 1}/${rows.length}] ${row.instance_id} …`);
      const r = await runTask(o, row, run, repo, py);
      say(`  ${r.ended}${r.why ? ` (${r.why})` : ""}, ${Math.round(r.seconds / 60)} min, ${r.files.length} file(s) in the patch`);
    }
  }
  const results = rows.map((r) => recounted(o, join(run, "tasks", r.instance_id)) || { instance_id: r.instance_id, ended: "not-run", why: cut, seconds: 0, files: [] });
  const report = o.grade ? grade(o, run, rows, repo, py) : null;
  const text = L.summary(o, results, report); writeFileSync(join(run, "summary.md"), text);
  say(`\n${text}\nWritten to ${join(run, "summary.md")}`);
}

main().catch((e) => fail(String(e?.stack || e)));
