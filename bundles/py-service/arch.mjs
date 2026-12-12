#!/usr/bin/env node
// Architecture check of the py-service bundle, run by the harness at the gate of every milestone:
//   node tools/bundle/py-service/arch.mjs
// The layers and the allowed directions are read from bundle.json next to this file. Every other direction between two
// layers is forbidden. The import-linter contracts are generated from that table (one "forbidden" contract per direction),
// so nobody edits a tool config by hand. Imports inside one layer, and of modules in no layer, are allowed.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { layers, allow } = JSON.parse(readFileSync(join(here, 'bundle.json'), 'utf8'));
const names = Object.keys(layers);
const ok = (a, b) => allow.some(([x, y]) => x === a && y === b);
// "app/api/**" → the module "app.api".
const mod = (g) => g.replace(/\/\*\*$/, '').split('/').join('.');
const present = names.filter((n) => existsSync(layers[n].replace(/\/\*\*$/, '')));
if (!present.length) { console.log('architecture: no layer folder exists yet, nothing to check'); process.exit(0); }
const root = mod(layers[present[0]]).split('.')[0];
const forbidden = present.flatMap((a) => present.filter((b) => a !== b && !ok(a, b)).map((b) => [a, b]));
const tool = '.venv/bin/lint-imports';
if (!existsSync(tool)) { console.log(`architecture: ${tool} is missing. Run the project command "bundle-tools" first`); process.exit(1); }
const dir = mkdtempSync(join(tmpdir(), 'py-service-arch-')); const cfg = join(dir, 'importlinter.ini');
writeFileSync(cfg, [`[importlinter]\nroot_package = ${root}\n`, ...forbidden.map(([a, b]) =>
  `[importlinter:contract:${a}-to-${b}]\nname = ${a}-to-${b}\ntype = forbidden\nallow_indirect_imports = True\nsource_modules = ${mod(layers[a])}\nforbidden_modules = ${mod(layers[b])}\n`)].join('\n'));
const r = spawnSync(tool, [cfg, '--no-cache'], { encoding: 'utf8', env: { ...process.env, PYTHONPATH: process.cwd() } });
rmSync(dir, { recursive: true, force: true });
const out = `${r.stdout}${r.stderr}`;
if (r.status === 0) { console.log(`architecture: layers ${present.join(', ')}, no forbidden import`); process.exit(0); }
// import-linter lists each broken contract under its name, then one "-   a.b -> c.d (l.3)" line per import.
const directions = allow.map(([a, b]) => `${a} → ${b}`).join(', ');
const via = (a, b) => names.find((x) => ok(a, x) && ok(x, b));
const layerOf = (m) => present.find((n) => m === mod(layers[n]) || m.startsWith(mod(layers[n]) + '.'));
const lines = [...out.matchAll(/^-\s+(\S+) -> (\S+) \(l\.(\d+)\)/gm)].map(([, from, to, line]) => {
  const a = layerOf(from), b = layerOf(to); const through = via(a, b);
  return `${from.split('.').join('/')}.py:${line} imports ${to} [architecture] the ${a} layer may not use the ${b} layer. Allowed directions: ${directions}. ${through ? `Go through the ${through} layer instead.` : `Move the code into a layer ${a} may use, or ask the human to change the layer table.`}`;
});
console.log(lines.length ? lines.join('\n') : `architecture: import-linter failed:\n${out.trim().split('\n').slice(-15).join('\n')}`);
process.exit(1);
