import { MathUtils } from 'three';
import { Component } from '@nox/framework';

/** Rotates the object around its vertical axis. */
export default class Spin extends Component {
  override properties = {
    /** Degrees per second. */
    speed: 90,
  };

  override update(dt: number): void {
    this.node.rotation.y += MathUtils.degToRad(this.properties.speed) * dt;
  }
}
