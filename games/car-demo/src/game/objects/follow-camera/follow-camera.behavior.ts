import { Quaternion, Vector3 } from 'three';
import { Behavior, Vehicle } from '@nox/framework';
import type FollowCamera from './follow-camera.object';

const UP = new Vector3(0, 1, 0);

export default class FollowCameraBehavior extends Behavior<FollowCamera> {
  private readonly desired = new Vector3();
  private readonly lookAt = new Vector3();
  private readonly offset = new Vector3();
  private readonly target = new Vector3();
  private readonly heading = new Quaternion();
  private readonly forward = new Vector3();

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

    // A vehicle brings its own camera settings (vehicle editor → "Driving camera").
    const vehicle = followed.getComponent(Vehicle);
    const camera = vehicle?.started === true ? vehicle.data.camera : undefined;
    this.offset.set(0, height, distance);
    this.target.set(0, 1, 0);
    if (camera !== undefined) {
      this.offset.fromArray(camera.offset);
      this.target.fromArray(camera.lookAtOffset);
      if (this.game.camera.fov !== camera.fov) {
        this.game.camera.fov = camera.fov;
        this.game.camera.updateProjectionMatrix();
      }
    }

    // Only the heading: the camera does not shake when the body pitches or rolls.
    const node = followed.node;
    this.forward.set(0, 0, -1).applyQuaternion(node.quaternion);
    this.heading.setFromAxisAngle(UP, Math.atan2(-this.forward.x, -this.forward.z));

    this.desired.copy(this.offset).applyQuaternion(this.heading).add(node.position);
    this.game.camera.position.lerp(this.desired, amount);
    this.lookAt.copy(this.target).applyQuaternion(this.heading).add(node.position);
    this.game.camera.lookAt(this.lookAt);
  }
}
