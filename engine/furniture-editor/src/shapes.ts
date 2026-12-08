import type { ColliderShapeData, Furniture, FurnitureCategory, InteractionZone, Vec3 } from '@nox/formats';

/**
 * Rules of the furniture editor shared with the AI tools (`@nox/cli`): fitting an item to its
 * model, collider shapes and interaction zone presets. No DOM or WebGL here (it runs in Node).
 */

const round = (value: number): number => Math.round(value * 100) / 100 + 0;

/** The parts of an item the presets read. */
export type FurnitureSize = Pick<Furniture, 'footprint' | 'height'>;

/**
 * Fits an item to the bounds of its model (as placed with the current model offset): the footprint
 * and height become the model's size, and the offset moves its bottom center to the origin.
 */
export function fitToBounds(min: Vec3, max: Vec3, modelOffset: Vec3): Pick<Furniture, 'footprint' | 'height' | 'modelOffset'> {
  const center = [(min[0] + max[0]) / 2, (min[2] + max[2]) / 2] as const;
  return {
    footprint: [Math.max(round(max[0] - min[0]), 0.05), Math.max(round(max[2] - min[2]), 0.05)],
    height: Math.max(round(max[1] - min[1]), 0.05),
    modelOffset: [round(modelOffset[0] - center[0]), round(modelOffset[1] - min[1]), round(modelOffset[2] - center[1])],
  };
}

/** A collider of a shape that fills a box (min/max corners in item space). */
export function colliderFromBox(shape: ColliderShapeData['shape'], min: Vec3, max: Vec3): ColliderShapeData {
  const size: Vec3 = [round(max[0] - min[0]), round(max[1] - min[1]), round(max[2] - min[2])];
  const position: Vec3 = [round((min[0] + max[0]) / 2), round((min[1] + max[1]) / 2), round((min[2] + max[2]) / 2)];
  if (shape === 'box') return { shape, position, size, rotation: 0 };
  const diameter = round(Math.max(size[0], size[2]));
  if (shape === 'sphere') {
    const all = round(Math.max(diameter, size[1]));
    return { shape, position, size: [all, all, all], rotation: 0 };
  }
  return { shape, position, size: [diameter, Math.max(size[1], shape === 'capsule' ? diameter : 0.01), diameter], rotation: 0 };
}

/** A collider filling the item's footprint × height. */
export function footprintCollider(item: FurnitureSize, shape: ColliderShapeData['shape'] = 'box'): ColliderShapeData {
  const [width, depth] = item.footprint;
  return colliderFromBox(shape, [-width / 2, 0, -depth / 2], [width / 2, item.height, depth / 2]);
}

/**
 * Keeps a collider's size consistent with its shape: round shapes have one diameter (X and Z
 * equal), spheres the same size on every axis. Sizes are at least 1 cm.
 */
export function normalizeCollider(collider: ColliderShapeData): void {
  const size = collider.size.map((value) => Math.max(round(Math.abs(value)), 0.01)) as Vec3;
  if (collider.shape === 'sphere') collider.size = [size[0], size[0], size[0]];
  else if (collider.shape === 'cylinder' || collider.shape === 'capsule') collider.size = [size[0], Math.max(size[1], collider.shape === 'capsule' ? size[0] : 0.01), size[0]];
  else collider.size = size;
}

/** Round zones have one diameter: X and Z equal. */
export function normalizeZone(zone: InteractionZone): void {
  const size = zone.size.map((value) => Math.max(round(Math.abs(value)), 0.05)) as Vec3;
  zone.size = zone.shape === 'round' ? [size[0], size[1], size[0]] : size;
}

export const zonePresetNames = ['front', 'around', 'seat', 'bed', 'walk-in'] as const;
export type ZonePresetName = (typeof zonePresetNames)[number];

interface ZonePreset {
  label: string;
  description: string;
  action: string;
  prompt: string;
  make(item: FurnitureSize): Pick<InteractionZone, 'shape' | 'position' | 'size' | 'rotation' | 'trigger' | 'facing' | 'anchor'>;
}

/** Zone presets: where the area goes around the item. */
export const ZONE_PRESETS: Readonly<Record<ZonePresetName, ZonePreset>> = {
  front: {
    label: 'In front',
    description: 'A box in front of the item (a bookshelf, a cupboard, a stove).',
    action: 'use',
    prompt: 'Use',
    make: ({ footprint: [width, depth] }) => ({
      shape: 'box',
      position: [0, 0, round(depth / 2 + 0.45)],
      size: [round(Math.max(width, 0.8)), 2, 0.9],
      rotation: 0,
      trigger: 'press',
      facing: 90,
      anchor: undefined,
    }),
  },
  around: {
    label: 'All around',
    description: 'A circle around the item, usable from any side (a lamp, a plant, a well).',
    action: 'use',
    prompt: 'Use',
    make: ({ footprint: [width, depth] }) => {
      const diameter = round(Math.max(width, depth) + 1.4);
      return { shape: 'round', position: [0, 0, 0], size: [diameter, 2, diameter], rotation: 0, trigger: 'press', facing: 90, anchor: undefined };
    },
  },
  seat: {
    label: 'Seat',
    description: 'In front, with an anchor on the seat where the character sits facing out (chairs, sofas, benches).',
    action: 'sit',
    prompt: 'Sit',
    make: ({ footprint: [width, depth], height }) => ({
      shape: 'box',
      position: [0, 0, round(depth / 2 + 0.4)],
      size: [round(Math.max(width, 0.8)), 2, 0.8],
      rotation: 0,
      trigger: 'press',
      facing: 120,
      anchor: { position: [0, round(Math.min(0.45, height * 0.5)), round(depth * 0.1)], rotation: 0 },
    }),
  },
  bed: {
    label: 'Bed',
    description: 'Beside the item (+X side), with an anchor on top where the character lies down.',
    action: 'sleep',
    prompt: 'Sleep',
    make: ({ footprint: [width, depth], height }) => ({
      shape: 'box',
      position: [round(width / 2 + 0.45), 0, 0],
      size: [0.9, 2, round(Math.max(depth * 0.7, 0.8))],
      rotation: 0,
      trigger: 'press',
      facing: 120,
      anchor: { position: [0, round(Math.min(height, 0.6)), 0], rotation: 180 },
    }),
  },
  'walk-in': {
    label: 'Walk in',
    description: 'Over the item; the script runs as soon as the player steps in, no key (a rug that plays a sound, a pressure plate).',
    action: 'step-on',
    prompt: '',
    make: ({ footprint: [width, depth] }) => ({
      shape: 'box',
      position: [0, 0, 0],
      size: [round(width + 0.4), 2, round(depth + 0.4)],
      rotation: 0,
      trigger: 'enter',
      facing: 180,
      anchor: undefined,
    }),
  },
};

/** The zone an item of a category usually has (none for decoration). */
export function suggestedZone(category: FurnitureCategory, name = ''): { preset: ZonePresetName; action: string; label: string } | null {
  const lower = name.toLowerCase();
  if (/book|shelf|shelves/.test(lower)) return { preset: 'front', action: 'read', label: 'Read' };
  if (/tv|television|radio|computer|monitor/.test(lower)) return { preset: 'front', action: 'use', label: 'Turn on' };
  const byCategory: Partial<Record<FurnitureCategory, { preset: ZonePresetName; action: string; label: string }>> = {
    seating: { preset: 'seat', action: 'sit', label: 'Sit' },
    beds: { preset: 'bed', action: 'sleep', label: 'Sleep' },
    storage: { preset: 'front', action: 'open', label: 'Open' },
    kitchen: { preset: 'front', action: 'use', label: 'Use' },
    bathroom: { preset: 'front', action: 'use', label: 'Use' },
    electronics: { preset: 'front', action: 'use', label: 'Use' },
    lighting: { preset: 'around', action: 'toggle-light', label: 'Switch' },
  };
  return byCategory[category] ?? null;
}

/** `base`, or `base-2`, `base-3`… if taken. */
export function uniqueId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base}-${index}`)) index++;
  return `${base}-${index}`;
}

/** A new zone from a preset, with an id not used by the item's other zones. */
export function makeZone(
  preset: ZonePresetName,
  item: FurnitureSize & Pick<Furniture, 'interactions'>,
  options: { action?: string; label?: string; id?: string } = {},
): InteractionZone {
  const spec = ZONE_PRESETS[preset];
  const action = options.action ?? spec.action;
  const shape = spec.make(item);
  const zone: InteractionZone = {
    id: uniqueId(options.id ?? action, item.interactions.map((other) => other.id)),
    action,
    label: options.label ?? spec.prompt,
    ...shape,
    priority: 0,
    data: {},
  };
  if (shape.anchor === undefined) delete zone.anchor;
  return zone;
}

/** Interaction scripts most games start with; suggested in the action field. */
export const COMMON_ACTIONS: readonly string[] = ['use', 'open', 'read', 'sit', 'sleep', 'look', 'take', 'talk', 'toggle-light', 'step-on'];
