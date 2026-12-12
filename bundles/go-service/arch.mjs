#!/usr/bin/env node
// Architecture check of the go-service bundle, run by the harness at the gate of every milestone:
//   node tools/bundle/go-service/arch.mjs
// The layers and the allowed directions are read from bundle.json next to this file. Every other direction between two
// layers is forbidden. The imports come from `go list -json ./...`, the compiler's own import list, so no extra tool
// is needed. Imports inside one layer, and of packages in no layer, are allowed.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { layers, allow } = JSON.parse(readFileSync(join(here, 'bundle.json'), 'utf8'));
const names = Object.keys(layers);
const ok = (a, b) => allow.some(([x, y]) => x === a && y === b);
const dirOf = (g) => g.replace(/\/\*\*$/, '');
const present = names.filter((n) => existsSync(dirOf(layers[n])));
if (!present.length || !existsSync('go.mod')) { console.log('architecture: no layer folder exists yet, nothing to check'); process.exit(0); }
const r = spawnSync('go', ['list', '-e', '-json=ImportPath,Dir,Imports,GoFiles,Module', './...'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GOFLAGS: process.env.GOFLAGS || '-mod=mod' } });
if (r.error || r.status !== 0) { console.log(`architecture: go list failed:\n${`${r.stdout || ''}${r.stderr || r.error?.message || ''}`.trim().split('\n').slice(-15).join('\n')}`); process.exit(1); }
// go list prints one JSON object after another.
const pkgs = []; { let depth = 0, start = 0; const s = r.stdout; let inStr = false;
  for (let i = 0; i < s.length; i++) { const c = s[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') { if (!depth) start = i; depth++; } else if (c === '}') { depth--; if (!depth) pkgs.push(JSON.parse(s.slice(start, i + 1))); } } }
const cwd = process.cwd();
const rel = (p) => relative(cwd, p.Dir).split('\\').join('/');
const layerOfDir = (d) => names.find((n) => d === dirOf(layers[n]) || d.startsWith(dirOf(layers[n]) + '/'));
const mod = pkgs.find((p) => p.Module)?.Module?.Path || '';
const byImport = new Map(pkgs.map((p) => [p.ImportPath, rel(p)]));
const directions = allow.map(([a, b]) => `${a} → ${b}`).join(', ');
const via = (a, b) => names.find((x) => ok(a, x) && ok(x, b));
const lines = [];
for (const p of pkgs) {
  const a = layerOfDir(rel(p)); if (!a) continue;
  for (const imp of p.Imports || []) {
    const d = byImport.get(imp) ?? (mod && imp.startsWith(mod + '/') ? imp.slice(mod.length + 1) : null); if (d === null) continue;
    const b = layerOfDir(d); if (!b || a === b || ok(a, b)) continue;
    const through = via(a, b);
    lines.push(`${rel(p)} imports ${imp} [architecture] the ${a} layer may not use the ${b} layer. Allowed directions: ${directions}. ${through ? `Go through the ${through} layer instead.` : `Move the code into a layer ${a} may use, or ask the human to change the layer table.`}`);
  }
}
if (lines.length) { console.log(lines.join('\n')); process.exit(1); }
console.log(`architecture: ${pkgs.length} packages, layers ${present.join(', ')}, no forbidden import`);
