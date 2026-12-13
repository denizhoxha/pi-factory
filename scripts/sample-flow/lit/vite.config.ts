import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// One config for the app (vite, vite build) and its tests (vitest). The tests run in a real browser (Chromium, headless):
// Shadow DOM and custom elements behave there as they do for the user. The product's own tests are next to the code in
// src/, the acceptance tests of the milestones are in factory/acceptance/.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'factory/acceptance/**/*.test.ts'],
    browser: { enabled: true, headless: true, provider: playwright(), instances: [{ browser: 'chromium' }], screenshotFailures: false },
  },
});
