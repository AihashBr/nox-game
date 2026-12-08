import { join } from 'node:path';
import type { Furniture } from '@nox/formats';
import { guessCategory } from '@nox/building-editor/presets';
import { assetFile, FORMAT_FOLDERS, gameSource, importFile, writeAsset } from './assets';
import { inspectModel } from './gltf';
import type { Project } from './project';

export interface FurnitureOptions {
  model: string;
  label?: string;
  category?: Furniture['category'];
  placement?: Furniture['placement'];
  /** Lamps: a point light (default for the lighting category). */
  light?: boolean;
  collision?: boolean;
}

const round = (value: number): number => Math.round(value * 100) / 100 + 0;

/**
 * Makes a `*.furniture.json` catalog item from a model, as the building editor's import does: the
 * footprint and height from the model's bounds, the model moved so its bottom center is the
 * origin, the category and placement guessed from the name, and a light for lamps.
 */
export async function makeFurniture(project: Project, game: string, name: string, options: FurnitureOptions): Promise<string> {
  const folder = FORMAT_FOLDERS.furniture;
  const model = importFile(project, game, folder, options.model);
  const info = inspectModel(join(gameSource(project, game), folder, model));
  const largest = Math.max(...info.size);
  const scale = largest > 50 ? 0.01 : 1;
  const [sx, sy, sz] = info.size.map((value) => value * scale) as [number, number, number];
  const guess = guessCategory(name);
  const category = options.category ?? guess.category;
  const placement = options.placement ?? (options.category === undefined ? guess.placement : 'floor');
  const center = [(info.min[0] + info.max[0]) / 2, (info.min[2] + info.max[2]) / 2].map((value) => value * scale) as [number, number];
  const lamp = options.light ?? category === 'lighting';
  const value: Record<string, unknown> = {
    format: 'nox.furniture',
    version: 1,
    name: options.label ?? name.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase()),
    model,
    category,
    placement,
    footprint: [Math.max(round(sx), 0.05), Math.max(round(sz), 0.05)],
    height: Math.max(round(sy), 0.05),
    modelOffset: [round(-center[0]), round(-info.min[1] * scale), round(-center[1])],
    scale,
    collision: options.collision ?? (placement === 'floor' && category !== 'decor'),
    ...(lamp ? { light: { color: '#ffd9a0', intensity: 4, distance: 6, offset: [0, placement === 'ceiling' ? 0 : round(sy * 0.85), 0], shadows: false } } : {}),
  };
  const written = await writeAsset(project, game, assetFile(project, game, 'furniture', name), value);
  return `Wrote ${written}: ${category}, ${placement}, ${round(sx)} × ${round(sz)} m, ${round(sy)} m tall${lamp ? ', with a light' : ''}${scale === 1 ? '' : ', scale 0.01 (centimeter model)'}. Its front must face +Z (else set modelRotation).`;
}
