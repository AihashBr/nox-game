import type { Object3D } from 'three';
import type { Game } from './game';
import type { GameObject } from './game-object';
import type { Input } from './input';
import type { Lifecycle } from './lifecycle';

/** A class that extends {@link Behavior}. */
export type BehaviorClass = new () => Behavior;

/**
 * Base class of `objects/<name>/<name>.behavior.ts`: the object's code
 * (`start`, `update`, `end`). Pass the object class as the type parameter to get
 * typed access to it: `class CarBehavior extends Behavior<Car>`.
 */
export abstract class Behavior<T extends GameObject = GameObject> implements Lifecycle {
  private owner: T | null = null;

  /** The object this behavior belongs to. */
  get object(): T {
    if (this.owner === null) {
      throw new Error(`${this.constructor.name}: the behavior is not attached to an object yet.`);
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

  /** Shortcut for `this.object.game.input`. */
  get input(): Input {
    return this.game.input;
  }

  start(): void {}

  update(_dt: number): void {}

  end(): void {}

  /** @internal */
  attach(owner: T): void {
    this.owner = owner;
  }
}
