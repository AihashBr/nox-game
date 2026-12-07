import { describeIssues, parseFormat, type Scene } from '@nox/formats';
import { Behavior, type BehaviorClass } from './behavior';
import { Component, type ComponentClass } from './component';
import { GameObject, type GameObjectClass } from './game-object';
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
  ) {}

  /**
   * Discovers the game files in `src/game/` by naming convention (Vite only).
   * With `scenes: false`, scene files are not loaded (tools that read them on their own).
   */
  static async load(options: { scenes?: boolean } = {}): Promise<Registry> {
    const loadScenes = options.scenes ?? true;
    // Paths are relative to the game's project root.
    const [objects, behaviors, uis, components, allScenes] = await Promise.all([
      loadAll(import.meta.glob('/src/game/objects/*/*.object.ts', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/objects/*/*.behavior.ts', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/objects/*/*.ui.ts', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/components/*/*.component.ts', { import: 'default' })),
      loadAll(import.meta.glob('/src/game/scenes/*/index.json', { import: 'default' })),
    ]);
    const scenes = loadScenes ? allScenes : {};
    return Registry.fromModules({ objects, behaviors, uis, components, scenes });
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

    return new Registry(objects, components, scenes);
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

  scene(name: string): Scene {
    const scene = this.scenes.get(name);
    if (scene === undefined) {
      throw new Error(`Unknown scene "${name}". Available: ${this.sceneNames.join(', ') || '(none)'}.`);
    }
    return scene;
  }
}
