import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        name: 'unit',
        include: ['test/unit/**/*.test.ts'],
        environment: 'node',
        testTimeout: 2_000,
      },
      {
        name: 'integration',
        include: ['test/integration/**/*.test.ts'],
        testTimeout: 60_000,
        retry: 0,
      },
      {
        name: 'e2e',
        include: ['test/e2e/**/*.test.ts'],
        testTimeout: 300_000,
        retry: 0,
      },
      {
        name: 'chaos',
        include: ['test/chaos/**/*.test.ts'],
        testTimeout: 600_000,
        retry: 0,
      },
    ],
  },
});
