#!/usr/bin/env node
// Mutation testing of the pure modules, with the factory's own engine (planning.ts listMutants): every mechanical
// change it can make to a module is applied in a scratch copy of the repository, and that module's unit tests must fail.
// A mutant the tests do not notice "survives". The score (killed / all) must reach the stored ratchet in
// test/mutation.json, which never drops below the 80% the factory asks of its own users.
//   npm run test:mutation                  all modules
//   npm run test:mutation -- decide.ts     some modules
//   npm run test:mutation -- --update      raise the stored scores to what was measured
import { spawn } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { listMutants } = await import(join(root, "planning.ts"));
const policyFile = join(root, "test/mutation.json");
const policy = JSON.parse(readFileSync(policyFile, "utf8"));
const update = process.argv.includes("--update");
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const modules = Object.keys(policy.modules).filter((m) => !only.length || only.includes(m));

const jobs = modules.flatMap((m) => listMutants(root, [m], Infinity).map((mu) => ({ ...mu, tests: policy.modules[m].tests })));
const lanes = Math.max(1, Math.min(availableParallelism(), 8));
console.log(`${jobs.length} mutants in ${modules.length} modules, ${lanes} at a time`);

const copy = () => { const d = mkdtempSync(join(tmpdir(), "pf-mut-")); cpSync(root, d, { recursive: true, filter: (s) => !/\/(\.git|node_modules|coverage|docs)(\/|$)/.test(s.slice(root.length)) }); return d; };
const runTests = (cwd, tests) => new Promise((done) => {
  const p = spawn(process.execPath, ["--test", "--test-reporter=dot", ...tests], { cwd, stdio: "ignore", env: { ...process.env, PI_FACTORY_TESTING: "1" } });
  const t = setTimeout(() => p.kill("SIGKILL"), 60_000);   // a mutant that makes the tests hang is noticed too
  p.on("close", (code) => { clearTimeout(t); done(code); });
});

const result = Object.fromEntries(modules.map((m) => [m, { mutants: 0, killed: 0, survivors: [] }]));
let next = 0, done = 0;
async function lane() {
  const dir = copy();
  try {
    while (next < jobs.length) {
      const mu = jobs[next++]; const path = join(dir, mu.file); const original = readFileSync(path, "utf8");
      const lines = original.split("\n"); lines[mu.line - 1] = mu.after; writeFileSync(path, lines.join("\n"));
      const code = await runTests(dir, mu.tests);
      writeFileSync(path, original);
      const r = result[mu.file]; r.mutants++;
      if (code !== 0) r.killed++; else r.survivors.push(`${mu.file}:${mu.line} ${mu.name}: ${mu.before.slice(0, 100)}`);
      if (++done % 25 === 0) console.log(`${done}/${jobs.length}`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
await Promise.all(Array.from({ length: lanes }, lane));

const pct = (r) => (r.mutants ? Math.floor((1000 * r.killed) / r.mutants) / 10 : 100);
const problems = [];
const rows = modules.map((m) => {
  const r = result[m]; const got = pct(r); const floor = Math.max(policy.minimum, policy.modules[m].score);
  if (got < floor) problems.push(`${m}: mutation score ${got}% is below ${floor}%`);
  if (update) policy.modules[m].score = Math.max(policy.modules[m].score, Math.floor(got));   // whole numbers: a timing-dependent mutant does not fail CI
  return `| ${m} | ${r.mutants} | ${r.killed} | ${got} | ${floor} |`;
});
const survivors = modules.flatMap((m) => result[m].survivors);
const text = [`## Mutation score`, "", "| module | mutants | killed | score % | floor % |", "|---|---|---|---|---|", ...rows, "",
  `### Survivors (${survivors.length})`, "", ...(survivors.length ? survivors.map((s) => `- \`${s}\``) : ["- none"]), "",
  problems.length ? `### Failures\n\n${problems.map((p) => `- ${p}`).join("\n")}\n` : "Mutation policy: met.\n"].join("\n");
console.log(`\n${text}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
if (update) { writeFileSync(policyFile, JSON.stringify(policy, null, 2) + "\n"); console.log("Stored scores raised in test/mutation.json."); }
process.exit(problems.length && !update ? 1 : 0);
