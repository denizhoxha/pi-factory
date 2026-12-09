#!/usr/bin/env node
// Project linter, run by the harness after every edit:  node tools/lint.mjs <file>...
// Generic checks live here. Project-specific rules live in tools/lint-rules.mjs (optional), and the rules of the plan's
// bundles in tools/bundle/<id>/lint-rules.mjs, as:
//   export default [{ name: 'logic-no-dom', files: /^src\/cube\.js$/, check(src, file) { return [{ line: 3, message: '…' }]; } }];
// A rule should encode a decision from the contract or a mistake that was actually made, and say what to do instead.
import { readFileSync, writeFileSync, mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, basename, extname } from 'node:path';
import { pathToFileURL } from 'node:url';

const problems = [];
const report = (file, line, rule, message) => problems.push(`${file}:${line} [${rule}] ${message}`);
const lines = (src) => src.split('\n').map((text, i) => ({ text, code: text.replace(/\/\/.*$/, ''), line: i + 1 }));

function syntax(file, code, ext) {
  const f = join(mkdtempSync(join(tmpdir(), 'lint-')), 'x' + ext); writeFileSync(f, code);
  try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); }
  catch (e) { report(file, 1, 'syntax', String(e.stderr).split('\n').filter((l) => l.trim()).slice(0, 3).join(' ').replace(/\S*[\\/]x\.mjs/g, basename(file))); }
}

const GENERIC = [
  { name: 'json', files: /\.json$/, check(src) { try { JSON.parse(src); return []; } catch (e) { return [{ line: 1, message: `not valid JSON: ${e.message}` }]; } } },
  { name: 'merge-marker', files: /./, check: (src) => lines(src).filter((l) => /^(<{7}|={7}|>{7})( |$)/.test(l.text)).map((l) => ({ line: l.line, message: 'merge conflict marker left in the file' })) },
  { name: 'debugger', files: /\.(m?js|ts|html)$/, check: (src) => lines(src).filter((l) => /\bdebugger\s*;/.test(l.code)).map((l) => ({ line: l.line, message: 'debugger statement left in the code' })) },
  { name: 'table-size', files: /\.(m?js|ts)$/, check(src) {
      const out = [];
      for (const l of lines(src)) for (const m of l.code.matchAll(/new\s+(Int8|Uint8|Int16|Uint16|Int32|Uint32|Float32|Float64)Array\(\s*([\d_]+|1\s*<<\s*\d+)\s*\)/g)) {
        const n = m[2].includes('<<') ? 2 ** +m[2].split('<<')[1] : +m[2].replace(/_/g, '');
        const mb = (n * { Int8: 1, Uint8: 1, Int16: 2, Uint16: 2, Int32: 4, Uint32: 4, Float32: 4, Float64: 8 }[m[1]]) / 2 ** 20;
        if (mb > 64) out.push({ line: l.line, message: `${Math.round(mb)} MB table. That is usually the wrong approach: stop and reconsider before building it.` });
      }
      return out;
    } },
];

let project = [];
const bundleDir = join(process.cwd(), 'tools/bundle');
const ruleFiles = ['tools/lint-rules.mjs', ...(existsSync(bundleDir) ? readdirSync(bundleDir).sort().map((b) => `tools/bundle/${b}/lint-rules.mjs`) : [])];
for (const f of ruleFiles.filter((x) => existsSync(join(process.cwd(), x)))) {
  try { project.push(...((await import(pathToFileURL(join(process.cwd(), f)).href)).default || [])); }
  catch (e) { report(f, 1, 'lint-rules', `cannot load: ${e.message}`); }
}

for (const file of process.argv.slice(2)) {
  let src; try { src = readFileSync(file, 'utf8'); } catch { continue; }
  const ext = extname(file);
  if (ext === '.js' || ext === '.mjs') syntax(file, src, '.mjs');
  if (ext === '.html') { const mod = [...src.matchAll(/<script[^>]*type="module"[^>]*>([\s\S]*?)<\/script>/g)].map((x) => x[1]).join('\n'); if (mod.trim()) syntax(file, mod, '.mjs'); }
  for (const rule of [...GENERIC, ...project]) {
    if (!rule.files.test(file)) continue;
    try { for (const p of rule.check(src, file) || []) report(file, p.line || 1, rule.name, p.message); }
    catch (e) { report(file, 1, rule.name, `the rule itself failed: ${e.message}`); }
  }
}
if (problems.length) { console.log(problems.join('\n')); process.exit(1); }
