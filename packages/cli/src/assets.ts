import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { compactScene, describeIssues, formatFiles, parseFormat, stringifyJson, type FormatName } from '@nox/formats';
import { applyEdits, getAt, type Edit } from './edit';
import { readGltfJson } from './gltf';
import { assertName } from './paths';
import type { Project } from './project';

/** Folder in `src/game/` of each editor file format. */
export const FORMAT_FOLDERS: Readonly<Record<Exclude<FormatName, 'scene'>, string>> = {
  vehicle: 'vehicles',
  character: 'characters',
  building: 'buildings',
  furniture: 'buildings',
  world: 'worlds',
  route: 'routes',
};

const formatNames = Object.keys(formatFiles) as FormatName[];

/** `src/game/` of a game. */
export function gameSource(project: Project, game: string): string {
  return join(project.gameDir(game), 'src', 'game');
}

/**
 * A file of a game from a path relative to its `src/game/` (`vehicles/demo-car.vehicle.json`), or
 * to the repository root. It must be inside `src/game/`.
 */
export function gameFile(project: Project, game: string, file: string): string {
  const source = gameSource(project, game);
  const inGame = resolve(source, file);
  const fromRoot = resolve(project.paths.root, file);
  const path = existsSync(inGame) || !existsSync(fromRoot) ? inGame : fromRoot;
  const inside = relative(source, path);
  if (inside.startsWith('..') || isAbsolute(inside)) throw new Error(`"${file}" is outside src/game/ of ${game}.`);
  return path;
}

/** The format of a file from its name (`index.json` of a scene folder is a scene). */
export function formatOf(file: string): FormatName | undefined {
  if (basename(file) === 'index.json') return 'scene';
  return formatNames.find((format) => file.endsWith(`.${format}.json`));
}

/** Path of an editor file: `src/game/<folder>/<name>.<format>.json`. */
export function assetFile(project: Project, game: string, format: Exclude<FormatName, 'scene'>, name: string): string {
  assertName(format, name);
  return join(gameSource(project, game), FORMAT_FOLDERS[format], `${name}.${format}.json`);
}

/**
 * Validates and writes an editor file (scenes are also checked against the game's code). Throws
 * with every problem; nothing is written then.
 */
export async function writeAsset(project: Project, game: string, file: string, value: unknown): Promise<string> {
  const format = formatOf(file);
  if (format === undefined) throw new Error(`Unknown file type: ${basename(file)}. Expected index.json or *.<format>.json.`);
  const parsed = parseFormat(format, value);
  if (!parsed.ok) throw new Error(`Not saved, invalid ${format}:\n${describeIssues(parsed.issues)}`);
  let text: string;
  if (format === 'scene') {
    const issues = await project.checkScene(game, value);
    if (issues.length > 0) throw new Error(`Not saved:\n${describeIssues(issues)}`);
    const scene = parseFormat('scene', value);
    if (!scene.ok) throw new Error(describeIssues(scene.issues));
    text = stringifyJson(compactScene(scene.value));
  } else {
    text = stringifyJson(parsed.value);
  }
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
  return project.relative(file);
}

function readJson(file: string): unknown {
  if (!existsSync(file)) throw new Error(`${file} does not exist.`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Reads an editor file, or only the part at `path` (e.g. `wheels[0]`, `objects[name=Player]`). */
export function readAsset(project: Project, game: string, file: string, path?: string): string {
  const document = readJson(gameFile(project, game, file));
  return stringifyJson(path === undefined || path === '' ? document : getAt(document, path));
}

/** Applies edits to an editor file, validates it and writes it. Returns one line per change. */
export async function editAsset(project: Project, game: string, file: string, edits: readonly Edit[]): Promise<string> {
  const path = gameFile(project, game, file);
  const { document, changes } = applyEdits(readJson(path), edits);
  const written = await writeAsset(project, game, path, document);
  return `${written}\n${changes.join('\n')}`;
}

/**
 * Copies a file into a folder of the game unless it is already there, and returns its path
 * relative to that folder (how editor files refer to their models and textures). `source` is
 * relative to the folder, to `src/game/` or to the repository root, or absolute.
 */
export function importFile(project: Project, game: string, folder: string, source: string): string {
  const target = join(gameSource(project, game), folder);
  const candidates = [resolve(target, source), resolve(gameSource(project, game), source), resolve(project.paths.root, source), resolve(source)];
  const found = candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  if (found === undefined) throw new Error(`File not found: ${source}.`);
  const inside = relative(target, found);
  if (!inside.startsWith('..') && !isAbsolute(inside)) return inside.split('\\').join('/');
  mkdirSync(target, { recursive: true });
  const copy = join(target, basename(found));
  if (existsSync(copy) && readFileSync(copy).equals(readFileSync(found)) === false) {
    throw new Error(`${project.relative(copy)} exists and differs from ${source}. Rename one of them.`);
  }
  copyFileSync(found, copy);
  // A .gltf brings its buffers and textures (same folder, relative URIs).
  if (extname(found).toLowerCase() === '.gltf') {
    const json = readGltfJson(found) as { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
    for (const item of [...(json.buffers ?? []), ...(json.images ?? [])]) {
      if (item.uri === undefined || item.uri.startsWith('data:')) continue;
      const from = resolve(join(found, '..'), decodeURIComponent(item.uri));
      const to = resolve(target, decodeURIComponent(item.uri));
      if (existsSync(from) && !existsSync(to)) {
        mkdirSync(join(to, '..'), { recursive: true });
        copyFileSync(from, to);
      }
    }
  }
  return basename(found);
}

const MODEL = /\.(glb|gltf)$/i;
const IMAGE = /\.(png|jpe?g|webp|ktx2)$/i;
const SOUND = /\.(mp3|ogg|wav|m4a)$/i;
const MAP_WORD = /[-_ .](basecolor|base_color|albedo|diffuse|diff|color|col|normal|normals|nor|nrm|nor_gl|nor_dx|gl|dx|roughness|rough|rgh|metalness|metallic|metal|ao|ambientocclusion|occlusion|orm|arm|height|disp|displacement|bump|emissive|emission)$/i;

/** Texture files grouped by set: `brick (4)` for brick.png, brick-normal.png… */
function textureSets(files: readonly string[]): string[] {
  const sets = new Map<string, number>();
  for (const file of files) {
    let base = file.replace(IMAGE, '');
    for (let i = 0; i < 3 && MAP_WORD.test(base); i++) base = base.replace(MAP_WORD, '');
    sets.set(base, (sets.get(base) ?? 0) + 1);
  }
  return [...sets].map(([base, count]) => (count > 1 ? `${base} (${count} maps)` : base));
}

function listFiles(dir: string, prefix = ''): string[] {
  if (!existsSync(dir)) return [];
  const result: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) result.push(...listFiles(join(dir, entry.name), `${prefix}${entry.name}/`));
    else result.push(`${prefix}${entry.name}`);
  }
  return result.sort();
}

/**
 * What a game's `src/game/` holds, folder by folder, in a few lines: editor files by format,
 * models (animation-only files marked), texture sets, sounds and other files.
 */
export function listAssets(project: Project, game: string): string {
  const source = gameSource(project, game);
  const lines = [`${project.relative(source)}/`];
  const subfolders = readdirSync(source, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  for (const folder of subfolders) {
    const dir = join(source, folder);
    if (['objects', 'components', 'scenes'].includes(folder)) {
      const names = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
      lines.push(`${folder}/: ${names.join(', ') || '(empty)'}`);
      continue;
    }
    const files = listFiles(dir);
    const parts: string[] = [];
    for (const format of formatNames) {
      const suffix = `.${format}.json`;
      const named = files.filter((file) => file.endsWith(suffix)).map((file) => file.slice(0, -suffix.length));
      if (named.length > 0) parts.push(`${format} (${named.length}): ${named.join(', ')}`);
    }
    const models = files.filter((file) => MODEL.test(file));
    if (models.length > 0) {
      const described = models.map((file) => {
        try {
          const json = readGltfJson(join(dir, file)) as { meshes?: unknown[]; animations?: unknown[] };
          return (json.meshes?.length ?? 0) === 0 && (json.animations?.length ?? 0) > 0 ? `${file} [animation]` : file;
        } catch {
          return `${file} [unreadable]`;
        }
      });
      parts.push(`models (${models.length}): ${described.join(', ')}`);
    }
    const images = files.filter((file) => IMAGE.test(file));
    if (images.length > 0) parts.push(`textures: ${textureSets(images).join(', ')}`);
    const sounds = files.filter((file) => SOUND.test(file));
    if (sounds.length > 0) parts.push(`sounds: ${sounds.join(', ')}`);
    const known = new Set([...models, ...images, ...sounds]);
    const other = files.filter((file) => !known.has(file) && !formatNames.some((format) => file.endsWith(`.${format}.json`)));
    if (other.length > 0) parts.push(`other: ${other.slice(0, 20).join(', ')}${other.length > 20 ? ', …' : ''}`);
    lines.push(`${folder}/:${parts.length === 0 ? ' (empty)' : `\n  ${parts.join('\n  ')}`}`);
  }
  return lines.join('\n');
}
