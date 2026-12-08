import type RAPIER from '@dimforge/rapier3d-compat';
import type { Collider, RigidBody as RapierBody } from '@dimforge/rapier3d-compat';
import type { Building as BuildingData, ColliderShapeData, Furniture } from '@nox/formats';
import { MathUtils, Matrix4, Mesh, Quaternion, Vector3, type BufferGeometry } from 'three';
import { BuildingKit, furnitureOf, type BuildingDoor, type BuildingModel } from './building-model';
import { Component } from './component';
import type { InteractionHandle } from './interactions';

/** How far a door turns when open, degrees. */
const OPEN_ANGLE = 95;
/** Doors open and close in this many seconds. */
const DOOR_TIME = 0.6;

/** A door of a {@link Building} at runtime. */
export interface DoorState {
  readonly door: BuildingDoor;
  /** Where the player or code wants it. */
  open: boolean;
  /** 0 = closed, 1 = open (animated). */
  amount: number;
  readonly collider: Collider | null;
}

/**
 * A house or building made with the building editor (`src/game/buildings/<file>.building.json`):
 * walls, doors, windows, rooms, stairs, roofs and furniture (with lamps), plus fixed colliders
 * (walls, floors, stairs, roofs, the furniture's collision shapes and closed doors) and the
 * furniture's interaction zones (see `game.interactions`). Add it to an object that is a direct
 * child of the scene and renders an empty group.
 *
 * - `file`: the building's name (`"house"` for `house.building.json`).
 * - `collisions`: build the colliders (needs `game.physics`).
 *
 * Doors: {@link doors}, {@link nearestDoor}, {@link setDoorOpen}, {@link toggleDoor}.
 *
 * To use it, a game exposes it as `components/building/building.component.ts` containing
 * `export { Building as default } from '@nox/framework';`
 */
export class Building extends Component {
  override properties = {
    file: '',
    collisions: true,
  };

  private built: BuildingModel | null = null;
  private body: RapierBody | null = null;
  private readonly states: DoorState[] = [];
  private readonly zones: InteractionHandle[] = [];

  /** The building's model (`null` before `start()`). */
  get model(): BuildingModel | null {
    return this.built;
  }

  /** The file's contents. Available after `start()`. */
  get data(): BuildingData {
    return this.game.world.registry.building(this.properties.file).data;
  }

  /** Every door (openable or not), in file order. */
  get doors(): readonly DoorState[] {
    return this.states;
  }

  /** The openable door nearest to a world point, within `maxDistance` meters, or null. */
  nearestDoor(point: Vector3, maxDistance = 1.6): DoorState | null {
    let best: DoorState | null = null;
    let bestDistance = maxDistance;
    const center = new Vector3();
    for (const state of this.states) {
      if (!state.door.openable) continue;
      const holder = state.door.pivot.parent;
      if (holder === null) continue;
      holder.getWorldPosition(center);
      center.y = point.y;
      const distance = center.distanceTo(point);
      if (distance <= bestDistance) {
        best = state;
        bestDistance = distance;
      }
    }
    return best;
  }

  /** Opens or closes a door (animated). Doors that are not openable stay closed. */
  setDoorOpen(state: DoorState, open: boolean): void {
    state.open = open && state.door.openable;
  }

  toggleDoor(state: DoorState): void {
    this.setDoorOpen(state, !state.open);
  }

  override start(): void {
    const registry = this.game.world.registry;
    const file = registry.building(this.properties.file);
    const kit = new BuildingKit(this.game.assets);
    const model = kit.build(file.data, file.folder, (name) => registry.furniture(name));
    this.node.add(model.root);
    this.built = model;
    if (this.properties.collisions) this.buildColliders(model);
    else for (const door of model.doors) this.states.push({ door, open: false, amount: 0, collider: null });
    for (const level of model.levels) {
      for (const holder of level.furniture) {
        const data = furnitureOf(holder);
        if (data === null) continue;
        for (const zone of data.interactions) this.zones.push(this.game.interactions.add(zone, holder, { object: this.object, item: holder.name }));
      }
    }
  }

  /** Interaction zones of the furniture (see `game.interactions`). */
  get interactionZones(): readonly InteractionHandle[] {
    return this.zones;
  }

  override update(dt: number): void {
    const step = dt / DOOR_TIME;
    for (const state of this.states) {
      const target = state.open ? 1 : 0;
      if (state.amount === target) continue;
      state.amount = target > state.amount ? Math.min(state.amount + step, 1) : Math.max(state.amount - step, 0);
      const eased = state.amount * state.amount * (3 - 2 * state.amount);
      state.door.pivot.rotation.y = state.door.sign * MathUtils.degToRad(OPEN_ANGLE) * eased;
      state.collider?.setEnabled(state.amount < 0.05);
    }
  }

  override end(): void {
    for (const zone of this.zones) this.game.interactions.remove(zone);
    this.zones.length = 0;
    if (this.body !== null) this.game.physics.remove(this.body);
    this.body = null;
    this.built?.dispose();
    this.built = null;
  }

  /** One fixed body: triangle meshes for the structure, the furniture's shapes, boxes for doors. */
  private buildColliders(model: BuildingModel): void {
    const { rapier, world } = this.game.physics;
    const node = this.node;
    node.updateMatrixWorld(true);
    const toNode = new Matrix4().copy(node.matrixWorld).invert();
    const body = world.createRigidBody(
      rapier.RigidBodyDesc.fixed().setTranslation(node.position.x, node.position.y, node.position.z).setRotation(node.quaternion),
    );
    this.body = body;
    this.game.physics.add(body, node, 'fixed');

    const relative = new Matrix4();
    model.root.traverse((child) => {
      if (!(child instanceof Mesh) || child.userData['solid'] !== true) return;
      relative.multiplyMatrices(toNode, child.matrixWorld);
      const vertices = positionsIn(child.geometry, relative);
      const indices = new Uint32Array(vertices.length / 3).map((_value, index) => index);
      world.createCollider(rapier.ColliderDesc.trimesh(vertices, indices), body);
    });

    const position = new Vector3();
    const rotation = new Quaternion();
    const scale = new Vector3();
    const turn = new Quaternion();
    for (const level of model.levels) {
      for (const holder of level.furniture) {
        const data = furnitureOf(holder);
        if (data === null || !data.collision) continue;
        relative.multiplyMatrices(toNode, holder.matrixWorld).decompose(position, rotation, scale);
        for (const shape of furnitureColliders(data)) {
          const offset = new Vector3(...shape.position).applyQuaternion(rotation).add(position);
          const angle = turn.setFromAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(shape.rotation)).premultiply(rotation);
          world.createCollider(colliderDesc(rapier, shape).setTranslation(offset.x, offset.y, offset.z).setRotation(angle), body);
        }
      }
    }

    for (const door of model.doors) {
      relative.multiplyMatrices(toNode, door.pivot.matrixWorld).decompose(position, rotation, scale);
      const center = door.leafCenter.clone().applyQuaternion(rotation).add(position);
      const collider = world.createCollider(
        rapier.ColliderDesc.cuboid(door.leafSize.x / 2, door.leafSize.y / 2, door.leafSize.z / 2)
          .setTranslation(center.x, center.y, center.z)
          .setRotation(rotation),
        body,
      );
      this.states.push({ door, open: false, amount: 0, collider });
    }
  }
}

/** The geometry's vertex positions, transformed (non-indexed geometry, as the kit builds it). */
function positionsIn(geometry: BufferGeometry, matrix: Matrix4): Float32Array {
  const source = geometry.getAttribute('position');
  const result = new Float32Array(source.count * 3);
  const point = new Vector3();
  for (let i = 0; i < source.count; i++) {
    point.fromBufferAttribute(source, i).applyMatrix4(matrix);
    result[i * 3] = point.x;
    result[i * 3 + 1] = point.y;
    result[i * 3 + 2] = point.z;
  }
  return result;
}

/** The collision shapes of a furniture item: its own, or one box of footprint × height. */
export function furnitureColliders(data: Pick<Furniture, 'colliders' | 'footprint' | 'height'>): ColliderShapeData[] {
  if (data.colliders.length > 0) return data.colliders;
  const [width, depth] = data.footprint;
  return [{ shape: 'box', position: [0, data.height / 2, 0], size: [width, data.height, depth], rotation: 0 }];
}

/** A Rapier collider for a shape (centered at its origin, upright). */
export function colliderDesc(rapier: typeof RAPIER, shape: ColliderShapeData): RAPIER.ColliderDesc {
  const [x, y, z] = shape.size;
  const radius = Math.max(x / 2, 0.005);
  switch (shape.shape) {
    case 'cylinder':
      return rapier.ColliderDesc.cylinder(Math.max(y / 2, 0.005), radius);
    case 'sphere':
      return rapier.ColliderDesc.ball(radius);
    case 'capsule':
      return rapier.ColliderDesc.capsule(Math.max(y / 2 - radius, 0.005), radius);
    default:
      return rapier.ColliderDesc.cuboid(Math.max(x / 2, 0.005), Math.max(y / 2, 0.005), Math.max(z / 2, 0.005));
  }
}
