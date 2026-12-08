import { parseFormat, type FoliageType, type TerrainLayer } from '@nox/formats';
import { describe, expect, it } from 'vitest';
import { Heightfield } from '@nox/framework';
import { SplatMaps } from '@nox/framework/internal';
import {
  autoPaint,
  brushWeight,
  canGrow,
  fillLayer,
  paintLayer,
  randomGenerator,
  reorderSplats,
  resampleHeights,
  scatterAdd,
  scatterErase,
  scatterFill,
  sculpt,
  splatsForLayers,
  type Brush,
  type ScatterContext,
} from './brush';

const brush = (x: number, z: number, radius: number, strength = 1): Brush => ({ x, z, radius, strength, falloff: 0.5 });

function foliage(values: Partial<FoliageType>): FoliageType {
  const result = parseFormat('world', { format: 'nox.world', version: 1, name: 'test', terrain: { layers: [{ id: 'grass', name: 'Grass' }, { id: 'rock', name: 'Rock' }] }, foliage: [{ id: 'tree', name: 'Tree', model: 'tree.glb', ...values }] });
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  const type = result.value.foliage[0];
  if (type === undefined) throw new Error('no type');
  return type;
}

function layer(id: string, auto?: TerrainLayer['auto']): TerrainLayer {
  return { id, name: id, color: '#ffffff', normalScale: 1, roughness: 0.9, size: 4, ...(auto === undefined ? {} : { auto }) };
}

describe('sculpt brushes', () => {
  it('eases from the center to the edge', () => {
    expect(brushWeight(0, 10, 0.5)).toBe(1);
    expect(brushWeight(5, 10, 0.5)).toBe(1);
    expect(brushWeight(7.5, 10, 0.5)).toBeCloseTo(0.5);
    expect(brushWeight(10, 10, 0.5)).toBe(0);
  });

  it('raises, lowers and flattens under the brush only', () => {
    const field = new Heightfield(64, 65);
    const rect = sculpt(field, brush(0, 0, 8), 'raise', 0.5);
    expect(rect).not.toBeNull();
    const top = field.heightAt(0, 0);
    expect(top).toBeGreaterThan(0.5);
    expect(field.heightAt(20, 20)).toBe(0);
    sculpt(field, brush(0, 0, 8), 'lower', 0.25);
    expect(field.heightAt(0, 0)).toBeCloseTo(top / 2, 4);
    for (let i = 0; i < 30; i++) sculpt(field, brush(0, 0, 12), 'flatten', 0.1, { target: 0 });
    expect(Math.abs(field.heightAt(0, 0))).toBeLessThan(0.05);
  });

  it('smooths spikes and erodes cliffs', () => {
    const field = new Heightfield(32, 33);
    field.heights[16 * 33 + 16] = 10;
    sculpt(field, brush(0, 0, 4), 'smooth', 1);
    expect(field.heights[16 * 33 + 16]).toBeLessThan(2);
    const cliff = new Heightfield(32, 33);
    for (let row = 0; row < 33; row++) for (let col = 17; col < 33; col++) cliff.heights[row * 33 + col] = 20;
    const before = cliff.heights.reduce((sum, value) => sum + value, 0);
    for (let i = 0; i < 20; i++) sculpt(cliff, brush(0, 0, 6), 'erode', 0.1);
    expect(cliff.heights[16 * 33 + 16]).toBeGreaterThan(0);
    expect(cliff.heights[16 * 33 + 17]).toBeLessThan(20);
    // Erosion moves material; it does not make or lose any.
    expect(cliff.heights.reduce((sum, value) => sum + value, 0)).toBeCloseTo(before, 1);
  });

  it('resamples heights to another resolution', () => {
    const field = new Heightfield(10, 3, new Float32Array([0, 1, 2, 0, 1, 2, 0, 1, 2]));
    const finer = resampleHeights(field, 5);
    expect([...finer.heights.slice(0, 5)]).toEqual([0, 0.5, 1, 1.5, 2]);
  });
});

describe('painting', () => {
  it('keeps the weights adding up to 255', () => {
    const splats = SplatMaps.blank(32, 4);
    expect(splats.data.length).toBe(2);
    for (let i = 0; i < 20; i++) paintLayer(splats, 32, 4, 3, brush(0, 0, 6), 0.1);
    const at = 16 * 32 + 16;
    expect(splats.weight(3, 16, 16)).toBe(255);
    expect(splats.weight(0, 16, 16)).toBe(0);
    // Halfway paint: still 255 in total.
    paintLayer(splats, 32, 4, 1, { ...brush(0, 0, 6), strength: 0.05 }, 0.1);
    const total = [0, 1, 2, 3].reduce((sum, layer) => sum + splats.weight(layer, 16, 16), 0);
    expect(total).toBe(255);
    expect(splats.data[1]?.[at * 4]).toBe(splats.weight(3, 16, 16));
    expect(splats.weight(0, 0, 0)).toBe(255);
  });

  it('paints by slope and height rules', () => {
    const field = new Heightfield(64, 65);
    // A steep wall along x > 10.
    for (let row = 0; row < 65; row++) for (let col = 0; col < 65; col++) field.heights[row * 65 + col] = col > 42 ? (col - 42) * 3 : 0;
    const splats = SplatMaps.blank(64, 2);
    autoPaint(field, splats, [layer('grass'), layer('rock', { slope: [40, 90], height: [-100, 1000] })], null);
    expect(splats.strongestAt(-20, 0, 64, 2)).toBe(0);
    expect(splats.strongestAt(25, 0, 64, 2)).toBe(1);
  });

  it('adds, removes and reorders layers', () => {
    const splats = SplatMaps.blank(8, 2);
    fillLayer(splats, 2, 1);
    const more = splatsForLayers(splats, 4);
    expect(more.data.length).toBe(2);
    expect(more.weight(1, 3, 3)).toBe(255);
    // Drop layer 1: its weight goes to the first layer.
    const fewer = reorderSplats(more, 4, [0, 2, 3]);
    expect(fewer.weight(0, 3, 3)).toBe(255);
    const swapped = reorderSplats(splats, 2, [1, 0]);
    expect(swapped.weight(0, 3, 3)).toBe(255);
  });
});

describe('model brush', () => {
  const context = (type: FoliageType, field = new Heightfield(100, 65)): ScatterContext => ({
    field,
    splats: SplatMaps.blank(64, 2),
    layerIds: ['grass', 'rock'],
    type,
    random: randomGenerator(7),
  });

  it('fills a brush up to the density, keeping the spacing', () => {
    const type = foliage({ density: 0.5, spacing: 0.8 });
    const scatter = context(type);
    let list: Float32Array = new Float32Array(0);
    for (let i = 0; i < 60; i++) list = scatterAdd(list, scatter, brush(0, 0, 5), 1 / 30);
    const count = list.length / 4;
    expect(count).toBeGreaterThan(20);
    expect(count).toBeLessThanOrEqual(Math.ceil(0.5 * Math.PI * 25) + 2);
    for (let a = 0; a < list.length; a += 4) {
      for (let b = a + 4; b < list.length; b += 4) {
        expect(Math.hypot((list[a] ?? 0) - (list[b] ?? 0), (list[a + 1] ?? 0) - (list[b + 1] ?? 0))).toBeGreaterThanOrEqual(0.8);
      }
    }
    const fewer = scatterErase(list, brush(0, 0, 10), 1, randomGenerator(3));
    expect(fewer.length).toBe(0);
  });

  it('follows the slope and layer rules', () => {
    const field = new Heightfield(100, 65);
    for (let row = 0; row < 65; row++) for (let col = 0; col < 65; col++) field.heights[row * 65 + col] = col > 32 ? (col - 32) * 3 : 0;
    const steep = context(foliage({ maxSlope: 30 }), field);
    expect(canGrow(steep, -20, 0)).toBe(true);
    expect(canGrow(steep, 20, 0)).toBe(false);
    const onRock = context(foliage({ layers: ['rock'] }));
    expect(canGrow(onRock, 0, 0)).toBe(false);
    fillLayer(onRock.splats, 2, 1);
    expect(canGrow(onRock, 0, 0)).toBe(true);
    const filled = scatterFill(context(foliage({ density: 0.05, spacing: 1 })));
    // Half of the sloping field is too steep.
    const half = scatterFill(context(foliage({ density: 0.05, spacing: 1 }), field));
    expect(half.length / 4).toBeLessThan(300);
    expect(filled.length / 4).toBeGreaterThan(300);
    expect(filled.length / 4).toBeLessThanOrEqual(560);
  });
});
