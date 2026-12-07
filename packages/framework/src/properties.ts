/** A value that can be stored in `properties` and written in a scene JSON file. */
export type PropertyValue = string | number | boolean | number[];

/** Named values of an object or component, editable from the scene JSON file. */
export type Properties = Record<string, PropertyValue>;

/** Three numbers: `[x, y, z]`. */
export type Vector3Tuple = [number, number, number];

function describe(value: unknown): string {
  if (Array.isArray(value)) return 'number[]';
  return typeof value;
}

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'number');
}

function isSameKind(current: PropertyValue, value: unknown): value is PropertyValue {
  if (Array.isArray(current)) return isNumberArray(value);
  return typeof value === typeof current;
}

/**
 * Copies `overrides` into `target`, checking that every name exists in `target`
 * and that every value has the same type as the default value.
 *
 * @param owner Used in error messages, e.g. `Object "Player" (car)`.
 */
export function applyProperties(
  target: Properties,
  overrides: Readonly<Record<string, unknown>>,
  owner: string,
): void {
  for (const [name, value] of Object.entries(overrides)) {
    if (!Object.hasOwn(target, name)) {
      const known = Object.keys(target).join(', ') || '(none)';
      throw new Error(`${owner}: unknown property "${name}". Known properties: ${known}.`);
    }
    const current = target[name];
    if (current === undefined || !isSameKind(current, value)) {
      throw new Error(
        `${owner}: property "${name}" must be ${describe(current)}, but got ${describe(value)}.`,
      );
    }
    target[name] = Array.isArray(value) ? [...value] : value;
  }
}
