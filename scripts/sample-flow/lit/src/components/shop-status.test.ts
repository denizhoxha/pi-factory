import { expect, test } from 'vitest';
import './shop-status';

// The scaffold's one test: an element is put on a real page and read as the browser shows it. Keep it or replace it.
test('shop-status says that the app runs', async () => {
  const el = document.createElement('shop-status') as HTMLElement & { updateComplete: Promise<boolean> };
  document.body.append(el);
  await el.updateComplete;
  expect(el.shadowRoot?.textContent?.trim()).toBe('shop is running.');
  el.remove();
});
