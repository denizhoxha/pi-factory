#!/usr/bin/env node
// The picture of a self-hosted run for the docs (issue #7): the Factory window's Build tab, filled with the real state of a
// finished run in <project folder> (its factory/ folder: plan, progress log, session records). Nothing is invented.
// Usage: node scripts/self-host/shot.mjs <project folder> <output.html>, then capture the page (1440×900, @2x, dark).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const F = join(dirname(fileURLToPath(import.meta.url)), '../..');
const ui = await import(`${F}/src/view/ui.ts`), pl = await import(`${F}/src/planning/planning.ts`), B = await import(`${F}/src/view/build.ts`);
const [root, out] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(join(root, 'factory/plan.json'), 'utf8')); const planning = JSON.parse(readFileSync(join(root, 'factory/planning.json'), 'utf8'));
const branch = [...ui.readEvents(root)].reverse().find((e) => e.event === 'git' && e.on)?.branch || '';
const st = { ...ui.buildState(root, plan, { running: false, scanning: false, current: -1, approvals: { ok: true, problems: [] } }),
  stages: pl.stagesFor('change').map((s) => ({ id: s.id, title: s.title, prompt: pl.promptFor(s.id, 'change') })), mode: 'change', repo: null, agents: [], approaches: [],
  spent: { runTokens: 0, cap: plan.cap?.runTokens || 0, msTokens: 0, msCap: plan.budget?.tokens || 0 }, session: {}, sessions: [], changed: [],
  commands: Object.entries(plan.commands || {}).map(([name, c]) => ({ name, description: c.description, takesArgs: c.run.includes('{args}') })),
  working: false, question: null, pipeline: B.pipelineOf(plan), stageTemplates: Object.values(B.STAGE_TEMPLATES), pipelineEditable: false, triage: null, light: null,
  tcStamp: null, tcRuns: [], tryout: null, chat: [], tests: pl.testFiles(root), product: [], exists: {}, hasPlan: true,
  planning: { active: false, idea: planning.idea }, flow: pl.flowPreview(plan),
  build: B.buildView(root, plan, { running: false, current: -1, working: false, agents: [], branch, gateWatch: null, mainId: '', awaiting: '', cap: plan.cap?.runTokens || 0 }) };
// No path of the machine it ran on belongs in a published picture.
const home = process.env.HOME || '/nowhere';
// Open the first milestone's review, with its evidence, as the window would after a click.
const m1 = plan.milestones[0].id; let ev = ''; try { ev = readFileSync(join(root, `factory/evidence/${m1}/review.txt`), 'utf8'); } catch { /* no review */ }
const pick = `cache['ev:${m1}/review'] = ${JSON.stringify(ev).replace(/</g, '\\u003c')}; cache.bm = '${m1}'; cache.bmUser = true; cache.bs = 'g:review'; cache.bsUser = true; `;
writeFileSync(out, ui.buildHtml(st).replace('render();\n</script>', `${pick}tab = 'build'; render();\n</script>`).split(root).join('~/pi-factory-work').split(home).join('~'));
