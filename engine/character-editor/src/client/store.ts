import {
  animationKey,
  animationSlots,
  findAnimation,
  parseFormat,
  type Animation,
  type AnimationRef,
  type Character,
  type FormatIssue,
  type Keyframe,
} from '@nox/formats';

export { animationSlots };
/**
 * - `panel` / `viewport`: the character changed (from the form or the gizmo).
 * - `load`: another file was opened.
 * - `selection`: the selected item or the open animation changed; no data change.
 */
export type ChangeSource = 'panel' | 'viewport' | 'load' | 'selection';

/** What the gizmo and the timeline work on: the model, an attached item or a bone. */
export type Target = { kind: 'model' } | { kind: 'attachment'; id: string } | { kind: 'bone'; name: string };

/** Id of a target, as used by the ◎ buttons of the form fields: `model`, `attachment:<id>`, `bone:<name>`. */
export function targetId(target: Target): string {
  if (target.kind === 'model') return 'model';
  return target.kind === 'attachment' ? `attachment:${target.id}` : `bone:${target.name}`;
}

export function parseTargetId(id: string): Target | null {
  if (id === 'model') return { kind: 'model' };
  if (id.startsWith('attachment:')) return { kind: 'attachment', id: id.slice('attachment:'.length) };
  if (id.startsWith('bone:')) return { kind: 'bone', name: id.slice('bone:'.length) };
  return null;
}

export function sameTarget(a: Target | null, b: Target | null): boolean {
  return a !== null && b !== null && targetId(a) === targetId(b);
}

export function sameRef(a: AnimationRef | null, b: AnimationRef | null): boolean {
  return a !== null && b !== null && animationKey(a) === animationKey(b);
}

/** Readable name of an animation: `idle`, or `rifle › aim`. */
export function refLabel(ref: AnimationRef): string {
  return ref.set === null ? ref.name : `${ref.set} › ${ref.name}`;
}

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

/** A new animation entry for a file (one-shot slots do not loop). */
export function newAnimation(slot: string, file: string): Animation {
  const once = ['jump', 'land', 'death', 'enter-vehicle', 'exit-vehicle', 'shoot', 'reload', 'melee', 'hit'];
  return { file, speed: 1, loop: !once.includes(slot), rootMotion: false, boneTracks: [], modelKeyframes: [] };
}

/** Holds the character being edited and tells the panel and the 3D view when it changes. */
export class CharacterStore {
  character: Character;
  fileName: string;
  dirty = false;
  /** What the gizmo is attached to. */
  selection: Target | null = { kind: 'model' };
  /** The animation open in the timeline; null shows the T-pose and edits the base transforms. */
  active: AnimationRef | null = null;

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
    this.selection = { kind: 'model' };
    this.active = null;
    this.emit('load');
  }

  commit(change: () => void, source: ChangeSource): void {
    change();
    this.dirty = true;
    this.emit(source);
  }

  get modelSelected(): boolean {
    return this.selection?.kind === 'model';
  }

  /** Attaches (or detaches) the gizmo to the model. */
  selectModel(selected: boolean): void {
    this.select(selected ? { kind: 'model' } : null);
  }

  select(target: Target | null): void {
    this.selection = target;
    this.emit('selection');
  }

  /** Opens an animation in the timeline (null: back to the T-pose). */
  setActive(ref: AnimationRef | null): void {
    this.active = ref;
    this.emit('selection');
  }

  /** The open animation, if it still exists. */
  get activeAnimation(): Animation | undefined {
    return this.active === null ? undefined : findAnimation(this.character, this.active);
  }

  attachment(id: string): Character['attachments'][number] | undefined {
    return this.character.attachments.find((item) => item.id === id);
  }

  /** Keyframes of a target during an animation (a copy; empty when it has none). */
  keyframes(target: Target, ref: AnimationRef): Keyframe[] {
    const animation = findAnimation(this.character, ref);
    if (target.kind === 'model') return [...(animation?.modelKeyframes ?? [])];
    if (target.kind === 'bone') return [...(animation?.boneTracks.find((track) => track.bone === target.name)?.keyframes ?? [])];
    return [...(this.attachment(target.id)?.perAnimation[animationKey(ref)]?.keyframes ?? [])];
  }

  /** Replaces the keyframes of a target during an animation (call inside `commit`). */
  setKeyframes(target: Target, ref: AnimationRef, keyframes: Keyframe[]): void {
    const animation = findAnimation(this.character, ref);
    if (target.kind === 'model') {
      if (animation !== undefined) animation.modelKeyframes = keyframes;
      return;
    }
    if (target.kind === 'bone') {
      if (animation === undefined) return;
      const track = animation.boneTracks.find((item) => item.bone === target.name);
      if (keyframes.length === 0) animation.boneTracks = animation.boneTracks.filter((item) => item !== track);
      else if (track === undefined) animation.boneTracks.push({ bone: target.name, mode: 'additive', keyframes });
      else track.keyframes = keyframes;
      return;
    }
    const item = this.attachment(target.id);
    if (item === undefined) return;
    const key = animationKey(ref);
    const adjust = item.perAnimation[key];
    if (adjust === undefined) {
      if (keyframes.length > 0) item.perAnimation[key] = { keyframes };
    } else if (keyframes.length === 0 && adjust.visible === undefined) {
      delete item.perAnimation[key];
    } else {
      adjust.keyframes = keyframes;
    }
  }

  issues(): FormatIssue[] {
    const result = parseFormat('character', this.character);
    return result.ok ? [] : result.issues;
  }

  private emit(source: ChangeSource): void {
    for (const listener of this.listeners) listener(source);
  }
}
