import { z } from 'zod';
import { assetHeader, assetPath, color, vec2, vec3 } from './common';
import { checkZoneIds, colliderShape, interactionZone } from './interaction';

/**
 * A PBR material (metallic-roughness, like glTF). Texture paths are relative to the building file.
 * Building geometry has texture coordinates in meters, so `repeat` is "times per meter".
 */
export const material = z.strictObject({
  label: z.string().optional().meta({ description: 'Name shown in the editor.' }),
  color: color.default('#ffffff').meta({ description: 'Base color; multiplies the color map.' }),
  map: assetPath.optional().meta({ description: 'Color (albedo / base color) texture.' }),
  normalMap: assetPath.optional().meta({ description: 'Tangent-space normal map (OpenGL style; use normalScale [1, -1] for DirectX maps).' }),
  normalScale: vec2.default([1, 1]),
  roughnessMap: assetPath.optional().meta({ description: 'Roughness in the green channel (a grayscale image works).' }),
  metalnessMap: assetPath.optional().meta({ description: 'Metalness in the blue channel (a grayscale image works).' }),
  ormMap: assetPath.optional().meta({
    description: 'Packed map (glTF style): ambient occlusion in red, roughness in green, metalness in blue. Used for the three when they are not set on their own.',
  }),
  aoMap: assetPath.optional().meta({ description: 'Ambient occlusion in the red channel.' }),
  aoIntensity: z.number().min(0).default(1),
  bumpMap: assetPath.optional().meta({ description: 'Height / displacement image, used as a bump map (white = high).' }),
  bumpScale: z.number().default(1),
  emissive: color.default('#000000').meta({ description: 'Light the surface gives off (black = none).' }),
  emissiveMap: assetPath.optional(),
  emissiveIntensity: z.number().min(0).default(1),
  roughness: z.number().min(0).max(1).default(0.8),
  metalness: z.number().min(0).max(1).default(0),
  opacity: z.number().min(0).max(1).default(1).meta({ description: 'Below 1 the surface is see-through (glass).' }),
  repeat: vec2.default([1, 1]).meta({ description: 'Texture repeats per meter.' }),
  rotation: z.number().default(0).meta({ description: 'Texture rotation, degrees.' }),
});
export type Material = z.infer<typeof material>;

export const openingTypes = ['door', 'window', 'opening'] as const;

export const opening = z.strictObject({
  type: z.enum(openingTypes),
  offset: z.number().min(0).meta({ description: 'Distance from the wall start to the opening center, meters.' }),
  width: z.number().gt(0),
  height: z.number().gt(0),
  sill: z.number().min(0).default(0).meta({ description: 'Height of the bottom edge (windows).' }),
  model: assetPath.optional().meta({ description: 'Door/window model placed in the opening instead of the built-in one.' }),
  frame: z.string().optional().meta({ description: 'Material id of the built-in frame and door leaf.' }),
  panes: z.tuple([z.int().min(1).max(8), z.int().min(1).max(8)]).default([2, 1]).meta({ description: 'Built-in windows: columns and rows of glass panes.' }),
  openable: z.boolean().default(true).meta({ description: 'Doors: can be opened at runtime.' }),
  flip: z.boolean().default(false).meta({ description: 'Doors: open towards the right side of the wall instead of the left.' }),
  hingeAtEnd: z.boolean().default(false).meta({ description: 'Doors: hinge on the side nearer the wall end.' }),
});
export type Opening = z.infer<typeof opening>;

/**
 * A straight wall on the floor plan. Its faces are named as seen walking from `start` to `end`:
 * `left` and `right`.
 */
export const wall = z.strictObject({
  id: z.string().min(1),
  start: vec2.meta({ description: 'Floor plan point [x, z], meters.' }),
  end: vec2,
  thickness: z.number().gt(0).default(0.2),
  height: z.number().gt(0).optional().meta({ description: 'Defaults to the floor height.' }),
  left: z.string().optional().meta({ description: 'Material id of the face on the left (walking from start to end).' }),
  right: z.string().optional().meta({ description: 'Material id of the face on the right.' }),
  openings: z.array(opening).default([]),
});
export type Wall = z.infer<typeof wall>;

/** An area with a floor (and a ceiling), usually enclosed by walls. */
export const room = z.strictObject({
  id: z.string().min(1),
  name: z.string().default(''),
  points: z.array(vec2).min(3).meta({ description: 'Outline on the floor plan, [x, z] meters, in order.' }),
  floor: z.string().optional().meta({ description: 'Floor material id (defaults to the level floor material).' }),
  ceiling: z.string().optional().meta({ description: 'Ceiling material id (defaults to the level ceiling material).' }),
});
export type Room = z.infer<typeof room>;

/** A piece of furniture or decoration from the catalog (`<item>.furniture.json`). */
export const furniturePlacement = z.strictObject({
  item: z.string().min(1).meta({ description: 'Name of the furniture file: "sofa" for sofa.furniture.json.' }),
  position: vec3.meta({ description: '[x, height above the level floor, z], meters.' }),
  rotation: z.number().default(0).meta({ description: 'Turn around the vertical axis, degrees.' }),
  tint: color.optional().meta({ description: 'Multiplies the colors of the model.' }),
});
export type FurniturePlacement = z.infer<typeof furniturePlacement>;

/** Straight stairs from this level to the next one. */
export const stairs = z.strictObject({
  start: vec2.meta({ description: 'Center of the bottom step edge, [x, z].' }),
  direction: z.number().default(0).meta({ description: 'Climbing direction, degrees: 0 = towards -Z, 90 = towards -X.' }),
  width: z.number().gt(0).default(1),
  length: z.number().gt(0).default(3.6).meta({ description: 'Horizontal run, meters.' }),
  material: z.string().optional(),
});
export type Stairs = z.infer<typeof stairs>;

export const roofTypes = ['flat', 'gable', 'hip', 'shed'] as const;

/** A roof over a rectangle of the plan, sitting on top of its level's walls. */
export const roof = z.strictObject({
  type: z.enum(roofTypes).default('gable'),
  min: vec2.meta({ description: 'Corner of the covered rectangle, [x, z] (without overhang).' }),
  max: vec2,
  pitch: z.number().min(0).max(75).default(30).meta({ description: 'Slope, degrees.' }),
  overhang: z.number().min(0).default(0.4),
  ridge: z.enum(['x', 'z']).default('x').meta({ description: 'Axis the ridge runs along (gable, hip); shed roofs slope down towards +Z or +X.' }),
  material: z.string().optional(),
  gable: z.string().optional().meta({ description: 'Material id of the triangular gable ends (defaults to the roof material).' }),
});
export type Roof = z.infer<typeof roof>;

export const floorLevel = z.strictObject({
  elevation: z.number().default(0).meta({ description: 'Height of this level floor, meters.' }),
  height: z.number().gt(0).default(2.8).meta({ description: 'Floor-to-ceiling height; walls default to it.' }),
  walls: z.array(wall).default([]),
  rooms: z.array(room).default([]),
  furniture: z.array(furniturePlacement).default([]),
  stairs: z.array(stairs).default([]),
  roofs: z.array(roof).default([]),
  floorMaterial: z.string().optional().meta({ description: 'Default floor material of the rooms.' }),
  ceilingMaterial: z.string().optional().meta({ description: 'Default ceiling material of the rooms.' }),
  ceiling: z.boolean().default(true).meta({ description: 'Draw ceilings under the rooms.' }),
});
export type FloorLevel = z.infer<typeof floorLevel>;

/** `*.building.json`: a house or building made of walls, rooms, furniture and roofs, built in the building editor. */
export const building = z
  .strictObject({
    ...assetHeader('nox.building'),
    interior: z.boolean().default(true).meta({
      description: 'false: only the outside is built (closed doors, dark windows, no rooms or furniture), e.g. for background buildings.',
    }),
    foundation: z.number().min(0).default(0).meta({ description: 'The ground level sits this high on a base, meters.' }),
    foundationMaterial: z.string().optional(),
    gridSize: z.number().gt(0).default(0.25).meta({ description: 'Editor snapping, meters.' }),
    materials: z.record(z.string(), material).default({}),
    floors: z.array(floorLevel).min(1),
  })
  .superRefine((value, context) => {
    const check = (id: string | undefined, path: (string | number)[]): void => {
      if (id !== undefined && !Object.hasOwn(value.materials, id)) {
        context.addIssue({ code: 'custom', path, message: `unknown material "${id}"` });
      }
    };
    check(value.foundationMaterial, ['foundationMaterial']);
    const wallIds = new Set<string>();
    value.floors.forEach((level, f) => {
      const at = (...rest: (string | number)[]): (string | number)[] => ['floors', f, ...rest];
      check(level.floorMaterial, at('floorMaterial'));
      check(level.ceilingMaterial, at('ceilingMaterial'));
      level.walls.forEach((item, w) => {
        if (wallIds.has(item.id)) context.addIssue({ code: 'custom', path: at('walls', w, 'id'), message: `duplicate wall id "${item.id}"` });
        wallIds.add(item.id);
        check(item.left, at('walls', w, 'left'));
        check(item.right, at('walls', w, 'right'));
        const length = Math.hypot(item.end[0] - item.start[0], item.end[1] - item.start[1]);
        const height = item.height ?? level.height;
        item.openings.forEach((hole, o) => {
          check(hole.frame, at('walls', w, 'openings', o, 'frame'));
          if (hole.offset - hole.width / 2 < -1e-6 || hole.offset + hole.width / 2 > length + 1e-6) {
            context.addIssue({ code: 'custom', path: at('walls', w, 'openings', o, 'offset'), message: 'the opening does not fit in the wall' });
          }
          if (hole.sill + hole.height > height + 1e-6) {
            context.addIssue({ code: 'custom', path: at('walls', w, 'openings', o, 'height'), message: 'the opening is taller than the wall' });
          }
        });
      });
      level.rooms.forEach((item, r) => {
        check(item.floor, at('rooms', r, 'floor'));
        check(item.ceiling, at('rooms', r, 'ceiling'));
      });
      level.stairs.forEach((item, s) => check(item.material, at('stairs', s, 'material')));
      level.roofs.forEach((item, r) => {
        check(item.material, at('roofs', r, 'material'));
        check(item.gable, at('roofs', r, 'gable'));
        if (item.max[0] <= item.min[0] || item.max[1] <= item.min[1]) {
          context.addIssue({ code: 'custom', path: at('roofs', r, 'max'), message: 'max must be greater than min on both axes' });
        }
      });
    });
  })
  .meta({ title: 'Nox building', description: 'A house or building: floors with walls, doors, windows, rooms, furniture, stairs and roofs.' });
export type Building = z.infer<typeof building>;

export const furnitureCategories = [
  'seating',
  'surfaces',
  'beds',
  'storage',
  'kitchen',
  'bathroom',
  'lighting',
  'electronics',
  'decor',
  'plants',
  'outdoor',
  'misc',
] as const;
export type FurnitureCategory = (typeof furnitureCategories)[number];

/** `*.furniture.json`: an item of the building editor's catalog (a model and how it is placed). */
export const furniture = z
  .strictObject({
    ...assetHeader('nox.furniture'),
    model: assetPath.meta({ description: 'glTF/GLB model, relative to this file.' }),
    category: z.enum(furnitureCategories).default('misc'),
    placement: z.enum(['floor', 'wall', 'surface', 'ceiling']).default('floor').meta({
      description: 'floor: stands on the floor; wall: hangs on a wall (its back at the wall); surface: on tables and counters; ceiling: hangs from the ceiling.',
    }),
    footprint: vec2.default([1, 1]).meta({ description: 'Width (X) and depth (Z) in meters, for snapping and collisions.' }),
    height: z.number().gt(0).default(1),
    modelOffset: vec3.default([0, 0, 0]).meta({ description: 'Moves the model so its bottom center is at the origin and its front faces +Z.' }),
    modelRotation: vec3.default([0, 0, 0]).meta({ description: 'Degrees.' }),
    scale: z.number().gt(0).default(1),
    collision: z.boolean().default(true).meta({ description: 'Solid at runtime: the colliders, or a box of footprint × height when there are none.' }),
    colliders: z.array(colliderShape).default([]).meta({
      description: 'Solid shapes (boxes, cylinders, spheres, capsules) that follow the model, e.g. a table top and its legs. Empty: one box of footprint × height.',
    }),
    interactions: z.array(interactionZone).default([]).meta({
      description: 'Areas where the player can use the item (read a book, sit down): each runs a script from src/game/interactions/.',
    }),
    light: z
      .strictObject({
        color: color.default('#ffd9a0'),
        intensity: z.number().min(0).default(4),
        distance: z.number().min(0).default(6),
        offset: vec3.default([0, 1, 0]).meta({ description: 'Where the light is, from the item origin.' }),
        shadows: z.boolean().default(false),
      })
      .optional()
      .meta({ description: 'Lamps: a point light.' }),
    description: z.string().default(''),
  })
  .superRefine((value, context) => checkZoneIds(value.interactions, context, ['interactions']))
  .meta({ title: 'Nox furniture', description: 'A catalog item for buildings: furniture, lamps, decoration.' });
export type Furniture = z.infer<typeof furniture>;
