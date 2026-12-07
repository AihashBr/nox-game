import { DirectionalLight, Group, HemisphereLight, type Object3D } from 'three';
import { GameObject } from '@nox/framework';

/** Scene lighting: a sky light plus a directional "sun" that casts shadows. */
export default class Sun extends GameObject {
  override properties = {
    color: '#ffffff',
    intensity: 2.5,
    shadowArea: 30,
  };

  render(): Object3D {
    const group = new Group();
    group.add(new HemisphereLight('#bfe3ff', '#3b4a2a', 1));

    const light = new DirectionalLight(this.properties.color, this.properties.intensity);
    light.castShadow = true;
    const area = this.properties.shadowArea;
    light.shadow.camera.left = -area;
    light.shadow.camera.right = area;
    light.shadow.camera.top = area;
    light.shadow.camera.bottom = -area;
    light.shadow.mapSize.set(2048, 2048);
    group.add(light);

    return group;
  }
}
