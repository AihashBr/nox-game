import { join } from 'node:path';
import { wheelPositions, type Vehicle } from '@nox/formats';
import { PropertyBinding } from 'three';
import { assetFile, FORMAT_FOLDERS, gameSource, importFile, writeAsset } from './assets';
import { inspectModel, type ModelNode } from './gltf';
import type { Project } from './project';

export interface VehicleOptions {
  /** Model file (copied into `vehicles/` when it is elsewhere). */
  model: string;
  mass?: number;
  /** Top speed, m/s. */
  maxSpeed?: number;
  drive?: 'front' | 'rear' | 'all';
  /** Adds a driver seat (and its door when the model has door nodes). */
  enterable?: boolean;
}

const round = (value: number): number => Math.round(value * 100) / 100 + 0;
type Vec3 = [number, number, number];

/** The name three.js gives a glTF node (what `node` fields must match). */
export const threeName = (name: string): string => PropertyBinding.sanitizeNodeName(name);

const center = (node: ModelNode): Vec3 => {
  const min = node.min ?? [0, 0, 0];
  const max = node.max ?? [0, 0, 0];
  return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
};
const size = (node: ModelNode): Vec3 => {
  const min = node.min ?? [0, 0, 0];
  const max = node.max ?? [0, 0, 0];
  return [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
};

/**
 * Makes a `*.vehicle.json` from a car model: finds the wheel nodes (by name: wheel, tire, rim…),
 * which way the car faces, its size, body node and doors, and fills in physics that suit its
 * size. Returns the file and notes on what was guessed.
 */
export async function makeVehicle(project: Project, game: string, name: string, options: VehicleOptions): Promise<string> {
  const folder = FORMAT_FOLDERS.vehicle;
  const model = importFile(project, game, folder, options.model);
  const info = inspectModel(join(gameSource(project, game), folder, model));
  const notes: string[] = [];
  const largest = Math.max(...info.size);
  const scale = largest > 50 ? 0.01 : 1;
  if (scale !== 1) notes.push(`The model is ${round(largest)} units long: assumed centimeters, scale 0.01.`);
  const nodes = info.nodes.filter((node) => node.min !== null);

  // Facing: the framework drives towards -Z. Names like "front", "head(light)" or "grille" tell
  // where the front is.
  const frontNodes = nodes.filter((node) => /front|head|grill|hood|bonnet|windshield/i.test(node.name) && !/rear|back|tail/i.test(node.name));
  const frontZ = frontNodes.reduce((sum, node) => sum + center(node)[2], 0) / Math.max(frontNodes.length, 1);
  const flip = frontNodes.length > 0 && frontZ > 0.05;
  if (flip) notes.push('The model faces +Z (its front nodes are there): turned 180° (modelRotation [0, 180, 0]).');
  const turn = (point: Vec3): Vec3 => (flip ? [-point[0], point[1], -point[2]] : point);

  // Wheels: the highest named node per corner.
  const candidates = nodes.filter((node) => /wheel|tire|tyre|rim|whl/i.test(node.name) && !/steer|spare|arch|well/i.test(node.name));
  const corners = new Map<string, ModelNode>();
  for (const node of candidates) {
    const [x, , z] = turn(center(node));
    const key = `${z < 0 ? 'front' : 'rear'}-${x < 0 ? 'left' : 'right'}`;
    const current = corners.get(key);
    if (current === undefined || node.depth < current.depth || (node.depth === current.depth && size(node)[1] > size(current)[1])) corners.set(key, node);
  }
  const [sx, sy, sz] = info.size.map((value) => value * scale) as Vec3;
  const bottom = info.min[1] * scale;
  const estimatedRadius = Math.min(Math.max(sy * 0.24, 0.2), 0.6);
  const drive = options.drive ?? 'rear';
  const wheels: Vehicle['wheels'] = wheelPositions.map((position) => {
    const node = corners.get(position);
    const front = position.startsWith('front');
    const left = position.endsWith('left');
    let offset: Vec3;
    let radius: number;
    let width: number;
    if (node !== undefined) {
      const [cx, cy, cz] = turn(center(node));
      const [wx, wy, wz] = size(node);
      offset = [round(cx * scale), round(cy * scale - bottom), round(cz * scale)];
      radius = round((Math.max(wy, wz) * scale) / 2);
      width = round(wx * scale);
    } else {
      radius = round(estimatedRadius);
      width = round(Math.max(sx * 0.13, 0.18));
      offset = [round((left ? -1 : 1) * (sx / 2 - width / 2)), radius, round((front ? -1 : 1) * sz * 0.31)];
    }
    return {
      position,
      ...(node === undefined ? {} : { node: threeName(node.name) }),
      offset,
      radius,
      width,
      steering: front,
      drive: drive === 'all' || (drive === 'front') === front,
      brake: true,
      handbrake: !front,
      suspension: { restLength: round(Math.max(radius * 0.8, 0.2)), travel: round(Math.max(radius * 0.55, 0.12)), stiffness: 30, damping: 4.5 },
    };
  });
  const found = wheels.filter((wheel) => wheel.node !== undefined).length;
  if (found < 4) notes.push(`${found === 0 ? 'No wheel nodes found' : `Only ${found} wheel nodes found`}: the other wheels are placed by the model's size (check them in the vehicle editor, /editor/vehicle).`);
  else notes.push(`Wheels: ${wheels.map((wheel) => `${wheel.position} = ${wheel.node ?? '?'}`).join(', ')}.`);

  // Body: the largest node that is not a wheel or part of one.
  const wheelNodes = new Set(candidates.map((node) => node.path));
  const body = nodes
    .filter((node) => node.depth > 0 && node.mesh && ![...wheelNodes].some((path) => node.path.startsWith(path)))
    .sort((a, b) => size(b).reduce((p, v) => p * v, 1) - size(a).reduce((p, v) => p * v, 1))[0];

  const mass = options.mass ?? Math.round(Math.min(Math.max(sx * sy * sz * 120, 300), 6000) / 10) * 10;
  const vehicle: Record<string, unknown> = {
    format: 'nox.vehicle',
    version: 1,
    name,
    model,
    scale,
    modelOffset: [0, round(-bottom), 0],
    modelRotation: flip ? [0, 180, 0] : [0, 0, 0],
    mass,
    ...(body === undefined ? {} : { bodyNode: threeName(body.name) }),
    centerOfMass: [0, round(sy * 0.3), 0],
    wheels,
    engine: { maxSpeed: options.maxSpeed ?? 40, reverseSpeed: 10, acceleration: round(Math.min(Math.max(9000 / mass, 4), 14)), brakeForce: 20, steeringAngle: 35 },
    camera: { offset: [0, round(sy * 1.6 + 0.8), round(sz * 1.4 + 1.5)], lookAtOffset: [0, round(sy * 0.7), 0], fov: 65 },
  };

  if (options.enterable === true) {
    const seat: Vec3 = [round(-sx * 0.2), round(sy * 0.35), round(-sz * 0.05)];
    vehicle['enterable'] = true;
    vehicle['seats'] = [{ id: 'driver', driver: true, position: seat, exitPosition: [round(-sx / 2 - 0.8), 0, seat[2]] }];
    const door = nodes.find((node) => /door/i.test(node.name) && turn(center(node))[0] < 0 && turn(center(node))[2] <= sz * 0.25);
    if (door !== undefined) {
      const [, cy] = turn(center(door));
      const min = turn(door.min ?? [0, 0, 0]);
      const max = turn(door.max ?? [0, 0, 0]);
      const hingeZ = Math.min(min[2], max[2]) * scale;
      const outerX = Math.min(min[0], max[0]) * scale;
      vehicle['doors'] = [
        {
          id: 'driver-door',
          node: threeName(door.name),
          hingePosition: [round(outerX), round(cy * scale - bottom), round(hingeZ)],
          openAngle: -70,
          seat: 'driver',
          enterPosition: [round(outerX - 0.7), 0, round(seat[2])],
          enterRotation: 90,
        },
      ];
      notes.push(`Driver door: ${threeName(door.name)} (hinge at its front edge; check the open direction).`);
    } else {
      notes.push('Driver seat added; no door node found.');
    }
  }

  const written = await writeAsset(project, game, assetFile(project, game, 'vehicle', name), vehicle);
  return [
    `Wrote ${written} (model ${model}, ${round(sx)} × ${round(sy)} × ${round(sz)} m, ${mass} kg${body === undefined ? '' : `, body ${threeName(body.name)}`}).`,
    ...notes,
    `Use it: a scene object with the "vehicle" component, properties { "file": "${name}" }. Tune with edit_asset.`,
  ].join('\n');
}
