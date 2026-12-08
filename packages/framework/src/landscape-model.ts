import type { World } from '@nox/formats';
import { Group, Mesh, type Camera, type Object3D } from 'three';
import type { Assets } from './assets';
import { decodeScatter, FoliageRenderer } from './foliage';
import type { SkySystem } from './sky';
import {
  decodeHeights,
  Heightfield,
  loadLayerTextures,
  loadSplatMaps,
  terrainGeometry,
  terrainMaterial,
  type LayerTextures,
  type SplatMaps,
  type TerrainMaterial,
} from './terrain';
import { WaterSurface } from './water';

/** A world's terrain, foliage and water, built from its file. */
export interface LandscapeModel {
  readonly root: Group;
  readonly field: Heightfield;
  readonly terrain: Mesh;
  readonly material: TerrainMaterial;
  readonly splats: SplatMaps;
  readonly layers: LayerTextures;
  readonly foliage: FoliageRenderer;
  /** Instances of each foliage type (x, z, rotation, scale), in file order. */
  readonly scatter: Float32Array[];
  /** Height of each foliage type's model (0 until loaded). */
  readonly foliageHeights: number[];
  readonly water: WaterSurface;
  /** Resolves when every foliage model is loaded and placed. */
  readonly foliageReady: Promise<void>;
  /** Culls foliage, moves water and wind. `sky`: the sky the water reflects and is lit by. */
  update(dt: number, camera: Camera, sky?: SkySystem | null): void;
  dispose(): void;
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url} (${response.status}).`);
  return response.arrayBuffer();
}

/**
 * Loads a world's terrain (heights, splat maps, layer textures), scatter and water. Resolves once
 * the terrain can be shown and collided with; foliage models keep loading (`foliageReady`).
 * `folder` is the project path of the world file's folder (`/src/game/worlds/`).
 */
export async function loadLandscape(
  data: World,
  folder: string,
  assets: Assets,
  onError: (message: string) => void = (message) => console.warn(message),
): Promise<LandscapeModel> {
  const { terrain } = data;
  const urlOf = (path: string): string => assets.url(`${folder}${path}`);
  const heightsPromise =
    terrain.heightmap === undefined
      ? Promise.resolve(new Float32Array(terrain.resolution * terrain.resolution))
      : fetchBytes(urlOf(terrain.heightmap)).then((bytes) => decodeHeights(bytes, terrain.resolution, terrain.heightRange));
  const scatterPromise =
    data.scatter === undefined
      ? Promise.resolve(data.foliage.map(() => new Float32Array(0)))
      : fetchBytes(urlOf(data.scatter)).then((bytes) => decodeScatter(bytes, data.foliage.map((type) => type.count)));
  const [heights, splats, layers, scatter] = await Promise.all([
    heightsPromise,
    loadSplatMaps(terrain.splatmaps.map(urlOf), undefined, terrain.layers.length),
    loadLayerTextures(terrain.layers, terrain.textureSize, urlOf, onError),
    scatterPromise.catch((error: unknown) => {
      onError(error instanceof Error ? error.message : String(error));
      return data.foliage.map(() => new Float32Array(0));
    }),
  ]);

  const field = new Heightfield(terrain.size, terrain.resolution, heights);
  const root = new Group();
  root.name = data.name;
  const material = terrainMaterial(terrain, splats, layers);
  const mesh = new Mesh(terrainGeometry(field), material.material);
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = terrain.castShadows;
  root.add(mesh);

  const foliage = new FoliageRenderer(field);
  root.add(foliage.root);
  const foliageHeights = data.foliage.map(() => 0);
  const foliageReady = Promise.all(
    data.foliage.map(async (type, index) => {
      const list = scatter[index] ?? new Float32Array(0);
      if (list.length === 0) return;
      let model: Object3D;
      try {
        model = (await assets.model(urlOf(type.model))).scene;
      } catch (error: unknown) {
        onError(`Foliage "${type.name}": ${error instanceof Error ? error.message : String(error)}`);
        return;
      }
      foliageHeights[index] = foliage.setType(index, type, model, list);
    }),
  ).then(() => undefined);

  const water = new WaterSurface(data.water, terrain.size);
  water.setGround(field);
  root.add(water.mesh);

  return {
    root,
    field,
    terrain: mesh,
    material,
    splats,
    layers,
    foliage,
    scatter,
    foliageHeights,
    water,
    foliageReady,
    update(dt, camera, sky) {
      foliage.update(dt, camera.getWorldPosition(mesh.position.clone()));
      water.setSky(sky ?? null);
      water.update(dt);
    },
    dispose() {
      mesh.geometry.dispose();
      material.material.dispose();
      splats.dispose();
      layers.dispose();
      foliage.dispose();
      water.dispose();
      root.removeFromParent();
    },
  };
}
