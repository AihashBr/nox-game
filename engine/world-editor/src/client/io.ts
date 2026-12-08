import type { World } from '@nox/formats';
import { request } from '@nox/editor-kit';
import { Heightfield } from '@nox/framework';
import { decodeHeights, decodeScatter, encodeHeights, encodeScatter, loadSplatMaps, SplatMaps } from '@nox/framework/internal';
import { newWorld, type WorldStore } from './store';

export const API = '/__nox/worlds';
export const FILES_API = '/__nox/world-files';
/** Project path of the worlds folder (the dev server serves it). */
export const FOLDER = '/src/game/worlds/';

export const listWorlds = (): Promise<string[]> => request<string[]>(API);

/** URL of a file in the worlds folder, past the browser's cache (files are rewritten in place). */
export function fileUrl(path: string, version: number | string = Date.now()): string {
  return `${FOLDER}${path}?nox=${version}`;
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not load ${url} (${response.status}).`);
  return response.arrayBuffer();
}

/** A world file with its heights, splat maps and scatter lists. */
export interface WorldParts {
  world: World;
  field: Heightfield;
  splats: SplatMaps;
  scatter: Float32Array[];
}

/** Reads a world and its binary files. Problems with the binary files are reported, not thrown. */
export async function loadWorld(name: string, say: (text: string, bad?: boolean) => void): Promise<WorldParts> {
  const world = (await request<{ value: World }>(`${API}/${encodeURIComponent(name)}`)).value;
  const { terrain } = world;
  const stamp = Date.now();
  let heights: Float32Array = new Float32Array(terrain.resolution * terrain.resolution);
  if (terrain.heightmap !== undefined) {
    try {
      heights = decodeHeights(await fetchBytes(fileUrl(terrain.heightmap, stamp)), terrain.resolution, terrain.heightRange);
    } catch (error) {
      say(`Heightmap: ${error instanceof Error ? error.message : String(error)} The terrain starts flat.`, true);
    }
  }
  let splats: SplatMaps;
  try {
    splats = await loadSplatMaps(terrain.splatmaps.map((path) => fileUrl(path, stamp)), undefined, terrain.layers.length);
  } catch (error) {
    say(`Splat maps: ${error instanceof Error ? error.message : String(error)} The first layer covers everything.`, true);
    splats = SplatMaps.blank(512, terrain.layers.length);
  }
  let scatter: Float32Array[] = world.foliage.map(() => new Float32Array(0));
  if (world.scatter !== undefined) {
    try {
      scatter = decodeScatter(await fetchBytes(fileUrl(world.scatter, stamp)), world.foliage.map((type) => type.count));
    } catch (error) {
      say(`Scatter file: ${error instanceof Error ? error.message : String(error)}`, true);
    }
  }
  return { world, field: new Heightfield(terrain.size, terrain.resolution, heights), splats, scatter };
}

/** A new world: flat ground of `size` meters. */
export function blankWorld(label: string, size = 512, resolution = 257): WorldParts {
  const world = newWorld(label, { terrain: { size, resolution } });
  return { world, field: new Heightfield(size, resolution), splats: SplatMaps.blank(512, 0), scatter: [] };
}

async function writeFile(name: string, body: Blob | Uint8Array): Promise<void> {
  const response = await fetch(`${FILES_API}/${encodeURIComponent(name)}?overwrite=1`, { method: 'POST', body: body instanceof Blob ? body : new Blob([body.slice().buffer]) });
  if (!response.ok) {
    const result: unknown = await response.json().catch(() => ({}));
    throw new Error(typeof result === 'object' && result !== null && 'error' in result ? String(result.error) : `Could not save ${name}.`);
  }
}

/** A splat map as a PNG (RGB weights, opaque). */
function splatPng(pixels: Uint8Array, resolution: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = resolution;
  canvas.height = resolution;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('No 2D canvas available.');
  const image = context.createImageData(resolution, resolution);
  image.data.set(pixels);
  for (let at = 3; at < image.data.length; at += 4) image.data[at] = 255;
  context.putImageData(image, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob === null ? reject(new Error('Could not encode a splat map.')) : resolve(blob)), 'image/png'));
}

/**
 * Saves the world: the heightmap (`<name>.r16`), splat maps (`<name>-splat-<n>.png`) and scatter
 * file (`<name>.scatter.bin`) that changed (all of them under a new name), then the JSON, with
 * the paths, height range and instance counts filled in.
 */
export async function saveWorld(store: WorldStore, savedAs: string | null): Promise<void> {
  const name = store.fileName;
  const fresh = savedAs !== name;
  const world: World = structuredClone(store.world);
  const { terrain } = world;

  const heightsFile = `${name}.r16`;
  const { bytes, range } = encodeHeights(store.field.heights);
  if (fresh || store.unsaved.heights || terrain.heightmap !== heightsFile) await writeFile(heightsFile, bytes);
  terrain.heightmap = heightsFile;
  terrain.heightRange = range;

  const maps = terrain.layers.length === 0 ? 0 : store.splats.data.length;
  const splatFiles = Array.from({ length: maps }, (_, index) => `${name}-splat-${index + 1}.png`);
  if (fresh || store.unsaved.splats || JSON.stringify(terrain.splatmaps) !== JSON.stringify(splatFiles)) {
    for (const [index, file] of splatFiles.entries()) {
      const pixels = store.splats.data[index];
      if (pixels !== undefined) await writeFile(file, await splatPng(pixels, store.splats.resolution));
    }
  }
  terrain.splatmaps = splatFiles;

  world.foliage.forEach((type, index) => (type.count = (store.scatter[index]?.length ?? 0) / 4));
  const scatterFile = `${name}.scatter.bin`;
  if (world.foliage.length > 0) {
    if (fresh || store.unsaved.scatter || world.scatter !== scatterFile) await writeFile(scatterFile, encodeScatter(world.foliage.map((_type, index) => store.scatter[index] ?? new Float32Array(0))));
    world.scatter = scatterFile;
  } else {
    delete world.scatter;
  }

  await request(`${API}/${encodeURIComponent(name)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(world) });
  // The JSON as saved (paths, counts) becomes the edited one, without an undo step.
  store.world.terrain.heightmap = terrain.heightmap;
  store.world.terrain.heightRange = terrain.heightRange;
  store.world.terrain.splatmaps = terrain.splatmaps;
  store.world.foliage.forEach((type, index) => (type.count = world.foliage[index]?.count ?? 0));
  if (world.scatter === undefined) delete store.world.scatter;
  else store.world.scatter = world.scatter;
  store.dirty = false;
  store.unsaved.heights = false;
  store.unsaved.splats = false;
  store.unsaved.scatter = false;
}
