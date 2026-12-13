#!/usr/bin/env node
// Lint of the java-service bundle, run by the harness after every edit of a .java file:
//   node tools/bundle/java-service/lint.mjs <file>
// google-java-format (is the file formatted?), then Checkstyle with the bundle's short config. Both work on one file and
// need no compile, so the answer comes in about a second.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const file = process.argv[2];
if (!file || !existsSync(file)) process.exit(0);
const GJF = '.tools/lib/google-java-format.jar', CS = '.tools/lib/checkstyle.jar';
for (const jar of [GJF, CS]) if (!existsSync(jar)) { console.log(`java-service: ${jar} is missing. Run the project command "bundle-tools" first`); process.exit(1); }
const java = (args) => { const r = spawnSync('java', args, { encoding: 'utf8' }); return { code: r.status ?? 1, missing: r.error?.code === 'ENOENT',
  out: `${r.stdout || ''}${r.stderr || ''}`.split('\n').filter((l) => l.trim() && !/^Picked up /.test(l)).join('\n') }; };
const out = [];
const fmt = java(['-jar', GJF, '--dry-run', '--set-exit-if-changed', file]);
if (fmt.missing) { console.log('java-service: java is not installed. The bundle needs a JDK (21 or newer)'); process.exit(1); }
if (fmt.code !== 0) out.push(fmt.out.trim() === file ? `${file}:1 [google-java-format] the file is not formatted. Run: java -jar ${GJF} --replace ${file}` : fmt.out.split('\n').map((l) => `${l} [google-java-format]`).join('\n'));
else {
  const cs = java(['-jar', CS, '-c', 'tools/bundle/java-service/checkstyle.xml', file]);
  // Checkstyle prints "[ERROR] /abs/path/File.java:3:1: message [CheckName]".
  const issues = cs.out.split('\n').filter((l) => /^\[(ERROR|WARN)\]/.test(l)).map((l) => l.replace(/^\[\w+\]\s+/, '').replace(`${process.cwd()}/`, ''));
  if (issues.length) out.push(issues.join('\n'));
  else if (cs.code !== 0) out.push(`${file}:1 [checkstyle] ${cs.out.split('\n').slice(-4).join(' ')}`);
}
if (out.length) { console.log(out.join('\n')); process.exit(1); }
