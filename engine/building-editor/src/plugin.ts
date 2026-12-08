import { fileURLToPath } from 'node:url';
import { assetEditorPlugin } from '@nox/editor-kit/plugin';
import type { Plugin } from 'vite';

export interface BuildingEditorOptions {
  /** URL path of the editors page. The building editor is at `<path>/building`. Default: `/editor`. */
  path?: string;
}

/**
 * Vite plugin: serves the building editor at `/editor/building` during `vite dev` and lets it read
 * and save `src/game/buildings/<name>.building.json`, the furniture catalog
 * (`<name>.furniture.json`, API `/__nox/furniture`) and the textures and models next to them.
 * It does nothing in production builds.
 */
export function noxBuildingEditor(options: BuildingEditorOptions = {}): Plugin {
  return assetEditorPlugin({
    pluginName: 'nox-building-editor',
    format: 'building',
    extraFormats: [{ format: 'furniture', api: 'furniture' }],
    folder: 'buildings',
    page: 'building',
    title: 'Building editor',
    clientEntry: fileURLToPath(new URL('./client/main.ts', import.meta.url)),
    ...(options.path === undefined ? {} : { editorPath: options.path }),
  });
}
