import type { Building, FloorLevel, Furniture, Material as MaterialData, Opening, Roof, Stairs, Wall } from '@nox/formats';
import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  ImageLoader,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  NoColorSpace,
  PointLight,
  RepeatWrapping,
  SRGBColorSpace,
  ShapeUtils,
  Texture,
  Vector2,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import type { Assets } from './assets';
import type { FurnitureFile } from './registry';

/** What a piece of a built building is (in `object.userData.part`), e.g. for picking in the editor. */
export type BuildingPart =
  | { kind: 'wall'; level: number; index: number }
  | { kind: 'opening'; level: number; wall: number; index: number }
  | { kind: 'room'; level: number; index: number }
  | { kind: 'ceiling'; level: number; index: number }
  | { kind: 'furniture'; level: number; index: number }
  | { kind: 'stairs'; level: number; index: number }
  | { kind: 'roof'; level: number; index: number };

/** The part an object belongs to (looking at its parents too), or null. */
export function buildingPartOf(object: Object3D | null): BuildingPart | null {
  for (let node = object; node !== null; node = node.parent) {
    const part: unknown = node.userData['part'];
    if (typeof part === 'object' && part !== null && 'kind' in part) return part as BuildingPart;
  }
  return null;
}

/** A door of a built building: its leaf turns around `pivot`'s Y axis. */
export interface BuildingDoor {
  readonly level: number;
  readonly wall: number;
  readonly opening: number;
  readonly pivot: Group;
  /** The leaf: a box of `size` centered at `center` in the pivot's space (for a collider). */
  readonly leafSize: Vector3;
  readonly leafCenter: Vector3;
  /** +1 or -1: the sign of the pivot's rotation when the door opens. */
  readonly sign: number;
  readonly openable: boolean;
}

export interface LevelModel {
  readonly group: Group;
  /** One group per wall (the wall mesh and its doors and windows), in file order. */
  readonly walls: Group[];
  readonly rooms: Mesh[];
  readonly ceilings: Mesh[];
  readonly furniture: Group[];
  readonly stairs: Mesh[];
  readonly roofs: Mesh[];
}

/** A building built from its file. */
export interface BuildingModel {
  readonly root: Group;
  readonly levels: LevelModel[];
  readonly doors: BuildingDoor[];
  /** Lights of lamps (furniture with a `light`). */
  readonly lights: PointLight[];
  /** Resolves when every furniture and door/window model is in place. */
  readonly ready: Promise<void>;
  /** Frees the geometry. Materials and textures belong to the {@link BuildingKit}. */
  dispose(): void;
}

// --- Plan helpers (also used by the building editor) -------------------------------------------------

export function wallLength(wall: Pick<Wall, 'start' | 'end'>): number {
  return Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]);
}

/** Unit direction of a wall on the plan, `[x, z]`. */
export function wallDirection(wall: Pick<Wall, 'start' | 'end'>): [number, number] {
  const length = wallLength(wall) || 1;
  return [(wall.end[0] - wall.start[0]) / length, (wall.end[1] - wall.start[1]) / length];
}

/** Unit normal of a wall's right face on the plan, `[x, z]`. */
export function wallRightNormal(wall: Pick<Wall, 'start' | 'end'>): [number, number] {
  const [x, z] = wallDirection(wall);
  return [-z, x];
}

/** Rotation around Y that turns +X into the wall's direction (local +Z is then its right side). */
export function wallAngle(wall: Pick<Wall, 'start' | 'end'>): number {
  const [x, z] = wallDirection(wall);
  return Math.atan2(-z, x);
}

/** Height of the floor above a level: the next level's elevation, or the level's height for the top one. */
export function levelRise(building: Building, level: number): number {
  const here = building.floors[level];
  if (here === undefined) return 2.8;
  const next = building.floors[level + 1];
  return next === undefined ? here.height : Math.max(next.elevation - here.elevation, 0.5);
}

/** The four corners of a flight of stairs on the plan, `[x, z]`. */
export function stairsFootprint(item: Stairs): [number, number][] {
  const angle = MathUtils.degToRad(item.direction);
  const forward: [number, number] = [-Math.sin(angle), -Math.cos(angle)];
  const side: [number, number] = [Math.cos(angle), -Math.sin(angle)];
  const half = item.width / 2;
  const at = (s: number, f: number): [number, number] => [item.start[0] + side[0] * s + forward[0] * f, item.start[1] + side[1] * s + forward[1] * f];
  return [at(-half, 0), at(half, 0), at(half, item.length), at(-half, item.length)];
}

/** Whether a point is inside a polygon on the plan. */
export function insidePolygon(point: readonly [number, number], polygon: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a === undefined || b === undefined) continue;
    if (a[1] > point[1] !== b[1] > point[1] && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

// --- Geometry ------------------------------------------------------------------------------------------

const UP = new Vector3(0, 1, 0);

/**
 * Collects triangles per material key into one geometry with groups. Texture coordinates are
 * planar projections in meters, so a material's `repeat` is "per meter". Every face is given the
 * direction it must face; the winding is fixed to match.
 */
class MeshBuilder {
  private readonly parts = new Map<string, number[][]>();
  private readonly e1 = new Vector3();
  private readonly e2 = new Vector3();
  private readonly n = new Vector3();
  private readonly u = new Vector3();
  private readonly v = new Vector3();

  get empty(): boolean {
    return this.parts.size === 0;
  }

  tri(key: string, facing: Vector3, a: Vector3, b: Vector3, c: Vector3): void {
    this.e1.subVectors(b, a);
    this.e2.subVectors(c, a);
    this.n.crossVectors(this.e1, this.e2);
    if (this.n.lengthSq() < 1e-12) return;
    if (this.n.dot(facing) < 0) [b, c] = [c, b];
    this.n.normalize();
    if (this.n.dot(facing) < 0) this.n.negate();
    this.u.crossVectors(UP, this.n);
    if (this.u.lengthSq() < 1e-8) this.u.set(1, 0, 0);
    this.u.normalize();
    this.v.crossVectors(this.n, this.u);
    let data = this.parts.get(key);
    if (data === undefined) {
      data = [[], [], []];
      this.parts.set(key, data);
    }
    const [positions = [], normals = [], uvs = []] = data;
    for (const p of [a, b, c]) {
      positions.push(p.x, p.y, p.z);
      normals.push(this.n.x, this.n.y, this.n.z);
      uvs.push(p.dot(this.u), p.dot(this.v));
    }
  }

  quad(key: string, facing: Vector3, a: Vector3, b: Vector3, c: Vector3, d: Vector3): void {
    this.tri(key, facing, a, b, c);
    this.tri(key, facing, a, c, d);
  }

  /** A box between two corners. `skip` leaves faces out (`'-y'`: the bottom). */
  box(key: string, min: Vector3, max: Vector3, skip: readonly string[] = []): void {
    const p = (x: number, y: number, z: number): Vector3 => new Vector3(x ? max.x : min.x, y ? max.y : min.y, z ? max.z : min.z);
    const faces: [string, Vector3, Vector3[]][] = [
      ['+x', new Vector3(1, 0, 0), [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)]],
      ['-x', new Vector3(-1, 0, 0), [p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)]],
      ['+y', new Vector3(0, 1, 0), [p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)]],
      ['-y', new Vector3(0, -1, 0), [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)]],
      ['+z', new Vector3(0, 0, 1), [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)]],
      ['-z', new Vector3(0, 0, -1), [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)]],
    ];
    for (const [name, facing, [a, b, c, d]] of faces) {
      if (!skip.includes(name) && a !== undefined && b !== undefined && c !== undefined && d !== undefined) this.quad(key, facing, a, b, c, d);
    }
  }

  /** A flat polygon on the plan (`[x, z]` points, optional holes) at height `y`. */
  polygon(key: string, facing: Vector3, points: readonly (readonly [number, number])[], holes: readonly (readonly [number, number])[][], y: number): void {
    const contour = points.map(([x, z]) => new Vector2(x, z));
    const holeVectors = holes.map((hole) => hole.map(([x, z]) => new Vector2(x, z)));
    if (ShapeUtils.isClockWise(contour)) contour.reverse();
    for (const hole of holeVectors) if (!ShapeUtils.isClockWise(hole)) hole.reverse();
    const all = [...contour, ...holeVectors.flat()];
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, holeVectors)) {
      const a = all[i ?? -1];
      const b = all[j ?? -1];
      const c = all[k ?? -1];
      if (a === undefined || b === undefined || c === undefined) continue;
      this.tri(key, facing, new Vector3(a.x, y, a.y), new Vector3(b.x, y, b.y), new Vector3(c.x, y, c.y));
    }
  }

  /** The geometry (one group per key, in `keys` order), or null when empty. */
  build(): { geometry: BufferGeometry; keys: string[] } | null {
    if (this.parts.size === 0) return null;
    const geometry = new BufferGeometry();
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const keys: string[] = [];
    for (const [key, [p = [], n = [], t = []]] of this.parts) {
      geometry.addGroup(positions.length / 3, p.length / 3, keys.length);
      keys.push(key);
      positions.push(...p);
      normals.push(...n);
      uvs.push(...t);
    }
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
    geometry.computeBoundingSphere();
    return { geometry, keys };
  }
}

// --- Materials -------------------------------------------------------------------------------------------

/** Built-in materials, used where the file names none. */
const DEFAULTS: Readonly<Record<string, Partial<MaterialData>>> = {
  wall: { color: '#ece6da', roughness: 0.9 },
  trim: { color: '#f4f1ea', roughness: 0.7 },
  floor: { color: '#b89b77', roughness: 0.7 },
  ceiling: { color: '#f7f5f0', roughness: 0.95 },
  roof: { color: '#7a3b2e', roughness: 0.85 },
  frame: { color: '#f2f2ee', roughness: 0.5 },
  metal: { color: '#b9b2a3', roughness: 0.35, metalness: 1 },
  glass: { color: '#cfe6f2', roughness: 0.05, opacity: 0.25 },
  'glass-dark': { color: '#1c2630', roughness: 0.1, metalness: 0.4 },
  stairs: { color: '#9a7652', roughness: 0.65 },
  foundation: { color: '#8f8a83', roughness: 0.95 },
  missing: { color: '#ff3cac', roughness: 0.6 },
};

const images = new Map<string, Promise<HTMLImageElement>>();
const imageLoader = new ImageLoader();

function loadImage(url: string): Promise<HTMLImageElement> {
  let image = images.get(url);
  if (image === undefined) {
    image = imageLoader.loadAsync(url);
    images.set(url, image);
    image.catch(() => images.delete(url));
  }
  return image;
}

/**
 * Builds buildings and holds what they share: materials (with their textures) and loaded
 * furniture models. Keep one per building file you rebuild often (the editor), or per game.
 */
export class BuildingKit {
  private readonly materials = new Map<string, MeshStandardMaterial>();
  private readonly used = new Set<string>();
  private readonly models = new Map<string, Object3D>();
  private readonly loading = new Map<string, Promise<Object3D | null>>();
  private readonly tinted = new Map<string, Material>();
  /** Called when a texture or model fails to load (the default logs it). */
  onError: (message: string) => void = (message) => console.warn(message);

  constructor(private readonly assets: Assets) {}

  /**
   * Builds the model of a building. `folder` is the project path of the folder holding the file
   * (texture and model paths are relative to it); `furniture` finds catalog items by name.
   * Furniture and door/window models are added when loaded (see {@link BuildingModel.ready}).
   */
  build(data: Building, folder: string, furniture: (name: string) => FurnitureFile | undefined): BuildingModel {
    this.used.clear();
    const root = new Group();
    root.name = data.name;
    root.position.y = data.foundation;
    const doors: BuildingDoor[] = [];
    const lights: PointLight[] = [];
    const waits: Promise<void>[] = [];
    const geometries: BufferGeometry[] = [];
    const resolve = (key: string): Material => this.resolve(key, data, folder);
    const mesh = (builder: MeshBuilder, part: BuildingPart | null): Mesh | null => {
      const built = builder.build();
      if (built === null) return null;
      geometries.push(built.geometry);
      const result = new Mesh(built.geometry, built.keys.map(resolve));
      result.castShadow = true;
      result.receiveShadow = true;
      if (part !== null) result.userData['part'] = part;
      return result;
    };

    const levels = data.floors.map((level, levelIndex): LevelModel => {
      const group = new Group();
      group.name = `level ${levelIndex}`;
      group.position.y = level.elevation;
      root.add(group);
      const model: LevelModel = { group, walls: [], rooms: [], ceilings: [], furniture: [], stairs: [], roofs: [] };

      // Walls, with their doors and windows.
      const joints = wallJoints(level.walls);
      level.walls.forEach((item, wallIndex) => {
        const wallGroup = new Group();
        wallGroup.name = `wall ${item.id}`;
        wallGroup.position.set(item.start[0], 0, item.start[1]);
        wallGroup.rotation.y = wallAngle(item);
        wallGroup.userData['part'] = { kind: 'wall', level: levelIndex, index: wallIndex } satisfies BuildingPart;
        const builder = new MeshBuilder();
        const height = item.height ?? level.height;
        buildWall(builder, item, height, joints[wallIndex] ?? FREE_ENDS, levelIndex === 0 ? data.foundation : 0, materialKey(data.foundationMaterial, 'foundation'));
        const wallMesh = mesh(builder, { kind: 'wall', level: levelIndex, index: wallIndex });
        if (wallMesh !== null) {
          wallMesh.userData['solid'] = true;
          wallGroup.add(wallMesh);
        }
        item.openings.forEach((hole, openingIndex) => {
          const part: BuildingPart = { kind: 'opening', level: levelIndex, wall: wallIndex, index: openingIndex };
          const holder = new Group();
          holder.userData['part'] = part;
          holder.position.set(hole.offset, hole.sill, 0);
          wallGroup.add(holder);
          if (hole.model !== undefined) {
            waits.push(this.placeOpeningModel(holder, `${folder}${hole.model}`, hole, item.thickness));
            return;
          }
          const door = buildOpening(holder, hole, item.thickness, data.interior, (builder2, solid) => {
            const result = mesh(builder2, part);
            if (result !== null && solid) result.userData['solid'] = true;
            return result;
          });
          if (door !== null) doors.push({ ...door, level: levelIndex, wall: wallIndex, opening: openingIndex, openable: hole.openable && data.interior });
        });
        group.add(wallGroup);
        model.walls.push(wallGroup);
      });

      if (data.interior) {
        // Rooms: floors (with holes over stairs coming up from below) and ceilings.
        const below = data.floors[levelIndex - 1];
        const holes = below === undefined ? [] : below.stairs.map(stairsFootprint);
        level.rooms.forEach((item, roomIndex) => {
          const floor = new MeshBuilder();
          const inside = holes.filter((hole) => hole.some((point) => insidePolygon(point, item.points)) || insidePolygon(centerOf(hole), item.points));
          floor.polygon(materialKey(item.floor ?? level.floorMaterial, 'floor'), UP, item.points, inside, 0.01);
          const floorMesh = mesh(floor, { kind: 'room', level: levelIndex, index: roomIndex });
          if (floorMesh !== null) {
            floorMesh.castShadow = false;
            floorMesh.userData['solid'] = true;
            group.add(floorMesh);
            model.rooms.push(floorMesh);
          }
          if (!level.ceiling) return;
          const ceiling = new MeshBuilder();
          ceiling.polygon(materialKey(item.ceiling ?? level.ceilingMaterial, 'ceiling'), new Vector3(0, -1, 0), item.points, levelIndex === data.floors.length - 1 ? [] : level.stairs.map(stairsFootprint), level.height - 0.005);
          const ceilingMesh = mesh(ceiling, { kind: 'ceiling', level: levelIndex, index: roomIndex });
          if (ceilingMesh !== null) {
            ceilingMesh.castShadow = false;
            group.add(ceilingMesh);
            model.ceilings.push(ceilingMesh);
          }
        });

        level.stairs.forEach((item, stairsIndex) => {
          const builder = new MeshBuilder();
          buildStairs(builder, item, levelRise(data, levelIndex));
          const stairsMesh = mesh(builder, { kind: 'stairs', level: levelIndex, index: stairsIndex });
          if (stairsMesh === null) return;
          stairsMesh.position.set(item.start[0], 0, item.start[1]);
          stairsMesh.rotation.y = MathUtils.degToRad(item.direction);
          stairsMesh.userData['solid'] = true;
          group.add(stairsMesh);
          model.stairs.push(stairsMesh);
        });

        level.furniture.forEach((item, furnitureIndex) => {
          const holder = new Group();
          holder.position.fromArray(item.position);
          holder.rotation.y = MathUtils.degToRad(item.rotation);
          holder.userData['part'] = { kind: 'furniture', level: levelIndex, index: furnitureIndex } satisfies BuildingPart;
          const file = furniture(item.item);
          holder.name = item.item;
          if (file === undefined) {
            const marker = new Mesh(new BoxGeometry(0.5, 0.5, 0.5), resolve('d:missing'));
            marker.position.y = 0.25;
            geometries.push(marker.geometry);
            holder.add(marker);
          } else {
            holder.userData['furniture'] = file.data;
            if (file.data.light !== undefined) {
              const { color, intensity, distance, offset, shadows } = file.data.light;
              const light = new PointLight(color, intensity, distance, 2);
              light.position.fromArray(offset);
              light.castShadow = shadows;
              holder.add(light);
              lights.push(light);
            }
            waits.push(this.placeFurniture(holder, file, item.tint));
          }
          group.add(holder);
          model.furniture.push(holder);
        });
      }

      level.roofs.forEach((item, roofIndex) => {
        const builder = new MeshBuilder();
        buildRoof(builder, item, level.height);
        const roofMesh = mesh(builder, { kind: 'roof', level: levelIndex, index: roofIndex });
        if (roofMesh === null) return;
        roofMesh.userData['solid'] = true;
        group.add(roofMesh);
        model.roofs.push(roofMesh);
      });
      return model;
    });

    return {
      root,
      levels,
      doors,
      lights,
      ready: Promise.all(waits).then(() => undefined),
      dispose() {
        for (const geometry of geometries) geometry.dispose();
      },
    };
  }

  /** A material of the building (`m:<id>`) or a built-in one (`d:<name>`). */
  private resolve(key: string, data: Building, folder: string): Material {
    const [kind, id = ''] = key.split(/:(.*)/s);
    const source = kind === 'm' ? data.materials[id] : undefined;
    const fallback = kind === 'm' ? 'missing' : id;
    const definition: Partial<MaterialData> = source ?? DEFAULTS[fallback] ?? DEFAULTS['missing'] ?? {};
    const cacheKey = `${folder}|${JSON.stringify(definition)}`;
    this.used.add(cacheKey);
    let material = this.materials.get(cacheKey);
    if (material === undefined) {
      material = this.createMaterial(definition, folder);
      this.materials.set(cacheKey, material);
    }
    return material;
  }

  private createMaterial(data: Partial<MaterialData>, folder: string): MeshStandardMaterial {
    const repeat = data.repeat ?? [1, 1];
    const rotation = MathUtils.degToRad(data.rotation ?? 0);
    const texture = (path: string | undefined, color: boolean): Texture | null => {
      if (path === undefined) return null;
      const result = new Texture();
      result.wrapS = RepeatWrapping;
      result.wrapT = RepeatWrapping;
      result.repeat.set(repeat[0], repeat[1]);
      result.rotation = rotation;
      result.colorSpace = color ? SRGBColorSpace : NoColorSpace;
      result.anisotropy = 4;
      const url = this.assets.url(`${folder}${path}`);
      loadImage(url).then(
        (image) => {
          result.image = image;
          result.needsUpdate = true;
        },
        () => this.onError(`Could not load the texture ${folder}${path}.`),
      );
      return result;
    };
    const orm = texture(data.ormMap, false);
    const opacity = data.opacity ?? 1;
    const material = new MeshStandardMaterial({
      color: new Color(data.color ?? '#ffffff'),
      roughness: data.roughness ?? 0.8,
      metalness: data.metalness ?? 0,
      map: texture(data.map, true),
      normalMap: texture(data.normalMap, false),
      normalScale: new Vector2(...(data.normalScale ?? [1, 1])),
      roughnessMap: texture(data.roughnessMap, false) ?? orm,
      metalnessMap: texture(data.metalnessMap, false) ?? orm,
      aoMap: texture(data.aoMap, false) ?? orm,
      aoMapIntensity: data.aoIntensity ?? 1,
      bumpMap: texture(data.bumpMap, false),
      bumpScale: data.bumpScale ?? 1,
      emissive: new Color(data.emissive ?? '#000000'),
      emissiveMap: texture(data.emissiveMap, true),
      emissiveIntensity: data.emissiveIntensity ?? 1,
      transparent: opacity < 1,
      opacity,
      depthWrite: opacity >= 1,
    });
    if (opacity < 1) material.side = DoubleSide;
    return material;
  }

  /**
   * Frees the materials the last build did not use (call it after replacing a building with a
   * new build of the same kit, e.g. in an editor; not when the kit builds several buildings).
   */
  prune(): void {
    for (const [key, material] of this.materials) {
      if (this.used.has(key)) continue;
      for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
      material.dispose();
      this.materials.delete(key);
    }
  }

  /** Loads a model once; later calls clone it right away. */
  private async model(url: string): Promise<Object3D | null> {
    const ready = this.models.get(url);
    if (ready !== undefined) return ready.clone(true);
    let pending = this.loading.get(url);
    if (pending === undefined) {
      pending = this.assets.model(url).then(
        (model) => {
          model.scene.traverse((child) => {
            if (child instanceof Mesh) {
              child.castShadow = true;
              child.receiveShadow = true;
            }
          });
          this.models.set(url, model.scene);
          return model.scene;
        },
        () => {
          this.onError(`Could not load the model ${url}.`);
          return null;
        },
      );
      this.loading.set(url, pending);
    }
    const prototype = await pending;
    return prototype === null ? null : prototype.clone(true);
  }

  /** Synchronous when the model was loaded before (no flicker when the editor rebuilds). */
  private placeFurniture(holder: Group, file: FurnitureFile, tint: string | undefined): Promise<void> {
    const url = `${file.folder}${file.data.model}`;
    const place = (scene: Object3D | null): void => {
      if (scene === null) return;
      const { modelOffset, modelRotation, scale } = file.data;
      const inner = new Group();
      inner.position.fromArray(modelOffset);
      inner.rotation.set(MathUtils.degToRad(modelRotation[0]), MathUtils.degToRad(modelRotation[1]), MathUtils.degToRad(modelRotation[2]));
      inner.scale.setScalar(scale);
      if (tint !== undefined) this.tint(scene, tint);
      inner.add(scene);
      holder.add(inner);
    };
    const ready = this.models.get(url);
    if (ready !== undefined) {
      place(ready.clone(true));
      return Promise.resolve();
    }
    return this.model(url).then(place);
  }

  private tint(scene: Object3D, tint: string): void {
    const color = new Color(tint);
    scene.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      const swap = (material: Material): Material => {
        const key = `${material.uuid}|${tint}`;
        let result = this.tinted.get(key);
        if (result === undefined) {
          result = material.clone();
          if ('color' in result && result.color instanceof Color) result.color.multiply(color);
          this.tinted.set(key, result);
        }
        return result;
      };
      const current: Material | Material[] = child.material;
      child.material = Array.isArray(current) ? current.map(swap) : swap(current);
    });
  }

  /** A door or window model, stretched to fill the opening. */
  private async placeOpeningModel(holder: Group, url: string, hole: Opening, thickness: number): Promise<void> {
    const scene = await this.model(url);
    if (scene === null) return;
    const bounds = new Box3().setFromObject(scene);
    const size = bounds.getSize(new Vector3());
    const sx = size.x > 0 ? hole.width / size.x : 1;
    const sy = size.y > 0 ? hole.height / size.y : 1;
    const sz = size.z > 0 ? Math.min(Math.min(sx, sy), (thickness * 1.2) / size.z) : 1;
    scene.scale.set(sx, sy, sz);
    const center = bounds.getCenter(new Vector3());
    scene.position.set(-center.x * sx, -bounds.min.y * sy, -center.z * sz);
    holder.add(scene);
  }
}

function materialKey(id: string | undefined, fallback: string): string {
  return id === undefined ? `d:${fallback}` : `m:${id}`;
}

function centerOf(points: readonly (readonly [number, number])[]): [number, number] {
  let x = 0;
  let z = 0;
  for (const [px, pz] of points) {
    x += px;
    z += pz;
  }
  return [x / Math.max(points.length, 1), z / Math.max(points.length, 1)];
}

// --- Walls ---------------------------------------------------------------------------------------------

interface WallEnds {
  /** How far the wall reaches past its start / end (to close corners). */
  startExtend: number;
  endExtend: number;
  /** Whether the end faces are drawn (not when the end touches another wall). */
  startCap: boolean;
  endCap: boolean;
}

const FREE_ENDS: WallEnds = { startExtend: 0, endExtend: 0, startCap: true, endCap: true };
const JOIN = 0.02;

/**
 * How each wall ends: an end meeting another wall's end (a corner) reaches half a thickness
 * further so the corner is closed; an end touching the middle of a wall (a T) stays; both hide
 * their end face.
 */
function wallJoints(walls: readonly Wall[]): WallEnds[] {
  return walls.map((wall, index) => {
    const end = (point: readonly [number, number]): { extend: number; cap: boolean } => {
      let corner = false;
      let tee = false;
      walls.forEach((other, otherIndex) => {
        if (otherIndex === index) return;
        if (near(point, other.start) || near(point, other.end)) {
          const [dx, dz] = wallDirection(wall);
          const [ox, oz] = wallDirection(other);
          // Walls in line (one continues the other) are not a corner.
          if (Math.abs(dx * ox + dz * oz) < 0.999) corner = true;
          else tee = true;
        } else if (distanceToSegment(point, other.start, other.end) < other.thickness / 2 + JOIN) {
          tee = true;
        }
      });
      return { extend: corner ? wall.thickness / 2 : 0, cap: !corner && !tee };
    };
    const start = end(wall.start);
    const finish = end(wall.end);
    return { startExtend: start.extend, endExtend: finish.extend, startCap: start.cap, endCap: finish.cap };
  });
}

function near(a: readonly [number, number], b: readonly [number, number]): boolean {
  return Math.hypot(a[0] - b[0], a[1] - b[1]) < JOIN;
}

/** Distance from a point to a segment on the plan. */
export function distanceToSegment(point: readonly [number, number], a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = dx * dx + dz * dz;
  const t = length === 0 ? 0 : Math.min(Math.max(((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / length, 0), 1);
  return Math.hypot(point[0] - (a[0] + dx * t), point[1] - (a[1] + dz * t));
}

/** The openings of a wall as intervals along it, sorted and kept inside the wall. */
function holesOf(wall: Wall, height: number): { a: number; b: number; low: number; high: number }[] {
  const length = wallLength(wall);
  return wall.openings
    .map((hole) => ({
      a: Math.max(hole.offset - hole.width / 2, 0),
      b: Math.min(hole.offset + hole.width / 2, length),
      low: Math.min(hole.sill, height),
      high: Math.min(hole.sill + hole.height, height),
    }))
    .filter((hole) => hole.b > hole.a && hole.high > hole.low)
    .sort((x, y) => x.a - y.a);
}

/**
 * A wall in its own space: X along the wall from its start, Y up, +Z its right side. The right
 * face uses the `right` material, the left face `left`; the top, ends and the sides of the
 * openings use the trim. `below` adds a foundation band under it, down to the ground.
 */
function buildWall(builder: MeshBuilder, wall: Wall, height: number, ends: WallEnds, below: number, foundation = 'd:foundation'): void {
  const length = wallLength(wall);
  const t = wall.thickness / 2;
  const x0 = -ends.startExtend;
  const x1 = length + ends.endExtend;
  const holes = holesOf(wall, height);
  const left = materialKey(wall.left, 'wall');
  const right = materialKey(wall.right, 'wall');
  const trim = 'd:trim';
  const v = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
  const plusZ = v(0, 0, 1);
  const minusZ = v(0, 0, -1);

  const rect = (xa: number, xb: number, ya: number, yb: number): void => {
    if (xb - xa < 1e-5 || yb - ya < 1e-5) return;
    builder.quad(right, plusZ, v(xa, ya, t), v(xb, ya, t), v(xb, yb, t), v(xa, yb, t));
    builder.quad(left, minusZ, v(xa, ya, -t), v(xb, ya, -t), v(xb, yb, -t), v(xa, yb, -t));
  };
  let cursor = x0;
  for (const hole of holes) {
    rect(cursor, Math.max(hole.a, cursor), 0, height);
    const a = Math.max(hole.a, cursor);
    rect(a, hole.b, 0, hole.low);
    rect(a, hole.b, hole.high, height);
    cursor = Math.max(cursor, hole.b);
    // The sides of the opening.
    builder.quad(trim, v(1, 0, 0), v(hole.a, hole.low, -t), v(hole.a, hole.low, t), v(hole.a, hole.high, t), v(hole.a, hole.high, -t));
    builder.quad(trim, v(-1, 0, 0), v(hole.b, hole.low, -t), v(hole.b, hole.low, t), v(hole.b, hole.high, t), v(hole.b, hole.high, -t));
    if (hole.low > 0) builder.quad(trim, v(0, 1, 0), v(hole.a, hole.low, -t), v(hole.b, hole.low, -t), v(hole.b, hole.low, t), v(hole.a, hole.low, t));
    if (hole.high < height) builder.quad(trim, v(0, -1, 0), v(hole.a, hole.high, -t), v(hole.b, hole.high, -t), v(hole.b, hole.high, t), v(hole.a, hole.high, t));
  }
  rect(cursor, x1, 0, height);

  builder.quad(trim, v(0, 1, 0), v(x0, height, -t), v(x1, height, -t), v(x1, height, t), v(x0, height, t));
  if (ends.startCap) builder.quad(trim, v(-1, 0, 0), v(x0, 0, -t), v(x0, 0, t), v(x0, height, t), v(x0, height, -t));
  if (ends.endCap) builder.quad(trim, v(1, 0, 0), v(x1, 0, -t), v(x1, 0, t), v(x1, height, t), v(x1, height, -t));
  if (below > 0) {
    // The foundation band at the bottom, a little thicker than the wall.
    builder.box(foundation, v(x0 - 0.02, -below, -t - 0.02), v(x1 + 0.02, 0, t + 0.02), ['-y']);
  }
}

/**
 * The built-in door, window or frame of an opening, in a holder at the opening's bottom center.
 * Returns the door leaf (for the runtime), or null.
 */
function buildOpening(
  holder: Group,
  hole: Opening,
  thickness: number,
  interior: boolean,
  mesh: (builder: MeshBuilder, solid: boolean) => Mesh | null,
): Omit<BuildingDoor, 'level' | 'wall' | 'opening' | 'openable'> | null {
  if (hole.type === 'opening') return null;
  const frameKey = materialKey(hole.frame, 'frame');
  const w = hole.width;
  const h = hole.height;
  const half = w / 2;
  const depth = thickness / 2 + 0.01;
  const fw = 0.07;
  const v = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
  const frame = new MeshBuilder();

  if (hole.type === 'window') {
    const frameDepth = 0.05;
    frame.box(frameKey, v(-half, 0, -frameDepth), v(half, fw, frameDepth));
    frame.box(frameKey, v(-half, h - fw, -frameDepth), v(half, h, frameDepth));
    frame.box(frameKey, v(-half, fw, -frameDepth), v(-half + fw, h - fw, frameDepth));
    frame.box(frameKey, v(half - fw, fw, -frameDepth), v(half, h - fw, frameDepth));
    const [columns, rows] = hole.panes;
    const bar = 0.035;
    for (let c = 1; c < columns; c++) {
      const x = -half + fw + ((w - 2 * fw) * c) / columns;
      frame.box(frameKey, v(x - bar / 2, fw, -frameDepth * 0.6), v(x + bar / 2, h - fw, frameDepth * 0.6));
    }
    for (let r = 1; r < rows; r++) {
      const y = fw + ((h - 2 * fw) * r) / rows;
      frame.box(frameKey, v(-half + fw, y - bar / 2, -frameDepth * 0.6), v(half - fw, y + bar / 2, frameDepth * 0.6));
    }
    // A ledge under the window on both sides.
    frame.box('d:trim', v(-half - 0.05, -0.04, -depth - 0.04), v(half + 0.05, 0, depth + 0.04));
    const frameMesh = mesh(frame, true);
    if (frameMesh !== null) holder.add(frameMesh);
    const glass = new MeshBuilder();
    glass.box(interior ? 'd:glass' : 'd:glass-dark', v(-half + fw, fw, -0.006), v(half - fw, h - fw, 0.006));
    const glassMesh = mesh(glass, true);
    if (glassMesh !== null) {
      glassMesh.castShadow = false;
      holder.add(glassMesh);
    }
    return null;
  }

  // Door: a frame (two jambs and a head) and a leaf turning on a pivot.
  frame.box(frameKey, v(-half, 0, -depth), v(-half + fw, h, depth), ['-y']);
  frame.box(frameKey, v(half - fw, 0, -depth), v(half, h, depth), ['-y']);
  frame.box(frameKey, v(-half + fw, h - fw, -depth), v(half - fw, h, depth));
  const frameMesh = mesh(frame, true);
  if (frameMesh !== null) holder.add(frameMesh);

  const leafWidth = w - 2 * fw - 0.006;
  const leafHeight = h - fw - 0.012;
  const leafDepth = 0.045;
  const atEnd = hole.hingeAtEnd;
  const pivot = new Group();
  pivot.name = 'door pivot';
  pivot.position.set(atEnd ? half - fw - 0.003 : -half + fw + 0.003, 0.008, 0);
  holder.add(pivot);
  const dir = atEnd ? -1 : 1;
  const x = (offset: number): number => dir * offset;
  const span = (a: number, b: number): [number, number] => [Math.min(x(a), x(b)), Math.max(x(a), x(b))];
  const leaf = new MeshBuilder();
  const [lx0, lx1] = span(0, leafWidth);
  leaf.box(frameKey, v(lx0, 0, -leafDepth / 2), v(lx1, leafHeight, leafDepth / 2));
  // Raised panels on both faces.
  const inset = 0.11;
  for (const [y0, y1] of [
    [inset, leafHeight * 0.42],
    [leafHeight * 0.5, leafHeight - inset],
  ] as const) {
    const [px0, px1] = span(inset, leafWidth - inset);
    leaf.box(frameKey, v(px0, y0, leafDepth / 2), v(px1, y1, leafDepth / 2 + 0.008), ['-z']);
    leaf.box(frameKey, v(px0, y0, -leafDepth / 2 - 0.008), v(px1, y1, -leafDepth / 2), ['+z']);
  }
  // Handles.
  const [hx0, hx1] = span(leafWidth - 0.2, leafWidth - 0.06);
  for (const side of [1, -1]) {
    const z0 = side * (leafDepth / 2 + 0.045);
    const [ka, kb] = span(leafWidth - 0.08, leafWidth - 0.06);
    leaf.box('d:metal', v(hx0, 0.98, Math.min(z0, z0 + side * 0.022)), v(hx1, 1.0, Math.max(z0, z0 + side * 0.022)));
    leaf.box('d:metal', v(ka, 0.975, Math.min(side * leafDepth / 2, z0)), v(kb, 1.005, Math.max(side * leafDepth / 2, z0)));
  }
  const leafMesh = mesh(leaf, false);
  if (leafMesh !== null) pivot.add(leafMesh);
  return {
    pivot,
    leafSize: new Vector3(leafWidth, leafHeight, leafDepth),
    leafCenter: new Vector3(x(leafWidth / 2), leafHeight / 2, 0),
    // Opens towards the left face (-Z) unless flipped.
    sign: dir * (hole.flip ? -1 : 1),
  };
}

// --- Stairs and roofs -----------------------------------------------------------------------------------

/** Straight solid stairs in their own space: climbing towards -Z from the origin. */
function buildStairs(builder: MeshBuilder, item: Stairs, rise: number): void {
  const steps = Math.max(2, Math.round(rise / 0.18));
  const stepRise = rise / steps;
  const run = item.length / steps;
  const half = item.width / 2;
  const key = materialKey(item.material, 'stairs');
  for (let i = 0; i < steps; i++) {
    builder.box(key, new Vector3(-half, 0, -(i + 1) * run), new Vector3(half, (i + 1) * stepRise, -i * run), ['-y']);
  }
}

/**
 * A roof over a rectangle, with its eaves at `base` (the top of the walls). Built as if the ridge
 * ran along X; `ridge: 'z'` swaps the axes.
 */
function buildRoof(builder: MeshBuilder, roof: Roof, base: number): void {
  const swap = roof.ridge === 'z';
  const P = (a: number, y: number, b: number): Vector3 => (swap ? new Vector3(b, y, a) : new Vector3(a, y, b));
  const D = P; // directions map the same way
  const [a0, a1] = swap ? [roof.min[1], roof.max[1]] : [roof.min[0], roof.max[0]];
  const [b0, b1] = swap ? [roof.min[0], roof.max[0]] : [roof.min[1], roof.max[1]];
  const key = materialKey(roof.material, 'roof');
  const gable = roof.gable === undefined ? key : `m:${roof.gable}`;
  const oh = roof.overhang;
  const slope = Math.tan(MathUtils.degToRad(roof.pitch));
  const th = 0.12;
  const A0 = a0 - oh;
  const A1 = a1 + oh;
  const B0 = b0 - oh;
  const B1 = b1 + oh;

  if (roof.type === 'flat') {
    const min = P(A0, base, B0);
    const max = P(A1, base + 0.22, B1);
    builder.box(key, new Vector3(Math.min(min.x, max.x), min.y, Math.min(min.z, max.z)), new Vector3(Math.max(min.x, max.x), max.y, Math.max(min.z, max.z)));
    return;
  }

  /** A sloped face with its underside (offset down) and returns the corners. */
  const slab = (corners: Vector3[], up: Vector3): void => {
    const [a, b, c, d] = corners;
    if (a === undefined || b === undefined || c === undefined) return;
    if (d === undefined) builder.tri(key, up, a, b, c);
    else builder.quad(key, up, a, b, c, d);
    const down = up.clone().negate();
    const lower = corners.map((p) => p.clone().setY(p.y - th));
    const [la, lb, lc, ld] = lower;
    if (la === undefined || lb === undefined || lc === undefined) return;
    if (ld === undefined) builder.tri('d:trim', down, la, lb, lc);
    else builder.quad('d:trim', down, la, lb, lc, ld);
  };
  /** The vertical edge strip under an edge of the roof. */
  const edge = (p: Vector3, q: Vector3, out: Vector3): void => {
    builder.quad('d:trim', out, p, q, q.clone().setY(q.y - th), p.clone().setY(p.y - th));
  };

  if (roof.type === 'shed') {
    const span = b1 - b0;
    const high = base + span * slope;
    const yAt = (b: number): number => base + (b1 - b) * slope;
    const corners = [P(A0, yAt(B0), B0), P(A1, yAt(B0), B0), P(A1, yAt(B1), B1), P(A0, yAt(B1), B1)];
    slab(corners, D(0, 1, slope).normalize());
    const [c0, c1, c2, c3] = corners;
    if (c0 === undefined || c1 === undefined || c2 === undefined || c3 === undefined) return;
    edge(c0, c1, D(0, 0, -1));
    edge(c2, c3, D(0, 0, 1));
    edge(c3, c0, D(-1, 0, 0));
    edge(c1, c2, D(1, 0, 0));
    builder.tri(gable, D(-1, 0, 0), P(a0, base, b0), P(a0, base, b1), P(a0, high, b0));
    builder.tri(gable, D(1, 0, 0), P(a1, base, b0), P(a1, base, b1), P(a1, high, b0));
    builder.quad(gable, D(0, 0, -1), P(a0, base, b0), P(a1, base, b0), P(a1, high, b0), P(a0, high, b0));
    return;
  }

  const half = (b1 - b0) / 2;
  const bc = (b0 + b1) / 2;
  const top = base + half * slope;
  const eave = base - oh * slope;

  if (roof.type === 'gable') {
    const sideA = [P(A0, eave, B0), P(A1, eave, B0), P(A1, top, bc), P(A0, top, bc)];
    const sideB = [P(A0, eave, B1), P(A1, eave, B1), P(A1, top, bc), P(A0, top, bc)];
    slab(sideA, D(0, 1, -slope).normalize());
    slab(sideB, D(0, 1, slope).normalize());
    for (const [side, out] of [
      [sideA, -1],
      [sideB, 1],
    ] as const) {
      const [e0, e1, r1, r0] = side;
      if (e0 === undefined || e1 === undefined || r1 === undefined || r0 === undefined) continue;
      edge(e0, e1, D(0, 0, out));
      edge(r0, e0, D(-1, 0, 0));
      edge(e1, r1, D(1, 0, 0));
    }
    builder.tri(gable, D(-1, 0, 0), P(a0, base, b0), P(a0, base, b1), P(a0, top, bc));
    builder.tri(gable, D(1, 0, 0), P(a1, base, b0), P(a1, base, b1), P(a1, top, bc));
    return;
  }

  // Hip: four faces meeting at a ridge (a point when the roof is square).
  const length = a1 - a0;
  const r0 = length > 2 * half ? a0 + half : (a0 + a1) / 2;
  const r1 = length > 2 * half ? a1 - half : (a0 + a1) / 2;
  const e00 = P(A0, eave, B0);
  const e10 = P(A1, eave, B0);
  const e11 = P(A1, eave, B1);
  const e01 = P(A0, eave, B1);
  const t0 = P(r0, top, bc);
  const t1 = P(r1, top, bc);
  slab(r1 - r0 > 1e-4 ? [e00, e10, t1, t0] : [e00, e10, t0], D(0, 1, -slope).normalize());
  slab(r1 - r0 > 1e-4 ? [e01, e11, t1, t0] : [e01, e11, t0], D(0, 1, slope).normalize());
  slab([e00, e01, t0], D(-slope, 1, 0).normalize());
  slab([e10, e11, t1], D(slope, 1, 0).normalize());
  edge(e00, e10, D(0, 0, -1));
  edge(e01, e11, D(0, 0, 1));
  edge(e00, e01, D(-1, 0, 0));
  edge(e10, e11, D(1, 0, 0));
}

/** Plan points of a level's walls, for framing a view: [minX, minZ, maxX, maxZ]. */
export function levelBounds(level: FloorLevel): [number, number, number, number] | null {
  const xs: number[] = [];
  const zs: number[] = [];
  for (const wall of level.walls) {
    xs.push(wall.start[0], wall.end[0]);
    zs.push(wall.start[1], wall.end[1]);
  }
  for (const room of level.rooms) for (const [x, z] of room.points) {
    xs.push(x);
    zs.push(z);
  }
  if (xs.length === 0) return null;
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
}

/** The furniture data of a built furniture holder (`userData.furniture`), if any. */
export function furnitureOf(object: Object3D): Furniture | null {
  const data: unknown = object.userData['furniture'];
  return typeof data === 'object' && data !== null ? (data as Furniture) : null;
}
