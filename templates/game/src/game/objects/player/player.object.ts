import { CapsuleGeometry, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { GameObject } from '@nox/framework';

/** The player: a capsule moved with the keyboard. Replace the capsule with your character. */
export default class Player extends GameObject {
  override properties = {
    color: '#3a86ff',
    /** Meters per second. */
    speed: 4,
  };

  render(): Object3D {
    const mesh = new Mesh(new CapsuleGeometry(0.4, 1, 8, 16), new MeshStandardMaterial({ color: this.properties.color }));
    mesh.geometry.translate(0, 0.9, 0); // origin at the feet
    mesh.castShadow = true;
    return mesh;
  }
}
