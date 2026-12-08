import { fileURLToPath } from 'node:url';
import { assetEditorPlugin } from '@nox/editor-kit/plugin';
import type { Plugin } from 'vite';

export interface WorldEditorOptions {
  /** URL path of the editors page. The world editor is at `<path>/world`. Default: `/editor`. */
  path?: string;
}

/**
 * Vite plugin: serves the world editor at `/editor/world` during `vite dev` and lets it read and
 * save `src/game/worlds/<name>.world.json` and the files next to it (heightmap, splat maps,
 * scatter file, layer textures, foliage models). It does nothing in production builds.
 */
export function noxWorldEditor(options: WorldEditorOptions = {}): Plugin {
  return assetEditorPlugin({
    pluginName: 'nox-world-editor',
    format: 'world',
    folder: 'worlds',
    page: 'world',
    title: 'World editor',
    clientEntry: fileURLToPath(new URL('./client/main.ts', import.meta.url)),
    ...(options.path === undefined ? {} : { editorPath: options.path }),
  });
}
