// @slow End to end for the react-spa bundle (#138): an empty folder, the bundle's scaffold, one milestone built by the
// fake worker, and the real pinned tools for lint, architecture, the gate (Vitest in jsdom) and the end-to-end stage
// (Playwright and axe against the built app in Chromium). One green run, and one red run per check: one feature importing
// another, a button that is there but does nothing, and a field without a label.
// Needs `node scripts/bundle-tools.mjs` (the npm tools and Chromium).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { approveAndRun, makeProject, plan } from "../harness/setup.ts";
import { REPO } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "../harness/fake-pi.ts";
import { BASE, BUILTIN, bundleFaults, installBundles } from "../../src/project/bundles.ts";

const MODULES = join(REPO, ".cache/bundle-tools/react-spa/node_modules");
// The gate only checks that the button is there: what jsdom can see without a click.
const GATE = `import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { HomePage } from '../../src/pages/home/HomePage';

test('the home page has a button to add one', () => {
  render(<HomePage />);
  expect(screen.getByRole('button', { name: 'Add one' })).toBeVisible();
});
`;
const SPEC = `import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('a click on Add one counts, and the page is accessible', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add one' }).click();
  await expect(page.getByText('Count: 1')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});
`;
const counter = (o: { click?: boolean; field?: string; imports?: string } = {}) => `import { useState } from 'react';
${o.imports || ""}
/** Counts the clicks on its button. */
export function Counter() {
  const [count, setCount] = useState(0);
  return (
    <section>
      <p>Count: {count}</p>
      <button type="button"${o.click === false ? "" : " onClick={() => setCount(count + 1)}"}>
        Add one
      </button>${o.field || ""}
    </section>
  );
}
`;
const HOME = `import { Counter } from '../../features/counter/Counter';
import { Welcome } from '../../features/welcome/Welcome';
import { Page } from '../../shared/ui/Page';

/** The first page. A page combines features; it holds no rules of its own. */
export function HomePage() {
  return (
    <Page title="orders">
      <Welcome name="orders" />
      <Counter />
    </Page>
  );
}
`;
const COUNTER = "src/features/counter/Counter.tsx", PAGE = "src/pages/home/HomePage.tsx";

function reactProject() {
  assert.ok(existsSync(join(MODULES, "vite/package.json")), "run `node scripts/bundle-tools.mjs` first: it installs the tools of react-spa and Chromium");
  const p = plan({ name: "orders", bundles: ["react-spa@1.0.0"], scaffold: { name: "orders" }, maxAttempts: 1,
    milestones: [{ id: "M1", goal: "A button on the home page counts its clicks", gate: "node_modules/.bin/vitest run factory/acceptance/m1-counter.test.tsx",
      steps: [{ id: "counter", goal: "The Counter feature on the home page", files: [COUNTER, PAGE] }] }] });
  delete (p as any).tryout;   // the bundle says how the app is built and served
  const dir = makeProject(p, { "factory/acceptance/m1-counter.test.tsx": GATE, "factory/acceptance/e2e/m1-counter.spec.ts": SPEC });
  mkdirSync(join(dir, "tools"), { recursive: true }); cpSync(join(BUILTIN, BASE, "lint.mjs"), join(dir, "tools/lint.mjs"));
  symlinkSync(MODULES, join(dir, "node_modules"), "dir");
  assert.deepEqual(installBundles(dir, p), []); assert.deepEqual(bundleFaults(dir, p), []);
  return dir;
}
const stage = (dir: string, id: string) => events(dir, "stage").filter((e) => e.stage === id).at(-1);
const run = async (written: Record<string, string>) => {
  const dir = reactProject();
  useFakeWorker([{ match: "^Step M1/counter:", write: written, text: "DONE" }], dir);
  const f = await loadHarness(); await approveAndRun(f, dir);
  return { dir, f };
};

test("react-spa: the scaffold, then a milestone that is green at the gate, the layer check and in a real browser", { timeout: 280_000 }, async () => {
  const { dir, f } = await run({ [COUNTER]: counter(), [PAGE]: HOME });
  const sc = events(dir, "scaffold")[0];
  assert.equal(sc.ok, true, f.notes.at(-1)?.text);
  assert.ok(sc.checks.some((c: any) => c.name === "end to end: the product starts" && c.ok) && sc.checks.some((c: any) => c.name === "architecture (react-spa)"));
  assert.equal(events(dir, "gate").at(-1).pass, true, f.notes.at(-1)?.text);
  assert.equal(stage(dir, "e2e")?.pass, true, JSON.stringify(events(dir, "stage")));
  assert.equal(events(dir, "done").length, 1, f.notes.at(-1)?.text);
  // #227: what the build writes is never committed.
  assert.deepEqual(execFileSync("git", ["ls-files", "dist", "node_modules"], { cwd: dir, encoding: "utf8" }), "");
});

test("react-spa: one feature importing another turns the milestone red at the layer check", { timeout: 280_000 }, async () => {
  const { dir, f } = await run({ [COUNTER]: counter({ imports: "import { Welcome } from '../welcome/Welcome';\n\nexport const greeting = Welcome;\n" }), [PAGE]: HOME });
  assert.equal(events(dir, "done").length, 0);
  assert.match(JSON.stringify(events(dir, "architecture").at(-1)), /one folder of the features layer may not use another/, f.notes.at(-1)?.text);
});

test("react-spa: a button that is there but does nothing passes the gate and turns the milestone red in the browser", { timeout: 280_000 }, async () => {
  const { dir, f } = await run({ [COUNTER]: counter({ click: false }), [PAGE]: HOME });
  assert.equal(events(dir, "gate").at(-1).pass, true, f.notes.at(-1)?.text);
  assert.equal(stage(dir, "e2e")?.pass, false, JSON.stringify(events(dir, "stage")));
  assert.equal(events(dir, "done").length, 0);
});

test("react-spa: a field without a label passes the gate, and axe reports it at the end-to-end stage", { timeout: 280_000 }, async () => {
  const { dir, f } = await run({ [COUNTER]: counter({ field: "\n      <input type=\"text\" />" }), [PAGE]: HOME });
  assert.equal(events(dir, "gate").at(-1).pass, true, f.notes.at(-1)?.text);
  assert.equal(stage(dir, "e2e")?.pass, false, JSON.stringify(events(dir, "stage")));
  const evidence = execFileSync("bash", ["-c", "cat $(find . -name e2e.txt -not -path './node_modules/*' | head -1)"], { cwd: dir, encoding: "utf8" });
  assert.match(evidence, /"label"/, evidence);   // axe's rule id for a form field without a name
  assert.equal(events(dir, "done").length, 0);
});
