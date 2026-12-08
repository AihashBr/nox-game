/**
 * Small edits of a JSON document by path, so a tool can change one value of a large file without
 * reading and writing all of it.
 *
 * Paths are dot separated keys and `[...]` selectors:
 *
 * - `water.level`, `wheels[0].radius`, `terrain.layers[-1]` (negative indexes count from the end);
 * - `objects[name=Player].position`, `floors[0].walls[id=w3].openings`: the array item whose
 *   field has that value (`[key=value]`).
 */

export type EditOp = 'set' | 'merge' | 'add' | 'remove';

export interface Edit {
  op: EditOp;
  path: string;
  value?: unknown;
  /** For `add`: where in the array (default: the end). */
  index?: number;
}

type Step = { kind: 'key'; key: string } | { kind: 'index'; index: number } | { kind: 'match'; field: string; value: string };

export function parsePath(path: string): Step[] {
  const steps: Step[] = [];
  const pattern = /([^.[\]]+)|\[([^\]]*)\]/g;
  let match: RegExpExecArray | null;
  let last = 0;
  while ((match = pattern.exec(path)) !== null) {
    const between = path.slice(last, match.index);
    if (between !== '' && between !== '.') throw new Error(`Bad path "${path}" near "${between}".`);
    last = pattern.lastIndex;
    const [, key, selector] = match;
    if (key !== undefined) steps.push({ kind: 'key', key });
    else if (selector !== undefined) {
      const equals = selector.indexOf('=');
      if (equals >= 0) steps.push({ kind: 'match', field: selector.slice(0, equals).trim(), value: selector.slice(equals + 1).trim().replace(/^["']|["']$/g, '') });
      else if (/^-?\d+$/.test(selector.trim())) steps.push({ kind: 'index', index: Number(selector) });
      else steps.push({ kind: 'key', key: selector.replace(/^["']|["']$/g, '') });
    }
  }
  if (path.slice(last) !== '') throw new Error(`Bad path "${path}".`);
  return steps;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function describeStep(step: Step): string {
  return step.kind === 'key' ? step.key : step.kind === 'index' ? `[${step.index}]` : `[${step.field}=${step.value}]`;
}

/** Index of the array item a step selects, or -1. */
function indexIn(array: unknown[], step: Step): number {
  if (step.kind === 'index') {
    const index = step.index < 0 ? array.length + step.index : step.index;
    return index >= 0 && index < array.length ? index : -1;
  }
  if (step.kind === 'match') return array.findIndex((item) => isObject(item) && String(item[step.field]) === step.value);
  return -1;
}

function hint(container: unknown, step: Step): string {
  if (Array.isArray(container)) {
    if (step.kind === 'match') {
      const values = container.filter(isObject).map((item) => item[step.field]).filter((value) => value !== undefined);
      return values.length > 0 ? ` Values of "${step.field}": ${values.slice(0, 30).map(String).join(', ')}.` : ` The items have no "${step.field}".`;
    }
    return ` The array has ${container.length} items.`;
  }
  if (isObject(container)) return ` Keys: ${Object.keys(container).join(', ') || '(none)'}.`;
  return '';
}

/** The value at a path, or throws with what is there instead. */
export function getAt(document: unknown, path: string): unknown {
  return walk(document, parsePath(path), false);
}

function deepMerge(target: unknown, patch: unknown): unknown {
  if (!isObject(target) || !isObject(patch)) return structuredClone(patch);
  const result: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(patch)) result[key] = value === null ? undefined : deepMerge(result[key], value);
  for (const key of Object.keys(result)) if (result[key] === undefined) delete result[key];
  return result;
}

function short(value: unknown): string {
  const text = JSON.stringify(value) ?? 'undefined';
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}

/**
 * Applies edits in order to a copy of the document. Returns the new document and one line per
 * edit. `set` writes a value (creating missing object keys); `merge` deep-merges an object into the
 * one at the path (null removes a key); `add` inserts into an array (created if missing); `remove`
 * deletes a key or an array item.
 */
export function applyEdits(document: unknown, edits: readonly Edit[]): { document: unknown; changes: string[] } {
  const root: unknown = structuredClone(document);
  const changes: string[] = [];
  for (const edit of edits) {
    const steps = parsePath(edit.path);
    const last = steps.at(-1);
    if (last === undefined) throw new Error('Empty path: edit a key of the document.');
    const parent = walk(root, steps.slice(0, -1), edit.op !== 'remove');
    const read = (): unknown => {
      if (Array.isArray(parent) && last.kind !== 'key') return parent[indexIn(parent, last)];
      if (isObject(parent) && last.kind === 'key') return parent[last.key];
      return undefined;
    };
    const write = (value: unknown): void => {
      if (Array.isArray(parent) && last.kind !== 'key') {
        const index = indexIn(parent, last);
        if (index < 0) throw new Error(`Nothing at "${edit.path}".${hint(parent, last)}`);
        parent[index] = value;
      } else if (isObject(parent) && last.kind === 'key') parent[last.key] = value;
      else throw new Error(`Cannot write "${edit.path}": the parent is ${Array.isArray(parent) ? 'an array (use [index] or [key=value])' : typeof parent}.`);
    };
    const before = read();
    switch (edit.op) {
      case 'set':
        write(structuredClone(edit.value));
        changes.push(`set ${edit.path}: ${before === undefined ? '(new)' : short(before)} → ${short(edit.value)}`);
        break;
      case 'merge':
        if (before !== undefined && !isObject(before)) throw new Error(`"${edit.path}" is not an object; use set.`);
        write(deepMerge(before ?? {}, edit.value));
        changes.push(`merged into ${edit.path}: ${short(edit.value)}`);
        break;
      case 'add': {
        let array = before;
        if (array === undefined) {
          array = [];
          write(array);
        }
        if (!Array.isArray(array)) throw new Error(`"${edit.path}" is not an array.`);
        const at = edit.index === undefined ? array.length : edit.index < 0 ? Math.max(array.length + edit.index + 1, 0) : Math.min(edit.index, array.length);
        array.splice(at, 0, structuredClone(edit.value));
        changes.push(`added to ${edit.path}[${at}]: ${short(edit.value)}`);
        break;
      }
      case 'remove':
        if (before === undefined) throw new Error(`Nothing to remove at "${edit.path}".${hint(parent, last)}`);
        if (Array.isArray(parent) && last.kind !== 'key') parent.splice(indexIn(parent, last), 1);
        else if (isObject(parent) && last.kind === 'key') delete parent[last.key];
        changes.push(`removed ${edit.path}`);
        break;
    }
  }
  return { document: root, changes };
}

/** Walks a path, creating empty objects for missing keys when `create` is set. */
function walk(root: unknown, steps: Step[], create: boolean): unknown {
  let current = root;
  let walked = '';
  for (const step of steps) {
    let next: unknown;
    if (Array.isArray(current) && step.kind !== 'key') next = current[indexIn(current, step)];
    else if (isObject(current) && step.kind === 'key') {
      next = current[step.key];
      if (next === undefined && create) {
        next = {};
        current[step.key] = next;
      }
    }
    if (next === undefined) throw new Error(`Nothing at "${walked}${walked === '' || step.kind !== 'key' ? '' : '.'}${describeStep(step)}".${hint(current, step)}`);
    walked += `${walked === '' || step.kind !== 'key' ? '' : '.'}${describeStep(step)}`;
    current = next;
  }
  return current;
}
