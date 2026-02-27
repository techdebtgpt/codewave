import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts', 'cli/**/*.test.ts'],
    exclude: ['node_modules', 'dist'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/mcp-server/**/*.ts'],
      exclude: ['**/*.test.ts', '**/fixtures/**'],
    },
    // Timeout for async tests
    testTimeout: 30000,
    // Clear mocks between tests
    clearMocks: true,
    restoreMocks: true,
  },
});
