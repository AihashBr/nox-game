import { parseFormat, type Building, type FloorLevel, type FormatIssue, type Furniture } from '@nox/formats';

/**
 * - `edit`: the building changed (any tool, form or undo).
 * - `load`: another file was opened.
 * - `selection`: the selection, level, tool or view changed; no data change.
 * - `catalog`: the furniture catalog or the files changed.
 */
export type ChangeSource = 'edit' | 'load' | 'selection' | 'catalog';

/** The editing tools (like a build mode). */
export type Tool = 'select' | 'wall' | 'room' | 'door' | 'window' | 'paint' | 'furniture' | 'stairs' | 'roof' | 'erase';

/** What is selected: a part of the building on a level, a material or a catalog item. */
export type Selection =
  | { kind: 'wall'; level: number; index: number }
  | { kind: 'opening'; level: number; wall: number; index: number }
  | { kind: 'room'; level: number; index: number }
  | { kind: 'furniture'; level: number; index: number }
  | { kind: 'stairs'; level: number; index: number }
  | { kind: 'roof'; level: number; index: number }
  | { kind: 'material'; id: string }
  | { kind: 'item'; name: string };

export function sameSelection(a: Selection | null, b: Selection | null): boolean {
  return a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b);
}

/** How the walls of the current level are shown (to see and furnish inside). */
export type WallView = 'up' | 'cutaway' | 'down';

/** A valid empty building with sensible defaults. */
export function newBuilding(name: string): Building {
  const result = parseFormat('building', { format: 'nox.building', version: 1, name, floors: [{}] });
  if (!result.ok) throw new Error('The default building is invalid.');
  return result.value;
}

/** A level above the top one, starting where its walls end. */
export function newLevel(building: Building): FloorLevel {
  const top = building.floors.at(-1);
  const result = parseFormat('building', {
    format: 'nox.building',
    version: 1,
    name: 'level',
    floors: [{ elevation: top === undefined ? 0 : top.elevation + top.height, height: top?.height ?? 2.8 }],
  });
  const level = result.ok ? result.value.floors[0] : undefined;
  if (level === undefined) throw new Error('The default level is invalid.');
  level.floorMaterial = top?.floorMaterial;
  level.ceilingMaterial = top?.ceilingMaterial;
  return level;
}

/** A furniture file with defaults (for imported models). */
export function newFurniture(name: string, model: string): Furniture {
  const result = parseFormat('furniture', { format: 'nox.furniture', version: 1, name, model });
  if (!result.ok) throw new Error('The default furniture is invalid.');
  return result.value;
}

const HISTORY = 200;

/**
 * Holds the building being edited, what is selected and the editor state, with undo / redo
 * (snapshots of the file). Tells the views when something changes.
 */
export class BuildingStore {
  building: Building;
  fileName: string;
  dirty = false;
  selection: Selection | null = null;
  /** The level being edited; levels above it are hidden. */
  level = 0;
  tool: Tool = 'select';
  wallView: WallView = 'cutaway';
  showRoofs = true;
  /** Material id the paint tool applies. */
  paint: string | null = null;
  /** Catalog item the furniture tool places, and its turn. */
  item: string | null = null;
  itemRotation = 0;
  /** Turn of new stairs (degrees). */
  stairsRotation = 0;
  /** The furniture catalog (`*.furniture.json` next to the buildings). */
  readonly catalog = new Map<string, Furniture>();
  /** Files in the buildings folder (textures, models). */
  files: string[] = [];

  private readonly listeners = new Set<(source: ChangeSource) => void>();
  private readonly undoStack: string[] = [];
  private readonly redoStack: string[] = [];
  private lastMerge: { key: string; time: number } | null = null;

  constructor(fileName: string, building: Building) {
    this.fileName = fileName;
    this.building = building;
  }

  subscribe(listener: (source: ChangeSource) => void): void {
    this.listeners.add(listener);
  }

  load(fileName: string, building: Building): void {
    this.fileName = fileName;
    this.building = building;
    this.dirty = false;
    this.selection = null;
    this.level = 0;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.lastMerge = null;
    this.emit('load');
  }

  /**
   * Changes the building. Changes with the same `merge` key in a row (a drag, typing in a field)
   * are undone together.
   */
  commit(change: () => void, merge?: string): void {
    const now = performance.now();
    const merged = merge !== undefined && this.lastMerge !== null && this.lastMerge.key === merge && now - this.lastMerge.time < 1500;
    if (!merged) {
      this.undoStack.push(JSON.stringify(this.building));
      if (this.undoStack.length > HISTORY) this.undoStack.shift();
      this.redoStack.length = 0;
    }
    this.lastMerge = merge === undefined ? null : { key: merge, time: now };
    change();
    this.dirty = true;
    this.emit('edit');
  }

  /** Ends a merged change (e.g. when a drag ends), so the next change is undone on its own. */
  endMerge(): void {
    this.lastMerge = null;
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
    this.redoStack.push(JSON.stringify(this.building));
    this.restore(previous);
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (next === undefined) return;
    this.undoStack.push(JSON.stringify(this.building));
    this.restore(next);
  }

  private restore(snapshot: string): void {
    this.building = JSON.parse(snapshot) as Building;
    this.lastMerge = null;
    this.dirty = true;
    this.level = Math.min(this.level, this.building.floors.length - 1);
    if (!this.selectionExists(this.selection)) this.selection = null;
    this.emit('edit');
  }

  select(selection: Selection | null): void {
    this.selection = selection;
    if (selection !== null && 'level' in selection && selection.level !== this.level) this.level = selection.level;
    this.emit('selection');
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    this.emit('selection');
  }

  setLevel(level: number): void {
    this.level = Math.max(0, Math.min(level, this.building.floors.length - 1));
    if (this.selection !== null && 'level' in this.selection && this.selection.level !== this.level) this.selection = null;
    this.emit('selection');
  }

  /** Something about the view or tools changed (no data change). */
  touch(): void {
    this.emit('selection');
  }

  catalogChanged(): void {
    this.emit('catalog');
  }

  get currentLevel(): FloorLevel {
    const level = this.building.floors[this.level] ?? this.building.floors[0];
    if (level === undefined) throw new Error('A building needs at least one level.');
    return level;
  }

  /** Whether a selection still points at something (after undo or a deletion). */
  selectionExists(selection: Selection | null): boolean {
    if (selection === null) return true;
    if (selection.kind === 'material') return Object.hasOwn(this.building.materials, selection.id);
    if (selection.kind === 'item') return this.catalog.has(selection.name);
    const level = this.building.floors[selection.level];
    if (level === undefined) return false;
    switch (selection.kind) {
      case 'wall':
        return level.walls[selection.index] !== undefined;
      case 'opening':
        return level.walls[selection.wall]?.openings[selection.index] !== undefined;
      case 'room':
        return level.rooms[selection.index] !== undefined;
      case 'furniture':
        return level.furniture[selection.index] !== undefined;
      case 'stairs':
        return level.stairs[selection.index] !== undefined;
      case 'roof':
        return level.roofs[selection.index] !== undefined;
    }
  }

  /** Removes the selected part of the building (not materials or catalog items). */
  deleteSelection(): boolean {
    const selection = this.selection;
    if (selection === null || selection.kind === 'material' || selection.kind === 'item') return false;
    this.remove(selection);
    return true;
  }

  /** Removes a part of the building. */
  remove(part: Exclude<Selection, { kind: 'material' } | { kind: 'item' }>): void {
    const level = this.building.floors[part.level];
    if (level === undefined) return;
    this.commit(() => {
      switch (part.kind) {
        case 'wall':
          level.walls.splice(part.index, 1);
          break;
        case 'opening':
          level.walls[part.wall]?.openings.splice(part.index, 1);
          break;
        case 'room':
          level.rooms.splice(part.index, 1);
          break;
        case 'furniture':
          level.furniture.splice(part.index, 1);
          break;
        case 'stairs':
          level.stairs.splice(part.index, 1);
          break;
        case 'roof':
          level.roofs.splice(part.index, 1);
          break;
      }
    });
    if (sameSelection(this.selection, part) || !this.selectionExists(this.selection)) this.select(null);
  }

  issues(): FormatIssue[] {
    const result = parseFormat('building', this.building);
    return result.ok ? [] : result.issues;
  }

  private emit(source: ChangeSource): void {
    for (const listener of this.listeners) listener(source);
  }
}
