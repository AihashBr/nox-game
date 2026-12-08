import { parseFormat, type ColliderShapeData, type FormatIssue, type Furniture, type InteractionZone, type Vec3 } from '@nox/formats';
import { insideZone } from '@nox/framework';
import { MathUtils, Vector3 } from 'three';
import { normalizeCollider, normalizeZone } from '../shapes';

export type ChangeSource = 'panel' | 'viewport' | 'load' | 'history';

/** What a handle stands for (decides its look in the view and its icon in the outliner). */
export type HandleKind = 'model' | 'collider' | 'zone' | 'anchor' | 'light' | 'tester';

/** Something of the item that can be selected and moved in the 3D view with the gizmo. */
export interface Handle {
  id: string;
  label: string;
  kind: HandleKind;
  color: number;
  get(): Vec3;
  set(value: Vec3): void;
  /** Turn around the vertical axis, degrees. */
  yaw?: { get(): number; set(value: number): void };
  /** Full rotation, degrees (the model). */
  rotation?: { get(): Vec3; set(value: Vec3): void };
  /** Uniform scale (the model). */
  scale?: { get(): number; set(value: number): void };
  /** Size on each axis (colliders and zones): the scale tool resizes it. */
  size?: { get(): Vec3; set(value: Vec3): void };
}

export const COLORS = {
  model: 0xffffff,
  collider: 0xff9f1c,
  zone: 0x3ddc84,
  anchor: 0x4cc9f0,
  light: 0xffd166,
  tester: 0xf72585,
} as const satisfies Record<HandleKind, number>;

/** A valid item with sensible defaults. */
export function newFurniture(name: string, model = 'none.glb'): Furniture {
  const result = parseFormat('furniture', {
    format: 'nox.furniture',
    version: 1,
    name: name.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase()),
    model,
  });
  if (!result.ok) throw new Error('The default furniture item is invalid.');
  return result.value;
}

/** A pretend player standing near the item, to test which zone it would use. Not saved. */
export interface Tester {
  enabled: boolean;
  position: Vec3;
  /** Degrees; 0 looks towards -Z (at the item's front from in front of it). */
  yaw: number;
}

/** What the tester would see: the zones it is inside and the one the interact key would use. */
export interface TestResult {
  inside: Set<string>;
  focused: string | null;
  /** Zones it is inside but not looking at (facing). */
  facingAway: Set<string>;
}

const HISTORY_LIMIT = 100;
/** Changes from one source closer than this together are one undo step (a gizmo drag, typing). */
const MERGE_MS = 600;

/** Holds the item being edited, its undo history and the selection, and tells the views. */
export class FurnitureStore {
  furniture: Furniture;
  selection: string | null = null;
  dirty = false;
  fileName: string;
  readonly tester: Tester = { enabled: false, position: [0, 0, 1.6], yaw: 0 };

  private readonly listeners = new Set<(source: ChangeSource) => void>();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private lastCommit = { time: 0, source: '' as ChangeSource | '' };

  constructor(fileName: string, furniture: Furniture) {
    this.fileName = fileName;
    this.furniture = furniture;
  }

  subscribe(listener: (source: ChangeSource) => void): void {
    this.listeners.add(listener);
  }

  /** Replaces the whole item (opening a file). */
  load(fileName: string, furniture: Furniture): void {
    this.fileName = fileName;
    this.furniture = furniture;
    this.selection = null;
    this.dirty = false;
    this.undoStack = [];
    this.redoStack = [];
    this.lastCommit = { time: 0, source: '' };
    this.emit('load');
  }

  /** Applies a change (one undo step, merged with the previous one if it came just before). */
  commit(change: () => void, source: ChangeSource): void {
    const now = performance.now();
    const merge = source !== 'load' && source === this.lastCommit.source && now - this.lastCommit.time < MERGE_MS;
    if (!merge) {
      this.undoStack.push(JSON.stringify(this.furniture));
      if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
      this.redoStack = [];
    }
    this.lastCommit = { time: now, source };
    change();
    this.dirty = true;
    if (this.selection !== null && this.handle(this.selection) === undefined) this.selection = null;
    this.emit(source);
  }

  /** A commit that always starts a new undo step (buttons: add, delete, presets). */
  action(change: () => void): void {
    this.lastCommit = { time: 0, source: '' };
    this.commit(change, 'panel');
    this.lastCommit = { time: 0, source: '' };
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): void {
    const previous = this.undoStack.pop();
    if (previous === undefined) return;
    this.redoStack.push(JSON.stringify(this.furniture));
    this.restore(previous);
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (next === undefined) return;
    this.undoStack.push(JSON.stringify(this.furniture));
    this.restore(next);
  }

  private restore(json: string): void {
    this.furniture = JSON.parse(json) as Furniture;
    this.dirty = true;
    this.lastCommit = { time: 0, source: '' };
    if (this.selection !== null && this.handle(this.selection) === undefined) this.selection = null;
    this.emit('history');
  }

  select(id: string | null): void {
    this.selection = id;
    this.emit('panel');
  }

  /** Changes of the tester (not saved, not undoable). */
  moveTester(change: () => void, source: ChangeSource): void {
    change();
    this.emit(source);
  }

  /** Problems that would stop the file from saving. */
  issues(): FormatIssue[] {
    const result = parseFormat('furniture', this.furniture);
    return result.ok ? [] : result.issues;
  }

  handle(id: string): Handle | undefined {
    return this.handles().find((handle) => handle.id === id);
  }

  /** Everything that can be selected in the view, in the order shown in the outliner. */
  handles(): Handle[] {
    const item = this.furniture;
    const handles: Handle[] = [
      {
        id: 'model',
        label: 'Model',
        kind: 'model',
        color: COLORS.model,
        get: () => item.modelOffset,
        set: (value) => (item.modelOffset = value),
        rotation: { get: () => item.modelRotation, set: (value) => (item.modelRotation = value) },
        scale: { get: () => item.scale, set: (value) => (item.scale = value) },
      },
    ];
    item.colliders.forEach((collider, index) => handles.push(colliderHandle(collider, index)));
    item.interactions.forEach((zone) => {
      handles.push(zoneHandle(zone));
      const anchor = zone.anchor;
      if (anchor !== undefined) {
        handles.push({
          id: `anchor:${zone.id}`,
          label: `Anchor of ${zone.id}`,
          kind: 'anchor',
          color: COLORS.anchor,
          get: () => anchor.position,
          set: (value) => (anchor.position = value),
          yaw: { get: () => anchor.rotation, set: (value) => (anchor.rotation = value) },
        });
      }
    });
    const light = item.light;
    if (light !== undefined) {
      handles.push({ id: 'light', label: 'Light', kind: 'light', color: COLORS.light, get: () => light.offset, set: (value) => (light.offset = value) });
    }
    if (this.tester.enabled) {
      const tester = this.tester;
      handles.push({
        id: 'tester',
        label: 'Test player',
        kind: 'tester',
        color: COLORS.tester,
        get: () => tester.position,
        set: (value) => (tester.position = [value[0], 0, value[2]]),
        yaw: { get: () => tester.yaw, set: (value) => (tester.yaw = value) },
      });
    }
    return handles;
  }

  /** Which zones the tester is in, and which one the interact key would use (as the game decides). */
  test(): TestResult {
    const result: TestResult = { inside: new Set(), focused: null, facingAway: new Set() };
    if (!this.tester.enabled) return result;
    const player = new Vector3(...this.tester.position);
    const forward = new Vector3(0, 0, -1).applyAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(this.tester.yaw));
    let bestPriority = -Infinity;
    let bestDistance = Infinity;
    for (const zone of this.furniture.interactions) {
      const local = player
        .clone()
        .sub(new Vector3(...zone.position))
        .applyAxisAngle(new Vector3(0, 1, 0), -MathUtils.degToRad(zone.rotation));
      if (!insideZone(zone, local)) continue;
      result.inside.add(zone.id);
      if (zone.trigger !== 'press') continue;
      const toItem = player.clone().negate().setY(0);
      if (zone.facing < 180 && toItem.lengthSq() > 1e-6 && MathUtils.radToDeg(forward.angleTo(toItem.normalize())) > zone.facing) {
        result.facingAway.add(zone.id);
        continue;
      }
      const distance = player.distanceTo(new Vector3(...zone.position));
      if (zone.priority > bestPriority || (zone.priority === bestPriority && distance < bestDistance)) {
        result.focused = zone.id;
        bestPriority = zone.priority;
        bestDistance = distance;
      }
    }
    return result;
  }

  private emit(source: ChangeSource): void {
    for (const listener of this.listeners) listener(source);
  }
}

function colliderHandle(collider: ColliderShapeData, index: number): Handle {
  return {
    id: `collider:${index}`,
    label: `Collider ${index + 1} (${collider.shape})`,
    kind: 'collider',
    color: COLORS.collider,
    get: () => collider.position,
    set: (value) => (collider.position = value),
    yaw: { get: () => collider.rotation, set: (value) => (collider.rotation = value) },
    size: {
      get: () => collider.size,
      set: (value) => {
        collider.size = value;
        normalizeCollider(collider);
      },
    },
  };
}

function zoneHandle(zone: InteractionZone): Handle {
  return {
    id: `zone:${zone.id}`,
    label: zone.label === '' ? zone.id : `${zone.id} — “${zone.label}”`,
    kind: 'zone',
    color: COLORS.zone,
    get: () => zone.position,
    set: (value) => (zone.position = value),
    yaw: { get: () => zone.rotation, set: (value) => (zone.rotation = value) },
    size: {
      get: () => zone.size,
      set: (value) => {
        zone.size = value;
        normalizeZone(zone);
      },
    },
  };
}
