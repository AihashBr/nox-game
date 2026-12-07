import { BoxGeometry, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { GameObject } from '@nox/framework';

/** A simple box. Has no behavior of its own: add components (spin, lifetime) to animate it. */
export default class Crate extends GameObject {
  override properties = {
    size: 1,
    color: '#b5835a',
  };

  render(): Object3D {
    const { size, color } = this.properties;
    const mesh = new Mesh(new BoxGeometry(size, size, size), new MeshStandardMaterial({ color }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}
