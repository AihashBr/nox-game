import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { atmosphere, clouds, foliageType, parseFormat, terrainResolutions, water, worldTime, type TerrainLayer, type World } from '@nox/formats';
import { z } from 'zod';
import { Heightfield } from '@nox/framework';
import { decodeHeights, decodeScatter, encodeHeights, encodeScatter, SplatMaps } from '@nox/framework/internal';
import { mapSlotOf, isDirectXNormal } from '@nox/editor-kit/textures';
import { addFoliage, addLayer, autoPaintAll, setResolution, setSize } from '@nox/world-editor/actions';
import { generateHills, paintLayer, randomGenerator, scatterAdd, scatterFill, sculpt, splatsForLayers, type Brush } from '@nox/world-editor/brush';
import { guessFoliage, SKY_PRESETS, WATER_PRESETS } from '@nox/world-editor/presets';
import { newFoliage, newLayer, newWorld, WorldStore } from '@nox/world-editor/store';
import { FORMAT_FOLDERS, gameSource, importFile, writeAsset } from './assets';
import { inspectModel } from './gltf';
import { decodePng, encodePng } from './png';
import type { Project } from './project';

const xz = z.tuple([z.number(), z.number()]);
const rect = z.tuple([z.number(), z.number(), z.number(), z.number()]).describe('[x0, z0, x1, z1]');
type XZ = z.infer<typeof xz>;

/** One step of `edit_world`. Coordinates are meters, [x, z], with the terrain centered on 0. */
export const worldOp = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('terrain'), size: z.number().gt(0).optional(), resolution: z.number().optional() }),
  z.strictObject({ op: z.literal('hills'), height: z.number(), scale: z.number().gt(0).optional(), seed: z.number().optional(), add: z.boolean().optional() }),
  z.strictObject({ op: z.literal('flatten'), height: z.number().optional() }),
  z.strictObject({ op: z.literal('sculpt'), mode: z.enum(['raise', 'lower', 'smooth', 'flatten', 'noise', 'erode']), at: xz, radius: z.number().gt(0), strength: z.number().min(0).max(1).optional(), seconds: z.number().gt(0).max(60).optional(), target: z.number().optional() }),
  z.strictObject({ op: z.literal('plateau'), rect, height: z.number().optional(), blend: z.number().min(0).optional() }),
  z.strictObject({ op: z.literal('road'), points: z.array(xz).min(2), width: z.number().gt(0).optional(), layer: z.string().optional(), flatten: z.boolean().optional(), blend: z.number().min(0).optional(), clear: z.boolean().optional() }),
  z.strictObject({
    op: z.literal('layer'),
    id: z.string(),
    name: z.string().optional(),
    textures: z.union([z.string(), z.array(z.string())]).optional(),
    color: z.string().optional(),
    size: z.number().gt(0).optional(),
    roughness: z.number().min(0).max(1).optional(),
    auto: z.strictObject({ slope: xz.optional(), height: xz.optional() }).nullable().optional(),
  }),
  z.strictObject({ op: z.literal('auto_paint') }),
  z.strictObject({ op: z.literal('paint'), layer: z.string(), at: xz, radius: z.number().gt(0), strength: z.number().min(0).max(1).optional() }),
  foliageType.omit({ id: true, model: true, count: true }).partial().extend({ op: z.literal('foliage'), id: z.string(), model: z.string().optional() }).strict(),
  z.strictObject({ op: z.literal('fill'), foliage: z.string(), rect: rect.optional(), seed: z.number().optional() }),
  z.strictObject({ op: z.literal('scatter'), foliage: z.string(), at: xz, radius: z.number().gt(0), strength: z.number().min(0).max(1).optional() }),
  z.strictObject({ op: z.literal('clear'), foliage: z.string(), rect: rect.optional(), at: xz.optional(), radius: z.number().gt(0).optional() }),
  z.strictObject({ op: z.literal('remove_foliage'), foliage: z.string() }),
  water
    .partial()
    .extend({ op: z.literal('water'), preset: z.enum(Object.keys(WATER_PRESETS) as [string, ...string[]]).optional() })
    .strict(),
  z.strictObject({ op: z.literal('sky'), preset: z.enum(Object.keys(SKY_PRESETS) as [string, ...string[]]) }),
  atmosphere.partial().extend({ op: z.literal('atmosphere') }).strict(),
  clouds.partial().extend({ op: z.literal('clouds') }).strict(),
  worldTime.partial().extend({ op: z.literal('time') }).strict(),
]);
export type WorldOp = z.infer<typeof worldOp>;

/** Steps that change world settings (merged over the current values). */
const SETTINGS: ReadonlySet<string> = new Set(['water', 'atmosphere', 'clouds', 'time']);

const folderOf = (project: Project, game: string): string => join(gameSource(project, game), FORMAT_FOLDERS.world);
const bufferOf = (bytes: Buffer): ArrayBuffer => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
const r2 = (value: number): number => Math.round(value * 100) / 100 + 0;

/** Reads a world and its heightmap, splat maps and scatter file. */
export function loadWorldFiles(project: Project, game: string, name: string): WorldStore {
  const dir = folderOf(project, game);
  const file = join(dir, `${name}.world.json`);
  if (!existsSync(file)) throw new Error(`No world "${name}" in ${project.relative(dir)}. Make it with make_world.`);
  const parsed = parseFormat('world', JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.ok) throw new Error(`${project.relative(file)} is invalid; fix it first.`);
  const world = parsed.value;
  const { terrain } = world;
  let heights: Float32Array = new Float32Array(terrain.resolution * terrain.resolution);
  if (terrain.heightmap !== undefined && existsSync(join(dir, terrain.heightmap))) {
    heights = decodeHeights(bufferOf(readFileSync(join(dir, terrain.heightmap))), terrain.resolution, terrain.heightRange);
  }
  let splats = SplatMaps.blank(512, terrain.layers.length);
  const maps = terrain.splatmaps.filter((path) => existsSync(join(dir, path))).map((path) => decodePng(readFileSync(join(dir, path))));
  const first = maps[0];
  if (first !== undefined && maps.every((map) => map.width === first.width && map.height === first.width)) {
    splats = splatsForLayers(new SplatMaps(first.width, maps.map((map) => map.rgba)), terrain.layers.length);
  }
  let scatter: Float32Array[] = world.foliage.map(() => new Float32Array(0));
  if (world.scatter !== undefined && existsSync(join(dir, world.scatter))) {
    scatter = decodeScatter(bufferOf(readFileSync(join(dir, world.scatter))), world.foliage.map((type) => type.count));
  }
  return new WorldStore(name, world, new Heightfield(terrain.size, terrain.resolution, heights), splats, scatter);
}

/** Writes a world: heightmap, splat maps, scatter file, then the JSON. */
export async function saveWorldFiles(project: Project, game: string, store: WorldStore): Promise<string> {
  const dir = folderOf(project, game);
  const name = store.fileName;
  const world: World = structuredClone(store.world);
  const { bytes, range } = encodeHeights(store.field.heights);
  writeFileSync(join(dir, `${name}.r16`), bytes);
  world.terrain.heightmap = `${name}.r16`;
  world.terrain.heightRange = range;
  const maps = world.terrain.layers.length === 0 ? [] : store.splats.data;
  world.terrain.splatmaps = maps.map((pixels, index) => {
    const path = `${name}-splat-${index + 1}.png`;
    const rgba = pixels.slice();
    for (let at = 3; at < rgba.length; at += 4) rgba[at] = 255;
    writeFileSync(join(dir, path), encodePng(store.splats.resolution, store.splats.resolution, rgba));
    return path;
  });
  world.foliage.forEach((type, index) => (type.count = (store.scatter[index]?.length ?? 0) / 4));
  if (world.foliage.length > 0) {
    writeFileSync(join(dir, `${name}.scatter.bin`), encodeScatter(world.foliage.map((_type, index) => store.scatter[index] ?? new Float32Array(0))));
    world.scatter = `${name}.scatter.bin`;
  } else {
    delete world.scatter;
  }
  return writeAsset(project, game, join(dir, `${name}.world.json`), world);
}

function layerIndex(store: WorldStore, id: string): number {
  const index = store.world.terrain.layers.findIndex((layer) => layer.id === id);
  if (index < 0) throw new Error(`No layer "${id}". Layers: ${store.world.terrain.layers.map((layer) => layer.id).join(', ') || '(none)'}. Add it with { "op": "layer", "id": "${id}", … }.`);
  return index;
}

function foliageIndex(store: WorldStore, id: string): number {
  const index = store.world.foliage.findIndex((type) => type.id === id);
  if (index < 0) throw new Error(`No foliage type "${id}". Types: ${store.world.foliage.map((type) => type.id).join(', ') || '(none)'}. Add it with { "op": "foliage", "id": "${id}", "model": … }.`);
  return index;
}

/** Distance from a point to a polyline, and the distance along it of the nearest point. */
function nearest(points: readonly XZ[], x: number, z: number): { distance: number; along: number } {
  let best = { distance: Infinity, along: 0 };
  let walked = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, az] = points[i] ?? [0, 0];
    const [bx, bz] = points[i + 1] ?? [0, 0];
    const dx = bx - ax;
    const dz = bz - az;
    const length = Math.hypot(dx, dz) || 1e-6;
    const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (length * length), 0), 1);
    const distance = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
    if (distance < best.distance) best = { distance, along: walked + t * length };
    walked += length;
  }
  return best;
}

const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = Math.min(Math.max((value - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Removes the instances of foliage types (all when `index` is null) where `inside` is true. */
function clearWhere(store: WorldStore, index: number | null, inside: (x: number, z: number) => boolean): number {
  let removed = 0;
  store.scatter = store.scatter.map((list, at) => {
    if (index !== null && at !== index) return list;
    const keep: number[] = [];
    for (let i = 0; i < list.length; i += 4) {
      if (inside(list[i] ?? 0, list[i + 1] ?? 0)) removed++;
      else keep.push(list[i] ?? 0, list[i + 1] ?? 0, list[i + 2] ?? 0, list[i + 3] ?? 1);
    }
    return keep.length === list.length ? list : new Float32Array(keep);
  });
  return removed;
}

/** Layer maps from a texture set in the worlds folder (`grass` → grass.png, grass-normal.png…) or from files. */
function layerMaps(project: Project, game: string, textures: string | string[]): Partial<TerrainLayer> {
  const dir = folderOf(project, game);
  let files: string[];
  if (typeof textures === 'string') {
    files = (existsSync(dir) ? readdirSync(dir) : []).filter((file) => /\.(png|jpe?g|webp)$/i.test(file) && (file.startsWith(`${textures}.`) || file.startsWith(`${textures}-`) || file.startsWith(`${textures}_`)) && !/-splat-\d+\.png$/.test(file));
    if (files.length === 0) throw new Error(`No texture set "${textures}" in ${project.relative(dir)} (files like ${textures}.png, ${textures}-normal.png). Pass the files as a list to copy them in.`);
  } else {
    files = textures.map((file) => importFile(project, game, FORMAT_FOLDERS.world, file));
  }
  const maps: Partial<TerrainLayer> = {};
  for (const file of files) {
    const slot = mapSlotOf(file) ?? 'map';
    if (slot === 'map' && maps.map === undefined) maps.map = file;
    else if (slot === 'normalMap') {
      maps.normalMap = file;
      if (isDirectXNormal(file)) maps.normalScale = -1;
    } else if (slot === 'roughnessMap' || slot === 'aoMap' || slot === 'ormMap') maps[slot] = file;
  }
  if (maps.map !== undefined) maps.color = '#ffffff';
  return maps;
}

/** Applies one operation; returns a line saying what it did. */
function apply(project: Project, game: string, store: WorldStore, step: WorldOp): string {
  const { field } = store;
  const size = field.size;
  const brush = (at: XZ, radius: number, strength = 0.5, falloff = 0.5): Brush => ({ x: at[0], z: at[1], radius, strength, falloff });
  switch (step.op) {
    case 'terrain': {
      if (step.size !== undefined) setSize(store, step.size);
      if (step.resolution !== undefined) {
        if (!(terrainResolutions as readonly number[]).includes(step.resolution)) throw new Error(`Resolution must be one of ${terrainResolutions.join(', ')}.`);
        setResolution(store, step.resolution);
      }
      return `terrain ${store.field.size} m, ${store.field.resolution}² heights`;
    }
    case 'hills': {
      const before = step.add === true ? field.heights.slice() : null;
      generateHills(field, step.height, step.scale ?? Math.max(size / 5, 40), step.seed ?? 1);
      if (before !== null) for (let i = 0; i < before.length; i++) field.heights[i] = (field.heights[i] ?? 0) + (before[i] ?? 0);
      return `hills up to ${step.height} m`;
    }
    case 'flatten':
      field.heights.fill(step.height ?? 0);
      return `flat at ${step.height ?? 0} m`;
    case 'sculpt': {
      const target = step.target ?? field.heightAt(step.at[0], step.at[1]);
      const steps = Math.max(Math.round((step.seconds ?? 1) * 30), 1);
      for (let i = 0; i < steps; i++) sculpt(field, brush(step.at, step.radius, step.strength ?? 0.5), step.mode, 1 / 30, { target, seed: 7 });
      return `${step.mode} at [${step.at.join(', ')}], r ${step.radius} m`;
    }
    case 'plateau': {
      const [x0, z0, x1, z1] = [Math.min(step.rect[0], step.rect[2]), Math.min(step.rect[1], step.rect[3]), Math.max(step.rect[0], step.rect[2]), Math.max(step.rect[1], step.rect[3])];
      const blend = step.blend ?? 10;
      let target = step.height;
      if (target === undefined) {
        let sum = 0;
        let count = 0;
        for (let row = 0; row < field.resolution; row++) {
          for (let col = 0; col < field.resolution; col++) {
            const [x, z] = field.toLocal(col, row);
            if (x >= x0 && x <= x1 && z >= z0 && z <= z1) {
              sum += field.heights[row * field.resolution + col] ?? 0;
              count++;
            }
          }
        }
        target = count > 0 ? sum / count : field.heightAt((x0 + x1) / 2, (z0 + z1) / 2);
      }
      for (let row = 0; row < field.resolution; row++) {
        for (let col = 0; col < field.resolution; col++) {
          const [x, z] = field.toLocal(col, row);
          const outside = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
          const weight = 1 - smoothstep(0, blend, outside);
          const at = row * field.resolution + col;
          if (weight > 0) field.heights[at] = (field.heights[at] ?? 0) + (target - (field.heights[at] ?? 0)) * weight;
        }
      }
      return `plateau [${step.rect.join(', ')}] at ${r2(target)} m`;
    }
    case 'road': {
      const points = step.points;
      if (points.length < 2) throw new Error('A road needs at least 2 points.');
      const width = step.width ?? 6;
      const blend = step.blend ?? 6;
      if (step.flatten !== false) {
        // Heights along the road, smoothed, so the road climbs gently.
        let total = 0;
        for (let i = 0; i + 1 < points.length; i++) total += Math.hypot((points[i + 1]?.[0] ?? 0) - (points[i]?.[0] ?? 0), (points[i + 1]?.[1] ?? 0) - (points[i]?.[1] ?? 0));
        const spacing = Math.max(field.spacing, 1);
        const samples = Math.max(Math.ceil(total / spacing), 1);
        const raw: number[] = [];
        for (let i = 0; i <= samples; i++) {
          const along = (i / samples) * total;
          let walked = 0;
          let point: XZ = points[0] ?? [0, 0];
          for (let j = 0; j + 1 < points.length; j++) {
            const a = points[j] ?? [0, 0];
            const b = points[j + 1] ?? [0, 0];
            const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (walked + length >= along || j + 2 === points.length) {
              const t = length > 0 ? Math.min(Math.max((along - walked) / length, 0), 1) : 0;
              point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
              break;
            }
            walked += length;
          }
          raw.push(field.heightAt(point[0], point[1]));
        }
        const reach = Math.max(Math.round(20 / spacing), 1);
        const profile = raw.map((_value, i) => {
          let sum = 0;
          let count = 0;
          for (let k = Math.max(i - reach, 0); k <= Math.min(i + reach, raw.length - 1); k++) {
            sum += raw[k] ?? 0;
            count++;
          }
          return sum / count;
        });
        const heightAlong = (along: number): number => {
          const at = (along / total) * samples;
          const i = Math.min(Math.floor(at), samples - 1);
          const t = at - i;
          return (profile[i] ?? 0) * (1 - t) + (profile[i + 1] ?? profile[i] ?? 0) * t;
        };
        for (let row = 0; row < field.resolution; row++) {
          for (let col = 0; col < field.resolution; col++) {
            const [x, z] = field.toLocal(col, row);
            const { distance, along } = nearest(points, x, z);
            if (distance > width / 2 + blend) continue;
            const weight = 1 - smoothstep(width / 2, width / 2 + blend, distance);
            const at = row * field.resolution + col;
            field.heights[at] = (field.heights[at] ?? 0) + (heightAlong(along) - (field.heights[at] ?? 0)) * weight;
          }
        }
      }
      if (step.layer !== undefined) {
        const index = layerIndex(store, step.layer);
        const layers = store.world.terrain.layers.length;
        for (let i = 0; i + 1 < points.length; i++) {
          const a = points[i] ?? [0, 0];
          const b = points[i + 1] ?? [0, 0];
          const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const stamps = Math.max(Math.ceil(length / (width / 4)), 1);
          for (let s = 0; s <= stamps; s++) {
            const t = s / stamps;
            paintLayer(store.splats, size, layers, index, brush([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], width / 2 + 0.5, 1, 0.35), 1);
          }
        }
        store.splats.update();
      }
      const removed = step.clear === false ? 0 : clearWhere(store, null, (x, z) => nearest(points, x, z).distance < width / 2 + 0.5);
      return `road of ${points.length} points, ${width} m wide${step.layer === undefined ? '' : `, painted ${step.layer}`}${removed > 0 ? `, ${removed} foliage instances removed` : ''}`;
    }
    case 'layer': {
      const existing = store.world.terrain.layers.findIndex((layer) => layer.id === step.id);
      const values: Partial<TerrainLayer> = {
        ...(step.textures === undefined ? {} : layerMaps(project, game, step.textures)),
        ...(step.name === undefined ? {} : { name: step.name }),
        ...(step.color === undefined ? {} : { color: step.color }),
        ...(step.size === undefined ? {} : { size: step.size }),
        ...(step.roughness === undefined ? {} : { roughness: step.roughness }),
        ...(step.auto === undefined || step.auto === null ? {} : { auto: { slope: step.auto.slope ?? [0, 90], height: step.auto.height ?? [-10000, 10000] } }),
      };
      if (existing >= 0) {
        const layer = store.world.terrain.layers[existing];
        if (layer !== undefined) {
          Object.assign(layer, values);
          if (step.auto === null) delete layer.auto;
        }
        return `layer ${step.id} updated`;
      }
      if (store.world.terrain.layers.length >= 9) throw new Error('A terrain has at most 9 layers.');
      addLayer(store, newLayer(step.id, step.name ?? step.id.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase()), values));
      return `layer ${step.id} added (#${store.world.terrain.layers.length})`;
    }
    case 'auto_paint':
      autoPaintAll(store);
      return 'painted by the layer rules';
    case 'paint': {
      paintLayer(store.splats, size, store.world.terrain.layers.length, layerIndex(store, step.layer), brush(step.at, step.radius, step.strength ?? 1, 0.4), 1);
      store.splats.update();
      return `painted ${step.layer} at [${step.at.join(', ')}]`;
    }
    case 'foliage': {
      const { id, model, ...settings } = step;
      Reflect.deleteProperty(settings, 'op');
      const existing = store.world.foliage.findIndex((type) => type.id === id);
      if (existing >= 0) {
        const type = store.world.foliage[existing];
        if (type !== undefined) Object.assign(type, settings, model === undefined ? {} : { model: importFile(project, game, FORMAT_FOLDERS.world, model) });
        return `foliage ${id} updated`;
      }
      if (model === undefined) throw new Error(`New foliage type "${id}" needs a model.`);
      const file = importFile(project, game, FORMAT_FOLDERS.world, model);
      const info = inspectModel(join(folderOf(project, game), file));
      const [x, y, z] = info.size;
      const guess = guessFoliage(basename(file), { x, y, z });
      const { layers, ...values } = settings;
      const known = store.world.terrain.layers.map((layer) => layer.id);
      const unknown = (layers ?? []).filter((layer) => !known.includes(layer));
      if (unknown.length > 0) throw new Error(`Unknown layer ${unknown.join(', ')}. Layers: ${known.join(', ') || '(none)'}.`);
      addFoliage(store, newFoliage(id, settings.name ?? id.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase()), file, { ...guess, ...values }));
      const type = store.world.foliage.at(-1);
      if (type !== undefined && layers !== undefined) type.layers = layers;
      return `foliage ${id} added (${file}, ${r2(y)} m tall, density ${type?.density ?? '?'}/m², spacing ${type?.spacing ?? '?'} m)`;
    }
    case 'fill': {
      const index = foliageIndex(store, step.foliage);
      const type = store.world.foliage[index];
      if (type === undefined) return '';
      const context = { field, splats: store.splats, layerIds: store.world.terrain.layers.map((layer) => layer.id), type, random: randomGenerator(step.seed ?? 1) };
      const rect = step.rect;
      const area = rect === undefined ? undefined : { x0: rect[0], z0: rect[1], x1: rect[2], z1: rect[3] };
      const inside = (x: number, z: number): boolean => area === undefined || (x >= Math.min(area.x0, area.x1) && x <= Math.max(area.x0, area.x1) && z >= Math.min(area.z0, area.z1) && z <= Math.max(area.z0, area.z1));
      clearWhere(store, index, inside);
      const others = store.scatter[index] ?? new Float32Array(0);
      const added = scatterFill(context, 400000, area, others);
      const list = new Float32Array(others.length + added.length);
      list.set(others);
      list.set(added, others.length);
      store.scatter[index] = list;
      const why = added.length > 0 ? '' : ` (its rules leave no room: max slope ${type.maxSlope}°${type.layers.length > 0 ? `, only where ${type.layers.join(' / ')} is the strongest layer` : ''})`;
      return `${step.foliage}: ${(added.length / 4).toLocaleString('en')} instances ${rect === undefined ? 'over the terrain' : `in [${rect.join(', ')}]`}${why}`;
    }
    case 'scatter': {
      const index = foliageIndex(store, step.foliage);
      const type = store.world.foliage[index];
      if (type === undefined) return '';
      const context = { field, splats: store.splats, layerIds: store.world.terrain.layers.map((layer) => layer.id), type, random: randomGenerator(Math.round(step.at[0] * 31 + step.at[1] * 17)) };
      const before = (store.scatter[index]?.length ?? 0) / 4;
      let list = store.scatter[index] ?? new Float32Array(0);
      for (let i = 0; i < 30; i++) list = scatterAdd(list, context, brush(step.at, step.radius, step.strength ?? 1, 0.4), 1 / 10);
      store.scatter[index] = list;
      return `${step.foliage}: +${list.length / 4 - before} around [${step.at.join(', ')}]`;
    }
    case 'clear': {
      const index = step.foliage === 'all' ? null : foliageIndex(store, step.foliage);
      const { rect, at, radius } = step;
      const removed = clearWhere(store, index, (x, z) => {
        if (rect !== undefined) return x >= Math.min(rect[0], rect[2]) && x <= Math.max(rect[0], rect[2]) && z >= Math.min(rect[1], rect[3]) && z <= Math.max(rect[1], rect[3]);
        if (at !== undefined) return Math.hypot(x - at[0], z - at[1]) <= (radius ?? 10);
        return true;
      });
      return `${removed.toLocaleString('en')} ${step.foliage === 'all' ? 'foliage' : step.foliage} instances removed`;
    }
    case 'remove_foliage': {
      const index = foliageIndex(store, step.foliage);
      store.world.foliage.splice(index, 1);
      store.scatter.splice(index, 1);
      return `foliage type ${step.foliage} removed`;
    }
    case 'water': {
      const { op, preset, ...values } = step;
      // A preset first, then the values given with it on top (level and enabled are kept).
      Object.assign(store.world.water, preset === undefined ? {} : WATER_PRESETS[preset], values);
      return `${op}: ${preset === undefined ? '' : `"${preset}" look, `}${JSON.stringify(values)}`;
    }
    case 'sky': {
      const look = SKY_PRESETS[step.preset];
      if (look === undefined) throw new Error(`Unknown sky preset "${step.preset}".`);
      Object.assign(store.world.atmosphere, look.atmosphere);
      Object.assign(store.world.clouds, look.clouds);
      return `sky: "${step.preset}" (atmosphere and clouds)`;
    }
    case 'atmosphere':
    case 'clouds':
    case 'time': {
      const { op, ...values } = step;
      Object.assign(store.world[op], values);
      return `${op}: ${JSON.stringify(values)}`;
    }
  }
}

/** Runs operations on a world (made first when `create` is set) and saves it. */
export async function editWorld(project: Project, game: string, name: string, ops: readonly unknown[], create?: { label?: string; size?: number; resolution?: number }): Promise<string> {
  let store: WorldStore;
  if (create !== undefined) {
    if (existsSync(join(folderOf(project, game), `${name}.world.json`))) throw new Error(`World "${name}" exists; use edit_world.`);
    const size = create.size ?? 512;
    const resolution = create.resolution ?? 257;
    if (!(terrainResolutions as readonly number[]).includes(resolution)) throw new Error(`Resolution must be one of ${terrainResolutions.join(', ')}.`);
    const world = newWorld(create.label ?? name.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase()), { terrain: { size, resolution } });
    // Without layer steps the world starts with a plain ground layer; with them, the first is the base.
    const layered = ops.some((step) => typeof step === 'object' && step !== null && 'op' in step && step.op === 'layer');
    if (!layered) world.terrain.layers.push(newLayer('ground', 'Ground', { color: '#6f8a4e' }));
    store = new WorldStore(name, world, new Heightfield(size, resolution), SplatMaps.blank(512, layered ? 0 : 1), []);
  } else {
    store = loadWorldFiles(project, game, name);
  }
  const steps: WorldOp[] = ops.map((raw, index) => {
    const parsed = worldOp.safeParse(raw);
    if (!parsed.success) throw new Error(`Step ${index + 1} is invalid, nothing was saved:\n${parsed.error.issues.map((issue) => `- ${issue.path.join('.') || '(step)'}: ${issue.message}`).join('\n')}`);
    // Zod fills the defaults of partial settings in; keep only what the step gave, so
    // {op: "water", level: 2} changes the level and nothing else.
    if (SETTINGS.has(parsed.data.op) && typeof raw === 'object' && raw !== null) {
      for (const key of Object.keys(parsed.data)) if (!Object.hasOwn(raw, key)) delete (parsed.data as Record<string, unknown>)[key];
    }
    return parsed.data;
  });
  const done: string[] = [];
  for (const [index, step] of steps.entries()) {
    try {
      done.push(apply(project, game, store, step));
    } catch (error) {
      throw new Error(`Step ${index + 1} (${step.op}) failed, nothing was saved: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }
  const written = await saveWorldFiles(project, game, store);
  return [`Saved ${written}.`, ...done.map((line) => `- ${line}`), describeWorld(store, { map: false })].join('\n');
}

/**
 * A compact picture of a world in text: terrain, height range, layers and their share, foliage
 * counts, water, sky, and optionally a coarse map of heights (and of the strongest layer).
 */
export function describeWorld(store: WorldStore, options: { map?: boolean; cells?: number } = {}): string {
  const { world, field, splats } = store;
  const [low, high] = field.range();
  const layers = world.terrain.layers;
  const lines: string[] = [];
  lines.push(`${store.fileName}: ${field.size} m terrain (${field.resolution}² heights, ${r2(field.spacing)} m apart; x and z from ${-field.size / 2} to ${field.size / 2}, north = -z), heights ${r2(low)} to ${r2(high)} m${world.water.enabled ? `, water at ${world.water.level} m` : ''}`);
  // Share of each layer (strongest per pixel).
  const share = new Array<number>(layers.length).fill(0);
  const step = Math.max(Math.floor(splats.resolution / 128), 1);
  let samples = 0;
  for (let y = 0; y < splats.resolution; y += step) {
    for (let x = 0; x < splats.resolution; x += step) {
      let best = 0;
      let bestWeight = -1;
      for (let layer = 0; layer < layers.length; layer++) {
        const weight = splats.weight(layer, x, y);
        if (weight > bestWeight) {
          best = layer;
          bestWeight = weight;
        }
      }
      share[best] = (share[best] ?? 0) + 1;
      samples++;
    }
  }
  if (layers.length > 0) {
    lines.push(
      `layers: ${layers
        .map((layer, index) => `${layer.id} ${Math.round(((share[index] ?? 0) / Math.max(samples, 1)) * 100)}%${layer.map === undefined ? ` (${layer.color})` : ''}${layer.auto === undefined ? '' : ` auto: slope ${layer.auto.slope.join('–')}°${layer.auto.height[0] <= -10000 && layer.auto.height[1] >= 10000 ? '' : `, height ${layer.auto.height[0] <= -10000 ? 'below' : layer.auto.height[0]}…${layer.auto.height[1] >= 10000 ? 'up' : layer.auto.height[1]} m`}`}`)
        .join('; ')}`,
    );
  }
  if (world.foliage.length > 0) lines.push(`foliage: ${world.foliage.map((type, index) => `${type.id} ${((store.scatter[index]?.length ?? 0) / 4).toLocaleString('en')} (${type.model}, ${type.density}/m²${type.layers.length > 0 ? ` on ${type.layers.join('/')}` : ''})`).join('; ')}`);
  lines.push(`sky: ${world.time.fixed ? `fixed at ${world.time.hour} h` : `starts ${world.time.hour} h, day of ${world.time.dayMinutes} min`}; clouds ${world.clouds.enabled ? `${world.clouds.coverage} coverage` : 'off'}; fog ${world.atmosphere.fog}`);
  if (options.map === true) {
    const cells = options.cells ?? 12;
    const cell = field.size / cells;
    const centers = Array.from({ length: cells }, (_v, i) => -field.size / 2 + cell * (i + 0.5));
    const pad = (text: string, width: number): string => text.padStart(width);
    lines.push(`heights (m) at cell centers, ${r2(cell)} m cells; rows = z, columns = x${world.water.enabled ? '; ~ = under water' : ''}:`);
    lines.push(`${pad('z\\x', 6)}${centers.map((x) => pad(String(Math.round(x)), 6)).join('')}`);
    for (const z of centers) {
      lines.push(`${pad(String(Math.round(z)), 6)}${centers.map((x) => {
        const height = field.heightAt(x, z);
        return pad(`${Math.round(height)}${world.water.enabled && height < world.water.level ? '~' : ''}`, 6);
      }).join('')}`);
    }
    if (layers.length > 1) {
      lines.push(`strongest layer per cell (${layers.map((layer, index) => `${String.fromCharCode(65 + index)} = ${layer.id}`).join(', ')}):`);
      for (const z of centers) {
        lines.push(`${pad(String(Math.round(z)), 6)}  ${centers.map((x) => String.fromCharCode(65 + splats.strongestAt(x, z, field.size, layers.length))).join(' ')}`);
      }
    }
  }
  return lines.join('\n');
}
