import { z } from 'zod';
import { assetHeader, assetPath, keyframe, properties, vec3, type Keyframe } from './common';

/**
 * Preset animation slots. The character editor shows one drop zone per slot; the runtime
 * picks the slot from the movement state. Games can add more in `customAnimations`.
 */
export const animationSlots = [
  'idle',
  'walk-forward',
  'walk-backward',
  'walk-left',
  'walk-right',
  'run-forward',
  'run-backward',
  'run-left',
  'run-right',
  'crouch-idle',
  'crouch-forward',
  'crouch-backward',
  'crouch-left',
  'crouch-right',
  'jump',
  'fall',
  'land',
  'aim',
  'shoot',
  'reload',
  'melee',
  'hit',
  'death',
  'enter-vehicle',
  'exit-vehicle',
  'drive',
] as const;
export const animationSlot = z.enum(animationSlots);
export type AnimationSlot = z.infer<typeof animationSlot>;

/** Fine-tuning of one bone during an animation (e.g. adjust the hand to hold a weapon). */
export const boneTrack = z.strictObject({
  bone: z.string().min(1),
  mode: z
    .enum(['additive', 'replace'])
    .default('additive')
    .meta({ description: 'additive: added on top of the clip; replace: overrides the clip.' }),
  keyframes: z.array(keyframe).min(1),
});

export const animation = z.strictObject({
  file: assetPath.meta({ description: 'GLB/GLTF/FBX file containing the clip.' }),
  clip: z.string().optional().meta({ description: 'Clip name inside the file. Defaults to the first one.' }),
  speed: z.number().gt(0).default(1),
  loop: z.boolean().default(true),
  rootMotion: z.boolean().default(false).meta({ description: 'Whether the clip moves the character.' }),
  boneTracks: z.array(boneTrack).default([]),
  modelKeyframes: z
    .array(keyframe)
    .default([])
    .meta({
      description:
        'Offsets of the whole model from its base transform during this animation (position added, rotation degrees added, scale multiplied).',
    }),
});
export type Animation = z.infer<typeof animation>;

/** Preset weapon kinds, each with its own animation set. The unarmed set is the character's `animations`. */
export const weaponStances = ['pistol', 'rifle', 'melee'] as const;

/** Name of an animation set: kebab-case, not "unarmed" (that is the main `animations`). */
export const stanceName = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'use lowercase letters, digits and dashes, e.g. "rifle"')
  .refine((name) => name !== 'unarmed', '"unarmed" is the main animations set');

/** Animations used while holding a kind of weapon. Empty slots fall back to the unarmed animations. */
export const animationSet = z.strictObject({
  animations: z.partialRecord(animationSlot, animation).default({}),
});
export type AnimationSet = z.infer<typeof animationSet>;

/** An item held or worn by the character (weapon, axe, hat, backpack...). */
export const attachment = z.strictObject({
  id: z.string().min(1),
  model: assetPath,
  bone: z.string().min(1).meta({ description: 'Bone the item is attached to, e.g. "RightHand".' }),
  position: vec3.default([0, 0, 0]),
  rotation: vec3.default([0, 0, 0]).meta({ description: 'Euler rotation in degrees.' }),
  scale: vec3.default([1, 1, 1]),
  visible: z.boolean().default(true),
  stance: stanceName
    .optional()
    .meta({ description: 'Animation set used while this item is held, e.g. "rifle". Leave out for worn items.' }),
  perAnimation: z
    .record(
      z.string(),
      z.strictObject({
        visible: z.boolean().optional(),
        keyframes: z
          .array(keyframe)
          .default([])
          .meta({ description: 'Offsets from the base transform during this animation.' }),
      }),
    )
    .default({})
    .meta({
      description:
        'Adjustments of this item per animation. Key: a slot or custom animation ("aim"), or "<set>/<slot>" for a weapon set ("rifle/aim").',
    }),
});
export type Attachment = z.infer<typeof attachment>;

export const characterCamera = z.strictObject({
  mode: z.enum(['third-person', 'first-person', 'top-down', 'none']).default('third-person'),
  offset: vec3.default([0, 2, 4]).meta({ description: 'Camera position relative to the character.' }),
  lookAtOffset: vec3.default([0, 1.5, 0]),
  fov: z.number().gt(0).lt(180).default(60),
  collision: z.boolean().default(true).meta({ description: 'Pull the camera in front of walls.' }),
});

export const movement = z.strictObject({
  walkSpeed: z.number().min(0).default(2),
  runSpeed: z.number().min(0).default(5),
  crouchSpeed: z.number().min(0).default(1),
  turnSpeed: z.number().min(0).default(540).meta({ description: 'Degrees per second.' }),
  jumpHeight: z.number().min(0).default(1.2),
  acceleration: z.number().min(0).default(20),
  canRun: z.boolean().default(true),
  canCrouch: z.boolean().default(true),
  canJump: z.boolean().default(true),
});

export const npc = z.strictObject({
  mode: z
    .enum(['idle', 'route', 'follow-target', 'wander'])
    .default('idle')
    .meta({ description: 'Default behavior.' }),
  route: z.string().optional().meta({ description: 'Name of a route object in the scene (mode "route").' }),
  target: z
    .string()
    .optional()
    .meta({ description: 'Name of the object to follow (mode "follow-target"), e.g. "Player".' }),
  followDistance: z.number().min(0).default(2),
  wanderRadius: z.number().min(0).default(10),
  detectionRadius: z.number().min(0).default(0).meta({ description: '0 = never notices the player.' }),
  onDetect: z
    .enum(['ignore', 'follow', 'flee', 'attack'])
    .default('ignore')
    .meta({ description: 'What to do when the player comes within detectionRadius.' }),
  returnToRoute: z.boolean().default(true),
  hostile: z.boolean().default(false),
});

/** `*.character.json`: a playable character or NPC, built in the character editor. */
export const character = z
  .strictObject({
    ...assetHeader('nox.character'),
    role: z.enum(['player', 'npc']).default('npc'),
    model: assetPath.meta({ description: 'Rigged GLB/GLTF model, in T-pose. Animations come from separate files.' }),
    scale: z.number().gt(0).default(1),
    modelOffset: vec3.default([0, 0, 0]).meta({ description: 'Moves the model relative to the character origin (its feet), meters.' }),
    modelRotation: vec3.default([0, 0, 0]).meta({ description: 'Rotates the model: Euler angles in degrees.' }),
    height: z.number().gt(0).default(1.8).meta({ description: 'Collision capsule height, meters.' }),
    radius: z.number().gt(0).default(0.35).meta({ description: 'Collision capsule radius, meters.' }),
    animations: z
      .partialRecord(animationSlot, animation)
      .default({})
      .meta({ description: 'Preset animation slots.' }),
    customAnimations: z.record(z.string(), animation).default({}),
    stances: z
      .record(stanceName, animationSet)
      .default({})
      .meta({ description: 'Animation sets per weapon kind ("pistol", "rifle", "melee"...), used while holding such a weapon.' }),
    attachments: z.array(attachment).default([]),
    movement: movement.default(movement.parse({})),
    camera: characterCamera.default(characterCamera.parse({})),
    npc: npc.optional().meta({ description: 'Required when role is "npc".' }),
    properties: properties.default({}).meta({ description: 'Game-specific values (health, team...).' }),
  })
  .refine((value) => value.role !== 'npc' || value.npc !== undefined, {
    message: 'NPC characters need an "npc" section',
    path: ['npc'],
  })
  .meta({ title: 'Nox character', description: 'A playable character or NPC.' });
export type Character = z.infer<typeof character>;

/** Where an animation lives: the main set (`set` null, a slot or custom name) or a weapon set. */
export interface AnimationRef {
  set: string | null;
  name: string;
}

/** Key of an animation in `perAnimation`: `"aim"`, or `"rifle/aim"` for a weapon set. */
export function animationKey(ref: AnimationRef): string {
  return ref.set === null ? ref.name : `${ref.set}/${ref.name}`;
}

export function parseAnimationKey(key: string): AnimationRef {
  const slash = key.indexOf('/');
  return slash < 0 ? { set: null, name: key } : { set: key.slice(0, slash), name: key.slice(slash + 1) };
}

function isSlot(name: string): name is AnimationSlot {
  return (animationSlots as readonly string[]).includes(name);
}

/** The animation an animation reference points to, if it is filled. */
export function findAnimation(value: Character, ref: AnimationRef): Animation | undefined {
  if (ref.set !== null) {
    const set = value.stances[ref.set];
    return set !== undefined && isSlot(ref.name) ? set.animations[ref.name] : undefined;
  }
  return isSlot(ref.name) ? value.animations[ref.name] : value.customAnimations[ref.name];
}

/**
 * The animation the game plays for a slot while holding a weapon of `stance` (or unarmed when
 * null): the weapon set's own animation, else the unarmed one.
 */
export function resolveAnimation(value: Character, stance: string | null, slot: AnimationSlot): { ref: AnimationRef; animation: Animation } | null {
  const armed = stance === null ? undefined : value.stances[stance]?.animations[slot];
  if (stance !== null && armed !== undefined) return { ref: { set: stance, name: slot }, animation: armed };
  const unarmed = value.animations[slot];
  return unarmed === undefined ? null : { ref: { set: null, name: slot }, animation: unarmed };
}

/** Is an item shown during an animation (its per-animation setting, else its own `visible`). */
export function attachmentVisible(item: Attachment, ref: AnimationRef | null): boolean {
  const adjust = ref === null ? undefined : item.perAnimation[animationKey(ref)];
  return adjust?.visible ?? item.visible;
}

/** Keyframes of an item during an animation (empty when it has none there). */
export function attachmentKeyframes(item: Attachment, ref: AnimationRef): readonly Keyframe[] {
  return item.perAnimation[animationKey(ref)]?.keyframes ?? [];
}
