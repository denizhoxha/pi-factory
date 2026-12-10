// Makes scripts/sample-graph-project: a real run of the harness on a small plan that uses `needs` on milestones and on stages
// (issue #2), so the documentation can show milestones built at the same time. The harness, git, the gates and the stages are the
// real ones; the workers and reviewers are the scripted fake pi of the tests (test/fixtures/fake-pi.mjs), not a model.
// Usage: node --experimental-strip-types scripts/sample-graph.mjs   (then scripts/doc-shots.mjs scripts/sample-graph-project <out>)
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const F = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.PI_FACTORY_DB = join(mkdtempSync(join(tmpdir(), 'pf-db-')), 'metrics.db');   // never the machine's own metrics store
process.env.PI_FACTORY_HOME = mkdtempSync(join(tmpdir(), 'pf-home-'));   // nor the person's own settings (#110)
const { project, starter, CONTRACT } = await import(`${F}/test/helpers.ts`);
const { loadHarness, useFakeWorker } = await import(`${F}/test/harness/fake-pi.ts`);

const gate = (file, want) => `import { readFileSync, existsSync } from "node:fs";
const ok = existsSync("${file}") && readFileSync("${file}", "utf8").includes(${JSON.stringify(want)}); console.log(ok ? "✓ ${file}" : "FAIL ${file}"); process.exit(ok ? 0 : 1);
`;
const M = [
  ['M1', 'Notes: add, list and delete', 'src/notes.js', [], 'export const add'],
  ['M2', 'Save notes to a file and load them again', 'src/store.js', ['M1'], 'export const save'],
  ['M3', 'Search notes by word', 'src/search.js', ['M1'], 'export const search'],
  ['M4', 'Command line: add, list, find', 'src/cli.js', ['M2', 'M3'], 'process.argv'],
];
const plan = {
  name: 'Notes', contract: 'factory/CONTRACT.md',
  approved: ['factory/CONTRACT.md', 'factory/plan.json', 'factory/acceptance/**', 'tools/**'], locked: ['factory/**', 'tools/**'],
  maxAttempts: 2, parallel: 3, budget: { minutes: 15, tokens: 30000, turns: 40, maxOverruns: 2 }, cap: { runTokens: 400000 },
  ...starter(), tryout: { kind: 'cli', examples: [{ title: 'list', run: 'node src/cli.js list', expect: 'notes' }] },
  pipeline: [
    { id: 'lint', title: 'Lint', kind: 'command', run: 'node --check src/*.js', blocking: true, needs: [] },
    { id: 'review', title: 'Review', kind: 'agent', prompt: 'review.md', blocking: true, needs: [] },
    { id: 'e2e', title: 'End to end', kind: 'command', run: 'node tools/e2e.mjs {milestone}', blocking: true, needs: ['lint', 'review'] },
    { id: 'security', title: 'Security', kind: 'agent', prompt: 'security.md', blocking: false, needs: [] },
  ],
  milestones: M.map(([id, goal, file, needs]) => ({ id, goal, gate: `node factory/acceptance/${id.toLowerCase()}.test.mjs`, needs,
    steps: [{ id: file.split('/').pop().replace('.js', ''), goal, files: [file] }] })),
  humanGates: ['the command line reads well'],
};
const dir = project({
  'factory/plan.json': JSON.stringify(plan, null, 2) + '\n', 'factory/CONTRACT.md': CONTRACT,
  ...Object.fromEntries(M.map(([id, , file, , want]) => [`factory/acceptance/${id.toLowerCase()}.test.mjs`, gate(file, want)])),
  'tools/lint.mjs': 'process.exit(0);\n', 'tools/e2e.mjs': 'console.log("✓ end to end: " + process.argv[2]);\n',
});
// Scripted workers: M2 and M3 take a while, so they are visibly built at the same time. Reviewers find nothing.
useFakeWorker([
  ...M.map(([id, goal, file, , want], i) => ({ match: `^Step ${id}/`, write: { [file]: `// ${goal}\n${want} = () => {};\n` }, text: 'DONE', tokens: 1800 + 400 * i, sleepMs: id === 'M2' || id === 'M3' ? 6000 : 1500 })),
  { match: '^You are the reviewer', text: 'OK', tokens: 600, sleepMs: 1200 },
  { match: '^You are the security reviewer', text: 'NOTE: notes are stored in plain text', tokens: 500, sleepMs: 1500 },
], dir);
const f = await loadHarness();
await f.factory('approve', f.ctx(dir, { hasUI: true }));
await f.factory('run', f.ctx(dir));
console.log(f.notes.at(-1)?.text);

const out = join(F, 'scripts/sample-graph-project'); rmSync(out, { recursive: true, force: true }); mkdirSync(join(out, 'factory'), { recursive: true });
for (const p of ['factory/plan.json', 'factory/CONTRACT.md', 'factory/acceptance', 'factory/progress.jsonl', 'factory/agents.jsonl', 'factory/evidence', 'src', 'tools']) cpSync(join(dir, p), join(out, p), { recursive: true });
// Paths of the temporary folder are not part of the sample.
for (const p of ['factory/progress.jsonl', 'factory/agents.jsonl']) {
  const t = execFileSync('cat', [join(out, p)], { encoding: 'utf8' }).split(dir).join('.');
  writeFileSync(join(out, p), t);
}
writeFileSync(join(out, 'README.md'), `# Sample project for the graph pictures (issue #2)

A real run of the harness on a plan with \`needs\` on milestones and on stages: the harness, git, the gates and the stages are real;
the workers and reviewers are the scripted fake pi of the tests, not a model. Made by \`scripts/sample-graph.mjs\`.

    node --experimental-strip-types scripts/doc-shots.mjs scripts/sample-graph-project /tmp/shots
`);
console.log('written to', out);
process.exit(0);
