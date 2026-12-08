import { fileURLToPath } from 'node:url';
import { assetEditorPlugin } from '@nox/editor-kit/plugin';
import type { Plugin } from 'vite';

export interface VehicleEditorOptions {
  /** URL path of the editors page. The vehicle editor is at `<path>/vehicle`. Default: `/editor`. */
  path?: string;
}

/**
 * Vite plugin: serves the vehicle editor at `/editor/vehicle` during `vite dev` and lets it read and
 * save `src/game/vehicles/<name>.vehicle.json`. Models, sounds and animations used by a vehicle
 * live in the same folder. It does nothing in production builds.
 */
export function noxVehicleEditor(options: VehicleEditorOptions = {}): Plugin {
  return assetEditorPlugin({
    pluginName: 'nox-vehicle-editor',
    format: 'vehicle',
    folder: 'vehicles',
    page: 'vehicle',
    title: 'Vehicle editor',
    clientEntry: fileURLToPath(new URL('./client/main.ts', import.meta.url)),
    ...(options.path === undefined ? {} : { editorPath: options.path }),
  });
}
