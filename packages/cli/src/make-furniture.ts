import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFormat, describeIssues, type ColliderShapeData, type Furniture, type PropertyValue } from '@nox/formats';
import { guessCategory } from '@nox/building-editor/presets';
import { colliderFromBox, footprintCollider, makeZone, suggestedZone, ZONE_PRESETS, type ZonePresetName } from '@nox/furniture-editor/shapes';
import { assetFile, FORMAT_FOLDERS, gameSource, importFile, writeAsset } from './assets';
import { inspectModel } from './gltf';
import type { Project } from './project';

export interface FurnitureOptions {
  model: string;
  label?: string;
  category?: Furniture['category'];
  placement?: Furniture['placement'];
  /** Lamps: a point light (default for the lighting category). */
  light?: boolean;
  collision?: boolean;
  /**
   * Solid shapes: `"footprint"` (one box, the default the game uses when there are none),
   * `"round"` (one upright cylinder around the model, for round tables and plants) or a list of
   * shapes in item space.
   */
  colliders?: 'footprint' | 'round' | Partial<ColliderShapeData>[];
  /** Interaction areas: `"auto"` adds the usual one for the item (sit, sleep, read, open…). */
  zones?: 'auto' | readonly ZoneOptions[];
}

/** An interaction area made from a preset of the furniture editor. */
export interface ZoneOptions {
  preset: ZonePresetName;
  action?: string;
  label?: string;
  id?: string;
  data?: Record<string, PropertyValue>;
  /** Overrides of the preset's placement. */
  position?: [number, number, number];
  size?: [number, number, number];
  rotation?: number;
  trigger?: 'press' | 'enter';
  facing?: number;
  priority?: number;
}

/** Adds the zones to an item, as the furniture editor's presets do. Returns one line per zone. */
function addZones(item: Furniture, zones: 'auto' | readonly ZoneOptions[], name: string): string[] {
  const list: ZoneOptions[] =
    zones === 'auto'
      ? (() => {
          const suggestion = suggestedZone(item.category, name);
          return suggestion === null ? [] : [{ preset: suggestion.preset, action: suggestion.action, label: suggestion.label }];
        })()
      : [...zones];
  return list.map((options) => {
    if (!Object.hasOwn(ZONE_PRESETS, options.preset)) throw new Error(`Unknown zone preset "${options.preset}". Use one of: ${Object.keys(ZONE_PRESETS).join(', ')}.`);
    const zone = makeZone(options.preset, item, {
      ...(options.action === undefined ? {} : { action: options.action }),
      ...(options.label === undefined ? {} : { label: options.label }),
      ...(options.id === undefined ? {} : { id: options.id }),
    });
    const placement = ['data', 'position', 'size', 'rotation', 'trigger', 'facing', 'priority'] as const;
    for (const key of placement) if (options[key] !== undefined) Object.assign(zone, { [key]: options[key] });
    item.interactions.push(zone);
    return `area "${zone.id}" (${ZONE_PRESETS[options.preset].label.toLowerCase()}, ${zone.shape} ${zone.size.join(' × ')} m at ${zone.position.join(', ')}${
      zone.anchor === undefined ? '' : `, anchor at ${zone.anchor.position.join(', ')}`}) runs interactions/${zone.action}.interaction.ts`;
  });
}

const round = (value: number): number => Math.round(value * 100) / 100 + 0;

/**
 * Makes a `*.furniture.json` catalog item from a model, as the building editor's import does: the
 * footprint and height from the model's bounds, the model moved so its bottom center is the
 * origin, the category and placement guessed from the name, and a light for lamps.
 */
export async function makeFurniture(project: Project, game: string, name: string, options: FurnitureOptions): Promise<string> {
  const folder = FORMAT_FOLDERS.furniture;
  const model = importFile(project, game, folder, options.model);
  const info = inspectModel(join(gameSource(project, game), folder, model));
  const largest = Math.max(...info.size);
  const scale = largest > 50 ? 0.01 : 1;
  const [sx, sy, sz] = info.size.map((value) => value * scale) as [number, number, number];
  const guess = guessCategory(name);
  const category = options.category ?? guess.category;
  const placement = options.placement ?? (options.category === undefined ? guess.placement : 'floor');
  const center = [(info.min[0] + info.max[0]) / 2, (info.min[2] + info.max[2]) / 2].map((value) => value * scale) as [number, number];
  const lamp = options.light ?? category === 'lighting';
  const raw: Record<string, unknown> = {
    format: 'nox.furniture',
    version: 1,
    name: options.label ?? name.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase()),
    model,
    category,
    placement,
    footprint: [Math.max(round(sx), 0.05), Math.max(round(sz), 0.05)],
    height: Math.max(round(sy), 0.05),
    modelOffset: [round(-center[0]), round(-info.min[1] * scale), round(-center[1])],
    scale,
    collision: options.collision ?? (placement === 'floor' && category !== 'decor'),
    ...(lamp ? { light: { color: '#ffd9a0', intensity: 4, distance: 6, offset: [0, placement === 'ceiling' ? 0 : round(sy * 0.85), 0], shadows: false } } : {}),
  };
  const parsed = parseFormat('furniture', raw);
  if (!parsed.ok) throw new Error(describeIssues(parsed.issues));
  const value = parsed.value;
  const notes: string[] = [];
  if (options.colliders === 'round') {
    const [width, depth] = value.footprint;
    value.colliders = [colliderFromBox('cylinder', [-width / 2, 0, -depth / 2], [width / 2, value.height, depth / 2])];
    notes.push('one upright cylinder as its solid shape');
  } else if (Array.isArray(options.colliders)) {
    value.colliders = options.colliders.map((shape) => ({ ...footprintCollider(value, shape.shape ?? 'box'), ...shape }));
    notes.push(`${value.colliders.length} solid shapes`);
  }
  if (options.zones !== undefined) notes.push(...addZones(value, options.zones, name));
  const written = await writeAsset(project, game, assetFile(project, game, 'furniture', name), value);
  return `Wrote ${written}: ${category}, ${placement}, ${round(sx)} × ${round(sz)} m, ${round(sy)} m tall${lamp ? ', with a light' : ''}${scale === 1 ? '' : ', scale 0.01 (centimeter model)'}. Its front must face +Z (else set modelRotation).${
    notes.length === 0 ? '' : `\n${notes.join('\n')}`}`;
}

/**
 * Adds interaction areas to an existing `*.furniture.json` from the furniture editor's presets
 * (`front`, `around`, `seat`, `bed`, `walk-in`; `"auto"`: the usual one for the item).
 */
export async function addFurnitureZones(project: Project, game: string, name: string, zones: 'auto' | readonly ZoneOptions[]): Promise<string> {
  const file = assetFile(project, game, 'furniture', name);
  if (!existsSync(file)) throw new Error(`buildings/${name}.furniture.json does not exist (make it with make_furniture).`);
  const parsed = parseFormat('furniture', JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.ok) throw new Error(describeIssues(parsed.issues));
  const lines = addZones(parsed.value, zones, name);
  if (lines.length === 0) return `Nothing added: no usual interaction for a ${parsed.value.category} item; give zones with a preset.`;
  const written = await writeAsset(project, game, file, parsed.value);
  return `Wrote ${written}:\n${lines.join('\n')}\nScripts go in src/game/interactions/<action>.interaction.ts (a class extending Interaction).`;
}
