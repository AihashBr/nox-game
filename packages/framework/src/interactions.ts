import { interactionZone, type InteractionZone } from '@nox/formats';
import {
  BoxGeometry,
  CylinderGeometry,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Matrix4,
  Object3D,
  Quaternion,
  Vector3,
  type BufferGeometry,
} from 'three';
import { Component } from './component';
import { keyName } from './controls';
import type { Game } from './game';
import type { GameObject } from './game-object';

/** The action the player presses to use what is in front of them. */
export const INTERACT_ACTION = 'interact';

/** Where a zone comes from. */
export interface InteractionSource {
  /** The scene object (a building, or an object with an `Interactable` component). */
  readonly object: GameObject | null;
  /** The furniture item's name (`"bookshelf"`), for zones of furniture. */
  readonly item: string | null;
}

/** A zone known to {@link Interactions}: its data, the 3D object it follows and its state. */
export interface InteractionHandle {
  readonly zone: InteractionZone;
  /** The zone moves with this object (a furniture item or a scene object's node). */
  readonly owner: Object3D;
  readonly source: InteractionSource;
  /** Off: the player cannot use it (e.g. a door already opened, a book already read). */
  enabled: boolean;
  /** Overrides the prompt text (e.g. "Close" after "Open"). */
  label: string | null;
}

/** What a script receives. */
export interface InteractionEvent {
  readonly game: Game;
  readonly handle: InteractionHandle;
  readonly zone: InteractionZone;
  /** The values set on the zone in the editor (`data`). */
  readonly data: InteractionZone['data'];
  readonly owner: Object3D;
  readonly object: GameObject | null;
  readonly item: string | null;
  /** The player's object ({@link Interactions.actor}). */
  readonly actor: Object3D;
  /**
   * Where a character stands or sits to use it, in world space (`rotation`: radians around Y, the
   * direction it faces), or `null` when the zone has no anchor.
   */
  anchor(): { position: Vector3; rotation: number } | null;
}

/**
 * A script that says what happens in interaction zones with its action: put it in
 * `src/game/interactions/<action>.interaction.ts` (default export), e.g. `read-book.interaction.ts`
 * for every zone whose action is `read-book`. Override what you need:
 *
 * ```ts
 * export default class ReadBook extends Interaction {
 *   override label() { return 'Read'; }
 *   override use(event: InteractionEvent) {
 *     console.log('Reading', event.data['book']);
 *   }
 * }
 * ```
 */
export abstract class Interaction {
  private bound: Game | null = null;

  /** The running game (set before any method is called). */
  get game(): Game {
    if (this.bound === null) throw new Error('An interaction script has no game before the game adds it.');
    return this.bound;
  }

  set game(game: Game) {
    this.bound = game;
  }

  /** Prompt text when the zone has no label of its own. */
  label(_event: InteractionEvent): string | null {
    return null;
  }

  /** `false` hides the prompt (e.g. the player lacks a key). */
  canUse(_event: InteractionEvent): boolean {
    return true;
  }

  /** The player walked into the zone. */
  enter(_event: InteractionEvent): void {}

  /** The player walked out of the zone. */
  leave(_event: InteractionEvent): void {}

  /** The player pressed the interact action (or walked in, for zones with `trigger: "enter"`). */
  use(_event: InteractionEvent): void {}
}

export type InteractionClass = new () => Interaction;

/** Zone placement options of {@link Interactions.prompt}. */
export type PromptMode = 'world' | 'screen' | 'none';

interface Live {
  readonly handle: InteractionHandle;
  /** World → zone space, refreshed every frame. */
  readonly inverse: Matrix4;
  readonly matrix: Matrix4;
  inside: boolean;
  helper: LineSegments | null;
}

const UP = new Vector3(0, 1, 0);

/** The zone's own space: the owner's, moved to the zone's position and turned by its rotation. */
function zoneMatrix(handle: InteractionHandle, target: Matrix4): Matrix4 {
  const { zone, owner } = handle;
  const local = new Matrix4().compose(
    new Vector3(...zone.position),
    new Quaternion().setFromAxisAngle(UP, MathUtils.degToRad(zone.rotation)),
    new Vector3(1, 1, 1),
  );
  return target.multiplyMatrices(owner.matrixWorld, local);
}

/** How far below its bottom a zone still counts (uneven ground, a car settling on its springs). */
export const ZONE_FLOOR_TOLERANCE = 0.5;

/**
 * `true` if a point in zone space is inside the zone (also up to {@link ZONE_FLOOR_TOLERANCE}
 * below its bottom).
 */
export function insideZone(zone: Pick<InteractionZone, 'shape' | 'size'>, point: Vector3): boolean {
  const [width, height, depth] = zone.size;
  if (point.y < -ZONE_FLOOR_TOLERANCE || point.y > height) return false;
  if (zone.shape === 'round') return Math.hypot(point.x, point.z) <= width / 2;
  return Math.abs(point.x) <= width / 2 && Math.abs(point.z) <= depth / 2;
}

/** Wireframe of a zone (bottom at y = 0), for editors and debug views. */
export function zoneOutline(zone: Pick<InteractionZone, 'shape' | 'size'>): BufferGeometry {
  const [width, height, depth] = zone.size;
  const solid = zone.shape === 'round' ? new CylinderGeometry(width / 2, width / 2, height, 32, 1, true) : new BoxGeometry(width, height, depth);
  solid.translate(0, height / 2, 0);
  const edges = new EdgesGeometry(solid, zone.shape === 'round' ? 30 : 1);
  solid.dispose();
  return edges;
}

/**
 * Interaction zones of the running game (`game.interactions`): areas on furniture (made in the
 * furniture editor) and on scene objects (`Interactable` component) where the player can do
 * something. Set {@link actor} to the player's object; when it is inside a zone, a prompt shows
 * ("E  Read") and pressing the `interact` action runs the zone's script
 * (`src/game/interactions/<action>.interaction.ts`, a class extending {@link Interaction}) or a
 * handler added with {@link on}. Games can hide the built-in prompt ({@link prompt} = `"none"`) and
 * draw their own from {@link focused}.
 */
export class Interactions {
  /** The player's object: zones are tested against its position. `null`: nothing happens. */
  actor: Object3D | null = null;
  /** Where the prompt shows: above the zone, at the bottom of the screen, or nowhere. */
  prompt: PromptMode = 'world';
  /** Off: no prompts, no scripts. */
  enabled = true;
  /** The action that uses the focused zone. */
  readonly action = INTERACT_ACTION;

  private readonly live: Live[] = [];
  private readonly handlers = new Map<string, Interaction>();
  private readonly warned = new Set<string>();
  private readonly focusListeners = new Set<(handle: InteractionHandle | null) => void>();
  private current: Live | null = null;
  /** The built-in prompt (`null` without a UI layer, e.g. in tests). */
  private readonly ui: { element: HTMLDivElement; key: HTMLSpanElement; label: HTMLSpanElement } | null = null;
  private readonly debugGroup = new Group();
  private notice: { element: HTMLDivElement; timer: ReturnType<typeof setTimeout> | null } | null = null;
  private showZones = false;
  private readonly scratch = { point: new Vector3(), forward: new Vector3(), toItem: new Vector3(), center: new Vector3() };

  constructor(
    private readonly game: Game,
    private readonly uiLayer: HTMLElement | null,
    private readonly scripts: ReadonlyMap<string, InteractionClass> = new Map(),
  ) {
    if (!game.controls.has(INTERACT_ACTION)) game.controls.define(INTERACT_ACTION, { label: 'Interact', keys: ['KeyE'], gamepad: ['B'] });
    if (uiLayer !== null) {
      const element = document.createElement('div');
      element.className = 'nox-interact';
      element.hidden = true;
      const key = document.createElement('span');
      key.className = 'nox-interact-key';
      const label = document.createElement('span');
      label.className = 'nox-interact-label';
      element.append(key, label);
      // Tap or click the prompt to use it (touch screens).
      element.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        this.use();
      });
      uiLayer.append(element);
      this.ui = { element, key, label };
    }
    this.debugGroup.name = 'interaction zones';
  }

  /**
   * Shows a short message to the player (e.g. a script's "The book is about trains."), above the
   * prompt, for `seconds`. A new message replaces the old one. Does nothing without a UI layer.
   */
  notify(text: string, seconds = 3): void {
    if (this.uiLayer === null) return;
    if (this.notice === null) {
      const element = document.createElement('div');
      element.className = 'nox-notice';
      element.setAttribute('role', 'status');
      this.uiLayer.append(element);
      this.notice = { element, timer: null };
    }
    const notice = this.notice;
    notice.element.textContent = text;
    notice.element.hidden = false;
    if (notice.timer !== null) clearTimeout(notice.timer);
    notice.timer = setTimeout(() => {
      notice.element.hidden = true;
      notice.timer = null;
    }, seconds * 1000);
  }

  /** Draws every zone as a wireframe (green: enabled, gray: disabled, yellow: focused). */
  get debug(): boolean {
    return this.showZones;
  }

  set debug(value: boolean) {
    this.showZones = value;
    if (value) this.game.scene.add(this.debugGroup);
    else this.debugGroup.removeFromParent();
  }

  /** Every zone. */
  get zones(): readonly InteractionHandle[] {
    return this.live.map((item) => item.handle);
  }

  /** The zone the prompt is for (the one `interact` uses), or `null`. */
  get focused(): InteractionHandle | null {
    return this.current?.handle ?? null;
  }

  /** Zones the actor is inside now. */
  get inside(): readonly InteractionHandle[] {
    return this.live.filter((item) => item.inside).map((item) => item.handle);
  }

  /** Adds a zone that follows `owner` (validated; defaults filled in). Returns its handle. */
  add(zone: Partial<InteractionZone> & Pick<InteractionZone, 'id' | 'action'>, owner: Object3D, source: Partial<InteractionSource> = {}): InteractionHandle {
    const parsed = interactionZone.safeParse(zone);
    if (!parsed.success) throw new Error(`Interaction zone "${zone.id}": ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
    const data = parsed.data;
    const handle: InteractionHandle = { zone: data, owner, source: { object: source.object ?? null, item: source.item ?? null }, enabled: true, label: null };
    this.live.push({ handle, inverse: new Matrix4(), matrix: new Matrix4(), inside: false, helper: null });
    return handle;
  }

  /** Removes a zone (the actor leaves it first). */
  remove(handle: InteractionHandle): void {
    const index = this.live.findIndex((item) => item.handle === handle);
    if (index < 0) return;
    const [item] = this.live.splice(index, 1);
    if (item === undefined) return;
    if (item.inside && this.actor !== null) this.call(item, 'leave');
    item.helper?.geometry.dispose();
    item.helper?.removeFromParent();
    if (this.current === item) this.setFocus(null);
  }

  /**
   * Handles an action in code instead of (or as well as) a script file. Returns a function that
   * removes it.
   */
  on(action: string, handler: Partial<Pick<Interaction, 'label' | 'canUse' | 'enter' | 'leave' | 'use'>>): () => void {
    const script = Object.assign(Object.create(Interaction.prototype) as Interaction, handler);
    script.game = this.game;
    this.handlers.set(action, script);
    return () => {
      if (this.handlers.get(action) === script) this.handlers.delete(action);
    };
  }

  /** Calls `listener` when the focused zone changes. Returns a function that removes it. */
  onFocus(listener: (handle: InteractionHandle | null) => void): () => void {
    this.focusListeners.add(listener);
    return () => this.focusListeners.delete(listener);
  }

  /** Uses a zone now (default: the focused one), as if the player pressed `interact`. */
  use(handle: InteractionHandle | null = this.focused): void {
    const item = this.live.find((entry) => entry.handle === handle);
    if (item === undefined || this.actor === null || !item.handle.enabled) return;
    this.call(item, 'use');
  }

  /** The text the prompt shows for a zone. */
  labelOf(handle: InteractionHandle): string {
    if (handle.label !== null) return handle.label;
    if (handle.zone.label !== '') return handle.zone.label;
    const actor = this.actor;
    const script = this.script(handle.zone.action);
    if (script !== null && actor !== null) {
      const text = script.label(this.event(handle, actor));
      if (text !== null) return text;
    }
    const words = handle.zone.action.replace(/-/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  /** @internal Called by the game every frame, after the objects' updates. */
  update(_dt: number): void {
    const actor = this.actor;
    const { point, forward, toItem } = this.scratch;
    let best: Live | null = null;
    let bestPriority = -Infinity;
    let bestDistance = Infinity;
    const camera = this.game.camera;
    camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    const actorPosition = actor === null ? null : actor.getWorldPosition(new Vector3());

    for (const item of this.live.slice()) {
      const { handle } = item;
      handle.owner.updateWorldMatrix(true, false);
      zoneMatrix(handle, item.matrix);
      item.inverse.copy(item.matrix).invert();
      const inside = this.enabled && actorPosition !== null && handle.enabled && insideZone(handle.zone, point.copy(actorPosition).applyMatrix4(item.inverse));
      if (inside !== item.inside) {
        item.inside = inside;
        this.call(item, inside ? 'enter' : 'leave');
        if (inside && handle.zone.trigger === 'enter') this.call(item, 'use');
      }
      if (this.showZones) this.drawZone(item);
      if (!item.inside || handle.zone.trigger !== 'press' || actorPosition === null || actor === null) continue;
      if (handle.zone.facing < 180) {
        handle.owner.getWorldPosition(toItem).sub(actorPosition);
        toItem.y = 0;
        if (toItem.lengthSq() > 1e-6 && MathUtils.radToDeg(forward.angleTo(toItem.normalize())) > handle.zone.facing) continue;
      }
      const script = this.script(handle.zone.action);
      if (script !== null && !script.canUse(this.event(handle, actor))) continue;
      const distance = this.scratch.center.setFromMatrixPosition(item.matrix).distanceTo(actorPosition);
      if (handle.zone.priority > bestPriority || (handle.zone.priority === bestPriority && distance < bestDistance)) {
        best = item;
        bestPriority = handle.zone.priority;
        bestDistance = distance;
      }
    }
    if (best !== this.current) this.setFocus(best);
    if (this.current !== null && this.game.controls.wasPressed(INTERACT_ACTION)) this.call(this.current, 'use');
    this.showPrompt();
  }

  /** @internal */
  dispose(): void {
    this.ui?.element.remove();
    if (this.notice !== null) {
      if (this.notice.timer !== null) clearTimeout(this.notice.timer);
      this.notice.element.remove();
    }
    this.debugGroup.removeFromParent();
    for (const item of this.live) item.helper?.geometry.dispose();
    this.live.length = 0;
  }

  private setFocus(item: Live | null): void {
    this.current = item;
    for (const listener of this.focusListeners) listener(item?.handle ?? null);
  }

  private script(action: string): Interaction | null {
    const handler = this.handlers.get(action);
    if (handler !== undefined) return handler;
    const type = this.scripts.get(action);
    if (type === undefined) return null;
    const script = new type();
    script.game = this.game;
    this.handlers.set(action, script);
    return script;
  }

  private event(handle: InteractionHandle, actor: Object3D): InteractionEvent {
    const { zone, owner, source } = handle;
    return {
      game: this.game,
      handle,
      zone,
      data: zone.data,
      owner,
      object: source.object,
      item: source.item,
      actor,
      anchor: () => {
        if (zone.anchor === undefined) return null;
        owner.updateWorldMatrix(true, false);
        const position = new Vector3(...zone.anchor.position).applyMatrix4(owner.matrixWorld);
        const quaternion = owner.getWorldQuaternion(new Quaternion());
        const facing = new Vector3(0, 0, 1).applyAxisAngle(UP, MathUtils.degToRad(zone.anchor.rotation)).applyQuaternion(quaternion);
        return { position, rotation: Math.atan2(facing.x, facing.z) };
      },
    };
  }

  private call(item: Live, method: 'enter' | 'leave' | 'use'): void {
    const actor = this.actor;
    if (actor === null) return;
    const { action } = item.handle.zone;
    const script = this.script(action);
    if (script === null) {
      if (method === 'use' && !this.warned.has(action)) {
        this.warned.add(action);
        console.warn(`Interaction "${action}": no script. Create src/game/interactions/${action}.interaction.ts (a class extending Interaction) or call game.interactions.on("${action}", …).`);
      }
      return;
    }
    script[method](this.event(item.handle, actor));
  }

  private showPrompt(): void {
    const ui = this.ui;
    if (ui === null) return;
    const item = this.current;
    if (item === null || this.prompt === 'none' || !this.enabled) {
      ui.element.hidden = true;
      return;
    }
    const { controls } = this.game;
    const info = controls.action(INTERACT_ACTION);
    const key = controls.device === 'gamepad' ? (info.gamepad[0] ?? '') : controls.device === 'touch' ? 'Tap' : keyName(info.keys[0] ?? '');
    ui.key.textContent = key;
    ui.label.textContent = this.labelOf(item.handle);
    ui.element.hidden = false;
    ui.element.classList.toggle('nox-interact-screen', this.prompt === 'screen');
    if (this.prompt === 'screen') {
      ui.element.style.transform = '';
      return;
    }
    // Above the zone's center, at most 1.6 m up.
    const point = this.scratch.point.set(0, Math.min(item.handle.zone.size[1], 1.6), 0).applyMatrix4(item.matrix);
    point.project(this.game.camera);
    const visible = point.z > -1 && point.z < 1;
    if (!visible) {
      ui.element.hidden = true;
      return;
    }
    const parent = ui.element.parentElement;
    const width = parent?.clientWidth ?? 0;
    const height = parent?.clientHeight ?? 0;
    ui.element.style.transform = `translate(${(point.x * 0.5 + 0.5) * width}px, ${(-point.y * 0.5 + 0.5) * height}px) translate(-50%, -100%)`;
  }

  private drawZone(item: Live): void {
    if (item.helper === null) {
      item.helper = new LineSegments(zoneOutline(item.handle.zone), new LineBasicMaterial({ color: '#3ddc84', depthTest: false, transparent: true }));
      item.helper.renderOrder = 10_000;
      item.helper.matrixAutoUpdate = false;
      this.debugGroup.add(item.helper);
    }
    item.helper.matrix.copy(item.matrix);
    item.helper.matrixWorldNeedsUpdate = true;
    const material = item.helper.material;
    if (material instanceof LineBasicMaterial) material.color.set(item === this.current ? '#ffd166' : item.handle.enabled ? '#3ddc84' : '#888888');
  }
}

/**
 * An interaction zone on a scene object (a door, a sign, a car): when the player is inside, the
 * prompt shows and the `interact` action runs the script of `action`
 * (`src/game/interactions/<action>.interaction.ts`). Furniture gets its zones from the furniture
 * editor instead.
 *
 * - `action`, `label`, `shape` (`"box"` or `"round"`), `size` [width, height, depth] (round:
 *   diameter, height), `offset` [x, y, z] (the bottom center, from the object), `rotation`
 *   (degrees), `trigger` (`"press"` or `"enter"`), `facing` (degrees), `priority`.
 *
 * To use it, a game exposes it as `components/interactable/interactable.component.ts` containing
 * `export { Interactable as default } from '@nox/framework';`
 */
export class Interactable extends Component {
  override properties = {
    action: '',
    label: '',
    shape: 'box',
    size: [2, 2, 2],
    offset: [0, 0, 0],
    rotation: 0,
    trigger: 'press',
    facing: 180,
    priority: 0,
  };

  private handle: InteractionHandle | null = null;

  /** The zone at runtime (`null` before `start()`): turn it off with `zone.enabled = false`. */
  get zone(): InteractionHandle | null {
    return this.handle;
  }

  override start(): void {
    const p = this.properties;
    if (p.action === '') {
      console.warn(`Interactable on "${this.object.name}": set its action.`);
      return;
    }
    const triple = (value: number[], fallback: [number, number, number]): [number, number, number] => [value[0] ?? fallback[0], value[1] ?? fallback[1], value[2] ?? fallback[2]];
    this.handle = this.game.interactions.add(
      {
        id: this.object.name,
        action: p.action,
        label: p.label,
        shape: p.shape === 'round' ? 'round' : 'box',
        size: triple(p.size, [2, 2, 2]),
        position: triple(p.offset, [0, 0, 0]),
        rotation: p.rotation,
        trigger: p.trigger === 'enter' ? 'enter' : 'press',
        facing: p.facing,
        priority: Math.round(p.priority),
      },
      this.node,
      { object: this.object },
    );
  }

  override end(): void {
    if (this.handle !== null) this.game.interactions.remove(this.handle);
    this.handle = null;
  }
}
