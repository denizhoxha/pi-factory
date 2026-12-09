// Makes scripts/sample-flow: real runs of the harness on a project with a company flow (factory/flow.json, issues #47 and
// #48), so the documentation can show a custom flow in the window. The harness, its checks, the hooks, git and the gates are
// the real ones; the workers are the scripted fake pi of the tests (test/fixtures/fake-pi.mjs), not a model.
//   planning/  planning stopped at the contract, where the company's own check refuses it
//   build/     an approved plan of two milestones, run: M1 delivered, M2 stopped by the company's beforeCommit hook
//   refused/   a flow that leaves out the test check, refused before planning starts
//   adapt/     /factory adapt (#50) on BMad docs and a company's way of shipping, waiting for approval
// Usage: node --experimental-strip-types scripts/sample-flow.mjs   (then scripts/flow-shots.mjs)
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const F = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.PI_FACTORY_DB = join(mkdtempSync(join(tmpdir(), 'pf-db-')), 'metrics.db');   // never the machine's own metrics store
const { project, write, starter, CONTRACT } = await import(`${F}/test/helpers.ts`);
const { loadHarness, useFakeWorker } = await import(`${F}/test/harness/fake-pi.ts`);
const { startFlow, RESOLVED } = await import(`${F}/flow.ts`);
const OUT = join(F, 'scripts/sample-flow');

// ACME's flow: its own interview and privacy skill, a contract check, a budget check before the plan is accepted, a licence
// check before every delivery commit, a chat notice when a milestone is delivered, and a secret scan in every milestone.
const ACME = {
  extends: 'standard@1.0.0', title: 'ACME delivery',
  stages: [
    { id: 'interview', prompt: 'acme-interview.md', skills: ['tools/skills/acme-privacy'] },
    { id: 'contract', checks: [{ run: "grep -q '^## Data owner' factory/CONTRACT.md", about: 'CONTRACT.md names a data owner' }] },
    { id: 'plan', beforeAccept: [{ run: 'node tools/acme/budget.mjs', about: "the plan stays within ACME's token budget" }] },
  ],
  hooks: {
    beforeCommit: [{ run: 'node tools/acme/licences.mjs', about: 'every source file carries the ACME licence header' }],
    on: { delivered: ['echo "would post to #acme-builds: $FACTORY_EVENT"'] },
  },
  pipeline: { add: [{ id: 'secrets', title: 'Secret scan', kind: 'command', run: "! grep -rnE 'API_KEY|password=' src", blocking: true, fixCycles: 0 }] },
};
const company = {
  'factory/flow.json': JSON.stringify(ACME, null, 2) + '\n',
  'factory/stages/acme-interview.md': '# Planning stage 1: the ACME interview\n\nIdea: {idea}\n\nAsk the ACME way: who owns the data, who uses it, and what must never leave the building. One question at a time.\n',
  'tools/skills/acme-privacy/SKILL.md': '---\nname: acme-privacy\ndescription: Ask about personal data the ACME way.\n---\nFor every piece of data, ask who owns it and how long it is kept.\n',
  'tools/acme/budget.mjs': 'import { readFileSync } from "node:fs";\nconst p = JSON.parse(readFileSync("factory/plan.json", "utf8"));\nconst ok = (p.cap?.runTokens || 0) <= 500000; console.log(ok ? "within budget" : "over ACME budget"); process.exit(ok ? 0 : 1);\n',
  'tools/acme/licences.mjs': 'import { readdirSync, readFileSync } from "node:fs";\nconst bad = readdirSync("src").filter((f) => !readFileSync("src/" + f, "utf8").startsWith("// SPDX-License-Identifier: ACME-1.0"));\nfor (const f of bad) console.log(`src/${f}: no ACME licence header`);\nprocess.exit(bad.length ? 1 : 0);\n',
};
const keep = (dir, name, paths) => {
  const out = join(OUT, name); rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  for (const p of paths) { try { cpSync(join(dir, p), join(out, p), { recursive: true }); } catch { /* not made in this run */ } }
  for (const p of ['factory/.sessions', 'factory/.snapshots', 'factory/.approved', 'factory/.accepted', 'factory/sessions.jsonl']) rmSync(join(out, p), { recursive: true, force: true });
  // Paths of the temporary folder are not part of the sample.
  for (const p of ['factory/progress.jsonl', 'factory/agents.jsonl', 'factory/planning.json']) {
    try { writeFileSync(join(out, p), readFileSync(join(out, p), 'utf8').split(dir).join('.')); } catch { /* not there */ }
  }
};
const IDEA = 'A small expense tracker: add an expense, list them, and total a month.';

// 1. Planning, up to the contract.
{
  const dir = project(company);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory(`new --product ${IDEA}`, c);
  write(dir, { 'factory/draft/DECISIONS.md': '## Decisions\n1. Plain JavaScript, no framework.\n2. Expenses are kept in a JSON file.\n3. Amounts are cents.\n## Out of scope\nCurrencies.\n## Anti-goals\nNo account system.\n## Open questions\nNone\n' });
  await f.factory('next', c);
  write(dir, { 'factory/CONTRACT.md': CONTRACT.replace('# Contract', '# Contract: expense tracker') });
  await f.factory('next', c);
  console.log('planning:', f.notes.at(-1)?.text);
  keep(dir, 'planning', ['factory', 'tools']);
}

// 2. A build under the company flow.
{
  const gate = (file, want) => `import { readFileSync, existsSync } from "node:fs";\nconst ok = existsSync("${file}") && readFileSync("${file}", "utf8").includes(${JSON.stringify(want)}); console.log(ok ? "✓ ${file}" : "FAIL ${file}"); process.exit(ok ? 0 : 1);\n`;
  const M = [['M1', 'Add and list expenses', 'src/expenses.js', 'export const add'], ['M2', 'Total a month', 'src/total.js', 'export const total']];
  const plan = {
    name: 'Expenses', contract: 'factory/CONTRACT.md', flow: 'factory/flow.json',
    approved: ['factory/CONTRACT.md', 'factory/plan.json', 'factory/acceptance/**', 'tools/**'], locked: ['factory/**', 'tools/**'],
    maxAttempts: 2, parallel: 2, budget: { minutes: 15, tokens: 30000, turns: 40, maxOverruns: 2 }, cap: { runTokens: 300000 }, ...starter(), tryout: { kind: 'none' },
    pipeline: [{ id: 'lint', title: 'Lint', kind: 'command', run: 'node --check src/*.js', blocking: true }],
    milestones: M.map(([id, goal, file]) => ({ id, goal, gate: `node factory/acceptance/${id.toLowerCase()}.test.mjs`, steps: [{ id: file.split('/').pop().replace('.js', ''), goal, files: [file] }] })),
    humanGates: ['the totals read well'],
  };
  const dir = project({ ...company, 'factory/plan.json': JSON.stringify(plan, null, 2) + '\n', 'factory/CONTRACT.md': CONTRACT.replace('# Contract', '# Contract: expense tracker') + '\n## Data owner\nThe finance team.\n',
    ...Object.fromEntries(M.map(([id, , file, want]) => [`factory/acceptance/${id.toLowerCase()}.test.mjs`, gate(file, want)])), 'tools/lint.mjs': 'process.exit(0);\n' });
  writeFileSync(join(dir, RESOLVED), JSON.stringify(startFlow(dir, 'new').flow, null, 1) + '\n');
  // M1's worker writes the licence header, M2's forgets it: the company's hook stops M2 before its delivery commit.
  useFakeWorker([
    { match: '^Step M1/', write: { 'src/expenses.js': '// SPDX-License-Identifier: ACME-1.0\nexport const add = (list, e) => [...list, e];\n' }, text: 'DONE', tokens: 1900, sleepMs: 800 },
    { match: '^Step M2/', write: { 'src/total.js': 'export const total = (list) => list.reduce((a, e) => a + e.cents, 0);\n' }, text: 'DONE', tokens: 1500, sleepMs: 800 },
  ], dir);
  const f = await loadHarness();
  await f.factory('approve', f.ctx(dir, { hasUI: true }));
  await f.factory('run', f.ctx(dir));
  await new Promise((r) => setTimeout(r, 1500));   // the delivered notice runs in the background
  console.log('build:', f.notes.at(-1)?.text);
  keep(dir, 'build', ['factory', 'tools', 'src']);
}

// 3. A flow that leaves out the test check.
{
  const std = JSON.parse(readFileSync(join(F, 'flows/standard/flow.json'), 'utf8'));
  const dir = project({ 'factory/flow.json': JSON.stringify({ title: 'Lean', stages: std.stages.filter((s) => s.id !== 'testcheck') }, null, 2) + '\n' });
  const f = await loadHarness();
  await f.factory(`new --product ${IDEA}`, f.ctx(dir));
  console.log('refused:', f.notes.at(-1)?.text);
  keep(dir, 'refused', ['factory']);
}

// 4. AI adapt (#50): the scripted model maps BMad and Acme's way of shipping; the engine checks the mapping and the pack.
{
  const { MAPPING_BMAD, packFiles, under } = await import(`${F}/test/fixtures/adapt/sample.ts`);
  const dir = project({ 'docs/bmad-method.md': readFileSync(join(F, 'test/fixtures/adapt/bmad-method.md'), 'utf8'), 'docs/how-we-ship.md': readFileSync(join(F, 'test/fixtures/adapt/how-we-ship.md'), 'utf8') });
  useFakeWorker([{ match: '^You are mapping a way of working', text: MAPPING_BMAD },
    { match: '^You are writing the flow pack', write: under('factory/adapt/pack/acme-bmad', packFiles('acme-bmad', 'bmad@7.2.1')), text: 'DONE' }], dir);
  const f = await loadHarness();
  await f.factory('adapt acme-bmad docs/bmad-method.md docs/how-we-ship.md', f.ctx(dir));
  console.log('adapt:', f.notes.at(-1)?.text.split('\n')[0]);
  keep(dir, 'adapt', ['factory']);
}
process.exit(0);
