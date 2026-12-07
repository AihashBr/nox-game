import { noxSceneEditor } from '@nox/scene-editor';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built game works from any sub-path (e.g. GitHub Pages).
  base: './',
  // One copy of three.js for the framework and the game (needed for `instanceof` checks).
  resolve: { dedupe: ['three'] },
  // Scene editor at /editor while running `npm run dev`. Not included in builds.
  plugins: [noxSceneEditor()],
  // three.js alone is ~700 kB, above Vite's default warning size.
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
