import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tsImport } from 'tsx/esm/api';
import {
  compactScene,
  describeIssues,
  parseFormat,
  stringifyJson,
  type FormatIssue,
  type PropertyValue,
  type Scene,
  type SceneObject,
} from '@nox/formats';
import { assertName, gameLayout, projectPaths, type ProjectPaths } from './paths';
import { behaviorFile, componentFile, objectFile, uiFile } from './templates';

export interface ObjectTypeInfo {
  type: string;
  files: { object: string; behavior: string | null; ui: string | null };
  properties: Record<string, PropertyValue>;
}

export interface ComponentTypeInfo {
  type: string;
  file: string;
  properties: Record<string, PropertyValue>;
}

export interface GameDescription {
  name: string;
  path: string;
  objects: ObjectTypeInfo[];
  components: ComponentTypeInfo[];
  scenes: string[];
  /** Files that could not be loaded (syntax errors, missing default export...). */
  errors: string[];
}

function folders(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function isPropertyValue(value: unknown): value is PropertyValue {
  return (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    (Array.isArray(value) && value.every((item) => typeof item === 'number'))
  );
}

/** Reads the default `properties` of a class file by importing it and creating an instance. */
async function readDefaults(file: string): Promise<Record<string, PropertyValue>> {
  const module: unknown = await tsImport(pathToFileURL(file).href, import.meta.url);
  const exported = typeof module === 'object' && module !== null && 'default' in module ? module.default : undefined;
  if (typeof exported !== 'function') throw new Error('the file has no default-exported class');
  const instance: unknown = Reflect.construct(exported, []);
  const properties =
    typeof instance === 'object' && instance !== null && 'properties' in instance ? instance.properties : undefined;
  if (typeof properties !== 'object' || properties === null) return {};
  const result: Record<string, PropertyValue> = {};
  for (const [key, value] of Object.entries(properties)) if (isPropertyValue(value)) result[key] = value;
  return result;
}

/** Operations on the games of the repository (used by the `nox` CLI and the MCP server). */
export class Project {
  readonly paths: ProjectPaths;

  constructor(root?: string) {
    this.paths = projectPaths(root);
  }

  relative(path: string): string {
    return relative(this.paths.root, path);
  }

  listGames(): string[] {
    return folders(this.paths.games).filter((name) => existsSync(join(this.paths.games, name, 'package.json')));
  }

  gameDir(game: string): string {
    assertName('game', game);
    const dir = join(this.paths.games, game);
    if (!existsSync(join(dir, 'package.json'))) {
      throw new Error(`Unknown game "${game}". Games: ${this.listGames().join(', ') || '(none)'}.`);
    }
    return dir;
  }

  /** Object types, components (with their default properties) and scenes of a game. */
  async describe(game: string): Promise<GameDescription> {
    const dir = this.gameDir(game);
    const layout = gameLayout(dir);
    const errors: string[] = [];

    const objects: ObjectTypeInfo[] = [];
    for (const type of folders(layout.objects)) {
      const file = (suffix: string): string => join(layout.objects, type, `${type}${suffix}`);
      const objectPath = file('.object.ts');
      if (!existsSync(objectPath)) {
        errors.push(`${this.relative(join(layout.objects, type))}: missing ${type}.object.ts`);
        continue;
      }
      try {
        objects.push({
          type,
          files: {
            object: this.relative(objectPath),
            behavior: existsSync(file('.behavior.ts')) ? this.relative(file('.behavior.ts')) : null,
            ui: existsSync(file('.ui.ts')) ? this.relative(file('.ui.ts')) : null,
          },
          properties: await readDefaults(objectPath),
        });
      } catch (error: unknown) {
        errors.push(`${this.relative(objectPath)}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const components: ComponentTypeInfo[] = [];
    for (const type of folders(layout.components)) {
      const path = join(layout.components, type, `${type}.component.ts`);
      if (!existsSync(path)) {
        errors.push(`${this.relative(join(layout.components, type))}: missing ${type}.component.ts`);
        continue;
      }
      try {
        components.push({ type, file: this.relative(path), properties: await readDefaults(path) });
      } catch (error: unknown) {
        errors.push(`${this.relative(path)}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    return {
      name: game,
      path: this.relative(dir),
      objects,
      components,
      scenes: folders(layout.scenes).filter((name) => existsSync(join(layout.scenes, name, 'index.json'))),
      errors,
    };
  }

  scenePath(game: string, scene: string): string {
    assertName('scene', scene);
    return join(gameLayout(this.gameDir(game)).scenes, scene, 'index.json');
  }

  readSceneText(game: string, scene: string): string {
    const path = this.scenePath(game, scene);
    if (!existsSync(path)) throw new Error(`Scene "${scene}" does not exist in game "${game}".`);
    return readFileSync(path, 'utf8');
  }

  /**
   * Validates a scene: the file format first, then every type, component and property
   * against the game's code. Returns all problems found (empty = valid).
   */
  async checkScene(game: string, data: unknown, description?: GameDescription): Promise<FormatIssue[]> {
    const parsed = parseFormat('scene', data);
    if (!parsed.ok) return parsed.issues;
    const info = description ?? (await this.describe(game));
    return checkSceneAgainst(parsed.value, info);
  }

  /** Validates and writes a scene (creating it if needed). Throws with every problem found. */
  async writeScene(game: string, scene: string, data: unknown): Promise<string> {
    const issues = await this.checkScene(game, data);
    if (issues.length > 0) throw new Error(`The scene was not saved:\n${describeIssues(issues)}`);
    const parsed = parseFormat('scene', data);
    if (!parsed.ok) throw new Error(describeIssues(parsed.issues));
    const path = this.scenePath(game, scene);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, stringifyJson(compactScene(parsed.value)));
    return this.relative(path);
  }

  /** Checks every scene of a game (or of every game). */
  async check(game?: string): Promise<{ file: string; issues: FormatIssue[] }[]> {
    const results: { file: string; issues: FormatIssue[] }[] = [];
    for (const name of game === undefined ? this.listGames() : [game]) {
      const description = await this.describe(name);
      for (const error of description.errors) results.push({ file: name, issues: [{ path: '(code)', message: error }] });
      for (const scene of description.scenes) {
        const path = this.scenePath(name, scene);
        let data: unknown;
        try {
          data = JSON.parse(readFileSync(path, 'utf8'));
        } catch {
          results.push({ file: this.relative(path), issues: [{ path: '(root)', message: 'invalid JSON' }] });
          continue;
        }
        results.push({ file: this.relative(path), issues: await this.checkScene(name, data, description) });
      }
    }
    return results;
  }

  createGame(name: string, options: { install?: boolean } = {}): string {
    assertName('game', name);
    const dir = join(this.paths.games, name);
    if (existsSync(dir)) throw new Error(`games/${name} already exists.`);
    cpSync(this.paths.template, dir, {
      recursive: true,
      filter: (source) => !['node_modules', 'dist'].includes(basename(source)),
    });

    const packageFile = join(dir, 'package.json');
    const pkg = JSON.parse(readFileSync(packageFile, 'utf8')) as Record<string, unknown>;
    pkg['name'] = `@nox/game-${name}`;
    pkg['description'] = `${name} — a game made with the Nox framework.`;
    writeFileSync(packageFile, `${JSON.stringify(pkg, null, 2)}\n`);

    const readme = join(dir, 'README.md');
    if (existsSync(readme)) writeFileSync(readme, readFileSync(readme, 'utf8').replace(/^# .*$/m, `# ${name}`));

    if (options.install ?? true) {
      // Links the new workspace (framework, editor) into node_modules.
      spawnSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: this.paths.root, stdio: 'inherit' });
    }
    return this.relative(dir);
  }

  createObject(
    game: string,
    name: string,
    options: { behavior?: boolean; ui?: boolean; description?: string; properties?: Record<string, PropertyValue> } = {},
  ): string[] {
    assertName('object', name);
    const dir = join(gameLayout(this.gameDir(game)).objects, name);
    if (existsSync(dir)) throw new Error(`Object type "${name}" already exists in ${this.relative(dir)}.`);
    mkdirSync(dir, { recursive: true });
    const written: string[] = [];
    const write = (file: string, content: string): void => {
      writeFileSync(join(dir, file), content);
      written.push(this.relative(join(dir, file)));
    };
    write(
      `${name}.object.ts`,
      objectFile(name, {
        description: options.description ?? `A ${name.replaceAll('-', ' ')}.`,
        properties: options.properties ?? { color: '#9aa5b1' },
      }),
    );
    if (options.behavior ?? true) write(`${name}.behavior.ts`, behaviorFile(name));
    if (options.ui ?? false) write(`${name}.ui.ts`, uiFile(name));
    return written;
  }

  createComponent(
    game: string,
    name: string,
    options: { description?: string; properties?: Record<string, PropertyValue> } = {},
  ): string {
    assertName('component', name);
    const dir = join(gameLayout(this.gameDir(game)).components, name);
    if (existsSync(dir)) throw new Error(`Component "${name}" already exists in ${this.relative(dir)}.`);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${name}.component.ts`);
    writeFileSync(
      file,
      componentFile(name, {
        description: options.description ?? `${name.replaceAll('-', ' ')} component.`,
        properties: options.properties ?? {},
      }),
    );
    return this.relative(file);
  }

  async createScene(game: string, name: string): Promise<string> {
    if (existsSync(this.scenePath(game, name))) throw new Error(`Scene "${name}" already exists.`);
    return this.writeScene(game, name, { background: '#87ceeb', objects: [] });
  }
}

function sameKind(expected: PropertyValue, value: PropertyValue): boolean {
  return Array.isArray(expected) ? Array.isArray(value) : typeof expected === typeof value && !Array.isArray(value);
}

function kindName(value: PropertyValue): string {
  return Array.isArray(value) ? 'number[]' : typeof value;
}

function checkProperties(
  defaults: Readonly<Record<string, PropertyValue>>,
  values: Readonly<Record<string, PropertyValue>>,
  path: string,
  owner: string,
  issues: FormatIssue[],
): void {
  for (const [name, value] of Object.entries(values)) {
    const expected = defaults[name];
    if (expected === undefined) {
      const known = Object.keys(defaults).join(', ') || '(none)';
      issues.push({ path: `${path}.${name}`, message: `${owner} has no property "${name}". Known: ${known}.` });
    } else if (!sameKind(expected, value)) {
      issues.push({ path: `${path}.${name}`, message: `must be ${kindName(expected)}, got ${kindName(value)}` });
    }
  }
}

/** Checks a parsed scene against a game's object types and components. */
export function checkSceneAgainst(scene: Scene, game: GameDescription): FormatIssue[] {
  const issues: FormatIssue[] = [];
  const objectTypes = new Map(game.objects.map((item) => [item.type, item]));
  const componentTypes = new Map(game.components.map((item) => [item.type, item]));

  const visit = (object: SceneObject, path: string): void => {
    const type = objectTypes.get(object.type);
    if (type === undefined) {
      issues.push({
        path: `${path}.type`,
        message: `unknown object type "${object.type}". Available: ${[...objectTypes.keys()].join(', ') || '(none)'}.`,
      });
    } else {
      checkProperties(type.properties, object.properties, `${path}.properties`, `Object type "${object.type}"`, issues);
    }
    object.components.forEach((component, index) => {
      const componentPath = `${path}.components[${index}]`;
      const componentType = componentTypes.get(component.type);
      if (componentType === undefined) {
        issues.push({
          path: `${componentPath}.type`,
          message: `unknown component "${component.type}". Available: ${[...componentTypes.keys()].join(', ') || '(none)'}.`,
        });
      } else {
        checkProperties(
          componentType.properties,
          component.properties,
          `${componentPath}.properties`,
          `Component "${component.type}"`,
          issues,
        );
      }
    });
    object.children.forEach((child, index) => visit(child, `${path}.children[${index}]`));
  };

  scene.objects.forEach((object, index) => visit(object, `objects[${index}]`));
  return issues;
}
