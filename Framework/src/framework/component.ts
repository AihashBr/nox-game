import type { Object3D } from 'three';
import type { Game } from './game';
import type { GameObject } from './game-object';
import type { Lifecycle } from './lifecycle';
import type { Properties } from './properties';

/** A class that extends {@link Component}. */
export type ComponentClass<C extends Component = Component> = new () => C;

/**
 * Base class of `components/<name>/<name>.component.ts`.
 *
 * A component is a reusable piece of data (`properties`) and, optionally, logic
 * (`start`, `update`, `end`) that can be attached to any object from the scene JSON file.
 */
export abstract class Component implements Lifecycle {
  /** Default property values. Overridden by the scene JSON file or by `game.spawn()`. */
  properties: Properties = {};

  private owner: GameObject | null = null;

  /** The object this component is attached to. */
  get object(): GameObject {
    if (this.owner === null) {
      throw new Error(`${this.constructor.name}: the component is not attached to an object yet.`);
    }
    return this.owner;
  }

  /** Shortcut for `this.object.node`. */
  get node(): Object3D {
    return this.object.node;
  }

  /** Shortcut for `this.object.game`. */
  get game(): Game {
    return this.object.game;
  }

  start(): void {}

  update(_dt: number): void {}

  end(): void {}

  /** @internal */
  attach(owner: GameObject): void {
    this.owner = owner;
  }
}
