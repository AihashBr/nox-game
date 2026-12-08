import { parseFormat, type Vec3, type Vehicle, type FormatIssue } from '@nox/formats';

export type ChangeSource = 'panel' | 'viewport' | 'load';

/** A point of the vehicle that can be placed in the 3D view with the gizmo. */
export interface Handle {
  id: string;
  label: string;
  color: number;
  /** `entry` handles are ghost characters: they also have a facing direction. */
  kind: 'point' | 'entry';
  get(): Vec3;
  set(value: Vec3): void;
  yaw?: { get(): number; set(value: number): void };
  /** Full rotation in degrees (the model). */
  rotation?: { get(): Vec3; set(value: Vec3): void };
  /** Uniform scale (the model). */
  scale?: { get(): number; set(value: number): void };
}

const WHEEL_DEFAULTS: readonly { position: Vehicle['wheels'][number]['position']; x: number; z: number }[] = [
  { position: 'front-left', x: -0.8, z: -1.2 },
  { position: 'front-right', x: 0.8, z: -1.2 },
  { position: 'rear-left', x: -0.8, z: 1.2 },
  { position: 'rear-right', x: 0.8, z: 1.2 },
];

/** A valid vehicle with sensible defaults. */
export function newVehicle(name: string): Vehicle {
  const result = parseFormat('vehicle', {
    format: 'nox.vehicle',
    version: 1,
    name,
    model: 'none.glb',
    wheels: WHEEL_DEFAULTS.map(({ position, x, z }) => ({
      position,
      offset: [x, 0.35, z],
      steering: position.startsWith('front'),
      drive: position.startsWith('rear'),
    })),
  });
  if (!result.ok) throw new Error('The default vehicle is invalid.');
  return result.value;
}

/** Holds the vehicle being edited and tells the panel and the 3D view when it changes. */
export class VehicleStore {
  vehicle: Vehicle;
  selection: string | null = null;
  dirty = false;
  fileName: string;

  private readonly listeners = new Set<(source: ChangeSource) => void>();

  constructor(fileName: string, vehicle: Vehicle) {
    this.fileName = fileName;
    this.vehicle = vehicle;
  }

  subscribe(listener: (source: ChangeSource) => void): void {
    this.listeners.add(listener);
  }

  /** Replaces the whole vehicle (opening a file). */
  load(fileName: string, vehicle: Vehicle): void {
    this.fileName = fileName;
    this.vehicle = vehicle;
    this.selection = null;
    this.dirty = false;
    this.emit('load');
  }

  /** Applies a change and notifies everyone. */
  commit(change: () => void, source: ChangeSource): void {
    change();
    this.dirty = true;
    this.emit(source);
  }

  select(id: string | null): void {
    this.selection = id;
    this.emit('panel');
  }

  /** Problems that would stop the file from saving. */
  issues(): FormatIssue[] {
    const result = parseFormat('vehicle', this.vehicle);
    return result.ok ? [] : result.issues;
  }

  /** Everything that can be placed in the view, in the order shown to the user. */
  handles(): Handle[] {
    const { vehicle } = this;
    const handles: Handle[] = [
      {
        id: 'model',
        label: 'Model',
        color: 0xffffff,
        kind: 'point',
        get: () => vehicle.modelOffset,
        set: (value) => (vehicle.modelOffset = value),
        rotation: { get: () => vehicle.modelRotation, set: (value) => (vehicle.modelRotation = value) },
        scale: { get: () => vehicle.scale, set: (value) => (vehicle.scale = value) },
      },
      {
        id: 'com',
        label: 'Center of mass',
        color: 0xffd166,
        kind: 'point',
        get: () => vehicle.centerOfMass,
        set: (value) => (vehicle.centerOfMass = value),
      },
    ];
    vehicle.wheels.forEach((wheel) =>
      handles.push({
        id: `wheel:${wheel.position}`,
        label: `Wheel ${wheel.position}`,
        color: 0x06d6a0,
        kind: 'point',
        get: () => wheel.offset,
        set: (value) => (wheel.offset = value),
      }),
    );
    if (!vehicle.enterable) return handles;

    vehicle.seats.forEach((seat) => {
      handles.push(
        {
          id: `seat:${seat.id}`,
          label: `Seat ${seat.id}`,
          color: 0x4cc9f0,
          kind: 'point',
          get: () => seat.position,
          set: (value) => (seat.position = value),
        },
        {
          id: `exit:${seat.id}`,
          label: `Exit position of ${seat.id}`,
          color: 0xf72585,
          kind: 'point',
          get: () => seat.exitPosition,
          set: (value) => (seat.exitPosition = value),
        },
      );
    });
    vehicle.doors.forEach((door) => {
      handles.push({
        id: `hinge:${door.id}`,
        label: `Hinge of ${door.id}`,
        color: 0xff9f1c,
        kind: 'point',
        get: () => door.hingePosition,
        set: (value) => (door.hingePosition = value),
      });
      if (door.enterPosition !== undefined) {
        handles.push({
          id: `enter:${door.id}`,
          label: `Entry animation of ${door.id}`,
          color: 0xb5179e,
          kind: 'entry',
          get: () => door.enterPosition ?? [0, 0, 0],
          set: (value) => (door.enterPosition = value),
          yaw: { get: () => door.enterRotation, set: (value) => (door.enterRotation = value) },
        });
      }
    });
    return handles;
  }

  handle(id: string): Handle | undefined {
    return this.handles().find((item) => item.id === id);
  }

  private emit(source: ChangeSource): void {
    for (const listener of this.listeners) listener(source);
  }
}
