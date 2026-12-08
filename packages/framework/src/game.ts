import { Color, PerspectiveCamera, Vector3, WebGLRenderer } from 'three';
import type { Scene as SceneData } from '@nox/formats';
import { Assets } from './assets';
import type { ComponentClass } from './component';
import { Controls } from './controls';
import type { GameObject, GameObjectClass } from './game-object';
import { Input } from './input';
import { Interactions } from './interactions';
import { Physics } from './physics';
import type { PropertyValue, Vector3Tuple } from './properties';
import { Registry } from './registry';
import { installStyles } from './styles';
import { World } from './world';

export interface GameOptions {
  /** Element the game is drawn into. It should have a size (e.g. 100% of the page). */
  container: HTMLElement;
  /** Name of the first scene: a folder in `src/game/scenes/`. */
  startScene: string;
  /** Gravity, in m/s². Defaults to `[0, -9.81, 0]`. */
  gravity?: Vector3Tuple;
  /** Registry to use. Defaults to the game files discovered in `src/game/`. */
  registry?: Registry;
}

/** A component to attach when spawning an object. */
export interface ComponentSpec {
  type: string | ComponentClass;
  properties?: Readonly<Record<string, PropertyValue>>;
}

/** Options of {@link Game.spawn}. */
export interface SpawnOptions<P extends object = Record<string, PropertyValue>> {
  name?: string;
  position?: Vector3Tuple;
  /** Rotation in degrees. */
  rotation?: Vector3Tuple;
  scale?: Vector3Tuple;
  properties?: P;
  components?: readonly ComponentSpec[];
  parent?: GameObject;
}

/** Longest frame step, in seconds; avoids huge jumps after the tab was in the background. */
const MAX_DELTA = 0.1;

/**
 * The game controller: loads scenes, creates objects and runs the game loop,
 * calling the lifecycle methods of behaviors, components and UIs.
 */
export class Game {
  readonly camera = new PerspectiveCamera(60, 1, 0.1, 1000);
  readonly renderer: WebGLRenderer;
  /** Raw keyboard state. Prefer {@link controls}, which also covers gamepads and touch screens. */
  readonly input: Input;
  /**
   * Player controls for keyboard, gamepad and touch screen: named actions, remapping,
   * sensitivity, on-screen controls. See {@link Controls}.
   */
  readonly controls: Controls;
  /** Loads and caches models. */
  readonly assets = new Assets();
  /** The physics simulation. Add `RigidBody` components to objects to use it. */
  readonly physics: Physics;
  readonly world: World;
  /**
   * Interaction zones (furniture made in the furniture editor, `Interactable` components): set
   * `game.interactions.actor` to the player's object. See {@link Interactions}.
   */
  readonly interactions: Interactions;

  private readonly uiLayer: HTMLDivElement;
  private readonly resizeObserver: ResizeObserver;
  private readonly projected = new Vector3();
  private pendingScene: string | null = null;
  private currentScene: string | null = null;
  private elapsed = 0;
  private lastFrameTime = 0;
  private frameRequest: number | null = null;

  private constructor(
    private readonly options: GameOptions,
    registry: Registry,
    physics: Physics,
  ) {
    const { container } = options;
    this.physics = physics;
    installStyles();

    this.renderer = new WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    container.append(this.renderer.domElement);

    this.uiLayer = document.createElement('div');
    this.uiLayer.className = 'nox-ui';
    container.append(this.uiLayer);

    this.world = new World(registry, { game: this, uiLayer: this.uiLayer });
    this.assets.setFiles(registry.files);
    this.input = new Input(window);
    this.controls = new Controls({ input: this.input, target: window, container });
    this.interactions = new Interactions(this, this.uiLayer, registry.interactionScripts);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  /** Loads every object, component and scene of the game, then creates the game. */
  static async create(options: GameOptions): Promise<Game> {
    const registry = options.registry ?? (await Registry.load());
    const physics = await Physics.create(options.gravity);
    return new Game(options, registry, physics);
  }

  /** The three.js scene. */
  get scene(): World['scene'] {
    return this.world.scene;
  }

  /** Seconds since the game started. */
  get time(): number {
    return this.elapsed;
  }

  /** Name of the current scene. */
  get sceneName(): string | null {
    return this.currentScene;
  }

  /** Number of live objects (children included). */
  get objectCount(): number {
    return this.world.objects.length;
  }

  /** Loads the start scene and starts the game loop. */
  start(): void {
    if (this.frameRequest !== null) return;
    if (this.currentScene === null) this.applyScene(this.options.startScene);
    this.lastFrameTime = performance.now();
    this.frameRequest = requestAnimationFrame(this.frame);
  }

  /** Pauses the game loop. Call `start()` again to resume. */
  stop(): void {
    if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest);
    this.frameRequest = null;
  }

  /** Replaces the current scene. Applied at the end of the current frame. */
  loadScene(name: string): void {
    this.world.registry.scene(name); // fail fast on unknown scenes
    if (this.frameRequest === null) this.applyScene(name);
    else this.pendingScene = name;
  }

  /**
   * Creates an object at runtime. `type` is an object class (typed result) or a folder name.
   *
   * ```ts
   * const crate = this.game.spawn(Crate, { position: [0, 1, 0], properties: { color: '#ff0000' } });
   * ```
   */
  spawn<T extends GameObject>(type: GameObjectClass<T>, options?: SpawnOptions<Partial<T['properties']>>): T;
  spawn(type: string, options?: SpawnOptions): GameObject;
  spawn(type: string | GameObjectClass, options: SpawnOptions<object> = {}): GameObject {
    const { registry } = this.world;
    const objectType = registry.objectType(type);
    const parent = options.parent ?? null;
    if (parent !== null && parent.isDestroyed) {
      throw new Error(`Cannot spawn "${objectType.name}" inside destroyed object "${parent.name}".`);
    }
    return this.world.create(
      {
        type: objectType,
        name: options.name ?? objectType.name,
        position: options.position,
        rotation: options.rotation,
        scale: options.scale,
        properties: { ...options.properties },
        components: (options.components ?? []).map((spec) => ({
          type: registry.componentType(spec.type),
          properties: spec.properties ?? {},
        })),
        children: [],
      },
      parent,
    );
  }

  /** Finds a live object by name. */
  find(name: string): GameObject | undefined {
    return this.world.objects.find((object) => object.name === name && !object.isDestroyed);
  }

  /** Finds a live object of the given class (and name, if given). */
  findOfType<T extends GameObject>(type: GameObjectClass<T>, name?: string): T | undefined {
    return this.findAll(type).find((object) => name === undefined || object.name === name);
  }

  /** Returns every live object of the given class. */
  findAll<T extends GameObject>(type: GameObjectClass<T>): T[] {
    return this.world.objects.filter(
      (object): object is T => object instanceof type && !object.isDestroyed,
    );
  }

  /** Stops the game and frees its resources. */
  dispose(): void {
    this.stop();
    this.world.clear();
    this.interactions.dispose();
    this.controls.dispose();
    this.input.dispose();
    this.physics.dispose();
    this.resizeObserver.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.uiLayer.remove();
  }

  private readonly frame = (now: number): void => {
    const dt = Math.min((now - this.lastFrameTime) / 1000, MAX_DELTA);
    this.lastFrameTime = now;
    this.elapsed += dt;

    this.controls.update(dt);
    this.world.startNewObjects();
    this.world.update(dt);
    this.interactions.update(dt);
    this.physics.step(dt);
    this.updateUIs(dt);
    this.world.flushDestroyed();

    if (this.pendingScene !== null) {
      const scene = this.pendingScene;
      this.pendingScene = null;
      this.applyScene(scene);
    }

    this.renderer.render(this.world.scene, this.camera);
    this.input.endFrame();
    this.frameRequest = requestAnimationFrame(this.frame);
  };

  private updateUIs(dt: number): void {
    const width = this.uiLayer.clientWidth;
    const height = this.uiLayer.clientHeight;
    for (const object of this.world.objects) {
      const { ui, started, destroyed, node } = object.runtimeState;
      if (ui === null || !started || destroyed) continue;
      ui.update(dt);
      if (ui.anchor !== 'object' || node === null) continue;

      const point = node.getWorldPosition(this.projected);
      point.x += ui.anchorOffset[0];
      point.y += ui.anchorOffset[1];
      point.z += ui.anchorOffset[2];
      point.project(this.camera);

      const visible = point.z > -1 && point.z < 1;
      ui.element.style.display = visible ? '' : 'none';
      if (!visible) continue;
      const x = (point.x * 0.5 + 0.5) * width;
      const y = (-point.y * 0.5 + 0.5) * height;
      ui.element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    }
  }

  private applyScene(name: string): void {
    const data: SceneData = this.world.registry.scene(name);
    this.world.clear();

    this.currentScene = name;
    this.world.scene.background = new Color(data.background);
    this.camera.fov = data.camera.fov;
    this.camera.position.fromArray(data.camera.position);
    this.camera.lookAt(...data.camera.lookAt);
    this.camera.updateProjectionMatrix();

    for (const objectData of data.objects) {
      this.world.create(this.world.blueprintOf(objectData));
    }
  }

  private resize(): void {
    const width = Math.max(1, this.options.container.clientWidth);
    const height = Math.max(1, this.options.container.clientHeight);
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}
