import { Group, type Object3D } from 'three';
import { GameObject } from '@nox/framework';

/** Makes the game camera follow another object. Invisible: it only has a behavior. */
export default class FollowCamera extends GameObject {
  override properties = {
    /** Name of the object to follow. */
    target: '',
    distance: 8,
    height: 4,
    /** Higher values follow faster. */
    smoothing: 4,
  };

  render(): Object3D {
    return new Group();
  }
}
