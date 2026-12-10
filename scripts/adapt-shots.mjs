// The pictures of the Adapt page (docs/adapt.html): the real Factory window, filled with the state of scripts/sample-adapt,
// the files of a real `/factory adapt` run with a local model (copied from that project; see CONTRIBUTING.md).
// The run ended pinned. Two earlier moments are shown by setting the run's state back to what the harness had saved then:
//   stopped   step "validate", round 3, with the fault of the `adapt-validate` round 3 event in factory/progress.jsonl
//   approve   step "approve": the same state as pinned, one step earlier (mapping, changes, chain and hash are the same)
// Nothing else is changed: the mapping, the refused steps, the changes and the planning panel come from the harness's own code.
// Three more show what the window added with #109, on the same run:
//   start     the start form, filled with the run's id and its source
//   questions step "questions", with two questions written here: the run is older than #109 and its model could not ask.
//             They are the two things it had to guess in that run (what "QA sign-off" means, where release notes go)
//   edit      the approval view with "Edit the mapping" clicked
// Usage: node --experimental-strip-types scripts/adapt-shots.mjs <output folder> [--png [number…]]
//   --png also captures each page with Playwright (1440×900, @2x, dark) into docs/img/.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const F = join(dirname(fileURLToPath(import.meta.url)), '..');
const ui = await import(`${F}/ui.ts`), pl = await import(`${F}/planning.ts`), B = await import(`${F}/build.ts`);
const FL = await import(`${F}/flow.ts`), FV = await import(`${F}/flowview.ts`), AD = await import(`${F}/adapt.ts`);
const [out, png] = [process.argv[2], process.argv.includes('--png')]; mkdirSync(out, { recursive: true });
const dir = join(F, 'scripts/sample-adapt'); const NAME = 't05-adapt';
const read = (f) => readFileSync(join(dir, f), 'utf8');

const none = { name: NAME, milestones: [], approved: [], locked: [], maxAttempts: 0 };
const base = (flow) => ({ ...ui.buildState(dir, none, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] } }),
  stages: flow.stages.map((s) => ({ id: s.id, title: s.title, prompt: s.prompt })), mode: 'new', repo: null, agents: [], approaches: [], session: {}, sessions: [], changed: [],
  working: false, question: null, stageTemplates: Object.values(B.STAGE_TEMPLATES), pipelineEditable: false, triage: null, light: null, tcStamp: null, tcRuns: [], tryout: null, chat: [],
  tests: pl.testFiles(dir), product: [], flowRefused: null, name: NAME, root: `~/code/${NAME}`, hasPlan: false, planning: null, flowView: null, adapting: false, adaptSince: 0, adaptSessions: [],
  spent: { runTokens: 0, cap: 0, msTokens: 0, msCap: 0 }, commands: [], pipeline: [], flow: null, build: null, exists: {} });
const pages = [];
/** One page: the window with this state. `scroll` is the id of an element the capture scrolls into view first. */
const page = (name, st0, extra, scroll = '') => {
  // The Documents tab's data, built as index.ts builds it (withDocs): the flow's stages with their documents and checks.
  const st = { ...st0, docs: ui.docsFor(dir, { view: st0.flowView, planning: st0.planning, plan: null, mode: st0.mode, approvals: st0.approvals, changed: st0.changed, product: st0.product, working: false }) };
  const html = ui.buildHtml(st).replace('render();\n</script>', `${extra} render();\n</script>`).split(dir).join(`~/code/${NAME}`);
  writeFileSync(join(out, `${name}.html`), html); pages.push({ file: join(out, `${name}.html`), scroll });
};
const adapt = AD.adaptView(dir);   // the run as it ended: pinned
const events = read('factory/progress.jsonl').trim().split('\n').map((l) => JSON.parse(l));

// 22. The stop after three rounds: the fault the engine logged for round 3, and the Continue button.
{
  const ev = events.filter((e) => e.event === 'adapt-validate' && !e.ok).at(-1);
  const { changes, chain, sha256, ...rest } = adapt;
  page('22-adapt-stopped', { ...base(FL.flowFor('new')), adapt: { ...rest, step: 'validate', stop: 'validate', round: ev.round, faults: ev.faults } }, "tab = 'start';");
}
// 23, 24. The approval view: the button and the mapping with the refused steps, then, scrolled to the card's end, the changes from standard.
{
  const st = { ...base(FL.flowFor('new')), adapt: { ...adapt, step: 'approve', stop: 'approve' } };
  page('23-adapt-mapping', st, "tab = 'start';");
  page('24-adapt-changes', st, "tab = 'start';", 'adaptBox');
  // 28. The same view with "Edit the mapping" clicked: every line can be changed, moved, deleted; "Check again" sends them.
  page('28-adapt-edit', st, "tab = 'start'; adaptEditStart();");
}
// 26. The start form (the "Adapt…" button of the Start tab), filled with the id and the source of this run.
page('26-adapt-start', { ...base(FL.flowFor('new')), adapt: null }, `tab = 'start'; cache.adaptForm = ${JSON.stringify({ id: adapt.id, links: [...adapt.links, ''], faults: {} })};`);
// 27. The read session asks instead of guessing: one question answered, one open.
{
  const { changes, chain, sha256, ...rest } = adapt;
  const questions = [
    { question: 'Your description says "QA sign-off before release". What is a QA sign-off in your team?', options: ['A person of QA tests the milestone by hand and says yes', 'The automated suite is green', 'Both: the suite is green and a person confirms'], recommended: 'A person of QA tests the milestone by hand and says yes', answer: 'Both: the suite is green and a person confirms', by: 'person' },
    { question: 'Where do the release notes go?', options: ['A file in the repository (CHANGELOG.md)', 'The release page of the repository host', 'A wiki outside the repository'], recommended: 'A file in the repository (CHANGELOG.md)' },
  ];
  page('27-adapt-questions', { ...base(FL.flowFor('new')), adapt: { ...rest, step: 'questions', stop: 'questions', asked: 1, questions } }, "tab = 'start';");
}
// 25. Planning with the pinned pack (/factory new --flow acme-bmad@1.0.0 <idea>): the chain and the ten stages,
// with the steps to come unfolded (the panel folds them into "9 more steps" until "show" is clicked).
{
  const flow = JSON.parse(read(FL.RESOLVED)); const P = JSON.parse(read('factory/planning.json'));
  const where = { projectPrompt: () => false, about: (c) => pl.CHECKS[c]?.about || '' };
  const st = { ...base(flow), planning: P, flowView: FV.flowView(FV.layersFor(dir, flow), where), adapt: null,
    exists: { 'factory/draft/DECISIONS.md': false, 'factory/CONTRACT.md': false, 'factory/plan.json': false, 'factory/IMPROVEMENTS.md': false },
    chat: [{ role: 'tool', text: `harness → pi: Planning stage 1 of ${flow.stages.length}: ${flow.stages[0].title}` }] };
  page('25-adapt-planning', st, "cache.stagesOpen = true; tab = 'chat';");
}
console.log('pages written to', out);
if (png) {
  const { chromium } = (await import('node:module')).createRequire(import.meta.url)('playwright');   // installed globally, outside the project's dependencies
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' });
  const only = process.argv.filter((a) => /^\d+$/.test(a));   // e.g. `--png 23` captures only picture 23
  for (const p of pages.filter((x) => !only.length || only.some((n) => x.file.split('/').pop().startsWith(n + '-')))) {
    const pg = await ctx.newPage(); await pg.goto('file://' + p.file); await pg.waitForTimeout(400);
    if (p.scroll) { await pg.evaluate((id) => [...document.querySelectorAll('#' + id)].find((e) => e.offsetParent)?.scrollIntoView({ block: 'end' }), p.scroll); await pg.waitForTimeout(200); }
    const name = p.file.split('/').pop().replace('.html', '.png'); await pg.screenshot({ path: join(F, 'docs/img', name) }); console.log('captured', name);
  }
  await browser.close();
}
process.exit(0);
