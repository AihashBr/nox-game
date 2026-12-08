import type { Vehicle as VehicleData } from '@nox/formats';
import { Group, type Object3D } from 'three';
import { Component } from './component';
import type { Controls } from './controls';
import type { VehicleFile } from './registry';
import { loadVehicleModel, type WheelVisual } from './vehicle-model';
import { VehicleSimulation, chassisFromBounds, type VehicleInput, type WheelPose } from './vehicle-simulation';

/** Names of the actions that drive a vehicle (see `game.controls`). */
export const VEHICLE_ACTIONS = {
  accelerate: 'vehicle.accelerate',
  brake: 'vehicle.brake',
  steerLeft: 'vehicle.steer-left',
  steerRight: 'vehicle.steer-right',
  handbrake: 'vehicle.handbrake',
  reset: 'vehicle.reset',
} as const;

/** Group of the on-screen vehicle controls; shown while the player drives. */
export const VEHICLE_TOUCH_GROUP = 'vehicle';

/**
 * Declares the vehicle actions (keyboard, gamepad) and on-screen controls with their defaults.
 * The `Vehicle` component calls it; call it yourself to list them in a settings screen before
 * any vehicle exists. Calling it again keeps the player's changes.
 */
export function defineVehicleControls(controls: Controls): void {
  const { accelerate, brake, steerLeft, steerRight, handbrake, reset } = VEHICLE_ACTIONS;
  if (controls.has(accelerate)) return;
  controls.define(accelerate, { label: 'Accelerate', keys: ['KeyW', 'ArrowUp'], gamepad: ['RT'] });
  controls.define(brake, { label: 'Brake / reverse', keys: ['KeyS', 'ArrowDown'], gamepad: ['LT'] });
  controls.define(steerLeft, { label: 'Steer left', keys: ['KeyA', 'ArrowLeft'], gamepad: ['LeftStickLeft', 'DpadLeft'] });
  controls.define(steerRight, { label: 'Steer right', keys: ['KeyD', 'ArrowRight'], gamepad: ['LeftStickRight', 'DpadRight'] });
  controls.define(handbrake, { label: 'Handbrake', keys: ['Space'], gamepad: ['A'] });
  controls.define(reset, { label: 'Back on the wheels', keys: ['KeyR'], gamepad: ['Y'] });

  const group = VEHICLE_TOUCH_GROUP;
  controls.touch.add({
    id: 'vehicle.steering',
    group,
    kind: 'steering',
    actions: { left: steerLeft, right: steerRight },
    placement: { x: 0.2, y: 0.74, size: 130 },
  });
  controls.touch.add({
    id: 'vehicle.accelerate',
    group,
    kind: 'button',
    shape: 'pedal',
    label: 'GO',
    action: accelerate,
    placement: { x: 0.9, y: 0.72, size: 150 },
  });
  controls.touch.add({
    id: 'vehicle.brake',
    group,
    kind: 'button',
    shape: 'pedal',
    label: 'BRAKE',
    action: brake,
    placement: { x: 0.79, y: 0.78, size: 120 },
  });
  controls.touch.add({
    id: 'vehicle.handbrake',
    group,
    kind: 'button',
    label: 'HB',
    action: handbrake,
    placement: { x: 0.8, y: 0.42, size: 64 },
  });
  controls.touch.add({
    id: 'vehicle.reset',
    group,
    kind: 'button',
    label: '↺',
    action: reset,
    placement: { x: 0.95, y: 0.1, size: 48 },
  });
}

/**
 * A drivable 4-wheel vehicle made with the vehicle editor (`src/game/vehicles/<file>.vehicle.json`).
 * Add it to an object from a scene file or from `game.spawn()`; the object should be a direct
 * child of the scene, render an empty group (the component adds the vehicle's model) and face -Z.
 *
 * - `file`: the vehicle's name (`"sports-car"` for `sports-car.vehicle.json`).
 * - `player`: `true` = driven by the player with `game.controls` (keyboard, gamepad or the
 *   on-screen controls); `false` = driven by code through {@link input} (AI, cutscenes). It can
 *   be changed at any time (e.g. when the player gets in or out).
 *
 * To use it, a game exposes it as `components/vehicle/vehicle.component.ts` containing
 * `export { Vehicle as default } from '@nox/framework';`
 */
export class Vehicle extends Component {
  override properties = {
    file: '',
    player: true,
  };

  private simulation: VehicleSimulation | null = null;
  private wheels: (WheelVisual | null)[] = [];
  private modelRoot: Group | null = null;
  private touchShown = false;
  private ended = false;
  private readonly pose: WheelPose = { position: new Group().position, steering: 0, rotation: 0 };

  /** `true` once `start()` ran (and until `end()`): {@link data}, {@link input} and {@link physics} are available. */
  get started(): boolean {
    return this.simulation !== null;
  }

  /** The vehicle file's contents (wheels, engine, seats, doors, camera…). Available after `start()`. */
  get data(): VehicleData {
    return this.sim().data;
  }

  /** What the driver does. With `player: false`, set it from your code every frame. */
  get input(): VehicleInput {
    return this.sim().input;
  }

  /** Forward speed in m/s (negative when reversing); 0 before `start()`. `speed * 3.6` = km/h. */
  get speed(): number {
    return this.simulation?.speed ?? 0;
  }

  /** `true` if at least one wheel touches the ground. */
  get grounded(): boolean {
    return this.simulation?.grounded ?? false;
  }

  /** The loaded model (`null` until it is loaded). */
  get model(): Object3D | null {
    return this.modelRoot;
  }

  /** The physics: Rapier body and vehicle controller. Available after `start()`. */
  get physics(): VehicleSimulation {
    return this.sim();
  }

  /** Puts the vehicle back on its wheels where it is, stopped. */
  reset(): void {
    this.sim().reset();
  }

  override start(): void {
    const file = this.game.world.registry.vehicle(this.properties.file);
    this.simulation = new VehicleSimulation(this.game.physics, file.data, this.node);
    this.wheels = file.data.wheels.map(() => null);
    defineVehicleControls(this.game.controls);
    this.syncPlayer();
    this.loadModel(file).catch((error: unknown) => {
      console.error(`${this.object.name}: could not load the vehicle's model.`, error);
    });
  }

  override update(): void {
    const simulation = this.simulation;
    if (simulation === null) return;
    this.syncPlayer();
    if (this.properties.player) this.readControls(simulation.input);

    simulation.data.wheels.forEach((_wheel, index) => {
      const visual = this.wheels[index];
      if (visual === null || visual === undefined) return;
      simulation.wheelPose(index, this.pose);
      visual.pivot.position.copy(this.pose.position);
      visual.pivot.rotation.set(0, this.pose.steering, 0);
      visual.spin.rotation.set(this.pose.rotation, 0, 0);
    });
  }

  override end(): void {
    this.ended = true;
    if (this.touchShown) this.game.controls.touch.hideGroup(VEHICLE_TOUCH_GROUP);
    this.touchShown = false;
    this.simulation?.dispose();
    this.simulation = null;
  }

  private sim(): VehicleSimulation {
    if (this.simulation === null) throw new Error(`${this.object.name}: the vehicle has not started yet.`);
    return this.simulation;
  }

  /** Shows the on-screen controls while the player drives this vehicle. */
  private syncPlayer(): void {
    const { player } = this.properties;
    if (player === this.touchShown) return;
    this.touchShown = player;
    const { touch } = this.game.controls;
    if (player) {
      touch.showGroup(VEHICLE_TOUCH_GROUP);
    } else {
      touch.hideGroup(VEHICLE_TOUCH_GROUP);
      Object.assign(this.sim().input, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    }
  }

  private readControls(input: VehicleInput): void {
    const { controls } = this.game;
    const { accelerate, brake, steerLeft, steerRight, handbrake, reset } = VEHICLE_ACTIONS;
    input.throttle = controls.value(accelerate);
    input.brake = controls.value(brake);
    input.steer = controls.axis(steerLeft, steerRight);
    input.handbrake = controls.isDown(handbrake);
    if (controls.wasPressed(reset)) this.reset();
  }

  /** Loads the model and the wheels, then fits the chassis collider to the model. */
  private async loadModel(file: VehicleFile): Promise<void> {
    const model = await loadVehicleModel(this.game.assets, file, this.node, () => this.ended);
    if (model === null) return;
    this.modelRoot = model.root;
    this.wheels = model.wheels;
    this.simulation?.setChassis(chassisFromBounds(file.data, model.bodyBounds));
  }
}
