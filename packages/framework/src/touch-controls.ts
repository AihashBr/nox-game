import { clamp, screenGravity, shapeAnalog, tiltAngle, wrapAngle } from './controls-math';
import {
  clampPlacement,
  clampSensitivity,
  type ControlSettings,
  type TouchPlacement,
  type TouchSteering,
} from './controls-settings';

/**
 * Kinds of on-screen controls:
 * - `button`: 1 while touched (`action`),
 * - `joystick`: a virtual stick (`actions.left/right/up/down`, analog),
 * - `steering`: left/right steering drawn according to `touch.steering` (`actions.left/right`).
 */
export type TouchWidgetKind = 'button' | 'joystick' | 'steering';

/** Description of an on-screen control. Added by the framework (e.g. vehicles) or by the game. */
export interface TouchWidgetSpec {
  /** Unique id, also used to save its placement, e.g. `vehicle.steering`. */
  id: string;
  /** Controls are shown by group (`touch.showGroup('vehicle')`), e.g. only while driving. */
  group: string;
  kind: TouchWidgetKind;
  /** Text shown on buttons. */
  label?: string;
  /** Action of a `button`. */
  action?: string;
  /** Actions of a `joystick` or `steering` control. */
  actions?: { left?: string; right?: string; up?: string; down?: string };
  /** Look of a `button`: round (default) or a tall pedal. */
  shape?: 'round' | 'pedal';
  /** Default placement. The player's changes are kept in the settings. */
  placement: TouchPlacement;
}

/** An on-screen control as the game's own settings screen sees it. */
export interface TouchWidgetInfo {
  readonly id: string;
  readonly group: string;
  readonly kind: TouchWidgetKind;
  readonly label: string;
  /** Current placement (the player's, or the default). */
  readonly placement: TouchPlacement;
  readonly defaultPlacement: TouchPlacement;
  /** `true` when the player moved or resized it. */
  readonly custom: boolean;
  /** `true` when it is on screen right now. */
  readonly shown: boolean;
}

/** When on-screen controls are shown: only on touch devices (`auto`), always, or never. */
export type TouchVisibility = 'auto' | 'always' | 'never';

/** Steering wheel rotation that gives full lock, in radians (135°). */
export const WHEEL_FULL_LOCK = (135 * Math.PI) / 180;
/** Phone rotation that gives full lock in `tilt` mode, in radians (35°). */
export const TILT_FULL_LOCK = (35 * Math.PI) / 180;
/** Speed at which a released steering wheel turns back to the center, rad/s. */
const WHEEL_RETURN_SPEED = 8;
/** Small movements ignored by the virtual joystick and the tilt steering. */
const JOYSTICK_DEADZONE = 0.08;
const TILT_DEADZONE = 0.03;

interface WidgetState {
  spec: TouchWidgetSpec;
  element: HTMLElement | null;
  /** Current value of each action of this control, 0…1. */
  readonly values: Map<string, number>;
  wheelAngle: number;
  wheelPointers: number;
  release: () => void;
}

/** What the touch controls need from `Controls`. */
export interface TouchHost {
  /** The touch part of the current settings (owned by `Controls`). */
  settings(): ControlSettings['touch'];
  /** The player is on a touch device right now. */
  touchActive(): boolean;
  /** Called after any change of the settings. */
  changed(): void;
}

interface MotionEventClass {
  requestPermission?: () => Promise<string>;
}

/**
 * On-screen controls for phones and tablets. Reached through `game.controls.touch`.
 *
 * There is no settings screen: the game builds its own and uses this API to change the steering
 * mode, the sensitivity and the placement of every control (or lets the player drag them with
 * `editing = true`). Every control is an element with the class `nox-touch-widget` and a
 * `data-nox-widget="<id>"` attribute, so the game can restyle them with CSS.
 */
export class TouchControls {
  /** When the controls are shown. Default `auto`: only when the player uses a touch screen. */
  private visibilityMode: TouchVisibility = 'auto';
  private editMode = false;
  private readonly widgetStates = new Map<string, WidgetState>();
  private readonly groups = new Map<string, number>();
  private readonly layer: HTMLDivElement | null;
  private gravity: { x: number; y: number } | null = null;
  private tiltNeutral: { x: number; y: number } | null = null;
  private listeningToMotion = false;

  constructor(
    private readonly host: TouchHost,
    container: HTMLElement | null,
  ) {
    if (container === null) {
      this.layer = null;
      return;
    }
    this.layer = document.createElement('div');
    this.layer.className = 'nox-touch';
    this.layer.addEventListener('contextmenu', (event) => event.preventDefault());
    container.append(this.layer);
  }

  /** The layer holding the on-screen controls (`null` without a page, e.g. in tests). */
  get element(): HTMLElement | null {
    return this.layer;
  }

  // --- Settings -----------------------------------------------------------------------------

  /** How the player steers: `buttons`, `joystick`, `wheel` or `tilt`. */
  get steering(): TouchSteering {
    return this.host.settings().steering;
  }

  set steering(mode: TouchSteering) {
    if (mode === this.steering) return;
    this.host.settings().steering = mode;
    this.rebuild('steering');
    this.host.changed();
  }

  /** Response curve of the joystick, steering wheel and tilt (0.25…4, 1 = linear). */
  get sensitivity(): number {
    return this.host.settings().sensitivity;
  }

  set sensitivity(value: number) {
    this.host.settings().sensitivity = clampSensitivity(value);
    this.host.changed();
  }

  get visibility(): TouchVisibility {
    return this.visibilityMode;
  }

  /** `auto` (touch devices only), `always` (e.g. to test on a computer) or `never`. */
  set visibility(mode: TouchVisibility) {
    this.visibilityMode = mode;
    this.refresh();
  }

  get editing(): boolean {
    return this.editMode;
  }

  /**
   * Layout mode: the controls are shown (whatever the device) and dragging one moves it instead
   * of pressing it. Turn it on from the game's own settings screen; turn it off to play again.
   */
  set editing(on: boolean) {
    this.editMode = on;
    this.releaseAll();
    this.refresh();
  }

  // --- Controls -----------------------------------------------------------------------------

  /** Every control, with its current placement. */
  get widgets(): readonly TouchWidgetInfo[] {
    return [...this.widgetStates.values()].map((state) => this.info(state));
  }

  widget(id: string): TouchWidgetInfo | undefined {
    const state = this.widgetStates.get(id);
    return state === undefined ? undefined : this.info(state);
  }

  /** Adds an on-screen control, or replaces the one with the same id. */
  add(spec: TouchWidgetSpec): void {
    const existing = this.widgetStates.get(spec.id);
    if (existing !== undefined) {
      existing.release();
      existing.element?.remove();
    }
    const state: WidgetState = {
      spec: { ...spec, placement: clampPlacement(spec.placement) },
      element: null,
      values: new Map(),
      wheelAngle: 0,
      wheelPointers: 0,
      release: () => undefined,
    };
    this.widgetStates.set(spec.id, state);
    this.build(state);
    this.refresh();
  }

  /** `true` if a control with this id exists. */
  has(id: string): boolean {
    return this.widgetStates.has(id);
  }

  remove(id: string): void {
    const state = this.widgetStates.get(id);
    if (state === undefined) return;
    state.release();
    state.element?.remove();
    this.widgetStates.delete(id);
  }

  /** Moves and/or resizes a control. Saved in the settings. */
  place(id: string, placement: Partial<TouchPlacement>): void {
    const state = this.widgetStates.get(id);
    const current = state === undefined ? this.host.settings().layout[id] : this.placementOf(state);
    if (current === undefined) throw new Error(`Unknown on-screen control "${id}".`);
    this.host.settings().layout[id] = clampPlacement({ ...current, ...placement });
    if (state !== undefined) this.applyPlacement(state);
    this.host.changed();
  }

  /** Puts one control (or all of them) back where the game placed it. */
  resetLayout(id?: string): void {
    const { layout } = this.host.settings();
    for (const key of id === undefined ? Object.keys(layout) : [id]) delete layout[key];
    for (const state of this.widgetStates.values()) this.applyPlacement(state);
    this.host.changed();
  }

  /** Shows the controls of a group. Calls are counted: hide it as many times as you show it. */
  showGroup(group: string): void {
    this.groups.set(group, (this.groups.get(group) ?? 0) + 1);
    this.refresh();
  }

  hideGroup(group: string): void {
    const count = (this.groups.get(group) ?? 0) - 1;
    if (count <= 0) this.groups.delete(group);
    else this.groups.set(group, count);
    this.refresh();
  }

  isGroupShown(group: string): boolean {
    return (this.groups.get(group) ?? 0) > 0;
  }

  // --- Tilt ---------------------------------------------------------------------------------

  /**
   * Asks for the motion sensor (iPhone and iPad only ask once, and only from a tap or click
   * handler). Call it from the button that chooses `tilt` steering. Resolves `true` if allowed.
   */
  async requestTiltPermission(): Promise<boolean> {
    if (typeof DeviceMotionEvent === 'undefined') return false;
    const request = (DeviceMotionEvent as unknown as MotionEventClass).requestPermission;
    if (request === undefined) return true;
    try {
      return (await request.call(DeviceMotionEvent)) === 'granted';
    } catch {
      return false;
    }
  }

  /** The way the player holds the phone right now becomes "straight" for `tilt` steering. */
  calibrateTilt(): void {
    if (this.gravity !== null) this.tiltNeutral = screenGravity(this.gravity, this.screenAngle());
  }

  /** "Straight" is the phone held level again. */
  resetTiltCalibration(): void {
    this.tiltNeutral = null;
  }

  /** @internal Feeds an accelerometer reading (used by the motion listener and by tests). */
  setGravity(gravity: { x: number; y: number }): void {
    this.gravity = gravity;
  }

  // --- Values -------------------------------------------------------------------------------

  /** Value of an action from the on-screen controls, 0…1 (0 while they are hidden). */
  value(action: string): number {
    let result = 0;
    for (const state of this.widgetStates.values()) {
      if (!this.isShown(state) || this.editMode) continue;
      result = Math.max(result, state.values.get(action) ?? 0);
      if (state.spec.kind === 'steering' && this.steering === 'tilt') {
        result = Math.max(result, this.tiltValue(state, action));
      }
    }
    return result;
  }

  /** @internal Called every frame by `Controls`. */
  update(dt: number): void {
    for (const state of this.widgetStates.values()) {
      if (state.spec.kind !== 'steering' || this.steering !== 'wheel') continue;
      if (state.wheelPointers === 0 && state.wheelAngle !== 0) {
        const step = WHEEL_RETURN_SPEED * dt;
        state.wheelAngle = Math.abs(state.wheelAngle) <= step ? 0 : state.wheelAngle - Math.sign(state.wheelAngle) * step;
        this.setWheel(state, state.wheelAngle);
      }
    }
  }

  /** @internal Shows or hides the controls after the device or the groups changed. */
  refresh(): void {
    if (this.steering === 'tilt' && this.anyShownSteering()) this.listenToMotion();
    for (const state of this.widgetStates.values()) {
      const shown = this.isShown(state);
      if (!shown) state.release();
      if (state.element === null) continue;
      state.element.style.display = shown && !(state.spec.kind === 'steering' && this.steering === 'tilt') ? '' : 'none';
      state.element.classList.toggle('nox-touch-editing', this.editMode);
    }
  }

  /** @internal */
  releaseAll(): void {
    for (const state of this.widgetStates.values()) state.release();
  }

  /** @internal Rebuilds every control after the settings were replaced. */
  reload(): void {
    for (const state of this.widgetStates.values()) this.build(state);
    this.refresh();
  }

  /** @internal */
  dispose(): void {
    this.releaseAll();
    if (this.listeningToMotion) window.removeEventListener('devicemotion', this.onMotion);
    this.layer?.remove();
  }

  // --- Internals ----------------------------------------------------------------------------

  private info(state: WidgetState): TouchWidgetInfo {
    return {
      id: state.spec.id,
      group: state.spec.group,
      kind: state.spec.kind,
      label: state.spec.label ?? state.spec.id,
      placement: this.placementOf(state),
      defaultPlacement: { ...state.spec.placement },
      custom: Object.hasOwn(this.host.settings().layout, state.spec.id),
      shown: this.isShown(state),
    };
  }

  private placementOf(state: WidgetState): TouchPlacement {
    return { ...(this.host.settings().layout[state.spec.id] ?? state.spec.placement) };
  }

  private isShown(state: WidgetState): boolean {
    if (!this.isGroupShown(state.spec.group)) return false;
    if (this.editMode) return true;
    if (this.visibilityMode === 'never') return false;
    return this.visibilityMode === 'always' || this.host.touchActive();
  }

  private anyShownSteering(): boolean {
    return [...this.widgetStates.values()].some((state) => state.spec.kind === 'steering' && this.isShown(state));
  }

  private tiltValue(state: WidgetState, action: string): number {
    if (this.gravity === null) return 0;
    const angle = tiltAngle(this.gravity, this.screenAngle(), this.tiltNeutral);
    const steer = shapeAnalog(clamp(angle / TILT_FULL_LOCK, -1, 1), TILT_DEADZONE, this.sensitivity);
    const { left, right } = state.spec.actions ?? {};
    if (action === right) return Math.max(0, steer);
    if (action === left) return Math.max(0, -steer);
    return 0;
  }

  private screenAngle(): number {
    return typeof screen === 'undefined' ? 0 : (screen.orientation?.angle ?? 0);
  }

  private listenToMotion(): void {
    if (this.listeningToMotion || typeof window === 'undefined') return;
    this.listeningToMotion = true;
    window.addEventListener('devicemotion', this.onMotion);
  }

  private readonly onMotion = (event: DeviceMotionEvent): void => {
    const gravity = event.accelerationIncludingGravity;
    if (gravity === null || gravity.x === null || gravity.y === null) return;
    this.gravity = { x: gravity.x, y: gravity.y };
  };

  private rebuild(kind: TouchWidgetKind): void {
    for (const state of this.widgetStates.values()) {
      if (state.spec.kind === kind) this.build(state);
    }
    this.refresh();
  }

  private applyPlacement(state: WidgetState): void {
    const element = state.element;
    if (element === null) return;
    const { x, y, size } = this.placementOf(state);
    element.style.left = `${x * 100}%`;
    element.style.top = `${y * 100}%`;
    const { width, height } = this.boxSize(state, size);
    element.style.width = `${width}px`;
    element.style.height = `${height}px`;
  }

  private boxSize(state: WidgetState, size: number): { width: number; height: number } {
    if (state.spec.kind === 'steering' && this.steering === 'buttons') return { width: size * 2.2, height: size };
    if (state.spec.kind === 'button' && state.spec.shape === 'pedal') return { width: size * 0.6, height: size };
    return { width: size, height: size };
  }

  /** (Re)creates the element of a control for its kind and the current steering mode. */
  private build(state: WidgetState): void {
    state.release();
    state.values.clear();
    state.wheelAngle = 0;
    state.wheelPointers = 0;
    state.element?.remove();
    state.element = null;
    if (this.layer === null) return;

    const element = document.createElement('div');
    element.className = `nox-touch-widget nox-touch-${state.spec.kind}`;
    element.dataset['noxWidget'] = state.spec.id;
    state.element = element;
    const releases: (() => void)[] = [];
    state.release = () => {
      for (const release of releases) release();
      state.values.clear();
    };

    const { spec } = state;
    const actions = spec.actions ?? {};
    if (spec.kind === 'button') {
      element.classList.add(spec.shape === 'pedal' ? 'nox-touch-pedal' : 'nox-touch-round');
      element.textContent = spec.label ?? '';
      releases.push(this.pressable(element, state, spec.action));
    } else if (spec.kind === 'joystick' || this.steering === 'joystick') {
      element.classList.add('nox-touch-stick');
      releases.push(this.joystick(element, state, actions, spec.kind === 'steering'));
    } else if (this.steering === 'wheel') {
      element.classList.add('nox-touch-wheel');
      releases.push(this.wheel(element, state));
    } else {
      element.classList.add('nox-touch-arrows');
      for (const [side, action] of [
        ['left', actions.left],
        ['right', actions.right],
      ] as const) {
        const button = document.createElement('div');
        button.className = `nox-touch-arrow nox-touch-arrow-${side}`;
        button.textContent = side === 'left' ? '◀' : '▶';
        element.append(button);
        releases.push(this.pressable(button, state, action));
      }
    }

    releases.push(this.draggable(element, state));
    this.applyPlacement(state);
    this.layer.append(element);
  }

  /** Captures every pointer that starts on `element`; returns a function that forgets them. */
  private pointerTracker(
    element: HTMLElement,
    handlers: {
      down: (event: PointerEvent, rect: DOMRect) => void;
      move?: (event: PointerEvent, rect: DOMRect) => void;
      up: (pointers: number) => void;
    },
  ): () => void {
    const pointers = new Map<number, DOMRect>();
    element.addEventListener('pointerdown', (event) => {
      if (this.editMode) return;
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
      const rect = element.getBoundingClientRect();
      pointers.set(event.pointerId, rect);
      element.classList.add('nox-touch-active');
      handlers.down(event, rect);
    });
    element.addEventListener('pointermove', (event) => {
      const rect = pointers.get(event.pointerId);
      if (rect !== undefined) handlers.move?.(event, rect);
    });
    const end = (event: PointerEvent): void => {
      if (!pointers.delete(event.pointerId)) return;
      if (pointers.size === 0) element.classList.remove('nox-touch-active');
      handlers.up(pointers.size);
    };
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
    element.addEventListener('lostpointercapture', end);
    return () => {
      pointers.clear();
      element.classList.remove('nox-touch-active');
      handlers.up(0);
    };
  }

  private pressable(element: HTMLElement, state: WidgetState, action: string | undefined): () => void {
    return this.pointerTracker(element, {
      down: () => {
        if (action !== undefined) state.values.set(action, 1);
      },
      up: (pointers) => {
        if (pointers === 0 && action !== undefined) state.values.set(action, 0);
      },
    });
  }

  private joystick(
    element: HTMLElement,
    state: WidgetState,
    actions: NonNullable<TouchWidgetSpec['actions']>,
    horizontalOnly: boolean,
  ): () => void {
    const knob = document.createElement('div');
    knob.className = 'nox-touch-knob';
    element.append(knob);
    const set = (x: number, y: number): void => {
      knob.style.transform = `translate(calc(-50% + ${x * 50}%), calc(-50% + ${y * 50}%))`;
      const sx = shapeAnalog(x, JOYSTICK_DEADZONE, this.sensitivity);
      const sy = shapeAnalog(y, JOYSTICK_DEADZONE, this.sensitivity);
      if (actions.left !== undefined) state.values.set(actions.left, Math.max(0, -sx));
      if (actions.right !== undefined) state.values.set(actions.right, Math.max(0, sx));
      if (actions.up !== undefined) state.values.set(actions.up, Math.max(0, -sy));
      if (actions.down !== undefined) state.values.set(actions.down, Math.max(0, sy));
    };
    const move = (event: PointerEvent, rect: DOMRect): void => {
      const radius = rect.width / 2;
      let x = (event.clientX - (rect.left + radius)) / radius;
      let y = horizontalOnly ? 0 : (event.clientY - (rect.top + rect.height / 2)) / radius;
      const length = Math.hypot(x, y);
      if (length > 1) {
        x /= length;
        y /= length;
      }
      set(x, y);
    };
    return this.pointerTracker(element, { down: move, move, up: (pointers) => pointers === 0 && set(0, 0) });
  }

  private wheel(element: HTMLElement, state: WidgetState): () => void {
    const rim = document.createElement('div');
    rim.className = 'nox-touch-wheel-rim';
    element.append(rim);
    let last = 0;
    const angleOf = (event: PointerEvent, rect: DOMRect): number =>
      Math.atan2(event.clientY - (rect.top + rect.height / 2), event.clientX - (rect.left + rect.width / 2));
    return this.pointerTracker(element, {
      down: (event, rect) => {
        state.wheelPointers += 1;
        last = angleOf(event, rect);
      },
      move: (event, rect) => {
        const now = angleOf(event, rect);
        this.setWheel(state, clamp(state.wheelAngle + wrapAngle(now - last), -WHEEL_FULL_LOCK, WHEEL_FULL_LOCK));
        last = now;
      },
      up: (pointers) => {
        state.wheelPointers = pointers;
      },
    });
  }

  /** Turns the on-screen wheel (clockwise = right) and updates the steering values. */
  private setWheel(state: WidgetState, angle: number): void {
    state.wheelAngle = angle;
    const rim = state.element?.firstElementChild;
    if (rim instanceof HTMLElement) rim.style.transform = `rotate(${angle}rad)`;
    const steer = shapeAnalog(angle / WHEEL_FULL_LOCK, 0, this.sensitivity);
    const { left, right } = state.spec.actions ?? {};
    if (left !== undefined) state.values.set(left, Math.max(0, -steer));
    if (right !== undefined) state.values.set(right, Math.max(0, steer));
  }

  /** In layout mode, dragging a control moves it. */
  private draggable(element: HTMLElement, state: WidgetState): () => void {
    let dragging: number | null = null;
    let grab = { x: 0, y: 0 };
    element.addEventListener(
      'pointerdown',
      (event) => {
        if (!this.editMode || this.layer === null) return;
        event.preventDefault();
        event.stopPropagation();
        element.setPointerCapture(event.pointerId);
        const rect = element.getBoundingClientRect();
        grab = { x: event.clientX - (rect.left + rect.width / 2), y: event.clientY - (rect.top + rect.height / 2) };
        dragging = event.pointerId;
      },
      { capture: true },
    );
    element.addEventListener('pointermove', (event) => {
      if (dragging !== event.pointerId || this.layer === null) return;
      const area = this.layer.getBoundingClientRect();
      const { size } = this.placementOf(state);
      this.host.settings().layout[state.spec.id] = clampPlacement({
        x: (event.clientX - grab.x - area.left) / Math.max(1, area.width),
        y: (event.clientY - grab.y - area.top) / Math.max(1, area.height),
        size,
      });
      this.applyPlacement(state);
    });
    const end = (event: PointerEvent): void => {
      if (dragging !== event.pointerId) return;
      dragging = null;
      this.host.changed();
    };
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
    return () => {
      dragging = null;
    };
  }
}
