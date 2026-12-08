import type {
  Collider,
  DynamicRayCastVehicleController,
  RigidBody as RapierBody,
} from '@dimforge/rapier3d-compat';
import type { Vehicle as VehicleData } from '@nox/formats';
import { Box3, MathUtils, Quaternion, Vector3, type Object3D } from 'three';
import { clamp } from './controls-math';
import type { Physics } from './physics';

/** What the driver does, set every frame by the player's controls or by game code (AI). */
export interface VehicleInput {
  /** Gas pedal, 0…1. */
  throttle: number;
  /** Brake pedal, 0…1. Reverses when the vehicle is (almost) stopped. */
  brake: number;
  /** Steering, -1 (full left) … 1 (full right). */
  steer: number;
  handbrake: boolean;
}

/** The chassis collider: a box in vehicle space. */
export interface ChassisBox {
  readonly center: Vector3;
  readonly halfExtents: Vector3;
}

/** A wheel's pose in vehicle space, for drawing it. */
export interface WheelPose {
  /** Wheel center. */
  readonly position: Vector3;
  /** Steering angle around the vertical axis, radians (positive = left). */
  steering: number;
  /** Spin around the axle, radians. */
  rotation: number;
}

const UP = new Vector3(0, 1, 0);
const GRAVITY = 9.81;
/** Brake applied when no pedal is pressed (rolling resistance), as a fraction of `brakeForce`. */
const COAST_BRAKE = 0.04;
/** Brake of the handbrake wheels, as a fraction of `brakeForce`. */
const HANDBRAKE = 0.8;
/** Side grip of the handbrake wheels while it is pulled (1 = normal): lets the rear slide. */
const HANDBRAKE_SIDE_GRIP = 0.5;
/** Engine power fades over the last 20% of the top speed. */
const POWER_FADE = 0.2;
/** Below this speed (m/s) the brake pedal reverses instead of braking. */
const STOPPED = 1;
/** Above this speed (m/s) the steering angle starts to shrink, for stability. */
const STEERING_FADE_START = 5;

/** How far below the wheel centers the chassis box goes, as a fraction of the wheel radius. */
const CHASSIS_BELOW_AXLE = 0.25;

/** Chassis box estimated from the wheels, used until the model is loaded. */
export function chassisFromWheels(data: VehicleData): ChassisBox {
  const xs = data.wheels.map((wheel) => Math.abs(wheel.offset[0]));
  const zs = data.wheels.map((wheel) => wheel.offset[2]);
  const radius = Math.max(...data.wheels.map((wheel) => wheel.radius));
  const bottom = Math.min(...data.wheels.map((wheel) => wheel.offset[1] - wheel.radius * CHASSIS_BELOW_AXLE));
  const top = bottom + 0.9;
  const front = Math.min(...zs) - radius * 1.3;
  const back = Math.max(...zs) + radius * 1.3;
  return {
    center: new Vector3(0, (bottom + top) / 2, (front + back) / 2),
    halfExtents: new Vector3(Math.max(...xs), (top - bottom) / 2, (back - front) / 2),
  };
}

/**
 * Chassis box from the bounds of the vehicle's model (in vehicle space, wheels excluded). Its
 * bottom stays a little below the wheel centers so the body does not scrape the ground.
 */
export function chassisFromBounds(data: VehicleData, bounds: Box3): ChassisBox {
  if (bounds.isEmpty()) return chassisFromWheels(data);
  const floor = Math.min(...data.wheels.map((wheel) => wheel.offset[1] - wheel.radius * CHASSIS_BELOW_AXLE));
  const min = bounds.min.clone();
  const max = bounds.max.clone();
  min.y = Math.max(min.y, floor);
  if (max.y - min.y < 0.2) max.y = min.y + 0.2;
  return {
    center: min.clone().add(max).multiplyScalar(0.5),
    halfExtents: max.clone().sub(min).multiplyScalar(0.5),
  };
}

/**
 * The physics of a 4-wheel vehicle from a `*.vehicle.json` file: a dynamic chassis with the
 * file's mass and center of mass, and Rapier's ray-cast vehicle controller (suspension, engine,
 * brakes, steering). Steps at the physics rate. The node is moved by the physics.
 *
 * Used by the `Vehicle` component; works without a renderer (tests).
 */
export class VehicleSimulation {
  readonly body: RapierBody;
  readonly controller: DynamicRayCastVehicleController;
  /** What the driver does. Change it any time; it is read at every physics step. */
  readonly input: VehicleInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

  private collider: Collider;
  private steering = 0;
  private readonly stopStepping: () => void;
  private readonly rotation = new Quaternion();
  private readonly forward = new Vector3();
  private readonly velocity = new Vector3();

  constructor(
    private readonly physics: Physics,
    readonly data: VehicleData,
    node: Object3D,
    chassis: ChassisBox = chassisFromWheels(data),
  ) {
    const { rapier, world } = physics;
    const { mass } = data;
    const size = chassis.halfExtents.clone().multiplyScalar(2);
    const inertia = {
      x: (mass / 12) * (size.y ** 2 + size.z ** 2),
      y: (mass / 12) * (size.x ** 2 + size.z ** 2),
      z: (mass / 12) * (size.x ** 2 + size.y ** 2),
    };
    const [cx, cy, cz] = data.centerOfMass;
    const description = rapier.RigidBodyDesc.dynamic()
      .setTranslation(node.position.x, node.position.y, node.position.z)
      .setRotation(node.quaternion)
      .setAdditionalMassProperties(mass, { x: cx, y: cy, z: cz }, inertia, { x: 0, y: 0, z: 0, w: 1 })
      .setCanSleep(false);
    this.body = world.createRigidBody(description);
    this.collider = this.createCollider(chassis);
    physics.add(this.body, node, 'dynamic');

    this.controller = world.createVehicleController(this.body);
    this.controller.indexUpAxis = 1;
    // Rapier's forward is +Z; a Nox vehicle faces -Z, so engine forces are negated below.
    this.controller.setIndexForwardAxis = 2;
    data.wheels.forEach((wheel, index) => {
      const { restLength, travel, stiffness, damping } = wheel.suspension;
      const [x, y, z] = wheel.offset;
      this.controller.addWheel({ x, y: y + restLength, z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, restLength, wheel.radius);
      this.controller.setWheelSuspensionStiffness(index, stiffness);
      this.controller.setWheelSuspensionCompression(index, damping);
      this.controller.setWheelSuspensionRelaxation(index, damping);
      this.controller.setWheelMaxSuspensionTravel(index, travel);
      this.controller.setWheelMaxSuspensionForce(index, mass * GRAVITY * 4);
    });

    this.stopStepping = physics.onStep((dt) => this.step(dt));
  }

  /** Forward speed in m/s (negative when reversing). */
  get speed(): number {
    const { x, y, z, w } = this.body.rotation();
    this.rotation.set(x, y, z, w);
    this.forward.set(0, 0, -1).applyQuaternion(this.rotation);
    const velocity = this.body.linvel();
    return this.velocity.set(velocity.x, velocity.y, velocity.z).dot(this.forward);
  }

  /** `true` if at least one wheel touches the ground. */
  get grounded(): boolean {
    return this.data.wheels.some((_wheel, index) => this.controller.wheelIsInContact(index));
  }

  /** Replaces the chassis collider (e.g. once the model is loaded and its size is known). */
  setChassis(chassis: ChassisBox): void {
    this.physics.world.removeCollider(this.collider, false);
    this.collider = this.createCollider(chassis);
  }

  /** Pose of a wheel in vehicle space (suspension, steering and spin applied). */
  wheelPose(index: number, out: WheelPose): WheelPose {
    const wheel = this.data.wheels[index];
    if (wheel === undefined) throw new Error(`Vehicle "${this.data.name}" has no wheel ${index}.`);
    const restLength = wheel.suspension.restLength;
    const length = this.controller.wheelSuspensionLength(index) ?? restLength;
    out.position.set(wheel.offset[0], wheel.offset[1] + restLength - length, wheel.offset[2]);
    out.steering = this.controller.wheelSteering(index) ?? 0;
    out.rotation = this.controller.wheelRotation(index) ?? 0;
    return out;
  }

  /** Puts the vehicle back on its wheels, `lift` meters higher, facing the same way, stopped. */
  reset(lift = 1): void {
    const { x, y, z, w } = this.body.rotation();
    this.rotation.set(x, y, z, w);
    this.forward.set(0, 0, -1).applyQuaternion(this.rotation);
    const yaw = Math.atan2(-this.forward.x, -this.forward.z);
    const upright = new Quaternion().setFromAxisAngle(UP, yaw);
    const position = this.body.translation();
    this.body.setTranslation({ x: position.x, y: position.y + lift, z: position.z }, true);
    this.body.setRotation(upright, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steering = 0;
  }

  /** Removes the vehicle from the simulation. */
  dispose(): void {
    this.stopStepping();
    this.physics.world.removeVehicleController(this.controller);
    this.physics.remove(this.body);
  }

  private createCollider(chassis: ChassisBox): Collider {
    const { rapier, world } = this.physics;
    const { center, halfExtents } = chassis;
    const description = rapier.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z)
      .setTranslation(center.x, center.y, center.z)
      .setDensity(0)
      .setFriction(0.3);
    return world.createCollider(description, this.body);
  }

  /** One physics step: pedals and steering to engine forces, brakes and wheel angles. */
  private step(dt: number): void {
    const { data, controller, input } = this;
    const { maxSpeed, reverseSpeed, acceleration, brakeForce, steeringAngle } = data.engine;
    const throttle = clamp(input.throttle, 0, 1);
    const brakePedal = clamp(input.brake, 0, 1);
    const speed = this.speed;

    let drive = 0;
    let braking = 0;
    if (throttle > 0) {
      if (speed > -STOPPED) drive = throttle;
      else braking = throttle;
    }
    if (brakePedal > 0) {
      if (speed > STOPPED) braking = Math.max(braking, brakePedal);
      else if (throttle === 0) drive = -brakePedal;
    }
    if (throttle === 0 && brakePedal === 0) braking = COAST_BRAKE;

    let power = 0;
    if (drive > 0) power = clamp((maxSpeed - speed) / (maxSpeed * POWER_FADE), 0, 1);
    if (drive < 0) power = clamp((reverseSpeed + speed) / (reverseSpeed * POWER_FADE), 0, 1);
    // Above the top speed (e.g. downhill) the engine holds the vehicle back a little.
    if (drive !== 0 && power === 0) braking = Math.max(braking, COAST_BRAKE);

    const driven = data.wheels.filter((wheel) => wheel.drive).length || 1;
    const braked = data.wheels.filter((wheel) => wheel.brake).length || 1;
    const handbraked = data.wheels.filter((wheel) => wheel.handbrake).length || 1;
    const engineForce = (data.mass * acceleration * drive * power) / driven;
    const brakeImpulse = (data.mass * brakeForce * braking * dt) / braked;
    const handbrakeImpulse = input.handbrake ? (data.mass * brakeForce * HANDBRAKE * dt) / handbraked : 0;

    const maxAngle = MathUtils.degToRad(steeringAngle);
    const fade = 1 / (1 + Math.max(0, Math.abs(speed) - STEERING_FADE_START) / 15);
    const target = -clamp(input.steer, -1, 1) * maxAngle * fade;
    const rate = maxAngle * 3 * dt;
    this.steering += clamp(target - this.steering, -rate, rate);

    data.wheels.forEach((wheel, index) => {
      // Rapier pushes along +Z; the vehicle drives along -Z.
      controller.setWheelEngineForce(index, wheel.drive ? -engineForce : 0);
      const handbrake = wheel.handbrake ? handbrakeImpulse : 0;
      controller.setWheelBrake(index, Math.max(wheel.brake ? brakeImpulse : 0, handbrake));
      controller.setWheelSideFrictionStiffness(index, handbrake > 0 ? HANDBRAKE_SIDE_GRIP : 1);
      controller.setWheelSteering(index, wheel.steering ? this.steering : 0);
    });
    controller.updateVehicle(dt);
  }
}
