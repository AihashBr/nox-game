import { Vector3 } from 'three';
import { Behavior } from '@nox/framework';
import type FollowCamera from './follow-camera.object';

export default class FollowCameraBehavior extends Behavior<FollowCamera> {
  private readonly desired = new Vector3();
  private readonly lookAt = new Vector3();

  override start(): void {
    this.followTarget(1);
  }

  override update(dt: number): void {
    const { smoothing } = this.object.properties;
    // Frame-rate independent smoothing factor.
    this.followTarget(1 - Math.exp(-smoothing * dt));
  }

  private followTarget(amount: number): void {
    const { target, distance, height } = this.object.properties;
    const followed = this.game.find(target);
    if (followed === undefined) return;

    const node = followed.node;
    this.desired.set(0, height, distance).applyQuaternion(node.quaternion).add(node.position);
    this.game.camera.position.lerp(this.desired, amount);
    this.lookAt.copy(node.position).y += 1;
    this.game.camera.lookAt(this.lookAt);
  }
}
