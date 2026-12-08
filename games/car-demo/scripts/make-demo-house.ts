/**
 * Builds the demo content of the building editor in `src/game/buildings/` (original art, CC BY 4.0):
 *
 * - tileable PBR texture sets drawn from code (brick, plaster, oak planks, ceramic tiles, clay roof
 *   tiles, stone), each with a normal map and roughness / ambient occlusion maps (the roof uses one
 *   packed ORM map), 1 m per texture;
 * - a furniture catalog: low-poly models (`*.glb`) with their `*.furniture.json`;
 * - `demo-house.building.json`: a two-storey house with rooms, doors, windows, stairs, furniture,
 *   lamps and a hip roof.
 *
 * Run from the repository root: `npm run make-house -w @nox/game-car-demo`.
 */
import { writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { parseFormat, stringifyJson, type Furniture } from '@nox/formats';
import {
  Box3,
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type Object3D,
} from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

// GLTFExporter reads blobs with FileReader, which Node does not have.
class NodeFileReader {
  result: ArrayBuffer | string | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob): void {
    void blob.arrayBuffer().then((buffer) => {
      this.result = buffer;
      this.onloadend?.();
    });
  }
  readAsDataURL(blob: Blob): void {
    void blob.arrayBuffer().then((buffer) => {
      this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`;
      this.onloadend?.();
    });
  }
}
Object.assign(globalThis, { FileReader: NodeFileReader });

const folder = new URL('../src/game/buildings/', import.meta.url);
const SIZE = 256;

// --- PNG ------------------------------------------------------------------------------------------

const CRC_TABLE = new Uint32Array(256).map((_value, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** An RGB image as a PNG file. `pixel(x, y)` returns [r, g, b] in 0…1. */
function png(pixel: (x: number, y: number) => [number, number, number]): Buffer {
  const rows = Buffer.alloc(SIZE * (SIZE * 3 + 1));
  for (let y = 0; y < SIZE; y++) {
    const row = y * (SIZE * 3 + 1);
    rows[row] = 0;
    for (let x = 0; x < SIZE; x++) {
      const [r, g, b] = pixel(x, y);
      rows[row + 1 + x * 3] = byte(r);
      rows[row + 2 + x * 3] = byte(g);
      rows[row + 3 + x * 3] = byte(b);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', new Uint8Array())]);
}

function byte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value * 255)));
}

// --- Tileable noise --------------------------------------------------------------------------------

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Value noise that repeats every `period` cells across the image. */
function noise(x: number, y: number, period: number, seed: number): number {
  const fx = (x / SIZE) * period;
  const fy = (y / SIZE) * period;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const at = (i: number, j: number): number => hash(((i % period) + period) % period, ((j % period) + period) % period, seed);
  const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
  const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
  return a + (b - a) * sy;
}

function fbm(x: number, y: number, period: number, seed: number, octaves = 4): number {
  let total = 0;
  let amplitude = 0.5;
  let weight = 0;
  for (let o = 0; o < octaves; o++) {
    total += noise(x, y, period << o, seed + o) * amplitude;
    weight += amplitude;
    amplitude *= 0.5;
  }
  return total / weight;
}

/** A texture set drawn from a height function and a color function. */
interface Surface {
  height(x: number, y: number): number;
  color(x: number, y: number, height: number): [number, number, number];
  roughness(x: number, y: number, height: number): number;
  /** Normal map strength. */
  bump: number;
}

function heightField(surface: Surface): Float32Array {
  const field = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) field[y * SIZE + x] = surface.height(x, y);
  return field;
}

function sample(field: Float32Array, x: number, y: number): number {
  return field[(((y % SIZE) + SIZE) % SIZE) * SIZE + (((x % SIZE) + SIZE) % SIZE)] ?? 0;
}

/** Writes `<name>.png`, `<name>-normal.png` and the roughness / AO (or packed ORM) maps. */
async function writeSurface(name: string, surface: Surface, packed: boolean): Promise<string[]> {
  const field = heightField(surface);
  const files: [string, Buffer][] = [];
  files.push([`${name}.png`, png((x, y) => surface.color(x, y, sample(field, x, y)))]);
  files.push([
    `${name}-normal.png`,
    png((x, y) => {
      const dx = (sample(field, x + 1, y) - sample(field, x - 1, y)) * surface.bump;
      const dy = (sample(field, x, y + 1) - sample(field, x, y - 1)) * surface.bump;
      const length = Math.hypot(dx, dy, 1);
      // OpenGL style: green points up the image (texture V).
      return [(-dx / length) * 0.5 + 0.5, (dy / length) * 0.5 + 0.5, (1 / length) * 0.5 + 0.5];
    }),
  ]);
  /** Darker in creases: compare with the average height around. */
  const occlusion = (x: number, y: number): number => {
    const here = sample(field, x, y);
    let around = 0;
    for (const [ox, oy] of [[-3, 0], [3, 0], [0, -3], [0, 3], [-2, -2], [2, 2], [-2, 2], [2, -2]] as const) around += sample(field, x + ox, y + oy);
    return Math.max(0.35, Math.min(1, 1 - (around / 8 - here) * 2.2));
  };
  if (packed) {
    files.push([`${name}-orm.png`, png((x, y) => [occlusion(x, y), surface.roughness(x, y, sample(field, x, y)), 0])]);
  } else {
    files.push([`${name}-roughness.png`, png((x, y) => {
      const r = surface.roughness(x, y, sample(field, x, y));
      return [r, r, r];
    })]);
    files.push([`${name}-ao.png`, png((x, y) => {
      const a = occlusion(x, y);
      return [a, a, a];
    })]);
  }
  for (const [file, data] of files) await writeFile(new URL(file, folder), data);
  return files.map(([file]) => file);
}

const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const shade = (c: [number, number, number], k: number): [number, number, number] => [c[0] * k, c[1] * k, c[2] * k];

/** Running bond bricks: 16 rows of 4 bricks per meter (25 × 6.25 cm), 2 px mortar. */
const brick: Surface = {
  bump: 6,
  height(x, y) {
    const row = Math.floor(y / 16);
    const shifted = (x + (row % 2) * 32) % SIZE;
    const inRow = y % 16;
    const inBrick = shifted % 64;
    const mortar = inRow < 2 || inBrick < 2;
    return mortar ? 0.05 : 0.35 + fbm(x, y, 16, 3, 3) * 0.08 - (inRow === 2 || inBrick === 2 ? 0.06 : 0);
  },
  color(x, y, height) {
    if (height < 0.1) return mix([0.62, 0.6, 0.56], [0.5, 0.48, 0.45], noise(x, y, 64, 4));
    const row = Math.floor(y / 16);
    const index = Math.floor(((x + (row % 2) * 32) % SIZE) / 64);
    const tone = hash(index, row, 11);
    const base = mix([0.55, 0.22, 0.14], [0.68, 0.36, 0.22], tone);
    return shade(mix(base, [0.35, 0.16, 0.12], fbm(x, y, 32, 5, 3) * 0.6), 0.9 + noise(x, y, 128, 6) * 0.2);
  },
  roughness: (_x, _y, height) => (height < 0.1 ? 0.98 : 0.86),
};

/** Fine lime plaster, nearly white (tinted by the material color). */
const plaster: Surface = {
  bump: 2.5,
  height: (x, y) => fbm(x, y, 16, 21, 5) * 0.5 + noise(x, y, 128, 22) * 0.1,
  color: (x, y) => {
    const v = 0.88 + fbm(x, y, 8, 23, 4) * 0.12;
    return [v, v * 0.985, v * 0.96];
  },
  roughness: (x, y) => 0.88 + noise(x, y, 64, 24) * 0.1,
};

/** Oak planks: 4 boards per meter with staggered ends and grain. */
const oak: Surface = {
  bump: 4,
  height(x, y) {
    const board = Math.floor(x / 64);
    const end = Math.floor(hash(board, 0, 31) * SIZE);
    const seam = x % 64 < 1 || Math.abs(((y - end + SIZE) % SIZE) - 0) < 1 || Math.abs(((y - end + SIZE / 2 + SIZE) % SIZE) - 0) < 1;
    return seam ? 0 : 0.3 + Math.sin((x % 64) * 0.9 + fbm(x, y, 4, 32, 3) * 9) * 0.01;
  },
  color(x, y, height) {
    if (height < 0.05) return [0.16, 0.1, 0.06];
    const board = Math.floor(x / 64);
    const half = Math.floor(((y - Math.floor(hash(board, 0, 31) * SIZE) + SIZE) % SIZE) / (SIZE / 2));
    const tone = hash(board, half, 33);
    const grain = Math.sin(((x % 64) + fbm(x, y, 4, 34, 3) * 26) * 0.55) * 0.5 + 0.5;
    const base = mix([0.62, 0.43, 0.25], [0.74, 0.55, 0.34], tone);
    return mix(base, [0.46, 0.3, 0.17], grain * 0.35 + fbm(x, y, 32, 35, 2) * 0.15);
  },
  roughness: (x, y, height) => (height < 0.05 ? 0.95 : 0.5 + fbm(x, y, 16, 36, 2) * 0.2),
};

/** Glazed ceramic tiles: 4 × 4 per meter, 3 px grout. */
const tiles: Surface = {
  bump: 5,
  height(x, y) {
    const gx = x % 64;
    const gy = y % 64;
    if (gx < 3 || gy < 3) return 0;
    const edge = Math.min(gx - 3, gy - 3, 63 - gx, 63 - gy);
    return 0.3 + Math.min(edge, 4) * 0.02;
  },
  color(x, y, height) {
    if (height < 0.05) return [0.72, 0.7, 0.66];
    const tone = hash(Math.floor(x / 64), Math.floor(y / 64), 41) * 0.05;
    return [0.9 - tone, 0.92 - tone, 0.93 - tone];
  },
  roughness: (_x, _y, height) => (height < 0.05 ? 0.9 : 0.12),
};

/** Clay roof tiles: overlapping rows, rounded across. */
const roofTiles: Surface = {
  bump: 7,
  height(x, y) {
    const row = Math.floor(y / 32);
    const across = ((x + (row % 2) * 16) % 32) / 32;
    const down = (y % 32) / 32;
    return Math.sin(across * Math.PI) * 0.25 + (1 - down) * 0.35 + fbm(x, y, 32, 51, 2) * 0.04;
  },
  color(x, y) {
    const row = Math.floor(y / 32);
    const index = Math.floor(((x + (row % 2) * 16) % SIZE) / 32);
    const tone = hash(index, row, 52);
    return shade(mix([0.62, 0.27, 0.16], [0.47, 0.2, 0.13], tone), 0.85 + fbm(x, y, 16, 53, 3) * 0.3);
  },
  roughness: (x, y) => 0.72 + noise(x, y, 32, 54) * 0.2,
};

/** Irregular stone for the foundation. */
const stone: Surface = {
  bump: 6,
  height(x, y) {
    // Distance to the nearest of a few cell points (Voronoi): stones with gaps between them.
    const cells = 6;
    const cx = (x / SIZE) * cells;
    const cy = (y / SIZE) * cells;
    let first = 9;
    let second = 9;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const gx = Math.floor(cx) + i;
        const gy = Math.floor(cy) + j;
        const px = gx + hash(((gx % cells) + cells) % cells, ((gy % cells) + cells) % cells, 61);
        const py = gy + hash(((gx % cells) + cells) % cells, ((gy % cells) + cells) % cells, 62);
        const d = Math.hypot(px - cx, py - cy);
        if (d < first) {
          second = first;
          first = d;
        } else if (d < second) second = d;
      }
    }
    const gap = Math.min((second - first) * 6, 1);
    return gap * 0.4 + fbm(x, y, 16, 63, 3) * 0.08;
  },
  color(x, y, height) {
    const base = mix([0.36, 0.35, 0.33], [0.58, 0.56, 0.52], fbm(x, y, 8, 64, 4));
    return height < 0.12 ? shade(base, 0.5) : base;
  },
  roughness: () => 0.95,
};

// --- Furniture models --------------------------------------------------------------------------------

const materials = new Map<string, MeshStandardMaterial>();
function paint(color: string, roughness = 0.7, metalness = 0, emissive?: string): MeshStandardMaterial {
  const key = `${color}|${roughness}|${metalness}|${emissive ?? ''}`;
  let material = materials.get(key);
  if (material === undefined) {
    material = new MeshStandardMaterial({ color, roughness, metalness });
    if (emissive !== undefined) {
      material.emissive.set(emissive);
      material.emissiveIntensity = 1.5;
    }
    materials.set(key, material);
  }
  return material;
}

function part(geometry: BufferGeometry, material: MeshStandardMaterial, x: number, y: number, z: number, parent: Object3D): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

/** A box by its size and the position of its bottom center. */
function block(parent: Object3D, material: MeshStandardMaterial, size: [number, number, number], at: [number, number, number]): Mesh {
  return part(new BoxGeometry(...size), material, at[0], at[1] + size[1] / 2, at[2], parent);
}

function cylinder(parent: Object3D, material: MeshStandardMaterial, radius: number, height: number, at: [number, number, number], top = radius, segments = 20): Mesh {
  return part(new CylinderGeometry(top, radius, height, segments), material, at[0], at[1] + height / 2, at[2], parent);
}

const WOOD = (): MeshStandardMaterial => paint('#9a6b43', 0.6);
const DARK_WOOD = (): MeshStandardMaterial => paint('#5c3d28', 0.55);
const FABRIC = (color: string): MeshStandardMaterial => paint(color, 0.95);
const METAL = (): MeshStandardMaterial => paint('#c9c6bf', 0.3, 1);
const WHITE = (): MeshStandardMaterial => paint('#f2f1ec', 0.35);

interface Item {
  name: string;
  label: string;
  category: Furniture['category'];
  placement?: Furniture['placement'];
  collision?: boolean;
  light?: Partial<NonNullable<Furniture['light']>>;
  description: string;
  build(root: Group): void;
}

/** Every catalog item: the model faces +Z and stands on the origin. */
const ITEMS: readonly Item[] = [
  {
    name: 'sofa',
    label: 'Sofa',
    category: 'seating',
    description: 'Three-seat sofa with cushions.',
    build(root) {
      const cloth = FABRIC('#55707e');
      block(root, cloth, [2.0, 0.42, 0.9], [0, 0.08, 0]);
      block(root, cloth, [2.0, 0.5, 0.2], [0, 0.42, -0.35]);
      block(root, cloth, [0.2, 0.25, 0.9], [-0.9, 0.5, 0]);
      block(root, cloth, [0.2, 0.25, 0.9], [0.9, 0.5, 0]);
      for (const x of [-0.53, 0, 0.53]) block(root, FABRIC('#62808f'), [0.52, 0.1, 0.66], [x, 0.5, 0.08]);
      for (const x of [-0.92, 0.92]) for (const z of [-0.38, 0.38]) cylinder(root, DARK_WOOD(), 0.03, 0.08, [x, 0, z]);
    },
  },
  {
    name: 'armchair',
    label: 'Armchair',
    category: 'seating',
    description: 'A deep armchair.',
    build(root) {
      const cloth = FABRIC('#b4653d');
      block(root, cloth, [0.85, 0.4, 0.85], [0, 0.08, 0]);
      block(root, cloth, [0.85, 0.5, 0.18], [0, 0.4, -0.33]);
      block(root, cloth, [0.16, 0.25, 0.85], [-0.345, 0.48, 0]);
      block(root, cloth, [0.16, 0.25, 0.85], [0.345, 0.48, 0]);
      for (const x of [-0.36, 0.36]) for (const z of [-0.36, 0.36]) cylinder(root, DARK_WOOD(), 0.025, 0.08, [x, 0, z]);
    },
  },
  {
    name: 'coffee-table',
    label: 'Coffee table',
    category: 'surfaces',
    description: 'Low oak table.',
    build(root) {
      block(root, WOOD(), [1.1, 0.05, 0.6], [0, 0.38, 0]);
      block(root, WOOD(), [1.0, 0.03, 0.5], [0, 0.12, 0]);
      for (const x of [-0.5, 0.5]) for (const z of [-0.25, 0.25]) block(root, DARK_WOOD(), [0.05, 0.38, 0.05], [x, 0, z]);
    },
  },
  {
    name: 'dining-table',
    label: 'Dining table',
    category: 'surfaces',
    description: 'Table for four.',
    build(root) {
      block(root, WOOD(), [1.3, 0.05, 0.85], [0, 0.72, 0]);
      for (const x of [-0.58, 0.58]) for (const z of [-0.35, 0.35]) block(root, DARK_WOOD(), [0.06, 0.72, 0.06], [x, 0, z]);
    },
  },
  {
    name: 'chair',
    label: 'Chair',
    category: 'seating',
    description: 'Wooden dining chair.',
    build(root) {
      block(root, WOOD(), [0.44, 0.04, 0.44], [0, 0.44, 0]);
      for (const x of [-0.19, 0.19]) for (const z of [-0.19, 0.19]) block(root, DARK_WOOD(), [0.04, 0.44, 0.04], [x, 0, z]);
      for (const x of [-0.19, 0.19]) block(root, DARK_WOOD(), [0.04, 0.46, 0.04], [x, 0.48, -0.19]);
      block(root, WOOD(), [0.42, 0.16, 0.03], [0, 0.74, -0.19]);
    },
  },
  {
    name: 'bed',
    label: 'Double bed',
    category: 'beds',
    description: 'Double bed with a quilt and two pillows.',
    build(root) {
      block(root, WOOD(), [1.6, 0.3, 2.1], [0, 0.05, 0]);
      block(root, WOOD(), [1.6, 0.6, 0.06], [0, 0.35, -1.02]);
      block(root, FABRIC('#f0ede4'), [1.52, 0.2, 2.0], [0, 0.35, 0.02]);
      block(root, FABRIC('#3e5d7a'), [1.56, 0.06, 1.35], [0, 0.55, 0.36]);
      for (const x of [-0.38, 0.38]) block(root, FABRIC('#ffffff'), [0.6, 0.12, 0.35], [x, 0.55, -0.75]);
    },
  },
  {
    name: 'nightstand',
    label: 'Nightstand',
    category: 'storage',
    description: 'Small table with a drawer.',
    build(root) {
      block(root, WOOD(), [0.45, 0.5, 0.4], [0, 0, 0]);
      block(root, DARK_WOOD(), [0.38, 0.14, 0.02], [0, 0.3, 0.2]);
      block(root, METAL(), [0.1, 0.02, 0.02], [0, 0.36, 0.215]);
    },
  },
  {
    name: 'wardrobe',
    label: 'Wardrobe',
    category: 'storage',
    description: 'Two-door wardrobe.',
    build(root) {
      block(root, WHITE(), [1.2, 2.0, 0.6], [0, 0.05, 0]);
      block(root, DARK_WOOD(), [1.2, 0.05, 0.6], [0, 0, 0]);
      for (const x of [-0.3, 0.3]) block(root, paint('#e8e6df', 0.35), [0.58, 1.9, 0.02], [x, 0.1, 0.3]);
      for (const x of [-0.04, 0.04]) block(root, METAL(), [0.02, 0.3, 0.03], [x, 0.9, 0.32]);
    },
  },
  {
    name: 'bookshelf',
    label: 'Bookshelf',
    category: 'storage',
    description: 'Open shelves with books.',
    build(root) {
      const wood = WOOD();
      block(root, wood, [0.04, 1.8, 0.32], [-0.48, 0, 0]);
      block(root, wood, [0.04, 1.8, 0.32], [0.48, 0, 0]);
      block(root, wood, [1.0, 1.8, 0.02], [0, 0, -0.15]);
      const colors = ['#8c2f2f', '#2f5d8c', '#d6a23a', '#3f7a4a', '#6d4c8c', '#d9d2c3'];
      for (let shelf = 0; shelf < 5; shelf++) {
        const y = shelf * 0.42;
        block(root, wood, [0.92, 0.03, 0.3], [0, y, 0]);
        if (shelf === 4) continue;
        let x = -0.42;
        let n = shelf * 7;
        while (x < 0.36) {
          const width = 0.03 + hash(n, shelf, 71) * 0.04;
          const height = 0.22 + hash(n, shelf, 72) * 0.1;
          block(root, FABRIC(colors[n % colors.length] ?? '#888888'), [width, height, 0.22], [x + width / 2, y + 0.03, 0]);
          x += width + 0.005;
          n++;
        }
      }
    },
  },
  {
    name: 'kitchen-counter',
    label: 'Kitchen counter',
    category: 'kitchen',
    description: 'Cabinet with a stone top.',
    build(root) {
      block(root, paint('#7d9a8a', 0.55), [0.8, 0.82, 0.58], [0, 0.08, 0]);
      block(root, paint('#2f2f2f', 0.9), [0.76, 0.08, 0.5], [0, 0, -0.02]);
      block(root, paint('#d8d3c8', 0.25), [0.8, 0.04, 0.62], [0, 0.9, 0.01]);
      for (const x of [-0.2, 0.2]) block(root, METAL(), [0.1, 0.02, 0.02], [x, 0.72, 0.3]);
    },
  },
  {
    name: 'stove',
    label: 'Stove',
    category: 'kitchen',
    description: 'Cooker with four burners and an oven.',
    build(root) {
      block(root, paint('#e6e4de', 0.4), [0.6, 0.9, 0.6], [0, 0, 0]);
      block(root, paint('#1d1d1d', 0.2), [0.6, 0.02, 0.6], [0, 0.9, 0]);
      for (const x of [-0.14, 0.14]) for (const z of [-0.14, 0.14]) cylinder(root, paint('#444444', 0.5, 0.6), 0.08, 0.015, [x, 0.92, z]);
      block(root, paint('#222222', 0.1), [0.48, 0.38, 0.01], [0, 0.25, 0.3]);
      block(root, METAL(), [0.4, 0.02, 0.03], [0, 0.68, 0.31]);
    },
  },
  {
    name: 'fridge',
    label: 'Fridge',
    category: 'kitchen',
    description: 'Tall fridge-freezer.',
    build(root) {
      block(root, paint('#f4f4f2', 0.3), [0.7, 1.85, 0.68], [0, 0, 0]);
      block(root, paint('#cfcfcf', 0.3), [0.7, 0.01, 0.02], [0, 1.2, 0.34]);
      for (const y of [0.5, 1.35]) block(root, METAL(), [0.03, 0.35, 0.03], [0.28, y, 0.36]);
    },
  },
  {
    name: 'bathtub',
    label: 'Bathtub',
    category: 'bathroom',
    description: 'Built-in bathtub.',
    build(root) {
      block(root, WHITE(), [1.6, 0.55, 0.75], [0, 0, 0]);
      block(root, paint('#cfe3ea', 0.1), [1.4, 0.02, 0.55], [0, 0.48, 0]);
      cylinder(root, METAL(), 0.02, 0.25, [-0.7, 0.55, 0]);
    },
  },
  {
    name: 'vanity',
    label: 'Washbasin',
    category: 'bathroom',
    description: 'Washbasin on a cabinet, with a mirror.',
    build(root) {
      block(root, WOOD(), [0.8, 0.78, 0.48], [0, 0, 0]);
      block(root, WHITE(), [0.8, 0.08, 0.5], [0, 0.78, 0]);
      block(root, paint('#d7e5ea', 0.1), [0.5, 0.01, 0.32], [0, 0.85, 0.02]);
      cylinder(root, METAL(), 0.015, 0.18, [0, 0.86, -0.18]);
      block(root, paint('#b7cbd3', 0.02, 1), [0.6, 0.7, 0.02], [0, 1.15, -0.23]);
    },
  },
  {
    name: 'toilet',
    label: 'Toilet',
    category: 'bathroom',
    description: 'Toilet with a cistern.',
    build(root) {
      cylinder(root, WHITE(), 0.2, 0.4, [0, 0, 0.08], 0.22);
      block(root, WHITE(), [0.42, 0.04, 0.5], [0, 0.4, 0.06]);
      block(root, WHITE(), [0.42, 0.38, 0.18], [0, 0.4, -0.22]);
    },
  },
  {
    name: 'tv-stand',
    label: 'TV and stand',
    category: 'electronics',
    description: 'Low cabinet with a flat TV.',
    build(root) {
      block(root, DARK_WOOD(), [1.5, 0.45, 0.42], [0, 0, 0]);
      block(root, paint('#141414', 0.3), [0.3, 0.03, 0.2], [0, 0.45, 0]);
      block(root, paint('#141414', 0.3), [0.05, 0.12, 0.05], [0, 0.48, 0]);
      block(root, paint('#141414', 0.25), [1.2, 0.7, 0.05], [0, 0.58, 0]);
      block(root, paint('#0e1a26', 0.1, 0, '#16324a'), [1.14, 0.64, 0.01], [0, 0.61, 0.026]);
    },
  },
  {
    name: 'floor-lamp',
    label: 'Floor lamp',
    category: 'lighting',
    description: 'Lamp with a fabric shade.',
    light: { offset: [0, 1.45, 0], intensity: 5 },
    build(root) {
      cylinder(root, METAL(), 0.16, 0.03, [0, 0, 0]);
      cylinder(root, METAL(), 0.015, 1.4, [0, 0.03, 0]);
      cylinder(root, paint('#f3e6c8', 0.9, 0, '#7a5c28'), 0.22, 0.3, [0, 1.35, 0], 0.14);
    },
  },
  {
    name: 'table-lamp',
    label: 'Table lamp',
    category: 'lighting',
    placement: 'surface',
    collision: false,
    description: 'Small lamp for a nightstand or desk.',
    light: { offset: [0, 0.35, 0], intensity: 2.5, distance: 4 },
    build(root) {
      cylinder(root, paint('#2f4f5f', 0.4), 0.08, 0.05, [0, 0, 0]);
      cylinder(root, paint('#2f4f5f', 0.4), 0.012, 0.22, [0, 0.05, 0]);
      cylinder(root, paint('#f6ead0', 0.9, 0, '#7a5c28'), 0.13, 0.16, [0, 0.25, 0], 0.08);
    },
  },
  {
    name: 'ceiling-lamp',
    label: 'Ceiling lamp',
    category: 'lighting',
    placement: 'ceiling',
    collision: false,
    description: 'Glass globe hanging from the ceiling.',
    light: { offset: [0, 0.1, 0], intensity: 6, distance: 7 },
    build(root) {
      part(new SphereGeometry(0.15, 20, 14), paint('#fff6e0', 0.2, 0, '#c9a560'), 0, 0.12, 0, root);
      cylinder(root, METAL(), 0.008, 0.3, [0, 0.27, 0]);
      cylinder(root, METAL(), 0.06, 0.03, [0, 0.57, 0]);
    },
  },
  {
    name: 'potted-plant',
    label: 'Potted plant',
    category: 'plants',
    description: 'A leafy plant in a clay pot.',
    build(root) {
      cylinder(root, paint('#a65a3a', 0.85), 0.14, 0.32, [0, 0, 0], 0.19);
      cylinder(root, paint('#3b2a1e', 1), 0.17, 0.02, [0, 0.3, 0]);
      const leaves = paint('#3f7d3a', 0.8);
      for (let i = 0; i < 9; i++) {
        const angle = (i / 9) * Math.PI * 2;
        const leaf = part(new SphereGeometry(0.16, 10, 8), i % 2 === 0 ? leaves : paint('#4f9447', 0.8), Math.cos(angle) * 0.14, 0.55 + (i % 3) * 0.18, Math.sin(angle) * 0.14, root);
        leaf.scale.set(1, 1.4, 0.6);
        leaf.rotation.y = -angle;
      }
    },
  },
  {
    name: 'rug',
    label: 'Rug',
    category: 'decor',
    collision: false,
    description: 'Woven rug, 2 × 1.4 m.',
    build(root) {
      block(root, FABRIC('#b9a07a'), [2.0, 0.012, 1.4], [0, 0, 0]);
      block(root, FABRIC('#7a4b3a'), [1.7, 0.014, 1.1], [0, 0, 0]);
      block(root, FABRIC('#c9b48f'), [1.3, 0.016, 0.7], [0, 0, 0]);
    },
  },
  {
    name: 'painting',
    label: 'Painting',
    category: 'decor',
    placement: 'wall',
    collision: false,
    description: 'Framed landscape (hangs on a wall).',
    build(root) {
      block(root, DARK_WOOD(), [0.9, 0.65, 0.04], [0, -0.325, 0]);
      block(root, paint('#9cc6ec', 0.8), [0.8, 0.28, 0.01], [0, -0.0, 0.02]);
      block(root, paint('#4f8a4a', 0.8), [0.8, 0.27, 0.01], [0, -0.275, 0.02]);
      block(root, paint('#e8b04a', 0.6, 0, '#7a4f12'), [0.12, 0.12, 0.012], [0.2, 0.08, 0.021]);
    },
  },
];

async function writeModel(root: Object3D, file: string): Promise<void> {
  const result = await new GLTFExporter().parseAsync(root, { binary: true });
  if (!(result instanceof ArrayBuffer)) throw new Error('Expected a binary glTF.');
  await writeFile(new URL(file, folder), Buffer.from(result));
}

async function writeFurniture(): Promise<void> {
  for (const item of ITEMS) {
    const root = new Group();
    root.name = item.name;
    item.build(root);
    root.updateMatrixWorld(true);
    const bounds = new Box3().setFromObject(root);
    const size = bounds.getSize(new Vector3());
    await writeModel(root, `${item.name}.glb`);
    const placement = item.placement ?? 'floor';
    const raw = {
      format: 'nox.furniture',
      version: 1,
      name: item.label,
      model: `${item.name}.glb`,
      category: item.category,
      placement,
      footprint: [round(size.x), round(size.z)],
      height: round(size.y),
      // Wall items hang from their top edge center; the rest stand on the origin.
      modelOffset: [0, 0, 0],
      collision: item.collision ?? true,
      ...(item.light === undefined ? {} : { light: item.light }),
      description: item.description,
    };
    const parsed = parseFormat('furniture', raw);
    if (!parsed.ok) throw new Error(`${item.name}: ${JSON.stringify(parsed.issues)}`);
    await writeFile(new URL(`${item.name}.furniture.json`, folder), stringifyJson(parsed.value));
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

// --- The house -----------------------------------------------------------------------------------

type P = [number, number];
const door = (offset: number, extra: Record<string, unknown> = {}) => ({ type: 'door', offset, width: 0.9, height: 2.1, panes: [1, 1], ...extra });
const window_ = (offset: number, extra: Record<string, unknown> = {}) => ({ type: 'window', offset, width: 1.2, height: 1.3, sill: 0.85, ...extra });
const loop = (corners: P[]): [P, P][] => corners.map((corner, index) => [corner, corners[(index + 1) % corners.length] ?? corner]);
const item = (name: string, position: [number, number, number], rotation = 0, tint?: string) => ({ item: name, position, rotation, ...(tint === undefined ? {} : { tint }) });

async function writeHouse(): Promise<void> {
  const textures = {
    brick: await writeSurface('brick', brick, false),
    plaster: await writeSurface('plaster', plaster, false),
    oak: await writeSurface('oak', oak, false),
    tiles: await writeSurface('tiles', tiles, false),
    roof: await writeSurface('roof-tiles', roofTiles, true),
    stone: await writeSurface('stone', stone, false),
  };
  const set = (files: string[], extra: Record<string, unknown> = {}): Record<string, unknown> => {
    const [map, normalMap, third, fourth] = files;
    const packed = third?.endsWith('-orm.png') === true;
    return {
      map,
      normalMap,
      ...(packed ? { ormMap: third, metalness: 0 } : { roughnessMap: third, aoMap: fourth }),
      roughness: 1,
      ...extra,
    };
  };

  const ground = 2.8;
  const outside: P[] = [
    [-5, -4],
    [5, -4],
    [5, 4],
    [-5, 4],
  ];
  // Walls go around clockwise seen from above, so their left face is outside.
  const [back, east, front, west] = loop(outside);
  const wall = (id: string, [start, end]: [P, P], left: string, right: string, openings: unknown[] = []) => ({ id, start, end, thickness: 0.2, left, right, openings });

  const house = {
    format: 'nox.building',
    version: 1,
    name: 'Demo house',
    foundation: 0.15,
    foundationMaterial: 'stone',
    materials: {
      brick: { label: 'Red brick', ...set(textures.brick) },
      render: { label: 'White render', color: '#efe8da', ...set(textures.plaster), repeat: [0.5, 0.5] },
      plaster: { label: 'Plaster', color: '#f3eee4', ...set(textures.plaster), repeat: [0.5, 0.5] },
      sage: { label: 'Sage paint', color: '#b7c6a2', ...set(textures.plaster), repeat: [0.5, 0.5] },
      'sky-blue': { label: 'Sky blue paint', color: '#a9c0d8', ...set(textures.plaster), repeat: [0.5, 0.5] },
      oak: { label: 'Oak planks', ...set(textures.oak), repeat: [0.75, 0.75] },
      tiles: { label: 'White tiles', ...set(textures.tiles) },
      'roof-tiles': { label: 'Clay roof tiles', ...set(textures.roof), repeat: [1.5, 1.5] },
      stone: { label: 'Stone', ...set(textures.stone) },
      'dark-wood': { label: 'Dark wood', color: '#7a5034', map: 'oak.png', normalMap: 'oak-normal.png', roughness: 0.55, rotation: 90 },
      'white-frame': { label: 'White frame', color: '#f4f3ee', roughness: 0.4 },
    },
    floors: [
      {
        height: ground,
        floorMaterial: 'oak',
        walls: [
          wall('w1', back, 'brick', 'plaster', [window_(1.4), window_(8, { width: 0.7, height: 0.6, sill: 1.5, panes: [1, 1] })]),
          wall('w2', east, 'brick', 'sage', [window_(5.5, { sill: 1.0, height: 1.1 })]),
          wall('w3', front, 'brick', 'plaster', [window_(2), door(6.5, { width: 1.0, frame: 'dark-wood' }), window_(8.5)]),
          wall('w4', west, 'brick', 'plaster'),
          // Living room | kitchen and bathroom.
          wall('w5', [[1, -4], [1, 4]], 'sage', 'plaster', [door(4.2, { frame: 'white-frame' })]),
          // Bathroom | kitchen.
          wall('w6', [[1, -1], [5, -1]], 'tiles', 'sage', [door(2.5, { width: 0.8, frame: 'white-frame', flip: true })]),
        ],
        rooms: [
          { id: 'living', name: 'Living room', points: [[-5, -4], [1, -4], [1, 4], [-5, 4]] },
          { id: 'bath', name: 'Bathroom', points: [[1, -4], [5, -4], [5, -1], [1, -1]], floor: 'tiles' },
          { id: 'kitchen', name: 'Kitchen', points: [[1, -1], [5, -1], [5, 4], [1, 4]], floor: 'tiles' },
        ],
        stairs: [{ start: [-4.35, 3.0], direction: 0, width: 1, length: 4.32, material: 'oak' }],
        furniture: [
          item('rug', [-1.5, 0, 0.4]),
          item('sofa', [-1.5, 0, 1.3], 180),
          item('coffee-table', [-1.5, 0, -0.4]),
          item('tv-stand', [-1.5, 0, -3.65]),
          item('armchair', [0.2, 0, 0.2], -90, '#9fb5c8'),
          item('floor-lamp', [0.5, 0, 1.6]),
          item('potted-plant', [0.55, 0, -3.5]),
          item('bookshelf', [-3.2, 0, -3.72]),
          item('painting', [-2.6, 1.6, 3.88], 180),
          item('fridge', [4.55, 0, -0.45], -90),
          item('kitchen-counter', [4.6, 0, 0.35], -90),
          item('stove', [4.6, 0, 1.05], -90),
          item('kitchen-counter', [4.6, 0, 1.75], -90),
          item('dining-table', [2.6, 0, 2.5]),
          item('chair', [2.6, 0, 1.85], 0),
          item('chair', [2.6, 0, 3.15], 180),
          item('chair', [1.75, 0, 2.5], 90),
          item('chair', [3.45, 0, 2.5], -90),
          item('ceiling-lamp', [2.6, ground - 0.61, 2.5]),
          item('ceiling-lamp', [-1.5, ground - 0.61, 0.4]),
          item('bathtub', [3.9, 0, -3.5]),
          item('vanity', [1.35, 0, -2.3], 90),
          item('toilet', [1.4, 0, -3.45], 90),
          item('ceiling-lamp', [3, ground - 0.61, -2.5]),
        ],
      },
      {
        elevation: ground,
        height: 2.7,
        floorMaterial: 'oak',
        walls: [
          wall('w7', back, 'render', 'plaster', [window_(3.2), window_(7.5)]),
          wall('w8', east, 'render', 'plaster', [window_(4)]),
          wall('w9', front, 'render', 'plaster', [window_(2.5), window_(6.8)]),
          wall('w10', west, 'render', 'plaster', [window_(6, { width: 0.9 })]),
          // Landing | bedroom | bedroom.
          wall('w11', [[-3.6, -4], [-3.6, 4]], 'sky-blue', 'plaster', [door(1.5, { frame: 'white-frame' })]),
          wall('w12', [[0, -4], [0, 4]], 'plaster', 'sky-blue', [door(6.5, { frame: 'white-frame', hingeAtEnd: true })]),
        ],
        rooms: [
          { id: 'landing', name: 'Landing', points: [[-5, -4], [-3.6, -4], [-3.6, 4], [-5, 4]] },
          { id: 'bedroom', name: 'Blue bedroom', points: [[-3.6, -4], [0, -4], [0, 4], [-3.6, 4]] },
          { id: 'guest', name: 'Guest room', points: [[0, -4], [5, -4], [5, 4], [0, 4]] },
        ],
        furniture: [
          item('bed', [-1.8, 0, -2.85]),
          item('nightstand', [-0.5, 0, -3.65]),
          item('table-lamp', [-0.5, 0.5, -3.65]),
          item('wardrobe', [-1.8, 0, 3.6], 180),
          item('rug', [-1.8, 0, -0.9], 90),
          item('ceiling-lamp', [-1.8, 2.7 - 0.61, 0]),
          item('bed', [2.5, 0, -2.85], 0, '#e6d2b5'),
          item('nightstand', [3.65, 0, -3.65]),
          item('table-lamp', [3.65, 0.5, -3.65]),
          item('wardrobe', [4.58, 0, 2.2], -90),
          item('potted-plant', [0.45, 0, 3.5]),
          item('armchair', [1.0, 0, 1.0], 135, '#c98d6a'),
          item('ceiling-lamp', [2.5, 2.7 - 0.61, 0]),
          item('potted-plant', [-4.5, 0, -3.5]),
        ],
        roofs: [{ type: 'hip', min: [-5.1, -4.1], max: [5.1, 4.1], pitch: 28, overhang: 0.5, ridge: 'x', material: 'roof-tiles' }],
      },
    ],
  };
  const parsed = parseFormat('building', house);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues, null, 2));
  await writeFile(new URL('demo-house.building.json', folder), stringifyJson(parsed.value));
}

await writeFurniture();
await writeHouse();
console.log('Wrote the demo house, its textures and the furniture catalog to src/game/buildings/.');
