import { Group, type Object3D } from 'three';
import { GameObject } from '@nox/framework';

/** On-screen help panel. Has no 3D representation, only a UI. */
export default class Hud extends GameObject {
  override properties = {
    title: 'Nox Framework',
  };

  render(): Object3D {
    return new Group();
  }
}
