import { z } from 'zod';
import { color, properties, vec3 } from './common';

export const sceneComponent = z.strictObject({
  type: z.string().min(1).meta({ description: 'Component name: its folder in src/game/components/.' }),
  properties: properties.default({}),
});
export type SceneComponent = z.infer<typeof sceneComponent>;

export const sceneObject = z.strictObject({
  type: z.string().min(1).meta({ description: 'Object type: its folder in src/game/objects/.' }),
  name: z.string().min(1).optional().meta({ description: 'Defaults to the type.' }),
  folder: z
    .string()
    .optional()
    .meta({ description: 'Editor folder, e.g. "Enemies/Wave 1". Only for organization.' }),
  position: vec3.optional(),
  rotation: vec3.optional().meta({ description: 'Euler rotation in degrees.' }),
  scale: vec3.optional(),
  properties: properties.default({}),
  components: z.array(sceneComponent).default([]),
  get children() {
    return z
      .array(sceneObject)
      .default([])
      .meta({ description: 'Objects attached to this one (they move with it).' });
  },
});
export type SceneObject = z.infer<typeof sceneObject>;
export type SceneObjectInput = z.input<typeof sceneObject>;

export const sceneCamera = z.strictObject({
  position: vec3.default([0, 5, 10]),
  lookAt: vec3.default([0, 0, 0]),
  fov: z.number().gt(0).lt(180).default(60).meta({ description: 'Vertical field of view, degrees.' }),
});

/** `src/game/scenes/<name>/index.json` */
export const scene = z
  .strictObject({
    $schema: z.string().optional(),
    background: color.default('#000000'),
    camera: sceneCamera.default({ position: [0, 5, 10], lookAt: [0, 0, 0], fov: 60 }),
    folders: z
      .array(z.string())
      .default([])
      .meta({ description: 'Editor folders, kept even when empty.' }),
    objects: z.array(sceneObject).default([]),
  })
  .meta({ title: 'Nox scene', description: 'A scene: its camera and the objects it contains.' });
export type Scene = z.infer<typeof scene>;
export type SceneInput = z.input<typeof scene>;
