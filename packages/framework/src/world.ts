import { BufferGeometry, MathUtils, Material, Object3D, Scene, Texture } from 'three';
import type { SceneObject } from '@nox/formats';
import type { Game } from './game';
import { GameObject, type ObjectState } from './game-object';
import { applyProperties, type Vector3Tuple } from './properties';
import type { ComponentType, ObjectType, Registry } from './registry';

/** Everything needed to create an object, resolved from a scene file or from spawn options. */
export interface Blueprint {
  type: ObjectType;
  name: string;
  position: Vector3Tuple | undefined;
  rotation: Vector3Tuple | undefined;
  scale: Vector3Tuple | undefined;
  properties: Readonly<Record<string, unknown>>;
  components: { type: ComponentType; properties: Readonly<Record<string, unknown>> }[];
  children: Blueprint[];
}

/**
 * Where object code runs. In the game, `game` and `uiLayer` are set: behaviors and UIs are
 * created and the lifecycle runs. In the editor (`null`), objects are only rendered.
 */
export interface WorldHost {
  readonly game: Game;
  readonly uiLayer: HTMLElement;
}

/**
 * Frees the GPU resources (geometries, materials, textures) of a detached node and its
 * descendants. Safe for shared resources: three.js re-uploads them if they are used again.
 */
function disposeResources(root: Object3D): void {
  root.traverse((node) => {
    const { geometry, material } = node as Object3D & { geometry?: unknown; material?: unknown };
    if (geometry instanceof BufferGeometry) geometry.dispose();
    for (const item of Array.isArray(material) ? material : [material]) {
      if (!(item instanceof Material)) continue;
      for (const value of Object.values(item)) {
        if (value instanceof Texture) value.dispose();
      }
      item.dispose();
    }
  });
}

/**
 * The set of live objects and their three.js scene graph. Creates and destroys objects and runs
 * their lifecycle phases. Used by {@link Game} and by the scene editor.
 */
export class World {
  readonly scene = new Scene();

  private readonly live: GameObject[] = [];
  private readonly destroyQueue = new Set<GameObject>();

  constructor(
    readonly registry: Registry,
    private readonly host: WorldHost | null,
  ) {}

  /** Live objects, children included, in creation order. */
  get objects(): readonly GameObject[] {
    return this.live;
  }

  /** Converts a scene file entry into a blueprint, resolving its types. */
  blueprintOf(data: SceneObject): Blueprint {
    return {
      type: this.registry.objectType(data.type),
      name: data.name ?? data.type,
      position: data.position,
      rotation: data.rotation,
      scale: data.scale,
      properties: data.properties,
      components: data.components.map((component) => ({
        type: this.registry.componentType(component.type),
        properties: component.properties,
      })),
      children: data.children.map((child) => this.blueprintOf(child)),
    };
  }

  /** Creates an object (and its children). It starts at the beginning of the next frame. */
  create(blueprint: Blueprint, parent: GameObject | null = null): GameObject {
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
      world: this,
      game: this.host?.game ?? null,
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
    this.live.push(object);

    if (this.host !== null) this.attachCode(object, blueprint, label);

    for (const child of blueprint.children) this.create(child, object);
    return object;
  }

  /** Marks an object to be destroyed by the next {@link flushDestroyed}. */
  scheduleDestroy(object: GameObject): void {
    if (!object.isDestroyed) this.destroyQueue.add(object);
  }

  /** Destroys an object and its children right away. */
  destroyNow(object: GameObject): void {
    const state = object.runtimeState;
    if (state.destroyed) return;
    state.destroyed = true;
    this.destroyQueue.delete(object);

    for (const child of [...state.children]) this.destroyNow(child);

    if (state.started) {
      state.behavior?.end();
      for (const component of [...state.components].reverse()) component.end();
    }
    if (state.ui !== null) {
      state.ui.end();
      state.ui.element.remove();
    }
    if (state.node !== null) {
      state.node.removeFromParent();
      disposeResources(state.node);
    }

    if (state.parent !== null) {
      const siblings = state.parent.runtimeState.children;
      const index = siblings.indexOf(object);
      if (index >= 0) siblings.splice(index, 1);
    }
    const index = this.live.indexOf(object);
    if (index >= 0) this.live.splice(index, 1);
  }

  /** Destroys every object. */
  clear(): void {
    for (const object of [...this.live]) this.destroyNow(object);
    this.destroyQueue.clear();
    this.scene.clear();
  }

  /** Lifecycle phase: calls `start()` on objects created since the last frame. */
  startNewObjects(): void {
    for (const object of [...this.live]) {
      const state = object.runtimeState;
      if (state.started || state.destroyed) continue;
      state.started = true;
      for (const component of state.components) component.start();
      state.behavior?.start();
    }
  }

  /** Lifecycle phase: calls `update(dt)` on components, then behaviors. */
  update(dt: number): void {
    for (const object of [...this.live]) {
      const state = object.runtimeState;
      if (!state.started || state.destroyed) continue;
      for (const component of state.components) component.update(dt);
      state.behavior?.update(dt);
    }
  }

  /** Lifecycle phase: destroys objects marked with `destroy()`, calling `end()`. */
  flushDestroyed(): void {
    while (this.destroyQueue.size > 0) {
      const batch = [...this.destroyQueue];
      this.destroyQueue.clear();
      for (const object of batch) this.destroyNow(object);
    }
  }

  private attachCode(object: GameObject, blueprint: Blueprint, label: string): void {
    if (this.host === null) return;
    const state = object.runtimeState;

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
      this.host.uiLayer.append(element);
      state.ui = ui;
    }
  }
}
