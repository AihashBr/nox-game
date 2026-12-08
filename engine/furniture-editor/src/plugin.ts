import { fileURLToPath } from 'node:url';
import { assetEditorPlugin } from '@nox/editor-kit/plugin';
import type { Plugin } from 'vite';

export interface FurnitureEditorOptions {
  /** URL path of the editors page. The furniture editor is at `<path>/furniture`. Default: `/editor`. */
  path?: string;
}

/**
 * Vite plugin: serves the furniture editor at `/editor/furniture` during `vite dev` and lets it read
 * and save `src/game/buildings/<name>.furniture.json` (the building editor's catalog items) through
 * `/__nox/furniture-items`; models are imported through `/__nox/furniture-files`. It does nothing
 * in production builds.
 */
export function noxFurnitureEditor(options: FurnitureEditorOptions = {}): Plugin {
  return assetEditorPlugin({
    pluginName: 'nox-furniture-editor',
    format: 'furniture',
    folder: 'buildings',
    api: 'furniture-items',
    page: 'furniture',
    title: 'Furniture editor',
    clientEntry: fileURLToPath(new URL('./client/main.ts', import.meta.url)),
    ...(options.path === undefined ? {} : { editorPath: options.path }),
  });
}
