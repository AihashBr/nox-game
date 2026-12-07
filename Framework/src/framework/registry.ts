import { Behavior, type BehaviorClass } from './behavior';
import { Component, type ComponentClass } from './component';
import { GameObject, type GameObjectClass } from './game-object';
import { ObjectUI, type ObjectUIClass } from './object-ui';
import { parseScene, type SceneData } from './scene-data';

/** Everything the framework knows about one object type (one folder in `objects/`). */
export interface ObjectType {
  readonly name: string;
  readonly objectClass: GameObjectClass;
  readonly behaviorClass: BehaviorClass | null;
  readonly uiClass: ObjectUIClass | null;
}

export interface ComponentType {
  readonly name: string;
  readonly componentClass: ComponentClass;
}

type Loaders = Record<string, () => Promise<unknown>>;
type AbstractClass<T> = abstract new () => T;

// Files are discovered by naming convention. Paths are relative to the project root.
const objectFiles: Loaders = import.meta.glob('/src/game/objects/*/*.object.ts', { import: 'default' });
const behaviorFiles: Loaders = import.meta.glob('/src/game/objects/*/*.behavior.ts', { import: 'default' });
const uiFiles: Loaders = import.meta.glob('/src/game/objects/*/*.ui.ts', { import: 'default' });
const componentFiles: Loaders = import.meta.glob('/src/game/components/*/*.component.ts', {
  import: 'default',
});
const sceneFiles: Loaders = import.meta.glob('/src/game/scenes/*/index.json', { import: 'default' });

function isSubclass<T>(value: unknown, base: AbstractClass<T>): value is new () => T {
  return typeof value === 'function' && (value as { prototype?: unknown }).prototype instanceof base;
}

/**
 * Loads every file matching `pattern` and returns its default export by folder name.
 * `suffix` is the expected file name ending, e.g. ".object.ts".
 */
async function loadByFolder<T>(
  files: Loaders,
  suffix: string,
  base: AbstractClass<T>,
  baseName: string,
): Promise<Map<string, new () => T>> {
  const result = new Map<string, new () => T>();
  await Promise.all(
    Object.entries(files).map(async ([path, load]) => {
      const parts = path.split('/');
      const folder = parts.at(-2) ?? '';
      const file = parts.at(-1) ?? '';
      if (file !== `${folder}${suffix}`) {
        throw new Error(`${path}: the file must be named "${folder}${suffix}" (same name as its folder).`);
      }
      const value = await load();
      if (!isSubclass(value, base)) {
        throw new Error(`${path}: the default export must be a class that extends ${baseName}.`);
      }
      result.set(folder, value);
    }),
  );
  return result;
}

/** Index of every object type, component and scene found in `src/game/`. */
export class Registry {
  private constructor(
    private readonly objects: ReadonlyMap<string, ObjectType>,
    private readonly components: ReadonlyMap<string, ComponentType>,
    private readonly scenes: ReadonlyMap<string, SceneData>,
  ) {}

  static async load(): Promise<Registry> {
    const [objectClasses, behaviorClasses, uiClasses, componentClasses] = await Promise.all([
      loadByFolder(objectFiles, '.object.ts', GameObject, 'GameObject'),
      loadByFolder(behaviorFiles, '.behavior.ts', Behavior, 'Behavior'),
      loadByFolder(uiFiles, '.ui.ts', ObjectUI, 'ObjectUI'),
      loadByFolder(componentFiles, '.component.ts', Component, 'Component'),
    ]);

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
      });
    }

    const components = new Map<string, ComponentType>();
    for (const [name, componentClass] of componentClasses) {
      components.set(name, { name, componentClass });
    }

    const scenes = new Map<string, SceneData>();
    await Promise.all(
      Object.entries(sceneFiles).map(async ([path, load]) => {
        const name = path.split('/').at(-2) ?? '';
        scenes.set(name, parseScene(await load(), name));
      }),
    );

    return new Registry(objects, components, scenes);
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

  scene(name: string): SceneData {
    const scene = this.scenes.get(name);
    if (scene === undefined) {
      throw new Error(
        `Unknown scene "${name}". Available: ${[...this.scenes.keys()].join(', ') || '(none)'}.`,
      );
    }
    return scene;
  }
}
