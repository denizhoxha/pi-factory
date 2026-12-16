// The pictures of a company flow for the docs (#48): the real Factory window, filled with the state of the real runs in
// scripts/sample-flow (made by scripts/sample-flow.mjs). Nothing is invented: the flow view, the problems, the refusal and the
// build rows come from the harness's own code reading those folders.
// Usage: node --experimental-strip-types scripts/flow-shots.mjs <output folder> [--png [number…]]
//   --png also captures each page with Playwright (1440×900, @2x, dark) into docs/img/; with numbers, only those pictures.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const F = join(dirname(fileURLToPath(import.meta.url)), '..');
// Never the machine's own metrics store or settings folder (~/.pi-factory): both are temporary folders here.
{ const { mkdtempSync } = await import('node:fs'); const { tmpdir } = await import('node:os');
  process.env.PI_FACTORY_DB ||= join(mkdtempSync(join(tmpdir(), 'pf-db-')), 'metrics.db'); process.env.PI_FACTORY_HOME ||= mkdtempSync(join(tmpdir(), 'pf-home-')); }
const ui = await import(`${F}/src/view/ui.ts`), pl = await import(`${F}/src/planning/planning.ts`), B = await import(`${F}/src/view/build.ts`);
const FL = await import(`${F}/src/flow/flow.ts`), FV = await import(`${F}/src/view/flowview.ts`);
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
  // The list of changes stays folded (the panel shows their count), so the stage card with its checks and the open problem fit.
  pages.push(page('16-flow-planning', st, "cache.stageCard = true; tab = 'chat';"));
}
// 17. A flow without the test check, refused before planning: the refusal as the harness logged it.
{
  const dir = join(S, 'refused');
  const ev = ui.readEvents(dir).find((e) => e.event === 'flow-refused');
  const none = { name: 'expenses', milestones: [], approved: [], locked: [], maxAttempts: 0 };
  const st = { ...ui.buildState(dir, none, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] } }), ...common(dir, FL.flowFor('new')), name: 'expenses', root: '~/code/expenses',
    hasPlan: false, planning: null, flowView: null, flowPick: { new: FL.flowPick(dir, 'new'), change: FL.flowPick(dir, 'change') }, flowRefused: { flow: ev.flow, faults: FV.refusalView(ev.faults) }, spent: { runTokens: 0, cap: 0, msTokens: 0, msCap: 0 }, commands: [], pipeline: [], flow: null, build: null, exists: {} };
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
  const dir = join(S, 'adapt'); const AD = await import(`${F}/src/adapt/adapt.ts`);
  const none = { name: 'shop', milestones: [], approved: [], locked: [], maxAttempts: 0 };
  const st = { ...ui.buildState(dir, none, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] } }), ...common(dir, FL.flowFor('new')), name: 'shop', root: '~/code/shop',
    hasPlan: false, planning: null, flowView: null, adapt: AD.adaptView(dir), adapting: false, spent: { runTokens: 0, cap: 0, msTokens: 0, msCap: 0 }, commands: [], pipeline: [], flow: null, build: null, exists: {} };
  pages.push(page('19-adapt-approve', st, "tab = 'start';"));
}
// 20. Planning with a pack that adds stages (the tests' agile pack, #49), at the Stories stage: the product owner's skill, and the import check green.
{
  const dir = join(S, 'agile'); const { flow, view } = viewOf(dir); const P = JSON.parse(read(dir, 'factory/planning.json'));
  const none = { name: 'tiny-shop', milestones: [], approved: [], locked: [], maxAttempts: 0 };
  const st = { ...ui.buildState(dir, none, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] } }), ...common(dir, flow), name: 'tiny-shop', root: '~/code/tiny-shop',
    hasPlan: false, planning: P, flowView: view, spent: { runTokens: 0, cap: 0, msTokens: 0, msCap: 0 }, commands: [], pipeline: [], flow: null, build: null,
    exists: { 'factory/draft/DECISIONS.md': true, 'factory/CONTRACT.md': false, 'factory/plan.json': false, 'factory/IMPROVEMENTS.md': false },
    chat: [{ role: 'tool', text: 'harness → pi: Planning stage 3 of 10: Stories (product owner)' }, { role: 'assistant', text: 'Wrote the epic and its three stories in **_agile-output/initiative-tiny-shop/**, with their build order in tickets.toml. Every story has EARS lines and a verification table.' }] };
  pages.push(page('20-pack-planning', st, "cache.stageCard = true; tab = 'chat';"));
}
// 21. A company pack fetched from a git tag (#51): the chain project → acme-agile → agile → standard, and what it changes.
{
  const dir = join(S, 'pack'); const { flow, view } = viewOf(dir); const P = JSON.parse(read(dir, 'factory/planning.json'));
  const none = { name: 'tiny-shop', milestones: [], approved: [], locked: [], maxAttempts: 0 };
  const st = { ...ui.buildState(dir, none, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] } }), ...common(dir, flow), name: 'tiny-shop', root: '~/code/tiny-shop',
    hasPlan: false, planning: P, flowView: view, spent: { runTokens: 0, cap: 0, msTokens: 0, msCap: 0 }, commands: [], pipeline: [], flow: null, build: null,
    exists: { 'factory/draft/DECISIONS.md': false, 'factory/CONTRACT.md': false, 'factory/plan.json': false, 'factory/IMPROVEMENTS.md': false },
    chat: [{ role: 'tool', text: 'harness → pi: Planning stage 1 of 9: Clarify (analyst, PM)' }] };
  pages.push(page('21-pack-chain', st, "cache.flowDiff = true; tab = 'chat';"));
}
// 29 to 33. What the harness itself sent the window, kept by scripts/sample-flow.mjs in <sample>/window/<moment>.json: the
// state, then the answers to what the page asked for (the approval view, a stage's evidence, the metrics, the publish plan).
// The page takes them as it takes them from the factory. Nothing is built here.
// A project without a plan is called by its folder, which was a temporary one: it is given the name of the folder the sample writes (~/code/<name>).
const sent = (name, sample, moment, extra, scroll = '') => {
  const [first, ...rest] = JSON.parse(read(join(S, sample), `window/${moment}.json`));
  const st = first.state.hasPlan && !/^pf-test-/.test(first.state.name) ? first.state : { ...first.state, name: first.state.root.split('/').pop() };   // a plan the harness wrote is called by the folder too
  pages.push({ file: page(name, st, `${rest.map((m) => `window.__factory(${safe(m)});`).join(' ')} ${extra}`), scroll });
};
// 29. A project that holds a flow of its own and has not chosen yet (#111): the Flow list has it selected, and asks.
sent('29-flow-choice', 'pinned', 'start', `cache.idea = ${safe('A page that lists products and adds them to a cart.')}; tab = 'start';`);
// 30. A milestone sign-off (#113): M1 is delivered with the security engineer's answer, M2 waits for it.
sent('30-signoff-build', 'signoff', 'build', "tab = 'build';");
// 31. A planning sign-off (#113): the Approval tab, with the architect's card above the button, which is off.
sent('31-signoff-approval', 'signoff', 'approval', "tab = 'approval';");
// 32. Metrics with two models (#105): the split under By model. The model names are the sample's own, in factory/settings.json.
sent('32-metrics-models', 'signoff', 'metrics', "cache.mScope = 'project'; tab = 'metrics';");
// 33. The pinned adapt card with the publish box (#110): the repository typed in, and the rehearsal the harness answered with.
sent('33-adapt-publish', 'pinned', 'publish', `cache.pubTarget = ${safe('github.com/acme/factory-packs')}; tab = 'start';`);
// 65, 66. A fix that grew (#278, scripts/sample-flow/paths): the note names five files, so the harness offers the light plan
// and the full one; and the light note of the same request, with two requirements and two tests, ready to approve.
sent('65-bigger-path', 'paths', 'bigger', "tab = 'light';");
sent('66-light-change', 'paths', 'light', "tab = 'light';");
// 67. The level of thinking (#280) on the Prompts tab, on the worker's prompt: high for the workers, low for all agents.
sent('67-thinking-level', 'paths', 'thinking', "cache.pfile = 'worker.md'; tab = 'prompts';");
// 34 to 42. One project from the interview to a build (scripts/sample-flow/calc), at six moments the harness sent the window.
// A part further down a tab is scrolled to after the first render, as 05b does: `into(test)` brings the first element that
// passes the test to the bottom edge of what scrolls it.
const into = (sel, starts) => `setTimeout(() => { const e = [...document.querySelectorAll(${safe(sel)})].find((x) => x.offsetParent && x.textContent.trim().startsWith(${safe(starts)})); if (e) e.scrollIntoView({ block: 'end' }); }, 0);`;
// 34. The interview (#118): the second question on its card, and the two buttons of the panel on the left.
sent('34-interview-buttons', 'calc', 'interview', "tab = 'chat';");
// 35, 36. The Test check tab (#120) after two rounds on the same reference: the verdict with its buttons and the two kinds
// of surviving bug; then, scrolled to its end, this round in numbers and the rounds with the reference each one used.
sent('35-testcheck-kinds', 'calc', 'testcheck', "tab = 'testcheck';");
sent('36-testcheck-rounds', 'calc', 'testcheck', `tab = 'testcheck'; ${into('table.mt', 'Round')}`);
// 37. The same moment with "Accept 75% and go on" clicked (#121): the confirmation, with a note typed in.
sent('37-testcheck-accept', 'calc', 'testcheck', `cache.acceptAsk = true; cache.acceptNote = ${safe('The edge at 100 is checked by hand in the try-out.')}; tab = 'testcheck';`);
// 38, 39. The Approval tab: the accepted rate above the button; then, scrolled, the plan's downloads under "How it will be built".
sent('38-approval-accepted', 'calc', 'approval', "tab = 'approval';");
sent('39-approval-downloads', 'calc', 'approval', `tab = 'approval'; ${into('.bcard', 'Downloads')}`);
// 40. The Pipeline tab of the approved plan, scrolled to the Limits form (#123).
sent('40-limits', 'calc', 'limits', "tab = 'pipeline';", 'limitsCard');
// 41. Chat after a worker's model call failed (#119): the line where the answer would be, with Try again.
sent('41-model-error', 'calc', 'model-error', "tab = 'chat';");
// 42. Build after Try again (#122): M1 is built and its gate is green, and the review did not run to a verdict.
sent('42-review-not-run', 'calc', 'review', "cache.bm = 'M1'; cache.bmUser = true; cache.bs = 'g:review'; cache.bsUser = true; tab = 'build';");
// 43 to 51. The moments a run stops for the person (scripts/sample-flow/stops): one run each, as the harness sent it to the window.
const build = (m, row) => `cache.bm = '${m}'; cache.bmUser = true; cache.bs = '${row}'; cache.bsUser = true; tab = 'build';`;
// 43. Stop while a worker was working: the headline says who stopped it, and what Run does next.
sent('43-stopped', 'stops', 'stopped', build('M1', 'g:build'));
// 44. A gate still red after the workers' two rework rounds and the main session's attempts (maxAttempts 2).
sent('44-gate-still-red', 'stops', 'gate', build('M1', 'g:gate'));
// 45. A review whose finding is still open after its fix cycles: the card with Accept the findings and continue.
sent('45-review-findings', 'stops', 'review', build('M1', 'g:review'));
// 46. The plan may be wrong: the signs code counted, and the two choices.
sent('46-plan-may-be-wrong', 'stops', 'health', build('M1', 'g:build'));
// 47. A milestone that used its budget twice and is still red.
sent('47-budget-used', 'stops', 'budget', build('M1', 'g:build'));
// 48. The run at its token cap.
sent('48-cap-reached', 'stops', 'cap', build('M2', 'g:build'));
// 58. The run at its time cap (#216): where the time went, and the ways on.
sent('58-time-cap', 'stops', 'time', build('M2', 'g:build'));
// 49. Two starts refused because of a download: the Log tab has a line for each, with the reason.
sent('49-download-failed', 'stops', 'download', "tab = 'log';");
// 50, 51. An approved file changed during a run: the card on Build, then the Approval tab with the changed lines.
sent('50-locked-file-changed', 'stops', 'locked', build('M2', 'g:gate'));
sent('51-locked-file-approval', 'stops', 'locked-approval', "tab = 'approval';");
// 52. The Context sub-tab (#141) of the last worker of M1/words in the same run: what the layer told it from the run record,
// as given to the model: the two attempts before it and the evidence against each.
{ const sd = JSON.parse(read(join(S, 'stops'), 'window/gate-context.json')).at(-1).sessionDetail;
  sent('52-session-context', 'stops', 'gate-context', `${build('M1', 's:' + sd.id)} cache.bt = 'context';`, 'bOut'); }
// 54. The Context policy on the Approval tab (#141), in the same run as 51: the two numbers the plan changes against the default.
sent('54-context-policy', 'stops', 'locked-approval', `tab = 'approval'; ${into('h2', 'Context policy')}`);
// 55. A run on autopilot (#190), the cap run of 48 again: the pill and Take over in the top bar, and each decision as a line in Chat.
sent('55-autopilot', 'stops', 'autopilot', "tab = 'chat';");
// 56. A step too big for one worker session (#199): the stop with the split the harness checked, and Approve the split and build.
sent('56-step-too-big', 'stops', 'split', build('M1', 'g:build'));
// 61. A Go service with the go-service bundle (#136): the scaffold was written and proven, then the worker let the domain
// import an adapter. The tests pass, the layer check of the bundle turns the gate red and names the allowed directions.
sent('61-go-layers', 'go', 'layers', build('M1', 'g:gate'));
// 62. The same with the java-service bundle (#137): a Maven project from the scaffold, the domain uses an adapter's class.
sent('62-java-layers', 'java', 'layers', build('M1', 'g:gate'));
// 63. A React app with the react-spa bundle (#138): the cart feature imports the search feature. The Vitest gate passes,
// the layer check says that one feature may not use another.
sent('63-react-slices', 'react', 'layers', build('M1', 'g:gate'));
// 64. Web Components with the lit-components bundle (#139): a component uses a service itself. Its test in a real browser
// passes, the layer check says that components go through controllers.
sent('64-lit-layers', 'lit', 'layers', build('M1', 'g:gate'));
// 57. Lessons from the run (#200): the same refusals in several sessions, proposed by the harness with their evidence; Accept or Not now.
sent('57-lessons', 'stops', 'lessons', `${build('M2', 'g:build')} setTimeout(() => { const e = document.getElementById('lessons'); if (e) { e.querySelector('details').open = true; e.scrollIntoView({ block: 'start' }); } }, 0);`);
console.log('pages written to', out);
if (png) { const { capture, onlyFrom } = await import('./capture.mjs'); await capture(pages, onlyFrom(process.argv)); }
process.exit(0);
