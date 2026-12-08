import {
  describeIssues,
  parseFormat,
  type Building as BuildingData,
  type Furniture as FurnitureData,
  type World as WorldData,
  type Scene,
  type Vehicle as VehicleData,
} from '@nox/formats';
import { Behavior, type BehaviorClass } from './behavior';
import { Component, type ComponentClass } from './component';
import { GameObject, type GameObjectClass } from './game-object';
import { Interaction, type InteractionClass } from './interactions';
import { ObjectUI, type ObjectUIClass } from './object-ui';
import type { Properties } from './properties';

/** Everything the framework knows about one object type (one folder in `objects/`). */
export interface ObjectType {
  readonly name: string;
  readonly objectClass: GameObjectClass;
  readonly behaviorClass: BehaviorClass | null;
  readonly uiClass: ObjectUIClass | null;
  /** Default property values, read from a fresh instance of the class. */
  readonly defaults: Readonly<Properties>;
}

export interface ComponentType {
  readonly name: string;
  readonly componentClass: ComponentClass;
  readonly defaults: Readonly<Properties>;
}

/** Module default exports keyed by file path (as produced by `import.meta.glob`). */
export interface GameModules {
  objects: Readonly<Record<string, unknown>>;
  behaviors: Readonly<Record<string, unknown>>;
  uis: Readonly<Record<string, unknown>>;
  components: Readonly<Record<string, unknown>>;
  /** Raw JSON of each `scenes/<name>/index.json`. */
  scenes: Readonly<Record<string, unknown>>;
  /** Raw JSON of each `vehicles/<name>.vehicle.json` (made with the vehicle editor). */
  vehicles?: Readonly<Record<string, unknown>>;
  /** Raw JSON of each `buildings/<name>.building.json` (made with the building editor). */
  buildings?: Readonly<Record<string, unknown>>;
  /** Raw JSON of each `buildings/<name>.furniture.json` (the building editor's catalog). */
  furniture?: Readonly<Record<string, unknown>>;
  /** Raw JSON of each `worlds/<name>.world.json` (made with the world editor). */
  worlds?: Readonly<Record<string, unknown>>;
  /** Default export of each `interactions/<action>.interaction.ts` (a class extending `Interaction`). */
  interactions?: Readonly<Record<string, unknown>>;
  /**
   * URL of each asset file (models, textures, sounds) in `src/game/`, keyed by its project path
   * (`/src/game/vehicles/car.glb`). In a build the files get new names; this maps them.
   */
  files?: Readonly<Record<string, string>>;
}

/** A vehicle file, validated, with the folder its model paths are relative to. */
export interface VehicleFile {
  readonly name: string;
  readonly data: VehicleData;
  /** Project path of the folder holding the file, e.g. `/src/game/vehicles/`. */
  readonly folder: string;
}

/** A building file, validated, with the folder its texture and model paths are relative to. */
export interface BuildingFile {
  readonly name: string;
  readonly data: BuildingData;
  /** Project path of the folder holding the file, e.g. `/src/game/buildings/`. */
  readonly folder: string;
}

/** A world file (terrain, foliage, sky), validated, with the folder its paths are relative to. */
export interface WorldFile {
  readonly name: string;
  readonly data: WorldData;
  /** Project path of the folder holding the file, e.g. `/src/game/worlds/`. */
  readonly folder: string;
}

/** A furniture (catalog item) file, validated, with the folder its model path is relative to. */
export interface FurnitureFile {
  readonly name: string;
  readonly data: FurnitureData;
  readonly folder: string;
}

type Loaders = Record<string, () => Promise<unknown>>;
type AbstractClass<T> = abstract new () => T;

function isSubclass<T>(value: unknown, base: AbstractClass<T>): value is new () => T {
  return typeof value === 'function' && (value as { prototype?: unknown }).prototype instanceof base;
}

function folderOf(path: string): { folder: string; file: string } {
  const parts = path.split('/');
  return { folder: parts.at(-2) ?? '', file: parts.at(-1) ?? '' };
}

function classesByFolder<T>(
  modules: Readonly<Record<string, unknown>>,
  suffix: string,
  base: AbstractClass<T>,
  baseName: string,
): Map<string, new () => T> {
  const result = new Map<string, new () => T>();
  for (const [path, value] of Object.entries(modules)) {
    const { folder, file } = folderOf(path);
    if (file !== `${folder}${suffix}`) {
      throw new Error(`${path}: the file must be named "${folder}${suffix}" (same name as its folder).`);
    }
    if (!isSubclass(value, base)) {
      throw new Error(`${path}: the default export must be a class that extends ${baseName}.`);
    }
    result.set(folder, value);
  }
  return result;
}

async function loadAll(loaders: Loaders): Promise<Record<string, unknown>> {
  const entries = await Promise.all(
    Object.entries(loaders).map(async ([path, load]) => [path, await load()] as const),
  );
  return Object.fromEntries(entries);
}

function isStringRecord(value: Readonly<Record<string, unknown>>): value is Readonly<Record<string, string>> {
  return Object.values(value).every((item) => typeof item === 'string');
}

/** Parses a vehicle file's JSON, throwing a readable error listing every problem. */
export function parseVehicle(raw: unknown, name: string): VehicleData {
  const result = parseFormat('vehicle', raw);
  if (!result.ok) throw new Error(`Vehicle "${name}" is invalid:\n${describeIssues(result.issues)}`);
  return result.value;
}

/** Parses a building file's JSON, throwing a readable error listing every problem. */
export function parseBuilding(raw: unknown, name: string): BuildingData {
  const result = parseFormat('building', raw);
  if (!result.ok) throw new Error(`Building "${name}" is invalid:\n${describeIssues(result.issues)}`);
  return result.value;
}

/** Parses a furniture file's JSON, throwing a readable error listing every problem. */
export function parseFurniture(raw: unknown, name: string): FurnitureData {
  const result = parseFormat('furniture', raw);
  if (!result.ok) throw new Error(`Furniture "${name}" is invalid:\n${describeIssues(result.issues)}`);
  return result.value;
}

/** Parses a world file's JSON, throwing a readable error listing every problem. */
export function parseWorld(raw: unknown, name: string): WorldData {
  const result = parseFormat('world', raw);
  if (!result.ok) throw new Error(`World "${name}" is invalid:\n${describeIssues(result.issues)}`);
  return result.value;
}

/** Splits `/src/game/buildings/house.building.json` into the name and the folder. */
function assetFiles<T>(modules: Readonly<Record<string, unknown>> | undefined, suffix: string, parse: (raw: unknown, name: string) => T): Map<string, { name: string; data: T; folder: string }> {
  const result = new Map<string, { name: string; data: T; folder: string }>();
  for (const [path, raw] of Object.entries(modules ?? {})) {
    const file = path.split('/').at(-1) ?? '';
    const name = file.slice(0, file.length - suffix.length);
    result.set(name, { name, data: parse(raw, name), folder: path.slice(0, path.length - file.length) });
  }
  return result;
}

/** Parses a scene's JSON, throwing a readable error listing every problem. */
export function parseScene(raw: unknown, name: string): Scene {
  const result = parseFormat('scene', raw);
  if (!result.ok) throw new Error(`Scene "${name}" is invalid:\n${describeIssues(result.issues)}`);
  return result.value;
}

/** Index of every object type, component and scene of a game. */
export class Registry {
  private constructor(
    private readonly objects: ReadonlyMap<string, ObjectType>,
    private readonly components: ReadonlyMap<string, ComponentType>,
    private readonly scenes: ReadonlyMap<string, Scene>,
    private readonly vehicleFiles: ReadonlyMap<string, VehicleFile>,
    private readonly buildingFiles: ReadonlyMap<string, BuildingFile>,
    private readonly furnitureFiles: ReadonlyMap<string, FurnitureFile>,
    private readonly worldFiles: ReadonlyMap<string, WorldFile>,
    /** Interaction scripts by action name (`src/game/interactions/<action>.interaction.ts`). */
    readonly interactionScripts: ReadonlyMap<string, InteractionClass>,
    /** URL of each asset file by project path; see {@link GameModules.files}. */
    readonly files: Readonly<Record<string, string>>,
  ) {}

  /**
   * Discovers the game files in `src/game/` by naming convention (Vite only).
   * With `scenes: false`, scene files are not loaded (tools that read them on their own).
   */
  static async load(options: { scenes?: boolean } = {}): Promise<Registry> {
    const loadScenes = options.scenes ?? true;
    // Paths are relative to the game's project root.
    const [objects, behaviors, uis, components, allScenes, vehicles, buildings, furniture, worlds, interactions] = await Promise.all([
      loadAll(import.meta.glob('/src/game/objects/*/*.object.ts', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/objects/*/*.behavior.ts', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/objects/*/*.ui.ts', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/components/*/*.component.ts', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/scenes/*/index.json', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/vehicles/*.vehicle.json', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/buildings/*.building.json', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/buildings/*.furniture.json', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/worlds/*.world.json', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/interactions/*.interaction.ts', { import: 'default' })),
    ]);
    // Only URLs (strings) are imported, so loading them eagerly is cheap.
    const files: Record<string, unknown> = import.meta.glob(
      '/src/game/**/*.{glb,gltf,bin,png,jpg,jpeg,webp,ktx2,r16,mp3,ogg,wav,m4a}',
      { query: '?url', import: 'default', eager: true },
    );
    if (!isStringRecord(files)) throw new Error('Asset files must import as URLs.');
    const scenes = loadScenes ? allScenes : {};
    return Registry.fromModules({ objects, behaviors, uis, components, scenes, vehicles, buildings, furniture, worlds, interactions, files });
  }

  /** Builds a registry from already loaded modules (used by `load()`, tests and tools). */
  static fromModules(modules: GameModules): Registry {
    const objectClasses = classesByFolder(modules.objects, '.object.ts', GameObject, 'GameObject');
    const behaviorClasses = classesByFolder(modules.behaviors, '.behavior.ts', Behavior, 'Behavior');
    const uiClasses = classesByFolder(modules.uis, '.ui.ts', ObjectUI, 'ObjectUI');
    const componentClasses = classesByFolder(modules.components, '.component.ts', Component, 'Component');

    for (const folder of [...behaviorClasses.keys(), ...uiClasses.keys()]) {
      if (!objectClasses.has(folder)) {
        throw new Error(`objects/${folder}/ has no "${folder}.object.ts" file.`);
      }
    }

    const objects = new Map<string, ObjectType>();
    for (const [name, objectClass] of objectClasses) {
      objects.set(name, {
        name,
        objectClass,
        behaviorClass: behaviorClasses.get(name) ?? null,
        uiClass: uiClasses.get(name) ?? null,
        defaults: structuredClone(new objectClass().properties),
      });
    }

    const components = new Map<string, ComponentType>();
    for (const [name, componentClass] of componentClasses) {
      components.set(name, {
        name,
        componentClass,
        defaults: structuredClone(new componentClass().properties),
      });
    }

    const scenes = new Map<string, Scene>();
    for (const [path, raw] of Object.entries(modules.scenes)) {
      const { folder } = folderOf(path);
      scenes.set(folder, parseScene(raw, folder));
    }

    const vehicles = assetFiles(modules.vehicles, '.vehicle.json', parseVehicle);
    const buildings = assetFiles(modules.buildings, '.building.json', parseBuilding);
    const furniture = assetFiles(modules.furniture, '.furniture.json', parseFurniture);
    const worlds = assetFiles(modules.worlds, '.world.json', parseWorld);

    const interactions = new Map<string, InteractionClass>();
    for (const [path, value] of Object.entries(modules.interactions ?? {})) {
      const file = path.split('/').at(-1) ?? '';
      if (!file.endsWith('.interaction.ts')) throw new Error(`${path}: interaction scripts are named "<action>.interaction.ts".`);
      if (!isSubclass(value, Interaction)) throw new Error(`${path}: the default export must be a class that extends Interaction.`);
      interactions.set(file.slice(0, -'.interaction.ts'.length), value);
    }

    return new Registry(objects, components, scenes, vehicles, buildings, furniture, worlds, interactions, { ...modules.files });
  }

  /** All object types, sorted by name. */
  get objectTypes(): readonly ObjectType[] {
    return [...this.objects.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** All component types, sorted by name. */
  get componentTypes(): readonly ComponentType[] {
    return [...this.components.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** All scene names, sorted. */
  get sceneNames(): readonly string[] {
    return [...this.scenes.keys()].sort();
  }

  objectType(type: string | GameObjectClass): ObjectType {
    for (const entry of this.objects.values()) {
      if (entry.name === type || entry.objectClass === type) return entry;
    }
    throw new Error(
      `Unknown object type "${typeof type === 'string' ? type : type.name}". ` +
        `Available: ${[...this.objects.keys()].join(', ') || '(none)'}.`,
    );
  }

  componentType(type: string | ComponentClass): ComponentType {
    for (const entry of this.components.values()) {
      if (entry.name === type || entry.componentClass === type) return entry;
    }
    throw new Error(
      `Unknown component "${typeof type === 'string' ? type : type.name}". ` +
        `Available: ${[...this.components.keys()].join(', ') || '(none)'}.`,
    );
  }

  /** All vehicle names (`src/game/vehicles/<name>.vehicle.json`), sorted. */
  get vehicleNames(): readonly string[] {
    return [...this.vehicleFiles.keys()].sort();
  }

  /** A vehicle made with the vehicle editor. */
  vehicle(name: string): VehicleFile {
    const vehicle = this.vehicleFiles.get(name);
    if (vehicle === undefined) {
      throw new Error(
        `Unknown vehicle "${name}" (src/game/vehicles/${name}.vehicle.json). ` +
          `Available: ${this.vehicleNames.join(', ') || '(none)'}.`,
      );
    }
    return vehicle;
  }

  /** All building names (`src/game/buildings/<name>.building.json`), sorted. */
  get buildingNames(): readonly string[] {
    return [...this.buildingFiles.keys()].sort();
  }

  /** A building made with the building editor. */
  building(name: string): BuildingFile {
    const building = this.buildingFiles.get(name);
    if (building === undefined) {
      throw new Error(
        `Unknown building "${name}" (src/game/buildings/${name}.building.json). ` +
          `Available: ${this.buildingNames.join(', ') || '(none)'}.`,
      );
    }
    return building;
  }

  /** All world names (`src/game/worlds/<name>.world.json`), sorted. */
  get worldNames(): readonly string[] {
    return [...this.worldFiles.keys()].sort();
  }

  /** A world made with the world editor. */
  world(name: string): WorldFile {
    const world = this.worldFiles.get(name);
    if (world === undefined) {
      throw new Error(`Unknown world "${name}" (src/game/worlds/${name}.world.json). Available: ${this.worldNames.join(', ') || '(none)'}.`);
    }
    return world;
  }

  /** All furniture names (`src/game/buildings/<name>.furniture.json`), sorted. */
  get furnitureNames(): readonly string[] {
    return [...this.furnitureFiles.keys()].sort();
  }

  /** A catalog item of the building editor, or `undefined`. */
  furniture(name: string): FurnitureFile | undefined {
    return this.furnitureFiles.get(name);
  }

  scene(name: string): Scene {
    const scene = this.scenes.get(name);
    if (scene === undefined) {
      throw new Error(`Unknown scene "${name}". Available: ${this.sceneNames.join(', ') || '(none)'}.`);
    }
    return scene;
  }
}
