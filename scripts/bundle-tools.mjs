#!/usr/bin/env node
// Installs the tools each shipped bundle needs (its "requires"), at the exact versions it was tested with, into
// .cache/bundle-tools/<id>/node_modules (with the npm packages a product of the bundle runs with, requires.dependencies, and the
// browsers its end-to-end specs need, requires.browsers, #138), and Python tools (requires.pip, #28) into .cache/bundle-tools/<id>/venv. The bundle
// tests link a test project's node_modules and .venv there. Go tools (requires.go, #136) go to .cache/bundle-tools/tools/bin and
// single files with a checksum (requires.files, #137) to .cache/bundle-tools/tools/lib: a test project's .tools is linked there.
// Usage: node scripts/bundle-tools.mjs        (CI runs it before the tests; it does nothing when the tools are there)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const id of readdirSync(join(root, 'bundles'))) {
  const f = join(root, 'bundles', id, 'bundle.json'); if (!existsSync(f)) continue;
  const req = JSON.parse(readFileSync(f, 'utf8')).requires || {};
  if (Object.keys(req.pip || {}).length) pipTools(id, req.pip);
  if (Object.keys(req.go || {}).length) goTools(id, req.go);
  if (Object.keys(req.files || {}).length) await fileTools(id, req.files);
  const deps = { ...req.devDependencies, ...req.dependencies }; if (!Object.keys(deps).length) continue;
  const browsers = () => { if (req.browsers?.length) execFileSync(join(root, '.cache/bundle-tools', id, 'node_modules/.bin/playwright-core'), ['install', ...req.browsers], { stdio: 'inherit' }); };
  // scripts/bundle-locks/<id>.json pins every package under the tools too (#146): a package published later, or broken on the
  // registry, never changes what the tests run with. It is the repository's, not the bundle's: projects never get it.
  const lockFile = join(root, 'scripts/bundle-locks', `${id}.json`); const lock = existsSync(lockFile) ? readFileSync(lockFile, 'utf8') : '';
  const dir = join(root, '.cache/bundle-tools', id); const want = JSON.stringify(deps) + (lock ? `\nlock sha256 ${createHash('sha256').update(lock).digest('hex')}` : '');
  if (existsSync(join(dir, 'installed.json')) && readFileSync(join(dir, 'installed.json'), 'utf8') === want) { browsers(); console.log(`${id}: tools already installed`); continue; }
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
  browsers();
  writeFileSync(join(dir, 'installed.json'), want); console.log(`${id}: installed ${Object.keys(deps).join(', ')}`);
}

/**
 * The Python tools of a bundle, in a virtual environment of their own. scripts/bundle-locks/<id>.txt pins every package
 * under them too (pip freeze of a tested install), as the npm lock does (#146).
 */
function pipTools(id, pip) {
  const lockFile = join(root, 'scripts/bundle-locks', `${id}.txt`); const lock = existsSync(lockFile) ? readFileSync(lockFile, 'utf8') : '';
  const dir = join(root, '.cache/bundle-tools', id); const venv = join(dir, 'venv');
  const want = JSON.stringify(pip) + (lock ? `\nlock sha256 ${createHash('sha256').update(lock).digest('hex')}` : '');
  if (existsSync(join(dir, 'installed-pip.json')) && readFileSync(join(dir, 'installed-pip.json'), 'utf8') === want) { console.log(`${id}: Python tools already installed`); return; }
  mkdirSync(dir, { recursive: true });
  execFileSync('python3', ['-m', 'venv', '--clear', venv], { stdio: 'inherit' });
  const args = lock ? ['-r', lockFile] : Object.entries(pip).map(([k, v]) => `${k}==${v}`);
  execFileSync(join(venv, 'bin/python'), ['-m', 'pip', 'install', '--no-input', '--disable-pip-version-check', '-q', ...args], { stdio: 'inherit' });
  if (!lock) console.log(`${id}: no scripts/bundle-locks/${id}.txt; write \`${join(venv, 'bin/python')} -m pip freeze\` there to pin what was resolved`);
  writeFileSync(join(dir, 'installed-pip.json'), want); console.log(`${id}: installed ${Object.keys(pip).join(', ')} (pip)`);
}

/** The Go tools of a bundle, built with the installed Go toolchain at the exact version, as the project command bundle-tools does. */
function goTools(id, go) {
  const dir = join(root, '.cache/bundle-tools/tools'); const mark = join(dir, `installed-go-${id}.json`); const want = JSON.stringify(go);
  if (existsSync(mark) && readFileSync(mark, 'utf8') === want) { console.log(`${id}: Go tools already installed`); return; }
  mkdirSync(join(dir, 'bin'), { recursive: true });
  for (const [pkg, v] of Object.entries(go)) execFileSync('go', ['install', `${pkg}@v${v}`], { stdio: 'inherit', env: { ...process.env, GOBIN: join(dir, 'bin'), GOFLAGS: '' } });
  writeFileSync(mark, want); console.log(`${id}: installed ${Object.keys(go).map((p) => p.split('/').pop()).join(', ')} (go install)`);
}

/** Single files a bundle needs (a jar), fetched once and checked against the sha256 the bundle names. */
async function fileTools(id, files) {
  const dir = join(root, '.cache/bundle-tools/tools/lib'); mkdirSync(dir, { recursive: true });
  for (const [name, f] of Object.entries(files)) {
    const dest = join(dir, name); const sum = (b) => createHash('sha256').update(b).digest('hex');
    if (existsSync(dest) && sum(readFileSync(dest)) === f.sha256) { console.log(`${id}: ${name} already there`); continue; }
    execFileSync('curl', ['-fsSL', '--retry', '5', '--retry-delay', '5', '--retry-all-errors', '-o', dest, f.url], { stdio: 'inherit' });
    if (sum(readFileSync(dest)) !== f.sha256) throw new Error(`${id}: ${name} from ${f.url} has sha256 ${sum(readFileSync(dest))}, the bundle names ${f.sha256}`);
    console.log(`${id}: fetched ${name}`);
  }
}
