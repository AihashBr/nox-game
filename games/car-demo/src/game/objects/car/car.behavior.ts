import { Vector3 } from 'three';
import { Behavior } from '@nox/framework';
import Lifetime from '../../components/lifetime/lifetime.component';
import RigidBody from '../../components/rigid-body/rigid-body.component';
import Crate from '../crate/crate.object';
import type Car from './car.object';

const CRATE_COLORS = ['#e76f51', '#f4a261', '#e9c46a', '#2a9d8f', '#8ab17d'] as const;

/** An action of this game, next to the vehicle actions of the framework. */
export const DROP_CRATE = 'car-demo.drop-crate';

/**
 * Drops crates behind the car. Driving itself is done by the `vehicle` component, which reads
 * the player's controls (keyboard, gamepad or the on-screen controls on a phone).
 */
export default class CarBehavior extends Behavior<Car> {
  override start(): void {
    const { controls } = this.game;
    if (!controls.has(DROP_CRATE)) {
      controls.define(DROP_CRATE, { label: 'Drop a crate', keys: ['KeyC'], gamepad: ['X'] });
      controls.touch.add({
        id: DROP_CRATE,
        group: 'car-demo',
        kind: 'button',
        label: 'CRATE',
        action: DROP_CRATE,
        placement: { x: 0.66, y: 0.5, size: 64 },
      });
    }
    controls.touch.showGroup('car-demo');
    // The car is the player: interaction areas (the doorbell, the checkpoint) are tested against it.
    this.game.interactions.actor = this.node;
  }

  override update(): void {
    if (this.game.controls.wasPressed(DROP_CRATE)) this.dropCrate();
  }

  override end(): void {
    this.game.controls.touch.hideGroup('car-demo');
    if (this.game.interactions.actor === this.node) this.game.interactions.actor = null;
  }

  private dropCrate(): void {
    const behind = new Vector3(0, 1.4, 3).applyQuaternion(this.node.quaternion).add(this.node.position);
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
