import { Vector3 } from 'three';
import { Behavior } from '@nox/framework';
import type Player from './player.object';

/** Moves the player with WASD / arrow keys; the camera keeps looking at it. */
export default class PlayerBehavior extends Behavior<Player> {
  private readonly direction = new Vector3();
  private readonly cameraOffset = new Vector3();

  override start(): void {
    this.cameraOffset.copy(this.game.camera.position).sub(this.node.position);
    // Interaction areas (`interactable` components, furniture) are tested against the player.
    this.game.interactions.actor = this.node;
  }

  override end(): void {
    if (this.game.interactions.actor === this.node) this.game.interactions.actor = null;
  }

  override update(dt: number): void {
    const x = this.input.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
    const z = this.input.axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']);
    this.direction.set(x, 0, z);
    if (this.direction.lengthSq() > 0) {
      this.direction.normalize();
      this.node.position.addScaledVector(this.direction, this.object.properties.speed * dt);
      this.node.rotation.y = Math.atan2(this.direction.x, this.direction.z);
    }
    this.game.camera.position.copy(this.node.position).add(this.cameraOffset);
    this.game.camera.lookAt(this.node.position);
  }
}
