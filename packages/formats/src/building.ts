import { z } from 'zod';
import { assetHeader, assetPath, color, vec2 } from './common';

/** A PBR material. Texture paths are relative to the building file. */
export const material = z.strictObject({
  color: color.default('#ffffff'),
  map: assetPath.optional().meta({ description: 'Color (albedo) texture.' }),
  normalMap: assetPath.optional(),
  roughnessMap: assetPath.optional(),
  aoMap: assetPath.optional(),
  roughness: z.number().min(0).max(1).default(0.8),
  metalness: z.number().min(0).max(1).default(0),
  repeat: vec2.default([1, 1]).meta({ description: 'Texture repeats per meter.' }),
});
export type Material = z.infer<typeof material>;

export const opening = z.strictObject({
  type: z.enum(['door', 'window', 'opening']),
  offset: z.number().min(0).meta({ description: 'Distance from the wall start to the opening center, meters.' }),
  width: z.number().gt(0),
  height: z.number().gt(0),
  sill: z.number().min(0).default(0).meta({ description: 'Height of the bottom edge (windows).' }),
  model: assetPath.optional().meta({ description: 'Door/window model placed in the opening.' }),
  openable: z.boolean().default(true),
});

export const wall = z.strictObject({
  id: z.string().min(1),
  start: vec2.meta({ description: 'Floor plan point [x, z], meters.' }),
  end: vec2,
  thickness: z.number().gt(0).default(0.2),
  height: z.number().gt(0).optional().meta({ description: 'Defaults to the floor height.' }),
  inside: z.string().optional().meta({ description: 'Material id of the inner face.' }),
  outside: z.string().optional().meta({ description: 'Material id of the outer face.' }),
  openings: z.array(opening).default([]),
});
export type Wall = z.infer<typeof wall>;

export const floorLevel = z.strictObject({
  elevation: z.number().default(0),
  height: z.number().gt(0).default(2.8),
  walls: z.array(wall).default([]),
  floorMaterial: z.string().optional(),
  ceilingMaterial: z.string().optional(),
  ceiling: z.boolean().default(true),
});

/** `*.building.json`: a house or building made of walls, built in the building editor. */
export const building = z
  .strictObject({
    ...assetHeader('nox.building'),
    gridSize: z.number().gt(0).default(0.25).meta({ description: 'Editor snapping, meters.' }),
    materials: z.record(z.string(), material).default({}),
    floors: z.array(floorLevel).min(1),
    roof: z
      .strictObject({
        type: z.enum(['flat', 'gable', 'hip', 'none']).default('flat'),
        pitch: z.number().min(0).max(80).default(30).meta({ description: 'Degrees.' }),
        overhang: z.number().min(0).default(0.3),
        material: z.string().optional(),
      })
      .default({ type: 'flat', pitch: 30, overhang: 0.3 }),
  })
  .superRefine((value, context) => {
    const check = (id: string | undefined, path: (string | number)[]): void => {
      if (id !== undefined && !Object.hasOwn(value.materials, id)) {
        context.addIssue({ code: 'custom', path, message: `unknown material "${id}"` });
      }
    };
    value.floors.forEach((level, floorIndex) => {
      check(level.floorMaterial, ['floors', floorIndex, 'floorMaterial']);
      check(level.ceilingMaterial, ['floors', floorIndex, 'ceilingMaterial']);
      level.walls.forEach((item, wallIndex) => {
        check(item.inside, ['floors', floorIndex, 'walls', wallIndex, 'inside']);
        check(item.outside, ['floors', floorIndex, 'walls', wallIndex, 'outside']);
      });
    });
    check(value.roof.material, ['roof', 'material']);
  })
  .meta({ title: 'Nox building', description: 'A building made of floors, walls, doors and windows.' });
export type Building = z.infer<typeof building>;
