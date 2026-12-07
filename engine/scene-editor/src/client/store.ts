import { describeIssues, parseFormat, type Scene, type SceneObject } from '@nox/formats';

/**
 * What changed, so views can update the least they need:
 * - `scene`: anything may have changed; rebuild everything.
 * - `object`: one object's properties/components changed; re-render it.
 * - `transform`: one object moved; its 3D node is already up to date.
 * - `selection`, `status`: no data change.
 */
export type Change =
  | { kind: 'scene' }
  | { kind: 'object'; object: SceneObject }
  | { kind: 'transform'; object: SceneObject }
  | { kind: 'selection' }
  | { kind: 'status' };

const HISTORY_LIMIT = 100;

export function emptyScene(): Scene {
  return { background: '#87ceeb', camera: { position: [0, 5, 10], lookAt: [0, 0, 0], fov: 60 }, folders: [], objects: [] };
}

function restore(snapshot: string): Scene {
  const result = parseFormat('scene', JSON.parse(snapshot));
  if (!result.ok) throw new Error(`Corrupted history entry:\n${describeIssues(result.issues)}`);
  return result.value;
}

/** Editor state: the scene being edited, the selection, undo/redo and the dirty flag. */
export class EditorStore {
  sceneName: string;
  scene: Scene;
  selected: SceneObject | null = null;
  /** Folder new objects are added to; set when a folder or object is selected. */
  currentFolder = '';
  dirty = false;
  status = '';

  private readonly undoStack: string[] = [];
  private readonly redoStack: string[] = [];
  private readonly listeners = new Set<(change: Change) => void>();

  constructor(sceneName: string, scene: Scene) {
    this.sceneName = sceneName;
    this.scene = scene;
  }

  subscribe(listener: (change: Change) => void): void {
    this.listeners.add(listener);
  }

  emit(change: Change): void {
    for (const listener of this.listeners) listener(change);
  }

  /** Replaces the whole scene (e.g. when opening another scene). Clears history. */
  load(sceneName: string, scene: Scene): void {
    this.sceneName = sceneName;
    this.scene = scene;
    this.selected = null;
    this.currentFolder = '';
    this.dirty = false;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.emit({ kind: 'scene' });
  }

  /** Saves an undo point. Call before changing the scene. */
  checkpoint(): void {
    this.undoStack.push(JSON.stringify(this.scene));
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack.length = 0;
    this.dirty = true;
  }

  /** Records an undo point, applies `mutate` and notifies views. */
  commit(mutate: () => void, change: Change = { kind: 'scene' }): void {
    this.checkpoint();
    mutate();
    this.emit(change);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): void {
    this.travel(this.undoStack, this.redoStack);
  }

  redo(): void {
    this.travel(this.redoStack, this.undoStack);
  }

  select(object: SceneObject | null): void {
    this.selected = object;
    if (object !== null) this.currentFolder = object.folder ?? '';
    this.emit({ kind: 'selection' });
  }

  setStatus(message: string): void {
    this.status = message;
    this.emit({ kind: 'status' });
  }

  /** Every folder path: declared folders, folders used by objects, and their parents. */
  get folderPaths(): string[] {
    const paths = new Set<string>();
    const add = (path: string | undefined): void => {
      if (path === undefined || path === '') return;
      const parts = path.split('/');
      for (let index = 1; index <= parts.length; index += 1) paths.add(parts.slice(0, index).join('/'));
    };
    for (const folder of this.scene.folders) add(folder);
    for (const object of this.scene.objects) add(object.folder);
    return [...paths].sort((a, b) => a.localeCompare(b));
  }

  private travel(from: string[], to: string[]): void {
    const snapshot = from.pop();
    if (snapshot === undefined) return;
    const selectedIndex = this.selected === null ? -1 : this.scene.objects.indexOf(this.selected);
    to.push(JSON.stringify(this.scene));
    this.scene = restore(snapshot);
    this.selected = this.scene.objects[selectedIndex] ?? null;
    this.dirty = true;
    this.emit({ kind: 'scene' });
  }
}
