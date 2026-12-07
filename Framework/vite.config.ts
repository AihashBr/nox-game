import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built game works from any sub-path (e.g. GitHub Pages).
  base: './',
  resolve: {
    alias: {
      '@framework': fileURLToPath(new URL('./src/framework/index.ts', import.meta.url)),
    },
  },
  build: {
    target: 'es2022',
  },
});
