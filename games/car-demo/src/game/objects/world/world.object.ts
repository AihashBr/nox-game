import { Group, type Object3D } from 'three';
import { GameObject } from '@nox/framework';

/** Holds a world made with the world editor: its `landscape` and `sky` components fill it. */
export default class World extends GameObject {
  override properties = {};

  render(): Object3D {
    return new Group();
  }
}
