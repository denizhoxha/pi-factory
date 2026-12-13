#!/usr/bin/env node
// Runs the unit and harness tests with Node's built-in coverage and enforces the coverage policy in test/coverage.json:
//   full:    files that must stay at 100% lines, branches and functions;
//   ratchet: files with a stored floor that may only go up (`npm test -- --update` raises it after an improvement).
// Every coverage exclusion (/* node:coverage ignore next */ or disable/enable) must carry a reason on the same line ("why: …").
// The table, the exclusions and any failure are printed, and written to the GitHub job summary when there is one.
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const policyFile = join(root, "test/coverage.json");
const policy = JSON.parse(readFileSync(policyFile, "utf8"));
const update = process.argv.includes("--update");
const suites = process.argv.slice(2).filter((a) => !a.startsWith("--"));
// --only=a.ts,b.ts: a run of the affected tests (scripts/check.mjs, #249) holds the policy for the changed files alone. Every test
// that loads a changed file is in such a run, so its numbers are the full run's; the other files were not run in full.
const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const only = onlyArg ? new Set(onlyArg.slice(7).split(",").filter(Boolean)) : null;
const held = (f) => !only || only.has(f);
const files = suites.length ? suites : ["test/unit/**/*.test.ts", "test/unit/**/*.test.mjs", "test/harness/*.test.ts"];

mkdirSync(join(root, "coverage"), { recursive: true });
const lcovFile = join(root, "coverage/lcov.info");
// A test that never ends is a failure with its name, not a job that hangs until the runner's limit (#213).
const TEST_TIMEOUT_MS = 600_000;
/**
 * Node writes the report from the coverage files of every process of the run, the children the harness starts and stops
 * among them. A child that is killed while it writes its file leaves it cut off, and Node then gives no report at all
 * ("Could not report code coverage. SyntaxError: Unexpected end of JSON input"), with every test passing (#207). That says
 * nothing about the code, so the run is repeated, at most twice.
 */
export const reportLost = (out) => /Could not report code coverage/.test(out) && /^ℹ fail 0$/m.test(out);
const runTests = () => {
  const r = spawnSync(process.execPath, ["--test", "--experimental-test-coverage", `--test-timeout=${TEST_TIMEOUT_MS}`, "--test-coverage-exclude=test/**", "--test-coverage-exclude=node_modules/**", "--test-coverage-exclude=scripts/**",
    "--test-reporter=spec", "--test-reporter-destination=stdout", "--test-reporter=lcov", `--test-reporter-destination=${lcovFile}`, ...files],
    { cwd: root, stdio: ["inherit", "pipe", "inherit"], encoding: "utf8", maxBuffer: 1 << 30, env: { ...process.env, PI_FACTORY_TESTING: "1" } });
  process.stdout.write(r.stdout || "");
  const lost = reportLost(r.stdout || "");
  return { status: lost ? 0 : r.status, lost };
};
let r = runTests();
for (let again = 1; r.lost && again <= 2; again++) { console.error(`\nNode gave no coverage report (a coverage file was cut off). Running the tests again (${again} of 2).`); r = runTests(); }
if (r.status !== 0) { console.error(`\nTests failed (exit ${r.status}).`); process.exit(r.status || 1); }
if (r.lost) { console.error("\nNode gave no coverage report in three runs, so the coverage policy cannot be checked."); process.exit(1); }

/** Per file: lines, branches and functions found and hit, from the lcov report. */
export function parseLcov(text) {
  const out = {}; let cur = null;
  for (const line of text.split("\n")) {
    const [k, v = ""] = line.split(/:(.*)/s);
    if (k === "SF") { cur = { lines: [0, 0], branches: [0, 0], functions: [0, 0] }; out[v] = cur; }
    else if (!cur) continue;
    else if (k === "LF") cur.lines[1] = +v; else if (k === "LH") cur.lines[0] = +v;
    else if (k === "BRF") cur.branches[1] = +v; else if (k === "BRH") cur.branches[0] = +v;
    else if (k === "FNF") cur.functions[1] = +v; else if (k === "FNH") cur.functions[0] = +v;
  }
  return out;
}
const pct = ([hit, found]) => (found ? Math.floor((10000 * hit) / found) / 100 : 100);
const report = parseLcov(readFileSync(lcovFile, "utf8"));
// Files outside the repository (test projects in temp folders, run as child processes) are not the harness.
const byFile = Object.fromEntries(Object.entries(report).map(([f, v]) => [relative(root, f), v]).filter(([f]) => !f.startsWith("..")));

const problems = []; const rows = [];
const kinds = ["lines", "branches", "functions"];
for (const f of policy.full.filter(held)) {
  const c = byFile[f]; if (!c) { problems.push(`${f}: no coverage recorded (no test loads it)`); continue; }
  const got = Object.fromEntries(kinds.map((k) => [k, pct(c[k])]));
  rows.push([f, "100%", ...kinds.map((k) => got[k])]);
  for (const k of kinds) if (got[k] < 100) problems.push(`${f}: ${k} ${got[k]}% (policy: 100%)`);
}
const raised = {};
for (const [f, floor] of Object.entries(policy.ratchet).filter(([f]) => held(f))) {
  const c = byFile[f]; if (!c) { problems.push(`${f}: no coverage recorded (no test loads it)`); continue; }
  const got = Object.fromEntries(kinds.map((k) => [k, pct(c[k])]));
  rows.push([f, "ratchet", ...kinds.map((k) => `${got[k]} (floor ${floor[k]})`)]);
  for (const k of kinds) if (got[k] < floor[k]) problems.push(`${f}: ${k} fell to ${got[k]}% (stored floor ${floor[k]}%)`);
  // Stored as whole numbers, rounded down: a run that differs by a fraction of a percent (timing in the harness tests) does not fail.
  raised[f] = Object.fromEntries(kinds.map((k) => [k, Math.max(floor[k], Math.floor(got[k]))]));
}
for (const f of Object.keys(byFile).filter(held)) if (!policy.full.includes(f) && !(f in policy.ratchet)) problems.push(`${f}: covered by no policy. Add it to test/coverage.json (full or ratchet)`);

// Exclusions: counted, listed, and each must say why.
const excl = [];
for (const f of [...policy.full, ...Object.keys(policy.ratchet)]) {
  readFileSync(join(root, f), "utf8").split("\n").forEach((l, i) => {
    if (!/node:coverage (ignore next|disable)/.test(l)) return;
    const why = (/why:\s*(.+?)\s*(\*\/)?\s*$/.exec(l) || [])[1] || "";
    excl.push({ at: `${f}:${i + 1}`, why });
    if (!why) problems.push(`${f}:${i + 1}: coverage exclusion without a reason (write "why: …" on the same line)`);
  });
}

const table = ["| file | policy | lines % | branches % | functions % |", "|---|---|---|---|---|", ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const exclText = excl.length ? excl.map((e) => `- \`${e.at}\`: ${e.why || "**no reason**"}`).join("\n") : "- none";
const text = `## Coverage\n\n${table}\n\n### Exclusions (${excl.length})\n\n${exclText}\n\n${problems.length ? `### Failures\n\n${problems.map((p) => `- ${p}`).join("\n")}\n` : only ? `Coverage policy: met for the ${only.size} changed file(s) this run holds it for.\n` : "Coverage policy: met.\n"}`;
console.log(`\n${text}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
if (update && only) { console.error("--update needs the full run: floors are raised from the coverage of every test."); process.exit(1); }
if (update) {
  writeFileSync(policyFile, JSON.stringify({ ...policy, ratchet: { ...policy.ratchet, ...raised } }, null, 2) + "\n");
  console.log("Ratchet floors raised to the current coverage in test/coverage.json.");
}
process.exit(problems.length && !update ? 1 : 0);
