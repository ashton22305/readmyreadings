import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/lib/**/*.ts'],
      exclude: ['**/*.worker.ts', '**/*.test.ts', '**/*.spec.ts', '**/fixtures/**'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'html', 'json-summary'],
      reportOnFailure: true,
      processingConcurrency: 2,
      thresholds: {
        statements: 90,
        branches: 90,
        functions: 90,
        lines: 85,
        perFile: {
          statements: 80,
          branches: 70,
          functions: 80,
          lines: 80,
        },
        autoUpdate: false,
      },
    },
  },
});
