import { parseFormat, type Vehicle as VehicleData } from '@nox/formats';
import { Group } from 'three';
import { describe, expect, it } from 'vitest';
import { Physics } from './physics';
import { VehicleSimulation, chassisFromWheels, type WheelPose } from './vehicle-simulation';

function demoVehicle(): VehicleData {
  const result = parseFormat('vehicle', {
    format: 'nox.vehicle',
    version: 1,
    name: 'test-car',
    model: 'car.glb',
    wheels: [
      { position: 'front-left', offset: [-0.8, 0.35, -1.25], steering: true, drive: false },
      { position: 'front-right', offset: [0.8, 0.35, -1.25], steering: true, drive: false },
      { position: 'rear-left', offset: [-0.8, 0.35, 1.25], steering: false, drive: true, handbrake: true },
      { position: 'rear-right', offset: [0.8, 0.35, 1.25], steering: false, drive: true, handbrake: true },
    ],
  });
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.value;
}

async function setup() {
  const physics = await Physics.create();
  const { rapier, world } = physics;
  const ground = world.createRigidBody(rapier.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  world.createCollider(rapier.ColliderDesc.cuboid(2000, 0.5, 2000), ground);
  const node = new Group();
  node.position.set(0, 0.3, 0);
  const vehicle = new VehicleSimulation(physics, demoVehicle(), node);
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) physics.step(1 / 60);
  };
  return { physics, node, vehicle, run };
}

describe('VehicleSimulation', () => {
  it('rests on its suspension', async () => {
    const { physics, node, vehicle, run } = await setup();
    run(2);
    expect(vehicle.grounded).toBe(true);
    // Wheel centers at y = 0.35 in the file; the springs compress a little under the weight.
    expect(node.position.y).toBeGreaterThan(-0.2);
    expect(node.position.y).toBeLessThan(0.15);
    expect(Math.abs(vehicle.speed)).toBeLessThan(0.05);
    physics.dispose();
  });

  it('drives forward (-Z), brakes and reverses', async () => {
    const { physics, node, vehicle, run } = await setup();
    run(1);
    vehicle.input.throttle = 1;
    run(3);
    expect(vehicle.speed).toBeGreaterThan(10);
    expect(node.position.z).toBeLessThan(-10);
    expect(Math.abs(node.position.x)).toBeLessThan(0.5);

    vehicle.input.throttle = 0;
    vehicle.input.brake = 1;
    run(3);
    // Stopped, then reversing with the brake pedal still pressed.
    expect(vehicle.speed).toBeLessThan(0);
    physics.dispose();
  });

  it('stays under its top speed', async () => {
    const { physics, vehicle, run } = await setup();
    run(1);
    vehicle.input.throttle = 1;
    run(15);
    expect(vehicle.speed).toBeLessThanOrEqual(vehicle.data.engine.maxSpeed + 0.5);
    expect(vehicle.speed).toBeGreaterThan(vehicle.data.engine.maxSpeed * 0.7);
    physics.dispose();
  });

  it('turns right with a positive steer and left with a negative one', async () => {
    const turn = async (steer: number) => {
      const { physics, node, vehicle, run } = await setup();
      run(1);
      vehicle.input.throttle = 0.6;
      vehicle.input.steer = steer;
      run(2);
      const x = node.position.x;
      const pose: WheelPose = { position: node.position.clone(), steering: 0, rotation: 0 };
      vehicle.wheelPose(0, pose);
      physics.dispose();
      return { x, steering: pose.steering };
    };
    const right = await turn(1);
    const left = await turn(-1);
    expect(right.x).toBeGreaterThan(1);
    expect(left.x).toBeLessThan(-1);
    // Wheel steering is positive to the left (rotation around +Y).
    expect(left.steering).toBeGreaterThan(0);
    expect(right.steering).toBeLessThan(0);
  });

  it('spins the wheels backwards around +X when driving forward', async () => {
    const { physics, vehicle, run } = await setup();
    run(1);
    vehicle.input.throttle = 1;
    run(1);
    const pose: WheelPose = { position: new Group().position, steering: 0, rotation: 0 };
    vehicle.wheelPose(2, pose);
    // Rolling towards -Z, the top of the wheel moves forward: a negative rotation around +X.
    expect(pose.rotation).toBeLessThan(0);
    physics.dispose();
  });

  it('can be put back on its wheels', async () => {
    const { physics, node, vehicle, run } = await setup();
    vehicle.body.setTranslation({ x: 0, y: 2, z: 0 }, true);
    vehicle.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true); // upside down
    run(2);
    expect(vehicle.grounded).toBe(false);
    vehicle.reset();
    run(2);
    expect(vehicle.grounded).toBe(true);
    expect(node.quaternion.angleTo(new Group().quaternion)).toBeLessThan(0.1);
    physics.dispose();
  });

  it('estimates a chassis between the wheels', () => {
    const box = chassisFromWheels(demoVehicle());
    expect(box.halfExtents.x).toBeCloseTo(0.8);
    expect(box.center.z).toBeCloseTo(0);
    expect(box.center.y - box.halfExtents.y).toBeLessThan(0.35);
  });
});
