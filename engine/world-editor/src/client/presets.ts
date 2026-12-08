import type { FoliageType } from '@nox/formats';

/**
 * Settings for a foliage type guessed from its model's file name and size: grass and flowers are
 * dense, small and sway; trees are sparse, tall, with trunk colliders; rocks follow the slope.
 */
export function guessFoliage(name: string, size: { x: number; y: number; z: number }): Partial<FoliageType> {
  const lower = name.toLowerCase();
  if (/grass|flower|fern|weed|clover|tuft|reed|plant/.test(lower)) {
    return { density: 2.5, spacing: 0.3, scale: [0.7, 1.3], wind: 0.6, cullDistance: 80, castShadows: false, maxSlope: 40, alignToSlope: 0.6 };
  }
  if (/tree|oak|pine|birch|palm|fir|spruce|maple|willow|cedar/.test(lower)) {
    const trunk = Math.max(Math.min(size.x, size.z) * 0.06, 0.15);
    return { density: 0.01, spacing: Math.max(Math.max(size.x, size.z) * 0.7, 2), scale: [0.8, 1.25], wind: 0.12, cullDistance: 500, maxSlope: 30, collision: 'trunk', trunkRadius: Math.round(trunk * 100) / 100, sink: 0.1 };
  }
  if (/bush|shrub|hedge/.test(lower)) {
    return { density: 0.06, spacing: Math.max(Math.max(size.x, size.z) * 0.8, 1), scale: [0.7, 1.3], wind: 0.25, cullDistance: 180, maxSlope: 35 };
  }
  if (/rock|stone|boulder|pebble/.test(lower)) {
    const big = Math.max(size.x, size.z) > 1.5;
    return {
      density: big ? 0.004 : 0.03,
      spacing: Math.max(Math.max(size.x, size.z), 0.5),
      scale: [0.6, 1.6],
      alignToSlope: 0.8,
      maxSlope: 60,
      sink: Math.round(size.y * 0.2 * 100) / 100,
      cullDistance: big ? 600 : 150,
      collision: big ? 'trunk' : 'none',
      trunkRadius: Math.round(Math.max(Math.min(size.x, size.z) * 0.4, 0.1) * 100) / 100,
    };
  }
  return {};
}
