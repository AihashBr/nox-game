import type { Game } from './game';
import type { GameObject } from './game-object';
import type { Vector3Tuple } from './properties';

/** A class that extends {@link ObjectUI}. */
export type ObjectUIClass = new () => ObjectUI;

/**
 * Where the UI element is placed:
 * - `screen`: placed in the UI layer; position it yourself with CSS.
 * - `object`: follows the object on screen (e.g. a name tag above a character).
 */
export type UIAnchor = 'screen' | 'object';

/**
 * Base class of `objects/<name>/<name>.ui.ts`: HTML drawn on top of the game,
 * built with the regular DOM API (`document.createElement`, ...).
 */
export abstract class ObjectUI<T extends GameObject = GameObject> {
  /** See {@link UIAnchor}. */
  anchor: UIAnchor = 'screen';

  /** With `anchor = 'object'`: offset from the object's position, in world units. */
  anchorOffset: Vector3Tuple = [0, 0, 0];

  private owner: T | null = null;
  private root: HTMLElement | null = null;

  /** Builds and returns the UI element. Called once, when the object is created. */
  abstract render(): HTMLElement;

  /** Called every frame, after all behaviors were updated. Use it to refresh the UI. */
  update(_dt: number): void {}

  /** Called once, before the element is removed. */
  end(): void {}

  /** The object this UI belongs to. */
  get object(): T {
    if (this.owner === null) {
      throw new Error(`${this.constructor.name}: the UI is not attached to an object yet.`);
    }
    return this.owner;
  }

  /** Shortcut for `this.object.game`. */
  get game(): Game {
    return this.object.game;
  }

  /** The element returned by `render()`. */
  get element(): HTMLElement {
    if (this.root === null) {
      throw new Error(`${this.constructor.name}: "element" is not available inside render().`);
    }
    return this.root;
  }

  /** @internal */
  attach(owner: T): void {
    this.owner = owner;
  }

  /** @internal */
  setElement(element: HTMLElement): void {
    this.root = element;
  }
}
