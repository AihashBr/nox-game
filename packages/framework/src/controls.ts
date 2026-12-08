import {
  clampDeadzone,
  clampSensitivity,
  defaultControlSettings,
  sanitizeControlSettings,
  type ControlDevice,
  type ControlSettings,
} from './controls-settings';
import { isGamepadActive, readGamepadInput, strongestGamepadInput, type GamepadInput, type GamepadState } from './gamepad';
import type { Input } from './input';
import { TouchControls } from './touch-controls';

/** Default bindings of an action. The player can change them; see {@link Controls}. */
export interface ActionDefinition {
  /** Name shown to the player in the game's settings screen, e.g. "Accelerate". */
  label?: string;
  /** Keys, as `KeyboardEvent.code`: `"KeyW"`, `"ArrowUp"`, `"Space"`… */
  keys?: readonly string[];
  /** Gamepad buttons or stick directions: `"RT"`, `"A"`, `"LeftStickLeft"`… */
  gamepad?: readonly GamepadInput[];
}

/** An action as the game's settings screen sees it. */
export interface ActionInfo {
  readonly name: string;
  readonly label: string;
  readonly keys: readonly string[];
  readonly gamepad: readonly GamepadInput[];
  readonly defaultKeys: readonly string[];
  readonly defaultGamepad: readonly GamepadInput[];
}

export interface ControlsOptions {
  /** Keyboard state (`game.input`). */
  input: Input;
  /** Where keyboard and pointer events are listened to (normally `window`). */
  target: EventTarget;
  /** Element the on-screen controls are drawn into; `null` for none (tests, tools). */
  container: HTMLElement | null;
  /** Reads the connected gamepads. Default: `navigator.getGamepads()`. */
  getGamepads?: () => readonly (GamepadState | null)[];
  /** Device in use before the player touches anything. Default: guessed from the screen. */
  initialDevice?: ControlDevice;
}

interface Defined {
  label: string;
  keys: readonly string[];
  gamepad: readonly GamepadInput[];
}

/** Value at which an analog action counts as "down". */
const DOWN_THRESHOLD = 0.5;

/** Settings of a device that maps actions to its inputs (keyboard keys or gamepad inputs). */
abstract class Bindings<T extends string> {
  constructor(protected readonly controls: Controls) {}

  /** Inputs bound to an action (the player's, or the defaults). */
  get(action: string): readonly T[] {
    return this.overrides()[action] ?? this.defaults(this.controls.definition(action));
  }

  /** Binds an action to these inputs (replacing its current ones). Saved in the settings. */
  set(action: string, inputs: readonly T[]): void {
    this.controls.definition(action);
    this.overrides()[action] = [...new Set(inputs)];
    this.controls.notifyChange();
  }

  /** Puts one action (or every action) back to its default inputs. */
  reset(action?: string): void {
    const overrides = this.overrides();
    for (const key of action === undefined ? Object.keys(overrides) : [action]) delete overrides[key];
    this.controls.notifyChange();
  }

  /** `true` when the player changed this action's inputs. */
  isCustom(action: string): boolean {
    return Object.hasOwn(this.overrides(), action);
  }

  /** Actions currently bound to an input (to warn about, or swap, conflicts). */
  actionsUsing(input: T): string[] {
    return this.controls.actions.filter((action) => this.get(action.name).includes(input)).map((action) => action.name);
  }

  protected abstract overrides(): Record<string, T[]>;
  protected abstract defaults(definition: Defined): readonly T[];
}

/** Keyboard bindings: `game.controls.keyboard`. */
export class KeyboardBindings extends Bindings<string> {
  private pending: ((code: string | null) => void) | null = null;

  /** `true` while {@link capture} waits for a key. */
  get capturing(): boolean {
    return this.pending !== null;
  }

  /**
   * Waits for the next key the player presses and resolves with its code (e.g. `"KeyQ"`), for
   * a "press a key" remapping screen. Resolves `null` if `signal` aborts first. While waiting,
   * every action reads 0. The game decides what to do with the key (e.g. `Escape` to cancel).
   */
  capture(options: { signal?: AbortSignal } = {}): Promise<string | null> {
    this.pending?.(null);
    return new Promise((resolve) => {
      const finish = (code: string | null): void => {
        this.pending = null;
        options.signal?.removeEventListener('abort', abort);
        resolve(code);
      };
      const abort = (): void => finish(null);
      if (options.signal?.aborted === true) {
        resolve(null);
        return;
      }
      options.signal?.addEventListener('abort', abort);
      this.pending = finish;
    });
  }

  /** @internal */
  offer(code: string): boolean {
    if (this.pending === null) return false;
    this.pending(code);
    return true;
  }

  protected overrides(): Record<string, string[]> {
    return this.controls.settingsRef.keyboard;
  }

  protected defaults(definition: Defined): readonly string[] {
    return definition.keys;
  }
}

/** Gamepad bindings and settings: `game.controls.gamepad`. */
export class GamepadBindings extends Bindings<GamepadInput> {
  private pending: ((input: GamepadInput | null) => void) | null = null;
  private waitingForRelease = false;
  /** @internal Connected gamepads, read every frame. */
  pads: GamepadState[] = [];

  /** `true` if at least one gamepad is connected (browsers only report it after a button press). */
  get connected(): boolean {
    return this.pads.length > 0;
  }

  /** Response curve of sticks and triggers (0.25…4, 1 = linear, higher = reacts more to small moves). */
  get sensitivity(): number {
    return this.controls.settingsRef.gamepad.sensitivity;
  }

  set sensitivity(value: number) {
    this.controls.settingsRef.gamepad.sensitivity = clampSensitivity(value);
    this.controls.notifyChange();
  }

  /** Stick movement ignored around the center (0…0.9), for worn sticks that drift. */
  get deadzone(): number {
    return this.controls.settingsRef.gamepad.deadzone;
  }

  set deadzone(value: number) {
    this.controls.settingsRef.gamepad.deadzone = clampDeadzone(value);
    this.controls.notifyChange();
  }

  /** `true` while {@link capture} waits for an input. */
  get capturing(): boolean {
    return this.pending !== null;
  }

  /**
   * Waits until every button is released, then resolves with the next button or stick direction
   * the player uses (e.g. `"RB"`, `"LeftStickUp"`). Resolves `null` if `signal` aborts first.
   */
  capture(options: { signal?: AbortSignal } = {}): Promise<GamepadInput | null> {
    this.pending?.(null);
    return new Promise((resolve) => {
      const finish = (input: GamepadInput | null): void => {
        this.pending = null;
        options.signal?.removeEventListener('abort', abort);
        resolve(input);
      };
      const abort = (): void => finish(null);
      if (options.signal?.aborted === true) {
        resolve(null);
        return;
      }
      options.signal?.addEventListener('abort', abort);
      this.waitingForRelease = true;
      this.pending = finish;
    });
  }

  /** @internal Called every frame after the pads were read. */
  updateCapture(): void {
    if (this.pending === null) return;
    const pressed = this.pads.map(strongestGamepadInput).find((input) => input !== null) ?? null;
    if (this.waitingForRelease) {
      if (pressed === null) this.waitingForRelease = false;
      return;
    }
    if (pressed !== null) this.pending(pressed);
  }

  /** @internal Value of an input on any connected gamepad, after dead zone and sensitivity. */
  read(input: GamepadInput): number {
    let result = 0;
    for (const pad of this.pads) result = Math.max(result, readGamepadInput(pad, input, this.deadzone, this.sensitivity));
    return result;
  }

  protected overrides(): Record<string, GamepadInput[]> {
    return this.controls.settingsRef.gamepad.bindings;
  }

  protected defaults(definition: Defined): readonly GamepadInput[] {
    return definition.gamepad;
  }
}

function defaultGetGamepads(): readonly (GamepadState | null)[] {
  return typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
}

function guessDevice(): ControlDevice {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 'touch' : 'keyboard';
}

/**
 * Player controls for every device: keyboard (computer), gamepad and touch screen (phone,
 * tablet). Reached through `game.controls`.
 *
 * Game code reads **actions** (named values from 0 to 1), never devices:
 *
 * ```ts
 * controls.define('jump', { label: 'Jump', keys: ['Space'], gamepad: ['A'] });
 * if (this.game.controls.wasPressed('jump')) …
 * const steer = this.game.controls.axis('vehicle.steer-left', 'vehicle.steer-right'); // -1…1
 * ```
 *
 * There is no settings menu: each game builds its own screen with this API (remap keys and
 * gamepad buttons, gamepad and touch sensitivity, touch steering mode, placement of the on-screen
 * controls) and saves the result with {@link settings} / {@link applySettings} or {@link persist}.
 */
export class Controls {
  readonly keyboard: KeyboardBindings;
  readonly gamepad: GamepadBindings;
  readonly touch: TouchControls;

  /** @internal The live settings object (bindings, sensitivities, layout). */
  settingsRef: ControlSettings = defaultControlSettings();

  private readonly definitions = new Map<string, Defined>();
  private readonly current = new Map<string, number>();
  /** Keys captured for remapping: ignored until released, so they do not also trigger actions. */
  private readonly suppressed = new Set<string>();
  private readonly pressed = new Set<string>();
  private readonly released = new Set<string>();
  private readonly changeListeners = new Set<(settings: ControlSettings) => void>();
  private readonly deviceListeners = new Set<(device: ControlDevice) => void>();
  private readonly getGamepads: () => readonly (GamepadState | null)[];
  private activeDevice: ControlDevice;
  private storageKey: string | null = null;

  constructor(private readonly options: ControlsOptions) {
    this.keyboard = new KeyboardBindings(this);
    this.gamepad = new GamepadBindings(this);
    this.getGamepads = options.getGamepads ?? defaultGetGamepads;
    this.activeDevice = options.initialDevice ?? guessDevice();
    this.touch = new TouchControls(
      {
        settings: () => this.settingsRef.touch,
        touchActive: () => this.activeDevice === 'touch',
        changed: () => this.notifyChange(),
      },
      options.container,
    );
    options.target.addEventListener('keydown', this.onKeyDown, { capture: true });
    options.target.addEventListener('pointerdown', this.onPointerDown, { capture: true });
    options.target.addEventListener('blur', this.onBlur);
  }

  // --- Actions ------------------------------------------------------------------------------

  /**
   * Declares an action and its default bindings. Calling it again for an existing action
   * changes its defaults (the player's own bindings are kept).
   */
  define(name: string, definition: ActionDefinition = {}): void {
    this.definitions.set(name, {
      label: definition.label ?? name,
      keys: [...(definition.keys ?? [])],
      gamepad: [...(definition.gamepad ?? [])],
    });
  }

  /** `true` if the action was defined. */
  has(name: string): boolean {
    return this.definitions.has(name);
  }

  /** Every defined action with its current bindings (for a settings screen). */
  get actions(): readonly ActionInfo[] {
    return [...this.definitions.keys()].map((name) => this.action(name));
  }

  action(name: string): ActionInfo {
    const definition = this.definition(name);
    return {
      name,
      label: definition.label,
      keys: this.keyboard.get(name),
      gamepad: this.gamepad.get(name),
      defaultKeys: definition.keys,
      defaultGamepad: definition.gamepad,
    };
  }

  /** Current value of an action, 0…1 (analog with sticks, triggers, the touch joystick, wheel and tilt). */
  value(name: string): number {
    this.definition(name);
    return this.current.get(name) ?? 0;
  }

  /** `true` while the action is held (value ≥ 0.5). */
  isDown(name: string): boolean {
    return this.value(name) >= DOWN_THRESHOLD;
  }

  /** `true` only in the frame the action was pressed. */
  wasPressed(name: string): boolean {
    this.definition(name);
    return this.pressed.has(name);
  }

  /** `true` only in the frame the action was released. */
  wasReleased(name: string): boolean {
    this.definition(name);
    return this.released.has(name);
  }

  /** `value(positive) - value(negative)`: -1…1, e.g. `axis('steer-left', 'steer-right')`. */
  axis(negative: string, positive: string): number {
    return this.value(positive) - this.value(negative);
  }

  // --- Device -------------------------------------------------------------------------------

  /** The device the player used last: `keyboard`, `gamepad` or `touch`. */
  get device(): ControlDevice {
    return this.activeDevice;
  }

  /** Calls `listener` whenever the player switches device. Returns a function that removes it. */
  onDeviceChange(listener: (device: ControlDevice) => void): () => void {
    this.deviceListeners.add(listener);
    return () => this.deviceListeners.delete(listener);
  }

  // --- Settings -----------------------------------------------------------------------------

  /** A copy of the player's settings, as plain JSON. */
  get settings(): ControlSettings {
    return structuredClone(this.settingsRef);
  }

  /** Replaces the settings (invalid or unknown parts are ignored, see `sanitizeControlSettings`). */
  applySettings(settings: unknown): void {
    this.settingsRef = sanitizeControlSettings(settings);
    this.touch.reload();
    this.notifyChange();
  }

  /** Back to the defaults (bindings, sensitivities, steering mode and layout). */
  resetSettings(): void {
    this.applySettings(defaultControlSettings());
  }

  /** Calls `listener` after every change of the settings. Returns a function that removes it. */
  onChange(listener: (settings: ControlSettings) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  /**
   * Loads the settings saved in the browser (`localStorage`) under `key` and saves them again
   * after every change. Call it once when the game starts.
   */
  persist(key = 'nox-controls'): void {
    this.storageKey = key;
    try {
      const saved = localStorage.getItem(key);
      if (saved !== null) this.applySettings(JSON.parse(saved) as unknown);
    } catch {
      // Storage disabled (private mode) or corrupt data: keep the defaults.
    }
  }

  // --- Frame --------------------------------------------------------------------------------

  /** @internal Called by the game at the start of every frame. */
  update(dt: number): void {
    this.gamepad.pads = this.getGamepads().filter((pad): pad is GamepadState => pad !== null && pad.connected);
    if (this.activeDevice !== 'gamepad' && this.gamepad.pads.some(isGamepadActive)) {
      this.setDevice('gamepad');
    }
    this.gamepad.updateCapture();
    this.touch.update(dt);

    this.pressed.clear();
    this.released.clear();
    const capturing = this.keyboard.capturing || this.gamepad.capturing;
    const { input } = this.options;
    for (const code of this.suppressed) if (!input.isDown(code)) this.suppressed.delete(code);
    const keyDown = (code: string): boolean => input.isDown(code) && !this.suppressed.has(code);
    for (const name of this.definitions.keys()) {
      const before = this.current.get(name) ?? 0;
      const keys = this.keyboard.get(name);
      let now = 0;
      if (!capturing) {
        if (keys.some(keyDown)) now = 1;
        for (const gamepadInput of this.gamepad.get(name)) now = Math.max(now, this.gamepad.read(gamepadInput));
        now = Math.max(now, this.touch.value(name));
      }
      this.current.set(name, now);
      const tapped = !capturing && keys.some((code) => input.wasPressed(code) && !this.suppressed.has(code));
      if ((before < DOWN_THRESHOLD && now >= DOWN_THRESHOLD) || tapped) this.pressed.add(name);
      if (before >= DOWN_THRESHOLD && now < DOWN_THRESHOLD) this.released.add(name);
    }
  }

  /** @internal */
  dispose(): void {
    const { target } = this.options;
    target.removeEventListener('keydown', this.onKeyDown, { capture: true });
    target.removeEventListener('pointerdown', this.onPointerDown, { capture: true });
    target.removeEventListener('blur', this.onBlur);
    this.touch.dispose();
  }

  /** @internal */
  definition(name: string): Defined {
    const definition = this.definitions.get(name);
    if (definition === undefined) {
      throw new Error(`Unknown action "${name}". Declare it first with game.controls.define("${name}", …).`);
    }
    return definition;
  }

  /** @internal */
  notifyChange(): void {
    if (this.storageKey !== null) {
      try {
        localStorage.setItem(this.storageKey, JSON.stringify(this.settingsRef));
      } catch {
        // Storage full or disabled: the settings still apply to this session.
      }
    }
    const settings = this.settings;
    for (const listener of this.changeListeners) listener(settings);
  }

  private setDevice(device: ControlDevice): void {
    if (device === this.activeDevice) return;
    this.activeDevice = device;
    this.touch.refresh();
    for (const listener of this.deviceListeners) listener(device);
  }

  private readonly onKeyDown = (event: Event): void => {
    const code = (event as KeyboardEvent).code;
    if (this.keyboard.offer(code)) {
      this.suppressed.add(code);
      event.preventDefault();
      event.stopPropagation();
    }
    this.setDevice('keyboard');
  };

  private readonly onPointerDown = (event: Event): void => {
    this.setDevice((event as PointerEvent).pointerType === 'touch' ? 'touch' : 'keyboard');
  };

  private readonly onBlur = (): void => {
    this.touch.releaseAll();
  };
}

const KEY_NAMES: Readonly<Record<string, string>> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Space: 'Space',
  Enter: 'Enter',
  Escape: 'Esc',
  Backspace: 'Backspace',
  Tab: 'Tab',
  ShiftLeft: 'Left Shift',
  ShiftRight: 'Right Shift',
  ControlLeft: 'Left Ctrl',
  ControlRight: 'Right Ctrl',
  AltLeft: 'Left Alt',
  AltRight: 'Right Alt',
  MetaLeft: 'Left Meta',
  MetaRight: 'Right Meta',
};

/** Short readable name of a key code for settings screens: `KeyW` → `W`, `ArrowUp` → `↑`. */
export function keyName(code: string): string {
  const known = KEY_NAMES[code];
  if (known !== undefined) return known;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}
