import type { Object3D } from 'three';
import type { Behavior } from './behavior';
import type { Component, ComponentClass } from './component';
import type { Game } from './game';
import type { World } from './world';
import type { ObjectUI } from './object-ui';
import type { Properties } from './properties';

/** A class that extends {@link GameObject}. */
export type GameObjectClass<T extends GameObject = GameObject> = new () => T;

/**
 * Runtime state of a game object, managed by the framework.
 * @internal
 */
export interface ObjectState {
  readonly type: string;
  readonly name: string;
  readonly world: World;
  /** `null` in the editor, where objects are rendered but their code does not run. */
  readonly game: Game | null;
  node: Object3D | null;
  readonly parent: GameObject | null;
  readonly children: GameObject[];
  readonly components: Component[];
  behavior: Behavior | null;
  ui: ObjectUI | null;
  started: boolean;
  destroyed: boolean;
}

/**
 * Base class of every object, defined in `objects/<name>/<name>.object.ts`.
 *
 * - `properties`: default values, overridable from the scene JSON file.
 * - `render()`: builds the 3D representation (a three.js `Object3D`).
 *
 * Lifecycle code goes in `<name>.behavior.ts` and HTML UI in `<name>.ui.ts`.
 */
export abstract class GameObject {
  /** Default property values. Overridden by the scene JSON file or by `game.spawn()`. */
  properties: Properties = {};

  private state: ObjectState | null = null;

  /** Builds and returns the object's 3D representation. Called once, when the object is created. */
  abstract render(): Object3D;

  /** Unique-ish name given in the scene file (defaults to the type). */
  get name(): string {
    return this.requireState().name;
  }

  /** Object type: the name of its folder in `objects/`. */
  get type(): string {
    return this.requireState().type;
  }

  get game(): Game {
    const game = this.requireState().game;
    if (game === null) {
      throw new Error(`Object "${this.name}": "game" is not available in the editor (inside render()).`);
    }
    return game;
  }

  /** The three.js object returned by `render()`. */
  get node(): Object3D {
    const node = this.requireState().node;
    if (node === null) {
      throw new Error(`Object "${this.name}": "node" is not available inside render().`);
    }
    return node;
  }

  get parent(): GameObject | null {
    return this.requireState().parent;
  }

  get children(): readonly GameObject[] {
    return this.requireState().children;
  }

  get components(): readonly Component[] {
    return this.requireState().components;
  }

  get isDestroyed(): boolean {
    return this.requireState().destroyed;
  }

  /** Returns the first component of the given class, or `undefined`. */
  getComponent<C extends Component>(type: ComponentClass<C>): C | undefined {
    return this.components.find((component): component is C => component instanceof type);
  }

  /** Returns the first component of the given class, or throws if the object does not have one. */
  requireComponent<C extends Component>(type: ComponentClass<C>): C {
    const component = this.getComponent(type);
    if (component === undefined) {
      throw new Error(`Object "${this.name}" (${this.type}) has no component ${type.name}.`);
    }
    return component;
  }

  /** Finds a direct child by name. */
  findChild(name: string): GameObject | undefined {
    return this.children.find((child) => child.name === name);
  }

  /** Removes the object (and its children) from the game at the end of the current frame. */
  destroy(): void {
    this.requireState().world.scheduleDestroy(this);
  }

  /** @internal */
  get runtimeState(): ObjectState {
    return this.requireState();
  }

  /** @internal Called by the framework right after construction. */
  initialize(state: ObjectState): void {
    this.state = state;
  }

  private requireState(): ObjectState {
    if (this.state === null) {
      throw new Error(
        `${this.constructor.name}: the object is not initialized yet. ` +
          'Create objects with the scene JSON file or game.spawn(), not with "new".',
      );
    }
    return this.state;
  }
}
