#!/usr/bin/env node
// Architecture check of the TypeScript bundles (ts-three-tier, react-spa, lit-components: one script, the same file in
// each bundle), run by the harness at the gate of every milestone:
//   node tools/bundle/<id>/arch.mjs
// The layers and the allowed directions are read from bundle.json next to this file. Every other direction between two
// layers is forbidden; the dependency-cruiser rules are generated from that table, so nobody edits a tool config by hand.
// Imports inside one layer, and imports of files in no layer, are allowed. A layer the bundle lists in "isolate" (#138)
// is the exception: each folder directly inside it is a slice of its own, and one slice may not import another. A file
// directly inside it is a slice too, together with the files that share its name up to the first dot (cart.ts, cart.test.ts).
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { layers, allow, isolate = [] } = JSON.parse(readFileSync(join(here, 'bundle.json'), 'utf8'));
const names = Object.keys(layers);
const ok = (a, b) => allow.some(([x, y]) => x === a && y === b);
// "src/ui/**" → "^src/ui/"; a glob with a star in the middle keeps its meaning as a regular expression.
const pathRe = (g) => '^' + g.replace(/\/\*\*$/, '/').split('**').map((x) => x.split('*').map((y) => y.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*');
const forbidden = names.flatMap((a) => names.filter((b) => a !== b && !ok(a, b)).map((b) => ({ name: `${a}-to-${b}`, severity: 'error', from: { path: pathRe(layers[a]) }, to: { path: pathRe(layers[b]) } })));
// "src/features/**" isolated: from src/features/<slice>/ to src/features/<another slice>/.
const base = (g) => pathRe(g).replace(/\/$/, '');
const sliced = isolate.map((a) => ({ name: `${a}-isolated`, severity: 'error', from: { path: `${base(layers[a])}/([^/.]+)[/.]` }, to: { path: `${base(layers[a])}/[^/.]+[/.]`, pathNot: `${base(layers[a])}/$1[/.]` } }));
const roots = [...new Set(names.map((n) => layers[n].split('/')[0]))].filter((d) => existsSync(d));
if (!roots.length) { console.log('architecture: no layer folder exists yet, nothing to check'); process.exit(0); }

const { cruise } = await import('dependency-cruiser');
const r = await cruise(roots, { validate: true, ruleSet: { forbidden: [...forbidden, ...sliced] }, tsPreCompilationDeps: true, doNotFollow: { path: 'node_modules' } }, { extensions: ['.ts', '.tsx', '.js', '.mjs'] });
const out = r.output;
const directions = allow.map(([a, b]) => `${a} → ${b}`).join(', ');
const via = (a, b) => names.find((x) => ok(a, x) && ok(x, b));
const lines = out.summary.violations.filter((v) => v.rule.severity === 'error').map((v) => {
  if (v.rule.name.endsWith('-isolated')) { const a = v.rule.name.slice(0, -9); const dir = layers[a].replace(/\/\*\*$/, '');
    const what = v.from.slice(dir.length + 1).includes('/') ? 'folder' : 'file';
    return `${v.from} imports ${v.to} [architecture] one ${what} of the ${a} layer may not use another: each ${what} in ${dir}/ stands alone${what === 'file' ? ' (with the files that share its name: x.ts, x.test.ts)' : ''}. Move what both need into a layer ${a} may use${names.some((x) => ok(a, x)) ? ` (${names.filter((x) => ok(a, x)).join(', ')})` : ''}, or let a layer above combine the two.`; }
  const [a, b] = v.rule.name.split('-to-'); const through = via(a, b);
  return `${v.from} imports ${v.to} [architecture] the ${a} layer may not use the ${b} layer. Allowed directions: ${directions}. ${through ? `Go through the ${through} layer instead.` : `Move the code into a layer ${a} may use, or ask the human to change the layer table.`}`;
});
if (lines.length) { console.log(lines.join('\n')); process.exit(1); }
console.log(`architecture: ${out.summary.totalCruised} files, layers ${names.join(', ')}, no forbidden import${isolate.length ? `, ${isolate.join(', ')} isolated` : ''}`);
