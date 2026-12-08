import { parseFormat, type FoliageType, type FormatIssue, type TerrainLayer, type World } from '@nox/formats';
import { Heightfield } from '@nox/framework';
import { SplatMaps } from '@nox/framework/internal';
import { unionRect, type GridRect } from './brush';

/**
 * - `edit`: the world changed (a brush, a form, undo).
 * - `load`: another file was opened.
 * - `selection`: the selection, tool or brush settings changed; no data change.
 * - `catalog`: the files of the folder changed.
 * - `stroke`: a brush changed data during a stroke (the views update the touched part only).
 */
export type ChangeSource = 'edit' | 'load' | 'selection' | 'catalog' | 'stroke';

/** What changed, so the views only rebuild what they must. */
export interface Change {
  /** The JSON changed. */
  readonly json: boolean;
  /** Heights changed: grid points, or everything (also a new resolution or size). */
  readonly heights: GridRect | 'all' | null;
  /** Splat weights changed, or the maps were replaced (layers added or removed). */
  readonly splats: 'pixels' | 'replaced' | null;
  /** Foliage types (indices) whose instances changed, or all of them. */
  readonly scatter: readonly number[] | 'all' | null;
}

const NOTHING: Change = { json: false, heights: null, splats: null, scatter: null };

export type Tool = 'navigate' | 'raise' | 'smooth' | 'flatten' | 'noise' | 'erode' | 'paint' | 'auto-paint' | 'foliage' | 'foliage-erase' | 'place';

/** Tools that paint terrain layers, sculpt or place models. */
export const SCULPT_TOOLS: readonly Tool[] = ['raise', 'smooth', 'flatten', 'noise', 'erode'];
export const PAINT_TOOLS: readonly Tool[] = ['paint', 'auto-paint'];
export const FOLIAGE_TOOLS: readonly Tool[] = ['foliage', 'foliage-erase', 'place'];

/** What the Details panel shows. */
export type Selection =
  | { kind: 'terrain' }
  | { kind: 'layer'; index: number }
  | { kind: 'foliage'; index: number }
  | { kind: 'water' }
  | { kind: 'atmosphere' }
  | { kind: 'clouds' }
  | { kind: 'time' };

export function sameSelection(a: Selection, b: Selection): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A valid world with defaults. */
export function newWorld(name: string, values: Record<string, unknown> = {}): World {
  const result = parseFormat('world', { format: 'nox.world', version: 1, name, ...values });
  if (!result.ok) throw new Error('The default world is invalid.');
  return result.value;
}

/** A layer with defaults. */
export function newLayer(id: string, name: string, values: Partial<TerrainLayer> = {}): TerrainLayer {
  const world = newWorld('layer', { terrain: { layers: [{ id, name, ...values }] } });
  const layer = world.terrain.layers[0];
  if (layer === undefined) throw new Error('The default layer is invalid.');
  return layer;
}

/** A foliage type with defaults. */
export function newFoliage(id: string, name: string, model: string, values: Partial<FoliageType> = {}): FoliageType {
  const world = newWorld('foliage', { foliage: [{ id, name, model, ...values }] });
  const type = world.foliage[0];
  if (type === undefined) throw new Error('The default foliage type is invalid.');
  return type;
}

/** The brush the tools share. */
export interface BrushSettings {
  /** Meters. */
  radius: number;
  /** 0–1. */
  strength: number;
  /** 0 = hard edge, 1 = soft. */
  falloff: number;
}

/** Saved state of some parts of the world, for undo. */
interface Snapshot {
  /** The edit this step undoes or redoes: the state after it is the step's id. */
  id?: number;
  json?: string;
  /** Heights of a rectangle of grid points, or all of them (`rect` null, with size and resolution). */
  heights?: { rect: GridRect | null; size: number; resolution: number; data: Float32Array };
  /** Splat pixels of a rectangle of every map, or the whole maps (`rect` null). */
  splats?: { rect: GridRect | null; resolution: number; data: Uint8Array[] };
  /** Scatter lists of some types (`types` null: every list, and how many there are). */
  scatter?: { types: number[] | null; lists: Float32Array[] };
}

/** What a change saves for undo. */
export interface CommitOptions {
  /** Changes in a row with the same key (typing in a field) are undone together. */
  merge?: string;
  /** The change may replace the heights (resolution, import). */
  heights?: boolean;
  /** The change may replace the splat maps (layers added, removed, moved). */
  splats?: boolean;
  /** The change may replace the scatter lists (types added or removed). */
  scatter?: boolean;
}

const HISTORY = 60;

function copyRect<T extends Float32Array | Uint8Array>(source: T, width: number, rect: GridRect, channels: number, make: (length: number) => T): T {
  const rowLength = (rect.c1 - rect.c0 + 1) * channels;
  const out = make(rowLength * (rect.r1 - rect.r0 + 1));
  for (let row = rect.r0; row <= rect.r1; row++) {
    const from = (row * width + rect.c0) * channels;
    out.set(source.subarray(from, from + rowLength), (row - rect.r0) * rowLength);
  }
  return out;
}

function pasteRect<T extends Float32Array | Uint8Array>(target: T, width: number, rect: GridRect, channels: number, data: T): void {
  const rowLength = (rect.c1 - rect.c0 + 1) * channels;
  for (let row = rect.r0; row <= rect.r1; row++) target.set(data.subarray((row - rect.r0) * rowLength, (row - rect.r0 + 1) * rowLength), (row * width + rect.c0) * channels);
}

/**
 * Holds the world being edited: its file, its heights, splat maps and scatter lists, the
 * selection, tool and brush, with undo / redo. Tells the views what changed.
 */
export class WorldStore {
  world: World;
  fileName: string;
  field: Heightfield;
  splats: SplatMaps;
  /** Instances of each foliage type (x, z, rotation, scale), in the order of `world.foliage`. */
  scatter: Float32Array[];
  /** Which binary files differ from the saved ones. */
  readonly unsaved = { heights: false, splats: false, scatter: false };
  selection: Selection = { kind: 'terrain' };
  tool: Tool = 'navigate';
  readonly brush: BrushSettings = { radius: 12, strength: 0.5, falloff: 0.5 };
  /** The layer the paint tool applies. */
  layer = 0;
  /** Ids of the foliage types the model brush places. */
  readonly activeFoliage = new Set<string>();
  /** Files in the worlds folder. */
  files: string[] = [];
  /** Grows when files are imported, so the views reload pictures with the same name. */
  filesVersion = 0;

  private readonly listeners = new Set<(source: ChangeSource, change: Change) => void>();
  private readonly undoStack: Snapshot[] = [];
  private readonly redoStack: Snapshot[] = [];
  /** Id of the current state: the last edit done (the top of the undo stack), or `base`. */
  private nextId = 1;
  /** State with nothing left to undo (grows when old steps fall off the history). */
  private base = 0;
  /** State on disk; -1 when no state in the history is saved (a new world). */
  private savedState = 0;
  private lastMerge: { key: string; time: number } | null = null;
  private stroke: { kind: 'heights' | 'splats' | 'scatter'; heights: Float32Array | null; splats: Uint8Array[] | null; scatter: Float32Array[] | null; rect: GridRect | null; types: Set<number> } | null = null;

  constructor(fileName: string, world: World, field: Heightfield, splats: SplatMaps, scatter: Float32Array[]) {
    this.fileName = fileName;
    this.world = world;
    this.field = field;
    this.splats = splats;
    this.scatter = scatter;
    this.resetActive();
  }

  subscribe(listener: (source: ChangeSource, change: Change) => void): void {
    this.listeners.add(listener);
  }

  load(fileName: string, world: World, field: Heightfield, splats: SplatMaps, scatter: Float32Array[]): void {
    if (this.splats !== splats) this.splats.dispose();
    this.fileName = fileName;
    this.world = world;
    this.field = field;
    this.splats = splats;
    this.scatter = scatter;
    this.unsaved.heights = false;
    this.unsaved.splats = false;
    this.unsaved.scatter = false;
    this.selection = { kind: 'terrain' };
    this.layer = 0;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.base = this.nextId++;
    this.savedState = this.base;
    this.lastMerge = null;
    this.stroke = null;
    this.resetActive();
    this.emit('load', { json: true, heights: 'all', splats: 'replaced', scatter: 'all' });
  }

  private resetActive(): void {
    this.activeFoliage.clear();
    const first = this.world.foliage[0];
    if (first !== undefined) this.activeFoliage.add(first.id);
  }

  // --- Changes ----------------------------------------------------------------------------------

  private capture(shape: Snapshot): Snapshot {
    const snapshot: Snapshot = {};
    if (shape.json !== undefined) snapshot.json = JSON.stringify(this.world);
    if (shape.heights !== undefined) {
      const rect = shape.heights.rect;
      const { field } = this;
      snapshot.heights = {
        rect,
        size: field.size,
        resolution: field.resolution,
        data: rect === null ? field.heights.slice() : copyRect(field.heights, field.resolution, rect, 1, (length) => new Float32Array(length)),
      };
    }
    if (shape.splats !== undefined) {
      const rect = shape.splats.rect;
      const { splats } = this;
      snapshot.splats = {
        rect,
        resolution: splats.resolution,
        data: splats.data.map((map) => (rect === null ? map.slice() : copyRect(map, splats.resolution, rect, 4, (length) => new Uint8Array(length)))),
      };
    }
    if (shape.scatter !== undefined) {
      const types = shape.scatter.types;
      snapshot.scatter = { types, lists: types === null ? [...this.scatter] : types.map((type) => this.scatter[type] ?? new Float32Array(0)) };
    }
    return snapshot;
  }

  private restore(snapshot: Snapshot): Change {
    let json = false;
    let heights: Change['heights'] = null;
    let splats: Change['splats'] = null;
    let scatter: Change['scatter'] = null;
    if (snapshot.json !== undefined) {
      this.world = JSON.parse(snapshot.json) as World;
      json = true;
    }
    if (snapshot.heights !== undefined) {
      const { rect, size, resolution, data } = snapshot.heights;
      if (rect === null) {
        this.field = new Heightfield(size, resolution, data.slice());
        heights = 'all';
      } else {
        pasteRect(this.field.heights, this.field.resolution, rect, 1, data);
        heights = rect;
      }
      this.unsaved.heights = true;
    }
    if (snapshot.splats !== undefined) {
      const { rect, resolution, data } = snapshot.splats;
      if (rect === null) {
        this.splats.dispose();
        this.splats = new SplatMaps(resolution, data.map((map) => map.slice()));
        splats = 'replaced';
      } else {
        data.forEach((map, index) => {
          const target = this.splats.data[index];
          if (target !== undefined) pasteRect(target, this.splats.resolution, rect, 4, map);
        });
        this.splats.update();
        splats = 'pixels';
      }
      this.unsaved.splats = true;
    }
    if (snapshot.scatter !== undefined) {
      const { types, lists } = snapshot.scatter;
      if (types === null) {
        this.scatter = [...lists];
        scatter = 'all';
      } else {
        types.forEach((type, index) => (this.scatter[type] = lists[index] ?? new Float32Array(0)));
        scatter = types;
      }
      this.unsaved.scatter = true;
    }
    return { json, heights, splats, scatter };
  }

  private get state(): number {
    return this.undoStack.at(-1)?.id ?? this.base;
  }

  /** Whether the world differs from the saved file (undoing back to the saved state clears it). */
  get dirty(): boolean {
    return this.state !== this.savedState;
  }

  /** `false`: the current state is the saved one. `true`: no state is saved yet (a new world). */
  set dirty(value: boolean) {
    this.savedState = value ? -1 : this.state;
  }

  private push(snapshot: Snapshot): void {
    snapshot.id = this.nextId++;
    this.undoStack.push(snapshot);
    if (this.undoStack.length > HISTORY) this.base = this.undoStack.shift()?.id ?? this.base;
    this.redoStack.length = 0;
  }

  /**
   * Changes the world's JSON (and, with the options, its heights, splat maps or scatter lists,
   * which the change may replace). Changes with the same `merge` key in a row are undone together.
   */
  commit(change: () => void, options: CommitOptions = {}): void {
    const now = performance.now();
    const binary = options.heights === true || options.splats === true || options.scatter === true;
    const merged = !binary && options.merge !== undefined && this.lastMerge !== null && this.lastMerge.key === options.merge && now - this.lastMerge.time < 1500;
    if (!merged) {
      this.push(
        this.capture({
          json: '',
          ...(options.heights === true ? { heights: { rect: null, size: 0, resolution: 0, data: new Float32Array(0) } } : {}),
          ...(options.splats === true ? { splats: { rect: null, resolution: 0, data: [] } } : {}),
          ...(options.scatter === true ? { scatter: { types: null, lists: [] } } : {}),
        }),
      );
    } else {
      // Merged into the last step, but still a new state.
      const top = this.undoStack.at(-1);
      if (top !== undefined) top.id = this.nextId++;
    }
    this.lastMerge = options.merge === undefined ? null : { key: options.merge, time: now };
    change();
    if (options.heights === true) this.unsaved.heights = true;
    if (options.splats === true) this.unsaved.splats = true;
    if (options.scatter === true) this.unsaved.scatter = true;
    if (this.selection.kind === 'layer' && this.world.terrain.layers[this.selection.index] === undefined) this.selection = { kind: 'terrain' };
    if (this.selection.kind === 'foliage' && this.world.foliage[this.selection.index] === undefined) this.selection = { kind: 'terrain' };
    this.layer = Math.min(this.layer, Math.max(this.world.terrain.layers.length - 1, 0));
    this.emit('edit', {
      json: true,
      heights: options.heights === true ? 'all' : null,
      splats: options.splats === true ? 'replaced' : null,
      scatter: options.scatter === true ? 'all' : null,
    });
  }

  /** Ends a merged change, so the next change is undone on its own. */
  endMerge(): void {
    this.lastMerge = null;
  }

  // --- Strokes ----------------------------------------------------------------------------------

  /** Starts a brush stroke that changes heights, splat weights or scatter lists. */
  beginStroke(kind: 'heights' | 'splats' | 'scatter'): void {
    this.endStroke();
    this.stroke = {
      kind,
      heights: kind === 'heights' ? this.field.heights.slice() : null,
      splats: kind === 'splats' ? this.splats.data.map((map) => map.slice()) : null,
      scatter: kind === 'scatter' ? [...this.scatter] : null,
      rect: null,
      types: new Set(),
    };
  }

  get stroking(): boolean {
    return this.stroke !== null;
  }

  /** Records what a brush changed during the stroke and tells the views. */
  strokeChanged(rect: GridRect | null, types: readonly number[] = []): void {
    const stroke = this.stroke;
    if (stroke === null) return;
    if (stroke.kind === 'scatter') {
      for (const type of types) stroke.types.add(type);
      if (types.length === 0) return;
      this.emit('stroke', { ...NOTHING, scatter: types });
      return;
    }
    if (rect === null) return;
    stroke.rect = unionRect(stroke.rect, rect);
    if (stroke.kind === 'heights') this.emit('stroke', { ...NOTHING, heights: rect });
    else {
      this.splats.update();
      this.emit('stroke', { ...NOTHING, splats: 'pixels' });
    }
  }

  /** Ends the stroke: one undo step for all of it. */
  endStroke(): void {
    const stroke = this.stroke;
    if (stroke === null) return;
    this.stroke = null;
    const { rect } = stroke;
    if (stroke.kind === 'heights' && stroke.heights !== null && rect !== null) {
      const { field } = this;
      this.push({ heights: { rect, size: field.size, resolution: field.resolution, data: copyRect(stroke.heights, field.resolution, rect, 1, (length) => new Float32Array(length)) } });
      this.unsaved.heights = true;
    } else if (stroke.kind === 'splats' && stroke.splats !== null && rect !== null) {
      const res = this.splats.resolution;
      this.push({ splats: { rect, resolution: res, data: stroke.splats.map((map) => copyRect(map, res, rect, 4, (length) => new Uint8Array(length))) } });
      this.unsaved.splats = true;
    } else if (stroke.kind === 'scatter' && stroke.scatter !== null && stroke.types.size > 0) {
      const types = [...stroke.types];
      this.push({ scatter: { types, lists: types.map((type) => stroke.scatter?.[type] ?? new Float32Array(0)) } });
      this.unsaved.scatter = true;
    } else {
      return;
    }
    this.lastMerge = null;
    // Heights moved under the foliage: it is placed again once the stroke ends.
    this.emit('edit', { ...NOTHING, heights: stroke.kind === 'heights' ? rect : null, scatter: stroke.kind === 'heights' ? 'all' : stroke.kind === 'scatter' ? [...stroke.types] : null });
  }

  // --- Undo -------------------------------------------------------------------------------------

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): void {
    this.endStroke();
    const previous = this.undoStack.pop();
    if (previous === undefined) return;
    this.redoStack.push({ ...this.capture(previous), ...(previous.id === undefined ? {} : { id: previous.id }) });
    this.apply(previous);
  }

  redo(): void {
    this.endStroke();
    const next = this.redoStack.pop();
    if (next === undefined) return;
    this.undoStack.push({ ...this.capture(next), ...(next.id === undefined ? {} : { id: next.id }) });
    this.apply(next);
  }

  private apply(snapshot: Snapshot): void {
    const change = this.restore(snapshot);
    this.lastMerge = null;
    if (this.selection.kind === 'layer' && this.world.terrain.layers[this.selection.index] === undefined) this.selection = { kind: 'terrain' };
    if (this.selection.kind === 'foliage' && this.world.foliage[this.selection.index] === undefined) this.selection = { kind: 'terrain' };
    this.layer = Math.min(this.layer, Math.max(this.world.terrain.layers.length - 1, 0));
    // Heights changed: the foliage stands on them.
    this.emit('edit', { ...change, scatter: change.heights !== null ? 'all' : change.scatter });
  }

  // --- Selection and tools ---------------------------------------------------------------------

  select(selection: Selection): void {
    this.selection = selection;
    this.emit('selection', NOTHING);
  }

  setTool(tool: Tool): void {
    this.endStroke();
    this.tool = tool;
    this.emit('selection', NOTHING);
  }

  /** Something about the view, tools or brush changed (no data change). */
  touch(): void {
    this.emit('selection', NOTHING);
  }

  catalogChanged(): void {
    this.emit('catalog', NOTHING);
  }

  /** Indices of the foliage types the model brush places. */
  activeTypes(): number[] {
    return this.world.foliage.flatMap((type, index) => (this.activeFoliage.has(type.id) ? [index] : []));
  }

  /** A layer or foliage id not used yet, from a wish. */
  uniqueId(wish: string, taken: readonly string[]): string {
    const base =
      wish
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'item';
    if (!taken.includes(base)) return base;
    for (let i = 2; ; i++) if (!taken.includes(`${base}-${i}`)) return `${base}-${i}`;
  }

  issues(): FormatIssue[] {
    const result = parseFormat('world', this.world);
    return result.ok ? [] : result.issues;
  }

  private emit(source: ChangeSource, change: Change): void {
    for (const listener of this.listeners) listener(source, change);
  }
}
