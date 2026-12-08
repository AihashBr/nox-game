import type { FoliageType, TerrainLayer } from '@nox/formats';
import { Heightfield } from '@nox/framework';
import { SplatMaps } from '@nox/framework/internal';
import { autoPaint, fillLayer, generateHills, heightsFromGrid, randomGenerator, reorderSplats, resampleHeights, scatterFill, splatsForLayers } from './brush';
import type { WorldStore } from './store';

/** Changes of the world used by the panels and menus (each one undo step). */

function replaceSplats(store: WorldStore, next: SplatMaps): void {
  if (next === store.splats) return;
  store.splats.dispose();
  store.splats = next;
}

/** Adds a terrain layer at the end (the first layer covers the whole terrain). */
export function addLayer(store: WorldStore, layer: TerrainLayer): number {
  store.commit(
    () => {
      store.world.terrain.layers.push(layer);
      replaceSplats(store, splatsForLayers(store.splats, store.world.terrain.layers.length));
    },
    { splats: true },
  );
  const index = store.world.terrain.layers.length - 1;
  store.layer = index;
  return index;
}

/** Removes a layer; its weight goes to the first layer, and foliage rules forget it. */
export function removeLayer(store: WorldStore, index: number): void {
  const layers = store.world.terrain.layers;
  const removed = layers[index];
  if (removed === undefined) return;
  const order = layers.map((_layer, at) => at).filter((at) => at !== index);
  store.commit(
    () => {
      replaceSplats(store, reorderSplats(store.splats, layers.length, order));
      layers.splice(index, 1);
      for (const type of store.world.foliage) type.layers = type.layers.filter((id) => id !== removed.id);
    },
    { splats: true },
  );
}

/** Moves a layer up or down the list (the painted weights move with it). */
export function moveLayer(store: WorldStore, index: number, delta: number): void {
  const layers = store.world.terrain.layers;
  const target = index + delta;
  if (layers[index] === undefined || layers[target] === undefined) return;
  const order = layers.map((_layer, at) => at);
  order[index] = target;
  order[target] = index;
  store.commit(
    () => {
      replaceSplats(store, reorderSplats(store.splats, layers.length, order));
      const [layer] = layers.splice(index, 1);
      if (layer !== undefined) layers.splice(target, 0, layer);
    },
    { splats: true },
  );
  if (store.selection.kind === 'layer' && store.selection.index === index) store.select({ kind: 'layer', index: target });
  if (store.layer === index) store.layer = target;
}

/** A change of every splat pixel, as one undo step. */
function wholeSplats(store: WorldStore, change: () => void): void {
  store.beginStroke('splats');
  change();
  store.strokeChanged({ c0: 0, r0: 0, c1: store.splats.resolution - 1, r1: store.splats.resolution - 1 });
  store.endStroke();
}

/** Covers the whole terrain with one layer. */
export function fillWithLayer(store: WorldStore, index: number): void {
  wholeSplats(store, () => fillLayer(store.splats, store.world.terrain.layers.length, index));
}

/** Paints the whole terrain by the layers' slope and height rules. */
export function autoPaintAll(store: WorldStore): void {
  wholeSplats(store, () => autoPaint(store.field, store.splats, store.world.terrain.layers, null));
}

/** Splat maps at another resolution (pixels per side), resampled. */
export function setSplatResolution(store: WorldStore, resolution: number): void {
  const from = store.splats;
  if (resolution === from.resolution) return;
  store.commit(
    () => {
      const data = from.data.map((pixels) => {
        const out = new Uint8Array(resolution * resolution * 4);
        const scale = from.resolution / resolution;
        for (let y = 0; y < resolution; y++) {
          for (let x = 0; x < resolution; x++) {
            const sx = Math.min(Math.floor((x + 0.5) * scale), from.resolution - 1);
            const sy = Math.min(Math.floor((y + 0.5) * scale), from.resolution - 1);
            out.set(pixels.subarray((sy * from.resolution + sx) * 4, (sy * from.resolution + sx) * 4 + 4), (y * resolution + x) * 4);
          }
        }
        return out;
      });
      replaceSplats(store, new SplatMaps(resolution, data));
    },
    { splats: true },
  );
}

// --- Heights ----------------------------------------------------------------------------------------

/** A change of every height, as one undo step (the foliage is placed again after it). */
export function wholeHeights(store: WorldStore, change: (field: Heightfield) => void): void {
  store.beginStroke('heights');
  change(store.field);
  store.strokeChanged({ c0: 0, r0: 0, c1: store.field.resolution - 1, r1: store.field.resolution - 1 });
  store.endStroke();
}

export function flattenAll(store: WorldStore, height: number): void {
  wholeHeights(store, (field) => field.heights.fill(height));
}

export function generate(store: WorldStore, amplitude: number, scale: number): void {
  wholeHeights(store, (field) => generateHills(field, amplitude, scale, Math.floor(Math.random() * 100000)));
}

/** Heights from a grayscale grid (0–1), from `low` to `high` meters. */
export function importHeights(store: WorldStore, values: ArrayLike<number>, width: number, height: number, low: number, high: number): void {
  wholeHeights(store, (field) => heightsFromGrid(field, values, width, height, low, high));
}

/** A new number of height samples per side (heights resampled). */
export function setResolution(store: WorldStore, resolution: number): void {
  if (resolution === store.field.resolution) return;
  store.commit(
    () => {
      store.field = resampleHeights(store.field, resolution);
      store.world.terrain.resolution = resolution as typeof store.world.terrain.resolution;
    },
    { heights: true },
  );
}

/** A new size in meters: the terrain is stretched, foliage moves with it. */
export function setSize(store: WorldStore, size: number): void {
  if (!(size > 0) || size === store.field.size) return;
  const ratio = size / store.field.size;
  store.commit(
    () => {
      store.field = new Heightfield(size, store.field.resolution, store.field.heights.slice());
      store.world.terrain.size = size;
      store.scatter = store.scatter.map((list) => {
        const out = list.slice();
        for (let at = 0; at < out.length; at += 4) {
          out[at] = (out[at] ?? 0) * ratio;
          out[at + 1] = (out[at + 1] ?? 0) * ratio;
        }
        return out;
      });
    },
    { heights: true, scatter: true },
  );
}

// --- Foliage ----------------------------------------------------------------------------------------

export function addFoliage(store: WorldStore, type: FoliageType): number {
  store.commit(
    () => {
      store.world.foliage.push(type);
      store.scatter = [...store.scatter, new Float32Array(0)];
    },
    { scatter: true },
  );
  store.activeFoliage.clear();
  store.activeFoliage.add(type.id);
  return store.world.foliage.length - 1;
}

export function removeFoliage(store: WorldStore, index: number): void {
  const type = store.world.foliage[index];
  if (type === undefined) return;
  store.commit(
    () => {
      store.world.foliage.splice(index, 1);
      store.scatter = store.scatter.filter((_list, at) => at !== index);
    },
    { scatter: true },
  );
  store.activeFoliage.delete(type.id);
}

/** Replaces the instances of a type, as one undo step. */
function setInstances(store: WorldStore, index: number, list: Float32Array): void {
  store.beginStroke('scatter');
  store.scatter[index] = list;
  store.strokeChanged(null, [index]);
  store.endStroke();
}

export function clearFoliage(store: WorldStore, index: number): void {
  setInstances(store, index, new Float32Array(0));
}

/** Fills the whole terrain with a type at its density, by its rules. Returns the count. */
export function fillFoliage(store: WorldStore, index: number): number {
  const type = store.world.foliage[index];
  if (type === undefined) return 0;
  const list = scatterFill({
    field: store.field,
    splats: store.splats,
    layerIds: store.world.terrain.layers.map((layer) => layer.id),
    type,
    random: randomGenerator(Math.floor(Math.random() * 1e9)),
  });
  setInstances(store, index, list);
  return list.length / 4;
}
