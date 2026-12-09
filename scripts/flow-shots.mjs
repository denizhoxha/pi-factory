// The pictures of a company flow for the docs (#48): the real Factory window, filled with the state of the real runs in
// scripts/sample-flow (made by scripts/sample-flow.mjs). Nothing is invented: the flow view, the problems, the refusal and the
// build rows come from the harness's own code reading those folders.
// Usage: node --experimental-strip-types scripts/flow-shots.mjs <output folder> [--png [number…]]
//   --png also captures each page with Playwright (1440×900, @2x, dark) into docs/img/.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const F = join(dirname(fileURLToPath(import.meta.url)), '..');
const ui = await import(`${F}/ui.ts`), pl = await import(`${F}/planning.ts`), B = await import(`${F}/build.ts`);
const FL = await import(`${F}/flow.ts`), FV = await import(`${F}/flowview.ts`);
const [out, png] = [process.argv[2], process.argv.includes('--png')]; mkdirSync(out, { recursive: true });
const S = join(F, 'scripts/sample-flow');
const read = (dir, f) => readFileSync(join(dir, f), 'utf8');
const safe = (s) => JSON.stringify(s).replace(/</g, '\\u003c');

const viewOf = (dir) => {
  const flow = JSON.parse(read(dir, FL.RESOLVED));
  const where = { projectPrompt: (file) => existsSync(join(dir, 'factory/stages', file)), about: (c) => pl.CHECKS[c]?.about || '' };
  return { flow, view: FV.flowView(FV.layersFor(dir, flow), where) };
};
const common = (dir, flow) => ({ stages: flow.stages.map((s) => ({ id: s.id, title: s.title, prompt: s.prompt })), mode: 'new', repo: null, agents: [], approaches: [], session: {}, sessions: [], changed: [],
  working: false, question: null, stageTemplates: Object.values(B.STAGE_TEMPLATES), pipelineEditable: false, triage: null, light: null, tcStamp: null, tcRuns: [], tryout: null, chat: [],
  tests: pl.testFiles(dir), product: [], flowRefused: null });
const page = (name, st, extra) => {
  const html = ui.buildHtml(st).replace('render();\n</script>', `${extra} render();\n</script>`).split(S).join('~/code');
  writeFileSync(join(out, `${name}.html`), html); return join(out, `${name}.html`);
};
const pages = [];

// 16. Planning under ACME's flow, stopped at the contract by the check ACME added.
{
  const dir = join(S, 'planning'); const { flow, view } = viewOf(dir); const P = JSON.parse(read(dir, 'factory/planning.json'));
  const none = { name: 'expenses', milestones: [], approved: [], locked: [], maxAttempts: 0 };
  const st = { ...ui.buildState(dir, none, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] } }), ...common(dir, flow), name: 'expenses', root: '~/code/expenses',
    hasPlan: false, planning: P, flowView: view, spent: { runTokens: 0, cap: 0, msTokens: 0, msCap: 0 }, commands: [], pipeline: [], flow: null, build: null,
    exists: { 'factory/draft/DECISIONS.md': true, 'factory/CONTRACT.md': true, 'factory/plan.json': false, 'factory/IMPROVEMENTS.md': false },
    chat: [{ role: 'tool', text: 'harness → pi: Planning stage 2 of 6: Contract' }, { role: 'assistant', text: 'Wrote **factory/CONTRACT.md**: problem, solution, three numbered requirements with examples, seams, decisions, out of scope.' }] };
  pages.push(page('16-flow-planning', st, "cache.flowDiff = true; cache.stageCard = true; tab = 'chat';"));
}
// 17. A flow without the test check, refused before planning: the refusal as the harness logged it.
{
  const dir = join(S, 'refused');
  const ev = ui.readEvents(dir).find((e) => e.event === 'flow-refused');
  const none = { name: 'expenses', milestones: [], approved: [], locked: [], maxAttempts: 0 };
  const st = { ...ui.buildState(dir, none, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] } }), ...common(dir, FL.flowFor('new')), name: 'expenses', root: '~/code/expenses',
    hasPlan: false, planning: null, flowView: null, flowRefused: { flow: ev.flow, faults: FV.refusalView(ev.faults) }, spent: { runTokens: 0, cap: 0, msTokens: 0, msCap: 0 }, commands: [], pipeline: [], flow: null, build: null, exists: {} };
  pages.push(page('17-flow-refused', st, `cache.idea = ${safe('A small expense tracker: add an expense, list them, and total a month.')}; tab = 'start';`));
}
// 18. The build: M1 delivered, M2 stopped by ACME's beforeCommit hook, with its evidence open.
{
  const dir = join(S, 'build'); const { flow, view } = viewOf(dir); const plan = JSON.parse(read(dir, 'factory/plan.json'));
  const st = { ...ui.buildState(dir, plan, { running: false, scanning: false, current: -1, approvals: { ok: true, problems: [] } }), ...common(dir, flow), name: 'expenses', root: '~/code/expenses',
    hasPlan: true, planning: { active: false, idea: 'A small expense tracker: add an expense, list them, and total a month.' }, flowView: view,
    spent: { runTokens: 0, cap: plan.cap.runTokens, msTokens: 0, msCap: plan.budget.tokens }, commands: [], pipeline: FL.flowPipeline(B.pipelineOf(plan), flow), flow: pl.flowPreview(plan), exists: {},
    build: B.buildView(dir, plan, { running: false, current: -1, working: false, agents: [], branch: '', gateWatch: null, mainId: '', awaiting: '', cap: plan.cap.runTokens, flow }) };
  const ev = read(dir, 'factory/evidence/M2/beforeCommit.txt');
  pages.push(page('18-flow-build', st, `cache['ev:M2/beforeCommit'] = ${safe(ev)}; cache.bm = 'M2'; cache.bmUser = true; cache.bs = 'g:beforeCommit'; cache.bsUser = true; tab = 'build';`));
}
// 19. AI adapt (#50): the pack waits for approval, with its mapping, the refused step, the changes and the self-test.
{
  const dir = join(S, 'adapt'); const AD = await import(`${F}/adapt.ts`);
  const none = { name: 'shop', milestones: [], approved: [], locked: [], maxAttempts: 0 };
  const st = { ...ui.buildState(dir, none, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] } }), ...common(dir, FL.flowFor('new')), name: 'shop', root: '~/code/shop',
    hasPlan: false, planning: null, flowView: null, adapt: AD.adaptView(dir), adapting: false, spent: { runTokens: 0, cap: 0, msTokens: 0, msCap: 0 }, commands: [], pipeline: [], flow: null, build: null, exists: {} };
  pages.push(page('19-adapt-approve', st, "tab = 'start';"));
}
// 20. Planning with the shipped BMad pack (#49), at the Stories stage: the product owner's skill, and the import check green.
{
  const dir = join(S, 'bmad'); const { flow, view } = viewOf(dir); const P = JSON.parse(read(dir, 'factory/planning.json'));
  const none = { name: 'tiny-shop', milestones: [], approved: [], locked: [], maxAttempts: 0 };
  const st = { ...ui.buildState(dir, none, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] } }), ...common(dir, flow), name: 'tiny-shop', root: '~/code/tiny-shop',
    hasPlan: false, planning: P, flowView: view, spent: { runTokens: 0, cap: 0, msTokens: 0, msCap: 0 }, commands: [], pipeline: [], flow: null, build: null,
    exists: { 'factory/draft/DECISIONS.md': true, 'factory/CONTRACT.md': false, 'factory/plan.json': false, 'factory/IMPROVEMENTS.md': false },
    chat: [{ role: 'tool', text: 'harness → pi: Planning stage 3 of 9: Stories (product owner)' }, { role: 'assistant', text: 'Wrote the epic and its three stories in **_bmad-output/initiative-tiny-shop/**, with their build order in tickets.toml. Every story has EARS lines and a verification table.' }] };
  pages.push(page('20-bmad-planning', st, "cache.stageCard = true; tab = 'chat';"));
}
// 21. A company pack fetched from a git tag (#51): the chain project → acme-bmad → bmad → standard, and what it changes.
{
  const dir = join(S, 'pack'); const { flow, view } = viewOf(dir); const P = JSON.parse(read(dir, 'factory/planning.json'));
  const none = { name: 'tiny-shop', milestones: [], approved: [], locked: [], maxAttempts: 0 };
  const st = { ...ui.buildState(dir, none, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] } }), ...common(dir, flow), name: 'tiny-shop', root: '~/code/tiny-shop',
    hasPlan: false, planning: P, flowView: view, spent: { runTokens: 0, cap: 0, msTokens: 0, msCap: 0 }, commands: [], pipeline: [], flow: null, build: null,
    exists: { 'factory/draft/DECISIONS.md': false, 'factory/CONTRACT.md': false, 'factory/plan.json': false, 'factory/IMPROVEMENTS.md': false },
    chat: [{ role: 'tool', text: 'harness → pi: Planning stage 1 of 9: Clarify (analyst, PM)' }] };
  pages.push(page('21-pack-chain', st, "cache.flowDiff = true; tab = 'chat';"));
}
console.log('pages written to', out);
if (png) {
  const { chromium } = (await import('node:module')).createRequire(import.meta.url)('playwright');   // installed globally, outside the project's dependencies
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' });
  const only = process.argv.filter((a) => /^\d+$/.test(a));   // e.g. `--png 19` captures only picture 19
  for (const p of pages.filter((x) => !only.length || only.some((n) => x.split('/').pop().startsWith(n + '-')))) {
    const pg = await ctx.newPage(); await pg.goto('file://' + p); await pg.waitForTimeout(400);
    const name = p.split('/').pop().replace('.html', '.png'); await pg.screenshot({ path: join(F, 'docs/img', name) }); console.log('captured', name);
  }
  await browser.close();
}
process.exit(0);
