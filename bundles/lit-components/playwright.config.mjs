// How the lit-components bundle runs one end-to-end spec against the started app (the harness gives its address as E2E_URL):
//   node_modules/.bin/playwright test -c tools/bundle/lit-components/playwright.config.mjs <spec>
// One browser (Chromium, headless), one worker, no retries: a spec that passes on its second try is a red spec.
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// The harness names the one spec of this call (E2E_SPEC). Exactly that file runs: the approved copy of it under
// factory/.approved and the specs of an installed bundle have the same name and are not the project's specs.
const spec = process.env.E2E_SPEC ? new RegExp(`^${resolve(process.env.E2E_SPEC).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : /.*\.spec\.(ts|tsx|js|mjs)$/;
export default {
  testDir: process.cwd(),
  testIgnore: ['**/tools/**', '**/node_modules/**', '**/factory/.*/**', '**/.worktrees/**'],
  testMatch: spec,
  outputDir: join(tmpdir(), `pf-e2e-${process.pid}`),
  reporter: 'line',
  workers: 1,
  retries: 0,
  timeout: 30_000,
  use: { baseURL: process.env.E2E_URL, headless: true, browserName: 'chromium' },
};
