import type RAPIER from '@dimforge/rapier3d-compat';
import { ACESFilmicToneMapping, Vector3, type Fog, type FogExp2, type ToneMapping } from 'three';
import type { World as WorldData } from '@nox/formats';
import { Component } from './component';
import { SCATTER_STRIDE } from './foliage';
import { loadLandscape, type LandscapeModel } from './landscape-model';
import { SkySystem } from './sky';

/**
 * The terrain of a world made with the world editor (`src/game/worlds/<file>.world.json`): heights,
 * painted texture layers, models placed with the model brush (grass, trees, rocks…) and water,
 * with a heightfield collider and trunk colliders. Add it to an object that is a direct child of
 * the scene and renders an empty group. Add a {@link Sky} component for the sky and the time of day.
 *
 * - `file`: the world's name (`"island"` for `island.world.json`).
 * - `collisions`: build the colliders (needs `game.physics`). The physics waits while the terrain
 *   loads, so nothing falls through it.
 *
 * To use it, a game exposes it as `components/landscape/landscape.component.ts` containing
 * `export { Landscape as default } from '@nox/framework';`
 */
export class Landscape extends Component {
  override properties = {
    file: '',
    collisions: true,
  };

  private built: LandscapeModel | null = null;
  private body: RAPIER.RigidBody | null = null;
  private ended = false;

  /** The terrain, foliage and water (`null` while loading). */
  get model(): LandscapeModel | null {
    return this.built;
  }

  /** The file's contents. */
  get data(): WorldData {
    return this.game.world.registry.world(this.properties.file).data;
  }

  /**
   * Height of the ground at a world position (x, z), meters; `null` outside the terrain or while
   * it loads. Use it to place things on the ground.
   */
  heightAt(x: number, z: number): number | null {
    const model = this.built;
    if (model === null) return null;
    const local = this.node.worldToLocal(new Vector3(x, 0, z));
    const half = model.field.size / 2;
    if (Math.abs(local.x) > half || Math.abs(local.z) > half) return null;
    local.y = model.field.heightAt(local.x, local.z);
    return this.node.localToWorld(local).y;
  }

  override start(): void {
    const file = this.game.world.registry.world(this.properties.file);
    const release = this.properties.collisions ? this.game.physics.hold() : (): void => {};
    loadLandscape(file.data, file.folder, this.game.assets)
      .then((model) => {
        if (this.ended) {
          model.dispose();
          return;
        }
        this.node.add(model.root);
        this.built = model;
        if (this.properties.collisions) {
          this.buildColliders(model);
          model.foliageReady.then(() => this.addTrunks(model), () => {});
        }
      })
      .catch((error: unknown) => console.error(`Landscape "${this.properties.file}":`, error))
      .finally(release);
  }

  override update(dt: number): void {
    const sky = this.object.components.find((component): component is Sky => component instanceof Sky);
    this.built?.update(dt, this.game.camera, sky?.system?.horizon);
  }

  override end(): void {
    this.ended = true;
    if (this.body !== null) {
      this.game.physics.remove(this.body);
      this.body = null;
    }
    this.built?.dispose();
    this.built = null;
  }

  private buildColliders(model: LandscapeModel): void {
    const { rapier, world } = this.game.physics;
    const node = this.node;
    const body = world.createRigidBody(
      rapier.RigidBodyDesc.fixed().setTranslation(node.position.x, node.position.y, node.position.z).setRotation(node.quaternion),
    );
    this.body = body;
    this.game.physics.add(body, node, 'fixed');
    const { field } = model;
    const cells = field.resolution - 1;
    world.createCollider(rapier.ColliderDesc.heightfield(cells, cells, field.toRapier(), { x: field.size, y: 1, z: field.size }), body);
  }

  /** Cylinders for foliage types with `collision: "trunk"`. */
  private addTrunks(model: LandscapeModel): void {
    const body = this.body;
    if (body === null || this.ended) return;
    const { rapier, world } = this.game.physics;
    const types = this.data.foliage;
    types.forEach((type, index) => {
      if (type.collision !== 'trunk') return;
      const list = model.scatter[index];
      const height = model.foliageHeights[index] ?? 0;
      if (list === undefined || height <= 0) return;
      for (let at = 0; at < list.length; at += SCATTER_STRIDE) {
        const x = list[at] ?? 0;
        const z = list[at + 1] ?? 0;
        const scale = list[at + 3] ?? 1;
        const half = (height * scale) / 2;
        const ground = model.field.heightAt(x, z) - type.sink * scale;
        world.createCollider(rapier.ColliderDesc.cylinder(half, type.trunkRadius * scale).setTranslation(x, ground + half, z), body);
      }
    });
  }
}

/**
 * The sky of a world file: atmosphere, sun, moon and stars, volumetric clouds, fog and the
 * day/night cycle, with a sun (or moon) light that casts shadows around the camera and a sky
 * light. Turns on ACES filmic tone mapping. Usually on the same object as {@link Landscape}.
 *
 * - `file`: the world's name.
 * - `lights`: add the sun/moon and sky lights (turn off to light the scene yourself).
 * - `fog`: use the sky-colored fog of the world file.
 * - `shadowDistance`: meters around the camera covered by shadows.
 *
 * Time: {@link hour} (0–24), {@link fixed} (stop the cycle), {@link timeScale}.
 * To use it, a game exposes it as `components/sky/sky.component.ts` containing
 * `export { Sky as default } from '@nox/framework';`
 */
export class Sky extends Component {
  override properties = {
    file: '',
    lights: true,
    fog: true,
    shadowDistance: 60,
  };

  private built: SkySystem | null = null;
  private previous: { fog: Fog | FogExp2 | null; toneMapping: ToneMapping; exposure: number } | null = null;

  /** The sky (null before `start()`). */
  get system(): SkySystem | null {
    return this.built;
  }

  /** Time of day, hours (0–24). */
  get hour(): number {
    return this.built?.hour ?? this.game.world.registry.world(this.properties.file).data.time.hour;
  }

  set hour(value: number) {
    if (this.built !== null) this.built.hour = ((value % 24) + 24) % 24;
  }

  /** When true, the time does not move. */
  get fixed(): boolean {
    return this.built?.fixed ?? true;
  }

  set fixed(value: boolean) {
    if (this.built !== null) this.built.fixed = value;
  }

  /** Multiplies the speed of the day cycle (1 = the file's `dayMinutes`). */
  get timeScale(): number {
    return this.built?.timeScale ?? 1;
  }

  set timeScale(value: number) {
    if (this.built !== null) this.built.timeScale = value;
  }

  /** True between dusk and dawn. */
  get isNight(): boolean {
    return this.built?.isNight ?? false;
  }

  override start(): void {
    const data = this.game.world.registry.world(this.properties.file).data;
    const sky = new SkySystem(data, { lights: this.properties.lights });
    sky.shadowDistance = this.properties.shadowDistance;
    this.built = sky;
    // The sky follows the camera: keep it out of the object's transform.
    this.game.scene.add(sky.root);
    const renderer = this.game.renderer;
    this.previous = { fog: this.game.scene.fog, toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure };
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = sky.exposure;
    if (this.properties.fog) this.game.scene.fog = sky.fog;
    sky.update(0, this.game.camera);
  }

  override update(dt: number): void {
    this.built?.update(dt, this.game.camera);
  }

  override end(): void {
    const sky = this.built;
    if (sky === null) return;
    sky.root.removeFromParent();
    sky.dispose();
    this.built = null;
    if (this.previous !== null) {
      if (this.game.scene.fog === sky.fog) this.game.scene.fog = this.previous.fog;
      this.game.renderer.toneMapping = this.previous.toneMapping;
      this.game.renderer.toneMappingExposure = this.previous.exposure;
    }
  }
}
