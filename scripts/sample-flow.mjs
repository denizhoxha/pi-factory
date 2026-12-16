// Makes scripts/sample-flow: real runs of the harness on a project with a company flow (factory/flow.json, issues #47 and
// #48), so the documentation can show a custom flow in the window. The harness, its checks, the hooks, git and the gates are
// the real ones; the workers are the scripted fake pi of the tests (test/fixtures/fake-pi.mjs), not a model.
//   planning/  planning stopped at the contract, where the company's own check refuses it
//   build/     an approved plan of two milestones, run: M1 delivered, M2 stopped by the company's beforeCommit hook
//   refused/   a flow that leaves out the test check, refused before planning starts
//   adapt/     /factory adapt (#50) on Agile docs and a company's way of shipping, waiting for approval
//   agile/      planning with the tests' pack agile@7.2.1 (#49), at the Stories stage, with its sample stories
//   pack/      a company pack fetched from a git tag named in flowSources (#51), on top of agile@7.2.1
//   signoff/   a flow with sign-offs (#113): the plan waits for the architect, M1 is delivered with the security engineer's
//              answer, M2 waits for it. Its window/ folder holds what the harness sent the window at three moments
//   pinned/    /factory adapt, approved and pinned (#110, #111). Its window/ folder holds what the harness sent the window
//              with the publish rehearsal, and in the same project without factory/adapt/, where the Flow list asks
//   calc/      one project from the interview to a build (#118 to #123, downloads): the interview's buttons, two rounds of the
//              test check and an accepted rate, the plan's downloads, a failed model call, a review without a verdict.
//              Its window/ folder holds what the harness sent the window at six moments
//   paths/     a bug fix that is more than a fix (#278): a project with tests of its own, where the note names five files.
//              The harness offers the light plan; taken, the light note with two requirements and two tests is ready to
//              approve. Then the level of thinking is set (#280). Its window/ folder holds what the harness sent the
//              window at these three moments
//   stops/     the moments a run stops for the person (docs/when-it-stops.html): eight runs of one small project, each
//              ending where the window asks. Its window/ folder holds what the harness sent the window then
//   go/        a Go service with the go-service bundle (#136) in an empty folder: the scaffold is written and proven, then
//              the worker lets the domain import an adapter and the layer check turns M1 red. Needs go and the bundle's
//              tools (npm run bundle-tools). Its window/ folder holds what the harness sent the window then
//   java/      the same with the java-service bundle (#137): a Maven project from the scaffold, then the domain uses an
//              adapter and the layer check turns M1 red. Needs a JDK 21, Maven and the bundle's tools
//   react/     a React app with the react-spa bundle (#138) from the scaffold: one feature imports another, and the layer
//              check turns M1 red although the Vitest gate passes. Needs the bundle's tools
//   lit/       Web Components with the lit-components bundle (#139) from the scaffold: a component fetches its data from a
//              service itself, and the layer check turns M1 red although its browser test passes. Needs the bundle's tools
// Usage: node --experimental-strip-types scripts/sample-flow.mjs [name…]   (then scripts/flow-shots.mjs)
//   With names, only those samples are made again: node scripts/sample-flow.mjs signoff pinned
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const F = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.PI_FACTORY_DB = join(mkdtempSync(join(tmpdir(), 'pf-db-')), 'metrics.db');   // never the machine's own metrics store
process.env.PI_FACTORY_HOME = mkdtempSync(join(tmpdir(), 'pf-home-'));   // nor the person's own settings (#110)
// The samples' base pack is the tests' one (test/fixtures/packs/agile): they fetch it as a project fetches any pack, from a
// git repository that the settings name. In the samples that repository is written as a made-up address.
const EXAMPLES = mkdtempSync(join(tmpdir(), 'pf-packs-')); const EXAMPLES_AS = 'github.com/agile-example/factory-pack';
cpSync(join(F, 'test/fixtures/packs/agile'), join(EXAMPLES, 'agile'), { recursive: true });
execSync('git init -q -b main && git add -A && git -c user.email=you@example.com -c user.name=you commit -qm agile && git tag agile-v7.2.1', { cwd: EXAMPLES });
const { project, write, starter, CONTRACT } = await import(`${F}/test/helpers.ts`);
const { loadHarness, openWindow, useFakeWorker } = await import(`${F}/test/harness/fake-pi.ts`);
const { startFlow, RESOLVED } = await import(`${F}/src/flow/flow.ts`);
mkdirSync(process.env.PI_FACTORY_HOME, { recursive: true });   // the settings folder the harness reads, whichever import set it last
writeFileSync(join(process.env.PI_FACTORY_HOME, 'config.json'), JSON.stringify({ flowSources: { agile: `git:${EXAMPLES}#agile-v7.2.1` } }));
const OUT = join(F, 'scripts/sample-flow');
const only = process.argv.slice(2); const want = (name) => !only.length || only.includes(name);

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
  // The pack's temporary repository is written as a made-up address.
  let packs = []; try { packs = readdirSync(join(out, 'tools/flow')); } catch { /* the sample installs no pack */ }
  for (const id of packs) {
    const o = join(out, 'tools/flow', id, '.origin.json'); try { writeFileSync(o, readFileSync(o, 'utf8').split(EXAMPLES).join(EXAMPLES_AS)); } catch { /* no origin record */ }
  }
  // Paths of the temporary folder are not part of the sample.
  for (const p of ['factory/progress.jsonl', 'factory/agents.jsonl', 'factory/planning.json']) {
    try { writeFileSync(join(out, p), readFileSync(join(out, p), 'utf8').split(realpathSync(dir)).join('.').split(dir).join('.')); } catch { /* not there */ }
  }
};
// Nothing of the machine a sample was made on belongs in it: the temporary folder is written as `as`, the OS user as "you".
// The metrics store and the settings folder of this script are temporary ones; they are written as the places a person has them.
// The tools of a bundle are linked from this repository's cache: a stack trace names them where a project has node_modules.
const TOOL_CACHE = new RegExp(`(?:(?:\\.\\./)+|/)${F.replace(/^\//, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/\\.cache/bundle-tools/[\\w-]+/node_modules`, 'g');
const scrub = (text, dir, as) => text.replace(TOOL_CACHE, 'node_modules').split(realpathSync(dir)).join(as).split(dir).join(as).split(process.env.PI_FACTORY_DB).join('~/.pi-factory/metrics.db')
  .split(EXAMPLES).join(EXAMPLES_AS).split(process.env.PI_FACTORY_HOME).join('~/.pi-factory').split(userInfo().username).join('you');
const scrubFiles = (at, dir, as) => {
  for (const n of readdirSync(at)) {
    const p = join(at, n); if (statSync(p).isDirectory()) { scrubFiles(p, dir, as); continue; }
    const text = readFileSync(p, 'utf8'); const clean = scrub(text, dir, as); if (clean !== text) writeFileSync(p, clean);
  }
};
/** What the harness sent the window at one moment (the messages `window.__factory` receives), kept for scripts/flow-shots.mjs. */
// It is written by writeWindows, after keep() has made the sample's folder anew.
const moments = [];
const keepWindow = (...a) => moments.push(a);
const writeWindows = () => { for (const a of moments.splice(0)) writeWindow(...a); };
const writeWindow = (name, moment, msgs, dir, as) => {
  const text = scrub(JSON.stringify(msgs, null, 1), dir, as);
  const left = text.match(/(?<![\w.-])\/(Users|home|var\/folders|private|tmp)\/[^"\\ ]*/);   // at the root, not inside a project path like src/pages/home/
  if (left) throw new Error(`${name}/window/${moment}.json still names a folder of this machine: ${left[0]}`);
  mkdirSync(join(OUT, name, 'window'), { recursive: true }); writeFileSync(join(OUT, name, 'window', `${moment}.json`), text + '\n');
};
const IDEA = 'A small expense tracker: add an expense, list them, and total a month.';

// 1. Planning, up to the contract.
if (want('planning')) {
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
if (want('build')) {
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
if (want('refused')) {
  const std = JSON.parse(readFileSync(join(F, 'flows/standard/flow.json'), 'utf8'));
  const dir = project({ 'factory/flow.json': JSON.stringify({ title: 'Lean', stages: std.stages.filter((s) => s.id !== 'testcheck') }, null, 2) + '\n' });
  const f = await loadHarness();
  await f.factory(`new --product ${IDEA}`, f.ctx(dir));
  console.log('refused:', f.notes.at(-1)?.text);
  keep(dir, 'refused', ['factory']);
}

// 4. AI adapt (#50): the scripted model maps Agile and Acme's way of shipping; the engine checks the mapping and the pack.
if (want('adapt')) {
  const { MAPPING_AGILE, packFiles, under } = await import(`${F}/test/fixtures/adapt/sample.ts`);
  const dir = project({ 'docs/agile-method.md': readFileSync(join(F, 'test/fixtures/adapt/agile-method.md'), 'utf8'), 'docs/how-we-ship.md': readFileSync(join(F, 'test/fixtures/adapt/how-we-ship.md'), 'utf8') });
  useFakeWorker([{ match: '^You are mapping a way of working', text: MAPPING_AGILE },
    { match: '^You are writing the flow pack', write: under('factory/adapt/pack/acme-agile', packFiles('acme-agile', 'agile@7.2.1')), text: 'DONE' }], dir);
  const f = await loadHarness();
  await f.factory('adapt acme-agile docs/agile-method.md docs/how-we-ship.md', f.ctx(dir));
  console.log('adapt:', f.notes.at(-1)?.text.split('\n')[0]);
  keep(dir, 'adapt', ['factory']);
}
// 5. The Agile pack (#49): Clarify and Architecture accepted, the product owner's stories pass the import check.
if (want('agile')) {
  const shop = join(F, 'test/fixtures/packs/agile/examples/shop/in');
  const dir = project({});
  cpSync(join(shop, '_agile-output'), join(dir, '_agile-output'), { recursive: true });
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory('new --flow agile@7.2.1 --product A tiny shop: list products, add them to a cart, check out.', c);
  write(dir, { 'factory/draft/DECISIONS.md': '## Decisions\n1. A web page and a small JSON API.\n2. Prices are cents.\n3. Products come from a JSON file.\n## Out of scope\nPayments.\n## Anti-goals\nNo accounts.\n## Open questions\nNone\n' });
  await f.factory('next', c);   // Clarify -> Architecture
  await f.factory('next', c);   // Architecture -> Stories
  await f.emit('agent_settled', {}, c);   // pi ends its turn: the stage's checks run on the stories
  console.log('agile:', f.notes.map((n) => n.text.split('\n')[0]).join(' | '));
  keep(dir, 'agile', ['factory', '_agile-output']);
}

// 6. A company pack from git (#51): the project names acme-agile@1.0.0 and where it comes from; acme-agile extends agile@7.2.1.
if (want('pack')) {
  const { packFiles } = await import(`${F}/test/fixtures/adapt/sample.ts`);
  const dir = project({ 'factory/flow.json': JSON.stringify({ extends: 'acme-agile@1.0.0', flowSources: { 'acme-agile': 'git:../acme-factory-packs#v1.0.0' } }, null, 2) + '\n' });
  const repo = join(dir, '..', 'acme-factory-packs'); rmSync(repo, { recursive: true, force: true }); mkdirSync(repo, { recursive: true });
  for (const [p, text] of Object.entries(packFiles('acme-agile', 'agile@7.2.1'))) { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), text); }
  const { execSync } = await import('node:child_process');
  execSync('git init -q && git add -A && git -c user.email=acme@example.com -c user.name=acme commit -qm "acme-agile 1.0.0" && git tag v1.0.0', { cwd: repo });
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory('new --product A tiny shop: list products, add them to a cart, check out.', c);
  console.log('pack:', f.notes.map((n) => n.text.split('\n')[0]).join(' | '));
  keep(dir, 'pack', ['factory', 'tools']);
  // The copy of agile@7.2.1 is the tests' pack, byte for byte: its skills are left out of the sample to keep it small.
  rmSync(join(OUT, 'pack/tools/flow/agile/skills'), { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
}

// 7. Sign-offs (#113): ACME's flow asks the architect before the plan is approved, the security engineer before each
// milestone is committed, and the product owner before the run is done. The answers are given as the window sends them.
if (want('signoff')) {
  const gate = (file, want) => `import { readFileSync, existsSync } from "node:fs";\nconst ok = existsSync("${file}") && readFileSync("${file}", "utf8").includes(${JSON.stringify(want)}); console.log(ok ? "✓ ${file}" : "FAIL ${file}"); process.exit(ok ? 0 : 1);\n`;
  const M = [['M1', 'Add and list expenses', 'src/expenses.js', 'export const add'], ['M2', 'Total a month', 'src/total.js', 'export const total']];
  const flow = { extends: 'standard@1.0.0', title: 'ACME delivery', signoffs: [
    { id: 'architecture', title: 'Architecture sign-off', when: 'planning', role: 'architect' },
    { id: 'security-review', title: 'Security review', when: 'milestone', role: 'security engineer', fields: [{ id: 'reviewer', label: 'Reviewer', required: true }, { id: 'ticket', label: 'Ticket' }] },
    { id: 'po-validation', title: 'Product owner validation', when: 'run', role: 'product owner' },
  ] };
  const plan = {
    name: 'Expenses', contract: 'factory/CONTRACT.md', flow: 'factory/flow.json',
    approved: ['factory/CONTRACT.md', 'factory/plan.json', 'factory/acceptance/**', 'tools/**'], locked: ['factory/**', 'tools/**'],
    maxAttempts: 2, parallel: 2, budget: { minutes: 15, tokens: 30000, turns: 40, maxOverruns: 2 }, cap: { runTokens: 300000 }, ...starter(), tryout: { kind: 'none' },
    pipeline: [{ id: 'lint', title: 'Lint', kind: 'command', run: 'node --check src/*.js', blocking: true }, { id: 'review', title: 'Review', kind: 'agent', prompt: 'review.md', blocking: true }],
    milestones: M.map(([id, goal, file]) => ({ id, goal, gate: `node factory/acceptance/${id.toLowerCase()}.test.mjs`, steps: [{ id: file.split('/').pop().replace('.js', ''), goal, files: [file] }] })),
    humanGates: ['the totals read well'],
  };
  // The two model names are made up: they show how the Metrics tab splits the numbers (#105). The sessions are the scripted fake pi.
  const dir = project({ 'factory/flow.json': JSON.stringify(flow, null, 2) + '\n', 'factory/plan.json': JSON.stringify(plan, null, 2) + '\n', 'factory/CONTRACT.md': CONTRACT.replace('# Contract', '# Contract: expense tracker'),
    'factory/settings.json': JSON.stringify({ models: { worker: 'example/coder-small', reviewer: 'example/reviewer-large' } }, null, 1) + '\n',
    ...Object.fromEntries(M.map(([id, , file, want]) => [`factory/acceptance/${id.toLowerCase()}.test.mjs`, gate(file, want)])), 'tools/lint.mjs': 'process.exit(0);\n' });
  writeFileSync(join(dir, RESOLVED), JSON.stringify(startFlow(dir, 'new').flow, null, 1) + '\n');
  useFakeWorker([
    { match: '^Step M1/', write: { 'src/expenses.js': '// Expenses are kept as a list; amounts are cents.\nexport const add = (list, e) => [...list, e];\nexport const list = (all, month) => all.filter((e) => e.month === month);\n' }, text: 'DONE: wrote src/expenses.js', tokens: 1900, sleepMs: 800 },
    { match: '^Step M2/', write: { 'src/total.js': '// The total of a month, in cents.\nexport const total = (list) => list.reduce((a, e) => a + e.cents, 0);\n' }, text: 'DONE: wrote src/total.js', tokens: 1500, sleepMs: 800 },
    { match: '^You are the reviewer', text: 'NOTE: src — amounts are not checked to be whole cents; the contract does not ask for it.\nOK', tokens: 600, sleepMs: 600 },
  ], dir);
  const AS = '~/code/expenses';
  const f = await loadHarness(); const win = await openWindow(f, dir);
  // The plan waits for the architect: the Approval tab, with the card above the button.
  await win.msg({ type: 'approval' });
  keepWindow('signoff', 'approval', [{ state: win.state() }, { approval: win.pushed().findLast((m) => m.approval).approval }], dir, AS);
  await win.msg({ type: 'signoff', id: 'architecture', decision: 'approve', fields: {}, note: 'One process, one JSON file. Fine for this size.' });
  await f.factory('approve', win.ctx);
  await f.factory('run', win.ctx);
  // M1 waits for the security engineer; with the answer it is committed, and M2 is built and waits in its turn.
  await win.msg({ type: 'signoff', id: 'security-review', milestone: 'M1', decision: 'approve', fields: { reviewer: 'Ana Ruiz', ticket: 'SEC-41' }, note: 'Read the changes. No personal data is stored.' });
  await new Promise((r) => setTimeout(r, 500));
  await win.msg({ type: 'metrics', scope: 'project' });
  const build = [{ state: win.state() }];
  for (const [milestone, stage] of [['M2', 'build'], ['M2', 'gate'], ['M2', 'review'], ['M1', 'signoff']]) { await win.msg({ type: 'evidence', milestone, stage }); build.push({ evidence: win.pushed().at(-1).evidence }); }
  keepWindow('signoff', 'build', build, dir, AS);
  keepWindow('signoff', 'metrics', [{ state: win.state() }, { metrics: win.pushed().findLast((m) => m.metrics).metrics }], dir, AS);
  console.log('signoff:', f.notes.at(-1)?.text.split('\n')[0]);
  win.close();
  keep(dir, 'signoff', ['factory', 'src']);
  writeWindows();
  scrubFiles(join(OUT, 'signoff'), dir, AS);
}

// 8. An adapted pack, pinned (#110, #111): the scripted model of sample 4, then a person's approval. The window is asked to
// rehearse publishing it. The second moment is the same project as a colleague's clone has it: tools/flow/ with the pack,
// without the adapt run's working folder, so the Start tab only asks which flow to plan with.
if (want('pinned')) {
  const { MAPPING_AGILE, packFiles, under } = await import(`${F}/test/fixtures/adapt/sample.ts`);
  const dir = project({ 'docs/agile-method.md': readFileSync(join(F, 'test/fixtures/adapt/agile-method.md'), 'utf8'), 'docs/how-we-ship.md': readFileSync(join(F, 'test/fixtures/adapt/how-we-ship.md'), 'utf8') });
  useFakeWorker([{ match: '^You are mapping a way of working', text: MAPPING_AGILE },
    { match: '^You are writing the flow pack', write: under('factory/adapt/pack/acme-agile', packFiles('acme-agile', 'agile@7.2.1')), text: 'DONE' }], dir);
  const AS = '~/code/shop';
  const f = await loadHarness(); const win = await openWindow(f, dir);
  await f.factory('adapt acme-agile docs/agile-method.md docs/how-we-ship.md', win.ctx);
  await f.factory('adapt approve', win.ctx);
  await win.msg({ type: 'adapt-publish', target: 'github.com/acme/factory-packs', go: false });
  keepWindow('pinned', 'publish', [{ state: win.state() }, { adaptPublish: win.pushed().findLast((m) => m.adaptPublish).adaptPublish }], dir, AS);
  console.log('pinned:', f.notes.at(-1)?.text.split('\n')[0]);
  keep(dir, 'pinned', ['factory', 'tools', 'docs']);
  rmSync(join(OUT, 'pinned/tools/flow/agile/skills'), { recursive: true, force: true });   // the pack's skills, as in pack/
  rmSync(join(dir, 'factory/adapt'), { recursive: true, force: true });
  await f.factory('ui', win.ctx);
  keepWindow('pinned', 'start', [{ state: win.state() }], dir, AS);
  win.close();
  writeWindows();
  scrubFiles(join(OUT, 'pinned'), dir, AS);
}
// 9. One project from the interview to a build, for the parts of the window that came with #118 to #123 and the plan's
// downloads. The model is the scripted fake pi; the questions are asked with the harness's own ask_human tool and answered
// as the window answers them. The two files "from outside" are served from a table in this script: nothing reaches the network.
//   interview    the second question waits, with the interview's two buttons (#118)
//   testcheck    two rounds on the same reference, the second under the required rate (#120, #121)
//   approval     the plan with its downloads and the accepted rate, before it is approved
//   limits       the approved plan, for the Limits form of the Pipeline tab (#123)
//   model-error  the run stopped because the worker's model call failed (#119)
//   review       after Try again: M1 is built, and its reviewer ended without a verdict (#122)
if (want('calc')) {
  const { tgzOf, fakeWeb } = await import(`${F}/test/helpers.ts`);
  const { sha256 } = await import(`${F}/src/plan/downloads.ts`);
  const AS = '~/code/calc';
  const IDEA_CALC = 'A calculator in the browser: add, subtract, and keep the result between 0 and 100.';
  const BIG = 'https://registry.npmjs.org/big.js/-/big.js-6.2.1.tgz'; const FONT = 'https://fonts.example.com/digits/1.2.0/digits.woff2';
  const big = 'export default function Big(n) { return Number(n); }\n'; const font = 'wOF2 a stand-in for a font file\n';
  globalThis.fetch = fakeWeb({ [BIG]: tgzOf([{ name: 'package/package.json', body: '{}' }, { name: 'package/big.mjs', body: big }]), [FONT]: font }).fetch;
  const downloads = [{ url: BIG, unpack: 'package/big.mjs', to: 'vendor/big.mjs' }, { url: FONT, to: 'assets/digits.woff2', sha256: sha256(Buffer.from(font)) }];
  // The product, as the reference worker and later the workers write it: logic the fast test runs, one function it never
  // calls, and window code only the slow test loads.
  const CALC = 'export function add(a, b) { return a + b; }\nexport function sub(a, b) { return a - b; }\nexport function clamp(n) { if (n > 100) return 100; return n; }\nexport function percent(n) {\n  return n > 1 ? n / 100 : n;\n}\n';
  const MAIN = 'export function show(n) { return String(n + 0); }\nexport function wide(n) { return n > 999; }\n';
  const fast = (checks) => `// [R1] [R2] [R3]\nlet bad = 0; const ok = (name, c) => { console.log((c ? "PASS " : "FAIL ") + name); if (!c) bad++; };\ntry {\n  const { add, sub, clamp } = await import("../../src/calc.mjs");\n  ${checks}\n} catch (e) { ok("the product loads: " + e.message, false); }\nprocess.exit(bad ? 1 : 0);\n`;
  // Round 1: the test only looks at the kind of the results. Round 2: it compares them, and still misses the edge of clamp.
  const WEAK = fast('ok("R1 add", typeof add(1, 2) === "number"); ok("R2 sub", typeof sub(3, 1) === "number"); ok("R3 clamp keeps", clamp(5) === 5);');
  const FAST = fast('ok("R1 add", add(1, 2) === 3); ok("R2 sub", sub(3, 1) === 2); ok("R3 clamp keeps", clamp(5) === 5);');
  const SLOW = '// @slow [R3] the window\nconst { show } = await import("../../js/main.mjs").catch(() => ({ show: () => "" }));\nif (show(1) !== "1") { console.log("FAIL show"); process.exit(1); }\nconsole.log("PASS show");\n';
  const dir = project({ 'factory/settings.json': JSON.stringify({ models: { worker: 'example/coder-small', reviewer: 'example/reviewer-large' } }, null, 1) + '\n' });
  useFakeWorker([
    { match: '^You are writing a reference implementation', write: { 'src/calc.mjs': CALC, 'js/main.mjs': MAIN }, text: 'DONE', tokens: 2400 },
    { match: 'CANNOT-PASS', text: 'NONE' },
    { match: '^Step M1/', times: 1, error: 'HTTP 503: the model server did not answer in 60 s\n  at request (provider.js:88)' },
    { match: '^Step M1/', write: { 'src/calc.mjs': CALC }, text: 'DONE: wrote src/calc.mjs', tokens: 1900, sleepMs: 600 },
    { match: '^Step M2/', write: { 'js/main.mjs': MAIN }, text: 'DONE: wrote js/main.mjs', tokens: 1500, sleepMs: 600 },
    { match: '^You are the reviewer', times: 1, text: 'I read src/calc.mjs. It is short.', tokens: 300, sleepMs: 400 },
    { match: '^You are the reviewer', text: 'VERDICT: no findings', tokens: 300, sleepMs: 400 },
  ], dir);
  const f = await loadHarness(); const win = await openWindow(f, dir); const c = win.ctx;
  c.model = { provider: 'example', id: 'planner-large' };
  const says = (text) => f.emit('message_end', { message: { role: 'assistant', content: [{ type: 'text', text }], stopReason: 'stop' } }, c);
  await f.factory(`new --product ${IDEA_CALC}`, c);
  // The interview: one question answered on its card, the second one waiting.
  const ask = f.tools.get('ask_human');
  const q1 = ask.execute('q1', { question: 'What happens when a result is over 100?', recommended: 'Show 100', options: [{ label: 'Show 100', description: 'The result stays in the range; nothing else is said' }, { label: 'Show an error', description: 'The display says "too large" until the next key' }] }, null, null, c);
  await win.msg({ type: 'answer', id: 'q1', text: 'Show 100' }); await q1;
  await says('Noted: a result over 100 is shown as **100**.');
  const q2 = ask.execute('q2', { question: 'Which numbers can be typed?', recommended: 'Whole numbers only', options: [{ label: 'Whole numbers only', description: 'No decimal point key; the smallest product that meets the idea' }, { label: 'Decimals with two places', description: 'A decimal point key, and rounding rules to decide' }, { label: 'Decimals of any length', description: 'Needs a number library and rules for the display width' }] }, null, null, c);
  keepWindow('calc', 'interview', [{ state: win.state() }], dir, AS);
  await win.msg({ type: 'answer', id: 'q2', text: 'Whole numbers only' }); await q2;
  write(dir, { 'factory/draft/DECISIONS.md': '## Decisions\n1. Plain JavaScript modules, no framework.\n2. A result over 100 is shown as 100.\n3. Whole numbers only.\n## Out of scope\nDivision.\n## Anti-goals\nNo history of results.\n## Open questions\nNone\n' });
  await f.factory('next', c);
  write(dir, { 'factory/CONTRACT.md': CONTRACT.replace('# Contract', '# Contract: calculator'), 'factory/draft/downloads.json': JSON.stringify(downloads, null, 2) + '\n' });
  await f.factory('next', c);
  // The solution design (#277): two modules, and which requirement each one carries.
  write(dir, { 'factory/design.json': JSON.stringify({ modules: [{ id: 'calc', files: ['src/**'], does: 'adds, subtracts and keeps a result between 0 and 100', uses: [], requirements: ['R1', 'R2', 'R3'] },
    { id: 'window', files: ['js/**'], does: 'shows the result on the page', uses: ['calc'], requirements: ['R3'] }], external: [], decisions: [] }, null, 2) + '\n' });
  await f.factory('next', c);
  write(dir, { 'factory/acceptance/m1-calc.test.mjs': WEAK, 'factory/acceptance/m2-window.test.mjs': SLOW });
  await f.factory('next', c);
  // The test check: round 1 builds the reference, round 2 runs the sharper test on the same one.
  await win.msg({ type: 'testcheck' });
  write(dir, { 'factory/acceptance/m1-calc.test.mjs': FAST });
  await win.msg({ type: 'testcheck' });
  keepWindow('calc', 'testcheck', [{ state: win.state() }], dir, AS);
  await win.msg({ type: 'testcheck-accept', note: 'The edge at 100 is checked by hand in the try-out.' });
  // The plan: the harness has put the declared downloads into it; the scripted model writes the rest.
  const gate = (n) => `node factory/acceptance/${n}.test.mjs`;
  const plan = {
    name: 'Calculator', contract: 'factory/CONTRACT.md',
    approved: ['factory/CONTRACT.md', 'factory/plan.json', 'factory/design.json', 'factory/DESIGN.md', 'factory/acceptance/**', 'tools/**'], locked: ['factory/**', 'tools/**'],
    maxAttempts: 2, parallel: 1, budget: { minutes: 15, tokens: 30000, turns: 40, maxOverruns: 2 }, cap: { runTokens: 300000 }, ...starter(), tryout: { kind: 'none' },
    pipeline: [{ id: 'lint', title: 'Lint', kind: 'command', run: 'node --check src/*.mjs', blocking: true }, { id: 'review', title: 'Review', kind: 'agent', prompt: 'review.md', blocking: true }],
    downloads,
    milestones: [{ id: 'M1', goal: 'Add, subtract and clamp', gate: gate('m1-calc'), steps: [{ id: 'calc', goal: 'Write the three functions', files: ['src/calc.mjs'] }] },
      { id: 'M2', goal: 'Show a result in the window', gate: gate('m2-window'), needs: ['M1'], steps: [{ id: 'main', goal: 'Write the display code', files: ['js/main.mjs'] }] }],
    humanGates: ['a result over 100 shows 100'],
  };
  write(dir, { 'factory/plan.json': JSON.stringify(plan, null, 2) + '\n', 'tools/lint.mjs': 'process.exit(0);\n' });
  await f.factory('next', c);
  console.log('calc, planning:', f.notes.at(-1)?.text.split('\n')[0]);
  await win.msg({ type: 'approval' });
  keepWindow('calc', 'approval', [{ state: win.state() }, { approval: win.pushed().findLast((m) => m.approval).approval }], dir, AS);
  await win.msg({ type: 'approve' });
  keepWindow('calc', 'limits', [{ state: win.state() }], dir, AS);
  // The run: the files are fetched, then the model of M1's worker does not answer.
  await win.msg({ type: 'run' });
  console.log('calc, run:', f.notes.at(-1)?.text.split('\n')[0]);
  keepWindow('calc', 'model-error', [{ state: win.state() }], dir, AS);
  // Try again: M1 is built, and its reviewer says something that is no verdict.
  await win.msg({ type: 'model-retry' });
  console.log('calc, again:', f.notes.at(-1)?.text.split('\n')[0]);
  const review = [{ state: win.state() }];
  for (const [milestone, stage] of [['M1', 'build'], ['M1', 'gate'], ['M1', 'lint'], ['M1', 'review']]) { await win.msg({ type: 'evidence', milestone, stage }); review.push({ evidence: win.pushed().at(-1).evidence }); }
  keepWindow('calc', 'review', review, dir, AS);
  win.close();
  keep(dir, 'calc', ['factory', 'src', 'assets', 'vendor']);
  writeWindows();
  scrubFiles(join(OUT, 'calc'), dir, AS);
}
// 10. The moments a run stops for the person (docs/when-it-stops.html). Each is a run of its own on the same small project,
// a word counter with two milestones, and each ends where the window asks. The workers, reviewers and fixers are the
// scripted fake pi. Where the main session builds, this script plays it as the tests do: it writes the file and sends pi's
// events (a turn's end with its tokens, then the end of the agent's work), and the harness gates what is there.
//   stopped   Stop while a worker of M1 was still working
//   gate      M1 red after two rework rounds of its workers and two attempts of the main session (maxAttempts 2)
//   review    M1's review still has a finding after its two fix cycles
//   health    M1's workers report BLOCKED and DEVIATION and the gate does not move: the plan may be wrong
//   lessons   every gate is green, but the same commands were refused in several sessions (#200): the harness proposes a
//             lesson for each, and waits for the person's answer
//   split     M1 has one step for both files; its worker writes nothing in 41,000 tokens and is stopped as too big (#199):
//             the planner's split into two stages passes the harness's checks and waits for approval
//   budget    M1 used its token budget twice and is still red
//   cap       M1 is delivered, and M2's worker takes the run over its token cap
//   time      M1 is delivered, and M2's worker is still working when the run reaches its time cap (#216; 6 seconds here)
//   download  two refused starts: an address that answers 503, then a file whose hash is not the pinned one
//   locked    a person changes an approved test while the main session builds M2
//   autopilot the cap run again, on autopilot: it starts the run, adds tokens at the cap, and the run is delivered
// Each run's folder keeps its plan, log, session records, evidence and code; stops/window/ holds what the harness sent the window.
// A fix that grew (#278). A person starts a bug fix in a project with tests of its own; the scripted note names five files.
if (want('paths')) {
  const { execFileSync } = await import('node:child_process');
  const AS = '~/code/greet';
  const BUG = 'greet("") returns "Hello, !" but it should return "Hello, stranger!"';
  const repro = (arg, name) => `import assert from "node:assert/strict";\nimport { greet } from "../src/greet.mjs";\nassert.equal(greet(${arg}), "Hello, stranger!"); console.log("ok ${name}");\n`;
  const FIVE = ['greet', 'names', 'format', 'cli', 'index'].map((x) => `- \`src/${x}.mjs\``).join('\n');
  const note = (title, parts) => `# ${title}\n\n` + Object.entries({ ...parts, Files: FIVE, 'Must not change': '- greet("Bob") still returns "Hello, Bob!"', 'Nearby tests': '`node test/greet.test.mjs`', 'New dependencies': 'none', 'Open decisions': 'none' }).map(([h, t]) => `## ${h}\n${t}\n`).join('\n');
  const tests = (list) => JSON.stringify({ run: 'node {file}', acceptance: list, characterisation: [], support: [] });
  const dir = project({ 'package.json': JSON.stringify({ name: 'greet', type: 'module', scripts: { test: 'for f in test/*.test.mjs; do node $f || exit 1; done' } }, null, 2) + '\n', 'README.md': '# greet\n',
    'src/greet.mjs': 'export const greet = (name) => `Hello, ${name}!`;\n',
    'test/greet.test.mjs': 'import assert from "node:assert/strict";\nimport { greet } from "../src/greet.mjs";\nassert.equal(greet("Bob"), "Hello, Bob!"); console.log("ok greets");\n' });
  const git = (...a) => execFileSync('git', ['-c', 'user.name=you', '-c', 'user.email=you@example.com', ...a], { cwd: dir });
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'start');
  useFakeWorker([], join(dir, '..', 'scratch'));
  const f = await loadHarness(); const win = await openWindow(f, dir); const c = win.ctx;
  await f.factory(`fix ${BUG}`, c);
  write(dir, { 'test/empty.test.mjs': repro('""', 'empty name'), 'factory/tests.json': tests(['test/empty.test.mjs']),
    'factory/CONTRACT.md': note('Fix: empty name', { Bug: 'greet("") gives "Hello, !".', Cause: '`greet` in src/greet.mjs puts the name in without looking at it, and four modules pass an empty name on.' }) });
  await f.factory('next', c);
  console.log('paths, fix:', f.notes.at(-1)?.text.split('\n')[0]);
  keepWindow('paths', 'bigger', [{ state: win.state() }], dir, AS);
  await win.msg({ type: 'full-path' });   // "Take the light plan"
  write(dir, { 'test/empty.test.mjs': `// [R1] the empty name\n${repro('""', 'empty name')}`, 'test/blank.test.mjs': `// [R2] a name of spaces\n${repro('" "', 'blank name')}`, 'factory/tests.json': tests(['test/empty.test.mjs', 'test/blank.test.mjs']),
    'factory/CONTRACT.md': note('Change: empty names', { Change: 'An empty name, or one of spaces, is greeted as a stranger, in every module that passes a name on.', Requirements: '- R1. `greet("")` returns `"Hello, stranger!"`.\n- R2. `greet(" ")` returns `"Hello, stranger!"`.' }) });
  await f.factory('next', c);
  console.log('paths, light:', f.notes.at(-1)?.text.split('\n')[0]);
  keepWindow('paths', 'light', [{ state: win.state() }], dir, AS);
  // The level of thinking (#280), set as the Prompts tab sets it: low for all agents, high for the workers.
  await win.msg({ type: 'prompts' }); await win.msg({ type: 'agent-thinking', role: '', level: 'low' }); await win.msg({ type: 'agent-thinking', role: 'worker', level: 'high' });
  keepWindow('paths', 'thinking', [{ state: win.state() }, { prompts: win.pushed().findLast((m) => m.prompts).prompts }], dir, AS);
  win.close();
  keep(dir, 'paths', ['factory', 'src', 'test']);
  rmSync(join(OUT, 'paths/factory/.archive'), { recursive: true, force: true });   // the fix attempt the harness put aside
  writeWindows(); scrubFiles(join(OUT, 'paths'), dir, AS);
}

if (want('stops')) {
  const { fakeWeb } = await import(`${F}/test/helpers.ts`);
  const { sha256 } = await import(`${F}/src/plan/downloads.ts`);
  const AS = '~/code/wordcount';
  rmSync(join(OUT, 'stops'), { recursive: true, force: true });
  const CONTRACT_WC = '# Contract: wordcount\n\n## Problem\nWriters want to know how long a text is and which word they use most.\n\n## Solution\nThree small functions a command line tool can call.\n\n## Requirements\n- R1. words("one two") returns 2. Words are separated by white space; several spaces count once.\n- R2. lines("a\\nb") returns 2. An empty text has 0 lines.\n- R3. top("a b a") returns "a": the most frequent word, upper and lower case counted together.\n\n## Seams\nwords, lines, top.\n\n## Decisions\n1. Plain JavaScript modules, no dependency.\n\n## Out of scope\nReading files.\n';
  // A gate prints one line per check. A failing line names the file it is about: that is how code finds the step to send back.
  const test = (reqs, body) => `// ${reqs}\nlet bad = 0; const ok = (name, c) => { console.log((c ? "PASS " : "FAIL ") + name); if (!c) bad++; };\n${body}process.exit(bad ? 1 : 0);\n`;
  const part = (file, names, checks) => `try {\n  const { ${names} } = await import("../../${file}");\n${checks.map(([name, c]) => `  ok(${JSON.stringify(`${file}: ${name}`)}, ${c});\n`).join('')}} catch (e) { ok("${file} loads: " + e.message, false); }\n`;
  const M1_TEST = test('[R1] [R2]', part('src/words.mjs', 'words', [['R1 two words', 'words("one two") === 2'], ['R1 two spaces count once', 'words("one  two") === 2'], ['R1 an empty text has no word', 'words("") === 0']])
    + part('src/lines.mjs', 'lines', [['R2 two lines', 'lines("a\\nb") === 2'], ['R2 an empty text has no line', 'lines("") === 0']]));
  const M2_CHECKS = [['R3 the most frequent word', 'top("a b a") === "a"'], ['R3 upper and lower case are one word', 'top("B a b") === "b"'], ['R3 an empty text has no word', 'top("") === ""']];
  const M2_TEST = test('[R3]', part('src/top.mjs', 'top', M2_CHECKS));
  const WORDS = 'export function words(text) {\n  return text.split(/\\s+/).filter(Boolean).length;\n}\n';
  const LINES = 'export function lines(text) {\n  return text === "" ? 0 : text.split("\\n").length;\n}\n';
  const TOP = 'export function top(text) {\n  const n = new Map();\n  for (const w of text.toLowerCase().split(/\\s+/).filter(Boolean)) n.set(w, (n.get(w) || 0) + 1);\n  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || "";\n}\n';
  // Four ways to count words that keep the gate red: two spaces make an empty word, and an empty text counts as one.
  const RED = ['return text.split(" ").length;', 'return text.trim().split(" ").length;', 'return text.split(" ").filter((w) => w !== " ").length;', 'return text.trim().split(/ /).length;'].map((line) => `export function words(text) {\n  ${line}\n}\n`);
  const review = { id: 'review', title: 'Review', kind: 'agent', prompt: 'review.md', blocking: true, fixCycles: 2 };
  const planOf = (over = {}) => ({
    name: 'Wordcount', contract: 'factory/CONTRACT.md',
    approved: ['factory/CONTRACT.md', 'factory/plan.json', 'factory/acceptance/**', 'tools/**'], locked: ['factory/**', 'tools/**'],
    maxAttempts: 2, parallel: 2, budget: { minutes: 15, tokens: 30000, turns: 40, maxOverruns: 2 }, cap: { runTokens: 300000 }, ...starter(), tryout: { kind: 'none' },
    pipeline: [review],
    milestones: [{ id: 'M1', goal: 'Count words and lines', gate: 'node factory/acceptance/m1-count.test.mjs', steps: [{ id: 'words', goal: 'Count the words of a text', files: ['src/words.mjs'] }, { id: 'lines', goal: 'Count the lines of a text', files: ['src/lines.mjs'] }] },
      { id: 'M2', goal: 'Name the most frequent word', gate: 'node factory/acceptance/m2-top.test.mjs', steps: [{ id: 'top', goal: 'Find the most frequent word', files: ['src/top.mjs'] }] }],
    humanGates: ['the counts of a real text look right'],
    // The context policy (#141): fixers are told of the last 2 fixes thrown away instead of 3, and the main session gets less history.
    context: { fixer: { attempts: 2 }, main: { cap: 2000 } }, ...over });
  const worker = (step, file, text, say, more = {}) => ({ match: `^Step ${step}:`, write: { [file]: text }, text: say, tokens: 1500, sleepMs: 600, ...more });
  const GOOD = [worker('M1/words', 'src/words.mjs', WORDS, 'DONE: wrote src/words.mjs'), worker('M1/lines', 'src/lines.mjs', LINES, 'DONE: wrote src/lines.mjs', { tokens: 1400 }), worker('M2/top', 'src/top.mjs', TOP, 'DONE: wrote src/top.mjs', { tokens: 1800 })];
  const NO_FINDINGS = { match: '^You are the reviewer', text: 'VERDICT: no findings', tokens: 500, sleepMs: 400 };
  /** One run: the project, the scripted sessions, the approval in the window, then `play`. `shot` keeps what the window was sent. */
  const stopRun = async (moment, { plan = planOf(), rules, play }) => {
    const dir = project({ 'factory/plan.json': JSON.stringify(plan, null, 2) + '\n', 'factory/CONTRACT.md': CONTRACT_WC, 'factory/acceptance/m1-count.test.mjs': M1_TEST, 'factory/acceptance/m2-top.test.mjs': M2_TEST,
      'factory/settings.json': JSON.stringify({ models: { worker: 'example/coder-small', reviewer: 'example/reviewer-large' } }, null, 1) + '\n', 'tools/lint.mjs': 'process.exit(0);\n' });
    writeFileSync(join(dir, RESOLVED), JSON.stringify(startFlow(dir, 'new').flow, null, 1) + '\n');
    const fake = useFakeWorker(rules, dir);
    const f = await loadHarness(); const win = await openWindow(f, dir); const c = win.ctx; c.model = { provider: 'example', id: 'planner-large' };
    await win.msg({ type: 'approve' });
    const shot = async (name, rows = [], extra = []) => {
      const msgs = [{ state: win.state() }, ...extra];
      for (const [milestone, stage] of rows) { await win.msg({ type: 'evidence', milestone, stage }); msgs.push({ evidence: win.pushed().at(-1).evidence }); }
      keepWindow('stops', name, msgs, dir, AS);
    };
    // The main session, played: one turn that spent `output` tokens and left `files` behind, then the end of its work.
    const mainTurn = async (files, output) => {
      await f.emit('agent_start', {}, c); await f.emit('turn_end', { message: { usage: { input: 1200, output } } }, c);
      write(dir, files); await f.emit('agent_before_settle', { entries: [] }, c); await f.emit('agent_settled', {}, c);
    };
    await play({ dir, f, win, c, shot, mainTurn, fake });
    console.log(`stops, ${moment}:`, f.notes.at(-1)?.text.split('\n')[0]);
    win.close();
    keep(dir, `stops/${moment}`, ['factory/plan.json', 'factory/progress.jsonl', 'factory/agents.jsonl', 'factory/evidence', 'factory/downloads.json', 'factory/lessons', 'src']);
    scrubFiles(join(OUT, `stops/${moment}`), dir, AS);
  };
  const M1_ROWS = [['M1', 'build'], ['M1', 'gate'], ['M1', 'review'], ['M1', 'commit']];

  // Stop while the worker of M1/words was still working. Like pi, it exits with 0 when it is terminated; it had written nothing yet.
  await stopRun('stopped', { rules: [{ match: '^Step M1/words:', text: '', sleepMs: 20_000, onTerm: 0 }, ...GOOD, NO_FINDINGS], play: async ({ win, shot, fake }) => {
    const run = win.msg({ type: 'run' });
    for (let i = 0; i < 200 && fake.log().filter((x) => x.step.startsWith('M1/')).length < 2; i++) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 1500));   // the worker of M1/lines ends and its work is merged
    await win.msg({ type: 'stop' }); await run;
    await shot('stopped', M1_ROWS);
  } });
  // A gate that stays red: the workers build, the blamed step is sent back twice, then the main session has its two attempts.
  await stopRun('gate', { rules: [worker('M1/words', 'src/words.mjs', RED[0], 'DONE: wrote src/words.mjs', { times: 1 }), worker('M1/words', 'src/words.mjs', RED[1], 'DONE: the text is trimmed before it is split'), ...GOOD], play: async ({ dir, win, shot, mainTurn }) => {
    await win.msg({ type: 'run' });
    await mainTurn({ 'src/words.mjs': RED[2] }, 900); await mainTurn({ 'src/words.mjs': RED[3] }, 700);
    await shot('gate', M1_ROWS);
    // The context layer (#141): what the last worker of M1/words was told about the attempts before it, as the Context sub-tab asks for it.
    const recs = new Map(readFileSync(join(dir, 'factory/agents.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.id, r]));
    const last = [...recs.values()].filter((r) => r.step === 'words').sort((a, b) => a.started - b.started).at(-1);
    await win.msg({ type: 'session', id: last.id });
    await shot('gate-context', [], [{ sessionDetail: win.pushed().at(-1).sessionDetail }]);
  } });
  // A finding no fix settles: the reviewer asks for a decision the contract does not make, the fixer cannot make it either.
  const FINDING = 'src/words.mjs:2 — "3.14" counts as one word and "3 . 14" as three. R1 names white space only; whether a number is one word is not decided.';
  await stopRun('review', { rules: [...GOOD,
    { match: 'This is a check after a fix', text: `MUST-FIX: ${FINDING} A comment in the code does not decide it.`, tokens: 400, sleepMs: 400 },
    { match: 'This is review round 2', text: 'VERDICT: no findings', tokens: 300, sleepMs: 400 },
    { match: '^You are the reviewer', text: `MUST-FIX: ${FINDING}\nNOTE: src/lines.mjs:2 — a text that ends with a line break counts one line more than an editor shows.`, tokens: 600, sleepMs: 400 },
    { match: '^You fix findings', write: { 'src/words.mjs': WORDS.replace('  return', '  // A number such as 3.14 has no white space inside, so it is one word.\n  return') }, text: 'DONE: kept the behaviour and said so in a comment. The contract does not say what a number is, so I changed nothing else.', tokens: 700, sleepMs: 500 }],
    play: async ({ win, shot }) => { await win.msg({ type: 'run' }); await shot('review', M1_ROWS); } });
  // Workers that report instead of finishing, and a gate that does not move: code counts the signs and asks before a third round.
  await stopRun('health', { rules: [
    worker('M1/words', 'src/words.mjs', RED[0], 'BLOCKED: R1 says several spaces count once, but not whether a tab or a line break separates words. I cannot choose for you.'),
    worker('M1/lines', 'src/lines.mjs', LINES, 'DEVIATION: an empty text has 0 lines as R2 says, but "a\\n" counts 2 lines. R2 does not say what a line break at the end means.', { tokens: 1400 })],
    play: async ({ win, shot }) => { await win.msg({ type: 'run' }); await shot('health', M1_ROWS); } });
  // A step too big for one session (#199): the worker probes and writes no file; code stops it, a planner session words a
  // split, code checks it (the step's files, a chain, checks that fail now), and the run waits with the proposal.
  const stageCheck = (file, fn, call, want) => `node -e "import('./${file}').then((m) => process.exit(m.${fn}(${call}) === ${want} ? 0 : 1))"`;
  await stopRun('split', { plan: planOf({ budget: { minutes: 15, tokens: 120000, turns: 40, maxOverruns: 2 }, milestones: [{ id: 'M1', goal: 'Count words and lines', gate: 'node factory/acceptance/m1-count.test.mjs',
      steps: [{ id: 'count', goal: 'Count the words and the lines of a text', files: ['src/words.mjs', 'src/lines.mjs'] }] }, planOf().milestones[1]] }),
    rules: [{ match: '^Step M1/count:', write: { 'scratch/notes/M1-count.md': '- R1: several spaces count once, so split on /\\s+/ and drop empty parts.\n- R2: an empty text has 0 lines, not 1.\n- Not decided yet: whether a line break at the end starts a new line.\n' },
        text: 'I compared four ways to split a text in scratch/ and have not chosen one yet.', tokens: 41000, sleepMs: 600 },
      { match: 'too big for one worker session of this model', tokens: 900, sleepMs: 400, text: 'The step has two parts that do not depend on each other\'s code. Words first: it is the part the worker was stuck on.\n```json\n' + JSON.stringify({ stages: [
        { id: 'words', goal: 'Count the words of a text: split on white space, several spaces count once, an empty text has none', files: ['src/words.mjs'], check: stageCheck('src/words.mjs', 'words', "'one  two'", 2) },
        // This stage carries a test of its own (#199, point 5): one command cannot say "0 for the empty text and 2 for two lines".
        { id: 'lines', goal: 'Count the lines of a text: an empty text has 0 lines', files: ['src/lines.mjs'], check: 'node factory/splits/M1.count/lines.test.mjs',
          test: { file: 'lines.test.mjs', code: 'const { lines } = await import("../../../src/lines.mjs").catch(() => ({ lines: () => -1 }));\nlet bad = 0; const ok = (name, c) => { console.log((c ? "PASS " : "FAIL ") + name); if (!c) bad++; };\nok("R2 two lines", lines("a\\nb") === 2);\nok("R2 an empty text has no line", lines("") === 0);\nprocess.exit(bad ? 1 : 0);' } }] }, null, 1) + '\n```' }],
    play: async ({ win, shot }) => { await win.msg({ type: 'run' }); await shot('split', M1_ROWS); } });
  // Lessons (#200): every gate turns green, but all three workers were refused `python3` and two of them a search of the
  // whole disk. At the stop the harness proposes a lesson for each, worded by its own reason for the refusal; nobody is told yet.
  { const PY = (call) => ({ event: 'regulated', rule: 'not-allowed', head: 'python3', command: `python3 -c "print(${call})"` }); const SCAN = { event: 'regulated', rule: 'disk-scan', command: 'find / -name "*.test.mjs"' };
    await stopRun('lessons', { rules: [{ ...GOOD[0], log: [PY("len('one  two'.split())"), PY("'one  two'.split(' ')"), SCAN] }, { ...GOOD[1], log: [PY("len('a\\nb'.splitlines())"), SCAN] }, { ...GOOD[2], log: [PY("max(set(w), key=w.count)")] }, NO_FINDINGS],
      play: async ({ win, shot }) => { await win.msg({ type: 'run' }); await shot('lessons', [['M2', 'build'], ['M2', 'gate'], ['M2', 'review'], ['M2', 'commit']]); } }); }
  // A milestone over its budget: 3000 output tokens for all its sessions together, used up twice while the gate stays red.
  await stopRun('budget', { plan: planOf({ budget: { minutes: 15, tokens: 3000, turns: 40, maxOverruns: 2 } }),
    rules: [worker('M1/words', 'src/words.mjs', RED[0], 'DONE: wrote src/words.mjs', { times: 1, tokens: 1700 }), worker('M1/words', 'src/words.mjs', RED[1], 'DONE: the text is trimmed before it is split', { tokens: 1700 }), ...GOOD],
    play: async ({ win, shot }) => { await win.msg({ type: 'run' }); await shot('budget', M1_ROWS); } });
  // The run at its cap: 6000 output tokens for everything under this approval. M1 is delivered; M2's worker goes over.
  await stopRun('cap', { plan: planOf({ cap: { runTokens: 6000 } }), rules: [...GOOD.slice(0, 2), worker('M2/top', 'src/top.mjs', TOP, 'DONE: wrote src/top.mjs', { tokens: 2300 }), NO_FINDINGS],
    play: async ({ win, shot }) => { await win.msg({ type: 'run' }); await shot('cap', [['M2', 'build'], ['M2', 'gate'], ['M2', 'review'], ['M2', 'commit']]); } });
  // Two starts the harness refuses because of a download. Both addresses are answered from this table: nothing reaches the network.
  {
    const STOP = 'https://files.example.com/stopwords/2.1.0/stopwords-en.json', COMMON = 'https://files.example.com/wordlists/1.4.0/common-words.txt';
    const web = fakeWeb({ [STOP]: 503, [COMMON]: 'the\nof\nand\nto\n' });
    globalThis.fetch = web.fetch;
    const downloads = [{ url: STOP, to: 'data/stopwords-en.json' }, { url: COMMON, to: 'data/common-words.txt', sha256: sha256(Buffer.from('the\nof\nand\n')) }];
    await stopRun('download', { plan: planOf({ downloads }), rules: GOOD, play: async ({ win, shot }) => {
      await win.msg({ type: 'run' });                      // the first address answers 503
      web.pages[STOP] = '["a", "an", "the"]\n';
      await win.msg({ type: 'run' });                      // it answers now; the second file is not the one whose hash the plan pins
      await shot('download');
    } });
  }
  // An approved file changed by hand during a run. M2 has no steps here, so the main session builds it; the harness checks the
  // hashes when that session ends its work. The person's edit takes a check out of M2's test.
  await stopRun('locked', { plan: planOf({ milestones: planOf().milestones.map((m) => (m.id === 'M2' ? { id: m.id, goal: m.goal, gate: m.gate } : m)) }), rules: [...GOOD, NO_FINDINGS], play: async ({ dir, win, shot, mainTurn }) => {
    await win.msg({ type: 'run' });
    write(dir, { 'factory/acceptance/m2-top.test.mjs': test('[R3]', part('src/top.mjs', 'top', M2_CHECKS.filter((x) => !x[0].includes('upper')))) });
    await mainTurn({ 'src/top.mjs': TOP }, 1100);
    await shot('locked', [['M2', 'build'], ['M2', 'gate'], ['M2', 'review'], ['M2', 'commit']]);
    await win.msg({ type: 'approval' });
    await shot('locked-approval', [], [{ approval: win.pushed().findLast((m) => m.approval).approval }]);
  } });
  // Autopilot (#190): the same cap, with nobody at the keyboard. Autopilot is turned on in the window after the approval; it starts
  // The run at its time cap (#216): the harness's clock stops it while M2's worker is still working. The cap is 6 seconds here.
  process.env.PI_FACTORY_BEAT_MS = '50';
  await stopRun('time', { plan: planOf({ cap: { runTokens: 300000, runMinutes: 0.1 } }), rules: [...GOOD.slice(0, 2), { match: '^Step M2/top:', text: '', sleepMs: 60_000, onTerm: 0 }, NO_FINDINGS],
    play: async ({ win, shot }) => { await win.msg({ type: 'run' }); await shot('time', [['M2', 'build'], ['M2', 'gate'], ['M2', 'review'], ['M2', 'commit']]); } });
  delete process.env.PI_FACTORY_BEAT_MS;
  // the run, adds tokens when M2's worker takes the run over its cap, and the run ends delivered. Every decision is a line in Chat.
  await stopRun('autopilot', { plan: planOf({ cap: { runTokens: 6000 } }), rules: [...GOOD.slice(0, 2), worker('M2/top', 'src/top.mjs', TOP, 'DONE: wrote src/top.mjs', { tokens: 2300 }), NO_FINDINGS],
    play: async ({ dir, win, shot }) => {
      await win.msg({ type: 'autopilot', on: true });
      const seen = (test) => readFileSync(join(dir, 'factory/progress.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).some(test);
      // The picture is taken as the run goes on after the cap, with the pill and Take over in the top bar.
      for (let i = 0; i < 1200 && !seen((e) => e.event === 'autopilot' && e.point === 'token cap'); i++) await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 150));
      await shot('autopilot');
      for (let i = 0; i < 1200 && !seen((e) => /^autopilot-(done|gave-up|off)$/.test(e.event)); i++) await new Promise((r) => setTimeout(r, 50));
    } });
  writeWindows();
}

// A shipped bundle for another language in an empty folder: the scaffold, then a worker that breaks the layer table.
// The tools are the real ones the bundle pins; only the worker is scripted.
const bundleRun = async (name, { as, ref, scaffold, gate, files, write: written, step, modules }) => {
  const { symlinkSync, existsSync } = await import('node:fs');
  const { BASE, BUILTIN, installBundles, bundleFaults } = await import(`${F}/src/project/bundles.ts`);
  const tools = join(F, '.cache/bundle-tools/tools'); if (!existsSync(tools)) throw new Error('run `npm run bundle-tools` first: the sample runs the bundle\'s real tools');
  rmSync(join(OUT, name), { recursive: true, force: true });
  const plan = { name: as.split('/').pop(), contract: 'factory/CONTRACT.md', approved: ['factory/CONTRACT.md', 'factory/plan.json', 'factory/acceptance/**', 'tools/**'], locked: ['factory/**', 'tools/**'],
    maxAttempts: 1, parallel: 2, budget: { minutes: 10, tokens: 100000, turns: 50, maxOverruns: 2 }, cap: { runTokens: 100000 }, ...starter(), pipeline: [], bundles: [ref], scaffold,
    milestones: [{ id: 'M1', goal: step.goal, gate, steps: [{ id: step.id, goal: step.goal, files: Object.keys(written) }] }] };
  const dir = project({ 'factory/plan.json': JSON.stringify(plan, null, 2) + '\n', 'factory/CONTRACT.md': CONTRACT, ...files });
  mkdirSync(join(dir, 'tools'), { recursive: true }); cpSync(join(BUILTIN, BASE, 'lint.mjs'), join(dir, 'tools/lint.mjs')); symlinkSync(tools, join(dir, '.tools'), 'dir');
  if (modules) { if (!existsSync(modules)) throw new Error('run `npm run bundle-tools` first: the sample runs the bundle\'s real tools'); symlinkSync(modules, join(dir, 'node_modules'), 'dir'); }
  const faults = [...installBundles(dir, plan), ...bundleFaults(dir, plan)]; if (faults.length) throw new Error(faults.join('; '));
  writeFileSync(join(dir, RESOLVED), JSON.stringify(startFlow(dir, 'new').flow, null, 1) + '\n');
  useFakeWorker([{ match: `^Step M1/${step.id}:`, write: written, text: `DONE: wrote ${Object.keys(written).join(', ')}`, tokens: 1500, sleepMs: 300 }], dir);
  const f = await loadHarness(); const win = await openWindow(f, dir); win.ctx.model = { provider: 'example', id: 'planner-large' };
  await win.msg({ type: 'approve' }); await win.msg({ type: 'run' });
  const msgs = [{ state: win.state() }];
  for (const stage of ['build', 'gate']) { await win.msg({ type: 'evidence', milestone: 'M1', stage }); msgs.push({ evidence: win.pushed().at(-1).evidence }); }
  keepWindow(name, 'layers', msgs, dir, as);
  console.log(`${name}:`, f.notes.at(-1)?.text.split('\n')[0]);
  win.close();
  keep(dir, name, ['factory/plan.json', 'factory/progress.jsonl', 'factory/agents.jsonl', 'factory/evidence', 'factory/scaffold.json', 'go.mod', 'internal', 'cmd', 'src', 'pom.xml', 'index.html', 'vite.config.ts']);
  scrubFiles(join(OUT, name), dir, as);
  writeWindows();
};
if (want('go')) {
  const MOD = 'example.com/orders';
  await bundleRun('go', { as: '~/code/orders', ref: 'go-service@1.0.0', scaffold: { name: 'orders', module: MOD }, gate: 'go test -count=1 ./factory/acceptance/m1/',
    step: { id: 'today', goal: 'The domain knows today\'s date' },
    files: { 'factory/acceptance/m1/today_test.go': `package m1_test\n\nimport (\n\t"testing"\n\n\t"${MOD}/internal/domain"\n)\n\nfunc TestToday(t *testing.T) {\n\tif domain.Today().IsZero() {\n\t\tt.Fatal("FAIL internal/domain/today.go: no date")\n\t}\n}\n` },
    write: { 'internal/adapters/clock/clock.go': '// Package clock tells the time.\npackage clock\n\nimport "time"\n\n// Now is the time now.\nfunc Now() time.Time { return time.Now() }\n',
      'internal/domain/today.go': `package domain\n\nimport (\n\t"time"\n\n\t"${MOD}/internal/adapters/clock"\n)\n\n// Today is the date now: the domain reaching into an adapter.\nfunc Today() time.Time { return clock.Now() }\n` } });
}
if (want('java')) {
  const PKG = 'com.acme.orders', SRC = 'src/main/java/com/acme/orders';
  await bundleRun('java', { as: '~/code/orders', ref: 'java-service@1.0.0', scaffold: { name: 'orders', base: PKG }, gate: 'mvn -o -q -B compile && java -cp target/classes factory/acceptance/M1TodayTest.java',
    step: { id: 'today', goal: 'The domain knows the time now' },
    files: { 'factory/acceptance/M1TodayTest.java': `import ${PKG}.domain.Today;\n\n/** The acceptance test of M1, a single-file program run against the compiled product. */\npublic final class M1TodayTest {\n  private M1TodayTest() {}\n\n  public static void main(String[] args) {\n    if (new Today().now() == null) {\n      System.out.println("FAIL ${SRC}/domain/Today.java: no time");\n      System.exit(1);\n    }\n  }\n}\n` },
    write: { [`${SRC}/adapter/clock/SystemClock.java`]: `package ${PKG}.adapter.clock;\n\nimport java.time.Instant;\n\n/** Tells the time. */\npublic final class SystemClock {\n  /** The time now. */\n  public Instant now() {\n    return Instant.now();\n  }\n}\n`,
      [`${SRC}/domain/Today.java`]: `package ${PKG}.domain;\n\nimport ${PKG}.adapter.clock.SystemClock;\nimport java.time.Instant;\n\n/** The time now: the domain reaching into an adapter. */\npublic final class Today {\n  /** The time now. */\n  public Instant now() {\n    return new SystemClock().now();\n  }\n}\n` } });
}
if (want('react')) {
  await bundleRun('react', { as: '~/code/shop', ref: 'react-spa@1.0.0', scaffold: { name: 'shop' }, gate: 'node_modules/.bin/vitest run factory/acceptance/m1-cart.test.tsx', modules: join(F, '.cache/bundle-tools/react-spa/node_modules'),
    step: { id: 'cart', goal: 'The cart shows how many items the search found' },
    files: { 'factory/acceptance/m1-cart.test.tsx': "import { render, screen } from '@testing-library/react';\nimport { expect, test } from 'vitest';\nimport { Cart } from '../../src/features/cart/Cart';\n\ntest('the cart says how many items were found', () => {\n  render(<Cart />);\n  expect(screen.getByText('2 items found')).toBeVisible();\n});\n" },
    write: { 'src/features/search/found.ts': "/** What the last search found. */\nexport const found = (): string[] => ['apple', 'pear'];\n",
      'src/features/cart/Cart.tsx': "import { found } from '../search/found';\n\n/** The cart: one feature reaching into another. */\nexport function Cart() {\n  return <p>{found().length} items found</p>;\n}\n" } });
}
if (want('lit')) {
  await bundleRun('lit', { as: '~/code/shop', ref: 'lit-components@1.0.0', scaffold: { name: 'shop' }, gate: 'node_modules/.bin/vitest run factory/acceptance/m1-price.test.ts', modules: join(F, '.cache/bundle-tools/lit-components/node_modules'),
    step: { id: 'price', goal: 'A price tag shows what an item costs' },
    files: { 'factory/acceptance/m1-price.test.ts': "import { expect, test } from 'vitest';\nimport '../../src/components/shop-price';\n\ntest('shop-price shows the price of its item', async () => {\n  const el = document.createElement('shop-price') as HTMLElement & { updateComplete: Promise<boolean> };\n  el.setAttribute('item', 'pear');\n  document.body.append(el);\n  await el.updateComplete;\n  expect(el.shadowRoot?.textContent?.trim()).toBe('4.00 €');\n  el.remove();\n});\n" },
    write: { 'src/services/prices.ts': "/** What an item costs, in cents. */\nexport const price = (item: string): number => item.length * 100;\n",
      'src/components/shop-price.ts': "import { LitElement, html } from 'lit';\nimport { price } from '../services/prices';\n\n/** A price tag: a component reaching past the controllers into a service. */\nexport class PriceTag extends LitElement {\n  static properties = { item: { type: String } };\n  declare item: string;\n\n  render() {\n    return html`<p>${(price(this.item) / 100).toFixed(2)} €</p>`;\n  }\n}\n\ncustomElements.define('shop-price', PriceTag);\n" } });
}
process.exit(0);
