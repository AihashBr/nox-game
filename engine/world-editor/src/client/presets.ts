import type { Atmosphere, Clouds, FoliageType, Water } from '@nox/formats';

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

/** Ready-made water looks (merged over the world's water; level and `enabled` are kept). */
export const WATER_PRESETS: Readonly<Record<string, Partial<Water>>> = {
  'calm lake': { style: 'realistic', color: '#2f6f73', deepColor: '#0f2c33', opacity: 0.35, clarity: 2.5, waves: 0.6, waveHeight: 0.06, waveLength: 5, choppiness: 0.2, speed: 0.7, foam: 0.25, caustics: 0.4 },
  sea: { style: 'realistic', color: '#2a7f96', deepColor: '#082a44', opacity: 0.3, clarity: 4, waves: 1, waveHeight: 0.8, waveLength: 20, choppiness: 0.6, speed: 1, foam: 0.6, caustics: 0.35 },
  storm: { style: 'realistic', color: '#3d5a63', deepColor: '#0b1a22', opacity: 0.6, clarity: 1.5, waves: 1.6, waveHeight: 2.4, waveLength: 34, choppiness: 0.95, speed: 1.3, foam: 0.9, caustics: 0.1, specular: 0.5 },
  tropical: { style: 'realistic', color: '#3fd0c8', deepColor: '#0a5a8a', opacity: 0.15, clarity: 7, waves: 0.8, waveHeight: 0.25, waveLength: 10, choppiness: 0.4, speed: 0.9, foam: 0.5, caustics: 0.8 },
  swamp: { style: 'realistic', color: '#4a5a2a', deepColor: '#1c2410', opacity: 0.8, clarity: 0.6, waves: 0.3, waveHeight: 0.02, waveLength: 4, choppiness: 0, speed: 0.4, foam: 0.1, caustics: 0, reflections: 0.7 },
  cartoon: { style: 'stylized', color: '#45d2e0', deepColor: '#1f5fb0', foamColor: '#ffffff', opacity: 0.2, clarity: 3, waves: 0.8, waveHeight: 0.2, waveLength: 9, choppiness: 0.4, foam: 0.8, caustics: 0.5, bands: 4 },
};

/** Ready-made skies: atmosphere and clouds (merged over the world's; the time of day is kept). */
export const SKY_PRESETS: Readonly<Record<string, { atmosphere: Partial<Atmosphere>; clouds: Partial<Clouds> }>> = {
  clear: {
    atmosphere: { style: 'realistic', turbidity: 2.2, saturation: 1, fog: 0.0008 },
    clouds: { enabled: true, style: 'realistic', coverage: 0.15, density: 0.5, thickness: 900, anvil: 0, cirrus: 0.35, absorption: 1, shadows: 0.4 },
  },
  'fair weather': {
    atmosphere: { style: 'realistic', turbidity: 3, saturation: 1, fog: 0.0012 },
    clouds: { enabled: true, style: 'realistic', coverage: 0.45, density: 0.6, base: 1200, thickness: 1400, detail: 0.35, anvil: 0, cirrus: 0.25, absorption: 1, silverLining: 0.6, shadows: 0.6 },
  },
  'towering cumulus': {
    atmosphere: { style: 'realistic', turbidity: 4, saturation: 1.05, fog: 0.0012 },
    clouds: { enabled: true, style: 'realistic', coverage: 0.5, density: 0.8, base: 1100, thickness: 3200, detail: 0.45, anvil: 0.2, cirrus: 0.2, absorption: 1.2, silverLining: 0.7, shadows: 0.7 },
  },
  overcast: {
    atmosphere: { style: 'realistic', turbidity: 6, saturation: 0.75, fog: 0.002 },
    clouds: { enabled: true, style: 'realistic', coverage: 0.85, density: 0.9, base: 900, thickness: 1600, detail: 0.3, anvil: 0, cirrus: 0, absorption: 1.4, silverLining: 0.3, shadows: 0.8 },
  },
  storm: {
    atmosphere: { style: 'realistic', turbidity: 8, saturation: 0.65, fog: 0.003, sunIntensity: 0.7 },
    clouds: { enabled: true, style: 'realistic', coverage: 0.75, density: 1.3, base: 800, thickness: 4500, detail: 0.5, anvil: 0.7, cirrus: 0, absorption: 2, silverLining: 0.4, shadows: 0.9, windSpeed: 30 },
  },
  cartoon: {
    atmosphere: { style: 'stylized', bands: 6, saturation: 1.2, turbidity: 2.5, fog: 0.001 },
    clouds: { enabled: true, style: 'stylized', coverage: 0.5, density: 0.8, thickness: 1500, detail: 0.2, bands: 3, cirrus: 0.15, shadowColor: '#8a9bc8', silverLining: 0.7 },
  },
};
