import RAPIER from '@dimforge/rapier3d-compat';
import { describe, expect, it } from 'vitest';
import { decodeScatter, encodeScatter } from './foliage';
import { formatHour, sunDirection } from './sky';
import { decodeHeights, encodeHeights, Heightfield } from './terrain';

/** A 5 × 5 field of 8 m sloping up towards +X, with a bump. */
function slope(): Heightfield {
  const field = new Heightfield(8, 5);
  for (let row = 0; row < 5; row++) for (let col = 0; col < 5; col++) field.heights[row * 5 + col] = col * 0.5;
  field.heights[2 * 5 + 3] = 4;
  return field;
}

describe('Heightfield', () => {
  it('interpolates heights along the mesh triangles', () => {
    const field = slope();
    expect(field.heightAt(-4, -4)).toBe(0);
    expect(field.heightAt(4, 4)).toBe(2);
    expect(field.heightAt(-3, -4)).toBeCloseTo(0.25);
    // Outside the terrain: the nearest edge.
    expect(field.heightAt(-10, 0)).toBe(0);
    // The bump at column 3, row 2 (local x = 2, z = 0).
    expect(field.heightAt(2, 0)).toBe(4);
    expect(field.heightAt(1, 0)).toBeCloseTo(2.5);
  });

  it('gives slopes and normals', () => {
    const field = new Heightfield(8, 5);
    expect(field.slopeAt(0, 0)).toBeCloseTo(0);
    expect(field.normalAt(0, 0).y).toBeCloseTo(1);
    const tilted = slope();
    expect(tilted.slopeAt(-3, -3)).toBeCloseTo((Math.atan(0.25) * 180) / Math.PI);
    expect(tilted.normalAt(-3, -3).x).toBeLessThan(0);
  });

  it("matches Rapier's heightfield collider", async () => {
    await RAPIER.init();
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const field = slope();
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    world.createCollider(RAPIER.ColliderDesc.heightfield(4, 4, field.toRapier(), { x: 8, y: 1, z: 8 }), body);
    world.step();
    for (const [x, z] of [[-3.5, -3.5], [2, 0], [1.2, 0.4], [3, -2.5], [-1, 3]] as const) {
      const hit = world.castRay(new RAPIER.Ray({ x, y: 50, z }, { x: 0, y: -1, z: 0 }), 100, true);
      expect(hit).not.toBeNull();
      expect(50 - (hit?.toi ?? 0)).toBeCloseTo(field.heightAt(x, z), 1);
    }
    world.free();
  });
});

describe('heightmaps', () => {
  it('round-trips heights through 16-bit files', () => {
    const heights = new Float32Array([-2, 0, 3.5, 10]);
    const { bytes, range } = encodeHeights(heights);
    expect(range).toEqual([-2, 10]);
    const back = decodeHeights(bytes.buffer, 2, range);
    back.forEach((value, index) => expect(value).toBeCloseTo(heights[index] ?? 0, 3));
    expect(() => decodeHeights(bytes.buffer, 3, range)).toThrow(/needs 18/);
  });
});

describe('scatter files', () => {
  it('splits records by foliage type', () => {
    const lists = [new Float32Array([1, 2, 0.5, 1.1]), new Float32Array(0), new Float32Array([3, 4, 1, 0.9, 5, 6, 2, 1])];
    const bytes = encodeScatter(lists);
    expect(bytes.byteLength).toBe(48);
    const back = decodeScatter(bytes.buffer, [1, 0, 2]);
    expect([...(back[2] ?? [])]).toEqual([3, 4, 1, expect.closeTo(0.9, 5), 5, 6, 2, 1]);
    expect(() => decodeScatter(bytes.buffer, [5, 0, 0])).toThrow(/need 80/);
  });
});

describe('sun path', () => {
  const time = { latitude: 35, month: 6, north: 0 };
  it('rises in the east, peaks south at noon and sets in the west', () => {
    const morning = sunDirection(7, time);
    const noon = sunDirection(12, time);
    const evening = sunDirection(17, time);
    const midnight = sunDirection(0, time);
    expect(morning.x).toBeGreaterThan(0);
    expect(evening.x).toBeLessThan(0);
    expect(noon.y).toBeGreaterThan(0.9);
    expect(noon.z).toBeGreaterThan(0);
    expect(midnight.y).toBeLessThan(0);
  });

  it('formats hours', () => {
    expect(formatHour(14.5)).toBe('14:30');
    expect(formatHour(24)).toBe('00:00');
    expect(formatHour(-1)).toBe('23:00');
  });
});
