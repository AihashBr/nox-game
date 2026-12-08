/**
 * Builds the demo content of the world editor in `src/game/worlds/` (original art, CC BY 4.0):
 *
 * - a 600 m valley: a flat meadow in the middle (where the car, the crates and the house are),
 *   rolling hills, a lake and mountains around the edges (`demo-world.r16`);
 * - four tileable PBR texture layers drawn from code (grass, dirt, rock with a packed ORM map,
 *   sand), painted by slope and height, with a dirt track (`demo-world-splat-*.png`);
 * - low-poly foliage models (oak, pine, bush, grass tuft, flowers, rock) scattered over the
 *   valley (`demo-world.scatter.bin`);
 * - `demo-world.world.json`: terrain, foliage, water, atmosphere, clouds and the day cycle.
 *
 * Run from the repository root: `npm run make-world -w @nox/game-car-demo`.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { parseFormat, stringifyJson, type FoliageType } from '@nox/formats';
import {
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  ConeGeometry,
  DoubleSide,
  type Object3D,
} from 'three';
import { hash, mix, noiseFor, pngRgba, shade, writeModel, writeSurface, type RGB, type Surface } from './art';

const folder = new URL('../src/game/worlds/', import.meta.url);
const NAME = 'demo-world';
const TEXTURE = 512;
const SIZE = 600;
const RESOLUTION = 257;
const SPLAT = 512;
const WATER_LEVEL = -1;

let seed = 12345;
/** Deterministic random numbers, so the demo is the same on every run. */
function random(): number {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
}

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
};

// --- Terrain shape -------------------------------------------------------------------------------

/** Smooth value noise over the plane (not tiling), about one bump per `scale` meters. */
function valueNoise(x: number, z: number, scale: number, salt: number): number {
  const fx = x / scale;
  const fz = z / scale;
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const tx = fx - x0;
  const tz = fz - z0;
  const sx = tx * tx * (3 - 2 * tx);
  const sz = tz * tz * (3 - 2 * tz);
  const at = (i: number, j: number): number => hash(i + 1000, j + 1000, salt);
  const a = at(x0, z0) + (at(x0 + 1, z0) - at(x0, z0)) * sx;
  const b = at(x0, z0 + 1) + (at(x0 + 1, z0 + 1) - at(x0, z0 + 1)) * sx;
  return a + (b - a) * sz;
}

function fbm(x: number, z: number, scale: number, salt: number, octaves = 4): number {
  let total = 0;
  let amplitude = 0.5;
  let weight = 0;
  let s = scale;
  for (let o = 0; o < octaves; o++) {
    total += valueNoise(x, z, s, salt + o) * amplitude;
    weight += amplitude;
    amplitude *= 0.5;
    s /= 2;
  }
  return total / weight;
}

const LAKE = { x: 125, z: 105, radius: 62 };
/** The dirt track: from the meadow up into the northern hills. */
const TRACK: [number, number][] = [[-6, -30], [4, -70], [32, -110], [26, -160], [-18, -200], [-60, -228]];

function distanceToTrack(x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < TRACK.length - 1; i++) {
    const [ax, az] = TRACK[i] ?? [0, 0];
    const [bx, bz] = TRACK[i + 1] ?? [0, 0];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0), 1);
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

function terrainHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const hills = 1.5 + fbm(x, z, 110, 7, 5) * 26 + (fbm(x, z, 40, 19, 3) - 0.5) * 6;
  const edge = Math.max(Math.abs(x), Math.abs(z));
  const ridges = 1 - Math.abs(fbm(x, z, 90, 31, 4) * 2 - 1);
  const mountains = smoothstep(170, 295, edge) * (35 + ridges * 55);
  const meadow = smoothstep(58, 120, r);
  let height = meadow * (hills + mountains);
  // The track is cut into the hills a little.
  height -= (1 - smoothstep(2, 7, distanceToTrack(x, z))) * meadow * 0.8;
  // The lake.
  const lake = Math.hypot(x - LAKE.x, z - LAKE.z);
  const bowl = 1 - smoothstep(LAKE.radius * 0.35, LAKE.radius, lake);
  height = height * (1 - bowl) + (WATER_LEVEL - 6) * bowl + (fbm(x, z, 12, 41, 2) - 0.5) * 1.5 * bowl;
  return height;
}

// --- Terrain textures (512 px, tileable) ----------------------------------------------------------------

const { noise, fbm: tfbm } = noiseFor(TEXTURE);

const grass: Surface = {
  bump: 3,
  height: (x, y) => tfbm(x, y, 64, 1, 3) * 0.4 + noise(x, y, 256, 2) * 0.25,
  color(x, y, height) {
    const base = mix([0.2, 0.33, 0.1], [0.33, 0.45, 0.14], tfbm(x, y, 8, 3, 4));
    const dry = mix(base, [0.45, 0.43, 0.2], Math.max(tfbm(x, y, 4, 4, 3) - 0.55, 0) * 1.6);
    return shade(dry, 0.75 + height * 0.6);
  },
  roughness: (x, y) => 0.9 + noise(x, y, 64, 5) * 0.08,
};

const dirt: Surface = {
  bump: 5,
  height(x, y) {
    // Pebbles: round bumps on a few cells.
    const cells = 24;
    const cx = (x / TEXTURE) * cells;
    const cy = (y / TEXTURE) * cells;
    let pebble = 0;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const gx = Math.floor(cx) + i;
        const gy = Math.floor(cy) + j;
        const wx = ((gx % cells) + cells) % cells;
        const wy = ((gy % cells) + cells) % cells;
        if (hash(wx, wy, 61) > 0.22) continue;
        const px = gx + hash(wx, wy, 62);
        const py = gy + hash(wx, wy, 63);
        const radius = 0.12 + hash(wx, wy, 64) * 0.16;
        const d = Math.hypot(cx - px, cy - py) / radius;
        if (d < 1) pebble = Math.max(pebble, Math.sqrt(1 - d * d));
      }
    }
    return tfbm(x, y, 16, 65, 4) * 0.35 + pebble * 0.45;
  },
  color(x, y, height) {
    const soil = mix([0.33, 0.24, 0.16], [0.45, 0.35, 0.24], tfbm(x, y, 8, 66, 4));
    const stone = mix([0.42, 0.38, 0.33], [0.52, 0.48, 0.42], noise(x, y, 64, 67));
    return height > 0.42 ? shade(stone, 0.8 + height * 0.3) : shade(soil, 0.85 + height * 0.4);
  },
  roughness: (_x, _y, height) => (height > 0.42 ? 0.7 : 0.95),
};

const rock: Surface = {
  bump: 9,
  height(x, y) {
    // Layers of rock broken by cracks.
    const strata = Math.sin((y / TEXTURE) * Math.PI * 2 * 6 + tfbm(x, y, 4, 71, 3) * 6) * 0.5 + 0.5;
    const cells = 7;
    const cx = (x / TEXTURE) * cells;
    const cy = (y / TEXTURE) * cells;
    let first = 9;
    let second = 9;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const gx = Math.floor(cx) + i;
        const gy = Math.floor(cy) + j;
        const wx = ((gx % cells) + cells) % cells;
        const wy = ((gy % cells) + cells) % cells;
        const d = Math.hypot(cx - gx - hash(wx, wy, 72), cy - gy - hash(wx, wy, 73));
        if (d < first) {
          second = first;
          first = d;
        } else if (d < second) second = d;
      }
    }
    const crack = smoothstep(0, 0.08, second - first);
    return (strata * 0.25 + tfbm(x, y, 16, 74, 4) * 0.5) * crack;
  },
  color(x, y, height) {
    const base = mix([0.38, 0.37, 0.35], [0.56, 0.54, 0.5], tfbm(x, y, 8, 75, 4));
    const warm = mix(base, [0.5, 0.42, 0.33], Math.max(noise(x, y, 4, 76) - 0.5, 0));
    return shade(warm, 0.6 + height * 0.6);
  },
  roughness: (_x, _y, height) => 0.75 + (1 - height) * 0.2,
};

const sand: Surface = {
  bump: 2,
  height: (x, y) => (Math.sin((x / TEXTURE) * Math.PI * 2 * 10 + tfbm(x, y, 8, 81, 3) * 8) * 0.5 + 0.5) * 0.3 + noise(x, y, 256, 82) * 0.2,
  color: (x, y, height) => shade(mix([0.74, 0.66, 0.5], [0.83, 0.76, 0.6], tfbm(x, y, 16, 83, 3)), 0.88 + height * 0.3),
  roughness: () => 0.88,
};

// --- Splat maps ------------------------------------------------------------------------------------------

type Weights = [number, number, number, number];

/** Layer weights (grass, dirt, rock, sand) at a point. */
function weightsAt(x: number, z: number, height: (x: number, z: number) => number): Weights {
  const step = SIZE / (RESOLUTION - 1);
  const dx = (height(x + step, z) - height(x - step, z)) / (2 * step);
  const dz = (height(x, z + step) - height(x, z - step)) / (2 * step);
  const slope = (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI;
  const h = height(x, z);
  const rockiness = smoothstep(26, 36, slope + (fbm(x, z, 9, 91, 2) - 0.5) * 10) + smoothstep(45, 70, h) * 0.6;
  const shore = (1 - smoothstep(WATER_LEVEL + 0.6, WATER_LEVEL + 2.2, h + (fbm(x, z, 6, 92, 2) - 0.5) * 1.2)) * (1 - smoothstep(LAKE.radius, LAKE.radius + 25, Math.hypot(x - LAKE.x, z - LAKE.z)));
  const track = 1 - smoothstep(1.6, 3.4, distanceToTrack(x, z) + (fbm(x, z, 3, 93, 2) - 0.5) * 1.6);
  const patches = smoothstep(0.66, 0.78, fbm(x, z, 22, 94, 3)) * 0.7 * smoothstep(30, 60, Math.hypot(x, z));
  const rockW = Math.min(rockiness, 1);
  const sandW = shore * (1 - rockW);
  const dirtW = Math.max(track, patches) * (1 - rockW) * (1 - sandW);
  const grassW = Math.max(1 - rockW - sandW - dirtW, 0);
  return [grassW, dirtW, rockW, sandW];
}

// --- Foliage models ----------------------------------------------------------------------------------------

function flat(color: string, roughness = 0.85): MeshStandardMaterial {
  return new MeshStandardMaterial({ color, roughness, flatShading: true });
}

/** An icosahedron with its vertices pushed in and out (blobs of leaves, rocks). */
function lumpy(radius: number, detail: number, amount: number, salt: number): BufferGeometry {
  const geometry = new IcosahedronGeometry(radius, detail);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    // Same displacement for vertices at the same place, so the surface stays closed.
    const k = 1 + (hash(Math.round(x * 100), Math.round(y * 100) + Math.round(z * 37), salt) - 0.5) * amount;
    position.setXYZ(i, x * k, y * k, z * k);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function mesh(geometry: BufferGeometry, material: MeshStandardMaterial, x: number, y: number, z: number, parent: Object3D, scale: [number, number, number] = [1, 1, 1]): Mesh {
  const result = new Mesh(geometry, material);
  result.position.set(x, y, z);
  result.scale.set(...scale);
  parent.add(result);
  return result;
}

function oak(): Group {
  const root = new Group();
  const bark = flat('#5a4130', 0.95);
  mesh(new CylinderGeometry(0.22, 0.34, 3.2, 7), bark, 0, 1.6, 0, root);
  mesh(new CylinderGeometry(0.08, 0.14, 1.8, 5), bark, 0.55, 3.3, 0.1, root).rotation.set(0.2, 0, -0.7);
  mesh(new CylinderGeometry(0.08, 0.14, 1.6, 5), bark, -0.5, 3.2, -0.2, root).rotation.set(-0.2, 0, 0.75);
  const leaves = [flat('#3f6b2a'), flat('#4c7a30'), flat('#36602a')];
  const blobs: [number, number, number, number][] = [[0, 5.1, 0, 2.1], [1.3, 4.5, 0.4, 1.5], [-1.2, 4.6, -0.5, 1.6], [0.3, 4.4, -1.3, 1.4], [-0.4, 4.3, 1.3, 1.4], [0.2, 6.1, 0.2, 1.3]];
  blobs.forEach(([x, y, z, r], index) => mesh(lumpy(r, 1, 0.35, 100 + index), leaves[index % 3] ?? flat('#3f6b2a'), x, y, z, root, [1, 0.85, 1]));
  return root;
}

function pine(): Group {
  const root = new Group();
  mesh(new CylinderGeometry(0.15, 0.28, 2.2, 6), flat('#4d3626', 0.95), 0, 1.1, 0, root);
  const needles = [flat('#24452b'), flat('#2c5232'), flat('#305a36')];
  const tiers: [number, number, number][] = [[2.0, 2.2, 3.0], [1.65, 3.6, 2.6], [1.25, 5.0, 2.3], [0.8, 6.3, 2.0]];
  tiers.forEach(([radius, y, height], index) => mesh(new ConeGeometry(radius, height, 8), needles[index % 3] ?? flat('#24452b'), 0, y + height / 2 - 0.4, 0, root));
  return root;
}

function bush(): Group {
  const root = new Group();
  const leaves = [flat('#456f2e'), flat('#3a6328')];
  mesh(lumpy(0.75, 1, 0.4, 201), leaves[0] ?? flat('#456f2e'), 0, 0.55, 0, root, [1.2, 0.8, 1.1]);
  mesh(lumpy(0.55, 1, 0.4, 202), leaves[1] ?? flat('#3a6328'), 0.55, 0.45, 0.25, root);
  mesh(lumpy(0.5, 1, 0.4, 203), leaves[0] ?? flat('#456f2e'), -0.45, 0.4, -0.3, root);
  return root;
}

function rockModel(): Group {
  const root = new Group();
  mesh(lumpy(0.9, 1, 0.55, 301), flat('#7b7770', 0.9), 0, 0.35, 0, root, [1.3, 0.75, 1]);
  mesh(lumpy(0.45, 1, 0.5, 302), flat('#6e6a64', 0.9), 0.9, 0.15, 0.4, root);
  return root;
}

/** Thin tapered blades with a darker base (vertex colors), both sides visible. */
function grassTuft(): Group {
  const positions: number[] = [];
  const colors: number[] = [];
  const blades = 22;
  for (let i = 0; i < blades; i++) {
    const angle = random() * Math.PI * 2;
    const spread = random() * 0.2;
    const bx = Math.cos(angle) * spread;
    const bz = Math.sin(angle) * spread;
    const height = 0.18 + random() * 0.24;
    const lean = 0.05 + random() * 0.1;
    const width = 0.018 + random() * 0.012;
    const facing = random() * Math.PI;
    const wx = Math.cos(facing) * width;
    const wz = Math.sin(facing) * width;
    const tipX = bx + Math.cos(angle) * lean;
    const tipZ = bz + Math.sin(angle) * lean;
    positions.push(bx - wx, 0, bz - wz, bx + wx, 0, bz + wz, tipX, height, tipZ);
    const base: RGB = [0.13, 0.22, 0.06];
    const tip: RGB = mix([0.3, 0.45, 0.12], [0.42, 0.5, 0.16], random());
    colors.push(...base, ...base, ...tip);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  // Grass looks best lit from above whatever the blade's facing.
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 1, 0);
  const root = new Group();
  root.add(new Mesh(geometry, new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: DoubleSide })));
  return root;
}

function flowers(): Group {
  const root = new Group();
  const stem = flat('#3f6a26');
  const petals = [flat('#f2d14b', 0.6), flat('#f4f1e8', 0.6), flat('#c95f9a', 0.6)];
  for (let i = 0; i < 7; i++) {
    const angle = random() * Math.PI * 2;
    const r = random() * 0.25;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    const height = 0.22 + random() * 0.2;
    mesh(new CylinderGeometry(0.008, 0.01, height, 3), stem, x, height / 2, z, root);
    mesh(new IcosahedronGeometry(0.045, 0), petals[i % 3] ?? stem, x, height, z, root, [1, 0.5, 1]);
  }
  return root;
}

// --- Scatter ------------------------------------------------------------------------------------------------

interface Planted {
  type: FoliageType;
  list: number[];
}

function type(partial: Partial<FoliageType> & Pick<FoliageType, 'id' | 'name' | 'model'>): FoliageType {
  const parsed = parseFormat('world', { format: 'nox.world', version: 1, name: 'x', terrain: { layers: [{ id: 'grass', name: 'Grass' }] }, foliage: [partial] });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  const result = parsed.value.foliage[0];
  if (result === undefined) throw new Error('No foliage type.');
  return result;
}

/** Places instances on a jittered grid, keeping those `chance` accepts. */
function scatter(spacing: number, chance: (x: number, z: number) => number, scale: [number, number]): number[] {
  const list: number[] = [];
  const half = SIZE / 2 - 4;
  for (let gz = -half; gz < half; gz += spacing) {
    for (let gx = -half; gx < half; gx += spacing) {
      const x = gx + random() * spacing;
      const z = gz + random() * spacing;
      if (random() >= chance(x, z)) continue;
      list.push(Math.round(x * 100) / 100, Math.round(z * 100) / 100, Math.round(random() * Math.PI * 2 * 1000) / 1000, Math.round((scale[0] + random() * (scale[1] - scale[0])) * 100) / 100);
    }
  }
  return list;
}

/** Keeps the car's playground (the meadow's middle, the house and the crates) clear. */
const playground = (x: number, z: number, radius: number): boolean => Math.hypot(x, z) < radius || Math.hypot(x + 18, z + 14) < 12;

async function main(): Promise<void> {
  await mkdir(folder, { recursive: true });

  // Heights.
  const heights = new Float32Array(RESOLUTION * RESOLUTION);
  for (let row = 0; row < RESOLUTION; row++) {
    for (let col = 0; col < RESOLUTION; col++) {
      const x = (col / (RESOLUTION - 1)) * SIZE - SIZE / 2;
      const z = (row / (RESOLUTION - 1)) * SIZE - SIZE / 2;
      heights[row * RESOLUTION + col] = terrainHeight(x, z);
    }
  }
  let low = Infinity;
  let high = -Infinity;
  for (const value of heights) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  low = Math.floor(low * 100) / 100;
  high = Math.ceil(high * 100) / 100;
  const r16 = Buffer.alloc(heights.length * 2);
  heights.forEach((value, index) => r16.writeUInt16LE(Math.round(((value - low) / (high - low)) * 65535), index * 2));
  await writeFile(new URL(`${NAME}.r16`, folder), r16);
  // The same heights the game will see (16-bit), for slopes and placement.
  const stored = (x: number, z: number): number => {
    const gx = Math.min(Math.max(((x + SIZE / 2) / SIZE) * (RESOLUTION - 1), 0), RESOLUTION - 1);
    const gz = Math.min(Math.max(((z + SIZE / 2) / SIZE) * (RESOLUTION - 1), 0), RESOLUTION - 1);
    const c = Math.min(Math.floor(gx), RESOLUTION - 2);
    const r = Math.min(Math.floor(gz), RESOLUTION - 2);
    const fx = gx - c;
    const fz = gz - r;
    const at = (i: number, j: number): number => heights[j * RESOLUTION + i] ?? 0;
    const top = at(c, r) + (at(c + 1, r) - at(c, r)) * fx;
    const bottom = at(c, r + 1) + (at(c + 1, r + 1) - at(c, r + 1)) * fx;
    return top + (bottom - top) * fz;
  };

  // Texture layers.
  const grassFiles = await writeSurface(folder, TEXTURE, 'grass', grass, false);
  const dirtFiles = await writeSurface(folder, TEXTURE, 'dirt', dirt, false);
  const rockFiles = await writeSurface(folder, TEXTURE, 'rock', rock, true);
  const sandFiles = await writeSurface(folder, TEXTURE, 'sand', sand, false);
  const layer = (id: string, name: string, files: string[], size: number, extra: Record<string, unknown> = {}): Record<string, unknown> => {
    const [map, normalMap, third, fourth] = files;
    const packed = third?.endsWith('-orm.png') === true;
    return { id, name, map, normalMap, ...(packed ? { ormMap: third } : { roughnessMap: third, aoMap: fourth }), size, ...extra };
  };

  // Splat maps: grass, dirt, rock in the first; sand in the second.
  const weights: Weights[] = [];
  for (let y = 0; y < SPLAT; y++) {
    for (let x = 0; x < SPLAT; x++) {
      const wx = ((x + 0.5) / SPLAT) * SIZE - SIZE / 2;
      const wz = ((y + 0.5) / SPLAT) * SIZE - SIZE / 2;
      weights.push(weightsAt(wx, wz, stored));
    }
  }
  await writeFile(new URL(`${NAME}-splat-1.png`, folder), pngRgba(SPLAT, (x, y) => {
    const [g = 1, d = 0, r = 0] = weights[y * SPLAT + x] ?? [];
    return [g, d, r, 1];
  }));
  await writeFile(new URL(`${NAME}-splat-2.png`, folder), pngRgba(SPLAT, (x, y) => [weights[y * SPLAT + x]?.[3] ?? 0, 0, 0, 1]));
  const strongest = (x: number, z: number): number => {
    const px = Math.min(Math.max(Math.floor((x / SIZE + 0.5) * SPLAT), 0), SPLAT - 1);
    const py = Math.min(Math.max(Math.floor((z / SIZE + 0.5) * SPLAT), 0), SPLAT - 1);
    const w = weights[py * SPLAT + px] ?? [1, 0, 0, 0];
    return w.indexOf(Math.max(...w));
  };
  const slopeAt = (x: number, z: number): number => {
    const step = SIZE / (RESOLUTION - 1);
    return (Math.atan(Math.hypot((stored(x + step, z) - stored(x - step, z)) / (2 * step), (stored(x, z + step) - stored(x, z - step)) / (2 * step))) * 180) / Math.PI;
  };
  const dry = (x: number, z: number): boolean => stored(x, z) > WATER_LEVEL + 0.4;

  // Foliage models and scatter.
  const models: [string, () => Group][] = [['oak-tree', oak], ['pine-tree', pine], ['bush', bush], ['rock', rockModel], ['grass-tuft', grassTuft], ['flowers', flowers]];
  for (const [file, build] of models) await writeModel(build(), new URL(`${file}.glb`, folder));

  const planted: Planted[] = [
    {
      type: type({ id: 'oak', name: 'Oak tree', model: 'oak-tree.glb', scale: [0.8, 1.3], density: 0.01, spacing: 6, maxSlope: 28, layers: ['grass'], cullDistance: 420, wind: 0.12, collision: 'trunk', trunkRadius: 0.32 }),
      list: scatter(9, (x, z) => (playground(x, z, 70) || distanceToTrack(x, z) < 6 || !dry(x, z) || slopeAt(x, z) > 26 || strongest(x, z) !== 0 ? 0 : 0.5 * smoothstep(0.45, 0.6, fbm(x, z, 60, 501, 2)) * (1 - smoothstep(25, 40, stored(x, z)))), [0.8, 1.3]),
    },
    {
      type: type({ id: 'pine', name: 'Pine tree', model: 'pine-tree.glb', scale: [0.8, 1.4], density: 0.01, spacing: 5, maxSlope: 35, cullDistance: 420, wind: 0.08, collision: 'trunk', trunkRadius: 0.26 }),
      list: scatter(8, (x, z) => (playground(x, z, 80) || distanceToTrack(x, z) < 6 || !dry(x, z) || slopeAt(x, z) > 34 ? 0 : 0.55 * smoothstep(12, 30, stored(x, z)) * (1 - smoothstep(70, 85, stored(x, z))) * smoothstep(0.35, 0.55, fbm(x, z, 50, 502, 2))), [0.8, 1.4]),
    },
    {
      type: type({ id: 'bush', name: 'Bush', model: 'bush.glb', scale: [0.7, 1.3], density: 0.03, spacing: 3, maxSlope: 30, cullDistance: 220, wind: 0.2 }),
      list: scatter(7, (x, z) => (playground(x, z, 40) || distanceToTrack(x, z) < 4 || !dry(x, z) || slopeAt(x, z) > 28 ? 0 : 0.3 * smoothstep(0.4, 0.6, fbm(x, z, 35, 503, 2))), [0.7, 1.3]),
    },
    {
      type: type({ id: 'rock', name: 'Rock', model: 'rock.glb', scale: [0.5, 2.2], alignToSlope: 0.7, sink: 0.25, density: 0.01, spacing: 4, maxSlope: 60, cullDistance: 320, collision: 'trunk', trunkRadius: 0.9 }),
      list: scatter(14, (x, z) => (playground(x, z, 45) || distanceToTrack(x, z) < 4 ? 0 : strongest(x, z) === 2 ? 0.45 : 0.04), [0.5, 2.2]),
    },
    {
      type: type({ id: 'grass', name: 'Grass tuft', model: 'grass-tuft.glb', scale: [0.7, 1.4], density: 1.2, spacing: 0.5, maxSlope: 32, layers: ['grass'], castShadows: false, cullDistance: 75, wind: 0.7 }),
      list: scatter(1.35, (x, z) => (Math.hypot(x, z) > 230 || distanceToTrack(x, z) < 2.6 || !dry(x, z) || strongest(x, z) !== 0 || playground(x, z, 0) ? 0 : 0.55 + 0.4 * fbm(x, z, 18, 504, 2)), [0.7, 1.4]),
    },
    {
      type: type({ id: 'flowers', name: 'Wild flowers', model: 'flowers.glb', scale: [0.8, 1.2], density: 0.15, spacing: 1, maxSlope: 25, layers: ['grass'], castShadows: false, cullDistance: 60, wind: 0.5 }),
      list: scatter(4, (x, z) => (Math.hypot(x, z) > 200 || !dry(x, z) || strongest(x, z) !== 0 || playground(x, z, 0) ? 0 : 0.6 * smoothstep(0.55, 0.7, fbm(x, z, 25, 505, 2))), [0.8, 1.2]),
    },
  ];
  const records = planted.flatMap((item) => item.list);
  const bytes = Buffer.alloc(records.length * 4);
  records.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
  await writeFile(new URL(`${NAME}.scatter.bin`, folder), bytes);

  const raw = {
    format: 'nox.world',
    version: 1,
    name: 'Demo valley',
    terrain: {
      size: SIZE,
      resolution: RESOLUTION,
      heightmap: `${NAME}.r16`,
      heightRange: [low, high],
      layers: [
        layer('grass', 'Grass', grassFiles, 3.5, { auto: { slope: [0, 30], height: [0.5, 60] } }),
        layer('dirt', 'Dirt', dirtFiles, 4),
        layer('rock', 'Rock', rockFiles, 9, { auto: { slope: [30, 90], height: [-100, 1000] } }),
        layer('sand', 'Sand', sandFiles, 4, { auto: { slope: [0, 25], height: [-100, 0.5] } }),
      ],
      splatmaps: [`${NAME}-splat-1.png`, `${NAME}-splat-2.png`],
      textureSize: 512,
    },
    foliage: planted.map((item) => ({ ...item.type, count: item.list.length / 4 })),
    scatter: `${NAME}.scatter.bin`,
    water: { enabled: true, level: WATER_LEVEL, waves: 1 },
    atmosphere: { turbidity: 3, fog: 0.0022 },
    clouds: { coverage: 0.45 },
    time: { hour: 16, dayMinutes: 20 },
  };
  const parsed = parseFormat('world', raw);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues, null, 2));
  await writeFile(new URL(`${NAME}.world.json`, folder), stringifyJson(parsed.value));
  const counts = planted.map((item) => `${item.type.id} ${item.list.length / 4}`).join(', ');
  console.log(`Wrote the demo world to src/game/worlds/ (heights ${low}…${high} m; ${counts}).`);
}

await main();
