import { fileURLToPath } from 'node:url';
import { assetEditorPlugin } from '@nox/editor-kit/plugin';
import type { Plugin } from 'vite';

export interface CharacterEditorOptions {
  /** URL path of the editors page. The character editor is at `<path>/character`. Default: `/editor`. */
  path?: string;
}

/**
 * Vite plugin: serves the character editor at `/editor/character` during `vite dev` and lets it read
 * and save `src/game/characters/<name>.character.json`. The T-pose model and the animation files of
 * a character live in the same folder. It does nothing in production builds.
 */
export function noxCharacterEditor(options: CharacterEditorOptions = {}): Plugin {
  return assetEditorPlugin({
    pluginName: 'nox-character-editor',
    format: 'character',
    folder: 'characters',
    page: 'character',
    title: 'Character editor',
    clientEntry: fileURLToPath(new URL('./client/main.ts', import.meta.url)),
    ...(options.path === undefined ? {} : { editorPath: options.path }),
  });
}
