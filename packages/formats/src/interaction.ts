import { z } from 'zod';
import { propertyValue, vec3 } from './common';

/** Names of interaction scripts: kebab-case, like other game names. */
const ACTION = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const colliderShapes = ['box', 'cylinder', 'sphere', 'capsule'] as const;
export type ColliderShape = (typeof colliderShapes)[number];

/**
 * A solid shape of an item, in the item's own space (meters, front towards +Z, origin at the
 * bottom center). Round shapes stand upright.
 */
export const colliderShape = z.strictObject({
  shape: z.enum(colliderShapes).default('box'),
  position: vec3.default([0, 0.5, 0]).meta({ description: 'Center of the shape, from the item origin.' }),
  size: vec3.default([1, 1, 1]).meta({
    description: 'box: width (X), height (Y), depth (Z). cylinder and capsule: diameter, height (the third value is ignored). sphere: diameter.',
  }),
  rotation: z.number().default(0).meta({ description: 'Turn around the vertical axis, degrees.' }),
});
export type ColliderShapeData = z.infer<typeof colliderShape>;

export const interactionShapes = ['box', 'round'] as const;
export type InteractionShape = (typeof interactionShapes)[number];

export const interactionTriggers = ['press', 'enter'] as const;
export type InteractionTrigger = (typeof interactionTriggers)[number];

/**
 * An area where the player can do something: when the player is inside it, the game shows a prompt
 * ("E  Read") and runs a script when the player presses the interact action. The area only says
 * where and what; the script says what happens (`src/game/interactions/<action>.interaction.ts`),
 * so one script serves every bookshelf, chair or door that uses it.
 */
export const interactionZone = z.strictObject({
  id: z.string().min(1).meta({ description: 'Unique in its item, e.g. "read".' }),
  action: z.string().regex(ACTION, 'use lowercase letters, digits and dashes, e.g. "read-book"').meta({
    description: 'The script that runs: src/game/interactions/<action>.interaction.ts. Many zones can share one.',
  }),
  label: z.string().default('').meta({ description: 'Prompt shown to the player, e.g. "Read". Empty: the script decides (or the action name).' }),
  shape: z.enum(interactionShapes).default('box').meta({ description: 'box: a square area; round: a circle (an upright cylinder).' }),
  position: vec3.default([0, 0, 0.8]).meta({ description: 'Center of the bottom of the area, from the item origin (front is +Z).' }),
  size: vec3.default([1, 2, 1]).meta({ description: 'box: width (X), height (Y), depth (Z). round: diameter, height (the third value is ignored).' }),
  rotation: z.number().default(0).meta({ description: 'Turn around the vertical axis, degrees.' }),
  trigger: z.enum(interactionTriggers).default('press').meta({
    description: 'press: the prompt shows and the script runs when the player presses the interact action; enter: the script runs as soon as the player walks in.',
  }),
  facing: z.number().min(0).max(180).default(180).meta({
    description: 'The player must look towards the item within this many degrees (180 = from any direction).',
  }),
  priority: z.int().default(0).meta({ description: 'When the player is inside several areas, the highest priority wins (then the nearest).' }),
  anchor: z
    .strictObject({
      position: vec3.meta({ description: 'From the item origin, e.g. the seat of a chair.' }),
      rotation: z.number().default(0).meta({ description: 'Direction the character faces there, degrees (0 = the item front, +Z).' }),
    })
    .optional()
    .meta({ description: 'Where a character stands, sits or lies to use it. Given to the script, which may move the player there.' }),
  data: z.record(z.string(), propertyValue).default({}).meta({ description: 'Values given to the script, e.g. { "book": "diary" }.' }),
});
export type InteractionZone = z.infer<typeof interactionZone>;

/** Checks that the ids of a list of zones are unique (for `superRefine`). */
export function checkZoneIds(zones: readonly InteractionZone[], context: z.RefinementCtx, path: (string | number)[]): void {
  const seen = new Set<string>();
  zones.forEach((zone, index) => {
    if (seen.has(zone.id)) context.addIssue({ code: 'custom', path: [...path, index, 'id'], message: `duplicate interaction id "${zone.id}"` });
    seen.add(zone.id);
  });
}
