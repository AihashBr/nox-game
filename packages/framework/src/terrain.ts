import type { Terrain, TerrainLayer } from '@nox/formats';
import {
  BufferGeometry,
  Color,
  DataArrayTexture,
  DataTexture,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  Uint32BufferAttribute,
  Vector2,
  Vector3,
  type IUniform,
} from 'three';

/**
 * A square grid of heights, centered on the origin: `resolution` × `resolution` samples spanning
 * `size` meters along X and Z. Row 0 is at -Z, column 0 at -X (`heights[row * resolution + col]`).
 */
export class Heightfield {
  readonly heights: Float32Array;

  constructor(
    readonly size: number,
    readonly resolution: number,
    heights?: Float32Array,
  ) {
    this.heights = heights ?? new Float32Array(resolution * resolution);
    if (this.heights.length !== resolution * resolution) {
      throw new Error(`A ${resolution} × ${resolution} heightfield needs ${resolution * resolution} heights, not ${this.heights.length}.`);
    }
  }

  /** Meters between two samples. */
  get spacing(): number {
    return this.size / (this.resolution - 1);
  }

  /** Height of a sample (clamped to the grid). */
  sample(col: number, row: number): number {
    const last = this.resolution - 1;
    const c = col < 0 ? 0 : col > last ? last : col;
    const r = row < 0 ? 0 : row > last ? last : row;
    return this.heights[r * this.resolution + c] ?? 0;
  }

  /** Grid coordinates (fractional) of a local point. */
  toGrid(x: number, z: number): [number, number] {
    const half = this.size / 2;
    return [((x + half) / this.size) * (this.resolution - 1), ((z + half) / this.size) * (this.resolution - 1)];
  }

  /** Local position of a sample. */
  toLocal(col: number, row: number): [number, number] {
    const half = this.size / 2;
    return [(col / (this.resolution - 1)) * this.size - half, (row / (this.resolution - 1)) * this.size - half];
  }

  /** Height at a local point, following the triangles of the mesh. Outside: the nearest edge. */
  heightAt(x: number, z: number): number {
    const [gx, gz] = this.toGrid(x, z);
    const last = this.resolution - 1;
    const cx = Math.min(Math.max(gx, 0), last);
    const cz = Math.min(Math.max(gz, 0), last);
    const col = Math.min(Math.floor(cx), last - 1);
    const row = Math.min(Math.floor(cz), last - 1);
    const fx = cx - col;
    const fz = cz - row;
    const a = this.sample(col, row);
    const b = this.sample(col + 1, row);
    const c = this.sample(col, row + 1);
    const d = this.sample(col + 1, row + 1);
    // Each cell is split from (col + 1, row) to (col, row + 1), like the mesh.
    if (fx + fz <= 1) return a + (b - a) * fx + (c - a) * fz;
    return d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  }

  /** Surface normal at a local point (from the neighbouring samples). */
  normalAt(x: number, z: number, target = new Vector3()): Vector3 {
    const [gx, gz] = this.toGrid(x, z);
    return this.gridNormal(Math.round(gx), Math.round(gz), target);
  }

  /** Normal of a sample, from central differences. */
  gridNormal(col: number, row: number, target = new Vector3()): Vector3 {
    const step = 2 * this.spacing;
    const dx = (this.sample(col + 1, row) - this.sample(col - 1, row)) / step;
    const dz = (this.sample(col, row + 1) - this.sample(col, row - 1)) / step;
    return target.set(-dx, 1, -dz).normalize();
  }

  /** Slope at a local point, degrees (0 = flat). */
  slopeAt(x: number, z: number): number {
    const normal = this.normalAt(x, z);
    return (Math.acos(Math.min(Math.max(normal.y, -1), 1)) * 180) / Math.PI;
  }

  /** Lowest and highest height. */
  range(): [number, number] {
    let low = Infinity;
    let high = -Infinity;
    for (const value of this.heights) {
      if (value < low) low = value;
      if (value > high) high = value;
    }
    return low === Infinity ? [0, 0] : [low, high];
  }

  /**
   * Heights in the layout of Rapier's heightfield collider (column-major, rows along Z): pass
   * `resolution - 1` for both row and column counts and `[size, 1, size]` as the scale.
   */
  toRapier(): Float32Array {
    const n = this.resolution;
    const out = new Float32Array(n * n);
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) out[col * n + row] = this.heights[row * n + col] ?? 0;
    }
    return out;
  }
}

/** Reads a `.r16` heightmap (16-bit little-endian, 0 → range[0], 65535 → range[1]). */
export function decodeHeights(bytes: ArrayBuffer, resolution: number, range: readonly [number, number]): Float32Array {
  const count = resolution * resolution;
  if (bytes.byteLength !== count * 2) {
    throw new Error(`The heightmap has ${bytes.byteLength} bytes; a ${resolution} × ${resolution} terrain needs ${count * 2}.`);
  }
  const view = new DataView(bytes);
  const heights = new Float32Array(count);
  const [low, high] = range;
  const scale = (high - low) / 65535;
  for (let index = 0; index < count; index++) heights[index] = low + view.getUint16(index * 2, true) * scale;
  return heights;
}

/** Writes heights as a `.r16` heightmap; returns the bytes and the height range they use. */
export function encodeHeights(heights: Float32Array): { bytes: Uint8Array<ArrayBuffer>; range: [number, number] } {
  let low = Infinity;
  let high = -Infinity;
  for (const value of heights) {
    if (value < low) low = value;
    if (value > high) high = value;
  }
  if (low === Infinity) [low, high] = [0, 0];
  // Round the range outwards to centimeters, so files stay readable and stable.
  low = Math.floor(low * 100) / 100;
  high = Math.ceil(high * 100) / 100;
  const bytes = new Uint8Array(heights.length * 2);
  const view = new DataView(bytes.buffer);
  const scale = high > low ? 65535 / (high - low) : 0;
  heights.forEach((value, index) => view.setUint16(index * 2, Math.round((value - low) * scale), true));
  return { bytes, range: [low, high] };
}

// --- Geometry -----------------------------------------------------------------------------------

/** The terrain mesh's geometry: one vertex per sample, normals from the grid, UVs 0..1. */
export function terrainGeometry(field: Heightfield): BufferGeometry {
  const n = field.resolution;
  const positions = new Float32Array(n * n * 3);
  const uvs = new Float32Array(n * n * 2);
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const index = row * n + col;
      const [x, z] = field.toLocal(col, row);
      positions[index * 3] = x;
      positions[index * 3 + 2] = z;
      uvs[index * 2] = col / (n - 1);
      uvs[index * 2 + 1] = row / (n - 1);
    }
  }
  const indices = new Uint32Array((n - 1) * (n - 1) * 6);
  let at = 0;
  for (let row = 0; row < n - 1; row++) {
    for (let col = 0; col < n - 1; col++) {
      const a = row * n + col;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      indices.set([a, c, b, b, c, d], at);
      at += 6;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(new Float32Array(n * n * 3), 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(new Uint32BufferAttribute(indices, 1));
  updateTerrainGeometry(geometry, field);
  return geometry;
}

/** Copies heights (of a rectangle of samples, or all) into the geometry and recomputes normals. */
export function updateTerrainGeometry(
  geometry: BufferGeometry,
  field: Heightfield,
  rect: { col0: number; row0: number; col1: number; row1: number } = { col0: 0, row0: 0, col1: field.resolution - 1, row1: field.resolution - 1 },
): void {
  const n = field.resolution;
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  if (!(position.array instanceof Float32Array) || !(normal.array instanceof Float32Array)) return;
  const positions = position.array;
  const normals = normal.array;
  const vector = new Vector3();
  // Normals of the samples next to the rectangle change too.
  const col0 = Math.max(rect.col0 - 1, 0);
  const row0 = Math.max(rect.row0 - 1, 0);
  const col1 = Math.min(rect.col1 + 1, n - 1);
  const row1 = Math.min(rect.row1 + 1, n - 1);
  for (let row = row0; row <= row1; row++) {
    for (let col = col0; col <= col1; col++) {
      const index = row * n + col;
      positions[index * 3 + 1] = field.heights[index] ?? 0;
      field.gridNormal(col, row, vector);
      normals[index * 3] = vector.x;
      normals[index * 3 + 1] = vector.y;
      normals[index * 3 + 2] = vector.z;
    }
  }
  position.needsUpdate = true;
  normal.needsUpdate = true;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

// --- Splat maps ---------------------------------------------------------------------------------

/**
 * The weights of the terrain layers: one RGBA texture per three layers (red, green, blue; alpha
 * unused), `resolution` × `resolution` pixels, row 0 at -Z. `data[map]` is editable: change it and
 * call {@link update}.
 */
export class SplatMaps {
  readonly textures: DataTexture[] = [];

  constructor(
    readonly resolution: number,
    readonly data: Uint8Array[],
  ) {
    for (const pixels of data) this.textures.push(splatTexture(pixels, resolution));
  }

  /** Splat maps with the first layer everywhere. */
  static blank(resolution: number, layers: number): SplatMaps {
    const maps = Math.max(Math.ceil(layers / 3), 1);
    const data: Uint8Array[] = [];
    for (let map = 0; map < maps; map++) {
      const pixels = new Uint8Array(resolution * resolution * 4);
      for (let index = 0; index < resolution * resolution; index++) {
        pixels[index * 4] = map === 0 ? 255 : 0;
        pixels[index * 4 + 3] = 255;
      }
      data.push(pixels);
    }
    return new SplatMaps(resolution, data);
  }

  /** Weight (0..255) of a layer at a pixel. */
  weight(layer: number, x: number, y: number): number {
    const pixels = this.data[Math.floor(layer / 3)];
    return pixels?.[(y * this.resolution + x) * 4 + (layer % 3)] ?? 0;
  }

  /** The strongest layer at a local point of a terrain of `size` meters. */
  strongestAt(x: number, z: number, size: number, layers: number): number {
    const px = Math.min(Math.max(Math.floor((x / size + 0.5) * this.resolution), 0), this.resolution - 1);
    const py = Math.min(Math.max(Math.floor((z / size + 0.5) * this.resolution), 0), this.resolution - 1);
    let best = 0;
    let bestWeight = -1;
    for (let layer = 0; layer < layers; layer++) {
      const weight = this.weight(layer, px, py);
      if (weight > bestWeight) {
        best = layer;
        bestWeight = weight;
      }
    }
    return best;
  }

  /** Uploads the edited pixels. */
  update(): void {
    for (const texture of this.textures) texture.needsUpdate = true;
  }

  dispose(): void {
    for (const texture of this.textures) texture.dispose();
  }
}

function splatTexture(pixels: Uint8Array, resolution: number): DataTexture {
  const texture = new DataTexture(pixels, resolution, resolution, RGBAFormat);
  texture.colorSpace = NoColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Pixels (RGBA, row 0 = top of the image) of an image, resized to `size` × `size`. */
export function imagePixels(image: CanvasImageSource, size: number): Uint8ClampedArray {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) throw new Error('No 2D canvas available.');
  context.drawImage(image, 0, 0, size, size);
  return context.getImageData(0, 0, size, size).data;
}

/** Loads an image without color management or premultiplied alpha (exact pixel values). */
export async function loadImage(url: string): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url} (${response.status}).`);
  return createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

/** Splat map size when a world has none yet. */
export const DEFAULT_SPLAT_RESOLUTION = 512;

/**
 * Reads splat map images (PNG). They are resized to `resolution`; by default the size of the
 * first image ({@link DEFAULT_SPLAT_RESOLUTION} without images). Missing maps are blank.
 */
export async function loadSplatMaps(urls: readonly string[], resolution: number | undefined, layers: number): Promise<SplatMaps> {
  const maps = Math.max(Math.ceil(layers / 3), 1);
  const images = await Promise.all(urls.slice(0, maps).map((url) => loadImage(url)));
  const size = resolution ?? images[0]?.width ?? DEFAULT_SPLAT_RESOLUTION;
  const blank = SplatMaps.blank(size, layers);
  const data: Uint8Array[] = [];
  for (let map = 0; map < maps; map++) {
    const image = images[map];
    if (image === undefined) {
      data.push(blank.data[map] ?? new Uint8Array(size * size * 4));
      continue;
    }
    const pixels = imagePixels(image, size);
    const copy = new Uint8Array(pixels.length);
    copy.set(pixels);
    for (let index = 3; index < copy.length; index += 4) copy[index] = 255;
    data.push(copy);
  }
  blank.dispose();
  return new SplatMaps(size, data);
}

// --- Layer textures -----------------------------------------------------------------------------

/** The textures of every layer, packed in three texture arrays. */
export interface LayerTextures {
  /** Color (sRGB). */
  readonly albedo: DataArrayTexture;
  /** Tangent-space normals. */
  readonly normal: DataArrayTexture;
  /** Red: ambient occlusion, green: roughness. */
  readonly surface: DataArrayTexture;
  dispose(): void;
}

function arrayTexture(data: Uint8Array, size: number, layers: number, srgb: boolean): DataArrayTexture {
  const texture = new DataArrayTexture(data, size, size, layers);
  texture.format = RGBAFormat;
  texture.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Loads the layers' textures into texture arrays of `size` × `size`. `urlOf` turns a path of the
 * world file into a URL. A missing map gets a neutral value; a map that fails to load is reported
 * through `onError` and treated as missing.
 */
export async function loadLayerTextures(
  layers: readonly TerrainLayer[],
  size: number,
  urlOf: (path: string) => string,
  onError: (message: string) => void = () => {},
): Promise<LayerTextures> {
  const count = Math.max(layers.length, 1);
  const pixels = size * size * 4;
  const albedo = new Uint8Array(pixels * count).fill(255);
  const normal = new Uint8Array(pixels * count);
  const surface = new Uint8Array(pixels * count);
  for (let index = 0; index < pixels * count; index += 4) {
    normal.set([128, 128, 255, 255], index);
    surface.set([255, 255, 0, 255], index);
  }
  const read = async (path: string | undefined): Promise<Uint8ClampedArray | null> => {
    if (path === undefined) return null;
    try {
      return imagePixels(await loadImage(urlOf(path)), size);
    } catch (error: unknown) {
      onError(error instanceof Error ? error.message : String(error));
      return null;
    }
  };
  // Texture arrays have row 0 at the bottom (v = 0): copy images upside down.
  const copy = (target: Uint8Array, layer: number, source: Uint8ClampedArray, pick: (r: number, g: number, b: number, at: number) => void): void => {
    for (let y = 0; y < size; y++) {
      const from = (size - 1 - y) * size * 4;
      const to = layer * pixels + y * size * 4;
      for (let x = 0; x < size; x++) {
        const s = from + x * 4;
        pick(source[s] ?? 0, source[s + 1] ?? 0, source[s + 2] ?? 0, to + x * 4);
      }
    }
  };
  await Promise.all(
    layers.map(async (layer, index) => {
      const [map, normalMap, roughness, ao, orm] = await Promise.all([
        read(layer.map),
        read(layer.normalMap),
        read(layer.roughnessMap),
        read(layer.aoMap),
        read(layer.ormMap),
      ]);
      if (map !== null) copy(albedo, index, map, (r, g, b, at) => albedo.set([r, g, b, 255], at));
      if (normalMap !== null) copy(normal, index, normalMap, (r, g, b, at) => normal.set([r, g, b, 255], at));
      if (orm !== null) copy(surface, index, orm, (r, g, _b, at) => surface.set([r, g], at));
      if (ao !== null) copy(surface, index, ao, (r, _g, _b, at) => (surface[at] = r));
      if (roughness !== null) copy(surface, index, roughness, (_r, g, _b, at) => (surface[at + 1] = g));
    }),
  );
  const textures = {
    albedo: arrayTexture(albedo, size, count, true),
    normal: arrayTexture(normal, size, count, false),
    surface: arrayTexture(surface, size, count, false),
  };
  return {
    ...textures,
    dispose: () => {
      textures.albedo.dispose();
      textures.normal.dispose();
      textures.surface.dispose();
    },
  };
}

// --- Material -----------------------------------------------------------------------------------

/** Uniforms of a terrain material that can change without rebuilding it. */
export interface TerrainUniforms {
  readonly [name: string]: IUniform;
  readonly terrainSize: IUniform<number>;
  readonly layerTint: IUniform<Color[]>;
  readonly layerScale: IUniform<number[]>;
  readonly layerNormalScale: IUniform<number[]>;
  readonly layerRoughness: IUniform<number[]>;
  /** Editor brush ring: center (local x, z), radius, falloff (0..1), shown when radius > 0. */
  readonly brushCenter: IUniform<Vector2>;
  readonly brushRadius: IUniform<number>;
  readonly brushFalloff: IUniform<number>;
  readonly brushColor: IUniform<Color>;
}

/** A terrain material: blends up to nine texture layers with the splat maps. */
export interface TerrainMaterial {
  readonly material: MeshStandardMaterial;
  readonly uniforms: TerrainUniforms;
  /** Applies the layers' tint, tiling, normal scale and roughness (no texture reload). */
  setLayers(layers: readonly TerrainLayer[]): void;
}

const MAX_LAYERS = 9;

/**
 * Creates the material of a terrain of `terrain.size` meters. `splats` and `textures` can be
 * replaced later through the returned uniforms (`splat0..2`, `layerAlbedo`, `layerNormal`,
 * `layerSurface`).
 */
export function terrainMaterial(terrain: Pick<Terrain, 'size' | 'layers'>, splats: SplatMaps, textures: LayerTextures): TerrainMaterial {
  const material = new MeshStandardMaterial({ color: '#ffffff', roughness: 1, metalness: 0 });
  const count = Math.max(Math.min(terrain.layers.length, MAX_LAYERS), 1);
  const uniforms: TerrainUniforms = {
    terrainSize: { value: terrain.size },
    splat0: { value: splats.textures[0] ?? null },
    splat1: { value: splats.textures[1] ?? splats.textures[0] ?? null },
    splat2: { value: splats.textures[2] ?? splats.textures[0] ?? null },
    layerAlbedo: { value: textures.albedo },
    layerNormal: { value: textures.normal },
    layerSurface: { value: textures.surface },
    layerTint: { value: Array.from({ length: MAX_LAYERS }, () => new Color('#ffffff')) },
    layerScale: { value: new Array<number>(MAX_LAYERS).fill(0.25) },
    layerNormalScale: { value: new Array<number>(MAX_LAYERS).fill(1) },
    layerRoughness: { value: new Array<number>(MAX_LAYERS).fill(0.9) },
    brushCenter: { value: new Vector2() },
    brushRadius: { value: 0 },
    brushFalloff: { value: 0.5 },
    brushColor: { value: new Color('#4fc3ff') },
  };
  const setLayers = (layers: readonly TerrainLayer[]): void => {
    layers.slice(0, MAX_LAYERS).forEach((layer, index) => {
      uniforms.layerTint.value[index]?.set(layer.color);
      uniforms.layerScale.value[index] = 1 / layer.size;
      uniforms.layerNormalScale.value[index] = layer.normalScale;
      uniforms.layerRoughness.value[index] = layer.roughness;
    });
  };
  setLayers(terrain.layers);

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.defines = { ...shader.defines, TERRAIN_LAYERS: count };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vTerrainLocal;
varying vec3 vTerrainTangent;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vTerrainLocal = position.xz;
vTerrainTangent = normalize( ( modelViewMatrix * vec4( 1.0, 0.0, 0.0, 0.0 ) ).xyz );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
precision highp sampler2DArray;
varying vec2 vTerrainLocal;
varying vec3 vTerrainTangent;
uniform float terrainSize;
uniform sampler2D splat0;
uniform sampler2D splat1;
uniform sampler2D splat2;
uniform sampler2DArray layerAlbedo;
uniform sampler2DArray layerNormal;
uniform sampler2DArray layerSurface;
uniform vec3 layerTint[ ${MAX_LAYERS} ];
uniform float layerScale[ ${MAX_LAYERS} ];
uniform float layerNormalScale[ ${MAX_LAYERS} ];
uniform float layerRoughness[ ${MAX_LAYERS} ];
uniform vec2 brushCenter;
uniform float brushRadius;
uniform float brushFalloff;
uniform vec3 brushColor;

vec3 terrainAlbedo;
vec3 terrainNormal;
float terrainRoughness;
float terrainAo;

void terrainBlend() {
  vec2 splatUv = vTerrainLocal / terrainSize + 0.5;
  float weights[ ${MAX_LAYERS} ];
  vec3 w0 = texture2D( splat0, splatUv ).rgb;
  vec3 w1 = texture2D( splat1, splatUv ).rgb;
  vec3 w2 = texture2D( splat2, splatUv ).rgb;
  weights[ 0 ] = w0.r; weights[ 1 ] = w0.g; weights[ 2 ] = w0.b;
  weights[ 3 ] = w1.r; weights[ 4 ] = w1.g; weights[ 5 ] = w1.b;
  weights[ 6 ] = w2.r; weights[ 7 ] = w2.g; weights[ 8 ] = w2.b;
  float total = 0.0;
  for ( int i = 0; i < TERRAIN_LAYERS; i ++ ) total += weights[ i ];
  if ( total < 0.001 ) { weights[ 0 ] = 1.0; total = 1.0; }
  terrainAlbedo = vec3( 0.0 );
  terrainNormal = vec3( 0.0 );
  terrainRoughness = 0.0;
  terrainAo = 0.0;
  // UVs run along +X and -Z, so the tangent frame is right-handed with the up normal.
  vec2 tile = vec2( vTerrainLocal.x, - vTerrainLocal.y );
  for ( int i = 0; i < TERRAIN_LAYERS; i ++ ) {
    float w = weights[ i ] / total;
    if ( w < 0.004 ) continue;
    vec3 uvw = vec3( tile * layerScale[ i ], float( i ) );
    terrainAlbedo += w * texture( layerAlbedo, uvw ).rgb * layerTint[ i ];
    vec3 n = texture( layerNormal, uvw ).xyz * 2.0 - 1.0;
    n.xy *= layerNormalScale[ i ];
    terrainNormal += w * n;
    vec2 surface = texture( layerSurface, uvw ).rg;
    terrainAo += w * surface.r;
    terrainRoughness += w * surface.g * layerRoughness[ i ];
  }
  terrainNormal = normalize( terrainNormal );
}`,
      )
      .replace(
        '#include <map_fragment>',
        `terrainBlend();
diffuseColor.rgb *= terrainAlbedo;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * terrainRoughness;')
      .replace(
        '#include <normal_fragment_maps>',
        `{
  vec3 tangent = normalize( vTerrainTangent - normal * dot( normal, vTerrainTangent ) );
  vec3 bitangent = cross( normal, tangent );
  normal = normalize( tangent * terrainNormal.x + bitangent * terrainNormal.y + normal * terrainNormal.z );
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if ( brushRadius > 0.0 ) {
  float d = distance( vTerrainLocal, brushCenter );
  float width = max( fwidth( d ) * 1.5, brushRadius * 0.012 );
  float ring = 1.0 - smoothstep( 0.0, width, abs( d - brushRadius ) );
  float inner = 1.0 - smoothstep( 0.0, width, abs( d - brushRadius * ( 1.0 - brushFalloff ) ) );
  float fill = ( 1.0 - smoothstep( brushRadius * ( 1.0 - brushFalloff ), brushRadius, d ) ) * 0.12;
  totalEmissiveRadiance += brushColor * ( ring * 0.9 + inner * 0.35 + fill );
}`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
reflectedLight.indirectDiffuse *= terrainAo;
reflectedLight.indirectSpecular *= terrainAo;`,
      );
  };
  material.customProgramCacheKey = () => `nox-terrain-${count}`;
  return { material, uniforms, setLayers };
}
