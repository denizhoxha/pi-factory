// Builds the pages the documentation screenshots are taken from: the real Factory window, filled with the state of a
// real finished project. Usage: node --experimental-strip-types scripts/doc-shots.mjs <project folder> <output folder>
//   --png also captures, with Playwright (1440×900, @2x, dark), the pictures the docs take from a sample project into docs/img/;
//   with numbers, only those. The stand-ins for the real-run pictures (01–04, 06–09) are written as pages and never captured.
// Planning screens use a short sample conversation.
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const F = join(dirname(fileURLToPath(import.meta.url)), '..');
// Never the machine's own metrics store or settings folder (~/.pi-factory): both are temporary folders here.
{ const { mkdtempSync } = await import('node:fs'); const { tmpdir } = await import('node:os');
  process.env.PI_FACTORY_DB ||= join(mkdtempSync(join(tmpdir(), 'pf-db-')), 'metrics.db'); process.env.PI_FACTORY_HOME ||= mkdtempSync(join(tmpdir(), 'pf-home-')); }
const ui = await import(`${F}/src/view/ui.ts`), pl = await import(`${F}/src/planning/planning.ts`), B = await import(`${F}/src/view/build.ts`), M = await import(`${F}/src/sessions/metrics.ts`), T = await import(`${F}/src/plan/tryout.ts`), db = await import(`${F}/src/store/db.ts`);
const FL = await import(`${F}/src/flow/flow.ts`), FV = await import(`${F}/src/view/flowview.ts`);
// The Flow list of the Start tab (#111), as index.ts builds it for a folder.
const flowPick = (dir) => ({ new: FL.flowPick(dir, 'new'), change: FL.flowPick(dir, 'change') });
// A view of a rewound moment is built with the clock at that moment, so no time in it is counted up to today.
const at = (t, fn) => { const now = Date.now; Date.now = () => t; try { return fn(); } finally { Date.now = now; } };
const [root, out] = process.argv.slice(2); mkdirSync(out, { recursive: true });
// The pictures a sample project makes (CONTRIBUTING.md). Every other page this script writes is a stand-in for a picture of the real run.
const FROM_SAMPLE = ['05-flow', '05b-flow-running', '06c-session', '10-pipeline', '11-change-start', '12-discovery', '13-bundle', '14-bundle-gate', '53-knowledge', '59-scaffold', '60-scaffold-approval', '11-flow-graph', '12-build-parallel', '13-flow-graph-running', '14-pipeline-graph'];
const shoot = async () => { if (!process.argv.includes('--png')) return; const { capture, onlyFrom } = await import('./capture.mjs');
  await capture(FROM_SAMPLE.map((n) => join(out, `${n}.html`)).filter((f) => existsSync(f)), onlyFrom(process.argv.slice(4))); };
const read = (f) => readFileSync(join(root, f), 'utf8');
const plan = JSON.parse(read('factory/plan.json')); const events = ui.readEvents(root);
const branch = [...events].reverse().find((e) => e.event === 'git' && e.on)?.branch || '';
const safe = (s) => JSON.stringify(s).replace(/</g, '\\u003c');
const common = { stages: pl.stagesFor('new').map((s) => ({ id: s.id, title: s.title, prompt: pl.promptFor(s.id, 'new') })), mode: 'new', repo: null, agents: [], approaches: [], spent: { runTokens: 0, cap: plan.cap?.runTokens || 0, msTokens: 0, msCap: plan.budget?.tokens || 0 }, session: {}, sessions: [], changed: [], commands: Object.entries(plan.commands || {}).map(([name, c]) => ({ name, description: c.description, takesArgs: c.run.includes('{args}') })),
  working: false, question: null, pipeline: B.pipelineOf(plan), stageTemplates: Object.values(B.STAGE_TEMPLATES), pipelineEditable: true, triage: null, light: null, tcStamp: null, tcRuns: [], tryout: null, chat: [],
  tests: pl.testFiles(root), product: ['index.html', 'js/logic.js', 'test/logic.test.js', 'tools/lint-rules.mjs', 'tools/exercise-logic.mjs'],
  exists: { 'factory/draft/DECISIONS.md': true, 'factory/CONTRACT.md': true, 'factory/plan.json': true, 'factory/IMPROVEMENTS.md': false } };
const done = { ...ui.buildState(root, plan, { running: false, scanning: false, current: -1, approvals: { ok: true, problems: [] } }), ...common, hasPlan: true, planning: { active: false, idea: "A 3D Rubik's cube in the browser: 12 move buttons, Shuffle, Auto Solve." }, flow: pl.flowPreview(plan),
  build: B.buildView(root, plan, { running: false, current: -1, working: false, agents: [], branch, gateWatch: null, mainId: '', awaiting: '', cap: plan.cap?.runTokens || 0 }) };
const none = { name: 'rubiks-cube', milestones: [], approved: [], locked: [], maxAttempts: 0 };
const blank = { ...ui.buildState(join(out, 'nothing-here'), none, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: [] } }), ...common, tests: [], product: [], exists: {}, pipeline: [], commands: [], hasPlan: false, planning: null, flow: null, build: null, flowPick: flowPick(join(out, 'nothing-here')) };
// Nothing of the machine it was made on belongs in a published picture: the home folder is written as ~.
const home = process.env.HOME || '/nowhere'; const user = home.split('/').filter(Boolean).pop() || 'nobody';
const page = (name, st, extra = '') => writeFileSync(join(out, `${name}.html`), ui.buildHtml(st).replace('render();\n</script>', `${extra} render();\n</script>`).split(home).join('~').split(user).join('you'));

// Graph plans (issue #2): the pictures of milestones built at the same time come from scripts/sample-graph-project.
const G = await import(`${F}/src/plan/graph.ts`);
if (G.milestoneGraph(plan).graph) {
  const idea = 'A small notes tool: add, list, search, save, and a command line.';
  const base = { ...done, product: ['src/notes.js', 'src/store.js', 'src/search.js', 'src/cli.js'], planning: { active: false, idea } };
  // 11. Flow before the run: the milestone graph, and the stage graph inside each milestone.
  page('11-flow-graph', { ...base, approvals: { ok: false, problems: ['not approved yet'] }, build: null }, "tab = 'flow';");
  // 12 and 13. The run rewound to a moment when two milestones were being built at once: the latest moment at which the
  // largest number of milestones had a worker running. Events and sessions after it are left out; nothing is invented.
  const recs = B.readRecs(root); const workers = recs.filter((r) => r.role === 'worker' && r.ended);
  const inFlight = (t) => new Set(workers.filter((r) => r.started <= t && r.ended > t).map((r) => r.milestone));
  const T = workers.map((r) => r.started + 500).sort((a, b) => inFlight(b).size - inFlight(a).size || b - a)[0];
  const flying = [...inFlight(T)].sort();
  const rw = join(out, '.rewind-graph'); mkdirSync(join(rw, 'factory'), { recursive: true });
  writeFileSync(join(rw, 'factory/plan.json'), JSON.stringify(plan));
  writeFileSync(join(rw, 'factory/progress.jsonl'), events.filter((e) => Date.parse(e.at) <= T).map((e) => JSON.stringify(e)).join('\n') + '\n');
  const then = recs.filter((r) => r.started <= T).map((r) => (r.ended && r.ended > T ? { ...r, ended: undefined, verdict: undefined, commit: undefined, changed: undefined, lines: r.lines.slice(0, 1), now: 'writing ' + (r.files || []).join(', ') } : r));
  writeFileSync(join(rw, 'factory/agents.jsonl'), then.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const busy = then.filter((r) => !r.ended);
  const running = { ...ui.buildState(rw, plan, { running: true, scanning: false, current: -1, approvals: { ok: true, problems: [] } }), ...common, ...base, running: true, currentId: '', flow: pl.flowPreview(plan),
    agents: busy, build: at(T, () => B.buildView(rw, plan, { running: true, current: -1, working: false, agents: busy, branch, gateWatch: null, mainId: '', awaiting: '', cap: plan.cap?.runTokens || 0, inFlight: flying })) };
  page('12-build-parallel', running, `Date.now = () => ${T}; cache.bm = ${safe(flying[0])}; cache.bmUser = true; tab = 'build';`);
  page('13-flow-graph-running', running, `Date.now = () => ${T}; tab = 'flow';`);
  // 14. Pipeline: stages with needs, drawn as a graph.
  page('14-pipeline-graph', base, "tab = 'pipeline';");
  console.log('graph pages written to', out, '· in flight at the rewound moment:', flying.join(', '));
  await shoot(); process.exit(0);
}

// 1. The first screen: say what you want.
page('01-start', blank, "tab = 'start';");
// 2. The interview: one question at a time, with a recommended answer.
const idea = "A 3D Rubik's cube in the browser: 12 move buttons, Shuffle, Auto Solve.";
page('02-interview', { ...blank, working: false, planning: { active: true, idea, stage: 'interview', problems: ['factory/draft/DECISIONS.md does not exist yet'] },
  chat: [{ role: 'tool', text: 'harness → pi: Planning stage 1 of 7: Interview' }, { role: 'question', text: 'Which moves do the 12 buttons make?' }, { role: 'user', text: '6 faces × 2 directions' },
    { role: 'assistant', text: "Noted: **12 buttons** = `U U' D D' L L' R R' F F' B B'`.\n- fixed orientation\n- no whole-cube rotations" }, { role: 'question', text: 'Should Auto Solve find a short solution, or undo the recorded moves?' }],
  question: { id: 'q2', question: 'Should **Auto Solve** find a short solution, or undo the recorded moves?', recommended: 'Undo recorded moves', options: [{ label: 'Undo recorded moves', description: 'Simple and always correct; a 20-move shuffle takes 20 moves to solve' }, { label: 'Short solution', description: 'A real solver, about 20 moves; a hard milestone that needs an approach note' }, { label: 'Both, with a switch', description: 'Undo first; the short solver goes to Later' }] } }, "tab = 'chat';");
// 3. Documents: the contract pi wrote, which you read and approve.
const st3 = { ...blank, exists: common.exists, tests: common.tests, planning: { active: true, idea, stage: 'contract', problems: [] } };
page('03-contract', st3, `docPath = 'factory/CONTRACT.md'; cache['doc:' + docPath] = ${safe(read('factory/CONTRACT.md'))}; tab = 'docs';`);
// 4. Test the tests: the real result of this project.
const pj = JSON.parse(read('factory/planning.json')); const tcs = events.filter((e) => e.event === 'testcheck' && e.ok !== undefined);
const lastTc = Date.parse(tcs[tcs.length - 1]?.at || 0);
page('04-testcheck', { ...blank, exists: common.exists, tests: common.tests, planning: { active: true, idea, stage: 'testcheck', problems: [], testcheck: pj.testcheck }, tcStamp: { at: pj.testcheck?.at || lastTc, changed: (pj.testcheck?.at || lastTc) - 60000, file: 'factory/acceptance/m3-solve.test.mjs' },
  tcRuns: tcs.slice(-12).map((e) => ({ at: e.at, ok: !!e.ok, rate: e.rate || 0, mutants: e.mutants || 0, failing: e.failing || 0 })) }, "tab = 'testcheck';");
// 5. Flow: what a run will do, before you approve.
page('05-flow', { ...done, approvals: { ok: false, problems: ['not approved yet'] }, build: null }, "tab = 'flow';");
// 5b. Flow during a run: this project rewound to a moment of its own build. Events and sessions after that moment are left out,
// and the sessions that were working then are shown working, with the clock of the page stopped at that moment. Nothing is invented.
{
  const recsAll = B.readRecs(root).filter((r) => r.role === 'worker' && !r.rework && r.ended);
  const per = new Map(); for (const r of recsAll) per.set(r.milestone, [...(per.get(r.milestone) || []), r]);
  const idx = (id) => plan.milestones.findIndex((m) => m.id === id);   // the milestone with the most steps; of equals, the later one
  const [mid, ws] = [...per].sort((a, b) => new Set(b[1].map((r) => r.step)).size - new Set(a[1].map((r) => r.step)).size || idx(b[0]) - idx(a[0]))[0] || [];
  if (mid) {
    const last = ws.reduce((a, r) => (r.started > a.started ? r : a)); const T = Math.round(last.started + (last.ended - last.started) / 2);
    const rw = join(out, '.rewind'); mkdirSync(join(rw, 'factory'), { recursive: true });
    writeFileSync(join(rw, 'factory/plan.json'), JSON.stringify(plan));
    writeFileSync(join(rw, 'factory/progress.jsonl'), events.filter((e) => Date.parse(e.at) <= T).map((e) => JSON.stringify(e)).join('\n') + '\n');
    const then = B.readRecs(root).filter((r) => r.started <= T).map((r) => (r.ended && r.ended > T ? { ...r, ended: undefined, verdict: undefined, now: 'working' } : r));
    writeFileSync(join(rw, 'factory/agents.jsonl'), then.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const cur = plan.milestones.findIndex((m) => m.id === mid); const busy = then.filter((r) => !r.ended);
    const st = { ...ui.buildState(rw, plan, { running: true, scanning: false, current: cur, approvals: { ok: true, problems: [] } }), ...common, hasPlan: true, running: true, currentId: mid, planning: { active: false, idea: done.planning.idea }, flow: pl.flowPreview(plan),
      build: at(T, () => B.buildView(rw, plan, { running: true, current: cur, working: false, agents: busy, branch, gateWatch: null, mainId: '', awaiting: '', cap: plan.cap?.runTokens || 0 })) };
    // The running milestone is scrolled to the top of the flow, 8 px below its edge, after the first render (#22: the picture was
    // scrolled by hand before, so no script could make it again).
    page('05b-flow-running', st, `Date.now = () => ${T}; tab = 'flow'; setTimeout(() => { const c = document.querySelector('#flowCol'); const m = c && [...c.querySelectorAll('.fms')].find((e) => e.innerHTML.includes('▶ now')); if (m) c.scrollTop = Math.round(m.getBoundingClientRect().top - c.getBoundingClientRect().top - 8); }, 0);`);
  }
}
// 10. Pipeline: the chain every milestone passes, drawn above the list you edit.
page('10-pipeline', done, "tab = 'pipeline';");
// 7. Try it: the harness really starts the product and checks that it loads.
const spec = T.tryoutOf(plan, root); await T.tryStart(root, spec, () => {});
const tr = T.tryState(); T.tryStop();
const checks = (plan.humanGates || []).map((text, i) => ({ text, ok: i === 0 ? true : null, note: '', at: i === 0 ? new Date().toISOString() : '' }));
page('07-tryit', { ...done, tryout: { spec, ...tr, checks, branch, agent: null } }, "tab = 'try';");
// 6. Build: the finished run of this project (written after 7 so the banner offers Try it).
const lastM = plan.milestones[plan.milestones.length - 1].id; const evf = (n) => { try { return read(`factory/evidence/${lastM}/${n}.txt`); } catch { return ''; } };
page('06-build', { ...done, tryout: { spec, ...tr, checks, branch, agent: null } }, `cache['ev:${lastM}/review'] = ${safe(evf('review'))}; cache.bs = 'g:review'; cache.bsUser = true; tab = 'build';`);
// 6c. One session in Build: what the plan allowed it to load, and what it had (issue #6). Only when a record says so.
const allowedRec = B.readRecs(root).filter((r) => r.allowed && r.loaded).pop();
if (allowedRec) page('06c-session', { ...done, tryout: { spec, ...tr, checks, branch, agent: null } }, `cache.bm = '${allowedRec.milestone}'; cache.bmUser = true; cache.bs = 's:${allowedRec.id}'; cache.bsUser = true; cache.bt = 'live'; tab = 'build';`);
// 8. Metrics: every session of the project, measured from the saved logs.
const entries = []; let n = 0; const recs = new Map(B.readRecs(root).map((r) => [r.id, r]));
const load = (file) => { try { return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const mains = new Map(); try { for (const l of read('factory/sessions.jsonl').split('\n').filter(Boolean)) { const x = JSON.parse(l); if (x.file && x.id) mains.set(x.id, x.file); } } catch { /* none */ }
for (const [id, file] of mains) { const es = load(file); if (es.some((e) => e.type === 'message')) { n++; for (const e of es) entries.push({ ...e, __s: `main:${id}` }); } }
const dir = join(root, 'factory/.sessions');
for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith('.jsonl')).sort() : []) {
  const id = f.replace(/\.jsonl$/, '').split('_').pop(); const r = recs.get(id);
  const label = !r ? 'Other sessions' : r.role === 'worker' ? `Workers: ${r.milestone}` : r.role === 'reviewer' || r.role === 'fixer' ? `Review and fixes: ${r.milestone}` : r.role === 'checker' ? 'Checker' : r.stage === 'triage' ? 'Checks before the build (triage, test check)' : `${r.role}: ${r.milestone || ''}`;
  const es = load(join(dir, f)); if (!es.some((e) => e.type === 'message')) continue;
  n++; let first = true; for (const e of es) { entries.push({ ...e, __s: `w:${id}`, ...(first && e.type === 'message' ? { __label: label } : {}) }); if (e.type === 'message') first = false; }
}
const metrics = { ...M.analyze(entries, events, 0), scope: 'project', sessions: n, session: '', at: new Date().toISOString(), trend: db.trend(root), families: db.families(root) };
// 11 and 12. A change to an existing project (#4), from scripts/sample-change: copied to a temp folder and committed, so the
// harness's own code inspects the repository and runs the commands its DISCOVERY.md names. The sample itself is written by hand.
{
  const bf = await import(`${F}/src/project/brownfield.ts`); const { cpSync, mkdtempSync } = await import('node:fs'); const { execFileSync, spawnSync } = await import('node:child_process'); const { tmpdir } = await import('node:os');
  const src = join(F, 'scripts/sample-change'); const dir = join(mkdtempSync(join(tmpdir(), 'pf-shots-')), 'greet'); cpSync(src, dir, { recursive: true, filter: (p) => !p.endsWith('README.md') || dirname(p) !== src });
  const g = (...a) => execFileSync('git', ['-c', 'user.name=you', '-c', 'user.email=you@localhost', ...a], { cwd: dir });
  g('init', '-q', '-b', 'main'); g('add', '-A', '--', '.', ':(exclude)factory'); g('commit', '-q', '-m', 'greet 1.4');
  const sh = async (cmd, cwd) => { const r = spawnSync('bash', ['-c', cmd], { cwd, encoding: 'utf8' }); return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}` }; };
  const repo = await bf.inspectRepo(dir, sh); const disc = await bf.checkDiscovery(dir, sh);
  if (disc.length) throw new Error(`the sample's Discovery does not pass: ${disc.join('; ')}`);
  const cstages = pl.stagesFor('change').map((s) => ({ id: s.id, title: s.title, prompt: pl.promptFor(s.id, 'change') }));
  const cblank = { ...blank, name: 'greet', root: '~/code/greet', stages: cstages, mode: 'change', repo: { ...repo, tracked: repo.tracked.length }, flowPick: flowPick(dir) };
  const cidea = "Add a shout function: shout('hi') returns 'HI'. greet must not change.";
  page('11-change-start', cblank, `tab = 'start'; cache.idea = ${safe(cidea)};`);
  const ran = JSON.parse(readFileSync(join(dir, 'factory/discovery.json'), 'utf8')).results;
  // The planning panel and the Documents tab as index.ts fills them: the flow's stages, each with its documents and checks.
  const cflow = FL.flowFor('change'); const cview = FV.flowView(FV.layersFor(dir, cflow), { projectPrompt: () => false, about: (c) => pl.CHECKS[c]?.about || '' });
  const cplanning = { active: true, mode: 'change', idea: cidea, stage: 'discovery', problems: [] };
  page('12-discovery', { ...cblank, flowPick: null, flowView: cview, docs: ui.docsFor(dir, { view: cview, planning: cplanning, plan: null, mode: 'change', approvals: cblank.approvals, changed: [], product: [], working: false }), exists: { 'factory/DISCOVERY.md': true, 'factory/draft/DECISIONS.md': false, 'factory/CONTRACT.md': false, 'factory/tests.json': false, 'factory/plan.json': false, 'factory/CHANGE.md': false, 'factory/IMPROVEMENTS.md': false },
    planning: cplanning,
    chat: [{ role: 'tool', text: 'harness → pi: Planning stage 1 of 8: Discovery' }, { role: 'assistant', text: `Read package.json, README.md, src/ and test/. Wrote **factory/DISCOVERY.md**.` },
      { role: 'tool', text: `harness ran test: \`${ran.test.cmd}\` → exit ${ran.test.code} in ${ran.test.ms} ms` }] },
    `docPath = 'factory/DISCOVERY.md'; cache['doc:' + docPath] = ${safe(readFileSync(join(dir, 'factory/DISCOVERY.md'), 'utf8'))}; tab = 'docs';`);
}
// 13 and 14. A plan that chose a bundle (#5), from scripts/sample-bundle: the bundle is installed by the harness's own code,
// with the tools it was tested with linked in, so the window shows what a real project would. The sample is written by hand.
{
  const bu = await import(`${F}/src/project/bundles.ts`); const { cpSync, mkdtempSync, symlinkSync } = await import('node:fs'); const { tmpdir } = await import('node:os');
  const dir = join(mkdtempSync(join(tmpdir(), 'pf-shots-')), 'notes'); cpSync(join(F, 'scripts/sample-bundle'), dir, { recursive: true, filter: (p) => !p.endsWith('README.md') });
  const tools = join(F, '.cache/bundle-tools/ts-three-tier/node_modules');
  if (!existsSync(tools)) throw new Error('run `npm run bundle-tools` first: the bundle pictures show the tools as installed');
  symlinkSync(tools, join(dir, 'node_modules'), 'dir');
  const raw = JSON.parse(readFileSync(join(dir, 'factory/plan.json'), 'utf8'));
  const faults = bu.installBundles(dir, raw); if (faults.length) throw new Error(faults.join('; '));
  const bplan = bu.withBundles(raw, dir);
  const st = { ...ui.buildState(dir, bplan, { running: false, scanning: false, current: -1, approvals: { ok: false, problems: ['not approved yet'] } }), ...common, name: 'notes', root: '~/code/notes', hasPlan: true,
    planning: { active: true, idea: 'A notes page in TypeScript: add a note, see the newest first.', stage: 'plan', problems: [] }, flow: pl.flowPreview(bplan), bundles: bu.bundleView(dir, bplan),
    pipeline: B.pipelineOf(bplan), commands: Object.entries(bplan.commands || {}).map(([name, c]) => ({ name, description: c.description, takesArgs: c.run.includes('{args}') })), build: null };
  page('13-bundle', st, "cache.flowSel = { t: 'bundle', s: 'ts-three-tier' }; tab = 'flow';");
  page('14-bundle-gate', st, "cache.flowSel = { t: 'gate', m: 'M1' }; tab = 'flow';");
  // 59 and 60. The scaffold (#135): the same plan in an empty folder (no tsconfig.json yet), with the name the plan gives.
  // The Flow graph shows the scaffold node before the first milestone, the Approval tab the line with the starting files.
  {
    const sc = await import(`${F}/src/project/scaffold.ts`); const { rmSync } = await import('node:fs');
    const edir = join(mkdtempSync(join(tmpdir(), 'pf-shots-')), 'notes'); cpSync(dir, edir, { recursive: true, verbatimSymlinks: true }); rmSync(join(edir, 'tsconfig.json'));
    const eplan = { ...bplan, scaffold: { name: 'notes' } };
    const est = { ...st, scaffold: sc.scaffoldView(edir, eplan) }; if (!est.scaffold) throw new Error('the sample folder is not empty: ' + sc.leftovers(edir, eplan).join(', '));
    page('59-scaffold', est, "cache.flowSel = { t: 'scaffold' }; tab = 'flow';");
    const afiles = [...bu.filesUnder(join(edir, 'factory')).map((f) => `factory/${f}`).filter((f) => !f.startsWith('factory/knowledge/') && !f.endsWith('IMPROVEMENTS.md')), ...bu.filesUnder(join(edir, 'tools')).map((f) => `tools/${f}`)];
    page('60-scaffold-approval', est, `cache.approval = ${safe({ files: afiles, text: '', view: ui.approvalView(edir, afiles, []) })}; tab = 'approval'; setTimeout(() => { const h = [...document.querySelectorAll('h2')].find((x) => x.textContent === 'Starting files'); if (h) { h.nextElementSibling.nextElementSibling.open = true; h.scrollIntoView({ block: 'start' }); } }, 0);`);
  }
  // 53. Knowledge on the Documents tab (#141): the bundle's layers, a file of the person's, and a lesson added from the first
  // proposal of IMPROVEMENTS.md with the harness's own code; the second waits with its button. The plan is approved here.
  const K = await import(`${F}/src/context/knowledge.ts`);
  const approvedAt = K.knowledgeVersion(K.knowledgeItems(dir, bplan));
  K.addLesson(dir, 1, new Date('2026-12-11T09:00:00Z'));
  const kst = { ...st, approvals: { ok: true, problems: [] }, planning: { active: false, idea: st.planning.idea }, revision: 1, exists: { ...common.exists, 'factory/IMPROVEMENTS.md': true },
    knowledge: K.knowledgeView(dir, bplan, approvedAt) };
  page('53-knowledge', kst, `docPath = 'factory/IMPROVEMENTS.md'; cache['doc:' + docPath] = ${safe(readFileSync(join(dir, 'factory/IMPROVEMENTS.md'), 'utf8'))}; tab = 'docs';`);
}
page('08-metrics', done, `cache.metrics = ${safe(metrics)}; cache.mScope = 'project'; tab = 'metrics';`);
console.log('pages written to', out, '·', n, 'sessions in metrics');
await shoot(); process.exit(0);
