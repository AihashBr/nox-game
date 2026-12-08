import RAPIER from '@dimforge/rapier3d-compat';
import type { Object3D } from 'three';
import type { Vector3Tuple } from './properties';

/** Length of one physics step, in seconds. */
export const PHYSICS_STEP = 1 / 60;

/** Most steps run in one frame; beyond this the simulation slows down instead of spiralling. */
const MAX_STEPS_PER_FRAME = 5;

export type BodyType = 'dynamic' | 'fixed' | 'kinematic';

interface Tracked {
  readonly body: RAPIER.RigidBody;
  readonly node: Object3D;
  readonly type: BodyType;
}

/**
 * The physics simulation ([Rapier](https://rapier.rs/)). Reached through `game.physics`.
 *
 * Runs at a fixed step ({@link PHYSICS_STEP}) whatever the frame rate, so the result does not
 * depend on the player's hardware. After stepping, dynamic bodies write their position and
 * rotation to their three.js node; kinematic bodies follow their node.
 */
export class Physics {
  /** The Rapier module, for building bodies and colliders. */
  readonly rapier = RAPIER;
  readonly world: RAPIER.World;

  private readonly tracked = new Set<Tracked>();
  private readonly stepListeners = new Set<(dt: number) => void>();
  private accumulator = 0;
  private holds = 0;

  private constructor(gravity: Vector3Tuple) {
    this.world = new RAPIER.World({ x: gravity[0], y: gravity[1], z: gravity[2] });
    this.world.timestep = PHYSICS_STEP;
  }

  /** Loads Rapier (WebAssembly) and creates an empty simulation. */
  static async create(gravity: Vector3Tuple = [0, -9.81, 0]): Promise<Physics> {
    await RAPIER.init();
    return new Physics(gravity);
  }

  /**
   * Adds a body to the simulation and ties it to a node. The node must be a direct child of
   * the scene (its local transform is its world transform).
   */
  add(body: RAPIER.RigidBody, node: Object3D, type: BodyType): void {
    this.tracked.add({ body, node, type });
  }

  /** Removes a body (and its colliders) from the simulation. */
  remove(body: RAPIER.RigidBody): void {
    for (const entry of this.tracked) {
      if (entry.body === body) this.tracked.delete(entry);
    }
    this.world.removeRigidBody(body);
  }

  /**
   * Calls `listener` before every fixed step, with the step length in seconds. Use it for
   * controllers that must act at the physics rate (e.g. vehicles). Returns a function that
   * removes the listener.
   */
  onStep(listener: (dt: number) => void): () => void {
    this.stepListeners.add(listener);
    return () => this.stepListeners.delete(listener);
  }

  /**
   * Pauses the simulation until the returned function is called, e.g. while the ground is still
   * loading. Holds add up: it runs again when every hold is released.
   */
  hold(): () => void {
    this.holds++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holds--;
    };
  }

  /** True while something {@link hold}s the simulation. */
  get held(): boolean {
    return this.holds > 0;
  }

  /** Advances the simulation by `dt` seconds of game time, in fixed steps. */
  step(dt: number): void {
    if (this.holds > 0) return;
    this.accumulator = Math.min(this.accumulator + dt, PHYSICS_STEP * MAX_STEPS_PER_FRAME);
    if (this.accumulator < PHYSICS_STEP) return;

    for (const { body, node, type } of this.tracked) {
      if (type !== 'kinematic') continue;
      body.setNextKinematicTranslation(node.position);
      body.setNextKinematicRotation(node.quaternion);
    }
    while (this.accumulator >= PHYSICS_STEP) {
      for (const listener of this.stepListeners) listener(PHYSICS_STEP);
      this.world.step();
      this.accumulator -= PHYSICS_STEP;
    }
    for (const { body, node, type } of this.tracked) {
      if (type !== 'dynamic') continue;
      node.position.copy(body.translation());
      node.quaternion.copy(body.rotation());
    }
  }

  /** Frees the simulation. */
  dispose(): void {
    this.tracked.clear();
    this.stepListeners.clear();
    this.world.free();
  }
}
