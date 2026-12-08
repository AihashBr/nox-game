import { Group, type Object3D } from 'three';
import { GameObject } from '@nox/framework';

/**
 * A house. Its walls, rooms, furniture, roof and colliders come from the `building` component,
 * which reads `buildings/<file>.building.json` (made with the building editor).
 */
export default class House extends GameObject {
  override properties = {};

  render(): Object3D {
    return new Group();
  }
}
