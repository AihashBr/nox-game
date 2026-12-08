import { animationSlots, parseFormat, type Character, type FormatIssue } from '@nox/formats';

export { animationSlots };
export type ChangeSource = 'panel' | 'viewport' | 'load';

/** A valid character with sensible defaults. */
export function newCharacter(name: string): Character {
  const result = parseFormat('character', { format: 'nox.character', version: 1, name, role: 'player', model: 'none.glb' });
  if (!result.ok) throw new Error('The default character is invalid.');
  return result.value;
}

/** The default `npc` section, used when a character becomes an NPC. */
export function defaultNpc(): NonNullable<Character['npc']> {
  const result = parseFormat('character', { format: 'nox.character', version: 1, name: 'npc', role: 'npc', model: 'none.glb', npc: {} });
  if (!result.ok || result.value.npc === undefined) throw new Error('The default NPC is invalid.');
  return result.value.npc;
}

/** Holds the character being edited and tells the panel and the 3D view when it changes. */
export class CharacterStore {
  character: Character;
  fileName: string;
  dirty = false;
  /** True while the gizmo is attached to the model. */
  modelSelected = true;

  private readonly listeners = new Set<(source: ChangeSource) => void>();

  constructor(fileName: string, character: Character) {
    this.fileName = fileName;
    this.character = character;
  }

  subscribe(listener: (source: ChangeSource) => void): void {
    this.listeners.add(listener);
  }

  load(fileName: string, character: Character): void {
    this.fileName = fileName;
    this.character = character;
    this.dirty = false;
    this.emit('load');
  }

  commit(change: () => void, source: ChangeSource): void {
    change();
    this.dirty = true;
    this.emit(source);
  }

  /** Attaches (or detaches) the gizmo to the model. */
  selectModel(selected: boolean): void {
    this.modelSelected = selected;
    this.emit('panel');
  }

  issues(): FormatIssue[] {
    const result = parseFormat('character', this.character);
    return result.ok ? [] : result.issues;
  }

  private emit(source: ChangeSource): void {
    for (const listener of this.listeners) listener(source);
  }
}
