import type { FoliageType, TerrainLayer } from '@nox/formats';
import { Vector3 } from 'three';
import { Heightfield } from '@nox/framework';
import { SplatMaps } from '@nox/framework/internal';

/**
 * The brushes of the world editor, as plain functions on the terrain data (heights, splat maps
 * and scatter lists), so they can be tested without a browser.
 */

/** A circle on the terrain (local x, z), with strength (0–1) and falloff (0 = hard edge, 1 = soft). */
export interface Brush {
  x: number;
  z: number;
  radius: number;
  strength: number;
  falloff: number;
}

/** A rectangle of grid points or pixels, inclusive. */
export interface GridRect {
  c0: number;
  r0: number;
  c1: number;
  r1: number;
}

export type SculptMode = 'raise' | 'lower' | 'smooth' | 'flatten' | 'noise' | 'erode';

/** How much the brush acts at a distance from its center: 1 inside, easing to 0 at the edge. */
export function brushWeight(distance: number, radius: number, falloff: number): number {
  if (distance >= radius) return 0;
  const inner = radius * (1 - Math.min(Math.max(falloff, 0), 1));
  if (distance <= inner) return 1;
  const t = (distance - inner) / (radius - inner);
  return 1 - t * t * (3 - 2 * t);
}

/** The union of two rectangles (either may be null). */
export function unionRect(a: GridRect | null, b: GridRect | null): GridRect | null {
  if (a === null) return b;
  if (b === null) return a;
  return { c0: Math.min(a.c0, b.c0), r0: Math.min(a.r0, b.r0), c1: Math.max(a.c1, b.c1), r1: Math.max(a.r1, b.r1) };
}

/** The grid points a brush covers, or null when it is off the terrain. */
export function brushRect(field: Heightfield, brush: Brush, margin = 0): GridRect | null {
  const [gx, gz] = field.toGrid(brush.x, brush.z);
  const reach = brush.radius / field.spacing + margin;
  const last = field.resolution - 1;
  const rect = {
    c0: Math.max(Math.floor(gx - reach), 0),
    r0: Math.max(Math.floor(gz - reach), 0),
    c1: Math.min(Math.ceil(gx + reach), last),
    r1: Math.min(Math.ceil(gz + reach), last),
  };
  return rect.c0 > rect.c1 || rect.r0 > rect.r1 ? null : rect;
}

// --- Noise --------------------------------------------------------------------------------------

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Smooth value noise (0–1) with cells of `cell` meters. */
export function valueNoise(x: number, z: number, cell: number, seed: number): number {
  const fx = x / cell;
  const fz = z / cell;
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const tx = fx - x0;
  const tz = fz - z0;
  const sx = tx * tx * (3 - 2 * tx);
  const sz = tz * tz * (3 - 2 * tz);
  const a = hash(x0, z0, seed);
  const b = hash(x0 + 1, z0, seed);
  const c = hash(x0, z0 + 1, seed);
  const d = hash(x0 + 1, z0 + 1, seed);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

/** Fractal noise (0–1): octaves of {@link valueNoise}, the first with cells of `cell` meters. */
export function fractalNoise(x: number, z: number, cell: number, seed: number, octaves = 4): number {
  let total = 0;
  let amplitude = 0.5;
  let weight = 0;
  let size = cell;
  for (let octave = 0; octave < octaves; octave++) {
    total += valueNoise(x, z, size, seed + octave * 17) * amplitude;
    weight += amplitude;
    amplitude *= 0.5;
    size *= 0.5;
  }
  return total / weight;
}

/** A seeded random number generator (0–1). */
export function randomGenerator(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Sculpting ----------------------------------------------------------------------------------

export interface SculptOptions {
  /** Flatten: the height to reach. */
  target?: number;
  /** Noise: the pattern. */
  seed?: number;
}

/**
 * Applies a sculpt brush for `dt` seconds. Returns the grid points that changed, or null.
 *
 * - raise / lower: up or down, faster with bigger brushes;
 * - smooth: towards the average of the neighbours;
 * - flatten: towards `options.target`;
 * - noise: bumps, sized after the brush;
 * - erode: slopes steeper than about 40° slide down (thermal erosion), rounding sharp ridges.
 */
export function sculpt(field: Heightfield, brush: Brush, mode: SculptMode, dt: number, options: SculptOptions = {}): GridRect | null {
  const rect = brushRect(field, brush);
  if (rect === null || dt <= 0 || brush.strength <= 0) return null;
  const n = field.resolution;
  const heights = field.heights;
  const weights = new Float32Array((rect.c1 - rect.c0 + 1) * (rect.r1 - rect.r0 + 1));
  const width = rect.c1 - rect.c0 + 1;
  let any = false;
  for (let row = rect.r0; row <= rect.r1; row++) {
    for (let col = rect.c0; col <= rect.c1; col++) {
      const [x, z] = field.toLocal(col, row);
      const weight = brushWeight(Math.hypot(x - brush.x, z - brush.z), brush.radius, brush.falloff);
      weights[(row - rect.r0) * width + (col - rect.c0)] = weight;
      if (weight > 0) any = true;
    }
  }
  if (!any) return null;
  const weightAt = (col: number, row: number): number => weights[(row - rect.r0) * width + (col - rect.c0)] ?? 0;
  const speed = brush.strength * dt;

  switch (mode) {
    case 'raise':
    case 'lower': {
      const rate = Math.max(brush.radius * 0.4, 1) * (mode === 'lower' ? -1 : 1);
      for (let row = rect.r0; row <= rect.r1; row++) {
        for (let col = rect.c0; col <= rect.c1; col++) heights[row * n + col] = (heights[row * n + col] ?? 0) + rate * speed * weightAt(col, row);
      }
      break;
    }
    case 'flatten': {
      const target = options.target ?? 0;
      const amount = Math.min(speed * 6, 1);
      for (let row = rect.r0; row <= rect.r1; row++) {
        for (let col = rect.c0; col <= rect.c1; col++) {
          const at = row * n + col;
          const value = heights[at] ?? 0;
          heights[at] = value + (target - value) * amount * weightAt(col, row);
        }
      }
      break;
    }
    case 'noise': {
      const cell = Math.max(brush.radius * 0.35, field.spacing * 2);
      const rate = Math.max(brush.radius * 0.3, 1);
      const seed = options.seed ?? 1;
      for (let row = rect.r0; row <= rect.r1; row++) {
        for (let col = rect.c0; col <= rect.c1; col++) {
          const [x, z] = field.toLocal(col, row);
          const bump = (fractalNoise(x, z, cell, seed, 3) - 0.5) * 2;
          heights[row * n + col] = (heights[row * n + col] ?? 0) + bump * rate * speed * weightAt(col, row);
        }
      }
      break;
    }
    case 'smooth': {
      const before = heights.slice();
      const amount = Math.min(speed * 8, 1);
      for (let row = rect.r0; row <= rect.r1; row++) {
        for (let col = rect.c0; col <= rect.c1; col++) {
          const weight = weightAt(col, row);
          if (weight <= 0) continue;
          let sum = 0;
          let count = 0;
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              const r = row + dr;
              const c = col + dc;
              if (r < 0 || c < 0 || r >= n || c >= n) continue;
              sum += before[r * n + c] ?? 0;
              count++;
            }
          }
          const value = before[row * n + col] ?? 0;
          heights[row * n + col] = value + (sum / count - value) * amount * weight;
        }
      }
      break;
    }
    case 'erode': {
      // Thermal erosion: material moves from a point to its lower neighbours while the slope is
      // steeper than the talus angle.
      const talus = Math.tan((40 * Math.PI) / 180) * field.spacing;
      const delta = new Float32Array(heights.length);
      const amount = Math.min(speed * 4, 0.5);
      for (let row = rect.r0; row <= rect.r1; row++) {
        for (let col = rect.c0; col <= rect.c1; col++) {
          const weight = weightAt(col, row);
          if (weight <= 0) continue;
          const here = heights[row * n + col] ?? 0;
          let total = 0;
          const drops: [number, number][] = [];
          for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const r = row + dr;
            const c = col + dc;
            if (r < 0 || c < 0 || r >= n || c >= n) continue;
            const drop = here - (heights[r * n + c] ?? 0) - talus;
            if (drop > 0) {
              drops.push([r * n + c, drop]);
              total += drop;
            }
          }
          if (total <= 0) continue;
          const moved = total * 0.5 * amount * weight;
          delta[row * n + col] = (delta[row * n + col] ?? 0) - moved;
          for (const [at, drop] of drops) delta[at] = (delta[at] ?? 0) + (moved * drop) / total;
        }
      }
      for (let row = Math.max(rect.r0 - 1, 0); row <= Math.min(rect.r1 + 1, n - 1); row++) {
        for (let col = Math.max(rect.c0 - 1, 0); col <= Math.min(rect.c1 + 1, n - 1); col++) heights[row * n + col] = (heights[row * n + col] ?? 0) + (delta[row * n + col] ?? 0);
      }
      return { c0: Math.max(rect.c0 - 1, 0), r0: Math.max(rect.r0 - 1, 0), c1: Math.min(rect.c1 + 1, n - 1), r1: Math.min(rect.r1 + 1, n - 1) };
    }
  }
  return rect;
}

/** Heights of a field at another resolution (and size), sampled along the mesh triangles. */
export function resampleHeights(field: Heightfield, resolution: number, size = field.size): Heightfield {
  const result = new Heightfield(size, resolution);
  const scale = field.size / size;
  for (let row = 0; row < resolution; row++) {
    for (let col = 0; col < resolution; col++) {
      const [x, z] = result.toLocal(col, row);
      result.heights[row * resolution + col] = field.heightAt(x * scale, z * scale);
    }
  }
  return result;
}

/**
 * Heights from a grayscale grid (`values` 0–1, `width` × `height`, row 0 at -Z), stretched over the
 * terrain: black is `low`, white `high` meters.
 */
export function heightsFromGrid(field: Heightfield, values: ArrayLike<number>, width: number, height: number, low: number, high: number): void {
  const n = field.resolution;
  const at = (x: number, y: number): number => values[Math.min(Math.max(y, 0), height - 1) * width + Math.min(Math.max(x, 0), width - 1)] ?? 0;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const fx = (col / (n - 1)) * (width - 1);
      const fy = (row / (n - 1)) * (height - 1);
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
      const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
      field.heights[row * n + col] = low + (top + (bottom - top) * ty) * (high - low);
    }
  }
}

/** Rolling hills over the whole terrain: `amplitude` meters high, features about `scale` meters wide. */
export function generateHills(field: Heightfield, amplitude: number, scale: number, seed: number): void {
  const n = field.resolution;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const [x, z] = field.toLocal(col, row);
      const ridged = 1 - Math.abs(fractalNoise(x + 913, z - 271, scale * 1.7, seed + 5, 3) * 2 - 1);
      const value = fractalNoise(x, z, scale, seed, 5) * 0.75 + ridged * ridged * 0.25;
      field.heights[row * n + col] = value * amplitude;
    }
  }
}

// --- Painting -----------------------------------------------------------------------------------

/** The splat pixels a brush covers on a terrain of `size` meters. */
export function pixelRect(splats: SplatMaps, size: number, brush: Brush): GridRect | null {
  const res = splats.resolution;
  const toPixel = (value: number): number => (value / size + 0.5) * res - 0.5;
  const reach = (brush.radius / size) * res + 1;
  const px = toPixel(brush.x);
  const pz = toPixel(brush.z);
  const rect = {
    c0: Math.max(Math.floor(px - reach), 0),
    r0: Math.max(Math.floor(pz - reach), 0),
    c1: Math.min(Math.ceil(px + reach), res - 1),
    r1: Math.min(Math.ceil(pz + reach), res - 1),
  };
  return rect.c0 > rect.c1 || rect.r0 > rect.r1 ? null : rect;
}

/** Local position of the center of a splat pixel. */
export function pixelCenter(splats: SplatMaps, size: number, x: number, y: number): [number, number] {
  return [((x + 0.5) / splats.resolution - 0.5) * size, ((y + 0.5) / splats.resolution - 0.5) * size];
}

function readWeights(splats: SplatMaps, layers: number, pixel: number, out: Float32Array): void {
  for (let layer = 0; layer < layers; layer++) out[layer] = splats.data[Math.floor(layer / 3)]?.[pixel * 4 + (layer % 3)] ?? 0;
}

/** Writes weights that add up to 255 (the largest takes the rounding). */
function writeWeights(splats: SplatMaps, layers: number, pixel: number, weights: Float32Array): void {
  let total = 0;
  for (let layer = 0; layer < layers; layer++) total += Math.max(weights[layer] ?? 0, 0);
  if (total <= 0) {
    weights.fill(0);
    weights[0] = 255;
    total = 255;
  }
  let sum = 0;
  let largest = 0;
  for (let layer = 0; layer < layers; layer++) {
    const value = Math.floor((Math.max(weights[layer] ?? 0, 0) / total) * 255);
    weights[layer] = value;
    sum += value;
    if (value > (weights[largest] ?? 0)) largest = layer;
  }
  weights[largest] = (weights[largest] ?? 0) + 255 - sum;
  for (let layer = 0; layer < layers; layer++) {
    const map = splats.data[Math.floor(layer / 3)];
    if (map !== undefined) map[pixel * 4 + (layer % 3)] = weights[layer] ?? 0;
  }
}

/** Paints `layer` (of `layers`) with a brush for `dt` seconds. Returns the pixels that changed. */
export function paintLayer(splats: SplatMaps, size: number, layers: number, layer: number, brush: Brush, dt: number): GridRect | null {
  const rect = pixelRect(splats, size, brush);
  if (rect === null || layer < 0 || layer >= layers) return null;
  const weights = new Float32Array(layers);
  const rate = Math.min(brush.strength * dt * 5, 1);
  for (let y = rect.r0; y <= rect.r1; y++) {
    for (let x = rect.c0; x <= rect.c1; x++) {
      const [px, pz] = pixelCenter(splats, size, x, y);
      const amount = rate * brushWeight(Math.hypot(px - brush.x, pz - brush.z), brush.radius, brush.falloff);
      if (amount <= 0) continue;
      const pixel = y * splats.resolution + x;
      readWeights(splats, layers, pixel, weights);
      // Others lose a share (at least one step, so soft strokes finish); the layer takes the rest.
      let others = 0;
      for (let other = 0; other < layers; other++) {
        if (other === layer) continue;
        const value = weights[other] ?? 0;
        const next = value > 0 ? Math.min(Math.floor(value * (1 - amount)), value - 1) : 0;
        weights[other] = Math.max(next, 0);
        others += weights[other] ?? 0;
      }
      weights[layer] = 255 - others;
      writeWeights(splats, layers, pixel, weights);
    }
  }
  return rect;
}

/** Covers the whole terrain with one layer. */
export function fillLayer(splats: SplatMaps, layers: number, layer: number): void {
  const weights = new Float32Array(layers);
  for (let pixel = 0; pixel < splats.resolution * splats.resolution; pixel++) {
    weights.fill(0);
    weights[layer] = 255;
    writeWeights(splats, layers, pixel, weights);
  }
}

/** How much a value is inside a range, easing out over `margin` past each end. */
function within(value: number, low: number, high: number, margin: number): number {
  if (value >= low && value <= high) return 1;
  const outside = value < low ? low - value : value - high;
  return outside >= margin ? 0 : 1 - outside / margin;
}

const scratchNormal = new Vector3();

/** Slope (degrees) at a local point, from the nearest samples. */
function slopeOf(field: Heightfield, x: number, z: number): number {
  const [gx, gz] = field.toGrid(x, z);
  const col = Math.min(Math.max(Math.round(gx), 0), field.resolution - 1);
  const row = Math.min(Math.max(Math.round(gz), 0), field.resolution - 1);
  return (Math.acos(Math.min(field.gridNormal(col, row, scratchNormal).y, 1)) * 180) / Math.PI;
}

/**
 * The weights the layers' `auto` rules give a point: the first layer is the base; each layer
 * with a rule then covers what is inside its slope and height ranges (later layers on top).
 */
export function autoWeights(layers: readonly TerrainLayer[], slope: number, height: number, out: Float32Array): void {
  out.fill(0);
  out[0] = 1;
  layers.forEach((layer, index) => {
    if (layer.auto === undefined) return;
    const amount = within(slope, layer.auto.slope[0], layer.auto.slope[1], 4) * within(height, layer.auto.height[0], layer.auto.height[1], 2);
    if (amount <= 0) return;
    for (let other = 0; other < layers.length; other++) out[other] = (out[other] ?? 0) * (1 - amount);
    out[index] = (out[index] ?? 0) + amount;
  });
}

/**
 * Paints by the layers' `auto` rules (slope and height): inside a brush (for `dt` seconds), or
 * everywhere when `brush` is null. Returns the pixels that changed.
 */
export function autoPaint(field: Heightfield, splats: SplatMaps, layers: readonly TerrainLayer[], brush: Brush | null, dt = 1): GridRect | null {
  const count = layers.length;
  if (count === 0) return null;
  const rect = brush === null ? { c0: 0, r0: 0, c1: splats.resolution - 1, r1: splats.resolution - 1 } : pixelRect(splats, field.size, brush);
  if (rect === null) return null;
  const want = new Float32Array(count);
  const have = new Float32Array(count);
  const rate = brush === null ? 1 : Math.min(brush.strength * dt * 5, 1);
  for (let y = rect.r0; y <= rect.r1; y++) {
    for (let x = rect.c0; x <= rect.c1; x++) {
      const [px, pz] = pixelCenter(splats, field.size, x, y);
      const amount = brush === null ? 1 : rate * brushWeight(Math.hypot(px - brush.x, pz - brush.z), brush.radius, brush.falloff);
      if (amount <= 0) continue;
      autoWeights(layers, slopeOf(field, px, pz), field.heightAt(px, pz), want);
      const pixel = y * splats.resolution + x;
      readWeights(splats, count, pixel, have);
      for (let layer = 0; layer < count; layer++) {
        const from = have[layer] ?? 0;
        have[layer] = from + ((want[layer] ?? 0) * 255 - from) * amount;
      }
      writeWeights(splats, count, pixel, have);
    }
  }
  return rect;
}

/** Splat maps for `layers` layers: the same weights, with maps added or dropped as needed. */
export function splatsForLayers(splats: SplatMaps, layers: number): SplatMaps {
  const maps = Math.max(Math.ceil(layers / 3), 1);
  if (maps === splats.data.length) return splats;
  const data = Array.from({ length: maps }, (_, map) => {
    const pixels = splats.data[map]?.slice() ?? new Uint8Array(splats.resolution * splats.resolution * 4);
    if (splats.data[map] === undefined) for (let at = 3; at < pixels.length; at += 4) pixels[at] = 255;
    return pixels;
  });
  return new SplatMaps(splats.resolution, data);
}

/**
 * Splat maps with the layers in a new order: `order[i]` is the old index of the new layer `i`
 * (a missing old index, like -1, starts empty). Weights of dropped layers go to the first layer.
 */
export function reorderSplats(splats: SplatMaps, oldLayers: number, order: readonly number[]): SplatMaps {
  const layers = order.length;
  const maps = Math.max(Math.ceil(layers / 3), 1);
  const res = splats.resolution;
  const data = Array.from({ length: maps }, () => {
    const pixels = new Uint8Array(res * res * 4);
    for (let at = 3; at < pixels.length; at += 4) pixels[at] = 255;
    return pixels;
  });
  const result = new SplatMaps(res, data);
  const before = new Float32Array(Math.max(oldLayers, 1));
  const after = new Float32Array(Math.max(layers, 1));
  for (let pixel = 0; pixel < res * res; pixel++) {
    readWeights(splats, oldLayers, pixel, before);
    after.fill(0);
    let kept = 0;
    order.forEach((old, index) => {
      after[index] = old >= 0 && old < oldLayers ? (before[old] ?? 0) : 0;
      kept += after[index] ?? 0;
    });
    if (layers > 0) after[0] = (after[0] ?? 0) + Math.max(255 - kept, 0);
    if (layers > 0) writeWeights(result, layers, pixel, after);
  }
  return result;
}

/** The layer with the most weight at a local point. */
export function strongestLayer(splats: SplatMaps, size: number, layers: number, x: number, z: number): number {
  return splats.strongestAt(x, z, size, layers);
}

// --- Foliage ------------------------------------------------------------------------------------

/** Floats per instance in a scatter list: x, z, rotation, scale. */
const STRIDE = 4;

/** What the model brush needs to know about the terrain and a foliage type. */
export interface ScatterContext {
  readonly field: Heightfield;
  readonly splats: SplatMaps;
  /** Ids of the terrain layers, in order. */
  readonly layerIds: readonly string[];
  readonly type: FoliageType;
  readonly random: () => number;
}

/** Whether a type can grow at a local point (slope and layer rules). */
export function canGrow(context: ScatterContext, x: number, z: number): boolean {
  const { field, type } = context;
  const half = field.size / 2;
  if (Math.abs(x) > half || Math.abs(z) > half) return false;
  if (slopeOf(field, x, z) > type.maxSlope) return false;
  if (type.layers.length > 0) {
    const strongest = context.layerIds[strongestLayer(context.splats, field.size, context.layerIds.length, x, z)];
    if (strongest === undefined || !type.layers.includes(strongest)) return false;
  }
  return true;
}

/** A spatial hash of instances, to keep them `spacing` meters apart. */
class SpacingGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly cell: number;

  constructor(private readonly spacing: number) {
    this.cell = Math.max(spacing, 0.25);
  }

  private key(x: number, z: number): number {
    return Math.floor(x / this.cell + 100000) * 400000 + Math.floor(z / this.cell + 100000);
  }

  add(x: number, z: number): void {
    const key = this.key(x, z);
    let items = this.cells.get(key);
    if (items === undefined) this.cells.set(key, (items = []));
    items.push(x, z);
  }

  /** Whether a point is far enough from every point added. */
  free(x: number, z: number): boolean {
    if (this.spacing <= 0) return true;
    const limit = this.spacing * this.spacing;
    const cx = Math.floor(x / this.cell + 100000);
    const cz = Math.floor(z / this.cell + 100000);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const items = this.cells.get((cx + dx) * 400000 + cz + dz);
        if (items === undefined) continue;
        for (let at = 0; at < items.length; at += 2) {
          const ox = (items[at] ?? 0) - x;
          const oz = (items[at + 1] ?? 0) - z;
          if (ox * ox + oz * oz < limit) return false;
        }
      }
    }
    return true;
  }
}

function newInstance(context: ScatterContext, x: number, z: number, out: number[]): void {
  const { type, random } = context;
  out.push(x, z, type.randomRotation ? random() * Math.PI * 2 : 0, type.scale[0] + (type.scale[1] - type.scale[0]) * random());
}

function joined(list: Float32Array, added: readonly number[]): Float32Array {
  if (added.length === 0) return list;
  const result = new Float32Array(list.length + added.length);
  result.set(list);
  result.set(added, list.length);
  return result;
}

/**
 * Model brush: adds instances inside the brush, towards the type's `density` (instances per m²),
 * keeping `spacing` and the slope and layer rules. Returns the new list (the same one when
 * nothing was added).
 */
export function scatterAdd(list: Float32Array, context: ScatterContext, brush: Brush, dt: number): Float32Array {
  const { type, random } = context;
  const radius = brush.radius;
  const area = Math.PI * radius * radius;
  const grid = new SpacingGrid(type.spacing);
  let inside = 0;
  const reach = radius + type.spacing;
  for (let at = 0; at < list.length; at += STRIDE) {
    const dx = (list[at] ?? 0) - brush.x;
    const dz = (list[at + 1] ?? 0) - brush.z;
    const distance = Math.hypot(dx, dz);
    if (distance < reach) grid.add(list[at] ?? 0, list[at + 1] ?? 0);
    if (distance < radius) inside++;
  }
  const missing = type.density * area - inside;
  if (missing <= 0) return list;
  // A share of what is missing each second (a click adds a first share).
  const wanted = missing * Math.min(Math.max(brush.strength * Math.max(dt, 1 / 30) * 6, 0), 1);
  let count = Math.floor(wanted);
  if (random() < wanted - count) count++;
  const added: number[] = [];
  for (let attempt = 0; attempt < count * 4 && added.length < count * STRIDE; attempt++) {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * radius;
    const x = brush.x + Math.cos(angle) * distance;
    const z = brush.z + Math.sin(angle) * distance;
    if (random() > brushWeight(distance, radius, brush.falloff)) continue;
    if (!canGrow(context, x, z) || !grid.free(x, z)) continue;
    grid.add(x, z);
    newInstance(context, x, z, added);
  }
  return joined(list, added);
}

/** Adds one instance at a point (no rules but the terrain's edge). */
export function scatterOne(list: Float32Array, context: ScatterContext, x: number, z: number): Float32Array {
  const half = context.field.size / 2;
  if (Math.abs(x) > half || Math.abs(z) > half) return list;
  const added: number[] = [];
  newInstance(context, x, z, added);
  return joined(list, added);
}

/**
 * Removes instances inside the brush: each with a chance that grows with the strength, the
 * brush's weight there and `dt`. Returns the new list (the same one when nothing was removed).
 */
export function scatterErase(list: Float32Array, brush: Brush, dt: number, random: () => number): Float32Array {
  const keep: number[] = [];
  let removed = false;
  const rate = Math.min(brush.strength * Math.max(dt, 1 / 30) * 12, 1);
  for (let at = 0; at < list.length; at += STRIDE) {
    const x = list[at] ?? 0;
    const z = list[at + 1] ?? 0;
    const weight = brushWeight(Math.hypot(x - brush.x, z - brush.z), brush.radius, brush.falloff);
    if (weight > 0 && random() < rate * Math.max(weight, 0.25)) {
      removed = true;
      continue;
    }
    keep.push(x, z, list[at + 2] ?? 0, list[at + 3] ?? 1);
  }
  return removed ? new Float32Array(keep) : list;
}

/** A rectangle of the terrain, local meters. */
export interface Area {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/**
 * Fills the terrain (or `area` of it) with a type at its density, following its rules, and returns
 * the new instances. `limit` caps their number; `keep` are instances the new ones keep their
 * spacing from.
 */
export function scatterFill(context: ScatterContext, limit = 400000, area?: Area, keep?: Float32Array): Float32Array {
  const { field, type, random } = context;
  const half = field.size / 2;
  const x0 = Math.max(Math.min(area?.x0 ?? -half, area?.x1 ?? half), -half);
  const x1 = Math.min(Math.max(area?.x0 ?? -half, area?.x1 ?? half), half);
  const z0 = Math.max(Math.min(area?.z0 ?? -half, area?.z1 ?? half), -half);
  const z1 = Math.min(Math.max(area?.z0 ?? -half, area?.z1 ?? half), half);
  const width = x1 - x0;
  const depth = z1 - z0;
  const target = Math.min(type.density * width * depth, limit);
  if (target < 1 || width <= 0 || depth <= 0) return new Float32Array(0);
  // One candidate per cell of a jittered grid sized after the density.
  const cols = Math.ceil(Math.sqrt((target * width) / depth));
  const cell = width / cols;
  const rows = Math.ceil(depth / cell);
  const grid = new SpacingGrid(type.spacing);
  if (keep !== undefined) {
    for (let at = 0; at < keep.length; at += STRIDE) {
      const x = keep[at] ?? 0;
      const z = keep[at + 1] ?? 0;
      if (x > x0 - type.spacing && x < x1 + type.spacing && z > z0 - type.spacing && z < z1 + type.spacing) grid.add(x, z);
    }
  }
  const out: number[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = x0 + (col + random()) * cell;
      const z = z0 + (row + random()) * cell;
      if (z > z1 || !canGrow(context, x, z) || !grid.free(x, z)) continue;
      grid.add(x, z);
      newInstance(context, x, z, out);
    }
  }
  return new Float32Array(out);
}

/** Instances inside a circle (for the status bar). */
export function countInside(list: Float32Array, x: number, z: number, radius: number): number {
  let count = 0;
  for (let at = 0; at < list.length; at += STRIDE) if (Math.hypot((list[at] ?? 0) - x, (list[at + 1] ?? 0) - z) < radius) count++;
  return count;
}
