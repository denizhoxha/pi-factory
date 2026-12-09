#!/usr/bin/env node
// Architecture check of the ts-three-tier bundle, run by the harness at the gate of every milestone:
//   node tools/bundle/ts-three-tier/arch.mjs
// The layers and the allowed directions are read from bundle.json next to this file. Every other direction between two
// layers is forbidden; the dependency-cruiser rules are generated from that table, so nobody edits a tool config by hand.
// Imports inside one layer, and imports of files in no layer, are allowed.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { layers, allow } = JSON.parse(readFileSync(join(here, 'bundle.json'), 'utf8'));
const names = Object.keys(layers);
const ok = (a, b) => allow.some(([x, y]) => x === a && y === b);
// "src/ui/**" → "^src/ui/"; a glob with a star in the middle keeps its meaning as a regular expression.
const pathRe = (g) => '^' + g.replace(/\/\*\*$/, '/').split('**').map((x) => x.split('*').map((y) => y.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*');
const forbidden = names.flatMap((a) => names.filter((b) => a !== b && !ok(a, b)).map((b) => ({ name: `${a}-to-${b}`, severity: 'error', from: { path: pathRe(layers[a]) }, to: { path: pathRe(layers[b]) } })));
const roots = [...new Set(names.map((n) => layers[n].split('/')[0]))].filter((d) => existsSync(d));
if (!roots.length) { console.log('architecture: no layer folder exists yet, nothing to check'); process.exit(0); }

const { cruise } = await import('dependency-cruiser');
const r = await cruise(roots, { validate: true, ruleSet: { forbidden }, tsPreCompilationDeps: true, doNotFollow: { path: 'node_modules' } }, { extensions: ['.ts', '.tsx', '.js', '.mjs'] });
const out = r.output;
const directions = allow.map(([a, b]) => `${a} → ${b}`).join(', ');
const via = (a, b) => names.find((x) => ok(a, x) && ok(x, b));
const lines = out.summary.violations.filter((v) => v.rule.severity === 'error').map((v) => {
  const [a, b] = v.rule.name.split('-to-'); const through = via(a, b);
  return `${v.from} imports ${v.to} [architecture] the ${a} layer may not use the ${b} layer. Allowed directions: ${directions}. ${through ? `Go through the ${through} layer instead.` : `Move the code into a layer ${a} may use, or ask the human to change the layer table.`}`;
});
if (lines.length) { console.log(lines.join('\n')); process.exit(1); }
console.log(`architecture: ${out.summary.totalCruised} files, layers ${names.join(', ')}, no forbidden import`);
