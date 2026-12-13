import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Tests open sample books; they must never add them to the author's recent-books list.
const env = { QUILLGON_HOME: path.join(os.tmpdir(), 'quillgon-test-home') };

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          env,
          include: ['packages/*/test/**/*.test.ts'],
          exclude: ['**/*.live.test.ts'],
          testTimeout: 20000,
        },
      },
      {
        test: {
          name: 'ui',
          include: ['apps/desktop/src/**/*.test.{ts,tsx}'],
          environment: 'happy-dom',
          testTimeout: 20000,
        },
      },
      {
        test: {
          name: 'live',
          env,
          include: ['packages/*/test/**/*.live.test.ts'],
          testTimeout: 600000,
        },
      },
    ],
  },
});
