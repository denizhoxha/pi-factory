// Captures the pages the picture scripts wrote (doc-shots, flow-shots, adapt-shots) into docs/img/, with Playwright:
// 1440×900, device scale 2, dark colour scheme. Playwright is not a dependency of pi-factory: install it globally and set
// NODE_PATH to the global node_modules.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const IMG = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs/img');

/** The numbers after --png on the command line: `--png 19 30` captures only the pictures 19-… and 30-…. None: all. */
export const onlyFrom = (argv) => argv.filter((a) => /^\d+[a-z]?$/.test(a));

/**
 * `pages`: `{ file, scroll? }`, or the file alone. `scroll` is the id of an element, or a CSS selector, that is scrolled
 * to the bottom edge of what scrolls it before the picture is taken. `only`: the leading numbers of the pictures to take.
 */
export async function capture(pages, only = []) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' });
  const name = (p) => p.file.split('/').pop();
  for (const p of pages.map((x) => (typeof x === 'string' ? { file: x } : x)).filter((x) => !only.length || only.some((n) => name(x).startsWith(n + '-')))) {
    const pg = await ctx.newPage(); await pg.goto('file://' + p.file); await pg.waitForTimeout(400);
    if (p.scroll) {
      await pg.evaluate((q) => [...document.querySelectorAll(/^[\w-]+$/.test(q) ? '#' + q : q)].find((e) => e.offsetParent)?.scrollIntoView({ block: 'end' }), p.scroll);
      await pg.waitForTimeout(200);
    }
    const png = name(p).replace('.html', '.png'); await pg.screenshot({ path: join(IMG, png) }); console.log('captured', png);
  }
  await browser.close();
}
