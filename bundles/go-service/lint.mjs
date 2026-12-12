#!/usr/bin/env node
// Lint of the go-service bundle, run by the harness after every edit of a .go file:
//   node tools/bundle/go-service/lint.mjs <file>
// gofmt on the file, then golangci-lint on the file's package: Go type-checks a package as a whole, so one file alone
// would give false "undefined" errors. A file outside a module (the bundle's own examples) is linted in a scratch module.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const file = process.argv[2];
if (!file || !existsSync(file)) process.exit(0);
const sh = (cmd, args, cwd = process.cwd()) => { const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, GOFLAGS: process.env.GOFLAGS || '-mod=mod' } }); return { code: r.status ?? 1, out: `${r.stdout || ''}${r.stderr || ''}`, missing: r.error?.code === 'ENOENT' }; };
const out = [];
const fmt = sh('gofmt', ['-l', file]);
if (fmt.missing) { console.log('go-service: gofmt is not installed. The bundle needs the Go toolchain (go 1.24 or newer)'); process.exit(1); }
if (fmt.out.trim()) out.push(fmt.code === 0 ? `${file}:1 [gofmt] the file is not formatted. Run: gofmt -w ${file}` : fmt.out.trim().split('\n').map((l) => `${l} [gofmt]`).join('\n'));

const tool = resolve('.tools/bin/golangci-lint'); const config = resolve('tools/bundle/go-service/golangci.yml');
if (!existsSync(tool)) { console.log(`go-service: ${tool} is missing. Run the project command "bundle-tools" first`); process.exit(1); }
if (!out.length) {
  const pkg = dirname(file); let cwd = process.cwd(); let scratch = '';
  if (!existsSync('go.mod')) {
    scratch = mkdtempSync(join(tmpdir(), 'go-service-lint-')); cwd = scratch;
    mkdirSync(join(scratch, pkg), { recursive: true });
    for (const f of readdirSync(pkg).filter((n) => n.endsWith('.go'))) cpSync(join(pkg, f), join(scratch, pkg, f));
    writeFileSync(join(scratch, 'go.mod'), 'module example\n\ngo 1.24\n');
  }
  const r = sh(tool, ['run', '--config', config, '--allow-parallel-runners', '--build-tags', 'e2e', `./${pkg}`], cwd);
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  // golangci-lint prints "path:line:col: message (linter)" and then the source line; keep the first.
  const issues = r.out.split('\n').filter((l) => /^\S+\.go:\d+(:\d+)?: /.test(l));
  if (issues.length) out.push(issues.map((l) => l.replace(/ \((\w+)\)$/, ' [$1]')).join('\n'));
  else if (r.code !== 0) out.push(`${file}:1 [golangci-lint] ${r.out.trim().split('\n').slice(-6).join(' ')}`);
}
if (out.length) { console.log(out.join('\n')); process.exit(1); }
