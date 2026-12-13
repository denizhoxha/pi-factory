#!/usr/bin/env node
// The check before a commit and before a merge (issue #249): one command, and it runs what the change can have broken.
//   npm run check                 the tests the change since origin/main reaches (scripts/affected.mjs says which, and why)
//   npm run check -- --full       everything, as CI runs it on main and every night
//   npm run check -- --base REF   compare with another branch or commit
//   npm run check -- --serial     unit and end-to-end tests one after the other (a machine with few cores)
// Always: the type check, lint with the layout check, and the docs build. Then the tools of the shipped bundles when a picked
// test needs them, and the unit, harness and end-to-end tests at the same time. A run of the affected tests holds the coverage
// policy for the changed files; the full run holds it for every file. Every step has a time limit, and the times are printed.
import { execFileSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { affectedIn, report } from "./affected.mjs";
import { repoFiles } from "./check-layout.mjs";
import { runLimited } from "./run-limited.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const known = ["--full", "--serial", "--base"];
const bad = args.find((a, i) => !known.includes(a) && args[i - 1] !== "--base");
if (bad || args.includes("--help")) { console.error(`${bad ? `Unknown option ${bad}\n` : ""}Usage: npm run check -- [--full] [--base REF] [--serial]`); process.exit(bad ? 1 : 0); }
const base = args.includes("--base") ? args[args.indexOf("--base") + 1] : "origin/main";
const rules = JSON.parse(readFileSync(join(root, "scripts/affected.json"), "utf8"));
const isSuite = (f, s) => /\.test\.(ts|mjs)$/.test(f) && rules.suites[s].some((e) => f.startsWith(e));
const everyTest = { unit: repoFiles(root).filter((f) => isSuite(f, "unit")), e2e: repoFiles(root).filter((f) => isSuite(f, "e2e")) };

let plan;
if (args.includes("--full")) plan = { full: "asked for with --full", tests: everyTest, docs: true, changes: [] };
else {
  try { plan = affectedIn(root, base); }
  catch (e) { console.error(`Cannot compare with ${base} (${String(e.message).split("\n")[0]}). Fetch it, name another with --base, or run everything with --full.`); process.exit(1); }
  console.log(report(plan, everyTest.unit.length + everyTest.e2e.length));
}
if (plan.full) console.log(`Running everything: ${everyTest.unit.length + everyTest.e2e.length} test files.`);

const logs = join(root, ".cache/check"); mkdirSync(logs, { recursive: true });
const MIN = 60_000; const times = [];
/** One step: its output goes to a file, its time is kept, and the end of the output is shown when it fails. */
async function step(name, cmd, cmdArgs, limitMs) {
  const file = join(logs, `${name.replace(/[^a-z0-9]+/gi, "-")}.log`); const out = openSync(file, "w"); const start = Date.now();
  const code = await runLimited(cmd, cmdArgs, { cwd: root, stdio: ["ignore", out, out], env: { ...process.env, PI_FACTORY_TESTING: "1" } }, limitMs);
  closeSync(out); const s = Math.round((Date.now() - start) / 1000); times.push([name, s, code]);
  console.log(`${code === 0 ? "✔" : "✖"} ${name}: ${s} s${code === 124 ? ` (stopped at its limit of ${limitMs / MIN} min)` : ""}`);
  if (code !== 0) console.log(`${readFileSync(file, "utf8").split("\n").slice(-40).join("\n")}\n(the whole output: ${file})`);
  return code === 0;
}
const node = process.execPath; const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const started = Date.now();

const first = await Promise.all([
  step("type check", npm, ["run", "-s", "typecheck"], 5 * MIN),
  step("lint and layout", node, ["scripts/lint-repo.mjs"], 5 * MIN),
  step("docs build", node, ["scripts/build-docs.mjs"], 5 * MIN),
]);
let ok = first.every(Boolean);
if (ok) {
  try { execFileSync("git", ["diff", "--exit-code", "--stat", "--", "docs"], { cwd: root, stdio: "pipe" }); }
  catch { console.log("✖ docs/ differs from what scripts/build-docs.mjs builds. The pages are rebuilt now: commit them."); ok = false; }
}

const picked = [...plan.tests.unit, ...plan.tests.e2e];
// The bundle tests link their tools from .cache/bundle-tools; the script does nothing for what is installed already.
const needTools = picked.some((t) => /bundle-tools/.test(readFileSync(join(root, t), "utf8")));
if (ok && needTools) ok = await step("bundle tools", node, ["scripts/bundle-tools.mjs"], 20 * MIN);

if (ok && picked.length) {
  // Affected run: the coverage policy for the changed files (every test that loads one of them is in the run).
  const only = plan.full ? [] : [`--only=${plan.changes.filter((c) => c.status !== "D").map((c) => c.path).join(",")}`];
  const unit = () => (plan.tests.unit.length ? step("unit and harness tests", node, ["scripts/coverage.mjs", ...only, ...(plan.full ? [] : plan.tests.unit)], 20 * MIN) : true);
  const e2e = () => (plan.tests.e2e.length ? step("end-to-end tests", node, ["--test", "--test-timeout=300000", ...plan.tests.e2e], 20 * MIN) : true);
  const both = args.includes("--serial") ? [await unit(), await e2e()] : await Promise.all([unit(), e2e()]);
  ok = both.every(Boolean);
} else if (ok) console.log("No test file is affected.");

const total = Math.round((Date.now() - started) / 1000);
console.log(`\n${ok ? "CHECK GREEN" : "CHECK RED"} in ${Math.floor(total / 60)} min ${total % 60} s (${plan.full ? "everything" : `${picked.length} of ${everyTest.unit.length + everyTest.e2e.length} test files`}): ${times.map(([n, s]) => `${n} ${s} s`).join(", ")}`);
process.exit(ok ? 0 : 1);
