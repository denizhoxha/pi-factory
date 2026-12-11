#!/usr/bin/env node
// Installs the tools each shipped bundle needs (its "requires"), at the exact versions it was tested with, into
// .cache/bundle-tools/<id>/node_modules. The bundle tests link a test project's node_modules there.
// Usage: node scripts/bundle-tools.mjs        (CI runs it before the tests; it does nothing when the tools are there)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const id of readdirSync(join(root, 'bundles'))) {
  const f = join(root, 'bundles', id, 'bundle.json'); if (!existsSync(f)) continue;
  const deps = JSON.parse(readFileSync(f, 'utf8')).requires?.devDependencies || {}; if (!Object.keys(deps).length) continue;
  // scripts/bundle-locks/<id>.json pins every package under the tools too (#146): a package published later, or broken on the
  // registry, never changes what the tests run with. It is the repository's, not the bundle's: projects never get it.
  const lockFile = join(root, 'scripts/bundle-locks', `${id}.json`); const lock = existsSync(lockFile) ? readFileSync(lockFile, 'utf8') : '';
  const dir = join(root, '.cache/bundle-tools', id); const want = JSON.stringify(deps) + (lock ? `\nlock sha256 ${createHash('sha256').update(lock).digest('hex')}` : '');
  if (existsSync(join(dir, 'installed.json')) && readFileSync(join(dir, 'installed.json'), 'utf8') === want) { console.log(`${id}: tools already installed`); continue; }
  mkdirSync(dir, { recursive: true });
  if (lock) {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ private: true, dependencies: Object.fromEntries(Object.entries(deps).sort(([a], [b]) => a.localeCompare(b))) }) + '\n');
    writeFileSync(join(dir, 'package-lock.json'), lock);
    execFileSync('npm', ['ci', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: dir, stdio: 'inherit' });
  } else {
    writeFileSync(join(dir, 'package.json'), '{ "private": true }\n');
    execFileSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', '--save-exact', ...Object.entries(deps).map(([k, v]) => `${k}@${v}`)], { cwd: dir, stdio: 'inherit' });
    console.log(`${id}: no scripts/bundle-locks/${id}.json; copy ${join(dir, 'package-lock.json')} there to pin what was resolved`);
  }
  writeFileSync(join(dir, 'installed.json'), want); console.log(`${id}: installed ${Object.keys(deps).join(', ')}`);
}
