import { Group, type Object3D } from 'three';
import { GameObject } from '@nox/framework';

/**
 * The player's car. Its model, wheels and physics come from the `vehicle` component, which
 * reads `vehicles/demo-car.vehicle.json` (made with the vehicle editor). It faces -Z.
 */
export default class Car extends GameObject {
  override properties = {};

  render(): Object3D {
    return new Group();
  }
}
