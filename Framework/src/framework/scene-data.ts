import type { Vector3Tuple } from './properties';

/** A component entry in a scene file. */
export interface ComponentData {
  type: string;
  properties: Record<string, unknown>;
}

/** An object entry in a scene file. Transform values not given keep what `render()` set. */
export interface ObjectData {
  type: string;
  name: string;
  position?: Vector3Tuple;
  /** Rotation in degrees. */
  rotation?: Vector3Tuple;
  scale?: Vector3Tuple;
  properties: Record<string, unknown>;
  components: ComponentData[];
  children: ObjectData[];
}

export interface CameraData {
  position: Vector3Tuple;
  lookAt: Vector3Tuple;
  /** Vertical field of view, in degrees. */
  fov: number;
}

/** Contents of `scenes/<name>/index.json`. */
export interface SceneData {
  /** CSS color. */
  background: string;
  camera: CameraData;
  objects: ObjectData[];
}

class SceneFormatError extends Error {
  constructor(scene: string, path: string, message: string) {
    super(`Scene "${scene}", ${path}: ${message}`);
    this.name = 'SceneFormatError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validates the JSON of a scene file and fills in defaults. */
export function parseScene(raw: unknown, scene: string): SceneData {
  const fail = (path: string, message: string): never => {
    throw new SceneFormatError(scene, path, message);
  };

  const record = (value: unknown, path: string): Record<string, unknown> =>
    isRecord(value) ? value : fail(path, 'must be an object');

  const string = (value: unknown, path: string, fallback?: string): string => {
    if (value === undefined && fallback !== undefined) return fallback;
    return typeof value === 'string' ? value : fail(path, 'must be a string');
  };

  const number = (value: unknown, path: string, fallback: number): number => {
    if (value === undefined) return fallback;
    return typeof value === 'number' ? value : fail(path, 'must be a number');
  };

  const vector = (value: unknown, path: string): Vector3Tuple => {
    if (
      Array.isArray(value) &&
      value.length === 3 &&
      value.every((item): item is number => typeof item === 'number')
    ) {
      return [value[0], value[1], value[2]];
    }
    return fail(path, 'must be an array of 3 numbers, e.g. [0, 1, 0]');
  };

  const optionalVector = (value: unknown, path: string): Vector3Tuple | undefined =>
    value === undefined ? undefined : vector(value, path);

  const list = (value: unknown, path: string): unknown[] => {
    if (value === undefined) return [];
    return Array.isArray(value) ? value : fail(path, 'must be an array');
  };

  const component = (value: unknown, path: string): ComponentData => {
    const data = record(value, path);
    return {
      type: string(data['type'], `${path}.type`),
      properties: data['properties'] === undefined ? {} : record(data['properties'], `${path}.properties`),
    };
  };

  const object = (value: unknown, path: string): ObjectData => {
    const data = record(value, path);
    const type = string(data['type'], `${path}.type`);
    const result: ObjectData = {
      type,
      name: string(data['name'], `${path}.name`, type),
      properties: data['properties'] === undefined ? {} : record(data['properties'], `${path}.properties`),
      components: list(data['components'], `${path}.components`).map((item, index) =>
        component(item, `${path}.components[${index}]`),
      ),
      children: list(data['children'], `${path}.children`).map((item, index) =>
        object(item, `${path}.children[${index}]`),
      ),
    };
    const position = optionalVector(data['position'], `${path}.position`);
    const rotation = optionalVector(data['rotation'], `${path}.rotation`);
    const scale = optionalVector(data['scale'], `${path}.scale`);
    if (position !== undefined) result.position = position;
    if (rotation !== undefined) result.rotation = rotation;
    if (scale !== undefined) result.scale = scale;
    return result;
  };

  const root = record(raw, 'root');
  const camera = root['camera'] === undefined ? {} : record(root['camera'], 'camera');

  return {
    background: string(root['background'], 'background', '#000000'),
    camera: {
      position: camera['position'] === undefined ? [0, 5, 10] : vector(camera['position'], 'camera.position'),
      lookAt: camera['lookAt'] === undefined ? [0, 0, 0] : vector(camera['lookAt'], 'camera.lookAt'),
      fov: number(camera['fov'], 'camera.fov', 60),
    },
    objects: list(root['objects'], 'objects').map((item, index) => object(item, `objects[${index}]`)),
  };
}
