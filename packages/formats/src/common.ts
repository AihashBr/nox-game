import { z } from 'zod';

/** `[x, y, z]`. */
export const vec3 = z.tuple([z.number(), z.number(), z.number()]);
export type Vec3 = z.infer<typeof vec3>;

/** `[x, y]`. */
export const vec2 = z.tuple([z.number(), z.number()]);
export type Vec2 = z.infer<typeof vec2>;

/** CSS hex color: `#rgb` or `#rrggbb`. */
export const color = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}){1,2}$/, 'must be a hex color like "#ff8800"')
  .meta({ description: 'Hex color, e.g. "#ff8800".' });

/** Path to a file, relative to the file that references it. */
export const assetPath = z
  .string()
  .min(1)
  .meta({ description: 'Path to a file, relative to the file that references it.' });

/** A value that can be stored in object and component `properties`. */
export const propertyValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.number())]);
export type PropertyValue = z.infer<typeof propertyValue>;

export const properties = z
  .record(z.string(), propertyValue)
  .meta({ description: 'Property overrides. Names and value types must match the class defaults.' });

/** A point in time inside an animation, with an optional local transform. */
export const keyframe = z.strictObject({
  time: z.number().min(0).meta({ description: 'Seconds from the start of the animation.' }),
  position: vec3.optional(),
  rotation: vec3.optional().meta({ description: 'Euler rotation in degrees.' }),
  scale: vec3.optional(),
});
export type Keyframe = z.infer<typeof keyframe>;

/** Every asset file starts with these fields so tools can recognize and migrate it. */
export function assetHeader<const F extends string>(format: F) {
  return {
    $schema: z.string().optional(),
    format: z.literal(format),
    version: z.literal(1),
    name: z.string().min(1),
  };
}
