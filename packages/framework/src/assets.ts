import type { AnimationClip, Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';

/** A loaded glTF model: a private copy of its scene graph plus its animation clips. */
export interface Model {
  readonly scene: Object3D;
  readonly animations: readonly AnimationClip[];
}

/**
 * Loads and caches assets. Each URL is downloaded and parsed once; every `model()` call returns
 * an independent copy (skeletons included), so the same model can be used by many objects.
 * Reached through `game.assets`.
 */
export class Assets {
  private readonly loader = new GLTFLoader();
  private readonly models = new Map<string, Promise<Model>>();

  /** Loads a glTF/GLB file (URL relative to the page, e.g. `/models/car.glb`). */
  async model(url: string): Promise<Model> {
    let source = this.models.get(url);
    if (source === undefined) {
      source = this.loader.loadAsync(url).then(({ scene, animations }) => ({ scene, animations }));
      this.models.set(url, source);
      // Do not cache failures, so a later call can retry.
      source.catch(() => this.models.delete(url));
    }
    const { scene, animations } = await source;
    return { scene: clone(scene), animations };
  }

  /** Downloads models ahead of time (e.g. before a scene starts), so `model()` resolves at once. */
  async preload(urls: readonly string[]): Promise<void> {
    await Promise.all(urls.map((url) => this.model(url)));
  }
}
