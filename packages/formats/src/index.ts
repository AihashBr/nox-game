import { z } from 'zod';
import { building, furniture } from './building';
import { character } from './character';
import { route } from './route';
import { scene } from './scene';
import { vehicle } from './vehicle';
import { world } from './world';

export * from './building';
export * from './character';
export * from './common';
export * from './interaction';
export * from './keyframes';
export * from './route';
export * from './scene';
export * from './vehicle';
export * from './world';

/** Every file format, by the name used for its JSON Schema (`schemas/<name>.schema.json`). */
export const formats = { scene, character, vehicle, building, furniture, world, route } as const;
export type FormatName = keyof typeof formats;

/** File name pattern of each format (used by editors, VS Code and the MCP server). */
export const formatFiles: Readonly<Record<FormatName, string>> = {
  scene: 'src/game/scenes/<name>/index.json',
  character: '*.character.json',
  vehicle: '*.vehicle.json',
  building: '*.building.json',
  furniture: '*.furniture.json',
  world: '*.world.json',
  route: '*.route.json',
};

/** One validation problem, with a readable path such as `objects[2].position`. */
export interface FormatIssue {
  path: string;
  message: string;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; issues: FormatIssue[] };

function formatPath(path: readonly PropertyKey[]): string {
  let result = '';
  for (const part of path) {
    if (typeof part === 'number') result += `[${part}]`;
    else result += result === '' ? String(part) : `.${String(part)}`;
  }
  return result === '' ? '(root)' : result;
}

/** Validates `data` against a format, filling in defaults. Never throws. */
export function parseFormat<N extends FormatName>(
  name: N,
  data: unknown,
): ParseResult<z.infer<(typeof formats)[N]>> {
  const result = formats[name].safeParse(data);
  if (result.success) return { ok: true, value: result.data as z.infer<(typeof formats)[N]> };
  return {
    ok: false,
    issues: result.error.issues.map((issue) => ({ path: formatPath(issue.path), message: issue.message })),
  };
}

/** Readable multi-line description of validation issues. */
export function describeIssues(issues: readonly FormatIssue[]): string {
  return issues.map((issue) => `- ${issue.path}: ${issue.message}`).join('\n');
}

/** JSON Schema (draft 2020-12) of a format, describing the file as written by people. */
export function jsonSchema(name: FormatName): Record<string, unknown> {
  return z.toJSONSchema(formats[name], { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
}
export * from './stringify';
export * from './compact';
