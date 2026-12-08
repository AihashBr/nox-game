import { readFileSync, statSync } from 'node:fs';
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';

/**
 * Reads what tools need to know about a glTF / GLB model without a renderer: the size of the
 * whole model and of each node (from the accessors' min / max, so no vertex data is decoded),
 * meshes, triangles, materials, the skeleton and the animation clips.
 */

export interface ModelNode {
  name: string;
  /** Path of names from the root, e.g. `Car/Body/Wheel_FL`. */
  path: string;
  depth: number;
  /** World-space bounds of the meshes of this node and its children, or null when it has none. */
  min: [number, number, number] | null;
  max: [number, number, number] | null;
  /** World position of the node's origin. */
  origin: [number, number, number];
  mesh: boolean;
  skinned: boolean;
  children: number;
}

export interface ModelClip {
  name: string;
  duration: number;
  channels: number;
}

export interface ModelInfo {
  file: string;
  bytes: number;
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  meshes: number;
  triangles: number;
  materials: string[];
  textures: number;
  nodes: ModelNode[];
  bones: string[];
  clips: ModelClip[];
}

interface GltfNode {
  name?: string;
  children?: number[];
  mesh?: number;
  skin?: number;
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}

interface GltfAccessor {
  count: number;
  min?: number[];
  max?: number[];
}

interface Gltf {
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: GltfNode[];
  meshes?: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; mode?: number }[] }[];
  accessors?: GltfAccessor[];
  materials?: { name?: string }[];
  textures?: unknown[];
  skins?: { joints: number[] }[];
  animations?: { name?: string; channels: unknown[]; samplers: { input: number }[] }[];
}

const round = (value: number, digits = 3): number => Math.round(value * 10 ** digits) / 10 ** digits + 0;
const vec = (value: Vector3): [number, number, number] => [round(value.x), round(value.y), round(value.z)];

/** The JSON part of a .glb or .gltf file. */
export function readGltfJson(file: string): Gltf {
  const bytes = readFileSync(file);
  if (bytes.readUInt32LE(0) === 0x46546c67) {
    // GLB: 12-byte header, then the JSON chunk.
    const length = bytes.readUInt32LE(12);
    const type = bytes.readUInt32LE(16);
    if (type !== 0x4e4f534a) throw new Error(`${file}: the first GLB chunk is not JSON.`);
    return JSON.parse(bytes.subarray(20, 20 + length).toString('utf8')) as Gltf;
  }
  return JSON.parse(bytes.toString('utf8')) as Gltf;
}

function localMatrix(node: GltfNode): Matrix4 {
  const matrix = new Matrix4();
  if (node.matrix !== undefined && node.matrix.length === 16) return matrix.fromArray(node.matrix);
  const [tx = 0, ty = 0, tz = 0] = node.translation ?? [];
  const [qx = 0, qy = 0, qz = 0, qw = 1] = node.rotation ?? [];
  const [sx = 1, sy = 1, sz = 1] = node.scale ?? [];
  return matrix.compose(new Vector3(tx, ty, tz), new Quaternion(qx, qy, qz, qw), new Vector3(sx, sy, sz));
}

/** Reads a model file (.glb or .gltf with its buffers). */
export function inspectModel(file: string): ModelInfo {
  const gltf = readGltfJson(file);
  const nodes = gltf.nodes ?? [];
  const accessors = gltf.accessors ?? [];
  const meshes = gltf.meshes ?? [];

  // Local bounds and triangles of each mesh.
  let triangles = 0;
  const meshBounds = meshes.map((mesh) => {
    const box = new Box3();
    for (const primitive of mesh.primitives) {
      const position = primitive.attributes['POSITION'];
      const accessor = position === undefined ? undefined : accessors[position];
      if (accessor?.min !== undefined && accessor.max !== undefined) {
        box.expandByPoint(new Vector3(accessor.min[0] ?? 0, accessor.min[1] ?? 0, accessor.min[2] ?? 0));
        box.expandByPoint(new Vector3(accessor.max[0] ?? 0, accessor.max[1] ?? 0, accessor.max[2] ?? 0));
      }
      const mode = primitive.mode ?? 4;
      if (mode === 4) {
        const count = primitive.indices === undefined ? (accessor?.count ?? 0) : (accessors[primitive.indices]?.count ?? 0);
        triangles += Math.floor(count / 3);
      }
    }
    return box;
  });

  const scene = gltf.scenes?.[gltf.scene ?? 0];
  const roots = scene?.nodes ?? nodes.map((_node, index) => index).filter((index) => !nodes.some((node) => node.children?.includes(index)));
  const result: ModelNode[] = [];
  const total = new Box3();
  const corner = new Vector3();

  const visit = (index: number, parent: Matrix4, path: string, depth: number): Box3 => {
    const node = nodes[index];
    const box = new Box3();
    if (node === undefined) return box;
    const world = parent.clone().multiply(localMatrix(node));
    const name = node.name ?? `node ${index}`;
    const nodePath = path === '' ? name : `${path}/${name}`;
    const entry: ModelNode = {
      name,
      path: nodePath,
      depth,
      min: null,
      max: null,
      origin: vec(new Vector3().setFromMatrixPosition(world)),
      mesh: node.mesh !== undefined,
      skinned: node.skin !== undefined,
      children: node.children?.length ?? 0,
    };
    result.push(entry);
    const local = node.mesh === undefined ? undefined : meshBounds[node.mesh];
    if (local !== undefined && !local.isEmpty()) {
      // Skinned meshes are drawn in the skeleton's space; their bind pose is close to the node's.
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? local.max.x : local.min.x, i & 2 ? local.max.y : local.min.y, i & 4 ? local.max.z : local.min.z);
        box.expandByPoint(corner.applyMatrix4(node.skin === undefined ? world : new Matrix4()));
      }
    }
    for (const child of node.children ?? []) box.union(visit(child, world, nodePath, depth + 1));
    if (!box.isEmpty()) {
      entry.min = vec(box.min);
      entry.max = vec(box.max);
    }
    return box;
  };
  for (const root of roots) total.union(visit(root, new Matrix4(), '', 0));
  if (total.isEmpty()) total.set(new Vector3(), new Vector3());

  const joints = new Set<number>();
  for (const skin of gltf.skins ?? []) for (const joint of skin.joints) joints.add(joint);
  const bones = [...joints].map((joint) => nodes[joint]?.name ?? `node ${joint}`);
  const jointNames = new Set(bones);

  const clips: ModelClip[] = (gltf.animations ?? []).map((animation, index) => ({
    name: animation.name ?? `clip ${index}`,
    duration: round(Math.max(0, ...animation.samplers.map((sampler) => accessors[sampler.input]?.max?.[0] ?? 0)), 2),
    channels: animation.channels.length,
  }));

  return {
    file,
    bytes: statSync(file).size,
    min: vec(total.min),
    max: vec(total.max),
    size: vec(total.getSize(new Vector3())),
    meshes: meshes.length,
    triangles,
    materials: (gltf.materials ?? []).map((material, index) => material.name ?? `material ${index}`),
    textures: gltf.textures?.length ?? 0,
    // Bones are listed apart; they would crowd the node list.
    nodes: result.filter((node) => !jointNames.has(node.name)),
    bones,
    clips,
  };
}

const NUMBER = (value: number): string => String(round(value, 2));
const triple = (value: readonly number[]): string => `[${value.map(NUMBER).join(', ')}]`;

/**
 * A short text summary of a model: what an assistant needs to place it, configure it or map its
 * clips, in few tokens.
 */
export function describeModel(info: ModelInfo, relativePath: string, options: { maxNodes?: number } = {}): string {
  const [sx, sy, sz] = info.size;
  const lines: string[] = [];
  const largest = Math.max(sx, sy, sz);
  const units = largest > 50 ? ' (very large: centimeters? try scale 0.01)' : largest < 0.05 && largest > 0 ? ' (very small: try a larger scale)' : '';
  lines.push(`${relativePath} · ${(info.bytes / 1024).toFixed(0)} KB · ${info.meshes} meshes · ${info.triangles.toLocaleString('en')} triangles`);
  if (info.meshes > 0) lines.push(`size ${NUMBER(sx)} × ${NUMBER(sy)} × ${NUMBER(sz)} m (x × y × z)${units} · min ${triple(info.min)} · max ${triple(info.max)}`);
  if (info.meshes > 0) lines.push(`bottom center ${triple([(info.min[0] + info.max[0]) / 2, info.min[1], (info.min[2] + info.max[2]) / 2])}`);
  if (info.materials.length > 0) lines.push(`materials (${info.materials.length}): ${info.materials.join(', ')}${info.textures > 0 ? ` · ${info.textures} textures` : ''}`);
  if (info.bones.length > 0) {
    const shown = info.bones.slice(0, 40);
    lines.push(`skeleton: ${info.bones.length} bones: ${shown.join(', ')}${info.bones.length > shown.length ? ', …' : ''}`);
  }
  if (info.clips.length > 0) lines.push(`animations: ${info.clips.map((clip) => `${clip.name} (${clip.duration}s)`).join(', ')}`);
  const max = options.maxNodes ?? 40;
  const nodes = info.nodes.filter((node) => node.min !== null);
  if (nodes.length > 0) {
    lines.push(`nodes with meshes (name · center · size)${nodes.length > max ? `, first ${max} of ${nodes.length}` : ''}:`);
    for (const node of nodes.slice(0, max)) {
      const min = node.min ?? [0, 0, 0];
      const maxCorner = node.max ?? [0, 0, 0];
      const center = [0, 1, 2].map((axis) => ((min[axis] ?? 0) + (maxCorner[axis] ?? 0)) / 2);
      const size = [0, 1, 2].map((axis) => (maxCorner[axis] ?? 0) - (min[axis] ?? 0));
      lines.push(`${'  '.repeat(node.depth + 1)}${node.name} · ${triple(center)} · ${size.map(NUMBER).join('×')}${node.skinned ? ' · skinned' : ''}`);
    }
  }
  return lines.join('\n');
}

