import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts', 'engine/**/*.test.ts', 'ai/**/*.test.ts', 'scripts/**/*.test.ts'],
  },
});
