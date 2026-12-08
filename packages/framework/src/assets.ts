import { LoadingManager, type AnimationClip, type Object3D } from 'three';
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
  private readonly manager = new LoadingManager();
  private readonly loader = new GLTFLoader(this.manager);
  private readonly models = new Map<string, Promise<Model>>();
  private files: Readonly<Record<string, string>> = {};

  constructor() {
    // Project paths (and the files a .gltf references next to it) become their served URLs.
    this.manager.setURLModifier((url) => this.files[url] ?? url);
  }

  /**
   * Tells where the game's asset files are served (`Registry.files`): in a build they get new
   * names, and `/src/game/vehicles/car.glb` must become e.g. `./assets/car-1a2b3c.glb`.
   * Called by the game.
   */
  setFiles(files: Readonly<Record<string, string>>): void {
    this.files = files;
  }

  /** The URL a project path is served at (the path itself if it is not a known asset file). */
  url(path: string): string {
    return this.files[path] ?? path;
  }

  /**
   * Loads a glTF/GLB file: a URL relative to the page (`/models/car.glb`, from `public/`) or the
   * project path of a file in `src/game/` (`/src/game/vehicles/car.glb`).
   */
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
