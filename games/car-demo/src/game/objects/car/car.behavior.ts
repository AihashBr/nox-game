import { MathUtils, Vector3 } from 'three';
import { Behavior } from '@nox/framework';
import Lifetime from '../../components/lifetime/lifetime.component';
import Speed from '../../components/speed/speed.component';
import RigidBody from '../../components/rigid-body/rigid-body.component';
import Crate from '../crate/crate.object';
import type Car from './car.object';

const CRATE_COLORS = ['#e76f51', '#f4a261', '#e9c46a', '#2a9d8f', '#8ab17d'] as const;

/** Drives the car with the keyboard and drops crates with Space. */
export default class CarBehavior extends Behavior<Car> {
  override update(dt: number): void {
    const speed = this.object.requireComponent(Speed);
    const { acceleration, max } = speed.properties;

    // W/S or Up/Down: accelerate and brake/reverse.
    const throttle = this.input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    if (throttle !== 0) {
      speed.current += throttle * acceleration * dt;
    } else {
      // Friction: slow down towards zero when no key is pressed.
      speed.current = MathUtils.damp(speed.current, 0, 1.5, dt);
    }
    speed.current = MathUtils.clamp(speed.current, -max / 2, max);

    // A/D or Left/Right: steer. Only while moving; reversed when going backwards.
    const steer = this.input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']);
    const steering = Math.min(Math.abs(speed.current) / 3, 1) * Math.sign(speed.current);
    this.node.rotation.y += MathUtils.degToRad(this.object.properties.turnSpeed) * steer * steering * dt;

    this.node.translateZ(-speed.current * dt);

    if (this.input.wasPressed('Space')) this.dropCrate();
  }

  private dropCrate(): void {
    const behind = new Vector3(0, 1.2, 2.2).applyQuaternion(this.node.quaternion).add(this.node.position);
    const color = CRATE_COLORS[Math.floor(Math.random() * CRATE_COLORS.length)] ?? '#ffffff';
    this.game.spawn(Crate, {
      name: 'Dropped crate',
      position: behind.toArray(),
      properties: { size: 0.8, color },
      components: [
        { type: RigidBody, properties: { size: [0.8, 0.8, 0.8], restitution: 0.3 } },
        { type: Lifetime, properties: { seconds: 8 } },
      ],
    });
  }
}
