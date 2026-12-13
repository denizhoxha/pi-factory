import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// The scaffold's smoke spec: the built app starts in a real browser, shows its heading, and the page has no
// accessibility violation of level A or AA (Playwright and axe see through open shadow roots). The harness builds and serves the app and gives its address.
test('the app starts, shows its heading and is accessible', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: '{{name}}' })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});
