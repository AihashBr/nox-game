import { noxBuildingEditor } from '@nox/building-editor';
import { noxCharacterEditor } from '@nox/character-editor';
import { noxFurnitureEditor } from '@nox/furniture-editor';
import { noxSceneEditor } from '@nox/scene-editor';
import { noxVehicleEditor } from '@nox/vehicle-editor';
import { noxWorldEditor } from '@nox/world-editor';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built game works from any sub-path (e.g. GitHub Pages).
  base: './',
  // One copy of three.js for the framework and the game (needed for `instanceof` checks).
  resolve: { dedupe: ['three'] },
  // Editors (scene, character, vehicle, building, furniture, world) at /editor while running `npm run dev`. Not included in builds.
  plugins: [noxSceneEditor(), noxCharacterEditor(), noxVehicleEditor(), noxBuildingEditor(), noxFurnitureEditor(), noxWorldEditor()],
  // three.js alone is ~700 kB, above Vite's default warning size.
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
