#!/usr/bin/env node
// Architecture check of the java-service bundle, run by the harness at the gate of every milestone:
//   node tools/bundle/java-service/arch.mjs
// The layers and the allowed directions are read from bundle.json next to this file. Every other direction between two
// layers is forbidden. A layer is a package name on the way (…/domain/…), wherever the base package is. The check reads
// the sources: every import, and every use of a class by its full name, of a class of this project. It needs no compile
// and no Maven start, so it answers in well under a second. Uses inside one layer, and of classes in no layer, are allowed.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { layers, allow } = JSON.parse(readFileSync(join(here, 'bundle.json'), 'utf8'));
const names = Object.keys(layers);
const ok = (a, b) => allow.some(([x, y]) => x === a && y === b);
const SRC = 'src/main/java';
const re = (g) => new RegExp('^' + g.split('**').map((x) => x.split('*').map((y) => y.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*') + '$');
const layerOf = (file) => names.find((n) => re(layers[n]).test(file));
const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.java') ? [join(dir, e.name).split('\\').join('/')] : [])) : []).sort();
const files = walk(SRC);
if (!files.some(layerOf)) { console.log('architecture: no layer folder exists yet, nothing to check'); process.exit(0); }
// The classes of this project by their full name: "com.acme.orders.adapter.db.Repo" → its file.
const classes = new Map(files.map((f) => [f.slice(SRC.length + 1, -'.java'.length).split('/').join('.'), f]));
const packages = [...new Set([...classes.keys()].map((c) => c.slice(0, c.lastIndexOf('.'))))].sort((a, b) => b.length - a.length);
const fileOf = (name) => { if (classes.has(name)) return classes.get(name); const p = packages.find((x) => name === x || name.startsWith(x + '.')); return p ? `${SRC}/${p.split('.').join('/')}/X.java` : null; };
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/.*$/gm, '').replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
const directions = allow.map(([a, b]) => `${a} → ${b}`).join(', ');
const via = (a, b) => names.find((x) => ok(a, x) && ok(x, b));
const lines = [];
for (const f of files) {
  const a = layerOf(f); if (!a) continue;
  const seen = new Set();
  strip(readFileSync(f, 'utf8')).split('\n').forEach((text, i) => {
    for (const [, name] of text.matchAll(/(?<![\w.])([a-z_]\w*(?:\.[a-z_]\w*)+(?:\.[A-Z]\w*|\.\*)?)/g)) {
      const target = fileOf(name.replace(/\.\*$/, '')); if (!target) continue;
      const b = layerOf(target); if (!b || a === b || ok(a, b) || seen.has(`${b} ${name}`)) continue;
      seen.add(`${b} ${name}`); const through = via(a, b);
      lines.push(`${f}:${i + 1} uses ${name} [architecture] the ${a} layer may not use the ${b} layer. Allowed directions: ${directions}. ${through ? `Go through the ${through} layer instead.` : `Move the code into a layer ${a} may use, or ask the human to change the layer table.`}`);
    }
  });
}
if (lines.length) { console.log(lines.join('\n')); process.exit(1); }
console.log(`architecture: ${files.length} files, layers ${names.filter((n) => files.some((f) => layerOf(f) === n)).join(', ')}, no forbidden use`);
