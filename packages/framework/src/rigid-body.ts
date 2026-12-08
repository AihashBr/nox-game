import type { RigidBody as RapierBody } from '@dimforge/rapier3d-compat';
import { Component } from './component';
import type { BodyType } from './physics';

const TYPES: readonly string[] = ['dynamic', 'fixed', 'kinematic'];
const SHAPES: readonly string[] = ['box', 'sphere', 'capsule'];

/**
 * Makes the object part of the physics simulation. Add it from a scene file or from
 * `game.spawn()`. The object must be a direct child of the scene (not nested in another object).
 *
 * - `type`: `dynamic` (moved by physics: gravity, collisions), `fixed` (never moves, e.g. the
 *   ground) or `kinematic` (moved by your code, pushes dynamic bodies).
 * - `shape`: `box` (`size` = full width, height, depth), `sphere` (`radius`) or `capsule`
 *   (`radius`, and `size[1]` = height of the whole capsule).
 *
 * To use it, a game exposes it as `components/rigid-body/rigid-body.component.ts` containing
 * `export { RigidBody as default } from '@nox/framework';`
 */
export class RigidBody extends Component {
  override properties = {
    type: 'dynamic',
    shape: 'box',
    size: [1, 1, 1],
    radius: 0.5,
    friction: 0.7,
    restitution: 0,
  };

  private body: RapierBody | null = null;

  /** The Rapier body, available after `start()`. Use it to apply forces or read velocity. */
  get rapierBody(): RapierBody {
    if (this.body === null) throw new Error(`${this.object.name}: the rigid body has not started yet.`);
    return this.body;
  }

  override start(): void {
    const { type, shape, size, radius, friction, restitution } = this.properties;
    if (!TYPES.includes(type)) throw new Error(`${this.object.name}: unknown rigid body type "${type}".`);
    if (!SHAPES.includes(shape)) throw new Error(`${this.object.name}: unknown rigid body shape "${shape}".`);
    const [width = 1, height = 1, depth = 1] = size;

    const { rapier, world } = this.game.physics;
    const node = this.node;
    const description =
      type === 'dynamic'
        ? rapier.RigidBodyDesc.dynamic()
        : type === 'kinematic'
          ? rapier.RigidBodyDesc.kinematicPositionBased()
          : rapier.RigidBodyDesc.fixed();
    description.setTranslation(node.position.x, node.position.y, node.position.z).setRotation(node.quaternion);

    const collider =
      shape === 'sphere'
        ? rapier.ColliderDesc.ball(radius)
        : shape === 'capsule'
          ? rapier.ColliderDesc.capsule(Math.max(height / 2 - radius, 0), radius)
          : rapier.ColliderDesc.cuboid(width / 2, height / 2, depth / 2);
    collider.setFriction(friction).setRestitution(restitution);

    this.body = world.createRigidBody(description);
    world.createCollider(collider, this.body);
    this.game.physics.add(this.body, node, type as BodyType);
  }

  override end(): void {
    if (this.body !== null) this.game.physics.remove(this.body);
    this.body = null;
  }
}
