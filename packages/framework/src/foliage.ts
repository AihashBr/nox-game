import { SCATTER_RECORD_BYTES, type FoliageType } from '@nox/formats';
import {
  Box3,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector2,
  Vector3,
  type BufferGeometry,
  type IUniform,
  type Material,
  type Object3D,
} from 'three';
import type { Heightfield } from './terrain';

/** Floats per instance in a scatter list: x, z, rotation (radians), scale. */
export const SCATTER_STRIDE = 4;

/** Splits a scatter file into one list per foliage type (`counts` in file order). */
export function decodeScatter(bytes: ArrayBuffer, counts: readonly number[]): Float32Array[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (bytes.byteLength < total * SCATTER_RECORD_BYTES) {
    throw new Error(`The scatter file has ${bytes.byteLength} bytes; the foliage counts need ${total * SCATTER_RECORD_BYTES}.`);
  }
  const view = new DataView(bytes);
  const lists: Float32Array[] = [];
  let offset = 0;
  for (const count of counts) {
    const list = new Float32Array(count * SCATTER_STRIDE);
    for (let index = 0; index < list.length; index++) list[index] = view.getFloat32(offset + index * 4, true);
    offset += count * SCATTER_RECORD_BYTES;
    lists.push(list);
  }
  return lists;
}

/** Joins the scatter lists of every foliage type into the bytes of a scatter file. */
export function encodeScatter(lists: readonly Float32Array[]): Uint8Array<ArrayBuffer> {
  const total = lists.reduce((sum, list) => sum + list.length, 0);
  const bytes = new Uint8Array(total * 4);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const list of lists) {
    for (const value of list) {
      view.setFloat32(at, value, true);
      at += 4;
    }
  }
  return bytes;
}

/** Size of the square cells instances are grouped in (for culling), meters. */
const CELL = 32;

/** Shared wind settings of every foliage material. */
export interface WindUniforms {
  readonly [name: string]: IUniform;
  readonly windTime: IUniform<number>;
  /** Direction (x, z) times speed, m/s. */
  readonly windVector: IUniform<Vector2>;
}

export function windUniforms(): WindUniforms {
  return { windTime: { value: 0 }, windVector: { value: new Vector2(0.7, 0.7) } };
}

/** One mesh of a foliage model, with its transform baked in. */
interface Part {
  readonly geometry: BufferGeometry;
  readonly material: Material | Material[];
}

/** Meshes of a model in the model's space, plus the model's height. */
function modelParts(model: Object3D): { parts: Part[]; height: number } {
  model.updateWorldMatrix(true, true);
  const inverse = new Matrix4().copy(model.matrixWorld).invert();
  const parts: Part[] = [];
  let height = 0;
  model.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const geometry = (node.geometry as BufferGeometry).clone();
    geometry.applyMatrix4(new Matrix4().multiplyMatrices(inverse, node.matrixWorld));
    geometry.computeBoundingBox();
    height = Math.max(height, geometry.boundingBox?.max.y ?? 0);
    parts.push({ geometry, material: node.material as Material | Material[] });
  });
  return { parts, height: Math.max(height, 0.01) };
}

/** Makes a material sway with the wind (vertices move more the higher they are in the model). */
function windMaterial(source: Material, strength: number, height: number, wind: WindUniforms): Material {
  const material = source.clone();
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, wind, { windStrength: { value: strength }, windHeight: { value: height } });
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float windTime;
uniform vec2 windVector;
uniform float windStrength;
uniform float windHeight;`,
      )
      .replace(
        '#include <project_vertex>',
        `{
  #ifdef USE_INSTANCING
    vec3 rootPosition = instanceMatrix[ 3 ].xyz;
    mat3 basis = mat3( instanceMatrix );
    float scale2 = max( dot( basis[ 0 ], basis[ 0 ] ), 1e-6 );
  #else
    vec3 rootPosition = vec3( 0.0 );
    mat3 basis = mat3( 1.0 );
    float scale2 = 1.0;
  #endif
  float rise = clamp( transformed.y / windHeight, 0.0, 1.5 );
  float phase = rootPosition.x * 0.21 + rootPosition.z * 0.17;
  float gust = 0.6 + 0.4 * sin( windTime * 0.35 + phase * 0.15 );
  float sway = sin( windTime * 1.9 + phase ) * 0.6 + sin( windTime * 3.7 + phase * 1.7 ) * 0.25 + 0.55;
  vec2 offset = windVector * ( windStrength * gust * sway * rise * rise * 0.045 * windHeight );
  // The offset is in the instanced mesh's space: turn it into the model's space.
  transformed += transpose( basis ) * vec3( offset.x, 0.0, offset.y ) / scale2;
}
#include <project_vertex>`,
      );
  };
  material.customProgramCacheKey = () => `nox-wind-${source.customProgramCacheKey()}`;
  return material;
}

/** The instanced meshes of one foliage type, by cell. */
interface TypeMeshes {
  readonly group: Group;
  readonly cells: { readonly group: Group; readonly center: Vector3 }[];
  readonly cullDistance: number;
  /** Geometries and wind materials made for this type (disposed with it). */
  readonly owned: { dispose(): void }[];
}

/**
 * Draws foliage types (grass, trees, rocks…) as instanced meshes standing on a terrain, grouped
 * in cells that are hidden beyond each type's cull distance. Call {@link update} every frame.
 */
export class FoliageRenderer {
  readonly root = new Group();
  readonly wind = windUniforms();
  private readonly types: (TypeMeshes | null)[] = [];

  constructor(private readonly field: Heightfield) {
    this.root.name = 'foliage';
  }

  /**
   * (Re)builds the instances of the type at `index` from its model and scatter list. A model of
   * `null` removes the type's meshes. Returns the model's height (meters at scale 1).
   */
  setType(index: number, type: FoliageType, model: Object3D | null, list: Float32Array): number {
    this.clearType(index);
    if (model === null) return 0;
    if (list.length === 0) return Math.max(new Box3().setFromObject(model).max.y, 0.01);
    const { parts, height } = modelParts(model);
    const group = new Group();
    group.name = type.id;
    const owned: { dispose(): void }[] = parts.map((part) => part.geometry);
    const adapt = (material: Material): Material => {
      if (type.wind <= 0) return material;
      const swaying = windMaterial(material, type.wind, height, this.wind);
      owned.push(swaying);
      return swaying;
    };
    const materials = parts.map((part) => (Array.isArray(part.material) ? part.material.map(adapt) : adapt(part.material)));

    // Instances by cell.
    const byCell = new Map<string, number[]>();
    const half = this.field.size / 2;
    for (let at = 0; at < list.length; at += SCATTER_STRIDE) {
      const key = `${Math.floor(((list[at] ?? 0) + half) / CELL)},${Math.floor(((list[at + 1] ?? 0) + half) / CELL)}`;
      let items = byCell.get(key);
      if (items === undefined) byCell.set(key, (items = []));
      items.push(at);
    }

    const matrix = new Matrix4();
    const position = new Vector3();
    const quaternion = new Quaternion();
    const tilt = new Quaternion();
    const turn = new Quaternion();
    const scale = new Vector3();
    const up = new Vector3(0, 1, 0);
    const normal = new Vector3();
    const cells: TypeMeshes['cells'] = [];
    for (const [key, items] of byCell) {
      const [cx = 0, cz = 0] = key.split(',').map(Number);
      const cell = new Group();
      cell.name = `cell ${key}`;
      parts.forEach((part, partIndex) => {
        const material = materials[partIndex];
        if (material === undefined) return;
        const mesh = new InstancedMesh(part.geometry, material, items.length);
        mesh.castShadow = type.castShadows;
        mesh.receiveShadow = true;
        items.forEach((at, instance) => {
          const x = list[at] ?? 0;
          const z = list[at + 1] ?? 0;
          const size = list[at + 3] ?? 1;
          position.set(x, this.field.heightAt(x, z) - type.sink * size, z);
          turn.setFromAxisAngle(up, list[at + 2] ?? 0);
          if (type.alignToSlope > 0) {
            this.field.normalAt(x, z, normal);
            tilt.setFromUnitVectors(up, normal);
            quaternion.identity().slerp(tilt, type.alignToSlope).multiply(turn);
          } else {
            quaternion.copy(turn);
          }
          matrix.compose(position, quaternion, scale.setScalar(size));
          mesh.setMatrixAt(instance, matrix);
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        mesh.computeBoundingBox();
        cell.add(mesh);
      });
      group.add(cell);
      cells.push({ group: cell, center: new Vector3((cx + 0.5) * CELL - half, 0, (cz + 0.5) * CELL - half) });
    }
    this.root.add(group);
    this.types[index] = { group, cells, cullDistance: type.cullDistance, owned };
    return height;
  }

  /** Removes the meshes of a type. */
  clearType(index: number): void {
    const type = this.types[index];
    if (type === null || type === undefined) return;
    type.group.removeFromParent();
    type.group.traverse((node) => {
      if (node instanceof InstancedMesh) node.dispose();
    });
    for (const item of type.owned) item.dispose();
    this.types[index] = null;
  }

  /** Keeps `count` types (drops the rest). */
  setTypeCount(count: number): void {
    for (let index = count; index < this.types.length; index++) this.clearType(index);
    this.types.length = Math.min(this.types.length, count);
  }

  /** Culls cells far from the camera and advances the wind. `camera` is in the root's parent space. */
  update(dt: number, cameraPosition: Vector3): void {
    this.wind.windTime.value += dt;
    const local = this.root.worldToLocal(cameraPosition.clone());
    const reach = CELL * Math.SQRT1_2;
    for (const type of this.types) {
      if (type === null || type === undefined) continue;
      for (const cell of type.cells) {
        const dx = cell.center.x - local.x;
        const dz = cell.center.z - local.z;
        cell.group.visible = Math.sqrt(dx * dx + dz * dz) - reach < type.cullDistance;
      }
    }
  }

  dispose(): void {
    for (let index = 0; index < this.types.length; index++) this.clearType(index);
  }
}
