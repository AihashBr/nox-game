/**
 * Helpers of the demo art scripts: PNG files, tileable noise, PBR texture sets drawn from code and
 * GLB models from three.js scenes. Everything they make is original (CC BY 4.0).
 */
import { writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import type { Object3D } from 'three';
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

export type RGB = [number, number, number];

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

export function byte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value * 255)));
}

/** A `size` × `size` RGB image as a PNG file. `pixel(x, y)` returns [r, g, b] in 0…1. */
export function png(size: number, pixel: (x: number, y: number) => RGB): Buffer {
  const rows = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 3 + 1);
    rows[row] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel(x, y);
      rows[row + 1 + x * 3] = byte(r);
      rows[row + 2 + x * 3] = byte(g);
      rows[row + 3 + x * 3] = byte(b);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', new Uint8Array())]);
}

/** An RGBA image as a PNG file (alpha for cut-out leaves and grass). */
export function pngRgba(size: number, pixel: (x: number, y: number) => [number, number, number, number]): Buffer {
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    rows[row] = 0;
    for (let x = 0; x < size; x++) {
      const values = pixel(x, y);
      for (let c = 0; c < 4; c++) rows[row + 1 + x * 4 + c] = byte(values[c] ?? 0);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', new Uint8Array())]);
}

// --- Tileable noise --------------------------------------------------------------------------------

export function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Noise functions for images of `size` pixels that tile. */
export function noiseFor(size: number): {
  noise(x: number, y: number, period: number, seed: number): number;
  fbm(x: number, y: number, period: number, seed: number, octaves?: number): number;
} {
  /** Value noise that repeats every `period` cells across the image. */
  const noise = (x: number, y: number, period: number, seed: number): number => {
    const fx = (x / size) * period;
    const fy = (y / size) * period;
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
  };
  const fbm = (x: number, y: number, period: number, seed: number, octaves = 4): number => {
    let total = 0;
    let amplitude = 0.5;
    let weight = 0;
    for (let o = 0; o < octaves; o++) {
      total += noise(x, y, period << o, seed + o) * amplitude;
      weight += amplitude;
      amplitude *= 0.5;
    }
    return total / weight;
  };
  return { noise, fbm };
}

// --- Texture sets ------------------------------------------------------------------------------------

/** A texture set drawn from a height function and a color function. */
export interface Surface {
  height(x: number, y: number): number;
  color(x: number, y: number, height: number): RGB;
  roughness(x: number, y: number, height: number): number;
  /** Normal map strength. */
  bump: number;
}

/**
 * Writes `<name>.png`, `<name>-normal.png` and the roughness / AO (or packed ORM) maps of a
 * `size`-pixel texture set into `folder`; returns the file names.
 */
export async function writeSurface(folder: URL, size: number, name: string, surface: Surface, packed: boolean): Promise<string[]> {
  const field = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) field[y * size + x] = surface.height(x, y);
  const sample = (x: number, y: number): number => field[(((y % size) + size) % size) * size + (((x % size) + size) % size)] ?? 0;
  const files: [string, Buffer][] = [];
  files.push([`${name}.png`, png(size, (x, y) => surface.color(x, y, sample(x, y)))]);
  files.push([
    `${name}-normal.png`,
    png(size, (x, y) => {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * surface.bump;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * surface.bump;
      const length = Math.hypot(dx, dy, 1);
      // OpenGL style: green points up the image (texture V).
      return [(-dx / length) * 0.5 + 0.5, (dy / length) * 0.5 + 0.5, (1 / length) * 0.5 + 0.5];
    }),
  ]);
  /** Darker in creases: compare with the average height around. */
  const occlusion = (x: number, y: number): number => {
    const here = sample(x, y);
    let around = 0;
    for (const [ox, oy] of [[-3, 0], [3, 0], [0, -3], [0, 3], [-2, -2], [2, 2], [-2, 2], [2, -2]] as const) around += sample(x + ox, y + oy);
    return Math.max(0.35, Math.min(1, 1 - (around / 8 - here) * 2.2));
  };
  if (packed) {
    files.push([`${name}-orm.png`, png(size, (x, y) => [occlusion(x, y), surface.roughness(x, y, sample(x, y)), 0])]);
  } else {
    files.push([
      `${name}-roughness.png`,
      png(size, (x, y) => {
        const r = surface.roughness(x, y, sample(x, y));
        return [r, r, r];
      }),
    ]);
    files.push([
      `${name}-ao.png`,
      png(size, (x, y) => {
        const a = occlusion(x, y);
        return [a, a, a];
      }),
    ]);
  }
  for (const [file, data] of files) await writeFile(new URL(file, folder), data);
  return files.map(([file]) => file);
}

export const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const shade = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

// --- Models --------------------------------------------------------------------------------------------

/** Writes a three.js scene as a GLB file. */
export async function writeModel(root: Object3D, file: URL): Promise<void> {
  const result = await new GLTFExporter().parseAsync(root, { binary: true });
  if (!(result instanceof ArrayBuffer)) throw new Error('Expected a binary glTF.');
  await writeFile(file, Buffer.from(result));
}
