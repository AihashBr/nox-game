const MAX_INLINE = 100;

function isPrimitive(value: unknown): boolean {
  return value === null || typeof value !== 'object';
}

/** A value short enough to stay on one line: primitives, arrays of primitives, flat small objects. */
function inline(value: unknown): string | null {
  if (isPrimitive(value)) return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) {
    if (!value.every(isPrimitive)) return null;
    const text = `[${value.map((item) => JSON.stringify(item) ?? 'null').join(', ')}]`;
    return text.length <= MAX_INLINE ? text : null;
  }
  const parts: string[] = [];
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (item === undefined) continue;
    if (!isPrimitive(item) && !(Array.isArray(item) && item.every(isPrimitive))) return null;
    parts.push(`${JSON.stringify(key)}: ${inline(item) ?? 'null'}`);
  }
  const text = parts.length === 0 ? '{}' : `{ ${parts.join(', ')} }`;
  return text.length <= MAX_INLINE ? text : null;
}

function format(value: unknown, indent: string): string {
  const short = inline(value);
  if (short !== null && (isPrimitive(value) || Array.isArray(value) || indent !== '')) return short;

  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    return `[\n${value.map((item) => `${inner}${format(item, inner)}`).join(',\n')}\n${indent}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined);
  if (entries.length === 0) return '{}';
  const lines = entries.map(([key, item]) => `${inner}${JSON.stringify(key)}: ${format(item, inner)}`);
  return `{\n${lines.join(',\n')}\n${indent}}`;
}

/**
 * Pretty-prints JSON like a person would: one property per line, but short arrays and small
 * flat objects (e.g. `[0, 1, 0]`, `{ "type": "spin" }`) stay on one line. Ends with a newline.
 */
export function stringifyJson(value: unknown): string {
  return `${format(value, '')}\n`;
}
