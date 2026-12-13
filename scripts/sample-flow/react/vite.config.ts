import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// One config for the app (vite, vite build) and its tests (vitest): the product's own tests are next to the code in src/,
// the acceptance tests of the milestones are in factory/acceptance/. Both run in jsdom.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'factory/acceptance/**/*.test.{ts,tsx}'],
  },
});
