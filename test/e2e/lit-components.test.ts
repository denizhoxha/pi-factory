// @slow End to end for the lit-components bundle (#139): an empty folder, the bundle's scaffold, one milestone built by
// the fake worker, and the real pinned tools for lint, architecture, the gate (Vitest in headless Chromium) and the
// end-to-end stage (Playwright and axe against the built app). One green run, and one red run per check: a component
// importing another component, and an event its parent never handles.
// Needs `node scripts/bundle-tools.mjs` (the npm tools and Chromium).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { approveAndRun, makeProject, plan } from "../harness/setup.ts";
import { REPO } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "../harness/fake-pi.ts";
import { BASE, BUILTIN, bundleFaults, installBundles } from "../../src/project/bundles.ts";

const MODULES = join(REPO, ".cache/bundle-tools/lit-components/node_modules");
// The gate tests the one component in a real browser: a click on its button sends the event "add".
const GATE = `import { expect, test } from 'vitest';
import '../../src/components/shop-add';

test('a click on Add one sends the event add', async () => {
  const el = document.createElement('shop-add') as HTMLElement & { updateComplete: Promise<boolean> };
  let heard = 0;
  el.addEventListener('add', () => heard++);
  document.body.append(el);
  await el.updateComplete;
  el.shadowRoot?.querySelector('button')?.click();
  expect(heard).toBe(1);
  el.remove();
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
const add = (imports = "") => `import { LitElement, html } from 'lit';
${imports}
/** A button that says, with the event "add", that it was clicked. */
export class AddButton extends LitElement {
  render() {
    return html\`<button type="button" @click=\${this.send}>Add one</button>\`;
  }

  private send(): void {
    this.dispatchEvent(new CustomEvent('add', { bubbles: true, composed: true }));
  }
}

customElements.define('shop-add', AddButton);
`;
const COUNTER = `import type { ReactiveController, ReactiveControllerHost } from 'lit';

/** Counts, and asks its host to draw again. */
export class CounterController implements ReactiveController {
  count = 0;
  private readonly host: ReactiveControllerHost;

  constructor(host: ReactiveControllerHost) {
    this.host = host;
    host.addController(this);
  }

  hostConnected(): void {}

  add(): void {
    this.count += 1;
    this.host.requestUpdate();
  }
}
`;
const app = (listens: boolean) => `import { LitElement, html } from 'lit';
import '../components/shop-add';
import '../components/shop-status';
import { CounterController } from '../controllers/counter-controller';

/** The shell of shop: the top element. It registers the components by importing them and lays out the page. */
export class App extends LitElement {
  private readonly counter = new CounterController(this);

  render() {
    return html\`
      <main${listens ? " @add=${() => this.counter.add()}" : ""}>
        <h1>shop</h1>
        <shop-status></shop-status>
        <p>Count: \${this.counter.count}</p>
        <shop-add></shop-add>
      </main>
    \`;
  }
}

customElements.define('shop-app', App);
`;
const ADD = "src/components/shop-add.ts", CTRL = "src/controllers/counter-controller.ts", APP = "src/app/shop-app.ts";

function litProject() {
  assert.ok(existsSync(join(MODULES, "lit/package.json")), "run `node scripts/bundle-tools.mjs` first: it installs the tools of lit-components and Chromium");
  const p = plan({ name: "shop", bundles: ["lit-components@1.0.0"], scaffold: { name: "shop" }, maxAttempts: 1,
    milestones: [{ id: "M1", goal: "A button on the page counts its clicks", gate: "node_modules/.bin/vitest run factory/acceptance/m1-add.test.ts",
      steps: [{ id: "add", goal: "The shop-add element, and the app counts its events", files: [ADD, CTRL, APP] }] }] });
  delete (p as any).tryout;   // the bundle says how the app is built and served
  const dir = makeProject(p, { "factory/acceptance/m1-add.test.ts": GATE, "factory/acceptance/e2e/m1-add.spec.ts": SPEC });
  mkdirSync(join(dir, "tools"), { recursive: true }); cpSync(join(BUILTIN, BASE, "lint.mjs"), join(dir, "tools/lint.mjs"));
  symlinkSync(MODULES, join(dir, "node_modules"), "dir");
  assert.deepEqual(installBundles(dir, p), []); assert.deepEqual(bundleFaults(dir, p), []);
  return dir;
}
const stage = (dir: string, id: string) => events(dir, "stage").filter((e) => e.stage === id).at(-1);
const run = async (written: Record<string, string>) => {
  const dir = litProject();
  useFakeWorker([{ match: "^Step M1/add:", write: written, text: "DONE" }], dir);
  const f = await loadHarness(); await approveAndRun(f, dir);
  return { dir, f };
};

test("lit-components: the scaffold, then a milestone that is green at the browser gate, the layer check and end to end", { timeout: 280_000 }, async () => {
  const { dir, f } = await run({ [ADD]: add(), [CTRL]: COUNTER, [APP]: app(true) });
  const sc = events(dir, "scaffold")[0];
  assert.equal(sc.ok, true, f.notes.at(-1)?.text);
  assert.ok(sc.checks.some((c: any) => c.name === "end to end: the product starts" && c.ok) && sc.checks.some((c: any) => c.name === "architecture (lit-components)"));
  assert.equal(events(dir, "gate").at(-1).pass, true, f.notes.at(-1)?.text);
  assert.equal(stage(dir, "e2e")?.pass, true, JSON.stringify(events(dir, "stage")));
  assert.equal(events(dir, "done").length, 1, f.notes.at(-1)?.text);
});

test("lit-components: a component importing another component turns the milestone red at the layer check", { timeout: 280_000 }, async () => {
  const { dir, f } = await run({ [ADD]: add("import { StatusLine } from './shop-status';\n\nexport const status = StatusLine;\n"), [CTRL]: COUNTER, [APP]: app(true) });
  assert.equal(events(dir, "done").length, 0);
  assert.match(JSON.stringify(events(dir, "architecture").at(-1)), /one file of the components layer may not use another/, f.notes.at(-1)?.text);
});

test("lit-components: an event the parent never handles passes the component's test and turns the milestone red end to end", { timeout: 280_000 }, async () => {
  const { dir, f } = await run({ [ADD]: add(), [CTRL]: COUNTER, [APP]: app(false) });
  assert.equal(events(dir, "gate").at(-1).pass, true, f.notes.at(-1)?.text);
  assert.equal(stage(dir, "e2e")?.pass, false, JSON.stringify(events(dir, "stage")));
  assert.equal(events(dir, "done").length, 0);
});
