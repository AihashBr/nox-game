import { z } from 'zod';
import { assetHeader, assetPath, vec3 } from './common';

export const wheelPositions = ['front-left', 'front-right', 'rear-left', 'rear-right'] as const;

export const suspension = z.strictObject({
  restLength: z.number().gt(0).default(0.3).meta({ description: 'Meters.' }),
  travel: z.number().gt(0).default(0.2).meta({ description: 'Maximum compression, meters.' }),
  stiffness: z.number().gt(0).default(30),
  damping: z.number().min(0).default(4.5),
});

export const wheel = z.strictObject({
  position: z.enum(wheelPositions),
  node: z.string().optional().meta({ description: 'Mesh name of this wheel inside the vehicle model.' }),
  model: assetPath.optional().meta({ description: 'Separate model of this wheel, placed at its center. Instead of `node`.' }),
  offset: vec3.meta({ description: 'Wheel center relative to the vehicle origin.' }),
  radius: z.number().gt(0).default(0.35),
  width: z.number().gt(0).default(0.25),
  steering: z.boolean().meta({ description: 'Turns with the steering wheel.' }),
  drive: z.boolean().meta({ description: 'Receives engine power.' }),
  brake: z.boolean().default(true),
  handbrake: z.boolean().default(false),
  suspension: suspension.default(suspension.parse({})),
});
export type Wheel = z.infer<typeof wheel>;

export const seat = z.strictObject({
  id: z.string().min(1),
  driver: z.boolean().default(false),
  position: vec3,
  rotation: vec3.default([0, 0, 0]).meta({ description: 'Euler rotation in degrees.' }),
  exitPosition: vec3.meta({ description: 'Where the character stands after leaving the seat.' }),
  pose: z.string().default('drive').meta({ description: 'Character animation slot while seated.' }),
});

export const door = z.strictObject({
  id: z.string().min(1),
  node: z.string().optional().meta({ description: 'Mesh name of the door inside the vehicle model.' }),
  model: assetPath.optional().meta({ description: 'Separate model of this door, placed at its hinge. Instead of `node`.' }),
  hingePosition: vec3,
  hingeAxis: vec3.default([0, 1, 0]),
  openAngle: z.number().default(70).meta({ description: 'Degrees.' }),
  openTime: z.number().gt(0).default(0.4).meta({ description: 'Seconds.' }),
  seat: z.string().optional().meta({ description: 'Seat reached through this door.' }),
  enterAnimation: z.string().default('enter-vehicle'),
  enterPosition: vec3.optional().meta({
    description: 'Where the character stands when the enter animation starts, relative to the vehicle origin.',
  }),
  enterRotation: z.number().default(0).meta({
    description: 'Direction the character faces when the enter animation starts: rotation around the vertical axis, degrees.',
  }),
  exitAnimation: z.string().default('exit-vehicle'),
  enterAnimationFile: assetPath
    .optional()
    .meta({ description: 'File with the enter animation clip. The model is the character that enters.' }),
  exitAnimationFile: assetPath.optional().meta({ description: 'File with the exit animation clip.' }),
});

/** `*.vehicle.json`: a car built in the vehicle editor. */
export const vehicle = z
  .strictObject({
    ...assetHeader('nox.vehicle'),
    model: assetPath.meta({ description: 'GLB/GLTF model of the vehicle (its main part, or the whole car).' }),
    scale: z.number().gt(0).default(1),
    modelOffset: vec3.default([0, 0, 0]).meta({ description: 'Moves the model relative to the vehicle origin, meters.' }),
    modelRotation: vec3.default([0, 0, 0]).meta({ description: 'Rotates the model around the vehicle origin: Euler angles in degrees.' }),
    mass: z.number().gt(0).default(1200).meta({ description: 'Kilograms.' }),
    bodyNode: z.string().optional().meta({ description: 'Mesh name of the car body (chassis) inside the model.' }),
    centerOfMass: vec3.default([0, 0.4, 0]),
    deformation: z
      .number()
      .min(0)
      .max(1)
      .default(0.5)
      .meta({ description: 'How much the body dents in a crash: 0 = rigid, 1 = very soft.' }),
    sound: z
      .strictObject({
        engine: assetPath.optional().meta({ description: 'Base engine sound (loopable).' }),
        volume: z.number().min(0).max(1).default(0.8),
        idlePitch: z.number().gt(0).default(0.6).meta({ description: 'Playback rate at idle.' }),
        maxPitch: z.number().gt(0).default(2).meta({ description: 'Playback rate at top speed.' }),
      })
      .default({ volume: 0.8, idlePitch: 0.6, maxPitch: 2 }),
    wheels: z
      .array(wheel)
      .length(4)
      .meta({ description: 'Exactly 4 wheels for now (front-left, front-right, rear-left, rear-right).' }),
    engine: z
      .strictObject({
        maxSpeed: z.number().gt(0).default(50).meta({ description: 'm/s.' }),
        reverseSpeed: z.number().gt(0).default(10).meta({ description: 'm/s.' }),
        acceleration: z.number().gt(0).default(8).meta({ description: 'm/s².' }),
        brakeForce: z.number().gt(0).default(20),
        steeringAngle: z.number().gt(0).max(80).default(35).meta({ description: 'Degrees.' }),
      })
      .default({ maxSpeed: 50, reverseSpeed: 10, acceleration: 8, brakeForce: 20, steeringAngle: 35 }),
    enterable: z.boolean().default(false).meta({ description: 'Whether characters can get in.' }),
    seats: z.array(seat).default([]),
    doors: z.array(door).default([]),
    camera: z
      .strictObject({
        offset: vec3.default([0, 3, 7]),
        lookAtOffset: vec3.default([0, 1, 0]),
        fov: z.number().gt(0).lt(180).default(65),
      })
      .default({ offset: [0, 3, 7], lookAtOffset: [0, 1, 0], fov: 65 }),
  })
  .superRefine((value, context) => {
    const positions = new Set(value.wheels.map((item) => item.position));
    if (positions.size !== value.wheels.length) {
      context.addIssue({ code: 'custom', path: ['wheels'], message: 'each wheel position must appear once' });
    }
    if (value.enterable && !value.seats.some((item) => item.driver)) {
      context.addIssue({ code: 'custom', path: ['seats'], message: 'an enterable vehicle needs a driver seat' });
    }
    const seatIds = new Set(value.seats.map((item) => item.id));
    value.doors.forEach((item, index) => {
      if (value.enterable && item.seat !== undefined && item.enterPosition === undefined) {
        context.addIssue({
          code: 'custom',
          path: ['doors', index, 'enterPosition'],
          message: 'a door that leads to a seat needs an enterPosition (where the enter animation starts)',
        });
      }
      if (item.seat !== undefined && !seatIds.has(item.seat)) {
        context.addIssue({
          code: 'custom',
          path: ['doors', index, 'seat'],
          message: `unknown seat "${item.seat}"`,
        });
      }
    });
  })
  .meta({ title: 'Nox vehicle', description: 'A 4-wheel vehicle with suspension, seats and doors.' });
export type Vehicle = z.infer<typeof vehicle>;
