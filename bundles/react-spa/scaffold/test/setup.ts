// Runs before every test file: the matchers for the page (toBeVisible, toHaveTextContent) and a clean document after each test.
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(cleanup);
