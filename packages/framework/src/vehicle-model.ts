import { Box3, Group, MathUtils, Matrix4, Mesh, type Object3D } from 'three';
import type { Assets } from './assets';
import type { VehicleFile } from './registry';

/** A wheel's nodes: the `Vehicle` component moves the pivot and spins the inner group. */
export interface WheelVisual {
  /** At the wheel center: moved by the suspension, turned by the steering. */
  readonly pivot: Group;
  /** Inside the pivot: spins around the axle. Holds the wheel's mesh. */
  readonly spin: Group;
}

/** The model of a vehicle, added to its node. */
export interface VehicleModel {
  /** Holds the model, with the file's offset, rotation and scale. */
  readonly root: Group;
  /** One per wheel of the file, in the same order. */
  readonly wheels: WheelVisual[];
  /** Bounds of the model without its wheels, in vehicle space. */
  readonly bodyBounds: Box3;
}

/**
 * Loads a vehicle's model (and its separate wheel models) and adds it to `node`, with each
 * wheel moved into its own pivot. Used by the `Vehicle` component and by the scene editor
 * (preview). Resolves `null` without adding anything if `cancelled()` became true meanwhile.
 */
export async function loadVehicleModel(
  assets: Assets,
  file: VehicleFile,
  node: Object3D,
  cancelled: () => boolean = () => false,
): Promise<VehicleModel | null> {
  const { data, folder } = file;
  const model = await assets.model(`${folder}${data.model}`);
  const parts = await Promise.all(
    data.wheels.map(async (wheel) => {
      if (wheel.node !== undefined) return model.scene.getObjectByName(wheel.node) ?? null;
      if (wheel.model !== undefined) return (await assets.model(`${folder}${wheel.model}`)).scene;
      return null;
    }),
  );
  if (cancelled()) return null;

  const root = new Group();
  root.name = 'model';
  root.scale.setScalar(data.scale);
  root.position.fromArray(data.modelOffset);
  const [rx, ry, rz] = data.modelRotation;
  root.rotation.set(MathUtils.degToRad(rx), MathUtils.degToRad(ry), MathUtils.degToRad(rz));
  root.add(model.scene);
  node.add(root);
  node.updateMatrixWorld(true);

  const wheels = data.wheels.map((wheel, index): WheelVisual => {
    const pivot = new Group();
    pivot.name = `wheel ${wheel.position}`;
    pivot.position.fromArray(wheel.offset);
    const spin = new Group();
    pivot.add(spin);
    node.add(pivot);
    pivot.updateMatrixWorld(true);
    const part = parts[index] ?? null;
    // A part of the vehicle model keeps where it is on screen; a separate model sits at the center.
    if (part !== null && part.parent !== null) spin.attach(part);
    else if (part !== null) spin.add(part);
    return { pivot, spin };
  });

  node.traverse((child) => {
    if (child instanceof Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  return { root, wheels, bodyBounds: boundsIn(node, root) };
}

/** Bounds of `root`'s meshes in `node`'s space. */
function boundsIn(node: Object3D, root: Object3D): Box3 {
  const bounds = new Box3();
  const toNode = new Matrix4().copy(node.matrixWorld).invert();
  const box = new Box3();
  const matrix = new Matrix4();
  root.updateMatrixWorld(true);
  root.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    const geometry = child.geometry;
    if (geometry.boundingBox === null) geometry.computeBoundingBox();
    if (geometry.boundingBox === null) return;
    box.copy(geometry.boundingBox).applyMatrix4(matrix.multiplyMatrices(toNode, child.matrixWorld));
    bounds.union(box);
  });
  return bounds;
}
