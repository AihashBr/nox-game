import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { GameObject } from '@nox/framework';

/** The player's car. Its forward direction is -Z. */
export default class Car extends GameObject {
  override properties = {
    color: '#d62828',
    /** Steering speed, in degrees per second. */
    turnSpeed: 120,
  };

  render(): Object3D {
    const car = new Group();
    const paint = new MeshStandardMaterial({ color: this.properties.color });
    const glass = new MeshStandardMaterial({ color: '#9ad1f5' });
    const rubber = new MeshStandardMaterial({ color: '#222222' });

    const body = new Mesh(new BoxGeometry(1.6, 0.5, 3), paint);
    body.position.y = 0.55;
    const cabin = new Mesh(new BoxGeometry(1.3, 0.45, 1.5), glass);
    cabin.position.set(0, 1.0, 0.2);
    car.add(body, cabin);

    const wheelGeometry = new CylinderGeometry(0.35, 0.35, 0.3, 16);
    wheelGeometry.rotateZ(Math.PI / 2);
    for (const [x, z] of [[-0.8, -1], [0.8, -1], [-0.8, 1], [0.8, 1]] as const) {
      const wheel = new Mesh(wheelGeometry, rubber);
      wheel.position.set(x, 0.35, z);
      car.add(wheel);
    }

    car.traverse((child) => {
      child.castShadow = true;
    });
    return car;
  }
}
