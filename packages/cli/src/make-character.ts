import { basename, join } from 'node:path';
import { animationSlots, type AnimationSlot } from '@nox/formats';
import { assetFile, FORMAT_FOLDERS, gameSource, importFile, writeAsset } from './assets';
import { inspectModel } from './gltf';
import type { Project } from './project';

export interface CharacterOptions {
  /** Rigged model in T-pose (copied into `characters/` when it is elsewhere). */
  model: string;
  /** Files with animation clips (one clip or many per file). */
  animations?: readonly string[];
  role?: 'player' | 'npc';
  /** Explicit slots: `{ "idle": "hero-anims.glb#Idle_01" }` (file, then # and the clip name). */
  slots?: Readonly<Record<string, string>>;
}

const LOOPING = new Set<string>(['idle', 'walk-forward', 'walk-backward', 'walk-left', 'walk-right', 'run-forward', 'run-backward', 'run-left', 'run-right', 'crouch-idle', 'crouch-forward', 'crouch-backward', 'crouch-left', 'crouch-right', 'fall', 'aim', 'drive']);
const STANCE = /(^|[^a-z])(rifle|pistol)([^a-z]|$)/;

/** Clip names that say nothing (`mixamo.com`, `Take 001`, `Armature|Action`). */
const GENERIC = /^(mixamo\.com|take ?\d*|armature(\|.*)?|action\d*|animation\d*|clip ?\d*|default|anim)$/i;

/**
 * The animation slot a clip or file name stands for (`Walking Backwards` → walk-backward,
 * `Rifle Run Left` → run-left), or null.
 */
export function slotFor(rawName: string): AnimationSlot | null {
  const name = rawName.toLowerCase().replace(/[_|.-]+/g, ' ');
  const direction = /back(ward)?s?\b|reverse/.test(name) ? 'backward' : /\bleft\b/.test(name) ? 'left' : /\bright\b/.test(name) ? 'right' : 'forward';
  if (/enter|get ?in/.test(name) && /car|vehicle/.test(name)) return 'enter-vehicle';
  if (/exit|get ?out/.test(name) && /car|vehicle/.test(name)) return 'exit-vehicle';
  if (/driv|steer/.test(name)) return 'drive';
  if (/death|dying|\bdie\b|\bdead\b/.test(name)) return 'death';
  if (/\bhit\b|damage|hurt|impact/.test(name)) return 'hit';
  if (/reload/.test(name)) return 'reload';
  if (/shoot|\bfire\b|firing|recoil/.test(name)) return 'shoot';
  if (/punch|melee|attack|slash|swing|kick|strike/.test(name)) return 'melee';
  if (/\bland/.test(name)) return 'land';
  if (/\bfall|falling|in ?air|airborne/.test(name)) return 'fall';
  if (/jump/.test(name)) return 'jump';
  if (/crouch|sneak/.test(name)) return /walk|move|run/.test(name) || direction !== 'forward' ? `crouch-${direction}` : 'crouch-idle';
  if (/aim/.test(name)) return 'aim';
  if (/run|sprint|jog/.test(name)) return `run-${direction}`;
  if (/walk|strafe|move/.test(name)) return `walk-${direction}`;
  if (/idle|stand|breath/.test(name)) return 'idle';
  return null;
}

const kebab = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'clip';

interface Clip {
  file: string;
  clip: string;
  /** Name used to guess the slot: the clip's own, or the file's when the clip name says nothing. */
  label: string;
  fileClips: number;
}

/**
 * Makes a `*.character.json` from a rigged model and animation files: the scale (centimeter
 * models), the capsule from the model's height, and every clip put in an animation slot by its
 * name (weapon clips like "Rifle Walk" go to the `rifle` set). Clips without a slot are kept as
 * custom animations.
 */
export async function makeCharacter(project: Project, game: string, name: string, options: CharacterOptions): Promise<string> {
  const folder = FORMAT_FOLDERS.character;
  const dir = join(gameSource(project, game), folder);
  const model = importFile(project, game, folder, options.model);
  const info = inspectModel(join(dir, model));
  const notes: string[] = [];
  if (info.bones.length === 0) notes.push('The model has no skeleton: animations will not play on it.');
  const tall = info.size[1];
  const scale = tall > 50 ? 0.01 : tall < 0.05 ? 100 : 1;
  if (scale !== 1) notes.push(`The model is ${tall.toFixed(2)} units tall: scale ${scale}.`);
  const height = Math.round(tall * scale * 100) / 100 || 1.8;

  const clips: Clip[] = [];
  const files = [...(options.animations ?? []), ...(info.clips.length > 0 ? [model] : [])];
  for (const source of new Set(files)) {
    const file = importFile(project, game, folder, source);
    const fileClips = inspectModel(join(dir, file)).clips;
    for (const clip of fileClips) {
      const own = GENERIC.test(clip.name.trim()) ? null : clip.name;
      clips.push({ file, clip: clip.name, label: own ?? basename(file).replace(/\.(glb|gltf|fbx)$/i, '').replace(new RegExp(`^${name}[-_ ]?`, 'i'), ''), fileClips: fileClips.length });
    }
    if (fileClips.length === 0) notes.push(`${file} has no animation clips.`);
  }

  const character: {
    animations: Record<string, unknown>;
    customAnimations: Record<string, unknown>;
    stances: Record<string, { animations: Record<string, unknown> }>;
  } = { animations: {}, customAnimations: {}, stances: {} };
  const mapping: string[] = [];
  const entry = (clip: Clip, slot: string): Record<string, unknown> => ({
    file: clip.file,
    ...(clip.fileClips > 1 ? { clip: clip.clip } : {}),
    loop: LOOPING.has(slot),
  });

  const explicit = new Set<string>();
  for (const [slot, ref] of Object.entries(options.slots ?? {})) {
    const [file = '', clipName] = ref.split('#');
    const local = importFile(project, game, folder, file);
    const clip = clips.find((item) => item.file === local && (clipName === undefined || item.clip === clipName));
    if (clip === undefined) throw new Error(`No clip ${clipName === undefined ? '' : `"${clipName}" `}in ${file}. Clips: ${clips.map((item) => `${item.file}#${item.clip}`).join(', ') || '(none)'}.`);
    explicit.add(`${clip.file}#${clip.clip}`);
    const [set, slotName] = slot.includes('/') ? slot.split('/') : [null, slot];
    if (slotName === undefined || !(animationSlots as readonly string[]).includes(slotName)) throw new Error(`Unknown slot "${slot}". Slots: ${animationSlots.join(', ')}.`);
    if (set === null || set === undefined) character.animations[slotName] = entry(clip, slotName);
    else (character.stances[set] ??= { animations: {} }).animations[slotName] = entry(clip, slotName);
    mapping.push(`${slot} ← ${clip.file}#${clip.clip}`);
  }

  for (const clip of clips) {
    if (explicit.has(`${clip.file}#${clip.clip}`)) continue;
    const slot = slotFor(clip.label);
    const stance = STANCE.exec(clip.label.toLowerCase())?.[2];
    const target = stance === undefined ? character.animations : (character.stances[stance] ??= { animations: {} }).animations;
    const key = stance === undefined ? slot : `${stance}/${slot}`;
    if (slot !== null && target[slot] === undefined) {
      target[slot] = entry(clip, slot);
      mapping.push(`${key} ← ${clip.file}${clip.fileClips > 1 ? `#${clip.clip}` : ''}`);
    } else {
      let custom = kebab(clip.label);
      while (character.customAnimations[custom] !== undefined) custom += '-2';
      character.customAnimations[custom] = { ...entry(clip, ''), loop: true };
      mapping.push(`custom "${custom}" ← ${clip.file}${clip.fileClips > 1 ? `#${clip.clip}` : ''}${slot === null ? '' : ` (${key} already taken)`}`);
    }
  }
  if (character.animations['idle'] === undefined) notes.push('No idle animation: the character will stand in its T-pose.');

  const role = options.role ?? 'npc';
  const value = {
    format: 'nox.character',
    version: 1,
    name,
    role,
    model,
    scale,
    height,
    radius: Math.round(Math.min(Math.max(height * 0.19, 0.2), 0.6) * 100) / 100,
    ...character,
    camera: { offset: [0, Math.round(height * 1.1 * 100) / 100, Math.round(height * 2.2 * 100) / 100], lookAtOffset: [0, Math.round(height * 0.83 * 100) / 100, 0] },
    ...(role === 'npc' ? { npc: {} } : {}),
  };
  const written = await writeAsset(project, game, assetFile(project, game, 'character', name), value);
  return [
    `Wrote ${written} (${role}, model ${model}, ${height} m, ${info.bones.length} bones).`,
    mapping.length > 0 ? `Animations:\n  ${mapping.join('\n  ')}` : 'No animations.',
    ...notes,
    'Change a slot with edit_asset (e.g. set "animations.jump.speed"); attachments and keyframes are easier in /editor/character.',
  ].join('\n');
}
