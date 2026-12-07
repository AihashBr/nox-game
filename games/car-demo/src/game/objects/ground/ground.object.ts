import { Mesh, MeshStandardMaterial, PlaneGeometry, type Object3D } from 'three';
import { GameObject } from '@nox/framework';

/** A flat square floor. */
export default class Ground extends GameObject {
  override properties = {
    size: 50,
    color: '#4a7c3f',
  };

  render(): Object3D {
    const geometry = new PlaneGeometry(this.properties.size, this.properties.size);
    geometry.rotateX(-Math.PI / 2);
    const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: this.properties.color }));
    mesh.receiveShadow = true;
    return mesh;
  }
}
