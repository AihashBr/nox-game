import { Color, MathUtils, Object3D, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import type { ComponentClass } from './component';
import { GameObject, type GameObjectClass, type ObjectState } from './game-object';
import { Input } from './input';
import { applyProperties, type PropertyValue, type Vector3Tuple } from './properties';
import { Registry, type ComponentType, type ObjectType } from './registry';
import type { ObjectData } from './scene-data';

export interface GameOptions {
  /** Element the game is drawn into. It should have a size (e.g. 100% of the page). */
  container: HTMLElement;
  /** Name of the first scene: a folder in `src/game/scenes/`. */
  startScene: string;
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

/** Everything needed to create an object, resolved from a scene file or from spawn options. */
interface Blueprint {
  type: ObjectType;
  name: string;
  position: Vector3Tuple | undefined;
  rotation: Vector3Tuple | undefined;
  scale: Vector3Tuple | undefined;
  properties: Readonly<Record<string, unknown>>;
  components: { type: ComponentType; properties: Readonly<Record<string, unknown>> }[];
  children: Blueprint[];
}

/** Longest frame step, in seconds; avoids huge jumps after the tab was in the background. */
const MAX_DELTA = 0.1;

/**
 * The game controller: loads scenes, creates objects and runs the game loop,
 * calling the lifecycle methods of behaviors, components and UIs.
 */
export class Game {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(60, 1, 0.1, 1000);
  readonly renderer: WebGLRenderer;
  readonly input: Input;

  private readonly uiLayer: HTMLDivElement;
  private readonly resizeObserver: ResizeObserver;
  private readonly objects: GameObject[] = [];
  private readonly destroyQueue = new Set<GameObject>();
  private readonly projected = new Vector3();
  private pendingScene: string | null = null;
  private currentScene: string | null = null;
  private elapsed = 0;
  private lastFrameTime = 0;
  private frameRequest: number | null = null;

  private constructor(
    private readonly options: GameOptions,
    private readonly registry: Registry,
  ) {
    const { container } = options;

    this.renderer = new WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    container.append(this.renderer.domElement);

    this.uiLayer = document.createElement('div');
    this.uiLayer.className = 'nox-ui';
    container.append(this.uiLayer);

    this.input = new Input(window);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  /** Loads every object, component and scene of the game, then creates the game. */
  static async create(options: GameOptions): Promise<Game> {
    const registry = await Registry.load();
    return new Game(options, registry);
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
    return this.objects.length;
  }

  /** Loads the start scene and starts the game loop. */
  start(): void {
    if (this.frameRequest !== null) return;
    this.applyScene(this.options.startScene);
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
    this.registry.scene(name); // fail fast on unknown scenes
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
    const objectType = this.registry.objectType(type);
    const parent = options.parent ?? null;
    if (parent !== null && parent.isDestroyed) {
      throw new Error(`Cannot spawn "${objectType.name}" inside destroyed object "${parent.name}".`);
    }
    return this.createObject(
      {
        type: objectType,
        name: options.name ?? objectType.name,
        position: options.position,
        rotation: options.rotation,
        scale: options.scale,
        properties: { ...options.properties },
        components: (options.components ?? []).map((spec) => ({
          type: this.registry.componentType(spec.type),
          properties: spec.properties ?? {},
        })),
        children: [],
      },
      parent,
    );
  }

  /** Finds a live object by name. */
  find(name: string): GameObject | undefined {
    return this.objects.find((object) => object.name === name && !object.isDestroyed);
  }

  /** Finds a live object of the given class (and name, if given). */
  findOfType<T extends GameObject>(type: GameObjectClass<T>, name?: string): T | undefined {
    return this.findAll(type).find((object) => name === undefined || object.name === name);
  }

  /** Returns every live object of the given class. */
  findAll<T extends GameObject>(type: GameObjectClass<T>): T[] {
    return this.objects.filter(
      (object): object is T => object instanceof type && !object.isDestroyed,
    );
  }

  /** Stops the game and frees its resources. */
  dispose(): void {
    this.stop();
    for (const object of [...this.objects]) this.teardown(object);
    this.input.dispose();
    this.resizeObserver.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.uiLayer.remove();
  }

  /** @internal Called by `GameObject.destroy()`. */
  scheduleDestroy(object: GameObject): void {
    if (!object.isDestroyed) this.destroyQueue.add(object);
  }

  // ---------------------------------------------------------------------------
  // Game loop
  // ---------------------------------------------------------------------------

  private readonly frame = (now: number): void => {
    const dt = Math.min((now - this.lastFrameTime) / 1000, MAX_DELTA);
    this.lastFrameTime = now;
    this.elapsed += dt;

    this.startNewObjects();
    this.updateObjects(dt);
    this.updateUIs(dt);
    this.flushDestroyed();

    if (this.pendingScene !== null) {
      const scene = this.pendingScene;
      this.pendingScene = null;
      this.applyScene(scene);
    }

    this.renderer.render(this.scene, this.camera);
    this.input.endFrame();
    this.frameRequest = requestAnimationFrame(this.frame);
  };

  private startNewObjects(): void {
    for (const object of [...this.objects]) {
      const state = object.runtimeState;
      if (state.started || state.destroyed) continue;
      state.started = true;
      for (const component of state.components) component.start();
      state.behavior?.start();
    }
  }

  private updateObjects(dt: number): void {
    for (const object of [...this.objects]) {
      const state = object.runtimeState;
      if (!state.started || state.destroyed) continue;
      for (const component of state.components) component.update(dt);
      state.behavior?.update(dt);
    }
  }

  private updateUIs(dt: number): void {
    const width = this.uiLayer.clientWidth;
    const height = this.uiLayer.clientHeight;
    for (const object of this.objects) {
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

  private flushDestroyed(): void {
    while (this.destroyQueue.size > 0) {
      const batch = [...this.destroyQueue];
      this.destroyQueue.clear();
      for (const object of batch) this.teardown(object);
    }
  }

  // ---------------------------------------------------------------------------
  // Objects and scenes
  // ---------------------------------------------------------------------------

  private applyScene(name: string): void {
    const data = this.registry.scene(name);

    for (const object of [...this.objects]) this.teardown(object);
    this.flushDestroyed();
    this.scene.clear();

    this.currentScene = name;
    this.scene.background = new Color(data.background);
    this.camera.fov = data.camera.fov;
    this.camera.position.fromArray(data.camera.position);
    this.camera.lookAt(...data.camera.lookAt);
    this.camera.updateProjectionMatrix();

    for (const objectData of data.objects) {
      this.createObject(this.toBlueprint(objectData), null);
    }
  }

  private toBlueprint(data: ObjectData): Blueprint {
    return {
      type: this.registry.objectType(data.type),
      name: data.name,
      position: data.position,
      rotation: data.rotation,
      scale: data.scale,
      properties: data.properties,
      components: data.components.map((component) => ({
        type: this.registry.componentType(component.type),
        properties: component.properties,
      })),
      children: data.children.map((child) => this.toBlueprint(child)),
    };
  }

  private createObject(blueprint: Blueprint, parent: GameObject | null): GameObject {
    const label = `Object "${blueprint.name}" (${blueprint.type.name})`;

    const object = new blueprint.type.objectClass();
    applyProperties(object.properties, blueprint.properties, label);

    const components = blueprint.components.map(({ type, properties }) => {
      const component = new type.componentClass();
      applyProperties(component.properties, properties, `${label}, component "${type.name}"`);
      return component;
    });

    const state: ObjectState = {
      type: blueprint.type.name,
      name: blueprint.name,
      game: this,
      node: null,
      parent,
      children: [],
      components,
      behavior: null,
      ui: null,
      started: false,
      destroyed: false,
    };
    object.initialize(state);
    for (const component of components) component.attach(object);

    const node: unknown = object.render();
    if (!(node instanceof Object3D)) {
      throw new Error(`${label}: render() must return a three.js Object3D.`);
    }
    state.node = node;
    node.name = blueprint.name;
    if (blueprint.position) node.position.fromArray(blueprint.position);
    if (blueprint.rotation) {
      const [x, y, z] = blueprint.rotation;
      node.rotation.set(MathUtils.degToRad(x), MathUtils.degToRad(y), MathUtils.degToRad(z));
    }
    if (blueprint.scale) node.scale.fromArray(blueprint.scale);

    if (parent === null) {
      this.scene.add(node);
    } else {
      parent.node.add(node);
      parent.runtimeState.children.push(object);
    }
    this.objects.push(object);

    if (blueprint.type.behaviorClass !== null) {
      const behavior = new blueprint.type.behaviorClass();
      behavior.attach(object);
      state.behavior = behavior;
    }

    if (blueprint.type.uiClass !== null) {
      const ui = new blueprint.type.uiClass();
      ui.attach(object);
      const element: unknown = ui.render();
      if (!(element instanceof HTMLElement)) {
        throw new Error(`${label}: the UI render() must return an HTMLElement.`);
      }
      ui.setElement(element);
      if (ui.anchor === 'object') {
        element.style.position = 'absolute';
        element.style.left = '0';
        element.style.top = '0';
      }
      this.uiLayer.append(element);
      state.ui = ui;
    }

    for (const child of blueprint.children) this.createObject(child, object);
    return object;
  }

  private teardown(object: GameObject): void {
    const state = object.runtimeState;
    if (state.destroyed) return;
    state.destroyed = true;
    this.destroyQueue.delete(object);

    for (const child of [...state.children]) this.teardown(child);

    if (state.started) {
      state.behavior?.end();
      for (const component of [...state.components].reverse()) component.end();
    }
    if (state.ui !== null) {
      state.ui.end();
      state.ui.element.remove();
    }
    state.node?.removeFromParent();

    if (state.parent !== null) {
      const siblings = state.parent.runtimeState.children;
      const index = siblings.indexOf(object);
      if (index >= 0) siblings.splice(index, 1);
    }
    const index = this.objects.indexOf(object);
    if (index >= 0) this.objects.splice(index, 1);
  }

  private resize(): void {
    const width = Math.max(1, this.options.container.clientWidth);
    const height = Math.max(1, this.options.container.clientHeight);
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}
