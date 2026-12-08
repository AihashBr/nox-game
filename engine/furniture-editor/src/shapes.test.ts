import { describe, expect, it } from 'vitest';
import type { ColliderShapeData } from '@nox/formats';
import { colliderFromBox, fitToBounds, makeZone, normalizeCollider, suggestedZone, uniqueId } from './shapes';

describe('furniture shapes', () => {
  it('fits an item to its model bounds', () => {
    const fit = fitToBounds([-0.2, 0.1, 0.3], [0.8, 1.1, 0.7], [0, 0, 0]);
    expect(fit.footprint).toEqual([1, 0.4]);
    expect(fit.height).toBe(1);
    expect(fit.modelOffset).toEqual([-0.3, -0.1, -0.5]);
  });

  it('keeps round colliders round', () => {
    const cylinder = colliderFromBox('cylinder', [-0.5, 0, -0.3], [0.5, 0.8, 0.3]);
    expect(cylinder.size).toEqual([1, 0.8, 1]);
    const sphere: ColliderShapeData = { shape: 'sphere', position: [0, 0, 0], size: [0.4, 0.9, 0.2], rotation: 0 };
    normalizeCollider(sphere);
    expect(sphere.size).toEqual([0.4, 0.4, 0.4]);
  });

  it('makes zones from presets with unique ids', () => {
    const item = { footprint: [0.5, 0.5] as [number, number], height: 0.9, interactions: [] as ReturnType<typeof makeZone>[] };
    const seat = makeZone('seat', item);
    item.interactions.push(seat);
    const again = makeZone('seat', item);
    expect(seat.id).toBe('sit');
    expect(again.id).toBe('sit-2');
    expect(seat.anchor?.position[1]).toBe(0.45);
    expect(seat.position[2]).toBeGreaterThan(0.25);
    expect(makeZone('around', item).shape).toBe('round');
    expect(suggestedZone('storage', 'bookshelf')?.action).toBe('read');
    expect(uniqueId('a', ['a', 'a-2'])).toBe('a-3');
  });
});
