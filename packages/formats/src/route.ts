import { z } from 'zod';
import { assetHeader, vec3 } from './common';

export const routePoint = z.strictObject({
  position: vec3,
  stop: z.boolean().default(false).meta({ description: 'Whether the NPC stops at this point.' }),
  wait: z.number().min(0).default(0).meta({ description: 'Seconds to wait when stopping.' }),
  action: z
    .string()
    .optional()
    .meta({ description: 'Animation slot or custom action to play while stopped, e.g. "idle", "look-around".' }),
  lookAt: vec3.optional().meta({ description: 'Point to face while stopped.' }),
  speed: z.number().gt(0).optional().meta({ description: 'Speed from this point to the next (overrides).' }),
});
export type RoutePoint = z.infer<typeof routePoint>;

/** `*.route.json`: a path NPCs can follow. Positions are in world space. */
export const route = z
  .strictObject({
    ...assetHeader('nox.route'),
    mode: z
      .enum(['loop', 'ping-pong', 'once'])
      .default('loop')
      .meta({ description: 'What happens at the last point.' }),
    points: z.array(routePoint).min(2),
  })
  .meta({ title: 'Nox route', description: 'A path made of points, followed by NPCs.' });
export type Route = z.infer<typeof route>;
