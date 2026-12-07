import type { Scene, SceneComponent, SceneInput, SceneObject, SceneObjectInput } from './scene';

type CompactObject = SceneObjectInput;

function compactComponent(component: SceneComponent): SceneComponent | { type: string } {
  return Object.keys(component.properties).length === 0 ? { type: component.type } : component;
}

/** Removes empty and default fields so saved files stay short and readable. */
export function compactObject(object: SceneObject): CompactObject {
  const result: CompactObject = { type: object.type };
  if (object.name !== undefined && object.name !== object.type) result.name = object.name;
  if (object.folder !== undefined && object.folder !== '') result.folder = object.folder;
  if (object.position !== undefined) result.position = object.position;
  if (object.rotation !== undefined && object.rotation.some((value) => value !== 0)) result.rotation = object.rotation;
  if (object.scale !== undefined && object.scale.some((value) => value !== 1)) result.scale = object.scale;
  if (Object.keys(object.properties).length > 0) result.properties = object.properties;
  if (object.components.length > 0) result.components = object.components.map(compactComponent);
  if (object.children.length > 0) result.children = object.children.map(compactObject);
  return result;
}

/** Compact form of a whole scene, in a stable key order. */
export function compactScene(scene: Scene): SceneInput {
  const result: SceneInput = { background: scene.background, camera: scene.camera };
  if (scene.folders.length > 0) result.folders = scene.folders;
  result.objects = scene.objects.map(compactObject);
  return result;
}
