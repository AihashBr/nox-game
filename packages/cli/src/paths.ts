import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** kebab-case names used for games, objects, components and scenes. */
export const NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function assertName(kind: string, name: string): void {
  if (!NAME_PATTERN.test(name)) {
    throw new Error(`Invalid ${kind} name "${name}": use lowercase letters, digits and dashes, e.g. "fire-truck".`);
  }
}

/** `fire-truck` → `FireTruck`. */
export function pascalCase(name: string): string {
  return name
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

function isRepoRoot(dir: string): boolean {
  const file = join(dir, 'package.json');
  if (!existsSync(file)) return false;
  const json: unknown = JSON.parse(readFileSync(file, 'utf8'));
  return typeof json === 'object' && json !== null && 'workspaces' in json;
}

/** The monorepo root: the closest folder with a package.json that declares workspaces. */
export function findRepoRoot(start: string = dirname(fileURLToPath(import.meta.url))): string {
  let dir = resolve(start);
  for (;;) {
    if (isRepoRoot(dir)) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error('Could not find the nox-game repository root.');
    dir = parent;
  }
}

export interface ProjectPaths {
  root: string;
  games: string;
  template: string;
}

export function projectPaths(root: string = findRepoRoot()): ProjectPaths {
  return { root, games: join(root, 'games'), template: join(root, 'templates', 'game') };
}

/** Folder layout inside one game. */
export function gameLayout(gameDir: string): {
  objects: string;
  components: string;
  scenes: string;
} {
  const game = join(gameDir, 'src', 'game');
  return { objects: join(game, 'objects'), components: join(game, 'components'), scenes: join(game, 'scenes') };
}
